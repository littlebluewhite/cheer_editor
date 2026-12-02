// 頁面：規則警告和流程設定（#161）。
// 警告一條一行、各有小標題，點了打開流程設定；秒數填 0 被擋、說原因；沒有口號段時寫法中性；
// 恢復預設；在流程設定新增、改名、刪除自訂任務角色。
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { addCustomRole, CELL_M, DEFAULT_TIME_RULES, updateTimeRules, type Flow } from '#lib/core';
import { editorPage, teamFlow, fromMenu } from '#lib/test-fakes.js';
import { flowOf } from '#lib/test-flows.js';
import Page from './+page.svelte';

// jsdom 沒有 scrollIntoView。
Element.prototype.scrollIntoView = () => {};

afterEach(cleanup);

const warningList = () => screen.getByRole('list', { name: '規則警告' });

async function openSettings() {
	await fromMenu('流程設定');
	return screen.getByRole('dialog', { name: '流程設定' });
}

/** teamFlow（只有音樂段）加一個自訂任務角色「中心」，小A 在 Lib 裡是中心。 */
function withCustomRole(): Flow {
	const flow = flowOf(addCustomRole(teamFlow(), { name: '中心', meaning: '站正中間' }));
	return {
		...flow,
		actions: flow.actions.map((a) => ({
			...a,
			members: a.members.map((m) => (m.memberId === 'm2' ? { ...m, role: '中心' } : m))
		}))
	};
}

describe('規則警告', () => {
	it('兩條警告：兩行、各有小標題；點一條打開流程設定', async () => {
		// 只有音樂段（沒有口號段），音樂段上限 1 秒
		render(Page, editorPage(flowOf(updateTimeRules(teamFlow(), { maxMusicSec: 1 }))).props);
		const items = within(warningList()).getAllByRole('listitem');
		expect(items).toHaveLength(2);
		expect(items.map((li) => li.querySelector('b')?.textContent)).toEqual(['還沒有口號段', '音樂段太長']);

		await fireEvent.click(within(items[1]).getByRole('button'));
		expect(screen.getByRole('dialog', { name: '流程設定' })).toBeTruthy();
	});

	it('規則警告說這是比賽規則的提醒、可以在流程設定關掉；點了打開流程設定（U52）', async () => {
		render(Page, editorPage(teamFlow()).props);
		const warning = within(warningList()).getByRole('button');
		expect(warning.textContent).toContain('還沒有口號段');
		expect(warning.textContent).toContain('比賽規則提醒，點這裡到流程設定改或關掉');
		await fireEvent.click(warning);
		expect(screen.getByRole('dialog', { name: '流程設定' })).toBeTruthy();
	});

	it('超過時間：寫成「共…，上限…（多…）」，不會讀成多了上限那麼多（U69）', async () => {
		// teamFlow 的音樂段 4 個八拍、150 BPM：12.8 秒；上限 1 秒、整支上限 2 秒
		render(Page, editorPage(flowOf(updateTimeRules(teamFlow(), { minChantSec: 1, maxMusicSec: 1, maxTotalSec: 2 }))).props);
		const text = warningList().textContent!;
		expect(text).toContain('音樂段共 0:12.8，上限 0:01.0（多 0:11.8）');
		expect(text).toContain('整支流程共 0:12.8，上限 0:02.0（多 0:10.8）');
	});

	it('沒有口號段：不寫「少於 30 秒」', async () => {
		render(Page, editorPage(teamFlow()).props);
		const text = warningList().textContent!;
		expect(text).toContain('還沒有口號段');
		expect(text).not.toContain('少於');
	});
});

