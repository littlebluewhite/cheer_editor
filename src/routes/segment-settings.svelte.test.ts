// 段設定（#153）：波形畫整個音樂檔、八拍數和長度好算、同一個檔沿用 BPM、延遲校正好輸入。
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { addAction, addSegment, createFlow, insertFormation, loadSegmentAudio, recordAttempt, updateSegment, type Flow } from '#lib/core';
import type { DecodedAudio } from '#lib/audio/decode.js';
import { createFakeEngine } from '#lib/audio/fake-engine.js';
import { flowOf, libSample } from '#lib/test-flows.js';
import { editorPage } from '#lib/test-fakes.js';
import Page from './+page.svelte';

// 畫面送的每一步都帶亂數的步驟 id，新東西的 id 是亂數（ADR 0014）。這個檔的測試照舊用編號的 id（m1、x1…）找東西，
// 所以不算步驟 id：新東西照舊發下一個編號。亂數的 id 在核心測試（commands、flow-file）和 ask-ids.test.ts 測。
vi.mock('#lib/core/ids.js', async (load) => ({
	...(await load<typeof import('#lib/core/ids.js')>()),
	inStep: <R>(_stepId: string, run: () => R) => run()
}));

// jsdom 沒有 scrollIntoView。
Element.prototype.scrollIntoView = () => {};

const oneMusic = () =>
	flowOf(addSegment(flowOf(createFlow({ name: '全國賽', field: { strips: 9, layout: 'vertical' } })), 'music'));

/** 編輯頁開著 flow；音樂檔解碼出來都是 durationSec 秒。a1：流程裡的 a1 已經解碼好（跟開檔一樣）。 */
async function open(flow: Flow, durationSec: number, a1 = false, engine = createFakeEngine()) {
	const decode = async (): Promise<DecodedAudio> => ({ durationSec, peaks: Array(durationSec * 10).fill(0.5) });
	const page = editorPage(flow, { decode, createEngine: () => engine });
	if (a1) page.editor.switchMusic(await page.editor.readMusic({ a1: new Uint8Array(8) }));
	render(Page, page.props);
	return page;
}

