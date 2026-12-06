// 練習的權限（#318）：能不能記、誰記的、共用紀錄、只看自己的、沒存進去的、還沒傳的。
// 編輯器 module 在 Node 打開：本機流程、雲端流程（擁有者、編輯者、記錄者、檢視者）、分享連結、離線副本。
import { describe, expect, it } from 'vitest';
import type { StoredAttempt } from '#lib/core';
import type { EditorSession } from '#lib/editor-session.svelte.js';
import { localDate } from '#lib/local-date.js';
import { ALL_ALLOWED as SHARED } from '#lib/practice-rights.js';
import type { OfflineStore, UnsentRecords } from '#lib/offline-store.js';
import { shellOfflineStore } from '#lib/shell-offline.js';
import { cloudEditor, fakeHost, fakeShell, fakeOfflineStore, fakeServer, flush, testEditor } from '#lib/test-fakes.js';
import { libSample } from '#lib/test-flows.js';

const LIN = 'lin@example.com';
const WANG = 'wang@example.com';

/** 畫面從這裡拿的練習的權限（還沒傳的照 id 排）。 */
function rights(session: EditorSession) {
	const p = session.practice;
	return {
		cannotRecord: p.cannotRecord,
		recordedBy: p.recordedBy,
		sharedRecords: p.sharedRecords,
		ownRecordsOnly: p.ownRecordsOnly,
		droppedRecords: p.droppedRecords,
		unsentRecords: [...p.unsentRecords].sort()
	};
}

const ALL_ALLOWED = { cannotRecord: '', recordedBy: {}, sharedRecords: false, ownRecordsOnly: false, droppedRecords: [], unsentRecords: [] };

/** 第 1 組上法的一次（by 記的；沒有 by 是從流程檔傳上來的）。 */
const attempt = (id: string, by?: string): StoredAttempt & { by?: string } => ({
	actionId: 'x1',
	attempt: { id, date: localDate(), who: 'g1', practice: 'drill', whole: true, marks: { p1: '✓' } },
	...(by && { by })
});

/** 林教練的、王教練的、從流程檔來的各一次。 */
const records = () => [attempt('tlin000000001', LIN), attempt('twang00000001', WANG), attempt('tfile00000001')];

/** 用「記」的問題記一次：回被擋的原因（空字串是記了）。 */
async function record(session: EditorSession): Promise<string> {
	const ask = session.recordAsk();
	ask.send({ name: 'recordAttempt', args: ['x1', { date: localDate(), who: 'g1', practice: 'drill', whole: true, marks: { p1: '✓' } }] });
	await flush();
	return ask.error;
}