describe('流程設定的規則警告', () => {
	it('秒數填 0：被擋，退回原本的值並說原因', async () => {
		render(Page, editorPage(teamFlow()).props);
		const dialog = await openSettings();
		const min = within(dialog).getByLabelText('口號段加起來最少（秒）') as HTMLInputElement;
		await fireEvent.change(min, { target: { value: '0' } });
		expect(min.value).toBe('30');
		expect(within(dialog).getByRole('alert').textContent).toContain('秒數要大於 0');
	});

	it('秒數打英文、清空：錯誤寫的就是這件事，不說「要大於 0」（U93）', async () => {
		render(Page, editorPage(teamFlow()).props);
		const dialog = await openSettings();
		const min = within(dialog).getByLabelText('口號段加起來最少（秒）') as HTMLInputElement;
		await fireEvent.change(min, { target: { value: 'abc' } });
		expect(min.value).toBe('30');
		expect(within(dialog).getByRole('alert').textContent).toBe('「口號段加起來最少（秒）」退回原本的值：「abc」不是數字');
		await fireEvent.input(min, { target: { value: '' } });
		await fireEvent.change(min);
		expect(min.value).toBe('30');
		expect(within(dialog).getByRole('alert').textContent).toBe('「口號段加起來最少（秒）」退回原本的值：請打數字');
	});

	it('整支流程最多打 99999.5：被擋、說上限（U133）', async () => {
		const page = editorPage(teamFlow());
		render(Page, page.props);
		const dialog = await openSettings();
		const total = within(dialog).getByLabelText('整支流程最多（秒）') as HTMLInputElement;
		await fireEvent.change(total, { target: { value: '99999.5' } });
		expect(total.value).toBe('180');
		expect(within(dialog).getByRole('alert').textContent).toContain('「整支流程最多」不能超過 600 秒');
		expect(page.session.flow!.timeRules.maxTotalSec).toBe(180);
	});

	it('秒數打全形「２００」、再打一樣的「 ２００．０」：收下，欄位改成顯示 200（第 139 條）', async () => {
		const page = editorPage(teamFlow());
		render(Page, page.props);
		const dialog = await openSettings();
		const total = within(dialog).getByLabelText('整支流程最多（秒）') as HTMLInputElement;
		await fireEvent.change(total, { target: { value: '２００' } });
		expect(page.session.flow!.timeRules.maxTotalSec).toBe(200);
		expect(total.value).toBe('200');
		await fireEvent.change(total, { target: { value: ' ２００．０' } });
		expect(total.value).toBe('200');
	});

	it('互相矛盾被擋：口號段最少不能比整支流程最多還多', async () => {
		render(Page, editorPage(teamFlow()).props);
		const dialog = await openSettings();
		await fireEvent.change(within(dialog).getByLabelText('整支流程最多（秒）'), { target: { value: '20' } });
		expect(within(dialog).getByRole('alert').textContent).toMatch(/「整支流程最多」/);
	});

	it('恢復預設：三個數字和開關都回到預設', async () => {
		const page = editorPage(flowOf(updateTimeRules(teamFlow(), { on: false, minChantSec: 10 })));
		render(Page, page.props);
		const dialog = await openSettings();
		await fireEvent.click(within(dialog).getByRole('button', { name: '恢復預設' }));
		expect(page.session.flow!.timeRules).toEqual(DEFAULT_TIME_RULES);
		expect((within(dialog).getByLabelText('口號段加起來最少（秒）') as HTMLInputElement).value).toBe('30');
		expect((within(dialog).getByRole('button', { name: '恢復預設' }) as HTMLButtonElement).disabled).toBe(true);
	});
});

