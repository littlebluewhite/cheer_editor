// 頁面：登入後的首頁兩欄（雲端的「我的流程」、這台電腦的「最近的流程」）、新建表單「存在：雲端／這台」、
// 新建和打開雲端流程（#247；打開就能改，#248）。伺服器換成測試共用的假伺服器（fakeServer）。
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFlow, writeFlowFile } from '#lib/core';
import { editorPage, fakeDraftStore, fakeServer, flush, type FakeCloudFlow } from '#lib/test-fakes.js';
import { flowOf } from '#lib/test-flows.js';
import Page from './+page.svelte';

// jsdom 沒有 scrollIntoView（錯誤訊息出現時捲過去，reveal.ts）。
Element.prototype.scrollIntoView = () => {};

const lin = { email: 'lin@example.com', name: '林教練', isAdmin: true, password: '我們這一隊今年一定會贏 go go' };
const wang = { email: 'wang@example.com', name: '王教練', isAdmin: false, password: '' };
const newFlowOf = (name: string) => flowOf(createFlow({ name, field: { strips: 9, layout: 'vertical' } }));
const at = (month: number, day: number, h: number, m: number) => new Date(2026, month - 1, day, h, m).toISOString();

function signedIn(flows: FakeCloudFlow[] = [], drafts = fakeDraftStore(), online = true) {
	const fake = fakeServer({ users: [lin, wang], signedIn: lin.email, flows });
	const page = editorPage(null, { server: fake.server, draftStore: drafts.store });
	if (!online) {
		// 瀏覽器說斷網，可是問得到伺服器（還是登入著）
		fake.network('offline');
		fake.state.unreachable = false;
	}
	render(Page, page.props);
	return { ...fake, page, drafts };
}

