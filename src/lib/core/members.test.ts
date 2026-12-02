import { describe, expect, it } from 'vitest';
import {
	addMemberLines,
	addMembers,
	createFlow,
	fieldGeometry,
	memberMarkers,
	moveMember,
	setMarkers,
	setPositions,
	updateMember,
	type CommandResult,
	type Flow,
	type NewMemberInput
} from './index';

function newFlow(): Flow {
	const r = createFlow({ name: '測試', field: { strips: 9, layout: 'vertical' } });
	if (r.kind !== 'ok') throw new Error(r.message);
	return r.flow;
}

function okFlow(r: CommandResult): Flow {
	if (r.kind !== 'ok') throw new Error(r.message);
	return r.flow;
}

const xiaoA: NewMemberInput = { name: '小A', gender: 'F', globalRole: 'top' };

describe('加隊員', () => {
	it('新建的流程沒有隊員，開頭有一張站位', () => {
		const flow = newFlow();
		expect(flow.members).toEqual([]);
		expect(flow.formations).toHaveLength(1);
	});

	it('加一個隊員：名字、性別、全局角色照教練填的', () => {
		const flow = okFlow(addMembers(newFlow(), [{ name: ' 小A ', gender: 'F', globalRole: 'base' }]));
		expect(flow.members).toHaveLength(1);
		expect(flow.members[0]).toMatchObject({ name: '小A', gender: 'F', globalRole: 'base' });
	});

	it('沒填名字、沒選性別或全局角色就擋下', () => {
		const flow = newFlow();
		expect(addMembers(flow, [{ ...xiaoA, name: ' ' }])).toEqual({
			kind: 'blocked',
			message: '請填隊員名字',
			why: { code: 'members_no_name' }
		});
		expect(addMembers(flow, [{ ...xiaoA, gender: null }])).toEqual({
			kind: 'blocked',
			message: '請選性別',
			why: { code: 'members_pick_gender' }
		});
		expect(addMembers(flow, [{ ...xiaoA, globalRole: null }])).toEqual({
			kind: 'blocked',
			message: '請選全局角色',
			why: { code: 'members_pick_global_role' }
		});
	});

	it('新人排在名單最後，每人有不同的 id', () => {
		let flow = okFlow(addMembers(newFlow(), [xiaoA, { ...xiaoA, name: '小B' }]));
		flow = okFlow(addMembers(flow, [{ ...xiaoA, name: '小C' }]));
		expect(flow.members.map((m) => m.name)).toEqual(['小A', '小B', '小C']);
		expect(new Set(flow.members.map((m) => m.id)).size).toBe(3);
	});

	const C = 6 * 0.3048;

	it('新人排進開頭那張站位最靠近場地中間的格點（格子正中間）：9 條直放第一個人站在正中心', () => {
		const flow = okFlow(addMembers(newFlow(), [xiaoA]));
		const [x, y] = flow.formations[0].pos[flow.members[0].id];
		expect(x).toBeCloseTo(0, 6);
		expect(y).toBeCloseTo(0, 6);
	});

	it('一次加多人：一個一個排進下一個最近的空格點，一樣近時先正面、再左邊', () => {
		const flow = okFlow(addMembers(newFlow(), [xiaoA, xiaoA, xiaoA, xiaoA, xiaoA]));
		const ps = flow.members.map((m) => flow.formations[0].pos[m.id]);
		expect(ps.map(([x, y]) => [x / C, y / C].map((v) => Math.round(v * 2) / 2 + 0))).toEqual([
			[0, 0],
			[0, 1],
			[-1, 0],
			[1, 0],
			[0, -1]
		]);
	});

	it('格點附近（不到半格）已經有人：跳過那個格點', () => {
		let flow = okFlow(addMembers(newFlow(), [xiaoA]));
		// 把第一個人挪到正中心旁邊 1/4 格
		flow = okFlow(setPositions(flow, 'f1', { [flow.members[0].id]: [C / 4, 0] }));
		flow = okFlow(addMembers(flow, [xiaoA, xiaoA]));
		const pos = flow.formations[0].pos;
		expect(pos[flow.members[1].id]).toEqual([expect.closeTo(0, 6), expect.closeTo(C, 6)]);
		expect(pos[flow.members[2].id]).toEqual([expect.closeTo(-C, 6), expect.closeTo(0, 6)]);
	});

	it('9 條直放加 20 人：全部在墊子上某一格的正中間，不在格線、接縫或墊子邊上', () => {
		const flow = okFlow(addMembers(newFlow(), Array(20).fill(xiaoA)));
		const { mat } = fieldGeometry(flow.field);
		const ps = Object.values(flow.formations[0].pos);
		expect(ps).toHaveLength(20);
		for (const [x, y] of ps) {
			const cx = (x - mat.x) / C;
			const cy = (y - mat.y) / C;
			expect(cx - Math.floor(cx)).toBeCloseTo(0.5, 6);
			expect(cy - Math.floor(cy)).toBeCloseTo(0.5, 6);
			expect(cx).toBeGreaterThan(0);
			expect(cx).toBeLessThan(9);
			expect(cy).toBeGreaterThan(0);
			expect(cy).toBeLessThan(7);
		}
	});

	/** 這張站位裡有沒有兩個人疊到（中心距離不到半格）。 */
	function piledUp(pos: Record<string, [number, number]>): boolean {
		const ps = Object.values(pos);
		return ps.some((a, i) => ps.slice(i + 1).some((b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < C / 2 - 1e-6));
	}

	/** 開頭那張和第二張站位的人站在不同地方：第二張的人剛好站在開頭那張的空格點上。 */
	function twoFormations(count: number): Flow {
		const before = okFlow(addMembers(newFlow(), Array(count).fill(xiaoA)));
		const f1 = before.formations[0];
		const pos: Record<string, [number, number]> = {};
		before.members.forEach((m, i) => (pos[m.id] = [-f1.pos[m.id][0], -f1.pos[m.id][1] + (i === 0 ? C : 0)]));
		return { ...before, formations: [f1, { ...f1, id: 'f2', at: 8, pos }] };
	}

	it('有好幾張站位時加 8 人：每一張站位都沒有兩人站同一點', () => {
		const start = twoFormations(1);
		expect(start.formations[1].pos.m1).toEqual([expect.closeTo(0, 6), expect.closeTo(C, 6)]);
		const flow = okFlow(addMembers(start, Array(8).fill(xiaoA)));
		for (const f of flow.formations) {
			expect(Object.keys(f.pos)).toHaveLength(9);
			expect(piledUp(f.pos)).toBe(false);
		}
		expect(flow.formations[1].pos.m1).toEqual(start.formations[1].pos.m1);
	});

	it('有好幾張站位時加人：先找每張站位都空著的格點，新人每張站同一點，不會冒出走太快、很喘（N10）', () => {
		const start = twoFormations(3);
		const flow = okFlow(addMembers(start, Array(5).fill(xiaoA)));
		const [f1, f2] = flow.formations;
		for (const m of flow.members.slice(3)) expect(f2.pos[m.id]).toEqual(f1.pos[m.id]);
		for (const f of flow.formations) expect(piledUp(f.pos)).toBe(false);
	});

	it('一次加 37 人：原本 3 人在每一張站位都沒被蓋住', () => {
		const start = twoFormations(3);
		const flow = okFlow(addMembers(start, Array(37).fill(xiaoA)));
		for (const [i, f] of flow.formations.entries()) {
			expect(Object.keys(f.pos)).toHaveLength(40);
			expect(piledUp(f.pos)).toBe(false);
			for (const id of ['m1', 'm2', 'm3']) expect(f.pos[id]).toEqual(start.formations[i].pos[id]);
		}
	});

	it('格點都有人了才排場外：1 條直放只有 7 格，第 8 個人起在正面外從左到右排成一列', () => {
		const field = { strips: 1, layout: 'vertical' } as const;
		const flow = okFlow(addMembers(okFlow(createFlow({ name: '小場地', field })), Array(11).fill(xiaoA)));
		const { mat } = fieldGeometry(field);
		const ps = flow.members.map((m) => flow.formations[0].pos[m.id]);
		const onMat = ([x, y]: number[]) => x > mat.x && x < mat.x + mat.width && y > mat.y && y < mat.y + mat.height;
		expect(ps.slice(0, 7).every(onMat)).toBe(true);
		const outside = ps.slice(7);
		expect(outside[0][0]).toBeLessThan(mat.x);
		for (const [, y] of outside) expect(y).toBeCloseTo(outside[0][1], 6);
		expect(outside[0][1]).toBeGreaterThan(mat.y + mat.height);
		for (let i = 1; i < outside.length; i++) expect(outside[i][0] - outside[i - 1][0]).toBeCloseTo(C / 2, 6);
	});

	const fields = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].flatMap((strips) =>
		(['vertical', 'horizontal'] as const).map((layout) => ({ strips, layout }))
	);
	const forty = Array.from({ length: 40 }, (_, i) => ({ ...xiaoA, name: `隊員${i + 1}` }));

	it.each(fields)('$strips 條 $layout：40 人一次加或一個一個加，整個圓點都在外圍框裡、場外的人不壓到墊子邊、圓點不疊在一起', (field) => {
		const empty = okFlow(createFlow({ name: '測試', field }));
		const atOnce = okFlow(addMembers(empty, forty));
		const oneByOne = forty.reduce((f, m) => okFlow(addMembers(f, [m])), empty);
		const { outer, mat } = fieldGeometry(field);
		expect(oneByOne.formations[0].pos).toEqual(atOnce.formations[0].pos);
		const ps = Object.values(atOnce.formations[0].pos);
		expect(ps).toHaveLength(40);
		// 圓點半徑 0.3 m：兩人中心至少差 0.6 m 才不會疊到。
		for (const [i, [x1, y1]] of ps.entries())
			for (const [x2, y2] of ps.slice(i + 1)) expect(Math.hypot(x1 - x2, y1 - y2)).toBeGreaterThanOrEqual(0.6);
		const R = 0.3;
		for (const [x, y] of ps) {
			expect(x - R).toBeGreaterThanOrEqual(outer.x - 1e-9);
			expect(x + R).toBeLessThanOrEqual(outer.x + outer.width + 1e-9);
			expect(y - R).toBeGreaterThanOrEqual(outer.y - 1e-9);
			expect(y + R).toBeLessThanOrEqual(outer.y + outer.height + 1e-9);
			// 墊子外的人：圓點整個在墊子外，不壓到墊子的邊
			const dx = Math.max(mat.x - x, 0, x - mat.x - mat.width);
			const dy = Math.max(mat.y - y, 0, y - mat.y - mat.height);
			if (dx || dy) expect(Math.hypot(dx, dy)).toBeGreaterThanOrEqual(R);
		}
	});

	it('改名字（候補上場）：同一個人、位置不變、名單順序不變', () => {
		const before = okFlow(addMembers(newFlow(), [xiaoA, { ...xiaoA, name: '小B' }]));
		const id = before.members[0].id;
		const after = okFlow(updateMember(before, id, { name: ' 候補小C ' }));
		expect(after.members.map((m) => m.name)).toEqual(['候補小C', '小B']);
		expect(after.members[0]).toMatchObject({ id, gender: 'F', globalRole: 'top' });
		expect(after.formations[0].pos[id]).toEqual(before.formations[0].pos[id]);
	});

	it('可以改性別和全局角色，互不帶入', () => {
		const before = okFlow(addMembers(newFlow(), [xiaoA]));
		const id = before.members[0].id;
		const after = okFlow(updateMember(before, id, { gender: 'M' }));
		expect(after.members[0]).toMatchObject({ gender: 'M', globalRole: 'top' });
		expect(okFlow(updateMember(after, id, { globalRole: 'base' })).members[0]).toMatchObject({
			gender: 'M',
			globalRole: 'base'
		});
	});

	it('名字改成空白就擋下', () => {
		const flow = okFlow(addMembers(newFlow(), [xiaoA]));
		expect(updateMember(flow, flow.members[0].id, { name: '  ' })).toEqual({
			kind: 'blocked',
			message: '請填隊員名字',
			why: { code: 'members_no_name' }
		});
	});

	it('滿 40 人就不能再加；超過時寫還能加幾人', () => {
		const forty = Array.from({ length: 40 }, (_, i) => ({ ...xiaoA, name: `隊員${i + 1}` }));
		const full = okFlow(addMembers(newFlow(), forty));
		expect(full.members).toHaveLength(40);
		expect(addMembers(full, [xiaoA])).toEqual({
			kind: 'blocked',
			message: '一支流程最多 40 人，已經滿了',
			why: { code: 'members_full', max: 40 }
		});

		const thirtyEight = okFlow(addMembers(newFlow(), forty.slice(2)));
		expect(addMembers(thirtyEight, [xiaoA, xiaoA, xiaoA])).toEqual({
			kind: 'blocked',
			message: '一支流程最多 40 人，這次加 3 人，只能再加 2 人',
			why: { code: 'members_too_many', max: 40, count: 3, left: 2 }
		});
	});

	it('隊員名字最多 20 個字：加的時候和改的時候都擋', () => {
		const twenty = '一二三四五六七八九十一二三四五六七八九十';
		expect(addMembers(newFlow(), [{ ...xiaoA, name: twenty }]).kind).toBe('ok');
		expect(addMembers(newFlow(), [{ ...xiaoA, name: twenty + '一' }])).toEqual({
			kind: 'blocked',
			message: '隊員名字最多 20 個字',
			why: { code: 'text_length_too_long', field: { code: 'text_length_member_name' }, max: 20 }
		});
		const flow = okFlow(addMembers(newFlow(), [xiaoA]));
		expect(updateMember(flow, flow.members[0].id, { name: twenty + '一' })).toEqual({
			kind: 'blocked',
			message: '隊員名字最多 20 個字',
			why: { code: 'text_length_too_long', field: { code: 'text_length_member_name' }, max: 20 }
		});
	});
	it('開檔進來名字超過 20 個字的人：名字沒改，還是可以改性別和全局角色', () => {
		const long = '一二三四五六七八九十一二三四五六七八九十一';
		const added = okFlow(addMembers(newFlow(), [xiaoA]));
		const flow = { ...added, members: added.members.map((m) => ({ ...m, name: long })) };
		const id = flow.members[0].id;
		expect(okFlow(updateMember(flow, id, { gender: 'M' })).members[0]).toMatchObject({ name: long, gender: 'M' });
		expect(okFlow(updateMember(flow, id, { name: long, globalRole: 'base' })).members[0]).toMatchObject({
			globalRole: 'base'
		});
	});
});

