<script lang="ts">
	// 拍點格子：像紙本八拍表，動作碰到的每個八拍一排 8 個數字格，下面是拍子、步驟、手位三條。
	// 點一格選一拍；按住 Shift 點另一格選一段；也可以在數字格或拍點條的空格上按住拖過幾拍。
	// 選好就在選的拍旁邊跳出拍點小窗，裡面有給誰、＋、－ 和三種拍點的按鈕（那一排沒整排看得到就先捲進來，U86）。
	// 點 down、up 就放滿選到的拍；放完拍子、步驟、手位，選取都跳到下一拍。重新選拍（沒按 Shift）時「給誰」回到全部。
	// 按住 Shift 時小窗不擋點擊，點得到小窗下面的格子（跨八拍選拍）。
	// 選好拍按 ⌘C／Ctrl+C（或小窗的「複製」）複製選的拍裡的拍點，到同一個或別的動作選一拍按 ⌘V（「貼上」）貼上。
	// 步驟放滿選到的拍，手位只放在選到的第一拍；兩條都可以自己打字，這支流程還有拍點用到的字變成按鈕（清掉最後一個就不見，U16）。
	// 格子對齊音樂的整拍（動作從 & 開始也一樣），動作外面的格子變淡、不能選。
	// 一格分前後兩個半格：從 & 開始或結束的拍點只塗半格；點這種拍點，選回它原本的範圍（也從 & 開始）。
	// 跨八拍的拍點：字寫在第一段至少一拍寬的，接下去的寫「…字」；從 & 開始的一拍兩段都只有半格，字只寫一次（U85）。
	// 字放不下時往右邊空著的格子寫：手位的小牌子變寬，半格的拍子、步驟字寫在旁邊（U84、U85）。
	// 點格子上的拍點，小窗上面寫出它的全文和給誰。
	// 現在播到的那一拍有標記。格子上、小窗的按鈕上按方向鍵左右移選取，加 Shift 延長選取（U112）；格子、小窗裡按 Delete／Backspace 清掉選的拍裡的拍點。
	// 放之前選「給誰」：全部、動作裡的任務角色或隊員（選單分「任務角色」「隊員」兩組）。給不同人的拍點疊在同一拍時，那一條往下多開一軌。
	// 規則（在動作裡、整數拍、只有 down／up、給的人在動作裡）都交給流程核心；被擋就顯示原因。
	// 選的拍和給誰放在編輯 session（session.beats，選拍的規則在那裡）；這裡只管選拍的指標、焦點和畫格子。
	// 拍子那條上面一直有一條「環節」（環節的顏色，寫種類和名字），標了拍的範圍從上到下鋪同色淡底、左右畫線；
	// 小窗也有一列「環節」：現有環節的按鈕（把選的拍標給它）、種類、名字、加入（名字欄按 Enter 也行）、清掉。
	// 種類預設接在上一個環節後面（上法 → 中段 → 轉接 → 下法）。
	// 還沒記成功率的動作加第一個環節，就開始記成功率；拍清光的環節自動刪掉，有記號時小窗裡先問（規則在流程核心）。
	// 點環節的色條：選到它的拍，記住點的是這一條，環節列多出改它名字、種類、顏色的地方，「清掉」只清（刪掉）這一條；
	// 選的拍變了就不記了。自己選的拍剛好是環節的拍時改它，有兩個以上（金字塔佔同樣的拍）改排前面的那個。
	// 口號段不數拍、沒有格子：直接一列「環節」，環節按鈕照加的先後排、種類、名字、加入；
	// 點一個環節選它，可以改名字、種類、顏色，或按清掉刪掉它（有記號先問）。
	import { composing } from '#lib/ime.js';
	import { untrack } from 'svelte';
	import { GAP, placeCuePop } from '#lib/cue-pop.js';
	import { getEditor } from '#lib/editor.svelte.js';
	import { roleText, whyText } from '#lib/reason-text.js';
	// 改名 msg：這個檔的 m 是動作裡的一個人
	import { m as msg } from '#lib/paraglide/messages.js';
	import { both, KEYS } from '#lib/shortcuts.js';
	import { getEditorSession } from '#lib/editor-session.svelte.js';
	import { cellIn, firstCell, fits } from '#lib/beat-selection.svelte.js';
	import { popover } from '#lib/popover.svelte.js';
	import ConfirmList from './ConfirmList.svelte';
	import { touchOnUnpicked } from './pointer';
	import { ownsKey } from '#lib/key-owner.js';
	import { revealAlert } from './reveal';
	import {
		COUNT_WORDS,
		CUE_KIND_LABELS,
		CUE_KINDS,
		HALF_BEATS_PER_BEAT as BEAT,
		MOTION_WORDS,
		PHASE_COLORS,
		phaseKindsFor,
		phaseKindWhy,
		phaseWhy,
		STEP_WORDS,
		actionEights,
		beatSpanWhy,
		cueLabels,
		toPosition,
		copyCues,
		cueWhy,
		cueWordWhy,
		memberName,
		nextPhaseKind,
		phaseColor,
		sameWho,
		usedWords,
		whoWhy,
		type Action,
		type Command,
		type Cue,
		type CueKind,
		type Flow,
		type Phase,
		type PhaseChange,
		type PhaseKind,
		type Who
	} from '#lib/core';

	interface Props {
		/** 選到的動作（session 選的那個；選的拍跟著它）。 */
		action: Action;
		/** 指標位置 → 對到的格子（身上有 data-at）。預設照格子在畫面上的範圍找最近的；jsdom 算不了版面，測試換掉（ADR 0002）。 */
		cellAt?: (sheet: HTMLElement, x: number, y: number) => HTMLElement;
	}

	let { action, cellAt = nearestCell }: Props = $props();

	const session = getEditorSession();
	/** 播放頭從編輯器 module 的播放拿：標出現在播到的那一拍。 */
	const { playback } = getEditor();
	const flow = $derived(session.flow!);

	const cols = Array.from({ length: 8 }, (_, c) => c);
	/** 三條由上往下，排在每個八拍的數字格下面。 */
	const LANES = CUE_KINDS.map((kind) => ({ kind, label: whyText(CUE_KIND_LABELS[kind]) }));

	const segment = $derived(flow.segments.find((s) => s.id === action.segmentId) ?? null);
	/** 步驟、手位的按鈕：內建的字，加上這支流程用過的字（打開別人的流程檔也看得到）。 */
	const wordRows = $derived.by(() => {
		const used = usedWords(flow);
		return [
			{
				kind: 'step' as const,
				label: whyText(CUE_KIND_LABELS.step),
				words: [...STEP_WORDS, ...used.step],
				tip: msg.cue_grid_step_tip(),
				typeLabel: msg.cue_grid_type_step(),
				addLabel: msg.cue_grid_add_step(),
				clearLabel: msg.cue_grid_clear_step()
			},
			{
				kind: 'motion' as const,
				label: whyText(CUE_KIND_LABELS.motion),
				words: [...MOTION_WORDS, ...used.motion],
				tip: msg.cue_grid_motion_tip(),
				typeLabel: msg.cue_grid_type_motion(),
				addLabel: msg.cue_grid_add_motion(),
				clearLabel: msg.cue_grid_clear_motion()
			}
		];
	});
	/** 「給誰」的選項：全部、動作裡出現的任務角色、動作裡的隊員（照這個順序編號，選單的 value 是編號）。 */
	const whoOptions = $derived.by(() => {
		const roles = [...new Set(action.members.flatMap((m) => (m.role === null ? [] : [m.role])))];
		return [
			{ label: msg.cue_grid_everyone(), who: null as Who },
			...roles.map((role) => ({ label: roleText(role), who: { role } as Who })),
			...action.members.map((m) => ({ label: memberName(flow, m.memberId), who: { member: m.memberId } as Who }))
		];
	});
	/** 選單裡的兩組：任務角色、隊員（編號接在「全部」後面）。 */
	const whoGroups = $derived.by(() => {
		const opts = whoOptions.map((o, i) => ({ ...o, i }));
		return [
			{ label: msg.cue_grid_positions(), options: opts.filter((o) => o.who !== null && 'role' in o.who) },
			{ label: msg.cue_grid_athletes(), options: opts.filter((o) => o.who !== null && 'member' in o.who) }
		].filter((g) => g.options.length);
	});
	const phases = $derived(action.successRate?.phases ?? []);
	/** 這個動作的大類能用的環節種類；只有一種就不給選，沒有（舞蹈、其他）就不能加環節。 */
	const kinds = $derived(phaseKindsFor(action.category));
	const kindLabel = (k: PhaseKind) => whyText(phaseKindWhy(k));
	/** 環節的名字照畫面的語言寫：種類翻，教練取的名字照原樣。 */
	const phaseLabel = (p: Phase) => whyText(phaseWhy(p));
	/** 小窗裡加新環節的種類和名字。 */
	let phaseKind = $state<PhaseKind>('load');
	let phaseName = $state('');
	/** 按住 Shift：小窗不吃點擊，點得到下面的格子。 */
	let through = $state(false);
	/** 複製完的提示（「複製了 3 個拍點」）；重新開小窗就收掉。 */
	let copyNote = $state('');
	/** 口號段點選的環節 id。 */
	let chosen = $state<string | null>(null);
	/** 點格子上的拍點選到的那一個：小窗寫出它的全文（窄格子寫不下、觸控沒有滑鼠移上去看，U84）。 */
	let tapped = $state.raw<Cue | null>(null);

	/** 自己打的字，步驟和手位各一格。 */
	let custom = $state({ step: '', motion: '' });
	/** 動作碰到的每個八拍，和切進去的拍點、環節（切法、字寫在哪一段、往右能寫多寬都在流程核心）。 */
	const slices = $derived(cueLabels(actionEights(action)));
	/** 動作碰到的八拍（從 0 起）。 */
	const eights = $derived(slices.map((s) => s.eight));

	/** 選到的拍、給誰（session 管）：選的拍從 from 那一拍到 to 那一拍（從動作開始算的半拍，各佔一拍）。 */
	const beats = session.beats;
	const sel = $derived({ from: beats.from, to: beats.to });
	/** 被擋的原因，和等教練回答的環節改動（會刪掉有記號的環節）。 */
	const ask = session.changeAsk({ confirmLabel: msg.segment_confirm_delete() });

	/** 拍點小窗開著沒；拖的時候先收起來，放開才跳出來。 */
	let pop = $state(false);
	let dragging = $state(false);
	let wrapEl = $state<HTMLElement>();
	/** 數字格那一塊：在這裡按下由 dragStart 決定選拍還是收小窗；下面留給小窗的空白不算。 */
	let sheetEl = $state<HTMLElement>();
	let popEl = $state<HTMLElement>();
	/** 小窗在格子框裡的位置（小窗開在最上層，放的時候再加上格子框在畫面上的左上角）。 */
	let popPos = $state({ top: 0, left: 0, arrow: 0, above: false });
	/** 格子下面一直留著的空位（小窗最高那次的高度）：只長不縮，關掉小窗時捲動長度不會變短，畫面不會跳。 */
	let reserve = $state(0);
	/** 選的那一排（數字格到手位）有一部分在右邊欄看得到的範圍外時，捲到剛好看得到：自己選拍（U86）、放完自動跳到下一拍時。 */
	let follow = false;
	/** 按的是小窗裡的按鈕（＋－、放拍點）：小窗留在原地，按鈕不會從滑鼠下面跑掉。 */
	let hold = false;
	/** 視窗多寬多高；變了小窗就重新放。 */
	let winW = $state(0);
	let winH = $state(0);
	/** 小窗比看得到的範圍高（矮視窗、iPad 橫放）：縮矮、裡面自己捲。 */
	let popScrolls = $state(false);
	const whoIndex = $derived(Math.max(0, whoOptions.findIndex((o) => sameWho(o.who, beats.who))));

	const hasCells = $derived(fits(action, firstCell(action)));
	/** 第 h 個半拍有沒有選到。 */
	const covered = (h: number) => beats.covers(h);
	/** 這一格（從 at 開始）有選到（前半或後半）。 */
	const isSel = (at: number) => covered(at) || covered(at + 1);
	/** 現在播到的那一格（從動作開始算）；播放頭不在這個段就是 null。 */
	const nowCell = $derived.by(() => {
		if (!segment) return null;
		const pos = toPosition(flow, playback.sec);
		return pos?.segmentId === segment.id ? cellIn(action, pos.at - action.start) : null;
	});
	const selLen = $derived(beats.len);
	/** 音樂段點色條選到的環節 id，和點的時候選到的拍；選的拍變了、自己點格子選拍就不記了（見下面的 $effect、dragStart）。 */
	let picked = $state<{ id: string; at: number; len: number } | null>(null);
	$effect(() => {
		const { from } = sel;
		const len = selLen;
		untrack(() => {
			if (picked && (picked.at !== from || picked.len !== len)) picked = null;
		});
	});
	/** 點色條選到、還在的那條環節。 */
	const pickedPhase = $derived(phases.find((p) => p.id === picked?.id));
	/**
	 * 可以改的環節：音樂段是點色條選到的那條，不然是選的拍剛好是它的拍的那個（有兩個以上改排前面的）；
	 * 口號段是點選的那個；沒有就 null。
	 */
	const editing = $derived(
		(segment?.kind === 'music'
			? (pickedPhase ?? phases.find((p) => p.beats?.at === sel.from && p.beats.len === selLen))
			: phases.find((p) => p.id === chosen)) ?? null
	);

	// 只在值變了才通知（action 每次改流程都是新物件）。
	const actionId = $derived(action.id);

	// 換動作就收掉小窗和問題（選的拍由 session 從第一拍開始）。
	$effect(() => {
		void actionId;
		untrack(() => {
			ask.clear();
			pop = false;
			chosen = null;
			phaseKind = nextPhaseKind(action.category, phases.at(-1)?.kind) ?? 'load';
		});
	});

	// 換了大類，選的種類不能用了就換成新大類預設的。
	const category = $derived(action.category);
	$effect(() => {
		void category;
		untrack(() => {
			if (!kinds.includes(phaseKind)) phaseKind = nextPhaseKind(category, phases.at(-1)?.kind) ?? 'load';
		});
	});

	/** 「3-5 到 3-6・2 拍」；只有一拍是「3-5・1 拍」。from 從動作開始算。 */
	const spanText = (from: number, len: number) => (segment ? whyText(beatSpanWhy(segment, action.start + from, len)) : '');

	/** 送指令給問教練；成功（問了答好也算）才跑 after。回有沒有馬上成功。 */
	function send(cmd: Command, after?: () => void): boolean {
		hold = pop;
		// 問了答好才成功：小窗也留在原地。
		const done = () => {
			hold = pop;
			after?.();
		};
		return ask.send(cmd, { done }).kind === 'ok';
	}

	function openPop() {
		hold = false;
		follow = true;
		tapped = null;
		copyNote = '';
		ask.clear();
		pop = true;
	}

	/** 拖拉選拍：pointer 按下過、還沒收到 click（點一下時 pointerdown 已經選好，click 不用再選）。 */
	let pointerSel = false;

	/** 手指按在沒選到的格子上：先不選（可能是要捲畫面）；放開了才選這一拍，被系統打斷（捲動了）就不選。 */
	let tapAt: number | null = null;

	function dragStart(e: PointerEvent) {
		if (e.button !== 0) return;
		const el = (e.target as Element).closest<HTMLElement>('[data-at]');
		const at = Number(el?.dataset.at);
		// 點到格子的空白、標籤，或不是這個動作的拍：收掉小窗。
		if (!el || !fits(action, at)) {
			pop = false;
			return;
		}
		pointerSel = true;
		// 手指：選到的格子上才拖得動（拖過幾拍）；沒選到的一滑是捲動（docs/adr/0005-ipad-touch.md）。
		if (touchOnUnpicked(e, isSel(at))) {
			tapAt = at;
			return;
		}
		// 自己選拍（不是點色條）：不記剛才點的那條，剛好是兩個環節的拍時改排前面的。
		picked = null;
		beats.click(at, e.shiftKey);
		dragging = true;
		// 抓住指標：拖過變淡（disabled）的格子、拖出格子外都收得到。
		(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
	}

	function dragMove(e: PointerEvent) {
		if (!dragging) return;
		const el = cellAt(e.currentTarget as HTMLElement, e.clientX, e.clientY);
		beats.dragTo(Number(el.dataset.at));
	}

	function dragEnd() {
		if (tapAt !== null) {
			picked = null;
			beats.click(tapAt);
		}
		if (dragging || tapAt !== null) openPop();
		dragCancel();
	}
	function dragCancel() {
		tapAt = null;
		dragging = false;
	}

	function grow(step: 1 | -1) {
		hold = pop;
		beats.grow(step);
	}

	/** 拍子、步驟放滿選到的拍；手位只放在第一拍。放完選取跳到下一拍。 */
	function place(kind: CueKind, word: string): boolean {
		const len = kind === 'motion' ? BEAT : selLen;
		const placed = send({ name: 'placeCue', args: [action.id, { kind, at: sel.from, len, word, who: beats.who }] });
		if (placed && beats.next()) follow = pop;
		return placed;
	}

	function addCustom(kind: 'step' | 'motion') {
		const word = custom[kind].trim();
		if (word && place(kind, word)) custom[kind] = '';
	}

	/** Enter 也能加入；中文輸入法還在選字時按的 Enter 不算（Safari 選字時 keyCode 是 229）。 */
	function onCustomKey(e: KeyboardEvent, kind: 'step' | 'motion') {
		if (e.key !== 'Enter' || composing(e)) return;
		e.preventDefault();
		addCustom(kind);
	}

	/** 把選的拍標給現有的環節。 */
	function markPhase(phaseId: string) {
		const { from } = sel;
		const len = selLen;
		send({ name: 'markPhaseBeats', args: [action.id, phaseId, from, len] });
	}

	/** 清掉環節：點了色條就只清那一條（拍整個清光，刪掉）；不然清掉選的拍裡環節標的拍，拍清光的環節刪掉。有記號先問。 */
	function clearPhases() {
		const id = pickedPhase?.id;
		const { from, to } = sel;
		if (id) send({ name: 'deletePhase', args: [action.id, id] });
		else send({ name: 'clearPhaseBeats', args: [action.id, from, to + BEAT] });
	}

	/** 加環節（種類、名字）：音樂段標上選的拍，口號段加在最後。下一個環節的種類預設接在它後面。 */
	function addNewPhase() {
		const beats = segment?.kind === 'music' ? { at: sel.from, len: selLen } : null;
		const kind = kinds.length > 1 ? phaseKind : kinds[0];
		send(
			{ name: 'addPhase', args: [action.id, { kind, name: phaseName, beats }] },
			() => {
				phaseName = '';
				phaseKind = nextPhaseKind(action.category, kind) ?? kind;
			}
		);
	}

	/** 環節名字欄按 Enter 就加入（選字中的 Enter 不算）。 */
	function onPhaseKey(e: KeyboardEvent, add: () => void) {
		if (e.key !== 'Enter' || composing(e)) return;
		e.preventDefault();
		add();
	}

	/** 口號段刪掉點選的環節。 */
	function deleteChosen() {
		const id = chosen;
		if (id) send({ name: 'deletePhase', args: [action.id, id] });
	}

	/** 改環節的名字、種類、顏色。 */
	function editPhase(id: string, change: PhaseChange) {
		send({ name: 'updatePhase', args: [action.id, id, change] });
	}

	function clear(kind: CueKind) {
		send({ name: 'clearCues', args: [action.id, kind, sel.from, sel.to + BEAT] });
	}

	/** 複製選的拍裡的拍點（位置從選的第一拍算）。 */
	function copy() {
		hold = pop;
		const cues = copyCues(action, sel.from, sel.to + BEAT);
		if (cues.length) beats.copied = cues;
		const copied = cues.length === 1 ? msg.cue_grid_copied_one : msg.cue_grid_copied;
		copyNote = cues.length ? copied({ n: cues.length, key: KEYS.paste.mac }) : msg.cue_grid_nothing_copied();
	}

	/** 把複製的拍點從選的第一拍開始貼上。 */
	function paste() {
		copyNote = '';
		send({ name: 'pasteCues', args: [action.id, sel.from, beats.copied] });
	}

	/**
	 * 格子、小窗裡的按鍵（不在打字）：Delete／Backspace 清掉選的拍裡每一種拍點（整個動作不刪，表單攔下來）；
	 * ⌘C／Ctrl+C 複製、⌘V／Ctrl+V 貼上。
	 */
	function sheetKey(e: KeyboardEvent) {
		if (ownsKey(e.target, e.key)) return;
		const key = e.key.toLowerCase();
		const mod = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey;
		if (e.key === 'Delete' || e.key === 'Backspace') {
			e.preventDefault();
			send({ name: 'clearCues', args: [action.id, null, sel.from, sel.to + BEAT] });
		} else if (mod && key === 'c') {
			e.preventDefault();
			copy();
		} else if (mod && key === 'v') {
			e.preventDefault();
			paste();
		} else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && popEl?.contains(e.target as Node)) {
			// 小窗裡的方向鍵也移拍的選取（U112）：焦點留在按的鈕上、小窗不動；移不動也不給頁面（不移播放頭）。
			e.preventDefault();
			hold = pop;
			beats.arrow(e.key === 'ArrowRight' ? 1 : -1, e.shiftKey);
		}
	}

	/** 按住、放開 Shift（視窗失焦也算放開）。 */
	function shiftKey(e: KeyboardEvent) {
		if (e.key === 'Shift') through = e.type === 'keydown';
	}
	/** 滑鼠一動就照實對一次 Shift：放開沒收到（Cmd+Shift 截圖會吃掉 keyup）也不會一直半透明。 */
	function shiftSync(e: PointerEvent) {
		through = e.shiftKey;
	}

	/** 點一個拍點或環節：選回它原本的範圍（從 & 開始的也照實）；拍點的「給誰」也換成它的。 */
	function pick(range: { at: number; len: number }, cueWho?: Who) {
		beats.pick(range, cueWho);
		openPop();
	}

	/** 點格子上的拍點：選回它的拍，小窗寫出它的全文。 */
	function pickCue(cue: Cue) {
		pick(cue, cue.who);
		tapped = cue;
	}
	/** 點了的拍點還在、選的拍還是它的拍：「手位：touchdown（上層）」；不然是空的。 */
	const tappedText = $derived.by(() => {
		const c = tapped;
		if (!c || !(action.cues ?? []).includes(c) || c.at !== sel.from || c.len !== selLen) return '';
		const word = whyText(cueWordWhy(c.kind, c.word));
		const to = whyText(whoWhy(flow, c.who));
		const cue = to ? msg.eight_count_with_role({ name: word, role: to }) : word;
		return msg.cue_grid_picked_cue({ kind: whyText(CUE_KIND_LABELS[c.kind]), cue });
	});

	/** 點環節的色條：選到它的拍，記住點的是這一條。 */
	function pickPhase(id: string, range: { at: number; len: number }) {
		pick(range);
		picked = { id, at: sel.from, len: selLen };
	}

	/** 方向鍵：左右移選取；加 Shift 延長或縮短（規則在 session）。焦點跟著動的那一端。 */
	function arrowKey(e: KeyboardEvent) {
		const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
		if (!dir) return;
		e.preventDefault();
		const to = beats.arrow(dir, e.shiftKey);
		if (to === null) return;
		openPop();
		wrapEl?.querySelector<HTMLElement>(`.cell[data-at="${to}"]`)?.focus();
	}

	/** 往上找會捲動的那一層（編輯頁右邊欄）。 */
	function scrollBox(el: HTMLElement): HTMLElement {
		let p = el.parentElement;
		while (p && !/(auto|scroll)/.test(getComputedStyle(p).overflowY)) p = p.parentElement;
		return p ?? document.documentElement;
	}

	// 拍點小窗放在選的拍下面（手位那條下面），畫面下面放不下就放上面；選的那一排沒整排看得到就先捲進來（不然不捲）。
	// 按小窗裡的按鈕時小窗不動，只有尖角跟著選取（規則在 placeCuePop）。
	$effect(() => {
		if (!pop || dragging || !wrapEl || !popEl) return;
		void flow;
		void ask.error;
		void ask.question;
		void winW; // 視窗變大變小，小窗也重新放
		void winH;
		const held = hold;
		hold = false;
		const q = (s: string) => wrapEl!.querySelector<HTMLElement>(s);
		// 選取碰到的第一格、最後一格（從 & 開始的選取，頭尾各碰到半格）。
		const [first, last] = [cellIn(action, sel.from), cellIn(action, sel.to + 1)];
		const head = q(`.cell[data-at="${first}"]`);
		const a = q(`.slot.motion[data-at="${first}"]`);
		const b = q(`.slot.motion[data-at="${last}"]`);
		if (!head || !a || !b) return;
		const box = scrollBox(wrapEl);
		// 小窗不會被右邊欄裁掉，下面可以開到畫面底（蓋住時間軸，離底邊留一點）；上面只算到右邊欄的頂端（再上面是分頁列、上方列）。
		const viewTop = box.getBoundingClientRect().top;
		const viewBottom = innerHeight - GAP;
		// 最寬跟格子框一樣、最高是看得到的範圍（再高就裡面自己捲）；先設好寬高再量高度
		popEl.style.width = `min(480px, ${wrapEl.clientWidth}px)`;
		popEl.style.maxHeight = `${viewBottom - viewTop}px`;
		const h = popEl.offsetHeight;
		popScrolls = popEl.scrollHeight > popEl.clientHeight;
		untrack(() => {
			if (h + GAP > reserve) reserve = h + GAP;
		});
		// 選的拍（或自動跳到的下一拍）那一排在畫面下面看不到：往下捲剛好看得到那一排就好。
		let scrolled = false;
		if (follow) {
			follow = false;
			const view = box.getBoundingClientRect();
			const over = b.getBoundingClientRect().bottom - view.bottom;
			if (over > 0) {
				box.scrollTop += Math.min(over + GAP, head.getBoundingClientRect().top - view.top);
				scrolled = true;
			}
		}
		const wrap = wrapEl.getBoundingClientRect();
		const view = { top: viewTop, bottom: viewBottom };
		const rect = (el: HTMLElement) => {
			const r = el.getBoundingClientRect();
			return { top: r.top - wrap.top, bottom: r.bottom - wrap.top, left: r.left - wrap.left, right: r.right - wrap.left };
		};
		const [ra, rb, rh] = [rect(a), rect(b), rect(head)];
		const sameRow = ra.top === rb.top;
		const mid = (ra.left + rb.right) / 2;
		popPos = placeCuePop({
			sel: { top: rh.top, bottom: rb.bottom, left: sameRow ? ra.left : 0, right: sameRow ? rb.right : wrap.width },
			arrowAbove: sameRow ? mid : (ra.left + ra.right) / 2,
			arrowBelow: sameRow ? mid : (rb.left + rb.right) / 2,
			pop: { w: popEl.offsetWidth, h },
			wrapW: wrapEl.clientWidth,
			view: { top: view.top - wrap.top, bottom: view.bottom - wrap.top },
			rowH: (head.parentElement as HTMLElement).offsetHeight + 10,
			cur: held && !scrolled ? untrack(() => popPos) : null
		});
	});

	/** 給 popover 的 place：格子框在畫面上的左上角加上小窗在格子框裡的位置（右邊欄捲動時跟著格子走）。 */
	function placePop() {
		const r = wrapEl!.getBoundingClientRect();
		return { top: r.top + popPos.top, left: r.left + popPos.left };
	}

	/** 範圍 [lo, hi] 離 v 多遠（在裡面是 0）。 */
	const dist = ([lo, hi]: [number, number], v: number) => (v < lo ? lo - v : v > hi ? v - hi : 0);
	function nearest(els: HTMLElement[], span: (r: DOMRect) => [number, number], v: number) {
		let best = els[0];
		for (const el of els) {
			if (dist(span(el.getBoundingClientRect()), v) < dist(span(best.getBoundingClientRect()), v)) best = el;
		}
		return best;
	}
	/** 先找 y 最近的那個八拍，再找那一排 x 最近的數字格。 */
	function nearestCell(sheet: HTMLElement, x: number, y: number): HTMLElement {
		const row = nearest([...sheet.querySelectorAll<HTMLElement>('.row')], (r) => [r.top, r.bottom], y);
		return nearest([...row.querySelectorAll<HTMLElement>('.cell')], (r) => [r.left, r.right], x);
	}

	/** 某一個八拍裡的拍點、環節：每個從這個八拍的第 start 個半格到第 end 個半格（不含 end）；疊在一起的拍點在下一軌。 */
	const inEight = (e: number) => slices.find((s) => s.eight === e)!;

	/** 「1-1 到 1-3」：spanText 的範圍，不帶拍數。 */
	const rangeOf = (at: number, len: number) => (segment ? whyText(beatSpanWhy(segment, action.start + at, len).range) : '');

	/** 一個八拍裡環節有幾排：排到第幾排（流程核心算的，金字塔佔同樣拍的往下多一排），至少一排。 */
	const phaseTracks = (e: number) => Math.max(1, ...inEight(e).phases.map((p) => p.row + 1));

	/** 一個八拍裡三條的排法：每條從第幾列開始、有幾軌（至少一軌）；第 1 列是數字格，第 2 列起是環節。 */
	function layout(e: number) {
		// 第 2 行起是環節列；舞蹈、其他沒有環節，拍子列往上補。
		let row = kinds.length ? 2 + phaseTracks(e) : 2;
		return LANES.map((lane) => {
			const ps = inEight(e).cues.filter((p) => p.cue.kind === lane.kind);
			const tracks = Math.max(1, ...ps.map((p) => p.track + 1));
			const placed = { ...lane, row, tracks, pieces: ps };
			row += tracks;
			return placed;
		});
	}
