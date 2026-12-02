// 頁面：改到同一個東西時，後到的退回（#254）。別人剛改了同一個地方：提示寫是誰、我的哪一步沒改成；
// 畫面換成伺服器的樣子，後面還沒送到的步也不見。合起來被規則擋下：再加上原因。
// 伺服器換成測試共用的假伺服器（fakeServer）：別人用 joinAs 在別的地方打開、送步。
// 這裡只留接線（退回的提示、名字旁「✓ 已存」、流程設定改名字送出去）。其他情況（被規則擋下、同時加隊員、復原再重做的順序、
// 斷線連回來）在 Node：src/lib/cloud-same-thing.test.ts（#320，測試名字一樣）。
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import { editorPage, fromMenu, fakeServer, flush } from '#lib/test-fakes.js';
import { libSample } from '#lib/test-flows.js';
import Page from './+page.svelte';

const pw = '我們這一隊今年一定會贏 go go';
const lin = { email: 'lin@example.com', name: '林教練', isAdmin: false, password: pw };
const wang = { email: 'wang@example.com', name: '王教練', isAdmin: false, password: pw };

/** 林教練登入，打開他的「測試」（libSample）；王教練是編輯者，也開著。 */
async function bothOpen() {
	const fake = fakeServer({
		users: [lin, wang],
		signedIn: lin.email,
		flows: [
			{
				id: 'c1',
				owner: lin.email,
				flow: libSample(),
				updatedAt: new Date(2026, 10, 7).toISOString(),
				people: { [wang.email]: 'editor' }
			}
		]
	});
	const page = editorPage(null, { server: fake.server });
	render(Page, page.props);
	await flush();
	await fireEvent.click(screen.getByRole('button', { name: /^測試/ }));
	await flush();
	const w = fake.joinAs('c1', wang.email);
	await flush();
	return { ...fake, page, w };
}

/** 流程設定改流程名字。 */
async function rename(name: string) {
	await fromMenu('流程設定');
	await fireEvent.change(screen.getByLabelText('流程名字'), { target: { value: name } });
	await fireEvent.click(screen.getByRole('button', { name: '關閉' }));
}

const title = () => document.querySelector('.topbar .title')!.textContent!;

describe('改到同一個東西', () => {
	it('王教練剛改了同一個地方：提示是誰、哪一步沒改成；換成伺服器的樣子，後面還沒送到的步不見', async () => {
		const s = await bothOpen();
		s.state.holdRoom = true;
		// 王教練先到；林教練沒看到，也改名字，接著又加一段（還沒送到）
		s.w.step({ name: 'renameFlow', args: ['區賽'] });
		await rename('全國賽');
		s.page.session.ask.send({ name: 'addSegment', args: ['chant'] });
		expect(s.page.session.flow!.segments).toHaveLength(2);

		s.releaseRoom();
		await flush();

		expect(screen.getByRole('status').textContent).toBe('王教練剛改了同一個地方，你的「改流程名字」沒改成');
		expect(s.page.session.flow).toEqual(s.state.flows[0].flow);
		expect(s.page.session.flow!.name).toBe('區賽');
		expect(s.page.session.flow!.segments).toHaveLength(1);
		expect(s.state.flows[0].step).toBe(1);
		expect(title()).toContain('✓ 已存');

		// 換成伺服器的樣子之後再改：收
		await rename('全國賽');
		await flush();
		expect(s.state.flows[0].flow.name).toBe('全國賽');
	});

	it('被退回、開著的段設定那一段不見了：段設定關掉，提示只有退回原因', async () => {
		const s = await bothOpen();
		s.state.holdRoom = true;
		// 王教練先改名字；林教練沒看到，也改名字，接著加一段、打開它的段設定（都還沒送到）
		s.w.step({ name: 'renameFlow', args: ['區賽'] });
		await rename('全國賽');
		s.page.session.ask.send({ name: 'addSegment', args: ['chant'] });
		await flush();
		await fireEvent.click(screen.getByRole('button', { name: /^口號 1/ }));
		expect(screen.getByRole('dialog', { name: '口號 1 設定' })).toBeTruthy();

		s.releaseRoom();
		await flush();

		expect(screen.getByRole('status').textContent).toBe('王教練剛改了同一個地方，你的「改流程名字」沒改成');
		expect(s.page.session.flow!.segments).toHaveLength(1);
		expect(screen.queryByRole('dialog', { name: '口號 1 設定' })).toBeNull();
	});
});

describe('自己在另一個分頁（另一台裝置）剛改了同一個地方（#436 U145）', () => {
	it('提示寫「你（另一個分頁）」，不寫成別人', async () => {
		const s = await bothOpen();
		const other = s.joinAs('c1', lin.email);
		await flush();
		s.state.holdRoom = true;
		other.step({ name: 'renameFlow', args: ['區賽'] });
		await rename('全國賽');
		s.releaseRoom();
		await flush();
		expect(screen.getByRole('status').textContent).toBe('你（另一個分頁）剛改了同一個地方，你的「改流程名字」沒改成');
	});
});
