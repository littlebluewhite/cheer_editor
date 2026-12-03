// 頁面：分享連結（#251）。分享對話框的「分享連結」一段（擁有者開、關、複製；不是擁有者只看得到開著沒、能複製）；
// 用連結打開（網址 /#share=…）：沒登入是檢視模式、沒有練習頁、不連房間；已經有權限的人照自己的權限。
// 伺服器換成測試共用的假伺服器（fakeServer）：分享連結照真的規則。
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { editorPage, fakeServer, flush, type FakeCloudFlow } from '#lib/test-fakes.js';
import { libSample } from '#lib/test-flows.js';
import Page from './+page.svelte';

// jsdom 沒有 scrollIntoView（錯誤訊息出現時捲過去，reveal.ts）。
Element.prototype.scrollIntoView = () => {};

const pw = '我們這一隊今年一定會贏 go go';
const lin = { email: 'lin@example.com', name: '林教練', isAdmin: false, password: pw };
const wang = { email: 'wang@example.com', name: '王教練', isAdmin: false, password: pw };

/** 王教練的「測試」；people：分享給誰；link：分享連結（沒寫是關著）。 */
const wangsFlow = (more: Partial<FakeCloudFlow> = {}): FakeCloudFlow => ({
	id: 'c1',
	owner: wang.email,
	flow: libSample(),
	updatedAt: new Date(2026, 10, 6, 15, 20).toISOString(),
	...more
});

/** 網址是 url 時打開頁面，me 登入（null 是沒登入）；回假伺服器和頁面。 */
async function visit(url: string, me: string | null, flows: FakeCloudFlow[]) {
	history.replaceState(null, '', url);
	const fake = fakeServer({ users: [lin, wang], signedIn: me, flows });
	const openRoom = vi.spyOn(fake.server, 'openRoom');
	const page = editorPage(null, { server: fake.server });
	render(Page, page.props);
	await flush();
	await flush();
	return { ...fake, page, openRoom };
}

async function openShare() {
	await fireEvent.click(screen.getByRole('button', { name: /^測試/ }));
	await flush();
	await fireEvent.click(screen.getByRole('button', { name: '分享' }));
	await flush();
	return screen.getByRole('dialog', { name: '分享「測試」' });
}

const SMALL_PRINT = '不用登入就能看編排（場地、八拍表、播放），看不到練習頁和成功率。關掉再打開會換一條新的，舊的就不能用。';

afterEach(() => history.replaceState(null, '', '/'));

