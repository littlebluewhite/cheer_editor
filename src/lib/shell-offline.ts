// App 裡的離線存放（#383）：雲端流程還沒傳的紀錄、離線副本（含音樂）、這台登入的是誰不存在網頁的 IndexedDB（系統可能清掉），
// 問殼，殼存在 App 自己的 Application Support/Offline（不進 iCloud 備份）。說的話寫在 bridge-scenarios/current/offline.json
// （殼那邊是 ios/ShellCore 的 OfflinePart）。存的樣子跟網頁版一樣帶版號（storedCopy、storedUnsent），殼原樣存、原樣回。
// 音樂一個檔一句（位元組用 base64），列離線副本時不帶音樂。讀不到當作沒有、存不了吞掉，跟網頁版的 IndexedDB 一樣。
// 網頁版照舊用 #lib/offline-store.js 的 IndexedDB。

import type { Shell } from '#lib/host.js';
import { claimedUnsent, isEmptyUnsent, readCopy, readUnsent, storedCopy, storedUnsent, unsentKey, type OfflineStore, type SignedInHere, type UnsentRecords } from '#lib/offline-store.js';

/** 「問殼」can() 的名字：殼會存離線存放。 */
export const OFFLINE_FEATURE = 'offline';

export function shellOfflineStore(shell: Shell): OfflineStore {
	const ask = (name: string, body?: unknown) => shell.send(name, body);
	/** 讀：殼回錯當作沒有。 */
	const read = async <T>(name: string, body: unknown, none: T): Promise<T> => {
		try {
			return ((await ask(name, body)) as T) ?? none;
		} catch {
			return none;
		}
	};
	/** 寫：存不了就算了（跟網頁版一樣）。 */
	const write = async (...said: [string, unknown?][]) => {
		try {
			for (const [name, body] of said) await ask(name, body);
		} catch {
			// 存不了：只留在這次打開
		}
	};
	/** 上一個讀了改、存回去的（updateUnsent 排在它後面）。 */
	let updating: Promise<unknown> = Promise.resolve();
	function serial<T>(change: () => Promise<T>, failed: T) {
		const task = updating.then(change).catch(() => failed);
		updating = task;
		return task;
	}
	const listUnsent = async () => ((await ask('unsentList')) as unknown[]).map(readUnsent);
	const save = (u: UnsentRecords) => {
		const flowId = unsentKey(u.flowId, u.owner);
		return isEmptyUnsent(u) ? ask('unsentDrop', { flowId }) : ask('unsentSave', { flowId, value: storedUnsent(u) });
	};
	return {
		async unsent() {
			return (await read<unknown[]>('unsentList', undefined, [])).flatMap((v) => readUnsent(v) ?? []);
		},
		// 殼照給的 flowId 當檔名：給的是 unsentKey（流程 id 接記的人的 id，#442）
		async saveUnsent(u) {
			await serial(() => save(u), undefined);
		},
		// App 只有一個網頁在寫（沒有別的分頁），但問殼要等：一個一個來（排在上一個存完之後讀），不然後一個讀到的是舊的（#448）
		updateUnsent(flowId, owner, change, recorder) {
			return serial(async () => {
				const now = (await listUnsent()).find((u) => u?.flowId === flowId && u.owner === owner);
				if (recorder !== undefined) {
					const current = ((await ask('signedInLoad')) as SignedInHere | null)?.me.id;
					if (current !== undefined && current !== recorder) return false;
				}
				const u = change(now ?? null);
				if (u) await save(u);
				return true;
			}, false);
		},
		claimUnsent(flowId, owner) {
			return serial(async () => {
				const list = await listUnsent();
				const old = list.find(u => u?.flowId === flowId && u.owner === undefined);
				const mine = list.find(u => u?.flowId === flowId && u.owner === owner);
				const claimed = claimedUnsent(old ?? null, mine ?? null, owner);
				if (old && claimed) {
					await save(claimed);
					await ask('unsentDrop', { flowId });
				}
				return claimed;
			}, null);
		},
		clearUnsent: () => serial(() => write(['unsentClear']), undefined),
		needsHomeScreen: () => false,
		homeScreenKnown() {},
		async copies() {
			return (await read<unknown[]>('copyList', undefined, [])).flatMap((v) => readCopy(v) ?? []);
		},
		async copyAudio(flowId) {
			const audio: Record<string, Uint8Array> = {};
			for (const audioId of await read<string[]>('copyAudioList', { flowId }, [])) {
				const bytes = await read<string | null>('copyAudioLoad', { flowId, audioId }, null);
				if (bytes) audio[audioId] = Uint8Array.fromBase64(bytes);
			}
			return audio;
		},
		async saveCopy(copy, audio) {
			const flowId = copy.flowId;
			try {
				await ask('copySave', { flowId, value: storedCopy(copy) });
			} catch {
				return 'failed';
			}
			if (!audio) return 'saved';
			try {
				await ask('copyAudioKeep', { flowId, ids: Object.keys(audio) });
			} catch {
				return 'incomplete';
			}
			let complete = true;
			for (const [audioId, bytes] of Object.entries(audio)) {
				try {
					await ask('copyAudioSave', { flowId, audioId, bytes: bytes.toBase64() });
				} catch {
					complete = false;
				}
			}
			return complete ? 'saved' : 'incomplete';
		},
		dropCopy: (flowId) => write(['copyDrop', { flowId }]),
		clearCopies: () => write(['copiesClear']),
		async signedInHere() {
			const here = await read<SignedInHere | null>('signedInLoad', undefined, null);
			return here?.me ? here : null;
		},
		saveSignedInHere: (here) => write(['signedInSave', { value: structuredClone(here) }])
	};
}
