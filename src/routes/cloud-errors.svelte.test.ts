// 頁面：雲端錯誤分類（#435）。分成連不上（fetch 失敗、離線）、伺服器回錯（4xx、5xx）、被拒絕（401、403、410）；
// 只有連不上才寫「連不上伺服器」（B14）。401（帳號被停用、在別的地方登出）：清掉登入狀態，首頁說原因（B15）。
// fetch 換成假的、走真的 httpServer：要測的那個呼叫換成 httpServer 的，其他照樣用假伺服器（fakeServer）。
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadSegmentAudio, writeFlowFile } from '#lib/core';
import { httpServer, type Me } from '#lib/server-api.js';
import { editorPage, fakeServer, flush, fromMenu, openFile, recordedFlow, type FakeUser } from '#lib/test-fakes.js';
import { flowOf, libSample } from '#lib/test-flows.js';
import Page from './+page.svelte';
import Users from './users/+page.svelte';

// jsdom 沒有 scrollIntoView（錯誤訊息出現時捲過去，reveal.ts）。
Element.prototype.scrollIntoView = () => {};

const PW = '我們這一隊今年一定會贏 go go';
const lin: FakeUser = { email: 'lin@example.com', name: '林教練', isAdmin: true, password: PW };
const wang: FakeUser = { email: 'wang@example.com', name: '王教練', isAdmin: false, password: PW };

afterEach(() => {
	vi.unstubAllGlobals();
});

/** 假的 fetch：answer 照網址（/api/… 那段）、方法回；丟錯就是連不上。 */
function stubFetch(answer: (path: string, method: string) => Response) {
	const fetch = vi.fn(async (url: string, init?: RequestInit) => answer(new URL(url, 'https://cheer.example').pathname, init?.method ?? 'GET'));
	vi.stubGlobal('fetch', fetch);
	return fetch;
}
const status = (code: number) => () => new Response(null, { status: code });
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

/** 管理使用者頁，林教練（管理員）登入著。 */
async function usersPage() {
	const fake = fakeServer({ users: [lin, wang].map((u) => ({ ...u })), signedIn: lin.email });
	render(Users, { server: fake.server });
	await flush();
	return fake;
}

/** 加使用者的對話框：填好按「寄邀請」，回對話框。 */
async function addUser(email: string, name: string) {
	await fireEvent.click(screen.getByRole('button', { name: '＋ 加使用者' }));
	const dialog = screen.getByRole('dialog', { name: '加使用者' });
	await fireEvent.input(within(dialog).getByLabelText('Email'), { target: { value: email } });
	await fireEvent.input(within(dialog).getByLabelText('名字'), { target: { value: name } });
	await fireEvent.click(within(dialog).getByRole('button', { name: '寄邀請' }));
	await flush();
	return dialog;
}

describe('管理使用者：伺服器回錯不寫「連不上伺服器」', () => {
	it('400（名字只打空白）：說伺服器不收、填的資料不對', async () => {
		const fake = await usersPage();
		fake.server.addUser = httpServer().addUser;
		stubFetch(status(400));
		const dialog = await addUser('chen@example.com', '   ');
		expect(within(dialog).getByRole('alert').textContent).toBe('伺服器不收（400）：填的資料不對，請檢查後再試。');
	});

	it('其他 4xx（404：這個人已經不在了）：不怪填的資料，也不說連不上', async () => {
		const fake = await usersPage();
		fake.server.sendReset = httpServer().sendReset;
		stubFetch(status(404));
		const row = screen.getAllByRole('row').find((r) => within(r).queryByText('王教練'))!;
		await fireEvent.click(within(row).getByRole('button', { name: '寄重設密碼信' }));
		await flush();
		expect(screen.getByRole('alert').textContent).toBe('伺服器沒辦法做這件事（404）：可能已經被刪掉、被別人改過，或你沒有權限。請重新整理再試。');
	});

	it('403（不再是管理員）：說伺服器拒絕了、沒有權限', async () => {
		const fake = await usersPage();
		fake.server.sendReset = httpServer().sendReset;
		stubFetch(status(403));
		const row = screen.getAllByRole('row').find((r) => within(r).queryByText('王教練'))!;
		await fireEvent.click(within(row).getByRole('button', { name: '寄重設密碼信' }));
		await flush();
		expect(screen.getByRole('alert').textContent).toBe('伺服器拒絕了（403）：你沒有權限做這件事。');
	});

	it('網路失敗（fetch 丟錯）：才寫「連不上伺服器」', async () => {
		const fake = await usersPage();
		fake.server.addUser = httpServer().addUser;
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => {
				throw new TypeError('Failed to fetch');
			})
		);
		const dialog = await addUser('chen@example.com', '陳教練');
		expect(within(dialog).getByRole('alert').textContent).toBe('連不上伺服器，請稍後再試。');
	});
});