describe('分享對話框的分享連結', () => {
	it('擁有者開、關；開著時連結加「複製」；關掉再打開換一條新的', async () => {
		const writeText = vi.fn(async () => {});
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		const s = await visit('/', wang.email, [wangsFlow()]);
		const dialog = await openShare();
		const section = within(within(dialog).getByRole('group', { name: '分享連結' }));
		const toggle = section.getByRole('switch') as HTMLInputElement;
		expect(toggle.checked).toBe(false);
		expect(section.getByText('關著')).toBeTruthy();
		expect(section.getByText(SMALL_PRINT)).toBeTruthy();
		expect(section.queryByRole('button', { name: '複製' })).toBeNull();

		await fireEvent.click(toggle);
		await flush();
		const first = s.state.flows[0].link!;
		expect(first).toBeTruthy();
		expect(toggle.checked).toBe(true);
		expect(section.getByText('開著：拿到連結的人都能看')).toBeTruthy();
		const url = `${location.origin}/#share=${first}`;
		expect((section.getByLabelText('連結') as HTMLInputElement).value).toBe(url);
		await fireEvent.click(section.getByRole('button', { name: '複製' }));
		await flush();
		expect(writeText).toHaveBeenCalledWith(url);
		expect(within(dialog).getByRole('status').textContent).toBe('複製了分享連結。');

		// 關掉要先問（舊連結會永遠失效，#437 U150）
		await fireEvent.click(toggle);
		await flush();
		await fireEvent.click(within(within(dialog).getByRole('alertdialog')).getByRole('button', { name: '關掉連結' }));
		await flush();
		expect(s.state.flows[0].link).toBeNull();
		expect(section.getByText('關著')).toBeTruthy();
		await fireEvent.click(toggle);
		await flush();
		expect(s.state.flows[0].link).not.toBe(first);
		expect((section.getByLabelText('連結') as HTMLInputElement).value).toBe(`${location.origin}/#share=${s.state.flows[0].link}`);
	});

	it('關掉前先問（舊連結會永遠失效）；取消就還開著、還是同一條（#437 U150）', async () => {
		const s = await visit('/', wang.email, [wangsFlow({ link: 'abc' })]);
		const dialog = await openShare();
		const section = within(within(dialog).getByRole('group', { name: '分享連結' }));
		const toggle = section.getByRole('switch') as HTMLInputElement;
		expect(toggle.checked).toBe(true);

		await fireEvent.click(toggle);
		await flush();
		const ask = within(dialog).getByRole('alertdialog');
		expect(ask.textContent).toContain('關掉分享連結？舊的連結會永遠不能用，再打開是一條新的，要重新給大家。');
		expect(s.state.flows[0].link).toBe('abc');
		expect(toggle.checked).toBe(true);

		await fireEvent.click(within(ask).getByRole('button', { name: '取消' }));
		await flush();
		expect(s.state.flows[0].link).toBe('abc');
		expect(toggle.checked).toBe(true);
		expect((section.getByLabelText('連結') as HTMLInputElement).value).toBe(`${location.origin}/#share=abc`);
	});

	it('連結開著時收回某人：提醒他拿過連結還看得到，「關掉連結換一條」問過再換；關著時不提醒（#437 U30）', async () => {
		const s = await visit('/', wang.email, [wangsFlow({ link: 'abc', people: { [lin.email]: 'editor' } })]);
		const dialog = await openShare();
		await fireEvent.change(within(dialog).getByLabelText('林教練的權限'), { target: { value: 'revoke' } });
		await flush();
		expect(within(dialog).getByRole('status').textContent).toBe('收回了林教練的權限。');
		expect(within(dialog).getByText('分享連結還開著：林教練拿過連結的話還看得到。')).toBeTruthy();

		await fireEvent.click(within(dialog).getByRole('button', { name: '關掉連結換一條' }));
		const ask = within(dialog).getByRole('alertdialog');
		expect(ask.textContent).toContain('換一條新的分享連結？舊的連結會永遠不能用，還要看的人要再給他新的。');
		expect(s.state.flows[0].link).toBe('abc');
		await fireEvent.click(within(ask).getByRole('button', { name: '換一條' }));
		await flush();
		const now = s.state.flows[0].link;
		expect(now).toBeTruthy();
		expect(now).not.toBe('abc');
		expect((within(dialog).getByLabelText('連結') as HTMLInputElement).value).toBe(`${location.origin}/#share=${now}`);
		expect(within(dialog).getByRole('status').textContent).toBe('換了一條新的分享連結，舊的不能用了。');
		expect(within(dialog).queryByText(/分享連結還開著/)).toBeNull();
		expect(within(dialog).queryByRole('button', { name: '關掉連結換一條' })).toBeNull();
		document.body.innerHTML = '';

		await visit('/', wang.email, [wangsFlow({ people: { [lin.email]: 'editor' } })]);
		const closed = await openShare();
		await fireEvent.change(within(closed).getByLabelText('林教練的權限'), { target: { value: 'revoke' } });
		await flush();
		expect(within(closed).getByRole('status').textContent).toBe('收回了林教練的權限。');
		expect(within(closed).queryByText(/分享連結還開著/)).toBeNull();
	});

	it('不是擁有者：看得到開著、關著（只有擁有者能開、關），開著時也能複製', async () => {
		await visit('/', lin.email, [wangsFlow({ people: { [lin.email]: 'viewer' } })]);
		let dialog = await openShare();
		let section = within(within(dialog).getByRole('group', { name: '分享連結' }));
		expect(section.queryByRole('switch')).toBeNull();
		expect(section.getByText('關著（只有擁有者能開、關）')).toBeTruthy();
		expect(section.queryByRole('button', { name: '複製' })).toBeNull();
		document.body.innerHTML = '';

		await visit('/', lin.email, [wangsFlow({ people: { [lin.email]: 'viewer' }, link: 'abc' })]);
		dialog = await openShare();
		section = within(within(dialog).getByRole('group', { name: '分享連結' }));
		expect(section.queryByRole('switch')).toBeNull();
		expect(section.getByText('開著（只有擁有者能開、關）')).toBeTruthy();
		expect((section.getByLabelText('連結') as HTMLInputElement).value).toBe(`${location.origin}/#share=abc`);
		expect(section.getByRole('button', { name: '複製' })).toBeTruthy();
	});
});

