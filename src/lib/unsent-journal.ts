import type { DroppedRecord } from '#lib/practice-rights.js';
import { whyText } from '#lib/reason-text.js';
import { actionWhy, attemptText, memberName, perPerson, squadNumber, squadWhy, putRecords, takeRecords, type Flow, type StoredAttempt } from '#lib/core';
import { mergeUnsent, myUnsent, type OfflineCopy, type OfflineStore, type UnsentRecords } from '#lib/offline-store.js';
import { settleRecordReplies, type RecordReply } from '#lib/record-replies.js';

type Contents = Omit<UnsentRecords, 'flowId' | 'owner'>;

interface Loss {
	rows: DroppedRecord[];
	confirm(current: () => boolean): Promise<Loss | null | 'retry'>;
}

/** 一個分頁打開一支流程時，按記錄的人核對裝置上的待傳操作。 */
export class UnsentJournal {
	#wrote: Map<string, string>;
	#writing = Promise.resolve();

	private constructor(
		readonly store: OfflineStore,
		readonly flowId: string,
		readonly owner: number | undefined,
		readonly pending?: UnsentRecords,
		persisted: UnsentRecords | null = pending ?? null
	) {
		this.#wrote = persisted ? unsentById(persisted) : new Map();
	}

	static async open(store: OfflineStore, flowId: string, owner?: number) {
		const pending = await readForOpen(store, flowId, owner);
		return new UnsentJournal(store, flowId, owner, pending);
	}

	static copyLoss(store: OfflineStore, flowId: string, owner: number, copy?: OfflineCopy, pending?: UnsentRecords) {
		// 首頁清單讀完後別頁仍可能記一次，即使清單為空也要核對裝置。
		const journal = new UnsentJournal(store, flowId, owner, pending);
		return journal.loss(copy?.flow as Flow | undefined, (copy?.records ?? []) as StoredAttempt[],
			pending ?? { flowName: copy?.name ?? '', records: [], amends: [], dropped: [] });
	}

	/** 刪除只隱藏那一次，救回時仍有最後的記號。只有救回 id 時才找原紀錄。 */
	loss(flow: Flow | undefined, originals: StoredAttempt[], contents: Contents, recorder = this.owner): Loss {
		const pending = this.#keyed(contents);
		const shown = unsentById(pending);
		const rows = new Map(pending.records.map(({ row }) => [row.id, row]));
		const deleted = new Set<string>();
		for (const { request } of pending.amends) {
			if (request.kind === 'changeRecords') {
				for (const a of request.attempts as StoredAttempt[]) rows.set(a.attempt.id, droppedRow(flow, a, rows.get(a.attempt.id)));
			} else if (request.kind === 'deleteRecords') {
				for (const id of request.ids) deleted.add(id);
			} else {
				for (const id of request.ids) {
					deleted.delete(id);
					if (rows.has(id)) continue;
					const original = originals.find((a) => a.attempt.id === id);
					rows.set(id, original ? droppedRow(flow, original) : { id, date: '—', action: '—', who: '—', marks: '—', runThrough: false });
				}
			}
		}
		return {
			rows: [...rows.values()].filter(({ id }) => !deleted.has(id)),
			confirm: async (current) => {
				await this.#writing;
				let left: UnsentRecords = { ...pending, records: [], amends: [], dropped: [] };
				const ok = await this.store.updateUnsent(this.flowId, this.owner, (now) => {
					if (!current() || !now) return null;
					const gone = new Set<string>();
					for (const [id, value] of unsentById(now)) {
						// 提示裡的新記號可能還沒存成功；裝置上仍是本頁上次存好的舊值才一起清。
						if (value === shown.get(id) || value === this.#wrote.get(id)) gone.add(id);
					}
					left = mergeUnsent({ ...left, flowName: now.flowName, dropped: now.dropped }, now, gone);
					return left;
				}, recorder);
				if (!ok || !current()) return 'retry';
				if (!left.records.length && !left.amends.length) return null;
				this.#wrote = unsentById(left);
				return this.loss(flow, originals, left, recorder);
			}
		};
	}

	#keyed({ flowName, records, amends, dropped }: Contents): UnsentRecords {
		return { flowId: this.flowId, ...(this.owner !== undefined && { owner: this.owner }), flowName, records, amends, dropped };
	}