describe('雲端流程：伺服器回錯不寫「連不上伺服器」', () => {
	it('503（音樂檔存不了）：傳上雲端時說伺服器出錯、不是網路', async () => {
		const fake = fakeServer({ users: [lin], signedIn: lin.email });
		const page = editorPage(null, { server: fake.server });
		render(Page, page.props);
		await flush();
		await openFile(writeFlowFile(flowOf(loadSegmentAudio(recordedFlow(), 's1', '主歌.mp3')), { a1: new Uint8Array([7, 2, 3]) }));
		fake.server.uploadAudio = httpServer().uploadAudio;
		stubFetch(status(503));
		await fireEvent.click(screen.getByRole('button', { name: /傳上雲端/ }));
		await flush();
		await flush();
		expect(screen.getByRole('status').textContent).toBe('伺服器出錯了（503），不是你的網路。請稍後再試。');
		expect(page.editor.file.cloudId).toBeNull();
	});

	it('410（擁有者刪掉了）：下載時說雲端上已經沒有這支，不說連不上', async () => {
		const fake = fakeServer({
			users: [lin, wang],
			signedIn: wang.email,
			flows: [{ id: 'c1', owner: lin.email, flow: libSample(), updatedAt: new Date(2026, 10, 7).toISOString(), people: { [wang.email]: 'editor' } }]
		});
		const page = editorPage(null, { server: fake.server });
		render(Page, page.props);
		await flush();
		await fireEvent.click(screen.getByRole('button', { name: /^測試/ }));
		await flush();
		fake.server.cloudFlow = httpServer().cloudFlow;
		stubFetch(status(410));
		await fromMenu('下載成流程檔');
		await flush();
		expect(page.saves).toHaveLength(0);
		expect(screen.getByRole('status').textContent).toBe('雲端上已經沒有這支流程（被刪了，或不再分享給你），沒下載');
	});
});

describe('401：帳號被停用、在別的地方登出', () => {
	const me: Me = { id: 2, email: wang.email, name: wang.name, isAdmin: false };
	const signedOut = '你已經登出了（帳號可能被停用，或在別的地方登出了）。請再登入；一直登不進去請找管理員。';

	/** 首頁，用真的 httpServer：/api/me 說是王教練，其他照 flows 回。 */
	async function home(flows: (path: string, method: string) => Response) {
		stubFetch((path, method) => (path === '/api/me' ? json(me) : flows(path, method)));
		const page = editorPage(null, { server: httpServer() });
		render(Page, page.props);
		await flush();
		await flush();
		return page;
	}

	it('拿「我的流程」回 401：回到沒登入的首頁（右上「登入」），說已經登出、找管理員', async () => {
		await home(status(401));
		expect(screen.getByRole('link', { name: '登入' })).toBeTruthy();
		expect(screen.queryByRole('button', { name: /王教練/ })).toBeNull();
		expect(screen.getByText(signedOut)).toBeTruthy();
		expect(screen.queryByText(/連不上伺服器/)).toBeNull();
	});

	it('在首頁點我的流程、打開時回 401（這台沒有離線副本）：回到沒登入的首頁說原因', async () => {
		const summary = { id: 'c1', name: '全國賽', updatedAt: new Date(2026, 10, 7).toISOString() };
		await home((path) => (path === '/api/flows' ? json({ mine: [summary], shared: [], deleted: [] }) : new Response(null, { status: 401 })));
		await fireEvent.click(screen.getByRole('button', { name: /^全國賽/ }));
		await flush();
		await flush();
		expect(screen.getByRole('link', { name: '登入' })).toBeTruthy();
		expect(screen.getByText(signedOut)).toBeTruthy();
	});

	it('新建雲端流程回 401：不寫「連不上伺服器」，回到沒登入的首頁說原因', async () => {
		await home((path, method) => (method === 'POST' ? new Response(null, { status: 401 }) : json({ mine: [], shared: [], deleted: [] })));
		expect(screen.getByRole('group', { name: '存在' })).toBeTruthy();
		await fireEvent.input(screen.getByLabelText('流程名字'), { target: { value: '全國賽' } });
		await fireEvent.click(screen.getByRole('button', { name: '建立' }));
		await flush();
		await flush();
		expect(screen.getByRole('link', { name: '登入' })).toBeTruthy();
		expect(screen.getByText(signedOut)).toBeTruthy();
		expect(screen.queryByText(/連不上伺服器/)).toBeNull();
	});
});

