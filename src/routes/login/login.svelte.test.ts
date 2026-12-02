import { fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeOfflineStore, fakeServer, flush } from '#lib/test-fakes.js';
import Login from './+page.svelte';

// jsdom 沒有 scrollIntoView（錯誤訊息出現時捲過去，reveal.ts）。
Element.prototype.scrollIntoView = () => {};

const lin = { email: 'lin@example.com', name: '林教練', isAdmin: false, password: '我們這一隊今年一定會贏 go go' };

/** 登入頁；went 是登入後要去的網址。 */
function loginPage(search = '', signedIn: string | null = null) {
	history.replaceState(null, '', `/login${search}`);
	const fake = fakeServer({ users: [lin], signedIn });
	const went: string[] = [];
	render(Login, { server: fake.server, go: (url: string) => went.push(url) });
	return { ...fake, went };
}

async function submit(email: string, password: string) {
	await fireEvent.input(screen.getByLabelText('Email'), { target: { value: email } });
	await fireEvent.input(screen.getByLabelText('密碼'), { target: { value: password } });
	await fireEvent.click(screen.getByRole('button', { name: '登入' }));
	await flush();
}

describe('登入頁', () => {
	beforeEach(() => history.replaceState(null, '', '/'));
	afterEach(() => vi.useRealTimers());

	it('有 Email、密碼、登入；寫「沒有帳號？請管理員加你。」和不登入也能用，「回首頁」連到首頁', () => {
		loginPage();
		expect(screen.getByRole('heading', { name: '登入' })).toBeTruthy();
		expect(screen.getByLabelText('Email').getAttribute('autocomplete')).toBe('username');
		expect(screen.getByLabelText('密碼').getAttribute('autocomplete')).toBe('current-password');
		expect(screen.getByText('沒有帳號？請管理員加你。')).toBeTruthy();
		expect(screen.getByText(/不登入也能用：/).textContent).toBe('不登入也能用：回首頁，流程只存在這台裝置。');
		const home = screen.getAllByRole('link', { name: '回首頁' });
		expect(home.every((a) => a.getAttribute('href') === '/')).toBe(true);
	});

	it('密碼旁邊「顯示」：按了看得到打的字，按鈕變「隱藏」（U143）', async () => {
		loginPage();
		const password = screen.getByLabelText('密碼') as HTMLInputElement;
		expect(password.type).toBe('password');
		await fireEvent.click(screen.getByRole('button', { name: '顯示' }));
		expect(password.type).toBe('text');
		await fireEvent.click(screen.getByRole('button', { name: '隱藏' }));
		expect(password.type).toBe('password');
	});

	it('打錯：「email 或密碼不對」，下面小字說帳號可能被停用、請找管理員（U142）；沒有這個人、被停用也一樣', async () => {
		const { went, state } = loginPage();
		state.users.push({ email: 'wang@example.com', name: '王教練', isAdmin: false, password: lin.password, disabled: true });
		for (const [email, password] of [
			['lin@example.com', '不對的密碼不對的密碼不對的密碼'],
			['nobody@example.com', lin.password],
			['wang@example.com', lin.password]
		]) {
			await submit(email, password);
			const alert = screen.getByRole('alert');
			expect(alert.textContent).toContain('email 或密碼不對');
			expect(alert.textContent).toContain('一直進不去？帳號可能停用了（例：要求刪除帳號），請找管理員。');
		}
		expect(went).toEqual([]);
	});

	it('已經登入了：寫「你已經登入了」和是誰，給「回首頁」，沒有登入表單（U141）', async () => {
		loginPage('', lin.email);
		await flush();
		expect(screen.getByRole('heading', { name: '你已經登入了' })).toBeTruthy();
		expect(screen.getByText('現在登入的是林教練（lin@example.com）。')).toBeTruthy();
		expect(screen.getAllByRole('link', { name: '回首頁' }).some((a) => a.closest('main'))).toBe(true);
		expect(screen.queryByLabelText('密碼')).toBeNull();
	});

	it('問不到伺服器是誰登入：照樣給登入表單', async () => {
		history.replaceState(null, '', '/login');
		const fake = fakeServer({ users: [lin], signedIn: lin.email });
		fake.state.unreachable = true;
		render(Login, { server: fake.server, go: () => {} });
		await flush();
		expect(screen.getByLabelText('密碼')).toBeTruthy();
		expect(screen.queryByRole('heading', { name: '你已經登入了' })).toBeNull();
	});

	it('試太多次：寫幾點可以再試，到了那時候紅字自己收掉（U137）', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
		vi.setSystemTime(new Date(2026, 11, 3, 18, 40, 10));
		const { state } = loginPage();
		state.retryAfter = 30;
		await fireEvent.input(screen.getByLabelText('Email'), { target: { value: 'lin@example.com' } });
		await fireEvent.input(screen.getByLabelText('密碼'), { target: { value: lin.password } });
		await fireEvent.click(screen.getByRole('button', { name: '登入' }));
		await vi.advanceTimersByTimeAsync(0);
		expect(screen.getByRole('alert').textContent).toContain('試太多次了，請 18:40:40 以後再試');
		await vi.advanceTimersByTimeAsync(29_000);
		expect(screen.getByRole('alert')).toBeTruthy();
		await vi.advanceTimersByTimeAsync(1_000);
		expect(screen.queryByRole('alert')).toBeNull();

		// 一分鐘以上：寫到分（進位，不會說早了）
		state.retryAfter = 90;
		await fireEvent.click(screen.getByRole('button', { name: '登入' }));
		await vi.advanceTimersByTimeAsync(0);
		expect(screen.getByRole('alert').textContent).toContain('試太多次了，請 18:43 以後再試');
	});

	it('登入成功回首頁', async () => {
		const { went, state } = loginPage();
		await submit('LIN@example.com', lin.password);
		expect(state.signedIn).toBe('lin@example.com');
		expect(went).toEqual(['/']);
	});

	it('剛設好密碼：上面綠色一行「密碼設好了，請用新密碼登入。」，email 已經填好，游標在密碼欄（U143）', async () => {
		loginPage('?email=lin%40example.com&passwordSet=1');
		await flush();
		expect(screen.getByRole('status').textContent).toBe('密碼設好了，請用新密碼登入。');
		expect((screen.getByLabelText('Email') as HTMLInputElement).value).toBe('lin@example.com');
		expect(document.activeElement).toBe(screen.getByLabelText('密碼'));
	});

	it('「忘記密碼？」到忘記密碼頁，帶著打好的 email', async () => {
		loginPage();
		const forgot = () => screen.getByRole('link', { name: '忘記密碼？' }).getAttribute('href');
		expect(forgot()).toBe('/forgot-password');
		await fireEvent.input(screen.getByLabelText('Email'), { target: { value: 'lin@example.com' } });
		expect(forgot()).toBe('/forgot-password?email=lin%40example.com');
	});

	it('試太多次：下面「忘記密碼的話，按「忘記密碼？」重設。」（U143 引號跟全站一樣），不說密碼不對', async () => {
		const { state, went } = loginPage();
		state.retryAfter = 30;
		await submit('nobody@example.com', lin.password);
		const alert = screen.getByRole('alert');
		expect(alert.textContent).toContain('試太多次了');
		expect(alert.textContent).toContain('忘記密碼的話，按「忘記密碼？」重設。');
		expect(alert.textContent).not.toContain('email 或密碼不對');
		expect(went).toEqual([]);
	});

	it('登入超過 30 天：上面黃色一行「登入超過 30 天了，請再登入一次。」；沒到期不寫', async () => {
		history.replaceState(null, '', '/login');
		const fake = fakeServer({ users: [lin] });
		fake.state.expired = true;
		render(Login, { server: fake.server, go: () => {} });
		await flush();
		expect(screen.getByText('登入超過 30 天了，請再登入一次。').classList.contains('warn')).toBe(true);
	});

	it('登入超過 30 天、這台還有沒傳的成功率紀錄（#260）：黃色那一行加「這台還有 N 筆成功率紀錄沒傳，登入後會自動傳。」', async () => {
		history.replaceState(null, '', '/login');
		const fake = fakeServer({ users: [lin] });
		fake.state.expired = true;
		const row = { id: 'tabc123def456', date: '2026-11-07', action: '技巧·Lib', who: '第 1 組 小美', marks: '✓··', runThrough: false };
		const record = { actionId: 'x1', attempt: { id: 'tabc123def456', date: '2026-11-07', who: 'g1', practice: 'drill' as const, whole: true, marks: { p1: '✓' as const } } };
		const unsent = [
			{ flowId: 'c1', flowName: '區賽', records: [{ record, row }], amends: [{ ids: ['tdef456abc123'], request: { kind: 'deleteRecords' as const, ids: ['tdef456abc123'] } }], dropped: [] }
		];
		render(Login, { server: fake.server, go: () => {}, offline: fakeOfflineStore({ unsent }).store });
		await flush();
		expect(screen.getByRole('status').textContent!.trim()).toBe('登入超過 30 天了，請再登入一次。這台還有 2 筆成功率紀錄沒傳，登入後會自動傳。');
	});

	it('伺服器不知道登入過期（例：過期的登入每天清掉了），這台還有沒傳的成功率紀錄：照樣黃色一行「這台還有 N 筆成功率紀錄沒傳，登入後會自動傳。」', async () => {
		history.replaceState(null, '', '/login');
		const fake = fakeServer({ users: [lin] });
		const row = { id: 'tabc123def456', date: '2026-11-07', action: '技巧·Lib', who: '第 1 組 小美', marks: '✓··', runThrough: false };
		const record = { actionId: 'x1', attempt: { id: 'tabc123def456', date: '2026-11-07', who: 'g1', practice: 'drill' as const, whole: true, marks: { p1: '✓' as const } } };
		const unsent = [{ flowId: 'c1', flowName: '區賽', records: [{ record, row }], amends: [], dropped: [] }];
		render(Login, { server: fake.server, go: () => {}, offline: fakeOfflineStore({ unsent }).store });
		await flush();
		const line = screen.getByRole('status');
		expect(line.textContent!.trim()).toBe('這台還有 1 筆成功率紀錄沒傳，登入後會自動傳。');
		expect(line.classList.contains('warn')).toBe(true);
	});

	it('沒到期：沒有黃色那一行', async () => {
		loginPage();
		await flush();
		expect(screen.queryByText('登入超過 30 天了，請再登入一次。')).toBeNull();
	});

	it('連不上伺服器：說連不上，不說密碼不對', async () => {
		const { state } = loginPage();
		state.unreachable = true;
		await submit('lin@example.com', lin.password);
		expect(screen.getByRole('alert').textContent).toBe('連不上伺服器，請稍後再試。');
	});
});
