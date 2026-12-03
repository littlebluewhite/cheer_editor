// 站位：全隊在某一刻的位置。每張都包含全隊每一個人。
// 站位記「哪個段 ＋ 段內時間」（音樂段第幾個半拍、口號段第幾個 0.1 秒），flow.formations 照時間排。
// 開頭那張（formations[0]）一定在第一段的時間 0；還沒有段時 segmentId 是 null。

import { actionSeconds } from './action-types';
import { fieldGeometry, type FieldConfig } from './field';
import type { Flow } from './flow';
import { answered, blocked, needsConfirm, ok, type CommandResult, type ConfirmOption } from './result';
import type { Why, WhyParam } from './why';
import { newId } from './ids';
import { tooLong } from './text-length';
import type { Segment } from './segment';
import {
	EPS,
	HALF_BEATS_PER_EIGHT,
	lengthWhy,
	snapToBeat,
	timeWhy,
	toPosition,
	toSeconds,
	unitSec,
	units,
	type TimePosition
} from './time';

/** 公尺座標 [x, y]，方向見 docs/flow-file-format.md 的「位置座標」。存真正的值，不四捨五入。 */
export type Position = [number, number];

export interface Formation {
	id: string;
	/** 哪一段；只有開頭那張在還沒有段時是 null。 */
	segmentId: string | null;
	/** 段內時間：音樂段第幾個半拍，口號段第幾個 0.1 秒。 */
	at: number;
	/** 隊員 id → 位置。 */
	pos: Record<string, Position>;
	/** 站位名稱（可有可無），例：開場、金字塔。沒有就只叫「站位 3」。 */
	name?: string;
	/** 隊員 id → 從前一張走到這張的出發和到達。只有自己設過的人才有；開頭那張沒有。 */
	walks?: Record<string, Walk>;
}

/** 一個人兩張站位之間的走位：出發和到達，跟站位一樣記「哪個段 ＋ 段內時間」。 */
export interface Walk {
	depart: TimePosition;
	arrive: TimePosition;
}

/** moveMembers、moveGroup 多帶的結果，見 moveMembers。 */
export interface MoveResult {
	inserted: boolean;
	sec: number;
	carried: number;
}

export const OFF_FIELD: Why = { code: 'formation_off_field' };

/** 位置在場地外 1 m 以內（含邊上）。 */
export function onField(field: FieldConfig, [x, y]: Position): boolean {
	const { outer } = fieldGeometry(field);
	const eps = 1e-9;
	return x >= outer.x - eps && x <= outer.x + outer.width + eps && y >= outer.y - eps && y <= outer.y + outer.height + eps;
}

/** 改一張站位裡一個或多個隊員的位置。位置可以在場地外 1 m 以內。 */
export function setPositions(
	flow: Flow,
	formationId: string,
	moves: Record<string, Position>
): CommandResult {
	const formation = flow.formations.find((f) => f.id === formationId);
	if (!formation) return blocked({ code: 'formation_not_found' });
	for (const [id, p] of Object.entries(moves)) {
		if (!flow.members.some((m) => m.id === id)) return blocked({ code: 'formation_no_member' });
		if (!onField(flow.field, p)) return blocked(OFF_FIELD);
	}
	const updated = { ...formation, pos: { ...formation.pos, ...moves } };
	return ok({ ...flow, formations: flow.formations.map((f) => (f === formation ? updated : f)) });
}

/**
 * 在播放頭（全域秒數）拖人：改這一拍的站位；這一拍沒有站位就先插一張（位置帶入那一刻大家走到的地方）。
 * 改完往後帶（見 carryForward）。被擋就什麼都不改。
 * inserted = 有插新的站位；sec = 改到的那張站位的全域秒數（這一拍開始的時間）；carried = 往後帶到幾張站位。
 * carry = false：只改這張，不往後帶（按住 Alt 拖）。
 */
export function moveMembers(
	flow: Flow,
	sec: number,
	moves: Record<string, Position>,
	carry?: boolean | null
): CommandResult<MoveResult> {
	carry ??= true;
	return moveAt(flow, sec, () => moves, carry);
}

/**
 * 一組人移到新位置（選人工具列的鏡像、對齊、⌘V 貼上……都走這裡）：跟拖人同一條路，這一拍沒有站位就先插一張（自動帶入），
 * moves 是選到的人的新位置（畫面照 groupPositions 算好，參數要能轉成 JSON 送伺服器）；改完往後帶。回傳跟 moveMembers 一樣。
 * 沒選人、找不到隊員就擋下；位置都沒變、也不用插站位，就擋下（不記一步復原）。
 */
