// 每次打開各一份。首次用伺服器回覆；之後等裝置讀完，才從同一刻的畫面、房間取出已確認的內容。
import { putRecords, type AudioBytes, type Flow } from '#lib/core';
import type { Editor } from '#lib/editor.svelte.js';
import type { FlowSource } from '#lib/flow-source.js';
import { OfflineAudio } from '#lib/offline-audio.js';
import { copiesToDrop, type OfflineCopy, type OfflineStore } from '#lib/offline-store.js';
import type { CloudFlow } from '#lib/server-api.js';

interface Opening {
	found: CloudFlow;
	audio: AudioBytes;
	loaded?: AudioBytes;
	refresh: boolean;
}

// 同一頁裡編輯器和帳號頁各自建立 adapter，但用的是同一份裝置儲存。
const pending = new Map<string, Promise<unknown>>();
let clearing = Promise.resolve();

function inOrder<T>(id: string, write: () => Promise<T>) {
	const previous = pending.get(id) ?? clearing;
	const next = previous.then(write).finally(() => {
		if (pending.get(id) === next) pending.delete(id);
	});
	pending.set(id, next);
	return next;
}

export function dropCopy(store: OfflineStore, id: string) {
	return inOrder(id, () => store.dropCopy(id));
}

export function clearCopies(store: OfflineStore) {
	clearing = Promise.all([clearing, ...pending.values()]).then(() => store.clearCopies());
	pending.clear();
	return clearing;
}

export class OfflineCopies {
	#audio = new OfflineAudio();

	constructor(private readonly editor: Editor) {}

	async save(open?: Opening) {
		const { file } = this.editor;
		const source = file.source;
		if (!('steps' in source) || (!open && source.kind === 'offline')) return;
		const saved = await inOrder(source.id, async () => {
			if (file.source === source) return this.#save(source, open);
		});
		if (!saved || !open) return;

		// 排到淘汰這支時，可能又開過或多記了一次，重新核對。
		const store = this.editor.adapters.offline;
		const expired = async () => {
			const copies = await store.copies();
			const unsent = await store.unsent().catch(() => null);
			return unsent ? copiesToDrop(copies, unsent) : [];
		};
		for (const id of await expired()) {
			await inOrder(id, async () => {
				if ((await expired()).includes(id)) await store.dropCopy(id);
			});
		}
	}

	async #save(source: Extract<FlowSource, { kind: 'cloud' | 'offline' }>, open?: Opening) {
		const { file, session, adapters, music, home } = this.editor;
		const { id, steps } = source;
		const store = adapters.offline;
		const connected = steps.connectionGuard();
		const copies = await store.copies();
		const old = copies.find((c) => c.flowId === id);
		if (file.source !== source || steps.switched || home.account === null) return;
		if (home.account && home.account.id !== steps.recorderId) return;
		const openedAt = open && !open.refresh
			? Math.max(Date.now(), ...copies.filter((c) => c.flowId !== id).map((c) => c.openedAt + 1))
			: old?.openedAt;
		if (openedAt === undefined) return;

		let copy: OfflineCopy;
		let audio: () => AudioBytes;
		let knownOnDevice = false;
		if (source.kind === 'offline') {
			// 只更新最近打開的時間，別頁若已換成新版也不蓋回去。
			if (!old || !open) return;
			copy = { ...old, openedAt };
			audio = () => open.audio;
			knownOnDevice = true;
		} else if (open && !open.refresh) {
			const { flow, role, step, records } = open.found;
			copy = { flowId: id, name: (flow as Flow).name, role, step, flow, records, openedAt, savedAt: Date.now() };
			audio = () => open.audio;
		} else {
			if (!old || !connected() || !steps.caughtUp || steps.unsent || !session.flow) return;
			const flow = putRecords(session.flow, []);
			copy = {
				...old,
				openedAt,
				name: flow.name,
				savedAt: Date.now(),
				role: steps.role,
				step: steps.seen,
				flow,
				records: steps.confirmedRecords
			};
			audio = () => music.bytes(flow);
			const loaded = open?.loaded;
			knownOnDevice = !!loaded && flow.audio.length === Object.keys(loaded).length && flow.audio.every((a) => a.id in loaded);
		}
		return this.#audio.save(store, copy, audio, knownOnDevice);
	}
}
