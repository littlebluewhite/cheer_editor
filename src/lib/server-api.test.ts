// 連伺服器的 adapter（真的，fetch、WebSocket 換成假的）：傳上雲端的流程太大（伺服器收 16 MB 以下）；
// 房間連不上時分得出被收回、被刪掉（不一直重連）；App 裡的雲端音樂經過殼（#382）。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FORMAT_VERSION, type Flow } from '#lib/core';
import { CloudError, ServerUnreachable, httpServer } from '#lib/server-api.js';
import { m } from '#lib/paraglide/messages.js';
import { appShell } from '#lib/app-shell.js';
import { scenarioShell } from '#lib/scenario-shell.js';
import { fakeHost, fakeNetwork } from '#lib/test-fakes.js';

afterEach(() => {
	vi.unstubAllGlobals();
});

/** 一支流程：name 是 bytes 個字（英文字，一個字一個 byte）。 */
const flowOfSize = (bytes: number) => ({ formatVersion: FORMAT_VERSION, flow: { name: 'x'.repeat(bytes) } as unknown as Flow });

describe('傳上雲端：流程太大', () => {
	it('超過 16 MB：不送，直接說太大', async () => {
		const fetch = vi.fn();
		vi.stubGlobal('fetch', fetch);
		const made = await httpServer().uploadFlow(flowOfSize(16 * 1024 * 1024));
		expect(made).toEqual({ message: m.share_flow_too_big() });
		expect(fetch).not.toHaveBeenCalled();
	});

	it('伺服器回 413（例：算法不一樣）：也說太大，不說連不上', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 413 })));
		const made = await httpServer().uploadFlow(flowOfSize(10));
		expect(made).toEqual({ message: m.share_flow_too_big() });
	});
});

describe('房間連不上：被收回、被刪掉', () => {
	/** 連房間的 WebSocket 都被伺服器拒絕（馬上關掉）；回開過幾次。 */
	function refusedRoom(flowStatus: number, me: object = {}) {
		let opened = 0;
		class Refused {
			onopen: (() => void) | null = null;
			onmessage: (() => void) | null = null;
			onclose: (() => void) | null = null;
			constructor() {
				opened++;
				queueMicrotask(() => this.onclose?.());
			}
			close() {}
		}
		vi.stubGlobal('WebSocket', Refused);
		vi.stubGlobal('location', { href: 'https://cheer.example/' });
		const fetch = vi.fn(async (url: string) => (url.endsWith('/api/me') ? Response.json(me) : new Response('{}', { status: flowStatus })));
		vi.stubGlobal('fetch', fetch);
		return { opened: () => opened, fetch };
	}

	for (const [status, kind] of [
		[410, 'deleted'],
		[404, 'revoked']
	] as const) {
		it(`流程 ${status}：說 ${kind}，不再重連`, async () => {
			vi.useFakeTimers();
			const ws = refusedRoom(status);
			const room = httpServer('', fakeNetwork().network).openRoom('c1');
			const heard: unknown[] = [];
			room.onmessage = (m) => heard.push(m);
			await vi.advanceTimersByTimeAsync(30_000);
			expect(heard).toEqual([{ kind }]);
			expect(ws.opened()).toBe(1);
			vi.useRealTimers();
		});
	}

	it('換別人登入了（#447）：問「我是誰」的 id 不是打開的人：說換人了，不問流程（沒權限的 404 不當成被收回）、不自己再連', async () => {
		vi.useFakeTimers();
		const ws = refusedRoom(404, { id: 2, email: 'lin@example.com', name: '林教練', isAdmin: false });
		const room = httpServer('', fakeNetwork().network).openRoom('c1');
		room.me = 1;
		const heard: unknown[] = [];
		room.onmessage = (m) => heard.push(m);
		room.onconnection = (connected, why) => heard.push([connected, why]);
		await vi.advanceTimersByTimeAsync(30_000);
		expect(heard).toEqual([[false, 'switched']]);
		expect(ws.opened()).toBe(1);
		expect(ws.fetch.mock.calls.map(([url]) => url)).toEqual(['/api/me']);
		vi.useRealTimers();
	});

	it('換別人登入了，但還不知道是誰打開的（me 沒給）：照舊問流程', async () => {
		vi.useFakeTimers();
		refusedRoom(404, { id: 2, email: 'lin@example.com', name: '林教練', isAdmin: false });
		const room = httpServer('', fakeNetwork().network).openRoom('c1');
		const heard: unknown[] = [];
		room.onmessage = (m) => heard.push(m);
		await vi.advanceTimersByTimeAsync(30_000);
		expect(heard).toEqual([{ kind: 'revoked' }]);
		vi.useRealTimers();
	});
});

