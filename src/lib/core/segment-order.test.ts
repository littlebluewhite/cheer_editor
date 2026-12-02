import { describe, expect, it } from 'vitest';
import {
	actionSeconds,
	addAction,
	addMembers,
	addSegment,
	audioOverlaps,
	createFlow,
	deleteSegment,
	loadSegmentAudio,
	moveSegment,
	readFlowFile,
	recordAttempt,
	splitSegment,
	toSeconds,
	updateSegment,
	writeFlowFile,
	type Flow,
	type Formation,
	type NewAttempt,
	type Segment
} from './index';
import { flowOf, ratedSample } from '../test-flows';

/**
 * 音樂 1（s1，150 BPM、2 個八拍 = 6.4 秒）→ 口號 1（s2，5 秒）。小A（m1）。
 * 站位：f1 開頭 [0,0]、f2 在 s1 的 2-1（3.2 秒）[1,0]、f3 在 s2 的 2.0 秒 [1,0]（跟 f2 一樣，不走位）。
 * 動作：x1 在 s1（技巧·Lib），x2 在 s2（舞蹈·喊）。
 */
function sample(): Flow {
	let flow = flowOf(createFlow({ name: '測試', field: { strips: 9, layout: 'vertical' } }));
	flow = flowOf(addMembers(flow, [{ name: '小A', gender: 'F', globalRole: 'top' }]));
	flow = flowOf(addSegment(flow, 'music'));
	flow = flowOf(addSegment(flow, 'chant'));
	flow = flowOf(updateSegment(flow, 's1', { eights: 2, lastBeats: 8 }));
	flow = flowOf(updateSegment(flow, 's2', { seconds: 5 }));
	const formations: Formation[] = [
		{ id: 'f1', segmentId: 's1', at: 0, pos: { m1: [0, 0] } },
		{ id: 'f2', segmentId: 's1', at: 16, pos: { m1: [1, 0] } },
		{ id: 'f3', segmentId: 's2', at: 20, pos: { m1: [1, 0] } }
	];
	flow = { ...flow, formations };
	const base = { start: 0, length: 4, note: '', members: [{ memberId: 'm1', role: null }] };
	flow = flowOf(addAction(flow, { ...base, segmentId: 's1', category: 'stunt', name: 'Lib' }));
	return flowOf(addAction(flow, { ...base, segmentId: 's2', category: 'dance', name: '喊' }));
}

const where = (flow: Flow) => flow.formations.map((f) => `${f.id}@${f.segmentId}:${f.at}`);

