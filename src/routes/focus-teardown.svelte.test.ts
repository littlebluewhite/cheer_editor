// 頁面例外（B01，#197）：欄位有焦點時畫面把它換掉（關對話框、刪站位、刪動作、刪隊員、按 Esc、記全上），頁面不丟例外；
// 沒送出的字照常送出或照常丟掉，「未存」不卡住，接著 ⌘Z 真的復原上一步。
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { domPendingInput } from '#lib/pending-input.js';
import { editorPage, flush, openFile, practiceFlow, fromMenu } from '#lib/test-fakes.js';
import { addAction, moveMembers, writeFlowFile } from '#lib/core';
import { flowOf, libSample } from '#lib/test-flows.js';
import Page from './+page.svelte';

// jsdom 沒有 scrollIntoView。
Element.prototype.scrollIntoView = () => {};

// 跟 Chrome 一樣：拿掉有焦點的欄位時當下就發 change、blur、focusout。
import '#lib/test-chrome-removal.js';

/** 事件處理裡丟出來的例外（jsdom 不往外丟，只發 window 的 error）。 */
let errors: unknown[] = [];
const onerror = (e: ErrorEvent) => {
	errors.push(e.error);
	e.preventDefault();
};
beforeEach(() => {
	errors = [];
	window.addEventListener('error', onerror);
});
afterEach(() => {
	window.removeEventListener('error', onerror);
	cleanup();
});

const undoKey = () => fireEvent.keyDown(window, { key: 'z', metaKey: true });

function setup(flow = libSample()) {
	const { session, props } = editorPage(flow);
	render(Page, props);
	return session;
}

