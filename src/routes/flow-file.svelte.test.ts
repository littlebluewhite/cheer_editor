// 頁面：存檔、開檔、Ctrl+S、缺音樂的接線。存檔薄層換成假的 FileSaver（真的要手動在四家瀏覽器檢查）。
// 開檔、存檔、「沒存先問」的規則在編輯器 module 的流程檔測（src/lib/flow-file.test.ts）。
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { zipSync, strToU8 } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFlow, insertFormation, readFlowFile, writeFlowFile } from '#lib/core';
import { flowOf } from '#lib/test-flows.js';
import { createFakeEngine } from '#lib/audio/fake-engine.js';
import { createBrowserSaver, type FileSaver } from '#lib/file/save.js';
import { audioFlow, editorPage, fakeSaver, openFile, flush, fromMenu } from '#lib/test-fakes.js';
import { hasUnsavedChanges } from '#lib/unsaved.js';
import { localStorageKey } from '#lib/paraglide/runtime.js';
import Page from './+page.svelte';

// jsdom 沒有 scrollIntoView（換流程前先問的框打開時，欄位會捲進畫面）。
Element.prototype.scrollIntoView = () => {};

function setup(saver: FileSaver = fakeSaver().saver) {
	render(Page, editorPage(null, { createSaver: () => saver }).props);
}

async function newFlow() {
	await fireEvent.input(screen.getByLabelText('流程名字'), { target: { value: '全國賽' } });
	await fireEvent.click(screen.getByRole('button', { name: '建立' }));
}

async function addChant() {
	await fireEvent.click(screen.getByRole('button', { name: '在最後加一段' }));
	await fireEvent.click(screen.getByRole('menuitem', { name: '＋口號段' }));
	await fireEvent.click(screen.getByRole('button', { name: '關閉' }));
}

const ctrlS = (target: Element | Window = window) => fireEvent.keyDown(target, { key: 's', ctrlKey: true });

/** audioFlow 再加第 2 張站位在 1 秒。 */
const sampleFlow = () => flowOf(insertFormation(audioFlow(), 1));

describe('存檔', () => {
	it('Ctrl+S 存成「流程名.zip」，存的就是這支流程', async () => {
		const { saver, saves, fileNames } = fakeSaver();
		setup(saver);
		await newFlow();
		await ctrlS();
		await flush();
		expect(fileNames).toEqual(['全國賽.zip']);
		const r = readFlowFile(saves[0]);
		expect(r.kind === 'ok' && r.flow.name).toBe('全國賽');
	});

	it('焦點在輸入框裡也能 Ctrl+S（Mac 是 ⌘S）', async () => {
		const { saver, saves } = fakeSaver();
		setup(saver);
		await newFlow();
		await fireEvent.keyDown(screen.getByLabelText(/^名字/), { key: 's', metaKey: true });
		await flush();
		expect(saves).toHaveLength(1);
	});

	it('打字打到一半按 Ctrl+S：先送出那個欄位，存的檔有剛打的字', async () => {
		const { saver, saves } = fakeSaver();
		setup(saver);
		await newFlow();
		await fromMenu('流程設定');
		const name = screen.getByLabelText('流程名字') as HTMLInputElement;
		name.focus();
		await fireEvent.input(name, { target: { value: '縣賽' } });
		await ctrlS(name);
		await flush();
		const r = readFlowFile(saves[0]);
		expect(r.kind === 'ok' && r.flow.name).toBe('縣賽');
		expect(hasUnsavedChanges()).toBe(false);
		// 送出不靠讓欄位失去焦點：存完還在欄位裡
		expect(document.activeElement).toBe(name);
	});

	it('按「存檔」也可以；存了就沒有未存的修改，改了又有', async () => {
		setup();
		await newFlow();
		await addChant();
		expect(hasUnsavedChanges()).toBe(true);
		expect(screen.getByText('未存')).toBeTruthy();
		await fireEvent.click(screen.getByRole('button', { name: '存檔' }));
		await flush();
		expect(hasUnsavedChanges()).toBe(false);
		expect(screen.queryByText('未存')).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: '在最後加一段' }));
		await fireEvent.click(screen.getByRole('menuitem', { name: '＋口號段' }));
		expect(hasUnsavedChanges()).toBe(true);
	});

	it('存好了：提示寫存到哪個檔', async () => {
		setup();
		await newFlow();
		await fireEvent.click(screen.getByRole('button', { name: '存檔' }));
		await flush();
		expect(screen.getByRole('status').textContent).toBe('已存到「全國賽.zip」');
	});

	it('有未存的修改時關分頁或重新整理，瀏覽器先問；沒有就不問', async () => {
		setup();
		await newFlow();
		const leave = () => {
			const e = new Event('beforeunload', { cancelable: true });
			window.dispatchEvent(e);
			return e.defaultPrevented;
		};
		expect(leave()).toBe(false);
		await addChant();
		expect(leave()).toBe(true);
		await fireEvent.click(screen.getByRole('button', { name: '存檔' }));
		await flush();
		expect(leave()).toBe(false);
	});
});

