import { newestFirst, type Draft, type DraftInfo, type DraftStore } from '#lib/file/draft.js';
import type { TabChannel } from '#lib/tab-channel.js';

export const MAX_DRAFTS = 5;
const OTHER_TAB_WAIT_MS = 300;
type Claim = 'free' | 'busy' | 'failed';
type Discarded = { id: string; name: string; token?: string; version?: Draft; keep?: boolean; keeping?: Promise<boolean> };
const undoLock = (id: string) => 'discard:' + id;
type Access = { allowed: boolean | Promise<boolean>; users: number };

/** 同一分頁的開檔保留和持續編輯共用草稿鎖。每一次開檔各自結束自己的保留。 */
export class DraftTabs {
	#channel: TabChannel | null = null;
	#locks = new Map<string, () => void>();
	#claiming = new Map<string, Promise<Claim>>();
	#access = new Map<string, Access>();
	#cleaning = new Map<string, object>();
	#editing: string | null = null;

	#discarded = $state.raw<Discarded | null>(null);
	#discardStarting = false;
	#countedDraftId: string | null = null;

	constructor(private readonly store: DraftStore, private readonly settled: (id: string, name: string, result: Claim) => void) {}

	connect(channel: TabChannel | null, changed: (id: string, busy: boolean, kept?: { name: string; done: Promise<boolean> }) => void) {
		this.pageClosed();
		this.#channel = channel;
		channel?.listen((message) => {
			if (message.kind === 'editing?') {
				const id = message.id;
				if (this.#editing === id || this.#access.get(id)?.allowed === true || (this.#discarded && undoLock(this.#discarded.id) === id)) {
					channel.post({ kind: 'editing', id });
				}
			} else {
				const kept = message.kind === 'editing' && this.#discarded?.id === message.id ? this.#discarded : null;
				changed(message.id, message.kind === 'editing', kept ? { name: kept.name, done: this.undoDiscard() } : undefined);
			}
		});
	}

	disconnect() {
		this.#channel?.close();
		this.#channel = null;
	}

	get hasLocks(): boolean {
		return !!this.#channel?.locks;
	}