describe('刪段', () => {
	it('段裡有動作、站位時先問，列出會一起刪掉的', () => {
		expect(deleteSegment(sample(), 's2')).toEqual({
			kind: 'confirm',
			message: '刪掉口號 1，下面這些也會一起刪掉（1 個動作、1 張站位）',
			why: { code: 'segment_order_delete', segment: { code: 'time_segment_chant', n: 1 }, total: { code: 'members_list', first: { code: 'segment_order_count_actions_one', n: 1 }, rest: { code: 'segment_order_count_formations_one', n: 1 } } },
			// 口號段的時間寫「秒」（T11）
			items: ['動作「舞蹈·喊」（0.0 秒起）', '站位 3（2.0 秒）'],
			whyItems: [
				{
					code: 'segment_order_item_action',
					action: { code: 'action_label', category: { code: 'category_dance' }, name: '喊' },
					from: { code: 'time_from_seconds', n: '0.0' }
				},
				{ code: 'segment_order_item_formation', n: 3, at: { code: 'time_seconds', n: '2.0' } }
			]
		});
	});

	it('段裡的動作有紀錄：問的時候說會清掉幾次紀錄，按「復原」會回來', () => {
		const rep: NewAttempt = { date: '2026-11-04', who: 'm1', practice: 'drill', whole: true, marks: { p4: '✓' } };
		const once = flowOf(recordAttempt(ratedSample(), 'x2', rep));
		expect(deleteSegment(once, 's1')).toMatchObject({
			kind: 'confirm',
			message: '刪掉音樂 1，下面這些也會一起刪掉（2 個動作），會一起清掉 1 次紀錄（清掉的紀錄按「復原」會回來）',
			why: {
				code: 'segment_order_delete_records_one',
				segment: { code: 'time_segment_music', n: 1 },
				count: 1,
				undoable: { code: 'records_undoable' }
			}
		});
		const twice = flowOf(recordAttempt(once, 'x2', { ...rep, who: 'm2' }));
		expect(deleteSegment(twice, 's1')).toMatchObject({
			kind: 'confirm',
			message: '刪掉音樂 1，下面這些也會一起刪掉（2 個動作），會一起清掉 2 次紀錄（清掉的紀錄按「復原」會回來）',
			why: {
				code: 'segment_order_delete_records',
				segment: { code: 'time_segment_music', n: 1 },
				count: 2,
				undoable: { code: 'records_undoable' }
			}
		});
	});

	it('確定後段、段裡的動作和站位都拿掉', () => {
		const flow = flowOf(deleteSegment(sample(), 's2', { confirmed: true }));
		expect(flow.segments.map((s) => s.id)).toEqual(['s1']);
		expect(flow.actions.map((a) => a.id)).toEqual(['x1']);
		expect(where(flow)).toEqual(['f1@s1:0', 'f2@s1:16']);
	});

	it('空的段直接刪（可以復原，不用問）', () => {
		let flow = flowOf(addSegment(sample(), 'music'));
		flow = flowOf(deleteSegment(flow, 's3'));
		expect(flow.segments.map((s) => s.id)).toEqual(['s1', 's2']);
	});

	it('刪第一段：開頭那張站位跟著新的第一段，位置是新第一段開始那一刻大家所在的地方', () => {
		const r = deleteSegment(sample(), 's1');
		// 開頭那張不會刪掉（跟著新的第一段），不列進清單
		expect(r).toEqual({
			kind: 'confirm',
			message: '刪掉音樂 1，下面這些也會一起刪掉（1 個動作、1 張站位）',
			why: { code: 'segment_order_delete', segment: { code: 'time_segment_music', n: 1 }, total: { code: 'members_list', first: { code: 'segment_order_count_actions_one', n: 1 }, rest: { code: 'segment_order_count_formations_one', n: 1 } } },
			items: ['動作「技巧·Lib」（1-1 起）', '站位 2（2-1）'],
			whyItems: [
				{
					code: 'segment_order_item_action',
					action: { code: 'action_label', category: { code: 'category_stunt' }, name: 'Lib' },
					from: { code: 'time_from', at: '1-1' }
				},
				{ code: 'segment_order_item_formation', n: 2, at: '2-1' }
			]
		});
		const flow = flowOf(deleteSegment(sample(), 's1', { confirmed: true }));
		expect(flow.segments.map((s) => s.id)).toEqual(['s2']);
		expect(where(flow)).toEqual(['f1@s2:0', 'f3@s2:20']);
		expect(flow.formations[0].pos).toEqual({ m1: [1, 0] });
	});

	it('刪第一段、新的第一段開頭本來就有站位：那張接手當開頭，原本的開頭那張真的刪掉，列進清單', () => {
		let flow = sample();
		const f4: Formation = { id: 'f4', segmentId: 's2', at: 0, pos: { m1: [2, 2] } };
		flow = { ...flow, formations: [...flow.formations.slice(0, 2), f4, flow.formations[2]] };
		const r = deleteSegment(flow, 's1');
		expect(r.kind === 'confirm' && r.items).toContain('站位 1（1-1）');
		expect(where(flowOf(deleteSegment(flow, 's1', { confirmed: true })))).toEqual(['f4@s2:0', 'f3@s2:20']);
	});

	it('刪掉唯一的段：回到沒有段，開頭那張留著', () => {
		let flow = flowOf(createFlow({ name: '測試', field: { strips: 9, layout: 'vertical' } }));
		flow = flowOf(addSegment(flow, 'music'));
		flow = flowOf(deleteSegment(flow, 's1'));
		expect(flow.segments).toEqual([]);
		expect(flow.formations).toEqual([{ id: 'f1', segmentId: null, at: 0, pos: {} }]);
	});

	it('別的站位的走位指到刪掉的段，那個設定拿掉（回到預設）', () => {
		let flow = sample();
		const walk = { depart: { segmentId: 's1', at: 24 }, arrive: { segmentId: 's2', at: 10 } };
		flow = { ...flow, formations: flow.formations.with(2, { ...flow.formations[2], walks: { m1: walk } }) };
		flow = flowOf(deleteSegment(flow, 's1', { confirmed: true }));
		expect(flow.formations.find((f) => f.id === 'f3')!.walks).toBeUndefined();
	});

	it('找不到段就擋下', () => {
		const missing = { kind: 'blocked', message: '找不到這一段', why: { code: 'segment_order_no_segment' } };
		expect(deleteSegment(sample(), 's9')).toEqual(missing);
		expect(moveSegment(sample(), 's9', 1)).toEqual(missing);
		expect(splitSegment(sample(), 's9', 1)).toEqual(missing);
	});
});

