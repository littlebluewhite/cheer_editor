// 頁面：斷網記成功率、沒傳的紀錄（#260，#191 的 A）。斷網照記，存在這台（離線存放，重新整理也在），連上自動傳；
// 記錄頁、總表上方的提示條（斷網、傳不上去＋「現在再試」、登入超過 30 天＋「再登入」、傳中、都傳上去了）；
// 還沒傳的那一次後面「沒傳」；斷網時改、刪自己記的；被收回時擋住的框；登出時的小框；首頁「N 筆沒傳」；iPhone 的提醒。
// 伺服器、離線存放換成測試共用的假的（fakeServer 的 network() 換網路，fakeOfflineStore 存在記憶體）。
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import type { StoredAttempt } from '#lib/core';
import { sendUnsent } from '#lib/send-unsent.js';
import { localDate } from '#lib/local-date.js';
import type { UnsentRecords } from '#lib/offline-store.js';
import { editorPage, fakeHost, fakeOfflineStore, fakeServer, fakeShell, flush, type FakeCloudFlow } from '#lib/test-fakes.js';
import { libSample } from '#lib/test-flows.js';
import Page from './+page.svelte';

// jsdom 沒有 scrollIntoView。
Element.prototype.scrollIntoView = () => {};

const pw = '我們這一隊今年一定會贏 go go';
const lin = { email: 'lin@example.com', name: '林教練', isAdmin: false, password: pw };
const wang = { email: 'wang@example.com', name: '王教練', isAdmin: false, password: pw };

/** 王教練的「測試」（libSample：Lib 三個環節上法、中段、下法，第 1 組小美、第 2 組小芳），林教練是記錄者。 */
const wangsFlow = (records: FakeCloudFlow['records'] = []): FakeCloudFlow => ({
	id: 'c1',
	owner: wang.email,
	flow: libSample(),
	updatedAt: new Date(2026, 10, 6, 15, 20).toISOString(),
	people: { [lin.email]: 'recorder' },
	records
});

/** 等房間、離線存放的來回都跑完。 */
const settle = async () => {
	for (let i = 0; i < 4; i++) await flush();
};

/** 林教練登入、打開王教練的「測試」、切到練習。offline：離線存放（同一個就像同一台手機）。 */
async function open(flow: FakeCloudFlow | null = wangsFlow(), offline = fakeOfflineStore(), fake = fakeServer({ users: [lin, wang], signedIn: lin.email, flows: flow ? [flow] : [] })) {
	const page = editorPage(null, { server: fake.server, offline: offline.store });
	const view = render(Page, page.props);
	await settle();
	await fireEvent.click(screen.getByRole('button', { name: /^測試/ }));
	await settle();
	await fireEvent.click(screen.getByRole('button', { name: '練習' }));
	return { ...fake, page, offline, view };
}

const card = (who: string) => within(screen.getByRole('region', { name: who }));
const tap = (who: string, phase: string, mark: '成功' | '小失誤' | '失敗') =>
	fireEvent.click(screen.getByRole('button', { name: `${who} ${phase} ${mark}` }));
/** 記第 1 組小美一次（上法 mark），按「存這一次」。 */
async function recordOne(mark: '成功' | '失敗' = '成功') {
	await tap('第 1 組 小美', '上法', mark);
	await fireEvent.click(card('第 1 組 小美').getByRole('button', { name: '存這一次' }));
	await settle();
}
/** 卡片下面那一排：這天的每一次（記號，別人記的寫名字，還沒傳的寫「沒傳」）。 */
function dayRow(who: string): string[] {
	const list = card(who).queryByRole('list', { name: '這天的每一次' });
	return list ? within(list).getAllByRole('listitem').map((li) => li.textContent!.replace(/\s+/g, ' ').trim()) : [];
}
/** 提示條（練習的頁、日期那一排下面）的字。 */
const bars = () => [...document.querySelectorAll('.practice .bar')].map((b) => b.textContent!.replace(/\s+/g, ' ').trim());
/** 存在假伺服器上的紀錄（沒清掉的）。 */
const stored = (s: { state: { flows: FakeCloudFlow[] } }) => (s.state.flows[0].records ?? []).filter((r) => !r.gone);

describe('斷網照記，連上自動傳', () => {
	it('斷網記一次：存在這台，提示條寫幾筆、那一次寫「沒傳」；連上自動傳，「都傳上去了。」', async () => {
		const s = await open();
		s.network('offline');
		await settle();
		expect(bars()).toEqual(['沒有網路：記的會先存在這台，連上網路自動傳。']);

		await recordOne();
		expect(bars()).toEqual(['沒有網路：還有 1 筆沒傳，連上網路會自動傳。']);
		expect(dayRow('第 1 組 小美')).toEqual(['✓··沒傳']);
		expect(s.offline.of('c1', 1)!.records.map((r) => r.record.attempt.marks)).toEqual([{ p1: '✓' }]);
		expect(stored(s)).toEqual([]);

		s.network('online');
		await settle();
		expect(stored(s).map((r) => [r.attempt.marks, r.by])).toEqual([[{ p1: '✓' }, lin.email]]);
		expect(bars()).toEqual(['都傳上去了。']);
		expect(dayRow('第 1 組 小美')).toEqual(['✓··']);
		expect(s.offline.of('c1', 1)).toBeNull();
	});

	it('斷網時練習頁只有一條提示，跟上方列講法一樣（沒有網路），不說「連上才能改」（#436 U148）', async () => {
		const s = await open();
		s.network('offline');
		await settle();
		expect(bars()).toEqual(['沒有網路：記的會先存在這台，連上網路自動傳。']);
		const title = document.querySelector('.topbar .title')!.textContent!;
		expect(title).toContain('⚠ 沒有網路');
		expect(title).not.toContain('斷線');
		// 看得到的提示（編排區藏著）
		expect(screen.queryAllByRole('status').map((e) => e.textContent!.trim())).toEqual(['沒有網路：記的會先存在這台，連上網路自動傳。']);
	});

	it('連上時先寫「傳中…（N 筆）」', async () => {
		const s = await open();
		s.network('offline');
		await settle();
		await recordOne();
		await recordOne('失敗');
		s.state.holdRoom = true;
		s.network('online');
		await settle();
		// 伺服器說好了，紀錄送出去、還沒回答
		s.releaseRoom(true);
		await flush();
		expect(bars()).toEqual(['傳中…（2 筆）']);
		s.releaseRoom();
		await settle();
		expect(bars()).toEqual(['都傳上去了。']);
		expect(stored(s).length).toBe(2);
	});

	it('重新整理（關掉網頁）也還在：再打開這支流程，放回畫面、接著傳', async () => {
		const offline = fakeOfflineStore();
		const fake = fakeServer({ users: [lin, wang], signedIn: lin.email, flows: [wangsFlow()] });
		const first = await open(null, offline, fake);
		fake.network('offline');
		await settle();
		await recordOne();
		// 關掉網頁
		first.page.session.open(null);
		first.view.unmount();
		document.body.innerHTML = '';

		// 網路回來了，這台又打開（伺服器還沒回答）：沒傳的那一次在畫面上
		fake.network('online');
		fake.state.holdRoom = true;
		const again = await open(null, offline, fake);
		expect(dayRow('第 1 組 小美')).toEqual(['✓··沒傳']);
		fake.releaseRoom();
		await settle();
		expect(stored(again).map((r) => r.attempt.marks)).toEqual([{ p1: '✓' }]);
		expect(dayRow('第 1 組 小美')).toEqual(['✓··']);
		expect(offline.of('c1', 1)).toBeNull();
	});

	it('斷網時按「＋ 記一次全上」：不問，直接開只有自己的一次', async () => {
		const s = await open();
		s.network('offline');
		await settle();
		await fireEvent.click(screen.getByRole('button', { name: '＋ 記一次全上' }));
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(screen.getByRole('button', { name: /存這次全上/ })).toBeTruthy();
	});
});

