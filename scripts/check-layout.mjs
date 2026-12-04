// 真瀏覽器版面檢查：npm run check:layout
// 只放 jsdom 量不到的東西（點擊命中、溢出、捲動、媒體查詢、列印樣式），其他的放整頁測試或流程核心的測試（ADR 0002）。
// 跟重拍使用說明截圖（scripts/guide-screenshots.mjs）一樣：自己開 vite dev 和 headless Chrome，用 CDP 操作。
// 全部通過時 0 結束；有一條失敗就印出檢查名稱和量到的值，1 結束。
// Chrome 不在 macOS 預設位置時，用 CHROME=/path/to/chrome 指定。
// 只跑幾條：LAYOUT_ONLY='T19|前後八拍'（名稱裡有其中一段的才跑；|隔開）。
// vite 和 Chrome 的埠每次自己找空的，好幾個一起跑也不會撞；要固定的話用 LAYOUT_PORT=（vite）、LAYOUT_CDP=（Chrome）。
//
// 怎麼加一條新檢查：
//   在最下面「檢查」那一段加
//     await check('名稱：預期什麼', async () => {
//       // 做某件事：setViewport、openSample、click、wheel，或 js(`...`) 在頁面裡跑
//       // 量一個東西：用 js(`return ...`) 拿回真的版面數字（getBoundingClientRect、elementFromPoint…）
//       return { ok: 有沒有過, value: 量到的值 };   // value 失敗時會印出來，寫得讓人看得懂
//     });
//   先在修之前跑一次，確定它會失敗，再去修。
//   「某個狀態文字出現時，某幾顆按鈕不能動」（還沒存、斷線橫條、錯誤列、提示）用 staysPut(targets, show, shown)，
//   說明在它上面，例子在最下面「#417」那一段。
//   英文畫面（字比較長）：包在 inEnglish(async () => { ... }) 裡，例子在「#434」那一段。
//
// 共用規則：整個腳本跑完，中間頁面只要丟過例外（沒接住的錯誤、沒處理的 rejection）或印過 console 警告就算失敗，
// 印出例外和是哪一條檢查時發生的（單元測試抓不到的那一類，例：拆元件途中失去焦點改到狀態）。
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/** 跟作業系統要一個現在沒人用的埠（好幾個 agent 同時跑也不會撞到別人的 vite 或 Chrome）。 */
function freePort() {
	return new Promise((r) => { const s = createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
}
const PORT = Number(process.env.LAYOUT_PORT ?? (await freePort()));
const CDP = Number(process.env.LAYOUT_CDP ?? (await freePort()));
const SAMPLE = resolve('docs/samples/sample-flow.zip');
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const tmp = mkdtempSync(join(tmpdir(), 'check-layout-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn('node_modules/.bin/vite', ['dev', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'] });
// vite 一開始就停掉（埠被佔、設定壞掉）時馬上說為什麼，不要傻等到「等太久」。
// 要等 vite 自己印出 Local: 網址才算開好：埠被別人佔著時，別人也會回 200，光看網頁打不打得開會騙人。
let viteErr = '';
let viteReady = false;
let started = false;
server.stdout.on('data', (d) => { if (String(d).replace(/\x1b\[[0-9;]*m/g, '').includes(`127.0.0.1:${PORT}/`)) viteReady = true; });
server.stderr.on('data', (d) => { viteErr += d; });
server.on('exit', (code) => { if (!started) { console.error(`vite 沒開起來（結束碼 ${code}）：\n${viteErr}`); stop(1); } });
const chrome = spawn(CHROME, [
	'--headless=new', `--remote-debugging-port=${CDP}`, '--hide-scrollbars', '--mute-audio',
	`--user-data-dir=${join(tmp, 'profile')}`, 'about:blank'
]);
const stop = (code) => { chrome.kill(); server.kill(); process.exit(code); };
process.on('uncaughtException', (e) => { console.error(e); stop(1); });
process.on('unhandledRejection', (e) => { console.error(e); stop(1); });

async function waitFor(fn, tries = 150) {
	for (let i = 0; i < tries; i++) {
		try { const v = await fn(); if (v) return v; } catch {}
		await sleep(200);
	}
	throw new Error('等太久');
}
// 第一次開 vite 要先整理套件，很多東西同時在跑時會慢，所以這裡等久一點（最多 3 分鐘）
await waitFor(() => viteReady, 900);
await waitFor(async () => (await fetch(`http://127.0.0.1:${PORT}/`, { signal: AbortSignal.timeout(2000) })).ok, 900);
started = true;
const targets = await waitFor(async () => {
	const t = await (await fetch(`http://127.0.0.1:${CDP}/json`, { signal: AbortSignal.timeout(2000) })).json();
	return t.some((x) => x.type === 'page') && t;
}, 900);

// ---------- CDP ----------
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (e) => {
	const m = JSON.parse(e.data);
	if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
	// 上一條檢查留下未存的修改：換頁時的「離開網站？」直接按離開，不然頁面卡住
	if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true });
	// 假裝登入了（vite dev 沒有伺服器）：攔下 /api/…，回 fakeApi 給的
	if (m.method === 'Fetch.requestPaused') {
		const path = new URL(m.params.request.url).pathname;
		const body = fakeApi?.[path];
		if (body === undefined) send('Fetch.continueRequest', { requestId: m.params.requestId });
		else send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 200,
			responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify(body)).toString('base64') });
	}
	if (m.method === 'Runtime.exceptionThrown') {
		const d = m.params.exceptionDetails;
		pageErrors.push({ check: current, error: (d.exception?.description ?? d.text).split('\n').slice(0, 4).join('\n') });
	}
	// console 警告也算（例：Svelte 開發版的 binding_property_non_reactive、derived_inert）
	if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'warning') {
		const text = m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').replaceAll('%c', '');
		pageWarnings.push({ check: current, error: text.split('\n').slice(0, 4).join('\n') });
	}
});
/** 攔下的 API（路徑 → 回的 JSON）；null 是不攔。 */
let fakeApi = null;
/** 頁面丟過的例外，和那時在跑哪一條檢查。 */
const pageErrors = [];
/** 頁面印過的 console 警告，和那時在跑哪一條檢查。 */
const pageWarnings = [];
let current = '（還沒開始檢查）';
const send = (method, params = {}) =>
	new Promise((r, j) => {
		const i = ++id;
		pending.set(i, (m) => (m.error ? j(new Error(`${method}: ${m.error.message}`)) : r(m.result)));
		ws.send(JSON.stringify({ id: i, method, params }));
	});
const js = async (expr) => {
	const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
	if (r.exceptionDetails) throw new Error(`${expr.slice(0, 80)} → ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
	return r.result.value;
};
const mouse = (type, x, y, buttons = 1) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 });
/** 真的滑鼠點一下（會被蓋在上面的東西擋住，跟人點一樣）。 */
const click = async (x, y) => { await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y, 0); await sleep(200); };
/** 真的滾輪（overflow: hidden 的東西滾不動，跟人滾一樣）。 */
const wheel = async (x, y, deltaY) => { await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY }); await sleep(200); };
const setViewport = async (width, height) => {
	await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
	await sleep(400);
};

/** 開首頁，用「開啟流程檔」打開 docs/samples/sample-flow.zip，等編輯畫面出來。 */
async function openSample() {
	await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
	await waitFor(() => js(`return !!window.__svelte && !!document.querySelector('.home-open input[type=file]')`));
	await sleep(300);
	await waitFor(async () => {
		// 先清空：頁面還沒接好事件時放的檔沒人收，同一個檔再放一次不會再觸發 change（機器忙時會一直「等太久」）
		const input = await send('Runtime.evaluate', { expression: `(() => { const i = document.querySelector('.home-open input[type=file]'); if (i) i.value = ''; return i; })()` });
		if (input.result.objectId) await send('DOM.setFileInputFiles', { files: [SAMPLE], objectId: input.result.objectId });
		await sleep(500);
		// 上一條檢查留下沒存的草稿：開同一個檔會先問「救回修改／用檔案」，按用檔案
		await js(`[...document.querySelectorAll('button')].find((b) => /^(用檔案|Use file)/.test(b.textContent.trim()))?.click()`);
		await sleep(300);
		return js(`return !!document.querySelector('.rail, .phone-view')`);
	});
	await sleep(300);
}

/**
 * 開首頁，打開一份有可以記成功率的動作的流程（範例流程沒有）：
 * 在頁面裡用測試共用的 libSample()（src/lib/test-flows.ts）做好、寫成流程檔，從「開啟流程檔」放進去。
 * more 是在頁面裡改 flow 的程式（可以用 core 裡的函式），例如加拍點。
 */
async function openPracticeFlow(more = '') {
	await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
	await waitFor(() => js(`return !!window.__svelte && !!document.querySelector('.home-open input[type=file]')`));
	await sleep(300);
	await js(`const { libSample } = await import('/src/lib/test-flows.ts');
		const core = await import('/src/lib/core/index.ts');
		const { writeFlowFile } = core;
		let flow = libSample();
		${more}
		const input = document.querySelector('.home-open input[type=file]');
		const dt = new DataTransfer();
		dt.items.add(new File([writeFlowFile(flow, {})], '練習用.zip', { type: 'application/zip' }));
		input.files = dt.files;
		input.dispatchEvent(new Event('change', { bubbles: true }));`);
	// 上一條檢查在這支記了沒存（草稿）：開同一個檔會先問「救回修改／用檔案」，按用檔案（跟 openSample 一樣）
	await waitFor(async () => {
		await js(`[...document.querySelectorAll('button')].find((b) => /^(用檔案|Use file)/.test(b.textContent.trim()))?.click()`);
		return js(`return !!document.querySelector('.rail, .phone-view')`);
	});
	await sleep(300);
}

/**
 * 開首頁，打開一份 40 人的流程：音樂 1（4 個八拍），x1 全隊跳躍（環節「整個」整個動作，可以記全上），
 * 上面一個很長的步驟拍點（量八拍表印出來有沒有被截斷）。
 * more 是在頁面裡改 flow 的程式（c 是 core、of 拿出成功的流程），例如加站位。
 */
async function openBigFlow(more = '') {
	await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
	await waitFor(() => js(`return !!window.__svelte && !!document.querySelector('.home-open input[type=file]')`));
	await sleep(300);
	await js(`const c = await import('/src/lib/core/index.ts');
		const of = (r) => { if (r.kind !== 'ok') throw new Error(JSON.stringify(r)); return r.flow; };
		let flow = of(c.createFlow({ name: '40 人', field: { strips: 9, layout: 'vertical' } }));
		flow = of(c.addMembers(flow, Array.from({ length: 40 }, (_, i) => ({ name: '隊員' + (i + 1), gender: 'F', globalRole: 'base' }))));
		flow = of(c.addSegment(flow, 'music'));
		flow = of(c.updateSegment(flow, 's1', { eights: 4, lastBeats: 8 }));
		flow = of(c.addAction(flow, { segmentId: 's1', category: 'jump', name: '跳', start: 0, length: 16, note: '',
			members: flow.members.map((m) => ({ memberId: m.id, role: null })) }));
		flow = of(c.addPhase(flow, 'x1', { kind: 'jump', name: '整個跳', beats: { at: 0, len: 16 } }));
		flow = of(c.placeCue(flow, 'x1', { kind: 'step', at: 0, len: 2, word: '左腳往前踩一步然後手臂拉到高V再往下收回胸前' }));
		${more}
		const input = document.querySelector('.home-open input[type=file]');
		const dt = new DataTransfer();
		dt.items.add(new File([c.writeFlowFile(flow, {})], '40人.zip', { type: 'application/zip' }));
		input.files = dt.files;
		input.dispatchEvent(new Event('change', { bubbles: true }));`);
	await waitFor(() => js(`return !!document.querySelector('.topbar')`));
	await sleep(300);
}

/**
 * 英文畫面（#434）：這台瀏覽器存的語言改成 en，fn 裡開的頁面都是英文；跑完（失敗也是）改回中文。
 * 語言存在 localStorage（ADR 0017），換了要重新開頁才算，所以 fn 自己 openSample 之類的。
 */
async function inEnglish(fn) {
	const setLocale = async (locale) => {
		if (!(await js(`return location.origin`)).startsWith('http')) {
			await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
			await waitFor(() => js(`return document.readyState !== 'loading'`));
		}
		await js(`localStorage.setItem('PARAGLIDE_LOCALE', '${locale}')`);
	};
	// 換好了才算：重新開首頁，<html lang> 是 en（上一頁還在走的時候寫的可能被蓋掉，再寫一次）
	await waitFor(async () => {
		await setLocale('en');
		await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
		await sleep(300);
		return js(`return document.readyState !== 'loading' && document.documentElement.lang === 'en'`);
	}, 30);
	try {
		return await fn();
	} finally {
		// fn 裡用了觸控、中途失敗（等太久）時也關掉，不帶到後面的檢查
		await clearTouch();
		await setLocale('zh-TW');
		await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
	}
}

/** 頁面裡元素的中心和外框。 */
const rectOf = (selector) =>
	js(`const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
		return { x: r.left + r.width / 2, y: r.top + r.height / 2, top: r.top, bottom: r.bottom, left: r.left, right: r.right };`);

/**
 * 版面不跳（#417）：讓一個狀態文字出現（「還沒存」、斷線橫條、錯誤列、黃色提示…），量它前後幾顆按鈕（或場地、清單）的位置，都一樣才算過。
 *   targets：{ 名字: selector }，不該動的東西（querySelector 找第一個；出現前、後各找一次，元素換掉了也照位置比）
 *   show：讓狀態文字出現的 async 函式（tap、click、打字、斷線…）
 *   shown：狀態文字真的出現了的判斷式（js 字串，放進 js(`return !!(...)`)）。沒出現就算失敗，免得什麼都沒做也過
 * 比的是畫面上的外框（getBoundingClientRect 的 left、top、寬、高；場地這種會被擠小的也量得到），差超過 0.5 px 算動了。
 * 回 { ok, value }，可以直接當 check 的回傳；value 寫每個 left,top,寬,高 前 → 後。
 * 例：return staysPut({ 中段的勾: '.card .phase:nth-child(2) .mark.ok' }, () => tap(x, y), `document.querySelector('.card .unsaved')`);
 */
async function staysPut(targets, show, shown) {
	const spots = () => js(`const out = {};
		for (const [name, sel] of Object.entries(${JSON.stringify(targets)})) {
			const r = document.querySelector(sel)?.getBoundingClientRect();
			out[name] = r ? [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 10) / 10) : null;
		}
		return out;`);
	// 還沒做就已經出現了：前後一樣也不算過（量的不是「出現」那一下）
	if (await js(`return !!(${shown})`)) return { ok: false, value: '狀態文字在做之前就已經出現了' };
	const before = await spots();
	await show();
	await sleep(200);
	const appeared = await js(`return !!(${shown})`);
	const after = await spots();
	const moved = {};
	for (const name of Object.keys(targets)) {
		const [a, b] = [before[name], after[name]];
		moved[name] = `${a ?? '找不到'} → ${b ?? '找不到'}`;
		if (!a || !b || a.some((v, i) => Math.abs(v - b[i]) > 0.5)) moved[name] += '（動了）';
	}
	const ok = appeared && Object.values(moved).every((v) => !v.endsWith('（動了）'));
	return { ok, value: { 狀態文字出現了: appeared, ...moved } };
}

const failed = [];
async function check(name, fn) {
	if (process.env.LAYOUT_ONLY && !process.env.LAYOUT_ONLY.split('|').some((k) => name.includes(k))) return;
	current = name;
	let res;
	try { res = await fn(); } catch (e) { res = { ok: false, value: String(e.message ?? e) }; }
	console.log(`${res.ok ? '通過' : '失敗'}  ${name}`);
	if (!res.ok) {
		console.log(`      量到：${typeof res.value === 'string' ? res.value : JSON.stringify(res.value)}`);
		failed.push(name);
	}
	current = `（「${name}」之後、下一條檢查之前）`;
}

// ---------- 檢查 ----------
await send('Page.enable');
await send('DOM.enable');
await send('Runtime.enable');
await setViewport(1440, 1000);
await openSample();

/** 真的按一個鍵（送到有焦點的地方，跟人按一樣）：Enter、Escape、Tab、End、Home。 */
async function press(key) {
	const code = { Enter: 13, Escape: 27, Tab: 9, End: 35, Home: 36 }[key];
	for (const type of ['keyDown', 'keyUp'])
		await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code, text: type === 'keyDown' && key === 'Enter' ? '\r' : undefined });
	await sleep(300);
}

const zoomText = () => js(`return document.querySelector('.rail .zoom').textContent.trim()`);
/** 按鈕中心點最上面的東西是不是按鈕自己；是的話用真的滑鼠點它。 */
async function hitAndClick(selector) {
	const p = await rectOf(selector);
	const hit = await js(`const el = document.elementFromPoint(${p.x}, ${p.y});
		const b = document.querySelector(${JSON.stringify(selector)});
		return { self: !!el && b.contains(el), top: el ? el.outerHTML.slice(0, 80) : null };`);
	if (hit.self) await click(p.x, p.y);
	return hit;
}

/** 上方列「選單」小窗裡寫著 text 的那一項（放在 js 裡用；打開選單後才有）。 */
const menuItem = (text) => `[...document.querySelectorAll('.menu-pop button, .menu-pop a')].find((b) => b.textContent.trim() === '${text}')`;
/** 打開上方列的「選單」，點裡面的那一項（開啟流程檔、新建、輸出影片、流程設定）。 */
async function fromMenu(text) {
	await js(`document.querySelector('.topbar .menu').click()`);
	await waitFor(() => js(`return !!document.querySelector('.menu-pop')`));
	await js(`${menuItem(text)}.click()`);
}

await check('場地的放大、縮小、整個場地按鈕點得到，點了倍率會變', async () => {
	const seen = {};
	const before = await zoomText();
	seen.放大 = { ...(await hitAndClick('.rail button[aria-label="放大"]')), 倍率: `${before} → ${await zoomText()}` };
	const mid = await zoomText();
	seen.整個場地 = { ...(await hitAndClick('.rail .tools button:not([aria-label])')), 倍率: `${mid} → ${await zoomText()}` };
	const after = await zoomText();
	seen.縮小 = { ...(await hitAndClick('.rail button[aria-label="縮小"]')) };
	await hitAndClick('.rail button[aria-label="放大"]');
	await hitAndClick('.rail button[aria-label="放大"]');
	const two = await zoomText();
	await hitAndClick('.rail button[aria-label="縮小"]');
	seen.縮小.倍率 = `${two} → ${await zoomText()}`;
	const ok =
		seen.放大.self && seen.整個場地.self && seen.縮小.self &&
		before === '×1.0' && mid !== before && after === '×1.0' && (await zoomText()) !== two;
	return { ok, value: seen };
});

await check('影子圓點不擋滑鼠', async () => {
	// 點第 2 張站位的小圖，播放頭停在站位 2，場上畫出站位 1 的影子
	await js(`[...document.querySelectorAll('.row.film .pick')][1].click()`);
	await sleep(300);
	const pe = await js(`const g = document.querySelector('[data-ghost]');
		return g ? getComputedStyle(g).pointerEvents : '場上沒有影子圓點';`);
	return { ok: pe === 'none', value: `pointer-events: ${pe}` };
});

/**
 * 用滾輪把場地左欄滾到底，量最下面的東西（圖例）有沒有整個在左欄和畫面裡，
 * 最下面那個點得到的工具（「圖例」鈕）中心點是不是它自己。圖例本身不吃滑鼠，所以只量位置。
 */
async function railBottomVisible() {
	const rail = await rectOf('.rail');
	await wheel(rail.x, rail.y, 2000);
	return js(`
		const rail = document.querySelector('.rail').getBoundingClientRect();
		const r = document.querySelector('.rail > :last-child').getBoundingClientRect();
		const tool = document.querySelector('.rail .legend-toggle');
		const p = tool.getBoundingClientRect();
		const top = document.elementFromPoint(p.left + p.width / 2, p.top + p.height / 2);
		const ok = r.bottom <= Math.min(rail.bottom, innerHeight) + 1 && r.top >= rail.top - 1 && !!top && tool.contains(top);
		return { ok, value: { 圖例: [Math.round(r.top), Math.round(r.bottom)], 左欄: [Math.round(rail.top), Math.round(rail.bottom)], 畫面高: innerHeight, 圖例鈕中心點上面是: top ? top.outerHTML.slice(0, 80) : null } };`);
}

for (const [w, h] of [[1024, 768], [1280, 720]]) {
	await check(`${w}×${h} 開範例流程，場地左欄最下面的工具捲得到、看得到`, async () => {
		await setViewport(w, h);
		await openSample();
		return railBottomVisible();
	});
}

await check('時間軸拖到最大時，場地左欄最下面的工具捲得到、看得到', async () => {
	await setViewport(1440, 1000);
	await openSample();
	await js(`const s = document.querySelector('[aria-label="場地和時間軸的分界"]');
		for (let i = 0; i < 40; i++) s.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));`);
	await sleep(300);
	const res = await railBottomVisible();
	// 拖過的高度存在這台電腦，下一條檢查不要受影響
	await js(`document.querySelector('[aria-label="場地和時間軸的分界"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
	return res;
});

/**
 * 上方列：多高、播放鍵和存檔在不在同一行，每個按得到的東西（按鈕、勾選、選單、連結）整個在畫面裡、中心點到的是它自己、
 * 彼此不疊；流程名字至少露出幾個字寬。
 */
const topbarLayout = () =>
	js(`const bar = document.querySelector('.topbar');
		const b = bar.getBoundingClientRect();
		// 書籤那排左右滑：滑到外面的書籤不算（滑過去就點得到），露出來的照樣要點得到。存、管理不在滑的那排裡，一定要點得到
		const scrolledAway = (el) => { const s = el.closest('.bookmarks .list'); if (!s) return false; const o = s.getBoundingClientRect(), r = el.getBoundingClientRect(); return r.left < o.left - 1 || r.right > o.right + 1; };
		const els = [...bar.querySelectorAll('button, label, select, a')].filter((el) => el.checkVisibility() && el.getBoundingClientRect().width > 2 && !scrolledAway(el));
		const rects = els.map((el) => [el, el.getBoundingClientRect()]);
		const name = (el) => (el.getAttribute('aria-label') || el.title || el.textContent).trim().slice(0, 12);
		const bad = rects.filter(([el, r]) => {
			const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			// 跟上方列的右邊比：手指的畫面（mobile）東西擠出去時 innerWidth 會跟著變寬，跟 innerWidth 比看不出來
			return r.left < -1 || r.right > Math.min(innerWidth, b.right) + 1 || !t || !el.contains(t);
		}).map(([el]) => name(el));
		const overlap = [];
		for (const [a, ra] of rects) for (const [c, rc] of rects)
			if (a !== c && !a.contains(c) && !c.contains(a) && ra.left < rc.right - 1 && rc.left < ra.right - 1 && ra.top < rc.bottom - 1 && rc.top < ra.bottom - 1 && name(a) < name(c))
				overlap.push(name(a) + '｜' + name(c));
		const play = document.querySelector('.topbar .play').getBoundingClientRect();
		const save = document.querySelector('.topbar .save').getBoundingClientRect();
		const title = document.querySelector('.topbar .title b').getBoundingClientRect();
		return { 上方列高: Math.round(b.height), 播放鈕和存檔同一行: Math.abs((play.top + play.bottom) / 2 - (save.top + save.bottom) / 2) < 8,
			名字寬: Math.round(title.width), 點不到或出畫面: bad, 疊在一起: overlap };`);

// 上方列永遠一行（#280）：不管寬高，播放區和存檔在同一行，高 64px 以下，省下來的高度給場地（N55）。
for (const [w, h, touch] of [[1024, 768], [1280, 720], [1366, 768], [1440, 900], [1728, 1000], [1920, 1080], [1180, 820, true], [1024, 768, true]]) {
	await check(`${w}×${h}${touch ? '（觸控）' : ''}：上方列只有一行（64px 以下），播放鍵和存檔同一行；每個按鈕點得到、不疊、不出畫面，流程名字至少露出 3 個字（#280）`, async () => {
		if (touch) await setTouchViewport(w, h); else await setViewport(w, h);
		await openSample();
		const r = await topbarLayout();
		if (touch) await clearTouch();
		const ok = r.上方列高 <= 64 && r.播放鈕和存檔同一行 && r.名字寬 >= 45 && r.點不到或出畫面.length === 0 && r.疊在一起.length === 0;
		return { ok, value: r };
	});
}

await check('重複次數和 B 後停：播放列放得下就在 A、B 旁，擠不下時從「⋯」點得到', async () => {
	await setViewport(1920, 1080);
	await openSample();
	const controls = '.repeat-count input, .repeat-infinite, .repeat-pause input';
	const inline = () => js(`return [...document.querySelector('.topbar').querySelectorAll('${controls}')].filter(el => el.checkVisibility()).length`);
	const roomy = await inline();
	await renameFlowTo('二〇二七全國賽決賽版本第三版');
	await setViewport(1024, 768);
	const crowded = await inline();
	const more = await rectOf('.topbar .more');
	await click(more.x, more.y);
	const inMore = await js(`return [...document.querySelector('.more-pop').querySelectorAll('${controls}')].filter(el => {
		const r = el.getBoundingClientRect();
		return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
	}).length`);
	await click(more.x, more.y);
	return { ok: roomy === 3 && crowded === 0 && inMore === 3, value: { 有空間時在播放列: roomy, 擁擠時在播放列: crowded, 選單裡點得到: inMore } };
});

// 收字的寬度剛好還沒到的那一點最擠（字還在、間距還沒收）：長名字加「未存」、檢視模式也量（#280）
for (const [w, h, touch] of [[1101, 768], [1181, 800], [1281, 800], [1301, 800], [1601, 900], [1761, 900], [1194, 834, true], [1366, 1024, true]]) {
	await check(`${w}×${h}${touch ? '（觸控）' : ''} 長名字、有「未存」、編輯和檢視模式：上方列一行，每個按鈕點得到、不疊、不出畫面，名字至少露出 3 個字（#280）`, async () => {
		if (touch) await setTouchViewport(w, h); else await setViewport(w, h);
		await openSample();
		await renameFlowTo('二〇二七全國賽決賽版本第三版');
		const edit = await topbarLayout();
		await js(`[...document.querySelectorAll('.topbar .mode button')].find((b) => b.textContent.trim() === '檢視').click()`);
		await sleep(100);
		const view = await topbarLayout();
		await js(`[...document.querySelectorAll('.topbar .mode button')].find((b) => b.textContent.trim() === '編輯').click()`);
		const unsaved = await js(`return !!document.querySelector('.topbar .unsaved')`);
		if (touch) await clearTouch();
		const fine = (r) => r.上方列高 <= 64 && r.播放鈕和存檔同一行 && r.名字寬 >= 45 && r.點不到或出畫面.length === 0 && r.疊在一起.length === 0;
		return { ok: unsaved && fine(edit) && fine(view), value: { 有未存: unsaved, 編輯: edit, 檢視: view } };
	});
}

/**
 * 上方列的顏色：哪些按鈕是實心底（不算開關裡現在亮的那格），每個字和它後面的底色對比（底色一層一層疊上去算；按不下去的不算）。
 */
const topbarColors = () =>
	js(`const bar = document.querySelector('.topbar');
		const rgba = (c) => { const m = c.match(/[\\d.]+/g).map(Number); return [m[0], m[1], m[2], m[3] ?? 1]; };
		const over = (top, below) => [0, 1, 2].map((i) => top[i] * top[3] + below[i] * (1 - top[3])).concat(1);
		const lum = (c) => { const [r, g, b] = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
		const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
		const solid = [...bar.querySelectorAll('button, label.btn, a')].filter((el) => el.checkVisibility() && el.getAttribute('aria-pressed') !== 'true' && rgba(getComputedStyle(el).backgroundColor)[3] > 0.9)
			.map((el) => (el.getAttribute('aria-label') || el.textContent.trim() || el.title).trim().slice(0, 8));
		const low = [];
		const walker = document.createTreeWalker(bar, NodeFilter.SHOW_TEXT);
		let node;
		while ((node = walker.nextNode())) {
			const el = node.parentElement;
			if (!node.textContent.trim() || !el.checkVisibility() || el.getBoundingClientRect().width < 10 || el.closest(':disabled, :has(> input:disabled)')) continue;
			const chain = []; for (let e = el; e && e !== bar.parentElement; e = e.parentElement) chain.unshift(e);
			let bg = [255, 255, 255, 1];
			for (const e of chain) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3] > 0) bg = over(c, bg); }
			const r = ratio(rgba(getComputedStyle(el).color), bg);
			if (r < 4.5) low.push(node.textContent.trim().slice(0, 10) + '：' + r.toFixed(2));
		}
		return { 實心底: solid, 對比不夠: low };`);
for (const viewing of [false, true]) {
	await check(`1440×900 ${viewing ? '檢視' : '編輯'}模式上方列：實心底的只有播放鍵（橘）和存檔（藍）；字和底色的對比至少 4.5:1（#280）`, async () => {
		await setViewport(1440, 900);
		await openSample();
		const mode = (name) => js(`[...document.querySelectorAll('.topbar .mode button')].find((b) => b.textContent.trim() === '${name}').click()`);
		if (viewing) { await mode('檢視'); await sleep(100); }
		const r = await topbarColors();
		if (viewing) await mode('編輯');
		return { ok: r.實心底.join() === ['播放', '存檔'].join() && r.對比不夠.length === 0, value: r };
	});
}

/** 上方列這幾顆按鈕的字有沒有真的畫出來（只給報讀軟體的字包在縮成 1px 的框裡）。 */
const topbarWords = () =>
	js(`const words = ['選單', '節拍器', '重複', '編輯', '檢視', '八拍表', '存檔'];
		const out = {};
		for (const w of words) {
			const walker = document.createTreeWalker(document.querySelector('.topbar'), NodeFilter.SHOW_TEXT);
			let node; while ((node = walker.nextNode()) && node.textContent.trim() !== w);
			out[w] = !!node && node.parentElement.getBoundingClientRect().width >= 10;
		}
		return out;`);
// 字收成圖示的順序（#280）：寬的時候每個字都在；先收節拍器、重複，再收選單、編輯、檢視，最後才收八拍表；存檔一直有字。
// 觸控跟滑鼠一樣 1100 寬以下才收八拍表（橫拿的 iPad 1180 寬放得下，A、B、✕ 還是 32px 以上）。
for (const [w, h, shown, hidden, touch] of [
	[1728, 1000, ['選單', '節拍器', '重複', '編輯', '檢視', '八拍表', '存檔'], []],
	[1440, 900, ['選單', '編輯', '檢視', '八拍表', '存檔'], ['節拍器', '重複']],
	[1024, 768, ['存檔'], ['節拍器', '重複', '選單', '編輯', '檢視', '八拍表']],
	[1180, 820, ['八拍表', '存檔'], ['節拍器', '重複', '選單', '編輯', '檢視'], true]
]) {
	await check(`${w}×${h}${touch ? '（觸控）' : ''} 上方列的字：${shown.join('、')}有字${hidden.length ? `；${hidden.join('、')}只剩圖示` : ''}（#280）`, async () => {
		if (touch) await setTouchViewport(w, h); else await setViewport(w, h);
		await openSample();
		const r = await topbarWords();
		if (touch) await clearTouch();
		return { ok: shown.every((x) => r[x]) && hidden.every((x) => !r[x]), value: r };
	});
}

await check('1440×900 檢視模式：上方列整條是紫色（#280）', async () => {
	await setViewport(1440, 900);
	await openSample();
	await js(`[...document.querySelectorAll('.topbar .mode button')].find((b) => b.textContent.trim() === '檢視').click()`);
	await sleep(100);
	const bg = await js(`return getComputedStyle(document.querySelector('.topbar')).backgroundColor`);
	await js(`[...document.querySelectorAll('.topbar .mode button')].find((b) => b.textContent.trim() === '編輯').click()`);
	return { ok: bg === 'rgb(59, 42, 107)', value: bg };
});

await check('輸出影片：用 docs/samples/sample-flow.zip 做出來的檔，開頭是 ftyp，有 avc1 和 mp4a', async () => {
	await setViewport(1440, 900);
	await openSample();
	// 不真的跳存檔對話框：換成假的，把寫進去的位元組留在 window.__videoBytes；存成的檔名是教練在存檔對話框改過的
	await js(`window.__videoBytes = null;
		window.showSaveFilePicker = async () => {
			const parts = [];
			return { name: '改過的名字.mp4', createWritable: async () => ({ write: async (b) => { parts.push(new Uint8Array(b)); }, close: async () => {
				const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
				let k = 0;
				for (const p of parts) { all.set(p, k); k += p.length; }
				window.__videoBytes = all;
			} }) };
		};`);
	const button = (text) => `[...document.querySelectorAll('.video-dialog button')].find((b) => b.textContent.trim() === '${text}')`;
	await hitAndClick('.topbar .menu');
	await hitAndClick('.menu-pop button[title="輸出影片"]');
	await waitFor(() => js(`return !!${button('開始')}`));
	await js(`${button('開始')}.click()`);
	// 範例流程 12 秒、360 格，這台約 5 秒做完；機器忙時等久一點
	await waitFor(() => js(`return /做好了|沒做成/.test(document.querySelector('.video-dialog').textContent)`), 600);
	const said = await js(`return document.querySelector('.video-dialog p').textContent.trim()`);
	await js(`${button('存檔')}?.click()`);
	await waitFor(() => js(`return !!window.__videoBytes || !document.querySelector('.video-dialog')`), 50).catch(() => {});
	const r = await js(`const b = window.__videoBytes;
		if (!b) return null;
		const head = new TextDecoder('latin1').decode(b.subarray(0, 65536));
		return { 大小: b.length, 開頭: head.slice(4, 8), avc1: head.includes('avc1'), mp4a: head.includes('mp4a'), 對話框關了: !document.querySelector('.video-dialog'),
			提示: document.body.innerText.match(/影片已存成[^\\n]*/)?.[0] ?? null };`);
	if (!r) return { ok: false, value: { 對話框寫: said, 存檔: '沒拿到位元組' } };
	return { ok: r.開頭 === 'ftyp' && r.avc1 && r.mp4a && r.對話框關了 && r.提示 === '影片已存成「改過的名字.mp4」', value: { 對話框寫: said, ...r } };
});

await check('輸出影片：影片工具載不下來（擋掉 mediabunny），放行後按「再試一次」走得到「開始」（瀏覽器沒記住上次失敗）', async () => {
	await setViewport(1440, 900);
	await openSample();
	await send('Network.enable');
	await send('Network.setCacheDisabled', { cacheDisabled: true });
	await send('Network.setBlockedURLs', { urls: ['*mediabunny*'] });
	const text = () => js(`return document.querySelector('.video-dialog')?.textContent ?? ''`);
	const button = (t) => `[...document.querySelectorAll('.video-dialog button')].find((b) => b.textContent.trim() === '${t}')`;
	try {
		await hitAndClick('.topbar .menu');
		await hitAndClick('.menu-pop button[title="輸出影片"]');
		await waitFor(async () => /載不下來|開始/.test(await text()), 100).catch(() => {});
		const blocked = await text();
		await send('Network.setBlockedURLs', { urls: [] });
		await js(`${button('再試一次')}?.click()`);
		await waitFor(() => js(`return !!${button('開始')}`), 100).catch(() => {});
		const after = await text();
		await js(`${button('取消')}?.click()`);
		return { ok: blocked.includes('影片工具載不下來') && after.includes('影片長'), value: { 擋掉時: blocked, 再試一次後: after } };
	} finally {
		await send('Network.setBlockedURLs', { urls: [] });
		await send('Network.setCacheDisabled', { cacheDisabled: false });
	}
});

/** 元素的四個角（往內縮 6px，避開圓角）最上面的東西是不是它自己：被裁掉或被蓋住的角會是別的東西。 */
const cornersVisible = (selector) =>
	js(`const el = document.querySelector(${JSON.stringify(selector)});
		const r = el.getBoundingClientRect();
		const pts = [[r.left + 6, r.top + 6], [r.right - 6, r.top + 6], [r.left + 6, r.bottom - 6], [r.right - 6, r.bottom - 6]];
		const bad = pts.filter(([x, y]) => { const t = document.elementFromPoint(x, y); return !t || !el.contains(t); })
			.map(([x, y]) => { const t = document.elementFromPoint(x, y); return [Math.round(x), Math.round(y), t ? t.outerHTML.slice(0, 60) : '畫面外']; });
		return { ok: bad.length === 0, value: { 小窗: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], 畫面: [innerWidth, innerHeight], 被擋住的角: bad } };`);

// 上方列的「選單」（#279）：小窗整個在畫面裡、蓋在場地和右邊欄上面，每一項的中心點到的是它自己、字整個看得到；
// 最小的電腦和觸控的寬高各量一次（觸控的選單裡沒有輸出影片）。
for (const [w, h, touch] of [[1024, 768], [1180, 820, true], [1024, 768, true]]) {
	await check(`${w}×${h}${touch ? '（觸控）' : ''} 選單打開：小窗整個在畫面裡，每一項點得到、字整個看得到，不被場地和右邊欄蓋住`, async () => {
		if (touch) await setTouchViewport(w, h); else await setViewport(w, h);
		await openSample();
		const opened = await hitAndClick('.topbar .menu');
		await waitFor(() => js(`return !!document.querySelector('.menu-pop')`)).catch(() => {});
		if (!(await js(`return !!document.querySelector('.menu-pop')`))) {
			if (touch) await clearTouch();
			return { ok: false, value: { 選單沒打開: opened } };
		}
		const corners = await cornersVisible('.menu-pop');
		const items = await js(`return [...document.querySelectorAll('.menu-pop button, .menu-pop a')].map((el) => {
			const r = el.getBoundingClientRect();
			const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			return { 項: el.textContent.trim(), 點得到: !!t && el.contains(t), 在畫面裡: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
				字整個看得到: el.scrollWidth <= Math.ceil(r.width), 高: Math.round(r.height) };
		});`);
		await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
		if (touch) await clearTouch();
		const want = touch ? ['開啟流程檔', '新建', '回首頁', '流程設定', '名詞對照表', '使用說明'] : ['開啟流程檔', '新建', '回首頁', '輸出影片', '流程設定', '名詞對照表', '使用說明'];
		const ok = corners.ok && items.map((i) => i.項).join() === want.join() && items.every((i) => i.點得到 && i.在畫面裡 && i.字整個看得到 && (!touch || i.高 >= 40));
		return { ok, value: { ...corners.value, 項目: items } };
	});
}

/** 開範例流程，在泳道上點第一個動作，右邊欄出現動作表單。 */
async function pickFirstAction(w, h) {
	await setViewport(w, h);
	await openSample();
	await js(`document.querySelector('[data-action-id]').click()`);
	await waitFor(() => js(`return !!document.querySelector('.action-form .bang')`));
	await sleep(200);
}

/** 把 selector 捲到右邊欄看得到的範圍裡、從上面算 k（0～1）的地方。 */
const scrollPanelTo = (selector, k) =>
	js(`const el = document.querySelector(${JSON.stringify(selector)}); const panel = el.closest('.panel');
		const top = panel.getBoundingClientRect().top;
		panel.scrollTop += el.getBoundingClientRect().top - (top + panel.clientHeight * ${k});
		await new Promise((r) => setTimeout(r, 150));
		return Math.round((el.getBoundingClientRect().top - top) / panel.clientHeight * 100) / 100;`);

await check('1400×900「?」說明小窗整個看得到，不被右邊欄裁掉', async () => {
	await pickFirstAction(1400, 900);
	// 「!」捲到右邊欄的各個高度（越下面，小窗往下開越容易被裁掉），每個都要整個看得到
	const bad = [];
	for (const k of [0.3, 0.5, 0.7, 0.85, 0.95]) {
		await js(`const b = document.querySelector('.action-form .bang'); if (b.getAttribute('aria-expanded') === 'true') b.click();`);
		const at = await scrollPanelTo('.action-form .bang', k);
		const p = await rectOf('.action-form .bang');
		await click(p.x, p.y);
		const res = await cornersVisible('#people-legend');
		if (!res.ok) bad.push({ 問號在右邊欄的: at, ...res.value });
	}
	return { ok: bad.length === 0, value: bad };
});

await check('拍點格子在畫面中間時，點一拍再 Shift 點下一拍，拍點小窗開在上面也不被分頁列、上方列蓋住', async () => {
	await pickFirstAction(1440, 900);
	// 範例的第一個動作不一定從 1-1 開始：用格子第一排裡最前面兩個能點的拍（報告裡是 1-6、1-7）
	const [first, next] = await js(`const cells = [...document.querySelector('.cues .row').querySelectorAll('.cell:not(:disabled)')];
		return [cells[0].getAttribute('aria-label'), cells[1].getAttribute('aria-label')];`);
	const cell = (n) => `.cues .cell[aria-label="${n}"]`;
	// 那一排捲到右邊欄的各個高度：下面放不下時小窗開在上面，開在上面的每一次都要整個看得到、down、up、✕ 點得到
	const bad = [];
	let aboveCount = 0;
	for (const k of [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]) {
		await js(`if (document.querySelector('.cues .pop')) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
		const at = await scrollPanelTo(cell(first), k);
		const a = await rectOf(cell(first));
		await click(a.x, a.y);
		const b = await rectOf(cell(next));
		await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: b.x, y: b.y, button: 'left', buttons: 1, clickCount: 1, modifiers: 8 });
		await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b.x, y: b.y, button: 'left', buttons: 0, clickCount: 1, modifiers: 8 });
		// 放開 Shift：滑鼠沒按 Shift 動一下，小窗才不再半透明、點得到（按著 Shift 時小窗故意不吃點擊）
		await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: b.x, y: b.y, modifiers: 0 });
		await sleep(300);
		const above = await js(`return document.querySelector('.cues .pop').classList.contains('above')`);
		if (!above) continue;
		aboveCount++;
		const res = await cornersVisible('.cues .pop');
		const btns = await js(`const pop = document.querySelector('.cues .pop');
			const els = [...pop.querySelectorAll('button')].filter((b) => ['down', 'up', '✕'].includes(b.textContent.trim()));
			return els.map((b) => { const r = b.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
				return [b.textContent.trim(), !!t && b.contains(t)]; });`);
		if (!res.ok || btns.length !== 3 || !btns.every(([, v]) => v)) bad.push({ 那一排在右邊欄的: at, ...res.value, 按鈕: btns });
	}
	return { ok: aboveCount > 0 && bad.length === 0, value: { 選: `${first} 到 ${next}`, 開在上面幾次: aboveCount, 沒過: bad } };
});

await check('1440×900 拍點格子：金字塔兩條佔同樣拍的環節不互相蓋住，各自點得到（中心點到的是它自己）', async () => {
	await setViewport(1440, 900);
	// libSample 的 Lib 換成金字塔，再加上法「第二個」佔中段（1-3 到 1-6）同樣的拍
	await openPracticeFlow(`const ok = (r) => { if (r.kind !== 'ok') throw new Error(JSON.stringify(r)); return r.flow; };
		flow = ok(core.updateAction(flow, 'x1', { category: 'pyramid' }));
		flow = ok(core.addPhase(flow, 'x1', { kind: 'load', name: '第二個', beats: { at: 4, len: 8 } }));`);
	await js(`document.querySelector('[data-action-id="x1"]').click()`);
	await waitFor(() => js(`return document.querySelectorAll('.cues .item.phase').length === 4`));
	await scrollPanelTo('.cues .row', 0.3);
	const bars = await js(`return [...document.querySelectorAll('.cues .item.phase')].map((b) => {
		const r = b.getBoundingClientRect();
		const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
		return [b.getAttribute('aria-label'), Math.round(r.top), !!t && b.contains(t)];
	});`);
	const tops = new Set(bars.map(([, top]) => top));
	return { ok: bars.length === 4 && tops.size === 2 && bars.every(([, , self]) => self), value: bars };
});

// ---------- 金字塔疊著的環節：八拍表、前後八拍、泳道也分排（#288） ----------

/**
 * libSample 的 Lib 換成金字塔、拉長到 2-8，加上法「第二個」1-5 到 2-4，疊在中段（1-3 到 1-6）上、往下多一排；
 * 第 2 個八拍只有「第二個」（上面那排空著）。再放一個給上層的 down（1-1 到 1-2）：小美、小芳的色條有拍點，小A、小B 沒有。
 */
const openStackedPyramid = () =>
	openPracticeFlow(`const ok = (r) => { if (r.kind !== 'ok') throw new Error(JSON.stringify(r)); return r.flow; };
		flow = ok(core.updateAction(flow, 'x1', { category: 'pyramid' }));
		flow = ok(core.resizeAction(flow, 'x1', 6.4));
		flow = ok(core.addPhase(flow, 'x1', { kind: 'load', name: '第二個', beats: { at: 8, len: 16 } }));
		flow = ok(core.placeCue(flow, 'x1', { kind: 'count', at: 0, len: 4, word: 'down', who: { role: '上層' } }));`);

/**
 * 八拍表一排裡的環節（root 底下第一個有環節的 .cue-line）：分成兩排、上下不疊、每條整條看得到（字沒被切、在畫面或紙裡），
 * 都在 1–8 那排格子上面。
 */
const stackedPhaseLine = (root) =>
	js(`const line = [...document.querySelectorAll(${JSON.stringify(root + ' .cue-line')})].find((l) => l.querySelector('[data-phase]'));
		if (!line) return { ok: false, value: '沒有環節' };
		const cells = line.querySelector('.cells').getBoundingClientRect();
		const ps = [...line.querySelectorAll('[data-phase]')].map((el) => {
			const r = el.getBoundingClientRect();
			const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			return { 字: el.textContent.trim(), 上: Math.round(r.top), 下: Math.round(r.bottom), 左: Math.round(r.left), 右: Math.round(r.right),
				看得到: !!t && el.contains(t), 切掉: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 };
		});
		const tops = [...new Set(ps.map((p) => p.上))].sort((a, b) => a - b);
		const upper = ps.filter((p) => p.上 === tops[0]), lower = ps.filter((p) => p.上 === tops[1]);
		const ok = tops.length === 2 && lower.every((p) => upper.every((q) => p.上 >= q.下 - 1))
			&& ps.every((p) => p.看得到 && !p.切掉 && p.右 <= innerWidth && p.下 <= cells.top + 1);
		return { ok, value: { 環節: ps, 格子上緣: Math.round(cells.top) } };`);

await check('1440×900 泳道：金字塔疊著的環節細條分兩排都看得到，名稱和拍點往下讓開沒被蓋住（有拍點、沒拍點的人都量）', async () => {
	await setViewport(1440, 900);
	await openStackedPyramid();
	const r = await js(`return ['m1', 'm2'].map((id) => {
		const bar = document.querySelector('[data-lane="' + id + '"] [data-action-id="x1"]');
		const box = bar.getBoundingClientRect();
		const strips = [...bar.querySelectorAll('[data-phase]')].map((s) => s.getBoundingClientRect());
		const name = bar.querySelector('b').getBoundingClientRect();
		const cues = [...bar.querySelectorAll('[data-cue]')].map((c) => c.getBoundingClientRect());
		const low = Math.max(...strips.map((s) => s.bottom));
		return { 人: id, 細條上緣: strips.map((s) => Math.round((s.top - box.top) * 10) / 10),
			細條都在色條裡: strips.every((s) => s.height >= 2 && s.top >= box.top - 0.5 && s.bottom <= box.bottom + 0.5),
			細條最下: Math.round((low - box.top) * 10) / 10, 名稱上緣: Math.round((name.top - box.top) * 10) / 10, 名稱下緣: Math.round((name.bottom - box.top) * 10) / 10,
			名稱在色條裡: name.bottom <= box.bottom + 0.5,
			拍點上緣: cues.map((c) => Math.round((c.top - box.top) * 10) / 10), 拍點在色條裡: cues.every((c) => c.bottom <= box.bottom + 0.5) };
	});`);
	const ok = r.every((b) => new Set(b.細條上緣).size === 2 && b.細條都在色條裡 && b.名稱上緣 >= b.細條最下 - 0.5 && b.名稱在色條裡
		&& b.拍點在色條裡 && b.拍點上緣.every((t) => t >= b.名稱下緣 - 0.5))
		&& r[0].拍點上緣.length > 0 && r[1].拍點上緣.length === 0;
	return { ok, value: r };
});

await check('列印：八拍表裡金字塔疊著的環節分兩排都在紙上，沒被切掉、不疊在一起', async () => {
	// 上一條開著疊著的金字塔
	await js(`document.querySelector('.topbar button[title="八拍表"]').click()`);
	await sleep(400);
	// 第 2 個八拍只有下面那排的「第二個」：上面那排照樣留高度，「第二個」跟第 1 個八拍一樣在第二排
	const lone = () =>
		js(`const line = [...document.querySelectorAll('.print-sheet .cue-line')].filter((l) => l.querySelector('[data-phase]'))[1];
			const p = line.querySelector('[data-phase]'), top = line.querySelector('.phases').getBoundingClientRect().top;
			return { 字: p.textContent.trim(), 離環節那行上緣: Math.round(p.getBoundingClientRect().top - top) };`);
	const both = async () => {
		const r = await stackedPhaseLine('.print-sheet');
		const l = await lone();
		return { ok: r.ok && l.字 === '上法 第二個' && l.離環節那行上緣 >= 18, value: { ...r.value, 第二個八拍: l } };
	};
	const screenSheet = await both();
	const printed = await asPrinted(both);
	await js(`[...document.querySelectorAll('.print-sheet button')].find((b) => b.textContent.trim() === '關閉')?.click()`);
	await sleep(200);
	await setViewport(1440, 900);
	return { ok: screenSheet.ok && printed.ok, value: { 畫面上: screenSheet.value, 印出來: printed.value } };
});

await check('1440×900 拍點格子：疊著的金字塔，選疊著的那兩拍，拍點小窗整個看得到、不蓋住選的拍，down、up、✕ 點得到', async () => {
	await setViewport(1440, 900);
	await openStackedPyramid();
	await js(`document.querySelector('[data-action-id="x1"]').click()`);
	await waitFor(() => js(`return !!document.querySelector('.cues .cell')`));
	const [first, next] = await js(`const cells = [...document.querySelector('.cues .row').querySelectorAll('.cell:not(:disabled)')];
		return [cells[4].getAttribute('aria-label'), cells[5].getAttribute('aria-label')];`);
	const cell = (n) => `.cues .cell[aria-label="${n}"]`;
	const bad = [];
	for (const k of [0.3, 0.8]) {
		await js(`if (document.querySelector('.cues .pop')) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
		const at = await scrollPanelTo(cell(first), k);
		const a = await rectOf(cell(first));
		await click(a.x, a.y);
		const b = await rectOf(cell(next));
		await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: b.x, y: b.y, button: 'left', buttons: 1, clickCount: 1, modifiers: 8 });
		await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b.x, y: b.y, button: 'left', buttons: 0, clickCount: 1, modifiers: 8 });
		await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: b.x, y: b.y, modifiers: 0 });
		await sleep(300);
		const res = await cornersVisible('.cues .pop');
		const more = await js(`const pop = document.querySelector('.cues .pop'), r = pop.getBoundingClientRect();
			const btns = [...pop.querySelectorAll('button')].filter((b) => ['down', 'up', '✕'].includes(b.textContent.trim()))
				.map((b) => { const q = b.getBoundingClientRect(); const t = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return [b.textContent.trim(), !!t && b.contains(t)]; });
			const covered = [${JSON.stringify(first)}, ${JSON.stringify(next)}].filter((n) => {
				const c = document.querySelector('.cues .cell[aria-label="' + n + '"]').getBoundingClientRect();
				return c.bottom > r.top && c.top < r.bottom && c.right > r.left && c.left < r.right;
			});
			return { 按鈕: btns, 蓋住選的拍: covered, 開在上面: pop.classList.contains('above') };`);
		if (!res.ok || more.按鈕.length !== 3 || !more.按鈕.every(([, v]) => v) || more.蓋住選的拍.length)
			bad.push({ 那一排在右邊欄的: at, ...res.value, ...more });
	}
	return { ok: bad.length === 0, value: { 選: `${first} 到 ${next}`, 沒過: bad } };
});

await check('1440×900 檢視模式的前後八拍：這個八拍裡金字塔疊著的環節分兩排，都看得到、不疊在一起', async () => {
	await setViewport(1440, 900);
	await openStackedPyramid();
	await js(`[...document.querySelectorAll('.topbar .mode button')].find((b) => b.textContent.trim() === '檢視').click()`);
	await sleep(400);
	const r = await stackedPhaseLine('.view-panel .now-eight .slot.now');
	await js(`[...document.querySelectorAll('.topbar .mode button')].find((b) => b.textContent.trim() === '編輯').click()`);
	await sleep(200);
	return r;
});

await check('390×844 手機的檢視畫面：前後八拍裡金字塔疊著的環節分兩排，都看得到、不疊在一起', async () => {
	await setViewport(390, 844);
	await openStackedPyramid();
	const r = await stackedPhaseLine('.phone-view .now-eight .slot.now');
	await setViewport(1440, 900);
	return r;
});

await check('總表點一格：右邊的明細不蓋住上方列，存檔點得到', async () => {
	await setViewport(1440, 900);
	await openPracticeFlow();
	await js(`[...document.querySelectorAll('.topbar button')].find((b) => b.textContent.trim() === '練習').click()`);
	await sleep(200);
	await js(`[...document.querySelectorAll('.practice .pages button')].find((b) => b.textContent.trim() === '總表').click()`);
	await sleep(200);
	await js(`document.querySelector('.summary .cell').click()`);
	await sleep(400);
	return js(`const save = document.querySelector('.topbar .save');
		const r = save.getBoundingClientRect();
		const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
		const d = document.querySelector('.detail').getBoundingClientRect();
		const bar = document.querySelector('.topbar').getBoundingClientRect();
		return { ok: !!top && save.contains(top) && d.top >= bar.bottom - 1,
			value: { 存檔中心點上面是: top ? top.outerHTML.slice(0, 60) : null, 明細上緣: Math.round(d.top), 上方列下緣: Math.round(bar.bottom) } };`);
});

for (const [w, h] of [[1440, 900], [1280, 720], [1024, 768]]) {
	await check(`${w}×${h} 播放頭在有很多拍點的動作裡：大字卡整張看得到，下緣不被切`, async () => {
		await setViewport(w, h);
		// Lib 第 1 拍放拍子、步驟、手位，給全部、上層、小美各一個：卡又高又多行
		await openPracticeFlow(`for (const c of [
				{ kind: 'count', at: 0, len: 4, word: 'down' },
				{ kind: 'step', at: 0, len: 4, word: '下手' },
				{ kind: 'step', at: 0, len: 4, word: '上', who: { role: '上層' } },
				{ kind: 'motion', at: 0, len: 2, word: 'high V' },
				{ kind: 'motion', at: 0, len: 2, word: 'T', who: { member: 'm1' } },
				{ kind: 'motion', at: 2, len: 2, word: 'low V' }
			]) { const r = core.placeCue(flow, 'x1', c); if (r.kind !== 'ok') throw new Error(r.message); flow = r.flow; }`);
		const r = await rectOf('[data-ruler]');
		await click(r.left + 2, r.y);
		await sleep(300);
		return js(`const box = document.querySelector('.cues-now');
			if (!box) return { ok: false, value: '沒有大字卡' };
			const b = box.getBoundingClientRect();
			const cards = [...box.querySelectorAll('.card')].map((c) => { const r = c.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)]; });
			const cut = cards.filter(([, bottom]) => bottom > b.bottom + 0.5);
			return { ok: cards.length > 0 && cut.length === 0, value: { 大字區: [Math.round(b.top), Math.round(b.bottom)], 卡: cards, 下緣被切: cut } };`);
	});
}

for (const [w, h] of [[1440, 900], [1024, 768]]) {
	await check(`${w}×${h} 大字卡寫 9 個字的步驟、走到 1/2：字和「1/2」都整個看得到，不被切`, async () => {
		await setViewport(w, h);
		await openPracticeFlow(`flow = core.placeCue(flow, 'x1', { kind: 'step', at: 0, len: 4, word: '九個字的步驟名稱長' }).flow;`);
		const r = await rectOf('[data-ruler]');
		await click(r.left + 2, r.y);
		await sleep(300);
		return js(`const box = document.querySelector('.cues-now');
			if (!box) return { ok: false, value: '沒有大字卡' };
			const b = box.getBoundingClientRect();
			const step = box.querySelector('.now .step');
			if (!step) return { ok: false, value: '大字卡沒有步驟' };
			const s = step.getBoundingClientRect();
			const small = step.querySelector('small');
			const f = small ? small.getBoundingClientRect() : null;
			const inBox = (r) => r.left >= b.left - 0.5 && r.right <= b.right + 0.5 && r.top >= b.top - 0.5 && r.bottom <= b.bottom + 0.5;
			const ok = !!f && small.textContent.trim() === '1/2' && step.textContent.includes('九個字的步驟名稱長')
				&& inBox(s) && inBox(f) && step.scrollWidth <= step.clientWidth + 1;
			return { ok, value: { 大字區: [Math.round(b.left), Math.round(b.right)], 步驟: [Math.round(s.left), Math.round(s.right)],
				'1/2': f && [Math.round(f.left), Math.round(f.right)], 步驟裡面寬: [step.scrollWidth, step.clientWidth] } };`);
	});
}

await check('1440×900 拍點小窗貼不下時：錯誤訊息在畫面裡、看得到（小窗開在格子各個高度都是）', async () => {
	await setViewport(1440, 900);
	await openPracticeFlow(`flow = core.placeCue(flow, 'x1', { kind: 'step', at: 0, len: 4, word: '下手' }).flow;`);
	await js(`document.querySelector('[data-lane="m1"] [data-action-id="x1"]').click()`);
	await waitFor(() => js(`return !!document.querySelector('.cues .cell[aria-label="1-8"]')`));
	await sleep(200);
	const cell = (n) => `.cues .cell[aria-label="${n}"]`;
	// 複製 1-1 到 1-2（下手兩拍），貼在最後一拍 1-8：貼不下
	await scrollPanelTo(cell('1-1'), 0.3);
	const a = await rectOf(cell('1-1'));
	await click(a.x, a.y);
	const b = await rectOf(cell('1-2'));
	await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: b.x, y: b.y, button: 'left', buttons: 1, clickCount: 1, modifiers: 8 });
	await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b.x, y: b.y, button: 'left', buttons: 0, clickCount: 1, modifiers: 8 });
	await sleep(300);
	await js(`document.querySelector('.cues .pop [aria-label="複製選的拍點"]').click()`);
	const bad = [];
	let seen = 0;
	for (const k of [0.2, 0.4, 0.6, 0.75, 0.9]) {
		await js(`if (document.querySelector('.cues .pop')) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
		const at = await scrollPanelTo(cell('1-8'), k);
		const c = await rectOf(cell('1-8'));
		await click(c.x, c.y);
		const paste = await rectOf('.cues .pop [aria-label="貼上拍點"]');
		await click(paste.x, paste.y);
		const res = await js(`const err = document.querySelector('.cues .pop .error');
			if (!err) return { ok: false, value: '沒有錯誤訊息' };
			const r = err.getBoundingClientRect();
			const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			return { ok: r.top >= 0 && r.bottom <= innerHeight && !!t && err.contains(t),
				value: { 錯誤訊息: [Math.round(r.top), Math.round(r.bottom)], 畫面高: innerHeight, 中心點上面是: t ? t.outerHTML.slice(0, 60) : '畫面外' } };`);
		if (res.value !== '沒有錯誤訊息') seen++;
		if (!res.ok) bad.push({ 那一排在右邊欄的: at, ...(typeof res.value === 'string' ? { 量到: res.value } : res.value) });
	}
	return { ok: seen > 0 && bad.length === 0, value: { 有錯誤訊息幾次: seen, 沒過: bad } };
});

await check('1440×900 把右邊欄拖到最寬，換成 1024×768：場地本身還有 360 px 寬（右邊欄寬度照比例記）', async () => {
	await setViewport(1440, 900);
	await openPracticeFlow();
	const bar = await rectOf('.col-split');
	await mouse('mousePressed', bar.x, bar.y);
	await mouse('mouseMoved', 0, bar.y);
	await mouse('mouseReleased', 0, bar.y, 0);
	await sleep(200);
	const fieldW = () => js(`return Math.round(document.querySelector('.field-host svg.field').getBoundingClientRect().width)`);
	const wide = await fieldW();
	await setViewport(1024, 768);
	const small = await fieldW();
	// 拖過的寬度記在這台電腦：清掉，後面的檢查從預設版面開始
	await js(`for (const k of Object.keys(localStorage)) if (k.startsWith('cheer-editor:inspectorWidth')) localStorage.removeItem(k)`);
	return { ok: wide >= 360 && small >= 360, value: { 拖完的場地寬: wide, '1024×768 的場地寬': small } };
});

await check('動作表單「人」：分組的動作一組一張卡；右邊欄窄時卡片上下疊，拖到夠寬（600 px 以上）時兩張卡左右並排', async () => {
	await setViewport(1440, 900);
	await openPracticeFlow();
	await js(`document.querySelector('[data-action-id="x1"]').click()`);
	await waitFor(() => js(`return document.querySelectorAll('.action-form .squad').length === 2`));
	await sleep(200);
	const cards = () => js(`const f = document.querySelector('.action-form');
		const [a, b] = [...f.querySelectorAll('.squad')].map((s) => s.getBoundingClientRect());
		return { 表單寬: Math.round(f.getBoundingClientRect().width), 疊起來: b.top >= a.bottom - 1, 並排: Math.abs(a.top - b.top) < 1 && b.left >= a.right - 1 };`);
	const narrow = await cards();
	const bar = await rectOf('.col-split');
	await mouse('mousePressed', bar.x, bar.y);
	await mouse('mouseMoved', 0, bar.y);
	await mouse('mouseReleased', 0, bar.y, 0);
	await sleep(300);
	const wide = await cards();
	// 拖過的寬度記在這台電腦：清掉，後面的檢查從預設版面開始
	await js(`for (const k of Object.keys(localStorage)) if (k.startsWith('cheer-editor:inspectorWidth')) localStorage.removeItem(k)`);
	return { ok: narrow.表單寬 < 600 && narrow.疊起來 && wide.表單寬 >= 600 && wide.並排, value: { 窄: narrow, 寬: wide } };
});

await check('超寬螢幕（2560 寬）按「符合寬度」：整支流程放滿時間軸，沒有橫向捲軸', async () => {
	await setViewport(2560, 1200);
	await openSample();
	const hit = await hitAndClick('.timeline [aria-label="符合寬度"]');
	await sleep(200);
	const m = await js(`const t = document.querySelector('.timeline'); const trk = t.querySelector('.ruler');
		return { 看得到: t.clientWidth, 捲得到: t.scrollWidth, 流程: Math.round(trk.getBoundingClientRect().width) };`);
	return { ok: hit.self && m.捲得到 <= m.看得到 && m.流程 >= (m.看得到 - 148) * 0.9, value: { ...m, 擋住按鈕的: hit.self ? null : hit.top } };
});

await check('1440×900 最後一段旁的「＋」點得到，選單整個看得到、選項點得到', async () => {
	await setViewport(1440, 900);
	await openSample();
	// 時間軸捲到最右邊：最後一段的「＋」在看得到的範圍右邊
	await js(`const t = document.querySelector('.timeline'); t.scrollLeft = t.scrollWidth;`);
	await sleep(200);
	await js(`const all = document.querySelectorAll('.timeline .add-after'); all[all.length - 1].classList.add('last-add')`);
	const hit = await hitAndClick('.timeline .last-add');
	if (!hit.self) return { ok: false, value: { 擋住加段鈕的: hit.top } };
	const res = await cornersVisible('.menu');
	const btns = await js(`return [...document.querySelectorAll('.menu button')].map((b) => { const r = b.getBoundingClientRect();
		const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return [b.textContent.trim(), !!t && b.contains(t)]; });`);
	return { ok: res.ok && btns.length === 2 && btns.every(([, v]) => v), value: { ...res.value, 選項: btns } };
});

await check('1024×768「段」那一格的「插入八拍」和「＋」都點得到；小窗整個看得到、欄位點得到（#168）', async () => {
	await setViewport(1024, 768);
	await openSample();
	const add = await js(`const b = document.querySelector('.timeline .segs .lab .add'); const r = b.getBoundingClientRect();
		const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!t && b.contains(t);`);
	const hit = await hitAndClick('.timeline .segs .lab .insert');
	if (!hit.self || !add) return { ok: false, value: { 加段鈕點得到: add, 擋住插入鈕的: hit.top } };
	await sleep(200);
	const res = await cornersVisible('.insert-pop');
	const parts = await js(`return [...document.querySelectorAll('.insert-pop input, .insert-pop select, .insert-pop button')].map((b) => { const r = b.getBoundingClientRect();
		const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return [b.getAttribute('aria-label') || b.textContent.trim(), !!t && b.contains(t)]; });`);
	return { ok: res.ok && parts.length === 3 && parts.every(([, v]) => v), value: { ...res.value, 欄位: parts } };
});

// ---------- 上方列、首頁、場地編號（#110） ----------

/** 用流程設定把流程名字改成 name（關掉對話框）。 */
async function renameFlowTo(name) {
	await fromMenu('流程設定');
	await waitFor(() => js(`return !!document.querySelector('.flow-dialog')`));
	await js(`const i = [...document.querySelectorAll('.flow-dialog label')].find((l) => l.textContent.includes('流程名字')).querySelector('input');
		i.value = ${JSON.stringify(name)}; i.dispatchEvent(new Event('change', { bubbles: true }));`);
	await sleep(100);
	await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
	await sleep(200);
}

// 上方列一行（#280）之後，1180 寬以下放得下 3 個字以上就好（上面那幾條量），8 個字從收字的寬度 1181 起算
for (const w of [1181, 1281, 1301, 1601, 1761, 1920]) {
	await check(`${w} 寬：長的流程名字至少看得到 8 個字，不被壓到四五個字`, async () => {
		await setViewport(w, 900);
		await openSample();
		await renameFlowTo('二〇二七全國賽決賽版本第三版');
		const r = await js(`const b = document.querySelector('.topbar .title b');
			return { 名字寬: Math.round(b.getBoundingClientRect().width), 一個字: parseFloat(getComputedStyle(b).fontSize) };`);
		return { ok: r.名字寬 >= 8 * r.一個字, value: r };
	});
}

await check('1400 寬：「八拍表」按鈕有字，不是只有圖示', async () => {
	await setViewport(1400, 900);
	await openSample();
	// 字有沒有真的畫出來：包著「八拍表」三個字的那一層夠寬（三個字約 39px；只給讀屏的字包在縮成 1px 的框裡）
	const r = await js(`const b = [...document.querySelectorAll('.topbar button')].find((x) => x.title === '八拍表');
		const walker = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
		let node; while ((node = walker.nextNode()) && !node.textContent.includes('八拍表'));
		if (!node) return { 包著字的寬: 0 };
		return { 包著字的寬: Math.round(node.parentElement.getBoundingClientRect().width), 按鈕寬: Math.round(b.getBoundingClientRect().width) };`);
	return { ok: r.包著字的寬 >= 30, value: r };
});

for (const w of [1920, 1400]) {
	await check(`${w} 寬：按「檢視」再按回「編輯」，上方列的按鈕和播放區都不跑（復原、重做、流程設定只變灰）`, async () => {
		await setViewport(w, 900);
		await openSample();
		const where = `return [...document.querySelectorAll('.topbar button, .topbar .btn')].map((b) => Math.round(b.getBoundingClientRect().left)).join(',');`;
		const press = (name) => `[...document.querySelectorAll('.topbar .mode button')].find((b) => b.textContent.trim() === '${name}').click();`;
		const edit = await js(where);
		await js(press('檢視'));
		await sleep(100);
		const view = await js(where);
		await js(press('編輯'));
		return { ok: edit === view, value: { 編輯: edit, 檢視: view } };
	});
}

// 播放列上的書籤（GLOSSARY「書籤」）：書籤多、名字長時，讓位的是書籤那排（左右滑），不是流程名字；1440 寬以下收成一顆鈕，
// 點了開小窗，每個書籤都在畫面裡、點得到。切檢視、編輯時上方列不跑（書籤圖示、「管理」只變灰）。
// 上面那幾條開的範例流程沒有書籤，這裡另外量。
const withBookmarks = `const ok = (r) => { if (r.kind !== 'ok') throw new Error(JSON.stringify(r)); return r.flow; };
	for (const [name, a, b] of [['開場', 0, 8], ['翻騰', 8, 16], ['金字塔下來接第二段的抱腿轉身', 16, 32], ['結尾', 48, null]])
		flow = ok(core.addBookmark(flow, name, { segmentId: 's1', at: a }, b === null ? null : { segmentId: 's1', at: b }));`;
for (const [w, h, touch] of [[1024, 768], [1024, 768, true], [1101, 768], [1180, 820, true], [1181, 800], [1194, 834, true], [1281, 800], [1301, 800], [1366, 768], [1366, 1024, true], [1440, 900], [1441, 900], [1601, 900], [1761, 900], [1920, 1080]]) {
	await check(`${w}×${h}${touch ? '（觸控）' : ''} 有 4 個書籤（一個名字很長）、長流程名字、編輯和檢視模式：上方列一行，按鈕點得到、不疊、不出畫面，名字至少露出 3 個字（1181 寬以上 8 個字），切模式上方列不跑`, async () => {
		if (touch) await setTouchViewport(w, h); else await setViewport(w, h);
		await openPracticeFlow(withBookmarks);
		await renameFlowTo('二〇二七全國賽決賽版本第三版');
		const where = `return [...document.querySelectorAll('.topbar button, .topbar .btn')].map((b) => Math.round(b.getBoundingClientRect().left)).join(',');`;
		const press = (name) => js(`[...document.querySelectorAll('.topbar .mode button')].find((b) => b.textContent.trim() === '${name}').click()`);
		const chips = await js(`return document.querySelectorAll('.topbar .bookmarks .chip').length`);
		const folded = await js(`return !!document.querySelector('.topbar .fold')`);
		const edit = await topbarLayout();
		const editAt = await js(where);
		await press('檢視');
		await sleep(100);
		const view = await topbarLayout();
		const viewAt = await js(where);
		await press('編輯');
		await sleep(100);
		// 收成一顆鈕的：點開小窗，4 個書籤和存、管理都整個在畫面裡、點得到
		let pop = null;
		if (folded) {
			await js(`document.querySelector('.topbar .fold').click()`);
			await sleep(200);
			pop = await js(`const els = [...document.querySelectorAll('.bookmarks.pop .chip')];
				const bad = els.filter((el) => { const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
					return r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight || !t || !el.contains(t); }).map((el) => el.textContent.trim());
				return { 鈕: els.length, 點不到或出畫面: bad };`);
			await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
		}
		if (touch) await clearTouch();
		const least = !touch && w >= 1181 ? 8 * 16 : 45;
		const fine = (r) => r.上方列高 <= 64 && r.播放鈕和存檔同一行 && r.名字寬 >= least && r.點不到或出畫面.length === 0 && r.疊在一起.length === 0;
		const shown = w > 1440 ? !folded && chips >= 6 : folded && pop.鈕 === 6 && pop.點不到或出畫面.length === 0;
		return { ok: shown && fine(edit) && fine(view) && editAt === viewAt, value: { 收成一顆鈕: folded, 書籤列的鈕: chips, 小窗: pop, 編輯: edit, 檢視: view, 切模式跑了: editAt !== viewAt } };
	});
}

// 存書籤：書籤多、那排要左右滑時，存成書籤的鈕照樣露在外面；打名字時欄位和字數（n/20，跟其他名字欄位一樣照看得到的字算）
// 整個在畫面裡、看得到，上方列照樣一行。
for (const [w, h] of [[1024, 768], [1441, 900], [1920, 1080]]) {
	await check(`${w}×${h} 存書籤：存成書籤的鈕點得到；打名字時欄位和字數都在畫面裡、看得到，上方列照樣一行、按鈕不疊`, async () => {
		await setViewport(w, h);
		await openPracticeFlow(withBookmarks);
		const folded = await js(`return !!document.querySelector('.topbar .fold')`);
		if (folded) {
			await js(`document.querySelector('.topbar .fold').click()`);
			await sleep(200);
		}
		// 書籤多、那排要左右滑時，存成書籤的鈕照樣露在外面點得到
		const addSeen = await js(`const el = document.querySelector('button[aria-label="存成書籤"]'); const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!t && el.contains(t);`);
		await js(`document.querySelector('button[aria-label="存成書籤"]').click()`);
		await sleep(200);
		const r = await js(`const seen = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
				return r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && !!t && (t === el || el.contains(t)); };
			const chip = document.querySelector('.chip.naming');
			const input = chip?.querySelector('input'); const count = chip?.querySelector('.char-count');
			const inChip = (el) => { const a = el.getBoundingClientRect(), c = chip.getBoundingClientRect(); return a.left >= c.left - 1 && a.right <= c.right + 1; };
			return { 欄位: seen(input), 字數: seen(count) && !!count && inChip(count), 字: count?.textContent };`);
		const bar = folded ? null : await topbarLayout();
		await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
		const barOk = !bar || (bar.上方列高 <= 64 && bar.播放鈕和存檔同一行 && bar.點不到或出畫面.length === 0 && bar.疊在一起.length === 0);
		return { ok: addSeen && r.欄位 && r.字數 && barOk, value: { 收成一顆鈕: folded, 存成書籤點得到: addSeen, ...r, 上方列: bar } };
	});
}

// 存在已經有書籤的地方：一按存成書籤那顆書籤就閃（#429 U75，不開打名字的欄位），閃的時候看得到（在畫面裡、沒被蓋住、不是窄到看不見）
for (const [w, h] of [[1441, 900], [1520, 900], [1600, 900], [1601, 900], [1920, 1080]]) {
	await check(`${w}×${h} 存重複的書籤：一按存成書籤，閃的那顆書籤看得到（#429）`, async () => {
		await setViewport(w, h);
		await openPracticeFlow(withBookmarks);
		const chipOf = `[...document.querySelectorAll('.topbar .bookmarks .chip')].find((c) => c.textContent.includes('翻騰'))`;
		// 點「翻騰」：重複範圍就是它的 A、B
		await js(`${chipOf}.querySelector('button').click()`);
		await sleep(100);
		await js(`document.querySelector('button[aria-label="存成書籤"]').click()`);
		await sleep(150);
		const r = await js(`const chip = ${chipOf}; const btn = chip.querySelector('button'); const r = chip.getBoundingClientRect();
			const list = chip.closest('.list')?.getBoundingClientRect();
			const shown = list ? Math.max(0, Math.min(r.right, list.right) - Math.max(r.left, list.left)) : r.width;
			const t = document.elementFromPoint(Math.max(r.left, list?.left ?? r.left) + Math.min(shown, r.width) / 2, r.top + r.height / 2);
			return { 在閃: chip.classList.contains('flash'), 打名字的欄位: !!document.querySelector('.topbar .chip.naming'), 那顆寬: Math.round(r.width), 露出來的寬: Math.round(shown), 那排寬: list && Math.round(list.width), 點得到: !!t && chip.contains(t) };`);
		await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
		return { ok: r.在閃 && !r.打名字的欄位 && r.露出來的寬 >= 24 && r.點得到, value: r };
	});
}

// 改書籤名字：書籤那排擠的時候，改名的那顆不被壓扁，欄位和「儲存」不跑到別的書籤底下（滑過去點得到）
for (const [w, h] of [[1441, 900], [1920, 1080]]) {
	await check(`${w}×${h} 改書籤名字：書籤那排擠的時候，改名的欄位和儲存在自己那顆裡、滑過去點得到`, async () => {
		await setViewport(w, h);
		await openPracticeFlow(withBookmarks);
		await js(`document.querySelector('.topbar .chip.manage').click()`);
		await sleep(100);
		await js(`[...document.querySelectorAll('.topbar .bookmarks .mini')].find((b) => b.getAttribute('aria-label')?.includes('開場')).click()`);
		await sleep(200);
		const r = await js(`const chip = document.querySelector('.topbar .chip.naming');
			const input = chip.querySelector('input'); const save = [...chip.querySelectorAll('button')].at(-1);
			const inChip = (el) => { const a = el.getBoundingClientRect(), c = chip.getBoundingClientRect(); return a.left >= c.left - 1 && a.right <= c.right + 1; };
			const reach = (el) => { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
				return r.width > 0 && !!t && (t === el || el.contains(t)); };
			return { 那顆寬: Math.round(chip.getBoundingClientRect().width), 欄位在那顆裡: inChip(input), 儲存在那顆裡: inChip(save), 欄位點得到: reach(input), 儲存點得到: reach(save) };`);
		const bar = await topbarLayout();
		await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
		const barOk = bar.上方列高 <= 64 && bar.播放鈕和存檔同一行;
		return { ok: r.欄位在那顆裡 && r.儲存在那顆裡 && r.欄位點得到 && r.儲存點得到 && barOk, value: { ...r, 上方列: bar } };
	});
}

// 書籤名字欄位的焦點框（#429 U36）：畫出來的框（outline、box-shadow 往外多出來的）不蓋到右邊的字數，也不超出那顆的圓框
// （小窗、那排會把超出去的切掉）。1440 寬以下在小窗裡，以上在上方列；改名的欄位在亮藍底（正在重複）的那顆也量。
/** 欄位有焦點時，畫出來的框比欄位大多少（px）。 */
const ringOf = `const ring = (el) => { const cs = getComputedStyle(el); let out = 0;
	if (cs.outlineStyle !== 'none') out = Math.max(out, parseFloat(cs.outlineWidth) + parseFloat(cs.outlineOffset));
	for (const sh of cs.boxShadow === 'none' ? [] : cs.boxShadow.split(/,(?![^(]*\\))/)) { if (/inset/.test(sh)) continue;
		const n = sh.replace(/rgba?\\([^)]*\\)/, '').trim().split(/\\s+/).map(parseFloat); out = Math.max(out, (n[3] || 0) + (n[2] || 0)); }
	return out; };`;
const ringCheck = `${ringOf}
	const chip = document.querySelector('.chip.naming'); const input = chip.querySelector('input'); const count = chip.querySelector('.char-count');
	input.focus();
	// 焦點框有轉場（app.css 0.12 秒）：等它畫完再量
	await new Promise((r) => setTimeout(r, 300));
	const g = ring(input); const r = input.getBoundingClientRect(), c = count.getBoundingClientRect(), k = chip.getBoundingClientRect();
	return { 焦點: document.activeElement === input, 框多出來: g, 框右緣: Math.round(r.right + g), 字數左緣: Math.round(c.left), 框左緣: Math.round(r.left - g), 那顆左緣: Math.round(k.left),
		蓋到字數: r.right + g > c.left + 0.5, 超出那顆: r.left - g < k.left - 0.5 || r.right + g > k.right + 0.5 };`;
/** 量打名字欄位的焦點框。headless Chrome 的視窗沒有焦點時 :focus 不成立（焦點框畫不出來），量的時候假裝視窗有焦點。 */
async function measureRing() {
	await send('Emulation.setFocusEmulationEnabled', { enabled: true });
	try { return await js(ringCheck); } finally { await send('Emulation.setFocusEmulationEnabled', { enabled: false }); }
}
for (const [w, h] of [[1024, 768], [1441, 900], [1920, 1080]]) {
	await check(`${w}×${h} 存書籤打名字：欄位的焦點框不蓋住字數、不超出那顆（#429 U36）`, async () => {
		await setViewport(w, h);
		await openPracticeFlow(withBookmarks);
		if (await js(`return !!document.querySelector('.topbar .fold')`)) {
			await js(`document.querySelector('.topbar .fold').click()`);
			await sleep(200);
		}
		await js(`document.querySelector('button[aria-label="存成書籤"]').click()`);
		await sleep(200);
		const r = await measureRing();
		await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
		return { ok: r.焦點 && !r.蓋到字數 && !r.超出那顆, value: r };
	});
}

// 亮藍底（正在重複）的書籤按「管理」：✎ 跟 ✕ 一樣看得清楚（#429 U36）。截圖量那顆鈕裡跟底色對比 3:1 以上的點有多少（筆畫夠粗、顏色夠深），
// 至少 15 點（原本的 ✎ 字一個都沒有；✕ 的點數一起印出來對照）。改名的欄位焦點框也不蓋住字數。
const inkOf = async (sel) => {
	const box = await js(`const r = document.querySelector('${sel}').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height };`);
	const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 1 } });
	return js(`const img = new Image(); img.src = 'data:image/png;base64,${data}'; await img.decode();
		const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height; const g = cv.getContext('2d'); g.drawImage(img, 0, 0);
		const px = g.getImageData(0, 0, cv.width, cv.height).data;
		const lum = (i) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(px[i]) + 0.7152 * f(px[i + 1]) + 0.0722 * f(px[i + 2]); };
		const bg = lum(0); let n = 0;
		for (let i = 0; i < px.length; i += 4) { const l = lum(i); if ((Math.max(l, bg) + 0.05) / (Math.min(l, bg) + 0.05) >= 3) n++; }
		return n;`);
};
for (const [w, h] of [[1024, 768], [1920, 1080]]) {
	await check(`${w}×${h} 正在重複的書籤按管理：亮藍底上的 ✎ 看得清楚，改名時焦點框不蓋住字數（#429 U36）`, async () => {
		await setViewport(w, h);
		await openPracticeFlow(withBookmarks);
		const folded = await js(`return !!document.querySelector('.topbar .fold')`);
		const openFold = async () => { if (folded && !(await js(`return !!document.querySelector('.bookmarks.pop')`))) { await js(`document.querySelector('.topbar .fold').click()`); await sleep(200); } };
		await openFold();
		await js(`[...document.querySelectorAll('.bookmarks .chip')].find((c) => c.textContent.includes('翻騰')).querySelector('button').click()`);
		await sleep(150);
		await openFold();
		await js(`document.querySelector('.bookmarks .chip.manage').click()`);
		await sleep(150);
		const on = await js(`return !!document.querySelector('.bookmarks .chip.on button[aria-label*="名字"]')`);
		const pen = on ? await inkOf('.bookmarks .chip.on button[aria-label*="名字"]') : 0;
		const cross = on ? await inkOf('.bookmarks .chip.on button[aria-label^="刪"]') : 0;
		await js(`document.querySelector('.bookmarks .chip.on button[aria-label*="名字"]').click()`);
		await sleep(200);
		const r = await measureRing();
		await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
		await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
		return { ok: on && pen >= 15 && r.焦點 && !r.蓋到字數 && !r.超出那顆, value: { 亮藍底: on, '✎ 的深色點': pen, '✕ 的深色點': cross, 改名欄位: r } };
	});
}

// 手機的檢視畫面多了一排書籤：「我」的選單照樣只有一行高，前後八拍照樣拿到它的那一格（直拿 34dvh、橫拿剩下的高度），不被書籤那排擠到別格
for (const [w, h] of [[390, 844], [844, 390]]) {
	await check(`${w}×${h}（觸控）手機的檢視畫面有書籤：書籤那排、「我」、前後八拍各在自己那一格，「我」不被撐高`, async () => {
		await setTouchViewport(w, h);
		await openPracticeFlow(withBookmarks);
		const r = await js(`const box = (sel) => { const el = document.querySelector(sel); return el ? Math.round(el.getBoundingClientRect().height) : null; };
			return { 書籤: box('.phone-view .bookmarks'), 我: box('.phone-view .phone-me'), 前後八拍: box('.phone-view .phone-eights'), 畫面高: innerHeight };`);
		// 直拿：前後八拍是 34dvh 扣掉場地下面寫站位名稱那一行（32px，#416）
		const eights = w < h ? Math.abs(r.前後八拍 - Math.round(0.34 * h - 32)) <= 2 : r.前後八拍 > r.我 * 2;
		await clearTouch();
		return { ok: r.書籤 > 0 && r.我 > 0 && r.我 <= 60 && eights, value: r };
	});
}

for (const [w, h] of [[1440, 900], [1280, 800], [1024, 768]]) {
	await check(`${w}×${h} 按「檢視」：左邊的站位編輯欄藏起來，場地比編輯模式大；按回「編輯」場地回原來大小（#213）`, async () => {
		await setViewport(w, h);
		await openSample();
		const size = `const r = document.querySelector('.field-host .mat').getBoundingClientRect(); return { 寬: Math.round(r.width), 高: Math.round(r.height), 左欄: !!document.querySelector('.field-host .rail')?.offsetParent };`;
		const press = (name) => `[...document.querySelectorAll('.topbar .mode button')].find((b) => b.textContent.trim() === '${name}').click();`;
		const edit = await js(size);
		await js(press('檢視'));
		await sleep(300);
		const view = await js(size);
		await js(press('編輯'));
		await sleep(300);
		const back = await js(size);
		const ok = view.寬 > edit.寬 && view.高 > edit.高 && !view.左欄 && edit.左欄 && back.寬 === edit.寬 && back.高 === edit.高;
		return { ok, value: { 編輯: edit, 檢視: view, 切回編輯: back } };
	});
}

await check('1440 寬按「檢視」：時間軸的加段、插入八拍、站位 ✕、拉長度的把手看不到；點段名打開的段設定欄位停用、版面跟編輯時一樣、試聽按得到（N04）', async () => {
	await setViewport(1440, 900);
	await openSample();
	const press = (name) => `[...document.querySelectorAll('.topbar .mode button')].find((b) => b.textContent.trim() === '${name}').click();`;
	const shown = `return ['.timeline .insert', '.timeline .add', '.timeline .add-after', '.film .del', '.lanes .rz, [data-resize]']
		.filter((s) => [...document.querySelectorAll(s)].some((e) => e.checkVisibility())).join(',');`;
	const openSeg = async () => {
		await js(`document.querySelector('.timeline .seg').click();`);
		await sleep(200);
		return js(`const d = document.querySelector('.seg-dialog'); const bpm = [...d.querySelectorAll('label')].find((l) => l.textContent.trim().startsWith('BPM')).querySelector('input');
			const listen = d.querySelector('.listen');
			return { 高: Math.round(d.getBoundingClientRect().height), BPM停用: bpm.matches(':disabled'), 試聽停用: listen.matches(':disabled') };`);
	};
	const closeSeg = () => js(`document.querySelector('.seg-dialog .close').click();`);
	const editShown = await js(shown);
	const editSeg = await openSeg();
	await closeSeg();
	await sleep(200);
	await js(press('檢視'));
	await sleep(200);
	const viewShown = await js(shown);
	const viewSeg = await openSeg();
	await closeSeg();
	await js(press('編輯'));
	const ok = editShown !== '' && viewShown === '' && viewSeg.BPM停用 && !viewSeg.試聽停用 && Math.abs(viewSeg.高 - editSeg.高) < 40;
	return { ok, value: { 編輯看得到: editShown, 檢視看得到: viewShown, 編輯段設定: editSeg, 檢視段設定: viewSeg } };
});

await check('1440 寬：播放頭到結尾（位置只寫「結尾」）時，上方列高度不變（#205）', async () => {
	await setViewport(1440, 900);
	await openSample();
	const measure = `return { 高: document.querySelector('.topbar').getBoundingClientRect().height, 位置: document.querySelector('[aria-label="目前位置"]').textContent };`;
	await js(`document.activeElement?.blur()`);
	await press('Home');
	const start = await js(measure);
	await press('End');
	const end = await js(measure);
	await press('Home');
	return { ok: end.位置 === '結尾' && end.高 === start.高, value: { 開頭: start, 結尾: end } };
});

/** 上方列每顆看得到的按鈕、連結：中心點最上面的東西是不是它自己。 */
const topbarHits = () =>
	js(`return [...document.querySelectorAll('.topbar button, .topbar a, .topbar label.btn')].filter((el) => el.checkVisibility()).flatMap((el) => {
			const r = el.getBoundingClientRect();
			if (r.width < 3 || r.height < 3) return [];
			const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			const inView = r.left >= 0 && r.right <= innerWidth;
			return !!t && el.contains(t) && inView ? [] : [{ 按鈕: (el.title || el.textContent).trim().slice(0, 8), 點到: t ? t.outerHTML.slice(0, 60) : null, 在畫面裡: inView }];
		});`);
/**
 * 記錄頁一個一個選動作的程式（放在 js 裡用）：寬的時候點左邊清單，窄的時候（手機）從下拉選單選。
 * 用法：for (const pick of PICKS) { pick(); ... }
 */
const PICKS = `const select = document.querySelector('.record .pick select');
	const PICKS = select
		? [...select.options].map((o) => () => { select.value = o.value; select.dispatchEvent(new Event('change', { bubbles: true })); })
		: [...document.querySelectorAll('.record .list button')].map((b) => () => b.click());`;
/** 「編排｜練習」的位置。 */
const viewSpot = () => js(`const r = document.querySelector('.topbar .view').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)];`);
/** 在練習頁記一次（流程就有未存的修改）。 */
async function recordOnce() {
	return js(`${PICKS}
		for (const pick of PICKS) {
			pick();
			await new Promise((r) => setTimeout(r, 100));
			const fail = document.querySelector('.card button[aria-label$="失敗"]');
			if (fail) { fail.click(); await new Promise((r) => setTimeout(r, 100)); document.querySelector('.card .save').click(); await new Promise((r) => setTimeout(r, 200)); return true; }
		}
		return false;`);
}

for (const w of [390, 500, 760]) {
	await check(`${w} 寬練習頁：上方列每顆按鈕點到的是它自己（出現「未存」前後都是），流程名字看得到，「編排｜練習」不被推走`, async () => {
		await setViewport(w, 844);
		await openPracticeFlow();
		await js(`[...document.querySelectorAll('.topbar .view button')].find((b) => b.textContent.trim() === '練習').click()`);
		await sleep(300);
		const before = await topbarHits();
		const spot = await viewSpot();
		const recorded = await recordOnce();
		const unsaved = await js(`return !!document.querySelector('.topbar .unsaved')`);
		const after = await topbarHits();
		const spotAfter = await viewSpot();
		const nameW = await js(`return Math.round(document.querySelector('.topbar .title b').getBoundingClientRect().width)`);
		const v = { 未存前點錯的: before, 未存後點錯的: after, 有未存: recorded && unsaved, 編排練習: `${spot} → ${spotAfter}`, 名字寬: nameW };
		return { ok: before.length === 0 && after.length === 0 && v.有未存 && String(spot) === String(spotAfter) && nameW > 0, value: v };
	});
}

await check('1440 寬編排頁：出現「未存」前後，「編排｜練習」位置不變', async () => {
	await setViewport(1440, 900);
	await openSample();
	const spot = await viewSpot();
	await fromMenu('流程設定');
	await waitFor(() => js(`return !!document.querySelector('.flow-dialog')`));
	await js(`document.querySelector('.flow-dialog input[type=checkbox]').click()`);
	await sleep(100);
	await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
	await sleep(200);
	const unsaved = await js(`return !!document.querySelector('.topbar .unsaved')`);
	const spotAfter = await viewSpot();
	return { ok: unsaved && String(spot) === String(spotAfter), value: { 有未存: unsaved, 編排練習: `${spot} → ${spotAfter}` } };
});

await check('首頁 761–900 寬：大標題「競技啦啦隊」「流程編輯器」各一行，不溢出', async () => {
	await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
	await waitFor(() => js(`return !!document.querySelector('.intro h1')`));
	const bad = [];
	for (const w of [761, 800, 850, 900]) {
		await setViewport(w, 900);
		const r = await js(`const h = document.querySelector('.intro h1');
			const range = document.createRange(); range.selectNodeContents(h);
			const lines = new Set([...range.getClientRects()].map((x) => Math.round(x.top))).size;
			return { 寬: ${w}, 行數: lines, 溢出: h.scrollWidth > h.clientWidth + 1 };`);
		if (r.行數 !== 2 || r.溢出) bad.push(r);
	}
	return { ok: bad.length === 0, value: bad };
});

await check('首頁有 5 支最近的流程（名字很長）：1440×900 照樣有（捲過去）點得到的「建立」和「開啟流程檔」；390×844 沒有「建立」，「開啟流程檔」整欄寬、在第一個畫面裡；「丟掉」離打開的按鈕遠一點，不溢出', async () => {
	await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
	await waitFor(() => js(`return !!window.__svelte`));
	// 直接在 IndexedDB 放 5 份草稿（跟 src/lib/file/draft.ts 存的一樣），重新整理
	await js(`const c = await import('/src/lib/core/index.ts');
		const db = await new Promise((r, j) => { const q = indexedDB.open('cheer-editor', 1);
			q.onupgradeneeded = () => q.result.createObjectStore('draft'); q.onsuccess = () => r(q.result); q.onerror = () => j(q.error); });
		const tx = db.transaction('draft', 'readwrite');
		tx.objectStore('draft').clear();
		for (let i = 0; i < 5; i++) {
			const flow = c.createFlow({ name: '第' + i + '支'.repeat(36), field: { strips: 9, layout: 'vertical' } }).flow;
			tx.objectStore('draft').put({ bytes: c.writeFlowFile(flow, {}), savedAt: Date.now() - i * 60000 }, 'layout-' + i);
		}
		await new Promise((r) => (tx.oncomplete = r));
		db.close();`);
	const bad = [];
	for (const [w, h] of [[1440, 900], [390, 844]]) {
		await setViewport(w, h);
		await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
		await waitFor(() => js(`return !!window.__svelte && document.querySelectorAll('.recent li').length === 5`), 30).catch(() => {});
		const r = await js(`const seen = (el) => { if (!el) return '沒有';
				el.scrollIntoView({ block: 'nearest' });
				const b = el.getBoundingClientRect(); const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
				return b.top >= 0 && b.bottom <= innerHeight && !!top && el.contains(top) ? '好' : '看不到或點不到'; };
			const create = [...document.querySelectorAll('.home button')].find((b) => b.textContent.trim() === '建立');
			const li = document.querySelector('.recent li');
			const gap = li ? li.querySelector('.recent-drop').getBoundingClientRect().left - li.querySelector('.recent-open').getBoundingClientRect().right : -1;
			const open = document.querySelector('.home-open label.open');
			const openBox = open.getBoundingClientRect();
			const column = document.querySelector('.start').getBoundingClientRect();
			// 窄的時候：開啟流程檔不用捲就看得到（先看位置，seen 會捲過去）、跟整欄一樣寬
			const openFirstScreen = openBox.bottom <= innerHeight;
			return { 寬: ${w}, 建立: create ? seen(create) : '沒有', 開啟流程檔: seen(open),
				開啟在第一個畫面: openFirstScreen, 開啟整欄寬: openBox.width >= column.width - 2,
				最近的流程: document.querySelectorAll('.recent li').length, 丟掉離打開: Math.round(gap),
				溢出: document.scrollingElement.scrollWidth > innerWidth ? [...document.querySelectorAll('.home *')].filter((el) => el.getBoundingClientRect().right > innerWidth + 1).map((el) => el.outerHTML.slice(0, 50)).slice(0, 4) : false };`);
		const narrowOk = w < 1024 ? r.建立 === '沒有' && r.開啟在第一個畫面 && r.開啟整欄寬 : r.建立 === '好';
		if (!narrowOk || r.開啟流程檔 !== '好' || r.最近的流程 !== 5 || r.丟掉離打開 < 12 || r.溢出) bad.push(r);
	}
	await js(`await new Promise((r) => { const q = indexedDB.deleteDatabase('cheer-editor'); q.onsuccess = q.onerror = q.onblocked = r; });`);
	return { ok: bad.length === 0, value: bad };
});

await check('首頁沒登入（電腦、手機）：右上角「使用說明」「登入」點得到，不蓋到標題和說明', async () => {
	const bad = [];
	for (const [w, h] of [[1440, 900], [390, 844]]) {
		await setViewport(w, h);
		await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
		// vite dev 沒有伺服器：/api/me 回 404，當作沒登入
		await waitFor(() => js(`return !!window.__svelte && [...document.querySelectorAll('.home-top a')].some((a) => a.textContent.trim() === '登入')`), 30).catch(() => {});
		const r = await js(`const links = [...document.querySelectorAll('.home-top a')];
			const hit = (el) => { const b = el.getBoundingClientRect(); const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return !!top && el.contains(top); };
			const box = document.querySelector('.home-top').getBoundingClientRect();
			const covered = [...document.querySelectorAll('.intro h1, .intro p, .intro svg')].filter((el) => { const b = el.getBoundingClientRect();
				return b.left < box.right && b.right > box.left && b.top < box.bottom && b.bottom > box.top; }).map((el) => el.tagName);
			return { 寬: ${w}, 鈕: links.map((a) => a.textContent.trim() + (hit(a) ? '' : '（點不到）')), 蓋到: covered };`);
		if (r.鈕.join() !== '使用說明,登入' || r.蓋到.length) bad.push(r);
	}
	return { ok: bad.length === 0, value: bad };
});

await check('首頁登入後：電腦、iPad 兩欄（清單在左、新建在右），手機一欄（清單在上、新建在下），「分享給我的」名字很長也不溢出', async () => {
	const bad = [];
	fakeApi = {
		'/api/me': { email: 'lin@example.com', name: '林教練', isAdmin: true },
		'/api/flows': { mine: [
			{ id: 'c1', name: '校慶表演'.repeat(8), updatedAt: '2026-11-06T07:20:00.000Z' },
			{ id: 'c2', name: '全國賽', updatedAt: '2026-11-05T01:03:00.000Z' }
		], shared: [
			{ id: 'c3', name: '隊內練習'.repeat(8), updatedAt: '2026-11-04T01:03:00.000Z', ownerName: '王教練', ownerDisabled: false, role: 'recorder' }
		] }
	};
	await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/*' }] });
	for (const [w, h, cols] of [[1440, 900, 2], [1024, 768, 2], [768, 1024, 2], [390, 844, 1]]) {
		await setViewport(w, h);
		await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
		await waitFor(() => js(`return !!window.__svelte && document.querySelectorAll('.cloud-list li').length === 3`), 30).catch(() => {});
		const r = await js(`const box = (s) => document.querySelector(s)?.getBoundingClientRect();
			const lists = box('.home-lists'), start = box('.home.signed-in .start');
			if (!lists || !start) return { 寬: ${w}, 沒有兩塊: true };
			const side = Math.abs(lists.top - start.top) < 2 && lists.right <= start.left;
			const stacked = lists.bottom <= start.top;
			return { 寬: ${w}, 欄: side ? 2 : stacked ? 1 : 0, 雲端: document.querySelectorAll('.cloud-list li').length,
				溢出: document.scrollingElement.scrollWidth > innerWidth };`);
		if (r.欄 !== cols || r.雲端 !== 3 || r.溢出) bad.push(r);
	}
	await send('Fetch.disable');
	fakeApi = null;
	return { ok: bad.length === 0, value: bad };
});

await check('登入後打開本機流程（1024–1440 寬）：上方列多「這台」「傳上雲端」也放得下，按鈕不疊、不出畫面，名字還看得到（#259）', async () => {
	const bad = [];
	fakeApi = { '/api/me': { email: 'lin@example.com', name: '林教練', isAdmin: true }, '/api/flows': { mine: [], shared: [] } };
	await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/*' }] });
	for (const [w, h] of [[1024, 768], [1280, 800], [1440, 900]]) {
		await setViewport(w, h);
		await openSample();
		await waitFor(() => js(`return [...document.querySelectorAll('.topbar button')].some((b) => b.textContent.includes('傳上雲端'))`), 30).catch(() => {});
		const r = await js(`const bar = document.querySelector('.topbar');
			const buttons = [...bar.querySelectorAll('.actions > button, .actions > label, .actions > div')].map((b) => b.getBoundingClientRect());
			const overlap = buttons.some((a, i) => buttons.slice(i + 1).some((b) => a.right > b.left + 1 && b.right > a.left + 1 && a.bottom > b.top + 1 && b.bottom > a.top + 1));
			const up = [...bar.querySelectorAll('button')].find((b) => b.textContent.includes('傳上雲端'));
			return { 寬: ${w}, 有傳上雲端: !!up, 有這台: !!bar.querySelector('.here-tag'),
				出畫面: buttons.some((b) => b.right > innerWidth + 0.5), 疊: overlap,
				名字寬: Math.round(bar.querySelector('.title b').getBoundingClientRect().width),
				溢出: document.scrollingElement.scrollWidth > innerWidth };`);
		if (!r.有傳上雲端 || !r.有這台 || r.出畫面 || r.疊 || r.溢出 || r.名字寬 < 40) bad.push(r);
	}
	await send('Fetch.disable');
	fakeApi = null;
	return { ok: bad.length === 0, value: bad };
});

await check('擁有者打開雲端流程（1024–1440 寬）：上方列（首頁、誰開著、分享）放得下，按鈕不疊、不出畫面，名字還看得到；「下載成流程檔」在選單裡（#259）', async () => {
	const bad = [];
	// 範例流程用流程核心（vite dev 送得出它的原始碼）升到現在的版本，當作雲端上的那支
	await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
	await waitFor(() => js(`return !!window.__svelte`));
	const flow = await js(`const core = await import('/src/lib/core/index.ts');
		const bytes = Uint8Array.from(atob('${readFileSync(SAMPLE).toString('base64')}'), (c) => c.charCodeAt(0));
		const r = core.readFlowFile(bytes); if (r.kind !== 'ok') throw new Error('讀不出範例 ' + bytes.length + ' ' + r.message); return r.flow;`);
	const at = '2026-11-06T07:20:00.000Z';
	fakeApi = {
		'/api/me': { email: 'lin@example.com', name: '林教練', isAdmin: true },
		'/api/flows': { mine: [{ id: 'c1', name: flow.name, updatedAt: at }], shared: [] },
		'/api/flows/c1': { id: 'c1', flow, step: 0, updatedAt: at, role: 'owner', records: [] }
	};
	await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/*' }] });
	for (const [w, h] of [[1024, 768], [1280, 800], [1440, 900]]) {
		await setViewport(w, h);
		await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
		await waitFor(() => js(`const b = document.querySelector('.cloud-list button'); if (b) b.click(); return !!b;`), 30).catch(() => {});
		await waitFor(() => js(`return [...document.querySelectorAll('.topbar button')].some((b) => b.textContent.includes('分享'))`), 30).catch(() => {});
		const r = await js(`const bar = document.querySelector('.topbar');
			if (!bar) return { 寬: ${w}, 沒打開: true };
			const buttons = [...bar.querySelectorAll('.actions > button, .actions > ul, .actions > div')].map((b) => b.getBoundingClientRect());
			const overlap = buttons.some((a, i) => buttons.slice(i + 1).some((b) => a.right > b.left + 1 && b.right > a.left + 1 && a.bottom > b.top + 1 && b.bottom > a.top + 1));
			const menu = bar.querySelector('button.menu'); menu?.click(); await new Promise((r) => setTimeout(r, 100));
			const 選單有下載 = [...document.querySelectorAll('.menu-pop button')].some((b) => b.textContent.includes('下載成流程檔'));
			menu?.click();
			return { 寬: ${w}, 有分享: [...bar.querySelectorAll('button')].some((b) => b.textContent.includes('分享')), 選單有下載,
				出畫面: buttons.some((b) => b.right > innerWidth + 0.5), 疊: overlap,
				名字寬: Math.round(bar.querySelector('.title b').getBoundingClientRect().width),
				溢出: document.scrollingElement.scrollWidth > innerWidth };`);
		if (!r.有分享 || !r.選單有下載 || r.出畫面 || r.疊 || r.溢出 || !(r.名字寬 >= 40)) bad.push(r);
	}
	await send('Fetch.disable');
	fakeApi = null;
	return { ok: bad.length === 0, value: bad };
});

// ---------- 窄螢幕（寬不到 1024 或高不到 600，ADR 0005 的 2026-11 更新） ----------

/** 觸控螢幕（手機、iPad）：pointer: coarse，點下去是手指。 */
async function setTouchViewport(width, height) {
	await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
	await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
	await sleep(400);
}
async function clearTouch() {
	await send('Emulation.setTouchEmulationEnabled', { enabled: false });
}
/** 手指點一下。 */
const tap = async (x, y) => {
	await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
	await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	await sleep(300);
};
/** 手指很快點兩下（兩下中間不到 300 毫秒）。 */
const doubleTap = async (x, y) => {
	for (let i = 0; i < 2; i++) {
		await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
		await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await sleep(60);
	}
	await sleep(300);
};
/** 一根手指從 a 拖到 b。 */
const swipe = async (a, b) => {
	await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a.x, y: a.y }] });
	for (let i = 1; i <= 5; i++)
		await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: a.x + ((b.x - a.x) * i) / 5, y: a.y + ((b.y - a.y) * i) / 5 }] });
	await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	await sleep(300);
};
/** 兩根手指以 c 為中心，從相距 from px 張開（或捏合）到 to px。 */
const pinch = async (c, from, to) => {
	const points = (d) => [{ x: c.x - d / 2, y: c.y, id: 0 }, { x: c.x + d / 2, y: c.y, id: 1 }];
	await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(from) });
	for (let i = 1; i <= 5; i++) await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(from + ((to - from) * i) / 5) });
	await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	await sleep(300);
};
/** 手機：手指點上方列的「選單」，再點裡面寫著 text 的那一項。那一項沒有、被蓋住、在畫面外就不點，回 false。 */
async function tapFromMenu(text) {
	const menu = await rectOf('.topbar .menu');
	await tap(menu.x, menu.y);
	const item = await js(`const b = ${menuItem(text)};
		if (!b) return null;
		const r = b.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
		return { x: r.left + r.width / 2, y: r.top + r.height / 2, self: !!t && b.contains(t) && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth };`);
	if (!item?.self) return false;
	await tap(item.x, item.y);
	return true;
}
/** 頁面有沒有橫向捲軸、有沒有東西跑出畫面右邊（看得到的元素）。 */
const overflow = () =>
	js(`const out = [...document.querySelectorAll('body *')].filter((el) => {
			const r = el.getBoundingClientRect();
			return r.width && r.height && el.checkVisibility() && (r.right > innerWidth + 1 || r.left < -1);
		}).map((el) => el.outerHTML.slice(0, 60));
		return { 頁寬: document.scrollingElement.scrollWidth, 畫面寬: innerWidth, 跑出去的: out.slice(0, 5) };`);
const noOverflow = (o) => o.頁寬 <= o.畫面寬 && o.跑出去的.length === 0;
/**
 * 手機的檢視畫面（#175）：上面場地、中間播放鈕、下面前後八拍（橫拿時場地在左），都在畫面裡；
 * 播放鈕和「我」整顆在畫面裡、中心點是它自己；上方列每顆按鈕點到的是它自己；沒有「編輯｜檢視」切換。
 */
const phoneView = () =>
	js(`const view = document.querySelector('.phone-view');
		if (!view || !view.checkVisibility()) return { ok: false, value: '沒有手機的檢視畫面' };
		const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height) }; };
		const hit = (el) => { const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			return !!t && el.contains(t) && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; };
		const field = box(view.querySelector('.phone-field svg.field'));
		const play = view.querySelector('.transport .play');
		// 前後八拍那一格自己捲（.phone-eights）：那一格整個在畫面裡、這個八拍整列在那一格裡；下一個八拍在小手機上捲一下才看全
		const row = box(view.querySelector('.phone-eights'));
		const now = box(view.querySelector('.now-eight .slot.now'));
		const v = { 場地: field, 播放鈕點得到: hit(play), 我點得到: hit(view.querySelector('#me-pick')), 前後八拍: row, 這個八拍: now,
			有編輯開關: !!document.querySelector('.topbar .mode'), 畫面高: innerHeight };
		// 直拿：場地在播放鈕上面；橫拿：場地在左邊
		const f = view.querySelector('.phone-field svg.field').getBoundingClientRect(), p = play.getBoundingClientRect();
		const nowFits = !now || (now.top >= row.top - 1 && now.bottom <= row.bottom + 1);
		const inOrder = field.h >= 120 && (f.bottom <= p.top + 1 || f.right <= p.left + 1) && row.h > 0 && row.bottom <= innerHeight + 1 && nowFits;
		return { ok: inOrder && v.播放鈕點得到 && v.我點得到 && !v.有編輯開關, value: v };`);

/** 手機的檢視畫面最下面那行「為什麼不能編」的字（#164）；看不到是 null。 */
const viewOnlyWhy = () =>
	js(`const p = document.querySelector('.phone-view .phone-why');
		if (!p || !p.checkVisibility()) return null;
		const r = p.getBoundingClientRect();
		return r.bottom <= innerHeight + 1 && r.top >= 0 ? p.textContent.trim() : '（在畫面外）' + p.textContent.trim();`);

await check('768×1024（觸控，直拿的 iPad）：檢視畫面寫「請轉成橫的」，不寫太窄', async () => {
	await setTouchViewport(768, 1024);
	await openPracticeFlow();
	const why = await viewOnlyWhy();
	await clearTouch();
	return { ok: !!why && why.includes('請轉成橫的') && !why.includes('太窄'), value: why };
});

await check('1440×500（矮的桌面視窗）：檢視畫面寫「太矮」，不寫太窄', async () => {
	await setViewport(1440, 500);
	await openPracticeFlow();
	const why = await viewOnlyWhy();
	return { ok: !!why && why.includes('太矮') && !why.includes('太窄') && !why.startsWith('（'), value: why };
});

await check('768×1024 的桌面視窗算窄：編排是手機的檢視畫面，不是一個很小的場地', async () => {
	await setViewport(768, 1024);
	await openSample();
	return phoneView();
});

for (const [w, h] of [[320, 640], [390, 844]]) {
	// 手機的版面寬會跟著撐寬的內容變大（innerWidth 也跟著變），所以跟設定的螢幕寬比
	await check(`${w}×${h}（觸控）：手機的檢視畫面不把頁面撐寬（不能往右拖）`, async () => {
		await setTouchViewport(w, h);
		await openSample();
		const phone = await phoneView();
		if (!phone.ok) return phone;
		const v = await js(`return { 頁寬: document.scrollingElement.scrollWidth, 版面寬: innerWidth }`);
		return { ok: v.頁寬 <= w && v.版面寬 <= w, value: { 螢幕寬: w, ...v } };
	});
}

for (const [w, h] of [[390, 844], [820, 1180], [1024, 1366]]) {
	await check(`${w}×${h}（觸控）：開檔直接是檢視畫面（不溢出、播放鈕和上方列點得到）；切到「練習」能記一次，不溢出`, async () => {
		await setTouchViewport(w, h);
		await openPracticeFlow();
		const phone = await phoneView();
		const hits = await topbarHits();
		const o0 = await overflow();
		if (!phone.ok || hits.length || !noOverflow(o0)) return { ok: false, value: { 檢視畫面: phone.value, 上方列點錯的: hits, ...o0 } };
		const go = await js(`const b = [...document.querySelectorAll('.topbar .view button')].find((b) => b.textContent.trim() === '練習');
			const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`);
		await tap(go.x, go.y);
		const inPractice = await js(`return !!document.querySelector('.practice-host') && !document.querySelector('.phone-view')`);
		if (!inPractice) return { ok: false, value: '按了「練習」沒有進練習' };
		// 左邊清單挑第一個有卡的動作，第一張卡的第一個環節點「失敗」，再按「存這一次」：存成一次
		const picked = await js(`${PICKS}
			for (const pick of PICKS) {
				pick();
				await new Promise((r) => setTimeout(r, 100));
				if (document.querySelector('.card button[aria-label$="失敗"]')) return true;
			}
			return false;`);
		if (!picked) return { ok: false, value: '範例流程沒有可以記的動作' };
		const before = await js(`return document.querySelectorAll('.card .day li').length`);
		const mark = await js(`const b = document.querySelector('.card button[aria-label$="失敗"]');
			b.scrollIntoView({ block: 'center' });
			const r = b.getBoundingClientRect();
			const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			return { x: r.left + r.width / 2, y: r.top + r.height / 2, self: !!top && b.contains(top), top: top ? top.outerHTML.slice(0, 60) : null };`);
		if (!mark.self) return { ok: false, value: { 記號按鈕被蓋住: mark.top } };
		await tap(mark.x, mark.y);
		const save = await js(`const b = document.querySelector('.card .save');
			b.scrollIntoView({ block: 'center' });
			const r = b.getBoundingClientRect();
			const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			return { x: r.left + r.width / 2, y: r.top + r.height / 2, self: !!top && b.contains(top), top: top ? top.outerHTML.slice(0, 60) : null };`);
		if (!save.self) return { ok: false, value: { 存這一次被蓋住: save.top } };
		await tap(save.x, save.y);
		const after = await js(`return document.querySelectorAll('.card .day li').length`);
		const o = await overflow();
		return { ok: after === before + 1 && noOverflow(o), value: { 記了幾次: `${before} → ${after}`, ...o } };
	});
}

await check('390×844（觸控）練習記錄頁有 12 個動作：選動作是下拉選單，卡片不被動作清單擠到畫面外；選最後一個動作捲到它的卡片', async () => {
	await setTouchViewport(390, 844);
	await openPracticeFlow(`flow = core.updateSegment(flow, 's1', { eights: 16, lastBeats: 8 }).flow;
		for (let i = 1; i < 12; i++) {
			const r = core.addAction(flow, { segmentId: 's1', category: 'jump', name: '跳' + i, start: 16 * i, length: 16, note: '', members: [{ memberId: 'm1', role: null }] });
			flow = core.addPhase(r.flow, r.id, { kind: 'jump', name: '', beats: { at: 0, len: 16 } }).flow;
		}`);
	await js(`[...document.querySelectorAll('.topbar .view button')].find((b) => b.textContent.trim() === '練習').click()`);
	await sleep(300);
	const top = () => js(`const c = document.querySelector('.card'); return c ? Math.round(c.getBoundingClientRect().top) : null;`);
	const first = await top();
	const select = await js(`const s = document.querySelector('.record .pick select'); return s ? s.options.length : 0;`);
	if (select !== 12) return { ok: false, value: { 下拉選單的動作: select, 第一張卡的上緣: first } };
	await js(`const s = document.querySelector('.record .pick select'); s.value = s.options[11].value; s.dispatchEvent(new Event('change', { bubbles: true }));`);
	await sleep(800);
	const last = await top();
	const name = await js(`return document.querySelector('.card').getAttribute('aria-label')`);
	const inView = (y) => y !== null && y >= 0 && y < 844 - 100;
	return { ok: inView(first) && inView(last) && name === '小美', value: { 第一張卡的上緣: first, 選了跳11後: last, 卡: name } };
});
// 回首頁不問（#407，U10）：記的留在草稿，首頁最近的流程寫「還沒存」。「還沒存」對話框在手機上還會出現的是選單的「開啟」選了別的檔
await check('390×844（觸控）：有未存的修改（練習記了一次）從選單「開啟」別的檔，「還沒存」對話框按鈕點得到；按「回首頁」不問，最近的流程寫「還沒存」', async () => {
	await setTouchViewport(390, 844);
	await openPracticeFlow();
	await js(`[...document.querySelectorAll('.topbar .view button')].find((b) => b.textContent.trim() === '練習').click()`);
	await sleep(300);
	const recorded = await recordOnce();
	await js(`[...document.querySelectorAll('.topbar .view button')].find((b) => b.textContent.trim() === '編排').click()`);
	await sleep(300);
	// 選單的「開啟」選了別的檔（選檔欄位直接放檔，跟 openPracticeFlow 一樣）
	await js(`const { libSample } = await import('/src/lib/test-flows.ts');
		const { writeFlowFile } = await import('/src/lib/core/index.ts');
		const input = document.querySelector('.topbar input.menu-file');
		const dt = new DataTransfer();
		dt.items.add(new File([writeFlowFile(libSample(), {})], '別支.zip', { type: 'application/zip' }));
		input.files = dt.files;
		input.dispatchEvent(new Event('change', { bubbles: true }));`);
	await waitFor(() => js(`return !!document.querySelector('.discard-box')`), 20).catch(() => {});
	const res = await js(`const box = document.querySelector('.discard-box');
		if (!box) return { 打開了: false };
		const buttons = [...box.querySelectorAll('button')].map((b) => {
			const r = b.getBoundingClientRect();
			const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			return { 名字: b.textContent.trim(), 點得到: !!top && b.contains(top), 在畫面裡: r.left >= 0 && r.right <= innerWidth };
		});
		return { 打開了: true, buttons };`);
	// 取消：留在這支，再按「回首頁」
	await js(`[...document.querySelectorAll('.discard-box button')].find((b) => b.textContent.trim() === '取消')?.click()`);
	await sleep(300);
	const canceled = await js(`return !document.querySelector('.discard-box') && !!document.querySelector('.phone-view')`);
	if (!(await tapFromMenu('回首頁'))) return { ok: false, value: '選單裡的「回首頁」點不到' };
	await waitFor(() => js(`return !!document.querySelector('.recent li') || !!document.querySelector('.discard-box')`), 20).catch(() => {});
	const home = await js(`const { libSample } = await import('/src/lib/test-flows.ts');
		const name = libSample().name;
		const li = [...document.querySelectorAll('.recent li')].find((l) => l.querySelector('.recent-name')?.textContent.trim() === name);
		return { 問了: !!document.querySelector('.discard-box'), 最近的流程: li ? li.querySelector('.recent-meta').textContent.trim() : null };`);
	const ok = recorded && res.打開了 && res.buttons.length === 3 && res.buttons.every((b) => b.點得到 && b.在畫面裡) && canceled && !home.問了 && !!home.最近的流程?.includes('還沒存');
	return { ok, value: { 記了一次: recorded, 開啟別的檔: res, 取消後留著: canceled, 回首頁: home } };
});
await check('390×844（觸控）檢視畫面：點播放鈕，播放頭會走', async () => {
	await setTouchViewport(390, 844);
	await openPracticeFlow();
	const at = () => js(`return document.querySelector('.phone-view .board .clock').textContent`);
	const before = await at();
	const play = await js(`const r = document.querySelector('.phone-view .transport .play').getBoundingClientRect();
		return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`);
	await tap(play.x, play.y);
	await sleep(1200);
	const after = await at();
	await js(`document.querySelector('.phone-view .transport .play').click()`);
	return { ok: before !== after, value: { 播放前: before, 播放後: after } };
});

await check('390×844（觸控）檢視畫面：播放前後播放鈕位置不變，第二下點同一個地方是暫停（#210）', async () => {
	await setTouchViewport(390, 844);
	await openSample();
	const btn = () => js(`const r = document.querySelector('.phone-view .transport .play').getBoundingClientRect();
		return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };`);
	const before = await btn();
	await tap(before.x, before.y);
	// 播著的時候每隔一下量一次：前後八拍換列、時鐘變長都不能讓它跳（範例流程 9 秒，量 6 秒，還在播）
	const seen = [];
	for (let i = 0; i < 12; i++) { await sleep(500); seen.push(await btn()); }
	const moved = seen.filter((p) => p.x !== before.x || p.y !== before.y);
	await tap(before.x, before.y);
	const paused = await js(`return document.querySelector('.phone-view .transport .play').getAttribute('aria-label') === '播放'`);
	if (!paused) await js(`document.querySelector('.phone-view .transport .play').click()`);
	return { ok: moved.length === 0 && paused, value: { 播放前: before, 跳到: moved.slice(0, 3), 第二下暫停了: paused } };
});

for (const [w, h] of [[320, 640], [390, 844], [844, 390]]) {
	await check(`${w}×${h}（觸控）手機跳時間：上一個／下一個八拍、「⋯」裡的回開頭點得到、點了會跳；點時間打字的欄位在畫面裡、不溢出（#228）`, async () => {
		await setTouchViewport(w, h);
		await openSample();
		const spot = (sel) => js(`const el = document.querySelector('${sel}');
			if (!el) return null;
			const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			return { x: r.left + r.width / 2, y: r.top + r.height / 2, h: Math.round(r.height),
				self: !!t && el.contains(t) && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth };`);
		const at = () => js(`return document.querySelector('.phone-view .pos')?.textContent ?? null`);
		const names = ['上一個八拍', '下一個八拍', '更多播放選項'];
		const buttons = {};
		for (const n of names) buttons[n] = await spot(`.phone-view .transport > button[aria-label="${n}"]`);
		if (!names.every((n) => buttons[n]?.self && buttons[n].h >= 40)) return { ok: false, value: { 按鈕: buttons } };
		const start = await at();
		await tap(buttons['下一個八拍'].x, buttons['下一個八拍'].y);
		const next = await at();
		// 「回開頭」收在「⋯」裡：點開、點它，小窗收起來
		await tap(buttons['更多播放選項'].x, buttons['更多播放選項'].y);
		buttons['回開頭'] = await spot('.more-pop button[aria-label="回開頭"]');
		if (!buttons['回開頭']?.self || buttons['回開頭'].h < 40) return { ok: false, value: { 按鈕: buttons } };
		await tap(buttons['回開頭'].x, buttons['回開頭'].y);
		const back = await at();
		if (await js(`return !!document.querySelector('.more-pop')`)) return { ok: false, value: '點了「回開頭」，「⋯」小窗沒收起來' };
		const board = await spot('.phone-view button.board');
		if (!board?.self) return { ok: false, value: { 時間點不到: board } };
		await tap(board.x, board.y);
		const box = await spot('.phone-view .jump-to input');
		const o = await overflow();
		await js(`document.activeElement?.blur()`);
		await sleep(200);
		const jumped = next !== start && back === start;
		return { ok: jumped && !!box?.self && noOverflow(o), value: { 開頭: start, 下一個八拍: next, 回開頭: back, 打字的欄位: box, ...o } };
	});
}

await check('844×390（手機橫拿）：檢視畫面和練習畫面都不溢出、播放鈕點得到', async () => {
	await setTouchViewport(844, 390);
	await openSample();
	const phone = await phoneView();
	const edit = await overflow();
	await js(`[...document.querySelectorAll('.topbar .view button')].find((b) => b.textContent.trim() === '練習').click()`);
	await sleep(300);
	const practice = await overflow();
	return { ok: phone.ok && noOverflow(edit) && noOverflow(practice), value: { 檢視畫面: phone.value, 編排: edit, 練習: practice } };
});

// ---------- 手機的檢視畫面：上方列、播放列各一排，場地畫大；放大場地；點場上的人看是誰；選了「我」別人畫淡 ----------

/** host 裡的場地：一公尺畫成幾 px、畫的範圍（公尺：左、上、寬、高）、圓點直徑（px）。 */
const fieldNow = (host) =>
	js(`const svg = document.querySelector('${host} svg.field');
		const vb = svg.viewBox.baseVal, r = svg.getBoundingClientRect();
		const dot = svg.querySelector('g.dot :is(circle, rect):is(.base, .top)');
		return { 一公尺幾px: Math.round(Math.min(r.width / vb.width, r.height / vb.height) * 100) / 100,
			範圍: [vb.x, vb.y, vb.width, vb.height].map((n) => Math.round(n * 100) / 100),
			圓點直徑: dot ? Math.round(dot.getBoundingClientRect().height * 10) / 10 : null };`);
/** host 裡的場地上，公尺座標 (x, y) 在畫面上的哪一點。 */
const fieldPoint = (host, x, y) => js(`const m = document.querySelector('${host} svg.field').getScreenCTM(); return { x: m.e + ${x} * m.a, y: m.f + ${y} * m.d };`);
/** host 裡的場地上兩個人的圓心在畫面上隔幾 px。 */
const dotsApart = (host, a, b) =>
	js(`const c = (id) => { const r = document.querySelector('${host} [data-member-id="' + id + '"] :is(circle, rect):is(.base, .top)').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
		const [p, q] = [c('${a}'), c('${b}')];
		return Math.round(Math.hypot(p[0] - q[0], p[1] - q[1]) * 10) / 10;`);
/** 「整個場地」鈕（放大了才有）：中心點、點不點得到；沒有是 null。 */
const fitSpot = (host) =>
	js(`const b = document.querySelector('${host} button.fit');
		if (!b) return null;
		const r = b.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
		return { x: r.left + r.width / 2, y: r.top + r.height / 2, h: Math.round(r.height), left: r.left,
			self: !!t && b.contains(t) && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth };`);
/** 下面那一行的字（rectOf）和右下角的鈕（fitSpot）不疊：在鈕的左邊，或在鈕的下面（#416 起字在場地下面那一行）。 */
const apart = (corner, button) => corner.right <= button.left || corner.top >= button.y + button.h / 2;
/** 四個人的位置：小A、小B 左右隔 0.9 公尺（技巧的兩個底層大概這麼近），場地正中心沒有人。 */
const NEAR_BASES = `flow = core.setPositions(flow, flow.formations[0].id, { m1: [-4, -3], m2: [-0.45, 2], m3: [0.45, 2], m4: [4, -3] }).flow;`;

// 390×664 是 iPhone 用 Safari 開（網址列佔掉一塊），390×844 是加到主畫面全螢幕開
for (const [w, h, least] of [[320, 640, null], [360, 640, null], [375, 667, null], [390, 664, 13], [390, 844, 18.5]]) {
	await check(`${w}×${h}（觸控）手機的檢視畫面：上方列一排（只有選單、名字、「編排｜練習」）、播放列一排，每顆點得到${least ? `；場地一公尺至少畫 ${least} px` : ''}`, async () => {
		await setTouchViewport(w, h);
		await openSample();
		const phone = await phoneView();
		if (!phone.ok) return phone;
		const rows = await js(`const seen = (sel) => [...document.querySelectorAll(sel)].filter((el) => el.checkVisibility());
			const mids = (sel) => seen(sel).map((el) => { const r = el.getBoundingClientRect(); return Math.round(r.top + r.height / 2); });
			const hit = (el) => { const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
				return !!t && el.contains(t) && r.left >= 0 && r.right <= innerWidth; };
			return { 上方列每個的中線: mids('.topbar .menu, .topbar .title b, .topbar .view'), 上方列有: seen('.topbar :is(button, a)').map((el) => el.textContent.trim()),
				播放列每個的中線: mids('.phone-view .transport > *'),
				時間框被切掉: ((b) => b.scrollWidth > b.clientWidth)(document.querySelector('.phone-view .transport .board')),
				播放列點不到的: seen('.phone-view .transport > :is(button, select)').filter((el) => !hit(el)).map((el) => el.getAttribute('aria-label')),
				名字寬: Math.round(document.querySelector('.topbar .title b').getBoundingClientRect().width) };`);
		const oneRow = (ys) => ys.length > 0 && Math.max(...ys) - Math.min(...ys) <= 2;
		const hits = await topbarHits();
		const field = await fieldNow('.phone-field');
		const o = await overflow();
		const ok = oneRow(rows.上方列每個的中線) && rows.上方列有.join() === '選單,編排,練習' && rows.名字寬 > 0 && hits.length === 0
			&& oneRow(rows.播放列每個的中線) && rows.播放列每個的中線.length === 6 && rows.播放列點不到的.length === 0 && !rows.時間框被切掉
			&& noOverflow(o) && (!least || field.一公尺幾px >= least);
		return { ok, value: { ...rows, 上方列點錯的: hits, ...field, ...o } };
	});
}

// #329：320px 的手機，時間框最寬的時候（兩位數的八拍）和打字跳時間時，播放列照樣一排；大字的八拍和時鐘不被切掉
await check('320×640（觸控）手機的播放列：停在「12-8」、打字跳時間時都還是一排，大字的八拍和時鐘整個看得到', async () => {
	await setTouchViewport(320, 640);
	await openPracticeFlow(`flow = core.updateSegment(flow, 's1', { eights: 20, lastBeats: 8 }).flow;`);
	const bar = () => js(`const bar = document.querySelector('.phone-view .transport');
		const mids = [...bar.children].filter((el) => el.checkVisibility()).map((el) => { const r = el.getBoundingClientRect(); return Math.round(r.top + r.height / 2); });
		const b = bar.querySelector('.board'), at = bar.querySelector('.pos-at');
		const br = b?.getBoundingClientRect(), ar = at?.getBoundingClientRect();
		return { 寫: b?.textContent.trim() ?? '（打字中）', 一排: Math.max(...mids) - Math.min(...mids) <= 2,
			被切掉: !!b && (b.scrollWidth > b.clientWidth || (!!ar && (ar.right > br.right - 3 || ar.left < br.left))) };`);
	const jump = async (text) => {
		await js(`document.querySelector('.phone-view button.board').click()`);
		await sleep(200);
		const typing = await bar();
		await js(`const i = document.querySelector('.phone-view .jump-to input'); i.value = '${text}';
			i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));`);
		await sleep(300);
		return [typing, await bar()];
	};
	const seen = await jump('12-8');
	return { ok: seen.every((v) => v.一排 && !v.被切掉) && seen[1].寫.includes('12-8'), value: seen };
});

for (const [w, h] of [[390, 664], [320, 640], [844, 390]]) {
	await check(`${w}×${h}（觸控）手機的「選單」和播放列「⋯」的小窗：整個在畫面裡，裡面每一項點得到；選單的每一項、回開頭、節拍器、重複至少 40 px 高`, async () => {
		await setTouchViewport(w, h);
		await openSample();
		/** 小窗 sel 裡的 items：不在畫面裡、中心點不是它自己、big 的那幾種不到 40 px 高的列出來。 */
		const pop = (sel, items, big) =>
			js(`const pop = document.querySelector('${sel}');
				if (!pop) return null;
				const p = pop.getBoundingClientRect();
				const all = [...pop.querySelectorAll('${items}')];
				const bad = all.flatMap((el) => {
					const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
					const hit = !!t && el.contains(t) && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth;
					return hit && (!el.matches('${big}') || r.height >= 40) ? [] : [{ 哪個: (el.getAttribute('aria-label') || el.textContent).trim().slice(0, 10), 點得到: hit, 高: Math.round(r.height) }];
				});
				return { 幾項: all.length, 在畫面裡: p.top >= 0 && p.bottom <= innerHeight && p.left >= 0 && p.right <= innerWidth, 不合格: bad };`);
		const menu = await rectOf('.topbar .menu');
		await tap(menu.x, menu.y);
		const menuPop = await pop('.menu-pop', 'button, a', 'button, a');
		// 再點一下「選單」收起來
		await tap(menu.x, menu.y);
		const closed = await js(`return !document.querySelector('.menu-pop')`);
		const more = await rectOf('.phone-view .transport .more');
		await tap(more.x, more.y);
		const morePop = await pop('.more-pop', '.more-play > button, label.toggle, button.ab, .repeat-pause input, .repeat-count input, .repeat-infinite, .latency input, label.return-on-stop', '.more-play > button, label.toggle, button.ab');
		const fine = (p, n) => !!p && p.幾項 === n && p.在畫面裡 && p.不合格.length === 0;
		// 選單：開啟流程檔、回首頁、存檔、八拍表、使用說明；⋯：回開頭、節拍器、重複、A、B、✕、B 後停、重複次數、∞、延遲校正、停下來回到起播點
		return { ok: fine(menuPop, 5) && closed && fine(morePop, 11), value: { 選單: menuPop, 再點一下選單收起來: closed, '⋯': morePop } };
	});
}

await check('320 寬手機播放重複書籤：第 1 次與 B 倒數同時可見，回 A 顯示第 2 次，播滿自動停止', async () => {
	await setTouchViewport(320, 640);
	await openPracticeFlow(`flow = core.addBookmark(flow, '翻騰', { segmentId: 's1', at: 0 }, { segmentId: 's1', at: 10 }, { repeatCount: 2, repeatPauseSec: 2 }).flow;`);
	const mark = await rectOf('.phone-view .bookmarks .chip button');
	await tap(mark.x, mark.y);
	const play = await rectOf('.phone-view .play');
	await tap(play.x, play.y);
	await waitFor(() => js(`return !!document.querySelector('.phone-view #repeat-countdown')`), 40);
	const waiting = await js(`const count = document.querySelector('.phone-view .repeat-pass'), countdown = document.querySelector('.phone-view #repeat-countdown');
		const rect = el => { const text = document.createRange(); text.selectNodeContents(el); return text.getBoundingClientRect(); };
		const c = rect(count), d = rect(countdown), board = count.closest('.board').getBoundingClientRect();
		const fits = r => r.width > 0 && r.left >= board.left - 1 && r.right <= board.right + 1 && r.right <= innerWidth && r.top >= board.top - 1 && r.bottom <= board.bottom + 1;
		return { 次數: count.textContent, 倒數: countdown.textContent, 顯示完整: fits(c) && fits(d),
			次數上下緣: [c.top, c.bottom], 倒數上下緣: [d.top, d.bottom], 播放位置框上下緣: [board.top, board.bottom],
			沒有重疊: c.right <= d.left + 1 || d.right <= c.left + 1 || c.bottom <= d.top + 1 || d.bottom <= c.top + 1 };`);
	await waitFor(() => js(`return !document.querySelector('.phone-view #repeat-countdown') && /第\\s*2/.test(document.querySelector('.phone-view .repeat-pass')?.textContent)`), 30);
	await waitFor(() => js(`return !document.querySelector('.phone-view .play.on')`), 30);
	const clock = await js(`return document.querySelector('.phone-view .clock')?.textContent.trim()`);
	await clearTouch();
	return { ok: /第\s*1/.test(waiting.次數) && waiting.顯示完整 && waiting.沒有重疊 && /^0:02/.test(clock), value: { ...waiting, 停止位置: clock } };
});

await check('390×664（觸控）手機的檢視畫面放大場地：點兩下空白處放大兩倍，圓點還是 22 px，隔 0.9 公尺的兩個人不再疊在一起；放大後一根手指拖是移動畫面、兩根手指張開再放大，頁面不跟著動；右下角「整個場地」點得到、不蓋到左下角的字，點了回到整個場地', async () => {
	await setTouchViewport(390, 664);
	await openPracticeFlow(NEAR_BASES);
	const host = '.phone-field';
	const before = { ...(await fieldNow(host)), 兩人隔: await dotsApart(host, 'm2', 'm3'), 整個場地鈕: await fitSpot(host) };
	const blank = await fieldPoint(host, 0, 0);
	await doubleTap(blank.x, blank.y);
	const zoomed = { ...(await fieldNow(host)), 兩人隔: await dotsApart(host, 'm2', 'm3'), 整個場地鈕: await fitSpot(host) };
	const corner = await rectOf('.phone-field .formation-now');
	const mid = await rectOf('.phone-field svg.field');
	await swipe({ x: mid.x, y: mid.y }, { x: mid.x + 60, y: mid.y });
	const panned = await fieldNow(host);
	await pinch({ x: mid.x, y: mid.y }, 60, 150);
	const pinched = await fieldNow(host);
	const page = await js(`return { 捲動: [scrollX, scrollY], 頁面縮放: visualViewport.scale }`);
	const fit = await fitSpot(host);
	if (fit?.self) await tap(fit.x, fit.y);
	const after = { ...(await fieldNow(host)), 整個場地鈕: await fitSpot(host) };
	const near = (a, b, by = 0.05) => Math.abs(a - b) <= by;
	const ok = before.整個場地鈕 === null && before.兩人隔 < before.圓點直徑
		&& near(zoomed.範圍[2], before.範圍[2] / 2) && near(zoomed.圓點直徑, 22, 1) && zoomed.兩人隔 >= zoomed.圓點直徑
		&& !!zoomed.整個場地鈕?.self && zoomed.整個場地鈕.h >= 40 && apart(corner, zoomed.整個場地鈕)
		// 手指往右拖 60 px：畫面跟著手指走，看到的範圍往左移
		&& near(panned.範圍[2], zoomed.範圍[2]) && panned.範圍[0] < zoomed.範圍[0] - 1
		&& pinched.範圍[2] < panned.範圍[2] - 1 && near(pinched.圓點直徑, 22, 1)
		&& page.捲動.join() === '0,0' && page.頁面縮放 === 1
		&& !!fit?.self && after.整個場地鈕 === null && String(after.範圍) === String(before.範圍);
	return { ok, value: { 放大前: before, 點兩下後: zoomed, 左下角的字: corner, 拖了之後: panned, 張開之後: pinched, 頁面: page, 按整個場地後: after } };
});

for (const [w, h] of [[320, 640], [390, 664]]) {
	await check(`${w}×${h}（觸控）手機的檢視畫面「只看有人的地方」（#333）：沒放大時在右下角、點得到、不蓋到左下角的字和中間的「正面／裁判」；按了看到的範圍包住大家（四周留 1 公尺），換成「整個場地」，按了回到整個場地`, async () => {
		await setTouchViewport(w, h);
		// 小芳改成很長的名字：點她，左下角的字長到要換行
		await openPracticeFlow(NEAR_BASES + `flow = { ...flow, members: flow.members.map((m) => (m.id === 'm4' ? { ...m, name: '歐陽小芳芳芳芳芳芳芳芳' } : m)) };`);
		const host = '.phone-field';
		const spot = () =>
			js(`const b = document.querySelector('${host} button.people');
				if (!b) return null;
				const r = b.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
				return { x: r.left + r.width / 2, y: r.top + r.height / 2, h: Math.round(r.height), left: r.left,
					self: !!t && b.contains(t) && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth };`);
		const before = { ...(await fieldNow(host)), 只看有人的地方鈕: await spot(), 整個場地鈕: await fitSpot(host) };
		// 點小芳：左下角寫很長的「歐陽小芳…　技巧·Lib 上層」，也不蓋到這顆
		const m4 = await rectOf(`${host} [data-member-id="m4"] :is(circle, rect):is(.base, .top)`);
		await tap(m4.x, m4.y);
		const corner = await rectOf(`${host} .formation-now`);
		// 下面正中間的「正面／裁判」也不能蓋到（N52）
		const frontRight = await js(`return document.querySelector('${host} text.front').getBoundingClientRect().right`);
		const people = before.只看有人的地方鈕;
		if (people?.self) await tap(people.x, people.y);
		const fitted = { ...(await fieldNow(host)), 只看有人的地方鈕: await spot(), 整個場地鈕: await fitSpot(host) };
		const fit = fitted.整個場地鈕;
		if (fit?.self) await tap(fit.x, fit.y);
		const after = { ...(await fieldNow(host)), 只看有人的地方鈕: await spot() };
		// NEAR_BASES：x −4～4、y −3～2，四周留 1 公尺
		const [vx, vy, vw, vh] = fitted.範圍;
		const covers = vx <= -5 + 0.01 && vy <= -4 + 0.01 && vx + vw >= 5 - 0.01 && vy + vh >= 3 - 0.01;
		const ok = !!people?.self && people.h >= 40 && apart(corner, people) && frontRight <= people.left && before.整個場地鈕 === null
			&& covers && vw < before.範圍[2] - 1 && fitted.只看有人的地方鈕 === null && !!fit?.self
			&& String(after.範圍) === String(before.範圍) && !!after.只看有人的地方鈕;
		return { ok, value: { 沒放大: before, 左下角的字: corner, 正面裁判右緣: Math.round(frontRight), 按了之後: fitted, 按整個場地後: after } };
	});
}

await check('390×664（觸控）手機的檢視畫面：點場上的人，左下角寫他的名字和這個八拍做什麼，整塊在場地那一格裡；點空白處換回站位名稱；「我」選了人，別人畫淡、我不淡', async () => {
	await setTouchViewport(390, 664);
	await openPracticeFlow(NEAR_BASES);
	const corner = () =>
		js(`const p = document.querySelector('.phone-field .formation-now'), r = p.getBoundingClientRect(), f = document.querySelector('.phone-field').getBoundingClientRect();
			return { 字: p.textContent.trim(), 在場地那一格裡: r.left >= f.left && r.right <= f.right && r.top >= f.top && r.bottom <= f.bottom };`);
	const start = await corner();
	const dot = await rectOf('.phone-field [data-member-id="m4"] :is(circle, rect):is(.base, .top)');
	await tap(dot.x, dot.y);
	const who = await corner();
	const blank = await fieldPoint('.phone-field', 0, 0);
	await tap(blank.x, blank.y);
	const back = await corner();
	/** 每個人圓點底色多不透明，照 m1 到 m4 的順序。 */
	const solid = () =>
		js(`return ['m1', 'm2', 'm3', 'm4'].map((id) => Number(getComputedStyle(document.querySelector('.phone-field [data-member-id="' + id + '"] :is(circle, rect):is(.base, .top)')).fillOpacity));`);
	const pickMe = async (id) => {
		await js(`const s = document.querySelector('#me-pick'); s.value = '${id}'; s.dispatchEvent(new Event('change', { bubbles: true }));`);
		await sleep(300);
	};
	const plain = await solid();
	await pickMe('m1');
	const faded = await solid();
	// 「我」照流程名字記在這台：收掉，後面的檢查才不會一打開就標著小美
	await pickMe('');
	// 小芳（m4）在範例流程第 1 個八拍做技巧·Lib 的上層。小美（m1）、小芳在空中，底色本來就是 0.6；畫淡的是 0.4
	const ok = start.字 === '站位 1' && who.字 === '小芳　技巧·Lib 上層' && who.在場地那一格裡 && back.字 === '站位 1'
		&& String(plain) === '0.6,1,1,0.6' && String(faded) === '0.6,0.4,0.4,0.4';
	return { ok, value: { 一開始: start, 點了小芳: who, 點空白處: back, 還沒選我時每個人多不透明: plain, 選了我是小美之後: faded } };
});

// 進度條（#330）：手機在播放列上面、橫拿的 iPad 的檢視模式在場地下面。範例 4 個八拍：手指按住拖到最左邊，寫第幾個八拍的小框整個看得到、
// 沒被場地裡的字或上方列蓋住；再拖到 65% 放開，停在 4-1（離 3-1 遠）
for (const [w, h, host] of [[390, 664, '.phone-play'], [844, 390, '.phone-play'], [1180, 820, '.view-scrub']]) {
	await check(`${w}×${h}（觸控）${host === '.phone-play' ? '手機的檢視畫面' : '橫拿的 iPad 檢視模式'}的進度條：整條在畫面裡、點得到；拖的時候寫第幾個八拍的小框看得到；拖到 65% 放開，播放頭停在八拍開頭（4-1）`, async () => {
		await setTouchViewport(w, h);
		await openPracticeFlow();
		if (host === '.view-scrub') {
			await js(`document.querySelector('[aria-label="編輯｜檢視"] button[title^="檢視模式"]').click()`);
			await sleep(400);
		}
		const bar = await js(`const el = document.querySelector('${host} [role=slider]');
			if (!el) return null;
			const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			return { left: r.left, right: r.right, y: r.top + r.height / 2, 點得到: !!t && el.contains(t) && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight };`);
		if (!bar) return { ok: false, value: '沒有進度條' };
		const x = (f) => bar.left + (bar.right - bar.left) * f;
		await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x(0.5), y: bar.y }] });
		await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x(0), y: bar.y }] });
		await sleep(200);
		const tip = await js(`const el = document.querySelector('${host} .tip');
			if (!el) return null;
			// 小框本身不吃手指（pointer-events: none），量的時候打開才找得到是不是它在最上面
			el.style.pointerEvents = 'auto';
			const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			el.style.pointerEvents = '';
			return { 字: el.textContent, 沒被蓋住: !!t && el.contains(t), 在畫面裡: r.left >= 0 && r.right <= innerWidth && r.top >= 0 };`);
		await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x(0.65), y: bar.y }] });
		await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await sleep(300);
		const at = await js(`return document.querySelector('.pos').textContent.trim()`);
		const o = await overflow();
		const ok = bar.點得到 && tip?.字 === '1-1' && tip.沒被蓋住 && tip.在畫面裡 && at === '音樂 1 4-1' && noOverflow(o);
		return { ok, value: { ...bar, 拖到最左邊的小框: tip, 放開後: at, ...o } };
	});
}

// 手機設了 A-B 重複（「⋯」裡的 A、B），關掉小窗：進度條上畫出那一段，整段在條上、看得到（#429 U118）；條本身照樣只佔 10 px 高（ADR 0005）
for (const [w, h] of [[390, 664], [844, 390]]) {
	await check(`${w}×${h}（觸控）手機設了 A-B 重複、關掉「⋯」：進度條上看得到 A 到 B 那一段（#429 U118）`, async () => {
		await setTouchViewport(w, h);
		await openPracticeFlow();
		const press = (label) => js(`document.querySelector('button[aria-label="${label}"]').click()`);
		const more = async (label) => {
			await press('更多播放選項');
			await sleep(200);
			await press(label);
			await sleep(100);
			await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
			await sleep(200);
		};
		// 範例 4 個八拍：2-1 到 4-1，條的 25% 到 75%
		await press('下一個八拍');
		await more('A：重複從播放頭開始');
		await press('下一個八拍');
		await press('下一個八拍');
		await more('B：重複到播放頭');
		const r = await js(`const bar = document.querySelector('.phone-play [role=slider]'); const band = bar?.querySelector('[data-scrub-range]');
			const pop = !!document.querySelector('.more-pop');
			if (!band) return { 小窗關了: !pop, 那一段: null };
			const b = band.getBoundingClientRect(), t = bar.querySelector('.track').getBoundingClientRect(), k = bar.getBoundingClientRect();
			const at = (x) => Math.round(((x - t.left) / t.width) * 100);
			const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
			return { 小窗關了: !pop, 那一段: [at(b.left), at(b.right)], 高: Math.round(b.height), 條高: Math.round(k.height), 在畫面裡: b.left >= 0 && b.right <= innerWidth && b.bottom <= innerHeight,
				沒被蓋住: !!top && bar.contains(top) };`);
		await clearTouch();
		const ok = r.小窗關了 && !!r.那一段 && Math.abs(r.那一段[0] - 25) <= 1 && Math.abs(r.那一段[1] - 75) <= 1 && r.高 >= 6 && r.條高 === 10 && r.在畫面裡 && r.沒被蓋住;
		return { ok, value: r };
	});
}

// iPad 手指在重複那一條從右往左滑：照樣拉出範圍（ADR 0005），放開後提示寫拉了哪一段、按 ✕ 取消，提示在畫面裡（#429 U122）
await check('1180×820（觸控）手指在重複那一條上滑：拉出範圍、重複打開，提示說按 ✕ 取消（#429 U122）', async () => {
	await setTouchViewport(1180, 820);
	await openPracticeFlow();
	const strip = await js(`const r = document.querySelector('[data-repeat-strip]').getBoundingClientRect(); const right = Math.min(r.right, innerWidth);
		return { a: { x: r.left + (right - r.left) * 0.6, y: r.top + r.height / 2 }, b: { x: r.left + (right - r.left) * 0.2, y: r.top + r.height / 2 } };`);
	await swipe(strip.a, strip.b);
	const r = await js(`const st = [...document.querySelectorAll('[role=status]')].find((el) => el.textContent.includes('✕'));
		const b = st?.getBoundingClientRect();
		return { 範圍: !!document.querySelector('[data-repeat-range]'), 重複: document.querySelector('.toggle.repeat input').checked, 提示: st?.textContent ?? null,
			提示在畫面裡: !!b && b.width > 0 && b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight };`);
	await clearTouch();
	return { ok: r.範圍 && r.重複 && !!r.提示 && r.提示在畫面裡, value: r };
});

await check('1180×820（觸控，橫拿的 iPad）檢視模式：圓點是 22 px（編輯時 32 px）；沒放大時一根手指拖空白處是框選；點兩下空白處放大兩倍、圓點不跟著變大，放大後一根手指拖是移動畫面；右下角「整個場地」點了回到整個場地', async () => {
	await setTouchViewport(1180, 820);
	await openPracticeFlow(NEAR_BASES);
	const host = '.field-host';
	const editing = await fieldNow(host);
	await js(`document.querySelector('[aria-label="編輯｜檢視"] button[title^="檢視模式"]').click()`);
	await sleep(400);
	const before = { ...(await fieldNow(host)), 整個場地鈕: await fitSpot(host) };
	const picked = () => js(`return [...document.querySelectorAll('.field-host g.dot.selected')].map((g) => g.getAttribute('data-member-id')).sort()`);
	// 從小A、小B 的左上拖到右下：框到這兩個人，畫面不動
	const [from, to] = [await fieldPoint(host, -2, 1), await fieldPoint(host, 2, 3)];
	await swipe(from, to);
	const boxed = { 選到: await picked(), ...(await fieldNow(host)) };
	const blank = await fieldPoint(host, 0, 0);
	await tap(blank.x, blank.y);
	await sleep(400);
	await doubleTap(blank.x, blank.y);
	const zoomed = { ...(await fieldNow(host)), 整個場地鈕: await fitSpot(host) };
	await swipe(blank, { x: blank.x + 120, y: blank.y });
	const panned = { 選到: await picked(), ...(await fieldNow(host)) };
	const fit = await fitSpot(host);
	if (fit?.self) await tap(fit.x, fit.y);
	const after = { ...(await fieldNow(host)), 整個場地鈕: await fitSpot(host) };
	await clearTouch();
	const near = (a, b, by = 0.05) => Math.abs(a - b) <= by;
	const ok = near(editing.圓點直徑, 32, 1) && near(before.圓點直徑, 22, 1) && before.整個場地鈕 === null
		&& boxed.選到.join() === 'm2,m3' && String(boxed.範圍) === String(before.範圍)
		&& near(zoomed.範圍[2], before.範圍[2] / 2) && near(zoomed.圓點直徑, 22, 1) && !!zoomed.整個場地鈕?.self
		&& near(panned.範圍[2], zoomed.範圍[2]) && panned.範圍[0] < zoomed.範圍[0] - 1 && panned.選到.length === 0
		&& !!fit?.self && after.整個場地鈕 === null && String(after.範圍) === String(before.範圍);
	return { ok, value: { 編輯時: editing, 檢視模式: before, 框選後: boxed, 點兩下後: zoomed, 拖了之後: panned, 按整個場地後: after } };
});
await check('390×844（觸控）：隊員開了流程檔，按選單裡的「八拍表」看得到八拍表，選得了印誰、關得掉', async () => {
	await setTouchViewport(390, 844);
	await openPracticeFlow();
	if (!(await tapFromMenu('八拍表'))) return { ok: false, value: '選單裡的「八拍表」點不到' };
	const res = await js(`const sheet = document.querySelector('.print-sheet');
		if (!sheet) return { 打開了: false };
		const hit = (el) => { const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			return !!t && el.contains(t) && r.left >= 0 && r.right <= innerWidth; };
		const close = [...sheet.querySelectorAll('button')].find((b) => b.textContent.trim() === '關閉');
		return { 打開了: true, 印誰點得到: hit(sheet.querySelector('select')), 關閉點得到: hit(close), 表格有列: sheet.querySelectorAll('tbody tr').length };`);
	const o = await overflow();
	return {
		ok: res.打開了 && res.印誰點得到 && res.關閉點得到 && res.表格有列 > 0 && o.頁寬 <= o.畫面寬,
		value: { ...res, 頁寬: o.頁寬, 畫面寬: o.畫面寬 }
	};
});

/**
 * 看得到的按鈕、輸入框、選單、勾選框那一行、場上的圓點：手指點得到的範圍（從中心往上下左右，最上面還是它自己的地方）
 * 寬和高都至少 32px。點得到的範圍可以比看起來大（::after 放大）。時間軸上的段、色條、走位條照時間長短畫，不量。
 * 每個先捲到捲動範圍的中間再量。
 */
const smallTargets = () =>
	js(`const sel = 'button, a[href], select, input, label:has(> input[type=checkbox]), label:has(> input[type=radio]), .field g.dot';
		const skip = '.timeline .seg, .timeline .bar, .timeline .walk, label input';
		const bad = [];
		let n = 0;
		for (const el of document.querySelectorAll(sel)) {
			if (el.matches(skip) || !el.checkVisibility()) continue;
			const r0 = el.getBoundingClientRect();
			if (r0.width < 3 || r0.height < 3) continue;
			el.scrollIntoView({ block: 'center', inline: 'nearest' });
			const r = el.getBoundingClientRect();
			if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) continue;
			const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
			const hits = (x, y) => { const t = document.elementFromPoint(x, y); return !!t && el.contains(t); };
			if (!hits(cx, cy)) continue;
			n++;
			const reach = (dx, dy) => { let d = 0; while (d < 40 && hits(cx + dx * (d + 1), cy + dy * (d + 1))) d++; return d; };
			const w = reach(-1, 0) + reach(1, 0) + 1, h = reach(0, -1) + reach(0, 1) + 1;
			const name = (el.getAttribute('aria-label') || el.textContent || el.type || '').trim().slice(0, 12);
			if (w < 32 || h < 32) bad.push(name + '：點得到 ' + w + '×' + h);
		}
		return { 量了幾個: n, 太小的: bad };`);

await check('1024×768（觸控）：圓點和按鈕、輸入框、勾選框點得到的範圍都至少 32px', async () => {
	await setTouchViewport(1024, 768);
	await openSample();
	const res = {};
	res.開檔 = await smallTargets();
	const dot = await js(`const c = document.querySelector('.field g.dot circle.base, .field g.dot circle.top').getBoundingClientRect(); return Math.round(c.width);`);
	await js(`document.getElementById('tab-members').click()`);
	await sleep(300);
	res.隊員 = await smallTargets();
	await js(`document.querySelector('[data-action-id]').click()`);
	await sleep(300);
	res.選了動作 = await smallTargets();
	await fromMenu('流程設定');
	await sleep(300);
	res.流程設定 = await smallTargets();
	const ok = dot >= 32 && Object.values(res).every((r) => r.量了幾個 > 0 && r.太小的.length === 0);
	return { ok, value: { 圓點直徑: dot, ...res } };
});
await check('1024×768（觸控）：40 人、場外排了人時，條編號、格號不被（放大了的）圓點蓋住', async () => {
	await setTouchViewport(1024, 768);
	const bad = [];
	for (const field of [{ strips: 1, layout: 'vertical' }, { strips: 1, layout: 'horizontal' }]) {
		await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
		await waitFor(() => js(`return !!window.__svelte && !!document.querySelector('.home-open input[type=file]')`));
		await sleep(300);
		// 小場地：格點不夠 40 人，剩下的人排在場外
		await js(`const core = await import('/src/lib/core/index.ts');
			let f = core.createFlow({ name: '四十人', field: ${JSON.stringify(field)} }).flow;
			f = core.addMembers(f, Array.from({ length: 40 }, (_, i) => ({ name: '隊員' + (i + 1), gender: 'F', globalRole: 'base' }))).flow;
			const input = document.querySelector('.home-open input[type=file]');
			const dt = new DataTransfer();
			dt.items.add(new File([core.writeFlowFile(f, {})], '四十人.zip', { type: 'application/zip' }));
			input.files = dt.files;
			input.dispatchEvent(new Event('change', { bubbles: true }));`);
		await waitFor(() => js(`return !!document.querySelector('.rail')`));
		await sleep(500);
		const covered = await js(`const dots = [...document.querySelectorAll('.field g.dot')].map((d) => d.getBoundingClientRect());
			return [...document.querySelectorAll('[data-strip-number], [data-cell-number]')].flatMap((t) => {
				const r = t.getBoundingClientRect();
				const box = (b) => [b.left, b.top, b.right, b.bottom].map(Math.round);
				// 圓點的框是圓外面的正方形：框只擦到編號的邊（1px 以內）不算蓋到（場地上面留了工具列那一條後，1 條的小場地會剛好貼著）
				const hits = dots.filter((d) => d.left < r.right - 1 && d.right > r.left + 1 && d.top < r.bottom - 1 && d.bottom > r.top + 1);
				return hits.length ? [{ 編號: t.textContent, 編號的框: box(r), 蓋到的圓點: hits.map(box) }] : [];
			});`);
		if (covered.length) bad.push({ 場地: field, 被蓋住的條編號: covered });
	}
	return { ok: bad.length === 0, value: bad };
});

await clearTouch();

// ---------- 八拍表、記一次全上表、總表：畫面上和印出來 ----------

await check('768×1024 八拍表的標題列：「八拍表」「印誰」各自一行，不擠成直排', async () => {
	await setViewport(768, 1024);
	await openSample();
	await fromMenu('八拍表');
	await sleep(300);
	// 數字自己那一段字排成幾行（每個字一行就是直排）
	return js(`const one = (sel) => { const el = document.querySelector(sel);
			const text = [...el.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
			const range = document.createRange(); range.selectNodeContents(text);
			const lines = new Set([...range.getClientRects()].filter((r) => r.width).map((r) => Math.round(r.top))).size;
			return { 字: text.textContent.trim(), 行數: lines, 一行: lines === 1 }; };
		const title = one('.print-sheet .tool-title'), who = one('.print-sheet .toolbar label');
		const seg = one('.print-sheet td.seg');
		return { ok: title.一行 && who.一行 && seg.一行, value: { 八拍表: title, 印誰: who, 段: seg } };`);
});

await check('1440×900 記一次全上 40 人：只有表格左右捲，不撐開整頁', async () => {
	await setViewport(1440, 900);
	await openBigFlow();
	await js(`[...document.querySelectorAll('.topbar .view button')].find((b) => b.textContent.trim() === '練習').click()`);
	await sleep(200);
	await js(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('記一次全上')).click()`);
	await sleep(300);
	return js(`const sheet = document.querySelector('.sheet');
		const scroll = sheet.querySelector('.scroll');
		const practice = document.querySelector('.practice');
		const date = document.querySelector('.practice .date').getBoundingClientRect();
		const r = sheet.getBoundingClientRect();
		const v = { 頁寬: document.scrollingElement.scrollWidth, 練習寬: [practice.scrollWidth, practice.clientWidth],
			全上表右邊: Math.round(r.right), 畫面寬: innerWidth, 表格自己捲: scroll.scrollWidth > scroll.clientWidth, 日期右邊: Math.round(date.right) };
		return { ok: v.頁寬 <= innerWidth && practice.scrollWidth <= practice.clientWidth + 1 && r.right <= innerWidth && v.表格自己捲 && date.right <= innerWidth, value: v };`);
});

/** 表格往右捲到底：第一欄（環節）還在表格看得到的左邊，沒被捲走。 */
const firstColumnStays = (block) =>
	js(`const scroll = document.querySelector(${JSON.stringify(block)} + ' .scroll');
		scroll.scrollLeft = scroll.scrollWidth;
		await new Promise((r) => setTimeout(r, 100));
		const box = scroll.getBoundingClientRect();
		const heads = [...scroll.querySelectorAll('tr > th:first-child')].map((th) => Math.round(th.getBoundingClientRect().left - box.left));
		scroll.scrollLeft = 0;
		return { ok: scroll.scrollWidth > scroll.clientWidth && heads.every((x) => Math.abs(x) <= 1), value: { 第一欄離表格左邊: heads } };`);

await check('1440×900 記一次全上 40 人：往右捲時「環節」那一欄留在左邊；整張表一個畫面看得完，「存這次全上」不用捲整頁就按得到', async () => {
	// 上一條已經開著 40 人的全上表
	const first = await firstColumnStays('.sheet .block');
	const r = await js(`const sheet = document.querySelector('.sheet').getBoundingClientRect();
		const save = [...document.querySelectorAll('.sheet footer button')].find((b) => b.textContent.trim() === '存這次全上').getBoundingClientRect();
		return { 全上表高: Math.round(sheet.height), 存的鈕下緣: Math.round(save.bottom), 畫面高: innerHeight };`);
	return { ok: first.ok && r.存的鈕下緣 <= r.畫面高, value: { ...first.value, ...r } };
});

/** 用列印的媒體查詢量：A4 直的扣掉邊界大約 718px 寬。 */
async function asPrinted(fn) {
	await setViewport(718, 1000);
	await send('Emulation.setEmulatedMedia', { media: 'print' });
	await sleep(300);
	try { return await fn(); } finally { await send('Emulation.setEmulatedMedia', { media: '' }); }
}
/** 印出來：表格都不超出紙寬，App 的上方列和按鈕（表格裡的格子以外）都不印。 */
const printedTables = () =>
	js(`const shown = (el) => el.checkVisibility();
		const tables = [...document.querySelectorAll('table')].filter(shown).map((t) => Math.round(t.getBoundingClientRect().right));
		const buttons = [...document.querySelectorAll('button')].filter((b) => shown(b) && !b.closest('table')).map((b) => b.textContent.trim().slice(0, 12));
		const v = { 紙寬: innerWidth, 頁寬: document.scrollingElement.scrollWidth, 表格右邊: tables, 上方列印出來: shown(document.querySelector('.topbar')), 印出來的按鈕: buttons };
		return { ok: tables.length > 0 && tables.every((r) => r <= innerWidth) && v.頁寬 <= innerWidth && !v.上方列印出來 && buttons.length === 0, value: v };`);

await check('列印：記一次全上 40 人只印表格，欄位不超出紙寬，不印上方列和按鈕', async () => {
	// 上一條已經開著 40 人的全上表
	return asPrinted(printedTables);
});

await check('列印：總表 40 人只印表格，欄位不超出紙寬，不印上方列和按鈕', async () => {
	await js(`[...document.querySelectorAll('.sheet footer button')].find((b) => b.textContent.trim() === '取消').click()`);
	await sleep(200);
	// 改過格子的話會先問；沒改過直接回去
	await js(`[...document.querySelectorAll('.practice .pages button')].find((b) => b.textContent.trim() === '總表').click()`);
	await sleep(300);
	return asPrinted(printedTables);
});

await check('1440×900 總表 40 人：往右捲時「環節」那一欄留在左邊', async () => {
	// 上一條開著 40 人的總表
	return firstColumnStays('.summary .block');
});

await check('列印：八拍表的拍點、環節換行不截斷，背景是白的', async () => {
	await js(`[...document.querySelectorAll('.topbar .view button')].find((b) => b.textContent.trim() === '編排').click()`);
	await sleep(200);
	await fromMenu('八拍表');
	await sleep(300);
	return asPrinted(() =>
		js(`const cut = [...document.querySelectorAll('.print-sheet .cue, .print-sheet .phase')]
				.filter((el) => getComputedStyle(el).textOverflow === 'ellipsis' || el.scrollWidth > el.clientWidth + 1)
				.map((el) => el.textContent.trim().slice(0, 20));
			const bg = [document.documentElement, document.body, document.querySelector('.print-sheet')].map((el) => getComputedStyle(el).backgroundColor);
			const white = bg.every((c) => c === 'rgb(255, 255, 255)' || c === 'rgba(0, 0, 0, 0)');
			const table = document.querySelector('.print-sheet table').getBoundingClientRect();
			return { ok: cut.length === 0 && white && table.right <= innerWidth,
				value: { 被截斷的: cut, 背景: bg, 表格右邊: Math.round(table.right), 紙寬: innerWidth } };`)
	);
});

// ---------- 八拍表在手機和列印（#160） ----------

/**
 * 開一份比較滿的流程：libSample 加一張名字很長的站位、名字 20 個字的隊員、
 * 動作備註、一段口號（「整段 N 秒」）。量八拍表的動作欄。
 */
const fullSheetFlow = () =>
	openPracticeFlow(`flow = core.insertFormation(flow, 3.2).flow;
		flow = core.renameFormation(flow, flow.formations.at(-1).id, '很長的站位名字一二三四五六七八九十').flow;
		flow = core.updateMember(flow, 'm1', { name: '名字有二十個字的隊員一二三四五六七八九十' }).flow;
		flow = core.updateAction(flow, 'x1', { note: '下來的時候小心，上層要看前面' }).flow;
		flow = core.addSegment(flow, 'chant').flow;`);
/** 打開八拍表：電腦在上方列；窄螢幕（手機的檢視畫面）收在選單裡。 */
const openEightCount = async () => {
	if (await js(`return !!document.querySelector('.topbar button[title="八拍表"]')`)) await js(`document.querySelector('.topbar button[title="八拍表"]').click()`);
	else await fromMenu('八拍表');
	await sleep(400);
};
/** 八拍表動作欄：每段字每一行（最後一行以外）有幾個字，取最少的；一字一行就是 1。 */
const actionLines = () =>
	js(`const counts = [];
		for (const el of document.querySelectorAll('.print-sheet .action')) {
			const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
			let node;
			while ((node = walker.nextNode())) {
				const tops = new Map();
				for (let i = 0; i < node.length; i++) {
					if (!node.data[i].trim()) continue;
					const range = document.createRange(); range.setStart(node, i); range.setEnd(node, i + 1);
					const r = range.getBoundingClientRect(); if (!r.width) continue;
					const t = Math.round(r.top); tops.set(t, (tops.get(t) ?? 0) + 1);
				}
				const lines = [...tops.values()]; lines.pop();
				counts.push(...lines);
			}
		}
		const cell = document.querySelector('.print-sheet .action').closest('td').getBoundingClientRect();
		return { 最少一行幾個字: counts.length ? Math.min(...counts) : '都只有一行', 動作欄寬: Math.round(cell.width) };`);
const manyChars = (n) => n === '都只有一行' || n > 1;

await check('390×844（觸控）八拍表：直排卡片（站位圖在動作下面），沒有橫向捲動，捲到最下面關閉鈕還點得到', async () => {
	await setTouchViewport(390, 844);
	await fullSheetFlow();
	await openEightCount();
	const r = await js(`const sheet = document.querySelector('.print-sheet');
		sheet.scrollTop = sheet.scrollHeight;
		await new Promise((r) => setTimeout(r, 200));
		const close = [...sheet.querySelectorAll('button')].find((b) => b.textContent.trim() === '關閉');
		const c = close.getBoundingClientRect();
		const top = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2);
		// 有站位的那一張卡：站位圖在動作底下
		const card = [...sheet.querySelectorAll('tbody')].find((b) => b.querySelector('figure') && b.querySelector('.action'));
		const fig = card.querySelector('figure').getBoundingClientRect(), act = card.querySelector('.action').getBoundingClientRect();
		// 小站位圖裡的線和格子被圖框裁掉，不算
		const out = [...sheet.querySelectorAll('*')].filter((el) => !el.ownerSVGElement).filter((el) => { const b = el.getBoundingClientRect(); return b.width && el.checkVisibility() && b.right > innerWidth + 1; })
			.map((el) => el.outerHTML.slice(0, 50));
		return { 表要左右捲: sheet.scrollWidth > sheet.clientWidth, 跑出去的: out.slice(0, 3),
			關閉點得到: !!top && close.contains(top) && c.left >= 0 && c.right <= innerWidth, 站位圖在動作下面: fig.top >= act.bottom - 1 };`);
	const lines = await actionLines();
	await clearTouch();
	return { ok: !r.表要左右捲 && !r.跑出去的.length && r.關閉點得到 && r.站位圖在動作下面 && manyChars(lines.最少一行幾個字), value: { ...r, ...lines } };
});

await check('列印 A4 直印八拍表：動作欄每行超過一個字', async () => {
	await setViewport(1440, 900);
	await fullSheetFlow();
	await openEightCount();
	return asPrinted(async () => {
		const lines = await actionLines();
		return { ok: manyChars(lines.最少一行幾個字) && lines.動作欄寬 >= 240, value: lines };
	});
});

await check('列印八拍表（40 人）：每張小站位圖範圍一樣（所有站位有人處合起來），圓點上的號碼看得清楚（#217）', async () => {
	// 站位 1 全隊往中間縮一半，第 2 個八拍開頭的站位 2 散回原本的位置：兩張合起來的範圍比站位 1 大
	await setViewport(1440, 900);
	await openBigFlow(`const spread = flow.formations[0].pos;
		const half = Object.fromEntries(Object.entries(spread).map(([id, [x, y]]) => [id, [x / 2, y / 2]]));
		flow = of(c.setPositions(flow, flow.formations[0].id, half));
		flow = of(c.insertFormation(flow, 3.2));
		flow = of(c.setPositions(flow, flow.formations[1].id, spread));`);
	await openEightCount();
	return asPrinted(() =>
		js(`const figs = [...document.querySelectorAll('.print-sheet figure svg')];
			const boxes = [...new Set(figs.map((s) => s.getAttribute('viewBox')))];
			const nums = [...document.querySelectorAll('.print-sheet figure .dot text')].map((t) => t.getBoundingClientRect().height);
			const 號碼最小高 = Math.round(Math.min(...nums) * 10) / 10;
			return { ok: figs.length === 2 && boxes.length === 1 && 號碼最小高 >= 9, value: { 圖: figs.length, 範圍: boxes, 號碼最小高 } };`)
	);
});

await check('列印八拍表：沒有焦點外框；放得下一頁的列不切開，比一頁長的列可以切（不整列推到下一頁）', async () => {
	// 上一條開著八拍表：焦點在表上按一下 ↓（鍵盤焦點才畫外框）
	await js(`document.querySelector('.print-sheet').focus()`);
	await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
	await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
	const outline = await asPrinted(() =>
		js(`const sheet = document.querySelector('.print-sheet'), s = getComputedStyle(sheet);
			return { 鍵盤焦點在表上: sheet.matches(':focus-visible'), 外框: s.outlineStyle === 'none' ? 'none' : s.outlineStyle + ' ' + s.outlineWidth };`)
	);
	// 第 2 個八拍 5 張站位（放得下一頁），第 3 個八拍 7 張（放不下）
	await openPracticeFlow(`for (let i = 0; i < 5; i++) flow = core.insertFormation(flow, 3.2 + i * 0.4).flow;
		for (let i = 0; i < 7; i++) flow = core.insertFormation(flow, 6.4 + i * 0.4).flow;`);
	await openEightCount();
	// A4 直的扣掉邊界，一頁大約 1046px 高
	const rows = await asPrinted(() =>
		js(`return [...document.querySelectorAll('.print-sheet tbody')].map((b) => ({
				八拍: b.querySelector('td.seg + td').textContent, 高: Math.round(b.getBoundingClientRect().height), 不切開: getComputedStyle(b).breakInside === 'avoid' }));`)
	);
	const ok = outline.鍵盤焦點在表上 && outline.外框 === 'none' &&
		rows.every((r) => r.不切開 === r.高 <= 1046) && rows.some((r) => !r.不切開) && rows.filter((r) => r.不切開).length >= 3;
	return { ok, value: { ...outline, 列: rows } };
});

await check('390×844（手機）使用說明：名詞表上下排，不用左右滑；看得到短提示、點得到「回目錄」', async () => {
	await setTouchViewport(390, 844);
	await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/guide?from=editor` });
	// 伺服器先畫好的頁面就有名詞表；大標題要等頁面接手（onMount 讀網址）才變成按鈕，小節目錄也是那時才出現
	await waitFor(() => js(`return !!document.querySelector('#words table') && !!document.querySelector('.mini-toc')`));
	await sleep(300);
	const r = await js(`const wraps = [...document.querySelectorAll('.table-wrap')].map((w) => ({
			表: w.querySelector('th')?.textContent, 內容寬: w.scrollWidth, 框寬: w.clientWidth }));
		document.querySelector('#practice').scrollIntoView();
		await new Promise((r) => setTimeout(r, 150));
		const top = document.querySelector('.to-toc');
		const b = top.getBoundingClientRect();
		const hint = document.querySelector('.head-hint-short').getBoundingClientRect();
		return { 要滑的表: wraps.filter((w) => w.內容寬 > w.框寬 + 1), 頁寬: document.scrollingElement.scrollWidth, 畫面寬: innerWidth,
			短提示寬: Math.round(hint.width), 大標題是按鈕: document.querySelector('.head .brand').tagName === 'BUTTON',
			回目錄點得到: document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2) === top };`);
	const atToc = await js(`document.querySelector('.to-toc').click(); await new Promise((r) => setTimeout(r, 300));
		return Math.round(document.querySelector('#toc').getBoundingClientRect().top);`);
	await clearTouch();
	return {
		ok: r.要滑的表.length === 0 && r.頁寬 <= r.畫面寬 && r.短提示寬 > 0 && r.大標題是按鈕 && r.回目錄點得到 && atToc >= 0 && atToc < 200,
		value: { ...r, 按了回目錄目錄在: atToc }
	};
});

await check('1440×900 右邊欄是新動作表單：「新增動作」不用捲就看得到、點得到（黏在右邊欄底部）', async () => {
	await setViewport(1440, 900);
	await openSample();
	// 選全隊：新動作表單列出所有人，表單比右邊欄長
	await js(`[...document.querySelectorAll('.inspector button')].find((b) => b.textContent.trim() === '全隊').click()`);
	await sleep(300);
	const r = await js(`const panel = document.querySelector('#panel-action'); panel.scrollTop = 0;
		await new Promise((r) => setTimeout(r, 150));
		const b = document.querySelector('.action-form .add').getBoundingClientRect();
		const p = panel.getBoundingClientRect();
		const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
		return { 點得到: hit === document.querySelector('.action-form .add'), 按鈕: [Math.round(b.top), Math.round(b.bottom)],
			右邊欄: [Math.round(p.top), Math.round(p.bottom)], 右邊欄要捲: panel.scrollHeight > panel.clientHeight };`);
	return { ok: r.點得到 && r.按鈕[1] <= r.右邊欄[1] && r.右邊欄要捲, value: r };
});

// ---------- 舊畫面整理：錯誤訊息貼著欄位、黏底按鈕不蓋欄位、「⋯」小窗（#214） ----------

/** 開範例流程、選全隊：右邊欄是打開的新動作表單，捲回最上面。 */
async function newActionForm(w, h) {
	await setViewport(w, h);
	await openSample();
	await js(`[...document.querySelectorAll('.inspector button')].find((b) => b.textContent.trim() === '全隊').click()`);
	await sleep(300);
	await js(`document.querySelector('#panel-action').scrollTop = 0`);
	await sleep(150);
}

/**
 * 欄位跟黏底的「新增動作」那一條有沒有疊到；欄位在右邊欄看得到的範圍外（還沒捲到）不算被蓋。
 * 看得到的欄位要整個在那一條上面。
 */
const fieldClear = (label) =>
	js(`const el = document.querySelector('.action-form input[aria-label="${label}"]');
		const r = el.getBoundingClientRect();
		const bar = document.querySelector('.action-form .add-bar').getBoundingClientRect();
		const panel = document.querySelector('#panel-action').getBoundingClientRect();
		const inView = r.bottom > panel.top && r.top < panel.bottom;
		return { 沒被蓋: !inView || r.bottom <= bar.top, 看得到: inView, 欄位: [Math.round(r.top), Math.round(r.bottom)], 那一條: [Math.round(bar.top), Math.round(bar.bottom)] };`);

await check('1280×720 新動作表單：黏底的「新增動作」不蓋住開始、長度（剛打開時、欄位在那一條後面時 Tab 進去）', async () => {
	await newActionForm(1280, 720);
	const seen = { 剛打開: { 開始: await fieldClear('開始'), 長度: await fieldClear('長度') } };
	for (const label of ['開始', '長度']) {
		// 把欄位捲到黏底那一條後面，再讓它拿到焦點（跟 Tab 進去一樣）：瀏覽器捲進來時要躲開那一條
		await js(`const panel = document.querySelector('#panel-action');
			const el = document.querySelector('.action-form input[aria-label="${label}"]');
			const bar = document.querySelector('.action-form .add-bar').getBoundingClientRect();
			panel.scrollTop += el.getBoundingClientRect().bottom - bar.bottom + 2;
			document.activeElement?.blur();
			el.focus();`);
		await sleep(300);
		seen[`Tab 進${label}`] = await fieldClear(label);
	}
	const ok = seen.剛打開.開始.沒被蓋 && seen.剛打開.長度.沒被蓋 &&
		['開始', '長度'].every((l) => seen[`Tab 進${l}`].看得到 && seen[`Tab 進${l}`].沒被蓋);
	return { ok, value: seen };
});

await check('1280×720 新動作表單：開始欄打看不懂的按 Enter，原因就寫在開始欄下面、看得到，右邊欄沒有自己捲', async () => {
	await newActionForm(1280, 720);
	await js(`const el = document.querySelector('.action-form input[aria-label="開始"]');
		el.focus(); el.value = 'abc'; el.dispatchEvent(new Event('input', { bubbles: true }));`);
	const before = await js(`return document.querySelector('#panel-action').scrollTop`);
	await press('Enter');
	await sleep(300);
	const r = await js(`const start = document.querySelector('.action-form input[aria-label="開始"]').getBoundingClientRect();
		const alert = document.querySelector('.action-form [role=alert]');
		if (!alert) return { 有原因: false };
		const a = alert.getBoundingClientRect();
		const t = document.elementFromPoint(a.left + 10, a.top + a.height / 2);
		return { 有原因: true, 原因: alert.textContent, 開始欄: [Math.round(start.left), Math.round(start.bottom)],
			原因的位置: [Math.round(a.left), Math.round(a.top)], 看得到: !!t && alert.contains(t),
			右邊欄捲: document.querySelector('#panel-action').scrollTop };`);
	const ok = r.有原因 && r.看得到 && r.原因的位置[1] - r.開始欄[1] >= 0 && r.原因的位置[1] - r.開始欄[1] <= 40 &&
		Math.abs(r.原因的位置[0] - r.開始欄[0]) <= 20 && r.右邊欄捲 === before;
	return { ok, value: { ...r, 原本捲: before } };
});

await check('1280×720 場地左下的「圖例」點得到：收起來後圖例不佔位置，「圖例」鈕還在、再點打開', async () => {
	await setViewport(1280, 720);
	await openSample();
	const rail = await rectOf('.rail');
	await wheel(rail.x, rail.y, 2000);
	const first = await hitAndClick('.rail .legend-toggle');
	const shut = await js(`const box = document.querySelector('.rail .legend-box');
		const t = document.querySelector('.rail .legend-toggle');
		return { 收起來: box.getBoundingClientRect().height === 0, 箭頭: t.textContent.trim(), 開著: t.getAttribute('aria-expanded') };`);
	await wheel(rail.x, rail.y, 2000);
	const again = await hitAndClick('.rail .legend-toggle');
	const open = await js(`return document.querySelector('.rail .legend-box').getBoundingClientRect().height > 0`);
	return { ok: first.self && again.self && shut.收起來 && shut.開著 === 'false' && open, value: { 第一次點: first, 收起來: shut, 再點: again, 打開了: open } };
});

await check('1280×720 播放列的「⋯」點得到，打開的小窗（延遲校正）整個在畫面裡', async () => {
	await setViewport(1280, 720);
	await openSample();
	const hit = await hitAndClick('.transport .more');
	await sleep(200);
	const corners = await js(`return !!document.querySelector('.more-pop')`) ? await cornersVisible('.more-pop') : { ok: false, value: '沒打開' };
	await press('Escape');
	return { ok: hit.self && corners.ok, value: { 點到: hit, 小窗: corners.value } };
});

// ---------- 撞位的 ✕、場地中心記號（#133） ----------

await check('1440×1000 滑鼠移到場上撞位的 ✕ 上，接得到滑鼠、有「撞位：誰、誰」；場地中心記號是「＋」不是 ✕', async () => {
	await setViewport(1440, 1000);
	await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
	await waitFor(() => js(`return !!window.__svelte && !!document.querySelector('.home-open input[type=file]')`));
	await sleep(300);
	// 小A 在騰翻裡從 [-3, 3] 走到 [3, 3]，經過站在 [0, 3.85] 的小B：✕ 畫在 [0, 3.425]，離場地中心遠。
	await js(`const c = await import('/src/lib/core/index.ts');
		const of = (r) => { if (r.kind !== 'ok') throw new Error(JSON.stringify(r)); return r.flow; };
		let flow = of(c.createFlow({ name: '撞位', field: { strips: 9, layout: 'vertical' } }));
		flow = of(c.addMembers(flow, ['小A', '小B'].map((name) => ({ name, gender: 'F', globalRole: 'base' }))));
		flow = of(c.addSegment(flow, 'music'));
		flow = of(c.setPositions(flow, 'f1', { m1: [-3, 3], m2: [0, 3.85] }));
		flow = of(c.insertFormation(flow, 4.8));
		flow = of(c.setPositions(flow, flow.formations[1].id, { m1: [3, 3] }));
		flow = of(c.addAction(flow, { segmentId: 's1', category: 'tumbling', name: '', start: 0, length: 24, note: '',
			members: [{ memberId: 'm1', role: null }] }));
		const input = document.querySelector('.home-open input[type=file]');
		const dt = new DataTransfer();
		dt.items.add(new File([c.writeFlowFile(flow, {})], '撞位.zip', { type: 'application/zip' }));
		input.files = dt.files;
		input.dispatchEvent(new Event('change', { bubbles: true }));`);
	await waitFor(() => js(`return !!document.querySelector('.rail')`));
	await sleep(300);
	await js(`[...document.querySelectorAll('.row.film .pick')][1].click()`);
	await sleep(300);
	const clash = await js(`const x = document.querySelector('.field [data-clash]');
		if (!x) return { 有: false };
		const r = x.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
		const top = document.elementFromPoint(cx, cy);
		return { 有: true, 接得到滑鼠: top === x, 最上面: top?.outerHTML.slice(0, 80), 說明: x.querySelector('title')?.textContent };`);
	// 「＋」的橫線上有東西、斜角上沒有；「✕」剛好相反。
	const center = await js(`const el = document.querySelector('.field .center');
		const r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, d = r.width * 0.35;
		return { 橫線上: document.elementFromPoint(cx + d, cy) === el, 斜角上: document.elementFromPoint(cx + d, cy + d) === el };`);
	return {
		ok: clash.接得到滑鼠 && clash.說明 === '撞位：小A、小B' && center.橫線上 && !center.斜角上,
		value: { 撞位: clash, 中心記號: center }
	};
});

await check('1440×1000 左欄規則警告的撞位總表：卡片點得到、打開的清單一行點得到，點了播放頭跳到撞位那一拍；卡片不超出左欄（#226）', async () => {
	// 接著上一條的撞位流程。
	const head = await hitAndClick('.rail .summary .head');
	await sleep(200);
	const row = (await js(`return !!document.querySelector('.rail .summary li button')`)) ? await hitAndClick('.rail .summary li button') : { self: false, top: '沒打開' };
	await sleep(200);
	const r = await js(`const rail = document.querySelector('.rail').getBoundingClientRect();
		const card = document.querySelector('.rail .summary').getBoundingClientRect();
		return { 位置: document.querySelector('[aria-label="目前位置"]').textContent, 左欄: [Math.round(rail.left), Math.round(rail.right)],
			卡片: [Math.round(card.left), Math.round(card.right)] };`);
	const inside = r.卡片[0] >= r.左欄[0] - 1 && r.卡片[1] <= r.左欄[1] + 1;
	return { ok: head.self && row.self && inside && r.位置 === '音樂 1 2-1', value: { 卡片: head, 清單一行: row, ...r } };
});

await check('1180×820（觸控）左欄撞位總表打開的清單：每行的字在那一行的上下中間，不貼上緣（N32）', async () => {
	// 接著上一條：撞位流程、清單打開著。觸控時按鈕至少 40px 高（ADR 0005）。
	await setTouchViewport(1180, 820);
	const r = await js(`if (!matchMedia('(pointer: coarse)').matches) return '不是觸控';
		const b = document.querySelector('.rail .summary li button');
		if (!b) return '清單沒打開';
		const box = b.getBoundingClientRect();
		const range = document.createRange();
		range.selectNodeContents(b);
		const t = range.getBoundingClientRect();
		return { 那一行: [Math.round(box.top), Math.round(box.bottom)], 字: [Math.round(t.top), Math.round(t.bottom)] };`);
	await clearTouch();
	await setViewport(1440, 1000);
	if (typeof r === 'string') return { ok: false, value: r };
	const 上 = r.字[0] - r.那一行[0], 下 = r.那一行[1] - r.字[1];
	return { ok: Math.abs(上 - 下) <= 2, value: { ...r, 上, 下 } };
});

/** 左欄：要不要捲、底部的淡出漸層看不看得到、「圖例」鈕整個在左欄看得到的範圍裡而且點得到。 */
const railFade = () =>
	js(`const rail = document.querySelector('.rail');
		const r = rail.getBoundingClientRect();
		const fade = document.querySelector('.rail-fade');
		const tool = document.querySelector('.rail .legend-toggle');
		const p = tool.getBoundingClientRect();
		const t = document.elementFromPoint(p.left + p.width / 2, p.top + p.height / 2);
		return { 要捲: rail.scrollHeight > rail.clientHeight + 1, 漸層: !!fade && fade.checkVisibility() && fade.getBoundingClientRect().height > 0,
			// 「圖例」那一排黏在左欄底（#434 B21）：漸層貼在那一排上面
			漸層貼左欄底: !!fade && Math.abs(fade.getBoundingClientRect().bottom - document.querySelector('.rail-foot').getBoundingClientRect().top) <= 1
				&& Math.abs(document.querySelector('.rail-foot').getBoundingClientRect().bottom - r.bottom) <= 1,
			圖例開著: document.querySelector('.rail .legend-toggle').getAttribute('aria-expanded') === 'true',
			圖例鈕整個看得到: p.top >= r.top - 1 && p.bottom <= r.bottom + 1 && !!t && tool.contains(t) };`);

// 橫拿的 iPad：左欄塞不下，最下面「圖例」鈕被擠出去（N58）。
await check('1180×820（觸控）沒按過「圖例」：圖例收著，不用捲就看得到、點得到「圖例」鈕（N58）', async () => {
	await setTouchViewport(1180, 820);
	await openSample();
	await js(`localStorage.removeItem('cheer-editor:legendOpen')`);
	await openSample();
	const r = await railFade();
	await clearTouch();
	return { ok: !r.圖例開著 && !r.要捲 && r.圖例鈕整個看得到, value: r };
});

await check('1180×820（觸控）打開圖例、左欄要捲：底部有淡出漸層提示下面還有東西，捲到底漸層不見、「圖例」鈕點得到（N58）', async () => {
	await setTouchViewport(1180, 820);
	await js(`localStorage.setItem('cheer-editor:legendOpen', '1')`);
	await openSample();
	// 時間軸往上拉一點，保證左欄要捲
	await js(`const s = document.querySelector('[aria-label="場地和時間軸的分界"]');
		for (let i = 0; i < 4; i++) s.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));`);
	await sleep(300);
	await js(`document.querySelector('.rail').scrollTop = 0`);
	await sleep(200);
	const top = await railFade();
	await js(`const r = document.querySelector('.rail'); r.scrollTop = r.scrollHeight`);
	await sleep(200);
	const bottom = await railFade();
	await js(`document.querySelector('[aria-label="場地和時間軸的分界"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
	await js(`localStorage.removeItem('cheer-editor:legendOpen')`);
	await clearTouch();
	const ok = top.要捲 && top.漸層 && top.漸層貼左欄底 && !bottom.漸層 && bottom.圖例鈕整個看得到;
	return { ok, value: { 在最上面: top, 捲到底: bottom } };
});

// ---------- 長的拍點文字（#146） ----------

await check('很長的手位：拍點格子、泳道、八拍表上都待在自己那一拍，不蓋到下一個拍點', async () => {
	await setViewport(1440, 900);
	const long = '雙手從胸前握拳往上推到高V再往兩邊打開';
	await openPracticeFlow(`flow = core.placeCue(flow, 'x1', { kind: 'motion', at: 0, len: 2, word: '${long}' }).flow;
		flow = core.placeCue(flow, 'x1', { kind: 'motion', at: 2, len: 2, word: '拳頭' }).flow;`);
	await js(`document.querySelector('[data-lane="m1"] [data-action-id="x1"]').click()`);
	await sleep(300);
	const grid = await js(`const items = [...document.querySelectorAll('.cues .item.motion')];
		const slot = document.querySelector('.cues .slot.motion[data-at="0"]').getBoundingClientRect();
		const r = items[0].getBoundingClientRect();
		return { ok: r.right <= slot.right + 1, 手位: [Math.round(r.left), Math.round(r.right)], 那一拍: [Math.round(slot.left), Math.round(slot.right)], 看全文: items[0].title };`);
	const lane = await js(`const [a, b] = [...document.querySelectorAll('[data-lane="m1"] .cue.motion')].map((e) => e.getBoundingClientRect());
		return { ok: a.right <= b.left + 1, 長的: [Math.round(a.left), Math.round(a.right)], 下一個: [Math.round(b.left), Math.round(b.right)] };`);
	await js(`document.querySelector('.topbar button[title="八拍表"]').click()`);
	await sleep(400);
	const sheet = await js(`const cue = [...document.querySelectorAll('.print-sheet .cue.motion')][0].getBoundingClientRect();
		const n1 = document.querySelector('.print-sheet .cells .n').getBoundingClientRect();
		return { ok: cue.right <= n1.right + 1, 手位: [Math.round(cue.left), Math.round(cue.right)], 第1拍: [Math.round(n1.left), Math.round(n1.right)] };`);
	await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
	return { ok: grid.ok && !!grid.看全文 && lane.ok && sheet.ok, value: { 拍點格子: grid, 泳道: lane, 八拍表: sheet } };
});

// ---------- 記錄卡不位移（#142） ----------

await check('記錄頁：點第一個環節前後「存這一次」不動；存好、刪掉之後「刪掉上一次」和左邊清單不動', async () => {
	await setViewport(1440, 900);
	await openPracticeFlow(`flow = (await import('/src/lib/test-flows.ts')).ratedSample();`);
	await js(`[...document.querySelectorAll('.topbar button')].find((b) => b.textContent.trim() === '練習').click()`);
	await sleep(300);
	const spot = (selector) => js(`const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)];`);
	const press = async (selector) => { const p = await rectOf(selector); await click(p.x, p.y); await sleep(200); };
	await js(`document.querySelectorAll('.record .list li')[1].classList.add('second')`);
	const saveSpot = [await spot('.card .save')];
	const undoSpot = [await spot('.card .undo-last')];
	const listSpot = [await spot('.record .list .second')];
	await press('.card button[aria-label$="上法 成功"]');
	saveSpot.push(await spot('.card .save'));
	await press('.card .save');
	undoSpot.push(await spot('.card .undo-last'));
	listSpot.push(await spot('.record .list .second'));
	await press('.card .undo-last');
	undoSpot.push(await spot('.card .undo-last'));
	const same = (spots) => spots.every(([x, y]) => x === spots[0][0] && y === spots[0][1]);
	return {
		ok: same(saveSpot) && same(undoSpot) && same(listSpot),
		value: { 存這一次: saveSpot, '刪掉上一次（存前、存後、刪後）': undoSpot, 清單第二個動作: listSpot }
	};
});

// ---------- 「已做了・復原」提示不推動版面（#211） ----------

await check('記錄頁：「已記下」「已刪掉…救回」提示出現、換掉、收掉時，卡片、上面那一排和左邊清單都不動；同時只有一則，浮在畫面上', async () => {
	await setViewport(1440, 900);
	await openPracticeFlow(`flow = (await import('/src/lib/test-flows.ts')).ratedSample();`);
	await js(`[...document.querySelectorAll('.topbar button')].find((b) => b.textContent.trim() === '練習').click()`);
	await sleep(300);
	const press = async (selector) => { const p = await rectOf(selector); await click(p.x, p.y); await sleep(200); };
	const spots = () => js(`return ['.run', '.record .list', '.card', '.card .undo-last'].map((s) => {
		const r = document.querySelector(s).getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.height)].join(','); });`);
	// 看得到的提示（編排畫面藏起來時，場地上那一份不算）
	const toasts = () => js(`return [...document.querySelectorAll('.toast')].filter((t) => t.getClientRects().length).map((t) => t.textContent.trim() + '｜' + getComputedStyle(t).position)`);
	await press('.card button[aria-label$="上法 成功"]');
	const before = await spots();
	await press('.card .save');
	const saved = { 位置: await spots(), 提示: await toasts() };
	await press('.card .undo-last');
	const removed = { 位置: await spots(), 提示: await toasts() };
	await js(`document.querySelector('.toast button[aria-label="收起提示"]').click()`);
	await sleep(200);
	const gone = { 位置: await spots(), 提示: await toasts() };
	const same = [saved, removed, gone].every((v) => String(v.位置) === String(before));
	const one = (v, text) => v.提示.length === 1 && v.提示[0].startsWith(text) && v.提示[0].endsWith('｜absolute');
	return {
		ok: same && one(saved, '已記下') && one(removed, '已刪掉') && gone.提示.length === 0,
		value: { 之前: before, 存好: saved, 刪掉: removed, 收掉: gone }
	};
});

// ---------- 時間軸：自動符合寬度、刻度不擠、站位小圖（#152） ----------

/** 時間軸看得到的寬、捲得到的寬、流程（八拍尺）多寬、最後一張縮圖的右緣（從時間軸左緣算）。 */
const timelineFill = () =>
	js(`const t = document.querySelector('.timeline'); const tr = t.getBoundingClientRect();
		const ths = [...t.querySelectorAll('.film .th')].map((e) => e.getBoundingClientRect().right - tr.left);
		return { 看得到: t.clientWidth, 捲得到: t.scrollWidth, 流程: Math.round(t.querySelector('.ruler').getBoundingClientRect().width),
			最後縮圖右緣: Math.round(Math.max(...ths)), 倍數: t.querySelector('.zoom-val').textContent };`);

await check('1920×1080 開範例流程（不按「符合寬度」）：流程放滿時間軸，最後一張縮圖也在畫面裡，沒有橫向捲軸', async () => {
	await setViewport(1920, 1080);
	await openSample();
	const m = await timelineFill();
	return { ok: m.捲得到 <= m.看得到 && m.流程 >= (m.看得到 - 148) * 0.9 && m.最後縮圖右緣 <= m.看得到, value: m };
});

await check('1920 開範例流程後縮成 1280 寬：還是放滿，沒有橫向捲軸', async () => {
	await setViewport(1280, 900);
	await sleep(300);
	const m = await timelineFill();
	return { ok: m.捲得到 <= m.看得到 && m.流程 >= (m.看得到 - 148) * 0.9, value: m };
});

/** 八拍尺上看得到的刻度字，有沒有兩個疊在一起。 */
const rulerOverlaps = () =>
	js(`const spans = [...document.querySelectorAll('.timeline .ruler .tk span')].map((s) => {
			const r = s.getBoundingClientRect(); return { t: s.textContent, l: r.left, r: r.right }; });
		const bad = [];
		for (let i = 1; i < spans.length; i++) if (spans[i].l < spans[i - 1].r - 0.5) bad.push(spans[i - 1].t + '|' + spans[i].t);
		return { 字: spans.length, 疊到的: bad.slice(0, 8) };`);

await check('時間軸縮到最小：八拍號碼不疊在一起；音樂段最後一個八拍只有 1 拍、後面接口號段，段交界也不疊', async () => {
	await setViewport(1440, 900);
	// 音樂 1：16 個八拍、最後一個八拍 1 拍，後面接口號段（「0 秒」緊貼在前一段最後的號碼旁邊）
	await openPracticeFlow(`flow = core.updateSegment(flow, 's1', { eights: 16, lastBeats: 1 }).flow;
		flow = core.addSegment(flow, 'chant').flow;`);
	const seen = {};
	seen.原本 = await rulerOverlaps();
	for (let i = 0; i < 12; i++) await js(`document.querySelector('.timeline [aria-label="時間軸縮小"]').click()`);
	await sleep(200);
	seen.最小 = await rulerOverlaps();
	seen.倍數 = await js(`return document.querySelector('.timeline .zoom-val').textContent`);
	const ok = Object.values(seen).every((v) => typeof v === 'string' || (v.字 > 0 && v.疊到的.length === 0));
	return { ok, value: seen };
});

await check('八拍尺上口號段的「0 秒」只有一行，不斷成兩行（#210）', async () => {
	await setViewport(1440, 900);
	await openPracticeFlow(`flow = core.addSegment(flow, 'chant').flow;`);
	const v = await js(`const s = [...document.querySelectorAll('.timeline .ruler .tk span')].find((s) => s.textContent.trim() === '0 秒');
		if (!s) return null;
		const range = document.createRange(); range.selectNodeContents(s);
		const tops = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
		return { 行數: tops.size, 高: Math.round(s.getBoundingClientRect().height) };`);
	return { ok: !!v && v.行數 === 1, value: v ?? '找不到「0 秒」' };
});

await check('兩張站位只差 2 拍：沒選到、滑鼠沒移上去時 ✕ 不蓋在縮圖上（放滿和 ×1 都是）', async () => {
	await setViewport(1440, 900);
	// libSample 150 BPM：2 拍 0.8 秒
	await openPracticeFlow(`flow = core.insertFormation(flow, 4.8).flow; flow = core.insertFormation(flow, 5.6).flow;`);
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
	const covered = () =>
		js(`return [...document.querySelectorAll('.film .th')].flatMap((th, i) => {
			const r = th.getBoundingClientRect();
			const pick = th.querySelector('.pick');
			// 縮圖上的四個點：右上角（✕ 的地方）、中間、左下、右下
			const pts = [[r.right - 6, r.top + 6], [r.left + r.width / 2, r.top + r.height / 2], [r.left + 4, r.bottom - 4], [r.right - 4, r.bottom - 4]];
			return pts.some(([x, y]) => { const el = document.elementFromPoint(x, y); return !el || !pick.contains(el); })
				? ['站位 ' + (i + 1) + '（寬 ' + Math.round(r.width) + '）'] : [];
		});`);
	const seen = { 放滿: await covered() };
	await js(`const z = () => document.querySelector('.timeline .zoom-val').textContent;
		for (let i = 0; i < 20 && z() !== '×1.0'; i++) {
			document.querySelector('.timeline [aria-label="時間軸縮小"]').click();
			await new Promise((r) => setTimeout(r, 50));
		}`);
	await sleep(200);
	seen['×1'] = await covered();
	seen.倍數 = await js(`return document.querySelector('.timeline .zoom-val').textContent`);
	return { ok: seen.放滿.length === 0 && seen['×1'].length === 0 && seen.倍數 === '×1.0', value: seen };
});

await check('#432 滑鼠點過「時間軸縮小」再按真的空白鍵：跟一般網頁一樣再按一次（又縮小一次），不播放（U131）', async () => {
	await setViewport(1440, 900);
	await openSample();
	const btn = await js(`const r = document.querySelector('.timeline [aria-label="時間軸縮小"]').getBoundingClientRect();
		return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`);
	await click(btn.x, btn.y);
	const zoom = () => js(`return document.querySelector('.timeline .zoom-val').textContent`);
	const before = await zoom();
	const focused = await js(`return document.activeElement?.getAttribute('aria-label')`);
	for (const type of ['keyDown', 'keyUp'])
		await send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: type === 'keyDown' ? ' ' : undefined });
	await sleep(300);
	const playing = await js(`return !!document.querySelector('button[aria-label="暫停"]')`);
	const after = await zoom();
	await js(`document.querySelector('button[aria-label="暫停"]')?.click()`);
	return { ok: focused === '時間軸縮小' && !playing && after !== before, value: { 焦點: focused, 播放: playing, 倍數: `${before} → ${after}` } };
});

/** 真的滾輪，按著修飾鍵（CDP modifiers：2 Ctrl、4 ⌘、8 Shift）。 */
const wheelWith = async (x, y, deltaY, modifiers) => {
	await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY, modifiers });
	await sleep(200);
};
const fieldViewBox = () => js(`return document.querySelector('svg.field').getAttribute('viewBox')`);

await check('場地放大後：滾輪是平移、倍數不變；⌘＋滾輪才縮放', async () => {
	await setViewport(1440, 900);
	await openSample();
	await hitAndClick('.rail button[aria-label="放大"]');
	await hitAndClick('.rail button[aria-label="放大"]');
	const f = await rectOf('svg.field');
	const seen = { 倍數: [await zoomText()], 畫面: [await fieldViewBox()] };
	await wheelWith(f.x, f.y, 120, 0);
	seen.倍數.push(await zoomText());
	seen.畫面.push(await fieldViewBox());
	await wheelWith(f.x, f.y, -120, 4);
	seen.倍數.push(await zoomText());
	const [a, b, c] = seen.倍數;
	return { ok: a === b && seen.畫面[0] !== seen.畫面[1] && c !== b, value: seen };
});

await check('場地放大後拖人到畫面邊上停著：自動捲', async () => {
	await setViewport(1440, 900);
	await openSample();
	for (let i = 0; i < 3; i++) await hitAndClick('.rail button[aria-label="放大"]');
	const p = await js(`const svg = document.querySelector('svg.field').getBoundingClientRect();
		const d = [...document.querySelectorAll('svg.field [data-member-id]')].map((g) => g.getBoundingClientRect())
			.find((r) => r.left > svg.left + 80 && r.right < svg.right - 80 && r.top > svg.top + 80 && r.bottom < svg.bottom - 80);
		return d ? { x: d.left + d.width / 2, y: d.top + d.height / 2, right: svg.right } : null;`);
	if (!p) return { ok: false, value: '放大後畫面裡沒有人' };
	const before = await fieldViewBox();
	await mouse('mousePressed', p.x, p.y);
	await mouse('mouseMoved', p.x + 10, p.y);
	await mouse('mouseMoved', p.right - 4, p.y);
	await sleep(600);
	const after = await fieldViewBox();
	await mouse('mouseReleased', p.right - 4, p.y, 0);
	return { ok: before !== after, value: { 按下時: before, 拖到右邊停一下: after } };
});

// ---------- ✋ 平移、按住 H、格號（#227） ----------

/** 場地上一個空白處（最上面的東西不是人）的螢幕座標：從場地中間附近找。 */
const emptyFieldPoint = () =>
	js(`const s = document.querySelector('svg.field').getBoundingClientRect();
		for (let dy = 0; dy < s.height / 3; dy += 7) for (const sy of [1, -1]) for (let dx = 0; dx < s.width / 3; dx += 7) for (const sx of [1, -1]) {
			const x = s.left + s.width / 2 + sx * dx, y = s.top + s.height / 2 + sy * dy;
			const el = document.elementFromPoint(x, y);
			if (el && el.closest('svg.field') && !el.closest('[data-member-id], [data-clash]')) return { x, y };
		}
		return null;`);
/** 真的滑鼠從空白處往左拖 120px；回傳拖到一半有沒有框選的框、畫面範圍前後。 */
async function dragEmptyField() {
	const p = await emptyFieldPoint();
	if (!p) return { 找不到空白處: true };
	const before = await fieldViewBox();
	await mouse('mousePressed', p.x, p.y);
	await mouse('mouseMoved', p.x - 20, p.y);
	await mouse('mouseMoved', p.x - 120, p.y);
	await sleep(100);
	const lasso = await js(`return !!document.querySelector('[data-lasso]')`);
	await mouse('mouseReleased', p.x - 120, p.y, 0);
	await sleep(100);
	return { 框選: lasso, 移了: before !== (await fieldViewBox()) };
}
const hKey = async (type) => {
	await send('Input.dispatchKeyEvent', { type, key: 'h', code: 'KeyH', windowsVirtualKeyCode: 72, text: type === 'keyDown' ? 'h' : undefined });
	await sleep(100);
};

await check('放大後開 ✋ 拖空白處：看到的範圍移動、沒有框選；再按 ✋ 拖空白處是框選', async () => {
	await setViewport(1440, 900);
	await openSample();
	await hitAndClick('.rail button[aria-label="放大"]');
	await hitAndClick('.rail button[aria-label="放大"]');
	const seen = { 點得到: (await hitAndClick('.rail button[aria-label="平移"]')).self };
	seen.開著 = await dragEmptyField();
	await hitAndClick('.rail button[aria-label="平移"]');
	seen.關掉 = await dragEmptyField();
	const ok = seen.點得到 && seen.開著.移了 && !seen.開著.框選 && !seen.關掉.移了 && seen.關掉.框選;
	return { ok, value: seen };
});

await check('放大後按 ✋：看得出來按下去了（底色、框跟沒按不一樣），再按一次變回原樣；按住 H 時也一樣變色，放開變回來', async () => {
	await setViewport(1440, 900);
	await openSample();
	await hitAndClick('.rail button[aria-label="放大"]');
	await hitAndClick('.rail button[aria-label="放大"]');
	// 滑鼠移開，量的是按下去的樣子，不是滑過去的樣子
	const look = async () => {
		await mouse('mouseMoved', 5, 5, 0);
		await sleep(200);
		return js(`const s = getComputedStyle(document.querySelector('.rail button[aria-label="平移"]'));
			return [s.backgroundColor, s.borderColor, s.boxShadow, s.color].join(' | ');`);
	};
	const off = await look();
	await hitAndClick('.rail button[aria-label="平移"]');
	const on = await look();
	await hitAndClick('.rail button[aria-label="平移"]');
	const back = await look();
	await hKey('keyDown');
	const holdH = await look();
	await hKey('keyUp');
	const letGo = await look();
	const ok = on !== off && back === off && holdH === on && letGo === off;
	return { ok, value: { 沒按: off, 按下去: on, 再按一次: back, 按住H: holdH, 放開H: letGo } };
});

await check('放大後按住 H 拖空白處：看到的範圍移動、沒有框選；放開 H 拖空白處是框選', async () => {
	await setViewport(1440, 900);
	await openSample();
	await hitAndClick('.rail button[aria-label="放大"]');
	await hitAndClick('.rail button[aria-label="放大"]');
	await hKey('keyDown');
	const seen = { 按住H: await dragEmptyField() };
	await hKey('keyUp');
	seen.放開H = await dragEmptyField();
	const ok = seen.按住H.移了 && !seen.按住H.框選 && !seen.放開H.移了 && seen.放開H.框選;
	return { ok, value: seen };
});

/**
 * 格號跟格子對得上：每個看得到的格號，中心在它那一格裡（直放：前後範圍，正面起；橫放：左右範圍，左起）。
 * 墊子的螢幕外框照格數切成格子。
 */
const cellNumbersOff = () =>
	js(`const mat = document.querySelector('svg.field rect.mat').getBoundingClientRect();
		const svg = document.querySelector('svg.field').getBoundingClientRect();
		const els = [...document.querySelectorAll('svg.field [data-cell-number]')];
		const shown = els.filter((t) => { const r = t.getBoundingClientRect(); return r.top >= svg.top && r.bottom <= svg.bottom && r.left >= svg.left && r.right <= svg.right; });
		// 號碼排成直的一排（直放，寫在左邊）還是橫的一排（橫放，寫在後面）：放大後固定在畫面邊上時，不一定在墊子外面
		const xs = els.map((t) => t.getBoundingClientRect().left);
		const side = Math.max(...xs) - Math.min(...xs) < 1;
		const bad = shown.flatMap((t) => {
			const r = t.getBoundingClientRect(), k = Number(t.textContent), n = els.length;
			const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
			const [lo, hi, v] = side
				? [mat.bottom - (k * mat.height) / n, mat.bottom - ((k - 1) * mat.height) / n, cy]
				: [mat.left + ((k - 1) * mat.width) / n, mat.left + (k * mat.width) / n, cx];
			return v > lo && v < hi ? [] : [{ 格號: k, 中心: Math.round(v), 那一格: [Math.round(lo), Math.round(hi)] }];
		});
		return { 看得到幾個: shown.length, 對不上: bad };`);

await check('格號跟格子對得上：直放、橫放，整個場地和放大後都是', async () => {
	await setViewport(1440, 900);
	const seen = {};
	await openSample();
	seen.範例整個 = await cellNumbersOff();
	for (let i = 0; i < 3; i++) await hitAndClick('.rail button[aria-label="放大"]');
	seen.範例放大 = await cellNumbersOff();
	await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
	await waitFor(() => js(`return !!window.__svelte && !!document.querySelector('.home-open input[type=file]')`));
	await sleep(300);
	await js(`const core = await import('/src/lib/core/index.ts');
		let f = core.createFlow({ name: '橫放', field: { strips: 5, layout: 'horizontal' } }).flow;
		const input = document.querySelector('.home-open input[type=file]');
		const dt = new DataTransfer();
		dt.items.add(new File([core.writeFlowFile(f, {})], '橫放.zip', { type: 'application/zip' }));
		input.files = dt.files;
		input.dispatchEvent(new Event('change', { bubbles: true }));`);
	await waitFor(() => js(`return !!document.querySelector('.rail')`));
	await sleep(500);
	seen.橫放整個 = await cellNumbersOff();
	for (let i = 0; i < 3; i++) await hitAndClick('.rail button[aria-label="放大"]');
	seen.橫放放大 = await cellNumbersOff();
	const v = Object.values(seen);
	const ok = v.every((s) => s.看得到幾個 > 0 && s.對不上.length === 0) && seen.範例整個.看得到幾個 === 7 && seen.橫放整個.看得到幾個 === 7;
	return { ok, value: seen };
});

await check('左欄捲到底，「版面回原狀」還固定在上面點得到', async () => {
	await setViewport(1440, 1000);
	await openSample();
	await js(`const s = document.querySelector('[aria-label="場地和時間軸的分界"]');
		for (let i = 0; i < 40; i++) s.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));`);
	await sleep(300);
	const rail = await rectOf('.rail');
	await wheel(rail.x, rail.y, 2000);
	const res = await js(`const rail = document.querySelector('.rail');
		const b = [...rail.querySelectorAll('button')].find((x) => x.textContent.trim() === '版面回原狀');
		if (!b) return { ok: false, value: '沒有「版面回原狀」' };
		const r = b.getBoundingClientRect();
		const rr = rail.getBoundingClientRect();
		const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
		return { ok: rail.scrollTop > 0 && !!top && b.contains(top) && r.top >= rr.top - 1,
			value: { 左欄捲了: rail.scrollTop, 按鈕: [Math.round(r.top), Math.round(r.bottom)], 左欄: [Math.round(rr.top), Math.round(rr.bottom)], 中心點上面是: top ? top.outerHTML.slice(0, 80) : null } };`);
	// 拖過的高度存在這台電腦，下一條檢查不要受影響
	await js(`document.querySelector('[aria-label="場地和時間軸的分界"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
	return res;
});

// ---------- 選單和小窗不跑出畫面（#141） ----------

/** 中心點最上面的東西是不是它自己（先捲進它所在的小窗裡看得到的地方）。 */
const centersHit = (selector) =>
	js(`return [...document.querySelectorAll(${JSON.stringify(selector)})].map((b) => {
		b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
		const r = b.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
		return [b.getAttribute('aria-label') || b.textContent.trim(), !!t && b.contains(t), t ? t.outerHTML.slice(0, 50) : '畫面外']; })
		.filter(([, ok]) => !ok);`);

await check('1180×813、6 個人：最後一個人的任務角色選單整個看得到，「＋自訂任務角色…」點得到', async () => {
	await setViewport(1180, 813);
	const of = `((r) => { if (r.kind !== 'ok') throw new Error(JSON.stringify(r)); return r.flow; })`;
	await openPracticeFlow(`flow = ${of}(core.addMembers(flow, [{ name: '小C', gender: 'M', globalRole: 'base' }, { name: '小D', gender: 'F', globalRole: 'base' }]));
		flow = ${of}(core.addAction(flow, { segmentId: 's1', category: 'stunt', name: '六人', start: 16, length: 16, note: '',
			members: flow.members.map((m) => ({ memberId: m.id, role: null })) }));`);
	await js(`document.querySelector('[data-action-id="x2"]').click()`);
	await waitFor(() => js(`return document.querySelectorAll('.action-form [role=combobox]').length === 6`));
	await js(`[...document.querySelectorAll('.action-form [role=combobox]')].at(-1).classList.add('last-pick')`);
	// 最後一個人捲到右邊欄的各個高度（越下面，選單往下開越容易被裁掉）
	const bad = [];
	for (const k of [0.5, 0.8, 0.95]) {
		await js(`document.activeElement?.blur()`);
		await sleep(100);
		const at = await scrollPanelTo('.last-pick', k);
		const p = await rectOf('.last-pick');
		await click(p.x, p.y);
		const res = await cornersVisible('[role=listbox]');
		const miss = await centersHit('[role=listbox] [role=option]');
		if (!res.ok || miss.length) bad.push({ 選單在右邊欄的: at, ...res.value, 點不到的: miss });
	}
	return { ok: bad.length === 0, value: bad };
});

await check('1024×768 在最上面和最下面的八拍點一拍：拍點小窗整個在畫面裡，每顆按鈕中心點到的是它自己', async () => {
	await setViewport(1024, 768);
	// 三個八拍長的動作 x2：拍點格子有三排
	await openPracticeFlow(`flow = core.addAction(flow, { segmentId: 's1', category: 'jump', name: '長', start: 16, length: 48, note: '',
		members: [{ memberId: 'm1', role: null }] }).flow;`);
	await js(`document.querySelector('[data-action-id="x2"]').click()`);
	await waitFor(() => js(`return document.querySelectorAll('.cues .row').length === 3`));
	await js(`const rows = [...document.querySelectorAll('.cues .row')];
		rows[0].querySelector('.cell:not(:disabled)').classList.add('top-cell');
		[...rows.at(-1).querySelectorAll('.cell:not(:disabled)')].at(-1).classList.add('bottom-cell');`);
	const bad = [];
	for (const cell of ['.top-cell', '.bottom-cell']) {
		for (const k of [0.1, 0.5, 0.9]) {
			await js(`if (document.querySelector('.cues .pop')) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
			await sleep(100);
			const at = await scrollPanelTo(cell, k);
			const p = await rectOf(cell);
			await click(p.x, p.y);
			await sleep(200);
			const box = await js(`const r = document.querySelector('.cues .pop').getBoundingClientRect();
				return { ok: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth,
					小窗: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], 畫面: [innerWidth, innerHeight] };`);
			const miss = await centersHit('.cues .pop button');
			if (!box.ok || miss.length) bad.push({ 點的: cell, 在右邊欄的: at, ...box, 點不到的: miss });
		}
	}
	return { ok: bad.length === 0, value: bad };
});

await check('段設定：BPM 被擋、紅字出現前後，對話框上緣不動（#163）', async () => {
	await setViewport(1440, 1200);
	// 新建一支流程（不用開檔），在最後加一個音樂段：段設定自己打開
	await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
	// 頁面還沒接上（hydrate）時按建立會變成一般的表單送出：沒進編輯畫面就再按一次
	await waitFor(async () => {
		await js(`const name = document.querySelector('.new-flow input[aria-label="流程名字"]');
			if (!name) return;
			name.value = '版面'; name.dispatchEvent(new Event('input', { bubbles: true }));
			document.querySelector('.new-flow button[type=submit]').click();`);
		await sleep(500);
		return js(`return !!document.querySelector('button[aria-label="在最後加一段"]')`);
	});
	await js(`document.querySelector('button[aria-label="在最後加一段"]').click();
		await new Promise((r) => setTimeout(r, 50));
		[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '＋音樂段').click();`);
	await waitFor(() => js(`return !!document.querySelector('.seg-dialog')`));
	await sleep(200);
	const top = () => js(`return Math.round(document.querySelector('.seg-dialog').getBoundingClientRect().top)`);
	const before = await top();
	await js(`const i = [...document.querySelectorAll('.seg-dialog label')].find((l) => l.textContent.trim().startsWith('BPM')).querySelector('input');
		i.value = '999'; i.dispatchEvent(new Event('change', { bubbles: true }));`);
	await sleep(200);
	const alert = await js(`return document.querySelector('.seg-dialog [role=alert]')?.textContent ?? null`);
	const after = await top();
	return { ok: !!alert && before === after, value: { 上緣: `${before} → ${after}`, 紅字: alert } };
});

await check('色條：用 Tab 停在選到的色條上，跟滑鼠點選的樣子不一樣（焦點框是青色外框，不被選取的框蓋掉）', async () => {
	await setViewport(1440, 900);
	await openPracticeFlow();
	const bar = '[data-lane="m1"] [data-action-id="x1"]';
	const look = () =>
		js(`const el = document.querySelector('${bar}'), s = getComputedStyle(el);
			return { 焦點: document.activeElement === el, 看得到焦點: el.matches(':focus-visible'),
				外框: s.outlineStyle === 'none' ? 'none' : s.outlineWidth + ' ' + s.outlineStyle + ' ' + s.outlineColor + ' offset ' + s.outlineOffset,
				陰影: s.boxShadow };`);
	const tab = async (shift) => {
		for (const type of ['keyDown', 'keyUp'])
			await send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: shift ? 8 : 0 });
		await sleep(150);
	};
	const p = await rectOf(bar);
	await click(p.x, p.y);
	const clicked = await look();
	await tab(false);
	await tab(true);
	const tabbed = await look();
	const ok =
		clicked.焦點 && !clicked.看得到焦點 && tabbed.焦點 && tabbed.看得到焦點 &&
		tabbed.外框 !== clicked.外框 && tabbed.外框.includes('rgb(25, 180, 216)');
	return { ok, value: { 滑鼠點選: clicked, Tab回來: tabbed } };
});

// iPad 的 Safari 說自己是 Mac，用觸控點分出來（offline-store.ts 的 isVolatileSafari）
for (const [w, h, device, userAgent] of [
	[390, 844, 'iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'],
	[768, 1024, 'iPad', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15'],
	[1024, 768, 'iPad', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15']
])
await check(`${w}×${h} ${device} Safari 雲端流程練習頁（#260）：傳不上去的提示條、記好後滑上來的「加到主畫面」提醒，不蓋住記錄的按鈕；捲到底按鈕在提醒上面`, async () => {
	await setTouchViewport(w, h);
	await send('Emulation.setUserAgentOverride', { userAgent });
	// vite dev 沒有伺服器：房間的 WebSocket 一連就斷（連不上），/api/me、流程照假的回，所以是「傳不上去（伺服器沒回應）」
	const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', {
		source: `window.WebSocket = class { static OPEN = 1; readyState = 0; constructor() { setTimeout(() => this.onclose?.({}), 20); } send() {} close() {} };`
	});
	await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
	await waitFor(() => js(`return !!window.__svelte`));
	const flow = await js(`const { libSample } = await import('/src/lib/test-flows.ts'); return libSample();`);
	fakeApi = {
		'/api/me': { email: 'lin@example.com', name: '林教練', isAdmin: false },
		'/api/flows': { mine: [], shared: [{ id: 'c1', name: '測試', updatedAt: '2026-11-06T07:20:00.000Z', ownerName: '王教練', ownerDisabled: false, role: 'recorder' }] },
		'/api/flows/c1': { id: 'c1', flow, step: 0, updatedAt: '2026-11-06T07:20:00.000Z', role: 'recorder', records: [] }
	};
	await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/*' }] });
	try {
		await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
		await waitFor(() => js(`return !!window.__svelte && !!document.querySelector('.cloud-list .recent-open')`), 50);
		await js(`document.querySelector('.cloud-list .recent-open').click()`);
		await waitFor(() => js(`return !!document.querySelector('.topbar')`), 50);
		await js(`[...document.querySelectorAll('.topbar .view button')].find((b) => b.textContent.trim() === '練習').click()`);
		await waitFor(() => js(`return [...document.querySelectorAll('.practice .bar')].some((b) => b.textContent.includes('傳不上去'))`), 50);
		await js(`document.querySelector('.card button[aria-label$="失敗"]').click()`);
		await sleep(100);
		await js(`document.querySelector('.card .save').click()`);
		await waitFor(() => js(`return !!document.querySelector('.sheet')`), 30);
		await sleep(400);
		const r = await js(`const practice = document.querySelector('.practice');
			const sheet = document.querySelector('.sheet').getBoundingClientRect();
			const bar = document.querySelector('.practice .bar').getBoundingClientRect();
			const hit = (b) => { const r = b.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!top && b.contains(top); };
			const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
			practice.scrollTop = 0;
			const buttons = [...document.querySelectorAll('.card button')].filter((b) => b.checkVisibility());
			const underBar = buttons.filter((b) => overlaps(b.getBoundingClientRect(), bar)).map((b) => b.getAttribute('aria-label') ?? b.textContent.trim());
			// 捲到底：最下面那一排按鈕（最後一張卡的）在提醒上面、點得到（上面的往上捲就看得到）
			practice.scrollTop = practice.scrollHeight;
			await new Promise((r) => setTimeout(r, 200));
			const lowest = Math.max(...buttons.map((b) => b.getBoundingClientRect().bottom));
			const bottomRow = buttons.filter((b) => b.getBoundingClientRect().bottom > lowest - 4);
			const covered = bottomRow.filter((b) => b.getBoundingClientRect().bottom > sheet.top || !hit(b)).map((b) => b.getAttribute('aria-label') ?? b.textContent.trim());
			const sheetButtons = [...document.querySelectorAll('.sheet button')].map((b) => b.textContent.trim() + (hit(b) ? '' : '（點不到）'));
			return { 提示條蓋到的: underBar, 提醒蓋到的: covered, 提醒的鈕: sheetButtons, 提醒在畫面裡: sheet.bottom <= innerHeight + 1 && sheet.left >= 0 && sheet.right <= innerWidth,
				溢出: document.scrollingElement.scrollWidth > innerWidth };`);
		const ok = !r.提示條蓋到的.length && !r.提醒蓋到的.length && r.提醒的鈕.join() === '下次再說,知道了' && r.提醒在畫面裡 && !r.溢出;
		return { ok, value: r };
	} finally {
		await send('Fetch.disable');
		fakeApi = null;
		await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
		await send('Emulation.setUserAgentOverride', { userAgent: '' });
		await clearTouch();
	}
});

// ---------- 登入、分享、一起記（#268）：手機、iPad 寬度 ----------

/** 手機、iPad（直的、橫的），觸控。 */
const TOUCH_SIZES = [[390, 844], [768, 1024], [1024, 768]];
/**
 * 頁面不溢出，而且 selector 的每個（看得到的）東西捲過去以後整個在畫面裡、中心點到的是它自己。
 * 回 { 溢出, 點不到 }：都空才算過。
 */
const allReachable = (selector) =>
	js(`const bad = [];
		for (const el of document.querySelectorAll(${JSON.stringify(selector)})) {
			if (!el.checkVisibility()) continue;
			el.scrollIntoView({ block: 'center', inline: 'nearest' });
			await new Promise((r) => setTimeout(r, 30));
			const r = el.getBoundingClientRect();
			const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			const inside = r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1;
			const self = !!top && (el.contains(top) || (el.labels && [...el.labels].some((l) => l.contains(top))));
			if (!inside || !self) bad.push((el.getAttribute('aria-label') || el.textContent.trim() || el.outerHTML).slice(0, 30) + (inside ? '（被蓋住）' : '（出畫面）'));
		}
		const out = [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect();
			return r.width && r.height && el.checkVisibility() && (r.right > innerWidth + 1 || r.left < -1); }).map((el) => el.outerHTML.slice(0, 60));
		return { 溢出: document.scrollingElement.scrollWidth > innerWidth ? out.slice(0, 4) : [], 點不到: bad };`);

await check('登入那幾頁（登入、忘記密碼、設密碼、我的帳號、管理使用者）在手機、iPad：不溢出，按鈕、欄位、連結都點得到', async () => {
	const bad = [];
	const long = '很長的名字'.repeat(4);
	const email = 'a-very-long-email-address-for-testing@example.com';
	fakeApi = {
		'/api/me': { email, name: long, isAdmin: true },
		'/api/password-link': { email, name: long, purpose: 'invite' },
		'/api/admin/users': [
			{ id: 1, name: long, email, status: { kind: 'active' }, me: true },
			{ id: 2, name: '王教練', email: 'wang@example.com', status: { kind: 'invited', hoursLeft: 23 }, me: false },
			{ id: 3, name: '陳小美', email: 'chen.xiaomei.long.address@example.com', status: { kind: 'inviteExpired' }, me: false },
			{ id: 4, name: '黃教練', email: 'huang@example.com', status: { kind: 'disabled', flows: 3 }, me: false }
		]
	};
	await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/*' }] });
	try {
		for (const [w, h] of TOUCH_SIZES) {
			await setTouchViewport(w, h);
			for (const [path, ready, signedOut] of [
				['/login', 'form button[type=submit]', true],
				// 已經登入了打開登入頁：寫登入的是誰、「回首頁」（#438 U141）
				['/login', '.already a.btn'],
				['/forgot-password', 'form button[type=submit]'],
				['/set-password#tok', 'form button[type=submit]'],
				['/account', 'form button'],
				['/users', 'table tbody tr:nth-child(4) button']
			]) {
				// 沒登入的登入頁：/api/me 不攔（vite dev 沒有伺服器，回的不是我是誰）
				fakeApi['/api/me'] = signedOut ? undefined : { email, name: long, isAdmin: true };
				await send('Page.navigate', { url: `http://127.0.0.1:${PORT}${path}` });
				const shown = await waitFor(() => js(`return !!window.__svelte && !!document.querySelector(${JSON.stringify(ready)})`), 30).catch(() => false);
				await sleep(200);
				const r = shown ? await allReachable('button, input, select, a') : { 沒出來: ready };
				if (!shown || r.溢出.length || r.點不到.length) bad.push({ 畫面: `${w}×${h}`, 頁: path, ...r });
			}
		}
	} finally {
		await send('Fetch.disable');
		fakeApi = null;
		await clearTouch();
	}
	return { ok: bad.length === 0, value: bad };
});

await check('帳號那幾頁：密碼欄跟 Email 欄一樣高、字一樣大（#438 U138）；我的帳號的 Email 看得出不能改，底色跟名字欄不一樣（U139）', async () => {
	const bad = [];
	const me = { email: 'lin@example.com', name: '林教練', isAdmin: false };
	fakeApi = { '/api/password-link': { email: me.email, name: me.name, purpose: 'invite' } };
	await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/*' }] });
	try {
		for (const [w, h] of [[390, 844], [1440, 900]]) {
			await setViewport(w, h);
			for (const [path, ready] of [['/login', '#login-password'], ['/set-password#tok', '#new-password'], ['/account', '#current-password']]) {
				fakeApi['/api/me'] = path === '/account' ? me : undefined;
				await send('Page.navigate', { url: `http://127.0.0.1:${PORT}${path}` });
				const shown = await waitFor(() => js(`return !!window.__svelte && !!document.querySelector(${JSON.stringify(ready)})`), 30).catch(() => false);
				if (!shown) { bad.push({ 畫面: w, 頁: path, 沒出來: ready }); continue; }
				await sleep(200);
				const r = await js(`const look = (el) => ({ 高: Math.round(el.getBoundingClientRect().height), 字: getComputedStyle(el).fontSize, 底色: getComputedStyle(el).backgroundColor });
					const email = look(document.querySelector('input[type=email]'));
					const passwords = [...document.querySelectorAll('input[type=password]')].map(look);
					const name = document.querySelector('section input:not([type])');
					return { email, passwords, 名字底色: name ? look(name).底色 : null };`);
				const same = r.passwords.length > 0 && r.passwords.every((p) => p.高 === r.email.高 && p.字 === r.email.字);
				const readonlyLooks = path !== '/account' || (r.名字底色 && r.名字底色 !== r.email.底色);
				if (!same || !readonlyLooks) bad.push({ 畫面: w, 頁: path, ...r });
			}
		}
	} finally {
		await send('Fetch.disable');
		fakeApi = null;
	}
	return { ok: bad.length === 0, value: bad };
});

await check('帳號名字最長（30 個字）：手機首頁、帳號頁的表頭不換行擠高、不左右捲，名字按鈕用「…」截掉，語言選單不被擠掉；一般長度（4 個字）的名字不截（#438 B23）', async () => {
	const bad = [];
	const long = '新北市立三重高中啦啦隊教練陳大文新北市立三重高中啦啦隊教練陳';
	await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/*' }] });
	try {
		for (const [w, h, name] of [[390, 844, long], [768, 1024, long], [390, 844, '小美教練']]) {
			fakeApi = { '/api/me': { email: 'lin@example.com', name, isAdmin: false }, '/api/flows': { mine: [], shared: [] } };
			await setViewport(w, h);
			for (const [path, bar] of [['/', '.home-bar'], ['/account', 'header.top']]) {
				await send('Page.navigate', { url: `http://127.0.0.1:${PORT}${path}` });
				const shown = await waitFor(() => js(`return !!window.__svelte && !!document.querySelector(${JSON.stringify(bar)} + ' [aria-haspopup=menu]')`), 30).catch(() => false);
				if (!shown) { bad.push({ 畫面: w, 頁: path, 沒出來: bar }); continue; }
				await sleep(200);
				const r = await js(`const bar = document.querySelector(${JSON.stringify(bar)});
					const name = bar.querySelector('[aria-haspopup=menu]');
					const language = bar.querySelector('select');
					return { 表頭高: Math.round(bar.getBoundingClientRect().height), 名字按鈕高: Math.round(name.getBoundingClientRect().height),
						名字截掉: name.scrollWidth > name.clientWidth || [...name.querySelectorAll('*')].some((e) => e.scrollWidth > e.clientWidth),
						語言選單擠掉: !!language && language.scrollWidth > language.clientWidth + 1,
						溢出: document.scrollingElement.scrollWidth > innerWidth };`);
				if (r.表頭高 > 72 || r.名字按鈕高 > 48 || r.名字截掉 !== (name === long) || r.語言選單擠掉 || r.溢出) bad.push({ 畫面: w, 頁: path, 名字: name.length, ...r });
			}
		}
	} finally {
		await send('Fetch.disable');
		fakeApi = null;
	}
	return { ok: bad.length === 0, value: bad };
});

// ---------- 管理使用者（#439） ----------

/** 管理使用者頁的假名單：n 個可以登入的人（第 1 個是自己），名字、email 一般長度；加上幾個長的。 */
const adminUsers = (n) => [
	...Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `教練${i + 1}`, email: `coach${i + 1}@example.com`, status: { kind: 'active' }, me: i === 0 })),
	{ id: n + 1, name: '新北市立三重高中啦啦隊教練', email: 'chen.xiaomei.long.address@example.com', status: { kind: 'inviteExpired' }, me: false },
	{ id: n + 2, name: '黃教練', email: 'huang@example.com', status: { kind: 'disabled', flows: 3 }, me: false }
];

/** 打開 /users（fakeApi 要先設好），等表出來。 */
async function openUsers() {
	await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/users` });
	await waitFor(() => js(`return !!window.__svelte && !!document.querySelector('table tbody tr')`), 30);
	await sleep(200);
}

await check('管理使用者：名單 40 多人，對最下面的人按「寄重設密碼信」，做好了的綠字在畫面裡；最後一列的按鈕捲得到、不被綠字蓋住（#439 U31）', async () => {
	const bad = [];
	const users = adminUsers(42);
	fakeApi = { '/api/me': { email: 'coach1@example.com', name: '教練1', isAdmin: true }, '/api/admin/users': users, '/api/admin/users/42/send-reset': {} };
	await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/*' }] });
	try {
		for (const [w, h] of [[1440, 900], [390, 844]]) {
			await setViewport(w, h);
			await openUsers();
			const button = await js(`const b = [...document.querySelectorAll('tbody tr')][41].querySelector('button');
				b.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 100));
				const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, 字: b.textContent.trim() }`);
			await click(button.x, button.y);
			await sleep(300);
			const r = await js(`const s = document.querySelector('[role=status]');
				const r = s?.getBoundingClientRect();
				return { 綠字: s?.textContent ?? null, 在畫面裡: !!r && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth };`);
			const reach = await allReachable('tbody tr:last-child button');
			if (!r.綠字 || !r.在畫面裡 || reach.點不到.length || reach.溢出.length) bad.push({ 畫面: `${w}×${h}`, 按了: button.字, ...r, ...reach });
		}
	} finally {
		await send('Fetch.disable');
		fakeApi = null;
	}
	return { ok: bad.length === 0, value: bad };
});

await check('管理使用者：手機上名字、email 不被擠成一字一行（一列一張卡片）；電腦上同一列每格的底線對齊（#439 U156）', async () => {
	const bad = [];
	fakeApi = { '/api/me': { email: 'coach1@example.com', name: '教練1', isAdmin: true }, '/api/admin/users': adminUsers(3) };
	await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/*' }] });
	try {
		for (const [w, h] of [[390, 844], [1440, 900]]) {
			await setViewport(w, h);
			await openUsers();
			const rows = await js(`const lines = (el) => { const r = document.createRange(); r.selectNodeContents(el);
					return new Set([...r.getClientRects()].filter((c) => c.width).map((c) => Math.round(c.top))).size; };
				return [...document.querySelectorAll('tbody tr')].map((tr) => {
					const cells = [...tr.children].map((td) => td.getBoundingClientRect());
					return { 名字: tr.children[0].textContent.trim(), 名字寬: Math.round(cells[0].width), 名字行數: lines(tr.children[0].firstElementChild ?? tr.children[0]),
						email行數: lines(tr.children[1]), 底: cells.map((c) => Math.round(c.bottom)) };
				});`);
			for (const r of rows) {
				const ok = w < 600 ? r.名字寬 >= 300 && r.名字行數 <= 2 && r.email行數 <= 2 : new Set(r.底).size === 1;
				if (!ok) bad.push({ 畫面: `${w}×${h}`, ...r });
			}
		}
	} finally {
		await send('Fetch.disable');
		fakeApi = null;
	}
	return { ok: bad.length === 0, value: bad };
});

/**
 * 用 role 打開雲端流程 c1（libSample：有能記的動作）。房間的 WebSocket 換成假的：連上就說 ready，
 * 送出去的記在 window.__sent，window.__ws.onmessage 能塞伺服器說的話。回收拾的函式。
 */
async function openCloudFlow(role) {
	const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', {
		source: `window.__sent = []; window.WebSocket = class { static OPEN = 1; readyState = 0;
			constructor() { window.__ws = this; setTimeout(() => { this.readyState = 1; this.onopen?.({});
				this.onmessage?.({ data: JSON.stringify({ kind: 'ready', step: 0 }) }); }, 20); }
			send(t) { window.__sent.push(JSON.parse(t)); } close() {} };`
	});
	const done = async () => {
		await send('Fetch.disable');
		fakeApi = null;
		await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
	};
	try {
		await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
		await waitFor(() => js(`return !!window.__svelte`));
		const flow = await js(`const { libSample } = await import('/src/lib/test-flows.ts'); return libSample();`);
		const at = '2026-11-06T07:20:00.000Z';
		fakeApi = {
			'/api/me': { email: 'lin@example.com', name: '林教練', isAdmin: false },
			'/api/flows': { mine: [], shared: [{ id: 'c1', name: '測試', updatedAt: at, ownerName: '王教練', ownerDisabled: false, role }] },
			'/api/flows/c1': { id: 'c1', flow, step: 0, updatedAt: at, role, records: [] },
			'/api/flows/c1/people': [
				{ userId: 1, name: '王教練', ...(role === 'owner' ? { email: 'wang@example.com' } : {}), role: 'owner', me: false, disabled: false },
				{ userId: 2, name: '林教練', email: 'lin@example.com', role, me: true, disabled: false },
				{ userId: 3, name: '很長的名字'.repeat(4), email: 'a-very-long-email-address-for-testing@example.com', role: 'recorder', me: false, disabled: true }
			],
			'/api/flows/c1/link': { token: 'abcdefghijklmnopqrstuvwxyz0123456789' }
		};
		await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/*' }] });
		await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
		await waitFor(() => js(`return !!window.__svelte && !!document.querySelector('.cloud-list .recent-open')`), 50);
		await js(`document.querySelector('.cloud-list .recent-open').click()`);
		await waitFor(() => js(`return !!document.querySelector('.topbar') && window.__ws?.readyState === 1`), 50);
		await sleep(300);
	} catch (e) {
		await done();
		throw e;
	}
	return done;
}

await check('分享對話框在手機、iPad（擁有者、編輯者）：不溢出，欄位、選單、複製、刪掉／離開、完成都點得到', async () => {
	const bad = [];
	try {
		for (const role of ['owner', 'editor']) {
			for (const [w, h] of TOUCH_SIZES) {
				await setTouchViewport(w, h);
				let done = null;
				try {
					done = await openCloudFlow(role);
					// 手機、直拿的 iPad 的「分享」收在選單裡（選單的小窗也在上方列裡面）；橫拿的 iPad 在上方列上
					await waitFor(() => js(`const find = () => [...document.querySelectorAll('.topbar button')].find((b) => b.textContent.trim() === '分享');
						if (!find() && !document.querySelector('.menu-pop')) { document.querySelector('.topbar .menu').click(); await new Promise((r) => setTimeout(r, 100)); }
						const b = find(); b?.click(); return !!b;`), 30);
					await waitFor(() => js(`return document.querySelectorAll('.share-dialog .people li').length === 3 && !!document.querySelector('.share-dialog .link-part')`), 30);
					await sleep(300);
					const r = await allReachable('.share-dialog button, .share-dialog input, .share-dialog select');
					const box = await js(`const r = document.querySelector('.share-dialog').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1;`);
					if (r.溢出.length || r.點不到.length || !box) bad.push({ 權限: role, 畫面: `${w}×${h}`, 對話框在畫面裡: box, ...r });
				} catch (e) {
					bad.push({ 權限: role, 畫面: `${w}×${h}`, 錯: String(e.message ?? e) });
				} finally {
					await done?.();
				}
			}
		}
	} finally {
		await clearTouch();
	}
	return { ok: bad.length === 0, value: bad };
});

await check('一起記全上在手機、iPad：記錄頁上方「王教練在記…」藍條、「加入這一次／開新的一次」框、全上表的「我記哪幾組」（別人拿著、在記、斷線了）不溢出，按鈕都點得到', async () => {
	const bad = [];
	const other = '王教練王教練王教練';
	try {
		for (const [w, h] of TOUCH_SIZES) {
			await setTouchViewport(w, h);
			let done = null;
			try {
				done = await openCloudFlow('recorder');
				await js(`[...document.querySelectorAll('.topbar .view button')].find((b) => b.textContent.trim() === '練習').click()`);
				// 別人（名字很長）在記今天的一次全上
				await js(`const now = new Date();
					const date = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
					window.__run = { id: 'r-other', date, startedAt: Date.now() - 60000 };
					window.__ws.onmessage({ data: JSON.stringify({ kind: 'runThroughs', runs: [{ ...window.__run,
						people: [{ name: '${other}', me: false, away: false }], keys: [] }] }) });`);
				await waitFor(() => js(`return [...document.querySelectorAll('.practice button')].some((b) => b.textContent.includes('加入，記別的組'))`), 30);
				await sleep(200);
				const bar = await allReachable('.practice .live button, .practice .run button');
				if (bar.溢出.length || bar.點不到.length) bad.push({ 畫面: `${w}×${h}`, 哪裡: '藍條', ...bar });
				// 按「＋ 記一次全上」：問加入還是開新的
				await js(`[...document.querySelectorAll('.practice button')].find((b) => b.textContent.trim() === '＋ 記一次全上').click()`);
				const asked = await waitFor(() => js(`return !!document.querySelector('.dialog.join')`), 20).catch(() => false);
				await sleep(200);
				const ask = asked ? await allReachable('.dialog.join button') : { 溢出: [], 點不到: ['沒有問加入還是開新的'] };
				if (ask.溢出.length || ask.點不到.length) bad.push({ 畫面: `${w}×${h}`, 哪裡: '加入這一次的框', ...ask });
				// 加入：伺服器說表上的組一半我記，一半王教練拿著（還沒點、在記、斷線了）
				await js(`[...document.querySelectorAll('.dialog.join button')].find((b) => b.textContent.includes('加入這一次')).click()`);
				await waitFor(() => js(`return !!document.querySelector('.picks') && window.__sent.some((m) => m.kind === 'runThrough')`), 30);
				await js(`const sent = window.__sent.filter((m) => m.kind === 'runThrough').at(-1);
					const all = sent.keys;
					const held = all.map((key, i) => i % 2 === 0
						? { key, userId: 2, name: '林教練', mine: true, touched: false, away: false }
						: { key, userId: 1, name: '${other}', mine: false, touched: i % 4 === 1, away: i % 4 === 3 });
					window.__ws.onmessage({ data: JSON.stringify({ kind: 'runThroughs', runs: [{ ...window.__run,
						people: [{ name: '${other}', me: false, away: false }, { name: '林教練', me: true, away: false }], keys: held }] }) });`);
				await sleep(400);
				const sheet = await js(`return { 組: document.querySelectorAll('.picks button').length,
					別人的: [...document.querySelectorAll('.picks button small')].filter((s) => s.textContent.includes('${other}')).length };`);
				const r = await allReachable('.picks button, section.sheet > footer button, .block .head button');
				if (!(sheet.組 >= 2) || !(sheet.別人的 >= 1) || r.溢出.length || r.點不到.length) bad.push({ 畫面: `${w}×${h}`, 哪裡: '我記哪幾組', ...sheet, ...r });
			} catch (e) {
				bad.push({ 畫面: `${w}×${h}`, 錯: String(e.message ?? e) });
			} finally {
				await done?.();
			}
		}
	} finally {
		await clearTouch();
	}
	return { ok: bad.length === 0, value: bad };
});

await check('從時間軸左下角的空白處一路拖到上方列：不會把介面上的字反白', async () => {
	await setViewport(1440, 900);
	await openPracticeFlow();
	await js(`getSelection().removeAllRanges()`);
	const from = await js(`const r = document.querySelector('.timeline-host').getBoundingClientRect(); return { x: r.left + 4, y: r.bottom - 4 };`);
	const to = await js(`const r = document.querySelector('.topbar').getBoundingClientRect(); return { x: r.right - 4, y: r.top + 4 };`);
	await mouse('mousePressed', from.x, from.y);
	for (let i = 1; i <= 10; i++) await mouse('mouseMoved', from.x + ((to.x - from.x) * i) / 10, from.y + ((to.y - from.y) * i) / 10);
	await mouse('mouseReleased', to.x, to.y, 0);
	await sleep(200);
	const text = await js(`return getSelection().toString()`);
	return { ok: text.trim() === '', value: { 反白的字: text.slice(0, 120) } };
});

// B01：欄位有焦點時畫面把它換掉，頁面不丟例外（丟了會由最後那條共用規則抓到）。
await check('欄位有焦點時畫面把它換掉（首頁名字欄按 Enter 建立、流程設定的名字欄按 Esc 關掉）：畫面照常換過去', async () => {
	await setViewport(1440, 900);
	await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
	await waitFor(() => js(`return !!window.__svelte && !!document.querySelector('.new-flow input[aria-label="流程名字"]')`));
	await sleep(300);
	// 頁面還沒接上（hydrate）時按 Enter 會變成一般的表單送出（網址多了 ?field=）：沒進編輯畫面就再打一次、再按一次
	const created = await waitFor(async () => {
		await js(`document.querySelector('.new-flow input[aria-label="流程名字"]')?.focus()`);
		await send('Input.insertText', { text: '例外測試' });
		await press('Enter');
		return waitFor(() => js(`return !!document.querySelector('.rail')`), 25).catch(() => false);
	}, 3).catch(() => false);
	await fromMenu('流程設定');
	await sleep(300);
	await js(`document.querySelector('.flow-dialog input[aria-label="流程名字"], .flow-dialog input').focus()`);
	await send('Input.insertText', { text: '2' });
	await press('Escape');
	const closed = await js(`return !document.querySelector('.flow-dialog')`);
	return { ok: created && closed, value: { 建立了: created, 流程設定關掉了: closed } };
});

await check('欄位有焦點時畫面把它換掉（站位名稱有焦點時刪掉這張站位、縮成手機寬）：畫面照常換過去', async () => {
	await setViewport(1440, 900);
	await openSample();
	const before = await js(`return document.querySelectorAll('.row.film .pick').length`);
	await js(`[...document.querySelectorAll('.row.film .pick')][1].click()`);
	await sleep(300);
	await js(`document.querySelector('.formation-name').focus()`);
	await send('Input.insertText', { text: '開場' });
	// 用 click() 不搶焦點：焦點還在名稱欄裡時整張站位被拿掉
	await js(`document.querySelector('[aria-label="刪除站位 2"]').click()`);
	await sleep(300);
	const after = await js(`return document.querySelectorAll('.row.film .pick').length`);
	await js(`[...document.querySelectorAll('.row.film .pick')].at(-1).click()`);
	await sleep(300);
	await js(`document.querySelector('.formation-name').focus()`);
	await send('Input.insertText', { text: '開場' });
	await setViewport(390, 844);
	const phone = await js(`return !!document.querySelector('.phone-view')`);
	await setViewport(1440, 900);
	return { ok: after === before - 1 && phone, value: { 刪之前幾張: before, 刪之後幾張: after, 縮窄後是手機畫面: phone } };
});

/** 有焦點的欄位：值、旁邊的字數（aria-describedby 指到的）、字數的顏色、紅色（--fail）是什麼顏色。 */
const fieldCount = (selector) =>
	js(`const i = document.querySelector(${JSON.stringify(selector)});
		const c = document.getElementById(i.getAttribute('aria-describedby'));
		const probe = document.createElement('i');
		probe.style.color = 'var(--fail)';
		document.body.append(probe);
		const fail = getComputedStyle(probe).color;
		probe.remove();
		return { value: i.value, count: c.textContent, color: getComputedStyle(c).color, fail, chars: [...new Intl.Segmenter().segment(i.value)].length };`);
/** 真的按 Tab 離開欄位。 */
// 會切字的是備註；名字類的欄位不切字，離開時擋下來說原因（#403 §3）
await check('字數上限（B20）：備註貼上、輸入法打超過上限，停在上限、計數變紅；按 Tab 離開後字還在。動作名稱打超過不切、計數變紅，離開時擋下來說原因', async () => {
	await setViewport(1440, 900);
	await openSample();
	await js(`document.querySelector('[data-action-id]').click()`);
	await sleep(300);
	const sel = 'textarea[aria-label="備註"]';
	const at = await rectOf(sel);
	await click(at.x, at.y);
	await js(`document.querySelector(${JSON.stringify(sel)}).select()`);
	await send('Input.insertText', { text: '一二三四五六七八九十'.repeat(21) });
	await sleep(200);
	const pasted = await fieldCount(sel);
	await press('Tab');
	const left = await fieldCount(sel);
	await js(`const i = document.querySelector(${JSON.stringify(sel)}); i.focus(); i.select();`);
	const ime = '字'.repeat(205);
	await send('Input.imeSetComposition', { text: ime, selectionStart: ime.length, selectionEnd: ime.length });
	await send('Input.insertText', { text: ime });
	await sleep(200);
	const composed = await fieldCount(sel);
	await press('Tab');
	const composedLeft = await fieldCount(sel);
	// 動作名稱：不切字，離開時退回原本的名字、寫原因
	const name = 'input[aria-label="名稱"]';
	await js(`const i = document.querySelector(${JSON.stringify(name)}); i.focus(); i.select();`);
	await send('Input.insertText', { text: '一二三四五六七八九十'.repeat(3) });
	await sleep(200);
	const longName = await fieldCount(name);
	await press('Tab');
	await sleep(200);
	const nameLeft = { ...(await fieldCount(name)), 原因: await js(`return document.body.textContent.includes('動作名稱最多 20 個字')`) };
	const ok =
		pasted.chars === 200 && pasted.count === '200/200' && pasted.color === pasted.fail &&
		left.chars === 200 && left.count === '200/200' &&
		composed.value === '字'.repeat(200) && composed.count === '200/200' && composedLeft.value === '字'.repeat(200) &&
		longName.chars === 30 && longName.count === '30/20' && longName.color === longName.fail &&
		nameLeft.chars <= 20 && nameLeft.原因;
	return { ok, value: { 貼上: pasted, 離開後: left, 輸入法: composed, 輸入法離開後: composedLeft, 名稱打太長: longName, 名稱離開後: nameLeft } };
});

await check('名字被退回（B28）：流程名字清成空白再離開，字數寫的是欄位裡留下來的字', async () => {
	await setViewport(1440, 900);
	await openSample();
	await fromMenu('流程設定');
	await sleep(300);
	const sel = '.flow-dialog input[aria-label="流程名字"]';
	await js(`const i = document.querySelector(${JSON.stringify(sel)}); i.focus(); i.select();`);
	await send('Input.insertText', { text: '   ' });
	await press('Tab');
	const after = await fieldCount(sel);
	await press('Escape');
	return { ok: after.value.trim() !== '' && after.count === `${after.chars}/40`, value: after };
});

await check('1440×900 播放頭停在走位條右端（點站位 2）：按住右端往左拖，拖到的是走位條的端點，不是播放頭', async () => {
	await setViewport(1440, 900);
	await openSample();
	await js(`[...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === '站位 2' || b.textContent.trim() === '站位 2').click()`);
	await sleep(300);
	const walk = '[data-lane="m1"] [data-walk]';
	const before = await js(`const w = document.querySelector('${walk}'); w.scrollIntoView({ block: 'center', inline: 'center' });
		const r = w.getBoundingClientRect(), ph = document.querySelector('[data-playhead-line]').getBoundingClientRect();
		return { left: r.left, right: r.right, y: r.top + r.height / 2, 播放頭: ph.left + ph.width / 2, 位置: document.querySelector('[aria-label="目前位置"]').textContent };`);
	await sleep(200);
	const x = before.right - 2;
	await mouse('mousePressed', x, before.y);
	for (const dx of [5, 15, 30]) { await mouse('mouseMoved', x - dx, before.y); await sleep(30); }
	await mouse('mouseReleased', x - 30, before.y, 0);
	await sleep(300);
	const after = await js(`const r = document.querySelector('${walk}').getBoundingClientRect();
		return { left: r.left, right: r.right, 位置: document.querySelector('[aria-label="目前位置"]').textContent };`);
	const ok = Math.abs(before.播放頭 - before.right) <= 2 && Math.abs(after.left - before.left) < 1 && after.right < before.right - 10 && after.位置 === before.位置;
	await js(`[...document.querySelectorAll('.topbar button')].find((b) => b.title.startsWith('復原')).click()`);
	return { ok, value: { 拖之前: before, 拖之後: after } };
});

await check('1440×900 40 人：時間軸往下捲到最後的泳道，站位列還在八拍尺下面，縮圖看得到', async () => {
	await setViewport(1440, 900);
	await openBigFlow();
	return js(`const t = document.querySelector('.timeline');
		t.scrollTop = t.scrollHeight;
		await new Promise((r) => setTimeout(r, 200));
		const ruler = document.querySelector('.timeline .ruler-row').getBoundingClientRect();
		const film = document.querySelector('.timeline .row.film').getBoundingClientRect();
		const thumb = document.querySelector('.timeline .row.film .th').getBoundingClientRect();
		const hit = document.elementFromPoint(thumb.left + thumb.width / 2, thumb.top + thumb.height / 2);
		const v = { 捲了: Math.round(t.scrollTop), 八拍尺下緣: Math.round(ruler.bottom), 站位列上緣: Math.round(film.top), 點縮圖點到縮圖: !!hit?.closest('.th') };
		t.scrollTop = 0;
		return { ok: v.捲了 > 0 && Math.abs(v.站位列上緣 - v.八拍尺下緣) <= 1 && v.點縮圖點到縮圖, value: v };`);
});

await check('1440×900 40 人：點場上最後一個人，泳道捲到他那一行（不藏在段列、八拍尺底下，不左右捲）；再點第一個人也是（#215）', async () => {
	await setViewport(1440, 900);
	await openBigFlow();
	const scroller = '.timeline';
	/** 那一行的名字在時間軸看得到的地方（扣掉黏在上面的段列、八拍尺）。 */
	const seen = (id) =>
		js(`const t = document.querySelector('${scroller}'), box = t.getBoundingClientRect();
			const lab = document.querySelector('[data-lane="${id}"] .lab').getBoundingClientRect();
			const head = document.querySelector('.ruler-row').getBoundingClientRect().bottom;
			return { 看得到: lab.top >= head - 1 && lab.bottom <= box.bottom + 1, 名字上緣: Math.round(lab.top), 尺下緣: Math.round(head),
				時間軸下緣: Math.round(box.bottom), 上下捲: Math.round(t.scrollTop), 左右捲: Math.round(t.scrollLeft) };`);
	const ids = await js(`return [...document.querySelectorAll('[data-lane]')].map((r) => r.dataset.lane)`);
	const [first, last] = [ids[0], ids.at(-1)];
	await js(`const t = document.querySelector('${scroller}'); t.scrollTop = 0; t.scrollLeft = 40;`);
	await sleep(200);
	const left = await js(`return Math.round(document.querySelector('${scroller}').scrollLeft)`);
	const tap = async (id) => {
		const p = await rectOf(`.field [data-member-id="${id}"]`);
		await click(p.x, p.y);
	};
	const before = await seen(last);
	await tap(last);
	const toLast = await seen(last);
	await tap(first);
	const toFirst = await seen(first);
	const ok = !before.看得到 && toLast.看得到 && toFirst.看得到 && toLast.左右捲 === left && toFirst.左右捲 === left;
	return { ok, value: { 點之前: before, 點最後一個: toLast, 再點第一個: toFirst } };
});

await check('1440×900 場上選到的人有明顯的框：選取框的線至少 2 px 粗、比圓點大一圈（#215）', async () => {
	await setViewport(1440, 900);
	await openSample();
	const p = await rectOf('.field [data-member-id="m1"]');
	await click(p.x, p.y);
	const m = await js(`const g = document.querySelector('.field [data-member-id="m1"]');
		const ring = g.querySelector('.ring'), dot = g.querySelector('circle.base, circle.top, rect.base, rect.top');
		if (!ring) return { 有框: false };
		const scale = g.getScreenCTM().a * g.querySelector('g').transform.baseVal[0].matrix.a;
		const s = getComputedStyle(ring);
		return { 有框: true, 線粗: +(parseFloat(s.strokeWidth) * scale).toFixed(1), 線色: s.stroke,
			多出來: +((ring.getBoundingClientRect().width - dot.getBoundingClientRect().width) / 2).toFixed(1) };`);
	return { ok: m.有框 && m.線粗 >= 2 && m.多出來 >= 3, value: m };
});

// ---------- 其他小項（#221） ----------

/**
 * 在頁面裡跑：contrast(el) 是 el 的字和它後面的底色的對比（WCAG，1 到 21）。
 * 底色從自己往外找，半透明的一層層疊上去；字的透明度（含外層的 opacity）也算進去。
 * 外層的框沒蓋到 el 的中心就不算它的底色（例：八拍尺上 1px 寬的刻度線，字寫在它旁邊）。
 */
const CONTRAST_JS = `
	const rgba = (c) => { const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p[3] ?? 1]; };
	const over = (top, bottom) => [0, 1, 2].map((i) => top[i] * top[3] + bottom[i] * (1 - top[3])).concat(1);
	const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
	const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
	const backdrop = (el) => { const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
		const covers = (e) => { const b = e.getBoundingClientRect(); return e === el || (x >= b.left && x <= b.right && y >= b.top && y <= b.bottom); };
		const layers = []; for (let e = el; e; e = e.parentElement) { if (e !== document.documentElement && e !== document.body && !covers(e)) continue; const c = rgba(getComputedStyle(e).backgroundColor); if (c && c[3] > 0) { layers.push(c); if (c[3] >= 1) break; } } return layers.reverse().reduce((bg, l) => over(l, bg), [255, 255, 255, 1]); };
	const contrast = (el) => { let op = 1; for (let e = el; e; e = e.parentElement) op *= Number(getComputedStyle(e).opacity);
		const c = rgba(getComputedStyle(el).color); const bg = backdrop(el); return +ratio(over([c[0], c[1], c[2], c[3] * op], bg), bg).toFixed(2); };
	const bgContrast = (a, b) => +ratio(backdrop(a), backdrop(b)).toFixed(2);`;

await check('上方列「重複」「節拍器」開著和關著一眼分得出來：開著的底色跟關著的對比至少 3:1，開著的字也看得清楚（4.5:1）（#221）', async () => {
	await setViewport(1440, 1000);
	await openSample();
	// 「重複」要有範圍或選著動作才按得下去：先選一個動作
	await js(`document.querySelector('[data-action-id]').click()`);
	await sleep(200);
	const m = await js(`${CONTRAST_JS}
		const out = {};
		for (const name of ['repeat', 'metronome']) {
			const label = document.querySelector('.toggle.' + name), input = label.querySelector('input');
			const state = () => ({ 底色: getComputedStyle(label).backgroundColor, 字: contrast(label) });
			if (input.checked) input.click();
			const off = state(); const offEl = label.cloneNode(true); label.after(offEl);
			input.click();
			const on = state();
			out[name] = { 關著: off, 開著: on, 開關底色對比: bgContrast(label, offEl), 真的打開: input.checked };
			offEl.remove();
			input.click();
		}
		return out;`);
	const ok = Object.values(m).every((t) => t.真的打開 && t.開關底色對比 >= 3 && t.開著.字 >= 4.5 && t.關著.字 >= 4.5);
	return { ok, value: m };
});

await check('1440×1000 字太淡的地方看得清楚（對比至少 4.5:1）：播放時間的總長、段列的 BPM 和秒數、右邊欄分頁的人數、泳道的號碼圓圈；號碼圓圈至少 20 px（#221）', async () => {
	await setViewport(1440, 1000);
	await openSample();
	const m = await js(`${CONTRAST_JS}
		const pick = { 總長: '.clock i', BPM和秒數: '.seg .meta', 分頁人數: '.tabs .count', 號碼圓圈: '[data-lane] .lab .no' };
		const out = {};
		for (const [k, sel] of Object.entries(pick)) out[k] = [...document.querySelectorAll(sel)].map(contrast);
		out.圓圈大小 = [...document.querySelectorAll('[data-lane] .lab .no')].map((el) => Math.round(el.getBoundingClientRect().height));
		return out;`);
	const { 圓圈大小, ...contrasts } = m;
	const ok = Object.values(contrasts).every((v) => v.length && v.every((x) => x >= 4.5)) && 圓圈大小.every((h) => h >= 20);
	return { ok, value: m };
});

/** 從 Tab 停在 start 上開始，一直按 Tab，記下停在 within 裡的每一格（離開 within 就停）。 */
async function tabStops(start, within) {
	await js(`document.querySelector(${JSON.stringify(start)}).focus()`);
	const stops = [];
	for (let i = 0; i < 40; i++) {
		const s = await js(`const a = document.activeElement; if (!a.closest(${JSON.stringify(within)})) return null;
			const r = a.getBoundingClientRect(); return { 名: a.getAttribute('aria-label') || a.textContent.trim().slice(0, 8), x: Math.round(r.left), y: Math.round(r.top + r.height / 2) };`);
		if (!s) break;
		stops.push(s);
		await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
		await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
		await sleep(60);
	}
	return stops;
}

for (const [w, h] of [[1440, 1000], [1920, 1080]]) {
	await check(`${w}×${h} 上方列的 Tab 照畫面順序：由上到下、同一行由左到右（#221）`, async () => {
		await setViewport(w, h);
		await openSample();
		const stops = await tabStops('.topbar .view button', '.topbar');
		// 同一行（中心高度差 20 px 以內）要往右；換行要往下
		const bad = stops.slice(1).filter((s, i) => {
			const p = stops[i];
			return Math.abs(s.y - p.y) <= 20 ? s.x <= p.x : s.y < p.y;
		});
		return { ok: stops.length > 8 && bad.length === 0, value: { 跳回去的: bad, 順序: stops.map((s) => `${s.名}@${s.x},${s.y}`).join(' → ') } };
	});
}

await check('1440×1000 選到的人站在場地後面（上方）時跳提示：提示不蓋住他（#221）', async () => {
	await setViewport(1440, 1000);
	// 小美站在場地正中間最後面（墊子後緣再往後一點，提示預設就在這裡）
	await openPracticeFlow(`flow = core.setPositions(flow, 'f1', { m1: [0, -core.fieldGeometry(flow.field).mat.height / 2 - 0.4] }).flow;`);
	// 先收起「已開啟」的提示（它也在那裡，會擋到滑鼠）
	await js(`document.querySelector('.field-toasts [aria-label="收起提示"]')?.click()`);
	await sleep(200);
	const p = await rectOf('.field [data-member-id="m1"]');
	await click(p.x, p.y);
	// 選到人按 Delete：提示「要刪動作，先點動作」
	await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
	await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
	await sleep(400);
	const m = await js(`const t = document.querySelector('.field-toasts .toast'); if (!t) return { 有提示: false };
		const a = t.getBoundingClientRect(), b = document.querySelector('.field [data-member-id="m1"]').getBoundingClientRect();
		const r = (x) => [Math.round(x.left), Math.round(x.top), Math.round(x.right), Math.round(x.bottom)];
		return { 有提示: true, 提示: r(a), 小美: r(b), 蓋住: a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom };`);
	return { ok: m.有提示 && !m.蓋住, value: m };
});

await check('1440×900 場地和時間軸的分界往上拖到底：場地那一塊至少還有 320 px 高（#221）', async () => {
	await setViewport(1440, 900);
	await openSample();
	await js(`const s = document.querySelector('[aria-label="場地和時間軸的分界"]');
		for (let i = 0; i < 60; i++) s.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));`);
	await sleep(300);
	const hgt = await js(`return Math.round(document.querySelector('main.field-host').getBoundingClientRect().height)`);
	await js(`document.querySelector('[aria-label="場地和時間軸的分界"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
	return { ok: hgt >= 320, value: `場地那一塊 ${hgt} px 高` };
});

// ---------- 撞位 ✕ 在圓點上面、只撞一下的紫段、走位條把手（#216） ----------

await check('1440×1000 小A 騰翻中衝過站著的小B（只撞到一個取樣點）：✕ 在小B 的圓點上面看得到，泳道的紫段至少 8 px 寬', async () => {
	await setViewport(1440, 1000);
	await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
	await waitFor(() => js(`return !!window.__svelte && !!document.querySelector('.home-open input[type=file]')`));
	await sleep(300);
	// 小A 從 [-7, 3] 跑到 [7, 3]，3.2 秒經過站在 [0, 3.3] 的小B：只撞到一個取樣點，✕ 畫在 [0, 3.15]，在小B 的圓點裡。
	await js(`const c = await import('/src/lib/core/index.ts');
		const of = (r) => { if (r.kind !== 'ok') throw new Error(JSON.stringify(r)); return r.flow; };
		let flow = of(c.createFlow({ name: '撞一下', field: { strips: 9, layout: 'vertical' } }));
		flow = of(c.addMembers(flow, ['小A', '小B'].map((name) => ({ name, gender: 'F', globalRole: 'base' }))));
		flow = of(c.addSegment(flow, 'music'));
		flow = of(c.setPositions(flow, 'f1', { m1: [-7, 3], m2: [0, 3.3] }));
		flow = of(c.insertFormation(flow, 4.8));
		flow = of(c.setPositions(flow, flow.formations[1].id, { m1: [7, 3] }));
		flow = of(c.addAction(flow, { segmentId: 's1', category: 'tumbling', name: '', start: 0, length: 24, note: '',
			members: [{ memberId: 'm1', role: null }] }));
		const input = document.querySelector('.home-open input[type=file]');
		const dt = new DataTransfer();
		dt.items.add(new File([c.writeFlowFile(flow, {})], '撞一下.zip', { type: 'application/zip' }));
		input.files = dt.files;
		input.dispatchEvent(new Event('change', { bubbles: true }));`);
	await waitFor(() => js(`return !!document.querySelector('.rail')`));
	await sleep(300);
	await js(`[...document.querySelectorAll('.row.film .pick')][1].click()`);
	await sleep(300);
	// ✕ 的中心和四條斜線上各一點（外框的 1/4、3/4）：最上面都是 ✕，不是圓點
	const mark = await js(`const x = document.querySelector('.field [data-clash]');
		if (!x) return { 有: false };
		const r = x.getBoundingClientRect();
		const dot = document.querySelector('.field [data-member-id="m2"]').getBoundingClientRect();
		const 疊在圓點上 = dot.left < r.right && dot.right > r.left && dot.top < r.bottom && dot.bottom > r.top;
		const pts = [[0.5, 0.5], [0.25, 0.25], [0.75, 0.75], [0.25, 0.75], [0.75, 0.25]];
		const 被蓋的點 = pts.filter(([fx, fy]) => document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy) !== x);
		return { 有: true, 疊在圓點上, 被蓋的點 };`);
	const seg = await js(`const s = document.querySelector('[data-lane="m1"] [data-walk-clash]');
		if (!s) return { 有: false };
		s.scrollIntoView({ block: 'center', inline: 'center' });
		await new Promise((r) => setTimeout(r, 150));
		const r = s.getBoundingClientRect();
		return { 有: true, 寬: Math.round(r.width * 10) / 10, 看得到: s.checkVisibility() && r.height > 0 };`);
	return {
		ok: mark.有 && mark.疊在圓點上 && mark.被蓋的點.length === 0 && seg.有 && seg.看得到 && seg.寬 >= 8,
		value: { 撞位記號: mark, 紫段: seg }
	};
});

await check('走位條兩端的把手：觸控（1024×768）時每個點得到的範圍都比滑鼠（1440×900）時寬', async () => {
	const ends = () => js(`return [...document.querySelectorAll('[data-walk] [data-end]')].map((e) => Math.round(e.getBoundingClientRect().width * 10) / 10);`);
	await setViewport(1440, 900);
	await openSample();
	const mouseW = await ends();
	await setTouchViewport(1024, 768);
	await openSample();
	const touchW = await ends();
	await clearTouch();
	const narrower = touchW.flatMap((w, i) => (w > mouseW[i] ? [] : [{ 第幾個: i, 滑鼠: mouseW[i], 觸控: w }]));
	return {
		ok: mouseW.length > 0 && touchW.length === mouseW.length && narrower.length === 0,
		value: { 幾個: [mouseW.length, touchW.length], 滑鼠最窄: Math.min(...mouseW), 觸控最窄: Math.min(...touchW), 沒變寬的: narrower.slice(0, 5) }
	};
});

// ---------- 選人工具列（#222） ----------

await check('1440×900 選到人：工具列浮在場地上面留給它的那一條，場地不跳；按「鏡像」後的提示不蓋住工具列；不選人後工具列只剩全隊那一項（N11）；工具列靠左（U78）', async () => {
	await setViewport(1440, 900);
	// 小美站在中線上：鏡像一定跳提示（位置都沒變）
	await openPracticeFlow();
	const fieldAt = () => js(`return ['.field-host svg.field', '.field-host .mat'].map((s) => {
		const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(','); });`);
	const before = await fieldAt();
	const d = await rectOf('.field-host [data-member-id="m1"]');
	await click(d.x, d.y);
	const bar = await js(`const b = document.querySelector('.field-host [role="toolbar"]');
		if (!b) return null;
		const r = b.getBoundingClientRect(), s = document.querySelector('.field-host .stage').getBoundingClientRect();
		return { 上: Math.round(r.top - s.top), 下緣: Math.round(r.bottom), 左: Math.round(r.left), 右: Math.round(r.right), 離左邊: Math.round(r.left - s.left) };`);
	const shown = await fieldAt();
	await js(`[...document.querySelectorAll('.field-host [role="toolbar"] button')].find((b) => b.textContent.trim() === '鏡像').click()`);
	await sleep(300);
	const toast = await js(`const t = [...document.querySelectorAll('.field-toasts > *')].find((e) => e.getClientRects().length);
		if (!t) return null; const r = t.getBoundingClientRect();
		return { 上: Math.round(r.top), 下: Math.round(r.bottom), 左: Math.round(r.left), 右: Math.round(r.right) };`);
	const apart = !!bar && !!toast && (toast.上 >= bar.下緣 || toast.左 >= bar.右 || toast.右 <= bar.左);
	await press('Escape');
	const hidden = {
		工具列: await js(`return [...document.querySelectorAll('.field-host [role="toolbar"] button')].map((b) => b.getAttribute('aria-label') ?? b.textContent.trim())`),
		場地: await fieldAt()
	};
	const same = [shown, hidden.場地].every((v) => String(v) === String(before));
	return {
		ok: !!bar && bar.上 >= 0 && bar.上 <= 8 && bar.離左邊 >= 0 && bar.離左邊 <= 8 && same && apart && hidden.工具列.length === 1 && /^全隊套用：跟第 \d+ 張一樣$/.test(hidden.工具列[0]),
		value: { 之前: before, 工具列出現: { 場地: shown, 工具列: bar }, 提示: toast, 收起: hidden }
	};
});

await check('1440×900 拖選到的人：工具列收起來，左上角的位置文字寫在場地上面那一條，不蓋到場地（N05）', async () => {
	await setViewport(1440, 900);
	await openPracticeFlow();
	const d = await rectOf('.field-host [data-member-id="m1"]');
	await click(d.x, d.y);
	await mouse('mousePressed', d.x, d.y);
	await mouse('mouseMoved', d.x + 20, d.y + 10);
	await mouse('mouseMoved', d.x + 40, d.y + 20);
	await sleep(100);
	const r = await js(`const box = (s) => { const e = document.querySelector(s); if (!e) return null;
			const r = e.getBoundingClientRect(); return { 左: Math.round(r.left), 右: Math.round(r.right), 上: Math.round(r.top), 下: Math.round(r.bottom) }; };
		return { 文字: box('.field-host .readout'), 工具列: box('.field-host [role="toolbar"]'), 場地: box('.field-host svg.field') };`);
	await press('Escape');
	await mouse('mouseReleased', d.x + 40, d.y + 20, 0);
	await press('Escape');
	const { 文字: t, 工具列: b, 場地: f } = r;
	// 文字要真的看得到（有大小），而且整個在場地上面那一條裡
	const shown = !!t && t.右 - t.左 > 20 && t.下 - t.上 > 10;
	return { ok: shown && !b && t.下 <= f.上, value: r };
});

await check('1024×768 選人工具列的「跟第 [_] 張一樣」：數字框和字排一行、工具列不換行、整條在場地裡', async () => {
	await setViewport(1024, 768);
	await openPracticeFlow();
	const d = await rectOf('.field-host [data-member-id="m1"]');
	await click(d.x, d.y);
	const r = await js(`const b = document.querySelector('.field-host [role="toolbar"]');
		const n = b?.querySelector('.nth'), box = n?.querySelector('input');
		if (!n || !box) return null;
		const br = b.getBoundingClientRect(), s = document.querySelector('.field-host .stage').getBoundingClientRect();
		const rows = new Set([...n.children, n].map((e) => Math.round(e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2)));
		return { 高: Math.round(br.height), 在場地裡: br.left >= s.left - 1 && br.right <= s.right + 1, 框寬: Math.round(box.getBoundingClientRect().width),
			一行: Math.max(...rows) - Math.min(...rows) <= 2, 字: n.textContent.replace(/\s+/g, '') };`);
	await press('Escape');
	return { ok: !!r && r.高 === 36 && r.在場地裡 && r.一行 && r.框寬 >= 32, value: r };
});

await check('1440×900 選人工具列：沒選人、選 1 人、選 3 人時數字框和「鏡像」都在同一個地方（U78）；「套用」有框，看起來像一顆鈕（U37）', async () => {
	await setViewport(1440, 900);
	await openPracticeFlow();
	const at = () => js(`const b = document.querySelector('.field-host [role="toolbar"]'); if (!b) return null;
		const x = (e) => e ? Math.round(e.getBoundingClientRect().left) : null;
		const apply = b.querySelector('.nth .apply');
		return { 框: x(b.querySelector('.nth input')), 鏡像: x([...b.querySelectorAll('button')].find((e) => e.textContent.trim() === '鏡像')),
			套用框線: apply ? parseFloat(getComputedStyle(apply).borderTopWidth) : 0 };`);
	const none = await at();
	let one = null;
	for (const [id, modifiers] of [['m1', 0], ['m2', 8], ['m3', 8]]) {
		const d = await rectOf(`.field-host [data-member-id="${id}"]`);
		await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: d.x, y: d.y, button: 'left', buttons: 1, clickCount: 1, modifiers });
		await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: d.x, y: d.y, button: 'left', buttons: 0, clickCount: 1, modifiers });
		await sleep(150);
		if (id === 'm1') one = await at();
	}
	const three = await at();
	await press('Escape');
	const ok = !!none && !!one && !!three && none.框 === one.框 && one.框 === three.框 && one.鏡像 === three.鏡像 && one.套用框線 >= 1;
	return { ok, value: { 沒選人: none, 選1人: one, 選3人: three } };
});

await check('1024×768 選 3 人時最長的選人工具列：四項排一行、整條在場地裡（U37 多了「套用」、U78 靠左）', async () => {
	await setViewport(1024, 768);
	await openPracticeFlow();
	for (const [id, modifiers] of [['m1', 0], ['m2', 8], ['m3', 8]]) {
		const d = await rectOf(`.field-host [data-member-id="${id}"]`);
		await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: d.x, y: d.y, button: 'left', buttons: 1, clickCount: 1, modifiers });
		await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: d.x, y: d.y, button: 'left', buttons: 0, clickCount: 1, modifiers });
		await sleep(150);
	}
	const r = await js(`const b = document.querySelector('.field-host [role="toolbar"]'); if (!b) return null;
		const br = b.getBoundingClientRect(), s = document.querySelector('.field-host .stage').getBoundingClientRect();
		return { 項數: b.children.length, 高: Math.round(br.height), 左: Math.round(br.left), 右: Math.round(br.right), 場地右: Math.round(s.right),
			寬: [...b.children].map((e) => Math.round(e.getBoundingClientRect().width)) };`);
	await press('Escape');
	return { ok: !!r && r.項數 === 4 && r.高 === 36 && r.右 <= r.場地右 + 1, value: r };
});

await check('1024×768（觸控）選人工具列：按鈕至少 40px 高（ADR 0005）、整條在場地裡；按「鏡像」後的提示不蓋住工具列', async () => {
	await setTouchViewport(1024, 768);
	await openPracticeFlow();
	const d = await rectOf('.field-host [data-member-id="m1"]');
	await tap(d.x, d.y);
	const r = await js(`const b = document.querySelector('.field-host [role="toolbar"]');
		if (!b) return null;
		const br = b.getBoundingClientRect(), s = document.querySelector('.field-host .stage').getBoundingClientRect();
		return { 下緣: Math.round(br.bottom), 左: Math.round(br.left), 右: Math.round(br.right), 在場地裡: br.left >= s.left - 1 && br.right <= s.right + 1,
			按鈕高: [...b.querySelectorAll('button')].map((e) => Math.round(e.getBoundingClientRect().height)) };`);
	if (!r) return { ok: false, value: '點了人沒出現工具列' };
	await js(`[...document.querySelectorAll('.field-host [role="toolbar"] button')].find((b) => b.textContent.trim() === '鏡像').click()`);
	await sleep(300);
	const toast = await js(`const t = [...document.querySelectorAll('.field-toasts > *')].find((e) => e.getClientRects().length);
		if (!t) return null; const r = t.getBoundingClientRect();
		return { 上: Math.round(r.top), 左: Math.round(r.left), 右: Math.round(r.right) };`);
	await clearTouch();
	await press('Escape');
	const apart = !!toast && (toast.上 >= r.下緣 || toast.左 >= r.右 || toast.右 <= r.左);
	const ok = r.按鈕高.length > 0 && r.按鈕高.every((h) => h >= 40) && r.在場地裡 && apart;
	return { ok, value: { ...r, 提示: toast } };
});

await check('1440×900 選 2 人按「對齊 ▾」：小選單開在鈕的正下方、整個在畫面裡；選「排成一橫排」後兩人在場上同一高度（#223）', async () => {
	await setViewport(1440, 900);
	await openPracticeFlow();
	for (const [id, modifiers] of [['m1', 0], ['m3', 8]]) {
		const d = await rectOf(`.field-host [data-member-id="${id}"]`);
		await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: d.x, y: d.y, button: 'left', buttons: 1, clickCount: 1, modifiers });
		await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: d.x, y: d.y, button: 'left', buttons: 0, clickCount: 1, modifiers });
		await sleep(150);
	}
	const btn = `[...document.querySelectorAll('.field-host [role="toolbar"] button')].find((b) => b.textContent.trim() === '對齊 ▾')`;
	const at = await js(`const b = ${btn}; if (!b) return null; const r = b.getBoundingClientRect();
		return { x: r.left + r.width / 2, y: r.top + r.height / 2, 下緣: r.bottom, 左: r.left };`);
	if (!at) return { ok: false, value: '工具列上沒有「對齊 ▾」' };
	await click(at.x, at.y);
	const menu = await js(`const m = document.querySelector('[role="menu"][aria-label="對齊"]'); if (!m) return null;
		const r = m.getBoundingClientRect();
		return { 上: Math.round(r.top), 左: Math.round(r.left), 右: Math.round(r.right), 下: Math.round(r.bottom), 項: [...m.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent.trim()) };`);
	if (!menu) return { ok: false, value: '小選單沒開' };
	const row = await rectOf('[role="menu"][aria-label="對齊"] [role="menuitem"]');
	await click(row.x, row.y);
	await sleep(300);
	const ys = await js(`return ['m1', 'm3'].map((id) => { const r = document.querySelector('.field-host [data-member-id="' + id + '"]').getBoundingClientRect(); return Math.round(r.top + r.height / 2); });`);
	await press('Escape');
	const inView = menu.上 >= at.下緣 && menu.上 - at.下緣 <= 8 && menu.左 >= 8 && menu.右 <= 1440 - 8 && menu.下 <= 900 - 8;
	return {
		ok: inView && String(menu.項) === '排成一橫排,排成一直排' && Math.abs(ys[0] - ys[1]) <= 1,
		value: { 鈕下緣: Math.round(at.下緣), 小選單: menu, 對齊後兩人高度: ys }
	};
});

// ---------- 第 5 批的文字（#231） ----------

await check('390×844（觸控）手機上的小字看得清楚（T19）：口號段那一列的標頭至少 15 px（站位、走位的小標至少 13 px）、八拍表的「⌘P／Ctrl+P」說明和最下面「為什麼不能編」至少 13 px，對比都至少 4.5:1', async () => {
	await setTouchViewport(390, 844);
	await openSample();
	// 一個八拍一個八拍往後跳，跳到口號段那一列
	const chant = await js(`for (let i = 0; i < 20; i++) {
			const head = document.querySelector('.phone-view .now-eight header');
			if (head?.textContent.includes('口號')) return true;
			[...document.querySelectorAll('.phone-view button')].find((b) => b.getAttribute('aria-label') === '下一個八拍' || b.title === '下一個八拍')?.click();
			await new Promise((r) => setTimeout(r, 50));
		}
		return false;`);
	const measure = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].map((el) => ({ 字: contrast(el), 大小: parseFloat(getComputedStyle(el).fontSize), 字是: el.textContent.trim().slice(0, 12), 小標: el.classList.contains('tag') }))`;
	const phone = await js(`${CONTRAST_JS} return { 口號標頭: ${measure('.phone-view .now-eight header > *')}, 為什麼不能編: ${measure('.phone-view .phone-why')} };`);
	await tapFromMenu('八拍表');
	const sheet = await js(`${CONTRAST_JS} return ${measure('.print-sheet .toolbar .muted')};`);
	await js(`[...document.querySelectorAll('.print-sheet button')].find((b) => b.textContent.trim() === '關閉')?.click()`);
	await clearTouch();
	const all = [...phone.口號標頭, ...phone.為什麼不能編, ...sheet];
	return {
		ok: chant && phone.口號標頭.length >= 2 && phone.為什麼不能編.length === 1 && sheet.length === 1 && all.every((m) => m.字 >= 4.5 && m.大小 >= 13) && phone.口號標頭.filter((m) => !m.小標).every((m) => m.大小 >= 15),
		value: { 跳到口號段: chant, ...phone, 列印說明: sheet }
	};
});

// ---------- 浮動的元件不蓋住東西：通用的遮擋掃描（C 群，#233） ----------
// WCAG 2.2 的 2.4.11：拿到焦點的東西不能被作者自己做的浮動內容（黏底列、工具列、提示）蓋住。
// 不一個一個元件寫：在幾種寬度和狀態下，掃畫面上每個能聚焦的東西、每個 [role=alert]、每個標了 [data-keep-visible] 的東西
// （場上的人、條號、「正面／裁判」、位置文字），在中心和四個角（往內 2px）看最上面畫出來的是不是它自己。
// 量法：elementsFromPoint 拿到那一點從上到下的每一層（暫時讓每個元素都接滑鼠，pointer-events: none 的提示也量得到），
// 它上面的那幾層只要有一層真的畫了東西（底色、框線、字、圖、表單元件、SVG 的填色或線）就算被蓋住；
// 透明的容器（例：提示那一層的外框）不算。場地 SVG 裡自己的東西（人跟人、✕ 疊在人上）不算，那不是浮動的元件。
// 點不在它身上（圓點的外框角、圓角外面）就跳過；在捲動容器或畫面外面（被裁掉）算看不到。

/** 在頁面裡跑的掃描：scan({ focus, alerts, keep }) 回傳看不到的東西和原因。 */
const OCCLUSION_JS = `
	const PAD = 2;
	const alpha = (c) => {
		if (!c || c === 'none' || c === 'transparent') return 0;
		const m = c.match(/rgba?\\(([^)]*)\\)/);
		if (!m) return 1;
		const p = m[1].split(/[\\s,\\/]+/).filter(Boolean);
		return p.length > 3 ? parseFloat(p[3]) * (p[3].endsWith('%') ? 0.01 : 1) : 1;
	};
	const desc = (e) => {
		const tag = (e.outerHTML.match(/^<[^>]*>/)?.[0] ?? e.tagName).replace(/ (style|class:[a-z-]+)="[^"]*"/g, '');
		const t = e.textContent.trim().replace(/\\s+/g, ' ');
		return tag.slice(0, 100) + (t ? ' 「' + t.slice(0, 20) + '」' : '');
	};
	/** 這個元素在 (x, y) 有沒有畫東西（透明的容器沒有）。 */
	function paints(e, x, y) {
		const s = getComputedStyle(e);
		if (s.visibility !== 'visible' || parseFloat(s.opacity) === 0) return false;
		if (e instanceof SVGElement) {
			if (e instanceof SVGSVGElement || e instanceof SVGGElement) return false;
			const fill = alpha(s.fill) > 0 && parseFloat(s.fillOpacity) > 0;
			const stroke = alpha(s.stroke) > 0 && parseFloat(s.strokeOpacity) > 0 && parseFloat(s.strokeWidth) > 0;
			return fill || stroke;
		}
		// 很細的線（播放頭、分隔線，3px 以下）擋不住看
		const r = e.getBoundingClientRect();
		if (r.width <= 3 || r.height <= 3) return false;
		if (/^(IMG|INPUT|SELECT|TEXTAREA|VIDEO|CANVAS|IFRAME)$/.test(e.tagName)) return true;
		if (alpha(s.backgroundColor) > 0 || s.backgroundImage !== 'none') return true;
		const edge = { Top: y - r.top, Bottom: r.bottom - y, Left: x - r.left, Right: r.right - x };
		for (const k in edge)
			if (s['border' + k + 'Style'] !== 'none' && alpha(s['border' + k + 'Color']) > 0 && edge[k] < parseFloat(s['border' + k + 'Width'])) return true;
		for (const n of e.childNodes) {
			if (n.nodeType !== 3 || !n.textContent.trim()) continue;
			const range = document.createRange();
			range.selectNodeContents(n);
			for (const b of range.getClientRects()) if (x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) return true;
		}
		return false;
	}
	/** 看得到的範圍：畫面和每個會裁切的祖先（overflow 不是 visible）的交集；fixed 的不被外面裁。 */
	function clipOf(el) {
		let c = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
		for (let n = el; n; n = n.parentElement) {
			const s = getComputedStyle(n);
			if (n !== el && (s.overflowX !== 'visible' || s.overflowY !== 'visible')) {
				const r = n.getBoundingClientRect();
				c = { left: Math.max(c.left, r.left), top: Math.max(c.top, r.top), right: Math.min(c.right, r.right), bottom: Math.min(c.bottom, r.bottom) };
			}
			if (s.position === 'fixed') break;
		}
		return c;
	}
	/** 中心和四個角（往內 PAD）看不到的點和原因；整個看得到是 []。比看得到的範圍還大的（例：整條泳道）量看得到的那一塊。 */
	function blocked(el) {
		const r0 = el.getBoundingClientRect();
		if (r0.width < 1 || r0.height < 1) return [];
		const c = clipOf(el);
		const r = {
			left: r0.width > c.right - c.left ? c.left : r0.left, right: r0.width > c.right - c.left ? c.right : r0.right,
			top: r0.height > c.bottom - c.top ? c.top : r0.top, bottom: r0.height > c.bottom - c.top ? c.bottom : r0.bottom
		};
		const svg = el instanceof SVGElement && !(el instanceof SVGSVGElement) ? el.ownerSVGElement : null;
		const pts = [[(r.left + r.right) / 2, (r.top + r.bottom) / 2], [r.left + PAD, r.top + PAD], [r.right - PAD, r.top + PAD], [r.left + PAD, r.bottom - PAD], [r.right - PAD, r.bottom - PAD]];
		const bad = [];
		let on = 0;
		for (const [x, y] of pts) {
			const at = Math.round(x) + ',' + Math.round(y);
			if (x < c.left || x > c.right || y < c.top || y > c.bottom) { bad.push(at + ' 被裁掉（在看得到的範圍外）'); continue; }
			const stack = document.elementsFromPoint(x, y);
			const i = stack.findIndex((e) => el.contains(e));
			if (i === -1) continue;
			on++;
			const cover = stack.slice(0, i).find((e) => !e.contains(el) && !(svg && svg.contains(e)) && paints(e, x, y));
			if (cover) bad.push(at + ' 被蓋住：' + desc(cover));
		}
		if (!on && !bad.length) bad.push('五個點都點不到它');
		return bad;
	}
	const FOCUSABLE = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex]:not([tabindex="-1"])';
	const shown = (e) => e.isConnected && e.getClientRects().length > 0 && e.checkVisibility({ visibilityProperty: true }) && !e.closest('[inert]') && !e.disabled;
	/** 藏起來的表單元件（透明、很小，例：色塊裡的 radio）看的是包著它的 label。 */
	const proxy = (e) => {
		const r = e.getBoundingClientRect();
		return parseFloat(getComputedStyle(e).opacity) === 0 || r.width < 4 || r.height < 4 ? (e.closest('label') ?? e) : e;
	};
	async function scan({ focus, alerts, keep, now = [] }) {
		const style = document.createElement('style');
		style.textContent = '*, *::before, *::after { pointer-events: auto !important; }';
		document.head.append(style);
		const out = [];
		try {
			// 先量現在的樣子（app 自己要把錯誤捲出來、人和條號本來就要看得到），再一個一個聚焦
			if (keep) for (const e of document.querySelectorAll('[data-keep-visible]')) {
				if (!shown(e)) continue;
				const bad = blocked(e);
				if (bad.length) out.push({ 要看得到的: desc(e), 點: bad });
			}
			for (const sel of now) {
				const e = document.querySelector(sel);
				const bad = !e ? ['畫面上沒有'] : blocked(e);
				if (bad.length) out.push({ 現在就要看得到: sel, 點: bad });
			}
			if (alerts) for (const e of document.querySelectorAll('[role=alert]')) {
				if (!shown(e) || !e.textContent.trim()) continue;
				const bad = blocked(e);
				if (bad.length) out.push({ 錯誤訊息: desc(e), 點: bad });
			}
			if (focus) {
				for (const e of [...document.querySelectorAll(FOCUSABLE)]) {
					if (!shown(e)) continue;
					e.focus();
					if (document.activeElement !== e) continue;
					const bad = blocked(proxy(e));
					if (bad.length) out.push({ 聚焦: desc(e), 點: bad });
				}
				document.activeElement?.blur();
			}
		} finally {
			style.remove();
		}
		return out;
	}
`;
/**
 * 掃一次：keep 掃 [data-keep-visible]、alerts 掃 [role=alert]、focus 一個一個聚焦再掃、now 是現在就要整個看得到的 selector。
 * 有問題時每一種印前 3 個（全部印太長）。
 */
async function occlusion(what) {
	// 先真的按一次 Tab：瀏覽器記得是用鍵盤，之後程式 focus() 的東西也算 :focus-visible（例：「跳到時間軸」聚焦時才出現）
	if (what.focus) await press('Tab');
	const out = await js(`${OCCLUSION_JS} return scan(${JSON.stringify(what)});`);
	const value = {};
	for (const kind of ['現在就要看得到', '要看得到的', '錯誤訊息', '聚焦']) {
		const of = out.filter((o) => kind in o);
		if (of.length) value[kind] = { 幾個: of.length, 前幾個: of.slice(0, 3).map((o) => ({ [kind]: o[kind], 點: o.點.slice(0, 2) })) };
	}
	return { ok: out.length === 0, value };
}

/**
 * 電腦寬：40 人，第一個人站在場地正中間最後面（外圍框上緣），點他：選到人、工具列出現、新動作表單打開。
 * 先收起「已開啟」的提示，量的時候場上沒有別的提示。
 */
async function crowdedPick(w, h) {
	await setViewport(w, h);
	await openBigFlow(`const g = c.fieldGeometry(flow.field);
		flow = of(c.setPositions(flow, flow.formations[0].id, { [flow.members[0].id]: [0, g.outer.y + 0.25] }));`);
	await js(`document.querySelector('.field-toasts [aria-label="收起提示"]')?.click()`);
	await sleep(200);
	const p = await rectOf('.field-host [data-member-id="m1"]');
	await click(p.x, p.y);
	await waitFor(() => js(`return !!document.querySelector('.field-host [role="toolbar"]') && !!document.querySelector('.action-form input[aria-label="開始"]')`));
	await sleep(300);
	return p;
}

for (const [w, h] of [[1440, 900], [1024, 768]]) {
	await check(`${w}×${h} 選到站在最後面的人（工具列、新動作表單都出現）：表單一打開開始、長度就看得到；能聚焦的東西、場上的人和條號都沒被浮動的元件蓋住（N03、N05）`, async () => {
		await crowdedPick(w, h);
		const res = await occlusion({ focus: true, alerts: true, keep: true, now: ['.action-form input[aria-label="開始"]', '.action-form input[aria-label="長度"]'] });
		await press('Escape');
		return res;
	});

	await check(`${w}×${h} 新動作表單開始欄打 99 按 Enter：紅字看得到，不在黏底的「新增動作」後面（N03，故事 67、68）`, async () => {
		await crowdedPick(w, h);
		await js(`const el = document.querySelector('.action-form input[aria-label="開始"]');
			el.focus(); el.value = '99'; el.dispatchEvent(new Event('input', { bubbles: true }));`);
		await press('Enter');
		await sleep(300);
		const has = await js(`return !!document.querySelector('.action-form [role=alert]')`);
		const res = await occlusion({ alerts: true, keep: true });
		await press('Escape');
		return has ? res : { ok: false, value: '沒有紅字' };
	});

	await check(`${w}×${h} 選到人按「鏡像」跳提示：提示不蓋住場上的人、條號、「正面／裁判」（N23、N24）`, async () => {
		await crowdedPick(w, h);
		await js(`[...document.querySelectorAll('.field-host [role="toolbar"] button')].find((b) => b.textContent.trim() === '鏡像').click()`);
		await sleep(400);
		const has = await js(`return !!document.querySelector('.field-toasts .toast')`);
		const res = await occlusion({ focus: true, alerts: true, keep: true });
		await press('Escape');
		return has ? res : { ok: false, value: '沒有提示' };
	});

	await check(`${w}×${h} 拖人中：位置文字、工具列不蓋住場上的人和條號（N05）`, async () => {
		const p = await crowdedPick(w, h);
		await mouse('mousePressed', p.x, p.y);
		for (let i = 1; i <= 4; i++) await mouse('mouseMoved', p.x + 10 * i, p.y + 15 * i);
		const has = await waitFor(() => js(`return !!document.querySelector('.field-host .readout')`), 10).catch(() => false);
		const res = await occlusion({ keep: true });
		await press('Escape');
		await mouse('mouseReleased', p.x + 40, p.y + 60, 0);
		await press('Escape');
		return has ? res : { ok: false, value: '拖了沒出現位置文字' };
	});
}

await check('390×844（觸控）手機開檔跳提示：提示不蓋住「正面／裁判」和場上的人；能聚焦的東西都沒被蓋住（N52）', async () => {
	await setTouchViewport(390, 844);
	await openSample();
	const has = await js(`return !!document.querySelector('.phone-view .toast')`);
	const res = await occlusion({ focus: true, alerts: true, keep: true });
	await clearTouch();
	return has ? res : { ok: false, value: '沒有提示' };
});


await check('1440×900 檢視模式右邊欄，40 人的動作、播放頭在動作中間：「前後八拍」整列看得到，不疊到動作細節上（N09）', async () => {
	await setViewport(1440, 900);
	await openBigFlow();
	await js(`document.querySelector('[data-action-id="x1"]').click()`);
	await sleep(200);
	// 播放頭點到動作中間（八拍尺上，動作條中間那一點）
	const bar = await rectOf('[data-action-id="x1"]');
	const ruler = await rectOf('[data-ruler]');
	await click(bar.x, ruler.y);
	await js(`[...document.querySelectorAll('.topbar .mode button')].find((b) => b.textContent.trim() === '檢視').click()`);
	await sleep(400);
	const r = await js(`const row = document.querySelector('.view-panel .now-eight'), detail = row?.nextElementSibling;
		if (!row || !detail) return null;
		const a = row.getBoundingClientRect(), b = detail.getBoundingClientRect();
		return { 這一列: [Math.round(a.top), Math.round(a.bottom)], 內容高: row.scrollHeight, 框高: row.clientHeight, 動作細節: [Math.round(b.top), Math.round(b.bottom)] };`);
	await js(`[...document.querySelectorAll('.topbar .mode button')].find((b) => b.textContent.trim() === '編輯').click()`);
	await sleep(200);
	return { ok: !!r && r.內容高 <= r.框高 + 1 && r.這一列[1] <= r.動作細節[0], value: r };
});

for (const [w, h] of [[1440, 900], [1180, 820]]) {
	await check(`${w}×${h} 檢視模式的前後八拍：五格（前一個、這個、後三個）都在右邊欄裡看得到、前後的八拍靠左；點後面的八拍跳過去，這個八拍的框不移位`, async () => {
		await setViewport(w, h);
		await openBigFlow(`flow = of(c.updateSegment(flow, 's1', { eights: 12, lastBeats: 8 }));`);
		await js(`[...document.querySelectorAll('.topbar .mode button')].find((b) => b.textContent.trim() === '檢視').click()`);
		await sleep(400);
		const measure = () => js(`const box = document.querySelector('.inspector').getBoundingClientRect();
			const now = document.querySelector('.view-panel .slot.now').getBoundingClientRect();
			const all = [...document.querySelectorAll('.view-panel [data-slot]')];
			// 前後不夠的空格藏起來（沒有框），不量它在哪
			const slots = all.filter((s) => !s.classList.contains('blank')).map((s) => s.getBoundingClientRect());
			return { 這個八拍: [Math.round(now.top), Math.round(now.bottom)], 格數: all.length,
				靠左: [...document.querySelectorAll('.view-panel .slot.near')].every((s) => s.firstElementChild.getBoundingClientRect().left - s.getBoundingClientRect().left < 12),
				都看得到: slots.every((s) => s.top >= box.top && s.bottom <= box.bottom), 第幾個: document.querySelector('.view-panel .slot.now').dataset.slot };`);
		// 點最後一格跳兩次（前面三格都有東西了），再點一次量前後
		await js(`const n = document.querySelectorAll('.view-panel .slot.near'); n[n.length - 1].click()`);
		await sleep(300);
		await js(`const n = document.querySelectorAll('.view-panel .slot.near'); n[n.length - 1].click()`);
		await sleep(300);
		const a = await measure();
		await js(`const n = document.querySelectorAll('.view-panel .slot.near'); n[n.length - 1].click()`);
		await sleep(300);
		const b = await measure();
		if (process.env.LAYOUT_SHOT) {
			const { data } = await send('Page.captureScreenshot', { format: 'png' });
			(await import('node:fs')).writeFileSync(`${process.env.LAYOUT_SHOT}-${w}.png`, Buffer.from(data, 'base64'));
		}
		await js(`[...document.querySelectorAll('.topbar .mode button')].find((b) => b.textContent.trim() === '編輯').click()`);
		await sleep(200);
		return {
			ok: a.格數 === 5 && a.靠左 && a.都看得到 && b.都看得到 && a.第幾個 !== b.第幾個 && Math.abs(a.這個八拍[0] - b.這個八拍[0]) <= 1,
			value: { 點之前: a, 點之後: b }
		};
	});
}

await check('1180×820（觸控，橫拿的 iPad）檢視模式的前後八拍：從第 7 個八拍跳到第 10 個，這個八拍的框不移位', async () => {
	// 觸控時前後的八拍列頭是至少 40px 的按鈕（app.css）：前一個八拍一樣高，這個八拍就在同一個位置
	await setTouchViewport(1180, 820);
	let a, b;
	try {
		await openBigFlow(`flow = of(c.updateSegment(flow, 's1', { eights: 12, lastBeats: 8 }));`);
		await js(`[...document.querySelectorAll('.topbar .mode button')].find((b) => b.textContent.trim() === '檢視').click()`);
		await sleep(400);
		const top = () => js(`if (!matchMedia('(pointer: coarse)').matches) return '不是觸控';
			const now = document.querySelector('.view-panel .slot.now');
			return { 第幾個: now.dataset.slot, 上緣: Math.round(now.getBoundingClientRect().top) };`);
		// 先跳兩次到第 7 個（第 1 個八拍有 40 人的動作，那一列很高；前一個八拍要是空的才比得了）
		for (let i = 0; i < 2; i++) {
			await js(`const n = document.querySelectorAll('.view-panel .slot.near'); n[n.length - 1].click()`);
			await sleep(300);
		}
		a = await top();
		await js(`const n = document.querySelectorAll('.view-panel .slot.near'); n[n.length - 1].click()`);
		await sleep(300);
		b = await top();
		await js(`[...document.querySelectorAll('.topbar .mode button')].find((b) => b.textContent.trim() === '編輯').click()`);
	} finally {
		// 量失敗也要關掉觸控，不然後面電腦的檢查都變成觸控
		await clearTouch();
		await setViewport(1440, 900);
	}
	if (typeof a === 'string') return { ok: false, value: a };
	return { ok: a.第幾個 === '7' && b.第幾個 === '10' && Math.abs(a.上緣 - b.上緣) <= 1, value: { 跳之前: a, 跳之後: b } };
});

/** 段設定裡載入一段 seconds 秒的靜音 wav（檔名 name），等它載入好。 */
async function loadWav(name, seconds = 8) {
	await js(`const rate = 8000, n = rate * ${seconds}, b = new DataView(new ArrayBuffer(44 + n * 2));
		const str = (o, s) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
		str(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt '); b.setUint32(16, 16, true);
		b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, rate, true); b.setUint32(28, rate * 2, true);
		b.setUint16(32, 2, true); b.setUint16(34, 16, true); str(36, 'data'); b.setUint32(40, n * 2, true);
		const input = document.querySelector('.seg-dialog label.file input');
		const dt = new DataTransfer();
		dt.items.add(new File([b.buffer], ${JSON.stringify(name)}, { type: 'audio/wav' }));
		input.files = dt.files;
		input.dispatchEvent(new Event('change', { bubbles: true }));`);
	await waitFor(() => js(`const d = document.querySelector('.seg-dialog'); return !!d && d.textContent.includes(${JSON.stringify(name + '（')})`));
	await sleep(200);
}

/** 段設定裡要量的東西加上 class，staysPut 用 selector 找。 */
const markSegTargets = () =>
	js(`const d = document.querySelector('.seg-dialog');
		const label = (t) => [...d.querySelectorAll('label')].find((l) => l.textContent.trim().startsWith(t)).querySelector('input');
		const button = (t) => [...d.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(t));
		label('第一拍').classList.add('lay-first');
		label('八拍數').classList.add('lay-eights');
		button('敲擊測速').classList.add('lay-tap');
		button('套用').classList.add('lay-apply');
		button('照音樂長度算').classList.add('lay-fit');`);

/** 段設定的 input 打字送出（change）。 */
const typeSegField = (label, value) =>
	js(`const i = [...document.querySelectorAll('.seg-dialog label')].find((l) => l.textContent.trim().startsWith(${JSON.stringify(label)})).querySelector('input');
		i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event('change', { bubbles: true }));`);

/** 新建一支流程，加一個音樂段，載入一段 8 秒的靜音 wav；reopen：關掉再打開段設定（N48、#418）。 */
async function openMusicSegment(w, h, reopen = true) {
	await setViewport(w, h);
	// 新建一支流程，在最後加一個音樂段：段設定自己打開
	await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
	await waitFor(async () => {
		await js(`const name = document.querySelector('.new-flow input[aria-label="流程名字"]');
			if (!name) return;
			name.value = '版面'; name.dispatchEvent(new Event('input', { bubbles: true }));
			document.querySelector('.new-flow button[type=submit]').click();`);
		await sleep(500);
		return js(`return !!document.querySelector('button[aria-label="在最後加一段"]')`);
	});
	await js(`document.querySelector('button[aria-label="在最後加一段"]').click();
		await new Promise((r) => setTimeout(r, 50));
		[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '＋音樂段').click();`);
	await waitFor(() => js(`return !!document.querySelector('.seg-dialog')`));
	await loadWav('靜音.wav');
	if (reopen) {
		await js(`document.querySelector('.seg-dialog .close').click();`);
		await waitFor(() => js(`return !document.querySelector('.seg-dialog')`));
		await js(`[...document.querySelectorAll('.timeline .seg')].at(-1).click();`);
		await waitFor(() => js(`const d = document.querySelector('.seg-dialog'); return !!d && !d.textContent.includes('沒有音樂檔')`));
		await sleep(200);
	}
	await markSegTargets();
}

for (const [w, h] of [[1440, 900], [1024, 768]]) {
	await check(`${w}×${h} 段設定改 BPM 後「照音樂長度算」變顯眼：第一拍、敲擊測速、波形、那顆鈕都不被推走（N48、#418 U04）`, async () => {
		await openMusicSegment(w, h);
		const r = await staysPut(
			{ 第一拍: '.lay-first', 敲擊測速: '.lay-tap', 波形: '.seg-dialog .wave', 八拍數: '.lay-eights', 照音樂長度算: '.lay-fit' },
			() => typeSegField('BPM', '120'),
			`document.querySelector('.seg-dialog .lay-fit.attention')`
		);
		await press('Escape');
		return r;
	});

	await check(`${w}×${h} 段設定剛載入音樂（BPM 還是預設的提醒開著）就改 BPM：敲擊測速、套用、波形、照音樂長度算不動（#418 U04、U06）`, async () => {
		await openMusicSegment(w, h, false);
		const r = await staysPut(
			{ 敲擊測速: '.lay-tap', 套用: '.lay-apply', 波形: '.seg-dialog .wave', 照音樂長度算: '.lay-fit' },
			() => typeSegField('BPM', '120'),
			`document.querySelector('.seg-dialog .lay-fit.attention')`
		);
		await press('Escape');
		return r;
	});

	await check(`${w}×${h} 段設定換一首歌（換了音樂的提醒開著）再按「照音樂長度算」：那顆鈕不動（#418 U04、U06）`, async () => {
		await openMusicSegment(w, h);
		await loadWav('另一首.wav', 12);
		await markSegTargets();
		const r = await staysPut(
			{ 照音樂長度算: '.lay-fit', 敲擊測速: '.lay-tap', 波形: '.seg-dialog .wave' },
			() => js(`document.querySelector('.seg-dialog .lay-fit').click();`),
			`!document.querySelector('.seg-dialog .lay-fit.attention')`
		);
		await press('Escape');
		return r;
	});

	await check(`${w}×${h} 段設定自己打八拍數（灰字說不是照音樂算的）再按「照音樂長度算」：那顆鈕、敲擊測速、波形不動（#418 U04、B09）`, async () => {
		await openMusicSegment(w, h);
		await typeSegField('八拍數', '3');
		await sleep(200);
		const r = await staysPut(
			{ 照音樂長度算: '.lay-fit', 敲擊測速: '.lay-tap', 波形: '.seg-dialog .wave' },
			() => js(`document.querySelector('.seg-dialog .lay-fit').click();`),
			`[...document.querySelectorAll('.seg-dialog p.hint')].some((p) => p.textContent.startsWith('八拍數照'))`
		);
		await press('Escape');
		return r;
	});

	await check(`${w}×${h} 段設定按「▶ 從第一拍聽 2 個八拍」：按鈕換字，第一拍、波形、照音樂長度算不跳（#418 U04）`, async () => {
		await openMusicSegment(w, h);
		const listen = `[...document.querySelectorAll('.seg-dialog button')].find((b) => b.textContent.includes('從第一拍聽'))`;
		// 停止試聽的字真的看得到（換字前、後都在 DOM 裡時，看得到的那個才算）
		const stopShown = `[...document.querySelectorAll('.seg-dialog *')].some((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.includes('停止試聽')) && e.checkVisibility({ visibilityProperty: true }))`;
		const r = await staysPut(
			{ 第一拍: '.lay-first', 波形: '.seg-dialog .wave', 照音樂長度算: '.lay-fit', 敲擊測速: '.lay-tap' },
			() => js(`${listen}.click();`),
			stopShown
		);
		await press('Escape');
		return r;
	});
}

await check('段設定開著：「已改 BPM・復原」和 ⌘⇧Z 的「已重做」、八拍表開著時 ⌘Z 的「已復原」提示浮在對話框上層，點得到（#420 U02）', async () => {
	await openMusicSegment(1440, 900, false);
	await typeSegField('BPM', '120');
	await waitFor(() => js(`return !!document.querySelector('.toast .undo')`));
	await sleep(300);
	const undo = await hitAndClick('.toast .undo');
	await sleep(200);
	const bpm = await js(`return [...document.querySelectorAll('.seg-dialog label')].find((l) => l.textContent.trim().startsWith('BPM')).querySelector('input').value`);
	for (const type of ['keyDown', 'keyUp'])
		await send('Input.dispatchKeyEvent', { type, key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, modifiers: 4 | 8 });
	await sleep(300);
	const redo = await js(`const t = document.querySelector('.toast'); if (!t) return null;
		const r = t.getBoundingClientRect(), el = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
		return { 字: t.textContent.trim(), 在最上面: !!el && t.contains(el) };`);
	// 關掉段設定、打開八拍表再按 ⌘Z：提示也在八拍表上面
	await press('Escape');
	await waitFor(() => js(`return !document.querySelector('.seg-dialog')`));
	await js(`document.querySelector('.topbar button[title="八拍表"]').click()`);
	await waitFor(() => js(`return !!document.querySelector('.print-sheet')`));
	for (const type of ['keyDown', 'keyUp'])
		await send('Input.dispatchKeyEvent', { type, key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90, modifiers: 4 });
	await sleep(300);
	const sheet = await js(`const t = document.querySelector('.toast'); if (!t) return null;
		const r = t.getBoundingClientRect(), el = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
		return { 字: t.textContent.trim(), 在最上面: !!el && t.contains(el) };`);
	await js(`[...document.querySelectorAll('.print-sheet button')].find((b) => b.textContent.trim() === '關閉')?.click()`);
	const ok = undo.self && bpm === '150' && !!redo?.在最上面 && redo.字.includes('已重做') && !!sheet?.在最上面 && sheet.字.includes('已復原');
	return { ok, value: { 復原: undo, 按了復原的BPM: bpm, 重做: redo, 八拍表: sheet } };
});

await check('1440×900 新流程加第一個音樂段、關掉段設定，真的點「還沒有口號段」：打開流程設定（#418 U52）', async () => {
	await openMusicSegment(1440, 900);
	await press('Escape');
	await waitFor(() => js(`return !document.querySelector('.seg-dialog')`));
	await sleep(300);
	const b = await js(`const b = [...document.querySelectorAll('ul.warn button')].find((x) => x.textContent.includes('還沒有口號段'));
		if (!b) return null; const r = b.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;
		return { x, y, 點得到: b.contains(document.elementFromPoint(x, y)), inert: !!b.closest('[inert]') };`);
	if (!b) return { ok: false, value: '找不到「還沒有口號段」' };
	await click(b.x, b.y);
	const opened = await js(`return [...document.querySelectorAll('[role=dialog]')].some((d) => d.textContent.includes('流程設定'))`);
	await press('Escape');
	return { ok: b.點得到 && opened, value: { ...b, 打開流程設定: opened } };
});

// ---------- 音樂段設定：放入音樂、設定裡播放、波形放大（#419）：LAYOUT_ONLY='#419' 只跑這幾條 ----------

for (const [w, h] of [[1440, 900], [1024, 768]]) {
	await check(`${w}×${h} 段設定按「播放這一段」：按鈕換成「暫停」，它、標題、× 都不跳（#419 U12、U72）`, async () => {
		await openMusicSegment(w, h);
		const pauseShown = `[...document.querySelectorAll('.seg-dialog .play-pause > span')].some((e) => e.textContent.includes('暫停') && e.checkVisibility({ visibilityProperty: true }))`;
		const r = await staysPut(
			{ 播放暫停: '.seg-dialog .play-pause', 標題: '.seg-dialog h2', 關閉: '.seg-dialog .close' },
			() => js(`document.querySelector('.seg-dialog .play-pause').click();`),
			pauseShown
		);
		await js(`document.querySelector('.seg-dialog .play-pause').click();`);
		await press('Escape');
		return r;
	});

	await check(`${w}×${h} 段設定按「放大第一拍附近」：波形、敲擊測速、照音樂長度算不跳（#419 U13）`, async () => {
		await openMusicSegment(w, h);
		const r = await staysPut(
			{ 波形: '.seg-dialog .wave', 敲擊測速: '.lay-tap', 照音樂長度算: '.lay-fit', 放大: '.seg-dialog .zoom' },
			() => js(`document.querySelector('.seg-dialog .zoom').click();`),
			`document.querySelector('.seg-dialog .zoom[aria-pressed=true]')`
		);
		await press('Escape');
		return r;
	});

	await check(`${w}×${h} 新流程還沒有段：「♪ 放入音樂」夠大（至少 44px 高）、整顆看得到、點得到（#419 U07）`, async () => {
		await setViewport(w, h);
		await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
		await waitFor(async () => {
			await js(`const name = document.querySelector('.new-flow input[aria-label="流程名字"]');
				if (!name) return;
				name.value = '版面'; name.dispatchEvent(new Event('input', { bubbles: true }));
				document.querySelector('.new-flow button[type=submit]').click();`);
			await sleep(500);
			return js(`return !!document.querySelector('.put-music')`);
		});
		const v = await js(`const b = document.querySelector('.put-music').getBoundingClientRect(), tl = document.querySelector('.timeline').getBoundingClientRect();
			const x = b.left + b.width / 2, y = b.top + b.height / 2;
			return { 按鈕: [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)], 時間軸: [Math.round(tl.top), Math.round(tl.bottom)],
				夠大: b.height >= 44 && b.width >= 120,
				看得到: b.top >= tl.top && b.bottom <= Math.min(tl.bottom, innerHeight) && b.right <= innerWidth,
				點得到: document.querySelector('.put-music').contains(document.elementFromPoint(x, y)) };`);
		return { ok: v.夠大 && v.看得到 && v.點得到, value: v };
	});
}

// ---------- 小螢幕的字太小、對比不夠、截短的字（I 群，#233） ----------
// Apple HIG 最小字級 11 pt；WCAG 2.2 的 1.4.3 一般字至少 4.5:1。
// 場地上的字用公尺當單位，場地畫得小字就跟著小：量螢幕上的字級（font-size 乘上 SVG 的縮放），不是公尺。

/** 場地上的字最小幾 px（Field.svelte 的 MIN_TEXT_PX）。 */
const MIN_FIELD_TEXT_PX = 11;
/** host 裡的場地：每個看得到的字的螢幕字級（px）、有沒有整個在場地畫的範圍（viewBox）裡；還有圓點直徑。 */
const fieldTexts = (host) =>
	js(`const svg = document.querySelector(${JSON.stringify(host + ' svg.field')});
		const m = svg.getScreenCTM(), vb = svg.viewBox.baseVal;
		const box = { left: m.e + vb.x * m.a, top: m.f + vb.y * m.d, right: m.e + (vb.x + vb.width) * m.a, bottom: m.f + (vb.y + vb.height) * m.d };
		const texts = [...svg.querySelectorAll('text')].filter((t) => t.checkVisibility()).map((t) => {
			const r = t.getBoundingClientRect();
			return { 字: t.textContent.trim(), px: Math.round(parseFloat(getComputedStyle(t).fontSize) * t.getScreenCTM().a * 10) / 10,
				在場地裡: r.left >= box.left - 0.5 && r.right <= box.right + 0.5 && r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5 };
		});
		const dot = svg.querySelector('g.dot :is(circle, rect):is(.base, .top)');
		return { texts, 圓點直徑: dot ? Math.round(dot.getBoundingClientRect().height * 10) / 10 : null };`);
/** 太小或跑出場地的字（一樣的只列一次）、量了幾個、最小的字級。 */
const badFieldTexts = ({ texts }) => {
	const bad = texts.filter((t) => t.px < MIN_FIELD_TEXT_PX - 0.05 || !t.在場地裡).map((t) => `${t.字} ${t.px}px${t.在場地裡 ? '' : ' 跑出場地'}`);
	return { 量了幾個: texts.length, 不合格: [...new Set(bad)].slice(0, 8), 最小: Math.min(...texts.map((t) => t.px)) };
};

for (const [w, h, touch] of [[390, 664, true], [390, 844, true], [1024, 768, false], [1440, 900, false]]) {
	await check(`${w}×${h}${touch ? '（觸控）' : ''}：場地上每個字（隊員號碼、條號、格號、「正面／裁判」）至少 ${MIN_FIELD_TEXT_PX} px、都在場地裡${touch ? '；手機的圓點是 22 px，不是觸控的 32 px' : ''}（N15、N50）`, async () => {
		const host = touch ? '.phone-field' : '.field-host';
		const value = {};
		if (touch) await setTouchViewport(w, h);
		else await setViewport(w, h);
		await openSample();
		const sample = await fieldTexts(host);
		value.範例流程 = { ...badFieldTexts(sample), 圓點直徑: sample.圓點直徑 };
		// 40 人：兩位數的號碼、場外排的人；名字都是「隊員…」，號碼寫名字縮寫時是多字的膠囊
		await openBigFlow(`flow = { ...flow, markers: 'initial' };`);
		await waitFor(() => js(`return !!document.querySelector(${JSON.stringify(host + ' svg.field')})`));
		await sleep(300);
		const big = await fieldTexts(host);
		value['40 人、名字縮寫'] = { ...badFieldTexts(big), 圓點直徑: big.圓點直徑 };
		if (touch) await clearTouch();
		const all = [value.範例流程, value['40 人、名字縮寫']];
		const dotOk = !touch || all.every((v) => Math.abs(v.圓點直徑 - 22) <= 1);
		return { ok: dotOk && all.every((v) => v.量了幾個 > 0 && v.不合格.length === 0), value };
	});
}

/**
 * 在頁面裡跑：被截短（「…」、輸入框裝不下）、自己和外層的 title 都沒寫出整段字的東西。
 * 沒有滑鼠的螢幕（手機、iPad）移不上去看 title：截短的字（輸入框以外）有 title 也不行（N35）。
 */
const CUT_JS = `
	const noHover = matchMedia('(hover: none)').matches;
	const cut = [...document.querySelectorAll('body *')].filter((el) => !(el instanceof SVGElement) && el.checkVisibility({ visibilityProperty: true })).filter((el) => {
		const s = getComputedStyle(el);
		const input = el.matches('input:not([type]), input[type=text], input[type=search]');
		if (!input && !(s.textOverflow === 'ellipsis' && s.overflowX !== 'visible')) return false;
		const full = (input ? el.value : el.textContent).trim();
		if (!full || el.scrollWidth <= el.clientWidth + 1) return false;
		if (noHover && !input) return true;
		return !(el.closest('[title]')?.title ?? '').includes(full);
	});
	return cut.map((el) => (el.outerHTML.match(/^<[^>]*>/)?.[0] ?? el.tagName).slice(0, 90) + '「' + (el.value ?? el.textContent).trim().slice(0, 20) + '」');`;

await check('被截短的字（「…」、輸入框裝不下）都有 title 寫出整段：1030 寬的隊員名單（名字 18 個字）、1440 寬的編排頁；390 寬的手機（觸控）沒有截短的字，長拍點換行（N42、N35）', async () => {
	const value = {};
	await setViewport(1030, 800);
	await openPracticeFlow(`flow = core.updateMember(flow, 'm1', { name: '名字有十八個字的隊員一二三四五六七八' }).flow;`);
	await js(`document.getElementById('tab-members').click()`);
	await sleep(400);
	value['1030 隊員'] = await js(CUT_JS);
	await setViewport(1440, 900);
	await sleep(300);
	value['1440 隊員'] = await js(CUT_JS);
	await js(`document.getElementById('tab-actions')?.click()`);
	await sleep(300);
	value['1440 編排'] = await js(CUT_JS);
	// 手機：第一個八拍有一個很長的步驟拍點，「前後八拍」和八拍表都寫得到
	await setTouchViewport(390, 844);
	await openBigFlow();
	value['390 檢視畫面'] = await js(CUT_JS);
	await openEightCount();
	value['390 八拍表'] = await js(CUT_JS);
	await clearTouch();
	return { ok: Object.values(value).every((v) => v.length === 0), value };
});

/**
 * 對比可以低於 4.5:1 的字（刻意調淡的、其實是圖形的）：selector、原因、最少多少。
 * 不在這裡的字一律要 4.5:1。
 */
const CONTRAST_ALLOW = [
	{ sel: '.lab.idle .name', 原因: '泳道裡這一刻「閒」的人名字刻意調淡：淡下去才一眼看出誰在忙（旁邊有深色的「空檔」字）', 最少: 2 },
	{ sel: '.walk-tools .clash-mark', 原因: '圖例的 ✕ 是圖形不是字（WCAG 1.4.11 只要 3:1），顏色要跟場上的撞位 ✕ 一樣才對得起來', 最少: 3 },
	{
		sel: 'button.bar > b, button.bar > .role',
		原因: '還沒決定（I 群回報）：泳道色條是大類或辨識色（辨識色存在流程檔裡），白字和深色字在好幾種顏色上都到不了 4.5:1，要改配色才修得好',
		最少: 2.5
	}
];
/**
 * 在頁面裡跑：畫面上每個有字的東西（停用的不算，WCAG 1.4.3 的例外），對比低於 4.5:1、又不在白名單裡的。
 * 場地 SVG 上的條號、格號、「正面／裁判」也算：字有夠粗的白邊時，白邊就是它的底色。
 */
const LOW_CONTRAST_JS = `${CONTRAST_JS}
	const allow = ${JSON.stringify(CONTRAST_ALLOW)};
	const inactive = (el) => !!el.closest(':disabled, [aria-disabled="true"], [inert]') || !!el.closest('label')?.querySelector(':disabled');
	const own = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
	const out = [];
	for (const el of document.querySelectorAll('body *')) {
		if (el instanceof SVGElement || !own(el) || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || inactive(el)) continue;
		const c = contrast(el);
		const a = allow.find((a) => el.matches(a.sel));
		// 寫出它和外層的 class（svelte-xxx 不寫），看得出是哪個元件
		const name = (e) => e.tagName.toLowerCase() + [...e.classList].filter((k) => !k.startsWith('svelte-')).map((k) => '.' + k).join('');
		if (c < (a ? a.最少 : 4.5)) out.push(name(el.parentElement) + ' > ' + name(el) + '「' + el.textContent.trim().slice(0, 12) + '」' + c);
	}
	for (const t of document.querySelectorAll('svg.field text.num, svg.field text.front')) {
		if (!t.checkVisibility()) continue;
		const s = getComputedStyle(t);
		const fill = rgba(s.fill); fill[3] *= parseFloat(s.fillOpacity);
		const r = t.getBoundingClientRect();
		// 字的中間在自己的 svg 外面：被 svg 裁掉看不到（八拍表小站位圖的「正面／裁判」會落在下一張圖上，#421）
		const box = t.ownerSVGElement.getBoundingClientRect();
		const [cx, cy] = [r.left + r.width / 2, r.top + r.height / 2];
		if (cx < box.left || cx > box.right || cy < box.top || cy > box.bottom) continue;
		const stroke = rgba(s.stroke);
		const halo = stroke && s.paintOrder.startsWith('stroke') && parseFloat(s.strokeWidth) >= 0.15 * parseFloat(s.fontSize) ? [stroke[0], stroke[1], stroke[2], stroke[3] * parseFloat(s.strokeOpacity)] : null;
		const under = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2)
			.find((e) => e !== t && e instanceof SVGGeometryElement && !(e instanceof SVGTextElement) && (rgba(getComputedStyle(e).fill)?.[3] ?? 0) > 0 && parseFloat(getComputedStyle(e).fillOpacity) > 0);
		let bg = backdrop(t.ownerSVGElement);
		if (under) { const f = rgba(getComputedStyle(under).fill); f[3] *= parseFloat(getComputedStyle(under).fillOpacity); bg = over(f, bg); }
		if (halo) bg = over(halo, bg);
		const c = +ratio(over(fill, bg), bg).toFixed(2);
		if (c < 4.5) out.push('場地 ' + t.getAttribute('class') + '「' + t.textContent.trim() + '」' + c);
	}
	return [...new Set(out)];`;

await check('字的對比都至少 4.5:1（白名單：刻意調淡的、其實是圖形的）：首頁、編排頁、隊員、八拍表、手機的首頁和檢視畫面（N41、N50）', async () => {
	const value = {};
	const scan = async (name) => {
		const v = await js(LOW_CONTRAST_JS);
		if (v.length) value[name] = v.slice(0, 20);
	};
	const home = async () => {
		await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
		await waitFor(() => js(`return !!document.querySelector('.home-open input[type=file]')`));
		await sleep(300);
	};
	await setViewport(1440, 900);
	await home();
	await scan('1440 首頁');
	await openSample();
	await scan('1440 編排');
	await js(`document.getElementById('tab-members').click()`);
	await sleep(300);
	await scan('1440 隊員');
	await openEightCount();
	await scan('1440 八拍表');
	await setTouchViewport(390, 844);
	await home();
	await scan('390 首頁');
	await openSample();
	await scan('390 檢視畫面');
	await clearTouch();
	return { ok: Object.keys(value).length === 0, value };
});

await check('八拍表的小站位圖：條號不比圓點上的號碼小、對比至少 4.5:1（畫面上和印出來）；手機卡片上開始的秒數寫「開始 N 秒」，跟口號段的「整段 N 秒」分得出來（N38）', async () => {
	await setViewport(1440, 900);
	await openBigFlow();
	await openEightCount();
	const mini = () =>
		js(`const h = (sel) => Math.round(Math.min(...[...document.querySelectorAll('.print-sheet figure ' + sel)].map((t) => t.getBoundingClientRect().height)) * 10) / 10;
			return { 條號最小高: h('[data-strip-number]'), 號碼最小高: h('.dot text') };`);
	const lowMini = async () => (await js(LOW_CONTRAST_JS)).filter((t) => t.startsWith('場地'));
	const screen = { ...(await mini()), 對比不夠: await lowMini() };
	const printed = await asPrinted(async () => ({ ...(await mini()), 對比不夠: await lowMini() }));
	await setTouchViewport(390, 844);
	await fullSheetFlow();
	await openEightCount();
	const card = await js(`const chant = [...document.querySelectorAll('.print-sheet tbody')].find((b) => b.textContent.includes('整段'));
		const num = chant?.querySelector('td.num');
		return num ? getComputedStyle(num, '::before').content + num.textContent + getComputedStyle(num, '::after').content : '沒有口號段那一張卡';`);
	await clearTouch();
	const fine = (m) => m.條號最小高 >= m.號碼最小高 - 0.5 && m.對比不夠.length === 0;
	return { ok: fine(screen) && fine(printed) && /^"開始 "[\d.]+" 秒"$/.test(card), value: { 畫面上: screen, 印出來: printed, 手機卡片的開始秒數: card } };
});

await check('390×844（觸控）檢視畫面：站在場地正中心的人身上看不到中心記號的十字（N56）', async () => {
	await setTouchViewport(390, 844);
	await openPracticeFlow(`flow = core.setPositions(flow, flow.formations[0].id, { [flow.members[0].id]: [0, 0] }).flow;`);
	const r = await js(`const svg = document.querySelector('.phone-field svg.field');
		const cross = svg.querySelector('path.center').getBoundingClientRect();
		const dot = [...svg.querySelectorAll('g.dot')].find((g) => g.getAttribute('transform') === 'translate(0,0)')?.querySelector(':is(circle, rect):is(.base, .top)').getBoundingClientRect();
		if (!dot) return null;
		const round = (b) => [b.left, b.top, b.right, b.bottom].map((v) => Math.round(v * 10) / 10);
		return { 十字: round(cross), 圓點: round(dot), 露出來: cross.left < dot.left || cross.right > dot.right || cross.top < dot.top || cross.bottom > dot.bottom };`);
	await clearTouch();
	return { ok: !!r && !r.露出來, value: r ?? '正中心沒有人' };
});

// ---------- 狀態文字出現時版面不跳（#417，用 staysPut）：LAYOUT_ONLY='#417' 只跑這幾條 ----------

for (const [w, h] of [[390, 844], [375, 667]]) {
	await check(`${w}×${h}（觸控）練習記錄卡：打第一個記號冒出「還沒存」，下面的記號和「全部 ✓ 存」不動（#417，B06）`, async () => {
		await setTouchViewport(w, h);
		try {
			await openPracticeFlow();
			const go = await rectOf('.topbar .view button:last-child');
			await tap(go.x, go.y);
			await waitFor(() => js(`return !!document.querySelector('.card .phase .mark')`), 30);
			const first = await js(`const b = document.querySelector('.card .phase .mark.ok');
				b.scrollIntoView({ block: 'center' });
				const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`);
			return await staysPut(
				{ 中段的勾: '.card .phase:nth-child(2) .mark.ok', 中段的三角: '.card .phase:nth-child(2) .mark.minor', 下法的叉: '.card .phase:nth-child(3) .mark.fail', '全部 ✓ 存': '.card .all-ok' },
				() => tap(first.x, first.y),
				`document.querySelector('.card .unsaved')`
			);
		} finally {
			await clearTouch();
		}
	});
}

for (const [w, h] of [[390, 844], [844, 390]]) {
	await check(`${w}×${h}（觸控）手機跳時間打錯字按 Enter：錯誤小字出現，場地、播放鈕、「我」不動（#417，U121）`, async () => {
		await setTouchViewport(w, h);
		try {
			await openSample();
			const board = await rectOf('.phone-view button.board');
			await tap(board.x, board.y);
			await waitFor(() => js(`return document.activeElement?.matches('.phone-view .jump-to input')`), 20);
			await send('Input.insertText', { text: '不是時間' });
			await sleep(100);
			const r = await staysPut(
				{ 場地: '.phone-view .phone-field', 下一個八拍: '.phone-view .transport > button[aria-label="下一個八拍"]', 我: '.phone-me select' },
				() => press('Enter'),
				`document.querySelector('.phone-view .jump-error')`
			);
			// 錯誤小字整個看得到（在畫面裡、上面沒蓋東西）
			const seen = await js(`const e = document.querySelector('.phone-view .jump-error');
				if (!e) return null;
				const r = e.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
				return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth && !!top && e.contains(top);`);
			await js(`document.activeElement?.blur()`);
			return { ok: r.ok && seen, value: { ...r.value, 錯誤小字整個看得到: seen } };
		} finally {
			await clearTouch();
		}
	});
}

// 「傳不上去」的字比較長，手機上換成兩行：橫條那一格放得下兩行，照樣不推
for (const [w, h] of [[390, 844], [375, 667], [768, 1024]]) {
	const long = w >= 768;
	await check(`${w}×${h}（觸控）雲端流程練習記錄頁：斷網冒出黃色橫條、連回來斷線的橫條收掉、傳不上去冒出紅色橫條，記號、「記哪個動作」都不動（#417，U144）`, async () => {
		await setTouchViewport(w, h);
		const done = await openCloudFlow('recorder');
		const net = (offline) => send('Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
		try {
			const go = await rectOf('.topbar .view button:last-child');
			await tap(go.x, go.y);
			await waitFor(() => js(`return !!document.querySelector('.card .phase .mark')`), 30);
			await sleep(300);
			const targets = { 上法的勾: '.card .phase .mark.ok', 中段的三角: '.card .phase:nth-child(2) .mark.minor', ...(long ? {} : { 記哪個動作: '.record .pick select' }) };
			// 之後再連的 WebSocket 一連就斷；原本那個（連得上的假伺服器）留著，連回來時換回去
			const cut = `window.__good ??= window.WebSocket;
				window.WebSocket = class { static OPEN = 1; readyState = 0; constructor() { setTimeout(() => this.onclose?.({}), 20); } send() {} close() {} };
				window.__ws.onclose?.({})`;
			await send('Network.enable');
			const offline = await staysPut(targets, async () => {
				await net(true);
				await js(cut);
				await waitFor(() => js(`return !!document.querySelector('.practice .bar.warn')`), 30);
			}, `document.querySelector('.practice .bar.warn')?.textContent.includes('沒有網路')`);
			// 連回來：斷線的橫條收掉（前面的檢查在這支留了沒傳的紀錄時，換成「傳中…」那一條）
			const back = await staysPut(targets, async () => {
				await js(`window.WebSocket = window.__good`);
				await net(false);
				await waitFor(() => js(`return !document.querySelector('.practice .bar.warn')`), 30);
			}, `!document.querySelector('.practice :is(.bar.warn, .bar.bad)')`);
			// 伺服器沒回應（/api/me 回得來，房間連不上）：紅條，右邊「現在再試」
			const unreachable = await staysPut(targets, async () => {
				await js(cut);
				await waitFor(() => js(`return !!document.querySelector('.practice .bar.bad')`), 30);
			}, `document.querySelector('.practice .bar.bad button')`);
			return { ok: offline.ok && back.ok && unreachable.ok, value: { 斷網: offline.value, 連回來: back.value, 傳不上去: unreachable.value } };
		} finally {
			await net(false);
			await send('Network.disable');
			await done();
			await clearTouch();
		}
	});
}

// 提示在最上面，下面的東西本來就該往下挪它的高度；量的是標題列和清單之間的空白，有提示、按 × 收掉後一樣
for (const [w, h] of [[1440, 900], [390, 844]]) {
	await check(`${w}×${h} 首頁（登入後）最上面的黃色提示（開著的流程被刪掉了）：標題列和清單之間不多出空白，跟收掉提示後一樣（#417，U146）`, async () => {
		await setViewport(w, h);
		const done = await openCloudFlow('recorder');
		try {
			await js(`window.__ws.onmessage({ data: JSON.stringify({ kind: 'deleted' }) })`);
			// 前面的檢查在這支留了沒傳的紀錄：先跳「這幾筆沒傳上去」的框，按「知道了」才回首頁
			await waitFor(() => js(`document.querySelector('.lost-box .buttons button')?.click();
				return !!document.querySelector('.home .revoked') && !!document.querySelector('.home-lists')`), 30);
			await sleep(300);
			const gap = () => js(`return Math.round(document.querySelector('.home-lists').getBoundingClientRect().top - document.querySelector('.home-bar').getBoundingClientRect().bottom)`);
			const withNote = await gap();
			await js(`document.querySelector('.home .revoked button').click()`);
			await sleep(200);
			const gone = await js(`return !document.querySelector('.home .revoked')`);
			const without = await gap();
			return { ok: gone && withNote === without, value: { 有提示時的空白: withNote, 收掉後的空白: without, 收得掉: gone } };
		} finally {
			await done();
		}
	});
}

// ---------- 流程設定的自訂任務角色（#410） ----------

/** 開一份有自訂任務角色 name（沒人用）的流程，打開流程設定，等名字框出來。 */
async function openRoleSettings(name) {
	await setViewport(1440, 900);
	await openPracticeFlow(`flow = core.addCustomRole(flow, { name: ${JSON.stringify(name)}, meaning: '' }).flow;`);
	await fromMenu('流程設定');
	await waitFor(() => js(`return !!document.querySelector('.flow-dialog .role-list input')`));
}

await check('流程設定：點進任務角色名字框，再直接點垃圾桶，一次就刪掉（垃圾桶不會在點下時跳走，B41）', async () => {
	await openRoleSettings('中心');
	const box = await rectOf('.flow-dialog .role-list input');
	await click(box.x, box.y);
	const focused = await js(`return document.activeElement === document.querySelector('.flow-dialog .role-list input')`);
	const trash = await rectOf('.flow-dialog .role-list button');
	await click(trash.x, trash.y);
	await sleep(200);
	const left = await js(`return document.querySelectorAll('.flow-dialog .role-list li').length`);
	const after = await js(`const b = document.querySelector('.flow-dialog .role-list button'); return b ? Math.round(b.getBoundingClientRect().left) : null;`);
	return { ok: focused && left === 0, value: { 名字框有焦點: focused, 還剩幾個角色: left, 點下前垃圾桶左邊: Math.round(trash.left), 之後: after } };
});

await check('流程設定：任務角色的名字框放得下 8 個字（U91）', async () => {
	await openRoleSettings('八個中文字的角色');
	const r = await js(`const i = document.querySelector('.flow-dialog .role-list input');
		return { 字寬: i.scrollWidth, 框寬: i.clientWidth };`);
	return { ok: r.字寬 <= r.框寬, value: r };
});

// ---------- 場地上的說明框、提示不蓋到人（#416） ----------
// 遮擋掃描（occlusion）只看中心和四個角，圓點的角落不在圓上會跳過，蓋到半個人量不出來；這裡直接比外框有沒有交疊。
// 浮在場地上的框：左下角選到誰（.picked）、手機左下角的字（.formation-now）、「場上還沒有人」、場地上的提示和確認框。
// 不能蓋到的：場上每個人的圓點（不含選取框、焦點框）、條號、格號（行號）、「正面／裁判」、分組工具列。

/** host 裡浮在場地上的框和它們蓋到的東西（外框交疊超過 1 px）；都沒蓋到是 []。 */
const fieldCovers = (host) =>
	js(`const host = document.querySelector(${JSON.stringify(host)});
		const shown = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility === 'visible';
		const boxes = [...host.querySelectorAll('.picked, .formation-now, .field-empty, .field-toasts > *, .phone-toasts .toast')].filter(shown);
		const what = [
			...[...host.querySelectorAll('svg.field [data-member-id]')].map((d) => [d.querySelector(':scope > g > :is(circle, rect):not(.focus-ring):not(.ring)'), '圓點 ' + d.getAttribute('aria-label')]),
			...[...host.querySelectorAll('[data-strip-number]')].map((t) => [t, '條號 ' + t.textContent]),
			...[...host.querySelectorAll('[data-cell-number]')].map((t) => [t, '格號 ' + t.textContent]),
			...[...host.querySelectorAll('svg.field .front')].map((t) => [t, '正面／裁判']),
			...[...host.querySelectorAll('.squad-bar')].map((t) => [t, '分組工具列'])
		];
		// 場地 SVG 裡的東西放大後跑到畫面外面就被裁掉、看不到（例：放大後的「正面／裁判」），只算 SVG 裡看得到的那一塊
		const svg = host.querySelector('svg.field').getBoundingClientRect();
		const r = (e) => {
			const b = e.getBoundingClientRect();
			if (!(e instanceof SVGElement)) return b;
			return { left: Math.max(b.left, svg.left), right: Math.min(b.right, svg.right), top: Math.max(b.top, svg.top), bottom: Math.min(b.bottom, svg.bottom) };
		};
		const cut = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
		const out = [];
		for (const b of boxes) for (const [e, name] of what) if (e && shown(e) && cut(r(b), r(e)))
			out.push((b.className.split(' ')[0] || b.tagName) + '「' + b.textContent.trim().slice(0, 16) + '」蓋到' + name);
		return out;`);

/** 把 m 號擺到 (x, y) 公尺（在頁面裡跑，c 是 core、flow 是流程）的程式碼。 */
const placeAt = (id, x, y) => `{ const g = c.fieldGeometry(flow.field); const r = c.setPositions(flow, 'f1', { ${id}: [${x}, ${y}] }); if (r.kind !== 'ok') throw new Error(JSON.stringify(r)); flow = r.flow; }`;
/** 第 1 條、正面起第 1 格（場地左下角那一格）的中間。 */
const STRIP1_CELL1 = ['g.strips[0].rect.x + c.CELL_M / 2', 'g.strips[0].rect.y + g.strips[0].rect.height - c.CELL_M / 2'];
/** 場地外左下角（外圍框的左下角往內 0.3 公尺）。 */
const OUT_BOTTOM_LEFT = ['g.outer.x + 0.3', 'g.outer.y + g.outer.height - 0.3'];

/**
 * 開一份 4 人的流程（小美、小A、小B、小芳），more 改位置；c 是 core。
 * 跟 openPracticeFlow 一樣，但頁面還沒接好事件時放的檔沒人收（機器忙時），沒打開就再放一次（同 openSample）。
 */
async function openFour(more) {
	await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
	await waitFor(() => js(`return !!window.__svelte && !!document.querySelector('.home-open input[type=file]')`));
	await waitFor(async () => {
		await js(`const { libSample } = await import('/src/lib/test-flows.ts');
			const c = await import('/src/lib/core/index.ts');
			let flow = libSample();
			${more}
			const input = document.querySelector('.home-open input[type=file]');
			if (!input) return;
			const dt = new DataTransfer();
			dt.items.add(new File([c.writeFlowFile(flow, {})], '練習用.zip', { type: 'application/zip' }));
			input.files = dt.files;
			input.dispatchEvent(new Event('change', { bubbles: true }));`);
		await sleep(500);
		return js(`return !!document.querySelector('.rail, .phone-view')`);
	}, 30);
	await sleep(300);
}

/** 選到人按 Delete：跳「要刪動作，先點動作」的提示。 */
async function pressDelete() {
	await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
	await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
	await sleep(400);
}

/** 點 id 的人（觸控用手指），等說明框出來，做 then（放大、拖分界…，選了人之後才改版面），再按 Delete 跳提示；回傳每一步的蓋到清單。 */
async function pickAndToast(id, touch, then = async () => {}) {
	await js(`document.querySelector('.field-toasts [aria-label="收起提示"]')?.click()`);
	await sleep(200);
	const p = await rectOf(`.field-host [data-member-id="${id}"]`);
	await (touch ? tap(p.x, p.y) : click(p.x, p.y));
	await sleep(400);
	await then();
	await sleep(400);
	const picked = await js(`return document.querySelector('.field-host .picked')?.textContent.trim() ?? null`);
	const 只有說明框 = await fieldCovers('.field-host');
	await pressDelete();
	const toast = await js(`return document.querySelector('.field-toasts .toast')?.textContent.trim() ?? null`);
	const 加上提示 = await fieldCovers('.field-host');
	// 放到場地框外（時間軸上面）時也要整個看得到、「收起提示」點得到：沒被裁掉，也沒被時間軸蓋住
	const 收起點得到 = await js(`const b = document.querySelector('.field-toasts [aria-label="收起提示"]'); if (!b) return false;
		const r = b.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
		return !!t && b.contains(t) && r.top >= 0 && r.bottom <= innerHeight;`);
	const 在哪 = await js(`const t = document.querySelector('.field-toasts').getBoundingClientRect(), s = document.querySelector('.field-host .stage').getBoundingClientRect();
		return t.top >= s.bottom ? '場地框外' : '場地裡';`);
	return { picked, toast, 只有說明框, 加上提示, 收起點得到, 在哪, ok: !!picked && !!toast && !只有說明框.length && !加上提示.length && 收起點得到 };
}

await check('1440×900 選到場外左下角的人；選最下排第 1 格的人再放大到 ×1.3：左下的說明框和提示都不蓋到人、條號、格號、「正面／裁判」（#416，B12、U33）', async () => {
	await setViewport(1440, 900);
	await openFour(placeAt('m2', ...OUT_BOTTOM_LEFT) + placeAt('m3', ...STRIP1_CELL1));
	const outside = await pickAndToast('m2', false);
	await press('Escape');
	const zoomed = await pickAndToast('m3', false, () => hitAndClick('.rail button[aria-label="放大"]'));
	await press('Escape');
	return { ok: outside.ok && zoomed.ok, value: { 場外左下: outside, 放大後第1格: { 倍率: await zoomText(), ...zoomed } } };
});

await check('1024×768（觸控）選第 1 條第 1 格的人，再把場地和時間軸的分界往上拖到底：左下的說明框和提示都不蓋到人、條號、格號、「正面／裁判」（#416，B12、U33）', async () => {
	await setTouchViewport(1024, 768);
	await openFour(placeAt('m2', ...STRIP1_CELL1));
	const res = await pickAndToast('m2', true, () =>
		js(`const s = document.querySelector('[aria-label="場地和時間軸的分界"]');
			for (let i = 0; i < 60; i++) s.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));`));
	const size = await js(`const r = document.querySelector('.field-host .picked')?.getBoundingClientRect(); return r ? Math.round(r.width) + '×' + Math.round(r.height) : null`);
	await js(`document.querySelector('[aria-label="場地和時間軸的分界"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
	await clearTouch();
	return { ok: res.ok, value: { ...res, 說明框: size } };
});

for (const [w, h] of [[375, 667], [320, 640]]) {
	await check(`${w}×${h}（觸控）手機的檢視畫面點動作名字很長的人：左下角的字和提示不蓋到人、條號、格號、「正面／裁判」（#416，B12）`, async () => {
		await setTouchViewport(w, h);
		await openFour(`flow = c.updateAction(flow, 'x1', { name: '跳躍A接後空翻再接托舉' }).flow;` + placeAt('m2', ...STRIP1_CELL1));
		await sleep(300);
		const p = await rectOf('.phone-field [data-member-id="m1"]');
		await tap(p.x, p.y);
		await sleep(400);
		const text = await js(`return document.querySelector('.phone-field .formation-now').textContent.trim()`);
		const covers = await fieldCovers('.phone-view');
		await clearTouch();
		return { ok: text.startsWith('小美') && !covers.length, value: { 左下角: text, 蓋到: covers } };
	});
}

await check('1440×900 自訂 1 條直放、還沒有人：「場上還沒有人」的框不比場地寬，不蓋到格號、條號、「正面／裁判」（#416，U65）', async () => {
	await setViewport(1440, 900);
	await openFour(`flow = c.createFlow({ name: '一條', field: { strips: 1, layout: 'vertical' } }).flow;`);
	await waitFor(() => js(`return !!document.querySelector('.field-empty')`));
	await js(`document.querySelector('.field-toasts [aria-label="收起提示"]')?.click()`);
	await sleep(400);
	const m = await js(`const e = document.querySelector('.field-empty').getBoundingClientRect(), f = document.querySelector('.field-host svg.field .margin').getBoundingClientRect();
		return { 框: [Math.round(e.left), Math.round(e.right)], 場地: [Math.round(f.left), Math.round(f.right)] };`);
	const covers = await fieldCovers('.field-host');
	return { ok: m.框[0] >= m.場地[0] && m.框[1] <= m.場地[1] && !covers.length, value: { ...m, 蓋到: covers } };
});

// ---------- 練習（#424）：LAYOUT_ONLY='#424' 只跑這幾條 ----------

// 這一條只點記號不存（不留草稿），放在前面：下一條要再開一次同一支練習用的流程
await check('390×844（觸控）練習記錄卡：第一下就點 ✗，「全部 ✓ 存」換成「其他補 ✓ 存」，存檔鈕和下面的記號不動（#424，U107）', async () => {
	await setTouchViewport(390, 844);
	try {
		await openPracticeFlow();
		await waitFor(async () => {
			const go = await rectOf('.topbar .view button:last-child');
			await tap(go.x, go.y);
			return js(`return !!document.querySelector('.card .phase .mark')`);
		}, 30);
		const fail = await js(`const b = document.querySelector('.card .phase:nth-child(2) .mark.fail');
			b.scrollIntoView({ block: 'center' });
			const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`);
		return await staysPut(
			{ 存這一次: '.card .save', 存檔鈕: '.card .all-ok', 下法的勾: '.card .phase:nth-child(3) .mark.ok' },
			() => tap(fail.x, fail.y),
			`document.querySelector('.card .all-ok > span:last-child:not(.gone)')`
		);
	} finally {
		await clearTouch();
	}
});

await check('844×390、667×375（觸控，手機橫拿）練習記錄頁：第一張卡從名字到「全部 ✓ 存」不用上下捲就整個看得到（#424，U120）', async () => {
	await setTouchViewport(844, 390);
	try {
		await openPracticeFlow();
		// 剛開好時偶爾點不到「練習」：點到卡片出來為止
		await waitFor(async () => {
			const go = await rectOf('.topbar .view button:last-child');
			await tap(go.x, go.y);
			return js(`return !!document.querySelector('.card .phase .mark')`);
		}, 30);
		const measure = () =>
			js(`const box = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)]; };
				const p = document.querySelector('.practice');
				return { 畫面高: innerHeight, 捲了: p.scrollTop, 上方列: box('.topbar'), 練習頁頭: box('.practice > header'), 全上那一排: box('.run'), 第一張卡: box('.card'),
					卡名字: box('.card header'), 全部存: box('.card .all-ok'), 卡片區: box('.record .cards'), 下拉: box('.record .pick'), 每天的表: box('.record .rates'),
					練習畫面: box('.practice'), 捲得動: p.scrollHeight > p.clientHeight };`);
		// 每天的表在卡片下面，不疊到卡片上；練習畫面不超出畫面，往下捲得到每天的表
		const fits = (r) =>
			!!r.第一張卡 && r.卡名字[1] >= r.上方列[3] && r.全部存[3] <= r.畫面高 && r.每天的表[1] >= r.卡片區[3] && r.練習畫面[3] <= r.畫面高 && r.捲得動;
		// 存好一次：「已記下…・刪掉」浮在畫面上（留 10 秒），不能蓋住存檔鈕和記號，不然接著按會按到「刪掉」
		const free = () =>
			js(`return Object.fromEntries(Object.entries({ 存這一次: '.card .save', 存檔鈕: '.card .all-ok', 下法的勾: '.card .phase:nth-child(3) .mark.ok', 下法的叉: '.card .phase:nth-child(3) .mark.fail' }).map(([k, s]) => {
				const e = document.querySelector(s); const r = e.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
				return [k, !!t && e.contains(t)]; }))`);
		const ok = await rectOf('.card .phase .mark.ok');
		await tap(ok.x, ok.y);
		const save = await rectOf('.card .save');
		await tap(save.x, save.y);
		const toasted = await js(`return [...document.querySelectorAll('.toast')].some((t) => t.getClientRects().length && t.textContent.includes('已記下'))`);
		const wide = { ...(await measure()), 提示出現了: toasted, 點得到: await free() };
		await setTouchViewport(667, 375);
		const small = { ...(await measure()), 點得到: await free() };
		const clear = (r) => Object.values(r.點得到).every(Boolean);
		return { ok: fits(wide) && fits(small) && toasted && clear(wide) && clear(small), value: { '844×390': wide, '667×375': small } };
	} finally {
		await clearTouch();
	}
});

// ---------- 隊員名單（#425） ----------

/** 開一份流程（libSample 再照 more 改），切到隊員分頁。 */
async function openMembers(more = '') {
	await setViewport(1440, 900);
	await openPracticeFlow(more);
	await js(`document.getElementById('tab-members').click()`);
	await waitFor(() => js(`return !!document.querySelector('.members li .no')`));
	await sleep(200);
}

/**
 * 在頁面裡跑：名單上擠到的標記、名字欄的左邊（對齊就只有一個值）、排錯的列。
 * 排錯：電腦上名字、選單、按鈕在同一行；觸控（pointer: coarse）時名字自己一行，選單和按鈕在下一行。
 */
const ROSTER_JS = `const nos = [...document.querySelectorAll('.members li .no')];
		const coarse = matchMedia('(pointer: coarse)').matches;
		const rowOf = (li) => {
			const name = li.querySelector('.name-cell').getBoundingClientRect();
			const select = li.querySelector('select').getBoundingClientRect();
			const remove = li.querySelector('.remove').getBoundingClientRect();
			const below = select.top >= name.bottom - 0.5 && Math.abs(remove.top - select.top) < 12;
			const same = Math.abs(select.top - name.top) < 12 && Math.abs(remove.top - name.top) < 12;
			return coarse ? below : same;
		};
		// 圓圈高度是固定的：字擠成上下兩行時圓圈不會變高，要量字排成幾行、有沒有超出圓圈
		const squeezed = (n) => {
			const range = document.createRange();
			range.selectNodeContents(n);
			const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
			const text = range.getBoundingClientRect();
			const box = n.getBoundingClientRect();
			return lines > 1 || text.left < box.left - 0.5 || text.right > box.right + 0.5;
		};
		return {
			擠到的標記: nos.filter(squeezed).map((n) => n.textContent + ' ' + Math.round(n.getBoundingClientRect().width) + 'px'),
			名字欄的左邊: [...new Set([...document.querySelectorAll('.members li .name-cell input')].map((i) => Math.round(i.getBoundingClientRect().left)))],
			排錯的列: [...document.querySelectorAll('.members li')].filter((li) => !rowOf(li)).map((li) => li.querySelector('.name-cell input').value)
		};`;

await check('隊員名單：標記是開頭字時，兩個字的標記拉成膠囊、不疊成兩行、不超出；每一列的名字欄還是對齊；觸控時名字一行、選單和按鈕排第二行（B28）', async () => {
	await openMembers(`flow = core.addMembers(flow, ['王小明', '王小美', '隊員01'].map((name) => ({ name, gender: 'F', globalRole: 'base' }))).flow;
		flow = core.setMarkers(flow, 'initial').flow;`);
	const value = { 1440: await js(ROSTER_JS) };
	await setTouchViewport(1024, 768);
	value['1024 觸控'] = await js(ROSTER_JS);
	await clearTouch();
	await setViewport(1440, 900);
	const good = (r) => r.擠到的標記.length === 0 && r.名字欄的左邊.length === 1 && r.排錯的列.length === 0;
	return { ok: good(value[1440]) && good(value['1024 觸控']), value };
});

await check('隊員名單：點號碼圓圈改號碼，框至少 36 px 寬（兩位數不擠），名字欄不會被推走（U44）', async () => {
	await openMembers();
	const circle = await rectOf('.members li .no');
	const moved = await staysPut({ 名字欄: '.members li .name-cell input' }, () => click(circle.x, circle.y), `document.querySelector('.members .no-input')`);
	const width = await js(`return Math.round(document.querySelector('.members .no-input')?.getBoundingClientRect().width ?? 0)`);
	return { ok: moved.ok && width >= 36, value: { 號碼框寬: width, ...moved.value } };
});

await check('隊員名單：滿 40 人時加隊員的名字框和選單是灰底，看起來就不能打（U67）', async () => {
	await setViewport(1440, 900);
	await openBigFlow();
	await js(`document.getElementById('tab-members').click()`);
	await waitFor(() => js(`return !!document.querySelector('.members .add textarea:disabled')`));
	const r = await js(`const bg = (sel) => getComputedStyle(document.querySelector(sel)).backgroundColor;
		return { 名字框: bg('.members .add textarea'), 選單: bg('.members .add select'), 表單: bg('.members .add') };`);
	const gray = (c) => c !== 'rgb(255, 255, 255)' && c !== r.表單;
	return { ok: gray(r.名字框) && gray(r.選單), value: r };
});

// ---------- 拍點格子（#427）：LAYOUT_ONLY='#427' 只跑這幾條 ----------
/** 開 libSample（more 改流程，ok 拿出成功的流程），在泳道點 x1，等拍點格子出來。 */
async function openCueGrid(more = '') {
	await setViewport(1440, 900);
	await openPracticeFlow(`const ok = (r) => { if (r.kind !== 'ok') throw new Error(JSON.stringify(r)); return r.flow; };
		${more}`);
	await js(`document.querySelector('[data-lane="m1"] [data-action-id="x1"]').click()`);
	await waitFor(() => js(`return !!document.querySelector('.cues .cell[aria-label="1-3"]')`));
	await sleep(200);
}
/** 拍點格子裡的拍點（選 selector）：字有沒有整個看得到（沒被「…」截掉、沒被按鈕裁掉）。 */
const cueTexts = (selector) =>
	js(`return [...document.querySelectorAll(${JSON.stringify(selector)})].map((b) => {
		const w = b.querySelector('.w');
		return { 字: (w ?? b).textContent.trim(), 整個看得到: !w || (w.scrollWidth <= w.clientWidth + 0.5 && b.scrollWidth <= b.clientWidth + 0.5) };
	});`);

await check('1440×900 拍點格子：數字格那一排剛好在右邊欄底部時點一拍，那一排的拍子、步驟、手位捲進畫面（#427 U86）', async () => {
	await openCueGrid();
	// 1-3 的數字格下緣貼在右邊欄底部：下面的拍子、步驟、手位都在看得到的範圍外
	await js(`const cell = document.querySelector('.cues .cell[aria-label="1-3"]'); const panel = cell.closest('.panel');
		panel.scrollTop += cell.getBoundingClientRect().bottom - (panel.getBoundingClientRect().bottom - 2);
		await new Promise((r) => setTimeout(r, 150));`);
	const c = await rectOf('.cues .cell[aria-label="1-3"]');
	await click(c.x, c.y);
	await sleep(400);
	const r = await js(`const panel = document.querySelector('.cues').closest('.panel').getBoundingClientRect();
		const cell = document.querySelector('.cues .cell[aria-label="1-3"]').getBoundingClientRect();
		const motion = document.querySelector('.cues .slot.motion[data-at="4"]').getBoundingClientRect();
		return { 右邊欄: [Math.round(panel.top), Math.round(panel.bottom)], 數字格: [Math.round(cell.top), Math.round(cell.bottom)], 手位格下緣: Math.round(motion.bottom) };`);
	return { ok: r.手位格下緣 <= r.右邊欄[1] + 0.5 && r.數字格[0] >= r.右邊欄[0], value: r };
});

await check('1440×900 拍點格子：一拍寬的格子放 touchdown（給上層），旁邊空著就延伸過去，字整個看得到（#427 U84）', async () => {
	await openCueGrid(`flow = ok(core.placeCue(flow, 'x1', { kind: 'motion', at: 0, len: 2, word: 'touchdown', who: { role: '上層' } }));`);
	const texts = await cueTexts('.cues .item.motion');
	return { ok: texts.length === 1 && texts[0].字.startsWith('touchdown') && texts[0].整個看得到, value: texts };
});

await check('1440×900 拍點格子：動作從 & 開始，跨八拍的一拍 down 只寫一次 down、整個看得到，另一半不寫半截的字（#427 U85）', async () => {
	await openCueGrid(`flow = ok(core.updateAction(flow, 'x1', { start: 1 }, { confirmed: true }));
		flow = ok(core.placeCue(flow, 'x1', { kind: 'count', at: 14, len: 2, word: 'down' }));`);
	// 兩個半格（.item），字可以寫在半格右邊空著的格子裡（.spill）
	const texts = await cueTexts('.cues .item.down, .cues .spill.down');
	const written = texts.filter((t) => t.字);
	return { ok: written.length === 1 && written[0].字 === 'down' && written[0].整個看得到, value: texts };
});

// ---------- 列印和總表（#422）：LAYOUT_ONLY='#422' 只跑這幾條 ----------

/**
 * 開練習用的流程（libSample）再加：
 * 「四組」技巧：16 個名字很長的人分 4 組（組員名單很寬），三個環節，今天每組分段練 28 次（✓、△、✗ 都有，合計 112 次）；
 * actions 個「一個人」跳躍（只有一個環節，每個一塊），記全上的表很長。
 * 打開後切到練習的 page 頁（'記錄' 或 '總表'）。
 */
async function openFourSquads(page, actions = 0) {
	await openPracticeFlow(`const { localDate } = await import('/src/lib/local-date.ts');
		const of = (r) => { if (r.kind !== 'ok') throw new Error(JSON.stringify(r)); return r.flow; };
		flow = of(core.updateSegment(flow, 's1', { eights: 4 + 2 * ${actions}, lastBeats: 8 }));
		const names = [...'甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳'].map((c) => '長名字隊員' + c);
		flow = of(core.addMembers(flow, names.map((name, i) => ({ name, gender: 'F', globalRole: i % 4 ? 'base' : 'top' }))));
		const ids = flow.members.slice(4).map((m) => m.id);
		flow = of(core.addAction(flow, { segmentId: 's1', category: 'stunt', name: '四組', start: 16, length: 16, note: '',
			members: ids.map((memberId, i) => ({ memberId, role: i % 4 ? '主底' : '上層' })) }));
		const x = flow.actions.at(-1).id;
		for (const [kind, at, len] of [['load', 0, 4], ['hold', 4, 8], ['dismount', 12, 4]]) flow = of(core.addPhase(flow, x, { kind, name: '', beats: { at, len } }));
		for (const [i, id] of ids.entries()) flow = of(core.setSquad(flow, x, [id], 1 + Math.floor(i / 4)));
		const action = flow.actions.find((a) => a.id === x);
		const [p1, p2, p3] = action.successRate.phases.map((p) => p.id);
		for (const who of core.squadsOf(action))
			for (let k = 0; k < 28; k++)
				flow = of(core.recordAttempt(flow, x, { date: localDate(), who, practice: 'drill', whole: true,
					marks: { [p1]: '✓', [p2]: k % 7 === 0 ? '△' : '✓', [p3]: k % 3 === 0 ? '✗' : '✓' } }));
		for (let i = 0; i < ${actions}; i++) {
			flow = of(core.addAction(flow, { segmentId: 's1', category: 'jump', name: '跳' + (i + 1), start: 32 + 16 * i, length: 16, note: '',
				members: [{ memberId: 'm1', role: null }] }));
			flow = of(core.addPhase(flow, flow.actions.at(-1).id, { kind: 'jump', name: '整個跳', beats: { at: 0, len: 16 } }));
		}`);
	await js(`[...document.querySelectorAll('.topbar .view button')].find((b) => b.textContent.trim() === '練習').click()`);
	await sleep(200);
	await js(`[...document.querySelectorAll('.practice .pages button')].find((b) => b.textContent.trim() === ${JSON.stringify(page)}).click()`);
	await sleep(300);
}
/** 總表「四組」那一塊（表頭：環節、4 組、合計）。 */
const FOUR = `[...document.querySelectorAll('.summary .block')].find((b) => b.querySelectorAll('thead th').length === 6)`;
/** 一個元素整個在畫面上看得到、沒被蓋住（中心點點得到它）。 */
const REACHABLE = `const reachable = (el) => { if (!el) return false; const r = el.getBoundingClientRect();
		const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
		return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth && !!top && el.contains(top); };`;

await check('#422 列印：總表印出標題列（流程名字、日期、期間、練法）；全上表印出流程名字、日期，按了「這個沒做」的動作印「這次沒做」；畫面上不出現（U20）', async () => {
	await setViewport(1440, 900);
	await openFourSquads('總表');
	const head = `const h = document.querySelector('.summary .print-head'); return { 看得到: !!h?.checkVisibility(), 字: h?.innerText.replace(/\\s+/g, ' ') };`;
	const screen = await js(head);
	const printed = await asPrinted(() => js(head));
	await js(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('記一次全上')).click()`);
	await sleep(300);
	await js(`document.querySelector('.sheet .block:last-of-type .stop').click()`);
	await sleep(200);
	const sheet = `const meta = document.querySelector('.sheet header .print-only'), off = document.querySelector('.sheet .block.off .print-only');
		return { 流程和日期: meta?.checkVisibility() ? meta.innerText : null, 沒做: off?.checkVisibility() ? off.innerText : null };`;
	const sheetScreen = await js(sheet);
	const sheetPrinted = await asPrinted(() => js(sheet));
	await setViewport(1440, 900);
	const ok = !screen.看得到 && printed.看得到 && /測試/.test(printed.字) && /期間/.test(printed.字) && /練法/.test(printed.字)
		&& !sheetScreen.流程和日期 && !sheetScreen.沒做 && /測試/.test(sheetPrinted.流程和日期 ?? '') && sheetPrinted.沒做 === '這次沒做';
	return { ok, value: { 總表畫面上: screen, 總表印出來: printed, 全上表畫面上: sheetScreen, 全上表印出來: sheetPrinted } };
});

await check('#422 列印：總表的「28 次」「112 次」這種數字不拆成兩行（U96），格子和圖例的紅黃綠底色印得出來（U97）', async () => {
	await setViewport(1440, 900);
	await openFourSquads('總表');
	const r = await asPrinted(() =>
		js(`const lines = (el) => { const range = document.createRange(); range.selectNodeContents(el);
				return new Set([...range.getClientRects()].filter((x) => x.width).map((x) => Math.round(x.top))).size; };
			const block = ${FOUR};
			const split = [...block.querySelectorAll('td strong, td small')].filter((el) => lines(el) > 1).map((el) => el.textContent);
			const adjust = (el) => { const s = getComputedStyle(el); return s.printColorAdjust || s.webkitPrintColorAdjust; };
			const colored = [...document.querySelectorAll('.summary td.good, .summary td.fair, .summary td.poor, .summary .legend span')];
			return { 拆成兩行的數字: split, 合計: [...block.querySelectorAll('td.total')].map((td) => td.innerText.replace(/\\s+/g, ' ')),
				不印底色的: colored.filter((el) => adjust(el) !== 'exact').map((el) => el.className.split(' ')[0]), 有顏色的格子: colored.length };`)
	);
	await setViewport(1440, 900);
	return { ok: r.拆成兩行的數字.length === 0 && r.有顏色的格子 > 4 && r.不印底色的.length === 0, value: r };
});

await check('#422 390×844（觸控）手機總表：4 組的動作不用往右滑就看得到合計，旁邊至少看得到兩組（U98）', async () => {
	await setTouchViewport(390, 844);
	try {
		await openFourSquads('總表');
		return await js(`${REACHABLE}
			const block = ${FOUR};
			block.scrollIntoView({ block: 'start' });
			await new Promise((r) => setTimeout(r, 100));
			const heads = [...block.querySelectorAll('thead th')];
			const scroll = block.querySelector('.scroll').getBoundingClientRect();
			const total = heads.at(-1);
			const squads = heads.slice(1, -1).filter((th) => { const r = th.getBoundingClientRect(); return r.left >= scroll.left - 1 && r.right <= total.getBoundingClientRect().left + 1; });
			const v = { 合計看得到: reachable(total) && reachable(block.querySelector('tbody td.total')), 整個看得到的組: squads.length,
				每組寬: heads.slice(1, -1).map((th) => Math.round(th.getBoundingClientRect().width)) };
			return { ok: v.合計看得到 && v.整個看得到的組 >= 2, value: v };`);
	} finally {
		await clearTouch();
		await setViewport(1440, 900);
	}
});

await check('#422 1440×900 總表點第 4 組的格子：打開的明細不蓋住同一列的合計（U100）', async () => {
	await setViewport(1440, 900);
	await openFourSquads('總表');
	await js(`${FOUR}.querySelector('tbody tr td:nth-child(5) .cell').click()`);
	await sleep(400);
	return js(`${REACHABLE}
		const row = ${FOUR}.querySelector('tbody tr');
		const total = row.querySelector('td.total'), detail = document.querySelector('.detail');
		const v = { 明細開著: !!detail, 合計看得到: reachable(total), 合計右邊: Math.round(total.getBoundingClientRect().right), 明細左邊: Math.round(detail?.getBoundingClientRect().left ?? 0),
			點的那格看得到: reachable(row.querySelector('td:nth-child(5)')) };
		return { ok: v.明細開著 && v.合計看得到 && v.點的那格看得到, value: v };`);
});

await check('#422 總表明細的 ✓△✗ 跟記錄頁的記號同一個顏色（U111）', async () => {
	await setViewport(1440, 900);
	await openFourSquads('記錄');
	const record = await js(`const c = (sel) => getComputedStyle(document.querySelector(sel)).color;
		return { '✓': c('.card .mark.ok'), '△': c('.card .mark.minor'), '✗': c('.card .mark.fail') };`);
	await js(`[...document.querySelectorAll('.practice .pages button')].find((b) => b.textContent.trim() === '總表').click()`);
	await sleep(300);
	await js(`${FOUR}.querySelector('tr.whole .cell').click()`);
	await sleep(400);
	const detail = await js(`const out = {};
		const walk = document.createTreeWalker(document.querySelector('.detail .days'), NodeFilter.SHOW_TEXT);
		for (let n = walk.nextNode(); n; n = walk.nextNode())
			for (const m of ['✓', '△', '✗']) if (n.textContent.includes(m)) (out[m] ??= new Set()).add(getComputedStyle(n.parentElement).color);
		return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, [...v]]));`);
	const ok = ['✓', '△', '✗'].every((m) => detail[m]?.length === 1 && detail[m][0] === record[m]);
	return { ok, value: { 記錄頁: record, 明細: detail } };
});

for (const [w, h, touch] of [[1440, 900, false], [390, 844, true]]) {
	await check(`#422 ${w}×${h} 記一次全上 12 個動作：「存這次全上」「取消」「列印」不用捲到最下面就按得到；改過格子按取消，問的那一句也看得到（U99）`, async () => {
		if (touch) await setTouchViewport(w, h);
		else await setViewport(w, h);
		try {
			await openFourSquads('記錄', 10);
			await js(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('記一次全上')).click()`);
			// 開檔的「已開啟…」提示幾秒後自己收掉（浮在練習畫面下方，跟黏在底下的按鈕列疊在一起），等它收掉再量
			await waitFor(() => js(`return !document.querySelector('.toast')`), 50);
			const buttons = await js(`${REACHABLE}
				const practice = document.querySelector('.practice');
				const out = { 要捲: practice.scrollHeight > practice.clientHeight + 100 };
				for (const b of document.querySelectorAll('.sheet footer button')) out[b.textContent.trim()] = reachable(b);
				return out;`);
			await js(`document.querySelector('.sheet .slot:not(:disabled)').click()`);
			await sleep(200);
			await js(`[...document.querySelectorAll('.sheet footer button')].find((b) => b.textContent.trim() === '取消').click()`);
			await sleep(300);
			const ask = await js(`${REACHABLE}
				const keep = [...document.querySelectorAll('.sheet button')].find((b) => b.textContent.trim() === '繼續記');
				const out = { 繼續記: reachable(keep) };
				keep?.click();
				return out;`);
			const v = { ...buttons, ...ask };
			return { ok: v.要捲 && Object.values(v).every(Boolean) && Object.keys(v).length === 5, value: v };
		} finally {
			if (touch) await clearTouch();
			await setViewport(1440, 900);
		}
	});
}

// ---------- 流程影片（#423）：LAYOUT_ONLY='#423' 只跑這幾條 ----------

await check('#423 1000×800（電腦的視窗縮小）選單：灰的「輸出影片」和原因整個看得到、在小窗裡，小窗沒被原因撐寬（U105）', async () => {
	await setViewport(1000, 800);
	await openSample();
	await hitAndClick('.topbar .menu');
	await waitFor(() => js(`return !!document.querySelector('.menu-pop')`)).catch(() => {});
	const r = await js(`const pop = document.querySelector('.menu-pop');
		if (!pop) return null;
		const b = [...pop.querySelectorAll('button')].find((x) => x.textContent.trim() === '輸出影片');
		const why = document.getElementById('menu-video-why');
		if (!b || !why) return { 有灰的輸出影片: !!b, 有原因: !!why };
		const p = pop.getBoundingClientRect();
		const inside = (r) => r.left >= p.left - 0.5 && r.right <= p.right + 0.5 && r.top >= p.top - 0.5 && r.bottom <= p.bottom + 0.5 && r.bottom <= innerHeight;
		return { 停用: b.disabled, 原因: why.textContent.trim(), 按鈕在小窗裡: inside(b.getBoundingClientRect()), 原因在小窗裡: inside(why.getBoundingClientRect()),
			原因字沒溢出: why.scrollWidth <= why.clientWidth + 1, 原因高: Math.round(why.getBoundingClientRect().height), 小窗寬: Math.round(p.width) };`);
	await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
	// 中文的原因一行寫得下（不會折出只剩一個字的第二行）
	return { ok: !!r && r.停用 === true && r.按鈕在小窗裡 && r.原因在小窗裡 && r.原因字沒溢出 && r.原因高 < 24 && r.小窗寬 <= 280, value: r };
});

await check('#423 1024×768 輸出影片對話框：開始前寫影片種類、大約多大，一行放得下（U104）', async () => {
	await setViewport(1024, 768);
	await openSample();
	await hitAndClick('.topbar .menu');
	await hitAndClick('.menu-pop button[title="輸出影片"]');
	await waitFor(() => js(`return /直的 MP4/.test(document.querySelector('.video-dialog')?.textContent ?? '')`), 100).catch(() => {});
	const r = await js(`const d = document.querySelector('.video-dialog');
		if (!d) return null;
		const kind = [...d.querySelectorAll('p')].find((p) => p.textContent.includes('直的 MP4'));
		return { 種類: kind?.textContent.trim() ?? null, 高: kind ? Math.round(kind.getBoundingClientRect().height) : 0 };`);
	await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
	return { ok: !!r && !!r.種類 && r.高 > 0 && r.高 < 24, value: r };
});

await check('八拍表的小站位圖：有人站在最後一排、最左一條，條號也不跟圓點疊在一起（直放、橫放）（#421，B29）', async () => {
	await setViewport(1440, 900);
	const value = {};
	for (const [layout, pos] of [
		// 站得開（範圍大、圓點和條號跟著放大），最後一排（直放）、最左一條（橫放）有人站在第 5 條的正中間
		['vertical', { m1: [-7, -5], m2: [0, -5], m3: [7, -5], m4: [0, 3] }],
		['horizontal', { m1: [-5, -7], m2: [-5, 0], m3: [-5, 7], m4: [3, 0] }]
	]) {
		await openPracticeFlow(`if ('${layout}' === 'horizontal') flow = core.adjustField(flow, { strips: 9, layout: 'horizontal' }, { confirmed: true }).flow;
			flow = core.setPositions(flow, flow.formations[0].id, ${JSON.stringify(pos)}).flow;`);
		await openEightCount();
		value[layout] = await js(`const fig = document.querySelector('.print-sheet figure');
			if (!fig) return '沒有小站位圖';
			const hit = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
			const dots = [...fig.querySelectorAll('g.dot')].map((d) => [d.querySelector('text')?.textContent, d.getBoundingClientRect()]);
			return [...fig.querySelectorAll('[data-strip-number]')].flatMap((t) => {
				const r = t.getBoundingClientRect();
				return dots.filter(([, d]) => hit(r, d)).map(([n]) => '條號 ' + t.textContent + ' 疊到 ' + n);
			});`);
		await js(`document.querySelector('.print-sheet button.close, .print-sheet [aria-label="關閉"]')?.click()`);
	}
	return { ok: Object.values(value).every((v) => Array.isArray(v) && v.length === 0), value };
});

// ---------- 時間軸和播放頭（#428）：LAYOUT_ONLY='#428' 只跑這幾條 ----------

/** 範例流程拉長到 40 個八拍（128 秒）：1440 寬自動放滿時維持 ×1（1 秒 16 px）。more 再改 flow（core 是流程核心）。 */
const openLongFlow = (more = '') => openPracticeFlow(`flow = core.updateSegment(flow, 's1', { eights: 40, lastBeats: 8 }).flow; ${more}`);
const where = () => js(`return document.querySelector('[aria-label="目前位置"]').textContent`);
/** 播放頭在時間軸上的哪裡（離時間軸內容左緣幾 px，不管捲到哪）。 */
const playheadPx = () => js(`return parseFloat(document.querySelector('[data-playhead-line]').style.left) - 148`);

await check('#428 1440×900 右邊欄在「隊員」分頁：把場地和右邊欄的分界往左拖 200 px，右邊欄跟著變寬（B13）', async () => {
	await setViewport(1440, 900);
	await openBigFlow();
	await js(`document.getElementById('tab-members').click(); window.__drags = [];
		document.addEventListener('dragstart', (e) => window.__drags.push(e.target.outerHTML?.slice(0, 60) ?? String(e.target)), true);`);
	await sleep(300);
	const split = await rectOf('.col-split');
	const before = await js(`return Math.round(document.querySelector('aside.inspector').getBoundingClientRect().width)`);
	// 讓 Chrome 真的起拖放（headless 沒有系統的拖放，不攔的話不會開始拖）
	await send('Input.setInterceptDrags', { enabled: true });
	// 按在一個號碼圈那一行的高度；第一步拖到右邊欄變寬後，原本按下去的地方剛好在號碼圈上（實測報告：拖二、三十 px 就停住）
	const no = await js(`const r = [...document.querySelectorAll('.members .no[draggable="true"]')].map((n) => n.getBoundingClientRect())
		.find((r) => r.top > 200 && r.bottom < innerHeight - 100);
		return { y: r.top + r.height / 2, first: Math.round(r.left + r.width / 2 - ${split.x}) };`);
	await mouse('mousePressed', split.x, no.y);
	for (const dx of [no.first, ...Array.from({ length: 18 }, (_, i) => no.first + (i + 1) * 10)]) { await mouse('mouseMoved', split.x - dx, no.y); await sleep(30); }
	await mouse('mouseReleased', split.x - no.first - 180, no.y, 0);
	await send('Input.setInterceptDrags', { enabled: false });
	await sleep(300);
	const after = await js(`return Math.round(document.querySelector('aside.inspector').getBoundingClientRect().width)`);
	const drags = await js(`return window.__drags`);
	await js(`document.querySelector('.col-split').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
	return { ok: after - before >= 180, value: { 拖之前: before, 拖之後: after, dragstart: drags } };
});

await check('#428 1440×900 播放頭線經過站位列的那一段：按住往右拖，播放頭跟著走（B35）', async () => {
	await setViewport(1440, 900);
	await openLongFlow();
	const ruler = await rectOf('.timeline .ruler');
	// 播放頭先停在 20 秒（附近沒有站位）
	await click(ruler.left + 20 * 16, ruler.y);
	const film = await rectOf('.timeline .row.film');
	const x = (await rectOf('.timeline .ph-film')).x;
	const hit = await js(`return document.elementFromPoint(${x}, ${film.y})?.outerHTML.slice(0, 60)`);
	const before = await playheadPx();
	await mouse('mousePressed', x, film.y);
	for (let dx = 10; dx <= 80; dx += 10) { await mouse('mouseMoved', x + dx, film.y); await sleep(30); }
	await mouse('mouseReleased', x + 80, film.y, 0);
	await sleep(300);
	const after = await playheadPx();
	return { ok: Math.abs(after - before - 80) <= 7, value: { 按到: hit, 拖之前: before, 拖之後: after } };
});

await check('#428 1440×1000 時間軸縮到比畫面窄：捲不動，開頭不被藏起來；捲過播放頭時，播放頭線不畫在左邊名字欄底下（B43）', async () => {
	await setViewport(1440, 1000);
	// 45 個八拍（144 秒）縮到 ×0.5：流程 1152 px，連名字欄放得進 1440 寬；原本後面多留的 200 px 空白讓它能多捲 60 px
	await openLongFlow(`flow = core.updateSegment(flow, 's1', { eights: 45, lastBeats: 8 }).flow;`);
	for (let i = 0; i < 2; i++) await js(`document.querySelector('.timeline button[aria-label="時間軸縮小"]')?.click()`);
	await sleep(300);
	const small = await js(`const t = document.querySelector('.timeline'); t.scrollLeft = 1000;
		await new Promise((r) => setTimeout(r, 100));
		const inner = t.querySelector('.inner').getBoundingClientRect();
		const wide = [...t.querySelectorAll('*')].filter((el) => el.getBoundingClientRect().right > t.getBoundingClientRect().right + 1).map((el) => el.outerHTML.slice(0, 50)).slice(0, 5);
		const v = { 倍數: t.querySelector('.zoom-val').textContent, 捲了: t.scrollLeft, 內容寬: t.scrollWidth, 看得到的寬: t.clientWidth, inner寬: Math.round(inner.width), 超出右邊: wide };
		t.scrollLeft = 0;
		return v;`);
	// 放大、播放頭回到開頭、捲 40 px：播放頭線在名字欄那裡（x ≈ 108），名字欄下面空白的地方不能看到它
	for (let i = 0; i < 6; i++) await js(`document.querySelector('.timeline button[aria-label="時間軸放大"]')?.click()`);
	await sleep(300);
	await js(`document.querySelector('.timeline-host').focus()`);
	await press('Home');
	const big = await js(`const t = document.querySelector('.timeline'); t.scrollLeft = 40;
		await new Promise((r) => setTimeout(r, 200));
		const tl = t.getBoundingClientRect();
		const lanes = [...t.querySelectorAll('[data-lane]')];
		const y = lanes.at(-1).getBoundingClientRect().bottom + 10;
		const ph = document.querySelector('[data-playhead-line]').getBoundingClientRect();
		const x = ph.left + ph.width / 2;
		const hit = y < tl.bottom ? document.elementFromPoint(x, y) : null;
		const v = { 捲了: t.scrollLeft, 播放頭線x: Math.round(x - tl.left), 量的高度: Math.round(y - tl.top), 時間軸高: Math.round(tl.height), 點到: hit?.outerHTML.slice(0, 50) ?? null };
		t.scrollLeft = 0;
		return v;`);
	const ok = small.倍數 === '×0.5' && small.捲了 === 0 && small.內容寬 <= small.看得到的寬 && big.捲了 === 40 && big.點到 !== null && !big.點到.includes('data-playhead-line');
	return { ok, value: { 縮小: small, 放大後捲一點: big } };
});

await check('#428 1440×900 放大後按住播放頭拖到時間軸右邊緣不動：時間軸自己往右捲，播放頭跟著走（U76）', async () => {
	await setViewport(1440, 900);
	await openLongFlow();
	const tl = await rectOf('.timeline');
	const ruler = await rectOf('.timeline .ruler');
	const view = await js(`return document.querySelector('.timeline').clientWidth - 148`);
	await mouse('mousePressed', ruler.left + 100, ruler.y);
	for (let x = ruler.left + 150; x < tl.right - 10; x += 100) { await mouse('mouseMoved', x, ruler.y); await sleep(30); }
	await mouse('mouseMoved', tl.right - 10, ruler.y);
	await sleep(1500);
	await mouse('mouseReleased', tl.right - 10, ruler.y, 0);
	await sleep(300);
	const v = { 捲了: await js(`return document.querySelector('.timeline').scrollLeft`), 播放頭: await playheadPx(), 本來看得到的寬: view };
	return { ok: v.捲了 > 50 && v.播放頭 > view + 50, value: v };
});

await check('#428 1440×900 按住色條拖到時間軸右邊緣不動：時間軸自己往右捲，放開時動作停在捲過去的地方（U76）', async () => {
	await setViewport(1440, 900);
	await openLongFlow();
	const tl = await rectOf('.timeline');
	const bar = await rectOf('[data-lane="m1"] [data-action-id="x1"]');
	const view = await js(`return document.querySelector('.timeline').clientWidth - 148`);
	await mouse('mousePressed', bar.x, bar.y);
	for (let x = bar.x + 50; x < tl.right - 10; x += 100) { await mouse('mouseMoved', x, bar.y); await sleep(30); }
	await mouse('mouseMoved', tl.right - 10, bar.y);
	await sleep(1500);
	await mouse('mouseReleased', tl.right - 10, bar.y, 0);
	await sleep(300);
	const v = await js(`const t = document.querySelector('.timeline');
		return { 捲了: t.scrollLeft, 色條左緣: parseFloat(document.querySelector('[data-lane="m1"] [data-action-id="x1"]').style.left), 本來看得到的寬: ${view} };`);
	return { ok: v.捲了 > 50 && v.色條左緣 > view, value: v };
});

await check('#428 1440×900 ×1.0 的 5 秒口號段：段名和後面的秒數都看得到，沒被「＋」蓋住（U71）', async () => {
	await setViewport(1440, 900);
	await openLongFlow(`flow = core.addSegment(flow, 'chant', null, 50).flow;`);
	const r = await js(`const seg = document.querySelector('.timeline .seg.chant');
		seg.scrollIntoView({ inline: 'center' });
		await new Promise((r) => setTimeout(r, 200));
		const s = seg.getBoundingClientRect(), name = seg.querySelector('b'), meta = seg.querySelector('.meta');
		const m = meta.getBoundingClientRect(), n = name.getBoundingClientRect(), plus = seg.nextElementSibling.getBoundingClientRect();
		const over = (a) => a.right > plus.left && a.left < plus.right && a.bottom > plus.top && a.top < plus.bottom;
		const inSeg = (a) => a.left >= s.left - 0.5 && a.right <= s.right + 0.5 && a.top >= s.top - 0.5 && a.bottom <= s.bottom + 0.5;
		return { 倍數: document.querySelector('.timeline .zoom-val').textContent, 段寬: Math.round(s.width), 段名: name.textContent, 秒數: meta.textContent,
			段名完整: name.scrollWidth <= name.clientWidth + 0.5 && inSeg(n), 秒數完整: meta.scrollWidth <= meta.clientWidth + 0.5 && inSeg(m), 被加號蓋到: over(n) || over(m) };`);
	return { ok: r.倍數 === '×1.0' && r.段名完整 && r.秒數完整 && !r.被加號蓋到, value: r };
});

await check('#428 1440×900 符合寬度時 2 拍的動作色條：播放頭停在它開頭，色條每一點都點得到它（不被播放頭蓋住；點把手也是選它），至少 16 px 寬，拖得動整條的地方至少 9 px（U14）', async () => {
	await setViewport(1440, 900);
	await openLongFlow(`flow = core.addAction(flow, { segmentId: 's1', category: 'jump', name: '跳', start: 64, length: 4, note: '',
		members: [{ memberId: 'm1', role: null }] }).flow;`);
	await js(`document.querySelector('.timeline button[aria-label="符合寬度"]').click()`);
	await sleep(300);
	const sel = '[data-lane="m1"] [data-action-id="x2"]';
	await js(`document.querySelector('${sel}').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
	await sleep(300);
	const r = await js(`const bar = document.querySelector('${sel}'), b = bar.getBoundingClientRect();
		const ph = document.querySelector('[data-playhead-line]').getBoundingClientRect();
		const bad = [];
		let body = 0;
		for (let x = Math.ceil(b.left); x < b.right; x++) {
			const hit = document.elementFromPoint(x, b.top + b.height / 2);
			if (!hit || hit.closest('[data-action-id]') !== bar) bad.push(Math.round(x - b.left) + ':' + (hit?.outerHTML.slice(0, 30) ?? '沒東西'));
			else if (!hit.closest('[data-resize]')) body++;
		}
		return { 倍數: document.querySelector('.timeline .zoom-val').textContent, 色條寬: Math.round(b.width), 播放頭離色條左緣: Math.round(ph.left - b.left), 點不到的地方: bad, 拖整條的地方: body };`);
	return { ok: r.色條寬 >= 16 && r.點不到的地方.length === 0 && r.拖整條的地方 >= 9 && Math.abs(r.播放頭離色條左緣) <= 2, value: r };
});

await check('#428 1440×900 兩張站位只差半拍：點前一張（號碼小標籤），它浮到最上面、畫完整，✕ 點得到（U35）', async () => {
	await setViewport(1440, 900);
	await openLongFlow(`flow = core.insertFormation(flow, 8).flow; flow = core.insertFormation(flow, 8.2).flow;`);
	await js(`document.querySelector('.timeline .row.film .pick[aria-label="站位 2"]').scrollIntoView({ inline: 'center' })`);
	await sleep(200);
	const p = await rectOf('.timeline .row.film .pick[aria-label="站位 2"]');
	await click(p.x, p.y);
	const r = await js(`const th = document.querySelector('.timeline .row.film .pick[aria-label="站位 2"]').closest('.th');
		const t = th.getBoundingClientRect(), del = th.querySelector('.del');
		const d = del?.getBoundingClientRect();
		const top = (x, y) => document.elementFromPoint(x, y)?.closest('.th') === th;
		return { 寬: Math.round(t.width), 有小圖: !!th.querySelector('svg'), 有叉: !!del,
			叉點得到: !!d && document.elementFromPoint(d.left + d.width / 2, d.top + d.height / 2)?.closest('.del') === del,
			右半邊在最上面: top(t.right - 12, t.top + t.height / 2) };`);
	return { ok: r.寬 >= 80 && r.有小圖 && r.有叉 && r.叉點得到 && r.右半邊在最上面, value: r };
});

await check('#428 1440×900 ×1 在站位列空白處真的雙擊：第一下把播放頭移到那裡，第二下點在播放頭線上，照樣插一張站位（U09、B35）', async () => {
	await setViewport(1440, 900);
	await openLongFlow();
	const film = await rectOf('.timeline .row.film');
	const x = film.left + 148 + 20 * 16 + 3;
	const count = () => js(`return document.querySelectorAll('.timeline .row.film .th').length`);
	const before = await count();
	for (const n of [1, 2]) {
		await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y: film.y, button: 'left', buttons: 1, clickCount: n });
		await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y: film.y, button: 'left', buttons: 0, clickCount: n });
		await sleep(60);
	}
	await sleep(300);
	const v = { 之前: before, 之後: await count(), 位置: await where() };
	return { ok: v.之後 === before + 1 && v.位置 === '音樂 1 7-3', value: v };
});

await check('#428 1440×900 在時間軸右邊緣附近只是點一下（手抖 1 px）：時間軸不捲，色條、播放頭不會被拖走（U76）', async () => {
	await setViewport(1440, 900);
	// 小美在 76.8 秒（×1 是 1229 px，在右邊緣附近）有一個動作
	await openLongFlow(`flow = core.addAction(flow, { segmentId: 's1', category: 'jump', name: '跳', start: 384, length: 16, note: '',
		members: [{ memberId: 'm1', role: null }] }).flow;`);
	const tl = await rectOf('.timeline');
	const bar = await rectOf('[data-lane="m1"] [data-action-id="x2"]');
	const ruler = await rectOf('.timeline .ruler');
	const x = tl.right - 15;
	const tapNearEdge = async (y) => {
		await mouse('mousePressed', x, y);
		await mouse('mouseMoved', x + 1, y);
		await sleep(400);
		await mouse('mouseReleased', x + 1, y, 0);
		await sleep(200);
	};
	await tapNearEdge(bar.y);
	const afterBar = await js(`return { 捲了: document.querySelector('.timeline').scrollLeft, 色條左緣: parseFloat(document.querySelector('[data-lane="m1"] [data-action-id="x2"]').style.left) }`);
	await tapNearEdge(ruler.y);
	const afterRuler = await js(`return document.querySelector('.timeline').scrollLeft`);
	const v = { 色條: afterBar, 點八拍尺後捲了: afterRuler };
	return { ok: afterBar.捲了 === 0 && Math.abs(afterBar.色條左緣 - 76.8 * 16) < 0.5 && afterRuler === 0 && tl.right - 15 < bar.right, value: v };
});

/** 時間軸裡整條看得到的泳道有幾條（不被上面黏著的段列、八拍尺、站位列蓋到，也不超出時間軸下緣）。 */
const lanesSeen = () =>
	js(`const t = document.querySelector('.timeline').getBoundingClientRect();
		const film = document.querySelector('.timeline .film-pin').getBoundingClientRect();
		return [...document.querySelectorAll('.timeline [data-lane]')].filter((l) => {
			const r = l.getBoundingClientRect();
			return r.top >= film.bottom - 1 && r.bottom <= t.bottom + 1;
		}).length;`);

await check('#428 1024×768 40 人（滑鼠、觸控）：時間軸預設、分界拉到最低時，都至少看得到 2 條泳道（U05）', async () => {
	const value = {};
	for (const touch of [false, true]) {
		if (touch) await setTouchViewport(1024, 768);
		else await setViewport(1024, 768);
		await openBigFlow();
		const name = touch ? '觸控' : '滑鼠';
		value[name] = { 預設: await lanesSeen() };
		await js(`const s = document.querySelector('[aria-label="場地和時間軸的分界"]');
			for (let i = 0; i < 40; i++) s.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));`);
		await sleep(300);
		value[name].拉到最低 = await lanesSeen();
		await js(`document.querySelector('[aria-label="場地和時間軸的分界"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
		if (touch) await clearTouch();
	}
	return { ok: Object.values(value).every((v) => v.預設 >= 2 && v.拉到最低 >= 2), value };
});

await check('#428 1440×900 40 人的檢視模式：至少看得到 2 條泳道；選「我」是隊員40，泳道捲到他那一條（U05）', async () => {
	await setViewport(1440, 900);
	await openBigFlow();
	await js(`[...document.querySelectorAll('.topbar .mode button')].find((b) => b.textContent.trim() === '檢視').click()`);
	await sleep(300);
	const seen = await lanesSeen();
	await js(`const s = document.querySelector('.view-me select') ?? document.getElementById('me-pick');
		s.value = 'm40'; s.dispatchEvent(new Event('change', { bubbles: true }));`);
	await sleep(500);
	const me = await js(`const t = document.querySelector('.timeline').getBoundingClientRect();
		const film = document.querySelector('.timeline .film-pin').getBoundingClientRect();
		const r = document.querySelector('[data-lane="m40"]').getBoundingClientRect();
		return { 上緣: Math.round(r.top), 站位列下緣: Math.round(film.bottom), 時間軸下緣: Math.round(t.bottom), 看得到: r.top >= film.bottom - 1 && r.bottom <= t.bottom + 1 };`);
	await js(`const s = document.querySelector('.view-me select') ?? document.getElementById('me-pick');
		s.value = ''; s.dispatchEvent(new Event('change', { bubbles: true }));`);
	await js(`[...document.querySelectorAll('.topbar .mode button')].find((b) => b.textContent.trim() === '編輯').click()`);
	return { ok: seen >= 2 && me.看得到, value: { 泳道: seen, 隊員40: me } };
});

// ---------- 檢視模式（#431）：LAYOUT_ONLY='#431' 只跑這幾條 ----------

await check('#431 1440×900 檢視模式打開段設定：「載入音樂檔」和數字欄位一看就是灰的、改不了（游標不是手指、不是白底）（U47）', async () => {
	await openMusicSegment(1440, 900, false);
	const look = () =>
		js(`const d = document.querySelector('.seg-dialog');
			if (!d) return null;
			const s = (el) => { const c = getComputedStyle(el); return { 游標: c.cursor, 不透明: Number(c.opacity), 底: c.backgroundColor, 字: c.color }; };
			const file = d.querySelector('label.file');
			const nums = [...d.querySelectorAll('input[inputmode]')];
			return { 載入音樂檔: s(file), 數字欄: nums.map(s), 幾個數字欄: nums.length, 停用: nums.every((i) => i.matches(':disabled')) };`);
	const editing = await look();
	await js(`document.querySelector('.seg-dialog .close').click();`);
	await waitFor(() => js(`return !document.querySelector('.seg-dialog')`));
	await js(`[...document.querySelectorAll('.topbar .mode button')].find((b) => b.textContent.trim() === '檢視').click()`);
	await sleep(100);
	await js(`[...document.querySelectorAll('.timeline .seg')].at(-1).click();`);
	await waitFor(() => js(`const d = document.querySelector('.seg-dialog'); return !!d && !d.textContent.includes('沒有音樂檔')`));
	await sleep(200);
	const viewing = await look();
	await press('Escape');
	await js(`[...document.querySelectorAll('.topbar .mode button')].find((b) => b.textContent.trim() === '編輯').click()`);
	const white = 'rgb(255, 255, 255)';
	const greyed = (s) => s.游標 !== 'pointer' && s.游標 !== 'text' && (s.不透明 < 1 || s.底 !== white);
	const ok =
		!!editing && !!viewing && viewing.停用 && viewing.幾個數字欄 >= 3 &&
		// 編輯時是正常的樣子（這條才量得出差別）
		editing.載入音樂檔.游標 === 'pointer' && editing.數字欄.every((s) => s.底 === white) &&
		greyed(viewing.載入音樂檔) && viewing.數字欄.every(greyed);
	return { ok, value: { 編輯: editing, 檢視: viewing } };
});

await check('#431 1440×900 檢視模式的選單：灰的「流程設定」下面寫原因，整句在小窗裡（U92）', async () => {
	await setViewport(1440, 900);
	await openSample();
	await js(`[...document.querySelectorAll('.topbar .mode button')].find((b) => b.textContent.trim() === '檢視').click()`);
	await hitAndClick('.topbar .menu');
	await waitFor(() => js(`return !!document.querySelector('.menu-pop')`), 100).catch(() => {});
	const r = await js(`const pop = document.querySelector('.menu-pop');
		const b = ${menuItem('流程設定')};
		const why = document.getElementById('menu-settings-why');
		if (!pop || !b || !why) return { 有小窗: !!pop, 有流程設定: !!b, 有原因: !!why };
		const p = pop.getBoundingClientRect();
		const inside = (r) => r.left >= p.left - 0.5 && r.right <= p.right + 0.5 && r.top >= p.top - 0.5 && r.bottom <= p.bottom + 0.5 && r.bottom <= innerHeight;
		return { 停用: b.disabled, 原因: why.textContent.trim(), 原因在小窗裡: inside(why.getBoundingClientRect()), 字沒溢出: why.scrollWidth <= why.clientWidth + 1 };`);
	await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
	await js(`[...document.querySelectorAll('.topbar .mode button')].find((b) => b.textContent.trim() === '編輯').click()`);
	return { ok: r.停用 === true && !!r.原因 && r.原因在小窗裡 && r.字沒溢出, value: r };
});

// ---------- 動作表單捲進畫面（#426 U01）：LAYOUT_ONLY='#426' 只跑這幾條 ----------

/** 動作表單上面那幾格（名稱、大類、開始、長度）：整個在右邊欄看得到的範圍裡、點得到（沒被黏底的「新增動作」蓋住）。 */
const FORM_TOP_JS = `
	const panel = document.querySelector('#panel-action').getBoundingClientRect();
	const fields = { 名稱: '.action-form input.title', 大類: '.action-form .grid select', 開始: '.action-form input[aria-label="開始"]', 長度: '.action-form input[aria-label="長度"]' };
	const out = { 右邊欄: [Math.round(panel.top), Math.round(panel.bottom)], 沒看到的: [] };
	for (const [name, sel] of Object.entries(fields)) {
		const el = document.querySelector(sel);
		const r = el?.getBoundingClientRect();
		const hit = r && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
		const ok = !!r && r.top >= panel.top - 0.5 && r.bottom <= panel.bottom + 0.5 && !!hit && el.contains(hit);
		out[name] = r ? [Math.round(r.top), Math.round(r.bottom), hit?.closest('.add-bar') ? '被新增動作蓋住' : ''].join(' ') : '找不到';
		if (!ok) out.沒看到的.push(name);
	}
	return out;`;

/**
 * 40 人的流程，第 3 個八拍多一張站位（小A 到小J 往右走 1 m），播放頭停在那張：右邊欄有「出發和到達」，把動作表單往下推。
 * 右邊欄先捲回最上面。
 */
async function walkFlow(w, h) {
	await setViewport(w, h);
	await openBigFlow(`flow = of(c.insertFormation(flow, c.toSeconds(flow, { segmentId: 's1', at: 16 })));
		const f2 = flow.formations[1];
		flow = of(c.setPositions(flow, f2.id, Object.fromEntries(flow.members.slice(0, 10).map((m) => [m.id, [f2.pos[m.id][0] + 1, f2.pos[m.id][1]]]))));`);
	await js(`document.querySelector('.field-toasts [aria-label="收起提示"]')?.click();
		[...document.querySelectorAll('button[aria-label]')].find((b) => b.getAttribute('aria-label').startsWith('站位 2')).click()`);
	await waitFor(() => js(`return !!document.querySelector('.walk-form')`));
	await js(`document.querySelector('#panel-action').scrollTop = 0`);
	await sleep(200);
}

for (const [w, h] of [[1440, 900], [1366, 1024], [1024, 768]]) {
	await check(`${w}×${h} 選一個有走位的人：新動作表單的名稱、大類、開始、長度捲進畫面，不被「新增動作」蓋住（#426 U01）`, async () => {
		await walkFlow(w, h);
		const p = await rectOf('.field-host [data-member-id="m1"]');
		await click(p.x, p.y);
		await waitFor(() => js(`return !!document.querySelector('.action-form input[aria-label="開始"]')`));
		await sleep(400);
		const r = await js(FORM_TOP_JS);
		await press('Escape');
		return { ok: r.沒看到的.length === 0, value: r };
	});

	await check(`${w}×${h} 點時間軸上的動作色條：那個動作表單的名稱、大類、開始、長度捲進畫面（#426 U01）`, async () => {
		await walkFlow(w, h);
		await js(`document.querySelector('[data-lane="m1"] [data-action-id="x1"]').click()`);
		await waitFor(() => js(`return !!document.querySelector('.action-form .remove')`));
		await sleep(400);
		const r = await js(FORM_TOP_JS);
		await press('Escape');
		return { ok: r.沒看到的.length === 0, value: r };
	});

	await check(`${w}×${h} 新動作表單開著，播放頭移到有走位的站位（上面多出「出發和到達」）：名稱、大類、開始、長度還看得到（#426 U01）`, async () => {
		await walkFlow(w, h);
		const thumb = (n) => js(`[...document.querySelectorAll('button[aria-label]')].find((b) => b.getAttribute('aria-label').startsWith('站位 ${n}')).click()`);
		await thumb(1);
		await waitFor(() => js(`return !document.querySelector('.walk-form')`));
		const p = await rectOf('.field-host [data-member-id="m1"]');
		await click(p.x, p.y);
		await waitFor(() => js(`return !!document.querySelector('.action-form input[aria-label="開始"]')`));
		await sleep(400);
		await thumb(2);
		await waitFor(() => js(`return !!document.querySelector('.walk-form')`));
		await sleep(400);
		const r = await js(FORM_TOP_JS);
		await press('Escape');
		return { ok: r.沒看到的.length === 0, value: r };
	});
}

// ---------- 英文畫面（#434）：check:layout 平常是中文，這一段用 inEnglish 換成英文量 ----------
// 只用 class 找東西（中文字的找法在英文畫面找不到）；要按的字寫英文。

/** 時間軸左上「段」「八拍」兩格：裡面的字和按鈕都在格子裡（格子右邊有 1px 線），「符合寬度」中心點到的是它自己。 */
const timelineLabels = () =>
	js(`const out = {};
		const [segs, , ruler] = document.querySelectorAll('.timeline .lab');
		for (const [name, lab] of [['段', segs], ['八拍', ruler]]) {
			const box = lab.getBoundingClientRect();
			const outside = [...lab.children].filter((c) => c.getBoundingClientRect().right > box.right - 1 + 0.5)
				.map((c) => c.textContent.trim() || c.className);
			lab.style.width = 'max-content';
			const need = Math.ceil(lab.getBoundingClientRect().width);
			lab.style.width = '';
			out[name] = { 格寬: Math.round(box.width), 要的寬: need, 超出格子: outside };
		}
		const fit = document.querySelector('.timeline .zoom-btns .fit').getBoundingClientRect();
		const hit = document.elementFromPoint(fit.left + fit.width / 2, fit.top + fit.height / 2);
		out.符合寬度點到自己 = !!hit?.closest('.fit');
		out.插入鈕 = document.querySelector('.timeline .insert').textContent.trim();
		return out;`);

await check('#434 英文畫面時間軸左上：「Insert counts」「Fit width」都在名字欄裡，不蓋八拍尺（1440、1024 滑鼠，1180 觸控）（B20、U125）', async () => {
	const bad = [];
	await inEnglish(async () => {
		for (const [w, h, touch] of [[1440, 900, false], [1024, 768, false], [1180, 820, true]]) {
			if (touch) await setTouchViewport(w, h);
			else await setViewport(w, h);
			await openSample();
			const r = await timelineLabels();
			if (touch) await clearTouch();
			if (r.段.超出格子.length || r.八拍.超出格子.length || !r.符合寬度點到自己 || r.插入鈕 !== 'Insert counts') bad.push({ 寬: w, ...r });
		}
	});
	await setViewport(1440, 1000);
	return { ok: bad.length === 0, value: bad };
});

await check('#434 英文畫面 1024×768（滑鼠）、1180×820（觸控）：上方列的流程名字還看得到（至少 40px）（B21）', async () => {
	const bad = [];
	await inEnglish(async () => {
		for (const [w, h, touch] of [[1024, 768, false], [1180, 820, true]]) {
			if (touch) await setTouchViewport(w, h);
			else await setViewport(w, h);
			await openSample();
			const r = await js(`const bar = document.querySelector('.topbar');
				const buttons = [...bar.querySelectorAll('.title > *, .actions > *')].map((b) => b.getBoundingClientRect());
				return { 寬: ${w}, 名字寬: Math.round(bar.querySelector('.title b').getBoundingClientRect().width),
					編排練習寬: Math.round(bar.querySelector('.view').getBoundingClientRect().width),
					出畫面: buttons.some((b) => b.right > innerWidth + 0.5), 溢出: document.scrollingElement.scrollWidth > innerWidth };`);
			if (touch) await clearTouch();
			if (r.名字寬 < 40 || r.出畫面 || r.溢出) bad.push(r);
		}
	});
	await setViewport(1440, 1000);
	return { ok: bad.length === 0, value: bad };
});

await check('#434 英文畫面 1024×768 圖例開著：不用捲左欄，「Legend」鈕就看得到、點得到（B21）', async () => {
	let r;
	await inEnglish(async () => {
		await setViewport(1024, 768);
		await js(`localStorage.setItem('cheer-editor:legendOpen', '1')`);
		await openSample();
		await js(`document.querySelector('.rail').scrollTop = 0`);
		await sleep(200);
		r = await js(`const rail = document.querySelector('.rail').getBoundingClientRect();
			const tool = document.querySelector('.rail .legend-toggle');
			const p = tool.getBoundingClientRect();
			const t = document.elementFromPoint(p.left + p.width / 2, p.top + p.height / 2);
			return { 左欄: [Math.round(rail.top), Math.round(rail.bottom)], 圖例鈕: [Math.round(p.top), Math.round(p.bottom)],
				點到自己: !!t && tool.contains(t), 點到的是: t ? t.outerHTML.slice(0, 60) : null };`);
		await js(`localStorage.removeItem('cheer-editor:legendOpen')`);
	});
	await setViewport(1440, 1000);
	return { ok: r.點到自己 && r.圖例鈕[0] >= r.左欄[0] && r.圖例鈕[1] <= r.左欄[1], value: r };
});

/** 原生選單（select）選到的那一項整句放得下：用選單自己的字型量字寬，比選單裡放字的寬（扣掉左右內距和箭頭）。 */
const selectFits = (selector) =>
	js(`return [...document.querySelectorAll(${JSON.stringify(selector)})].map((sel) => {
		const st = getComputedStyle(sel);
		const ctx = document.createElement('canvas').getContext('2d');
		ctx.font = st.font;
		const text = sel.selectedOptions[0]?.text ?? '';
		const room = sel.clientWidth - parseFloat(st.paddingLeft) - parseFloat(st.paddingRight);
		return { 字: text, 字寬: Math.round(ctx.measureText(text).width), 放字的寬: Math.round(room) };
	});`);

await check('#434 英文畫面：「Me」選單的提示整句看得完（手機 390×844、375×667、320×640，1024 檢視模式的右邊欄）（U126）', async () => {
	const bad = [];
	await inEnglish(async () => {
		for (const [w, h] of [[390, 844], [375, 667], [320, 640]]) {
			await setTouchViewport(w, h);
			await openSample();
			const r = await selectFits('.phone-me select');
			await clearTouch();
			if (!r.length) bad.push({ 寬: w, 找不到選單: true });
			for (const x of r) if (x.字寬 > x.放字的寬) bad.push({ 寬: w, ...x });
		}
		await setViewport(1024, 768);
		await openSample();
		await js(`document.querySelector('.topbar .mode button:nth-child(2)').click()`);
		await waitFor(() => js(`return !!document.querySelector('.view-me select')`), 30).catch(() => {});
		const r = await selectFits('.view-me select');
		if (!r.length) bad.push({ 寬: 1024, 找不到選單: true });
		for (const x of r) if (x.字寬 > x.放字的寬) bad.push({ 寬: 1024, ...x });
		await js(`document.querySelector('.topbar .mode button:nth-child(1)').click()`);
	});
	await setViewport(1440, 1000);
	return { ok: bad.length === 0, value: bad };
});

await check('#434 英文畫面名單：每一列的全局角色寫「Top person」，整個看得到（1440、1024 滑鼠，1180 觸控）（U127）', async () => {
	const bad = [];
	await inEnglish(async () => {
		for (const [w, h, touch] of [[1440, 900, false], [1024, 768, false], [1180, 820, true]]) {
			if (touch) await setTouchViewport(w, h);
			else await setViewport(w, h);
			await openSample();
			await js(`[...document.querySelectorAll('.inspector .tabs [role=tab]')].find((t) => t.textContent.trim().startsWith('Athletes')).click()`);
			await sleep(300);
			await js(`for (const sel of document.querySelectorAll('.inspector li > select:nth-of-type(2)')) sel.value = sel.options[1].value;`);
			const r = await selectFits('.inspector li > select:nth-of-type(2)');
			if (touch) await clearTouch();
			const tight = r.filter((x) => x.字 !== 'Top person' || x.字寬 > x.放字的寬);
			if (!r.length || tight.length) bad.push({ 寬: w, 列數: r.length, 放不下: tight.slice(0, 2) });
		}
	});
	await setViewport(1440, 1000);
	return { ok: bad.length === 0, value: bad };
});

/** 八拍表每一格表頭的字幾行。 */
const headLines = () =>
	js(`return [...document.querySelectorAll('.print-sheet th')].filter((th) => th.checkVisibility()).map((th) => {
		const range = document.createRange(); range.selectNodeContents(th);
		return [th.textContent.trim(), new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size];
	});`);

await check('#434 英文八拍表：表頭（8-count、Start (s)…）每一格一行，畫面上（1024、768 寬）和印出來都是（U128）', async () => {
	const bad = [];
	await inEnglish(async () => {
		for (const [w, h] of [[1024, 768], [768, 1024]]) {
			await setViewport(w, h);
			await openSample();
			await js(`(document.querySelector('.topbar button[title="8-count sheet"]') ?? document.querySelector('.topbar .menu')).click()`);
			await sleep(200);
			await js(`${menuItem('8-count sheet')}?.click()`);
			await waitFor(() => js(`return !!document.querySelector('.print-sheet th')`), 30).catch(() => {});
			const r = await headLines();
			if (!r.length || r.some(([, n]) => n > 1)) bad.push({ 寬: w, 表頭: r });
			if (w === 1024) {
				const printed = await asPrinted(headLines);
				if (!printed.length || printed.some(([, n]) => n > 1)) bad.push({ 印出來: printed });
			}
		}
	});
	await setViewport(1440, 1000);
	return { ok: bad.length === 0, value: bad };
});

await check('#434 英文首頁（沒登入、登入）390、768 寬：「Guide (Chinese only)」一行，登入後帳號名字沒被擠掉，不左右捲（U25）', async () => {
	const bad = [];
	await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/*' }] });
	try {
		await inEnglish(async () => {
			for (const signedIn of [false, true]) {
				fakeApi = signedIn ? { '/api/me': { email: 'amy@example.com', name: 'Coach Amy', isAdmin: false }, '/api/flows': { mine: [], shared: [] } } : null;
				for (const [w, h] of [[390, 844], [768, 1024]]) {
					await setViewport(w, h);
					await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
					const bar = signedIn ? '.home-bar' : '.home-top';
					// 預先產生的頁面是中文：等畫面接手換成英文
					await waitFor(() => js(`return !!window.__svelte && !!document.querySelector('${bar} a[href*="guide"]')?.textContent.includes('Guide')${signedIn ? ` && !!document.querySelector('${bar} [aria-haspopup=menu]')` : ''}`), 30).catch(() => {});
					await sleep(200);
					const r = await js(`const bar = document.querySelector('${bar}'); const guide = bar?.querySelector('a[href*="guide"]');
						if (!guide) return null;
						const range = document.createRange(); range.selectNodeContents(guide);
						return { 字: guide.textContent.trim(), 字的行數: new Set([...range.getClientRects()].map((x) => Math.round(x.top))).size,
							帳號名字整個: !!bar.querySelector('.account .name') && bar.querySelector('.account .name').scrollWidth <= bar.querySelector('.account .name').clientWidth,
							表頭高: Math.round(bar.getBoundingClientRect().height), 溢出: document.scrollingElement.scrollWidth > innerWidth };`);
					// 表頭高只印出來看：英文的網站名字長，登入後 390 寬本來就排兩行（86px，改字之前也是）
					// 登入後：帳號名字（Coach Amy）整個看得到，不被使用說明擠掉
					if (!r || r.字 !== 'Guide (Chinese only)' || r.字的行數 > 1 || (signedIn && !r.帳號名字整個) || r.溢出) bad.push({ 登入: signedIn, 寬: w, ...r });
					if (process.env.SHOT434) { const { writeFileSync } = await import('node:fs'); const shot = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`/tmp/shot434-home-${signedIn}-${w}.png`, Buffer.from(shot.data, 'base64')); }
				}
			}
		});
	} finally {
		await send('Fetch.disable');
		fakeApi = null;
	}
	await setViewport(1440, 1000);
	return { ok: bad.length === 0, value: bad };
});

await check('#434 首頁打好流程名字、選了自訂場地，用右上角的語言選單換成 English（真的整頁重新載入）：名字和場地還在（U64）', async () => {
	await setViewport(1440, 900);
	await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
	await waitFor(() => js(`return !!window.__svelte && !!document.querySelector('.new-flow input[value=custom]') && document.documentElement.lang !== 'en'`));
	await sleep(300);
	await js(`const set = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
		set(document.querySelector('.new-flow .name input'), 'Lang test');
		document.querySelector('.new-flow input[value=custom]').click();`);
	await sleep(200);
	await js(`const strips = document.querySelector('.new-flow .custom input[type=number]');
		strips.value = '7'; strips.dispatchEvent(new Event('input', { bubbles: true }));
		document.querySelector('.new-flow input[value=horizontal]').click();`);
	await sleep(200);
	await js(`const pick = document.querySelector('.home-top select.language'); pick.value = 'en'; pick.dispatchEvent(new Event('change', { bubbles: true }));`);
	let r;
	try {
		await waitFor(() => js(`return document.documentElement.lang === 'en' && !!window.__svelte && !!document.querySelector('.new-flow .name input')?.placeholder.match(/[a-z]/i)`), 60);
		await sleep(300);
		r = await js(`return { 語言: document.documentElement.lang, 名字: document.querySelector('.new-flow .name input').value,
			自訂: document.querySelector('.new-flow input[value=custom]').checked,
			條數: document.querySelector('.new-flow .custom input[type=number]')?.value ?? null,
			橫放: !!document.querySelector('.new-flow input[value=horizontal]')?.checked };`);
	} finally {
		await js(`localStorage.setItem('PARAGLIDE_LOCALE', 'zh-TW')`);
		await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
		await sleep(500);
	}
	return { ok: r.名字 === 'Lang test' && r.自訂 && r.條數 === '7' && r.橫放, value: r };
});

// ---------- 鍵盤和無障礙（#432）：LAYOUT_ONLY='#432' 只跑這幾條 ----------
/** 真的按一下空白鍵（按下、放開）：瀏覽器的按鈕、勾選框是放開時才算按。 */
async function pressSpace() {
	for (const type of ['keyDown', 'keyUp'])
		await send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: type === 'keyDown' ? ' ' : undefined });
	await sleep(300);
}
/** 真的按一下 Tab（shift：Shift＋Tab）。 */
async function pressTab(shift = false) {
	for (const type of ['keyDown', 'keyUp'])
		await send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: shift ? 8 : 0 });
	await sleep(150);
}

await check('#432 焦點在節拍器、重複上按真的空白鍵：勾、取消勾，不播放（B22、U131）', async () => {
	await setViewport(1440, 900);
	await openSample();
	const value = {};
	for (const [label, cls] of [['節拍器', 'metronome'], ['重複', 'repeat']]) {
		const box = `document.querySelector('.transport .toggle.${cls} input')`;
		const before = await js(`const i = ${box}; i.focus(); return { on: i.checked, disabled: i.disabled, focused: document.activeElement === i };`);
		if (before.disabled) { value[label] = '灰的（這裡不能重複）'; continue; }
		await pressSpace();
		const after = await js(`return { on: ${box}.checked, playing: !!document.querySelector('button[aria-label="暫停"]') };`);
		await js(`document.querySelector('button[aria-label="暫停"]')?.click()`);
		value[label] = { 焦點在上面: before.focused, 勾: `${before.on} → ${after.on}`, 播放: after.playing, ok: before.focused && after.on !== before.on && !after.playing };
	}
	await js(`const i = document.querySelector('.transport .toggle.metronome input'); if (i.checked) i.click();`);
	// 節拍器一定要勾得到；重複是灰的就不算
	return { ok: value.節拍器?.ok === true && (typeof value.重複 === 'string' || value.重複?.ok === true), value };
});

await check('#432 滑鼠點過色條再按真的空白鍵：播放，不會又按一次色條（時間軸上選東西的按鈕照樣播放，U131）', async () => {
	await setViewport(1440, 900);
	await openSample();
	const bar = await js(`const b = document.querySelector('[data-lane] .bar'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, 20), y: r.top + r.height / 2 };`);
	if (!bar) return { ok: false, value: '範例流程沒有色條' };
	await click(bar.x, bar.y);
	const focused = await js(`return !!document.activeElement?.classList.contains('bar')`);
	await pressSpace();
	const playing = await js(`return !!document.querySelector('button[aria-label="暫停"]')`);
	await js(`document.querySelector('button[aria-label="暫停"]')?.click()`);
	return { ok: focused && playing, value: { 焦點在色條: focused, 播放: playing } };
});

await check('#432 用鍵盤打開「選單」：焦點在第一項；一直按 Tab 走出小窗，小窗就關起來（U129）', async () => {
	await setViewport(1440, 900);
	await openSample();
	await js(`document.querySelector('.topbar .menu').focus()`);
	await press('Enter');
	const first = await js(`const pop = document.querySelector('.menu-pop'); return { 開著: !!pop, 焦點在小窗裡: !!pop && pop.contains(document.activeElement) };`);
	const steps = [];
	for (let i = 0; i < 12; i++) {
		await pressTab();
		const s = await js(`const pop = document.querySelector('.menu-pop'); const a = document.activeElement;
			return { open: !!pop, inside: !!pop && pop.contains(a), at: (a?.getAttribute('aria-label') || a?.textContent || '').trim().slice(0, 8) };`);
		steps.push(s);
		if (!s.inside) break;
	}
	const last = steps.at(-1);
	await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
	return { ok: first.開著 && first.焦點在小窗裡 && !!last && !last.inside && !last.open, value: { 打開: first, 走過: steps.map((s) => `${s.at}${s.open ? '（開著）' : '（關了）'}`).join(' → ') } };
});

await check('#432 「⋯」小窗：用鍵盤打開焦點在第一項，Shift＋Tab 走回「⋯」不關，再走出去就關（U129）', async () => {
	await setViewport(1440, 900);
	await openSample();
	await js(`document.querySelector('.transport .more').focus()`);
	await press('Enter');
	const first = await js(`return { 開著: !!document.querySelector('.more-pop'), 焦點: document.activeElement?.getAttribute('aria-label') };`);
	await pressTab(true);
	const back = await js(`return { 開著: !!document.querySelector('.more-pop'), 焦點在更多: document.activeElement === document.querySelector('.transport .more') };`);
	await pressTab(true);
	const out = await js(`return { 開著: !!document.querySelector('.more-pop') };`);
	await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
	return { ok: first.開著 && first.焦點 === '延遲校正（毫秒）' && back.開著 && back.焦點在更多 && !out.開著, value: { first, back, out } };
});

await check('#432 名單只佔一列 Tab 站點：從第一列的圓圈 Tab 到出名單只停第一列的 6 格（「往上」是灰的）（U27）', async () => {
	await setViewport(1440, 900);
	await openSample();
	await js(`document.getElementById('tab-members').click()`);
	await sleep(300);
	const n = await js(`return document.querySelectorAll('.members ol > li').length`);
	const stops = await tabStops('.members ol > li .no', '.members ol');
	return { ok: n >= 2 && stops.length === 6 && stops.every((s) => s.名.includes('第 1 位')), value: { 隊員: n, 停的格子: stops.map((s) => s.名).join(' → ') } };
});

await check('#432 打開流程後焦點在最前面的標題；頭三下 Tab 是略過連結「跳到場地」「跳到右邊欄」「跳到時間軸」，出現在左上角、看得到，按 Enter 跳到那一區（U27、U51）', async () => {
	await setViewport(1440, 900);
	await openSample();
	const entered = await js(`return document.activeElement?.tagName === 'H1'`);
	const seen = [];
	for (let i = 0; i < 3; i++) {
		await pressTab();
		seen.push(await js(`const a = document.activeElement; const r = a.getBoundingClientRect();
			return { 字: a.textContent.trim(), 看得到: a.classList.contains('skip') && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.width > 0 };`));
	}
	await press('Enter');
	const landed = await js(`return document.activeElement?.matches('.timeline-host') ?? false`);
	return {
		ok: entered && seen.map((s) => s.字).join('|') === '跳到場地|跳到右邊欄|跳到時間軸' && seen.every((s) => s.看得到) && landed,
		value: { 進來焦點在標題: entered, 走過: seen, 按跳到時間軸到時間軸: landed }
	};
});

await check('#432 隊員分頁開著，從上方列的「編輯」一直按 Tab 到時間軸的第一條色條：名單只佔一列，3 位隊員 40 下以內（今天是 38；實測 4 位時 59 下，U27）', async () => {
	await setViewport(1440, 900);
	await openSample();
	await js(`document.getElementById('tab-members').click()`);
	await sleep(300);
	// 復原可能是灰的（灰的按鈕停不到焦點）：從它前一顆「編輯」開始，少算一下
	await js(`[...document.querySelectorAll('.topbar button')].find((b) => b.textContent.trim() === '編輯').focus()`);
	let n = 0;
	for (; n < 120; n++) {
		if (await js(`return !!document.activeElement?.matches('[data-lane] .bar')`)) break;
		await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
		await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
		await sleep(40);
	}
	const people = await js(`return document.querySelectorAll('.members ol > li').length`);
	return { ok: n <= 40, value: { 隊員: people, 按了幾下Tab: n } };
});

// ---------- 觸控和窄畫面（#433）：LAYOUT_ONLY='#433' 只跑這幾條 ----------

await check('#433 1024×1366（觸控，直拿的大 iPad）：是檢視畫面（場地、播放鈕、前後八拍），最下面寫「請轉成橫的」（U123）', async () => {
	await setTouchViewport(1024, 1366);
	await openPracticeFlow();
	const phone = await phoneView();
	const why = await viewOnlyWhy();
	await clearTouch();
	return { ok: phone.ok && !!why && why.includes('請轉成橫的'), value: { 檢視畫面: phone.value, 寫: why } };
});

await check('#433 375×667（觸控）手機的檢視畫面：隔 0.9 公尺的小A、小B 圓點疊在一起，手指點在兩人中間偏小A 那邊，點到的是小A（離手指最近的人，U119）', async () => {
	await setTouchViewport(375, 667);
	await openPracticeFlow(NEAR_BASES);
	const host = '.phone-field';
	const a = await fieldPoint(host, -0.45, 2), b = await fieldPoint(host, 0.45, 2);
	const picks = [];
	for (const [t, want] of [[0.35, '小A'], [0.65, '小B']]) {
		await tap(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
		picks.push({ 點在: t, 要: want, 寫: await js(`return document.querySelector('.phone-field .formation-now').textContent.trim()`) });
	}
	const apart = await dotsApart(host, 'm2', 'm3');
	await clearTouch();
	return { ok: picks.every((p) => p.寫.startsWith(p.要)), value: { 兩人隔: apart, picks } };
});

/** 動作表單「人・任務角色」每一列：名字膠囊、「在…裡」有沒有被截（字比框寬）、有沒有跑出那一列。 */
const peopleRows = () =>
	js(`return [...document.querySelectorAll('.action-form .squads li')].map((li) => {
		const name = li.querySelector('.name'), tag = li.querySelector('.busy-tag'), row = li.getBoundingClientRect();
		const cut = (el) => !!el && (el.scrollWidth > el.clientWidth + 0.5 || el.getBoundingClientRect().right > row.right + 0.5);
		return { 名字: name.textContent.trim(), 名字被截: cut(name), 在哪裡: tag?.textContent.trim() ?? null, 在哪裡被截: cut(tag) };
	});`);

for (const touch of [false, true]) {
	await check(`#433 1024×768${touch ? '（觸控）' : ''} 新動作表單選了全隊：「人・任務角色」裡兩個字的名字不被截成「小…」，「在『技巧·Lib』裡」整個看得到（B47）`, async () => {
		if (touch) await setTouchViewport(1024, 768);
		await newActionForm(1024, 768);
		const rows = await peopleRows();
		if (touch) await clearTouch();
		const ok = rows.some((r) => r.在哪裡) && rows.every((r) => !r.名字被截 && !r.在哪裡被截);
		return { ok, value: rows };
	});
}

/**
 * 手指點得到的範圍（U24）：sel 找到的每一個（看得到、沒停用的），從中心往左右、上下一 px 一 px 走，
 * elementFromPoint 還是它（或它裡面的）就算它的；::before、::after 撐大的也算（getBoundingClientRect 量不到）。
 * 回寬或高不到 min 的：名字、看起來的大小、點得到的寬×高。
 */
const smallHits = (sel, min = 44, minH = min) =>
	js(`const out = [];
		for (const el of document.querySelectorAll(${JSON.stringify(sel)})) {
			if (!el.checkVisibility() || el.disabled) continue;
			const r = el.getBoundingClientRect();
			const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
			const mine = (x, y) => { const t = document.elementFromPoint(x, y); return !!t && (t === el || el.contains(t)); };
			if (!mine(cx, cy)) { out.push((el.getAttribute('aria-label') || el.textContent.trim()).slice(0, 12) + '：中心點不是它'); continue; }
			const run = (dx, dy) => { let n = 0; while (n < 60 && mine(cx + dx * (n + 1), cy + dy * (n + 1))) n++; return n; };
			const w = run(-1, 0) + run(1, 0) + 1, h = run(0, -1) + run(0, 1) + 1;
			if (w < ${min} || h < ${minH}) out.push((el.getAttribute('aria-label') || el.textContent.trim()).slice(0, 12) + ' ' + Math.round(r.width) + '×' + Math.round(r.height) + ' 點得到 ' + w + '×' + h);
		}
		return out;`);

for (const [w, h] of [[1024, 768], [1180, 820], [1194, 834], [1366, 1024]]) {
	// 改過一次（復原、重做按得下去）、拉了重複範圍（✕ 按得下去）再量。例外：段尾的「＋」不往下搶重複那一條（約 34 高），
	// 「符合寬度」不往右搶八拍尺的開頭（約 38 寬）；1024 寬上方列右邊只有圖示的按鈕（復原、重做、✕）收成 34 寬、只隔 2 px，
	// 流程名字才放得下（#280、N55），點得到的範圍只有約 36 寬。
	// 色條、走位條、拍點格子、站位小圖、進度條是排在格子裡的，不在這裡量（ADR 0005）
	await check(`#433 ${w}×${h}（觸控）編排：上方列、場地左欄、右邊欄、時間軸的段列和縮放鈕，每顆按鈕手指點得到的範圍至少 44×44 px（段尾「＋」、「符合寬度」、1024 寬上方列右邊的圖示鈕例外；電腦上看起來不變，U24）`, async () => {
		await setTouchViewport(w, h);
		await openSample();
		await renameFlowTo('改過一次');
		const strip = await rectOf('.timeline .range-strip');
		await mouse('mousePressed', strip.left + 20, strip.y);
		await mouse('mouseMoved', strip.left + 120, strip.y);
		await mouse('mouseReleased', strip.left + 200, strip.y, 0);
		await sleep(300);
		const ready = await js(`return { 復原: !document.querySelector('.topbar button[aria-label^="復原"]')?.disabled, 拿掉範圍: !document.querySelector('.topbar .ab[aria-label="拿掉重複範圍"]')?.disabled }`);
		const squeezed = w <= 1100 ? '.topbar :is(.actions button.ghost, .ab)' : 'x-none';
		const small = [
			...(await smallHits(`.topbar :is(button, .btn, select, label.toggle):not(${squeezed}), .rail :is(button, .btn), .inspector :is(button, .btn), .timeline :is(.add, .insert, .zoom-btns button:not(.fit))`)),
			...(await smallHits(squeezed, 36, 44)),
			...(await smallHits('.timeline .add-after', 44, 34)),
			...(await smallHits('.timeline .zoom-btns .fit', 36, 44))
		];
		await clearTouch();
		return { ok: ready.復原 && ready.拿掉範圍 && small.length === 0, value: { ...ready, 點得到太小的: small } };
	});
}

// 選單（select）照 ADR 0005 是 32 高，前後八拍裡的動作小標是排在列裡的，不在這裡量
await check('#433（觸控）練習畫面的「記錄｜總表」（1024×768）、手機檢視畫面的播放鈕和「只看有人的地方」（375×667），手指點得到的範圍至少 44×44 px（U24）', async () => {
	await setTouchViewport(1024, 768);
	await openPracticeFlow();
	await js(`[...document.querySelectorAll('.topbar button')].find((b) => b.textContent.trim() === '練習').click()`);
	await sleep(400);
	const practice = await smallHits('.practice .pages button');
	await setTouchViewport(375, 667);
	await openSample();
	await sleep(300);
	const phone = await smallHits('.phone-view :is(.phone-field, .phone-play) button');
	await clearTouch();
	return { ok: practice.length === 0 && phone.length === 0, value: { practice, phone } };
});

await check('#433 390×844（觸控）首頁「最近的流程」：「丟掉」手指點得到的範圍至少 44×44 px；按了確認框貼在畫面下方（手指附近），按鈕點得到（U45）', async () => {
	await setTouchViewport(390, 844);
	await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
	await waitFor(() => js(`return !!window.__svelte`));
	// 直接在 IndexedDB 放 2 份草稿（跟「首頁有 5 支最近的流程」那條一樣），重新整理
	await js(`const c = await import('/src/lib/core/index.ts');
		const db = await new Promise((r, j) => { const q = indexedDB.open('cheer-editor', 1);
			q.onupgradeneeded = () => q.result.createObjectStore('draft'); q.onsuccess = () => r(q.result); q.onerror = () => j(q.error); });
		const tx = db.transaction('draft', 'readwrite');
		tx.objectStore('draft').clear();
		for (let i = 0; i < 2; i++) tx.objectStore('draft').put({ bytes: c.writeFlowFile(c.createFlow({ name: '第' + i + '支', field: { strips: 9, layout: 'vertical' } }).flow, {}), savedAt: Date.now() - i * 60000 }, 'layout-' + i);
		await new Promise((r) => (tx.oncomplete = r));
		db.close();`);
	await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
	await waitFor(() => js(`return !!window.__svelte && document.querySelectorAll('.recent li').length === 2`), 30).catch(() => {});
	const small = await smallHits('.recent-drop');
	const drop = await rectOf('.recent li .recent-drop');
	await tap(drop.x, drop.y);
	const box = await js(`const d = document.querySelector('.discard-box'); if (!d) return null; const r = d.getBoundingClientRect();
		const hit = (el) => { const b = el.getBoundingClientRect(); const t = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return !!t && el.contains(t); };
		return { 上: Math.round(r.top), 下: Math.round(r.bottom), 畫面高: innerHeight, 按鈕點得到: [...d.querySelectorAll('button')].every(hit) };`);
	await js(`await new Promise((r) => { const q = indexedDB.deleteDatabase('cheer-editor'); q.onsuccess = q.onerror = q.onblocked = r; });`);
	await clearTouch();
	const ok = small.length === 0 && !!box && box.下 >= box.畫面高 - 24 && box.上 > box.畫面高 / 2 && box.按鈕點得到;
	return { ok, value: { 點得到太小的: small, 確認框: box } };
});

await check('#433 844×390（觸控，手機橫拿）首頁：右上的語言、使用說明、登入不壓到「檢視模式・只能看」的提示（B46）', async () => {
	await setTouchViewport(844, 390);
	await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
	await waitFor(() => js(`return !!window.__svelte && !!document.querySelector('.home-view-only')`), 30).catch(() => {});
	const v = await js(`const top = document.querySelector('.home-top').getBoundingClientRect(), note = document.querySelector('.home-view-only')?.getBoundingClientRect();
		return { 按鈕下緣: Math.round(top.bottom), 提示上緣: note ? Math.round(note.top) : null, 按鈕左緣: Math.round(top.left), 提示右緣: note ? Math.round(note.right) : null };`);
	await clearTouch();
	return { ok: v.提示上緣 !== null && (v.提示上緣 >= v.按鈕下緣 || v.提示右緣 <= v.按鈕左緣), value: v };
});

// ---------- #440 使用說明 ----------

await check('#440 重複開「使用說明」（首頁兩次、編輯器的選單一次）都用同一個分頁（U60）', async () => {
	await setViewport(1440, 1000);
	const pages = async () => (await (await fetch(`http://127.0.0.1:${CDP}/json`)).json()).filter((t) => t.type === 'page');
	const before = (await pages()).length;
	await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
	await waitFor(() => js(`return !!window.__svelte && !!document.querySelector('a.home-guide')`), 30).catch(() => {});
	await sleep(300);
	const counts = [];
	for (let i = 0; i < 2; i++) {
		const r = await rectOf('a.home-guide');
		await click(r.x, r.y);
		await sleep(800);
		counts.push((await pages()).length - before);
	}
	await openSample();
	await js(`document.querySelector('.topbar .menu').click()`);
	await waitFor(() => js(`return !!document.querySelector('.menu-pop')`));
	const r = await js(`const a = ${menuItem('使用說明')}; const b = a.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 };`);
	await click(r.x, r.y);
	await sleep(800);
	counts.push((await pages()).length - before);
	// 開出來的說明分頁關掉，不留給後面的檢查
	for (const t of (await pages()).slice(1)) if (t.url.includes('/guide')) await fetch(`http://127.0.0.1:${CDP}/json/close/${t.id}`);
	return { ok: counts.every((n) => n === 1), value: { 每次按完多了幾個分頁: counts } };
});

await check('#440 390×844（手機）使用說明：寬截圖左右滑得動、不縮成一小張；小目錄的「・」不在行首；「回目錄」不蓋到內文（U58）', async () => {
	await setTouchViewport(390, 844);
	await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/guide?from=editor` });
	await waitFor(() => js(`return !!document.querySelector('#words table') && !!document.querySelector('.mini-toc')`));
	await sleep(300);
	const r = await js(`
		// 原圖（2 倍）寬 1360 以上的算寬圖
		const wide = [...document.querySelectorAll('.shot img')].filter((img) => img.naturalWidth >= 1360).map((img) => {
			const a = img.closest('a');
			return { 圖: img.src.split('/').pop().split('?')[0], 寬: Math.round(img.getBoundingClientRect().width), 滑得動: a.scrollWidth > a.clientWidth + 1 };
		});
		// 窄的截圖（同一張圖裡也有，例：環節和分組）不跟著放大
		const narrow = [...document.querySelectorAll('.shot img')].filter((img) => img.naturalWidth < 1360)
			.map((img) => ({ 圖: img.src.split('/').pop().split('?')[0], 寬: Math.round(img.getBoundingClientRect().width) })).filter((x) => x.寬 > 361);
		// 小目錄：每一行最前面那一項的前面不能有「・」
		const atLineStart = [];
		for (const nav of document.querySelectorAll('.mini-toc')) {
			let lastTop = null;
			for (const el of nav.children) {
				const top = Math.round(el.getBoundingClientRect().top);
				if (lastTop !== null && top > lastTop + 4 && el.tagName === 'A' && !['none', 'normal'].includes(getComputedStyle(el, '::before').content))
					atLineStart.push(el.textContent);
				lastTop = top;
			}
		}
		// 回目錄：捲到幾個地方，鈕的範圍裡不能有內文的字
		const covered = [];
		const btn = document.querySelector('.to-toc');
		for (const id of ['playback', 'formations', 'keys', 'cold-read']) {
			document.getElementById(id).scrollIntoView();
			window.scrollBy(0, 200);
			await new Promise((r) => setTimeout(r, 100));
			const b = btn.getBoundingClientRect();
			if (!b.width) continue;
			// 黏在上面的頁首底下的字本來就被頁首蓋住，不算
			const headBottom = document.querySelector('.head').getBoundingClientRect().bottom;
			const walker = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT);
			for (let t; (t = walker.nextNode()); ) {
				if (!t.data.trim()) continue;
				const range = document.createRange();
				range.selectNodeContents(t);
				for (const x of range.getClientRects())
					if (x.width && x.top >= headBottom && x.left < b.right && x.right > b.left && x.top < b.bottom && x.bottom > b.top) covered.push(id + '：' + t.data.trim().slice(0, 12));
			}
		}
		const b = btn.getBoundingClientRect();
		const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
		return { 寬圖: wide, 被放大的窄圖: narrow, 頁寬: document.scrollingElement.scrollWidth, 畫面寬: innerWidth, 行首的點: atLineStart, 被回目錄蓋到: covered.slice(0, 6),
			頁首高: Math.round(document.querySelector('.head').getBoundingClientRect().height),
			回目錄點得到: !!hit && btn.contains(hit) };`);
	await clearTouch();
	const ok = r.寬圖.length >= 8 && r.寬圖.every((w) => w.寬 >= 640 && w.滑得動) && r.被放大的窄圖.length === 0 && r.頁寬 <= r.畫面寬 && r.行首的點.length === 0 &&
		r.被回目錄蓋到.length === 0 && r.回目錄點得到 && r.頁首高 <= 50;
	return { ok, value: r };
});

if (pageErrors.length) {
	console.log(`失敗  整個腳本跑完，頁面沒丟過例外`);
	for (const e of pageErrors) console.log(`      在「${e.check}」時：${e.error.replaceAll('\n', '\n        ')}`);
	failed.push('頁面例外');
}
if (pageWarnings.length) {
	console.log(`失敗  整個腳本跑完，頁面沒印過 console 警告`);
	for (const e of pageWarnings) console.log(`      在「${e.check}」時：${e.error.replaceAll('\n', '\n        ')}`);
	failed.push('console 警告');
}
console.log(failed.length ? `\n${failed.length} 條沒過` : '\n全部通過');
stop(failed.length ? 1 : 0);
