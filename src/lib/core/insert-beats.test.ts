import { describe, expect, it } from 'vitest';
import {
	addAction,
	addMembers,
	addSegment,
	createFlow,
	insertBeats,
	insertFormation,
	memberWalk,
	positionsAt,
	readInsertLength,
	setPositions,
	setWalks,
	toSeconds,
	updateSegment,
	type Flow,
	type NewActionInput
} from './index';
import { flowOf } from '../test-flows';

/** 150 BPM：一個半拍 0.2 秒。 */
const HALF = 0.2;

/**
 * 音樂 1（150 BPM、8 個八拍 = 128 個半拍）→ 口號 1（10 秒）；隊員 m1、m2。
 * 站位：開頭、2-1（f2）、5-1（f3）、6-1（f4，m1 自己設走位 5-5 出發、6-1 到達）、口號 1 的 2 秒（f5）。
 * 動作：x1 1-1 起 1 個八拍；x2 5-1 起 1 個八拍，拍點在第 3 拍；x3 7-1 起 1 個八拍。
 */
function sample(): Flow {
	let flow = flowOf(createFlow({ name: '測試', field: { strips: 9, layout: 'vertical' } }));
	flow = flowOf(
		addMembers(flow, [
			{ name: '小A', gender: 'F', globalRole: 'top' },
			{ name: '小B', gender: 'M', globalRole: 'base' }
		])
	);
	flow = flowOf(addSegment(flow, 'music'));
	flow = flowOf(updateSegment(flow, 's1', { eights: 8, lastBeats: 8 }));
	flow = flowOf(addSegment(flow, 'chant'));
	flow = flowOf(updateSegment(flow, 's2', { seconds: 10 }));
	for (const at of [16, 64, 80]) flow = flowOf(insertFormation(flow, at * HALF));
	flow = flowOf(insertFormation(flow, 128 * HALF + 2));
	flow = flowOf(
		setWalks(flow, 'f4', { m1: { depart: { segmentId: 's1', at: 72 }, arrive: { segmentId: 's1', at: 80 } } })
	);
	const action = (start: number, cues: NewActionInput['cues'] = []): NewActionInput => ({
		segmentId: 's1',
		category: 'stunt',
		name: `x${start}`,
		start,
		length: 16,
		note: '',
		members: [{ memberId: 'm1', role: null }],
		cues
	});
	flow = flowOf(addAction(flow, action(0)));
	flow = flowOf(addAction(flow, action(64, [{ kind: 'step', at: 4, len: 2, word: '上', who: null }])));
	flow = flowOf(addAction(flow, action(96)));
	return flow;
}

const at = (segmentId: string, at: number) => ({ segmentId, at });