export function moveGroup(flow: Flow, sec: number, moves: Record<string, Position>): CommandResult<MoveResult> {
	const memberIds = Object.keys(moves);
	if (memberIds.length === 0) return blocked({ code: 'formation_no_selection' });
	if (memberIds.some((id) => !flow.members.some((m) => m.id === id))) return blocked({ code: 'formation_no_member' });
	const here = formationAt(flow, sec);
	if (here && Object.entries(moves).every(([id, p]) => samePos(here.pos[id], p))) return blocked({ code: 'formation_unchanged' });
	return moveAt(flow, sec, () => moves);
}

/**
 * 跟 moveGroup 一樣，但改完會有人走太快（原本不會）時先問（選人工具列的「跟第 N 張一樣」，U37）：
 * 這一拍離前一張或後一張站位太近，來不及走過去。看每一段走位（往後帶到的後面幾張也會變），
 * 列出位置有改的人裡誰、多快、至少要幾拍；確定（confirmed）才放。本來就走太快的那一段不算。
 */
export function placeGroup(
	flow: Flow,
	sec: number,
	moves: Record<string, Position>,
	o: ConfirmOption = {}
): CommandResult<MoveResult> {
	const r = moveGroup(flow, sec, moves);
	if (r.kind !== 'ok' || answered(o)) return r;
	// 只看位置真的有改的人：插站位會把別人本來就太快的那段切成兩段，他沒動不能怪他
	const before = groupPositions(flow, sec, Object.keys(moves));
	// 原本沒有位置（匯入的流程前面幾張可能沒寫這個人）算有改
	const moved = new Set(Object.keys(moves).filter((id) => !before[id] || !samePos(before[id], moves[id])));
	const was = new Set(fastWalks(flow).map(([f, w]) => `${f} ${w.memberId}`));
	const fast = fastWalks(r.flow)
		.filter(([f, w]) => moved.has(w.memberId) && !was.has(`${f} ${w.memberId}`))
		.map(([, w]) => w);
	if (!fast.length) return r;
	const items = r.flow.members.flatMap((m): Why[] => {
		const walk = fast.find((w) => w.memberId === m.id);
		return walk ? [{ code: 'formation_fast_item', name: m.name, speed: walkSpeedWhy(r.flow, walk) }] : [];
	});
	return needsConfirm({ code: 'formation_fast' }, items, { code: 'formation_fast_anyway' }) as CommandResult<MoveResult>;
}

/** 每一段走位裡走太快的，連同走到哪張站位（id）。 */
function fastWalks(flow: Flow): [string, FormationWalk][] {
	return flow.formations.flatMap((f) =>
		formationWalks(flow, f.id)
			.filter((w) => w.tooFast)
			.map((w): [string, FormationWalk] => [f.id, w])
	);
}

/**
 * 選到的人在播放頭（sec）這一拍的位置，給 moveGroup 算新位置用：這一拍有站位就是那張的，
 * 沒有就是插一張時會帶入的位置（那一刻大家走到的地方）；插不了（還沒有段）是空的。
 */
export function groupPositions(flow: Flow, sec: number, memberIds: string[]): Record<string, Position> {
	const here = formationAt(flow, sec);
	if (here) return pick(here.pos, memberIds);
	const r = insertFormation(flow, sec);
	return r.kind === 'ok' ? pick(formationAt(r.flow, sec)!.pos, memberIds) : {};
}

/** pos 裡這幾個人的位置。 */
function pick(pos: Record<string, Position>, ids: string[]): Record<string, Position> {
	return Object.fromEntries(ids.map((id) => [id, pos[id]]));
}

/**
 * moveMembers、moveGroup 共用：插站位（需要時）、改位置、往後帶（carry = false 就不帶）。
 * movesFor 拿到插好站位的流程和要改的那張。
 */
function moveAt(
	flow: Flow,
	sec: number,
	movesFor: (flow: Flow, target: Formation) => Record<string, Position>,
	carry = true
): CommandResult<MoveResult> {
	let f = flow;
	const inserted = !formationAt(f, sec);
	if (inserted) {
		const r = insertFormation(f, sec);
		if (r.kind !== 'ok') return r;
		f = r.flow;
	}
	const target = formationAt(f, sec)!;
	const moves = movesFor(f, target);
	const r = setPositions(f, target.id, moves);
	if (r.kind !== 'ok') return r;
	const { flow: carriedFlow, carried } = carry ? carryForward(r.flow, target, moves) : { flow: r.flow, carried: 0 };
	return ok(carriedFlow, { inserted, sec: formationSec(r.flow, target), carried });
}

