import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeServer, flush, type FakeCloudFlow, type FakeUser } from '#lib/test-fakes.js';
import { libSample } from '#lib/test-flows.js';
import Users from './+page.svelte';

// jsdom 沒有 scrollIntoView（錯誤訊息出現時捲過去，reveal.ts）。
Element.prototype.scrollIntoView = () => {};
afterEach(() => {
	vi.useRealTimers();
});

const PW = '我們這一隊今年一定會贏 go go';
const lin: FakeUser = { email: 'lin@example.com', name: '林教練', isAdmin: true, password: PW };
const wang: FakeUser = { email: 'wang@example.com', name: '王教練', isAdmin: false, password: PW };
const mei: FakeUser = { email: 'mei@example.com', name: '陳小美', isAdmin: false };
const fang: FakeUser = { email: 'fang@example.com', name: '李小芳', isAdmin: false };
const huang: FakeUser = { email: 'huang@example.com', name: '黃教練', isAdmin: false, password: PW, disabled: true };

/** 管理使用者頁，林教練（管理員）登入著。mei 的邀請還有 5 小時，fang 的邀請過期了。 */
async function usersPage(signedIn = lin.email) {
	const fake = fakeServer({
		users: [lin, wang, mei, fang, huang].map((u) => ({ ...u })),
		links: { invite1: { email: mei.email, purpose: 'invite', hoursLeft: 5 } },
		signedIn
	});
	render(Users, { server: fake.server });
	await flush();
	return fake;
}

/** 表上某個人那一列。 */
function row(name: string): HTMLElement {
	return screen.getAllByRole('row').find((r) => within(r).queryByText(name))!;
}
const buttons = (name: string) => within(row(name)).queryAllByRole('button').map((b) => b.textContent?.trim());
const green = () => screen.getByRole('status').textContent;

