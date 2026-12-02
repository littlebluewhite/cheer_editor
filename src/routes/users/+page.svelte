<script lang="ts">
	// 管理使用者（#245，#190 的 A）：只有管理員看得到，一頁一張表。字照 #190 的結論留言。
	// 寄重設密碼信、重寄邀請、恢復：按了直接做，表上面綠色一行說做了什麼。加使用者、改 email、停用：跳對話框。
	// 被停用又有流程的寫「已停用・他有 N 支流程」，多［移交 N 支流程］（#252）：
	// 對話框輸入接手的人的 email，全部交給同一個人；管理員只看到支數，看不到流程名字。
	// 已停用的人（不是自己）多［刪除］（#369）：跳確認框寫清楚會刪掉什麼，刪了不能恢復。
	// 他自己要求刪除帳號的（#370）寫「要求刪除・日期」，不給移交；按［恢復］就取消要求。
	// #439：做完事的綠字浮在視窗下面（U31）；寄重設密碼信按過那一列停用 30 秒（U159，伺服器的次數限制照舊）；
	// 名單可以搜尋、篩選，新加的人標「新加的」（U155）；移交可以從名單挑人（U154）；刪除有流程的人先提醒移交（U158）；
	// 改 email 填一樣的什麼都不做、還沒設密碼的人改了寄新的邀請（B16、U32，伺服器回的 EmailChanged 說是哪一種）。
	import { onMount, tick } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import AccountCard from '#lib/components/AccountCard.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Modal from '#lib/components/Modal.svelte';
	import {
		cloudFailText,
		httpServer,
		type AdminProblem,
		type AdminResult,
		type EmailChanged,
		type ServerAdapter,
		type UserRow,
		type UserStatus
	} from '#lib/server-api.js';
	import { reveal, revealAlert } from '#lib/components/reveal.js';
	import { invalid } from '#lib/components/field-error.js';
	import { MAX_NAME_CHARS, nameLength } from '#lib/account-name.js';
	import { localDate } from '#lib/local-date.js';
	import { m } from '#lib/paraglide/messages.js';

	interface Props {
		/** 連伺服器；測試放假的（#lib/test-fakes.js 的 fakeServer）。 */
		server?: ServerAdapter;
	}
	let { server = httpServer() }: Props = $props();

	/** 寄重設密碼信按過後，那一列的按鈕停用多久（U159）。 */
	const RESET_COOLDOWN_MS = 30_000;

	/** 名單：還在問是 undefined，不是管理員是 null。 */
	let users = $state.raw<UserRow[] | null | undefined>(undefined);
	/** 視窗下面浮著的綠字（做好了）、表上面紅色那一行（沒做成）。 */
	let done = $state('');
	let failed = $state('');
	let busy = $state(false);

	type Dialog =
		| { kind: 'add' }
		| { kind: 'email'; user: UserRow }
		| { kind: 'disable'; user: UserRow }
		| { kind: 'handOver'; user: UserRow; flows: number }
		| { kind: 'delete'; user: UserRow; flows: number };
	let dialog = $state.raw<Dialog | null>(null);
	let dialogError = $state('');
	let email = $state('');
	let name = $state('');
	/** 加使用者的名字太長（B23，跟伺服器同一個上限）。 */
	const nameTooLong = $derived(nameLength(name) > MAX_NAME_CHARS);
	const uid = $props.id();

	/** 搜尋（名字、email，不分大小寫）、只看哪種狀態（U155）。 */
	let query = $state('');
	let only = $state<'all' | 'active' | 'waiting' | 'disabled'>('all');
	const shown = $derived.by(() => {
		const q = query.trim().toLowerCase();
		return (users ?? []).filter(
			(u) =>
				(!q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)) &&
				(only === 'all' || group(u.status) === only)
		);
	});
	/** 這次加的人（標「新加的」，U155）、剛寄過重設密碼信的人（U159）。 */
	const added = new SvelteSet<number>();
	const resetSent = new SvelteSet<number>();

	onMount(load);

	function group(s: UserStatus): 'active' | 'waiting' | 'disabled' {
		return s.kind === 'active' ? 'active' : s.kind === 'disabled' ? 'disabled' : 'waiting';
	}

	const sameEmail = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

	async function load() {
		try {
			users = await server.listUsers();
		} catch (e) {
			failed = cloudFailText(e, m.server_unreachable());
		}
	}

	function statusText(s: UserStatus): string {
		switch (s.kind) {
			case 'active':
				return m.users_status_active();
			case 'invited':
				return (s.hoursLeft === 1 ? m.users_status_invited_one : m.users_status_invited)({ hours: s.hoursLeft });
			case 'inviteExpired':
				return m.users_status_invite_expired();
			case 'disabled':
				if (s.deleteRequested) return m.users_status_delete_requested({ date: localDate(new Date(s.deleteRequested)) });
				if (!s.flows) return m.users_status_disabled();
				return (s.flows === 1 ? m.users_status_disabled_flows_one : m.users_status_disabled_flows)({ n: s.flows });
		}
	}

	/** 叫伺服器做一件事，做好了重新拿名單；回做不成的原因（做好了是 null）。 */
	async function run(call: () => Promise<AdminResult>, problems: { emailTaken?: string } = {}): Promise<string | null> {
		busy = true;
		try {
			const result = await call();
			if (result === 'ok') {
				await load();
				return null;
			}
			return problemText(result, problems);
		} catch (e) {
			return cloudFailText(e, m.server_unreachable());
		} finally {
			busy = false;
		}
	}

	function problemText(p: AdminProblem, problems: { emailTaken?: string } = {}): string {
		switch (p.kind) {
			case 'mailQuota':
				return m.users_mail_quota();
			case 'emailTaken':
				return problems.emailTaken ?? m.users_email_has_account();
			case 'noAccount':
				return m.users_email_no_account();
			case 'sameUser':
				return m.users_same_user();
			case 'disabled':
				return m.users_hand_over_disabled({ name: p.name });
			case 'notAllowed':
				return m.users_not_allowed();
		}
	}

	/** 寄信、重寄、恢復：按了直接做。回做好了沒。 */
	async function now(call: () => Promise<AdminResult>, message: string): Promise<boolean> {
		done = failed = '';
		const problem = await run(call);
		if (problem) failed = problem;
		else done = message;
		return !problem;
	}

	/** 寄重設密碼信：寄好了那一列的按鈕停用一下（U159）。 */
	async function sendReset(u: UserRow) {
		if (!(await now(() => server.sendReset(u.id), m.users_reset_sent({ email: u.email })))) return;
		resetSent.add(u.id);
		setTimeout(() => resetSent.delete(u.id), RESET_COOLDOWN_MS);
	}

	/** 刪除的確認框按「移交」：換成移交的對話框，焦點放在接手的人。 */
	async function handOverFirst(user: UserRow, flows: number) {
		open({ kind: 'handOver', user, flows });
		await tick();
		document.querySelector<HTMLElement>('.admin-dialog [data-autofocus]')?.focus();
	}

	function open(d: Dialog) {
		dialog = d;
		dialogError = '';
		email = '';
		name = '';
	}

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (!dialog) return;
		const d = dialog;
		let problem: string | null;
		let message: string;
		if (d.kind === 'add') {
			const [to, who] = [email.trim(), name.trim()];
			problem = await run(() => server.addUser(to, who));
			message = m.users_invite_sent({ email: to });
			const fresh = users?.find((u) => sameEmail(u.email, to));
			if (!problem && fresh) {
				added.add(fresh.id);
				query = '';
				only = 'all';
			}
		} else if (d.kind === 'email') {
			const to = email.trim();
			let changed: EmailChanged = { same: false, inviteSent: false };
			problem = await run(
				async () => {
					const r = await server.changeEmail(d.user.id, to);
					if ('kind' in r) return r;
					changed = r;
					return 'ok';
				},
				{ emailTaken: m.users_email_taken() }
			);
			message = changed.same
				? m.users_email_same({ name: d.user.name, email: d.user.email })
				: (changed.inviteSent ? m.users_email_changed_invite : m.users_email_changed)({ name: d.user.name, email: to });
		} else if (d.kind === 'handOver') {
			const to = email.trim();
			problem = await run(async () => {
				const r = await server.adminHandOver(d.user.id, to);
				return 'flows' in r ? 'ok' : r;
			});
			// 綠字寫接手的人帳號上的 email（不照抄打的大小寫，U154）
			const account = users?.find((u) => sameEmail(u.email, to))?.email ?? to;
			message = (d.flows === 1 ? m.users_handed_over_one : m.users_handed_over)({ name: d.user.name, n: d.flows, email: account });
		} else if (d.kind === 'delete') {
			problem = await run(() => server.deleteUser(d.user.id));
			message = m.users_deleted_done({ name: d.user.name });
		} else {
			problem = await run(() => server.disableUser(d.user.id));
			message = m.users_disabled_done({ name: d.user.name });
		}
		if (problem) {
			dialogError = problem;
			return;
		}
		dialog = null;
		failed = '';
		done = message;
	}
