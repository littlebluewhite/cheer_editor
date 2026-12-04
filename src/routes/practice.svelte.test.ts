// 頁面：練習畫面的「記錄」頁（記分段練）。流程在核心裡做好，放一個帶著它的 session 進頁面，再讀 session 的流程。
// 卡片、全上表、記錄頁的規則在元件測試（AttemptCard、RunThroughSheet、RecordPage），這裡關於它們的只留接線：進練習、進記錄頁。
// 之後的票（每天的表、總表…）可以在這個檔再加 describe，用一樣的 practiceFlow() 和小工具。
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import {
	addSegment,
	loadSegmentAudio,
	readFlowFile,
	recordAttempt,
	writeFlowFile,
	type Flow,
	type Mark,
	type NewAttempt
} from '#lib/core';
import { flowOf, pyramidSample } from '#lib/test-flows.js';
import { createFakeEngine } from '#lib/audio/fake-engine.js';
import { editorPage, fakeTabs, fromMenu, manualFrames, openFile, practiceFlow, flush, testEditor } from '#lib/test-fakes.js';
import { localDate } from '#lib/local-date.js';
import Page from './+page.svelte';

// 畫面送的每一步都帶亂數的步驟 id，新東西的 id 是亂數（ADR 0014）。這個檔的測試照舊用編號的 id（m1、x1…）找東西，
// 所以不算步驟 id：新東西照舊發下一個編號。亂數的 id 在核心測試（commands、flow-file）和 ask-ids.test.ts 測。
vi.mock('#lib/core/ids.js', async (load) => ({
	...(await load<typeof import('#lib/core/ids.js')>()),
	inStep: <R>(_stepId: string, run: () => R) => run()
}));

// jsdom 沒有 scrollIntoView。
Element.prototype.scrollIntoView = () => {};

/** 開編輯頁、放 practiceFlow()、切到練習。回傳 session 和存下來的檔。 */
async function practice() {
	const page = editorPage(practiceFlow());
	render(Page, page.props);
	await toPractice();
	return page;
}

