// 離開流程（#407）：回首頁、新建、重新整理走同一條路，草稿留不留、要不要問只寫在 flow-file 的一個地方。
// 回首頁：改過沒存的留在草稿裡，不問。新建：改過沒存的先問存不存。沒改過的兩邊都留在最近的流程。
// 表單裡打了還沒送出的字（加隊員、新動作）不在流程、也不在草稿裡：換流程前先提醒。
// 重新整理（同一個分頁）：首頁最上面寫剛剛在編哪支，按「繼續編」打開。
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import { addSegment } from '#lib/core';
import { editorPage, fakeDraftStore, flush, fromMenu } from '#lib/test-fakes.js';
import { flowOf, libSample } from '#lib/test-flows.js';
import Page from './+page.svelte';

// jsdom 沒有 scrollIntoView。
Element.prototype.scrollIntoView = () => {};

type Drafts = ReturnType<typeof fakeDraftStore>;

/** 首頁「最近的流程」裡那支流程的按鈕（點了打開它）。 */
const recent = (name: string) => within(screen.getByRole('list', { name: '最近的流程' })).getByRole('button', { name: new RegExp(`^${name}`) });

/** 頁面打開（首頁），草稿讀過了。 */
async function home(drafts: Drafts) {
	const page = editorPage(null, { draftStore: drafts.store });
	const view = render(Page, page.props);
	await flush();
	return { ...page, view };
}

/** 首頁新建「全國賽」。 */
async function created(drafts: Drafts) {
	const page = await home(drafts);
	await fireEvent.input(screen.getByLabelText('流程名字'), { target: { value: '全國賽' } });
	await fireEvent.click(screen.getByRole('button', { name: '建立' }));
	await flush();
	return page;
}

/** 改一步：在最後加一段口號。 */
const addChant = (page: Awaited<ReturnType<typeof home>>) => page.session.change(flowOf(addSegment(page.session.flow!, 'chant')));

/** 重新整理：離開時存草稿（pagehide），拆掉頁面，同一個分頁再打開。 */
async function reload(page: Awaited<ReturnType<typeof home>>, drafts: Drafts) {
	window.dispatchEvent(new Event('pagehide'));
	await flush();
	page.view.unmount();
	return home(drafts);
}

