import { expect, it } from 'vitest';
import { fakeOfflineStore } from '#lib/test-fakes.js';
import { recordReply } from '#lib/record-replies.js';
import { UnsentJournal } from '#lib/unsent-journal.js';

function attempt(id: string, mark: '✓' | '✗') {
	return {
		record: { actionId: 'x1', attempt: { id, date: '2026-11-07', who: 'g1', practice: 'drill' as const, whole: true, marks: { p1: mark } } },
		row: { id, date: '2026-11-07', action: 'Lib', who: '第 1 組', marks: mark, runThrough: false }
	};
}

const contents = (...records: ReturnType<typeof attempt>[]) => ({ flowName: '測試', records, amends: [], dropped: [] });

it('同一人兩個分頁交錯存入，重開時讀到各自記的那一次', async () => {
	const { store } = fakeOfflineStore();
	const open = () => UnsentJournal.open(store, 'c1', 1);
	const a = await open();
	const b = await open();
	const gate = Promise.withResolvers<void>();
	const started = Promise.withResolvers<void>();
	const update = store.updateUnsent;
	store.updateUnsent = async (...args) => {
		store.updateUnsent = update;
		started.resolve();
		await gate.promise;
		return update(...args);
	};
	const first = a.save(contents(attempt('t1', '✓')));
	await started.promise;
	await b.save(contents(attempt('t2', '✗')));
	gate.resolve();
	await first;
	expect((await open()).pending?.records).toEqual([attempt('t1', '✓'), attempt('t2', '✗')]);
	expect((await UnsentJournal.open(store, 'c2', 1)).pending).toBeUndefined();
	expect((await UnsentJournal.open(store, 'c1', 2)).pending).toBeUndefined();
});

it('寫入失敗後再記一次，保留本頁改過的記號，也保留另一頁改過和移除的結果', async () => {
	const { store } = fakeOfflineStore();
	const open = () => UnsentJournal.open(store, 'c1', 1);
	const a = await open();
	const first = attempt('t1', '✓');
	const removed = attempt('t2', '✓');
	const third = attempt('t3', '✓');
	await a.save(contents(first, removed, third));
	const b = await open();
	await a.save(contents(attempt('t1', '✗'), third));
	const update = store.updateUnsent;
	store.updateUnsent = async () => false;
	const changed = attempt('t3', '✗');
	await b.save(contents(first, removed, changed));
	store.updateUnsent = update;
	await b.save(contents(first, removed, changed, attempt('t4', '✓')));
	expect((await open()).pending?.records.map(({ record }) => [record.attempt.id, record.attempt.marks.p1]).sort()).toEqual([
		['t1', '✗'], ['t3', '✗'], ['t4', '✓']
	]);
});

it('已知記錄者認領舊資料；先前身分未知的分頁仍接著寫在原位置', async () => {
	const { store } = fakeOfflineStore();
	const legacy = await UnsentJournal.open(store, 'c1');
	await legacy.save(contents(attempt('t1', '✓')));
	const known = await UnsentJournal.open(store, 'c1', 1);
	expect(known.pending?.records).toEqual([attempt('t1', '✓')]);
	await legacy.save(contents(attempt('t1', '✓'), attempt('t2', '✗')));
	expect((await UnsentJournal.open(store, 'c1')).pending?.records).toEqual([attempt('t2', '✗')]);
});

it('別頁先結清刪除後才救回、再刪，編輯分頁遲到的回覆保留兩個新操作', async () => {
	const { store, of } = fakeOfflineStore();
	const ids = ['t1'];
	const del = { ids, request: { kind: 'deleteRecords' as const, ids } };
	const restore = { ids, request: { kind: 'restoreRecords' as const, ids } };
	const before = { ...contents(), amends: [del] };
	await store.saveUnsent({ ...before, flowId: 'c1', owner: 1 });
	const page = await UnsentJournal.open(store, 'c1', 1);
	await store.saveUnsent({ ...before, flowId: 'c1', owner: 1, amends: [restore, del] });
	await page.save(contents(), { before, reply: recordReply(del, { saved: [], dropped: [] }), rows: [] });
	expect(of('c1', 1)?.amends).toEqual([restore, del]);
});
