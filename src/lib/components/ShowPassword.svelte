<script lang="ts">
	// 密碼欄旁邊的「顯示」：按了看得到打的字，按鈕變「隱藏」（U143）。登入、設密碼、我的帳號共用。
	import Icon from '#lib/components/Icon.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { show = $bindable(false) }: { show?: boolean } = $props();
</script>

<button type="button" class="btn ghost" onclick={() => (show = !show)}
	><Icon name={show ? 'eyeOff' : 'eye'} size={14} />{show ? m.account_hide() : m.account_show()}</button
>