</script>

<svelte:head><title>{m.page_title({ page: m.users_title() })}</title></svelte:head>

<AccountCard wide>
	{#if users === null}
		<h1>{m.users_title()}</h1>
		<p class="lead">{m.users_admin_only()}</p>
	{:else}
		<header class="head">
			<h1>{m.users_title()}</h1>
			{#if users}<button type="button" class="btn primary" onclick={() => open({ kind: 'add' })}>{m.users_add_button()}</button>{/if}
		</header>
		{#if failed}<p class="error" {@attach revealAlert()}>{failed}</p>{/if}
		{#if users}
			<div class="filters">
				<input type="search" aria-label={m.users_search()} placeholder={m.users_search()} bind:value={query} />
				<span class="only">
					<label for="{uid}-only">{m.users_filter()}</label>
					<select id="{uid}-only" bind:value={only}>
						<option value="all">{m.users_filter_all()}</option>
						<option value="active">{m.users_status_active()}</option>
						<option value="waiting">{m.users_filter_waiting()}</option>
						<option value="disabled">{m.users_status_disabled()}</option>
					</select>
				</span>
			</div>
			<div class="scroll" class:room={done}>
				<table>
					<thead>
						<tr><th>{m.account_name()}</th><th>Email</th><th>{m.users_status()}</th><th><span class="sr-only">{m.users_buttons()}</span></th></tr>
					</thead>
					<tbody>
						{#each shown as u (u.id)}
							<tr class:added={added.has(u.id)} {@attach added.has(u.id) && reveal()}>
								<td class="name"><span>{u.name}</span>{#if added.has(u.id)}<span class="new">{m.users_new_badge()}</span>{/if}</td>
								<td class="email">{u.email}</td>
								<td class:off={u.status.kind !== 'active'}>{statusText(u.status)}</td>
								<td class="actions"
									><div class="row-buttons">
										{#if u.status.kind === 'active'}
											<button type="button" disabled={busy || resetSent.has(u.id)} onclick={() => sendReset(u)}
												>{resetSent.has(u.id) ? m.users_reset_sent_button() : m.users_send_reset()}</button
											>
										{:else if u.status.kind === 'disabled'}
											{@const flows = u.status.flows}
											<button type="button" disabled={busy} onclick={() => now(() => server.enableUser(u.id), m.users_enabled({ name: u.name }))}
												>{m.users_enable()}</button
											>
											{#if flows && !u.status.deleteRequested}
												<button type="button" onclick={() => open({ kind: 'handOver', user: u, flows })}
													>{(flows === 1 ? m.users_hand_over_button_one : m.users_hand_over_button)({ n: flows })}</button
												>
											{/if}
										{:else}
											<button
												type="button"
												disabled={busy}
												onclick={() => now(() => server.resendInvite(u.id), m.users_invite_resent({ email: u.email }))}>{m.users_resend_invite()}</button
											>
										{/if}
										<button type="button" onclick={() => open({ kind: 'email', user: u })}>{m.users_change_email()}</button>
										{#if u.status.kind === 'disabled' && !u.me}
											{@const flows = u.status.flows}
											<button type="button" class="danger" onclick={() => open({ kind: 'delete', user: u, flows })}>{m.users_delete()}</button>
										{:else if !u.me}
											<button type="button" class="danger" onclick={() => open({ kind: 'disable', user: u })}>{m.users_disable()}</button>
										{/if}
									</div></td
								>
							</tr>
						{/each}
					</tbody>
				</table>
				{#if !shown.length}<p class="none">{m.users_none_match()}</p>{/if}
			</div>
		{/if}
	{/if}
	{#if done}
		<div class="toast">
			<p role="status">{done}</p>
			<button type="button" class="ghost icon" aria-label={m.session_close_notice()} onclick={() => (done = '')}><Icon name="close" size={14} /></button>
		</div>
	{/if}
</AccountCard>

{#if dialog}
	{@const d = dialog}
	{@const title =
		d.kind === 'add'
			? m.users_add()
			: d.kind === 'email'
				? m.users_change_email_title({ name: d.user.name })
				: d.kind === 'handOver'
					? m.users_hand_over_title({ name: d.user.name })
					: d.kind === 'delete'
						? m.users_delete_title({ name: d.user.name })
						: m.users_disable_title({ name: d.user.name })}
	<Modal label={title} class="dialog admin-dialog" onclose={() => (dialog = null)}>
		{#snippet children(close)}
			<header class="dialog-head">
				<h2>{title}</h2>
				<button type="button" class="ghost icon close" aria-label={m.account_close()} onclick={close}><Icon name="close" /></button>
			</header>
			<form onsubmit={submit}>
				{#if d.kind === 'add'}
					<label class="field"><span>Email</span><input type="email" required data-autofocus bind:value={email} /></label>
					<label class="field"
						><span>{m.account_name()}</span><input required bind:value={name} {...invalid(nameTooLong, `${uid}-name-error`)} /></label
					>
					{#if nameTooLong}<p class="error" id="{uid}-name-error" {@attach revealAlert()}>{m.account_name_too_long({ max: MAX_NAME_CHARS })}</p>{/if}
					<p class="hint">{m.users_add_hint()}</p>
				{:else if d.kind === 'email'}
					<p>{m.users_current_email({ email: d.user.email })}</p>
					<label class="field"><span>{m.users_new_email()}</span><input type="email" required data-autofocus bind:value={email} /></label>
					<p class="hint">{group(d.user.status) === 'waiting' ? m.users_change_email_invite_hint() : m.users_change_email_hint()}</p>
				{:else if d.kind === 'handOver'}
					<label class="field"
						><span>{(d.flows === 1 ? m.users_hand_over_to_one : m.users_hand_over_to)({ name: d.user.name, n: d.flows })}</span><input
							type="email"
							required
							placeholder={m.users_hand_over_placeholder()}
							list="{uid}-people"
							data-autofocus
							bind:value={email}
						/></label
					>
					<!-- 從名單挑接手的人（U154）：不含他自己和被停用的人 -->
					<datalist id="{uid}-people">
						{#each (users ?? []).filter((u) => u.id !== d.user.id && u.status.kind !== 'disabled') as u (u.id)}
							<option value={u.email}>{u.name}</option>
						{/each}
					</datalist>
					<p class="hint">{m.users_hand_over_hint({ name: d.user.name })}</p>
				{:else if d.kind === 'delete'}
					<ul>
						<li>{m.users_delete_gone()}</li>
						{#if d.flows}<li>{(d.flows === 1 ? m.users_delete_flows_one : m.users_delete_flows)({ n: d.flows })}</li>{/if}
						<li>{m.users_delete_keeps()}</li>
						<li>{m.users_delete_mail()}</li>
					</ul>
					{#if d.flows && d.user.status.kind === 'disabled' && !d.user.status.deleteRequested}
						<p class="hint hand-over-first">
							{m.users_delete_hand_over_first()}
							<button type="button" onclick={() => handOverFirst(d.user, d.flows)}
								>{(d.flows === 1 ? m.users_hand_over_button_one : m.users_hand_over_button)({ n: d.flows })}</button
							>
						</p>
					{/if}
				{:else}
					<ul>
						<li>{m.users_disable_signs_out()}</li>
						<li>{m.users_disable_keeps()}</li>
						<li>{m.users_disable_undo()}</li>
					</ul>
				{/if}
				{#if dialogError}<p class="error" {@attach revealAlert()}>{dialogError}</p>{/if}
				<div class="buttons">
					<button type="button" data-autofocus={d.kind === 'disable' || d.kind === 'delete' || undefined} onclick={close}>{m.account_cancel()}</button>
					<button type="submit" class={d.kind === 'disable' || d.kind === 'delete' ? 'danger' : 'primary'} disabled={busy || (d.kind === 'add' && nameTooLong)}>
						{d.kind === 'add'
							? m.users_send_invite()
							: d.kind === 'email'
								? m.users_change_email()
								: d.kind === 'handOver'
									? (d.flows === 1 ? m.users_hand_over_button_one : m.users_hand_over_button)({ n: d.flows })
									: d.kind === 'delete'
										? m.users_delete_submit()
										: m.users_disable()}
					</button>
				</div>
			</form>
		{/snippet}
	</Modal>
{/if}

<style>
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		margin-bottom: 12px;
	}
	.error {
		margin-bottom: 12px;
	}
	.filters {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		margin-bottom: 8px;
		font-size: 13px;
	}
	.filters input {
		flex: 1 1 14em;
		min-width: 0;
	}
	.only {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.scroll {
		overflow-x: auto;
	}
	/* 綠字浮在下面時，表的最後幾列捲得到它上面 */
	.scroll.room {
		padding-bottom: 64px;
	}
	.none {
		padding: 12px 8px;
		color: var(--muted);
	}
	.new {
		margin-left: 6px;
		padding: 1px 6px;
		border-radius: 999px;
		background: var(--mat-deep);
		color: #fff;
		font-size: 11px;
		font-weight: 600;
		white-space: nowrap;
	}
	tr.added {
		background: var(--mat-soft);
	}
	/* 做完事的綠字（U31）：浮在視窗下面中間，捲到哪都看得到，出現、收掉都不推動版面 */
	.toast {
		position: fixed;
		bottom: max(16px, env(safe-area-inset-bottom));
		left: 50%;
		transform: translateX(-50%);
		z-index: 20;
		display: flex;
		align-items: center;
		gap: 8px;
		max-width: min(560px, calc(100% - 32px));
		padding: 6px 6px 6px 14px;
		border-radius: 10px;
		background: var(--ink);
		color: #fff;
		font-size: 14px;
		box-shadow: var(--shadow-pop);
	}
	.toast button {
		flex-shrink: 0;
		color: #b8c3da;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 14px;
	}
	th,
	td {
		text-align: left;
		padding: 8px;
		border-bottom: 1px solid var(--line-soft);
		vertical-align: middle;
	}
	th {
		font-size: 12px;
		color: var(--muted);
		font-weight: 600;
	}
	.email {
		overflow-wrap: anywhere;
	}
	.off {
		color: var(--muted);
	}
	/* 按鈕包一層再排：td 自己 display: flex 會跟同一列別格的底線對不齊（U156） */
	.row-buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		justify-content: flex-end;
	}
	/* 手機：一列一張卡片，名字、email 不被擠成一字一行（U156） */
	@media (max-width: 640px) {
		thead {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}
		table,
		tbody,
		tr,
		td {
			display: block;
		}
		tr {
			padding: 10px 0;
			border-bottom: 1px solid var(--line-soft);
		}
		td {
			padding: 2px 0;
			border-bottom: 0;
		}
		.name {
			font-weight: 600;
		}
		.row-buttons {
			justify-content: flex-start;
			padding-top: 6px;
		}
	}
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	:global(.admin-dialog) {
		width: min(420px, 100%);
	}
	form {
		display: grid;
		gap: 10px;
	}
	.field {
		display: grid;
		gap: 4px;
		font-size: 13px;
		font-weight: 600;
	}
	.field input {
		font-weight: 400;
		font-size: 15px;
		padding: 8px 10px;
	}
	.hand-over-first {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	ul {
		margin: 0;
		padding-left: 20px;
		display: grid;
		gap: 4px;
	}
	.buttons {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}
</style>
