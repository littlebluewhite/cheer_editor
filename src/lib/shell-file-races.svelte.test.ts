// App 裡打開、存流程檔撞在一起時（#384、#385 審查）：存檔還沒好就換了流程、兩個檔一前一後交來、
// 交檔時欄位裡還有沒送出的字、選檔畫面按取消後又從「檔案」交檔、殼讀不到交來的檔、電腦上救回草稿後存檔。
import { describe, expect, it } from 'vitest';
import { createFlow, readFlowFile, renameFlow, writeFlowFile } from '#lib/core';
import type { SaveOutcome } from '#lib/file/save.js';
import type { Shell } from '#lib/host.js';
import { OPEN_FILE_FEATURE } from '#lib/shell-open-file.js';
import { audioFlow, cloudEditor, fakeDecode, fakeDraftStore, fakeHost, fakePendingInput, fakeSaver, fakeSettings, flush, testEditor } from '#lib/test-fakes.js';
import { flowOf } from '#lib/test-flows.js';

const contest = () => flowOf(createFlow({ name: '全國賽', field: { strips: 9, layout: 'vertical' } }));
const practice = () => flowOf(createFlow({ name: '練習', field: { strips: 9, layout: 'vertical' } }));

/** 等著的結果：resolve 了才回。 */
function later<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((r) => (resolve = r));
	return { promise, resolve };
}

/** 會交檔（也會存小設定）的殼：held 是收著的檔；hand() 是「檔案」又交來一個、殼說 fileOpened；broken 時讀不到檔（拿的時候出錯）。 */
function handShell(handed: { name: string; bytes: Uint8Array; target?: string } | null = null, init: { broken?: boolean } = {}) {
	let held = handed;
	const listeners = new Set<() => void>();
	const shell: Shell = {
		inApp: true,
		can: (feature) => [OPEN_FILE_FEATURE, 'settings'].includes(feature),
		async send(name) {
			if (name !== 'takeOpenedFile') throw new Error('unknown');
			if (init.broken && held) {
				held = null;
				throw new Error('read failed');
			}
			const r = held && { ...held, bytes: held.bytes.toBase64() };
			held = null;
			return r;
		},
		on(name, fn) {
			if (name !== 'fileOpened') return () => {};
			const l = () => fn(null);
			listeners.add(l);
			return () => listeners.delete(l);
		}
	};
	return {
		shell,
		hand(file: NonNullable<typeof handed>) {
			held = file;
			for (const l of listeners) l();
		}
	};
}

/** 等幾輪（開檔一路上的 await）。 */
async function settle(n = 6) {
	for (let i = 0; i < n; i++) await flush();
}

/** 草稿裡放一份「這個檔改過沒存」的：開那個檔、改名、切到背景存草稿。回傳那份草稿的 id。 */
async function changedDraftOf(drafts: ReturnType<typeof fakeDraftStore>, file: { name: string; bytes: Uint8Array }, rename: string) {
	const before = new Set(drafts.all.keys());
	const { editor, session } = testEditor(null, { draftStore: drafts.store });
	const disconnect = editor.file.connect();
	await settle();
	await editor.file.open(new File([file.bytes.slice()], file.name));
	session.change(flowOf(renameFlow(session.flow!, rename)));
	editor.file.pageHidden();
	await settle();
	disconnect();
	return [...drafts.all.keys()].find((id) => !before.has(id))!;
}

describe('存檔還沒好就換了流程（#385）', () => {
	it('存好時不丟換上來那支的草稿、不把它算成沒存', async () => {
		const pending = later<SaveOutcome>();
		const drafts = fakeDraftStore();
		fakeHost({ settings: fakeSettings().settings });
		const { editor, session } = testEditor(null, { draftStore: drafts.store, createSaver: () => ({ save: () => pending.promise }) });
		const disconnect = editor.file.connect();
		await settle();
		editor.file.create(contest());
		const saving = editor.file.save();
		const opening = editor.file.open(new File([writeFlowFile(practice(), {}).slice()], '練習.cheer'));
		await settle();
		if (editor.file.askingToOpen) await editor.file.answer('discard');
		await opening;
		await settle();
		expect(session.flow?.name).toBe('練習');
		const kept = [...drafts.all.keys()];
		pending.resolve('saved');
		await saving;
		await settle();
		expect(session.flow?.name).toBe('練習');
		expect(session.unsaved).toBe(false);
		for (const id of kept) expect(drafts.all.has(id)).toBe(true);
		disconnect();
	});
});

