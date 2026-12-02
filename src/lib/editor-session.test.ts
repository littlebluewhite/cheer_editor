import { describe, expect, it, vi } from 'vitest';
import {
	addAction,
	addBookmark,
	addMembers,
	addSegment,
	changeAttempt,
	createFlow,
	deleteAction,
	deleteAttempt,
	deleteMember,
	deletePhase,
	deleteSegment,
	addPhase,
	inStep,
	insertFormation,
	moveFormation,
	moveMembers,
	rateCounts,
	recordAttempt,
	remoteChange,
	renameFlow,
	toSeconds,
	updateMember,
	updateSegment,
	type CommandResult,
	type ConfirmOption,
	type Flow,
	type Mark
} from '#lib/core';
import { flowOf, libSample, ratedSample, squadNumbers } from '#lib/test-flows.js';
import { EditorSession, type Swapped } from './editor-session.svelte.js';
import { m } from '#lib/paraglide/messages.js';

/** 小美一個人、一個技巧 x1（環節上法 1-1 到 1-4），可以記一次。 */
function sampleFlow(): Flow {
	let flow = flowOf(createFlow({ name: '練習用', field: { strips: 9, layout: 'vertical' } }));
	flow = flowOf(addMembers(flow, [{ name: '小美', gender: 'F', globalRole: 'top' }]));
	flow = flowOf(addSegment(flow, 'music'));
	const members = [{ memberId: 'm1', role: '上層' }];
	flow = flowOf(addAction(flow, { segmentId: 's1', category: 'stunt', name: 'Lib', start: 0, length: 8, note: '', members }));
	return flowOf(addPhase(flow, 'x1', { kind: 'load', name: '', beats: { at: 0, len: 4 } }));
}

const rename = (s: EditorSession, name: string) => s.change(flowOf(renameFlow(s.flow!, name)));
const recordOnce = (s: EditorSession) =>
	s.record(flowOf(recordAttempt(s.flow!, 'x1', { date: '2026-11-05', who: 'g1', practice: 'drill', whole: true, marks: { p1: '✓' } })));
const records = (s: EditorSession) => s.flow!.actions[0].successRate?.records.length ?? 0;

describe('編輯 session：流程和復原', () => {
	it('沒給流程：沒有流程，也沒有沒存的改動', () => {
		const s = new EditorSession();
		expect(s.flow).toBeNull();
		expect(s.unsaved).toBe(false);
		expect(s.canUndo).toBe(false);
	});

	it('給的流程算存過的；改了就有沒存的改動，存了就沒有', () => {
		const s = new EditorSession(sampleFlow());
		expect(s.unsaved).toBe(false);
		rename(s, '全國賽');
		expect(s.unsaved).toBe(true);
		s.markSaved(s.flow!);
		expect(s.unsaved).toBe(false);
	});

	it('「改」算一步：復原回去、重做回來', () => {
		const s = new EditorSession(sampleFlow());
		expect(rename(s, '全國賽')).toBe(true);
		expect(s.flow!.name).toBe('全國賽');
		expect(s.undo()).toBe(true);
		expect(s.flow!.name).toBe('練習用');
		expect(s.canUndo).toBe(false);
		expect(s.redo()).toBe(true);
		expect(s.flow!.name).toBe('全國賽');
		expect(s.canRedo).toBe(false);
	});

	it('改成同一個流程不算一步', () => {
		const s = new EditorSession(sampleFlow());
		expect(s.change(s.flow!)).toBe(false);
		expect(s.canUndo).toBe(false);
		expect(s.unsaved).toBe(false);
	});

	it('改之前和改之後內容一樣（換了物件也一樣）不算一步，重做還在', () => {
		const s = new EditorSession(sampleFlow());
		rename(s, 'A');
		s.undo();
		const before = s.flow!;
		const copy = JSON.parse(JSON.stringify(before)) as Flow;
		expect(s.change({ ...copy, actions: copy.actions.map((a) => ({ ...a })) })).toBe(false);
		expect(s.flow).toBe(before);
		expect(s.canUndo).toBe(false);
		expect(s.canRedo).toBe(true);
		expect(s.unsaved).toBe(false);
	});

	it('沒東西可以復原、重做時什麼都不做', () => {
		const s = new EditorSession(sampleFlow());
		const before = s.flow;
		expect(s.undo()).toBe(false);
		expect(s.redo()).toBe(false);
		expect(s.flow).toBe(before);
	});

	it('做了新的一步，重做就清掉', () => {
		const s = new EditorSession(sampleFlow());
		rename(s, 'A');
		s.undo();
		expect(s.canRedo).toBe(true);
		rename(s, 'B');
		expect(s.canRedo).toBe(false);
	});

	it('最多記 100 步', () => {
		const s = new EditorSession(sampleFlow());
		for (let i = 1; i <= 105; i++) rename(s, String(i));
		let undone = 0;
		while (s.undo()) undone++;
		expect(undone).toBe(100);
		expect(s.flow!.name).toBe('5');
	});

	it('「記」不算一步、不清重做；有沒存的改動', () => {
		const s = new EditorSession(sampleFlow());
		rename(s, 'A');
		s.undo();
		recordOnce(s);
		expect(records(s)).toBe(1);
		expect(s.canUndo).toBe(false);
		expect(s.canRedo).toBe(true);
		expect(s.unsaved).toBe(true);
	});

	it('復原、重做帶著現在的紀錄：編排回去，紀錄還在', () => {
		const s = new EditorSession(sampleFlow());
		rename(s, '全國賽');
		recordOnce(s);
		s.undo();
		expect(s.flow!.name).toBe('練習用');
		expect(records(s)).toBe(1);
		recordOnce(s);
		s.redo();
		expect(s.flow!.name).toBe('全國賽');
		expect(records(s)).toBe(2);
	});

	it('同一個 join 連續改合成一步；join 不一樣、中間有別的改動、復原過就斷開', () => {
		const s = new EditorSession(sampleFlow());
		const join = (name: string, key: string) => s.change(flowOf(renameFlow(s.flow!, name)), key);
		join('A', 'k');
		join('B', 'k');
		join('C', 'k');
		join('D', 'other');
		rename(s, 'E');
		join('F', 'k');
		const names: string[] = [];
		while (s.undo()) names.push(s.flow!.name);
		expect(names).toEqual(['E', 'D', 'C', '練習用']);

		join('A', 'k');
		s.undo();
		s.redo();
		join('B', 'k');
		s.undo();
		expect(s.flow!.name).toBe('A');
	});

	it('nudge：問題成功時用給的 key 合；被擋不算', () => {
		const s = new EditorSession(sampleFlow());
		s.nudge('k', { name: 'renameFlow', args: ['A'] });
		s.nudge('k', { name: 'deleteAction', args: ['x9'] });
		s.nudge('k', { name: 'renameFlow', args: ['B'] });
		expect(s.flow!.name).toBe('B');
		s.undo();
		expect(s.flow!.name).toBe('練習用');
		expect(s.canUndo).toBe(false);
	});

	it('nudge 只收指令名字＋參數：包好的函式型別就不過', () => {
		const s = new EditorSession(sampleFlow());
		const sendFunction = () =>
			s.nudge(
				'k',
				// @ts-expect-error 不收包好的函式
				() => renameFlow(s.flow!, 'A')
			);
		expect(sendFunction).toBeTypeOf('function');
	});

	it('換一支流程：清掉復原和重做；從檔案開的算存過，救回的草稿不算', () => {
		const s = new EditorSession(sampleFlow());
		rename(s, 'A');
		rename(s, 'B');
		s.undo();
		s.open(sampleFlow(), true);
		expect(s.flow!.name).toBe('練習用');
		expect(s.canUndo).toBe(false);
		expect(s.canRedo).toBe(false);
		expect(s.unsaved).toBe(false);
		s.open(sampleFlow());
		expect(s.unsaved).toBe(true);
		s.open(null);
		expect(s.flow).toBeNull();
		expect(s.unsaved).toBe(false);
	});

	it('換一支流程：記錄頁每張卡選的「這次練」清掉，不會套到新流程裡 id 一樣的動作', () => {
		const s = new EditorSession(sampleFlow());
		const card = () => s.drill.card(s.flow!.actions[0], 'g1', '2026-11-05', s.recordAsk(), () => {});
		card().pick('p1', true);
		expect(card().picked).toEqual(['p1']);
		s.open(sampleFlow());
		expect(card().picked).toEqual([]);
	});
});

