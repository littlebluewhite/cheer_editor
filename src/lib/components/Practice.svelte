<script lang="ts">
	// 練習畫面（上方列切到「練習」時蓋掉編排）：上面選頁和日期，下面是那一頁。
	// 兩頁「記錄」「總表」共用日期；日期由編輯頁管（切回編排再切回來還在，不存進流程檔）。
	// 流程從 session 拿；記一次、刪掉上一次、記一次全上交給 session 的「記」（不算復原的一步）。
	// 雲端流程（#257）：檢視者只看總表、不能記；沒存進去的紀錄（教練改了流程）在日期那一排下面紅色一條，按「知道了」才清。
	// 斷網照記（#260）：日期那一排下面一件事一條：斷網（黃）、傳不上去（紅，「現在再試」）、登入超過 30 天（紅，「再登入」）、
	// 傳中、都傳上去了（綠，一下就收）。同一次全上同一組別人先存了（#262）：沒存進去的那一列寫「王教練已經記了…」。iPhone、iPad 的 Safari 第一次記之後，下面滑上來提醒加到主畫面。
	import { resolve } from '$app/paths';
	import { recordableActions } from '#lib/core';
	import { getEditor } from '#lib/editor.svelte.js';
	import { droppedTexts } from '#lib/cloud-steps.svelte.js';
	import { getEditorSession } from '#lib/editor-session.svelte.js';
	import { localDate, monthDay } from '#lib/local-date.js';
	import { m as t } from '#lib/paraglide/messages.js';
	import { appUpdateFor } from '#lib/app-update.svelte.js';
	import { host } from '#lib/host.js';
	import AppUpdateNote from './AppUpdateNote.svelte';
	import HomeScreenHint from './HomeScreenHint.svelte';
	import RecordPage from './RecordPage.svelte';
	import SummaryPage from './SummaryPage.svelte';
	import { revealAlert } from './reveal';

	interface Props {
		/** 記在哪一天（YYYY-MM-DD），預設今天；可以改（練完補打）。 */
		date: string;
		ondate: (date: string) => void;
		/** 窄螢幕（手機）：記錄頁的動作清單改成下拉選單。 */
		narrow?: boolean;
		/** 回編排（沒有要記的動作時，能編的畫面上給一顆按鈕去加環節）。 */
		onarrange?: () => void;
	}

	let { date, ondate, narrow = false, onarrange }: Props = $props();

	const session = getEditorSession();
	/** 開著的雲端流程（本機流程是 null）：連線、還沒傳的。 */
	const cloud = $derived(getEditor().file.cloud);
	/** 還有幾筆沒傳。 */
	const unsent = $derived(cloud?.unsentCount ?? 0);
	/** App 裡被新版擋住時的「更新」（#394）；網頁版是 null。 */
	const appUpdate = $derived(appUpdateFor(cloud, host().shell));
	/** 加到主畫面的提醒有多高：練習畫面下面留這麼多。 */
	let hintHeight = $state(0);
	/** 有沒有要記的動作（有記成功率、有環節）；沒有就兩頁都只寫怎麼加環節，不給記一次全上。 */
	const empty = $derived(recordableActions(session.flow!).length === 0);

	const ALL_PAGES = $derived([
		{ key: 'record', label: t.practice_page_record() },
		{ key: 'summary', label: t.practice_page_summary() }
	] as const);
	/** 不能記（雲端流程的檢視者）只有總表。換別人登入了（#447）照舊兩頁：開著的全上表、點過的格子留在畫面上。 */
	const PAGES = $derived(session.practice.cannotRecord && !cloud?.switched ? ALL_PAGES.filter((p) => p.key === 'summary') : ALL_PAGES);
	/** 在哪一頁：放在 session，切到編排再回來還是這一頁（不能記的只有總表）。 */
	const page = $derived(PAGES.some((p) => p.key === session.view.practicePage) ? session.view.practicePage : PAGES[0].key);
	/** 沒存進去的紀錄（雲端流程）。 */
	const dropped = $derived(session.practice.droppedRecords);

	/** 最晚選到今天（未來還沒練）。 */
	const today = localDate();
	/**
	 * 記在以前的日子（補記）：日期旁邊一直寫「補記：11/25」，有「回今天」（U23），之後記的才不會不知不覺都記到舊日期。
	 * 不能記的（雲端流程的檢視者）只看總表，沒有補記這回事，不寫。
	 */
	const backfill = $derived(date !== localDate() && !session.practice.cannotRecord);

	/** 日期框清空了、打了未來的日子，就回到原來的日期（一次一定要有日期）。 */
	function changeDate(input: HTMLInputElement) {
		if (input.value && input.value <= localDate()) ondate(input.value);
		else input.value = date;
	}
</script>