describe('流程設定的自訂任務角色', () => {
	it('改名：動作裡的人跟著改', async () => {
		const page = editorPage(withCustomRole());
		render(Page, page.props);
		const dialog = await openSettings();
		await fireEvent.change(within(dialog).getByLabelText('「中心」的名稱'), { target: { value: '正中' } });
		const flow = page.session.flow!;
		expect(flow.customRoles.map((r) => r.name)).toEqual(['正中']);
		expect(flow.actions[0].members.find((m) => m.memberId === 'm2')!.role).toBe('正中');
	});

	it('新增', async () => {
		const page = editorPage(teamFlow());
		render(Page, page.props);
		const dialog = await openSettings();
		await fireEvent.input(within(dialog).getByLabelText('新的自訂任務角色'), { target: { value: '尾巴' } });
		await fireEvent.click(within(dialog).getByRole('button', { name: '新增任務角色' }));
		expect(page.session.flow!.customRoles.map((r) => r.name)).toEqual(['尾巴']);
		expect(within(dialog).getByLabelText('「尾巴」的名稱')).toBeTruthy();
	});

	it('刪除有人用的：先列出動作問，確定才刪', async () => {
		const page = editorPage(withCustomRole());
		render(Page, page.props);
		const dialog = await openSettings();
		await fireEvent.click(within(dialog).getByRole('button', { name: '刪除任務角色「中心」' }));
		expect(page.session.flow!.customRoles).toHaveLength(1);
		await fireEvent.click(within(dialog).getByRole('button', { name: '確定刪除' }));
		expect(page.session.flow!.customRoles).toEqual([]);
		expect(page.session.flow!.actions[0].members.find((m) => m.memberId === 'm2')!.role).toBeNull();
	});
});

describe('調整場地（#169）', () => {
	const strips = () => document.querySelectorAll('[data-strip-number]').length;
	const SNAPPED = '已調整場地：大家吸附到新格子，改回原本的場地也不會回原位；要回原狀請按復原';

	it('9 條直放改 5 條橫放：場地條數變了；關掉按 ⌘Z 回來', async () => {
		const page = editorPage(teamFlow());
		render(Page, page.props);
		expect(strips()).toBe(9);
		const dialog = await openSettings();
		expect(dialog.textContent).not.toContain('建好之後不能換');
		await fireEvent.input(within(dialog).getByLabelText('條數'), { target: { value: '5' } });
		await fireEvent.click(within(dialog).getByLabelText('橫放'));
		await fireEvent.click(within(dialog).getByRole('button', { name: '調整場地' }));
		expect(page.session.flow!.field).toEqual({ strips: 5, layout: 'horizontal' });
		expect(strips()).toBe(5);

		await fireEvent.click(within(dialog).getByRole('button', { name: '關閉' }));
		await fireEvent.keyDown(window, { key: 'z', metaKey: true });
		expect(page.session.flow!.field).toEqual({ strips: 9, layout: 'vertical' });
		expect(strips()).toBe(9);
	});

	it('調整好了：說大家吸到新格子、改回去不會回原位，要回原狀按復原（N31）', async () => {
		render(Page, editorPage(teamFlow()).props);
		const dialog = await openSettings();
		await fireEvent.input(within(dialog).getByLabelText('條數'), { target: { value: '4' } });
		await fireEvent.click(within(dialog).getByRole('button', { name: '調整場地' }));
		expect(within(dialog).getByRole('status').textContent).toBe(SNAPPED);
	});

	it('條數不對被擋後再打條數、換直放／橫放：原因收掉，條數不再標紅', async () => {
		render(Page, editorPage(teamFlow()).props);
		const dialog = await openSettings();
		const input = within(dialog).getByLabelText('條數');
		const block = async () => {
			await fireEvent.input(input, { target: { value: '13' } });
			await fireEvent.click(within(dialog).getByRole('button', { name: '調整場地' }));
			expect(within(dialog).getByRole('alert').textContent).toContain('條數要是 1–12 的整數');
			expect(input.getAttribute('aria-invalid')).toBe('true');
		};
		await block();
		await fireEvent.input(input, { target: { value: '5' } });
		expect(within(dialog).queryByRole('alert')).toBeNull();
		expect(input.getAttribute('aria-invalid')).toBeNull();
		await block();
		await fireEvent.click(within(dialog).getByLabelText('橫放'));
		expect(within(dialog).queryByRole('alert')).toBeNull();
	});

	it('調整好了在對話框裡按 ⌘Z：場地回來，「要回原狀請按復原」那行收掉（B42）', async () => {
		const page = editorPage(teamFlow());
		render(Page, page.props);
		const dialog = await openSettings();
		const input = within(dialog).getByLabelText('條數');
		await fireEvent.input(input, { target: { value: '7' } });
		await fireEvent.keyDown(input, { key: 'Enter' });
		expect(page.session.flow!.field.strips).toBe(7);
		expect(within(dialog).getByRole('status').textContent).toBe(SNAPPED);
		await fireEvent.keyDown(dialog, { key: 'z', metaKey: true });
		expect(page.session.flow!.field.strips).toBe(9);
		expect(within(dialog).queryByRole('status')).toBeNull();
	});

	it('改了場地直接關（關掉就套用）：關掉後提示一樣說改回去不會回原位（N31）', async () => {
		const page = editorPage(teamFlow());
		render(Page, page.props);
		const dialog = await openSettings();
		await fireEvent.input(within(dialog).getByLabelText('條數'), { target: { value: '4' } });
		await fireEvent.click(within(dialog).getByRole('button', { name: '關閉' }));
		expect(page.session.notice).toBe('已調整場地；大家吸附到新格子，改回原本的場地也不會回原位');
		expect(page.session.noticeButton?.label).toBe('復原');
	});

	it('條數不對：被擋、說原因', async () => {
		render(Page, editorPage(teamFlow()).props);
		const dialog = await openSettings();
		await fireEvent.input(within(dialog).getByLabelText('條數'), { target: { value: '13' } });
		await fireEvent.click(within(dialog).getByRole('button', { name: '調整場地' }));
		expect(within(dialog).getByRole('alert').textContent).toContain('條數要是 1–12 的整數');
	});
});