describe('存檔、新建、回首頁：這支留在最近的流程', () => {
	it('改了沒存按新建，確認框按「先存檔」：存好回到首頁，最近的流程裡有這支，不寫「還沒存」（B10）', async () => {
		const drafts = fakeDraftStore();
		const page = await created(drafts);
		addChant(page);
		await fromMenu('新建');
		await fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '先存檔' }));
		await flush();
		expect(page.session.flow).toBeNull();
		expect(recent('全國賽').textContent).not.toContain('還沒存');
	});

	it('新建後沒改就按新建：不問，回到首頁，這支跟按「回首頁」一樣留在最近的流程（U61）', async () => {
		const drafts = fakeDraftStore();
		await created(drafts);
		await fromMenu('新建');
		await flush();
		expect(screen.queryByRole('alertdialog')).toBeNull();
		expect(recent('全國賽').textContent).not.toContain('還沒存');
	});

	it('電腦版選單有「回首頁」：改了沒存也不問，回到首頁，這支寫「還沒存」，打開改的還在（U10）', async () => {
		const drafts = fakeDraftStore();
		const page = await created(drafts);
		addChant(page);
		await fromMenu('回首頁');
		await flush();
		expect(screen.queryByRole('alertdialog')).toBeNull();
		expect(page.session.flow).toBeNull();
		expect(recent('全國賽').textContent).toContain('還沒存');
		await fireEvent.click(recent('全國賽'));
		await flush();
		expect(page.session.flow!.segments.map((s) => s.kind)).toEqual(['chant']);
		expect(screen.getByText('未存')).toBeTruthy();
	});

	it('名單上改名字、焦點還在欄位裡就回首頁（Safari 點按鈕不拿走焦點）：字先送出，留在草稿裡，不問', async () => {
		const drafts = fakeDraftStore();
		const page = await home(drafts);
		page.editor.file.create(libSample());
		await flush();
		await fireEvent.click(screen.getByRole('tab', { name: /^隊員/ }));
		const name = screen.getByLabelText('第 1 位隊員的名字') as HTMLInputElement;
		name.focus();
		await fireEvent.input(name, { target: { value: '阿美' } });
		page.editor.file.leaveToHome();
		await flush();
		expect(screen.queryByRole('alertdialog')).toBeNull();
		await fireEvent.click(recent('測試'));
		await flush();
		expect(page.session.flow!.members[0].name).toBe('阿美');
	});

	it('改了沒存、回首頁要等草稿寫好：編輯器凍住、寫「正在存草稿…」，按 ⌘Z 退不了；寫好了回首頁（codex 審查）', async () => {
		const drafts = fakeDraftStore();
		const page = await created(drafts);
		addChant(page);
		const save = drafts.store.save;
		let saved = () => {};
		drafts.store.save = (...args) => new Promise((done) => (saved = () => void save(...args).then(done)));
		await fromMenu('回首頁');
		await flush();
		expect(document.querySelector<HTMLElement>('.editor')!.inert).toBe(true);
		expect(screen.getByText('正在存草稿…').getAttribute('role')).toBe('status');
		await fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
		await flush();
		expect(page.session.flow!.segments.map((s) => s.kind)).toEqual(['chant']);
		saved();
		await flush();
		expect(page.session.flow).toBeNull();
		expect(screen.queryByText('正在存草稿…')).toBeNull();
	});

	it('等候中才放開拖曳：同一個 10 秒期限到就能再試，重開保留拖好的長度', async () => {
		const drafts = fakeDraftStore();
		const page = await home(drafts);
		page.editor.file.create(libSample());
		await flush();
		vi.useFakeTimers();
		try {
			const save = drafts.store.save;
			const first = Promise.withResolvers<void>();
			drafts.store.save = async (...args) => {
				drafts.store.save = () => new Promise(() => {});
				await save(...args);
				await first.promise;
			};
			addChant(page);
			const handle = document.querySelector('[data-lane="m2"] [data-action-id="x1"] [data-resize]')!;
			await fireEvent.pointerDown(handle, { clientX: 100, button: 0 });
			// 拖到這個音樂段最尾端（4 個八拍，共 64 個半拍）。
			await fireEvent.pointerMove(window, { clientX: 1100 });
			await fromMenu('回首頁');
			await vi.advanceTimersByTimeAsync(9000);
			await fireEvent.pointerUp(window, { clientX: 1100 });
			first.resolve();
			await vi.advanceTimersByTimeAsync(999);
			expect(document.querySelector<HTMLElement>('.editor')!.inert).toBe(true);
			await vi.advanceTimersByTimeAsync(1);
			expect(document.querySelector<HTMLElement>('.editor')!.inert).toBe(false);
			expect(page.session.flow?.actions[0].length).toBe(64);

			drafts.store.save = save;
			await fromMenu('回首頁');
			await vi.advanceTimersByTimeAsync(0);
			await fireEvent.click(recent('測試'));
			await vi.advanceTimersByTimeAsync(0);
			expect(page.session.flow?.actions[0].length).toBe(64);
		} finally {
			vi.useRealTimers();
		}
	});

	it('回首頁寫草稿失敗：解開編輯器、留在原處，說存不進草稿（codex 審查）', async () => {
		const drafts = fakeDraftStore();
		const page = await created(drafts);
		addChant(page);
		drafts.store.save = () => Promise.reject(new Error('QuotaExceededError'));
		await fromMenu('回首頁');
		await flush();
		expect(page.session.flow).not.toBeNull();
		expect(document.querySelector<HTMLElement>('.editor')!.inert).toBe(false);
		expect(screen.getByText('存不進草稿（這台的空間不夠、或瀏覽器不讓存），還沒回首頁：先存檔，修改才不會不見')).toBeTruthy();
	});
});

