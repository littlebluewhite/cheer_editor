<script lang="ts">
	// 忘記密碼頁（#190 的 A）：填 email、按「寄信」。不管有沒有帳號都回同一句話（伺服器也不說）。
	// 畫面不寫幾小時內有效：還沒設密碼的人收到的是設密碼信（24 小時），寫在信裡就好。
	// 從登入頁的「忘記密碼？」來時帶著 ?email=…。下面「回登入」帶著打好的 email（U143）。
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import AccountCard from '#lib/components/AccountCard.svelte';
	import { cloudFailText, httpServer, type ServerAdapter } from '#lib/server-api.js';
	import { revealAlert } from '#lib/components/reveal.js';
	import { m } from '#lib/paraglide/messages.js';

	interface Props {
		/** 連伺服器；測試放假的（#lib/test-fakes.js 的 fakeServer）。 */
		server?: ServerAdapter;
	}
	let { server = httpServer() }: Props = $props();

	let email = $state('');
	/** 寄出去的 email（按了「寄信」之後）。 */
	let sentTo = $state<string | null>(null);
	/** 沒寄成的紅字：連不上、伺服器出錯分開說（#435）；沒有是空字串。 */
	let failure = $state('');
	let busy = $state(false);
	const loginHref = $derived(resolve('/login') + (email.trim() ? `?${new URLSearchParams({ email: email.trim() })}` : ''));

	onMount(() => {
		email = new URLSearchParams(location.search).get('email') ?? '';
	});

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		busy = true;
		failure = '';
		try {
			await server.forgotPassword(email.trim());
			sentTo = email.trim();
		} catch (e) {
			failure = cloudFailText(e, m.server_unreachable());
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>{m.page_title({ page: m.forgot_password_title() })}</title></svelte:head>

<AccountCard>
	<form onsubmit={submit}>
		<h1>{m.forgot_password_title()}</h1>
		<p class="lead">{m.forgot_password_lead()}</p>
		<label class="field">
			<span>Email</span>
			<input type="email" autocomplete="username" required bind:value={email} />
		</label>
		{#if sentTo !== null}
			<p class="ok" role="status">{m.forgot_password_sent({ email: sentTo })}</p>
			<p class="hint">{m.forgot_password_spam_hint()}</p>
		{/if}
		{#if failure}<p class="error" {@attach revealAlert()}>{failure}</p>{/if}
		<button type="submit" class="btn primary wide" disabled={busy}>{m.forgot_password_send()}</button>
		<a class="back" href={loginHref}>{m.forgot_password_back_to_login()}</a>
	</form>
</AccountCard>

<style>
	.back {
		justify-self: center;
		font-size: 13px;
	}
</style>
