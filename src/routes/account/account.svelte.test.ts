import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import type { UnsentRecords } from '#lib/offline-store.js';
import { fakeHost, fakeOfflineStore, fakeServer, fakeShell, flush, networkOf, type FakeCloudFlow } from '#lib/test-fakes.js';
import { libSample } from '#lib/test-flows.js';
import Account from './+page.svelte';

// jsdom 沒有 scrollIntoView（錯誤訊息出現時捲過去，reveal.ts）。
Element.prototype.scrollIntoView = () => {};

const lin = { email: 'lin@example.com', name: '林教練', isAdmin: false, password: '我們這一隊今年一定會贏 go go' };
const NEWER = '換一句新的話當密碼也很好記得住吧';
const LEAKED = 'correct horse battery staple';

/** 我的帳號頁；went 是換頁去的網址。unsent：這台還沒傳的成功率紀錄（離線存放，#260）。 */
async function accountPage(signedIn: string | null = lin.email, unsent: UnsentRecords[] = [], isAdmin = false) {
	const wang = { email: 'wang@example.com', name: '王教練', isAdmin: !isAdmin };
	const flows: FakeCloudFlow[] = [
		{ id: 'c1', owner: lin.email, flow: libSample(), updatedAt: '2026-11-07T00:00:00Z', people: { [wang.email]: 'editor' } },
		{ id: 'c2', owner: lin.email, flow: libSample(), updatedAt: '2026-11-07T00:00:00Z' }
	];
	const fake = fakeServer({ users: [{ ...lin, isAdmin }, wang], signedIn, breached: [LEAKED], flows });
	const offline = fakeOfflineStore({ unsent });
	const went: string[] = [];
	render(Account, { server: fake.server, go: (url: string) => went.push(url), offline: offline.store, network: networkOf(fake.server) });
	await flush();
	return { ...fake, went, offline };
}

const section = (name: string) => screen.getByRole('region', { name });

async function changePassword(current: string, next: string) {
	const form = section('改密碼');
	await fireEvent.input(within(form).getByLabelText('現在的密碼'), { target: { value: current } });
	await fireEvent.input(within(form).getByLabelText('新密碼'), { target: { value: next } });
	await fireEvent.click(within(form).getByRole('button', { name: '改密碼' }));
	await flush();
}

