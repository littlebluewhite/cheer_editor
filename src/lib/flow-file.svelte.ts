// 流程檔：編輯器 module 握著（getEditor().file）。開檔、存檔、新建、回首頁、草稿、「沒存先問」都在這裡，頁面只照它的狀態畫對話框和提示。
// 管：這支流程在不在檔案裡、正在存、「還沒存」的問題、開檔錯誤、缺音樂的提示、
// 一支流程一個存檔薄層（記得存到哪個檔，換流程就丟掉）、草稿（每支流程一份，超過 5 支只自動丟沒改過的；停手 1 秒自動存，
// 從檔案開的、存好的沒改過也留一份；首頁列成「最近的流程」；另一個分頁正在編的流程不能打開，清掉草稿前先問別的分頁；
// 開檔時那個檔有改過沒存的草稿，先問要救回修改還是用檔案）。
// 雲端流程（新建時選存在雲端、首頁「我的流程」點的）也從這裡打開：它沒有草稿，不列在最近的流程（#247），
// 每一步送伺服器存（cloud，#248），沒有存檔。
// 用分享連結打開的（#251）：已經有權限的照自己的權限打開；沒有的只能看：不連房間、沒有草稿、沒有練習頁。
// 開著的流程從哪來（本機流程、雲端流程、分享連結、離線副本）是一個流程來源值（source，#322），能做什麼從它算（can，flow-source.ts）。
// 雲端流程這台還沒傳的成功率紀錄（#260）：打開時從離線存放拿出來放回流程、接著傳；被收回時還有沒傳的，先擋住列出來（lost），
// 按「知道了」才丟掉、回首頁。

import {
	audioExtension,
	FORMAT_VERSION,
	labelWhy,
	missingAudioNames,
	putRecords,
	readFlowFile,
	sameFlow,
	segmentSpans,
	takeRecords,
	totalSeconds,
	writeFlowFile,
	type Attempt,
	type AudioBytes,
	type Flow,
	type ReadFlowFileResult
} from '#lib/core';
import { reasonText, whyText } from '#lib/reason-text.js';
import { CloudSteps, withUnsent } from '#lib/cloud-steps.svelte.js';
import { joinNotes, joinSentences, type PracticeLeave } from '#lib/editor-session.svelte.js';
import { musicKey, withMusic, type Draft, type DraftInfo, type DraftMusic } from '#lib/file/draft.js';
import { flowFileName, type FileSaver, type PickedFile, type SaveOutcome } from '#lib/file/save.js';
import type { Editor } from '#lib/editor.svelte.js';
import { MAX_CLOUD_AUDIO_BYTES, type MusicLibrary } from '#lib/music-library.svelte.js';
import { copiesToDrop, myUnsent, unsentCount, type OfflineCopy } from '#lib/offline-store.js';
import { cloudFailText, signedOutError, type CloudFlow } from '#lib/server-api.js';
import { LOCAL, whatCanDo, type Abilities, type FlowSource } from '#lib/flow-source.js';
import type { DroppedRecord } from '#lib/practice-rights.js';
import type { TabChannel, TabLocks } from '#lib/tab-channel.js';
import { host } from '#lib/host.js';
import { isNarrowScreen } from '#lib/editor-layout.js';
import { loadLastFlow, loadSaveTarget, loadTabFlow, saveLastFlow, saveSaveTarget, saveTabFlow } from '#lib/local-settings.js';
import { SETTINGS_FEATURE } from '#lib/shell-settings.js';
import { OPEN_FILE_FEATURE, takeOpenedFile } from '#lib/shell-open-file.js';
import { SAVE_FILE_FEATURE, shareFlowFile } from '#lib/shell-save-file.js';
import { m } from '#lib/paraglide/messages.js';

/** 被收回回首頁時，黃條說的。 */
const revokedText = (name: string) => m.file_revoked({ name });
/** 流程被擁有者刪了回首頁時，黃條說的（#252）。byYou：我就是擁有者（在另一個分頁、另一台裝置刪的），寫「你（另一個分頁）」（#436 U145）。 */
const deletedText = (name: string, byYou = false) => (byYou ? m.file_deleted_by_you : m.file_deleted)({ name });

/** 伺服器拿到的雲端流程存成離線副本的樣子（時間之後填）。 */
function copyOf(found: CloudFlow, name: string): Omit<OfflineCopy, 'savedAt' | 'openedAt'> {
	return { flowId: found.id, name, role: found.role, step: found.step, flow: found.flow, records: found.records };
}

/** 上次那支是雲端流程時，記的是這個加流程的 id（#383；草稿 id 不會有冒號）。 */
const CLOUD_LAST = 'cloud:';

/** 停手多久才存草稿。 */
const DRAFT_DELAY_MS = 1000;
/** 回首頁等草稿寫好最多等多久：寫不完就當沒寫進去，解開編輯器、留在原處。 */
const HOME_SAVE_TIMEOUT_MS = 10_000;
/** 問別的分頁有沒有在編一支流程，等它回答多久。 */
const OTHER_TAB_WAIT_MS = 300;
/** 草稿最多留幾支流程的。 */
const MAX_DRAFTS = 5;

type Claim = 'free' | 'busy' | 'failed';
type Discarded = { id: string; name: string; token?: string; keep?: boolean; keeping?: Promise<boolean> };
/** 草稿列出待刪標記時，持有這把鎖的分頁仍能復原或正在刪除。 */
const undoLock = (id: string) => 'discard:' + id;

export class FlowFile {
	readonly #editor: Editor;
	/** 這支流程在檔案裡（從檔案開的、存過檔）：沒有未存的修改就不用草稿。剛建好、救回草稿的不在檔案裡。 */
	#onDisk = $state(false);
	/** 存檔薄層，一支流程一個（記得存到哪個檔）：第一次存檔才建，換流程就丟掉。 */
	#saver: FileSaver | null = null;
	/** 正在存：存好之前再按存檔不算。 */
	#saving = false;
	#openError = $state('');
	/** 等教練回答「還沒存」：確定就做這件事（換流程，discard = 按的是「不存了」「不要了」）。open、changes、typed 見 Asking。 */
	#asking = $state.raw<Asking | null>(null);
	/** 等「還沒存」那題問完（答了、收掉、換成別題）的：殼交來的檔排隊開，前一個還在問就不拿下一個（#384 審查）。 */
	#askedWaiters: (() => void)[] = [];
	/**
	 * 離開這支前交給全上表問的那題（#445）還沒答（沒在問是 null）：答了才放開開檔拿著的鎖（#444）。
	 * 是哪一次問的：又問了一次，上一次的「繼續記」不收掉這一次的（codex 審查）。
	 */
	#gridAsking: object | null = null;
	/** 開檔時那個檔有改過沒存的草稿：等教練回答救回修改、用檔案、取消（answerDraft）。 */
	#draftAsk = $state.raw<(DraftAsk & { resolve: (choice: DraftChoice) => void }) | null>(null);
	/** 說「有段找不到音樂」的那則提示（開檔、存檔時給的）。 */
	#missingNotice = '';
	/** 讀過草稿了：在這之前不自動存，免得蓋掉還沒問過的草稿。 */
	#draftChecked = false;
	/**
	 * 這支流程的草稿 id：從流程檔開的、存成流程檔的是那個檔的位元組算出來的（別的分頁開同一個檔，算出來一樣），
	 * 剛建好的是新的，救回草稿的是那份草稿的。
	 */
	#draftId = newDraftId();
	/** 存過這份草稿、看過草稿有沒有超過 5 支了（每份草稿第一次存時看一次）。 */
	#countedDraftId: string | null = null;
	/**
	 * 草稿裡存著什麼（哪支流程的草稿）：另外存了哪些音樂（music，見 musicKey），音樂沒變就只寫流程，關分頁時才寫得完（B02）；
	 * 流程的內容（flow；整包存的那個檔是 null），內容和音樂都沒變就不再寫，「最後改」的時間不變（B27）。
	 * 不知道（還沒存過、存失敗、清掉了）是 null，下次連音樂一起寫。
	 */
	#stored: { id: string; music: string; flow: Flow | null } | null = null;
	/** 最後寫的那次草稿（哪支、寫進去了沒）：內容一樣不再寫時，回首頁等的是它。 */
	#lastWrite: { id: string; done: Promise<boolean> } | null = null;
	/** 最後連音樂寫的那次草稿（哪支、寫進去了沒）：之後只寫流程的靠它把音樂存進去（B02）。 */
	#musicWrite: { id: string; done: Promise<boolean> } | null = null;
	/** 這支流程在檔案裡時，那個檔的位元組（從檔案開的、存好的）：沒改過時草稿就存它，重新整理後從最近的流程打開還是那個檔。 */
	#fileBytes: Uint8Array | null = null;
	/** 首頁列的最近的流程（有草稿的那幾支，最近的在前）。 */
	#recent = $state.raw<RecentFlow[]>([]);
	/** 讀最近的流程讀到第幾次：慢的舊結果不蓋掉新的。 */
	#recentRead = 0;
	/**
	 * 首頁丟掉了、還能復原的那支（U63）：清單上先不列，草稿還沒刪。提示收掉、又丟一支、開了流程、分頁藏起來了才真的刪
	 * （finishDiscard）。沒有是 null。
	 */
	#discarded = $state.raw<Discarded | null>(null);
	/**
	 * 丟掉後聽到別的分頁正在編、列回清單的那支（草稿 id）：列回來就標正在編，不等再問一次（那邊可能睡著了不回答，
	 * 不標就能丟、刪掉那邊的，codex 審查）。那邊說不編了才拿掉。
	 */
	#keptBusy = new Set<string>();
	/** 回首頁正在等草稿寫好（編輯器凍住）。 */
	#savingHome = $state(false);
	/** 網頁版重新整理前這個分頁在編的本機流程（草稿 id，U55）：首頁最上面寫「剛剛在編」。打開了流程就不寫了（''）。 */
	#resumeId = $state('');
	/** 停手 1 秒後存草稿的計時器。 */
	#draftTimer: ReturnType<typeof setTimeout> | undefined;
	/** 分頁頻道（有鎖的瀏覽器帶著鎖，#444）：頁面打開時開。沒有（瀏覽器沒有 BroadcastChannel、頁面還沒打開）就當作沒有別的分頁。 */
	#channel: TabChannel | null = null;
	/** 開著的流程從哪來（本機流程、雲端流程、分享連結、離線副本）；在首頁是本機。 */
	#source = $state.raw<FlowSource>(LOCAL);
	/** 正在傳上雲端：傳好之前再按不算。 */
	#uploading = false;
	/** 傳上雲端時有音樂檔太大：跳框寫是哪一段、幾 MB（按「知道了」清掉）。 */
	#tooBig = $state.raw<AudioTooBig | null>(null);
	/** 跟別的分頁說過「正在編」的草稿 id（沒開流程是 null）：換了就先說「不編了」。 */
	#announced: string | null = null;
	/**
	 * 這個分頁拿著的鎖（草稿 id → 放開它，#444）：開著的那支一直拿著，到離開那支為止；打開、丟掉時拿的，沒開成、丟完就放開。
	 * 瀏覽器沒有鎖就一直是空的。
	 */
	#locks = new Map<string, () => void>();
	/** 正在拿的鎖（草稿 id → 拿到了沒）：同一支又要拿就等同一次（再拿一次會拿不到，像是別的分頁拿著）。 */
	#claiming = new Map<string, Promise<Claim>>();
	/** App 打開時正在回上次那支（#378）：還沒開好、也還沒確定不見了之前，頁面不先畫首頁。殼會存小設定才回（網頁版不回）。 */
	#reopening = $state(host().shell.can(SETTINGS_FEATURE) && loadLastFlow() !== '');
	/** 打開時讀草稿、開交來的檔（#384）：還沒做完時殼又交來檔，排在後面開。 */
	#handing: Promise<unknown> = Promise.resolve();
	/** 正在開殼交來的檔（拿到了、還沒開好或還在問）：App 換新網頁要等它（#384 審查）。 */
	#handingFile = false;

	/** 給編輯器的流程算從檔案開的。 */
	constructor(editor: Editor) {
		this.#editor = editor;
		this.#onDisk = !!editor.session.flow;
		editor.session.onflow = () => {
			this.#saveDraftLater();
			this.#saveCopyLater();
			this.#dropMissingNotice();
			this.#announce();
			this.#rememberLast();
			if (editor.session.flow) {
				this.#resumeId = '';
				void this.finishDiscard();
			}
			if (!editor.session.flow) {
				this.#closeCloud();
				void this.#readRecent();
			}
		};
	}