describe('編輯 session：選取', () => {
	it('選動作清掉站位，選站位清掉動作；選的人不受影響', () => {
		const s = new EditorSession(libSample());
		s.selectMembers(['m1']);
		s.selectFormation('f1');
		s.selectAction('x1');
		expect(s.selectedFormationId).toBeNull();
		expect(s.selectedActionId).toBe('x1');
		s.selectFormation('f1');
		expect(s.selectedActionId).toBeNull();
		expect(s.selectedFormationId).toBe('f1');
		expect(s.selectedMemberIds).toEqual(['m1']);
	});

	it('取消選動作不動站位；全部取消', () => {
		const s = new EditorSession(libSample());
		s.selectFormation('f1');
		s.selectAction(null);
		expect(s.selectedFormationId).toBe('f1');
		s.selectMembers(['m1']);
		expect(s.anySelected).toBe(true);
		s.clearSelection();
		expect(s.selectedFormationId).toBeNull();
		expect(s.selectedMemberIds).toEqual([]);
		expect(s.anySelected).toBe(false);
	});

	it('點人：只選他；Shift 或多選開著是加進來或拿掉', () => {
		const s = new EditorSession(libSample());
		s.pickMember('m1', false);
		s.pickMember('m2', false);
		expect(s.selectedMemberIds).toEqual(['m2']);
		s.pickMember('m3', true);
		expect(s.selectedMemberIds).toEqual(['m2', 'm3']);
		s.pickMember('m2', true);
		expect(s.selectedMemberIds).toEqual(['m3']);
		s.multiSelect = true;
		s.pickMember('m1', false);
		expect(s.selectedMemberIds).toEqual(['m3', 'm1']);
	});

	it('改掉、復原掉的人、動作從選取拿掉', () => {
		const s = new EditorSession(libSample());
		s.change(flowOf(addMembers(s.flow!, [{ name: '小新', gender: 'M', globalRole: 'base' }])));
		s.selectMembers(['m1', 'm5']);
		s.selectAction('x1');
		s.undo();
		expect(s.selectedMemberIds).toEqual(['m1']);
		expect(s.selectedActionId).toBe('x1');
		s.change(flowOf(deleteAction(s.flow!, 'x1', { confirmed: true })));
		expect(s.selectedActionId).toBeNull();
	});

	it('換一支流程清掉選取和提示', () => {
		const s = new EditorSession(libSample());
		s.selectMembers(['m1']);
		s.selectAction('x1');
		s.notice = '存好了';
		s.open(libSample(), true);
		expect(s.selectedMemberIds).toEqual([]);
		expect(s.selectedActionId).toBeNull();
		expect(s.notice).toBe('');
	});

	it('提示過 5 秒自己收掉；換了一句就重算', () => {
		vi.useFakeTimers();
		try {
			const s = new EditorSession(libSample());
			s.notice = '存好了';
			vi.advanceTimersByTime(4000);
			s.notice = '另一句';
			vi.advanceTimersByTime(4000);
			expect(s.notice).toBe('另一句');
			vi.advanceTimersByTime(1000);
			expect(s.notice).toBe('');
		} finally {
			vi.useRealTimers();
		}
	});
});

