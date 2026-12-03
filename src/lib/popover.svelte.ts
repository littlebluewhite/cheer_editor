// 小窗（「?」說明、拍點小窗、加段選單）共用的部分：每個小窗只給內容和放哪裡。
// 放到最上層（popover）：右邊欄、時間軸的捲動容器裁不到它；跟著錨點捲動、縮放；點外面、按 Esc 就關。
// 開著時登記成蓋住編輯畫面的一層（overlay.svelte.ts 的 pop：不擋快捷鍵，Esc 在最上面時才歸它）。
// 算位置是純函式（placeBelow；拍點小窗用 cue-pop），量畫面的事在 attachment 裡（jsdom 量不到版面，ADR 0002）。
import type { Attachment } from 'svelte/attachments';
import { layer } from '#lib/overlay.svelte.js';
import { isTextEntry } from '#lib/key-owner.js';

export interface PopoverOptions {
	/** 小窗放哪裡（畫面座標）。打開、捲動、視窗變大變小、裡面讀的狀態變了，都再放一次。 */
	place: (pop: HTMLElement) => { top: number; left: number };
	/** 點外面、按 Esc：把小窗關掉（按 Esc 的話焦點要還給打開它的鈕，by 分得出來）。 */
	close: (by: 'outside' | 'escape') => void;
	/** 點這些裡面不算點外面（例：打開小窗的鈕）；小窗自己本來就不算。 */
	inside?: (Element | undefined)[];
	/**
	 * 焦點離開小窗和 inside（Tab 出去）就關（U129）。焦點沒去別的地方（點了小窗裡不能聚焦的地方、切到別的視窗）不算：
	 * 點外面由 pointerdown 關。
	 */
	closeOnFocusOut?: boolean;
}

/**
 * attachment：小窗開著時掛在小窗上（小窗只在開著時才畫，或 `{@attach open && popover(...)}`）。
 * Esc 只關小窗、不往外傳（不讓編輯頁把選取也清掉）；中文輸入法選字時的 Esc 不算（overlay.svelte.ts 管）。
 */
export function popover(o: PopoverOptions): Attachment<HTMLElement> {
	return (el) => {
		// jsdom 沒有 popover（還會把 popover 屬性的元素當成藏起來），所以在這裡才加屬性。
		if (el.showPopover && !el.matches(':popover-open')) {
			el.popover = 'manual';
			el.showPopover();
		}
		const place = () => {
			const p = o.place(el);
			el.style.top = `${p.top}px`;
			el.style.left = `${p.left}px`;
		};
		$effect(place);
		const outside = (e: PointerEvent) => {
			const t = e.target as Node;
			if (![el, ...(o.inside ?? [])].some((x) => x?.contains(t))) o.close('outside');
		};
		const focusOut = (e: FocusEvent) => {
			const to = e.relatedTarget;
			if (to instanceof Node && ![el, ...(o.inside ?? [])].some((x) => x?.contains(to))) o.close('outside');
		};
		const watched = o.closeOnFocusOut ? [el, ...(o.inside ?? [])] : [];
		for (const x of watched) x?.addEventListener('focusout', focusOut as EventListener);
		const unlayer = layer({ kind: 'pop', close: o.close })(el);
		addEventListener('scroll', place, true);
		addEventListener('resize', place);
		addEventListener('pointerdown', outside);
		return () => {
			unlayer?.();
			removeEventListener('scroll', place, true);
			removeEventListener('resize', place);
			removeEventListener('pointerdown', outside);
			for (const x of watched) x?.removeEventListener('focusout', focusOut as EventListener);
			if (el.popover) el.hidePopover();
		};
	};
}

/** attachment：選單（role="menu"）打開時焦點進第一項；上下鍵在幾項之間輪流換。 */
export function menuKeys(el: HTMLElement) {
	const items = () => [...el.querySelectorAll<HTMLElement>('[role="menuitem"]')];
	items()[0]?.focus();
	const keys = (e: KeyboardEvent) => {
		if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
		e.preventDefault();
		const all = items();
		const i = all.indexOf(document.activeElement as HTMLElement);
		all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length].focus();
	};
	el.addEventListener('keydown', keys);
	return () => el.removeEventListener('keydown', keys);
}

/** 「選單」「⋯」小窗裡按得下去、填得了的東西（popKeys 的 items）。 */
export const POP_ITEMS = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled)';

/**
 * attachment：「選單」「⋯」小窗打開時（first，用鍵盤打開的）焦點進第一項；上下鍵在 items 之間輪流換，跟選單（menuKeys）一樣（U129）。
 * 焦點在打字的地方、下拉選單時（例：延遲校正的數字欄）上下鍵照它自己的。
 */
export function popKeys(items: string, first: boolean): Attachment<HTMLElement> {
	return (el) => {
		const all = () => [...el.querySelectorAll<HTMLElement>(items)];
		if (first) all()[0]?.focus();
		const keys = (e: KeyboardEvent) => {
			if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
			if (isTextEntry(e.target) || e.target instanceof HTMLSelectElement) return;
			e.preventDefault();
			const list = all();
			const i = list.indexOf(document.activeElement as HTMLElement);
			list[(i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus();
		};
		el.addEventListener('keydown', keys);
		return () => el.removeEventListener('keydown', keys);
	};
}

export interface BelowInput {
	/** 錨點（打開小窗的那個鈕），畫面座標。 */
	anchor: { top: number; bottom: number; left: number; right: number };
	pop: { w: number; h: number };
	/** 畫面多大。 */
	view: { w: number; h: number };
	/** 小窗跟錨點中間留的空隙。 */
	gap: number;
	/** 小窗的左邊對齊錨點的左邊，還是右邊對齊右邊。 */
	align: 'left' | 'right';
	/** 下面放不下就翻到上面、上下也不超出畫面；false：永遠放在錨點下面，只管左右（加段選單）。 */
	flip: boolean;
}

/** 小窗離畫面邊上至少多遠。 */
const MARGIN = 8;

/** 小窗放在錨點下面；畫面下面放不下、上面放得下就放上面（flip）。左右（flip 時上下也）不超出畫面。 */
export function placeBelow(input: BelowInput): { top: number; left: number } {
	const { anchor, pop, view, gap } = input;
	let top = anchor.bottom + gap;
	if (input.flip) {
		if (top + pop.h > view.h - MARGIN && anchor.top - gap - pop.h >= MARGIN) top = anchor.top - gap - pop.h;
		top = Math.max(MARGIN, Math.min(top, view.h - MARGIN - pop.h));
	}
	const left = input.align === 'left' ? anchor.left : anchor.right - pop.w;
	return { top, left: Math.max(MARGIN, Math.min(left, view.w - MARGIN - pop.w)) };
}

/** 給 popover 的 place：量好錨點、小窗、畫面，照 placeBelow 放。 */
export function below(anchor: Element, how: Pick<BelowInput, 'gap' | 'align' | 'flip'>) {
	return (pop: HTMLElement) =>
		placeBelow({
			anchor: anchor.getBoundingClientRect(),
			pop: { w: pop.offsetWidth, h: pop.offsetHeight },
			view: { w: innerWidth, h: innerHeight },
			...how
		});
}
