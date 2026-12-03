// 存檔薄層：把流程檔的位元組寫到教練的電腦。
// Chrome、Edge 有 File System Access：用它開檔的流程，存檔就存回那個檔；新建的第一次跳存檔對話框，之後蓋回同一個檔。
// Safari、Firefox 沒有（見 docs/research/browser-capabilities.md），每次都下載一個新檔。雲端流程「⤓ 下載」每種瀏覽器都下載新檔（downloadFile）。
// iPad（觸控螢幕、能分享檔案）改開分享選單：存到「檔案」App，或直接用 LINE 傳給隊員（docs/adr/0005-ipad-touch.md）。
// 這一層不寫自動測試，改用手動檢查（規格的 Testing Decisions）；頁面測試換成假的 FileSaver、假的下載。

import { m } from '#lib/paraglide/messages.js';

/**
 * saved = 寫進檔案了；shared = 交給分享選單了；downloaded = 下載了一個新檔；
 * shareFailed = 分享選單打不開（瀏覽器拒絕，不是教練按取消），改成下載了一個新檔（B19）；
 * cancelled = 教練在存檔對話框或分享選單按了取消。
 */
export type SaveOutcome = 'saved' | 'shared' | 'downloaded' | 'shareFailed' | 'cancelled';

/** 一支流程一個：記得上次存到哪個檔，下次存回同一個。開別的流程時換一個新的。 */
export interface FileSaver {
	save(bytes: Uint8Array, fileName: string): Promise<SaveOutcome>;
	/** 存回的那個檔叫什麼（Chrome、Edge：開檔拿到的、存檔對話框選的，教練可能改過名字）；沒有就是存檔時給的檔名。 */
	readonly fileName?: string;
	/** 觸控螢幕（手機、平板）：下載新檔時不叫教練改用 Chrome、Edge（那上面也不能存回原檔）。 */
	readonly touch?: boolean;
	/** App 裡存回哪個檔（殼給的書籤，#385）：跟草稿一起記，App 關掉再開用它建回存檔薄層（createSaver）。網頁版沒有。 */
	readonly remembered?: string;
}

/**
 * 流程名 → 存檔的檔名「流程名.zip」。檔名不能用的字（\ / : * ? " < > | 和控制字元）照瀏覽器下載時的規則先換成「_」，
 * 頭尾的空白和句點拿掉，提示的檔名才跟實際存下來的一樣。
 */
export function flowFileName(flowName: string): string {
	return `${safeFileBase(flowName, m.file_default_name())}.zip`;
}

/** 流程名 → 檔名不含副檔名的那段：不能用的字換成「_」，頭尾空白和句點拿掉，空的用 fallback。 */
export function safeFileBase(name: string, fallback: string): string {
	const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_').replace(/^[\s.]+|[\s.]+$/g, '');
	return safe || fallback;
}

/** 流程影片的檔名「流程名.mp4」。 */
export function videoFileName(flowName: string): string {
	return `${safeFileBase(flowName, m.file_default_name())}.mp4`;
}

/** 存檔對話框的檔案類型（說明照畫面的語言，每次叫的時候寫）。開檔不篩，見 browserFilePicker。 */
const zipTypes = () => [{ description: m.file_zip_type(), accept: { 'application/zip': ['.zip'] } }];

/** File System Access 裡用到的那一點（TypeScript 的 lib.dom 沒有 showSaveFilePicker、showOpenFilePicker、requestPermission）。 */
interface PickerWindow {
	showSaveFilePicker(options: { suggestedName: string; types: ReturnType<typeof zipTypes> }): Promise<FileSystemFileHandle>;
	showOpenFilePicker(options: object): Promise<FileSystemFileHandle[]>;
}
interface PermissionHandle {
	requestPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>;
}

/** 選好的流程檔，和存回那個檔的存檔薄層。 */
export interface PickedFile {
	file: File;
	saver: FileSaver;
}

/**
 * 有 showOpenFilePicker 的瀏覽器（Chrome、Edge）用它選流程檔：拿得到檔案 handle，第一次存檔就存回同一個檔。
 * 選檔視窗按取消回 null。沒有的瀏覽器（Safari、iPad、Firefox）回 null，頁面照舊用 <input type="file">。
 */
export function browserFilePicker(): (() => Promise<PickedFile | null>) | null {
	if (typeof window === 'undefined' || !('showOpenFilePicker' in window)) return null;
	return async () => {
		try {
			// 不篩副檔名：篩 application/zip 的話 Android Chrome 會藏起 .cheer（ADR 0024）。選錯檔由開檔的錯誤訊息講。
			const [handle] = await (window as unknown as PickerWindow).showOpenFilePicker({});
			return { file: await handle.getFile(), saver: createBrowserSaver(handle) };
		} catch (e) {
			if (e instanceof DOMException && e.name === 'AbortError') return null;
			throw e;
		}
	};
}