/** teamFlow 的開頭那張只放小美、小A，相隔一格：9 條改 1 條時寬度縮成 1/9，兩人吸到同一點。 */
function closePair(): Flow {
	const flow = teamFlow();
	return { ...flow, formations: [{ ...flow.formations[0], pos: { m1: [0, 0], m2: [CELL_M, 0] } }] };
}

describe('流程設定：關掉就套用、Enter 套用、改小先提醒（#219）', () => {
	it('改了場地沒按「調整場地」就關：照樣調整', async () => {
		const page = editorPage(teamFlow());
		render(Page, page.props);
		const dialog = await openSettings();
		await fireEvent.input(within(dialog).getByLabelText('條數'), { target: { value: '5' } });
		await fireEvent.click(within(dialog).getByLabelText('橫放'));
		await fireEvent.click(within(dialog).getByRole('button', { name: '關閉' }));
		expect(page.session.flow!.field).toEqual({ strips: 5, layout: 'horizontal' });
		expect(screen.queryByRole('dialog', { name: '流程設定' })).toBeNull();
	});

	it('關掉時條數不對：不關、退回原本的條數並說原因；再關就關了', async () => {
		const page = editorPage(teamFlow());
		render(Page, page.props);
		const dialog = await openSettings();
		const input = within(dialog).getByLabelText('條數') as HTMLInputElement;
		await fireEvent.input(input, { target: { value: '13' } });
		await fireEvent.click(within(dialog).getByRole('button', { name: '關閉' }));
		expect(screen.getByRole('dialog', { name: '流程設定' })).toBeTruthy();
		expect(within(dialog).getByRole('alert').textContent).toContain('條數要是 1–12 的整數');
		expect(input.value).toBe('9');
		await fireEvent.click(within(dialog).getByRole('button', { name: '關閉' }));
		expect(screen.queryByRole('dialog', { name: '流程設定' })).toBeNull();
		expect(page.session.flow!.field).toEqual({ strips: 9, layout: 'vertical' });
	});

	it('條數欄按 Enter：調整場地', async () => {
		const page = editorPage(teamFlow());
		render(Page, page.props);
		const dialog = await openSettings();
		const input = within(dialog).getByLabelText('條數');
		input.focus();
		await fireEvent.input(input, { target: { value: '7' } });
		await fireEvent.keyDown(input, { key: 'Enter' });
		expect(page.session.flow!.field).toEqual({ strips: 7, layout: 'vertical' });
	});

	it('流程名字、秒數欄按 Enter：套用', async () => {
		const page = editorPage(teamFlow());
		render(Page, page.props);
		const dialog = await openSettings();
		const name = within(dialog).getByLabelText('流程名字');
		name.focus();
		await fireEvent.input(name, { target: { value: '決賽' } });
		await fireEvent.keyDown(name, { key: 'Enter' });
		expect(page.session.flow!.name).toBe('決賽');
		const total = within(dialog).getByLabelText('整支流程最多（秒）');
		total.focus();
		await fireEvent.input(total, { target: { value: '150' } });
		await fireEvent.keyDown(total, { key: 'Enter' });
		expect(page.session.flow!.timeRules.maxTotalSec).toBe(150);
	});

	it('改小會讓人疊在一起：先列出哪張站位誰疊在一起，按「照樣調整」才調整', async () => {
		const page = editorPage(closePair());
		render(Page, page.props);
		const dialog = await openSettings();
		await fireEvent.input(within(dialog).getByLabelText('條數'), { target: { value: '1' } });
		await fireEvent.click(within(dialog).getByRole('button', { name: '調整場地' }));
		expect(page.session.flow!.field.strips).toBe(9);
		expect(dialog.textContent).toContain('會疊在一起');
		expect(dialog.textContent).toContain('站位 1：小美、小A');
		await fireEvent.click(within(dialog).getByRole('button', { name: '照樣調整' }));
		expect(page.session.flow!.field.strips).toBe(1);
	});

	it('改成 2 條：兩人調完只差 1/4 格（沒在同一點，但圓點疊在一起）也先問（U18）', async () => {
		const page = editorPage(closePair()); // 9 條，兩人相隔 1 格
		render(Page, page.props);
		const dialog = await openSettings();
		const strips = within(dialog).getByLabelText('條數');
		await fireEvent.input(strips, { target: { value: '2' } });
		await fireEvent.keyDown(strips, { key: 'Enter' });
		expect(page.session.flow!.field.strips).toBe(9);
		expect(dialog.textContent).toContain('這樣調整，這些人會疊在一起（之後可以再拖開）：');
		expect(dialog.textContent).toContain('站位 1：小美、小A');
	});

	it('改小會疊人時直接關：先問、不關；取消就退回原本的條數', async () => {
		const page = editorPage(closePair());
		render(Page, page.props);
		const dialog = await openSettings();
		const input = within(dialog).getByLabelText('條數') as HTMLInputElement;
		await fireEvent.input(input, { target: { value: '1' } });
		await fireEvent.click(within(dialog).getByRole('button', { name: '關閉' }));
		expect(screen.getByRole('dialog', { name: '流程設定' })).toBeTruthy();
		expect(dialog.textContent).toContain('會疊在一起');
		await fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
		expect(input.value).toBe('9');
		expect(page.session.flow!.field.strips).toBe(9);
	});

	it('疊人的確認框開著時按 ×：不調整、對話框就關了，不會默默把條數改回去還要再按一次 ×（N39）', async () => {
		const page = editorPage(closePair());
		render(Page, page.props);
		const dialog = await openSettings();
		await fireEvent.input(within(dialog).getByLabelText('條數'), { target: { value: '1' } });
		await fireEvent.click(within(dialog).getByRole('button', { name: '調整場地' }));
		expect(dialog.textContent).toContain('會疊在一起');
		await fireEvent.click(within(dialog).getByRole('button', { name: '關閉' }));
		expect(screen.queryByRole('dialog', { name: '流程設定' })).toBeNull();
		expect(page.session.flow!.field.strips).toBe(9);
	});

	it('疊人的確認框開著時按 Esc：只收掉確認框、條數退回，對話框還開著', async () => {
		const page = editorPage(closePair());
		render(Page, page.props);
		const dialog = await openSettings();
		const input = within(dialog).getByLabelText('條數') as HTMLInputElement;
		await fireEvent.input(input, { target: { value: '1' } });
		await fireEvent.click(within(dialog).getByRole('button', { name: '調整場地' }));
		await fireEvent.keyDown(window, { key: 'Escape' });
		expect(dialog.textContent).not.toContain('會疊在一起');
		expect(input.value).toBe('9');
		expect(screen.getByRole('dialog', { name: '流程設定' })).toBeTruthy();
	});
});

