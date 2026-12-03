// 說明文字看裝置（U34）：觸控螢幕上不叫人按快捷鍵；已經在能編的畫面上，不叫人「用電腦打開」。
// 觸控螢幕、窄螢幕是媒體查詢的事：jsdom 沒有 matchMedia，換一個假的。
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NARROW_SCREEN } from '#lib/editor-layout.js';
import { editorPage, fakeServer, flush } from '#lib/test-fakes.js';
import { libSample } from '#lib/test-flows.js';
import Page from './+page.svelte';

Element.prototype.scrollIntoView = () => {};

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

/** 這台是觸控螢幕（pointer: coarse）、窄螢幕（手機）嗎。 */
function device({ touch = false, narrow = false }) {
	vi.stubGlobal('matchMedia', (q: string) => ({ matches: (touch && q === '(pointer: coarse)') || (narrow && q === NARROW_SCREEN) }));
}

describe('播放列「⋯」的起播點說明', () => {
	const hint = () => [...document.querySelectorAll('.more-hint')].map((p) => p.textContent).join('|');

	it('觸控螢幕（橫拿的 iPad）：不寫 Shift＋空白鍵', async () => {
		device({ touch: true });
		render(Page, editorPage(libSample()).props);
		await flush();
		await fireEvent.click(screen.getByRole('button', { name: '更多播放選項' }), { detail: 1 });
		expect(hint()).toContain('起播點是這次開始播的地方');
		expect(hint()).not.toContain('Shift');
	});

	it('電腦：照舊寫 Shift＋空白鍵做相反的事', async () => {
		device({});
		render(Page, editorPage(libSample()).props);
		await flush();
		await fireEvent.click(screen.getByRole('button', { name: '更多播放選項' }), { detail: 1 });
		expect(hint()).toContain('Shift＋空白鍵做相反的事');
	});
});

describe('窄螢幕的首頁：為什麼不能新建', () => {
	const note = () => document.querySelector('.home-view-only')?.textContent ?? '';

	it('縮小的電腦視窗（滑鼠）：已經在電腦上，不叫人「請用電腦」，叫人把視窗放大', async () => {
		device({ narrow: true });
		render(Page, editorPage(null).props);
		await flush();
		expect(note()).not.toContain('請用電腦');
		expect(note()).toContain('把視窗放大');
	});

	it('手機（觸控）：照舊請用電腦，或把 iPad 轉成橫的', async () => {
		device({ touch: true, narrow: true });
		render(Page, editorPage(null).props);
		await flush();
		expect(note()).toContain('請用電腦，或把 iPad 轉成橫的');
	});
});

describe('練習：還沒有要記的動作', () => {
	/** 範例流程拿掉動作：沒有環節可以記。 */
	const noActions = () => ({ ...libSample(), actions: [] });

	it('電腦（能編的畫面）：不叫人「用電腦打開」，叫人到編排加環節，按鈕直接回編排', async () => {
		device({});
		render(Page, editorPage(noActions()).props);
		await flush();
		await fireEvent.click(screen.getByRole('button', { name: '練習' }));
		const empty = screen.getByText(/^還沒有要記的動作/);
		expect(empty.textContent).not.toContain('用電腦');
		expect(empty.textContent).toContain('到「編排」的拍點格子加環節');
		await fireEvent.click(screen.getByRole('button', { name: '去編排加環節' }));
		expect(screen.getByRole('button', { name: '編排' }).getAttribute('aria-pressed')).toBe('true');
	});

	it('手機（不能編）：照舊說要用電腦或橫放的 iPad，沒有回編排的按鈕', async () => {
		device({ touch: true, narrow: true });
		render(Page, editorPage(noActions()).props);
		await flush();
		await fireEvent.click(screen.getByRole('button', { name: '練習' }));
		expect(screen.getByText(/^還沒有要記的動作/).textContent).toContain('用電腦或橫放的 iPad');
		expect(screen.queryByRole('button', { name: '去編排加環節' })).toBeNull();
	});

	it('電腦上打開別人分享、自己只能記錄的雲端流程：不能編，沒有回編排的按鈕', async () => {
		device({});
		const pw = '我們這一隊今年一定會贏 go go';
		const lin = { email: 'lin@example.com', name: '林教練', isAdmin: false, password: pw };
		const wang = { email: 'wang@example.com', name: '王教練', isAdmin: false, password: pw };
		const fake = fakeServer({
			users: [lin, wang],
			signedIn: lin.email,
			flows: [{ id: 'c1', owner: wang.email, flow: noActions(), updatedAt: new Date(2026, 10, 6).toISOString(), people: { [lin.email]: 'recorder' }, records: [] }]
		});
		render(Page, editorPage(null, { server: fake.server }).props);
		await flush();
		await fireEvent.click(screen.getByRole('button', { name: /^測試/ }));
		await flush();
		await fireEvent.click(screen.getByRole('button', { name: '練習' }));
		expect(screen.getByText(/^還沒有要記的動作/)).toBeTruthy();
		expect(screen.queryByRole('button', { name: '去編排加環節' })).toBeNull();
	});
});