describe('練習的權限', () => {
	it('本機流程共用的那一個改不動（每個 session 都拿同一個；還沒傳的也是）', () => {
		expect(Object.isFrozen(SHARED)).toBe(true);
		expect(() => (SHARED.unsentRecords as Set<string>).add('t1')).toThrow();
		expect(SHARED.unsentRecords.size).toBe(0);
	});

	it('本機流程：都可以', async () => {
		const t = testEditor(libSample());
		expect(rights(t.session)).toEqual(ALL_ALLOWED);
		expect(await record(t.session)).toBe('');
	});

	it('雲端流程的擁有者：能記、共用紀錄、看得到別人記的名字（流程檔來的沒有名字），自己記的不列', async () => {
		const s = await cloudEditor({ records: records() });
		expect(rights(s.session)).toEqual({
			...ALL_ALLOWED,
			sharedRecords: true,
			recordedBy: { twang00000001: '王教練', tfile00000001: '' }
		});
		expect(await record(s.session)).toBe('');
		expect(s.state.flows[0].records).toHaveLength(4);
	});

	it.each([
		['editor', false],
		['recorder', true]
	] as const)('雲端流程的%s：能記；記錄者只能動自己記的', async (role, ownRecordsOnly) => {
		const s = await cloudEditor({ owner: WANG, people: { [LIN]: role }, records: records() });
		expect(rights(s.session)).toEqual({
			...ALL_ALLOWED,
			sharedRecords: true,
			ownRecordsOnly,
			recordedBy: { twang00000001: '王教練', tfile00000001: '' }
		});
		expect(await record(s.session)).toBe('');
	});

	it('雲端流程的檢視者：不能記（你只能看這支流程），看得到別人記的', async () => {
		const s = await cloudEditor({ owner: WANG, people: { [LIN]: 'viewer' }, records: records() });
		expect(rights(s.session)).toEqual({
			...ALL_ALLOWED,
			cannotRecord: '你只能看這支流程',
			sharedRecords: true,
			recordedBy: { twang00000001: '王教練', tfile00000001: '' }
		});
		expect(await record(s.session)).toBe('你只能看這支流程');
		expect(s.state.flows[0].records).toHaveLength(3);
	});

	it('開著時權限改了：跟著變（編輯者 → 記錄者 → 檢視者）', async () => {
		const s = await cloudEditor({ owner: WANG, people: { [LIN]: 'editor' } });
		s.changeRole('c1', LIN, 'recorder');
		await flush();
		expect(rights(s.session)).toMatchObject({ cannotRecord: '', ownRecordsOnly: true });
		s.changeRole('c1', LIN, 'viewer');
		await flush();
		expect(rights(s.session)).toMatchObject({ cannotRecord: '你只能看這支流程', ownRecordsOnly: false });
	});

	it('被改成檢視者之後重送收過的紀錄：回存著的那一筆，不是「你只能看這支流程」（跟真的伺服器一樣，c2657199）', async () => {
		const s = await cloudEditor({ owner: WANG, people: { [LIN]: 'recorder' }, records: records() });
		s.changeRole('c1', LIN, 'viewer');
		await flush();
		const lin = s.joinAs('c1', LIN);
		const fresh = attempt('tnew000000001');
		lin.room.send({ kind: 'record', attempts: [attempt('tlin000000001'), fresh] });
		await flush();
		expect(lin.heard.filter((m) => m.kind === 'recordsSaved')).toEqual([
			{
				kind: 'recordsSaved',
				saved: [{ ...attempt('tlin000000001'), by: null, mine: true }],
				dropped: [{ id: 'tnew000000001', message: '你只能看這支流程' }]
			}
		]);
		expect(s.state.flows[0].records).toHaveLength(3);
	});

	it('別人記的進來：記下名字', async () => {
		const s = await cloudEditor();
		s.recordAs('c1', WANG, [attempt('twang00000002')]);
		await flush();
		expect(rights(s.session).recordedBy).toEqual({ twang00000002: '王教練' });
	});

	it('回首頁：換回都可以', async () => {
		const s = await cloudEditor({ owner: WANG, people: { [LIN]: 'viewer' }, records: records() });
		s.editor.file.leaveToHome();
		await flush();
		expect(rights(s.session)).toEqual(ALL_ALLOWED);
	});

	it('分享連結（沒有權限）：跟本機流程一樣（練習頁不出現）', async () => {
		const fake = fakeServer({
			users: [],
			signedIn: null,
			flows: [{ id: 'c1', owner: WANG, flow: libSample(), updatedAt: new Date(2026, 10, 7).toISOString(), link: 'share-1', records: records() }]
		});
		const t = testEditor(null, { server: fake.server });
		await t.editor.file.openLink('share-1');
		await flush();
		expect(t.editor.file.source.kind).toBe('link');
		expect(rights(t.session)).toEqual(ALL_ALLOWED);
	});

	it('離線副本：斷網打開能記，記的是還沒傳的；這台存著沒存進去的照舊列出來', async () => {
		const offline = fakeOfflineStore();
		const s = await cloudEditor({ owner: WANG, people: { [LIN]: 'recorder' }, records: records() }, { offline: offline.store });
		s.editor.file.leaveToHome();
		await flush();
		const dropped = { id: 'tgone00000001', date: localDate(), action: '技巧·Lib', who: '第 1 組 小美', marks: '✓··', runThrough: false };
		const saved: UnsentRecords = { flowId: 'c1', flowName: '測試', records: [], amends: [], dropped: [dropped] };
		await offline.store.saveUnsent(saved);
		// 首頁問過登入的是誰（林教練）：修好之前存的（沒記是誰）歸給他（#442）
		await s.editor.home.load();
		s.network('offline');
		await s.editor.file.openCloud('c1');
		await flush();
		expect(s.editor.file.source.kind).toBe('offline');
		expect(rights(s.session)).toEqual({
			...ALL_ALLOWED,
			sharedRecords: true,
			ownRecordsOnly: true,
			recordedBy: { twang00000001: '王教練', tfile00000001: '' },
			droppedRecords: [dropped]
		});

		expect(await record(s.session)).toBe('');
		expect(rights(s.session).unsentRecords).toEqual(s.editor.file.cloud!.unsentIds);
		expect(rights(s.session).unsentRecords).toHaveLength(1);
	});
});

/** 裝置已取得快照，測試決定何時回給讀取者。 */
function holdRead(store: OfflineStore) {
	const started = Promise.withResolvers<void>();
	const gate = Promise.withResolvers<void>();
	const update = store.updateUnsent;
	store.updateUnsent = async (...args) => {
		store.updateUnsent = update;
		const ok = await update(...args);
		started.resolve();
		await gate.promise;
		return ok;
	};
	return { started, gate };
}

