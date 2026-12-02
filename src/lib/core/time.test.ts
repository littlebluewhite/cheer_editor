import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	addSegment,
	atText,
	clockText,
	createFlow,
	farthestLegal,
	lengthText,
	positionWhy,
	readLength,
	readStart,
	readJump,
	readTime,
	rulerMarks,
	segmentSpans,
	spacedLabels,
	snapPlayhead,
	snapToBeat,
	stepPlayhead,
	timeText,
	toPosition,
	toSeconds,
	totalSeconds,
	updateSegment,
	type Flow
} from './index';
import { atWhy, eightsWhy, labelWhy, lengthWhy, sizeWhy, timeWhy } from './time';
import { zh, type Why } from './why';

/** 上方列的位置寫成中文（畫面照語言寫，中文跟以前一字不差）。 */
const positionText = (flow: Flow, sec: number) => {
	const why = positionWhy(flow, sec);
	return typeof why === 'string' ? why : zh(why);
};
import { flowOf } from '../test-flows';

/** 音樂 1（150 BPM、8 個八拍）→ 口號 32.4 秒 → 音樂 2（120 BPM、1 個八拍）。 */
function sample(): Flow {
	let flow = flowOf(createFlow({ name: '測試', field: { strips: 9, layout: 'vertical' } }));
	flow = flowOf(addSegment(flow, 'music'));
	flow = flowOf(addSegment(flow, 'chant'));
	flow = flowOf(addSegment(flow, 'music'));
	flow = flowOf(updateSegment(flow, 's2', { seconds: 32.4 }));
	flow = flowOf(updateSegment(flow, 's3', { bpm: 120, eights: 1, lastBeats: 8 }));
	return flow;
}

const empty = () => flowOf(createFlow({ name: '空', field: { strips: 9, layout: 'vertical' } }));

/** 讀得懂的時間點。 */
const time = (segmentId: string, at: number) => ({ kind: 'ok', value: { segmentId, at } });

describe('段的秒數', () => {
	it('段跟段緊接：音樂段 = 半拍數 × 30 ÷ BPM，口號段 = 0.1 秒數 ÷ 10', () => {
		const spans = segmentSpans(sample());
		expect(spans.map((s) => [s.label, s.startSec, s.durationSec])).toEqual([
			['音樂 1', 0, 25.6],
			['口號 1', 25.6, 32.4],
			['音樂 2', 58, 4]
		]);
		expect(totalSeconds(sample())).toBeCloseTo(62, 9);
	});

	it('沒有段時全長 0', () => {
		expect(totalSeconds(empty())).toBe(0);
	});
});

describe('全域秒數和「段 ＋ 段內整數時間」互換', () => {
	it('段內時間換成秒數：音樂段用半拍，口號段用 0.1 秒', () => {
		const flow = sample();
		expect(toSeconds(flow, { segmentId: 's1', at: 8 })).toBeCloseTo(1.6, 9);
		expect(toSeconds(flow, { segmentId: 's2', at: 5 })).toBeCloseTo(26.1, 9);
		expect(toSeconds(flow, { segmentId: 's3', at: 2 })).toBeCloseTo(58.5, 9);
	});

	it('秒數換回段內時間，取到這一刻所在的那個半拍或 0.1 秒', () => {
		const flow = sample();
		expect(toPosition(flow, 1.6)).toEqual({ segmentId: 's1', at: 8 });
		expect(toPosition(flow, 1.79)).toEqual({ segmentId: 's1', at: 8 });
		expect(toPosition(flow, 26.1)).toEqual({ segmentId: 's2', at: 5 });
	});

	it('剛好在兩段交界時算後面那一段的開頭', () => {
		expect(toPosition(sample(), 25.6)).toEqual({ segmentId: 's2', at: 0 });
	});

	it('超出範圍時夾在流程頭尾', () => {
		const flow = sample();
		expect(toPosition(flow, -3)).toEqual({ segmentId: 's1', at: 0 });
		expect(toPosition(flow, 62)).toEqual({ segmentId: 's3', at: 15 });
		expect(toPosition(flow, 999)).toEqual({ segmentId: 's3', at: 15 });
	});

	it('沒有段時沒有位置', () => {
		expect(toPosition(empty(), 0)).toBeNull();
	});

	it('改 BPM 後，同一個段內時間（拍）不變、秒數變', () => {
		const pos = { segmentId: 's1', at: 32 };
		expect(toSeconds(sample(), pos)).toBeCloseTo(6.4, 9);
		const faster = flowOf(updateSegment(sample(), 's1', { bpm: 120 }));
		expect(toSeconds(faster, pos)).toBeCloseTo(8, 9);
	});
});