describe('我的帳號頁', () => {
	it('沒登入：到登入頁', async () => {
		const { went } = await accountPage(null);
		expect(went).toEqual(['/login']);
	});

	it('名字（說明誰看得到）、Email 只顯示（要改請找管理員）；上面一條有帳號選單', async () => {
		await accountPage();
		expect(screen.getByRole('heading', { name: '我的帳號' })).toBeTruthy();
		const name = within(section('名字')).getByLabelText('名字') as HTMLInputElement;
		expect(name.value).toBe('林教練');
		expect(screen.getByText('別人在分享名單、成功率紀錄上看到的名字')).toBeTruthy();
		const email = screen.getByLabelText('Email') as HTMLInputElement;
		expect(email.value).toBe('lin@example.com');
		expect(email.readOnly).toBe(true);
		// 一看就知道不能改（U139）：欄位的說明就是那一句，報讀器也念
		expect(document.getElementById(email.getAttribute('aria-describedby')!)?.textContent).toBe('要改 email 請找管理員');
		expect(screen.getByRole('button', { name: '林教練 ▾' })).toBeTruthy();
	});

	it('改名字：伺服器存起來，帳號選單也換成新名字', async () => {
		const { state } = await accountPage();
		const form = section('名字');
		await fireEvent.input(within(form).getByLabelText('名字'), { target: { value: '林總教練' } });
		await fireEvent.click(within(form).getByRole('button', { name: '改名字' }));
		await flush();
		expect(state.users[0].name).toBe('林總教練');
		expect(within(form).getByRole('status').textContent).toBe('名字改好了。');
		expect(screen.getByRole('button', { name: '林總教練 ▾' })).toBeTruthy();
	});

	it('名字最多 30 個字（B23）：下面算字數，超過說最多幾個字、「改名字」按不下去；emoji 一家人算一個字', async () => {
		await accountPage();
		const form = section('名字');
		const name = within(form).getByLabelText('名字');
		const button = within(form).getByRole('button', { name: '改名字' }) as HTMLButtonElement;
		expect(within(form).getByText('3／最多 30 個字')).toBeTruthy();
		await fireEvent.input(name, { target: { value: '林'.repeat(31) } });
		expect(within(form).getByText('31／最多 30 個字')).toBeTruthy();
		expect(within(form).getByRole('alert').textContent).toBe('名字最多 30 個字。');
		expect(name.getAttribute('aria-invalid')).toBe('true');
		expect(button.disabled).toBe(true);
		await fireEvent.input(name, { target: { value: `👨‍👩‍👧${'林'.repeat(29)}` } });
		expect(within(form).getByText('30／最多 30 個字')).toBeTruthy();
		expect(within(form).queryByRole('alert')).toBeNull();
		expect(button.disabled).toBe(false);
	});

	it('上限之前就超過 30 個字的名字（留著，伺服器不改）：打開頁面不標紅、不說太長；自己改了才說', async () => {
		const long = '林'.repeat(35);
		const fake = fakeServer({ users: [{ ...lin, name: long }], signedIn: lin.email });
		render(Account, { server: fake.server, go: () => {}, offline: fakeOfflineStore().store, network: networkOf(fake.server) });
		await flush();
		const form = section('名字');
		const name = within(form).getByLabelText('名字') as HTMLInputElement;
		expect(name.value).toBe(long);
		expect(within(form).queryByRole('alert')).toBeNull();
		expect(name.getAttribute('aria-invalid')).not.toBe('true');
		expect(within(form).getByText('35／最多 30 個字').classList.contains('over')).toBe(false);
		await fireEvent.input(name, { target: { value: '林'.repeat(34) } });
		expect(within(form).getByRole('alert').textContent).toBe('名字最多 30 個字。');
		expect(name.getAttribute('aria-invalid')).toBe('true');
	});

	it('改密碼：寫「改好後，你在其他裝置都會登出」；新密碼算字數；改好說改好了，其他裝置登出、這台還登入著', async () => {
		const { state } = await accountPage();
		const form = section('改密碼');
		expect(within(form).getByText('改好後，你在其他裝置都會登出')).toBeTruthy();
		expect((within(form).getByLabelText('現在的密碼') as HTMLInputElement).autocomplete).toBe('current-password');
		expect((within(form).getByLabelText('新密碼') as HTMLInputElement).autocomplete).toBe('new-password');
		await fireEvent.input(within(form).getByLabelText('新密碼'), { target: { value: '啦啦隊' } });
		expect(within(form).getByText('3／至少 15 個字')).toBeTruthy();

		await changePassword(lin.password, NEWER);
		expect(state.users[0].password).toBe(NEWER);
		expect(state.otherDevices).toBe(0);
		expect(state.signedIn).toBe(lin.email);
		expect(within(form).getByRole('status').textContent).toBe('密碼改好了。');
	});

	it('兩個密碼欄旁邊各一顆「顯示」，按了那一格看得到字、那顆變「隱藏」（U143）', async () => {
		await accountPage();
		const form = section('改密碼');
		const [current, next] = [within(form).getByLabelText('現在的密碼'), within(form).getByLabelText('新密碼')] as HTMLInputElement[];
		const [showCurrent] = within(form).getAllByRole('button', { name: '顯示' });
		await fireEvent.click(showCurrent);
		expect([current.type, next.type]).toEqual(['text', 'password']);
		expect(within(form).getAllByRole('button', { name: '隱藏' })).toHaveLength(1);
		expect(within(form).getAllByRole('button', { name: '顯示' })).toHaveLength(1);
	});

	it('現在的密碼不對、新密碼太短、外洩過、試太多次：各說原因', async () => {
		const { state } = await accountPage();
		const form = () => section('改密碼');
		await changePassword('不對的密碼不對的密碼不對的密碼', NEWER);
		expect(within(form()).getByRole('alert').textContent).toBe('現在的密碼不對。');
		await changePassword(lin.password, '啦啦隊');
		expect(within(form()).getByRole('alert').textContent).toBe('還差 12 個字。');
		await changePassword(lin.password, LEAKED);
		expect(within(form()).getByRole('alert').textContent).toBe('這個密碼太常見，或在別的網站外洩過。換一個。');
		state.retryAfter = 30;
		await changePassword(lin.password, NEWER);
		expect(within(form()).getByRole('alert').textContent).toBe('試太多次了，請 30 秒後再試');
		expect(state.users[0].password).toBe(lin.password);
	});

	it('新密碼太短被擋：紅字在新密碼下面、那一格標紅；再打新密碼就收掉（B44）', async () => {
		await accountPage();
		const form = section('改密碼');
		await changePassword(lin.password, 'abc');
		const next = within(form).getByLabelText('新密碼');
		const alert = within(form).getByRole('alert');
		expect(alert.textContent).toBe('還差 12 個字。');
		expect(next.getAttribute('aria-invalid')).toBe('true');
		expect(next.getAttribute('aria-errormessage')).toBe(alert.id);
		// 改現在的密碼不收：錯的不是那一格
		await fireEvent.input(within(form).getByLabelText('現在的密碼'), { target: { value: lin.password + ' ' } });
		expect(within(form).getByRole('alert')).toBeTruthy();
		await fireEvent.input(next, { target: { value: NEWER } });
		expect(within(form).queryByRole('alert')).toBeNull();
		expect(next.getAttribute('aria-invalid')).toBeNull();
	});

	it('現在的密碼不對：紅字在現在的密碼下面、那一格標紅；再打那一格就收掉', async () => {
		await accountPage();
		const form = section('改密碼');
		await changePassword('不對的密碼不對的密碼不對的密碼', NEWER);
		const current = within(form).getByLabelText('現在的密碼');
		expect(current.getAttribute('aria-invalid')).toBe('true');
		expect(within(form).getByLabelText('新密碼').getAttribute('aria-invalid')).toBeNull();
		await fireEvent.input(current, { target: { value: lin.password } });
		expect(within(form).queryByRole('alert')).toBeNull();
	});

	it('「登出這台裝置」：登出，回首頁；這台的離線副本清掉（#261）', async () => {
		const { state, went, offline } = await accountPage();
		await offline.store.saveCopy({ flowId: 'c1', name: '流程', savedAt: 1, openedAt: 1, role: 'owner', step: 0, flow: {}, records: [] });
		await fireEvent.click(screen.getByRole('button', { name: '登出這台裝置' }));
		await flush();
		expect(state.signedIn).toBeNull();
		expect(went).toEqual(['/']);
		expect(offline.copyIds()).toEqual([]);
	});

	it('這台還有沒傳的成功率紀錄（#260）、斷網：登出先跳小框叫人先連上網路，「先不要登出」留著，「丟掉，登出」才登出', async () => {
		const row = { id: 'tabc123def456', date: '2026-11-07', action: '技巧·Lib', who: '第 1 組 小美', marks: '✓··', runThrough: false };
		const record = { actionId: 'x1', attempt: { id: 'tabc123def456', date: '2026-11-07', who: 'g1', practice: 'drill' as const, whole: true, marks: { p1: '✓' as const } } };
		const { state, went, offline, network } = await accountPage(lin.email, [{ flowId: 'c1', flowName: '區賽', records: [{ record, row }], amends: [], dropped: [] }]);
		network('offline');
		await fireEvent.click(screen.getByRole('button', { name: '登出這台裝置' }));
		await flush();
		const box = screen.getByRole('dialog', { name: '還有 1 筆成功率紀錄沒傳' });
		expect(within(box).getByText('登出就丟掉，別人看不到。先連上網路，等它傳完再登出。')).toBeTruthy();
		await fireEvent.click(within(box).getByRole('button', { name: '先不要登出' }));
		expect(state.signedIn).toBe(lin.email);
		expect(went).toEqual([]);

		await fireEvent.click(screen.getByRole('button', { name: '登出這台裝置' }));
		await flush();
		// 小框開著時連上網路，按「丟掉，登出」（登出要連得上伺服器）
		network('online');
		await fireEvent.click(screen.getByRole('button', { name: '丟掉，登出' }));
		await flush();
		expect(state.signedIn).toBeNull();
		expect(went).toEqual(['/']);
		expect(await offline.store.unsent()).toEqual([]);
	});

	it('有網路時沒傳的紀錄：登出前先傳上去，都傳了就直接登出，不跳小框（#436 B18）', async () => {
		const row = { id: 'tabc123def456', date: '2026-11-07', action: '技巧·Lib', who: '第 1 組 小美', marks: '✓··', runThrough: false };
		const record = { actionId: 'x1', attempt: { id: 'tabc123def456', date: '2026-11-07', who: 'g1', practice: 'drill' as const, whole: true, marks: { p1: '✓' as const } } };
		const { state, went, offline } = await accountPage(lin.email, [{ flowId: 'c1', flowName: '區賽', records: [{ record, row }], amends: [], dropped: [] }]);
		await fireEvent.click(screen.getByRole('button', { name: '登出這台裝置' }));
		await flush();
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(state.flows[0].records?.map((r) => r.attempt.id)).toEqual(['tabc123def456']);
		expect(state.signedIn).toBeNull();
		expect(went).toEqual(['/']);
		expect(await offline.store.unsent()).toEqual([]);
	});

	it('有網路也傳不上去（例：流程不在了）：小框不叫人先連上網路（#436 B18）', async () => {
		const row = { id: 'tabc123def456', date: '2026-11-07', action: '技巧·Lib', who: '第 1 組 小美', marks: '✓··', runThrough: false };
		const record = { actionId: 'x1', attempt: { id: 'tabc123def456', date: '2026-11-07', who: 'g1', practice: 'drill' as const, whole: true, marks: { p1: '✓' as const } } };
		await accountPage(lin.email, [{ flowId: 'gone', flowName: '區賽', records: [{ record, row }], amends: [], dropped: [] }]);
		await fireEvent.click(screen.getByRole('button', { name: '登出這台裝置' }));
		await flush();
		const box = screen.getByRole('dialog', { name: '還有 1 筆成功率紀錄沒傳' });
		expect(within(box).getByText('有網路也傳不上去（例：流程被收回、被刪掉了）。登出就丟掉，別人看不到。')).toBeTruthy();
		expect(box.textContent).not.toContain('先連上網路');
	});

	it('要求刪除帳號（#370）：確認框寫會刪什麼、流程幾支幾支有分享；確認後帳號停用、這台登出、離線副本清掉，同一組帳密登不進來', async () => {
		const { state, server, went, offline } = await accountPage();
		await offline.store.saveCopy({ flowId: 'c1', name: '流程', savedAt: 1, openedAt: 1, role: 'owner', step: 0, flow: {}, records: [] });
		await fireEvent.click(screen.getByRole('button', { name: '要求刪除帳號' }));
		await flush();
		const box = screen.getByRole('dialog', { name: '要求刪除帳號？' });
		// 確認框講清楚（U140）：怎麼移交連到使用說明；確認信是送出後才寄
		expect(within(box).getByText(/^你擁有 2 支流程，其中 1 支有分享給別人。/).textContent).toBe(
			'你擁有 2 支流程，其中 1 支有分享給別人。要留給隊上，先把擁有者換成別人：怎麼移交'
		);
		expect(within(box).getByRole('link', { name: '怎麼移交' }).getAttribute('href')).toBe('/guide#移交');
		expect(within(box).getByText('送出後會寄一封確認信給你。不想刪了，回那封信，管理員會恢復你的帳號。')).toBeTruthy();
		await fireEvent.click(within(box).getByRole('button', { name: '要求刪除帳號' }));
		await flush();
		expect(state.users[0].disabled).toBe(true);
		expect(state.signedIn).toBeNull();
		// 送出後留在這頁說送出了（U140），不是像被登出一樣直接回首頁
		expect(went).toEqual([]);
		expect(screen.getByRole('status').textContent).toBe(
			'已經送出刪除帳號的要求。帳號停用了，確認信寄到 lin@example.com；不想刪了，回那封信。'
		);
		expect(screen.getAllByRole('link', { name: '回首頁' }).map((a) => a.getAttribute('href'))).toEqual(['/', '/']);
		expect(screen.queryByRole('button', { name: '林教練 ▾' })).toBeNull();
		expect(screen.queryByRole('heading', { name: '改密碼' })).toBeNull();
		expect(offline.copyIds()).toEqual([]);
		expect(await server.login(lin.email, lin.password)).toBe('wrong');
	});

	it('要求刪除帳號：流程都沒分享，確認框不寫「0 支有分享」（U140）', async () => {
		const { state } = await accountPage();
		state.flows.forEach((f) => delete f.people);
		await fireEvent.click(screen.getByRole('button', { name: '要求刪除帳號' }));
		await flush();
		const box = screen.getByRole('dialog', { name: '要求刪除帳號？' });
		expect(within(box).getByText(/^你擁有 2 支流程/).textContent).toBe('你擁有 2 支流程，都沒有分享給別人。要留給隊上，先把擁有者換成別人：怎麼移交');
	});

	it('要求刪除帳號：按「取消」什麼都不變', async () => {
		const { state, went } = await accountPage();
		await fireEvent.click(screen.getByRole('button', { name: '要求刪除帳號' }));
		await flush();
		await fireEvent.click(within(screen.getByRole('dialog', { name: '要求刪除帳號？' })).getByRole('button', { name: '取消' }));
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(state.users[0].disabled).toBeFalsy();
		expect(went).toEqual([]);
	});

	it('要求刪除帳號：沒網路時說要有網路，不跳確認框', async () => {
		const { state } = await accountPage();
		state.unreachable = true;
		await fireEvent.click(screen.getByRole('button', { name: '要求刪除帳號' }));
		await flush();
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(screen.getByRole('alert').textContent).toBe('要有網路才能要求刪除帳號。連上網路再試。');
	});

	it('要求刪除帳號：這台還有沒傳的紀錄，先傳上去再送出要求（不跳小框）', async () => {
		const row = { id: 'tabc123def456', date: '2026-11-07', action: '技巧·Lib', who: '第 1 組 小美', marks: '✓··', runThrough: false };
		const record = { actionId: 'x1', attempt: { id: 'tabc123def456', date: '2026-11-07', who: 'g1', practice: 'drill' as const, whole: true, marks: { p1: '✓' as const } } };
		const { state, went, offline } = await accountPage(lin.email, [{ flowId: 'c1', flowName: '區賽', records: [{ record, row }], amends: [], dropped: [] }]);
		await fireEvent.click(screen.getByRole('button', { name: '要求刪除帳號' }));
		await flush();
		await fireEvent.click(within(screen.getByRole('dialog', { name: '要求刪除帳號？' })).getByRole('button', { name: '要求刪除帳號' }));
		await flush();
		expect(state.flows[0].records?.map((r) => r.attempt.id)).toEqual(['tabc123def456']);
		expect(screen.queryByRole('dialog', { name: '還有 1 筆成功率紀錄沒傳' })).toBeNull();
		expect(state.users[0].disabled).toBe(true);
		expect(screen.getByRole('status').textContent).toContain('已經送出刪除帳號的要求。');
		expect(await offline.store.unsent()).toEqual([]);
	});

	it('要求刪除帳號：沒傳的紀錄傳不上去（例：流程已經不在了），先不刪，跳小框說傳不上去；「先不要登出」什麼都不做，「丟掉，要求刪除帳號」才送出要求', async () => {
		const row = { id: 'tabc123def456', date: '2026-11-07', action: '技巧·Lib', who: '第 1 組 小美', marks: '✓··', runThrough: false };
		const record = { actionId: 'x1', attempt: { id: 'tabc123def456', date: '2026-11-07', who: 'g1', practice: 'drill' as const, whole: true, marks: { p1: '✓' as const } } };
		const { state, went, offline } = await accountPage(lin.email, [{ flowId: 'gone', flowName: '區賽', records: [{ record, row }], amends: [], dropped: [] }]);
		const confirm = async (button: string) => {
			await fireEvent.click(screen.getByRole('button', { name: '要求刪除帳號' }));
			await flush();
			await fireEvent.click(within(screen.getByRole('dialog', { name: '要求刪除帳號？' })).getByRole('button', { name: '要求刪除帳號' }));
			await flush();
			const box = screen.getByRole('dialog', { name: '還有 1 筆成功率紀錄沒傳' });
			expect(within(box).getByText('這幾筆傳不上去，帳號還沒要求刪除。要留著就先不要刪；丟掉就送出要求。')).toBeTruthy();
			await fireEvent.click(within(box).getByRole('button', { name: button }));
			await flush();
		};
		await confirm('先不要登出');
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(state.users[0].disabled).toBeFalsy();
		expect(state.signedIn).toBe(lin.email);
		expect(await offline.store.unsent()).toHaveLength(1);

		await confirm('丟掉，要求刪除帳號');
		expect(state.users[0].disabled).toBe(true);
		expect(screen.getByRole('status').textContent).toContain('已經送出刪除帳號的要求。');
		expect(await offline.store.unsent()).toEqual([]);
	});

	it('要求刪除帳號：按下去時斷網了，沒傳的傳不上去，跳小框、帳號不變', async () => {
		const row = { id: 'tabc123def456', date: '2026-11-07', action: '技巧·Lib', who: '第 1 組 小美', marks: '✓··', runThrough: false };
		const record = { actionId: 'x1', attempt: { id: 'tabc123def456', date: '2026-11-07', who: 'g1', practice: 'drill' as const, whole: true, marks: { p1: '✓' as const } } };
		const { state, network } = await accountPage(lin.email, [{ flowId: 'c1', flowName: '區賽', records: [{ record, row }], amends: [], dropped: [] }]);
		await fireEvent.click(screen.getByRole('button', { name: '要求刪除帳號' }));
		await flush();
		network('offline');
		await fireEvent.click(within(screen.getByRole('dialog', { name: '要求刪除帳號？' })).getByRole('button', { name: '要求刪除帳號' }));
		await flush();
		expect(screen.getByRole('dialog', { name: '還有 1 筆成功率紀錄沒傳' })).toBeTruthy();
		expect(state.flows[0].records ?? []).toEqual([]);
		expect(state.users[0].disabled).toBeFalsy();
	});

	it('要求刪除帳號：這台刪了、還沒送到的紀錄也先送上去', async () => {
		const record = { actionId: 'x1', attempt: { id: 'tabc123def456', date: '2026-11-07', who: 'g1', practice: 'drill' as const, whole: true, marks: { p1: '✓' as const } } };
		const amend = { ids: ['tabc123def456'], request: { kind: 'deleteRecords' as const, ids: ['tabc123def456'] } };
		const { state, went } = await accountPage(lin.email, [{ flowId: 'c1', flowName: '區賽', records: [], amends: [amend], dropped: [] }]);
		state.flows[0].records = [{ ...record, by: lin.email }];
		await fireEvent.click(screen.getByRole('button', { name: '要求刪除帳號' }));
		await flush();
		await fireEvent.click(within(screen.getByRole('dialog', { name: '要求刪除帳號？' })).getByRole('button', { name: '要求刪除帳號' }));
		await flush();
		expect(state.flows[0].records?.[0].gone).toBe(true);
		expect(screen.queryByRole('dialog', { name: '還有 1 筆成功率紀錄沒傳' })).toBeNull();
		expect(state.users[0].disabled).toBe(true);
		expect(screen.getByRole('status').textContent).toContain('已經送出刪除帳號的要求。');
	});

	it('要求刪除帳號：在傳沒傳的紀錄時按「取消」，傳完也不送出要求', async () => {
		const row = { id: 'tabc123def456', date: '2026-11-07', action: '技巧·Lib', who: '第 1 組 小美', marks: '✓··', runThrough: false };
		const record = { actionId: 'x1', attempt: { id: 'tabc123def456', date: '2026-11-07', who: 'g1', practice: 'drill' as const, whole: true, marks: { p1: '✓' as const } } };
		const { state, went, releaseRoom } = await accountPage(lin.email, [{ flowId: 'c1', flowName: '區賽', records: [{ record, row }], amends: [], dropped: [] }]);
		await fireEvent.click(screen.getByRole('button', { name: '要求刪除帳號' }));
		await flush();
		state.holdRoom = true;
		const box = screen.getByRole('dialog', { name: '要求刪除帳號？' });
		await fireEvent.click(within(box).getByRole('button', { name: '要求刪除帳號' }));
		await flush();
		await fireEvent.click(within(box).getByRole('button', { name: '取消' }));
		releaseRoom();
		await flush();
		releaseRoom();
		await flush();
		expect(state.flows[0].records?.map((r) => r.attempt.id)).toEqual(['tabc123def456']);
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(state.users[0].disabled).toBeFalsy();
		expect(went).toEqual([]);
		expect(screen.getByRole('button', { name: '要求刪除帳號' }).hasAttribute('disabled')).toBe(false);
	});

	it('要求刪除帳號：傳完、最後再看一次這台還有沒有沒傳的時候按「取消」，也不送出要求', async () => {
		const { state, went, offline } = await accountPage();
		await fireEvent.click(screen.getByRole('button', { name: '要求刪除帳號' }));
		await flush();
		const read = offline.store.unsent.bind(offline.store);
		const gate = Promise.withResolvers<void>();
		let reads = 0;
		offline.store.unsent = async () => {
			// 第 1 次是傳的時候讀的，第 2 次是傳完再看一次
			if (++reads === 2) await gate.promise;
			return read();
		};
		const box = screen.getByRole('dialog', { name: '要求刪除帳號？' });
		await fireEvent.click(within(box).getByRole('button', { name: '要求刪除帳號' }));
		await flush();
		expect(reads).toBe(2);
		await fireEvent.click(within(box).getByRole('button', { name: '取消' }));
		gate.resolve();
		await flush();
		expect(state.users[0].disabled).toBeFalsy();
		expect(went).toEqual([]);
	});

	it('要求刪除帳號：最後再看一次的時候按「取消」又重新打開確認框，取消的那次不會替新的確認框送出要求', async () => {
		const { state, went, offline } = await accountPage();
		await fireEvent.click(screen.getByRole('button', { name: '要求刪除帳號' }));
		await flush();
		const read = offline.store.unsent.bind(offline.store);
		const gate = Promise.withResolvers<void>();
		let reads = 0;
		offline.store.unsent = async () => {
			// 第 1 次是傳的時候讀的，第 2 次是傳完再看一次
			if (++reads === 2) await gate.promise;
			return read();
		};
		const box = screen.getByRole('dialog', { name: '要求刪除帳號？' });
		await fireEvent.click(within(box).getByRole('button', { name: '要求刪除帳號' }));
		await flush();
		expect(reads).toBe(2);
		await fireEvent.click(within(box).getByRole('button', { name: '取消' }));
		await flush();
		// 確認框外面那顆「要求刪除帳號」：重新打開
		await fireEvent.click(screen.getByRole('button', { name: '要求刪除帳號' }));
		await flush();
		expect(screen.getByRole('dialog', { name: '要求刪除帳號？' })).toBeTruthy();
		gate.resolve();
		await flush();
		expect(state.users[0].disabled).toBeFalsy();
		expect(went).toEqual([]);
	});

	it('要求刪除帳號：今天寄不出信，確認框裡說明天再試，帳號不變', async () => {
		const { state } = await accountPage();
		state.mailQuota = true;
		await fireEvent.click(screen.getByRole('button', { name: '要求刪除帳號' }));
		await flush();
		const box = screen.getByRole('dialog', { name: '要求刪除帳號？' });
		await fireEvent.click(within(box).getByRole('button', { name: '要求刪除帳號' }));
		await flush();
		expect(within(box).getByRole('alert').textContent).toBe('今天寄不出去，明天再試。');
		expect(state.users[0].disabled).toBeFalsy();
	});

	it('管理員：沒有「要求刪除帳號」，寫一行怎麼辦', async () => {
		await accountPage(lin.email, [], true);
		expect(screen.queryByRole('button', { name: '要求刪除帳號' })).toBeNull();
		expect(screen.getByText('你是管理員。要刪，先用伺服器指令換別人當管理員。')).toBeTruthy();
	});
});

describe('App 裡（#392）：同一台的 App 和瀏覽器各登各的', () => {
	it('「登出這台裝置」下面說只登出 App，同一台的瀏覽器還登著；改密碼說同一台的瀏覽器也會登出', async () => {
		fakeHost({ shell: fakeShell() });
		await accountPage();
		expect(screen.getByText('只登出 App。同一台 iPad 上，App 和瀏覽器各存各的、各登各的：這台的瀏覽器還登著。')).toBeTruthy();
		expect(
			within(section('改密碼')).getByText('改好後，你在其他裝置都會登出。同一台 iPad 上，App 和瀏覽器各存各的、各登各的：這台的瀏覽器也會登出')
		).toBeTruthy();
	});

	it('網頁版：照舊，沒有那一句', async () => {
		await accountPage();
		expect(within(section('改密碼')).getByText('改好後，你在其他裝置都會登出')).toBeTruthy();
		expect(document.body.textContent).not.toContain('各登各的');
	});
});
