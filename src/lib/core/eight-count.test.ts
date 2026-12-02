import { describe, expect, it } from 'vitest';
import {
	addAction,
	addMembers,
	addSegment,
	createFlow,
	eightCountRows as rowsOf,
	eightCountView,
	nearbyEights as nearbyOf,
	nearestEightStart,
	formationNowWhy,
	memberNowWhy,
	clearPhaseBeats,
	addPhase,
	insertFormation,
	placeCue,
	renameFormation,
	setPositions,
	setWalks,
	updateAction,
	updateSegment,
	type EightCountRow,
	type Flow,
	type NewActionInput
} from './index';
import { flowOf, ratedSample } from '../test-flows';
import { ZH_TEXT, zh, type Why } from './why';

/** 給人看的字（代號）一層一層都寫成中文，比對照舊用中文。 */
function zhDeep<T>(value: T): T {
	if (Array.isArray(value)) return value.map(zhDeep) as T;
	if (value === null || typeof value !== 'object') return value;
	const code = (value as { code?: unknown }).code;
	if (typeof code === 'string' && code in ZH_TEXT) return zh(value as unknown as Why) as T;
	return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, zhDeep(v)])) as T;
}
const eightCountRows = (...args: Parameters<typeof rowsOf>) => zhDeep(rowsOf(...args));
const nearbyEights = (flow: Flow, memberId: string | null, sec: number, before: number, after: number, rows?: EightCountRow[]) =>
	zhDeep(nearbyOf(flow, memberId, sec, before, after, rows ?? rowsOf(flow, memberId, false)));
const formationNowText = (flow: Flow, sec: number) => zh(formationNowWhy(flow, sec));
const memberNowText = (...args: Parameters<typeof memberNowWhy>) => zhDeep(memberNowWhy(...args));

/** 音樂 1（150 BPM，一個八拍 3.2 秒；2 個整八拍 ＋ 4 拍）→ 口號 1（10 秒）；隊員 小A、小B、小C。 */
function sample(): Flow {
	let flow = flowOf(createFlow({ name: '測試', field: { strips: 9, layout: 'vertical' } }));
	flow = flowOf(
		addMembers(flow, [
			{ name: '小A', gender: 'F', globalRole: 'top' },
			{ name: '小B', gender: 'M', globalRole: 'base' },
			{ name: '小C', gender: 'M', globalRole: 'base' }
		])
	);
	flow = flowOf(addSegment(flow, 'music'));
	flow = flowOf(updateSegment(flow, 's1', { eights: 3, lastBeats: 4 }));
	flow = flowOf(addSegment(flow, 'chant'));
	flow = flowOf(updateSegment(flow, 's2', { seconds: 10 }));
	return flow;
}

const action = (overrides: Partial<NewActionInput>): NewActionInput => ({
	segmentId: 's1',
	category: 'stunt',
	name: 'Lib',
	start: 0,
	length: 16,
	note: '',
	members: [
		{ memberId: 'm1', role: '上層' },
		{ memberId: 'm2', role: '主底' }
	],
	...overrides
});

describe('放開進度條：對齊最近的八拍開頭', () => {
	it('音樂段對齊最近的八拍開頭；最後不滿一個八拍的也算一個', () => {
		// sample 的八拍從 0、3.2、6.4 秒開始，口號 1 從 8 秒開始
		expect(nearestEightStart(sample(), 1.5)).toBeCloseTo(0, 6);
		expect(nearestEightStart(sample(), 4)).toBeCloseTo(3.2, 6);
		expect(nearestEightStart(sample(), 5)).toBeCloseTo(6.4, 6);
		expect(nearestEightStart(sample(), 7)).toBeCloseTo(6.4, 6);
	});

	it('口號段整段算一個：放在口號段裡（快到結尾也是）回到口號段的開頭，不是每 5 秒一停、不跳到流程結尾', () => {
		expect(nearestEightStart(sample(), 13)).toBeCloseTo(8, 6);
		expect(nearestEightStart(sample(), 17.9)).toBeCloseTo(8, 6);
		expect(nearestEightStart(sample(), 18)).toBeCloseTo(8, 6);
	});

	it('口號段後面還有音樂段：口號段整段算一個八拍，放在段的後半離下一段的開頭比較近，就停在下一段的開頭', () => {
		// 口號 1 從 8 秒到 18 秒，後面接音樂 2（18 秒開始）
		const flow = flowOf(addSegment(sample(), 'music'));
		expect(nearestEightStart(flow, 12.9)).toBeCloseTo(8, 6);
		expect(nearestEightStart(flow, 16)).toBeCloseTo(18, 6);
	});
});

