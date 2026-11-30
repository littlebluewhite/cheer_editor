// 會清掉紀錄的改動先問：刪動作、段縮短、換大類、組換了人、騰翻跳躍拿掉人、改隊員名字、刪隊員。
import { describe, expect, it } from 'vitest';
import {
	addMembers,
	addPhase,
	deleteAction,
	deleteMember,
	deletePhase,
	markPhaseBeats,
	recordAttempt,
	setSquad,
	squadNumber,
	updateAction,
	updateMember,
	updateSegment,
	type Flow,
	type NewAttempt
} from './index';
import { flowOf, ratedSample, squadNumbers } from '../test-flows';

/** 共用的 ratedSample，x1 的環節挪到前 4 拍（p1 上法 1-1、p2 中段 1-2 到 1-3、p3 下法 1-4），動作變短到 4 拍也切不到。 */
function sample(): Flow {
	let flow = ratedSample();
	for (const [phaseId, at, len] of [['p1', 0, 2], ['p2', 2, 4], ['p3', 6, 2]] as const) {
		flow = flowOf(markPhaseBeats(flow, 'x1', phaseId, at, len));
	}
	return flow;
}

const drill = (who: string, marks: NewAttempt['marks']): NewAttempt => ({
	date: '2026-11-04',
	who,
	practice: 'drill',
	whole: true,
	marks
});

/** x1：t1 第 1 組、t2 第 2 組、t3 第 1 組；x2：t4 小美、t5 小A。 */
function recorded(): Flow {
	let flow = sample();
	flow = flowOf(recordAttempt(flow, 'x1', drill('g1', { p1: '✓' })));
	flow = flowOf(recordAttempt(flow, 'x1', drill('g2', { p1: '✓' })));
	flow = flowOf(recordAttempt(flow, 'x1', drill('g1', { p2: '✗' })));
	flow = flowOf(recordAttempt(flow, 'x2', drill('m1', { p4: '✓' })));
	return flowOf(recordAttempt(flow, 'x2', drill('m2', { p4: '✗' })));
}

const action = (flow: Flow, id: string) => flow.actions.find((a) => a.id === id)!;
const ids = (flow: Flow, id: string) => action(flow, id).successRate!.records.map((r) => r.id);
const x1Members = () => sample().actions[0].members;

describe('沒有紀錄會被動到：不問，跟以前一樣', () => {
	it.each([
		['刪動作', (f: Flow) => deleteAction(f, 'x1')],
		['換大類', (f: Flow) => updateAction(f, 'x1', { category: 'tumbling' })],
		['設組換到別組', (f: Flow) => setSquad(f, 'x1', ['m1'], 2)],
		['騰翻拿掉人', (f: Flow) => updateAction(f, 'x2', { members: [{ memberId: 'm1', role: '騰翻' }] })],
		['改隊員名字', (f: Flow) => updateMember(f, 'm1', { name: '小芳芳' })]
	])('%s', (_, run) => {
		expect(run(sample()).kind).toBe('ok');
	});

	it('有紀錄，但改的事動不到紀錄（換任務角色、改性別、組外的人換組）', () => {
		const flow = recorded();
		const roles = x1Members().map((m) => ({ ...m, role: m.memberId === 'm2' ? '側底' : m.role }));
		expect(updateAction(flow, 'x1', { members: roles }).kind).toBe('ok');
		expect(updateMember(flow, 'm1', { gender: 'M' }).kind).toBe('ok');
		expect(updateMember(flow, 'm1', { name: ' 小美 ' }).kind).toBe('ok');
	});
});