	async heldElsewhere() {
		const held = (await this.#channel?.locks?.held().catch(() => new Set<string>())) ?? new Set<string>();
		for (const id of this.#locks.keys()) held.delete(id);
		return held;
	}

	get discarded(): { id: string; name: string } | null {
		return this.#discarded;
	}

	async discard(id: string, name: string): Promise<'dropped' | 'busy' | 'failed'> {
		if (this.#discardStarting || this.#discarded) return 'failed';
		this.#discardStarting = true;
		try {
			const draft: Discarded = { id, name };
			const version = this.#channel && this.store.discards ? await this.store.load(id).catch(() => null) : undefined;
			if (version === null) return 'failed';
			const result = await this.#checkRemoval(id, async (claim) => {
				if (claim !== 'free') return claim;
				if (version && this.store.discards && this.hasLocks) {
					// 復原不佔編輯鎖，別頁仍可以開啟。分頁關閉後，新首頁能接手這次的待刪記號。
					if (await this.#holdUndo(id) !== 'free') return 'failed';
					draft.token = crypto.randomUUID();
					if (!(await this.store.discards.mark(version, draft.token))) return 'failed';
				} else draft.version = version;
				return 'free';
			}).catch(() => 'failed' as const);
			if (result !== 'free') {
				if (draft.token) this.#release(undoLock(id));
				return result;
			}
			this.#discarded = draft;
			return 'dropped';
		} finally {
			this.#discardStarting = false;
		}
	}

	async undoDiscard(): Promise<boolean> {
		const d = this.#discarded;
		if (!d) return false;
		d.keep = true;
		d.keeping ??= this.#keep(d);
		const kept = await d.keeping;
		d.keeping = undefined;
		return kept;
	}

	async #keep(d: Discarded) {
		if (d.token) {
			try {
				if (!(await this.store.discards!.settle(d.id, d.token, 'keep'))) {
					if (!(await this.store.list()).some((f) => f.id === d.id && !f.discard)) return false;
				}
			} catch {
				return false;
			}
			this.#release(undoLock(d.id));
		}
		if (this.#discarded === d) this.#discarded = null;
		return true;
	}

	async finishDiscard(ask = true) {
		const d = this.#discarded;
		if (!d) return;
		if (d.keep) {
			await this.undoDiscard();
			return;
		}
		this.#discarded = null;
		await this.#finish(d, ask);
	}

	async #finish(d: Discarded, ask: boolean) {
		const lock = undoLock(d.id);
		const lease = this.#locks.get(lock);
		try {
			const result = await this.#checkRemoval(d.id, async (claim) => {
				if (d.token) {
					if (!lease || this.#locks.get(lock) !== lease) return 'failed';
					if (!(await this.store.discards!.settle(d.id, d.token, claim === 'free' ? 'remove' : 'keep'))) return 'failed';
				} else if (claim === 'free') {
					if (d.version) {
						if (!(await this.store.discards!.removeCurrent(d.version))) return 'failed';
					} else await this.store.clear(d.id);
				}
				return claim;
			}, ask);
			if (!d.token || this.#locks.get(lock) === lease) this.settled(d.id, d.name, result);
		} catch {
			this.settled(d.id, d.name, 'failed');
		} finally {
			if (d.token && this.#locks.get(lock) === lease) this.#release(lock);
		}
	}

	#holdUndo(id: string) {
		const lock = undoLock(id);
		return this.#locks.has(lock) || this.#claiming.has(lock) ? 'busy' : this.#take(lock);
	}

	/** 開首頁時，只有取得復原鎖才能接手被中斷的清理。 */
	async recover(info: DraftInfo, name: string) {
		if (!info.discard || !this.store.discards) return;
		const claim = this.hasLocks ? await this.#holdUndo(info.id) : 'failed';
		if (claim === 'busy') return;
		if (claim === 'free') await this.#finish({ id: info.id, name, token: info.discard }, true);
		else this.settled(info.id, name, 'failed'); // 拿不到復原鎖，別頁可能還能復原，保留它的記號。
	}

	/** 第一次存這支草稿時，超過五支就從最舊而且沒改過的開始清。 */
	async trim(saved: string, unchanged: (id: string, bytes: Uint8Array) => boolean, removed: (id: string) => void) {
		if (this.#countedDraftId === saved) return;
		this.#countedDraftId = saved;
		const store = this.store;
		const others = newestFirst((await store.list()).filter((d) => d.id !== saved)).reverse();
		let extra = others.length + 1 - MAX_DRAFTS;
		for (const info of others) {
			if (extra <= 0) break;
			if (info.discard || this.#discarded?.id === info.id || this.#access.has(info.id)) continue;
			const draft = await store.load(info.id);
			if (!draft) {
				// 列出清單後已消失的草稿，不佔保留名額。
				extra--;
				continue;
			}
			if (draft.savedAt?.getTime() !== info.savedAt?.getTime() || !unchanged(info.id, draft.bytes)) continue;
			const undo = !this.hasLocks && this.#channel ? this.otherTabEditing(undoLock(info.id)) : false;
			const claim = await this.#checkRemoval(info.id, async (claim) => {
				if (claim !== 'free' || await undo) return 'busy';
				if (store.discards) {
					if (!(await store.discards.removeCurrent(draft))) return 'failed';
				} else await store.clear(info.id);
				return 'free';
			});
			if (claim === 'free') {
				removed(info.id);
				extra--;
			}
		}
	}

	/** 清理和編輯分別持有使用權。存檔換 id 放掉編輯權時，清理舊 id 仍須拿著鎖。 */
	async #checkRemoval(id: string, act: (claim: Claim) => Promise<Claim>, ask = true, leaving = false): Promise<Claim> {
		if (this.#cleaning.has(id) || (!leaving && this.#access.has(id))) return act('busy');
		const operation = {};
		this.#cleaning.set(id, operation);
		try {
			const claim = ask || this.hasLocks ? await this.#claim(id) : 'free';
			if (this.#cleaning.get(id) !== operation) return 'failed';
			return await act(claim);
		} finally {
			if (this.#cleaning.get(id) === operation) {
				this.#cleaning.delete(id);
				this.#release(id);
			}
		}
	}

	async dropLeaving(id: string, remove: () => Promise<void>) {
		await this.#checkRemoval(id, async (claim) => {
			if (claim === 'free') await remove();
			return claim;
		}, true, true);
	}

