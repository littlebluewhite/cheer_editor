// 流程檔（編輯器 module 的 file）：開檔、存檔、新建、回首頁、草稿、「沒存先問」。在 Node 測，存檔、選檔、解碼、草稿存放、分頁頻道、計時器都是假的。
import { strToU8, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	addSegment,
	createFlow,
	deleteSegment,
	readFlowFile,
	recordAttempt,
	renameFlow,
	writeFlowFile,
	type AudioBytes,
	type Flow
} from '#lib/core';
import type { SaveOutcome } from '#lib/file/save.js';
import type { OpenTabChannel } from '#lib/tab-channel.js';
import { flowOf } from '#lib/test-flows.js';
import { audioFlow, fakeDraftStore, fakeHost, fakePendingInput, fakeSaver, fakeShell, fakeTabs, recordedFlow, testEditor } from '#lib/test-fakes.js';

// 畫面送的每一步都帶亂數的步驟 id，新東西的 id 是亂數（ADR 0014）。這個檔的測試照舊用編號的 id（m1、x1…）找東西，
// 所以不算步驟 id：新東西照舊發下一個編號。亂數的 id 在核心測試（commands、flow-file）和 ask-ids.test.ts 測。
vi.mock('#lib/core/ids.js', async (load) => ({
	...(await load<typeof import('#lib/core/ids.js')>()),
	inStep: <R>(_stepId: string, run: () => R) => run()
}));

/** 新建流程表單建好的流程：還沒有隊員和段。 */
const newFlow = (name: string) => flowOf(createFlow({ name, field: { strips: 9, layout: 'vertical' } }));

/** 選檔欄位選到的流程檔「練習用.zip」。 */
const zip = (flow: Flow, audio: AudioBytes = {}, name = '練習用.zip') =>
	new File([writeFlowFile(flow, audio) as Uint8Array<ArrayBuffer>], name, { type: 'application/zip' });

/** 存下來的流程檔讀回來。 */
function read(bytes: Uint8Array) {
	const r = readFlowFile(bytes);
	if (r.kind !== 'ok') throw new Error(r.message);
	return r;
}

/** 草稿裡的流程。 */
const draftFlow = (bytes: Uint8Array | null) => read(bytes ?? new Uint8Array()).flow;

/** 在最後加一段口號。 */
const addChant = (flow: Flow) => flowOf(addSegment(flow, 'chant'));

/** 頁面打開了，讀過草稿（用假的計時器）。這台電腦上的草稿是 draft（沒給就沒有），drafts 是假的草稿存放。 */
async function connected(draft: Uint8Array | null = null, savedAt?: Date | null) {
	const drafts = fakeDraftStore(draft, savedAt);
	const t = testEditor(null, { draftStore: drafts.store });
	t.editor.file.connect();
	await vi.advanceTimersByTimeAsync(0);
	return { ...t, drafts };
}

/** 每次建存檔薄層（一支流程一個）都是新的假存檔，照順序記在 all。 */
function savers(outcome: SaveOutcome = 'saved') {
	const all: ReturnType<typeof fakeSaver>[] = [];
	const create = () => {
		const made = fakeSaver(outcome);
		all.push(made);
		return made.saver;
	};
	return { all, create };
}

describe('流程檔：開檔', () => {
	it('首頁從選檔欄位開檔：換上檔案的流程，算存過', async () => {
		const { editor, session } = testEditor();
		await editor.file.open(zip(audioFlow(), { a1: new Uint8Array([1]) }));
		expect(session.flow!.name).toBe('練習用');
		expect(session.flow!.actions.map((a) => a.name)).toEqual(['Lib']);
		expect(session.unsaved).toBe(false);
	});

	it('瀏覽器能選檔又能存回（Chrome、Edge）：用選檔的 adapter 開，第一次存檔就存回那個檔', async () => {
		const made = savers();
		const opened = fakeSaver();
		const pickFlowFile = async () => ({ file: zip(audioFlow(), {}, '縣賽.zip'), saver: opened.saver });
		const { editor, session } = testEditor(null, { createSaver: made.create, pickFlowFile });
		expect(editor.file.canPick).toBe(true);
		await editor.file.pick();
		expect(session.flow!.name).toBe('練習用');
		expect(session.unsaved).toBe(false);
		await editor.file.save();
		expect(opened.saves).toHaveLength(1);
		expect(made.all).toEqual([]);
	});

	it('瀏覽器不能選檔（Safari、iPad、Firefox）：照舊用選檔欄位', () => {
		const { editor } = testEditor(null, { pickFlowFile: null });
		expect(editor.file.canPick).toBe(false);
	});

	it.each([
		['在選檔視窗按取消', async () => null],
		['選檔出錯', () => Promise.reject(new Error('不行'))]
	])('%s：什麼都不變', async (_, pickFlowFile) => {
		const { editor, session } = testEditor(null, { pickFlowFile });
		await editor.file.pick();
		expect(session.flow).toBeNull();
		expect(editor.file.openError).toBe('');
	});

	it('首頁開檔失敗：原因寫在首頁（檔名和核心給的原因），留在首頁；開別的檔成功就收掉', async () => {
		const { editor, session } = testEditor();
		const tooNew = zipSync({ 'flow.json': strToU8(JSON.stringify({ formatVersion: 99, flow: {} })) });
		await editor.file.open(new File([tooNew], '練習用.zip'));
		expect(session.flow).toBeNull();
		expect(editor.file.openError).toBe('打不開「練習用.zip」：是新版編輯器存的，請重新整理，更新編輯器');
		expect(session.notice).toBe('');
		await editor.file.open(new File([new TextEncoder().encode('不是 zip')], '亂丟.zip'));
		expect(editor.file.openError).toBe('打不開「亂丟.zip」：檔案壞掉了，或不是這個編輯器存的流程檔');
		await editor.file.open(zip(audioFlow()));
		expect(session.flow!.name).toBe('練習用');
		expect(editor.file.openError).toBe('');
	});

	it('編輯中開檔失敗：原因放在提示，原本的流程留著', async () => {
		const flow = audioFlow();
		const { editor, session } = testEditor(flow);
		await editor.file.open(new File([new TextEncoder().encode('不是 zip')], '練習用.zip'));
		expect(session.flow).toBe(flow);
		expect(session.notice).toBe('打不開「練習用.zip」：檔案壞掉了，或不是這個編輯器存的流程檔；目前的流程沒有動到');
		expect(editor.file.openError).toBe('');
	});

	it('換一支流程就換一個存檔薄層：存的是新開的那個檔，不會蓋掉上一個', async () => {
		const made = savers();
		const { editor, session } = testEditor(null, { createSaver: made.create });
		await editor.file.open(zip(audioFlow()));
		await editor.file.save();
		await editor.file.open(zip(flowOf(renameFlow(audioFlow(), '另一支')), {}, '另一支.zip'));
		expect(session.flow!.name).toBe('另一支');
		await editor.file.save();
		expect(made.all.map((m) => m.fileNames)).toEqual([['練習用.zip'], ['另一支.zip']]);
	});
});

describe('流程檔：存檔', () => {
	it('開檔後改一下算沒存；存檔存成「流程名.zip」（存的就是現在的流程），存了算存過；再存一次存回同一個檔', async () => {
		const made = savers();
		const { editor, session } = testEditor(null, { createSaver: made.create });
		await editor.file.open(zip(audioFlow()));
		session.change(flowOf(renameFlow(session.flow!, '全國賽')));
		expect(session.unsaved).toBe(true);
		await editor.file.save();
		expect(session.unsaved).toBe(false);
		expect(made.all).toHaveLength(1);
		expect(made.all[0].fileNames).toEqual(['全國賽.zip']);
		expect(read(made.all[0].saves[0]).flow.name).toBe('全國賽');
		session.change(flowOf(renameFlow(session.flow!, '縣賽')));
		await editor.file.save();
		expect(made.all).toHaveLength(1);
		expect(made.all[0].fileNames).toEqual(['全國賽.zip', '縣賽.zip']);
	});

	it('欄位裡打了字還沒送出：先送出那個欄位，存的檔有剛打的字', async () => {
		const pendingInput = fakePendingInput();
		const { editor, session, saves } = testEditor(audioFlow(), { pendingInput });
		pendingInput.pending = true;
		pendingInput.onflush = () => session.change(flowOf(renameFlow(session.flow!, '縣賽')));
		await editor.file.save();
		expect(read(saves[0]).flow.name).toBe('縣賽');
		expect(pendingInput.pending).toBe(false);
		expect(session.unsaved).toBe(false);
	});

	it('在存檔對話框按取消：還是沒存，不寫存檔的提示', async () => {
		const { editor, session } = testEditor(audioFlow(), { createSaver: savers('cancelled').create });
		session.change(flowOf(renameFlow(session.flow!, '全國賽')));
		await editor.file.save();
		expect(session.unsaved).toBe(true);
		expect(session.notice).toBe('已改流程名字');
	});

	it('存回檔案（Chrome、Edge）：提示寫存到的那個檔（教練在存檔對話框改過名字的話是改過的）', async () => {
		const { saver } = fakeSaver();
		const named = { save: saver.save, fileName: '縣賽 第二版.zip' };
		const { editor, session } = testEditor(newFlow('練習用'), { createSaver: () => named });
		session.change(flowOf(renameFlow(session.flow!, '縣賽')));
		await editor.file.save();
		expect(session.notice).toBe('已存到「縣賽 第二版.zip」');
	});

	it('Safari、Firefox 新的流程第一次存：下載，算存好了，說每次都下載新檔（沒有原檔可以存回）；檔名不能用的字照瀏覽器的規則換成「_」', async () => {
		const made = savers('downloaded');
		const { editor, session } = testEditor(null, { createSaver: made.create });
		editor.file.create(newFlow('縣賽: A/B?'));
		await editor.file.save();
		expect(session.unsaved).toBe(false);
		expect(made.all[0].fileNames).toEqual(['縣賽_ A_B_.zip']);
		expect(session.notice).toBe('已下載「縣賽_ A_B_.zip」；這個瀏覽器每次存檔都下載一個新檔');
		session.change(flowOf(renameFlow(session.flow!, '縣賽')));
		await editor.file.save();
		expect(session.notice).toBe('已下載新的「縣賽.zip」');
	});

	it('Safari、Firefox 從檔案開的第一次存：下載新檔，電腦上說用 Chrome 或 Edge 才能存回原檔；之後只寫檔名', async () => {
		const made = savers('downloaded');
		const { editor, session } = testEditor(null, { createSaver: made.create });
		await editor.file.open(zip(audioFlow(), { a1: new Uint8Array([1]) }));
		await editor.file.save();
		expect(session.notice).toBe(
			'已下載新的「練習用.zip」；這個瀏覽器不能改原本開的檔，用電腦上的 Chrome 或 Edge 開檔，存檔才會存回原檔'
		);
		await editor.file.save();
		expect(session.notice).toBe('已下載新的「練習用.zip」');
	});

	it('App 裡（#392）下載新檔，接了觸控板也一樣：不叫教練用電腦的 Chrome、Edge，只說原本的檔沒改', async () => {
		fakeHost({ shell: fakeShell() });
		const made = savers('downloaded');
		const { editor, session } = testEditor(null, { createSaver: made.create });
		await editor.file.open(zip(audioFlow(), { a1: new Uint8Array([1]) }));
		await editor.file.save();
		expect(session.notice).toBe('已下載新的「練習用.zip」；原本開的檔沒有改');
	});

	it('手機、平板下載新檔：不叫教練換瀏覽器，只說原本的檔沒改', async () => {
		const { saver } = fakeSaver('downloaded');
		const phone = { save: saver.save, touch: true };
		const { editor, session } = testEditor(null, { createSaver: () => phone });
		await editor.file.open(zip(audioFlow(), { a1: new Uint8Array([1]) }));
		await editor.file.save();
		expect(session.notice).toBe('已下載新的「練習用.zip」；原本開的檔沒有改');
	});

	it('iPad 交給分享選單：算存好了，提示寫檔名', async () => {
		const { editor, session } = testEditor(newFlow('練習用'), { createSaver: savers('shared').create });
		session.change(flowOf(renameFlow(session.flow!, '全國賽')));
		await editor.file.save();
		expect(session.unsaved).toBe(false);
		expect(session.notice).toBe('已分享「全國賽.zip」');
	});

	it('手機分享選單打不開、改成下載了：算存好了，提示說改成下載（B19）', async () => {
		const { editor, session } = testEditor(newFlow('練習用'), { createSaver: savers('shareFailed').create });
		session.change(flowOf(renameFlow(session.flow!, '全國賽')));
		await editor.file.save();
		expect(session.unsaved).toBe(false);
		expect(session.notice).toBe('分享選單打不開，已改成下載「全國賽.zip」');
	});

	it('存失敗：還是沒存，提示再試一次；再按一次存檔照樣存', async () => {
		let fail = true;
		const { saver, saves } = fakeSaver();
		const flaky = {
			save: (bytes: Uint8Array, name: string) => (fail ? Promise.reject(new Error('壞了')) : saver.save(bytes, name))
		};
		const { editor, session } = testEditor(audioFlow(), { createSaver: () => flaky });
		session.change(flowOf(renameFlow(session.flow!, '全國賽')));
		await editor.file.save();
		expect(session.unsaved).toBe(true);
		expect(session.notice).toBe('存檔失敗，請再試一次');
		fail = false;
		await editor.file.save();
		expect(saves).toHaveLength(1);
		expect(session.unsaved).toBe(false);
	});
});