describe('用分享連結打開', () => {
	it('沒登入：檢視模式，沒有練習頁、分享、存檔，不連房間；重新整理（再打開）看到最新的', async () => {
		const s = await visit('/#share=abc', null, [wangsFlow({ link: 'abc' })]);
		expect(s.page.session.flow?.name).toBe('測試');
		expect(s.page.session.viewing).toBe(true);
		expect((screen.getByRole('button', { name: '編輯' }) as HTMLButtonElement).disabled).toBe(true);
		expect(screen.getByText('檢視模式・只能看')).toBeTruthy();
		expect(screen.queryByRole('button', { name: '練習' })).toBeNull();
		expect(screen.queryByRole('button', { name: '分享' })).toBeNull();
		expect(screen.queryByRole('button', { name: /存檔/ })).toBeNull();
		expect(s.openRoom).not.toHaveBeenCalled();
		s.page.session.ask.send({ name: 'renameFlow', args: ['偷改'] });
		await flush();
		expect(s.state.flows[0].flow.name).toBe('測試');
		document.body.innerHTML = '';

		// 擁有者改了名字：用連結看的人重新整理才看到
		s.state.flows[0].flow = { ...s.state.flows[0].flow, name: '決賽' };
		const again = await visit('/#share=abc', null, s.state.flows);
		expect(again.page.session.flow?.name).toBe('決賽');
	});

	it('上方列下面寫這是幾點打開時的樣子、不會自動更新，要重新整理；有權限的人（即時更新）沒有這條（#437 U153）', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date(2026, 10, 28, 15, 20));
		try {
			await visit('/#share=abc', null, [wangsFlow({ link: 'abc' })]);
			const bar = '這是 11/28 15:20 打開時的樣子，不會自動更新；要看最新的請重新整理。';
			expect(screen.getByRole('status').textContent!.trim()).toBe(bar);
			document.body.innerHTML = '';

			await visit('/#share=abc', lin.email, [wangsFlow({ link: 'abc', people: { [lin.email]: 'viewer' } })]);
			expect(screen.queryByText(bar)).toBeNull();
		} finally {
			vi.useRealTimers();
		}
	});

	it('回首頁：網址拿掉連結，首頁不會多出這支', async () => {
		const s = await visit('/#share=abc', lin.email, [wangsFlow({ link: 'abc' })]);
		expect(s.page.session.viewing).toBe(true);
		await fireEvent.click(screen.getByRole('button', { name: '首頁' }));
		await flush();
		expect(s.page.session.flow).toBeNull();
		expect(location.hash).toBe('');
		expect(screen.getByRole('list', { name: '分享給我的' }).textContent).not.toContain('測試');
	});

	it('已經有權限的人：照自己的權限（編輯者能改、連房間）', async () => {
		const s = await visit('/#share=abc', lin.email, [wangsFlow({ link: 'abc', people: { [lin.email]: 'editor' } })]);
		expect(s.page.session.flow?.name).toBe('測試');
		expect(s.page.session.viewing).toBe(false);
		expect(s.openRoom).toHaveBeenCalledWith('c1');
		expect(screen.getByRole('button', { name: '練習' })).toBeTruthy();
		expect(screen.getByRole('button', { name: '分享' })).toBeTruthy();
	});

	it('伺服器還沒回：顯示正在打開，不先跳首頁；拿到了直接是流程', async () => {
		history.replaceState(null, '', '/#share=abc');
		const fake = fakeServer({ users: [lin, wang], signedIn: null, flows: [wangsFlow({ link: 'abc' })] });
		const real = fake.server.linkedFlow.bind(fake.server);
		let answer!: () => void;
		fake.server.linkedFlow = (token) => new Promise((done) => (answer = () => done(real(token))));
		const page = editorPage(null, { server: fake.server });
		render(Page, page.props);
		await flush();
		expect(screen.getByRole('status').textContent).toBe('正在打開分享的流程…');
		expect(screen.queryByRole('heading', { name: /流程編輯器/ })).toBeNull();
		answer();
		await flush();
		await flush();
		expect(page.session.flow?.name).toBe('測試');
		expect(screen.queryByText('正在打開分享的流程…')).toBeNull();
	});

	it('連結關掉、換掉了：首頁說打不開', async () => {
		await visit('/#share=old', null, [wangsFlow({ link: 'abc' })]);
		expect(screen.getByRole('alert').textContent).toBe('這個分享連結不能用了：可能已經關掉，或換了一條新的。');
	});

	it('同一個分頁只換網址 # 後面（貼上新的連結）：重新讀，舊連結的錯誤不見、打開新的（#436 B34）', async () => {
		const s = await visit('/#share=old', null, [wangsFlow({ link: 'abc' })]);
		expect(screen.getByRole('alert')).toBeTruthy();
		location.hash = '#share=abc';
		await flush();
		await flush();
		expect(s.page.session.flow?.name).toBe('測試');
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it.each([
		['第一條拿到了', false, null],
		['第一條打不開', true, null],
		['有權限的人，第一條拿到了', false, lin.email]
	])('第一條連結還在讀就換成第二條（%s）：打開的是第二條的流程，網址留著第二條（codex 審查）', async (_, fails, me) => {
		history.replaceState(null, '', '/#share=abc');
		const second = { ...libSample(), name: '第二支' };
		const people = me ? { [me]: 'viewer' as const } : undefined;
		const fake = fakeServer({
			users: [lin, wang],
			signedIn: me,
			flows: [wangsFlow({ link: 'abc', people }), wangsFlow({ id: 'c2', flow: second, link: 'xyz', people })]
		});
		let answer!: () => void;
		if (me) {
			// 有權限的照自己的權限打開：卡在拿雲端流程（linkedFlow 之後）
			const real = fake.server.cloudFlow.bind(fake.server);
			fake.server.cloudFlow = (id) => (id !== 'c1' ? real(id) : new Promise((done) => (answer = () => done(real(id)))));
		} else {
			const real = fake.server.linkedFlow.bind(fake.server);
			fake.server.linkedFlow = (token) => {
				if (token !== 'abc') return real(token);
				return new Promise((done, reject) => (answer = () => (fails ? reject(new Error('offline')) : done(real(token)))));
			};
		}
		const page = editorPage(null, { server: fake.server });
		render(Page, page.props);
		await flush();
		await flush();
		location.hash = '#share=xyz';
		await flush();
		await flush();
		answer();
		await flush();
		await flush();
		expect(page.session.flow?.name).toBe('第二支');
		expect(location.hash).toBe('#share=xyz');
		expect(screen.queryByRole('alert')).toBeNull();
	});
});
