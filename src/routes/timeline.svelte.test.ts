// 時間軸上拖動作長度（#152）：拖的時候看得到新的長度和結束拍；重疊時訊息寫上一個動作在哪裡結束。
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import { addAction, moveMembers, positionsAt } from '#lib/core';
import { editorPage } from '#lib/test-fakes.js';
import { flowOf, libSample } from '#lib/test-flows.js';
import Page from './+page.svelte';

// jsdom 沒有 scrollIntoView。
Element.prototype.scrollIntoView = () => {};

/** 範例流程（Lib 1-1 到 2-1，小A 在裡面），加小A 的騰翻在 3-2 開始。時間軸 ×1：1 秒 16 px。 */
function setup() {
	const flow = flowOf(
		addAction(libSample(), {
			segmentId: 's1',
			category: 'tumbling',
			name: '',
			start: 34,
			length: 8,
			note: '',
			members: [{ memberId: 'm2', role: null }]
		})
	);
	const { session, props } = editorPage(flow);
	render(Page, props);
	// 150 BPM：半拍 0.2 秒 = 3.2 px
	const halfPx = 0.2 * 16;
	return { session, halfPx };
}

const bar = (id: string) => document.querySelector<HTMLElement>(`[data-lane="m2"] [data-action-id="${id}"]`)!;
const readout = () => document.querySelector<HTMLElement>('[data-resize-readout]');

describe('時間軸上拖動作長度', () => {
	it('拖的時候寫新的長度和在哪一拍結束；放開就收起來', async () => {
		const { session, halfPx } = setup();
		await fireEvent.pointerDown(bar('x1').querySelector('[data-resize]')!, { clientX: 100, button: 0 });
		expect(readout()).toBeNull();
		// 往右 17 個半拍：16.5 拍，在 3-1& 結束
		await fireEvent.pointerMove(window, { clientX: 100 + 17 * halfPx });
		expect(readout()!.textContent).toBe('16.5 拍・在 3-1& 結束');
		await fireEvent.pointerUp(window, { clientX: 100 + 17 * halfPx });
		expect(readout()).toBeNull();
		expect(session.flow!.actions[0].length).toBe(33);
	});

	it('拖到跟別的動作重疊：寫上一個動作在哪裡結束', async () => {
		const { halfPx } = setup();
		const drag = async (el: Element, dx: number) => {
			await fireEvent.pointerDown(el, { clientX: 100, button: 0 });
			await fireEvent.pointerMove(window, { clientX: 100 + dx });
			await fireEvent.pointerUp(window, { clientX: 100 + dx });
		};
		await drag(bar('x1').querySelector('[data-resize]')!, 17 * halfPx);
		// 騰翻往前挪一拍到 3-1：Lib 還沒結束
		await drag(bar('x2'), -2 * halfPx);
		expect(await screen.findByText(/小A 同一時間已經在「技巧·Lib」裡：上一個動作在 3-1& 才結束/)).toBeTruthy();
	});
});

describe('播放頭', () => {
	it('時間軸上那條播放頭的線本身也能拖（不只八拍尺）', async () => {
		setup();
		const line = document.querySelector<HTMLElement>('[data-playhead-line]')!;
		// 150 BPM 一拍 0.4 秒：拖到 3-5（8 秒）
		await fireEvent.pointerDown(line, { clientX: 0, button: 0 });
		await fireEvent.pointerMove(window, { clientX: 8 * 16 });
		await fireEvent.pointerUp(window, { clientX: 8 * 16 });
		expect(screen.getByLabelText('目前位置').textContent).toBe('音樂 1 3-5');
	});

	it('播放頭線經過站位列的那一段也能拖（B35）', async () => {
		setup();
		const line = document.querySelector<HTMLElement>('.film-pin .ph-film')!;
		await fireEvent.pointerDown(line, { clientX: 0, button: 0 });
		await fireEvent.pointerMove(window, { clientX: 8 * 16 });
		await fireEvent.pointerUp(window, { clientX: 8 * 16 });
		expect(screen.getByLabelText('目前位置').textContent).toBe('音樂 1 3-5');
	});
});