describe('編輯 session：頁面層級的問題', () => {
	it('成功：算一步，舊的提示換成「已…」', () => {
		const s = new EditorSession(libSample());
		s.notice = '舊的提示';
		s.ask.send({ name: 'renameFlow', args: ['全國賽'] });
		expect(s.flow!.name).toBe('全國賽');
		expect(s.canUndo).toBe(true);
		expect(s.notice).toBe('已改流程名字');
	});

	it('被擋：原因放進提示；給了還原就加「，已還原」並還原', () => {
		const s = new EditorSession(libSample());
		s.ask.send({ name: 'deleteAction', args: ['x9'] });
		expect(s.notice).toBe('找不到這個動作');
		let reverted = false;
		s.ask.send({ name: 'deleteAction', args: ['x9'] }, { revert: () => (reverted = true) });
		expect(s.notice).toBe('找不到這個動作，已還原');
		expect(reverted).toBe(true);
		expect(s.canUndo).toBe(false);
	});

	it('要確認：提示收掉、留下問題；確定才改', () => {
		const s = new EditorSession(libSample());
		const attempt = { date: '2026-11-05', who: 'g1', practice: 'drill', whole: true, marks: { p1: '✓' } } as const;
		s.record(flowOf(recordAttempt(s.flow!, 'x1', attempt)));
		s.notice = '舊的提示';
		s.ask.send({ name: 'deleteAction', args: ['x1'] });
		expect(s.ask.question?.message).toContain('會清掉 1 次紀錄');
		expect(s.notice).toBe('');
		expect(s.flow!.actions).toHaveLength(1);
		s.ask.answer('confirm');
		expect(s.flow!.actions).toHaveLength(0);
		expect(s.ask.question).toBeNull();
	});

	it('要選：保留舊紀錄、清掉重算帶著回答再送', () => {
		for (const answer of ['keep', 'clear'] as const) {
			const s = new EditorSession(libSample());
			const attempt = { date: '2026-11-05', who: 'g1', practice: 'drill', whole: true, marks: { p1: '✓' } } as const;
			s.record(flowOf(recordAttempt(s.flow!, 'x1', attempt)));
			const before = s.flow!;
			s.ask.send({ name: 'updateMember', args: ['m1', { name: '小美美' }] });
			expect(s.ask.question?.choose).toBe(true);
			s.ask.answer(answer);
			expect(s.flow).toEqual(flowOf(updateMember(before, 'm1', { name: '小美美' }, { records: answer })));
		}
	});

	it('取消：問題收掉、流程沒變、還原', () => {
		const s = new EditorSession(sampleFlow());
		recordOnce(s);
		const before = s.flow;
		let reverted = false;
		s.ask.send({ name: 'deleteAction', args: ['x1'] }, { revert: () => (reverted = true) });
		s.ask.answer('cancel');
		expect(s.ask.question).toBeNull();
		expect(s.flow).toBe(before);
		expect(reverted).toBe(true);
		expect(s.notice).toBe('');
	});

	it('改了、復原：問題收掉；復原的提示換成「已復原：…」', () => {
		const s = new EditorSession(sampleFlow());
		recordOnce(s);
		s.ask.send({ name: 'deleteAction', args: ['x1'] });
		rename(s, 'A');
		expect(s.ask.question).toBeNull();
		s.ask.send({ name: 'deleteAction', args: ['x1'] });
		s.notice = '提示';
		s.undo();
		expect(s.ask.question).toBeNull();
		expect(s.notice).toBe('已復原：改流程名字');
	});
});

describe('編輯 session：元件要的問題（「改」或「記」）', () => {
	it('「改」的問題成功：算一步，可以復原；確定鈕的字照給的', () => {
		const s = new EditorSession(sampleFlow());
		const ask = s.changeAsk({ confirmLabel: '確定刪除' });
		expect(ask.confirmLabel).toBe('確定刪除');
		ask.send({ name: 'renameFlow', args: ['全國賽'] });
		expect(s.flow!.name).toBe('全國賽');
		expect(s.unsaved).toBe(true);
		expect(s.undo()).toBe(true);
		expect(s.flow!.name).toBe('練習用');
	});

	it('「改」的問題還沒回答就換一支流程：問題收掉，新的流程不算沒存、新建不被看不到的問題擋住（#208）', () => {
		const s = new EditorSession(sampleFlow());
		// 元件（例：隊員面板）問了還沒答，之後元件被拆掉也還留著
		const ask = s.changeAsk();
		ask.send({ name: 'deleteMember', args: ['m1'] });
		expect(s.questionOpen).toBe(true);
		s.open(sampleFlow(), true);
		expect(ask.question).toBeNull();
		expect(s.questionOpen).toBe(false);
		expect(s.unsavedOrAsking).toBe(false);
	});

	it('「記」的問題成功：不算一步、不清重做', () => {
		const s = new EditorSession(sampleFlow());
		rename(s, 'A');
		s.undo();
		const attempt = { date: '2026-11-05', who: 'g1', practice: 'drill', whole: true, marks: { p1: '✓' } } as const;
		s.recordAsk().send({ name: 'recordAttempt', args: ['x1', attempt] });
		expect(records(s)).toBe(1);
		expect(s.unsaved).toBe(true);
		expect(s.canUndo).toBe(false);
		expect(s.canRedo).toBe(true);
	});

	it('用名字送：跑在 session 現在的流程上；「改」算一步，「記」不算', () => {
		const s = new EditorSession(sampleFlow());
		s.changeAsk().send({ name: 'renameFlow', args: ['全國賽'] });
		expect(s.flow!.name).toBe('全國賽');
		const attempt = { date: '2026-11-05', who: 'g1', practice: 'drill', whole: true, marks: { p1: '✓' } } as const;
		s.recordAsk().send({ name: 'recordAttempt', args: ['x1', attempt] });
		expect(records(s)).toBe(1);
		expect(s.flow!.name).toBe('全國賽');
		s.undo();
		expect(s.flow!.name).toBe('練習用');
		expect(records(s)).toBe(1);
	});

	it('場上和分組的問題也能用名字送', () => {
		const s = new EditorSession(sampleFlow());
		s.ask.send({ name: 'renameFlow', args: ['A'] });
		s.squadAsk.send({ name: 'renameFlow', args: ['B'] });
		expect(s.flow!.name).toBe('B');
	});
});

