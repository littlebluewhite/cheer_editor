// 段縮短、改 BPM、刪人的連帶處理（規格「刪除要先確認」）。
import { describe, expect, it } from 'vitest';
import {
	actionSeconds,
	addAction,
	addMembers,
	addSegment,
	createFlow,
	deleteFormation,
	deleteMember,
	formationTimes,
	insertFormation,
	setMarkers,
	updateAction,
	updateSegment,
	type Flow,
	type NewActionInput,
	type Walk
} from './index';
import { flowOf, libSample } from '../test-flows';

/**
 * 音樂 1（150 BPM、4 個八拍 = 64 個半拍，一個半拍 0.2 秒）→ 口號 1（10 秒）；隊員小A、小B、小C。
 * 動作：x1 技巧·Lib（音樂 1 1-1 起 8 拍，小A 小B）、x2 跳躍·T（音樂 1 3-1 起 8 拍，小A）。
 * 站位：f1 開頭、f2 在音樂 1 2-1（3.2 秒）、f3 在音樂 1 4-1（9.6 秒）。
 */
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
	flow = flowOf(updateSegment(flow, 's1', { eights: 4, lastBeats: 8 }));
	flow = flowOf(addSegment(flow, 'chant'));
	flow = flowOf(updateSegment(flow, 's2', { seconds: 10 }));
	const action = (o: Partial<NewActionInput>): NewActionInput => ({
		segmentId: 's1',
		category: 'stunt',
		name: 'Lib',
		start: 0,
		length: 16,
		note: '',
		members: [],
		...o
	});
	flow = flowOf(
		addAction(
			flow,
			action({ members: [{ memberId: 'm1', role: '上層' }, { memberId: 'm2', role: '底層' }] })
		)
	);
	flow = flowOf(
		addAction(
			flow,
			action({ category: 'jump', name: 'T', start: 32, members: [{ memberId: 'm1', role: null }] })
		)
	);
	flow = flowOf(insertFormation(flow, 3.2));
	flow = flowOf(insertFormation(flow, 9.6));
	return flow;
}

/** sample() 再幫小A、小B 在 f2、f3 設出發和到達。 */
function withWalks(): Flow {
	const walk = (depart: number, arrive: number): Walk => ({
		depart: { segmentId: 's1', at: depart },
		arrive: { segmentId: 's1', at: arrive }
	});
	const flow = sample();
	return {
		...flow,
		formations: flow.formations.map((f) =>
			f.id === 'f2'
				? { ...f, walks: { m1: walk(2, 8), m2: walk(4, 10) } }
				: f.id === 'f3'
					? { ...f, walks: { m1: walk(20, 30) } }
					: f
		)
	};
}

describe('改 BPM', () => {
	it('動作和站位的拍不變，秒數重算', () => {
		const before = sample();
		const after = flowOf(updateSegment(before, 's1', { bpm: 120 }));
		expect(after.actions).toEqual(before.actions);
		expect(after.formations).toEqual(before.formations);
		// 120 BPM：一個半拍 0.25 秒。x2 從第 32 個半拍開始、長 16 個半拍。
		expect(actionSeconds(after, after.actions[1])).toEqual({ startSec: 8, endSec: 12 });
		expect(formationTimes(after).map((t) => t.sec)).toEqual([0, 4, 12]);
	});
});