describe('點站位列、泳道的空白處移播放頭（U09）', () => {
	const where = () => screen.getByLabelText('目前位置').textContent;
	/** 在 el 上按下去、放開、點一下（瀏覽器的順序）。 */
	const tapAt = async (el: Element, clientX: number) => {
		await fireEvent.pointerDown(el, { clientX, button: 0 });
		await fireEvent.pointerUp(el, { clientX, button: 0 });
		await fireEvent.click(el, { clientX });
	};

	it('點站位列的空白處：播放頭跳到最近的整拍；滑過時提示點一下移播放頭、雙擊在這裡加站位', async () => {
		setup();
		const film = document.querySelector<HTMLElement>('.film .trk')!;
		// 6.55 秒：最近的整拍是 3-1（6.4 秒）
		await tapAt(film, 6.55 * 16);
		expect(where()).toBe('音樂 1 3-1');
		expect(film.title).toContain('在這裡加站位');
	});

	it('點泳道的空白處：播放頭跳到最近的整拍', async () => {
		setup();
		const lane = document.querySelector<HTMLElement>('[data-lane="m2"] .trk')!;
		await tapAt(lane, 8.1 * 16);
		expect(where()).toBe('音樂 1 3-5');
	});

	it('拖色條放開後瀏覽器送給泳道的 click 不算點空白處：播放頭不動', async () => {
		setup();
		const before = where();
		const lane = document.querySelector<HTMLElement>('[data-lane="m2"] .trk')!;
		await fireEvent.pointerDown(bar('x2'), { clientX: 200, button: 0 });
		await fireEvent.pointerMove(window, { clientX: 260 });
		await fireEvent.pointerUp(window, { clientX: 260 });
		await fireEvent.click(lane, { clientX: 260 });
		expect(where()).toBe(before);
	});
});

describe('點色條、跳到動作開始（#170）', () => {
	const where = () => screen.getByLabelText('目前位置').textContent;

	it('點一下色條：只選到動作，播放頭不動', async () => {
		const { session } = setup();
		await fireEvent.click(bar('x2'));
		expect(session.selectedActionId).toBe('x2');
		expect(where()).toBe('音樂 1 1-1');
	});

	it('雙擊色條：播放頭跳到動作開始', async () => {
		const { session } = setup();
		// 瀏覽器雙擊會先送兩個 click
		await fireEvent.click(bar('x2'));
		await fireEvent.click(bar('x2'));
		await fireEvent.dblClick(bar('x2'));
		expect(session.selectedActionId).toBe('x2');
		expect(where()).toBe('音樂 1 3-2');
	});

	it('按動作表單的「跳到開始」：播放頭跳到動作開始', async () => {
		setup();
		await fireEvent.click(bar('x2'));
		await fireEvent.click(screen.getByRole('button', { name: '跳到開始' }));
		expect(where()).toBe('音樂 1 3-2');
	});
});