describe('表單裡打了字還沒送出就換流程：先提醒（B25）', () => {
	/** 開著存好的流程，在加隊員的名字框打字，再點別的地方（Chrome 點「選單」會拿走焦點）。 */
	async function typedNotAdded() {
		const page = editorPage(libSample(), { draftStore: fakeDraftStore().store });
		render(Page, page.props);
		await flush();
		await fireEvent.click(screen.getByRole('tab', { name: /^隊員/ }));
		const names = screen.getByLabelText(/^名字/) as HTMLTextAreaElement;
		names.focus();
		await fireEvent.input(names, { target: { value: '小美' } });
		screen.getByRole('button', { name: '選單' }).focus();
		return { ...page, names };
	}

	it.each(['新建', '回首頁'])('按「%s」：先問；取消留在原本的流程，字還在；按「不要了，繼續」才換', async (item) => {
		const { session, names } = await typedNotAdded();
		await fromMenu(item);
		const box = screen.getByRole('alertdialog');
		expect(box.textContent).toContain('還沒送出');
		// 流程本身沒改：沒有「先存檔」
		expect(within(box).queryByRole('button', { name: '先存檔' })).toBeNull();
		await fireEvent.click(within(box).getByRole('button', { name: '取消' }));
		expect(session.flow).not.toBeNull();
		expect(names.value).toBe('小美');
		await fromMenu(item);
		await fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '不要了，繼續' }));
		await flush();
		expect(session.flow).toBeNull();
	});

	it('流程也改了沒存，按新建：問存不存，也說打的字會不見', async () => {
		const page = await typedNotAdded();
		page.session.change(flowOf(addSegment(page.session.flow!, 'chant')));
		await flush();
		await fromMenu('新建');
		const box = screen.getByRole('alertdialog');
		expect(box.textContent).toContain('還沒存');
		expect(box.textContent).toContain('還沒送出');
		expect(within(box).getByRole('button', { name: '先存檔' })).toBeTruthy();
	});

	it('新動作表單打了名字還沒新增：按新建先問', async () => {
		const page = editorPage(libSample(), { draftStore: fakeDraftStore().store });
		render(Page, page.props);
		await flush();
		page.session.selectMembers(['m1']);
		await flush();
		const name = screen.getByLabelText('名稱') as HTMLInputElement;
		name.focus();
		await fireEvent.input(name, { target: { value: '高 Lib' } });
		screen.getByRole('button', { name: '選單' }).focus();
		await fromMenu('新建');
		expect(screen.getByRole('alertdialog').textContent).toContain('還沒送出');
	});

	it('新動作表單打了名字還沒新增、再去選一個已經有的動作（打的字收起來）：回首頁照樣先問（codex 審查）', async () => {
		const page = editorPage(libSample(), { draftStore: fakeDraftStore().store });
		render(Page, page.props);
		await flush();
		page.session.selectMembers(['m1']);
		await flush();
		const name = screen.getByLabelText('名稱') as HTMLInputElement;
		name.focus();
		await fireEvent.input(name, { target: { value: '高 Lib' } });
		screen.getByRole('button', { name: '選單' }).focus();
		page.session.selectAction(page.session.flow!.actions[0].id);
		await flush();
		await fromMenu('回首頁');
		expect(screen.getByRole('alertdialog').textContent).toContain('還沒送出');
		expect(page.session.flow).not.toBeNull();
	});
});

describe('重新整理：首頁最上面寫剛剛在編哪支（U55）', () => {
	it('改到一半重新整理：首頁寫「剛剛在編：「全國賽」（還沒存）」，按「繼續編」打開，改的還在', async () => {
		const drafts = fakeDraftStore();
		const first = await created(drafts);
		addChant(first);
		const page = await reload(first, drafts);
		expect(screen.getByText('剛剛在編：「全國賽」（還沒存）')).toBeTruthy();
		await fireEvent.click(screen.getByRole('button', { name: '繼續編' }));
		await flush();
		expect(page.session.flow!.segments.map((s) => s.kind)).toEqual(['chant']);
		expect(screen.getByText('未存')).toBeTruthy();
	});

	it('存好以後重新整理：寫存好的那支（沒有「還沒存」）', async () => {
		const drafts = fakeDraftStore();
		const first = await created(drafts);
		addChant(first);
		await first.editor.file.save();
		await reload(first, drafts);
		expect(screen.getByText('剛剛在編：「全國賽」')).toBeTruthy();
	});

	it('回首頁以後才重新整理：不寫剛剛在編（最近的流程照樣有）', async () => {
		const drafts = fakeDraftStore();
		const first = await created(drafts);
		await fromMenu('回首頁');
		await flush();
		await reload(first, drafts);
		expect(screen.queryByRole('button', { name: '繼續編' })).toBeNull();
		expect(recent('全國賽')).toBeTruthy();
	});
});
