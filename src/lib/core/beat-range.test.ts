import { describe, expect, it } from 'vitest';
import {
	actionEights,
	addAction,
	cueLabels,
	addMembers,
	addPhase,
	addSegment,
	createFlow,
	placeCue,
	phaseLabel,
	updateAction,
	updateSegment,
	type Action,
	type Flow,
	type PhaseKind
} from './index';
import { flowOf } from '../test-flows';

/** 音樂 1（4 個八拍）；x1 是從 start 開始、length 個半拍的技巧，小A 上層、小B 主底。 */
function withAction(start: number, length: number): Flow {
	let flow = flowOf(createFlow({ name: '測試', field: { strips: 9, layout: 'vertical' } }));
	flow = flowOf(
		addMembers(flow, [
			{ name: '小A', gender: 'F', globalRole: 'top' },
			{ name: '小B', gender: 'M', globalRole: 'base' }
		])
	);
	flow = flowOf(addSegment(flow, 'music'));
	flow = flowOf(updateSegment(flow, 's1', { eights: 4, lastBeats: 8 }));
	const members = [
		{ memberId: 'm1', role: '上層' },
		{ memberId: 'm2', role: '主底' }
	];
	return flowOf(addAction(flow, { segmentId: 's1', category: 'stunt', name: 'Lib', start, length, note: '', members }));
}

