<script lang="ts">
	// 首頁雲端清單每一列右邊的「⋯」（#436 U147）：改名（能改的人）、刪掉（擁有者）。跟帳號選單一樣：點外面、按 Esc 就關（popover.svelte.ts）。
	import { below, popover } from '#lib/popover.svelte.js';
	import { m } from '#lib/paraglide/messages.js';

	interface Props {
		/** 流程名字（唸給螢幕閱讀器：哪一支的「⋯」）。 */
		name: string;
		/** 沒給就沒有那一項。 */
		onrename?: () => void;
		ondelete?: () => void;
	}
	let { name, onrename, ondelete }: Props = $props();

	let open = $state(false);
	let button = $state<HTMLButtonElement>();
	const uid = $props.id();

	function close(by: 'outside' | 'escape') {
		open = false;
		if (by === 'escape') button?.focus();
	}
	function run(then: () => void) {
		open = false;
		then();
	}
</script>

<button
	bind:this={button}
	type="button"
	class="btn ghost row-more"
	aria-label={m.home_row_more({ name })}
	aria-haspopup="menu"
	aria-expanded={open}
	aria-controls="{uid}-menu"
	onclick={() => (open = !open)}>⋯</button
>
{#if open}
	<div
		class="menu"
		role="menu"
		id="{uid}-menu"
		aria-label={m.home_row_more({ name })}
		{@attach popover({ place: below(button!, { gap: 4, align: 'right', flip: false }), close, inside: [button] })}
	>
		{#if onrename}<button type="button" role="menuitem" onclick={() => run(onrename)}>{m.home_rename()}</button>{/if}
		{#if ondelete}<button type="button" role="menuitem" class="danger" onclick={() => run(ondelete)}>{m.share_delete()}</button>{/if}
	</div>
{/if}

<style>
	.row-more {
		flex: none;
		padding: 4px 10px;
	}
	.menu {
		position: fixed;
		inset: auto;
		margin: 0;
		z-index: 20;
		min-width: 120px;
		display: grid;
		padding: 6px;
		color: inherit;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 8px;
		box-shadow: var(--shadow-pop);
	}
	.menu button {
		justify-content: flex-start;
		padding: 6px 10px;
		border: none;
		border-radius: 6px;
		background: none;
		text-align: left;
	}
	.menu button:hover {
		background: var(--surface-2);
	}
</style>
