// 頁面：改動作、放拍點的提示寫出改了哪一欄、改成什麼（#414，U38）。
// 提示是「已＋這一步」，復原、重做的提示也用同一句，連按復原知道每一下退了什麼。
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { addAction, type Flow } from '#lib/core';
import { editorPage } from '#lib/test-fakes.js';
import { flowOf, libSample } from '#lib/test-flows.js';
import Page from './+page.svelte';

// jsdom 沒有 scrollIntoView。
Element.prototype.scrollIntoView = () => {};

afterEach(cleanup);

/** libSample（x1：技巧·Lib 第 1 個八拍）再加 x2：Lib2（技巧，第 2 個八拍），小美上層、小A 主底。 */
function sample(): Flow {
	const members = [
		{ memberId: 'm1', role: '上層' },
		{ memberId: 'm2', role: '主底' }
	];
	return flowOf(addAction(libSample(), { segmentId: 's1', category: 'stunt', name: 'Lib2', start: 16, length: 16, note: '', members }));
}

function open(flow = sample()) {
	const page = editorPage(flow);
	render(Page, page.props);
	return page;
}

const selectAction = (id: string) => fireEvent.click(document.querySelector(`[data-lane="m1"] [data-action-id="${id}"]`)!);
const status = () => screen.getByRole('status').textContent;

async function type(label: string, value: string) {
	const box = screen.getByLabelText(label);
	await fireEvent.input(box, { target: { value } });
	await fireEvent.change(box);
}

describe('改動作的提示寫出哪一欄、改成什麼', () => {
	it('長度、開始、名字：寫新的值', async () => {
		open();
		await selectAction('x2');
		await type('長度', '4');
		expect(status()).toBe('已把 技巧·Lib2 的長度改成 4 拍');
		await type('開始', '2-5');
		expect(status()).toBe('已把 技巧·Lib2 的開始改成 2-5');
		await type('名稱', '延伸');
		expect(status()).toBe('已把 技巧·Lib2 的名稱改成 延伸');
	});

	it('連按復原：每一下寫退了哪一欄、改成什麼', async () => {
		const { session } = open();
		await selectAction('x2');
		await type('長度', '4');
		await type('開始', '2-5');
		session.undo();
		await tick();
		expect(status()).toBe('已復原：把 技巧·Lib2 的開始改成 2-5');
		session.undo();
		await tick();
		expect(status()).toBe('已復原：把 技巧·Lib2 的長度改成 4 拍');
	});
});

describe('放拍點的提示寫出放了什麼', () => {
	const grid = () => within(screen.getByRole('group', { name: '拍點' }));
	const pop = () => within(screen.getByRole('dialog', { name: '拍點小窗' }));

	it('放手位給上層：寫哪一個手位、哪一拍、給誰；清掉也寫清掉哪一個', async () => {
		open();
		await selectAction('x2');
		await fireEvent.click(grid().getByRole('button', { name: '2-4' }));
		await fireEvent.change(pop().getByRole('combobox', { name: '給誰' }), { target: { value: '1' } });
		await fireEvent.click(pop().getByRole('button', { name: 'low V' }));
		expect(status()).toBe('已在 技巧·Lib2 放手位 low V 2-4・給上層');
		await fireEvent.click(grid().getByRole('button', { name: '2-4' }));
		await fireEvent.keyDown(grid().getByRole('button', { name: '2-4' }), { key: 'Delete' });
		expect(status()).toBe('已在 技巧·Lib2 清掉手位 low V 2-4・給上層');
	});
});