// 編輯器裡（房間、傳上雲端、分享框、音樂檔）收到 401 也一樣：清掉登入狀態、說原因（B15，故事 175、§11）
describe('401：開著流程時帳號被停用、在別的地方登出', () => {
	const signedOut = '你已經登出了（帳號可能被停用，或在別的地方登出了）。請再登入；一直登不進去請找管理員。';

	/** 林教練登入，點首頁我的流程「測試」打開（擁有者）。 */
	async function openCloud() {
		const fake = fakeServer({
			users: [lin],
			signedIn: lin.email,
			flows: [{ id: 'c1', owner: lin.email, flow: libSample(), updatedAt: new Date(2026, 10, 7).toISOString() }]
		});
		const page = editorPage(null, { server: fake.server });
		render(Page, page.props);
		await flush();
		await fireEvent.click(screen.getByRole('button', { name: /^測試/ }));
		await flush();
		return { ...fake, page };
	}

	it('房間斷了、伺服器說沒登入（被停用）：清掉登入狀態，說已經登出、找管理員，不寫「斷線」', async () => {
		const s = await openCloud();
		expect(s.page.editor.home.account).toBeTruthy();
		s.network('expired');
		// 被停用：不是滿 30 天
		s.state.expired = false;
		await flush();
		await flush();
		expect(s.page.editor.home.account).toBeNull();
		expect(screen.getByRole('status').textContent).toBe(signedOut);
		expect(screen.queryByText(/斷線/)).toBeNull();
	});

	it('分享框拿名單回 401：清掉登入狀態，框裡說已經登出', async () => {
		const s = await openCloud();
		s.server.people = httpServer().people;
		s.server.shareLink = httpServer().shareLink;
		stubFetch(status(401));
		await fireEvent.click(screen.getByRole('button', { name: '分享' }));
		await flush();
		expect(within(screen.getByRole('dialog')).getAllByText(signedOut).length).toBeGreaterThan(0);
		expect(s.page.editor.home.account).toBeNull();
	});

	it('放音樂、傳音樂檔回 401：清掉登入狀態，說已經登出', async () => {
		const s = await openCloud();
		s.server.uploadAudio = httpServer().uploadAudio;
		stubFetch(status(401));
		await fireEvent.click(screen.getByRole('button', { name: /^音樂 1/ }));
		const dialog = within(screen.getByRole('dialog', { name: '音樂 1 設定' }));
		await fireEvent.change(dialog.getByLabelText('載入音樂檔'), { target: { files: [new File([new Uint8Array([7, 2, 3])], '主歌.mp3', { type: 'audio/mpeg' })] } });
		await flush();
		expect(dialog.getByRole('alert').textContent).toContain(signedOut);
		expect(s.page.editor.home.account).toBeNull();
	});

	it('傳上雲端回 401：清掉登入狀態，說已經登出，不寫連不上', async () => {
		const fake = fakeServer({ users: [lin], signedIn: lin.email });
		const page = editorPage(null, { server: fake.server });
		render(Page, page.props);
		await flush();
		await openFile(writeFlowFile(recordedFlow(), {}));
		fake.server.uploadFlow = httpServer().uploadFlow;
		stubFetch(status(401));
		await fireEvent.click(screen.getByRole('button', { name: /傳上雲端/ }));
		await flush();
		await flush();
		expect(screen.getByRole('status').textContent).toBe(signedOut);
		expect(page.editor.home.account).toBeNull();
		expect(page.editor.file.cloudId).toBeNull();
	});
});
