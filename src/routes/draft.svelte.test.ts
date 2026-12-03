// 頁面：首頁列出最近的流程（有草稿的那幾支，點了打開、丟掉先問），欄位裡打了字還沒送出時關分頁先問（不顯示「未存」、不進草稿）。
// 「未存」只看流程內容跟最後一次存檔或建立時一不一樣（#406）。
// 草稿的規則（停手 1 秒存、存檔後清掉、兩個分頁…）在 src/lib/flow-file.test.ts。IndexedDB 換成記憶體裡的假草稿庫。
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { unzipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import { addSegment, createFlow, readFlowFile, renameFlow, writeFlowFile } from '#lib/core';
import type { DraftMusic, DraftStore } from '#lib/file/draft.js';
import type { OpenTabChannel } from '#lib/tab-channel.js';
import { audioFlow, editorPage, fakeDraftStore, fakeTabs, flush, fromMenu, openFile, testEditor } from '#lib/test-fakes.js';
import { flowOf, libSample } from '#lib/test-flows.js';
import { hasUnsavedChanges } from '#lib/unsaved.js';
import Page from './+page.svelte';

function setup(draftStore: DraftStore, openTabChannel: OpenTabChannel | null = null) {
	return render(Page, editorPage(null, { draftStore, openTabChannel }).props);
}

const newFlowOf = (name: string) => flowOf(createFlow({ name, field: { strips: 9, layout: 'vertical' } }));

async function newFlow() {
	await fireEvent.input(screen.getByLabelText('流程名字'), { target: { value: '全國賽' } });
	await fireEvent.click(screen.getByRole('button', { name: '建立' }));
}

/** 關掉分頁、重新整理：瀏覽器有沒有先問。 */
function leaveAsks() {
	const e = new Event('beforeunload', { cancelable: true });
	window.dispatchEvent(e);
	return e.defaultPrevented;
}

/** 首頁「最近的流程」裡那支流程的按鈕（點了打開它）。 */
const recent = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) });

