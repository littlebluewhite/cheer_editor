<script lang="ts">
	// 練習畫面的「總表」頁：一眼看全部動作、每組、每個環節的成功率，找出最弱的地方。
	// 每個有記成功率、有環節的動作一塊，照流程順序：一列一個環節，最後一列「整次」（只有一個環節時跟那一列一樣，不放）；
	// 一欄一組（騰翻、跳躍一欄一個人；組的名字下面小字列出全組），最後一欄「合計」。
	// 格子大字是選的比例（成功率或完成率；整次一律是整次成功率），小字是次數；顏色照 rateBand（篩選下面有圖例），數字一定寫出來。
	// 點一組的格子（整次的也可以），右邊滑出這組、這個環節每天的每一次（全上的那幾次有標出來），篩選和格子一樣。
	// 最上面一排（RunThroughBar，跟記錄頁一樣）：「＋ 記一次全上」打開記全上的表（RunThroughSheet），存好或取消再回到總表；
	// 「刪掉上一次全上」整次拿掉這天最後存的全上（記完才發現記錯，不用切回記錄頁）。
	import {
		NOT_YET_MARK,
		NOT_YET_TITLE,
		actionWhy,
		cellDetail,
		completionPercent,
		percent,
		periodRange,
		phaseWhy,
		RATE_FAIR,
		RATE_GOOD,
		rateBand,
		rateTable,
		recordableActions,
		successPercent,
		type Period,
		type PracticeKind,
		type RateCounts,
		type Tally
	} from '#lib/core';
	import { tick } from 'svelte';
	import { getEditorSession } from '#lib/editor-session.svelte.js';
	import { whyText, joinText } from '#lib/reason-text.js';
	import { m as t } from '#lib/paraglide/messages.js';
	import { localDate, monthDay } from '#lib/local-date.js';
	import { printPage } from '#lib/print.js';
	import { actionColor } from './category-colors';
	import RunThroughSheet from './RunThroughSheet.svelte';
	import RunThroughBar from './RunThroughBar.svelte';
	import Icon from './Icon.svelte';
	import type { RunView } from '#lib/server-api.js';

	interface Props {
		/** 選的日期（YYYY-MM-DD），跟記錄頁共用；期間從這天往回算。 */
		date: string;
	}

	let { date }: Props = $props();

	const session = getEditorSession();
	const flow = $derived(session.flow!);

	/** 記全上的表打開著。 */
	let recording = $state(false);
	/** 加入別人在記的那次全上（雲端流程，#262）；開新的是 null。 */
	let join = $state<RunView | null>(null);

	function closeSheet(done: boolean) {
		recording = false;
		if (done) session.notice = t.practice_run_through_saved();
	}

	/** 選的那天寫成「11/4」；是今天才加「今天」（日期是右上角選的，不一定是今天）。 */
	const dayLabel = $derived(date === localDate() ? t.summary_today({ day: monthDay(date) }) : monthDay(date));
	/** 最近 7 天寫出是哪幾天，例：最近 7 天（10/29–11/4）。 */
	const weekLabel = $derived.by(() => {
		const { from, to } = periodRange(date, 'week');
		return t.summary_week({ from: monthDay(from!), to: monthDay(to!) });
	});
	const PERIODS = $derived<{ key: Period; label: string }[]>([
		{ key: 'today', label: dayLabel },
		{ key: 'week', label: weekLabel },
		{ key: 'all', label: t.practice_all() }
	]);
	const PRACTICES = $derived<{ key: PracticeKind | 'all'; label: string }[]>([
		{ key: 'all', label: t.practice_all() },
		{ key: 'runThrough', label: t.summary_full_outs_only() },
		{ key: 'drill', label: t.summary_drills_only() }
	]);
	const RATES = $derived([
		{ key: 'success', label: t.summary_hit_rate() },
		{ key: 'completion', label: t.summary_completion_rate() }
	] as const);

	/** 篩選放在 session：切到記錄、編排再回來還是它。 */
	const picks = $derived(session.view.summary);
	const filter = $derived({ ...periodRange(date, picks.period), practice: picks.practice === 'all' ? undefined : picks.practice });
	/** 印出來的標題列寫的日期和篩選；日期寫完整的，期間的「今天」不寫（印的那天不一定是今天）。 */
	const printFilters = $derived(
		t.summary_print_filters({
			date,
			period: picks.period === 'today' ? monthDay(date) : PERIODS.find((p) => p.key === picks.period)!.label,
			practice: PRACTICES.find((p) => p.key === picks.practice)!.label,
			rate: RATES.find((r) => r.key === picks.rate)!.label
		})
	);
	const blocks = $derived(recordableActions(flow).map((action) => ({ action, table: rateTable(flow, action, filter) })));

	/** 一格：大字的 %（沒有紀錄是 null）和次數。 */
	function phaseCell(t: Tally): { pct: number | null; count: number } {
		return { pct: picks.rate === 'success' ? successPercent(t) : completionPercent(t), count: t.marked };
	}
	const wholeCell = (c: RateCounts) => ({ pct: percent(c.whole.clean, c.whole.whole), count: c.whole.whole });
	const cellText = (c: { pct: number | null; count: number }) =>
		c.pct === null ? '—' : (c.count === 1 ? t.summary_cell_one : t.summary_cell)({ pct: c.pct, n: c.count });
	/** 次數：「3 次」（英文分單複數）。 */
	const reps = (n: number) => (n === 1 ? t.practice_reps_one : t.practice_reps)({ n });
	/** 一組的名字和環節：「第 1 組 上法」。 */
	const whoPhase = (who: string, phase: string) => t.summary_who_phase({ who, phase });
	/** 全組的名字：「小美・小A」。 */
	const people = (names: string[]) => joinText(names, t.practice_people);

	/** 打開的明細：哪個動作、誰、哪個環節（null 是整次）。 */
	let open = $state<{ actionId: string; who: string; phaseId: string | null } | null>(null);
	/** 明細的內容；動作、組或環節不在了就關掉。 */
	const detail = $derived.by(() => {
		if (!open) return null;
		const { actionId, who, phaseId } = open;
		const block = blocks.find((b) => b.action.id === actionId);
		const phases = block?.action.successRate?.phases ?? [];
		const phase = phaseId === null ? (phases.length > 1 ? t.practice_all_phases() : null) : phases.find((p) => p.id === phaseId);
		const column = block?.table.columns.find((c) => c.who === who);
		if (!block || !phase || !column) return null;
		const name = typeof phase === 'string' ? phase : whyText(phaseWhy(phase));
		return { title: whoPhase(whyText(column.name), name), days: cellDetail(block.action, who, phaseId, filter) };
	});
	const isOpen = (actionId: string, who: string, phaseId: string | null) =>
		open?.actionId === actionId && open.who === who && open.phaseId === phaseId;
	/**
	 * 打開一格的明細。總表讓出明細的寬之後，點的那一格可能被擠到表格右邊看不到的地方、或在「合計」底下：
	 * 表格往右捲到它整格露在「合計」左邊（U100）。
	 */
	async function openCell(cell: HTMLElement, pick: NonNullable<typeof open>) {
		open = pick;
		await tick();
		const total = cell.closest('tr')!.querySelector('td.total')!;
		const hidden = cell.getBoundingClientRect().right - total.getBoundingClientRect().left;
		if (hidden > 0) cell.closest('.scroll')!.scrollLeft += hidden;
	}
	/** 明細的記號一個字一個顏色，跟記錄頁的按鈕一樣（U111）；「·」「—」照一般的字。 */
	const MARK_CLASS: Record<string, string> = { '✓': 'ok', '△': 'minor', '✗': 'fail' };
