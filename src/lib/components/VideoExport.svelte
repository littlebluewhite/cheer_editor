<script lang="ts">
	// 輸出影片（流程影片）的對話框：準備（影片多長、放不下的八拍、標記會被切到的隊員、沒聲音的段）→ 輸出中（進度、取消）→ 做好了（存檔）／失敗（再試一次）。
	// 瀏覽器做不做得出來，打開時當場問編碼器：做不出來就不給「開始」；影片工具載不下來另外說，可以再試。
	// 按「開始」那一刻的流程存一份，整支用它（流程改了，影片不會一半新一半舊）。
	// 取消、Esc、點背景都走 Modal 的關閉：中止編碼、丟掉做到一半的。輸出中點背景不關：不小心點到外面不能把做到一半的丟掉（U21），只有取消、Esc 停。
	// 做好了以後 Esc、點背景不關：做了半天的影片不能一下就丟掉，只有「存檔」「關閉」關。
	import { onDestroy } from 'svelte';
	import { VIDEO_FPS, labelWhy, segmentSpans, videoDurationSec, videoFrames, type Flow, type GlobalRole } from '#lib/core';
	import { getEditor } from '#lib/editor.svelte.js';
	import { failureDetail } from '#lib/error-detail.js';
	import { saveFailureReason, videoFileName } from '#lib/file/save.js';
	import { canvasMeasure, drawFrame } from '#lib/video/draw.js';
	import { layoutFrame, markerOverflowMembers, overflowEights, type Measure } from '#lib/video/layout.js';
	import { failureReason } from '#lib/video/encoder.js';
	import { m as t } from '#lib/paraglide/messages.js';
	import { whyText, joinText } from '#lib/reason-text.js';
	import { mixClips, renderSoundtrack } from '#lib/video/soundtrack.js';
	import Modal from './Modal.svelte';

	interface Props {
		flow: Flow;
		/** 量字（ADR 0002）：預設用 OffscreenCanvas 量；jsdom 沒有 Canvas，測試換成假的。 */
		measure?: Measure;
		onclose: () => void;
		/** 「去選音樂」：關掉影片、打開那一段的設定（U102）。不給（檢視模式不能換音樂）就沒有這顆。 */
		onpickmusic?: (segmentId: string) => void;
	}

	let { flow, measure: given, onclose, onpickmusic }: Props = $props();

	const editor = getEditor();
	const { encoder, save } = editor.adapters.video;
	// 對話框打開才建量字的 Canvas：編輯器打開時不用
	const measure = $derived(given ?? canvasMeasure());

	type Step =
		| { kind: 'checking' }
		| { kind: 'ready' }
		| { kind: 'unsupported' }
		| { kind: 'unloaded' }
		| { kind: 'encoding'; frames: number }
		| { kind: 'done'; bytes: Uint8Array; fileName: string }
		| { kind: 'failed'; reason: string; detail: string };
	let step = $state<Step>({ kind: 'checking' });
	/** 輸出中：已經編好幾格。 */
	let done = $state(0);
	/** 輸出中：大約還要幾秒；還算不出來是 null。 */
	let eta = $state<number | null>(null);
	/** 沒存成：看得懂的原因和原文（原文可能是空的）。 */
	let saveError = $state<{ reason: string; detail: string } | null>(null);
	/** 現在這一次輸出；關掉、再試一次時換掉，舊的那次回來的結果就不算。 */
	let controller: AbortController | null = null;
	/** 對話框關掉了：存檔還沒存完就關掉、再開一個時，舊的存完不能去關新的。 */
	let closed = false;

	function check() {
		step = { kind: 'checking' };
		encoder.supported().then(
			(ok) => {
				if (step.kind === 'checking') step = { kind: ok ? 'ready' : 'unsupported' };
			},
			() => {
				if (step.kind === 'checking') step = { kind: 'unloaded' };
			}
		);
	}
	check();

	/** 影片長「m:ss」。 */
	const duration = $derived.by(() => {
		const sec = Math.round(videoDurationSec(flow));
		return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
	});
	const overflow = $derived(overflowEights(flow, measure));
	/** 標記太長、站在邊上會超出影片左右邊的隊員（圓點不移位，跟場上一樣）。 */
	const cropped = $derived(markerOverflowMembers(flow, measure));
	/** 找不到音樂的段（id、怎麼寫）：寫段名和音樂檔名（兩段用同一個檔也各寫一次）；音樂段根本還沒選音樂，寫「還沒選音樂」。 */
	const silent = $derived.by(() => {
		const ids = mixClips(flow, (id) => editor.music.buffer(id) !== undefined).silentSegments;
		return segmentSpans(flow)
			.filter(({ segment }) => ids.includes(segment.id) && segment.kind === 'music')
			.map((span) => {
				const { segment } = span;
				const name = segment.kind === 'music' && flow.audio.find((a) => a.id === segment.audioId)?.name;
				const label = whyText(labelWhy(span));
				return { id: segment.id, text: name ? t.video_silent_named({ segment: label, name }) : t.video_silent_unpicked({ segment: label }) };
			});
	});
	/**
	 * 影片大約多大，每秒幾 MB（U104）。畫質是固定的「高」，編碼器照畫面變多少決定大小，同樣長度差到 4 倍，所以寫一個範圍。
	 * 量到的（2026-11-28 實測報告 U46、U104，Chrome）：範例流程 12 秒 0.7 MB、2:33 的簡單流程 8.4 MB（約 0.055 MB／秒）、
	 * 28.6 秒沒聲音 1.1 MB（約 0.04）、5:51 的流程 70.9 MB（約 0.2）。
	 */
	const MB_PER_SEC = { low: 0.05, high: 0.2 };
	/** 會做出什麼樣的影片：直的 MP4、有沒有聲音、大約多大。 */
	const kind = $derived.by(() => {
		const sec = videoDurationSec(flow);
		const audible = mixClips(flow, (id) => editor.music.buffer(id) !== undefined).clips.length > 0;
		const sound = !audible ? t.video_kind_silent() : silent.length ? t.video_kind_some_silent() : t.video_kind_music();
		const low = Math.max(1, Math.round(sec * MB_PER_SEC.low));
		const high = Math.max(1, Math.round(sec * MB_PER_SEC.high));
		const size = low === high ? t.video_size_one({ n: low }) : t.video_size_range({ low, high });
		return t.video_kind({ sound, size });
	});
	/** 影片的秒數寫成「m:ss」（捨去不到一秒的）。 */
	const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec) % 60).padStart(2, '0')}`;
	/** 做了這麼久（毫秒）才估還要多久：剛開始太快、太慢都不準。 */
	const ETA_AFTER_MS = 1000;
	/** 還要幾秒寫成「N 秒」「N 分 N 秒」（無條件進位到秒）。 */
	function etaText(sec: number): string {
		const s = Math.max(1, Math.ceil(sec));
		return s < 60 ? t.video_eta_seconds({ s }) : t.video_eta_minutes({ m: Math.floor(s / 60), s: s % 60 });
	}
	/** 一串名字接成一句（中文用「、」）。 */

	async function start() {
		const snapshot = flow;
		const m = measure;
		const music = editor.music;
		const getBuffer = (id: string) => music.buffer(id);
		const frames = Math.round(videoDurationSec(snapshot) * VIDEO_FPS);
		// 圓點的顏色看底層、上層：沒給的話全部畫成底層
		const roles: Record<string, GlobalRole> = Object.fromEntries(snapshot.members.map((x) => [x.id, x.globalRole]));
		// 八拍表整支只算一次，每一格只算會動的
		const frameAt = videoFrames(snapshot);
		const run = new AbortController();
		controller?.abort();
		controller = run;
		done = 0;
		eta = null;
		// 從第一格編好開始算（之前在混聲音、開編碼器），做了一秒以上才估還要多久
		let from: { at: number; done: number } | null = null;
		step = { kind: 'encoding', frames };
		let ctx: CanvasRenderingContext2D | null = null;
		try {
			const bytes = await encoder.encode({
				frames,
				draw: (i, canvas) => {
					// OffscreenCanvas 的 2D 跟 <canvas> 的畫法一樣，drawFrame 用到的都有
					ctx ??= canvas.getContext('2d') as CanvasRenderingContext2D;
					const frame = frameAt(i / VIDEO_FPS);
					drawFrame(ctx, snapshot.field, frame, layoutFrame(snapshot.field, frame, m), roles);
				},
				// 整支都沒有音樂：沒有聲音軌
				audio: async () =>
					mixClips(snapshot, (id) => getBuffer(id) !== undefined).clips.length ? renderSoundtrack(snapshot, getBuffer) : null,
				onProgress: (n) => {
					if (controller !== run) return;
					done = n;
					const now = performance.now();
					if (!from) from = { at: now, done: n };
					else if (now - from.at >= ETA_AFTER_MS) eta = ((now - from.at) / (n - from.done)) * (frames - n) / 1000;
				},
				signal: run.signal
			});
			if (controller !== run) return;
			step = { kind: 'done', bytes, fileName: videoFileName(snapshot.name) };
		} catch (e) {
			if (controller !== run || run.signal.aborted) return;
			step = { kind: 'failed', reason: failureReason(e), detail: failureDetail(e) };
		}
	}

	/**
	 * 存檔要使用者剛按過按鈕才叫得出存檔對話框，所以做好了再按「存檔」才存。存好就關，編輯器的提示寫存成什麼（U103）；
	 * 在存檔對話框按取消就留著。
	 */
	async function saveFile(bytes: Uint8Array, fileName: string) {
		saveError = null;
		try {
			const { outcome, name } = await save(bytes, fileName);
			if (outcome === 'cancelled' || closed) return;
			editor.session.notice = outcome === 'downloaded' ? t.video_downloaded({ name }) : t.video_saved({ name });
			onclose();
		} catch (e) {
			saveError = { reason: saveFailureReason(e), detail: failureDetail(e) };
		}
	}

	function close() {
		controller?.abort();
		controller = null;
		closed = true;
		onclose();
	}

	onDestroy(() => {
		closed = true;
		controller?.abort();
	});
</script>

<Modal label={t.video_title()} class="dialog video-dialog" onclose={close} beforeclose={() => step.kind !== 'done'} backdropCloses={step.kind !== 'encoding'}>
	{#snippet children(closeModal)}
		<header class="dialog-head"><h2>{t.video_title()}</h2></header>
		{#if step.kind === 'checking'}
			<p class="hint">{t.video_checking()}</p>
			<div class="buttons"><button type="button" onclick={closeModal}>{t.video_cancel()}</button></div>
		{:else if step.kind === 'unsupported'}
			<p>{t.video_unsupported()}</p>
			<div class="buttons"><button type="button" onclick={closeModal}>{t.video_close()}</button></div>
		{:else if step.kind === 'unloaded'}
			<p>{t.video_unloaded()}</p>
			<div class="buttons">
				<button type="button" onclick={closeModal}>{t.video_close()}</button>
				<button type="button" class="primary" onclick={check}>{t.video_retry()}</button>
			</div>
		{:else if step.kind === 'ready'}
			<p>{t.video_length({ duration })}</p>
			<p class="hint">{kind}</p>
			<!-- 影片會少東西、沒聲音：跟編輯器一樣的黃色警告框，不是淡色小字，按「開始」前看得到（U102） -->
			{#if overflow.length}<p class="hint-warn" role="note">{t.video_overflow({ eights: joinText(overflow) })}</p>{/if}
			{#if cropped.length}<p class="hint-warn" role="note">{t.video_cropped({ names: joinText(cropped) })}</p>{/if}
			{#if silent.length}
				<div class="hint-warn note-row" role="note">
					<span>{t.video_silent({ segments: joinText(silent.map((x) => x.text)) })}</span>
					{#if onpickmusic}
						<!-- 好幾段時打開第一段：選好再回來輸出，對話框會再寫還有哪幾段 -->
						<button type="button" onclick={() => onpickmusic(silent[0].id)}>{t.video_pick_music()}</button>
					{/if}
				</div>
			{/if}
			<div class="buttons">
				<button type="button" onclick={closeModal}>{t.video_cancel()}</button>
				<button type="button" class="primary" onclick={start}>{t.video_start()}</button>
			</div>
		{:else if step.kind === 'encoding'}
			<progress max={step.frames} value={done}></progress>
			<p>{t.video_progress({ percent: Math.floor((done / step.frames) * 100), at: clock(done / VIDEO_FPS), total: clock(Math.round(step.frames / VIDEO_FPS)) })}</p>
			<!-- 最後一格編好後還要編聲音、收尾 -->
			<p class="hint">{done >= step.frames ? t.video_finishing() : eta === null ? t.video_estimating() : t.video_eta({ time: etaText(eta) })}</p>
			<div class="buttons"><button type="button" onclick={closeModal}>{t.video_cancel()}</button></div>
		{:else if step.kind === 'done'}
			{@const { bytes, fileName } = step}
			<p>{t.video_done({ size: (bytes.length / 1024 / 1024).toFixed(1) })}</p>
			{#if saveError}
				<p class="error">{t.video_save_failed({ reason: saveError.reason })}</p>
				{#if saveError.detail}<p class="detail">{saveError.detail}</p>{/if}
			{/if}
			<div class="buttons">
				<!-- Modal 的關閉在做好了時被擋（Esc、點背景不關），這顆直接關 -->
				<button type="button" onclick={close}>{t.video_close()}</button>
				<button type="button" class="primary" onclick={() => saveFile(bytes, fileName)}>{t.video_save()}</button>
			</div>
		{:else}
			<p class="error">{t.video_failed({ reason: step.reason })}</p>
			{#if step.detail}<p class="detail">{step.detail}</p>{/if}
			<div class="buttons">
				<button type="button" onclick={closeModal}>{t.video_close()}</button>
				<button type="button" class="primary" onclick={start}>{t.video_retry()}</button>
			</div>
		{/if}
	{/snippet}
</Modal>

<style>
	:global(.video-dialog) {
		width: min(480px, 100%);
		font-size: 14px;
	}
	progress {
		width: 100%;
	}
	.note-row {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 10px;
		align-items: center;
	}
	/* 瀏覽器原本的訊息（英文）：給要回報問題的人看，小字 */
	.detail {
		color: var(--muted);
		font-size: 12px;
		overflow-wrap: anywhere;
	}
	.buttons {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}
</style>