	/**
	 * 頁面打開了：開分頁頻道（別的分頁來問，這個分頁開著的就是那支流程，就回答「正在編」），讀草稿；
	 * App 裡聽殼說要切到背景（WKWebView 不一定發 visibilitychange），跟分頁藏起來一樣馬上存（#377），
	 * 也再記一次上次那支（#378；打開、離開流程時就記了，見 #rememberLast）。
	 * reopen：App 換上新網頁回來要打開的雲端流程（網址 ?cloud=，#394）：開它，不回上次那支（兩個一起開，後開好的會蓋掉）。
	 * App 裡只有一個視窗，不會有別的分頁：不開分頁頻道，「另一個分頁正在編」不會出現（#392）。
	 * 回傳頁面關掉時要做的：關掉分頁頻道、不聽殼了、還在等停手 1 秒的草稿不存了。
	 */
	connect(reopen: string | null = null): () => void {
		const channel = host().shell.inApp ? null : (this.#editor.adapters.openTabChannel?.() ?? null);
		this.#channel = channel;
		channel?.listen((message) => {
			if (message.kind === 'editing?' && this.#editor.session.flow && message.id === this.#draftId) {
				channel.post({ kind: 'editing', id: message.id });
			}
			// 別的分頁打開、離開一支流程：首頁的「另一個分頁正在編」跟著改
			if (message.kind === 'editing' || message.kind === 'released') {
				const busy = message.kind === 'editing';
				// 剛丟掉、還能復原的那支被別的分頁打開了：馬上不丟、列回清單，不再問（這個分頁換頁了就等不到回答，
				// 會當作沒人在編而刪掉）；不然藏起來時當下就刪，刪掉那邊改的（codex 審查）
				const d = this.#discarded;
				if (busy && d?.id === message.id) {
					void this.undoDiscard();
					this.#keptBusy.add(d.id);
					this.#draftsChanged();
					if (!this.#editor.session.flow) this.#editor.session.notice = m.home_drop_busy({ name: d.name });
				}
				if (!busy) this.#keptBusy.delete(message.id);
				// 瀏覽器有鎖：聽到的只當作該重看了，正在編的照鎖標（#444）
				if (channel.locks) void this.#markHeld(channel.locks);
				else if (this.#recent.some((f) => f.id === message.id && f.busy !== busy)) {
					this.#recent = this.#recent.map((f) => (f.id === message.id ? { ...f, busy } : f));
				}
			}
		});
		this.#announce();
		// 網頁版：重新整理前這個分頁在編哪支（App 回上次那支，不用寫）
		if (!this.#editor.session.flow) this.#resumeId = loadTabFlow();
		this.#handing = this.#checkDraft(reopen);
		const stopHearing = host().shell.on('background', () => {
			this.pageHidden();
			this.#rememberLast();
		});
		// 從「檔案」、分享選單交給開著的 App 的流程檔（#384）：殼說一聲，拿來照開檔的規則打開（有沒存的修改先問）。
		// 一個一個開：等打開時回上次那支、前一個交來的檔（可能還在問）開完了才拿，不蓋掉還在問的、也不被慢的蓋過
		const stopFiles = host().shell.on('fileOpened', () => {
			const open = () => this.#openHandedFile();
			this.#handing = this.#handing.then(open, open);
		});
		return () => {
			stopHearing();
			stopFiles();
			// 首頁剛丟掉、還能復原的那支（換到別的頁面，例：登入）：結束復原期間。
			void this.finishDiscard(false);
			this.pageClosed();
			channel?.close();
			this.#channel = null;
			clearTimeout(this.#draftTimer);
		};
	}

	/** 首頁開檔失敗的原因（編輯中失敗就放在提示）。 */
	get openError(): string {
		return this.#openError;
	}

	/**
	 * 存成「流程名.zip」（Ctrl+S、存檔鈕）：Chrome、Edge 第一次跳存檔對話框、之後存回同一個檔；
	 * iPad 開分享選單；其他瀏覽器下載新檔。
	 */
	async save() {
		const { session, adapters, music } = this.#editor;
		// 雲端流程每一步都存了，沒有存檔（要流程檔用 download）
		if (!session.flow || this.#saving || this.#source.kind !== 'local') return;
		// 名字、備註這類欄位在失去焦點時才送進流程；先送出，存的才有剛打的字（iPad 點按鈕不一定會讓輸入框失去焦點）。
		adapters.pendingInput.flush();
		const f = session.flow;
		this.#saving = true;
		// 第一次存（這支流程還沒有存檔薄層）：下載新檔時多說一句這個瀏覽器怎麼存；原本在不在檔案裡（從檔案開的）
		const first = !this.#saver;
		const hadFile = this.#onDisk;
		const saver = (this.#saver ??= adapters.createSaver());
		const draftId = this.#draftId;
		// 存的這支流程有幾段找不到音樂（存的時候手上的音樂）
		const missing = music.missingSegmentIds.length;
		try {
			const fileName = flowFileName(f.name);
			const bytes = writeFlowFile(f, music.bytes(f));
			const outcome = await saver.save(bytes, fileName);
			// 存好前換了流程（App 裡存的時候從「檔案」交來別的檔，#385）：存好的是原本那支，不動換上來的這支
			if (outcome === 'cancelled' || this.#saver !== saver || this.#draftId !== draftId) return;
			session.markSaved(f);
			this.#onDisk = true;
			this.#fileBytes = bytes;
			// 這支流程現在就是這個檔：草稿 id 換成檔案的，別的分頁開這個檔才知道它正在被編。舊 id 的草稿清掉。
			const oldId = this.#draftId;
			this.#draftId = fileDraftId(bytes);
			if (oldId !== this.#draftId) void this.#dropDraft(oldId);
			// App 裡存到哪跟著草稿 id 換（#385）
			this.#rememberTarget(oldId);
			this.#announce();
			this.#rememberLast();
			// 存好了當下就把這個檔存成草稿，不等停手 1 秒：接著就換流程（確認框的「先存檔」）時，最近的流程裡照樣有它（B10）。
			// 之後馬上關分頁也不用再寫一次整個檔（音樂很大時寫不完）
			if (this.#draftChecked) this.#saveDraftNow();
			// App 裡沒有電腦的 Chrome、Edge 可以換（接了觸控板的 iPad 也是），跟觸控螢幕一樣只說原本的檔沒改（#392）
			const saved = savedText(outcome, saver.fileName ?? fileName, first, hadFile, !!saver.touch || host().shell.inApp);
			session.notice = missing
				? joinNotes([saved, (missing === 1 ? m.file_saved_missing_audio_one : m.file_saved_missing_audio)({ count: missing })])
				: saved;
			if (missing) this.#noteMissing();
		} catch {
			session.notice = m.file_save_failed();
		} finally {
			this.#saving = false;
		}
	}

	/**
	 * App 裡記下這支流程存到哪（殼給的書籤，#385）：跟草稿一起記（小設定，key 是草稿 id），App 關掉再開從最近的流程、上次那支打開也蓋回同一個檔。
	 * 存檔薄層沒有書籤（新的流程、LINE 傳來的副本：跟原檔位元組一樣，草稿 id 也一樣）就清掉，不沿用別的檔記的。網頁版的存檔薄層沒有書籤。
	 * oldId：存檔後草稿 id 換了，舊的那筆不記了。
	 */
	#rememberTarget(oldId?: string) {
		if (oldId && oldId !== this.#draftId) saveSaveTarget(oldId, null);
		saveSaveTarget(this.#draftId, this.#saver?.remembered ?? null);
	}

	/** 選單有「傳給別人」：App 裡（殼會叫出分享選單送流程檔）開著本機流程（#385）。網頁版沒有（推論：iPad 的網頁存檔本來就是分享選單）。 */
	get canSend(): boolean {
		return host().shell.can(SAVE_FILE_FEATURE) && !!this.#editor.session.flow && this.#source.kind === 'local';
	}

	/**
	 * 「傳給別人」（#385）：殼叫出分享選單送「流程名.zip」，內容跟存檔一樣（給沒帳號、用本機流程的人用 LINE 傳；iPhone 的 LINE 不收 .cheer）。
	 * 不算存檔：不改未存的修改、不換存到哪。button：按的那顆鈕在網頁畫面上的位置（iPad 的分享選單從那裡跳出來）。
	 */
	async sendToOthers(button?: { x: number; y: number; width: number; height: number }) {
		const { session, adapters, music } = this.#editor;
		if (!this.canSend) return;
		adapters.pendingInput.flush();
		const f = session.flow!;
		const fileName = flowFileName(f.name);
		try {
			if (await shareFlowFile(host().shell, writeFlowFile(f, music.bytes(f)), fileName, button)) session.notice = m.file_shared({ name: fileName });
		} catch {
			session.notice = m.file_send_failed();
		}
	}

	/** 開檔：選檔欄位選到的流程檔（Safari、iPad、Firefox）。缺的音樂照開，那一段標紅。 */
	async open(file: File) {
		await this.#openBytes(new Uint8Array(await file.arrayBuffer()), file.name);
	}

	/** 瀏覽器能用選檔視窗開檔、拿到存回那個檔的存檔薄層（Chrome、Edge）：選檔欄位改叫 pick。 */
	get canPick(): boolean {
		return this.#editor.adapters.pickFlowFile !== null;
	}

	/** 開檔：Chrome、Edge 不跳選檔欄位，改用選檔視窗，拿到存回那個檔的存檔薄層。按取消、選檔出錯都當作沒選。 */
	async pick() {
		const pickFlowFile = this.#editor.adapters.pickFlowFile;
		if (!pickFlowFile) return;
		let picked: PickedFile | null;
		try {
			picked = await pickFlowFile();
		} catch {
			picked = null;
		}
		if (picked) await this.#openBytes(new Uint8Array(await picked.file.arrayBuffer()), picked.file.name, picked.saver);
	}

	/**
	 * 打開流程檔的位元組。fileName = 從哪個檔開的（算已存）；null 是草稿救回來的，還算未存。
	 * saver：存回那個檔的存檔薄層（沒有就第一次存檔時再建）。draftId：這支流程的草稿 id（沒給就照檔案算）。
	 * 另一個分頁正在編這支流程就不開，說原因。打得開才問要不要丟掉現在的（#leave，U135）：打不開時說現在的流程沒動到。
	 * blocked：換流程前最後再看一次，回 true 就不開（殼交來的檔，#384）。
	 * read：已經拆過的（打開草稿時拆過一次，不再拆第二次，#379）。
	 * musicLater：不等音樂解碼好就換上（回上次那支，先畫場地，#379）；解不開的音樂解完才說。
	 */
	async #openBytes(
		bytes: Uint8Array,
		fileName: string | null,
		saver: FileSaver | null = null,
		draftId = fileDraftId(bytes),
		...rest: [blocked?: () => boolean, read?: ReadFlowFileResult, musicLater?: boolean]
	): Promise<void> {
		try {
			await this.#openHeld(bytes, fileName, saver, draftId, ...rest);
		} finally {
			// 開好了就一直拿著這支的鎖；沒開成（打不開、取消）放開。還在問要不要丟掉現在的（全上表那題也算，#445）：問完才放，問的時候別的分頁開不了（#444）
			void this.#asked().then(() => this.#letGo(draftId));
		}
	}

	/** #openBytes 做事的部分：拿到鎖（或問過別的分頁）才開。 */
	async #openHeld(
		bytes: Uint8Array,
		fileName: string | null,
		saver: FileSaver | null = null,
		draftId = fileDraftId(bytes),
		blocked?: () => boolean,
		read?: ReadFlowFileResult,
		musicLater = false
	): Promise<void> {
		const session = this.#editor.session;
		const r = read ?? readFlowFile(bytes);
		const cannotOpen = (reason: string) => {
			const message = m.file_cannot_open({ name: fileName ?? (r.kind === 'ok' ? r.flow.name : m.file_draft()), reason });
			if (session.flow) session.notice = joinNotes([message, m.file_current_untouched()]);
			else this.#openError = message;
		};
		if (r.kind === 'error') {
			if (!fileName || !audioExtension(fileName)) return cannotOpen(reasonText(r));
			// 拿音樂檔來開：說音樂要去段設定載入（首頁還沒有段，先建流程）。
			// 窄螢幕（手機）不能新建、沒有段列：叫人開教練傳來的流程檔，放音樂用電腦（U117）
			if (isNarrowScreen()) return cannotOpen(m.file_is_audio_phone());
			return cannotOpen(session.flow ? m.file_is_audio_editing() : m.file_is_audio_home());
		}
		// 首頁丟掉、還能復原的那支先真的刪（打不開的檔不算開了，照樣能復原）：開的可能就是同一個檔（草稿 id 一樣），
		// 不問它改過沒存的草稿、之後也不會刪到剛開的
		await this.finishDiscard();
		// 拿這支的鎖（沒有鎖的瀏覽器問別的分頁）：拿不到就是另一個分頁正在編（#444）
		if ((await this.#claim(draftId)) === 'busy') return cannotOpen(m.file_other_tab());
		// 從檔案開的、這台電腦上有這個檔改過沒存的草稿（不是這個分頁正開著的）：先問，不蓋掉修改
		if (fileName !== null && !(session.flow && draftId === this.#draftId)) {
			const changed = await this.#changedDraft(draftId);
			if (changed) {
				const choice = await new Promise<DraftChoice>((resolve) => {
					this.#draftAsk = { name: r.flow.name, savedAt: changed.savedAt, resolve };
				});
				this.#draftAsk = null;
				if (choice === 'cancel') return;
				// 救回修改：App 裡存檔照樣蓋回這個檔（殼給的書籤，#385）；電腦上的 Chrome、Edge 照舊第一次存檔問存到哪
				if (choice === 'draft') return this.#openBytes(withMusic(changed.bytes, changed.music), null, saver?.remembered ? saver : null, draftId, blocked);
			}
		}
		// 檔案裡的音樂解碼好（這個瀏覽器解不開的標成壞的），換流程時換上
		const later = musicLater ? this.#editor.musicLater(r.audio) : null;
		const music = later ? later.music : await this.#editor.readMusic(r.audio);
		if (blocked?.()) return;
		// 殼交來的檔：全上表 blocked 剛問過了（答應丟掉的那張），#leave 不再問
		const asked = blocked ? session.practiceLeave : null;
		this.#leave('open', () => {
			// 新建後沒改過的草稿（#406）：跟剛建好一樣，不算未存（不在檔案裡）
			this.#start(r.flow, fileName !== null ? 'file' : asCreated(r.flow, draftId) ? 'new' : 'draft', draftId, music, saver);
			// 從檔案開的：當下就把這個檔存成草稿，重新整理後首頁的最近的流程裡有它
			if (fileName !== null) {
				this.#fileBytes = bytes;
				if (this.#draftChecked) void this.#saveDraft(bytes, {}, null);
			}
			// 開好了寫檔名（草稿救回來的不是檔，不寫）；缺音樂的提示本來就有檔名。開檔時拿掉的書籤、排好的站位（手改過的檔）接在後面說
			const parts: (string | false)[] = r.missingSegmentIds.length
				? [missingAudioText(fileName ?? m.file_draft(), missingAudioNames(r.flow, r.missingSegmentIds))]
				: [fileName !== null && m.file_opened({ name: fileName }), music.hasBroken && brokenAudioText()];
			if (r.droppedBookmarks.length) parts.push(droppedBookmarksText(r.droppedBookmarks));
			if (r.sortedFormations) parts.push(m.file_sorted_formations());
			const said = parts.filter((x): x is string => !!x);
			session.notice = said.length ? joinNotes(said) : '';
			if (r.missingSegmentIds.length) this.#noteMissing();
		}, asked);
		// 音樂後來才解碼好（不等它）：還是這支流程的音樂才說有解不開的
		void later?.decoded.then(() => {
			if (this.#editor.music === music && music.hasBroken && !r.missingSegmentIds.length) {
				session.notice = joinNotes([session.notice, brokenAudioText()].filter((x) => !!x));
			}
		});
	}

	/** 新建流程表單建好了：換上它。剛建好的當下就存一次草稿，不等停手 1 秒：手機上建好不能編，按「回首頁」也不會丟。 */
	create(flow: Flow) {
		this.#start(flow, 'new', newDraftId(flow));
		if (this.#draftChecked) this.#saveDraft(writeFlowFile(flow, {}), {}, flow);
	}

	/** 開著的流程從哪來（本機流程、雲端流程、分享連結、離線副本）；在首頁是本機。 */
	get source(): FlowSource {
		return this.#source;
	}

	/**
	 * 這支流程能做什麼（每一項附原因）：選單、上方列照這個畫。signedIn：登入了沒。
	 * 「未存」只看流程內容（#406）：欄位裡打到一半的字、還沒回答的確認不算（關分頁前先問照樣看 hasUnsavedWork）。
	 */
	can(signedIn: boolean): Abilities {
		return whatCanDo(this.#source, signedIn, this.#editor.session.unsaved, this.#editor.session.practice);
	}

	/** 開著的雲端流程（含分享連結、離線副本）在伺服器上的 id；開著本機流程、在首頁是 null。 */
	get cloudId(): string | null {
		return this.#source.kind === 'local' ? null : this.#source.id;
	}

	/** 開著的雲端流程（含離線副本）的一步一步存（名字旁「存中…」「✓ 已存」、有新版）；本機流程、分享連結、在首頁是 null。 */
	get cloud(): CloudSteps | null {
		return 'steps' in this.#source ? this.#source.steps : null;
	}

	#closeCloud() {
		this.cloud?.close();
		clearTimeout(this.#copyTimer);
		if (this.#source.kind === 'link') this.#editor.session.readOnly = '';
		this.#source = LOCAL;
	}

	/** 編輯器裡跟伺服器要東西被拒（B15）：401 是沒登入了（帳號被停用、在別的地方登出），跟首頁一樣清掉登入狀態。字由呼叫的地方寫。 */
	#signOutIf401(e: unknown) {
		if (signedOutError(e)) void this.#editor.home.signedOut();
	}

	/** 新建表單選了存在雲端：伺服器照表單的名字、場地建一支，再打開它（沒有草稿）。 */
	async createCloud(flow: Flow) {
		let made;
		try {
			made = await this.#editor.adapters.server.createFlow({ name: flow.name, field: flow.field });
		} catch (e) {
			// 伺服器說我沒登入了（帳號被停用、在別的地方登出）：回到沒登入的首頁說原因（#435）
			if (signedOutError(e)) return void this.#editor.home.signedOut();
			this.#openError = cloudFailText(e, m.file_cloud_create_unreachable());
			return;
		}
		await this.openCloud(made.id);
	}

	/**
	 * 打開一支雲端流程：從伺服器拿編排，連它的房間，每一步送伺服器存；沒有草稿。
	 * 打開了就在這台留一份離線副本（#261，含音樂），只留最近打開的 5 支。連不上伺服器、這台有離線副本：打開那份
	 * （斷線的樣子：只能看、能記），連上了就換成最新的（refresh：換的時候不關練習畫面、對話框）。
	 * still：拿完了要換上之前再問一次還要不要（傳上雲端時又改了就不換）；打不開時不要了也不說（留著回首頁會看到舊的錯誤）。
	 * first：先開這份離線副本，不先問伺服器（App 打開上次那支，#383）：先當斷著（只能看、能記），連上了就換成最新的。
	 */
	async openCloud(id: string, refresh = false, still = () => true, first: OfflineCopy | null = null) {
		const { server, offline: store } = this.#editor.adapters;
		let found: CloudFlow | null | 'deleted' = null;
		let copy: OfflineCopy | null = first;
		try {
			if (!copy) found = await server.cloudFlow(id);
		} catch (e) {
			copy = (await store.copies()).find((c) => c.flowId === id) ?? null;
			if (!copy) {
				if (refresh || !still()) return;
				// 伺服器說我沒登入了（帳號被停用、在別的地方登出）：回到沒登入的首頁說原因（#435）
				if (signedOutError(e)) return void this.#editor.home.signedOut();
				this.#openError = cloudFailText(e, m.file_cloud_open_unreachable());
				return;
			}
		}
		if (copy) found = { id, flow: copy.flow, step: copy.step, updatedAt: '', role: copy.role, records: copy.records };
		// 從首頁點的、被擁有者刪掉了（410，#437）：跟重新整理首頁一樣，從清單拿掉、這台的那份刪掉，最上面黃的說被刪掉了
		if (found === 'deleted' && !refresh) {
			if (still()) await this.#deletedOnOpen(id);
			return;
		}
		if (!found || found === 'deleted') {
			if (still()) this.#openError = m.file_cloud_gone();
			return;
		}
		// 紀錄跟編排分開存（ADR 0011）：放回流程；別人記的記下名字（記號後面寫）。這台還沒傳的也放回去（#260）。
		const records = found.records.map((r) => ({ actionId: r.actionId, attempt: r.attempt as Attempt }));
		const fromServer = putRecords(found.flow as Flow, records);
		// 從離線副本換成最新的（#383 每次打開 App 都會）：手上已經有的音樂不再下載（音樂 id 換了檔就換）
		const shown = this.#editor.session.flow;
		const fromCopy = refresh && this.#source.kind === 'offline' && this.#source.id === id && shown;
		const have = fromCopy ? this.#editor.music.bytes(shown) : {};
		const audio = copy
			? await store.copyAudio(id)
			: await this.#cloudAudio(fromServer, (audioId) => (have[audioId] ? Promise.resolve(have[audioId]) : server.audioBytes(id, audioId)));
		// 音樂跟離線副本存著的一樣：存離線副本時音樂不動
		const sameAudio =
			!!fromCopy && !copy && fromServer.audio.length === Object.keys(have).length && fromServer.audio.every((a) => a.id in have);
		// App 打開時先開離線副本（first）：不等音樂解碼好，先畫場地（#379）
		const music = first ? this.#editor.musicLater(audio).music : await this.#editor.readMusic(audio);
		// 讀完音樂才讀這台存著的：等的時候別的分頁記的也拿到
		// 只拿打開的人記的（#442）：別人記的不混進來、不替他傳。App 打開時先開離線副本（first）不等伺服器：
		// 用這台記著的登入的人（離線副本跟它一起存、一起清）。不知道是誰（這台記著的是修好之前存的、沒有 id）：
		// 拿修好之前存的那份（沒記是誰）接著記，不歸給誰，免得存的時候蓋掉它
		const owner = first ? ((await store.signedInHere())?.me.id ?? null) : await this.#editor.home.myId();
		const persisted =
			owner === null
				? (await store.unsent()).find((u) => u.flowId === id && u.owner === undefined)
				: (await myUnsent(store, owner)).find((u) => u.flowId === id);
		if (!still()) return;
		// 換成最新的（同一支）：沒傳的照開著的那支現在的，等音樂時記的、改的不會丟；這台存著的（別的分頁記的）也合進來
		const old = this.#source;
		const unsent = 'steps' in old && old.id === id
			? await old.steps.unsentForRefresh(owner ?? undefined, persisted)
			: { pending: persisted, persisted };
		if (!unsent || !still()) return;
		const flow = unsent.pending ? withUnsent(fromServer, unsent.pending) : fromServer;
		// 被新版擋住後換成最新的（#368）：換上的那支打招呼回答前也照樣擋住
		const newVersion = this.cloud?.newVersion ?? false;
		music.upload = (audioId, file) => this.#editor.adapters.server.uploadAudio(id, audioId, file).catch((e: unknown) => {
				this.#signOutIf401(e);
				throw e;
			});
		this.#start(flow, 'cloud', newDraftId(), music, null, !refresh);
		const room = server.openRoom(id);
		const cloud = new CloudSteps(room, found.step, this.#editor.session, found.role, { flowId: id, owner: owner ?? undefined, store, ...unsent }, !!first);
		if (newVersion) cloud.knownNewVersion();
		this.#source = copy ? { kind: 'offline', id, steps: cloud, savedAt: copy.savedAt } : { kind: 'cloud', id, steps: cloud };
		this.#rememberLast();
		cloud.practice.recordedBy = Object.fromEntries(
			found.records.flatMap((r) => (r.mine ? [] : [[(r.attempt as Attempt).id, r.by ?? '']]))
		);
		// 傳不上去了：這台存著的（沒傳的、離線副本）丟掉，回首頁說原因
		const goneHome = (why: (name: string) => string) => () => {
			const name = this.#editor.session.flow?.name ?? '';
			cloud.forget();
			void store.dropCopy(id);
			this.#editor.session.open(null);
			this.#revoked = joinSentences([why(name), m.file_copy_dropped()]);
		};
		const revoked = goneHome(revokedText);
		// 被收回時還有沒傳的：先擋住列出來，按「知道了」才丟掉、回首頁
		cloud.onrevoked = () => {
			const rows = cloud.unsentRows;
			if (rows.length) this.#lost = { rows, then: revoked };
			else revoked();
		};
		// 我是擁有者：是我自己在另一個分頁、另一台裝置刪的（#436 U145）
		const byYou = () => cloud.role === 'owner';
		const deleted = goneHome((name) => deletedText(name, byYou()));
		// 被刪掉時還有沒傳的：一樣先擋住列出來（框寫被刪掉了）
		cloud.ondeleted = () => {
			const rows = cloud.unsentRows;
			if (rows.length) this.#lost = { rows, then: deleted, deleted: this.#editor.session.flow?.name ?? '', byYou: byYou() };
			else deleted();
		};
		// 伺服器說我沒登入了（B15）：跟首頁一樣清掉登入狀態，開著的這支留著（只能看、能記），提示說原因（練習頁有自己那一條）
		cloud.onsignedout = async () => {
			await this.#editor.home.signedOut();
			if (this.cloud === cloud && !this.#editor.session.practicing()) this.#editor.session.notice = this.#editor.home.signedOutWhy;
		};
		// 換別人登入了、本人連回來了（#447）：首頁重問登入的是誰（回首頁時列對的人的、記下對的人），這台存的不清
		cloud.onswitched = () => void this.#editor.home.load();
		// 從離線副本打開的：連上了就換成最新的
		// 換上之前再問一次還開著這支（等的時候回首頁了就不換）
		const stillOpen = () => this.cloud === cloud;
		cloud.onback = () => {
			if (this.#source.kind === 'offline' && this.cloud === cloud) void this.openCloud(id, true, stillOpen);
		};
		// 斷線連回來才知道有新版、或伺服器回答前改了（#368）：照樣換成最新的（換上的那支打招呼也被擋，但沒斷過線、沒有沒送的步，不會再換）
		cloud.onstale = async (lost) => {
			if (this.cloud !== cloud) return;
			await this.openCloud(id, true, stillOpen);
			// 換上了才說（等的時候回首頁、開了別的就不說）
			const now = this.#source;
			if (lost && 'steps' in now && now.id === id && now.steps !== cloud) this.#editor.session.notice = (lost === 1 ? m.cloud_replaced_lost_one : m.cloud_replaced_lost)({ count: lost });
		};
		await this.#keepCopy(
			copy ?? { ...copyOf(found, flow.name), savedAt: Date.now(), openedAt: 0 },
			copy || sameAudio ? undefined : audio,
			stillOpen
		);
		if (sameAudio) this.#copyAudioIds = Object.keys(audio).sort().join();
	}

	/** 離線副本存進這台（打開時、開著時換成最新的）時，存的那幾個音樂檔：換了才再存音樂。 */
	#copyAudioIds = '';
	/** 開著時換成最新的：停手 1 秒才存。 */
	#copyTimer: ReturnType<typeof setTimeout> | undefined;

	/**
	 * 存一份離線副本（這次打開：最近打開的時間換成現在），再刪掉超過 5 支的（有沒傳紀錄的不刪）。
	 * still：讀完這台的離線副本後還開著它（剛打開就被收回、被刪掉回首頁時，刪掉的那份不再存回來）。
	 */
	async #keepCopy(copy: OfflineCopy, audio: AudioBytes | undefined, still: () => boolean) {
		const store = this.#editor.adapters.offline;
		const copies = await store.copies();
		if (!still()) return;
		const openedAt = Math.max(Date.now(), ...copies.filter((c) => c.flowId !== copy.flowId).map((c) => c.openedAt + 1));
		await store.saveCopy({ ...copy, openedAt }, audio);
		if (audio) this.#copyAudioIds = Object.keys(audio).sort().join();
		const all = [...copies.filter((c) => c.flowId !== copy.flowId), { ...copy, openedAt }];
		for (const drop of copiesToDrop(all, await store.unsent())) await store.dropCopy(drop);
	}

	/** 開著的雲端流程改了（自己、別人的改動、紀錄）：停手 1 秒後把離線副本換成現在的樣子。 */
	#saveCopyLater() {
		clearTimeout(this.#copyTimer);
		if (!this.cloud) return;
		this.#copyTimer = setTimeout(() => void this.#saveCopyNow(), DRAFT_DELAY_MS);
	}

	/**
	 * 離線副本換成現在的樣子：只在連著、沒有還沒送到的步時（不然記的第幾步對不上）；這台還沒傳的紀錄不放進去（另外存）。
	 * 已經被擠掉的不再放回來。
	 */
	async #saveCopyNow() {
		const { session, adapters, music } = this.#editor;
		const source = this.#source;
		if (source.kind !== 'cloud' || !session.flow || source.steps.offline || source.steps.unsent) return;
		const { id, steps: cloud } = source;
		const old = (await adapters.offline.copies()).find((c) => c.flowId === id);
		if (!old || this.cloud !== cloud) return;
		const { flow, records } = takeRecords(session.flow);
		const unsent = new Set(cloud.unsentIds);
		const by = cloud.practice.recordedBy;
		const audioIds = flow.audio.map((a) => a.id).sort().join();
		const audio = audioIds !== this.#copyAudioIds ? music.bytes(flow) : undefined;
		await adapters.offline.saveCopy(
			{
				...old,
				name: flow.name,
				savedAt: Date.now(),
				role: cloud.role,
				step: cloud.seen,
				flow,
				records: records
					.filter((r) => !unsent.has(r.attempt.id))
					.map((r) => ({ ...r, by: by[r.attempt.id] || null, mine: !(r.attempt.id in by) }))
			},
			audio
		);
		if (audio) this.#copyAudioIds = audioIds;
	}

	/** 最後一次用分享連結打開（openLink）：還在讀就換了連結，前一次讀到的不用。 */
	#linkRun = {};

	/**
	 * 用分享連結打開（網址 #share=…）：已經登入、有權限的人照自己的權限打開（跟從首頁點的一樣）；
	 * 沒有權限的只拿到編排（沒有紀錄），只能看：不連房間、沒有草稿。連結關了、換了，首頁說打不開。
	 * 還在讀就換了另一條連結：這條讀到的（流程、打不開）都不用，只開最後那條（codex 審查）。
	 */
	async openLink(token: string) {
		const server = this.#editor.adapters.server;
		const run = (this.#linkRun = {});
		const stale = () => this.#linkRun !== run;
		// 上一條連結打不開的錯誤不留著（同一個分頁換了連結，#436）
		this.#openError = '';
		let found;
		try {
			found = await server.linkedFlow(token);
		} catch (e) {
			if (!stale()) this.#openError = cloudFailText(e, m.file_link_unreachable());
			return;
		}
		if (stale()) return;
		if (!found) {
			this.#openError = m.file_link_dead();
			return;
		}
		if (found.role) return this.openCloud(found.id, false, () => !stale());
		const flow = found.flow as Flow;
		const music = await this.#editor.readMusic(await this.#cloudAudio(flow, (audioId) => server.linkAudioBytes(token, audioId)));
		if (stale()) return;
		this.#start(flow, 'cloud', newDraftId(), music);
		this.#source = { kind: 'link', id: found.id, openedAt: Date.now() };
		this.#rememberLast();
		this.#editor.session.readOnly = m.cloud_only_view();
	}

	/**
	 * 被收回、流程被刪了時還沒傳的（#260）：擋住畫面的框列出來；按「知道了」（lostKnown）才丟掉、回首頁。沒有是 null。
	 * deleted：流程被擁有者刪了（那支的名字，框寫被刪掉了）；被收回是 undefined。byYou：擁有者就是我（在另一個分頁刪的，#436）。
	 */
	#lost = $state.raw<{ rows: DroppedRecord[]; then: () => void; deleted?: string; byYou?: boolean } | null>(null);
	get lost(): { rows: DroppedRecord[]; deleted?: string; byYou?: boolean } | null {
		const lost = this.#lost;
		return lost && { rows: lost.rows, deleted: lost.deleted, byYou: lost.byYou };
	}
	/** 被收回的框按「知道了」：沒傳的丟掉，回首頁。 */
	lostKnown() {
		const then = this.#lost?.then;
		this.#lost = null;
		then?.();
	}

	/**
	 * 首頁連上網路、拿到雲端流程的清單（cloudIds：我還打得開的）：不在裡面的（被收回、被刪掉）離線副本刪掉（#261），
	 * 首頁最上面黃的那條說哪幾支（deletedIds 裡的是被擁有者刪掉的，寫被刪掉了）。
	 * 還有紀錄沒傳的照 #260 先擋住列出來，按「知道了」才刪（一支一支來）。
	 */
	async dropGoneCopies(cloudIds: string[], deletedIds: string[] = []) {
		const store = this.#editor.adapters.offline;
		const open = new Set(cloudIds);
		const gone = (await store.copies()).filter((c) => !open.has(c.flowId));
		if (!gone.length) return;
		const unsent = await myUnsent(store, await this.#editor.home.myId());
		const names: string[] = [];
		const queue: { rows: DroppedRecord[]; then: () => void }[] = [];
		const next = () => {
			const lost = queue.shift();
			if (lost) this.#lost = lost;
		};
		const deleted = new Set(deletedIds);
		const tell = (name: string, flowId: string, byYou: boolean) => {
			names.push(deleted.has(flowId) ? deletedText(name, byYou) : revokedText(name));
			this.#revoked = joinSentences([...names, m.file_copy_dropped()]);
		};
		for (const c of gone) {
			const u = unsent.find((x) => x.flowId === c.flowId);
			if (u && unsentCount(u) > 0) {
				queue.push({
					rows: u.records.map((r) => r.row),
					then: () => {
						void store.saveUnsent({ ...u, records: [], amends: [], dropped: [] });
						void store.dropCopy(c.flowId);
						tell(c.name, c.flowId, c.role === 'owner');
						next();
					},
					...(deleted.has(c.flowId) && { deleted: c.name, byYou: c.role === 'owner' })
				});
			} else {
				await store.dropCopy(c.flowId);
				tell(c.name, c.flowId, c.role === 'owner');
			}
		}
		next();
	}

	/**
	 * 打開時伺服器說被擁有者刪了（410，#437）：首頁清單拿掉那支；這台有離線副本照 dropGoneCopies 刪掉、說被刪了
	 * （還有沒傳的先擋住列出來）；沒有離線副本就直接說。不知道名字（不在清單裡）照舊寫打不開了。
	 */
	async #deletedOnOpen(id: string) {
		const store = this.#editor.adapters.offline;
		// 在「我的流程」裡：是我自己在另一個分頁、另一台裝置刪的（#436 U145）
		const byYou = !!this.#editor.home.myFlows?.mine.some((c) => c.id === id);
		const name = this.#editor.home.forget(id);
		const copies = await store.copies();
		if (copies.some((c) => c.flowId === id)) {
			await this.dropGoneCopies(
				copies.map((c) => c.flowId).filter((f) => f !== id),
				[id]
			);
		} else if (name) this.#revoked = deletedText(name, byYou);
		else this.#openError = m.file_cloud_gone();
	}

	/** 被收回、被刪掉回首頁時，首頁最上面黃的那條（「你已經不能打開「…」。」）；沒有是空字串。 */
	#revoked = $state('');
	get revoked(): string {
		return this.#revoked;
	}
	/** 黃條右邊的 ×。 */
	dismissRevoked() {
		this.#revoked = '';
	}

	/** 分享對話框的「離開這支流程」（確認過了）：伺服器拿掉我的權限，回首頁。連不上伺服器丟錯。 */
	async leaveCloud() {
		const id = this.cloudId;
		const cloud = this.cloud;
		if (!id || !cloud) return;
		// 自己離開的：房間說「被收回」時直接回首頁，不寫「你已經不能打開」
		const revoked = cloud.onrevoked;
		cloud.onrevoked = () => this.#editor.session.open(null);
		// 自己離開的：這台的離線副本先刪（#261），回首頁時才不當作被收回寫黃條；沒離開成，下次打開會再留一份
		await this.#editor.adapters.offline.dropCopy(id);
		try {
			await this.#editor.adapters.server.leave(id);
		} catch (e) {
			cloud.onrevoked = revoked;
			throw e;
		}
		if (this.cloudId === id) this.#editor.session.open(null);
	}

	/** 分享對話框的「刪掉這支流程」（擁有者，確認過了，#252）：伺服器刪掉，回首頁。連不上伺服器丟錯。 */
	async deleteCloud() {
		const id = this.cloudId;
		const cloud = this.cloud;
		if (!id || !cloud) return;
		// 自己刪的：房間說「被刪掉了」時直接回首頁，不寫黃條
		const deleted = cloud.ondeleted;
		cloud.ondeleted = () => this.#editor.session.open(null);
		// 自己刪的：這台的離線副本先刪（#261），理由同上
		await this.#editor.adapters.offline.dropCopy(id);
		try {
			await this.#editor.adapters.server.deleteFlow(id);
		} catch (e) {
			cloud.ondeleted = deleted;
			throw e;
		}
		if (this.cloudId === id) this.#editor.session.open(null);
	}

	/**
	 * 本機流程「☁ 傳上雲端」（#259，登入時）：搬過去。有音樂檔超過 60 MB 先擋（跳框，tooBig）；
	 * 送流程（帶紀錄），伺服器檢查整支流程、建一支新的雲端流程，再把音樂檔一個一個傳上去。
	 * 傳好打開雲端那支、丟掉這台的草稿（資料夾裡的流程檔不動；沒存過流程檔的不提流程檔，#436）。音樂沒傳上去就把建好的那支刪掉，還是本機流程。
	 * 傳的時候又改了、換了流程：雲端那支留著，開著的不換、草稿不丟，說一聲（UPLOAD_CHANGED）。
	 */
	async upload() {
		const { session, adapters, music } = this.#editor;
		if (!session.flow || this.#source.kind !== 'local' || this.#uploading) return;
		adapters.pendingInput.flush();
		const flow = session.flow;
		const draftId = this.#draftId;
		const hadFile = this.#onDisk;
		const audio = music.bytes(flow);
		const big = flow.audio.find((a) => (audio[a.id]?.length ?? 0) > MAX_CLOUD_AUDIO_BYTES);
		if (big) return void (this.#tooBig = tooBig(flow, big.id, audio[big.id].length));
		const server = adapters.server;
		this.#uploading = true;
		session.notice = m.file_uploading();
		let id: string | null = null;
		try {
			const made = await server.uploadFlow({ formatVersion: FORMAT_VERSION, flow });
			if ('message' in made) return void (session.notice = m.file_upload_refused({ reason: reasonText(made) }));
			id = made.id;
			for (const ref of flow.audio) {
				if (!audio[ref.id]) continue;
				const file = new File([audio[ref.id] as Uint8Array<ArrayBuffer>], ref.file);
				if ((await server.uploadAudio(id, ref.id, file)) === 'tooBig') {
					session.notice = '';
					this.#tooBig = tooBig(flow, ref.id, file.size);
					return void server.deleteFlow(id).catch(() => {});
				}
			}
		} catch (e) {
			this.#signOutIf401(e);
			session.notice = cloudFailText(e, m.file_upload_unreachable());
			if (id) void server.deleteFlow(id).catch(() => {});
			return;
		} finally {
			this.#uploading = false;
		}
		// 打開雲端那支要等：那時候在欄位裡打的字也算改了（先送出；輸入法還在選字送不出去，也算改了）
		const unchanged = () => {
			adapters.pendingInput.flush();
			return !adapters.pendingInput.pending && this.#editor.session.flow === flow && this.#draftId === draftId;
		};
		if (!unchanged()) return void (session.notice = m.file_upload_changed());
		await this.openCloud(id, false, unchanged);
		if (this.cloudId !== id) {
			session.notice = unchanged() ? m.file_uploaded_not_opened() : m.file_upload_changed();
			return;
		}
		this.#clearDraft(draftId);
		session.notice = hadFile ? m.file_uploaded() : m.file_uploaded_no_file();
	}

	/** 傳上雲端時太大的音樂檔（跳框）；沒有是 null。 */
	get tooBig(): AudioTooBig | null {
		return this.#tooBig;
	}
	/** 太大的框按「知道了」。 */
	dismissTooBig() {
		this.#tooBig = null;
	}

	/**
	 * 雲端流程「⤓ 下載」（#259，擁有者、編輯者）：跟伺服器拿流程和紀錄，加上手上的音樂，包成流程檔存下來（每次一個新檔）。
	 * 手上沒有的音樂檔（別人換的）跟雲端拿；雲端上沒有的不放，拿不到（連不上）就不存。
	 * 帶紀錄、不帶記的人；擁有者、權限、分享連結本來就不在流程裡。下載的那份跟雲端流程不再有關係。
	 */
	async download() {
		const { session, adapters, music } = this.#editor;
		const id = this.cloudId;
		// 下載只有雲端流程有，權限決定，跟登入沒關係（signedIn 只影響本機流程的傳上雲端、「這台」）
		const signedIn = true;
		if (!id || !this.can(signedIn).download.ok || !session.flow) return;
		const fileName = flowFileName(session.flow.name);
		let found;
		try {
			found = await adapters.server.cloudFlow(id);
		} catch (e) {
			this.#signOutIf401(e);
			return void (session.notice = cloudFailText(e, m.file_download_unreachable()));
		}
		// 被刪了（410）、不再分享給我（404）：不是連不上（#435）
		if (!found || found === 'deleted') return void (session.notice = m.file_download_gone());
		const records = found.records.map((r) => ({ actionId: r.actionId, attempt: r.attempt as Attempt }));
		const flow = putRecords(found.flow as Flow, records);
		const audio = { ...music.bytes(flow) };
		try {
			for (const a of flow.audio) {
				if (audio[a.id]) continue;
				const bytes = await adapters.server.audioBytes(id, a.id);
				if (bytes) audio[a.id] = bytes;
			}
		} catch (e) {
			this.#signOutIf401(e);
			return void (session.notice = cloudFailText(e, m.file_download_unreachable()));
		}
		try {
			const outcome = await adapters.download(writeFlowFile(flow, audio), fileName);
			// App 裡寫殼存成的檔名（.cheer、存檔畫面裡可能改了名字，#385）
			if (typeof outcome === 'object') session.notice = savedText('saved', outcome.savedAs, false, false, false);
			else if (outcome !== 'cancelled') session.notice = savedText(outcome, fileName, false, false, false);
		} catch {
			session.notice = m.file_download_failed();
		}
	}

	/** 雲端流程用到的音樂檔，從雲端拿下來（#249；get 拿一個）。雲端上沒有、拿不到的不放：那段標「找不到音樂」。 */
	async #cloudAudio(flow: Flow, get: (audioId: string) => Promise<Uint8Array | null>): Promise<AudioBytes> {
		const audio: AudioBytes = {};
		await Promise.all(
			flow.audio.map(async (a) => {
				const bytes = await get(a.id).catch(() => null);
				if (bytes) audio[a.id] = bytes;
			})
		);
		return audio;
	}

	/** 上方列「新建」：回到首頁（新建流程的畫面）。改過沒存的先問存不存（#leave）。 */
	startNew() {
		this.#leave('new', () => this.#editor.session.open(null));
	}

	/**
	 * 「回首頁」（選單、雲端流程的上方列、窄螢幕）：改過沒存的留在草稿裡，首頁的最近的流程寫「還沒存」，不問（U10）；
	 * 只有草稿裡也沒有的（表單裡打了還沒送出的字、還沒回答的確認、全上表改過的格子）才先問（#leave）。
	 */
	leaveToHome() {
		this.#leave('home', () => this.#editor.session.open(null));
	}

	/**
	 * 離開這支流程（回首頁、新建、開別的流程檔；重新整理見 pageHidden、connect）：要不要問、草稿留不留只寫在這裡。
	 * 有會不見的（#losing）就先問，確定才做（then）。開別的流程檔是選好、讀得開才走到這裡（U135）。
	 * 新建、開檔問了按「不存了」：改過沒存的修改不要了，這支的草稿跟著丟掉（重新整理不會又列出來；只丟這支的）。
	 * 其他（沒改過、回首頁、先存檔存好了、只丟掉打了沒送出的字）：這支留在草稿裡，換掉之前現在就寫，
	 * 不等停手 1 秒（首頁的最近的流程有它：剛建好沒改就按新建也一樣，U61）。
	 * 全上表改過格子（session.practiceLeave，不在草稿裡）：回首頁也先問那一句，丟掉才往下（新建、開檔接著問存不存，#445）；
	 * asked：答應丟掉的那張，表還沒收掉也不再問。
	 */
	#leave(how: Leave, then: () => void, asked: PracticeLeave | null = null) {
		const grid = this.#editor.session.practiceLeave;
		if (grid && grid !== asked) {
			// 表問的時候開檔拿著的鎖不放（#444）：答了才放，丟掉的接著問存不存、換流程，都還拿著
			const asking = {};
			this.#gridAsking = asking;
			const answered = () => {
				if (this.#gridAsking === asking) this.#gridAsking = null;
			};
			return grid(
				() => {
					answered();
					this.#leave(how, then, grid);
					this.#wake();
				},
				() => {
					answered();
					this.#wake();
				}
			);
		}
		const asking = this.#losing(how);
		const go = (discard: boolean) => {
			const session = this.#editor.session;
			if (discard && how !== 'home' && session.unsaved && this.ownsDraft) void this.#dropDraft(this.#draftId);
			// 還在讀草稿（打開時）也照寫改過沒存的：草稿 id 是這支自己的，蓋不到別支；不寫回首頁就丟了（codex 審查）
			else if (this.#draftChecked || (how === 'home' && this.ownsDraft)) {
				// 回首頁不問（U10）：改過沒存的、剛新建不在檔案裡的只留在草稿裡，等寫進去才走（codex 審查）
				if (how === 'home' && this.ownsDraft) return void this.#homeAfterDraft(then);
				void this.#saveDraftNow();
			}
			then();
		};
		if (asking) this.#ask({ ...asking, then: go });
		else go(false);
	}

	/**
	 * 回首頁時改過沒存的：編輯器先凍住（savingHome，頁面擋掉點、按鍵、復原、存檔、選單），寫草稿，寫好了才回首頁（then）。
	 * 寫不進去、10 秒還沒寫完：解開、留在原處、說一聲。凍住時點、按鍵都擋掉，但按回首頁前就按著的拖曳放開了還是會改流程：
	 * 寫好時流程變了就再寫一次（還是凍著、一樣 10 秒內），寫好的是現在的樣子才回首頁（codex 審查）。
	 */
	async #homeAfterDraft(then: () => void) {
		const session = this.#editor.session;
		const id = this.#draftId;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const late = new Promise<boolean>((done) => (timer = setTimeout(() => done(false), HOME_SAVE_TIMEOUT_MS)));
		this.#savingHome = true;
		// 寫草稿當場出錯（ZIP 寫不出來）也算寫不進去，不能一直凍住（codex 審查）
		let ok = false;
		try {
			let flow;
			do {
				flow = session.flow;
				ok = await Promise.race([this.#saveDraftNow(), late]);
			} while (ok && session.flow && session.flow !== flow);
		} catch {
			ok = false;
		} finally {
			clearTimeout(timer);
			this.#savingHome = false;
		}
		// 沒寫進去（10 秒沒寫完的可能一直卡著）：不知道草稿裡有什麼了，再按回首頁重新寫，不再等這一次（codex 審查）
		if (!ok) this.#forgetDraft(id);
		// 等的時候殼交來別的檔、換了別支：不是這次回首頁的事了
		if (!session.flow || this.#draftId !== id) return;
		if (ok) then();
		else session.notice = m.file_draft_home_failed();
	}

	/** 回首頁正在等草稿寫好：頁面把編輯器凍住、寫「存檔中…」。 */
	get savingHome(): boolean {
		return this.#savingHome;
	}

	/**
	 * 離開這支流程（how）會不見、要先問的；沒有是 null。欄位裡打了還沒送出的字先送出（跟點按鈕讓欄位失去焦點一樣，B25）。
	 * changes：改過沒存的修改、還在等回答的確認（新建、開檔才算；回首頁時修改留在草稿裡）。
	 * typed：草稿裡也沒有的：表單（加隊員、新動作）裡打了還沒送出的字、輸入法還在選字送不出去的；回首頁時還沒回答的確認也算。
	 */
	#losing(how: Leave): Omit<Asking, 'then'> | null {
		const { session, adapters } = this.#editor;
		if (!session.flow) return null;
		adapters.pendingInput.flush();
		const changes = how !== 'home' && session.unsavedOrAsking;
		const typed = adapters.pendingInput.pending || adapters.pendingInput.unsentForm || (how === 'home' && session.questionOpen);
		return changes || typed ? { open: how === 'open', changes, typed } : null;
	}

	/**
	 * 換成另一支流程（新建、開檔、救回草稿）。選取、提示由 session 清掉。
	 * draftId：這支流程的草稿 id。music：這支流程的音樂檔庫（開檔、救回草稿時解碼好的；沒給是空的）。
	 */
	#start(
		flow: Flow,
		from: 'file' | 'draft' | 'new' | 'cloud',
		draftId: string,
		music?: MusicLibrary,
		saver: FileSaver | null = null,
		switching = true
	) {
		const editor = this.#editor;
		// 換上了別支（例：選檔畫面選到的）：還在問的「丟掉修改」是問上一支的，收掉（交來的檔不卡在排隊）
		if (this.#asking) this.#ask(null);
		// 剛建好的不算未存（沒改過就換別的不用問），但不在檔案裡，照樣存草稿
		// 草稿 id 先換：session 換流程時就跟別的分頁說正在編的是這支
		this.#draftId = draftId;
		// 先收掉上一支的雲端：session 換上、通知頁面（onswap）時，頁面看到的不是上一支的雲端
		this.#closeCloud();
		// 從離線副本換成最新的（同一支流程，switching = false）：頁面不重開練習畫面、對話框
		editor.session.open(flow, from !== 'draft', switching);
		editor.actionDraft.restart();
		this.#onDisk = from === 'file';
		this.#fileBytes = null;
		editor.adapters.pendingInput.settle();
		this.#saver = saver;
		this.#rememberTarget();
		editor.switchMusic(music);
		this.#openError = '';
		this.#revoked = '';
		// 還沒有隊員的流程先開名單，有人了才開動作
		editor.inspectorTab = flow.members.length ? 'action' : 'members';
	}

	// ---------- 缺音樂的提示 ----------

	/** 現在的提示是「有段找不到音樂」那一則（開檔、存檔時給的）：記下來，缺的音樂都補好了就收掉。 */
	#noteMissing() {
		this.#missingNotice = this.#editor.session.notice;
		this.#dropMissingNotice();
	}

	/** 流程換了（session 叫：選了音樂檔、刪了段、復原…）：「有段找不到音樂」的提示還在、缺的音樂都沒了，就收掉它。 */
	#dropMissingNotice() {
		const { session, music } = this.#editor;
		if (this.#missingNotice && session.notice === this.#missingNotice && !music.missingSegmentIds.length) {
			session.notice = '';
		}
	}

	// ---------- 沒存先問 ----------

	/** 「還沒存」的問題開著：等教練回答先存檔、丟掉、取消（answer）。 */
	get asking(): boolean {
		return this.#asking !== null;
	}

	/** 問的是要開別的流程檔（不是新建、回首頁）。 */
	get askingToOpen(): boolean {
		return !!this.#asking?.open;
	}

	/** 問的有改過沒存的修改（可以「先存檔」）；沒有就只是打了還沒送出的字、還沒回答的確認。 */
	get askingChanges(): boolean {
		return !!this.#asking?.changes;
	}

	/** 問的有打了還沒送出的字（或回首頁時還沒回答的確認）：換了就不見。 */
	get askingTyped(): boolean {
		return !!this.#asking?.typed;
	}

	/**
	 * 回答「還沒存」：丟掉就接著換流程；取消就留著；先存檔要存好了（沒有未存的修改）才接著換，
	 * 在存檔視窗按取消或存失敗，就留在問的畫面。
	 * 還有問題等教練回答（例：改名後還沒選保留或清掉）時先存檔不存也不換：存了也沒有那個修改，換掉就不見了；收掉這個問題，提示先回答。
	 */
	async answer(choice: 'save' | 'discard' | 'cancel') {
		const asking = this.#asking;
		if (!asking) return;
		if (choice === 'cancel') {
			this.#ask(null);
			return;
		}
		if (choice === 'save') {
			// 只有打了沒送出的字：沒有「先存檔」
			if (!asking.changes) return;
			if (this.#editor.session.questionOpen) {
				this.#ask(null);
				this.#editor.session.notice = m.file_unanswered();
				return;
			}
			await this.save();
			if (this.#editor.session.unsaved || !this.#asking) return;
		}
		this.#ask(null);
		asking.then(choice === 'discard');
	}

	/** 換上（或收掉）「還沒存」那題：在等上一題問完的接著做。 */
	#ask(next: Asking | null) {
		this.#asking = next;
		this.#wake();
	}

	/** 叫醒在等問完的：各自再看一次還有沒有在問。 */
	#wake() {
		for (const done of this.#askedWaiters.splice(0)) done();
	}

	/** 「還沒存」那題、全上表那題（#445）都問完了（沒在問就是現在）。 */
	async #asked(): Promise<void> {
		while (this.#asking || this.#gridAsking) await new Promise<void>((done) => this.#askedWaiters.push(done));
	}

	/** 開檔時那個檔有改過沒存的草稿：問教練的那支流程（名字、草稿什麼時候存的）。沒在問是 null。 */
	get draftAsk(): DraftAsk | null {
		const ask = this.#draftAsk;
		return ask && { name: ask.name, savedAt: ask.savedAt };
	}

	/** 回答「有改過沒存的草稿」：draft＝救回修改（開草稿）；file＝用檔案（草稿換成檔案，修改丟掉）；cancel＝都不開。 */
	answerDraft(choice: DraftChoice) {
		this.#draftAsk?.resolve(choice);
	}

	// ---------- 草稿 ----------

	/** 首頁列的最近的流程：有草稿的那幾支，最近的在前。 */
	get recent(): RecentFlow[] {
		return this.#recent;
	}

	/** 改過沒存的草稿超過 5 支時，是幾支（首頁提醒教練自己丟）；沒超過是 0。 */
	get unsavedOverLimit(): number {
		const n = this.#recent.filter((f) => f.unsaved).length;
		return n > MAX_DRAFTS ? n : 0;
	}

	/**
	 * 打開最近的流程裡的一支：有沒存的修改的，跟救回草稿一樣（還算未存，不在檔案裡）；沒改過的，跟開那個檔一樣。
	 * 另一個分頁正在編它就不開，首頁說原因。
	 */
	async openRecent(id: string) {
		if (!(await this.#openDraft(id))) this.#openError = m.file_draft_unreadable();
	}

	/** 打開一份草稿（openRecent 那樣）；草稿沒了、打不開回 false。 */
	async #openDraft(id: string, musicLater = false): Promise<boolean> {
		// 瀏覽器有鎖：先拿再讀。讀了才拿，讀的時候那邊改了、離開了，拿得到鎖卻開了讀到的舊的（codex 審查）
		const free = !this.#channel?.locks || (await this.#take(id)) !== 'busy';
		let draft = null;
		try {
			draft = await this.#editor.adapters.draftStore.load(id);
		} catch {
			// 讀不到就當作沒有
		}
		if (!draft) {
			this.#letGo(id);
			return false;
		}
		// 音樂另外存的放回去（跟檔案一樣的草稿是整包存的，位元組不變）
		const bytes = withMusic(draft.bytes, draft.music);
		const r = readFlowFile(bytes);
		if (r.kind !== 'ok') {
			this.#letGo(id);
			return false;
		}
		const unchanged = isFileDraftId(bytes, id);
		// 讀的時候沒拿著鎖：讀到的可能是舊的，不開（之後才放開的也一樣）
		if (!free) {
			this.#openError = m.file_cannot_open({ name: unchanged ? flowFileName(r.flow.name) : r.flow.name, reason: m.file_other_tab() });
			return true;
		}
		this.#knowDraft(draft, unchanged ? null : r.flow);
		// App 裡記著存到哪（#385）：存檔照樣蓋回那個檔
		const target = loadSaveTarget(id);
		await this.#openBytes(bytes, unchanged ? flowFileName(r.flow.name) : null, target ? this.#editor.adapters.createSaver(target) : null, id, undefined, r, musicLater);
		return true;
	}

	/**
	 * 記下上次那支（#378）：開著本機流程、雲端流程（含離線副本，#383）就是它，在首頁、分享連結（沒有權限）就清掉。
	 * 打開、離開流程時就記（不只切到背景）：殼每次重新載入（在首頁換上新網頁 #393、退回舊網頁）都照這個開，要跟教練在哪一樣。
	 */
	#rememberLast() {
		if (host().shell.can(SETTINGS_FEATURE)) saveLastFlow(this.#lastFlow());
		// 網頁版：這個分頁正在編的本機流程，重新整理後首頁最上面寫「剛剛在編」（U55）
		else saveTabFlow(this.#editor.session.flow && this.#source.kind === 'local' ? this.#draftId : '');
	}

	/** 網頁版重新整理前這個分頁在編的那支（U55）：還在最近的流程裡、別的分頁沒在編才有；打開了流程、丟掉了就沒有。 */
	get resume(): RecentFlow | null {
		const id = this.#resumeId;
		return (id && this.#recent.find((f) => f.id === id && !f.busy)) || null;
	}

	/** 離開 App 時要記的上次那支：本機流程是草稿 id，雲端流程（含離線副本）是 CLOUD_LAST 加流程 id，在首頁、分享連結是空的。 */
	#lastFlow(): string {
		if (!this.#editor.session.flow) return '';
		const source = this.#source;
		if (source.kind === 'local') return this.#draftId;
		return source.kind === 'link' ? '' : CLOUD_LAST + source.id;
	}

	/**
	 * App 打開時回上次那支雲端流程（#383）：這台有離線副本就先開它（只能看、能記），房間連上了自動換成最新的；
	 * 被收回、被刪掉照房間說的回首頁。沒有離線副本就照現在等伺服器（等的時候先畫首頁，不藏著）；
	 * 等的時候在首頁開了別支（新建、開檔）：不換回上次那支，留在教練選的那支；又回首頁了也不換、打不開也不說。
	 * 首頁畫出來了就開始自動存（這條路不讀草稿）：伺服器很久才回答，等的時候建的那支也當下進草稿。
	 */
	async #reopenCloud(id: string) {
		const copy = (await this.#editor.adapters.offline.copies()).find((c) => c.flowId === id);
		if (copy) return this.openCloud(id, false, () => true, copy);
		this.#reopening = false;
		this.#draftChecked = true;
		// 每次開流程都換草稿 id：id 沒變就是等的時候什麼都沒開過
		const draftId = this.#draftId;
		await this.openCloud(id, false, () => !this.#editor.session.flow && this.#draftId === draftId);
	}

	/**
	 * 打開殼收著的流程檔（從「檔案」、分享選單交給 App 的，#384）：照開檔的規則（拆兩層、錯誤訊息、有沒存的修改先問）；
	 * 開著的雲端流程還有沒送到的步就不開，說送到了再打開。
	 * 殼不會、沒有檔回 false。拿到了就不再藏著首頁：開檔可能要先問（有沒存的修改、那個檔有改過的草稿），問的框要看得到。
	 */
	async #openHandedFile(): Promise<boolean> {
		if (!host().shell.can(OPEN_FILE_FEATURE)) return false;
		// 殼還在讀（例：iCloud 下載中）就算在開了：殼交出去就不留著，這時換新網頁要再交一次
		this.#handingFile = true;
		try {
			return await this.#takeHandedFile();
		} finally {
			this.#handingFile = false;
		}
	}

	/** 跟殼拿交來的檔、打開（#openHandedFile）。 */
	async #takeHandedFile(): Promise<boolean> {
		let handed;
		try {
			handed = await takeOpenedFile(host().shell);
		} catch {
			// 殼讀不到交來的檔：說打不開，不當作沒交檔（App 剛打開時不改開上次那支）
			this.#reopening = false;
			if (this.#editor.session.flow) this.#editor.session.notice = m.file_handed_unreadable();
			else this.#openError = m.file_handed_unreadable();
			return true;
		}
		if (!handed) return false;
		const { file, target } = handed;
		this.#reopening = false;
		// 拿到檔時、換流程前（解碼音樂要等一下）各看一次：沒按鈕讓欄位失去焦點，打了還沒送出的字先送出（之後照「開別支」先問）；
		// 開著的雲端流程還有沒送到的步：換掉就不見了（回首頁會先問，這裡沒有那個框），先不開，送到了再點一次。
		// 全上表改過格子還開著（解碼時才改的也算）：跟切頁一樣先問，丟掉才從頭開（按取消就不開）；left：答應丟掉的那張，那張不再問（又開了別張照樣問）
		type Guard = (go: () => void) => void;
		const blocked = (left: Guard | null) => {
			const { session, adapters } = this.#editor;
			if (session.flow) adapters.pendingInput.flush();
			const unsent = this.cloud?.unsent ?? 0;
			if (unsent) session.notice = (unsent === 1 ? m.file_open_after_unsent_one : m.file_open_after_unsent)({ n: unsent, name: file.name });
			if (unsent > 0) return true;
			const leave = session.practiceLeave;
			if (!leave || leave === left) return false;
			leave(() => void open(leave));
			return true;
		};
		// 「檔案」點的原檔：存檔蓋回它（#385）
		const open = async (left: Guard | null) => {
			const saver = target ? this.#editor.adapters.createSaver(target) : null;
			await this.#openBytes(new Uint8Array(await file.arrayBuffer()), file.name, saver, undefined, () => blocked(left));
		};
		if (blocked(null)) return true;
		await open(null);
		// 要先問「還沒存」：問完了才拿下一個交來的檔，不換掉還在問的這一題
		await this.#asked();
		return true;
	}

	/** 正在開殼交來的檔（還在解碼、還在問救回修改或丟掉修改）：不在這時換新網頁，不然要再交一次。 */
	get handingFile(): boolean {
		return this.#handingFile;
	}

	/** App 打開時正在回上次那支（還沒開好、還沒確定不見了）。 */
	get reopening(): boolean {
		return this.#reopening;
	}

	/**
	 * 丟掉最近的流程裡的一支（頁面先問過教練了）：先看別的分頁有沒有在編它（#claim：鎖和頻道都看），有就不丟，標成正在編（busy）。
	 * 沒人在編：先從清單拿掉、還能復原（undoDiscard），草稿等 finishDiscard 才真的刪（U63）；上一支還能復原的這時就真的刪。
	 */
	async discardRecent(id: string): Promise<'dropped' | 'busy' | 'failed'> {
		await this.finishDiscard();
		if (this.#discarded) return 'failed';
		const name = this.#recent.find((f) => f.id === id)?.name ?? '';
		const d: Discarded = { id, name };
		let claim = await this.#claim(id);
		const discards = this.#editor.adapters.draftStore.discards;
		try {
			if (claim === 'free' && discards && this.#channel?.locks) {
				// 復原期間只拿另外這把鎖，別的分頁仍可以開流程；關頁或當掉會自動放開。
				if ((await this.#take(undoLock(id))) !== 'free') claim = 'failed';
				else {
					d.token = newDraftId();
					if (!(await discards.mark(id, d.token))) claim = 'failed';
				}
			}
		} catch {
			claim = 'failed';
		} finally {
			this.#letGo(id);
		}
		if (claim !== 'free') {
			if (d.token) this.#letGo(undoLock(id));
			this.#dropNotice(d, claim);
			if (claim === 'busy') this.#recent = this.#recent.map((f) => (f.id === id ? { ...f, busy: true } : f));
			return claim;
		}
		this.#discarded = d;
		this.#recent = this.#recent.filter((f) => f.id !== id);
		return 'dropped';
	}

	/** 復原剛丟掉的那支：列回清單（讀完才回）。 */
	async undoDiscard(): Promise<boolean> {
		const d = this.#discarded;
		if (!d) return false;
		d.keep = true;
		d.keeping ??= this.#keepDiscard(d);
		const kept = await d.keeping;
		d.keeping = undefined;
		return kept;
	}

	async #keepDiscard(d: Discarded): Promise<boolean> {
		if (d.token) {
			const store = this.#editor.adapters.draftStore;
			try {
				if (!(await store.discards!.settle(d.id, d.token, 'keep'))) {
					// 別的分頁重新存過，原本的待刪標記也已經清掉。
					if (!(await store.list()).some((f) => f.id === d.id && !f.discard)) return false;
				}
			} catch {
				return false;
			}
			this.#letGo(undoLock(d.id));
		}
		if (this.#discarded === d) this.#discarded = null;
		await this.#readRecent();
		return true;
	}

	/** 首頁剛丟掉、還能復原的那支（草稿 id、名字）；沒有是 null。真的刪了、復原了就沒有（頁面照這個收掉「復原」）。 */
	get discarded(): { id: string; name: string } | null {
		return this.#discarded;
	}

	/**
	 * 剛丟掉、還能復原的那支真的刪（提示收掉了、又丟了一支、開了流程、分頁藏起來了、頁面拆掉）。這時別的分頁正在編它
	 * （等的時候在那邊打開了）、瀏覽器刪不掉就不刪，列回清單，還在首頁就說為什麼。沒有就什麼都不做。
	 * askOtherTabs = false：分頁要關了；有 Web Locks 照常檢查，來不及由下次首頁接手。舊瀏覽器沿用關頁時直接清除的行為。
	 */
	async finishDiscard(askOtherTabs = true): Promise<void> {
		const d = this.#discarded;
		if (!d) return;
		if (d.keep) {
			await this.undoDiscard();
			return;
		}
		this.#discarded = null;
		await this.#finishDiscard(d, askOtherTabs);
		this.#draftsChanged();
	}

	async #finishDiscard(d: Discarded, askOtherTabs: boolean) {
		const channel = this.#channel;
		const lease = this.#locks.get(undoLock(d.id));
		const claim = askOtherTabs || channel?.locks ? await this.#claim(d.id) : 'free';
		const store = this.#editor.adapters.draftStore;
		try {
			if (d.token) {
				// 關頁已放開復原鎖（或頻道已關），交給新首頁。這個回來太晚的要求不能再刪。
				if (!lease || this.#channel !== channel || this.#locks.get(undoLock(d.id)) !== lease) return;
				if (!(await store.discards!.settle(d.id, d.token, claim === 'free' ? 'remove' : 'keep'))) {
					this.#dropNotice(d, 'failed');
					return;
				}
			} else if (claim === 'free') {
				await store.clear(d.id);
			}
			if (claim === 'free') {
				this.#forgetDraft(d.id);
				saveSaveTarget(d.id, null);
			} else this.#dropNotice(d, claim);
		} catch {
			this.#dropNotice(d, 'failed');
		} finally {
			this.#letGo(d.id);
			if (d.token && this.#locks.get(undoLock(d.id)) === lease) this.#letGo(undoLock(d.id));
		}
	}

	#dropNotice(d: Discarded, reason: 'busy' | 'failed') {
		if (!this.#editor.session.flow) this.#editor.session.notice = (reason === 'busy' ? m.home_drop_busy : m.home_drop_failed)({ name: d.name });
	}

	/** 另一個分頁回答它正在編這支流程（草稿 id）嗎（等一下下，沒人回就是沒有）。 */
	#otherTabEditing(id: string): Promise<boolean> {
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
	 * 能不能打開、丟掉這支流程（草稿 id，#444）：瀏覽器有鎖就拿它，拿到了一直拿著（用完叫 #letGo），別的分頁拿著（正在編，
	 * 睡著了也一樣）就不能。即使拿到了也問只用頻道的舊分頁；瀏覽器拒絕取鎖時可開檔，但不能刪草稿。
	 */
	async #claim(id: string): Promise<Claim> {
		const claim = await this.#take(id);
		if (claim === 'busy' || !(await this.#otherTabEditing(id))) return claim;
		this.#letGo(id);
		return 'busy';
	}

	async #take(id: string): Promise<Claim> {
		const locks = this.#channel?.locks;
		if (!locks || this.#locks.has(id)) return 'free';
		// 同一支正在拿（例：換上一支時 #announce 拿、接著存草稿也要拿）：等那一次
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
	#letGo(id: string) {
		if (this.#editor.session.flow && id === this.#draftId) return;
		const release = this.#locks.get(id);
		if (!release) return;
		release();
		this.#locks.delete(id);
		this.#channel?.post({ kind: 'released', id });
	}

	/**
	 * 打開時讀草稿，列成最近的流程；App 裡記著上次那支就直接開它（#378），不先讀每份草稿列最近的流程（要 1 秒內看到場地）。
	 * 那支不見了（草稿沒了、打不開）就停在首頁，不說錯。讀完了才開始自動存。
	 */
	async #checkDraft(reopen: string | null) {
		const last = this.#reopening ? loadLastFlow() : '';
		if (reopen) await this.openCloud(reopen);
		// 點流程檔打開 App（#384）：開那個檔，不開上次那支。殼不會就不多等一下（網頁版照舊）
		else if (host().shell.can(OPEN_FILE_FEATURE) && (await this.#openHandedFile())) {
			// 開了交來的檔
		}
		else if (last.startsWith(CLOUD_LAST)) await this.#reopenCloud(last.slice(CLOUD_LAST.length));
		else if (last) await this.#openDraft(last, true);
		if (!this.#editor.session.flow) await this.#readRecent(true);
		this.#reopening = false;
		this.#draftChecked = true;
		this.#saveDraftLater();
	}

	/**
	 * 讀最近的流程（在首頁時：打開時、回到首頁、草稿存了或清了）：每份草稿打開看名字（打不開的不列），
	 * 改過沒存的標出來（沒改過的草稿就是那個檔，位元組算出來的 id 跟草稿 id 一樣）。讀不到草稿（例：私密視窗）就當作沒有。
	 * 列好了才看別的分頁有沒有在編（有鎖一次問哪幾支被拿著，沒有就每一支問；不等回答就先列出來；還沒回答前點了，打開時照樣會擋）。
	 */
	async #readRecent(recoverDiscards = false) {
		const read = ++this.#recentRead;
		const store = this.#editor.adapters.draftStore;
		let found: RecentFlow[] = [];
		try {
			const drafts = await Promise.all(newestFirst(await store.list()).map(async (info) => {
				const draft = await store.load(info.id);
				if (!draft || !recoverDiscards || !info.discard || !store.discards) return draft;
				const lock = undoLock(info.id);
				if (this.#locks.has(lock)) return draft;
				const claim = this.#channel?.locks ? await this.#take(lock) : 'failed';
				if (claim === 'busy') return draft; // 另一個分頁還能復原，或正在處理這筆。
				const r = readFlowFile(draft.bytes);
				const d = { id: info.id, name: r.kind === 'ok' ? r.flow.name : '', token: info.discard };
				if (claim === 'free') await this.#finishDiscard(d, true);
				else {
					await store.discards.settle(d.id, d.token, 'keep');
					this.#dropNotice(d, 'failed');
				}
				return store.load(d.id);
			}));
			for (const d of drafts) {
				const r = d && readFlowFile(d.bytes);
				if (!d || !r || r.kind !== 'ok' || d.id === this.#discarded?.id) continue;
				const { flow } = r;
				found.push({
					id: d.id,
					name: flow.name,
					savedAt: d.savedAt,
					unsaved: !draftUnchanged(d.id, d.bytes, flow),
					busy: this.#keptBusy.has(d.id),
					members: flow.members.length,
					seconds: totalSeconds(flow)
				});
			}
		} catch {
			found = [];
		}
		if (read !== this.#recentRead) return;
		this.#recent = found;
		const locks = this.#channel?.locks;
		if (locks) return void this.#markHeld(locks, read);
		for (const f of found) {
			void this.#otherTabEditing(f.id).then((busy) => {
				if (busy && read === this.#recentRead) this.#recent = this.#recent.map((g) => (g.id === f.id ? { ...g, busy } : g));
			});
		}
	}

	/**
	 * 瀏覽器有鎖：一次問哪幾支被別的分頁拿著，首頁那幾列標正在編、其他的不標（#444）。這個分頁自己拿著的不算（打開時正在問的那支）。
	 * read：讀最近的流程的第幾次，之後又讀了就不改。
	 */
	async #markHeld(locks: TabLocks, read = this.#recentRead) {
		const held = await locks.held().catch(() => new Set<string>());
		if (read !== this.#recentRead) return;
		for (const id of this.#locks.keys()) held.delete(id);
		if (this.#recent.some((f) => f.busy !== held.has(f.id))) this.#recent = this.#recent.map((f) => ({ ...f, busy: held.has(f.id) }));
	}

	/**
	 * 編輯時自動存草稿：停手 1 秒才存（不要每一下都存）。剛建好、還沒改的流程也存，重新整理救得回來。
	 * 在檔案裡、沒有未存的修改（存好了、改回原樣）：草稿換回那個檔，首頁的最近的流程打開是沒改過的。
	 * 流程換了（session 叫）、存好了、讀過草稿了都從頭算 1 秒。
	 * 草稿裡還沒有另外存這些音樂（剛開檔、剛存檔後第一次改、舊格式的草稿、換了音樂）：現在就連音樂一起存，
	 * 之後馬上關頁時只要寫流程（B02）。等換流程做完（#start 裡 session 先叫，音樂、在不在檔案裡還是上一支的）才看。
	 */
	#saveDraftLater() {
		clearTimeout(this.#draftTimer);
		this.#draftTimer = undefined;
		if (!this.#draftChecked || !this.#editor.session.flow) return;
		this.#draftTimer = setTimeout(() => this.#saveDraftNow(), DRAFT_DELAY_MS);
		queueMicrotask(() => {
			if (this.#draftTimer !== undefined && this.#musicNotStored()) this.#saveDraftNow();
		});
	}

	/** 這支流程要放在草稿裡，草稿裡另外存的音樂又跟現在的不一樣（要連音樂一起寫）。 */
	#musicNotStored(): boolean {
		const { session, music } = this.#editor;
		const f = session.flow;
		if (!f || this.#source.kind !== 'local' || !this.ownsDraft) return false;
		const stored = this.#stored;
		return !(stored?.id === this.#draftId && stored.music === musicKey(draftMusic(f, music.bytes(f))));
	}

	/**
	 * 現在存草稿（停手 1 秒到了、分頁藏起來了）：只存已經送出的流程。欄位裡打到一半的字不送出（N01）：
	 * 自動存不是教練說「好了」，送出會改流程、多一步復原、還可能跳確認框（Apple NSDocument 自動存也不送出）。
	 */
	#saveDraftNow(): Promise<boolean> {
		const { session, music } = this.#editor;
		clearTimeout(this.#draftTimer);
		this.#draftTimer = undefined;
		const f = session.flow;
		if (!f || this.#source.kind !== 'local') return Promise.resolve(true);
		// 音樂另外存：音樂沒變就只寫流程（幾 KB），關分頁時寫得完（B02）
		if (this.ownsDraft) return this.#saveDraft(writeFlowFile(f, {}), draftMusic(f, music.bytes(f)), f);
		if (this.#fileBytes) return this.#saveDraft(this.#fileBytes, {}, null);
		return Promise.resolve(true);
	}

	/** 跟別的分頁說現在正在編哪支流程：跟上次說的不一樣，先說上一支「不編了」。 */
	#announce() {
		const id = this.#editor.session.flow ? this.#draftId : null;
		if (id === this.#announced) return;
		// 瀏覽器有鎖：先放開上一支的再說不編了（別的分頁聽到就去看鎖），拿這支的拿到離開它為止（#444）
		if (this.#announced) this.#letGo(this.#announced);
		if (this.#announced) this.#channel?.post({ kind: 'released', id: this.#announced });
		if (id && this.#channel?.locks) void this.#take(id).then((held) => (held === 'busy' ? this.#taken(id) : this.#letGo(id)));
		if (id) this.#channel?.post({ kind: 'editing', id });
		this.#announced = id;
	}

	/** 分頁要關了（pagehide、頁面拆掉）：放開拿著的鎖，跟別的分頁說這支流程不編了，首頁不用等重新整理就點得開。 */
	pageClosed() {
		this.#claiming.clear();
		for (const release of this.#locks.values()) release();
		this.#locks.clear();
		if (this.#announced) this.#channel?.post({ kind: 'released', id: this.#announced });
		this.#announced = null;
	}

	/**
	 * 分頁從上一頁快取回來（pageshow persisted）：又在編這支流程，再跟別的分頁說一聲。瀏覽器有鎖就重新拿（Safari 進快取時放開了）；
	 * 拿不到是不在的時候別的分頁打開了這支：回首頁、說另一個分頁正在編，不跟那邊一起編（離開時已經寫好草稿、說過不編了，#444）。
	 */
	async pageShown() {
		const id = this.#editor.session.flow ? this.#draftId : null;
		if (!id) return this.#readRecent(true);
		if (this.#source.kind === 'local' && this.#channel?.locks && (await this.#claim(id)) === 'busy') return this.#taken(id);
		this.#announce();
	}

	/** 這支（草稿 id）的鎖在別的分頁手上：還開著它就回首頁、說另一個分頁正在編，不跟那邊一起編（#444）。 */
	#taken(id: string) {
		if (this.#editor.session.flow && id === this.#draftId) {
			this.#editor.session.open(null);
			this.#editor.session.notice = m.file_other_tab();
		}
	}

	/**
	 * 分頁藏起來了、要關了（pagehide、visibilitychange 變 hidden）：還沒進草稿的改動現在就存，不等停手 1 秒
	 * （iPad 收掉分頁不會問 beforeunload）。欄位裡打到一半的字跟停手 1 秒一樣不送出（N01）。
	 */
	pageHidden() {
		// 結束復原期間；分頁在刪除前關了，待刪的草稿留給下次首頁檢查。
		void this.finishDiscard(false);
		if (!this.#editor.session.flow) return;
		if (this.#draftTimer !== undefined) this.#saveDraftNow();
	}

	/**
	 * 存這支流程的草稿。存不了（例：私密視窗）就算了，草稿只是保險；回傳寫進去了沒（回首頁要等，寫不進去就不關掉）。
	 * bytes 是流程檔，music 是另外存的音樂（整包存的、沒有音樂是 {}）：音樂跟這份草稿已經存的一樣就不再寫（B02）。
	 * flow 是 bytes 裡的流程（整包存那個檔是 null）：內容和音樂都跟草稿裡的一樣（只打開看看）就整個不寫，「最後改」不變（B27）。
	 * 這份草稿第一次存：草稿超過 5 支流程的，丟沒改過的（跟檔案一樣、新建後沒改過）、舊的先丟；改過沒存的不丟（首頁提醒，教練自己丟）。
	 */
	async #saveDraft(bytes: Uint8Array, music: DraftMusic, flow: Flow | null): Promise<boolean> {
		const id = this.#draftId;
		const store = this.#editor.adapters.draftStore;
		// 瀏覽器有鎖、還沒拿著這支（剛換上、存檔後草稿 id 換了、從上一頁快取回來）：拿到才寫。別的分頁拿著就不寫，
		// 不蓋掉那邊的草稿（#announce 拿不到會送回首頁，codex 審查）。拿著的照舊當下就寫（關分頁時，B02）
		if (this.#channel?.locks && !this.#locks.has(id) && (await this.#take(id)) === 'busy') return false;
		// 呼叫當下就記：音樂還在寫時又要存（關分頁），不再寫一次音樂（同一個資料庫照順序寫）
		const key = musicKey(music);
		const stored = this.#stored?.id === id ? this.#stored : null;
		const same = stored?.music === key;
		// 一樣的已經寫了（可能還在寫）：寫好了沒照那一次
		if (same && (flow && stored.flow ? sameFlow(flow, stored.flow) : flow === stored.flow)) {
			return this.#lastWrite?.id === id ? this.#lastWrite.done : true;
		}
		this.#stored = { id, music: key, flow };
		let done = (same ? store.save(id, bytes) : store.save(id, bytes, music)).then(
			() => true,
			() => false
		);
		const musicWrite = same && this.#musicWrite?.id === id ? this.#musicWrite : null;
		if (!same) this.#musicWrite = { id, done };
		// 只寫流程：音樂靠前面連音樂寫的那次。那次沒寫進去（例：空間不夠），草稿裡的流程就缺音樂：連音樂再寫一次（codex 審查）；
		// 排在同一次後面的已經重寫了（連音樂寫的換了一次），就等那次，不再重寫（#446）
		else if (musicWrite)
			done = Promise.all([done, musicWrite.done]).then(([ok, musicOk]) => {
				if (!ok || musicOk) return ok;
				const again = this.#musicWrite;
				return again !== musicWrite && again?.id === id ? again.done : this.#rewriteDraft(id);
			});
		this.#lastWrite = { id, done };
		if (!(await done)) {
			// 沒存進去：不知道草稿裡有什麼音樂了，下次連音樂一起寫
			this.#forgetDraft(id);
			return false;
		}
		try {
			this.#draftsChanged();
			if (this.#countedDraftId === id) return true;
			this.#countedDraftId = id;
			const oldestFirst = newestFirst((await store.list()).filter((d) => d.id !== id)).reverse();
			const extra = oldestFirst.length - (MAX_DRAFTS - 1);
			if (extra <= 0) return true;
			const loaded = await Promise.all(oldestFirst.map((d) => store.load(d.id)));
			// 讀不出來的也算沒改過（反正打不開）
			const unchanged = oldestFirst.filter((d, i) => !loaded[i] || draftUnchanged(d.id, loaded[i].bytes));
			for (const old of unchanged.slice(0, extra)) void this.#dropDraft(old.id);
		} catch {
			// 草稿只是保險
		}
		return true;
	}

	/** 草稿裡缺音樂（連音樂寫的那次失敗了）：還開著這支就把現在的流程連音樂再寫一次，回傳寫進去了沒。 */
	#rewriteDraft(id: string): Promise<boolean> {
		if (id !== this.#draftId || !this.#editor.session.flow || !this.ownsDraft) return Promise.resolve(false);
		this.#forgetDraft(id);
		return this.#saveDraftNow();
	}

	/** 這支流程（草稿 id）有改過沒存的草稿（跟檔案不一樣、打得開）就給它，沒有是 null。讀不到就當作沒有。 */
	async #changedDraft(id: string) {
		try {
			const d = await this.#editor.adapters.draftStore.load(id);
			// 草稿就是這個檔本身（開過、沒改）：記下來，再開同一個檔不重寫草稿、「最後改」不變（B27）
			if (d && fileDraftId(d.bytes) === id) this.#knowDraft(d, null);
			const r = d && fileDraftId(d.bytes) !== id ? readFlowFile(d.bytes) : null;
			if (d && r?.kind === 'ok') {
				this.#knowDraft(d, r.flow);
				return d;
			}
		} catch {
			// 草稿只是保險
		}
		return null;
	}

	/**
	 * 讀到一份草稿（要打開它）：記下它另外存了哪些音樂、流程的內容（flow；整包存的那個檔是 null）。
	 * 打開後沒換音樂就不再寫音樂（重新整理後馬上改、馬上再重新整理也寫得完，B02）；什麼都沒改就不再寫（B27）。
	 */
	#knowDraft(d: Draft, flow: Flow | null) {
		this.#stored = { id: d.id, music: musicKey(d.music), flow };
		this.#lastWrite = null;
		this.#musicWrite = null;
	}

	/** 清掉了這支流程的草稿：它另外存的音樂、內容也沒了。 */
	#forgetDraft(id: string) {
		if (this.#stored?.id === id) this.#stored = null;
	}

	/** 丟掉一支流程的草稿：先看別的分頁（#claim），有分頁正在編它就不丟。 */
	async #dropDraft(id: string) {
		if ((await this.#claim(id)) === 'free') await this.#clearDraft(id);
		this.#letGo(id);
	}

	/** 清掉一支流程的草稿（不問）。清不了就算了。 */
	#clearDraft(id: string): Promise<void> {
		this.#forgetDraft(id);
		return this.#editor.adapters.draftStore
			.clear(id)
			.then(() => {
				// 草稿 id 換了（存檔後）時，記的存到哪已經搬到新的 id 了（#rememberTarget）
				if (id !== this.#draftId) saveSaveTarget(id, null);
				this.#draftsChanged();
			})
			.catch(() => {});
	}

	/** 草稿存了或清了：在首頁就重讀最近的流程。 */
	#draftsChanged() {
		if (!this.#editor.session.flow) void this.#readRecent();
	}

	/** 這個分頁的流程要不要放在草稿裡：開著本機流程，有未存的修改或不在檔案裡。雲端流程沒有草稿。 */
	get ownsDraft(): boolean {
		const { session } = this.#editor;
		return !!session.flow && this.#source.kind === 'local' && (session.unsaved || !this.#onDisk);
	}
}

/** 開檔時那個檔有改過沒存的草稿：問的是哪支流程。 */
export interface DraftAsk {
	name: string;
	/** 草稿什麼時候存的；舊版編輯器存的是 null。 */
	savedAt: Date | null;
}

/** 傳上雲端時太大的音樂檔：哪一段（例：「音樂 1」）、幾 MB（無條件進位）。 */
export interface AudioTooBig {
	segment: string;
	mb: number;
}

function tooBig(flow: Flow, audioId: string, bytes: number): AudioTooBig {
	const span = segmentSpans(flow).find(({ segment: s }) => s.kind === 'music' && s.audioId === audioId);
	const name = (span && whyText(labelWhy(span))) ?? flow.audio.find((a) => a.id === audioId)?.name ?? '';
	return { segment: name, mb: Math.ceil(bytes / 1024 / 1024) };
}

/** 離開流程的是哪一個：回首頁、新建、開別的流程檔。 */
type Leave = 'home' | 'new' | 'open';

/**
 * 換流程前問教練的：確定就做 then（discard = 按「不存了」「不要了」）。open：要開別的流程檔。
 * changes：有改過沒存的修改（可以先存檔）。typed：有打了還沒送出的字（或回首頁時還沒回答的確認），換了就不見。
 */
interface Asking {
	then: (discard: boolean) => void;
	open: boolean;
	changes: boolean;
	typed: boolean;
}

/** 回答「有改過沒存的草稿」：救回修改、用檔案（丟掉修改）、取消。 */
export type DraftChoice = 'draft' | 'file' | 'cancel';

/** 首頁列的最近的流程裡的一支。 */
export interface RecentFlow {
	/** 草稿 id。 */
	id: string;
	name: string;
	/** 草稿什麼時候存的；舊版編輯器存的是 null。 */
	savedAt: Date | null;
	/** 有沒存的修改（不是剛開、剛存好的那個檔）。 */
	unsaved: boolean;
	/** 另一個分頁正在編它：不能打開、不能丟掉。 */
	busy: boolean;
	/** 幾個人、總長幾秒：同名的流程靠這個分得出版本（U95）。 */
	members: number;
	seconds: number;
}

/**
 * 存好了的提示，寫出檔名。下載新檔（Safari、Firefox）第一次存時多說一句：從檔案開的，說原本的檔沒改，
 * 在電腦上叫教練改用 Chrome、Edge 才能存回原檔；新的流程本來就沒有原檔，只說每次存都下載一個新檔。
 */
function savedText(outcome: SaveOutcome, name: string, first: boolean, hadFile: boolean, touch: boolean): string {
	if (outcome === 'saved') return m.file_saved_to({ name });
	if (outcome === 'shared') return m.file_shared({ name });
	if (outcome === 'shareFailed') return m.file_share_failed_downloaded({ name });
	if (!first) return (hadFile ? m.file_downloaded_new : m.file_downloaded)({ name });
	if (!hadFile) return m.file_downloaded_first({ name });
	return touch ? m.file_downloaded_touch({ name }) : m.file_downloaded_desktop({ name });
}

/** 開檔時缺音樂檔的提示：寫出流程檔（或草稿）的名字和缺的音樂檔。 */
/** 開檔時拿掉的書籤（放不下的，手改過的檔才會有）。 */
function droppedBookmarksText(names: string[]): string {
	const quoted = names.map((n) => m.file_quoted({ name: n })).reduceRight((rest, first) => m.file_quoted_list({ first, rest }));
	return (names.length === 1 ? m.file_dropped_bookmarks_one : m.file_dropped_bookmarks)({ names: quoted });
}

function missingAudioText(name: string, files: string[]): string {
	const quoted = files.map((f) => m.file_quoted({ name: f })).reduceRight((rest, first) => m.file_quoted_list({ first, rest }));
	return (files.length === 1 ? m.file_opened_missing_audio_one : m.file_opened_missing_audio)({ name, files: quoted });
}

/** 有這個瀏覽器（App）解不開的音樂檔：播放時那一段沒聲音。 */
function brokenAudioText(): string {
	return host().shell.inApp ? m.file_broken_audio_app() : m.file_broken_audio();
}

/** 流程用到的音樂，照草稿另外存的樣子：流程檔裡的路徑 → 位元組。 */
function draftMusic(flow: Flow, audio: AudioBytes): DraftMusic {
	return Object.fromEntries(flow.audio.filter((a) => audio[a.id]).map((a) => [a.file, audio[a.id]]));
}

/**
 * 剛建好的流程的草稿 id：每次都不一樣。給了 flow（新建的本機流程）就在後面接上它建好時的內容（flowKey），
 * 重新整理後看得出草稿是不是還跟剛建好時一樣（沒改過，#406）。
 */
function newDraftId(flow?: Flow): string {
	const id = `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
	return flow ? `${id}-${flowKey(flow)}` : id;
}

/** 剛建好的流程的草稿 id 後面接的建好時的內容（flowKey）。 */
const NEW_DRAFT_ID = /^n[0-9a-z]+-([0-9a-z]+)$/;

/** 這支流程跟草稿 id 記的剛建好時一樣（新建後沒改過，#406）。 */
function asCreated(flow: Flow, id: string): boolean {
	const key = NEW_DRAFT_ID.exec(id)?.[1];
	return !!key && key === flowKey(flow);
}

/** 流程的內容算成一小串字：內容一樣（sameFlow，key 的順序不算）就一樣。不用流程檔的位元組：zip 裡記著寫的時間。 */
function flowKey(flow: Flow): string {
	const sorted = (_: string, v: unknown) =>
		v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v;
	return fnv(new TextEncoder().encode(JSON.stringify(flow, sorted)));
}

/** 從流程檔開的、存成流程檔的草稿 id：照檔案的位元組算（FNV-1a），同一個檔算出來一樣。 */
function fileDraftId(bytes: Uint8Array): string {
	return `f${bytes.length.toString(36)}-${fnv(bytes)}`;
}

/** 位元組的 FNV-1a（36 進位）。 */
function fnv(bytes: Uint8Array): string {
	let hash = 0x811c9dc5;
	for (const b of bytes) hash = Math.imul(hash ^ b, 0x01000193);
	return (hash >>> 0).toString(36);
}

/**
 * 草稿沒改過：就是草稿 id 那個檔，或還跟剛建好時一樣（#406）。首頁不寫「還沒存」，草稿太多時先丟。
 * flow：已經拆好的流程（沒給就拆；打不開的不算沒改過）。
 */
function draftUnchanged(id: string, bytes: Uint8Array, flow?: Flow): boolean {
	if (isFileDraftId(bytes, id)) return true;
	if (!NEW_DRAFT_ID.test(id)) return false;
	const r = flow ? null : readFlowFile(bytes);
	const f = flow ?? (r?.kind === 'ok' ? r.flow : null);
	return !!f && asCreated(f, id);
}

/**
 * 這份位元組就是草稿 id 那個檔（沒改過）嗎：跟 fileDraftId(bytes) === id 一樣，
 * 只是 id 的開頭（f 加長度）對不上就不用整個檔算一次（回上次那支時少算幾十毫秒，#379）。
 */
function isFileDraftId(bytes: Uint8Array, id: string): boolean {
	return id.startsWith(`f${bytes.length.toString(36)}-`) && fileDraftId(bytes) === id;
}

/** 草稿照存的時間排，最近的在前；沒記時間的（舊版編輯器存的）最舊。 */
function newestFirst(drafts: DraftInfo[]): DraftInfo[] {
	return [...drafts].sort((a, b) => (b.savedAt?.getTime() ?? -Infinity) - (a.savedAt?.getTime() ?? -Infinity));
}

/** 草稿存的時間寫成「11/5 14:03」；seconds 是寫到秒（「11/5 14:03:27」）。 */
export function draftTime(d: Date, seconds = false): string {
	const two = (n: number) => String(n).padStart(2, '0');
	return `${d.getMonth() + 1}/${d.getDate()} ${two(d.getHours())}:${two(d.getMinutes())}${seconds ? `:${two(d.getSeconds())}` : ''}`;
}
