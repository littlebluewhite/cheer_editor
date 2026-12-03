// 按下之後跟著滑鼠或手指拖（拖出元素外也跟得到）。

/**
 * 在 window 上聽 pointermove 和 pointerup：移動時呼叫 onmove；放開時拿掉監聽，再呼叫 onup。
 * 也聽 pointercancel（觸控被系統打斷）和 Esc（拖到一半反悔）：拿掉監聽，呼叫 oncancel，不呼叫 onup。
 * 只聽按下的那一根（down.pointerId）：拖的時候多放一根手指，不會把拖的東西搶走。
 */
export function followPointer(
	down: PointerEvent,
	onmove: (e: PointerEvent) => void,
	onup: () => void = () => {},
	oncancel: () => void = () => {}
) {
	const mine = (e: PointerEvent) => e.pointerId === down.pointerId;
	const stop = () => {
		window.removeEventListener('pointermove', move);
		window.removeEventListener('pointerup', up);
		window.removeEventListener('pointercancel', cancel);
		offEscape();
	};
	const move = (e: PointerEvent) => {
		if (mine(e)) onmove(e);
	};
	const up = (e: PointerEvent) => {
		if (!mine(e)) return;
		stop();
		onup();
	};
	const cancel = (e: PointerEvent) => {
		if (!mine(e)) return;
		stop();
		oncancel();
	};
	const offEscape = onEscape(() => {
		stop();
		oncancel();
	});
	window.addEventListener('pointermove', move);
	window.addEventListener('pointerup', up);
	window.addEventListener('pointercancel', cancel);
}

/**
 * 拖的時候按 Esc：呼叫 cancel（取消這次拖曳），這個 Esc 不再往下傳（頁面不會又拿去清選取）。
 * 回傳拿掉監聽的函式：拖完（放開、取消）時呼叫。
 */
export function onEscape(cancel: () => void): () => void {
	const key = (e: KeyboardEvent) => {
		if (e.key !== 'Escape') return;
		e.preventDefault();
		e.stopPropagation();
		off();
		cancel();
	};
	const off = () => window.removeEventListener('keydown', key, true);
	window.addEventListener('keydown', key, true);
	return off;
}

/** 拖到離捲動區邊緣這麼近（px）就開始自己捲。 */
const EDGE_PX = 32;
/** 自己捲最快一格畫面捲幾 px（拖到邊緣外面時）。 */
const EDGE_MAX_STEP = 16;
/** 往那個方向拖了這麼多 px 才捲：在邊緣附近只是點一下（手抖一兩 px），不會捲走。 */
const EDGE_ARM_PX = 8;

/**
 * 拖東西拖到橫向捲動區的左右邊緣（離邊 EDGE_PX 以內，或拖出去）時，按著不動也慢慢捲過去，越靠邊越快（U76）。
 * 要往那個邊拖了 EDGE_ARM_PX 以上才捲（x0 是按下去的地方）：在邊緣附近點一下、往反方向拖，都不捲。
 * inset：左邊被黏住的欄位（例：時間軸的名字欄）蓋住的寬度，從它的右緣算邊緣。
 * onscroll：捲了一下（滑鼠可能沒動）就叫它，拖的東西照新的捲動位置重算。
 * 拖的時候每次移動呼叫 move(clientX)；放開、取消時呼叫 stop()。
 */
export function edgeScroll(scroller: HTMLElement, inset: number, x0: number, onscroll: () => void) {
	let x: number | null = null;
	let frame = 0;
	const step = () => {
		frame = 0;
		if (x === null) return;
		const r = scroller.getBoundingClientRect();
		const lo = r.left + inset + EDGE_PX;
		const hi = r.right - EDGE_PX;
		const into = x > hi && x - x0 >= EDGE_ARM_PX ? x - hi : x < lo && x0 - x >= EDGE_ARM_PX ? x - lo : 0;
		if (!into) return;
		const before = scroller.scrollLeft;
		scroller.scrollLeft += Math.sign(into) * Math.max(1, Math.round(Math.min(1, Math.abs(into) / EDGE_PX) * EDGE_MAX_STEP));
		if (scroller.scrollLeft === before) return;
		onscroll();
		frame = requestAnimationFrame(step);
	};
	return {
		move(clientX: number) {
			x = clientX;
			if (!frame) frame = requestAnimationFrame(step);
		},
		stop() {
			x = null;
			cancelAnimationFrame(frame);
			frame = 0;
		}
	};
}

/** 手指按在還沒選中的東西上：不拖，讓畫面捲動；點一下會選中它，選中了才拖得動（docs/adr/0005-ipad-touch.md）。 */
export function touchOnUnpicked(e: PointerEvent, picked: boolean): boolean {
	return e.pointerType === 'touch' && !picked;
}