describe('刪動作', () => {
	it('有紀錄：要確認，寫會清掉幾次；確定後刪掉', () => {
		const flow = recorded();
		expect(deleteAction(flow, 'x2')).toEqual({
			kind: 'confirm',
			message: '刪掉動作「騰翻」會清掉 2 次紀錄（清掉的紀錄按「復原」會回來）',
			why: { code: 'actions_delete_records', action: { code: 'category_tumbling' }, count: 2, undoable: { code: 'records_undoable' } },
			items: []
		});
		expect(flowOf(deleteAction(flow, 'x2', { confirmed: true })).actions.map((a) => a.id)).toEqual(['x1']);
	});

	it('只有 1 次紀錄：英文寫單數，另一個代號', () => {
		const flow = flowOf(recordAttempt(sample(), 'x2', drill('m1', { p4: '✓' })));
		expect(deleteAction(flow, 'x2')).toEqual({
			kind: 'confirm',
			message: '刪掉動作「騰翻」會清掉 1 次紀錄（清掉的紀錄按「復原」會回來）',
			why: { code: 'actions_delete_records_one', action: { code: 'category_tumbling' }, count: 1, undoable: { code: 'records_undoable' } },
			items: []
		});
	});

	it('段縮短連帶刪動作：確認訊息加上會清掉幾次', () => {
		const r = updateSegment(recorded(), 's1', { eights: 2 });
		expect(r.kind).toBe('confirm');
		expect(r.kind === 'confirm' && r.message).toBe('音樂 1 縮短成 2 個八拍（6.4 秒）後，放不進段裡的刪掉，會一起清掉 2 次紀錄（清掉的紀錄按「復原」會回來）');
	});

	it('段縮短裁短動作：環節照動作變短的規則切短或刪掉；有紀錄的環節會不見時，確認訊息寫會清掉幾次', () => {
		// 1 拍 = 2 個半拍：x1 裁短成 1 拍，p1（1-1）留著，p2（1-2 到 1-3）、p3（1-4）刪掉；t3 只記了 p2，整次不見。x2 在段外。
		expect(updateSegment(recorded(), 's1', { eights: 1, lastBeats: 1 })).toEqual({
			kind: 'confirm',
			message: '音樂 1 縮短成 1 拍（0.4 秒）後，超出段尾的動作裁短到段尾，放不進段裡的刪掉，會一起清掉 3 次紀錄（清掉的紀錄按「復原」會回來）',
			why: {
				code: 'segment_shrink_records',
				segment: { code: 'time_segment_music', n: 1 },
				length: { code: 'segment_new_length', length: { code: 'time_length_beat_one', n: 1 }, sec: { code: 'time_seconds', n: '0.4' } },
				what: { code: 'segment_shrink_both' },
				lost: { code: 'records_loss_reps', reps: { code: 'records_reps', n: 3 } },
				undoable: { code: 'records_undoable' }
			},
			items: ['裁短：動作「技巧·Lib」（1-1 起）8 拍 → 1 拍，會刪掉 2 個環節（清掉 1 次的記號）', '刪掉：動作「騰翻」（3-1 起）'],
			whyItems: [
				{
					code: 'segment_trim_item_fallout',
					action: { code: 'action_label', category: { code: 'category_stunt' }, name: 'Lib' },
					from: { code: 'time_from', at: '1-1' },
					before: { code: 'time_length_beats', n: 8 },
					after: { code: 'time_length_beat_one', n: 1 },
					will: {
						code: 'phase_beats_dropped_marks',
						dropped: { code: 'phase_beats_dropped', n: 2 },
						marks: { code: 'records_marks_one', n: 1 }
					}
				},
				{ code: 'segment_drop_action', action: { code: 'category_tumbling' }, from: { code: 'time_from', at: '3-1' } }
			],
			confirmLabel: '確定刪除',
			confirmWhy: { code: 'segment_confirm_delete' }
		});
		const flow = flowOf(updateSegment(recorded(), 's1', { eights: 1, lastBeats: 1 }, { confirmed: true }));
		expect(action(flow, 'x1').successRate!.phases.map((p) => [p.id, p.beats])).toEqual([['p1', { at: 0, len: 2 }]]);
		expect(ids(flow, 'x1')).toEqual(['t1', 't2']);
	});

	it('段縮短裁短動作，切到的環節有記號但那次還有別的記號：確認訊息寫會清掉幾次的記號', () => {
		// 3 拍：p3（1-4）刪掉；那次還記了 p1，紀錄留著
		const flow = flowOf(recordAttempt(sample(), 'x1', drill('g1', { p1: '✓', p3: '✗' })));
		const r = updateSegment(flow, 's1', { eights: 1, lastBeats: 3 });
		expect(r.kind === 'confirm' && r.message).toBe('音樂 1 縮短成 3 拍（1.2 秒）後，超出段尾的動作裁短到段尾，放不進段裡的刪掉，會清掉 1 次的記號（清掉的紀錄按「復原」會回來）');
		const after = flowOf(updateSegment(flow, 's1', { eights: 1, lastBeats: 3 }, { confirmed: true }));
		expect(action(after, 'x1').successRate!.records.map((r) => r.marks)).toEqual([{ p1: '✓' }]);
	});

	it('段縮短又刪掉有紀錄的動作、又清掉別次的記號：確認訊息兩個都寫', () => {
		// 3 拍：x2 在段外整個刪掉（2 次紀錄）；x1 的 p3（1-4）刪掉，新記的那次還有 p1，只清掉記號
		const flow = flowOf(recordAttempt(recorded(), 'x1', drill('g1', { p1: '✓', p3: '✗' })));
		const r = updateSegment(flow, 's1', { eights: 1, lastBeats: 3 });
		expect(r.kind === 'confirm' && r.message).toBe(
			'音樂 1 縮短成 3 拍（1.2 秒）後，超出段尾的動作裁短到段尾，放不進段裡的刪掉，會一起清掉 2 次紀錄和 1 次的記號（清掉的紀錄按「復原」會回來）'
		);
		expect(r.kind === 'confirm' && r.why).toMatchObject({
			code: 'segment_shrink_records',
			lost: { code: 'records_loss_both', reps: { code: 'records_reps', n: 2 }, marks: { code: 'records_marks_one', n: 1 } },
			undoable: { code: 'records_undoable' }
		});
	});

	it('段縮短：只剩空著的環節的那一次整筆不見，另一次少了記號，兩個次數都照真的算（N26）', () => {
		// t1 上法 ✗、中段和下法空著；刪掉上法、在 1-1 加一個新的上法，t1 只剩空著的中段、下法。t2 新上法 ✓、下法 ✓。
		let flow = flowOf(recordAttempt(sample(), 'x1', drill('g1', { p1: '✗' })));
		flow = flowOf(deletePhase(flow, 'x1', 'p1', { confirmed: true }));
		const added = addPhase(flow, 'x1', { kind: 'load', name: '', beats: { at: 0, len: 2 } });
		if (added.kind !== 'ok') throw new Error('加不了環節');
		flow = flowOf(recordAttempt(added.flow, 'x1', drill('g1', { [added.id]: '✓', p3: '✓' })));
		// 1 拍：中段、下法刪掉；t1 整筆不見，t2 少了下法的記號
		const r = updateSegment(flow, 's1', { eights: 1, lastBeats: 1 });
		expect(r.kind === 'confirm' && r.message).toBe(
			'音樂 1 縮短成 1 拍（0.4 秒）後，超出段尾的動作裁短到段尾，放不進段裡的刪掉，會一起清掉 1 次紀錄和 1 次的記號（清掉的紀錄按「復原」會回來）'
		);
	});

	it('段縮短裁短動作，切到的環節沒有記號：確認訊息不說紀錄', () => {
		// 3 拍：p3（1-4）刪掉，沒有記號
		const r = updateSegment(recorded(), 's1', { eights: 1, lastBeats: 3 });
		expect(r.kind === 'confirm' && r.message).toBe('音樂 1 縮短成 3 拍（1.2 秒）後，超出段尾的動作裁短到段尾，放不進段裡的刪掉，會一起清掉 2 次紀錄（清掉的紀錄按「復原」會回來）');
		expect(r.kind === 'confirm' && r.items[0]).toBe('裁短：動作「技巧·Lib」（1-1 起）8 拍 → 3 拍，會刪掉 1 個環節');
	});
});