describe('調段順序', () => {
	it('往前移：段換位置，動作、站位跟著自己的段走；開頭那張跟著新的第一段，不多出一張站位', () => {
		const flow = flowOf(moveSegment(sample(), 's2', -1));
		expect(flow.segments.map((s) => s.id)).toEqual(['s2', 's1']);
		expect(where(flow)).toEqual(['f1@s2:0', 'f3@s2:20', 'f2@s1:16']);
		expect(flow.formations[0].pos).toEqual({ m1: [0, 0] });
		expect(flow.actions.map((a) => a.segmentId)).toEqual(['s1', 's2']);
	});

	it('移到第一段再移回來：站位一樣多，開頭那張回到原本的段', () => {
		const back = flowOf(moveSegment(flowOf(moveSegment(sample(), 's2', -1)), 's2', 1));
		expect(where(back)).toEqual(['f1@s1:0', 'f2@s1:16', 'f3@s2:20']);
	});

	it('新的第一段開頭本來就有站位：那張變成開頭（拿掉走位設定）', () => {
		let flow = sample();
		const f4: Formation = { id: 'f4', segmentId: 's2', at: 0, pos: { m1: [2, 2] }, walks: {
			m1: { depart: { segmentId: 's1', at: 20 }, arrive: { segmentId: 's1', at: 30 } }
		} };
		flow = { ...flow, formations: [...flow.formations.slice(0, 2), f4, flow.formations[2]] };
		flow = flowOf(moveSegment(flow, 's2', -1));
		expect(where(flow)).toEqual(['f4@s2:0', 'f3@s2:20', 'f1@s1:0', 'f2@s1:16']);
		expect(flow.formations[0]).toEqual({ id: 'f4', segmentId: 's2', at: 0, pos: { m1: [2, 2] } });
	});

	it('第一段不能再往前、最後一段不能再往後', () => {
		expect(moveSegment(sample(), 's1', -1)).toEqual({
			kind: 'blocked',
			message: '已經是第一段了',
			why: { code: 'segment_order_first' }
		});
		expect(moveSegment(sample(), 's2', 1)).toEqual({
			kind: 'blocked',
			message: '已經是最後一段了',
			why: { code: 'segment_order_last' }
		});
	});

	it('換過順序、刪過段的流程存成流程檔再打開，內容一樣', () => {
		let flow = flowOf(moveSegment(sample(), 's2', -1));
		flow = flowOf(deleteSegment(flow, 's1', { confirmed: true }));
		const r = readFlowFile(writeFlowFile(flow, {}));
		expect(r.kind).toBe('ok');
		if (r.kind === 'ok') expect(r.flow).toEqual(flow);
	});

	it('移回來：段的順序、動作都回到原本的樣子', () => {
		const there = flowOf(moveSegment(sample(), 's2', -1));
		const back = flowOf(moveSegment(there, 's2', 1));
		expect(back.segments.map((s) => s.id)).toEqual(['s1', 's2']);
		expect(back.formations[0].segmentId).toBe('s1');
		expect(back.formations[0].at).toBe(0);
	});
});

