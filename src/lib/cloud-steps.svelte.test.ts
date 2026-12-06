// 一步被退回的提示。伺服器送原因的代號（why，ADR 0017）；還沒更新的伺服器（部署、退版時）不送，照它寫的中文。
import { describe, expect, it } from 'vitest';
import { withUnsent } from '#lib/unsent-journal.js';
import { droppedTexts, sentBack, type Rejected } from '#lib/cloud-steps.svelte.js';
import { localStorageKey } from '#lib/paraglide/runtime.js';
import { putRecords, takeRecords, type Flow, type StoredAttempt } from '#lib/core';
import type { UnsentRecords } from '#lib/offline-store.js';
import { ratedSample } from '#lib/test-flows.js';

const rejected = (message: string, by?: string): Rejected => ({
	kind: 'rejected',
	stepId: 's1',
	message,
	...(by === undefined ? {} : { by }),
	flow: null,
	step: 3
});

describe('沒有代號的退回（還沒更新的伺服器）', () => {
	it('沒寫誰改的：照伺服器寫的', () => {
		expect(sentBack(rejected('沒存進去：找不到這個隊員'), '改名')).toBe('沒存進去：找不到這個隊員');
	});

	it('別人改了流程、被規則擋下：前面加上誰改的', () => {
		expect(sentBack(rejected('這一拍已經有站位', '王教練'), '加站位')).toBe('王教練剛改了流程，你的「加站位」沒改成：這一拍已經有站位');
	});

	it('別人改了同一個地方（原因是空的）', () => {
		expect(sentBack(rejected('', '王教練'), '改名')).toBe('王教練剛改了同一個地方，你的「改名」沒改成');
	});
});

describe('流程核心的原因有代號（ADR 0017）', () => {
	it('英文畫面：退回的句子和裡面的原因都是英文', () => {
		localStorage.setItem(localStorageKey, 'en');
		const reason = { message: '沒有指令', why: { code: 'commands_none' } } as const;
		const blocked: Rejected = { ...rejected('沒存進去：沒有指令'), why: { code: 'blocked', reason, ask: false } };
		expect(sentBack(blocked, '改名')).toBe('Not saved: No commands');
		const undo: Rejected = { ...rejected('這步不能復原：沒有指令'), why: { code: 'undoBlocked', reason, redo: false } };
		expect(sentBack(undo, '改名')).toBe("Can't undo this: No commands");
	});

	it('原因還沒改成代號：裡面照中文', () => {
		localStorage.setItem(localStorageKey, 'en');
		const blocked: Rejected = { ...rejected('沒存進去：找不到這個隊員'), why: { code: 'blocked', reason: { message: '找不到這個隊員' }, ask: false } };
		expect(sentBack(blocked, '改名')).toBe('Not saved: 找不到這個隊員');
	});
});

describe('沒存進去那一列（存起來的是代號，畫面照現在的語言寫）', () => {
	const row = { id: 't1', date: '2026-11-21', action: '技巧·Lib', who: '第 2 組', marks: '✓', runThrough: true, note: '王教練已經記了這次全上的第 2 組' };
	const why = { action: { code: 'success_rate_squad', n: '1' }, who: { code: 'success_rate_squad', n: '2' } } as const;

	it('英文：先記的人、組照語言寫；沒有名字寫 Someone else；舊版存的（沒有代號）照寫好的字', () => {
		localStorage.setItem(localStorageKey, 'en');
		const named = droppedTexts({ ...row, why: { ...why, note: { by: '王教練', which: why.who } } });
		expect(named).toEqual({ action: 'Stunt group 1', who: 'Stunt group 2', note: '王教練 already recorded Stunt group 2 in this full out' });
		expect(droppedTexts({ ...row, why: { ...why, note: { by: null, which: null } } }).note).toBe('Someone else already recorded this stunt group in this full out');
		expect(droppedTexts(row)).toEqual({ action: '技巧·Lib', who: '第 2 組', note: '王教練已經記了這次全上的第 2 組' });
	});

	it('中文跟以前一字不差', () => {
		localStorage.setItem(localStorageKey, 'zh-TW');
		expect(droppedTexts({ ...row, why: { ...why, note: { by: '王教練', which: why.who } } }).note).toBe('王教練已經記了這次全上的第 2 組');
		expect(droppedTexts({ ...row, why: { ...why, note: { by: null, which: null } } }).note).toBe('別人已經記了這次全上的這一組');
	});
});

describe('刪除帳號的人改的步（#369）：伺服器送的名字是空的，寫「別人」', () => {
	it('後來改過、改了同一個地方、改了流程被擋下', () => {
		localStorage.setItem(localStorageKey, 'zh-TW');
		const undo: Rejected = { ...rejected('別人後來改過，這步不能復原'), why: { code: 'undoChangedLater', by: '', redo: false } };
		expect(sentBack(undo, '改名')).toBe('別人後來改過，這步不能復原');
		const same: Rejected = { ...rejected('', ''), why: { code: 'sameThing' } };
		expect(sentBack(same, '改名')).toBe('別人剛改了同一個地方，你的「改名」沒改成');
		expect(sentBack(rejected('這一拍已經有站位', ''), '加站位')).toBe('別人剛改了流程，你的「加站位」沒改成：這一拍已經有站位');
	});

	it('英文：Someone else', () => {
		localStorage.setItem(localStorageKey, 'en');
		const undo: Rejected = { ...rejected('別人後來改過，這步不能復原'), why: { code: 'undoChangedLater', by: '', redo: true } };
		expect(sentBack(undo, '改名')).toMatch(/^Someone else /);
		localStorage.setItem(localStorageKey, 'zh-TW');
	});
});

describe('打開時把這台還沒傳的放回伺服器給的流程（withUnsent，#260）', () => {
	const attempt = (id: string): StoredAttempt => ({ actionId: 'x1', attempt: { id, date: '2026-11-04', who: 'g1', practice: 'drill', whole: true, marks: { p1: '✓' } } });
	const ids = (flow: Flow) => takeRecords(flow).records.map((r) => r.attempt.id);
	const unsent = (amends: UnsentRecords['amends']): UnsentRecords => ({ flowId: 'c1', flowName: '區賽', records: [], amends, dropped: [] });
	const server = () => putRecords(ratedSample(), [attempt('tabc123def456'), attempt('tzzz000yyy111')]);

	it('刪了又救回、都還沒送到：伺服器上的那一次照樣在', () => {
		const flow = withUnsent(
			server(),
			unsent([
				{ ids: ['tabc123def456'], request: { kind: 'deleteRecords', ids: ['tabc123def456'] } },
				{ ids: ['tabc123def456'], request: { kind: 'restoreRecords', ids: ['tabc123def456'] } }
			])
		);
		expect(ids(flow).sort()).toEqual(['tabc123def456', 'tzzz000yyy111']);
	});

	it('只刪了沒救回：拿掉', () => {
		const flow = withUnsent(server(), unsent([{ ids: ['tabc123def456'], request: { kind: 'deleteRecords', ids: ['tabc123def456'] } }]));
		expect(ids(flow)).toEqual(['tzzz000yyy111']);
	});
});