describe('流程檔：新建', () => {
	it('新建流程表單建好：換上它，不算沒存（沒改過就回到新建流程不用問）；還沒有隊員，右邊欄先開名單', () => {
		const { editor, session } = testEditor();
		const fresh = newFlow('全國賽');
		editor.file.create(fresh);
		expect(session.flow).toBe(fresh);
		expect(session.unsaved).toBe(false);
		expect(editor.inspectorTab).toBe('members');
		editor.file.startNew();
		expect(editor.file.asking).toBe(false);
		expect(session.flow).toBeNull();
	});

	it('開了有隊員的流程：右邊欄開動作', async () => {
		const { editor } = testEditor();
		editor.inspectorTab = 'members';
		await editor.file.open(zip(audioFlow()));
		expect(editor.inspectorTab).toBe('action');
	});
});

describe('流程檔：沒存先問', () => {
	it('沒有沒存的改動：編輯中開別的檔、回到新建流程都不問；開了別的檔，選到的動作清掉（另一支的 x1 是別的動作）', async () => {
		const { editor, session } = testEditor(audioFlow());
		session.selectAction('x1');
		await editor.file.open(zip(newFlow('另一支'), {}, '另一支.zip'));
		expect(editor.file.asking).toBe(false);
		expect(session.flow!.name).toBe('另一支');
		expect(session.selectedActionId).toBeNull();
		editor.file.startNew();
		expect(editor.file.asking).toBe(false);
		expect(session.flow).toBeNull();
	});

	it('有沒存的改動時開檔：先問；「取消」就留在原本的流程，「丟掉」才打開（復原紀錄清空）', async () => {
		const { editor, session } = testEditor(audioFlow());
		session.change(flowOf(renameFlow(session.flow!, '全國賽')));
		const edited = session.flow;
		await editor.file.open(zip(newFlow('另一支')));
		expect(editor.file.asking).toBe(true);
		expect(session.flow).toBe(edited);
		await editor.file.answer('cancel');
		expect(editor.file.asking).toBe(false);
		expect(session.flow).toBe(edited);

		await editor.file.open(zip(newFlow('另一支')));
		await editor.file.answer('discard');
		expect(editor.file.asking).toBe(false);
		expect(session.flow!.name).toBe('另一支');
		expect(session.unsaved).toBe(false);
		expect(session.canUndo).toBe(false);
	});

	it('有沒存的改動時回到新建流程：先問；「丟掉」才回去', async () => {
		const { editor, session } = testEditor(audioFlow());
		session.change(flowOf(renameFlow(session.flow!, '全國賽')));
		editor.file.startNew();
		expect(editor.file.asking).toBe(true);
		expect(session.flow!.name).toBe('全國賽');
		await editor.file.answer('discard');
		expect(session.flow).toBeNull();
	});

	it('開別的流程檔：選到的檔打得開才問「要開別的流程檔」，打不開的不問、說現在的沒動到（U135）', async () => {
		const { editor, session } = testEditor(audioFlow());
		session.change(flowOf(renameFlow(session.flow!, '全國賽')));
		await editor.file.open(new File([new TextEncoder().encode('不是 zip')], '壞的.zip'));
		expect(editor.file.asking).toBe(false);
		expect(session.notice).toContain('目前的流程沒有動到');
		expect(session.flow!.name).toBe('全國賽');
		await editor.file.open(zip(newFlow('另一支')));
		expect(editor.file.askingToOpen).toBe(true);
		await editor.file.answer('discard');
		expect(session.flow!.name).toBe('另一支');
	});

	it('「先存檔」：存好了才接著開檔', async () => {
		const { editor, session, saves } = testEditor(audioFlow());
		session.change(flowOf(renameFlow(session.flow!, '全國賽')));
		await editor.file.open(zip(newFlow('另一支')));
		await editor.file.answer('save');
		expect(read(saves[0]).flow.name).toBe('全國賽');
		expect(editor.file.asking).toBe(false);
		expect(session.flow!.name).toBe('另一支');
	});

	it.each([
		['在存檔視窗按取消', async () => 'cancelled' as const],
		['存失敗', () => Promise.reject(new Error('壞了'))]
	])('「先存檔」但%s：停在原地，還在問', async (_, save) => {
		const { editor, session } = testEditor(audioFlow(), { createSaver: () => ({ save }) });
		session.change(flowOf(renameFlow(session.flow!, '全國賽')));
		editor.file.startNew();
		await editor.file.answer('save');
		expect(editor.file.asking).toBe(true);
		expect(session.flow!.name).toBe('全國賽');
		expect(session.unsaved).toBe(true);
	});
});

describe('流程檔：放不下的書籤', () => {
	it('開檔時有書籤在段外（手改過的檔）：照開，只拿掉那一個，提示寫出拿掉了哪個', async () => {
		const flow = flowOf(addSegment(newFlow('練習用'), 'chant'));
		const seg = flow.segments[0].id;
		const kept = { id: 'k1', name: '開場', a: { segmentId: seg, at: 0 }, b: null };
		const lost = { id: 'k2', name: '翻騰', a: { segmentId: seg, at: 0 }, b: { segmentId: seg, at: 99999 } };
		const { editor, session } = testEditor();
		await editor.file.open(zip({ ...flow, bookmarks: [kept, lost] }));
		expect(session.flow!.bookmarks).toEqual([kept]);
		expect(session.notice).toBe('已開啟「練習用.zip」；書籤「翻騰」的位置不在流程裡，拿掉了');
	});
});

describe('流程檔：站位沒照時間排（ADR 0020）', () => {
	it('開檔時站位沒照時間排（手改過的檔）：照開，排好，提示說排過了', async () => {
		const flow = flowOf(addSegment(newFlow('練習用'), 'chant'));
		const seg = flow.segments[0].id;
		const pos = flow.formations[0].pos;
		const formations = [flow.formations[0], { id: 'k1', segmentId: seg, at: 20, pos }, { id: 'k2', segmentId: seg, at: 10, pos }];
		const { editor, session } = testEditor();
		await editor.file.open(zip({ ...flow, formations }));
		expect(session.flow!.formations.map((f) => f.id)).toEqual([flow.formations[0].id, 'k2', 'k1']);
		expect(session.notice).toBe('已開啟「練習用.zip」；站位沒照時間排，排好了');
	});
});

describe('流程檔：缺音樂、壞音樂', () => {
	const mp3 = () => new File([new Uint8Array([1, 2])], '主歌.mp3', { type: 'audio/mpeg' });

	it('開檔時有段找不到音樂：照開，提示寫出少了哪個檔；那段補好音樂，提示換成補好的這一步', async () => {
		const { editor, session } = testEditor();
		await editor.file.open(zip(audioFlow()));
		expect(session.flow!.name).toBe('練習用');
		expect(session.notice).toBe('「練習用.zip」裡少了音樂檔「主歌.mp3」：點紅色的段重新選檔');
		await editor.music.pick('s1', mp3(), session.changeAsk());
		expect(session.notice).toBe('已換音樂 1 的音樂');
	});

	it('存檔時有段找不到音樂：照樣存，提示存出來的檔裡沒有那些音樂（接在存好的提示後面）；那段補好音樂，提示換成補好的這一步', async () => {
		const made = savers('downloaded');
		const { editor, session } = testEditor(audioFlow(), { createSaver: made.create });
		await editor.file.save();
		expect(made.all[0].saves).toHaveLength(1);
		expect(session.notice).toBe(
			'已下載新的「練習用.zip」；這個瀏覽器不能改原本開的檔，用電腦上的 Chrome 或 Edge 開檔，存檔才會存回原檔；' +
				'有 1 段找不到音樂，存出來的檔裡沒有這些音樂：點紅色的段重新選檔，再存一次'
		);
		await editor.music.pick('s1', mp3(), session.changeAsk());
		expect(session.notice).toBe('已換音樂 1 的音樂');
	});

	it('缺音樂的段刪掉了（缺的都沒了）：缺音樂的提示換成刪段的這一步', async () => {
		const { editor, session } = testEditor();
		await editor.file.open(zip(audioFlow()));
		session.change(flowOf(deleteSegment(session.flow!, 's1', { confirmed: true })));
		expect(session.notice).toBe('已刪音樂 1');
	});

	it('音樂都在：開好、存好的提示只寫檔名，音樂照樣存進去', async () => {
		const { editor, session, saves } = testEditor();
		await editor.file.open(zip(audioFlow(), { a1: new Uint8Array([7, 7, 7]) }));
		expect(session.notice).toBe('已開啟「練習用.zip」');
		await editor.file.save();
		expect(session.notice).toBe('已存到「練習用.zip」');
		expect(read(saves[0]).audio).toEqual({ a1: new Uint8Array([7, 7, 7]) });
	});

	it('開檔時有音樂檔這個瀏覽器解不開：照開，提示播放時會沒有聲音', async () => {
		const decode = () => Promise.reject(new Error('壞檔'));
		const { editor, session } = testEditor(null, { decode });
		await editor.file.open(zip(audioFlow(), { a1: new Uint8Array([1]) }));
		expect(session.flow!.name).toBe('練習用');
		expect(session.notice).toBe('已開啟「練習用.zip」；有音樂檔這個瀏覽器讀不出來，播放時會沒有聲音');
	});

	it('App 裡（#392）音樂檔解不開：不寫「這個瀏覽器」', async () => {
		fakeHost({ shell: fakeShell() });
		const decode = () => Promise.reject(new Error('壞檔'));
		const { editor, session } = testEditor(null, { decode });
		await editor.file.open(zip(audioFlow(), { a1: new Uint8Array([1]) }));
		expect(session.notice).toBe('已開啟「練習用.zip」；有音樂檔讀不出來，播放時會沒有聲音');
	});
});

describe('流程檔：自動存草稿', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('改了停 1 秒就存；不到 1 秒又改就重算，只存最後的樣子', async () => {
		const { editor, session, drafts } = await connected();
		editor.file.create(newFlow('全國賽'));
		session.change(addChant(session.flow!));
		await vi.advanceTimersByTimeAsync(500);
		expect(draftFlow(drafts.latest()).segments).toEqual([]);
		session.change(addChant(session.flow!));
		await vi.advanceTimersByTimeAsync(500);
		expect(draftFlow(drafts.latest()).segments).toEqual([]);
		await vi.advanceTimersByTimeAsync(500);
		const flow = draftFlow(drafts.latest());
		expect(flow.name).toBe('全國賽');
		expect(flow.segments.map((s) => s.kind)).toEqual(['chant', 'chant']);
	});

	it('剛建好的流程當下就存草稿（不等 1 秒，手機上被擋住也不會丟），不算沒存', async () => {
		const { editor, session, drafts } = await connected();
		editor.file.create(newFlow('全國賽'));
		await vi.advanceTimersByTimeAsync(0);
		expect(draftFlow(drafts.latest()).name).toBe('全國賽');
		expect(session.unsaved).toBe(false);
	});

	it('存成流程檔後，草稿換成存好的那個檔（只剩一份）；再改又存改過的', async () => {
		const { editor, session, drafts, saves } = await connected();
		editor.file.create(newFlow('全國賽'));
		session.change(addChant(session.flow!));
		await vi.advanceTimersByTimeAsync(1000);
		expect(drafts.latest()).not.toBeNull();
		await editor.file.save();
		await vi.advanceTimersByTimeAsync(1000);
		expect([...drafts.all.values()].map((d) => d.bytes)).toEqual([saves[0]]);
		session.change(addChant(session.flow!));
		await vi.advanceTimersByTimeAsync(1000);
		expect(draftFlow(drafts.latest()).segments).toHaveLength(2);
	});

	it('開了流程檔：當下就把那個檔存成草稿（回首頁列成沒改過）；改了存改過的，改回原樣又換回那個檔', async () => {
		const { editor, session, drafts } = await connected();
		const file = zip(audioFlow());
		const bytes = new Uint8Array(await file.arrayBuffer());
		await editor.file.open(file);
		await vi.advanceTimersByTimeAsync(0);
		expect(drafts.latest()).toEqual(bytes);
		session.change(addChant(session.flow!));
		await vi.advanceTimersByTimeAsync(1000);
		expect(draftFlow(drafts.latest()).segments).toHaveLength(2);
		session.undo();
		await vi.advanceTimersByTimeAsync(1000);
		expect(drafts.latest()).toEqual(bytes);
		editor.file.startNew();
		await vi.advanceTimersByTimeAsync(0);
		expect(editor.file.recent).toMatchObject([{ name: '練習用', unsaved: false, busy: false }]);
	});

	it('改完不到 1 秒就重新整理、關分頁（頁面隱藏）：當下就開始寫最新的流程，不等任何非同步步驟（卸載前來不及）', async () => {
		const { editor, session, drafts } = await connected();
		editor.file.create(newFlow('全國賽'));
		session.change(addChant(session.flow!));
		await vi.advanceTimersByTimeAsync(1000);
		session.change(addChant(session.flow!));
		await vi.advanceTimersByTimeAsync(300);
		editor.file.pageHidden();
		// 不 await：頁面卸載後不會再跑任何東西
		expect(draftFlow(drafts.latest()).segments).toHaveLength(2);
	});

	it('記成功率（不算復原的一步）也存草稿', async () => {
		const { editor, session, drafts } = await connected();
		await editor.file.open(zip(recordedFlow()));
		const attempt = { date: '2026-11-05', who: 'g2', practice: 'drill' as const, whole: true, marks: { p1: '✓' as const } };
		session.record(flowOf(recordAttempt(session.flow!, 'x1', attempt)));
		await vi.advanceTimersByTimeAsync(1000);
		expect(draftFlow(drafts.latest()).actions[0].successRate!.records).toHaveLength(4);
	});

	it('有改動時按新建、選「不存了，繼續」：草稿清掉', async () => {
		const { editor, session, drafts } = await connected();
		editor.file.create(newFlow('全國賽'));
		session.change(addChant(session.flow!));
		await vi.advanceTimersByTimeAsync(1000);
		expect(drafts.latest()).not.toBeNull();
		editor.file.startNew();
		await editor.file.answer('discard');
		await vi.advanceTimersByTimeAsync(1000);
		expect(drafts.latest()).toBeNull();
	});
});