describe('貼上名單加隊員', () => {
	const picked = { gender: 'F', globalRole: 'top' } as const;
	const none = { gender: null, globalRole: null };

	it('一行一個名字：用表單選的性別和全局角色；空行跳過', () => {
		const r = addMemberLines(newFlow(), '小A\n\n 小B \n', picked);
		expect(r).toMatchObject({ kind: 'ok', errors: [], rejected: [] });
		const flow = okFlow(r);
		expect(flow.members).toMatchObject([
			{ name: '小A', gender: 'F', globalRole: 'top' },
			{ name: '小B', gender: 'F', globalRole: 'top' }
		]);
	});

	it('從試算表貼「名字<Tab>性別<Tab>全局角色」：每一行用自己的性別和全局角色', () => {
		const flow = okFlow(addMemberLines(newFlow(), '王小明\t男\t底層\n李美\t女\t上層', none));
		expect(flow.members).toMatchObject([
			{ name: '王小明', gender: 'M', globalRole: 'base' },
			{ name: '李美', gender: 'F', globalRole: 'top' }
		]);
	});

	it('認不得的行列進錯誤（寫名字，不寫第幾行），其他行照加；所有錯誤一次列出', () => {
		const text = ['小A', '小B\t男孩\t底層', '小C\t女\t大力士', '小D\t女', '小E\t男\t上層'].join('\n');
		const r = addMemberLines(newFlow(), text, picked);
		expect(r).toMatchObject({
			kind: 'ok',
			errors: [
				{ code: 'members_named', names: { code: 'members_quoted', name: '小B' }, problem: { code: 'members_line_gender' } },
				{ code: 'members_named', names: { code: 'members_quoted', name: '小C' }, problem: { code: 'members_line_global_role' } },
				{ code: 'members_named', names: { code: 'members_quoted', name: '小D' }, problem: { code: 'members_line_columns' } }
			],
			rejected: ['小B\t男孩\t底層', '小C\t女\t大力士', '小D\t女']
		});
		expect(okFlow(r).members.map((m) => m.name)).toEqual(['小A', '小E']);
	});

	it('用空白或逗號分隔：最後兩段是性別和全局角色就當三欄，不偷用表單選的', () => {
		const text = ['小明 男 底層', '小美,女,上層', '阿芳，女，上層', '王 大明  男  底層', 'Amy Chen F top'].join('\n');
		const flow = okFlow(addMemberLines(newFlow(), text, picked));
		expect(flow.members).toMatchObject([
			{ name: '小明', gender: 'M', globalRole: 'base' },
			{ name: '小美', gender: 'F', globalRole: 'top' },
			{ name: '阿芳', gender: 'F', globalRole: 'top' },
			{ name: '王 大明', gender: 'M', globalRole: 'base' },
			{ name: 'Amy Chen', gender: 'F', globalRole: 'top' }
		]);
	});

	it('認得「男生、女生、M、F」和「base、top、飛人」', () => {
		const text = ['小A\t男生\tbase', '小B 女生 飛人', '小C,m,Base', '小D\tf\tTOP'].join('\n');
		expect(okFlow(addMemberLines(newFlow(), text, none)).members).toMatchObject([
			{ gender: 'M', globalRole: 'base' },
			{ gender: 'F', globalRole: 'top' },
			{ gender: 'M', globalRole: 'base' },
			{ gender: 'F', globalRole: 'top' }
		]);
	});

	it('頓號「、」也當三欄的分隔：表單選的性別、全局角色不套到這一行；標題列「名字、性別、全局角色」跳過（U11）', () => {
		const r = addMemberLines(newFlow(), '名字、性別、全局角色\n阿明、男、底層', picked);
		expect(r).toMatchObject({ kind: 'ok', errors: [], rejected: [] });
		expect(okFlow(r).members).toMatchObject([{ name: '阿明', gender: 'M', globalRole: 'base' }]);
	});

	it('跳過標題列', () => {
		for (const header of ['名字\t性別\t全局角色', '姓名,性別,角色', 'name gender role']) {
			const r = addMemberLines(newFlow(), `${header}\n小A\t女\t上層`, none);
			expect(r).toMatchObject({ kind: 'ok', errors: [], rejected: [] });
			expect(okFlow(r).members.map((m) => m.name)).toEqual(['小A']);
		}
	});

	it('全局角色寫成主底、後保這類任務角色：擋下並說明', () => {
		expect(addMemberLines(newFlow(), '小A 女 主底', picked)).toEqual({
			kind: 'blocked',
			message: '「主底」是任務角色（每個動作各自設），全局角色要寫「底層」或「上層」',
			why: { code: 'members_line_task_role', role: '主底' }
		});
		expect(addMemberLines(newFlow(), '小A\t男\t後保', picked)).toMatchObject({ kind: 'blocked' });
	});

	it('空白分隔、最後兩段不是性別和全局角色：整行當名字', () => {
		const flow = okFlow(addMemberLines(newFlow(), 'Amy Chen', picked));
		expect(flow.members).toMatchObject([{ name: 'Amy Chen', gender: 'F', globalRole: 'top' }]);
	});

	it('同一個錯不每人重複：每個人都一樣就只寫一次，不寫名字；只有幾個人一樣就把名字列在一起', () => {
		const none = { gender: null, globalRole: null };
		const pick = { code: 'members_problems', first: { code: 'members_pick_gender' }, rest: { code: 'members_pick_global_role' } };
		expect(addMemberLines(newFlow(), '小A\n小B\n小C', none)).toEqual({ kind: 'blocked', message: '請選性別；請選全局角色', why: pick });
		expect(addMemberLines(newFlow(), '小A\n小B\n小C\t男孩\t底層', none)).toEqual({
			kind: 'blocked',
			message: '「小A」、「小B」：請選性別；請選全局角色\n「小C」：性別要寫「男」或「女」',
			why: {
				code: 'members_lines',
				first: {
					code: 'members_named',
					names: { code: 'members_list', first: { code: 'members_quoted', name: '小A' }, rest: { code: 'members_quoted', name: '小B' } },
					problem: pick
				},
				rest: { code: 'members_named', names: { code: 'members_quoted', name: '小C' }, problem: { code: 'members_line_gender' } }
			}
		});
	});

	it('沒選性別、全局角色，名字太長：每一行的錯一次列出；一行都加不了就擋下', () => {
		const long = '一二三四五六七八九十'.repeat(50);
		const r = addMemberLines(newFlow(), `小A\n${long}\t男\t底層`, { gender: null, globalRole: null });
		// 長名字只寫前 10 個字
		expect(r).toMatchObject({
			kind: 'blocked',
			message: '「小A」：請選性別；請選全局角色\n「一二三四五六七八九十…」：隊員名字最多 20 個字',
			why: { rest: { names: { name: '一二三四五六七八九十…' }, problem: { code: 'text_length_too_long' } } }
		});
	});

	it('試算表三欄有空格：不偷用表單選的，列出要寫什麼', () => {
		expect(addMemberLines(newFlow(), '小A\t\t', picked)).toEqual({
			kind: 'blocked',
			message: '性別要寫「男」或「女」；全局角色要寫「底層」或「上層」',
			why: { code: 'members_problems', first: { code: 'members_line_gender' }, rest: { code: 'members_line_global_role' } }
		});
	});

	it('只有一行：錯誤不寫第幾行', () => {
		expect(addMemberLines(newFlow(), '小A', { gender: 'F', globalRole: null })).toEqual({
			kind: 'blocked',
			message: '請選全局角色',
			why: { code: 'members_pick_global_role' }
		});
		expect(addMemberLines(newFlow(), '  \n', picked)).toEqual({
			kind: 'blocked',
			message: '請填隊員名字',
			why: { code: 'members_no_name' }
		});
	});

	it('超過 40 人：一個都不加，寫還能加幾人，其他錯誤也一起列出', () => {
		const full = okFlow(addMemberLines(newFlow(), Array.from({ length: 38 }, (_, i) => `隊員${i + 1}`).join('\n'), picked));
		expect(addMemberLines(full, '小A\n小B\t男孩\t底層\n小C\n小D', picked)).toEqual({
			kind: 'blocked',
			message: '「小B」：性別要寫「男」或「女」\n一支流程最多 40 人，這次加 3 人，只能再加 2 人',
			why: {
				code: 'members_lines',
				first: { code: 'members_named', names: { code: 'members_quoted', name: '小B' }, problem: { code: 'members_line_gender' } },
				rest: { code: 'members_too_many', max: 40, count: 3, left: 2 }
			}
		});
	});

	it('寫錯的行不算進 40 人上限：好的行剛好補滿就照加，寫錯的行留下（B36）', () => {
		const ten = okFlow(addMemberLines(newFlow(), Array.from({ length: 10 }, (_, i) => `隊員${i + 1}`).join('\n'), picked));
		const good = Array.from({ length: 30 }, (_, i) => `新人${i + 1}`);
		const r = addMemberLines(ten, [...good, '小B\t男孩\t底層'].join('\n'), picked);
		expect(r.kind).toBe('ok');
		if (r.kind !== 'ok') return;
		expect(r.flow.members).toHaveLength(40);
		expect(r.rejected).toEqual(['小B\t男孩\t底層']);
		expect(r.errors).toEqual([
			{ code: 'members_named', names: { code: 'members_quoted', name: '小B' }, problem: { code: 'members_line_gender' } }
		]);
	});
});

