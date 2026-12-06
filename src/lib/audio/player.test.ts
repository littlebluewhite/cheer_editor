import { describe, expect, it } from 'vitest';
import { loadSegmentAudio, playbackPlan, rangeEnd, updateSegment, type PlaybackPlan } from '#lib/core';
import { flowOf, libSample } from '#lib/test-flows.js';
import { createPlayer } from './player.js';
import { createFakeEngine } from './fake-engine.js';

const plan: PlaybackPlan = {
	clips: [
		{ audioId: 'a1', sec: 0, fileSec: 0.42, durationSec: 3.2 },
		{ audioId: 'a2', sec: 5.2, fileSec: 1, durationSec: 1.5 }
	],
	clicks: [
		{ sec: 0, accent: true },
		{ sec: 0.4, accent: false },
		{ sec: 5.2, accent: true }
	],
	endSec: 6.7
};

describe('播放器', () => {
	it('播放時先 resume（使用者按下的那一刻），把音樂排在流程時間對應的 AudioContext 時間', () => {
		const engine = createFakeEngine();
		engine.time = 10;
		const player = createPlayer(engine);
		player.start(plan, { fromSec: 0, metronome: false });
		expect(engine.resumed).toBe(true);
		expect(engine.clicks).toEqual([]);
		// 第二個音樂段在第一段開始後 5.2 秒（中間是口號段）
		const [c1, c2] = engine.clips;
		expect(c1.audioId).toBe('a1');
		expect(c1.offset).toBe(0.42);
		expect(c1.duration).toBe(3.2);
		expect(c2.when - c1.when).toBeCloseTo(5.2, 9);
		expect(c1.when).toBeGreaterThanOrEqual(10);
	});

	it('節拍器打開時，每一聲排在對應的時間', () => {
		const engine = createFakeEngine();
		const player = createPlayer(engine);
		player.start(plan, { fromSec: 0, metronome: true });
		const t0 = engine.clips[0].when;
		expect(engine.clicks.map((c) => [Math.round((c.when - t0) * 1e6) / 1e6, c.accent])).toEqual([
			[0, true],
			[0.4, false],
			[5.2, true]
		]);
	});

	it('播放頭 = 喇叭正在播的時間換回流程秒數，口號段時間照走', () => {
		const engine = createFakeEngine();
		const player = createPlayer(engine);
		player.start(plan, { fromSec: 0, metronome: false });
		const t0 = engine.clips[0].when;
		engine.audible = t0 - 0.05; // 還沒出聲
		expect(player.tick(0)).toBe(0);
		engine.audible = t0 + 4.1; // 口號段中間
		expect(player.tick(0)).toBeCloseTo(4.1, 9);
		expect(player.playing).toBe(true);
	});

	it('從中間播：播放頭從那一刻起算', () => {
		const engine = createFakeEngine();
		const player = createPlayer(engine);
		player.start({ ...plan, clips: [plan.clips[1]] }, { fromSec: 5.2, metronome: false });
		engine.audible = engine.clips[0].when + 1;
		expect(player.tick(0)).toBeCloseTo(6.2, 9);
	});

	it('延遲校正：畫面晚這麼多毫秒', () => {
		const engine = createFakeEngine();
		const player = createPlayer(engine);
		player.start(plan, { fromSec: 0, metronome: false });
		engine.audible = engine.clips[0].when + 2;
		expect(player.tick(200)).toBeCloseTo(1.8, 9);
	});

	it('延遲校正是負的（畫面提早）：音樂還是播到最後才停', () => {
		const engine = createFakeEngine();
		const player = createPlayer(engine);
		player.start(plan, { fromSec: 0, metronome: false });
		engine.audible = engine.clips[0].when + 6.6; // 喇叭還在播最後 0.1 秒
		expect(player.tick(-200)).toBeLessThanOrEqual(6.7);
		expect(player.playing).toBe(true);
		expect(engine.clips).toHaveLength(2);
	});

	it('延遲校正是正的（畫面晚一點）：播放頭也走完最後那一小段才停', () => {
		const engine = createFakeEngine();
		const player = createPlayer(engine);
		player.start(plan, { fromSec: 0, metronome: false });
		engine.audible = engine.clips[0].when + 6.8; // 聲音播完了，畫面還差 0.1 秒
		expect(player.tick(200)).toBeCloseTo(6.6, 9);
		expect(player.playing).toBe(true);
		engine.audible = engine.clips[0].when + 6.9;
		expect(player.tick(200)).toBe(6.7);
		expect(player.playing).toBe(false);
	});

	it('播到最後自己停，播放頭停在結尾', () => {
		const engine = createFakeEngine();
		const player = createPlayer(engine);
		player.start(plan, { fromSec: 0, metronome: false });
		engine.audible = engine.clips[0].when + 7;
		expect(player.tick(0)).toBe(6.7);
		expect(player.playing).toBe(false);
		expect(engine.clips).toEqual([]);
	});

	it('暫停：停掉所有聲音', () => {
		const engine = createFakeEngine();
		const player = createPlayer(engine);
		player.start(plan, { fromSec: 0, metronome: true });
		player.stop();
		expect(player.playing).toBe(false);
		expect(engine.clips).toEqual([]);
		expect(engine.clicks).toEqual([]);
	});

	it('再播一次前，先停掉上一次排的聲音', () => {
		const engine = createFakeEngine();
		const player = createPlayer(engine);
		player.start(plan, { fromSec: 0, metronome: true });
		player.start({ ...plan, clips: [plan.clips[1]] }, { fromSec: 5.2, metronome: false });
		expect(engine.clips.map((c) => c.audioId)).toEqual(['a2']);
		expect(engine.clicks).toEqual([]);
	});

	it('重複、延遲校正是負的（畫面提早）：圈很短時播放頭照樣一圈一圈走，不會卡在 B', () => {
		const engine = createFakeEngine();
		const player = createPlayer(engine);
		const lap = { plan: { clips: [], clicks: [], endSec: 0.4 }, fromSec: 0 };
		player.start(lap.plan, { fromSec: 0, metronome: false, loop: () => lap });
		// t0 = 0.1；喇叭在第一圈的 0.25 秒，畫面提早 1 秒 = 第 1.25 秒 = 第 4 圈的 0.05 秒
		engine.audible = 0.35;
		expect(player.tick(-1000)).toBeCloseTo(0.05, 6);
		expect(player.repeatPass).toBe(4);
		player.tick(0);
		expect(player.repeatPass).toBe(1);
	});

	it('重複、播放中把負的延遲校正改回 0：播放頭跟著喇叭走，不會卡在 A', () => {
		const engine = createFakeEngine();
		const player = createPlayer(engine);
		const lap = { plan: { clips: [], clicks: [], endSec: 0.4 }, fromSec: 0 };
		player.start(lap.plan, { fromSec: 0, metronome: false, loop: () => lap });
		engine.audible = 0.35; // 喇叭在第一圈的 0.25 秒
		player.tick(-1000);
		expect(player.tick(0)).toBeCloseTo(0.25, 6);
	});

	it('畫面提早走到第 4 次時減為 1 次，播完第 4 次才停', () => {
		const engine = createFakeEngine();
		const player = createPlayer(engine);
		const lap = { plan: { clips: [], clicks: [], endSec: 0.4 }, fromSec: 0 };
		player.start(lap.plan, { fromSec: 0, metronome: false, loop: () => lap });
		engine.time = engine.audible = 0.35;
		player.tick(-1000);
		expect(player.repeatPass).toBe(4);
		player.setRepeatCount(1, -1000);
		expect(player.tick(-1000)).toBeCloseTo(0.05);
		expect(player.repeatPass).toBe(4);
		engine.time = engine.audible = 1.7;
		expect(player.tick(-1000)).toBe(0.4);
		expect(player.playing).toBe(false);
	});

	it.each([[500, 1.1], [0, 1.1], [-500, 0.7]])('喇叭或播放頭到了 B 就能跳回 A 提早開始最後一次（校正 %i 毫秒）', (latencyMs, elapsed) => {
		const engine = createFakeEngine();
		const player = createPlayer(engine);
		const lap = {
			fromSec: 2,
			plan: { clips: [{ audioId: 'a1', sec: 2, fileSec: 2, durationSec: 1 }], clicks: [], endSec: 3 }
		};
		const options = { fromSec: 2, metronome: false, loop: () => lap, repeatCount: 2, repeatPauseSec: 3 };
		player.start(lap.plan, options);
		engine.audible = engine.clips[0].when + elapsed;
		engine.time = engine.audible + 0.05;
		player.start(lap.plan, { ...options, intent: 'seek', latencyMs });
		expect(player.repeatPass).toBe(2);
		const restart = engine.clips[0].when;
		engine.audible = restart + 0.8;
		player.tick(latencyMs);
		expect(engine.clips.map((clip) => clip.duration)).toEqual([1]);
		expect(player.waitSeconds).toBe(0);
		engine.audible = restart + 1.5;
		expect(player.tick(latencyMs)).toBe(3);
		expect(player.playing).toBe(false);
	});

	it('半速播放到 B 後，音樂和節拍器安靜 3 個實際秒，畫面在 B 倒數再回 A', () => {
		const engine = createFakeEngine();
		const player = createPlayer(engine);
		const lap = {
			fromSec: 2,
			plan: { clips: [{ audioId: 'a1', sec: 2, fileSec: 2, durationSec: 1 }], clicks: [{ sec: 2, accent: true }], endSec: 3 }
		};
		player.start(lap.plan, { fromSec: 2, rate: 0.5, metronome: true, loop: () => lap, repeatPauseSec: 3 });
		const start = engine.clips[0].when;
		engine.time = engine.audible = start + 1.9;
		player.tick(0);
		expect(engine.clips.map((c) => c.when)).toEqual([start, start + 5]);
		expect(engine.clicks.map((c) => c.when)).toEqual([start, start + 5]);
		for (const [elapsed, left] of [[2.25, 3], [3.25, 2], [4.25, 1]]) {
			engine.time = engine.audible = start + elapsed;
			expect(player.tick(200)).toBe(3);
			expect(player.waitSeconds).toBe(left);
		}
		engine.time = engine.audible = start + 5.2;
		expect(player.tick(200)).toBeCloseTo(2, 8);
		expect(player.waitSeconds).toBe(0);
	});

	it.each([-500, 0, 500])('最後一次中途改速度，只安排喇叭還沒播到的片段和拍聲（校正 %i ms）', (latencyMs) => {
		const engine = createFakeEngine();
		const player = createPlayer(engine);
		const flow = flowOf(loadSegmentAudio(libSample(), 's1', 'test.mp3'));
		const range = { a: rangeEnd(flow, 0), b: rangeEnd(flow, 1.6) };
		const lap = { fromSec: 0, plan: playbackPlan(flow, 0, 1.6) };
		player.start(lap.plan, { fromSec: 0, metronome: true, loop: () => lap, range, repeatCount: 2 });
		const start = engine.clips[0].when;
		engine.audible = start + 1.3;
		engine.time = start + 1.35;
		player.tick(latencyMs);
		engine.audible = start + 2.6; // 第二次已播一秒，畫面還沒更新
		engine.time = start + 2.7;
		player.reconfigure(flow, range, 0.5, latencyMs);
		expect(player.repeatPass).toBe(2);
		expect(engine.clips).toEqual([expect.objectContaining({
			offset: expect.closeTo(1), duration: expect.closeTo(0.6), rate: 0.5
		})]);
		const restart = engine.clips[0].when;
		expect(engine.clicks.map(c => c.when)).toEqual([expect.closeTo(restart + 0.4)]);
		engine.audible = restart + 1.7;
		expect(player.tick(latencyMs)).toBeCloseTo(1.6);
		expect(player.playing).toBe(false);
	});

	it('改 BPM 後沿用當次，當次剩下的聲音和下一次都照新的段播放', () => {
		const engine = createFakeEngine();
		const player = createPlayer(engine);
		const flow = flowOf(loadSegmentAudio(libSample(), 's1', 'test.mp3'));
		const range = { a: rangeEnd(flow, 0), b: rangeEnd(flow, 1.6) };
		const lap = { fromSec: 0, plan: playbackPlan(flow, 0, 1.6) };
		player.start(lap.plan, { fromSec: 0, metronome: true, loop: () => lap, range, repeatCount: 2 });
		engine.audible = engine.clips[0].when + 1.1;
		engine.time = engine.audible + 0.05;
		player.reconfigure(flowOf(updateSegment(flow, 's1', { bpm: 120 })), range, 1, 0);
		expect(player.repeatPass).toBe(1);
		const [tail] = engine.clips;
		expect(tail.offset).toBeCloseTo(1.1);
		expect(tail.duration).toBeCloseTo(0.9);
		expect(engine.clicks.map(c => c.when)).toEqual([expect.closeTo(tail.when + 0.4)]);
		engine.audible = tail.when + 0.7;
		engine.time = engine.audible + 0.05;
		player.tick(0);
		expect(engine.clips[1]).toMatchObject({ when: expect.closeTo(tail.when + 0.9), offset: 0, duration: 2 });
		engine.audible = tail.when + 2.9;
		expect(player.tick(0)).toBe(2);
		expect(player.playing).toBe(false);
	});

	it('兩格畫面之間已到 B 時改停留秒數、切節拍器，照原期限回 A；播滿後調低次數立即停在 B', () => {
		const engine = createFakeEngine();
		const player = createPlayer(engine);
		const lap = { fromSec: 0, plan: {
			clips: [{ audioId: 'a1', sec: 0, fileSec: 0, durationSec: 1 }],
			clicks: [{ sec: 0, accent: true }], endSec: 1
		} };
		player.start(lap.plan, { fromSec: 0, metronome: true, loop: () => lap, repeatPauseSec: 2 });
		const start = engine.clips[0].when;
		engine.audible = start + 1.2;
		engine.time = start + 1.3;
		player.setRepeatPause(5, 500);
		player.setMetronome(false);
		expect(engine.clicks).toEqual([]);
		expect(engine.clips.map(c => c.when)).toEqual([start, start + 3]);
		player.setMetronome(true);
		expect(engine.clicks.map(c => c.when)).toEqual([start + 3]);
		engine.audible = start + 4.2;
		engine.time = start + 4.3;
		expect(player.setRepeatCount(2, 500)).toBe(1);
		expect(player.playing).toBe(false);
		expect(engine.clips).toEqual([]);
		expect(engine.clicks).toEqual([]);
	});

	it('慢速重複：下一圈要用的音樂檔也先拉長（不然第一次跳回 A 時才拉，聲音會晚）', () => {
		const engine = createFakeEngine();
		const prepared: string[] = [];
		engine.prepare = (ids) => void prepared.push(...ids);
		const player = createPlayer(engine);
		const first = { clips: [plan.clips[1]], clicks: [], endSec: 6.7 };
		const lap = { plan: { clips: [plan.clips[0]], clicks: [], endSec: 6.7 }, fromSec: 0 };
		player.start(first, { fromSec: 5.2, metronome: false, rate: 0.5, loop: () => lap });
		expect(prepared).toContain('a1');
		expect(prepared).toContain('a2');
	});

	it('縮短重複次數會撤掉已排好的音樂和節拍；在 B 前增加次數可以繼續播', () => {
		const engine = createFakeEngine();
		const player = createPlayer(engine);
		const lap = {
			fromSec: 0,
			plan: { clips: [{ audioId: 'a1', sec: 0, fileSec: 0, durationSec: 0.2 }], clicks: [{ sec: 0, accent: true }], endSec: 0.2 }
		};
		player.start(lap.plan, { fromSec: 0, metronome: true, loop: () => lap });
		const start = engine.clips[0].when;
		engine.time = engine.audible = start + 0.25;
		player.tick(0);
		expect(player.repeatPass).toBe(2);
		expect(engine.clips.length).toBeGreaterThan(2);
		player.setRepeatCount(1, 0);
		expect(engine.clips).toHaveLength(2);
		expect(engine.clicks).toHaveLength(2);
		expect(player.playing).toBe(true);
		player.setRepeatCount(3, 0);
		expect(engine.clips).toHaveLength(3);
		expect(engine.clicks).toHaveLength(3);
		const lastStart = engine.clips[2].when;
		engine.time = engine.audible = lastStart;
		player.tick(0);
		expect(player.repeatPass).toBe(3);
		expect(engine.clips).toHaveLength(3);
		engine.time = engine.audible = lastStart + 0.2;
		expect(player.tick(0)).toBe(0.2);
		expect(player.playing).toBe(false);
	});
});
