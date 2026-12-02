// 復原、重做（#139）：元件自己開的確認框一起收掉；還沒送出的輸入框裡 ⌘Z 只退字；復原、重做說退了什麼。
import { fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { describe, expect, it } from 'vitest';
import { moveMembers, recordAttempt, setSquad, updateAction, type Flow } from '#lib/core';
import { editorPage } from '#lib/test-fakes.js';
import { flowOf, libSample } from '#lib/test-flows.js';
import Page from './+page.svelte';

// jsdom 沒有 scrollIntoView。
Element.prototype.scrollIntoView = () => {};

function setup(flow: Flow = libSample()) {
	const { session, props } = editorPage(flow);
	render(Page, props);
	return session;
}

const undoKey = (el: Element | Window = window) => fireEvent.keyDown(el, { key: 'z', metaKey: true });
const redoKey = (el: Element | Window = window) => fireEvent.keyDown(el, { key: 'z', metaKey: true, shiftKey: true });
const tab = (name: '動作' | '隊員') => screen.getByRole('tab', { name: new RegExp(`^${name}`) });

describe('復原、重做時元件的確認框一起收掉', () => {
	it('刪隊員的確認開著時 ⌘Z 退幾步、⌘⇧Z：確認框不在，重做沒被清掉', async () => {
		const session = setup();
		await fireEvent.click(tab('隊員'));
		await fireEvent.change(screen.getByLabelText('第 2 位隊員的名字'), { target: { value: '阿A' } });
		await fireEvent.change(screen.getByLabelText('第 3 位隊員的名字'), { target: { value: '阿B' } });
		// 小美在 Lib 裡：刪她要先確認
		await fireEvent.click(screen.getByRole('button', { name: '刪除第 1 位隊員' }));
		expect(screen.getByRole('alertdialog')).toBeTruthy();

		await undoKey();
		await undoKey();
		expect(screen.queryByRole('alertdialog')).toBeNull();
		await redoKey();
		expect(screen.queryByRole('alertdialog')).toBeNull();
		expect(session.flow!.members.map((m) => m.name)).toEqual(['小美', '阿A', '小B', '小芳']);
		expect(session.canRedo).toBe(true);
	});
});

describe('還沒送出的輸入框裡 ⌘Z 交給瀏覽器退字', () => {
	it('加隊員的名字框打了字按 ⌘Z：不攔、流程沒變', async () => {
		const session = setup();
		await fireEvent.click(tab('隊員'));
		await fireEvent.change(screen.getByLabelText('第 2 位隊員的名字'), { target: { value: '阿A' } });
		const before = session.flow;
		const names = screen.getByLabelText(/^名字/) as HTMLTextAreaElement;
		names.focus();
		await fireEvent.input(names, { target: { value: '小明' } });
		expect(await undoKey(names)).toBe(true);
		expect(await redoKey(names)).toBe(true);
		expect(session.flow).toBe(before);
		expect(session.canUndo).toBe(true);
	});

	it('新動作表單的名稱打了字按 ⌘Z：不攔、流程沒變', async () => {
		const session = setup();
		await fireEvent.click(tab('隊員'));
		await fireEvent.change(screen.getByLabelText('第 2 位隊員的名字'), { target: { value: '阿A' } });
		await fireEvent.click(tab('動作'));
		await fireEvent.click(screen.getByRole('button', { name: '＋ 新動作' }));
		const before = session.flow;
		const name = screen.getByLabelText('名稱') as HTMLInputElement;
		name.focus();
		await fireEvent.input(name, { target: { value: '籃拋' } });
		expect(await undoKey(name)).toBe(true);
		expect(session.flow).toBe(before);
	});
});

describe('復原、重做說退了什麼', () => {
	it('雙擊插入站位後 ⌘Z：提示「已復原：插入站位 2」；⌘⇧Z：「已重做：插入站位 2」', async () => {
		setup(flowOf(moveMembers(libSample(), 8, { m1: [3, 3] })));
		// 150 BPM 一拍 0.4 秒：3-1 是 6.4 秒 = 102.4 px（時間軸 ×1）
		await fireEvent.dblClick(document.querySelector<HTMLElement>('.film .trk')!, { clientX: 102.4 });
		await undoKey();
		expect(screen.getByRole('status').textContent).toContain('已復原：插入站位 2');
		await redoKey();
		expect(screen.getByRole('status').textContent).toContain('已重做：插入站位 2');
	});

	it('復原、重做按鈕的提示寫出下一步會退什麼；也說方向鍵連按合成一步', async () => {
		setup(flowOf(moveMembers(libSample(), 8, { m1: [3, 3] })));
		const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
		expect(button('復原').title).not.toContain('：');
		await fireEvent.dblClick(document.querySelector<HTMLElement>('.film .trk')!, { clientX: 102.4 });
		expect(button('復原').title).toContain('復原：插入站位 2');
		expect(button('復原').title).toContain('方向鍵連按');
		expect(button('重做').title).not.toContain('：插入');
		await undoKey();
		expect(button('重做').title).toContain('重做：插入站位 2');
		expect(button('復原').title).not.toContain('插入站位 2');
	});
});

describe('對話框開著時按 ⌘Z：「已復原」的提示在對話框上層，寫出退了什麼（U02）', () => {
	/** el 在被蓋住（inert）的地方裡：點不到。 */
	const covered = (el: HTMLElement | null): boolean => !!el && (el.inert || covered(el.parentElement));
	/** 提示不在被對話框蓋住（inert）的編輯畫面裡：看得到、按得到。 */
	const shown = () => {
		const status = screen.getByRole('status');
		expect(covered(status)).toBe(false);
		return status.textContent;
	};

	it('段設定開著，⌘Z 退的是對話框外的改動：提示寫「已復原：改動作…的名稱」，不在被蓋住的畫面裡', async () => {
		const session = setup();
		session.change(flowOf(updateAction(session.flow!, 'x1', { name: '新名字' })));
		await fireEvent.click(screen.getByRole('button', { name: /^音樂 1/ }));
		const dialog = screen.getByRole('dialog', { name: '音樂 1 設定' });
		await undoKey(dialog);
		expect(shown()).toContain('已復原：');
		expect(shown()).toContain('名稱');
		await redoKey(dialog);
		expect(shown()).toContain('已重做：');
	});

	it('段設定裡改 BPM：「已改…・復原」的提示和「復原」按得到', async () => {
		const session = setup();
		await fireEvent.click(screen.getByRole('button', { name: /^音樂 1/ }));
		const bpm = screen.getByLabelText('BPM') as HTMLInputElement;
		await fireEvent.change(bpm, { target: { value: '120' } });
		expect(shown()).toContain('BPM');
		const undo = screen.getByRole('button', { name: /^復原：/ });
		expect(covered(undo)).toBe(false);
		await fireEvent.click(undo);
		expect(session.flow!.segments[0]).toMatchObject({ bpm: 150 });
	});

	it('名詞對照表（在編輯畫面裡面的對話框）開著按 ⌘Z：提示也放到對話框上層', async () => {
		const session = setup();
		session.change(flowOf(updateAction(session.flow!, 'x1', { name: '新名字' })));
		await fireEvent.click(document.querySelector('[data-action-id="x1"]')!);
		await fireEvent.click(screen.getByRole('button', { name: '名詞對照表' }));
		await undoKey(screen.getByRole('dialog', { name: '名詞對照表' }));
		expect(shown()).toContain('已復原：');
		expect(screen.getByRole('status').closest('.dialog-toast')).not.toBeNull();
	});

	it('八拍表開著按 ⌘Z：提示看得到', async () => {
		const session = setup();
		session.change(flowOf(updateAction(session.flow!, 'x1', { name: '新名字' })));
		await fireEvent.click(screen.getByRole('button', { name: '八拍表' }));
		await undoKey(screen.getByRole('dialog', { name: '八拍表' }));
		expect(shown()).toContain('已復原：');
	});
});

describe('在編排復原分組，重做時那組之後記的紀錄回來（U22）', () => {
	it('分出第 3 組、記了第 3 組一次，⌘Z 再 ⌘⇧Z：那一次回來', async () => {
		const session = setup();
		session.change(flowOf(setSquad(session.flow!, 'x1', ['m4'], 3)));
		const squad = session.flow!.actions[0].members.find((m) => m.memberId === 'm4')!.squad!;
		const attempt = { date: '2026-11-04', who: squad, practice: 'drill' as const, whole: true, marks: { p1: '✓' as const } };
		session.record(flowOf(recordAttempt(session.flow!, 'x1', attempt)));
		const records = () => session.flow!.actions[0].successRate!.records.map((r) => r.who);

		await undoKey();
		expect(records()).toEqual([]);
		await redoKey();
		expect(records()).toEqual([squad]);
	});
});

describe('復原、重做的改動不在畫面上：播放頭跳過去、選起來（U19）', () => {
	/** 站位 2 在 8 秒（3-5）。 */
	const twoFormations = () => flowOf(moveMembers(libSample(), 8, { m1: [3, 3] }));
	const thumb = (n: number) => screen.getByRole('button', { name: `站位 ${n}` });

	function page(flow: Flow) {
		const p = editorPage(flow);
		render(Page, p.props);
		return p;
	}

	it('改了站位 2，播放頭移到站位 1 再 ⌘Z、⌘⇧Z：播放頭跳到站位 2，站位 2 選著', async () => {
		const p = page(twoFormations());
		p.session.change(flowOf(moveMembers(p.session.flow!, 8, { m2: [5, 5] })));
		p.editor.playback.seek(0);
		await tick();

		await undoKey();
		expect(screen.getByRole('status').textContent).toContain('已復原：改站位 2');
		expect(p.editor.playback.sec).toBeCloseTo(8);
		expect(thumb(2).getAttribute('aria-pressed')).toBe('true');

		p.session.selectFormation(null);
		p.editor.playback.seek(0);
		await tick();
		await redoKey();
		expect(p.editor.playback.sec).toBeCloseTo(8);
		expect(thumb(2).getAttribute('aria-pressed')).toBe('true');
	});

	it('刪了站位 2 再 ⌘Z：救回來的站位 2 選著，播放頭在它那裡', async () => {
		const p = page(twoFormations());
		p.editor.playback.seek(0);
		await tick();
		p.session.removeFormation(p.session.flow!.formations[1].id);
		await undoKey();
		expect(p.editor.playback.sec).toBeCloseTo(8);
		expect(thumb(2).getAttribute('aria-pressed')).toBe('true');
	});

	it('播放頭就在改的那張站位上：⌘Z 不動播放頭、不換選取', async () => {
		const p = page(twoFormations());
		p.session.change(flowOf(moveMembers(p.session.flow!, 8, { m2: [5, 5] })));
		p.editor.playback.seek(9);
		await tick();
		await undoKey();
		expect(p.editor.playback.sec).toBeCloseTo(9);
		expect(thumb(2).getAttribute('aria-pressed')).toBe('false');
	});

	it('改了動作 Lib 的名字，播放頭移到別處再 ⌘Z：播放頭跳到 Lib 的開始，Lib 選著', async () => {
		const p = page(libSample());
		p.session.change(flowOf(updateAction(p.session.flow!, 'x1', { name: '新名字' })));
		p.session.clearSelection();
		p.editor.playback.seek(9);
		await tick();
		await undoKey();
		expect(p.editor.playback.sec).toBeCloseTo(0);
		expect(p.session.selectedActionId).toBe('x1');
		expect((screen.getByLabelText('名稱') as HTMLInputElement).value).toBe('Lib');
	});
});
