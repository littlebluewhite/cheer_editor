<script lang="ts">
	// 登出時這台還有沒傳的成功率紀錄（#260、#191 的 A）：小框列每支流程幾筆，「先不要登出」（預設）、「丟掉，登出」。
	// 首頁的帳號選單、我的帳號頁按登出時跳。首頁、我的帳號頁有網路時是傳過了還傳不上去（online，#436）：不叫人先連上網路。要求刪除帳號前傳不上去（#370）也跳這個，說明換成傳不上去那一句、丟掉的按鈕寫「丟掉，要求刪除帳號」（failed）。
	import Modal from './Modal.svelte';
	import { unsentCount, type UnsentRecords } from '#lib/offline-store.js';
	import { m } from '#lib/paraglide/messages.js';

	interface Props {
		flows: UnsentRecords[];
		/** 要求刪除帳號前傳不上去（#370）：說明寫傳不上去、帳號還沒要求刪除。 */
		failed?: boolean;
		/** 有網路（剛傳過、還傳不上去，#436）：說明不叫人先連上網路。 */
		online?: boolean;
		onstay: () => void;
		/** 丟掉這台沒傳的，登出（failed：送出刪除帳號的要求）。 */
		ondiscard: () => void;
	}
	let { flows, failed = false, online = false, onstay, ondiscard }: Props = $props();
	const total = $derived(flows.reduce((n, u) => n + unsentCount(u), 0));
	const title = $derived((total === 1 ? m.account_unsent_title_one : m.account_unsent_title)({ n: total }));
</script>

<Modal label={title} class="dialog unsent-logout" onclose={onstay}>
	{#snippet children()}
		<div class="box">
			<h2>{title}</h2>
			<p>{failed ? m.account_unsent_failed() : online ? m.account_unsent_lead_online() : m.account_unsent_lead()}</p>
			<ul>
				{#each flows as u (u.flowId)}
					<li><span>{u.flowName}</span><b>{(unsentCount(u) === 1 ? m.account_unsent_count_one : m.account_unsent_count)({ n: unsentCount(u) })}</b></li>
				{/each}
			</ul>
			<div class="buttons">
				<button type="button" class="danger" onclick={ondiscard}>{failed ? m.account_unsent_discard_delete() : m.account_unsent_discard()}</button>
				<button type="button" class="primary" data-autofocus onclick={onstay}>{m.account_unsent_stay()}</button>
			</div>
		</div>
	{/snippet}
</Modal>

<style>
	:global(.unsent-logout) {
		width: min(400px, 100%);
		border-radius: 10px;
		box-shadow: var(--shadow-pop);
	}
	.box {
		display: grid;
		gap: 10px;
		padding: 18px;
	}
	h2 {
		margin: 0;
		font-size: 17px;
	}
	p {
		margin: 0;
		color: var(--muted);
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
		display: grid;
		gap: 4px;
	}
	li {
		display: flex;
		justify-content: space-between;
		gap: 12px;
	}
	li span {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.buttons {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}
</style>