describe('兩個檔一前一後交來（#384）', () => {
	it.each(['成功', '失敗'])('答應丟掉格子後第一個檔解碼%s，最後仍開第二個檔、存回它的原檔和草稿（#470）', async (result) => {
		const decoding = later<void>();
		const drafts = fakeDraftStore();
		const first = fakeSaver();
		const second = fakeSaver();
		const { shell, hand } = handShell();
		fakeHost({ shell });
		const { editor, session } = testEditor(null, {
			draftStore: drafts.store,
			createSaver: (target) => target === 'b' ? second.saver : first.saver,
			decode: async () => {
				await decoding.promise;
				if (result === '失敗') throw new Error('cannot decode');
				return fakeDecode();
			}
		});
		const disconnect = editor.file.connect();
		await settle();
		editor.file.create(practice());
		const asked: (() => void)[] = [];
		session.practiceLeave = (go) => void asked.push(go);
		hand({ name: '練習用.cheer', target: 'a', bytes: writeFlowFile(audioFlow(), { a1: new Uint8Array([7]) }) });
		await settle();
		asked[0]();
		await settle();
		session.practiceLeave = null;
		hand({ name: '全國賽.cheer', target: 'b', bytes: writeFlowFile(contest(), {}) });
		await settle();
		expect(session.flow?.name).toBe('練習');
		expect(editor.file.openingShellItem).toBe(true);
		decoding.resolve();
		await settle();
		expect(session.flow?.name).toBe('全國賽');
		expect(asked).toHaveLength(1);
		expect(editor.file.openingShellItem).toBe(false);
		session.change(flowOf(renameFlow(session.flow!, '全國賽改')));
		await editor.file.save();
		await settle();
		expect(first.saves).toHaveLength(0);
		const saved = readFlowFile(second.saves[0]);
		expect(saved.kind === 'ok' && saved.flow.name).toBe('全國賽改');
		expect(drafts.latest()).toEqual(second.saves[0]);
		disconnect();
	});

	it('App 打開時第一個檔還在問草稿、又交來第二個：問完都開得了，之後照常存草稿', async () => {
		const drafts = fakeDraftStore();
		const a = { name: '全國賽.cheer', bytes: writeFlowFile(contest(), {}) };
		const b = { name: '練習.cheer', bytes: writeFlowFile(practice(), {}) };
		await changedDraftOf(drafts, a, '全國賽改');
		const idB = await changedDraftOf(drafts, b, '練習改');
		const { shell, hand } = handShell(a);
		fakeHost({ shell, settings: fakeSettings().settings });
		const { editor, session } = testEditor(null, { draftStore: drafts.store });
		const disconnect = editor.file.connect();
		await settle();
		expect(editor.file.draftAsk).not.toBeNull();
		hand(b);
		await settle();
		for (let i = 0; i < 4 && editor.file.draftAsk; i++) {
			editor.file.answerDraft('file');
			await settle();
		}
		expect(session.flow?.name).toBe('練習');
		session.change(flowOf(renameFlow(session.flow!, '練習三')));
		editor.file.pageHidden();
		await settle();
		const r = readFlowFile(drafts.all.get(idB)!.bytes);
		expect(r.kind === 'ok' && r.flow.name).toBe('練習三');
		disconnect();
	});

	it('App 打開時正在回上次那支、還沒開好就交來一個檔：開交來的那個，上次那支不蓋過它', async () => {
		const drafts = fakeDraftStore();
		await drafts.store.save('n1', writeFlowFile(practice(), {}));
		const slow = later<void>();
		const store = { ...drafts.store, load: async (id: string) => (id === 'n1' && (await slow.promise), drafts.store.load(id)) };
		const { shell, hand } = handShell();
		fakeHost({ shell, settings: fakeSettings({ 'cheer-editor:lastFlow': 'n1' }).settings });
		const { editor, session } = testEditor(null, { draftStore: store });
		const disconnect = editor.file.connect();
		await settle();
		hand({ name: '全國賽.cheer', bytes: writeFlowFile(contest(), {}) });
		await settle();
		slow.resolve();
		await settle();
		// 回上次那支是救回草稿（還算沒存）：交來的檔照「開別支」先問
		expect(editor.file.askingToOpen).toBe(true);
		await editor.file.answer('discard');
		await settle();
		expect(session.flow?.name).toBe('全國賽');
		disconnect();
	});
});

