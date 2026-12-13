// 首頁和帳號：編輯器 module 握著（getEditor().home），用同一套 adapter（server、offline）。頁面只照它的狀態畫。
// 管：登入的是誰（斷網時用這台記著的，#261；伺服器說我沒登入了就清掉、說原因，#435）、
// 首頁「雲端」的「我的流程」「分享給我的」（拿不到是 cloudError：連不上、伺服器出錯分開說，#435）、
// 這台每支雲端流程還沒傳的紀錄有幾筆（#260；有網路就傳上去，不用打開那支流程，#436）、這台的離線副本（#261）、
// 斷網時上次看到的雲端流程、登出（有網路先傳；還有沒傳的先問；登出時清掉離線副本，選「丟掉，登出」再清掉沒傳的）、
// 清單那一列「⋯」的刪掉（#436）。
// 有沒有網路讀編輯器 module 的 online（問登入的是誰時，問之前、問完各看一次）；在首頁時網路換了，頁面再叫一次 refresh。
// 不管：瀏覽器怎麼說有沒有網路（網路 adapter）；最近的流程、打開、新建、被收回的離線副本（流程檔 module）；
// 我的帳號頁（它自己連伺服器）。

import type { Editor } from '#lib/editor.svelte.js';
import { clearCopies, dropCopy } from '#lib/offline-copies.js';
import { discardUnsent, myUnsent, unsentCount, unsentFlows, type OfflineCopy, type UnsentRecords } from '#lib/offline-store.js';
import { cloudFailText, signedOutError, type Me, type MyFlows } from '#lib/server-api.js';
import { sendUnsent } from '#lib/send-unsent.js';
import { m } from '#lib/paraglide/messages.js';

export class Home {
	readonly #editor: Editor;
	/** 登入的是誰：還沒問到是 undefined（右上角先不放「登入」，免得閃一下），沒登入是 null。 */
	#account = $state.raw<Me | null | undefined>(undefined);
	#myFlows = $state.raw<MyFlows | null>(null);
	#cloudError = $state('');
	#signedOutWhy = $state('');
	#unsentByFlow = $state.raw<Record<string, number>>({});
	#copies = $state.raw<OfflineCopy[]>([]);
	#knownCloudIds = $state.raw<string[]>([]);
	#copyIds = $derived(new Set(this.#copies.map((c) => c.flowId)));
	#unsentAtLogout = $state.raw<UnsentRecords[] | null>(null);
	#rowNote = $state.raw<{ text: string; failed: boolean } | null>(null);
	/** 正在把這台沒傳的紀錄傳上去（同時只傳一次）。 */
	#sending: Promise<void> | null = null;
	/** 正在問登入的是誰（load）。 */
	#loading: Promise<void> | null = null;
	#accountRequest = 0;
	#accountConfirmed = false;

	constructor(editor: Editor) {
		this.#editor = editor;
	}

	/** 登入的是誰：還沒問到是 undefined，沒登入是 null。 */
	get account(): Me | null | undefined {
		return this.#account;
	}
	/** 首頁「雲端」的「我的流程」「分享給我的」：還沒拿到是 null。 */
	get myFlows(): MyFlows | null {
		return this.#myFlows;
	}
	/** 上次跟伺服器拿「我的流程」拿不到：說為什麼（連不上、伺服器出錯，#435）；拿到了是空字串。 */
	get cloudError(): string {
		return this.#cloudError;
	}
	/** 伺服器說我沒登入了（#435）：沒登入的首頁最上面說原因；沒有是空字串。 */
	get signedOutWhy(): string {
		return this.#signedOutWhy;
	}
	/** 這台還沒傳的成功率紀錄（#260）：雲端流程 id → 幾筆（列的右邊「N 筆沒傳」）。 */
	get unsentByFlow(): Record<string, number> {
		return this.#unsentByFlow;
	}
	/** 這台的離線副本（#261）：有網路時列的右邊「離線可開」，斷網時只列這些。 */
	get copies(): OfflineCopy[] {
		return this.#copies;
	}
	/** 有離線副本的雲端流程（「離線可開」）。 */
	get copyIds(): Set<string> {
		return this.#copyIds;
	}
	/** 斷網時：上次看到的雲端流程（「還有 N 支雲端流程，連上網路才看得到。」）。 */
	get knownCloudIds(): string[] {
		return this.#knownCloudIds;
	}
	/** 清單那一列「⋯」做完的結果（#436）：刪掉了、刪不掉（failed）；沒有是 null。 */
	get rowNote(): { text: string; failed: boolean } | null {
		return this.#rowNote;
	}
	/** 登出前發現這台還有沒傳的紀錄（#260）：小框列每支流程幾筆；沒有是 null。 */
	get unsentAtLogout(): UnsentRecords[] | null {
		return this.#unsentAtLogout;
	}