async function create(name: string) {
	await fireEvent.input(screen.getByLabelText('流程名字'), { target: { value: name } });
	await fireEvent.click(screen.getByRole('button', { name: '建立' }));
	await flush();
	await flush();
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe('登入後的首頁', () => {
	it('上方列可以換語言', async () => {
		signedIn();
		await flush();
		expect(screen.getByRole('banner').querySelector('select[aria-label="語言"]')).toBeTruthy();
	});

	it('兩欄：左邊雲端「我的流程」（每列名字、最後改的時間，最近改的在上）和這台電腦「最近的流程」；右邊新建、開啟流程檔', async () => {
		const drafts = fakeDraftStore();
		drafts.all.set('n1', { bytes: writeFlowFile(newFlowOf('隊內練習'), {}), savedAt: new Date(2026, 10, 4, 9, 0) });
		signedIn(
			[
				{ id: 'c1', owner: lin.email, flow: newFlowOf('全國賽'), updatedAt: at(11, 5, 9, 3) },
				{ id: 'c2', owner: lin.email, flow: newFlowOf('校慶表演'), updatedAt: at(11, 6, 15, 20) },
				{ id: 'c3', owner: wang.email, flow: newFlowOf('王教練的流程'), updatedAt: at(11, 6, 16, 0) }
			],
			drafts
		);
		await flush();

		const cloud = screen.getByRole('region', { name: '雲端' });
		const mine = within(cloud).getByRole('list', { name: '我的流程' });
		expect([...mine.querySelectorAll('li')].map((li) => li.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
			'校慶表演 11/6 15:20 改過 ⋯',
			'全國賽 11/5 09:03 改過 ⋯'
		]);
		const here = screen.getByRole('region', { name: '這台裝置' });
		expect(within(here).getByRole('list', { name: '最近的流程' }).textContent).toContain('隊內練習');
		expect(screen.getByRole('button', { name: '建立' })).toBeTruthy();
		expect(screen.getByLabelText('開啟流程檔')).toBeTruthy();
		expect(screen.getByRole('button', { name: '林教練 ▾' })).toBeTruthy();
	});

	it('「我的流程」空的時候：說怎麼放流程上去', async () => {
		signedIn();
		await flush();
		const mine = screen.getByRole('list', { name: '我的流程' });
		expect(mine.textContent).toContain('還沒有。新建時選「存在：雲端」，或打開一支本機流程按「傳上雲端」。');
	});

	it('沒登入：跟現在一樣（沒有雲端、沒有「存在」那格）', async () => {
		render(Page, editorPage().props);
		await flush();
		expect(screen.getByRole('heading', { name: /競技啦啦隊/ })).toBeTruthy();
		expect(screen.queryByRole('region', { name: '雲端' })).toBeNull();
		expect(screen.queryByRole('group', { name: '存在' })).toBeNull();
		expect(screen.getByRole('link', { name: '登入' })).toBeTruthy();
	});
});

describe('新建表單：存在雲端／這台', () => {
	it('預設存在雲端', async () => {
		signedIn();
		await flush();
		const where = screen.getByRole('group', { name: '存在' });
		expect((within(where).getByRole('radio', { name: /^雲端/ }) as HTMLInputElement).checked).toBe(true);
		expect(within(where).getByText('換台裝置也打得開，可以分享')).toBeTruthy();
		expect(within(where).getByText('只在這台裝置，靠草稿和流程檔留著')).toBeTruthy();
	});

	it('沒網路：雲端選不了、說原因、自動選這台；網路回來又能選', async () => {
		const s = signedIn([], fakeDraftStore(), false);
		await flush();
		const where = screen.getByRole('group', { name: '存在' });
		const cloud = within(where).getByRole('radio', { name: /^雲端/ }) as HTMLInputElement;
		expect(cloud.disabled).toBe(true);
		expect(cloud.checked).toBe(false);
		expect((within(where).getByRole('radio', { name: /^這台/ }) as HTMLInputElement).checked).toBe(true);
		expect(within(where).getByText('沒有網路，現在不能存在雲端')).toBeTruthy();

		s.network('online');
		await flush();
		expect(cloud.disabled).toBe(false);
	});

	it('網路斷一下又回來（B17）：自動選的這台回到雲端；自己選的這台留著', async () => {
		const s = signedIn();
		await flush();
		const where = screen.getByRole('group', { name: '存在' });
		const cloud = within(where).getByRole('radio', { name: /^雲端/ }) as HTMLInputElement;
		const here = within(where).getByRole('radio', { name: /^這台/ }) as HTMLInputElement;
		s.network('offline');
		await flush();
		expect(here.checked).toBe(true);
		s.network('online');
		await flush();
		expect(cloud.checked).toBe(true);

		await fireEvent.click(here);
		s.network('offline');
		await flush();
		s.network('online');
		await flush();
		expect(here.checked).toBe(true);
	});

	it('新建雲端流程：伺服器存起來，打開的是它（能改），沒有存草稿；回首頁列在我的流程，不在最近的流程', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const s = signedIn();
		await vi.advanceTimersByTimeAsync(0);
		await fireEvent.input(screen.getByLabelText('流程名字'), { target: { value: '全國賽' } });
		await fireEvent.click(screen.getByRole('button', { name: '建立' }));
		await vi.advanceTimersByTimeAsync(0);

		expect(s.state.flows.map((f) => [f.owner, f.flow.name])).toEqual([[lin.email, '全國賽']]);
		expect(s.page.editor.file.cloudId).toBe(s.state.flows[0].id);
		expect(s.page.session.flow?.name).toBe('全國賽');
		expect(s.page.session.viewing).toBe(false);

		// 停手好幾秒也不存草稿
		await vi.advanceTimersByTimeAsync(5000);
		expect(s.drafts.all.size).toBe(0);

		await fireEvent.click(screen.getByRole('button', { name: '首頁' }));
		await vi.advanceTimersByTimeAsync(0);
		expect(screen.getByRole('list', { name: '我的流程' }).textContent).toContain('全國賽');
		expect(screen.queryByRole('list', { name: '最近的流程' })?.textContent ?? '').not.toContain('全國賽');
		expect(s.drafts.all.size).toBe(0);
	});

	it('選「這台」：跟以前一樣建本機流程（存草稿、不送伺服器）', async () => {
		const s = signedIn();
		await flush();
		await fireEvent.click(screen.getByRole('radio', { name: /^這台/ }));
		await create('隊內練習');
		expect(s.state.flows).toEqual([]);
		expect(s.page.editor.file.cloudId).toBeNull();
		expect(s.page.session.flow?.name).toBe('隊內練習');
		expect(s.drafts.all.size).toBe(1);
	});
});

describe('打開雲端流程', () => {
	it('點「我的流程」的一列：從伺服器拿編排打開，能改', async () => {
		const flow = newFlowOf('校慶表演');
		const s = signedIn([{ id: 'c2', owner: lin.email, flow, updatedAt: at(11, 6, 15, 20) }]);
		await flush();
		await fireEvent.click(screen.getByRole('button', { name: /^校慶表演/ }));
		await flush();
		expect(s.page.session.flow).toEqual(flow);
		expect(s.page.editor.file.cloudId).toBe('c2');
		expect(s.page.session.viewing).toBe(false);
		expect((screen.getByRole('button', { name: '編輯' }) as HTMLButtonElement).disabled).toBe(false);
		await flush();
		expect(s.drafts.all.size).toBe(0);
	});
});

