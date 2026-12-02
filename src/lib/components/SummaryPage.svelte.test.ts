// 總表：放一個帶好紀錄的 session 進去，點按鈕、格子，讀畫面和 session 的流程。
// 篩選、顏色、明細的基本行為在整頁測試（routes/practice.svelte.test.ts 的「練習：總表」）。
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import { printPage } from '#lib/print.js';
import { localStorageKey } from '#lib/paraglide/runtime.js';
import { recordAttempt, recordRunThrough, type Flow } from '#lib/core';
import { flowOf, ratedSample } from '#lib/test-flows.js';
import { testEditor } from '#lib/test-fakes.js';
import TestSession from '#lib/TestSession.svelte';
import SummaryPage from './SummaryPage.svelte';

// jsdom 沒有列印：換成假的列印接口，看有沒有叫到。
vi.mock('#lib/print.js', () => ({ printPage: vi.fn() }));

const DATE = '2026-11-04';

/**
 * ratedSample()（Lib 三個環節，第 1 組、第 2 組；騰翻一個環節，小美、小A）加上 11/4 的紀錄：
 * Lib 第 1 組分段練 ✓✓△；全上兩次（r1：第 1 組 ✓✓✓、小美 ✓；r2：第 1 組 ✓✗、小美 ✗）。
 */
function sampleFlow(): Flow {
	let flow = flowOf(
		recordAttempt(ratedSample(), 'x1', { date: DATE, who: 'g1', practice: 'drill', whole: true, marks: { p1: '✓', p2: '✓', p3: '△' } })
	);
	const tumbling = flow.actions[1].successRate!.phases[0].id;
	flow = flowOf(
		recordRunThrough(flow, DATE, 1794036000000, [
			{ actionId: 'x1', who: 'g1', marks: { p1: '✓', p2: '✓', p3: '✓' } },
			{ actionId: 'x2', who: 'm1', marks: { [tumbling]: '✓' } }
		])
	);
	return flowOf(
		recordRunThrough(flow, DATE, 1794036000000, [
			{ actionId: 'x1', who: 'g1', marks: { p1: '✓', p2: '✗' } },
			{ actionId: 'x2', who: 'm1', marks: { [tumbling]: '✗' } }
		])
	);
}

function setup(flow = sampleFlow()) {
	const { editor, session } = testEditor(flow);
	render(TestSession, { props: { editor, component: SummaryPage, props: { date: DATE } } });
	return session;
}

/** 一個動作那一塊的表：每一列的格子（字擠成一行）。 */
const blockRows = (label: string) =>
	within(within(screen.getByRole('region', { name: label })).getByRole('table'))
		.getAllByRole('row')
		.map((row) => Array.from(row.children).map((c) => c.textContent?.replace(/\s+/g, ' ').trim() ?? ''));