describe('段縮短', () => {
	it('跨出段尾的動作裁短到段尾、整個在段外的刪掉：回「要確認」，清單分「裁短」和「刪掉」兩組，流程不變', () => {
		const flow = sample();
		const before = structuredClone(flow);
		// 3 個八拍又 4 拍 = 56 個半拍：x2（32–48）和 f3（48）都放得下
		expect(updateSegment(flow, 's1', { eights: 4, lastBeats: 4 }).kind).toBe('ok');
		// 6 拍 = 12 個半拍：x1（0–16）跨出段尾，x2（32–48）、f2（16）、f3（48）在段外
		expect(updateSegment(flow, 's1', { eights: 1, lastBeats: 6 })).toEqual({
			kind: 'confirm',
			message: '音樂 1 縮短成 6 拍（2.4 秒）後，超出段尾的動作裁短到段尾，放不進段裡的刪掉',
			why: { code: 'segment_shrink', segment: { code: 'time_segment_music', n: 1 }, length: { code: 'segment_new_length', length: { code: 'time_length_beats', n: 6 }, sec: { code: 'time_seconds', n: '2.4' } }, what: { code: 'segment_shrink_both' } },
			items: [
				'裁短：動作「技巧·Lib」（1-1 起）8 拍 → 6 拍',
				'刪掉：動作「跳躍·T」（3-1 起）',
				'刪掉：站位 2（2-1）',
				'刪掉：站位 3（4-1）'
			],
			whyItems: [
				{
					code: 'segment_trim_item',
					action: { code: 'action_label', category: { code: 'category_stunt' }, name: 'Lib' },
					from: { code: 'time_from', at: '1-1' },
					before: { code: 'time_length_beats', n: 8 },
					after: { code: 'time_length_beats', n: 6 }
				},
				{ code: 'segment_drop_action', action: { code: 'action_label', category: { code: 'category_jump' }, name: 'T' }, from: { code: 'time_from', at: '3-1' } },
				{ code: 'segment_drop_formation', n: 2, at: '2-1' },
				{ code: 'segment_drop_formation', n: 3, at: '4-1' }
			],
			confirmLabel: '確定刪除',
			confirmWhy: { code: 'segment_confirm_delete' }
		});
		expect(flow).toEqual(before);
	});

	it('只會裁短、沒有要刪的：訊息不寫「刪掉」，確定鈕寫「確定裁短」（N19）', () => {
		// libSample：Lib 1-1 到 1-8；只剩 6 拍就裁短 Lib，沒有東西在段外
		const r = updateSegment(libSample(), 's1', { eights: 1, lastBeats: 6 });
		expect(r).toMatchObject({
			kind: 'confirm',
			message: '音樂 1 縮短成 6 拍（2.4 秒）後，超出段尾的動作裁短到段尾',
			why: { code: 'segment_shrink', segment: { code: 'time_segment_music', n: 1 }, length: { code: 'segment_new_length', length: { code: 'time_length_beats', n: 6 }, sec: { code: 'time_seconds', n: '2.4' } }, what: { code: 'segment_shrink_trim' } },
			confirmLabel: '確定裁短'
		});
	});

	it('只會刪掉：訊息只寫刪掉；裁短又刪掉：兩樣都寫；確定鈕都寫「確定刪除」（N19）', () => {
		expect(updateSegment(sample(), 's1', { eights: 3, lastBeats: 8 })).toMatchObject({
			message: '音樂 1 縮短成 3 個八拍（9.6 秒）後，放不進段裡的刪掉',
			why: { code: 'segment_shrink', segment: { code: 'time_segment_music', n: 1 }, length: { code: 'segment_new_length', length: { code: 'time_eights', n: 3 }, sec: { code: 'time_seconds', n: '9.6' } }, what: { code: 'segment_shrink_drop' } },
			confirmLabel: '確定刪除'
		});
		expect(updateSegment(sample(), 's1', { eights: 1, lastBeats: 6 })).toMatchObject({ confirmLabel: '確定刪除' });
	});

	it('裁短的動作改不了（例：存著不認得的大類）：擋下，說是哪個動作、為什麼', () => {
		const flow = sample();
		const bad = { ...flow, actions: flow.actions.map((a) => (a.id === 'x1' ? { ...a, category: 'bogus' } : a)) } as Flow;
		const r = updateSegment(bad, 's1', { eights: 1, lastBeats: 6 });
		expect(r).toEqual({
			kind: 'blocked',
			message: '動作「·Lib」裁短後：請選大類',
			why: { code: 'segment_trim_blocked', action: { code: 'action_label', category: '', name: 'Lib' }, reason: { code: 'actions_pick_category' } }
		});
	});

	it('帶「已確認」再送一次：跨出段尾的動作只留到段尾，在段外的動作和站位刪掉，其他不動', () => {
		const after = flowOf(
			updateSegment(sample(), 's1', { eights: 3, lastBeats: 4 }, { confirmed: true })
		);
		expect(after.segments[0]).toMatchObject({ halfBeats: 40 });
		expect(after.actions.map((a) => [a.id, a.start, a.length])).toEqual([
			['x1', 0, 16],
			['x2', 32, 8]
		]);
		expect(after.formations.map((f) => f.id)).toEqual(['f1', 'f2']);
	});

	it('從段尾那一刻開始的動作整個在段外：刪掉，不裁短', () => {
		// 2 個八拍 = 32 個半拍：x2 從 32 開始
		expect(updateSegment(sample(), 's1', { eights: 2, lastBeats: 8 })).toMatchObject({
			kind: 'confirm',
			items: ['刪掉：動作「跳躍·T」（3-1 起）', '刪掉：站位 3（4-1）']
		});
	});

	it('連帶刪掉的站位，出發和到達設定跟著一起刪', () => {
		const after = flowOf(
			updateSegment(withWalks(), 's1', { eights: 3, lastBeats: 4 }, { confirmed: true })
		);
		expect(after.formations.map((f) => [f.id, Object.keys(f.walks ?? {})])).toEqual([
			['f1', []],
			['f2', ['m1', 'm2']]
		]);
	});

	it('剛好在段尾結束的動作放得下；段尾那一刻的站位已經是下一段，放不下', () => {
		// 3 個八拍 = 48 個半拍：x2（32–48）剛好結束在段尾，f3（48）落在段外
		expect(updateSegment(sample(), 's1', { eights: 3, lastBeats: 8 })).toMatchObject({
			kind: 'confirm',
			items: ['刪掉：站位 3（4-1）']
		});
	});

	it('口號段縮短也一樣，時間寫秒數', () => {
		// 口號 1 從 12.8 秒開始；在它的第 7 秒插一張站位，再放一個 3 秒起、5 秒長的動作
		let flow = flowOf(insertFormation(sample(), 12.8 + 7));
		flow = flowOf(
			addAction(flow, {
				segmentId: 's2',
				category: 'dance',
				name: '',
				start: 30,
				length: 50,
				note: '',
				members: [{ memberId: 'm3', role: null }]
			})
		);
		expect(updateSegment(flow, 's2', { seconds: 5 })).toMatchObject({
			kind: 'confirm',
			message: '口號 1 縮短成 5.0 秒後，超出段尾的動作裁短到段尾，放不進段裡的刪掉',
			why: { code: 'segment_shrink', segment: { code: 'time_segment_chant', n: 1 }, length: { code: 'time_seconds', n: '5.0' }, what: { code: 'segment_shrink_both' } },
			// 口號段的時間寫「秒」（T11）
			items: ['裁短：動作「舞蹈」（3.0 秒起）5.0 秒 → 2.0 秒', '刪掉：站位 4（7.0 秒）']
		});
		const after = flowOf(updateSegment(flow, 's2', { seconds: 5 }, { confirmed: true }));
		expect(after.formations.map((f) => f.id)).toEqual(['f1', 'f2', 'f3']);
		expect(after.actions.find((a) => a.segmentId === 's2')).toMatchObject({ start: 30, length: 20 });
	});
});

