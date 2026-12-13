<script lang="ts">
	import {
		clashes,
		eightCountRows,
		eightCountView,
		formationWalks,
		memberMarkers,
		memberNowWhy,
		positionWhy,
		positionsAt,
		formationNowWhy,
		readJump,
		layersAt,
		squadBadge,
		timeRuleWarnings,
		stackedAt,
		totalSeconds,
		clockText,
		walkSpanAt,
		type Flow,
		type Clash,
		type FormationWalk,
		type Position
	} from '#lib/core';
	import { browserAdapters, Editor, setEditor } from '#lib/editor.svelte.js';
	import { lockScreen } from '#lib/lock-screen.svelte.js';
	import { draftTime, type RecentFlow } from '#lib/flow-file.svelte.js';
	import { joinSentences } from '#lib/editor-session.svelte.js';
	import { both, KEYS } from '#lib/shortcuts.js';
	import { flushSync, onMount, tick, untrack, type ComponentProps } from 'svelte';
	import { resolve } from '$app/paths';
	import { editorGuideHref, GUIDE_TARGET } from '#lib/guide-link.js';
	import { loadFlowSetting, MAX_LATENCY_MS, saveFlowSetting } from '#lib/local-settings.js';
	import { sharedAudioContext } from '#lib/audio/decode.js';
	import { SPEEDS } from '#lib/playback.svelte.js';
	import { dodgeKeepVisible } from '#lib/toast-dodge.js';
	import { POP_ITEMS, below, popKeys, popover } from '#lib/popover.svelte.js';
	import {
		autoInspectorWidth,
		clampInspectorWidth,
		INSPECTOR_MIN_PX,
		isTouchScreen,
		NARROW_SCREEN,
		viewOnlyReason
	} from '#lib/editor-layout.js';
	import { Divider } from '#lib/divider.svelte.js';
	import { setUnsavedCheck } from '#lib/unsaved.js';
	import { tellShellScreen } from '#lib/shell-screen.svelte.js';
	import { ROLE_NAMES } from '#lib/role-names.js';
	import { shareTokenIn } from '#lib/share-link.js';
	import { faceLetters } from '#lib/face-letters.js';
	import { localDate } from '#lib/local-date.js';
	import { NEW_SITE_URL, OLD_SITE } from '#lib/old-site.js';
	import AccountMenu from '#lib/components/AccountMenu.svelte';
	import PrivacyLinks from '#lib/components/PrivacyLinks.svelte';
	import { composing } from '#lib/ime.js';
	import { joinText, reasonText, whyText } from '#lib/reason-text.js';
	import { droppedTexts } from '#lib/cloud-steps.svelte.js';
	import { m } from '#lib/paraglide/messages.js';
	import { isControl, isTextEntry, ownsKey, spacePlaysIn } from '#lib/key-owner.js';
	import ActionDetail from '#lib/components/ActionDetail.svelte';
	import Bookmarks from '#lib/components/Bookmarks.svelte';
	import ActionForm from '#lib/components/ActionForm.svelte';
	import ConfirmList from '#lib/components/ConfirmList.svelte';
	import type CueGrid from '#lib/components/CueGrid.svelte';
	import CueOverlay from '#lib/components/CueOverlay.svelte';
	import RuleSummary from '#lib/components/RuleSummary.svelte';
	import Field, { fullView } from '#lib/components/Field.svelte';
	import FlowSettings from '#lib/components/FlowSettings.svelte';
	import RoleGlossary from '#lib/components/RoleGlossary.svelte';
	import FormationEditor from '#lib/components/FormationEditor.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import LanguagePicker from '#lib/components/LanguagePicker.svelte';
	import Modal from '#lib/components/Modal.svelte';
	import { covered, covers, dialogOpen, saveKey, topDialog } from '#lib/overlay.svelte.js';
	import MemberPanel from '#lib/components/MemberPanel.svelte';
	import MemberPicker from '#lib/components/MemberPicker.svelte';
	import NewFlowForm from '#lib/components/NewFlowForm.svelte';
	import NoticeToast from '#lib/components/NoticeToast.svelte';
	import CloudRowMenu from '#lib/components/CloudRowMenu.svelte';
	import NowEightCount from '#lib/components/NowEightCount.svelte';
	import ScrubBar from '#lib/components/ScrubBar.svelte';
	import Practice from '#lib/components/Practice.svelte';
	import UnsentLogout from '#lib/components/UnsentLogout.svelte';
	import type { OfflineCopy } from '#lib/offline-store.js';
	import PrintSheet from '#lib/components/PrintSheet.svelte';
	import { host } from '#lib/host.js';
	import { appDevice } from '#lib/app-shell.js';
	import { followWebUpdate } from '#lib/web-update.js';
	import { appUpdateFor, reopenAfterUpdate } from '#lib/app-update.svelte.js';
	import AppUpdateNote from '#lib/components/AppUpdateNote.svelte';
	import SegmentSettings from '#lib/components/SegmentSettings.svelte';
	import ShareDialog from '#lib/components/ShareDialog.svelte';
	import SquadBar from '#lib/components/SquadBar.svelte';
	import Timeline from '#lib/components/Timeline.svelte';
	import VideoExport from '#lib/components/VideoExport.svelte';
	import WalkForm from '#lib/components/WalkForm.svelte';
	import { revealAlert } from '#lib/components/reveal.js';

	interface Props {
		/**
		 * 編輯器 module（編輯頁的狀態和碰瀏覽器的 adapter）；測試放一個帶好流程、adapter 都是假的進來
		 * （#lib/test-fakes.js 的 editorPage），再讀它的 session。沒給就用真的 adapter 自己建。
		 */
		editor?: Editor;
		// 螢幕座標換算（ADR 0002）：預設用瀏覽器算；jsdom 不算版面，測試換成假的。往下傳給場地、拍點格子、段設定的波形。
		/** 場地：指標位置換成場地公尺。 */
		toMeters?: ComponentProps<typeof Field>['toMeters'];
		/** 拍點格子：指標位置對到的格子。 */
		cellAt?: ComponentProps<typeof CueGrid>['cellAt'];
		/** 段設定的波形：滑鼠位置換成音樂檔的秒數。 */
		waveXToSec?: ComponentProps<typeof SegmentSettings>['waveXToSec'];
		/** 流程影片的量字：預設用 Canvas 量；jsdom 沒有 Canvas，測試換成假的。 */
		measure?: ComponentProps<typeof VideoExport>['measure'];
		/** 檢視畫面的進度條：指標位置換成進度條的幾分之幾。 */
		scrubAt?: ComponentProps<typeof ScrubBar>['fractionAt'];
	}

	let { editor: given, toMeters, cellAt, waveXToSec, measure, scrubAt }: Props = $props();
	// 編輯器 module 一開始給了就不換：放進 context 的就是這一個。
	// svelte-ignore state_referenced_locally
	const editor = given ?? new Editor(browserAdapters());
	setEditor(editor);
	const { session, playback } = editor;
	// ⌘Z 前後送出沒送出的字：用編輯器 module 收著的 adapter。
	const { pendingInput } = editor.adapters;

	/** 使用說明開在新分頁（每次同一個，U60）：編輯畫面留著，還沒存的修改不會因為看說明而不見。 */
	const guideHref = editorGuideHref();

	const flow = $derived(session.flow);
	/** 音樂還在載入（回上次那支先畫場地、音樂之後才好，#379）：播放鍵按不下去。 */
	const musicLoading = $derived(editor.music.loading);
	// App：打開了流程就是編輯畫面，殼讓整頁不回彈（#376）
	tellShellScreen(() => flow !== null);
	// 新版 service worker 要自動重新載入前先看這個（src/hooks.client.ts）。
	setUnsavedCheck(() => editor.hasUnsavedWork);
	/**
	 * 有還沒存的修改、欄位裡打了字還沒送出時關分頁、重新整理：讓瀏覽器先問
	 * （草稿要停手 1 秒才存，最後的修改可能還沒進草稿）。
	 */
	function onbeforeunload(e: BeforeUnloadEvent) {
		if (editor.hasUnsavedWork) e.preventDefault();
	}
	// 草稿：頁面打開了才讀、才開分頁頻道，關掉時停。App 換上新網頁回來（被擋時按「更新」，#394）：打開同一支雲端流程（不回上次那支）
	onMount(() => editor.file.connect(reopenAfterUpdate(host().shell)));
	// App 裡：鎖定畫面的播放鍵（#389）
	onMount(() => lockScreen(editor));
	// App 裡：藍牙喇叭、耳機斷線就停（#388）
	onMount(() => playback.followSpeaker());

	/** 首頁和帳號：登入的是誰、我的流程、還沒傳的紀錄、離線副本、登出（編輯器 module 握著）。 */
	const home = editor.home;
	onMount(() => void home.load());
	/** App：殼下載好新網頁後，回到首頁才換上（#lib/web-update.js）。打開 App 還在回上次那支、還在開交來的檔不算閒著：不在開到一半時重新載入（#379、#384） */
	const webUpdate = followWebUpdate(
		host().shell,
		() => !session.flow && !editor.hasUnsavedWork && !editor.file.reopening && !editor.file.openingShellItem
	);
	onMount(() => webUpdate.stop);
	$effect(() => {
		if (!flow) untrack(() => webUpdate.cameHome());
	});
	/** 登入的是誰：還沒問到是 undefined（右上角先不放「登入」，免得閃一下），沒登入是 null。 */
	const account = $derived(home.account);
	/** 登入後首頁「雲端」的「我的流程」「分享給我的」：還沒拿到是 null；拿不到 cloudError 說為什麼（#435）。 */
	const myFlows = $derived(home.myFlows);
	const cloudError = $derived(home.cloudError);
	/** 這台還沒傳的成功率紀錄（#260）、離線副本（#261）、斷網時上次看到的雲端流程。 */
	const unsentByFlow = $derived(home.unsentByFlow);
	const copies = $derived(home.copies);
	const copyIds = $derived(home.copyIds);
	const knownCloudIds = $derived(home.knownCloudIds);
	/** 登出前發現這台還有沒傳的紀錄（#260）：小框列每支流程幾筆；沒有是 null。 */
	const unsentAtLogout = $derived(home.unsentAtLogout);
	/** 按登出：這台還有沒傳的紀錄就先問（小框），沒有就登出。 */
	const logout = () => home.logout();
	// 在首頁時（打開、回到首頁、網路換了）拿首頁要列的；離開首頁之後才回來的不算。
	$effect(() => {
		if (!account || flow) return;
		return home.refresh();
	});

	/** 有沒有網路（瀏覽器說的，編輯器 module 握著）：沒網路時新建不能存在雲端。 */
	const online = $derived(editor.online);
	/** 新建表單「存在」選哪個（登入時才有這格）：預設雲端；沒網路時自動選這台，網路回來再選回雲端（#435，自己選的這台不動）。 */
	let saveTo = $state<'cloud' | 'here'>('cloud');
	/** 現在選這台是沒網路時自動改的。 */
	let autoHere = false;
	$effect.pre(() => {
		const offline = !online;
		untrack(() => {
			if (offline && saveTo === 'cloud') [saveTo, autoHere] = ['here', true];
			else if (!offline && autoHere) [saveTo, autoHere] = ['cloud', false];
		});
	});
	/** 新建表單建好了：登入、選存在雲端就請伺服器建一支打開它，不然跟以前一樣是本機流程。 */
	function created(f: Flow) {
		if (account && online && saveTo === 'cloud') void editor.file.createCloud(f);
		else editor.file.create(f);
	}

	let openSegmentId = $state<string | null>(null);
	/** 「放入音樂」選好的檔：剛建好的段設定打開就載入（U07）；打開別段時不帶。 */
	let openSegmentFile = $state.raw<File | null>(null);
	let settingsOpen = $state(false);
	/** 從「選單」打開的名詞對照表（U53：第一次用的人在上方列就找得到，不用先到「動作」分頁）。 */
	let glossaryOpen = $state(false);
	/** 雲端流程的分享對話框開著。 */
	let shareOpen = $state(false);
	/** 點規則警告打開流程設定時，焦點要放的那一格（關掉時收掉）。 */
	let settingsFocus = $state<ComponentProps<typeof FlowSettings>['focus']>();
	/** 八拍表列印畫面開著：印的時候只印它，不印編輯畫面。 */
	let printOpen = $state(false);
	/** 輸出影片的對話框開著：輸出時不能改流程、不能播放。 */
	let videoOpen = $state(false);
	/** 觸控螢幕（iPad）：沒有 Shift、Esc，場地左邊才放「多選」「取消選取」（docs/adr/0005-ipad-touch.md）。 */
	const touchScreen = isTouchScreen();
	const inApp = host().shell.inApp;

	// ---------- 窄螢幕（手機、直拿的 iPad）：一律檢視模式，編排換成手機的檢視畫面（docs/adr/0005-ipad-touch.md） ----------
	const narrowQuery = typeof matchMedia === 'function' ? matchMedia(NARROW_SCREEN) : null;
	let narrow = $state(narrowQuery?.matches ?? false);
	onMount(() => {
		if (!narrowQuery?.addEventListener) return;
		// 換版面（手機版面 ↔ 一般版面，例：iPad 轉橫再轉直）就收掉剛剛點的人（#329）
		const changed = () => {
			narrow = narrowQuery.matches;
			tappedId = null;
		};
		narrowQuery.addEventListener('change', changed);
		return () => narrowQuery.removeEventListener('change', changed);
	});
	/** 開著的雲端流程：每一步送伺服器存（名字旁「存中…」「✓ 已存」）；本機流程是 null。 */
	const cloud = $derived(editor.file.cloud);
	/** App 裡雲端流程被新版擋住時的「更新」（#394）；網頁版、殼不會、沒被擋是 null。 */
	const appUpdate = $derived(appUpdateFor(cloud, host().shell));
	/** 這支流程能做什麼（流程來源算的，每一項附原因）：窄、寬兩個選單、上方列都照這個畫。 */
	const can = $derived(editor.file.can(!!account));
	// 開著分享對話框時換別人登入了（#447）：關掉，本人回來也不自己跳回來
	$effect(() => {
		if (!can.share.ok) shareOpen = false;
	});
	/** 只能看：雲端流程有新版、斷線了、我是記錄者或檢視者、用分享連結看的。只在變了的時候算（存中、未存換了不重鎖）。 */
	const viewOnly = $derived(!can.edit.ok);
	/** 被鎖成檢視模式之前在檢視模式嗎：解開（變寬、連回來）時回到原本的模式。 */
	let viewingBeforeLock = false;
	/** 前後八拍裡點了動作名字，捲到下面誰做這個動作（只在點的時候捲，換畫面時不捲走前後八拍）。手機、電腦同時只有一個在畫面上。 */
	let pickedDetail = $state<HTMLElement>();
	async function pickAction(id: string | null) {
		session.selectAction(id);
		await tick();
		if (id) pickedDetail?.scrollIntoView?.({ block: 'nearest' });
	}
	let locked = false;
	// 變窄就是檢視模式；變寬（iPad 轉成橫的）回到原本的模式。只能看的時候不能改
	$effect(() => {
		const lock = narrow || viewOnly;
		untrack(() => {
			if (lock && !locked) viewingBeforeLock = session.viewing;
			session.viewing = lock || viewingBeforeLock;
		});
		locked = lock;
	});
	/** 雲端流程還有沒送到的步時按「首頁」：先問（還有幾步）；沒有是 0。 */
	let leavingUnsent = $state(0);
	/** 上方列的「首頁」：雲端流程還有沒送到的步先問，沒有就直接回去。 */
	function goHome() {
		if (cloud?.unsent) leavingUnsent = cloud.unsent;
		else void editor.file.leaveToHome();
	}
	/** 這次是從分享連結（網址 #share=…）打開的：回首頁時把網址上的連結拿掉，重新整理才不會又打開。 */
	let fromLink = $state(false);
	/** 分享連結的流程還在跟伺服器拿（流程、音樂）：先顯示「正在打開」，不先跳首頁。 */
	let openingLink = $state(false);
	/** 第幾次打開分享連結：還在讀就換了連結（#436），前一次讀完不算（不標 fromLink、不收「正在打開」）。 */
	let linkRun = 0;
	/** 網址 # 後面是分享連結就打開它。 */
	function openShareLink() {
		const token = shareTokenIn(location.hash);
		if (!token) return;
		const run = ++linkRun;
		openingLink = true;
		void editor.file
			.openLink(token)
			.then(() => run === linkRun && (fromLink = true))
			.finally(() => run === linkRun && (openingLink = false));
	}
	onMount(() => {
		// app.html 在程式跑起來之前先把畫面藏起來（免得閃一下首頁），這裡接手
		delete document.documentElement.dataset.openingLink;
		openShareLink();
	});
	/** 同一個分頁只換了網址 # 後面（在首頁貼上新的分享連結，#436）：重新讀（上一條還在讀也換成這條）。開著流程時不換掉它。 */
	function hashChanged() {
		if (!session.flow) openShareLink();
	}
	// App 回上次那支（#378）：app.html 在程式跑起來之前先把畫面藏起來（免得閃一下首頁），開好了或不見了就接手
	$effect(() => {
		if (!editor.file.reopening) delete document.documentElement.dataset.reopening;
	});
	$effect(() => {
		if (!fromLink || flow) return;
		history.replaceState(history.state, '', location.pathname + location.search);
		fromLink = false;
	});
	/** 誰開著的頭像顏色：照使用者 id 一人一個（同一個人換分頁、重新整理還是同一個顏色）。 */
	const FACE_COLORS = ['#1d4ed8', '#be185d', '#047857', '#b45309', '#6d28d9', '#0e7490', '#b91c1c', '#4d7c0f'];
	const faceColor = (userId: number) => FACE_COLORS[userId % FACE_COLORS.length];
	/** 誰開著的頭像上的字：第一個字撞了寫第一個不一樣的字（#437）。 */
	const presentLetters = $derived(faceLetters(cloud?.present.map((p) => p.name) ?? []));
	// 換編輯、檢視模式：告訴伺服器（別人的在場名單寫「編輯中」「檢視中」，#253）
	$effect(() => {
		cloud?.setEditing(!session.viewing);
	});
	/** 「我」：手機檢視畫面標亮的人。這台裝置照流程記住（local-settings），不進流程檔；換流程時讀那支的。 */
	let me = $state(session.flow ? loadFlowSetting('me', session.flow.name) : '');
	/** 「我」還在名單裡才算（教練刪了那個人就沒有）。 */
	const myId = $derived(flow?.members.some((m) => m.id === me) ? me : '');
	function pickMe(id: string) {
		me = id;
		if (flow) saveFlowSetting('me', flow.name, id);
		// 時間軸捲到我那一條泳道（人多時不用自己找，U05）；扣掉黏在上面的段列、八拍尺、站位列（.timeline 的 scroll-padding-top）
		if (!id) return;
		void tick().then(() => {
			const lane = [...document.querySelectorAll('[data-lane]')].find((el) => el.getAttribute('data-lane') === id);
			lane?.querySelector('.lab')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
		});
	}
	/** 手機的檢視畫面場地外圍框外的號碼條留多寬（公尺）：比電腦的窄，場地畫得比較大；站在外圍邊上的人會蓋到條號、格號。 */
	const PHONE_NUMBER_BAND = 0.7;
	/** 整支流程大家站過的地方：只能看的場地的「只看有人的地方」放大到這裡。只跟著流程重算，播放時範圍不變。 */
	const peopleBounds = $derived(flow ? eightCountView(flow) : null);
	/** 手機的檢視畫面點到的人：場地左下角寫他的名字和這個八拍做什麼。點空白處、切到練習、換流程、換版面就收掉。 */
	let tappedId = $state<string | null>(null);
	/** 點到的人的八拍表：只跟著流程和點到誰重算，播放頭動不用重算。 */
	const tappedRows = $derived(flow && tappedId ? eightCountRows(flow, tappedId, false) : []);
	const tappedWho = $derived(
		flow && tappedId && flow.members.some((m) => m.id === tappedId) ? whyText(memberNowWhy(flow, tappedId, playback.sec, tappedRows)) : ''
	);
	/** 選到的動作有環節、要分組（騰翻、跳躍以外）：場上出現組號小圓和分組浮動列。 */
	const groupingAction = $derived(session.groupingAction);
	/** 組號小圓：動作的人寫組號、塗組色；沒分組是灰色「?」。 */
	const squadBadges = $derived(
		Object.fromEntries((groupingAction?.members ?? []).map((m) => [m.memberId, squadBadge(groupingAction!, m)]))
	);
	/** 主畫面：編排（場地、右邊欄、時間軸）或練習（記成功率）。練習時編排的東西藏起來（不拆掉，場地、時間軸的縮放還在）。 */
	let view = $state<'edit' | 'practice'>('edit');
	/** 練習記在哪一天：預設今天，可以改（練完補打）；切換編排、練習時留著，不存進流程檔。 */
	let practiceDate = $state(localDate());
	/** 第幾份打開的流程（開檔、新建、救回草稿各算一次）；編排區和練習畫面照這個重開。 */
	let opened = $state(0);
	/** 首頁按了「丟掉」的那支最近的流程：先問。 */
	let discarding = $state.raw<RecentFlow | null>(null);
	/** 首頁「我的流程」那一列「⋯」按了刪掉、正在問的那支（#436）；沒有是 null。 */
	let deletingCloud = $state.raw<{ id: string; name: string } | null>(null);
	/** 首頁雲端清單那一列「⋯」的改名（#436）：打開那支，流程設定開著、焦點在流程名字（改名是一步，要開著流程才送得出去）。 */
	async function renameCloud(id: string) {
		await editor.file.openCloud(id);
		if (editor.file.cloudId !== id || !session.editable) return;
		settingsFocus = 'name';
		settingsOpen = true;
	}
	/**
	 * 「已丟掉…」提示的「復原」（U63）：提示收掉了（按 ×、過了幾秒、換成別的提示）才真的刪那支的草稿；
	 * 先真的刪了（分頁藏起來了）就收掉提示，不留一顆按了沒用的「復原」。
	 */
	let undoDiscard: (() => void) | null = null;
	$effect(() => {
		const run = session.noticeButton?.run;
		const pending = editor.file.discarded;
		if (!undoDiscard) return;
		if (run !== undoDiscard) {
			undoDiscard = null;
			void editor.file.finishDiscard();
		} else if (!pending) {
			undoDiscard = null;
			session.notice = '';
		}
	});

	/** 焦點放到最近的流程裡那一支（草稿 id）的列上；沒有那一列回 false。 */
	function focusRecent(id: string | undefined): boolean {
		const row = [...document.querySelectorAll<HTMLElement>('li[data-recent]')].find((li) => li.dataset.recent === id);
		row?.querySelector<HTMLElement>('.recent-open')?.focus();
		return !!row;
	}

	/**
	 * 首頁確認框按了「丟掉」：先從清單拿掉，下面浮出「已丟掉…・復原」，焦點移到下一列（最後一列就上一列，都沒了放在「復原」）。
	 * 另一個分頁正在編的不丟，提示說為什麼（U62）。
	 */
	async function discardRecent(f: RecentFlow) {
		const { id, name } = f;
		const rows = editor.file.recent;
		const at = rows.findIndex((g) => g.id === id);
		const next = (rows[at + 1] ?? rows[at - 1])?.id;
		if ((await editor.file.discardRecent(id)) !== 'dropped') return;
		const run = async () => {
			if (await editor.file.undoDiscard()) {
				await tick();
				focusRecent(id);
			} else if (editor.file.discarded?.id === id) {
				undoDiscard = run;
				session.toast(m.home_undo_discard_failed({ name }), { label: m.session_undo(), run });
			}
		};
		undoDiscard = run;
		session.toast(m.home_dropped({ name }), { label: m.session_undo(), run });
		await tick();
		if (!focusRecent(next)) document.querySelector<HTMLElement>('.home-toast .undo')?.focus();
	}
	/**
	 * 最近的流程裡同名的另一支：有的話「丟掉」和它的確認框也寫最後改的時間，分得出是哪一支。
	 * 時間照最後改的時間寫；同名的又在同一分鐘改，就寫到秒。同名的清單上還寫人數、總長，分得出版本（U95）。
	 */
	function recentEdited(f: RecentFlow): { text: string; twin: boolean } {
		if (!f.savedAt) return { text: '', twin: false };
		const twins = editor.file.recent.filter((g) => g !== f && g.name === f.name);
		const sameMinute = twins.some((g) => g.savedAt && draftTime(g.savedAt) === draftTime(f.savedAt!));
		return { text: m.home_last_edited({ time: draftTime(f.savedAt, sameMinute) }), twin: twins.length > 0 };
	}

	/** 切到編排或練習時繼續播放。編排裡還沒回答的確認當作取消（練習畫面看不到它，U110）。 */
	function setView(next: 'edit' | 'practice') {
		if (next === 'practice') session.cancelQuestion();
		tappedId = null;
		// 全上表改過格子：先問（session.practiceLeave），丟掉才切
		if (next === 'edit' && view === 'practice') session.leavePracticePage(() => (view = next));
		else view = next;
	}

	/** 整個流程的撞位；只跟著流程重算，播放頭動不用重算。場地和泳道共用這一份。 */
	const allClashes = $derived(flow ? clashes(flow) : []);

	/**
	 * 場上的影子、走位線和撞位：播放頭在站位 B 上（不是開頭那張）畫上一張的影子和這段的走位線、撞位；
	 * 在兩張站位中間只畫這段的撞位（走位線只在站位那一拍畫）；開頭那張、最後一張之後都不畫。
	 */
	const trail = $derived.by(() => {
		const none = { ghosts: {} as Record<string, Position>, walks: [] as FormationWalk[], clashes: [] as Clash[] };
		if (!flow) return none;
		const span = walkSpanAt(flow, playback.sec);
		if (!span) return none;
		return {
			ghosts: span.on ? span.from.pos : none.ghosts,
			walks: span.on ? formationWalks(flow, span.to.id) : none.walks,
			clashes: allClashes.filter((c) => c.formationId === span.to.id)
		};
	});

	/** 播放頭的位置拆成段名和段內位置，上方列分開排大小字；在結尾只有「結尾」（at 是空的）。 */
	const position = $derived.by(() => {
		const why = flow ? positionWhy(flow, playback.sec) : '';
		if (!why) return null;
		return typeof why === 'object' && why.code === 'time_in_segment'
			? { segment: whyText(why.segment), at: whyText(why.at) }
			: { segment: whyText(why), at: '' };
	});

	/**
	 * 延遲校正欄位送出（離開欄位或按 Enter）：清空、不是數字就回到現在的值；超出 ±MAX_LATENCY_MS 就夾到邊上，提示範圍。
	 */
	function applyLatency(input: HTMLInputElement) {
		const ms = input.valueAsNumber;
		const used = Number.isNaN(ms) ? playback.latencyMs : Math.min(Math.max(ms, -MAX_LATENCY_MS), MAX_LATENCY_MS);
		playback.setLatency(used);
		input.value = String(used);
		if (!Number.isNaN(ms) && used !== ms) session.notice = m.editor_latency_clamped({ max: MAX_LATENCY_MS, used });
	}

	function applyRepeatPause(input: HTMLInputElement) {
		playback.setRepeatPause(input.valueAsNumber);
		input.value = String(playback.repeatPauseSec);
	}

	function applyRepeatCount(input: HTMLInputElement) {
		playback.setRepeatCount(input.valueAsNumber);
		input.value = String(playback.repeatCount || '');
	}

	const repeatPassText = $derived.by(() => {
		const { repeatPass, repeatCount } = playback;
		if (!repeatPass) return '';
		// 播到一半把次數調低，這次會播完才停；下次起播才用較小的總次數。
		const count = repeatCount ? Math.max(repeatPass, repeatCount) : '∞';
		return m.editor_repeat_pass({ pass: repeatPass, count });
	});

	/** 開發版的 App（#388）：網頁讀的系統延遲（毫秒），給 #390 跟殼讀的比。不是 running 時是 0，所以小窗開著就每 0.5 秒讀一次。 */
	let webLatencyMs = $state(0);
	function readWebLatency() {
		const read = () => (webLatencyMs = Math.round(sharedAudioContext().outputLatency * 1000));
		read();
		const timer = setInterval(read, 500);
		return () => clearInterval(timer);
	}

	/** 「重複」滑鼠移上去的說明：照現在按下去會怎樣寫。 */
	function repeatTitle(): string {
		if (playback.range?.b != null) return m.editor_repeat_range();
		if (playback.canRepeat) return m.editor_repeat_action();
		return m.editor_repeat_hint();
	}

	/** 播放列的「⋯」小窗（延遲校正；手機還有回開頭、節拍器、重複）：平常收著，不佔播放列的位置。 */
	let moreOpen = $state(false);
	let moreBtn = $state<HTMLButtonElement>();
	/** 「選單」「⋯」是用鍵盤（Enter、空白鍵）打開的：焦點進小窗的第一項（U129，跟加段選單一樣）。用滑鼠點的焦點不動。 */
	let popByKey = $state(false);
	/** 播放列上的書籤（電腦）：按 / 打開找書籤。 */
	let bookmarkBar = $state<ReturnType<typeof Bookmarks>>();
	/** 電腦的場地：選了好幾個人時方向鍵移這整組。 */
	let fieldView = $state<ReturnType<typeof Field>>();

	/** 點外面、按 Esc 就關；按 Esc 的話焦點回到「⋯」。 */
	function closeMore(by: 'outside' | 'escape') {
		moreOpen = false;
		if (by === 'escape') moreBtn?.focus();
	}

	/**
	 * 上方列最左邊的「選單」：不常按的五樣（開啟流程檔、新建、輸出影片、流程設定、使用說明）收在這個小窗裡。
	 * 窄螢幕（手機）的上方列只有一排：開啟流程檔、回首頁、存檔、分享、誰開著、八拍表、使用說明都收在這裡。
	 */
	let menuOpen = $state(false);
	let menuBtn = $state<HTMLButtonElement>();
	/** 選單的「開啟流程檔」點的選檔欄位：放在小窗外面，小窗關了它還在，選好的檔才收得到。 */
	let menuFileInput = $state<HTMLInputElement>();

	/** 點外面、按 Esc 就關；按 Esc 的話焦點回到「選單」。 */
	function closeMenu(by: 'outside' | 'escape') {
		menuOpen = false;
		if (by === 'escape') menuBtn?.focus();
	}

	/** 點選單裡的一項：先關小窗、焦點放回「選單」（那一項馬上不見，對話框關掉後焦點回到這裡），再做那件事。 */
	/** 「傳給別人」：選單收起來了，iPad 的分享選單從「選單」鈕跳出來。 */
	function sendToOthers() {
		const r = menuBtn?.getBoundingClientRect();
		void editor.file.sendToOthers(r && { x: r.x, y: r.y, width: r.width, height: r.height });
	}

	function fromMenu(run: () => void) {
		menuOpen = false;
		menuBtn?.focus();
		run();
	}

	/** 手機點時間打「3-1」跳過去：jumpText 是 null 時收著；jumpError 是看不懂的原因（#228）。 */
	let jumpText = $state<string | null>(null);
	let jumpError = $state('');

	function closeJump() {
		jumpText = null;
		jumpError = '';
	}

	/** Enter 跳過去、收起來；看不懂就說為什麼，欄位留著改。Esc 收起來不跳。 */
	function jumpKey(e: KeyboardEvent) {
		if (composing(e)) return;
		if (e.key === 'Escape') return closeJump();
		if (e.key !== 'Enter' || !flow) return;
		e.preventDefault();
		const read = readJump(flow, playback.sec, jumpText ?? '');
		if (read.kind !== 'ok') {
			jumpError = reasonText(read);
			return;
		}
		playback.seek(read.value);
		closeJump();
	}

	// ---------- 場地和時間軸的分界：拖它（或 ↑↓）改時間軸多高，存在這台電腦；雙擊回到預設 ----------
	/**
	 * 時間軸最矮多高：黏在上面的段列、重複範圍、八拍尺、站位列（滑鼠 157 px、手指 183 px）下面，至少放得下 2 條泳道
	 * 和橫向捲軸（人多、畫面矮時也看得到兩個人以上，U05）。預設高度（30vh）比這矮時也用這個。
	 */
	const TIMELINE_MIN_PX = touchScreen ? 270 : 228;
	/** 場地那一塊（含分界）至少留這麼高：時間軸拖到最高，場地也不會只剩一小條。 */
	const FIELD_MIN_PX = 340;
	let topbar = $state<HTMLElement>();
	/** 時間軸上面至少要留多高：上方列（一行或兩行，跟著視窗寬換）加上場地那一塊。 */
	function fieldKeepPx(): number {
		void windowW; // 視窗寬變了，上方列可能換成一行或兩行：重算
		return (topbar?.offsetHeight ?? 0) + FIELD_MIN_PX;
	}
	let timelineHost = $state<HTMLElement>();
	/** 場地那一區、右邊欄：略過連結跳過去（U27）。 */
	let fieldHost = $state<HTMLElement>();
	let inspectorHost = $state<HTMLElement>();
	/**
	 * attachment：進編輯器（新建、開檔、打開最近的流程）時焦點掉在 body（按的鈕跟首頁一起不見了）：放到編輯畫面最前面
	 * 念流程名字的標題（U51）。不是按鈕：空白鍵照樣播放；下一個 Tab 就是略過連結。
	 */
	function enterFocus(el: HTMLElement) {
		if (!document.activeElement || document.activeElement === document.body) el.focus({ preventScroll: true });
	}
	const timelineDivider = new Divider({
		name: 'timelineHeightPx',
		axis: 'y',
		clamp: (px) => Math.round(Math.min(Math.max(px, TIMELINE_MIN_PX), window.innerHeight - fieldKeepPx())),
		size: currentTimelineH
	});

	/** 時間軸現在多高：拖過就是拖的高度，沒拖過量畫面（量不到用預設的 30vh）。 */
	function currentTimelineH(): number {
		if (timelineDivider.px !== null) return timelineDivider.px;
		return Math.round(timelineHost?.getBoundingClientRect().height || Math.max(200, window.innerHeight * 0.3));
	}

	// ---------- 場地和右邊欄的分界：沒拖過時自動分（場地吃得到的寬度給場地，剩下給右邊欄）；
	// 拖它（或 ←→）自己定寬度，照視窗寬的比例存在這台電腦；雙擊回到自動 ----------
	let windowW = $state(0);
	let repeatSettingsCrowded = $state(false);
	/** 書籤展開或翻譯變長時，優先留八個字給流程名字。用欄位真的寬度量，同一格畫面內量完就還原。 */
	function fitRepeatSettings(slot: HTMLElement) {
		if (typeof ResizeObserver === 'undefined') return;
		const bar = slot.closest<HTMLElement>('.topbar')!;
		const name = bar.querySelector<HTMLElement>('.title b')!;
		const ro = new ResizeObserver(() => {
			const hidden = slot.hidden;
			slot.hidden = false;
			const clipped = name.scrollHeight > name.clientHeight + 1;
			repeatSettingsCrowded = bar.scrollWidth > bar.clientWidth + 1 ||
				(clipped && name.offsetWidth < 8 * parseFloat(getComputedStyle(name).fontSize));
			slot.hidden = hidden;
		});
		for (const el of [bar, name, slot.closest('.transport')!, bar.querySelector('.actions')!]) ro.observe(el);
		return () => ro.disconnect();
	}
	let windowH = $state(0);
	/** 手機的檢視畫面為什麼不能編（寫在「檢視模式・只能看」後面）。 */
	const whyViewOnly = $derived(viewOnlyReason(windowW, windowH, touchScreen));
	let fieldHostH = $state(0);
	const inspectorDivider = new Divider({
		name: 'inspectorWidthRatio',
		axis: 'x',
		clamp: (px) => clampInspectorWidth(px, window.innerWidth),
		size: (): number => inspectorPx,
		relativeTo: () => windowW || window.innerWidth
	});

	const fieldAspect = $derived.by(() => {
		if (!flow) return 1;
		const v = fullView(flow.field);
		return v.width / v.height;
	});
	/** 右邊欄現在多寬。 */
	const inspectorPx = $derived(
		inspectorDivider.px === null
			? autoInspectorWidth(windowW, fieldHostH, fieldAspect)
			: clampInspectorWidth(inspectorDivider.px, windowW)
	);

	/** 量場地那一欄多高（視窗或時間軸變了就重量）。jsdom 沒有 ResizeObserver，測試裡就不量。 */
	function watchFieldHostH(el: HTMLElement) {
		if (typeof ResizeObserver === 'undefined') return;
		const ro = new ResizeObserver(() => (fieldHostH = el.clientHeight));
		ro.observe(el);
		return () => ro.disconnect();
	}


	// 換上流程（每條路都通知一次）：開著的段設定指到不見的段就關掉（別人刪的由 session 說是誰）。
	// 換成另一支流程（新建、開檔、救回草稿）：編排區和練習畫面重開（opened 的 {#key}，打到一半的書籤名字不帶過去）、對話框都關掉。
	// 換上流程由編輯器 module 的流程檔做；選取、提示、session.view 由 session 清掉，播放停下、回到開頭由播放做（session.open 叫它）。
	session.segmentOpen = () => openSegmentId;
	session.practicing = () => view === 'practice';
	session.onswap = ({ switched, lostSegments }) => {
		if (openSegmentId && lostSegments.includes(openSegmentId)) {
			// 先離開那一段的編輯狀態：裡面打到一半的字不送（段已經沒了）。不然拆掉欄位時 Chrome 發 change，
			// 在畫面更新中送出指令、改狀態（state_unsafe_mutation，#436 B45）
			editor.adapters.pendingInput.settle();
			playback.stopPreview();
			openSegmentId = null;
		}
		if (!switched) return;
		opened++;
		me = session.flow ? loadFlowSetting('me', session.flow.name) : '';
		tappedId = null;
		openSegmentId = null;
		settingsOpen = false;
		glossaryOpen = false;
		printOpen = false;
		shareOpen = false;
		// 一律回到「編排・編輯」，不沿用上一支的練習分頁、檢視模式（窄螢幕、只能看的照樣只能看）
		view = 'edit';
		viewingBeforeLock = false;
		session.viewing = narrow || viewOnly;
	};

	function undo() {
		session.undo();
	}

	function redo() {
		session.redo();
	}

	/** 復原、重做按鈕的提示：下一步會退（做回）什麼、快捷鍵，和方向鍵連按移人只算一步。 */
	function stepTitle(which: 'undo' | 'redo', label: string, keys: string) {
		if (which === 'undo') return label ? m.editor_undo_step({ what: label, keys }) : m.editor_undo_step_bare({ keys });
		return label ? m.editor_redo_step({ what: label, keys }) : m.editor_redo_step_bare({ keys });
	}

	/** 疊在同一點的人：一組裡的名字、組和組之間照畫面的語言接起來（中文是「、」「；」）。 */
	function stackedNames(groups: { name: string }[][]): string {
		return joinText(
			groups.map((g) => joinText(g.map((p) => p.name))),
			m.members_problems
		);
	}

	/** 最近的流程那一列的小字（最後改的時間、另一個分頁正在編／還沒存）：照畫面的語言接起來（中文是「・」）。 */
	function recentMeta(parts: string[]): string {
		const shown = parts.filter(Boolean);
		return shown.length ? joinText(shown, m.home_meta) : '';
	}

	/** 首頁雲端流程列的「N 筆沒傳」。 */
	const unsentText = (n: number) => (n === 1 ? m.home_unsent_one : m.home_unsent)({ n });

	/** 開檔：選檔欄位（Safari、iPad、Firefox）。 */
	function open(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (file) void editor.file.open(file);
	}

	/** 開檔：馬上選檔，選到的檔打得開才問要不要丟掉還沒存的修改（U135）。Chrome、Edge 不跳選檔欄位，改用選檔視窗。 */
	function pickOpen(e: Event) {
		if (!editor.file.canPick) return;
		e.preventDefault();
		void editor.file.pick();
	}

	/** 編輯畫面：它外面的對話框（段設定、流程設定、八拍表、輸出影片、「還沒存」的問題…）蓋在上面時點不到、Tab 不到（#lib/overlay.svelte.ts 判斷）。 */
	let editorEl = $state<HTMLElement>();
	/** 有對話框開著（段設定、八拍表、名詞對照表…）：提示改放在對話框上層，看得到、「復原」按得到（U02）。 */
	const toastOnTop = $derived(dialogOpen());

	/**
	 * 下一個操作（按下滑鼠、手指、鍵盤）就收掉提示泡泡；按在泡泡上（「復原」、✕）不算。先收，操作自己的提示才放得上去。
	 * 首頁不收（「已丟掉・復原」要 Tab 得到，U63）：過幾秒自己收、開了流程就收。
	 */
	function dismissNotice(e: Event) {
		if (session.notice && flow && !(e.target as Element | null)?.closest?.('.toast')) session.notice = '';
	}

	// 焦點所在的東西自己用不用這個鍵（打字的地方、選單、按鈕、勾選框…）只看 #lib/key-owner.js 一份規則（G 群）。
	// 空白鍵：焦點在場地、時間軸上選東西的按鈕（色條、段…）、播放鍵或頁面本身時播放／暫停；按鈕、勾選框上是按下它（U131）。
	/** 按下的空白鍵拿去播放／暫停了：放開時也攔下來。 */
	let spaceUsed = false;
	/** 上方列的播放鈕：用滑鼠選完播放速度，焦點移過來（U74）。 */
	let playButton = $state<HTMLButtonElement>();
	/** 播放速度是用滑鼠（不是鍵盤）選的。 */
	let speedByPointer = false;

	/** 復原、重做：焦點在輸入框裡時，先把打了還沒送出的字送出去，再退回流程，欄位照退回的流程重畫。 */
	function undoKey(redoing: boolean) {
		pendingInput.flush();
		flushSync();
		if (redoing) redo();
		else undo();
		flushSync();
		pendingInput.settle();
	}

	function onkeydown(e: KeyboardEvent) {
		// 回首頁等草稿寫好（編輯器凍住）：復原、存檔、開檔…都不做，流程不能在寫的時候變
		if (editor.file.savingHome) return e.preventDefault();
		// Ctrl+S（Mac ⌘S）在輸入框裡也要能存，所以放在最前面；也擋掉瀏覽器的「另存網頁」。
		if (saveKey(e)) {
			e.preventDefault();
			void editor.file.save();
			return;
		}
		if (!flow) return;
		// 練習時只留存檔：空白鍵留給記號按鈕，Delete 不能刪到藏起來的動作、站位；
		// 復原、重做只退編排的修改，在練習畫面看不到退了什麼，還可能弄掉紀錄
		if (view === 'practice') return;
		const target = e.target as Element | null;
		const key = e.key.toLowerCase();
		// 復原、重做：輸入框裡、對話框開著時也是退回流程，不讓瀏覽器自己復原（畫面和資料才不會對不上）。
		// 還沒送出的表單（新動作、加隊員）的輸入框除外：字不在流程裡，交給瀏覽器退字。
		// 「還沒存」的問題開著時不退：問的是現在這支流程，退了再按「先存檔」會存到退回的版本。
		// 輸出影片時也不退：輸出時不能改流程
		if ((e.ctrlKey || e.metaKey) && (key === 'z' || (key === 'y' && e.ctrlKey))) {
			// 還沒送出的表單（標了 data-native-undo）裡打字的地方：⌘Z 交給瀏覽器退字
			if (isTextEntry(target) && target?.closest('[data-native-undo]')) return;
			e.preventDefault();
			if (!editor.file.asking && !videoOpen) undoKey(!(key === 'z' && !e.shiftKey));
			return;
		}
		// 空白鍵：焦點在打字的地方、按鈕、勾選框上時照一般網頁；其他時候（場地、時間軸、頁面本身）播放／暫停
		if (e.key === ' ') {
			// 元件自己用了空白鍵（例：隊員號碼的圓圈）就不播放
			if (e.repeat || e.defaultPrevented) return;
			// 對話框開著時只能暫停（播放自己管，頁面告訴它對話框有沒有開）；段設定裡也能開始播，跟它的播放鈕一樣（U12、U72）
			// Shift＋空白鍵：停的時候做跟「停下來回到起播點」相反的事
			const segDialog = document.querySelector('[data-space-plays]');
			const segmentId = spacePlaysIn(target, segDialog && topDialog(segDialog) ? segDialog : null);
			spaceUsed =
				!ownsKey(target, ' ') && (segmentId ? (playback.toggleIn(segmentId, e.shiftKey), true) : playback.space(covered(), e.shiftKey));
			if (spaceUsed) e.preventDefault();
			return;
		}
		// 對話框、八拍表、找書籤的框蓋在上面時，其他快捷鍵不動到底下的編輯畫面（有沒有蓋著只問 #lib/overlay.svelte.ts）
		if (covered()) return;
		// Esc 先收掉開著的問題（確認框），沒有問題才清選取（N18）；焦點在打字的地方也一樣
		if (e.key === 'Escape' && !composing(e) && session.cancelQuestion()) {
			e.preventDefault();
			return;
		}
		// 焦點所在的東西自己要用這個鍵（打字的地方、選單、radio 的方向鍵…）：快捷鍵讓給它
		if (ownsKey(target, e.key)) return;
		// ⌘C／⌘V（Ctrl+C／V）：複製選到的站位卡片、貼到播放頭；沒選站位、沒複製過就照瀏覽器的。
		// 拍點格子自己用了（複製、貼拍點）就不算
		if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (key === 'c' || key === 'v')) {
			if (e.defaultPrevented) return;
			if (key === 'v') playback.pauseOnBeat();
			if (key === 'c' ? session.copyFormation() : session.pasteFormation(playback.sec)) e.preventDefault();
			return;
		}
		// 元件自己用了 Home／End（已經 preventDefault）時不算
		if ((e.key === 'Home' || e.key === 'End') && !e.defaultPrevented) {
			e.preventDefault();
			if (e.key === 'Home') playback.toStart();
			else playback.toEnd();
		} else if (e.key === 'Delete' || e.key === 'Backspace') {
			// Mac 的 delete 鍵送的是 Backspace；只刪最後點的那一個
			// 刪掉的是有焦點的站位小圖或色條：焦點給前一張站位的小圖、那一列的名字，不掉回 body
			const lost = document.activeElement;
			const next =
				lost?.closest('.th')?.previousElementSibling?.querySelector<HTMLElement>('.pick') ??
				lost?.closest('[data-lane]')?.querySelector<HTMLElement>('.lab');
			if (session.deleteKey()) {
				e.preventDefault();
				flushSync();
				if (lost && !lost.isConnected) next?.focus();
			}
		} else if (e.key.startsWith('Arrow') && !e.defaultPrevented && !e.ctrlKey && !e.metaKey && !e.altKey) {
			// 方向鍵：場上選了好幾個人時移這整組（B03-C）；不然 ← → 移播放頭一拍（Shift 一個八拍）。
			// 分界、選單、分頁、用 Tab 停到的人自己用方向鍵時（已經 preventDefault）不算。
			// 焦點在右邊欄的按鈕、勾選框上時 ↑↓ 交給瀏覽器（捲右邊欄），不移人（#415 留下的）
			const scrolls = (e.key === 'ArrowUp' || e.key === 'ArrowDown') && isControl(target) && !!target?.closest('.inspector');
			if (!scrolls && fieldView?.nudgeSelection(e.key, e.shiftKey)) e.preventDefault();
			else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
				e.preventDefault();
				playback.step(e.key === 'ArrowRight' ? 1 : -1, e.shiftKey);
			}
		} else if (e.key === 'Escape') {
			session.clearSelection();
		} else if (/^[0-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
			// 分組：選好人按 1–9 放進那組、0 移出組。任務角色選單也用數字鍵（ownsKey 已經讓給它）。
			if (session.squadKey(Number(e.key))) e.preventDefault();
		} else if (e.key === KEYS.bookmarkSearch.mac && !e.ctrlKey && !e.metaKey && !e.altKey) {
			// 找書籤：只有電腦的播放列上有（手機沒有鍵盤）
			if (bookmarkBar?.openSearch()) e.preventDefault();
		}
	}

	/**
	 * 右邊欄的分頁（WAI-ARIA 的 tabs）：只有選中的那頁在 Tab 順序裡（U130）。←→ 從焦點所在的那頁換到旁邊那頁
	 * （只有兩頁，往哪邊都是另一頁），Home／End 到第一、最後一頁；焦點跟著過去。
	 */
	function tabKey(e: KeyboardEvent) {
		if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) || e.ctrlKey || e.metaKey || e.altKey) return;
		e.preventDefault();
		const from = (e.target as Element).id === 'tab-members' ? 'members' : 'action';
		editor.inspectorTab =
			e.key === 'Home' ? 'action' : e.key === 'End' ? 'members' : from === 'action' ? 'members' : 'action';
		flushSync();
		document.getElementById(`tab-${editor.inspectorTab}`)?.focus();
	}

	/** 兩條分界都回到預設（雙擊分界也可以，一次一條）。 */
	function resetLayout() {
		timelineDivider.set(null);
		inspectorDivider.set(null);
	}