describe('首頁：最近的流程', () => {
	it('有兩支流程的草稿：首頁照樣看得到新建、開檔，旁邊列出這兩支；點一支打開它（還算未存）', async () => {
		const drafts = fakeDraftStore();
		drafts.all.set('n1', { bytes: writeFlowFile(newFlowOf('全國賽'), {}), savedAt: new Date(2026, 10, 4, 9, 0) });
		drafts.all.set('n2', { bytes: writeFlowFile(audioFlow(), { a1: new Uint8Array([1]) }), savedAt: new Date(2026, 10, 5, 14, 3) });
		setup(drafts.store);
		await flush();
		expect(screen.getByLabelText('流程名字')).toBeTruthy();
		expect(screen.getByRole('button', { name: '建立' })).toBeTruthy();
		expect(screen.getByLabelText('開啟流程檔')).toBeTruthy();
		const list = screen.getByRole('list', { name: '最近的流程' });
		// 最近編的在上面
		expect([...list.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
			expect.stringContaining('練習用'),
			expect.stringContaining('全國賽')
		]);
		expect(recent('練習用').textContent).toContain('11/5 14:03');
		expect(recent('練習用').textContent).toContain('還沒存');
		await fireEvent.click(recent('練習用'));
		await flush();
		expect(screen.getByText('練習用')).toBeTruthy();
		expect(screen.getByText('未存')).toBeTruthy();
	});

	it('另一個分頁正在編的那支：標出來，點了不會打開', async () => {
		const drafts = fakeDraftStore();
		const tabs = fakeTabs();
		const other = testEditor(null, { draftStore: drafts.store, openTabChannel: tabs });
		other.editor.file.connect();
		await flush();
		other.editor.file.create(newFlowOf('全國賽'));
		await flush();
		setup(drafts.store, tabs);
		await vi.waitFor(() => expect(recent('全國賽').textContent).toContain('另一個分頁正在編'));
		await fireEvent.click(recent('全國賽'));
		await flush();
		expect(screen.getByLabelText('流程名字')).toBeTruthy();
	});

	it('另一個分頁關掉以後：標著正在編的那支點得開，不用重新整理', async () => {
		const drafts = fakeDraftStore();
		const tabs = fakeTabs();
		const other = testEditor(null, { draftStore: drafts.store, openTabChannel: tabs });
		const closeOther = other.editor.file.connect();
		await flush();
		other.editor.file.create(newFlowOf('全國賽'));
		await flush();
		setup(drafts.store, tabs);
		await vi.waitFor(() => expect(recent('全國賽').textContent).toContain('另一個分頁正在編'));
		closeOther();
		expect((recent('全國賽') as HTMLButtonElement).disabled).toBe(false);
		await fireEvent.click(recent('全國賽'));
		// 打開了（剛建好沒改過，不算未存，#406）
		await vi.waitFor(() => expect(screen.queryByLabelText('流程名字')).toBeNull());
		expect(screen.queryByText('未存')).toBeNull();
	});

	it('按「丟掉」先問；按取消草稿還在，確定才丟掉', async () => {
		const drafts = fakeDraftStore(writeFlowFile(audioFlow(), {}));
		setup(drafts.store);
		await flush();
		await fireEvent.click(screen.getByRole('button', { name: '丟掉「練習用」' }));
		expect(screen.getByRole('alertdialog').textContent).toContain('丟掉「練習用」的草稿？');
		await fireEvent.click(screen.getByRole('button', { name: '取消' }));
		expect(screen.queryByRole('alertdialog')).toBeNull();
		expect(drafts.latest()).not.toBeNull();
		expect(recent('練習用')).toBeTruthy();
		await fireEvent.click(screen.getByRole('button', { name: '丟掉「練習用」' }));
		await fireEvent.click(screen.getByRole('button', { name: '丟掉' }));
		await vi.waitFor(() => expect(screen.queryByRole('list', { name: '最近的流程' })).toBeNull());
		// 「已丟掉・復原」收起來才真的刪（U63）
		await fireEvent.click(screen.getByRole('button', { name: '收起提示' }));
		await vi.waitFor(() => expect(drafts.latest()).toBeNull());
	});

	it('改過沒存的草稿超過 5 支：首頁提醒有幾支還沒存；教練丟掉一支，剩 5 支就不提醒', async () => {
		const drafts = fakeDraftStore();
		for (const day of [1, 2, 3, 4, 5, 6]) {
			drafts.all.set(`n${day}`, { bytes: writeFlowFile(newFlowOf(`第 ${day} 支`), {}), savedAt: new Date(2026, 10, day) });
		}
		setup(drafts.store);
		await flush();
		expect(screen.getByText(/有 6 支還沒存/)).toBeTruthy();
		await fireEvent.click(screen.getByRole('button', { name: '丟掉「第 3 支」' }));
		await fireEvent.click(screen.getByRole('button', { name: '丟掉' }));
		await vi.waitFor(() => expect(screen.queryByRole('button', { name: /^第 3 支/ })).toBeNull());
		expect(screen.queryByText(/支還沒存/)).toBeNull();
	});

	it('「丟掉」的確認是對話框：焦點先在「取消」，Escape 等於取消，焦點回到「丟掉」', async () => {
		const drafts = fakeDraftStore(writeFlowFile(audioFlow(), {}));
		setup(drafts.store);
		await flush();
		const drop = screen.getByRole('button', { name: '丟掉「練習用」' });
		drop.focus();
		await fireEvent.click(drop);
		const dialog = screen.getByRole('dialog', { name: /丟掉「練習用」的草稿？/ });
		expect(dialog.getAttribute('aria-modal')).toBe('true');
		expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: '取消' }));
		await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
		await flush();
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(drafts.latest()).not.toBeNull();
		expect(document.activeElement).toBe(drop);
	});

	it('開了流程檔沒改、重新整理：首頁的最近的流程裡有它，點了打開（不算未存）', async () => {
		const drafts = fakeDraftStore();
		const first = setup(drafts.store);
		await flush();
		await openFile(writeFlowFile(audioFlow(), {}));
		expect(screen.getByText('練習用')).toBeTruthy();
		first.unmount();
		setup(drafts.store);
		await flush();
		expect(recent('練習用').textContent).not.toContain('還沒存');
		await fireEvent.click(recent('練習用'));
		await flush();
		expect(screen.getByText('練習用')).toBeTruthy();
		expect(screen.queryByText('未存')).toBeNull();
	});

	it('開了流程檔、改了沒存就關分頁，再開同一個檔：先問要救回修改還是用檔案', async () => {
		const drafts = fakeDraftStore();
		const bytes = writeFlowFile(audioFlow(), {});
		const page = editorPage(null, { draftStore: drafts.store });
		const first = render(Page, page.props);
		await flush();
		await openFile(bytes);
		page.session.change(flowOf(addSegment(page.session.flow!, 'chant')));
		// 關分頁：還沒進草稿的改動馬上存
		window.dispatchEvent(new Event('pagehide'));
		await flush();
		first.unmount();
		setup(drafts.store);
		await flush();
		await openFile(bytes);
		const dialog = await screen.findByRole('dialog', { name: /「練習用」有還沒存的修改/ });
		expect(dialog.getAttribute('aria-modal')).toBe('true');
		expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: '取消' }));
		await fireEvent.click(within(dialog).getByRole('button', { name: '救回修改' }));
		await vi.waitFor(() => expect(screen.getByText('未存')).toBeTruthy());
		expect(screen.queryByRole('dialog')).toBeNull();
	});
});