describe('房間問網路 adapter：有沒有網路', () => {
	/** 連得上的 WebSocket（連上就 open）；回開過的每一個。fetch 照 me 給（丟錯就是連不上）。 */
	function openRoom(me: () => Promise<Response>) {
		const sockets: Socket[] = [];
		class Socket {
			static OPEN = 1;
			readyState = 0;
			onopen: (() => void) | null = null;
			onmessage: ((e: { data: string }) => void) | null = null;
			onclose: (() => void) | null = null;
			constructor() {
				sockets.push(this);
				queueMicrotask(() => {
					this.readyState = 1;
					this.onopen?.();
				});
			}
			send() {}
			close() {
				this.readyState = 3;
				queueMicrotask(() => this.onclose?.());
			}
		}
		vi.stubGlobal('WebSocket', Socket);
		vi.stubGlobal('location', { href: 'https://cheer.example/' });
		vi.stubGlobal('fetch', vi.fn(me));
		const net = fakeNetwork();
		const room = httpServer('', net.network).openRoom('c1');
		const heard: [boolean, string?][] = [];
		room.onconnection = (connected, why) => heard.push(why ? [connected, why] : [connected]);
		return { net, room, heard, sockets };
	}

	it('網路 adapter 說斷網：自己關掉房間，原因是斷網（不問伺服器）', async () => {
		vi.useFakeTimers();
		const fetch = vi.fn(async () => new Response('{}'));
		const s = openRoom(fetch);
		await vi.advanceTimersByTimeAsync(0);
		s.net.set(false);
		await vi.advanceTimersByTimeAsync(0);
		expect(s.heard).toEqual([[false, 'offline']]);
		expect(fetch).not.toHaveBeenCalled();
		s.room.close();
		vi.useRealTimers();
	});

	it('斷網時連上網路：馬上再連，不等重連的時間', async () => {
		vi.useFakeTimers();
		const s = openRoom(async () => new Response('{}'));
		await vi.advanceTimersByTimeAsync(0);
		s.net.set(false);
		await vi.advanceTimersByTimeAsync(0);
		s.net.set(true);
		await vi.advanceTimersByTimeAsync(0);
		expect(s.sockets).toHaveLength(2);
		expect(s.heard).toEqual([[false, 'offline'], [true]]);
		s.room.close();
		vi.useRealTimers();
	});

	it('連回房間後只收這條連線的訊息', async () => {
		const s = openRoom(async () => Response.json({}));
		const heard: unknown[] = [];
		s.room.onmessage = (m) => heard.push(m);
		await vi.waitFor(() => expect(s.sockets[0].readyState).toBe(1));
		s.net.set(false);
		await vi.waitFor(() => expect(s.heard).toEqual([[false, 'offline']]));
		s.net.set(true);
		await vi.waitFor(() => expect(s.sockets[1].readyState).toBe(1));
		s.sockets[0].onmessage?.({ data: JSON.stringify({ kind: 'ready', me: 2 }) });
		s.sockets[1].onmessage?.({ data: JSON.stringify({ kind: 'ready', me: 1 }) });
		s.room.close();
		expect(heard).toEqual([{ kind: 'ready', me: 1 }]);
	});

	it('兩次斷線都在問登入者，前一次的回覆晚到不改這次的斷線原因', async () => {
		const first = Promise.withResolvers<Response>();
		const fetch = vi.fn(async () => Response.json({ id: 1 })).mockImplementationOnce(() => first.promise);
		const s = openRoom(fetch);
		s.room.me = 1;
		await vi.waitFor(() => expect(s.sockets[0].readyState).toBe(1));
		s.sockets[0].close();
		await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
		s.room.retry();
		await vi.waitFor(() => expect(s.heard).toEqual([[true]]));
		s.sockets[1].close();
		await vi.waitFor(() => expect(s.heard).toContainEqual([false, 'unreachable']));
		first.resolve(Response.json({ id: 2 }));
		await new Promise((resolve) => setTimeout(resolve, 0));
		s.room.close();
		expect(s.heard).toEqual([[true], [false, 'unreachable']]);
	});

	it('網路 adapter 說有網路、伺服器問不到：原因是伺服器沒回應', async () => {
		vi.useFakeTimers();
		const s = openRoom(async () => {
			throw new TypeError('failed');
		});
		await vi.advanceTimersByTimeAsync(0);
		s.sockets[0].close();
		await vi.advanceTimersByTimeAsync(0);
		expect(s.heard).toEqual([[false, 'unreachable']]);
		s.room.close();
		vi.useRealTimers();
	});

	it('掛斷（hangUp，#447）：只關這條連線、問為什麼；換人了不自己再連，「現在再試」照樣連', async () => {
		vi.useFakeTimers();
		const s = openRoom(async () => Response.json({ id: 2, email: 'lin@example.com', name: '林教練', isAdmin: false }));
		s.room.me = 1;
		await vi.advanceTimersByTimeAsync(0);
		expect(s.heard).toEqual([]);
		s.room.hangUp();
		await vi.advanceTimersByTimeAsync(30_000);
		expect(s.heard).toEqual([[false, 'switched']]);
		expect(s.sockets).toHaveLength(1);
		s.room.retry();
		await vi.advanceTimersByTimeAsync(0);
		expect(s.sockets).toHaveLength(2);
		expect(s.heard).toEqual([[false, 'switched'], [true]]);
		s.room.close();
		vi.useRealTimers();
	});

	it('關掉房間之後：網路換了也不再連', async () => {
		vi.useFakeTimers();
		const s = openRoom(async () => new Response('{}'));
		await vi.advanceTimersByTimeAsync(0);
		s.room.close();
		s.net.set(false);
		s.net.set(true);
		await vi.advanceTimersByTimeAsync(30_000);
		expect(s.sockets).toHaveLength(1);
		vi.useRealTimers();
	});
});

