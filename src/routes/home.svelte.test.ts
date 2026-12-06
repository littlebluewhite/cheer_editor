// 首頁和換流程（#218）：手機首頁只放開啟、看得出只能看；最近的流程同名的分得出來、「另一個分頁正在編」即時更新、丟掉有回饋；
// 新建和開檔以後一律回到「編排・編輯」。
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { overwriteSetLocale, setLocale } from '#lib/paraglide/runtime.js';
import { createFlow, renameFlow, writeFlowFile } from '#lib/core';
import type { DraftStore } from '#lib/file/draft.js';
import { NARROW_SCREEN } from '#lib/editor-layout.js';
import type { OpenTabChannel } from '#lib/tab-channel.js';
import { audioFlow, editorPage, fakeDraftStore, fakeTabs, flush, openFile, testEditor, fromMenu } from '#lib/test-fakes.js';
import { flowOf, libSample } from '#lib/test-flows.js';
import Page from './+page.svelte';

Element.prototype.scrollIntoView = () => {};

afterEach(() => vi.unstubAllGlobals());

const newFlowOf = (name: string) => flowOf(createFlow({ name, field: { strips: 9, layout: 'vertical' } }));

function home(draftStore: DraftStore, openTabChannel: OpenTabChannel | null = null) {
	return render(Page, editorPage(null, { draftStore, openTabChannel }).props);
}

/** 首頁「最近的流程」裡那支流程的按鈕（點了打開它）。 */
const recent = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) });

describe('換語言', () => {
	it('首頁（沒登入）右上角可以換語言', async () => {
		home(fakeDraftStore().store);
		await flush();
		expect(screen.getByRole('combobox', { name: '語言' })).toBeTruthy();
	});

	it('打好的流程名字、選好的場地，換語言（整頁重新載入）後還在（U64）', async () => {
		// 真的 setLocale 會整頁重新載入（jsdom 做不到）：換成記下來，再自己送 pagehide、重畫一次首頁
		const original = setLocale;
		const switched: string[] = [];
		overwriteSetLocale((locale) => void switched.push(locale));
		onTestFinished(() => overwriteSetLocale(original));
		home(fakeDraftStore().store);
		await flush();
		await fireEvent.input(screen.getByLabelText('流程名字'), { target: { value: 'Lang test' } });
		await fireEvent.click(screen.getByRole('radio', { name: /自訂/ }));
		await fireEvent.input(screen.getByLabelText('條數'), { target: { value: '7' } });
		await fireEvent.click(screen.getByRole('radio', { name: '橫放' }));
		await fireEvent.change(screen.getByRole('combobox', { name: '語言' }), { target: { value: 'en' } });
		expect(switched.at(-1)).toBe('en');
		window.dispatchEvent(new Event('pagehide'));
		cleanup();

		home(fakeDraftStore().store);
		await flush();
		expect((screen.getByLabelText('流程名字') as HTMLInputElement).value).toBe('Lang test');
		expect((screen.getByRole('radio', { name: /自訂/ }) as HTMLInputElement).checked).toBe(true);
		expect((screen.getByLabelText('條數') as HTMLInputElement).value).toBe('7');
		expect((screen.getByRole('radio', { name: '橫放' }) as HTMLInputElement).checked).toBe(true);

		// 只接回一次：再重畫一次（之後沒有換語言、沒有離開）是空的
		cleanup();
		home(fakeDraftStore().store);
		await flush();
		expect((screen.getByLabelText('流程名字') as HTMLInputElement).value).toBe('');
	});
});

describe('手機首頁', () => {
	it('窄螢幕首頁沒有新建：只有「開啟流程檔」，寫著手機只能看', async () => {
		vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === NARROW_SCREEN }));
		home(fakeDraftStore().store);
		await flush();
		expect(screen.queryByLabelText('流程名字')).toBeNull();
		expect(screen.queryByRole('button', { name: '建立' })).toBeNull();
		expect(screen.getByLabelText('開啟流程檔')).toBeTruthy();
		expect(screen.getByText(/檢視模式/).textContent).toContain('只能看');
	});

	it('手機首頁說草稿存在哪裡：不寫「這台電腦」（N37）', async () => {
		vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === NARROW_SCREEN }));
		const drafts = fakeDraftStore();
		drafts.all.set('n1', { bytes: writeFlowFile(newFlowOf('全國賽'), {}), savedAt: new Date(2026, 10, 4, 9, 0) });
		home(drafts.store);
		await flush();
		const note = screen.getByText(/草稿只存在/).textContent!;
		expect(note).not.toContain('電腦');
	});
});