describe('觸控螢幕存檔走分享選單（沒有存檔對話框的瀏覽器）', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
		for (const k of ['canShare', 'share'] as const) delete (navigator as unknown as Record<string, unknown>)[k];
		for (const k of ['createObjectURL', 'revokeObjectURL'] as const) delete (URL as unknown as Record<string, unknown>)[k];
	});

	it('分享選單打不開（瀏覽器拒絕，不是按取消）：改成下載，提示說已改成下載，不說存檔失敗（B19）', async () => {
		vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(pointer: coarse)', media: q, addEventListener() {}, removeEventListener() {} }));
		Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
		Object.defineProperty(navigator, 'share', { value: () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')), configurable: true });
		// jsdom 沒有 createObjectURL
		Object.defineProperty(URL, 'createObjectURL', { value: () => 'blob:x', configurable: true });
		Object.defineProperty(URL, 'revokeObjectURL', { value: () => {}, configurable: true });
		const downloads: string[] = [];
		vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
			downloads.push(this.download);
		});
		render(Page, editorPage(null, { createSaver: () => createBrowserSaver() }).props);
		await newFlow();
		await ctrlS();
		await flush();
		expect(downloads).toEqual(['全國賽.zip']);
		expect(screen.getByRole('status').textContent).toBe('分享選單打不開，已改成下載「全國賽.zip」');
	});
});

