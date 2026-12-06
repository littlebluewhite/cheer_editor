import { sameFlow, type Flow } from '#lib/core';
import { musicKey, type Draft, type DraftMusic, type DraftStore } from './draft.js';

interface DraftWrite {
	id: string;
	/** 整包存原流程檔時是 null。 */
	flow: Flow | null;
	key: string;
	/** 後續只寫流程的草稿共用這次音樂的結果，含必要的補寫。 */
	musicDone: Promise<boolean | 'repaired'>;
	/** 音樂寫入失敗，下次寫入須連音樂一起補。 */
	needsRepair?: boolean;
	done: Promise<boolean>;
}

/** 已可寫入的本機草稿。呼叫當下就送到儲存，關頁與 App 進背景時也一樣。 */
export class DraftWriter {
	#latest: DraftWrite | null = null;

	constructor(
		private readonly store: DraftStore,
		private readonly retryLatest: (id: string) => Promise<boolean>,
		private readonly afterSaved: (id: string) => Promise<void>
	) {}

	remember(draft: Draft, flow: Flow | null) {
		const done = Promise.resolve(true);
		this.#latest = { id: draft.id, flow, key: musicKey(draft.music), musicDone: done, done };
	}

	forget(id: string) {
		if (this.#latest?.id === id) this.#latest = null;
	}

	hasMusic(id: string, music: DraftMusic): boolean {
		return this.#latest?.id === id && !this.#latest.needsRepair && this.#latest.key === musicKey(music);
	}

	async write(id: string, bytes: Uint8Array, music: DraftMusic, flow: Flow | null): Promise<boolean> {
		const key = musicKey(music);
		const previous = this.#latest;
		const repairing = previous?.id === id && previous.needsRepair;
		const sameMusic = previous?.id === id && !repairing && previous.key === key;
		if (sameMusic && (flow && previous.flow ? sameFlow(flow, previous.flow) : flow === previous.flow)) return previous.done;

		const written = this.store.save(id, bytes, sameMusic ? undefined : music).then(() => true, () => false);
		const current: DraftWrite = { id, flow, key, musicDone: written, done: written };
		this.#latest = current;
		if (sameMusic) {
			current.musicDone = previous.musicDone;
			current.done = Promise.all([written, previous.musicDone]).then(([flowOk, music]) => music === 'repaired' || (flowOk && music));
		} else {
			current.musicDone = written.then(async (ok) => {
				const latest = this.#latest;
				if (ok || repairing || latest === current || latest?.musicDone !== current.musicDone) return ok;
				// 已有後續編排靠這次存音樂：用當前編排與音樂補寫一次，所有等待者都拿同一個結果。
				latest.needsRepair = true;
				return await this.retryLatest(id) ? 'repaired' as const : false;
			}).catch(() => false);
			current.done = current.musicDone.then((result) => result !== false);
		}
		const ok = await current.done;
		if (ok) await this.afterSaved(id);
		else if (this.#latest === current) this.forget(id);
		return ok;
	}
}
