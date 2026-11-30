// 時間查詢：段的開始秒數和長度、全域秒數和「段 ＋ 段內整數時間」互換、目前位置文字。
// 段內時間一律是整數：音樂段是第幾個半拍，口號段是第幾個 0.1 秒。
// 播放頭用全域秒數（從流程開頭算）表示；要給教練看或存檔時才換成段內時間。

import type { Flow } from './flow';
import { halfWidth, readNumber } from './read-number';
import { readOr, type ReadResult } from './result';
import type { Segment } from './segment';
import { said, zh, type Why, type WhyCode } from './why';

/** 流程裡的一個時間點：哪一段 ＋ 段內第幾個半拍（音樂段）或第幾個 0.1 秒（口號段）。 */
export interface TimePosition {
	segmentId: string;
	at: number;
}

export interface SegmentSpan {
	segment: Segment;
	/** 給教練看的段名：音樂 1、音樂 2、口號 1…（各自照順序編號） */
	label: string;
	/** 段名的號碼：這是第幾個音樂段／口號段。 */
	n: number;
	startSec: number;
	durationSec: number;
}

/** 秒數的浮點數誤差容許值：差這麼一點點當成同一刻（例：算段內時間時不算掉到前一格）。 */
export const EPS = 1e-6;

/** 一拍是幾個半拍。 */
export const HALF_BEATS_PER_BEAT = 2;

/** 一個八拍是幾個半拍。 */
export const HALF_BEATS_PER_EIGHT = 16;

/** 段內時間一格是幾秒：音樂段一個半拍，口號段 0.1 秒。 */
export function unitSec(segment: Segment): number {
	return segment.kind === 'music' ? 30 / segment.bpm : 0.1;
}

/** 段內時間的格數：音樂段的半拍數，口號段的 0.1 秒數。 */
export function units(segment: Segment): number {
	return segment.kind === 'music' ? segment.halfBeats : segment.tenths;
}

export function segmentSpans(flow: Flow): SegmentSpan[] {
	const count = { music: 0, chant: 0 };
	let startSec = 0;
	return flow.segments.map((segment) => {
		count[segment.kind] += 1;
		const name = segment.kind === 'music' ? '音樂' : '口號';
		const durationSec =
			segment.kind === 'music' ? (segment.halfBeats * 30) / segment.bpm : segment.tenths / 10;
		const n = count[segment.kind];
		const span = { segment, label: `${name} ${n}`, n, startSec, durationSec };
		startSec += durationSec;
		return span;
	});
}

/** 段名（span.label）給別的原因包進去：「音樂 1」「口號 1」。 */
export function labelWhy(span: SegmentSpan): Why {
	return { code: span.segment.kind === 'music' ? 'time_segment_music' : 'time_segment_chant', n: span.n };
}

export function totalSeconds(flow: Flow): number {
	return segmentSpans(flow).reduce((sum, s) => sum + s.durationSec, 0);
}

export function toSeconds(flow: Flow, pos: TimePosition): number {
	const span = segmentSpans(flow).find((s) => s.segment.id === pos.segmentId);
	if (!span) return 0;
	return span.startSec + pos.at * unitSec(span.segment);
}

function spanAt(flow: Flow, sec: number): { span: SegmentSpan; at: number } | null {
	const spans = segmentSpans(flow);
	for (const [i, span] of spans.entries()) {
		const last = i === spans.length - 1;
		if (sec < span.startSec + span.durationSec - EPS || last) {
			const raw = Math.floor((sec - span.startSec) / unitSec(span.segment) + EPS);
			const at = Math.min(Math.max(raw, 0), units(span.segment) - 1);
			return { span, at };
		}
	}
	return null;
}

/**
 * 這一刻在哪一段的第幾個半拍／0.1 秒（取這一刻所在的那一格，不四捨五入）。
 * 剛好在交界算後面那一段；超出流程頭尾就夾回來。沒有段時是 null。
 */
export function toPosition(flow: Flow, sec: number): TimePosition | null {
	const found = spanAt(flow, sec);
	return found && { segmentId: found.span.segment.id, at: found.at };
}

/**
 * 全域秒數最近的那一格（音樂段半拍、口號段 0.1 秒），給拖東西時吸附用。流程開頭之前、結尾之後不夾回來，
 * 照樣往外數成超出的格子，交給指令擋下。要先有段。
 */
