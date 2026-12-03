import {
	addAction,
	addMembers,
	addSegment,
	clearPhaseBeats,
	createFlow,
	insertFormation,
	addPhase,
	resizeAction,
	placeCue,
	setMarkers,
	setPositions,
	updateAction,
	type Flow
} from '#lib/core';
import { flowOf } from '#lib/test-flows.js';
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeHost, fakeShell } from '#lib/test-fakes.js';
import PrintSheet from './PrintSheet.svelte';

/** 音樂 1（150 BPM、8 個八拍），第 2 個八拍有一張站位；第 1 個八拍 小A 上層、小B 主底做 Lib，第 3 拍後半拍 小C 跳。 */
function sample(): Flow {
	let flow = flowOf(createFlow({ name: '全國賽', field: { strips: 9, layout: 'vertical' } }));
	flow = flowOf(
		addMembers(flow, [
			{ name: '小A', gender: 'F', globalRole: 'top' },
			{ name: '小B', gender: 'M', globalRole: 'base' },
			{ name: '小C', gender: 'M', globalRole: 'base' }
		])
	);
	flow = flowOf(addSegment(flow, 'music'));
	flow = flowOf(
		addAction(flow, {
			segmentId: 's1',
			category: 'stunt',
			name: 'Lib',
			start: 0,
			length: 16,
			note: '',
			members: [
				{ memberId: 'm1', role: '上層' },
				{ memberId: 'm2', role: '主底' }
			]
		})
	);
	flow = flowOf(
		addAction(flow, {
			segmentId: 's1',
			category: 'jump',
			name: '',
			start: 5,
			length: 2,
			note: '',
			members: [{ memberId: 'm3', role: null }]
		})
	);
	return flowOf(insertFormation(flow, 3.2));
}

const bodyRows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);
/** 欄位：段、八拍、開始（秒）、動作、站位。小站位圖裡有隊員名字，所以只看動作那一格。 */
const actionsCell = (row: HTMLElement) => within(row).getAllByRole('cell')[3].textContent!;