describe('管理使用者頁', () => {
	it('一張表：名字、Email、狀態、按鈕；右上「＋ 加使用者」', async () => {
		await usersPage();
		expect(screen.getByRole('heading', { name: '管理使用者' })).toBeTruthy();
		const headers = screen.getAllByRole('columnheader').map((h) => h.textContent?.trim());
		expect(headers.slice(0, 3)).toEqual(['名字', 'Email', '狀態']);
		expect(screen.getByRole('button', { name: '＋ 加使用者' })).toBeTruthy();
		expect(within(row('王教練')).getByText('wang@example.com')).toBeTruthy();
	});

	it('每種狀態的字和按鈕；自己那列沒有「停用」；只有已停用的人有「刪除」', async () => {
		await usersPage();
		expect(within(row('王教練')).getByText('可以登入')).toBeTruthy();
		expect(buttons('王教練')).toEqual(['寄重設密碼信', '改 email', '停用']);
		expect(within(row('陳小美')).getByText('等他設密碼（邀請信 5 小時後過期）')).toBeTruthy();
		expect(buttons('陳小美')).toEqual(['重寄邀請', '改 email', '停用']);
		expect(within(row('李小芳')).getByText('邀請過期，他還沒設密碼')).toBeTruthy();
		expect(buttons('李小芳')).toEqual(['重寄邀請', '改 email', '停用']);
		expect(within(row('黃教練')).getByText('已停用')).toBeTruthy();
		expect(buttons('黃教練')).toEqual(['恢復', '改 email', '刪除']);
		expect(within(row('林教練')).getByText('可以登入')).toBeTruthy();
		expect(buttons('林教練')).toEqual(['寄重設密碼信', '改 email']);
	});

	it('不是管理員：看不到表', async () => {
		await usersPage(wang.email);
		expect(screen.getByText('只有管理員能看這一頁。')).toBeTruthy();
		expect(screen.queryByRole('table')).toBeNull();
	});

	it('寄重設密碼信、重寄邀請、恢復：按了直接做，表上面綠色一行', async () => {
		const { state } = await usersPage();
		await fireEvent.click(within(row('王教練')).getByRole('button', { name: '寄重設密碼信' }));
		await flush();
		expect(green()).toBe('寄了重設密碼信給 wang@example.com。');
		expect(Object.values(state.links)).toContainEqual(expect.objectContaining({ email: wang.email, purpose: 'reset' }));

		await fireEvent.click(within(row('李小芳')).getByRole('button', { name: '重寄邀請' }));
		await flush();
		expect(green()).toBe('重寄了邀請給 fang@example.com，舊的連結不能用了。');
		expect(within(row('李小芳')).getByText('等他設密碼（邀請信 24 小時後過期）')).toBeTruthy();

		await fireEvent.click(within(row('黃教練')).getByRole('button', { name: '恢復' }));
		await flush();
		expect(green()).toBe('恢復了黃教練，他用原本的密碼就能登入。');
		expect(within(row('黃教練')).getByText('可以登入')).toBeTruthy();
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('加使用者：對話框填 email、名字，按「寄邀請」；新的一列在等他設密碼', async () => {
		await usersPage();
		await fireEvent.click(screen.getByRole('button', { name: '＋ 加使用者' }));
		const dialog = screen.getByRole('dialog', { name: '加使用者' });
		expect(within(dialog).getByText('會寄一封邀請信給他，24 小時內設好密碼就能登入。名字他之後可以自己改。')).toBeTruthy();
		await fireEvent.input(within(dialog).getByLabelText('Email'), { target: { value: 'chen@example.com' } });
		await fireEvent.input(within(dialog).getByLabelText('名字'), { target: { value: '陳教練' } });
		await fireEvent.click(within(dialog).getByRole('button', { name: '寄邀請' }));
		await flush();

		expect(screen.queryByRole('dialog')).toBeNull();
		expect(green()).toBe('寄了邀請給 chen@example.com。');
		expect(within(row('陳教練')).getByText('等他設密碼（邀請信 24 小時後過期）')).toBeTruthy();
	});

	it('加使用者：名字最多 30 個字（B23），超過說最多幾個字、「寄邀請」按不下去', async () => {
		const { state } = await usersPage();
		await fireEvent.click(screen.getByRole('button', { name: '＋ 加使用者' }));
		const dialog = screen.getByRole('dialog', { name: '加使用者' });
		await fireEvent.input(within(dialog).getByLabelText('Email'), { target: { value: 'chen@example.com' } });
		await fireEvent.input(within(dialog).getByLabelText('名字'), { target: { value: '陳'.repeat(31) } });
		expect(within(dialog).getByRole('alert').textContent).toBe('名字最多 30 個字。');
		const send = within(dialog).getByRole('button', { name: '寄邀請' }) as HTMLButtonElement;
		expect(send.disabled).toBe(true);
		await fireEvent.input(within(dialog).getByLabelText('名字'), { target: { value: '陳'.repeat(30) } });
		expect(send.disabled).toBe(false);
		await fireEvent.click(send);
		await flush();
		expect(state.users.at(-1)?.name).toBe('陳'.repeat(30));
	});

	it('加使用者：同一個 email（大小寫不同）加不進去，對話框留著說原因', async () => {
		await usersPage();
		await fireEvent.click(screen.getByRole('button', { name: '＋ 加使用者' }));
		const dialog = screen.getByRole('dialog', { name: '加使用者' });
		await fireEvent.input(within(dialog).getByLabelText('Email'), { target: { value: 'WANG@example.com' } });
		await fireEvent.input(within(dialog).getByLabelText('名字'), { target: { value: '另一個王' } });
		await fireEvent.click(within(dialog).getByRole('button', { name: '寄邀請' }));
		await flush();
		expect(within(dialog).getByRole('alert').textContent).toBe('這個 email 已經有帳號了。');
		expect(screen.queryByText('另一個王')).toBeNull();
	});

	it('改 email：對話框寫現在的 email 和通知的事；改好後表上換新的', async () => {
		await usersPage();
		await fireEvent.click(within(row('王教練')).getByRole('button', { name: '改 email' }));
		const dialog = screen.getByRole('dialog', { name: '改 email：王教練' });
		expect(within(dialog).getByText('現在：wang@example.com')).toBeTruthy();
		expect(within(dialog).getByText('改好後新舊兩個信箱都會收到通知，他下次用新的 email 登入。不能跟別人重複。')).toBeTruthy();

		await fireEvent.input(within(dialog).getByLabelText('新的 email'), { target: { value: 'mei@example.com' } });
		await fireEvent.click(within(dialog).getByRole('button', { name: '改 email' }));
		await flush();
		expect(within(dialog).getByRole('alert').textContent).toBe('這個 email 已經是別人的了。');

		await fireEvent.input(within(dialog).getByLabelText('新的 email'), { target: { value: 'wang2@example.com' } });
		await fireEvent.click(within(dialog).getByRole('button', { name: '改 email' }));
		await flush();
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(within(row('王教練')).getByText('wang2@example.com')).toBeTruthy();
		expect(green()).toBe('改好了：王教練的 email 是 wang2@example.com，新舊兩個信箱都寄了通知。');
	});

	it('改 email 填一樣的（大小寫不同也算）：什麼都不做，說沒改、沒寄信；邀請照樣能用（B16）', async () => {
		const { state } = await usersPage();
		await fireEvent.click(within(row('陳小美')).getByRole('button', { name: '改 email' }));
		const dialog = screen.getByRole('dialog', { name: '改 email：陳小美' });
		await fireEvent.input(within(dialog).getByLabelText('新的 email'), { target: { value: 'MEI@example.com' } });
		await fireEvent.click(within(dialog).getByRole('button', { name: '改 email' }));
		await flush();
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(green()).toBe('陳小美的 email 本來就是 mei@example.com，沒改，也沒寄信。');
		expect(state.links.invite1).toEqual({ email: mei.email, purpose: 'invite', hoursLeft: 5 });
		expect(within(row('陳小美')).getByText('等他設密碼（邀請信 5 小時後過期）')).toBeTruthy();
	});

	it('改還沒設密碼的人的 email：對話框說會寄新的邀請；改好說已寄新的邀請（U32）', async () => {
		await usersPage();
		await fireEvent.click(within(row('李小芳')).getByRole('button', { name: '改 email' }));
		const dialog = screen.getByRole('dialog', { name: '改 email：李小芳' });
		expect(within(dialog).getByText('改好後舊信箱會收到通知，新的 email 會收到新的邀請（舊的連結不能用了）。不能跟別人重複。')).toBeTruthy();
		await fireEvent.input(within(dialog).getByLabelText('新的 email'), { target: { value: 'fang2@example.com' } });
		await fireEvent.click(within(dialog).getByRole('button', { name: '改 email' }));
		await flush();
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(green()).toBe('改好了：李小芳的 email 是 fang2@example.com，已寄新的邀請到這個信箱。');
		expect(within(row('李小芳')).getByText('等他設密碼（邀請信 24 小時後過期）')).toBeTruthy();
	});

	it('做完事的提示可以收起來（U31）', async () => {
		await usersPage();
		await fireEvent.click(within(row('王教練')).getByRole('button', { name: '寄重設密碼信' }));
		await flush();
		expect(green()).toBe('寄了重設密碼信給 wang@example.com。');
		await fireEvent.click(screen.getByRole('button', { name: '收起提示' }));
		expect(screen.queryByRole('status')).toBeNull();
	});

	it('寄重設密碼信：按過後那一列的按鈕變「已寄出」停用 30 秒，別人的照樣能按（U159）', async () => {
		const { state } = await usersPage();
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		await fireEvent.click(within(row('王教練')).getByRole('button', { name: '寄重設密碼信' }));
		await vi.advanceTimersByTimeAsync(0);
		const sent = within(row('王教練')).getByRole('button', { name: '已寄出' }) as HTMLButtonElement;
		expect(sent.disabled).toBe(true);
		expect((within(row('林教練')).getByRole('button', { name: '寄重設密碼信' }) as HTMLButtonElement).disabled).toBe(false);
		const links = Object.keys(state.links).length;
		await fireEvent.click(sent);
		await vi.advanceTimersByTimeAsync(29_000);
		expect(Object.keys(state.links).length).toBe(links);
		expect(within(row('王教練')).getByRole('button', { name: '已寄出' })).toBeTruthy();
		await vi.advanceTimersByTimeAsync(1_000);
		expect((within(row('王教練')).getByRole('button', { name: '寄重設密碼信' }) as HTMLButtonElement).disabled).toBe(false);
	});

	it('寄重設密碼信沒寄成（今天寄不出去）：不停用，可以再按', async () => {
		const { state } = await usersPage();
		state.mailQuota = true;
		await fireEvent.click(within(row('王教練')).getByRole('button', { name: '寄重設密碼信' }));
		await flush();
		expect((within(row('王教練')).getByRole('button', { name: '寄重設密碼信' }) as HTMLButtonElement).disabled).toBe(false);
	});

	it('名單可以搜尋名字或 email、照狀態篩選；沒有符合的寫出來（U155）', async () => {
		await usersPage();
		const names = () => screen.getAllByRole('row').slice(1).map((r) => r.querySelector('td')?.textContent?.trim());
		const search = screen.getByRole('searchbox', { name: '搜尋名字或 email' });
		await fireEvent.input(search, { target: { value: '王' } });
		expect(names()).toEqual(['王教練']);
		await fireEvent.input(search, { target: { value: 'HUANG' } });
		expect(names()).toEqual(['黃教練']);
		await fireEvent.input(search, { target: { value: '' } });
		const only = screen.getByRole('combobox', { name: '只看' });
		await fireEvent.change(only, { target: { value: 'waiting' } });
		expect(names()).toEqual(['陳小美', '李小芳']);
		await fireEvent.change(only, { target: { value: 'disabled' } });
		expect(names()).toEqual(['黃教練']);
		await fireEvent.change(only, { target: { value: 'active' } });
		expect(names()).toEqual(['林教練', '王教練']);
		await fireEvent.input(search, { target: { value: 'zzz' } });
		expect(screen.getByText('沒有符合的人。')).toBeTruthy();
	});

	it('新加的人看得出來：標「新加的」，搜尋、篩選清掉，看得到他（U155）', async () => {
		await usersPage();
		await fireEvent.change(screen.getByRole('combobox', { name: '只看' }), { target: { value: 'disabled' } });
		await fireEvent.click(screen.getByRole('button', { name: '＋ 加使用者' }));
		const dialog = screen.getByRole('dialog', { name: '加使用者' });
		await fireEvent.input(within(dialog).getByLabelText('Email'), { target: { value: 'chen@example.com' } });
		await fireEvent.input(within(dialog).getByLabelText('名字'), { target: { value: '陳教練' } });
		await fireEvent.click(within(dialog).getByRole('button', { name: '寄邀請' }));
		await flush();
		expect((screen.getByRole('combobox', { name: '只看' }) as HTMLSelectElement).value).toBe('all');
		expect(within(row('陳教練')).getByText('新加的')).toBeTruthy();
		expect(within(row('王教練')).queryByText('新加的')).toBeNull();
	});

	it('停用：確認框寫清楚三點，停用後他登出、狀態「已停用」', async () => {
		const { state } = await usersPage();
		await fireEvent.click(within(row('王教練')).getByRole('button', { name: '停用' }));
		const dialog = screen.getByRole('dialog', { name: '停用王教練？' });
		for (const line of [
			'他每台裝置馬上登出，還沒用的連結都不能用。',
			'他的流程、權限、記的紀錄都留著，別人照常能用。',
			'之後可以恢復，他用原本的密碼登入。'
		]) {
			expect(within(dialog).getByText(line)).toBeTruthy();
		}
		await fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(within(row('王教練')).getByText('可以登入')).toBeTruthy();

		await fireEvent.click(within(row('王教練')).getByRole('button', { name: '停用' }));
		await fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '停用' }));
		await flush();
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(within(row('王教練')).getByText('已停用')).toBeTruthy();
		expect(green()).toBe('停用了王教練。');
		expect(state.users.find((u) => u.email === wang.email)?.disabled).toBe(true);
	});

	it('寄信服務今天的額度用完了：「今天寄不出去，明天再試。」', async () => {
		const { state } = await usersPage();
		state.mailQuota = true;
		await fireEvent.click(within(row('王教練')).getByRole('button', { name: '寄重設密碼信' }));
		await flush();
		expect(screen.getByRole('alert').textContent).toBe('今天寄不出去，明天再試。');
		expect(screen.queryByRole('status')).toBeNull();

		await fireEvent.click(screen.getByRole('button', { name: '＋ 加使用者' }));
		const dialog = screen.getByRole('dialog', { name: '加使用者' });
		await fireEvent.input(within(dialog).getByLabelText('Email'), { target: { value: 'chen@example.com' } });
		await fireEvent.input(within(dialog).getByLabelText('名字'), { target: { value: '陳教練' } });
		await fireEvent.click(within(dialog).getByRole('button', { name: '寄邀請' }));
		await flush();
		expect(within(dialog).getByRole('alert').textContent).toBe('今天寄不出去，明天再試。');
	});
});

