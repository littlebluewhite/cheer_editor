// 輸出影片（流程影片）：上方列「選單」裡的那一項和對話框。準備 → 輸出中 → 做好了／失敗，取消、再試一次、存檔、瀏覽器不支援。
// 用假的編碼器（#lib/video/fake-encoder.js）：不畫圖，只記畫了哪幾格，release() 之前停在最後一格前。
// 窄不窄、是不是觸控螢幕是媒體查詢：jsdom 沒有 matchMedia，換一個假的。
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	VIDEO_FPS,
	addAction,
	addCustomRole,
	addMembers,
	addSegment,
	createFlow,
	fieldGeometry,
	renameFlow,
	setMarkers,
	setPositions,
	updateSegment,
	videoDurationSec,
	type Flow
} from '#lib/core';
import { NARROW_SCREEN } from '#lib/editor-layout.js';
import { audioFlow, editorPage, fromMenu, menuItem, teamFlow } from '#lib/test-fakes.js';
import { flowOf } from '#lib/test-flows.js';
import { drawFrame } from '#lib/video/draw.js';
import type { VideoJob } from '#lib/video/encoder.js';
import { createFakeVideoEncoder } from '#lib/video/fake-encoder.js';
import Page from './+page.svelte';

// 假編碼器不畫圖：把 drawFrame 換成記下參數的，直接叫 job.draw 看它拿到什麼（jsdom 沒有 Canvas）
vi.mock('#lib/video/draw.js', async (original) => ({ ...(await original<typeof import('#lib/video/draw.js')>()), drawFrame: vi.fn() }));

Element.prototype.scrollIntoView = () => {};

beforeEach(() => {
	localStorage.clear();
	vi.mocked(drawFrame).mockClear();
});
afterEach(() => vi.unstubAllGlobals());

/** teamFlow 只留一個八拍（3 秒）：影片 6 秒、180 格，假編碼器一格等一次 setTimeout，才不會等太久。 */
function shortFlow(): Flow {
	return flowOf(updateSegment(teamFlow(), 's1', { eights: 1, lastBeats: 8 }));
}
const framesOf = (flow: Flow) => Math.round(videoDurationSec(flow) * VIDEO_FPS);

const dialog = () => screen.getByRole('dialog', { name: '輸出影片' });

/** 等做完：180 格每格一次 setTimeout，可能比預設的 1 秒久。 */
const DONE = { timeout: 5000 };

async function openDialog(flow: Flow, adapters: Parameters<typeof editorPage>[1] = {}) {
	const page = editorPage(flow, adapters);
	render(Page, page.props);
	await fromMenu('輸出影片');
	return page;
}