describe('編輯 session：分組數字鍵', () => {
	/** libSample 選好 x1（小美、小A 第 1 組，小B、小芳 第 2 組），再選 ids 這些人。 */
	function grouping(ids: string[]) {
		const s = new EditorSession(libSample());
		s.selectAction('x1');
		s.selectMembers(ids);
		return s;
	}
	const squads = (s: EditorSession) => squadNumbers(s.flow!.actions[0]);

	it('選到要分組的動作才有分組', () => {
		const s = new EditorSession(libSample());
		expect(s.groupingAction).toBeNull();
		s.selectAction('x1');
		expect(s.groupingAction?.id).toBe('x1');
	});

	it('數字鍵放進那一組，最多到新的一組；算一步', () => {
		const s = grouping(['m1']);
		expect(s.squadKey(2)).toBe(true);
		expect(squads(s)).toEqual([2, 1, 2, 2]);
		expect(s.canUndo).toBe(true);
		expect(s.squadKey(3)).toBe(true);
		expect(squads(s)).toEqual([3, 1, 2, 2]);
	});

	it('超過下一個組號不算', () => {
		const s = grouping(['m1']);
		const before = s.flow;
		expect(s.squadKey(4)).toBe(false);
		expect(s.flow).toBe(before);
	});

	it('0 移出組', () => {
		const s = grouping(['m1', 'm3']);
		expect(s.squadKey(0)).toBe(true);
		expect(squads(s)).toEqual([undefined, 1, undefined, 2]);
	});

	it('沒選人、選的人不在動作裡、沒選要分組的動作，都不算', () => {
		expect(grouping([]).squadKey(1)).toBe(false);
		expect(grouping(['m9']).squadKey(1)).toBe(false);
		const s = new EditorSession(libSample());
		s.selectMembers(['m1']);
		expect(s.squadKey(1)).toBe(false);
	});

	it('選的人只算動作裡的', () => {
		expect(grouping(['m1', 'm9']).squadPicked).toEqual(['m1']);
	});
});

describe('編輯 session：改完跳播放頭', () => {
	/** session 接上一個只記下「跳到哪、要不要重播」的播放。 */
	function withJumps(flow: Flow) {
		const jumps: { sec: number; replay: boolean }[] = [];
		const s = new EditorSession(flow, { sec: 0, opened() {}, changed() {}, jump: (sec, replay) => void jumps.push({ sec, replay }) });
		return { s, jumps };
	}

	it('拖人插了站位：提示說插了第幾張，播放頭停到那張（播放中不重播）', () => {
		const { s, jumps } = withJumps(libSample());
		s.ask.send({ name: 'moveMembers', args: [2, { m1: [1, 1] }] }, { done: (r) => s.moved(r) });
		expect(s.flow!.formations).toHaveLength(2);
		expect(s.canUndo).toBe(true);
		expect(s.notice).toBe('已插入站位 2；大家的位置自動帶入');
		expect(jumps).toEqual([{ sec: 2, replay: false }]);
	});

	it('拖人改到現有的站位、往後帶：提示說帶了幾張', () => {
		const { s, jumps } = withJumps(flowOf(insertFormation(libSample(), 2)));
		s.notice = '舊的提示';
		s.ask.send({ name: 'moveMembers', args: [0, { m1: [1, 1] }] }, { done: (r) => s.moved(r) });
		expect(s.notice).toBe('已改站位 1；往後帶了 1 張');
		expect(jumps).toEqual([{ sec: 0, replay: false }]);
	});

	it('挪站位：提示改到哪（旁邊有復原）、選著這張，播放頭跳到新的站位時間（播放中從那裡重播）', () => {
		const { s, jumps } = withJumps(flowOf(insertFormation(libSample(), 2)));
		s.notice = '舊的提示';
		const id = s.flow!.formations[1].id;
		const to = { segmentId: 's1', at: 16 };
		s.ask.send({ name: 'moveFormation', args: [id, to] }, { done: (r) => s.formationMoved(id, r) });
		expect(s.selectedFormationId).toBe(id);
		expect(s.notice).toBe('已改站位 2；改到 2-1');
		expect(s.noticeButton?.name).toBe('復原：改站位 2');
		expect(jumps).toEqual([{ sec: toSeconds(s.flow!, to), replay: true }]);
	});

	it('跳到同一秒也每次都叫到播放', () => {
		const { s, jumps } = withJumps(libSample());
		s.moved({ inserted: false, sec: 0, carried: 0 });
		s.moved({ inserted: false, sec: 0, carried: 0 });
		expect(jumps).toHaveLength(2);
	});
});

