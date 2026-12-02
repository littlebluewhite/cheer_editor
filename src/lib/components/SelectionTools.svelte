<script lang="ts">
	// 選人工具列和右鍵選單：浮在場地上面固定留給它的那一條（Field 的 .stage.band：場地不跳，也不蓋住人和條號；拖人時先收起來，那一條讓給位置文字）；右鍵選單是同一份清單（selectionActions）。
	// 按一項：選到的人照那一項算新位置，走 moveGroup（跟拖人同一條路）：這一拍沒有站位就插一張、往後帶、算一步復原，
	// 提示和播放頭也跟拖人一樣（session.moved）。播放中就先暫停在整拍（跟開始拖人一樣）。
	// 「跟第 [_] 張一樣」走 placeGroup：一樣的路，只是會讓人走太快時先問。
	// 沒選人時工具列只剩套用全隊的項目（跟第 [_] 張一樣［全隊套用］）；在場上空白處按右鍵，選單上也是它。還沒有隊員時都沒有。
	// 工具列靠左，項目照 selectionActions 的順序：選的人變多只往後加，前面的鈕不換位置。
	import { currentFormation, formationAt, groupPositions, readNumber } from '#lib/core';
	import { getEditor } from '#lib/editor.svelte.js';
	import { m } from '#lib/paraglide/messages.js';
	import { getEditorSession } from '#lib/editor-session.svelte.js';
	import { below, menuKeys, popover } from '#lib/popover.svelte.js';
	import { selectionActions, type SelectionAction } from '#lib/selection-actions.js';

	let {
		zoom,
		dragging,
		menu,
		onclosemenu
	}: {
		/** 場地放大倍數：新位置照它吸附（跟拖人一樣）。 */
		zoom: number;
		/** 正在拖人：工具列先收起來，那一條讓給位置文字（Field 的 .readout）。 */
		dragging: boolean;
		/** 右鍵選單開在哪（畫面座標）；null = 沒開。 */
		menu: { x: number; y: number } | null;
		onclosemenu: () => void;
	} = $props();

	const session = getEditorSession();
	const { playback } = getEditor();
	const count = $derived(session.selectedMemberIds.length);
	/** 還沒有隊員：沒有可以改的人，工具列和右鍵選單都不出現（U37）。 */
	const actions = $derived(session.flow!.members.length ? selectionActions(count) : []);

	/** 播放頭在哪張站位（在站位上、還是在它後面）和選到誰：換了，框裡打的數字就不算了。 */
	const where = $derived.by(() => {
		const { number } = currentFormation(session.flow!, playback.sec);
		const on = !!formationAt(session.flow!, playback.sec);
		return { number, on, key: `${number}${on ? '' : '+'}|${session.selectedMemberIds.join()}` };
	});
	/**
	 * 「第幾張站位」框打的字（打的時候在哪）；沒打過或換過地方，就是播放頭前面那一張（以前的「跟上一張一樣」）。
	 * 存打的字不存數字：0、空白也是打了，按下去照規則擋下說範圍，不當成沒打改用預設那一張（B04）。
	 */
	let typed = $state<{ text: string; key: string } | null>(null);
	const nth = $derived(
		typed?.key === where.key ? typed.text : String(Math.max(1, where.on ? where.number - 1 : where.number))
	);
	/** 「套用」鈕的字：沒選人時寫「全隊套用」。「全隊」寫在數字框後面的鈕上，框前面的字不變，框不換位置（U78）。 */
	const apply = $derived(count ? m.session_same_as_apply() : m.session_same_as_apply_team());
	/** 「套用」鈕的名字：鈕上的字接整句，[_] 換成框裡的字。 */
	const nameOf = (a: SelectionAction) => m.session_same_as_named({ apply, label: a.label.replace('[_]', nth) });
	/** 一組裡的幾項接成「甲或乙或丙」。 */
	const either = (labels: string[]) => labels.reduceRight((rest, first) => m.selection_or({ first, rest }));

	/** 畫出來的一項：一個動作自己一顆鈕；同一組（group）的收成一顆「組名 ▾」，點了才看到裡面幾項。 */
	interface Item {
		label: string;
		title: string;
		/** 收成一組時是組名；一個動作自己一顆鈕時沒有。 */
		group?: string;
		actions: SelectionAction[];
	}
	const items = $derived(
		actions.reduce<Item[]>((list, a) => {
			if (!a.group) return [...list, { label: a.label, title: a.title, actions: [a] }];
			const at = list.find((i) => i.group === a.group);
			if (at) {
				at.actions.push(a);
				at.title = either(at.actions.map((x) => x.label));
				return list;
			}
			return [...list, { label: `${a.group} ▾`, title: a.label, group: a.group, actions: [a] }];
		}, [])
	);

	/** 工具列上打開的那一組（▾ 小選單）和它的鈕。 */
	let openGroup = $state<{ label: string; button: HTMLElement } | null>(null);
	let open = $state<{ menu: typeof menu; label: string } | null>(null);
	/** 右鍵選單裡展開的那一組（換一次右鍵選單就收回去）。 */
	const expanded = $derived(open && open.menu === menu ? open.label : null);

	function run(a: SelectionAction) {
		onclosemenu();
		openGroup = null;
		playback.pauseOnBeat();
		const flow = session.flow!;
		const sec = playback.sec;
		const ids = count ? session.selectedMemberIds : flow.members.map((m) => m.id);
		const total = flow.formations.length;
		// 框裡的字照「1 到張數的整數」讀；0、空白、負數、小數、超過張數都說範圍
		const read = readNumber(nth, { step: 1, min: 1, max: total });
		if (a.nth && read.kind === 'blocked') return void (session.notice = (total === 1 ? m.selection_only_formations_one : m.selection_only_formations)({ total }));
		const n = read.kind === 'ok' ? read.value : 0;
		// 跟第 N 張一樣：離前後的站位太近、會有人走太快時，ask 先在場上問（U37）
		const name = a.nth ? 'placeGroup' : 'moveGroup';
		session.ask.send({ name, args: [sec, a.place(flow, groupPositions(flow, sec, ids), zoom, n)] }, {
			done: (r) => session.moved(r)
		});
	}

	/** 選單放在按右鍵的地方，不超出畫面。 */
	const at = (p: { x: number; y: number }) => (pop: HTMLElement) => ({
		top: Math.max(8, Math.min(p.y, innerHeight - 8 - pop.offsetHeight)),
		left: Math.max(8, Math.min(p.x, innerWidth - 8 - pop.offsetWidth))
	});