describe('清單每一列的「⋯」：改名、刪掉（#436 U147）', () => {
	const flows = (): FakeCloudFlow[] => [
		{ id: 'c1', owner: lin.email, flow: newFlowOf('全國賽'), updatedAt: at(11, 5, 9, 3) },
		{ id: 'c2', owner: wang.email, flow: newFlowOf('王教練的流程'), updatedAt: at(11, 6, 16, 0), people: { [lin.email]: 'editor' } },
		{ id: 'c3', owner: wang.email, flow: newFlowOf('只能看的'), updatedAt: at(11, 6, 17, 0), people: { [lin.email]: 'viewer' } }
	];
	const more = (name: string) => screen.queryByRole('button', { name: `「${name}」：更多` });
	async function openMore(name: string) {
		await fireEvent.click(more(name)!);
		return within(screen.getByRole('menu'));
	}

	it('我的流程：改名、刪掉；分享給我改的：只有改名；只能看、只能記的：沒有「⋯」', async () => {
		signedIn(flows());
		await flush();
		expect((await openMore('全國賽')).getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['改名', '刪掉']);
		await fireEvent.click(more('全國賽')!);
		expect(screen.queryByRole('menu')).toBeNull();
		expect((await openMore('王教練的流程')).getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['改名']);
		expect(more('只能看的')).toBeNull();
	});

	it('改名：打開那支、流程設定開著，焦點在流程名字；改了存到雲端', async () => {
		const s = signedIn(flows());
		await flush();
		await fireEvent.click((await openMore('全國賽')).getByRole('menuitem', { name: '改名' }));
		await flush();
		await flush();
		expect(s.page.editor.file.cloudId).toBe('c1');
		const dialog = screen.getByRole('dialog', { name: /流程設定/ });
		const name = within(dialog).getByLabelText('流程名字') as HTMLInputElement;
		expect(document.activeElement).toBe(name);
		await fireEvent.change(name, { target: { value: '全國賽 2027' } });
		await flush();
		expect(s.state.flows[0].flow.name).toBe('全國賽 2027');
	});

	it('刪掉：先問；確定後伺服器刪掉、清單拿掉那列、說刪掉了；這台的離線副本一起丟，不說「被擁有者刪掉了」', async () => {
		const s = signedIn(flows());
		await flush();
		await fireEvent.click(screen.getByRole('button', { name: /^全國賽/ }));
		await flush();
		await fireEvent.click(screen.getByRole('button', { name: '首頁' }));
		await flush();
		expect(screen.getByRole('button', { name: /^全國賽/ }).textContent).toContain('離線可開');

		await fireEvent.click((await openMore('全國賽')).getByRole('menuitem', { name: '刪掉' }));
		const ask = screen.getByRole('dialog', { name: /^刪掉「全國賽」？/ });
		expect(ask.textContent).toContain('所有人都打不開，成功率紀錄一起刪，不能復原。');
		await fireEvent.click(within(ask).getByRole('button', { name: '取消' }));
		expect(s.state.flows).toHaveLength(3);

		await fireEvent.click((await openMore('全國賽')).getByRole('menuitem', { name: '刪掉' }));
		await fireEvent.click(within(screen.getByRole('dialog', { name: /^刪掉「全國賽」？/ })).getByRole('button', { name: '刪掉' }));
		await flush();
		await flush();
		expect(s.state.flows.map((f) => f.id)).toEqual(['c2', 'c3']);
		expect(screen.queryByRole('button', { name: /^全國賽/ })).toBeNull();
		expect(screen.getByText('刪掉了「全國賽」。')).toBeTruthy();
		expect(document.body.textContent).not.toContain('被擁有者刪掉了');
		expect((await s.page.editor.adapters.offline.copies()).map((c) => c.flowId)).toEqual([]);
	});

	it('刪掉時連不上伺服器：說連不上，那一列還在', async () => {
		const s = signedIn(flows());
		await flush();
		s.state.unreachable = true;
		await fireEvent.click((await openMore('全國賽')).getByRole('menuitem', { name: '刪掉' }));
		await fireEvent.click(within(screen.getByRole('dialog', { name: /^刪掉「全國賽」？/ })).getByRole('button', { name: '刪掉' }));
		await flush();
		expect(s.state.flows).toHaveLength(3);
		expect(screen.getByRole('button', { name: /^全國賽/ })).toBeTruthy();
		expect(screen.getByRole('alert').textContent).toContain('連不上伺服器');
	});
});
