import type { AudioBytes, Flow } from '#lib/core';
import type { OfflineCopy, OfflineStore } from '#lib/offline-store.js';

/** 每次打開一支流程各一份。只有讀到或整份存好的音樂，下次才省略。 */
export class OfflineAudio {
	#saved?: Set<string>;

	async save(store: OfflineStore, copy: OfflineCopy, audio: () => AudioBytes, knownOnDevice = false): Promise<boolean> {
		const required = (copy.flow as Flow).audio;
		const saved = this.#saved;
		const reuse = saved?.size === required.length && required.every((a) => saved.has(a.id));
		const bytes = knownOnDevice || reuse ? undefined : audio();
		const result = await store.saveCopy(copy, bytes);
		if (result === 'saved') {
			if (bytes) this.#saved = new Set(Object.keys(bytes));
			else if (knownOnDevice) this.#saved = new Set(Object.keys(audio()));
		} else {
			this.#saved = undefined;
		}
		return result !== 'failed';
	}
}