describe('站位列雙擊插站位（#171）', () => {
	/** 範例流程再加一張站位在 3-5（8 秒）：小美走到 [3, 3]（2-5 出發），3-1 時她走到一半。 */
	function withWalk() {
		const flow = flowOf(moveMembers(libSample(), 8, { m1: [3, 3] }));
		const { session, props } = editorPage(flow);
		render(Page, props);
		return { session, before: flow };
	}
	const track = () => document.querySelector<HTMLElement>('.film .trk')!;

	it('在 3-1 的空白處雙擊：3-1 多一張站位，每個人站在那一拍本來的位置', async () => {
		const { session, before } = withWalk();
		// 150 BPM 一拍 0.4 秒：3-1 是 6.4 秒 = 102.4 px（時間軸 ×1）
		await fireEvent.dblClick(track(), { clientX: 102.4 });
		const formations = session.flow!.formations;
		expect(formations).toHaveLength(3);
		const added = formations[1];
		expect(added).toMatchObject({ segmentId: 's1', at: 32 });
		expect(added.pos).toEqual(positionsAt(before, 6.4));
		// 小美走到一半：開頭的位置和 [3, 3] 的正中間
		const [x, y] = before.formations[0].pos.m1;
		expect(added.pos.m1[0]).toBeCloseTo((x + 3) / 2);
		expect(added.pos.m1[1]).toBeCloseTo((y + 3) / 2);
		expect(screen.getByRole('button', { name: '站位 2', pressed: true })).toBeTruthy();
	});

	it('⌘Z：插的那張不見', async () => {
		const { session } = withWalk();
		await fireEvent.dblClick(track(), { clientX: 102.4 });
		expect(session.flow!.formations).toHaveLength(3);
		await fireEvent.keyDown(window, { key: 'z', metaKey: true });
		expect(session.flow!.formations).toHaveLength(2);
	});

	it('雙擊在 3-1 和 3-1& 中間偏 3-1 那邊：插在整拍 3-1，不停在半拍；按著 Alt 才停在半拍 3-1&（B30）', async () => {
		const { session } = withWalk();
		// 6.55 秒：最近的半拍是 3-1&（6.6 秒），最近的整拍是 3-1（6.4 秒）
		await fireEvent.dblClick(track(), { clientX: 6.55 * 16 });
		expect(session.flow!.formations[1]).toMatchObject({ segmentId: 's1', at: 32 });
		await fireEvent.dblClick(track(), { clientX: 4.15 * 16, altKey: true });
		expect(session.flow!.formations[1]).toMatchObject({ segmentId: 's1', at: 21 });
	});

	it('拖站位小圖：放開時停在最近的整拍，不停在半拍；按著 Alt 才停在半拍（B30）', async () => {
		const { session } = withWalk();
		const thumb = screen.getByRole('button', { name: '站位 2' });
		const drag = async (dx: number, altKey = false) => {
			await fireEvent.pointerDown(thumb, { clientX: 300, button: 0 });
			await fireEvent.pointerMove(window, { clientX: 300 + dx, altKey });
			await fireEvent.pointerUp(window, { clientX: 300 + dx, altKey });
		};
		// 站位 2 在 3-5（8 秒）：往右 0.65 秒，最近的半拍是 3-6&（8.6 秒），最近的整拍是 3-7（8.8 秒）
		await drag(0.65 * 16);
		expect(session.flow!.formations[1]).toMatchObject({ segmentId: 's1', at: 44 });
		// 從 3-7 往左 0.65 秒到 8.15 秒，按著 Alt：停在最近的半拍 3-5&（8.2 秒），不是最近的整拍 3-5（8 秒）
		await drag(-0.65 * 16, true);
		expect(session.flow!.formations[1]).toMatchObject({ segmentId: 's1', at: 41 });
	});

	it('拖站位小圖拖過頭（拖到站位 1 前面）：停在站位 1 後面第一個整拍，不停在半拍；按著 Alt 才停在半拍（B30）', async () => {
		const { session } = withWalk();
		const thumb = () => screen.getByRole('button', { name: '站位 2' });
		const drag = async (dx: number, altKey = false) => {
			await fireEvent.pointerDown(thumb(), { clientX: 300, button: 0 });
			await fireEvent.pointerMove(window, { clientX: 300 + dx, altKey });
			await fireEvent.pointerUp(window, { clientX: 300 + dx, altKey });
		};
		// 站位 1 在 1-1：往左拖 20 秒，最遠到 1-2（第 2 個半拍），不是 1-1&
		await drag(-20 * 16);
		expect(session.flow!.formations[1]).toMatchObject({ segmentId: 's1', at: 2 });
		await drag(-20 * 16, true);
		expect(session.flow!.formations[1]).toMatchObject({ segmentId: 's1', at: 1 });
	});

	it('雙擊縮圖不會多插一張', async () => {
		const { session } = withWalk();
		await fireEvent.dblClick(screen.getByRole('button', { name: '站位 2' }), { clientX: 8 * 16 + 10 });
		expect(session.flow!.formations).toHaveLength(2);
	});
});