describe('編輯 session：檢視模式', () => {
	it('改的問題、場上的問題、復原都擋下，說原因；記照記；切回編輯就能復原', () => {
		const s = new EditorSession(sampleFlow());
		rename(s, '全國賽');
		s.viewing = true;
		const before = s.flow;
		const asked = s.changeAsk();
		asked.send({ name: 'renameFlow', args: ['區賽'] });
		expect(asked.error).toBe(m.session_view_only());
		s.ask.send({ name: 'renameFlow', args: ['區賽'] });
		expect(s.notice).toBe(m.session_view_only());
		s.notice = '';
		expect(s.undo()).toBe(false);
		expect(s.notice).toBe(m.session_view_only());
		expect(s.flow).toBe(before);
		recordOnce(s);
		expect(records(s)).toBe(1);
		s.viewing = false;
		expect(s.undo()).toBe(true);
		expect(s.flow!.name).toBe('練習用');
	});
});

describe('編輯 session：站位 ⌘C 換流程', () => {
	it('複製站位後開另一支流程：⌘V 不貼（id 會跟上一支重複，不能把別支的位置貼到別人身上）', () => {
		const flow = flowOf(insertFormation(libSample(), 2));
		const s = new EditorSession(flow);
		s.selectFormation(flow.formations[0].id);
		expect(s.copyFormation()).toBe(true);
		s.open(flowOf(insertFormation(libSample(), 2)));
		const before = s.flow;
		expect(s.pasteFormation(0)).toBe(false);
		expect(s.flow).toBe(before);
	});
});

describe('編輯 session：復原把這一步清掉的紀錄一起帶回來（ADR 0007）', () => {
	/**
	 * ratedSample 加上紀錄：x1 第 1 組整個做 ✓✓△（整次不成功）、只練下法 ✗；第 2 組整個做 ✓✗（下法空著）、只練上法 ✓；
	 * x2 騰翻小美 ✓。
	 */
	function recordedFlow(): Flow {
		let flow = ratedSample();
		const add = (actionId: string, who: string, whole: boolean, marks: Record<string, Mark>) => {
			flow = flowOf(recordAttempt(flow, actionId, { date: '2026-11-05', who, practice: 'drill', whole, marks }));
		};
		add('x1', 'g1', true, { p1: '✓', p2: '✓', p3: '△' });
		add('x1', 'g1', false, { p3: '✗' });
		add('x1', 'g2', true, { p1: '✓', p2: '✗' });
		add('x1', 'g2', false, { p1: '✓' });
		add('x2', 'm1', true, { p4: '✓' });
		return flow;
	}

	/** 每個記成功率的動作：紀錄和算出來的次數。 */
	const rates = (flow: Flow) =>
		flow.actions
			.filter((a) => a.successRate)
			.map((a) => ({
				id: a.id,
				records: a.successRate!.records,
				counts: rateCounts(a.successRate!.phases, a.successRate!.records)
			}));

	const steps: [string, (f: Flow) => CommandResult][] = [
		['段裁短（裁掉下法、刪掉騰翻）', (f) => updateSegment(f, 's1', { eights: 1, lastBeats: 6 }, { confirmed: true })],
		['刪環節（下法）', (f) => deletePhase(f, 'x1', 'p3', { confirmed: true })],
		['刪動作（Lib）', (f) => deleteAction(f, 'x1', { confirmed: true })],
		['刪隊員（小芳，第 2 組選清掉）', (f) => deleteMember(f, 'm4', { records: 'clear' })],
		['改名選清掉（小美）', (f) => updateMember(f, 'm1', { name: '小芳芳' }, { records: 'clear' })]
	];

	it.each(steps)('%s：做 → 復原，紀錄和成功率跟做之前一樣；再重做跟做之後一樣', (_, step) => {
		const s = new EditorSession(recordedFlow());
		const before = rates(s.flow!);
		expect(s.change(flowOf(step(s.flow!)))).toBe(true);
		const after = rates(s.flow!);
		expect(after).not.toEqual(before);
		s.undo();
		expect(rates(s.flow!)).toEqual(before);
		s.redo();
		expect(rates(s.flow!)).toEqual(after);
	});

	it.each(steps)('%s：做了之後才「記」的一次，復原、重做都還在', (_, step) => {
		const s = new EditorSession(recordedFlow());
		const before = rates(s.flow!);
		s.change(flowOf(step(s.flow!)));
		const after = rates(s.flow!);
		// 騰翻還在就記小A 的騰翻；騰翻被裁掉了就記 Lib 第 1 組的上法
		const target = s.flow!.actions.some((a) => a.id === 'x2') ? 'x2' : 'x1';
		const [who, phase] = target === 'x2' ? ['m2', 'p4'] : ['g1', 'p1'];
		const input = { date: '2026-11-06', who, practice: 'drill', whole: false, marks: { [phase]: '✓' } } as const;
		// 新的一次在一步裡記（亂數 id）：不會撞到這一步清掉的那幾次的 id（ADR 0014）
		s.record(flowOf(inStep('later', () => recordAttempt(s.flow!, target, input))));
		const added = s.flow!.actions.find((a) => a.id === target)!.successRate!.records.at(-1)!;
		const plusAdded = (list: ReturnType<typeof rates>) =>
			list.map((r) => (r.id === target ? [...r.records, added] : r.records));
		s.undo();
		expect(rates(s.flow!).map((r) => r.records)).toEqual(plusAdded(before));
		s.redo();
		expect(rates(s.flow!).map((r) => r.records)).toEqual(plusAdded(after));
	});

	it('刪掉有記號的環節再復原：整次成功率還是 0%，不會變 100%（N02）', () => {
		const s = new EditorSession(recordedFlow());
		s.change(flowOf(deletePhase(s.flow!, 'x1', 'p3', { confirmed: true })));
		s.undo();
		const x1 = s.flow!.actions.find((a) => a.id === 'x1')!.successRate!;
		const g1 = x1.records.filter((r) => r.who === 'g1');
		expect(rateCounts(x1.phases, g1).whole).toEqual({ clean: 0, whole: 1 });
	});

	/** 只練下法 ✗ 的那一次：刪掉下法時整筆不見，復原後回來。 */
	const onlyLoad = (s: EditorSession) => s.flow!.actions.find((a) => a.id === 'x1')!.successRate!.records[1];
	const x1Records = (s: EditorSession) => s.flow!.actions.find((a) => a.id === 'x1')!.successRate!.records;

	it('復原回來的一次，用「記」刪掉，再重做、復原：不會又跑回來', () => {
		const s = new EditorSession(recordedFlow());
		s.change(flowOf(deletePhase(s.flow!, 'x1', 'p3', { confirmed: true })));
		s.undo();
		const gone = onlyLoad(s);
		s.record(flowOf(deleteAttempt(s.flow!, 'x1', gone.id)));
		s.redo();
		s.undo();
		expect(x1Records(s).map((r) => r.id)).not.toContain(gone.id);
	});

	it('復原回來的一次，用「記」改了記號，再重做、復原：回來的是改過的，不是原本的', () => {
		const s = new EditorSession(recordedFlow());
		s.change(flowOf(deletePhase(s.flow!, 'x1', 'p3', { confirmed: true })));
		s.undo();
		const id = onlyLoad(s).id;
		s.record(flowOf(changeAttempt(s.flow!, 'x1', id, { p3: '✓' })));
		s.redo();
		s.undo();
		expect(x1Records(s).find((r) => r.id === id)?.marks).toEqual({ p3: '✓' });
	});
});

