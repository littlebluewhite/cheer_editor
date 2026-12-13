// 點分享連結打開 App（萬用連結）：殼收著連結的那串字、網頁拿來照分享連結的規則打開（沒權限只能看）；
// 點連結打開 App 時開那條連結，不開上次那支。說的話：bridge-scenarios/current/openLink.json。
import { describe, expect, it, vi } from 'vitest';
import { appShell } from '#lib/app-shell.js';
import { scenarioShell } from '#lib/scenario-shell.js';
import { createFlow, readFlowFile, writeFlowFile } from '#lib/core';
import type { Shell } from '#lib/host.js';
import type { ServerAdapter } from '#lib/server-api.js';
import { OPEN_LINK_FEATURE } from '#lib/shell-open-link.js';
import { cloudEditor, fakeDraftStore, fakeHost, fakeServer, fakeSettings, flush, testEditor, type FakeCloudFlow } from '#lib/test-fakes.js';
import { flowOf, libSample } from '#lib/test-flows.js';

/** 王教練開了分享連結 share-1 的「測試」。 */
const wangsFlow: FakeCloudFlow = {
	id: 'c9',
	owner: 'wang@example.com',
	flow: libSample(),
	updatedAt: new Date(2026, 10, 6).toISOString(),
	link: 'share-1'
};
const linkServer = () => fakeServer({ flows: [structuredClone(wangsFlow)] }).server;

/** 會接分享連結（也會存小設定）的殼：手上收著 held 那條連結，拿一次就沒了；hand() 是殼說 linkOpened。 */
function linkingShell(held: string | null, features = [OPEN_LINK_FEATURE, 'settings']) {
	let listener: (() => void) | null = null;
	const shell: Shell = {
		inApp: true,
		can: (feature) => features.includes(feature),
		async send(name) {
			if (name !== 'takeOpenedLink') throw new Error('unknown');
			const r = held;
			held = null;
			return r;
		},
		on(name, fn) {
			if (name !== 'linkOpened') return () => {};
			listener = () => fn(null);
			return () => (listener = null);
		}
	};
	return {
		shell,
		hand(token: string) {
			held = token;
			listener?.();
		}
	};
}

/** 讀分享連結先卡住（讀流程要一下子）：release() 才讀；stop() 之後點的不再卡。 */
function slowLinks(server: ServerAdapter) {
	const read = server.linkedFlow.bind(server);
	const held = Promise.withResolvers<void>();
	let holding = true;
	server.linkedFlow = async (token) => {
		if (holding) await held.promise;
		return read(token);
	};
	return {
		release: () => held.resolve(),
		stop: () => (holding = false)
	};
}

function draftNames(drafts: ReturnType<typeof fakeDraftStore>) {
	return [...drafts.all.values()].map((d) => {
		const r = readFlowFile(d.bytes);
		return r.kind === 'ok' ? r.flow.name : '';
	});
}