describe('管理員移交（#252）', () => {
	/** 黃教練（被停用）有 2 支流程，其中一支分享給王教練；陳小美也被停用。 */
	async function withFlows() {
		const flow = (id: string, people: FakeCloudFlow['people'] = {}): FakeCloudFlow => ({
			id,
			owner: huang.email,
			flow: libSample(),
			updatedAt: new Date(2026, 10, 6).toISOString(),
			people
		});
		const fake = fakeServer({
			users: [lin, wang, { ...mei, disabled: true }, fang, huang].map((u) => ({ ...u })),
			signedIn: lin.email,
			flows: [flow('c1', { [wang.email]: 'viewer' }), flow('c2')]
		});
		render(Users, { server: fake.server });
		await flush();
		return fake;
	}

	it('被停用又有流程：「已停用・他有 N 支流程」和［移交 N 支流程］；沒流程的只有「已停用」', async () => {
		await withFlows();
		expect(within(row('黃教練')).getByText('已停用・他有 2 支流程')).toBeTruthy();
		expect(buttons('黃教練')).toEqual(['恢復', '移交 2 支流程', '改 email', '刪除']);
		expect(within(row('陳小美')).getByText('已停用')).toBeTruthy();
		expect(buttons('陳小美')).toEqual(['恢復', '改 email', '刪除']);
	});

	it('對話框輸入接手的人的 email；擋沒帳號、交給他自己、接手的人被停用；全部交給同一個人', async () => {
		const { state } = await withFlows();
		await fireEvent.click(within(row('黃教練')).getByRole('button', { name: '移交 2 支流程' }));
		const dialog = screen.getByRole('dialog', { name: '移交黃教練的流程' });
		expect(within(dialog).getByText('接手的人變成擁有者，黃教練變成這些流程的編輯者。你看不到是哪幾支流程。')).toBeTruthy();
		const email = within(dialog).getByLabelText('黃教練有 2 支流程。全部交給：');
		const submit = async (value: string) => {
			await fireEvent.input(email, { target: { value } });
			await fireEvent.click(within(dialog).getByRole('button', { name: '移交 2 支流程' }));
			await flush();
		};
		await submit('nobody@example.com');
		expect(within(dialog).getByRole('alert').textContent).toBe('這個 email 沒有帳號。');
		await submit('HUANG@example.com');
		expect(within(dialog).getByRole('alert').textContent).toBe('不能交給他自己。');
		await submit('mei@example.com');
		expect(within(dialog).getByRole('alert').textContent).toBe('陳小美被停用了，不能移交給他。');
		expect(state.flows.map((f) => f.owner)).toEqual([huang.email, huang.email]);

		await submit('wang@example.com');
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(green()).toBe('移交了黃教練的 2 支流程給 wang@example.com。');
		expect(state.flows.map((f) => [f.owner, f.people])).toEqual([
			[wang.email, { [huang.email]: 'editor' }],
			[wang.email, { [huang.email]: 'editor' }]
		]);
		expect(within(row('黃教練')).getByText('已停用')).toBeTruthy();
		expect(buttons('黃教練')).toEqual(['恢復', '改 email', '刪除']);
	});
	it('接手的人可以從名單挑（不含他自己和被停用的人）；綠字寫帳號的 email（U154）', async () => {
		await withFlows();
		await fireEvent.click(within(row('黃教練')).getByRole('button', { name: '移交 2 支流程' }));
		const dialog = screen.getByRole('dialog', { name: '移交黃教練的流程' });
		const email = within(dialog).getByLabelText('黃教練有 2 支流程。全部交給：') as HTMLInputElement;
		const options = [...(email.list?.options ?? [])].map((o) => [o.value, o.textContent]);
		expect(options).toEqual([
			[lin.email, '林教練'],
			[wang.email, '王教練'],
			[fang.email, '李小芳']
		]);
		await fireEvent.input(email, { target: { value: 'WANG@Example.com' } });
		await fireEvent.click(within(dialog).getByRole('button', { name: '移交 2 支流程' }));
		await flush();
		expect(green()).toBe('移交了黃教練的 2 支流程給 wang@example.com。');
	});
});

