// 頁面：右邊欄的動作分頁（#426）。全隊沒有走位時的「出發和到達」、數字鍵改任務角色、新增後的選人區和「再加一個」、
// 改大類的說明、只剩一人時的 ×。
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { addAction, insertFormation, toSeconds } from '#lib/core';
import { editorPage, teamFlow } from '#lib/test-fakes.js';
import { flowOf } from '#lib/test-flows.js';
import Page from './+page.svelte';

// jsdom 沒有 scrollIntoView。
Element.prototype.scrollIntoView = () => {};

afterEach(cleanup);

describe('出發和到達：全隊沒有走位（B40）', () => {
	it('第 2 張站位跟第 1 張一樣、沒選人：寫「這段沒有走位」，套用、用預設按不下去', async () => {
		let flow = teamFlow();
		const sec = toSeconds(flow, { segmentId: 's1', at: 16 });
		flow = flowOf(insertFormation(flow, sec));
		const page = editorPage(flow);
		render(Page, page.props);
		page.editor.playback.seek(sec);
		await tick();
		const walk = document.querySelector<HTMLElement>('.walk-form')!;
		expect(walk.textContent).toContain('這段沒有走位');
		expect(walk.querySelector('input[placeholder="每人不一樣"]')).toBeNull();
		expect(screen.getByRole<HTMLButtonElement>('button', { name: '套用' }).disabled).toBe(true);
		expect(screen.getByRole<HTMLButtonElement>('button', { name: '用預設' }).disabled).toBe(true);
	});
});

describe('數字鍵改任務角色（B24）', () => {
	const rows = () => [...document.querySelectorAll('.action-form .people li .name')].map((n) => n.textContent);
	const pick = (who: string) => screen.getByRole('combobox', { name: `${who} 的任務角色` });

	it('連按 3、3：每按一下跳到清單上的下一個人，清單不重排，不會蓋掉剛設好的人', async () => {
		const page = editorPage(teamFlow());
		render(Page, page.props);
		await fireEvent.click(document.querySelector('[data-lane="m2"] [data-action-id="x1"]')!);
		expect(rows()).toEqual(['小A', '小B', '小美', '小芳']);
		pick('小A').focus();
		await fireEvent.keyDown(pick('小A'), { key: '3' });
		expect(document.activeElement).toBe(pick('小B'));
		await fireEvent.keyDown(document.activeElement!, { key: '3' });
		expect(document.activeElement).toBe(pick('小美'));
		expect(rows()).toEqual(['小A', '小B', '小美', '小芳']);
		const roles = Object.fromEntries(page.session.flow!.actions[0].members.map((m) => [m.memberId, m.role]));
		expect(roles).toEqual({ m1: '上層', m2: '側底', m3: '上層', m4: '側底' });
	});

	it('從一個動作直接點到同一群人、角色不一樣的另一個動作：清單照那個動作的任務角色排', async () => {
		const flow = flowOf(
			addAction(teamFlow(), {
				segmentId: 's1',
				category: 'stunt',
				name: '換位',
				start: 16,
				length: 16,
				note: '',
				members: [
					{ memberId: 'm1', role: '主底' },
					{ memberId: 'm2', role: '上層' },
					{ memberId: 'm3', role: '主底' },
					{ memberId: 'm4', role: '上層' }
				]
			})
		);
		render(Page, editorPage(flow).props);
		await fireEvent.click(document.querySelector('[data-lane="m2"] [data-action-id="x1"]')!);
		expect(rows()).toEqual(['小A', '小B', '小美', '小芳']);
		await fireEvent.click(document.querySelector('[data-lane="m2"] [data-action-id="x2"]')!);
		expect(rows()).toEqual(['小美', '小芳', '小A', '小B']);
	});

	it('換一個動作再回來：清單照任務角色重新排', async () => {
		const page = editorPage(teamFlow());
		render(Page, page.props);
		await fireEvent.click(document.querySelector('[data-lane="m2"] [data-action-id="x1"]')!);
		pick('小A').focus();
		await fireEvent.keyDown(pick('小A'), { key: '3' });
		expect(rows()).toEqual(['小A', '小B', '小美', '小芳']);
		page.session.selectAction(null);
		await tick();
		await fireEvent.click(document.querySelector('[data-lane="m2"] [data-action-id="x1"]')!);
		expect(rows()).toEqual(['小B', '小A', '小美', '小芳']);
	});
});