/**
 * 往後帶：每個被改的人，記下他在 from 這張的舊位置 p；往後一張一張看，他在那張也在 p（見 samePos）
 * 就一起改成新位置，遇到第一張不在 p 的就停。flow 是已經改好 from 的流程；from 是改之前的那張。
 * carried = 被改到的站位張數（不含 from）。
 */
function carryForward(
	flow: Flow,
	from: Formation,
	moves: Record<string, Position>
): { flow: Flow; carried: number } {
	const start = flow.formations.findIndex((f) => f.id === from.id) + 1;
	const formations = [...flow.formations];
	const touched = new Set<number>();
	for (const [id, to] of Object.entries(moves)) {
		const old = from.pos[id];
		if (!old || samePos(old, to)) continue;
		const at = (i: number) => formations[i].pos[id];
		for (let i = start; i < formations.length && at(i) && samePos(at(i), old); i++) {
			formations[i] = { ...formations[i], pos: { ...formations[i].pos, [id]: to } };
			touched.add(i);
		}
	}
	return { flow: { ...flow, formations }, carried: touched.size };
}

/**
 * 場地旁邊那一行字，告訴教練在播放頭拖人會改哪一張站位，還是會插一張新的。
 * 站位編號照時間排，跟站位縮圖列一樣；拍子音樂段寫「3-5&」，口號段寫「12.3 秒」。
 */
export function moveTargetWhy(flow: Flow, sec: number): Why {
	const target = formationAt(flow, sec);
	if (target) {
		const index = flow.formations.indexOf(target);
		// 只有開頭那張的 segmentId 可能是 null。
		const t = target as TimePosition;
		if (index === 0) return { code: 'formation_move_target_first', n: index + 1 };
		return { code: 'formation_move_target', n: index + 1, at: timeWhy(flow, t.segmentId, t) };
	}
	// 不在站位上表示已經有段，toPosition 一定有值。
	const p = toPosition(flow, sec)!;
	return { code: 'formation_move_insert', at: timeWhy(flow, p.segmentId, p) };
}

/** 幫一張站位取名。清成空白就拿掉名字，只顯示號碼。 */
export function renameFormation(flow: Flow, formationId: string, name: string): CommandResult {
	const formation = flow.formations.find((f) => f.id === formationId);
	if (!formation) return blocked({ code: 'formation_not_found' });
	const { name: _, ...rest } = formation;
	const trimmed = name.trim();
	const problem = tooLong('formationName', trimmed, formation.name);
	if (problem) return blocked(problem);
	const updated: Formation = { ...rest, ...(trimmed ? { name: trimmed } : {}) };
	return ok({ ...flow, formations: flow.formations.map((f) => (f === formation ? updated : f)) });
}

/** 開頭那張（formations[0]）不能刪。 */
const deletable = (index: number) => index > 0;

/** 刪一張站位。開頭那張不能刪。 */
export function deleteFormation(flow: Flow, formationId: string): CommandResult {
	const index = flow.formations.findIndex((f) => f.id === formationId);
	if (index === -1) return blocked({ code: 'formation_not_found' });
	if (!deletable(index)) return blocked({ code: 'formation_first_undeletable' });
	return ok({ ...flow, formations: flow.formations.toSpliced(index, 1) });
}

/** 每張站位、它的全域秒數、能不能刪，照時間排。 */
export function formationTimes(
	flow: Flow
): { formation: Formation; sec: number; deletable: boolean }[] {
	return flow.formations.map((formation, i) => ({
		formation,
		sec: formationSec(flow, formation),
		deletable: deletable(i)
	}));
}

/**
 * 在八拍尺上點、拖播放頭：nearSec 秒以內有站位就停到最近的那張（停在站位上，拖人改的就是那張），
 * 沒有才吸到最近的整拍（half：半拍）。
 */
export function snapPlayhead(flow: Flow, sec: number, nearSec: number, half = false): number {
	let best: number | null = null;
	for (const { sec: t } of formationTimes(flow)) {
		if (Math.abs(t - sec) <= nearSec && (best === null || Math.abs(t - sec) < Math.abs(best - sec))) best = t;
	}
	return best ?? snapToBeat(flow, sec, half);
}

/** 站位的全域秒數。開頭那張還沒有段時是 0。 */
export function formationSec(flow: Flow, f: Formation): number {
	return f.segmentId === null ? 0 : toSeconds(flow, { segmentId: f.segmentId, at: f.at });
}

/**
 * 站位照時間排（ADR 0020）：清單的順序就是時間的順序。開頭那張不動，其他照時間排，同一拍的照原來的先後；
 * 只排順序，不刪、不搬任何一張。本來就排好的回原來的流程（同一個物件）。
 */
