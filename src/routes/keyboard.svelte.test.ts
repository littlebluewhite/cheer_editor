// 編輯畫面的鍵盤（#95）：空白鍵照一般網頁、輸入框裡的 ⌘Z 退回流程、方向鍵移人合成一步、Home／End、分頁。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { describe, expect, it } from 'vitest';
import { editorPage, fromMenu, menuItem } from '#lib/test-fakes.js';
import { libSample } from '#lib/test-flows.js';
import Page from './+page.svelte';

// jsdom 沒有 scrollIntoView。
Element.prototype.scrollIntoView = () => {};

/** 頁面放範例流程：音樂 1（4 個八拍）、小美、小A、小B、小芳，動作 Lib。 */
function setup() {
	const { session, props } = editorPage(libSample());
	render(Page, props);
	return session;
}

const playing = () => !!screen.queryByRole('button', { name: '暫停' });
const position = () => screen.getByLabelText('目前位置').textContent;
const undoButton = () => screen.getByRole('button', { name: '復原' }) as HTMLButtonElement;
const redoButton = () => screen.getByRole('button', { name: '重做' }) as HTMLButtonElement;
const dot = (id: string) => document.querySelector<SVGGElement>(`[data-member-id="${id}"]`)!;
const tab = (name: '動作' | '隊員') => screen.getByRole('tab', { name: new RegExp(`^${name}`) });

/** 焦點放在 el 上按空白鍵；回傳有沒有被 preventDefault（被攔下來就是 false）。 */
async function space(el: Element | Window) {
	if (el instanceof HTMLElement || el instanceof SVGElement) el.focus();
	return fireEvent.keyDown(el, { key: ' ' });
}

