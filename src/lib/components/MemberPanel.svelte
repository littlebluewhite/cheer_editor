<script lang="ts">
	// 隊員名單：加隊員、改隊員、排順序、刪隊員。名單順序 = 泳道順序和號碼。規則（40 人上限、必填、名字長度、貼上的行認不認得）都交給流程核心判斷；
	// 已經滿 40 人時加隊員表單停用，寫為什麼。
	// 排順序：每一列「往上」「往下」，拖圓圈（標記）放到別列，或點圓圈打號碼（打 1 就移到第一個；不是 1–人數的整數就標紅、寫範圍，U44）。
	// 同名的列框黃，寫「跟第 N 位同名」（U66）。名字太長不切字，交給流程核心擋下、寫原因（B37）。
	// 刪隊員先在那一列下面顯示流程核心給的「要確認」說明，按確定才刪；他在的組有紀錄時跟在動作裡移人一樣，選保留舊紀錄或清掉重算。改名字被擋下的原因也畫在那一列下面。
	// 改名字而他有紀錄時，核心回「要選」：保留舊紀錄（改錯字）、清掉重算（換人了）、取消（名字還原）。
	import { tick } from 'svelte';
	import { getEditorSession } from '#lib/editor-session.svelte.js';
	import { truncate } from '#lib/truncate.js';
	import CharCount from './CharCount.svelte';
	import { commitField } from './commit-field';
	import ConfirmList from './ConfirmList.svelte';
	import Icon from './Icon.svelte';
	import { isLongMarker } from '#lib/marker.js';
	import { reveal, revealAlert } from './reveal';
	import { invalid } from './field-error';
	import { reasonText, whyText, joinText } from '#lib/reason-text.js';
	import { m } from '#lib/paraglide/messages.js';
	import {
		GENDERS,
		GLOBAL_ROLES,
		MAX_MEMBERS,
		duplicateNames,
		memberMarkers,
		memberName,
		readNumber,
		sameNameAs,
		said,
		type Gender,
		type GlobalRole,
		type MemberChanges,
		type Why
	} from '#lib/core';

	const session = getEditorSession();
	const flow = $derived(session.flow!);

	let names = $state('');
	/** 每一列的名字欄（旁邊的字數要看它）。 */
	const nameInputs = $state<HTMLInputElement[]>([]);
	let gender = $state<Gender | ''>('');
	let globalRole = $state<GlobalRole | ''>('');
	/**
	 * 等教練回答的事和流程核心給的說明：刪隊員（確定刪除），或改了有紀錄的人的名字（保留舊紀錄／清掉重算）。
	 */
	const ask = session.changeAsk({ confirmLabel: m.segment_confirm_delete() });
	/** 問題是哪一列送的（刪隊員、改名字、排順序）：問題和被擋的原因畫在那一列下面；null 是加隊員表單送的。 */
	let askingId = $state<string | null>(null);
	/** 正在打號碼的那個人（圓圈換成輸入框）。 */
	let numbering = $state<string | null>(null);
	/** 號碼欄打的不是 1–人數的整數：寫在那一列下面的範圍（號碼欄收起來、再打字就收掉）。 */
	let numberError = $state('');
	/** 號碼又打錯幾次：同一句又出現時再捲過去。 */
	let numberTries = $state(0);
	/** 正在拖的那個人。 */
	let dragging = $state<string | null>(null);
	/** 名單只佔一個 Tab 站點（U27）：最後有焦點的那一列在 Tab 順序裡，別列的格子 tabindex=-1。 */
	let tabRow = $state<string | null>(null);
	/** Tab 停得到的那一列的人：那個人不見了（刪掉、別人刪的）就是第一列，名單一直有一列 Tab 得到。 */
	const tabId = $derived(flow.members.some((m) => m.id === tabRow) ? tabRow : (flow.members[0]?.id ?? null));
	/** 上次加隊員是不是因為沒選性別、全局角色被擋（那個選單標紅；原因收掉就不標）。 */
	let unpicked = $state({ gender: false, role: false });
	const uid = $props.id();
	const markers = $derived(memberMarkers(flow));
	const dupes = $derived(duplicateNames(flow.members));
	const same = $derived(sameNameAs(flow.members));
	/** 一串名字接成一句（「、」或「, 」照語言）。 */
	/** 加隊員表單（不是哪一列）送的被擋下的原因。 */
	const addError = $derived(ask.error && !flow.members.some((m) => m.id === askingId) ? ask.error : '');
	/** 滿了：加隊員表單停用，寫為什麼（開檔進來超過的也算滿）。 */
	const full = $derived(flow.members.length >= MAX_MEMBERS);
	/** 名單每一列的性別選單很窄：英文用短的字（F、M），中文照舊。全局角色跟別的地方同一個叫法（Top person，U127）。 */
	const SHORT: Record<string, () => string> = {
		F: m.members_panel_gender_short_f,
		M: m.members_panel_gender_short_m,
		base: m.members_panel_role_short_base,
		top: m.members_panel_role_short_top
	};

	function add(e: SubmitEvent) {
		e.preventDefault();
		// 性別、全局角色加完不清掉：下一批常常一樣。有幾行沒加進去：輸入框留下那幾行，原因一次列出。
		askingId = null;
		const r = ask.send({ name: 'addMemberLines', args: [names, { gender: gender || null, globalRole: globalRole || null }] }, {
			done: (r) => {
				names = r.rejected.join('\n');
				ask.error = r.errors.map((e) => reasonText(said(e))).join('\n');
			}
		});
		const whys = r.kind === 'ok' ? r.errors : r.kind === 'blocked' && r.why ? [r.why] : [];
		unpicked = {
			gender: whys.some((w) => mentions(w, 'members_pick_gender')),
			role: whys.some((w) => mentions(w, 'members_pick_global_role'))
		};
	}

	/** 原因（一層包一層）裡有沒有這個代號。 */
	function mentions(why: Why, code: string): boolean {
		return why.code === code || Object.values(why).some((v) => typeof v === 'object' && mentions(v, code));
	}

	/** 改性別、全局角色。 */
	function edit(id: string, changes: MemberChanges) {
		askingId = id;
		ask.send({ name: 'updateMember', args: [id, changes] });
	}

	/**
	 * 改名字：被擋下時名字框還原成原本的名字，原因寫在那一列下面；再打字就收掉。
	 * 要問（保留／清掉）時名字框留著新名字，跟問句對得上；按取消才還原（N33）。
	 */
	function nameField(id: string) {
		return commitField(ask, null, {
			send: (text) => {
				askingId = id;
				return { name: 'updateMember', args: [id, { name: text }] };
			},
			actual: () => memberName(flow, id)
		});
	}

	/** 移到名單上第 to 個。按的那顆變灰（移到頭、尾）時，焦點換到同一列的另一顆，不掉到 body。 */
	async function move(id: string, to: number, button?: HTMLButtonElement) {
		askingId = id;
		ask.send({ name: 'moveMember', args: [id, to] });
		await tick();
		if (!button) return;
		const target = button.disabled ? button.parentElement?.querySelector<HTMLButtonElement>('.move:not(:disabled)') : button;
		target?.focus();
	}

	/** 打的號碼：移到第幾個。不是 1–人數的整數就不動，號碼欄留著、標紅、寫範圍。打完焦點回到他的圓圈。 */
	async function renumber(id: string, text: string) {
		const read = readNumber(text, { step: 1, min: 1, max: flow.members.length });
		if (read.kind !== 'ok') {
			numberError = m.members_panel_number_range({ max: flow.members.length });
			numberTries++;
			return;
		}
		closeNumber();
		const to = read.value - 1;
		if (to !== flow.members.findIndex((m) => m.id === id)) await move(id, to);
		await focusCircle(id);
	}

	/** 號碼欄收起來，紅字一起收掉。 */
	function closeNumber() {
		numbering = null;
		numberError = '';
	}

	/** 號碼欄收起來：焦點回到他的圓圈，不掉到整個頁面。這段時間又點開別人的號碼：不搶焦點。 */
	async function focusCircle(id: string) {
		await tick();
		if (numbering === null) document.querySelector<HTMLElement>(`.members .no[data-id="${id}"]`)?.focus();
	}

	/** attachment：出現就把焦點放進來，選起整串（直接打新的號碼）。 */
	function focusSelect(el: HTMLInputElement) {
		el.focus();
		el.select();
	}

	/**
	 * 名單裡的 ↑↓（焦點在圓圈、按鈕上）：換到上一列、下一列的同一格（那格是灰的就換到圓圈）。
	 * 名字欄、下拉選單、號碼欄的 ↑↓ 照它自己的。攔下來，頁面不拿去移場上選到的人（#415）。
	 */
	function rowKey(e: KeyboardEvent, i: number) {
		if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
		const el = e.target as HTMLElement;
		if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || !el.dataset.col) return;
		e.preventDefault();
		const row = (e.currentTarget as HTMLElement).parentElement?.children[i + (e.key === 'ArrowDown' ? 1 : -1)];
		if (!row) return;
		const same = row.querySelector<HTMLElement>(`[data-col="${el.dataset.col}"]`);
		(same && !(same as HTMLButtonElement).disabled ? same : row.querySelector<HTMLElement>('[data-col="no"]'))?.focus();
	}

	function drop(e: DragEvent, to: number) {
		e.preventDefault();
		if (dragging) move(dragging, to);
		dragging = null;
	}

	/** 刪隊員。刪掉了焦點給補上來的那一列（刪的是最後一個就給上一列）的刪除鈕；取消就回到他的刪除鈕：不掉回 body。 */
	function remove(id: string) {
		askingId = id;
		const at = flow.members.findIndex((m) => m.id === id);
		const focusRemove = async (i: number) => {
			await tick();
			const buttons = document.querySelectorAll<HTMLElement>('.members .remove');
			buttons[Math.min(i, buttons.length - 1)]?.focus();
		};
		ask.send({ name: 'deleteMember', args: [id] }, {
			done: () => focusRemove(at),
			cancel: () => focusRemove(at)
		});
	}
