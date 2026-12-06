import type { TabChannel } from '#lib/tab-channel.js';

const OTHER_TAB_WAIT_MS = 300;
type Claim = 'free' | 'busy' | 'failed';
type Access = { allowed: boolean | Promise<boolean>; users: number };

/** 同一分頁的開檔保留和持續編輯共用草稿鎖。每一次開檔各自結束自己的保留。 */
export class DraftTabs {
	#channel: TabChannel | null = null;
	#locks = new Map<string, () => void>();
	#claiming = new Map<string, Promise<Claim>>();
	#access = new Map<string, Access>();
	#editing: string | null = null;

	connect(channel: TabChannel | null, changed: (id: string, busy: boolean) => void) {
		this.pageClosed();
		this.#channel = channel;
		channel?.listen((message) => {
			if (message.kind === 'editing?') {
				if (this.#editing === message.id || this.#access.get(message.id)?.allowed === true) channel.post({ kind: 'editing', id: message.id });
			} else changed(message.id, message.kind === 'editing');
		});
	}

	disconnect() {
		this.#channel?.close();
		this.#channel = null;
	}

	get hasLocks(): boolean {
		return !!this.#channel?.locks;
	}

	lease(id: string) {
		return this.#locks.get(id);
	}

	async heldElsewhere() {
		const held = (await this.#channel?.locks?.held().catch(() => new Set<string>())) ?? new Set<string>();
		for (const id of this.#locks.keys()) held.delete(id);
		return held;
	}

	/** 開檔、持續編輯各佔一份。即使兩次同時來問，也只問一次；最後一份用完才放鎖。 */
	#acquire(id: string, fresh = false): Access {
		const existing = this.#access.get(id);
		if (existing) {
			existing.users++;
			return existing;
		}
		const access: Access = { allowed: true, users: 1 };
		this.#access.set(id, access);
		if (this.#channel && !(fresh && !this.hasLocks)) {
			// 剛新建的隨機 id 只有本頁知道。檔案或回到快取的草稿也要問只用訊息的舊版分頁。
			const checking = fresh ? this.take(id) : this.claim(id);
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
		this.release(id, access.allowed);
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
	async claim(id: string): Promise<Claim> {
		const claim = await this.take(id);
		if (claim === 'busy' || !(await this.otherTabEditing(id))) return claim;
		this.release(id);
		return 'busy';
	}

	async take(id: string): Promise<Claim> {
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
	release(id: string, announced = false) {
		if (this.#access.has(id)) return;
		const release = this.#locks.get(id);
		if (!release && !announced) return;
		release?.();
		this.#locks.delete(id);
		this.#channel?.post({ kind: 'released', id });
	}
}