describe('輸出影片', () => {
	it('按「輸出影片」→「開始」→ 進度條 → 做好了 → 存檔存成 流程名.mp4', async () => {
		const flow = shortFlow();
		const page = await openDialog(flow);
		expect(await within(dialog()).findByText('影片長 0:06')).toBeTruthy();
		await fireEvent.click(await within(dialog()).findByRole('button', { name: '開始' }));
		const bar = (await within(dialog()).findByRole('progressbar')) as HTMLProgressElement;
		expect(bar.max).toBe(framesOf(flow));
		// 186 格（6.2 秒）停在第 185 格：99%，影片做到 6.17 秒（寫 0:06），一共 0:06
		await waitFor(() => expect(within(dialog()).getByText('99%（做到 0:06／0:06）')).toBeTruthy(), DONE);
		page.videoEncoder.release();
		expect(await within(dialog()).findByText(/^做好了，\d+\.\d MB$/, {}, DONE)).toBeTruthy();
		await fireEvent.click(within(dialog()).getByRole('button', { name: '存檔' }));
		await waitFor(() => expect(page.videoSaves).toHaveLength(1));
		expect(page.videoSaves[0].fileName).toBe('練習用.mp4');
		// 對話框關掉後，編輯器的提示寫存成什麼（U103）
		await waitFor(() => expect(screen.queryByRole('dialog', { name: '輸出影片' })).toBeNull());
		expect(await screen.findByText('影片已存成「練習用.mp4」')).toBeTruthy();
	});

	/** 做好了、按「存檔」：存檔回 result。 */
	async function saveWith(result: { outcome: 'saved' | 'downloaded'; name: string }) {
		const encoder = createFakeVideoEncoder();
		await openDialog(shortFlow(), { video: { encoder, save: async () => result } });
		await fireEvent.click(await within(dialog()).findByRole('button', { name: '開始' }));
		encoder.release();
		await within(dialog()).findByText(/^做好了/, {}, DONE);
		await fireEvent.click(within(dialog()).getByRole('button', { name: '存檔' }));
		await waitFor(() => expect(screen.queryByRole('dialog', { name: '輸出影片' })).toBeNull());
	}

	it('在存檔對話框改了檔名：提示寫改過的檔名（U103）', async () => {
		await saveWith({ outcome: 'saved', name: '決賽版.mp4' });
		expect(await screen.findByText('影片已存成「決賽版.mp4」')).toBeTruthy();
	});

	it('沒有存檔對話框的瀏覽器下載了：提示寫已下載（U103）', async () => {
		await saveWith({ outcome: 'downloaded', name: '練習用.mp4' });
		expect(await screen.findByText('影片已下載「練習用.mp4」')).toBeTruthy();
	});

	it('輸出中寫百分比、做到影片哪裡、大約還要多久，不寫「格」（U46）', async () => {
		const flow = shortFlow();
		const encoder = createFakeVideoEncoder();
		// 假時鐘：一格做 1 秒（照畫了幾格算），剩下幾格就還要幾秒
		vi.spyOn(performance, 'now').mockImplementation(() => encoder.drawn.length * 1000);
		await openDialog(flow, { video: { encoder, save: async () => ({ outcome: 'saved', name: '練習用.mp4' }) } });
		await fireEvent.click(await within(dialog()).findByRole('button', { name: '開始' }));
		await waitFor(() => expect(within(dialog()).getByText('99%（做到 0:06／0:06）')).toBeTruthy(), DONE);
		expect(within(dialog()).getByText('大約還要 1 秒')).toBeTruthy();
		expect(within(dialog()).queryByText(/格/)).toBeNull();
		vi.mocked(performance.now).mockRestore();
	});

	it('剛開始還算不出要多久：寫「正在估算」；超過一分鐘寫幾分幾秒', async () => {
		const flow = shortFlow();
		const encoder = createFakeVideoEncoder();
		// 一開始時鐘不走（算不出來），之後一格 2 秒
		let ticking = false;
		vi.spyOn(performance, 'now').mockImplementation(() => (ticking ? encoder.drawn.length * 2000 : 0));
		await openDialog(flow, { video: { encoder, save: async () => ({ outcome: 'saved', name: '練習用.mp4' }) } });
		await fireEvent.click(await within(dialog()).findByRole('button', { name: '開始' }));
		expect(await within(dialog()).findByText('正在估算還要多久⋯')).toBeTruthy();
		ticking = true;
		// 第 120 格附近：剩 66 格 × 2 秒，2 分鐘上下
		await waitFor(() => expect(within(dialog()).getByText(/^大約還要 [12] 分 \d+ 秒$/)).toBeTruthy(), DONE);
		vi.mocked(performance.now).mockRestore();
		encoder.release();
		await within(dialog()).findByText(/^做好了/, {}, DONE);
	});

	it('存檔還沒存完就關掉、再開一次：舊的存檔存完不會關掉新開的對話框', async () => {
		let finish: (v: { outcome: 'saved'; name: string }) => void = () => {};
		const save = () => new Promise<{ outcome: 'saved'; name: string }>((resolve) => (finish = resolve));
		const encoder = createFakeVideoEncoder();
		await openDialog(shortFlow(), { video: { encoder, save } });
		await fireEvent.click(await within(dialog()).findByRole('button', { name: '開始' }));
		await within(dialog()).findByRole('progressbar');
		encoder.release();
		await within(dialog()).findByText(/^做好了/, {}, DONE);
		await fireEvent.click(within(dialog()).getByRole('button', { name: '存檔' }));
		await fireEvent.click(within(dialog()).getByRole('button', { name: '關閉' }));
		expect(screen.queryByRole('dialog', { name: '輸出影片' })).toBeNull();
		await fromMenu('輸出影片');
		await within(dialog()).findByRole('button', { name: '開始' });
		finish({ outcome: 'saved', name: '練習用.mp4' });
		await new Promise((r) => setTimeout(r, 0));
		expect(screen.queryByRole('dialog', { name: '輸出影片' })).toBeTruthy();
	});

	/** 音樂解得出來（有 buffer）：影片有聲音。 */
	const decode = async () => ({ durationSec: 30, peaks: [], buffer: {} as AudioBuffer });

	it('開始前寫會做出什麼樣的影片：直的 MP4、有沒有聲音、大約多大（U104）', async () => {
		await openDialog(shortFlow());
		// 6.2 秒：每秒 0.05–0.2 MB，四捨五入都是 1 MB
		expect(await within(dialog()).findByText('直的 MP4（1080×1920，給手機看）・沒有聲音・大約 1 MB')).toBeTruthy();
	});

	it('2:30 的影片：大小寫一個範圍（看流程內容，差很多）', async () => {
		// 46 個八拍、150 BPM：147.2 秒，加開頭 2 秒、結尾 1 秒 = 150.2 秒 → 7.5–30.0 MB
		await openDialog(flowOf(updateSegment(teamFlow(), 's1', { eights: 46, lastBeats: 8 })));
		expect(await within(dialog()).findByText('影片長 2:30')).toBeTruthy();
		expect(within(dialog()).getByText('直的 MP4（1080×1920，給手機看）・沒有聲音・大約 8–30 MB')).toBeTruthy();
	});

	it('音樂都在：寫「有音樂」', async () => {
		const page = editorPage(audioFlow(), { decode });
		await page.editor.music.load({ a1: new Uint8Array([1]) });
		render(Page, page.props);
		await fromMenu('輸出影片');
		expect(await within(dialog()).findByText(/^直的 MP4（1080×1920，給手機看）・有音樂・大約 \d/)).toBeTruthy();
	});

	it('有的段有音樂、有的找不到：寫「有幾段沒有聲音」', async () => {
		const page = editorPage(flowOf(addSegment(audioFlow(), 'music')), { decode });
		await page.editor.music.load({ a1: new Uint8Array([1]) });
		render(Page, page.props);
		await fromMenu('輸出影片');
		expect(await within(dialog()).findByText(/^直的 MP4（1080×1920，給手機看）・有幾段沒有聲音・大約 \d/)).toBeTruthy();
	});

	it('沒有段：按鈕停用', async () => {
		render(Page, editorPage(flowOf(createFlow({ name: '練習用', field: { strips: 9, layout: 'vertical' } }))).props);
		expect(((await menuItem('輸出影片')) as HTMLButtonElement).disabled).toBe(true);
	});

	it('電腦的視窗太小（窄螢幕）：選單裡的「輸出影片」還在、是灰的，寫出原因（U105）', async () => {
		vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === NARROW_SCREEN }));
		render(Page, editorPage(shortFlow()).props);
		expect(await menuItem('八拍表')).toBeTruthy();
		const item = (await menuItem('輸出影片')) as HTMLButtonElement;
		expect(item).toBeTruthy();
		expect(item.disabled).toBe(true);
		expect(item.getAttribute('aria-describedby')).toBeTruthy();
		const why = document.getElementById(item.getAttribute('aria-describedby')!)!;
		expect(why.textContent).toBe('視窗太小，放大才能輸出影片');
		expect(screen.getByText('視窗太小，放大才能輸出影片')).toBeTruthy();
	});

	it('手機（窄螢幕、觸控）：選單裡沒有「輸出影片」（放大視窗也做不了）', async () => {
		vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === NARROW_SCREEN || query === '(pointer: coarse)' }));
		render(Page, editorPage(shortFlow()).props);
		expect(await menuItem('八拍表')).toBeTruthy();
		expect(await menuItem('輸出影片')).toBeNull();
		expect(screen.queryByText('視窗太小，放大才能輸出影片')).toBeNull();
	});

	it('觸控螢幕（iPad 橫拿，不窄）沒有這個按鈕', async () => {
		vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }));
		render(Page, editorPage(shortFlow()).props);
		expect(screen.queryByRole('button', { name: '八拍表' })).toBeTruthy();
		expect(await menuItem('流程設定')).toBeTruthy();
		expect(await menuItem('輸出影片')).toBeNull();
	});

	it('瀏覽器做不出來：還沒按開始就說，沒有「開始」，只有「關閉」', async () => {
		const save = async () => ({ outcome: 'saved' as const, name: '練習用.mp4' });
		await openDialog(shortFlow(), { video: { encoder: createFakeVideoEncoder({ supported: false }), save } });
		expect(await within(dialog()).findByText('這個瀏覽器不能輸出影片，請用電腦的 Chrome 或 Edge')).toBeTruthy();
		expect(within(dialog()).queryByRole('button', { name: '開始' })).toBeNull();
		await fireEvent.click(within(dialog()).getByRole('button', { name: '關閉' }));
		expect(screen.queryByRole('dialog', { name: '輸出影片' })).toBeNull();
	});

	it('失敗：寫看得懂的原因、小字寫原本的訊息，「再試一次」重新編一次', async () => {
		const encoder = createFakeVideoEncoder({ fail: 'Encoder failed: out of memory' });
		const encode = vi.spyOn(encoder, 'encode');
		await openDialog(shortFlow(), { video: { encoder, save: async () => ({ outcome: 'saved' as const, name: '練習用.mp4' }) } });
		await fireEvent.click(await within(dialog()).findByRole('button', { name: '開始' }));
		expect(await within(dialog()).findByText('沒做成：記憶體不夠，關掉其他分頁再試一次')).toBeTruthy();
		expect(within(dialog()).getByText('Encoder failed: out of memory')).toBeTruthy();
		expect(encode).toHaveBeenCalledTimes(1);
		await fireEvent.click(within(dialog()).getByRole('button', { name: '再試一次' }));
		await waitFor(() => expect(encode).toHaveBeenCalledTimes(2));
		expect(await within(dialog()).findByText('沒做成：記憶體不夠，關掉其他分頁再試一次')).toBeTruthy();
	});

	it('失敗的原因認不出來：寫一般的說法', async () => {
		const encoder = createFakeVideoEncoder({ fail: 'something broke' });
		await openDialog(shortFlow(), { video: { encoder, save: async () => ({ outcome: 'saved' as const, name: '練習用.mp4' }) } });
		await fireEvent.click(await within(dialog()).findByRole('button', { name: '開始' }));
		expect(await within(dialog()).findByText('沒做成：做影片時出了問題')).toBeTruthy();
		expect(within(dialog()).getByText('something broke')).toBeTruthy();
	});

	it('失敗的原因沒有內容：不寫小字', async () => {
		const encoder = createFakeVideoEncoder({ fail: '' });
		await openDialog(shortFlow(), { video: { encoder, save: async () => ({ outcome: 'saved' as const, name: '練習用.mp4' }) } });
		await fireEvent.click(await within(dialog()).findByRole('button', { name: '開始' }));
		expect(await within(dialog()).findByText('沒做成：做影片時出了問題')).toBeTruthy();
		expect(dialog().querySelector('.detail')).toBeNull();
		expect(within(dialog()).queryByText('Error')).toBeNull();
	});

	/** 做好了、按「存檔」：存檔丟出 e。 */
	async function saveFails(e: unknown) {
		const encoder = createFakeVideoEncoder();
		await openDialog(shortFlow(), {
			video: {
				encoder,
				save: async () => {
					throw e;
				}
			}
		});
		await fireEvent.click(await within(dialog()).findByRole('button', { name: '開始' }));
		encoder.release();
		await within(dialog()).findByText(/^做好了/, {}, DONE);
		await fireEvent.click(within(dialog()).getByRole('button', { name: '存檔' }));
	}

	it('存檔失敗：寫看得懂的中文原因，小字寫原本的訊息，影片還在、可以再按存檔', async () => {
		await saveFails(new DOMException('The request is not allowed by the user agent or the platform in the current context.', 'NotAllowedError'));
		expect(await within(dialog()).findByText('沒存成：瀏覽器不讓存，再按一次「存檔」')).toBeTruthy();
		expect(within(dialog()).getByText('The request is not allowed by the user agent or the platform in the current context.')).toBeTruthy();
		expect(within(dialog()).getByRole('button', { name: '存檔' })).toBeTruthy();
	});

	it('存檔失敗：空間不夠', async () => {
		await saveFails(new DOMException('', 'QuotaExceededError'));
		expect(await within(dialog()).findByText('沒存成：裝置的空間不夠，清出空間再存一次')).toBeTruthy();
		expect(dialog().querySelector('.detail')).toBeNull();
	});

	it('存檔失敗的原因認不出來：寫一般的說法，沒有訊息就不寫小字', async () => {
		await saveFails(new Error());
		expect(await within(dialog()).findByText('沒存成：存檔時出了問題，再按一次「存檔」')).toBeTruthy();
		expect(dialog().querySelector('.detail')).toBeNull();
		expect(within(dialog()).queryByText(/^沒存成：Error/)).toBeNull();
	});

	it('影片工具載不下來：不說瀏覽器不行，「再試一次」再問一次', async () => {
		const encoder = createFakeVideoEncoder();
		const supported = vi
			.spyOn(encoder, 'supported')
			.mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'));
		await openDialog(shortFlow(), { video: { encoder, save: async () => ({ outcome: 'saved' as const, name: '練習用.mp4' }) } });
		expect(await within(dialog()).findByText('影片工具載不下來，請連上網路再試一次；還是不行，請重新整理頁面')).toBeTruthy();
		expect(within(dialog()).queryByText(/這個瀏覽器不能輸出影片/)).toBeNull();
		expect(within(dialog()).queryByRole('button', { name: '開始' })).toBeNull();
		await fireEvent.click(within(dialog()).getByRole('button', { name: '再試一次' }));
		expect(await within(dialog()).findByRole('button', { name: '開始' })).toBeTruthy();
		expect(supported).toHaveBeenCalledTimes(2);
	});

	it('影片工具載不下來：「關閉」關掉', async () => {
		const encoder = createFakeVideoEncoder();
		vi.spyOn(encoder, 'supported').mockRejectedValue(new TypeError('Failed to fetch dynamically imported module'));
		await openDialog(shortFlow(), { video: { encoder, save: async () => ({ outcome: 'saved' as const, name: '練習用.mp4' }) } });
		await within(dialog()).findByText('影片工具載不下來，請連上網路再試一次；還是不行，請重新整理頁面');
		await fireEvent.click(within(dialog()).getByRole('button', { name: '關閉' }));
		expect(screen.queryByRole('dialog', { name: '輸出影片' })).toBeNull();
	});

	it('做好了：Esc、點背景不關（不丟掉做好的影片），按「關閉」才關', async () => {
		const page = await openDialog(shortFlow());
		await fireEvent.click(await within(dialog()).findByRole('button', { name: '開始' }));
		page.videoEncoder.release();
		await within(dialog()).findByText(/^做好了/, {}, DONE);
		await fireEvent.keyDown(window, { key: 'Escape' });
		expect(within(dialog()).getByText(/^做好了/)).toBeTruthy();
		const backdrop = dialog().parentElement!;
		await fireEvent.pointerDown(backdrop);
		await fireEvent.click(backdrop);
		expect(within(dialog()).getByText(/^做好了/)).toBeTruthy();
		await fireEvent.click(within(dialog()).getByRole('button', { name: '關閉' }));
		expect(screen.queryByRole('dialog', { name: '輸出影片' })).toBeNull();
		expect(page.videoSaves).toHaveLength(0);
	});

	it('輸出中按「取消」：編碼中止、對話框關掉；再開、再按開始，從第 0 格重新畫到最後一格', async () => {
		const flow = shortFlow();
		const page = await openDialog(flow);
		await fireEvent.click(await within(dialog()).findByRole('button', { name: '開始' }));
		await within(dialog()).findByRole('progressbar');
		await fireEvent.click(within(dialog()).getByRole('button', { name: '取消' }));
		expect(screen.queryByRole('dialog', { name: '輸出影片' })).toBeNull();
		await waitFor(() => expect(page.videoEncoder.aborted).toBe(true));
		const before = page.videoEncoder.drawn.length;

		await fromMenu('輸出影片');
		await fireEvent.click(await within(dialog()).findByRole('button', { name: '開始' }));
		await waitFor(() => expect(page.videoEncoder.drawn.length - before).toBe(framesOf(flow) - 1), DONE);
		page.videoEncoder.release();
		await within(dialog()).findByText(/^做好了/, {}, DONE);
		const again = page.videoEncoder.drawn.slice(before);
		expect(again).toHaveLength(framesOf(flow));
		expect(again).toEqual([...Array(framesOf(flow)).keys()]);
	});

	it('輸出中按 Esc 當取消', async () => {
		const page = await openDialog(shortFlow());
		await fireEvent.click(await within(dialog()).findByRole('button', { name: '開始' }));
		await within(dialog()).findByRole('progressbar');
		await fireEvent.keyDown(window, { key: 'Escape' });
		expect(screen.queryByRole('dialog', { name: '輸出影片' })).toBeNull();
		await waitFor(() => expect(page.videoEncoder.aborted).toBe(true));
	});

	it('輸出中不小心點到背景：不關、不丟掉做到一半的，照樣做完（U21）', async () => {
		const flow = shortFlow();
		const page = await openDialog(flow);
		await fireEvent.click(await within(dialog()).findByRole('button', { name: '開始' }));
		await within(dialog()).findByRole('progressbar');
		const backdrop = dialog().parentElement!;
		await fireEvent.pointerDown(backdrop);
		await fireEvent.click(backdrop);
		expect(within(dialog()).getByRole('progressbar')).toBeTruthy();
		page.videoEncoder.release();
		expect(await within(dialog()).findByText(/^做好了/, {}, DONE)).toBeTruthy();
		expect(page.videoEncoder.aborted).toBe(false);
	});

	it('還沒開始時點背景：照樣關', async () => {
		await openDialog(shortFlow());
		await within(dialog()).findByRole('button', { name: '開始' });
		const backdrop = dialog().parentElement!;
		await fireEvent.pointerDown(backdrop);
		await fireEvent.click(backdrop);
		expect(screen.queryByRole('dialog', { name: '輸出影片' })).toBeNull();
	});

	it('輸出中對話框蓋住編輯畫面：空白鍵不會開始播放', async () => {
		const page = await openDialog(shortFlow());
		await fireEvent.click(await within(dialog()).findByRole('button', { name: '開始' }));
		await within(dialog()).findByRole('progressbar');
		await fireEvent.keyDown(document.body, { key: ' ' });
		expect(page.editor.playback.playing).toBe(false);
		expect(document.querySelector<HTMLElement>('.editor')!.inert).toBe(true);
	});

	it('檢視模式也能輸出', async () => {
		const page = editorPage(shortFlow());
		render(Page, page.props);
		await fireEvent.click(screen.getByRole('button', { name: '檢視' }));
		expect(page.session.viewing).toBe(true);
		await fromMenu('輸出影片');
		await fireEvent.click(await within(dialog()).findByRole('button', { name: '開始' }));
		page.videoEncoder.release();
		expect(await within(dialog()).findByText(/^做好了/, {}, DONE)).toBeTruthy();
	});

	it('找不到音樂的段：寫段名和音樂檔名', async () => {
		await openDialog(audioFlow());
		expect(await within(dialog()).findByText('這幾段找不到音樂，影片裡沒有聲音：音樂 1「主歌.mp3」')).toBeTruthy();
	});

	it('兩段用同一個找不到的音樂檔：兩段都寫出來，看得出哪幾段沒有聲音', async () => {
		let flow = flowOf(addSegment(audioFlow(), 'music'));
		flow = flowOf(updateSegment(flow, 's2', { audioId: 'a1' }));
		await openDialog(flow);
		expect(await within(dialog()).findByText('這幾段找不到音樂，影片裡沒有聲音：音樂 1「主歌.mp3」、音樂 2「主歌.mp3」')).toBeTruthy();
	});

	it('沒選音樂的音樂段：寫段名', async () => {
		await openDialog(shortFlow());
		expect(await within(dialog()).findByText('這幾段找不到音樂，影片裡沒有聲音：音樂 1（還沒選音樂）')).toBeTruthy();
	});

	it('找不到音樂：用黃色警告框寫，旁邊「去選音樂」關掉影片、打開那一段的設定（U102）', async () => {
		await openDialog(audioFlow());
		const warning = (await within(dialog()).findByText(/^這幾段找不到音樂/)).closest('[role="note"]')!;
		expect(warning).toBeTruthy();
		expect(warning.classList.contains('hint-warn')).toBe(true);
		await fireEvent.click(within(warning as HTMLElement).getByRole('button', { name: '去選音樂' }));
		expect(screen.queryByRole('dialog', { name: '輸出影片' })).toBeNull();
		expect(screen.getByRole('dialog', { name: '音樂 1 設定' })).toBeTruthy();
	});

	it('兩段找不到音樂：「去選音樂」打開第一段的設定', async () => {
		let flow = flowOf(addSegment(audioFlow(), 'music'));
		flow = flowOf(updateSegment(flow, 's2', { audioId: 'a1' }));
		await openDialog(flow);
		await fireEvent.click(await within(dialog()).findByRole('button', { name: '去選音樂' }));
		expect(screen.getByRole('dialog', { name: '音樂 1 設定' })).toBeTruthy();
	});

	it('檢視模式：找不到音樂照樣寫，沒有「去選音樂」（檢視模式不能換音樂）', async () => {
		const page = editorPage(audioFlow());
		render(Page, page.props);
		await fireEvent.click(screen.getByRole('button', { name: '檢視' }));
		await fromMenu('輸出影片');
		expect(await within(dialog()).findByText(/^這幾段找不到音樂/)).toBeTruthy();
		expect(within(dialog()).queryByRole('button', { name: '去選音樂' })).toBeNull();
	});

	it('放不下、標記太長也用黃色警告框（U102）', async () => {
		const field = { strips: 12, layout: 'vertical' as const };
		let flow = flowOf(createFlow({ name: '標記', field }));
		flow = flowOf(
			addMembers(flow, [
				{ name: '新1234567890123456789', gender: 'F', globalRole: 'base' },
				{ name: '新人', gender: 'F', globalRole: 'base' }
			])
		);
		flow = flowOf(setMarkers(flow, 'initial'));
		flow = flowOf(addSegment(flow, 'music'));
		flow = flowOf(updateSegment(flow, 's1', { eights: 1, lastBeats: 8 }));
		const { outer } = fieldGeometry(field);
		flow = flowOf(setPositions(flow, flow.formations[0].id, { m1: [outer.x + outer.width, outer.y + 1] }));
		await openDialog(flow);
		const text = await within(dialog()).findByText(/^這幾個隊員的標記太長/);
		expect(text.closest('.hint-warn[role="note"]')).toBeTruthy();
	});
	it('輸出中按 ⌘Z、Ctrl+Z：不退流程', async () => {
		const page = editorPage(shortFlow());
		page.session.change(flowOf(renameFlow(page.session.flow!, '改過的名字')));
		render(Page, page.props);
		const before = page.session.flow;
		await fromMenu('輸出影片');
		await fireEvent.click(await within(dialog()).findByRole('button', { name: '開始' }));
		await within(dialog()).findByRole('progressbar');
		// 一次一個鍵看：連按的話復原再重做會回到原樣，看不出有沒有退
		await fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
		expect(page.session.flow).toBe(before);
		expect(page.session.canUndo).toBe(true);
		await fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
		expect(page.session.flow).toBe(before);
		expect(page.session.canUndo).toBe(true);
	});

	it('在播放時按「輸出影片」：先停下來', async () => {
		const page = editorPage(shortFlow());
		render(Page, page.props);
		await fireEvent.click(screen.getByRole('button', { name: '播放' }));
		expect(page.editor.playback.playing).toBe(true);
		await fromMenu('輸出影片');
		expect(page.editor.playback.playing).toBe(false);
	});

	it('畫每一格：給 drawFrame 每個隊員的底層、上層，用按「開始」那時的流程；沒有音樂就沒有聲音軌', async () => {
		const page = editorPage(shortFlow());
		const encode = vi.spyOn(page.videoEncoder, 'encode');
		render(Page, page.props);
		await fromMenu('輸出影片');
		await fireEvent.click(await within(dialog()).findByRole('button', { name: '開始' }));
		await within(dialog()).findByRole('progressbar');
		const job = encode.mock.calls[0][0] as VideoJob;
		// 開始之後流程才改：影片照樣用開始那時的
		page.session.change(flowOf(renameFlow(page.session.flow!, '改過的名字')));

		job.draw(0, { getContext: () => ({}) } as unknown as OffscreenCanvas);
		const [, field, frame, , roles] = vi.mocked(drawFrame).mock.calls[0];
		expect(roles).toEqual({ m1: 'top', m2: 'base', m3: 'top', m4: 'base' });
		expect(frame.title).toBe('練習用');
		expect(field).toEqual(shortFlow().field);
		expect(await job.audio()).toBeNull();
	});

	it('有八拍放不下：對話框列出來', async () => {
		let flow = flowOf(createFlow({ name: '全隊', field: { strips: 9, layout: 'vertical' } }));
		const names = Array.from({ length: 25 }, (_, i) => `第${String(i + 1).padStart(2, '0')}位` + '名'.repeat(16));
		flow = flowOf(addMembers(flow, names.map((name) => ({ name, gender: 'F' as const, globalRole: 'base' as const }))));
		flow = flowOf(addCustomRole(flow, { name: '後保側底主底上層', meaning: '' }));
		flow = flowOf(addSegment(flow, 'music'));
		flow = flowOf(updateSegment(flow, 's1', { eights: 2, lastBeats: 8 }));
		const members = flow.members.map((m) => ({ memberId: m.id, role: '後保側底主底上層' }));
		flow = flowOf(addAction(flow, { segmentId: 's1', category: 'stunt', name: '金字塔', start: 0, length: 16, note: '', members }));
		await openDialog(flow);
		expect(await within(dialog()).findByText('這幾個八拍有東西放不下，會縮成一行或拿掉：音樂 1 第 1 個八拍')).toBeTruthy();
	});

	it('有人的標記太長、站在邊上會超出影片：對話框寫出是誰', async () => {
		const field = { strips: 12, layout: 'vertical' as const };
		let flow = flowOf(createFlow({ name: '標記', field }));
		flow = flowOf(
			addMembers(flow, [
				{ name: '新1234567890123456789', gender: 'F', globalRole: 'base' },
				{ name: '新人', gender: 'F', globalRole: 'base' }
			])
		);
		flow = flowOf(setMarkers(flow, 'initial'));
		flow = flowOf(addSegment(flow, 'music'));
		flow = flowOf(updateSegment(flow, 's1', { eights: 1, lastBeats: 8 }));
		const { outer } = fieldGeometry(field);
		flow = flowOf(setPositions(flow, flow.formations[0].id, { m1: [outer.x + outer.width, outer.y + 1] }));
		await openDialog(flow);
		expect(await within(dialog()).findByText('這幾個隊員的標記太長，影片裡會被切到：新1234567890123456789')).toBeTruthy();
	});
});