describe('換大類，算法從一組一起變成每個人自己算（或反過來）', () => {
	it('技巧換成騰翻：要確認，列出每組幾次；確定後清掉紀錄、拿掉組', () => {
		const flow = recorded();
		expect(updateAction(flow, 'x1', { category: 'tumbling' })).toEqual({
			kind: 'confirm',
			message: '動作「技巧·Lib」換成騰翻，變成每個人自己算，會清掉 3 次紀錄（清掉的紀錄按「復原」會回來）',
			why: {
				code: 'settle_action_records',
				action: { code: 'action_label', category: { code: 'category_stunt' }, name: 'Lib' },
				records: {
					code: 'settle_records',
					records: { code: 'settle_records_lost', why: { code: 'settle_records_why_per_person', category: { code: 'category_tumbling' } }, count: 3 },
					undoable: { code: 'records_undoable' }
				}
			},
			items: ['第 1 組 小美：2 次', '第 2 組 小芳：1 次'],
			whyItems: expect.any(Array)
		});
		const changed = action(flowOf(updateAction(flow, 'x1', { category: 'tumbling' }, { confirmed: true })), 'x1');
		expect(changed.successRate!.records).toEqual([]);
		expect(changed.members.some((m) => 'squad' in m)).toBe(false);
	});

	it('騰翻換成技巧：要確認；確定後清掉紀錄，動作裡的人全部進第 1 組', () => {
		const flow = recorded();
		const r = updateAction(flow, 'x2', { category: 'stunt' });
		expect(r.kind === 'confirm' && r.message).toBe('動作「騰翻」換成技巧，變成一組一起算，會清掉 2 次紀錄（清掉的紀錄按「復原」會回來）');
		expect(r.kind === 'confirm' && r.why).toEqual({
			code: 'settle_action_records',
			action: { code: 'category_tumbling' },
			records: {
				code: 'settle_records',
				records: { code: 'settle_records_lost', why: { code: 'settle_records_why_together', category: { code: 'category_stunt' } }, count: 2 },
				undoable: { code: 'records_undoable' }
			}
		});
		const changed = flowOf(updateAction(flow, 'x2', { category: 'stunt' }, { confirmed: true }));
		expect(ids(changed, 'x2')).toEqual([]);
		expect(squadNumbers(action(changed, 'x2'))).toEqual([1, 1]);
	});

	it('一組一起算的大類之間換（技巧換成金字塔）：不問，紀錄留著', () => {
		expect(ids(flowOf(updateAction(recorded(), 'x1', { category: 'pyramid' })), 'x1')).toEqual(['t1', 't2', 't3']);
	});
});