describe('切進每個八拍', () => {
	it('動作碰到的每個八拍各一個（段內第幾個，從 0 起）；拍點寫從那個八拍開頭算第幾個半拍到第幾個半拍', () => {
		// 1-5 到 2-4 的動作，down 在 1-7
		const flow = flowOf(placeCue(withAction(8, 16), 'x1', { kind: 'count', at: 4, len: 2, word: 'down' }));
		const [down] = flow.actions[0].cues!;
		expect(actionEights(flow.actions[0])).toEqual([
			{ eight: 0, cues: [{ cue: down, start: 12, end: 14, first: true, last: true, track: 0 }], phases: [] },
			{ eight: 1, cues: [], phases: [] }
		]);
	});

	it('跨八拍的拍點兩個八拍各拿自己那一段；剛好在八拍結尾結束的不接到下一個八拍', () => {
		// 1-5 到 3-4 的動作：down 從 1-7 佔 4 拍到 2-2；up 從 2-7 佔 2 拍，剛好到 2-8 結束
		let flow = flowOf(placeCue(withAction(8, 32), 'x1', { kind: 'count', at: 4, len: 8, word: 'down' }));
		flow = flowOf(placeCue(flow, 'x1', { kind: 'count', at: 20, len: 4, word: 'up' }));
		const [down, up] = flow.actions[0].cues!;
		expect(actionEights(flow.actions[0])).toEqual([
			{ eight: 0, cues: [{ cue: down, start: 12, end: 16, first: true, last: false, track: 0 }], phases: [] },
			{
				eight: 1,
				cues: [
					{ cue: down, start: 0, end: 4, first: false, last: true, track: 0 },
					{ cue: up, start: 12, end: 16, first: true, last: true, track: 0 }
				],
				phases: []
			},
			{ eight: 2, cues: [], phases: [] }
		]);
	});

	it('從「&」開始的拍點從那個半拍算；跨八拍的只佔下一個八拍的頭半拍', () => {
		// 動作拖到 1-1&：down 從 1-1& 佔 1 拍，up 從 1-8& 佔 1 拍到 2-1
		let flow = flowOf(placeCue(withAction(0, 32), 'x1', { kind: 'count', at: 0, len: 2, word: 'down' }));
		flow = flowOf(placeCue(flow, 'x1', { kind: 'count', at: 14, len: 2, word: 'up' }));
		const action = { ...flow.actions[0], start: 1 };
		const [down, up] = action.cues!;
		expect(actionEights(action)).toEqual([
			{
				eight: 0,
				cues: [
					{ cue: down, start: 1, end: 3, first: true, last: true, track: 0 },
					{ cue: up, start: 15, end: 16, first: true, last: false, track: 0 }
				],
				phases: []
			},
			{ eight: 1, cues: [{ cue: up, start: 0, end: 1, first: false, last: true, track: 0 }], phases: [] },
			{ eight: 2, cues: [], phases: [] }
		]);
	});

	it('同一種拍點疊在一起的放到下一軌，放進第一個空出來的軌；別種不算疊；每個八拍各自排', () => {
		// 1-1 到 2-8 的動作。拍子：全部 down 1-1 到 1-4、上層 up 1-2、小B down 1-2 到 1-3、
		// 上層 up 1-5 到 1-8、小B down 1-7 到 2-2；步驟：全部 下手 1-2
		const top = { role: '上層' };
		const b = { member: 'm2' };
		let flow = withAction(0, 32);
		for (const [kind, at, len, word, who] of [
			['count', 0, 8, 'down', null],
			['count', 2, 2, 'up', top],
			['count', 2, 4, 'down', b],
			['step', 2, 2, '下手', null],
			['count', 8, 8, 'up', top],
			['count', 12, 8, 'down', b]
		] as const) {
			flow = flowOf(placeCue(flow, 'x1', { kind, at, len, word, who }));
		}
		const action = flow.actions[0];
		const cues = action.cues!;
		const tracks = actionEights(action).map((e) => e.cues.map((p) => [cues.indexOf(p.cue), p.track]));
		expect(tracks).toEqual([
			[
				[0, 0],
				[1, 1],
				[2, 2],
				[3, 0],
				[4, 0],
				[5, 1]
			],
			[[5, 0]]
		]);
	});

	it('標了拍的環節也切：跨八拍的兩個八拍各拿自己那一段', () => {
		// 1-5 到 2-4 的動作：上法「延伸」1-5 到 1-6、中段 1-7 到 2-2
		let flow = flowOf(addPhase(withAction(8, 16), 'x1', { kind: 'load', name: '延伸', beats: { at: 0, len: 4 } }));
		flow = flowOf(addPhase(flow, 'x1', { kind: 'hold', name: '', beats: { at: 4, len: 8 } }));
		const [load, hold] = flow.actions[0].successRate!.phases;
		expect(actionEights(flow.actions[0])).toEqual([
			{
				eight: 0,
				cues: [],
				phases: [
					{ phase: load, beats: { at: 0, len: 4 }, start: 8, end: 12, first: true, last: true, row: 0 },
					{ phase: hold, beats: { at: 4, len: 8 }, start: 12, end: 16, first: true, last: false, row: 0 }
				]
			},
			{ eight: 1, cues: [], phases: [{ phase: hold, beats: { at: 4, len: 8 }, start: 0, end: 4, first: false, last: true, row: 0 }] }
		]);
	});

	it('給了拍點就只切那些（例：個人表只切給他的），環節照樣切', () => {
		let flow = flowOf(placeCue(withAction(0, 16), 'x1', { kind: 'count', at: 0, len: 8, word: 'down' }));
		flow = flowOf(placeCue(flow, 'x1', { kind: 'count', at: 2, len: 2, word: 'up', who: { member: 'm2' } }));
		flow = flowOf(addPhase(flow, 'x1', { kind: 'hold', name: '', beats: { at: 0, len: 16 } }));
		const action = flow.actions[0];
		const [, up] = action.cues!;
		const [only] = actionEights(action, [up]);
		expect(only.cues).toEqual([{ cue: up, start: 2, end: 4, first: true, last: true, track: 0 }]);
		expect(only.phases.map((p) => p.phase.kind)).toEqual(['hold']);
	});
});

