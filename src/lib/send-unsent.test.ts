// 要求刪除帳號前把這台沒傳的紀錄傳上去（#370）：伺服器、離線存放換成測試共用的假的。
// 林教練是使用者 1、王教練是 2（假的伺服器照 users 的順序給 id）；修好之前存的（沒記是誰）傳的時候歸給林教練（#442）。
// 帳號頁怎麼用它在 routes/account/account.svelte.test.ts。
import { describe, expect, it } from 'vitest';
import type { UnsentRecords } from '#lib/offline-store.js';
import { sendUnsent } from '#lib/send-unsent.js';
import { fakeOfflineStore, fakeServer, flush } from '#lib/test-fakes.js';
import { libSample } from '#lib/test-flows.js';

const lin = { email: 'lin@example.com', name: '林教練', isAdmin: false, password: '我們這一隊今年一定會贏 go go' };
const wang = { email: 'wang@example.com', name: '王教練', isAdmin: false, password: '我們這一隊今年一定會贏 go go' };

/** 第 1 組小美記了一次（id 是 id）。 */
const recorded = (id: string): UnsentRecords['records'][number] => ({
	record: { actionId: 'x1', attempt: { id, date: '2026-11-07', who: 'g1', practice: 'drill', whole: true, marks: { p1: '✓' } } },
	row: { id, date: '2026-11-07', action: '技巧·Lib', who: '第 1 組 小美', marks: '✓··', runThrough: false }
});