describe('一組的人變了，而那組有紀錄：保留舊紀錄或清掉重算（清掉的紀錄按「復原」會回來）', () => {
	it('設組把小美換到第 3 組：問保留還是清掉，列出那組幾次', () => {
		expect(setSquad(recorded(), 'x1', ['m1'], 3)).toEqual({
			kind: 'choose',
			message: '動作「技巧·Lib」有紀錄的組換了人：保留舊紀錄，還是清掉重算？（清掉的紀錄按「復原」會回來）',
			why: {
				code: 'settle_action_records',
				action: { code: 'action_label', category: { code: 'category_stunt' }, name: 'Lib' },
				records: { code: 'settle_records', records: { code: 'settle_changed_squads' }, undoable: { code: 'records_undoable' } }
			},
			items: ['第 1 組 小美：2 次'],
			whyItems: expect.any(Array)
		});
	});

	it('保留：紀錄留著；清掉：那組的紀錄清掉，別組的不動', () => {
		const flow = recorded();
		expect(ids(flowOf(setSquad(flow, 'x1', ['m1'], 3, { records: 'keep' })), 'x1')).toEqual(['t1', 't2', 't3']);
		expect(ids(flowOf(setSquad(flow, 'x1', ['m1'], 3, { records: 'clear' })), 'x1')).toEqual(['t2']);
	});

	it('小美從第 1 組換到第 2 組：兩組都換了人，清掉就兩組都清', () => {
		const flow = recorded();
		const r = setSquad(flow, 'x1', ['m1'], 2);
		expect(r.kind === 'choose' && r.items).toEqual(['第 1 組 小美：2 次', '第 2 組 小芳：1 次']);
		expect(ids(flowOf(setSquad(flow, 'x1', ['m1'], 2, { records: 'clear' })), 'x1')).toEqual([]);
	});

	it('一次換好幾個人的組：只問一次，列出每個換了人的組', () => {
		const r = setSquad(recorded(), 'x1', ['m1', 'm3'], 3);
		expect(r.kind === 'choose' && r.items).toEqual(['第 1 組 小美：2 次', '第 2 組 小芳：1 次']);
	});

	it('拿掉人（組還有人）：問保留還是清掉', () => {
		const members = x1Members().filter((m) => m.memberId !== 'm2');
		const flow = recorded();
		expect(updateAction(flow, 'x1', { members }).kind).toBe('choose');
		expect(ids(flowOf(updateAction(flow, 'x1', { members }, { records: 'keep' })), 'x1')).toEqual(['t1', 't2', 't3']);
		expect(ids(flowOf(updateAction(flow, 'x1', { members }, { records: 'clear' })), 'x1')).toEqual(['t2']);
	});

	it('加人到有紀錄的組（從別的動作複製人也一樣是換整份人）：問保留還是清掉', () => {
		const flow = flowOf(addMembers(recorded(), [{ name: '小C', gender: 'M', globalRole: 'base' }]));
		const members = [...action(flow, 'x1').members, { memberId: 'm5', role: '側底', squad: 'g2' }];
		expect(updateAction(flow, 'x1', { members }).kind).toBe('choose');
		expect(ids(flowOf(updateAction(flow, 'x1', { members }, { records: 'keep' })), 'x1')).toEqual(['t1', 't2', 't3']);
		expect(ids(flowOf(updateAction(flow, 'x1', { members }, { records: 'clear' })), 'x1')).toEqual(['t1', 't3']);
	});

	it('一組的人全被拿掉：沒得保留，只問會清掉幾次', () => {
		const members = x1Members().filter((m) => m.memberId !== 'm3' && m.memberId !== 'm4');
		const flow = recorded();
		expect(updateAction(flow, 'x1', { members })).toEqual({
			kind: 'confirm',
			message: '動作「技巧·Lib」換了人，會清掉 1 次紀錄（清掉的紀錄按「復原」會回來）',
			why: {
				code: 'settle_action_records',
				action: { code: 'action_label', category: { code: 'category_stunt' }, name: 'Lib' },
				records: {
					code: 'settle_records',
					records: { code: 'settle_records_lost_one', why: { code: 'settle_records_why_people' }, count: 1 },
					undoable: { code: 'records_undoable' }
				}
			},
			items: ['第 2 組 小芳：1 次'],
			whyItems: expect.any(Array)
		});
		expect(ids(flowOf(updateAction(flow, 'x1', { members }, { confirmed: true })), 'x1')).toEqual(['t1', 't3']);
	});

	it('一組沒人了、另一組換了人：會清掉的和要選的一起問，選保留只留換了人的那組', () => {
		// 第 2 組（小芳、小B）整組拿掉：t2 一定清掉；第 1 組拿掉小A：t1、t3 要選。
		const members = x1Members().filter((m) => m.memberId === 'm1');
		const flow = recorded();
		expect(updateAction(flow, 'x1', { members })).toEqual({
			kind: 'choose',
			message:
				'動作「技巧·Lib」換了人，會清掉 1 次紀錄；有紀錄的組換了人：保留舊紀錄，還是清掉重算？（清掉的紀錄按「復原」會回來）',
			why: {
				code: 'settle_action_records',
				action: { code: 'action_label', category: { code: 'category_stunt' }, name: 'Lib' },
				records: {
					code: 'settle_records',
					records: {
						code: 'settle_then',
						a: { code: 'settle_records_lost_one', why: { code: 'settle_records_why_people' }, count: 1 },
						b: { code: 'settle_changed_squads' }
					},
					undoable: { code: 'records_undoable' }
				}
			},
			items: ['第 2 組 小芳：1 次', '第 1 組 小美：2 次'],
			whyItems: expect.any(Array)
		});
		expect(ids(flowOf(updateAction(flow, 'x1', { members }, { records: 'keep' })), 'x1')).toEqual(['t1', 't3']);
		expect(ids(flowOf(updateAction(flow, 'x1', { members }, { records: 'clear' })), 'x1')).toEqual([]);
	});

	it('變短又換了人：拍點和紀錄一起問', () => {
		const members = x1Members().filter((m) => m.memberId !== 'm2');
		const cues = [{ kind: 'count' as const, at: 14, len: 2, word: 'down', who: null }];
		const flow = flowOf(updateAction(recorded(), 'x1', { cues }));
		const r = updateAction(flow, 'x1', { members, length: 8 });
		expect(r.kind).toBe('choose');
		expect(r.kind === 'choose' && r.message).toBe(
			'動作「技巧·Lib」變短，會拿掉 1 個拍點；有紀錄的組換了人：保留舊紀錄，還是清掉重算？（清掉的紀錄按「復原」會回來）'
		);
		expect(r.kind === 'choose' && r.why).toEqual({
			code: 'settle_then',
			a: {
				code: 'settle_fallout',
				action: { code: 'action_label', category: { code: 'category_stunt' }, name: 'Lib' },
				why: { code: 'settle_why_shorter' },
				will: { code: 'settle_cues_removed_one', n: 1 }
			},
			b: { code: 'settle_records', records: { code: 'settle_changed_squads' }, undoable: { code: 'records_undoable' } }
		});
		const kept = action(flowOf(updateAction(flow, 'x1', { members, length: 8 }, { records: 'keep' })), 'x1');
		expect(kept.cues).toEqual([]);
		expect(kept.successRate!.records.length).toBe(3);
	});
});