describe('流程檔：打開時讀草稿', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('有草稿就列在最近的流程：流程名、草稿是什麼時候存的、有沒存的修改；最近的在前', async () => {
		const drafts = fakeDraftStore(writeFlowFile(audioFlow(), {}), new Date(2026, 10, 5, 14, 3));
		drafts.all.set('n1', { bytes: writeFlowFile(newFlow('全國賽'), {}), savedAt: new Date(2026, 10, 6, 9, 0) });
		const { editor } = testEditor(null, { draftStore: drafts.store });
		editor.file.connect();
		await vi.advanceTimersByTimeAsync(0);
		expect(editor.file.recent).toEqual([
			{ id: 'n1', name: '全國賽', savedAt: new Date(2026, 10, 6, 9, 0), unsaved: true, busy: false, members: 0, seconds: 0 },
			{ id: 'current', name: '練習用', savedAt: new Date(2026, 10, 5, 14, 3), unsaved: true, busy: false, members: 1, seconds: 25.6 }
		]);
	});

	it('舊版編輯器存的那一份草稿（沒有記時間）：讀得進來、不寫時間，救得回；救回後照常存在同一份', async () => {
		const { editor, session, drafts } = await connected(writeFlowFile(audioFlow(), {}), null);
		expect(editor.file.recent).toMatchObject([{ name: '練習用', savedAt: null }]);
		await editor.file.openRecent('current');
		expect(session.flow!.name).toBe('練習用');
		session.change(addChant(session.flow!));
		await vi.advanceTimersByTimeAsync(1000);
		expect([...drafts.all.keys()]).toEqual(['current']);
		expect(draftFlow(drafts.latest()).segments).toHaveLength(2);
	});

	it('草稿裡站位沒照時間排（舊版編輯器存的）：打開時排好（#342）', async () => {
		const flow = flowOf(addSegment(newFlow('練習用'), 'chant'));
		const seg = flow.segments[0].id;
		const pos = flow.formations[0].pos;
		const formations = [flow.formations[0], { id: 'k1', segmentId: seg, at: 20, pos }, { id: 'k2', segmentId: seg, at: 10, pos }];
		const { editor, session } = await connected(writeFlowFile({ ...flow, formations }, {}));
		await editor.file.openRecent('current');
		expect(session.flow!.formations.map((f) => f.id)).toEqual([flow.formations[0].id, 'k2', 'k1']);
	});

	it('沒有草稿、讀不到草稿（私密視窗）、草稿打不開：都不列', async () => {
		expect((await connected()).editor.file.recent).toEqual([]);
		expect((await connected(new TextEncoder().encode('不是 zip'))).editor.file.recent).toEqual([]);
		const draftStore = { ...fakeDraftStore().store, list: () => Promise.reject(new Error('私密視窗')) };
		const { editor } = testEditor(null, { draftStore });
		editor.file.connect();
		await vi.advanceTimersByTimeAsync(0);
		expect(editor.file.recent).toEqual([]);
	});

	it('讀草稿比較慢、教練已經開始編了：讀完了才開始自動存（在這之前不蓋掉草稿）', async () => {
		const drafts = fakeDraftStore(writeFlowFile(audioFlow(), {}));
		let loaded = () => {};
		const list = () => new Promise<void>((r) => (loaded = r)).then(() => drafts.store.list());
		const { editor, session } = testEditor(null, { draftStore: { ...drafts.store, list } });
		editor.file.connect();
		editor.file.create(newFlow('全國賽'));
		session.change(addChant(session.flow!));
		await vi.advanceTimersByTimeAsync(1000);
		expect(read(drafts.latest()!).flow.name).toBe('練習用');
		loaded();
		await vi.advanceTimersByTimeAsync(1000);
		expect(read(drafts.latest()!).flow.name).toBe('全國賽');
	});

	it('打開有沒存修改的那支：換上草稿的流程（含音樂），還算沒存；少了音樂時提示寫「草稿」', async () => {
		const { editor, session } = await connected(writeFlowFile(audioFlow(), { a1: new Uint8Array([1]) }));
		await editor.file.openRecent('current');
		expect(session.flow!.name).toBe('練習用');
		expect(session.unsaved).toBe(true);
		expect(editor.music.missingSegmentIds).toEqual([]);
		const missing = await connected(writeFlowFile(audioFlow(), {}));
		await missing.editor.file.openRecent('current');
		expect(missing.session.notice).toBe('「草稿」裡少了音樂檔「主歌.mp3」：點紅色的段重新選檔');
	});

	it('救回草稿時清空復原紀錄；復原後草稿照常存（存的是復原後的流程，音樂還在）', async () => {
		const { editor, session, drafts } = await connected(writeFlowFile(audioFlow(), { a1: new Uint8Array([7, 7]) }));
		await editor.file.openRecent('current');
		expect(session.canUndo).toBe(false);
		session.change(addChant(session.flow!));
		await vi.advanceTimersByTimeAsync(1000);
		expect(draftFlow(drafts.latest()).segments).toHaveLength(2);
		session.undo();
		await vi.advanceTimersByTimeAsync(1000);
		const r = read(drafts.latest()!);
		expect(r.flow.segments.map((s) => s.kind)).toEqual(['music']);
		expect(r.audio).toEqual({ a1: new Uint8Array([7, 7]) });
	});

	/** 開了流程檔、改了、草稿存好，關掉分頁：再開一個分頁（同一台電腦的草稿）。回傳那個檔和新分頁。 */
	async function editedThenClosed() {
		const first = await connected();
		const file = zip(audioFlow());
		await first.editor.file.open(file);
		first.session.change(addChant(first.session.flow!));
		await vi.advanceTimersByTimeAsync(1000);
		const { drafts } = first;
		const t = testEditor(null, { draftStore: drafts.store });
		t.editor.file.connect();
		await vi.advanceTimersByTimeAsync(0);
		return { file, drafts, edited: drafts.latest(), ...t };
	}

	it('再開同一個檔、草稿裡有沒存的修改：先問，還沒回答就不開、草稿不動', async () => {
		const { editor, session, file, drafts, edited } = await editedThenClosed();
		void editor.file.open(file);
		await vi.advanceTimersByTimeAsync(0);
		expect(editor.file.draftAsk).toMatchObject({ name: '練習用' });
		expect(session.flow).toBeNull();
		expect(drafts.latest()).toBe(edited);
	});

	it('問了選「救回修改」：開草稿的流程，還算沒存', async () => {
		const { editor, session, file } = await editedThenClosed();
		const opening = editor.file.open(file);
		await vi.advanceTimersByTimeAsync(0);
		editor.file.answerDraft('draft');
		await opening;
		expect(editor.file.draftAsk).toBeNull();
		expect(session.flow!.segments).toHaveLength(2);
		expect(session.unsaved).toBe(true);
	});

	it('問了選「用檔案」：開檔案的流程（沒改過），草稿換成那個檔', async () => {
		const { editor, session, file, drafts } = await editedThenClosed();
		const opening = editor.file.open(file);
		await vi.advanceTimersByTimeAsync(0);
		editor.file.answerDraft('file');
		await opening;
		await vi.advanceTimersByTimeAsync(0);
		expect(session.flow!.segments).toHaveLength(1);
		expect(session.unsaved).toBe(false);
		expect(drafts.latest()).toEqual(new Uint8Array(await file.arrayBuffer()));
	});

	it('問了按取消：不開，草稿還在', async () => {
		const { editor, session, file, drafts, edited } = await editedThenClosed();
		const opening = editor.file.open(file);
		await vi.advanceTimersByTimeAsync(0);
		editor.file.answerDraft('cancel');
		await opening;
		expect(session.flow).toBeNull();
		expect(drafts.latest()).toBe(edited);
	});

	it('草稿跟檔案一樣（沒改過）：不問，直接開', async () => {
		const first = await connected();
		const file = zip(audioFlow());
		await first.editor.file.open(file);
		await vi.advanceTimersByTimeAsync(0);
		const t = testEditor(null, { draftStore: first.drafts.store });
		t.editor.file.connect();
		await vi.advanceTimersByTimeAsync(0);
		await t.editor.file.open(file);
		expect(t.editor.file.draftAsk).toBeNull();
		expect(t.session.flow!.name).toBe('練習用');
	});

	it('丟掉（沒有別的分頁）：先不列、草稿還在，可以復原；finishDiscard 才真的刪（U63）', async () => {
		const { editor, drafts } = await connected(writeFlowFile(audioFlow(), {}));
		expect(await editor.file.discardRecent('current')).toBe('dropped');
		expect(editor.file.recent).toEqual([]);
		expect(drafts.latest()).not.toBeNull();
		expect(await editor.file.undoDiscard()).toBe(true);
		expect(editor.file.recent).toMatchObject([{ id: 'current' }]);

		await editor.file.discardRecent('current');
		await editor.file.finishDiscard();
		await vi.advanceTimersByTimeAsync(0);
		expect(editor.file.recent).toEqual([]);
		expect(drafts.latest()).toBeNull();
		expect(await editor.file.undoDiscard()).toBe(false);
	});

	it('丟掉時瀏覽器刪不掉草稿：列回來，說沒丟掉，草稿還在', async () => {
		const { editor, session, drafts } = await connected(writeFlowFile(audioFlow(), {}));
		drafts.store.clear = () => Promise.reject(new Error('IndexedDB 壞了'));
		await editor.file.discardRecent('current');
		await editor.file.finishDiscard();
		await vi.advanceTimersByTimeAsync(0);
		expect(session.notice).toBe('「練習用」的草稿刪不掉，沒有丟掉');
		expect(editor.file.recent).toMatchObject([{ id: 'current' }]);
		expect(drafts.latest()).not.toBeNull();
	});
});