describe('從播放頭切段（#167）', () => {
	/**
	 * 音樂 1（s1，a1、120 BPM、第一拍 1.5 秒、8 個八拍 = 32 秒）→ 口號 1（s2，5 秒）。小A（m1）。
	 * 站位：f1 開頭、f2 在 3-1（8 秒）、f3 在 5-1（16 秒，切點那一刻）、f4 在 6-3（21 秒，從 5-5 走到 6-3）。
	 * 動作：x1 在 2-1 起 4 拍、x2 在 6-1 起 8 拍。
	 */
	function long(): Flow {
		let flow = flowOf(createFlow({ name: '測試', field: { strips: 9, layout: 'vertical' } }));
		flow = flowOf(addMembers(flow, [{ name: '小A', gender: 'F', globalRole: 'top' }]));
		flow = flowOf(addSegment(flow, 'music'));
		flow = flowOf(addSegment(flow, 'chant'));
		flow = flowOf(loadSegmentAudio(flow, 's1', '歌.mp3'));
		flow = flowOf(updateSegment(flow, 's1', { bpm: 120, firstBeatSec: 1.5, eights: 8 }));
		flow = flowOf(updateSegment(flow, 's2', { seconds: 5 }));
		const formations: Formation[] = [
			{ id: 'f1', segmentId: 's1', at: 0, pos: { m1: [0, 0] } },
			{ id: 'f2', segmentId: 's1', at: 32, pos: { m1: [1, 0] } },
			{ id: 'f3', segmentId: 's1', at: 64, pos: { m1: [1, 0] } },
			{
				id: 'f4',
				segmentId: 's1',
				at: 84,
				pos: { m1: [2, 0] },
				walks: { m1: { depart: { segmentId: 's1', at: 72 }, arrive: { segmentId: 's1', at: 84 } } }
			}
		];
		flow = { ...flow, formations };
		const base = { note: '', members: [{ memberId: 'm1', role: null }] };
		flow = flowOf(addAction(flow, { ...base, segmentId: 's1', start: 16, length: 8, category: 'stunt', name: 'Lib' }));
		return flowOf(addAction(flow, { ...base, segmentId: 's1', start: 80, length: 16, category: 'dance', name: '喊' }));
	}

	const times = (flow: Flow) => ({
		formations: flow.formations.map((f) => toSeconds(flow, { segmentId: f.segmentId!, at: f.at })),
		actions: flow.actions.map((a) => actionSeconds(flow, a))
	});

	it('播放頭在 5-3（17 秒）：從 5-1 切開，兩段長度、BPM、第一拍對；5-1 以後的站位、動作搬到新段，時間不變', () => {
		const before = long();
		const flow = flowOf(splitSegment(before, 's1', 17));
		expect(flow.segments.map((s) => s.id)).toEqual(['s1', 's3', 's2']);
		expect(flow.segments[0]).toEqual({ id: 's1', kind: 'music', audioId: 'a1', bpm: 120, firstBeatSec: 1.5, halfBeats: 64 });
		// 第一拍往後 4 個八拍 = 16 秒
		expect(flow.segments[1]).toEqual({ id: 's3', kind: 'music', audioId: 'a1', bpm: 120, firstBeatSec: 17.5, halfBeats: 64 });
		expect(where(flow)).toEqual(['f1@s1:0', 'f2@s1:32', 'f3@s3:0', 'f4@s3:20']);
		expect(flow.formations[3].walks).toEqual({ m1: { depart: { segmentId: 's3', at: 8 }, arrive: { segmentId: 's3', at: 20 } } });
		expect(flow.actions.map((a) => [a.segmentId, a.start, a.length])).toEqual([
			['s1', 16, 8],
			['s3', 16, 16]
		]);
		expect(times(flow)).toEqual(times(before));
		// 同一個檔、接著播：不算重疊
		expect(audioOverlaps(flow, 's1')).toEqual([]);
	});

	it('照音樂長度算過的段切開：前半段不再是照音樂長度算的（拿掉 fitBpm），後半段照樣到音樂結尾，留著（B09）', () => {
		const before = long();
		const fitted = { ...before, segments: before.segments.with(0, { ...before.segments[0], fitBpm: 120 } as Segment) };
		const flow = flowOf(splitSegment(fitted, 's1', 17));
		expect('fitBpm' in flow.segments[0]).toBe(false);
		expect(flow.segments[1]).toMatchObject({ id: 's3', fitBpm: 120 });
	});

	it('有動作跨過切點就擋下，說是哪個動作', () => {
		let flow = long();
		const base = { note: '', members: [{ memberId: 'm1', role: null }] };
		flow = flowOf(addAction(flow, { ...base, segmentId: 's1', start: 56, length: 16, category: 'stunt', name: '拋接' }));
		expect(splitSegment(flow, 's1', 17)).toEqual({
			kind: 'blocked',
			message: '動作「技巧·拋接」（4-5 起）跨過 5-1，切不開：先把那個動作移開或改短，或換一個八拍切',
			why: { code: 'segment_order_across', action: { code: 'action_label', category: { code: 'category_stunt' }, name: '拋接' }, start: '4-5', cut: '5-1' }
		});
	});

	it('播放頭在第一個八拍、在別段、口號段：擋下', () => {
		expect(splitSegment(long(), 's1', 3)).toEqual({
			kind: 'blocked',
			message: '播放頭在第一個八拍，切不開：先把播放頭移到要切開的那個八拍',
			why: { code: 'segment_order_first_eight' }
		});
		expect(splitSegment(long(), 's1', 40)).toEqual({
			kind: 'blocked',
			message: '播放頭不在這一段：先關掉段設定，把播放頭移到這一段裡要切開的那個八拍',
			why: { code: 'segment_order_playhead_outside' }
		});
		expect(splitSegment(long(), 's2', 34)).toEqual({
			kind: 'blocked',
			message: '口號段不能切',
			why: { code: 'segment_order_chant' }
		});
	});
});

describe('刪段的清單：同名的動作超過 10 條收成一行（U136）', () => {
	/** 口號 1（5 秒）裡 n 個「舞蹈」（一個 0.1 秒，從 0.1 秒起一個接一個）。 */
	function dances(n: number): Flow {
		let flow = sample();
		for (let i = 1; i <= n; i++) {
			flow = flowOf(addAction(flow, { segmentId: 's2', category: 'dance', name: '', start: 4 + i, length: 1, note: '', members: [{ memberId: 'm1', role: null }] }));
		}
		return flow;
	}
	const items = (flow: Flow) => {
		const r = deleteSegment(flow, 's2');
		return r.kind === 'confirm' ? r.items.filter((i) => i.includes('舞蹈」')) : [];
	};

	it('10 條照列', () => {
		expect(items(dances(10))).toHaveLength(10);
	});

	it('11 條收成一行，寫幾個、從哪到哪', () => {
		expect(items(dances(11))).toEqual(['動作「舞蹈」共 11 個，0.5 秒 到 1.5 秒']);
	});
});
