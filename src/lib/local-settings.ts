// 本機設定（小設定）：跟著這台裝置存，不進流程檔。存在哪看 #lib/host.js（網頁版是瀏覽器的 localStorage）。
// 私密視窗、封鎖網站資料時 localStorage 可能讀寫失敗，那就用預設值、不存。

import { host } from '#lib/host.js';

const LATENCY_KEY = 'cheer-editor:latencyMs';

/** 延遲校正最多調幾毫秒（前後都是）。 */
export const MAX_LATENCY_MS = 1000;

/** 延遲校正（毫秒），預設 0；存的值超出 ±1000 也當 0。 */
export function loadLatencyMs(): number {
	try {
		const ms = Number(host().settings.get(LATENCY_KEY) ?? 0);
		return Math.abs(ms) <= MAX_LATENCY_MS ? ms : 0;
	} catch {
		return 0;
	}
}

export function saveLatencyMs(ms: number): void {
	try {
		host().settings.set(LATENCY_KEY, String(ms));
	} catch {
		// 存不了就只在這次用
	}
}

const RETURN_ON_STOP_KEY = 'cheer-editor:returnOnStop';

/** 停下來回到起播點，預設開著。 */
export function loadReturnOnStop(): boolean {
	try {
		return host().settings.get(RETURN_ON_STOP_KEY) !== '0';
	} catch {
		return true;
	}
}

export function saveReturnOnStop(on: boolean): void {
	try {
		host().settings.set(RETURN_ON_STOP_KEY, on ? '1' : '0');
	} catch {
		// 存不了就只在這次用
	}
}

const LEGEND_KEY = 'cheer-editor:legendOpen';

/** 場地左下的圖例開著嗎；沒按過「圖例」是 fallback（觸控又矮的螢幕收著，其他開著，N58）。 */
export function loadLegendOpen(fallback = true): boolean {
	try {
		const v = host().settings.get(LEGEND_KEY);
		return v === null ? fallback : v !== '0';
	} catch {
		return fallback;
	}
}

/** 按過「圖例」就記下開或關（預設看螢幕，所以開著也要記）。 */
export function saveLegendOpen(open: boolean): void {
	try {
		host().settings.set(LEGEND_KEY, open ? '1' : '0');
	} catch {
		// 存不了就只在這次用
	}
}

const LAST_FLOW_KEY = 'cheer-editor:lastFlow';

/** 上次那支（#378）：App 打開時回哪支本機流程（它的草稿 id）；沒記（上次停在首頁）是 ''。網頁版不記。 */
export function loadLastFlow(): string {
	try {
		return host().settings.get(LAST_FLOW_KEY) ?? '';
	} catch {
		return '';
	}
}

/** 存 ''（停在首頁）就刪掉。 */
export function saveLastFlow(draftId: string): void {
	try {
		if (draftId) host().settings.set(LAST_FLOW_KEY, draftId);
		else host().settings.remove(LAST_FLOW_KEY);
	} catch {
		// 存不了就下次停在首頁
	}
}

const TAB_FLOW_KEY = 'cheer-editor:tabFlow';

/**
 * 這個分頁正在編的本機流程（草稿 id，U55）：重新整理後首頁最上面寫「剛剛在編」。沒在編（在首頁、雲端流程）是 ''。
 * 存在 sessionStorage：每個分頁各記各的，別的分頁不會跟著寫；讀不到、寫不進去（私密視窗、Node）就當沒有。
 */
export function loadTabFlow(): string {
	try {
		return sessionStorage.getItem(TAB_FLOW_KEY) ?? '';
	} catch {
		return '';
	}
}

/** 存 ''（在首頁）就刪掉。 */
export function saveTabFlow(draftId: string): void {
	try {
		if (draftId) sessionStorage.setItem(TAB_FLOW_KEY, draftId);
		else sessionStorage.removeItem(TAB_FLOW_KEY);
	} catch {
		// 存不了就不寫剛剛在編
	}
}

const NEW_FLOW_FORM_KEY = 'cheer-editor:newFlowForm';

