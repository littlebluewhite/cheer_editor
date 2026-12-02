import { describe, expect, expectTypeOf, it } from 'vitest';
import {
	actionSeconds,
	actionSlotAt,
	addAction,
	addMembers,
	deleteAction,
	idleAt,
	memberActionAt,
	memberGroup,
	moveAction,
	moveSegment,
	previousActions,
	layersAt,
	setPositions,
	stackedAt,
	type Position,
	resizeAction,
	updateAction,
	addSegment,
	createFlow,
	updateSegment,
	type Flow,
	type NewActionInput
} from './index';
import { flowOf } from '../test-flows';

/** 音樂 1（150 BPM、2 個八拍 = 32 個半拍）→ 口號 1（10 秒 = 100 個 0.1 秒）；隊員 m1–m3。 */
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
	flow = flowOf(updateSegment(flow, 's1', { eights: 2, lastBeats: 8 }));
	flow = flowOf(addSegment(flow, 'chant'));
	flow = flowOf(updateSegment(flow, 's2', { seconds: 10 }));
	return flow;
}

const lib = (overrides: Partial<NewActionInput> = {}): NewActionInput => ({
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

describe('新增動作', () => {
	it('輸入不收成功率設定（新動作一定沒有環節）；人身上不是別的動作的組不收', () => {
		expectTypeOf<NewActionInput>().not.toHaveProperty('successRate');
		const members = [{ memberId: 'm1', role: null, squad: 'g1' }];
		expect(flowOf(addAction(sample(), lib({ members }))).actions[0].members).toEqual([{ memberId: 'm1', role: null }]);
	});

	it('動作存段 ＋ 段內整數時間、大類、名稱、備註和每人的任務角色', () => {
		const flow = flowOf(addAction(sample(), lib({ name: ' Lib ', start: 3, note: '注意手' })));
		expect(flow.actions).toEqual([
			{
				id: 'x1',
				segmentId: 's1',
				category: 'stunt',
				name: 'Lib',
				start: 3,
				length: 16,
				note: '注意手',
				members: [
					{ memberId: 'm1', role: '上層' },
					{ memberId: 'm2', role: '主底' }
				]
			}
		]);
	});

	it('回傳新動作的 id（畫面用來選它）', () => {
		const flow = flowOf(addAction(sample(), lib()));
		const r = addAction(flow, lib({ start: 16, members: [{ memberId: 'm3', role: null }] }));
		expect(r.kind === 'ok' && r.id).toBe('x2');
	});

	it('動作不能跨段：超出段尾就擋下，剛好到段尾可以', () => {
		const flow = sample();
		expect(addAction(flow, lib({ start: 20, length: 13 }))).toEqual({
			kind: 'blocked',
			message: '動作不能跨段（音樂 1 只到 2-8），最多 6 拍；要更長就加長這一段，要跨段就拆成兩個',
			why: { code: 'actions_across', segment: { code: 'time_segment_music', n: 1 }, end: '2-8', length: { code: 'time_length_beats', n: 6 } }
		});
		expect(addAction(flow, lib({ start: 20, length: 12 })).kind).toBe('ok');
		expect(addAction(flow, lib({ segmentId: 's2', start: 95, length: 6 })).kind).toBe('blocked');
		expect(addAction(flow, lib({ segmentId: 's2', start: 95, length: 5 })).kind).toBe('ok');
	});

	it('開始已經在段外：說在段外、這段有多長，不說不能跨段（T05）', () => {
		expect(addAction(sample(), lib({ start: 32, length: 4 }))).toEqual({
			kind: 'blocked',
			message: '動作的開始在段外：這段只有 2 個八拍',
			why: { code: 'actions_start_outside', size: { code: 'time_eights', n: 2 } }
		});
		expect(addAction(sample(), lib({ segmentId: 's2', start: 100, length: 5 }))).toEqual({
			kind: 'blocked',
			message: '動作的開始在段外：這段只有 10.0 秒',
			why: { code: 'actions_start_outside', size: { code: 'time_seconds', n: '10.0' } }
		});
	});

	it('最後一段超出段尾：後面沒有段可以拆，寫最多還剩多長', () => {
		expect(addAction(sample(), lib({ segmentId: 's2', start: 70, length: 40 }))).toEqual({
			kind: 'blocked',
			message: '超過這段的結尾（口號 1 只到 10.0 秒），最多 3.0 秒；要更長就加長這一段',
			why: {
				code: 'actions_over_end',
				segment: { code: 'time_segment_chant', n: 1 },
				end: { code: 'time_seconds', n: '10.0' },
				length: { code: 'time_seconds', n: '3.0' }
			}
		});
		const last = flowOf(moveSegment(sample(), 's1', 1));
		expect(addAction(last, lib({ start: 24, length: 16 }))).toEqual({
			kind: 'blocked',
			message: '超過這段的結尾（音樂 1 只到 2-8），最多 4 拍；要更長就加長這一段',
			why: { code: 'actions_over_end', segment: { code: 'time_segment_music', n: 1 }, end: '2-8', length: { code: 'time_length_beats', n: 4 } }
		});
	});

	it('同一個隊員同一時間只能在一個動作裡，重疊就擋下，說上一個動作在哪裡結束', () => {
		const flow = flowOf(addAction(sample(), lib({ start: 0, length: 17 })));
		const jump = (start: number, memberId: string) =>
			lib({ category: 'jump', name: '跳', start, length: 4, members: [{ memberId, role: null }] });
		expect(addAction(flow, jump(14, 'm2'))).toEqual({
			kind: 'blocked',
			message: '小B 同一時間已經在「技巧·Lib」裡：上一個動作在 2-1& 才結束',
			why: { code: 'actions_clash', names: '小B', action: { code: 'action_label', category: { code: 'category_stunt' }, name: 'Lib' }, where: { code: 'actions_previous_ends', at: '2-1&' } }
		});
		expect(addAction(flow, jump(18, 'm2')).kind).toBe('ok');
		const chant = flowOf(addAction(sample(), lib({ segmentId: 's2', start: 10, length: 25 })));
		expect(addAction(chant, lib({ segmentId: 's2', start: 0, length: 12, members: [{ memberId: 'm1', role: null }] }))).toEqual({
			kind: 'blocked',
			message: '小A 同一時間已經在「技巧·Lib」裡：下一個動作從 1.0 秒 就開始',
			why: {
				code: 'actions_clash',
				names: '小A',
				action: { code: 'action_label', category: { code: 'category_stunt' }, name: 'Lib' },
				where: { code: 'actions_next_starts', at: { code: 'time_seconds', n: '1.0' } }
			}
		});
		expect(addAction(chant, lib({ segmentId: 's2', start: 30, length: 10, members: [{ memberId: 'm1', role: null }] }))).toEqual({
			kind: 'blocked',
			message: '小A 同一時間已經在「技巧·Lib」裡：上一個動作在 3.5 秒 才結束',
			why: {
				code: 'actions_clash',
				names: '小A',
				action: { code: 'action_label', category: { code: 'category_stunt' }, name: 'Lib' },
				where: { code: 'actions_previous_ends', at: { code: 'time_seconds', n: '3.5' } }
			}
		});
	});

	it('接在後面、或別人同一時間做別的動作，都可以', () => {
		const flow = flowOf(addAction(sample(), lib({ start: 0, length: 16 })));
		const jump = (start: number, memberId: string) =>
			lib({ category: 'jump', name: '跳', start, length: 4, members: [{ memberId, role: null }] });
		// 接在後面、或別人同一時間做別的動作，都可以
		expect(addAction(flow, jump(16, 'm2')).kind).toBe('ok');
		expect(addAction(flow, jump(14, 'm3')).kind).toBe('ok');
		// 不同段的同一個段內時間不算重疊
		expect(addAction(flow, lib({ segmentId: 's2', start: 0, length: 10 })).kind).toBe('ok');
	});

	it('時間重疊列出所有重疊的人，不只第一個', () => {
		let flow = flowOf(addAction(sample(), lib({ start: 0, length: 8, members: [{ memberId: 'm1', role: null }, { memberId: 'm2', role: null }] })));
		flow = flowOf(addAction(flow, lib({ category: 'jump', name: '跳', start: 8, length: 8, members: [{ memberId: 'm3', role: null }] })));
		const everyone = lib({
			category: 'dance',
			name: '舞',
			start: 4,
			length: 8,
			members: ['m1', 'm2', 'm3'].map((memberId) => ({ memberId, role: null }))
		});
		expect(addAction(flow, everyone)).toEqual({
			kind: 'blocked',
			message: '小A、小B 同一時間已經在「技巧·Lib」裡：上一個動作在 1-5 才結束；小C 同一時間已經在「跳躍·跳」裡：下一個動作從 1-5 就開始',
			why: {
				code: 'members_problems',
				first: {
					code: 'actions_clash',
					names: { code: 'members_list', first: '小A', rest: '小B' },
					action: { code: 'action_label', category: { code: 'category_stunt' }, name: 'Lib' },
					where: { code: 'actions_previous_ends', at: '1-5' }
				},
				rest: { code: 'actions_clash', names: '小C', action: { code: 'action_label', category: { code: 'category_jump' }, name: '跳' }, where: { code: 'actions_next_starts', at: '1-5' } }
			}
		});
	});

	it.each([
		['沒有人', lib({ members: [] }), '一個動作至少要有 1 個人', { code: 'actions_no_members' }],
		[
			'同一個人放兩次',
			lib({ members: [{ memberId: 'm1', role: null }, { memberId: 'm1', role: '上層' }] }),
			'同一個人只能放一次',
			// 跟流程檢查同一句，同一個代號
			{ code: 'flow_check_twice' }
		],
		['不在名單上的人', lib({ members: [{ memberId: 'm9', role: null }] }), '找不到這個隊員', { code: 'actions_member_not_found' }],
		[
			'不存在的任務角色',
			lib({ members: [{ memberId: 'm1', role: '飛人' }] }),
			'沒有「飛人」這個任務角色',
			{ code: 'flow_check_no_role', role: '飛人' }
		],
		['不存在的段', lib({ segmentId: 's9' }), '找不到這一段', { code: 'actions_no_segment' }],
		['長度 0', lib({ length: 0 }), '動作長度要在 0.5 到 16 拍之間', { code: 'actions_length_range', min: '0.5', max: { code: 'time_length_beats', n: 16 } }],
		[
			'長度是負的',
			lib({ start: 4, length: -2 }),
			'動作長度要在 0.5 到 14 拍之間',
			{ code: 'actions_length_range', min: '0.5', max: { code: 'time_length_beats', n: 14 } }
		],
		['只剩 1 拍', lib({ start: 30, length: 0 }), '動作長度要在 0.5 到 1 拍之間', { code: 'actions_length_range', min: '0.5', max: { code: 'time_length_beat_one', n: 1 } }],
		['開始在段之前', lib({ start: -1 }), '動作的開始不能在段之前', { code: 'actions_start_before' }],
		['不在半拍上的時間', lib({ start: 1.5 }), '音樂段的時間要落在半拍上', { code: 'actions_music_half_beat' }],
		['大類不在 7 個裡面', lib({ category: 'chant' as never }), '請選大類', { code: 'actions_pick_category' }]
	])('%s就擋下', (_, input, message, why) => {
		expect(addAction(sample(), input)).toEqual({ kind: 'blocked', message, why });
	});

	it('拍點不行：照拍點的原因擋下，帶著拍點的代號', () => {
		const cue = { kind: 'count' as const, at: 0, len: 2, word: 'sideways', who: null };
		expect(addAction(sample(), lib({ cues: [cue] }))).toEqual({
			kind: 'blocked',
			message: '拍子只能是 down 或 up',
			why: { code: 'cues_count_word' }
		});
	});

	it('口號段的時間不是 0.1 秒的整數倍就擋下', () => {
		expect(addAction(sample(), lib({ segmentId: 's2', start: 0.5 }))).toEqual({
			kind: 'blocked',
			message: '口號段的時間最細 0.1 秒',
			why: { code: 'actions_chant_tenths' }
		});
	});

	it('口號段的長度單位是 0.1 秒，太短的提示寫 0.1 秒', () => {
		expect(addAction(sample(), lib({ segmentId: 's2', length: 0 }))).toEqual({
			kind: 'blocked',
			message: '動作長度要在 0.1 到 10.0 秒之間',
			why: { code: 'actions_length_range', min: '0.1', max: { code: 'time_seconds', n: '10.0' } }
		});
	});

	it('全局角色和任務角色互不影響：全局底層的人可以當上層，全局上層的人可以當底層', () => {
		const r = addAction(
			sample(),
			lib({
				members: [
					{ memberId: 'm1', role: '底層' },
					{ memberId: 'm2', role: '上層' },
					{ memberId: 'm3', role: '中層' }
				]
			})
		);
		expect(r.kind).toBe('ok');
	});
});

describe('動作名稱和備註的字數', () => {
	it('動作名稱最多 20 個字、備註最多 200 個字：加的時候和改的時候都擋，訊息說上限', () => {
		expect(addAction(sample(), lib({ name: '字'.repeat(20), note: '字'.repeat(200) })).kind).toBe('ok');
		expect(addAction(sample(), lib({ name: '字'.repeat(21) }))).toEqual({
			kind: 'blocked',
			message: '動作名稱最多 20 個字',
			why: { code: 'text_length_too_long', field: { code: 'text_length_action_name' }, max: 20 }
		});
		const flow = flowOf(addAction(sample(), lib()));
		expect(updateAction(flow, 'x1', { note: '字'.repeat(201) })).toEqual({
			kind: 'blocked',
			message: '備註最多 200 個字',
			why: { code: 'text_length_too_long', field: { code: 'text_length_note' }, max: 200 }
		});
	});

	it('開檔進來名稱、備註超過上限的動作：沒改那一欄就照收，可以改別的；改短一點（還是超過）照收，變長才擋（N08）', () => {
		const added = flowOf(addAction(sample(), lib()));
		const long = { name: '字'.repeat(600), note: '字'.repeat(600) };
		const flow = { ...added, actions: added.actions.map((a) => ({ ...a, ...long })) };
		expect(flowOf(updateAction(flow, 'x1', { ...long, start: 2 })).actions[0]).toMatchObject({ ...long, start: 2 });
		expect(updateAction(flow, 'x1', { name: '字'.repeat(599) }).kind).toBe('ok');
		expect(updateAction(flow, 'x1', { note: '字'.repeat(599) }).kind).toBe('ok');
		expect(updateAction(flow, 'x1', { name: '字'.repeat(601) }).kind).toBe('blocked');
		expect(updateAction(flow, 'x1', { note: '字'.repeat(601) }).kind).toBe('blocked');
	});

	it('開檔進來名稱超過上限、頭尾還有空白的動作：改備註不會因為名稱被去掉空白就擋下', () => {
		const added = flowOf(addAction(sample(), lib()));
		const flow = { ...added, actions: added.actions.map((a) => ({ ...a, name: ` ${'字'.repeat(30)} ` })) };
		expect(flowOf(updateAction(flow, 'x1', { note: '注意手' })).actions[0].note).toBe('注意手');
	});
});

describe('某一刻誰在做什麼、誰閒著', () => {
	/** 音樂 1 一個半拍 0.2 秒：Lib（小A 上層、小B 主底）在 0–3.2 秒；口號 1 從 6.4 秒開始，小C 騰翻在 7.4–8.4 秒。 */
	function busy(): Flow {
		let flow = flowOf(addAction(sample(), lib()));
		flow = flowOf(
			addAction(
				flow,
				lib({
					segmentId: 's2',
					category: 'tumbling',
					name: '',
					start: 10,
					length: 10,
					members: [{ memberId: 'm3', role: null }]
				})
			)
		);
		return flow;
	}

	it('動作的開始和結束秒數', () => {
		const [libAction, tumble] = busy().actions;
		expect(actionSeconds(busy(), libAction)).toEqual({ startSec: 0, endSec: 3.2 });
		const s = actionSeconds(busy(), tumble);
		expect(s.startSec).toBeCloseTo(7.4, 9);
		expect(s.endSec).toBeCloseTo(8.4, 9);
	});

	it('某個人在某一刻的動作和任務角色；動作結束那一刻就不算了', () => {
		const flow = busy();
		expect(memberActionAt(flow, 'm1', 1)).toMatchObject({ action: { id: 'x1' }, role: '上層' });
		expect(memberActionAt(flow, 'm3', 7.4)).toMatchObject({ action: { id: 'x2' }, role: null });
		expect(memberActionAt(flow, 'm1', 3.2)).toBeNull();
		expect(memberActionAt(flow, 'm3', 1)).toBeNull();
	});

	it('某一刻誰閒著（照名單順序）', () => {
		const flow = busy();
		expect(idleAt(flow, 0)).toEqual(['m3']);
		expect(idleAt(flow, 3.19)).toEqual(['m3']);
		expect(idleAt(flow, 3.2)).toEqual(['m1', 'm2', 'm3']);
		expect(idleAt(flow, 8)).toEqual(['m1', 'm2']);
	});

	it('沒有段時大家都閒著', () => {
		let flow = flowOf(createFlow({ name: '空', field: { strips: 9, layout: 'vertical' } }));
		flow = flowOf(addMembers(flow, [{ name: '小A', gender: 'F', globalRole: 'top' }]));
		expect(idleAt(flow, 0)).toEqual(['m1']);
	});

	it('某一刻在空中第幾層（看任務角色，跟全局角色無關）：中層、上層、支撐第 2 層，三層第 3 層，地上的人不列', () => {
		let flow = sample();
		flow = flowOf(addMembers(flow, ['小D', '小E', '小F'].map((name) => ({ name, gender: 'F' as const, globalRole: 'base' as const }))));
		flow = flowOf(
			addAction(
				flow,
				lib({
					category: 'pyramid',
					members: [
						{ memberId: 'm1', role: '三層' },
						{ memberId: 'm2', role: '中層' },
						{ memberId: 'm3', role: '底層' },
						{ memberId: 'm4', role: '支撐' },
						{ memberId: 'm5', role: '上層' },
						{ memberId: 'm6', role: '保護' }
					]
				})
			)
		);
		expect(layersAt(flow, 1)).toEqual({ m1: 3, m2: 2, m4: 2, m5: 2 });
		expect(layersAt(flow, 4)).toEqual({});
	});
});

describe('疊在同一點的提醒', () => {
	/** m1–m6 站在 at 給的位置，沒寫的站在遠遠的不同地方。 */
	function placed(at: Record<string, Position>): Flow {
		let flow = sample();
		flow = flowOf(addMembers(flow, ['小D', '小E', '小F'].map((name) => ({ name, gender: 'F' as const, globalRole: 'base' as const }))));
		const pos = Object.fromEntries(flow.members.map((m, i) => [m.id, at[m.id] ?? ([i * 2 - 5, 3] as Position)]));
		return flowOf(setPositions(flow, flow.formations[0].id, pos));
	}
	const names = (groups: { name: string }[][]) => groups.map((g) => g.map((m) => m.name));

	it('同一個金字塔裡不同層疊在一起是正常的，不提醒', () => {
		let flow = placed({ m1: [0, 0], m2: [0, 0], m3: [0, 0] });
		const members = [
			{ memberId: 'm1', role: '三層' },
			{ memberId: 'm2', role: '中層' },
			{ memberId: 'm3', role: '底層' }
		];
		flow = flowOf(addAction(flow, lib({ category: 'pyramid', members })));
		expect(stackedAt(flow, 1)).toEqual([]);
		// 動作結束後還疊著：提醒
		expect(names(stackedAt(flow, 4))).toEqual([['小A', '小B', '小C']]);
	});

	it('同一層的兩個人疊在一起照樣提醒，把整疊的人都寫出來', () => {
		let flow = placed({ m1: [0, 0], m2: [0, 0], m3: [0, 0] });
		const members = [
			{ memberId: 'm1', role: '上層' },
			{ memberId: 'm2', role: '底層' },
			{ memberId: 'm3', role: '主底' }
		];
		flow = flowOf(addAction(flow, lib({ members })));
		expect(names(stackedAt(flow, 1))).toEqual([['小A', '小B', '小C']]);
	});

	it('不同動作的人、或不是撐人的動作，不同層疊在一起也提醒', () => {
		let flow = placed({ m1: [0, 0], m2: [0, 0], m4: [2, 0], m5: [2, 0] });
		flow = flowOf(addAction(flow, lib({ members: [{ memberId: 'm1', role: '上層' }] })));
		flow = flowOf(addAction(flow, lib({ name: '另一個', members: [{ memberId: 'm2', role: '底層' }] })));
		flow = flowOf(
			addAction(
				flow,
				lib({ category: 'dance', name: '舞', members: [{ memberId: 'm4', role: '上層' }, { memberId: 'm5', role: '底層' }] })
			)
		);
		expect(names(stackedAt(flow, 1))).toEqual([['小A', '小B'], ['小D', '小E']]);
	});
});

describe('新動作預設的時間', () => {
	it('從播放頭那一格開始，音樂段一個八拍、口號段 3 秒，不超出段尾', () => {
		const flow = sample();
		expect(actionSlotAt(flow, 1)).toEqual({ segmentId: 's1', start: 5, length: 16 });
		expect(actionSlotAt(flow, 6)).toEqual({ segmentId: 's1', start: 30, length: 2 });
		expect(actionSlotAt(flow, 6.4)).toEqual({ segmentId: 's2', start: 0, length: 30 });
	});

	it('沒有段時是 null', () => {
		const flow = flowOf(createFlow({ name: '空', field: { strips: 9, layout: 'vertical' } }));
		expect(actionSlotAt(flow, 0)).toBeNull();
	});
});

describe('改動作、刪動作', () => {
	it('改動作照新增的規則檢查：改到跟別的動作重疊就擋下', () => {
		let flow = flowOf(addAction(sample(), lib({ start: 0, length: 8 })));
		flow = flowOf(addAction(flow, lib({ name: 'Ext', start: 8, length: 8 })));
		expect(updateAction(flow, 'x2', { start: 6 })).toEqual({
			kind: 'blocked',
			message: '小A、小B 同一時間已經在「技巧·Lib」裡：上一個動作在 1-5 才結束',
			why: {
				code: 'actions_clash',
				names: { code: 'members_list', first: '小A', rest: '小B' },
				action: { code: 'action_label', category: { code: 'category_stunt' }, name: 'Lib' },
				where: { code: 'actions_previous_ends', at: '1-5' }
			}
		});
		const moved = flowOf(updateAction(flow, 'x2', { start: 10, note: '慢一點' }));
		expect(moved.actions[1]).toMatchObject({ id: 'x2', start: 10, length: 8, note: '慢一點' });
		// 自己跟自己不算重疊
		expect(updateAction(moved, 'x2', { length: 6 }).kind).toBe('ok');
	});

	it('改人和任務角色；改到沒人就擋下', () => {
		const flow = flowOf(addAction(sample(), lib()));
		const r = flowOf(updateAction(flow, 'x1', { members: [{ memberId: 'm3', role: '騰翻' }] }));
		expect(r.actions[0].members).toEqual([{ memberId: 'm3', role: '騰翻' }]);
		expect(updateAction(flow, 'x1', { members: [] })).toEqual({
			kind: 'blocked',
			message: '一個動作至少要有 1 個人',
			why: { code: 'actions_no_members' }
		});
	});

	it('辨識色：挑了就存；拿掉（null 或空的）就回到用大類的顏色，不留欄位；undefined 是沒給，不改', () => {
		const flow = flowOf(addAction(sample(), lib({ color: '#1565c0' })));
		expect(flow.actions[0].color).toBe('#1565c0');
		const cleared = flowOf(updateAction(flow, 'x1', { color: null }));
		expect('color' in cleared.actions[0]).toBe(false);
		const kept = flowOf(updateAction(flow, 'x1', { color: undefined, note: '快' }));
		expect(kept.actions[0].color).toBe('#1565c0');
		const none = flowOf(addAction(sample(), lib({ color: null })));
		expect('color' in none.actions[0]).toBe(false);
		const blank = flowOf(addAction(sample(), lib({ color: '' })));
		expect('color' in blank.actions[0]).toBe(false);
	});

	it('刪掉動作', () => {
		const flow = flowOf(addAction(sample(), lib()));
		expect(flowOf(deleteAction(flow, 'x1')).actions).toEqual([]);
		expect(deleteAction(flow, 'x9')).toEqual({ kind: 'blocked', message: '找不到這個動作', why: { code: 'actions_not_found' } });
		expect(updateAction(flow, 'x9', { note: '慢一點' })).toEqual({
			kind: 'blocked',
			message: '找不到這個動作',
			why: { code: 'actions_not_found' }
		});
	});
});

describe('拖色條：移動、改長度', () => {
	it('移到最近的半拍；動作還是在原來那一段', () => {
		const flow = flowOf(addAction(sample(), lib({ start: 0, length: 8 })));
		// 一個半拍 0.2 秒：1.05 秒最近的是第 5 個半拍（1.0 秒）
		const moved = flowOf(moveAction(flow, 'x1', 1.05));
		expect(moved.actions[0]).toMatchObject({ segmentId: 's1', start: 5, length: 8 });
	});

	it('口號段移到最近的 0.1 秒', () => {
		const flow = flowOf(addAction(sample(), lib({ segmentId: 's2', start: 0, length: 30 })));
		// 口號 1 從 6.4 秒開始
		expect(flowOf(moveAction(flow, 'x1', 7.66)).actions[0].start).toBe(13);
	});

	it('拖過段尾：動作停在段尾（裁短），不是整個彈回去', () => {
		const flow = flowOf(addAction(sample(), lib({ start: 0, length: 8 })));
		// 6 秒是第 30 個半拍，段尾在 32：只留 2 個半拍
		expect(flowOf(moveAction(flow, 'x1', 6)).actions[0]).toMatchObject({ segmentId: 's1', start: 30, length: 2 });
	});

	it('拖到段外（開始已經在段尾後面、段之前）：停在段內最後（最前）放得下的地方，長度不變，帶 across（U40）', () => {
		const flow = flowOf(addAction(sample(), lib({ start: 4, length: 8 })));
		// 段尾在 32（6.4 秒）：開始 32 放不下，停在 24
		const later = moveAction(flow, 'x1', 6.4);
		expect(later).toMatchObject({ kind: 'ok', across: true });
		expect(flowOf(later).actions[0]).toMatchObject({ segmentId: 's1', start: 24, length: 8 });
		const earlier = moveAction(flow, 'x1', -0.4);
		expect(earlier).toMatchObject({ kind: 'ok', across: true });
		expect(flowOf(earlier).actions[0]).toMatchObject({ start: 0, length: 8 });
		// 段內：不帶 across
		expect(moveAction(flow, 'x1', 1)).toMatchObject({ kind: 'ok', across: false });
		// 跟段一樣長的動作：停在段頭
		const long = flowOf(addAction(sample(), lib({ start: 0, length: 32 })));
		expect(flowOf(moveAction(long, 'x1', 7)).actions[0]).toMatchObject({ start: 0, length: 32 });
	});

	it('停在段內放得下的地方撞到同一人就擋下', () => {
		let flow = flowOf(addAction(sample(), lib({ start: 0, length: 8 })));
		flow = flowOf(addAction(flow, lib({ name: 'Ext', start: 20, length: 8 })));
		expect(moveAction(flow, 'x1', 6.4).kind).toBe('blocked');
	});

	it('撞到同一人就擋下', () => {
		let flow = flowOf(addAction(sample(), lib({ start: 0, length: 8 })));
		flow = flowOf(addAction(flow, lib({ name: 'Ext', start: 16, length: 8 })));
		expect(moveAction(flow, 'x1', 2.2)).toEqual({
			kind: 'blocked',
			message: '小A、小B 同一時間已經在「技巧·Ext」裡：下一個動作從 2-1 就開始',
			why: {
				code: 'actions_clash',
				names: { code: 'members_list', first: '小A', rest: '小B' },
				action: { code: 'action_label', category: { code: 'category_stunt' }, name: 'Ext' },
				where: { code: 'actions_next_starts', at: '2-1' }
			}
		});
	});

	it('拉右邊改長度：結束吸到最近的半拍；拉到 0 就擋下，拉過段尾停在段尾', () => {
		const flow = flowOf(addAction(sample(), lib({ start: 4, length: 8 })));
		// 開始 0.8 秒；結束拉到 3.25 秒 → 長度 12 個半拍（結束 3.2 秒）
		expect(flowOf(resizeAction(flow, 'x1', 3.25)).actions[0]).toMatchObject({ start: 4, length: 12 });
		expect(resizeAction(flow, 'x1', 0.81)).toEqual({
			kind: 'blocked',
			message: '動作長度要在 0.5 到 14 拍之間',
			why: { code: 'actions_length_range', min: '0.5', max: { code: 'time_length_beats', n: 14 } }
		});
		expect(flowOf(resizeAction(flow, 'x1', 7)).actions[0]).toMatchObject({ start: 4, length: 28 });
	});

	it('找不到動作就擋下', () => {
		expect(moveAction(sample(), 'x9', 0)).toEqual({ kind: 'blocked', message: '找不到這個動作', why: { code: 'actions_not_found' } });
		expect(resizeAction(sample(), 'x9', 0)).toEqual({ kind: 'blocked', message: '找不到這個動作', why: { code: 'actions_not_found' } });
	});
});

describe('選人捷徑', () => {
	it('上一個動作：播放頭以前結束的動作，越晚結束越前面；同時結束的，晚開始的在前；還沒做完的不算', () => {
		let flow = flowOf(addAction(sample(), lib({ start: 0, length: 8 }))); // x1 結束 1.6 秒
		flow = flowOf(addAction(flow, lib({ name: 'Ext', start: 8, length: 8 }))); // x2 結束 3.2 秒
		flow = flowOf(
			addAction(flow, lib({ name: '跳', start: 12, length: 4, members: [{ memberId: 'm3', role: null }] }))
		); // x3 也結束 3.2 秒，晚開始
		flow = flowOf(
			addAction(flow, lib({ name: '翻', start: 16, length: 8, members: [{ memberId: 'm3', role: null }] }))
		); // x4 3.2–4.8 秒
		expect(previousActions(flow, 4).map((a) => a.id)).toEqual(['x3', 'x2', 'x1']);
		expect(previousActions(flow, 3.2).map((a) => a.id)).toEqual(['x3', 'x2', 'x1']);
		expect(previousActions(flow, 3.1).map((a) => a.id)).toEqual(['x1']);
		expect(previousActions(flow, 0)).toEqual([]);
	});

	it('全隊、全部底層、全部上層（看全局角色）、這一拍沒在動作裡的人，照名單順序', () => {
		const flow = flowOf(addAction(sample(), lib({ start: 0, length: 8 })));
		expect(memberGroup(flow, 'all', 0)).toEqual(['m1', 'm2', 'm3']);
		expect(memberGroup(flow, 'base', 0)).toEqual(['m2', 'm3']);
		expect(memberGroup(flow, 'top', 0)).toEqual(['m1']);
		expect(memberGroup(flow, 'idle', 0)).toEqual(['m3']);
		expect(memberGroup(flow, 'idle', 2)).toEqual(['m1', 'm2', 'm3']);
	});
});