export function sortFormations(flow: Flow): Flow {
	const [first, ...rest] = flow.formations;
	const sorted = [first, ...rest.sort((a, b) => formationSec(flow, a) - formationSec(flow, b))];
	return sorted.every((f, i) => f === flow.formations[i]) ? flow : { ...flow, formations: sorted };
}

/**
 * 這一刻（全域秒數）每個人站在哪：兩張站位之間，每人照自己的走位時間走（見 walkTimes），
 * 出發前在前一張的位置，出發到到達之間直線等速（可以跨段），到達後在後一張的位置。
 * 最後一張之後站著不動。
 */
export function positionsAt(flow: Flow, sec: number): Record<string, Position> {
	const times = flow.formations.map((f) => formationSec(flow, f));
	const next = times.findIndex((t) => t > sec);
	if (next === -1) return flow.formations.at(-1)!.pos;
	if (next === 0) return flow.formations[0].pos;
	const a = flow.formations[next - 1];
	const b = flow.formations[next];
	const out: Record<string, Position> = {};
	for (const [id, from] of Object.entries(a.pos)) {
		const { depart, arrive } = walkTimes(flow, next, id);
		out[id] = walkPoint(from, b.pos[id] ?? from, depart, arrive, sec);
	}
	return out;
}

/** 從 from 走到 to（departSec 出發、arriveSec 到達，直線等速）的人，在 sec 這一刻站在哪：出發前在 from，到達後在 to。 */
export function walkPoint(from: Position, to: Position, departSec: number, arriveSec: number, sec: number): Position {
	const k = Math.min(Math.max((sec - departSec) / (arriveSec - departSec), 0), 1);
	return [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k];
}

/**
 * 設出發和到達：formationId 是 B（走到的那一張），walks 是隊員 id → 出發、到達，每個人可以不一樣。
 * 寫進去的就是自己設的，跟預設一樣也寫。擋下：開頭那張、出發不早於到達、時間不在 A 和 B 之間。
 */
export function setWalks(flow: Flow, formationId: string, walks: Record<string, Walk>): CommandResult {
	const index = walkFormationIndex(flow, formationId);
	if (typeof index !== 'number') return blocked(index);
	const aSec = formationSec(flow, flow.formations[index - 1]);
	const bSec = formationSec(flow, flow.formations[index]);
	for (const [id, { depart, arrive }] of Object.entries(walks)) {
		if (!flow.members.some((m) => m.id === id)) return blocked({ code: 'formation_no_member' });
		const d = toSeconds(flow, depart);
		const a = toSeconds(flow, arrive);
		if (!inGrid(flow, depart) || !inGrid(flow, arrive) || d < aSec - EPS || a > bSec + EPS) {
			return blocked({ code: 'formation_walk_outside' });
		}
		if (d >= a - EPS) return blocked({ code: 'formation_depart_after_arrive' });
	}
	const b = flow.formations[index];
	const updated = withWalks(b, { ...b.walks, ...walks });
	return ok({ ...flow, formations: flow.formations.with(index, updated) });
}

/**
 * 對全隊套用同一個出發和到達：只寫進走到 formationId（B）時位置有變的人（見 formationWalks），
 * 站著不動的人不寫。擋下的規則跟 setWalks 一樣。
 */
export function setTeamWalks(flow: Flow, formationId: string, walk: Walk): CommandResult {
	const movers = formationWalks(flow, formationId).map((w) => [w.memberId, walk]);
	return setWalks(flow, formationId, Object.fromEntries(movers));
}

/** 清掉 formationId（B）上這些人的出發和到達設定，回到預設。 */
export function clearWalks(flow: Flow, formationId: string, memberIds: string[]): CommandResult {
	const index = walkFormationIndex(flow, formationId);
	if (typeof index !== 'number') return blocked(index);
	const b = flow.formations[index];
	const walks = { ...b.walks };
	for (const id of memberIds) delete walks[id];
	return ok({ ...flow, formations: flow.formations.with(index, withWalks(b, walks)) });
}

/**
 * 一個人走到 formationId（B）這張的出發和到達（自己設的夾過、或預設），給表單顯示。
 * 開頭那張或找不到站位是 null。
 */
export function memberWalk(flow: Flow, formationId: string, memberId: string): Walk | null {
	const index = walkFormationIndex(flow, formationId);
	if (typeof index !== 'number') return null;
	const { depart, arrive } = walkTimes(flow, index, memberId);
	// A、B 和設定都在格子上，所以換回段內時間不會偏；剛好在交界時算後面那一段，秒數一樣。
	return { depart: toPosition(flow, depart)!, arrive: toPosition(flow, arrive)! };
}

