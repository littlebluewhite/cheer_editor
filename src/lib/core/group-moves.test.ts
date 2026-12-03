import { describe, expect, it } from 'vitest';
import { CELL_M } from './field';
import { alignColumn, alignRow, mirrorPositions, spreadEvenly } from './group-moves';

/** 位置差不到 1e-9 m 就算一樣（吸附點是算出來的，可能差最後一位）。 */
function expectNear(got: Record<string, number[]>, want: Record<string, number[]>) {
	expect(Object.keys(got)).toEqual(Object.keys(want));
	for (const [id, [x, y]] of Object.entries(want)) {
		expect(got[id][0]).toBeCloseTo(x, 9);
		expect(got[id][1]).toBe(y);
	}
}

const vertical9 = { strips: 9, layout: 'vertical' } as const;
const horizontal5 = { strips: 5, layout: 'horizontal' } as const;

describe('鏡像', () => {
	it('9 條直放：左右對調（左起第 2 條 1/4 → 右起第 2 條 1/4），前後不變', () => {
		const pos = { a: [-3.25 * CELL_M, -2 * CELL_M], b: [4.5 * CELL_M, 1.5 * CELL_M] } as const;
		expectNear(mirrorPositions(vertical9, { a: [...pos.a], b: [...pos.b] }, 1), {
			a: [3.25 * CELL_M, -2 * CELL_M],
			b: [-4.5 * CELL_M, 1.5 * CELL_M]
		});
	});

	it('5 條橫放：一樣以左右中線為軸，左右對調、前後不變', () => {
		expectNear(mirrorPositions(horizontal5, { a: [-3.25 * CELL_M, 2 * CELL_M] }, 1), {
			a: [3.25 * CELL_M, 2 * CELL_M]
		});
	});

	it('站在中線上的人不動（連不在格點上的前後也不動）', () => {
		expect(mirrorPositions(vertical9, { a: [0, 0.1234] }, 1)).toEqual({ a: [0, 0.1234] });
	});

	it('翻過去不在吸附點上：左右吸到最近的吸附點（放大時多八等分），前後照舊', () => {
		// 1.1 m（約 0.6 格）在中線右邊；翻過去最近的 1/4 格是中線左邊 0.5 格，放大 ×2 是 0.625 格。
		expectNear(mirrorPositions(vertical9, { a: [1.1, 0.3] }, 1), { a: [-0.5 * CELL_M, 0.3] });
		expectNear(mirrorPositions(vertical9, { a: [1.1, 0.3] }, 2), { a: [-0.625 * CELL_M, 0.3] });
	});
});

const C = CELL_M;
type Pos = Record<string, [number, number]>;

/** 所有的排列順序。 */
function permutations<T>(xs: T[]): T[][] {
	if (xs.length <= 1) return [xs];
	return xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((rest) => [x, ...rest]));
}