describe('總表', () => {
	it('「刪掉上一次全上」：整次拿掉這天最後存的全上，寫出刪了第幾次；按「救回」放回去', async () => {
		const session = setup();
		const runs = () => session.flow!.actions.flatMap((a) => a.successRate!.records.filter((r) => r.runThroughId === 'r2'));
		expect(runs()).toHaveLength(2);
		expect(blockRows('技巧·Lib')[1]).toEqual(['上法', '100% 3 次', '—', '100% 3 次']);

		await fireEvent.click(screen.getByRole('button', { name: '刪掉上一次全上' }));
		expect(runs()).toEqual([]);
		expect(blockRows('技巧·Lib')[1]).toEqual(['上法', '100% 2 次', '—', '100% 2 次']);
		expect(screen.getByRole('status').textContent).toContain('已刪掉第 2 次全上');
		expect(session.canUndo).toBe(false);

		await fireEvent.click(screen.getByRole('button', { name: '救回' }));
		expect(runs()).toHaveLength(2);
		expect(screen.getByRole('status').textContent).toBe('已救回');
	});

	it('按「列印」叫出列印；記全上的表上也有「列印」', async () => {
		vi.mocked(printPage).mockClear();
		setup();
		await fireEvent.click(screen.getByRole('button', { name: '列印' }));
		expect(printPage).toHaveBeenCalledOnce();

		await fireEvent.click(screen.getByRole('button', { name: '＋ 記一次全上' }));
		await fireEvent.click(screen.getByRole('button', { name: '列印' }));
		expect(printPage).toHaveBeenCalledTimes(2);
	});

	it('顏色有圖例，跟格子同一個門檻：剛好 75% 是黃色，紅色寫「不到 75%」（B31）；「最近 7 天」寫出是哪幾天', () => {
		setup();
		const legend = within(screen.getByRole('list', { name: '顏色' }));
		expect(legend.getAllByRole('listitem').map((li) => li.textContent?.trim())).toEqual([
			'90% 以上',
			'75–89%',
			'不到 75%',
			'— 沒有紀錄'
		]);
		// 騰翻小美再記兩次 ✓：4 次成功 3 次，剛好 75%。圖例上跟這格同色的那一項，寫的範圍要包含 75%
		const flow = sampleFlow();
		const tumbling = flow.actions[1].successRate!;
		for (const [i, mark] of (['✓', '✓'] as const).entries())
			tumbling.records.push({ id: `t${i}`, date: DATE, who: 'm1', practice: 'drill', whole: true, marks: { [tumbling.phases[0].id]: mark } });
		cleanup();
		setup(flow);
		const [, cell] = within(screen.getByRole('region', { name: '騰翻' })).getAllByRole('row')[1].children;
		expect(cell.textContent?.replace(/\s+/g, ' ').trim()).toBe('75% 4 次');
		const range = within(screen.getByRole('list', { name: '顏色' }))
			.getAllByRole('listitem')
			.find((li) => li.querySelector(`.${cell.className.split(' ')[0]}`));
		expect(range?.textContent?.trim()).toBe('75–89%');
		expect(within(screen.getByRole('group', { name: '期間' })).getByRole('button', { name: /^最近 7 天/ }).textContent).toBe(
			'最近 7 天（10/29–11/4）'
		);
	});

	it('印出來有標題列：流程名字，日期和篩選（期間、練法、大字看），跟著篩選變（U20）', async () => {
		setup();
		expect(screen.getByRole('heading', { name: '測試　總表' })).toBeTruthy();
		// 畫面上的全形空白，比對時當成一般空白
		expect(screen.getByText('日期 2026-11-04 期間：11/4 練法：全部 大字看：成功率')).toBeTruthy();
		await fireEvent.click(screen.getByRole('button', { name: /^最近 7 天/ }));
		await fireEvent.click(screen.getByRole('button', { name: '只看全上' }));
		await fireEvent.click(screen.getByRole('button', { name: '完成率' }));
		expect(screen.getByText('日期 2026-11-04 期間：最近 7 天（10/29–11/4） 練法：只看全上 大字看：完成率')).toBeTruthy();
	});

	it('只有一個環節的動作：不重複顯示「整次」那一列', () => {
		setup();
		expect(blockRows('騰翻')).toEqual([
			['環節', '小美', '小A', '合計'],
			['翻法 騰翻', '50% 2 次', '—', '50% 2 次']
		]);
		expect(blockRows('技巧·Lib').at(-1)?.[0]).toBe('整次');
	});

	it('「整次」的格子也能點：明細列出整個做的每一次，全上的有標出來', async () => {
		setup();
		await fireEvent.click(screen.getByRole('button', { name: /^第 1 組 小美 整次 / }));
		const detail = within(screen.getByRole('complementary', { name: '明細' }));
		expect(detail.getByRole('heading').textContent).toBe('第 1 組 小美 整次');
		const days = detail.getAllByRole('listitem').filter((li) => li.querySelector('time'));
		expect(days.map((li) => li.textContent?.replace(/\s+/g, ''))).toEqual(['2026-11-04✓✓△✓✓✓全上✓✗·全上']);
	});

	it('「整次」明細：舊的一次碰到後來才加的環節寫「—」，滑鼠移上去說「這次還沒有這個環節」（N28）', async () => {
		const flow = sampleFlow();
		flow.actions[0].successRate!.records.push({ id: 't9', date: DATE, who: 'g1', practice: 'drill', whole: true, marks: { p1: '✓', p2: '✓' } });
		setup(flow);
		await fireEvent.click(screen.getByRole('button', { name: /^第 1 組 小美 整次 / }));
		const marks = within(screen.getByRole('complementary', { name: '明細' })).getAllByRole('listitem');
		const old = marks.find((li) => li.textContent === '✓✓—')!;
		expect(old.title).toContain('這次還沒有這個環節');
		expect(marks.find((li) => li.textContent === '✓✓△')!.title).toBe('');
	});
});

/** sampleFlow() 換成英文名字（教練取的名字不算進「畫面上沒有中文」）。 */
function asciiFlow(): Flow {
	const flow = sampleFlow();
	const names: Record<string, string> = { m1: 'Amy', m2: 'Ben', m3: 'Cal', m4: 'Dee' };
	return {
		...flow,
		name: 'Test',
		members: flow.members.map((m) => ({ ...m, name: names[m.id] })),
		actions: flow.actions.map((a) => ({
			...a,
			successRate: a.successRate && { ...a.successRate, phases: a.successRate.phases.map((p) => ({ ...p, name: p.name && 'Pass' })) }
		}))
	};
}

describe('總表：英文', () => {
	it('篩選、圖例、表、明細、記全上的表都照英文寫，沒有中文字', async () => {
		localStorage.setItem(localStorageKey, 'en');
		const session = setup(asciiFlow());
		const han = /\p{Script=Han}/u;
		await fireEvent.click(screen.getByRole('button', { name: 'Completion rate' }));
		const lib = screen.getAllByRole('region')[0].getAttribute('aria-label')!;
		expect(blockRows(lib).at(-1)?.[0]).toBe('All-phase hit rate');
		expect(blockRows(lib)[1]).toEqual(['Load', '100% 3 reps', '—', '100% 3 reps']);
		await fireEvent.click(screen.getAllByRole('button', { name: / All phases / })[0]);
		expect(within(screen.getByRole('complementary', { name: 'Details' })).getAllByText('Full out')).toHaveLength(2);
		expect(document.body.innerHTML).not.toMatch(han);

		await fireEvent.click(screen.getByRole('button', { name: '+ Record a full out' }));
		expect(document.body.innerHTML).not.toMatch(han);
		await fireEvent.click(screen.getByRole('button', { name: 'Save full out' }));
		expect(session.notice).toBe('Full out saved');
	});
});