/**
 * 改段（插一段、插入八拍）前後，走到同一張站位的走位時間變長、被壓短的人（名字，照名單順序，U50）。
 * 兩邊都有走位的人才比；站位整個往後延、走位一樣長的不算。
 */
export function walkChanges(before: Flow, after: Flow): { longer: string[]; shorter: string[] } {
	const longer = new Set<string>();
	const shorter = new Set<string>();
	const length = (w: FormationWalk) => w.arriveSec - w.departSec;
	for (const f of after.formations.slice(1)) {
		if (!before.formations.some((g) => g.id === f.id)) continue;
		const was = new Map(formationWalks(before, f.id).map((w) => [w.memberId, w]));
		for (const w of formationWalks(after, f.id)) {
			const old = was.get(w.memberId);
			if (!old) continue;
			const d = length(w) - length(old);
			if (d > EPS) longer.add(w.memberId);
			else if (d < -EPS) shorter.add(w.memberId);
		}
	}
	const names = (ids: Set<string>) => after.members.filter((m) => ids.has(m.id)).map((m) => m.name);
	return { longer: names(longer), shorter: names(shorter) };
}

/** 走太快：每秒超過這麼多公尺。這個數字是猜的，還沒跟教練確認過，之後可能要改。 */
export const TOO_FAST_MPS = 4;

/** 很喘：每秒超過這麼多公尺，跑得到但很累。也是猜的，還沒跟教練確認過。 */
export const TIRING_MPS = 2.5;

/** 一個人 A→B 的走位：起點、終點、出發和到達（全域秒數）、速度（公尺／秒）、是不是太快、是不是很喘。 */
export interface FormationWalk {
	memberId: string;
	from: Position;
	to: Position;
	departSec: number;
	arriveSec: number;
	speed: number;
	tooFast: boolean;
	/** 跑得到但很喘：速度超過 TIRING_MPS、沒超過 TOO_FAST_MPS。太快的人這裡是 false。 */
	tiring: boolean;
}

/**
 * 這段的走位：走到 formationId（B）這張時，位置有變的人，照名單順序。
 * 只看位置，不看 walks（位置一樣的人就算有設定也站著不動）。開頭那張或找不到站位是空的。
 * 太快：速度超過 TOO_FAST_MPS；很喘：超過 TIRING_MPS 但沒到太快。
 * 走位期間跟他自己參加的騰翻動作時間重疊，就兩個都不算。
 */
export function formationWalks(flow: Flow, formationId: string): FormationWalk[] {
	const index = walkFormationIndex(flow, formationId);
	if (typeof index !== 'number') return [];
	const a = flow.formations[index - 1];
	const b = flow.formations[index];
	const tumbling = flow.actions
		.filter((x) => x.category === 'tumbling')
		.map((x) => ({ ...actionSeconds(flow, x), ids: x.members.map((m) => m.memberId) }));
	const out: FormationWalk[] = [];
	for (const { id } of flow.members) {
		const from = a.pos[id];
		const to = b.pos[id];
		if (!from || !to || samePos(from, to)) continue;
		const { depart, arrive } = walkTimes(flow, index, id);
		const speed = Math.hypot(to[0] - from[0], to[1] - from[1]) / (arrive - depart);
		const tumbles = tumbling.some(
			(t) => t.ids.includes(id) && t.startSec < arrive - EPS && depart < t.endSec - EPS
		);
		const tooFast = speed > TOO_FAST_MPS + EPS && !tumbles;
		out.push({
			memberId: id,
			from,
			to,
			departSec: depart,
			arriveSec: arrive,
			speed,
			tooFast,
			tiring: speed > TIRING_MPS + EPS && !tumbles && !tooFast
		});
	}
	return out;
}

/**
 * 走位速度給教練看的說明：「每秒 1.3 公尺」；太快的加「至少要 N 拍」（照每秒 TOO_FAST_MPS 公尺算），
 * 很喘的加「不喘要 N 拍」（照每秒 TIRING_MPS 公尺算）。拍數照走位中間那一刻所在的段，進位到半拍；口號段寫秒數，進位到 0.1 秒。
 */