describe('八拍尺的刻度', () => {
	it('音樂段每拍一格，每個八拍的第一拍是大刻度並寫第幾個八拍；口號段每秒一格，每 5 秒寫「n 秒」', () => {
		const flow = flowOf(updateSegment(sample(), 's1', { eights: 2, lastBeats: 2 }));
		// 音樂 1：150 BPM、10 拍、4 秒；口號 1：32.4 秒，從 4 秒開始
		const marks = rulerMarks(flow);
		expect(marks.slice(0, 11)).toEqual([
			{ sec: 0, major: true, label: '1', start: true },
			...[0.4, 0.8, 1.2, 1.6, 2, 2.4, 2.8].map((sec) => ({ sec: expect.closeTo(sec, 9), major: false })),
			{ sec: expect.closeTo(3.2, 9), major: true, label: '2' },
			{ sec: expect.closeTo(3.6, 9), major: false },
			{ sec: 4, major: true, label: { code: 'time_seconds', n: '0' }, start: true }
		]);
		expect(marks.slice(11, 16)).toEqual([
			{ sec: 5, major: false },
			{ sec: 6, major: false },
			{ sec: 7, major: false },
			{ sec: 8, major: false },
			{ sec: 9, major: true, label: { code: 'time_seconds', n: '5' } }
		]);
	});

	const labels = (flow: Flow, pxPerSec: number) =>
		spacedLabels(rulerMarks(flow), pxPerSec).flatMap((m) => (m.label ? [typeof m.label === 'string' ? m.label : zh(m.label)] : []));

	it('放得下就每個八拍都寫', () => {
		const flow = flowOf(updateSegment(sample(), 's1', { eights: 4, lastBeats: 8 }));
		expect(labels(flow, 16).slice(0, 5)).toEqual(['1', '2', '3', '4', '0 秒']);
	});

	it('號碼太密時跳著寫，不擠成一團', () => {
		// 150 BPM 一個八拍 3.2 秒；1 秒 4 px 時一個八拍只有 12.8 px，放不下一個號碼
		const flow = flowOf(updateSegment(sample(), 's1', { eights: 16, lastBeats: 8 }));
		expect(labels(flow, 4).slice(0, 8)).toEqual(['1', '3', '5', '7', '9', '11', '13', '15']);
	});

	it('段交界兩個刻度太近：不寫前一段不滿八拍的號碼，下一段的開頭照寫', () => {
		// 音樂 1 最後一個八拍只有 1 拍：「2」在 3.2 秒，口號段的「0 秒」在 3.6 秒
		const flow = flowOf(updateSegment(sample(), 's1', { eights: 2, lastBeats: 1 }));
		expect(labels(flow, 16).slice(0, 3)).toEqual(['1', '0 秒', '5 秒']);
	});
});