describe('新建和開檔以後回到編排・編輯', () => {
	const editPressed = () => screen.getByRole('button', { name: '編輯' }).getAttribute('aria-pressed');
	const arrangePressed = () => screen.getByRole('button', { name: '編排' }).getAttribute('aria-pressed');

	it('檢視模式時按「新建」建一支新的：回到編輯', async () => {
		const { session, props } = editorPage(libSample());
		render(Page, props);
		await fireEvent.click(screen.getByRole('button', { name: '檢視' }));
		expect(session.viewing).toBe(true);
		await fromMenu('新建');
		await fireEvent.input(screen.getByLabelText('流程名字'), { target: { value: '全國賽' } });
		await fireEvent.click(screen.getByRole('button', { name: '建立' }));
		await flush();
		expect(session.viewing).toBe(false);
		expect(editPressed()).toBe('true');
	});

	it('檢視模式時從上方列開檔：回到編輯', async () => {
		const { session, props } = editorPage(libSample());
		render(Page, props);
		await fireEvent.click(screen.getByRole('button', { name: '檢視' }));
		await openFile(writeFlowFile(audioFlow(), {}));
		expect(session.flow!.name).toBe('練習用');
		expect(session.viewing).toBe(false);
		expect(editPressed()).toBe('true');
	});

	it('在練習分頁時從上方列開檔：回到編排', async () => {
		const { props } = editorPage(libSample());
		render(Page, props);
		await fireEvent.click(screen.getByRole('button', { name: '練習' }));
		expect(arrangePressed()).toBe('false');
		await openFile(writeFlowFile(audioFlow(), {}));
		expect(arrangePressed()).toBe('true');
		expect(editPressed()).toBe('true');
	});
});

