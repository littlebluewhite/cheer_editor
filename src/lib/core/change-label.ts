// 這一步改了什麼：比對改之前和改之後的流程，寫成一句短的（例：「插入站位 3」）。
// 復原、重做的提示用它：「已復原：插入站位 3」。一步改到好幾樣時，寫最主要的那樣
// （刪隊員會連帶改動作、站位，寫「刪隊員」）。

import { actionNameWhy, actionWhy, categoryWhy, type Action } from './action-types';
import { cueWhy, whoWhy, type Cue } from './cues';
import { rangeWhy } from './beat-range';
import type { Flow } from './flow';
import type { Segment } from './segment';
import { atWhy, labelWhy, lengthWhy, segmentSpans } from './time';
import { joined, type Why, type WhyCode, type WhyParam } from './why';

interface Item {
	id: string;
}

/** 兩串（照 id）的差別：多了哪些、少了哪些、哪一個換了內容、順序有沒有變。 */
function diff<T extends Item>(before: T[], after: T[]) {
	const had = new Set(before.map((x) => x.id));
	const has = new Set(after.map((x) => x.id));
	const added = after.filter((x) => !had.has(x.id));
	const removed = before.filter((x) => !has.has(x.id));
	const changed = after.find((x) => had.has(x.id) && !before.includes(x));
	const kept = (xs: T[], ids: Set<string>) => xs.filter((x) => ids.has(x.id)).map((x) => x.id);
	const reordered = kept(before, has).join() !== kept(after, had).join();
	return { added, removed, changed, reordered };
}

/** 段名（音樂 1、口號 3）：畫面上段列寫的，照 flow 那時候的順序數（U39，不寫「第 N 段」）。 */
function nameOf(flow: Flow, segment: Segment): Why {
	return labelWhy(segmentSpans(flow).find((s) => s.segment.id === segment.id)!);
}

/** 改了那一段（段名 segment）的哪一樣（音樂、BPM、第一拍、八拍數、秒數），好幾樣一起改寫最前面那樣（N62）。 */
function segmentLabel(was: Segment, now: Segment, segment: Why): Why {
	if (was.kind === 'music' && now.kind === 'music') {
		if (was.audioId !== now.audioId) {
			if (was.audioId === null) return { code: 'change_label_load_audio', segment };
			return { code: now.audioId === null ? 'change_label_remove_audio' : 'change_label_replace_audio', segment };
		}
		if (was.bpm !== now.bpm) return { code: 'change_label_bpm', segment };
		if (was.firstBeatSec !== now.firstBeatSec) return { code: 'change_label_first_beat', segment };
		if (was.halfBeats !== now.halfBeats) return { code: 'change_label_eights', segment };
	}
	if (was.kind === 'chant' && now.kind === 'chant' && was.tenths !== now.tenths) return { code: 'change_label_seconds', segment };
	return { code: 'change_label_segment', segment };
}