describe('斷網時改、刪自己記的', () => {
	async function changeFirst(mark: '成功' | '小失誤') {
		await fireEvent.click(card('第 1 組 小美').getByRole('button', { name: /^改第 1 次/ }));
		await fireEvent.click(screen.getByRole('button', { name: `第 1 次 上法 ${mark}` }));
		await fireEvent.click(screen.getByRole('button', { name: '存修改' }));
	}

	async function recordedOffline() {
		const s = await open();
		s.network('offline');
		await settle();
		await recordOne('失敗');
		return s;
	}

	/** 首頁能連上伺服器，練習分頁的房間還斷著。 */
	async function sentFromHome() {
		const s = await recordedOffline();
		s.state.link = 'online';
		await sendUnsent(s.server, s.offline.store, 1);
		expect(stored(s).map((r) => r.attempt.marks)).toEqual([{ p1: '✗' }]);
		return s;
	}

	it('首頁替斷線的練習分頁傳了一次：練習分頁刪掉它，連上後雲端和畫面都沒有這一次', async () => {
		const s = await sentFromHome();
		await fireEvent.click(card('第 1 組 小美').getByRole('button', { name: '刪掉我的上一次' }));
		expect(dayRow('第 1 組 小美')).toEqual([]);
		s.network('online');
		await settle();
		expect(stored(s)).toEqual([]);
		expect(dayRow('第 1 組 小美')).toEqual([]);
		expect(bars()).toEqual(['都傳上去了。']);
	});

	it('首頁替斷線的練習分頁傳了一次：練習分頁改記號，連上後雲端和畫面都用新的記號', async () => {
		const s = await sentFromHome();
		await changeFirst('成功');
		await settle();
		await sendUnsent(s.server, s.offline.store, 1);
		s.network('online');
		await settle();
		expect(stored(s).map((r) => r.attempt.marks)).toEqual([{ p1: '✓' }]);
		expect(dayRow('第 1 組 小美')).toEqual(['✓··']);
		expect(s.offline.of('c1', 1)).toBeNull();
	});

	for (const [where, record] of [['只有這台記過', recordedOffline], ['首頁傳過', sentFromHome]] as const) {
		it(`${where}的那一次：斷線時改了記號、刪掉又救回，連上後只留一筆、記號正確`, async () => {
			const s = await record();
			await changeFirst('成功');
			await fireEvent.click(card('第 1 組 小美').getByRole('button', { name: '刪掉我的上一次' }));
			await fireEvent.click(screen.getByRole('button', { name: '救回' }));
			expect(dayRow('第 1 組 小美')).toEqual(['✓··沒傳']);
			s.network('online');
			await settle();
			expect(stored(s).map((r) => r.attempt.marks)).toEqual([{ p1: '✓' }]);
			expect(dayRow('第 1 組 小美')).toEqual(['✓··']);
			expect(s.offline.of('c1', 1)).toBeNull();
		});
	}

	it('記號還沒寫進裝置就被收回，核對時讀寫失敗都可再試，成功才移除舊值和副本', async () => {
		const s = await open();
		s.state.holdRoom = true;
		await recordOne();
		const store = s.offline.store;
		const update = store.updateUnsent;
		store.updateUnsent = async () => false;
		await changeFirst('小失誤');
		s.state.holdRoom = false;
		s.changeRole('c1', lin.email, null);
		await settle();
		const confirm = async () => {
			const dialog = screen.getByRole('dialog', { name: /這 1 筆沒存進去/ });
			expect(dialog.textContent).toContain('△··');
			await fireEvent.click(within(dialog).getByRole('button', { name: '知道了' }));
			await settle();
		};
		await confirm();
		expect(s.offline.copyIds()).toEqual(['c1']);
		store.updateUnsent = async (id, owner, change) => {
			change(s.offline.of(id, owner));
			return false;
		};
		await confirm();
		expect(s.offline.copyIds()).toEqual(['c1']);
		expect(s.offline.of('c1', 1)?.records[0].row.marks).toBe('✓··');
		store.updateUnsent = update;
		await confirm();
		expect(s.offline.of('c1', 1)).toBeNull();
		expect(s.offline.copyIds()).toEqual([]);
	});

	it('新增和修改都在等回答時被收回：只能核對最後一個記號，不能再記', async () => {
		const s = await open();
		s.state.holdRoom = true;
		await recordOne();
		await changeFirst('小失誤');
		s.state.holdRoom = false;
		s.changeRole('c1', lin.email, null);
		await settle();
		const box = screen.getByRole('dialog', { name: '擁有者收回了你的權限，這 1 筆沒存進去' });
		expect(within(box).getAllByRole('cell').map((c) => c.textContent)).toEqual([localDate(), '技巧·Lib', '第 1 組 小美', '△··']);
		expect(s.page.session.practice.cannotRecord).toBeTruthy();
		await fireEvent.click(within(box).getByRole('button', { name: '知道了' }));
		await settle();
		expect(s.offline.of('c1', 1)).toBeNull();
	});

	it('救回後又改了記號，連上後保留最後一次修改', async () => {
		const s = await sentFromHome();
		await fireEvent.click(card('第 1 組 小美').getByRole('button', { name: '刪掉我的上一次' }));
		await fireEvent.click(screen.getByRole('button', { name: '救回' }));
		await changeFirst('小失誤');
		s.network('online');
		await settle();
		expect(stored(s).map((r) => r.attempt.marks)).toEqual([{ p1: '△' }]);
		expect(dayRow('第 1 組 小美')).toEqual(['△··']);
	});

	it('已經傳的：改、刪先留在這台，連上再送', async () => {
		const s = await open();
		await recordOne('失敗');
		await recordOne('失敗');
		expect(stored(s).length).toBe(2);
		s.network('offline');
		await settle();

		await changeFirst('成功');
		await settle();
		await fireEvent.click(card('第 1 組 小美').getByRole('button', { name: '刪掉我的上一次' }));
		await settle();
		expect(dayRow('第 1 組 小美')).toEqual(['✓··沒傳']);
		expect(bars()).toEqual(['沒有網路：還有 2 筆沒傳，連上網路會自動傳。']);
		expect(stored(s).map((r) => r.attempt.marks)).toEqual([{ p1: '✗' }, { p1: '✗' }]);

		s.network('online');
		await settle();
		expect(stored(s).map((r) => r.attempt.marks)).toEqual([{ p1: '✓' }]);
		expect(dayRow('第 1 組 小美')).toEqual(['✓··']);
		expect(s.offline.of('c1', 1)).toBeNull();
	});

	it('還沒傳的：改了又刪，連上時清掉待傳的刪除，也沒有沒存進去的紀錄', async () => {
		const s = await open();
		s.network('offline');
		await settle();
		await recordOne('失敗');
		await changeFirst('成功');
		await settle();
		expect(bars()).toEqual(['沒有網路：還有 1 筆沒傳，連上網路會自動傳。']);
		expect(s.offline.of('c1', 1)!.records.map((r) => r.record.attempt.marks)).toEqual([{ p1: '✓' }]);
		expect(s.offline.of('c1', 1)!.amends.map((a) => a.request.kind)).toEqual(['changeRecords']);

		await fireEvent.click(card('第 1 組 小美').getByRole('button', { name: '刪掉我的上一次' }));
		await settle();
		expect(dayRow('第 1 組 小美')).toEqual([]);
		expect(bars()).toEqual(['沒有網路：還有 1 筆沒傳，連上網路會自動傳。']);
		s.network('online');
		await settle();
		expect(stored(s)).toEqual([]);
		expect(bars()).toEqual(['都傳上去了。']);
		expect(s.offline.of('c1', 1)).toBeNull();
		expect(document.body.textContent).not.toContain('沒存進去');
	});
});

describe('傳不上去、登入過期', () => {
	it('伺服器沒回應：紅條和「現在再試」；還連不上照樣紅，連得上了一按就傳', async () => {
		const s = await open();
		s.network('unreachable');
		await settle();
		await recordOne();
		expect(bars()).toEqual(['傳不上去（伺服器沒回應）：還有 1 筆沒傳，等一下會自動再試。 現在再試']);

		await fireEvent.click(screen.getByRole('button', { name: '現在再試' }));
		await settle();
		expect(bars()).toEqual(['傳不上去（伺服器沒回應）：還有 1 筆沒傳，等一下會自動再試。 現在再試']);
		expect(stored(s)).toEqual([]);

		// 伺服器回來了（還沒到自動再試的時候）
		s.state.link = 'online';
		s.state.unreachable = false;
		await fireEvent.click(screen.getByRole('button', { name: '現在再試' }));
		await settle();
		expect(stored(s).length).toBe(1);
		expect(bars()).toEqual(['都傳上去了。']);
	});

	it('登入超過 30 天：紅條和「再登入」（到登入頁）；沒傳的留在這台', async () => {
		const s = await open();
		s.network('expired');
		await settle();
		await recordOne();
		expect(bars()).toEqual(['登入超過 30 天了：還有 1 筆沒傳，再登入一次就會傳。 再登入']);
		expect(screen.getByRole('link', { name: '再登入' }).getAttribute('href')).toBe('/login');
		expect(s.offline.of('c1', 1)!.records.length).toBe(1);
		expect(dayRow('第 1 組 小美')).toEqual(['✓··沒傳']);
	});
});