</script>

<svelte:head>
	<title>{flow ? m.page_title({ page: flow.name }) : m.editor_title()}</title>
</svelte:head>
<svelte:window
	{onkeydown}
	onkeyup={(e) => {
		// 按鈕、勾選框是放開空白鍵才算按：空白鍵已經拿去播放／暫停，不再按一次
		if (e.key === ' ' && spaceUsed) e.preventDefault();
		if (e.key === ' ') spaceUsed = false;
	}}
	{onbeforeunload}
	onpagehide={() => {
		editor.file.pageHidden();
		editor.file.pageClosed();
	}}
	onpageshow={(e) => e.persisted && editor.file.pageShown()}
	onhashchange={hashChanged}
	onpointerdowncapture={dismissNotice}
	onkeydowncapture={dismissNotice}
	bind:innerWidth={windowW}
	bind:innerHeight={windowH}
/>
<svelte:document onvisibilitychange={() => document.visibilityState === 'hidden' && editor.file.visibilityHidden()} />

{#if editor.file.savingHome}
	<!-- 回首頁等草稿寫好：編輯器凍住（inert、按鍵擋掉），寫好就回首頁 -->
	<div class="home-saving" role="status">{m.file_draft_home_saving()}</div>
{/if}

{#if flow}
	{@const warnings = timeRuleWarnings(flow)}
	<div
		class="editor"
		bind:this={editorEl}
		inert={editor.file.savingHome || (!!editorEl && covers(editorEl))}
		class:practicing={view === 'practice'}
		class:viewing={!session.editable && !narrow}
		class:narrow
		class:print-hidden={printOpen}
		style:--timeline-min="{TIMELINE_MIN_PX}px"
		style:--timeline-h={timelineDivider.px === null ? undefined : `clamp(${TIMELINE_MIN_PX}px, ${timelineDivider.px}px, calc(100dvh - ${fieldKeepPx()}px))`}
		style:--inspector-w="{inspectorPx}px"
	>
		<!-- 提示（存檔、開檔的結果…）：編排時浮在場地上，練習時浮在練習畫面上；對話框開著時放到對話框上層（見 .dialog-toast） -->
		{#snippet noticeToast()}
			{#if !toastOnTop}<NoticeToast onundo={undo} />{/if}
		{/snippet}
		<!-- 「我」選單：手機的檢視畫面和電腦的檢視模式右邊欄共用（一次只出現一個） -->
		{#snippet mePicker(hint: string)}
			<label for="me-pick">{m.editor_me()}</label>
			<select id="me-pick" value={myId} onchange={(e) => pickMe(e.currentTarget.value)}>
				<option value="">{hint}</option>
				{#each flow?.members ?? [] as m (m.id)}
					<option value={m.id}>{m.name}</option>
				{/each}
			</select>
		{/snippet}
		<!-- 檢視畫面的進度條（#330）：手機在播放列上面，橫拿的 iPad（一般版面）的檢視模式在場地下面 -->
		{#snippet scrubBar()}
			<ScrubBar
				{flow}
				sec={playback.sec}
				valuetext={position ? `${position.segment}${position.at ? ` ${position.at}` : ''}` : m.editor_no_segments()}
				tip={position?.at || position?.segment || ''}
				onseek={(s) => playback.seek(s)}
				onhold={() => playback.pauseForScrub()}
				onrelease={() => playback.resumeAfterScrub()}
				range={playback.range?.b != null ? { a: playback.range.a, b: playback.range.b } : null}
				repeat={playback.repeat}
				fractionAt={scrubAt}
			/>
		{/snippet}
		{#snippet transport()}
			{#snippet repeatPass()}
				{#if playback.repeat}
					<span class="repeat-pass" id="repeat-pass">{repeatPassText}</span>
				{/if}
			{/snippet}
			{#snippet board()}
				<span class="pos" aria-label={m.editor_position()}
					>{#if position}<span class="pos-seg">{position.segment}</span
						>{#if position.at}{' '}<span class="pos-at">{position.at}</span>{/if}{:else}<span class="pos-seg">{m.editor_no_segments()}</span>{/if}</span
				>
				{#if playback.waitSeconds}
					<span class="clock countdown" id="repeat-countdown" role="timer">{m.editor_back_to_a_in({ seconds: playback.waitSeconds })}</span>
				{:else}
					<span class="clock">{clockText(playback.sec)} <i>/ {clockText(totalSeconds(flow))}</i></span>
				{/if}
				{@render repeatPass()}
			{/snippet}
			{#snippet arrangeControls()}
				{#snippet repeatSettings()}
					<div class="repeat-settings">
						<span class="repeat-count">
							<label>
								{m.editor_passes()}
								<input type="number" data-scratch min="0" step="1" placeholder="∞"
									aria-label={m.editor_repeat_count()} disabled={!playback.repeat}
									value={playback.repeatCount || ''} onchange={(e) => applyRepeatCount(e.currentTarget)}
									onkeydown={(e) => { if (e.key === 'Enter' && !composing(e)) applyRepeatCount(e.currentTarget); }} />
							</label>
							<button type="button" class="repeat-infinite" disabled={!playback.repeat}
								title={m.editor_repeat_unlimited()} aria-label={m.editor_repeat_unlimited()}
								aria-pressed={playback.repeatCount === 0} onclick={() => playback.setRepeatCount(0)}>∞</button>
						</span>
						<label class="repeat-pause">
							{m.editor_pause_after_b()}
							<input type="number" data-scratch min="0" step="1"
								aria-label={m.editor_pause_after_b_seconds()} disabled={!playback.repeat}
								value={playback.repeatPauseSec} onchange={(e) => applyRepeatPause(e.currentTarget)}
								onkeydown={(e) => { if (e.key === 'Enter' && !composing(e)) applyRepeatPause(e.currentTarget); }} />
							{m.editor_seconds_unit()}
						</label>
					</div>
				{/snippet}
				<!-- 節拍器、重複：電腦放在播放列上；手機的播放列只有一排，收在「⋯」裡 -->
				{#snippet toggles()}
					<label class="toggle metronome" title={m.editor_metronome_title()}>
						<input
							type="checkbox"
							checked={playback.metronome}
							onchange={(e) => playback.setMetronome(e.currentTarget.checked)}
						/>
						<Icon name="metronome" /><span class="short-hide">{m.editor_metronome()}</span>
					</label>
					<span class="repeat-group">
						<label class="toggle repeat" title={repeatTitle()}>
							<input
								type="checkbox"
								checked={playback.repeat}
								disabled={!playback.canRepeat}
								onchange={(e) => playback.setRepeat(e.currentTarget.checked)}
							/>
							<Icon name="repeat" /><span class="short-hide">{m.editor_repeat()}</span>
						</label>
						<!-- 重複範圍：A、B 放在播放頭（播放中也能按），✕ 拿掉 -->
						<button
							type="button"
							class="ab set-end"
							aria-label={m.editor_set_a()}
							title={!flow.segments.length || playback.canSetA ? m.editor_set_a() : m.editor_set_a_at_end()}
							disabled={!playback.canSetA}
							onclick={() => playback.setA()}>A</button
						>
						<button
							type="button"
							class="ab set-end"
							aria-label={m.editor_set_b()}
							title={playback.range ? (playback.canSetB ? m.editor_set_b() : m.editor_set_b_before_a()) : m.editor_set_a_first()}
							disabled={!playback.canSetB}
							onclick={() => playback.setB()}>B</button
						>
						<button type="button" class="ab" aria-label={m.editor_clear_range()} title={m.editor_clear_range()} disabled={!playback.range} onclick={() => playback.clearRange()}>✕</button>
					</span>
					{#if !narrow}
						<div hidden={repeatSettingsCrowded} {@attach fitRepeatSettings}>{@render repeatSettings()}</div>
					{/if}
				{/snippet}
				{#if narrow}
					<!-- 手機跳時間（#228）：上一個／下一個八拍夾著時間；點時間打「3-1」跳過去。只是看，不改流程。「回開頭」在「⋯」裡 -->
					<button type="button" class="step" aria-label={m.editor_prev_eight()} onclick={() => playback.step(-1, true)}>‹</button>
					{#if jumpText === null}
						<button
							type="button"
							class="board"
							aria-label={m.editor_jump()}
							aria-describedby={playback.waitSeconds ? 'repeat-countdown' : undefined}
							title={m.editor_jump_title()}
							disabled={!flow.segments.length}
							onclick={() => (jumpText = '')}>{@render board()}</button
						>
					{:else}
						<div class="jump-to">
							<input
								type="text"
								aria-label={m.editor_jump()}
								aria-describedby={playback.repeatPass ? 'repeat-pass' : undefined}
								data-scratch
								placeholder={m.editor_jump_placeholder()}
								enterkeyhint="go"
								autocomplete="off"
								bind:value={jumpText}
								oninput={() => (jumpError = '')}
								onkeydown={jumpKey}
								onblur={closeJump}
								{@attach (el) => el.focus()}
							/>
							{@render repeatPass()}
							{#if jumpError}<p class="jump-error" {@attach revealAlert(jumpError)}>{jumpError}</p>{/if}
						</div>
					{/if}
					<button type="button" class="step" aria-label={m.editor_next_eight()} onclick={() => playback.step(1, true)}>›</button>
				{:else}
					{@render toggles()}
					<!-- 換一支流程就重開：打到一半的書籤名字不帶過去 -->
					{#key opened}<Bookmarks place="bar" bind:this={bookmarkBar} />{/key}
				{/if}
				<select
					class="speed"
					aria-label={m.editor_speed()}
					title={m.editor_speed_title()}
					value={String(playback.rate)}
					onpointerdown={() => (speedByPointer = true)}
					onkeydown={() => (speedByPointer = false)}
					onchange={(e) => {
						playback.setRate(Number(e.currentTarget.value));
						// 用滑鼠選完：焦點移到播放鈕，直接按空白鍵就播（U74）。用鍵盤換的留在選單，方向鍵可以接著換
						if (speedByPointer && playButton && !playButton.disabled) playButton.focus();
					}}
				>
					{#each SPEEDS as rate (rate)}<option value={String(rate)}>{rate}x</option>{/each}
				</select>
				<button
					type="button"
					class="more"
					aria-label={m.editor_more_playback()}
					title={m.editor_more_playback()}
					aria-expanded={moreOpen}
					bind:this={moreBtn}
					onclick={(e) => ((popByKey = e.detail === 0), (moreOpen = !moreOpen))}>⋯</button
				>
				<!-- 小窗放在「⋯」下面、右邊對齊；點外面（點「⋯」自己是開關）、按 Esc 就收（popover.svelte.ts） -->
				{#if moreOpen}
					<div
						class="more-pop"
						role="group"
						aria-label={m.editor_more_playback()}
						{@attach popover({ place: below(moreBtn!, { gap: 6, align: 'right', flip: true }), close: closeMore, inside: [moreBtn], closeOnFocusOut: true })}
						{@attach popKeys(POP_ITEMS, popByKey)}
					>
						{#if narrow}
							<div class="more-play">
								<button
									type="button"
									aria-label={m.editor_to_start()}
									onclick={() => {
										moreOpen = false;
										playback.toStart();
									}}>⏮ {m.editor_to_start()}</button
								>
								{@render toggles()}
							</div>
							<hr />
						{/if}
						{#if narrow || repeatSettingsCrowded}{@render repeatSettings()}{/if}
						<label class="latency">
							<span class="latency-text">{m.editor_latency()}</span>
							<input
								type="number"
								aria-label={m.editor_latency_ms()}
								step="10"
								min={-MAX_LATENCY_MS}
								max={MAX_LATENCY_MS}
								value={playback.latencyMs}
								onchange={(e) => applyLatency(e.currentTarget)}
								onkeydown={(e) => {
									if (e.key === 'Enter') applyLatency(e.currentTarget);
								}}
							/>
							<span class="unit" aria-hidden="true">{m.editor_ms()}</span>
						</label>
						<p class="more-hint">
							{playback.speakerName === null
								? m.editor_latency_hint()
								: m.editor_latency_hint_app({ speaker: playback.speakerName })}
						</p>
						{#if playback.speakerDebug}
							<!-- 開發版的 App 才有（#388、#390），上架版沒有，不翻譯 -->
							<p class="more-hint" {@attach readWebLatency}>
								系統延遲：殼 {Math.round(playback.systemLatencyMs)} ms／網頁 {webLatencyMs} ms
							</p>
						{/if}
						<label class="return-on-stop">
							<input
								type="checkbox"
								checked={playback.returnOnStop}
								onchange={(e) => playback.setReturnOnStop(e.currentTarget.checked)}
								onkeydown={(e) => {
									// 小窗裡的勾選框：空白鍵照一般網頁勾、取消勾，不給頁面拿去播放
									if (e.key === ' ') e.stopPropagation();
								}}
							/>
							<span>{m.editor_return_on_stop()}</span>
						</label>
						<!-- 觸控螢幕沒有鍵盤：不寫 Shift＋空白鍵（U34） -->
						<p class="more-hint">{touchScreen ? m.editor_return_on_stop_hint_touch() : m.editor_return_on_stop_hint()}</p>
					</div>
				{/if}
			{/snippet}
			{@const playLabel = playback.canPause ? m.editor_pause() : musicLoading ? m.editor_music_loading() : m.editor_play()}
			{@const playHint = view === 'practice' ? playLabel : m.editor_play_title()}
			<div class="transport">
				<button
					type="button"
					class="play"
					data-plays-on-space
					bind:this={playButton}
					class:on={playback.canPause}
					class:loading={musicLoading}
					aria-label={playLabel}
					aria-describedby={playback.repeatPass ? 'repeat-pass' : undefined}
					title={musicLoading ? m.editor_music_loading() : flow.segments.length ? playHint : m.editor_add_segment_first()}
					disabled={(!flow.segments.length && !playback.canPause) || musicLoading}
					onclick={() => playback.toggle()}><Icon name={playback.canPause ? 'pause' : 'play'} size={18} /></button
				>
				{#if !narrow || view === 'practice'}
					<div class="board">{@render board()}</div>
				{/if}
				{#if !narrow}
					<!-- 切到練習只收起編排控制，回來還能接著打書籤名字。 -->
					<div class="arrange-controls" hidden={view === 'practice'}>{@render arrangeControls()}</div>
				{:else if view === 'edit'}
					{@render arrangeControls()}
				{/if}
			</div>
		{/snippet}
		<!-- 進編輯器時焦點放在這裡（U51）：螢幕報讀器念出在編哪一支；畫面上看不到（流程名字在上方列） -->
		{#key opened}<h1 class="sr-only" tabindex="-1" {@attach enterFocus}>{m.page_title({ page: flow.name })}</h1>{/key}
		<!-- 鍵盤用的捷徑（U27）：上方列、場地、右邊欄要按很多下 Tab 才到下一區。平常藏著，Tab 到哪一顆它才出現。
		     右邊欄跳到選中的分頁（檢視模式沒有分頁，跳到右邊欄本身） -->
		{#if view === 'edit' && !narrow}
			<button type="button" class="skip" onclick={() => fieldHost?.focus()}>{m.editor_skip_field()}</button>
			<button
				type="button"
				class="skip"
				onclick={() => (session.editable ? document.getElementById(`tab-${editor.inspectorTab}`) : inspectorHost)?.focus()}
				>{m.editor_skip_sidebar()}</button
			>
			<button type="button" class="skip" onclick={() => timelineHost?.focus()}>{m.editor_skip_timeline()}</button>
		{/if}
		<!-- 檢視模式時上方列換成紫色：整個畫面一看就知道現在只能看 -->
		<header class="topbar" class:viewing={session.viewing && view === 'edit' && !narrow} bind:this={topbar}>
			<div class="title">
				<!-- 窄螢幕的「選單」只畫圖示：上方列只有一排，字留給流程名字 -->
				<button
					type="button"
					class="menu"
					title={m.editor_menu()}
					aria-haspopup="dialog"
					aria-expanded={menuOpen}
					bind:this={menuBtn}
					onclick={(e) => ((popByKey = e.detail === 0), (menuOpen = !menuOpen))}><Icon name="menu" /><span class={narrow ? 'sr-only' : 'tight-hide'}>{m.editor_menu()}</span></button
				>
				<!-- 小窗放在「選單」下面、左邊對齊；跟「⋯」小窗一樣：點外面（點「選單」自己是開關）、按 Esc 就收（popover.svelte.ts）。
				     是 dialog（跟 aria-haspopup 一樣）：Tab 到裡面的項目按空白鍵是按下它，不拿去播放（key-owner.ts） -->
				{#if menuOpen}
					<div
						class="menu-pop"
						role="dialog"
						aria-label={m.editor_menu()}
						{@attach popover({ place: below(menuBtn!, { gap: 6, align: 'left', flip: true }), close: closeMenu, inside: [menuBtn], closeOnFocusOut: true })}
						{@attach popKeys(POP_ITEMS, popByKey)}
					>
						{#if narrow}
							<!-- 窄螢幕（手機的檢視畫面、練習）上方列只有一排：開啟、回首頁、存檔、分享、八拍表都收在這裡。不能編，沒有新建、流程設定 -->
							<!-- 雲端流程每一步都存了：沒有開啟、存檔（流程來源說的） -->
							{#if can.openFile.ok}
								<!-- 同一下點擊裡點選檔欄位：瀏覽器要使用者剛點過才肯跳選檔 -->
								<button type="button" onclick={() => fromMenu(() => menuFileInput?.click())}><Icon name="open" />{m.editor_open_file()}</button>
							{/if}
							<!-- 窄螢幕不能編，「新建」換成「回首頁」：本機流程留在草稿，列在最近的流程；雲端流程還有沒送到的步先問 -->
							<button type="button" onclick={() => fromMenu(goHome)}><Icon name="home" />{m.back_home()}</button>
							{#if can.save.ok}
								<!-- 練習的紀錄照樣要存 -->
								<button type="button" onclick={() => fromMenu(() => editor.file.save())}><Icon name="save" />{m.editor_save()}</button>
							{/if}
							{#if editor.file.canSend}
								<!-- 傳給別人（#385，只有 App）：分享選單送 .zip -->
								<button type="button" onclick={() => fromMenu(sendToOthers)}><Icon name="send" />{m.editor_send_to_others()}</button>
							{/if}
							{#if can.share.ok}
								<button type="button" onclick={() => fromMenu(() => (shareOpen = true))}><Icon name="people" />{m.editor_share()}</button>
							{/if}
							<!-- 誰開著（#253）：上方列放不下頭像，一人一行寫名字和在編輯還是檢視；自己不列 -->
							{#if cloud?.present.length}
								<ul class="present-rows" aria-label={m.editor_present()}>
									{#each cloud.present as p, i (p.userId)}
										<li>
											<span class="present-face" style:--face={faceColor(p.userId)} aria-hidden="true">{presentLetters[i]}</span>
											{p.editing ? m.editor_present_editing({ name: p.name }) : m.editor_present_viewing({ name: p.name })}
										</li>
									{/each}
								</ul>
							{/if}
							<hr />
							<button type="button" onclick={() => fromMenu(() => (printOpen = true))}><Icon name="print" />{m.editor_eight_sheet()}</button>
							<!-- 電腦的視窗縮太小：「輸出影片」留著、是灰的，寫出原因（U105）。手機、iPad、App 放大視窗也做不了，照樣不出現；練習跟寬的一樣沒有 -->
							{#if view === 'edit' && !touchScreen && !inApp}
								<button type="button" disabled aria-describedby="menu-video-why"><Icon name="video" />{m.editor_export_video()}</button>
								<p class="menu-why" id="menu-video-why">{m.editor_video_window_small()}</p>
							{/if}
						{:else}
							<!-- 雲端流程每一步都存了：沒有開啟、新建，換成下載（擁有者、編輯者）（流程來源說的） -->
							{#if can.download.ok}
								<button type="button" onclick={() => fromMenu(() => editor.file.download())}><Icon name="download" />{m.editor_download()}</button>
							{/if}
							{#if can.openFile.ok}
								<!-- 同一下點擊裡點選檔欄位：瀏覽器要使用者剛點過才肯跳選檔 -->
								<button type="button" onclick={() => fromMenu(() => menuFileInput?.click())}><Icon name="open" />{m.editor_open_file()}</button>
							{/if}
							{#if can.newFlow.ok}
								<button type="button" onclick={() => fromMenu(() => editor.file.startNew())}><Icon name="new" />{m.editor_new()}</button>
							{/if}
							<!-- 回首頁（U10）：改過沒存的留在草稿裡、不問，到首頁換另一支最近的流程；新建是改過沒存的先問存不存 -->
							<button type="button" onclick={() => fromMenu(goHome)}><Icon name="home" />{m.back_home()}</button>
							{#if editor.file.canSend}
								<!-- 傳給別人（#385，只有 App）：分享選單送 .zip，給沒帳號、用本機流程的人用 LINE 傳 -->
								<button type="button" onclick={() => fromMenu(sendToOthers)}><Icon name="send" />{m.editor_send_to_others()}</button>
							{/if}
							{#if view === 'edit'}
								<hr />
								<!-- 輸出影片只在電腦：觸控螢幕（iPad）不出現，App 裡一律不出現（接了觸控板的 iPad 也是，#392）。檢視模式也能輸出（不改流程） -->
								{#if !touchScreen && !inApp}
									<button
										type="button"
										title={flow.segments.length ? m.editor_export_video() : m.editor_add_segment_first()}
										disabled={!flow.segments.length}
										onclick={() =>
											fromMenu(() => {
												// 輸出時不能播放：在播的先停
												playback.pause();
												videoOpen = true;
											})}><Icon name="video" />{m.editor_export_video()}</button
									>
								{/if}
								<button
									type="button"
									disabled={!session.editable}
									aria-describedby={session.editable ? undefined : 'menu-settings-why'}
									onclick={() => fromMenu(() => (settingsOpen = true))}><Icon name="settings" />{m.editor_flow_settings()}</button
								>
								<!-- 檢視模式灰掉：寫為什麼（U92）。只能看的（檢視者、有新版、斷線）寫那個原因，因為「編輯」也按不了 -->
								{#if !session.editable}
									<p class="menu-why" id="menu-settings-why">{session.readOnly || (viewOnly ? m.editor_view_only() : m.editor_flow_settings_view_only())}</p>
								{/if}
							{/if}
						{/if}
						<hr />
						<!-- 名詞對照表能加、改、刪自訂任務角色：只在能編的時候有（檢視模式的右邊欄也沒有它） -->
						{#if !narrow && view === 'edit' && session.editable}
							<button type="button" onclick={() => fromMenu(() => (glossaryOpen = true))}><Icon name="glossary" />{m.roles_view_glossary()}</button>
						{/if}
						<a href={guideHref} target={GUIDE_TARGET} onclick={() => fromMenu(() => {})}><Icon name="help" />{m.editor_guide()}</a>
					</div>
				{/if}
				{#if can.openFile.ok}
					<input
						bind:this={menuFileInput}
						class="menu-file"
						type="file"
						aria-label={m.editor_open_file()}
						aria-hidden="true"
						tabindex="-1"
						onclick={pickOpen}
						onchange={open}
					/>
				{/if}
				<b title={flow.name}>{flow.name}</b>
				<!-- 登入時本機流程寫「這台」：分得出這支只在這台電腦、還沒傳上雲端 -->
				{#if can.here.ok}<span class="here-tag" title={m.home_here_hint()}>{m.home_here()}</span>{/if}
				<!-- 「未存」的位置一直留著：出現時不把「編排｜練習」推走。斷線時瀏覽器說沒有網路就寫「沒有網路」，跟練習頁那一條一樣（#436 U148） -->
				<span class="unsaved-slot"
					>{#if can.status === 'offline_copy' || can.status === 'disconnected'}<span class="cloud-offline"
							>{cloud?.switched
								? `⚠ ${m.editor_switched()}`
								: can.status === 'offline_copy' || !online
								? `⚠ ${m.editor_offline()}`
								: cloud?.link === 'expired'
									? `⚠ ${m.editor_signed_out()}`
									: `⚠ ${m.editor_disconnected()}`}</span
						>{:else if can.status === 'saving' || can.status === 'saved'}<span class="cloud-saved"
							>{can.status === 'saving' ? m.editor_saving() : `✓ ${m.editor_saved()}`}</span
						>{:else if can.status === 'unsaved'}<span class="unsaved" title={m.editor_unsaved_title({ keys: both(KEYS.save) })}>{m.editor_unsaved()}</span
						>{/if}</span
				>
				<!-- 用分享連結看的沒有練習頁（看不到成功率） -->
				{#if can.practice.ok}
					<div class="view" role="group" aria-label={m.editor_view_group()}>
						<!-- 窄的上方列（1024 寬、觸控 1180 寬）畫短的字（data-short，CSS 換）：英文「Choreography」太長，流程名字被擠到只剩「E.」（B21）。
						     念的照舊是整個字（aria-label） -->
						<button type="button" aria-pressed={view === 'edit'} aria-label={m.editor_arrange()} data-short={m.editor_arrange_short()} onclick={() => setView('edit')}
							><span class="long">{m.editor_arrange()}</span></button
						>
						<button type="button" aria-pressed={view === 'practice'} onclick={() => setView('practice')}>{m.editor_practice()}</button>
					</div>
				{/if}
			</div>

			<!-- 編排時手機播放區在場地下面；練習的播放鍵留在上方，記全上時也按得到。 -->
			{#if !narrow || view === 'practice'}
				{@render transport()}
			{/if}

			{#if !narrow}
			<div class="actions">
				<!-- 練習時沒有復原、重做：復原只退編排的修改，在練習畫面看不到退了什麼，還可能弄掉紀錄 -->
				{#if view === 'edit'}
					<!-- 檢視模式：只能看、只能播放。改流程的指令由 session 擋下，不只是藏按鈕 -->
					<!-- 兩格都看得到，現在的那格是白的：一眼看得出現在是哪個模式、按哪裡換 -->
					<div class="mode" role="group" aria-label={m.editor_mode_group()}>
						<button type="button" aria-pressed={!session.viewing} title={m.editor_edit()} disabled={viewOnly} onclick={() => (session.viewing = false)}
							><Icon name="pencil" /><span class="tight-hide">{m.editor_edit()}</span></button
						>
						<button
							type="button"
							aria-pressed={session.viewing}
							title={m.editor_view_mode_title()}
							onclick={() => (session.viewing = true)}><Icon name="eye" /><span class="tight-hide">{m.editor_view()}</span></button
						>
					</div>
					<!-- 檢視時復原、重做不拿掉，只變灰：換模式時旁邊的按鈕不會跑 -->
					<button
						type="button"
						class="ghost"
						title={stepTitle('undo', session.undoLabel, both(KEYS.undo))}
						disabled={!session.editable || !session.canUndo}
						onclick={undo}
						><Icon name="undo" /><span class="sr-only">{m.editor_undo()}</span></button
					>
					<button
						type="button"
						class="ghost"
						title={stepTitle('redo', session.redoLabel, both(KEYS.redo))}
						disabled={!session.editable || !session.canRedo}
						onclick={redo}><Icon name="redo" /><span class="sr-only">{m.editor_redo()}</span></button
					>
					<span class="sep" aria-hidden="true"></span>
				{/if}
				<!-- 八拍表的字一直留著：使用說明都叫它「八拍表」，只有印表機圖示認不出來 -->
				<button type="button" class="ghost" title={m.editor_eight_sheet()} onclick={() => (printOpen = true)}
					><Icon name="print" /><span class="tightest-hide">{m.editor_eight_sheet()}</span></button
				>
				{#if !can.save.ok}
					<span class="sep" aria-hidden="true"></span>
					<!-- 雲端流程每一步都存了：沒有存檔，換成回首頁（下載在選單裡） -->
					<button type="button" class="ghost" onclick={goHome}><Icon name="home" />{m.editor_home()}</button>
					<!-- 誰開著（#253）：別人的頭像放在「分享」左邊，一人一個顏色，右下小圖示是在編輯（筆）還是檢視（眼睛）；自己不列 -->
					{#if cloud?.present.length}
						<ul class="present" aria-label={m.editor_present()}>
							{#each cloud.present as p, i (p.userId)}
								{@const doing = p.editing ? m.editor_present_editing({ name: p.name }) : m.editor_present_viewing({ name: p.name })}
								<li class="present-face" style:--face={faceColor(p.userId)} title={doing} aria-label={doing}>
									<span aria-hidden="true">{presentLetters[i]}</span>
									<span class="present-mode" aria-hidden="true"><Icon name={p.editing ? 'pencil' : 'eye'} size={10} /></span>
								</li>
							{/each}
						</ul>
					{/if}
					<!-- 放在原本存檔的地方；每個人都叫「分享」，不是擁有者打開是只能看的名單。用分享連結看的沒有 -->
					{#if can.share.ok}
						<button type="button" class="primary" onclick={() => (shareOpen = true)}><Icon name="people" />{m.editor_share()}</button>
					{/if}
				{:else}
					<!-- 登入時存檔左邊：按了直接傳，不先問（傳上去不會弄丟東西） -->
					{#if can.upload.ok}
						<button type="button" class="ghost" title={m.editor_upload()} onclick={() => editor.file.upload()}
							><Icon name="cloud" /><span class="upload-text">{m.editor_upload()}</span></button
						>
					{/if}
					<button type="button" class="save primary" title={both(KEYS.save)} onclick={() => editor.file.save()}><Icon name="save" />{m.editor_save()}</button>
				{/if}
			</div>
			{/if}
			<!-- 斷網打開的離線副本（#261）：上方列下面一整條灰的，編排、手機都看得到；練習畫面只留記錄頁那一條（#436 U148） -->
			{#if editor.file.source.kind === 'offline' && view !== 'practice'}
				<p class="copy-bar" role="status" aria-label={m.editor_offline()}>
					{m.editor_offline_copy({ time: draftTime(new Date(editor.file.source.savedAt)) })}
				</p>
			{/if}
			<!-- 用分享連結看的（#437）：不連房間、不會自動更新，同一個位置寫是幾點打開時的樣子、要重新整理 -->
			{#if editor.file.source.kind === 'link'}
				<p class="copy-bar" role="status">{m.editor_link_view({ time: draftTime(new Date(editor.file.source.openedAt)) })}</p>
			{/if}
		</header>

		<!-- 編排區和練習畫面：換一份流程就整個重開。時間軸、泳道、右邊欄的捲動，場地的放大，還沒送出的加隊員名單
		     都不帶到別的檔（跟著流程、切頁要留的放在 session.view） -->
		{#key opened}
		{#if narrow}
			{#if view === 'edit'}
				<!-- 手機的檢視畫面：上面場地、中間播放鈕、下面前後八拍（這個和下一個）。只能看、只能播放；場上的人拖不動 -->
				<main class="phone-view">
					<div class="phone-field">
						<!-- 點了場上的人：這裡換成寫他的名字和這個八拍做什麼；點空白的地方換回站位名稱 -->
						<div class="formation-now">{tappedWho || whyText(formationNowWhy(flow, playback.sec))}</div>
						<Field
							field={flow.field}
							members={flow.members}
							markers={memberMarkers(flow)}
							positions={positionsAt(flow, playback.sec)}
							levels={layersAt(flow, playback.sec)}
							controls={false}
							numberBand={PHONE_NUMBER_BAND}
							{toMeters}
							marked={myId ? [myId] : []}
							tapped={tappedWho ? tappedId : null}
							ontap={(id) => (tappedId = id)}
							playing={playback.playing}
							{peopleBounds}
							ghosts={trail.ghosts}
							walks={trail.walks}
							clashes={trail.clashes}
						/>
					</div>
					<!-- 進度條和播放列算同一格：手機的格子（直拿、橫拿）不用多一列 -->
					<div class="phone-play">
						{@render scrubBar()}
						{@render transport()}
					</div>
					<!-- 書籤那排一定佔一格（沒有書籤就是 0 高），「我」、前後八拍才不會被擠到別格 -->
					<div class="phone-marks"><Bookmarks place="phone" /></div>
					<div class="phone-me">
						{@render mePicker(m.editor_me_hint_sheet())}
					</div>
					<!-- 手機放不下五列：只放這個八拍和下一個；點動作名字，誰做這個動作接在下面 -->
					<div class="phone-eights">
						<NowEightCount
							{flow}
							memberId={myId}
							sec={playback.sec}
							before={0}
							after={1}
							onjump={(s) => playback.seek(s)}
							picked={session.selectedActionId}
							onpick={pickAction}
						/>
						{#if session.selectedAction}
							<div bind:this={pickedDetail}>
								<ActionDetail {flow} action={session.selectedAction} />
							</div>
						{/if}
					</div>
					<!-- 跟電腦的檢視模式同一個叫法；括號裡是為什麼不能編（雲端流程有新版、斷線時寫那個） -->
					<p class="phone-why">
						<Icon name="eye" />{#if appUpdate}<AppUpdateNote update={appUpdate} flowId={editor.file.cloudId ?? ''} />{:else}{cloud?.newVersion ? m.cloud_new_version() : cloud?.offline ? m.cloud_offline() : whyViewOnly ? m.editor_view_only_why({ why: whyViewOnly }) : m.editor_view_only()}{/if}
					</p>
					<!-- 提示浮在畫面最下面，不疊在場地上：手機的場地沒有空的地方，放哪都會蓋到條號或「正面／裁判」（N52） -->
					<div class="phone-toasts">{@render noticeToast()}</div>
				</main>
			{/if}
		{:else}
			<main
				class="field-host"
				class:viewing={session.viewing}
				hidden={view === 'practice'}
				aria-label={m.field_view_surface()}
				tabindex="-1"
				bind:this={fieldHost}
				{@attach watchFieldHostH}
			>
				{#if session.viewing}
					<!-- 左上角一直寫播放頭這一刻的站位（有人往下一張走了寫要去的那張） -->
					<div class="formation-now">{whyText(formationNowWhy(flow, playback.sec))}</div>
					<!-- 場地框一圈黃色，右上角寫清楚：像 Notion 鎖住頁面時名字旁邊的「Locked」 -->
					<div class="view-badge">
						<Icon name="eye" />{#if appUpdate}<AppUpdateNote update={appUpdate} flowId={editor.file.cloudId ?? ''} />{:else}{cloud?.newVersion ? m.cloud_new_version() : cloud?.offline ? (cloud.switched ? m.editor_switched_view() : cloud.link === 'expired' ? m.editor_signed_out_view() : m.editor_disconnected_view()) : m.editor_view_only()}{/if}
					</div>
				{/if}
				<Field
					bind:this={fieldView}
					field={flow.field}
					members={flow.members}
					markers={memberMarkers(flow)}
					positions={positionsAt(flow, playback.sec)}
					levels={layersAt(flow, playback.sec)}
					{toMeters}
					rail={session.editable}
					marked={!session.editable && myId ? [myId] : []}
					playing={playback.playing}
					{peopleBounds}
					ghosts={trail.ghosts}
					walks={trail.walks}
					clashes={trail.clashes}
					badges={squadBadges}
				>
					{#snippet below()}
						{#if groupingAction && flow}
							<SquadBar action={groupingAction} />
						{/if}
					{/snippet}
					{#snippet railHead()}
						{#if touchScreen || timelineDivider.px !== null || inspectorDivider.px !== null}
							<div class="select-tools">
								{#if touchScreen}
									<label class="toggle-btn" title={m.editor_multi_select_title()}>
										<input type="checkbox" bind:checked={session.multiSelect} />{m.editor_multi_select()}
									</label>
									<button type="button" disabled={!session.anySelected} onclick={() => session.clearSelection()}>{m.editor_clear_selection()}</button>
								{/if}
								{#if timelineDivider.px !== null || inspectorDivider.px !== null}
									<button type="button" class="ghost" onclick={resetLayout}>{m.editor_reset_layout()}</button>
								{/if}
							</div>
						{/if}
					{/snippet}
					{#snippet railTop()}
						{#if flow}
							<FormationEditor />
						{/if}
						{#if warnings.length}
							<!-- 一條一行、有小標題；能改設定時點一條就打開流程設定，焦點在那條規則的數字 -->
							<ul class="warn" aria-label={m.editor_rule_warnings()}>
								{#each warnings as w (w.rule)}
									<li>
										{#if view === 'edit' && session.editable}
											<button
												type="button"
												title={m.editor_rule_warning_title()}
												onclick={() => {
													settingsFocus = w.rule;
													settingsOpen = true;
												}}
												><Icon name="warn" /><span
													><b>{whyText(w.title)}</b>{whyText(w.text)}<small class="rule-note">{m.editor_rule_reminder()}</small></span
												></button
											>
										{:else}
											<span class="row"><Icon name="warn" /><span><b>{whyText(w.title)}</b>{whyText(w.text)}</span></span>
										{/if}
									</li>
								{/each}
							</ul>
						{:else if flow && !flow.timeRules.on}
							<!-- 關掉的規則警告：看得出是關著的，能改設定時點了到流程設定的開關 -->
							<div class="warn off">
								{#if view === 'edit' && session.editable}
									<button
										type="button"
										onclick={() => {
											settingsFocus = 'on';
											settingsOpen = true;
										}}><Icon name="warn" /><span><b>{m.editor_rules_off()}</b>{m.editor_rules_off_click()}</span></button
									>
								{:else}
									<span class="row"><Icon name="warn" /><span><b>{m.editor_rules_off()}</b>{m.editor_rules_off_hint()}</span></span>
								{/if}
							</div>
						{/if}
						{#if flow}
							<RuleSummary {flow} clashes={allClashes} />
						{/if}
						{#if flow}
							{@const stacked = stackedAt(flow, playback.sec)}
							{#if stacked.length}
								<p class="hint-warn" role="note">
									{m.editor_stacked({ names: stackedNames(stacked) })}
								</p>
							{/if}
							<CueOverlay {flow} />
						{/if}
					{/snippet}
				{#if flow.members.length === 0}
					<div class="field-empty">
						<b>{m.editor_field_empty()}</b>
						<!-- 檢視模式沒有「隊員」分頁、拖不動：不教怎麼加人、拖人（U116） -->
						{#if session.editable}<span>{m.editor_field_empty_hint()}</span>{/if}
					</div>
				{/if}
				<!-- 場上的確認框和提示：找一個不蓋住場上的人、條號、「正面／裁判」、選人工具列的地方
				     （標了 data-keep-visible 的都躲，先試上面那一條，見 dodgeKeepVisible） -->
				<div
					class="field-toasts"
					{@attach dodgeKeepVisible(() => [session.notice, session.ask.question, session.selectedMemberIds, playback.sec, flow])}
				>
					{#if session.ask.question}
						<div class="toast-confirm">
							<ConfirmList ask={session.ask} />
						</div>
					{/if}
					{@render noticeToast()}
				</div>
				</Field>
				{#if session.viewing}
					<div class="view-scrub">{@render scrubBar()}</div>
				{/if}
			</main>

			<aside
				class="inspector"
				class:viewing={!session.editable}
				aria-label={m.editor_sidebar()}
				hidden={view === 'practice'}
				tabindex="-1"
				bind:this={inspectorHost}
			>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex (可以聚焦、用 ←→ 調的分界，WAI-ARIA 的 separator 就是這樣用) -->
				<div
					class="col-split"
					role="separator"
					aria-orientation="vertical"
					aria-label={m.editor_sidebar_divider()}
					aria-valuenow={inspectorPx}
					aria-valuemin={INSPECTOR_MIN_PX}
					tabindex="0"
					title={session.editable ? m.editor_sidebar_divider_title() : m.editor_sidebar_divider_title_view()}
					{@attach inspectorDivider.attach}
				></div>
				<!-- svelte-ignore a11y_interactive_supports_focus (焦點在裡面的分頁上，←→ 從分頁冒上來；分頁列本身不用停) -->
				<div class="tabs" role="tablist" aria-label={m.editor_sidebar()} hidden={!session.editable} onkeydown={tabKey}>
					<button
						type="button"
						role="tab"
						id="tab-action"
						aria-selected={editor.inspectorTab === 'action'}
						aria-controls="panel-action"
						tabindex={editor.inspectorTab === 'action' ? 0 : -1}
						onclick={() => (editor.inspectorTab = 'action')}><Icon name="bolt" />{m.editor_skill()}</button
					>
					<button
						type="button"
						role="tab"
						id="tab-members"
						aria-selected={editor.inspectorTab === 'members'}
						aria-controls="panel-members"
						tabindex={editor.inspectorTab === 'members' ? 0 : -1}
						onclick={() => (editor.inspectorTab = 'members')}
						><Icon name="people" />{m.editor_athletes()}<span class="count">{flow.members.length}</span></button
					>
				</div>
				<div class="panel" id="panel-action" role="tabpanel" aria-labelledby="tab-action" hidden={!session.editable || editor.inspectorTab !== 'action'}>
					<MemberPicker />
					<WalkForm />
					<ActionForm {cellAt} onopensegment={(id) => ((openSegmentId = id), (openSegmentFile = null))} />
				</div>
				<div class="panel" id="panel-members" role="tabpanel" aria-labelledby="tab-members" hidden={!session.editable || editor.inspectorTab !== 'members'}>
					<MemberPanel />
				</div>
				<!-- 檢視模式：右邊欄只放看的東西。編輯的分頁、表單藏起來不拆掉，切回編輯時原樣回來 -->
				{#if !session.editable}
					<div class="panel view-panel">
						<div class="view-me">{@render mePicker(m.editor_me_hint_nearby())}</div>
						<NowEightCount
							{flow}
							memberId={myId}
							sec={playback.sec}
							before={1}
							after={3}
							onjump={(s) => playback.seek(s)}
							picked={session.selectedActionId}
							onpick={pickAction}
						/>
						{#if session.selectedAction}
							<div bind:this={pickedDetail}><ActionDetail {flow} action={session.selectedAction} /></div>
						{:else}
							<p class="view-hint">{m.editor_view_hint()}</p>
						{/if}
					</div>
				{/if}
			</aside>

			<!-- svelte-ignore a11y_no_noninteractive_tabindex (可以聚焦、用 ↑↓ 調的分界，WAI-ARIA 的 separator 就是這樣用) -->
			<div
				class="split"
				hidden={view === 'practice'}
				role="separator"
				aria-orientation="horizontal"
				aria-label={m.editor_timeline_divider()}
				aria-valuenow={timelineDivider.px ?? currentTimelineH()}
				aria-valuemin={TIMELINE_MIN_PX}
				tabindex="0"
				title={session.editable ? m.editor_timeline_divider_title() : m.editor_timeline_divider_title_view()}
				{@attach timelineDivider.attach}
			></div>

			<section class="timeline-host" aria-label={m.editor_timeline()} tabindex="-1" hidden={view === 'practice'} bind:this={timelineHost}>
				<Timeline
					onopensegment={(id, file) => {
						openSegmentId = id;
						openSegmentFile = file ?? null;
					}}
					clashes={allClashes}
				/>
			</section>
		{/if}
		{#if view === 'practice'}
			<div class="practice-host">
				<Practice date={practiceDate} ondate={(d) => (practiceDate = d)} {narrow} onarrange={viewOnly ? undefined : () => setView('edit')} />
				{@render noticeToast()}
			</div>
		{/if}
		{/key}
	</div>
	{#if openSegmentId}
		<!-- 開著時從時間軸點另一段：重開一個，打開時記的東西（BPM）照新的那段 -->
		{#key openSegmentId}
			<SegmentSettings
				segmentId={openSegmentId}
				file={openSegmentFile}
				{waveXToSec}
				onclose={() => {
					playback.stopPreview();
					openSegmentId = null;
				}}
			/>
		{/key}
	{/if}
	{#if settingsOpen}
		<FlowSettings
			focus={settingsFocus}
			onclose={() => {
				settingsOpen = false;
				settingsFocus = undefined;
			}}
		/>
	{/if}
	{#if glossaryOpen}
		<RoleGlossary onclose={() => (glossaryOpen = false)} />
	{/if}
	{#if videoOpen}
		<VideoExport
			{flow}
			{measure}
			onclose={() => (videoOpen = false)}
			onpickmusic={session.editable
				? (id) => {
						videoOpen = false;
						openSegmentId = id;
						openSegmentFile = null;
					}
				: undefined}
		/>
	{/if}
	<!-- 開著時換別人登入了（#447）：不能分享了，開著的也不畫（上面的 $effect 關掉） -->
	{#if shareOpen && editor.file.cloudId && can.share.ok}
		<ShareDialog flowId={editor.file.cloudId} flowName={flow.name} onclose={() => (shareOpen = false)} />
	{/if}
	{#if printOpen}
		<!-- 手機的檢視畫面看不出電腦版場上選了誰（從寬變窄還留著）：手機一律先帶「我」（U115） -->
		<PrintSheet
			{flow}
			selected={!narrow && session.selectedMemberIds.length === 1 ? session.selectedMemberIds[0] : myId || null}
			onclose={() => (printOpen = false)}
		/>
	{/if}
	{#if editor.file.asking}
		{@const changes = editor.file.askingChanges}
		{@const unsaved = editor.file.askingToOpen ? m.editor_unsaved_open({ name: flow.name }) : m.editor_unsaved_leave({ name: flow.name })}
		<!-- 改過沒存：問存不存（打了還沒送出的字多說一句）；只有打了還沒送出的字、還沒回答的確認：沒有「先存檔」（B25） -->
		{@const message = !changes
			? m.editor_unsent_leave({ name: flow.name })
			: editor.file.askingTyped
				? joinSentences([unsaved, m.editor_unsent_also()])
				: unsaved}
		<!-- 真的對話框：Escape、點背景＝取消，焦點先放在「取消」，關掉後回到按的按鈕 -->
		<Modal label={message} class="discard-box" onclose={() => editor.file.answer('cancel')}>
			{#snippet children()}
				<ConfirmList
					{message}
					items={[]}
					confirmLabel={changes ? m.editor_discard_continue() : m.editor_drop_typed()}
					onconfirm={() => editor.file.answer('discard')}
					extra={changes ? { label: m.editor_save_first(), onclick: () => editor.file.answer('save') } : undefined}
					oncancel={() => editor.file.answer('cancel')}
					focusCancel
				/>
			{/snippet}
		</Modal>
	{/if}
	{#if editor.file.tooBig}
		{@const big = editor.file.tooBig}
		<Modal label={m.editor_too_big_title()} class="discard-box too-big" onclose={() => editor.file.dismissTooBig()}>
			{#snippet children()}
				<h2>{m.editor_too_big_title()}</h2>
				<p>{m.editor_too_big({ segment: big.segment, mb: big.mb })}</p>
				<div class="too-big-actions">
					<button type="button" class="primary" data-autofocus onclick={() => editor.file.dismissTooBig()}>{m.editor_got_it()}</button>
				</div>
			{/snippet}
		</Modal>
	{/if}
	{#if toastOnTop}
		<!-- 對話框（段設定、八拍表…）開著時，提示浮在對話框上層：⌘Z 退了對話框外的東西也看得到退了什麼（U02） -->
		<div class="dialog-toast"><NoticeToast onundo={undo} /></div>
	{/if}
{:else}
	{#snippet startForm()}
		{#if narrow}
			<!-- 窄螢幕不能編：不放新建，最大的是「開啟流程檔」（docs/adr/0005-ipad-touch.md） -->
			<!-- 滑鼠（縮小的電腦視窗）：人已經在電腦上，不叫人用電腦，叫人放大視窗（U34） -->
			<p class="home-view-only"><Icon name="eye" />{touchScreen ? m.home_view_only() : m.home_view_only_desktop()}</p>
		{:else}
			<NewFlowForm oncreate={created} extra={account ? whereField : undefined} />
		{/if}
		<div class="home-open">
			{#if !narrow}<span>{m.home_have_file()}</span>{/if}
			<label class="open btn" class:primary={narrow}><Icon name="open" />{m.editor_open_file()}<input type="file" onclick={pickOpen} onchange={open} /></label>
		</div>
		{#if editor.file.openError}<p class="error" {@attach revealAlert(editor.file.openError)}>{editor.file.openError}</p>{/if}
	{/snippet}
	{#snippet whereField()}
		<fieldset class="where">
			<legend>{m.home_save_to()}</legend>
			<label
				><input type="radio" name="save-to" value="cloud" bind:group={saveTo} disabled={!online} /><b>{m.home_cloud()}</b>
				<small>{online ? m.home_cloud_hint() : m.home_cloud_offline()}</small></label
			>
			<label
				><input type="radio" name="save-to" value="here" bind:group={saveTo} /><b>{m.home_here()}</b>
				<small>{m.home_here_hint()}</small></label
			>
		</fieldset>
	{/snippet}
	{#snippet resumeBar()}
		{#if editor.file.resume}
			{@const f = editor.file.resume}
			<!-- 重新整理前這個分頁在編的那支（U55）：首頁最上面寫出來，按「繼續編」打開，不用在最近的流程裡找 -->
			<p class="resume">
				<span>{f.unsaved ? m.home_resume_unsaved({ name: f.name }) : m.home_resume({ name: f.name })}</span>
				<button type="button" class="primary" onclick={() => editor.file.openRecent(f.id)}>{m.home_resume_open()}</button>
			</p>
		{/if}
	{/snippet}
	{#snippet recentList()}
		<ul aria-labelledby="recent-title">
			{#each editor.file.recent as f (f.id)}
				<!-- 同名的不只一支：「丟掉」也寫最後改的時間，聽得出是哪一支 -->
				{@const { text: edited, twin } = recentEdited(f)}
				<li data-recent={f.id}>
					<button type="button" class="recent-open" onclick={() => editor.file.openRecent(f.id)}>
						<span class="recent-name" title={f.name}>{f.name}</span>
						<span class="recent-meta" id="recent-meta-{f.id}"
							>{recentMeta([
								edited,
								twin ? (f.members === 1 ? m.home_people_one : m.home_people)({ n: f.members }) : '',
								twin ? clockText(f.seconds) : '',
								f.busy ? m.home_busy() : f.unsaved ? m.home_unsaved() : ''
							])}</span
						>
					</button>
					<!-- 另一個分頁正在編的丟不掉：灰的，報讀唸旁邊寫的「另一個分頁正在編」（U62） -->
					<button type="button" class="link recent-drop" aria-label={m.home_discard_named({ which: twin ? m.home_quoted_when({ name: f.name, when: edited }) : m.home_quoted({ name: f.name }) })}
						disabled={f.busy} aria-describedby={f.busy ? `recent-meta-${f.id}` : undefined}
						onclick={() => (discarding = f)}>{m.home_discard()}</button
					>
				</li>
			{:else}
				<li class="empty">{inApp ? m.home_none_yet_app() : m.home_none_yet()}</li>
			{/each}
		</ul>
		{#if editor.file.unsavedOverLimit}
			<p class="recent-note" role="status">
				{(editor.file.unsavedOverLimit === 1 ? m.home_unsaved_over_limit_one : m.home_unsaved_over_limit)({ n: editor.file.unsavedOverLimit })}
			</p>
		{/if}
		<!-- App 裡不寫「這個瀏覽器」，多一句同一台的 App 和瀏覽器各存各的（#392） -->
		<p class="recent-note">{inApp ? m.home_draft_note_app({ device: appDevice() }) : m.home_draft_note()}</p>
	{/snippet}
	{#if editor.file.reopening}
		<!-- App 打開時正在回上次那支（#378）：不先畫首頁 -->
	{:else if openingLink}
		<p class="opening-link" role="status">{m.home_opening_link()}</p>
	{:else if account}
		<!-- 登入後：兩欄，左邊清單（雲端、這台電腦），右邊新建、開啟流程檔；手機一欄，清單在上 -->
		<div class="home signed-in">
			{@render resumeBar()}
			{#if editor.file.revoked}
				<!-- 被收回回首頁：最上面一條黃的，右邊 × -->
				<p class="revoked" {@attach revealAlert()}>
					<span>{editor.file.revoked}</span>
					<button type="button" class="ghost icon" aria-label={m.home_dismiss()} onclick={() => editor.file.dismissRevoked()}><Icon name="close" /></button>
				</p>
			{/if}
			<header class="home-bar">
				<span class="brand">{m.app_name()}</span>
				<LanguagePicker />
				<a class="btn ghost" href={guideHref} target={GUIDE_TARGET}><Icon name="help" />{m.editor_guide()}</a>
				<AccountMenu me={account} onlogout={logout} />
			</header>
			<div class="home-lists">
				<section class="area" aria-labelledby="cloud-title">
					<h2 id="cloud-title">{m.home_cloud()}</h2>
					{#if !online}
						<!-- 斷網（#261）：只列這台留著的離線副本，時間換成這台的是什麼時候的樣子 -->
						{@const mineCopies = copies.filter((c) => c.role === 'owner')}
						{@const sharedCopies = copies.filter((c) => c.role !== 'owner')}
						{@const hidden = knownCloudIds.filter((id) => !copyIds.has(id)).length}
						<p class="offline-bar">{m.home_offline_bar()}</p>
						{#snippet copyRow(c: OfflineCopy)}
							<li>
								<button type="button" class="recent-open" onclick={() => editor.file.openCloud(c.flowId)}>
									<span class="recent-name">{c.name}</span>
									<span class="recent-meta">{m.home_copy_time({ time: draftTime(new Date(c.savedAt)) })}</span>
									{#if unsentByFlow[c.flowId]}<span class="unsent-count">{unsentText(unsentByFlow[c.flowId])}</span>{/if}
									<span class="copy-tag">{m.home_offline_ok()}</span>
								</button>
							</li>
						{/snippet}
						{#if mineCopies.length}
							<h3 id="mine-title">{m.home_mine()}</h3>
							<ul class="cloud-list" aria-labelledby="mine-title">
								{#each mineCopies as c (c.flowId)}{@render copyRow(c)}{/each}
							</ul>
						{/if}
						{#if sharedCopies.length}
							<h3 id="shared-title">{m.home_shared()}</h3>
							<ul class="cloud-list" aria-labelledby="shared-title">
								{#each sharedCopies as c (c.flowId)}{@render copyRow(c)}{/each}
							</ul>
						{/if}
						{#if hidden}<p class="offline-more">{(hidden === 1 ? m.home_offline_more_one : m.home_offline_more)({ n: hidden })}</p>{/if}
					{:else}
						<h3 id="mine-title">{m.home_mine()}</h3>
						<ul class="cloud-list" aria-labelledby="mine-title">
							{#if cloudError}
								<li class="empty">{cloudError}</li>
							{:else if myFlows}
								{#each myFlows.mine as c (c.id)}
									<li>
										<button type="button" class="recent-open" onclick={() => editor.file.openCloud(c.id)}>
											<span class="recent-name">{c.name}</span>
											<span class="recent-meta">{m.home_edited_at({ time: draftTime(new Date(c.updatedAt)) })}</span>
											{#if unsentByFlow[c.id]}<span class="unsent-count">{unsentText(unsentByFlow[c.id])}</span>{/if}
											{#if copyIds.has(c.id)}<span class="copy-tag">{m.home_offline_ok()}</span>{/if}
										</button>
										<!-- 改名、刪掉（#436）：擁有者都有 -->
										<CloudRowMenu
											name={c.name}
											onrename={() => renameCloud(c.id)}
											ondelete={() => (deletingCloud = { id: c.id, name: c.name })}
										/>
									</li>
								{:else}
									<li class="empty">{m.home_mine_empty()}</li>
								{/each}
							{/if}
						</ul>
						{#if home.rowNote}
							{#if home.rowNote.failed}<p class="error" {@attach revealAlert(home.rowNote)}>{home.rowNote.text}</p>
							{:else}<p class="recent-note" role="status">{home.rowNote.text}</p>{/if}
						{/if}
						{#if myFlows}
							<h3 id="shared-title">{m.home_shared()}</h3>
							<ul class="cloud-list" aria-labelledby="shared-title">
								{#each myFlows.shared as c (c.id)}
									<li>
										<button type="button" class="recent-open" onclick={() => editor.file.openCloud(c.id)}>
											<span class="recent-name">{c.name}</span>
											<span class="recent-meta"
												>{c.ownerDisabled
													? m.home_shared_meta_disabled({ owner: c.ownerName, time: draftTime(new Date(c.updatedAt)) })
													: m.home_shared_meta({ owner: c.ownerName, role: ROLE_NAMES[c.role], time: draftTime(new Date(c.updatedAt)) })}</span
											>
											{#if unsentByFlow[c.id]}<span class="unsent-count">{unsentText(unsentByFlow[c.id])}</span>{/if}
											{#if copyIds.has(c.id)}<span class="copy-tag">{m.home_offline_ok()}</span>{/if}
										</button>
										<!-- 分享給我改的（編輯者）只有改名（#436）；只能記、只能看的改不了名字 -->
										{#if c.role === 'editor'}<CloudRowMenu name={c.name} onrename={() => renameCloud(c.id)} />{/if}
									</li>
								{:else}
									<li class="empty">{m.home_shared_empty()}</li>
								{/each}
							</ul>
						{/if}
					{/if}
				</section>
				<section class="area recent" aria-labelledby="here-title">
					<h2 id="here-title">{m.home_this_computer()}</h2>
					<h3 id="recent-title">{m.home_recent()}</h3>
					{@render recentList()}
				</section>
			</div>
			<section class="start" class:narrow>{@render startForm()}</section>
			<div class="home-foot"><PrivacyLinks /></div>
		</div>
	{:else}
		{#if OLD_SITE}
			<!-- 舊網址版（#267）：最上面一整條黃的，右邊「到新網址」。不能登入，所以只會在沒登入的首頁 -->
			<p class="moved" role="note">
				<span
					>{m.home_moved({ host: new URL(NEW_SITE_URL).host })}</span
				>
				<a class="btn" href={NEW_SITE_URL}>{m.home_to_new_site()}</a>
			</p>
		{/if}
		{#if home.signedOutWhy}
			<!-- 伺服器說我沒登入了（#435：帳號被停用、在別的地方登出）：最上面一整條黃的說原因，右邊 × -->
			<p class="moved" {@attach revealAlert()}>
				<span>{home.signedOutWhy}</span>
				<button type="button" class="ghost icon" aria-label={m.home_dismiss()} onclick={() => home.dismissSignedOut()}><Icon name="close" /></button>
			</p>
		{/if}
		<div class="home">
			{@render resumeBar()}
			<div class="home-top">
				<LanguagePicker />
				<a class="btn home-guide" href={guideHref} target={GUIDE_TARGET}><Icon name="help" />{m.editor_guide()}</a>
				{#if account === null && !OLD_SITE}
					<a class="btn" href={resolve('/login')}>{m.home_login()}</a>
				{/if}
			</div>
			<section class="intro">
				<svg class="intro-mat" viewBox="0 0 90 70" aria-hidden="true">
					{#each Array.from({ length: 9 }, (_, i) => i) as i (i)}
						<rect x={i * 10} y="0" width="9.4" height="70" rx="0.6" />
					{/each}
					<circle class="b" cx="25" cy="44" r="3.2" />
					<circle class="t" cx="35" cy="30" r="3.2" />
					<circle class="b" cx="45" cy="44" r="3.2" />
					<circle class="t" cx="55" cy="30" r="3.2" />
					<circle class="b" cx="65" cy="44" r="3.2" />
				</svg>
				<h1>{m.home_heading_top()}<br />{m.editor_title()}</h1>
				<p>
					{m.home_intro()}
				</p>
			</section>

			<section class="start" class:narrow>
				{@render startForm()}
				{#if editor.file.recent.length}
					<div class="recent">
						<h2 id="recent-title">{m.home_recent()}</h2>
						{@render recentList()}
					</div>
				{/if}
			</section>
			<div class="home-foot"><PrivacyLinks /></div>
		</div>
	{/if}
	<!-- 首頁的提示（已丟掉・復原、為什麼沒丟掉）：浮在視窗下方，清單再長也看得到（U62） -->
	<div class="home-toast"><NoticeToast /></div>
	{#if deletingCloud}
		{@const f = deletingCloud}
		<!-- 首頁「⋯」的刪掉（#436）：跟分享框的刪掉同一句 -->
		<Modal label={m.share_delete_confirm({ flow: f.name })} class="discard-box sheet" onclose={() => (deletingCloud = null)}>
			{#snippet children()}
				<ConfirmList
					message={m.share_delete_confirm({ flow: f.name })}
					items={[]}
					confirmLabel={m.share_delete()}
					onconfirm={() => {
						const { id, name } = f; // 關掉對話框後 f 不能再讀（Svelte derived_inert）
						deletingCloud = null;
						void home.deleteFlow(id, name);
					}}
					oncancel={() => (deletingCloud = null)}
					focusCancel
				/>
			{/snippet}
		</Modal>
	{/if}
	{#if discarding}
		{@const f = discarding}
		{@const { text: edited, twin } = recentEdited(f)}
		{@const which = twin ? m.home_quoted_when({ name: f.name, when: edited }) : m.home_quoted({ name: f.name })}
		{@const message = f.unsaved ? m.home_discard_unsaved({ which }) : m.home_discard_saved({ which })}
		<Modal label={message} class="discard-box sheet" onclose={() => (discarding = null)}>
			{#snippet children()}
				<ConfirmList
					{message}
					items={[]}
					confirmLabel={m.home_discard()}
					onconfirm={() => {
						const picked = f; // 關掉對話框後 f 不能再讀（Svelte derived_inert）
						discarding = null;
						void discardRecent(picked);
					}}
					oncancel={() => (discarding = null)}
					focusCancel
				/>
			{/snippet}
		</Modal>
	{/if}
{/if}
{#if editor.file.lost}
	{@const { rows, deleted, byYou, confirm } = editor.file.lost}
	{@const message =
		deleted === undefined
			? (rows.length === 1 ? m.editor_lost_revoked_one : m.editor_lost_revoked)({ n: rows.length })
			: byYou
				? (rows.length === 1 ? m.editor_lost_deleted_by_you_one : m.editor_lost_deleted_by_you)({ name: deleted, n: rows.length })
				: (rows.length === 1 ? m.editor_lost_deleted_one : m.editor_lost_deleted)({ name: deleted, n: rows.length })}
	<!-- 被收回時還有沒傳的（#260）：擋住畫面，按「知道了」才丟掉、回首頁。首頁連上網路才發現被收回的（#261）也是這個框 -->
	<Modal label={message} class="dialog lost-box" onclose={() => {}}>
		{#snippet children()}
			<div class="lost">
				<h2>{message}</h2>
				<p>
					{deleted === undefined ? m.editor_lost_revoked_hint() : m.editor_lost_deleted_hint()}
				</p>
				<table>
					<thead><tr><th>{m.editor_date()}</th><th>{m.editor_skill()}</th><th>{m.editor_stunt_group()}</th><th>{m.editor_marks()}</th></tr></thead>
					<tbody>
						{#each rows as d (d.id)}
							{@const text = droppedTexts(d)}
							<tr>
								<td>{d.date}</td>
								<td>{text.action}</td>
								<td>{text.who}</td>
								<td>{d.marks}{#if d.runThrough}<small class="run">{m.editor_full_out()}</small>{/if}</td>
							</tr>
						{/each}
					</tbody>
				</table>
				{#key confirm}
					<div class="buttons"><button type="button" class="primary" data-autofocus onclick={confirm}>{m.editor_got_it()}</button></div>
				{/key}
			</div>
		{/snippet}
	</Modal>
{/if}
{#if unsentAtLogout}
	<UnsentLogout flows={unsentAtLogout} {online} onstay={() => home.stay()} ondiscard={() => home.signOut(true)} />
{/if}
{#if leavingUnsent}
	{@const n = leavingUnsent}
	{@const message = (n === 1 ? m.editor_leave_unsent_one : m.editor_leave_unsent)({ n })}
	<Modal label={message} class="discard-box" onclose={() => (leavingUnsent = 0)}>
		{#snippet children()}
			<ConfirmList
				{message}
				items={[]}
				confirmLabel={(n === 1 ? m.editor_leave_discard_one : m.editor_leave_discard)({ n })}
				cancelLabel={m.editor_stay()}
				cancelFirst
				onconfirm={() => {
					leavingUnsent = 0;
					void editor.file.leaveToHome();
				}}
				oncancel={() => (leavingUnsent = 0)}
				focusCancel
			/>
		{/snippet}
	</Modal>
{/if}
{#if editor.file.draftAsk}
	{@const ask = editor.file.draftAsk}
	{@const message = ask.savedAt
		? m.editor_draft_ask({ name: ask.name, time: draftTime(ask.savedAt) })
		: m.editor_draft_ask_no_time({ name: ask.name })}
	<Modal label={message} class="discard-box" onclose={() => editor.file.answerDraft('cancel')}>
		{#snippet children()}
			<ConfirmList
				{message}
				items={[]}
				confirmLabel={m.editor_use_file()}
				onconfirm={() => editor.file.answerDraft('file')}
				extra={{ label: m.editor_recover(), onclick: () => editor.file.answerDraft('draft') }}
				oncancel={() => editor.file.answerDraft('cancel')}
				focusCancel
			/>
		{/snippet}
	</Modal>
{/if}

<style>
	/* ---------- 編輯畫面的大格子 ---------- */
	.editor {
		/* dvh：iPad Safari 的網址列不會擋到下面的時間軸。 */
		height: 100dvh;
		display: grid;
		/* 上方列｜場地＋右邊欄｜分界｜時間軸。時間軸預設 30vh（至少 --timeline-min：放得下 2 條泳道），拖分界改的高度放在 --timeline-h。 */
		grid-template-rows: auto minmax(0, 1fr) auto var(--timeline-h, minmax(var(--timeline-min), 30vh));
		/* 場地｜右邊欄。右邊欄的寬度放在 --inspector-w（沒拖過時照螢幕大小自動分）。 */
		grid-template-columns: minmax(0, 1fr) var(--inspector-w, 360px);
		background: var(--paper);
	}
	/* 檢視模式是看的版面：時間軸預設矮一點（拖過分界就照拖的），場地拿到更多高度 */
	.editor.viewing {
		grid-template-rows: auto minmax(0, 1fr) auto var(--timeline-h, minmax(var(--timeline-min), 22vh));
	}
	/* 檢視模式：只能編輯的控制項（標了 data-edit 的：時間軸的加段、插入八拍、站位 ✕、拉長度的把手、分組列…）
	   一條規則藏起來，不用每個元件自己讀模式。播放頭、選取、練習的「記」照樣能用，所以不整塊 inert */
	.editor.viewing :global([data-edit]) {
		display: none !important;
	}
	/* 練習：主畫面換成練習畫面，編排的東西藏起來（不拆掉：場地、時間軸的縮放還在） */
	.editor.practicing {
		grid-template-rows: auto minmax(0, 1fr);
	}
	/* 窄螢幕：上方列下面整塊是手機的檢視畫面（或練習畫面）。沒有右邊欄，只留一欄：不然右邊欄那欄 360px 把 320 寬的手機撐寬 */
	.editor.narrow {
		grid-template-rows: auto minmax(0, 1fr);
		grid-template-columns: minmax(0, 1fr);
	}
	/* 手機的檢視畫面：上面場地（吃剩下的高度）、中間播放區、書籤（沒有就 0 高）、「我」、下面前後八拍（太長自己捲）。
	   前後八拍固定高（畫面夠高時 34dvh，夠放這個和下一個八拍的格子，放不下自己捲）：播放時換列、內容變長變短，場地和播放鈕不上下跳（#210）。
	   場地下面寫站位名稱那一行（.formation-now，連間隔約 32px）從前後八拍那一格扣：場地不因為多這一行變小（#416） */
	.phone-view {
		position: relative;
		grid-column: 1 / -1;
		min-height: 0;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		grid-template-rows: minmax(160px, 1fr) auto auto auto minmax(0, calc(34dvh - 32px)) auto;
	}
	/* 為什麼不能編（請轉成橫的、太窄、太矮）：一行字放最下面，不跟場地搶位置；黃底深字，看得出是提醒 */
	.phone-why {
		display: flex;
		align-items: center;
		gap: 6px;
		margin: 0;
		padding: 6px 12px;
		background: var(--warn-bg);
		color: var(--warn-text);
		font-size: 13px;
	}
	/* 場地下面一行寫站位名稱、點到的人（.formation-now）：不疊在場地上，才不蓋到人、格號、「正面／裁判」（#416，B12） */
	.phone-field {
		position: relative;
		min-height: 0;
		padding: 8px;
		display: grid;
		grid-template-rows: minmax(0, 1fr) auto;
		gap: 4px;
	}
	/* 回首頁等草稿寫好：凍住的編輯器上面置中一小塊「正在存草稿…」 */
	.home-saving {
		position: fixed;
		top: 50%;
		left: 50%;
		transform: translate(-50%, -50%);
		z-index: 11;
		padding: 10px 16px;
		border-radius: 8px;
		background: var(--ink);
		color: #fff;
	}
	/* 手機的提示：畫面最下面置中，整個寬都能用（一行放得下就一行）；橫拿時在右邊那一欄（.phone-view > * 的 grid-column） */
	.phone-toasts {
		position: absolute;
		left: 12px;
		right: 12px;
		bottom: 14px;
		z-index: 10;
		display: flex;
		justify-content: center;
		pointer-events: none;
	}
	.phone-toasts > :global(*) {
		pointer-events: auto;
	}
	.phone-toasts :global(div.toast) {
		position: static;
		transform: none;
		max-width: 100%;
		animation-name: drop-in;
	}
	/* 進度條和播放列一起是深底的一塊；進度條只多佔 4px 高（播放列上面的空白給它用），場地才不被擠小 */
	.phone-play {
		position: relative;
		/* 拖的時候寫第幾個八拍的小框浮在場地上：疊在場地裡的字和按鈕（最高 6）上面，提示（10）下面 */
		z-index: 7;
		background: var(--ink);
	}
	.phone-view .phone-play .transport {
		padding-top: 0;
	}
	/* 手機的播放列：一排（播放、‹、時間、›、速度、⋯），場地才有地方畫大；時間那一格吃剩下的寬。
	   320px 的手機縮間距擠回一排（下面 max-width: 349px）；比 231px 還窄才換行 */
	.phone-view .transport {
		flex-wrap: wrap;
		justify-content: center;
		gap: 6px;
		padding: 6px 8px;
		background: var(--ink);
	}
	/* 手機跳時間：上一個／下一個八拍（手指 40px）；時間本身是按鈕，點了換成打字的欄位 */
	.step {
		flex: none;
		width: 40px;
		height: 40px;
		padding: 0;
		background: transparent;
		border-color: #36425f;
		color: #c9d2e6;
		font-size: 20px;
	}
	button.board {
		color: inherit;
		text-align: left;
		cursor: pointer;
	}
	.phone-view .board,
	.jump-to {
		flex: 1 1 96px;
		min-width: 0;
	}
	.phone-view .board {
		padding-inline: 8px;
		overflow: hidden;
	}
	.phone-view .speed {
		flex: none;
		padding-inline: 3px;
	}
	/* 320px 量過（#329）：五顆按鈕 199px，時間那一格（或打字的欄位）只剩 89px；
	   時鐘「1:03.6 / 1:04.0」79px，兩位數的八拍「音樂 1 12-8」92px。
	   間距 6→4、左右邊 8→6、時間框左右 8→4 擠回一排；段名太長時段名變「…」，大字的八拍整個看得到 */
	@media (max-width: 349px) {
		.phone-view .transport {
			gap: 4px;
			padding-inline: 6px;
		}
		.phone-view .board,
		.jump-to {
			flex-basis: 0;
		}
		.phone-view .board {
			padding-inline: 4px;
		}
		.phone-view .pos {
			min-width: 0;
		}
		.phone-view .pos-seg {
			min-width: 0;
			overflow: hidden;
			text-overflow: ellipsis;
		}
	}
	.phone-view .more {
		flex: none;
		min-width: 40px;
		min-height: 40px;
	}
	.jump-to {
		display: grid;
	}
	/* 手機「⋯」裡的回開頭、節拍器、重複：手指 40px 高，放不下就換行 */
	.more-play {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.more-play > button {
		min-height: 40px;
		background: transparent;
		border-color: #36425f;
		color: #c9d2e6;
		white-space: nowrap;
	}
	.more-play :is(.toggle, .ab) {
		min-height: 40px;
	}
	.more-play .ab {
		min-width: 40px;
	}
	.more-pop hr {
		width: 100%;
		margin: 2px 0;
		border: 0;
		border-top: 1px solid #36425f;
	}
	.jump-to input {
		min-height: 40px;
		font-size: 16px; /* iOS 小於 16px 會自動放大畫面 */
	}
	/* 打錯的小字浮在播放區（.phone-play）下面、跟它一樣寬（#417，U121）：不把播放列撐高，場地和按鈕不跳；深底，跟播放區連成一塊 */
	.jump-error {
		position: absolute;
		top: 100%;
		left: 0;
		right: 0;
		margin: 0;
		padding: 2px 12px 8px;
		background: var(--ink);
		text-align: center;
		font-size: 12px;
		color: #ffb4a3;
	}
	.phone-marks {
		min-width: 0;
	}
	.phone-me {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 8px 12px;
		background: var(--surface);
		border-top: 1px solid var(--line);
		font-weight: 600;
	}
	.phone-me select {
		flex: 1;
		min-width: 0;
	}
	/* 前後八拍和點到的動作一起捲 */
	.phone-eights {
		min-height: 0;
		max-height: 38dvh;
		overflow-y: auto;
		background: var(--surface);
	}
	.phone-eights :global(.now-eight) {
		overflow: visible;
	}
	/* 手機上的小字至少 13px（T19）：這一列的站位、走位小標 */
	.phone-eights :global(.now-eight .tag) {
		font-size: 13px;
	}
	.phone-eights :global(.action-detail) {
		padding: 8px 12px 12px;
		border-top: 1px solid var(--line);
	}
	/* 手機橫拿：場地在左、播放區和八拍表在右，場地才不會被擠扁 */
	@media (orientation: landscape) {
		.phone-view {
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
			grid-template-rows: auto auto auto minmax(0, 1fr) auto;
		}
		.phone-view > :global(*) {
			grid-column: 2;
		}
		.phone-view > .phone-field {
			grid-column: 1;
			grid-row: 1 / -1;
		}
		.phone-eights {
			max-height: none;
		}
	}
	.editor > [hidden] {
		display: none;
	}
	.practice-host {
		position: relative;
		grid-column: 1 / -1;
		min-height: 0;
		display: grid;
		/* 表格很寬時（人多）只有表格自己左右捲，不把練習畫面撐開 */
		grid-template-columns: minmax(0, 1fr);
	}
	.split {
		grid-column: 1 / -1;
		position: relative;
		height: 7px;
		cursor: row-resize;
		touch-action: none;
		background: var(--line-soft);
		border-top: 1px solid var(--line);
	}
	/* 中間一小條把手，看得出可以拖。 */
	.split::after {
		content: '';
		position: absolute;
		left: 50%;
		top: 2px;
		width: 36px;
		height: 3px;
		margin-left: -18px;
		border-radius: 2px;
		background: var(--muted);
		opacity: 0.45;
	}
	.split:hover,
	.split:focus-visible {
		background: var(--sel-soft);
		outline: none;
	}
	.split:hover::after,
	.split:focus-visible::after {
		background: var(--sel);
		opacity: 1;
	}
	/* 手指：兩條分界點得到的範圍變大（蓋到旁邊一點），看起來不變。 */
	@media (pointer: coarse) {
		.split {
			z-index: 9;
		}
		.split::before {
			content: '';
			position: absolute;
			inset: -9px 0;
		}
		.col-split {
			left: -12px;
			width: 24px;
		}
		.col-split::after {
			left: 10px;
		}
	}

	/* ---------- 上方列：深藍底，像記分板 ---------- */
	.topbar {
		grid-column: 1 / -1;
		display: grid;
		/* 播放區放中間；右邊的按鈕不夠放時，播放區往左讓，按鈕不疊上去 */
		grid-template-columns: minmax(min-content, 1fr) auto minmax(max-content, 1fr);
		align-items: center;
		gap: 16px;
		padding: 8px 12px 8px 16px;
		background: var(--ink);
		color: #e8ecf5;
	}
	/* 斷網打開的離線副本：上方列下面一整條灰的（上方列的最後一行，貼齊左右、下緣） */
	.copy-bar {
		grid-column: 1 / -1;
		grid-row: 2;
		margin: 0 -12px -8px -16px;
		padding: 4px 16px;
		background: #e2e8f0;
		color: #334155;
		font-size: 13px;
	}
	.topbar.viewing {
		background: #3b2a6b;
	}
	.title {
		display: flex;
		align-items: baseline;
		gap: 10px;
		min-width: 0;
	}
	.title b {
		font-size: 16px;
		font-weight: 700;
		color: #fff;
		/* 只畫一行，放不下用「…」。不用 nowrap：名字這一欄最窄是 min-content（「編排｜練習」才不會被播放區壓到），
		   nowrap 的長名字會把它撐開、右邊的按鈕擠出畫面；能在任何字斷開，名字就不算進最窄的寬度。 */
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 1;
		line-clamp: 1;
		overflow-wrap: anywhere;
		overflow: hidden;
	}
	.cloud-saved {
		color: #b8c4dc;
		white-space: nowrap;
	}
	.cloud-offline {
		color: #fcd34d;
		white-space: nowrap;
	}
	/* 登入時本機流程的小標「這台」 */
	.here-tag {
		flex: none;
		font-size: 11px;
		color: #b8c4dc;
		border: 1px solid #4a5878;
		border-radius: 4px;
		padding: 0 5px;
		white-space: nowrap;
	}
	.present {
		display: flex;
		gap: 4px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.present-face {
		position: relative;
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		border-radius: 50%;
		background: var(--face);
		color: #fff;
		font-size: 13px;
		font-weight: 700;
	}
	.present-mode {
		position: absolute;
		right: -3px;
		bottom: -3px;
		display: grid;
		place-items: center;
		width: 15px;
		height: 15px;
		border-radius: 50%;
		background: #fff;
		color: var(--face);
		box-shadow: 0 0 0 1px var(--face);
	}
	.unsaved-slot {
		flex: none;
		min-width: 3em;
		font-size: 12px;
	}
	.unsaved {
		font-size: 12px;
		color: #ffd27a;
		display: inline-flex;
		align-items: center;
		gap: 5px;
	}
	.unsaved::before {
		content: '';
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: currentColor;
	}
	/* 編排｜練習 */
	.view {
		flex: none;
		align-self: center;
		display: inline-flex;
		padding: 3px;
		border-radius: 8px;
		background: rgba(255, 255, 255, 0.12);
	}
	.view button {
		border: 0;
		border-radius: 6px;
		padding: 3px 12px;
		background: none;
		color: #cbd5e1;
	}
	.view button:hover {
		background: rgba(255, 255, 255, 0.08);
		color: #fff;
	}
	.view button[aria-pressed='true'] {
		background: #fff;
		color: var(--ink);
		font-weight: 700;
	}
	/* 編輯｜檢視：字的粗細兩格一樣，換模式時寬度不變、旁邊的按鈕不跑 */
	.mode {
		display: inline-flex;
		padding: 2px;
		border-radius: 999px;
		background: #0c1426;
		border: 1px solid #36425f;
	}
	.mode button {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 4px 10px;
		border: none;
		border-radius: 999px;
		background: none;
		color: #8b99b8;
		font-size: 13px;
		font-weight: 600;
	}
	.mode button:hover {
		color: #fff;
	}
	.mode button[aria-pressed='true'] {
		background: #fff;
		color: var(--ink);
	}
	/* 手指（橫拿的 iPad）：跟節拍器一樣至少 32px 高 */
	@media (pointer: coarse) {
		.mode button {
			min-height: 32px;
		}
		/* 「編排｜練習」「編輯｜檢視」兩格貼在一起，點得到的範圍沒辦法往旁邊撐：每格自己至少 44 寬（U24） */
		.topbar .view button,
		.topbar .mode button {
			min-width: 44px;
		}
		/* 播放速度是下拉選單，點得到的範圍撐不出去：自己至少 44×44，疊在旁邊按鈕撐出來的範圍上面。
		   「⋯」離它多 1px，「⋯」往左撐出來的範圍才不被它蓋掉 */
		.topbar .speed {
			position: relative;
			z-index: 1;
			min-width: 44px;
			min-height: 44px;
		}
		.topbar .more {
			margin-left: 1px;
		}
	}

	.transport {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.arrange-controls:not([hidden]) {
		display: contents;
	}
	.play {
		width: 40px;
		height: 40px;
		padding: 0;
		border-radius: 50%;
		background: var(--now);
		border-color: var(--now);
		color: #fff;
	}
	.play:hover {
		background: #ff6a45;
		border-color: #ff6a45;
	}
	/* 音樂還在載入（回上次那支先畫場地，#379）：灰的、一閃一閃，載入好了才按得下去 */
	.play.loading {
		animation: music-loading 1s ease-in-out infinite alternate;
	}
	@keyframes music-loading {
		to {
			opacity: 0.45;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.play.loading {
			animation: none;
		}
	}
	/* 沒有段：灰的，按不下去 */
	.play:disabled,
	.play:disabled:hover {
		background: var(--muted, #66718a);
		border-color: var(--muted, #66718a);
	}
	.play.on {
		background: #fff;
		border-color: #fff;
		color: var(--ink);
	}
	.board {
		display: grid;
		grid-template-columns: auto;
		min-width: 168px;
		padding: 3px 12px 4px;
		border-radius: var(--radius);
		background: #0c1426;
		box-shadow: inset 0 0 0 1px #2b3754;
		font-variant-numeric: tabular-nums;
		line-height: 1.2;
	}
	.pos {
		display: flex;
		align-items: baseline;
		gap: 8px;
		white-space: nowrap;
	}
	/* 在結尾只寫「結尾」、沒有大字：放一個看不到的大字撐住這一行，上方列高度不變 */
	.pos::after {
		content: '\200b';
		font-size: 20px;
		font-weight: 700;
		margin-left: -8px; /* 不多佔 .pos 的 gap */
	}
	.pos-seg {
		font-size: 12px;
		color: #9fb0d4;
	}
	.pos-at {
		font-size: 20px;
		font-weight: 700;
		color: #fff;
		letter-spacing: 0.02em;
	}
	.clock {
		font-size: 11px;
		color: #8b99b8;
	}
	.clock.countdown {
		color: #ffda86;
		font-weight: 600;
	}
	/* 開著重複就留一行給次數，起播、等回 A 和進下一次時播放鍵都在同一個位置。 */
	.board:has(.repeat-pass) {
		padding-block: 1px;
		row-gap: 3px;
		line-height: 1.05;
	}
	/* 電腦上方列上下各有 8px，借其中 3px 放行距，播放列仍維持同樣高。 */
	:where(.editor:not(.narrow)) .topbar .board:has(.repeat-pass) {
		margin-block: -3px;
	}
	.repeat-pass {
		min-height: 1.1em;
		font-size: 11px;
		line-height: 1.1;
		font-weight: 600;
		color: #c9d2e6;
		contain: inline-size;
		white-space: normal;
		overflow-wrap: anywhere;
	}
	.repeat-settings,
	.repeat-count,
	.repeat-settings label {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		white-space: nowrap;
		font-size: 12px;
		color: #c9d2e6;
	}
	.repeat-settings {
		gap: 8px;
	}
	.more-pop .repeat-settings {
		flex-wrap: wrap;
	}
	.repeat-settings input {
		width: 4em;
		padding: 4px;
		border-color: #63738d;
		background: #0c1426;
		color: white;
		text-align: center;
	}
	.repeat-infinite {
		padding: 2px 6px;
		border-color: #63738d;
		background: transparent;
		color: #c9d2e6;
		font-size: 16px;
	}
	.repeat-infinite[aria-pressed='true'] {
		background: var(--sel);
		color: var(--ink);
	}
	@media (pointer: coarse) {
		.repeat-settings input,
		.repeat-infinite { min-height: 40px; }
		.repeat-infinite { min-width: 40px; }
	}

	.clock i {
		font-style: normal;
		color: #8b99b8;
	}
	.toggle,
	.latency {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 12px;
		color: #c9d2e6;
		white-space: nowrap;
		cursor: pointer;
	}
	.toggle {
		padding: 5px 10px;
		border-radius: 999px;
		border: 1px solid #36425f;
	}
	/* 手指：節拍器至少 32px 高；點得到的範圍跟按鈕一樣撐到 44px（U24，app.css 只管按鈕） */
	@media (pointer: coarse) {
		.toggle {
			min-height: 32px;
		}
		.topbar .toggle {
			position: relative;
			min-width: 44px;
		}
		.topbar .toggle::before {
			content: '';
			position: absolute;
			inset: min(0px, calc(50% - 22px));
		}
		/* 重複和旁邊的 A、B、✕ 之間留 5px：它們往外撐的範圍不蓋到重複 */
		.topbar .repeat-group {
			gap: 5px;
		}
	}
	/* 節拍器、重複開著：亮的底色、深色的字，跟關著的（透明底）一眼分得出來 */
	.toggle:has(input:checked) {
		background: var(--sel);
		border-color: var(--sel);
		color: var(--ink);
		font-weight: 600;
	}
	.toggle input {
		position: absolute;
		opacity: 0;
		width: 1px;
		height: 1px;
	}
	/* 重複按不下去（沒有重複範圍、沒選動作）：虛線框、淡字 */
	.toggle:has(input:disabled) {
		border-style: dashed;
		color: #6b7896;
		cursor: not-allowed;
	}
	.repeat-group {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	.ab {
		min-width: 26px;
		height: 26px;
		padding: 0 6px;
		border-radius: 999px;
		border: 1px solid #36425f;
		background: transparent;
		color: #c9d2e6;
		font-size: 12px;
		font-weight: 700;
	}
	.ab:disabled {
		color: #5d6985;
		border-color: #2c3651;
	}
	@media (pointer: coarse) {
		.ab {
			min-width: 32px;
			height: 32px;
		}
	}
	.toggle:focus-within {
		outline: 2px solid var(--sel);
		outline-offset: 2px;
	}
	.latency input,
	.speed {
		width: 64px;
		background: #0c1426;
		color: #fff;
		border-color: #36425f;
		padding: 3px 6px;
	}
	.more {
		padding: 2px 10px;
		border-radius: 999px;
		border: 1px solid #36425f;
		background: transparent;
		color: #c9d2e6;
		font-size: 14px;
		font-weight: 700;
		line-height: 1.4;
	}
	.more[aria-expanded='true'] {
		background: #24304c;
		color: #fff;
	}
	/* 手指：「⋯」至少 32px 高 */
	@media (pointer: coarse) {
		.more {
			min-height: 32px;
		}
	}
	.more-pop,
	.menu-pop {
		/* 開在最上層（popover）：蓋掉瀏覽器給 popover 的置中、框線、顏色；跟上方列一樣深底 */
		position: fixed;
		inset: auto;
		margin: 0;
		display: grid;
		width: max-content;
		border: 1px solid #36425f;
		border-radius: 8px;
		background: var(--ink);
		box-shadow: var(--shadow-pop);
	}
	.more-pop {
		gap: 6px;
		max-width: min(280px, 80vw);
		padding: 10px 12px;
		color: #c9d2e6;
	}
	/* 上方列最左邊的「選單」：跟旁邊的按鈕一樣透明底，開著時看得出是按下的 */
	.menu {
		flex: none;
		align-self: center;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		border: 0;
		background: none;
		color: #d6ddec;
	}
	.menu:hover {
		background: rgba(255, 255, 255, 0.08);
		color: #fff;
	}
	.menu[aria-expanded='true'] {
		background: #24304c;
		color: #fff;
	}
	/* 選單的小窗：跟「⋯」小窗同一個樣子；一項一行（圖示＋字），組和組中間一條線 */
	.menu-pop {
		gap: 2px;
		min-width: 168px;
		/* 橫拿的手機很矮，誰開著的人一多會超出畫面：捲得到下面的項目 */
		max-height: calc(100dvh - 64px);
		overflow-y: auto;
		padding: 6px;
		color: #d6ddec;
	}
	.menu-pop button,
	.menu-pop a {
		display: flex;
		align-items: center;
		justify-content: flex-start;
		gap: 8px;
		padding: 6px 10px;
		border: 0;
		border-radius: 6px;
		background: none;
		color: inherit;
		font: inherit;
		font-size: 14px;
		text-align: left;
		text-decoration: none;
	}
	.menu-pop button:hover:not(:disabled),
	.menu-pop a:hover {
		background: rgba(255, 255, 255, 0.08);
		color: #fff;
	}
	.menu-pop button:disabled {
		color: #8b99b8;
	}
	/* 灰的那一項為什麼不能按（U105）：小字接在它下面；小窗是 max-content，字長（英文）就折行，不把小窗撐寬 */
	.menu-why {
		max-width: 220px;
		margin: -2px 0 2px;
		padding: 0 10px 0 36px;
		color: #8b99b8;
		font-size: 12px;
		line-height: 1.4;
	}
	.menu-pop hr {
		width: 100%;
		margin: 4px 0;
		border: 0;
		border-top: 1px solid #36425f;
	}
	/* 手指：選單裡的連結也跟按鈕一樣至少 40px 高（app.css 只管按鈕） */
	@media (pointer: coarse) {
		.menu-pop a {
			min-height: 40px;
		}
	}
	/* 選單「開啟流程檔」點的選檔欄位：看不到、Tab 不到，由那一項去點它 */
	.menu-file {
		position: absolute;
		width: 1px;
		height: 1px;
		opacity: 0;
		pointer-events: none;
	}
	.more-hint {
		margin: 0;
		font-size: 11px;
		color: #8b99b8;
	}
	.return-on-stop {
		display: flex;
		align-items: center;
		gap: 6px;
		margin-top: 4px;
		padding-top: 8px;
		border-top: 1px solid #36425f;
		font-size: 12px;
		cursor: pointer;
	}
	.speed {
		width: auto;
		font-size: 12px;
	}

	.actions {
		/* 一定在最右邊那一欄 */
		grid-column: -2 / -1;
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 4px;
		min-width: 0;
	}
	.actions :global(button.ghost) {
		color: #d6ddec;
	}
	.actions :global(button.ghost:hover) {
		background: rgba(255, 255, 255, 0.08);
		color: #fff;
	}
	.actions .save {
		margin-left: 4px;
	}
	.sep {
		width: 1px;
		height: 20px;
		background: #36425f;
		margin: 0 4px;
	}
	/* 左欄上面固定的：多選、取消選取、版面回原狀（iPad 沒有 Shift、Esc，也不好雙擊分界）。 */
	.select-tools {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.toggle-btn {
		position: relative;
		display: inline-flex;
		align-items: center;
		padding: 4px 12px;
		border: 1px solid var(--line);
		border-radius: var(--radius-sm);
		background: var(--surface);
		font-size: 13px;
		line-height: 20px;
		cursor: pointer;
		user-select: none;
	}
	.toggle-btn:has(input:checked) {
		background: var(--sel);
		border-color: var(--sel);
		color: #fff;
		font-weight: 600;
	}
	.toggle-btn:focus-within {
		outline: 2px solid var(--sel);
		outline-offset: 2px;
	}
	.toggle-btn input {
		position: absolute;
		opacity: 0;
		width: 1px;
		height: 1px;
	}
	/* 左欄（場地左邊）的東西：警告。 */
	.warn {
		list-style: none;
		margin: 0;
		padding: 4px 0;
		border-radius: 10px;
		background: var(--warn-bg);
		border: 1px solid #f0d488;
		color: var(--warn-text);
		font-size: 12px;
		font-weight: 500;
	}
	.warn li + li {
		border-top: 1px solid #f0d488;
	}
	.warn button,
	.warn .row {
		display: flex;
		align-items: flex-start;
		gap: 6px;
		width: 100%;
		padding: 4px 12px;
		border: 0;
		border-radius: 0;
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		/* 英文比較長，放不下就換行（按鈕預設不換行） */
		white-space: normal;
	}
	.warn button {
		cursor: pointer;
	}
	.warn button:hover {
		text-decoration: underline;
	}
	.warn b {
		display: block;
		font-weight: 700;
	}
	/* 這是比賽規則的提醒、可以關掉（U52）：第一次用的教練不會以為做錯了 */
	.warn .rule-note {
		display: block;
		margin-top: 2px;
		font-size: 11px;
		font-weight: 400;
	}
	/* 關著的規則警告：灰的，看得出是關著、不是沒問題。 */
	.warn.off {
		background: var(--surface-2, #f6f8fb);
		border-color: var(--line, #dfe4ee);
		color: var(--muted, #66718a);
	}
	.warn :global(svg) {
		flex: none;
		margin-top: 1px;
	}

	/* 選檔用的 input 藏起來，外面的 label 看起來像按鈕。 */
	.open {
		position: relative;
	}
	.open:focus-within {
		outline: 2px solid var(--sel);
		outline-offset: 2px;
	}
	.open input {
		position: absolute;
		width: 1px;
		height: 1px;
		opacity: 0;
		pointer-events: none;
	}

	/* ---------- 場地 ---------- */
	.field-host {
		position: relative;
		min-height: 0;
		padding: 12px;
	}
	.field-host.viewing {
		box-shadow: inset 0 0 0 4px #ffc53d;
	}
	/* 檢視模式：場地下面一條進度條（#330），場地吃剩下的高度（練習時藏著：[hidden] 不能被 display 蓋掉） */
	.field-host.viewing:not([hidden]) {
		display: grid;
		grid-template-rows: minmax(0, 1fr) auto;
		grid-template-columns: minmax(0, 1fr);
	}
	.view-scrub {
		position: relative;
		z-index: 7;
		margin-top: 8px;
		padding-block: 4px;
		border-radius: 999px;
		background: var(--ink);
	}
	/* 檢視模式的站位名稱：場地左上角，白底深字 */
	.formation-now {
		position: absolute;
		top: 18px;
		left: 22px;
		z-index: 5;
		max-width: calc(100% - 44px);
		padding: 6px 12px;
		border-radius: 999px;
		background: var(--surface);
		color: var(--text);
		font-weight: 700;
		font-size: 14px;
		box-shadow: 0 2px 8px rgba(22, 33, 58, 0.15);
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		pointer-events: none;
	}
	/* 手機：場地下面那一行（.phone-field 的第二列），靠左 */
	.phone-field .formation-now {
		position: static;
		grid-row: 2;
		justify-self: start;
		max-width: 100%;
		box-sizing: border-box;
		padding: 4px 10px;
		font-size: 13px;
		/* 名字很長、手機很窄：換行，動作和角色才不會被「…」藏起來 */
		white-space: normal;
		overflow-wrap: anywhere;
		border-radius: 12px;
	}
	.view-badge {
		position: absolute;
		top: 18px;
		right: 22px;
		z-index: 5;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 12px;
		border-radius: 999px;
		background: #ffc53d;
		color: #2a1d00;
		font-weight: 700;
		font-size: 13px;
		box-shadow: 0 2px 8px rgba(22, 33, 58, 0.15);
		pointer-events: none;
	}
	.field-empty {
		position: absolute;
		left: 50%;
		top: 50%;
		transform: translate(-50%, -50%);
		display: grid;
		gap: 4px;
		/* 不比場地寬（--field-w 是 Field 量到的外圍框寬）：自訂 1 條直放時才不蓋到兩邊的格號（#416，U65） */
		max-width: min(300px, var(--field-w, 300px));
		padding: 14px 18px;
		text-align: center;
		background: rgba(255, 255, 255, 0.94);
		border-radius: 10px;
		box-shadow: var(--shadow-pop);
		font-size: 13px;
		color: var(--muted);
		pointer-events: none;
	}
	.field-empty b {
		color: var(--text);
		font-size: 14px;
	}
	/* 場地上的確認框和提示：一則一則往下排；放哪由 dodgeKeepVisible 量了再擺（left、top、width），這裡是量之前攤開的樣子。 */
	.field-toasts {
		position: absolute;
		top: 4px;
		left: 4px;
		right: 4px;
		z-index: 10;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
		pointer-events: none;
	}
	.field-toasts > :global(*) {
		pointer-events: auto;
	}
	/* 提示（NoticeToast）平常浮在下方；放在場地上時跟確認框一起從上方往下排（div 讓它蓋過元件自己的樣式）。 */
	.field-toasts :global(div.toast) {
		position: static;
		transform: none;
		max-width: min(560px, 100%);
		animation-name: drop-in;
	}
	@keyframes drop-in {
		from {
			opacity: 0;
			transform: translateY(-6px);
		}
	}
	.toast-confirm {
		width: min(420px, 100%);
		box-shadow: 0 6px 20px rgba(15, 23, 42, 0.18);
		border-radius: 10px;
	}

	/* ---------- 右邊欄 ---------- */
	.inspector {
		position: relative;
		min-height: 0;
		display: grid;
		grid-template-rows: auto minmax(0, 1fr);
		background: var(--surface);
		border-left: 1px solid var(--line);
	}
	/* 右邊欄左邊緣上一條看不太出來的細條，滑過去才亮，拖它改寬度。 */
	.col-split {
		position: absolute;
		left: -4px;
		top: 0;
		bottom: 0;
		z-index: 5;
		width: 8px;
		cursor: col-resize;
		touch-action: none;
	}
	.col-split::after {
		content: '';
		position: absolute;
		left: 2px;
		top: 50%;
		width: 3px;
		height: 36px;
		margin-top: -18px;
		border-radius: 2px;
		background: var(--muted);
		opacity: 0.45;
	}
	.col-split:hover,
	.col-split:focus-visible {
		background: var(--sel-soft);
		outline: none;
	}
	.col-split:hover::after,
	.col-split:focus-visible::after {
		background: var(--sel);
		opacity: 1;
	}
	.tabs {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 4px;
		padding: 8px 10px 0;
		border-bottom: 1px solid var(--line);
	}
	.tabs button {
		border: none;
		border-bottom: 2px solid transparent;
		border-radius: 6px 6px 0 0;
		padding: 8px 10px 9px;
		font-size: 14px;
		font-weight: 600;
		color: var(--muted);
		background: none;
	}
	.tabs button:hover {
		color: var(--text);
		background: var(--surface-2);
	}
	.tabs button[aria-selected='true'] {
		color: var(--mat);
		border-bottom-color: var(--mat);
	}
	.count {
		min-width: 20px;
		padding: 0 6px;
		border-radius: 999px;
		background: var(--line-soft);
		color: #4f5a73;
		font-size: 11px;
		line-height: 18px;
	}
	.tabs button[aria-selected='true'] .count {
		background: var(--mat-soft);
		color: var(--mat);
	}
	.panel {
		/* 右邊欄變寬時，裡面的表單看自己有多寬排版（@container） */
		container-type: inline-size;
		min-height: 0;
		overflow-y: auto;
		/* 黏底的那一條（新動作表單的「新增動作」，stickyBottom 量了寫進 --sticky-bottom）蓋住的那一塊：
		   聚焦、捲出錯誤訊息時都停在它上面（WCAG 2.4.11 的 C43） */
		scroll-padding-bottom: calc(var(--sticky-bottom, 0px) + 8px);
		padding: 14px 16px 24px;
		display: grid;
		align-content: start;
		gap: 18px;
	}
	.panel[hidden],
	.tabs[hidden] {
		display: none;
	}
	/* 檢視模式沒有分頁列：看的那塊拿整個高度 */
	.inspector.viewing {
		grid-template-rows: minmax(0, 1fr);
	}
	.view-me {
		display: flex;
		gap: 8px;
		align-items: center;
	}
	.view-me select {
		flex: 1;
		min-width: 0;
	}
	/* 整列照內容高（右邊欄自己捲）：min-height 不能是 0，不然動作細節很長時這一列被擠扁、內容疊到動作細節上（N09） */
	.view-panel :global(.now-eight) {
		overflow: visible;
		min-height: auto;
		border: 1px solid var(--line);
		border-radius: 8px;
	}
	.view-hint {
		margin: 0;
		color: var(--muted);
		font-size: 13px;
	}

	/* 上方列、播放區、分頁、時間軸：從空白處拖過去不會把整頁的字反白（輸入框裡照常能選字）。 */
	.topbar,
	.transport,
	.tabs,
	.timeline-host {
		user-select: none;
		-webkit-user-select: none;
	}
	:is(.topbar, .transport, .timeline-host) :global(input) {
		user-select: text;
		-webkit-user-select: text;
	}

	/* 「跳到時間軸」：不佔版面；Tab 到它才從左上角出現。 */
	.skip {
		position: fixed;
		top: 8px;
		left: 8px;
		z-index: 200;
		translate: 0 calc(-100% - 16px);
	}
	.skip:focus-visible {
		translate: none;
	}
	/* 按略過連結聚焦的是整塊時間軸、場地、右邊欄：用跟其他東西一樣的焦點框，框在裡面（外面會被裁掉）。 */
	:is(.timeline-host, .field-host, .inspector):focus-visible {
		outline-offset: -2px;
	}

	/* 讓時間軸撐滿這一列、自己捲動。 */
	.timeline-host {
		grid-column: 1 / -1;
		min-height: 0;
		display: grid;
		grid-template-rows: minmax(0, 1fr);
	}

	/* 「還沒存」、首頁「丟掉」的確認：蓋過窄螢幕的提示（回首頁也會問） */
	:global(.backdrop:has(> .discard-box)) {
		align-items: flex-start;
		padding-top: 72px;
		z-index: 110;
	}
	:global(.discard-box) {
		width: min(420px, 100%);
		box-shadow: var(--shadow-pop);
		border-radius: 10px;
	}
	/* 手機的首頁：「丟掉」「刪掉」的確認框貼在畫面下面（手指附近），不用伸到最上面按（U45） */
	@media (max-width: 760px), (max-height: 599px) {
		:global(.backdrop:has(> .discard-box.sheet)) {
			align-items: flex-end;
			padding: 0;
		}
		:global(.discard-box.sheet) {
			width: 100%;
			max-width: 560px;
			border-radius: 12px 12px 0 0;
			padding-bottom: max(16px, env(safe-area-inset-bottom));
		}
	}
	/* 傳上雲端時音樂檔太大的框 */
	.too-big-actions {
		display: flex;
		justify-content: flex-end;
	}
	:global(.too-big) h2 {
		margin: 0;
		font-size: 15px;
	}
	:global(.too-big) p {
		margin: 0;
		font-size: 13px;
	}
	:global(.too-big) {
		display: grid;
		gap: 10px;
		padding: 14px 16px;
	}

	@media print {
		.print-hidden {
			display: none;
		}
		/* 印記一次全上表、總表：只印練習畫面裡的表，不印上方列和提示 */
		.editor.practicing {
			display: block;
			height: auto;
			background: none;
		}
		.editor.practicing > .topbar {
			display: none;
		}
	}

	/* ---------- 上方列永遠一行（#280）：電腦、橫拿的 iPad ----------
	   視窗窄的時候不換行，字照這個順序收成圖示（只看寬度，不看高矮）：
	   1600px 以下節拍器、重複；1300px 以下選單、編輯、檢視；1100px 以下八拍表（觸控也一樣：橫拿的 iPad 1180 寬放得下）。
	   一直有字的：編排｜練習、存檔、流程名字。收掉字的按鈕都有 title，報讀軟體照樣讀得到字。
	   窄螢幕（手機檢視畫面）不走這裡，照下面「窄螢幕」那幾段。 */

	/* 只給報讀軟體讀的字：復原、重做一律只有圖示（滑鼠移上去寫會復原什麼和快捷鍵） */
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	@media (max-width: 1600px) {
		:where(.editor:not(.narrow)) .short-hide {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}
	}
	@media (max-width: 1300px) {
		:where(.editor:not(.narrow)) .tight-hide {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}
	}
	@media (max-width: 1100px) {
		:where(.editor:not(.narrow)) .tightest-hide {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}
	}
	/* 英文「8-count sheet」比「八拍表」長一倍：觸控 1180 寬（橫拿的 iPad）也只畫圖示，流程名字才看得到（B21） */
	@media (max-width: 1180px) and (pointer: coarse) {
		:global(html:lang(en)) :where(.editor:not(.narrow)) .tightest-hide {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}
	}
	/* 一行放得下：間距、時間那一格、重複旁邊的 A、B、✕ 收小一點（流程名字才至少露出 3 個字） */
	@media (max-width: 1760px) {
		:where(.editor:not(.narrow)) .topbar {
			gap: 8px;
		}
		:where(.editor:not(.narrow)) .transport {
			gap: 4px;
		}
		:where(.editor:not(.narrow)) .toggle {
			padding-inline: 8px;
		}
		:where(.editor:not(.narrow)) .board {
			min-width: 132px;
			padding-inline: 8px;
		}
		:where(.editor:not(.narrow)) .repeat-group {
			gap: 2px;
		}
	}
	/* 滑鼠才收窄，手指照樣至少 32px */
	@media (max-width: 1760px) and (pointer: fine) {
		:where(.editor:not(.narrow)) .ab {
			min-width: 22px;
			padding-inline: 4px;
		}
	}
	/* 1180 寬以下（橫拿的 iPad 1180×820）：分隔線不留空、只有圖示的按鈕左右收小（還是至少 32px，手指點得到） */
	@media (max-width: 1180px) {
		:where(.editor:not(.narrow)) .sep {
			margin: 0;
		}
		:where(.editor:not(.narrow)) .actions :global(button.ghost) {
			padding-inline: 7px;
		}
	}
	/* 1280 寬以下（滑鼠）：只有圖示的按鈕左右再收小 */
	@media (max-width: 1280px) and (pointer: fine) {
		:where(.editor:not(.narrow)) .actions :global(button.ghost) {
			padding-inline: 5px;
		}
	}
	/* 1024 寬（滑鼠、手指）和觸控的 1194 寬以下（橫拿的 iPad 1180、11 吋 iPad Pro 1194）：「編排｜練習」、速度、「⋯」、名字那一欄左右收小。
	   觸控的按鈕點得到的範圍要 44px（U24），1194 寬不收的話流程名字只剩 2 個字 */
	@media (max-width: 1100px), (max-width: 1194px) and (pointer: coarse) {
		:where(.editor:not(.narrow)) .view button {
			padding-inline: 8px;
		}
		:where(.editor:not(.narrow)) .view .long {
			display: none;
		}
		:where(.editor:not(.narrow)) .view [data-short]::after {
			content: attr(data-short);
		}
		:where(.editor:not(.narrow)) .speed {
			padding-inline: 3px;
		}
		:where(.editor:not(.narrow)) .more {
			padding-inline: 7px;
		}
		:where(.editor:not(.narrow)) .title {
			gap: 6px;
		}
	}
	/* 1024 寬（滑鼠）：右邊的按鈕、名字那一欄靠緊一點，A、B、✕ 再窄一點，流程名字才至少露出 3 個字（N55） */
	@media (max-width: 1100px) and (pointer: fine) {
		:where(.editor:not(.narrow)) .actions {
			gap: 2px;
		}
		:where(.editor:not(.narrow)) .title {
			gap: 4px;
		}
		:where(.editor:not(.narrow)) .ab {
			min-width: 20px;
			padding-inline: 3px;
		}
	}
	/* 1024 寬（手指）：A、B 各要 32px，右邊的按鈕會擠出畫面、流程名字被擠掉。
	   藏起 A、B（用手指在八拍尺上面那一條拖出範圍）；✕ 留著，才拿得掉範圍。右邊的按鈕、名字那一欄靠緊，
	   只有圖示的按鈕從 40px 寬收成 34px（手指照樣至少 32px）。 */
	@media (max-width: 1100px) and (pointer: coarse) {
		:where(.editor:not(.narrow)) .set-end {
			display: none;
		}
		:where(.editor:not(.narrow)) .actions {
			gap: 2px;
		}
		:where(.editor:not(.narrow)) .title {
			gap: 4px;
		}
		:where(.editor:not(.narrow)) .topbar .actions :global(button.ghost),
		:where(.editor:not(.narrow)) .topbar .more,
		:where(.editor:not(.narrow)) .topbar .ab {
			min-width: 34px;
			padding-inline: 5px;
		}
	}

	/* ---------- 窄螢幕（手機檢視畫面、練習）的上方列 ----------
	   選單（只畫圖示）、流程名字、「編排｜練習」；其他按鈕都收在選單裡，場地才有地方畫大。
	   編排的播放區在場地下面。 */
	.editor.narrow .topbar {
		grid-template-columns: minmax(0, 1fr);
		gap: 8px;
		padding: 6px 12px;
	}
	.narrow .topbar .transport {
		justify-content: center;
	}
	/* 寬度夠時放回同一排，橫拿手機才有高度看完整張記錄卡。 */
	@media (min-width: 600px) {
		.editor.narrow.practicing .topbar {
			grid-template-columns: minmax(0, 1fr) auto;
		}
	}
	.editor.narrow .title {
		align-items: center;
		gap: 8px;
	}
	/* 名字吃剩下的寬，放不下用「…」；「編排｜練習」不被擠掉 */
	.editor.narrow .title b {
		flex: 1 1 0;
		min-width: 2em;
	}
	.editor.narrow .menu {
		justify-content: center;
		width: 40px;
		height: 40px;
		padding: 0;
	}
	.editor.narrow .view button {
		padding-inline: 8px;
	}
	.editor.narrow .copy-bar {
		margin: 0 -12px -6px;
		padding: 4px 12px;
	}
	/* 選單裡的「誰開著」：一人一行，頭像旁邊寫名字和在編輯還是檢視 */
	.present-rows {
		display: grid;
		gap: 4px;
		margin: 0;
		padding: 6px 10px;
		list-style: none;
		font-size: 14px;
	}
	.present-rows li {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	@media (max-width: 1280px) {
		/* 登入時本機流程多的「傳上雲端」只留圖示（滑過去看得到字），流程名字才不會被擠掉 */
		.upload-text {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}
	}

	/* ---------- 首頁 ---------- */
	.opening-link {
		min-height: 100dvh;
		display: grid;
		place-items: center;
		margin: 0;
		color: var(--muted);
	}
	.home {
		position: relative;
		min-height: 100dvh;
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 460px);
		gap: 56px;
		/* 貼上方：新建表單出現錯誤、最近的流程變多時，上面的東西不跳 */
		align-items: start;
		max-width: 1040px;
		margin: 0 auto;
		padding: max(48px, 10dvh) 32px 48px;
	}
	/* 矮的畫面（手機橫拿）：上面留給右上角那排（語言、使用說明、登入），不壓到右欄的提示（B46） */
	@media (max-height: 599px) {
		.home {
			padding-top: 72px;
		}
	}
	.home-top {
		position: absolute;
		top: 16px;
		right: 16px;
		display: flex;
		gap: 8px;
	}
	.home-top > a {
		text-decoration: none;
	}
	.intro {
		display: grid;
		gap: 20px;
		align-content: center;
	}
	.intro-mat {
		width: 180px;
		height: auto;
	}
	.intro-mat rect {
		fill: var(--mat);
	}
	.intro-mat rect:nth-child(odd) {
		fill: #3570c4;
	}
	.intro-mat circle {
		stroke: var(--ink);
		stroke-width: 0.8;
	}
	.intro-mat .b {
		fill: #fff;
	}
	.intro-mat .t {
		fill: var(--top);
	}
	/* 「競技啦啦隊」「流程編輯器」各一行，不在字中間斷開：欄窄（761–900 寬）時字跟著縮 */
	.intro h1 {
		font-size: clamp(30px, 4.4vw, 40px);
		word-break: keep-all;
		line-height: 1.15;
		font-weight: 800;
		letter-spacing: 0.02em;
		color: var(--ink);
	}
	.intro p {
		max-width: 26em;
		font-size: 15px;
		line-height: 1.7;
		color: var(--muted);
	}
	.start {
		display: grid;
		/* 最近的流程名字很長時不撐寬整欄（名字自己截斷） */
		grid-template-columns: minmax(0, 1fr);
		gap: 14px;
	}
	.home-open {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 10px;
		color: var(--muted);
		font-size: 13px;
	}
	.home .error {
		text-align: center;
	}
	/* 窄螢幕：沒有新建，「開啟流程檔」是最大的一塊 */
	.home-view-only {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		padding: 10px 12px;
		border-radius: 8px;
		border-left: 3px solid #3b2a6b;
		background: #efeaf8;
		color: var(--ink);
		font-size: 14px;
		line-height: 1.6;
	}
	.start.narrow .open {
		flex: 1;
		justify-content: center;
		padding: 18px 16px;
		font-size: 18px;
		font-weight: 700;
	}
	.recent {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 8px;
		margin-top: 10px;
	}
	.recent h2 {
		font-size: 13px;
		font-weight: 600;
		color: var(--muted);
	}
	.recent ul,
	.cloud-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 6px;
	}
	.recent li,
	.cloud-list li {
		display: flex;
		align-items: center;
		gap: 16px;
	}
	.recent-open {
		flex: 1;
		min-width: 0;
		justify-content: space-between;
		gap: 12px;
		padding: 8px 12px;
	}
	.recent-name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		font-weight: 600;
	}
	.recent-meta {
		color: var(--muted);
		font-size: 12px;
	}
	/* 這台還沒傳的成功率紀錄（#260） */
	.unsent-count {
		flex: none;
		padding: 0 6px;
		border-radius: 4px;
		background: #fef3c7;
		color: #92400e;
		font-size: 12px;
		font-weight: 700;
	}
	/* 這台有離線副本（#261） */
	.copy-tag {
		flex: none;
		padding: 0 6px;
		border-radius: 4px;
		background: #e2e8f0;
		color: #334155;
		font-size: 12px;
	}
	/* 斷網時雲端那塊上面一條灰的、最下面看不到幾支 */
	.offline-bar {
		margin: 0 0 8px;
		padding: 6px 10px;
		border-radius: 6px;
		background: #e2e8f0;
		color: #334155;
		font-size: 13px;
	}
	.offline-more {
		margin: 8px 0 0;
		color: #64748b;
		font-size: 13px;
	}
	/* 被收回時沒傳的（#260）：擋住畫面的框 */
	:global(.lost-box) {
		width: min(480px, 100%);
		border-radius: 10px;
		box-shadow: var(--shadow-pop);
	}
	.lost {
		display: grid;
		gap: 10px;
		padding: 18px;
	}
	.lost h2 {
		margin: 0;
		font-size: 17px;
		color: #991b1b;
	}
	.lost p {
		margin: 0;
	}
	.lost table {
		border-collapse: collapse;
		font-size: 13px;
	}
	.lost th,
	.lost td {
		padding: 2px 12px 2px 0;
		text-align: left;
	}
	.lost .run {
		margin-left: 4px;
		color: var(--muted);
	}
	.lost .buttons {
		display: flex;
		justify-content: flex-end;
	}
	.recent-drop {
		color: var(--muted);
		font-size: 12px;
	}
	/* 手指：「丟掉」看起來不變，點得到的範圍撐到 44×44（U45）；往左只蓋到它和打開那一列中間的空隙 */
	@media (pointer: coarse) {
		.recent-drop {
			position: relative;
		}
		.recent-drop::before {
			content: '';
			position: absolute;
			inset: min(0px, calc(50% - 22px));
		}
	}
	.recent-note {
		color: var(--muted);
		font-size: 12px;
	}
	.empty {
		color: var(--muted);
		font-size: 13px;
	}

	/* ---------- 登入後的首頁：兩欄（左邊清單、右邊新建），最上面一條 ---------- */
	.home.signed-in {
		grid-template-columns: minmax(0, 1fr) minmax(0, 420px);
		grid-template-rows: auto 1fr;
		gap: 24px 40px;
		max-width: 1100px;
		padding: 0 24px 48px;
	}
	/* 最上面有黃色提示（#417，U146）：多一列給它，撐開的 1fr 還是清單那一列，標題列下面不多出空白 */
	.home.signed-in:has(> .revoked) {
		grid-template-rows: auto auto 1fr;
	}
	/* 「隱私權政策・支援」（#372）：首頁最下面一整行 */
	.home-foot {
		grid-column: 1 / -1;
	}
	.home-bar {
		grid-column: 1 / -1;
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 12px 0;
		border-bottom: 1px solid var(--line);
	}
	.home-bar > a {
		text-decoration: none;
	}
	/* 英文的網站名字和「Guide (Chinese only)」長（U25）：手機上網站名字自己一行，語言、使用說明、帳號排下一行，帳號名字不被擠到只剩「▾」 */
	@media (max-width: 600px) {
		:global(html:lang(en)) .home-bar {
			flex-wrap: wrap;
		}
		:global(html:lang(en)) .home-bar > .brand {
			flex-basis: 100%;
		}
	}
	.brand {
		flex: 1;
		/* 名字很長時帳號選單先縮（B23），網站名字至少留這麼寬，不擠成一字一行 */
		min-width: 5em;
		font-weight: 800;
		color: var(--ink);
	}
	.revoked {
		grid-column: 1 / -1;
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 12px 0 0;
		padding: 8px 8px 8px 14px;
		background: var(--warn-bg);
		color: var(--warn-text);
		border-radius: var(--radius);
		font-size: 14px;
	}
	.revoked span {
		flex: 1;
	}
	.resume {
		grid-column: 1 / -1;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 16px;
		margin: 12px 0 0;
		padding: 8px 8px 8px 14px;
		background: var(--sel-soft);
		border-radius: var(--radius);
		font-size: 15px;
		font-weight: 600;
	}
	.resume span {
		flex: 1 1 240px;
	}
	.moved {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 16px;
		margin: 0;
		padding: 10px 16px;
		background: var(--warn-bg);
		color: var(--warn-text);
		font-size: 14px;
	}
	.moved span {
		flex: 1 1 280px;
	}
	.moved .btn {
		text-decoration: none;
	}
	.home-lists {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 24px;
	}
	.area {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 8px;
		margin: 0;
		padding: 16px 18px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 14px;
	}
	.area h2 {
		font-size: 18px;
		font-weight: 700;
		color: var(--ink);
	}
	.area h3 {
		font-size: 13px;
		font-weight: 600;
		color: var(--muted);
	}
	.where {
		border: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 6px;
	}
	.where legend {
		padding: 0;
		margin-bottom: 6px;
		font-size: 13px;
		font-weight: 600;
	}
	.where label {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 6px;
		padding: 6px 10px;
		border: 1px solid var(--line);
		border-radius: var(--radius);
		font-size: 14px;
	}
	.where label:has(input:checked) {
		border-color: var(--mat);
		background: var(--mat-soft);
	}
	.where label:has(input:disabled) {
		opacity: 0.6;
	}
	.where small {
		color: var(--muted);
		font-size: 12px;
	}

	/* 對話框開著時的提示：釘在視窗下方中間，蓋過對話框的背景（50）和八拍表（60） */
	.dialog-toast :global(div.toast) {
		position: fixed;
		bottom: max(16px, env(safe-area-inset-bottom));
		z-index: 70;
	}
	/* 首頁的提示浮在視窗下方中間（NoticeToast 自己是 absolute，這裡釘在視窗上） */
	.home-toast :global(div.toast) {
		position: fixed;
		bottom: max(16px, env(safe-area-inset-bottom));
		z-index: 20;
	}
	@media (max-width: 760px) {
		.home {
			grid-template-columns: minmax(0, 1fr);
			gap: 28px;
			/* 上面留給右上角那排（語言、使用說明、登入），不蓋到圖 */
			padding: 72px 16px 32px;
		}
		/* 手機：一欄，清單在上、新建在下 */
		.home.signed-in {
			grid-template-columns: minmax(0, 1fr);
			gap: 20px;
			padding: 0 16px 32px;
		}
		.intro h1 {
			font-size: 30px;
		}
	}
</style>
