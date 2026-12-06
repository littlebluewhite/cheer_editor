// 草稿薄層：把正在編的流程存在瀏覽器的 IndexedDB 裡，當機或忘了存，下次打開可以救回。
// 存的是流程檔的 zip 位元組和存的時間，救回時跟開檔走同一條路（withMusic 放回音樂）。每支流程一份，key 是流程的草稿 id
// （由流程檔決定，見 #lib/flow-file.svelte.js）；只留幾份由呼叫端管。舊版編輯器只有一份，key 是「current」，照樣列得出來、讀得到。
// 這一層不寫自動測試（jsdom 沒有 IndexedDB），改用手動檢查；頁面測試換成假的 DraftStore。
// 私密視窗、空間不夠、封鎖網站資料時可能讀寫失敗：呼叫端吞掉錯誤，當作沒有草稿。

import { unzipSync, zipSync, type Zippable } from 'fflate';

export interface DraftInfo {
	/** 流程的草稿 id。 */
	id: string;
	/** 什麼時候存的；舊版編輯器存的草稿沒有記，是 null。 */
	savedAt: Date | null;
	/** 網頁版這份草稿待刪的操作代號；任何版本的編輯器重新存草稿時都會換掉整筆。 */
	discard?: string;
}

/** 另外存的音樂檔：流程檔 zip 裡的路徑（例：audio/a1.mp3）→ 位元組。 */
export type DraftMusic = Record<string, Uint8Array>;

export interface Draft extends DraftInfo {
	/** 流程檔的 zip 位元組；音樂另外存的，這裡是不含音樂的流程檔（withMusic 放回去）。 */
	bytes: Uint8Array;
	/** 另外存的音樂檔；整包存的（舊格式、跟檔案一樣的）是空的。 */
	music: DraftMusic;
}

/** 草稿照存的時間排，最近的在前；沒記時間的舊草稿最舊。 */
export function newestFirst(drafts: DraftInfo[]): DraftInfo[] {
	return [...drafts].sort((a, b) => (b.savedAt?.getTime() ?? -Infinity) - (a.savedAt?.getTime() ?? -Infinity));
}

export interface DraftStore {
	/** 這台電腦上所有的草稿（不照順序）。 */
	list(): Promise<DraftInfo[]>;
	/** 沒有這份草稿回 null。 */
	load(id: string): Promise<Draft | null>;
	/**
	 * 存這支流程的草稿，蓋掉它舊的那份；存的時間用現在。
	 * music：另外存的音樂換成這些（{} 是不另外存：bytes 是整包）；不給是音樂沒變，只寫 bytes（不含音樂的流程檔）。
	 * 音樂（幾 MB）沒變就不再寫，關分頁時要寫的才夠小、寫得完（B02）。
	 * 要在呼叫當下就開始寫（不先等別的非同步步驟）：關分頁時呼叫完頁面就卸載了。
	 */
	save(id: string, bytes: Uint8Array, music?: DraftMusic): Promise<void>;
	/** 清掉這支流程的草稿。 */
	clear(id: string): Promise<void>;
	/** 網頁版的待刪標記。結束時只動同一次標記的草稿；音樂與草稿一起刪。 */
	discards?: {
		mark(draft: Draft, token: string): Promise<boolean>;
		/** 清理早先挑中的舊草稿時，用同一交易確認編排、音樂、時間和待刪記號。 */
		removeCurrent(draft: Draft): Promise<boolean>;
		settle(id: string, token: string, action: 'keep' | 'remove'): Promise<boolean>;
	};
}

/** 草稿的流程檔放回另外存的音樂：沒有另外存的就是原本的位元組（跟檔案一樣的草稿，算出來的草稿 id 不變）。 */
export function withMusic(bytes: Uint8Array, music: DraftMusic): Uint8Array {
	const paths = Object.keys(music);
	if (!paths.length) return bytes;
	const files: Zippable = unzipSync(bytes);
	// 跟存檔一樣：mp3、m4a 本來就壓縮過，不再壓
	for (const path of paths) files[path] = [music[path], { level: 0 }];
	return zipSync(files);
}

