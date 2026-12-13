<script lang="ts">
	// 我的帳號（#190）：名字（自己改）、Email 只顯示、改密碼（現在的密碼、新密碼）、「登出這台裝置」。
	// 這台還有沒傳的成功率紀錄時，登出先跳小框（#260）；有網路先傳一次，傳了還傳不上去的小框不叫人先連上網路（#436）。
	// 「登出這台裝置」旁邊「要求刪除帳號」（#370）：要有網路；確認框寫會刪什麼、流程幾支幾支有分享。確認後帳號停用，
	// 這台照登出做。這台還有沒傳的紀錄先傳上去；傳不上去（斷網、流程不在了）就先不送，跳登出那個小框說傳不上去（先不要、丟掉再送）。
	// 送出後留在這頁說送出了、確認信寄到哪、後悔怎麼辦，給「回首頁」（U140）；確認框的移交連到使用說明。
	// Email 只顯示：欄位灰底，說明「要改 email 請找管理員」掛在欄位上（U139）。
	// 名字最多 30 個字（B23，跟伺服器同一個數字）：下面算字數，超過說最多幾個字、「改名字」按不下去。
	// 管理員沒有這顆鈕，改寫一行怎麼辦。
	// 沒登入就到登入頁。
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import { charCount } from '#lib/core';
	import { MAX_NAME_CHARS, nameLength } from '#lib/account-name.js';
	import AccountCard from '#lib/components/AccountCard.svelte';
	import ShowPassword from '#lib/components/ShowPassword.svelte';
	import Modal from '#lib/components/Modal.svelte';
	import PrivacyLinks from '#lib/components/PrivacyLinks.svelte';
	import UnsentLogout from '#lib/components/UnsentLogout.svelte';
	import { host } from '#lib/host.js';
	import { appDevice } from '#lib/app-shell.js';
	import { browserNetwork, type NetworkAdapter } from '#lib/network.js';
	import { clearCopies } from '#lib/offline-copies.js';
	import { discardUnsent, unsentFlows, type OfflineStore, type UnsentRecords } from '#lib/offline-store.js';
	import { sendUnsent } from '#lib/send-unsent.js';
	import {
		cloudFailText,
		httpServer,
		tooManyTriesText,
		type ChangePasswordResult,
		type DeleteSummary,
		type Me,
		type ServerAdapter
	} from '#lib/server-api.js';
	import { invalid } from '#lib/components/field-error.js';
	import { revealAlert } from '#lib/components/reveal.js';
	import { m } from '#lib/paraglide/messages.js';

	interface Props {
		/** 連伺服器；測試放假的（#lib/test-fakes.js 的 fakeServer）。 */
		server?: ServerAdapter;
		/** 換頁；測試記下網址。 */
		go?: (url: string) => void;
		/** 離線存放（#260）：登出前看這台還有沒有沒傳的紀錄；測試放假的。 */
		offline?: OfflineStore;
		/** 瀏覽器說有沒有網路：登出前有網路先傳沒傳的紀錄（#436）；測試放假的。 */
		network?: NetworkAdapter;
	}
	let {
		server = httpServer(),
		go = (url) => location.assign(url),
		offline = host().createOfflineStore(),
		network = browserNetwork()
	}: Props = $props();

	/** 跟伺服器一樣：至少 15 個看得到的字。 */
	const MIN = 15;
	/** App 裡多說一句同一台的 App 和瀏覽器各登各的（#392）。 */
	const inApp = host().shell.inApp;

	/** 登入的是誰：還在問是 undefined。 */
	let me = $state.raw<Me | null | undefined>(undefined);
	let name = $state('');
	/** 改名字的結果：改好了，或做不成（連不上、伺服器出錯分開說，#435）。 */
	let nameResult = $state.raw<'ok' | { failed: unknown } | null>(null);
	let current = $state('');
	let password = $state('');
	let showCurrent = $state(false);
	let showNew = $state(false);
	let passwordResult = $state.raw<ChangePasswordResult | { failed: unknown } | null>(null);
	let busy = $state(false);
	const count = $derived(charCount(password));
	const nameCount = $derived(nameLength(name));
	/** 自己動過名字那一格了。上限（30 字）之前取的長名字伺服器留著不改（server/src/accounts.rs MAX_NAME_CHARS）：
	 *  打開頁面不說太長，改了才說；「改名字」照樣按不下去。 */
	let nameEdited = $state(false);
	const nameOver = $derived(nameEdited && nameCount > MAX_NAME_CHARS);
	/** 改密碼沒改成是哪一格的錯：現在的密碼不對、新密碼太短或外洩過。寫在那一格下面，再打那一格就收掉（B44）。
	 *  連不上、試太多次不是哪一格的錯，寫在按鈕上面。 */
	const passwordAt = $derived(
		passwordResult === 'wrong' ? 'current' : typeof passwordResult === 'object' && passwordResult && 'kind' in passwordResult ? 'new' : null
	);
	const uid = $props.id();

	onMount(() => {
		server.me().then((who) => {
			if (!who) return go(resolve('/login'));
			me = who;
			name = who.name;
		});
	});

	async function changeName(e: SubmitEvent) {
		e.preventDefault();
		busy = true;
		try {
			const changed = await server.changeName(name);
			if (!changed) return go(resolve('/login'));
			me = changed;
			name = changed.name;
			nameResult = 'ok';
		} catch (e) {
			nameResult = { failed: e };
		} finally {
			busy = false;
		}
	}

	async function changePassword(e: SubmitEvent) {
		e.preventDefault();
		busy = true;
		try {
			passwordResult = await server.changePassword(current, password);
			if (passwordResult === 'ok') current = password = '';
		} catch (e) {
			passwordResult = { failed: e };
		} finally {
			busy = false;
		}
	}

	/** 改密碼沒改成的原因。 */
	function problemText(r: Exclude<ChangePasswordResult, 'ok'> | { failed: unknown }): string {
		if (typeof r === 'object' && 'failed' in r) return cloudFailText(r.failed, m.server_unreachable());
		if (r === 'wrong') return m.account_wrong_password();
		if ('retryAfter' in r) return tooManyTriesText(r);
		if (r.kind === 'breached') return m.account_password_breached();
		return (r.missing === 1 ? m.account_password_short_one : m.account_password_short)({ n: r.missing });
	}

	/** 登出前發現這台還有沒傳的紀錄（#260）：小框列每支流程幾筆；沒有是 null。 */
	let unsentAtLogout = $state.raw<UnsentRecords[] | null>(null);
	/** 那個小框是要求刪除帳號跳的（#370）：「丟掉」之後送出要求，不是登出。 */
	let unsentForDelete = $state(false);
	/** 登出前的小框是有網路時跳的：傳過了還傳不上去，不叫人先連上網路（#436）。 */
	let unsentOnline = $state(false);
	/** 按登出：有網路先傳一次（跟首頁一樣，#436）；這台還有沒傳的紀錄就先問（小框），沒有就登出。 */
	async function logout() {
		unsentOnline = network.online();
		if (unsentOnline) await sendUnsent(server, offline, me?.id ?? null);
		const left = await unsentFlows(offline, me?.id ?? null);
		if (left.length) unsentAtLogout = left;
		else await signOut();
	}
	/** 登出這台裝置（discard：先丟掉這台沒傳的紀錄），回首頁。連不上伺服器時還是登入著（可以再按一次）。 */
	async function signOut(discard = false) {
		unsentAtLogout = null;
		try {
			await server.logout();
			if (discard) await discardUnsent(offline, me?.id ?? null);
			// 離線副本跟著帳號：登出就清掉（#261）
			await clearCopies(offline);
			go(resolve('/'));
		} catch {
			// 沒登出成功：什麼都不變
		}
	}

	/** 送出要求刪除帳號了（U140）：確認信寄到的 email；還沒送是空的。 */
	let requested = $state('');
	/** 要求刪除帳號的確認框（#370）：我擁有幾支流程、幾支有分享；沒開是 null。 */
	let deleting = $state.raw<DeleteSummary | null>(null);
	let deleteError = $state('');
	/** 按「要求刪除帳號」：先問伺服器流程幾支（要有網路），再跳確認框。 */
	async function askDelete() {
		deleteError = '';
		try {
			const summary = await server.deleteSummary();
			if (!summary) return go(resolve('/login'));
			deleting = summary;
		} catch (e) {
			deleteError = cloudFailText(e, m.account_delete_offline());
		}
	}
	/** 確認框按「要求刪除帳號」：這台還有沒傳的紀錄先傳上去；都傳了就送出，還有傳不上去的就跳小框。傳的時候按了取消：不送。 */
	async function confirmDelete(e: SubmitEvent) {
		e.preventDefault();
		// 按的是這個確認框：取消後又打開的是另一個，等的時候取消過就不替新的送
		const asked = deleting;
		busy = true;
		try {
			await sendUnsent(server, offline, me?.id ?? null);
		} finally {
			busy = false;
		}
		if (!asked || deleting !== asked) return;
		const left = await unsentFlows(offline, me?.id ?? null);
		// 最後再看一次的時候按了取消：也不送
		if (deleting !== asked) return;
		if (!left.length) return requestDelete();
		unsentForDelete = true;
		unsentAtLogout = left;
	}
	/** 送出要求：帳號停用；這台照登出做（discard：丟掉沒傳的紀錄，離線副本、登入資料清掉），回首頁。 */
	async function requestDelete(discard = false) {
		unsentAtLogout = null;
		unsentForDelete = false;
		busy = true;
		try {
			if ((await server.requestDelete()) === 'mailQuota') {
				deleteError = m.users_mail_quota();
				return;
			}
			if (discard) await discardUnsent(offline, me?.id ?? null);
			await clearCopies(offline);
			requested = me?.email ?? '';
			me = null;
			deleting = null;
		} catch (e) {
			deleteError = cloudFailText(e, m.account_delete_offline());
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>{m.page_title({ page: m.account_title() })}</title></svelte:head>

<AccountCard {me} onlogout={logout}>
	{#if me}
		<div class="account">
			<h1>{m.account_title()}</h1>
			<section aria-label={m.account_name()}>
				<form onsubmit={changeName}>
					<label class="field">
						<span>{m.account_name()}</span>
						<input required bind:value={name} oninput={() => ((nameResult = null), (nameEdited = true))} {...invalid(nameOver, `${uid}-name-error`)} />
					</label>
					<p class="hint">{m.account_name_hint()}</p>
					<p class="count" class:over={nameOver}>{m.account_name_count({ count: nameCount, max: MAX_NAME_CHARS })}</p>
					{#if nameOver}<p class="error" id="{uid}-name-error" {@attach revealAlert()}>{m.account_name_too_long({ max: MAX_NAME_CHARS })}</p>{/if}
					{#if nameResult === 'ok'}<p class="ok" role="status">{m.account_name_saved()}</p>{/if}
					{#if nameResult && nameResult !== 'ok'}<p class="error" {@attach revealAlert()}>{cloudFailText(nameResult.failed, m.server_unreachable())}</p>{/if}
					<button type="submit" class="btn" disabled={busy || !name.trim() || nameCount > MAX_NAME_CHARS}>{m.account_change_name()}</button>
				</form>
			</section>

			<label class="field">
				<span>Email</span>
				<input type="email" autocomplete="username" readonly value={me.email} aria-describedby="{uid}-email-hint" />
			</label>
			<p class="hint" id="{uid}-email-hint">{m.account_email_hint()}</p>

			<section aria-labelledby="change-password">
				<form onsubmit={changePassword}>
					<h2 id="change-password">{m.account_change_password()}</h2>
					<label class="field" for="current-password">{m.account_current_password()}</label>
					<span class="with-show">
						<input
							id="current-password"
							type={showCurrent ? 'text' : 'password'}
							autocomplete="current-password"
							required
							bind:value={current}
							{...invalid(passwordAt === 'current', `${uid}-current-error`)}
							oninput={() => {
								if (passwordAt === 'current') passwordResult = null;
							}}
						/>
						<ShowPassword bind:show={showCurrent} />
					</span>
					{#if passwordAt === 'current'}<p class="error" id="{uid}-current-error" {@attach revealAlert()}>{m.account_wrong_password()}</p>{/if}
					<label class="field" for="new-password">{m.account_new_password()}</label>
					<span class="with-show">
						<input
							id="new-password"
							type={showNew ? 'text' : 'password'}
							autocomplete="new-password"
							required
							bind:value={password}
							{...invalid(passwordAt === 'new', `${uid}-new-error`)}
							oninput={() => {
								if (passwordAt === 'new') passwordResult = null;
							}}
						/>
						<ShowPassword bind:show={showNew} />
					</span>
					{#if passwordAt === 'new' && passwordResult && passwordResult !== 'ok'}
						<p class="error" id="{uid}-new-error" {@attach revealAlert()}>{problemText(passwordResult)}</p>
					{/if}
					<p class="count" class:enough={count >= MIN}>{m.account_password_count({ count, min: MIN })}</p>
					<!-- App 裡多說同一台的瀏覽器也會登出（#392） -->
					<p class="hint">{inApp ? m.account_password_signs_out_app({ device: appDevice() }) : m.account_password_signs_out()}</p>
					{#if passwordResult === 'ok'}
						<p class="ok" role="status">{m.account_password_saved()}</p>
					{:else if passwordResult && !passwordAt}
						<p class="error" {@attach revealAlert()}>{problemText(passwordResult)}</p>
					{/if}
					<button type="submit" class="btn" disabled={busy}>{m.account_change_password()}</button>
				</form>
			</section>

			<button type="button" class="btn wide" onclick={logout}>{m.account_log_out_device()}</button>
			{#if inApp}<p class="hint">{m.account_log_out_device_app({ device: appDevice() })}</p>{/if}
			{#if me.isAdmin}
				<p class="hint">{m.account_delete_admin()}</p>
			{:else}
				<button type="button" class="btn wide danger" disabled={busy} onclick={askDelete}>{m.account_request_delete()}</button>
				{#if deleteError && !deleting}<p class="error" {@attach revealAlert()}>{deleteError}</p>{/if}
			{/if}
		</div>
	{:else if requested}
		<div class="account">
			<h1>{m.account_title()}</h1>
			<p class="ok" role="status">{m.account_delete_requested({ email: requested })}</p>
			<!-- 整頁重新載入：首頁從頭問一次是誰（跟原本送出後 go('/') 一樣） -->
			<a class="btn primary wide" href={resolve('/')} data-sveltekit-reload>{m.back_home()}</a>
		</div>
	{/if}
	<PrivacyLinks />
</AccountCard>
{#if deleting && !unsentAtLogout}
	{@const d = deleting}
	<Modal label={m.account_delete_title()} class="dialog delete-account" onclose={() => (deleting = null)}>
		{#snippet children(close)}
			<form class="box" onsubmit={confirmDelete}>
				<h2>{m.account_delete_title()}</h2>
				<ul>
					<li>{m.account_delete_disables()}</li>
					{#if d.flows}
						<li>
							{(d.shared ? m.account_delete_flows : m.account_delete_flows_unshared)({ n: d.flows, shared: d.shared })}<a
								href="{resolve('/guide')}#移交">{m.account_delete_how_transfer()}</a
							>
						</li>
						<li>{m.account_delete_flows_go()}</li>
					{/if}
					<li>{m.account_delete_keeps()}</li>
					<li>{m.account_delete_undo()}</li>
				</ul>
				{#if deleteError}<p class="error" {@attach revealAlert()}>{deleteError}</p>{/if}
				<div class="buttons">
					<button type="button" data-autofocus onclick={close}>{m.account_cancel()}</button>
					<button type="submit" class="danger" disabled={busy}>{m.account_request_delete()}</button>
				</div>
			</form>
		{/snippet}
	</Modal>
{/if}
{#if unsentAtLogout}
	<UnsentLogout
		flows={unsentAtLogout}
		failed={unsentForDelete}
		online={unsentOnline}
		onstay={() => {
			unsentAtLogout = deleting = null;
			unsentForDelete = false;
		}}
		ondiscard={() => (unsentForDelete ? requestDelete(true) : signOut(true))}
	/>
{/if}

<style>
	.account {
		display: grid;
		gap: 10px;
	}
	section {
		padding-bottom: 14px;
		border-bottom: 1px solid var(--line-soft);
	}
	h2 {
		font-size: 15px;
	}
	form .btn:not(.ghost) {
		justify-self: start;
	}
	.count {
		margin-top: -4px;
		font-size: 12px;
		color: var(--muted);
	}
	.count.enough {
		color: #2b7a2f;
	}
	.count.over {
		color: var(--danger);
	}
	:global(.delete-account) {
		width: min(420px, 100%);
	}
	.box {
		display: grid;
		gap: 10px;
		padding: 18px;
	}
	.box h2 {
		margin: 0;
		font-size: 17px;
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
