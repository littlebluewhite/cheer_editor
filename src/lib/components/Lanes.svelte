<script lang="ts">
	// 泳道：一人一條，照名單順序。動作是色條（顏色照大類，每條都寫動作名稱和那個人的任務角色），
	// 沒在動作裡的時間是灰條紋；播放頭那一拍閒著的人名字變灰、標「空檔」（U54）。
	// 流程和選取從 session 拿。拖色條移動、拉右邊改長度：放開時送到 session 的 ask（場上那一個問題），被擋就還原。
	// 點名字選人，Shift＋點（或開著多選時點）多選。點色條只選動作；雙擊色條播放頭跳到動作開始。
	// 拉短會切到拍點時先不改，ask 問教練；按確定才改，按取消色條就留在原來的長度。
	// 走位條：每走位一次一條細條，貼在泳道下緣，從出發畫到到達。拖左端改出發、拖右端改到達、拖中間一起挪；
	// 被拖的人在選取裡時，選到、同一個間隔有走位的人一起挪一樣多。放開才用 setWalks 改，被擋（有人出界）整組還原。
	// 拉右邊改長度時，色條右邊即時寫新的長度和在哪一拍結束（吸到半拍，口號段 0.1 秒），放開會被擋就變色。
	// 拖的時候走位條上面即時寫新的拍數，拖出範圍（放開會被擋）當下變色。點一下（滑鼠、手指）選這個人，Shift＋點加進來。
	// 走位條看起來是細條，能點的範圍比較高（WALK_HIT_H）。
	// 走太快的走位條標紅、很喘的標橘（見 formationWalks）；撞位那段疊一段紫色（頁面算好的 clashes），拖的時候先藏起來。
	// 手指（docs/adr/0005-ipad-touch.md）：沒選中的色條、沒選到的人的走位條，一滑是捲畫面；點一下選中了才拖得動。
	// 拍點：色條下半畫給這個人的拍點（cueForMember），一種一條（同一拍同一種有好幾個就多開一條），佔幾拍畫多長；名稱和任務角色移到上半。
	// 有拍點的人泳道變高，放得下他用到的每一種，最下面留給走位條。拍點不吃滑鼠，拖色條照舊。
	// 環節：標了拍的環節在色條最上緣畫一條細條（環節的顏色），那幾拍鋪同色淡底；不吃滑鼠，名稱、拍點畫在上面。
	// 有拍點又有環節的人，名稱和拍點往下讓開細條，泳道多高那麼一點。
	// 金字塔疊著的環節：細條往下多一排（第幾排流程核心算好，跟拍點格子同一排），名稱和拍點再往下讓。
	import {
		actionNameWhy,
		actionSeconds,
		actionWhy,
		atWhy,
		CUE_KINDS,
		cueForMember,
		cueWordWhy,
		farthestLegal,
		formationWalks,
		idleAt,
		lengthWhy,
		memberMarkers,
		memberWalk,
		nearestPosition,
		phaseColor,
		phaseLabel,
		phaseRows,
		positionWhy,
		resizeAction,
		setWalks,
		snapToBeat,
		timeInputWhy,
		toSeconds,
		totalSeconds,
		units,
		walkSpeedWhy,
		type Clash,
		type Cue,
		type CueKind,
		type Action,
		type Flow,
		type FormationWalk,
		type TimePosition,
		type Walk
	} from '#lib/core';
	import { actionColor, CATEGORY_COLORS } from './category-colors';
	import { getEditorSession, joinNotes } from '#lib/editor-session.svelte.js';
	import { getEditor } from '#lib/editor.svelte.js';
	import { roleText, whyText } from '#lib/reason-text.js';
	// 泳道一人一條（{#each flow.members as m}），m 是隊員：畫面的句子叫 msg
	import { m as msg } from '#lib/paraglide/messages.js';
	import { isTouchScreen } from '#lib/editor-layout.js';
	import { isLongMarker } from '#lib/marker.js';
	import { edgeScroll, followPointer, touchOnUnpicked } from './pointer';

	interface Props {
		/** 時間軸 1 秒幾 px。 */
		pxPerSec: number;
		/** 整個流程的撞位：頁面算一次，跟場地共用。 */
		clashes?: Clash[];
	}

	let { pxPerSec, clashes = [] }: Props = $props();

	const session = getEditorSession();
	const editor = getEditor();
	// 時間軸只在有流程時畫。
	const flow = $derived(session.flow!);
	const selectedActionId = $derived(session.selectedActionId);
	const selectedMemberIds = $derived(session.selectedMemberIds);

	/** 移動不到這麼多 px 算點一下，不改動作。 */
	const DRAG_PX = 3;
	/** 色條比這窄（縮小時很短的動作）：撐到這麼寬、浮在播放頭上面，整條都點得到（點把手也是選它，拖把手才改長度，U14）。 */
	const BAR_MIN_W = 16;
	/** 觸控螢幕才有「多選」開關，提示才提它（docs/adr/0005-ipad-touch.md）。 */
	const touchScreen = isTouchScreen();

	/** 正在拖的色條：move = 整條移動，resize = 拉右邊；dx 是滑鼠移了幾 px；memberId 是按在誰的泳道上。 */
	let drag = $state<{ id: string; mode: 'move' | 'resize'; x0: number; dx: number; memberId: string } | null>(null);

	const width = $derived(totalSeconds(flow) * pxPerSec);
	const idle = $derived(new Set(idleAt(flow, editor.playback.sec)));
	const markers = $derived(memberMarkers(flow));
	/** 每個動作的位置（px），一個動作算一次，泳道共用。 */
	const placed = $derived(
		flow.actions.map((action) => {
			const { startSec, endSec } = actionSeconds(flow, action);
			return {
				action,
				label: whyText(actionWhy(action)),
				/** 色條上的字：顏色已經是大類，只寫名稱；沒取名才寫大類。 */
				name: whyText(actionNameWhy(action)),
				left: startSec * pxPerSec,
				width: (endSec - startSec) * pxPerSec,
				/** 一個半拍幾 px（拍點用；只有音樂段有拍點）。 */
				halfPx: ((endSec - startSec) * pxPerSec) / action.length
			};
		})
	);
	const selected = $derived(new Set(selectedMemberIds));

	/** 每個人泳道上的名字按鈕。 */
	const labs: Record<string, HTMLElement> = $state({});
	/** 上一次看到的選取：多選進來的只有一個人（場上點人、Shift 加一個）時，名單捲到他那一行。 */
	let seenSelection: string[] = [];
	$effect(() => {
		const before = new Set(seenSelection);
		seenSelection = selectedMemberIds;
		const added = selectedMemberIds.filter((id) => !before.has(id));
		if (added.length === 1) labs[added[0]]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	});

	/** 色條離泳道上緣、名稱那一行、一條拍點的高度、泳道下緣留給走位條（px）。 */
	const BAR_TOP = 3;
	const NAME_H = 12;
	const TRACK_H = 10;
	const WALK_H = 5;
	/** 泳道平常的高度（跟 .row 的 height 一樣）。 */
	const LANE_H = 26;
	/** 走位條能點的高度（px）：比看到的細條高，往下多出 WALK_HIT_DROP 伸進泳道之間的空隙。 */
	const WALK_HIT_H = 12;
	const WALK_HIT_DROP = 3;
	/** 撞位那段最少畫這麼寬（px）：只撞到一個取樣點時也看得到；撐寬時以撞到的那段中間為中心。 */
	const CLASH_MIN_W = 10;
	/** 環節細條的高度（px）。 */
	const PHASE_H = 3;

	/** 每個動作標了拍的環節：名字、顏色、從動作開始第幾個半拍、幾個半拍長、第幾排（流程核心算的）。 */
	const phaseBars = $derived(
		Object.fromEntries(
			flow.actions.map((a) => {
				const rows = phaseRows(a.successRate?.phases ?? []);
				return [
					a.id,
					(a.successRate?.phases ?? []).flatMap((p) =>
						p.beats ? [{ id: p.id, label: phaseLabel(p), color: phaseColor(p), row: rows.get(p.id) ?? 0, ...p.beats }] : []
					)
				];
			})
		)
	);
	/** 每個動作的環節細條有幾排（沒有環節是 0）。 */
	const phaseRowCount = $derived(
		Object.fromEntries(flow.actions.map((a) => [a.id, Math.max(0, ...phaseBars[a.id].map((p) => p.row + 1))]))
	);

	/** 每個人的動作裡，環節細條最多幾排。 */
	const memberPhaseRows = $derived(
		Object.fromEntries(
			flow.members.map((m) => [
				m.id,
				Math.max(0, ...flow.actions.filter((a) => a.members.some((x) => x.memberId === m.id)).map((a) => phaseRowCount[a.id]))
			])
		)
	);
	/** 有拍點、也在有環節細條的動作裡的人：名稱和拍點往下讓開細條（px），讓開他的動作裡最多的那幾排。 */
	const lift = $derived(
		Object.fromEntries(flow.members.map((m) => [m.id, cues[m.id].tracks ? PHASE_H * memberPhaseRows[m.id] : 0]))
	);
	/** 沒拍點的人：細條疊太多排（4 排以上），泳道變高，名稱那一行才放得下。 */
	function laneHeight(memberId: string, tracks: number): string | undefined {
		if (tracks) return `${BAR_TOP + lift[memberId] + NAME_H + tracks * TRACK_H + WALK_H}px`;
		const h = 2 * BAR_TOP + memberPhaseRows[memberId] * PHASE_H + NAME_H;
		return h > LANE_H ? `${h}px` : undefined;
	}
	/** 色條名稱那一行往下讓開細條：有拍點時名稱靠上、讓開全部的排；沒拍點時名稱置中，一排讓得開，疊了才往下讓。 */
	const namePad = (actionId: string, hasCues: boolean) => {
		const rows = phaseRowCount[actionId];
		if (!rows) return undefined;
		if (hasCues) return `${1 + rows * PHASE_H}px`;
		return rows > 1 ? `${rows * PHASE_H}px` : undefined;
	};

	/**
	 * 手位最多撐幾個半拍：往右撐到下一個手位（或動作結尾）為止；最後一拍的往左撐到上一個手位為止。
	 * 字再長就用「…」截斷，不蓋到下一個手位（同一條上的）。
	 */
	function motionRoom(mine: Cue[], track: Map<Cue, number>, c: Cue, length: number, atEnd: boolean): number {
		const others = mine.filter((d) => d.kind === 'motion' && d !== c && track.get(d) === track.get(c));
		if (atEnd) return c.at + c.len - Math.max(0, ...others.filter((d) => d.at < c.at).map((d) => d.at + d.len));
		return Math.min(length, ...others.filter((d) => d.at > c.at).map((d) => d.at)) - c.at;
	}

	/**
	 * 每個人：每個動作裡給他的拍點，一共幾條、每個拍點畫在第幾條（照拍子、步驟、手位排，一種一條）。
	 * 同一種在同一拍有好幾個（給全部的和給他的、給他角色的）：那一種多開一條，一個畫一條，不互相蓋住。
	 */
	const cues = $derived.by(() => {
		const byMember: Record<string, { mine: Record<string, Cue[]>; tracks: number; track: Map<Cue, number> }> = {};
		for (const m of flow.members) {
			const mine: Record<string, Cue[]> = {};
			for (const a of flow.actions) {
				const given = (a.cues ?? []).filter((c) => cueForMember(c, a, m.id));
				if (given.length) mine[a.id] = given;
			}
			// 每種幾條、每個拍點在那一種的第幾條：照開始排，放進第一條空著的。
			const rows = new Map<Cue, number>();
			const rowCount: Partial<Record<CueKind, number>> = {};
			for (const given of Object.values(mine)) {
				for (const kind of CUE_KINDS) {
					const ends: number[] = [];
					for (const c of given.filter((x) => x.kind === kind).toSorted((x, y) => x.at - y.at)) {
						const free = ends.findIndex((end) => end <= c.at);
						const row = free < 0 ? ends.length : free;
						ends[row] = c.at + c.len;
						rows.set(c, row);
					}
					if (ends.length) rowCount[kind] = Math.max(rowCount[kind] ?? 0, ends.length);
				}
			}
			let tracks = 0;
			const first = {} as Record<CueKind, number>;
			for (const kind of CUE_KINDS) {
				first[kind] = tracks;
				tracks += rowCount[kind] ?? 0;
			}
			const track = new Map([...rows].map(([c, row]) => [c, first[c.kind] + row]));
			byMember[m.id] = { mine, tracks, track };
		}
		return byMember;
	});

	/** 走位條拖哪裡：depart = 左端、arrive = 右端、move = 中間。 */
	type WalkEnd = 'depart' | 'arrive' | 'move';
	/** 正在拖的走位條：formationId 是走到的那一張（B），ids 是一起挪的人。 */
	let walkDrag = $state<{
		formationId: string;
		memberId: string;
		ids: string[];
		mode: WalkEnd;
		x0: number;
		dx: number;
	} | null>(null);

	/**
	 * 每個人的走位（位置有變的才算）：走到哪一張、出發和到達的秒數、是不是太快、是不是很喘、撞位的那幾段，
	 * 和走位條按鈕的名字（只用鍵盤、螢幕報讀器的人聽得到是誰走到哪一張、什麼時候）。
	 */
	const walks = $derived.by(() => {
		const byMember: Record<
			string,
			({ formationId: string; speed: string; label: string; clashes: { startSec: number; endSec: number }[] } & Pick<
				FormationWalk,
				'departSec' | 'arriveSec' | 'tooFast' | 'tiring'
			>)[]
		> = {};
		for (const [i, b] of flow.formations.entries()) {
			for (const w of formationWalks(flow, b.id)) {
				const { memberId, departSec, arriveSec, tooFast, tiring } = w;
				const speed = whyText(walkSpeedWhy(flow, w));
				const name = flow.members.find((m) => m.id === memberId)?.name ?? '';
				const label = msg.timeline_walk_label({
					name,
					n: i + 1,
					depart: whyText(positionWhy(flow, departSec)),
					arrive: whyText(positionWhy(flow, arriveSec))
				});
				(byMember[memberId] ??= []).push({ formationId: b.id, departSec, arriveSec, tooFast, tiring, speed, label, clashes: [] });
			}
		}
		for (const c of clashes) {
			for (const id of c.memberIds) {
				byMember[id]?.find((w) => w.formationId === c.formationId)?.clashes.push(c);
			}
		}
		return byMember;
	});

	function startDrag(e: PointerEvent, id: string, memberId: string) {
		if (e.button !== 0 || touchOnUnpicked(e, id === selectedActionId)) return;
		const mode = (e.target as Element).closest('[data-resize]') ? 'resize' : 'move';
		drag = { id, mode, x0: e.clientX, dx: 0, memberId };
		// 拖到時間軸左右邊緣：時間軸自己捲過去，色條照捲了多少跟著走（U76）
		const scroller = (e.target as Element).closest<HTMLElement>('.timeline');
		const scroll0 = scroller?.scrollLeft ?? 0;
		let clientX = e.clientX;
		const update = () => {
			if (drag) drag.dx = clientX - drag.x0 + (scroller ? scroller.scrollLeft - scroll0 : 0);
		};
		const edge = scroller && edgeScroll(scroller, labs[memberId]?.offsetWidth ?? 0, e.clientX, update);
		followPointer(
			e,
			(ev) => {
				clientX = ev.clientX;
				edge?.move(clientX);
				update();
			},
			() => {
				edge?.stop();
				if (drag) drop(drag.id, drag.mode, drag.dx);
				drag = null;
			},
			() => {
				edge?.stop();
				drag = null;
			}
		);
	}

	/** 按下去的地方是泳道的空白處：放開後的 click 才算點空白處（拖色條、走位條放在空白處時，瀏覽器把 click 送給泳道）。 */
	let downOnBlank = false;

	/** 點泳道的空白處（灰條紋）：播放頭跳到最近的整拍（按著 Alt 半拍，U09）。 */
	function seekAt(e: MouseEvent) {
		const el = e.currentTarget as HTMLElement;
		if (!downOnBlank || e.target !== el) return;
		editor.playback.seek(snapToBeat(flow, (e.clientX - el.getBoundingClientRect().left) / pxPerSec, e.altKey));
	}

	function drop(id: string, mode: 'move' | 'resize', dx: number) {
		const action = flow.actions.find((a) => a.id === id);
		if (!action || Math.abs(dx) < DRAG_PX) return;
		const { startSec, endSec } = actionSeconds(flow, action);
		const dSec = dx / pxPerSec;
		const before = flow;
		// 放開時色條已經彈回原位，還原不用再做什麼。
		const revert = () => {};
		if (mode === 'move') session.ask.send({ name: 'moveAction', args: [id, startSec + dSec] }, { revert, done: (r) => moved(before, action, r) });
		else session.ask.send({ name: 'resizeAction', args: [id, endSec + dSec] }, { revert });
	}

	/**
	 * 拖完色條補一句：拖進別段（停在段內放得下的地方）說「動作不能跨段」（U40），拖過段尾裁短了也說（U80）。
	 * 已經停在那裡、流程沒變（不算一步）：只說這一句，不接在上一步的提示後面。
	 */
	function moved(before: Flow, was: Action, r: { flow: Flow; across: boolean }) {
		const now = r.flow.actions.find((a) => a.id === was.id);
		const notes = [
			...(r.across ? [msg.timeline_no_cross()] : []),
			...(now && now.length < was.length ? [msg.timeline_clipped()] : [])
		];
		if (!notes.length) return;
		if (session.flow === before) session.notice = joinNotes(notes);
		else for (const text of notes) session.noteChange(text);
	}

	/** 拉右邊時新的長度和結束拍（「16.5 拍・在 3-1& 結束」，口號段「2.5 秒・在 3.5 秒 結束」）；out = 放開會被擋。 */
	const resizeReadout = $derived.by(() => {
		const d = drag;
		if (!d || d.mode !== 'resize' || Math.abs(d.dx) < DRAG_PX) return null;
		const p = placed.find((x) => x.action.id === d.id);
		const segment = p && flow.segments.find((s) => s.id === p.action.segmentId);
		if (!p || !segment) return null;
		// 拉過段尾停在段尾（裁短）。
		const length = Math.min(p.action.length + Math.round(d.dx / p.halfPx), units(segment) - p.action.start);
		const end = whyText(atWhy(segment, p.action.start + length));
		const out = resizeAction(flow, d.id, actionSeconds(flow, p.action).endSec + d.dx / pxPerSec).kind === 'blocked';
		return { text: msg.timeline_resize_readout({ length: whyText(lengthWhy(segment, length)), end }), out };
	});

	/** 上一次按下走位條後真的拖了：放開後瀏覽器接著送的 click 不算點一下。 */
	let walkMoved = false;

	function startWalkDrag(e: PointerEvent, formationId: string, memberId: string) {
		walkMoved = false;
		if (e.button !== 0 || touchOnUnpicked(e, selected.has(memberId))) return;
		const end = (e.target as Element).closest<HTMLElement>('[data-end]')?.dataset.end;
		const mode: WalkEnd = end === 'depart' || end === 'arrive' ? end : 'move';
		const ids = selected.has(memberId)
			? selectedMemberIds.filter((id) => walks[id]?.some((w) => w.formationId === formationId))
			: [memberId];
		walkDrag = { formationId, memberId, ids, mode, x0: e.clientX, dx: 0 };
		followPointer(
			e,
			(ev) => {
				if (walkDrag) walkDrag.dx = ev.clientX - walkDrag.x0;
			},
			() => {
				if (walkDrag && Math.abs(walkDrag.dx) >= DRAG_PX) {
					walkMoved = true;
					dropWalk(walkDrag);
				}
				walkDrag = null;
			},
			() => (walkDrag = null)
		);
	}

	/**
	 * 點一下走位條：選這個人（已經選到就不改選的人，選到的一組才拖得動，但照樣算最後點的是人）；Shift＋點加進來或拿掉。
	 */
	function tapWalk(e: MouseEvent, memberId: string) {
		if (walkMoved) return;
		if (e.shiftKey || !selected.has(memberId)) session.pickMember(memberId, e.shiftKey);
		else session.selectMembers(session.selectedMemberIds);
	}

	/**
	 * 拖的那個人吸到最近一格後挪了幾秒，其他人挪一樣多：每個人新的出發和到達。
	 * 拖過頭（前後兩張站位之外、出發不早於到達）就停在最遠的合法格子：clamped；shiftSec 是真的挪了幾秒。
	 */
	function draggedWalks(d: NonNullable<typeof walkDrag>) {
		const seconds = (id: string) => {
			const w = memberWalk(flow, d.formationId, id)!;
			return { depart: toSeconds(flow, w.depart), arrive: toSeconds(flow, w.arrive) };
		};
		const own = seconds(d.memberId);
		const from = d.mode === 'arrive' ? own.arrive : own.depart;
		const walksTo = (p: TimePosition) => {
			const shift = toSeconds(flow, p) - from;
			const next: Record<string, Walk> = {};
			for (const id of d.ids) {
				const { depart, arrive } = seconds(id);
				next[id] = {
					depart: nearestPosition(flow, d.mode === 'arrive' ? depart : depart + shift),
					arrive: nearestPosition(flow, d.mode === 'depart' ? arrive : arrive + shift)
				};
			}
			return next;
		};
		const legal = (p: TimePosition) => setWalks(flow, d.formationId, walksTo(p)).kind === 'ok';
		const { to, clamped } = farthestLegal(flow, from, from + d.dx / pxPerSec, legal);
		return { walks: walksTo(to), clamped, shiftSec: toSeconds(flow, to) - from };
	}

	/** 放開：一起交給 setWalks；拖過頭停在邊界並提示，已經在邊界上就不改。 */
	function dropWalk(d: NonNullable<typeof walkDrag>) {
		const { walks: next, clamped, shiftSec } = draggedWalks(d);
		if (Math.abs(shiftSec) < 1e-9) {
			// 檢視模式：說不能改，不說已靠到邊界
			if (clamped) session.notice = session.editable ? msg.session_at_edge() : msg.session_view_only();
			return;
		}
		session.ask.send({ name: 'setWalks', args: [d.formationId, next] }, {
			revert: () => {},
			done: () => {
				if (clamped) session.noteChange(msg.session_at_edge());
			}
		});
	}

	/** 拖的時候：被拖的那個人新的拍數（這張站位那一段只寫段內時間），out = 拖過頭、停在邊界；dx = 走位條挪幾 px。 */
	const walkPreview = $derived.by(() => {
		const d = walkDrag;
		if (!d || d.dx === 0) return null;
		const { walks: next, clamped, shiftSec } = draggedWalks(d);
		const own = next[d.memberId];
		const home = flow.formations.find((f) => f.id === d.formationId)!.segmentId!;
		const t = (p: Walk['depart']) => whyText(timeInputWhy(flow, home, p));
		const text =
			d.mode === 'depart'
				? msg.timeline_depart_at({ at: t(own.depart) })
				: d.mode === 'arrive'
					? msg.timeline_arrive_at({ at: t(own.arrive) })
					: msg.beat_range_range({ first: t(own.depart), last: t(own.arrive) });
		return { text, out: clamped, dx: clamped ? shiftSec * pxPerSec : d.dx };
	});