export function walkSpeedWhy(flow: Flow, walk: FormationWalk): Why {
	const speed: Why = { code: 'formation_speed', n: walk.speed.toFixed(1) };
	if (!walk.tooFast && !walk.tiring) return speed;
	const segment = flow.segments.find((s) => s.id === toPosition(flow, (walk.departSec + walk.arriveSec) / 2)?.segmentId);
	if (!segment) return speed;
	const distance = Math.hypot(walk.to[0] - walk.from[0], walk.to[1] - walk.from[1]);
	const need = (mps: number) => {
		const n = Math.ceil(distance / mps / unitSec(segment) - EPS);
		return lengthWhy(segment, n);
	};
	return walk.tooFast
		? { code: 'formation_too_fast', speed, need: need(TOO_FAST_MPS) }
		: { code: 'formation_tiring', speed, need: need(TIRING_MPS) };
}

/** 能設出發和到達的站位在 formations 裡的位置；不能設時回原因。 */
function walkFormationIndex(flow: Flow, formationId: string): number | Why {
	const index = flow.formations.findIndex((f) => f.id === formationId);
	if (index === -1) return { code: 'formation_not_found' };
	if (index === 0) return { code: 'formation_first_no_walk' };
	return index;
}

/**
 * 一個人在 formations[index - 1]（A）→ formations[index]（B）的出發和到達（全域秒數）。
 * 自己設的（B 的 walks）夾在 A、B 之間；夾完出發不早於到達就當沒設。
 * 預設：到達 = B；出發 = B 往前一個八拍（用 B 所在音樂段的 BPM），落進前一段時往前取到那一段的格子上。
 * B 在口號段開頭、前一段是音樂段：用前一段的 BPM 往前一個八拍。
 * B 在口號段其他地方，或 A、B 之間不到一個八拍：整段走（出發 = A）。
 */
function walkTimes(flow: Flow, index: number, memberId: string): { depart: number; arrive: number } {
	return customWalk(flow, index, memberId) ?? defaultWalk(flow, index);
}

/** 自己設的出發和到達（全域秒數），夾在 A、B 之間；沒設、或夾完出發不早於到達是 null（見 walkTimes）。 */
function customWalk(
	flow: Flow,
	index: number,
	memberId: string
): { depart: number; arrive: number } | null {
	const b = flow.formations[index];
	const custom = b.walks?.[memberId];
	if (!custom) return null;
	const aSec = formationSec(flow, flow.formations[index - 1]);
	const bSec = formationSec(flow, b);
	const clamp = (p: TimePosition) => Math.min(Math.max(toSeconds(flow, p), aSec), bSec);
	const depart = clamp(custom.depart);
	const arrive = clamp(custom.arrive);
	return depart < arrive - EPS ? { depart, arrive } : null;
}

/**
 * 預設出發用哪一段的拍子往前數：B 所在的段；B 在口號段開頭（時間 0）時是它前面那一段（走位都在那一段裡）。
 */
function beatSegment(flow: Flow, b: Formation): Segment | undefined {
	const i = flow.segments.findIndex((s) => s.id === b.segmentId);
	const segment = flow.segments[i];
	return segment?.kind === 'chant' && b.at === 0 && i > 0 ? flow.segments[i - 1] : segment;
}

/** 沒設的人在 formations[index - 1] → formations[index] 的出發和到達（見 walkTimes）。 */
function defaultWalk(flow: Flow, index: number): { depart: number; arrive: number } {
	const aSec = formationSec(flow, flow.formations[index - 1]);
	const b = flow.formations[index];
	const arrive = formationSec(flow, b);
	const segment = beatSegment(flow, b);
	if (segment?.kind !== 'music') return { depart: aSec, arrive };
	const depart = arrive - HALF_BEATS_PER_EIGHT * unitSec(segment);
	if (depart <= aSec + EPS) return { depart: aSec, arrive };
	return { depart: toSeconds(flow, toPosition(flow, depart)!), arrive };
}

/** 播放頭這一刻用的站位：站位時間不晚於播放頭的最後一張。number 照時間排，跟站位縮圖列一樣。 */
export function currentFormation(flow: Flow, sec: number): { formation: Formation; number: number } {
	const next = flow.formations.findIndex((f) => formationSec(flow, f) > sec + EPS);
	const index = next === -1 ? flow.formations.length - 1 : Math.max(next - 1, 0);
	return { formation: flow.formations[index], number: index + 1 };
}

/**
 * 播放頭這一刻所在的那一拍（音樂段的半拍、口號段的 0.1 秒）上的站位；不在站位上是 undefined。
 * 還沒有段時，播放頭一定在開頭那張上。
 */
export function formationAt(flow: Flow, sec: number): Formation | undefined {
	const p = toPosition(flow, sec);
	if (!p) return flow.formations[0];
	return flow.formations.find((f) => f.segmentId === p.segmentId && f.at === p.at);
}