describe('八拍表的列：全隊', () => {
	it('音樂段一個八拍一列，寫段、第幾個八拍、開始秒數；最後不滿一個八拍也算一列', () => {
		// 每個八拍都有動作開始，才不會合起來
		let flow = sample();
		for (const start of [0, 16, 32]) flow = flowOf(addAction(flow, action({ start, length: 8 })));
		const rows = eightCountRows(flow, null).filter((r) => r.segmentLabel === '音樂 1');
		expect(rows.map((r) => [r.segmentLabel, r.eight, r.eightText, r.startSec])).toEqual([
			['音樂 1', 1, '1', 0],
			['音樂 1', 2, '2', expect.closeTo(3.2, 6)],
			['音樂 1', 3, '3', expect.closeTo(6.4, 6)]
		]);
	});

	it('連著沒有新動作的八拍合成一列，寫成範圍「2–3」，時間從第一個八拍開始算到最後一個結束', () => {
		// 第 1 個八拍有開頭那張站位；第 2、3 個八拍什麼都沒有（第 3 個只有 4 拍）
		const rows = eightCountRows(sample(), null).filter((r) => r.segmentLabel === '音樂 1');
		expect(rows.map((r) => [r.eight, r.lastEight, r.eightText])).toEqual([
			[1, 1, '1'],
			[2, 3, '2–3']
		]);
		expect(rows[1].startSec).toBeCloseTo(3.2, 6);
		expect(rows[1].durationSec).toBeCloseTo(3.2 + 1.6, 6);
	});

	it('中間有新動作的八拍把空的八拍分開；只有動作延續的八拍也算空的，延續的動作一樣才合起來', () => {
		let flow = flowOf(updateSegment(sample(), 's1', { eights: 8, lastBeats: 8 }));
		// 1-1 開始、長 3 個八拍的舞蹈（沒有拍點），5-1 開始一個跳躍
		flow = flowOf(addAction(flow, action({ category: 'dance', start: 0, length: 48 })));
		flow = flowOf(addAction(flow, action({ category: 'jump', start: 64, length: 4 })));
		const rows = eightCountRows(flow, null).filter((r) => r.segmentLabel === '音樂 1');
		expect(rows.map((r) => [r.eightText, r.continuing])).toEqual([
			['1', []],
			['2–3', ['Lib']],
			['4', []],
			['5', []],
			['6–8', []]
		]);
	});

	it('名字存成大類名稱（舞蹈叫「舞蹈」）的動作：延續的列送大類的代號，英文畫面才不會留中文', () => {
		let flow = flowOf(updateSegment(sample(), 's1', { eights: 8, lastBeats: 8 }));
		flow = flowOf(addAction(flow, action({ category: 'dance', name: '舞蹈', start: 0, length: 32 })));
		const rows = rowsOf(flow, null, false).filter((r) => r.eight === 2);
		expect(rows.map((r) => r.continuing)).toEqual([[{ code: 'category_dance' }]]);
	});

	it('有拍點、環節延續過來的八拍不算空的', () => {
		let flow = flowOf(addAction(sample(), action({ start: 0, length: 32 })));
		flow = flowOf(placeCue(flow, 'x1', { kind: 'count', at: 14, len: 4, word: 'down' }));
		expect(eightCountRows(flow, null).map((r) => r.eightText)).toEqual(['1', '2', '3', '整段 10.0 秒']);
	});

	it('口號段的八拍欄寫「整段 N 秒」', () => {
		const chant = eightCountRows(sample(), null).find((r) => r.segmentLabel === '口號 1')!;
		expect(chant.eightText).toBe('整段 10.0 秒');
		expect(chant.lastEight).toBeNull();
	});

	it('每列寫這個八拍開始的動作：大類、名稱、人和任務角色', () => {
		let flow = sample();
		flow = flowOf(addAction(flow, action({ length: 40 })));
		flow = flowOf(
			addAction(flow, action({ category: 'jump', name: '', start: 16, length: 4, members: [{ memberId: 'm3', role: null }] }))
		);
		const [first, second, third] = eightCountRows(flow, null);
		expect(third.eightText).toBe('3');
		expect(first.actions).toEqual([
			{
				at: '1-1 到 3-4・20 拍',
				category: 'stunt',
				name: 'Lib',
				members: [
					{ memberId: 'm1', name: '小A', role: '上層' },
					{ memberId: 'm2', name: '小B', role: '主底' }
				],
				who: '小A（上層）、小B（主底）',
				note: ''
			}
		]);
		expect(second.actions).toEqual([
			{
				at: '2-1 到 2-2・2 拍',
				category: 'jump',
				name: '',
				members: [{ memberId: 'm3', name: '小C', role: null }],
				who: '小C',
				note: ''
			}
		]);
		// 動作只寫在開始的那一列，後面延續的八拍寫「繼續」
		expect(third.actions).toEqual([]);
		expect([first.continuing, second.continuing, third.continuing]).toEqual([[], ['Lib'], ['Lib']]);
		expect(first.actions[0].who).toBe('小A（上層）、小B（主底）');
	});

	it('全隊都在的動作寫「全隊 N 人」，只列任務角色跟全局角色不一樣的人；個人表只寫他的角色，不寫名字（U28）', () => {
		// 小A 全局上層、小B 小C 全局底層
		const everyone = [
			{ memberId: 'm1', role: '上層' },
			{ memberId: 'm2', role: '主底' },
			{ memberId: 'm3', role: null }
		];
		const flow = flowOf(addAction(sample(), action({ category: 'dance', name: '開場', members: everyone })));
		expect(eightCountRows(flow, null)[0].actions[0].who).toBe('全隊 3 人：小B（主底）');
		expect(eightCountRows(flow, 'm2')[0].actions[0].who).toBe('主底');
		expect(eightCountRows(flow, 'm3')[0].actions[0].who).toBe('');
		const plain = everyone.map((m) => ({ ...m, role: null }));
		const noRoles = flowOf(addAction(sample(), action({ category: 'dance', name: '開場', members: plain })));
		expect(eightCountRows(noRoles, null)[0].actions[0].who).toBe('全隊 3 人');
		// 技巧照全局角色填的底層、上層不列；上層的人當底層要列
		const stunt = [
			{ memberId: 'm1', role: '底層' },
			{ memberId: 'm2', role: '底層' },
			{ memberId: 'm3', role: '上層' }
		];
		const swapped = flowOf(addAction(sample(), action({ members: stunt })));
		expect(eightCountRows(swapped, null)[0].actions[0].who).toBe('全隊 3 人：小A（底層）、小C（上層）');
		// 全隊騰翻：每個人都是預設的「騰翻」，不列
		const tumble = everyone.map((m) => ({ ...m, role: '騰翻' }));
		const tumbling = flowOf(addAction(sample(), action({ category: 'tumbling', name: '後空', members: tumble })));
		expect(eightCountRows(tumbling, null)[0].actions[0].who).toBe('全隊 3 人');
	});

	it('動作的時間跟拍點小窗一樣寫「八拍-拍」和幾拍，從半拍開始的結束拍也在 & 上', () => {
		// 第 2 個八拍的第 3 拍後半拍：(8 + 2) × 2 + 1 = 21 個半拍
		let flow = flowOf(addAction(sample(), action({ start: 21, length: 2 })));
		flow = flowOf(addAction(flow, action({ start: 23, length: 8 })));
		flow = flowOf(addAction(flow, action({ start: 33, length: 1 })));
		const rows = eightCountRows(flow, null);
		expect(rows[1].actions.map((a) => a.at)).toEqual(['2-3&・1 拍', '2-4& 到 2-7&・4 拍']);
		expect(rows[2].actions.map((a) => a.at)).toEqual(['3-1&・0.5 拍']);
	});

	it('口號段整段一列，寫秒數；口號段的動作寫「段內」秒數：從幾秒到幾秒和長度，跟開始那欄的流程秒數分得出來（U101）', () => {
		const flow = flowOf(
			addAction(sample(), action({ segmentId: 's2', category: 'other', name: '口號', start: 23, length: 20 }))
		);
		const chant = eightCountRows(flow, null).filter((r) => r.segmentLabel === '口號 1');
		expect(chant).toHaveLength(1);
		expect(chant[0]).toMatchObject({ eight: null, startSec: expect.closeTo(8, 6), durationSec: expect.closeTo(10, 6) });
		expect(chant[0].actions.map((a) => a.at)).toEqual(['段內 2.3 到 4.3 秒・2.0 秒']);
	});
});