describe('騰翻、跳躍的動作拿掉有紀錄的人', () => {
	it('要確認；確定後清掉他的紀錄', () => {
		const flow = recorded();
		const members = [{ memberId: 'm1', role: '騰翻' }];
		expect(updateAction(flow, 'x2', { members })).toEqual({
			kind: 'confirm',
			message: '動作「騰翻」換了人，會清掉 1 次紀錄（清掉的紀錄按「復原」會回來）',
			why: {
				code: 'settle_action_records',
				action: { code: 'category_tumbling' },
				records: {
					code: 'settle_records',
					records: { code: 'settle_records_lost_one', why: { code: 'settle_records_why_people' }, count: 1 },
					undoable: { code: 'records_undoable' }
				}
			},
			items: ['小A：1 次'],
			whyItems: expect.any(Array)
		});
		expect(ids(flowOf(updateAction(flow, 'x2', { members }, { confirmed: true })), 'x2')).toEqual(['t4']);
	});
});

describe('改隊員名字（候補上場），而他有紀錄', () => {
	it('問保留還是清掉，列出他在的組和他自己的紀錄', () => {
		expect(updateMember(recorded(), 'm1', { name: '小芳芳' })).toEqual({
			kind: 'choose',
			message: '小美 改名成「小芳芳」，他在的組和他自己有 3 次紀錄：只是改錯字就保留舊紀錄，換了人就清掉重算（清掉的紀錄按「復原」會回來）',
			why: { code: 'members_rename_records', name: '小美', newName: '小芳芳', count: 3, undoable: { code: 'records_undoable' } },
			items: ['動作「技巧·Lib」第 1 組 小美：2 次', '動作「騰翻」小美：1 次'],
			whyItems: [
				{ code: 'members_record_item', action: { code: 'action_label', category: { code: 'category_stunt' }, name: 'Lib' }, item: { code: 'success_rate_records', name: { code: 'success_rate_squad_named', n: 1, name: '小美' }, n: 2 } },
				{ code: 'members_record_item', action: { code: 'category_tumbling' }, item: { code: 'success_rate_records_one', name: '小美', n: 1 } }
			]
		});
	});

	it('保留：只改名字；清掉：清掉他在的每一組和他自己的紀錄', () => {
		const flow = recorded();
		const kept = flowOf(updateMember(flow, 'm1', { name: '小芳芳' }, { records: 'keep' }));
		expect(kept.members[0].name).toBe('小芳芳');
		expect([ids(kept, 'x1'), ids(kept, 'x2')]).toEqual([['t1', 't2', 't3'], ['t4', 't5']]);
		const cleared = flowOf(updateMember(flow, 'm1', { name: '小芳芳' }, { records: 'clear' }));
		expect(cleared.members[0].name).toBe('小芳芳');
		expect([ids(cleared, 'x1'), ids(cleared, 'x2')]).toEqual([['t2'], ['t5']]);
	});

	it('名字其實沒變（問完之前按了復原）還回答清掉：動作和紀錄都不動', () => {
		const flow = recorded();
		const same = flowOf(updateMember(flow, 'm1', { name: '小美' }, { records: 'clear' }));
		expect(same.actions).toEqual(flow.actions);
	});
});