describe('還在問「丟掉修改」時又交來一個檔（#384 審查）', () => {
	it('第一個檔還在問：第二個等它問完才問，第一個按取消後第二個照樣問、丟掉才開', async () => {
		const { shell, hand } = handShell();
		fakeHost({ shell });
		const { editor, session } = testEditor(null, { createSaver: () => fakeSaver('cancelled').saver });
		const disconnect = editor.file.connect();
		await settle();
		editor.file.create(practice());
		session.change(flowOf(renameFlow(session.flow!, '練習二')));
		hand({ name: '全國賽.cheer', bytes: writeFlowFile(contest(), {}) });
		await settle();
		expect(editor.file.askingToOpen).toBe(true);
		hand({ name: '區賽.cheer', bytes: writeFlowFile(flowOf(createFlow({ name: '區賽', field: { strips: 9, layout: 'vertical' } })), {}) });
		await settle();
		await editor.file.answer('save');
		await settle();
		expect(editor.file.askingToOpen).toBe(true);
		expect(editor.file.openingShellItem).toBe(true);
		await editor.file.answer('cancel');
		await settle();
		expect(session.flow?.name).toBe('練習二');
		expect(editor.file.askingToOpen).toBe(true);
		await editor.file.answer('discard');
		await settle();
		expect(session.flow?.name).toBe('區賽');
		disconnect();
	});
});