	/**
	 * 問伺服器登入的是誰。伺服器說沒登入就是沒登入；問不到、問之前或問完時斷網：
	 * 用這台記著的，首頁照樣列離線副本。
	 */
	load(): Promise<void> {
		return (this.#loading = this.#load());
	}

	/** 登入的人的 id（還在問就等問完）：還沒傳的紀錄只拿他的（#442）。沒登入、不知道是 null。 */
	async myId(): Promise<number | null> {
		await this.#loading;
		return this.#id();
	}

	/** 登入的人的 id（這台記著的是修好之前存的沒有 id：不知道）。 */
	#id(): number | null {
		return this.#account?.id ?? null;
	}

	get confirmedAccountId(): number | undefined {
		return this.#accountConfirmed ? this.#account?.id : undefined;
	}

	async #load(): Promise<void> {
		const { server, offline } = this.#editor.adapters;
		const request = ++this.#accountRequest;
		const cloud = this.#editor.file.cloud;
		const current = cloud?.connectionGuard();
		const askedOnline = this.#editor.online;
		const me = await server.me();
		const unreachable = me === undefined && !(askedOnline && this.#editor.online);
		const account = me ?? (unreachable ? ((await offline.signedInHere())?.me ?? null) : null);
		if (request !== this.#accountRequest) return;
		// 查詢期間開關流程或換了連線：重新確認目前帳號，舊回覆不套到新畫面。
		if ((current && !current()) || (me && !cloud && this.#editor.file.cloud)) return this.#load();
		this.#accountConfirmed = !!me;
		this.#account = account;
		if (me) {
			this.#signedOutWhy = '';
			if (cloud && !cloud.switched) cloud.confirmRecorder(me.id);
		}
	}

	/**
	 * 在首頁（登入著、沒開流程）時拿首頁要列的：這台沒傳的紀錄、離線副本；有網路再跟伺服器拿「我的流程」
	 * （拿到了記下這台登入的是誰、看到哪些雲端流程，被收回、被刪掉的離線副本刪掉），斷網拿上次看到的雲端流程。
	 * 回一個函式：離開首頁時叫它，之後才回來的不算。
	 */
	refresh(): () => void {
		const me = this.#account;
		if (!me) return () => {};
		const online = this.#editor.online;
		const { offline, server } = this.#editor.adapters;
		let stale = false;
		const readLocal = async () => {
			const [list, kept] = await Promise.all([myUnsent(offline, me.id ?? null), offline.copies()]);
			if (stale) return;
			this.#unsentByFlow = Object.fromEntries(list.map((u) => [u.flowId, unsentCount(u)]));
			this.#copies = kept;
		};
		void readLocal();
		if (!online) {
			offline.signedInHere().then((here) => {
				if (!stale) this.#knownCloudIds = here?.cloudIds ?? [];
			});
			return () => (stale = true);
		}
		server.myFlows().then(
			async (list) => {
				if (stale) return;
				this.#myFlows = list;
				this.#cloudError = '';
				const ids = [...list.mine, ...list.shared].map((c) => c.id);
				void offline.saveSignedInHere({ me, cloudIds: ids });
				// 被收回、被刪掉的：這台的離線副本刪掉（還沒傳的先擋住列出來，#260）
				await this.#editor.file.dropGoneCopies(ids, list.deleted);
				await readLocal();
				// 這台沒傳的紀錄：在首頁也傳（#436）
				await this.#send();
				await readLocal();
			},
			(e) => {
				if (stale) return;
				if (signedOutError(e)) void this.signedOut();
				else this.#cloudError = cloudFailText(e, m.home_cloud_error());
			}
		);
		return () => (stale = true);
	}

	/** 把這台沒傳的紀錄傳上去（#lib/send-unsent.js，傳不上去的留著）；已經在傳就等那一次。 */
	#send(): Promise<void> {
		this.#sending ??= sendUnsent(this.#editor.adapters.server, this.#editor.adapters.offline, this.#id()).finally(() => (this.#sending = null));
		return this.#sending;
	}

	/**
	 * 清單那一列「⋯」的「刪掉」（擁有者，確認過了，#436）：伺服器刪掉，清單拿掉那一列，說刪掉了。這台的離線副本、
	 * 還沒傳的紀錄一起丟（紀錄跟著流程刪；離線副本先刪，下次拿清單時才不當作被擁有者刪掉寫黃條）。
	 * 伺服器說我沒登入了照 #435 回到沒登入的首頁；連不上、伺服器出錯說為什麼，那一列留著。
	 */
	async deleteFlow(id: string, name: string) {
		const { server, offline } = this.#editor.adapters;
		this.#rowNote = null;
		try {
			await server.deleteFlow(id);
		} catch (e) {
			if (signedOutError(e)) return void (await this.signedOut());
			this.#rowNote = { text: cloudFailText(e, m.home_delete_unreachable()), failed: true };
			return;
		}
		await dropCopy(offline, id);
		await offline.updateUnsent(id, this.#id() ?? undefined, (now) => now && { ...now, records: [], amends: [], dropped: [] });
		const list = this.#myFlows;
		if (list) this.#myFlows = { ...list, mine: list.mine.filter((c) => c.id !== id) };
		this.#copies = this.#copies.filter((c) => c.flowId !== id);
		this.#unsentByFlow = Object.fromEntries(Object.entries(this.#unsentByFlow).filter(([flowId]) => flowId !== id));
		this.#rowNote = { text: m.home_deleted({ name }), failed: false };
	}

	/** 打開時伺服器說那支被擁有者刪了（#437）：從「我的流程」「分享給我的」拿掉，不用等重新整理；回它的名字（不在清單裡是空字串）。 */
	forget(id: string): string {
		const list = this.#myFlows;
		if (!list) return '';
		const name = [...list.mine, ...list.shared].find((c) => c.id === id)?.name ?? '';
		this.#myFlows = { ...list, mine: list.mine.filter((c) => c.id !== id), shared: list.shared.filter((c) => c.id !== id) };
		return name;
	}

	/** 按登出：有網路先傳一次；這台還有沒傳的紀錄就先問（unsentAtLogout），沒有就登出。 */
	async logout() {
		if (this.#editor.online) await this.#send();
		const left = await unsentFlows(this.#editor.adapters.offline, this.#id());
		if (left.length) this.#unsentAtLogout = left;
		else await this.signOut();
	}

	/** 登出前的小框選「先不要登出」。 */
	stay() {
		this.#unsentAtLogout = null;
	}

	/**
	 * 伺服器說我沒登入了（401，#435）：帳號被停用、在別的地方登出、登入過期。跟登出一樣清掉這台的登入狀態
	 * （離線副本、這台登入的是誰；還沒傳的紀錄留著），回到沒登入的首頁，最上面說原因（滿 30 天的照登入頁那樣說）。
	 * 伺服器停用帳號時把登入狀態刪了，分不出是被停用還是在別的地方登出，所以兩個都說、叫他找管理員。
	 */
	async signedOut() {
		const { server, offline } = this.#editor.adapters;
		this.#account = null;
		this.#myFlows = null;
		this.#signedOutWhy = m.cloud_signed_out();
		await clearCopies(offline);
		if (await server.loginExpired()) this.#signedOutWhy = m.login_expired();
	}

	/** 「你已經登出了」那條按 ×。 */
	dismissSignedOut() {
		this.#signedOutWhy = '';
	}

	/** 登出這台裝置（discard：先丟掉這台沒傳的紀錄）。連不上伺服器時還是登入著（選單留著，可以再按一次）。 */
	async signOut(discard = false) {
		this.#unsentAtLogout = null;
		const { server, offline } = this.#editor.adapters;
		try {
			await server.logout();
			if (discard) await discardUnsent(offline, this.#id());
			// 離線副本跟著帳號：登出就清掉（#261）；草稿不屬於哪個帳號，留著
			await clearCopies(offline);
			this.#account = null;
		} catch {
			// 沒登出成功：什麼都不變
		}
	}
}
