// 頁面：離線副本（#261，#187、#192 的結論）。登入的人打開過的雲端流程這台留一份（含音樂），留最近打開的 5 支（有沒傳紀錄的不刪）；
// 斷網的首頁只列離線副本；斷網打開離線副本是檢視模式、能播放、能記、編輯按不了、灰條；登出清掉；連上後發現被收回、被刪掉就刪掉那份。
// 伺服器、離線存放換成測試共用的假的（fakeServer 的 network() 換網路，fakeOfflineStore 存在記憶體）；瀏覽器的有沒有網路用 testEditor 的 net。
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addSegment, loadSegmentAudio, writeFlowFile, type StoredAttempt } from '#lib/core';
import { NARROW_SCREEN } from '#lib/editor-layout.js';
import { localDate } from '#lib/local-date.js';
import type { UnsentRecords } from '#lib/offline-store.js';
import { shellOfflineStore } from '#lib/shell-offline.js';
import type { Me } from '#lib/server-api.js';
import { editorPage, fakeDraftStore, fakeOfflineStore, fakeServer, flush, fromMenu, type FakeCloudFlow } from '#lib/test-fakes.js';
import { flowOf, libSample } from '#lib/test-flows.js';
import Page from './+page.svelte';

// jsdom 沒有 scrollIntoView。
Element.prototype.scrollIntoView = () => {};

const pw = '我們這一隊今年一定會贏 go go';
const lin = { email: 'lin@example.com', name: '林教練', isAdmin: false, password: pw };
const wang = { email: 'wang@example.com', name: '王教練', isAdmin: false, password: pw };

/** 一支雲端流程（libSample 改名字），林教練是 role（擁有者就是林教練的）。 */
const cloudFlow = (id: string, name: string, role: 'owner' | 'recorder' = 'owner', audio?: Record<string, Uint8Array>): FakeCloudFlow => {
	const flow = libSample();
	flow.name = name;
	return {
		id,
		owner: role === 'owner' ? lin.email : wang.email,
		flow,
		updatedAt: new Date(2026, 10, 6, 15, 20).toISOString(),
		...(role !== 'owner' && { people: { [lin.email]: role } }),
		...(audio && { audio })
	};
};

/** 這台還有 n 筆沒傳的（第 1 組小美上法成功）。 */
function unsentOf(flowId: string, flowName: string, n: number): UnsentRecords {
	const records = Array.from({ length: n }, (_, i) => {
		const id = `t${flowId}000000000${i}`.slice(0, 13);
		const record: StoredAttempt = { actionId: 'x1', attempt: { id, date: localDate(), who: 'g1', practice: 'drill', whole: true, marks: { p1: '✓' } } };
		return { record, row: { id, date: localDate(), action: '技巧·Lib', who: '第 1 組 小美', marks: '✓··', runThrough: false } };
	});
	return { flowId, flowName, records, amends: [], dropped: [] };
}

/** 等房間、離線存放的來回都跑完。 */
const settle = async () => {
	for (let i = 0; i < 6; i++) await flush();
};

/** 林教練登入、在首頁（offline：離線存放，同一個就像同一台電腦）。 */
function home(flows: FakeCloudFlow[], offline = fakeOfflineStore(), fake = fakeServer({ users: [lin, wang], signedIn: lin.email, flows })) {
	const page = editorPage(null, { server: fake.server, offline: offline.store });
	const view = render(Page, page.props);
	return { ...fake, page, offline, view };
}