describe('編輯 session：能復原的事做完都有提示（F 群）', () => {
	/** libSample 再插一張站位 2（第 2 秒）。 */
	const twoFormations = () => flowOf(insertFormation(libSample(), 2));
	const dragged = (s: EditorSession, sec: number) =>
		s.ask.send({ name: 'moveMembers', args: [sec, { m1: [1, 1] }] }, { done: (r) => s.moved(r) });
	const copyFirst = (s: EditorSession) => {
		s.selectFormation(s.flow!.formations[0].id);
		s.copyFormation();
	};

	/** 每個會算一步復原的指令（名字、開頭的流程、做一次）。 */
	const steps: [string, () => Flow, (s: EditorSession) => void][] = [
		['直接 change', libSample, (s) => s.change(flowOf(renameFlow(s.flow!, 'A')))],
		['場上的問題', libSample, (s) => s.ask.send({ name: 'renameFlow', args: ['A'] })],
		['元件的「改」的問題', libSample, (s) => s.changeAsk().send({ name: 'renameFlow', args: ['A'] })],
		[
			'元件的問題問了再確定',
			ratedSample,
			(s) => {
				const ask = s.changeAsk({ confirmLabel: '確定刪除' });
				// 音樂 1 縮短到 1 個八拍：裁短、刪掉後面的動作要確認
				ask.send({ name: 'updateSegment', args: ['s1', { eights: 1 }] });
				ask.answer('confirm');
			}
		],
		[
			'分組數字鍵',
			libSample,
			(s) => {
				s.selectAction('x1');
				s.selectMembers(['m1']);
				s.squadKey(2);
			}
		],
		['方向鍵移人', twoFormations, (s) => s.nudge('k', { name: 'moveMembers', args: [2, { m1: [1, 1] }] }, { done: (r) => s.moved(r) })],
		['拖人插了站位', libSample, (s) => dragged(s, 2)],
		['拖人改現有的最後一張（沒插、沒往後帶）', twoFormations, (s) => dragged(s, 2)],
		['拖人往後帶', twoFormations, (s) => dragged(s, 0)],
		[
			'只改這張',
			twoFormations,
			(s) => {
				dragged(s, 0);
				s.noticeButton!.run!();
			}
		],
		[
			'挪站位',
			twoFormations,
			(s) => {
				const id = s.flow!.formations[1].id;
				s.ask.send({ name: 'moveFormation', args: [id, { segmentId: 's1', at: 16 }] }, { done: (r) => s.formationMoved(id, r) });
			}
		],
		['刪站位', twoFormations, (s) => s.removeFormation(s.flow!.formations[1].id)],
		['刪動作', libSample, (s) => s.removeAction('x1')],
		[
			'⌘V 貼到新的一拍',
			libSample,
			(s) => {
				copyFirst(s);
				s.pasteFormation(4);
			}
		],
		[
			'⌘V 貼到現有的站位',
			twoFormations,
			(s) => {
				copyFirst(s);
				s.change(flowOf(moveMembers(s.flow!, 2, { m1: [1, 1] })));
				s.pasteFormation(2);
			}
		]
	];

	it.each(steps)('%s：提示寫出這一步做了什麼（含復原的名字），旁邊有按鈕（N21）', (_, start, step) => {
		const s = new EditorSession(start());
		s.notice = '舊的提示';
		step(s);
		expect(s.canUndo).toBe(true);
		expect(s.undoLabel).not.toBe('');
		expect(s.notice).toContain(s.undoLabel);
		expect(s.noticeButton).not.toBeNull();
	});

	it('拖人改現有的最後一張：沒插、沒往後帶也說「已改站位 N」，旁邊有復原（N21）', () => {
		const s = new EditorSession(twoFormations());
		dragged(s, 2);
		expect(s.notice).toBe('已改站位 2');
		expect(s.noticeButton?.label).toBe('復原');
	});

	it('拖人插了站位寫大家的位置自動帶入；⌘V 寫貼上複製的站位，不說自動帶入（N46）', () => {
		const drag = new EditorSession(libSample());
		dragged(drag, 2);
		expect(drag.notice).toBe('已插入站位 2；大家的位置自動帶入');
		const paste = new EditorSession(libSample());
		copyFirst(paste);
		paste.pasteFormation(4);
		expect(paste.notice).toBe('已插入站位 2；貼上複製的站位');
	});

	it('刪有紀錄的動作：提示寫清掉幾次紀錄、按復原會回來（N25）', () => {
		const s = new EditorSession(ratedSample());
		const input = { date: '2026-11-05', who: 'm1', practice: 'drill', whole: true, marks: { p4: '✓' } } as const;
		s.record(flowOf(recordAttempt(s.flow!, 'x2', input)));
		s.removeAction('x2');
		s.ask.answer('confirm');
		expect(s.flow!.actions.some((a) => a.id === 'x2')).toBe(false);
		expect(s.notice).toBe('已刪動作 騰翻；1 次紀錄一起清掉，按復原會回來');
	});

	it('改成一樣的不算一步：不出「已…」的提示', () => {
		const s = new EditorSession(libSample());
		s.ask.send({ name: 'renameFlow', args: [s.flow!.name] });
		expect(s.notice).toBe('');
	});
});