describe('有音樂的流程：音樂另外存，關分頁時只寫流程（B02）', () => {
	const song = new Uint8Array(4096).fill(7);

	/** 草稿這次寫的有沒有音樂的位元組（在 zip 裡、另外給的都算）。 */
	const hasMusic = (w: { bytes: Uint8Array; music?: DraftMusic }) =>
		Object.keys(unzipSync(w.bytes)).some((path) => path !== 'flow.json') || Object.keys(w.music ?? {}).length > 0;

	/** 草稿（放回音樂的）裡的段數、音樂。 */
	const read = (bytes: Uint8Array) => {
		const r = readFlowFile(bytes);
		if (r.kind !== 'ok') throw new Error('草稿打不開');
		return { segments: r.flow.segments.length, song: r.audio.a1 };
	};

	const addChant = (page: ReturnType<typeof editorPage>) => page.session.change(flowOf(addSegment(page.session.flow!, 'chant')));

	it('改完馬上重新整理：離開時寫的草稿是最新的、不含音樂；打開來音樂和最後一步都在，再改再重新整理也一樣', async () => {
		const drafts = fakeDraftStore();
		const page = editorPage(null, { draftStore: drafts.store });
		const first = render(Page, page.props);
		await flush();
		await openFile(writeFlowFile(audioFlow(), { a1: song }));
		vi.useFakeTimers();
		try {
			// 先改一步、停手 1 秒進草稿（音樂這時另外存）
			addChant(page);
			await vi.advanceTimersByTimeAsync(1100);
		} finally {
			vi.useRealTimers();
		}
		// 再改一步，不到 1 秒就重新整理
		addChant(page);
		window.dispatchEvent(new Event('pagehide'));
		await flush();
		const leaving = drafts.writes.at(-1)!;
		expect(hasMusic(leaving)).toBe(false);
		expect(read(leaving.bytes).segments).toBe(3);
		first.unmount();

		const again = editorPage(null, { draftStore: drafts.store });
		render(Page, again.props);
		await flush();
		await fireEvent.click(recent('練習用'));
		await flush();
		expect(again.session.flow!.segments).toHaveLength(3);
		expect(again.editor.music.missingSegmentIds).toEqual([]);
		// 救回來的又改了、馬上重新整理：音樂沒變，照樣不再寫
		addChant(again);
		window.dispatchEvent(new Event('pagehide'));
		await flush();
		expect(hasMusic(drafts.writes.at(-1)!)).toBe(false);
		expect(read(drafts.latest()!)).toEqual({ segments: 4, song });
	});

	it('舊格式的草稿（音樂整包放在一起）打得開；打開就把音樂搬出來另外存，之後改了馬上離開只寫流程', async () => {
		const drafts = fakeDraftStore(writeFlowFile(audioFlow(), { a1: song }));
		const page = editorPage(null, { draftStore: drafts.store });
		render(Page, page.props);
		await flush();
		await fireEvent.click(recent('練習用'));
		await flush();
		expect(page.session.flow!.segments).toHaveLength(1);
		expect(page.editor.music.missingSegmentIds).toEqual([]);
		const moved = drafts.writes.at(-1)!;
		expect(Object.keys(unzipSync(moved.bytes))).toEqual(['flow.json']);
		expect(moved.music).toEqual({ 'audio/a1.mp3': song });
		const opened = drafts.writes.length;
		addChant(page);
		window.dispatchEvent(new Event('pagehide'));
		await flush();
		expect(drafts.writes.slice(opened).some(hasMusic)).toBe(false);
		expect(read(drafts.latest()!)).toEqual({ segments: 2, song });
	});

	it.each([
		['開了有音樂的檔', async () => {}],
		[
			'改了一步、存檔以後',
			async (page: ReturnType<typeof editorPage>) => {
				addChant(page);
				await page.editor.file.save();
				await flush();
			}
		]
	])('%s只改一步就馬上重新整理：音樂在改的當下就另外存了，離開時不用再寫音樂', async (_, before) => {
		const drafts = fakeDraftStore();
		const page = editorPage(null, { draftStore: drafts.store });
		render(Page, page.props);
		await flush();
		await openFile(writeFlowFile(audioFlow(), { a1: song }));
		await before(page);
		const segments = page.session.flow!.segments.length;
		addChant(page);
		await flush();
		const edited = drafts.writes.length;
		window.dispatchEvent(new Event('pagehide'));
		await flush();
		expect(drafts.writes.slice(edited).some(hasMusic)).toBe(false);
		expect(read(drafts.latest()!)).toEqual({ segments: segments + 1, song });
	});

	it('換了音樂：新的音樂另外存，舊的不留', async () => {
		const drafts = fakeDraftStore();
		const page = editorPage(null, { draftStore: drafts.store });
		render(Page, page.props);
		await flush();
		await openFile(writeFlowFile(audioFlow(), { a1: song }));
		addChant(page);
		window.dispatchEvent(new Event('pagehide'));
		await flush();
		const other = new Uint8Array(4096).fill(9);
		await page.editor.music.pick('s1', new File([other], '副歌.mp3'), page.session.changeAsk());
		window.dispatchEvent(new Event('pagehide'));
		await flush();
		const r = readFlowFile(drafts.latest()!);
		expect(r.kind === 'ok' && Object.values(r.audio)).toEqual([other]);
	});
});