/** 這一步改了什麼（代號，畫面照語言寫）；看不出來（例：只換了內部的東西）就是「修改」。 */
export function changeLabel(before: Flow, after: Flow): Why {
	if (before.members !== after.members) {
		const d = diff(before.members, after.members);
		if (d.added.length === 1) return { code: 'change_label_add_member', name: d.added[0].name };
		if (d.added.length) return { code: 'change_label_add_members', count: d.added.length };
		if (d.removed.length === 1) return { code: 'change_label_delete_member', name: d.removed[0].name };
		if (d.removed.length) return { code: 'change_label_delete_members', count: d.removed.length };
		if (d.reordered) return { code: 'change_label_order_members' };
		if (d.changed) return { code: 'change_label_change_member', name: d.changed.name };
	}
	if (before.segments !== after.segments) {
		const d = diff(before.segments, after.segments);
		// 段名照教練按的時候看到的：刪、切、換順序用改之前的，加、改用改之後的（段名照順序數，改了會換）
		if (d.added.length) {
			const at = after.segments.indexOf(d.added[0]);
			// 切成兩段：新的一段接在剛變短的那一段後面
			if (d.added.length === 1 && at > 0 && after.segments[at - 1] === d.changed) {
				return { code: 'change_label_split_segment', segment: nameOf(before, d.changed) };
			}
			return { code: 'change_label_add_segment', segment: nameOf(after, d.added[0]) };
		}
		if (d.removed.length) return { code: 'change_label_delete_segment', segment: nameOf(before, d.removed[0]) };
		if (d.reordered) {
			// 跟旁邊那段換位置（往前移、往後移）：寫誰移到誰前面
			const i = after.segments.findIndex((s, k) => s.id !== before.segments[k]?.id);
			const [moved, other] = [after.segments[i], after.segments[i + 1]];
			const swapped = before.segments[i]?.id === other?.id && before.segments[i + 1]?.id === moved.id;
			const same = after.segments.every((s, k) => k === i || k === i + 1 || s.id === before.segments[k]?.id);
			if (swapped && same) return { code: 'change_label_move_segment', segment: nameOf(before, moved), other: nameOf(before, other) };
			return { code: 'change_label_order_segments' };
		}
		if (d.changed) return segmentLabel(before.segments.find((s) => s.id === d.changed!.id)!, d.changed, nameOf(after, d.changed));
	}
	if (before.customRoles !== after.customRoles) {
		const d = diff(before.customRoles, after.customRoles);
		if (d.added.length) return { code: 'change_label_add_role', name: d.added[0].name };
		if (d.removed.length) return { code: 'change_label_delete_role', name: d.removed[0].name };
		if (d.changed) return { code: 'change_label_change_role', name: d.changed.name };
	}
	if (before.field !== after.field) return { code: 'change_label_field' };
	if (before.formations !== after.formations) {
		const d = diff(before.formations, after.formations);
		if (d.added.length) return { code: 'change_label_insert_formation', n: after.formations.indexOf(d.added[0]) + 1 };
		if (d.removed.length) return { code: 'change_label_delete_formation', n: before.formations.indexOf(d.removed[0]) + 1 };
		if (d.changed) return { code: 'change_label_change_formation', n: after.formations.indexOf(d.changed) + 1 };
	}
	if (before.actions !== after.actions) {
		const d = diff(before.actions, after.actions);
		if (d.added.length) return { code: 'change_label_add_action', action: actionWhy(d.added[0]) };
		if (d.removed.length) return { code: 'change_label_delete_action', action: actionWhy(d.removed[0]) };
		if (d.changed) return actionChangeLabel(after, before.actions.find((a) => a.id === d.changed!.id)!, d.changed);
	}
	if (before.bookmarks !== after.bookmarks) {
		const d = diff(before.bookmarks ?? [], after.bookmarks ?? []);
		if (d.added.length) return { code: 'change_label_add_bookmark', name: d.added[0].name };
		if (d.removed.length) return { code: 'change_label_delete_bookmark', name: d.removed[0].name };
		if (d.changed) return { code: 'change_label_change_bookmark', name: d.changed.name };
	}
	if (before.name !== after.name) return { code: 'change_label_flow_name' };
	if (before.timeRules !== after.timeRules) return { code: 'change_label_time_rules' };
	if (before.markers !== after.markers) return { code: 'change_label_markers' };
	return { code: 'change_label_other' };
}

/**
 * 改了動作的哪幾欄、改成什麼（U38）：「把 技巧·Lib 的長度改成 4 拍」；有一欄寫不出值（顏色、備註、人、環節…）就只寫欄名
 * 「改動作 技巧·Lib 的備註」。只改了拍點：放一個寫是哪一個「在 技巧·Lib 放手位 low V 1-2・給上層」，清掉一個同樣寫出來。
 * 動作名字寫改之前的（教練認得的那個）。
 */
function actionChangeLabel(flow: Flow, was: Action, now: Action): Why {
	const action = actionWhy(was);
	const segment = flow.segments.find((s) => s.id === now.segmentId);
	const fields = actionFields(was, now, segment);
	if (fields.length) {
		const valued = fields.every((f) => f.value !== undefined);
		if (valued) {
			const changes = fields.map(({ field, value }): Why => ({ code: 'change_label_action_to', field: { code: field }, value: value! }));
			return { code: 'change_label_action_set', action, changes: joined('change_label_action_list', changes) };
		}
		const names = fields.map(({ field }): Why => ({ code: field }));
		return { code: 'change_label_action_fields', action, fields: joined('change_label_action_list', names) };
	}
	if (segment && !sameCues(was.cues, now.cues)) return cuesLabel(flow, segment, was, now) ?? fieldsOnly(action, 'action_field_cues');
	return { code: 'change_label_change_action', action };
}

