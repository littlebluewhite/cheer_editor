// 播放器：把流程核心算好的播放計畫排進音訊引擎，再把「喇叭正在播的時間」換回流程秒數。
// 拍子和段的換算都在流程核心；這裡只做時鐘的加減。播放（#lib/playback.svelte.js）的內部，只有它在用。

import { playbackPlan, playStartSec, rangeSeconds, totalSeconds, type Flow, type PlaybackPlan, type RepeatRange } from '#lib/core';
import type { AudioEngine } from './engine.js';

/** 排程往後留一點時間，第一個音才不會被切掉。 */
const LEAD_SEC = 0.1;

/** 「重複」：喇叭播到這一圈結尾前這麼多秒，才排下一圈。排得晚，播放中改的流程、換選的動作下一圈就聽得到；留的時間夠畫面掉幾格也接得上。 */
const LAP_AHEAD_SEC = 0.5;

/** 「重複」每一圈播的：從流程第 fromSec 秒播 plan。 */
export interface Lap {
	plan: PlaybackPlan;
	fromSec: number;
}

/** 從 B 起播已沒有音樂；差一點點浮點誤差也算在端點。 */
export function outsideRepeat(span: { a: number; b: number | null }, sec: number): boolean {
	return sec < span.a - 1e-6 || (span.b !== null && sec >= span.b - 1e-6);
}

/** 每圈使用這次起播的流程；改段時由 reconfigure 換上新計畫。 */
function repeatLoop(flow: Flow, a: number, b: number): () => Lap {
	return () => ({ fromSec: a, plan: playbackPlan(flow, a, b) });
}

export type StartIntent = 'play' | 'seek' | 'resumeScrub' | 'setB';

interface StartOptions {
	fromSec: number;
	metronome: boolean;
	rate?: number;
	loop?: () => Lap | null;
	repeatCount?: number;
	repeatPauseSec?: number;
	intent?: StartIntent;
	latencyMs?: number;
	range?: RepeatRange | null;
}

export interface Player {
	readonly playing: boolean;
	readonly scrubbing: boolean;
	/** 按住進度條，暫停聲音並保留這一刻的輪次。 */
	pauseForScrub(latencyMs: number): number;
	/** 播放頭所在的重複次數；停在 B 倒數仍算剛播完的那次。沒有重複時是 0。 */
	readonly repeatPass: number;
	/** 上一格畫面在 B 還要等幾個整秒（向上取整）。 */
	readonly waitSeconds: number;
	/**
	 * 從流程第 fromSec 秒播 plan。一定要在使用者動作（按鈕、空白鍵）裡呼叫。
	 * rate：播放速度（0.5 = 慢一半；沒給是 1）。音樂交給引擎拉長，音高不變。
	 * loop 提供下一圈。repeatPauseSec 是兩圈之間的實際秒數。
	 */
	start(plan: PlaybackPlan, options: StartOptions): void;
	/** 依操作和重複範圍決定從哪一秒播，回傳實際起播位置。 */
	startFlow(flow: Flow, options: Omit<StartOptions, 'loop'>): number;
	/** 變速或改段：從喇叭正在播的位置重排，回傳接續的位置或已停下的結尾。 */
	reconfigure(flow: Flow, range: RepeatRange | null, rate: number, latencyMs: number): number;
	/** 改總次數，0 是無限。回傳播放頭的位置；若已播滿且正在倒數，立即停在 B。 */
	setRepeatCount(count: number, latencyMs: number): number | null;
	/** 更新還沒開始的停留，正在播的這一圈照常播到 B。 */
	setRepeatPause(seconds: number, latencyMs: number): number | null;
	setMetronome(on: boolean): void;
	stop(): void;
	/**
	 * 每一格畫面呼叫一次：喇叭正在播的那一刻（流程秒數），扣掉延遲校正（毫秒）。
	 * 最後一次播到結尾就停下並回傳 endSec。
	 */
	tick(latencyMs: number): number;
}

/** 一圈之前的安靜時間（音訊時鐘），以及這時場地要顯示的 B。 */
interface RepeatWait {
	/** 重排前畫面已看見倒數，保留它的起點；喇叭仍照新速度播完這一圈。 */
	shownStart?: number;
	start: number;
	until: number;
	atSec: number;
}