describe('八拍表列印', () => {
	// 「印誰」記在 localStorage（照流程名字），每個測試從沒選過開始
	beforeEach(() => localStorage.clear());

	it('預設印全隊：一列一個八拍，寫段、第幾個八拍、開始秒數和這個八拍開始的動作', () => {
		render(PrintSheet, { flow: sample(), onclose: vi.fn(), print: vi.fn() });
		const rows = bodyRows();
		// 第 3 到第 8 個八拍沒有新東西，合成一列
		expect(rows).toHaveLength(3);
		expect(rows.map((r) => within(r).getAllByRole('cell')[1].textContent)).toEqual(['1', '2', '3–8']);
		expect(rows[1].textContent).toContain('音樂 1');
		expect(rows[1].textContent).toContain('3.2');
		const first = actionsCell(rows[0]);
		expect(first).toContain('技巧');
		expect(first).toContain('Lib');
		expect(first).toContain('小A（上層）');
		expect(first).toContain('小B（主底）');
		expect(first).toContain('1-3&・1 拍');
		expect(first).toContain('跳躍');
		expect(first).toContain('小C');
	});

	it('全隊都在的動作寫「全隊 N 人」，不列每個人（U28）', () => {
		const flow = flowOf(
			addAction(sample(), {
				segmentId: 's1',
				category: 'dance',
				name: '開場',
				start: 32,
				length: 16,
				note: '',
				members: [
					{ memberId: 'm1', role: null },
					{ memberId: 'm2', role: null },
					{ memberId: 'm3', role: null }
				]
			})
		);
		render(PrintSheet, { flow, onclose: vi.fn(), print: vi.fn() });
		const row = bodyRows().find((r) => actionsCell(r).includes('開場'))!;
		expect(actionsCell(row)).toContain('舞蹈·開場：全隊 3 人');
		expect(actionsCell(row)).not.toContain('小A');
	});

	it('全隊都在的動作，只列任務角色跟全局角色不一樣的人（U28）', () => {
		const flow = flowOf(
			addAction(sample(), {
				segmentId: 's1',
				category: 'stunt',
				name: '金字塔',
				start: 32,
				length: 16,
				note: '',
				members: [
					{ memberId: 'm1', role: '上層' },
					{ memberId: 'm2', role: '主底' },
					{ memberId: 'm3', role: null }
				]
			})
		);
		render(PrintSheet, { flow, onclose: vi.fn(), print: vi.fn() });
		const row = bodyRows().find((r) => actionsCell(r).includes('金字塔'))!;
		expect(actionsCell(row)).toContain('技巧·金字塔：全隊 3 人：小B（主底）');
		expect(actionsCell(row)).not.toContain('小A');
	});

	it('名稱跟大類一樣時只寫一次', () => {
		let flow = flowOf(
			addAction(sample(), {
				segmentId: 's1',
				category: 'dance',
				name: '舞蹈',
				start: 32,
				length: 16,
				note: '',
				members: [{ memberId: 'm3', role: null }]
			})
		);
		flow = flowOf(placeCue(flow, flow.actions.at(-1)!.id, { kind: 'count', at: 0, len: 2, word: 'down' }));
		render(PrintSheet, { flow, onclose: vi.fn(), print: vi.fn() });
		const row = bodyRows().find((r) => actionsCell(r).includes('舞蹈'))!;
		expect(actionsCell(row)).toContain('舞蹈：小C');
		expect(actionsCell(row)).not.toContain('舞蹈·舞蹈');
		expect(screen.getByRole('group', { name: '舞蹈 的拍點' }).textContent).not.toContain('舞蹈·舞蹈');
	});

	it('動作欄的欄名是「拍／動作」', () => {
		render(PrintSheet, { flow: sample(), onclose: vi.fn(), print: vi.fn() });
		expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toContain('拍／動作');
	});

	it('全隊的表在標題下面印號碼和名字的對照', () => {
		render(PrintSheet, { flow: sample(), onclose: vi.fn(), print: vi.fn() });
		const legend = screen.getByRole('list', { name: '號碼和名字' });
		expect(within(legend).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['1 小A', '2 小B', '3 小C']);
	});

	it('個人表不印對照，寫他的任務角色、組號和同組的人，不重複寫他的名字', async () => {
		const flow = flowOf(addPhase(sample(), 'x1', { kind: 'load', name: '', beats: { at: 0, len: 4 } }));
		render(PrintSheet, { flow, onclose: vi.fn(), print: vi.fn() });
		await fireEvent.change(screen.getByLabelText('印誰'), { target: { value: 'm2' } });
		expect(screen.queryByRole('list', { name: '號碼和名字' })).toBeNull();
		const first = actionsCell(bodyRows()[0]);
		expect(first).toContain('技巧·Lib：主底・第 1 組・同組：小A（上層）');
		expect(first).not.toContain('小B');
	});

	it('小站位圖只裁出有人站的範圍', () => {
		let flow = sample();
		flow = flowOf(setPositions(flow, flow.formations[0].id, { m1: [0, 0], m2: [1, 0], m3: [0, 1] }));
		render(PrintSheet, { flow, onclose: vi.fn(), print: vi.fn() });
		const [, , w, h] = within(bodyRows()[0]).getByRole('img', { name: '場地' }).getAttribute('viewBox')!.split(' ').map(Number);
		expect(w).toBeLessThan(6);
		expect(h).toBeLessThan(6);
	});

	it('有站位開始的那一列附小站位圖', () => {
		render(PrintSheet, { flow: sample(), onclose: vi.fn(), print: vi.fn() });
		const rows = bodyRows();
		expect(within(rows[0]).getAllByRole('img', { name: '場地' })).toHaveLength(1);
		expect(within(rows[1]).getAllByRole('img', { name: '場地' })).toHaveLength(1);
		expect(within(rows[2]).queryByRole('img', { name: '場地' })).toBeNull();
		// 小圖只是看的：沒有放大縮小的按鈕
		expect(within(rows[0]).queryByRole('button', { name: '放大' })).toBeNull();
		// 寫「站位 N」和哪一拍，不只是一個數字
		expect(rows[1].querySelector('figcaption')!.textContent).toBe('站位 2・2-1');
	});

	it('只看一個隊員時，小站位圖上把他的點塗滿', async () => {
		render(PrintSheet, { flow: sample(), onclose: vi.fn(), print: vi.fn() });
		const marked = () =>
			[...bodyRows()[0].querySelectorAll('[data-member-id].selected')].map((g) => g.getAttribute('data-member-id'));
		expect(marked()).toEqual([]);
		await fireEvent.change(screen.getByLabelText('印誰'), { target: { value: 'm2' } });
		expect(marked()).toEqual(['m2']);
		expect([...bodyRows()[0].querySelectorAll('[data-member-id].filled')].map((g) => g.getAttribute('data-member-id'))).toEqual(['m2']);
	});

	it('小站位圖和標題寫的標記跟編輯畫面一樣', async () => {
		render(PrintSheet, { flow: flowOf(setMarkers(sample(), 'initial')), onclose: vi.fn(), print: vi.fn() });
		const dots = [...bodyRows()[0].querySelectorAll('[data-member-id] text')].map((t) => t.textContent);
		expect(dots).toEqual(['小A', '小B', '小C']);
		await fireEvent.change(screen.getByLabelText('印誰'), { target: { value: 'm2' } });
		expect(screen.getByRole('heading').textContent).toContain('小B（場上寫「小B」）');
	});

	it('號碼標記的標題寫「場上 2 號」', async () => {
		render(PrintSheet, { flow: sample(), onclose: vi.fn(), print: vi.fn() });
		await fireEvent.change(screen.getByLabelText('印誰'), { target: { value: 'm2' } });
		expect(screen.getByRole('heading').textContent).toContain('小B（場上 2 號）');
	});

	it('選一個隊員時只列他參加的動作和他的任務角色', async () => {
		render(PrintSheet, { flow: sample(), onclose: vi.fn(), print: vi.fn() });
		await fireEvent.change(screen.getByLabelText('印誰'), { target: { value: 'm2' } });
		const first = actionsCell(bodyRows()[0]);
		expect(first).toContain('Lib：主底');
		expect(first).not.toContain('小A');
		expect(first).not.toContain('跳躍');
		expect(screen.getByRole('heading').textContent).toContain('小B');
	});

	it('什麼都沒有的八拍不是一條空白：寫「這幾拍沒有動作」，個人表寫他的名字（N59）', async () => {
		render(PrintSheet, { flow: sample(), onclose: vi.fn(), print: vi.fn() });
		expect(actionsCell(bodyRows()[2]).trim()).toBe('這幾拍沒有動作，也不用走位');
		expect(actionsCell(bodyRows()[0])).not.toContain('沒有動作');
		await fireEvent.change(screen.getByLabelText('印誰'), { target: { value: 'm2' } });
		const rows = bodyRows();
		expect(actionsCell(rows.at(-1)!).trim()).toBe('這幾拍小B沒有動作，也不用走位');
		// 有站位圖的那一列不是空白，不寫
		expect(actionsCell(rows[1]).trim()).toBe('');
	});

	it('全隊的表：有人走位的八拍寫「有人走位到站位 N」，不寫「也不用走位」，也不跟空的八拍合成一列（B05）', () => {
		let flow = flowOf(insertFormation(sample(), 12.8));
		// 第 5 個八拍開頭插站位 3，小A 換位置：4-1 出發
		flow = flowOf(setPositions(flow, flow.formations[2].id, { m1: [1, 2] }));
		render(PrintSheet, { flow, onclose: vi.fn(), print: vi.fn() });
		const rows = bodyRows();
		expect(rows.map((r) => within(r).getAllByRole('cell')[1].textContent)).toEqual(['1', '2', '3', '4', '5', '6–8']);
		expect(actionsCell(rows[3]).trim()).toBe('有人走位到站位 3');
		expect(actionsCell(rows[2]).trim()).toBe('這幾拍沒有動作，也不用走位');
	});

	it('選一個隊員時，他出發的那一列在動作下面多寫一行走位；全隊不寫出發的拍（出發寫在站位圖的說明，#217）', async () => {
		let flow = sample();
		flow = flowOf(setPositions(flow, flow.formations[1].id, { m1: [1, 2] }));
		render(PrintSheet, { flow, onclose: vi.fn(), print: vi.fn() });
		expect(actionsCell(bodyRows()[0])).not.toContain('出發');
		await fireEvent.change(screen.getByLabelText('印誰'), { target: { value: 'm1' } });
		const first = actionsCell(bodyRows()[0]);
		expect(first).toContain('Lib');
		expect(first).toContain('1-1 出發 → 站位 2（2-1 到達）');
		expect(actionsCell(bodyRows()[1])).not.toContain('出發');
	});

	it('時間只有一種寫法：「八拍-拍」，有長度的接「・N 拍」，結束拍跟拍點小窗一樣算', async () => {
		let flow = sample();
		flow = flowOf(setPositions(flow, flow.formations[1].id, { m1: [1, 2] }));
		// 動作拖到半拍上：Lib 從 1-1& 開始，down 從 1-1& 佔 1 拍
		flow = flowOf(placeCue(flow, 'x1', { kind: 'count', at: 0, len: 2, word: 'down' }));
		flow = { ...flow, actions: flow.actions.map((a) => (a.id === 'x1' ? { ...a, start: 1 } : a)) };
		render(PrintSheet, { flow, onclose: vi.fn(), print: vi.fn() });
		await fireEvent.change(screen.getByLabelText('印誰'), { target: { value: 'm1' } });
		const first = actionsCell(bodyRows()[0]);
		expect(first).toContain('1-1& 到 1-8&・8 拍');
		expect(first).toContain('1-1 出發 → 站位 2（2-1 到達）');
		expect([...document.querySelectorAll('figcaption')].map((f) => f.textContent)).toEqual(['站位 1・1-1', '站位 2・2-1（1-1 出發）']);
		const down = within(screen.getByRole('group', { name: '技巧·Lib 的拍點' })).getByLabelText('拍子 down 1-1&・1 拍');
		expect(down.textContent).toContain('1-1&');
		// 別的寫法都沒有：「3 的 &」「第 5 拍」「1& 到 2」
		const text = screen.getByRole('table').textContent!;
		expect(text).not.toMatch(/的 &|第 \d+ 拍|(^|[^-\d])[1-8]& 到/);
	});

	it('跨兩個八拍的 Lib，第二列加一行「↳ Lib 繼續」；之後的列不寫', () => {
		const flow = flowOf(resizeAction(sample(), 'x1', 6.4));
		render(PrintSheet, { flow, onclose: vi.fn(), print: vi.fn() });
		const rows = bodyRows();
		expect(rows.map((r) => within(r).getAllByRole('cell')[1].textContent)).toEqual(['1', '2', '3–8']);
		expect(actionsCell(rows[0])).not.toContain('繼續');
		expect(within(rows[1]).getByText('↳ Lib 繼續')).toBeTruthy();
		expect(actionsCell(rows[2])).not.toContain('繼續');
	});

	it('跨到下一列的手位，下一列只畫格子不重複寫字', () => {
		// 1-8& 開始的一拍 high V，佔到 2-1
		let flow = flowOf(resizeAction(sample(), 'x1', 6.4));
		flow = flowOf(placeCue(flow, 'x1', { kind: 'motion', at: 14, len: 2, word: 'high V' }));
		flow = { ...flow, actions: flow.actions.map((a) => (a.id === 'x1' ? { ...a, start: 1 } : a)) };
		render(PrintSheet, { flow, onclose: vi.fn(), print: vi.fn() });
		const [first, second] = screen.getAllByRole('group', { name: '技巧·Lib 的拍點' });
		expect(within(first).getByLabelText('手位 high V 1-8&・1 拍').textContent).toContain('high V');
		const tail = within(second).getByLabelText('手位 high V 1-8&・1 拍');
		expect(tail.style.gridColumn).toBe('1 / 2');
		expect(tail.textContent).toBe('');
	});

	it('按「列印」叫瀏覽器列印；「關閉」關掉', async () => {
		const print = vi.fn();
		const onclose = vi.fn();
		render(PrintSheet, { flow: sample(), onclose, print });
		await fireEvent.click(screen.getByRole('button', { name: '列印' }));
		expect(print).toHaveBeenCalledOnce();
		await fireEvent.click(screen.getByRole('button', { name: '關閉' }));
		expect(onclose).toHaveBeenCalledOnce();
	});

	it('提示：網頁版說用瀏覽器列印', () => {
		render(PrintSheet, { flow: sample(), onclose: () => {}, print: vi.fn() });
		expect(screen.getByText(/^用瀏覽器列印（.+），也可以存成 PDF。$/)).toBeTruthy();
	});

	it('提示：手機、iPad（觸控螢幕）沒有鍵盤，不寫 ⌘P／Ctrl+P，說按「列印」（U34）', () => {
		vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(pointer: coarse)' }));
		try {
			render(PrintSheet, { flow: sample(), onclose: () => {}, print: vi.fn() });
			expect(screen.getByText('按「列印」，也可以存成 PDF。')).toBeTruthy();
			expect(screen.queryByText(/⌘P|Ctrl\+P/)).toBeNull();
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('提示：App 裡（殼會印）說按「列印」、存 PDF 或傳給別人按「分享」，不提快捷鍵', () => {
		fakeHost({ shell: fakeShell(['print']) });
		render(PrintSheet, { flow: sample(), onclose: () => {}, print: vi.fn() });
		expect(screen.getByText('按「列印」。要存成 PDF 或傳給別人，在列印畫面按「分享」。')).toBeTruthy();
		expect(screen.queryByText(/瀏覽器/)).toBeNull();
	});

	describe('印誰', () => {
		/** 照選項的字選「印誰」。 */
		async function choose(label: string) {
			const option = screen.getByRole('option', { name: label }) as HTMLOptionElement;
			await fireEvent.change(screen.getByLabelText('印誰'), { target: { value: option.value } });
		}
		const chosen = () => (screen.getByLabelText('印誰') as HTMLSelectElement).selectedOptions[0].textContent;

		it('記住上次選的：選「小A」關掉再打開，還是小A', async () => {
			const first = render(PrintSheet, { flow: sample(), onclose: vi.fn(), print: vi.fn() });
			await choose('小A');
			first.unmount();
			render(PrintSheet, { flow: sample(), onclose: vi.fn(), print: vi.fn() });
			expect(chosen()).toBe('小A');
			expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('小A');
		});

		it('編輯畫面只選了一個人時預設印他（比上次選的優先）', async () => {
			const first = render(PrintSheet, { flow: sample(), onclose: vi.fn(), print: vi.fn() });
			await choose('小A');
			first.unmount();
			render(PrintSheet, { flow: sample(), selected: 'm2', onclose: vi.fn(), print: vi.fn() });
			expect(chosen()).toBe('小B');
		});

		it('選「全部底層」：每個底層各印一張個人版', async () => {
			render(PrintSheet, { flow: sample(), onclose: vi.fn(), print: vi.fn() });
			await choose('全部底層');
			const titles = screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent);
			expect(titles).toEqual(['全國賽　八拍表　小B（場上 2 號）', '全國賽　八拍表　小C（場上 3 號）']);
			const tables = screen.getAllByRole('table');
			expect(tables).toHaveLength(2);
			// 個人版：小B 只有 Lib（主底），小C 只有跳躍
			expect(tables[0].textContent).toContain('主底');
			expect(tables[0].textContent).not.toContain('跳躍');
			expect(tables[1].textContent).toContain('跳躍');
			expect(tables[1].textContent).not.toContain('Lib');
			expect(screen.queryByRole('list', { name: '號碼和名字' })).toBeNull();
		});
	});

	it('有備註的動作，在動作底下印備註', () => {
		const flow = flowOf(
			addAction(sample(), {
				segmentId: 's1',
				category: 'dance',
				name: '開場',
				start: 32,
				length: 16,
				note: '最後一拍看前面',
				members: [{ memberId: 'm1', role: null }]
			})
		);
		render(PrintSheet, { flow, onclose: vi.fn(), print: vi.fn() });
		const row = bodyRows().find((r) => actionsCell(r).includes('開場'))!;
		const action = within(row).getByText(/舞蹈·開場/);
		expect(within(action).getByText('最後一拍看前面')).toBeTruthy();
	});

	it('印的時候放得下一頁的八拍不切到兩頁；比一頁還長的照樣可以切（不然整列推到下一頁，前一頁只剩標題）', () => {
		// 第 3 個八拍（6.4 秒起）塞 7 張站位：7 張小站位圖疊起來比 A4 一頁高
		let flow = sample();
		for (let i = 0; i < 7; i++) flow = flowOf(insertFormation(flow, 6.4 + i * 0.4));
		render(PrintSheet, { flow, onclose: vi.fn(), print: vi.fn() });
		const keep = (eight: string) =>
			bodyRows()
				.find((r) => within(r).getAllByRole('cell')[1].textContent === eight)!
				.closest('tbody')!
				.classList.contains('keep');
		expect(keep('1')).toBe(true);
		expect(keep('2')).toBe(true);
		expect(keep('3')).toBe(false);
	});

	describe('拍點', () => {
		/** Lib（小A 上層、小B 主底）：1-5 下手、1-6 到 1-7 down、1-8 上層 high V。 */
		function cued(): Flow {
			let flow = sample();
			flow = flowOf(placeCue(flow, 'x1', { kind: 'step', at: 8, len: 2, word: '下手' }));
			flow = flowOf(placeCue(flow, 'x1', { kind: 'count', at: 10, len: 4, word: 'down' }));
			return flowOf(placeCue(flow, 'x1', { kind: 'motion', at: 14, len: 2, word: 'high V', who: { role: '上層' } }));
		}

		it('有拍點的列下面多一排：動作名字和 8 格，拍點的字寫在它佔的格子裡', () => {
			render(PrintSheet, { flow: cued(), onclose: vi.fn(), print: vi.fn() });
			const line = screen.getByRole('group', { name: '技巧·Lib 的拍點' });
			expect(line.textContent).toContain('技巧·Lib');
			expect(within(line).getAllByText(/^[1-8]$/).map((c) => c.textContent)).toEqual([
				'1', '2', '3', '4', '5', '6', '7', '8'
			]);
			const step = within(line).getByLabelText('步驟 下手 1-5・1 拍');
			expect(step.textContent).toBe('下手');
			expect(step.style.gridColumn).toBe('5 / 6');
			const down = within(line).getByLabelText('拍子 down 1-6 到 1-7・2 拍');
			expect(down.textContent).toBe('down');
			expect(down.style.gridColumn).toBe('6 / 8');
			const motion = within(line).getByLabelText('手位 high V 1-8・1 拍・給上層');
			expect(motion.textContent).toContain('high V');
			expect(motion.textContent).toContain('上層');
			expect(motion.style.gridColumn).toBe('8 / 9');
		});

		it('沒有拍點的八拍表跟原本一樣，不多印格子', () => {
			render(PrintSheet, { flow: sample(), onclose: vi.fn(), print: vi.fn() });
			expect(bodyRows()).toHaveLength(3);
			expect(screen.queryByRole('group', { name: /的拍點$/ })).toBeNull();
		});

		it('印一個隊員時只印給他的拍點，不寫給誰', async () => {
			render(PrintSheet, { flow: cued(), onclose: vi.fn(), print: vi.fn() });
			await fireEvent.change(screen.getByLabelText('印誰'), { target: { value: 'm2' } });
			const line = screen.getByRole('group', { name: '技巧·Lib 的拍點' });
			expect(within(line).getByLabelText('拍子 down 1-6 到 1-7・2 拍')).toBeTruthy();
			expect(line.textContent).not.toContain('high V');
			await fireEvent.change(screen.getByLabelText('印誰'), { target: { value: 'm1' } });
			const mine = screen.getByRole('group', { name: '技巧·Lib 的拍點' });
			const motion = within(mine).getByLabelText('手位 high V 1-8・1 拍');
			expect(motion.textContent).toBe('high V');
		});
	});

	describe('環節', () => {
		/** Lib 拉長到 2-2，環節：下法（標了 1-1 再清掉，沒標拍）、上法「延伸」1-1 到 1-3、中段 1-4 到 2-2（跨列）；1-6 到 1-7 down。 */
		function phased(): Flow {
			let flow = flowOf(resizeAction(sample(), 'x1', 4));
			flow = flowOf(addPhase(flow, 'x1', { kind: 'dismount', name: '', beats: { at: 0, len: 2 } }));
			flow = flowOf(clearPhaseBeats(flow, 'x1', 0, 2));
			flow = flowOf(addPhase(flow, 'x1', { kind: 'load', name: '延伸', beats: { at: 0, len: 6 } }));
			flow = flowOf(addPhase(flow, 'x1', { kind: 'hold', name: '', beats: { at: 6, len: 14 } }));
			return flowOf(placeCue(flow, 'x1', { kind: 'count', at: 10, len: 4, word: 'down' }));
		}
		const lines = () => screen.getAllByRole('group', { name: '技巧·Lib 的拍點' });
		const phasesIn = (line: HTMLElement) =>
			[...line.querySelectorAll<HTMLElement>('[data-phase]')].map((p) => [
				p.getAttribute('aria-label'),
				p.textContent?.trim(),
				p.style.gridColumn
			]);

		it('拍點上面多一行環節：寫種類和名字，框出它佔的格子；沒標拍的不印', () => {
			render(PrintSheet, { flow: phased(), onclose: vi.fn(), print: vi.fn() });
			const [first] = lines();
			expect(phasesIn(first)).toEqual([
				['環節 上法 延伸 1-1 到 1-3', '上法 延伸', '1 / 4'],
				['環節 中段 1-4 到 1-8', '中段', '4 / 9']
			]);
			// 環節那一行在拍點那一排上面
			const phaseRow = first.querySelector('[data-phase]')!.parentElement!;
			const down = within(first).getByLabelText('拍子 down 1-6 到 1-7・2 拍');
			expect(phaseRow.compareDocumentPosition(down) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
			expect(document.body.textContent).not.toContain('下法');
		});

		it('跨到下一列的環節兩列各畫自己那一段，名字兩列都寫', () => {
			render(PrintSheet, { flow: phased(), onclose: vi.fn(), print: vi.fn() });
			expect(lines().map(phasesIn)[1]).toEqual([['環節 中段 2-1 到 2-2', '中段', '1 / 3']]);
		});

		it('金字塔疊著的環節往下多一排，跨列的在下一列也是同一排；沒疊的只有一排', () => {
			// 中段「第一個」1-4 到 2-2，上法「第二個」1-7 到 2-1 疊在上面
			let flow = flowOf(updateAction(phased(), 'x1', { category: 'pyramid' }));
			flow = flowOf(addPhase(flow, 'x1', { kind: 'load', name: '第二個', beats: { at: 12, len: 6 } }));
			render(PrintSheet, { flow, onclose: vi.fn(), print: vi.fn() });
			const rows = (line: HTMLElement) =>
				[...line.querySelectorAll<HTMLElement>('[data-phase]')].map((p) => [p.textContent?.trim(), p.style.gridColumn, p.style.gridRow]);
			const [first, second] = screen.getAllByRole('group', { name: '金字塔·Lib 的拍點' });
			expect(rows(first)).toEqual([
				['上法 延伸', '1 / 4', '1'],
				['中段', '4 / 9', '1'],
				['上法 第二個', '7 / 9', '2']
			]);
			expect(rows(second)).toEqual([
				['中段', '1 / 3', '1'],
				['上法 第二個', '1 / 2', '2']
			]);
		});

		it('沒疊的環節都在第一排', () => {
			render(PrintSheet, { flow: phased(), onclose: vi.fn(), print: vi.fn() });
			expect(lines().flatMap((l) => [...l.querySelectorAll<HTMLElement>('[data-phase]')].map((p) => p.style.gridRow))).toEqual(['1', '1', '1']);
		});

		it('個人表也印環節', async () => {
			render(PrintSheet, { flow: phased(), onclose: vi.fn(), print: vi.fn() });
			await fireEvent.change(screen.getByLabelText('印誰'), { target: { value: 'm2' } });
			expect(lines().map((l) => phasesIn(l).map(([, text]) => text))).toEqual([['上法 延伸', '中段'], ['中段']]);
			await fireEvent.change(screen.getByLabelText('印誰'), { target: { value: 'm3' } });
			expect(screen.queryAllByRole('group', { name: '技巧·Lib 的拍點' })).toHaveLength(0);
		});
	});
});