describe('動作只剩一個人（U83）', () => {
	/** teamFlow 再加一個動作 x2（3-1 起 8 拍）：小美、小A。 */
	const twoPeople = () =>
		flowOf(
			addAction(teamFlow(), {
				segmentId: 's1',
				category: 'stunt',
				name: '雙人',
				start: 16,
				length: 8,
				note: '',
				members: [
					{ memberId: 'm1', role: '上層' },
					{ memberId: 'm2', role: '主底' }
				]
			})
		);
	const remove = (who: string) => screen.getByRole<HTMLButtonElement>('button', { name: `把 ${who} 移出這個動作` });

	it('移出到只剩一個人：他的 × 停用，說要刪整個動作；焦點給「加人」選單，不掉到頁面上', async () => {
		const page = editorPage(twoPeople());
		render(Page, page.props);
		await fireEvent.click(document.querySelector('[data-lane="m1"] [data-action-id="x2"]')!);
		expect(remove('小美').disabled).toBe(false);
		await fireEvent.click(remove('小美'));
		expect(page.session.flow!.actions[1].members.map((m) => m.memberId)).toEqual(['m2']);
		expect(remove('小A').disabled).toBe(true);
		const why = document.getElementById(remove('小A').getAttribute('aria-describedby')!)!;
		expect(why.textContent).toBe('動作至少要有 1 個人；要拿掉小A，請按「刪除動作」刪掉整個動作');
		expect(document.activeElement).toBe(screen.getByRole('combobox', { name: '加人' }));
	});

	it('新動作表單只選一個人：× 照樣按得下去（移出後表單收起來）', async () => {
		const page = editorPage(teamFlow());
		render(Page, page.props);
		page.session.selectMembers(['m1']);
		await tick();
		expect(remove('小美').disabled).toBe(false);
		await fireEvent.click(remove('小美'));
		expect(screen.getByRole('button', { name: '＋ 新動作' })).toBeTruthy();
	});
});

describe('新增動作之後（U48）', () => {
	const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
	const picked = () => document.querySelector('.picker .picked')?.textContent?.trim();

	it('選人區寫正在改哪個動作（不是「選了 0 人」）；「再加一個動作」寫從哪裡開始，按了新表單就從那裡開始', async () => {
		const page = editorPage(teamFlow());
		render(Page, page.props);
		await fireEvent.click(screen.getByRole('button', { name: '全隊' }));
		await fireEvent.input(field('名稱'), { target: { value: '金字塔' } });
		await fireEvent.input(field('開始'), { target: { value: '3-1' } });
		await fireEvent.click(screen.getByRole('button', { name: '新增動作' }));
		expect(page.session.flow!.actions).toHaveLength(2);
		expect(picked()).toBe('沒選人・正在改：技巧·金字塔（4 人）');
		await fireEvent.click(screen.getByRole('button', { name: '再加一個動作（從 4-1 開始）' }));
		expect(field('開始').value).toBe('4-1');
		expect(field('名稱').value).toBe('');
		expect(picked()).toBe('選了 0 人');
	});

	it('新動作表單打了開始 3-1 去點別的動作：「再加一個動作」寫回來時的開始 3-1，不是播放頭那一格', async () => {
		render(Page, editorPage(teamFlow()).props);
		await fireEvent.click(screen.getByRole('button', { name: '全隊' }));
		await fireEvent.input(field('開始'), { target: { value: '3-1' } });
		await fireEvent.click(document.querySelector('[data-lane="m2"] [data-action-id="x1"]')!);
		await fireEvent.click(screen.getByRole('button', { name: '再加一個動作（從 3-1 開始）' }));
		expect(field('開始').value).toBe('3-1');
	});

	it('改動作時選了人：選人區照樣寫選了誰（「把選的人加進來」用）', async () => {
		const page = editorPage(teamFlow());
		render(Page, page.props);
		await fireEvent.click(document.querySelector('[data-action-id="x1"]')!);
		expect(picked()).toBe('沒選人・正在改：技巧·Lib（4 人）');
		page.session.selectMembers(['m1']);
		await tick();
		expect(picked()).toBe('選了 1 人：小美');
	});
});

describe('改已有動作的大類（U81）', () => {
	const note = () => document.querySelector('.action-form .roles-offer')?.textContent?.trim();

	it('技巧改成騰翻：任務角色不變，提示寫已有的動作不會自動換，旁邊可以一次換掉', async () => {
		const page = editorPage(teamFlow());
		render(Page, page.props);
		await fireEvent.click(document.querySelector('[data-action-id="x1"]')!);
		await fireEvent.change(screen.getByLabelText('大類'), { target: { value: 'tumbling' } });
		expect(page.session.flow!.actions[0].members.map((m) => m.role)).toEqual(['上層', '主底', '上層', '主底']);
		expect(note()).toBe('已經加好的動作換大類，任務角色不會自動換成騰翻的預設值 換成騰翻的預設任務角色');
	});

	it('新動作表單：改過的人留著時才提示，不說「不會自動換」', async () => {
		render(Page, editorPage(teamFlow()).props);
		await fireEvent.click(screen.getByRole('button', { name: '全隊' }));
		await fireEvent.click(screen.getByRole('combobox', { name: '小美 的任務角色' }));
		await fireEvent.click(screen.getByRole('option', { name: /^保護/ }));
		await fireEvent.change(screen.getByLabelText('大類'), { target: { value: 'tumbling' } });
		expect(note()).toBe('有人的任務角色不是騰翻的預設值 換成騰翻的預設任務角色');
	});
});
