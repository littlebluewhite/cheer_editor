// 共用的數字解析（spec #403 第 3 節）：欄位的字 ＋ 這一格的規則 → 正規化的值，或帶原因的錯誤。
import { describe, expect, it } from 'vitest';
import { readNumber } from './read-number';

describe('readNumber', () => {
	it('全形數字、前後空白先正規化', () => {
		expect(readNumber(' ３ ', {})).toEqual({ kind: 'ok', value: 3 });
		expect(readNumber('\u3000１．５', {})).toEqual({ kind: 'ok', value: 1.5 });
		expect(readNumber('－２', {})).toEqual({ kind: 'ok', value: -2 });
		expect(readNumber('.5', {})).toEqual({ kind: 'ok', value: 0.5 });
	});

	it('空白：擋下，說要打數字（不當成沒打、改用預設）', () => {
		for (const text of ['', '  ', '\u3000'])
			expect(readNumber(text, { min: 1 })).toEqual({ kind: 'blocked', message: '請打數字', why: { code: 'read_number_empty' } });
	});

	it('不是數字：擋下，說打的那個不是數字；1e3、0x10、Infinity 也不算', () => {
		for (const text of ['abc', '1-2', '1e3', '0x10', 'Infinity', '1..2'])
			expect(readNumber(text, {})).toMatchObject({ kind: 'blocked', why: { code: 'read_number_not_number', text } });
		expect(readNumber(' abc ', {})).toMatchObject({ message: '「abc」不是數字' });
	});

	it('太小、太大：擋下，說範圍（0 和負數照規則判斷）', () => {
		expect(readNumber('0', { min: 1, max: 3 })).toEqual({
			kind: 'blocked',
			message: '最少 1',
			why: { code: 'read_number_too_small', min: 1 }
		});
		expect(readNumber('-1', { min: 1 })).toMatchObject({ why: { code: 'read_number_too_small' } });
		expect(readNumber('4', { min: 1, max: 3 })).toEqual({
			kind: 'blocked',
			message: '最多 3',
			why: { code: 'read_number_too_large', max: 3 }
		});
		expect(readNumber('1', { min: 1, max: 3 })).toEqual({ kind: 'ok', value: 1 });
		expect(readNumber('3', { min: 1, max: 3 })).toEqual({ kind: 'ok', value: 3 });
	});

	it('不是 0.5 的倍數：擋下；整數的格子說要整數', () => {
		expect(readNumber('1.25', { step: 0.5 })).toEqual({
			kind: 'blocked',
			message: '要是 0.5 的倍數',
			why: { code: 'read_number_step', step: 0.5 }
		});
		expect(readNumber('2.5', { step: 0.5 })).toEqual({ kind: 'ok', value: 2.5 });
		expect(readNumber('1.5', { step: 1, min: 1 })).toEqual({
			kind: 'blocked',
			message: '要是整數',
			why: { code: 'read_number_whole' }
		});
		// 0.1 的倍數：浮點數誤差不算錯
		expect(readNumber('0.3', { step: 0.1 })).toEqual({ kind: 'ok', value: 0.3 });
	});

	it('round：不是倍數就取最近的，不擋；取完再看範圍', () => {
		expect(readNumber('1.3', { step: 0.5, round: true })).toEqual({ kind: 'ok', value: 1.5 });
		expect(readNumber('0.2', { step: 0.5, round: true, min: 0.5 })).toMatchObject({ why: { code: 'read_number_too_small' } });
	});

	it('scale：打的字先乘上單位再看倍數和範圍（例：個八拍 → 拍）', () => {
		expect(readNumber('0.25', { scale: 8, step: 0.5, round: true })).toEqual({ kind: 'ok', value: 2 });
		expect(readNumber('0.75', { scale: 8, step: 0.5, round: true })).toEqual({ kind: 'ok', value: 6 });
		expect(readNumber('0.1', { scale: 8, step: 0.5, round: true })).toEqual({ kind: 'ok', value: 1 });
		expect(readNumber('0.1', { scale: 10, step: 0.1 })).toEqual({ kind: 'ok', value: 1 });
	});
});