describe('開檔', () => {
	it('首頁可以選流程檔打開；打開後沒有未存的修改', async () => {
		setup();
		// 不篩副檔名：.cheer 也選得到（ADR 0024）。
		expect((screen.getByLabelText('開啟流程檔') as HTMLInputElement).accept).toBe('');
		await openFile(writeFlowFile(sampleFlow(), { a1: new Uint8Array([1]) }));
		expect(screen.getByText('練習用')).toBeTruthy();
		expect(document.querySelector('[data-lane="m1"] [data-action-id]')).toBeTruthy();
		expect(screen.queryByText(/找不到音樂/)).toBeNull();
		expect(hasUnsavedChanges()).toBe(false);
	});

	it('.cheer 和 .zip 內容一樣：選 .cheer 也打得開', async () => {
		setup();
		await openFile(writeFlowFile(sampleFlow(), { a1: new Uint8Array([1]) }), '開啟流程檔', '縣賽.cheer');
		expect(screen.getByRole('status').textContent).toBe('已開啟「縣賽.cheer」');
	});

	it('開好了：提示寫開的是哪個檔', async () => {
		setup();
		await openFile(writeFlowFile(sampleFlow(), { a1: new Uint8Array([1]) }), '開啟流程檔', '縣賽 第二版.zip');
		expect(screen.getByRole('status').textContent).toBe('已開啟「縣賽 第二版.zip」');
	});

	it('瀏覽器能選檔（Chrome、Edge）：點「開啟流程檔」改用選檔視窗打開', async () => {
		const bytes = writeFlowFile(sampleFlow(), {});
		const file = new File([bytes as Uint8Array<ArrayBuffer>], '縣賽.zip', { type: 'application/zip' });
		const pickFlowFile = async () => ({ file, saver: fakeSaver().saver });
		render(Page, editorPage(null, { pickFlowFile }).props);
		await fireEvent.click(screen.getByLabelText('開啟流程檔'));
		await flush();
		expect(screen.getByText('練習用')).toBeTruthy();
	});

	it('編輯中也可以從上方列開別的檔；沒有未存的修改就不問', async () => {
		setup();
		await openFile(writeFlowFile(sampleFlow(), { a1: new Uint8Array([1]) }));
		const other = flowOf(createFlow({ name: '另一支', field: { strips: 9, layout: 'vertical' } }));
		await openFile(writeFlowFile(other, {}));
		expect(screen.queryByRole('alertdialog')).toBeNull();
		expect(screen.getByText('另一支')).toBeTruthy();
	});

	it('開了另一個流程檔：右邊欄捲回最上面', async () => {
		setup();
		await openFile(writeFlowFile(sampleFlow(), { a1: new Uint8Array([1]) }));
		const panels = [...document.querySelectorAll('.panel')];
		// jsdom 不會捲：換成記得住的數字，看開檔後有沒有歸零
		for (const p of panels) Object.defineProperty(p, 'scrollTop', { value: 300, writable: true });
		const other = flowOf(createFlow({ name: '另一支', field: { strips: 9, layout: 'vertical' } }));
		await openFile(writeFlowFile(other, {}));
		expect(screen.getByText('另一支')).toBeTruthy();
		// 編排區整個重開（#233 E 群）：右邊欄是新的，從最上面開始
		const after = [...document.querySelectorAll('.panel')];
		expect(after.map((p) => p.scrollTop)).toEqual([0, 0]);
	});

	it('開另一個流程檔：上一支沒送出的加隊員名單先問（#407），不要了就換；新動作名稱、名單都不帶過去', async () => {
		setup();
		await openFile(writeFlowFile(sampleFlow(), { a1: new Uint8Array([1]) }));
		await fireEvent.click(screen.getByRole('button', { name: '＋ 新動作' }));
		await fireEvent.input(screen.getByLabelText('名稱'), { target: { value: '小翻' } });
		await fireEvent.click(screen.getByRole('tab', { name: /^隊員/ }));
		await fireEvent.input(screen.getByLabelText(/^名字/), { target: { value: '阿強\n阿美' } });
		const other = flowOf(createFlow({ name: '另一支', field: { strips: 9, layout: 'vertical' } }));
		await openFile(writeFlowFile(other, {}));
		expect(screen.getByRole('alertdialog').textContent).toContain('還沒送出');
		await fireEvent.click(screen.getByRole('button', { name: '不要了，繼續' }));
		await flush();
		expect(screen.getByText('另一支')).toBeTruthy();
		expect((screen.getByLabelText(/^名字/) as HTMLInputElement).value).toBe('');
		await fireEvent.click(screen.getByRole('tab', { name: /^動作/ }));
		// 編排區整個重開：新動作表單收起來，打開也是空的
		await fireEvent.click(screen.getByRole('button', { name: '＋ 新動作' }));
		expect((screen.getByLabelText('名稱') as HTMLInputElement).value).toBe('');
	});

	it('有未存的修改時開別的檔先問；取消就留在原本的流程，確定才打開', async () => {
		setup();
		await newFlow();
		await addChant();
		const file = writeFlowFile(sampleFlow(), { a1: new Uint8Array([1]) });
		await openFile(file);
		expect(screen.getByRole('alertdialog').textContent).toContain('「全國賽」還沒存');
		await fireEvent.click(screen.getByRole('button', { name: '取消' }));
		expect(screen.queryByRole('alertdialog')).toBeNull();
		expect(screen.getByText('全國賽')).toBeTruthy();

		await openFile(file);
		await fireEvent.click(screen.getByRole('button', { name: '不存了，繼續' }));
		await flush();
		expect(screen.getByText('練習用')).toBeTruthy();
	});
});

