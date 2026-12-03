// 一組人一起移到新位置的算法（選人工具列用）：拿選到的人現在的位置，算出新位置。
// 只算位置；插站位、往後帶、復原交給 moveGroup（formation.ts），跟拖人同一條路。

import { CELL_M, POS_EPS, type FieldConfig } from './field';
import type { Position } from './formation';
import { CLOSE_M, samePoint } from './hints';
import { FINE_ZOOM, snapPosition } from './snap';

/** 小於這個（公尺）就算站在中線上。 */
const ON_LINE_M = 1e-6;

/**
 * 鏡像：以場地的左右中線（x = 0，直放、橫放都一樣）為軸，左右對調，前後不變，再把左右吸到吸附點
 * （吸附點左右對稱，本來在吸附點上的人翻過去還是在吸附點上）。站在中線上的人不動。
 */
export function mirrorPositions(
	field: FieldConfig,
	pos: Record<string, Position>,
	zoom: number
): Record<string, Position> {
	return Object.fromEntries(
		Object.entries(pos).map(([id, [x, y]]) => [
			id,
			Math.abs(x) < ON_LINE_M ? [x, y] : [snapPosition(field, [-x, y], zoom)[0], y]
		])
	);
}

/** 排成一排後會疊在一起的人，沿著那一排至少隔這麼多格（吸附點上圓點不疊的最小間隔）。 */
const APART_CELLS = 0.5;

/** 對齊成一橫排：前後位置都改成大家的平均（吸附），左右不變；會疊在一起就左右分開（見 apart）。 */
export function alignRow(field: FieldConfig, pos: Record<string, Position>, zoom: number): Record<string, Position> {
	return alignAxis(field, pos, zoom, 1);
}

/** 對齊成一直排：左右位置都改成大家的平均（吸附），前後不變；會疊在一起就前後分開（見 apart）。 */
export function alignColumn(field: FieldConfig, pos: Record<string, Position>, zoom: number): Record<string, Position> {
	return alignAxis(field, pos, zoom, 0);
}

function alignAxis(
	field: FieldConfig,
	pos: Record<string, Position>,
	zoom: number,
	axis: 0 | 1
): Record<string, Position> {
	const all = Object.values(pos);
	const mean = all.reduce((s, p) => s + p[axis], 0) / all.length;
	const v = snapPosition(field, [mean, mean], zoom)[axis];
	const along = apart(field, pos, zoom, axis === 0 ? 1 : 0);
	return Object.fromEntries(
		Object.entries(pos).map(([id, p]) => [id, (axis === 0 ? [v, along[id]] : [along[id], v]) as Position])
	);
}

/**
 * 排成一排後沿著排的方向（free 軸）的位置（U77）：沒有人會疊在一起（相鄰的差不到 CLOSE_M）就不變；
 * 會疊就照原本在這個方向的先後排（一樣時看另一個方向、再看 id，跟選的順序無關），相鄰的至少隔半格（人多到場地排不下就縮小間隔），
 * 大家移得越少越好（疊在一起的那幾個人以原本的中間為中心分開），再吸附；不超出場地外 1 m（擠在邊上就往裡排）。
 * 本來就疊在同一點的人（samePoint，例：同一個技巧的上層和底層）當成一個人，一起移、還是在同一點。
 */
