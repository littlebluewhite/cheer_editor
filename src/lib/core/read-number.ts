// 共用的數字解析：教練在數字欄位打的字 ＋ 這一格的規則 → 正規化的值，或帶原因的錯誤（spec #403 第 3 節）。
// 全形和前後空白先正規化；0、空白、負數、小數一律照這一格的規則判斷，不當成「沒打」再改用預設值。

import type { ReadResult } from './result';
import { said, type Why } from './why';

/** 一格數字欄位的規則。都不給就是任何數字（可以負、可以小數）。 */
export interface NumberRule {
	/** 打的字乘上它才是值（換單位，例：個八拍 → 拍是 8）。先乘，再看倍數和範圍。 */
	scale?: number;
	/** 值要是它的倍數：1 是整數、0.5 是半拍、0.1 是 0.1 秒。沒給就是任何小數。 */
	step?: number;
	/** 不是 step 的倍數時取最近的，不擋。取完再看範圍。 */
	round?: boolean;
	/** 最小、最大（含）。 */
	min?: number;
	max?: number;
}

/** 十進位的數字：可以帶正負號、小數點（.5、5. 都可以）。不收 1e3、0x10、Infinity。 */
const DECIMAL = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

/**
 * 讀一格數字欄位。ok 帶正規化的值；被擋帶原因（代號照 why.code 分得出是哪一種）：
 * read_number_empty（空白）、read_number_not_number（不是數字，帶 text）、
 * read_number_too_small（帶 min）、read_number_too_large（帶 max）、
 * read_number_step（不是 step 的倍數，帶 step）、read_number_whole（step 是 1 時：要整數）。
 * 範圍和倍數都是乘過 scale 以後的值；要照自己的格子寫原因的，看 why.code 換一句。
 */
export function readNumber(text: string, rule: NumberRule): ReadResult<number> {
	const t = halfWidth(text).trim();
	if (!t) return blockedBy({ code: 'read_number_empty' });
	if (!DECIMAL.test(t)) return blockedBy({ code: 'read_number_not_number', text: t });
	let value = Number(t) * (rule.scale ?? 1);
	const { step } = rule;
	if (step) {
		const k = value / step;
		if (!rule.round && Math.abs(k - Math.round(k)) > 1e-6)
			return blockedBy(step === 1 ? { code: 'read_number_whole' } : { code: 'read_number_step', step });
		// 取最近的倍數；toFixed 拿掉 0.1 × 3 這種浮點數誤差
		value = Number((Math.round(k) * step).toFixed(10));
	}
	if (rule.min !== undefined && value < rule.min) return blockedBy({ code: 'read_number_too_small', min: rule.min });
	if (rule.max !== undefined && value > rule.max) return blockedBy({ code: 'read_number_too_large', max: rule.max });
	return { kind: 'ok', value };
}

const blockedBy = (why: Why): ReadResult<number> => ({ kind: 'blocked', ...said(why) });

/** 全形的數字和符號（０–９、．、－、＋、＆）換成半形；全形空白換成半形空白。 */
export function halfWidth(text: string): string {
	return text
		.replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
		.replace(/\u3000/g, ' ');
}
