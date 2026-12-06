// 要求刪除帳號前，把這台還沒傳的成功率紀錄傳上去（#370）。紀錄只從流程的房間送（ADR 0011），平常是打開那支流程時
// CloudSteps 連上就傳；帳號頁沒有打開的流程，所以這裡一支一支連房間：打招呼（不在編輯、不要紀錄），可以送了就送
// 記的那幾次、再照先後送改、刪、救回（跟 CloudSteps 連上時一樣），伺服器回答了才算傳了。
// 傳不上去就留在這台：斷線、有新版、被收回、流程被刪了、這條連線不是這台以為登入的人（#447）都不再等；伺服器沒收的那幾次（例：動作被刪了）、沒照做的刪和救回（例：記錄者刪別人記的）也留著。
// 傳完從這台現在存著的拿掉伺服器回答了的（傳的時候別的分頁又記的留著），帳號頁再讀一次還剩幾筆。

import { CORE_FINGERPRINT } from '#lib/core-fingerprint.js';
import { unsentFlows, type OfflineStore, type UnsentRecords } from '#lib/offline-store.js';
import { readyMe, type FlowRoom, type ServerAdapter } from '#lib/server-api.js';
import { recordBatches, recordReply, settleRecordReplies, type RecordBatch, type RecordReply } from '#lib/record-replies.js';

/** 這台這個使用者（owner）每支流程還沒傳的都試著傳一次；傳不上去的留在這台。別人記的不傳（#442）。 */
export async function sendUnsent(server: Pick<ServerAdapter, 'openRoom'>, store: OfflineStore, owner: number | null): Promise<void> {
	for (const u of await unsentFlows(store, owner)) {
		const answered = await sendFlow(server.openRoom(u.flowId), u, owner);
		await store.updateUnsent(u.flowId, u.owner, (now) => now && settleRecordReplies(now, answered, 'background').pending);
	}
}

/**
 * 一支流程：連上送完，回伺服器回答了的（沒回答的、沒收的、沒照做的留在這台）。
 * owner 是這些紀錄算誰記的：伺服器說這條連線是別人（瀏覽器已經換人登入，#447）就不送。
 */
function sendFlow(room: FlowRoom, u: UnsentRecords, owner: number | null): Promise<RecordReply[]> {
	const answered: RecordReply[] = [];
	let waiting: RecordBatch[] | undefined;
	return new Promise((resolve) => {
		const finish = () => {
			room.onmessage = () => {};
			room.onconnection = () => {};
			room.close();
			resolve(answered);
		};
		room.onconnection = (connected) => {
			if (!connected) finish();
		};
		room.onmessage = (m) => {
			if (m.kind === 'ready') {
				const me = readyMe(m);
				if (me !== undefined && me !== owner) return finish();
				if (waiting) return;
				const batches = recordBatches(u);
				waiting = [...batches];
				if (!waiting.length) return finish();
				for (const batch of batches) room.send(batch.request);
			} else if (m.kind === 'recordsSaved' && waiting) {
				const batch = waiting.shift();
				if (batch) answered.push(recordReply(batch, m));
				if (!waiting.length) finish();
			} else if (m.kind === 'newVersion' || m.kind === 'revoked' || m.kind === 'deleted') finish();
		};
		const tabId = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => (b % 36).toString(36)).join('');
		room.send({ kind: 'hello', fingerprint: CORE_FINGERPRINT, tabId, seen: 0, editing: false, records: false });
	});
}