describe('八拍表的列：一個隊員', () => {
	it('只列他參加的動作，人只有他自己，寫他的任務角色；每個八拍的列照樣都有', () => {
		let flow = sample();
		flow = flowOf(addAction(flow, action({ length: 8 })));
		flow = flowOf(
			addAction(flow, action({ category: 'toss', name: '拋', start: 16, members: [{ memberId: 'm3', role: '後保' }] }))
		);
		const mine = eightCountRows(flow, 'm2');
		// 他沒有新動作的八拍合成一列
		expect(mine.map((r) => [r.segmentLabel, r.eightText])).toEqual([
			['音樂 1', '1'],
			['音樂 1', '2–3'],
			['口號 1', '整段 10.0 秒']
		]);
		expect(mine[0].actions).toEqual([
			{
				at: '1-1 到 1-4・4 拍',
				category: 'stunt',
				name: 'Lib',
				members: [{ memberId: 'm2', name: '小B', role: '主底' }],
				who: '主底',
				note: ''
			}
		]);
		expect(mine[1].actions).toEqual([]);
		expect(eightCountRows(flow, 'm3')[1].actions.map((a) => a.members)).toEqual([
			[{ memberId: 'm3', name: '小C', role: '後保' }]
		]);
	});
});

describe('八拍表的列：站位', () => {
	it('有站位開始的列附站位（第幾張、在哪一拍、每個人的位置）；其他列沒有', () => {
		let flow = sample();
		// 第 2 個八拍的第 5 拍（3.2 + 4 × 0.4 = 4.8 秒）和口號段 2.5 秒（8 + 2.5 秒）插站位
		flow = flowOf(insertFormation(flow, 4.8));
		flow = flowOf(setPositions(flow, flow.formations[1].id, { m1: [1, 2] }));
		flow = flowOf(insertFormation(flow, 10.5));
		const rows = eightCountRows(flow, null);
		expect(rows.map((r) => r.formations.map((f) => [f.number, f.at, f.caption]))).toEqual([
			[[1, '1-1', '站位 1・1-1']],
			[[2, '2-5', '站位 2・2-5（1-5 出發）']],
			[],
			[[3, '2.5 秒', '站位 3・2.5 秒']]
		]);
		expect(rows[1].formations[0].pos.m1).toEqual([1, 2]);
	});

	it('站位有名稱就帶上', () => {
		let flow = flowOf(insertFormation(sample(), 4.8));
		flow = flowOf(renameFormation(flow, flow.formations[1].id, '金字塔'));
		const rows = eightCountRows(flow, null);
		expect(rows[1].formations[0].name).toBe('金字塔');
		expect(rows[1].formations[0].caption).toBe('站位 2 金字塔・2-5');
		expect(rows[0].formations[0].name).toBeUndefined();
	});

	it('站位在半拍上寫「2-3&」', () => {
		// 第 2 個八拍的第 3 拍後半拍：3.2 + 2.5 × 0.4 = 4.2 秒
		const flow = flowOf(insertFormation(sample(), 4.2));
		expect(eightCountRows(flow, null)[1].formations[0].caption).toBe('站位 2・2-3&');
	});
});