describe('目前位置文字', () => {
	it('音樂段寫「段名 第幾個八拍-第幾拍」，半拍加 &', () => {
		const flow = sample();
		expect(positionText(flow, 0)).toBe('音樂 1 1-1');
		// 第 3 個八拍第 5 拍的 & = 第 41 個半拍 = 41 × 0.2 秒
		expect(positionText(flow, 8.2)).toBe('音樂 1 3-5&');
		expect(positionText(flow, 8.35)).toBe('音樂 1 3-5&');
		expect(positionText(flow, 58)).toBe('音樂 2 1-1');
	});

	it('口號段寫秒數，到 0.1 秒', () => {
		expect(positionText(sample(), 25.6 + 12.37)).toBe('口號 1 12.3 秒');
	});

	it('最後一個八拍不滿：最後一拍是那個八拍的第 4 拍', () => {
		const flow = flowOf(updateSegment(sample(), 's3', { eights: 2, lastBeats: 4 }));
		// 音樂 2 是 120 BPM、12 拍 = 6 秒，從 58 秒開始：最後一個半拍從 63.75 秒開始
		expect(positionText(flow, 63.75)).toBe('音樂 2 2-4&');
	});

	it('在流程結尾（播完、按 End）寫「結尾」，不寫最後一個半拍', () => {
		const flow = sample();
		const end = segmentSpans(flow).at(-1)!;
		expect(positionText(flow, end.startSec + end.durationSec)).toBe('結尾');
		expect(positionText(flow, end.startSec + end.durationSec - 0.2)).not.toBe('結尾');
	});

	it('沒有段時是空字串', () => {
		expect(positionText(empty(), 0)).toBe('');
	});
});

