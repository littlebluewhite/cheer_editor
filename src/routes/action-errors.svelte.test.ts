// 頁面：動作表單的紅字跟著它講的事（#412）。
// 改選到的動作被擋（例：長度跨段，已還原）：段改長、換選別的動作，舊的紅字就收掉（B38）。
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { addAction, addSegment } from '#lib/core';
import { editorPage, teamFlow } from '#lib/test-fakes.js';
import { flowOf } from '#lib/test-flows.js';
import Page from './+page.svelte';

// jsdom 沒有 scrollIntoView。
Element.prototype.scrollIntoView = () => {};

afterEach(cleanup);

/** teamFlow（音樂 1 有 4 個八拍，x1：Lib 第 1 個八拍）後面再接一段口號段，音樂 1 裡再加小A 的 x2（第 3 個八拍）。 */
function twoSegments() {
	const flow = flowOf(addSegment(teamFlow(), 'chant'));
	return flowOf(
		addAction(flow, { segmentId: 's1', category: 'tumbling', name: '', start: 32, length: 8, note: '', members: [{ memberId: 'm2', role: null }] })
	);
}

const ACROSS = /不能跨段/;
/** 寫「不能跨段」的紅字（表單上另有一行灰字「（動作不能跨段）」，不算）。 */
const acrossAlert = () => screen.queryAllByRole('alert').find((a) => ACROSS.test(a.textContent ?? ''));

/** 點 x1 的色條選它，長度改成 40 拍（跨到下一段）：被擋、已還原。 */
async function crossSegment() {
	const page = editorPage(twoSegments());
	render(Page, page.props);
	await fireEvent.click(document.querySelector('[data-lane="m1"] [data-action-id="x1"]')!);
	const length = screen.getByLabelText('長度');
	await fireEvent.input(length, { target: { value: '40' } });
	await fireEvent.change(length);
	const alert = screen.getByRole('alert');
	expect(alert.textContent).toMatch(ACROSS);
	// 紅字在長度那一格下面，那一格標紅
	expect(length.getAttribute('aria-invalid')).toBe('true');
	expect(length.getAttribute('aria-errormessage')).toBe(alert.id);
	return page;
}

describe('動作表單的紅字（B38）', () => {
	it('長度跨段被擋後把段改長：「不能跨段」的紅字收掉', async () => {
		const page = await crossSegment();
		page.session.changeAsk().send({ name: 'updateSegment', args: ['s1', { eights: 8 }, {}] });
		await tick();
		expect(page.session.flow!.segments[0]).toMatchObject({ halfBeats: 8 * 16 });
		expect(acrossAlert()).toBeUndefined();
		expect(screen.getByLabelText('長度').getAttribute('aria-invalid')).toBeNull();
	});

	it('長度跨段被擋後再打長度：紅字收掉、那一格不再標紅', async () => {
		await crossSegment();
		const length = screen.getByLabelText('長度');
		await fireEvent.input(length, { target: { value: '2' } });
		expect(acrossAlert()).toBeUndefined();
		expect(length.getAttribute('aria-invalid')).toBeNull();
	});

	it('長度跨段被擋後換選別的動作：紅字收掉', async () => {
		await crossSegment();
		await fireEvent.click(document.querySelector('[data-lane="m2"] [data-action-id="x2"]')!);
		expect(acrossAlert()).toBeUndefined();
	});
});

describe('動作跨段被擋：說這段到哪裡結束、最多幾拍，帶去加長段（U41）', () => {
	it('紅字寫段尾和最多幾拍；按「到段設定加長這一段」打開這一段的段設定', async () => {
		await crossSegment();
		expect(acrossAlert()!.textContent).toBe('動作不能跨段（音樂 1 只到 4-8），最多 32 拍；要更長就加長這一段，要跨段就拆成兩個，已還原');
		await fireEvent.click(screen.getByRole('button', { name: '到段設定加長這一段' }));
		expect(screen.getByRole('dialog', { name: '音樂 1 設定' })).toBeTruthy();
	});

	it('別的原因被擋：沒有「到段設定加長這一段」', async () => {
		const page = editorPage(twoSegments());
		render(Page, page.props);
		await fireEvent.click(document.querySelector('[data-lane="m1"] [data-action-id="x1"]')!);
		const length = screen.getByLabelText('長度');
		await fireEvent.input(length, { target: { value: '0' } });
		await fireEvent.change(length);
		expect(screen.getByRole('alert')).toBeTruthy();
		expect(screen.queryByRole('button', { name: '到段設定加長這一段' })).toBeNull();
	});
});