describe('空白鍵', () => {
	it('焦點在打字的地方（輸入框、選單、任務角色選單、可編輯區）：照瀏覽器原本的行為，不播放', async () => {
		setup();
		// 點色條選動作，任務角色選單才出來
		await fireEvent.click(document.querySelector('[data-lane="m1"] [data-action-id="x1"]')!);
		const editable = document.createElement('div');
		editable.setAttribute('contenteditable', 'true');
		editable.tabIndex = 0;
		document.querySelector('.inspector')!.append(editable);
		await fireEvent.click(screen.getByRole('button', { name: '更多播放選項' }));
		const targets = [
			screen.getByRole('combobox', { name: '小美 的任務角色' }),
			screen.getByLabelText('延遲校正（毫秒）'),
			screen.getByLabelText('播放速度'),
			editable
		];
		for (const el of targets) {
			expect(await space(el), el.outerHTML.slice(0, 60)).toBe(true);
			expect(playing()).toBe(false);
		}
		await fireEvent.click(tab('隊員'));
		const selects = [screen.getByLabelText('第 1 位隊員的性別'), screen.getByLabelText(/^名字/)];
		for (const el of selects) {
			expect(await space(el)).toBe(true);
			expect(playing()).toBe(false);
		}
	});

	it('節拍器、重複的勾選框，檢視、編輯這類按鈕上按空白鍵：交給瀏覽器勾、按下它，不播放（U131、B22）', async () => {
		setup();
		const metronome = screen.getByLabelText('節拍器') as HTMLInputElement;
		const repeat = screen.getByLabelText('重複') as HTMLInputElement;
		const viewButton = screen.getByRole('button', { name: '檢視' });
		const editButton = screen.getByRole('button', { name: '編輯' });
		// 點過一次（滑鼠點的焦點也留在上面），再按空白鍵
		for (const el of [metronome, repeat, viewButton, editButton]) {
			await fireEvent.click(el);
			el.focus();
			// jsdom 不會照按鍵勾、按下：這裡只看頁面沒攔下來（按下、放開都沒 preventDefault）、沒播放
			expect(await fireEvent.keyDown(el, { key: ' ' }), el.outerHTML.slice(0, 60)).toBe(true);
			expect(await fireEvent.keyUp(el, { key: ' ' }), el.outerHTML.slice(0, 60)).toBe(true);
			expect(playing()).toBe(false);
		}
	});

	it('時間軸上的段：點開段設定、關掉（焦點回到段），空白鍵照樣播放，不重開段設定', async () => {
		setup();
		const segment = screen.getByRole('button', { name: /^音樂 1/ });
		segment.focus();
		await fireEvent.click(segment);
		await fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '關閉' }));
		expect(document.activeElement).toBe(segment);
		expect(await fireEvent.keyDown(segment, { key: ' ' })).toBe(false);
		expect(await fireEvent.keyUp(segment, { key: ' ' })).toBe(false);
		expect(playing()).toBe(true);
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('用滑鼠選完播放速度：直接按空白鍵就播放，焦點不留在下拉選單（U74）', async () => {
		setup();
		const speed = screen.getByLabelText('播放速度') as HTMLSelectElement;
		speed.focus();
		await fireEvent.pointerDown(speed);
		await fireEvent.change(speed, { target: { value: '0.5' } });
		expect(document.activeElement).not.toBe(speed);
		expect(await space(document.activeElement!)).toBe(false);
		expect(playing()).toBe(true);
	});

	it('用鍵盤換播放速度：焦點留在下拉選單（方向鍵可以接著換）', async () => {
		setup();
		const speed = screen.getByLabelText('播放速度') as HTMLSelectElement;
		await fireEvent.pointerDown(speed);
		speed.focus();
		await fireEvent.keyDown(speed, { key: 'ArrowDown' });
		await fireEvent.change(speed, { target: { value: '0.75' } });
		expect(document.activeElement).toBe(speed);
	});

	it('其他按鈕、分頁上也一樣：空白鍵交給瀏覽器按下它，不播放；時間軸上的「在最後加一段」、縮放鈕也是（U131）', async () => {
		setup();
		const targets = [
			screen.getByRole('button', { name: '八拍表' }),
			tab('動作'),
			screen.getByRole('button', { name: '在最後加一段' }),
			screen.getByRole('button', { name: '時間軸放大' }),
			screen.getByRole('button', { name: '時間軸縮小' }),
			screen.getByRole('button', { name: '符合寬度' })
		];
		for (const el of targets) {
			expect(await space(el), el.outerHTML.slice(0, 60)).toBe(true);
			expect(await fireEvent.keyUp(el, { key: ' ' }), el.outerHTML.slice(0, 60)).toBe(true);
			expect(playing()).toBe(false);
		}
	});

	it('播放鍵上按空白鍵：跟別的地方一樣播放／暫停（Shift＋空白鍵也照規則），不是再按一次播放鍵', async () => {
		setup();
		const play = screen.getByRole('button', { name: '播放' });
		expect(await space(play)).toBe(false);
		expect(await fireEvent.keyUp(play, { key: ' ' })).toBe(false);
		expect(playing()).toBe(true);
		expect(await fireEvent.keyDown(document.activeElement!, { key: ' ' })).toBe(false);
		expect(playing()).toBe(false);
	});

	// jsdom 不會照按鍵按下按鈕、打開連結：這裡只驗頁面沒攔下來（沒 preventDefault），交給瀏覽器
	it('「選單」小窗裡 Tab 到的項目：空白鍵不拿去播放（按鈕照瀏覽器按下；使用說明是連結，空白鍵不打開它），Enter 交給瀏覽器（按下按鈕、打開連結）', async () => {
		setup();
		for (const name of ['流程設定', '使用說明']) {
			const item = (await menuItem(name))!;
			expect(await space(item), name).toBe(true);
			expect(await fireEvent.keyUp(item, { key: ' ' }), name).toBe(true);
			expect(playing()).toBe(false);
			expect(await fireEvent.keyDown(item, { key: 'Enter' }), name).toBe(true);
			expect(playing()).toBe(false);
		}
	});

	// 段設定例外：只有敲擊測速吃空白鍵，別的按鈕上是播放／暫停（U73，在 segment-settings 測）
	it('對話框（流程設定）裡的按鈕：空白鍵照樣按下它（對話框開著時不播放）', async () => {
		setup();
		await fromMenu('流程設定');
		const close = within(screen.getByRole('dialog')).getByRole('button', { name: '關閉' });
		expect(await space(close)).toBe(true);
		expect(await fireEvent.keyUp(close, { key: ' ' })).toBe(true);
		expect(playing()).toBe(false);
	});

	it('焦點不在那些東西上（頁面本身、場上的人）：空白鍵播放／暫停', async () => {
		setup();
		expect(await space(window)).toBe(false);
		expect(playing()).toBe(true);
		expect(await space(dot('m1'))).toBe(false);
		expect(playing()).toBe(false);
		await space(dot('m1'));
		expect(playing()).toBe(true);
	});

	it('滑鼠點過時間軸上選東西的按鈕（色條、站位縮圖、泳道名字）：空白鍵照樣播放／暫停，不再按一次那顆鈕；Enter 照樣按下', async () => {
		setup();
		const bar = document.querySelector<HTMLElement>('[data-lane="m1"] [data-action-id="x1"]')!;
		await fireEvent.click(bar);
		expect(await space(bar)).toBe(false);
		expect(playing()).toBe(true);
		// 放開空白鍵時也不按下它（瀏覽器的按鈕是放開空白鍵才算按）
		expect(await fireEvent.keyUp(bar, { key: ' ' })).toBe(false);
		const targets = [screen.getByRole('button', { name: '站位 1' }), document.querySelector<HTMLElement>('[data-lane="m1"] button.lab')!];
		for (const el of targets) {
			const was = playing();
			expect(await space(el), el.outerHTML.slice(0, 60)).toBe(false);
			expect(playing()).toBe(!was);
			expect(await fireEvent.keyUp(el, { key: ' ' })).toBe(false);
		}
		// Enter 照樣按下（瀏覽器自己按，不攔）
		expect(await fireEvent.keyDown(bar, { key: 'Enter' })).toBe(true);
	});

	// 段設定開著時空白鍵也能開始播（U12），在 segment-settings 測
	it('別的對話框（流程設定）開著時，空白鍵只暫停，不開始播', async () => {
		setup();
		await fireEvent.click(screen.getByRole('button', { name: '播放' }));
		await fromMenu('流程設定');
		// 流程設定打開時焦點在對話框本身
		expect(await space(document.activeElement!)).toBe(false);
		expect(playing()).toBe(false);
		await space(document.activeElement!);
		expect(playing()).toBe(false);
	});
});

