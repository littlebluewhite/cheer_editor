<script lang="ts" module>
	/** 縮圖的寬（px）：最後一張縮圖比流程結尾還右邊，時間軸「符合寬度」要算進去。 */
	export const THUMB_W = 80;
</script>

<script lang="ts">
	// 站位縮圖列：每張站位一個小站位圖，放在它的站位時間上。
	// 流程和選取從 session 拿。點縮圖＝選這張並跳到那一拍；✕＝刪掉（開頭那張沒有 ✕；滑鼠移上去、選到時才出現）。
	// 跟下一張靠太近的縮圖變窄，不蓋到下一張；窄到畫不清楚的只畫號碼小標籤（沒有 ✕，選到後按 Delete 刪）；
	// 還是疊到的幾張，上下分層錯開排（變矮），每張都點得到。選到的那張照原本的大小畫完整（有 ✕），浮在別張上面（U35）。
	// 拖縮圖＝挪站位：吸到最近的整拍（按著 Alt 半拍；口號段 0.1 秒，跟點八拍尺一樣，B30），縮圖上寫新的站位時間；拖過前後一張（或流程頭尾）就停在最遠能放的那一格，
	// 放開才送到 session 的 ask，提示「已靠到邊界」。開頭那張拖不動。
	// 刪掉（session.removeFormation，提示旁邊有「復原」）、挪好都算一步；挪好了選著這張，播放頭跳到新的站位時間（session.formationMoved）。
	// 空白處雙擊＝在最近的那一拍（整拍，按著 Alt 半拍）插一張站位（位置自動帶入，跟拖人插的一樣），選著它，播放頭跳過去。
	import {
		farthestLegal,
		fieldGeometry,
		formationAt,
		formationTimes,
		moveFormation,
		nearestPosition,
		snapToBeat,
		timeWhy,
		toSeconds,
		totalSeconds,
		type TimePosition
	} from '#lib/core';
	import type { Snippet } from 'svelte';
	import { getEditor } from '#lib/editor.svelte.js';
	import { whyText } from '#lib/reason-text.js';
	import { m } from '#lib/paraglide/messages.js';
	import { getEditorSession } from '#lib/editor-session.svelte.js';
	import Icon from './Icon.svelte';
	import { followPointer, touchOnUnpicked } from './pointer';

	interface Props {
		/** 時間軸 1 秒幾 px。 */
		pxPerSec: number;
		/** 畫在縮圖底下的東西（時間軸的播放頭線那一段）：放在這一列裡，雙擊它照樣是雙擊站位列。 */
		children?: Snippet;
	}

	let { pxPerSec, children }: Props = $props();

	const session = getEditorSession();
	/** 點縮圖：播放頭跳到這張的站位時間（編輯器 module 的播放）。 */
	const { playback } = getEditor();
	// 時間軸只在有流程時畫。
	const flow = $derived(session.flow!);
	const selectedId = $derived(session.selectedFormationId);

	/** 縮圖最窄：號碼和 ✕ 還放得下、小站位圖看得出來；再窄就只畫號碼小標籤。 */
	const MIN_THUMB_W = 44;
	/** 號碼小標籤最窄（兩位數的號碼放得下）。 */
	const TAG_W = 18;
	/** 拖超過這麼多 px 才算拖；沒超過就是點一下（手抖不會挪到）。 */
	const DRAG_PX = 10;
	const g = $derived(fieldGeometry(flow.field));
	const items = $derived(formationTimes(flow));
	/** 到最後一張縮圖的右緣，至少到流程結尾（整條空白處都點得到、雙擊得到）。 */
	const width = $derived(Math.max(Math.max(0, ...items.map((i) => i.sec)) * pxPerSec + THUMB_W, totalSeconds(flow) * pxPerSec));
	/** 每張縮圖的寬：跟下一張站位靠太近時變窄，不蓋到下一張；比 MIN_THUMB_W 窄就變成號碼小標籤（不窄過 TAG_W）。 */
	const widths = $derived(
		items.map(({ sec }, i) => {
			const next = items[i + 1];
			if (!next) return THUMB_W;
			const room = (next.sec - sec) * pxPerSec - 4;
			return room >= MIN_THUMB_W ? Math.min(THUMB_W, room) : Math.max(TAG_W, room);
		})
	);

	/** 縮圖的上緣和高（px）：沒疊到別張時照原本的。 */
	const THUMB_TOP = 6;
	const THUMB_H = 64;
	/** 分層時上下兩層之間留的空（px）。 */
	const LEVEL_GAP = 2;

	/**
	 * 每張縮圖排在第幾層、那一群共幾層。照時間一張一張放，放進最上面一層還空著的地方（左緣不早於那一層上一張的右緣）；
	 * 連著疊在一起的算一群，一群裡的縮圖平分高度。
	 */
	const levels = $derived.by(() => {
		const out: { level: number; of: number }[] = [];
		let start = 0;
		let reach = -Infinity;
		let ends: number[] = [];
		const close = (end: number) => {
			const of = Math.max(...out.slice(start, end).map((o) => o.level)) + 1;
			for (let j = start; j < end; j++) out[j].of = of;
		};
		items.forEach(({ sec }, i) => {
			const left = sec * pxPerSec;
			if (left >= reach) {
				if (i > 0) close(i);
				start = i;
				ends = [];
			}
			let level = ends.findIndex((e) => e <= left);
			if (level === -1) level = ends.length;
			ends[level] = left + widths[i];
			reach = Math.max(reach, ends[level]);
			out.push({ level, of: 1 });
		});
		if (items.length) close(items.length);
		return out;
	});

	/** 第 i 張縮圖的上緣和高（px）。 */
	function box(i: number): { top: number; height: number } {
		const { level, of } = levels[i];
		const height = (THUMB_H - LEVEL_GAP * (of - 1)) / of;
		return { top: THUMB_TOP + level * (height + LEVEL_GAP), height };
	}

	/** 正在拖的那張和吸到的那一格；還沒拖超過 DRAG_PX 時 to 是 null。clamped = 拖過頭、停在邊界。 */
	let drag = $state<{ id: string; to: TimePosition | null; clamped: boolean } | null>(null);
	/** 剛拖完：放開後瀏覽器接著送的 click 不算點縮圖。 */
	let dragged = false;

	/** 拖過頭停在半拍上的邊界：退到朝原位（fromSec）那邊的整拍；那一拍也不能放、或已經在原位就照原樣。 */
	function wholeBeatToward(to: TimePosition, fromSec: number, legal: (p: TimePosition) => boolean): TimePosition {
		const at = toSeconds(flow, to);
		const beat = snapToBeat(flow, at);
		if (Math.abs(beat - at) < 1e-9 || Math.abs(fromSec - at) < 1e-9) return to;
		const back = nearestPosition(flow, (beat - at) * (fromSec - at) > 0 ? beat : 2 * at - beat);
		return legal(back) ? back : to;
	}

	function startDrag(e: PointerEvent, id: string, sec: number) {
		// 手指按在沒選中的縮圖上：一滑是捲時間軸，點一下選中才拖得動（docs/adr/0005-ipad-touch.md）。
		if (e.button !== 0 || touchOnUnpicked(e, id === selectedId)) return;
		const x = e.clientX;
		drag = { id, to: null, clamped: false };
		followPointer(
			e,
			(m) => {
				if (drag && (drag.to || Math.abs(m.clientX - x) > DRAG_PX)) {
					const legal = (p: TimePosition) => moveFormation(flow, id, p).kind === 'ok';
					const r = farthestLegal(flow, sec, snapToBeat(flow, sec + (m.clientX - x) / pxPerSec, m.altKey), legal);
					// 拖過頭停在邊界：邊界在半拍上也退到整拍（B30）；按著 Alt 照停半拍
					if (r.clamped && !m.altKey) r.to = wholeBeatToward(r.to, sec, legal);
					Object.assign(drag, r);
				}
			},
			() => {
				const to = drag?.to;
				const clamped = !!drag?.clamped;
				drag = null;
				if (!to) return;
				dragged = true;
				setTimeout(() => (dragged = false));
				if (Math.abs(toSeconds(flow, to) - sec) < 1e-9) {
					if (clamped) session.notice = m.session_at_edge();
					return;
				}
				// 被擋時縮圖已經彈回原位，還原不用再做什麼。
				session.ask.send({ name: 'moveFormation', args: [id, to] }, {
					revert: () => {},
					done: (r) => session.formationMoved(id, r, clamped)
				});
			},
			() => (drag = null)
		);
	}

	let trk: HTMLElement;

	/** 雙擊站位列的空白處：在最近的那一拍插一張站位。點在縮圖上、流程頭尾之外不算。 */
	function insertAt(e: MouseEvent) {
		if ((e.target as Element).closest('.th, .lab')) return;
		const raw = (e.clientX - trk.getBoundingClientRect().left) / pxPerSec;
		if (raw < 0 || raw >= totalSeconds(flow)) return;
		const sec = snapToBeat(flow, raw, e.altKey);
		session.ask.send({ name: 'insertFormation', args: [sec] }, {
			done: () => {
				session.moved({ inserted: true, sec, carried: 0 });
				session.selectFormation(formationAt(session.flow!, sec)!.id);
			}
		});
	}

	/**
	 * 按下去的地方是空白處（不是縮圖、播放頭線）：放開後的 click 才算點空白處
	 * （拖縮圖拖過頭、放在空白處時，瀏覽器把 click 送給這一列；拖播放頭線放開也是）。
	 */
	let downOnBlank = false;

	/** 點站位列的空白處：播放頭跳到最近的那一拍（跟雙擊插站位同一拍，U09）。 */
	function seekAt(e: MouseEvent) {
		if (!downOnBlank || e.target !== trk || totalSeconds(flow) === 0) return;
		playback.seek(snapToBeat(flow, (e.clientX - trk.getBoundingClientRect().left) / pxPerSec, e.altKey));
	}