describe('段內時間的文字（動作表單）', () => {
	const music = () => sample().segments[0];
	const chant = () => sample().segments[1];

	it('音樂段的時間點寫「第幾個八拍-第幾拍」，半拍加 &；口號段寫秒數', () => {
		expect(atText(music(), 0)).toBe('1-1');
		expect(atText(music(), 41)).toBe('3-5&');
		expect(atText(chant(), 123)).toBe('12.3');
	});

	it('開始：把教練打的時間點換回段內整數時間', () => {
		expect(readStart(music(), '3-5&')).toEqual({ kind: 'ok', value: 41 });
		expect(readStart(music(), ' 1-1 ')).toEqual({ kind: 'ok', value: 0 });
		expect(readStart(chant(), '12.3')).toEqual({ kind: 'ok', value: 123 });
		// 負的看得懂（交給指令擋下、說範圍），不說看不懂
		expect(readStart(chant(), '-1')).toEqual({ kind: 'ok', value: -10 });
	});

	it('音樂段的開始：「.」、空白、各種破折號都當「-」，& 前面的空白不算，只打八拍就是那個八拍的第 1 拍（U15）', () => {
		const five = { kind: 'ok', value: 64 };
		for (const text of ['5.1', '5 1', '5', '5–1', '5—1', '5−1', '5 - 1', ' 5  1 ']) expect(readStart(music(), text)).toEqual(five);
		expect(readStart(music(), '5-1 &')).toEqual({ kind: 'ok', value: 65 });
		expect(readStart(music(), '5.1&')).toEqual({ kind: 'ok', value: 65 });
		expect(readStart(music(), '5 1 &')).toEqual({ kind: 'ok', value: 65 });
	});

	it('開始看不懂：擋下來，音樂段給例子，口號段說打秒數', () => {
		const unreadable = { kind: 'blocked', message: '開始看不懂，例：3-5&', why: { code: 'time_start_unreadable_music' } };
		expect(readStart(music(), 'abc')).toEqual(unreadable);
		expect(readStart(music(), '')).toEqual(unreadable);
		expect(readStart(music(), '5&')).toEqual(unreadable);
		expect(readStart(music(), '1-2-3')).toEqual(unreadable);
		expect(readStart(music(), `${'9'.repeat(400)}-1`)).toEqual(unreadable);
		const chantUnreadable = { kind: 'blocked', message: '開始看不懂，請打秒數', why: { code: 'time_start_unreadable_chant' } };
		expect(readStart(chant(), 'abc')).toEqual(chantUnreadable);
		expect(readStart(chant(), '')).toEqual(chantUnreadable);
		expect(readStart(chant(), '9'.repeat(400))).toEqual(chantUnreadable);
	});

	it('開始格式對、數字不對：分開說錯在哪（U79）', () => {
		const beat = { kind: 'blocked', message: '開始的拍要在 1–8', why: { code: 'time_start_beat_range' } };
		expect(readStart(music(), '1-9')).toEqual(beat);
		expect(readStart(music(), '2-0')).toEqual(beat);
		const eight = { kind: 'blocked', message: '開始的八拍從 1 開始', why: { code: 'time_start_eight_from_one' } };
		expect(readStart(music(), '0-1')).toEqual(eight);
		// 八拍和拍都不對：先說八拍
		expect(readStart(music(), '0-0')).toEqual(eight);
	});

	it('開始在段外：寫出打的值和這段多長（U79、U82）', () => {
		// music()：8 個八拍
		expect(readStart(music(), '99-1')).toEqual({
			kind: 'blocked',
			message: '開始打 99-1，在段外：這段只有 8 個八拍',
			why: { code: 'time_start_outside', at: '99-1', size: { code: 'time_eights', n: 8 } }
		});
		expect(readStart(music(), '9.1')).toMatchObject({ message: '開始打 9-1，在段外：這段只有 8 個八拍' });
		expect(readStart(music(), '8-8&')).toEqual({ kind: 'ok', value: 127 });
		// chant()：32.4 秒
		expect(readStart(chant(), '40')).toEqual({
			kind: 'blocked',
			message: '開始打 40 秒，在段外：這段只有 32.4 秒',
			why: { code: 'time_start_outside', at: { code: 'time_seconds', n: '40' }, size: { code: 'time_seconds', n: '32.4' } }
		});
		expect(readStart(chant(), '32.4')).toMatchObject({ message: '開始打 32.4 秒，在段外：這段只有 32.4 秒' });
	});

	it('口號段的開始在段裡、但取到 0.1 秒就到段尾：說離段尾太近（U82）', () => {
		const near = { kind: 'blocked', message: '開始離段尾不到 0.1 秒', why: { code: 'time_start_near_end' } };
		expect(readStart(chant(), '32.35')).toEqual(near);
		expect(readStart(chant(), '32.39')).toEqual(near);
		expect(readStart(chant(), '32.34')).toEqual({ kind: 'ok', value: 323 });
	});

	it('全形數字、全形符號當成半形', () => {
		expect(readStart(music(), '３－５＆')).toEqual({ kind: 'ok', value: 41 });
		expect(readStart(chant(), '１２．３')).toEqual({ kind: 'ok', value: 123 });
		expect(readLength(music(), '４．５')).toEqual({ kind: 'ok', value: 9 });
		expect(readLength(chant(), '－２')).toEqual({ kind: 'ok', value: -20 });
		expect(readTime(sample(), 's3', '口號 １ １２．３ 秒', '出發')).toEqual(time('s2', 123));
	});

	it('長度：音樂段用拍（可以半拍），口號段用秒（到 0.1 秒）', () => {
		expect(lengthText(music(), 16)).toBe('8');
		expect(lengthText(music(), 9)).toBe('4.5');
		expect(lengthText(chant(), 30)).toBe('3.0');
		expect(readLength(music(), '4.5')).toEqual({ kind: 'ok', value: 9 });
		expect(readLength(chant(), '2.5')).toEqual({ kind: 'ok', value: 25 });
	});

	it('帶單位：長度「4.5 拍」「3.0 秒」；時間點音樂段不加（「3-5&」），口號段加「 秒」', () => {
		expect(zh(lengthWhy(music(), 9))).toBe('4.5 拍');
		expect(zh(lengthWhy(chant(), 30))).toBe('3.0 秒');
		expect(atWhy(music(), 41)).toBe('3-5&');
		expect(zh(atWhy(chant(), 123) as Why)).toBe('12.3 秒');
	});

	it('長度看不懂：擋下來說看不懂', () => {
		const unreadable = { kind: 'blocked', message: '長度看不懂', why: { code: 'time_length_unreadable' } };
		expect(readLength(chant(), '')).toEqual(unreadable);
		expect(readLength(music(), 'abc')).toEqual(unreadable);
		expect(readLength(music(), '3-5')).toEqual(unreadable);
		// 大到算不出來（變成 Infinity）的數字也是看不懂
		expect(readLength(music(), '9'.repeat(400))).toEqual(unreadable);
	});
});