export function nearestPosition(flow: Flow, sec: number): TimePosition {
	const p = toPosition(flow, sec)!;
	const lo = toSeconds(flow, p);
	const hi = toSeconds(flow, { ...p, at: p.at + 1 });
	if (sec < lo || sec >= hi) return { ...p, at: p.at + Math.round((sec - lo) / (hi - lo)) };
	return sec - lo > (hi - lo) / 2 ? toPosition(flow, hi)! : p;
}

/**
 * 拖過頭時停在哪（拖走位條、縮圖）：從 fromSec（合法的地方）往 toSec 拖，toSec 最近的那一格不合法時，
 * 找兩者之間最靠 toSec 的合法格子。legal 問指令這一格能不能做；合法的格子要連成一段
 * （從 fromSec 往外一旦不合法，再遠也不合法）。clamped = 停在比拖到的地方近（靠到邊界）。
 */
export function farthestLegal(
	flow: Flow,
	fromSec: number,
	toSec: number,
	legal: (p: TimePosition) => boolean
): { to: TimePosition; clamped: boolean } {
	const want = nearestPosition(flow, toSec);
	if (legal(want)) return { to: want, clamped: false };
	let ok = nearestPosition(flow, fromSec);
	let bad = want;
	for (;;) {
		const [okSec, badSec] = [toSeconds(flow, ok), toSeconds(flow, bad)];
		const mid = nearestPosition(flow, (okSec + badSec) / 2);
		const midSec = toSeconds(flow, mid);
		if (Math.abs(midSec - okSec) < EPS || Math.abs(midSec - badSec) < EPS) break;
		if (legal(mid)) ok = mid;
		else bad = mid;
	}
	return { to: ok, clamped: true };
}

/**
 * 播放頭可以停的點（全域秒數，照時間排）：音樂段每 musicStep 個半拍、口號段每 chantStep 個 0.1 秒，
 * 加上每段的開頭和流程結尾。
 */
function stops(flow: Flow, musicStep: number, chantStep: number): number[] {
	const out: number[] = [];
	for (const { segment, startSec, durationSec } of segmentSpans(flow)) {
		const step = segment.kind === 'music' ? musicStep : chantStep;
		for (let u = 0; u < units(segment); u += step) out.push(startSec + u * unitSec(segment));
		out.push(startSec + durationSec);
	}
	return out;
}

/** 在八拍尺上點、拖播放頭：音樂段吸到最近的整拍（half：半拍），口號段吸到 0.1 秒。沒有段時照原樣。 */
export function snapToBeat(flow: Flow, sec: number, half = false): number {
	const points = stops(flow, half ? 1 : HALF_BEATS_PER_BEAT, 1);
	if (!points.length) return sec;
	return points.reduce((best, p) => (Math.abs(p - sec) < Math.abs(best - sec) ? p : best));
}

/**
 * 方向鍵移播放頭：往 dir（1 往後、-1 往前）移到下一個停點。音樂段一拍（big：一個八拍），
 * 口號段 1 秒（big：5 秒）；跨段時先停在段的開頭。到頭尾就停住。沒有段時照原樣。
 */
export function stepPlayhead(flow: Flow, sec: number, dir: 1 | -1, big: boolean): number {
	const points = big ? stops(flow, HALF_BEATS_PER_EIGHT, 50) : stops(flow, HALF_BEATS_PER_BEAT, 10);
	if (!points.length) return sec;
	if (dir > 0) return points.find((p) => p > sec + EPS) ?? points.at(-1)!;
	return points.findLast((p) => p < sec - EPS) ?? 0;
}

/** 八拍尺上的一個刻度（全域秒數）。大刻度有字；start：段的第一個刻度。 */
export interface RulerMark {
	sec: number;
	major: boolean;
	/** 音樂段是第幾個八拍（數字），口號段是「n 秒」。 */
	label?: string | Why;
	start?: true;
}

/** 八拍尺：音樂段每拍一格，八拍的第一拍是大刻度並寫第幾個八拍；口號段每秒一格，每 5 秒寫「n 秒」。 */
export function rulerMarks(flow: Flow): RulerMark[] {
	const marks: RulerMark[] = [];
	for (const { segment, startSec, durationSec } of segmentSpans(flow)) {
		if (segment.kind === 'music') {
			const spb = 60 / segment.bpm;
			for (let b = 0; b < Math.ceil(segment.halfBeats / 2); b++) {
				const sec = startSec + b * spb;
				const label = `${b / 8 + 1}`;
				marks.push(b % 8 !== 0 ? { sec, major: false } : b === 0 ? { sec, major: true, label, start: true } : { sec, major: true, label });
			}
		} else {
			for (let k = 0; k < durationSec - EPS; k++) {
				const sec = startSec + k;
				const label = secondsWhy(String(k));
				marks.push(k % 5 !== 0 ? { sec, major: false } : k === 0 ? { sec, major: true, label, start: true } : { sec, major: true, label });
			}
		}
	}
	return marks;
}