describe('拿一支雲端流程', () => {
	it('被擁有者刪了（410）：是 deleted，不說連不上（#437）；沒有這支、沒權限（404）是 null', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 410 })));
		expect(await httpServer().cloudFlow('c1')).toBe('deleted');
		vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
		expect(await httpServer().cloudFlow('c1')).toBeNull();
	});
});

describe('設密碼', () => {
	it('邀請設好伺服器順便登入（200、我是誰）：signedIn；重設密碼（204）：ok（U160）', async () => {
		const me = { email: 'mei@example.com', name: '陳小美', isAdmin: false };
		vi.stubGlobal('fetch', vi.fn(async () => Response.json(me)));
		expect(await httpServer().setPassword('tok', 'x')).toBe('signedIn');
		vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })));
		expect(await httpServer().setPassword('tok', 'x')).toBe('ok');
	});
});

describe('登出', () => {
	it('伺服器回 204：登出了', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })));
		await expect(httpServer().logout()).resolves.toBeUndefined();
	});

	// 403 是擋 CSRF 的 middleware（server/src/csrf.rs）擋下的：沒走到登出，伺服器上還登入著。
	// 不是連不上（#435）：403 是被拒絕、503 是伺服器回錯，帶狀態碼
	for (const [status, kind] of [
		[403, 'refused'],
		[503, 'server']
	] as const) {
		it(`伺服器回 ${status}：沒登出成，丟 ${kind}（畫面別當作登出了）`, async () => {
			vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status })));
			const failed = await httpServer().logout().catch((e: unknown) => e);
			expect(failed).toBeInstanceOf(CloudError);
			expect(failed).not.toBeInstanceOf(ServerUnreachable);
			expect(failed).toMatchObject({ kind, status });
		});
	}
});