describe('標記', () => {
	const people = (...names: string[]) =>
		okFlow(addMembers(newFlow(), names.map((name) => ({ ...xiaoA, name }))));

	it('新流程用號碼：名單第幾個就是幾號', () => {
		const flow = people('王小明', '李大華', '陳美');
		expect(memberMarkers(flow)).toEqual({ m1: '1', m2: '2', m3: '3' });
	});

	it('改成開頭字：每人寫名字的第一個字，英文寫大寫', () => {
		const flow = okFlow(setMarkers(people('王小明', '李大華', 'amy'), 'initial'));
		expect(flow.markers).toBe('initial');
		expect(memberMarkers(flow)).toEqual({ m1: '王', m2: '李', m3: 'A' });
	});

	it('開頭字撞在一起：再帶名字裡第一個不一樣的字，其他人照舊一個字', () => {
		const flow = okFlow(setMarkers(people('王小明', '王大華', '李美', '王小美'), 'initial'));
		expect(memberMarkers(flow)).toEqual({ m1: '王明', m2: '王大', m3: '李', m4: '王美' });
	});

	it('暱稱都是「小」開頭：小A、小B 整個名字當標記', () => {
		const flow = okFlow(setMarkers(people('小A', '小B'), 'initial'));
		expect(memberMarkers(flow)).toEqual({ m1: '小A', m2: '小B' });
	});

	it('分不出來（同名、或一個名字只有一個字）：開頭字後面加第幾個', () => {
		const flow = okFlow(setMarkers(people('王', '王', '王美'), 'initial'));
		expect(memberMarkers(flow)).toEqual({ m1: '王1', m2: '王2', m3: '王美' });
	});

	it('多帶的字只在一個人名字裡出現才用，不會兩個人帶到同一個字', () => {
		const flow = okFlow(setMarkers(people('王世傑', '王志世', '王志明'), 'initial'));
		expect(memberMarkers(flow)).toEqual({ m1: '王傑', m2: '王1', m3: '王明' });
	});

	it('加第幾個時跳過別人已經用掉的標記', () => {
		const flow = okFlow(setMarkers(people('王', '王1'), 'initial'));
		expect(memberMarkers(flow)).toEqual({ m1: '王2', m2: '王1' });
	});

	it('加第幾個時也跳過別人的名字：甲11 不會寫成另一個人的「甲10」', () => {
		const names = Array.from({ length: 14 }, (_, i) => `甲${i + 1}`);
		const flow = okFlow(setMarkers(people(...names), 'initial'));
		const markers = memberMarkers(flow);
		const nameOf = Object.fromEntries(flow.members.map((m) => [m.id, m.name]));
		for (const [id, marker] of Object.entries(markers)) {
			const other = flow.members.find((m) => m.id !== id && m.name === marker);
			expect(other, `${nameOf[id]} 的標記「${marker}」是別人的名字`).toBeUndefined();
		}
		expect(new Set(Object.values(markers)).size).toBe(14);
	});

	it('檔案裡的名字是空的：標記寫問號，不會當掉', () => {
		const base = people('王小明', '李美');
		const flow: Flow = {
			...base,
			markers: 'initial',
			members: base.members.map((m, i) => (i === 0 ? { ...m, name: '' } : m))
		};
		expect(memberMarkers(flow)).toEqual({ m1: '?', m2: '李' });
	});

	it('名字後面的數字整串當一個字：新人1 到新人10，新人10 寫「新10」，每個人都不同', () => {
		const names = Array.from({ length: 10 }, (_, i) => `新人${i + 1}`);
		const markers = memberMarkers(okFlow(setMarkers(people(...names), 'initial')));
		expect(markers.m1).toBe('新1');
		expect(markers.m10).toBe('新10');
		expect(new Set(Object.values(markers)).size).toBe(10);
	});

	it('可以改回號碼', () => {
		const flow = okFlow(setMarkers(okFlow(setMarkers(people('王小明'), 'initial')), 'number'));
		expect(memberMarkers(flow)).toEqual({ m1: '1' });
	});
});