/** 刻度字大約多寬（px，11px 粗體）：數字 7、空白 3、中文 11，加上離刻度線 4、跟下一個字留 4。照中文量（比英文寬）。 */
function labelWidth(label: string | Why): number {
	const text = typeof label === 'string' ? label : zh(label);
	return 8 + [...text].reduce((w, c) => w + (/\d/.test(c) ? 7 : c === ' ' ? 3 : 11), 0);
}

/**
 * 1 秒 pxPerSec 時，拿掉會疊在一起的刻度字（刻度照畫）：號碼太密就跳著寫。
 * 每段開頭的字先放（段交界太近時，拿掉的是前一段不滿八拍的號碼），其他的照時間放得下才寫。
 */
export function spacedLabels(marks: RulerMark[], pxPerSec: number): RulerMark[] {
	const taken: [number, number][] = [];
	const shown = new Set<RulerMark>();
	const labeled = marks.filter((m) => m.label);
	for (const m of [...labeled.filter((m) => m.start), ...labeled.filter((m) => !m.start)]) {
		const left = m.sec * pxPerSec;
		const right = left + labelWidth(m.label!);
		if (taken.every(([l, r]) => right <= l || left >= r)) {
			taken.push([left, right]);
			shown.add(m);
		}
	}
	return marks.map((m) => (m.label && !shown.has(m) ? { sec: m.sec, major: m.major } : m));
}

/** 上方列的目前位置，例：「音樂 1 3-5&」、「口號 1 12.3 秒」；在流程結尾（播完、按 End）是「結尾」。沒有段時是空字串。 */
export function positionWhy(flow: Flow, sec: number): string | Why {
	const found = spanAt(flow, sec);
	if (!found) return '';
	if (sec >= totalSeconds(flow) - EPS) return { code: 'time_end' };
	const { span, at } = found;
	return inSegmentWhy(span, atWhy(span.segment, at));
}

/** 段內時間點給教練看的樣子：音樂段「3-5&」（第幾個八拍-第幾拍，半拍加 &），口號段秒數「12.3」。 */
export function atText(segment: Segment, at: number): string {
	if (segment.kind === 'chant') return (at / 10).toFixed(1);
	const beat = Math.floor(at / 2);
	const and = at % 2 === 1 ? '&' : '';
	return `${Math.floor(beat / 8) + 1}-${(beat % 8) + 1}${and}`;
}

/** 段內的時間點，給別的原因包進去：音樂段照教練打的寫法「3-5&」（不用代號），口號段「12.3 秒」。 */
export function atWhy(segment: Segment, at: number): string | Why {
	return segment.kind === 'chant' ? secondsWhy(atText(segment, at)) : atText(segment, at);
}

/** 「n 秒」，n 是寫好的秒數（例：'12.3'，保留小數點後那一位）。 */
const secondsWhy = (n: string): Why => ({ code: 'time_seconds', n });

/** 播放器的時間寫法：秒數寫成「1:05.3」。規則警告也用這個，教練對得起來。 */
export function clockText(sec: number): string {
	// 先取到 0.1 秒再分分秒：59.95 秒是 1:00.0，不是 0:60.0
	const tenths = Math.round(sec * 10);
	const m = Math.floor(tenths / 600);
	const s = ((tenths - m * 600) / 10).toFixed(1).padStart(4, '0');
	return `${m}:${s}`;
}

/** 清單上動作從哪裡開始，給別的原因包進去：「3-1 起」，口號段「3.0 秒起」。 */
export function fromWhy(segment: Segment, at: number): Why {
	return segment.kind === 'chant' ? { code: 'time_from_seconds', n: atText(segment, at) } : { code: 'time_from', at: atText(segment, at) };
}