<section class="practice" aria-label={t.practice_label()} style:padding-bottom={cloud?.homeHint ? `${hintHeight + 24}px` : undefined}>
	<header>
		<div class="pages" role="group" aria-label={t.practice_pages()}>
			{#each PAGES as p (p.key)}
				<button
					type="button"
					aria-pressed={page === p.key}
					onclick={() => p.key !== page && session.leavePracticePage(() => (session.view.practicePage = p.key))}>{p.label}</button
				>
			{/each}
		</div>
		<div class="day">
			<label class="date"
				>{t.practice_date()}<input type="date" class:past={backfill} value={date} max={today} onchange={(e) => changeDate(e.currentTarget)} /></label
			>
			{#if backfill}
				<b class="backfill">{t.practice_backfill({ day: monthDay(date) })}</b>
				<button type="button" onclick={() => ondate(localDate())}>{t.practice_back_today()}</button>
			{/if}
		</div>
	</header>
	{#if cloud && (!session.practice.cannotRecord || unsent || cloud.switched)}
		<!-- 連線狀態那一條一直佔一格（#417，U144）：斷網、連回來、傳完收掉時，下面的 ✓△✗ 不上下跳 -->
		<div class="status-slot">
		{#if cloud.switched}
			<p class="bar bad" role="status">{t.cloud_switched()}</p>
		{:else if cloud.newVersion}
			{@const why = unsent ? (unsent === 1 ? t.practice_new_version_unsent_one : t.practice_new_version_unsent)({ n: unsent }) : t.practice_new_version()}
			<p class="bar warn" role="status">
				{#if appUpdate}<AppUpdateNote update={appUpdate} flowId={getEditor().file.cloudId ?? ''} text={why} />{:else}{why}{/if}
			</p>
		{:else if cloud.link === 'offline'}
			<p class="bar warn" role="status">
				{unsent ? (unsent === 1 ? t.practice_offline_unsent_one : t.practice_offline_unsent)({ n: unsent }) : t.practice_offline()}
			</p>
		{:else if cloud.link === 'unreachable'}
			<p class="bar bad" role="status">
				<span
					>{unsent
						? (unsent === 1 ? t.practice_unreachable_unsent_one : t.practice_unreachable_unsent)({ n: unsent })
						: t.practice_unreachable()}</span
				>
				<button type="button" onclick={() => cloud.retry()}>{t.practice_retry()}</button>
			</p>
		{:else if cloud.link === 'expired'}
			<p class="bar bad" role="status">
				<span
					>{unsent ? (unsent === 1 ? t.practice_expired_unsent_one : t.practice_expired_unsent)({ n: unsent }) : t.practice_expired()}</span
				>
				<a class="btn" href={resolve('/login')}>{t.practice_sign_in_again()}</a>
			</p>
		{:else if cloud.syncing}
			<p class="bar" role="status">{t.practice_syncing({ n: unsent })}</p>
		{:else if cloud.synced.value}
			<p class="bar ok" role="status">{t.practice_synced()}</p>
		{/if}
		</div>
	{/if}
	{#if dropped.length}
		<div class="dropped" {@attach revealAlert()}>
			<div class="dropped-head">
				{#if dropped.every((d) => d.note)}
					<p><b>{(dropped.length === 1 ? t.practice_dropped_one : t.practice_dropped)({ n: dropped.length })}</b></p>
				{:else}
					<p>
						<b>{(dropped.length === 1 ? t.practice_dropped_changed_one : t.practice_dropped_changed)({ n: dropped.length })}</b><small
							>{t.practice_dropped_why()}</small
						>
					</p>
				{/if}
				<!-- 換別人登入了（#447）：那份是打開的人的，換上來的人清不掉 -->
				<button type="button" disabled={cloud?.switched} onclick={() => cloud?.dismissDropped()}>{t.practice_got_it()}</button>
			</div>
			<table>
				<thead
					><tr
						><th>{t.practice_date()}</th><th>{t.practice_skill()}</th><th>{t.practice_squad()}</th><th>{t.practice_marks()}</th></tr
					></thead
				>
				<tbody>
					{#each dropped as d (d.id)}
						{@const text = droppedTexts(d)}
						<tr>
							<td>{d.date}</td>
							<td>{text.action}</td>
							<td>{text.who}</td>
							<td
								>{d.marks}{#if d.runThrough}<small class="run">{t.practice_full_out()}</small>{/if}{#if d.note}<small class="note">{text.note}</small
									>{/if}</td
							>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
	{#if empty}
		<!-- 手機不能編排（docs/adr/0005-ipad-touch.md），所以寫清楚要換電腦或橫放的 iPad；
		     已經在電腦、橫拿的 iPad 上，不叫人「用電腦打開」，給一顆按鈕回編排（U34） -->
		{#if narrow}
			<p class="empty">{t.practice_empty()}</p>
		{:else}
			<p class="empty">
				{t.practice_empty_arrange()}
				{#if onarrange}<button type="button" onclick={onarrange}>{t.practice_go_arrange()}</button>{/if}
			</p>
		{/if}
	{:else if page === 'record'}
		<RecordPage {date} {narrow} />
	{:else}
		<SummaryPage {date} />
	{/if}
	{#if cloud?.homeHint}
		<HomeScreenHint bind:height={hintHeight} onknown={() => cloud.closeHomeHint(true)} onlater={() => cloud.closeHomeHint(false)} />
	{/if}
</section>

<style>
	.practice {
		min-height: 0;
		overflow-y: auto;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-content: start;
		gap: 12px;
		padding: 12px 16px 24px;
	}
	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px 16px;
	}
	.pages {
		display: inline-flex;
		border: 1px solid var(--line);
		border-radius: 8px;
		overflow: hidden;
		background: var(--surface);
	}
	.pages button {
		border: 0;
		border-radius: 0;
		padding: 6px 16px;
		font-size: 14px;
		font-weight: 600;
		color: var(--muted);
	}
	.pages button[aria-pressed='true'] {
		background: var(--ink);
		color: #fff;
	}
	/* 手指：外框把按鈕切齊（overflow hidden），點得到的範圍撐不出去，所以觸控上直接 44 高（U24）。
	   前面加 .practice 才贏過 app.css 觸控那條 min-height 40 */
	@media (pointer: coarse) {
		.practice .pages button {
			min-height: 44px;
		}
	}
	.day {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 10px;
	}
	.date {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-weight: 600;
	}
	/* 補記（不是今天）：日期框變黃，旁邊寫「補記：11/25」 */
	.date input.past {
		border-color: #f59e0b;
		background: #fffbeb;
	}
	.backfill {
		color: #92400e;
	}
	.empty {
		color: var(--muted);
	}
	/* 一行的橫條都一樣高（有沒有「現在再試」「再登入」，觸控的按鈕 40px 也放得下）；沒話說時空著一樣高。
	   窄的手機上字太長換成兩行時還是會長高 */
	.status-slot {
		display: grid;
		min-height: 50px;
	}
	.bar {
		min-height: 50px;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 6px 12px;
		margin: 0;
		padding: 4px 12px;
		border: 1px solid var(--line);
		border-radius: 8px;
		background: var(--surface);
		font-weight: 600;
	}
	.bar.warn {
		border-color: #fcd34d;
		background: #fffbeb;
		color: #92400e;
	}
	.bar.bad {
		border-color: #fca5a5;
		background: #fef2f2;
		color: #991b1b;
	}
	.bar.ok {
		border-color: #86efac;
		background: #f0fdf4;
		color: #15803d;
	}
	.bar button,
	.bar .btn {
		flex: none;
	}
	.dropped {
		display: grid;
		gap: 8px;
		padding: 10px 12px;
		border: 1px solid #fca5a5;
		border-radius: 8px;
		background: #fef2f2;
		color: #991b1b;
	}
	.dropped-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
	}
	.dropped-head p {
		display: grid;
		gap: 2px;
		margin: 0;
	}
	.dropped table {
		border-collapse: collapse;
		font-size: 13px;
	}
	.dropped th,
	.dropped td {
		padding: 2px 12px 2px 0;
		text-align: left;
	}
	.dropped .run {
		margin-left: 4px;
		color: var(--muted);
	}
	.dropped .note {
		display: block;
	}
	/* 手機橫拿（矮的畫面）的記錄頁（U120）：頁、日期、連線狀態、記一次全上、選動作排在左邊一欄，卡片在右邊從最上面開始，
	   一張卡不用上下捲就看得完；每天的表在下面整排。記錄頁那一塊拆開（display: contents），選動作才排得進左邊。
	   最後一列 1fr：卡片比左邊高時多出來的高度都給它，左邊的東西不被撐開。1fr 要照卡片的高度算，練習畫面的高度就不能先定好
	   （不撐滿、最高到整格，超過才捲），不然 1fr 只分到剩下的高度，每天的表疊到卡片上。 */
	@media (orientation: landscape) and (max-height: 599px) {
		.practice:has(> :global(.record.narrow)) {
			grid-template-columns: minmax(0, 220px) minmax(0, 1fr);
			grid-template-rows: repeat(6, auto) 1fr;
			align-self: start;
			max-height: 100%;
		}
		.practice:has(> :global(.record.narrow)) > :global(*) {
			grid-column: 1;
		}
		.practice > :global(.record.narrow) {
			display: contents;
		}
		.practice :global(.record.narrow > .pick) {
			grid-column: 1;
		}
		.practice :global(.record.narrow > .cards) {
			grid-column: 2;
			grid-row: 1 / -1;
		}
		.practice :global(.record.narrow > .rates) {
			grid-column: 1 / -1;
		}
	}
	@media print {
		.practice {
			overflow: visible;
			padding: 0;
		}
		header {
			display: none;
		}
	}
</style>