const toPractice = () => fireEvent.click(screen.getByRole('button', { name: '練習' }));
const toArrange = () => fireEvent.click(screen.getByRole('button', { name: '編排' }));
/** 左邊清單裡的動作（名字開頭，後面跟著記了幾次）。 */
const pickAction = (label: string) => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${label}`) }));
/** 一組（或一個人）的卡。 */
const card = (who: string) => within(screen.getByRole('region', { name: who }));
/** 點卡上一個環節的記號：mark 是成功、小失誤、失敗。 */
const tap = (who: string, phase: string, mark: '成功' | '小失誤' | '失敗') =>
	fireEvent.click(screen.getByRole('button', { name: `${who} ${phase} ${mark}` }));
/** 卡片下面那一排：這天的每一次。 */
function dayRow(who: string): (string | undefined)[] {
	const list = card(who).queryByRole('list', { name: '這天的每一次' });
	return list ? within(list).getAllByRole('listitem').map((li) => li.textContent?.trim()) : [];
}
const disabled = (button: HTMLElement) => (button as HTMLButtonElement).disabled;
/** 按卡上的「存這一次」（「整個」模式點好才存）。 */
const save = (who: string) => fireEvent.click(card(who).getByRole('button', { name: '存這一次' }));

describe('練習：記錄頁記分段練', () => {
	it('從編排切到練習可以邊播邊記，播到下一個動作仍能補記上一個', async () => {
		const engine = createFakeEngine();
		const frames = manualFrames();
		const flow = flowOf(loadSegmentAudio(practiceFlow(), 's1', 'practice.mp3'));
		const { props, editor } = editorPage(flow, { createEngine: () => engine, nextFrame: frames.nextFrame });
		editor.playback.setRange(3.2, 9.6);
		editor.playback.setRate(0.5);
		editor.playback.setMetronome(true);
		render(Page, props);
		await fireEvent.click(screen.getByRole('button', { name: '播放' }));
		const startedAt = engine.clips[0].when;
		const playClip = vi.spyOn(engine, 'playClip');
		const stopAll = vi.spyOn(engine, 'stopAll');
		await toPractice();
		engine.time = engine.audible = startedAt + 6.4;
		frames.step();
		await flush();
		expect(screen.getByLabelText('目前位置').textContent).toBe('音樂 1 3-1');
		expect(screen.getByText('第 1 次 / ∞')).toBeTruthy();
		const who = '第 1 組 小美';
		await tap(who, '下法', '小失誤');
		await fireEvent.click(card(who).getByRole('button', { name: '全部 ✓ 存' }));
		expect(dayRow(who)).toEqual(['✓✓△']);
		await toArrange();
		expect((screen.getByLabelText('節拍器') as HTMLInputElement).checked).toBe(true);
		expect((screen.getByLabelText('重複') as HTMLInputElement).checked).toBe(true);
		expect((screen.getByLabelText('播放速度') as HTMLSelectElement).value).toBe('0.5');
		await toPractice();
		expect(playClip).not.toHaveBeenCalled();
		expect(stopAll).not.toHaveBeenCalled();
		await fireEvent.click(screen.getByRole('button', { name: '暫停' }));
		expect(engine.clips).toEqual([]);
		await fireEvent.click(screen.getByRole('button', { name: '播放' }));
		expect(engine.clips).toHaveLength(1);
	});

	it('開另一個檔：點了還沒存的記號不帶過去', async () => {
		await practice();
		await tap('第 1 組 小美', '上法', '成功');
		const pressed = () => screen.getByRole('button', { name: '第 1 組 小美 上法 成功' }).getAttribute('aria-pressed');
		expect(pressed()).toBe('true');
		await openFile(writeFlowFile(practiceFlow(), {}));
		// 開檔回到編排（#218），再切回練習看
		await toPractice();
		expect(pressed()).toBe('false');
	});

	it('點到一半就換到編排再回來：點了的記號還在，接著點完一起存', async () => {
		await practice();
		const who = '第 1 組 小美';
		await tap(who, '上法', '成功');
		await tap(who, '中段', '成功');
		await toArrange();
		await toPractice();
		await tap(who, '下法', '成功');
		await save(who);
		expect(dayRow(who)).toEqual(['✓✓✓']);
	});

	it('點了 △ 再按「全部 ✓ 存」：△ 照點的存，空著的補 ✓', async () => {
		await practice();
		const who = '第 1 組 小美';
		await tap(who, '中段', '小失誤');
		await fireEvent.click(card(who).getByRole('button', { name: '全部 ✓ 存' }));
		expect(dayRow(who)).toEqual(['✓△✓']);
	});

	it('點了還沒存的記號：換動作、切總表再回來還在，卡片標「還沒存」；存了就不標', async () => {
		await practice();
		const who = '第 1 組 小美';
		const pressed = () => screen.getByRole('button', { name: `${who} 上法 小失誤` }).getAttribute('aria-pressed');
		expect(card(who).queryByText('還沒存')).toBeNull();
		await tap(who, '上法', '小失誤');
		expect(card(who).getByText('還沒存')).toBeTruthy();

		await pickAction('騰翻');
		await pickAction('技巧·Lib');
		expect(pressed()).toBe('true');
		expect(card(who).getByText('還沒存')).toBeTruthy();

		await fireEvent.click(screen.getByRole('button', { name: '總表' }));
		await fireEvent.click(screen.getByRole('button', { name: '記錄' }));
		expect(pressed()).toBe('true');

		await tap(who, '中段', '成功');
		await tap(who, '下法', '成功');
		await save(who);
		expect(dayRow(who)).toEqual(['△✓✓']);
		expect(card(who).queryByText('還沒存')).toBeNull();
	});

	it('點了還沒存的記號、那個環節在編排刪掉了：記號拿掉，照樣存得下來', async () => {
		const { session } = await practice();
		const who = '第 1 組 小美';
		await tap(who, '上法', '成功');
		await tap(who, '中段', '小失誤');
		await toArrange();
		session.ask.send({ name: 'deletePhase', args: ['x1', 'p2'], options: { confirmed: true } });
		await toPractice();
		await save(who);
		expect(screen.queryByRole('alert')).toBeNull();
		expect(dayRow(who)).toEqual(['✓·']);

		await tap(who, '上法', '成功');
		await toArrange();
		session.ask.send({ name: 'deletePhase', args: ['x1', 'p1'], options: { confirmed: true } });
		await toPractice();
		expect(card(who).queryByText('還沒存')).toBeNull();
	});

	it('點了還沒存的記號只在那一天：換日期就不見，換回來還在', async () => {
		await practice();
		const who = '第 1 組 小美';
		const pressed = () => screen.getByRole('button', { name: `${who} 上法 成功` }).getAttribute('aria-pressed');
		await tap(who, '上法', '成功');
		await fireEvent.change(screen.getByLabelText('日期'), { target: { value: '2026-11-04' } });
		expect(pressed()).toBe('false');
		expect(card(who).queryByText('還沒存')).toBeNull();
		await fireEvent.change(screen.getByLabelText('日期'), { target: { value: localDate() } });
		expect(pressed()).toBe('true');
	});

	it('點了還沒存的記號、別天改成只練別的環節：回來點完要練的環節，沒選的環節的記號不存', async () => {
		await practice();
		const who = '第 1 組 小美';
		await tap(who, '上法', '成功');
		await fireEvent.change(screen.getByLabelText('日期'), { target: { value: '2026-11-04' } });
		await fireEvent.click(card(who).getByRole('radio', { name: '只練幾個環節' }));
		await fireEvent.click(card(who).getByRole('checkbox', { name: '中段' }));
		await fireEvent.click(card(who).getByRole('checkbox', { name: '下法' }));
		await fireEvent.change(screen.getByLabelText('日期'), { target: { value: localDate() } });
		await tap(who, '中段', '成功');
		await tap(who, '下法', '成功');
		expect(dayRow(who)).toEqual(['·✓✓']);
	});

	it('「只練幾個環節」切到總表、編排再回來還是它', async () => {
		await practice();
		const who = '第 1 組 小美';
		const partial = () => (card(who).getByRole('radio', { name: '只練幾個環節' }) as HTMLInputElement).checked;
		await fireEvent.click(card(who).getByRole('radio', { name: '只練幾個環節' }));
		await fireEvent.click(screen.getByRole('button', { name: '總表' }));
		await fireEvent.click(screen.getByRole('button', { name: '記錄' }));
		expect(partial()).toBe(true);
		await toArrange();
		await toPractice();
		expect(partial()).toBe(true);
	});

	it('存檔再打開，紀錄還在；日期是今天', async () => {
		const { saves } = await practice();
		await tap('第 1 組 小美', '上法', '成功');
		await tap('第 1 組 小美', '中段', '成功');
		await tap('第 1 組 小美', '下法', '小失誤');
		await save('第 1 組 小美');

		await fireEvent.keyDown(window, { key: 's', ctrlKey: true });
		await flush();
		const r = readFlowFile(saves[0]);
		if (r.kind !== 'ok') throw new Error(r.message);
		const flow = r.flow;
		expect(flow.actions[0].successRate?.records).toEqual([
			{ id: 't1', date: localDate(), who: 'g1', practice: 'drill', whole: true, marks: { p1: '✓', p2: '✓', p3: '△' } }
		]);

		await openFile(saves[0]);
		await toPractice();
		expect(dayRow('第 1 組 小美')).toEqual(['✓✓△']);
	});

	it('練習時開檔、存檔照舊，提示也看得到', async () => {
		await practice();
		await openFile(new TextEncoder().encode('不是 zip'));
		expect(screen.getByRole('status').textContent).toBe('打不開「練習用.zip」：檔案壞掉了，或不是這個編輯器存的流程檔；目前的流程沒有動到');
	});

	it('日期可以改（練完補打），記在那一天；切到編排再回來還在', async () => {
		const { session } = await practice();
		await tap('第 1 組 小美', '上法', '失敗');
		await save('第 1 組 小美');
		const date = () => screen.getByLabelText('日期') as HTMLInputElement;
		expect(date().value).toBe(localDate());

		await fireEvent.change(date(), { target: { value: '2026-11-01' } });
		expect(dayRow('第 1 組 小美')).toEqual([]);
		await tap('第 1 組 小美', '上法', '成功');
		await tap('第 1 組 小美', '中段', '失敗');
		await save('第 1 組 小美');
		await toArrange();
		await toPractice();
		expect(date().value).toBe('2026-11-01');
		expect(dayRow('第 1 組 小美')).toEqual(['✓✗·']);

		const flow = session.flow!;
		expect(flow.actions[0].successRate?.records.map((r) => r.date)).toEqual([localDate(), '2026-11-01']);
	});
});

describe('練習：存好的提示', () => {
	it('「已記下 小A ✗」還在時換了日期、換了動作，按「刪掉」照樣刪那一次，寫出刪了哪一次（U108）', async () => {
		const { session } = await practice();
		await pickAction('騰翻');
		await tap('小A', '翻法 騰翻', '失敗');
		await fireEvent.change(screen.getByLabelText('日期') as HTMLInputElement, { target: { value: '2026-11-01' } });
		await pickAction('技巧·Lib');
		await fireEvent.click(screen.getByRole('button', { name: '刪掉' }));
		expect(session.flow!.actions.find((a) => a.id === 'x3')!.successRate!.records).toEqual([]);
		expect(screen.getByRole('status').textContent).toBe('已刪掉 ✗（第 1 次）');
	});
});

describe('練習：紀錄不進復原', () => {
	/** 在編排幫拋投的拍點格子選 2-1 到 2-4 加環節「拋法 拋投」（復原紀錄多一步），再切到練習。 */
	async function withOneStep() {
		render(Page, editorPage(practiceFlow()).props);
		await fireEvent.click(document.querySelector('[data-lane="m3"] [data-action-id="x2"]')!);
		const grid = within(screen.getByRole('group', { name: '拍點' }));
		await fireEvent.click(grid.getByRole('button', { name: '2-1' }));
		await fireEvent.click(grid.getByRole('button', { name: '2-4' }), { shiftKey: true });
		const phase = within(within(screen.getByRole('dialog', { name: '拍點小窗' })).getByRole('group', { name: '環節' }));
		expect(phase.getByLabelText('環節的種類').textContent).toBe('拋法');
		await fireEvent.input(phase.getByRole('textbox', { name: '環節的名字' }), { target: { value: '拋投' } });
		await fireEvent.click(phase.getByRole('button', { name: '加入環節' }));
		await toPractice();
	}
	const listed = () =>
		within(screen.getByRole('list', { name: '記成功率的動作' }))
			.getAllByRole('button')
			.map((b) => b.querySelector('.name')?.textContent?.trim());

	it('練習畫面沒有復原、重做：按鈕不在，⌘Z／Ctrl+Z 不會退掉看不到的編排修改', async () => {
		await withOneStep();
		await tap('第 1 組 小美', '上法', '成功');
		expect(screen.queryByRole('button', { name: '復原' })).toBeNull();
		expect(screen.queryByRole('button', { name: '重做' })).toBeNull();
		await fireEvent.keyDown(window, { key: 'z', metaKey: true });
		await fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
		expect(listed()).toEqual(['技巧·Lib', '拋投', '騰翻']);
		await toArrange();
		expect(disabled(screen.getByRole('button', { name: '復原' }))).toBe(false);
	});

	it('記了之後回編排按復原：編排回到上一步，紀錄還在；重做也一樣', async () => {
		await withOneStep();
		expect(listed()).toEqual(['技巧·Lib', '拋投', '騰翻']);
		await tap('第 1 組 小美', '上法', '成功');
		await tap('第 1 組 小美', '中段', '成功');
		await tap('第 1 組 小美', '下法', '小失誤');
		await save('第 1 組 小美');

		await toArrange();
		await fireEvent.click(screen.getByRole('button', { name: '復原' }));
		await toPractice();
		expect(listed()).toEqual(['技巧·Lib', '騰翻']);
		expect(dayRow('第 1 組 小美')).toEqual(['✓✓△']);

		await toArrange();
		await fireEvent.click(screen.getByRole('button', { name: '重做' }));
		await toPractice();
		expect(listed()).toEqual(['技巧·Lib', '拋投', '騰翻']);
		expect(dayRow('第 1 組 小美')).toEqual(['✓✓△']);
	});

	it('記一次、刪掉上一次不算一步：不推進復原紀錄，也不清掉重做', async () => {
		await withOneStep();
		await toArrange();
		await fireEvent.click(screen.getByRole('button', { name: '復原' }));
		expect(disabled(screen.getByRole('button', { name: '復原' }))).toBe(true);
		await toPractice();
		await tap('第 1 組 小美', '上法', '失敗');
		await save('第 1 組 小美');
		await fireEvent.click(card('第 1 組 小美').getByRole('button', { name: '刪掉上一次' }));
		await fireEvent.click(screen.getByRole('button', { name: '救回' }));
		await fireEvent.click(card('第 1 組 小美').getByRole('button', { name: '刪掉上一次' }));
		await tap('第 1 組 小美', '上法', '失敗');
		await save('第 1 組 小美');
		await toArrange();
		expect(disabled(screen.getByRole('button', { name: '復原' }))).toBe(true);
		expect(disabled(screen.getByRole('button', { name: '重做' }))).toBe(false);
		await fireEvent.keyDown(window, { key: 'z', ctrlKey: true, shiftKey: true });
		await toPractice();
		expect(listed()).toEqual(['技巧·Lib', '拋投', '騰翻']);
		expect(dayRow('第 1 組 小美')).toEqual(['✗··']);
	});

	it('練習時按 Delete 不會刪掉編排裡選到的動作', async () => {
		render(Page, editorPage(practiceFlow()).props);
		await fireEvent.click(document.querySelector('[data-lane="m1"] [data-action-id="x1"]')!);
		await toPractice();
		await fireEvent.keyDown(window, { key: 'Delete' });
		await fireEvent.keyDown(window, { key: 'Backspace' });
		expect(listed()).toEqual(['技巧·Lib', '騰翻']);
		await toArrange();
		expect(document.querySelector('[data-lane="m1"] [data-action-id="x1"]')).not.toBeNull();
	});
});

describe('練習：每天的表和最弱的環節', () => {
	/** 每天的表：每一列的格子（字擠成一行）。 */
	function tableRows(): string[][] {
		const table = screen.getByRole('table', { name: '每天的成功率' });
		return within(table)
			.getAllByRole('row')
			.map((row) => Array.from(row.children).map((c) => c.textContent?.replace(/\s+/g, ' ').trim() ?? ''));
	}
	/** 第 1 組記 ✓✓△、✓✗·、✓✓✓。 */
	async function threeAttempts() {
		const who = '第 1 組 小美';
		await tap(who, '上法', '成功');
		await tap(who, '中段', '成功');
		await tap(who, '下法', '小失誤');
		await save(who);
		await tap(who, '上法', '成功');
		await tap(who, '中段', '失敗');
		await save(who);
		await tap(who, '上法', '成功');
		await tap(who, '中段', '成功');
		await tap(who, '下法', '成功');
		await save(who);
	}

	it('只有一個環節：不放「整次」那一欄，不會兩欄一樣的數字（T20）', async () => {
		await practice();
		await pickAction('騰翻');
		await fireEvent.click(screen.getByRole('button', { name: /^小美 .* 成功$/ }));
		expect(tableRows()[0]).toEqual(['日期', '翻法 騰翻']);
		expect(tableRows()[1]).toEqual([localDate(), '100% 完成率 100%・1 次']);
	});

	it('記三次後：今天那一列上法 100%、中段 67%、下法 50%（完成率 100%，2 次），整次 33%；左邊寫最弱的環節', async () => {
		await practice();
		await threeAttempts();
		expect(tableRows()).toEqual([
			['日期', '上法', '中段', '下法', '整次'],
			[localDate(), '100% 完成率 100%・3 次', '67% 完成率 67%・3 次', '50% 完成率 100%・2 次', '33% 3 次'],
			['合計', '100% 完成率 100%・3 次', '67% 完成率 67%・3 次', '50% 完成率 100%・2 次', '33% 3 次']
		]);
		const list = within(screen.getByRole('list', { name: '記成功率的動作' }));
		expect(list.getByRole('button', { name: /^技巧·Lib/ }).textContent).toContain('最弱：下法 50%');
		expect(list.getByRole('button', { name: /^騰翻/ }).textContent).not.toContain('最弱');
	});

	it('沒有紀錄的格子寫「—」；可以只看某一組', async () => {
		await practice();
		expect(tableRows()).toEqual([
			['日期', '上法', '中段', '下法', '整次'],
			['合計', '—', '—', '—', '—']
		]);
		await threeAttempts();
		await tap('第 2 組 小芳', '上法', '失敗');
		await save('第 2 組 小芳');

		const pick = screen.getByLabelText('看哪一組') as HTMLSelectElement;
		expect(Array.from(pick.options).map((o) => o.text)).toEqual(['全部', '第 1 組 小美', '第 2 組 小芳']);
		expect(tableRows()[1].slice(1, 2)).toEqual(['75% 完成率 75%・4 次']);

		await fireEvent.change(pick, { target: { value: 'g2' } });
		expect(tableRows()).toEqual([
			['日期', '上法', '中段', '下法', '整次'],
			[localDate(), '0% 完成率 0%・1 次', '—', '—', '0% 1 次'],
			['合計', '0% 完成率 0%・1 次', '—', '—', '0% 1 次']
		]);
	});

	it('騰翻的動作：可以只看某一個人', async () => {
		await practice();
		await pickAction('騰翻');
		await tap('小A', '翻法 騰翻', '成功');
		const pick = screen.getByLabelText('看哪一個人') as HTMLSelectElement;
		expect(Array.from(pick.options).map((o) => o.text)).toEqual(['全部', '小美', '小A']);
		await fireEvent.change(pick, { target: { value: 'm1' } });
		expect(tableRows().at(-1)).toEqual(['合計', '—']);
	});
});

describe('練習：總表', () => {
	/** 一次寫成 '✓✓✗'（照上法、中段、下法；Lib 的環節是 p1 p2 p3）。 */
	function lib(text: string, more: Partial<NewAttempt> = {}): NewAttempt {
		const marks: Record<string, Mark> = {};
		[...text].forEach((m, i) => {
			if (m !== '·') marks[`p${i + 1}`] = m as Mark;
		});
		return { date: '2026-11-04', who: 'g1', practice: 'drill', whole: true, marks, ...more };
	}
	/**
	 * practiceFlow() 加上紀錄：
	 * Lib 第 2 組 11/4 分段練 ✓✓✓ ×3、✓✓✗ ×2（下法 60%）；第 1 組 11/4 全上 ✓✓△、11/1 分段練 ✗··。
	 * 騰翻 小美 11/4 ✓。
	 */
	function summaryFlow(): Flow {
		let flow = practiceFlow();
		const attempts = [
			...['✓✓✓', '✓✓✓', '✓✓✓', '✓✓✗', '✓✓✗'].map((t) => lib(t, { who: 'g2' })),
			lib('✓✓△', { practice: 'runThrough', runThroughId: 'r1' }),
			lib('✗··', { date: '2026-11-01' })
		];
		for (const a of attempts) flow = flowOf(recordAttempt(flow, 'x1', a));
		const tumbling = flow.actions.find((a) => a.id === 'x3')!.successRate!.phases[0].id;
		const marks = { [tumbling]: '✓' as const };
		return flowOf(recordAttempt(flow, 'x3', { date: '2026-11-04', who: 'm1', practice: 'drill', whole: true, marks }));
	}

	/** 開 summaryFlow()、切到練習、日期改成 2026-11-04、切到總表。 */
	async function summary(adapters: Parameters<typeof editorPage>[1] = {}) {
		const page = editorPage(summaryFlow(), adapters);
		render(Page, page.props);
		await toPractice();
		await fireEvent.change(screen.getByLabelText('日期'), { target: { value: '2026-11-04' } });
		await fireEvent.click(screen.getByRole('button', { name: '總表' }));
		return page;
	}

	/** 一個動作那一塊的表：每一列的格子（字擠成一行）。 */
	function blockCells(label: string): Element[][] {
		const table = within(screen.getByRole('region', { name: label })).getByRole('table');
		return within(table)
			.getAllByRole('row')
			.map((row) => Array.from(row.children));
	}
	const blockRows = (label: string) => blockCells(label).map((row) => row.map((c) => c.textContent?.replace(/\s+/g, ' ').trim() ?? ''));
	/** 格子的顏色（class 是 good、fair、poor；沒有紀錄沒有）。 */
	const band = (label: string, row: number, col: number) =>
		['good', 'fair', 'poor'].find((b) => blockCells(label)[row][col].classList.contains(b)) ?? null;
	const cell = (who: string, phase: string) => screen.getByRole('button', { name: new RegExp(`^${who} ${phase} `) });
	const filter = (group: string, option: string) =>
		fireEvent.click(within(screen.getByRole('group', { name: group })).getByRole('button', { name: option }));

	it('每個有記成功率的動作一塊，照流程順序；一列一個環節加整次（只有一個環節不加），一欄一組（小字列出全組）加合計', async () => {
		await summary();
		const blocks = screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'));
		expect(blocks.filter((b) => b !== '練習')).toEqual(['技巧·Lib', '騰翻']);
		expect(blockRows('技巧·Lib')).toEqual([
			['環節', '第 1 組 小美 小美・小A', '第 2 組 小芳 小芳・小B', '合計'],
			['上法', '100% 1 次', '100% 5 次', '100% 6 次'],
			['中段', '100% 1 次', '100% 5 次', '100% 6 次'],
			['下法', '0% 1 次', '60% 5 次', '50% 6 次'],
			['整次', '0% 1 次', '60% 5 次', '50% 6 次']
		]);
		expect(blockRows('騰翻')).toEqual([
			['環節', '小美', '小A', '合計'],
			['翻法 騰翻', '100% 1 次', '—', '100% 1 次']
		]);
	});

	it('格子的顏色：90% 以上綠、75–89% 黃、不到 75% 紅；沒有紀錄沒有顏色', async () => {
		await summary();
		expect(band('技巧·Lib', 3, 2)).toBe('poor'); // 第 2 組下法 60%
		expect(band('技巧·Lib', 1, 2)).toBe('good'); // 第 2 組上法 100%
		expect(band('技巧·Lib', 4, 3)).toBe('poor'); // 整次合計 50%
		expect(band('騰翻', 1, 2)).toBeNull(); // 小A 沒有紀錄
		await filter('期間', '全部');
		expect(blockRows('技巧·Lib')[1][3]).toBe('86% 7 次');
		expect(band('技巧·Lib', 1, 3)).toBe('fair');
	});

	it('換篩選，數字跟著變：期間、練法、大字看完成率', async () => {
		await summary();
		expect(blockRows('技巧·Lib')[1][1]).toBe('100% 1 次');
		await filter('期間', '最近 7 天（10/29–11/4）');
		expect(blockRows('技巧·Lib')[1][1]).toBe('50% 2 次');
		await filter('期間', '11/4');
		await filter('練法', '只看全上');
		expect(blockRows('技巧·Lib')[3]).toEqual(['下法', '0% 1 次', '—', '0% 1 次']);
		await filter('練法', '只看分段練');
		expect(blockRows('技巧·Lib')[3]).toEqual(['下法', '—', '60% 5 次', '60% 5 次']);
		await filter('練法', '全部');
		await filter('大字看', '完成率');
		expect(blockRows('技巧·Lib')[3]).toEqual(['下法', '100% 1 次', '60% 5 次', '67% 6 次']);
		// 整次一律是整次成功率：切到完成率時寫清楚
		expect(blockRows('技巧·Lib')[4]).toEqual(['整次成功率', '0% 1 次', '60% 5 次', '50% 6 次']);
		await filter('大字看', '成功率');
		expect(blockRows('技巧·Lib')[4][0]).toBe('整次');
	});

	it('期間的第一個選項寫出選的日期；選的是今天才寫「今天」', async () => {
		await summary();
		const options = () => within(screen.getByRole('group', { name: '期間' })).getAllByRole('button').map((b) => b.textContent?.trim());
		expect(options()).toEqual(['11/4', '最近 7 天（10/29–11/4）', '全部']);
		await fireEvent.click(screen.getByRole('button', { name: '記錄' }));
		await fireEvent.change(screen.getByLabelText('日期'), { target: { value: localDate() } });
		await fireEvent.click(screen.getByRole('button', { name: '總表' }));
		const [, m, d] = localDate().split('-').map(Number);
		expect(options()[0]).toBe(`今天 ${m}/${d}`);
	});

	it('明細照格子的篩選：11/4＋只看分段練，只列 11/4 分段練的那幾次', async () => {
		await summary();
		await filter('練法', '只看分段練');
		await fireEvent.click(cell('第 2 組 小芳', '下法'));
		const days = () =>
			within(screen.getByRole('complementary', { name: '明細' }))
				.getAllByRole('listitem')
				.filter((li) => li.querySelector('time'))
				.map((li) => li.textContent?.replace(/\s+/g, ''));
		expect(days()).toEqual(['2026-11-04✓✓✓✗✗']);
		// 第 1 組 11/4 只有全上：分段練沒有
		await fireEvent.click(cell('第 1 組 小美', '上法'));
		expect(within(screen.getByRole('complementary', { name: '明細' })).getByText('還沒有紀錄')).toBeTruthy();
		// 換篩選，打開著的明細跟著變
		await filter('期間', '全部');
		expect(days()).toEqual(['2026-11-01✗']);
	});

	it('點格子：右邊滑出這組、這個環節每天的每一次，全上的有標出來；可以關掉', async () => {
		await summary();
		await filter('期間', '全部');
		await fireEvent.click(cell('第 1 組 小美', '上法'));
		const detail = within(screen.getByRole('complementary', { name: '明細' }));
		expect(detail.getByRole('heading').textContent).toBe('第 1 組 小美 上法');
		const days = detail.getAllByRole('listitem').filter((li) => li.querySelector('time'));
		expect(days.map((li) => li.textContent?.replace(/\s+/g, ''))).toEqual(['2026-11-01✗', '2026-11-04✓全上']);

		await fireEvent.click(cell('第 2 組 小芳', '下法'));
		expect(within(screen.getByRole('complementary', { name: '明細' })).getByRole('heading').textContent).toBe('第 2 組 小芳 下法');

		await fireEvent.click(screen.getByRole('button', { name: '關閉' }));
		expect(screen.queryByRole('complementary', { name: '明細' })).toBeNull();
	});

	it('總表跟記錄共用日期', async () => {
		await summary();
		await fireEvent.click(screen.getByRole('button', { name: '記錄' }));
		expect((screen.getByLabelText('日期') as HTMLInputElement).value).toBe('2026-11-04');
	});

	describe('記一次全上', () => {
		/** 打開記全上的表。 */
		async function openSheet() {
			await summary();
			await fireEvent.click(screen.getByRole('button', { name: '＋ 記一次全上' }));
		}
		/** 表上一個動作的格子，一列一個環節（字擠成一行）。 */
		const sheetRows = (label: string) =>
			within(within(screen.getByRole('region', { name: '記一次全上' })).getByRole('region', { name: label }))
				.getAllByRole('row')
				.map((row) => Array.from(row.children).map((c) => c.textContent?.trim() ?? ''));
		/** 表上的一格（讀屏：誰 環節 記號）。 */
		const slot = (who: string, phase: string) =>
			within(screen.getByRole('region', { name: '記一次全上' })).getByRole('button', {
				name: new RegExp(`^${who} ${phase} `)
			});
		const tapSlot = async (who: string, phase: string, times = 1) => {
			for (let i = 0; i < times; i++) await fireEvent.click(slot(who, phase));
		};
		const stopped = (label: string) =>
			within(within(screen.getByRole('region', { name: '記一次全上' })).getByRole('region', { name: label })).getByRole(
				'button',
				{ name: '這個沒做' }
			);

		it('存這次全上：做到 Lib 就停了，Lib 第 2 組下法 ✗；總表只看全上多一次 ✗，騰翻沒有多；明細標著全上', async () => {
			await openSheet();
			await fireEvent.click(screen.getByRole('button', { name: '播放' }));
			await tapSlot('第 2 組 小芳', '下法', 2);
			await fireEvent.click(screen.getByRole('button', { name: '暫停' }));
			await fireEvent.click(stopped('騰翻'));
			await fireEvent.click(screen.getByRole('button', { name: '存這次全上' }));

			expect(screen.queryByRole('region', { name: '記一次全上' })).toBeNull();
			expect(screen.getByRole('status').textContent).toBe('已記下這次全上');
			await filter('練法', '只看全上');
			expect(blockRows('技巧·Lib')[3]).toEqual(['下法', '50% 2 次', '0% 1 次', '33% 3 次']);
			expect(blockRows('技巧·Lib')[4]).toEqual(['整次', '50% 2 次', '0% 1 次', '33% 3 次']);
			expect(blockRows('騰翻')[1]).toEqual(['翻法 騰翻', '—', '—', '—']);

			await fireEvent.click(cell('第 2 組 小芳', '下法'));
			const marks = within(screen.getByRole('complementary', { name: '明細' })).getAllByRole('listitem');
			expect(marks.filter((li) => li.classList.contains('run')).map((li) => li.textContent)).toEqual(['✗全上']);
		});

		it('改過格子按取消：先問，選「丟掉」什麼都不存', async () => {
			await openSheet();
			await tapSlot('第 2 組 小芳', '下法', 2);
			await fireEvent.click(screen.getByRole('button', { name: '取消' }));
			expect(screen.getByRole('region', { name: '記一次全上' })).toBeTruthy();
			await fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '丟掉' }));
			expect(screen.queryByRole('region', { name: '記一次全上' })).toBeNull();
			await filter('練法', '只看全上');
			expect(blockRows('技巧·Lib')[3]).toEqual(['下法', '0% 1 次', '—', '0% 1 次']);
			// 再打開是新的一張，每格又是 ✓。
			await fireEvent.click(screen.getByRole('button', { name: '＋ 記一次全上' }));
			expect(sheetRows('技巧·Lib')[3]).toEqual(['下法', '✓', '✓']);
		});

		it('記錄頁的全上表改過格子就切到「總表」或「編排」：跟按取消一樣先問；選「繼續記」表還在，選「丟掉」才切過去', async () => {
			await summary();
			await fireEvent.click(screen.getByRole('button', { name: '記錄' }));
			await fireEvent.click(screen.getByRole('button', { name: '＋ 記一次全上' }));
			await tapSlot('第 2 組 小芳', '下法');
			await fireEvent.click(screen.getByRole('button', { name: '總表' }));
			const confirm = within(screen.getByRole('alertdialog'));
			expect(confirm.getByText('改過的格子還沒存，要丟掉嗎？')).toBeTruthy();
			expect(screen.getByRole('button', { name: '記錄' }).getAttribute('aria-pressed')).toBe('true');
			await fireEvent.click(confirm.getByRole('button', { name: '繼續記' }));
			expect(slot('第 2 組 小芳', '下法').getAttribute('aria-label')).toBe('第 2 組 小芳 下法 小失誤');

			await toArrange();
			expect(screen.getByRole('button', { name: '練習' }).getAttribute('aria-pressed')).toBe('true');
			await fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '丟掉' }));
			expect(screen.getByRole('button', { name: '編排' }).getAttribute('aria-pressed')).toBe('true');
			await toPractice();
			expect(screen.queryByRole('region', { name: '記一次全上' })).toBeNull();
		});

		describe('改過格子就離開這支流程（回首頁、新建、開檔）：先問，丟掉才走（#445）', () => {
			/** 打開全上表、點一格。 */
			async function tapped() {
				await fireEvent.click(screen.getByRole('button', { name: '＋ 記一次全上' }));
				await tapSlot('第 2 組 小芳', '下法');
			}
			const gridAsk = () => within(screen.getByRole('alertdialog'));

			it('回首頁：先問；「繼續記」留在表上、格子還在；「丟掉」才回首頁', async () => {
				const page = await summary();
				await tapped();
				await fromMenu('回首頁');
				await flush();
				expect(gridAsk().getByText('改過的格子還沒存，要丟掉嗎？')).toBeTruthy();
				await fireEvent.click(gridAsk().getByRole('button', { name: '繼續記' }));
				await flush();
				expect(page.session.flow).not.toBeNull();
				expect(slot('第 2 組 小芳', '下法').getAttribute('aria-label')).toBe('第 2 組 小芳 下法 小失誤');

				await fromMenu('回首頁');
				await flush();
				await fireEvent.click(gridAsk().getByRole('button', { name: '丟掉' }));
				await flush();
				expect(page.session.flow).toBeNull();
			});

			it('新建、流程也改了沒存：先問格子，按「丟掉」再問存不存', async () => {
				const page = await summary();
				page.session.change(flowOf(addSegment(page.session.flow!, 'chant')));
				await tapped();
				await fromMenu('新建');
				await flush();
				expect(gridAsk().getByText('改過的格子還沒存，要丟掉嗎？')).toBeTruthy();
				await fireEvent.click(gridAsk().getByRole('button', { name: '丟掉' }));
				await flush();
				expect(page.session.flow).not.toBeNull();
				expect(gridAsk().getByRole('button', { name: '先存檔' })).toBeTruthy();
				await fireEvent.click(gridAsk().getByRole('button', { name: '不存了，繼續' }));
				await flush();
				expect(page.session.flow).toBeNull();
			});

			it('選單開別的流程檔、流程也改了沒存：先問格子；「繼續記」不開，「丟掉」再問存不存，「不存了，繼續」才開', async () => {
				const page = await summary();
				page.session.change(flowOf(addSegment(page.session.flow!, 'chant')));
				await tapped();
				const before = page.session.flow;
				await openFile(writeFlowFile(practiceFlow(), {}));
				expect(gridAsk().getByText('改過的格子還沒存，要丟掉嗎？')).toBeTruthy();
				await fireEvent.click(gridAsk().getByRole('button', { name: '繼續記' }));
				await flush();
				expect(page.session.flow).toBe(before);

				await openFile(writeFlowFile(practiceFlow(), {}));
				await fireEvent.click(gridAsk().getByRole('button', { name: '丟掉' }));
				await flush();
				expect(page.session.flow).toBe(before);
				await fireEvent.click(within(screen.getByRole('dialog', { name: /還沒存/ })).getByRole('button', { name: '不存了，繼續' }));
				await flush();
				expect(page.session.flow).not.toBe(before);
			});

			it('開別的流程檔、正在問格子：另一個分頁開同一個檔被擋；「繼續記」後打得開（#444）', async () => {
				const tabs = fakeTabs({ locks: true });
				await summary({ openTabChannel: tabs });
				await tapped();
				const bytes = writeFlowFile(practiceFlow(), {});
				const file = () => new File([bytes as Uint8Array<ArrayBuffer>], '練習用.zip');
				await openFile(bytes);
				await screen.findByRole('alertdialog');
				expect(gridAsk().getByText('改過的格子還沒存，要丟掉嗎？')).toBeTruthy();
				const other = testEditor(null, { openTabChannel: tabs });
				other.editor.file.connect();
				await flush();
				await other.editor.file.open(file());
				expect(other.editor.file.openError).toBe('打不開「練習用.zip」：另一個分頁正在編這支流程');

				await fireEvent.click(gridAsk().getByRole('button', { name: '繼續記' }));
				await flush();
				await other.editor.file.open(file());
				expect(other.session.flow?.name).toBe('練習用');
			});

			it('沒改過格子：回首頁照舊不問', async () => {
				const page = await summary();
				await fireEvent.click(screen.getByRole('button', { name: '＋ 記一次全上' }));
				await fromMenu('回首頁');
				await flush();
				expect(screen.queryByRole('alertdialog')).toBeNull();
				expect(page.session.flow).toBeNull();
			});

			it('表改過：有沒存的東西（關分頁、重新整理、新版自動重新載入都先問）', async () => {
				const page = await summary();
				await fireEvent.click(screen.getByRole('button', { name: '＋ 記一次全上' }));
				expect(page.editor.hasUnsavedWork).toBe(false);
				await tapSlot('第 2 組 小芳', '下法');
				expect(page.editor.hasUnsavedWork).toBe(true);
			});
		});

		it('沒改過格子：切頁不問', async () => {
			await openSheet();
			await fireEvent.click(screen.getByRole('button', { name: '記錄' }));
			expect(screen.queryByRole('alertdialog')).toBeNull();
			expect(screen.getByRole('button', { name: '記錄' }).getAttribute('aria-pressed')).toBe('true');
		});
	});
});

describe('練習：日期', () => {
	it('最晚選到今天：日期框的 max 是今天，打了未來的日子就回到原來的日期', async () => {
		await practice();
		const date = () => screen.getByLabelText('日期') as HTMLInputElement;
		expect(date().max).toBe(localDate());
		await fireEvent.change(date(), { target: { value: '2999-01-01' } });
		expect(date().value).toBe(localDate());
		await fireEvent.change(date(), { target: { value: '2026-11-01' } });
		expect(date().value).toBe('2026-11-01');
	});

	it('補記以前的日期：一直標「補記：11/1」，有「回今天」；切到總表、編排再回來還在，按「回今天」就回到今天、標示不見（U23）', async () => {
		await practice();
		const date = () => screen.getByLabelText('日期') as HTMLInputElement;
		const back = () => screen.queryByRole('button', { name: '回今天' });
		expect(screen.queryByText(/補記/)).toBeNull();
		expect(back()).toBeNull();

		await fireEvent.change(date(), { target: { value: '2026-11-01' } });
		expect(screen.getByText('補記：11/1')).toBeTruthy();
		await fireEvent.click(screen.getByRole('button', { name: '總表' }));
		expect(screen.getByText('補記：11/1')).toBeTruthy();
		await toArrange();
		await toPractice();
		expect(screen.getByText('補記：11/1')).toBeTruthy();

		await fireEvent.click(back()!);
		expect(date().value).toBe(localDate());
		expect(screen.queryByText(/補記/)).toBeNull();
		expect(back()).toBeNull();
	});

	it('不能記的（雲端流程的檢視者，只看總表）選以前的日子：不寫「補記」', async () => {
		const { session } = await practice();
		session.practice = { ...session.practice, cannotRecord: '只能看' };
		await flush();
		await fireEvent.change(screen.getByLabelText('日期'), { target: { value: '2026-11-01' } });
		expect(screen.queryByText(/補記/)).toBeNull();
	});
});

describe('練習：金字塔的環節佔同樣的拍', () => {
	/** 開編輯頁、放 pyramidSample()、切到練習、點金字塔。 */
	async function pyramid() {
		const page = editorPage(pyramidSample());
		render(Page, page.props);
		await toPractice();
		await pickAction('金字塔');
		return page;
	}

	const who = '第 1 組 小美';
	const WAIT = '還有同時在做的環節沒打。打完會自動存，也可以按「存這一次」';
	const enabled = (phase: string) => !disabled(screen.getByRole('button', { name: `${who} ${phase} 成功` }));
	const phases = ['上法 第一個', '中段 第一個', '上法 第二個', '中段 第二個', '下法'];

	/** 選「只練幾個環節」、勾這幾個環節。 */
	async function pickSome(...names: string[]) {
		await fireEvent.click(card(who).getByRole('radio', { name: '只練幾個環節' }));
		for (const n of names) await fireEvent.click(card(who).getByRole('checkbox', { name: n }));
	}

	it('整個做，上法「第二個」✗：之後才開始的按不了，佔同樣拍的還可以按；存下來沒打的空著，還是整個做', async () => {
		await pyramid();
		await tap(who, '上法 第一個', '成功');
		await tap(who, '上法 第二個', '失敗');
		expect(phases.map(enabled)).toEqual([true, true, true, false, false]);
		await save(who);
		expect(dayRow(who)).toEqual(['✓·✗··']);
		expect(card(who).getByRole('listitem').classList.contains('partial')).toBe(false);
	});

	it('只練幾個環節，打了 ✗ 還有佔同樣拍的沒打：之後才開始的按不了，先不自動存、出現「存這一次」；打完自動存', async () => {
		await pyramid();
		await pickSome('中段 第一個', '上法 第二個', '中段 第二個');
		await tap(who, '上法 第二個', '失敗');
		expect(dayRow(who)).toEqual([]);
		expect(enabled('中段 第一個')).toBe(true);
		expect(enabled('中段 第二個')).toBe(false);
		expect(card(who).getByText(WAIT)).toBeTruthy();
		expect(card(who).getByRole('button', { name: '存這一次' })).toBeTruthy();
		// 換到編排再回來：點到一半的記號還在，還在等
		await toArrange();
		await toPractice();
		expect(card(who).getByText(WAIT)).toBeTruthy();
		await tap(who, '中段 第一個', '成功');
		expect(dayRow(who)).toEqual(['·✓✗··']);
		expect(card(who).queryByRole('button', { name: '存這一次' })).toBeNull();
	});

	it('只練幾個環節在等的時候按「存這一次」：照現在點的存，沒打的不記', async () => {
		await pyramid();
		await pickSome('中段 第一個', '上法 第二個');
		await tap(who, '上法 第二個', '失敗');
		await save(who);
		expect(dayRow(who)).toEqual(['··✗··']);
	});
});