describe('流程檔：兩個分頁（每支流程一份草稿）', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	/** 同一台電腦再開一個分頁：草稿、分頁頻道跟別的分頁共用。頁面打開了，讀過草稿。 */
	async function openTab(drafts: ReturnType<typeof fakeDraftStore>, openTabChannel: OpenTabChannel) {
		const t = testEditor(null, { draftStore: drafts.store, openTabChannel });
		const close = t.editor.file.connect();
		await vi.advanceTimersByTimeAsync(0);
		return { ...t, close };
	}

	/** 草稿裡有哪幾支流程（照名字排）。 */
	const draftNames = (drafts: ReturnType<typeof fakeDraftStore>) =>
		[...drafts.all.values()].map((d) => read(d.bytes).flow.name).sort();

	it('分頁 A 編流程 A、分頁 B 編流程 B：兩份草稿都在，不互相蓋掉', async () => {
		const drafts = fakeDraftStore();
		const tabs = fakeTabs();
		const a = await openTab(drafts, tabs);
		const b = await openTab(drafts, tabs);
		a.editor.file.create(newFlow('全國賽'));
		b.editor.file.create(newFlow('校內賽'));
		a.session.change(addChant(a.session.flow!));
		b.session.change(addChant(b.session.flow!));
		await vi.advanceTimersByTimeAsync(1000);
		expect(draftNames(drafts)).toEqual(['全國賽', '校內賽']);
	});

	it('分頁 B 按「新建 → 不存了」：只清掉流程 B 的草稿，流程 A 的還在', async () => {
		const drafts = fakeDraftStore();
		const tabs = fakeTabs();
		const a = await openTab(drafts, tabs);
		const b = await openTab(drafts, tabs);
		a.editor.file.create(newFlow('全國賽'));
		a.session.change(addChant(a.session.flow!));
		b.editor.file.create(newFlow('校內賽'));
		b.session.change(addChant(b.session.flow!));
		await vi.advanceTimersByTimeAsync(1000);
		b.editor.file.startNew();
		await b.editor.file.answer('discard');
		await vi.advanceTimersByTimeAsync(1000);
		expect(draftNames(drafts)).toEqual(['全國賽']);
	});

	it('分頁 A 正在編流程 A：分頁 B 救回它被擋，首頁說原因，草稿還在', async () => {
		const drafts = fakeDraftStore();
		const tabs = fakeTabs();
		const a = await openTab(drafts, tabs);
		a.editor.file.create(newFlow('全國賽'));
		const b = await openTab(drafts, tabs);
		expect(b.editor.file.recent).toMatchObject([{ name: '全國賽', busy: true }]);
		await b.editor.file.openRecent(b.editor.file.recent[0].id);
		expect(b.session.flow).toBeNull();
		expect(b.editor.file.openError).toBe('打不開「全國賽」：另一個分頁正在編這支流程');
		expect(draftNames(drafts)).toEqual(['全國賽']);
	});

	it('分頁 A 開著流程檔：分頁 B 開同一個檔被擋、說原因；A 存好的檔也一樣', async () => {
		const drafts = fakeDraftStore();
		const tabs = fakeTabs();
		const bytes = writeFlowFile(audioFlow(), {});
		const file = () => new File([bytes as Uint8Array<ArrayBuffer>], '練習用.zip');
		const a = await openTab(drafts, tabs);
		// 先問別的分頁，等 300 毫秒沒人回答才開
		const opening = a.editor.file.open(file());
		await vi.advanceTimersByTimeAsync(300);
		await opening;
		expect(a.session.flow!.name).toBe('練習用');
		const b = await openTab(drafts, tabs);
		await b.editor.file.open(file());
		expect(b.session.flow).toBeNull();
		expect(b.editor.file.openError).toBe('打不開「練習用.zip」：另一個分頁正在編這支流程');

		a.editor.file.create(newFlow('全國賽'));
		await a.editor.file.save();
		await b.editor.file.open(new File([a.saves[0] as Uint8Array<ArrayBuffer>], '全國賽.zip'));
		expect(b.session.flow).toBeNull();
		expect(b.editor.file.openError).toBe('打不開「全國賽.zip」：另一個分頁正在編這支流程');
	});

	it('6 支都改過沒存：一支都不刪', async () => {
		const drafts = fakeDraftStore();
		for (const day of [3, 5, 1, 4, 2]) {
			drafts.all.set(`d${day}`, { bytes: writeFlowFile(newFlow(`第 ${day} 支`), {}), savedAt: new Date(2026, 10, day) });
		}
		const tab = await openTab(drafts, fakeTabs());
		tab.editor.file.create(newFlow('全國賽'));
		await vi.advanceTimersByTimeAsync(1000);
		expect(draftNames(drafts)).toEqual(['全國賽', '第 1 支', '第 2 支', '第 3 支', '第 4 支', '第 5 支']);
	});

	it('超過 5 支、有沒改過也有改過沒存的：只刪沒改過的，先刪最舊的；改過沒存的就算比較舊也留著', async () => {
		const drafts = fakeDraftStore();
		for (const day of [1, 2, 3]) {
			drafts.all.set(`d${day}`, { bytes: writeFlowFile(newFlow(`第 ${day} 支`), {}), savedAt: new Date(2026, 9, day) });
		}
		const tab = await openTab(drafts, fakeTabs());
		for (const f of [zip(newFlow('區賽'), {}, '區賽.zip'), zip(audioFlow())]) {
			const opening = tab.editor.file.open(f);
			await vi.advanceTimersByTimeAsync(300);
			await opening;
		}
		tab.editor.file.create(newFlow('全國賽'));
		await vi.advanceTimersByTimeAsync(1000);
		expect(draftNames(drafts)).toEqual(['全國賽', '第 1 支', '第 2 支', '第 3 支', '練習用']);
	});

	it('清第六支草稿時最舊的一支已被別頁刪掉，其餘五支都保留', async () => {
		const drafts = fakeDraftStore();
		const tab = await openTab(drafts, fakeTabs());
		for (const name of ['第一支', '第二支', '第三支', '第四支', '第五支']) {
			tab.editor.file.create(newFlow(name));
			await vi.advanceTimersByTimeAsync(1000);
		}
		const list = drafts.store.list;
		drafts.store.list = async () => {
			const rows = await list();
			if (rows.length === 6) {
				drafts.store.list = list;
				await drafts.store.clear(rows.find((d) => read(drafts.all.get(d.id)!.bytes).flow.name === '第一支')!.id);
			}
			return rows;
		};
		tab.editor.file.create(newFlow('第六支'));
		await vi.advanceTimersByTimeAsync(1500);
		expect(draftNames(drafts)).toEqual(['第二支', '第三支', '第四支', '第五支', '第六支'].sort());
	});

	it('超過 5 支：新建後沒改過的也算沒改過，先刪最舊的；新建後改過的就算最舊也留著（#406）', async () => {
		const drafts = fakeDraftStore();
		const tab = await openTab(drafts, fakeTabs());
		for (const day of [1, 2, 3, 4, 5]) {
			vi.setSystemTime(new Date(2026, 9, day));
			tab.editor.file.create(newFlow(`第 ${day} 支`));
			if (day === 1) tab.session.change(addChant(tab.session.flow!));
			await vi.advanceTimersByTimeAsync(1000);
		}
		vi.setSystemTime(new Date(2026, 9, 6));
		tab.editor.file.create(newFlow('全國賽'));
		await vi.advanceTimersByTimeAsync(1000);
		expect(draftNames(drafts)).toEqual(['全國賽', '第 1 支', '第 3 支', '第 4 支', '第 5 支']);
	});

	it('另一個分頁正在編這份草稿：「丟掉」不刪，提示說它正在被編', async () => {
		const drafts = fakeDraftStore();
		const tabs = fakeTabs();
		const first = await openTab(drafts, tabs);
		first.editor.file.create(newFlow('全國賽'));
		const second = await openTab(drafts, tabs);
		const saved = drafts.latest();
		const [listed] = second.editor.file.recent;
		await second.editor.file.discardRecent(listed.id);
		expect(second.editor.file.recent).toMatchObject([{ name: '全國賽', busy: true }]);
		expect(drafts.latest()).toBe(saved);
	});

	it('另一個分頁開著存好的流程檔（草稿不是它的）：不回答；等 300 毫秒沒人回答，就丟掉', async () => {
		const drafts = fakeDraftStore();
		const tabs = fakeTabs();
		const first = await openTab(drafts, tabs);
		first.editor.file.create(newFlow('全國賽'));
		await first.editor.file.save();
		await vi.advanceTimersByTimeAsync(1000);
		// 第三個分頁留下的草稿
		drafts.all.set('third', { bytes: writeFlowFile(audioFlow(), {}), savedAt: new Date() });
		const second = await openTab(drafts, tabs);
		const discarding = second.editor.file.discardRecent('third');
		await vi.advanceTimersByTimeAsync(299);
		expect(second.editor.file.recent.some((f) => f.id === 'third')).toBe(true);
		await vi.advanceTimersByTimeAsync(1);
		expect(await discarding).toBe('dropped');
		const finishing = second.editor.file.finishDiscard();
		await vi.advanceTimersByTimeAsync(300);
		await finishing;
		expect(drafts.all.has('third')).toBe(false);
	});

	it('正在編的分頁關掉了：不回答，草稿丟得掉', async () => {
		const drafts = fakeDraftStore();
		const tabs = fakeTabs();
		const first = await openTab(drafts, tabs);
		first.editor.file.create(newFlow('全國賽'));
		first.close();
		const second = await openTab(drafts, tabs);
		const discarding = second.editor.file.discardRecent([...drafts.all.keys()][0]);
		await vi.advanceTimersByTimeAsync(300);
		await discarding;
		const finishing = second.editor.file.finishDiscard();
		await vi.advanceTimersByTimeAsync(300);
		await finishing;
		expect(drafts.latest()).toBeNull();
	});

	it.each([
		['分頁要關了（pagehide）', (t: Awaited<ReturnType<typeof openTab>>) => t.editor.file.pageHidden()],
		['頁面拆掉（換到別的頁面）', (t: Awaited<ReturnType<typeof openTab>>) => t.close()]
	])('還能復原時%s：當下就刪，不等 300 毫秒問別的分頁（頁面等不到）（U63）', async (_, leave) => {
		const drafts = fakeDraftStore();
		drafts.all.set('third', { bytes: writeFlowFile(audioFlow(), {}), savedAt: new Date() });
		const tab = await openTab(drafts, fakeTabs());
		const discarding = tab.editor.file.discardRecent('third');
		await vi.advanceTimersByTimeAsync(300);
		await discarding;
		leave(tab);
		await vi.advanceTimersByTimeAsync(0);
		expect(drafts.all.has('third')).toBe(false);
		expect(tab.editor.file.discarded).toBeNull();
	});

	it('還能復原時另一個分頁打開它、改了，這個分頁才藏起來：不刪，那邊改的還在（codex 審查）', async () => {
		const drafts = fakeDraftStore();
		drafts.all.set('third', { bytes: writeFlowFile(audioFlow(), {}), savedAt: new Date() });
		const tabs = fakeTabs();
		const first = await openTab(drafts, tabs);
		const second = await openTab(drafts, tabs);
		const discarding = first.editor.file.discardRecent('third');
		await vi.advanceTimersByTimeAsync(300);
		await discarding;
		const opening = second.editor.file.openRecent('third');
		await vi.advanceTimersByTimeAsync(300);
		await opening;
		second.session.change(addChant(second.session.flow!));
		await vi.advanceTimersByTimeAsync(1000);
		first.editor.file.pageHidden();
		await vi.advanceTimersByTimeAsync(0);
		expect(drafts.all.has('third')).toBe(true);
	});

	it('還能復原時聽到別的分頁說正在編它：不再問一次，馬上不丟、列回清單（沒等到回答也不刪）（codex 審查）', async () => {
		const drafts = fakeDraftStore();
		drafts.all.set('third', { bytes: writeFlowFile(audioFlow(), {}), savedAt: new Date() });
		const tabs = fakeTabs();
		const first = await openTab(drafts, tabs);
		const discarding = first.editor.file.discardRecent('third');
		await vi.advanceTimersByTimeAsync(300);
		await discarding;
		// 別的分頁說正在編它，之後的問就等不到回答（例：這個分頁已經換到別的頁面）
		tabs().post({ kind: 'editing', id: 'third' });
		expect(first.editor.file.discarded).toBeNull();
		await vi.advanceTimersByTimeAsync(300);
		expect(drafts.all.has('third')).toBe(true);
		expect(first.editor.file.recent).toMatchObject([{ id: 'third' }]);
	});

	it('聽到別的分頁正在編、列回清單的那支：那邊沒回答之後的問（例：分頁睡著了）也照樣標正在編，不能丟（codex 審查）', async () => {
		const drafts = fakeDraftStore();
		drafts.all.set('third', { bytes: writeFlowFile(audioFlow(), {}), savedAt: new Date() });
		const tabs = fakeTabs();
		const first = await openTab(drafts, tabs);
		const discarding = first.editor.file.discardRecent('third');
		await vi.advanceTimersByTimeAsync(300);
		await discarding;
		tabs().post({ kind: 'editing', id: 'third' });
		await vi.advanceTimersByTimeAsync(300);
		expect(first.editor.file.recent).toMatchObject([{ id: 'third', busy: true }]);
	});

	it('兩支都這樣列回清單：兩支都標正在編（codex 審查）', async () => {
		const drafts = fakeDraftStore();
		drafts.all.set('third', { bytes: writeFlowFile(audioFlow(), {}), savedAt: new Date(2026, 9, 1) });
		drafts.all.set('fourth', { bytes: writeFlowFile(audioFlow(), {}), savedAt: new Date(2026, 9, 2) });
		const tabs = fakeTabs();
		const first = await openTab(drafts, tabs);
		const other = tabs();
		for (const id of ['third', 'fourth']) {
			const discarding = first.editor.file.discardRecent(id);
			await vi.advanceTimersByTimeAsync(300);
			await discarding;
			other.post({ kind: 'editing', id });
			await vi.advanceTimersByTimeAsync(300);
		}
		expect(first.editor.file.recent.map((f) => f.busy)).toEqual([true, true]);
	});

	describe('瀏覽器有鎖（Web Locks，#444）', () => {
		// 沒有舊分頁回答時，開檔和刪除會等 300 毫秒。
		async function afterReplies<T>(result: Promise<T>): Promise<T> {
			await vi.advanceTimersByTimeAsync(300);
			return result;
		}
		it.each([false, true])('清第六支草稿時跳過另一頁仍可復原的最舊流程，復原後能開啟原編排與音樂（接手鎖被拒 %s）', async (refused) => {
			const drafts = fakeDraftStore();
			const tabs = fakeTabs({ locks: true });
			const first = await openTab(drafts, tabs);
			const song = new Uint8Array([3, 7, 5]);
			await afterReplies(first.editor.file.open(zip(audioFlow(), { a1: song })));
			await vi.advanceTimersByTimeAsync(1000);
			for (const name of ['第二支', '第三支', '第四支', '第五支']) {
				first.editor.file.create(newFlow(name));
				await vi.advanceTimersByTimeAsync(1000);
			}
			first.editor.file.leaveToHome();
			await vi.advanceTimersByTimeAsync(1000);
			const oldest = first.editor.file.recent.find((d) => d.name === '練習用')!.id;
			expect(await afterReplies(first.editor.file.discardRecent(oldest))).toBe('dropped');
			tabs.opened[0].asleep = true;
			let denyLocks = refused;
			const other = await openTab(drafts, () => {
				const tab = tabs();
				const take = tab.locks!.take;
				tab.locks!.take = (id) => denyLocks ? Promise.reject(new Error('lock refused')) : take(id);
				return tab;
			});
			denyLocks = false;
			other.editor.file.create(newFlow('第六支'));
			await vi.advanceTimersByTimeAsync(2000);
			tabs.opened[0].asleep = false;
			expect(await first.editor.file.undoDiscard()).toBe(true);
			expect(first.editor.file.recent.map((d) => d.name)).toEqual(['第六支', '第五支', '第四支', '第三支', '練習用']);
			await afterReplies(first.editor.file.openRecent(oldest));
			expect(first.session.flow?.actions.map((a) => a.name)).toEqual(['Lib']);
			expect(first.editor.music.bytes(first.session.flow!)).toEqual({ a1: song });
		});

		it('挑中舊草稿後舊分頁寫入新版，清理結束仍能打開最新編排與音樂', async () => {
			const drafts = fakeDraftStore();
			const tabs = fakeTabs({ locks: true });
			const tab = await openTab(drafts, tabs);
			for (const name of ['第一支', '第二支', '第三支', '第四支', '第五支']) {
				tab.editor.file.create(newFlow(name));
				await vi.advanceTimersByTimeAsync(1000);
			}
			const legacy = tabs();
			tab.editor.file.leaveToHome();
			await vi.advanceTimersByTimeAsync(1000);
			const id = tab.editor.file.recent.find((d) => d.name === '第一支')!.id;
			const song = new Uint8Array([6, 2]);
			legacy.listen((msg) => {
				if (msg.kind !== 'editing?' || msg.id !== id) return;
				void drafts.store.save(id, writeFlowFile(audioFlow(), {}), { 'audio/a1.mp3': song });
				legacy.close();
			});
			tab.editor.file.create(newFlow('第六支'));
			await vi.advanceTimersByTimeAsync(2000);
			tab.editor.file.leaveToHome();
			await vi.advanceTimersByTimeAsync(1000);
			await afterReplies(tab.editor.file.openRecent(id));
			expect(tab.session.flow?.name).toBe('練習用');
			expect(tab.editor.music.bytes(tab.session.flow!)).toEqual({ a1: song });
		});

		it('存成新檔換草稿 id，清除舊草稿時仍擋住另一頁開啟舊版', async () => {
			const drafts = fakeDraftStore();
			const tabs = fakeTabs({ locks: true });
			const first = await openTab(drafts, tabs);
			first.editor.file.create(newFlow('原流程'));
			await vi.advanceTimersByTimeAsync(1000);
			const other = await openTab(drafts, tabs);
			const oldId = other.editor.file.recent[0].id;
			first.session.change(addChant(first.session.flow!));
			await first.editor.file.save();
			await afterReplies(other.editor.file.openRecent(oldId));
			expect(other.session.flow).toBeNull();
			expect(other.editor.file.openError).toContain('另一個分頁正在編');
			await other.editor.file.pageShown();
			const saved = other.editor.file.recent.find((d) => d.id !== oldId)!;
			first.close();
			await afterReplies(other.editor.file.openRecent(saved.id));
			expect(other.session.flow?.segments).toHaveLength(1);
		});

		it('丟掉時等舊分頁回答的期間寫入新版，只保留新編排和音樂', async () => {
			const drafts = fakeDraftStore(writeFlowFile(audioFlow(), {}));
			const tabs = fakeTabs({ locks: true });
			const home = await openTab(drafts, tabs);
			const legacy = tabs();
			const song = new Uint8Array([8, 7]);
			legacy.listen((msg) => {
				if (msg.kind !== 'editing?' || msg.id !== 'current') return;
				void drafts.store.save('current', writeFlowFile(flowOf(renameFlow(audioFlow(), '新編排')), {}), { 'audio/a1.mp3': song });
				legacy.close();
			});
			expect(await afterReplies(home.editor.file.discardRecent('current'))).toBe('failed');
			await afterReplies(home.editor.file.finishDiscard());
			await afterReplies(home.editor.file.openRecent('current'));
			expect(home.session.flow?.name).toBe('新編排');
			expect(home.editor.music.bytes(home.session.flow!)).toEqual({ a1: song });
		});

		it('只有舊分頁的頻道回覆時，擋住最近的流程、同一個流程檔和刪除，保留草稿和音樂', async () => {
			const drafts = fakeDraftStore();
			const tabs = fakeTabs({ locks: true });
			const file = zip(audioFlow());
			const tab = await openTab(drafts, tabs);
			await afterReplies(tab.editor.file.open(file));
			tab.editor.file.leaveToHome();
			await vi.advanceTimersByTimeAsync(1000);
			const { id } = tab.editor.file.recent[0];
			const music = { 'audio/a1.mp3': new Uint8Array([1, 2, 3]) };
			await drafts.store.save(id, writeFlowFile(audioFlow(), {}), music);
			const original = await drafts.store.load(id);
			const legacy = tabs();
			legacy.listen((question) => {
				if (question.kind === 'editing?' && question.id === id) legacy.post({ kind: 'editing', id });
			});
			await afterReplies(tab.editor.file.openRecent(id));
			expect(tab.session.flow).toBeNull();
			expect(tab.editor.file.openError).toContain('另一個分頁正在編');
			tab.editor.adapters.pickFlowFile = async () => ({ file, saver: fakeSaver().saver });
			await afterReplies(tab.editor.file.pick());
			expect(tab.session.flow).toBeNull();
			expect(tab.editor.file.openError).toContain('另一個分頁正在編');
			expect(await afterReplies(tab.editor.file.discardRecent(id))).toBe('busy');
			expect(await drafts.store.load(id)).toEqual(original);
		});

		it.each(['第一次', '最後一次'])('%s取鎖被拒，保留草稿和音樂、首頁說沒有丟掉，仍能開檔', async (when) => {
			const drafts = fakeDraftStore();
			const tabs = fakeTabs({ locks: true });
			const bytes = writeFlowFile(audioFlow(), {});
			await drafts.store.save('current', bytes, { 'audio/a1.mp3': new Uint8Array([1, 2]) });
			const original = await drafts.store.load('current');
			const tab = await openTab(drafts, tabs);
			if (when === '最後一次') expect(await afterReplies(tab.editor.file.discardRecent('current'))).toBe('dropped');
			tabs.opened[0].locks!.take = () => Promise.reject(new DOMException('blocked', 'InvalidStateError'));
			if (when === '第一次') expect(await afterReplies(tab.editor.file.discardRecent('current'))).toBe('failed');
			else await afterReplies(tab.editor.file.finishDiscard());
			expect(tab.session.notice).toContain('沒有丟掉');
			expect(tab.editor.file.recent).toMatchObject([{ id: 'current', busy: false }]);
			expect(await drafts.store.load('current')).toEqual(original);
			await afterReplies(tab.editor.file.open(zip(newFlow('對照流程'))));
			expect(tab.session.flow?.name).toBe('對照流程');
		});

		it('另一個首頁讀完也能復原，再開首頁仍能打開原草稿', async () => {
			const drafts = fakeDraftStore();
			const song = new Uint8Array([3, 1]);
			await drafts.store.save('current', writeFlowFile(audioFlow(), {}), { 'audio/a1.mp3': song });
			const original = await drafts.store.load('current');
			const tabs = fakeTabs({ locks: true });
			const first = await openTab(drafts, tabs);
			expect(await afterReplies(first.editor.file.discardRecent('current'))).toBe('dropped');
			first.editor.file.visibilityHidden();
			const other = await openTab(drafts, tabs);
			await vi.advanceTimersByTimeAsync(300);
			expect(other.editor.file.recent).toMatchObject([{ id: 'current' }]);
			expect(await first.editor.file.undoDiscard()).toBe(true);
			first.close();
			other.close();
			const reopened = await openTab(drafts, tabs);
			await afterReplies(reopened.editor.file.openRecent('current'));
			expect(reopened.session.flow?.actions.map((action) => action.name)).toEqual(['Lib']);
			expect(reopened.editor.music.bytes(reopened.session.flow!)).toEqual({ a1: song });
			expect(await drafts.store.load('current')).toEqual(original);
		});

		it.each(['原草稿', '後來修改', '另有分頁正在編', '瀏覽器拒絕取鎖'])('關頁中斷最後的取鎖，下次首頁讀完後安全處理%s', async (scenario) => {
			const drafts = fakeDraftStore();
			const originalSong = new Uint8Array([1, 3]);
			await drafts.store.save('current', writeFlowFile(audioFlow(), {}), { 'audio/a1.mp3': originalSong });
			await drafts.store.save('control', writeFlowFile(newFlow('對照'), {}));
			const tabs = fakeTabs({ locks: true });
			const old = await openTab(drafts, tabs);
			expect(await afterReplies(old.editor.file.discardRecent('current'))).toBe('dropped');
			const otherHome = await openTab(drafts, tabs);
			expect(otherHome.editor.file.recent.some((f) => f.id === 'current')).toBe(true);
			otherHome.close();
			tabs.opened[0].locks!.take = () => new Promise(() => {});
			old.close();
			const music = { 'audio/a1.mp3': new Uint8Array([5, 7]) };
			if (scenario === '後來修改') await drafts.store.save('current', writeFlowFile(flowOf(renameFlow(audioFlow(), '修改後')), {}), music);
			const expected = await drafts.store.load('current');
			const legacy = tabs();
			if (scenario === '另有分頁正在編') legacy.listen((msg) => {
				if (msg.kind === 'editing?' && msg.id === 'current') legacy.post({ kind: 'editing', id: 'current' });
			});
			const reopened = await openTab(drafts, () => {
				const tab = tabs();
				const take = tab.locks!.take;
				if (scenario === '瀏覽器拒絕取鎖') tab.locks!.take = (id) => id === 'current' ? Promise.reject(new Error('lock refused')) : take(id);
				return tab;
			});
			await vi.advanceTimersByTimeAsync(300);
			const deleted = scenario === '原草稿';
			expect(reopened.editor.file.recent.map((f) => f.id).sort()).toEqual(deleted ? ['control'] : ['control', 'current']);
			expect(await drafts.store.load('current')).toEqual(deleted ? null : expected);
			reopened.close();
			legacy.close();
			const again = await openTab(drafts, tabs);
			await vi.advanceTimersByTimeAsync(300);
			expect(again.editor.file.recent.map((f) => f.id).sort()).toEqual(deleted ? ['control'] : ['control', 'current']);
			await afterReplies(again.editor.file.openRecent('current'));
			if (deleted) expect(again.session.flow).toBeNull();
			else {
				expect(again.session.flow?.name).toBe(scenario === '後來修改' ? '修改後' : '練習用');
				expect(again.editor.music.bytes(again.session.flow!)).toEqual({ a1: scenario === '後來修改' ? music['audio/a1.mp3'] : originalSong });
			}
		});

		it('分頁 A 正在編、睡著了不回答：B 的首頁標正在編；打開被擋、丟掉被擋，草稿沒動', async () => {
			const drafts = fakeDraftStore();
			const tabs = fakeTabs({ locks: true });
			const a = await openTab(drafts, tabs);
			a.editor.file.create(newFlow('全國賽'));
			await vi.advanceTimersByTimeAsync(1000);
			tabs.opened[0].asleep = true;
			const b = await openTab(drafts, tabs);
			expect(b.editor.file.recent).toMatchObject([{ name: '全國賽', busy: true }]);
			const saved = drafts.latest();
			const { id } = b.editor.file.recent[0];

			const opening = b.editor.file.openRecent(id);
			await vi.advanceTimersByTimeAsync(300);
			await opening;
			expect(b.session.flow).toBeNull();
			expect(b.editor.file.openError).toBe('打不開「全國賽」：另一個分頁正在編這支流程');

			const discarding = b.editor.file.discardRecent(id);
			await vi.advanceTimersByTimeAsync(0);
			expect(await discarding).toBe('busy');
			expect(drafts.latest()).toBe(saved);
		});

		it('最近的流程裡沒改過的檔，A 正開著：B 點它被擋，說的是檔名（codex 審查）', async () => {
			const drafts = fakeDraftStore();
			const tabs = fakeTabs({ locks: true });
			const a = await openTab(drafts, tabs);
			await afterReplies(a.editor.file.open(zip(audioFlow())));
			await vi.advanceTimersByTimeAsync(1000);
			const b = await openTab(drafts, tabs);
			await afterReplies(b.editor.file.openRecent(b.editor.file.recent[0].id));
			expect(b.session.flow).toBeNull();
			expect(b.editor.file.openError).toBe('打不開「練習用.zip」：另一個分頁正在編這支流程');
		});

		it.each([true, false])('B 點最近的流程、讀草稿的時候 A 改了、回首頁了：B 不開舊的，再點開的是 A 最後改的（Web Locks: %s）', async (locks) => {
			const drafts = fakeDraftStore();
			const tabs = fakeTabs({ locks });
			const a = await openTab(drafts, tabs);
			a.editor.file.create(newFlow('全國賽'));
			await vi.advanceTimersByTimeAsync(1000);
			let meanwhile: (() => Promise<void>) | null = null;
			const store = {
				...drafts.store,
				async load(id: string) {
					const d = await drafts.store.load(id);
					const then = meanwhile;
					meanwhile = null;
					await then?.();
					return d;
				}
			};
			const b = testEditor(null, { draftStore: store, openTabChannel: tabs });
			b.editor.file.connect();
			await vi.advanceTimersByTimeAsync(0);
			const { id } = b.editor.file.recent[0];

			// B 讀草稿讀到一半（讀到的是 A 還沒改的），A 改了、回首頁（寫好草稿、放開鎖）
			meanwhile = async () => {
				a.session.change(addChant(a.session.flow!));
				a.editor.file.leaveToHome();
				await vi.advanceTimersByTimeAsync(0);
			};
			await afterReplies(b.editor.file.openRecent(id));
			expect(a.session.flow).toBeNull();
			expect(b.session.flow).toBeNull();
			expect(b.editor.file.openError).toBe('打不開「全國賽」：另一個分頁正在編這支流程');

			await afterReplies(b.editor.file.openRecent(id));
			expect(b.session.flow?.segments).toHaveLength(1);
		});

		it('分頁 A 關了、沒說「不編了」（被系統收掉）：鎖自己放開，B 打得開、丟得掉', async () => {
			const drafts = fakeDraftStore();
			const tabs = fakeTabs({ locks: true });
			const a = await openTab(drafts, tabs);
			a.editor.file.create(newFlow('全國賽'));
			await vi.advanceTimersByTimeAsync(1000);
			const b = await openTab(drafts, tabs);
			const { id } = b.editor.file.recent[0];
			tabs.opened[0].close();

			const opening = b.editor.file.openRecent(id);
			await vi.advanceTimersByTimeAsync(300);
			await opening;
			expect(b.session.flow?.name).toBe('全國賽');

			b.editor.file.leaveToHome();
			await vi.advanceTimersByTimeAsync(1000);
			expect(await afterReplies(b.editor.file.discardRecent(id))).toBe('dropped');
			await afterReplies(b.editor.file.finishDiscard());
			await vi.advanceTimersByTimeAsync(0);
			expect(drafts.all.has(id)).toBe(false);
		});

		it('分頁 A 存檔後草稿 id 換了：擋的是新的 id，舊的 id 不再擋', async () => {
			const drafts = fakeDraftStore();
			const tabs = fakeTabs({ locks: true });
			const a = await openTab(drafts, tabs);
			a.editor.file.create(newFlow('全國賽'));
			await vi.advanceTimersByTimeAsync(1000);
			const oldId = [...drafts.all.keys()][0];
			await a.editor.file.save();
			await vi.advanceTimersByTimeAsync(1000);
			tabs.opened[0].asleep = true;
			const other = tabs();
			expect(await other.locks!.take(oldId)).not.toBeNull();

			const b = await openTab(drafts, tabs);
			await afterReplies(b.editor.file.open(new File([a.saves[0] as Uint8Array<ArrayBuffer>], '全國賽.zip')));
			expect(b.session.flow).toBeNull();
			expect(b.editor.file.openError).toBe('打不開「全國賽.zip」：另一個分頁正在編這支流程');
		});

		it.each([true, false])('A 存檔時 B 開了存好的檔並修改：A 回首頁提示，保留 B 的草稿（Web Locks: %s）', async (locks) => {
			const drafts = fakeDraftStore();
			const tabs = fakeTabs({ locks });
			let b: Awaited<ReturnType<typeof openTab>> | undefined;
			const a = testEditor(null, {
				draftStore: drafts.store,
				openTabChannel: tabs,
				createSaver: () => ({
					async save(bytes, fileName) {
						b = await openTab(drafts, tabs);
						await afterReplies(b.editor.file.open(new File([bytes as Uint8Array<ArrayBuffer>], fileName)));
						b.session.change(addChant(b.session.flow!));
						await vi.advanceTimersByTimeAsync(1000);
						return 'saved';
					}
				})
			});
			a.editor.file.connect();
			await vi.advanceTimersByTimeAsync(0);
			a.editor.file.create(newFlow('全國賽'));
			await vi.advanceTimersByTimeAsync(1000);

			await a.editor.file.save();
			await vi.advanceTimersByTimeAsync(1000);
			expect(b!.session.flow?.segments).toHaveLength(1);
			expect(draftFlow(drafts.latest()).segments).toHaveLength(1);
			expect(a.session.flow).toBeNull();
			expect(a.session.notice).toBe('另一個分頁正在編這支流程');
		});

		it('分頁 A 開檔、正在問要不要丟掉現在的時進上一頁快取，B 開了那個檔、改了，A 回來按「不存了」：A 不拿檔蓋掉 B 的草稿，回首頁、說另一個分頁正在編（codex 審查）', async () => {
			const drafts = fakeDraftStore();
			const tabs = fakeTabs({ locks: true });
			// 同一個檔（每次包 zip 時間不一樣，草稿 id 就不一樣）
			const same = zip(audioFlow());
			const a = await openTab(drafts, tabs);
			a.editor.file.create(newFlow('全國賽'));
			a.session.change(addChant(a.session.flow!));
			await afterReplies(a.editor.file.open(same));
			expect(a.editor.file.asking).toBe(true);
			a.editor.file.pageHidden();
			a.editor.file.pageClosed();
			tabs.opened[0].asleep = true;

			const b = await openTab(drafts, tabs);
			await afterReplies(b.editor.file.open(same));
			b.session.change(addChant(b.session.flow!));
			await vi.advanceTimersByTimeAsync(1000);
			const edited = drafts.latest();

			tabs.opened[0].asleep = false;
			await afterReplies(a.editor.file.pageShown());
			await a.editor.file.answer('discard');
			await vi.advanceTimersByTimeAsync(1000);
			expect(drafts.latest()).toBe(edited);
			expect(a.session.flow).toBeNull();
			expect(a.session.notice).toBe('另一個分頁正在編這支流程');
		});

		it.each([true, false])('A 從上一頁快取回來時 B 已打開同一支：A 回首頁提示，保留 B 的草稿（Web Locks: %s）', async (locks) => {
			const drafts = fakeDraftStore();
			const tabs = fakeTabs({ locks });
			const a = await openTab(drafts, tabs);
			a.editor.file.create(newFlow('全國賽'));
			await vi.advanceTimersByTimeAsync(1000);
			a.editor.file.pageHidden();
			a.editor.file.pageClosed();
			tabs.opened[0].asleep = true;

			const b = await openTab(drafts, tabs);
			const { id } = b.editor.file.recent[0];
			await afterReplies(b.editor.file.openRecent(id));
			b.session.change(addChant(b.session.flow!));
			await vi.advanceTimersByTimeAsync(1000);
			const edited = drafts.latest();

			tabs.opened[0].asleep = false;
			await afterReplies(a.editor.file.pageShown());
			expect(a.session.flow).toBeNull();
			expect(a.session.notice).toBe('另一個分頁正在編這支流程');
			await vi.advanceTimersByTimeAsync(1000);
			expect(drafts.latest()).toBe(edited);
			expect(b.session.flow?.name).toBe('全國賽');
		});

		it('首頁剛丟掉、還能復原時，沒聽到的分頁打開了它：這邊藏起來也不刪（拿不到鎖）（codex 審查）', async () => {
			const drafts = fakeDraftStore();
			drafts.all.set('third', { bytes: writeFlowFile(audioFlow(), {}), savedAt: new Date() });
			const tabs = fakeTabs({ locks: true });
			const a = await openTab(drafts, tabs);
			expect(await afterReplies(a.editor.file.discardRecent('third'))).toBe('dropped');
			// A 聽不到 B 說「正在編」（例：訊息還沒到、A 正要收起來）
			tabs.opened[0].asleep = true;
			const b = await openTab(drafts, tabs);
			await afterReplies(b.editor.file.openRecent('third'));
			expect(b.session.flow).not.toBeNull();

			a.editor.file.pageHidden();
			await vi.advanceTimersByTimeAsync(0);
			expect(drafts.all.has('third')).toBe(true);
		});

		it('分頁 A 開檔、正在問要不要丟掉現在的：B 開同一個檔被擋；A 取消了，B 打得開', async () => {
			const drafts = fakeDraftStore();
			const tabs = fakeTabs({ locks: true });
			const file = zip(audioFlow());
			const a = await openTab(drafts, tabs);
			a.editor.file.create(newFlow('全國賽'));
			a.session.change(addChant(a.session.flow!));
			await afterReplies(a.editor.file.open(file));
			expect(a.editor.file.asking).toBe(true);
			const b = await openTab(drafts, tabs);
			await afterReplies(b.editor.file.open(file));
			expect(b.editor.file.openError).toBe('打不開「練習用.zip」：另一個分頁正在編這支流程');

			await a.editor.file.answer('cancel');
			await vi.advanceTimersByTimeAsync(0);
			await afterReplies(b.editor.file.open(file));
			expect(b.session.flow?.name).toBe('練習用');
		});

		it('分頁 A 開檔、正在問時 B 的首頁標那一列正在編：A 取消了，B 那一列不再標（codex 審查）', async () => {
			const drafts = fakeDraftStore();
			const tabs = fakeTabs({ locks: true });
			// 同一個檔（每次包 zip 時間不一樣，草稿 id 就不一樣）
			const file = zip(audioFlow());
			// 之前開過這個檔（草稿裡有它），那個分頁關了
			const before = await openTab(drafts, tabs);
			await afterReplies(before.editor.file.open(file));
			await vi.advanceTimersByTimeAsync(1000);
			before.close();
			const a = await openTab(drafts, tabs);
			a.editor.file.create(newFlow('全國賽'));
			a.session.change(addChant(a.session.flow!));
			await afterReplies(a.editor.file.open(file));
			expect(a.editor.file.asking).toBe(true);
			const b = await openTab(drafts, tabs);
			const row = () => b.editor.file.recent.find((f) => f.name === '練習用');
			expect(row()?.busy).toBe(true);

			await a.editor.file.answer('cancel');
			await vi.advanceTimersByTimeAsync(0);
			expect(row()?.busy).toBe(false);
		});

		it.each([true, false])('全上表正在問格子：B 開同一個檔被擋；A 按「繼續記」，B 打得開（Web Locks: %s）', async (locks) => {
			const drafts = fakeDraftStore();
			const tabs = fakeTabs({ locks });
			const file = zip(audioFlow());
			const a = await openTab(drafts, tabs);
			a.editor.file.create(newFlow('全國賽'));
			let stay: (() => void) | undefined;
			a.session.practiceLeave = (_go, keep) => void (stay = keep);
			await afterReplies(a.editor.file.open(file));
			await vi.advanceTimersByTimeAsync(0);
			const b = await openTab(drafts, tabs);
			await afterReplies(b.editor.file.open(file));
			expect(b.editor.file.openError).toBe('打不開「練習用.zip」：另一個分頁正在編這支流程');

			stay!();
			await vi.advanceTimersByTimeAsync(0);
			await afterReplies(b.editor.file.open(file));
			expect(b.session.flow?.name).toBe('練習用');
			expect(a.session.flow?.name).toBe('全國賽');
		});

		it('全上表正在問格子時又開了另一個檔：別頁可開第一個檔，第二個檔要等到按「繼續記」', async () => {
			const drafts = fakeDraftStore();
			const tabs = fakeTabs({ locks: true });
			// 同一個檔（每次包 zip 時間不一樣，草稿 id 就不一樣）
			const first = zip(audioFlow());
			const second = zip(newFlow('第二支'), {}, '第二支.zip');
			const a = await openTab(drafts, tabs);
			a.editor.file.create(newFlow('全國賽'));
			// 跟全上表一樣：又問了一次，上一個問的當作繼續記
			let stay: (() => void) | undefined;
			a.session.practiceLeave = (_go, keep) => {
				stay?.();
				stay = keep;
			};
			await afterReplies(a.editor.file.open(first));
			await afterReplies(a.editor.file.open(second));
			await vi.advanceTimersByTimeAsync(0);
			const b = await openTab(drafts, tabs);
			await afterReplies(b.editor.file.open(second));
			expect(b.editor.file.openError).toBe('打不開「第二支.zip」：另一個分頁正在編這支流程');

			const c = await openTab(drafts, tabs);
			await afterReplies(c.editor.file.open(first));
			expect(c.session.flow?.name).toBe('練習用');

			stay!();
			await vi.advanceTimersByTimeAsync(0);
			await afterReplies(b.editor.file.open(second));
			expect(b.session.flow?.name).toBe('第二支');
		});

		it('本頁同時開同一個檔，第一題的回答不會放開第二題保留的草稿', async () => {
			const drafts = fakeDraftStore();
			const tabs = fakeTabs({ locks: true });
			const a = await openTab(drafts, tabs);
			const b = await openTab(drafts, tabs);
			const file = zip(audioFlow());
			a.editor.file.create(newFlow('全國賽'));
			const stays: (() => void)[] = [];
			a.session.practiceLeave = (_go, stay) => stays.push(stay!);

			await afterReplies(Promise.all([a.editor.file.open(file), a.editor.file.open(file)]));
			expect(stays).toHaveLength(2);
			stays[0]();
			await afterReplies(b.editor.file.open(file));
			expect(b.editor.file.openError).toContain('另一個分頁正在編');

			stays[1]();
			await afterReplies(b.editor.file.open(file));
			expect(b.session.flow?.name).toBe('練習用');
			expect(a.session.flow?.name).toBe('全國賽');
		});

		it('分頁 A 全上表改過格子、開檔時正在問格子：按「丟掉」，A 開好了、一直拿著鎖，B 開同一個檔被擋（#445）', async () => {
			const drafts = fakeDraftStore();
			const tabs = fakeTabs({ locks: true });
			const file = zip(audioFlow());
			const a = await openTab(drafts, tabs);
			a.editor.file.create(newFlow('全國賽'));
			let discard: (() => void) | undefined;
			a.session.practiceLeave = (go) => void (discard = go);
			await afterReplies(a.editor.file.open(file));
			await vi.advanceTimersByTimeAsync(0);
			const b = await openTab(drafts, tabs);
			await afterReplies(b.editor.file.open(file));
			expect(b.editor.file.openError).toBe('打不開「練習用.zip」：另一個分頁正在編這支流程');

			a.session.practiceLeave = null;
			discard!();
			await vi.advanceTimersByTimeAsync(0);
			expect(a.session.flow?.name).toBe('練習用');
			await afterReplies(b.editor.file.open(file));
			expect(b.session.flow).toBeNull();
			expect(b.editor.file.openError).toBe('打不開「練習用.zip」：另一個分頁正在編這支流程');
		});

		it('換上的這支，鎖卻在別的分頁手上：回首頁、說另一個分頁正在編，不跟那邊一起編（#444）', async () => {
			const drafts = fakeDraftStore();
			const tabs = fakeTabs({ locks: true });
			const a = await openTab(drafts, tabs);
			a.editor.file.create(newFlow('全國賽'));
			await vi.advanceTimersByTimeAsync(1000);
			const id = [...drafts.all.keys()][0];
			// 鎖放掉了（例：Safari 進上一頁快取），還沒 pageShown 就有改動、又說正在編這支
			a.editor.file.pageClosed();
			tabs.hold(id);
			a.session.change(addChant(a.session.flow!));
			await vi.advanceTimersByTimeAsync(0);
			expect(a.session.flow).toBeNull();
			expect(a.session.notice).toBe('另一個分頁正在編這支流程');
		});

		it('從上一頁快取回來、沒人打開這支：照樣編，又拿著鎖', async () => {
			const drafts = fakeDraftStore();
			const tabs = fakeTabs({ locks: true });
			const a = await openTab(drafts, tabs);
			a.editor.file.create(newFlow('全國賽'));
			await vi.advanceTimersByTimeAsync(1000);
			a.editor.file.pageHidden();
			a.editor.file.pageClosed();
			await afterReplies(a.editor.file.pageShown());
			expect(a.session.flow?.name).toBe('全國賽');
			const b = await openTab(drafts, tabs);
			expect(b.editor.file.recent).toMatchObject([{ name: '全國賽', busy: true }]);
		});
	});
});

