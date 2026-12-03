<script lang="ts">
	// 時間軸：段列（點段打開段設定；左邊「＋」在最後加一段，段旁的「＋」加在這段後面）、
	// 重複範圍那一條（拖出 A 到 B，拖 A、B 的把手改；吸到整拍）、
	// 八拍尺（點或拖＝移動播放頭，先停站位再停整拍；點八拍數字停在那個八拍的 1；播放頭的線也能拖）、
	// 站位縮圖列、一人一條的泳道（Lanes）。段列和八拍尺捲動時固定在上面；可以放大縮小
	// （「−」「＋」以播放頭為準，Ctrl／⌘＋滾輪、觸控板或 iPad 兩指捏合以滑鼠、兩指中間為準），
	// 「符合寬度」讓整支流程剛好放滿現在的寬度（連最後一張站位的縮圖），換視窗大小也維持放滿，直到自己按「＋」「−」。
	// 流程比畫面短時，開檔、加段後自動放滿（比畫面長時維持 ×1，不自動縮小）。
	// 播放頭跑出看得到的範圍時（播放中），自動捲過去；拖播放頭、色條到左右邊緣時也慢慢捲過去（U76）。
	// 「段」那一格的「插入八拍」：在播放頭空出幾個八拍（或幾拍，口號段幾秒），這段後面的東西一起往後延。
	// 流程從 session 拿；站位縮圖列、泳道也自己從 session 拿選取、送改動，時間軸不轉手。
	import { tick, untrack } from 'svelte';
	import {
		AUDIO_EXTENSIONS,
		HALF_BEATS_PER_EIGHT,
		actionWhy,
		actionsAcross,
		atWhy,
		formationTimes,
		fromWhy,
		growForInsert,
		labelWhy,
		lengthWhy,
		newChantTenths,
		readInsertLength,
		rulerMarks,
		segmentSpans,
		snapPlayhead,
		spacedLabels,
		toPosition,
		positionWhy,
		totalSeconds,
		type Clash,
		type Command,
		type Flow,
		type Segment,
		type SegmentKind,
		walkChanges
	} from '#lib/core';
	import { getEditor } from '#lib/editor.svelte.js';
	import { joinText, whyText } from '#lib/reason-text.js';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { getEditorSession, joinNotes } from '#lib/editor-session.svelte.js';
	import { KEYS, others } from '#lib/shortcuts.js';
	import { below, menuKeys, popover } from '#lib/popover.svelte.js';
	import FormationRow, { THUMB_W } from './FormationRow.svelte';
	import Icon from './Icon.svelte';
	import Lanes from './Lanes.svelte';
	import { edgeScroll, followPointer } from './pointer';
	import { invalid } from './field-error';
	import { revealAlert } from './reveal';

	interface Props {
		/** 放大 ×1 時，時間軸 1 秒幾 px。 */
		pxPerSec?: number;
		/** 點段、加好一段：打開這一段的段設定。 */
		/** 打開段設定；file：「放入音樂」選好的檔，段設定打開就載入它（U07）。 */
		onopensegment: (segmentId: string, file?: File) => void;
		/** 整個流程的撞位，交給泳道畫。 */
		clashes?: Clash[];
	}

	let { pxPerSec = 16, onopensegment, clashes = [] }: Props = $props();

	const session = getEditorSession();
	/** 找不到音樂檔的音樂段從音樂檔庫拿（editor.music，換流程會換一個）：標紅，點開段設定重新選檔。 */
	const editor = getEditor();
	/** 播放頭（全域秒數）從編輯器 module 的播放拿；點或拖八拍尺叫它跳過去。 */
	const { playback } = editor;
	// 頁面只在有流程時畫時間軸。
	const flow = $derived(session.flow!);

	/**
	 * 左邊名字欄的寬度（px）；泳道和站位列用同一個 CSS 變數。英文的字長（「Segments」「Insert counts」「8-counts」），
	 * 中文的寬度放不下，「Fit width」會蓋到八拍尺（B20）：英文放寬到「段」那一格整排放得下（量出來 203px）。
	 */
	const LABEL_W = getLocale() === 'en' ? 204 : 148;
	const ZOOMS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8];
	/** 很短的段（0.1 秒的口號段、縮到很小時）在段列上最少這麼寬，才點得到。 */
	const SEG_MIN_W = 16;
	/** 滾輪累積這麼多才算一格放大縮小（觸控板捏合一次會送很多小事件）。 */
	const WHEEL_STEP = 40;

	/** 尺上點到站位這麼近（px）就停到站位。 */
	const NEAR_FORMATION_PX = 8;
	/** 重複範圍比這窄，A、B 把手擺到帶子外面（兩個把手各十幾 px，放裡面會疊在一起）。 */
	const NARROW_RANGE_PX = 32;
	/** 時間軸最後面多留的空白（px）；「符合寬度」時只留一點點，不出現橫向捲軸。 */
	const TAIL_PX = 200;
	const FIT_TAIL_PX = 16;

	/** 加段選單開著：after 是要加在哪一段後面（null：加在最後）；anchor 是打開它的「＋」。 */
	let menu = $state<{ after: string | null; anchor: HTMLElement } | null>(null);
	/** 自己按「＋」「−」選的倍數（ZOOMS 其中一個）。 */
	let picked = $state(1);
	/**
	 * 放滿：auto = 開檔、加段後自動（流程比畫面長時用 ×1），fit = 按了「符合寬度」（再長也縮到放滿），
	 * null = 用自己選的倍數。
	 */
	let fill = $state<'auto' | 'fit' | null>('auto');
	/** 時間軸看得到的寬（px）：畫出來時量，換視窗大小、拖分界時重量。 */
	let viewW = $state(0);
	let wheelAcc = 0;
	let scroller: HTMLDivElement;
	let ruler: HTMLDivElement;
	/** 最後一張站位的時間（秒）：它的縮圖往右多佔 THUMB_W。 */
	const lastFormationSec = $derived(Math.max(0, ...formationTimes(flow).map((t) => t.sec)));
	/** 剛好放滿看得到的寬的倍數；量不到寬、沒有段時是 0。 */
	const fitZoom = $derived.by(() => {
		const total = totalSeconds(flow);
		const room = viewW - LABEL_W;
		if (!(total > 0) || room <= 0) return 0;
		const byEnd = (room - FIT_TAIL_PX) / (total * pxPerSec);
		const byThumb = lastFormationSec > 0 ? (room - THUMB_W) / (lastFormationSec * pxPerSec) : Infinity;
		return Math.max(0, Math.min(byEnd, byThumb));
	});
	/** 倍數：通常是自己選的；放滿時是剛好放滿的倍數。 */
	const zoom = $derived(
		fill && fitZoom > 0 ? (fill === 'fit' ? fitZoom : Math.max(1, fitZoom)) : picked
	);
	/** 現在剛好放滿（流程比畫面長、自動時用 ×1 的不算）：後面只留一點點空白。 */
	const fitted = $derived(!!fill && fitZoom > 0 && (fill === 'fit' || fitZoom >= 1));
	/** 正在八拍尺上拖：這時不跟著播放頭自動捲（一捲尺就跟著跑，滑鼠換算的秒數會亂跳）；拖到邊緣才捲（edgeScroll）。 */
	let scrubbing = false;
	const px = $derived(pxPerSec * zoom);
	const spans = $derived(segmentSpans(flow));
	const allMarks = $derived(rulerMarks(flow));
	/** 刻度字太密時跳著寫，段交界不疊在一起（spacedLabels）。 */
	const marks = $derived(spacedLabels(allMarks, px));
	/** 時間軸捲到哪裡（px）：段名跟著移到看得到的左邊。 */
	let scrollX = $state(0);
	/** 段名往右移時，段的右邊至少留這麼寬給段名（px）。 */
	const NAME_ROOM = 100;
	/** 段名要往右移多少（px），才在看得到的地方：最多移到段尾前 NAME_ROOM。 */
	const nameShift = (left: number, w: number) => Math.min(Math.max(0, scrollX - left), Math.max(0, w - NAME_ROOM));
	const width = $derived(totalSeconds(flow) * px);
	/**
	 * 時間軸內容多寬（px，含名字欄）：流程後面多留 TAIL_PX 空白，捲到最後還有地方看。
	 * 剛好放滿、或整支（連最後一張縮圖）放得進看得到的寬時只留一點點：捲不動，開頭不會被捲走藏起來（B43）。
	 */
	const innerW = $derived.by(() => {
		const all = LABEL_W + Math.max(width + FIT_TAIL_PX, lastFormationSec * px + THUMB_W);
		return fitted || all <= viewW ? all : LABEL_W + width + TAIL_PX;
	});

	/** 放大縮小一格；anchor 是不動的那一點，離時間軸左緣幾 px（含名字欄）。 */
	async function zoomBy(step: number, anchor: number) {
		const next = step > 0 ? ZOOMS.find((z) => z > zoom + 1e-9) : ZOOMS.findLast((z) => z < zoom - 1e-9);
		if (next === undefined) return;
		const sec = (scroller.scrollLeft + anchor - LABEL_W) / px;
		picked = next;
		fill = null;
		await tick();
		scroller.scrollLeft = Math.max(0, LABEL_W + sec * px - anchor);
	}

	/** 符合寬度：整支流程剛好放滿看得到的寬度（很短、很長的流程可以超出「＋」「−」的最大、最小倍數）。 */
	function fitWidth() {
		viewW = scroller.clientWidth;
		fill = 'fit';
		scroller.scrollLeft = 0;
	}

	/** 量看得到的寬：畫出來時量一次，之後跟著 ResizeObserver（jsdom 沒有，測試裡自己給）。 */
	function measure(el: HTMLElement) {
		viewW = el.clientWidth;
		if (typeof ResizeObserver === 'undefined') return;
		const ro = new ResizeObserver(() => (viewW = el.clientWidth));
		ro.observe(el);
		return () => ro.disconnect();
	}

	// 換流程（換一個音樂檔庫）：回到自動放滿。
	$effect(() => {
		void editor.music;
		untrack(() => (fill = 'auto'));
	});

	/** 按鈕：播放頭在畫面上就讓它不動，不在就以看得到的範圍中間為準。 */
	function zoomButton(step: number) {
		const head = LABEL_W + playback.sec * px - scroller.scrollLeft;
		const inView = head >= LABEL_W && head <= scroller.clientWidth;
		zoomBy(step, inView ? head : (LABEL_W + scroller.clientWidth) / 2);
	}

	function onwheel(e: WheelEvent) {
		if (!e.ctrlKey && !e.metaKey) return;
		e.preventDefault();
		wheelAcc += e.deltaY;
		if (Math.abs(wheelAcc) < WHEEL_STEP) return;
		const step = wheelAcc < 0 ? 1 : -1;
		wheelAcc = 0;
		zoomBy(step, e.clientX - scroller.getBoundingClientRect().left);
	}

	/** 捏合一次放大到這麼多倍（或縮到幾分之一）才算一格。 */
	const PINCH_STEP = 1.3;

	/**
	 * iPad 兩指捏合：Safari 送 gesturechange（scale 是跟開始時比），只放大縮小時間軸，不放大整頁。
	 * 以兩指中間為準，跟 Ctrl＋滾輪一樣。
	 */
	function pinchZoom(el: HTMLElement) {
		type Gesture = Event & { scale: number; clientX: number };
		let last = 1;
		const start = (e: Event) => {
			e.preventDefault();
			last = 1;
		};
		const change = (e: Event) => {
			e.preventDefault();
			const { scale, clientX } = e as Gesture;
			const ratio = scale / last;
			if (ratio < PINCH_STEP && ratio > 1 / PINCH_STEP) return;
			last = scale;
			zoomBy(ratio > 1 ? 1 : -1, clientX - el.getBoundingClientRect().left);
		};
		el.addEventListener('gesturestart', start);
		el.addEventListener('gesturechange', change);
		return () => {
			el.removeEventListener('gesturestart', start);
			el.removeEventListener('gesturechange', change);
		};
	}

	/** 打開、收起加段選單（再點同一個「＋」就收起來）。 */
	function toggleMenu(e: MouseEvent, after: string | null) {
		const anchor = e.currentTarget as HTMLElement;
		menu = menu?.anchor === anchor ? null : { after, anchor };
	}

	/** 收起加段選單；按 Esc 收的話焦點回到「＋」（不然掉回頁面最上面）。 */
	function closeMenu(by: 'outside' | 'escape') {
		const anchor = menu?.anchor;
		menu = null;
		if (by === 'escape') anchor?.focus();
	}

	/** 改段前後誰的走位變長、被壓短（U50）：寫成提示的幾句，沒有就是空的。 */
	function walkNotes(before: Flow, after: Flow): string[] {
		const { longer, shorter } = walkChanges(before, after);
		return [
			...(longer.length ? [m.timeline_walks_longer({ names: joinText(longer) })] : []),
			...(shorter.length ? [m.timeline_walks_shorter({ names: joinText(shorter) })] : [])
		];
	}

	/** 加一段（加在選單的那一段後面，或加在最後），加好就打開它的段設定。 */
	function add(kind: SegmentKind) {
		const after = menu?.after ?? null;
		// 選單項目要不見了：焦點先回「＋」，段設定關掉時焦點才回得來（不掉回頁面最上面）。
		menu?.anchor.focus();
		menu = null;
		const before = flow;
		session.ask.send({ name: 'addSegment', args: [kind, after, newChantTenths(flow)] }, {
			done: (r) => {
				const walks = walkNotes(before, r.flow);
				if (walks.length) session.noteChange(joinNotes(walks));
				if (fill !== 'fit') fill = 'auto';
				onopensegment(r.id);
			}
		});
	}

	/** 還沒有段時的「放入音樂」（U07）：先選檔（按取消就什麼都不加），再加音樂段、打開它的段設定載入這個檔。 */
	function putMusic(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		session.ask.send({ name: 'addSegment', args: ['music', null, newChantTenths(flow)] }, {
			done: (r) => {
				if (fill !== 'fit') fill = 'auto';
				onopensegment(r.id, file);
			}
		});
	}

	/** 插入八拍的小窗開著：anchor 是打開它的鈕。 */
	let inserting = $state<{ anchor: HTMLElement } | null>(null);
	let insertCount = $state('1');
	let insertUnit = $state<'eight' | 'beat'>('eight');
	/** 插入八拍被擋的原因畫在小窗裡；改了數字或單位就收掉（U89）。 */
	const insertAsk = session.changeAsk({ label: m.timeline_insert() });
	const uid = $props.id();
	const insertErrorId = `${uid}-insert-error`;
	/** 播放頭在哪一段的哪一格（插在這裡）。 */
	const insertAt = $derived(toPosition(flow, playback.sec));
	const insertSpan = $derived(spans.find((s) => s.segment.id === insertAt?.segmentId));

	function toggleInsert(e: MouseEvent) {
		const anchor = e.currentTarget as HTMLElement;
		insertAsk.clear();
		// 打開時從預設開始：上次在口號段打的秒數，換到音樂段不會變成八拍數（N30）
		insertCount = '1';
		insertUnit = 'eight';
		inserting = inserting ? null : { anchor };
	}

	/** 被擋的原因是後面的東西放不下：小窗多一顆「加長這段再插入」（U42）。改了數字或單位就跟著原因收掉。 */
	let growable = $state(false);

	/** 改了數字或單位：舊的原因（和「加長這段再插入」）收掉（U89）。 */
	function insertEdited() {
		insertAsk.edited();
		growable = false;
	}

	/**
	 * 插入：數字照單位換成段內的格數（音樂段半拍、口號段 0.1 秒，核心換），交給核心。
	 * grow：先把段加長插入的長度再插入，一起算一步（U42）。
	 */
	function insert(grow = false) {
		const at = insertAt;
		const span = insertSpan;
		if (!at || !span) return;
		const music = span.segment.kind === 'music';
		growable = false;
		const read = readInsertLength(span.segment, insertCount, insertUnit);
		if (read.kind === 'blocked') return void insertAsk.block(read);
		const length = read.value;
		const amountOf = (n: number) => {
			const eights = n / HALF_BEATS_PER_EIGHT;
			// 選個八拍、插的是整數或 .5 個八拍才照八拍講；0.25 個八拍照拍講（2 拍），不寫 0.25 個八拍
			return music && insertUnit === 'eight' && Number.isInteger(eights * 2)
				? (eights === 1 ? m.time_eights_one : m.time_eights)({ n: eights })
				: whyText(lengthWhy(span.segment, n));
		};
		const amount = amountOf(length);
		const before = session.flow;
		// 跨過插入點的動作留在原地：說出來，不說「後面沒有東西」（U88）
		const across = actionsAcross(flow, at).map((a) =>
			m.timeline_insert_across_item({ action: whyText(actionWhy(a)), from: whyText(fromWhy(span.segment, a.start)) })
		);
		const actions = across.length ? joinText(across) : '';
		const patch = grow ? growForInsert(span.segment, length) : null;
		const unitsOf = (s: Segment) => (s.kind === 'music' ? s.halfBeats : s.tenths);
		const insertCommand: Command = { name: 'insertBeats', args: [at, length, music ? insertUnit : 'beat'] };
		const r = insertAsk.send(
			patch ? [{ name: 'updateSegment', args: [span.segment.id, patch, editor.music.lengths] }, insertCommand] : [insertCommand],
			{
				done: () => {
					inserting = null;
					const where = whyText({ code: 'time_in_segment', segment: labelWhy(span), at: atWhy(span.segment, at.at) });
					// 後面沒有東西要往後延：流程沒變（不算一步），不說插入了；插了就接在「已插入八拍」後面，旁邊有「復原」（U94）
					if (session.flow === before) {
						session.notice = actions ? m.timeline_insert_nothing_across({ actions, where }) : m.timeline_insert_nothing({ where });
						return;
					}
					const grown = session.flow!.segments.find((s) => s.id === span.segment.id);
					const grew = grown ? unitsOf(grown) - unitsOf(span.segment) : 0;
					session.noteChange(
						joinNotes([
							m.timeline_inserted({ where, amount }),
							...(grew > 0 ? [m.timeline_insert_grown({ segment: whyText(labelWhy(span)), amount: amountOf(grew) })] : []),
							...(actions ? [m.timeline_insert_across({ actions })] : []),
							...walkNotes(before!, session.flow!)
						])
					);
				}
			}
		);
		growable = r.kind === 'blocked' && !!r.why?.code.startsWith('insert_beats_overflow_');
	}

	/** 在八拍尺上、或在播放頭那條線上按下去：點或拖移動播放頭。 */
	function startSeek(e: PointerEvent) {
		if (e.button !== 0) return;
		// 先停站位（差不到幾 px），再吸到整拍（口號段 0.1 秒）：點八拍尺要停在「4-1」，不要一不小心停在「4-1&」。
		// 按著 Option／Alt 吸到半拍。
		const toSec = (ev: PointerEvent) =>
			snapPlayhead(
				flow,
				(ev.clientX - ruler.getBoundingClientRect().left) / px,
				NEAR_FORMATION_PX / px,
				ev.altKey
			);
		scrubbing = true;
		// 點在八拍數字上：停在那個八拍的第 1 拍（數字寫在刻度右邊，照位置算會停到後面一兩拍）
		const label = (e.target as HTMLElement).closest<HTMLElement>('[data-mark-sec]');
		playback.seek(label ? Number(label.dataset.markSec) : toSec(e));
		// 拖到時間軸左右邊緣：自己捲過去，播放頭照新的捲動位置跟著走（U76）
		let last = e;
		const edge = edgeScroll(scroller, LABEL_W, e.clientX, () => playback.seek(toSec(last)));
		const done = () => {
			edge.stop();
			scrubbing = false;
		};
		followPointer(
			e,
			(ev) => {
				last = ev;
				edge.move(ev.clientX);
				playback.seek(toSec(ev));
			},
			done,
			done
		);
	}

	/** 在重複範圍那一條上按下去：拖出一段新的重複範圍；按在 A、B 的把手上就只拖那一頭（另一頭不動）。 */
	function startRange(e: PointerEvent) {
		if (e.button !== 0) return;
		e.preventDefault();
		const toSec = (ev: PointerEvent) => (ev.clientX - ruler.getBoundingClientRect().left) / px;
		const end = (e.target as HTMLElement).closest<HTMLElement>('[data-repeat-end]')?.dataset.repeatEnd;
		// 拖把手：不動的是另一頭（照原本的位置）；拖新的一段：不動的是按下去的地方
		const range = playback.range;
		if (range?.b != null && (end === 'a' || end === 'b')) {
			const drag = playback.dragRangeEnd(end);
			// 照手指移了多少算：按在把手中間（離 A、B 有一點距離），只上下移也不會跳一拍
			const grab = (end === 'a' ? range.a : range.b) - toSec(e);
			followPointer(e, (ev) => drag(toSec(ev) + grab));
			return;
		}
		const fixed = toSec(e);
		// 手指一滑就是拉範圍（ADR 0005），容易誤觸：拉出來了就說一聲、說怎麼取消（U122）。滑鼠拖是故意的，不說
		const touch = e.pointerType === 'touch';
		// 比存著的那個（rangeAt）：range 每讀一次都是新的物件，沒動也不會相等
		const was = playback.rangeAt;
		const done = () => {
			const r = playback.range;
			if (!touch || playback.rangeAt === was || r?.b == null) return;
			session.notice = m.timeline_loop_touch_made({ a: whyText(positionWhy(flow, r.a)), b: whyText(positionWhy(flow, r.b)) });
		};
		followPointer(e, (ev) => playback.setRange(fixed, toSec(ev)), done, done);
	}

	// 播放頭跑出畫面（播放中、或從別的地方跳過去）就捲過去，放在看得到的範圍的左邊四分之一。
	// 只跟著播放頭；放大縮小自己管捲動，不然用滾輪放大時會被拉回播放頭。
	$effect(() => {
		const x = playback.sec * untrack(() => px);
		if (scrubbing || !scroller || scroller.clientWidth === 0) return;
		const view = scroller.clientWidth - LABEL_W;
		const left = scroller.scrollLeft;
		if (x < left || x > left + view - 24) scroller.scrollLeft = Math.max(0, x - view / 4);
	});