/**
 * 動作的開始：atText 的反向，教練打的時間點 → 段內整數時間。錯在哪分開說：看不懂、八拍或拍超出、
 * 在段外（寫出打的值）、口號段取到 0.1 秒就到段尾。負的秒數照讀（交給指令擋下、說範圍）。
 * 音樂段比別的時間欄寬鬆：「5.1」「5 1」「5–1」「5-1 &」都可以，只打「5」就是 5-1（U15）。
 */
export function readStart(segment: Segment, text: string): ReadResult<number> {
	return segment.kind === 'music' ? readMusicStart(segment, text) : readChantStart(segment, text);
}

/** 開始的八拍和拍中間可以寫的：「.」、空白、各種破折號（半形、en、em、減號…），連著好幾個也算一個。 */
const START_SEPARATOR = /[\s.\-‐-―−﹘﹣]+/g;
/** 開始的寫法（分隔已經換成「-」）：八拍，或八拍-拍，拍後面可以加 &。 */
const START_TEXT = /^(\d+)(?:-(\d+)(&?))?$/;

function readMusicStart(segment: Segment, text: string): ReadResult<number> {
	const t = halfWidth(text).trim().replace(/\s+&/, '&').replace(START_SEPARATOR, '-');
	const m = START_TEXT.exec(t);
	// 大到算不準的八拍也算看不懂
	if (!m || !Number.isSafeInteger(Number(m[1]))) return startBlocked({ code: 'time_start_unreadable_music' });
	const eight = Number(m[1]);
	const beat = m[2] === undefined ? 1 : Number(m[2]);
	if (eight < 1) return startBlocked({ code: 'time_start_eight_from_one' });
	if (beat < 1 || beat > 8) return startBlocked({ code: 'time_start_beat_range' });
	const at = ((eight - 1) * 8 + beat - 1) * 2 + (m[3] ? 1 : 0);
	if (at >= units(segment)) return startBlocked({ code: 'time_start_outside', at: atText(segment, at), size: sizeWhy(segment) });
	return { kind: 'ok', value: at };
}

/** 口號段的開始：秒數取到最近的 0.1 秒。打的秒數到段尾就是在段外；在段裡、取完才到段尾是離段尾太近（U82）。 */
function readChantStart(segment: Segment, text: string): ReadResult<number> {
	const raw = readNumber(text, {});
	if (raw.kind === 'blocked' || !Number.isFinite(raw.value)) return startBlocked({ code: 'time_start_unreadable_chant' });
	if (raw.value >= units(segment) / 10) return startBlocked({ code: 'time_start_outside', at: secondsWhy(String(raw.value)), size: sizeWhy(segment) });
	const at = readScaled(text, 10)!;
	if (at >= units(segment)) return startBlocked({ code: 'time_start_near_end' });
	return { kind: 'ok', value: at };
}

const startBlocked = (why: Why): ReadResult<number> => ({ kind: 'blocked', ...said(why) });

/** 八拍寫法「3-5&」：第幾個八拍、第幾拍、有沒有半拍。 */
const EIGHT_TEXT = /^(\d+)-([1-8])(&?)$/;

/** atText 的反向：教練打的時間點 → 段內整數時間；看不懂是 null。不檢查有沒有超出段（指令會擋）。 */
function parseAt(segment: Segment, text: string): number | null {
	if (segment.kind === 'chant') return readScaled(text, 10);
	const m = EIGHT_TEXT.exec(halfWidth(text).trim());
	if (!m || Number(m[1]) < 1) return null;
	return ((Number(m[1]) - 1) * 8 + Number(m[2]) - 1) * 2 + (m[3] ? 1 : 0);
}

/**
 * 出發和到達這類時間點的文字：在 homeSegmentId 那一段裡只寫段內時間（「2-5」、口號段「12.3」），
 * 在別的段前面加段名，跟上方列一樣（「口號 1 12.3」）。
 */
export function timeText(flow: Flow, homeSegmentId: string, p: TimePosition): string {
	const why = timeInputWhy(flow, homeSegmentId, p);
	return typeof why === 'string' ? why : zh(why);
}

/** 時間點帶單位，給別的原因包進去：「2-5」、「12.3 秒」、「口號 1 12.3 秒」。沒有這一段是 ''。 */
export function timeWhy(flow: Flow, homeSegmentId: string, p: TimePosition): string | Why {
	const span = segmentSpans(flow).find((s) => s.segment.id === p.segmentId);
	if (!span) return '';
	const at = atWhy(span.segment, p.at);
	return p.segmentId === homeSegmentId ? at : { code: 'time_in_segment', segment: labelWhy(span), at };
}