describe('流程被刪了時還有沒傳的', () => {
	it('斷線時流程被刪了：框寫被刪掉了（不是被收回），按「知道了」才刪掉、回首頁', async () => {
		const s = await open();
		s.network('offline');
		await settle();
		await recordOne();
		s.deleteFlow('c1');
		s.network('online');
		await settle();

		const box = screen.getByRole('dialog', { name: '「測試」被擁有者刪掉了，這 1 筆沒存進去' });
		expect(box.textContent).toContain('傳上去時這支流程已經刪掉了');
		await fireEvent.click(within(box).getByRole('button', { name: '知道了' }));
		await settle();
		expect(screen.getByRole('alert').textContent).toContain('「測試」被擁有者刪掉了。');
		expect(s.offline.of('c1', 1)).toBeNull();
	});

	it('斷線時流程被刪了、沒有沒傳的：連上就回首頁，黃條說被刪掉了', async () => {
		const s = await open();
		s.network('offline');
		await settle();
		s.deleteFlow('c1');
		s.network('online');
		await settle();
		expect(s.page.session.flow).toBeNull();
		expect(screen.getByRole('alert').textContent).toContain('「測試」被擁有者刪掉了。');
	});
});

describe('被收回時還有沒傳的', () => {
	it('連上時才知道被收回：擋住畫面的框列出那幾筆，按「知道了」才刪掉、回首頁', async () => {
		const s = await open();
		s.network('offline');
		await settle();
		await recordOne();
		// 王教練（在別的地方）收回了林教練的權限
		s.state.flows[0].people = {};
		s.network('online');
		await settle();

		const box = screen.getByRole('dialog', { name: '擁有者收回了你的權限，這 1 筆沒存進去' });
		expect(box.textContent).toContain('這幾筆只在這台裝置上，按「知道了」就刪掉。要的話，先抄下來再補記。');
		const row = within(box).getAllByRole('row')[1];
		expect(within(row).getAllByRole('cell').map((c) => c.textContent)).toEqual([localDate(), '技巧·Lib', '第 1 組 小美', '✓··']);
		expect(s.offline.of('c1', 1)).not.toBeNull();

		await fireEvent.click(within(box).getByRole('button', { name: '知道了' }));
		await settle();
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(screen.getByRole('alert').textContent).toContain('你已經不能打開「測試」。');
		expect(s.offline.of('c1', 1)).toBeNull();
		expect(stored(s)).toEqual([]);
	});
});

/** 這台存著的沒傳的：flowId 那支流程（名字 flowName）有 n 筆。 */
function unsentOf(flowId: string, flowName: string, n: number): UnsentRecords {
	const records = Array.from({ length: n }, (_, i) => {
		const id = `t${flowId}000000000${i}`.slice(0, 13);
		const record: StoredAttempt = { actionId: 'x1', attempt: { id, date: localDate(), who: 'g1', practice: 'drill', whole: true, marks: { p1: '✓' } } };
		return { record, row: { id, date: localDate(), action: '技巧·Lib', who: '第 1 組 小美', marks: '✓··', runThrough: false } };
	});
	return { flowId, flowName, records, amends: [], dropped: [] };
}

describe('換別人登入（#442）', () => {
	it('王教練記的還沒傳、林教練在同一台登入：首頁不傳、不寫「N 筆沒傳」，打開流程也看不到，留在這台等王教練', async () => {
		const wangs: UnsentRecords = { ...unsentOf('c1', '測試', 2), owner: 2 };
		const offline = fakeOfflineStore({ unsent: [wangs] });
		const s = await open(wangsFlow(), offline);
		await settle();
		expect(stored(s)).toEqual([]);
		expect(dayRow('第 1 組 小美')).toEqual([]);
		expect(bars()).toEqual([]);
		expect(offline.of('c1', 2)).toEqual(wangs);
		// 林教練自己記一次：照傳，記在林教練身上；王教練的還在
		await recordOne();
		expect(stored(s).map((r) => r.by)).toEqual([lin.email]);
		expect(offline.of('c1', 2)).toEqual(wangs);
	});
});