describe('新建', () => {
	it('上方列「新建」：沒有未存的修改就直接回到新建流程', async () => {
		setup();
		await openFile(writeFlowFile(sampleFlow(), { a1: new Uint8Array([1]) }));
		await fromMenu('新建');
		expect(screen.getByLabelText('流程名字')).toBeTruthy();
		await newFlow();
		expect(screen.getByText('全國賽')).toBeTruthy();
		expect(screen.getByText('選了 0 人')).toBeTruthy();
	});

	it('問「還沒存」時可以按「先存檔」：存好了才繼續', async () => {
		const { saver, fileNames } = fakeSaver();
		setup(saver);
		await newFlow();
		await addChant();
		await fromMenu('新建');
		await fireEvent.click(screen.getByRole('button', { name: '先存檔' }));
		await flush();
		expect(fileNames).toEqual(['全國賽.zip']);
		expect(screen.queryByRole('alertdialog')).toBeNull();
		expect(screen.getByLabelText('流程名字')).toBeTruthy();
	});

	it('首頁開檔失敗：流程檔給的原因寫在首頁，留在首頁', async () => {
		setup();
		await openFile(zipSync({ 'flow.json': strToU8(JSON.stringify({ formatVersion: 99, flow: {} })) }));
		expect(screen.getByRole('alert').textContent).toBe('打不開「練習用.zip」：是新版編輯器存的，請重新整理，更新編輯器');
		expect(screen.getByLabelText('流程名字')).toBeTruthy();
	});

	it('段太長打不開：流程核心的原因照畫面的語言寫（英文）', async () => {
		localStorage.setItem(localStorageKey, 'en');
		setup();
		const flow = audioFlow();
		const segments = flow.segments.map((s) => (s.kind === 'music' ? { ...s, halfBeats: 201 * 16 } : s));
		await openFile(writeFlowFile({ ...flow, segments }, {}), 'Open routine file');
		expect(screen.getByRole('alert').textContent).toBe("Can't open “練習用.zip”: A music segment must be 1 to 200 8-counts long");
	});

	it('開到壞掉的 zip：寫「檔案壞掉了，或不是這個編輯器存的流程檔」', async () => {
		setup();
		await openFile(new TextEncoder().encode('PK 壞掉了'), '開啟流程檔', 'broken.zip');
		expect(screen.getByRole('alert').textContent).toBe('打不開「broken.zip」：檔案壞掉了，或不是這個編輯器存的流程檔');
	});

	it('選到照片：直說這是圖片，不提 flow.json（T12）', async () => {
		setup();
		await openFile(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]), '開啟流程檔', 'IMG_0001.jpg');
		expect(screen.getByRole('alert').textContent).toBe('打不開「IMG_0001.jpg」：這是圖片，不是流程檔');
	});

	it('zip 裡不是流程：原因用教練懂的話，不出現 flow.json（T12）', async () => {
		setup();
		await openFile(zipSync({ 'a.txt': strToU8('hi') }), '開啟流程檔', '照片.zip');
		const text = screen.getByRole('alert').textContent!;
		expect(text).toBe('打不開「照片.zip」：檔案裡沒有流程，不是這個編輯器存的流程檔');
		expect(text).not.toContain('flow.json');
	});

	it('開到音樂檔：提示音樂要在段設定裡載入', async () => {
		setup();
		await openFile(new TextEncoder().encode('RIFF....WAVE'), '開啟流程檔', '主歌.wav');
		expect(screen.getByRole('alert').textContent).toBe(
			'打不開「主歌.wav」：這是音樂檔，不是流程檔。先建好流程，再點段列上的段，在段設定按「載入音樂檔」'
		);
	});

	it('編輯中從上方列開到音樂檔：提示點段列上的段去載入', async () => {
		setup();
		await newFlow();
		await openFile(new TextEncoder().encode('ID3'), '開啟流程檔', '主歌.MP3');
		expect(screen.getByRole('status').textContent).toBe(
			'打不開「主歌.MP3」：這是音樂檔，不是流程檔。音樂要點段列上的段，在段設定按「載入音樂檔」；目前的流程沒有動到'
		);
	});

	it('播放時音訊引擎從音樂檔庫拿解碼好的音樂', async () => {
		const engine = createFakeEngine();
		let getBuffer: (id: string) => AudioBuffer | undefined = () => undefined;
		const buffer = {} as AudioBuffer;
		const decode = async () => ({ durationSec: 30, peaks: [], buffer });
		render(Page, editorPage(null, { createEngine: (get) => ((getBuffer = get), engine), decode }).props);
		await openFile(writeFlowFile(sampleFlow(), { a1: new Uint8Array([1, 2]) }));
		await fireEvent.click(screen.getByRole('button', { name: '播放' }));
		expect(engine.clips).toHaveLength(1);
		expect(getBuffer(engine.clips[0].audioId)).toStrictEqual(buffer);
	});

	it('開的檔缺音樂：時間軸那段標紅「找不到音樂」', async () => {
		setup();
		await openFile(writeFlowFile(sampleFlow(), {}));
		const seg = screen.getByRole('button', { name: /音樂 1/ });
		expect(seg.textContent).toContain('找不到音樂');
		expect(seg.classList.contains('missing')).toBe(true);
	});
});