describe('交檔時還有沒存的東西（#384）', () => {
	it('欄位裡打了還沒送出的字：先送出、照「開別支」先問，不悄悄丟掉', async () => {
		const { shell, hand } = handShell();
		fakeHost({ shell });
		const pendingInput = fakePendingInput();
		const { editor, session } = testEditor(null, { pendingInput });
		const disconnect = editor.file.connect();
		await settle();
		await editor.file.open(new File([writeFlowFile(practice(), {}).slice()], '練習.cheer'));
		expect(session.unsaved).toBe(false);
		pendingInput.pending = true;
		pendingInput.onflush = () => session.change(flowOf(renameFlow(session.flow!, '練習二')));
		hand({ name: '全國賽.cheer', bytes: writeFlowFile(contest(), {}) });
		await settle();
		expect(editor.file.askingToOpen).toBe(true);
		expect(session.flow?.name).toBe('練習二');
		disconnect();
	});

	it('全上表改過格子還開著：跟切頁一樣先問，丟掉才開；按取消不開', async () => {
		const { shell, hand } = handShell();
		fakeHost({ shell });
		const { editor, session } = testEditor(null);
		const disconnect = editor.file.connect();
		await settle();
		await editor.file.open(new File([writeFlowFile(practice(), {}).slice()], '練習.cheer'));
		session.change(flowOf(renameFlow(session.flow!, '練習二')));
		const asked: { go: () => void; stay: () => void }[] = [];
		session.practiceLeave = (go, stay) => void asked.push({ go, stay: stay! });
		hand({ name: '練習用.cheer', bytes: writeFlowFile(audioFlow(), {}) });
		await settle();
		hand({ name: '全國賽.cheer', bytes: writeFlowFile(contest(), {}) });
		await settle();
		expect(asked).toHaveLength(1);
		expect(editor.file.openingShellItem).toBe(true);
		expect(editor.file.asking).toBe(false);
		asked[0].stay();
		await settle();
		expect(asked).toHaveLength(2);
		asked[0].go();
		await settle();
		expect(session.flow?.name).toBe('練習二');
		expect(editor.file.asking).toBe(false);
		asked[1].go();
		await settle();
		expect(editor.file.askingToOpen).toBe(true);
		await editor.file.answer('discard');
		await settle();
		expect(session.flow?.name).toBe('全國賽');
		expect(editor.file.openingShellItem).toBe(false);
		disconnect();
	});

	it('已經換到別支流程，先前的丟掉格子回答不能再開舊檔', async () => {
		const { shell, hand } = handShell();
		fakeHost({ shell });
		const { editor, session } = testEditor(null);
		const disconnect = editor.file.connect();
		await settle();
		editor.file.create(practice());
		let discard!: () => void;
		session.practiceLeave = (go) => void (discard = go);
		hand({ name: '全國賽.cheer', bytes: writeFlowFile(contest(), {}) });
		await settle();
		session.practiceLeave = null;
		editor.file.create(audioFlow());
		discard();
		await settle();
		expect(session.flow?.name).toBe('練習用');
		expect(editor.file.openingShellItem).toBe(false);
		disconnect();
	});

	it('全上表沒改過、交來的檔還在解碼時改了格子：換流程前再問一次，丟掉才開', async () => {
		const decoding = later<void>();
		const { shell, hand } = handShell();
		fakeHost({ shell });
		const { editor, session } = testEditor(null, {
			decode: async () => {
				await decoding.promise;
				throw new Error('cannot decode');
			}
		});
		const disconnect = editor.file.connect();
		await settle();
		await editor.file.open(new File([writeFlowFile(practice(), {}).slice()], '練習.cheer'));
		hand({ name: '練習用.cheer', bytes: writeFlowFile(audioFlow(), { a1: new Uint8Array([7, 7]) }) });
		await settle();
		const asked: (() => void)[] = [];
		session.practiceLeave = (go) => void asked.push(go);
		decoding.resolve();
		await settle();
		expect(asked).toHaveLength(1);
		expect(session.flow?.name).toBe('練習');
		asked[0]();
		await settle();
		expect(asked).toHaveLength(1);
		expect(session.flow?.name).toBe(audioFlow().name);
		expect(session.notice).toContain('有音樂檔讀不出來');
		disconnect();
	});

	it('丟掉一張全上表後接續開檔、解碼時又開了另一張改了格子：那張也先問', async () => {
		const decoding = later<void>();
		const { shell, hand } = handShell();
		fakeHost({ shell });
		const { editor, session } = testEditor(null, {
			decode: async () => {
				await decoding.promise;
				throw new Error('cannot decode');
			}
		});
		const disconnect = editor.file.connect();
		await settle();
		await editor.file.open(new File([writeFlowFile(practice(), {}).slice()], '練習.cheer'));
		const first: (() => void)[] = [];
		session.practiceLeave = (go) => void first.push(go);
		hand({ name: '練習用.cheer', bytes: writeFlowFile(audioFlow(), { a1: new Uint8Array([7, 7]) }) });
		await settle();
		session.practiceLeave = null;
		first[0]();
		await settle();
		const second: (() => void)[] = [];
		session.practiceLeave = (go) => void second.push(go);
		decoding.resolve();
		await settle();
		expect(second).toHaveLength(1);
		expect(session.flow?.name).toBe('練習');
		disconnect();
	});

	it('雲端流程：交來的檔還在解碼時又改了一步（還沒送到）：不換掉，沒送到的步不丟', async () => {
		const decoding = later<void>();
		const { shell, hand } = handShell();
		fakeHost({ shell });
		const pendingInput = fakePendingInput();
		const s = await cloudEditor(
			{},
			{
				pendingInput,
				decode: async () => {
					await decoding.promise;
					throw new Error('cannot decode');
				}
			}
		);
		const disconnect = s.editor.file.connect();
		await settle();
		const name = s.session.flow!.name;
		hand({ name: '練習用.cheer', bytes: writeFlowFile(audioFlow(), { a1: new Uint8Array([7, 7]) }) });
		await settle();
		s.state.holdRoom = true;
		pendingInput.pending = true;
		pendingInput.onflush = () => s.session.ask.send({ name: 'renameFlow', args: ['區賽'] });
		decoding.resolve();
		await settle();
		expect(s.session.flow!.name).toBe('區賽');
		expect(s.session.flow!.name).not.toBe(name);
		expect(s.editor.file.cloud!.unsent).toBe(1);
		expect(s.session.notice).toContain('送到了再打開「練習用.cheer」一次');
		s.releaseRoom();
		await settle();
		expect(s.editor.file.cloud?.unsent).toBe(0);
		expect(s.session.flow?.name).toBe('區賽');
		disconnect();
	});

	it('只有成功率紀錄尚未送到，不擋下交來的檔', async () => {
		const { shell, hand } = handShell();
		fakeHost({ shell });
		const s = await cloudEditor();
		const disconnect = s.editor.file.connect();
		await settle();
		s.state.holdRoom = true;
		s.session.recordAsk().send({
			name: 'recordAttempt',
			args: ['x1', { date: '2026-11-04', who: 'g1', practice: 'drill', whole: true, marks: { p1: '✓' } }]
		});
		expect(s.editor.file.cloud?.unsentCount).toBe(1);
		hand({ name: '全國賽.cheer', bytes: writeFlowFile(contest(), {}) });
		await settle();
		expect(s.session.flow?.name).toBe('全國賽');
		disconnect();
	});
});