describe('隊員排順序', () => {
	const people = (...names: string[]) =>
		okFlow(addMembers(newFlow(), names.map((name) => ({ ...xiaoA, name }))));

	it('把一個人移到名單上第幾個：其他人依序補上，號碼跟著變，id 不變', () => {
		const flow = okFlow(moveMember(people('小A', '小B', '小C'), 'm3', 0));
		expect(flow.members.map((m) => m.name)).toEqual(['小C', '小A', '小B']);
		expect(memberMarkers(flow)).toEqual({ m3: '1', m1: '2', m2: '3' });
	});

	it('往下移一個：跟下面那個人換位置', () => {
		const flow = okFlow(moveMember(people('小A', '小B', '小C'), 'm1', 1));
		expect(flow.members.map((m) => m.name)).toEqual(['小B', '小A', '小C']);
	});

	it('站位、動作不動（都記 id）', () => {
		const before = people('小A', '小B');
		const after = okFlow(moveMember(before, 'm2', 0));
		expect(after.formations).toBe(before.formations);
		expect(after.actions).toBe(before.actions);
	});

	it('已經在第一個、最後一個就擋下；找不到人也擋下', () => {
		const flow = people('小A', '小B');
		expect(moveMember(flow, 'm1', -1)).toEqual({ kind: 'blocked', message: '已經是第一個了', why: { code: 'members_first' } });
		expect(moveMember(flow, 'm2', 2)).toEqual({ kind: 'blocked', message: '已經是最後一個了', why: { code: 'members_last' } });
		expect(moveMember(flow, 'm9', 0)).toEqual({ kind: 'blocked', message: '找不到這個隊員', why: { code: 'members_not_found' } });
	});

	it('移到原本的位置：流程不變（不算一步）', () => {
		const flow = people('小A', '小B');
		expect(moveMember(flow, 'm1', 0)).toEqual({ kind: 'ok', flow });
	});
});