const settings = async (label: string) => {
	await fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${label}`) }));
	return within(screen.getByRole('dialog', { name: `${label} 設定` }));
};

const field = (dialog: ReturnType<typeof within>, label: string) => dialog.getByLabelText(label) as HTMLInputElement;

describe('段設定的音樂檔', () => {
	it('第一次載入 30 秒的音樂（150 BPM）：八拍數自動照長度算好，算一步', async () => {
		const { session } = await open(oneMusic(), 30);
		const dialog = await settings('音樂 1');
		const file = new File([new Uint8Array([1])], '主歌.mp3', { type: 'audio/mpeg' });
		await fireEvent.change(dialog.getByLabelText('載入音樂檔'), { target: { files: [file] } });
		// 30 × 150 ÷ 60 = 75 拍 = 10 個八拍，最後一個 3 拍
		await vi.waitFor(() => expect(field(dialog, '八拍數').value).toBe('10'));
		expect(field(dialog, '最後一個八拍有幾拍').value).toBe('3');
		// 算好了：不提醒段比音樂長（只有「BPM 還是預設的」那個提醒，U06）
		expect(dialog.getAllByRole('note').map((n) => n.textContent)).toEqual([expect.stringContaining('BPM 還是預設的 150')]);
		session.undo();
		expect(session.flow!.segments[0]).toMatchObject({ audioId: null, halfBeats: 128 });
	});

	it('載入音樂後檔案欄位清空：復原後再選同一個檔，瀏覽器照樣會通知', async () => {
		await open(oneMusic(), 30);
		const dialog = await settings('音樂 1');
		const input = dialog.getByLabelText('載入音樂檔') as HTMLInputElement;
		// jsdom 的檔案欄位 value 一直是空的：換成記得設過什麼的假 value
		let value = 'C:\\fakepath\\主歌.mp3';
		Object.defineProperty(input, 'value', { configurable: true, get: () => value, set: (v: string) => (value = v) });
		const file = new File([new Uint8Array([1])], '主歌.mp3', { type: 'audio/mpeg' });
		await fireEvent.change(input, { target: { files: [file] } });
		expect(value).toBe('');
	});

	it('第二段選同一個檔：BPM 跟第一段一樣，第一拍接在第一段後面', async () => {
		let flow = flowOf(loadSegmentAudio(oneMusic(), 's1', '歌.mp3'));
		flow = flowOf(updateSegment(flow, 's1', { bpm: 120, eights: 4 }));
		flow = flowOf(addSegment(flow, 'music'));
		await open(flow, 90, true);
		const dialog = await settings('音樂 2');
		await fireEvent.change(dialog.getByLabelText('用已載入的音樂'), { target: { value: 'a1' } });
		expect(field(dialog, 'BPM').value).toBe('120');
		// 120 BPM、4 個八拍 = 16 秒
		expect(field(dialog, '第一拍（秒）').value).toBe('16');
	});

	it('兩段用同一個檔又重疊：警告會重播哪一截', async () => {
		let flow = flowOf(loadSegmentAudio(oneMusic(), 's1', '歌.mp3'));
		flow = flowOf(addSegment(flow, 'music'));
		flow = flowOf(updateSegment(flow, 's2', { audioId: 'a1' }));
		await open(flow, 90, true);
		const dialog = await settings('音樂 1');
		expect(dialog.queryByRole('note')).toBeNull();
		// 8 → 10 個八拍：音樂 1 用到 0 到 32 秒，音樂 2 從 25.6 秒起
		await fireEvent.change(field(dialog, '八拍數'), { target: { value: '10' } });
		expect(dialog.getByRole('note').textContent).toContain('跟音樂 2 用同一個音樂檔，有 6.4 秒重疊');
	});
});

describe('段設定的長度', () => {
	it('照音樂長度算出零頭後，自己改八拍數：最後一個八拍回到 8 拍', async () => {
		await open(flowOf(loadSegmentAudio(oneMusic(), 's1', '歌.mp3')), 30, true);
		const dialog = await settings('音樂 1');
		await fireEvent.click(dialog.getByRole('button', { name: '照音樂長度算' }));
		expect(field(dialog, '最後一個八拍有幾拍').value).toBe('3');
		await fireEvent.change(field(dialog, '八拍數'), { target: { value: '4' } });
		expect(field(dialog, '八拍數').value).toBe('4');
		expect(field(dialog, '最後一個八拍有幾拍').value).toBe('8');
	});

	it('照音樂長度算要縮短：確認框寫會縮成多長（U90）', async () => {
		// 4 個八拍的段、3-1 有小A 的騰翻；音樂 4 秒（150 BPM 是 10 拍）：縮成 1 個八拍又 2 拍，騰翻放不下
		const flow = flowOf(
			addAction(flowOf(loadSegmentAudio(libSample(), 's1', '歌.mp3')), {
				segmentId: 's1',
				category: 'tumbling',
				name: '',
				start: 32,
				length: 8,
				note: '',
				members: [{ memberId: 'm2', role: null }]
			})
		);
		await open(flow, 4, true);
		const dialog = await settings('音樂 1');
		await fireEvent.click(dialog.getByRole('button', { name: '照音樂長度算' }));
		expect(dialog.getByRole('alertdialog').querySelector('p')!.textContent).toBe('音樂 1 縮短成 1 個八拍又 2 拍（4.0 秒）後，放不進段裡的刪掉');
	});
});

describe('刪段的確認框（U136）', () => {
	/** 音樂 2（12.8 秒起，8 個八拍）裡 40 個「技巧」（小美，一拍一個）、2 張站位。 */
	function crowded(): Flow {
		let flow = flowOf(addSegment(libSample(), 'music'));
		for (let i = 0; i < 40; i++) {
			flow = flowOf(
				addAction(flow, { segmentId: 's2', category: 'stunt', name: '', start: i * 2, length: 2, note: '', members: [{ memberId: 'm1', role: null }] })
			);
		}
		for (const sec of [12.8 + 3.2, 12.8 + 6.4]) flow = flowOf(insertFormation(flow, sec));
		return flow;
	}

	it('寫出總數；同名的動作超過 10 條先收成一行', async () => {
		await open(crowded(), 30);
		const dialog = await settings('音樂 2');
		await fireEvent.click(dialog.getByRole('button', { name: '刪除這一段' }));
		const confirm = within(dialog.getByRole('alertdialog'));
		expect(confirm.getByText(/^刪掉音樂 2/).textContent).toBe('刪掉音樂 2，下面這些也會一起刪掉（40 個動作、2 張站位）');
		expect(confirm.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
			'動作「技巧」共 40 個，1-1 到 5-8',
			'站位 2（2-1）',
			'站位 3（3-1）'
		]);
	});
});

describe('段縮短時的重複範圍（U87）', () => {
	it('B 在新的段尾後面：B 夾到段尾，重複照開，提示說移了', async () => {
		const { editor, session } = await open(libSample(), 30);
		editor.playback.useRange({ a: { segmentId: 's1', at: 16 }, b: { segmentId: 's1', at: 54 } });
		const dialog = await settings('音樂 1');
		await fireEvent.change(field(dialog, '八拍數'), { target: { value: '3' } });
		expect(editor.playback.rangeAt).toEqual({ a: { segmentId: 's1', at: 16 }, b: { segmentId: 's1', at: 48 } });
		expect(editor.playback.repeat).toBe(true);
		expect(session.notice).toBe('已改音樂 1 的八拍數；重複範圍的 B 移到新的段尾');
	});

	it('A 也在段外：範圍放不下就拿掉，提示說拿掉了', async () => {
		const { editor, session } = await open(libSample(), 30);
		editor.playback.useRange({ a: { segmentId: 's1', at: 40 }, b: { segmentId: 's1', at: 54 } });
		const dialog = await settings('音樂 1');
		await fireEvent.change(field(dialog, '八拍數'), { target: { value: '2' } });
		expect(editor.playback.rangeAt).toBeNull();
		expect(session.notice).toBe('已改音樂 1 的八拍數；重複範圍放不下，拿掉了');
	});
});

describe('段設定的數字欄用共用解析（#410）', () => {
	it('BPM 打全形「１３０」：收下，欄位改成顯示 130；再打一樣的「１３０ 」、「130.0」也顯示 130（U134）', async () => {
		const { session } = await open(oneMusic(), 30);
		const dialog = await settings('音樂 1');
		const bpm = field(dialog, 'BPM');
		await fireEvent.change(bpm, { target: { value: '１３０' } });
		expect(session.flow!.segments[0]).toMatchObject({ bpm: 130 });
		expect(bpm.value).toBe('130');
		await fireEvent.change(bpm, { target: { value: '１３０ ' } });
		expect(bpm.value).toBe('130');
		await fireEvent.change(bpm, { target: { value: '130.0' } });
		expect(bpm.value).toBe('130');
	});

	it('BPM、第一拍、八拍數打英文或清空：錯誤寫的就是這件事，不說範圍', async () => {
		await open(oneMusic(), 30);
		const dialog = await settings('音樂 1');
		await fireEvent.change(field(dialog, 'BPM'), { target: { value: 'abc' } });
		expect(field(dialog, 'BPM').value).toBe('150');
		expect(dialog.getByRole('alert').textContent).toBe('「BPM」退回原本的值：「abc」不是數字');
		await fireEvent.change(field(dialog, '八拍數'), { target: { value: ' ' } });
		expect(field(dialog, '八拍數').value).toBe('8');
		expect(dialog.getAllByRole('alert').map((a) => a.textContent)).toContain('「八拍數」退回原本的值：請打數字');
	});

	it('超出範圍還是說能填的範圍', async () => {
		await open(oneMusic(), 30);
		const dialog = await settings('音樂 1');
		await fireEvent.change(field(dialog, 'BPM'), { target: { value: '500' } });
		expect(dialog.getByRole('alert').textContent).toBe('「BPM」退回原本的值：BPM 要在 60 到 170 之間');
	});
});

describe('段設定的波形', () => {
	it('波形畫整個音樂檔：點在第一拍前面，第一拍往前移', async () => {
		let flow = flowOf(loadSegmentAudio(oneMusic(), 's1', '歌.mp3'));
		// 第一拍 3 秒，段長 25.6 秒：用到 3 到 28.6 秒
		flow = flowOf(updateSegment(flow, 's1', { firstBeatSec: 3 }));
		await open(flow, 30, true);
		const dialog = await settings('音樂 1');
		const wave = dialog.getByRole('img', { name: '波形' });
		expect(wave.getAttribute('viewBox')).toBe('0 0 30 2');
		// 波形 300 px 寬 = 整個 30 秒的檔：1 px = 0.1 秒
		vi.spyOn(wave, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 100));
		await fireEvent.click(wave, { clientX: 20 });
		expect(field(dialog, '第一拍（秒）').value).toBe('2');
	});
});

describe('從播放頭切段（#167）', () => {
	it('播放頭在 5-3 按「從播放頭這個八拍切成兩段」：多一段，各 4 個八拍', async () => {
		const { editor, session } = await open(oneMusic(), 30);
		// 150 BPM：5-3 = 34 拍 × 0.4 秒
		editor.playback.seek(13.6);
		const dialog = await settings('音樂 1');
		await fireEvent.click(dialog.getByRole('button', { name: '從播放頭這個八拍切成兩段' }));
		expect(session.flow!.segments.map((s) => s.kind === 'music' && s.halfBeats)).toEqual([64, 64]);
		expect(field(dialog, '八拍數').value).toBe('4');
		expect(screen.getByRole('button', { name: /^音樂 2/ })).toBeTruthy();
	});

	it('切好了：對話框裡寫「已把音樂 1 切成兩段」（提示泡泡被對話框蓋住，用段名，U39）；復原了就不寫（N21）', async () => {
		const { editor, session } = await open(oneMusic(), 30);
		editor.playback.seek(13.6);
		const dialog = await settings('音樂 1');
		await fireEvent.click(dialog.getByRole('button', { name: '從播放頭這個八拍切成兩段' }));
		expect(dialog.getByRole('status').textContent).toBe('已把音樂 1 切成兩段；要回原狀請按復原');
		session.undo();
		await tick();
		expect(dialog.queryByRole('status')).toBeNull();
	});
});

describe('刪段、排段的提示用段名（U39）', () => {
	/** 音樂 1、口號 1、口號 2（第 3 段） */
	const three = () => flowOf(addSegment(flowOf(addSegment(libSample(), 'chant')), 'chant'));

	it('刪口號 2：提示寫「已刪口號 2」，復原寫「已復原：刪口號 2」', async () => {
		const { session } = await open(three(), 30);
		const dialog = await settings('口號 2');
		await fireEvent.click(dialog.getByRole('button', { name: '刪除這一段' }));
		expect(session.notice).toBe('已刪口號 2');
		session.undo();
		expect(session.notice).toBe('已復原：刪口號 2');
	});

	it('口號 1 往前移：提示寫「已把口號 1 移到音樂 1 前面」', async () => {
		const { session } = await open(three(), 30);
		const dialog = await settings('口號 1');
		await fireEvent.click(dialog.getByRole('button', { name: '往前移' }));
		expect(session.notice).toBe('已把口號 1 移到音樂 1 前面');
	});

	it('改口號 2 的秒數：提示寫段名', async () => {
		const { session } = await open(three(), 30);
		const dialog = await settings('口號 2');
		await fireEvent.change(field(dialog, '長度（秒）'), { target: { value: '12' } });
		expect(session.notice).toBe('已改口號 2 的秒數');
	});
});

describe('延遲校正', () => {
	it('打 5000 按 Enter：夾到 1000，提示範圍；欄位旁看得到「毫秒」', async () => {
		await open(oneMusic(), 30);
		await fireEvent.click(screen.getByRole('button', { name: '更多播放選項' }));
		const input = screen.getByLabelText('延遲校正（毫秒）') as HTMLInputElement;
		expect(input.closest('label')!.textContent).toContain('毫秒');
		input.value = '5000';
		await fireEvent.keyDown(input, { key: 'Enter' });
		expect(input.value).toBe('1000');
		expect(screen.getByRole('status').textContent).toBe('延遲校正要在 -1000 到 1000 毫秒之間，改成 1000');
		localStorage.clear();
	});
});

describe('段設定的拿掉音樂、重算八拍數、測速範圍（#230、#418）', () => {
	it('拿掉音樂：段還在、沒有音樂檔，播放只響節拍器；⌘Z 音樂回來', async () => {
		const engine = createFakeEngine();
		const { session } = await open(flowOf(loadSegmentAudio(oneMusic(), 's1', '歌.mp3')), 30, true, engine);
		const dialog = await settings('音樂 1');
		await fireEvent.click(dialog.getByRole('button', { name: '拿掉音樂' }));
		expect(session.flow!.segments).toHaveLength(1);
		expect(session.flow!.segments[0]).toMatchObject({ kind: 'music', audioId: null, halfBeats: 128 });
		expect(dialog.getByText('還沒載入')).toBeTruthy();
		await fireEvent.click(dialog.getByRole('button', { name: '關閉' }));
		expect(screen.getByRole('button', { name: /^音樂 1/ })).toBeTruthy();

		await fireEvent.click(screen.getByLabelText('節拍器'));
		await fireEvent.click(screen.getByRole('button', { name: '播放' }));
		expect(engine.clicks.length).toBeGreaterThan(0);
		expect(engine.clips).toEqual([]);
		await fireEvent.click(screen.getByRole('button', { name: '暫停' }));

		await fireEvent.keyDown(window, { key: 'z', metaKey: true });
		expect(session.flow!.segments[0]).toMatchObject({ audioId: 'a1' });
		await fireEvent.click(screen.getByRole('button', { name: '播放' }));
		expect(engine.clips.map((c) => c.audioId)).toEqual(['a1']);
	});

	it('載入音樂後灰字寫八拍數照哪個 BPM 算的；改了 BPM 改寫「BPM 改了」、叫人重算，重算後寫新的 BPM（B09）', async () => {
		await open(oneMusic(), 30);
		const dialog = await settings('音樂 1');
		const file = new File([new Uint8Array([1])], '主歌.mp3', { type: 'audio/mpeg' });
		await fireEvent.change(dialog.getByLabelText('載入音樂檔'), { target: { files: [file] } });
		await vi.waitFor(() => expect(field(dialog, '八拍數').value).toBe('10'));
		expect(dialog.getByText(/八拍數照/).textContent).toBe('八拍數照 150 BPM 和音樂長度算的');

		await fireEvent.change(field(dialog, 'BPM'), { target: { value: '128' } });
		// 改 BPM 不動八拍數：灰字還是照 150 算的那個，不寫「照 128 BPM 算的」
		expect(field(dialog, '八拍數').value).toBe('10');
		expect(dialog.getByText(/BPM 改了/).textContent).toBe('BPM 改了：八拍數還是照 150 BPM 算的，請按「照音樂長度算」重算');
		const fit = dialog.getByRole('button', { name: '照音樂長度算' });
		expect(fit.classList.contains('attention')).toBe(true);

		await fireEvent.click(fit);
		// 30 × 128 ÷ 60 = 64 拍 = 8 個八拍
		expect(field(dialog, '八拍數').value).toBe('8');
		expect(dialog.getByText(/八拍數照/).textContent).toBe('八拍數照 128 BPM 和音樂長度算的');
		expect(fit.classList.contains('attention')).toBe(false);
	});

	it('段尾有動作、第一次載入沒自動算長度：灰字說沒算、為什麼，不寫「八拍數照 150 BPM 算的」（B09）', async () => {
		// libSample 的音樂 1：4 個八拍，Lib 1-1 到 2-8；3 秒的歌照音樂長度算會裁短 Lib
		await open(libSample(), 3);
		const dialog = await settings('音樂 1');
		const file = new File([new Uint8Array([1])], '主歌.mp3', { type: 'audio/mpeg' });
		await fireEvent.change(dialog.getByLabelText('載入音樂檔'), { target: { files: [file] } });
		await vi.waitFor(() => expect(dialog.getByText(/主歌\.mp3/)).toBeTruthy());
		expect(field(dialog, '八拍數').value).toBe('4');
		expect(dialog.queryByText(/八拍數照/)).toBeNull();
		expect(dialog.getByText(/沒有照音樂長度算/).textContent).toBe(
			'八拍數沒有照音樂長度算：照音樂長度算會裁短或刪掉段尾的動作、站位'
		);
		// 「BPM 還是預設的」提醒框不能又說八拍數是照 150 算的（這次沒算）
		expect(dialog.getByText(/BPM 還是預設的/).textContent).not.toContain('照它算');
	});

	it('選用已載入的音樂（沒自動算）：灰字說八拍數不是照這首音樂算的（B09）', async () => {
		let flow = flowOf(loadSegmentAudio(oneMusic(), 's1', '歌.mp3'));
		flow = flowOf(addSegment(flow, 'music'));
		await open(flow, 90, true);
		const dialog = await settings('音樂 2');
		await fireEvent.change(dialog.getByLabelText(/用已載入的音樂/), { target: { value: 'a1' } });
		expect(dialog.queryByText(/八拍數照/)).toBeNull();
		expect(dialog.getByText(/不是照這首音樂/).textContent).toBe(
			'八拍數不是照這首音樂的長度算的（自己打的、換過音樂，或選用已載入的音樂）'
		);
	});

	it('重算長度的鈕只有一顆「照音樂長度算」；改了 BPM 也不多一顆（U04）', async () => {
		await open(flowOf(loadSegmentAudio(oneMusic(), 's1', '歌.mp3')), 30, true);
		const dialog = await settings('音樂 1');
		await fireEvent.change(field(dialog, 'BPM'), { target: { value: '120' } });
		expect(dialog.getAllByRole('button', { name: /照音樂長度/ }).map((b) => b.textContent!.trim())).toEqual(['照音樂長度算']);
		await fireEvent.click(dialog.getByRole('button', { name: '照音樂長度算' }));
		// 30 秒 × 120 ÷ 60 = 60 拍 = 7 個滿的八拍 + 4 拍
		expect(field(dialog, '八拍數').value).toBe('8');
		expect(field(dialog, '最後一個八拍有幾拍').value).toBe('4');
	});

	it('第一次載入音樂、BPM 還是預設的 150：看得到的警告框提醒，「去敲擊測速」把焦點帶到敲擊測速；改了 BPM 就收掉（U06）', async () => {
		await open(oneMusic(), 30);
		const dialog = await settings('音樂 1');
		const file = new File([new Uint8Array([1])], '主歌.mp3', { type: 'audio/mpeg' });
		await fireEvent.change(dialog.getByLabelText('載入音樂檔'), { target: { files: [file] } });
		await vi.waitFor(() => expect(field(dialog, '八拍數').value).toBe('10'));
		const note = dialog.getByText(/BPM 還是預設的/);
		expect(note.textContent).toContain('BPM 還是預設的 150');
		expect(note.textContent).toContain('敲擊測速');
		await fireEvent.click(dialog.getByRole('button', { name: '去敲擊測速' }));
		expect(document.activeElement).toBe(dialog.getByRole('button', { name: '敲擊測速' }));

		await fireEvent.change(field(dialog, 'BPM'), { target: { value: '128' } });
		expect(dialog.queryByText(/BPM 還是預設的/)).toBeNull();
	});

	it('已經有音樂的段換一首歌：BPM、長度不動，警告框寫新歌多長、這段用了多長，問要不要重算；按了照音樂長度算就收掉（U06）', async () => {
		const { session } = await open(flowOf(loadSegmentAudio(oneMusic(), 's1', '舊歌.mp3')), 30, true);
		const dialog = await settings('音樂 1');
		await fireEvent.change(field(dialog, 'BPM'), { target: { value: '120' } });
		const file = new File([new Uint8Array([1])], '新歌.m4a', { type: 'audio/mp4' });
		await fireEvent.change(dialog.getByLabelText('載入音樂檔'), { target: { files: [file] } });
		await vi.waitFor(() => expect(dialog.getByText(/新歌\.m4a/)).toBeTruthy());
		expect(session.flow!.segments[0]).toMatchObject({ bpm: 120, halfBeats: 128 });
		// 8 個八拍 × 120 BPM = 32 秒
		expect(dialog.getByText(/換了音樂/).textContent).toBe(
			'換了音樂：新的音樂從第一拍到結尾 30.0 秒，這一段用了 32.0 秒。要重算 BPM 和長度嗎？先確認 BPM（不知道就用「敲擊測速」），再按「照音樂長度算」'
		);
		expect(dialog.getByRole('button', { name: '照音樂長度算' }).classList.contains('attention')).toBe(true);
		await fireEvent.click(dialog.getByRole('button', { name: '照音樂長度算' }));
		expect(dialog.queryByText(/換了音樂/)).toBeNull();
	});

	it('換一首、照音樂長度算，設定沒關又換回原本那首：一樣問要不要重算（#446）', async () => {
		let flow = flowOf(loadSegmentAudio(oneMusic(), 's1', '舊歌.mp3'));
		flow = flowOf(addSegment(flow, 'music'));
		flow = flowOf(loadSegmentAudio(flow, 's2', '新歌.m4a'));
		// 第三段也用舊歌：音樂 1 換掉以後舊歌還在「用已載入的音樂」裡，換得回來
		flow = flowOf(addSegment(flow, 'music'));
		flow = flowOf(updateSegment(flow, 's3', { audioId: 'a1' }));
		const decode = async (): Promise<DecodedAudio> => ({ durationSec: 30, peaks: Array(300).fill(0.5) });
		const page = editorPage(flow, { decode, createEngine: () => createFakeEngine() });
		page.editor.switchMusic(await page.editor.readMusic({ a1: new Uint8Array(8), a2: new Uint8Array(8) }));
		render(Page, page.props);
		const dialog = await settings('音樂 1');
		const pick = (id: string) => fireEvent.change(dialog.getByLabelText(/用已載入的音樂/), { target: { value: id } });
		await pick('a2');
		await fireEvent.click(dialog.getByRole('button', { name: '照音樂長度算' }));
		expect(dialog.queryByText(/換了音樂/)).toBeNull();
		await pick('a1');
		expect(dialog.getByText(/換了音樂/).textContent).toContain('要重算 BPM 和長度嗎？');
	});

	it('換一首、照音樂長度算後復原：復原掉算的那步又問；再復原回原本那首就不問（#446）', async () => {
		let flow = flowOf(loadSegmentAudio(oneMusic(), 's1', '舊歌.mp3'));
		flow = flowOf(addSegment(flow, 'music'));
		flow = flowOf(loadSegmentAudio(flow, 's2', '新歌.m4a'));
		const decode = async (): Promise<DecodedAudio> => ({ durationSec: 30, peaks: Array(300).fill(0.5) });
		const page = editorPage(flow, { decode, createEngine: () => createFakeEngine() });
		page.editor.switchMusic(await page.editor.readMusic({ a1: new Uint8Array(8), a2: new Uint8Array(8) }));
		render(Page, page.props);
		const dialog = await settings('音樂 1');
		await fireEvent.change(dialog.getByLabelText(/用已載入的音樂/), { target: { value: 'a2' } });
		await fireEvent.click(dialog.getByRole('button', { name: '照音樂長度算' }));
		expect(dialog.queryByText(/換了音樂/)).toBeNull();

		page.session.undo();
		await tick();
		expect(dialog.getByText(/換了音樂/).textContent).toContain('要重算 BPM 和長度嗎？');
		page.session.undo();
		await tick();
		expect(page.session.flow!.segments[0]).toMatchObject({ audioId: 'a1' });
		expect(dialog.queryByText(/換了音樂/)).toBeNull();
	});

	it('沒有音樂的段載入一首、改了 BPM，設定沒關又換一首：一樣問要不要重算（U06）', async () => {
		await open(oneMusic(), 30);
		const dialog = await settings('音樂 1');
		const first = new File([new Uint8Array([1])], '主歌.mp3', { type: 'audio/mpeg' });
		await fireEvent.change(dialog.getByLabelText('載入音樂檔'), { target: { files: [first] } });
		await vi.waitFor(() => expect(field(dialog, '八拍數').value).toBe('10'));
		await fireEvent.change(field(dialog, 'BPM'), { target: { value: '120' } });
		const second = new File([new Uint8Array([1])], '新歌.m4a', { type: 'audio/mp4' });
		await fireEvent.change(dialog.getByLabelText('載入音樂檔'), { target: { files: [second] } });
		await vi.waitFor(() => expect(dialog.getByText(/新歌\.m4a/)).toBeTruthy());
		expect(dialog.getByText(/換了音樂/).textContent).toContain('要重算 BPM 和長度嗎？');
	});

	it('段設定開著時從時間軸點另一段：提醒照新的那段判斷，那段本來就有音樂就不說「BPM 還是預設的」「換了音樂」', async () => {
		let flow = flowOf(addSegment(oneMusic(), 'music'));
		flow = flowOf(loadSegmentAudio(flow, 's2', '歌.mp3'));
		await open(flow, 30, true);
		await settings('音樂 1');
		await fireEvent.click(screen.getByRole('button', { name: /^音樂 2/, hidden: true }));
		const second = within(screen.getByRole('dialog', { name: '音樂 2 設定' }));
		expect(second.queryByText(/BPM 還是預設的|換了音樂/)).toBeNull();
	});

	it('拿掉音樂後改 BPM：灰字不寫八拍數照哪個 BPM 算的、照音樂長度算不變顯眼（N47）', async () => {
		await open(flowOf(loadSegmentAudio(oneMusic(), 's1', '歌.mp3')), 30, true);
		const dialog = await settings('音樂 1');
		await fireEvent.click(dialog.getByRole('button', { name: '拿掉音樂' }));
		await fireEvent.change(field(dialog, 'BPM'), { target: { value: '120' } });
		expect(dialog.queryByText(/八拍數照|BPM 改了|照音樂長度算的|不是照這首音樂/)).toBeNull();
		expect(dialog.getByRole('button', { name: '照音樂長度算' }).classList.contains('attention')).toBe(false);
	});

	it('重算讓段變短：動作裁短到段尾，有紀錄會不見就先問，按確定才改', async () => {
		// libSample 的音樂 1 換成 3 秒的歌；Lib 1-1 到 1-8，第 1 組練過一次記了下法（1-7 到 1-8）
		let flow = flowOf(loadSegmentAudio(libSample(), 's1', '歌.mp3'));
		const lib = flow.actions[0];
		const dismount = lib.successRate!.phases[2].id;
		flow = flowOf(
			recordAttempt(flow, 'x1', { date: '2026-11-04', who: lib.members[0].squad!, practice: 'drill', whole: true, marks: { [dismount]: '✓' } })
		);
		const { session } = await open(flow, 3, true);
		const dialog = await settings('音樂 1');
		await fireEvent.change(field(dialog, 'BPM'), { target: { value: '120' } });
		const before = session.flow;
		await fireEvent.click(dialog.getByRole('button', { name: '照音樂長度算' }));
		// 3 秒 × 120 ÷ 60 = 6 拍：Lib 裁短到 1-6，下法刪掉、紀錄不見
		const confirm = within(screen.getByRole('alertdialog'));
		expect(confirm.getByText(/縮短成/).textContent).toContain('會一起清掉 1 次紀錄（清掉的紀錄按「復原」會回來）');
		expect(confirm.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
			'裁短：動作「技巧·Lib」（1-1 起）8 拍 → 6 拍，會刪掉 1 個環節（清掉 1 次的記號）'
		]);
		expect(session.flow).toBe(before);
		await fireEvent.click(confirm.getByRole('button', { name: '確定裁短' }));
		expect(session.flow!.actions[0].length).toBe(12);
		expect(session.flow!.actions[0].successRate!.records).toEqual([]);
		expect(field(dialog, '八拍數').value).toBe('1');
	});

	it('敲擊測速超出 BPM 範圍：「套用」按不下去，說為什麼，BPM 不變', async () => {
		const { session } = await open(oneMusic(), 30);
		const dialog = await settings('音樂 1');
		const tap = dialog.getByRole('button', { name: '敲擊測速' });
		vi.useFakeTimers({ toFake: ['Date'] });
		try {
			// 0.3 秒一下 = 200 BPM，超過 170
			for (let i = 0; i < 8; i++) {
				vi.setSystemTime(10_000 + i * 300);
				await fireEvent.click(tap);
			}
		} finally {
			vi.useRealTimers();
		}
		const apply = dialog.getByRole('button', { name: /^套用/ }) as HTMLButtonElement;
		expect(apply.disabled).toBe(true);
		expect(dialog.getByText(/約 200 BPM/).textContent).toContain('超出 60–170，不能套用');
		await fireEvent.click(apply);
		expect(session.flow!.segments[0]).toMatchObject({ bpm: 150 });
	});
});

/** a 在 b 前面（文件順序）。 */
const before = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('段設定的錯誤寫在那一格旁邊（U03）', () => {
	it('BPM 被擋：原因寫在 BPM 那一排下面（敲擊測速前面），BPM 標紅；再打 BPM 就收掉', async () => {
		await open(oneMusic(), 30);
		const dialog = await settings('音樂 1');
		const bpm = field(dialog, 'BPM');
		await fireEvent.change(bpm, { target: { value: '999' } });
		const alert = dialog.getByRole('alert');
		expect(alert.textContent).toContain('「BPM」退回原本的值');
		expect(bpm.getAttribute('aria-invalid')).toBe('true');
		expect(bpm.getAttribute('aria-errormessage')).toBe(alert.id);
		expect(field(dialog, '第一拍（秒）').getAttribute('aria-invalid')).toBeNull();
		expect(before(bpm, alert) && before(alert, dialog.getByRole('button', { name: '敲擊測速' }))).toBe(true);
		await fireEvent.input(bpm, { target: { value: '15' } });
		expect(dialog.queryByRole('alert')).toBeNull();
		expect(bpm.getAttribute('aria-invalid')).toBeNull();
	});

	it('最後一個八拍被擋：原因寫在長度那一排下面（切段前面），那一格標紅', async () => {
		await open(oneMusic(), 30);
		const dialog = await settings('音樂 1');
		const last = field(dialog, '最後一個八拍有幾拍');
		await fireEvent.change(last, { target: { value: '99' } });
		const alert = dialog.getByRole('alert');
		expect(last.getAttribute('aria-invalid')).toBe('true');
		expect(before(last, alert) && before(alert, dialog.getByRole('button', { name: '從播放頭這個八拍切成兩段' }))).toBe(true);
	});

	it('載入的檔讀不出來：原因寫在「載入音樂檔」下面（BPM 前面）', async () => {
		const page = editorPage(oneMusic(), {
			decode: async () => {
				throw new Error('not music');
			}
		});
		render(Page, page.props);
		const dialog = await settings('音樂 1');
		const load = dialog.getByLabelText('載入音樂檔');
		await fireEvent.change(load, { target: { files: [new File([new Uint8Array([1])], 'not-music.mp3')] } });
		const alert = await vi.waitFor(() => dialog.getByRole('alert'));
		expect(before(load, alert) && before(alert, field(dialog, 'BPM'))).toBe(true);
		// 說下一步：換哪幾種檔（U70）
		expect(alert.textContent).toBe('這個音樂檔讀不出來：可能壞了或不是音樂，請換一個 mp3、m4a 或 wav 檔');
	});
});

describe('切不開段：說下一步怎麼做（U70）', () => {
	it('播放頭在別段：叫人把播放頭移到這一段要切開的八拍', async () => {
		const { editor } = await open(flowOf(addSegment(libSample(), 'music')), 30);
		// 音樂 1 是 4 個八拍（12.8 秒）：播放頭放在音樂 2
		editor.playback.seek(14);
		const dialog = await settings('音樂 1');
		await fireEvent.click(dialog.getByRole('button', { name: '從播放頭這個八拍切成兩段' }));
		expect(dialog.getByRole('alert').textContent).toBe('播放頭不在這一段：先關掉段設定，把播放頭移到這一段裡要切開的那個八拍');
	});

	it('有動作跨過切點：叫人先移開或改短那個動作，或換一個八拍切', async () => {
		const across = flowOf(
			addAction(libSample(), { segmentId: 's1', category: 'tumbling', name: '', start: 28, length: 8, note: '', members: [{ memberId: 'm2', role: null }] })
		);
		const { editor } = await open(across, 30);
		editor.playback.seek(36 * 0.2);
		const dialog = await settings('音樂 1');
		await fireEvent.click(dialog.getByRole('button', { name: '從播放頭這個八拍切成兩段' }));
		expect(dialog.getByRole('alert').textContent).toBe('動作「騰翻」（2-7 起）跨過 3-1，切不開：先把那個動作移開或改短，或換一個八拍切');
	});
});

describe('還沒有段時「放入音樂」（U07）', () => {
	const empty = () => flowOf(createFlow({ name: '全國賽', field: { strips: 9, layout: 'vertical' } }));
	const mp3 = () => new File([new Uint8Array([1])], '主歌.mp3', { type: 'audio/mpeg' });

	it('選了檔：建好音樂段、打開它的段設定、載入音樂照長度算好；BPM 還是預設的提醒照樣出來', async () => {
		const { session } = await open(empty(), 30);
		await fireEvent.change(screen.getByLabelText('♪ 放入音樂'), { target: { files: [mp3()] } });
		const dialog = within(screen.getByRole('dialog', { name: '音樂 1 設定' }));
		await vi.waitFor(() => expect(field(dialog, '八拍數').value).toBe('10'));
		expect(session.flow!.audio.map((a) => a.name)).toEqual(['主歌.mp3']);
		expect(dialog.getAllByRole('note').map((n) => n.textContent)).toEqual([expect.stringContaining('BPM 還是預設的 150')]);
	});

	it('選檔時按取消：不加段', async () => {
		const { session } = await open(empty(), 30);
		await fireEvent.change(screen.getByLabelText('♪ 放入音樂'), { target: { files: [] } });
		expect(session.flow!.segments).toEqual([]);
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('讀不出來的檔：段建好了，原因寫在段設定的音樂檔那一區', async () => {
		const page = editorPage(empty(), { decode: async () => Promise.reject(new Error('壞了')) });
		render(Page, page.props);
		await fireEvent.change(screen.getByLabelText('♪ 放入音樂'), { target: { files: [mp3()] } });
		const dialog = within(screen.getByRole('dialog', { name: '音樂 1 設定' }));
		await vi.waitFor(() => expect(dialog.getByRole('alert').textContent).toContain('這個音樂檔讀不出來'));
	});

	it('有段以後就沒有「放入音樂」', async () => {
		await open(oneMusic(), 30);
		expect(screen.queryByLabelText('♪ 放入音樂')).toBeNull();
	});
});

describe('段設定裡播放、暫停（U12、U72、U73）', () => {
	/** 音樂 1（a1，150 BPM、8 個八拍 = 25.6 秒）→ 音樂 2（同一個檔）；音樂檔 60 秒。 */
	async function twoMusic(engine = createFakeEngine()) {
		let flow = flowOf(loadSegmentAudio(oneMusic(), 's1', '歌.mp3'));
		flow = flowOf(addSegment(flow, 'music'));
		flow = flowOf(updateSegment(flow, 's2', { audioId: 'a1' }));
		return { ...(await open(flow, 60, true, engine)), engine };
	}

	/** 焦點所在的地方按空白鍵（放開也按）；回傳按下時有沒有被攔下來（false 就是頁面拿去用了）。 */
	async function space() {
		const el = document.activeElement!;
		const down = await fireEvent.keyDown(el, { key: ' ' });
		await fireEvent.keyUp(el, { key: ' ' });
		return down;
	}

	const pauseIn = (dialog: ReturnType<typeof within>) => dialog.queryByRole('button', { name: '暫停' });

	it('停著打開段設定：空白鍵、「播放這一段」都能開始播，邊聽邊敲擊測速（U12）', async () => {
		await twoMusic();
		const dialog = await settings('音樂 1');
		expect(await space()).toBe(false);
		expect(pauseIn(dialog)).toBeTruthy();
		await fireEvent.click(pauseIn(dialog)!);
		await fireEvent.click(dialog.getByRole('button', { name: '播放這一段' }));
		expect(pauseIn(dialog)).toBeTruthy();
	});

	it('播放頭不在這一段：從這一段的開頭播（U12）', async () => {
		const { editor } = await twoMusic();
		editor.playback.seek(3);
		const dialog = await settings('音樂 2');
		await fireEvent.click(dialog.getByRole('button', { name: '播放這一段' }));
		expect(editor.playback.sec).toBeCloseTo(25.6);
		// 播放頭本來就在這一段：照播放頭播
		await fireEvent.click(pauseIn(dialog)!);
		editor.playback.seek(30);
		await tick();
		await fireEvent.click(dialog.getByRole('button', { name: '播放這一段' }));
		expect(editor.playback.sec).toBeCloseTo(30);
	});

	it('段設定裡的「暫停」和空白鍵一樣：停下來回到起播點（U72）', async () => {
		const { editor, engine } = await twoMusic();
		editor.playback.seek(5);
		const dialog = await settings('音樂 1');
		for (const stop of [() => fireEvent.click(pauseIn(dialog)!), space]) {
			await space();
			// 喇叭播了 2 秒
			engine.audible = engine.clips[0].when + 2;
			await new Promise((r) => requestAnimationFrame(() => r(null)));
			await tick();
			expect(editor.playback.sec).toBeCloseTo(7);
			await stop();
			expect(pauseIn(dialog)).toBeNull();
			expect(editor.playback.sec).toBeCloseTo(5);
		}
	});

	it('點過別的按鈕（往後移、拿掉音樂）後空白鍵還是播放／暫停，不再按一次那顆鈕；敲擊測速照樣吃空白鍵（U73）', async () => {
		const { session } = await twoMusic();
		const dialog = await settings('音樂 1');
		await fireEvent.click(dialog.getByRole('button', { name: '往後移' }));
		expect(session.flow!.segments.map((s) => s.id)).toEqual(['s2', 's1']);
		const earlier = dialog.getByRole('button', { name: '往前移' });
		earlier.focus();
		expect(await fireEvent.keyDown(earlier, { key: ' ' })).toBe(false);
		// 瀏覽器是放開空白鍵才按下按鈕：放開也攔下來
		expect(await fireEvent.keyUp(earlier, { key: ' ' })).toBe(false);
		expect(pauseIn(dialog)).toBeTruthy();
		expect(session.flow!.segments.map((s) => s.id)).toEqual(['s2', 's1']);
		dialog.getByRole('button', { name: '拿掉音樂' }).focus();
		expect(await space()).toBe(false);
		expect(pauseIn(dialog)).toBeNull();
		// 敲擊測速：空白鍵交給瀏覽器按下它（jsdom 不會照按鍵按，這裡只看頁面沒攔下來、沒播放）
		dialog.getByRole('button', { name: '敲擊測速' }).focus();
		expect(await space()).toBe(true);
		expect(pauseIn(dialog)).toBeNull();
	});

	it('點了「拿掉音樂」（按鈕不見了，焦點掉出段設定）：空白鍵照樣能開始播', async () => {
		await twoMusic();
		const dialog = await settings('音樂 1');
		// 瀏覽器點按鈕時焦點放到它上面（jsdom 的 click 不會）
		const remove = dialog.getByRole('button', { name: '拿掉音樂' });
		remove.focus();
		await fireEvent.click(remove);
		expect(dialog.queryByRole('button', { name: '拿掉音樂' })).toBeNull();
		expect(document.activeElement).toBe(document.body);
		expect(await space()).toBe(false);
		expect(pauseIn(dialog)).toBeTruthy();
	});

	it('確認框（刪段）開著時：確認框的按鈕照樣用空白鍵按下', async () => {
		await open(libSample(), 30);
		const dialog = await settings('音樂 1');
		await fireEvent.click(dialog.getByRole('button', { name: '刪除這一段' }));
		within(dialog.getByRole('alertdialog')).getByRole('button', { name: '取消' }).focus();
		expect(await space()).toBe(true);
		expect(pauseIn(dialog)).toBeNull();
	});

	it('試聽中按空白鍵：停掉試聽，不另外開始播', async () => {
		const { engine } = await twoMusic();
		const dialog = await settings('音樂 1');
		await fireEvent.click(dialog.getByRole('button', { name: '▶ 從第一拍聽 2 個八拍' }));
		expect(engine.clicks).toHaveLength(16);
		expect(await space()).toBe(false);
		expect(engine.clicks).toEqual([]);
		expect(dialog.getByRole('button', { name: '▶ 從第一拍聽 2 個八拍' })).toBeTruthy();
		expect(pauseIn(dialog)).toBeNull();
	});
});

describe('波形放大到第一拍附近（U13）', () => {
	async function firstBeatAt(sec: number, engine = createFakeEngine()) {
		let flow = flowOf(loadSegmentAudio(oneMusic(), 's1', '歌.mp3'));
		flow = flowOf(updateSegment(flow, 's1', { firstBeatSec: sec }));
		await open(flow, 60, true, engine);
		return settings('音樂 1');
	}

	it('放大：第一拍前一個八拍到後兩個八拍（試聽的 2 個八拍都看得到）；點波形照放大的範圍算；再按看整首', async () => {
		const dialog = await firstBeatAt(10);
		const wave = dialog.getByRole('img', { name: '波形' });
		await fireEvent.click(dialog.getByRole('button', { name: '放大第一拍附近' }));
		// 150 BPM：一個八拍 3.2 秒
		expect(wave.getAttribute('viewBox')).toBe('6.8 0 9.6 2');
		vi.spyOn(wave, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 640, 100));
		// 640 px = 9.6 秒：1 px = 0.015 秒
		await fireEvent.click(wave, { clientX: 200 });
		expect(field(dialog, '第一拍（秒）').value).toBe('9.8');
		await fireEvent.click(dialog.getByRole('button', { name: '看整首' }));
		expect(wave.getAttribute('viewBox')).toBe('0 0 60 2');
	});

	it('放大時拿掉音樂：波形回到整段（放大鈕不見了，不會卡在放大）', async () => {
		const dialog = await firstBeatAt(10);
		await fireEvent.click(dialog.getByRole('button', { name: '放大第一拍附近' }));
		await fireEvent.click(dialog.getByRole('button', { name: '拿掉音樂' }));
		// 第一拍 10 秒、段長 25.6 秒
		expect(dialog.getByRole('img', { name: '波形' }).getAttribute('viewBox')).toBe('0 0 35.6 2');
	});

	it('第一拍靠近 0：放大範圍從 0 開始（點不到 0 前面）', async () => {
		const dialog = await firstBeatAt(1);
		await fireEvent.click(dialog.getByRole('button', { name: '放大第一拍附近' }));
		expect(dialog.getByRole('img', { name: '波形' }).getAttribute('viewBox')).toBe('0 0 9.6 2');
	});

	it('第一拍可以 ±0.01 秒微調；在 0 不能再早', async () => {
		const dialog = await firstBeatAt(0.02);
		const earlier = dialog.getByRole('button', { name: '第一拍早 0.01 秒' }) as HTMLButtonElement;
		await fireEvent.click(dialog.getByRole('button', { name: '第一拍晚 0.01 秒' }));
		expect(field(dialog, '第一拍（秒）').value).toBe('0.03');
		for (let i = 0; i < 3; i++) await fireEvent.click(earlier);
		expect(field(dialog, '第一拍（秒）').value).toBe('0');
		expect(earlier.disabled).toBe(true);
	});

	it('試聽時波形上有播放位置線，跟著喇叭走；停了就沒有', async () => {
		const engine = createFakeEngine();
		const dialog = await firstBeatAt(10, engine);
		const line = () => dialog.getByRole('img', { name: '波形' }).querySelector('line.now');
		expect(line()).toBeNull();
		await fireEvent.click(dialog.getByRole('button', { name: '▶ 從第一拍聽 2 個八拍' }));
		engine.audible = engine.clicks[0].when + 1;
		await new Promise((r) => requestAnimationFrame(() => r(null)));
		await tick();
		expect(Number(line()!.getAttribute('x1'))).toBeCloseTo(11);
		await fireEvent.click(dialog.getByRole('button', { name: '■ 停止試聽' }));
		expect(line()).toBeNull();
	});
});
