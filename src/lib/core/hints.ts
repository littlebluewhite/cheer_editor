// 提醒（只提醒，不擋）：看起來可能排錯的地方。畫面用黃字寫出來，教練自己決定要不要改。

import type { Action } from './action-types';
import type { Position } from './formation';
import type { Member } from './members';
import type { Segment } from './segment';
import type { Why } from './why';

/** 兩個人的位置差不到這麼多公尺，就當成疊在同一點（吸附最細是 1/8 格，約 0.23 公尺）。 */
const STACK_M = 0.05;

/**
 * 這一刻圓點疊在一起的人（tooClose，連著算：A 靠 B、B 靠 C 就是一組 A、B、C）：每一組照名單順序，至少 2 個人。
 * apart：只算有一對是新靠在一起的組（apart(p, q) 是那兩個人本來沒靠在一起）；沒給就每組都算。
 */
export function crowdedMembers(
	members: Member[],
	positions: Record<string, Position>,
	apart: (p: Member, q: Member) => boolean = () => true
): Member[][] {
	const here = members.filter((m) => positions[m.id]);
	const pairs = here.flatMap((p, i) =>
		here.slice(i + 1).flatMap((q) => (tooClose(positions[p.id], positions[q.id]) ? [[p, q] as const] : []))
	);
	const groups: Member[][] = [];
	for (const [p, q] of pairs) {
		const g = groups.find((x) => x.includes(p));
		const h = groups.find((x) => x.includes(q));
		if (!g && !h) groups.push([p, q]);
		else if (g && !h) g.push(q);
		else if (h && !g) h.push(p);
		else if (g !== h) {
			g!.push(...h!);
			groups.splice(groups.indexOf(h!), 1);
		}
	}
	return groups
		.filter((g) => pairs.some(([p, q]) => g.includes(p) && apart(p, q)))
		.map((g) => here.filter((m) => g.includes(m)));
}

/** 撐人的大類：有上層就要有底層。 */
const LIFTING = new Set(['stunt', 'pyramid', 'toss']);
const BASE_ROLES = new Set(['底層', '主底', '側底', '肩底']);

/** 名單裡重複的名字（去掉頭尾空白比），照第一次出現的順序。 */
export function duplicateNames(members: Member[]): string[] {
	const seen = new Set<string>();
	const dup = new Set<string>();
	for (const m of members) {
		const name = m.name.trim();
		if (seen.has(name)) dup.add(name);
		seen.add(name);
	}
	return [...dup];
}

/** 每個人跟名單上第幾位同名（1 起，不含自己；去掉頭尾空白比）：隊員 id → 號碼。沒人同名的不列（U66）。 */
export function sameNameAs(members: Member[]): Record<string, number[]> {
	const out: Record<string, number[]> = {};
	members.forEach((m, i) => {
		const others = members.flatMap((o, j) => (j !== i && o.name.trim() === m.name.trim() ? [j + 1] : []));
		if (others.length) out[m.id] = others;
	});
	return out;
}

/**
 * 兩個人的位置差不到這麼多公尺，場上的圓點就疊在一起、看不出誰是誰（圓點寬 0.6 公尺，Field 的 DOT_R 的兩倍）。
 * 比「疊在同一點」寬：差 1/4 格（約 0.46 公尺）也算。
 */
export const CLOSE_M = 0.6;

/** 兩個位置近到圓點疊在一起（差不到 CLOSE_M）。排成一排、調整場地用；同一點的提醒還是用 samePoint。 */
export function tooClose(p: Position, q: Position): boolean {
	return Math.hypot(p[0] - q[0], p[1] - q[1]) < CLOSE_M;
}

/** 兩個位置是不是疊在同一點（差不到 STACK_M）。場上「照層畫圓點」的虛線圈也用這個：只是站在隔壁的不算。 */
export function samePoint(p: Position, q: Position): boolean {
	return Math.hypot(p[0] - q[0], p[1] - q[1]) < STACK_M;
}

/** 這一刻疊在同一點的人：每一組照名單順序，至少 2 個人。 */
export function stackedMembers(members: Member[], positions: Record<string, Position>): Member[][] {
	const groups: Member[][] = [];
	for (const m of members) {
		const p = positions[m.id];
		if (!p) continue;
		const group = groups.find((g) => samePoint(p, positions[g[0].id]));
		if (group) group.push(m);
		else groups.push([m]);
	}
	return groups.filter((g) => g.length > 1);
}

/** 動作的人和任務角色看起來不對的地方（畫面照語言寫）：技巧、金字塔、拋投有上層卻沒有底層。 */
export function actionHints(action: Pick<Action, 'category' | 'members'>): Why[] {
	const roles = action.members.map((m) => m.role);
	if (LIFTING.has(action.category) && roles.includes('上層') && !roles.some((r) => r && BASE_ROLES.has(r))) {
		return [{ code: 'hints_top_no_base' }];
	}
	return [];
}

/** 音樂段比音樂檔長幾秒（從第一拍算段的長度），最多是整段的長度；沒有比較長是 0。 */
export function musicOverrunSec(segment: Segment, audioDurationSec: number): number {
	if (segment.kind !== 'music') return 0;
	const length = (segment.halfBeats * 30) / segment.bpm;
	const over = segment.firstBeatSec + length - audioDurationSec;
	return over > 0.05 ? Math.min(over, length) : 0;
}