describe('八拍表的列：走位', () => {
	it('一個隊員每走位一次，在出發那一拍所在的列寫「出發 → 站位 N（幾拍到達）」；全隊和沒動的人不寫', () => {
		let flow = sample();
		// 第 3 個八拍開頭（6.4 秒）插站位 2，小A 換位置；預設往前一個八拍出發（2-1）
		flow = flowOf(insertFormation(flow, 6.4));
		flow = flowOf(setPositions(flow, flow.formations[1].id, { m1: [1, 2] }));
		expect(eightCountRows(flow, 'm1').map((r) => r.walks)).toEqual([
			[],
			['2-1 出發 → 站位 2（3-1 到達）'],
			[],
			[]
		]);
		expect(eightCountRows(flow, 'm2').map((r) => r.walks)).toEqual([[], [], [], []]);
	});

	it('全隊表：有人出發、走到一半或到達的八拍寫「有人走位到站位 N」，不跟空的八拍合起來；到達那列已經有那張站位就不再寫（B05）', () => {
		let flow = flowOf(updateSegment(sample(), 's1', { eights: 8, lastBeats: 8 }));
		// 第 5 個八拍開頭（12.8 秒）插站位 2，小A 換位置：預設 4-1 出發、5-1 到達
		flow = flowOf(insertFormation(flow, 12.8));
		flow = flowOf(setPositions(flow, flow.formations[1].id, { m1: [1, 2] }));
		const rows = () => eightCountRows(flow, null).filter((r) => r.segmentLabel === '音樂 1');
		expect(rows().map((r) => [r.eightText, r.walks])).toEqual([
			['1', []],
			['2–3', []],
			['4', ['有人走位到站位 2']],
			['5', []],
			['6–8', []]
		]);
		// 小A 自己設 2-1 出發、3-5 到達：出發、到達的八拍都寫，第 4 個八拍沒人在走，照舊是空的
		const b = flow.formations[1].id;
		flow = flowOf(setWalks(flow, b, { m1: { depart: { segmentId: 's1', at: 16 }, arrive: { segmentId: 's1', at: 40 } } }));
		expect(rows().map((r) => [r.eightText, r.walks])).toEqual([
			['1', []],
			['2', ['有人走位到站位 2']],
			['3', ['有人走位到站位 2']],
			['4', []],
			['5', []],
			['6–8', []]
		]);
		// 2-1 出發、4-5 到達：中間第 3 個八拍整個在走，也寫
		flow = flowOf(setWalks(flow, b, { m1: { depart: { segmentId: 's1', at: 16 }, arrive: { segmentId: 's1', at: 56 } } }));
		expect(rows().map((r) => r.eightText)).toEqual(['1', '2', '3', '4', '5', '6–8']);
		expect(rows()[2].walks).toEqual(['有人走位到站位 2']);
	});

	it('全隊表：全隊都在同一個八拍出發寫「全隊出發 → 站位 N」', () => {
		let flow = flowOf(updateSegment(sample(), 's1', { eights: 8, lastBeats: 8 }));
		flow = flowOf(insertFormation(flow, 12.8));
		flow = flowOf(setPositions(flow, flow.formations[1].id, { m1: [1, 2], m2: [2, 2], m3: [3, 2] }));
		const fourth = eightCountRows(flow, null).find((r) => r.eight === 4)!;
		expect(fourth.walks).toEqual(['全隊出發 → 站位 2']);
	});

	it('到達在別的段時，時間前面加段名；口號段寫秒', () => {
		let flow = sample();
		flow = flowOf(insertFormation(flow, 6.4));
		// 口號段 2.5 秒插站位 3，小A 換位置；B 在口號段就整段走（從站位 2 出發）
		flow = flowOf(insertFormation(flow, 10.5));
		flow = flowOf(setPositions(flow, flow.formations[2].id, { m1: [1, 2] }));
		expect(eightCountRows(flow, 'm1').map((r) => r.walks)).toEqual([
			[],
			[],
			['3-1 出發 → 站位 3（口號 1 2.5 秒 到達）'],
			[]
		]);
	});

	it('站位的說明寫走位的出發時間；大家出發不一樣時寫最早的，個人表寫他自己的；沒人走的不寫', () => {
		let flow = sample();
		// 第 3 個八拍開頭（3-1）插站位 2，小A、小B 換位置；預設往前一個八拍出發（2-1），小B 自己設 2-5 出發
		flow = flowOf(insertFormation(flow, 6.4));
		const b = flow.formations[1].id;
		flow = flowOf(setPositions(flow, b, { m1: [1, 2], m2: [2, 2] }));
		const caption = (memberId: string | null) =>
			eightCountRows(flow, memberId).flatMap((r) => r.formations.map((f) => f.caption));
		expect(caption(null)).toEqual(['站位 1・1-1', '站位 2・3-1（2-1 出發）']);
		flow = flowOf(setWalks(flow, b, { m2: { depart: { segmentId: 's1', at: 24 }, arrive: { segmentId: 's1', at: 32 } } }));
		expect(caption(null)).toEqual(['站位 1・1-1', '站位 2・3-1（最早 2-1 出發）']);
		expect(caption('m2')).toEqual(['站位 1・1-1', '站位 2・3-1（2-5 出發）']);
		expect(caption('m3')).toEqual(['站位 1・1-1', '站位 2・3-1']);
	});

	it('同一列也有他的動作時，動作和走位都寫', () => {
		let flow = sample();
		flow = flowOf(addAction(flow, action({ start: 16, length: 8 })));
		flow = flowOf(insertFormation(flow, 6.4));
		flow = flowOf(setPositions(flow, flow.formations[1].id, { m1: [1, 2] }));
		const row = eightCountRows(flow, 'm1')[1];
		expect(row.actions.map((a) => a.name)).toEqual(['Lib']);
		expect(row.walks).toEqual(['2-1 出發 → 站位 2（3-1 到達）']);
	});
});