describe('首頁：最近的流程', () => {
	it('同名兩支：寫最後改的時間分得出來，「丟掉」也分得出是哪一支', async () => {
		const drafts = fakeDraftStore();
		drafts.all.set('n1', { bytes: writeFlowFile(newFlowOf('全國賽'), {}), savedAt: new Date(2026, 10, 4, 9, 0) });
		drafts.all.set('n2', { bytes: writeFlowFile(newFlowOf('全國賽'), {}), savedAt: new Date(2026, 10, 5, 14, 3) });
		home(drafts.store);
		await flush();
		const names = screen.getAllByRole('button', { name: /^全國賽/ }).map((b) => b.textContent);
		expect(names).toEqual([expect.stringContaining('最後改 11/5 14:03'), expect.stringContaining('最後改 11/4 09:00')]);
		await fireEvent.click(screen.getByRole('button', { name: '丟掉「全國賽」（最後改 11/4 09:00）' }));
		await fireEvent.click(screen.getByRole('button', { name: '丟掉' }));
		await flush();
		// 收起「已丟掉・復原」才真的刪（U63）
		await fireEvent.click(screen.getByRole('button', { name: '收起提示' }));
		await vi.waitFor(() => expect(drafts.all.has('n1')).toBe(false));
		expect(drafts.all.has('n2')).toBe(true);
	});

	it('同名兩支：也寫人數和總長，一眼分得出版本；不同名的不多寫（U95）', async () => {
		const drafts = fakeDraftStore();
		drafts.all.set('n1', { bytes: writeFlowFile(newFlowOf('全國賽'), {}), savedAt: new Date(2026, 10, 4, 9, 0) });
		drafts.all.set('n2', { bytes: writeFlowFile(flowOf(renameFlow(audioFlow(), '全國賽')), {}), savedAt: new Date(2026, 10, 5, 14, 3) });
		drafts.all.set('n3', { bytes: writeFlowFile(newFlowOf('縣賽'), {}), savedAt: new Date(2026, 10, 3, 8, 0) });
		home(drafts.store);
		await flush();
		const names = screen.getAllByRole('button', { name: /^全國賽/ }).map((b) => b.textContent);
		// audioFlow：1 個人、一段 8 個八拍的音樂（150 BPM：64 拍 × 0.4 秒）
		expect(names).toEqual([expect.stringContaining('1 人・0:25.6'), expect.stringContaining('0 人・0:00.0')]);
		expect(recent('縣賽').textContent).not.toContain('人');
	});

	it('同名、同一分鐘改的兩支：時間寫到秒分得出來，「丟掉」的確認框也寫是哪一支，不只寫名字（N40）', async () => {
		const drafts = fakeDraftStore();
		drafts.all.set('n1', { bytes: writeFlowFile(newFlowOf('全國賽'), {}), savedAt: new Date(2026, 10, 4, 9, 0, 5) });
		drafts.all.set('n2', { bytes: writeFlowFile(newFlowOf('全國賽'), {}), savedAt: new Date(2026, 10, 4, 9, 0, 40) });
		home(drafts.store);
		await flush();
		const names = screen.getAllByRole('button', { name: /^全國賽/ }).map((b) => b.textContent);
		expect(names).toEqual([expect.stringContaining('最後改 11/4 09:00:40'), expect.stringContaining('最後改 11/4 09:00:05')]);
		await fireEvent.click(screen.getByRole('button', { name: '丟掉「全國賽」（最後改 11/4 09:00:05）' }));
		expect(screen.getByRole('alertdialog').textContent).toContain('丟掉「全國賽」（最後改 11/4 09:00:05）的草稿？');
	});

	it('另一個分頁打開、離開一支流程：首頁的「另一個分頁正在編」跟著出現、消失，不用重新整理', async () => {
		const drafts = fakeDraftStore();
		const tabs = fakeTabs();
		const other = testEditor(null, { draftStore: drafts.store, openTabChannel: tabs });
		other.editor.file.connect();
		await flush();
		other.editor.file.create(newFlowOf('全國賽'));
		await flush();
		await other.editor.file.leaveToHome();
		home(drafts.store, tabs);
		await flush();
		await new Promise((r) => setTimeout(r, 350));
		expect(recent('全國賽').textContent).not.toContain('另一個分頁正在編');

		const [id] = drafts.all.keys();
		await other.editor.file.openRecent(id);
		await vi.waitFor(() => expect(recent('全國賽').textContent).toContain('另一個分頁正在編'));
		// 那個分頁換去編別支：不再標
		other.editor.file.create(newFlowOf('縣賽'));
		await vi.waitFor(() => expect(recent('全國賽').textContent).not.toContain('另一個分頁正在編'));
	});

	it('另一個分頁關掉：「另一個分頁正在編」當下就拿掉', async () => {
		const drafts = fakeDraftStore();
		const tabs = fakeTabs();
		const other = testEditor(null, { draftStore: drafts.store, openTabChannel: tabs });
		const closeOther = other.editor.file.connect();
		await flush();
		other.editor.file.create(newFlowOf('全國賽'));
		await flush();
		home(drafts.store, tabs);
		await vi.waitFor(() => expect(recent('全國賽').textContent).toContain('另一個分頁正在編'));
		closeOther();
		await flush();
		expect(recent('全國賽').textContent).not.toContain('另一個分頁正在編');
	});

	it('另一個分頁正在編的那支：「丟掉」是灰的，旁邊寫為什麼（U62）', async () => {
		const drafts = fakeDraftStore(writeFlowFile(audioFlow(), {}));
		const tabs = fakeTabs();
		const other = testEditor(null, { draftStore: drafts.store, openTabChannel: tabs });
		other.editor.file.connect();
		await flush();
		other.editor.file.create(newFlowOf('全國賽'));
		await flush();
		home(drafts.store, tabs);
		await vi.waitFor(() => expect(recent('全國賽').textContent).toContain('另一個分頁正在編'));

		const busy = screen.getByRole('button', { name: '丟掉「全國賽」' }) as HTMLButtonElement;
		expect(busy.disabled).toBe(true);
		expect(busy.getAttribute('aria-describedby')).toBeTruthy();
		expect(document.getElementById(busy.getAttribute('aria-describedby')!)!.textContent).toContain('另一個分頁正在編');
		expect((screen.getByRole('button', { name: '丟掉「練習用」' }) as HTMLButtonElement).disabled).toBe(false);
	});
});