describe('點規則警告帶到出問題的地方、關掉的警告看得出來（#219）', () => {
	it('點「音樂段太長」：打開流程設定，焦點在「音樂段加起來最多」', async () => {
		render(Page, editorPage(flowOf(updateTimeRules(teamFlow(), { maxMusicSec: 1 }))).props);
		const item = within(warningList())
			.getAllByRole('listitem')
			.find((li) => li.textContent!.includes('音樂段太長'))!;
		await fireEvent.click(within(item).getByRole('button'));
		const dialog = screen.getByRole('dialog', { name: '流程設定' });
		expect(document.activeElement).toBe(within(dialog).getByLabelText('音樂段加起來最多（秒）'));
	});

	it('點「還沒有口號段」：焦點在「口號段加起來最少」', async () => {
		render(Page, editorPage(teamFlow()).props);
		await fireEvent.click(within(warningList()).getByRole('button'));
		const dialog = screen.getByRole('dialog', { name: '流程設定' });
		expect(document.activeElement).toBe(within(dialog).getByLabelText('口號段加起來最少（秒）'));
	});

	it('關掉的規則警告：左邊欄寫「規則警告關著」，點了到流程設定的開關', async () => {
		render(Page, editorPage(flowOf(updateTimeRules(teamFlow(), { on: false }))).props);
		expect(screen.queryByRole('list', { name: '規則警告' })).toBeNull();
		const off = screen.getByRole('button', { name: /規則警告關著/ });
		expect(off.textContent).toContain('流程設定');
		await fireEvent.click(off);
		const dialog = screen.getByRole('dialog', { name: '流程設定' });
		expect(document.activeElement).toBe(within(dialog).getByRole('checkbox', { name: /規則警告/ }));
		expect(dialog.textContent).toContain('關著');
	});
});