	/** 開檔、持續編輯各佔一份。即使兩次同時來問，也只問一次；最後一份用完才放鎖。 */
	#acquire(id: string, fresh = false): Access {
		const existing = this.#access.get(id);
		if (existing) {
			existing.users++;
			return existing;
		}
		const access: Access = { allowed: !this.#cleaning.has(id), users: 1 };
		this.#access.set(id, access);
		if (access.allowed && this.#channel && !(fresh && !this.hasLocks)) {
			// 剛新建的隨機 id 只有本頁知道。檔案或回到快取的草稿也要問只用訊息的舊版分頁。
			const checking = fresh ? this.#take(id) : this.#claim(id);
			access.allowed = checking.then((claim) => {
				if (this.#access.get(id) !== access) return false;
				access.allowed = claim !== 'busy';
				this.#releaseUnused(id, access);
				return access.allowed;
			});
		}
		return access;
	}

	#releaseUnused(id: string, access: Access) {
		if (access.users || typeof access.allowed !== 'boolean' || this.#access.get(id) !== access) return;
		this.#access.delete(id);
		this.#release(id, access.allowed);
	}

	/** 開檔前確認並保留；交給離開提示，取消或換上這支才結束。 */
	async reserve(id: string): Promise<(() => void) | null> {
		const access = this.#acquire(id);
		const release = () => {
			access.users--;
			this.#releaseUnused(id, access);
		};
		if (!(await access.allowed) || this.#access.get(id) !== access) {
			release();
			return null;
		}
		this.#channel?.post({ kind: 'editing', id });
		return release;
	}

	/** 換上新草稿、存檔換 id、上一頁回來。已保留的直接接手，其他識別碼重新確認。 */
	edit(id: string | null, busy: (id: string) => void, fresh = false): boolean | Promise<boolean> {
		if (id === this.#editing) return id !== null && this.canWrite(id);
		const old = this.#editing;
		this.#editing = id;
		if (old) {
			const access = this.#access.get(old)!;
			access.users--;
			this.#releaseUnused(old, access);
		}
		if (!id) return false;
		const access = this.#acquire(id, fresh);
		this.#channel?.post({ kind: 'editing', id });
		if (access.allowed === true) return true;
		return Promise.resolve(access.allowed).then((allowed) => {
			if (this.#editing !== id || this.#access.get(id) !== access) return false;
			if (!allowed) busy(id);
			return allowed;
		});
	}

	canWrite(id: string): boolean | Promise<boolean> {
		return !this.#channel || (this.#editing === id && (this.#access.get(id)?.allowed ?? false));
	}

	pageClosed() {
		const released = [...this.#access.keys()];
		this.#editing = null;
		this.#access.clear();
		this.#cleaning.clear();
		this.#claiming.clear();
		for (const release of this.#locks.values()) release();
		this.#locks.clear();
		for (const id of released) this.#channel?.post({ kind: 'released', id });
	}

	/** 另一個分頁回答它正在編這支流程（草稿 id）嗎（等一下下，沒人回就是沒有）。 */
	otherTabEditing(id: string): Promise<boolean> {
		const channel = this.#channel;
		if (!channel) return Promise.resolve(false);
		return new Promise((resolve) => {
			const stop = channel.listen((message) => message.kind === 'editing' && message.id === id && done(true));
			const timer = setTimeout(() => done(false), OTHER_TAB_WAIT_MS);
			function done(editing: boolean) {
				clearTimeout(timer);
				stop();
				resolve(editing);
			}
			channel.post({ kind: 'editing?', id });
		});
	}

	/**
	 * 能不能打開、丟掉這支流程（草稿 id，#444）：瀏覽器有鎖就拿它，拿到了一直拿著（用完就釋放），別的分頁拿著（正在編，
	 * 睡著了也一樣）就不能。即使拿到了也問只用頻道的舊分頁；瀏覽器拒絕取鎖時可開檔，但不能刪草稿。
	 */
	async #claim(id: string): Promise<Claim> {
		const claim = await this.#take(id);
		if (claim === 'busy' || !(await this.otherTabEditing(id))) return claim;
		this.#release(id);
		return 'busy';
	}

	async #take(id: string): Promise<Claim> {
		const locks = this.#channel?.locks;
		if (!locks || this.#locks.has(id)) return 'free';
		// 同一支正在拿：等那一次
		let claiming = this.#claiming.get(id);
		if (!claiming) {
			claiming = locks.take(id).then((release): Claim => {
				if (!release) return 'busy';
				if (this.#claiming.get(id) !== claiming) {
					release();
					return 'failed';
				}
				this.#locks.set(id, release);
				return 'free';
			}, (): Claim => 'failed').finally(() => {
				if (this.#claiming.get(id) === claiming) this.#claiming.delete(id);
			});
			this.#claiming.set(id, claiming);
		}
		return claiming;
	}

	/**
	 * 放開這支的鎖：現在開著的那支不放（離開那支時才放）。真的放開了就說「不編了」：別的分頁的首頁看到拿著時標了正在編，
	 * 聽到才重看（例：開檔問了要不要丟掉現在的、按取消，codex 審查）。
	 */
	#release(id: string, announced = false) {
		if (this.#access.has(id) || this.#cleaning.has(id)) return;
		const release = this.#locks.get(id);
		if (!release && !announced) return;
		release?.();
		this.#locks.delete(id);
		this.#channel?.post({ kind: 'released', id });
	}
}