describe('輸入框裡的 ⌘Z／Ctrl+Z', () => {
	/** 在欄位裡打字，還沒離開欄位（沒有 change）。 */
	async function type(input: HTMLInputElement, value: string) {
		input.focus();
		await fireEvent.input(input, { target: { value } });
	}

	it('打了字還沒送出：先送出再退回，欄位回到原本的字；不多記一步', async () => {
		const session = setup();
		await fireEvent.click(tab('隊員'));
		const name = screen.getByLabelText('第 1 位隊員的名字') as HTMLInputElement;
		await type(name, '小美美');
		// 被攔下來：瀏覽器自己的復原不跑
		expect(await fireEvent.keyDown(name, { key: 'z', metaKey: true })).toBe(false);
		expect(name.value).toBe('小美');
		expect(session.flow!.members[0].name).toBe('小美');
		// 跟真的離開欄位一樣再送一次：值沒變，不記一步
		await fireEvent.change(name);
		expect(session.canUndo).toBe(false);
		expect(redoButton().disabled).toBe(false);
		await fireEvent.keyDown(name, { key: 'z', ctrlKey: true, shiftKey: true });
		expect(name.value).toBe('小美美');
		expect(redoButton().disabled).toBe(true);
	});

	it('沒打字：直接退回流程的上一步', async () => {
		const session = setup();
		await fireEvent.click(tab('隊員'));
		const name = screen.getByLabelText('第 2 位隊員的名字') as HTMLInputElement;
		await type(name, '阿A');
		await fireEvent.change(name);
		expect(session.flow!.members[1].name).toBe('阿A');
		const gender = screen.getByLabelText('第 1 位隊員的性別') as HTMLSelectElement;
		gender.focus();
		expect(await fireEvent.keyDown(gender, { key: 'z', ctrlKey: true })).toBe(false);
		expect(session.flow!.members[1].name).toBe('小A');
		expect(name.value).toBe('小A');
		expect(undoButton().disabled).toBe(true);
	});

	it('對話框開著時也一樣：段設定裡打了八拍數按 ⌘Z，退回；關掉也不多記一步', async () => {
		const session = setup();
		await fireEvent.click(screen.getByRole('button', { name: /^音樂 1/ }));
		const eights = screen.getByLabelText('八拍數') as HTMLInputElement;
		await type(eights, '6');
		expect(await fireEvent.keyDown(eights, { key: 'z', metaKey: true })).toBe(false);
		expect(eights.value).toBe('4');
		expect(session.flow!.segments[0]).toMatchObject({ halfBeats: 64 });
		expect(screen.getByRole('dialog')).toBeTruthy();
		await fireEvent.keyDown(eights, { key: 'Escape' });
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(session.canUndo).toBe(false);
		expect(session.canRedo).toBe(true);
	});
});

