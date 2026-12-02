// 時間規則警告：只提醒，不擋。數字和開關存在每支流程裡。

import type { Flow } from './flow';
import { blocked, definedFields, ok, type CommandResult } from './result';
import { clockText, EPS, segmentSpans } from './time';
import type { Why } from './why';

export interface TimeRules {
	on: boolean;
	minChantSec: number;
	maxMusicSec: number;
	maxTotalSec: number;
}

export const DEFAULT_TIME_RULES: TimeRules = {
	on: true,
	minChantSec: 30,
	maxMusicSec: 120,
	maxTotalSec: 180
};

/** 「整支流程最多」的上限（秒）：比賽規定的整支流程是 2:30 到 3 分鐘，10 分鐘一定是打錯（U133）。 */
export const MAX_TOTAL_SEC = 600;

/** 時間規則的數字不合時說的話。 */
export const TIME_RULE_PROBLEMS = {
	positive: { code: 'time_rules_positive' },
	chant: { code: 'time_rules_chant' },
	music: { code: 'time_rules_music' },
	totalMax: { code: 'time_rules_total_max', max: MAX_TOTAL_SEC }
} satisfies Record<string, Why>;

/**
 * 流程設定：改規則警告的開關和三個數字。秒數要大於 0；整支最多不能超過 MAX_TOTAL_SEC；口號段最少要比整支最多少；音樂段最多不能超過整支最多。
 * 只檢查這次改到的數字：舊檔存著 0 或互相矛盾的值照留，改開關、改不相干的那一格不會被它擋。
 */
export function updateTimeRules(flow: Flow, changes: Partial<TimeRules>): CommandResult {
	const patch = definedFields(changes);
	const timeRules = { ...flow.timeRules, ...patch };
	const { minChantSec, maxMusicSec, maxTotalSec } = timeRules;
	const changed = (...keys: (keyof TimeRules)[]) => keys.some((k) => k in patch);
	const seconds = (['minChantSec', 'maxMusicSec', 'maxTotalSec'] as const).filter((k) => changed(k));
	if (!seconds.every((k) => Number.isFinite(timeRules[k]) && timeRules[k] > 0)) return blocked(TIME_RULE_PROBLEMS.positive);
	if (changed('maxTotalSec') && maxTotalSec > MAX_TOTAL_SEC) return blocked(TIME_RULE_PROBLEMS.totalMax);
	if (changed('minChantSec', 'maxTotalSec') && minChantSec >= maxTotalSec - EPS) {
		return blocked(TIME_RULE_PROBLEMS.chant);
	}
	if (changed('maxMusicSec', 'maxTotalSec') && maxMusicSec > maxTotalSec + EPS) {
		return blocked(TIME_RULE_PROBLEMS.music);
	}
	return ok({ ...flow, timeRules });
}

/** 一條規則警告：小標題、內容（畫面照語言寫）、是哪一個數字的規則（點警告時帶到那一格）。 */
export interface TimeRuleWarning {
	title: Why;
	text: Why;
	rule: 'minChantSec' | 'maxMusicSec' | 'maxTotalSec';
}

/** 左邊欄的規則警告，一條一個；關掉時、還沒有任何段時是空的。還沒有口號段時寫法中性（不說「少於」）。 */
export function timeRuleWarnings(flow: Flow): TimeRuleWarning[] {
	const rules = flow.timeRules;
	if (!rules.on || flow.segments.length === 0) return [];
	let chant = 0;
	let music = 0;
	for (const span of segmentSpans(flow)) {
		if (span.segment.kind === 'music') music += span.durationSec;
		else chant += span.durationSec;
	}
	const total = chant + music;
	const warnings: TimeRuleWarning[] = [];
	if (!flow.segments.some((s) => s.kind === 'chant')) {
		warnings.push({
			title: { code: 'time_rules_no_chant' },
			text: { code: 'time_rules_no_chant_text', min: clockText(rules.minChantSec) },
			rule: 'minChantSec'
		});
	} else if (chant < rules.minChantSec - EPS) {
		warnings.push({
			title: { code: 'time_rules_chant_short' },
			text: { code: 'time_rules_chant_short_text', total: clockText(chant), min: clockText(rules.minChantSec) },
			rule: 'minChantSec'
		});
	}
	if (music > rules.maxMusicSec + EPS) {
		warnings.push({
			title: { code: 'time_rules_music_long' },
			text: { code: 'time_rules_music_long_text', total: clockText(music), max: clockText(rules.maxMusicSec), over: overText(music, rules.maxMusicSec) },
			rule: 'maxMusicSec'
		});
	}
	if (total > rules.maxTotalSec + EPS) {
		warnings.push({
			title: { code: 'time_rules_total_long' },
			text: { code: 'time_rules_total_long_text', total: clockText(total), max: clockText(rules.maxTotalSec), over: overText(total, rules.maxTotalSec) },
			rule: 'maxTotalSec'
		});
	}
	return warnings;
}

/** 超過上限多少（U69）：照寫出來的兩個數（取到 0.1 秒）相減，教練自己算會對得起來。 */
function overText(sec: number, max: number): string {
	return clockText((Math.round(sec * 10) - Math.round(max * 10)) / 10);
}