	save(contents: Contents, ack?: { before: Contents; reply: RecordReply; rows: UnsentRecords['dropped'] }) {
		const kept = this.#keyed(contents);
		const next = unsentById(kept);
		this.#writing = this.#writing.then(async () => {
			const ok = await this.store.updateUnsent(this.flowId, this.owner, (now) => {
				if (!ack) return this.#mergePending(kept, next, now);
				// 先用回覆前的本頁內容核對別頁的新修改，再從裝置當下的操作中結清對應的那批。
				const before = this.#keyed(ack.before);
				const current = this.#mergePending(before, unsentById(before), now);
				const { pending } = settleRecordReplies(current, [ack.reply], 'editor');
				return { ...pending, dropped: [...pending.dropped, ...ack.rows.filter((r) => !pending.dropped.some((d) => d.id === r.id))] };
			});
			if (ok) this.#wrote = next;
		});
		return this.#writing;
	}

	/** 本頁寫過但沒再改的照這台現在的，本頁改過但還沒寫進去的照本頁。 */
	#mergePending(kept: UnsentRecords, next: Map<string, string>, now: UnsentRecords | null) {
		const there = now ? unsentById(now) : new Map<string, string>();
		// 前一筆回覆沒能寫入時，下一次存檔也只能移除本頁最後確實寫入的樣子。
		const gone = new Set([...this.#wrote.keys()].filter((id) => !next.has(id) && there.get(id) === this.#wrote.get(id)));
		const changedElsewhere = new Set<string>();
		for (const [id, was] of next) {
			if (this.#wrote.get(id) === was && there.get(id) !== was) changedElsewhere.add(id);
		}
		const mine = mergeUnsent({ ...kept, records: [], amends: [], dropped: [] }, kept, changedElsewhere);
		return now ? mergeUnsent(mine, now, gone) : mine;
	}

	/** undefined 是讀不到，null 是確實讀到空值。等先前的寫入，才知道哪些操作要照裝置上的。 */
	async #read(): Promise<UnsentRecords | null | undefined> {
		for (;;) {
			const writing = this.#writing;
			await writing;
			let persisted: UnsentRecords | null = null;
			const ok = await this.store.updateUnsent(this.flowId, this.owner, (now) => {
				persisted = now;
				return null;
			});
			// 若讀取期間本頁又寫了，原快照已不能和新的寫入基準比較。
			if (writing === this.#writing) return ok ? persisted : undefined;
		}
	}

	/** 換成最新的同一支流程。沿用打開時的存放位置，等讀完才取本頁最新的操作。 */
	async refresh(current: () => Contents, inApp: boolean) {
		const opened = await readForOpen(this.store, this.flowId, this.owner);
		const persisted = inApp ? opened ?? null : await this.#read();
		if (persisted === undefined) return null;
		const kept = this.#keyed(current());
		const pending = inApp
			? (persisted ? mergeUnsent(kept, persisted) : kept)
			: this.#mergePending(kept, unsentById(kept), persisted);
		return new UnsentJournal(this.store, this.flowId, this.owner, pending, persisted);
	}

	/** 連回只核對本頁原有的次數。current 回 null 表示讀的期間連線已換掉。 */
	async reconnect(current: () => Contents | null): Promise<UnsentRecords | 'retry' | null> {
		const persisted = await this.#read();
		const contents = current();
		if (!contents) return null;
		const kept = this.#keyed(contents);
		const ids = unsentById(kept);
		if (persisted === undefined) {
			const needsRead = [...ids].some(([id, value]) => this.#wrote.get(id) === value);
			return needsRead ? 'retry' : null;
		}
		const otherIds = new Set(persisted ? [...unsentById(persisted).keys()].filter((id) => !ids.has(id)) : []);
		const mine = persisted ? mergeUnsent({ ...kept, records: [], amends: [], dropped: [] }, persisted, otherIds) : null;
		const pending = this.#mergePending(kept, ids, mine);
		const next = unsentById(pending);
		for (const id of ids.keys()) if (!next.has(id)) this.#wrote.delete(id);
		return pending;
	}
}

/** 已知登入者按 ADR 0026 認領舊資料；身分未知的工作階段留在原存放位置。 */
async function readForOpen(store: OfflineStore, flowId: string, owner: number | undefined) {
	const all = owner === undefined ? await store.unsent().catch(() => []) : await myUnsent(store, owner);
	return all.find((u) => u.flowId === flowId && u.owner === owner);
}

/** 一份還沒傳的裡每一次（記的、改刪救回的、沒存進去的）：id → 那一次的樣子（比有沒有變用）。 */
function unsentById(u: UnsentRecords): Map<string, string> {
	const byId = new Map<string, unknown[]>();
	const add = (id: string, x: unknown) => byId.set(id, [...(byId.get(id) ?? []), x]);
	for (const r of u.records) add(r.record.attempt.id, r);
	// 同批裡別次的修改或移除，不會改變這一次。
	for (const { ids, request } of u.amends) {
		if (request.kind === 'changeRecords') {
			for (const a of request.attempts as StoredAttempt[]) add(a.attempt.id, [request.kind, a]);
		} else for (const id of ids) add(id, request.kind);
	}
	for (const d of u.dropped) add(d.id, d);
	return new Map([...byId].map(([id, xs]) => [id, JSON.stringify(xs)]));
}

/**
 * 打開雲端流程時，把這台還沒傳的（#260）放回伺服器給的流程：新記的加上（伺服器已經有的不重複），
 * 改了的換成改好的，刪了的拿掉，刪了又救回的放回刪之前的那一次（照做的先後）。
 */
export function withUnsent(flow: Flow, saved: UnsentRecords): Flow {
	const byId = new Map(takeRecords(flow).records.map((r) => [r.attempt.id, r]));
	for (const { record } of saved.records) if (!byId.has(record.attempt.id)) byId.set(record.attempt.id, record);
	// 刪之前的樣子：救回的照這個放回去
	const deleted = new Map<string, StoredAttempt>();
	for (const { request } of saved.amends) {
		if (request.kind === 'changeRecords') {
			for (const a of request.attempts as StoredAttempt[]) if (byId.has(a.attempt.id)) byId.set(a.attempt.id, a);
		} else if (request.kind === 'deleteRecords') {
			for (const id of request.ids) {
				const was = byId.get(id);
				if (was) deleted.set(id, was);
				byId.delete(id);
			}
		} else {
			for (const id of request.ids) {
				const was = deleted.get(id);
				if (was && !byId.has(id)) byId.set(id, was);
			}
		}
	}
	return putRecords(flow, [...byId.values()]);
}

/** 沒存進去時表上那一列：記的當下的日期、動作、組（或隊員）、記號（之後動作、組可能被刪掉，名字先記下來）。 */
export function droppedRow(flow: Flow | undefined, { actionId, attempt }: StoredAttempt, saved?: DroppedRecord): DroppedRecord {
	const action = flow?.actions.find((a) => a.id === actionId);
	// 已消失的動作或組不能再推算名稱、組號，沿用當時存下的字。
	const who = flow && action && (perPerson(action.category)
		? memberName(flow, attempt.who)
		: squadNumber(action, attempt.who) && squadWhy(flow, action, attempt.who));
	const why = action && who ? { action: actionWhy(action), who } : undefined;
	return {
		id: attempt.id,
		date: attempt.date || saved?.date || '—',
		action: action ? whyText(actionWhy(action)) : saved?.action || '—',
		who: who ? whyText(who) : saved?.who || '—',
		marks: (action && attemptText(action, attempt)) || Object.values(attempt.marks).join('') || '—',
		runThrough: attempt.practice === 'runThrough',
		why
	};
}