describe('傳這台沒傳的紀錄', () => {
	it('別人記的（#442）：王教練登入過期、林教練登入，王教練記的不傳、留在這台；林教練自己記的照傳', async () => {
		const fake = fakeServer({
			users: [lin, wang],
			signedIn: lin.email,
			flows: [{ id: 'c1', owner: wang.email, flow: libSample(), updatedAt: '2026-11-07T00:00:00Z', people: { [lin.email]: 'recorder' } }]
		});
		const wangs: UnsentRecords = { flowId: 'c1', owner: 2, flowName: '區賽', records: [recorded('twang00000001')], amends: [], dropped: [] };
		const lins: UnsentRecords = { flowId: 'c1', owner: 1, flowName: '區賽', records: [recorded('tlin000000001')], amends: [], dropped: [] };
		const offline = fakeOfflineStore({ unsent: [wangs, lins] });
		await sendUnsent(fake.server, offline.store, 1);
		expect(fake.state.flows[0].records?.map((r) => [r.attempt.id, r.by])).toEqual([['tlin000000001', lin.email]]);
		expect(offline.of('c1', 2)).toEqual(wangs);
		expect(offline.of('c1', 1)).toBeNull();
	});

	it('連上房間時伺服器說這條連線是別人（#447：首頁以為是林教練，瀏覽器已經換王教練登入）：不傳，留在這台', async () => {
		const fake = fakeServer({
			users: [lin, wang],
			signedIn: wang.email,
			flows: [{ id: 'c1', owner: wang.email, flow: libSample(), updatedAt: '2026-11-07T00:00:00Z', people: { [lin.email]: 'recorder' } }]
		});
		const lins: UnsentRecords = { flowId: 'c1', owner: 1, flowName: '區賽', records: [recorded('tlin000000001')], amends: [], dropped: [] };
		const offline = fakeOfflineStore({ unsent: [lins] });
		await sendUnsent(fake.server, offline.store, 1);
		expect(fake.state.flows[0].records ?? []).toEqual([]);
		expect(offline.of('c1', 1)).toEqual(lins);
	});

	it('不知道登入的是誰（#442）：什麼都不傳', async () => {
		const fake = fakeServer({
			users: [lin],
			signedIn: lin.email,
			flows: [{ id: 'c1', owner: lin.email, flow: libSample(), updatedAt: '2026-11-07T00:00:00Z' }]
		});
		const old: UnsentRecords = { flowId: 'c1', flowName: '區賽', records: [recorded('tfirst0000001')], amends: [], dropped: [] };
		const offline = fakeOfflineStore({ unsent: [old] });
		await sendUnsent(fake.server, offline.store, null);
		expect(fake.state.flows[0].records ?? []).toEqual([]);
		expect(offline.of('c1')).toEqual(old);
	});

	it('等伺服器回答時別的分頁又記了一次：伺服器收了的拿掉，後記的那次留在這台', async () => {
		const fake = fakeServer({
			users: [lin],
			signedIn: lin.email,
			flows: [{ id: 'c1', owner: lin.email, flow: libSample(), updatedAt: '2026-11-07T00:00:00Z' }]
		});
		const offline = fakeOfflineStore({ unsent: [{ flowId: 'c1', flowName: '區賽', records: [recorded('tfirst0000001')], amends: [], dropped: [] }] });
		fake.state.holdRoom = true;
		const done = sendUnsent(fake.server, offline.store, 1);
		await flush();
		// 打招呼回答了，記的那一批送出去、留著還沒回
		fake.releaseRoom(true);
		await flush();
		const [u] = await offline.store.unsent();
		await offline.store.saveUnsent({ ...u, records: [...u.records, recorded('tsecond000002')] });
		fake.releaseRoom();
		await done;
		expect(fake.state.flows[0].records?.map((r) => r.attempt.id)).toEqual(['tfirst0000001']);
		expect(offline.of('c1', 1)!.records.map((r) => r.record.attempt.id)).toEqual(['tsecond000002']);
	});

	it('伺服器沒照做的刪（記錄者刪別人記的，伺服器回答時那一次還在）：不算傳了，留在這台', async () => {
		const wangs = recorded('twang00000001').record;
		const fake = fakeServer({
			users: [lin, wang],
			signedIn: lin.email,
			flows: [
				{
					id: 'c1',
					owner: wang.email,
					flow: libSample(),
					updatedAt: '2026-11-07T00:00:00Z',
					people: { [lin.email]: 'recorder' },
					records: [{ ...wangs, by: wang.email }]
				}
			]
		});
		const amend = { ids: ['twang00000001'], request: { kind: 'deleteRecords' as const, ids: ['twang00000001'] } };
		const offline = fakeOfflineStore({ unsent: [{ flowId: 'c1', flowName: '區賽', records: [], amends: [amend], dropped: [] }] });
		await sendUnsent(fake.server, offline.store, 1);
		expect(fake.state.flows[0].records?.filter((r) => !r.gone).map((r) => r.attempt.id)).toEqual(['twang00000001']);
		expect(offline.of('c1', 1)!.amends).toEqual([amend]);
	});
	it('等伺服器回答時別的分頁改了那一次的記號（同一個 id）：伺服器收的是改之前的，改過的留在這台（下次送「改」）', async () => {
		const fake = fakeServer({
			users: [lin],
			signedIn: lin.email,
			flows: [{ id: 'c1', owner: lin.email, flow: libSample(), updatedAt: '2026-11-07T00:00:00Z' }]
		});
		const offline = fakeOfflineStore({ unsent: [{ flowId: 'c1', flowName: '區賽', records: [recorded('tfirst0000001')], amends: [], dropped: [] }] });
		fake.state.holdRoom = true;
		const done = sendUnsent(fake.server, offline.store, 1);
		await flush();
		fake.releaseRoom(true);
		await flush();
		const [u] = await offline.store.unsent();
		const changed = structuredClone(u.records[0]);
		changed.record.attempt.marks = { p1: '✗' };
		await offline.store.saveUnsent({ ...u, records: [changed] });
		fake.releaseRoom();
		await done;
		// 伺服器上那一次已經有了（再記一次不會換）：改過的記號變成「改」留在這台，下次送
		expect(offline.of('c1', 1)!.records).toEqual([]);
		expect(offline.of('c1', 1)!.amends).toEqual([{ ids: ['tfirst0000001'], request: { kind: 'changeRecords', attempts: [changed.record] } }]);
	});

	it.each([false, true])('等刪的回答時別頁救回又刪同一次，後來的操作照先後留著（原本的刪已由別頁結清 %s）', async (settled) => {
		const mine = recorded('tmine00000001').record;
		const fake = fakeServer({
			users: [lin],
			signedIn: lin.email,
			flows: [{ id: 'c1', owner: lin.email, flow: libSample(), updatedAt: '2026-11-07T00:00:00Z', records: [{ ...mine, by: lin.email }] }]
		});
		const del = { ids: ['tmine00000001'], request: { kind: 'deleteRecords' as const, ids: ['tmine00000001'] } };
		const restore = { ids: ['tmine00000001'], request: { kind: 'restoreRecords' as const, ids: ['tmine00000001'] } };
		const offline = fakeOfflineStore({ unsent: [{ flowId: 'c1', flowName: '區賽', records: [], amends: [del], dropped: [] }] });
		fake.state.holdRoom = true;
		const done = sendUnsent(fake.server, offline.store, 1);
		await flush();
		fake.releaseRoom(true);
		await flush();
		const [u] = await offline.store.unsent();
		if (settled) {
			fake.state.holdRoom = false;
			await sendUnsent(fake.server, offline.store, 1);
			expect(offline.of('c1', 1)).toBeNull();
		}
		await offline.store.saveUnsent({ ...u, amends: settled ? [restore, del] : [del, restore, del] });
		fake.releaseRoom();
		await done;
		expect(offline.of('c1', 1)!.amends).toEqual([restore, del]);
		await sendUnsent(fake.server, offline.store, 1);
		expect(fake.state.flows[0].records?.filter(r => !r.gone)).toEqual([]);
	});
	it('傳完要從這台存著的拿掉傳了的時候，別的分頁剛好又記了一次：後記的那次留在這台', async () => {
		const fake = fakeServer({
			users: [lin],
			signedIn: lin.email,
			flows: [{ id: 'c1', owner: lin.email, flow: libSample(), updatedAt: '2026-11-07T00:00:00Z' }]
		});
		const offline = fakeOfflineStore({ unsent: [{ flowId: 'c1', flowName: '區賽', records: [recorded('tfirst0000001')], amends: [], dropped: [] }] });
		/** 別的分頁記的（同一台）：存進這台。 */
		const otherTab = async () => {
			const [u] = await offline.store.unsent();
			await offline.store.saveUnsent({ ...u, records: [...u.records, recorded('tsecond000002')] });
		};
		// 一次讀改存（別的分頁存的只能在前、在後）：別的分頁在它之前存
		const update = offline.store.updateUnsent.bind(offline.store);
		offline.store.updateUnsent = async (flowId, owner, change) => {
			await otherTab();
			return update(flowId, owner, change);
		};
		await sendUnsent(fake.server, offline.store, 1);
		expect(fake.state.flows[0].records?.map((r) => r.attempt.id)).toEqual(['tfirst0000001']);
		expect(offline.of('c1', 1)!.records.map((r) => r.record.attempt.id)).toEqual(['tsecond000002']);
	});
	it('從未存過的紀錄先收到刪除，另一頁在途的新增稍後抵達仍會存入（ADR 0011）', async () => {
		const record = recorded('tfirst0000001');
		const pending = { flowId: 'c1', owner: 1, flowName: '區賽', records: [record], amends: [], dropped: [] };
		const offline = fakeOfflineStore({ unsent: [pending] });
		const fake = fakeServer({
			users: [lin], signedIn: lin.email,
			flows: [{ id: 'c1', owner: lin.email, flow: libSample(), updatedAt: '2026-11-07T00:00:00Z' }]
		});
		fake.state.holdRoom = true;
		const adding = sendUnsent(fake.server, offline.store, 1);
		await flush();
		fake.releaseRoom(true);
		await flush();

		// 已送出的新增繼續等，讓另一頁送的刪除先抵達伺服器。
		fake.state.holdRoom = false;
		const ids = ['tfirst0000001'];
		await offline.store.saveUnsent({ ...pending, records: [], amends: [{ ids, request: { kind: 'deleteRecords', ids } }] });
		await sendUnsent(fake.server, offline.store, 1);
		expect(offline.of('c1', 1)).toBeNull();
		expect(fake.state.flows[0].records ?? []).toEqual([]);
		fake.releaseRoom();
		await adding;
		expect(fake.state.flows[0].records?.map((r) => r.attempt.id)).toEqual(ids);
		expect(offline.of('c1', 1)).toBeNull();
	});

	it('一批新增只收一筆，且那筆早被另一頁送過：保留未收的原識別碼，補送新記號', async () => {
		const prior = recorded('tfirst0000001');
		const edited = structuredClone(prior);
		edited.record.attempt.marks.p1 = '✗';
		const refused = recorded('tsecond000002');
		refused.record.actionId = 'gone';
		const fake = fakeServer({
			users: [lin], signedIn: lin.email,
			flows: [{ id: 'c1', owner: lin.email, flow: libSample(), updatedAt: '2026-11-07T00:00:00Z', records: [{ ...prior.record, by: lin.email }] }]
		});
		const offline = fakeOfflineStore({
			unsent: [{ flowId: 'c1', owner: 1, flowName: '區賽', records: [edited, refused], amends: [], dropped: [] }]
		});

		await sendUnsent(fake.server, offline.store, 1);
		expect(offline.of('c1', 1)?.records).toEqual([refused]);
		expect(offline.of('c1', 1)?.amends).toEqual([{ ids: ['tfirst0000001'], request: { kind: 'changeRecords', attempts: [edited.record] } }]);
		await sendUnsent(fake.server, offline.store, 1);
		expect(fake.state.recordRequests.map((r) => r.attempt.id)).toEqual(['tfirst0000001', 'tsecond000002', 'tsecond000002']);
		expect(fake.state.flows[0].records?.map((r) => r.attempt.marks.p1)).toEqual(['✗']);
		expect(offline.of('c1', 1)?.amends).toEqual([]);
	});

	it('一批刪伺服器只照做了一部分（記錄者連別人記的一起刪）：刪掉的拿掉，只留沒刪掉的那幾次（下次不再刪別人救回的）', async () => {
		const wangs = recorded('twang00000001').record;
		const mine = recorded('tmine00000001').record;
		const fake = fakeServer({
			users: [lin, wang],
			signedIn: lin.email,
			flows: [
				{
					id: 'c1',
					owner: wang.email,
					flow: libSample(),
					updatedAt: '2026-11-07T00:00:00Z',
					people: { [lin.email]: 'recorder' },
					records: [
						{ ...wangs, by: wang.email },
						{ ...mine, by: lin.email }
					]
				}
			]
		});
		const ids = ['twang00000001', 'tmine00000001'];
		const offline = fakeOfflineStore({
			unsent: [{ flowId: 'c1', flowName: '區賽', records: [], amends: [{ ids, request: { kind: 'deleteRecords', ids } }], dropped: [] }]
		});
		await sendUnsent(fake.server, offline.store, 1);
		expect(fake.state.flows[0].records?.filter((r) => !r.gone).map((r) => r.attempt.id)).toEqual(['twang00000001']);
		expect(offline.of('c1', 1)!.amends).toEqual([{ ids: ['twang00000001'], request: { kind: 'deleteRecords', ids: ['twang00000001'] } }]);
	});
});