describe('首頁：丟掉草稿可以復原（U63、U62）', () => {
	/** 最近的流程三支：全國賽（最新）、縣賽、區賽。 */
	async function three() {
		const drafts = fakeDraftStore();
		drafts.all.set('n1', { bytes: writeFlowFile(newFlowOf('全國賽'), {}), savedAt: new Date(2026, 10, 6, 9, 0) });
		drafts.all.set('n2', { bytes: writeFlowFile(newFlowOf('縣賽'), {}), savedAt: new Date(2026, 10, 5, 9, 0) });
		drafts.all.set('n3', { bytes: writeFlowFile(newFlowOf('區賽'), {}), savedAt: new Date(2026, 10, 4, 9, 0) });
		const page = editorPage(null, { draftStore: drafts.store });
		const { unmount } = render(Page, page.props);
		await flush();
		return { drafts, unmount, ...page };
	}

	async function discard(name: string) {
		await fireEvent.click(screen.getByRole('button', { name: `丟掉「${name}」` }));
		await fireEvent.click(screen.getByRole('button', { name: '丟掉' }));
		await flush();
	}

	const toast = () => screen.getByText(/^已丟掉/).closest('.toast') as HTMLElement;

	it.each(['第一次', '最後一次'])('%s取鎖被拒：首頁顯示沒有丟掉，還能開原草稿', async (when) => {
		const drafts = fakeDraftStore(writeFlowFile(audioFlow(), {}));
		const tabs = fakeTabs({ locks: true });
		home(drafts.store, tabs);
		await flush();
		if (when === '最後一次') {
			await discard('練習用');
			await screen.findByText(/^已丟掉/);
		}
		tabs.opened[0].locks!.take = () => Promise.reject(new DOMException('blocked', 'InvalidStateError'));
		if (when === '第一次') await discard('練習用');
		else await fireEvent.click(within(toast()).getByRole('button', { name: '收起提示' }));
		expect(await screen.findByText('「練習用」的草稿刪不掉，沒有丟掉')).toBeTruthy();
		expect(await screen.findByRole('button', { name: /^練習用/ })).toBeTruthy();
		expect(screen.queryByRole('button', { name: '復原' })).toBeNull();
		expect(await drafts.store.load('current')).not.toBeNull();
	});

	it('復原時寫入失敗，說明失敗並保留復原按鈕；重試後開新首頁，草稿和音樂仍在', async () => {
		const drafts = fakeDraftStore();
		await drafts.store.save('current', writeFlowFile(audioFlow(), {}), { 'audio/a1.mp3': new Uint8Array([7, 9]) });
		const original = await drafts.store.load('current');
		const tabs = fakeTabs({ locks: true });
		const page = home(drafts.store, tabs);
		await screen.findByRole('button', { name: /^練習用/ });
		await discard('練習用');
		await screen.findByText(/^已丟掉/);
		const writing = Promise.withResolvers<boolean>();
		vi.spyOn(drafts.store.discards!, 'settle').mockReturnValueOnce(writing.promise);
		await fireEvent.click(screen.getByRole('button', { name: '復原' }));
		await fireEvent.click(screen.getByRole('button', { name: '收起提示' }));
		writing.reject(new Error('storage unavailable'));
		expect(await screen.findByText('「練習用」的草稿還沒復原，請再試一次')).toBeTruthy();
		await fireEvent.click(screen.getByRole('button', { name: '復原' }));
		expect(await screen.findByRole('button', { name: /^練習用/ })).toBeTruthy();
		expect(screen.queryByRole('button', { name: '復原' })).toBeNull();
		page.unmount();
		home(drafts.store, tabs);
		expect(await screen.findByRole('button', { name: /^練習用/ })).toBeTruthy();
		expect(await drafts.store.load('current')).toEqual(original);
	});

	it('丟掉：那一列馬上拿掉，下面浮出「已丟掉…・復原」，焦點移到下一列；草稿先留著，按復原就回來', async () => {
		const { drafts } = await three();
		await discard('縣賽');
		expect(screen.queryByRole('button', { name: /^縣賽/ })).toBeNull();
		expect(toast().textContent).toContain('已丟掉「縣賽」的草稿');
		expect(document.activeElement).toBe(recent('區賽'));
		expect(drafts.all.has('n2')).toBe(true);

		await fireEvent.click(within(toast()).getByRole('button', { name: '復原' }));
		await flush();
		expect(recent('縣賽')).toBeTruthy();
		expect(document.activeElement).toBe(recent('縣賽'));
		expect(screen.queryByText(/^已丟掉/)).toBeNull();
		expect(drafts.all.has('n2')).toBe(true);
	});

	it('丟掉最後一列：焦點移到上一列；只剩一支也丟掉：焦點在「復原」，清單空了照樣復原得回來', async () => {
		await three();
		await discard('區賽');
		expect(document.activeElement).toBe(recent('縣賽'));
		await discard('縣賽');
		await discard('全國賽');
		expect(screen.queryByRole('button', { name: /^全國賽/ })).toBeNull();
		expect(document.activeElement).toBe(within(toast()).getByRole('button', { name: '復原' }));
		await fireEvent.click(document.activeElement!);
		await flush();
		expect(recent('全國賽')).toBeTruthy();
	});

	it('提示收掉了（按 ×）才真的刪；丟第二支時第一支就真的刪', async () => {
		const { drafts } = await three();
		await discard('縣賽');
		await fireEvent.click(within(toast()).getByRole('button', { name: '收起提示' }));
		await flush();
		await vi.waitFor(() => expect(drafts.all.has('n2')).toBe(false));

		await discard('區賽');
		await discard('全國賽');
		await vi.waitFor(() => expect(drafts.all.has('n3')).toBe(false));
		expect(drafts.all.has('n1')).toBe(true);
		// 重新讀清單（例：別的草稿存了）也不會把還能復原的那支列回來
		expect(screen.queryByRole('button', { name: /^全國賽/ })).toBeNull();
	});

	it('過了幾秒「已丟掉・復原」自己收掉：草稿真的刪了', async () => {
		const { drafts } = await three();
		await fireEvent.click(screen.getByRole('button', { name: '丟掉「縣賽」' }));
		vi.useFakeTimers();
		try {
			await fireEvent.click(screen.getByRole('button', { name: '丟掉' }));
			await vi.advanceTimersByTimeAsync(0);
			expect(toast()).toBeTruthy();
			Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
			try {
				document.dispatchEvent(new Event('visibilitychange'));
				await vi.advanceTimersByTimeAsync(9000);
			} finally {
				delete (document as { visibilityState?: string }).visibilityState;
			}
			expect(drafts.all.has('n2')).toBe(true);
			await vi.advanceTimersByTimeAsync(1100);
		} finally {
			vi.useRealTimers();
		}
		await flush();
		expect(screen.queryByText(/^已丟掉/)).toBeNull();
		expect(drafts.all.has('n2')).toBe(false);
	});

	it('還能復原時關掉分頁（pagehide）：現在就真的刪，重新整理不會又列出來', async () => {
		const { drafts } = await three();
		await discard('縣賽');
		window.dispatchEvent(new Event('pagehide'));
		await vi.waitFor(() => expect(drafts.all.has('n2')).toBe(false));
	});

	it('還能復原時切到別的分頁：回來仍能復原原草稿', async () => {
		const { drafts } = await three();
		await discard('縣賽');
		Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
		try {
			document.dispatchEvent(new Event('visibilitychange'));
			await flush();
		} finally {
			delete (document as { visibilityState?: string }).visibilityState;
		}
		expect(drafts.all.has('n2')).toBe(true);
		await fireEvent.click(within(toast()).getByRole('button', { name: '復原' }));
		await flush();
		expect(recent('縣賽')).toBeTruthy();
	});

	it('用鍵盤：丟掉後按 Tab、點別的地方，「復原」還在（首頁的提示不因下一個操作收掉），Tab 得到', async () => {
		await three();
		await discard('縣賽');
		await fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
		await fireEvent.pointerDown(document.body);
		await flush();
		expect(within(toast()).getByRole('button', { name: '復原' })).toBeTruthy();
	});

	it('還能復原時在首頁開到打不開的檔：還能復原', async () => {
		const { drafts } = await three();
		await discard('縣賽');
		await openFile(new TextEncoder().encode('不是 zip'), '開啟流程檔', '壞的.zip');
		expect(drafts.all.has('n2')).toBe(true);
		await fireEvent.click(within(toast()).getByRole('button', { name: '復原' }));
		await flush();
		expect(recent('縣賽')).toBeTruthy();
	});

	it('還能復原時換到別的頁面（例：登入，頁面拆掉）：丟掉的那支真的刪', async () => {
		const { drafts, unmount } = await three();
		await discard('縣賽');
		unmount();
		await vi.waitFor(() => expect(drafts.all.has('n2')).toBe(false));
	});

	it('還能復原時就開了別支（新建）：丟掉的那支真的刪', async () => {
		const { drafts } = await three();
		await discard('縣賽');
		await fireEvent.input(screen.getByLabelText('流程名字'), { target: { value: '新的' } });
		await fireEvent.click(screen.getByRole('button', { name: '建立' }));
		await vi.waitFor(() => expect(drafts.all.has('n2')).toBe(false));
	});

	it('丟掉的確認框不再寫「不能復原」', async () => {
		const drafts = fakeDraftStore(writeFlowFile(audioFlow(), {}));
		home(drafts.store);
		await flush();
		// 改過沒存的那種（草稿跟檔案不一樣）
		await fireEvent.click(screen.getByRole('button', { name: '丟掉「練習用」' }));
		expect(screen.getByRole('alertdialog').textContent).not.toContain('不能復原');
	});
});