/** 清除草稿前核對所讀的版本；舊版分頁即使沒拿鎖也可能已經寫入。 */
export function sameDraftVersion(a: Draft, b: Draft): boolean {
	const equalBytes = (x: Uint8Array, y: Uint8Array) => x.length === y.length && x.every((byte, i) => byte === y[i]);
	return a.savedAt?.getTime() === b.savedAt?.getTime() && equalBytes(a.bytes, b.bytes)
		&& Object.keys(a.music).length === Object.keys(b.music).length
		&& Object.entries(a.music).every(([path, bytes]) => b.music[path] && equalBytes(bytes, b.music[path]));
}

/** 這些音樂（路徑和內容）的代號：一樣的音樂代號一樣，拿來看音樂有沒有變、要不要再寫一次。 */
export function musicKey(music: DraftMusic): string {
	return Object.keys(music)
		.sort()
		.map((path) => `${path}:${bytesHash(music[path])}`)
		.join('\n');
}

/** 算過的音樂內容（同一份記憶體只算一次：關分頁時要很快）。 */
const hashes = new WeakMap<ArrayBufferLike, string>();

/** 位元組的內容代號（長度加 FNV-1a）。 */
function bytesHash(bytes: Uint8Array): string {
	const whole = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength;
	const known = whole ? hashes.get(bytes.buffer) : undefined;
	if (known) return known;
	let hash = 0x811c9dc5;
	for (let i = 0; i < bytes.length; i++) hash = Math.imul(hash ^ bytes[i], 0x01000193);
	const key = `${bytes.length.toString(36)}-${(hash >>> 0).toString(36)}`;
	if (whole) hashes.set(bytes.buffer, key);
	return key;
}

const DB_NAME = 'cheer-editor';
const STORE = 'draft';
/**
 * 另外存的音樂放在同一個 object store、另一個 key（加這個開頭）：不用升級資料庫（舊版的分頁、退回舊版都還開得了），
 * 值是 { music }，舊版列草稿時當作不是草稿、跳過。流程那筆照舊是 { bytes, savedAt }，改一步只重寫它。
 */
const MUSIC = 'music:';

export function createIndexedDbDraftStore(): DraftStore {
	return {
		async list() {
			const found: DraftInfo[] = [];
			await run('readonly', (s) => {
				const req = s.openCursor();
				req.onsuccess = () => {
					const cursor = req.result;
					if (!cursor) return;
					const d = typeof cursor.key === 'string' && !cursor.key.startsWith(MUSIC) ? toDraft(cursor.key, cursor.value) : null;
					if (d) found.push({ id: d.id, savedAt: d.savedAt, discard: cursor.value.discard });
					cursor.continue();
				};
				return () => undefined;
			});
			return found;
		},
		async load(id) {
			const [draft, music] = await run('readonly', (s) => {
				const draft = s.get(id);
				const music = s.get(MUSIC + id);
				return () => [draft.result, music.result];
			});
			return toDraft(id, draft, music);
		},
		async save(id, bytes, music) {
			// 音樂沒變（沒給）就只寫流程那筆；音樂跟流程同一個交易寫，不會只寫了一半
			await run('readwrite', (s) => {
				s.put({ bytes, savedAt: Date.now() }, id);
				if (music && Object.keys(music).length) s.put({ music }, MUSIC + id);
				else if (music) s.delete(MUSIC + id);
				return () => undefined;
			});
		},
		discards: {
			mark: (draft, token) => changeCurrent(draft, { mark: token }),
			removeCurrent: (draft) => changeCurrent(draft, 'remove'),
			settle: changeDiscard
		},
		async clear(id) {
			await run('readwrite', (s) => {
				s.delete(id);
				s.delete(MUSIC + id);
				return () => undefined;
			});
		}
	};
}