describe('刪除帳號（#369）', () => {
	/** 黃教練（被停用）有 2 支流程，一支分享給王教練；林教練的流程分享給黃教練。 */
	async function withFlows() {
		const flow = (id: string, owner: string, people: FakeCloudFlow['people'] = {}): FakeCloudFlow => ({
			id,
			owner,
			flow: libSample(),
			updatedAt: new Date(2026, 10, 6).toISOString(),
			people
		});
		const fake = fakeServer({
			users: [lin, wang, mei, fang, huang].map((u) => ({ ...u })),
			signedIn: lin.email,
			flows: [flow('c1', huang.email, { [wang.email]: 'viewer' }), flow('c2', huang.email), flow('c3', lin.email, { [huang.email]: 'editor' })]
		});
		render(Users, { server: fake.server });
		await flush();
		return fake;
	}

	it('確認框寫清楚會刪掉什麼；取消什麼都不做', async () => {
		const { state } = await withFlows();
		await fireEvent.click(within(row('黃教練')).getByRole('button', { name: '刪除' }));
		const dialog = screen.getByRole('dialog', { name: '刪除黃教練的帳號？' });
		for (const line of [
			'他的 email、名字、密碼都刪掉，不能恢復。',
			'他擁有的 2 支流程一起刪掉，有權限的人會看到「被擁有者刪掉了」。',
			'他在別人流程上的權限拿掉；他記的紀錄、改過的地方留著，但不寫是誰。',
			'會寄信告訴他刪好了。之後同一個 email 可以再邀請，是新的帳號。'
		]) {
			expect(within(dialog).getByText(line)).toBeTruthy();
		}
		await fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(state.users.some((u) => u.email === huang.email)).toBe(true);
	});

	it('刪掉：表上沒有他，他的流程不見了，別人的流程名單上沒有他', async () => {
		const { state } = await withFlows();
		await fireEvent.click(within(row('黃教練')).getByRole('button', { name: '刪除' }));
		await fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '刪除帳號' }));
		await flush();
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(green()).toBe('刪掉了黃教練的帳號，寄了信告訴他。');
		expect(screen.queryByText('黃教練')).toBeNull();
		expect(state.users.some((u) => u.email === huang.email)).toBe(false);
		expect(state.flows.map((f) => [f.id, f.people])).toEqual([['c3', {}]]);
	});

	it('有流程的人：確認框提醒要留下流程先移交，按了換成移交的對話框（U158）', async () => {
		await withFlows();
		await fireEvent.click(within(row('黃教練')).getByRole('button', { name: '刪除' }));
		const dialog = screen.getByRole('dialog', { name: '刪除黃教練的帳號？' });
		expect(within(dialog).getByText('要留下這些流程，先移交給別人。')).toBeTruthy();
		await fireEvent.click(within(dialog).getByRole('button', { name: '移交 2 支流程' }));
		expect(screen.getByRole('dialog', { name: '移交黃教練的流程' })).toBeTruthy();
	});

	it('沒有流程的人：確認框不提流程', async () => {
		await usersPage();
		await fireEvent.click(within(row('黃教練')).getByRole('button', { name: '刪除' }));
		const dialog = screen.getByRole('dialog', { name: '刪除黃教練的帳號？' });
		expect(within(dialog).queryByText(/支流程/)).toBeNull();
	});

	it('寄信服務今天的額度用完了：沒刪，對話框留著說原因', async () => {
		const { state } = await usersPage();
		state.mailQuota = true;
		await fireEvent.click(within(row('黃教練')).getByRole('button', { name: '刪除' }));
		const dialog = screen.getByRole('dialog');
		await fireEvent.click(within(dialog).getByRole('button', { name: '刪除帳號' }));
		await flush();
		expect(within(dialog).getByRole('alert').textContent).toBe('今天寄不出去，明天再試。');
		expect(state.users.some((u) => u.email === huang.email)).toBe(true);
	});
});