const fieldsOnly = (action: WhyParam, field: WhyCode): Why => ({ code: 'change_label_action_fields', action, fields: { code: field } });

/**
 * 改了的欄（照表單由上到下）和新的值；寫不出短短的值的是 undefined。
 * 跟著別的欄連帶改到的不算一欄：拍點（交給 cuesLabel）、環節和組（例：拖過段尾裁短切到環節，還是寫新的開始和長度），
 * 只有它們自己改了（刪環節、分組）才寫。
 */
function actionFields(was: Action, now: Action, segment: Segment | undefined): { field: WhyCode; value?: WhyParam }[] {
	const fields: { field: WhyCode; value?: WhyParam }[] = [];
	const people = (a: Action, key: 'role' | 'squad') => JSON.stringify(a.members.map((m) => [m.memberId, m[key] ?? null]));
	if (was.segmentId !== now.segmentId) fields.push({ field: 'action_field_segment' });
	if (was.name !== now.name) fields.push({ field: 'action_field_name', value: actionNameWhy(now) });
	if (was.category !== now.category) fields.push({ field: 'action_field_category', value: categoryWhy(now.category) });
	if ((was.color ?? null) !== (now.color ?? null)) fields.push({ field: 'action_field_color' });
	if (was.start !== now.start) fields.push({ field: 'action_field_start', value: segment && atWhy(segment, now.start) });
	if (was.length !== now.length) fields.push({ field: 'action_field_length', value: segment && lengthWhy(segment, now.length) });
	const sameIds = was.members.map((m) => m.memberId).join() === now.members.map((m) => m.memberId).join();
	if (!sameIds) fields.push({ field: 'action_field_members' });
	else if (people(was, 'role') !== people(now, 'role')) fields.push({ field: 'action_field_roles' });
	if (was.note !== now.note) fields.push({ field: 'action_field_note' });
	if (fields.length) return fields;
	if (people(was, 'squad') !== people(now, 'squad')) fields.push({ field: 'action_field_squads' });
	if (JSON.stringify(was.successRate?.phases) !== JSON.stringify(now.successRate?.phases)) fields.push({ field: 'action_field_phases' });
	return fields;
}

const cueKey = (c: Cue) => JSON.stringify([c.kind, c.at, c.len, c.word, c.who]);
const sameCues = (a: Cue[] = [], b: Cue[] = []) => a.map(cueKey).join() === b.map(cueKey).join();

/**
 * 只改了拍點：放了一個（蓋到的舊拍點被切剩的那幾段不算）就寫它；放了好幾個寫幾個；
 * 沒有新的、整個拿掉一個（沒切剩）就寫拿掉的那個。其他（清掉一段切到好幾個）回 null，只寫「的拍點」。
 */
function cuesLabel(flow: Flow, segment: Segment, was: Action, now: Action): Why | null {
	const had = new Set((was.cues ?? []).map(cueKey));
	const has = new Set((now.cues ?? []).map(cueKey));
	const removed = (was.cues ?? []).filter((c) => !has.has(cueKey(c)));
	const added = (now.cues ?? []).filter((c) => !had.has(cueKey(c)));
	/** 被切剩的一段：跟拿掉的某一個同種、同字、給同一群人，落在它裡面。 */
	const same = (a: Cue, b: Cue) => cueKey({ ...a, at: 0, len: 0 }) === cueKey({ ...b, at: 0, len: 0 });
	const piece = (c: Cue) => removed.some((r) => same(r, c) && r.at <= c.at && c.at + c.len <= r.at + r.len);
	const placed = added.filter((c) => !piece(c));
	const action = actionWhy(was);
	const text = (c: Cue, a: Action) => cueWhy(c.kind, c.word, rangeWhy(segment, a, c.at, c.len), whoWhy(flow, c.who));
	if (placed.length === 1) return { code: 'change_label_place_cue', action, cue: text(placed[0], now) };
	if (placed.length > 1) return { code: 'change_label_place_cues', action, n: placed.length };
	if (!added.length && removed.length === 1) return { code: 'change_label_clear_cue', action, cue: text(removed[0], was) };
	return null;
}
