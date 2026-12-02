import { describe, expect, it } from 'vitest';
import { flowOf, libSample } from '#lib/test-flows.js';
import {
	addCustomRole,
	addMembers,
	changeLabel,
	clearCues,
	deleteAction,
	deleteMember,
	pasteCues,
	placeCue,
	renameFlow,
	splitSegment,
	toSeconds,
	updateAction,
	type Action,
	type Flow
} from './index';
import { zh } from './why';

const flow = libSample();
const formation = (f: Flow, extra: Partial<Flow['formations'][number]>) => ({ ...f.formations[0], ...extra });

describe('這一步改了什麼', () => {
	it('隊員：加一個寫名字、加好幾個寫人數、刪掉寫名字、改了寫名字', () => {
		const one = flowOf(addMembers(flow, [{ name: '阿強', gender: 'M', globalRole: 'base' }]));
		expect(zh(changeLabel(flow, one))).toBe('加隊員 阿強');
		const two = flowOf(
			addMembers(flow, [
				{ name: '阿強', gender: 'M', globalRole: 'base' },
				{ name: '阿明', gender: 'M', globalRole: 'base' }
			])
		);
		expect(zh(changeLabel(flow, two))).toBe('加 2 位隊員');
		expect(zh(changeLabel(flow, flowOf(deleteMember(flow, 'm2', { confirmed: true }))))).toBe('刪隊員 小A');
		const renamed = { ...flow, members: flow.members.map((m) => (m.id === 'm2' ? { ...m, name: '阿A' } : m)) };
		expect(zh(changeLabel(flow, renamed))).toBe('改隊員 阿A');
		expect(zh(changeLabel(flow, { ...flow, members: [...flow.members].reverse() }))).toBe('排隊員順序');
	});

	it('站位：插入、刪掉、改了都寫第幾張', () => {
		const two = { ...flow, formations: [...flow.formations, formation(flow, { id: 'f9', at: 32 })] };
		expect(zh(changeLabel(flow, two))).toBe('插入站位 2');
		expect(zh(changeLabel(two, flow))).toBe('刪站位 2');
		const moved = { ...two, formations: [two.formations[0], { ...two.formations[1], at: 40 }] };
		expect(zh(changeLabel(two, moved))).toBe('改站位 2');
	});

	it('動作：新增、刪掉、改了都寫動作名字', () => {
		const gone = flowOf(deleteAction(flow, 'x1', { confirmed: true }));
		expect(zh(changeLabel(flow, gone))).toBe('刪動作 技巧·Lib');
		expect(zh(changeLabel(gone, flow))).toBe('新增動作 技巧·Lib');
		const noted = { ...flow, actions: flow.actions.map((a) => ({ ...a, note: '慢一點' })) };
		expect(zh(changeLabel(flow, noted))).toBe('改動作 技巧·Lib 的備註');
	});

	describe('改動作：寫改了哪一欄、改成什麼，不只寫「改動作 X」（U38）', () => {
		const lib = flow.actions[0];
		const chant = { id: 's2', kind: 'chant' as const, tenths: 100 };
		const both = { ...flow, segments: [...flow.segments, chant] };
		const changed = (f: Flow, patch: Partial<Action>) => ({ ...f, actions: [{ ...lib, ...patch }] });
		/** 動作的每一欄（id 以外）都換一個值：之後多了新的一欄，這裡就會抓到。 */
		const another: Record<string, unknown> = {
			segmentId: 's2',
			category: 'pyramid',
			name: '延伸',
			start: 2,
			length: 8,
			note: '慢一點',
			members: lib.members.slice(1),
			color: '#123456',
			cues: [{ kind: 'count', at: 0, len: 2, word: 'down', who: null }],
			successRate: { ...lib.successRate!, phases: lib.successRate!.phases.slice(1) },
			squadOrder: ['g9']
		};
		const keys = Object.keys(lib).filter((k) => k !== 'id');

		it.each(keys)('改了 %s 不是泛稱', (key) => {
			expect(another).toHaveProperty(key);
			// 組的順序只跟著組變（組換了才會動），單獨換它不算一欄
			if (key === 'squadOrder') return;
			expect(zh(changeLabel(both, changed(both, { [key]: another[key] })))).not.toBe('改動作 技巧·Lib');
		});

		it('寫得出短短的值的欄：寫改成什麼，好幾欄一起改照表單的順序', () => {
			expect(zh(changeLabel(flow, changed(flow, { length: 8 })))).toBe('把 技巧·Lib 的長度改成 4 拍');
			expect(zh(changeLabel(flow, changed(flow, { start: 3 })))).toBe('把 技巧·Lib 的開始改成 1-2&');
			expect(zh(changeLabel(flow, changed(flow, { name: '延伸' })))).toBe('把 技巧·Lib 的名稱改成 延伸');
			expect(zh(changeLabel(flow, changed(flow, { category: 'pyramid' })))).toBe('把 技巧·Lib 的大類改成 金字塔');
			expect(zh(changeLabel(flow, changed(flow, { start: 2, length: 14 })))).toBe('把 技巧·Lib 的開始改成 1-2、長度改成 7 拍');
			// 變短切到環節、組：連帶的不算一欄，照樣寫新的長度
			const cut = flowOf(updateAction(flow, 'x1', { length: 8 }, { confirmed: true }));
			expect(cut.actions[0].successRate!.phases).not.toEqual(lib.successRate!.phases);
			expect(zh(changeLabel(flow, cut))).toBe('把 技巧·Lib 的長度改成 4 拍');
		});

		it('寫不出值的欄只寫欄名；一起改了寫得出值的也只寫欄名', () => {
			expect(zh(changeLabel(flow, changed(flow, { color: '#123456' })))).toBe('改動作 技巧·Lib 的辨識色');
			const roles = lib.members.map((m) => ({ ...m, role: '側底' }));
			expect(zh(changeLabel(flow, changed(flow, { members: roles })))).toBe('改動作 技巧·Lib 的任務角色');
			expect(zh(changeLabel(flow, changed(flow, { members: lib.members.slice(1) })))).toBe('改動作 技巧·Lib 的人');
			expect(zh(changeLabel(flow, changed(flow, { length: 8, note: '慢' })))).toBe('改動作 技巧·Lib 的長度、備註');
		});

		it('拍點：放一個寫是哪一個；放的蓋到舊的，切剩的不算；清掉一個寫清掉哪一個；放好幾個寫幾個', () => {
			const placed = flowOf(placeCue(flow, 'x1', { kind: 'motion', at: 2, len: 2, word: 'low V', who: { role: '上層' } }));
			expect(zh(changeLabel(flow, placed))).toBe('在 技巧·Lib 放手位 low V 1-2・給上層');
			const down = flowOf(placeCue(flow, 'x1', { kind: 'count', at: 0, len: 8, word: 'down' }));
			const over = flowOf(placeCue(down, 'x1', { kind: 'count', at: 2, len: 2, word: 'up' }));
			expect(zh(changeLabel(down, over))).toBe('在 技巧·Lib 放拍子 up 1-2');
			expect(zh(changeLabel(placed, flow))).toBe('在 技巧·Lib 清掉手位 low V 1-2・給上層');
			expect(zh(changeLabel(over, down))).not.toBe('改動作 技巧·Lib');
			const pasted = flowOf(pasteCues(flow, 'x1', 4, down.actions[0].cues!.concat(placed.actions[0].cues!)));
			expect(zh(changeLabel(flow, pasted))).toBe('在 技巧·Lib 放 2 個拍點');
			// 清掉一段切到一個拍點（切剩兩段）：寫不出是哪一個，只寫拍點
			const cleared = flowOf(clearCues(down, 'x1', null, 2, 4));
			expect(zh(changeLabel(down, cleared))).toBe('改動作 技巧·Lib 的拍點');
		});
	});

	it('段、自訂任務角色、流程名字', () => {
		const chant = { ...flow, segments: [...flow.segments, { id: 's2', kind: 'chant' as const, tenths: 100 }] };
		expect(zh(changeLabel(flow, chant))).toBe('加口號 1');
		expect(zh(changeLabel(chant, flow))).toBe('刪口號 1');
		expect(zh(changeLabel(flow, flowOf(addCustomRole(flow, { name: '提手', meaning: '' }))))).toBe('加任務角色「提手」');
		expect(zh(changeLabel(flow, flowOf(renameFlow(flow, '決賽'))))).toBe('改流程名字');
	});

	describe('改段：寫改了哪一樣，不只寫「改音樂 1」（N62）；用段名，不寫「第 N 段」（U39）', () => {
		const music = flow.segments[0];
		const chant = { id: 's2', kind: 'chant' as const, tenths: 100 };
		const both = { ...flow, segments: [music, chant] };
		/** 段的每一格（id、kind 以外）都換一個值：之後多了新的一格，這裡就會抓到。 */
		const another: Record<string, unknown> = { audioId: 'a9', bpm: 99, firstBeatSec: 7, halfBeats: 8, tenths: 50 };
		const fields = [music, chant].flatMap((s, i) =>
			Object.keys(s)
				.filter((k) => k !== 'id' && k !== 'kind')
				.map((k) => [k, i] as const)
		);

		it.each(fields)('改了 %s（段的 index %i）不是泛稱', (key, i) => {
			expect(another).toHaveProperty(key);
			const after = { ...both, segments: both.segments.with(i, { ...both.segments[i], [key]: another[key] }) };
			const name = i === 0 ? '音樂 1' : '口號 1';
			expect(zh(changeLabel(both, after))).not.toBe(`改${name}`);
			expect(zh(changeLabel(both, after))).toContain(name);
		});

		it('音樂：載入、換、拿掉；BPM、第一拍、八拍數、秒數', () => {
			const withAudio = (f: Flow, audioId: string | null) => ({ ...f, segments: [{ ...music, audioId }, chant] });
			expect(zh(changeLabel(withAudio(both, null), withAudio(both, 'a1')))).toBe('載入音樂 1 的音樂');
			expect(zh(changeLabel(withAudio(both, 'a1'), withAudio(both, 'a2')))).toBe('換音樂 1 的音樂');
			expect(zh(changeLabel(withAudio(both, 'a1'), withAudio(both, null)))).toBe('拿掉音樂 1 的音樂');
			const one = (patch: object) => ({ ...both, segments: [{ ...music, ...patch }, chant] });
			expect(zh(changeLabel(both, one({ bpm: 99 })))).toBe('改音樂 1 的 BPM');
			expect(zh(changeLabel(both, one({ firstBeatSec: 7 })))).toBe('改音樂 1 的第一拍');
			expect(zh(changeLabel(both, one({ halfBeats: 8 })))).toBe('改音樂 1 的八拍數');
			expect(zh(changeLabel(both, { ...both, segments: [music, { ...chant, tenths: 50 }] }))).toBe('改口號 1 的秒數');
		});

		it('跟旁邊那段換位置：寫誰移到誰前面（照換之前的段名）', () => {
			expect(zh(changeLabel(both, { ...both, segments: [chant, music] }))).toBe('把口號 1 移到音樂 1 前面');
		});

		it('切成兩段：寫切了哪一段，不寫「加音樂 2」', () => {
			const cut = flowOf(splitSegment(flow, 's1', toSeconds(flow, { segmentId: 's1', at: 16 })));
			expect(zh(changeLabel(flow, cut))).toBe('把音樂 1 切成兩段');
		});
	});
});