</script>

<section class="members">
	<header>
		<h3>{m.members_panel_title({ n: flow.members.length, max: MAX_MEMBERS })}</h3>
		<span class="hint">{m.members_panel_hint()}</span>
	</header>

	{#if dupes.length}
		<p class="hint-warn" role="note">
			{m.members_panel_duplicates({ names: joinText(dupes.map((name) => m.members_quoted({ name }))) })}
		</p>
	{/if}

	{#if flow.members.length}
		<ol>
			{#each flow.members as member, i (member.id)}
				{@const tabs = member.id === tabId ? 0 : -1}
				<!-- svelte-ignore a11y_no_noninteractive_element_interactions (↑↓ 從列裡的圓圈、按鈕冒上來；列本身不用停) -->
				<li
					class:dragging={dragging === member.id}
					ondragover={(e) => dragging && e.preventDefault()}
					ondrop={(e) => drop(e, i)}
					onfocusin={() => (tabRow = member.id)}
					onkeydown={(e) => rowKey(e, i)}
				>
					<!-- 拖曳是滑鼠、手指的捷徑；鍵盤用「往上」「往下」，或按圓圈打號碼。 -->
					{#if numbering === member.id}
						<input
							class="no-input"
							aria-label={m.members_panel_number({ n: i + 1 })}
							inputmode="numeric"
							value={i + 1}
							{...invalid(numberError, `${uid}-number`)}
							{@attach focusSelect}
							onchange={(e) => renumber(member.id, e.currentTarget.value)}
							oninput={() => (numberError = '')}
							onblur={closeNumber}
							onkeydown={(e) => {
								if (e.key !== 'Escape') return;
								closeNumber();
								void focusCircle(member.id);
							}}
						/>
					{:else}
						<span
							class="no {member.globalRole}"
							class:long={isLongMarker(markers[member.id])}
							role="button"
							tabindex={tabs}
							aria-label={m.members_panel_renumber({ n: i + 1 })}
							data-id={member.id}
							data-col="no"
							draggable="true"
							title={m.members_panel_drag()}
							onclick={() => (numbering = member.id)}
							onkeydown={(e) => {
								if (e.key !== 'Enter' && e.key !== ' ') return;
								e.preventDefault();
								numbering = member.id;
							}}
							ondragstart={(e) => {
								dragging = member.id;
								e.dataTransfer?.setData('text/plain', member.name);
							}}
							ondragend={() => (dragging = null)}>{markers[member.id]}</span
						>
					{/if}
					<span class="name-cell">
						<input
							aria-label={m.members_panel_name({ n: i + 1 })}
							tabindex={tabs}
							class:dupe={same[member.id]}
							value={member.name}
							bind:this={nameInputs[i]}
							{@attach nameField(member.id)}
							{@attach truncate}
						/>
						<CharCount field="memberName" input={nameInputs[i]} value={member.name} quiet clip={false} />
					</span>
					<select
						aria-label={m.members_panel_gender_of({ n: i + 1 })}
						tabindex={tabs}
						value={member.gender}
						onchange={(e) => edit(member.id, { gender: e.currentTarget.value as Gender })}
					>
						{#each GENDERS as g (g.key)}<option value={g.key}>{SHORT[g.key]()}</option>{/each}
					</select>
					<select
						aria-label={m.members_panel_role_of({ n: i + 1 })}
						tabindex={tabs}
						value={member.globalRole}
						onchange={(e) => edit(member.id, { globalRole: e.currentTarget.value as GlobalRole })}
					>
						{#each GLOBAL_ROLES as r (r.key)}<option value={r.key}>{SHORT[r.key]()}</option>{/each}
					</select>
					<button
						type="button"
						class="ghost icon move"
						aria-label={m.members_panel_up({ n: i + 1 })}
						tabindex={tabs}
						data-col="up"
						disabled={i === 0}
						onclick={(e) => move(member.id, i - 1, e.currentTarget)}>↑</button
					>
					<button
						type="button"
						class="ghost icon move"
						aria-label={m.members_panel_down({ n: i + 1 })}
						tabindex={tabs}
						data-col="down"
						disabled={i === flow.members.length - 1}
						onclick={(e) => move(member.id, i + 1, e.currentTarget)}>↓</button
					>
					<button
						type="button"
						class="ghost icon remove"
						aria-label={m.members_panel_delete({ n: i + 1 })}
						tabindex={tabs}
						data-col="remove"
						onclick={() => remove(member.id)}
						onkeydown={(e) => {
							// 問句開著、焦點還在刪除鈕上：Esc 也是取消
							if (e.key === 'Escape' && ask.question && askingId === member.id) ask.answer('cancel');
						}}><Icon name="trash" size={14} /></button
					>
					{#if same[member.id]}
						<p class="dupe-note">{m.members_panel_same_name({ list: joinText(same[member.id].map(String)) })}</p>
					{/if}
					{#if numbering === member.id && numberError}
						<p class="error asking" id="{uid}-number" {@attach revealAlert(numberTries)}>{numberError}</p>
					{/if}
					<!-- 名單很長時問句可能在看得到的範圍外，按了像沒反應：出現時捲過去。 -->
					{#if ask.question && askingId === member.id}
						<div class="asking" {@attach reveal(ask.failures)}><ConfirmList {ask} /></div>
					{:else if ask.error && askingId === member.id}
						<p class="error asking" {@attach revealAlert(ask.failures)}>{ask.error}</p>
					{/if}
				</li>
			{/each}
		</ol>
	{/if}

	<!-- novalidate：必填和人數上限由流程核心判斷 -->
	<!-- 改了加隊員的欄位就告訴 Ask，收掉上次被擋的原因；字還沒送出，⌘Z 交給瀏覽器（data-native-undo） -->
	<!-- 名字框有字還沒加：標 data-unsent，換流程、關分頁前先問（#407） -->
	<form class="add" data-native-undo data-unsent={names.trim() !== '' || undefined} novalidate onsubmit={add} oninput={() => ask.edited()} onchange={() => ask.edited()}>
		<b class="add-title">{m.members_panel_add()}</b>
		{#if full}<p class="full">{m.members_panel_full({ n: flow.members.length, max: MAX_MEMBERS })}</p>{/if}
		<label class="names">
			{m.members_panel_names()}
			<textarea
				rows="3"
				bind:value={names}
				placeholder={full ? m.members_panel_names_full_placeholder({ max: MAX_MEMBERS }) : m.members_panel_names_placeholder()}
				disabled={full}
			></textarea>
		</label>
		<div class="pair">
			<label>
				{m.members_panel_gender()}
				<select bind:value={gender} disabled={full} aria-describedby="{uid}-pair" {...invalid(addError && unpicked.gender, `${uid}-add`)}>
					<option value="">{m.members_panel_choose()}</option>
					{#each GENDERS as g (g.key)}<option value={g.key}>{whyText(g.label)}</option>{/each}
				</select>
			</label>
			<label>
				{m.members_panel_role()}
				<select bind:value={globalRole} disabled={full} aria-describedby="{uid}-pair" {...invalid(addError && unpicked.role, `${uid}-add`)}>
					<option value="">{m.members_panel_choose()}</option>
					{#each GLOBAL_ROLES as r (r.key)}<option value={r.key}>{whyText(r.label)}</option>{/each}
				</select>
			</label>
		</div>
		<p class="pair-hint" id="{uid}-pair">{m.members_panel_pair_hint()}</p>
		<button type="submit" class="primary" disabled={full}>{m.members_panel_add()}</button>
	</form>

	<!-- 那一列送的被擋下：原因畫在那一列下面（上面），這裡不畫。 -->
	{#if addError}
		<p class="error" id="{uid}-add" {@attach revealAlert(ask.failures)}>
			{#each ask.error.split('\n') as line, i (i)}<span>{line}</span>{/each}
		</p>
	{/if}
</section>

<style>
	.members {
		display: grid;
		gap: 12px;
		font-size: 13px;
	}
	header {
		display: grid;
		gap: 2px;
	}
	h3 {
		margin: 0;
		font-size: 14px;
		font-weight: 700;
	}
	.hint {
		font-size: 12px;
		color: var(--muted, #66718a);
	}
	/* 欄寬寫在整個名單上，每一列照用（subgrid）：開頭字的膠囊（「王小」「隊01」）把第一欄撐寬時，每一列一起寬，名字欄還是對齊（B28）。
	   li 先寫一份自己的欄寬，給還不認得 subgrid 的瀏覽器。 */
	ol {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: minmax(22px, auto) minmax(0, 1fr) 54px 64px 22px 22px 26px;
		gap: 4px;
	}
	li {
		grid-column: 1 / -1;
		display: grid;
		grid-template-columns: 22px minmax(0, 1fr) 54px 64px 22px 22px 26px;
		grid-template-columns: subgrid;
		gap: 4px;
		align-items: center;
	}
	/* 英文全局角色寫整個「Top person」（U127）：那一欄照選單最長的字寬，不切字 */
	:global(html:lang(en)) ol {
		grid-template-columns: minmax(22px, auto) minmax(0, 1fr) 54px auto 22px 22px 26px;
	}
	/* 手指：↑ ↓ 刪除是 40px 的按鈕，一行放不下：名字自己一行，性別、全局角色和按鈕排第二行。 */
	@media (pointer: coarse) {
		ol {
			grid-template-columns: minmax(22px, auto) minmax(0, 1fr) minmax(0, 1fr) 40px 40px 40px;
		}
		li {
			grid-template-columns: 22px minmax(0, 1fr) minmax(0, 1fr) 40px 40px 40px;
			grid-template-columns: subgrid;
		}
		li > .name-cell {
			grid-column: 2 / -1;
		}
		li > select:first-of-type {
			grid-column: 2;
		}
		:global(html:lang(en)) ol {
			grid-template-columns: minmax(22px, auto) minmax(0, 2fr) minmax(auto, 3fr) 40px 40px 40px;
		}
	}
	li.dragging {
		opacity: 0.5;
	}
	.asking {
		grid-column: 1 / -1;
	}
	.no {
		width: 22px;
		height: 22px;
		border-radius: 50%;
		display: grid;
		place-items: center;
		font-size: 11px;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		line-height: 1;
		border: 1.5px solid #16213a;
		background: #fff;
		cursor: grab;
	}
	/* 兩位數也放得下（U44）：比圓圈寬，多出來的蓋到名字欄上，不把整欄撐寬（打號碼時名單不跳）。 */
	.no-input {
		position: relative;
		z-index: 1;
		width: 40px;
		margin-right: -18px;
		height: 22px;
		padding: 0;
		border-radius: 6px;
		text-align: center;
		font-size: 11px;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}
	/* 多字的標記：橫的膠囊，字不用縮小。 */
	.no.long {
		width: auto;
		padding: 0 5px;
		border-radius: 999px;
		font-size: 10px;
	}
	/* 深色的字：白字在橘底上對比只有 3.4:1（跟泳道的號碼圓圈一樣） */
	.no.top {
		background: var(--top, #e0664f);
		color: #16213a;
	}
	li input,
	li select {
		width: 100%;
	}
	/* 字數只在改名時出現，疊在名字欄右邊。 */
	.name-cell {
		position: relative;
		display: grid;
	}
	.name-cell input:focus {
		padding-right: 44px;
	}
	.name-cell :global(.char-count) {
		position: absolute;
		right: 6px;
		top: 50%;
		transform: translateY(-50%);
		pointer-events: none;
	}
	/* 同名的列：名字欄框黃，下面寫跟第幾位同名（U66）。 */
	.name-cell input.dupe {
		border-color: #d9a400;
		background: var(--warn-bg, #fff3d1);
	}
	.dupe-note {
		grid-column: 2 / -1;
		margin: 0;
		font-size: 12px;
		color: var(--warn-text, #7a5200);
	}
	.remove,
	.move {
		color: var(--muted, #66718a);
	}
	.remove:hover {
		color: var(--danger, #c8372d);
	}
	.add {
		display: grid;
		gap: 10px;
		padding: 14px;
		border-radius: 12px;
		background: var(--surface-2, #f6f8fb);
		border: 1px solid var(--line-soft, #e8ecf3);
	}
	.add-title {
		font-size: 13px;
	}
	.full {
		margin: 0;
		font-size: 12px;
		color: var(--muted, #66718a);
	}
	.add label {
		display: grid;
		gap: 4px;
		font-size: 12px;
		font-weight: 600;
		color: var(--muted, #66718a);
	}
	.add textarea,
	.add select {
		width: 100%;
		font-weight: 400;
	}
	/* 滿了：看起來就是不能打（U67）。 */
	.add textarea:disabled,
	.add select:disabled {
		background-color: var(--line-soft, #e8ecf3);
		color: var(--muted, #5c677f);
		cursor: not-allowed;
	}
	.pair-hint {
		margin: -4px 0 0;
		font-size: 12px;
		color: var(--muted, #66718a);
	}
	.pair {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 10px;
	}
	.add button {
		width: 100%;
		padding: 7px 12px;
	}
	.error {
		display: grid;
		gap: 2px;
		margin: 0;
		padding: 8px 10px;
		border-radius: 8px;
		background: var(--danger-soft, #fdecea);
		color: var(--danger, #c8372d);
	}
</style>