</script>

<!-- 跟第 [_] 張一樣：[_] 是數字框，整句後面是「套用」鈕（按 Enter 也算按） -->
{#snippet item(a: SelectionAction, role: 'menuitem' | undefined)}
	{#if a.nth}
		{@const [before, after] = a.label.split('[_]')}
		<!-- 說明掛在整組上：滑鼠停在字、數字框、按鈕上都看得到 -->
		<span class="nth" title={a.title}>
			{before.trim()}
			<input
				type="number"
				min="1"
				max={session.flow!.formations.length}
				aria-label={m.selection_nth()}
				value={nth}
				oninput={(e) => (typed = { text: e.currentTarget.value, key: where.key })}
				onkeydown={(e) => e.key === 'Enter' && run(a)}
			/>
			{after.trim()}
			<button type="button" class="apply" {role} title={a.title} aria-label={nameOf(a)} onclick={() => run(a)}>{apply}</button>
		</span>
	{:else}
		<button type="button" {role} title={a.title} onclick={() => run(a)}>{a.label}</button>
	{/if}
{/snippet}

{#if actions.length && !dragging}
	<div class="tools-bar" role="toolbar" aria-label={m.selection_toolbar()} data-keep-visible>
		{#each items as i (i.label)}
			{#if i.group}
				<button
					type="button"
					title={i.title}
					aria-haspopup="menu"
					aria-expanded={openGroup?.label === i.label}
					onclick={(e) =>
						(openGroup = openGroup?.label === i.label ? null : { label: i.label, button: e.currentTarget })}
				>
					{i.label}
				</button>
			{:else}
				{@render item(i.actions[0], undefined)}
			{/if}
		{/each}
	</div>
{/if}

{#if openGroup}
	{@const group = items.find((i) => i.label === openGroup?.label)}
	{#if group}
		<!-- 工具列上「組名 ▾」的小選單：點外面、按 Esc 就收 -->
		<div
			class="menu"
			role="menu"
			aria-label={group.group}
			{@attach popover({
				place: below(openGroup.button, { gap: 4, align: 'left', flip: true }),
				close: () => (openGroup = null),
				inside: [openGroup.button]
			})}
			{@attach menuKeys}
		>
			{#each group.actions as a (a.label)}
				<button type="button" role="menuitem" title={a.title} onclick={() => run(a)}>{a.label}</button>
			{/each}
		</div>
	{/if}
{/if}

{#if menu && actions.length}
	<!-- 右鍵選單：點外面、按 Esc 就收（popover.svelte.ts） -->
	<div
		class="menu"
		role="menu"
		aria-label={m.selection_menu()}
		{@attach popover({ place: at(menu), close: onclosemenu })}
		{@attach menuKeys}
	>
		{#each items as i (i.label)}
			{#if i.group}
				<button
					type="button"
					role="menuitem"
					title={i.title}
					aria-expanded={expanded === i.label}
					onclick={() => (open = expanded === i.label ? null : { menu, label: i.label })}
				>
					{i.label}
				</button>
				{#if expanded === i.label}
					{#each i.actions as a (a.label)}
						<button type="button" role="menuitem" class="sub" title={a.title} onclick={() => run(a)}>{a.label}</button>
					{/each}
				{/if}
			{:else}
				{@render item(i.actions[0], 'menuitem')}
			{/if}
		{/each}
	</div>
{/if}

<style>
	/* 浮在場地上面留給它的那一條（Field 的 .stage.band）：出現、收起都不推動場地，也不蓋到場地。
	   靠左（跟拖人時的位置文字一樣）：選的人變多只往右加項目，前面的鈕不換位置（U78）。 */
	.tools-bar {
		position: absolute;
		top: 4px;
		left: 4px;
		z-index: 11;
		display: flex;
		gap: 4px;
		height: 36px;
		box-sizing: border-box;
		padding: 3px;
		border-radius: 10px;
		background: var(--surface, #fff);
		border: 1px solid var(--line, #d8dee9);
		box-shadow: var(--shadow-pop);
	}
	.tools-bar button {
		border: none;
		padding: 0 12px;
	}
	/* 跟第 [_] 張一樣：字、數字框、按鈕排一行 */
	.nth {
		display: flex;
		align-items: center;
		gap: 4px;
		padding-left: 4px;
		white-space: nowrap;
	}
	.nth input {
		width: 3.5em;
		text-align: center;
	}
	/* 「套用」看起來就是一顆鈕（工具列別的鈕沒框，這顆有框），不像一句話的尾巴（U37）；左右留少一點，1024 寬選 3 人時整條還放得下 */
	.nth .apply {
		border: 1px solid var(--line, #d8dee9);
		background: var(--surface-2, #f4f6fa);
		font-weight: 600;
		padding: 0 8px;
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
	.menu button {
		justify-content: flex-start;
		border: none;
		padding: 6px 10px;
	}
	.menu button.sub {
		padding-left: 22px;
	}
	/* 觸控（iPad）：按鈕至少 40px 高，跟上方列、右邊欄一樣（ADR 0005）；工具列跟著變高（Field 的 --tools-h 也跟著） */
	@media (pointer: coarse) {
		.tools-bar {
			height: 48px;
		}
		.tools-bar button,
		.menu button {
			min-height: 40px;
		}
	}
</style>