describe('插入八拍', () => {
	it('在 5-1 插入 1 個八拍：5-1 以後的站位、動作、拍點、出發和到達都晚 8 拍；之前的、別段的不變', () => {
		const before = sample();
		const after = flowOf(insertBeats(before, at('s1', 64), 16));
		expect(after.formations.map((f) => [f.segmentId, f.at])).toEqual([
			['s1', 0],
			['s1', 16],
			['s1', 80],
			['s1', 96],
			['s2', 20]
		]);
		expect(after.formations[3].walks).toEqual({ m1: { depart: at('s1', 88), arrive: at('s1', 96) } });
		expect(after.actions.map((a) => a.start)).toEqual([0, 80, 112]);
		// 拍點記在動作裡、從動作開始算，跟著動作走，秒數也晚 8 拍
		expect(after.actions[1].cues).toEqual(before.actions[1].cues);
		const x2 = after.actions[1];
		expect(toSeconds(after, at('s1', x2.start + x2.cues![0].at)) - toSeconds(before, at('s1', 68))).toBeCloseTo(16 * HALF);
		expect(after.segments).toEqual(before.segments);
	});

	it('插入的那一拍以前開始、跨過去的動作不動；出發在那之前的走位只晚到達', () => {
		const before = sample();
		const after = flowOf(insertBeats(before, at('s1', 76), 4));
		expect(after.actions.map((a) => a.start)).toEqual([0, 64, 100]);
		expect(after.formations[3].walks).toEqual({ m1: { depart: at('s1', 72), arrive: at('s1', 84) } });
	});

	it('沒自己設走位的人：插入點以前就出發的，出發不變（出發前站的地方也不變），只晚到達', () => {
		// 小B 在站位 3（5-1）換位置：預設 4-1 出發、5-1 到達；在 4-5 插 4 拍
		const before = flowOf(setPositions(sample(), 'f3', { m2: [3, 3] }));
		const after = flowOf(insertBeats(before, at('s1', 56), 8));
		for (const halfBeat of [40, 48]) {
			expect(positionsAt(after, halfBeat * HALF).m2).toEqual(positionsAt(before, halfBeat * HALF).m2);
		}
		expect(memberWalk(after, 'f3', 'm2')).toEqual({ depart: at('s1', 48), arrive: at('s1', 72) });
	});

	it('在第一段的開頭插：開頭那張站位不動', () => {
		const after = flowOf(insertBeats(sample(), at('s1', 0), 2));
		expect(after.formations.map((f) => f.at)).toEqual([0, 18, 66, 82, 20]);
		expect(after.actions.map((a) => a.start)).toEqual([2, 66, 98]);
	});

	it('後面的東西會超過段尾：擋下，說是哪個放不下', () => {
		const flow = sample();
		// 7-1 起的動作到 8-8& 結束，段尾後面只剩 1 個八拍
		expect(insertBeats(flow, at('s1', 64), 32)).toEqual({
			kind: 'blocked',
			message: '「技巧·x96」會超過這段的結尾，最多插 8 拍',
			why: { code: 'insert_beats_overflow_action', action: { code: 'action_label', category: { code: 'category_stunt' }, name: 'x96' }, room: { code: 'insert_beats_room', length: { code: 'time_length_beats', n: 8 } } }
		});
		// 站位 3、4 都放不下，說卡最緊的那張
		const noActions = { ...flow, actions: flow.actions.slice(0, 1) };
		expect(insertBeats(noActions, at('s1', 64), 64)).toEqual({
			kind: 'blocked',
			message: '站位 4 會超過這段的結尾，最多插 23.5 拍',
			why: { code: 'insert_beats_overflow_formation', n: 4, room: { code: 'insert_beats_room', length: { code: 'time_length_beats', n: 23.5 } } }
		});
	});

	it('教練選的單位是八拍：照八拍講；不到 1 個八拍就說最多幾拍（T09）', () => {
		const flow = sample();
		const noActions = { ...flow, actions: flow.actions.slice(0, 1) };
		expect(insertBeats(noActions, at('s1', 64), 64, 'eight')).toEqual({
			kind: 'blocked',
			message: '站位 4 會超過這段的結尾，最多插 2 個八拍又 7.5 拍',
			why: { code: 'insert_beats_overflow_formation', n: 4, room: { code: 'insert_beats_room_eights_rest', eights: { code: 'time_eights', n: 2 }, rest: { code: 'time_length_beats', n: 7.5 } } }
		});
		expect(insertBeats(flow, at('s1', 64), 32, 'eight')).toEqual({
			kind: 'blocked',
			message: '「技巧·x96」會超過這段的結尾，最多插 1 個八拍',
			why: { code: 'insert_beats_overflow_action', action: { code: 'action_label', category: { code: 'category_stunt' }, name: 'x96' }, room: { code: 'insert_beats_room', length: { code: 'time_eights_one', n: 1 } } }
		});
		// x96 拉長到 1 個半八拍：段尾後面只剩 4 拍
		const longer = { ...flow, actions: flow.actions.map((a) => (a.start === 96 ? { ...a, length: 24 } : a)) };
		expect(insertBeats(longer, at('s1', 64), 16, 'eight')).toEqual({
			kind: 'blocked',
			message: '「技巧·x96」會超過這段的結尾，最多插 4 拍（不到 1 個八拍，單位改成拍）',
			why: { code: 'insert_beats_overflow_action', action: { code: 'action_label', category: { code: 'category_stunt' }, name: 'x96' }, room: { code: 'insert_beats_room_under_eight', length: { code: 'time_length_beats', n: 4 } } }
		});
	});

	it('還有 1 個半八拍的空：說「1 個八拍又 4 拍」，不會少講成 1 個八拍', () => {
		const flow = sample();
		// x96 縮成半個八拍：段尾後面剩 12 拍
		const shorter = { ...flow, actions: flow.actions.map((a) => (a.start === 96 ? { ...a, length: 8 } : a)) };
		expect(insertBeats(shorter, at('s1', 64), 32, 'eight')).toEqual({
			kind: 'blocked',
			message: '「技巧·x96」會超過這段的結尾，最多插 1 個八拍又 4 拍',
			why: { code: 'insert_beats_overflow_action', action: { code: 'action_label', category: { code: 'category_stunt' }, name: 'x96' }, room: { code: 'insert_beats_room_eights_rest', eights: { code: 'time_eights_one', n: 1 }, rest: { code: 'time_length_beats', n: 4 } } }
		});
	});

	it('口號段：最多插幾秒', () => {
		const flow = sample();
		expect(insertBeats(flow, at('s2', 0), 80)).toEqual({
			kind: 'blocked',
			message: '站位 5 會超過這段的結尾，最多插 7.9 秒',
			why: { code: 'insert_beats_overflow_formation', n: 5, room: { code: 'insert_beats_room', length: { code: 'time_seconds', n: '7.9' } } }
		});
		expect(flowOf(insertBeats(flow, at('s2', 0), 79)).formations[4].at).toBe(99);
	});

	it('卡最緊的那個已經到段尾：說這段後面已經沒有空了', () => {
		const flow = sample();
		// x96 拉長到 2 個八拍：剛好到段尾
		const full = { ...flow, actions: flow.actions.map((a) => (a.start === 96 ? { ...a, length: 32 } : a)) };
		expect(insertBeats(full, at('s1', 64), 2)).toEqual({
			kind: 'blocked',
			message: '「技巧·x96」會超過這段的結尾，這段後面已經沒有空了',
			why: { code: 'insert_beats_overflow_action', action: { code: 'action_label', category: { code: 'category_stunt' }, name: 'x96' }, room: { code: 'insert_beats_room_none' } }
		});
	});

	it('插 0 拍、不在段的格子上、找不到段：擋下', () => {
		const flow = sample();
		expect(insertBeats(flow, at('s1', 64), 0)).toEqual({
			kind: 'blocked',
			message: '插入的長度要大於 0',
			why: { code: 'insert_beats_length' }
		});
		expect(insertBeats(flow, at('s1', 128), 16)).toEqual({
			kind: 'blocked',
			message: '插入的地方不在這一段裡',
			why: { code: 'insert_beats_outside' }
		});
		expect(insertBeats(flow, at('nope', 0), 16)).toEqual({
			kind: 'blocked',
			message: '找不到這一段',
			why: { code: 'insert_beats_no_segment' }
		});
	});
});

