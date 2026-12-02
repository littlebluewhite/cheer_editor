<script lang="ts">
	// 帳號選單「名字 ▾」（名字太長用「…」截掉，不把表頭擠壞，B23）：上面一行 email，下面「我的帳號」（#246）、「管理使用者」（#245，只有管理員有，App 裡沒有：#380）、「登出」。放在首頁和帳號的頁面，不放編輯頁的上方列（#190）。
	import { resolve } from '$app/paths';
	import { host } from '#lib/host.js';
	import type { Me } from '#lib/server-api.js';
	import { below, popover } from '#lib/popover.svelte.js';
	import { m } from '#lib/paraglide/messages.js';

	interface Props {
		me: Me;
		onlogout: () => void;
	}
	let { me, onlogout }: Props = $props();

	let open = $state(false);
	let button = $state<HTMLButtonElement>();
	const uid = $props.id();

	function close(by: 'outside' | 'escape') {
		open = false;
		if (by === 'escape') button?.focus();
	}
</script>

<div class="account">
	<button
		bind:this={button}
		type="button"
		class="btn ghost"
		aria-haspopup="menu"
		aria-expanded={open}
		aria-controls="{uid}-menu"
		title={me.name}
		onclick={() => (open = !open)}><span class="name">{me.name}</span> ▾</button
	>
	{#if open}
		<div
			class="menu"
			role="menu"
			id="{uid}-menu"
			aria-label={me.name}
			{@attach popover({ place: below(button!, { gap: 4, align: 'right', flip: false }), close, inside: [button] })}
		>
			<div class="who">{me.email}</div>
			<a role="menuitem" href={resolve('/account')}>{m.account_title()}</a>
			{#if me.isAdmin && !host().shell.inApp}<a role="menuitem" href={resolve('/users')}>{m.users_title()}</a>{/if}
			<button
				type="button"
				role="menuitem"
				onclick={() => {
					open = false;
					onlogout();
				}}>{m.account_log_out()}</button
			>
		</div>
	{/if}
</div>

<style>
	/* 表頭放不下時這一塊先縮（縮得比旁邊的語言選單、使用說明多很多） */
	.account {
		min-width: 0;
		flex-shrink: 100;
	}
	/* 名字很長（最多 30 個字）：表頭放不下時名字按鈕先縮、用「…」截掉，網站名字、語言、使用說明不被擠掉；放得下就不截 */
	.account > button {
		max-width: min(16em, 100%);
	}
	.name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.menu {
		position: fixed;
		inset: auto;
		margin: 0;
		z-index: 20;
		min-width: 180px;
		display: grid;
		padding: 6px;
		color: inherit;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 8px;
		box-shadow: var(--shadow-pop);
	}
	.menu a {
		padding: 4px 10px;
		border-radius: var(--radius-sm);
		color: var(--text);
		font-size: 13px;
		line-height: 20px;
		text-decoration: none;
	}
	.menu a:hover {
		background: var(--surface-2);
	}
	.menu button {
		justify-content: flex-start;
		border: none;
		background: none;
		text-align: left;
	}
	.menu a {
		padding: 6px 10px;
		border-radius: 6px;
		color: inherit;
		text-decoration: none;
	}
	.menu button:hover,
	.menu a:hover {
		background: var(--surface-2);
	}
	.who {
		padding: 4px 10px 6px;
		border-bottom: 1px solid var(--line-soft);
		margin-bottom: 4px;
		color: var(--muted);
		font-size: 12px;
		overflow-wrap: anywhere;
	}
</style>