describe('開著的分頁換別人登入了（#447）：只能看，什麼都不送，這台存著的不清', () => {
	const chen = { email: 'chen@example.com', name: '陳教練', isAdmin: false, password: pw };
	const SWITCHED = '這台換別人登入了，這個分頁只能看。重新整理就用現在登入的人打開。';
	/** 林教練（記錄者）開著王教練的「測試」；陳教練在這支流程是 role（沒給是沒有權限）。 */
	const openWith = (role?: 'editor' | 'viewer', offline = fakeOfflineStore()) => {
		const flow: FakeCloudFlow = { ...wangsFlow(), people: { [lin.email]: 'recorder', ...(role && { [chen.email]: role }) } };
		return open(null, offline, fakeServer({ users: [lin, wang, chen], signedIn: lin.email, flows: [flow] }));
	};
	/** 陳教練在這台登入（別的分頁）：瀏覽器的登入換成他，首頁記下這台登入的是他。 */
	async function chenSignsIn(s: Awaited<ReturnType<typeof open>>) {
		s.state.signedIn = chen.email;
		s.state.expired = false;
		await s.offline.store.saveSignedInHere({ me: { id: 3, email: chen.email, name: chen.name, isAdmin: false }, cloudIds: ['c1'] });
	}
	/** 試著記一次：記不了（這台、伺服器都沒多）。 */
	async function cannotRecord(s: Awaited<ReturnType<typeof open>>) {
		const before = s.offline.of('c1', 1)?.records.length ?? 0;
		await recordOne();
		expect(s.offline.of('c1', 1)?.records.length ?? 0).toBe(before);
		expect(stored(s)).toEqual([]);
	}

	it('被收回的提示還開著就換人登入，舊回答不能丟掉任何一方的紀錄', async () => {
		const s = await openWith();
		s.state.holdRoom = true;
		await recordOne();
		s.state.holdRoom = false;
		s.changeRole('c1', lin.email, null);
		await settle();
		const box = screen.getByRole('dialog', { name: /這 1 筆沒存進去/ });
		await chenSignsIn(s);
		await s.offline.store.saveUnsent({ ...unsentOf('c1', '測試', 2), owner: 3 });
		await fireEvent.click(within(box).getByRole('button', { name: '知道了' }));
		await settle();
		expect(s.offline.of('c1', 1)?.records).toHaveLength(1);
		expect(s.offline.of('c1', 3)?.records).toHaveLength(2);
		expect(s.offline.copyIds()).toEqual(['c1']);
	});

	it('斷線記一次、陳教練（編輯者）登入、連回來：伺服器沒收到，這台林教練名下還在；畫面寫換人了，不能改、不能記', async () => {
		const s = await openWith('editor');
		s.network('offline');
		await settle();
		await recordOne();
		await chenSignsIn(s);
		s.network('online');
		await settle();

		expect(stored(s)).toEqual([]);
		expect(s.offline.of('c1', 1)!.records.length).toBe(1);
		expect(bars()).toEqual([SWITCHED]);
		expect(s.page.session.readOnly).toBe(SWITCHED);
		expect(document.querySelector('.topbar .title')!.textContent).toContain('⚠ 換人登入了');
		await cannotRecord(s);
		// 這台存著的（陳教練的離線副本、這台登入的是誰）不清
		expect(s.offline.copy('c1')).not.toBeNull();
		expect(s.offline.signedInHere()?.me.id).toBe(3);
	});

	for (const net of ['online', 'offline'] as const) {
		it(`林教練先登出（分頁變已登出）、陳教練才登入、回到那個分頁（${net === 'online' ? '有網路' : '斷網'}）：不能記，畫面寫換人了`, async () => {
			const s = await openWith('editor');
			s.network('expired');
			await settle();
			await recordOne();
			expect(s.offline.of('c1', 1)!.records.length).toBe(1);
			if (net === 'offline') s.network('offline');
			await chenSignsIn(s);
			document.dispatchEvent(new Event('visibilitychange'));
			await settle();

			expect(bars()).toEqual([SWITCHED]);
			await cannotRecord(s);
			expect(s.offline.of('c1', 1)!.records.length).toBe(1);
		});
	}

	it('換人了之後網路斷了又回來（又用陳教練連上）：照樣掛掉，在場名單上沒有陳教練', async () => {
		const s = await openWith('editor');
		await chenSignsIn(s);
		s.network('offline');
		await settle();
		s.network('online');
		await settle();
		expect(bars()).toEqual([SWITCHED]);
		s.network('offline');
		await settle();
		s.network('online');
		await settle();

		expect(bars()).toEqual([SWITCHED]);
		// 王教練這時打開：在場名單上沒有別人
		const w = s.joinAs('c1', wang.email);
		await settle();
		const present = w.heard.filter((m) => m.kind === 'present').at(-1);
		expect(present && present.kind === 'present' && present.people.map((p) => p.name)).toEqual([]);
	});

	it('連著的時候（沒斷線）陳教練登入、回到分頁：掛掉，在場名單上沒有林教練；林教練再登入回來、回到分頁：能記、傳得上去', async () => {
		const s = await openWith('editor');
		await chenSignsIn(s);
		document.dispatchEvent(new Event('visibilitychange'));
		await settle();
		expect(bars()).toEqual([SWITCHED]);
		const w = s.joinAs('c1', wang.email);
		await settle();
		const present = w.heard.filter((m) => m.kind === 'present').at(-1);
		expect(present && present.kind === 'present' && present.people.map((p) => p.name)).toEqual([]);

		s.state.signedIn = lin.email;
		await s.offline.store.saveSignedInHere({ me: { id: 1, email: lin.email, name: lin.name, isAdmin: false }, cloudIds: ['c1'] });
		document.dispatchEvent(new Event('visibilitychange'));
		await settle();
		await recordOne();
		expect(stored(s).map((r) => r.by)).toEqual([lin.email]);
	});

	it('換人了的分頁按「首頁」：首頁是陳教練的，這台記著登入的還是陳教練（不寫回林教練）', async () => {
		const s = await openWith('editor');
		await chenSignsIn(s);
		document.dispatchEvent(new Event('visibilitychange'));
		await settle();
		expect(bars()).toEqual([SWITCHED]);
		await fireEvent.click(screen.getByRole('button', { name: '首頁' }));
		await settle();
		expect(s.offline.signedInHere()?.me.id).toBe(3);
	});

	it('陳教練沒有權限：不跳「收回了你的權限」，林教練的還在這台', async () => {
		const s = await openWith();
		s.network('offline');
		await settle();
		await recordOne();
		await chenSignsIn(s);
		s.network('online');
		await settle();

		expect(screen.queryByRole('dialog')).toBeNull();
		expect(s.page.session.flow).not.toBeNull();
		expect(bars()).toEqual([SWITCHED]);
		expect(s.offline.of('c1', 1)!.records.length).toBe(1);
		expect(s.offline.copy('c1')).not.toBeNull();
	});

	it('陳教練是檢視者：林教練的還在這台，不列進「沒存進去」', async () => {
		const s = await openWith('viewer');
		s.network('offline');
		await settle();
		await recordOne();
		await chenSignsIn(s);
		s.network('online');
		await settle();

		expect(bars()).toEqual([SWITCHED]);
		expect(document.querySelector('.practice .dropped')).toBeNull();
		expect(s.offline.of('c1', 1)!.records.length).toBe(1);
		expect(s.offline.of('c1', 1)!.dropped).toEqual([]);
	});

	it('林教練再登入回來、回到分頁：連上，能記，紀錄用林教練的名義傳上去', async () => {
		const s = await openWith('editor');
		s.network('offline');
		await settle();
		await recordOne();
		await chenSignsIn(s);
		s.network('online');
		await settle();
		expect(bars()).toEqual([SWITCHED]);

		s.state.signedIn = lin.email;
		await s.offline.store.saveSignedInHere({ me: { id: 1, email: lin.email, name: lin.name, isAdmin: false }, cloudIds: ['c1'] });
		document.dispatchEvent(new Event('visibilitychange'));
		await settle();
		expect(stored(s).map((r) => r.by)).toEqual([lin.email]);
		expect(bars()).toEqual(['都傳上去了。']);
		expect(s.page.session.readOnly).not.toBe(SWITCHED);
		await recordOne('失敗');
		expect(stored(s).map((r) => [r.attempt.marks, r.by])).toEqual([
			[{ p1: '✓' }, lin.email],
			[{ p1: '✗' }, lin.email]
		]);
		expect(s.offline.of('c1', 1)).toBeNull();
	});

	it('林教練傳過的：陳教練連上被擋、林教練回來，那幾次還是「自己記的」（不寫陳教練看到的名字）', async () => {
		const s = await openWith('editor');
		await recordOne();
		expect(dayRow('第 1 組 小美')).toEqual(['✓··']);
		s.network('offline');
		await settle();
		await chenSignsIn(s);
		s.network('online');
		await settle();
		expect(dayRow('第 1 組 小美')).toEqual(['✓··']);

		s.state.signedIn = lin.email;
		await s.offline.store.saveSignedInHere({ me: { id: 1, email: lin.email, name: lin.name, isAdmin: false }, cloudIds: ['c1'] });
		document.dispatchEvent(new Event('visibilitychange'));
		await settle();
		expect(dayRow('第 1 組 小美')).toEqual(['✓··']);
	});

	it('換人時全上表開著、點過格子：格子還在，存不了；林教練再登入回來就能存', async () => {
		const s = await openWith('editor');
		await fireEvent.click(screen.getByRole('button', { name: '＋ 記一次全上' }));
		await settle();
		const sheet = () => within(screen.getByRole('region', { name: '記一次全上' }));
		const slot = () => sheet().getAllByRole('button', { name: /^第 1 組 小美 上法 / })[0];
		await fireEvent.click(slot());
		expect(slot().textContent).toBe('△');
		s.network('offline');
		await settle();
		await chenSignsIn(s);
		s.network('online');
		await settle();

		expect(bars()).toEqual([SWITCHED]);
		expect(slot().textContent).toBe('△');
		await fireEvent.click(sheet().getByRole('button', { name: /^存這次全上/ }));
		await settle();
		expect(stored(s)).toEqual([]);
		expect(s.offline.of('c1', 1)).toBeNull();
		expect(slot().textContent).toBe('△');

		s.state.signedIn = lin.email;
		await s.offline.store.saveSignedInHere({ me: { id: 1, email: lin.email, name: lin.name, isAdmin: false }, cloudIds: ['c1'] });
		document.dispatchEvent(new Event('visibilitychange'));
		await settle();
		await fireEvent.click(sheet().getByRole('button', { name: /^存這次全上/ }));
		await settle();
		expect(screen.queryByRole('region', { name: '記一次全上' })).toBeNull();
		expect(stored(s).length).toBeGreaterThan(0);
		expect(new Set(stored(s).map((r) => r.by))).toEqual(new Set([lin.email]));
		expect(stored(s).some((r) => r.attempt.marks.p1 === '△')).toBe(true);
	});

	it('換人時全上表開著：格子、「這個沒做」、拿哪幾組都按不了（陳教練點的不會算成林教練記的），點過的格子還看得到；林教練回來又能按', async () => {
		const s = await openWith('editor');
		await fireEvent.click(screen.getByRole('button', { name: '＋ 記一次全上' }));
		await settle();
		const sheet = () => within(screen.getByRole('region', { name: '記一次全上' }));
		const slot = () => sheet().getAllByRole('button', { name: /^第 1 組 小美 上法 / })[0] as HTMLButtonElement;
		const notDone = () => sheet().getAllByRole('button', { name: '這個沒做' })[0] as HTMLButtonElement;
		const picks = () => within(sheet().getByRole('group', { name: '我記哪幾組' })).getAllByRole('button') as HTMLButtonElement[];
		const frozen = () => [slot(), notDone(), ...picks()].map((b) => b.disabled);
		await fireEvent.click(slot());
		expect(slot().textContent).toBe('△');
		expect(frozen().some(Boolean)).toBe(false);
		await chenSignsIn(s);
		document.dispatchEvent(new Event('visibilitychange'));
		await settle();
		expect(bars()).toEqual([SWITCHED]);

		expect(slot().textContent).toBe('△');
		expect(frozen().every(Boolean)).toBe(true);

		s.state.signedIn = lin.email;
		await s.offline.store.saveSignedInHere({ me: { id: 1, email: lin.email, name: lin.name, isAdmin: false }, cloudIds: ['c1'] });
		document.dispatchEvent(new Event('visibilitychange'));
		await settle();
		expect(frozen().some(Boolean)).toBe(false);
	});

	it('有新版（房間關了、不再連）的分頁：陳教練登入、回到分頁也變成換人了，不能記', async () => {
		const s = await openWith('editor');
		s.network('offline');
		await settle();
		s.state.fingerprint = 'newer-core';
		s.network('online');
		await settle();
		expect(s.page.editor.file.cloud!.newVersion).toBe(true);
		await recordOne();
		expect(s.offline.of('c1', 1)!.records.length).toBe(1);

		await chenSignsIn(s);
		document.dispatchEvent(new Event('visibilitychange'));
		await settle();
		expect(bars()).toEqual([SWITCHED]);
		await cannotRecord(s);
		expect(s.offline.of('c1', 1)!.records.length).toBe(1);
	});

	it('換成王教練（擁有者）登入：分享按鈕不見，開著的分享對話框關掉（不能改權限、刪流程）；林教練回來不自己跳回來', async () => {
		const s = await openWith();
		await fireEvent.click(screen.getByRole('button', { name: '分享' }));
		await settle();
		expect(screen.getByRole('dialog')).toBeTruthy();
		s.state.signedIn = wang.email;
		await s.offline.store.saveSignedInHere({ me: { id: 2, email: wang.email, name: wang.name, isAdmin: false }, cloudIds: ['c1'] });
		document.dispatchEvent(new Event('visibilitychange'));
		await settle();
		expect(bars()).toEqual([SWITCHED]);

		expect(screen.queryByRole('dialog')).toBeNull();
		expect(screen.queryByRole('button', { name: '分享' })).toBeNull();

		// 林教練回來：分享按鈕回來，對話框不自己跳回來
		s.state.signedIn = lin.email;
		await s.offline.store.saveSignedInHere({ me: { id: 1, email: lin.email, name: lin.name, isAdmin: false }, cloudIds: ['c1'] });
		document.dispatchEvent(new Event('visibilitychange'));
		await settle();
		expect(screen.getByRole('button', { name: '分享' })).toBeTruthy();
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('林教練有「沒存進去」的：換陳教練登入後「知道了」按不了，林教練那份不清', async () => {
		const row = { id: 'tc10000000001', date: localDate(), action: '技巧·Lib', who: '第 1 組 小美', marks: '✓··', runThrough: false };
		const lins: UnsentRecords = { ...unsentOf('c1', '測試', 1), owner: 1, dropped: [row] };
		const s = await openWith('editor', fakeOfflineStore({ unsent: [lins] }));
		expect(document.querySelector('.practice .dropped')).not.toBeNull();
		await chenSignsIn(s);
		document.dispatchEvent(new Event('visibilitychange'));
		await settle();
		expect(bars()).toEqual([SWITCHED]);

		const gotIt = within(document.querySelector<HTMLElement>('.practice .dropped')!).getByRole('button', { name: '知道了' }) as HTMLButtonElement;
		expect(gotIt.disabled).toBe(true);
		expect(s.offline.of('c1', 1)!.dropped).toEqual([row]);
	});

	it('不知道是誰打開的（「我是誰」沒給 id，修好 #442 之前那種）：第一次連上是林教練，換成陳教練才擋；紀錄照舊記在沒記是誰的那份', async () => {
		const flow: FakeCloudFlow = { ...wangsFlow(), people: { [lin.email]: 'recorder', [chen.email]: 'editor' } };
		const fake = fakeServer({ users: [lin, wang, chen], signedIn: lin.email, flows: [flow] });
		const me = fake.server.me;
		fake.server.me = async () => {
			const who = await me();
			return who && ({ ...who, id: undefined } as unknown as typeof who);
		};
		const s = await open(null, fakeOfflineStore(), fake);
		s.network('offline');
		await settle();
		await recordOne();
		expect(s.offline.of('c1')!.records.length).toBe(1);
		// 同一個分頁重新載入，仍記得第一次連上的人，存放位置也不換。
		await s.page.editor.file.openCloud('c1', true);
		await chenSignsIn(s);
		s.network('online');
		await settle();

		expect(stored(s)).toEqual([]);
		expect(bars()).toEqual([SWITCHED]);
		expect(s.offline.of('c1')!.records.length).toBe(1);
	});

	it('回到前景時讀到的舊登入者，不會鎖住後來本人重連的分頁', async () => {
		const s = await openWith('editor');
		const gate = Promise.withResolvers<void>();
		const read = s.offline.store.signedInHere;
		s.offline.store.signedInHere = async () => {
			s.offline.store.signedInHere = read;
			await gate.promise;
			return { me: { id: 3, email: chen.email, name: chen.name, isAdmin: false }, cloudIds: ['c1'] };
		};
		window.dispatchEvent(new Event('focus'));
		s.network('offline');
		s.network('online');
		await settle();
		s.network('offline');
		gate.resolve();
		await settle();
		await recordOne();
		expect(dayRow('第 1 組 小美')).toEqual(['✓··沒傳']);
		expect(s.offline.of('c1', 1)?.records).toHaveLength(1);
	});

	it('登入過期、沒有別人登入：回到分頁照舊能看、能記', async () => {
		const s = await openWith('editor');
		s.network('expired');
		await settle();
		document.dispatchEvent(new Event('visibilitychange'));
		await settle();
		await recordOne();
		expect(bars()).toEqual(['登入超過 30 天了：還有 1 筆沒傳，再登入一次就會傳。 再登入']);
		expect(s.offline.of('c1', 1)!.records.length).toBe(1);
	});
});

describe('首頁、登出', () => {
	it('首頁雲端流程那一列右邊「N 筆沒傳」', async () => {
		const offline = fakeOfflineStore({ unsent: [unsentOf('c1', '測試', 2)] });
		const fake = fakeServer({ users: [lin, wang], signedIn: lin.email, flows: [wangsFlow()] });
		// 伺服器還沒回答：還在傳
		fake.state.holdRoom = true;
		render(Page, editorPage(null, { server: fake.server, offline: offline.store }).props);
		await settle();
		expect(screen.getByRole('button', { name: /^測試/ }).textContent).toContain('2 筆沒傳');
	});

	it('在首頁、有網路：沒傳的自動傳上去，「N 筆沒傳」不見（不用打開那支流程，#436 B18）', async () => {
		const offline = fakeOfflineStore({ unsent: [unsentOf('c1', '測試', 2)] });
		const fake = fakeServer({ users: [lin, wang], signedIn: lin.email, flows: [wangsFlow()] });
		render(Page, editorPage(null, { server: fake.server, offline: offline.store }).props);
		await settle();
		expect(stored(fake).length).toBe(2);
		expect(offline.of('c1', 1)).toBeNull();
		expect(screen.getByRole('button', { name: /^測試/ }).textContent).not.toContain('筆沒傳');
	});

	it('首頁正在傳時打開那支流程：只存一次，這台不留，沒有「沒存進去」', async () => {
		const offline = fakeOfflineStore({ unsent: [unsentOf('c1', '測試', 1)] });
		const fake = fakeServer({ users: [lin, wang], signedIn: lin.email, flows: [wangsFlow()] });
		fake.state.holdRoom = true;
		render(Page, editorPage(null, { server: fake.server, offline: offline.store }).props);
		await settle();
		await fireEvent.click(screen.getByRole('button', { name: /^測試/ }));
		await settle();
		fake.releaseRoom();
		await settle();
		await fireEvent.click(screen.getByRole('button', { name: '練習' }));
		await settle();
		expect(stored(fake).length).toBe(1);
		expect(offline.of('c1', 1)).toBeNull();
		expect(document.body.textContent).not.toContain('沒存進去');
		expect(document.body.textContent).not.toContain('沒傳');
	});

	it('在首頁斷網，網路回來就傳（#436 B18）', async () => {
		const offline = fakeOfflineStore({ unsent: [unsentOf('c1', '測試', 1)] });
		const fake = fakeServer({ users: [lin, wang], signedIn: lin.email, flows: [wangsFlow()] });
		// 打開首頁時伺服器還沒回答就斷網了
		fake.state.holdRoom = true;
		render(Page, editorPage(null, { server: fake.server, offline: offline.store }).props);
		await settle();
		fake.network('offline');
		await settle();
		fake.releaseRoom();
		await settle();
		expect(stored(fake)).toEqual([]);
		fake.network('online');
		await settle();
		expect(stored(fake).length).toBe(1);
		expect(offline.of('c1', 1)).toBeNull();
	});

	it('斷網時登出、這台還有沒傳的：小框叫人先連上網路', async () => {
		const offline = fakeOfflineStore({ unsent: [unsentOf('c1', '測試', 1)] });
		const fake = fakeServer({ users: [lin, wang], signedIn: lin.email, flows: [wangsFlow()] });
		fake.state.holdRoom = true;
		render(Page, editorPage(null, { server: fake.server, offline: offline.store }).props);
		await settle();
		fake.network('offline');
		await settle();
		await fireEvent.click(screen.getByRole('button', { name: '林教練 ▾' }));
		await fireEvent.click(screen.getByRole('menuitem', { name: '登出' }));
		await settle();
		const box = screen.getByRole('dialog', { name: '還有 1 筆成功率紀錄沒傳' });
		expect(box.textContent).toContain('登出就丟掉，別人看不到。先連上網路，等它傳完再登出。');
	});

	it('伺服器沒回應時登出：試著傳、傳不上去就跳小框（不會卡住）', async () => {
		const offline = fakeOfflineStore({ unsent: [unsentOf('c1', '測試', 1)] });
		const fake = fakeServer({ users: [lin, wang], signedIn: lin.email, flows: [wangsFlow()] });
		fake.state.holdRoom = true;
		render(Page, editorPage(null, { server: fake.server, offline: offline.store }).props);
		await settle();
		fake.network('unreachable');
		await settle();
		await fireEvent.click(screen.getByRole('button', { name: '林教練 ▾' }));
		await fireEvent.click(screen.getByRole('menuitem', { name: '登出' }));
		await settle();
		expect(screen.getByRole('dialog', { name: '還有 1 筆成功率紀錄沒傳' })).toBeTruthy();
	});

	it('有網路時登出、這台還有傳不上去的（流程不在了）：小框列每支流程幾筆，不叫人先連上網路；「先不要登出」（預設）、「丟掉，登出」（#436 B18）', async () => {
		const offline = fakeOfflineStore();
		const fake = fakeServer({ users: [lin, wang], signedIn: lin.email, flows: [wangsFlow()] });
		render(Page, editorPage(null, { server: fake.server, offline: offline.store }).props);
		await settle();
		// 首頁核對完清單後，另一分頁又留下傳不上去的紀錄。
		await offline.store.saveUnsent(unsentOf('c8', '區賽 2026', 1));
		await offline.store.saveUnsent(unsentOf('c9', '春季盃', 2));
		const logout = async () => {
			await fireEvent.click(screen.getByRole('button', { name: '林教練 ▾' }));
			await fireEvent.click(screen.getByRole('menuitem', { name: '登出' }));
			await settle();
		};
		await logout();
		const box = screen.getByRole('dialog', { name: '還有 3 筆成功率紀錄沒傳' });
		expect(box.textContent).toContain('有網路也傳不上去（例：流程被收回、被刪掉了）。登出就丟掉，別人看不到。');
		expect(box.textContent).not.toContain('先連上網路');
		const rows = within(box).getAllByRole('listitem').map((li) => [...li.children].map((c) => c.textContent).join('｜'));
		expect(rows).toEqual(['區賽 2026｜1 筆', '春季盃｜2 筆']);
		expect(document.activeElement).toBe(within(box).getByRole('button', { name: '先不要登出' }));

		await fireEvent.click(within(box).getByRole('button', { name: '先不要登出' }));
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(fake.state.signedIn).toBe(lin.email);

		await logout();
		await fireEvent.click(screen.getByRole('button', { name: '丟掉，登出' }));
		await settle();
		expect(fake.state.signedIn).toBeNull();
		expect(await offline.store.unsent()).toEqual([]);
	});

	it('這台沒有沒傳的：直接登出', async () => {
		const fake = fakeServer({ users: [lin, wang], signedIn: lin.email, flows: [wangsFlow()] });
		render(Page, editorPage(null, { server: fake.server }).props);
		await settle();
		await fireEvent.click(screen.getByRole('button', { name: '林教練 ▾' }));
		await fireEvent.click(screen.getByRole('menuitem', { name: '登出' }));
		await settle();
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(fake.state.signedIn).toBeNull();
	});
});

describe('iPhone、iPad 的 Safari：提醒加到主畫面', () => {
	const hint = () => screen.queryByRole('complementary', { name: '加到主畫面，沒傳的紀錄才不會被清掉' });

	it('第一次記好後從下面滑上來；「知道了」以後不跳', async () => {
		const s = await open(wangsFlow(), fakeOfflineStore({ volatile: true }));
		expect(hint()).toBeNull();
		await recordOne();
		expect(hint()!.textContent).toContain('按 Safari 下面的「分享」');
		await fireEvent.click(within(hint()!).getByRole('button', { name: '知道了' }));
		expect(hint()).toBeNull();
		await recordOne();
		expect(hint()).toBeNull();

		// 換一支再打開這支（回首頁）、記第一次：不再跳
		s.page.session.open(null);
		await settle();
		await fireEvent.click(screen.getByRole('button', { name: /^測試/ }));
		await settle();
		await fireEvent.click(screen.getByRole('button', { name: '練習' }));
		await recordOne();
		expect(hint()).toBeNull();
	});

	it('App 裡（#392）：殼的資料不會被清，不提醒加到主畫面', async () => {
		fakeHost({ shell: fakeShell() });
		await open(wangsFlow(), fakeOfflineStore({ volatile: true }));
		await recordOne();
		expect(dayRow('第 1 組 小美')).toEqual(['✓··']);
		expect(hint()).toBeNull();
	});

	it('「下次再說」：這次不再跳，下次打開這支流程、記第一次再跳', async () => {
		const s = await open(wangsFlow(), fakeOfflineStore({ volatile: true }));
		await recordOne();
		await fireEvent.click(within(hint()!).getByRole('button', { name: '下次再說' }));
		expect(hint()).toBeNull();
		await recordOne();
		expect(hint()).toBeNull();

		s.page.session.open(null);
		await settle();
		await fireEvent.click(screen.getByRole('button', { name: /^測試/ }));
		await settle();
		await fireEvent.click(screen.getByRole('button', { name: '練習' }));
		expect(hint()).toBeNull();
		await recordOne();
		expect(hint()).not.toBeNull();
	});

	it('電腦、Android、從主畫面打開的不跳', async () => {
		await open();
		await recordOne();
		expect(hint()).toBeNull();
	});
});

describe('同一台兩個分頁開同一支（#448）：存的時候先讀這台的、合起來，不蓋掉別的分頁記的', () => {
	type Offline = ReturnType<typeof fakeOfflineStore>;
	type Fake = ReturnType<typeof fakeServer>;
	/** 開一個分頁（同一個假伺服器、同一個離線存放就像同一台），林教練打開「測試」、切到練習；畫面只在這個分頁裡找。 */
	async function tab(offline: Offline, fake: Fake) {
		const page = editorPage(null, { server: fake.server, offline: offline.store });
		const view = render(Page, page.props);
		const q = within(view.container as HTMLElement);
		await settle();
		await fireEvent.click(q.getByRole('button', { name: /^測試/ }));
		await settle();
		await fireEvent.click(q.getByRole('button', { name: '練習' }));
		const meimei = () => within(q.getByRole('region', { name: '第 1 組 小美' }));
		return {
			q,
			meimei,
			/** 記第 1 組小美一次（上法 mark），按「存這一次」。 */
			async record(mark: '成功' | '失敗') {
				await fireEvent.click(q.getByRole('button', { name: `第 1 組 小美 上法 ${mark}` }));
				await fireEvent.click(meimei().getByRole('button', { name: '存這一次' }));
				await settle();
			},
			/** 小美那一排：這天的每一次。 */
			row(): string[] {
				const list = meimei().queryByRole('list', { name: '這天的每一次' });
				return list ? within(list).getAllByRole('listitem').map((li) => li.textContent!.replace(/\s+/g, ' ').trim()) : [];
			},
			close() {
				page.session.open(null);
				view.unmount();
			}
		};
	}
	const setup = (records: FakeCloudFlow['records'] = []) => ({
		offline: fakeOfflineStore(),
		fake: fakeServer({ users: [lin, wang], signedIn: lin.email, flows: [wangsFlow(records)] })
	});
	/** 這台存著、林教練記的那幾次（上法的記號）。 */
	const kept = (offline: Offline) => (offline.of('c1', 1)?.records ?? []).map((r) => r.record.attempt.marks.p1).sort();

	/** 只延後這一次讀改存，模擬裝置還沒回覆就收到另一個房間訊息。 */
	function holdNextUpdate(offline: Offline) {
		const gate = Promise.withResolvers<void>();
		const update = offline.store.updateUnsent;
		offline.store.updateUnsent = async (...args) => {
			offline.store.updateUnsent = update;
			await gate.promise;
			return update(...args);
		};
		return gate;
	}

	it('首頁確認時練習分頁又記一次：第一個回答只清掉看過的那次，再提示新的', async () => {
		const { offline, fake } = setup();
		const practice = await tab(offline, fake);
		fake.network('offline');
		await settle();
		await practice.record('成功');
		const home = fakeServer({ users: [lin, wang], signedIn: lin.email });
		const view = render(Page, editorPage(null, { server: home.server, offline: offline.store }).props);
		const q = within(view.container as HTMLElement);
		await settle();
		const dialog = () => q.getByRole('dialog', { name: /這 1 筆沒存進去/ });
		expect(dialog().textContent).toContain('✓··');
		await practice.record('失敗');
		const first = within(dialog()).getByRole('button', { name: '知道了' });
		await fireEvent.click(first);
		await settle();
		expect(kept(offline)).toEqual(['✗']);
		expect(dialog().textContent).toContain('✗··');
		expect(offline.copyIds()).toEqual(['c1']);
		await fireEvent.click(first);
		await settle();
		expect(kept(offline)).toEqual(['✗']);
		await fireEvent.click(within(dialog()).getByRole('button', { name: '知道了' }));
		await settle();
		expect(offline.of('c1', 1)).toBeNull();
		expect(offline.copyIds()).toEqual([]);
	});

	it('斷網，分頁 1 記 ✓、分頁 2 記 ✗：這台兩次都在；關掉分頁 1 再打開這支，兩次都在', async () => {
		const { offline, fake } = setup();
		const one = await tab(offline, fake);
		const two = await tab(offline, fake);
		fake.network('offline');
		await settle();
		await one.record('成功');
		await two.record('失敗');
		expect(kept(offline)).toEqual(['✓', '✗']);

		one.close();
		const again = await tab(offline, fake);
		expect(again.row().sort()).toEqual(['✓··沒傳', '✗··沒傳']);
	});

	it('分頁 2 沒有沒傳的：分頁 1 斷網記 ✓，分頁 2 連上（伺服器說可以送了）也不刪掉這台的', async () => {
		const { offline, fake } = setup();
		const one = await tab(offline, fake);
		await tab(offline, fake);
		fake.network('offline');
		await settle();
		await one.record('成功');
		expect(kept(offline)).toEqual(['✓']);

		// 連上：兩個分頁都打招呼、伺服器說可以送了；分頁 1 送出去的先留著不回答
		fake.state.holdRoom = true;
		fake.network('online');
		await settle();
		fake.releaseRoom(true);
		await settle();
		expect(kept(offline)).toEqual(['✓']);
		expect(stored(fake)).toEqual([]);
	});

	it('分頁 1 記 ✓、分頁 2 記 ✗，都存在這台；分頁 2 關掉，分頁 1 連上、✓ 傳完：這台只剩 ✗', async () => {
		const { offline, fake } = setup();
		const one = await tab(offline, fake);
		const two = await tab(offline, fake);
		fake.network('offline');
		await settle();
		await one.record('成功');
		await two.record('失敗');
		two.close();

		fake.network('online');
		await settle();
		expect(stored(fake).map((r) => r.attempt.marks.p1)).toEqual(['✓']);
		expect(kept(offline)).toEqual(['✗']);
	});

	it('分頁 1 斷網記 ✓、分頁 2 打開時讀進來；分頁 1 刪掉 ✓，分頁 2 再記 ✗：這台只剩 ✗（分頁 2 沒碰過的 ✓ 不加回來）', async () => {
		const { offline, fake } = setup();
		const one = await tab(offline, fake);
		fake.network('offline');
		await settle();
		await one.record('成功');
		const two = await tab(offline, fake);
		expect(two.row()).toEqual(['✓··沒傳']);

		await fireEvent.click(one.meimei().getByRole('button', { name: '刪掉我的上一次' }));
		await settle();
		expect(kept(offline)).toEqual([]);
		await two.record('失敗');
		expect(kept(offline)).toEqual(['✗']);

		one.close();
		fake.network('online');
		await settle();
		expect(fake.state.recordRequests.map((r) => r.attempt.marks.p1)).toEqual(['✗']);
		expect(stored(fake).map((r) => r.attempt.marks.p1)).toEqual(['✗']);
		expect(two.row()).toEqual(['✗··']);
		expect(kept(offline)).toEqual([]);
	});

	it('連回核對失敗：分頁 1 刪掉的 ✓ 不送；分頁 2 存不進這台的 ✗ 仍能傳，讀取恢復後只剩 ✗', async () => {
		const { offline, fake } = setup();
		const one = await tab(offline, fake);
		fake.network('offline');
		await settle();
		await one.record('成功');
		const two = await tab(offline, fake);
		await fireEvent.click(one.meimei().getByRole('button', { name: '刪掉我的上一次' }));
		await settle();
		one.close();
		const update = offline.store.updateUnsent;
		offline.store.updateUnsent = async () => false;
		await two.record('失敗');
		fake.network('online');
		await settle();
		expect(fake.state.recordRequests).toEqual([]);
		offline.store.updateUnsent = update;
		await vi.waitFor(() => expect(two.row()).toEqual(['✗··']));
		expect(fake.state.recordRequests.map((r) => r.attempt.marks.p1)).toEqual(['✗']);
	});

	it('分頁 2 讀到分頁 1 的 ✓，分頁 1 接著改成 ✗，分頁 2 連回要送這台存的 ✗', async () => {
		const { offline, fake } = setup();
		const one = await tab(offline, fake);
		fake.network('offline');
		await settle();
		await one.record('成功');
		const two = await tab(offline, fake);
		await fireEvent.click(one.meimei().getByRole('button', { name: /^改第 1 次/ }));
		await fireEvent.click(one.q.getByRole('button', { name: '第 1 次 上法 失敗' }));
		await fireEvent.click(one.q.getByRole('button', { name: '存修改' }));
		await settle();
		expect(kept(offline)).toEqual(['✗']);
		one.close();
		fake.network('online');
		await settle();
		expect(fake.state.recordRequests.map((r) => r.attempt.marks.p1)).toEqual(['✗']);
		expect(stored(fake).map((r) => r.attempt.marks.p1)).toEqual(['✗']);
		expect(two.row()).toEqual(['✗··']);
	});

	it.each([true, false])('編輯器的新增回覆寫入成功 %s：保留另一頁後改的 ✗，首頁補送後雲端留下最新記號', async (canSave) => {
		const { offline, fake } = setup();
		const sender = await tab(offline, fake);
		fake.network('offline');
		await settle();
		await sender.record('成功');
		const other = await tab(offline, fake);
		fake.network('unreachable');
		await settle();
		fake.state.link = 'online';
		fake.state.unreachable = false;
		fake.state.holdRoom = true;
		await fireEvent.click(sender.q.getByRole('button', { name: '現在再試' }));
		await settle();
		fake.releaseRoom(true);
		await settle();

		await fireEvent.click(other.meimei().getByRole('button', { name: /^改第 1 次/ }));
		await fireEvent.click(other.q.getByRole('button', { name: '第 1 次 上法 失敗' }));
		await fireEvent.click(other.q.getByRole('button', { name: '存修改' }));
		await settle();
		other.close();
		const update = offline.store.updateUnsent;
		if (!canSave) offline.store.updateUnsent = async () => false;
		fake.releaseRoom();
		await settle();
		offline.store.updateUnsent = update;
		const [record] = stored(fake);
		expect(record.attempt.marks.p1).toBe('✓');
		if (canSave) expect(offline.of('c1', 1)?.amends.map((a) => a.request.kind)).toEqual(['changeRecords']);
		else await sender.record('成功');
		sender.close();
		await sendUnsent(fake.server, offline.store, 1);
		expect(stored(fake).filter((r) => r.attempt.id === record.attempt.id).map((r) => r.attempt.marks.p1)).toEqual(['✗']);
		expect(offline.of('c1', 1)).toBeNull();
	});

	it('分頁 2 讀進分頁 1 改過的記號後，分頁 1 又改一次：連上只傳最後的記號', async () => {
		const { offline, fake } = setup();
		const one = await tab(offline, fake);
		fake.network('offline');
		await settle();
		await one.record('成功');
		async function change(mark: string) {
			await fireEvent.click(one.meimei().getByRole('button', { name: /^改第 1 次/ }));
			await fireEvent.click(one.q.getByRole('button', { name: `第 1 次 上法 ${mark}` }));
			await fireEvent.click(one.q.getByRole('button', { name: '存修改' }));
			await settle();
		}
		await change('失敗');
		const two = await tab(offline, fake);
		await change('小失誤');
		one.close();
		fake.network('online');
		await settle();
		expect(stored(fake).map((r) => r.attempt.marks.p1)).toEqual(['△']);
		expect(two.row()).toEqual(['△··']);
	});

	it('另一個分頁先把 ✓ 傳完，原分頁連回時不再傳，照伺服器顯示 ✓ 一次', async () => {
		const { offline, fake } = setup();
		const one = await tab(offline, fake);
		fake.network('offline');
		await settle();
		await one.record('成功');
		const two = await tab(offline, fake);
		fake.network('unreachable');
		await settle();
		fake.state.link = 'online';
		fake.state.unreachable = false;
		await fireEvent.click(two.q.getByRole('button', { name: '現在再試' }));
		await settle();
		expect(kept(offline)).toEqual([]);
		expect(two.row()).toEqual(['✓··']);
		fake.network('online');
		await settle();
		expect(fake.state.recordRequests.map((r) => r.attempt.marks.p1)).toEqual(['✓']);
		expect(one.row()).toEqual(['✓··']);
	});

	it('剛記的 ✗ 存不進這台，恢復後連回讀到空的，仍傳 ✗ 一次', async () => {
		const { offline, fake } = setup();
		const one = await tab(offline, fake);
		fake.network('offline');
		await settle();
		const update = offline.store.updateUnsent;
		offline.store.updateUnsent = async () => false;
		await one.record('失敗');
		expect(kept(offline)).toEqual([]);
		offline.store.updateUnsent = update;
		fake.network('online');
		await settle();
		expect(fake.state.recordRequests.map((r) => r.attempt.marks.p1)).toEqual(['✗']);
		expect(one.row()).toEqual(['✗··']);
	});

	it('連回時讀不到這台存的 ✓，仍保住這一次', async () => {
		const { offline, fake } = setup();
		const one = await tab(offline, fake);
		fake.network('offline');
		await settle();
		await one.record('成功');
		const update = offline.store.updateUnsent;
		offline.store.updateUnsent = async () => {
			offline.store.updateUnsent = update;
			return false;
		};
		fake.network('online');
		await settle();
		expect(fake.state.recordRequests).toEqual([]);
		expect(one.row()).toEqual(['✓··沒傳']);
		await vi.waitFor(() => expect(one.row()).toEqual(['✓··']));
		expect(fake.state.recordRequests.map((r) => r.attempt.marks.p1)).toEqual(['✓']);
		expect(one.row()).toEqual(['✓··']);
		expect(kept(offline)).toEqual([]);
	});

	it('連回時，讀這台存的期間別人又記的一次，留在房間起初那份紀錄之後', async () => {
		const { offline, fake } = setup();
		const one = await tab(offline, fake);
		fake.network('offline');
		await settle();
		await one.record('失敗');
		const gate = holdNextUpdate(offline);
		fake.network('online');
		await settle();
		fake.recordAs('c1', lin.email, [unsentOf('c1', '測試', 1).records[0].record]);
		await settle();
		gate.resolve();
		await settle();
		expect(one.row().sort()).toEqual(['✓——', '✗··']);
	});

	it('核對期間斷線又換人，舊連線的核對完成也不送前一位的紀錄', async () => {
		const { offline, fake } = setup();
		const one = await tab(offline, fake);
		fake.network('offline');
		await settle();
		await one.record('失敗');
		const gate = holdNextUpdate(offline);
		fake.network('online');
		await settle();
		fake.network('offline');
		fake.state.signedIn = wang.email;
		fake.network('online');
		await settle();
		gate.resolve();
		await settle();
		expect(kept(offline)).toEqual(['✗']);
		expect(fake.state.recordRequests).toEqual([]);
		expect(one.row()).toEqual(['✗··沒傳']);
	});

	it('只有修改待傳：讀不到時保留房間訊息，恢復後送另一頁最後存的記號', async () => {
		const { offline, fake } = setup();
		const one = await tab(offline, fake);
		await one.record('成功');
		fake.network('offline');
		await settle();
		async function change(mark: string) {
			await fireEvent.click(one.meimei().getByRole('button', { name: /^改第 1 次/ }));
			await fireEvent.click(one.q.getByRole('button', { name: `第 1 次 上法 ${mark}` }));
			await fireEvent.click(one.q.getByRole('button', { name: '存修改' }));
			await settle();
		}
		await change('失敗');
		const two = await tab(offline, fake);
		await change('小失誤');
		one.close();
		const update = offline.store.updateUnsent;
		offline.store.updateUnsent = async () => false;
		fake.network('online');
		await settle();
		expect(stored(fake).map((r) => r.attempt.marks.p1)).toEqual(['✓']);
		offline.store.updateUnsent = update;
		await vi.waitFor(() => expect(two.row()).toEqual(['△··']));
		expect(stored(fake).map((r) => r.attempt.marks.p1)).toEqual(['△']);
	});

	it('分頁 1 斷網改、刪、救回自己記的（已經傳的），分頁 2 記 ✗：兩邊的都留在這台；分頁 1 連上送自己的，分頁 2 的留著', async () => {
		const { offline, fake } = setup();
		const one = await tab(offline, fake);
		await one.record('失敗');
		await one.record('失敗');
		const two = await tab(offline, fake);
		fake.network('offline');
		await settle();

		await fireEvent.click(one.meimei().getByRole('button', { name: /^改第 1 次/ }));
		await fireEvent.click(one.q.getByRole('button', { name: '第 1 次 上法 成功' }));
		await fireEvent.click(one.q.getByRole('button', { name: '存修改' }));
		await settle();
		await two.record('失敗');
		await fireEvent.click(one.meimei().getByRole('button', { name: '刪掉我的上一次' }));
		await settle();
		await fireEvent.click(one.q.getByRole('button', { name: '救回' }));
		await settle();
		const u = offline.of('c1', 1)!;
		expect(u.amends.map((a) => a.request.kind)).toEqual(['changeRecords', 'deleteRecords', 'restoreRecords']);
		expect(kept(offline)).toEqual(['✗']);

		two.close();
		fake.network('online');
		await settle();
		expect(stored(fake).map((r) => r.attempt.marks.p1)).toEqual(['✓', '✗']);
		expect(offline.of('c1', 1)!.amends).toEqual([]);
		expect(kept(offline)).toEqual(['✗']);
	});
});