/** 按一下鍵（keydown、keyup 都送到焦點所在的地方）；回傳 keydown 有沒有被 preventDefault（被攔下來是 false）。 */
async function press(key: string, init: KeyboardEventInit = {}) {
	const el = document.activeElement ?? document.body;
	const sent = await fireEvent.keyDown(el, { key, ...init });
	await fireEvent.keyUp(document.activeElement ?? document.body, { key, ...init });
	return sent;
}

/**
 * 從上方列的「八拍表」按 Tab 進到場地：瀏覽器把焦點放到 SVG 裡畫在最前面的人（jsdom 沒有 Tab 的預設動作，這裡代做），
 * 再照名單一直按 Tab 到 id。
 */
async function tabTo(id: string) {
	const before = screen.getByRole('button', { name: '八拍表' });
	before.focus();
	await fireEvent.keyDown(before, { key: 'Tab' });
	document.querySelector<SVGGElement>('.dot[data-member-id]')!.focus();
	await fireEvent.keyUp(document.activeElement!, { key: 'Tab' });
	for (let i = 0; i < 10 && document.activeElement !== dot(id); i++) await press('Tab');
	expect(document.activeElement).toBe(dot(id));
}

/** 滑鼠點場上的人：按下時瀏覽器把焦點放到他身上（jsdom 不會，這裡代做），放開才算點。 */
async function clickDot(id: string, shiftKey = false) {
	await fireEvent.pointerDown(dot(id), { clientX: 0, clientY: 0, button: 0, shiftKey });
	dot(id).focus();
	await fireEvent.pointerUp(dot(id), { clientX: 0, clientY: 0, shiftKey });
}