describe('刪隊員', () => {
	it('先回「要確認」：寫名字、標記、全局角色，他在 N 個動作裡，其中 M 個會被整個刪掉；流程不變', () => {
		const flow = sample();
		const before = structuredClone(flow);
		// 小A 在 x1（和小B）和 x2（只有他）裡
		expect(deleteMember(flow, 'm1')).toEqual({
			kind: 'confirm',
			message:
				'刪掉隊員「小A」（標記 1、上層）：他在 2 個動作裡，其中 1 個會被整個刪掉，「技巧·Lib」會沒有上層；後面 2 個人的號碼會往前遞補',
			why: {
				code: 'members_delete',
				name: '小A',
				marker: '1',
				role: { code: 'role_top' },
				where: { code: 'members_delete_in_emptied', count: 2, emptied: 1 },
				more: {
					code: 'members_delete_lost',
					list: { code: 'members_lost_role', action: { code: 'action_label', category: { code: 'category_stunt' }, name: 'Lib' }, role: { code: 'role_top' } },
					more: { code: 'members_delete_renumber', count: 2, more: '' }
				}
			},
			items: ['動作「技巧·Lib」（音樂 1 的 1-1 起）：他是上層', '動作「跳躍·T」（音樂 1 的 3-1 起）：只有他，會整個刪掉'],
			whyItems: [
				{
					code: 'members_delete_item_role',
					action: { code: 'action_label', category: { code: 'category_stunt' }, name: 'Lib' },
					segment: { code: 'time_segment_music', n: 1 },
					from: { code: 'time_from', at: '1-1' },
					role: { code: 'role_top' }
				},
				{
					code: 'members_delete_item_emptied',
					action: { code: 'action_label', category: { code: 'category_jump' }, name: 'T' },
					segment: { code: 'time_segment_music', n: 1 },
					from: { code: 'time_from', at: '3-1' }
				}
			]
		});
		expect(flow).toEqual(before);
	});

	it('不在動作裡的人也要先確認，不寫「0 個動作裡，其中 0 個」', () => {
		expect(deleteMember(sample(), 'm3')).toEqual({
			kind: 'confirm',
			message: '刪掉隊員「小C」（標記 3、底層）：他不在任何動作裡',
			why: { code: 'members_delete', name: '小C', marker: '3', role: { code: 'role_base' }, where: { code: 'members_delete_in_none' }, more: '' },
			items: []
		});
	});

	it('帶「已確認」再送一次：從名單、每張站位、每個動作拿掉；沒人剩下的動作刪掉', () => {
		const after = flowOf(deleteMember(sample(), 'm1', { confirmed: true }));
		expect(after.members.map((m) => m.name)).toEqual(['小B', '小C']);
		for (const f of after.formations) expect(Object.keys(f.pos)).toEqual(['m2', 'm3']);
		expect(after.actions).toEqual([
			expect.objectContaining({ id: 'x1', members: [{ memberId: 'm2', role: '底層' }] })
		]);
	});

	it('每張站位裡他的出發和到達設定一起清掉', () => {
		const after = flowOf(deleteMember(withWalks(), 'm1', { confirmed: true }));
		expect(after.formations.map((f) => f.walks)).toEqual([
			undefined,
			{ m2: { depart: { segmentId: 's1', at: 4 }, arrive: { segmentId: 's1', at: 10 } } },
			undefined
		]);
	});

	it('標記用開頭字時寫開頭字', () => {
		const flow = flowOf(setMarkers(sample(), 'initial'));
		expect(deleteMember(flow, 'm3')).toMatchObject({ message: '刪掉隊員「小C」（標記 小C、底層）：他不在任何動作裡' });
	});

	it('留下來的動作裡沒有別人是他的任務角色：寫那個動作會沒有那個角色；還有別人是就不寫', () => {
		expect(deleteMember(sample(), 'm1')).toMatchObject({ message: expect.stringContaining('，「技巧·Lib」會沒有上層；') });
		expect(deleteMember(sample(), 'm2')).toMatchObject({ message: expect.stringContaining('，「技巧·Lib」會沒有底層；') });
		const twoTops = flowOf(
			updateAction(sample(), 'x1', {
				members: [
					{ memberId: 'm1', role: '上層' },
					{ memberId: 'm2', role: '底層' },
					{ memberId: 'm3', role: '上層' }
				]
			})
		);
		expect(deleteMember(twoTops, 'm1')).toMatchObject({ message: expect.not.stringContaining('會沒有') });
	});

	it('分組的動作：看他那一組，寫第幾組會沒有那個角色', () => {
		expect(deleteMember(libSample(), 'm1')).toMatchObject({
			message: '刪掉隊員「小美」（標記 1、上層）：他在 1 個動作裡，「技巧·Lib」第 1 組會沒有上層；後面 3 個人的號碼會往前遞補',
			items: ['動作「技巧·Lib」（音樂 1 的 1-1 起）：他是第 1 組的上層']
		});
	});

	it('號碼遞補：他是最後一個就不寫；標記用開頭字也不寫', () => {
		expect(deleteMember(sample(), 'm3')).toMatchObject({ message: expect.not.stringContaining('遞補') });
		expect(deleteMember(flowOf(setMarkers(sample(), 'initial')), 'm1')).toMatchObject({
			message: expect.not.stringContaining('遞補')
		});
	});

	it('在動作裡但沒有動作會被整個刪掉：不寫「其中 0 個」', () => {
		expect(deleteMember(sample(), 'm2')).toMatchObject({
			message: '刪掉隊員「小B」（標記 2、底層）：他在 1 個動作裡，「技巧·Lib」會沒有底層；後面 1 個人的號碼會往前遞補'
		});
	});

	it('找不到這個隊員就擋下', () => {
		expect(deleteMember(sample(), 'm9')).toEqual({
			kind: 'blocked',
			message: '找不到這個隊員',
			why: { code: 'members_not_found' }
		});
	});
});

describe('刪站位', () => {
	it('它的出發和到達設定一起刪；後面那張的設定留著', () => {
		const flow = withWalks();
		const after = flowOf(deleteFormation(flow, 'f2'));
		expect(after.formations.map((f) => f.id)).toEqual(['f1', 'f3']);
		expect(after.formations[1].walks).toEqual(flow.formations[2].walks);
	});
});