/** 排進引擎的一圈：流程第 fromSec 秒在 AudioContext 的 t0。 */
interface Scheduled {
	pass: number;
	clicks: PlaybackPlan['clicks'];
	wait?: RepeatWait;
	t0: number;
	fromSec: number;
	endSec: number;
}

export function createPlayer(engine: AudioEngine): Player {
	let scrub: { pass: number; range: RepeatRange | null } | undefined;
	let session: { range: RepeatRange | null; laps: Scheduled[]; repeatCount: number; repeatPauseSec: number; rate: number; metronome: boolean; loop: (() => Lap | null) | null } | null = null;

	let waiting: RepeatWait | undefined;
	let waitSeconds = 0;
	let repeatPass = 0;

	function stop() {
		scrub = undefined;
		waiting = undefined;
		waitSeconds = 0;
		repeatPass = 0;
		engine.stopAll();
		session = null;
	}

	/** 開啟節拍器時只排音訊時鐘還沒過的拍，沿用原本每圈的起播時間。 */
	function scheduleClicks(lap: Scheduled, rate: number, from: number) {
		for (const click of lap.clicks) {
			const when = lap.t0 + (click.sec - lap.fromSec) / rate;
			if (when >= from) engine.click(when, click.accent);
		}
	}

	/** 把一圈排進引擎：流程第 fromSec 秒 = AudioContext 的 t0；慢速時流程 1 秒是 1 / rate 秒。 */
	function schedule({ plan, fromSec }: Lap, t0: number, rate: number, metronome: boolean, pass: number): Scheduled {
		const lap = { t0, fromSec, endSec: plan.endSec, clicks: plan.clicks, pass };
		for (const c of plan.clips) engine.playClip(c.audioId, t0 + (c.sec - fromSec) / rate, c.fileSec, c.durationSec, rate);
		if (metronome) scheduleClicks(lap, rate, -Infinity);
		return lap;
	}

	/**
	 * 重複：喇叭（audible）快播到最後排好的那一圈結尾，就跟 loop 要下一圈，排在結尾加上停留秒數的位置。
	 * 舊的圈留到畫面（扣掉延遲校正）播過它才丟（tick 裡丟）：圈很短、延遲校正很大時，畫面還在好幾圈前。
	 */
	function queueLap(audible: number) {
		// 圈比 LAP_AHEAD_SEC 短、畫面又卡（一格比一圈久）時，一次要排好幾圈才接得上
		while (session?.loop) {
			const last = session.laps.at(-1)!;
			if (session.repeatCount && last.pass >= session.repeatCount) return;
			const end = last.t0 + (last.endSec - last.fromSec) / session.rate;
			if (audible < end - LAP_AHEAD_SEC) return;
			let t0 = end + session.repeatPauseSec;
			// 分頁在背景、好一陣子沒有畫面：錯過的圈不補，從現在接著播（排在過去的時間會馬上一起響）
			if (t0 < engine.currentTime()) t0 = engine.currentTime() + LEAD_SEC;
			const lap = session.loop();
			// 沒有下一圈，或下一圈沒有長度（排不完）：不再重複
			if (!lap || lap.plan.endSec <= lap.fromSec) {
				session.loop = null;
				return;
			}
			const next = schedule(lap, t0, session.rate, session.metronome, last.pass + 1);
			if (session.repeatPauseSec > 0) next.wait = { start: end, until: t0, atSec: last.endSec };
			session.laps.push(next);
		}
	}

	// 畫面或喇叭已到 B 倒數，就從下一次接著播。
	function positionForSeek(latencyMs: number) {
		const sec = player.tick(Math.min(0, latencyMs));
		return { sec, pass: repeatPass + (waiting ? 1 : 0) };
	}

	function begin(plan: PlaybackPlan, options: StartOptions, firstPass: number, hold?: RepeatWait, nextAfterTail?: Lap) {
		const { fromSec, metronome, rate = 1, loop, repeatCount = 0, repeatPauseSec = 0, range = null } = options;
		stop();
		engine.resume();
		// 慢速的音樂先拉長（可能要一點時間），拉好才定 t0，第一個音才對得上。
		// 重複時下一圈的也先拉（範圍跨兩個音樂檔時，跳回 A 才拉會來不及）
		if (rate !== 1) {
			const next = !repeatCount || firstPass < repeatCount ? loop?.() : null;
			const clips = [...plan.clips, ...(next?.plan.clips ?? [])];
			engine.prepare([...new Set(clips.map((c) => c.audioId))], rate);
		}
		const now = engine.currentTime();
		const waitBefore = nextAfterTail ? undefined : hold;
		const t0 = waitBefore ? Math.max(now, waitBefore.until) : now + LEAD_SEC;
		repeatPass = loop ? firstPass : 0;
		const first = schedule({ plan, fromSec }, t0, rate, metronome, waitBefore ? repeatPass + 1 : repeatPass);
		const laps = [first];
		if (hold && nextAfterTail) {
			const end = t0 + (plan.endSec - fromSec) / rate;
			const next = schedule(nextAfterTail, Math.max(end, hold.until), rate, metronome, repeatPass + 1);
			next.wait = { ...hold, start: end, until: next.t0 };
			laps.push(next);
		} else if (waitBefore) first.wait = { ...waitBefore, until: t0 };
		session = { range, laps, rate, metronome, repeatCount, repeatPauseSec, loop: loop ?? null };
		queueLap(now);
	}

	const player: Player = {
		get scrubbing() {
			return scrub !== undefined;
		},
		pauseForScrub(latencyMs) {
			const { sec, pass } = positionForSeek(latencyMs);
			if (session) {
				const { range } = session;
				stop();
				scrub = { range, pass };
			}
			return sec;
		},
		get playing() {
			return session !== null;
		},
		get repeatPass() {
			return repeatPass;
		},
		get waitSeconds() {
			return waitSeconds;
		},
		startFlow(flow, options) {
			const span = options.range && rangeSeconds(flow, options.range);
			const b = span?.b ?? undefined;
			let fromSec = options.fromSec;
			if (!span || b == null) fromSec = playStartSec(flow, fromSec);
			else if (options.intent === 'setB' || outsideRepeat(span, fromSec)) fromSec = span.a;
			player.start(playbackPlan(flow, fromSec, b), {
				...options, fromSec, loop: span && b != null ? repeatLoop(flow, span.a, b) : undefined
			});
			return fromSec;
		},
		start(plan, options) {
			const { intent = 'play', latencyMs = 0, range = null } = options;
			let firstPass = 1;
			// 按 B 定出新範圍從第 1 次算；同一範圍則跟跳回 A 一樣接續。
			if (session?.loop && (intent === 'seek' || (intent === 'setB' && range === session.range))) {
				firstPass = positionForSeek(latencyMs).pass;
				if (!session) return;
			} else if (intent === 'resumeScrub') {
				if (!scrub) return;
				if (range === scrub.range) firstPass = scrub.pass || 1;
			}
			begin(plan, options, firstPass);
		},
		reconfigure(flow, range, rate, latencyMs) {
			const shownAt = engine.audibleTime() - latencyMs / 1000;
			queueLap(shownAt);
			const sec = player.tick(0);
			const end = totalSeconds(flow);
			if (!session) return Math.min(sec, end);
			const span = range && rangeSeconds(flow, range);
			const b = span?.b;
			const loop = span && b != null ? repeatLoop(flow, span.a, b) : undefined;
			const next = session.laps.find(lap => lap.pass === repeatPass + 1)?.wait;
			const started = waiting ?? (next && (next.shownStart !== undefined || shownAt >= next.start) ? next : undefined);
			const hold = started && b != null ? { ...started, shownStart: started.shownStart ?? started.start, atSec: b } : undefined;
			if (!hold && sec >= end) {
				stop();
				return end;
			}
			const outside = span && outsideRepeat(span, sec);
			const nextAfterTail = hold && !waiting && !outside ? loop?.() : undefined;
			// 改段後已經超過新 B，直接等原期限，不重播當次。
			if (hold && !nextAfterTail) hold.start = Math.min(hold.start, engine.audibleTime());
			const fromSec = span && (outside || (hold && !nextAfterTail)) ? span.a : sec;
			begin(playbackPlan(flow, fromSec, b ?? undefined), {
				fromSec, rate, range, loop, repeatCount: session.repeatCount,
				repeatPauseSec: session.repeatPauseSec, metronome: session.metronome
			}, repeatPass || 1, hold, nextAfterTail);
			return hold ? player.tick(latencyMs) : fromSec;
		},
		setRepeatCount(count, latencyMs) {
			if (!session?.loop) return null;
			const sec = player.tick(latencyMs);
			if (!session) return sec;
			session.repeatCount = count;
			const now = engine.audibleTime();
			// 畫面和喇叭已走到的那次都播到 B；超出次數且還沒起播的音樂和拍聲一起撤掉。
			const lastPass = Math.max(count, repeatPass);
			const index = count ? session.laps.findIndex((lap) => lap.pass > lastPass && lap.t0 > now + 1e-6) : -1;
			if (index >= 0) {
				const next = session.laps[index];
				if (next.wait && (index === 0 || now >= next.wait.start)) {
					stop();
					return next.wait.atSec;
				}
				engine.stopAll(next.t0);
				session.laps.splice(index);
			}
			return player.tick(latencyMs);
		},
		setMetronome(on) {
			if (!session || on === session.metronome) return;
			session.metronome = on;
			if (!on) return engine.stopClicks();
			const now = engine.currentTime();
			for (const lap of session.laps) scheduleClicks(lap, session.rate, now);
		},
		setRepeatPause(seconds, latencyMs) {
			if (!session?.loop) return null;
			const sec = player.tick(latencyMs);
			if (!session) return sec;
			session.repeatPauseSec = seconds;
			const started = engine.audibleTime() - Math.min(0, latencyMs) / 1000;
			// 接近 B 時下一圈可能已經排進引擎。只重排尚未開始等的圈，保留已開始的倒數和這一圈的音樂。
			const index = session.laps.findIndex((lap, i) =>
				i > 0 && lap.wait?.shownStart === undefined && (lap.wait?.start ?? lap.t0) > started);
			if (index > 0) {
				engine.stopAll(session.laps[index].t0);
				session.laps.splice(index);
				queueLap(started);
			}
			return sec;
		},
		stop,
		tick(latencyMs) {
			if (!session) return 0;
			const { rate } = session;
			const audible = engine.audibleTime();
			// 畫面上的播放頭扣掉延遲校正；延遲校正是真的時間，慢速時換成流程秒數也要乘上速度
			const shownAt = audible - latencyMs / 1000;
			// 重複：快播完排好的最後一圈，就再排下一圈。看喇叭的時間，不看扣掉延遲校正的，才不會排晚；
			// 延遲校正是負的（畫面提早）時看畫面的，畫面才不會跑到排好的圈後面、卡在 B
			queueLap(Math.max(audible, shownAt));
			// 畫面和喇叭都播過的圈丟掉（最後一圈留著）。播放中改延遲校正，畫面會退回喇叭那一圈
			const passed = Math.min(audible, shownAt);
			while (session.laps.length > 1 && session.laps[1].t0 <= passed) session.laps.shift();
			// 剛好在接縫（差一點點浮點誤差）算下一圈的開頭，不顯示成上一圈的結尾
			const index = session.laps.findLastIndex((l) => l.t0 <= shownAt + 1e-6);
			const gap = session.laps[index + 1]?.wait;
			const waitStart = gap && (latencyMs < 0 ? Math.min(gap.start, gap.shownStart ?? gap.start) : gap.start);
			waiting = waitStart !== undefined && shownAt + 1e-6 >= waitStart ? gap : undefined;
			waitSeconds = waiting ? Math.ceil(waiting.until - shownAt - 1e-6) : 0;
			if (waiting) {
				repeatPass = session.laps[index + 1].pass - 1;
				return waiting.atSec;
			}
			const lap = session.laps[Math.max(0, index)];
			repeatPass = lap.pass;
			const { t0, fromSec, endSec } = lap;
			const shown = fromSec + (shownAt - t0) * rate;
			// 聲音播完、畫面上的播放頭（扣掉延遲校正）也走到結尾，才停；不切掉聲音，也不跳過最後一段。
			if (lap === session.laps.at(-1) && passed + 1e-6 >= t0 + (endSec - fromSec) / rate) {
				stop();
				return endSec;
			}
			return Math.min(Math.max(shown, fromSec), endSec);
		}
	};
	return player;
}