describe('金字塔佔同樣拍的環節：第幾排', () => {
	/** 1-1 到 2-8 的金字塔，照順序加這些環節（種類、名字、從第幾個半拍、幾個半拍長）。 */
	function pyramid(phases: [PhaseKind, string, number, number][]) {
		let flow = flowOf(updateAction(withAction(0, 32), 'x1', { category: 'pyramid' }));
		for (const [kind, name, at, len] of phases) flow = flowOf(addPhase(flow, 'x1', { kind, name, beats: { at, len } }));
		return flow.actions[0];
	}
	/** 每個八拍裡每個環節的「名字 第幾排」。 */
	const rows = (action: Action) => actionEights(action).map((e) => e.phases.map((p) => `${phaseLabel(p.phase)} ${p.row}`));

	it('照環節的順序放進最上面還空著的那一排：規格的例子排成兩排', () => {
		const action = pyramid([
			['load', '第一個', 0, 8],
			['hold', '第一個', 8, 16],
			['load', '第二個', 8, 8],
			['hold', '第二個', 16, 8],
			['dismount', '', 24, 8]
		]);
		expect(rows(action)).toEqual([
			['上法 第一個 0', '中段 第一個 0', '上法 第二個 1'],
			['中段 第一個 0', '中段 第二個 1', '下法 0']
		]);
	});

	it('整個動作算一次：跨八拍的環節在每個八拍都在同一排，不照八拍重排', () => {
		// 中段 1-3 到 2-4 跟上法疊著，在第二排；下法 2-1 開始時第一排空著，放第一排
		const action = pyramid([
			['load', '', 0, 8],
			['hold', '', 4, 20],
			['dismount', '', 16, 8]
		]);
		expect(rows(action)).toEqual([
			['上法 0', '中段 1'],
			['中段 1', '下法 0']
		]);
	});

	it('沒有疊就是一排', () => {
		const action = pyramid([
			['load', '', 0, 8],
			['hold', '', 8, 16]
		]);
		expect(rows(action).flat()).toEqual(['上法 0', '中段 0', '中段 0']);
	});
});

describe('拍點格子上字寫在哪一段、往右可以寫多寬（#427 U84、U85）', () => {
	/** 每個八拍的每一段：「字 start-end room 寫字」。 */
	const pieces = (action: Action) =>
		cueLabels(actionEights(action)).map((e) => e.cues.map((p) => `${p.cue.word} ${p.start}-${p.end} ${p.room} ${p.label ? '寫' : '不寫'}`));

	it('room 是右邊同一條、同一軌空著的半格數：到下一段拍點，或到八拍結尾；別條、別軌不算', () => {
		// 1-1 到 2-8 的動作：手位 touchdown 1-1、low V 1-4；步驟 下手 1-2（別條）；給上層的手位 T 1-2 疊在第二軌
		let flow = withAction(0, 32);
		for (const [kind, at, word, who] of [
			['motion', 0, 'touchdown', null],
			['motion', 6, 'low V', null],
			['step', 2, '下手', null],
			['motion', 0, 'T', { role: '上層' }]
		] as const) {
			flow = flowOf(placeCue(flow, 'x1', { kind, at, len: 2, word, who }));
		}
		expect(pieces(flow.actions[0])).toEqual([
			['touchdown 0-2 4 寫', 'T 0-2 14 寫', '下手 2-4 12 寫', 'low V 6-8 8 寫'],
			[]
		]);
	});

	it('從 & 開始、跨八拍的一拍只寫在一段：自己加右邊空著的比較寬的那段', () => {
		// 動作拖到 1-1&：down 1-8& 佔 1 拍到 2-1，2-1 後面空著
		const flow = flowOf(placeCue(withAction(0, 32), 'x1', { kind: 'count', at: 14, len: 2, word: 'down' }));
		const action = { ...flow.actions[0], start: 1 };
		expect(pieces(action)).toEqual([['down 15-16 0 不寫'], ['down 0-1 15 寫'], []]);
	});

	it('跨八拍、有一段至少一拍寬：寫在第一個至少一拍寬的那段，不管右邊空多少', () => {
		// 1-5 到 3-4 的動作：down 從 1-7 佔 4 拍到 2-2，後面 2-3 起都空著
		const flow = flowOf(placeCue(withAction(8, 32), 'x1', { kind: 'count', at: 4, len: 8, word: 'down' }));
		expect(pieces(flow.actions[0])).toEqual([['down 12-16 0 寫'], ['down 0-4 12 不寫'], []]);
	});

	it('兩段一樣寬（右邊都沒空）：寫在前面那段', () => {
		// 動作拖到 1-1&：down 1-8& 到 2-1，2-1& 接著 up
		let flow = flowOf(placeCue(withAction(0, 32), 'x1', { kind: 'count', at: 14, len: 2, word: 'down' }));
		flow = flowOf(placeCue(flow, 'x1', { kind: 'count', at: 16, len: 2, word: 'up' }));
		const action = { ...flow.actions[0], start: 1 };
		expect(pieces(action)).toEqual([['down 15-16 0 寫'], ['down 0-1 0 不寫', 'up 1-3 13 寫'], []]);
	});
});
