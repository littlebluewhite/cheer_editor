// 欄位旁邊的字數（CharCount）和流程核心的 tooLong 只有一條規則（N08）：同樣的資料，會切字的欄位（clip）留下打的字 ⇔ 核心照收。
// 名字類的欄位不切字（#403 §3），打什麼留什麼，由核心擋；這裡量的是 clip 的切法，上限借隊員名字的 20。
// 規則本身（舊的字可以超過上限，改了不能更長）的例子在 src/lib/core/text-length.test.ts。
import { fireEvent, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { tooLong } from '#lib/core';
import CharCount from './CharCount.svelte';

afterEach(() => document.body.replaceChildren());

const chars = (n: number) => '字'.repeat(n);

/** [情況, 原本的字（流程裡的）, 一下一下打成的字]：隊員名字，上限 20。 */
const CASES: [string, string, string[]][] = [
	['上限內打到上限', chars(5), [chars(20)]],
	['上限內打超過', chars(5), [chars(21)]],
	['舊檔超過、刪一個字', chars(25), [chars(24)]],
	['舊檔超過、刪一個字又打回來', chars(25), [chars(24), chars(25)]],
	['舊檔超過、再打一個字', chars(25), [chars(26)]],
	['舊檔超過、刪到上限內再打長', chars(25), [chars(10), chars(22)]]
];

describe('CharCount 跟 tooLong 一樣', () => {
	it.each(CASES)('%s', async (_, before, steps) => {
		const input = document.createElement('input');
		input.value = before;
		document.body.append(input);
		render(CharCount, { props: { field: 'memberName', input, value: before, clip: true } });
		input.focus();
		for (const step of steps) await fireEvent.input(input, { target: { value: step } });
		const typed = steps.at(-1)!;
		const kept = input.value === typed;
		expect(kept).toBe(tooLong('memberName', typed, before) === null);
	});
});

describe('CharCount：送出後按取消、欄位退回原本的字', () => {
	it('舊檔超過的名字，刪短送出、確認框按取消退回原本的長度，再換一個字：不會被切短（流程照收）', async () => {
		const before = chars(25);
		const input = document.createElement('input');
		input.value = before;
		document.body.append(input);
		render(CharCount, { props: { field: 'memberName', input, value: before, clip: true } });
		input.focus();
		await fireEvent.input(input, { target: { value: chars(24) } });
		await fireEvent.change(input);
		await Promise.resolve();
		// 確認框按取消：commitField 的 revert 直接把欄位寫回流程裡的字，不發事件，流程（value）也沒變
		input.value = before;
		const typed = chars(24) + '名';
		// 真的打字時瀏覽器先發 beforeinput（欄位上還是退回的字），再發 input
		await fireEvent(input, new InputEvent('beforeinput', { bubbles: true, cancelable: true }));
		await fireEvent.input(input, { target: { value: typed } });
		expect(tooLong('memberName', typed, before)).toBeNull();
		expect(input.value).toBe(typed);
	});

	it('同上，換的那個字用輸入法打：選好字也不會被切短', async () => {
		const before = chars(25);
		const input = document.createElement('input');
		input.value = before;
		document.body.append(input);
		render(CharCount, { props: { field: 'memberName', input, value: before, clip: true } });
		input.focus();
		await fireEvent.input(input, { target: { value: chars(24) } });
		await fireEvent.change(input);
		await Promise.resolve();
		input.value = before;
		// 輸入法：compositionstart 比 beforeinput 先到（欄位上還是退回的字）
		const typed = chars(24) + '名';
		await fireEvent.compositionStart(input);
		await fireEvent(input, new InputEvent('beforeinput', { bubbles: true, isComposing: true }));
		await fireEvent.input(input, { target: { value: typed } });
		await fireEvent.compositionEnd(input);
		expect(input.value).toBe(typed);
	});
});