describe('編輯 session：書籤', () => {
	/** 音樂 1、音樂 2，一個從音樂 1 跨到音樂 2 的書籤。 */
	function twoSegments(): Flow {
		let flow = flowOf(createFlow({ name: '書籤', field: { strips: 9, layout: 'vertical' } }));
		flow = flowOf(addSegment(flow, 'music'));
		flow = flowOf(addSegment(flow, 'music'));
		return flowOf(addBookmark(flow, '跨段', { segmentId: 's1', at: 8 }, { segmentId: 's2', at: 8 }));
	}

	it('段換了順序、B 跑到 A 前面：書籤拿掉，提示說拿掉了哪個（不會悄悄不見）', () => {
		const s = new EditorSession(twoSegments());
		s.ask.send({ name: 'moveSegment', args: ['s2', -1] });
		expect(s.flow!.bookmarks).toEqual([]);
		expect(s.notice).toBe('已把音樂 2 移到音樂 1 前面；書籤「跨段」也拿掉了');
		s.undo();
		expect(s.flow!.bookmarks!.map((b) => b.name)).toEqual(['跨段']);
	});

	it('復原再重做：重做的提示也說拿掉了哪個書籤', () => {
		const s = new EditorSession(twoSegments());
		s.ask.send({ name: 'moveSegment', args: ['s2', -1] });
		s.undo();
		s.redo();
		expect(s.flow!.bookmarks).toEqual([]);
		expect(s.notice).toBe('已重做：把音樂 2 移到音樂 1 前面；書籤「跨段」也拿掉了');
	});

	it('別人調了段的順序、書籤跟著拿掉：提示說是誰、拿掉了哪個', () => {
		const before = twoSegments();
		const s = new EditorSession(before);
		const other = new EditorSession(before);
		other.ask.send({ name: 'moveSegment', args: ['s2', -1] });
		s.applyRemote(remoteChange(before, other.flow!), '王教練');
		expect(s.flow!.bookmarks).toEqual([]);
		expect(s.notice).toBe('王教練改了段：書籤「跨段」也拿掉了');
	});

	it('別人只刪了一個書籤（段沒動）：不說成「改了段」', () => {
		const before = twoSegments();
		const s = new EditorSession(before);
		const other = new EditorSession(before);
		other.ask.send({ name: 'deleteBookmark', args: [before.bookmarks![0].id] });
		s.applyRemote(remoteChange(before, other.flow!), '王教練');
		expect(s.flow!.bookmarks).toEqual([]);
		expect(s.notice ?? '').not.toMatch(/改了段/);
	});

	it('刪書籤本身不多說', () => {
		const s = new EditorSession(twoSegments());
		s.ask.send({ name: 'deleteBookmark', args: ['k1'] });
		expect(s.notice).toBe('已刪書籤「跨段」');
	});
});