describe('App 裡的雲端音樂經過殼（#382，情境 cloudMusic.json）', () => {
	const r2 = 'https://abc.r2.cloudflarestorage.com/music/flows/f1/a1.mp3?X-Amz-Credential=k%2F20261123&X-Amz-Signature=ab%2Bcd';
	const viaShell = `/cloud-music?url=${encodeURIComponent(r2)}`;
	const song = () => new File([new Uint8Array([1, 2, 3])], 'song.mp3');

	/** 伺服器（/api/）照常回預簽網址；其他網址（R2 或殼的 /cloud-music）交給 storage。回 fetch 被叫的每一次。 */
	function stubFetch(storage: () => Promise<Response>) {
		const calls: { url: string; init?: RequestInit }[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string, init?: RequestInit) => {
				calls.push({ url, init });
				if (url.endsWith('/done')) return new Response(null, { status: 204 });
				if (url.startsWith('/api/')) return Response.json({ url: r2 });
				return storage();
			})
		);
		return calls;
	}

	const inApp = () => fakeHost({ shell: appShell(scenarioShell('cloudMusic.json', '一開始告訴網頁殼會代傳音樂').bridge) });

	it('上傳：送到殼的 /cloud-music，內容是 ArrayBuffer（File 的內容進不了殼）', async () => {
		inApp();
		const calls = stubFetch(async () => new Response(null, { status: 200 }));
		expect(await httpServer().uploadAudio('f1', 'a1', song())).toBe('ok');
		const put = calls.find((c) => c.init?.method === 'PUT');
		expect(put?.url).toBe(viaShell);
		expect(put?.init?.body).toBeInstanceOf(ArrayBuffer);
		expect([...new Uint8Array(put?.init?.body as ArrayBuffer)]).toEqual([1, 2, 3]);
	});

	it('下載（雲端流程、分享連結）：從殼的 /cloud-music 拿', async () => {
		inApp();
		const calls = stubFetch(async () => new Response(new Uint8Array([9, 8])));
		expect([...((await httpServer().audioBytes('f1', 'a1')) ?? [])]).toEqual([9, 8]);
		expect(calls.at(-1)?.url).toBe(viaShell);
		expect([...((await httpServer().linkAudioBytes('t0k', 'a1')) ?? [])]).toEqual([9, 8]);
		expect(calls.at(-1)?.url).toBe(viaShell);
	});

	it('傳到一半斷線（殼那邊失敗，fetch 丟錯）：上傳、下載都是連不上', async () => {
		inApp();
		stubFetch(async () => {
			throw new TypeError('Load failed');
		});
		await expect(httpServer().uploadAudio('f1', 'a1', song())).rejects.toThrow(ServerUnreachable);
		await expect(httpServer().audioBytes('f1', 'a1')).rejects.toThrow(ServerUnreachable);
	});

	it('網頁版（或還不會的舊殼）照舊直接連 R2，傳 File', async () => {
		const calls = stubFetch(async () => new Response(new Uint8Array([5])));
		const file = song();
		await httpServer().uploadAudio('f1', 'a1', file);
		const put = calls.find((c) => c.init?.method === 'PUT');
		expect(put?.url).toBe(r2);
		expect(put?.init?.body).toBe(file);
		await httpServer().audioBytes('f1', 'a1');
		expect(calls.at(-1)?.url).toBe(r2);
	});
});