/** timeText 給畫面照語言寫（填進打時間的格子，readTime 讀得回來）：「2-5」、「12.3」、「口號 1 12.3」。沒有這一段是 ''。 */
export function timeInputWhy(flow: Flow, homeSegmentId: string, p: TimePosition): string | Why {
	const span = segmentSpans(flow).find((s) => s.segment.id === p.segmentId);
	if (!span) return '';
	const at = atText(span.segment, p.at);
	return p.segmentId === homeSegmentId ? at : inSegmentWhy(span, at);
}

/** 用 timeText 寫法打時間的欄位：走位的出發、到達，站位小編輯的站位時間。 */
export type TimeField = '出發' | '到達' | '站位時間' | '時間';

/**
 * 出發、到達、站位時間：timeText 的反向。只有段內時間就是 homeSegmentId 那一段；
 * 前面有段名（可以帶上方列的「秒」）就是那一段。寫法不對、沒有這一段都算看不懂，原因寫出是哪一格（field）。
 * 不檢查有沒有超出段（指令會擋）。
 */
export function readTime(flow: Flow, homeSegmentId: string, text: string, field: TimeField): ReadResult<TimePosition> {
	const { here: example, other } = timeExamples(flow, homeSegmentId);
	const why: Why = other
		? { code: 'time_unreadable_other', field: { code: FIELD_CODE[field] }, example, other }
		: { code: 'time_unreadable', field: { code: FIELD_CODE[field] }, example };
	return readOr(parseTime(flow, homeSegmentId, text), why);
}

/** 打時間的欄位的名字（原因裡說是哪一格）。 */
const FIELD_CODE: Record<TimeField, WhyCode> = {
	出發: 'time_field_depart',
	到達: 'time_field_arrive',
	站位時間: 'time_field_formation',
	時間: 'time_field_time'
};

/**
 * 打時間的例子，照這支流程真的有的段：here 是 homeSegmentId 那一段的段內時間，other 是別的段加段名
 * （先找另一種段，沒有就找同種的別段；只有一段時是 ''）。例子都落在那一段裡面。
 */
export function timeExamples(flow: Flow, homeSegmentId: string): { here: string; other: string | Why } {
	const spans = segmentSpans(flow);
	const home = spans.find((s) => s.segment.id === homeSegmentId);
	if (!home) return { here: '', other: '' };
	const rest = spans.filter((s) => s !== home);
	const span = rest.find((s) => s.segment.kind !== home.segment.kind) ?? rest[0];
	return { here: exampleAt(home.segment), other: span ? inSegmentWhy(span, exampleAt(span.segment)) : '' };
}

/** 段名加段內時間：「口號 1 12.3」（打時間的例子）、「口號 1 12.3 秒」（上方列）。段名照畫面的語言，parseTime 每種語言的段名都認得。 */
const inSegmentWhy = (span: SegmentSpan, at: string | Why): Why => ({ code: 'time_in_segment', segment: labelWhy(span), at });

/** 一段裡的例子：音樂段「2-5」、口號段「12.3」，段太短就取一半的地方。 */
function exampleAt(segment: Segment): string {
	const preferred = segment.kind === 'music' ? 24 : 123;
	return atText(segment, Math.min(preferred, Math.floor(units(segment) / 2)));
}

/**
 * 手機點時間打字跳過去：readTime 的寫法，只有段內時間就是播放頭（sec）所在那一段。
 * 看得懂就是那一刻的全域秒數；看不懂、超出那一段都擋下來說原因。
 */
export function readJump(flow: Flow, sec: number, text: string): ReadResult<number> {
	const here = toPosition(flow, sec);
	if (!here) return { kind: 'blocked', ...said({ code: 'time_no_segments' }) };
	let read = readTime(flow, here.segmentId, text, '時間');
	// 在口號段打了八拍寫法（沒加段名）：只有一個音樂段就是那一段；好幾個就說要加段名。
	const spans = segmentSpans(flow);
	const musics = spans.filter((s) => s.segment.kind === 'music');
	const homeSpan = spans.find((s) => s.segment.id === here.segmentId)!;
	if (read.kind !== 'ok' && homeSpan.segment.kind === 'chant' && musics.length && EIGHT_TEXT.test(halfWidth(text).trim())) {
		const at = halfWidth(text).trim();
		if (musics.length > 1) {
			return { kind: 'blocked', ...said({ code: 'time_jump_chant', segment: labelWhy(homeSpan), example: inSegmentWhy(musics[0], at) }) };
		}
		read = readTime(flow, here.segmentId, `${musics[0].label} ${at}`, '時間');
	}
	if (read.kind !== 'ok') return read;
	const span = segmentSpans(flow).find((s) => s.segment.id === read.value.segmentId)!;
	const { segment } = span;
	if (read.value.at < 0) return { kind: 'blocked', ...said({ code: 'time_negative' }) };
	if (read.value.at < units(segment)) return { kind: 'ok', value: toSeconds(flow, read.value) };
	return { kind: 'blocked', ...said({ code: 'time_segment_only', segment: labelWhy(span), size: sizeWhy(segment) }) };
}