describe('點分享連結打開 App', () => {
	it('App 開著：殼說一聲，網頁拿那條連結打開，只能看（照情境）', async () => {
		const fake = scenarioShell('openLink.json', 'App 開著時點分享連結：殼說一聲，網頁拿那條連結打開');
		fakeHost({ shell: appShell(fake.bridge) });
		const { editor, session } = testEditor(null, { server: linkServer() });
		const disconnect = editor.file.connect();
		await flush();
		expect(session.flow).toBeNull();
		fake.say();
		await flush();
		await flush();
		expect(session.flow?.name).toBe('測試');
		expect(editor.file.source.kind).toBe('link');
		expect(session.readOnly).toBe('你只能看這支流程');
		disconnect();
		fake.done();
	});

	it('點連結打開 App：開那條連結；重新載入（拿過了）不會又打開（照情境）', async () => {
		const fake = scenarioShell('openLink.json', '點分享連結打開 App：網頁一開始先拿那條連結；拿過就沒了，重新載入不會又打開');
		fakeHost({ shell: appShell(fake.bridge) });
		const server = linkServer();
		const first = testEditor(null, { server });
		let disconnect = first.editor.file.connect();
		await flush();
		await flush();
		expect(first.session.flow?.name).toBe('測試');
		disconnect();
		const again = testEditor(null, { server });
		disconnect = again.editor.file.connect();
		await flush();
		expect(again.session.flow).toBeNull();
		disconnect();
		fake.done();
	});

	it('點連結打開 App、記著上次那支：開那條連結，不開上次那支', async () => {
		const drafts = fakeDraftStore();
		await drafts.store.save('n1', writeFlowFile(flowOf(createFlow({ name: '練習', field: { strips: 9, layout: 'vertical' } })), {}));
		const { settings } = fakeSettings({ 'cheer-editor:lastFlow': 'n1' });
		const { shell } = linkingShell('share-1');
		fakeHost({ shell, settings });
		const { editor, session } = testEditor(null, { draftStore: drafts.store, server: linkServer() });
		const disconnect = editor.file.connect();
		await flush();
		await flush();
		expect(session.flow?.name).toBe('測試');
		expect(editor.file.reopening).toBe(false);
		expect(drafts.all.has('n1')).toBe(true);
		disconnect();
	});

	it('連結關掉了：首頁說打不開', async () => {
		const { shell } = linkingShell('share-old');
		fakeHost({ shell, settings: fakeSettings().settings });
		const { editor, session } = testEditor(null, { server: linkServer() });
		const disconnect = editor.file.connect();
		await flush();
		await flush();
		expect(session.flow).toBeNull();
		expect(editor.file.openError).not.toBe('');
		disconnect();
	});

	it('開著別支時連結關掉了：留在原本那支，提示說打不開（不是悄悄沒反應）', async () => {
		const { shell, hand } = linkingShell(null);
		fakeHost({ shell, settings: fakeSettings().settings });
		const { editor, session } = testEditor(null, { server: linkServer() });
		const disconnect = editor.file.connect();
		await flush();
		editor.file.create(flowOf(createFlow({ name: '練習', field: { strips: 9, layout: 'vertical' } })));
		hand('share-old');
		await flush();
		await flush();
		expect(session.flow?.name).toBe('練習');
		expect(session.notice).not.toBe('');
		expect(editor.file.openError).toBe('');
		disconnect();
	});

	it('開著雲端流程、還有沒送到的步：不換，說送到了再點一次；沒送到的步不丟', async () => {
		const { shell, hand } = linkingShell(null);
		fakeHost({ shell, settings: fakeSettings().settings });
		const s = await cloudEditor({ link: 'share-1' });
		const disconnect = s.editor.file.connect();
		await flush();
		s.state.holdRoom = true;
		s.session.ask.send({ name: 'renameFlow', args: ['區賽'] });
		expect(s.editor.file.cloud!.unsent).toBe(1);
		hand('share-1');
		await flush();
		await flush();
		expect(s.session.flow!.name).toBe('區賽');
		expect(s.editor.file.cloud!.unsent).toBe(1);
		expect(s.session.notice).toBe('還有 1 步沒送到雲端：送到了再點一次分享連結');
		disconnect();
	});

	it('開著別支雲端流程（都送到了）：直接換過去，舊的房間關掉', async () => {
		const { shell, hand } = linkingShell(null);
		fakeHost({ shell, settings: fakeSettings().settings });
		const s = await cloudEditor();
		s.state.flows.push(structuredClone(wangsFlow));
		const close = vi.spyOn(s.room, 'close');
		const disconnect = s.editor.file.connect();
		await flush();
		hand('share-1');
		await flush();
		await flush();
		expect(s.editor.file.source).toEqual({ kind: 'link', id: 'c9', openedAt: expect.any(Number) });
		expect(close).toHaveBeenCalled();
		disconnect();
	});

	it('點自己有權限、正開著的那支的連結：照自己的權限開著，只有一個房間', async () => {
		const { shell, hand } = linkingShell(null);
		fakeHost({ shell, settings: fakeSettings().settings });
		const s = await cloudEditor({ link: 'share-1' });
		const close = vi.spyOn(s.room, 'close');
		const openRoom = vi.spyOn(s.server, 'openRoom');
		const disconnect = s.editor.file.connect();
		await flush();
		hand('share-1');
		await flush();
		await flush();
		expect(s.editor.file.source.kind).not.toBe('link');
		expect(s.editor.file.cloud).not.toBeNull();
		expect(openRoom.mock.calls.length - close.mock.calls.length).toBe(0);
		disconnect();
	});

	it.each([false, true])('草稿寫入失敗：保留原流程並提示，不切到分享連結（有權限 %s）', async (owner) => {
		const { shell, hand } = linkingShell(null);
		fakeHost({ shell, settings: fakeSettings().settings });
		const { store } = fakeDraftStore();
		store.save = async () => { throw new Error('full'); };
		const { server } = fakeServer({
			users: [{ email: wangsFlow.owner, name: '王教練', isAdmin: false, password: 'pw' }],
			signedIn: owner ? wangsFlow.owner : null,
			flows: [structuredClone(wangsFlow)]
		});
		const { editor, session } = testEditor(null, { draftStore: store, server });
		const disconnect = editor.file.connect();
		await flush();
		editor.file.create(flowOf(createFlow({ name: '練習', field: { strips: 9, layout: 'vertical' } })));
		hand('share-1');
		await flush();
		await flush();
		expect(session.flow?.name).toBe('練習');
		expect(session.notice).toContain('存不進草稿');
		disconnect();
	});

	it('點連結時剛改的名字還沒進草稿（不到 1 秒）：換過去前先存，草稿是改過的', async () => {
		const { shell, hand } = linkingShell(null);
		fakeHost({ shell, settings: fakeSettings().settings });
		const drafts = fakeDraftStore();
		const { editor, session } = testEditor(null, { draftStore: drafts.store, server: linkServer() });
		const disconnect = editor.file.connect();
		await flush();
		editor.file.create(flowOf(createFlow({ name: '練習', field: { strips: 9, layout: 'vertical' } })));
		await flush();
		session.ask.send({ name: 'renameFlow', args: ['區賽'] });
		hand('share-1');
		await flush();
		await flush();
		expect(session.flow?.name).toBe('測試');
		expect(draftNames(drafts)).toContain('區賽');
		disconnect();
	});

	it('點連結打開 App、讀連結時在首頁建了一支：換過去前先存，草稿裡有它', async () => {
		const { shell } = linkingShell('share-1');
		fakeHost({ shell, settings: fakeSettings().settings });
		const drafts = fakeDraftStore();
		const server = linkServer();
		const slow = slowLinks(server);
		const { editor, session } = testEditor(null, { draftStore: drafts.store, server });
		const disconnect = editor.file.connect();
		await flush();
		editor.file.create(flowOf(createFlow({ name: '練習', field: { strips: 9, layout: 'vertical' } })));
		slow.release();
		await flush();
		await flush();
		expect(session.flow?.name).toBe('測試');
		expect(draftNames(drafts)).toContain('練習');
		disconnect();
	});

	it('讀連結時雲端流程又多了沒送到的步：不換，沒送到的步不丟', async () => {
		const { shell, hand } = linkingShell(null);
		fakeHost({ shell, settings: fakeSettings().settings });
		const s = await cloudEditor();
		s.state.flows.push(structuredClone(wangsFlow));
		const slow = slowLinks(s.server);
		const disconnect = s.editor.file.connect();
		await flush();
		hand('share-1');
		await flush();
		s.state.holdRoom = true;
		s.session.ask.send({ name: 'renameFlow', args: ['區賽'] });
		slow.release();
		await flush();
		await flush();
		expect(s.editor.file.source.kind).toBe('cloud');
		expect(s.editor.file.cloud!.unsent).toBe(1);
		expect(s.session.notice).toBe('還有 1 步沒送到雲端：送到了再點一次分享連結');
		disconnect();
	});

	it('讀連結時全上表改了格子：先問，答應丟掉才換', async () => {
		const { shell, hand } = linkingShell(null);
		fakeHost({ shell, settings: fakeSettings().settings });
		const server = linkServer();
		const slow = slowLinks(server);
		const { editor, session } = testEditor(null, { server });
		const disconnect = editor.file.connect();
		await flush();
		editor.file.create(flowOf(createFlow({ name: '練習', field: { strips: 9, layout: 'vertical' } })));
		hand('share-1');
		await flush();
		let go: (() => void) | null = null;
		session.practiceLeave = (then) => (go = then);
		slow.release();
		await flush();
		await flush();
		expect(session.flow?.name).toBe('練習');
		expect(go).not.toBeNull();
		session.practiceLeave = null;
		go!();
		await flush();
		await flush();
		expect(session.flow?.name).toBe('測試');
		disconnect();
	});

	it('答應丟掉全上表後先點的那條讀到打不開、已經開了後點的：不說先點那條打不開', async () => {
		const { shell, hand } = linkingShell(null);
		fakeHost({ shell, settings: fakeSettings().settings });
		const server = linkServer();
		const { editor, session } = testEditor(null, { server });
		const disconnect = editor.file.connect();
		await flush();
		editor.file.create(flowOf(createFlow({ name: '練習', field: { strips: 9, layout: 'vertical' } })));
		let go: (() => void) | null = null;
		session.practiceLeave = (then) => (go = then);
		hand('share-old');
		await flush();
		session.practiceLeave = null;
		const slow = slowLinks(server);
		go!();
		await flush();
		slow.stop();
		hand('share-1');
		await flush();
		await flush();
		expect(session.flow?.name).toBe('測試');
		const said = session.notice;
		slow.release();
		await flush();
		await flush();
		expect(session.flow?.name).toBe('測試');
		expect(session.notice).toBe(said);
		expect(editor.file.openError).toBe('');
		disconnect();
	});

	it('回首頁後新連結打不開：舊連結讀完不清掉新錯誤', async () => {
		const { shell, hand } = linkingShell(null);
		fakeHost({ shell, settings: fakeSettings().settings });
		const server = linkServer();
		const { editor, session } = testEditor(null, { server });
		const disconnect = editor.file.connect();
		await flush();
		editor.file.create(flowOf(createFlow({ name: '練習', field: { strips: 9, layout: 'vertical' } })));
		let go: (() => void) | null = null;
		session.practiceLeave = (then) => (go = then);
		hand('share-old');
		await flush();
		session.practiceLeave = null;
		const slow = slowLinks(server);
		go!();
		await flush();
		slow.stop();
		editor.file.leaveToHome();
		await flush();
		hand('share-dead');
		await flush();
		expect(session.flow).toBeNull();
		const error = editor.file.openError;
		expect(error).not.toBe('');
		slow.release();
		await flush();
		expect(editor.file.openError).toBe(error);
		disconnect();
	});

	it('答應丟掉全上表後先點的那條還在讀、又點了別條：開的是後點的那條', async () => {
		const { shell, hand } = linkingShell(null);
		fakeHost({ shell, settings: fakeSettings().settings });
		const later: FakeCloudFlow = {
			...structuredClone(wangsFlow),
			id: 'c8',
			flow: flowOf(createFlow({ name: '區賽', field: { strips: 9, layout: 'vertical' } })),
			link: 'share-2'
		};
		const server = fakeServer({ flows: [structuredClone(wangsFlow), later] }).server;
		const { editor, session } = testEditor(null, { server });
		const disconnect = editor.file.connect();
		await flush();
		editor.file.create(flowOf(createFlow({ name: '練習', field: { strips: 9, layout: 'vertical' } })));
		let go: (() => void) | null = null;
		session.practiceLeave = (then) => (go = then);
		hand('share-1');
		await flush();
		session.practiceLeave = null;
		const slow = slowLinks(server);
		go!();
		await flush();
		slow.stop();
		hand('share-2');
		await flush();
		await flush();
		expect(session.flow?.name).toBe('區賽');
		slow.release();
		await flush();
		await flush();
		expect(session.flow?.name).toBe('區賽');
		disconnect();
	});

	it('全上表改過格子還開著：先問，答應丟掉才換', async () => {
		const { shell, hand } = linkingShell(null);
		fakeHost({ shell, settings: fakeSettings().settings });
		const { editor, session } = testEditor(null, { server: linkServer() });
		const disconnect = editor.file.connect();
		await flush();
		editor.file.create(flowOf(createFlow({ name: '練習', field: { strips: 9, layout: 'vertical' } })));
		let go: (() => void) | null = null;
		session.practiceLeave = (then) => (go = then);
		hand('share-1');
		await flush();
		await flush();
		expect(session.flow?.name).toBe('練習');
		expect(go).not.toBeNull();
		session.practiceLeave = null;
		go!();
		await flush();
		await flush();
		expect(session.flow?.name).toBe('測試');
		disconnect();
	});

	it('殼不會（舊殼、網頁版）：不問殼', async () => {
		const { shell } = linkingShell('share-1', ['settings']);
		fakeHost({ shell, settings: fakeSettings().settings });
		const { editor, session } = testEditor(null, { server: linkServer() });
		const disconnect = editor.file.connect();
		await flush();
		await flush();
		expect(session.flow).toBeNull();
		disconnect();
	});
});
