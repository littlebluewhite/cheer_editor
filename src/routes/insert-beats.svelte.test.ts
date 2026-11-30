// 插入八拍（#168）：時間軸「段」那一格的「插入八拍」，在播放頭空出時間，後面的色條往後；⌘Z 回來。
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import { addAction, addSegment, insertFormation, setPositions } from '#lib/core';
import { editorPage } from '#lib/test-fakes.js';
import { flowOf, libSample } from '#lib/test-flows.js';
import Page from './+page.svelte';

// jsdom 沒有 scrollIntoView。
Element.prototype.scrollIntoView = () => {};

/** 範例流程（Lib 1-1 起 1 個八拍，4 個八拍、150 BPM），加小A 的騰翻在 3-1 開始。時間軸 ×1：1 秒 16 px。 */
function setup() {
	const flow = flowOf(
		addAction(libSample(), {
			segmentId: 's1',
			category: 'tumbling',
			name: '',
			start: 32,
			length: 8,
			note: '',
			members: [{ memberId: 'm2', role: null }]
		})
	);
	const { session, editor, props } = editorPage(flow);
	render(Page, props);
	return { session, editor };
}

/** 色條的左邊（px）。半拍 0.2 秒 = 3.2 px。 */
const left = (id: string) => document.querySelector<HTMLElement>(`[data-lane="m2"] [data-action-id="${id}"]`)!.style.left;

