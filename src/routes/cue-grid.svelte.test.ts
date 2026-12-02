// 頁面：拍點格子和拍點小窗的幾件事（#427）。
// 小窗裡按 ← → 移的是拍的選取（U112）；拿掉人、改任務角色會清掉拍點時，確認框在人員清單旁邊，確認前名單不變（U17）。
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import { placeCue, updateAction, type Flow } from '#lib/core';
import { flowOf, libSample } from '#lib/test-flows.js';
import { editorPage } from '#lib/test-fakes.js';
import Page from './+page.svelte';

// jsdom 沒有 scrollIntoView。
Element.prototype.scrollIntoView = () => {};

/** libSample（x1：Lib 第 1 個八拍，小美、小芳上層，小A、小B 主底），再加 1-2 給上層的 high V。 */
function sample(): Flow {
	return flowOf(placeCue(libSample(), 'x1', { kind: 'motion', at: 2, len: 2, word: 'high V', who: { role: '上層' } }));
}

function open(flow = sample()) {
	const page = editorPage(flow);
	render(Page, page.props);
	return page;
}

const selectX1 = () => fireEvent.click(document.querySelector('[data-lane="m1"] [data-action-id="x1"]')!);
const grid = () => within(screen.getByRole('group', { name: '拍點' }));
const pop = () => within(screen.getByRole('dialog', { name: '拍點小窗' }));
/** 格子上選到的拍（aria-pressed 的數字格）。 */
const picked = () => grid().getAllByRole('button', { pressed: true }).map((b) => b.getAttribute('aria-label'));
const position = () => screen.getByLabelText('目前位置').textContent;

describe('拍點小窗裡的方向鍵（U112）', () => {
	it('焦點在小窗的按鈕上按 ← →：移拍的選取，焦點留在按鈕上，播放頭不動；Shift 延長選取', async () => {
		open();
		await selectX1();
		await fireEvent.click(grid().getByRole('button', { name: '1-3' }));
		const down = pop().getByRole('button', { name: 'down' });
		down.focus();
		const before = position();

		await fireEvent.keyDown(down, { key: 'ArrowRight' });
		expect(picked()).toEqual(['1-4']);
		expect(document.activeElement).toBe(down);
		expect(position()).toBe(before);

		await fireEvent.keyDown(down, { key: 'ArrowRight', shiftKey: true });
		expect(picked()).toEqual(['1-4', '1-5']);
		await fireEvent.keyDown(down, { key: 'ArrowLeft' });
		expect(picked()).toEqual(['1-3']);
		expect(position()).toBe(before);
	});

	it('選到動作的第一拍再按 ←：選取不動，播放頭也不動', async () => {
		open();
		await selectX1();
		// 播放頭放在 1-5（時間軸 1 秒 16 px，150 BPM 一拍 0.4 秒），往左移得動才看得出有沒有動到它
		await fireEvent.pointerDown(document.querySelector('[data-ruler]')!, { clientX: 1.6 * 16, button: 0 });
		await fireEvent.pointerUp(window);
		expect(position()).toBe('音樂 1 1-5');
		await fireEvent.click(grid().getByRole('button', { name: '1-1' }));
		const up = pop().getByRole('button', { name: 'up' });
		up.focus();
		const before = position();
		await fireEvent.keyDown(up, { key: 'ArrowLeft' });
		expect(picked()).toEqual(['1-1']);
		expect(position()).toBe(before);
	});

	it('在自己打字的框裡按 ← →：是移游標，選取不動', async () => {
		open();
		await selectX1();
		await fireEvent.click(grid().getByRole('button', { name: '1-3' }));
		const input = within(pop().getByRole('group', { name: '步驟' })).getByRole('textbox', { name: '自己打步驟' });
		input.focus();
		await fireEvent.keyDown(input, { key: 'ArrowRight' });
		expect(picked()).toEqual(['1-3']);
	});
});