describe('流程檔：「回首頁」（選單、雲端流程的上方列、窄螢幕）', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('有改動（還沒停手 1 秒）：不問（U10），回首頁前就把改過的寫進草稿，最近的流程寫還沒存，打開改的還在', async () => {
		const { editor, session } = await connected();
		await editor.file.open(zip(audioFlow(), { a1: new Uint8Array([7, 7]) }));
		session.change(addChant(session.flow!));
		editor.file.leaveToHome();
		expect(editor.file.asking).toBe(false);
		await vi.advanceTimersByTimeAsync(0);
		expect(session.flow).toBeNull();
		expect(editor.file.recent).toMatchObject([{ name: '練習用', unsaved: true }]);
		await editor.file.openRecent(editor.file.recent[0].id);
		expect(session.flow!.segments.map((s) => s.kind)).toEqual(['music', 'chant']);
	});

	it('回首頁存草稿失敗時不關掉流程：改過的還在，說存不進草稿（codex 審查）', async () => {
		const { editor, session, drafts } = await connected();
		editor.file.create(newFlow('全國賽'));
		await vi.advanceTimersByTimeAsync(1000);
		drafts.store.save = () => Promise.reject(new Error('QuotaExceededError'));
		session.change(addChant(session.flow!));
		editor.file.leaveToHome();
		await vi.advanceTimersByTimeAsync(0);
		expect(session.flow?.segments.map((s) => s.kind)).toEqual(['chant']);
		expect(session.notice).toBe('存不進草稿（這台的空間不夠、或瀏覽器不讓存），還沒回首頁：先存檔，修改才不會不見');
		expect(editor.file.savingHome).toBe(false);
	});

	it('回首頁時同樣的修改還在寫草稿、後來寫失敗：也不關掉流程（codex 審查）', async () => {
		const { editor, session, drafts } = await connected();
		await editor.file.open(zip(audioFlow(), { a1: new Uint8Array([7, 7]) }));
		let fail = (_: Error) => {};
		drafts.store.save = () => new Promise((_, reject) => (fail = reject));
		session.change(addChant(session.flow!));
		await vi.advanceTimersByTimeAsync(0);
		editor.file.leaveToHome();
		fail(new Error('QuotaExceededError'));
		await vi.advanceTimersByTimeAsync(0);
		expect(session.flow?.segments.map((s) => s.kind)).toEqual(['music', 'chant']);
	});

	/** 連音樂寫的那次先擋著（fail 讓它寫不進去），只寫流程的照常寫；fail 之後的寫照 later 決定。 */
	function musicWriteHeld(drafts: ReturnType<typeof fakeDraftStore>) {
		const save = drafts.store.save;
		const held = { fail: () => {}, later: save };
		drafts.store.save = (id, bytes, music) => {
			if (!music) return save(id, bytes);
			return new Promise((_, reject) => (held.fail = () => reject(new Error('QuotaExceededError'))));
		};
		return {
			fail(later: typeof save) {
				drafts.store.save = later;
				held.fail();
			},
			save
		};
	}

	it('取消開另一份已存的流程後，原草稿仍會補寫音樂', async () => {
		const { editor, session, drafts } = await connected();
		const other = zip(newFlow('另一支'));
		await editor.file.open(other);
		await editor.file.open(zip(audioFlow(), { a1: new Uint8Array([7, 7]) }));
		const held = musicWriteHeld(drafts);
		session.change(addChant(session.flow!));
		await vi.advanceTimersByTimeAsync(0);
		session.change(addChant(session.flow!));
		await vi.advanceTimersByTimeAsync(1000);
		await editor.file.open(other);
		await editor.file.answer('cancel');
		held.fail(held.save);
		await vi.advanceTimersByTimeAsync(0);
		const draft = [...drafts.all.values()].find(d => read(d.bytes).flow.name === session.flow!.name)!;
		expect(Object.values(draft.music ?? {})).toEqual([new Uint8Array([7, 7])]);
	});

	it('只寫編排也失敗，但最新編排和音樂補寫成功，便可回首頁', async () => {
		const { editor, session, drafts } = await connected();
		await editor.file.open(zip(audioFlow(), { a1: new Uint8Array([7, 7]) }));
		const held = musicWriteHeld(drafts);
		session.change(addChant(session.flow!));
		await vi.advanceTimersByTimeAsync(0);
		drafts.store.save = async () => { throw new Error('寫入編排失敗'); };
		session.change(addChant(session.flow!));
		editor.file.leaveToHome();
		await vi.advanceTimersByTimeAsync(0);
		held.fail(held.save);
		await vi.advanceTimersByTimeAsync(0);
		expect(session.flow).toBeNull();
		await editor.file.openRecent(editor.file.recent[0].id);
		expect(session.flow!.segments).toHaveLength(3);
		expect(editor.music.bytes(session.flow!)).toEqual({ a1: new Uint8Array([7, 7]) });
	});

	it('回首頁時音樂還在寫、之後只寫流程的寫好了、音樂才寫失敗：連音樂再寫一次，草稿裡有音樂才回首頁（codex 審查）', async () => {
		const { editor, session, drafts } = await connected();
		await editor.file.open(zip(audioFlow(), { a1: new Uint8Array([7, 7]) }));
		const held = musicWriteHeld(drafts);
		session.change(addChant(session.flow!));
		await vi.advanceTimersByTimeAsync(0);
		session.change(addChant(session.flow!));
		editor.file.leaveToHome();
		await vi.advanceTimersByTimeAsync(0);
		held.fail(held.save);
		await vi.advanceTimersByTimeAsync(0);
		expect(session.flow).toBeNull();
		const [d] = [...drafts.all.values()];
		expect(Object.keys(d.music ?? {})).toHaveLength(1);
		expect(readFlowFile(d.bytes)).toMatchObject({ kind: 'ok', flow: { segments: [{}, {}, {}] } });
	});

	it.each(['含音樂', '只寫流程'])('回首頁等候%s的寫入：音樂失敗時共用一次補寫，重開得到最後編排與音樂（#446）', async (waitingFor) => {
		const { editor, session, drafts } = await connected();
		await editor.file.open(zip(audioFlow(), { a1: new Uint8Array([7, 7]) }));
		const held = musicWriteHeld(drafts);
		// 第一次改連音樂寫（擋著）；先按回首頁時，已經開始的修改仍可能在等候中送出
		session.change(addChant(session.flow!));
		await vi.advanceTimersByTimeAsync(0);
		if (waitingFor === '含音樂') editor.file.leaveToHome();
		session.change(addChant(session.flow!));
		await vi.advanceTimersByTimeAsync(1000);
		session.change(addChant(session.flow!));
		if (waitingFor === '只寫流程') editor.file.leaveToHome();
		else editor.file.pageHidden();
		await vi.advanceTimersByTimeAsync(0);
		let musicWrites = 0;
		held.fail((id, bytes, music) => {
			if (music) musicWrites += 1;
			return held.save(id, bytes, music);
		});
		await vi.advanceTimersByTimeAsync(0);
		expect(musicWrites).toBe(1);
		expect(session.flow).toBeNull();
		await editor.file.openRecent(editor.file.recent[0].id);
		expect(session.flow!.segments.map((segment) => segment.kind)).toEqual(['music', 'chant', 'chant', 'chant']);
		expect(editor.music.bytes(session.flow!)).toEqual({ a1: new Uint8Array([7, 7]) });
	});

	it('補寫音樂當下拋錯，留在流程並能再次回首頁', async () => {
		const { editor, session, drafts } = await connected();
		await editor.file.open(zip(audioFlow(), { a1: new Uint8Array([7, 7]) }));
		const held = musicWriteHeld(drafts);
		session.change(addChant(session.flow!));
		await vi.advanceTimersByTimeAsync(0);
		session.change(addChant(session.flow!));
		editor.file.leaveToHome();
		await vi.advanceTimersByTimeAsync(0);
		held.fail(() => { throw new Error('無法產生完整草稿'); });
		await vi.advanceTimersByTimeAsync(0);
		expect(session.flow).not.toBeNull();
		expect(editor.file.savingHome).toBe(false);
		drafts.store.save = held.save;
		editor.file.leaveToHome();
		await vi.advanceTimersByTimeAsync(0);
		expect(session.flow).toBeNull();
	});

	it('回首頁時音樂寫失敗、連音樂再寫一次也失敗：不關掉流程，說存不進草稿（codex 審查）', async () => {
		const { editor, session, drafts } = await connected();
		await editor.file.open(zip(audioFlow(), { a1: new Uint8Array([7, 7]) }));
		const held = musicWriteHeld(drafts);
		session.change(addChant(session.flow!));
		await vi.advanceTimersByTimeAsync(0);
		session.change(addChant(session.flow!));
		editor.file.leaveToHome();
		await vi.advanceTimersByTimeAsync(0);
		// 等補寫時，另一個已開始的修改也進了草稿。補寫失敗仍須告知教練。
		const repair = Promise.withResolvers<void>();
		let repairs = 0;
		held.fail((id, bytes, music) => {
			if (!music) return held.save(id, bytes);
			repairs++;
			return repair.promise;
		});
		await vi.advanceTimersByTimeAsync(0);
		session.change(addChant(session.flow!));
		editor.file.pageHidden();
		repair.reject(new Error('QuotaExceededError'));
		await vi.advanceTimersByTimeAsync(0);
		expect(repairs).toBe(1);
		expect(session.flow?.segments).toHaveLength(4);
		expect(session.notice).toBe('存不進草稿（這台的空間不夠、或瀏覽器不讓存），還沒回首頁：先存檔，修改才不會不見');
	});

	it('打開時還在讀草稿（還沒讀完）就新建、改了、回首頁：照樣寫進草稿（codex 審查）', async () => {
		const drafts = fakeDraftStore();
		const list = drafts.store.list;
		// 打開時讀最近的流程那次先擋著（之後的照常）
		let listed = () => {};
		drafts.store.list = () => {
			drafts.store.list = list;
			return new Promise((done) => (listed = () => void list().then(done)));
		};
		const { editor, session } = testEditor(null, { draftStore: drafts.store });
		editor.file.connect();
		await vi.advanceTimersByTimeAsync(0);
		editor.file.create(newFlow('全國賽'));
		session.change(addChant(session.flow!));
		editor.file.leaveToHome();
		await vi.advanceTimersByTimeAsync(0);
		expect(session.flow).toBeNull();
		expect(drafts.all.size).toBe(1);
		listed();
	});

	it('回首頁要等草稿寫好：等的時候凍住編輯器（savingHome），寫好了解開、回首頁（codex 審查）', async () => {
		const { editor, session, drafts } = await connected();
		editor.file.create(newFlow('全國賽'));
		await vi.advanceTimersByTimeAsync(1000);
		const save = drafts.store.save;
		let saved = () => {};
		drafts.store.save = (...args) => new Promise((done) => (saved = () => void save(...args).then(done)));
		session.change(addChant(session.flow!));
		editor.file.leaveToHome();
		await vi.advanceTimersByTimeAsync(0);
		expect(editor.file.savingHome).toBe(true);
		expect(session.flow).not.toBeNull();
		saved();
		await vi.advanceTimersByTimeAsync(0);
		expect(editor.file.savingHome).toBe(false);
		expect(session.flow).toBeNull();
	});

	it('回首頁等草稿寫好時，之前按著的拖曳放開了（時間軸拖動作，放開才改流程）：再寫一次，草稿是放開後的樣子才回首頁（codex 審查）', async () => {
		const { editor, session, drafts } = await connected();
		editor.file.create(newFlow('全國賽'));
		await vi.advanceTimersByTimeAsync(1000);
		const save = drafts.store.save;
		const held: (() => void)[] = [];
		drafts.store.save = (...args) => new Promise((done) => held.push(() => void save(...args).then(done)));
		session.change(addChant(session.flow!));
		editor.file.leaveToHome();
		await vi.advanceTimersByTimeAsync(0);
		session.change(addChant(session.flow!));
		held.shift()!();
		await vi.advanceTimersByTimeAsync(0);
		expect(session.flow).not.toBeNull();
		expect(editor.file.savingHome).toBe(true);
		held.shift()!();
		await vi.advanceTimersByTimeAsync(0);
		expect(session.flow).toBeNull();
		expect(draftFlow(drafts.latest()).segments).toHaveLength(2);
	});

	it.each(['完成', '逾時'])('換流程後又打開同一份草稿，前一次回首頁%s不影響這次等候', async (outcome) => {
		const { editor, session, drafts } = await connected();
		editor.file.create(newFlow('全國賽'));
		editor.file.leaveToHome();
		await vi.advanceTimersByTimeAsync(0);
		const id = editor.file.recent[0].id;
		await editor.file.openRecent(id);

		// 寫入已送出，儲存的回覆還沒來。
		const save = drafts.store.save;
		const first = Promise.withResolvers<void>();
		drafts.store.save = async (...args) => {
			drafts.store.save = save;
			await save(...args);
			await first.promise;
		};
		session.change(addChant(session.flow!));
		editor.file.leaveToHome();
		await vi.advanceTimersByTimeAsync(5000);
		editor.file.create(newFlow('另一支'));
		expect(editor.file.savingHome).toBe(false);
		await editor.file.openRecent(id);
		session.change(addChant(session.flow!));

		if (outcome === '完成') {
			first.resolve();
			await vi.advanceTimersByTimeAsync(0);
			expect(session.flow?.segments).toHaveLength(2);
			editor.file.leaveToHome();
		} else {
			const second = Promise.withResolvers<void>();
			drafts.store.save = async (...args) => {
				await save(...args);
				await second.promise;
			};
			editor.file.leaveToHome();
			await vi.advanceTimersByTimeAsync(5000);
			expect(editor.file.savingHome).toBe(true);
			expect(session.flow?.segments).toHaveLength(2);
			second.resolve();
		}
		await vi.advanceTimersByTimeAsync(0);
		expect(session.flow).toBeNull();
		await editor.file.openRecent(id);
		expect(session.flow?.segments).toHaveLength(2);
	});

	it('開檔沒改過就回首頁：不凍住，當下就回去（#407）', async () => {
		const { editor, session } = await connected();
		await editor.file.open(zip(audioFlow(), { a1: new Uint8Array([7, 7]) }));
		editor.file.leaveToHome();
		expect(editor.file.savingHome).toBe(false);
		expect(session.flow).toBeNull();
	});

	it('剛新建、沒改過就回首頁、存不進草稿：不關掉流程（名字、場地設定還在），說存不進草稿（codex 審查）', async () => {
		const { editor, session, drafts } = await connected();
		drafts.store.save = () => Promise.reject(new Error('QuotaExceededError'));
		editor.file.create(newFlow('全國賽'));
		editor.file.leaveToHome();
		await vi.advanceTimersByTimeAsync(0);
		expect(session.flow?.name).toBe('全國賽');
		expect(session.notice).toBe('存不進草稿（這台的空間不夠、或瀏覽器不讓存），還沒回首頁：先存檔，修改才不會不見');
	});

	it('回首頁寫草稿 10 秒還沒寫完：解開、不關掉流程，說存不進草稿（codex 審查）', async () => {
		const { editor, session, drafts } = await connected();
		editor.file.create(newFlow('全國賽'));
		await vi.advanceTimersByTimeAsync(1000);
		drafts.store.save = () => new Promise(() => {});
		session.change(addChant(session.flow!));
		editor.file.leaveToHome();
		await vi.advanceTimersByTimeAsync(9999);
		expect(editor.file.savingHome).toBe(true);
		await vi.advanceTimersByTimeAsync(1);
		expect(editor.file.savingHome).toBe(false);
		expect(session.flow?.segments).toHaveLength(1);
		expect(session.notice).toBe('存不進草稿（這台的空間不夠、或瀏覽器不讓存），還沒回首頁：先存檔，修改才不會不見');
	});

	it('回首頁寫草稿 10 秒沒寫完、再按一次回首頁：重新寫一次，不再等卡住的那一次（codex 審查）', async () => {
		const { editor, session, drafts } = await connected();
		editor.file.create(newFlow('全國賽'));
		await vi.advanceTimersByTimeAsync(1000);
		const save = drafts.store.save;
		let calls = 0;
		drafts.store.save = () => (calls++, new Promise(() => {}));
		session.change(addChant(session.flow!));
		editor.file.leaveToHome();
		await vi.advanceTimersByTimeAsync(10_000);
		drafts.store.save = (...args) => (calls++, save(...args));
		editor.file.leaveToHome();
		await vi.advanceTimersByTimeAsync(0);
		expect(calls).toBe(2);
		expect(session.flow).toBeNull();
	});

	it('回首頁寫草稿當場出錯（這台時鐘在 2100 年、ZIP 寫不出來）：不卡在凍住，解開、留在原處，說存不進草稿（codex 審查）', async () => {
		const { editor, session } = await connected();
		editor.file.create(newFlow('全國賽'));
		await vi.advanceTimersByTimeAsync(1000);
		vi.setSystemTime(new Date('2100-01-01T12:00:00Z'));
		session.change(addChant(session.flow!));
		editor.file.leaveToHome();
		await vi.advanceTimersByTimeAsync(0);
		expect(editor.file.savingHome).toBe(false);
		expect(session.flow?.segments).toHaveLength(1);
		expect(session.notice).toBe('存不進草稿（這台的空間不夠、或瀏覽器不讓存），還沒回首頁：先存檔，修改才不會不見');
	});

	it('表單裡打了字還沒送出（加隊員、新動作）：先問；「取消」留著，「不要了」才回首頁，改過的照樣留在草稿裡（B25）', async () => {
		const pendingInput = fakePendingInput();
		const drafts = fakeDraftStore();
		const { editor, session } = testEditor(null, { draftStore: drafts.store, pendingInput });
		editor.file.connect();
		await vi.advanceTimersByTimeAsync(0);
		editor.file.create(newFlow('全國賽'));
		session.change(addChant(session.flow!));
		pendingInput.unsentForm = true;
		editor.file.leaveToHome();
		expect(editor.file.asking).toBe(true);
		expect(editor.file.askingChanges).toBe(false);
		expect(editor.file.askingTyped).toBe(true);
		// 只是打的字：沒有先存檔
		await editor.file.answer('save');
		expect(editor.file.asking).toBe(true);
		await editor.file.answer('cancel');
		expect(session.flow!.name).toBe('全國賽');

		editor.file.leaveToHome();
		await editor.file.answer('discard');
		await vi.advanceTimersByTimeAsync(0);
		expect(session.flow).toBeNull();
		expect(editor.file.recent).toMatchObject([{ name: '全國賽', unsaved: true }]);
	});

	it('存好了馬上回首頁、關分頁：存檔當下就寫好草稿，之後不再寫整個檔（B10）', async () => {
		const { editor, session, drafts, saves } = await connected();
		await editor.file.open(zip(audioFlow(), { a1: new Uint8Array([7, 7]) }));
		session.change(addChant(session.flow!));
		await editor.file.save();
		expect(drafts.latest()).toEqual(saves[0]);
		const written = drafts.writes.length;
		editor.file.pageHidden();
		editor.file.leaveToHome();
		await vi.advanceTimersByTimeAsync(1000);
		expect(drafts.writes.length).toBe(written);
		expect(editor.file.recent).toMatchObject([{ name: '練習用', unsaved: false }]);
	});

	it('剛建好、沒改過的流程：不問，回到首頁，留在草稿裡，列在最近的流程（寫建好的時間：沒改過，回首頁不再寫，B27）', async () => {
		const { editor, session } = await connected();
		vi.setSystemTime(new Date(2026, 10, 5, 14, 3));
		editor.file.create(newFlow('全國賽'));
		vi.setSystemTime(new Date(2026, 10, 5, 14, 9));
		await editor.file.leaveToHome();
		expect(editor.file.asking).toBe(false);
		await vi.advanceTimersByTimeAsync(0);
		expect(session.flow).toBeNull();
		expect(editor.file.recent).toMatchObject([{ name: '全國賽', savedAt: new Date(2026, 10, 5, 14, 3) }]);
		await editor.file.openRecent(editor.file.recent[0].id);
		expect(session.flow!.name).toBe('全國賽');
	});

	it('剛開、沒改過的流程檔：直接回首頁，不問，列在最近的流程（沒改過）；打開不算未存', async () => {
		const { editor, session } = await connected();
		await editor.file.open(zip(audioFlow()));
		await editor.file.leaveToHome();
		await vi.advanceTimersByTimeAsync(1000);
		expect(session.flow).toBeNull();
		expect(editor.file.recent).toMatchObject([{ name: '練習用', unsaved: false }]);
		await editor.file.openRecent(editor.file.recent[0].id);
		expect(session.flow!.name).toBe('練習用');
		expect(session.unsaved).toBe(false);
	});
});