</script>

<div class="timeline" bind:this={scroller} style:--lab-w={`${LABEL_W}px`} {onwheel} {@attach pinchZoom} {@attach measure} onscroll={() => (scrollX = scroller.scrollLeft)}>
	<div
		class="inner"
		style:width={`${innerW}px`}
	>
		<div class="row segs">
			<div class="lab">
				<span>{m.timeline_segments()}</span>
				<button
					type="button"
					class="insert"
					data-edit
					aria-expanded={!!inserting}
					aria-label={m.timeline_insert()}
					disabled={spans.length === 0}
					title={m.timeline_insert_hint()}
					onclick={toggleInsert}>{m.timeline_insert_short()}</button
				>
				<button
					type="button"
					class="add"
					data-edit
					aria-label={m.timeline_add_last()}
					aria-haspopup="menu"
					aria-expanded={!!menu && menu.after === null}
					onclick={(e) => toggleMenu(e, null)}><Icon name="plus" size={14} /></button
				>
			</div>
			<div class="trk" style:width={`${width}px`}>
				{#each spans as span (span.segment.id)}
					{@const missing = editor.music.missingSegmentIds.includes(span.segment.id)}
					{@const segW = Math.max(span.durationSec * px - 2, SEG_MIN_W)}
					{@const meta =
						span.segment.kind === 'music' ? `${span.segment.bpm} BPM` : m.time_seconds({ n: span.durationSec.toFixed(1) })}
					<button
						type="button"
						class="seg {span.segment.kind}"
						data-plays-on-space
						class:missing
						class:short={span.durationSec * px - 2 < SEG_MIN_W}
						style:left={`${span.startSec * px}px`}
						style:width={`${segW}px`}
						style:padding-left={`${8 + nameShift(span.startSec * px, segW)}px`}
						title={(missing ? m.timeline_segment_title_missing : m.timeline_segment_title)({ segment: whyText(labelWhy(span)), meta })}
						onclick={() => onopensegment(span.segment.id)}
					>
						<b>{whyText(labelWhy(span))}</b>
						{#if missing}<span class="flag">{m.timeline_missing()}</span>{/if}
						{#if span.segment.kind === 'music' && editor.music.loadingAudio(span.segment.audioId)}<span class="flag loading">{m.timeline_music_loading()}</span>{/if}
						<span class="meta">{meta}</span>
					</button>
					<button
						type="button"
						class="add-after"
						data-edit
						style:left={`${(span.startSec + span.durationSec) * px - 13}px`}
						aria-label={m.timeline_add_after_this()}
						title={m.timeline_add_after({ segment: whyText(labelWhy(span)) })}
						aria-haspopup="menu"
						aria-expanded={menu?.after === span.segment.id}
						onclick={(e) => toggleMenu(e, span.segment.id)}><Icon name="plus" size={12} /></button
					>
				{/each}
				{#if spans.length === 0}
					<span class="empty">{m.timeline_empty()}</span>
				{/if}
			</div>
		</div>
		<div class="row range-row">
			<div class="lab"><span>{m.timeline_loop()}</span></div>
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="trk range-strip"
				data-repeat-strip
				style:width={`${width}px`}
				title={m.timeline_loop_hint()}
				onpointerdown={startRange}
			>
				{#if playback.range}
					{@const { a, b } = playback.range}
					{#if b !== null}
						<div class="range" class:off={!playback.repeat} class:narrow={(b - a) * px < NARROW_RANGE_PX} class:at-start={a * px < NARROW_RANGE_PX / 2} data-repeat-range style:left={`${a * px}px`} style:width={`${(b - a) * px}px`}>
							<span class="grip a" data-repeat-end="a">A</span>
							<span class="grip b" data-repeat-end="b">B</span>
						</div>
					{:else}
						<div class="range only-a" style:left={`${a * px}px`}><span class="grip a">A</span></div>
					{/if}
				{/if}
				{#if playback.startSec !== null && playback.returnOnStop}
					<div class="start-mark" style:left={`${playback.startSec * px}px`} title={m.timeline_play_start()}></div>
				{/if}
			</div>
		</div>
		<div class="row ruler-row">
			<div class="lab zoom">
				<span>{m.timeline_eights()}</span>
				<span class="zoom-btns" title={m.timeline_zoom_hint({ others: others(KEYS.zoom), mac: KEYS.zoom.mac })}>
					<button
						type="button"
						class="ghost"
						aria-label={m.timeline_zoom_out()}
						disabled={zoom <= ZOOMS[0] + 1e-9}
						onclick={() => zoomButton(-1)}><Icon name="minus" size={13} /></button
					>
					<span class="zoom-val">×{zoom.toFixed(1)}</span>
					<button
						type="button"
						class="ghost"
						aria-label={m.timeline_zoom_in()}
						disabled={zoom >= ZOOMS.at(-1)! - 1e-9}
						onclick={() => zoomButton(1)}><Icon name="plus" size={13} /></button
					>
					<button
						type="button"
						class="ghost fit"
						aria-label={m.timeline_fit()}
						title={m.timeline_fit_hint()}
						disabled={spans.length === 0}
						onclick={fitWidth}><Icon name="fitWidth" size={13} /></button
					>
				</span>
			</div>
			<!-- 用滑鼠點或拖移動播放頭；鍵盤操作之後跟播放（空白鍵）一起做。 -->
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div class="trk ruler" data-ruler bind:this={ruler} style:width={`${width}px`} onpointerdown={startSeek}>
				{#each marks as mark (mark.sec)}
					<div class="tk" class:big={mark.major} style:left={`${mark.sec * px}px`}>
						{#if mark.label}<span data-mark-sec={mark.sec}>{whyText(mark.label)}</span>{/if}
					</div>
				{/each}
				<div class="ph-head" style:left={`${playback.sec * px}px`}></div>
			</div>
		</div>
		<!-- 站位列跟段列、八拍尺一起固定在上面（40 人時往下捲泳道，站位列不跟著捲走）；它蓋住播放頭的線，自己畫一段，也拖得動（B35） -->
		<div class="film-pin">
			<!-- 播放頭線那一段放在站位列裡：在縮圖、名字欄底下；第二下點在線上的雙擊照樣插站位 -->
			<FormationRow pxPerSec={px}>
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<div class="ph-film" style:left={`${playback.sec * px}px`} onpointerdown={startSeek}></div>
			</FormationRow>
		</div>
		{#if spans.length === 0}
			<!-- 第一次用找得到放音樂的地方（U07）：一顆大的「放入音樂」，選檔、建好音樂段。放在段列下面自己一排（段列只有 32px 高） -->
			<div class="row put-music-row" data-edit>
				<div class="lab"></div>
				<div class="put-music-box">
					<label class="btn primary put-music">
						{m.timeline_put_music()}
						<input type="file" accept={AUDIO_EXTENSIONS.map((x) => `.${x}`).join(',')} onchange={putMusic} />
					</label>
					<span>{m.timeline_put_music_hint()}</span>
				</div>
			</div>
		{/if}
		<Lanes pxPerSec={px} {clashes} />
		{#if flow.members.length === 0}
			<div class="row lanes-empty">
				<div class="lab"></div>
				<span>{m.timeline_no_members()}</span>
			</div>
		{/if}
		<!-- 播放頭的線本身也能拖（跟在八拍尺上拖一樣）。捲過播放頭（它在名字欄那裡）就不畫：
		     最後一條泳道下面沒有名字欄蓋著，不然線會畫在名字欄的位置（B43） -->
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="ph"
			data-playhead-line
			style:left={`${LABEL_W + playback.sec * px}px`}
			style:visibility={playback.sec * px < scrollX - 1 ? 'hidden' : undefined}
			onpointerdown={startSeek}
		></div>
	</div>
</div>

{#if menu}
	{@const after = spans.find((s) => s.segment.id === menu?.after)}
	<!-- 選單放在「＋」下面、左邊對齊；點外面、按 Esc 就收（popover.svelte.ts） -->
	<div
		class="menu"
		role="menu"
		aria-labelledby="add-menu-title"
		{@attach popover({
			place: below(menu.anchor, { gap: 4, align: 'left', flip: false }),
			close: closeMenu,
			inside: [menu.anchor]
		})}
		{@attach menuKeys}
	>
		<span class="menu-title" id="add-menu-title">{after ? m.timeline_add_after({ segment: whyText(labelWhy(after)) }) : m.timeline_add_end()}</span>
		<button type="button" role="menuitem" onclick={() => add('music')}>{m.timeline_add_music()}</button>
		<button type="button" role="menuitem" onclick={() => add('chant')}>{m.timeline_add_chant()}</button>
	</div>
{/if}

{#if inserting && insertSpan && insertAt}
	{@const music = insertSpan.segment.kind === 'music'}
	<!-- 插入八拍的小窗：放在鈕下面；點外面、按 Esc 就收 -->
	<form
		class="menu insert-pop"
		{@attach popover({
			place: below(inserting.anchor, { gap: 4, align: 'left', flip: false }),
			close: () => (inserting = null),
			inside: [inserting.anchor]
		})}
		onsubmit={(e) => {
			e.preventDefault();
			insert();
		}}
	>
		<span class="menu-title"
			>{m.timeline_insert_at({
				where: whyText({ code: 'time_in_segment', segment: labelWhy(insertSpan), at: atWhy(insertSpan.segment, insertAt.at) })
			})}</span
		>
		<div class="insert-row">
			<input
				aria-label={m.timeline_insert_count()}
				inputmode="decimal"
				bind:value={insertCount}
				{...invalid(insertAsk.error, insertErrorId)}
				oninput={insertEdited}
			/>
			{#if music}
				<select aria-label={m.timeline_unit()} bind:value={insertUnit} onchange={insertEdited}>
					<option value="eight">{m.timeline_unit_eights()}</option>
					<option value="beat">{m.timeline_unit_beats()}</option>
				</select>
			{:else}
				<span>{m.timeline_unit_seconds()}</span>
			{/if}
			<button type="submit" class="primary">{m.timeline_insert_button()}</button>
		</div>
		{#if insertAsk.error}<p class="error" id={insertErrorId} {@attach revealAlert(insertAsk.failures)}>{insertAsk.error}</p>{/if}
		{#if insertAsk.error && growable}
			<button type="button" class="grow" onclick={() => insert(true)}>{m.timeline_insert_grow()}</button>
		{/if}
	</form>
{/if}

<style>
	.timeline {
		overflow: auto;
		/* 捲到某一條泳道（scrollIntoView、Tab 到）時，扣掉固定在上面的段列、重複範圍那一條、八拍尺、站位列（32 + 22 + 26 + 76），不停在它們底下 */
		scroll-padding-top: 156px;
		background: var(--surface, #fff);
		border-top: 1px solid var(--line, #d8dee9);
		box-shadow: 0 -1px 0 rgba(22, 33, 58, 0.03);
		min-height: 0;
		font-size: 12px;
	}
	.inner {
		position: relative;
		min-height: 100%;
	}
	.row {
		display: flex;
		border-bottom: 1px solid var(--line-soft, #e8ecf3);
	}
	/* 段列和八拍尺捲動時固定在上面；疊在泳道的名字欄（z 6）和播放頭（z 4）上面。 */
	.segs,
	.range-row,
	.ruler-row {
		position: sticky;
		z-index: 7;
		background: var(--surface, #fff);
	}
	.segs {
		top: 0;
		height: 32px;
		z-index: 8;
	}
	.range-row {
		top: 32px;
		height: 22px;
	}
	.ruler-row {
		top: 54px;
		height: 26px;
	}
	/* 站位列在八拍尺下面；疊在泳道的名字欄（z 6）和走位條上面，在段列、八拍尺底下。 */
	.film-pin {
		position: sticky;
		top: 80px;
		z-index: 7;
		background: var(--surface, #fff);
	}
	/* 站位列裡的播放頭線：在名字欄、縮圖（z 1）底下，不擋點縮圖；空白處那段按住拖得動（B35） */
	.ph-film {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 2px;
		margin-left: -1px;
		background: var(--now, #f2542d);
		cursor: ew-resize;
	}
	.ph-film::before {
		content: '';
		position: absolute;
		top: 0;
		bottom: 0;
		left: -3px;
		right: -3px;
	}
	.lab {
		position: sticky;
		left: 0;
		z-index: 3;
		width: var(--lab-w);
		flex: none;
		background: var(--surface-2, #f6f8fb);
		border-right: 1px solid var(--line, #d8dee9);
		padding: 0 8px 0 12px;
		display: flex;
		align-items: center;
		gap: 6px;
		white-space: nowrap;
		font-weight: 600;
		color: var(--muted, #66718a);
	}
	.add {
		margin-left: auto;
		width: 24px;
		height: 22px;
		padding: 0;
		color: var(--mat, #2f66b8);
	}
	.menu {
		/* 開在最上層（popover）：蓋掉瀏覽器給 popover 的置中、框線、顏色 */
		position: fixed;
		inset: auto;
		margin: 0;
		color: inherit;
		z-index: 30;
		display: grid;
		gap: 2px;
		min-width: 130px;
		background: var(--surface, #fff);
		border: 1px solid var(--line, #d8dee9);
		border-radius: 10px;
		padding: 4px;
		box-shadow: var(--shadow-pop);
	}
	.menu-title {
		padding: 4px 10px 2px;
		font-size: 11px;
		font-weight: 600;
		color: var(--muted, #66718a);
	}
	.menu button {
		justify-content: flex-start;
		border: none;
		padding: 6px 10px;
	}
	.insert {
		margin-left: auto;
		height: 22px;
		padding: 0 6px;
		font-size: 11px;
	}
	.insert + .add {
		margin-left: 0;
	}
	.insert-pop {
		padding: 4px 8px 8px;
		max-width: 260px;
	}
	.insert-row {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.insert-row input {
		width: 48px;
	}
	.insert-pop .grow {
		margin: 6px 2px 0;
	}
	.insert-pop .error {
		margin: 4px 2px 0;
		font-size: 12px;
		color: var(--danger, #c0392b);
	}
	.zoom-btns {
		margin-left: auto;
		display: flex;
		align-items: center;
	}
	.zoom-val {
		min-width: 30px;
		text-align: center;
		font-size: 11px;
		font-variant-numeric: tabular-nums;
	}
	.zoom-btns button {
		width: 22px;
		height: 22px;
		padding: 0;
		color: var(--muted, #66718a);
	}
	/* 段旁的「＋」：段右端的小圓鈕，加在這段後面（段的字留出位置，不被它蓋住）。 */
	.add-after {
		position: absolute;
		top: 50%;
		z-index: 1;
		width: 18px;
		height: 18px;
		margin: -9px 0 0 -9px;
		padding: 0;
		border-radius: 50%;
		border: 1px solid var(--line, #d8dee9);
		background: var(--surface, #fff);
		color: var(--mat, #2f66b8);
		box-shadow: 0 1px 2px rgba(22, 33, 58, 0.15);
	}
	/* 手指：段列和八拍尺高一點，「＋」和放大縮小點得到的範圍（32px）放得進去，看起來不變。 */
	@media (pointer: coarse) {
		/* 捲到某一條泳道時扣掉的也跟著變高（44 + 28 + 34 + 76） */
		.timeline {
			scroll-padding-top: 182px;
		}
		.segs {
			height: 44px;
		}
		.range-row {
			top: 44px;
			height: 28px;
		}
		.ruler-row {
			top: 72px;
			height: 34px;
		}
		.film-pin {
			top: 106px;
		}
		.add,
		.insert,
		.zoom-btns button {
			position: relative;
		}
		/* 手指點得到的範圍至少 44×44（U24），看起來不變。段列最上面幾 px 被場地和時間軸的分界蓋著，
		   所以往下多撐：蓋到重複列的上緣（段列疊在重複列上面），那裡左欄只有字。 */
		.insert::after,
		.add::after,
		.add-after::after,
		.zoom-btns button::after {
			content: '';
			position: absolute;
		}
		/* 「插入八拍」夠寬，只往上下加高 */
		.insert::after {
			inset: -6px 0 -21px;
		}
		/* 「＋」往左蓋到「插入八拍」的右邊一點（它還有 44 寬），往右不蓋到段 */
		.add::after {
			inset: -6px -6px -21px -18px;
		}
		/* 段右端的「＋」：左右各蓋到段一點（它在段上面，z 1）；往下不出段列，不搶重複那一條（手指一滑是拉範圍），
		   所以只有約 34 高 */
		.add-after::after {
			inset: -8px -15px -13px;
		}
		/* 八拍尺的放大縮小：下面是站位列（疊在八拍尺上面），所以往上多撐到重複列的左欄（只有字）。
		   左右：「−」往左蓋到「八拍」兩個字，「＋」往左蓋到倍數；「符合寬度」只撐到左欄的右邊，不搶八拍尺的開頭
		   （點八拍尺是移播放頭），所以只有約 38 寬 */
		.zoom-btns button::after {
			inset: -18px 0 -6px -23px;
		}
		.lab.zoom {
			gap: 4px;
		}
		.zoom-val {
			min-width: 22px;
		}
		.zoom-btns .fit {
			margin-left: 10px;
		}
		.zoom-btns .fit::after {
			left: -10px;
			right: -6px;
		}
	}
	.trk {
		position: relative;
		flex: none;
		height: 100%;
	}
	.seg {
		position: absolute;
		top: 4px;
		bottom: 4px;
		border-radius: 6px;
		padding: 0 24px 0 8px;
		justify-content: flex-start;
		/* 段名後面放不下秒數（很短的口號段）：秒數換到下一行，不被右邊留給「＋」的位置切掉（U71） */
		flex-wrap: wrap;
		align-content: center;
		gap: 0 8px;
		font-size: 12px;
		line-height: 1;
		color: #fff;
		overflow: hidden;
		white-space: nowrap;
		border: none;
		box-shadow: inset 0 -2px 0 rgba(0, 0, 0, 0.15);
	}
	/* 很短的段撐到最小寬度，會疊到下一段的開頭：疊在上面，才點得到。 */
	.seg.short {
		z-index: 1;
	}
	/* 有「找不到音樂」「載入中」標籤時不換行：三樣東西換成三行擠不下，照原本縮成「…」 */
	.seg:has(.flag) {
		flex-wrap: nowrap;
	}
	/* 字放不下用「…」（完整的字在 title）：先縮 BPM／秒數，再縮段名。 */
	.seg > * {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.seg > b {
		flex: none;
		max-width: 100%;
	}
	.seg .meta {
		flex: 0 100 auto;
		font-variant-numeric: tabular-nums;
	}
	.seg.music {
		background: var(--mat, #2f66b8);
	}
	.seg.music:hover {
		background: var(--mat-deep, #1d4489);
	}
	/* 夠深：白字（段名、秒數）看得清楚 */
	.seg.chant {
		background: #8e5a1a;
	}
	.seg.chant:hover {
		background: #774b15;
	}
	.seg.missing,
	.seg.missing:hover {
		background: var(--danger, #c8372d);
	}
	.flag {
		padding: 1px 5px;
		border-radius: 4px;
		background: #fff;
		color: var(--danger, #c8372d);
		font-weight: 700;
		font-size: 11px;
	}
	/* 音樂還在載入（回上次那支，#379）：不是錯，不用紅字 */
	.flag.loading {
		color: var(--ink, #1f2433);
		font-weight: 400;
	}
	.empty,
	.lanes-empty span {
		position: absolute;
		left: 12px;
		top: 50%;
		transform: translateY(-50%);
		white-space: nowrap;
		color: var(--muted, #66718a);
	}
	.put-music-row {
		position: relative;
		height: 64px;
	}
	.put-music-box {
		position: absolute;
		left: calc(var(--lab-w) + 12px);
		top: 50%;
		transform: translateY(-50%);
		display: flex;
		gap: 12px;
		align-items: center;
		white-space: nowrap;
		color: var(--muted, #66718a);
	}
	.put-music {
		position: relative;
		min-height: 48px;
		padding: 10px 28px;
		font-size: 16px;
	}
	.put-music:focus-within {
		outline: 2px solid var(--sel, #19b4d8);
		outline-offset: 2px;
	}
	.put-music input {
		position: absolute;
		width: 1px;
		height: 1px;
		opacity: 0;
		pointer-events: none;
	}
	.lanes-empty {
		position: relative;
		height: 44px;
		border-bottom: none;
	}
	.lanes-empty span {
		left: calc(var(--lab-w) + 12px);
	}
	/* 重複範圍那一條：拖出 A 到 B。範圍是藍色的帶子，重複關著時變淡；A、B 是兩頭的把手。 */
	.range-row .lab {
		font-size: 11px;
	}
	.range-strip {
		cursor: crosshair;
		touch-action: none;
		user-select: none;
		background: var(--surface-2, #f6f8fb);
	}
	.range {
		position: absolute;
		top: 2px;
		bottom: 2px;
		border-radius: 4px;
		background: color-mix(in srgb, var(--mat, #2f66b8) 30%, transparent);
		border: 1px solid var(--mat, #2f66b8);
	}
	.range.off {
		background: color-mix(in srgb, var(--mat, #2f66b8) 10%, transparent);
		border-style: dashed;
	}
	.range.only-a {
		width: 0;
		border-width: 0 0 0 2px;
		border-radius: 0;
		background: none;
	}
	.grip {
		position: absolute;
		top: -1px;
		bottom: -1px;
		display: flex;
		align-items: center;
		padding: 0 3px;
		font-size: 10px;
		font-weight: 700;
		line-height: 1;
		color: #fff;
		background: var(--mat, #2f66b8);
		cursor: ew-resize;
	}
	.grip.a {
		left: -1px;
		border-radius: 4px 0 0 4px;
	}
	.grip.b {
		right: -1px;
		border-radius: 0 4px 4px 0;
	}
	/* 範圍很窄（例：一拍）時，兩個把手擺到帶子外面，才不會疊在一起、按不到 A */
	.range.narrow .grip.a {
		left: auto;
		right: 100%;
	}
	.range.narrow .grip.b {
		right: auto;
		left: 100%;
	}
	/* 窄範圍貼著流程開頭：A 外面沒地方（會躲到左邊名字欄底下），A 留在裡面，B 往右讓開 */
	.range.narrow.at-start .grip.a {
		left: -1px;
		right: auto;
	}
	.range.narrow.at-start .grip.b {
		left: max(100%, 16px);
	}
	.only-a .grip.a {
		left: -2px;
	}
	/* 起播點：播放中在那一條上畫一個小三角，停下來播放頭回到這裡 */
	.start-mark {
		position: absolute;
		bottom: 0;
		margin-left: -5px;
		border: 5px solid transparent;
		border-bottom: 7px solid var(--now, #f2542d);
		border-top: none;
		pointer-events: none;
	}
	.ruler {
		cursor: ew-resize;
		touch-action: none;
		user-select: none;
	}
	.tk {
		position: absolute;
		bottom: 0;
		width: 1px;
		height: 5px;
		background: #c3cad7;
	}
	.tk.big {
		height: 14px;
		background: #4a5675;
	}
	.tk span {
		position: absolute;
		left: 4px;
		top: -7px;
		font-size: 11px;
		font-weight: 700;
		color: var(--text, #1a2238);
		font-variant-numeric: tabular-nums;
		/* 刻度只有 1px 寬：不擋的話「0 秒」會在空白處斷成兩行 */
		white-space: nowrap;
	}
	/* 播放頭：八拍尺上的三角形，和往下貫穿整個時間軸的線。 */
	.ph-head {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 2px;
		margin-left: -1px;
		background: var(--now, #f2542d);
		pointer-events: none;
	}
	.ph-head::before {
		content: '';
		position: absolute;
		top: 0;
		left: -5px;
		border: 6px solid transparent;
		border-top: 8px solid var(--now, #f2542d);
		border-bottom: none;
	}
	.ph {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 2px;
		margin-left: -1px;
		background: var(--now, #f2542d);
		/* 在走位條（z 5）底下：播放頭停在走位條端點上時，按到的是端點 */
		z-index: 4;
		cursor: ew-resize;
	}
	/* 拖得到的範圍比線寬一點 */
	.ph::before {
		content: '';
		position: absolute;
		top: 0;
		bottom: 0;
		left: -3px;
		right: -3px;
	}
</style>