describe('改隊員名字：他在動作裡沒分組', () => {
	it('只有一組的動作：不算他的紀錄，清掉重算也不會把他放進那一組', () => {
		let flow = flowOf(setSquad(recorded(), 'x1', ['m3', 'm4'], 1, { records: 'keep' }));
		flow = flowOf(setSquad(flow, 'x1', ['m1'], null, { records: 'keep' }));
		const r = updateMember(flow, 'm1', { name: '小芳芳' });
		expect(r.kind === 'choose' && r.items).toEqual(['動作「騰翻」小美：1 次']);
		const cleared = flowOf(updateMember(flow, 'm1', { name: '小芳芳' }, { records: 'clear' }));
		expect(action(cleared, 'x1')).toEqual(action(flow, 'x1'));
	});
});

describe('刪隊員：跟在動作裡移人一樣問', () => {
	it('他在的組還有人、有紀錄：要選，訊息寫一定清掉的幾次（他自己的）；保留留著組的紀錄，清掉（或只按確定）一起清', () => {
		const flow = recorded();
		const r = deleteMember(flow, 'm2');
		expect(r.kind === 'choose' && r.message).toBe(
			'刪掉隊員「小A」（標記 2、底層）：他在 2 個動作裡，會清掉 1 次紀錄（清掉的紀錄按「復原」會回來），「技巧·Lib」第 1 組會沒有主底；後面 2 個人的號碼會往前遞補；有紀錄的組換了人：保留舊紀錄，還是清掉重算？'
		);
		expect(r.kind === 'choose' && r.why).toEqual({
			code: 'members_delete',
			name: '小A',
			marker: '2',
			role: { code: 'role_base' },
			where: { code: 'members_delete_in', count: 2 },
			more: {
				code: 'members_delete_records_one',
				count: 1,
				undoable: { code: 'records_undoable' },
				more: {
					code: 'members_delete_lost',
					list: { code: 'members_lost_role_squad', action: { code: 'action_label', category: { code: 'category_stunt' }, name: 'Lib' }, squad: 1, role: { code: 'role_main_base' } },
					more: {
						code: 'members_delete_renumber',
						count: 2,
						more: { code: 'members_delete_changed', question: { code: 'settle_changed_squads' }, undoable: '', more: '' }
					}
				}
			}
		});
		const kept = flowOf(deleteMember(flow, 'm2', { records: 'keep' }));
		expect([ids(kept, 'x1'), ids(kept, 'x2')]).toEqual([['t1', 't2', 't3'], ['t4']]);
		const cleared = flowOf(deleteMember(flow, 'm2', { records: 'clear' }));
		expect([ids(cleared, 'x1'), ids(cleared, 'x2')]).toEqual([['t2'], ['t4']]);
		expect(flowOf(deleteMember(flow, 'm2', { confirmed: true }))).toEqual(cleared);
	});

	it('沒有一定清掉的、只有要選的組：問句後面照樣寫按「復原」紀錄會回來', () => {
		const flow = flowOf(recordAttempt(sample(), 'x1', drill('g1', { p1: '✓' })));
		const r = deleteMember(flow, 'm1');
		expect(r.kind === 'choose' && r.message).toMatch(/有紀錄的組換了人：保留舊紀錄，還是清掉重算？（清掉的紀錄按「復原」會回來）$/);
	});

	it('沒有紀錄：不寫紀錄', () => {
		const r = deleteMember(sample(), 'm2');
		expect(r.kind === 'confirm' && r.message).toBe(
			'刪掉隊員「小A」（標記 2、底層）：他在 2 個動作裡，「技巧·Lib」第 1 組會沒有主底；後面 2 個人的號碼會往前遞補'
		);
	});
});