describe('出發和到達的時間文字', () => {
	// sample()：s1 = 音樂 1，s2 = 口號 1，s3 = 音樂 2

	it('在這一段裡只寫段內時間：音樂段八拍-拍，口號段秒數', () => {
		const flow = sample();
		expect(timeText(flow, 's1', { segmentId: 's1', at: 41 })).toBe('3-5&');
		expect(timeText(flow, 's2', { segmentId: 's2', at: 123 })).toBe('12.3');
	});

	it('在別的段前面加段名，跟上方列一樣', () => {
		const flow = sample();
		expect(timeText(flow, 's3', { segmentId: 's2', at: 123 })).toBe('口號 1 12.3');
		expect(timeText(flow, 's2', { segmentId: 's1', at: 41 })).toBe('音樂 1 3-5&');
	});

	it('解析：只有段內時間就是這一段；前面有段名就是那一段', () => {
		const flow = sample();
		expect(readTime(flow, 's1', '2-5', '出發')).toEqual(time('s1', 24));
		expect(readTime(flow, 's2', ' 12.3 ', '到達')).toEqual(time('s2', 123));
		expect(readTime(flow, 's3', '口號 1 12.3', '站位時間')).toEqual(time('s2', 123));
		expect(readTime(flow, 's2', '音樂 1 3-5&', '出發')).toEqual(time('s1', 41));
		expect(readTime(flow, 's2', '音樂 2 1-1', '出發')).toEqual(time('s3', 0));
	});

	it('從上方列抄來的「秒」也看得懂', () => {
		expect(readTime(sample(), 's3', '口號 1 12.3 秒', '出發')).toEqual(time('s2', 123));
	});

	it('每種語言畫面上的段名都看得懂（照 messages 的 time_segment_*，大小寫都可以），秒數後面可以加「秒」或「s」', () => {
		const flow = sample();
		for (const locale of ['zh-TW', 'en', 'ja']) {
			const json = JSON.parse(readFileSync(new URL(`../../../messages/${locale}.json`, import.meta.url), 'utf8')) as Record<string, string>;
			const chant = json.time_segment_chant.replace('{n}', '1');
			const music = (n: number) => json.time_segment_music.replace('{n}', String(n));
			expect(readTime(flow, 's1', `${chant} 12.3`, '出發'), locale).toEqual(time('s2', 123));
			expect(readTime(flow, 's1', `${chant} 12.3 秒`, '出發'), locale).toEqual(time('s2', 123));
			expect(readTime(flow, 's1', `${chant} 12.3 s`, '出發'), locale).toEqual(time('s2', 123));
			expect(readTime(flow, 's1', `${chant} 12.3s`, '出發'), locale).toEqual(time('s2', 123));
			expect(readTime(flow, 's2', `${music(2)} 1-1`, '出發'), locale).toEqual(time('s3', 0));
			expect(readTime(flow, 's2', `${music(1).toUpperCase()} 3-5&`, '出發'), locale).toEqual(time('s1', 41));
			expect(readTime(flow, 's2', `${music(1).toLowerCase()} 3-5&`, '出發'), locale).toEqual(time('s1', 41));
			// 段名後面沒有號碼、沒有這一段：看不懂
			expect(readTime(flow, 's1', `${json.time_segment_music.replace(' {n}', '')} 2-5`, '出發').kind, locale).toBe('blocked');
			expect(readTime(flow, 's1', `${music(9)} 2-5`, '出發').kind, locale).toBe('blocked');
		}
		expect(readTime(flow, 's2', '12.3 S', '到達')).toEqual(time('s2', 123));
	});

	it('看不懂：寫法不對、沒有這一段都擋下來，說是哪一格、給例子', () => {
		const flow = sample();
		// 別的段的例子是教練照打得進去的寫法：段名包成代號，畫面照語言寫（每種語言的段名都看得懂）
		const departHint = {
			kind: 'blocked',
			message: '出發看不懂，例：2-5（別的段前面加段名，例：口號 1 12.3）',
			why: { code: 'time_unreadable_other', field: { code: 'time_field_depart' }, example: '2-5', other: { code: 'time_in_segment', segment: { code: 'time_segment_chant', n: 1 }, at: '12.3' } }
		};
		expect(readTime(flow, 's1', '', '出發')).toEqual(departHint);
		expect(readTime(flow, 's1', '12.3', '出發')).toEqual(departHint);
		expect(readTime(flow, 's1', '口號 1 2-5', '出發')).toEqual(departHint);
		expect(readTime(flow, 's1', '口號 9 1.0', '出發')).toEqual(departHint);
		expect(readTime(flow, 's1', '音樂 2-5', '出發')).toEqual(departHint);
	});

	it('這一段是口號段：例子用秒，別的段的例子換成音樂段（T04）', () => {
		expect(readTime(sample(), 's2', 'abc', '站位時間')).toEqual({
			kind: 'blocked',
			message: '站位時間看不懂，例：12.3（別的段前面加段名，例：音樂 1 2-5）',
			why: { code: 'time_unreadable_other', field: { code: 'time_field_formation' }, example: '12.3', other: { code: 'time_in_segment', segment: { code: 'time_segment_music', n: 1 }, at: '2-5' } }
		});
	});

	it('出發、到達、站位時間看不懂時用同一個例子', () => {
		const flow = sample();
		expect(readTime(flow, 's1', 'abc', '到達')).toEqual({
			kind: 'blocked',
			message: '到達看不懂，例：2-5（別的段前面加段名，例：口號 1 12.3）',
			why: { code: 'time_unreadable_other', field: { code: 'time_field_arrive' }, example: '2-5', other: { code: 'time_in_segment', segment: { code: 'time_segment_chant', n: 1 }, at: '12.3' } }
		});
		expect(readTime(flow, 's1', 'abc', '站位時間')).toEqual({
			kind: 'blocked',
			message: '站位時間看不懂，例：2-5（別的段前面加段名，例：口號 1 12.3）',
			why: { code: 'time_unreadable_other', field: { code: 'time_field_formation' }, example: '2-5', other: { code: 'time_in_segment', segment: { code: 'time_segment_chant', n: 1 }, at: '12.3' } }
		});
	});
});