describe('要求刪除帳號（#370）', () => {
	it('他自己要求刪的：寫「要求刪除・日期」，有流程也沒有「移交」；「恢復」之後他又登得進來', async () => {
		const requested: FakeUser = { ...huang, deleteRequested: new Date(2026, 10, 7, 12).toISOString() };
		const fake = fakeServer({
			users: [lin, wang, requested].map((u) => ({ ...u })),
			signedIn: lin.email,
			flows: [{ id: 'c1', owner: huang.email, flow: libSample(), updatedAt: new Date(2026, 10, 6).toISOString() }]
		});
		render(Users, { server: fake.server });
		await flush();
		expect(within(row('黃教練')).getByText('要求刪除・2026-11-07')).toBeTruthy();
		expect(buttons('黃教練')).toEqual(['恢復', '改 email', '刪除']);
		// 不能移交，刪除的確認框也不叫人先移交（U158）
		await fireEvent.click(within(row('黃教練')).getByRole('button', { name: '刪除' }));
		expect(within(screen.getByRole('dialog')).queryByText(/移交/)).toBeNull();
		await fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '取消' }));

		await fireEvent.click(within(row('黃教練')).getByRole('button', { name: '恢復' }));
		await flush();
		expect(within(row('黃教練')).getByText('可以登入')).toBeTruthy();
		fake.state.signedIn = null;
		expect(await fake.server.login(huang.email, PW)).toBe('ok');
	});
});