describe('八拍表的列：拍點', () => {
	/** 第 2 個八拍的 Cradle（小A 上層、小B 主底）：2-5 下手、2-6 down、2-7 up、2-8 上層 high V。 */
	function cradle(): Flow {
		let flow = flowOf(addAction(sample(), action({ name: 'Cradle', start: 16, length: 16 })));
		flow = flowOf(placeCue(flow, 'x1', { kind: 'step', at: 8, len: 2, word: '下手' }));
		flow = flowOf(placeCue(flow, 'x1', { kind: 'count', at: 10, len: 2, word: 'down' }));
		flow = flowOf(placeCue(flow, 'x1', { kind: 'count', at: 12, len: 2, word: 'up' }));
		return flowOf(placeCue(flow, 'x1', { kind: 'motion', at: 14, len: 2, word: 'high V', who: { role: '上層' } }));
	}

	it('有拍點的動作在它那一列多一排：動作名字，每個拍點寫第幾格到第幾格、字和給誰', () => {
		const rows = eightCountRows(cradle(), null);
		expect(rows[1].cues).toEqual([
			{
				category: 'stunt',
				name: 'Cradle',
				cues: [
					{ kind: 'step', from: 5, to: 5, start: 8, end: 10, span: '2-5・1 拍', lead: '', continued: false, word: '下手', who: null },
					{ kind: 'count', from: 6, to: 6, start: 10, end: 12, span: '2-6・1 拍', lead: '', continued: false, word: 'down', who: null },
					{ kind: 'count', from: 7, to: 7, start: 12, end: 14, span: '2-7・1 拍', lead: '', continued: false, word: 'up', who: null },
					{ kind: 'motion', from: 8, to: 8, start: 14, end: 16, span: '2-8・1 拍', lead: '', continued: false, word: 'high V', who: '上層' }
				],
				phases: []
			}
		]);
		expect(rows[0].cues).toEqual([]);
	});

	it('跨到下一列的拍點，兩列各畫自己那一段、都寫整個拍點的時間；字只寫在開始那一列', () => {
		// 1-5 開始的動作，down 從 1-7 佔 4 拍到 2-2
		let flow = flowOf(addAction(sample(), action({ start: 8, length: 16 })));
		flow = flowOf(placeCue(flow, 'x1', { kind: 'count', at: 4, len: 8, word: 'down' }));
		const rows = eightCountRows(flow, null);
		const span = '1-7 到 2-2・4 拍';
		expect(rows[0].cues[0].cues).toEqual([
			{ kind: 'count', from: 7, to: 8, start: 12, end: 16, span, lead: '', continued: false, word: 'down', who: null }
		]);
		expect(rows[1].cues).toEqual([
			{
				category: 'stunt',
				name: 'Lib',
				cues: [{ kind: 'count', from: 1, to: 2, start: 0, end: 4, span, lead: '', continued: true, word: 'down', who: null }],
				phases: []
			}
		]);
		// 動作名字還是只在開始那一列的動作欄
		expect(rows[1].actions).toEqual([]);
	});

	it('動作被拖半拍、拍點落在 & 上時，碰到的格子都算', () => {
		let flow = flowOf(addAction(sample(), action({ start: 0, length: 16 })));
		flow = flowOf(placeCue(flow, 'x1', { kind: 'step', at: 2, len: 4, word: '下手' }));
		flow = { ...flow, actions: flow.actions.map((a) => ({ ...a, start: 1 })) };
		// 下手從 1-2& 佔 2 拍：格子佔 2 到 4，結束拍跟拍點小窗一樣寫 1-3&
		expect(eightCountRows(flow, null)[0].cues[0].cues).toEqual([
			{ kind: 'step', from: 2, to: 4, start: 3, end: 7, span: '1-2& 到 1-3&・2 拍', lead: '1-2&', continued: false, word: '下手', who: null }
		]);
	});

	it('從「&」開始的拍點，開始那一列在字前面寫「1-1&」；跨到下一列的那一段不再寫', () => {
		let flow = flowOf(addAction(sample(), action({ start: 0, length: 32 })));
		flow = flowOf(placeCue(flow, 'x1', { kind: 'count', at: 0, len: 2, word: 'down' }));
		flow = flowOf(placeCue(flow, 'x1', { kind: 'count', at: 14, len: 2, word: 'up' }));
		flow = { ...flow, actions: flow.actions.map((a) => ({ ...a, start: 1 })) };
		const rows = eightCountRows(flow, null);
		expect(rows[0].cues[0].cues.map((c) => [c.word, c.span, c.lead])).toEqual([
			['down', '1-1&・1 拍', '1-1&'],
			['up', '1-8&・1 拍', '1-8&']
		]);
		expect(rows[1].cues[0].cues.map((c) => [c.word, c.span, c.lead, c.continued])).toEqual([['up', '1-8&・1 拍', '', true]]);
	});

	it('全隊表給隊員的寫他的名字；個人表只列給他的拍點，不寫給誰', () => {
		let flow = cradle();
		flow = flowOf(placeCue(flow, 'x1', { kind: 'step', at: 0, len: 2, word: '放', who: { member: 'm2' } }));
		expect(eightCountRows(flow, null)[1].cues[0].cues.map((c) => [c.word, c.who])).toEqual([
			['放', '小B'],
			['下手', null],
			['down', null],
			['up', null],
			['high V', '上層']
		]);
		const words = (memberId: string) =>
			eightCountRows(flow, memberId)[1].cues.flatMap((l) => l.cues.map((c) => [c.word, c.who]));
		expect(words('m1')).toEqual([
			['下手', null],
			['down', null],
			['up', null],
			['high V', null]
		]);
		expect(words('m2')).toEqual([
			['放', null],
			['下手', null],
			['down', null],
			['up', null]
		]);
		// 不在動作裡的人沒有這一排
		expect(eightCountRows(flow, 'm3')[1].cues).toEqual([]);
	});

	it('沒有拍點的動作不多一排，列跟原本一樣', () => {
		const flow = flowOf(addAction(sample(), action({ start: 16, length: 8 })));
		expect(eightCountRows(flow, null).map((r) => r.cues)).toEqual([[], [], [], []]);
		expect(eightCountRows(flow, 'm1').map((r) => r.cues)).toEqual([[], [], [], []]);
	});
});