describe('組空掉補號：後面那組往前補號，紀錄還是指到那一組（組 id 不換），還是那群人的', () => {
	/** 每一次：[id, 誰（組 id）, 現在是第幾組]。 */
	const whos = (flow: Flow) => {
		const x1 = action(flow, 'x1');
		return x1.successRate!.records.map((r) => [r.id, r.who, squadNumber(x1, r.who)]);
	};
	/** 每個人：[隊員, 第幾組]。 */
	const squads = (flow: Flow) => {
		const x1 = action(flow, 'x1');
		return x1.members.map((m) => [m.memberId, m.squad && squadNumber(x1, m.squad)]);
	};

	it('拿掉第 1 組的人：第 2 組變第 1 組，紀錄也是', () => {
		const members = x1Members().filter((m) => m.memberId !== 'm1' && m.memberId !== 'm2');
		const flow = flowOf(updateAction(recorded(), 'x1', { members }, { confirmed: true }));
		expect(squads(flow)).toEqual([['m3', 1], ['m4', 1]]);
		expect(whos(flow)).toEqual([['t2', 'g2', 1]]);
	});

	it('設組讓第 1 組空掉：第 2 組補成第 1 組，紀錄跟著換號', () => {
		const flow = flowOf(setSquad(recorded(), 'x1', ['m1'], 3, { records: 'keep' }));
		expect(squads(flow)).toEqual([['m1', 3], ['m2', 1], ['m3', 2], ['m4', 2]]);
		const emptied = flowOf(setSquad(flow, 'x1', ['m2'], 3, { confirmed: true }));
		expect(squads(emptied)).toEqual([['m1', 2], ['m2', 2], ['m3', 1], ['m4', 1]]);
		expect(whos(emptied)).toEqual([['t2', 'g2', 1]]);
	});

	it('刪隊員讓第 1 組空掉：第 2 組補成第 1 組，紀錄跟著換號', () => {
		const members = x1Members().filter((m) => m.memberId !== 'm2');
		let flow = flowOf(updateAction(recorded(), 'x1', { members }, { records: 'keep' }));
		flow = flowOf(deleteMember(flow, 'm1', { confirmed: true }));
		expect(squads(flow)).toEqual([['m3', 1], ['m4', 1]]);
		expect(whos(flow)).toEqual([['t2', 'g2', 1]]);
	});
});