describe('對齊', () => {
	it('一橫排：前後位置取平均再吸附，左右不變', () => {
		// 前後 -2、1、0.5 格：平均 -1/6 格，吸到 -1/4 格
		const pos: Pos = { a: [-2 * C, -2 * C], b: [0, 1 * C], c: [1.5 * C, 0.5 * C] };
		const got = alignRow(vertical9, pos, 1);
		expect(Object.keys(got)).toEqual(['a', 'b', 'c']);
		for (const id of ['a', 'b', 'c']) {
			expect(got[id][0]).toBe(pos[id][0]);
			expect(got[id][1]).toBeCloseTo(-0.25 * C, 9);
		}
	});

	it('一直排：左右位置取平均再吸附，前後不變', () => {
		// 左右 -1、0.5、1.25 格：平均 0.25 格，正好在吸附點上
		const pos: Pos = { a: [-1 * C, -2 * C], b: [0.5 * C, 1 * C], c: [1.25 * C, 0.3] };
		const got = alignColumn(vertical9, pos, 1);
		for (const id of ['a', 'b', 'c']) {
			expect(got[id][0]).toBeCloseTo(0.25 * C, 9);
			expect(got[id][1]).toBe(pos[id][1]);
		}
	});

	it('放大 ×2 時平均吸到八等分的點', () => {
		// 左右 0 和 0.25 格：平均 1/8 格，放大 ×2 才有這個吸附點
		const pos: Pos = { a: [0, 0], b: [0.25 * C, C] };
		expect(alignColumn(vertical9, pos, 2).a[0]).toBeCloseTo(0.125 * C, 9);
	});

	/** 換成格子單位、四捨五入到 1/1000 格，好比對。 */
	const cells = (got: Record<string, number[]>) =>
		Object.fromEntries(Object.entries(got).map(([id, p]) => [id, p.map((v) => Math.round((v / C) * 1000) / 1000 + 0)]));

	it('本來同一橫排的 2 人排成一直排：不疊在同一點，沿著直排前後分開半格（U77）', () => {
		const pos: Pos = { a: [-1 * C, 0], b: [1 * C, 0] };
		expect(cells(alignColumn(vertical9, pos, 1))).toEqual({ a: [0, -0.25], b: [0, 0.25] });
	});

	it('兩橫排各 3 人排成一橫排：同一直線上的兩人分開，6 人沿著橫排每隔半格，照原本的左右順序（U77）', () => {
		const pos: Pos = {
			a: [-1 * C, -1 * C],
			b: [0, -1 * C],
			c: [1 * C, -1 * C],
			d: [-1 * C, 1 * C],
			e: [0, 1 * C],
			f: [1 * C, 1 * C]
		};
		expect(cells(alignRow(vertical9, pos, 1))).toEqual({
			a: [-1.25, 0],
			b: [-0.25, 0],
			c: [0.75, 0],
			d: [-0.75, 0],
			e: [0.25, 0],
			f: [1.25, 0]
		});
	});

	it('本來就疊在同一點的人（同一個技巧的上層和底層）排完還是在同一點，整組一起分開（U77）', () => {
		const pos: Pos = { a: [-1 * C, 0], b: [-1 * C, 0], c: [1 * C, 0], d: [1 * C, 0] };
		expect(cells(alignColumn(vertical9, pos, 1))).toEqual({ a: [0, -0.25], b: [0, -0.25], c: [0, 0.25], d: [0, 0.25] });
	});

	it('沒疊在同一點、但只隔 1/4 格（圓點疊到）也算疊在一起：拉直時分開成隔半格（U77）', () => {
		const pos: Pos = { a: [0, 0], b: [0.25 * C, 0.1], c: [0.5 * C, -0.1] };
		expect(cells(alignRow(vertical9, pos, 1))).toEqual({ a: [-0.25, 0], b: [0.25, 0], c: [0.75, 0] });
	});

	it('排完會疊在一起時，選的順序不影響結果（U77）', () => {
		const base: Pos = { a: [-1 * C, 0], b: [1 * C, 0], c: [0, 2 * C] };
		const want = cells(alignColumn(vertical9, base, 1));
		for (const order of permutations(Object.keys(base))) {
			const pos: Pos = Object.fromEntries(order.map((id) => [id, base[id]]));
			expect(cells(alignColumn(vertical9, pos, 1))).toEqual(want);
		}
	});

	it('分開時不出場地外 1 m：擠在最前面的人往後排（U77）', () => {
		// 9 條直放深 7 格：最前面能站的吸附點是正面墊子邊外 2/4 格（1 m 內），兩人左右排在那裡
		const front = 3.5 * C + 0.5 * C;
		const pos: Pos = { a: [-1 * C, front], b: [1 * C, front] };
		const got = alignColumn(vertical9, pos, 1);
		for (const p of Object.values(got)) expect(p[1]).toBeLessThanOrEqual(3.5 * C + 1 + 1e-9);
		expect(Math.abs(got.a[1] - got.b[1])).toBeCloseTo(0.5 * C, 9);
	});

	it('人多到隔半格排不下（9 條直放前後 7 格、18 人）：縮小間隔排進場地外 1 m 內，不整個擋下', () => {
		// 兩直排各 9 人，排成一直排：隔半格要 8.5 格，場地前後加外 1 m 只有約 8.1 格
		const pos: Pos = Object.fromEntries(
			Array.from({ length: 18 }, (_, i) => [`m${String(i).padStart(2, '0')}`, [i < 9 ? -C : C, ((i % 9) - 4) * 0.75 * C]])
		);
		const got = alignColumn(vertical9, pos, 2);
		const ys = Object.values(got)
			.map((p) => p[1])
			.sort((a, b) => a - b);
		for (const y of ys) expect(Math.abs(y)).toBeLessThanOrEqual(3.5 * C + 1 + 1e-9);
		for (let i = 1; i < ys.length; i++) expect(ys[i] - ys[i - 1]).toBeGreaterThan(0.1 * C);
	});

	it('人多到吸附點都不夠（一橫排 34 人排成一直排，前後只有 33 個吸附點）：平均分開排進去，不疊在同一點', () => {
		const pos: Pos = Object.fromEntries(Array.from({ length: 34 }, (_, i) => [`m${String(i).padStart(2, '0')}`, [(i - 16.5) * 0.25 * C, 0]]));
		const ys = Object.values(alignColumn(vertical9, pos, 1))
			.map((p) => p[1])
			.sort((a, b) => a - b);
		for (const y of ys) expect(Math.abs(y)).toBeLessThanOrEqual(3.5 * C + 1 + 1e-9);
		for (let i = 1; i < ys.length; i++) expect(ys[i] - ys[i - 1]).toBeGreaterThan(0.1);
	});
});