describe('播放頭吸附、一步一步移', () => {
	it('在八拍尺上點：音樂段吸到最近的整拍，口號段吸到 0.1 秒', () => {
		const flow = sample();
		expect(snapToBeat(flow, 1.15)).toBeCloseTo(1.2);
		expect(snapToBeat(flow, 0.95)).toBeCloseTo(0.8);
		expect(snapToBeat(flow, 30.04)).toBeCloseTo(30.0);
		expect(snapToBeat(flow, 62)).toBeCloseTo(62);
		expect(snapToBeat(flow, 1.05, true)).toBeCloseTo(1.0);
	});

	it('在八拍尺上點：一小段距離內先停到最近的站位，再來才是最近的整拍', () => {
		// 站位 2 在 1-2&（第 3 個半拍，0.6 秒）
		const base = sample();
		const flow = { ...base, formations: [...base.formations, { id: 'f2', segmentId: 's1', at: 3, pos: {} }] };
		expect(snapPlayhead(flow, 0.75, 0.2)).toBeCloseTo(0.6);
		expect(snapPlayhead(flow, 0.75, 0.1)).toBeCloseTo(0.8);
		// 開頭那張也算
		expect(snapPlayhead(flow, 0.15, 0.2)).toBe(0);
		expect(snapPlayhead(flow, 1.05, 0.1, true)).toBeCloseTo(1.0);
	});

	it('沒有段時照原樣', () => {
		expect(snapToBeat(empty(), 3.3)).toBe(3.3);
		expect(stepPlayhead(empty(), 3.3, 1, false)).toBe(3.3);
	});

	it('方向鍵：音樂段一次一拍，從半拍上先對到整拍', () => {
		const flow = sample();
		expect(stepPlayhead(flow, 0.5, 1, false)).toBeCloseTo(0.8);
		expect(stepPlayhead(flow, 0.8, 1, false)).toBeCloseTo(1.2);
		expect(stepPlayhead(flow, 0.8, -1, false)).toBeCloseTo(0.4);
		expect(stepPlayhead(flow, 0.5, -1, false)).toBeCloseTo(0.4);
	});

	it('頭尾停住；跨段時停在段的開頭', () => {
		const flow = sample();
		expect(stepPlayhead(flow, 0, -1, false)).toBe(0);
		expect(stepPlayhead(flow, 62, 1, false)).toBeCloseTo(62);
		expect(stepPlayhead(flow, 25.4, 1, false)).toBeCloseTo(25.6);
		expect(stepPlayhead(flow, 58, -1, false)).toBeCloseTo(57.6);
	});

	it('口號段一次 1 秒；Shift 一次一個八拍（口號段 5 秒）', () => {
		const flow = sample();
		expect(stepPlayhead(flow, 25.6, 1, false)).toBeCloseTo(26.6);
		expect(stepPlayhead(flow, 0.5, 1, true)).toBeCloseTo(3.2);
		expect(stepPlayhead(flow, 3.2, -1, true)).toBeCloseTo(0);
		expect(stepPlayhead(flow, 25.6, 1, true)).toBeCloseTo(30.6);
	});
});