describe('八拍表的列：環節', () => {
	/**
	 * 1-5 開始的 Lib（小A 上層、小B 主底，到 2-4），環節：
	 * p1 上法「延伸」1-5 到 1-6、p2 中段 1-7 到 2-2（跨列）、p3 下法（標了 2-3 到 2-4 再清掉，沒標拍）。1-8 有一個 down。
	 */
	function phased(): Flow {
		let flow = flowOf(addAction(sample(), action({ start: 8, length: 16 })));
		flow = flowOf(addPhase(flow, 'x1', { kind: 'load', name: '延伸', beats: { at: 0, len: 4 } }));
		flow = flowOf(addPhase(flow, 'x1', { kind: 'hold', name: '', beats: { at: 4, len: 8 } }));
		flow = flowOf(addPhase(flow, 'x1', { kind: 'dismount', name: '', beats: { at: 12, len: 4 } }));
		flow = flowOf(clearPhaseBeats(flow, 'x1', 12, 16));
		return flowOf(placeCue(flow, 'x1', { kind: 'count', at: 6, len: 2, word: 'down' }));
	}

	it('有標拍環節的動作，那一排多寫環節：種類和名字、第幾格到第幾格、顏色', () => {
		const [first] = eightCountRows(phased(), null);
		expect(first.cues).toEqual([
			{
				category: 'stunt',
				name: 'Lib',
				cues: [{ kind: 'count', from: 8, to: 8, start: 14, end: 16, span: '1-8・1 拍', lead: '', continued: false, word: 'down', who: null }],
				phases: [
					{ label: '上法 延伸', from: 5, to: 6, color: '#00796b', row: 0 },
					{ label: '中段', from: 7, to: 8, color: '#475569', row: 0 }
				]
			}
		]);
	});

	it('跨到下一列的環節兩列各畫自己那一段，名字兩列都寫；那一列沒拍點也有這一排', () => {
		const second = eightCountRows(phased(), null)[1];
		expect(second.cues).toEqual([
			{
				category: 'stunt',
				name: 'Lib',
				cues: [],
				phases: [{ label: '中段', from: 1, to: 2, color: '#475569', row: 0 }]
			}
		]);
	});

	it('動作拖到半拍上：相鄰的環節各佔自己的格子，不疊在一起', () => {
		let flow = flowOf(addAction(sample(), action({ start: 8, length: 16 })));
		flow = flowOf(addPhase(flow, 'x1', { kind: 'load', name: '', beats: { at: 0, len: 2 } }));
		flow = flowOf(addPhase(flow, 'x1', { kind: 'hold', name: '', beats: { at: 2, len: 2 } }));
		flow = flowOf(updateAction(flow, 'x1', { start: 9 }));
		const [first] = eightCountRows(flow, null);
		expect(first.cues[0].phases.map((p) => [p.from, p.to])).toEqual([
			[6, 6],
			[7, 7]
		]);
	});

	it('沒標拍的環節不印；只有沒標拍的環節、也沒拍點的動作不多一排', () => {
		const rows = eightCountRows(phased(), null);
		expect(rows.flatMap((r) => r.cues.flatMap((l) => l.phases.map((p) => p.label)))).not.toContain('下法');
		let flow = flowOf(addAction(sample(), action({ start: 16, length: 8 })));
		flow = flowOf(addPhase(flow, 'x1', { kind: 'load', name: '', beats: { at: 0, len: 8 } }));
		flow = flowOf(clearPhaseBeats(flow, 'x1', 0, 8));
		expect(eightCountRows(flow, null).map((r) => r.cues)).toEqual([[], [], [], []]);
	});

	it('金字塔疊著的環節在不同排，跨列的每一列都在同一排；沒疊的都是第 0 排', () => {
		// 1-5 開始的金字塔：上法「第一個」1-5 到 1-6、中段「第一個」1-7 到 2-4、上法「第二個」1-7 到 2-2（疊在中段上）
		let flow = flowOf(addAction(sample(), action({ start: 8, length: 16 })));
		flow = flowOf(updateAction(flow, 'x1', { category: 'pyramid' }));
		flow = flowOf(addPhase(flow, 'x1', { kind: 'load', name: '第一個', beats: { at: 0, len: 4 } }));
		flow = flowOf(addPhase(flow, 'x1', { kind: 'hold', name: '第一個', beats: { at: 4, len: 12 } }));
		flow = flowOf(addPhase(flow, 'x1', { kind: 'load', name: '第二個', beats: { at: 4, len: 8 } }));
		const rows = eightCountRows(flow, null);
		const placed = (i: number) => rows[i].cues[0].phases.map((p) => [p.label, p.from, p.to, p.row]);
		expect(placed(0)).toEqual([
			['上法 第一個', 5, 6, 0],
			['中段 第一個', 7, 8, 0],
			['上法 第二個', 7, 8, 1]
		]);
		expect(placed(1)).toEqual([
			['中段 第一個', 1, 4, 0],
			['上法 第二個', 1, 2, 1]
		]);
		expect(eightCountRows(phased(), null)[0].cues[0].phases.map((p) => p.row)).toEqual([0, 0]);
	});

	it('個人表也印環節（環節不分給誰）；不在動作裡的人沒有', () => {
		const labels = (memberId: string) =>
			eightCountRows(phased(), memberId).map((r) => r.cues.flatMap((l) => l.phases.map((p) => p.label)));
		expect(labels('m2')).toEqual([['上法 延伸', '中段'], ['中段'], [], []]);
		expect(labels('m3')).toEqual([[], [], []]);
	});
});

