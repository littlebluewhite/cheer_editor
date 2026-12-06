import { same, type StoredAttempt } from '#lib/core';
import type { UnsentRecords } from '#lib/offline-store.js';
import type { RoomMessage } from '#lib/server-api.js';

type Amend = UnsentRecords['amends'][number];
type Contents = Pick<UnsentRecords, 'records' | 'amends'>;
export type RecordBatch = { ids: string[]; request: Amend['request'] | { kind: 'record'; attempts: StoredAttempt[] } };
type Saved = Extract<RoomMessage, { kind: 'recordsSaved' }>;

/** 每條房間連線先送新增，再照原順序送改、刪、救回。伺服器以同樣的順序回答。 */
export function recordBatches({ records, amends }: Contents): RecordBatch[] {
	if (!records.length) return [...amends];
	const attempts = records.map((r) => r.record);
	return [{ ids: attempts.map((r) => r.attempt.id), request: { kind: 'record', attempts } }, ...amends];
}

export function recordReply(batch: RecordBatch, { saved, dropped }: Pick<Saved, 'saved' | 'dropped'>) {
	const ids = new Set(batch.ids);
	return {
		batch,
		saved: saved.filter((r) => ids.has((r.attempt as StoredAttempt['attempt']).id)),
		dropped: dropped.filter((r) => ids.has(r.id))
	};
}
export type RecordReply = ReturnType<typeof recordReply>;

/** 編輯器顯示伺服器結果；背景傳送要讓沒收的新增、沒完成的刪除和救回可以再試。 */
export function settleRecordReplies<T extends Contents>(now: T, replies: RecordReply[], source: 'editor' | 'background') {
	const additions = new Map<string, { sent: StoredAttempt; saved?: StoredAttempt['attempt'] }>();
	const amends: { batch: RecordBatch; rest: Amend[] }[] = [];
	for (const { batch, saved } of replies) {
		const attempts = new Map(saved.map((r) => {
			const attempt = r.attempt as StoredAttempt['attempt'];
			return [attempt.id, attempt] as const;
		}));
		const { request } = batch;
		if (request.kind === 'record') {
			for (const sent of request.attempts) additions.set(sent.attempt.id, { sent, saved: attempts.get(sent.attempt.id) });
		} else {
			const rest: Amend[] = [];
			if (source === 'background' && request.kind !== 'changeRecords') {
				const ids = request.ids.filter((id) => attempts.has(id) === (request.kind === 'deleteRecords'));
				if (ids.length) rest.push({ ids, request: { ...request, ids } });
			}
			amends.push({ batch, rest });
		}
	}
	// 同一次紀錄的操作只能從隊首結清。前面已經是救回，後面的刪即使一模一樣也是新操作。
	const blocked = new Set<string>();
	const remaining = now.amends.flatMap((a) => {
		const i = amends.findIndex(({ batch }) => batch.ids.some(id => a.ids.includes(id)));
		if (i >= 0 && !a.ids.some(id => blocked.has(id)) && same(amends[i].batch, a)) return amends.splice(i, 1)[0].rest;
		for (const id of a.ids) blocked.add(id);
		return [a];
	});
	const corrections: Amend[] = [];
	const records = now.records.filter(({ record }) => {
		const id = record.attempt.id;
		const reply = additions.get(id);
		if (!reply) return true;
		if (!reply.saved) return source === 'background' || !same(reply.sent, record);
		// 同一個 id 重送新增不會換記號。若尚無後續操作，把裝置上較新的記號排成修改。
		if (!same(reply.saved.marks, record.attempt.marks) && !now.amends.some((a) => a.ids.includes(id))) {
			corrections.push({ ids: [id], request: { kind: 'changeRecords', attempts: [record] } });
		}
		return false;
	});
	return { pending: { ...now, records, amends: [...remaining, ...corrections] }, corrections };
}
