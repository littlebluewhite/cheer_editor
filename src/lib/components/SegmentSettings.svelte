<script lang="ts">
	// 段設定：音樂段（音樂檔、BPM、第一拍、波形、長度）或口號段（秒數）。
	// 每改一個欄位就送一個流程核心指令；被擋就顯示原因，流程不變。
	// 段縮短會刪掉動作或站位時，先顯示清單，按確定才改。
	import { getEditor } from '#lib/editor.svelte.js';
	import { getEditorSession } from '#lib/editor-session.svelte.js';
	import ConfirmList from './ConfirmList.svelte';
	import { commitField } from './commit-field';
	import { reasonText, whyText } from '#lib/reason-text.js';
	import { m } from '#lib/paraglide/messages.js';
	import Icon from './Icon.svelte';
	import Modal from './Modal.svelte';
	import { invalid } from './field-error';
	import { revealAlert } from './reveal';
	import { tick, untrack } from 'svelte';
	import {
		AUDIO_EXTENSIONS,
		BROKEN_AUDIO,
		DEFAULT_BPM,
		MAX_BPM,
		MAX_CHANT_SEC,
		MAX_EIGHTS,
		MIN_BPM,
		MIN_TAPS,
		audioOverlaps,
		beatLines,
		fitSegmentToAudio,
		labelWhy,
		musicLength,
		musicOverrunSec,
		readNumber,
		said,
		segmentSpans,
		tapBpm,
		units,
		type Flow,
		type SegmentNumberField,
		type SegmentPatch
	} from '#lib/core';
	import { PEAKS_PER_SEC } from '#lib/audio/decode.js';

	interface Props {
		segmentId: string;
		onclose: () => void;
		/** 滑鼠在波形上的位置換成音樂檔的秒數（波形畫 wave.startSec 起的 wave.lengthSec 秒，就是整個音樂檔）；測試換成假的（jsdom 不算版面）。 */
		waveXToSec?: (e: MouseEvent, wave: { startSec: number; lengthSec: number }) => number;
		/** 主畫面「放入音樂」選好的檔（U07）：段剛建好，打開就載入它（讀不出來的原因寫在音樂檔那一區）。 */
		file?: File | null;
	}

	let { segmentId, onclose, waveXToSec = defaultWaveXToSec, file = null }: Props = $props();

	const session = getEditorSession();
	const flow = $derived(session.flow!);
	/** 檢視模式：只能看設定、試聽，欄位和按鈕整塊停用。 */
	const readonly = $derived(!session.editable);
	/** 音樂檔（解碼好的、壞的、多長）從編輯器 module 的音樂檔庫拿：換流程會換一個，所以每次用都從 editor.music 拿。 */
	const editor = getEditor();
	/**
	 * 播放從編輯器 module 拿：「▶ 從第一拍聽 2 個八拍」試聽，響的時候按鈕換成「■ 停止試聽」；
	 * 段設定蓋住上方列的播放鈕，所以這裡也放一顆播放／暫停，跟空白鍵一樣（U12、U72）。
	 */
	const { playback } = editor;

	function defaultWaveXToSec(e: MouseEvent, wave: { startSec: number; lengthSec: number }): number {
		const r = (e.currentTarget as Element).getBoundingClientRect();
		return wave.startSec + ((e.clientX - r.left) / r.width) * wave.lengthSec;
	}

	/** 被擋的原因，和段縮短會刪掉東西時等教練確認的清單（流程核心給的）。 */
	const ask = session.changeAsk({ confirmLabel: m.segment_confirm_delete() });
	const span = $derived(segmentSpans(flow).find((s) => s.segment.id === segmentId));
	/** 段名：音樂 1、口號 1（照語言寫）。 */
	const spanName = $derived(span ? whyText(labelWhy(span)) : '');
	const segment = $derived(span?.segment);
	const music = $derived(segment?.kind === 'music' ? segment : null);
	const loadedAudio = $derived(editor.music.get(music?.audioId));
	/** 音樂檔壞了（解不開）：不知道多長，不拿長度 0 去算、去提醒。 */
	const broken = $derived(!!loadedAudio?.broken);
	const audio = $derived(broken ? undefined : loadedAudio);
	/** 音樂檔還在解碼（回上次那支先畫場地，#379）：還不知道多長，不能照音樂長度算、不能點波形或打秒數放第一拍。 */
	const audioLoading = $derived(editor.music.loadingAudio(music?.audioId));
	const audioName = $derived(flow.audio.find((a) => a.id === music?.audioId)?.name);
	const otherAudio = $derived(flow.audio.filter((a) => a.id !== music?.audioId));
	const length = $derived(music && musicLength(music));
	/** 段比音樂檔長幾秒（從第一拍算）；還沒載入音樂是 0。 */
	const overrun = $derived(music && audio ? musicOverrunSec(music, audio.durationSec) : 0);
	/** 「照音樂長度算」按了也會被擋的原因（例如第一拍在音樂結束之後）：提醒就不叫人去按。 */
	const fitBlocked = $derived.by(() => {
		if (!overrun) return null;
		const r = fitSegmentToAudio(flow, segmentId, editor.music.lengths);
		return r.kind === 'blocked' ? reasonText(r) : null;
	});
	/** 這一段用到的那一截：音樂檔裡從第一拍到段尾（波形上標亮）。 */
	const used = $derived({ startSec: music?.firstBeatSec ?? 0, endSec: (music?.firstBeatSec ?? 0) + (span?.durationSec ?? 0) });
	/** 波形放大到第一拍附近（U13）：第一拍前一個八拍到後兩個八拍（試聽的 2 個八拍都在裡面；不畫 0 前面）。 */
	let zoomed = $state(false);
	/** 波形畫整個音樂檔（段比音樂長就畫到段尾），第一拍前面也點得到；放大時只畫第一拍附近（拿掉音樂、放大鈕不見了就畫回整個）。 */
	const wave = $derived.by(() => {
		if (!zoomed || !music || !audio) return { startSec: 0, lengthSec: Math.max(audio?.durationSec ?? 0, used.endSec) };
		const eight = (8 * 60) / music.bpm;
		return { startSec: Math.max(0, music.firstBeatSec - eight), lengthSec: (3 * 8 * 60) / music.bpm };
	});
	/** 播放位置線（音樂檔的秒數）：試聽中，或播放頭在這一段裡播著；不然 null（U13）。 */
	const nowSec = $derived.by(() => {
		if (!music || !span) return null;
		if (playback.previewAt !== null) return music.firstBeatSec + playback.previewAt;
		const inSpan = playback.sec - span.startSec;
		return playback.playing && inSpan >= 0 && inSpan < span.durationSec ? music.firstBeatSec + inSpan : null;
	});
	const lines = $derived(music ? beatLines({ bpm: music.bpm, firstBeatSec: music.firstBeatSec, windowSec: used.endSec }) : []);
	const wavePath = $derived.by(() => {
		const peaks = audio?.peaks ?? [];
		const w = 1 / PEAKS_PER_SEC;
		let d = '';
		for (let i = 0; i < peaks.length; i++) d += `M${i * w} ${1 - peaks[i]}h${w}v${2 * peaks[i]}h${-w}z`;
		return d;
	});
	/** 跟這一段用同一個音樂檔、時間重疊的段：那一截會播兩次。 */
	const overlaps = $derived(music ? audioOverlaps(flow, segmentId) : []);

	/** 切好的那份流程：還是它（沒復原、沒再改）就在切段鈕下面寫切好了。提示泡泡被對話框蓋住，所以寫在這裡（N21）。 */
	let splitFlow = $state.raw<Flow | null>(null);
	const splitNote = $derived(splitFlow && session.flow === splitFlow ? m.segment_settings_split_note({ label: session.undoLabel }) : '');

	function split() {
		errorAt = 'split';
		ask.send({ name: 'splitSegment', args: [segmentId, playback.sec] }, { done: () => (splitFlow = session.flow) });
	}

	/** 取消時換一個值，讓欄位照流程重畫，回到原本的值。 */
	let fieldsKey = $state(0);

	/** 按鈕、選單送的（不是哪一格數字）被擋時，原因寫在哪一區下面（U03）。null：對話框最下面。 */
	type Spot = 'audio' | 'tempo' | 'length' | 'split' | 'order';
	let errorAt = $state<Spot | null>(null);

	/** 新的改法取代還沒確認的舊清單；at：被擋的原因寫在哪一區。 */
	function update(patch: SegmentPatch, at: Spot) {
		errorAt = at;
		ask.send({ name: 'updateSegment', args: [segmentId, patch, editor.music.lengths] }, {
			cancel: () => (fieldsKey += 1)
		});
	}

	/** 數字欄位的名字（被擋時寫「「名字」退回原本的值」）。 */
	const LABELS: Record<SegmentNumberField, string> = {
		bpm: 'BPM',
		firstBeatSec: m.segment_settings_first_beat(),
		eights: m.segment_settings_eights(),
		lastBeats: m.segment_settings_last_beats(),
		seconds: m.segment_settings_seconds()
	};
	const uid = $props.id();
	const errorId = (key: SegmentNumberField) => `${uid}-${key}-error`;
	/** 那一格被擋：標紅、指到它下面的原因（U03）。 */
	const invalidAt = (key: SegmentNumberField) => invalid(ask.fieldErrors[LABELS[key]], errorId(key));

	/**
	 * 一格數字欄位（key 是改段的哪個欄位）：送出時打的字先由核心讀（全形當半形；空白、不是數字各有原因），讀得懂才改段，範圍交給改段擋。
	 * 看不懂或被擋就把那一格還原成實際的值（actual 照那時候的流程算），原因記在那一格下面；再打字就收掉。收下了欄位改顯示正規的數字。
	 */
	function numberField(key: SegmentNumberField, actual: () => number | undefined) {
		return commitField(ask, LABELS[key], {
			send: (text) => {
				const value = readNumber(text, {});
				return value.kind === 'blocked'
					? { blocked: value }
					: { name: 'updateSegment', args: [segmentId, { [key]: value.value }, editor.music.lengths] };
			},
			actual: () => String(actual() ?? ''),
			cancel: () => (fieldsKey += 1),
			normalize: true
		});
	}

	/** 這一段排第幾（0 起）。 */
	const index = $derived(flow.segments.findIndex((s) => s.id === segmentId));

	/** 跟旁邊那段換位置；動作、站位跟著段走（見 segment-order.ts）。
	 *  按的那顆變灰（移到頭、尾）時，焦點換到另一顆，不掉出段設定。 */
	async function move(dir: -1 | 1, button: HTMLButtonElement) {
		errorAt = 'order';
		ask.send({ name: 'moveSegment', args: [segmentId, dir] });
		await tick();
		if (!button.disabled) return;
		const other = [...(button.parentElement?.querySelectorAll('button') ?? [])].find((b) => b !== button && !b.disabled);
		(other ?? button.closest<HTMLElement>('[role="dialog"]'))?.focus();
	}

	/** 刪這一段：段裡有動作、站位時核心先問；刪好了關掉段設定。 */
	function remove() {
		errorAt = 'order';
		ask.send({ name: 'deleteSegment', args: [segmentId] }, { done: onclose });
	}

	// 段設定關了（可能換開了別段、別的流程）：還在解碼的音樂檔不要了。
	$effect(() => () => editor.music.cancelPicks());

	/** 選音樂檔：音樂檔庫解碼、跟核心拿 id；成功算一步，被擋的原因（格式不對、讀不出來）放在這裡。 */
	function load(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		// 清掉欄位：復原後再選同一個檔，瀏覽器才會再通知（值沒變就不送 change）。
		input.value = '';
		errorAt = 'audio';
		if (file) void editor.music.pick(segmentId, file, ask);
	}

	// 主畫面「放入音樂」選好的檔：段建好、段設定一打開就載入（U07）
	untrack(() => {
		if (!file) return;
		errorAt = 'audio';
		void editor.music.pick(segmentId, file, ask);
	});

	function clickWave(e: MouseEvent) {
		update({ firstBeatSec: waveXToSec(e, wave) }, 'tempo');
	}

	/** 第一拍 ±0.01 秒（U13）；核心照 0.01 秒取整。 */
	function nudgeFirstBeat(d: number) {
		if (music) update({ firstBeatSec: music.firstBeatSec + d }, 'tempo');
	}

	/** 敲擊測速：每點一下記下時間（秒）；停超過 TAP_RESET_SEC 再點就重新算。 */
	const TAP_RESET_SEC = 2;
	let taps = $state<number[]>([]);
	const tapped = $derived(tapBpm(taps));
	/** 算出來的 BPM 超出範圍：不給套用，旁邊說為什麼。 */
	const tapOutOfRange = $derived(tapped !== null && (tapped < MIN_BPM || tapped > MAX_BPM));

	function tap() {
		const now = Date.now() / 1000;
		const last = taps.at(-1);
		taps = last !== undefined && now - last > TAP_RESET_SEC ? [now] : [...taps, now];
	}

	function applyTap() {
		const bpm = tapped;
		if (bpm === null || tapOutOfRange) return;
		taps = [];
		update({ bpm }, 'tempo');
	}

	/** 打開段設定時的音樂檔：這次才第一次載入、換了一首，都提醒（不偵測 BPM）。照流程算，復原了提醒也跟著收掉。 */
	const openedAudioId = untrack(() => music?.audioId);
	/** 打開時還沒有音樂、這次才第一次載入，BPM 還是預設的：八拍數是照預設的 BPM 算的，帶去敲擊測速（U06）。 */
	const defaultBpmLoaded = $derived(openedAudioId === null && !!music?.audioId && !!audio && music.bpm === DEFAULT_BPM);
	/** 換音樂比的是哪一首：打開時的那首；打開時還沒有音樂，就是這次第一次載入的那首；照音樂長度算過，就是算的那首。 */
	let baseAudioId = $state(openedAudioId);
	/** 照音樂長度算之前的那段 → 那時比的是哪一首：段變回它（算的那步被復原了），比的也退回去（#446）。 */
	const beforeFit = new WeakMap<object, typeof openedAudioId>();
	$effect(() => {
		if (!baseAudioId && music?.audioId) baseAudioId = music.audioId;
		if (music && beforeFit.has(music)) baseAudioId = beforeFit.get(music);
		// 照新的音樂算過：那首就算原本的，換回舊的那首照樣問（#446）
		else if (music?.audioId && music.fitBpm !== undefined) baseAudioId = music.audioId;
	});
	/** 本來就有音樂、這次換了一首（載入或選用已載入的），還沒照新的音樂算過：問要不要重算 BPM 和長度（U06）。 */
	const audioChanged = $derived(
		!!baseAudioId && !!music?.audioId && music.audioId !== baseAudioId && !!audio && music.fitBpm === undefined
	);
	/** BPM 改過（八拍數還是照舊的 BPM 算的）或換了音樂：「照音樂長度算」變顯眼（U04）。 */
	const fitStale = $derived(!!audio && ((music?.fitBpm !== undefined && music.fitBpm !== music.bpm) || audioChanged));

	/**
	 * BPM 下面的灰字：八拍數真正照哪個 BPM 算的（段記著最後一次照音樂長度算時的 BPM）；BPM 改過叫人重算；
	 * 沒照音樂長度算過就說為什麼（B09）。沒有音樂、還在載入、壞了不寫。
	 */
	const fitNote = $derived.by(() => {
		if (!music || !audio) return '';
		if (music.fitBpm !== undefined) {
			return music.fitBpm === music.bpm
				? m.segment_settings_fit_bpm({ bpm: music.bpm })
				: m.segment_settings_fit_bpm_changed({ fit: music.fitBpm });
		}
		const r = fitSegmentToAudio(flow, segmentId, editor.music.lengths);
		if (r.kind === 'blocked') return m.segment_settings_not_fit_blocked({ reason: reasonText(r) });
		if (r.kind !== 'ok') return m.segment_settings_not_fit_shrink();
		// 長度剛好就是照音樂長度算出來的（例：舊的流程檔）：照實寫
		return units(r.flow.segments[index]) === music.halfBeats ? m.segment_settings_fit_bpm({ bpm: music.bpm }) : m.segment_settings_not_fit();
	});

	/** 「去敲擊測速」把焦點帶過去。 */
	let tapButton = $state<HTMLButtonElement>();

	function fitToAudio(at: Spot) {
		errorAt = at;
		const lengths = editor.music.lengths;
		const before = music;
		const base = baseAudioId;
		ask.send({ name: 'fitSegmentToAudio', args: [segmentId, lengths] }, {
			done: () => before && beforeFit.set(before, base),
			cancel: () => (fieldsKey += 1)
		});
	}