/** 手動丟掉時標記當時選的版本；自動清舊草稿時直接刪那個版本。 */
function changeCurrent(expected: Draft, action: 'remove' | { mark: string }): Promise<boolean> {
	if (action !== 'remove' && !action.mark) return Promise.resolve(false);
	return run('readwrite', (s) => {
		const saved = s.get(expected.id);
		const music = s.get(MUSIC + expected.id);
		let matched = false;
		music.onsuccess = () => {
			const value = saved.result;
			const current = toDraft(expected.id, value, music.result);
			if (value?.discard || !current || !sameDraftVersion(expected, current)) return;
			matched = true;
			if (action !== 'remove') {
				// 最早的草稿只有位元組，保留它未知的儲存時間。
				const row = value instanceof Uint8Array ? { bytes: value } : value;
				s.put({ ...row, discard: action.mark }, expected.id);
			} else {
				s.delete(expected.id);
				s.delete(MUSIC + expected.id);
			}
		};
		return () => matched;
	}, false);
}

/** 在同一個交易比對標記和改草稿；就算沒有拿鎖的舊分頁剛寫入，也不會刪到新版或它的音樂。 */
function changeDiscard(id: string, token: string, action: 'remove' | 'keep'): Promise<boolean> {
	if (!token) return Promise.resolve(false);
	return run('readwrite', (store) => {
		const request = store.get(id);
		let matched = false;
		request.onsuccess = () => {
			const value = request.result;
			if (value?.discard !== token) return;
			matched = true;
			if (action === 'remove') {
				store.delete(id);
				store.delete(MUSIC + id);
			} else {
				delete value.discard;
				store.put(value, id);
			}
		};
		return () => matched;
	}, false);
}

/** 存著的值讀成草稿：舊版編輯器只存位元組，之前的版本整包存（沒有另外存的音樂）；不是草稿是 null。 */
function toDraft(id: string, value: unknown, stored?: unknown): Draft | null {
	const music = (stored as { music?: DraftMusic } | undefined)?.music ?? {};
	if (value instanceof Uint8Array) return { id, bytes: value, music, savedAt: null };
	const v = value as { bytes?: unknown; savedAt?: unknown } | undefined;
	if (!(v?.bytes instanceof Uint8Array)) return null;
	return { id, bytes: v.bytes, music, savedAt: typeof v.savedAt === 'number' ? new Date(v.savedAt) : null };
}

/**
 * 連線開一次就一直留著：關分頁、重新整理時（pagehide）寫草稿要在當下就開好交易，
 * 每次先開資料庫再寫的話，頁面卸載前來不及開好，最後一筆修改就丟了（B02）。
 * 別的分頁要升級資料庫、瀏覽器關掉連線時丟掉，下次再開。
 */
let db: IDBDatabase | null = null;
let opening: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
	opening ??= new Promise<IDBDatabase>((resolve, reject) => {
		const req = indexedDB.open(DB_NAME, 1);
		req.onupgradeneeded = () => req.result.createObjectStore(STORE);
		req.onsuccess = () => {
			const opened = req.result;
			opened.onversionchange = () => {
				opened.close();
				forget(opened);
			};
			opened.onclose = () => forget(opened);
			db = opened;
			resolve(opened);
		};
		req.onerror = () => {
			opening = null;
			reject(req.error);
		};
	});
	return opening;
}

function forget(closed: IDBDatabase) {
	if (db !== closed) return;
	db = null;
	opening = null;
}

/**
 * 開一個交易做事（op 發 request，回傳交易寫完後怎麼拿結果），等交易寫完（不只是 request 成功）才算數。
 * 連線已經開好時，交易在呼叫當下就開好、送出（不先等別的非同步步驟）。
 */
function run<T>(mode: IDBTransactionMode, op: (store: IDBObjectStore) => () => T, commitNow = true): Promise<T> {
	return db ? inTransaction(db, mode, op, commitNow) : openDb().then((opened) => inTransaction(opened, mode, op, commitNow));
}

function inTransaction<T>(opened: IDBDatabase, mode: IDBTransactionMode, op: (store: IDBObjectStore) => () => T, commitNow: boolean): Promise<T> {
	return new Promise((resolve, reject) => {
		const tx = opened.transaction(STORE, mode);
		const result = op(tx.objectStore(STORE));
		tx.oncomplete = () => resolve(result());
		tx.onerror = tx.onabort = () => reject(tx.error);
		// 寫的交易一開始就發完 request，馬上送出；讀的（list 的游標）還要繼續發 request，不能先送出
		if (mode === 'readwrite' && commitNow) tx.commit?.();
	});
}