describe('場地的焦點和選取（#415）', () => {
	const at = (id: string) => dot(id).getAttribute('transform');
	const where = () => Object.fromEntries(['m1', 'm2', 'm3', 'm4'].map((id) => [id, at(id)]));

	it('滑鼠點一個人只是選他：方向鍵移播放頭，人不動；拖完人再按 Shift＋→ 也一樣（B03-A）', async () => {
		const session = setup();
		const before = where();
		await clickDot('m2');
		expect(session.selectedMemberIds).toEqual(['m2']);
		await press('ArrowRight');
		expect(position()).toBe('音樂 1 1-2');
		await press('ArrowRight', { shiftKey: true });
		expect(position()).toBe('音樂 1 2-1');
		expect(where()).toEqual(before);
		expect(session.canUndo).toBe(false);
	});

	it('Tab 停到人身上才移人；移的是他，播放頭不動（B03-A）', async () => {
		setup();
		const before = where();
		await tabTo('m2');
		expect(await press('ArrowRight')).toBe(false);
		expect(position()).toBe('音樂 1 1-1');
		expect(at('m2')).not.toBe(before.m2);
		expect({ ...where(), m2: before.m2 }).toEqual(before);
	});

	it('鍵盤 Shift＋Enter 拿掉某人：焦點移到還選著的人，方向鍵移還選著的那幾個（B03-B）', async () => {
		setup();
		const before = where();
		await tabTo('m1');
		await press('Enter');
		await press('Tab');
		await press('Enter', { shiftKey: true });
		await press('Tab');
		await press('Enter', { shiftKey: true });
		await press('Enter', { shiftKey: true });
		expect(['m1', 'm2']).toContain(document.activeElement?.getAttribute('data-member-id'));
		await press('ArrowUp');
		expect(at('m1')).not.toBe(before.m1);
		expect(at('m2')).not.toBe(before.m2);
		expect(at('m3')).toBe(before.m3);
		expect(position()).toBe('音樂 1 1-1');
	});

	it('滑鼠 Shift＋點拿掉某人：方向鍵移還選著的那幾個，不移剛拿掉的（B03-B）', async () => {
		const session = setup();
		const before = where();
		await clickDot('m1');
		await clickDot('m2', true);
		await clickDot('m3', true);
		await clickDot('m3', true);
		expect(session.selectedMemberIds).toEqual(['m1', 'm2']);
		await press('ArrowUp');
		expect(at('m1')).not.toBe(before.m1);
		expect(at('m2')).not.toBe(before.m2);
		expect(at('m3')).toBe(before.m3);
	});

	it('框選幾個人後按方向鍵：移的是這整組人，播放頭不動（B03-C）', async () => {
		const session = setup();
		const before = where();
		const svg = document.querySelector('svg.field')!;
		await fireEvent.pointerDown(svg, { clientX: -5000, clientY: -5000, button: 0 });
		await fireEvent.pointerMove(svg, { clientX: 5000, clientY: 5000 });
		await fireEvent.pointerUp(svg, { clientX: 5000, clientY: 5000 });
		expect(session.selectedMemberIds).toEqual(['m1', 'm2', 'm3', 'm4']);
		expect(await press('ArrowRight')).toBe(false);
		expect(position()).toBe('音樂 1 1-1');
		for (const id of ['m1', 'm2', 'm3', 'm4']) expect(at(id), id).not.toBe(before[id]);
		// 合成復原的一步
		await fireEvent.keyDown(window, { key: 'z', metaKey: true });
		expect(where()).toEqual(before);
		expect(session.canUndo).toBe(false);
	});

	it('Tab 到場上的人照名單號碼走；最後一個再按 Tab、第一個按 Shift＋Tab 就出場地（U113）', async () => {
		setup();
		// 播放頭在 1-1 時小美、小芳在上面（畫在最後）：畫的順序是小A、小B、小美、小芳
		expect([...document.querySelectorAll('.dot[data-member-id]')].map((g) => g.getAttribute('data-member-id'))).toEqual([
			'm2',
			'm3',
			'm1',
			'm4'
		]);
		await tabTo('m1');
		const seen = ['m1'];
		for (let i = 0; i < 3; i++) {
			expect(await press('Tab')).toBe(false);
			seen.push(document.activeElement!.getAttribute('data-member-id')!);
		}
		expect(seen).toEqual(['m1', 'm2', 'm3', 'm4']);
		// 最後一個：不攔，瀏覽器從畫在最後的人往外走
		expect(await press('Tab')).toBe(true);
		expect(document.activeElement).toBe(dot('m4'));
		// 往回到第一個，再 Shift＋Tab：不攔，焦點先放到畫在最前面的人，瀏覽器從那裡往場地外面走
		for (let i = 0; i < 3; i++) expect(await press('Tab', { shiftKey: true })).toBe(false);
		expect(document.activeElement).toBe(dot('m1'));
		expect(await press('Tab', { shiftKey: true })).toBe(true);
		expect(document.activeElement).toBe(dot('m2'));
	});

	it('焦點外圈是虛線，選取外圈不是：兩個看得出不一樣（B03）', () => {
		const src = readFileSync(join(import.meta.dirname, '..', 'lib', 'components', 'Field.svelte'), 'utf8');
		const block = (selector: string) => src.match(new RegExp(`\\n\\t+${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
		expect(block('.dot .focus-ring')).toMatch(/stroke-dasharray:/);
		expect(block('.dot.selected .ring')).not.toMatch(/stroke-dasharray:/);
	});
});

describe('方向鍵移人', () => {
	it('連續移同一批人算一步；中間做了別的操作就斷開', async () => {
		const session = setup();
		const start = dot('m1').getAttribute('transform');
		await tabTo('m1');
		await fireEvent.keyDown(dot('m1'), { key: 'ArrowRight' });
		await fireEvent.keyDown(dot('m1'), { key: 'ArrowRight' });
		await fireEvent.keyDown(dot('m1'), { key: 'ArrowDown' });
		const moved = dot('m1').getAttribute('transform');
		expect(moved).not.toBe(start);
		await fireEvent.keyDown(dot('m1'), { key: 'z', metaKey: true });
		expect(dot('m1').getAttribute('transform')).toBe(start);
		expect(session.canUndo).toBe(false);
		await fireEvent.keyDown(dot('m1'), { key: 'z', metaKey: true, shiftKey: true });
		expect(dot('m1').getAttribute('transform')).toBe(moved);

		// 換一批人：斷開
		await tabTo('m2');
		await fireEvent.keyDown(dot('m2'), { key: 'ArrowLeft' });
		await tabTo('m1');
		await fireEvent.keyDown(dot('m1'), { key: 'ArrowLeft' });
		// 中間改了別的：斷開
		await fireEvent.click(tab('隊員'));
		const name = screen.getByLabelText('第 4 位隊員的名字') as HTMLInputElement;
		await fireEvent.change(name, { target: { value: '芳芳' } });
		await tabTo('m1');
		await fireEvent.keyDown(dot('m1'), { key: 'ArrowLeft' });
		const steps = [];
		while (session.undo()) steps.push(1);
		// 第一批（合成一步）、m2、m1、改名、m1
		expect(steps).toHaveLength(5);
	});

	it('檢視模式：點過人以後方向鍵照樣移播放頭，不說「檢視模式」', async () => {
		const session = setup();
		await fireEvent.click(screen.getByRole('button', { name: '檢視' }));
		await fireEvent.pointerDown(dot('m1'), { clientX: 0, clientY: 0, button: 0 });
		await fireEvent.pointerUp(dot('m1'), { clientX: 0, clientY: 0 });
		dot('m1').focus();
		expect(session.selectedMemberIds).toEqual(['m1']);
		const before = session.flow;
		expect(position()).toBe('音樂 1 1-1');
		expect(await fireEvent.keyDown(dot('m1'), { key: 'ArrowRight' })).toBe(false);
		expect(position()).toBe('音樂 1 1-2');
		await fireEvent.keyDown(dot('m1'), { key: 'ArrowLeft', shiftKey: true });
		expect(position()).toBe('音樂 1 1-1');
		expect(session.flow).toBe(before);
		expect(screen.queryByRole('status')?.textContent ?? '').not.toContain('檢視模式');
	});
});

describe('Home／End、分頁', () => {
	it('Home 跳到流程開頭、End 跳到流程結尾', async () => {
		setup();
		expect(await fireEvent.keyDown(window, { key: 'End' })).toBe(false);
		const clock = document.querySelector('.clock')!.textContent!;
		const [now, total] = clock.split('/').map((s) => s.trim());
		expect(now).toBe(total);
		expect(position()).toBe('結尾');
		await fireEvent.keyDown(window, { key: 'Home' });
		expect(position()).toBe('音樂 1 1-1');
		// 輸入框裡的 Home／End 是移游標
		await fireEvent.click(screen.getByRole('button', { name: '更多播放選項' }));
		await fireEvent.keyDown(screen.getByLabelText('延遲校正（毫秒）'), { key: 'End' });
		expect(position()).toBe('音樂 1 1-1');
	});

	it('播放中按 End：停在結尾，不從頭重播', async () => {
		setup();
		await fireEvent.click(screen.getByRole('button', { name: '播放' }));
		await fireEvent.keyDown(window, { key: 'End' });
		expect(playing()).toBe(false);
		expect(position()).toBe('結尾');
	});

	it('分頁可以用左右方向鍵切換，焦點跟著走；播放頭不動', async () => {
		setup();
		tab('動作').focus();
		await fireEvent.keyDown(tab('動作'), { key: 'ArrowRight' });
		expect(tab('隊員').getAttribute('aria-selected')).toBe('true');
		expect(document.activeElement).toBe(tab('隊員'));
		await fireEvent.keyDown(tab('隊員'), { key: 'ArrowRight' });
		expect(tab('動作').getAttribute('aria-selected')).toBe('true');
		await fireEvent.keyDown(tab('動作'), { key: 'ArrowLeft' });
		expect(tab('隊員').getAttribute('aria-selected')).toBe('true');
		expect(document.activeElement).toBe(tab('隊員'));
		expect(position()).toBe('音樂 1 1-1');
	});
});

describe('焦點在哪、按哪個鍵：誰用這個鍵只有一份規則（G 群）', () => {
	type Effect = '移播放頭' | '播放' | '清選取' | '不動';
	const targets: Record<string, () => Promise<HTMLElement>> = {
		// 勾選框（N22）：它只用空白鍵（U131：空白鍵是勾它，不播放）
		勾選框: async () => screen.getByLabelText('節拍器'),
		下拉選單: async () => (await fireEvent.click(tab('隊員')), screen.getByLabelText('第 1 位隊員的性別')),
		按鈕: async () => screen.getByRole('button', { name: '八拍表' }),
		文字欄: async () => (await fireEvent.click(tab('隊員')), screen.getByLabelText('第 1 位隊員的名字'))
	};
	const table: [string, string, Effect][] = [
		['勾選框', 'Home', '移播放頭'],
		['勾選框', 'ArrowLeft', '移播放頭'],
		['勾選框', ' ', '不動'],
		['勾選框', 'Escape', '清選取'],
		['下拉選單', 'Home', '不動'],
		['下拉選單', 'ArrowLeft', '不動'],
		['下拉選單', ' ', '不動'],
		['下拉選單', 'Escape', '清選取'],
		['按鈕', 'Home', '移播放頭'],
		['按鈕', 'ArrowLeft', '移播放頭'],
		['按鈕', ' ', '不動'],
		['按鈕', 'Escape', '清選取'],
		['文字欄', 'Home', '不動'],
		['文字欄', 'ArrowLeft', '不動'],
		['文字欄', ' ', '不動'],
		['文字欄', 'Escape', '不動']
	];

	it.each(table)('%s 按 %j：%s', async (target, key, effect) => {
		const session = setup();
		const el = await targets[target]();
		await fireEvent.keyDown(window, { key: 'End' });
		session.selectMembers(['m1']);
		el.focus();
		await fireEvent.keyDown(el, { key });
		const now: Effect =
			playing() ? '播放' : position() !== '結尾' ? '移播放頭' : !session.selectedMemberIds.length ? '清選取' : '不動';
		expect(now).toBe(effect);
	});

	it('有問題（確認框）開著、焦點不在框裡時按 Esc：先收掉問題，選取還在（N18）', async () => {
		const session = setup();
		session.selectMembers(['m1']);
		session.ask.send({ name: 'updateSegment', args: ['s1', { eights: 1, lastBeats: 6 }] });
		await tick();
		expect(screen.getByRole('alertdialog')).toBeTruthy();
		(document.activeElement as HTMLElement | null)?.blur();
		await fireEvent.keyDown(window, { key: 'Escape' });
		expect(screen.queryByRole('alertdialog')).toBeNull();
		expect(session.selectedMemberIds).toEqual(['m1']);
		await fireEvent.keyDown(window, { key: 'Escape' });
		expect(session.selectedMemberIds).toEqual([]);
	});

	it('問題出現時焦點進到確認框，放在「取消」（最不會出事的那顆）；按 Esc 取消，焦點回到原本的地方', async () => {
		const session = setup();
		const opener = screen.getByRole('button', { name: '八拍表' });
		opener.focus();
		session.ask.send({ name: 'updateSegment', args: ['s1', { eights: 1, lastBeats: 6 }] });
		await tick();
		const box = screen.getByRole('alertdialog');
		expect(document.activeElement).toBe(within(box).getByRole('button', { name: '取消' }));
		await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
		await tick();
		expect(screen.queryByRole('alertdialog')).toBeNull();
		expect(document.activeElement).toBe(opener);
	});
});

describe('練習畫面維持現在的快捷鍵規則', () => {
	it('空白鍵、Home／End、⌘Z 都不動；⌘S 照樣存（在 practice 測）', async () => {
		const session = setup();
		await fireEvent.click(tab('隊員'));
		await fireEvent.change(screen.getByLabelText('第 1 位隊員的名字'), { target: { value: '美' } });
		await fireEvent.click(screen.getByRole('button', { name: '練習' }));
		await fireEvent.keyDown(window, { key: ' ' });
		await fireEvent.keyDown(window, { key: 'End' });
		await fireEvent.keyDown(window, { key: 'z', metaKey: true });
		expect(session.flow!.members[0].name).toBe('美');
		await fireEvent.click(screen.getByRole('button', { name: '編排' }));
		expect(playing()).toBe(false);
		expect(position()).toBe('音樂 1 1-1');
	});
});