</script>

<!-- 雙擊插站位是滑鼠捷徑；鍵盤照樣是播放頭移過去再拖人（方向鍵）插站位。點空白處移播放頭也是（鍵盤用方向鍵移）。 -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="row film" ondblclick={insertAt}>
	<div class="lab">{m.timeline_formations()}</div>
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<div
		class="trk"
		bind:this={trk}
		style:width={`${width}px`}
		title={session.editable ? m.timeline_film_hint() : m.timeline_film_hint_view()}
		onpointerdown={(e) => (downOnBlank = e.target === trk)}
		onclick={seekAt}
	>
		{#each items as { formation, sec, deletable }, i (formation.id)}
			{@const to = drag?.id === formation.id ? drag.to : null}
			<!-- 拖著的、選到的那張畫完整（原本的寬和高、小站位圖、✕），浮在別張上面（U35） -->
			{@const full = !!to || selectedId === formation.id}
			{@const tag = !full && widths[i] < MIN_THUMB_W}
			<div
				class="th"
				class:tag
				class:on={selectedId === formation.id}
				class:movable={deletable}
				class:dragging={!!to}
				class:lower={!full && levels[i].level > 0}
				style:left={`${(to ? toSeconds(flow, to) : sec) * pxPerSec}px`}
				style:width={`${full ? THUMB_W : widths[i]}px`}
				style:top={`${full ? THUMB_TOP : box(i).top}px`}
				style:height={`${full ? THUMB_H : box(i).height}px`}
				title=""
			>
				<button
					type="button"
					class="pick"
					data-plays-on-space
					aria-label={formation.name
						? m.timeline_formation_named({ n: i + 1, name: formation.name })
						: m.eight_count_formation_now({ n: i + 1 })}
					title={tag
						? formation.name
							? (deletable ? m.timeline_formation_named_delete_hint : m.timeline_formation_named)({ n: i + 1, name: formation.name })
							: deletable
								? m.timeline_formation_delete_hint({ n: i + 1 })
								: m.eight_count_formation_now({ n: i + 1 })
						: formation.name
							? m.timeline_formation_named({ n: i + 1, name: formation.name })
							: undefined}
					aria-pressed={selectedId === formation.id}
					onclick={() => {
						if (dragged) return;
						session.selectFormation(formation.id);
						playback.seek(sec);
					}}
					onpointerdown={deletable ? (e) => startDrag(e, formation.id, sec) : undefined}
				>
					{#if !tag}
						<svg
							viewBox="{g.outer.x} {g.outer.y} {g.outer.width} {g.outer.height}"
							preserveAspectRatio="xMidYMid meet"
							aria-hidden="true"
						>
							<rect class="margin" x={g.outer.x} y={g.outer.y} width={g.outer.width} height={g.outer.height} />
							<rect class="mat" x={g.mat.x} y={g.mat.y} width={g.mat.width} height={g.mat.height} />
							{#each flow.members as m (m.id)}
								{@const p = formation.pos[m.id]}
								{#if p}<circle class={m.globalRole} cx={p[0]} cy={p[1]} r="0.45" />{/if}
							{/each}
						</svg>
					{/if}
					<span>{i + 1}</span>
					{#if to}
						<!-- 拖的時候寫新的站位時間；home 是這張原本的段（拖得動的不是開頭那張，一定有段） -->
						<em class="name when" aria-hidden="true">{whyText(timeWhy(flow, formation.segmentId!, to))}</em>
					{:else if formation.name && !tag}<em class="name" aria-hidden="true">{formation.name}</em>{/if}
				</button>
				{#if deletable && !tag}
					<button
						type="button"
						class="del"
						data-edit
						aria-label={m.timeline_delete_formation({ n: i + 1 })}
						onclick={() => session.removeFormation(formation.id)}><Icon name="close" size={11} /></button
					>
				{/if}
			</div>
		{/each}
		{@render children?.()}
	</div>
</div>

<style>
	.row {
		display: flex;
		height: 76px;
		border-bottom: 1px solid var(--line-soft, #e8ecf3);
	}
	.lab {
		position: sticky;
		left: 0;
		z-index: 6;
		width: var(--lab-w, 120px);
		flex: none;
		background: var(--surface-2, #f6f8fb);
		border-right: 1px solid var(--line, #d8dee9);
		padding: 0 8px 0 12px;
		display: flex;
		align-items: center;
		font-weight: 600;
		color: var(--muted, #66718a);
	}
	.trk {
		position: relative;
		flex: none;
		height: 100%;
	}
	/* 縮圖的左邊對齊站位的時間點。疊在時間軸畫的播放頭線（站位列那一段）上面：按在縮圖上是點縮圖。 */
	.th {
		position: absolute;
		z-index: 1;
		top: 6px;
		width: 80px;
		height: 64px;
	}
	.th::before {
		content: '';
		position: absolute;
		left: 0;
		top: -6px;
		height: 6px;
		width: 2px;
		background: #9aa6bf;
	}
	/* 分層排在下面的縮圖：時間點的短線會畫到上一層的縮圖上，不畫。 */
	.th.lower::before {
		display: none;
	}
	/* 號碼在左邊自己一欄，小圖在右邊：號碼不蓋到站在角落的人。 */
	.pick {
		position: relative;
		display: flex;
		width: 100%;
		height: 100%;
		padding: 0;
		border: 2px solid var(--line, #d8dee9);
		border-radius: 8px;
		background: #e4e8ef;
		overflow: hidden;
	}
	.pick:hover {
		border-color: #a9b5cc;
		background: #e4e8ef;
	}
	.th.on .pick {
		border-color: var(--sel, #19b4d8);
		box-shadow: 0 0 0 3px var(--sel-soft, #dcf4fa);
	}
	/* 挪站位：拖得動的縮圖是手掌游標；拖的時候浮起來、蓋在別張上面，✕ 先藏起來。 */
	.th.movable .pick {
		cursor: grab;
		user-select: none;
	}
	/* 選中的才不讓手指捲畫面（手指拖得動）。 */
	.th.on.movable .pick {
		touch-action: none;
	}
	.th.dragging {
		z-index: 5;
	}
	/* 拉得很近還是疊到時，選到的那張蓋在上面。 */
	.th.on {
		z-index: 4;
	}
	.th.dragging .pick {
		cursor: grabbing;
		border-color: var(--sel, #19b4d8);
		box-shadow:
			0 0 0 3px var(--sel-soft, #dcf4fa),
			0 6px 14px rgb(22 33 58 / 0.28);
	}
	/* ✕ 平常藏起來，滑鼠移上去、選到、鍵盤移到這張時才出現（不蓋著小站位圖，也不容易誤刪）；拖的時候藏起來。 */
	.del {
		display: none;
	}
	.th:hover .del,
	.th.on .del,
	.th:focus-within .del {
		display: inline-flex;
	}
	.th.dragging .del {
		display: none;
	}
	/* 號碼小標籤：太窄畫不清楚小站位圖，只寫號碼。 */
	.th.tag .pick {
		border-radius: 5px;
		background: var(--surface, #fff);
	}
	.th.tag .pick span {
		flex: 1;
		align-self: flex-start;
		min-width: 0;
		padding: 0;
		border-radius: 3px 3px 0 0;
	}
	svg {
		display: block;
		flex: 1;
		min-width: 0;
		height: 100%;
	}
	.margin {
		fill: #e4e8ef;
	}
	.mat {
		fill: var(--mat, #2f66b8);
	}
	circle {
		stroke: #16213a;
		stroke-width: 0.08;
	}
	circle.base {
		fill: #fff;
	}
	circle.top {
		fill: var(--top, #e0664f);
	}
	.pick span {
		order: -1;
		flex: none;
		min-width: 15px;
		font-size: 10px;
		line-height: 15px;
		font-weight: 700;
		text-align: center;
		color: #fff;
		background: var(--ink, #16213a);
		padding: 0 2px;
	}
	/* 站位名稱：縮圖底下一條，太長就切掉，滑鼠停上去看全名。 */
	.name {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		padding: 1px 4px;
		font-size: 10px;
		font-style: normal;
		font-weight: 700;
		line-height: 14px;
		text-align: left;
		color: #fff;
		background: rgb(22 33 58 / 0.82);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	/* 拖的時候換成新的站位時間，置中、深底白字。 */
	.name.when {
		text-align: center;
		font-variant-numeric: tabular-nums;
		background: var(--ink, #16213a);
	}
	.del {
		position: absolute;
		right: 3px;
		top: 3px;
		width: 18px;
		height: 18px;
		padding: 0;
		border-radius: 4px;
	}
	.del:hover {
		color: var(--danger, #c8372d);
	}
	/* 手指：✕ 點得到的範圍變大，看起來不變。 */
	@media (pointer: coarse) {
		.del::after {
			content: '';
			position: absolute;
			inset: -8px;
		}
	}
</style>
