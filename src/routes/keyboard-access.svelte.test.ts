// 用鍵盤的人（#432）：右邊欄的分頁和名單只佔一個 Tab 站點、略過連結和有名字的區域、
// 「選單」「⋯」小窗 Tab 出去就關、建立流程的焦點。空白鍵在按鈕上按下它（U131、B22）在 keyboard 測。
import { fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { describe, expect, it } from 'vitest';
import { deleteMember } from '#lib/core';
import { editorPage, flush } from '#lib/test-fakes.js';
import { flowOf, libSample } from '#lib/test-flows.js';
import Page from './+page.svelte';

// jsdom 沒有 scrollIntoView。
Element.prototype.scrollIntoView = () => {};

/** 頁面放範例流程：音樂 1（4 個八拍）、小美、小A、小B、小芳，動作 Lib。 */
function setup() {
	const { session, props } = editorPage(libSample());
	render(Page, props);
	return session;
}

const tab = (name: '動作' | '隊員') => screen.getByRole('tab', { name: new RegExp(`^${name}`) });

describe('右邊欄的分頁（U130）', () => {
	it('只有選中的分頁在 Tab 順序裡；左右鍵照焦點所在的那一頁換', async () => {
		setup();
		expect(tab('動作').tabIndex).toBe(0);
		expect(tab('隊員').tabIndex).toBe(-1);
		// 焦點在「隊員」（沒選中）按 ←：換到它左邊的「動作」，不是照選中的那頁換到「隊員」
		tab('隊員').focus();
		await fireEvent.keyDown(tab('隊員'), { key: 'ArrowLeft' });
		expect(tab('動作').getAttribute('aria-selected')).toBe('true');
		expect(document.activeElement).toBe(tab('動作'));
		await fireEvent.keyDown(tab('動作'), { key: 'End' });
		expect(tab('隊員').getAttribute('aria-selected')).toBe('true');
		expect(document.activeElement).toBe(tab('隊員'));
		expect([tab('動作').tabIndex, tab('隊員').tabIndex]).toEqual([-1, 0]);
		await fireEvent.keyDown(tab('隊員'), { key: 'Home' });
		expect(document.activeElement).toBe(tab('動作'));
	});
});

describe('建立流程的焦點（U51）', () => {
	const create = () => screen.getByRole('button', { name: '建立' });

	it('被擋下時焦點跳到第一個錯的欄位：名字空白是名字欄，名字好了條數不對是條數欄', async () => {
		render(Page, editorPage(null).props);
		await flush();
		create().focus();
		await fireEvent.click(create());
		expect(document.activeElement).toBe(screen.getByLabelText('流程名字'));
		await fireEvent.click(screen.getByRole('radio', { name: /自訂/ }));
		await fireEvent.input(screen.getByLabelText('條數'), { target: { value: '20' } });
		create().focus();
		await fireEvent.click(create());
		expect(document.activeElement).toBe(screen.getByLabelText('流程名字'));
		await fireEvent.input(screen.getByLabelText('流程名字'), { target: { value: '全國賽' } });
		create().focus();
		await fireEvent.click(create());
		expect(document.activeElement).toBe(screen.getByLabelText('條數'));
	});

	it('建好進編輯器：焦點在編輯畫面最前面念流程名字的標題，不掉在 body；下一個 Tab 是略過連結', async () => {
		render(Page, editorPage(null).props);
		await flush();
		await fireEvent.input(screen.getByLabelText('流程名字'), { target: { value: '全國賽' } });
		create().focus();
		await fireEvent.click(create());
		await flush();
		const heading = screen.getByRole('heading', { name: '全國賽 — 流程編輯器' });
		expect(document.activeElement).toBe(heading);
		expect(heading.compareDocumentPosition(screen.getByRole('button', { name: '跳到場地' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		// 不是按鈕：空白鍵是頁面拿去播放（攔下來），不是交給瀏覽器
		expect(await fireEvent.keyDown(heading, { key: ' ' })).toBe(false);
	});
});

describe('略過連結和有名字的區域（U27）', () => {
	it('場地、右邊欄、時間軸都是有名字的區域；左上角的略過連結各跳到一區', async () => {
		setup();
		const field = screen.getByRole('main', { name: '場地' });
		expect(screen.getByRole('complementary', { name: '右邊欄' })).toBeTruthy();
		const timeline = screen.getByRole('region', { name: '時間軸' });
		await fireEvent.click(screen.getByRole('button', { name: '跳到場地' }));
		expect(document.activeElement).toBe(field);
		await fireEvent.click(screen.getByRole('button', { name: '跳到右邊欄' }));
		expect(document.activeElement).toBe(tab('動作'));
		await fireEvent.click(screen.getByRole('button', { name: '跳到時間軸' }));
		expect(document.activeElement).toBe(timeline);
	});

	it('焦點在場地這一區（不是按鈕）時空白鍵照樣播放', async () => {
		setup();
		await fireEvent.click(screen.getByRole('button', { name: '跳到場地' }));
		expect(await fireEvent.keyDown(document.activeElement!, { key: ' ' })).toBe(false);
		expect(screen.getByRole('button', { name: '暫停' })).toBeTruthy();
	});
});

describe('「選單」和「⋯」小窗（U129）', () => {
	const menuButton = () => screen.getByRole('button', { name: '選單' });
	const moreButton = () => screen.getByRole('button', { name: '更多播放選項' });
	const menuPop = () => document.querySelector<HTMLElement>('.menu-pop');
	const morePop = () => screen.queryByRole('group', { name: '更多播放選項' });

	it('用鍵盤打開「選單」：焦點進第一項，↑↓ 在幾項之間輪流換，跟加段選單一樣', async () => {
		setup();
		menuButton().focus();
		// 鍵盤按下（Enter、空白鍵）的 click 沒有點幾下（detail 0）
		await fireEvent.click(menuButton(), { detail: 0 });
		const items = [...menuPop()!.querySelectorAll<HTMLElement>('button:not(:disabled), a')];
		expect(document.activeElement).toBe(items[0]);
		await fireEvent.keyDown(items[0], { key: 'ArrowDown' });
		expect(document.activeElement).toBe(items[1]);
		await fireEvent.keyDown(items[1], { key: 'ArrowUp' });
		await fireEvent.keyDown(items[0], { key: 'ArrowUp' });
		expect(document.activeElement).toBe(items.at(-1));
	});

	it('用滑鼠打開：焦點不動', async () => {
		setup();
		menuButton().focus();
		await fireEvent.click(menuButton(), { detail: 1 });
		expect(menuPop()).toBeTruthy();
		expect(document.activeElement).toBe(menuButton());
	});

	it('焦點 Tab 出「選單」小窗就關起來；在「選單」和小窗之間移、點小窗的空白處不關', async () => {
		setup();
		menuButton().focus();
		await fireEvent.click(menuButton(), { detail: 1 });
		const items = [...menuPop()!.querySelectorAll<HTMLElement>('button:not(:disabled), a')];
		items[0].focus();
		expect(menuPop()).toBeTruthy();
		menuButton().focus();
		items.at(-1)!.focus();
		// 點小窗裡不能聚焦的地方：焦點沒有去別的地方（relatedTarget 是 null）
		items.at(-1)!.blur();
		await tick();
		expect(menuPop()).toBeTruthy();
		items.at(-1)!.focus();
		screen.getByRole('button', { name: '編排' }).focus();
		await tick();
		expect(menuPop()).toBeNull();
		expect(menuButton().getAttribute('aria-expanded')).toBe('false');
		// 焦點留在 Tab 到的地方，不拉回「選單」
		expect(document.activeElement).toBe(screen.getByRole('button', { name: '編排' }));
	});

	it('「⋯」小窗也一樣：用鍵盤打開焦點進第一項，Tab 出去就關', async () => {
		setup();
		moreButton().focus();
		await fireEvent.click(moreButton(), { detail: 0 });
		expect(document.activeElement).toBe(screen.getByLabelText('延遲校正（毫秒）'));
		const returnOnStop = screen.getByLabelText('停下來回到起播點');
		returnOnStop.focus();
		expect(morePop()).toBeTruthy();
		screen.getByRole('button', { name: '八拍表' }).focus();
		await tick();
		expect(morePop()).toBeNull();
	});
});

describe('隊員名單只佔一個 Tab 站點（U27）', () => {
	const rows = () => [...document.querySelectorAll<HTMLElement>('.members ol > li')];
	/** 這一列裡 Tab 停得到的東西。 */
	const stops = (row: HTMLElement) =>
		[...row.querySelectorAll<HTMLElement>('input, select, button, [tabindex]')].filter(
			(el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled
		);
	const tabbable = () => rows().map((r) => stops(r).length > 0);
	const circle = (n: number) => screen.getByRole('button', { name: `改第 ${n} 位隊員的號碼` });
	const remove = (n: number) => screen.getByRole('button', { name: `刪除第 ${n} 位隊員` });
	const up = (n: number) => screen.getByRole('button', { name: `第 ${n} 位隊員往上` });

	it('只有一列在 Tab 順序裡（預設第一列）；↑↓ 在圓圈、按鈕上換到上一列、下一列的同一格，那一列變成 Tab 停的那列', async () => {
		setup();
		await fireEvent.click(tab('隊員'));
		expect(tabbable()).toEqual([true, false, false, false]);
		expect(stops(rows()[0]).length).toBeGreaterThan(1);
		circle(1).focus();
		expect(await fireEvent.keyDown(circle(1), { key: 'ArrowDown' })).toBe(false);
		expect(document.activeElement).toBe(circle(2));
		expect(tabbable()).toEqual([false, true, false, false]);
		remove(2).focus();
		await fireEvent.keyDown(remove(2), { key: 'ArrowDown' });
		expect(document.activeElement).toBe(remove(3));
		// 第一列的「往上」是灰的：換到那一列的圓圈
		up(2).focus();
		await fireEvent.keyDown(up(2), { key: 'ArrowUp' });
		expect(document.activeElement).toBe(circle(1));
		// 最後一列按 ↓：不動
		circle(4).focus();
		await fireEvent.keyDown(circle(4), { key: 'ArrowDown' });
		expect(document.activeElement).toBe(circle(4));
		expect(tabbable()).toEqual([false, false, false, true]);
	});

	it('名字欄、下拉選單的 ↑↓ 照它自己的（不換列）', async () => {
		setup();
		await fireEvent.click(tab('隊員'));
		for (const el of [screen.getByLabelText('第 1 位隊員的名字'), screen.getByLabelText('第 1 位隊員的性別')]) {
			el.focus();
			expect(await fireEvent.keyDown(el, { key: 'ArrowDown' })).toBe(true);
			expect(document.activeElement).toBe(el);
		}
	});

	it('Tab 停的那一列的人不見了（例：別人刪掉）：換第一列，名單一直有一列 Tab 得到', async () => {
		const session = setup();
		await fireEvent.click(tab('隊員'));
		circle(4).focus();
		circle(4).blur();
		await tick();
		expect(tabbable()).toEqual([false, false, false, true]);
		session.change(flowOf(deleteMember(session.flow!, 'm4', { confirmed: true })));
		await tick();
		expect(tabbable()).toEqual([true, false, false]);
	});

	it('選了好幾個人時，在名單的按鈕上按 ↑↓ 是換列，不移場上的人（#415 留下的）', async () => {
		const session = setup();
		session.selectMembers(['m1', 'm2']);
		await fireEvent.click(tab('隊員'));
		const before = JSON.stringify(session.flow!.formations);
		circle(1).focus();
		await fireEvent.keyDown(circle(1), { key: 'ArrowDown' });
		expect(JSON.stringify(session.flow!.formations)).toBe(before);
		// 右邊欄別的按鈕（例：分頁）上的 ↑↓ 也交給瀏覽器（捲右邊欄），不移人
		tab('隊員').focus();
		expect(await fireEvent.keyDown(tab('隊員'), { key: 'ArrowDown' })).toBe(true);
		expect(JSON.stringify(session.flow!.formations)).toBe(before);
		// 時間軸上選東西的按鈕、頁面本身照舊移整組（#415）
		await fireEvent.keyDown(document.querySelector('[data-lane="m1"] button.lab')!, { key: 'ArrowDown' });
		expect(JSON.stringify(session.flow!.formations)).not.toBe(before);
	});

	it('選了好幾個人、點過場上選人工具列的按鈕：↑↓ 照舊移整組（不是右邊欄，沒東西要捲）', async () => {
		const session = setup();
		session.selectMembers(['m1', 'm2']);
		await tick();
		const tool = document.querySelector<HTMLButtonElement>('.field-host .tools-bar button:not(:disabled)')!;
		tool.focus();
		const before = JSON.stringify(session.flow!.formations);
		expect(await fireEvent.keyDown(tool, { key: 'ArrowDown' })).toBe(false);
		expect(JSON.stringify(session.flow!.formations)).not.toBe(before);
	});
});
