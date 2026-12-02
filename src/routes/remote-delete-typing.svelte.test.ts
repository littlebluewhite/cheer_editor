// 頁面：一起改時，自己正在改的段被別人刪掉（#436 B45）。段設定的欄位打了字還沒送出（沒按 Enter），別人刪了那一段：
// 段設定關掉、說是誰刪的，打到一半的字不送（那一段已經沒了），畫面不出錯（原本拆掉欄位時 Chrome 發 change，
// 在畫面更新中送出指令、改狀態，Svelte 丟 state_unsafe_mutation）。
// 拆掉有焦點的欄位時照 Chrome 發 change，才測得到。伺服器換成測試共用的假伺服器（fakeServer），別人用 joinAs 送步。
import '#lib/test-chrome-removal.js';
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import { editorPage, fakeServer, flush } from '#lib/test-fakes.js';
import { libSample } from '#lib/test-flows.js';
import Page from './+page.svelte';

// jsdom 沒有 scrollIntoView（錯誤訊息出現時捲過去，reveal.ts）。
Element.prototype.scrollIntoView = () => {};

const pw = '我們這一隊今年一定會贏 go go';
const lin = { email: 'lin@example.com', name: '林教練', isAdmin: false, password: pw };
const wang = { email: 'wang@example.com', name: '王教練', isAdmin: false, password: pw };

describe('自己正在改的段被別人刪掉', () => {
	it('欄位打了字還沒送出：段設定關掉、說是誰刪的，不送打到一半的字，不出錯', async () => {
		const fake = fakeServer({
			users: [lin, wang],
			signedIn: lin.email,
			flows: [{ id: 'c1', owner: lin.email, flow: libSample(), updatedAt: new Date(2026, 10, 7).toISOString(), people: { [wang.email]: 'editor' } }]
		});
		const page = editorPage(null, { server: fake.server });
		render(Page, page.props);
		await flush();
		await fireEvent.click(screen.getByRole('button', { name: /^測試/ }));
		await flush();
		await fireEvent.click(screen.getByRole('button', { name: /^音樂 1/ }));
		const eights = within(screen.getByRole('dialog', { name: '音樂 1 設定' })).getByLabelText('八拍數') as HTMLInputElement;
		eights.focus();
		await fireEvent.input(eights, { target: { value: '15' } });

		const w = fake.joinAs('c1', wang.email);
		await flush();
		w.step({ name: 'deleteSegment', args: ['s1', { confirmed: true }] });
		await flush();
		await flush();

		expect(screen.queryByRole('dialog', { name: '音樂 1 設定' })).toBeNull();
		expect(screen.getByRole('status').textContent).toBe('王教練刪掉了你在改的段');
		expect(page.session.flow!.segments).toEqual([]);
		expect(fake.state.flows[0].flow.segments).toEqual([]);
	});
});