describe('拖過頭停在最遠的合法格子', () => {
	const flow = sample();
	const upTo = (sec: number) => (p: { segmentId: string; at: number }) => toSeconds(flow, p) <= sec + 1e-9;

	it('拖到的格子合法：就是那一格，沒有靠邊', () => {
		expect(farthestLegal(flow, 1, 3.05, upTo(6))).toEqual({ to: { segmentId: 's1', at: 15 }, clamped: false });
	});

	it('拖過頭：停在往那邊最遠的合法格子，有靠邊', () => {
		expect(farthestLegal(flow, 1, 20, upTo(6))).toEqual({ to: { segmentId: 's1', at: 30 }, clamped: true });
		const atLeast = (p: { segmentId: string; at: number }) => toSeconds(flow, p) >= 0.8 - 1e-9;
		expect(farthestLegal(flow, 3, -5, atLeast)).toEqual({ to: { segmentId: 's1', at: 4 }, clamped: true });
	});

	it('跨段：停在別段的格子上', () => {
		expect(farthestLegal(flow, 0, 50, upTo(27))).toEqual({ to: { segmentId: 's2', at: 14 }, clamped: true });
	});
});

describe('clockText', () => {
	it('59.95 秒進位成 1:00.0，不會寫成 0:60.0', () => {
		expect(clockText(59.95004)).toBe('1:00.0');
		expect(clockText(119.96)).toBe('2:00.0');
		expect(clockText(130)).toBe('2:10.0');
	});
});

describe('別的原因包進去的時間字（代號）', () => {
	// sample()：s1 = 音樂 1（8 個八拍），s2 = 口號 1（32.4 秒），s3 = 音樂 2（1 個八拍）
	const text = (v: string | Why) => (typeof v === 'string' ? v : zh(v));

	it('段名：音樂 n、口號 n 帶號碼', () => {
		const spans = segmentSpans(sample());
		expect(labelWhy(spans[0])).toEqual({ code: 'time_segment_music', n: 1 });
		expect(zh(labelWhy(spans[1]))).toBe('口號 1');
		expect(zh(labelWhy(spans[2]))).toBe('音樂 2');
	});

	it('長度帶單位：1 拍和好幾拍分開（英文單複數），口號段秒數到 0.1', () => {
		const [music, chant] = sample().segments;
		expect(lengthWhy(music, 9)).toEqual({ code: 'time_length_beats', n: 4.5 });
		expect(zh(lengthWhy(music, 9))).toBe('4.5 拍');
		expect(lengthWhy(music, 2)).toEqual({ code: 'time_length_beat_one', n: 1 });
		expect(zh(lengthWhy(music, 2))).toBe('1 拍');
		expect(zh(lengthWhy(chant, 30))).toBe('3.0 秒');
	});

	it('時間點帶單位：音樂段照打的寫法（不用代號），口號段「12.3 秒」', () => {
		const [music, chant] = sample().segments;
		expect(atWhy(music, 41)).toBe('3-5&');
		expect(atWhy(chant, 123)).toEqual({ code: 'time_seconds', n: '12.3' });
		expect(zh(atWhy(chant, 123) as Why)).toBe('12.3 秒');
	});

	it('流程裡的時間點：在這一段只寫段內時間，在別的段前面加段名', () => {
		const flow = sample();
		expect(timeWhy(flow, 's1', { segmentId: 's1', at: 41 })).toBe('3-5&');
		expect(text(timeWhy(flow, 's2', { segmentId: 's2', at: 123 }))).toBe('12.3 秒');
		expect(text(timeWhy(flow, 's3', { segmentId: 's2', at: 123 }))).toBe('口號 1 12.3 秒');
		expect(text(timeWhy(flow, '', { segmentId: 's1', at: 41 }))).toBe('音樂 1 3-5&');
	});

	it('一段有多長：音樂段幾個八拍（1 個分開），口號段秒數', () => {
		const [music, chant, short] = sample().segments;
		expect(sizeWhy(music)).toEqual({ code: 'time_eights', n: 8 });
		expect(zh(sizeWhy(music))).toBe('8 個八拍');
		expect(sizeWhy(short)).toEqual({ code: 'time_eights_one', n: 1 });
		expect(zh(sizeWhy(chant))).toBe('32.4 秒');
		expect(zh(eightsWhy(3))).toBe('3 個八拍');
	});
});