describe('插入八拍：讀插入幾個', () => {
	const flow = sample();
	const music = flow.segments[0];
	const chant = flow.segments[1];

	it('個八拍先乘 8 換成拍，再取最近的半拍：0.25 是 2 拍、0.75 是 6 拍、0.1 約 1 拍（B07）', () => {
		// 回的是格數：音樂段半拍數
		expect(readInsertLength(music, '0.25', 'eight')).toEqual({ kind: 'ok', value: 4 });
		expect(readInsertLength(music, '0.75', 'eight')).toEqual({ kind: 'ok', value: 12 });
		expect(readInsertLength(music, '0.1', 'eight')).toEqual({ kind: 'ok', value: 2 });
		expect(readInsertLength(music, '１.５', 'eight')).toEqual({ kind: 'ok', value: 24 });
	});

	it('拍取最近的半拍；口號段秒數取最近的 0.1 秒（跟以前一樣）', () => {
		expect(readInsertLength(music, '2', 'beat')).toEqual({ kind: 'ok', value: 4 });
		expect(readInsertLength(music, '1.3', 'beat')).toEqual({ kind: 'ok', value: 3 });
		expect(readInsertLength(chant, '1.26', 'beat')).toEqual({ kind: 'ok', value: 13 });
	});

	it('0、負的、取完是 0 的：擋下，說最少插多少（不說「要大於 0」）', () => {
		for (const text of ['0', '-1', '0.01'])
			expect(readInsertLength(music, text, 'eight')).toEqual({
				kind: 'blocked',
				message: '最少插 0.5 拍',
				why: { code: 'insert_beats_min', length: { code: 'time_length_beats', n: 0.5 } }
			});
		expect(readInsertLength(chant, '0.04', 'beat')).toMatchObject({ message: '最少插 0.1 秒' });
	});

	it('空白、不是數字：擋下，說是哪一種', () => {
		expect(readInsertLength(music, '', 'eight')).toMatchObject({ kind: 'blocked', message: '請打數字' });
		expect(readInsertLength(music, 'abc', 'eight')).toMatchObject({ kind: 'blocked', message: '「abc」不是數字' });
	});
});