describe('選檔畫面按取消（#384）', () => {
	it('有沒存的修改、選檔畫面按取消：不問也不換；之後從「檔案」交來的檔照樣先問', async () => {
		const { shell, hand } = handShell();
		fakeHost({ shell });
		const { editor, session } = testEditor(null, { pickFlowFile: async () => null });
		const disconnect = editor.file.connect();
		await settle();
		editor.file.create(practice());
		session.change(flowOf(renameFlow(session.flow!, '練習二')));
		await editor.file.pick();
		expect(editor.file.asking).toBe(false);
		expect(session.flow?.name).toBe('練習二');
		hand({ name: '全國賽.cheer', bytes: writeFlowFile(contest(), {}) });
		await settle();
		expect(editor.file.askingToOpen).toBe(true);
		expect(session.flow?.name).toBe('練習二');
		disconnect();
	});
});

describe('選檔畫面還開著時從「檔案」交來檔（#384 審查）', () => {
	it('選檔畫面還沒回來就交來一個檔：交來的檔照樣先問；選檔畫面按取消，還在問交來的', async () => {
		const { shell, hand } = handShell();
		fakeHost({ shell });
		const picker = later<null>();
		const { editor, session } = testEditor(null, { pickFlowFile: () => picker.promise });
		const disconnect = editor.file.connect();
		await settle();
		editor.file.create(practice());
		session.change(flowOf(renameFlow(session.flow!, '練習二')));
		const picking = editor.file.pick();
		hand({ name: '全國賽.cheer', bytes: writeFlowFile(contest(), {}) });
		await settle();
		expect(editor.file.askingToOpen).toBe(true);
		expect(session.flow?.name).toBe('練習二');
		picker.resolve(null);
		await picking;
		expect(editor.file.askingToOpen).toBe(true);
		disconnect();
	});

	it('交來的檔還在問、選檔畫面選到了檔：改問選到的（U135：打得開才問），丟掉就開選到的，之後交來的照常開', async () => {
		const { shell, hand } = handShell();
		fakeHost({ shell });
		const picker = later<{ file: File; saver: ReturnType<typeof fakeSaver>['saver'] }>();
		const { editor, session } = testEditor(null, { pickFlowFile: () => picker.promise });
		const disconnect = editor.file.connect();
		await settle();
		editor.file.create(practice());
		session.change(flowOf(renameFlow(session.flow!, '練習二')));
		const picking = editor.file.pick();
		hand({ name: '全國賽.cheer', bytes: writeFlowFile(contest(), {}) });
		await settle();
		expect(editor.file.askingToOpen).toBe(true);
		picker.resolve({ file: new File([writeFlowFile(practice(), {}).slice()], '練習.cheer'), saver: fakeSaver().saver });
		await settle();
		expect(editor.file.askingToOpen).toBe(true);
		await editor.file.answer('discard');
		await picking;
		await settle();
		expect(session.flow?.name).toBe('練習');
		expect(editor.file.asking).toBe(false);
		hand({ name: '全國賽.cheer', bytes: writeFlowFile(contest(), {}) });
		await settle();
		expect(session.flow?.name).toBe('全國賽');
		disconnect();
	});

	it('殼還在讀交來的檔（例：iCloud 下載中）：已經算在開交來的檔', async () => {
		const reading = later<null>();
		const shell: Shell = {
			inApp: true,
			can: (feature) => feature === OPEN_FILE_FEATURE,
			send: () => reading.promise,
			on: () => () => {}
		};
		fakeHost({ shell });
		const { editor } = testEditor(null);
		const disconnect = editor.file.connect();
		await flush();
		expect(editor.file.openingShellItem).toBe(true);
		reading.resolve(null);
		await settle();
		expect(editor.file.openingShellItem).toBe(false);
		disconnect();
	});
});