describe('插入八拍', () => {
	it('播放頭在 2-1 插入 1 個八拍：後面的色條往後 1 個八拍、前面的不動；⌘Z 回來', async () => {
		const { editor } = setup();
		editor.playback.seek(16 * 0.2);
		expect(left('x2')).toBe(`${32 * 3.2}px`);
		await fireEvent.click(screen.getByRole('button', { name: '插入八拍' }));
		expect(screen.getByText('在音樂 1 2-1 插入')).toBeTruthy();
		await fireEvent.click(screen.getByRole('button', { name: '插入' }));
		expect(left('x2')).toBe(`${48 * 3.2}px`);
		expect(left('x1')).toBe('0px');
		expect(screen.getByRole('status').textContent).toContain('插入了 1 個八拍');
		await fireEvent.keyDown(document.activeElement ?? window, { key: 'z', metaKey: true });
		expect(left('x2')).toBe(`${32 * 3.2}px`);
	});

	it('插入後的提示旁邊有「復原」，按了就退回去（U94）', async () => {
		const { editor } = setup();
		editor.playback.seek(16 * 0.2);
		await fireEvent.click(screen.getByRole('button', { name: '插入八拍' }));
		await fireEvent.click(screen.getByRole('button', { name: '插入' }));
		expect(screen.getByRole('status').textContent).toContain('插入了 1 個八拍');
		await fireEvent.click(screen.getByRole('button', { name: '復原：插入八拍' }));
		expect(left('x2')).toBe(`${32 * 3.2}px`);
	});

	it('插在動作中間：提示寫出跨過的動作留在原地（U88）', async () => {
		const { editor } = setup();
		editor.playback.seek(6 * 0.2);
		await fireEvent.click(screen.getByRole('button', { name: '插入八拍' }));
		await fireEvent.click(screen.getByRole('button', { name: '插入' }));
		expect(left('x2')).toBe(`${48 * 3.2}px`);
		expect(screen.getByRole('status').textContent).toContain('「技巧·Lib」（1-1 起）跨過插入點，留在原地');
	});

	it('插在動作中間、後面沒有東西：不說「後面沒有東西」，說跨過的動作留在原地（U88）', async () => {
		const { editor, props } = editorPage(libSample());
		render(Page, props);
		editor.playback.seek(6 * 0.2);
		await fireEvent.click(screen.getByRole('button', { name: '插入八拍' }));
		await fireEvent.click(screen.getByRole('button', { name: '插入' }));
		expect(screen.getByRole('status').textContent).toBe('「技巧·Lib」（1-1 起）跨過音樂 1 1-4，留在原地；後面沒有別的站位或動作要往後延');
	});

	it('插在走位中間：提示寫出誰的走位變長（U50）', async () => {
		// 3-1 一張站位，小A 換位置：預設從 2-1 走到 3-1；在 2-5 插入 1 個八拍，走位變成 2-1 走到 4-1
		const withB = flowOf(insertFormation(libSample(), 32 * 0.2));
		const { editor, props } = editorPage(flowOf(setPositions(withB, withB.formations[1].id, { m2: [1, 1] })));
		render(Page, props);
		editor.playback.seek(24 * 0.2);
		await fireEvent.click(screen.getByRole('button', { name: '插入八拍' }));
		await fireEvent.click(screen.getByRole('button', { name: '插入' }));
		expect(screen.getByRole('status').textContent).toContain('走位變長：小A');
	});

	it('插一段到走位中間：提示寫出誰的走位變長（U50）', async () => {
		// 音樂 1 後面是口號 1，口號 1 的 5 秒有一張站位、小A 換位置：從開頭整段走（口號段裡）；在音樂 1 後面插一個音樂段，走位變長
		const two = flowOf(addSegment(libSample(), 'chant'));
		const withB = flowOf(insertFormation(two, 64 * 0.2 + 5));
		const { props } = editorPage(flowOf(setPositions(withB, withB.formations[1].id, { m2: [1, 1] })));
		render(Page, props);
		await fireEvent.click(screen.getAllByRole('button', { name: '在這段後面加一段' })[0]);
		await fireEvent.click(screen.getByRole('menuitem', { name: '＋音樂段' }));
		expect(screen.getByRole('status').textContent).toContain('走位變長：小A');
	});

	it('⌘Z 復原的提示寫「插入八拍」', async () => {
		const { editor } = setup();
		editor.playback.seek(16 * 0.2);
		await fireEvent.click(screen.getByRole('button', { name: '插入八拍' }));
		await fireEvent.click(screen.getByRole('button', { name: '插入' }));
		await fireEvent.keyDown(document.activeElement ?? window, { key: 'z', metaKey: true });
		expect(screen.getByRole('status').textContent).toContain('已復原：插入八拍');
	});

	it('段尾後面沒有東西：沒插到，不說插入了，也不多一步復原', async () => {
		const { session, editor } = setup();
		const before = session.flow;
		// 4-8&：最後一個半拍，後面沒有站位、動作
		editor.playback.seek(63 * 0.2);
		await fireEvent.click(screen.getByRole('button', { name: '插入八拍' }));
		await fireEvent.input(screen.getByLabelText('插入幾個'), { target: { value: '1' } });
		await fireEvent.change(screen.getByLabelText('單位'), { target: { value: 'beat' } });
		await fireEvent.click(screen.getByRole('button', { name: '插入' }));
		expect(screen.getByRole('status').textContent).toBe('音樂 1 4-8& 後面沒有站位或動作，沒有東西要往後延');
		expect(session.flow).toBe(before);
		expect(session.canUndo).toBe(false);
	});

	it('可以改成插幾拍', async () => {
		const { editor } = setup();
		editor.playback.seek(16 * 0.2);
		await fireEvent.click(screen.getByRole('button', { name: '插入八拍' }));
		await fireEvent.input(screen.getByLabelText('插入幾個'), { target: { value: '2' } });
		await fireEvent.change(screen.getByLabelText('單位'), { target: { value: 'beat' } });
		await fireEvent.click(screen.getByRole('button', { name: '插入' }));
		expect(left('x2')).toBe(`${36 * 3.2}px`);
	});

	it('後面的動作放不下：擋下，說是哪個；流程不變', async () => {
		const { session, editor } = setup();
		const before = session.flow;
		editor.playback.seek(16 * 0.2);
		await fireEvent.click(screen.getByRole('button', { name: '插入八拍' }));
		await fireEvent.input(screen.getByLabelText('插入幾個'), { target: { value: '2' } });
		await fireEvent.click(screen.getByRole('button', { name: '插入' }));
		// 選的單位是八拍：照八拍講（T09）
		expect(screen.getByRole('alert').textContent).toBe('「騰翻」會超過這段的結尾，最多插 1 個八拍又 4 拍');
		expect(session.flow).toBe(before);
	});

	it('個八拍打小數：先乘 8 換成拍再取半拍，0.25 插 2 拍、0.75 插 6 拍、0.1 插 1 拍；提示照拍講（B07）', async () => {
		const { editor } = setup();
		for (const [count, beats] of [
			['0.25', 2],
			['0.75', 6],
			['0.1', 1]
		] as const) {
			editor.playback.seek(16 * 0.2);
			await fireEvent.click(screen.getByRole('button', { name: '插入八拍' }));
			await fireEvent.input(screen.getByLabelText('插入幾個'), { target: { value: count } });
			await fireEvent.click(screen.getByRole('button', { name: '插入' }));
			expect(left('x2')).toBe(`${(32 + beats * 2) * 3.2}px`);
			expect(screen.getByRole('status').textContent).toContain(`插入了 ${beats} 拍`);
			await fireEvent.keyDown(document.activeElement ?? window, { key: 'z', metaKey: true });
			expect(left('x2')).toBe(`${32 * 3.2}px`);
		}
	});

	it('段後面沒空間：小窗有「加長這段再插入」，按了段加長、後面的往後延，⌘Z 一次全回來；改了數字就收掉（U42）', async () => {
		const { session, editor } = setup();
		const before = session.flow;
		editor.playback.seek(16 * 0.2);
		await fireEvent.click(screen.getByRole('button', { name: '插入八拍' }));
		const count = screen.getByLabelText('插入幾個');
		await fireEvent.input(count, { target: { value: '2' } });
		await fireEvent.click(screen.getByRole('button', { name: '插入' }));
		expect(screen.getByRole('alert')).toBeTruthy();
		// 改了數字：舊的原因和按鈕都收掉
		await fireEvent.input(count, { target: { value: '3' } });
		expect(screen.queryByRole('button', { name: '加長這段再插入' })).toBeNull();
		await fireEvent.input(count, { target: { value: '2' } });
		await fireEvent.click(screen.getByRole('button', { name: '插入' }));
		await fireEvent.click(screen.getByRole('button', { name: '加長這段再插入' }));
		expect(left('x2')).toBe(`${64 * 3.2}px`);
		expect(session.flow!.segments[0]).toMatchObject({ halfBeats: 96 });
		expect(screen.getByRole('status').textContent).toContain('音樂 1 加長了 2 個八拍');
		expect(screen.queryByLabelText('插入幾個')).toBeNull();
		await fireEvent.keyDown(document.activeElement ?? window, { key: 'z', metaKey: true });
		expect(session.flow).toStrictEqual(before);
	});

	it('打 0、清空、不是數字：擋下，說是哪一種；流程不變', async () => {
		const { session, editor } = setup();
		const before = session.flow;
		editor.playback.seek(16 * 0.2);
		await fireEvent.click(screen.getByRole('button', { name: '插入八拍' }));
		for (const [count, error] of [
			['0', '最少插 0.5 拍'],
			['0.01', '最少插 0.5 拍'],
			['', '請打數字'],
			['abc', '「abc」不是數字']
		]) {
			await fireEvent.input(screen.getByLabelText('插入幾個'), { target: { value: count } });
			await fireEvent.click(screen.getByRole('button', { name: '插入' }));
			expect(screen.getByRole('alert').textContent).toBe(error);
		}
		expect(session.flow).toBe(before);
	});

	it('選「拍」時照拍講（T09）', async () => {
		const { editor } = setup();
		editor.playback.seek(16 * 0.2);
		await fireEvent.click(screen.getByRole('button', { name: '插入八拍' }));
		await fireEvent.input(screen.getByLabelText('插入幾個'), { target: { value: '13' } });
		await fireEvent.change(screen.getByLabelText('單位'), { target: { value: 'beat' } });
		await fireEvent.click(screen.getByRole('button', { name: '插入' }));
		expect(screen.getByRole('alert').textContent).toBe('「騰翻」會超過這段的結尾，最多插 12 拍');
	});

	it('被擋之後改了數字或單位：舊的紅字收掉、那一格不再標紅（U89）', async () => {
		const { editor } = setup();
		editor.playback.seek(16 * 0.2);
		await fireEvent.click(screen.getByRole('button', { name: '插入八拍' }));
		const count = screen.getByLabelText('插入幾個');
		await fireEvent.input(count, { target: { value: '2' } });
		await fireEvent.click(screen.getByRole('button', { name: '插入' }));
		expect(screen.getByRole('alert')).toBeTruthy();
		expect(count.getAttribute('aria-invalid')).toBe('true');
		await fireEvent.change(screen.getByLabelText('單位'), { target: { value: 'beat' } });
		expect(screen.queryByRole('alert')).toBeNull();
		expect(count.getAttribute('aria-invalid')).toBeNull();

		await fireEvent.input(count, { target: { value: '99' } });
		await fireEvent.click(screen.getByRole('button', { name: '插入' }));
		expect(screen.getByRole('alert')).toBeTruthy();
		await fireEvent.input(count, { target: { value: '1' } });
		expect(screen.queryByRole('alert')).toBeNull();
	});
});