describe('「還沒存」確認框是對話框', () => {
	/** 新建、改一下（加一段口號），從選單按「新建」：跳出「還沒存」。button 是「選單」（關掉後焦點回到這裡）。 */
	async function asking() {
		const page = editorPage(null, { createSaver: () => fakeSaver().saver });
		render(Page, page.props);
		await newFlow();
		await addChant();
		await fromMenu('新建');
		return { session: page.session, button: screen.getByRole('button', { name: '選單' }) };
	}

	it('開著時按 ⌘Z、⌘⇧Z：底下的流程不動，還是「未存」', async () => {
		const { session } = await asking();
		const before = session.flow;
		expect(screen.getByRole('alertdialog').textContent).toContain('還沒存');
		expect(session.canUndo).toBe(true);
		await fireEvent.keyDown(document.activeElement ?? window, { key: 'z', metaKey: true });
		expect(session.flow).toBe(before);
		expect(screen.getByText('未存')).toBeTruthy();
		// 重做也不動（關掉之後還能復原那一步）
		await fireEvent.keyDown(document.activeElement ?? window, { key: 'z', metaKey: true, shiftKey: true });
		await fireEvent.keyDown(document.activeElement ?? window, { key: 'y', ctrlKey: true });
		expect(session.flow).toBe(before);
		expect(session.canUndo).toBe(true);
	});

	it('一打開焦點就在「取消」上；對話框有 aria-modal，名字是問的問題', async () => {
		await asking();
		const dialog = screen.getByRole('dialog', { name: '「全國賽」還沒存，改的東西會不見。' });
		expect(dialog.getAttribute('aria-modal')).toBe('true');
		expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: '取消' }));
	});

	it('按 Escape 等於取消：關掉，流程還在；焦點回到「選單」', async () => {
		const { session, button } = await asking();
		const before = session.flow;
		await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
		await flush();
		expect(screen.queryByText(/還沒存/)).toBeNull();
		expect(session.flow).toBe(before);
		expect(document.activeElement).toBe(button);
	});
});

describe('有未存的修改時按「開啟」：先選檔、檢查打得開，才問要不要丟掉（U135）', () => {
	/** 拿音樂檔當流程檔開（實測的 not-music.mp3）。 */
	const mp3 = () => new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0]);

	it('選檔欄位（Safari、iPad、Firefox）：直接跳選檔，不先問；選到打不開的檔不問，說打不開、目前的流程沒有動到', async () => {
		setup();
		await newFlow();
		await addChant();
		let pick: Event | undefined;
		screen.getByLabelText('開啟流程檔').addEventListener('click', (e) => (pick = e));
		await fromMenu('開啟流程檔');
		expect(pick?.defaultPrevented).toBe(false);
		expect(screen.queryByRole('dialog', { name: /還沒存/ })).toBeNull();

		await openFile(mp3(), '開啟流程檔', 'not-music.mp3');
		expect(screen.queryByRole('dialog', { name: /還沒存/ })).toBeNull();
		const said = screen.getByText(/打不開「not-music\.mp3」/).textContent!;
		expect(said).toContain('目前的流程沒有動到');
		expect(screen.getByText('全國賽')).toBeTruthy();
		expect(screen.getByText('未存')).toBeTruthy();
	});

	it('選檔欄位：選到打得開的檔才問「要開別的流程檔」；取消就留著', async () => {
		setup();
		await newFlow();
		await addChant();
		await fromMenu('開啟流程檔');
		await openFile(writeFlowFile(sampleFlow(), {}));
		const dialog = screen.getByRole('dialog', { name: /還沒存/ });
		expect(dialog.textContent).toContain('要開別的流程檔');
		await fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(screen.getByText('全國賽')).toBeTruthy();
	});

	it('選檔視窗（Chrome、Edge）：按「開啟」馬上選檔；打不開的不問，打得開的選了才問，「不存了，繼續」才打開', async () => {
		let file = new File([mp3()], 'not-music.mp3');
		let picks = 0;
		const pickFlowFile = async () => (picks++, { file, saver: fakeSaver().saver });
		render(Page, editorPage(null, { pickFlowFile }).props);
		await newFlow();
		await addChant();
		await fromMenu('開啟流程檔');
		await flush();
		expect(picks).toBe(1);
		expect(screen.queryByRole('dialog', { name: /還沒存/ })).toBeNull();
		expect(screen.getByText(/打不開「not-music\.mp3」/).textContent).toContain('目前的流程沒有動到');

		file = new File([writeFlowFile(sampleFlow(), {}) as Uint8Array<ArrayBuffer>], '縣賽.zip', { type: 'application/zip' });
		await fromMenu('開啟流程檔');
		await flush();
		expect(picks).toBe(2);
		await fireEvent.click(within(screen.getByRole('dialog', { name: /還沒存/ })).getByRole('button', { name: '不存了，繼續' }));
		await flush();
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(screen.getByText('練習用')).toBeTruthy();
	});
});