describe('選檔畫面選了打不開的檔（#384）', () => {
	it('有沒存的修改、選了不是流程檔的：不問，說打不開；之後從「檔案」交來的檔照樣先問', async () => {
		const { shell, hand } = handShell();
		fakeHost({ shell });
		const { editor, session } = testEditor(null, { pickFlowFile: async () => ({ file: new File(['hello'], '筆記.cheer'), saver: fakeSaver().saver }) });
		const disconnect = editor.file.connect();
		await settle();
		editor.file.create(practice());
		session.change(flowOf(renameFlow(session.flow!, '練習二')));
		await editor.file.pick();
		expect(editor.file.asking).toBe(false);
		expect(session.flow?.name).toBe('練習二');
		expect(session.notice).toContain('打不開「筆記.cheer」');
		hand({ name: '全國賽.cheer', bytes: writeFlowFile(contest(), {}) });
		await settle();
		expect(editor.file.askingToOpen).toBe(true);
		disconnect();
	});
});

describe('殼讀不到交來的檔（#384）', () => {
	it('點流程檔打開 App、殼讀不到（例：iCloud 還沒下載又沒網路）：說打不開，不悄悄開上次那支', async () => {
		const drafts = fakeDraftStore();
		await drafts.store.save('n1', writeFlowFile(practice(), {}));
		const { shell } = handShell({ name: '全國賽.cheer', bytes: new Uint8Array() }, { broken: true });
		fakeHost({ shell, settings: fakeSettings({ 'cheer-editor:lastFlow': 'n1' }).settings });
		const { editor, session } = testEditor(null, { draftStore: drafts.store });
		const disconnect = editor.file.connect();
		await settle();
		expect(session.flow).toBeNull();
		expect(editor.file.openError).not.toBe('');
		disconnect();
	});

	it('App 開著時殼讀不到：說打不開，原本那支不動', async () => {
		const init = { broken: true };
		const { shell, hand } = handShell(null, init);
		fakeHost({ shell });
		const { editor, session } = testEditor(null);
		const disconnect = editor.file.connect();
		await settle();
		await editor.file.open(new File([writeFlowFile(practice(), {}).slice()], '練習.cheer'));
		session.notice = '';
		hand({ name: '全國賽.cheer', bytes: new Uint8Array() });
		await settle();
		expect(session.flow?.name).toBe('練習');
		expect(session.notice).not.toBe('');
		init.broken = false;
		hand({ name: '全國賽.cheer', bytes: writeFlowFile(contest(), {}) });
		await settle();
		expect(session.flow?.name).toBe('全國賽');
		disconnect();
	});
});

describe('電腦上救回草稿後存檔（#385 不改網頁版）', () => {
	it('Chrome、Edge 選檔打開、選「救回修改」：存檔照舊問存到哪，不蓋回原檔', async () => {
		const drafts = fakeDraftStore();
		const file = { name: '全國賽.zip', bytes: writeFlowFile(contest(), {}) };
		await changedDraftOf(drafts, file, '全國賽改');
		const picked = fakeSaver();
		const fresh = fakeSaver();
		const { editor } = testEditor(null, {
			draftStore: drafts.store,
			pickFlowFile: async () => ({ file: new File([file.bytes.slice()], file.name), saver: picked.saver }),
			createSaver: () => fresh.saver
		});
		const disconnect = editor.file.connect();
		await settle();
		const picking = editor.file.pick();
		await settle();
		editor.file.answerDraft('draft');
		await picking;
		await editor.file.save();
		expect(picked.saves).toHaveLength(0);
		expect(fresh.saves).toHaveLength(1);
		disconnect();
	});
});