describe('關分頁、重新整理', () => {
	it('欄位裡打了字還沒送出：關分頁、重新整理前瀏覽器先問', async () => {
		setup(fakeDraftStore().store);
		await flush();
		await newFlow();
		expect(leaveAsks()).toBe(false);
		const name = screen.getByLabelText(/^名字/);
		name.focus();
		await fireEvent.input(name, { target: { value: '小A' } });
		expect(leaveAsks()).toBe(true);
		expect(hasUnsavedChanges()).toBe(true);
	});
});

describe('欄位裡打到一半的字（還沒離開欄位）', () => {
	/** 開著範例流程（Lib），選到 Lib；草稿讀過了。 */
	async function opened() {
		const drafts = fakeDraftStore();
		const page = editorPage(libSample(), { draftStore: drafts.store });
		render(Page, page.props);
		await flush();
		await fireEvent.click(document.querySelector('[data-lane="m1"] [data-action-id="x1"]')!);
		return { ...page, drafts };
	}

	/** 在動作名稱打字，不離開欄位。 */
	async function typeName(value: string) {
		const name = screen.getByLabelText('名稱');
		name.focus();
		await fireEvent.input(name, { target: { value } });
		return name;
	}

	/** 草稿裡 Lib 的名字。 */
	const draftName = (bytes: Uint8Array | null) => {
		const r = readFlowFile(bytes ?? new Uint8Array());
		return r.kind === 'ok' ? r.flow.actions[0].name : null;
	};

	it('在動作名稱打字不離開：不顯示「未存」（流程沒變，B25）；離開欄位送出了才顯示', async () => {
		await opened();
		const name = await typeName('高 Lib');
		expect(screen.queryByText('未存')).toBeNull();
		await fireEvent.change(name);
		expect(screen.getByText('未存')).toBeTruthy();
	});

	it('停手 1 秒存草稿時還在打字（N01）：不送出，流程、復原、草稿都沒有打到一半的字；焦點和字還在欄位裡', async () => {
		const { drafts, session } = await opened();
		vi.useFakeTimers();
		try {
			// 先改了別的（備註），停手 1 秒就要存草稿；這 1 秒裡去打名稱
			const note = screen.getByLabelText('備註');
			await fireEvent.input(note, { target: { value: '慢慢來' } });
			await fireEvent.change(note);
			const before = session.flow;
			const name = await typeName('高 Lib');
			await vi.advanceTimersByTimeAsync(1100);
			expect(session.flow).toBe(before);
			expect(draftName(drafts.latest())).toBe('Lib');
			expect(document.activeElement).toBe(name);
			expect((name as HTMLInputElement).value).toBe('高 Lib');
		} finally {
			vi.useRealTimers();
		}
	});

	it.each([
		['關掉、收掉分頁（pagehide）', () => window.dispatchEvent(new Event('pagehide'))],
		[
			'切到別的分頁、別的 app（visibilitychange 變 hidden）',
			() => {
				Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
				document.dispatchEvent(new Event('visibilitychange'));
			}
		]
	])('%s（N01）：不送出打到一半的字（跟停手 1 秒一樣），已經送出的改動照樣馬上存草稿', async (_, hide) => {
		const { drafts, session } = await opened();
		const note = screen.getByLabelText('備註');
		await fireEvent.input(note, { target: { value: '慢慢來' } });
		await fireEvent.change(note);
		await typeName('高 Lib');
		try {
			hide();
			await flush();
		} finally {
			Reflect.deleteProperty(document, 'visibilityState');
		}
		expect(session.flow!.actions[0].name).toBe('Lib');
		expect(draftName(drafts.latest())).toBe('Lib');
		const r = readFlowFile(drafts.latest()!);
		expect(r.kind === 'ok' && r.flow.actions[0].note).toBe('慢慢來');
	});

	it('按存檔（⌘S）：打到一半的字先送出，存的檔有它', async () => {
		const { session } = await opened();
		await typeName('高 Lib');
		await fireEvent.keyDown(window, { key: 's', metaKey: true });
		await flush();
		expect(session.flow!.actions[0].name).toBe('高 Lib');
	});

	it('切回這個分頁（visibilitychange 變 visible）：不送出', async () => {
		const { session } = await opened();
		await typeName('高 Lib');
		document.dispatchEvent(new Event('visibilitychange'));
		await flush();
		expect(session.flow!.actions[0].name).toBe('Lib');
	});
});

