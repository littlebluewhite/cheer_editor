// 分頁頻道：同一個瀏覽器開著的編輯器分頁之間傳話。草稿每支流程一份；打開、清掉一支流程的草稿前，先問有沒有別的分頁正在編這支流程。
// 真的用 BroadcastChannel；沒有 BroadcastChannel 的瀏覽器沒有分頁頻道，當作沒有別的分頁。測試用 #lib/test-fakes.js 的 fakeTabs。
// 有 Web Locks（navigator.locks）時，正在編的分頁拿著用草稿 id 取名的鎖：別的分頁睡著了不回答也擋得住（#444）；
// 沒有（Safari 15.4 以前、不是 https）就照舊問、等 300 毫秒。

/**
 * 分頁之間傳的話：「有人正在編這支流程（草稿 id）嗎？」、回答「正在編」（打開一支流程時也自己說一聲），
 * 和「不編了」（換流程、回首頁、分頁關掉）。首頁的「另一個分頁正在編」照這些即時更新。
 */
export type TabMessage = { kind: 'editing?'; id: string } | { kind: 'editing'; id: string } | { kind: 'released'; id: string };

export interface TabChannel {
	/** 送給別的分頁（自己收不到）。 */
	post(message: TabMessage): void;
	/** 收別的分頁送來的話。回傳不再收。 */
	listen(on: (message: TabMessage) => void): () => void;
	/** 頁面關掉：不再收、不再送。 */
	close(): void;
	/** 瀏覽器的鎖（同一個網站的分頁共用）；瀏覽器沒有是 null。 */
	locks: TabLocks | null;
}

/** 用草稿 id 取名的鎖：拿著的分頁就是正在編那支流程。分頁關了、被系統收掉，鎖自己放開。 */
export interface TabLocks {
	/** 拿這支的鎖，不等（ifAvailable）：拿到回放開它的函式；別的分頁拿著回 null。 */
	take(id: string): Promise<(() => void) | null>;
	/** 現在被拿著的是哪幾支（草稿 id）。 */
	held(): Promise<Set<string>>;
}

/** 開一個分頁頻道（頁面打開時開，關掉時關）。 */
export type OpenTabChannel = () => TabChannel;

const NAME = 'cheer-editor-draft';
/** 鎖的名字：前面加這個，再接草稿 id。 */
const LOCK = `${NAME}:`;

/** 真的鎖：navigator.locks；瀏覽器沒有就是 null。 */
function browserLocks(): TabLocks | null {
	const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
	if (!locks) return null;
	return {
		take: (id) =>
			new Promise((resolve) => {
				locks
					.request(LOCK + id, { ifAvailable: true }, (lock) => {
						if (!lock) return resolve(null);
						// 拿著直到叫放開
						return new Promise<void>((release) => resolve(() => release()));
					})
					// 鎖用不了（瀏覽器拒絕）：當作拿到了，不擋（不然每一支都說另一個分頁正在編）
					.catch(() => resolve(() => {}));
			}),
		async held() {
			const { held = [] } = await locks.query();
			return new Set(held.flatMap((l) => (l.name?.startsWith(LOCK) ? [l.name.slice(LOCK.length)] : [])));
		}
	};
}

/** 真的分頁頻道：BroadcastChannel；瀏覽器沒有就是 null。 */
export function browserTabChannel(): OpenTabChannel | null {
	if (typeof BroadcastChannel !== 'function') return null;
	return () => {
		const channel = new BroadcastChannel(NAME);
		return {
			locks: browserLocks(),
			post: (message) => channel.postMessage(message),
			listen(on) {
				const heard = (e: MessageEvent) => on(e.data);
				channel.addEventListener('message', heard);
				return () => channel.removeEventListener('message', heard);
			},
			close: () => channel.close()
		};
	};
}