describe('八拍表的小站位圖範圍', () => {
	it('同一張表的小站位圖用同一個範圍：所有站位裡有人的地方合起來', () => {
		let flow = flowOf(insertFormation(sample(), 6.4));
		flow = flowOf(setPositions(flow, flow.formations[0].id, { m1: [-2, 1], m2: [0, 3], m3: [1, 2] }));
		flow = flowOf(setPositions(flow, flow.formations[1].id, { m1: [4, -1], m2: [0, 0], m3: [1, 5] }));
		expect(eightCountView(flow)).toEqual({ x: -2, y: -1, width: 6, height: 6 });
	});

	it('哪一張站位都沒有人時是 null（畫整個場地）', () => {
		let flow = flowOf(createFlow({ name: '空', field: { strips: 9, layout: 'vertical' } }));
		flow = flowOf(addSegment(flow, 'music'));
		expect(eightCountView(flow)).toBeNull();
	});

	it('站位很多（5000 張、每張 40 人，一共 20 萬個位置）：照樣算得出來，不會因為一次傳太多參數出錯', () => {
		const base = sample().formations[0];
		// 最左、最右、最上、最下分在不同張
		const formations = Array.from({ length: 5000 }, (_, f) => ({
			...base,
			id: `f${f}`,
			pos: Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`m${i}`, [f === 1 ? -3 : f === 2 ? 6 : i % 5, f === 3 ? -4 : f === 4 ? 2 : 0] as [number, number]]))
		}));
		expect(eightCountView({ ...sample(), formations })).toEqual({ x: -3, y: -4, width: 9, height: 6 });
	});
});