/** 一段有多長，給別的原因包進去：音樂段「4 個八拍」（最後一個不滿也算一個），口號段「10.0 秒」。 */
export function sizeWhy(segment: Segment): Why {
	return segment.kind === 'music'
		? eightsWhy(Math.ceil(segment.halfBeats / HALF_BEATS_PER_EIGHT))
		: secondsWhy(lengthText(segment, segment.tenths));
}

/** 「n 個八拍」給別的原因包進去（英文 1 個和好幾個分開寫）。 */
export function eightsWhy(n: number): Why {
	return { code: n === 1 ? 'time_eights_one' : 'time_eights', n };
}

/**
 * 段名（time_segment_music、time_segment_chant 每種語言的寫法，大小寫都可以）→ 哪種段。
 * 教練照畫面上的例子打，畫面是哪種語言就打哪種段名。
 */
const SEGMENT_NAMES: Record<string, Segment['kind']> = {
	音樂: 'music',
	music: 'music',
	音楽: 'music',
	口號: 'chant',
	cheer: 'chant',
	チア: 'chant'
};

/** 「段名 號碼 段內時間」，段名可以不寫；後面可以帶單位（「秒」或「s」）。 */
const TIME_TEXT = new RegExp(`^(?:(${Object.keys(SEGMENT_NAMES).join('|')})\\s*(\\d+)\\s+)?(.+?)\\s*(?:秒|s)?$`, 'i');

/** readTime 讀的那一步：看不懂或沒有這一段是 null。 */
function parseTime(flow: Flow, homeSegmentId: string, text: string): TimePosition | null {
	const m = TIME_TEXT.exec(halfWidth(text).trim());
	if (!m) return null;
	const spans = segmentSpans(flow);
	const span = m[1]
		? spans.find((s) => s.segment.kind === SEGMENT_NAMES[m[1].toLowerCase()] && s.n === Number(m[2]))
		: spans.find((s) => s.segment.id === homeSegmentId);
	if (!span) return null;
	const at = parseAt(span.segment, m[3]);
	return at === null ? null : { segmentId: span.segment.id, at };
}

/** 長度給教練看的樣子：音樂段幾拍（可以 .5），口號段幾秒（到 0.1）。 */
export function lengthText(segment: Segment, length: number): string {
	return segment.kind === 'music' ? String(length / 2) : (length / 10).toFixed(1);
}

/** 長度帶單位，給別的原因包進去：音樂段「4.5 拍」（英文 1 拍和好幾拍分開寫），口號段「3.0 秒」。 */
export function lengthWhy(segment: Segment, length: number): Why {
	if (segment.kind === 'chant') return secondsWhy(lengthText(segment, length));
	const n = length / HALF_BEATS_PER_BEAT;
	return { code: n === 1 ? 'time_length_beat_one' : 'time_length_beats', n };
}

/** 動作的長度：lengthText 的反向，拍數或秒數 → 半拍數或 0.1 秒數（取最近的）。負的照讀，交給指令擋下、說範圍。 */
export function readLength(segment: Segment, text: string): ReadResult<number> {
	return readOr(readScaled(text, segment.kind === 'music' ? 2 : 10), { code: 'time_length_unreadable' });
}

/** 數字（共用的 readNumber，全形當半形）乘上 scale 取最近的整數；空白、看不懂是 null。負的照算，交給指令擋下、說範圍。 */
function readScaled(text: string, scale: number): number | null {
	const read = readNumber(text, { scale, step: 1, round: true });
	// 大到變成 Infinity 的也算看不懂
	return read.kind === 'ok' && Number.isFinite(read.value) ? read.value : null;
}