describe('欄位有焦點時畫面把它換掉', () => {
	it('流程設定的名字欄打了字按 Esc 關掉：沒有例外；打的字照常送出、「未存」不卡住；⌘Z 退回原本的名字', async () => {
		const session = setup();
		const before = session.flow!.name;
		await fromMenu('流程設定');
		const dialog = screen.getByRole('dialog', { name: '流程設定' });
		const name = within(dialog).getByLabelText('流程名字') as HTMLInputElement;
		name.focus();
		await fireEvent.input(name, { target: { value: '新名字' } });
		await fireEvent.keyDown(name, { key: 'Escape' });

		expect(errors).toEqual([]);
		expect(screen.queryByRole('dialog', { name: '流程設定' })).toBeNull();
		expect(session.flow!.name).toBe('新名字');
		expect(domPendingInput.pending).toBe(false);

		await undoKey();
		expect(errors).toEqual([]);
		expect(session.flow!.name).toBe(before);
	});

	it('站位名稱打了字、焦點還在裡面時刪掉這張站位：沒有例外；沒送出的字照常丟掉、「未存」不卡住；⌘Z 站位回來', async () => {
		const session = setup(flowOf(moveMembers(libSample(), 8, { m1: [3, 3] })));
		await fireEvent.click(screen.getByRole('button', { name: '站位 2' }));
		const name = screen.getByLabelText('站位名稱') as HTMLInputElement;
		name.focus();
		await fireEvent.input(name, { target: { value: '開場' } });
		// 點 ✕ 不搶焦點（例：觸控），焦點還在名稱欄裡時整張站位被拿掉
		await fireEvent.click(screen.getByRole('button', { name: '刪除站位 2' }));

		expect(errors).toEqual([]);
		expect(session.flow!.formations).toHaveLength(1);
		// 打的字是給站位 2 的：不會改到播放頭換過去的站位 1
		expect(session.flow!.formations[0].name).toBeUndefined();
		expect(domPendingInput.pending).toBe(false);

		await undoKey();
		expect(errors).toEqual([]);
		expect(session.flow!.formations).toHaveLength(2);
		expect(session.flow!.formations[1].name).toBeUndefined();
	});

	it('站位名稱沒經過打字就變太長（自動填入）、焦點還在裡面時刪掉這張站位：沒有例外；「未存」不卡住', async () => {
		const session = setup(flowOf(moveMembers(libSample(), 8, { m1: [3, 3] })));
		await fireEvent.click(screen.getByRole('button', { name: '站位 2' }));
		const name = screen.getByLabelText('站位名稱') as HTMLInputElement;
		name.focus();
		name.value = '一'.repeat(30);
		await fireEvent.click(screen.getByRole('button', { name: '刪除站位 2' }));

		expect(errors).toEqual([]);
		expect(session.flow!.formations).toHaveLength(1);
		expect(domPendingInput.pending).toBe(false);
	});

	it('動作名稱打了字、焦點還在裡面時按「刪除動作」（不搶焦點）：沒有例外；打的字先送出、「未存」不卡住；⌘Z 動作回來', async () => {
		const session = setup();
		await fireEvent.click(document.querySelector('[data-lane="m1"] [data-action-id="x1"]')!);
		const name = screen.getByLabelText('名稱') as HTMLInputElement;
		name.focus();
		await fireEvent.input(name, { target: { value: '新名稱' } });
		await fireEvent.click(screen.getByRole('button', { name: '刪除動作' }));

		expect(errors).toEqual([]);
		expect(session.flow!.actions).toHaveLength(0);
		expect(domPendingInput.pending).toBe(false);

		await undoKey();
		expect(errors).toEqual([]);
		expect(session.flow!.actions).toHaveLength(1);
	});

	it('站位名稱打了字按 Esc：沒有例外；打的字丟掉、名稱還是原本的；「未存」不卡住', async () => {
		const session = setup(flowOf(moveMembers(libSample(), 8, { m1: [3, 3] })));
		await fireEvent.click(screen.getByRole('button', { name: '站位 2' }));
		const name = screen.getByLabelText('站位名稱') as HTMLInputElement;
		name.focus();
		await fireEvent.input(name, { target: { value: '開場' } });
		await fireEvent.keyDown(name, { key: 'Escape' });

		expect(errors).toEqual([]);
		expect(name.value).toBe('');
		expect(session.flow!.formations[1].name).toBeUndefined();
		expect(domPendingInput.pending).toBe(false);
	});

	it('隊員名字打了字、焦點還在裡面時刪掉他（確認框按確定刪除）：沒有例外；「未存」不卡住；⌘Z 他回來', async () => {
		const session = setup();
		await fireEvent.click(screen.getByRole('tab', { name: /^隊員/ }));
		const name = screen.getByLabelText('第 1 位隊員的名字') as HTMLInputElement;
		name.focus();
		await fireEvent.input(name, { target: { value: '阿美' } });
		await fireEvent.click(screen.getByRole('button', { name: '刪除第 1 位隊員' }));
		await fireEvent.click(screen.getByRole('button', { name: '確定刪除' }));

		expect(errors).toEqual([]);
		expect(session.flow!.members.map((m) => m.name)).not.toContain('小美');
		expect(domPendingInput.pending).toBe(false);

		await undoKey();
		expect(errors).toEqual([]);
		expect(session.flow!.members.map((m) => m.name)).toContain('小美');
	});

	it('插入八拍被擋下、焦點在「插入幾個」時按 Esc 關掉：沒有例外；流程不變', async () => {
		const session = setup(
			flowOf(
				addAction(libSample(), {
					segmentId: 's1',
					category: 'tumbling',
					name: '',
					start: 32,
					length: 8,
					note: '',
					members: [{ memberId: 'm2', role: null }]
				})
			)
		);
		const before = session.flow;
		await fireEvent.click(screen.getByRole('button', { name: '插入八拍' }));
		const count = screen.getByLabelText('插入幾個') as HTMLInputElement;
		count.focus();
		await fireEvent.input(count, { target: { value: '4' } });
		await fireEvent.click(screen.getByRole('button', { name: '插入' }));
		expect(screen.getByRole('alert')).toBeTruthy();
		await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });

		expect(errors).toEqual([]);
		expect(screen.queryByLabelText('插入幾個')).toBeNull();
		expect(session.flow).toBe(before);
		expect(domPendingInput.pending).toBe(false);
	});

	it('記全上：焦點在「存這次全上」時存，表收掉：沒有例外，記下來了', async () => {
		const session = setup(practiceFlow());
		await fireEvent.click(screen.getByRole('button', { name: '練習' }));
		await fireEvent.click(screen.getByRole('button', { name: '＋ 記一次全上' }));
		const save = screen.getByRole('button', { name: '存這次全上' });
		save.focus();
		await fireEvent.click(save);

		expect(errors).toEqual([]);
		expect(screen.queryByRole('region', { name: '記一次全上' })).toBeNull();
		expect(session.flow!.actions.some((a) => a.successRate?.records.length)).toBe(true);
	});

	it('站位名稱打了字、焦點還在裡面時開另一個檔（編排區整個重開）：打的字先送出、先問（#407）；不存了就換，沒有例外；打的字不進新的流程、「未存」不卡住', async () => {
		const session = setup(flowOf(moveMembers(libSample(), 8, { m1: [3, 3] })));
		await fireEvent.click(screen.getByRole('button', { name: '站位 2' }));
		const name = screen.getByLabelText('站位名稱') as HTMLInputElement;
		name.focus();
		await fireEvent.input(name, { target: { value: '開場' } });
		const other = flowOf(moveMembers(libSample(), 8, { m1: [4, 4] }));
		await openFile(writeFlowFile(other, {}));
		expect(screen.getByRole('alertdialog').textContent).toContain('還沒存');
		await fireEvent.click(screen.getByRole('button', { name: '不存了，繼續' }));
		await flush();

		expect(errors).toEqual([]);
		expect(name.isConnected).toBe(false);
		expect(session.flow!.formations.map((f) => f.name)).toEqual([undefined, undefined]);
		expect(session.canUndo).toBe(false);
		expect(domPendingInput.pending).toBe(false);
	});
});