/** a 在 b 前面（文件順序）。 */
const before = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('流程設定的錯誤寫在那一格旁邊（U03）', () => {
	it('口號段最少打 200 按 Enter：原因寫在那一格下面（下一格前面），那一格標紅；再打就收掉', async () => {
		render(Page, editorPage(teamFlow()).props);
		const dialog = within(await openSettings());
		const min = dialog.getByLabelText('口號段加起來最少（秒）');
		await fireEvent.input(min, { target: { value: '200' } });
		await fireEvent.change(min, { target: { value: '200' } });
		const alert = dialog.getByRole('alert');
		expect(min.getAttribute('aria-invalid')).toBe('true');
		expect(min.getAttribute('aria-errormessage')).toBe(alert.id);
		expect(before(min, alert) && before(alert, dialog.getByLabelText('音樂段加起來最多（秒）'))).toBe(true);
		await fireEvent.input(min, { target: { value: '20' } });
		expect(dialog.queryByRole('alert')).toBeNull();
		expect(min.getAttribute('aria-invalid')).toBeNull();
	});

	it('流程名字清空被擋：原因寫在名字下面（場地前面），名字標紅', async () => {
		render(Page, editorPage(teamFlow()).props);
		const dialog = within(await openSettings());
		const name = dialog.getByLabelText('流程名字');
		await fireEvent.change(name, { target: { value: '   ' } });
		const alert = dialog.getByRole('alert');
		expect(name.getAttribute('aria-invalid')).toBe('true');
		expect(before(name, alert) && before(alert, dialog.getByLabelText('條數'))).toBe(true);
	});

	it('任務角色名字被擋：原因寫在那個角色下面（新增角色那一格前面）', async () => {
		render(Page, editorPage(withCustomRole()).props);
		const dialog = within(await openSettings());
		const role = dialog.getByDisplayValue('中心');
		await fireEvent.change(role, { target: { value: '' } });
		const alert = dialog.getByRole('alert');
		expect(before(role, alert) && before(alert, dialog.getByLabelText('新的自訂任務角色'))).toBe(true);
	});
});