describe('編輯 session：換上流程的每條路，提示和選取修剪（#316）', () => {
	/** 選著動作 x1、小美（m1）、小A（m2）；提示是「舊的提示」。 */
	function picked(): EditorSession {
		const s = new EditorSession(libSample());
		s.selectAction('x1');
		s.selectMembers(['m1', 'm2']);
		s.notice = '舊的提示';
		return s;
	}
	/** 刪掉動作 x1 和小A 的流程。 */
	const without = (flow: Flow) => flowOf(deleteMember(flowOf(deleteAction(flow, 'x1', { confirmed: true })), 'm2', { confirmed: true }));

	it('記：選取、提示都不動', () => {
		const s = picked();
		s.record(flowOf(recordAttempt(s.flow!, 'x1', { date: '2026-11-05', who: 'g1', practice: 'drill', whole: true, marks: { p1: '✓' } })));
		expect(s.selectedActionId).toBe('x1');
		expect(s.selectedMemberIds).toEqual(['m1', 'm2']);
		expect(s.notice).toBe('舊的提示');
	});

	it('被退回：刪掉的從選取拿掉，提示換成退回原因', () => {
		const s = picked();
		s.reset(without(s.flow!), '沒改成');
		expect(s.selectedActionId).toBeNull();
		expect(s.selectedMemberIds).toEqual(['m1']);
		expect(s.notice).toBe('沒改成');
	});

	it('別人改的：刪掉的從選取拿掉，在改的動作被刪了說是誰', () => {
		const s = picked();
		const before = s.flow!;
		s.applyRemote(remoteChange(before, without(before)), '王教練');
		expect(s.selectedActionId).toBeNull();
		expect(s.selectedMemberIds).toEqual(['m1']);
		expect(s.notice).toBe('王教練刪掉了你在改的動作「技巧·Lib」');
	});

	it('換成伺服器做出來的樣子：刪掉的從選取拿掉，提示不動；一樣的不換', () => {
		const s = picked();
		const same = structuredClone(s.flow!);
		s.settle(same);
		expect(s.flow).not.toBe(same);
		s.settle(without(s.flow!));
		expect(s.selectedActionId).toBeNull();
		expect(s.selectedMemberIds).toEqual(['m1']);
		expect(s.notice).toBe('舊的提示');
	});

	it('改：刪掉的從選取拿掉，提示說做了什麼', () => {
		const s = picked();
		s.change(without(s.flow!), undefined, '刪東西');
		expect(s.selectedActionId).toBeNull();
		expect(s.selectedMemberIds).toEqual(['m1']);
		expect(s.notice).toBe('已刪東西');
	});

	it('復原、重做：回來的不會自己選上，刪掉的從選取拿掉', () => {
		const s = picked();
		s.change(without(s.flow!), undefined, '刪東西');
		s.undo();
		expect(s.selectedActionId).toBeNull();
		expect(s.notice).toBe('已復原：刪東西');
		s.selectAction('x1');
		s.selectMembers(['m1', 'm2']);
		s.redo();
		expect(s.selectedActionId).toBeNull();
		expect(s.selectedMemberIds).toEqual(['m1']);
		expect(s.notice).toBe('已重做：刪東西');
	});

	it('再復原一次、說的一樣：提示重新算 5 秒', () => {
		vi.useFakeTimers();
		try {
			const s = new EditorSession(libSample());
			rename(s, 'A');
			s.change(flowOf(renameFlow(s.flow!, 'B')), undefined, '改流程名字');
			s.change(flowOf(renameFlow(s.flow!, 'C')), undefined, '改流程名字');
			s.undo();
			vi.advanceTimersByTime(4000);
			s.undo();
			vi.advanceTimersByTime(4000);
			expect(s.notice).toBe('已復原：改流程名字');
		} finally {
			vi.useRealTimers();
		}
	});
});

describe('編輯 session：換上流程只給頁面一個通知（#317）', () => {
	/** 音樂 1、音樂 2，書籤「二」在音樂 2 上。 */
	function twoSegments(): Flow {
		let flow = flowOf(createFlow({ name: '兩段', field: { strips: 9, layout: 'vertical' } }));
		flow = flowOf(addSegment(flow, 'music'));
		flow = flowOf(addSegment(flow, 'music'));
		return flowOf(addBookmark(flow, '二', { segmentId: 's2', at: 0 }, null));
	}
	const noS2 = (flow: Flow) => flowOf(deleteSegment(flow, 's2', { confirmed: true }));
	/** 接上通知，記下每一次收到的。 */
	function heard(s: EditorSession): Swapped[] {
		const got: Swapped[] = [];
		s.onswap = (x) => got.push(x);
		return got;
	}

	it('每一條路換上流程都通知一次，帶著不見的段', () => {
		const s = new EditorSession(twoSegments());
		const got = heard(s);
		s.change(noS2(s.flow!), undefined, '刪段');
		s.undo();
		s.redo();
		s.reset(twoSegments(), '沒改成');
		s.settle(noS2(s.flow!));
		s.applyRemote(remoteChange(s.flow!, twoSegments()), '王教練');
		s.applyRemote(remoteChange(s.flow!, noS2(s.flow!)), '王教練');
		s.record({ ...s.flow! });
		expect(got.map((x) => x.lostSegments)).toEqual([['s2'], [], ['s2'], [], ['s2'], [], ['s2'], []]);
		expect(got.every((x) => !x.switched)).toBe(true);
	});

	it('打開：換了一支流程才算換（同一支換成最新的、回到首頁不算）', () => {
		const s = new EditorSession(twoSegments());
		const got = heard(s);
		s.open(libSample(), true);
		s.open(libSample(), true, false);
		s.open(null);
		expect(got.map((x) => x.switched)).toEqual([true, false, false]);
	});

	it('被退回、換成伺服器的樣子，開著的段設定那一段不見了：不另外說（頁面自己關掉）', () => {
		const s = new EditorSession(twoSegments());
		s.segmentOpen = () => 's2';
		s.reset(noS2(s.flow!), '沒改成');
		expect(s.notice).toBe('沒改成；書籤「二」也拿掉了');
		const t = new EditorSession(twoSegments());
		t.segmentOpen = () => 's2';
		t.notice = '舊的提示';
		t.settle(noS2(t.flow!));
		expect(t.notice).toBe('書籤「二」也拿掉了');
	});

	it('別人刪了開著的段設定那一段、連帶拿掉書籤：兩件事都說，段在前', () => {
		const s = new EditorSession(twoSegments());
		s.segmentOpen = () => 's2';
		s.applyRemote(remoteChange(s.flow!, noS2(s.flow!)), '王教練');
		expect(s.notice).toBe('王教練刪掉了你在改的段；王教練改了段：書籤「二」也拿掉了');
	});

	it('別人刪了開著的段設定那一段（沒有書籤）：說是誰刪掉了你在改的段', () => {
		const s = new EditorSession(twoSegments());
		s.segmentOpen = () => 's1';
		s.applyRemote(remoteChange(s.flow!, flowOf(deleteSegment(s.flow!, 's1', { confirmed: true }))), '王教練');
		expect(s.notice).toBe('王教練刪掉了你在改的段');
	});

	it('別人刪的不是開著的那一段：不說刪掉了你在改的段', () => {
		const s = new EditorSession(twoSegments());
		s.segmentOpen = () => 's1';
		s.applyRemote(remoteChange(s.flow!, noS2(s.flow!)), '王教練');
		expect(s.notice).toBe('王教練改了段：書籤「二」也拿掉了');
	});
});
