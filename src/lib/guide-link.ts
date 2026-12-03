// 從編輯器（首頁、上方列的選單、動作表單的「全部的快捷鍵」）打開使用說明的連結。
import { resolve } from '$app/paths';

/**
 * 使用說明開在一個有名字的分頁：再按一次就用同一個分頁，不再多開（U60）。
 * 連結不能加 rel="noopener"：加了瀏覽器就找不到這個名字的分頁，每次都開新的。說明頁跟編輯器同一個網站，不用擋 opener。
 */
export const GUIDE_TARGET = 'cheer-guide';

/** 使用說明的網址（?from=editor：說明頁左上的大標題是關掉這個分頁）；hash 例：'#keys'。 */
export const editorGuideHref = (hash = '') => `${resolve('/guide')}?from=editor${hash}`;
