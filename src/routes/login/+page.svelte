<script lang="ts">
	// 登入頁（#190 的 A）：Email、密碼（「顯示」）、登入。設好密碼跳來時帶著 ?email=…&passwordSet=1：綠色一行、email 填好、游標在密碼欄（U143）。
	// 試太多次（鎖住）寫幾點可以再試，到了紅字自己收掉（U137），照樣能按「忘記密碼？」；登入超過 30 天被登出時，上面黃色一行（#246），
	// 這台還有沒傳的成功率紀錄時加一句幾筆、登入後會自動傳（#260）；伺服器不知道過期了（過期的登入每天清掉）也照樣說這一句。
	// 已經登入了：不給表單，寫登入的是誰、給「回首頁」（U141）；問不到伺服器照樣給表單。
	import { onMount, tick } from 'svelte';
	import { resolve } from '$app/paths';
	import AccountCard from '#lib/components/AccountCard.svelte';
	import ShowPassword from '#lib/components/ShowPassword.svelte';
	import PrivacyLinks from '#lib/components/PrivacyLinks.svelte';
	import { cloudFailText, httpServer, type Me, type ServerAdapter, type TooManyTries } from '#lib/server-api.js';
	import { host } from '#lib/host.js';
	import { unsentCount, type OfflineStore } from '#lib/offline-store.js';
	import { revealAlert } from '#lib/components/reveal.js';
	import { m } from '#lib/paraglide/messages.js';

	interface Props {
		/** 連伺服器；測試放假的（#lib/test-fakes.js 的 fakeServer）。 */
		server?: ServerAdapter;
		/** 登入後換頁；測試記下網址。 */
		go?: (url: string) => void;
		/** 離線存放（#260）：這台還有幾筆沒傳；測試放假的。 */
		offline?: OfflineStore;
	}
	let { server = httpServer(), go = (url) => location.assign(url), offline = host().createOfflineStore() }: Props = $props();

	let email = $state('');
	let password = $state('');
	let show = $state(false);
	let passwordInput = $state<HTMLInputElement>();
	let passwordSet = $state(false);
	let expired = $state(false);
	/** 這台還有幾筆成功率紀錄沒傳。 */
	let unsent = $state(0);
	let error = $state.raw<'wrong' | 'unreachable' | TooManyTries | null>(null);
	/** 試太多次時：幾點可以再試（毫秒）。 */
	let retryAt = 0;
	/** 已經登入的人（U141）；沒登入、問不到是 null。 */
	let signedIn = $state.raw<Me | null>(null);
	/** 做不成時的紅字（error 是 'unreachable'）：連不上、伺服器出錯分開說（#435）。 */
	let failure = $state('');
	let busy = $state(false);
	/** 忘記密碼頁，帶著打好的 email。 */
	/** 「不登入也能用」那一句：[ ] 裡的字是回首頁的連結。 */
	const [beforeHome, homeLink, afterHome] = m.login_without_account().split(/[[\]]/);
	const forgotHref = $derived(resolve('/forgot-password') + (email.trim() ? `?${new URLSearchParams({ email: email.trim() })}` : ''));

	onMount(() => {
		const q = new URLSearchParams(location.search);
		email = q.get('email') ?? '';
		passwordSet = q.get('passwordSet') === '1';
		if (passwordSet && email) tick().then(() => passwordInput?.focus());
		server.me().then((who) => (signedIn = who ?? null));
		server.loginExpired().then((e) => (expired = e));
		offline.unsent().catch(() => []).then((list) => (unsent = list.reduce((n, u) => n + unsentCount(u), 0)));
	});

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		busy = true;
		try {
			const result = await server.login(email, password);
			if (result === 'ok') return go(resolve('/'));
			error = result;
			if (typeof result === 'object') retryAt = Date.now() + result.retryAfter * 1000;
		} catch (e) {
			error = 'unreachable';
			failure = cloudFailText(e, m.server_unreachable());
		} finally {
			busy = false;
		}
	}

	// 試太多次：到了可以再試的時候紅字收掉，不會等過了還寫要等（U137）。
	$effect(() => {
		const locked = error;
		if (!locked || typeof locked !== 'object') return;
		const id = setTimeout(() => {
			if (error === locked) error = null;
		}, retryAt - Date.now());
		return () => clearTimeout(id);
	});

	/** 「試太多次了，請 18:43 以後再試」：一分鐘以上寫到分（進位，不會說早了），不到一分鐘寫到秒。 */
	function tryAgainText(): string {
		const pad = (n: number) => String(n).padStart(2, '0');
		const short = retryAt - Date.now() < 60_000;
		const at = new Date(short ? retryAt : Math.ceil(retryAt / 60_000) * 60_000);
		const time = `${pad(at.getHours())}:${pad(at.getMinutes())}` + (short ? `:${pad(at.getSeconds())}` : '');
		return m.login_try_again_at({ time });
	}
</script>

<svelte:head><title>{m.page_title({ page: m.login_title() })}</title></svelte:head>

<AccountCard>
	{#if signedIn}
		<div class="already">
			<h1>{m.login_already_title()}</h1>
			<p class="lead">{m.login_already_lead({ name: signedIn.name, email: signedIn.email })}</p>
			<a class="btn primary wide" href={resolve('/')}>{m.back_home()}</a>
		</div>
	{:else}
		<form onsubmit={submit}>
			<h1>{m.login_title()}</h1>
			{#if passwordSet}<p class="ok" role="status">{m.login_password_set()}</p>
			{:else if expired}<p class="warn" role="status">
					{unsent ? (unsent === 1 ? m.login_expired_unsent_one : m.login_expired_unsent)({ n: unsent }) : m.login_expired()}</p
				>
			{:else if unsent}<p class="warn" role="status">{(unsent === 1 ? m.login_unsent_one : m.login_unsent)({ n: unsent })}</p>{/if}
			<label class="field">
				<span>Email</span>
				<input type="email" autocomplete="username" required bind:value={email} />
			</label>
			<label class="field" for="login-password">{m.account_password()}</label>
			<span class="with-show">
				<input bind:this={passwordInput} id="login-password" type={show ? 'text' : 'password'} autocomplete="current-password" required bind:value={password} />
				<ShowPassword bind:show />
			</span>
			{#if error === 'wrong'}
				<p class="error" {@attach revealAlert()}><b>{m.login_wrong()}</b><small>{m.login_wrong_hint()}</small></p>
			{:else if error === 'unreachable'}
				<p class="error" {@attach revealAlert()}>{failure}</p>
			{:else if error}
				<p class="error" {@attach revealAlert()}><b>{tryAgainText()}</b><small>{m.login_locked_hint()}</small></p>
			{/if}
			<button type="submit" class="btn primary wide" disabled={busy}>{m.login_title()}</button>
			<a class="forgot" href={forgotHref}>{m.login_forgot()}</a>
			<p class="hint">{m.login_no_account()}</p>
			<p class="hint">{beforeHome}<a href={resolve('/')}>{homeLink}</a>{afterHome}</p>
		</form>
	{/if}
	<PrivacyLinks />
</AccountCard>

<style>
	.already {
		display: grid;
		gap: 10px;
	}
	.forgot {
		justify-self: center;
		font-size: 13px;
	}
</style>