describe('平均分開', () => {
	it('兩端不動，中間的人照左右的順序排在兩端之間，間隔一樣（不照選的順序）', () => {
		// 左右攤得比前後開：照左右排
		const pos: Pos = {
			end2: [3 * C, 1 * C],
			mid2: [2.75 * C, -1 * C],
			end1: [-3 * C, -1 * C],
			mid1: [-2 * C, 0.25 * C]
		};
		const got = spreadEvenly(vertical9, pos, 1);
		expect(got.end1).toEqual(pos.end1);
		expect(got.end2).toEqual(pos.end2);
		// 兩端左右差 6 格、前後差 2 格，分三段：(-1, -1/3)、(1, 1/3) 格，再吸到 1/4 格
		expect(got.mid1[0]).toBeCloseTo(-1 * C, 9);
		expect(got.mid1[1]).toBeCloseTo(-0.25 * C, 9);
		expect(got.mid2[0]).toBeCloseTo(1 * C, 9);
		expect(got.mid2[1]).toBeCloseTo(0.25 * C, 9);
	});

	it('L 形（左右、前後攤得一樣開）：兩端是距離最遠的兩個人；輸入順序打亂、座標差 ±1e-9 結果都一樣（N44）', () => {
		// 轉角 a、往右 b、c，往後 d：最遠的是 c 和 d
		const base: Pos = { a: [0, 0], b: [1 * C, 0], c: [2 * C, 0], d: [0, 2 * C] };
		const want = spreadEvenly(vertical9, base, 1);
		expect(want.c).toEqual(base.c);
		expect(want.d).toEqual(base.d);
		const ids = Object.keys(base);
		const orders = permutations(ids);
		for (const [k, order] of orders.entries()) {
			const pos: Pos = Object.fromEntries(
				order.map((id, i) => [id, [base[id][0] + ((i + k) % 3 - 1) * 1e-9, base[id][1] + ((i * 2 + k) % 3 - 1) * 1e-9]])
			);
			const got = spreadEvenly(vertical9, pos, 1);
			for (const id of ids) {
				expect(got[id][0]).toBeCloseTo(want[id][0], 6);
				expect(got[id][1]).toBeCloseTo(want[id][1], 6);
			}
		}
	});

	it('前後攤得比左右開：照前後的順序排', () => {
		const pos: Pos = { a: [0, -3 * C], b: [1 * C, 3 * C], c: [-1 * C, 2.5 * C] };
		const got = spreadEvenly(vertical9, pos, 1);
		expect(got.a).toEqual(pos.a);
		expect(got.b).toEqual(pos.b);
		// 前後排起來 c 在中間：排到 a、b 正中間
		expect(got.c[0]).toBeCloseTo(0.5 * C, 9);
		expect(got.c[1]).toBeCloseTo(0, 9);
	});
});