/** 首頁點一支流程打開。 */
async function openFromHome(name: string) {
	await fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name}`) }));
	await settle();
}

/** 回首頁。 */
async function goHome() {
	await fireEvent.click(screen.getByRole('button', { name: '首頁' }));
	await settle();
}

/** 換網路（假伺服器的開關，瀏覽器說的跟著換），等跑完。 */
async function network(s: Pick<ReturnType<typeof home>, 'network'>, status: 'online' | 'offline') {
	s.network(status);
	await settle();
}

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

async function rename(name: string) {
	await fromMenu('流程設定');
	await fireEvent.change(screen.getByLabelText('流程名字'), { target: { value: name } });
	await fireEvent.click(screen.getByRole('button', { name: '關閉' }));
}

async function readingCopies() {
	const s = home([cloudFlow('c1', '流程1'), cloudFlow('c2', '流程2')]);
	await settle();
	await openFromHome('流程1');
	vi.useFakeTimers();
	await rename('已收');
	expect(s.state.flows[0].step).toBe(1);
	const gate = Promise.withResolvers<void>();
	const copies = s.offline.store.copies;
	vi.spyOn(s.offline.store, 'copies').mockImplementationOnce(async () => {
		await gate.promise;
		return copies();
	});
	await vi.advanceTimersByTimeAsync(1100);
	return { ...s, resume: gate.resolve };
}

describe('離線副本只存已收的步（#466）', () => {
	it.each(['收下', '退回'])('讀清單期間又改名：房間%s後自動更新，名稱跟步數一致', async (reply) => {
		const s = await readingCopies();
		const other = s.joinAs('c1', lin.email);
		await vi.advanceTimersByTimeAsync(0);
		s.state.holdRoom = true;
		if (reply === '退回') other.step({ name: 'renameFlow', args: ['另一頁'] });
		await rename('未收');
		s.resume();
		await vi.advanceTimersByTimeAsync(1100);
		expect(s.offline.copy('c1')!.name).not.toBe('未收');

		s.releaseRoom();
		await vi.advanceTimersByTimeAsync(1100);
		const name = reply === '收下' ? '未收' : '另一頁';
		expect(s.page.session.flow?.name).toBe(name);
		expect(s.offline.copy('c1')).toMatchObject({ name, step: 2, flow: { name } });
	});

	it('已存的 ✓ 和等回覆的 △ 分開留，離線重開只合入本人改的那一次', async () => {
		const flow = cloudFlow('c1', '流程1');
		flow.records = [{ ...unsentOf('c1', '流程1', 1).records[0].record, by: lin.email }];
		const s = home([flow]);
		await settle();
		await openFromHome('流程1');
		await fireEvent.click(screen.getByRole('button', { name: '練習' }));
		const card = () => within(screen.getByRole('region', { name: '第 1 組 小美' }));
		vi.useFakeTimers();
		s.state.holdRoom = true;
		await fireEvent.click(card().getByRole('button', { name: /^改第 1 次/ }));
		await fireEvent.click(screen.getByRole('button', { name: '第 1 次 上法 小失誤' }));
		await fireEvent.click(screen.getByRole('button', { name: '存修改' }));
		await vi.advanceTimersByTimeAsync(1100);
		expect(s.offline.copy('c1')!.records).toMatchObject([{ attempt: { marks: { p1: '✓' } } }]);
		expect(s.offline.of('c1', 1)!.amends).toHaveLength(1);
		vi.useRealTimers();
		await s.offline.store.saveUnsent({ ...unsentOf('c1', '流程1', 2), owner: 2 });
		await reloadOffline(s);
		await openFromHome('流程1');
		await fireEvent.click(screen.getByRole('button', { name: '練習' }));
		const list = within(card().getByRole('list', { name: '這天的每一次' }));
		expect(list.getAllByRole('listitem').map((item) => item.textContent?.trim())).toEqual(['△——沒傳']);
	});

	it.each(['換流程', '登出', '副本被移除'])('等清單時%s，不再寫回原流程', async (reason) => {
		const s = await readingCopies();
		vi.useRealTimers();
		if (reason === '副本被移除') await s.offline.store.dropCopy('c1');
		else {
			await goHome();
			if (reason === '換流程') await openFromHome('流程2');
			else {
				await fireEvent.click(screen.getByRole('button', { name: '林教練 ▾' }));
				await fireEvent.click(screen.getByRole('menuitem', { name: '登出' }));
				await settle();
			}
		}
		s.resume();
		await settle();
		if (reason === '換流程') {
			expect(s.offline.copy('c1')).toMatchObject({ name: '流程1', step: 0 });
			expect(s.offline.copy('c2')?.name).toBe('流程2');
		} else expect(s.offline.copyIds()).toEqual([]);
	});

	it('只改權限不改編排，副本也跟著更新', async () => {
		const s = home([cloudFlow('c1', '流程1', 'recorder')]);
		await settle();
		await openFromHome('流程1');
		vi.useFakeTimers();
		await vi.advanceTimersByTimeAsync(1100);
		s.changeRole('c1', lin.email, 'editor');
		await vi.advanceTimersByTimeAsync(1100);
		expect(s.offline.copy('c1')).toMatchObject({ role: 'editor', step: 0 });
	});

	it('等副本清單時被刪除，核對紀錄期間不能把未收到的改名存進副本', async () => {
		const s = await readingCopies();
		await s.offline.store.saveUnsent({ ...unsentOf('c1', '流程1', 1), owner: 1 });
		s.state.holdRoom = true;
		await rename('未收');
		s.state.holdRoom = false;
		s.deleteFlow('c1');
		s.resume();
		await vi.advanceTimersByTimeAsync(1100);
		expect(screen.getByRole('dialog', { name: /這 1 筆沒存進去/ })).toBeTruthy();
		expect(s.offline.copy('c1')?.name).not.toBe('未收');
	});

	it('等清單時斷線，不更新副本', async () => {
		const s = await readingCopies();
		s.disconnect();
		s.resume();
		await vi.advanceTimersByTimeAsync(0);
		expect(s.offline.copy('c1')).toMatchObject({ name: '流程1', step: 0 });
	});
});

/** App 殼照流程分開存，指定的音樂第一次寫不進去。 */
function appCopies(failOnce: string, failFlow = 'c1') {
	const copies = new Map<string, unknown>();
	const songs = new Map<string, Map<string, string>>();
	const writes: string[] = [];
	const shell = shellOfflineStore({
		inApp: true,
		can: () => true,
		on: () => () => {},
		async send(name, body) {
			if (name === 'copyList') return [...copies.values()];
			if (name === 'unsentList') throw new Error('read');
			const { flowId, audioId, bytes, ids, value } = body as { flowId: string; audioId: string; bytes: string; ids: string[]; value: unknown };
			const audio = songs.get(flowId) ?? new Map<string, string>();
			songs.set(flowId, audio);
			if (name === 'copySave') copies.set(flowId, value);
			if (name === 'copyDrop') copies.delete(flowId);
			if (name === 'copyAudioKeep') for (const id of audio.keys()) if (!ids.includes(id)) audio.delete(id);
			if (name === 'copyAudioList') return [...audio.keys()];
			if (name === 'copyAudioLoad') return audio.get(audioId);
			if (name === 'copyAudioSave') {
				writes.push(audioId);
				if (flowId === failFlow && audioId === failOnce) {
					failOnce = '';
					throw new Error('quota');
				}
				audio.set(audioId, bytes);
			}
			return null;
		}
	});
	const offline = fakeOfflineStore();
	const { copies: list, copyAudio, saveCopy, dropCopy } = shell;
	Object.assign(offline.store, { copies: list, copyAudio, saveCopy, dropCopy });
	return { ...offline, writes, shell };
}

function delayWrite(offline: ReturnType<typeof fakeOfflineStore>) {
	const gate = Promise.withResolvers<void>();
	const save = offline.store.saveCopy;
	vi.spyOn(offline.store, 'saveCopy').mockImplementationOnce(async (copy, bytes) => {
		await gate.promise;
		return save(copy, bytes);
	});
	return gate.resolve;
}

describe('離線副本的寫入順序（#468）', () => {
	it.each(['登出', '收回', '刪除'])('寫入期間%s，放行後副本仍然刪掉，只有登出保留本人的紀錄', async (reason) => {
		const s = home([cloudFlow('c1', '流程1', 'recorder')]);
		await settle();
		await openFromHome('流程1');
		const resume = delayWrite(s.offline);
		vi.useFakeTimers();
		s.joinAs('c1', wang.email).step({ name: 'renameFlow', args: ['全國賽'] });
		await vi.advanceTimersByTimeAsync(1100);
		vi.useRealTimers();
		await fireEvent.click(screen.getByRole('button', { name: '練習' }));
		s.state.holdRoom = true;
		const card = within(screen.getByRole('region', { name: '第 1 組 小美' }));
		await fireEvent.click(screen.getByRole('button', { name: '第 1 組 小美 上法 成功' }));
		await fireEvent.click(card.getByRole('button', { name: '存這一次' }));
		await settle();
		s.state.holdRoom = false;
		if (reason === '登出') s.network('expired');
		else if (reason === '收回') s.changeRole('c1', lin.email, null);
		else s.deleteFlow('c1');
		await settle();
		if (reason !== '登出') await fireEvent.click(screen.getByRole('button', { name: '知道了' }));
		await settle();
		resume();
		await settle();
		expect(s.offline.copyIds()).toEqual([]);
		if (reason === '登出') expect(s.offline.of('c1', 1)?.records).toHaveLength(1);
		else expect(s.offline.of('c1', 1)).toBeNull();
	});

	it('殼讀不到還沒傳的紀錄時，第六支存好也不能淘汰任何副本', async () => {
		const offline = appCopies('');
		const s = home([1, 2, 3, 4, 5, 6].map((i) => cloudFlow(`c${i}`, `流程${i}`)), offline);
		await settle();
		for (const i of [1, 2, 3, 4, 5]) {
			await openFromHome(`流程${i}`);
			await goHome();
		}
		offline.store.unsent = offline.shell.unsent;
		await openFromHome('流程6');
		expect(await offline.store.copies()).toHaveLength(6);
	});

	it('第六支寫失敗仍保留前五支，成功才淘汰第一支，較早的慢寫入不能把它加回', async () => {
		const s = home([1, 2, 3, 4, 5, 6].map((i) => cloudFlow(`c${i}`, `流程${i}`)));
		await settle();
		await openFromHome('流程1');
		vi.useFakeTimers();
		const resume = delayWrite(s.offline);
		await rename('全國賽');
		await vi.advanceTimersByTimeAsync(1100);
		vi.useRealTimers();
		for (const i of [2, 3, 4, 5]) {
			await goHome();
			await openFromHome(`流程${i}`);
		}
		await goHome();
		vi.spyOn(s.offline.store, 'saveCopy').mockResolvedValueOnce('failed');
		await openFromHome('流程6');
		expect(s.offline.copyIds()).toEqual(['c1', 'c2', 'c3', 'c4', 'c5']);
		await goHome();
		await openFromHome('流程6');
		resume();
		await settle();
		expect(s.offline.copyIds()).toEqual(['c2', 'c3', 'c4', 'c5', 'c6']);
		await reloadOffline(s);
		expect(screen.queryByRole('button', { name: /^全國賽/ })).toBeNull();
	});

	it('舊副本還在寫就重開同一支，這次沒存好音樂，改名時仍會補存', async () => {
		const f = cloudFlow('c1', '流程1', 'owner', { a1: new Uint8Array([1]) });
		f.flow = flowOf(loadSegmentAudio(f.flow, 's1', '主歌.mp3'));
		const offline = appCopies('a1');
		const s = home([f], offline);
		await settle();
		await openFromHome('流程1');
		vi.useFakeTimers();
		const resume = delayWrite(offline);
		await rename('初賽');
		await vi.advanceTimersByTimeAsync(1100);
		await rename('決賽');
		vi.useRealTimers();
		await goHome();
		const save = offline.store.saveCopy;
		vi.spyOn(offline.store, 'saveCopy').mockImplementationOnce(async (copy) => {
			await save(copy, {});
			return 'incomplete';
		});
		await openFromHome('決賽');
		resume();
		await settle();
		expect(await offline.store.copies()).toMatchObject([{ name: '決賽', step: 2 }]);
		expect(await offline.store.copyAudio('c1')).toEqual({});
		vi.useFakeTimers();
		await rename('全國賽');
		await vi.advanceTimersByTimeAsync(1100);
		vi.useRealTimers();
		await settle();
		expect(await offline.store.copies()).toMatchObject([{ name: '全國賽', step: 3 }]);
		expect(await offline.store.copyAudio('c1')).toEqual(f.audio);
	});

	it('改名還在寫入時又換歌，斷網重開拿到最後一步和換好的歌', async () => {
		const f = cloudFlow('c1', '流程1', 'recorder', { a1: new Uint8Array([1]), a2: new Uint8Array([2]) });
		f.flow = flowOf(loadSegmentAudio(f.flow, 's1', '主歌.mp3'));
		f.flow = flowOf(loadSegmentAudio(flowOf(addSegment(f.flow, 'music')), 's2', '副歌.mp3'));
		const offline = appCopies('');
		const s = home([f], offline);
		await settle();
		await openFromHome('流程1');
		vi.useFakeTimers();
		const resume = delayWrite(offline);
		const owner = s.joinAs('c1', wang.email);
		owner.step({ name: 'renameFlow', args: ['全國賽'] });
		await vi.advanceTimersByTimeAsync(1100);
		owner.step({ name: 'updateSegment', args: ['s1', { audioId: 'a2' }] });
		await vi.advanceTimersByTimeAsync(1100);
		resume();
		vi.useRealTimers();
		await settle();
		expect(await offline.store.copies()).toMatchObject([{ name: '全國賽', step: 2 }]);
		expect(await offline.store.copyAudio('c1')).toEqual({ a2: new Uint8Array([2]) });
		const o = await reloadOffline(s);
		await openFromHome('全國賽');
		expect(o.page.editor.session.flow?.segments[0]).toMatchObject({ audioId: 'a2' });
	});
});

describe('App 離線副本的音樂', () => {
	it('兩支流程用相同音樂 id，第二支沒存好，斷網重開提示缺音樂，連回後補自己的歌', async () => {
		const one = cloudFlow('c1', '流程1', 'owner', { a1: new Uint8Array([1]) });
		const two = cloudFlow('c2', '流程2', 'owner', { a1: new Uint8Array([2]) });
		for (const f of [one, two]) f.flow = flowOf(loadSegmentAudio(f.flow, 's1', '主歌.mp3'));
		const offline = appCopies('a1', 'c2');
		const s = home([one, two], offline);
		await settle();
		await openFromHome('流程1');
		await goHome();
		await openFromHome('流程2');
		await goHome();
		const o = await reloadOffline(s);
		await openFromHome('流程2');
		const segment = () => screen.getByRole('button', { name: /^音樂 1/ }).textContent;
		expect(segment()).toContain('找不到音樂');
		await network(o, 'online');
		expect(segment()).not.toContain('找不到音樂');
		expect(await offline.store.copyAudio('c1')).toEqual(one.audio);
		expect(await offline.store.copyAudio('c2')).toEqual(two.audio);
	});

	it.each(['改名', '換歌'])('其中一首存不了仍保留其他首，%s時只補最新編排需要的音樂', async (change) => {
		const f = cloudFlow('c1', '流程1', 'recorder', { a1: new Uint8Array([1]), a2: new Uint8Array([2]) });
		f.flow = flowOf(loadSegmentAudio(f.flow, 's1', '主歌.mp3'));
		f.flow = flowOf(loadSegmentAudio(flowOf(addSegment(f.flow, 'music')), 's2', '副歌.mp3'));
		const offline = appCopies('a1');
		const s = home([f], offline);
		await settle();
		await openFromHome('流程1');
		expect(await offline.store.copyAudio('c1')).toEqual({ a2: new Uint8Array([2]) });
		vi.useFakeTimers();
		const owner = s.joinAs('c1', wang.email);
		if (change === '改名') owner.step({ name: 'renameFlow', args: ['全國賽'] });
		else owner.step({ name: 'updateSegment', args: ['s1', { audioId: 'a2' }] });
		await vi.advanceTimersByTimeAsync(1100);
		vi.useRealTimers();
		await settle();
		expect(await offline.store.copyAudio('c1')).toEqual(change === '改名' ? f.audio : { a2: new Uint8Array([2]) });
	});

	it.each(['失敗', '成功'])('第一次寫音樂%s，改名後斷網重開能播，已存好的不重寫', async (first) => {
		const f = cloudFlow('c1', '流程1', 'recorder', { a1: new Uint8Array([5, 1]) });
		f.flow = flowOf(loadSegmentAudio(f.flow, 's1', '主歌.mp3'));
		const offline = appCopies(first === '失敗' ? 'a1' : '');
		const s = home([f], offline);
		await settle();
		await openFromHome('流程1');
		expect(await offline.store.copies()).toMatchObject([{ name: '流程1' }]);
		expect(await offline.store.copyAudio('c1')).toEqual(first === '失敗' ? {} : f.audio);
		vi.useFakeTimers();
		s.joinAs('c1', wang.email).step({ name: 'renameFlow', args: ['全國賽'] });
		await vi.advanceTimersByTimeAsync(1100);
		vi.useRealTimers();
		await settle();
		expect(await offline.store.copies()).toMatchObject([{ name: '全國賽' }]);
		expect(await offline.store.copyAudio('c1')).toEqual(f.audio);
		expect(offline.writes).toEqual(first === '失敗' ? ['a1', 'a1'] : ['a1']);
		await goHome();
		const o = await reloadOffline(s);
		await openFromHome('全國賽');
		expect(screen.getByRole('button', { name: /^音樂 1/ }).textContent).not.toContain('找不到音樂');
		await fireEvent.click(screen.getByRole('button', { name: '播放' }));
		expect(o.page.editor.playback.playing).toBe(true);
	});
});

describe('打開過的雲端流程這台留一份', () => {
	it('打開雲端流程：留一份（編排、紀錄、音樂）；第 6 支進來刪最舊的', async () => {
		const flows = [1, 2, 3, 4, 5, 6].map((i) => cloudFlow(`c${i}`, `流程${i}`));
		flows[0].flow.audio = [{ id: 'a1', file: 'audio/a1.mp3', name: 'song.mp3' }];
		flows[0].audio = { a1: new Uint8Array([1, 2, 3]) };
		const s = home(flows);
		await settle();

		await openFromHome('流程1');
		const copy = s.offline.copy('c1');
		expect(copy?.name).toBe('流程1');
		expect([...(s.offline.audioOf('c1')?.a1 ?? [])]).toEqual([1, 2, 3]);

		for (const i of [2, 3, 4, 5]) {
			await goHome();
			await openFromHome(`流程${i}`);
		}
		expect(s.offline.copyIds()).toEqual(['c1', 'c2', 'c3', 'c4', 'c5']);
		await goHome();
		await openFromHome('流程6');
		expect(s.offline.copyIds()).toEqual(['c2', 'c3', 'c4', 'c5', 'c6']);
	});

	it('開著的時候換成最新的：別人改了，停手 1 秒後這台的那份跟著換', async () => {
		const flows = [cloudFlow('c1', '流程1', 'recorder')];
		const s = home(flows);
		await settle();
		await openFromHome('流程1');
		vi.useFakeTimers();
		s.joinAs('c1', wang.email).step({ name: 'renameFlow', args: ['全國賽'] });
		await vi.advanceTimersByTimeAsync(1100);
		vi.useRealTimers();
		await settle();
		const copy = s.offline.copy('c1')!;
		expect(copy.name).toBe('全國賽');
		expect(copy.step).toBe(1);
	});

	it('有紀錄還沒傳的那支不刪', async () => {
		const flows = [1, 2, 3, 4, 5, 6].map((i) => cloudFlow(`c${i}`, `流程${i}`));
		const s = home(flows, fakeOfflineStore({ unsent: [unsentOf('c1', '流程1', 1)] }));
		s.state.link = 'offline';
		await settle();
		for (const i of [1, 2, 3, 4, 5, 6]) {
			if (i > 1) await goHome();
			await openFromHome(`流程${i}`);
		}
		expect(s.offline.copyIds()).toEqual(['c1', 'c2', 'c3', 'c4', 'c5', 'c6']);
	});

	it('用分享連結看的不留', async () => {
		const f = cloudFlow('c1', '流程1');
		f.link = 'share-1';
		const fake = fakeServer({ users: [lin, wang], signedIn: null, flows: [f] });
		const offline = fakeOfflineStore();
		const page = editorPage(null, { server: fake.server, offline: offline.store });
		location.hash = '#share=share-1';
		render(Page, page.props);
		await settle();
		location.hash = '';
		expect(page.session.flow?.name).toBe('流程1');
		expect(offline.copyIds()).toEqual([]);
	});
});

/** 林教練打開過「流程1」（自己的）、「王教練的流程」（記錄者），「流程3」沒打開過；11/6 15:20 存的。回到首頁。 */
async function openedTwo() {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date(2026, 10, 6, 15, 20));
	const flows = [cloudFlow('c1', '流程1'), cloudFlow('c2', '王教練的流程', 'recorder'), cloudFlow('c3', '流程3')];
	const s = home(flows);
	await settle();
	await openFromHome('流程1');
	await goHome();
	await openFromHome('王教練的流程');
	await goHome();
	vi.useRealTimers();
	return s;
}

/** 斷網，再打開網頁（同一台：同一個離線存放）。 */
async function reloadOffline(s: Awaited<ReturnType<typeof openedTwo>>) {
	s.view.unmount();
	s.network('offline');
	const page = editorPage(null, { server: s.server, offline: s.offline.store });
	const view = render(Page, page.props);
	await settle();
	return { ...s, page, view };
}

describe('斷網的首頁', () => {
	const rows = () =>
		[...screen.getByRole('region', { name: '雲端' }).querySelectorAll('li')].map((li) => li.textContent!.replace(/\s+/g, ' ').trim());

	it('有網路時：有離線副本的那一列右邊「離線可開」', async () => {
		await openedTwo();
		expect(rows()).toEqual(['流程1 11/6 15:20 改過 離線可開 ⋯', '流程3 11/6 15:20 改過 ⋯', '王教練的流程 王教練的・記錄者・11/6 15:20 改過 離線可開']);
	});

	it('斷網再打開網頁：雲端那塊上面一條灰的、只列離線副本（時間換成這台的樣子）、最下面還有幾支看不到', async () => {
		await reloadOffline(await openedTwo());
		const cloud = screen.getByRole('region', { name: '雲端' });
		expect(cloud.textContent).toContain('沒有網路：只列這台留著的（離線副本），能看、記成功率，不能改。');
		expect(rows()).toEqual(['流程1 這台的是 11/6 15:20 的樣子 離線可開', '王教練的流程 這台的是 11/6 15:20 的樣子 離線可開']);
		expect(cloud.textContent).toContain('還有 1 支雲端流程，連上網路才看得到。');
		expect(screen.getByRole('button', { name: '林教練 ▾' })).toBeTruthy();
	});

	it('在首頁時斷網：一樣只列離線副本；連上又列全部', async () => {
		const s = await openedTwo();
		await network(s, 'offline');
		expect(rows()).toEqual(['流程1 這台的是 11/6 15:20 的樣子 離線可開', '王教練的流程 這台的是 11/6 15:20 的樣子 離線可開']);
		await network(s, 'online');
		expect(rows()).toHaveLength(3);
	});
});

describe('斷網打開離線副本', () => {
	const GREY = '沒有網路，這是 11/6 15:20 的樣子。只能看、記成功率；連上網路就換成最新的。';
	const greyBar = () => screen.queryByRole('status', { name: '沒有網路' });

	it('檢視模式、能播放（音樂是這台存的）、編輯按不了；上方列下面一條灰的、名字旁「⚠ 沒有網路」', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date(2026, 10, 6, 15, 20));
		const withMusic = cloudFlow('c1', '流程1');
		withMusic.flow = { ...flowOf(loadSegmentAudio(withMusic.flow, 's1', '主歌.mp3')), name: '流程1' };
		withMusic.audio = { a1: new Uint8Array([5, 1]) };
		const s = home([withMusic]);
		await settle();
		await openFromHome('流程1');
		await goHome();
		vi.useRealTimers();
		const o = await reloadOffline(s);

		await openFromHome('流程1');
		expect(o.page.session.flow?.name).toBe('流程1');
		expect(greyBar()?.textContent).toBe(GREY);
		expect(document.querySelector('.topbar .title')!.textContent).toContain('⚠ 沒有網路');
		expect(document.querySelector('.topbar .title')!.textContent).not.toContain('⚠ 斷線');
		expect(screen.getByRole('button', { name: /編輯/ }).hasAttribute('disabled')).toBe(true);
		expect(o.page.session.viewing).toBe(true);
		expect(screen.getByRole('button', { name: /^音樂 1/ }).textContent).not.toContain('找不到音樂');
		await fireEvent.click(screen.getByRole('button', { name: '播放' }));
		expect(o.page.editor.playback.playing).toBe(true);
	});

	it('這台記著的登入的人是修好 #442 之前存的（沒有 id）：斷網打開，修好之前存的那份接著記，兩次都在、不蓋掉', async () => {
		const s = await openedTwo();
		const here = s.offline.signedInHere()!;
		await s.offline.store.saveSignedInHere({ ...here, me: { email: lin.email, name: lin.name, isAdmin: false } as Me });
		await s.offline.store.saveUnsent(unsentOf('c2', '王教練的流程', 1));
		const o = await reloadOffline(s);
		await openFromHome('王教練的流程');
		const practice = screen.getByRole('button', { name: '練習' });
		await fireEvent.pointerDown(practice);
		await fireEvent.click(practice);
		const card = within(screen.getByRole('region', { name: '第 1 組 小美' }));
		await fireEvent.click(screen.getByRole('button', { name: '第 1 組 小美 上法 成功' }));
		await fireEvent.click(card.getByRole('button', { name: '存這一次' }));
		await settle();
		expect(o.offline.of('c2')!.records).toHaveLength(2);
	});

	it('練習頁只有記錄頁那一條（沒有網路），沒有灰條（#436 U148），能記（沒傳的存在這台）；連上網路換成最新的、傳上去', async () => {
		const o = await reloadOffline(await openedTwo());
		await openFromHome('王教練的流程');
		const practice = screen.getByRole('button', { name: '練習' });
		await fireEvent.pointerDown(practice);
		await fireEvent.click(practice);
		expect(greyBar()).toBeNull();
		// 看得到的提示（編排區藏著）：只有記錄頁那一條
		expect(screen.queryAllByRole('status').map((e) => e.textContent!.trim())).toEqual(['沒有網路：記的會先存在這台，連上網路自動傳。']);

		const card = within(screen.getByRole('region', { name: '第 1 組 小美' }));
		await fireEvent.click(screen.getByRole('button', { name: '第 1 組 小美 上法 成功' }));
		await fireEvent.click(card.getByRole('button', { name: '存這一次' }));
		await settle();
		expect(o.offline.of('c2', 1)!.records).toHaveLength(1);

		o.state.flows[1].flow.name = '王教練改過的名字';
		await network(o, 'online');
		expect(greyBar()).toBeNull();
		expect(o.page.session.flow?.name).toBe('王教練改過的名字');
		expect((o.state.flows[1].records ?? []).map((r) => r.attempt.marks)).toEqual([{ p1: '✓' }]);
		expect(o.offline.of('c2', 1)).toBeNull();
		// 還在練習頁
		expect(screen.getByRole('button', { name: '練習' }).getAttribute('aria-pressed')).toBe('true');
	});

	it('手機（窄螢幕）也一樣：灰條、名字旁「⚠ 沒有網路」', async () => {
		const o = await reloadOffline(await openedTwo());
		o.view.unmount();
		vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === NARROW_SCREEN }));
		const page = editorPage(null, { server: o.server, offline: o.offline.store });
		render(Page, page.props);
		await settle();
		await openFromHome('流程1');
		expect(greyBar()?.textContent).toBe(GREY);
		expect(document.querySelector('.topbar .title')!.textContent).toContain('⚠ 沒有網路');
	});
});

describe('登出、被收回、被刪掉', () => {
	it('登出清掉離線副本；草稿還在', async () => {
		const drafts = fakeDraftStore();
		drafts.all.set('n1', { bytes: writeFlowFile(libSample(), {}), savedAt: new Date(2026, 10, 4, 9, 0) });
		const fake = fakeServer({ users: [lin, wang], signedIn: lin.email, flows: [cloudFlow('c1', '流程1')] });
		const offline = fakeOfflineStore();
		render(Page, editorPage(null, { server: fake.server, offline: offline.store, draftStore: drafts.store }).props);
		await settle();
		await openFromHome('流程1');
		await goHome();
		expect(offline.copyIds()).toEqual(['c1']);

		await fireEvent.click(screen.getByRole('button', { name: '林教練 ▾' }));
		await fireEvent.click(screen.getByRole('menuitem', { name: '登出' }));
		await settle();
		expect(offline.copyIds()).toEqual([]);
		expect(offline.signedInHere()).toBeNull();
		expect(screen.getByRole('link', { name: '登入' })).toBeTruthy();
		expect(drafts.all.has('n1')).toBe(true);
	});

	it('連上網路回到首頁：被收回、被刪掉的那份刪掉，最上面黃的說是哪幾支', async () => {
		const s = await openedTwo();
		s.view.unmount();
		s.changeRole('c2', lin.email, null);
		s.deleteFlow('c1');
		render(Page, editorPage(null, { server: s.server, offline: s.offline.store }).props);
		await settle();
		expect(s.offline.copyIds()).toEqual([]);
		// 被刪掉的說被刪掉，不說被收回；是自己的（在另一個分頁、另一台裝置刪的）說你刪掉了（#436 U145）
		expect(screen.getByRole('alert').textContent).toContain('你（另一個分頁）刪掉了「流程1」。你已經不能打開「王教練的流程」。這台留著的那份也刪掉了。');
	});

	it('登出後只剩紀錄，原使用者登入時仍可核對被收回的流程，不影響別人的紀錄與沒存進去清單', async () => {
		const pending = { ...unsentOf('c2', '王教練的流程', 1), owner: 1 };
		const other = { ...pending, owner: 2 };
		const dropped = { ...unsentOf('c3', '另一支', 0), owner: 1, dropped: [pending.records[0].row] };
		const offline = fakeOfflineStore({ unsent: [pending, other, dropped] });
		home([], offline);
		await settle();
		const box = screen.getByRole('dialog', { name: /這 1 筆沒存進去/ });
		expect(box.textContent).toContain('✓');
		expect(offline.of('c2', 1)).toEqual(pending);
		await fireEvent.click(within(box).getByRole('button', { name: '知道了' }));
		await settle();
		expect(offline.of('c2', 1)).toBeNull();
		expect(offline.of('c2', 2)).toEqual(other);
		expect(offline.of('c3', 1)).toEqual(dropped);
		expect(screen.getByRole('alert').textContent?.trim()).toBe('你已經不能打開「王教練的流程」。');
	});

	it('首頁被收回時只改過記號：列出離線副本上那一次的最新記號，確認後才清掉', async () => {
		const s = await openedTwo();
		s.view.unmount();
		const pending = unsentOf('c2', '王教練的流程', 1);
		const { record } = pending.records[0];
		await s.offline.store.saveCopy({ ...s.offline.copy('c2')!, records: [{ ...record, by: null, mine: true }] });
		const changed = { ...record, attempt: { ...record.attempt, marks: { p1: '△' } } };
		const amends = [{ ids: [record.attempt.id], request: { kind: 'changeRecords' as const, attempts: [changed] } }];
		await s.offline.store.saveUnsent({ ...pending, owner: 1, records: [], amends });
		s.changeRole('c2', lin.email, null);
		render(Page, editorPage(null, { server: s.server, offline: s.offline.store }).props);
		await settle();

		const box = screen.getByRole('dialog');
		expect(box.textContent).toContain('這 1 筆沒存進去');
		expect(box.textContent).toContain('△');
		expect(box.textContent).toContain('小美');
		expect(s.offline.of('c2', 1)?.amends).toEqual(amends);
		await fireEvent.click(within(box).getByRole('button', { name: '知道了' }));
		await settle();
		expect(s.offline.of('c2', 1)).toBeNull();
	});

	it('另一頁更改同批的一次、拿掉另一次，確認後只留改過的那次和它的操作', async () => {
		const s = await openedTwo();
		s.view.unmount();
		const pending = { ...unsentOf('c2', '王教練的流程', 3), owner: 1 };
		const [first, second, third] = pending.records.map((r) => r.record);
		const changes = (attempts: StoredAttempt[]) => ({ ids: attempts.map((a) => a.attempt.id), request: { kind: 'changeRecords' as const, attempts } });
		await s.offline.store.saveUnsent({ ...pending, records: [], amends: [changes([first, second, third])] });
		s.changeRole('c2', lin.email, null);
		render(Page, editorPage(null, { server: s.server, offline: s.offline.store }).props);
		await settle();
		const box = screen.getByRole('dialog', { name: /這 3 筆沒存進去/ });
		const changed: StoredAttempt = { ...second, attempt: { ...second.attempt, marks: { p1: '△' } } };
		const ids = [second.attempt.id];
		const restore = { ids, request: { kind: 'restoreRecords' as const, ids } };
		await s.offline.store.saveUnsent({ ...pending, records: [], amends: [changes([first, changed]), restore] });
		await fireEvent.click(within(box).getByRole('button', { name: '知道了' }));
		await settle();
		expect(s.offline.of('c2', 1)?.amends).toEqual([changes([changed]), restore]);
		expect(screen.getByRole('dialog', { name: /這 1 筆沒存進去/ }).textContent).toContain('△');
	});

	it.each(['只剩刪除', '沒有待傳'])('首頁清單原先%s，核對時另一頁記的那一次要另行提示', async (before) => {
		const s = await openedTwo();
		s.view.unmount();
		const pending = { ...unsentOf('c2', '王教練的流程', 1), owner: 1 };
		const ids = ['deleted'];
		const amends = before === '只剩刪除' ? [{ ids, request: { kind: 'deleteRecords' as const, ids } }] : [];
		const store = s.offline.store;
		await store.saveUnsent({ ...pending, records: [], amends });
		const update = store.updateUnsent;
		store.updateUnsent = async (...args) => {
			store.updateUnsent = update;
			await store.saveUnsent({ ...pending, amends });
			return update(...args);
		};
		s.changeRole('c2', lin.email, null);
		render(Page, editorPage(null, { server: s.server, offline: store }).props);
		await settle();
		expect(s.offline.copyIds()).toContain('c2');
		expect(s.offline.of('c2', 1)).toEqual(pending);
		expect(screen.getByRole('dialog', { name: /這 1 筆沒存進去/ }).textContent).toContain('✓');
	});

	it('開著時被收回，只剩刪除但裝置核對失敗，恢復後自動再試並回首頁', async () => {
		const s = home([cloudFlow('c1', '流程1', 'recorder')]);
		await settle();
		await openFromHome('流程1');
		const store = s.offline.store;
		const ids = ['deleted'];
		await store.saveUnsent({ ...unsentOf('c1', '流程1', 0), owner: 1, amends: [{ ids, request: { kind: 'deleteRecords', ids } }] });
		const failing = vi.spyOn(store, 'updateUnsent').mockResolvedValue(false);
		vi.useFakeTimers();
		s.changeRole('c1', lin.email, null);
		await vi.advanceTimersByTimeAsync(0);
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(screen.queryByText(/你已經不能打開/)).toBeNull();
		expect(s.offline.copyIds()).toEqual(['c1']);
		expect(s.offline.of('c1', 1)?.amends).toHaveLength(1);
		failing.mockRestore();
		await vi.advanceTimersByTimeAsync(2500);
		expect(screen.getByRole('alert').textContent).toContain('你已經不能打開「流程1」。');
		expect(s.offline.copyIds()).toEqual([]);
		expect(s.offline.of('c1', 1)).toBeNull();
	});

	it('只剩刪除時說明原因，不開空表，保留獨立的沒存進去清單和別人的紀錄', async () => {
		const s = await openedTwo();
		s.view.unmount();
		const pending = unsentOf('c2', '王教練的流程', 1);
		const dropped = [pending.records[0].row];
		const ids = ['deleted'];
		await s.offline.store.saveUnsent({ ...pending, owner: 1, records: [], dropped, amends: [{ ids, request: { kind: 'deleteRecords', ids } }] });
		await s.offline.store.saveUnsent({ ...pending, owner: 2 });
		s.changeRole('c2', lin.email, null);
		render(Page, editorPage(null, { server: s.server, offline: s.offline.store }).props);
		await settle();

		expect(screen.queryByRole('dialog')).toBeNull();
		expect(screen.getByRole('alert').textContent).toContain('你已經不能打開「王教練的流程」。');
		expect(s.offline.of('c2', 1)).toMatchObject({ records: [], amends: [], dropped });
		expect(s.offline.of('c2', 2)?.records).toEqual(pending.records);
		expect(s.offline.copyIds()).toEqual(['c1']);
	});

	it('逐支確認：本人刪掉的保留舊列名稱與最新記號，另一支被收回的從副本救回原記號', async () => {
		const s = await openedTwo();
		s.view.unmount();
		const first = unsentOf('c1', '流程1', 1);
		const { record, row } = first.records[0];
		record.actionId = 'removed';
		row.action = '舊動作';
		row.who = '舊隊員';
		const changed = { ...record, attempt: { ...record.attempt, marks: { p1: '△' } } };
		first.amends.push({ ids: [row.id], request: { kind: 'changeRecords', attempts: [changed] } });
		await s.offline.store.saveUnsent(first);
		const second = unsentOf('c2', '王教練的流程', 1);
		const original = second.records[0].record;
		const ids = [original.attempt.id];
		await s.offline.store.saveCopy({ ...s.offline.copy('c2')!, records: [{ ...original, by: null, mine: true }] });
		await s.offline.store.saveUnsent({ ...second, records: [], amends: [{ ids, request: { kind: 'restoreRecords', ids } }] });
		s.deleteFlow('c1');
		s.changeRole('c2', lin.email, null);
		render(Page, editorPage(null, { server: s.server, offline: s.offline.store }).props);
		await settle();

		const own = screen.getByRole('dialog', { name: '你（另一個分頁）刪掉了「流程1」，這 1 筆沒存進去' });
		expect(within(own).getAllByRole('cell').map((c) => c.textContent)).toEqual([localDate(), '舊動作', '舊隊員', '△']);
		await fireEvent.click(within(own).getByRole('button', { name: '知道了' }));
		await settle();
		const shared = screen.getByRole('dialog', { name: '擁有者收回了你的權限，這 1 筆沒存進去' });
		expect(shared.textContent).toContain('✓');
		expect(s.offline.copyIds()).toEqual(['c2']);
		await fireEvent.click(within(shared).getByRole('button', { name: '知道了' }));
		await settle();
		expect(s.offline.copyIds()).toEqual([]);
	});

	it('被收回的那支這台還有沒傳的：先擋住列出來，按「知道了」才刪', async () => {
		const s = await openedTwo();
		s.view.unmount();
		await s.offline.store.saveUnsent(unsentOf('c2', '王教練的流程', 2));
		s.changeRole('c2', lin.email, null);
		render(Page, editorPage(null, { server: s.server, offline: s.offline.store }).props);
		await settle();
		const box = screen.getByRole('dialog', { name: '擁有者收回了你的權限，這 2 筆沒存進去' });
		expect(s.offline.copyIds()).toEqual(['c1', 'c2']);
		await fireEvent.click(within(box).getByRole('button', { name: '知道了' }));
		await settle();
		expect(s.offline.copyIds()).toEqual(['c1']);
		expect(s.offline.of('c2', 1)).toBeNull();
		expect(screen.getByRole('alert').textContent).toContain('你已經不能打開「王教練的流程」。');
	});

	it('斷網打開的離線副本，連上後發現被收回：那份刪掉，回首頁', async () => {
		const o = await reloadOffline(await openedTwo());
		await openFromHome('王教練的流程');
		o.changeRole('c2', lin.email, null);
		await network(o, 'online');
		expect(o.page.session.flow).toBeNull();
		expect(o.offline.copyIds()).toEqual(['c1']);
		expect(screen.getByRole('alert').textContent).toContain('你已經不能打開「王教練的流程」。這台留著的那份也刪掉了。');
	});

	it('斷網打開的離線副本，連上後發現被擁有者刪掉了：那份刪掉，回首頁說被刪掉了，不寫「打不開了」', async () => {
		const o = await reloadOffline(await openedTwo());
		await openFromHome('王教練的流程');
		o.deleteFlow('c2');
		await network(o, 'online');
		expect(o.page.session.flow).toBeNull();
		expect(o.offline.copyIds()).toEqual(['c1']);
		expect(screen.getByRole('alert').textContent).toContain('「王教練的流程」被擁有者刪掉了。這台留著的那份也刪掉了。');
		expect(screen.queryByText('這支流程打不開了')).toBeNull();
	});

	it('點開才知道被刪：同批改記號再刪只列救回的那一次，另列只知道識別碼的救回', async () => {
		const s = await openedTwo();
		const pending = unsentOf('c2', '王教練的流程', 2);
		const ids = pending.records.map(({ row }) => row.id);
		const attempts = pending.records.map(({ record }) => ({
			...record, attempt: { ...record.attempt, practice: 'runThrough', marks: { p1: '△' } }
		}));
		const restored = [ids[0], 'unknown'];
		pending.amends = [
			{ ids, request: { kind: 'changeRecords', attempts } },
			{ ids, request: { kind: 'deleteRecords', ids } },
			{ ids: restored, request: { kind: 'restoreRecords', ids: restored } }
		];
		await s.offline.store.saveUnsent(pending);
		s.deleteFlow('c2');
		await openFromHome('王教練的流程');
		const box = screen.getByRole('dialog', { name: '「王教練的流程」被擁有者刪掉了，這 2 筆沒存進去' });
		expect(within(box).getAllByRole('cell').map((c) => c.textContent)).toEqual([
			localDate(), '技巧·Lib', '第 1 組 小美', '△——全上', '—', '—', '—', '—'
		]);
	});

	it('首頁沒重新整理，點擁有者刪掉的那支（410）：從清單拿掉、那份刪掉，最上面黃的說被擁有者刪掉了，不寫「打不開了」（#437 U157）', async () => {
		const s = await openedTwo();
		expect(within(screen.getByRole('list', { name: '分享給我的' })).getByText('離線可開')).toBeTruthy();
		s.deleteFlow('c2');
		await openFromHome('王教練的流程');
		expect(s.page.session.flow).toBeNull();
		expect(screen.getByRole('list', { name: '分享給我的' }).textContent).not.toContain('王教練的流程');
		expect(s.offline.copyIds()).toEqual(['c1']);
		expect(screen.getByRole('alert').textContent).toContain('「王教練的流程」被擁有者刪掉了。這台留著的那份也刪掉了。');
		expect(screen.queryByText('這支流程打不開了')).toBeNull();
	});

	it('點開才知道被刪，沒有副本仍能抄下記錄時存的文字', async () => {
		const s = home([cloudFlow('c2', '王教練的流程', 'recorder')]);
		await settle();
		await s.offline.store.saveUnsent(unsentOf('c2', '王教練的流程', 1));
		s.deleteFlow('c2');
		await openFromHome('王教練的流程');
		const box = screen.getByRole('dialog', { name: '「王教練的流程」被擁有者刪掉了，這 1 筆沒存進去' });
		expect(box.textContent).toContain('第 1 組 小美');
		await fireEvent.click(within(box).getByRole('button', { name: '知道了' }));
		await settle();
		expect(s.offline.of('c2', 1)).toBeNull();
	});

	it('沒有離線副本的也一樣：從清單拿掉，黃的說被擁有者刪掉了（#437 U157）', async () => {
		const s = home([cloudFlow('c1', '流程1'), cloudFlow('c2', '王教練的流程', 'recorder')]);
		await settle();
		s.deleteFlow('c2');
		await openFromHome('王教練的流程');
		expect(s.page.session.flow).toBeNull();
		expect(screen.getByRole('list', { name: '分享給我的' }).textContent).not.toContain('王教練的流程');
		expect(screen.getByRole('list', { name: '我的流程' }).textContent).toContain('流程1');
		expect(screen.getByRole('alert').textContent!.trim()).toBe('「王教練的流程」被擁有者刪掉了。');
		expect(screen.queryByText('這支流程打不開了')).toBeNull();
	});
});

describe('自己在另一個分頁、另一台裝置刪的（#436 U145）', () => {
	it('首頁沒重新整理，點自己在別處刪掉的那支：黃的說你（另一個分頁）刪掉了，不說被擁有者', async () => {
		const s = home([cloudFlow('c1', '流程1'), cloudFlow('c2', '王教練的流程', 'recorder')]);
		await settle();
		s.deleteFlow('c1');
		await openFromHome('流程1');
		expect(s.page.session.flow).toBeNull();
		expect(screen.getByRole('alert').textContent!.trim()).toBe('你（另一個分頁）刪掉了「流程1」。');
	});
});

describe('記的人刪除帳號了（#369）：這台的離線副本下次連上就不寫他的名字', () => {
	const huang = { email: 'huang@example.com', name: '黃教練', isAdmin: false, password: pw };

	/** 王教練的流程，林教練是記錄者；黃教練在上面記過一次。林教練打開過（這台留一份），回首頁。 */
	async function openedWithHuangsRecord() {
		const flow = cloudFlow('c2', '王教練的流程', 'recorder');
		const record: StoredAttempt = { actionId: 'x1', attempt: { id: 'thuang0000001', date: '2026-11-06', who: 'g1', practice: 'drill', whole: true, marks: { p1: '✓' } } };
		flow.records = [{ ...record, by: huang.email }];
		const s = home([flow], fakeOfflineStore(), fakeServer({ users: [lin, wang, huang], signedIn: lin.email, flows: [flow] }));
		await settle();
		await openFromHome('王教練的流程');
		await goHome();
		expect(s.offline.copy('c2')!.records.map((r) => r.by)).toEqual(['黃教練']);
		return s;
	}

	/** 管理員刪掉黃教練（伺服器上他記的紀錄不寫是誰）。 */
	function deleteHuang(s: { state: { users: { email: string }[]; flows: FakeCloudFlow[] } }) {
		s.state.users = s.state.users.filter((u) => u.email !== huang.email);
		for (const r of s.state.flows[0].records ?? []) delete r.by;
	}

	it('斷網打開的離線副本還寫他；連上網路換成最新的，那份重存成沒有名字', async () => {
		const o = await reloadOffline(await openedWithHuangsRecord());
		deleteHuang(o);
		await openFromHome('王教練的流程');
		expect(o.offline.copy('c2')!.records.map((r) => r.by)).toEqual(['黃教練']);
		await network(o, 'online');
		expect(o.offline.copy('c2')!.records.map((r) => [(r.attempt as { id: string }).id, r.by])).toEqual([['thuang0000001', null]]);
	});

	it('刪的時候正開著：流程有變動時重存的那份還寫他（名字記在開著的畫面裡），下次打開才沒有名字', async () => {
		const s = await openedWithHuangsRecord();
		await openFromHome('王教練的流程');
		deleteHuang(s);
		vi.useFakeTimers();
		s.joinAs('c2', wang.email).step({ name: 'renameFlow', args: ['全國賽'] });
		await vi.advanceTimersByTimeAsync(1100);
		vi.useRealTimers();
		await settle();
		const copy = s.offline.copy('c2')!;
		expect(copy.name).toBe('全國賽');
		expect(copy.records.map((r) => r.by)).toEqual(['黃教練']);
		await goHome();
		await openFromHome('全國賽');
		expect(s.offline.copy('c2')!.records.map((r) => r.by)).toEqual([null]);
	});

	it('有網路時打開：那份馬上重存成沒有名字，紀錄還在', async () => {
		const s = await openedWithHuangsRecord();
		deleteHuang(s);
		await openFromHome('王教練的流程');
		expect(s.offline.copy('c2')!.records.map((r) => [(r.attempt as { id: string }).id, r.by])).toEqual([['thuang0000001', null]]);
	});
});