it('重新載入同一支流程時斷線：先前讀完的內容不替換斷線後的編輯器', async () => {
	const { store } = fakeOfflineStore();
	const s = await cloudEditor({}, { offline: store });
	const { started, gate } = holdRead(store);
	const opening = s.editor.file.openCloud('c1', true);
	await started.promise;
	s.disconnect();
	await record(s.session);
	gate.resolve();
	await opening;
	await flush();
	expect(s.editor.file.cloud!.offline).toBe(true);
	expect(s.state.recordRequests).toEqual([]);
	expect(rights(s.session).unsentRecords).toHaveLength(1);
});

it('重新載入等裝置讀完時才記的一次仍會傳出', async () => {
	const { store } = fakeOfflineStore();
	const s = await cloudEditor({}, { offline: store });
	s.disconnect();
	await flush();
	const { started, gate } = holdRead(store);
	const opening = s.editor.file.openCloud('c1', true);
	await started.promise;
	await record(s.session);
	gate.resolve();
	await opening;
	await flush();
	expect(s.state.recordRequests.map((r) => r.attempt.marks)).toEqual([{ p1: '✓' }]);
});

it('單視窗 App 的舊版殼列出空清單：重連仍傳出這頁剛記的記號', async () => {
	const shell = fakeShell(['offline']);
	shell.send = async (name) => name.endsWith('List') ? [] : null;
	fakeHost({ shell });
	const s = await cloudEditor({}, { offline: shellOfflineStore(shell) });
	s.disconnect();
	await record(s.session);
	expect(s.state.recordRequests).toEqual([]);
	s.reconnect();
	await flush();
	expect(s.state.recordRequests.map((r) => r.attempt.marks)).toEqual([{ p1: '✓' }]);
	expect(rights(s.session).unsentRecords).toEqual([]);
});

it('新連線先於舊連線的斷線原因抵達，房間確認記錄者才會送', async () => {
	const s = await cloudEditor();
	s.state.holdRoom = true;
	s.room.onconnection(true);
	await record(s.session);
	expect(s.state.recordRequests).toEqual([]);
	s.releaseRoom();
	await flush();
	expect(s.state.recordRequests.map((r) => r.attempt.marks)).toEqual([{ p1: '✓' }]);
});

it.each(['重新連線', '重新查詢登入者'])('%s後，較早問到的登入者不會鎖住目前的分頁', async (change) => {
	const s = await cloudEditor();
	await s.editor.home.load();
	const read = s.server.me;
	const gate = Promise.withResolvers<void>();
	s.server.me = async () => {
		s.server.me = read;
		await gate.promise;
		return { id: 2, email: WANG, name: '王教練', isAdmin: false };
	};
	const loading = s.editor.home.load();
	if (change === '重新連線') {
		s.disconnect();
		s.reconnect();
		await flush();
	} else {
		await s.editor.home.load();
	}
	gate.resolve();
	await loading;
	expect(s.editor.home.account?.id).toBe(1);
	expect(await record(s.session)).toBe('');
	expect(s.state.recordRequests).toHaveLength(1);
});

it('查詢登入者期間回首頁，重新確認目前帳號才列出待傳紀錄', async () => {
	const s = await cloudEditor();
	await s.editor.home.load();
	const read = s.server.me;
	const gate = Promise.withResolvers<void>();
	s.server.me = async () => {
		s.server.me = read;
		await gate.promise;
		return { id: 1, email: LIN, name: '林教練', isAdmin: false };
	};
	const loading = s.editor.home.load();
	s.editor.file.leaveToHome();
	s.state.signedIn = WANG;
	gate.resolve();
	await loading;
	expect(await s.editor.home.myId()).toBe(2);
});

it.each([true, false])('App 先開離線副本時，已確認換人就不能用原教練的名義記錄（回覆先抵達 %s）', async (beforeOpen) => {
	const offline = fakeOfflineStore();
	const s = await cloudEditor({}, { offline: offline.store });
	s.editor.file.leaveToHome();
	await flush();
	await offline.store.saveSignedInHere({ me: { id: 1, email: LIN, name: '林教練', isAdmin: false }, cloudIds: ['c1'] });
	const gate = Promise.withResolvers<void>();
	s.network('offline');
	s.server.me = async () => {
		await gate.promise;
		return { id: 2, email: WANG, name: '王教練', isAdmin: false };
	};
	const checking = s.editor.home.load();
	if (beforeOpen) {
		gate.resolve();
		await checking;
	}
	await s.editor.file.openCloud('c1', false, () => true, offline.copy('c1'));
	gate.resolve();
	await checking;
	expect(s.editor.home.account?.id).toBe(2);
	expect(s.editor.file.cloud!.switched).toBe(true);
	expect(await record(s.session)).not.toBe('');
	expect(offline.of('c1', 1)).toBeNull();
	expect(offline.of('c1', 2)).toBeNull();
});