</script>

{#snippet number(c: { pct: number | null; count: number })}
	{#if c.pct === null}—{:else}<strong>{c.pct}%</strong> <small>{reps(c.count)}</small>{/if}
{/snippet}

<!-- 一組的一格：點了打開明細（phaseId 是 null 是整次）。 -->
{#snippet cellButton(actionId: string, who: string, phaseId: string | null, label: string, c: { pct: number | null; count: number })}
	<td class={rateBand(c.pct)}>
		<button
			type="button"
			class="cell"
			aria-label="{label} {cellText(c)}"
			aria-pressed={isOpen(actionId, who, phaseId)}
			onclick={(e) => openCell(e.currentTarget, { actionId, who, phaseId })}>{@render number(c)}</button
		>
	</td>
{/snippet}

<div class="summary" class:beside={!!detail}>
	{#if recording}
		<RunThroughSheet {date} {join} onclose={closeSheet} />
	{:else}
		<RunThroughBar {date} onrecord={(run) => ((join = run ?? null), (recording = true), (open = null))} />
		<!-- 只有印出來才有（U20）：紙上看得出是哪支流程、哪天、篩了什麼 -->
		<header class="print-head">
			<h2>{t.summary_print_title({ routine: flow.name })}</h2>
			<p>{printFilters}</p>
		</header>
		<div class="filters">
			<div class="seg" role="group" aria-label={t.summary_period()}>
				<span>{t.summary_period()}</span>
				{#each PERIODS as p (p.key)}
					<button type="button" aria-pressed={picks.period === p.key} onclick={() => (picks.period = p.key)}>{p.label}</button>
				{/each}
			</div>
			<div class="seg" role="group" aria-label={t.summary_practice()}>
				<span>{t.summary_practice()}</span>
				{#each PRACTICES as p (p.key)}
					<button type="button" aria-pressed={picks.practice === p.key} onclick={() => (picks.practice = p.key)}>{p.label}</button>
				{/each}
			</div>
			<div class="seg" role="group" aria-label={t.summary_big_number()}>
				<span>{t.summary_big_number()}</span>
				{#each RATES as r (r.key)}
					<button type="button" aria-pressed={picks.rate === r.key} onclick={() => (picks.rate = r.key)}>{r.label}</button>
				{/each}
			</div>
			<button type="button" onclick={printPage}><Icon name="print" />{t.print_print()}</button>
		</div>
		<ul class="legend" aria-label={t.summary_legend()}>
			<li><span class="good"></span>{t.summary_legend_good({ pct: RATE_GOOD })}</li>
			<li><span class="fair"></span>{t.summary_legend_fair({ from: RATE_FAIR, to: RATE_GOOD - 1 })}</li>
			<li><span class="poor"></span>{t.summary_legend_poor({ pct: RATE_FAIR })}</li>
			<li>{t.summary_legend_none()}</li>
		</ul>

		{#each blocks as { action, table } (action.id)}
			{@const phases = action.successRate?.phases ?? []}
			{@const wholeTotal = wholeCell(table.total)}
			<section class="block" aria-label={whyText(actionWhy(action))}>
				<h3><span class="swatch" style:--c={actionColor(action)}></span>{whyText(actionWhy(action))}</h3>
				<div class="scroll">
					<table>
						<thead>
							<tr>
								<th scope="col">{t.practice_phase()}</th>
								{#each table.columns as col (col.who)}
									<th scope="col">{whyText(col.name)}{#if col.people}{' '}<small class="people">{people(col.people)}</small>{/if}</th>
								{/each}
								<th scope="col">{t.practice_total()}</th>
							</tr>
						</thead>
						<tbody>
							{#each phases as p (p.id)}
								{@const total = phaseCell(table.total.phases[p.id])}
								<tr>
									<th scope="row">{whyText(phaseWhy(p))}</th>
									{#each table.columns as col (col.who)}
										{@render cellButton(action.id, col.who, p.id, whoPhase(whyText(col.name), whyText(phaseWhy(p))), phaseCell(col.phases[p.id]))}
									{/each}
									<td class="total {rateBand(total.pct) ?? ''}">{@render number(total)}</td>
								</tr>
							{/each}
							<!-- 只有一個環節：整次跟那一列一樣，不放 -->
							{#if phases.length > 1}
								<tr class="whole">
									<!-- 整次一律是整次成功率：大字看完成率時寫清楚 -->
									<th scope="row">{picks.rate === 'completion' ? t.summary_all_phase_hit_rate() : t.practice_all_phases()}</th>
									{#each table.columns as col (col.who)}
										{@render cellButton(action.id, col.who, null, whoPhase(whyText(col.name), t.practice_all_phases()), wholeCell(col))}
									{/each}
									<td class="total {rateBand(wholeTotal.pct) ?? ''}">{@render number(wholeTotal)}</td>
								</tr>
							{/if}
						</tbody>
					</table>
				</div>
			</section>
		{:else}
			<p class="empty">{t.summary_empty()}</p>
		{/each}
	{/if}
</div>

{#if detail}
	<aside class="detail" aria-label={t.summary_detail()}>
		<header>
			<h3>{detail.title}</h3>
			<button type="button" onclick={() => (open = null)}>{t.summary_close()}</button>
		</header>
		<ol class="days">
			{#each detail.days as day (day.date)}
				<li>
					<time datetime={day.date}>{day.date}</time>
					<ol class="marks">
						{#each day.marks as m, i (i)}
							<li class:run={m.runThrough} title={m.mark.includes(NOT_YET_MARK) ? whyText(NOT_YET_TITLE) : undefined}>
								{#each [...m.mark] as c, j (j)}<span class={MARK_CLASS[c]}>{c}</span>{/each}{#if m.runThrough}<small>{t.practice_full_out()}</small>{/if}{#if session.practice.recordedBy[m.id]}<small class="by"
										>{session.practice.recordedBy[m.id]}</small
									>{/if}
							</li>
						{/each}
					</ol>
				</li>
			{:else}
				<li class="empty">{t.summary_no_reps()}</li>
			{/each}
		</ol>
	</aside>
{/if}

<style>
	.summary {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 16px;
	}
	.filters {
		display: flex;
		flex-wrap: wrap;
		gap: 8px 16px;
	}
	.seg {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	.seg span {
		color: var(--muted);
		font-size: 13px;
		margin-right: 4px;
	}
	.seg button {
		padding: 4px 10px;
		font-size: 13px;
	}
	.seg button[aria-pressed='true'] {
		background: var(--ink);
		border-color: var(--ink);
		color: #fff;
	}
	h3 {
		margin: 0 0 8px;
		font-size: 15px;
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.legend {
		list-style: none;
		margin: -8px 0 0;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 4px 14px;
		color: var(--muted);
		font-size: 12px;
	}
	.legend li {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	.legend span {
		width: 14px;
		height: 14px;
		border-radius: 3px;
		border: 1px solid var(--line);
	}
	.swatch {
		width: 10px;
		height: 10px;
		border-radius: 3px;
		background: var(--c);
	}
	.scroll {
		overflow-x: auto;
	}
	table {
		border-collapse: collapse;
		background: var(--surface);
		font-variant-numeric: tabular-nums;
	}
	th,
	td {
		border: 1px solid var(--line);
		padding: 6px 10px;
		text-align: center;
		white-space: nowrap;
	}
	td:has(.cell) {
		padding: 0;
	}
	thead th {
		background: var(--surface-2);
		font-size: 13px;
	}
	.people {
		display: block;
		color: var(--muted);
		font-size: 11px;
		font-weight: 400;
	}
	th[scope='row'] {
		text-align: left;
		font-weight: 600;
	}
	/* 40 人時表格很寬：「環節」那一欄往右捲也留在左邊，看得出每一列是哪個環節。 */
	tr > th:first-child {
		position: sticky;
		left: 0;
		z-index: 1;
	}
	tbody th {
		background: var(--surface);
	}
	.cell {
		width: 100%;
		min-width: 72px;
		padding: 6px 10px;
		border: 0;
		border-radius: 0;
		background: transparent;
		color: inherit;
	}
	.cell[aria-pressed='true'] {
		box-shadow: inset 0 0 0 3px var(--sel);
	}
	td strong {
		font-size: 18px;
	}
	td small {
		color: inherit;
		opacity: 0.85;
		font-size: 11px;
	}
	/* 顏色：淡底配深色字，對比夠（都在 7:1 以上）；數字一定寫出來，不只靠顏色。 */
	.good {
		background: #dcf3e3;
		color: #14532d;
	}
	.fair {
		background: #fdf0c4;
		color: #6b4400;
	}
	.poor {
		background: #fde0dd;
		color: #8a1c13;
	}
	/* 瀏覽器預設不印底色：格子和圖例的紅黃綠要印出來（U97） */
	.good,
	.fair,
	.poor {
		print-color-adjust: exact;
		-webkit-print-color-adjust: exact;
	}
	td.total {
		border-left: 2px solid var(--ink-3);
	}
	/* 「合計」那一欄往左捲也留在右邊（U98、U100）：手機上不用往右滑幾個畫面、明細打開時也看得到合計。 */
	tr > :last-child {
		position: sticky;
		right: 0;
		z-index: 1;
		box-shadow: -2px 0 0 var(--ink-3);
	}
	td.total:not(.good, .fair, .poor) {
		background: var(--surface);
	}
	tr.whole > * {
		border-top: 2px solid var(--ink-3);
	}
	.empty {
		color: var(--muted);
	}
	/* 蓋在練習畫面上（不蓋上方列）：位置照練習畫面那一格（.practice-host），不跟著總表捲。 */
	.detail {
		position: absolute;
		top: 0;
		right: 0;
		bottom: 0;
		z-index: 20;
		width: min(340px, 90vw);
		overflow-y: auto;
		padding: 16px;
		background: var(--surface);
		border-left: 1px solid var(--line);
		box-shadow: var(--shadow-pop);
		animation: slide-in 0.18s ease-out;
	}
	/* 明細打開時，總表讓出明細的寬，表格縮在左邊並排，不被明細蓋住（U100）。手機上明細幾乎整個畫面寬，照樣蓋著。 */
	@media screen and (min-width: 761px) {
		.summary.beside {
			margin-right: 340px;
		}
	}
	/* 手機（U98）：組員名單換行、次數放到 % 下面，一組一欄窄窄的，一個畫面看得到幾組和合計 */
	@media screen and (max-width: 760px) {
		thead th {
			white-space: normal;
		}
		td small {
			display: block;
		}
		.cell {
			flex-direction: column;
		}
	}
	@keyframes slide-in {
		from {
			transform: translateX(100%);
		}
	}
	.detail header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		margin-bottom: 12px;
	}
	.detail h3 {
		margin: 0;
	}
	.days {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 10px;
	}
	.days > li {
		display: grid;
		gap: 4px;
	}
	time {
		font-weight: 600;
		font-size: 13px;
	}
	.marks {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	.marks li {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		min-width: 28px;
		justify-content: center;
		padding: 2px 6px;
		border: 1px solid var(--line);
		border-radius: 6px;
		font-size: 16px;
	}
	.marks li.run {
		border-color: var(--ink);
		background: var(--surface-2);
	}
	.marks small {
		font-size: 10px;
		color: var(--muted);
	}
	.marks .ok {
		color: var(--ok);
	}
	.marks .minor {
		color: var(--minor);
	}
	.marks .fail {
		color: var(--fail);
	}
	/* 印出來才有的標題列（U20）：流程名字、日期、篩選 */
	.print-head {
		display: none;
	}
	.print-head h2 {
		margin: 0;
		font-size: 16px;
	}
	.print-head p {
		margin: 2px 0 0;
		font-size: 12px;
	}
	/* 印出來：只印標題列和表格，欄位跟著紙寬縮（人多時字可以拆行），不印篩選、按鈕和明細 */
	@media print {
		.filters,
		.detail {
			display: none;
		}
		.print-head {
			display: block;
		}
		.scroll {
			overflow: visible;
		}
		tr > th:first-child,
		tr > :last-child {
			position: static;
			box-shadow: none;
		}
		table {
			width: 100%;
		}
		th,
		thead th,
		td,
		td:has(.cell) {
			padding: 2px;
			font-size: 9px;
			white-space: normal;
			word-break: break-all;
		}
		.cell {
			min-width: 0;
			padding: 0;
			font-size: 9px;
			white-space: normal;
		}
		td strong {
			font-size: 11px;
		}
		td small {
			font-size: 8px;
		}
		/* 字可以拆行的只有名字：「61%」「28 次」各自不拆（U96），兩個中間可以換行 */
		td strong,
		td small {
			white-space: nowrap;
		}
	}
</style>