function apart(field: FieldConfig, pos: Record<string, Position>, zoom: number, free: 0 | 1): Record<string, number> {
	const other = free === 0 ? 1 : 0;
	const by = (a: number, b: number) => (Math.abs(a - b) > POS_EPS ? a - b : 0);
	const people = Object.entries(pos).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
	const units: { ids: string[]; p: Position }[] = [];
	for (const [id, p] of people) {
		const unit = units.find((u) => samePoint(u.p, p));
		if (unit) unit.ids.push(id);
		else units.push({ ids: [id], p });
	}
	units.sort((u, w) => by(u.p[free], w.p[free]) || by(u.p[other], w.p[other]));
	const c = units.map((u) => u.p[free]);
	// 沒動到的人照原本的位置（同一點的幾個人可能差一點點）
	const out = (q: number[]) =>
		Object.fromEntries(units.flatMap((u, i) => u.ids.map((id) => [id, q[i] === c[i] ? pos[id][free] : q[i]])));
	if (!c.some((v, i) => i > 0 && v - c[i - 1] < CLOSE_M)) return out(c);
	const snap = (v: number) => snapPosition(field, [v, v], zoom)[free];
	const [lo, hi] = [snap(-Infinity), snap(Infinity)];
	// 人多到隔半格排不下（場地外 1 m 內）：縮成排得下的最大吸附間隔倍數；吸附點都不夠，就不吸附、平均排滿（不疊在同一點）
	const step = CELL_M / (zoom >= FINE_ZOOM ? 8 : 4);
	const fit = (hi - lo) / (c.length - 1);
	const snapped = Math.floor(fit / step + POS_EPS) * step;
	const gap = Math.min(APART_CELLS * CELL_M, snapped > 0 ? snapped : fit);
	// 相鄰至少隔 gap、移得最少：c[i] - i·gap 要不遞減，違反的相鄰幾個併成一組取平均（pool adjacent violators）
	const groups: { sum: number; n: number }[] = [];
	for (const [i, v] of c.entries()) {
		groups.push({ sum: v - i * gap, n: 1 });
		while (groups.length > 1 && groups.at(-2)!.sum / groups.at(-2)!.n >= groups.at(-1)!.sum / groups.at(-1)!.n) {
			const last = groups.pop()!;
			groups.at(-1)!.sum += last.sum;
			groups.at(-1)!.n += last.n;
		}
	}
	const q: number[] = [];
	for (const g of groups) {
		// 一組裡間隔都是 gap：吸附第一個，其他照 gap 排（gap 通常是吸附間隔的倍數，還在吸附點上）；沒動到的人不吸附
		const first = g.n === 1 ? c[q.length] : snap(g.sum / g.n + q.length * gap);
		for (let k = 0; k < g.n; k++) q.push(Math.max(first + k * gap, q.length ? q.at(-1)! + gap : -Infinity));
	}
	// 超出場地外 1 m：從最外面那個往回排
	for (let i = q.length - 1; i >= 0; i--) q[i] = Math.min(q[i], i === q.length - 1 ? hi : q[i + 1] - gap);
	for (let i = 0; i < q.length; i++) q[i] = Math.max(q[i], i === 0 ? lo : q[i - 1] + gap);
	return out(q);
}

/**
 * 平均分開：距離最遠的兩個人當兩端，不動；中間的人照在兩端連線上的先後排，間隔一樣，再吸附。
 * 比距離、比先後都有容差（POS_EPS），比不出來再看離連線的左右、再看 id：
 * 結果跟選的順序、浮點數誤差都無關（L 形時不會由誤差決定誰是兩端）。
 */
export function spreadEvenly(
	field: FieldConfig,
	pos: Record<string, Position>,
	zoom: number
): Record<string, Position> {
	const people = Object.entries(pos).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
	const dist = (p: Position, q: Position) => Math.hypot(p[0] - q[0], p[1] - q[1]);
	const pairs = people.flatMap(([, p], i) => people.slice(i + 1).map(([, q], k) => ({ i, j: i + 1 + k, d: dist(p, q) })));
	const far = Math.max(...pairs.map((pair) => pair.d));
	const ends = pairs.find((pair) => pair.d >= far - POS_EPS)!;
	const [first, last] = [people[ends.i][1], people[ends.j][1]];
	const u = [last[0] - first[0], last[1] - first[1]];
	// 沿著連線多遠、離連線多遠（都乘了 far，所以容差也乘 far）
	const along = (p: Position) => (p[0] - first[0]) * u[0] + (p[1] - first[1]) * u[1];
	const across = (p: Position) => (p[1] - first[1]) * u[0] - (p[0] - first[0]) * u[1];
	const tol = POS_EPS * far;
	const middle = people
		.filter((_, k) => k !== ends.i && k !== ends.j)
		.sort(([, p], [, q]) => {
			const a = along(p) - along(q);
			if (Math.abs(a) > tol) return a;
			const b = across(p) - across(q);
			return Math.abs(b) > tol ? b : 0; // 還是一樣：照 id（people 已經照 id 排好，sort 不換順序）
		});
	const n = middle.length + 1;
	return Object.fromEntries([
		people[ends.i],
		...middle.map(([id], k): [string, Position] => {
			const t = (k + 1) / n;
			return [id, snapPosition(field, [first[0] + u[0] * t, first[1] + u[1] * t], zoom)];
		}),
		people[ends.j]
	]);
}