/** 兩張站位之間的走位：從 from（A）走到 to（B）。on：播放頭停在 B 那一拍上（formationAt）。 */
export interface WalkSpan {
	from: Formation;
	to: Formation;
	on: boolean;
}

/**
 * 播放頭這一刻（全域秒數）是哪兩張站位之間的走位：停在一張站位上是前一張走到這一張，
 * 在兩張中間是前後這兩張。停在開頭那張上、最後一張之後、還沒有段時沒有（null）。
 * 場上的影子、走位線、撞位和出發和到達的表單都照這個畫。
 */
export function walkSpanAt(flow: Flow, sec: number): WalkSpan | null {
	const on = formationAt(flow, sec);
	const i = on ? flow.formations.indexOf(on) : flow.formations.findIndex((f) => formationSec(flow, f) > sec);
	return i > 0 ? { from: flow.formations[i - 1], to: flow.formations[i], on: !!on } : null;
}

/**
 * 在播放頭所在的那一拍插一張站位，位置帶入那一刻大家走到的地方。
 * 插之前和插之後，每個人每一刻的位置都一樣：插在 t，對原本 A→B 有走位（出發 s、到達 e）的人，
 * 還沒出發（t ≤ s）的人 B 記 [s, e]；正在走的人新站位記 [s, t]、B 記 [t, e]；已經到的人新站位記 [s, e]。
 * 只在預設會算出不一樣時才寫。
 */
export function insertFormation(flow: Flow, sec: number): CommandResult {
	const p = toPosition(flow, sec);
	if (!p) return blocked({ code: 'formation_no_segments' });
	if (formationAt(flow, sec)) return blocked({ code: 'formation_taken' });
	const t = toSeconds(flow, p);
	const formation: Formation = {
		id: newId('f', flow.formations.map((f) => f.id)),
		...p,
		pos: { ...positionsAt(flow, t) }
	};
	const bIndex = flow.formations.findIndex((f) => formationSec(flow, f) > t);
	if (bIndex === -1) return ok({ ...flow, formations: [...flow.formations, formation] });
	const a = flow.formations[bIndex - 1];
	const b = flow.formations[bIndex];
	const before = Object.fromEntries(
		Object.keys(a.pos).map((id) => [id, walkTimes(flow, bIndex, id)] as const)
	);
	let after: Flow = { ...flow, formations: flow.formations.toSpliced(bIndex, 0, formation) };
	const walks: Record<'inserted' | 'b', Record<string, Walk>> = { inserted: {}, b: { ...b.walks } };
	for (const [id, { depart: s, arrive: e }] of Object.entries(before)) {
		if (samePos(a.pos[id], b.pos[id] ?? a.pos[id])) continue;
		const mine = t <= s ? null : t < e ? [s, t] : [s, e];
		const next = t <= s ? [s, e] : t < e ? [t, e] : null;
		// 段改短後，自己設的出發／到達可能不在格子上：時間沒變就照原本記的寫回去，不吸到格子
		const custom = b.walks?.[id];
		const at = (sec: number) =>
			[custom?.depart, custom?.arrive].find((q) => q && Math.abs(toSeconds(flow, q) - sec) < EPS) ??
			toPosition(after, sec)!;
		const set = (into: Record<string, Walk>, index: number, w: number[] | null) => {
			const d = defaultWalk(after, index);
			if (!w || (Math.abs(d.depart - w[0]) < EPS && Math.abs(d.arrive - w[1]) < EPS)) delete into[id];
			else into[id] = { depart: at(w[0]), arrive: at(w[1]) };
		};
		set(walks.inserted, bIndex, mine);
		set(walks.b, bIndex + 1, next);
	}
	after = {
		...after,
		formations: after.formations.with(bIndex, withWalks(formation, walks.inserted)).with(
			bIndex + 1,
			withWalks(b, walks.b)
		)
	};
	return ok(after);
}

/**
 * 挪站位：把站位時間改到 to，隊員的位置不變。sec = 新的站位時間（全域秒數）；
 * squeezed = 走位因此變短的人（走到這張和下一張都算），照名單順序，給畫面提示。
 * 擋下：開頭那張、to 不在段的格子上、不在前一張之後和後一張（最後一張是流程結尾）之前。
 */