describe('「未存」只看流程內容（#406）', () => {
	it('在加隊員的名字框打字、還沒按加隊員：不顯示「未存」（B25）', async () => {
		render(Page, editorPage(libSample(), { draftStore: fakeDraftStore().store }).props);
		await flush();
		await fireEvent.click(screen.getByRole('tab', { name: /^隊員/ }));
		const name = screen.getByLabelText(/^名字/);
		name.focus();
		await fireEvent.input(name, { target: { value: 'x' } });
		expect(screen.queryByText('未存')).toBeNull();
	});

	it('按「刪除這一段」還沒確認：不顯示「未存」（B26）；確認刪了才顯示', async () => {
		render(Page, editorPage(libSample(), { draftStore: fakeDraftStore().store }).props);
		await flush();
		await fireEvent.click(screen.getByRole('button', { name: /^音樂 1/ }));
		await fireEvent.click(screen.getByRole('button', { name: '刪除這一段' }));
		const confirm = screen.getByRole('alertdialog');
		expect(screen.queryByText('未存')).toBeNull();
		await fireEvent.click(within(confirm).getByRole('button', { name: /刪除/ }));
		expect(screen.getByText('未存')).toBeTruthy();
	});

	it('改了又改回原樣（不是按復原）：不顯示「未存」', async () => {
		const page = editorPage(libSample(), { draftStore: fakeDraftStore().store });
		render(Page, page.props);
		await flush();
		const original = page.session.flow!;
		page.session.change(flowOf(renameFlow(original, '縣賽')));
		await flush();
		expect(screen.getByText('未存')).toBeTruthy();
		page.session.change(flowOf(renameFlow(page.session.flow!, original.name)));
		await flush();
		expect(screen.queryByText('未存')).toBeNull();
	});

	it.each([
		['馬上', async () => {}],
		['停手 1 秒存了草稿以後', () => new Promise((done) => setTimeout(done, 1100))]
	])('新建後沒改，%s重新整理：首頁不寫「還沒存」，打開沒有「未存」，按新建不問就回新建流程（B11）', async (_, wait) => {
		const drafts = fakeDraftStore();
		const first = setup(drafts.store);
		await flush();
		await newFlow();
		await wait();
		window.dispatchEvent(new Event('pagehide'));
		await flush();
		first.unmount();
		setup(drafts.store);
		await flush();
		expect(recent('全國賽').textContent).not.toContain('還沒存');
		expect(screen.queryByText(/支還沒存/)).toBeNull();
		await fireEvent.click(recent('全國賽'));
		await flush();
		expect(screen.getByText('全國賽')).toBeTruthy();
		expect(screen.queryByText('未存')).toBeNull();
		expect(document.body.textContent).not.toContain('已開啟');
		await fromMenu('新建');
		expect(screen.queryByRole('alertdialog')).toBeNull();
		expect(screen.getByLabelText('流程名字')).toBeTruthy();
	});

	it('新建後改了一步再重新整理：照樣寫「還沒存」、打開有「未存」', async () => {
		const drafts = fakeDraftStore();
		const page = editorPage(null, { draftStore: drafts.store });
		const first = render(Page, page.props);
		await flush();
		await newFlow();
		page.session.change(flowOf(addSegment(page.session.flow!, 'chant')));
		window.dispatchEvent(new Event('pagehide'));
		await flush();
		first.unmount();
		setup(drafts.store);
		await flush();
		expect(recent('全國賽').textContent).toContain('還沒存');
		await fireEvent.click(recent('全國賽'));
		await flush();
		expect(screen.getByText('未存')).toBeTruthy();
	});
});