</script>

<!-- 這一排的數字欄位被擋的原因：寫在那一排下面（U03） -->
{#snippet fieldErrors(keys: SegmentNumberField[])}
	{#each keys as key (key)}
		{@const error = ask.fieldErrors[LABELS[key]]}
		{#if error}<p class="error" id={errorId(key)} {@attach revealAlert(ask.failures)}>{error}</p>{/if}
	{/each}
{/snippet}

<!-- 按鈕、選單被擋的原因：寫在那一區下面 -->
{#snippet errorAtSpot(at: Spot | null)}
	{#if ask.error && errorAt === at}<p class="error" {@attach revealAlert(ask.failures)}>{ask.error}</p>{/if}
{/snippet}

<!-- 試聽不改流程：檢視模式（readonly，欄位整塊停用）時放到標題列，照樣能聽 -->
{#snippet listen()}
	<!-- 同一顆按鈕換字：按了以後焦點留在上面，再按一次就停。兩句疊在同一格、只顯示一句，按鈕照長的那句寬，換字時版面不跳（U04）。 -->
	{@const label = playback.previewing ? m.segment_settings_stop_preview() : m.segment_settings_preview()}
	<button type="button" class="listen" aria-label={label} onclick={() => (playback.previewing ? playback.stopPreview() : playback.preview(segmentId))}>
		<span class:off={playback.previewing}>{m.segment_settings_preview()}</span>
		<span class:off={!playback.previewing}>{m.segment_settings_stop_preview()}</span>
	</button>
{/snippet}

<!-- 確認框開著時不給空白鍵開始播：照一般對話框（確認框的按鈕用空白鍵按下） -->
<Modal label={m.segment_settings_title({ segment: spanName })} class="dialog seg-dialog" {ask} {onclose} {readonly} spacePlays={ask.question ? null : segmentId}>
	{#snippet head(close)}
		{@const sounding = playback.playing || playback.previewing}
		<header class="dialog-head">
			<h2>{m.segment_settings_title({ segment: spanName })}</h2>
			{#if span}<span class="hint">{(readonly ? m.segment_settings_total_view_only : m.segment_settings_total)({ sec: span.durationSec.toFixed(1) })}</span>{/if}
			{#if readonly && music}{@render listen()}{/if}
			<!-- 播放／暫停：跟空白鍵同一條路（停下來回到起播點照開關）；停著時播放頭不在這一段就從段頭播（U12、U72）。兩句疊在同一格，換字時寬度不變 -->
			<button
				type="button"
				class="play-pause"
				title={m.segment_settings_pause_hint()}
				aria-label={sounding ? m.segment_settings_pause() : m.segment_settings_play()}
				onclick={() => playback.toggleIn(segmentId)}
			>
				<span class:off={sounding}><Icon name="play" size={14} />{m.segment_settings_play()}</span>
				<span class:off={!sounding}><Icon name="pause" size={14} />{m.segment_settings_pause()}</span>
			</button>
			<button type="button" class="ghost icon close" aria-label={m.segment_settings_close()} onclick={close}><Icon name="close" /></button>
		</header>
	{/snippet}
	{#snippet children()}

		{#key fieldsKey}
		{#if music && length}
			<section>
				<h3>{m.segment_settings_music_file()}</h3>
				<div class="row">
					<label class="file btn">
						{m.segment_settings_load_audio()}
						<input type="file" accept={AUDIO_EXTENSIONS.map((x) => `.${x}`).join(',')} onchange={load} />
					</label>
					<span class="audio" class:missing={audioName && !audio && !audioLoading}>
						{audioName
							? audio
								? m.segment_settings_audio_length({ name: audioName, sec: audio.durationSec.toFixed(1) })
								: audioLoading
									? m.segment_settings_audio_loading({ name: audioName })
									: broken
									? m.segment_settings_audio_broken({ name: audioName, reason: reasonText(said(BROKEN_AUDIO)) })
									: m.segment_settings_audio_missing({ name: audioName })
							: m.segment_settings_no_audio()}
					</span>
					<!-- 段留著、變成沒有音樂檔的音樂段，播放只剩節拍器；算一步，可以復原。 -->
					{#if music.audioId !== null}
						<button type="button" onclick={() => update({ audioId: null }, 'audio')}>{m.segment_settings_remove_audio()}</button>
					{/if}
				</div>
				{#if otherAudio.length}
					<div class="row">
						<label class="inline">
							{m.segment_settings_use_loaded()}
							<select onchange={(e) => update({ audioId: e.currentTarget.value }, 'audio')}>
								<option value="" selected>{m.segment_settings_pick_one()}</option>
								{#each otherAudio as a (a.id)}
									<option value={a.id}>{a.name}</option>
								{/each}
							</select>
						</label>
						<span class="hint">{m.segment_settings_same_file_hint()}</span>
					</div>
				{/if}
				{@render errorAtSpot('audio')}
			</section>

			<section>
				<h3>{m.segment_settings_tempo()}</h3>
				<div class="row">
					<label class="inline">
						BPM
						<input type="text" inputmode="decimal" value={music.bpm} {...invalidAt('bpm')} {@attach numberField('bpm', () => music?.bpm)} />
					</label>
					<span class="hint">{MIN_BPM}–{MAX_BPM}</span>
					<label class="inline">
						{m.segment_settings_first_beat()}
						<input
							type="text"
							inputmode="decimal"
							value={music.firstBeatSec}
							disabled={audioLoading}
							{...invalidAt('firstBeatSec')}
							{@attach numberField('firstBeatSec', () => music?.firstBeatSec)}
						/>
					</label>
					{#if !readonly}{@render listen()}{/if}
				</div>
				{@render fieldErrors(['bpm', 'firstBeatSec'])}
				{@render errorAtSpot('tempo')}
				{#if fitNote}<p class="hint">{fitNote}</p>{/if}
				<div class="row">
					<!-- 只有敲擊測速吃空白鍵（跟著拍子按）；段設定裡別的按鈕上空白鍵是播放／暫停（U73） -->
					<button type="button" bind:this={tapButton} data-owns-space onclick={tap}>{m.segment_settings_tap()}</button>
					<span class="hint" aria-live="polite">
						{tapped !== null
							? (tapOutOfRange ? m.segment_settings_tapped_out : m.segment_settings_tapped)({ n: taps.length, bpm: tapped, min: MIN_BPM, max: MAX_BPM })
							: taps.length
								? (MIN_TAPS - taps.length === 1 ? m.segment_settings_tap_more_one : m.segment_settings_tap_more)({ n: MIN_TAPS - taps.length })
								: m.segment_settings_tap_hint({ n: MIN_TAPS, sec: TAP_RESET_SEC })}
					</span>
					<button type="button" disabled={tapped === null || tapOutOfRange} onclick={applyTap}
						>{tapped !== null ? m.segment_settings_apply_bpm({ bpm: tapped }) : m.segment_settings_apply()}</button
					>
				</div>
				<!-- 波形用滑鼠點；鍵盤用上面的「第一拍（秒）」欄位，所以不另外接鍵盤事件。 -->
				<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
				<svg
					class="wave"
					role="img"
					aria-label={m.segment_settings_wave()}
					viewBox={`${wave.startSec} 0 ${wave.lengthSec} 2`}
					preserveAspectRatio="none"
					onclick={readonly || audioLoading ? undefined : clickWave}
				>
					<rect class="used" x={used.startSec} width={used.endSec - used.startSec} y="0" height="2" />
					<line class="mid" x1={wave.startSec} x2={wave.startSec + wave.lengthSec} y1="1" y2="1" />
					<path class="peaks" d={wavePath} />
					{#each lines as line (line.sec)}
						<line class={line.kind} x1={line.sec} x2={line.sec} y1="0" y2="2" />
					{/each}
					{#if nowSec !== null}<line class="now" x1={nowSec} x2={nowSec} y1="0" y2="2" />{/if}
				</svg>
				{#if audio}
					<div class="row">
						<!-- 兩句疊在同一格，按鈕照長的那句寬：換字時不變窄，再按一次還在原地 -->
						<button
							type="button"
							class="ghost zoom"
							aria-pressed={zoomed}
							aria-label={zoomed ? m.segment_settings_wave_whole() : m.segment_settings_wave_zoom()}
							onclick={() => (zoomed = !zoomed)}
						>
							<span class:off={zoomed}>{m.segment_settings_wave_zoom()}</span>
							<span class:off={!zoomed}>{m.segment_settings_wave_whole()}</span>
						</button>
						<!-- 第一拍微調放在波形下面：放在第一拍欄位旁邊，那一排在 1440 寬就會折成兩行 -->
						<span class="nudge">
							<span class="hint">{m.segment_settings_first_beat()}</span>
							<button type="button" class="ghost" aria-label={m.segment_settings_first_beat_earlier()} disabled={music.firstBeatSec <= 0} onclick={() => nudgeFirstBeat(-0.01)}>−0.01</button>
							<button type="button" class="ghost" aria-label={m.segment_settings_first_beat_later()} onclick={() => nudgeFirstBeat(0.01)}>+0.01</button>
						</span>
					</div>
				{/if}
				<p class="hint">
					{audio || audioLoading ? m.segment_settings_wave_hint() : m.segment_settings_wave_hint_no_audio()}
				</p>
			</section>

			<section>
				<h3>{m.segment_settings_length()}</h3>
				<div class="row">
					<label class="inline">
						{m.segment_settings_eights()}
						<input type="text" inputmode="numeric" value={length.eights} {...invalidAt('eights')} {@attach numberField('eights', () => length?.eights)} />
					</label>
					<label class="inline">
						{m.segment_settings_last_beats()}
						<input
							type="text"
							inputmode="numeric"
							value={length.lastBeats}
							{...invalidAt('lastBeats')}
							{@attach numberField('lastBeats', () => length?.lastBeats)}
						/>
					</label>
					<span class="hint">{m.segment_settings_max_eights({ max: MAX_EIGHTS })}</span>
					<!-- 重算長度只有這一顆（U04）：BPM 改過、換了音樂時變顯眼（只換顏色，大小不變） -->
					<button type="button" class:attention={fitStale} disabled={audioLoading} onclick={() => fitToAudio('length')}>{m.segment_settings_fit()}</button>
				</div>
				{@render fieldErrors(['eights', 'lastBeats'])}
				{@render errorAtSpot('length')}
				<!-- 載入、換了音樂後的提醒：看得到的警告框，不是一閃就沒的提示（U06）。放在「照音樂長度算」那一排下面：改了 BPM、按了照音樂長度算，提醒收掉時，上面要按的鈕不會跑（U04） -->
				{#if defaultBpmLoaded}
					<div class="hint-warn note-row" role="note">
						<span>{m.segment_settings_default_bpm({ bpm: music.bpm, n: MIN_TAPS })}</span>
						<button type="button" onclick={() => tapButton?.focus()}>{m.segment_settings_go_tap()}</button>
					</div>
				{/if}
				{#if audioChanged && audio && span}
					<p class="hint-warn" role="note">
						{m.segment_settings_audio_changed({
							sec: Math.max(0, audio.durationSec - music.firstBeatSec).toFixed(1),
							used: span.durationSec.toFixed(1)
						})}
					</p>
				{/if}
				{#if overrun > 0}
					{@const then = fitBlocked ? m.segment_settings_fit_blocked({ reason: fitBlocked }) : m.segment_settings_fit_hint()}
					<p class="hint-warn" role="note">
						{overrun >= (span?.durationSec ?? 0) - 0.05
							? m.segment_settings_after_end({ then })
							: m.segment_settings_overrun({ sec: overrun.toFixed(1), then })}
					</p>
				{/if}
				<div class="row">
					<button type="button" onclick={split}>{m.segment_settings_split()}</button>
					<span class="hint">{m.segment_settings_split_hint()}</span>
				</div>
				{@render errorAtSpot('split')}
				{#if splitNote}<p class="hint" role="status">{splitNote}</p>{/if}
				{#each overlaps as o, i (i)}
					<p class="hint-warn" role="note">
						{m.segment_settings_overlap({ segment: whyText(o.label), sec: o.sec.toFixed(1) })}
					</p>
				{/each}
			</section>
		{:else if segment?.kind === 'chant'}
			<section>
				<div class="row">
					<label class="inline">
						{m.segment_settings_seconds()}
						<input
							type="text"
							inputmode="decimal"
							value={span?.durationSec}
							{...invalidAt('seconds')}
							{@attach numberField('seconds', () => span?.durationSec)}
						/>
					</label>
					<span class="hint">{m.segment_settings_chant_hint({ max: MAX_CHANT_SEC })}</span>
				</div>
				{@render fieldErrors(['seconds'])}
			</section>
		{/if}
		{/key}

		<section class="order">
			<button type="button" disabled={index <= 0} onclick={(e) => move(-1, e.currentTarget)}>{m.segment_settings_move_earlier()}</button>
			<button type="button" disabled={index >= flow.segments.length - 1} onclick={(e) => move(1, e.currentTarget)}>{m.segment_settings_move_later()}</button>
			<button type="button" class="danger" onclick={remove}><Icon name="trash" size={14} />{m.segment_settings_delete()}</button>
		</section>
		{@render errorAtSpot('order')}

		{#if ask.question}<ConfirmList {ask} />{/if}

		{@render errorAtSpot(null)}
	{/snippet}
</Modal>

<style>
	/* 播放／暫停：靠右，緊挨著 × */
	.play-pause {
		margin-left: auto;
		display: inline-grid;
	}
	.play-pause > span {
		grid-area: 1 / 1;
		display: inline-flex;
		gap: 4px;
		align-items: center;
		justify-content: center;
	}
	.play-pause > .off {
		visibility: hidden;
	}
	.listen + .play-pause {
		margin-left: 0;
	}
	.play-pause + .close {
		margin-left: 0;
	}
	.nudge {
		display: inline-flex;
		gap: 2px;
		align-items: center;
	}
	.nudge .hint {
		margin-right: 4px;
	}
	.nudge button {
		font-variant-numeric: tabular-nums;
	}
	.order {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.order .danger {
		margin-left: auto;
	}
	:global(.seg-dialog) {
		width: min(680px, 100%);
	}
	section {
		display: grid;
		gap: 10px;
	}
	section + section {
		padding-top: 14px;
		border-top: 1px solid var(--line-soft, #e8ecf3);
	}
	h3 {
		margin: 0;
		font-size: 13px;
		font-weight: 700;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 10px 14px;
		align-items: center;
	}
	.inline {
		display: inline-flex;
		gap: 8px;
		align-items: center;
		font-size: 13px;
	}
	input[inputmode] {
		width: 6.5em;
		font-variant-numeric: tabular-nums;
	}
	.file {
		position: relative;
	}
	.file:focus-within {
		outline: 2px solid var(--sel, #19b4d8);
		outline-offset: 2px;
	}
	.file input {
		position: absolute;
		width: 1px;
		height: 1px;
		opacity: 0;
		pointer-events: none;
	}
	.audio {
		font-size: 13px;
		color: var(--muted, #66718a);
	}
	.audio.missing {
		color: var(--danger, #c8372d);
	}
	.listen {
		margin-left: auto;
		display: inline-grid;
		justify-items: center;
	}
	.listen > span,
	.zoom > span {
		grid-area: 1 / 1;
	}
	.listen > .off,
	.zoom > .off {
		visibility: hidden;
	}
	.zoom {
		display: inline-grid;
		justify-items: center;
	}
	/* BPM 改過、換了音樂：「照音樂長度算」換成警告色，邊框粗細、字重不變（大小不變） */
	.attention {
		background: var(--warn-bg);
		border-color: #e0b84a;
		color: var(--warn-text);
	}
	.note-row {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 10px;
		align-items: center;
	}
	.hint {
		margin: 0;
	}
	.wave {
		width: 100%;
		height: 100px;
		background: #0f1830;
		border-radius: 8px;
		cursor: crosshair;
	}
	.peaks {
		fill: #6f97dc;
	}
	/* 這一段用到的那一截：底色亮一點 */
	.used {
		fill: rgba(255, 255, 255, 0.1);
	}
	line {
		vector-effect: non-scaling-stroke;
		stroke: rgba(255, 255, 255, 0.18);
		stroke-width: 1;
	}
	line.mid {
		stroke: rgba(255, 255, 255, 0.08);
	}
	line.eight {
		stroke: rgba(255, 255, 255, 0.6);
	}
	line.first {
		stroke: var(--now, #f2542d);
		stroke-width: 2;
	}
	/* 播放位置線（試聽、播放中） */
	line.now {
		stroke: #fff;
		stroke-width: 2;
	}
	.error {
		margin: 0;
		padding: 8px 10px;
		border-radius: 8px;
		background: var(--danger-soft, #fdecea);
		color: var(--danger, #c8372d);
	}
</style>