export function moveFormation(
	flow: Flow,
	formationId: string,
	to: TimePosition
): CommandResult<{ sec: number; squeezed: string[] }> {
	const index = flow.formations.findIndex((f) => f.id === formationId);
	if (index === -1) return blocked({ code: 'formation_not_found' });
	if (index === 0) return blocked({ code: 'formation_first_fixed' });
	const sec = toSeconds(flow, to);
	const [a, b, c] = [-1, 0, 1].map((i) => flow.formations[index + i]);
	const aSec = formationSec(flow, a);
	const inside =
		inGrid(flow, to) && sec > aSec + EPS && (!c || sec < formationSec(flow, c) - EPS);
	if (!inside) {
		// 一律帶段名（見 neighbourTimes）：home 給空字串
		const time = (f: Formation) => timeWhy(flow, '', f as TimePosition);
		const range = { n: index + 1, prev: index, before: time(a) };
		return blocked(
			c
				? { code: 'formation_move_between', ...range, next: index + 2, after: time(c) }
				: { code: 'formation_move_last', ...range }
		);
	}
	const shift = sec - formationSec(flow, b);
	if (Math.abs(shift) < EPS) return ok(flow, { sec, squeezed: [] });
	// 這張上自己設的走位跟著挪一樣多秒、長度不變；出發碰到前一張就夾在前一張，
	// 到達最晚是新的站位時間（放不下就整段走）。不在格子上就往前取（跟插站位一樣）；
	// 取完出發不早於到達就當沒設。
	const grid = (t: number) => toPosition(flow, t)!;
	const walks: Record<string, Walk> = {};
	for (const id of Object.keys(b.walks ?? {})) {
		const w = customWalk(flow, index, id);
		if (!w) continue;
		const departSec = Math.max(w.depart + shift, aSec);
		const depart = grid(departSec);
		const arrive = grid(Math.min(departSec + w.arrive - w.depart, sec));
		if (toSeconds(flow, depart) < toSeconds(flow, arrive) - EPS) walks[id] = { depart, arrive };
	}
	const formation = withWalks({ ...b, ...to }, walks);
	const after = { ...flow, formations: flow.formations.with(index, formation) };
	return ok(after, { sec, squeezed: shortened(flow, after, c ? [b.id, c.id] : [b.id]) });
}

/** 左邊欄「站位時間」框下面那一行：能挪到哪。開頭那張不能挪；找不到站位是空字串。 */
export function moveFormationHint(flow: Flow, formationId: string): WhyParam {
	const index = flow.formations.findIndex((f) => f.id === formationId);
	if (index === -1) return '';
	if (index === 0) return { code: 'formation_first_fixed' };
	const { before, after } = neighbourTimes(flow, index);
	return after ? { code: 'formation_can_move_between', before, after } : { code: 'formation_can_move_after', before };
}

/**
 * 挪 formations[index]（不是開頭那張）時，前一張和後一張的站位時間給教練看：
 * 一律前面加段名（同一段也加），教練才知道是哪一段的時間。沒有後一張是 null。
 */
function neighbourTimes(flow: Flow, index: number): { before: WhyParam; after: WhyParam | null } {
	// home 給空字串：沒有一段的 id 是空的，所以每個時間都帶段名。
	const text = (f: Formation) => timeWhy(flow, '', f as TimePosition);
	const c = flow.formations[index + 1];
	return { before: text(flow.formations[index - 1]), after: c ? text(c) : null };
}

/** 走到 formationIds 這幾張的走位，after 比 before 短的人（一人只算一次，照名單順序）。 */
function shortened(before: Flow, after: Flow, formationIds: string[]): string[] {
	const lengths = (flow: Flow, id: string) =>
		new Map(formationWalks(flow, id).map((w) => [w.memberId, w.arriveSec - w.departSec]));
	const out = new Set<string>();
	for (const id of formationIds) {
		const was = lengths(before, id);
		for (const [memberId, now] of lengths(after, id)) {
			if (now < was.get(memberId)! - EPS) out.add(memberId);
		}
	}
	return after.members.map((m) => m.id).filter((id) => out.has(id));
}

/** 段內時間在不在那一段的格子上（音樂段半拍、口號段 0.1 秒，不超出段）。 */
export function inGrid(flow: Flow, { segmentId, at }: TimePosition): boolean {
	const segment = flow.segments.find((s) => s.id === segmentId);
	return !!segment && Number.isInteger(at) && at >= 0 && at < units(segment);
}

/** 換掉站位的 walks；沒有人就拿掉這個欄位。 */
export function withWalks(f: Formation, walks: Record<string, Walk>): Formation {
	const { walks: _, ...rest } = f;
	return Object.keys(walks).length ? { ...rest, walks } : rest;
}

/** 兩個位置是不是同一個點：x、y 都差不到 1e-9 公尺（浮點數誤差）。 */
export function samePos(a: Position, b: Position): boolean {
	return Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
}