describe('拿掉人、改任務角色會清掉拍點：確認框在人員清單旁邊，確認前名單不變（U17）', () => {
	const remove = (name: string) => screen.getByRole('button', { name: `把 ${name} 移出這個動作` });
	const dialog = () => screen.getByRole('alertdialog');
	const head = () => screen.getByText(/^人（\d+）・任務角色$/).textContent;
	/** 問句排在人員清單後面、備註和拍點格子前面（不是表單最下面）。 */
	function besidePeople() {
		const d = dialog();
		const after = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
		return {
			在加人後面: after(screen.getByLabelText('加人'), d),
			在備註前面: after(d, screen.getByRole('textbox', { name: '備註' })),
			在拍點前面: after(d, screen.getByRole('group', { name: '拍點' }))
		};
	}

	it('把小美移出（有拍點只給她）：問句在人員清單下面，名單還是 4 人；取消焦點回到 ×，確定才拿掉，焦點到下一個 ×', async () => {
		open(flowOf(placeCue(libSample(), 'x1', { kind: 'motion', at: 2, len: 2, word: 'high V', who: { member: 'm1' } })));
		await selectX1();
		await fireEvent.click(remove('小美'));
		expect(dialog().textContent).toContain('會拿掉 1 個拍點');
		expect(besidePeople()).toEqual({ 在加人後面: true, 在備註前面: true, 在拍點前面: true });
		expect(head()).toBe('人（4）・任務角色');
		expect(remove('小美')).toBeTruthy();
		expect(document.activeElement).toBe(within(dialog()).getByRole('button', { name: '取消' }));

		await fireEvent.click(within(dialog()).getByRole('button', { name: '取消' }));
		expect(head()).toBe('人（4）・任務角色');

		await fireEvent.click(remove('小美'));
		await fireEvent.click(within(dialog()).getByRole('button', { name: '確定' }));
		expect(screen.queryByRole('alertdialog')).toBeNull();
		expect(head()).toBe('人（3）・任務角色');
		expect(screen.queryByRole('button', { name: '把 小美 移出這個動作' })).toBeNull();
		await new Promise((r) => setTimeout(r));
		expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^把 .+ 移出這個動作$/);
	});

	it('把唯一的上層改成主底（有拍點給上層）：問句在人員清單下面，確認前她還是上層', async () => {
		let flow = libSample();
		const members = flow.actions[0].members.map((m) => (m.memberId === 'm4' ? { ...m, role: '主底' } : m));
		flow = flowOf(updateAction(flow, 'x1', { members }));
		flow = flowOf(placeCue(flow, 'x1', { kind: 'motion', at: 2, len: 2, word: 'high V', who: { role: '上層' } }));
		open(flow);
		await selectX1();
		const role = () => screen.getByRole('combobox', { name: '小美 的任務角色' });
		await fireEvent.click(role());
		await fireEvent.click(screen.getByRole('option', { name: /^主底/ }));
		expect(dialog().textContent).toContain('會拿掉 1 個拍點');
		expect(besidePeople()).toEqual({ 在加人後面: true, 在備註前面: true, 在拍點前面: true });
		expect(role().textContent).toContain('上層');

		await fireEvent.click(within(dialog()).getByRole('button', { name: '確定' }));
		expect(role().textContent).toContain('主底');
	});
});

describe('窄格子的字（U84、U85）', () => {
	it('點格子上的手位：小窗寫出全文和給誰（觸控沒有滑鼠移上去看）；選了別的拍就不寫', async () => {
		open(flowOf(placeCue(libSample(), 'x1', { kind: 'motion', at: 4, len: 2, word: 'touchdown', who: { role: '上層' } })));
		await selectX1();
		await fireEvent.click(grid().getByRole('button', { name: '手位 touchdown 1-3・1 拍・給上層' }));
		expect(pop().getByText('手位：touchdown（上層）')).toBeTruthy();
		await fireEvent.click(grid().getByRole('button', { name: '1-5' }));
		expect(pop().queryByText('手位：touchdown（上層）')).toBeNull();
	});

	it('檢視模式的前後八拍：點動作名字，下面寫出每個拍點的全文和給誰（觸控、窄格子看不完整時）', async () => {
		open(flowOf(placeCue(libSample(), 'x1', { kind: 'motion', at: 4, len: 2, word: 'touchdown', who: { role: '上層' } })));
		await fireEvent.click(screen.getByRole('button', { name: '檢視' }));
		const near = within(screen.getByRole('region', { name: '前後八拍' }));
		await fireEvent.click(near.getByRole('button', { name: /Lib/ }));
		expect(screen.getByRole('region', { name: '動作詳細' }).textContent).toContain('手位 touchdown 1-3・1 拍・給上層');
	});

	it('動作從 & 開始、跨八拍的一拍 down：只寫一次 down，另一半不寫「…」的半截字', async () => {
		let flow = flowOf(updateAction(libSample(), 'x1', { start: 1 }, { confirmed: true }));
		flow = flowOf(placeCue(flow, 'x1', { kind: 'count', at: 14, len: 2, word: 'down' }));
		open(flow);
		await selectX1();
		expect(grid().getAllByText('down')).toHaveLength(1);
		expect(grid().queryAllByText(/…/)).toEqual([]);
	});

	it('跨八拍、兩邊都至少一拍寬的 down：開始那一排寫 down，接下去那一排照舊寫「…down」', async () => {
		// x1 拉長到 2 個八拍，down 從 1-7 佔 4 拍到 2-2
		let flow = flowOf(updateAction(libSample(), 'x1', { length: 32 }, { confirmed: true }));
		flow = flowOf(placeCue(flow, 'x1', { kind: 'count', at: 12, len: 8, word: 'down' }));
		open(flow);
		await selectX1();
		const pieces = [...document.querySelectorAll('.cues .item.down')].map((b) => b.textContent?.trim());
		expect(pieces).toEqual(['down', '…down']);
	});
});