</script>

<div class="cues" role="group" aria-label={msg.cue_grid_cues()}>
	<span class="cap">{msg.cue_grid_cues()}</span>
	{#if segment?.kind !== 'music'}
		<p class="muted">{msg.cue_grid_chant_no_cues()}</p>
		{#if kinds.length}<div class="pop-row phase" role="group" aria-label={msg.cue_grid_phase()}>
			<span class="lbl">{msg.cue_grid_phase()}</span>
			<div class="words">
				{#each phases as p (p.id)}
					<button
						type="button"
						class="word phase"
						style:--c={phaseColor(p)}
						aria-label={msg.cue_grid_phase_named({ phase: phaseLabel(p) })}
						aria-pressed={p.id === chosen}
						onclick={() => (chosen = chosen === p.id ? null : p.id)}>{phaseLabel(p)}</button
					>
				{/each}
				{@render adder(addNewPhase)}
			</div>
			<button type="button" class="clear" aria-label={msg.cue_grid_clear_phases()} disabled={!editing} onclick={deleteChosen}
				>{msg.cue_grid_clear()}</button
			>
			{#if editing}{@render edit(editing)}{/if}
		</div>{/if}
		{@render asks()}
	{:else if !hasCells}
		<p class="muted">{msg.cue_grid_too_short()}</p>
	{:else}
		<p class="hint">{msg.cue_grid_hint()}</p>
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="sheet-wrap"
			bind:this={wrapEl}
			style:padding-bottom={reserve ? `${reserve}px` : undefined}
			onkeydown={sheetKey}
		>
			<div
				class="sheet"
				bind:this={sheetEl}
				role="presentation"
				onpointerdown={dragStart}
				onpointermove={dragMove}
				onpointerup={dragEnd}
				onpointercancel={() => {
					// 被系統打斷（手指捲動了）就不會有 click，下一次點格子要照常選。
					pointerSel = false;
					dragCancel();
				}}
				onclick={() => (pointerSel = false)}
				onkeydown={arrowKey}
			>
				{#each eights as e (e)}
					{@const lanes = layout(e)}
					{@const bottom = lanes[lanes.length - 1].row + lanes[lanes.length - 1].tracks}
					<div class="row">
						<span class="eight" aria-hidden="true">{e + 1}</span>
						{#if kinds.length}<span class="lane-lbl phase" style:grid-row="2 / span {phaseTracks(e)}">{msg.cue_grid_phase()}</span>{/if}
						{#each lanes as lane (lane.kind)}
							<span class="lane-lbl {lane.kind}" style:grid-row="{lane.row} / span {lane.tracks}">{lane.label}</span>
						{/each}
						{#each cols as c (c)}
							{@const at = (e * 8 + c) * BEAT - action.start}
							<button
								type="button"
								class="cell"
								data-at={at}
								style:grid-column="{c * 2 + 2} / span 2"
								class:sel={isSel(at)}
								class:left={isSel(at) && !covered(at + 1)}
								class:right={isSel(at) && !covered(at)}
								class:now={at === nowCell}
								aria-label="{e + 1}-{c + 1}"
								aria-pressed={fits(action, at) && isSel(at)}
								aria-current={at === nowCell ? 'time' : undefined}
								disabled={!fits(action, at)}
								onclick={(ev) => {
								if (pointerSel) return;
								picked = null;
								beats.click(at, ev.shiftKey);
								openPop();
							}}>{c + 1}</button
							>
							{#if kinds.length}
								<span
									class="slot phase"
									data-at={at}
									class:out={!fits(action, at)}
									class:sel={isSel(at)}
									class:left={isSel(at) && !covered(at + 1)}
									class:right={isSel(at) && !covered(at)}
									style:grid-column="{c * 2 + 2} / span 2"
									style:grid-row="2 / span {phaseTracks(e)}"
								></span>
							{/if}
							{#each lanes as lane (lane.kind)}
								<span
									class="slot {lane.kind}"
									data-at={at}
									class:out={!fits(action, at)}
									class:sel={isSel(at)}
									class:left={isSel(at) && !covered(at + 1)}
									class:right={isSel(at) && !covered(at)}
									style:grid-column="{c * 2 + 2} / span 2"
									style:grid-row="{lane.row} / span {lane.tracks}"
								></span>
							{/each}
						{/each}
						{#each inEight(e).phases as p (p.phase.id)}
							{@const label = phaseLabel(p.phase)}
							<!-- 淡底：從數字格鋪到最後一條，左右畫線；疊在格子上面、字的下面，點得穿 -->
							<span
								class="zone"
								class:cont={!p.first}
								class:more={!p.last}
								data-phase={p.phase.id}
								style:--c={phaseColor(p.phase)}
								style:grid-column="{p.start + 2} / {p.end + 2}"
								style:grid-row="1 / {bottom}"
							></span>
							<button
								type="button"
								class="item phase"
								class:cont={!p.first}
								class:more={!p.last}
								style:--c={phaseColor(p.phase)}
								style:grid-column="{p.start + 2} / {p.end + 2}"
								style:grid-row={2 + p.row}
								aria-label={msg.cue_grid_phase_at({ phase: label, range: rangeOf(p.beats.at, p.beats.len) })}
								aria-hidden={!p.first || undefined}
								tabindex={p.first ? undefined : -1}
								onclick={() => pickPhase(p.phase.id, p.beats)}
								>{p.first ? label : `…${label}`}</button
							>
						{/each}
						{#each lanes as lane (lane.kind)}
							{#each lane.pieces as p}
								{@const to = whyText(whoWhy(flow, p.cue.who))}
								{@const word = whyText(cueWordWhy(lane.kind, p.cue.word))}
								<!-- 字放不下時往右邊空著的格子寫（U84、U85）：手位的小牌子跟著字變寬；只有半格的拍子、步驟，字寫在它右邊。
									 跨八拍沒寫字的那段：至少一拍寬的照舊寫「…字」，只有半格的不寫 -->
								{@const motion = lane.kind === 'motion'}
								{@const spill = p.label && (motion || p.end - p.start < BEAT) ? p.room : 0}
								<button
									type="button"
									class="item {lane.kind} {lane.kind === 'count' ? p.cue.word : ''}"
									class:cont={!p.first}
									class:more={!p.last}
									class:grow={motion && spill > 0}
									style:--own={motion && spill ? (p.end - p.start) / (p.end - p.start + spill) : null}
									style:grid-column="{p.start + 2} / {p.end + 2 + (motion ? spill : 0)}"
									style:grid-row={lane.row + p.track}
									aria-label={whyText(cueWhy(lane.kind, p.cue.word, segment ? beatSpanWhy(segment, action.start + p.cue.at, p.cue.len) : '', whoWhy(flow, p.cue.who)))}
									aria-hidden={!p.first || undefined}
									tabindex={p.first ? undefined : -1}
									title={to ? msg.eight_count_with_role({ name: word, role: to }) : word}
									onclick={() => pickCue(p.cue)}
									>{#if p.label ? motion || !spill : p.end - p.start >= BEAT}<span class="w">{p.label ? word : `…${word}`}</span>{#if to}<small class="who"
												>{to}</small
											>{/if}{/if}</button
								>
								{#if spill && !motion}
									<span
										class="spill {lane.kind} {lane.kind === 'count' ? p.cue.word : ''}"
										aria-hidden="true"
										style:grid-column="{p.end + 2} / {p.end + 2 + spill}"
										style:grid-row={lane.row + p.track}
										><span class="w">{word}</span>{#if to}<small class="who">{to}</small>{/if}</span
									>
								{/if}
							{/each}
						{/each}
					</div>
				{/each}
			</div>

			{#if pop && !dragging}
				<div
					class="pop"
					class:above={popPos.above}
					class:through
					class:scrolls={popScrolls}
					bind:this={popEl}
					style:--arrow="{popPos.arrow}px"
					role="dialog"
					aria-label={msg.cue_grid_pop()}
					{@attach popover({ place: placePop, close: () => (pop = false), inside: [sheetEl] })}
				>
					<div class="pop-head">
						<!-- －／＋ 放在字前面：字會變長，放後面按鈕就會被擠走 -->
						<button type="button" class="pm" aria-label={msg.cue_grid_fewer()} disabled={!beats.canGrow(-1)} onclick={() => grow(-1)}
							>－</button
						>
						<button type="button" class="pm" aria-label={msg.cue_grid_more()} disabled={!beats.canGrow(1)} onclick={() => grow(1)}
							>＋</button
						>
						<span class="sel-text">{msg.cue_grid_selected({ span: spanText(sel.from, selLen) })}</span>
						<button
							type="button"
							class="tool"
							aria-label={msg.cue_grid_copy_label()}
							title={msg.cue_grid_copy_title({ keys: both(KEYS.copy) })}
							onclick={copy}>{msg.cue_grid_copy()}</button
						>
						<button
							type="button"
							class="tool"
							aria-label={msg.cue_grid_paste_label()}
							title={msg.cue_grid_paste_title({ keys: both(KEYS.paste) })}
							disabled={!beats.copied.length}
							onclick={paste}>{msg.cue_grid_paste()}</button
						>
						<label class="who-sel">
							<span>{msg.cue_grid_who()}</span>
							<select value={whoIndex} onchange={(e) => (beats.who = whoOptions[Number(e.currentTarget.value)].who)}>
								<option value={0}>{whoOptions[0].label}</option>
								{#each whoGroups as g (g.label)}
									<optgroup label={g.label}>
										{#each g.options as o (o.i)}<option value={o.i}>{o.label}</option>{/each}
									</optgroup>
								{/each}
							</select>
						</label>
						<button type="button" class="x" aria-label={msg.cue_grid_close()} onclick={() => (pop = false)}>✕</button>
					</div>
					{#if tappedText}<p class="hint">{tappedText}</p>{/if}
					<div class="pop-row count" role="group" aria-label={whyText(CUE_KIND_LABELS.count)}>
						<span class="lbl">{whyText(CUE_KIND_LABELS.count)}</span>
						<div class="words">
							{#each COUNT_WORDS as w (w)}
								<button type="button" class="word {w}" onclick={() => place('count', w)}>{w}</button>
							{/each}
						</div>
						<button type="button" class="clear" aria-label={msg.cue_grid_clear_count()} onclick={() => clear('count')}
							>{msg.cue_grid_clear()}</button
						>
					</div>
					{#each wordRows as row (row.kind)}
						<div class="pop-row {row.kind}" role="group" aria-label={row.label}>
							<span class="lbl">{row.label}</span>
							<div class="words">
								{#each row.words as w (w)}
									{@const shown = whyText(cueWordWhy(row.kind, w))}
									<button type="button" class="word" title={shown} onclick={() => place(row.kind, w)}
										><span class="w">{shown}</span></button
									>
								{/each}
								<span class="own">
									<input
										class="custom"
										aria-label={row.typeLabel}
										placeholder={row.tip}
										bind:value={custom[row.kind]}
										onkeydown={(e) => onCustomKey(e, row.kind)}
									/>
									<button
										type="button"
										class="word"
										aria-label={row.addLabel}
										disabled={!custom[row.kind].trim()}
										onclick={() => addCustom(row.kind)}>{msg.cue_grid_add()}</button
									>
								</span>
							</div>
							<button type="button" class="clear" aria-label={row.clearLabel} onclick={() => clear(row.kind)}
								>{msg.cue_grid_clear()}</button
							>
						</div>
					{/each}
					{#if kinds.length}<div class="pop-row phase" role="group" aria-label={msg.cue_grid_phase()}>
						<span class="lbl">{msg.cue_grid_phase()}</span>
						<div class="words">
							{#each phases as p (p.id)}
								<button
									type="button"
									class="word phase"
									style:--c={phaseColor(p)}
									aria-label={msg.cue_grid_mark_phase({ phase: phaseLabel(p) })}
									onclick={() => markPhase(p.id)}>{phaseLabel(p)}</button
								>
							{/each}
							{@render adder(addNewPhase)}
						</div>
						<button
							type="button"
							class="clear"
							aria-label={msg.cue_grid_clear_phases()}
							onclick={clearPhases}>{msg.cue_grid_clear()}</button
						>
						{#if editing}{@render edit(editing)}{/if}
					</div>{/if}
					{#if copyNote}<p class="hint" role="status">{copyNote}</p>{/if}
					{@render asks()}
				</div>
			{/if}
		</div>
	{/if}
</div>

<!-- 加新環節：種類、名字、加入。 -->
{#snippet adder(add: () => void)}
	<span class="own">
		{#if kinds.length > 1}
			<select class="kind" aria-label={msg.cue_grid_phase_kind()} bind:value={phaseKind}>
				{#each kinds as k (k)}<option value={k}>{kindLabel(k)}</option>{/each}
			</select>
		{:else}
			<span class="kind fixed" aria-label={msg.cue_grid_phase_kind()}>{kindLabel(kinds[0])}</span>
		{/if}
		<input
			class="custom"
			aria-label={msg.cue_grid_phase_name()}
			placeholder={msg.cue_grid_phase_name_placeholder()}
			bind:value={phaseName}
			onkeydown={(e) => onPhaseKey(e, add)}
		/>
		<button type="button" class="word" aria-label={msg.cue_grid_add_phase()} onclick={add}>{msg.cue_grid_add()}</button>
	</span>
{/snippet}

<!-- 改環節：名字、種類、顏色。 -->
{#snippet edit(p: Phase)}
	<div class="edit" role="group" aria-label={msg.cue_grid_edit_phase()}>
		<span class="hint">{msg.cue_grid_edit_named({ phase: phaseLabel(p) })}</span>
		<!-- 色塊就是換色的選單：選單疊在色塊上、看不見，點色塊就跳出顏色 -->
		<span class="chip" style:--c={phaseColor(p)} title={msg.cue_grid_change_color()}>
			<select
				aria-label={msg.cue_grid_this_color()}
				value={p.color ?? ''}
				onchange={(e) => editPhase(p.id, { color: e.currentTarget.value || null })}
			>
				<option value="">{msg.cue_grid_by_kind()}</option>
				{#each PHASE_COLORS as c (c.value)}<option value={c.value}>{whyText(c.label)}</option>{/each}
			</select>
		</span>
		{#if kinds.length > 1}
			<select
				class="kind"
				aria-label={msg.cue_grid_this_kind()}
				value={p.kind}
				onchange={(e) => editPhase(p.id, { kind: e.currentTarget.value as PhaseKind })}
			>
				{#each kinds as k (k)}<option value={k}>{kindLabel(k)}</option>{/each}
			</select>
		{/if}
		<input
			class="custom"
			aria-label={msg.cue_grid_this_name()}
			placeholder={msg.cue_grid_name_optional()}
			value={p.name}
			onchange={(e) => editPhase(p.id, { name: e.currentTarget.value })}
		/>
	</div>
{/snippet}

<!-- 等確認的環節改動、被擋的原因。 -->
{#snippet asks()}
	{#if ask.question}<ConfirmList {ask} />{/if}
	{#if ask.error}<p class="error" {@attach revealAlert(ask.failures)}>{ask.error}</p>{/if}
{/snippet}

<svelte:window bind:innerWidth={winW} bind:innerHeight={winH} onkeydown={shiftKey} onkeyup={shiftKey} onpointermove={shiftSync} onpointerdown={shiftSync} onblur={() => (through = false)} />

<style>
	.cues {
		display: grid;
		gap: 8px;
		background: var(--surface, #fff);
		border: 1px solid var(--line-soft, #e8ecf3);
		border-radius: 10px;
		padding: 10px;
	}
	.cap {
		font-size: 12px;
		font-weight: 600;
		color: var(--muted, #66718a);
	}
	p {
		margin: 0;
	}
	.muted {
		color: var(--muted, #66718a);
	}
	.sheet {
		display: grid;
		gap: 10px;
		/* 拖拉選拍時不選到文字、畫面不捲動（觸控也一樣）。 */
		user-select: none;
		-webkit-user-select: none;
	}
	/* 選到的格子上手指拖是拖拉選拍；沒選到的一滑是捲右邊欄。 */
	.cell.sel,
	.slot.sel {
		touch-action: none;
	}
	.row {
		display: grid;
		/* 一拍兩欄（前半、後半）：從 & 開始或結束的拍點只塗半格。 */
		grid-template-columns: 34px repeat(16, minmax(0, 1fr));
		grid-template-rows: auto;
		grid-auto-rows: minmax(24px, auto);
		column-gap: 3px;
		row-gap: 3px;
	}
	.eight {
		grid-column: 1;
		grid-row: 1;
		align-self: center;
		text-align: center;
		font-size: 13px;
		font-weight: 800;
		color: var(--text, #1a2238);
	}
	.cell {
		grid-row: 1;
		justify-content: center;
		min-height: 26px;
		min-width: 24px;
		padding: 0;
		border-radius: 6px;
		border: 1px solid var(--line, #d8dee9);
		background: var(--surface, #fff);
		font-size: 12px;
		font-weight: 700;
		color: var(--muted, #66718a);
	}
	/* 手指：拍的格子至少 32px（格子之間不留縫、外框留白少一點，右邊欄才放得下一排八拍）。 */
	@media (pointer: coarse) {
		.cues {
			padding: 10px 6px;
		}
		.row {
			grid-template-columns: 24px repeat(16, minmax(0, 1fr));
			column-gap: 0;
		}
		.cell {
			min-height: 32px;
		}
	}
	.cell:disabled {
		opacity: 0.3;
		border-style: dashed;
		/* 有些瀏覽器不把變淡的按鈕的按下送出來：讓它落到格子上，才收得掉小窗。 */
		pointer-events: none;
	}
	.cell.sel {
		outline: 2px solid var(--sel, #19b4d8);
		outline-offset: -1px;
		background: var(--sel-soft, #dcf4fa);
		color: var(--text, #1a2238);
	}
	/* 只選到半格（從 & 開始的拍點）：只塗那一半。 */
	.cell.sel.left,
	.slot.sel.left {
		background: linear-gradient(to right, var(--sel-soft, #dcf4fa) 50%, transparent 50%);
	}
	.cell.sel.right,
	.slot.sel.right {
		background: linear-gradient(to left, var(--sel-soft, #dcf4fa) 50%, transparent 50%);
	}
	.cell.sel.left,
	.cell.sel.right {
		outline-style: dashed;
	}
	/* 選到的格子用鍵盤停在上面：換成全站的焦點框（格子外面的青色框），不被選取的框蓋掉。 */
	.cell.sel:focus-visible {
		outline: 2px solid var(--sel, #19b4d8);
		outline-offset: 2px;
		position: relative;
		z-index: 1;
	}
	/* 現在播到的那一拍：數字格底下一條播放頭顏色的粗線。 */
	.cell.now {
		box-shadow: inset 0 -3px 0 var(--now, #f2542d);
	}
	.lane-lbl {
		grid-column: 1;
		align-self: center;
		font-size: 11px;
		font-weight: 700;
		text-align: center;
		color: var(--cue-down);
	}
	.lane-lbl.phase {
		color: var(--text, #1a2238);
	}
	.lane-lbl.step {
		color: var(--cue-step-ink);
	}
	.lane-lbl.motion {
		color: var(--cue-motion-ink);
	}
	.slot {
		border-radius: 4px;
		background: #f2f6fd;
	}
	.slot.step {
		background: #fdf7f0;
	}
	.slot.motion {
		background: #fdf3f8;
	}
	.slot.phase {
		background: #f4f5f7;
	}
	.slot.out {
		background: transparent;
	}
	.slot.sel {
		background: var(--sel-soft, #dcf4fa);
	}
	.item {
		z-index: 1;
		min-width: 0;
		padding: 0 4px;
		border-radius: 6px;
		border: 0;
		font-size: 11px;
		font-weight: 700;
		color: #fff;
		white-space: nowrap;
		overflow: hidden;
	}
	/* 環節：淡底疊在格子上（字和拍點在上面），左右兩條環節顏色的線；亮著的底色深一點、框起來。 */
	.zone {
		z-index: 0;
		pointer-events: none;
		border-left: 2px solid var(--c);
		border-right: 2px solid var(--c);
		border-radius: 4px;
		background: color-mix(in srgb, var(--c) 10%, transparent);
	}
	.zone.cont {
		border-left: 0;
		border-top-left-radius: 0;
		border-bottom-left-radius: 0;
	}
	.zone.more {
		border-right: 0;
		border-top-right-radius: 0;
		border-bottom-right-radius: 0;
	}
	.item.phase,
	.word.phase {
		background: var(--c);
		color: #fff;
	}
	.item.down,
	.word.down {
		background: var(--cue-down);
		color: #fff;
	}
	.item.up,
	.word.up {
		background: var(--cue-up);
		color: #fff;
	}
	/* 步驟：淡橘底、橘框、左邊粗線，像一個括號。 */
	.item.step {
		background: var(--cue-step-bg);
		border: 1px solid var(--cue-step-line);
		border-left-width: 4px;
		color: var(--cue-step-ink);
	}
	/* 字比格子長就用「…」截斷，不蓋到隔壁的拍點；滑鼠移過去看全文。 */
	.w,
	.who {
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	/* 手位：一拍的粉紅小牌子，只待在自己那一格；右邊空著時跟著字變寬（.grow，U84）。 */
	.item.motion {
		margin: 1px;
		padding: 0 2px;
		border-radius: 8px;
		border: 1px solid var(--cue-motion-line);
		background: var(--cue-motion-bg);
		color: var(--cue-motion-ink);
		font-size: 10px;
		justify-content: center;
	}
	/* 右邊空著：小牌子最窄是自己那一拍，跟著字變寬，最寬到下一個手位（或八拍結尾）前面。 */
	.item.motion.grow {
		justify-self: start;
		width: max-content;
		min-width: calc(var(--own) * 100% - 2px);
		max-width: calc(100% - 2px);
	}
	/* 只有半格（從 & 開始、跨八拍）的拍子、步驟：字寫在它右邊空著的格子裡，用拍點的顏色；點得穿，點到的是下面的格子（U85）。 */
	.spill {
		z-index: 1;
		display: flex;
		flex-direction: column;
		justify-content: center;
		min-width: 0;
		padding: 0 2px;
		pointer-events: none;
		font-size: 11px;
		font-weight: 700;
		line-height: 1.15;
		white-space: nowrap;
		overflow: hidden;
		color: var(--cue-step-ink);
	}
	.spill.down {
		color: var(--cue-down);
	}
	.spill.up {
		color: var(--cue-up);
	}
	/* 給誰寫在字下面。 */
	.item:has(.who) {
		flex-direction: column;
		gap: 0;
		line-height: 1.15;
		padding-block: 2px;
	}
	.who {
		font-size: 9px;
		font-weight: 600;
	}
	.item.cont {
		border-top-left-radius: 0;
		border-bottom-left-radius: 0;
	}
	.item.more {
		border-top-right-radius: 0;
		border-bottom-right-radius: 0;
	}
	.pm {
		width: 28px;
		height: 28px;
		padding: 0;
		justify-content: center;
		font-size: 14px;
	}
	.pop-row {
		display: grid;
		grid-template-columns: 30px minmax(0, 1fr) auto;
		gap: 6px;
		align-items: center;
		padding: 5px 6px;
		border-radius: 8px;
		border-left: 4px solid var(--cue-down);
		background: #f6f9ff;
	}
	.pop-row.step {
		border-left-color: var(--cue-step-line);
		background: #fffaf4;
	}
	.pop-row.motion {
		border-left-color: var(--cue-motion-line);
		background: #fff7fb;
	}
	.lbl {
		font-size: 11px;
		font-weight: 700;
		color: var(--cue-down);
	}
	.pop-row.step .lbl {
		color: var(--cue-step-ink);
	}
	.pop-row.phase {
		border-left-color: var(--text, #1a2238);
		background: #f6f7f9;
	}
	.pop-row.phase .lbl {
		color: var(--text, #1a2238);
	}
	/* 口號段點選的環節：深色的框（用陰影畫；外框留給焦點的青色框）。 */
	.word.phase[aria-pressed='true'] {
		box-shadow: 0 0 0 2px var(--ink, #16213a);
	}
	.clear:disabled {
		opacity: 0.4;
	}
	.kind {
		min-height: 26px;
		font-size: 12px;
	}
	/* 只能用一種環節的大類（拋投、騰翻、跳躍）：種類直接寫好，不能選。 */
	.kind.fixed {
		display: inline-flex;
		align-items: center;
		padding: 0 4px;
	}
	/* 改環節：在環節列下面另起一行，跟按鈕那一欄對齊。 */
	.edit {
		grid-column: 2 / -1;
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		align-items: center;
	}
	.chip {
		position: relative;
		width: 22px;
		height: 22px;
		border-radius: 5px;
		background: var(--c);
		cursor: pointer;
	}
	.chip select {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		margin: 0;
		padding: 0;
		opacity: 0;
		cursor: pointer;
	}
	.chip:has(select:focus-visible) {
		outline: 2px solid var(--sel, #19b4d8);
		outline-offset: 2px;
	}
	.pop-row.motion .lbl {
		color: var(--cue-motion-ink);
	}
	/* 自己打的字和「加入」：窄的時候換行，不擠出去蓋到「清掉」。 */
	.own {
		display: inline-flex;
		flex-wrap: wrap;
		gap: 4px;
		max-width: 100%;
	}
	.custom {
		width: 9em;
		max-width: 100%;
		min-height: 26px;
		padding: 2px 8px;
		border-radius: 999px;
		border: 1px solid var(--line, #d8dee9);
		font-size: 13px;
	}
	.words {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	.word {
		max-width: 100%;
		min-height: 26px;
		padding: 3px 10px;
		border-radius: 999px;
		border: 0;
		font-size: 12px;
		font-weight: 700;
	}
	.clear {
		min-height: 24px;
		padding: 3px 8px;
		border-radius: 6px;
		font-size: 11px;
		color: var(--danger, #c8372d);
		background: transparent;
		border: 1px solid currentColor;
		white-space: nowrap;
	}
	.hint {
		font-size: 12px;
		color: var(--muted, #66718a);
	}
	/* 拍點小窗疊在格子上面，所以格子框要當它的定位基準。 */
	.sheet-wrap {
		position: relative;
	}
	/* 拍點小窗：白底、陰影、一個小尖角指著選的拍。 */
	.pop {
		/* 開在最上層（popover）：蓋掉瀏覽器給 popover 的置中、捲軸、顏色 */
		position: fixed;
		inset: auto;
		margin: 0;
		overflow: visible;
		color: inherit;
		display: grid;
		gap: 6px;
		padding: 8px;
		border-radius: 12px;
		border: 1px solid var(--line, #d8dee9);
		background: var(--surface, #fff);
		box-shadow: 0 10px 28px rgba(22, 33, 58, 0.22);
	}
	.pop::before {
		content: '';
		position: absolute;
		top: -7px;
		left: calc(var(--arrow) - 6px);
		width: 12px;
		height: 12px;
		background: inherit;
		border-left: 1px solid var(--line, #d8dee9);
		border-top: 1px solid var(--line, #d8dee9);
		transform: rotate(45deg);
	}
	/* 比看得到的範圍高：裡面自己捲（小尖角會被裁掉，反正小窗蓋到選取了）。 */
	.pop.scrolls {
		overflow-y: auto;
	}
	/* 按住 Shift：小窗變淡、不吃點擊，點得到下面的格子。 */
	.pop.through {
		pointer-events: none;
		opacity: 0.55;
	}
	.tool {
		min-height: 28px;
		padding: 2px 8px;
		border-radius: 6px;
		font-size: 12px;
	}
	.tool:disabled {
		opacity: 0.4;
	}
	/* 放在選取上面時，小尖角在下面往下指。 */
	.pop.above::before {
		top: auto;
		bottom: -7px;
		border: 0;
		border-right: 1px solid var(--line, #d8dee9);
		border-bottom: 1px solid var(--line, #d8dee9);
	}
	/* 右邊欄窄的時候「給誰」換到下一行，不擠成直的。 */
	.pop-head {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: center;
	}
	.sel-text {
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.who-sel {
		display: inline-flex;
		gap: 4px;
		align-items: center;
		margin-left: auto;
		white-space: nowrap;
		font-size: 12px;
		color: var(--muted, #66718a);
	}
	.who-sel select {
		min-height: 28px;
		max-width: 9em;
		font-size: 13px;
	}
	.x {
		width: 28px;
		height: 28px;
		padding: 0;
		justify-content: center;
		border: 0;
		background: transparent;
		color: var(--muted, #66718a);
	}
	.error {
		padding: 6px 8px;
		border-radius: 8px;
		background: var(--danger-soft, #fdecea);
		color: var(--danger, #c8372d);
	}
</style>