/** 首頁新建表單打到一半的樣子（U64）。 */
export interface NewFlowFormState {
	name: string;
	choice: number | 'custom';
	customStrips: number | null;
	customLayout: 'vertical' | 'horizontal';
}

/**
 * 換語言會整頁重新載入（ADR 0017）：離開這頁前記下新建表單打到一半的樣子（sessionStorage，只有這個分頁），
 * 重新載入後 takeNewFlowForm 接回去。寫不進去就算了（跟以前一樣清空）。
 */
export function keepNewFlowForm(form: NewFlowFormState): void {
	try {
		sessionStorage.setItem(NEW_FLOW_FORM_KEY, JSON.stringify(form));
	} catch {
		// 存不了就清空
	}
}

/** 接回記下的新建表單，只接一次（讀了就刪）；沒有、讀不到、壞掉是 null。 */
export function takeNewFlowForm(): NewFlowFormState | null {
	try {
		const raw = sessionStorage.getItem(NEW_FLOW_FORM_KEY);
		sessionStorage.removeItem(NEW_FLOW_FORM_KEY);
		const v = raw ? JSON.parse(raw) : null;
		const ok =
			v &&
			typeof v.name === 'string' &&
			(typeof v.choice === 'number' || v.choice === 'custom') &&
			(typeof v.customStrips === 'number' || v.customStrips === null) &&
			(v.customLayout === 'vertical' || v.customLayout === 'horizontal');
		return ok ? v : null;
	} catch {
		return null;
	}
}

const SAVE_TO_KEY = 'cheer-editor:saveTo:';

/** App 裡一支本機流程（草稿 id）存檔存到哪（殼給的書籤，#385）：跟草稿一起記，App 關掉再開也蓋回同一個檔。沒記是 null。 */
export function loadSaveTarget(draftId: string): string | null {
	try {
		return host().settings.get(SAVE_TO_KEY + draftId);
	} catch {
		return null;
	}
}

/** 記下存到哪；null 是不記了（草稿丟了、草稿 id 換了）。 */
export function saveSaveTarget(draftId: string, target: string | null): void {
	try {
		if (target) host().settings.set(SAVE_TO_KEY + draftId, target);
		else host().settings.remove(SAVE_TO_KEY + draftId);
	} catch {
		// 存不了就下次再問存到哪
	}
}

/** 拖分界改的大小：時間軸的高度（px）、右邊欄的寬度（視窗寬的比例）。存在 `cheer-editor:<名字>`。 */
export type LayoutSize = 'timelineHeightPx' | 'inspectorWidthRatio';

/** 拖分界改的大小；null = 預設（沒拖過，或雙擊回去了）。 */
export function loadLayoutPx(name: LayoutSize): number | null {
	try {
		const px = Number(host().settings.get(`cheer-editor:${name}`));
		return Number.isFinite(px) && px > 0 ? px : null;
	} catch {
		return null;
	}
}

export function saveLayoutPx(name: LayoutSize, px: number | null): void {
	try {
		if (px === null) host().settings.remove(`cheer-editor:${name}`);
		else host().settings.set(`cheer-editor:${name}`, String(px));
	} catch {
		// 存不了就只在這次用
	}
}

/**
 * 照流程名字分開記的設定（流程檔裡沒有固定的 id；教練傳新版、名字一樣就還在），不進流程檔。存在 `cheer-editor:<kind>:<流程名字>`。
 * me：手機檢視模式的「我」（隊員 id）。print：八拍表「印誰」上次選的（隊員 id、'role:top' 之類的全局角色）。
 * 沒選（全隊）是 ''。
 */
export type FlowSetting = 'me' | 'print';

export function loadFlowSetting(kind: FlowSetting, flowName: string): string {
	try {
		return host().settings.get(`cheer-editor:${kind}:${flowName}`) ?? '';
	} catch {
		return '';
	}
}

/** 存 ''（沒選）就刪掉那一筆。 */
export function saveFlowSetting(kind: FlowSetting, flowName: string, value: string): void {
	try {
		if (value) host().settings.set(`cheer-editor:${kind}:${flowName}`, value);
		else host().settings.remove(`cheer-editor:${kind}:${flowName}`);
	} catch {
		// 存不了就只在這次用
	}
}
