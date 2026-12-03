import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserFilePicker, downloadFile, flowFileName, safeFileBase, videoFileName } from './save';

describe('檔名', () => {
	it('流程影片叫「流程名.mp4」，不能用的字換成「_」', () => {
		expect(videoFileName('A/B: C?')).toBe('A_B_ C_.mp4');
	});

	it('流程名是空白，影片叫「流程.mp4」', () => {
		expect(videoFileName('  ')).toBe('流程.mp4');
	});

	it('流程檔照舊叫「流程名.zip」', () => {
		expect(flowFileName('A/B: C?')).toBe('A_B_ C_.zip');
		expect(flowFileName(' .. ')).toBe('流程.zip');
		expect(safeFileBase('', 'x')).toBe('x');
	});
});

describe('選流程檔（Chrome、Edge 的選檔視窗）', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('不篩副檔名：.cheer 也選得到（Android Chrome 篩 application/zip 會藏起來，ADR 0024）', async () => {
		const file = new File([], '練習用.cheer');
		const showOpenFilePicker = vi.fn(async () => [{ getFile: async () => file }]);
		vi.stubGlobal('window', { showOpenFilePicker });
		vi.stubGlobal('matchMedia', () => ({ matches: false }));
		const picked = await browserFilePicker()!();
		expect(picked?.file).toBe(file);
		expect(showOpenFilePicker).toHaveBeenCalledWith({});
	});
});

describe('觸控螢幕存成新檔（分享選單）', () => {
	afterEach(() => vi.unstubAllGlobals());

	/** 觸控螢幕、能分享檔案；share 照給的結果；下載就是點一個 <a download>，記下點了哪個檔名。 */
	function phone(share: () => Promise<void>) {
		const downloads: string[] = [];
		vi.stubGlobal('matchMedia', () => ({ matches: true }));
		vi.stubGlobal('navigator', { canShare: () => true, share: vi.fn(share) });
		vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
		vi.stubGlobal('document', {
			createElement: () => {
				const a = { href: '', download: '', click: () => downloads.push(a.download) };
				return a;
			}
		});
		return downloads;
	}

	it('分享選單打不開（瀏覽器拒絕，不是教練按取消）：改成下載，存檔不會失敗（B19）', async () => {
		const downloads = phone(() => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')));
		expect(await downloadFile(new Uint8Array([1]), '練習用.zip')).toBe('shareFailed');
		expect(downloads).toEqual(['練習用.zip']);
	});

	it('教練在分享選單按取消：不下載', async () => {
		const downloads = phone(() => Promise.reject(new DOMException('Share canceled', 'AbortError')));
		expect(await downloadFile(new Uint8Array([1]), '練習用.zip')).toBe('cancelled');
		expect(downloads).toEqual([]);
	});
});