</script>

{#snippet resizeGrip()}
	<span class="rz" data-resize data-edit title={msg.timeline_resize_hint()}></span>
{/snippet}

{#each flow.members as m, i (m.id)}
	{@const tracks = cues[m.id].tracks}
	<div
		class="row"
		data-lane={m.id}
		style:height={laneHeight(m.id, tracks)}
	>
		<button
			type="button"
			class="lab"
			data-plays-on-space
			bind:this={labs[m.id]}
			class:idle={idle.has(m.id)}
			class:selected={selected.has(m.id)}
			aria-pressed={selected.has(m.id)}
			title={touchScreen ? msg.timeline_pick_hint_touch() : msg.timeline_pick_hint()}
			onclick={(e) => session.pickMember(m.id, e.shiftKey)}
		>
			<b
				class="no gr {m.globalRole}"
				class:long={isLongMarker(markers[m.id])}
				title={m.globalRole === 'top' ? msg.role_top() : msg.role_base()}>{markers[m.id]}</b
			>
			<span class="name" title={m.name}>{m.name}</span>
			{#if idle.has(m.id)}<span class="idle-tag" title={msg.timeline_idle_hint()}>{msg.timeline_idle()}</span>{/if}
		</button>
		<!-- 點空白處移播放頭是滑鼠、手指的捷徑；鍵盤用方向鍵移播放頭 -->
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
		<div class="trk" style:width={`${width}px`} onpointerdown={(e) => (downOnBlank = e.target === e.currentTarget)} onclick={seekAt}>
			{#each placed as p (p.action.id)}
				{@const member = p.action.members.find((x) => x.memberId === m.id)}
				{#if member}
					{@const d = drag?.id === p.action.id ? drag : null}
					{@const mine = cues[m.id].mine[p.action.id] ?? []}
					{@const narrow = p.width < BAR_MIN_W}
					<button
						type="button"
						class="bar"
						data-plays-on-space
						class:selected={p.action.id === selectedActionId}
						data-action-id={p.action.id}
						class:dragging={d !== null}
						class:narrow
						class:has-cues={mine.length > 0}
						class:has-phases={phaseBars[p.action.id].length > 0}
						class:tinted={!!p.action.color}
						style:left={`${p.left + (d?.mode === 'move' ? d.dx : 0)}px`}
						style:width={`${Math.max(p.width + (d?.mode === 'resize' ? d.dx : 0), 2)}px`}
						style:background={actionColor(p.action)}
						style:padding-top={namePad(p.action.id, mine.length > 0)}
						style:--tint={p.action.color ? `inset 6px 0 0 ${CATEGORY_COLORS[p.action.category]}` : undefined}
						title={member.role ? msg.timeline_bar_title_role({ action: p.label, role: roleText(member.role) }) : p.label}
						onclick={() => editor.pickAction(p.action.id)}
						ondblclick={() => editor.seekToAction(p.action.id)}
						onpointerdown={(e) => startDrag(e, p.action.id, m.id)}
					>
						{#each phaseBars[p.action.id] as ph (ph.id)}
							<span
								class="phase-tint"
								data-phase-tint
								aria-hidden="true"
								style:left={`${ph.at * p.halfPx}px`}
								style:width={`${ph.len * p.halfPx}px`}
								style:background={ph.color}
							></span>
							<span
								class="phase"
								data-phase={ph.label}
								aria-hidden="true"
								style:left={`${ph.at * p.halfPx}px`}
								style:width={`${ph.len * p.halfPx}px`}
								style:top={`${ph.row * PHASE_H}px`}
								style:height={`${PHASE_H}px`}
								style:background={ph.color}
							></span>
						{/each}
						<b>{p.name}</b>
						{#if member.role}<span class="role">{roleText(member.role)}</span>{/if}
						{#each mine as c, j (j)}
							<!-- 最後一拍的手位右邊對齊那一拍的結尾、往左撐開，字才不會被色條右邊切掉；跟色條多寬無關，拉右邊時也不會跑 -->
							{@const atEnd = c.kind === 'motion' && c.at + c.len >= p.action.length}
							<span
								class="cue {c.kind} {c.kind === 'count' ? c.word : ''}"
								data-cue={c.kind}
								aria-hidden="true"
								style:left={`${(atEnd ? c.at + c.len : c.at) * p.halfPx}px`}
								style:transform={atEnd ? 'translateX(-100%)' : undefined}
								style:width={c.kind === 'motion' ? undefined : `${c.len * p.halfPx}px`}
								style:min-width={c.kind === 'motion' ? `${c.len * p.halfPx}px` : undefined}
								style:max-width={c.kind === 'motion' ? `${motionRoom(mine, cues[m.id].track, c, p.action.length, atEnd) * p.halfPx}px` : undefined}
								style:top={`${lift[m.id] + NAME_H + (cues[m.id].track.get(c) ?? 0) * TRACK_H}px`}
								style:height={`${TRACK_H - 1}px`}>{whyText(cueWordWhy(c.kind, c.word))}</span
							>
						{/each}
						{#if p.action.id === selectedActionId}
							<!-- 選中的才不讓手指捲畫面（手指拖得動）：放一塊蓋滿色條的，把手在它裡面。不改色條本身的 touch-action：
							     連加動作每次換選 40 條，Chrome 播放時每格重分合成層會越來越慢（#450） -->
							<span class="touch-hold" data-touch-hold>{@render resizeGrip()}</span>
						{:else}
							{@render resizeGrip()}
						{/if}
					</button>
					{#if d?.mode === 'resize' && d.memberId === m.id && resizeReadout}
						<span
							class="readout at-end"
							class:out={resizeReadout.out}
							data-resize-readout
							style:left={`${p.left + Math.max(p.width + d.dx, 2)}px`}>{resizeReadout.text}</span
						>
					{/if}
				{/if}
			{/each}
			{#each walks[m.id] ?? [] as w (w.formationId)}
				{@const d =
					walkDrag?.formationId === w.formationId && walkDrag.ids.includes(m.id) ? walkDrag : null}
				{@const dx = d ? (walkPreview?.dx ?? d.dx) : 0}
				{@const dl = d && d.mode !== 'arrive' ? dx : 0}
				{@const dr = d && d.mode !== 'depart' ? dx : 0}
				<button
					type="button"
					class="walk"
					data-plays-on-space
					class:picked={selected.has(m.id)}
					class:dragging={d !== null}
					class:fast={w.tooFast}
					class:tiring={w.tiring}
					class:out={d?.memberId === m.id && walkPreview?.out}
					data-walk={w.formationId}
					aria-label={w.label}
					style:left={`${w.departSec * pxPerSec + dl}px`}
					style:width={`${Math.max((w.arriveSec - w.departSec) * pxPerSec + dr - dl, 2)}px`}
					style:height={`${WALK_HIT_H}px`}
					style:bottom={`${-WALK_HIT_DROP}px`}
					title={(session.editable ? msg.timeline_walk_title : msg.timeline_walk_title_view)({ speed: w.speed })}
					onpointerdown={(e) => startWalkDrag(e, w.formationId, m.id)}
					onclick={(e) => tapWalk(e, m.id)}
				>
					<span
						class="strip"
						data-walk-strip
						style:height={`${WALK_H}px`}
						style:bottom={`${WALK_HIT_DROP}px`}
					></span>
					{#if !d}
						{#each w.clashes as c, i (i)}
							{@const cw = Math.max((c.endSec - c.startSec) * pxPerSec, CLASH_MIN_W)}
							<span
								class="clash"
								data-walk-clash
								title={msg.timeline_clash()}
								style:left={`${((c.startSec + c.endSec) / 2 - w.departSec) * pxPerSec - cw / 2}px`}
								style:width={`${cw}px`}
								style:height={`${WALK_H}px`}
								style:bottom={`${WALK_HIT_DROP}px`}
							></span>
						{/each}
					{/if}
					{#if d?.memberId === m.id && walkPreview}
						<span class="readout" class:out={walkPreview.out} data-walk-readout>{walkPreview.text}</span>
					{/if}
					<span class="end l" data-end="depart"></span>
					<span class="end r" data-end="arrive"></span>
				</button>
			{/each}
		</div>
	</div>
{/each}

<style>
	.row {
		display: flex;
		height: 26px;
		border-bottom: 1px solid var(--line-soft, #e8ecf3);
	}
	.row:hover .trk {
		background-color: rgba(47, 102, 184, 0.03);
	}
	/* 名字欄疊在播放頭（z 4）和走位條（z 5）上面，橫向捲動時從名字底下過去。 */
	.lab {
		position: sticky;
		left: 0;
		z-index: 6;
		width: var(--lab-w, 120px);
		flex: none;
		justify-content: flex-start;
		gap: 8px;
		background: var(--surface-2, #f6f8fb);
		border: none;
		border-right: 1px solid var(--line, #d8dee9);
		border-radius: 0;
		padding: 0 8px 0 10px;
		font-size: 12px;
		text-align: left;
		white-space: nowrap;
		overflow: hidden;
	}
	.lab:hover {
		background: #eef2f8;
	}
	.lab.selected {
		background: var(--sel-soft, #dcf4fa);
		box-shadow: inset 3px 0 0 var(--sel, #19b4d8);
	}
	/* 標記圓圈：顏色照全局角色，跟場上的點一樣；多字的標記是橫的膠囊。 */
	.no.long {
		width: auto;
		padding: 0 4px;
		border-radius: 999px;
		font-size: 9px;
	}
	.no {
		flex: none;
		width: 22px;
		height: 22px;
		border-radius: 50%;
		display: inline-grid;
		place-items: center;
		font-size: 12px;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		line-height: 1;
		border: 1.5px solid #16213a;
	}
	.gr.base {
		background: #fff;
		color: #16213a;
	}
	/* 深色的字：白字在橘底上太淡 */
	.gr.top {
		background: var(--top, #e0664f);
		color: #16213a;
	}
	.name {
		overflow: hidden;
		text-overflow: ellipsis;
		font-weight: 500;
	}
	.lab.idle .name {
		color: #9aa3b5;
	}
	/* 「空檔」：字夠大、夠深，一看就懂（原本的「閒」太小像「開」，U54）。 */
	.idle-tag {
		margin-left: auto;
		flex: none;
		padding: 0 5px;
		border-radius: 4px;
		background: var(--line, #d8dee9);
		color: var(--text, #1a2238);
		font-size: 13px;
		font-weight: 700;
	}
	/* 灰條紋 = 沒在動作裡（站著或走位）；色條蓋在上面。 */
	.trk {
		position: relative;
		flex: none;
		height: 100%;
		background-image: repeating-linear-gradient(
			135deg,
			transparent 0 5px,
			rgba(102, 113, 138, 0.07) 5px 6px
		);
	}
	.bar {
		position: absolute;
		top: 3px;
		bottom: 3px;
		justify-content: flex-start;
		gap: 6px;
		border: none;
		border-radius: 5px;
		color: #fff;
		font-size: 11px;
		line-height: 1;
		padding: 0 6px;
		text-align: left;
		overflow: hidden;
		white-space: nowrap;
		cursor: grab;
		user-select: none;
		/* --tint：有辨識色時左邊那條大類的顏色（取代下緣的陰影）。 */
		box-shadow: var(--tint, inset 0 -2px 0 rgba(0, 0, 0, 0.14));
	}
	/* 選中的才不讓手指捲畫面（手指拖得動）；沒選中的手指一滑是捲動。蓋滿選中色條的一塊，不改色條本身（#450）。 */
	.touch-hold {
		position: absolute;
		inset: 0;
		touch-action: none;
	}
	.bar:hover {
		filter: brightness(1.06);
	}
	/* 有辨識色：左邊 4px 是大類的顏色，字往右讓一點。 */
	.bar.tinted {
		padding-left: 9px;
	}
	.role {
		opacity: 0.9;
	}
	/* 有拍點：名稱和任務角色擠到上半那一行，拍點畫在下面。 */
	.bar.has-cues {
		align-items: flex-start;
		padding-top: 1px;
		font-size: 10px;
	}
	/* 環節：最上緣的細條和那幾拍的淡底，不吃滑鼠，按下去還是按在色條上。名稱、任務角色疊在淡底上面。 */
	.phase,
	.phase-tint {
		position: absolute;
		pointer-events: none;
	}
	.phase-tint {
		top: 0;
		bottom: 0;
		opacity: 0.28;
	}
	.phase {
		box-shadow: 0 0 0 0.5px rgba(255, 255, 255, 0.8);
	}
	/* 字放不下用「…」（完整的字在 title）：先縮任務角色，再縮名稱。 */
	.bar > b,
	.role {
		position: relative;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.bar > b {
		flex: none;
		max-width: 100%;
	}
	.role {
		flex: 0 100 auto;
	}
	/* 拍點：不吃滑鼠，按下去還是按在色條上。down 藍、up 綠實心；步驟淡橘、左邊粗線；手位粉紅小字（跟拍點表單同色）。 */
	.cue {
		position: absolute;
		display: flex;
		align-items: center;
		box-sizing: border-box;
		padding: 0 2px;
		border-radius: 2px;
		font-size: 9px;
		font-weight: 700;
		line-height: 1;
		overflow: hidden;
		white-space: nowrap;
		pointer-events: none;
	}
	.cue.down,
	.cue.up {
		box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.7);
		color: #fff;
	}
	.cue.down {
		background: var(--cue-down);
	}
	.cue.up {
		background: var(--cue-up);
	}
	.cue.step {
		background: var(--cue-step-bg);
		border-left: 3px solid var(--cue-step-line);
		color: var(--cue-step-ink);
	}
	/* 手位只佔一拍，字常比一拍長：寬度跟著字撐開，最多到下一個手位，再長就「…」；最後一拍的往左撐。 */
	.cue.motion {
		display: block;
		line-height: 9px;
		text-overflow: ellipsis;
		background: var(--cue-motion-bg);
		color: var(--cue-motion-ink);
		font-weight: 600;
	}
	.bar.dragging {
		cursor: grabbing;
		z-index: 2;
		box-shadow: 0 4px 10px rgba(22, 33, 58, 0.3);
	}
	/* 色條右邊的把手：拉它改長度。點得到的範圍 12px（短的色條最多四成，留中間給拖整條）。 */
	.rz {
		position: absolute;
		top: 0;
		right: 0;
		bottom: 0;
		width: min(12px, 40%);
		cursor: ew-resize;
	}
	.bar:hover .rz {
		background: rgba(255, 255, 255, 0.35);
	}
	/* 手指：泳道（名字）至少 32px 高；拉長短的把手、走位條和兩端點得到的範圍變大，看起來不變。 */
	@media (pointer: coarse) {
		/* 名字 32px ＋ 下框線 1px（站位列固定在上面後，差的那 1px 會被它蓋到） */
		.row {
			min-height: 33px;
		}
		.rz {
			width: min(16px, 40%);
		}
		.walk::before {
			content: '';
			position: absolute;
			inset: -5px 0 -4px;
		}
	}
	/* 走位條：按鈕本身透明、比較高（好點），裡面的細條（.strip）貼在泳道下緣，蓋在色條上面；兩端是把手。
	   疊在播放頭（z 4）上面：播放頭停在端點上時，按下去拖到的是端點。 */
	.walk {
		position: absolute;
		z-index: 5;
		padding: 0;
		border: none;
		border-radius: 0;
		background: transparent;
		cursor: grab;
		user-select: none;
		--walk-color: var(--ink, #16213a);
	}
	.walk:hover {
		background: transparent;
	}
	.strip {
		position: absolute;
		left: 0;
		right: 0;
		border-radius: 3px;
		background: var(--walk-color);
		opacity: 0.8;
		pointer-events: none;
	}
	/* 拖的時候的拍數：浮在走位條上面。拖出範圍（放開會被擋）變紅底。 */
	.readout {
		position: absolute;
		bottom: calc(100% + 2px);
		left: 50%;
		transform: translateX(-50%);
		padding: 2px 6px;
		border-radius: 4px;
		background: var(--ink, #16213a);
		color: #fff;
		font-size: 11px;
		font-weight: 700;
		line-height: 14px;
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
		pointer-events: none;
	}
	/* 拉色條右邊時：寫在色條右端旁邊，垂直置中。 */
	.readout.at-end {
		bottom: auto;
		top: 50%;
		z-index: 3;
		transform: translate(6px, -50%);
	}
	.readout.out {
		background: var(--danger, #c8372d);
	}
	.walk.picked {
		touch-action: none;
	}
	.walk:hover .strip,
	.walk.dragging .strip {
		opacity: 1;
	}
	/* 走太快：紅色；很喘：橘色。跟場地上的線一樣。 */
	.walk.fast {
		--walk-color: var(--walk-fast, #e5202e);
	}
	.walk.tiring {
		--walk-color: var(--walk-tiring, #ff9500);
	}
	.walk.fast .strip,
	.walk.tiring .strip {
		opacity: 0.9;
	}
	/* 撞位：走位條上撞到的那段疊紫色，跟紅、橘分得開。 */
	.clash {
		position: absolute;
		border-radius: 3px;
		background: var(--walk-clash, #a855f7);
		pointer-events: none;
	}
	/* 拖出範圍：細條變成虛線的危險色，放開會還原。 */
	.walk.out .strip {
		background: repeating-linear-gradient(90deg, var(--danger, #c8372d) 0 4px, transparent 4px 6px);
		opacity: 1;
	}
	.walk.dragging {
		cursor: grabbing;
	}
	/* 兩端的把手：點得到的範圍 8px，看起來不變。 */
	.end {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 8px;
		cursor: ew-resize;
	}
	.end.l {
		left: 0;
	}
	.end.r {
		right: 0;
	}
	/* 手指：把手往走位條外面多伸 8px、裡面最多 14px（短的走位條最多四成），上下也伸進泳道之間的空隙；
	   短的走位條也比滑鼠的大。要寫在上面 .end 後面，不然被它蓋掉。 */
	@media (pointer: coarse) {
		.end {
			top: -5px;
			bottom: -4px;
			width: calc(8px + min(14px, 40%));
		}
		.end.l {
			left: -8px;
		}
		.end.r {
			right: -8px;
		}
	}
	/* 選到：貼著色條的深色框（用陰影畫）。外框留給焦點（全站的青色外框），兩個同時出現也分得開。 */
	.bar.selected {
		box-shadow:
			var(--tint, inset 0 -2px 0 rgba(0, 0, 0, 0.14)),
			0 0 0 2px var(--ink, #16213a);
		z-index: 1;
	}
	.bar.selected.dragging {
		box-shadow:
			var(--tint, inset 0 0 0 transparent),
			0 0 0 2px var(--ink, #16213a),
			0 4px 10px rgba(22, 33, 58, 0.3);
		z-index: 2;
	}
	/* 很短的色條：撐到 BAR_MIN_W，疊在播放頭（z 4）上面，跟走位條（z 5）一樣高（走位條畫在後面，貼下緣的那段還是走位條的）。
	   要寫在選到、拖的規則後面，不然被它們的 z-index 蓋掉。 */
	.bar.narrow {
		min-width: 16px;
		z-index: 5;
	}
</style>