describe('只打開一支流程看看、沒改：「最後改」的時間和順序都不變（B27）', () => {
	const song = new Uint8Array(4096).fill(7);
	const OLD = new Date(2026, 10, 5, 14, 3);
	const OTHER = new Date(2026, 10, 6, 9, 0);
	type Drafts = ReturnType<typeof fakeDraftStore>;

	/** 首頁最近的流程，由上到下每一列的字。 */
	const order = () => [...screen.getByRole('list', { name: '最近的流程' }).querySelectorAll('li')].map((li) => li.textContent);

	/** 另一支比較新的草稿（看順序用）。 */
	const other = (drafts: Drafts) => drafts.all.set('n9', { bytes: writeFlowFile(newFlowOf('全國賽'), {}), savedAt: OTHER });

	/** 把「練習用」的草稿（只有一份）時間改回 OLD：之前那次存的時間不算。 */
	const backdate = (drafts: Drafts) => {
		for (const [id, d] of drafts.all) if (id !== 'n9') d.savedAt = OLD;
	};

	/** 開了流程檔（change 就改一步）就關分頁，留下草稿。 */
	async function leftFile(drafts: Drafts, bytes: Uint8Array, change: boolean) {
		const page = editorPage(null, { draftStore: drafts.store });
		const first = render(Page, page.props);
		await flush();
		await openFile(bytes);
		if (change) page.session.change(flowOf(addSegment(page.session.flow!, 'chant')));
		window.dispatchEvent(new Event('pagehide'));
		await flush();
		first.unmount();
	}

	const fromRecent = async () => {
		await fireEvent.click(recent('練習用'));
		await flush();
	};

	it.each<[string, (drafts: Drafts) => Promise<void>, () => Promise<void>]>([
		[
			'改過沒存的草稿（沒有音樂）',
			async (drafts) => void drafts.all.set('current', { bytes: writeFlowFile(audioFlow(), {}), savedAt: OLD }),
			fromRecent
		],
		[
			'改過沒存的草稿（音樂另外存）',
			async (drafts) =>
				void drafts.all.set('current', { bytes: writeFlowFile(audioFlow(), {}), music: { 'audio/a1.mp3': song }, savedAt: OLD }),
			fromRecent
		],
		['開過的流程檔（沒改過）', (drafts) => leftFile(drafts, writeFlowFile(audioFlow(), { a1: song }), false), fromRecent],
		[
			'開過的流程檔（沒改過），再用「開啟流程檔」選同一個檔',
			(drafts) => leftFile(drafts, writeFlowFile(audioFlow(), { a1: song }), false),
			async () => {
				await openFile(writeFlowFile(audioFlow(), { a1: song }));
				await flush();
			}
		],
		[
			'新建後沒改過',
			async (drafts) => {
				const first = setup(drafts.store);
				await flush();
				await fireEvent.input(screen.getByLabelText('流程名字'), { target: { value: '練習用' } });
				await fireEvent.click(screen.getByRole('button', { name: '建立' }));
				await flush();
				first.unmount();
			},
			fromRecent
		],
		[
			'開檔時按「救回修改」',
			(drafts) => leftFile(drafts, writeFlowFile(audioFlow(), { a1: song }), true),
			async () => {
				await openFile(writeFlowFile(audioFlow(), { a1: song }));
				await fireEvent.click(await screen.findByRole('button', { name: '救回修改' }));
				await flush();
			}
		]
	])('%s：打開等 1 秒再重新整理，時間還是原本的、順序不變', async (_, before, open) => {
		const drafts = fakeDraftStore();
		await before(drafts);
		backdate(drafts);
		other(drafts);
		const page = editorPage(null, { draftStore: drafts.store });
		const shown = render(Page, page.props);
		await flush();
		expect(order()).toEqual([expect.stringContaining('全國賽'), expect.stringContaining('練習用')]);
		await open();
		expect(page.session.flow?.name).toBe('練習用');
		await new Promise((done) => setTimeout(done, 1100));
		window.dispatchEvent(new Event('pagehide'));
		await flush();
		shown.unmount();
		setup(drafts.store);
		await flush();
		expect(order()).toEqual([expect.stringContaining('全國賽'), expect.stringContaining('練習用')]);
		expect(recent('練習用').textContent).toContain('11/5 14:03');
	});
});
