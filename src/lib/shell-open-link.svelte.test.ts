// 點分享連結打開 App（萬用連結）：殼收著連結的那串字、網頁拿來照分享連結的規則打開（沒權限只能看）；
// 點連結打開 App 時開那條連結，不開上次那支。說的話：bridge-scenarios/current/openLink.json。
import { describe, expect, it, vi } from 'vitest';
import { appShell } from '#lib/app-shell.js';
import { scenarioShell } from '#lib/scenario-shell.js';
import { createFlow, writeFlowFile } from '#lib/core';
import type { Shell } from '#lib/host.js';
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
			if (name === 'linkOpened') listener = () => fn(null);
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
		fakeHost({ shell });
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
		fakeHost({ shell });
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
		fakeHost({ shell });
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
		fakeHost({ shell });
		const s = await cloudEditor();
		s.state.flows.push(structuredClone(wangsFlow));
		const close = vi.spyOn(s.room, 'close');
		const disconnect = s.editor.file.connect();
		await flush();
		hand('share-1');
		await flush();
		await flush();
		expect(s.editor.file.source).toEqual({ kind: 'link', id: 'c9' });
		expect(close).toHaveBeenCalled();
		disconnect();
	});

	it('點自己有權限、正開著的那支的連結：照自己的權限開著，只有一個房間', async () => {
		const { shell, hand } = linkingShell(null);
		fakeHost({ shell });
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
		expect(openRoom.mock.calls.length - close.mock.calls.length).toBeLessThanOrEqual(1);
		disconnect();
	});

	it('全上表改過格子還開著：先問，答應丟掉才換', async () => {
		const { shell, hand } = linkingShell(null);
		fakeHost({ shell });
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
		fakeHost({ shell });
		const { editor, session } = testEditor(null, { server: linkServer() });
		const disconnect = editor.file.connect();
		await flush();
		await flush();
		expect(session.flow).toBeNull();
		disconnect();
	});
});