describe('前後八拍：檢視模式跟著播放頭看前三個、這個、後三個八拍', () => {
	it('一個八拍一格（空的八拍不合起來），這個八拍在中間；開頭不夠的是空格；寫第幾拍', () => {
		// 音樂 1：3 個八拍（最後一個 4 拍），一個八拍 3.2 秒、一拍 0.4 秒；口號 1 一整段。播放頭在 2-3
		const near = nearbyEights(sample(), null, 3.2 + 2 * 0.4 + 0.1, 3, 3);
		expect(near.rows.map((r) => r && r.eightText)).toEqual([null, null, '1', '2', '3', '整段 10.0 秒', null]);
		expect(near.beat).toBe(3);
		expect(near.half).toBe(4);
	});

	it('每個八拍一排一個動作：開始的和做到一半的都有，寫佔第幾格到第幾格；個人表寫他的任務角色', () => {
		// Lib 1-1 到 3-4（20 拍）；Cradle 2-5 到 2-8（小C 側底）
		let flow = flowOf(addAction(sample(), action({ length: 40 })));
		flow = flowOf(addAction(flow, action({ name: 'Cradle', start: 24, length: 8, members: [{ memberId: 'm3', role: '側底' }] })));
		const lanes = (memberId: string | null) =>
			eightCountRows(flow, memberId, false).map((r) => r.lanes.map((l) => [l.name, l.from, l.to, l.continued, l.role]));
		expect(lanes(null)).toEqual([
			[['Lib', 1, 8, false, '']],
			[
				['Lib', 1, 8, true, ''],
				['Cradle', 5, 8, false, '']
			],
			[['Lib', 1, 4, true, '']],
			[]
		]);
		expect(lanes('m2')[1]).toEqual([['Lib', 1, 8, true, '主底']]);
		expect(lanes('m3')).toEqual([[], [['Cradle', 5, 8, false, '側底']], [], []]);
		expect(eightCountRows(flow, null, false)[1].lanes[1].actionId).toBe(flow.actions[1].id);
	});

	it('動作那一排也畫拍點和環節（跟八拍表同一份）', () => {
		let flow = flowOf(addAction(sample(), action({ start: 16 })));
		flow = flowOf(placeCue(flow, flow.actions[0].id, { kind: 'count', word: 'down', at: 2, len: 2 }));
		const [, row] = eightCountRows(flow, null, false);
		expect(row.lanes[0].cues).toEqual(row.cues[0].cues);
	});

	it('口號段的動作也有一排（不數拍）', () => {
		const flow = flowOf(addAction(sample(), action({ segmentId: 's2', start: 10, length: 20 })));
		const chant = eightCountRows(flow, null, false).at(-1)!;
		expect(chant.lanes.map((l) => l.name)).toEqual(['Lib']);
	});

	it('口號段沒有第幾拍', () => {
		expect(nearbyEights(sample(), null, 8 + 5, 3, 3).beat).toBeNull();
	});
});

describe('檢視模式場地角落的站位名稱', () => {
	/** 3-1（6.4 秒）插站位 2「金字塔」，小A 換位置，預設 2-1（3.2 秒）出發。 */
	function walking(): Flow {
		let flow = flowOf(insertFormation(sample(), 6.4));
		flow = flowOf(renameFormation(flow, flow.formations[1].id, '金字塔'));
		return flowOf(setPositions(flow, flow.formations[1].id, { m1: [1, 2] }));
	}

	it('寫播放頭這一刻的站位，有名稱就帶上', () => {
		expect(formationNowText(walking(), 1)).toBe('站位 1');
		expect(formationNowText(walking(), 6.5)).toBe('站位 2 金字塔');
	});

	it('有人出發往下一張走了：寫要去的那張，前面加箭頭', () => {
		expect(formationNowText(walking(), 3.3)).toBe('→ 站位 2 金字塔');
	});

	it('下一張沒有人要走：照舊寫現在這張', () => {
		const flow = flowOf(insertFormation(sample(), 6.4));
		expect(formationNowText(flow, 4)).toBe('站位 1');
	});
});

describe('手機的檢視畫面點了圓點，場地角落寫的那個人', () => {
	// 範例流程：150 BPM，一個八拍 3.2 秒。技巧 Lib 在第 1 個八拍（小A 主底、小B 主底）；騰翻在第 3 個八拍（小美、小A，任務角色也叫騰翻）
	it('名字，和播放頭這個八拍他做的動作、任務角色', () => {
		expect(memberNowText(ratedSample(), 'm2', 0)).toBe('小A　技巧·Lib 主底');
		expect(memberNowText(ratedSample(), 'm2', 3.1)).toBe('小A　技巧·Lib 主底');
	});

	it('這個八拍他沒事：只寫名字', () => {
		expect(memberNowText(ratedSample(), 'm2', 3.2)).toBe('小A');
		expect(memberNowText(ratedSample(), 'm3', 7)).toBe('小B');
	});

	it('任務角色跟動作同名：不重複寫', () => {
		expect(memberNowText(ratedSample(), 'm2', 7)).toBe('小A　騰翻');
	});
});