/** handle：開檔時拿到的檔（存回它）；沒有就第一次存檔時問存到哪。 */
export function createBrowserSaver(opened: FileSystemFileHandle | null = null): FileSaver {
	let handle = opened;
	/** 開檔拿到的 handle 只能讀：第一次存之前要寫入的權限。 */
	let askWrite = opened !== null;
	/** 問存到哪；按了取消回 false。 */
	async function pick(fileName: string): Promise<boolean> {
		try {
			handle = await (window as unknown as PickerWindow).showSaveFilePicker({ suggestedName: fileName, types: zipTypes() });
			return true;
		} catch (e) {
			if (e instanceof DOMException && e.name === 'AbortError') return false;
			throw e;
		}
	}
	const saver: FileSaver = {
		get fileName() {
			return handle?.name;
		},
		touch: matchMedia('(pointer: coarse)').matches,
		async save(bytes, fileName) {
			if (!('showSaveFilePicker' in window)) return downloadFile(bytes, fileName);
			if (handle && askWrite) {
				askWrite = false;
				const granted = (await (handle as PermissionHandle).requestPermission?.({ mode: 'readwrite' })) ?? 'granted';
				// 不給寫：改問存到哪
				if (granted !== 'granted') handle = null;
			}
			if (!handle && !(await pick(fileName))) return 'cancelled';
			const writable = await handle!.createWritable();
			await writable.write(bytes as Uint8Array<ArrayBuffer>);
			await writable.close();
			return 'saved';
		}
	};
	return saver;
}

/**
 * 存成一個新的流程檔，不碰電腦裡原本的檔：觸控螢幕（能分享檔案）開分享選單，其他下載一個新檔。
 * 沒有存檔對話框的瀏覽器存檔走這條；雲端流程「⤓ 下載」每種瀏覽器都走這條（#344）。
 */
export async function downloadFile(bytes: Uint8Array, fileName: string): Promise<SaveOutcome> {
	const file = new File([bytes as Uint8Array<ArrayBuffer>], fileName, { type: 'application/zip' });
	if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
		try {
			await navigator.share({ files: [file] });
			return 'shared';
		} catch (e) {
			if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
			// 分享選單打不開（例：App 內建的瀏覽器拒絕）：改成下載，手機上記的練習紀錄才帶得走
			download(bytes, fileName);
			return 'shareFailed';
		}
	}
	download(bytes, fileName);
	return 'downloaded';
}

/** 存影片的結果和存成的檔名。 */
export interface SavedVideo {
	outcome: SaveOutcome;
	name: string;
}

/** 存影片對話框的檔案類型（同 zipTypes）。 */
const mp4Types = () => [{ description: m.file_video_type(), accept: { 'video/mp4': ['.mp4'] } }];

/**
 * 存流程影片：跟流程檔的存檔是兩套，不記 handle、不碰流程檔記著的那個檔，每次都問存到哪。
 * 沒有 showSaveFilePicker 的瀏覽器直接下載（影片只在 Chrome、Edge 輸出，這是備用）。
 * name 是存成的檔名：存檔對話框裡教練可能改過，提示要寫改過的（U103）。
 */
export async function saveVideo(bytes: Uint8Array, fileName: string): Promise<SavedVideo> {
	if (!('showSaveFilePicker' in window)) {
		download(bytes, fileName, 'video/mp4');
		return { outcome: 'downloaded', name: fileName };
	}
	try {
		const handle = await (
			window as unknown as { showSaveFilePicker(o: { suggestedName: string; types: ReturnType<typeof mp4Types> }): Promise<FileSystemFileHandle> }
		).showSaveFilePicker({ suggestedName: fileName, types: mp4Types() });
		const writable = await handle.createWritable();
		await writable.write(bytes as Uint8Array<ArrayBuffer>);
		await writable.close();
		return { outcome: 'saved', name: handle.name };
	} catch (e) {
		if (e instanceof DOMException && e.name === 'AbortError') return { outcome: 'cancelled', name: fileName };
		throw e;
	}
}

/** 影片沒存成的原因：瀏覽器的訊息是英文，換成白話（原文對話框另外用小字寫）。 */
export function saveFailureReason(e: unknown): string {
	const name = typeof e === 'object' && e !== null && 'name' in e ? String(e.name) : '';
	if (name === 'NotAllowedError' || name === 'SecurityError') return m.file_save_not_allowed();
	if (name === 'QuotaExceededError') return m.file_save_no_space();
	if (name === 'NoModificationAllowedError' || name === 'InvalidStateError') return m.file_save_in_use();
	return m.file_save_went_wrong();
}

function download(bytes: Uint8Array, fileName: string, type = 'application/zip') {
	const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
	const a = document.createElement('a');
	a.href = url;
	a.download = fileName;
	a.click();
	// 等瀏覽器開始下載再放掉。
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