describe('readJump', () => {
	it('口號段打負的秒數：擋下來，不會跳回前一段', () => {
		expect(readJump(sample(), 30, '-1')).toEqual({ kind: 'blocked', message: '時間不能是負的', why: { code: 'time_negative' } });
	});

	it('還沒有段：擋下來', () => {
		expect(readJump(empty(), 0, '1-1')).toEqual({ kind: 'blocked', message: '還沒有段', why: { code: 'time_no_segments' } });
	});

	it('超出那一段：說那一段有多長', () => {
		expect(readJump(sample(), 0, '9-1')).toEqual({
			kind: 'blocked',
			message: '音樂 1 只有 8 個八拍',
			why: { code: 'time_segment_only', segment: { code: 'time_segment_music', n: 1 }, size: { code: 'time_eights', n: 8 } }
		});
		expect(readJump(sample(), 30, '40')).toMatchObject({ message: '口號 1 只有 32.4 秒' });
	});

	it('播放頭在口號段、只有一個音樂段：打八拍寫法「1-3」就跳到那個音樂段，不說看不懂（N13）', () => {
		let flow = flowOf(createFlow({ name: '一段音樂', field: { strips: 9, layout: 'vertical' } }));
		flow = flowOf(addSegment(flow, 'music'));
		flow = flowOf(addSegment(flow, 'chant'));
		const chantSec = segmentSpans(flow)[1].startSec + 1;
		expect(readJump(flow, chantSec, '1-3')).toEqual({ kind: 'ok', value: toSeconds(flow, { segmentId: 's1', at: 4 }) });
	});

	it('播放頭在口號段、有好幾個音樂段：打八拍寫法說要加段名，例子用真的段名（N13）', () => {
		expect(readJump(sample(), 30, '1-3')).toEqual({
			kind: 'blocked',
			message: '口號 1 是口號段，要打秒數；八拍寫法前面加段名，例：音樂 1 1-3',
			// 例子是教練照打得進去的寫法，段名照中文
			why: { code: 'time_jump_chant', segment: { code: 'time_segment_chant', n: 1 }, example: { code: 'time_in_segment', segment: { code: 'time_segment_music', n: 1 }, at: '1-3' } }
		});
	});

	it('看不懂時的例子照這支流程的段：只有一段就不提別的段，口號段的例子不比那一段長（N36）', () => {
		const one = flowOf(addSegment(flowOf(createFlow({ name: '一段', field: { strips: 9, layout: 'vertical' } })), 'music'));
		expect(readJump(one, 0, 'abc')).toEqual({
			kind: 'blocked',
			message: '時間看不懂，例：2-5',
			why: { code: 'time_unreadable', field: { code: 'time_field_time' }, example: '2-5' }
		});

		let flow = flowOf(addSegment(one, 'chant'));
		flow = flowOf(updateSegment(flow, 's2', { seconds: 5 }));
		expect(readTime(flow, 's1', 'abc', '出發')).toMatchObject({
			kind: 'blocked',
			message: '出發看不懂，例：2-5（別的段前面加段名，例：口號 1 2.5）',
			why: { other: { code: 'time_in_segment', segment: { code: 'time_segment_chant', n: 1 }, at: '2.5' } }
		});
	});
});
