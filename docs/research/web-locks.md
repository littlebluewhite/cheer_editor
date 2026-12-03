# 瀏覽器的鎖（Web Locks）：分頁睡著、關掉、進上一頁快取時，鎖還在不在

研究紀錄，查核日期 2026-12-04。要回答的問題（#444）：編草稿的分頁一直拿著一把以草稿命名的鎖，別的分頁要打開同一支時用 `navigator.locks.request(name, { ifAvailable: true }, …)` 問瀏覽器，拿不到就不開。編的那個分頁在 iPad 的 Safari 被收到背景、睡著、回不了訊息時，別的分頁還擋得住嗎？只看規格、MDN 的相容資料、瀏覽器廠商自己的文件和原始碼。這裡只整理事實，不做決定。

標記方式：

- **已確認（核對過兩次）**：小幫手（agent）讀到原文，另一個小幫手再打開同一頁，逐字找到同一句。
- **已確認（只讀過一次）**：小幫手讀到原文、附了引文，沒有再核對。
- **推論**：沒有一手來源直接寫，是從原文或原始碼推的。
- **查無**：在下方來源裡沒找到。不代表別的地方沒寫。
- **沒再讀到**：第一次讀到了，再核對時那一頁讀不出內容。

版本和日期會變，用之前再點一次連結。來源代號見文末。

## 1. 哪些瀏覽器有

- Chrome 69、Firefox 96、Safari 15.4。**已確認（核對過兩次）** [BCD]。iOS／iPadOS 的 Safari 在資料裡寫 `mirror`，沒有自己的版本；照 MDN 的慣例是跟 Safari 一樣（**推論**）。
- 私密視窗能不能用：**查無**。規格只講分開算：「Every private mode browsing session is considered a separate user agent」（**已確認（只讀過一次）**）[WL]。Firefox、WebKit 的原始碼裡沒看到擋私密視窗的地方（**推論**，沒試）。

## 2. 鎖什麼時候放開

- 「When this promise settles, the lock is released.」**已確認（核對過兩次）** [WL §2.4]
- 「Whenever the unloading document cleanup steps run with a document, terminate remaining locks and requests with its agent.」**已確認（核對過兩次）** [WL §2.6]。也就是頁面被拆掉（關分頁、換頁、重新載入）就放開。
- agent 被終止也放開，但規格自己註明「currently only for workers and is vaguely defined」。**已確認（只讀過一次）** [WL]
- 規格裡沒有「頁面不再 fully active 就放開」這一條。**已確認（只讀過一次）** [WL]

## 3. 上一頁快取（bfcache）

每個瀏覽器不一樣。

- HTML 標準列的「不能進快取的原因」有 `"lock"`：「While unloading, held locks and lock requests were terminated」。**已確認（只讀過一次）** [HTML-NAV]
- **Chrome**：以前拿著鎖的頁不能進快取。小幫手讀到 2026-02-05 的一個改動：拿著鎖的頁可以進快取，「If a lock held by a cached page is contended for by another client or queried via the lock manager, the cached page is evicted」[CR-1]；2026-05-07 的後續改動讓來要的那一邊馬上拿到，`ifAvailable` 也算 [CR-2]。**沒再讀到**（再核對時 [CR-1] 讀不出內容，[CR-2] 沒再開）。出在 Chrome 哪一版：**查無**。
- **Safari**：WebKit 的 commit 297294@main「Web locks is not released after page navigated / refreshed」：「When a page holding WebLocks enters the Back/Forward Cache (BFCache), the locks were not being released properly.」修法是頁面進快取時放開鎖。**已確認（核對過兩次）** [WK-297294]。小幫手另外讀到：放開時 request 的 promise 用 `AbortError` 拒絕，所以從快取回來的頁不再拿著鎖；日期 2025-07；照 tag 推是 Safari 26.0 開始（前兩項**已確認（只讀過一次）**，版本是**推論**）。修好之前的版本，頁進了快取鎖還拿著。
- **Firefox**：拿著鎖的頁不進快取：`BlockBFCacheFor(BFCacheStatus::ACTIVE_LOCK)`。**已確認（只讀過一次）** [FX-LOCK]

## 4. 凍住、被收掉的背景分頁

- **Chrome 凍住的頁（Page Lifecycle 的 frozen）**：鎖還拿著；官方建議頁面在凍住時自己「Release any held Web Locks.」**已確認（核對過兩次）** [CH-LIFE]
- **Chrome 133 起（省電模式的凍結）**：一個 browsing context group 只有在不做下面這些事時才會被凍，其中一條是「Hold a Web Lock or an IndexedDB connection that blocks operations outside the group.」也就是拿著別人在等的鎖的頁不會被凍。**已確認（核對過兩次）** [CH-FREEZE]。被「收掉」（discard）有沒有一樣的豁免：**查無**。
- **被收掉（discard）**：「To discard a browsing context, destroy the browsing context」。**已確認（只讀過一次）** [PL]。頁面被拆掉，照第 2 節鎖就放開；分頁之後重新載入，手上沒有鎖（**推論**）。
- **iOS／iPadOS Safari 暫停的背景分頁**：文件**查無**。小幫手讀 WebKit 原始碼的**推論**：鎖登記在 UI process [WK-REG]；`processDidExit()` 會放開，`WebProcess::prepareToSuspend` 不會；在看過的檔案裡沒找到「背景分頁放開鎖」的路。所以「應該還拿著」，但沒有文件這樣寫。**要在真的 iPad 上試一次才算數。**

## 5. `navigator.locks.query()`

- 支援的版本跟第 1 節一樣。**已確認（只讀過一次）** [BCD]
- 「produce a snapshot of the lock manager state for an origin」，別的分頁拿著的也列得到（見第 6 節）；規格說它是「for logging or debugging purposes」。**已確認（只讀過一次）** [WL]
- Chrome 裡 query 會把快取裡拿著鎖的頁趕出快取（同 [CR-1]，**沒再讀到**）。

## 6. 範圍

- 「Pages and workers (agents) sharing a storage bucket opened in the same user agent share a lock manager even if they are in unrelated browsing contexts.」**已確認（核對過兩次）** [WL §2.2]。同一個網站的每個分頁、視窗共用同一組鎖。
- 不同的瀏覽器設定檔（profile）分開。**已確認（只讀過一次）** [WL]

## 7. 對照：現在用的 BroadcastChannel

- 凍住的頁：訊息排著，醒來才收到：「A task is runnable if its document is either null or fully active, and is also unfrozen.」**已確認（只讀過一次）** [PL]（這份草案只有 Chrome 在做）。
- 在上一頁快取裡的頁：收不到，訊息丟掉；只有「a Window object whose associated Document is fully active」才收。**已確認（只讀過一次）** [HTML-MSG]
- Chrome：開著 BroadcastChannel 預設不擋進快取（`kBFCacheOpenBroadcastChannel`），但收到訊息的頁會被趕出快取。**已確認（只讀過一次）**。Safari、Firefox：**查無**。

## 還不確定的

- iPad 暫停的背景分頁鎖還在不在：只有原始碼的推論，沒有文件，沒有實測。
- 私密視窗能不能用。
- Android 的 Chrome。
- Chrome 那兩個上一頁快取的改動出在哪一版。
- iPadOS 26 以前：拿著鎖的分頁換到別頁（進了快取）後，可能還拿著鎖。

## 來源

- [WL] W3C Web Locks API（Editor's Draft，2026-11-12）：https://w3c.github.io/web-locks/
- [BCD] MDN browser-compat-data，`api/LockManager.json`：https://raw.githubusercontent.com/mdn/browser-compat-data/main/api/LockManager.json
- [HTML-NAV] HTML Standard，nav-history-apis：https://html.spec.whatwg.org/multipage/nav-history-apis.html
- [HTML-MSG] HTML Standard，web-messaging：https://html.spec.whatwg.org/multipage/web-messaging.html
- [PL] WICG Page Lifecycle：https://wicg.github.io/page-lifecycle/
- [CH-LIFE] Chrome for Developers，Page Lifecycle API（頁面寫最後更新 2026-10-16）：https://developer.chrome.com/docs/web-platform/page-lifecycle-api
- [CH-FREEZE] Chrome for Developers，Freezing on Energy Saver（2025-01-20，Chrome 133）：https://developer.chrome.com/blog/freezing-on-energy-saver
- [CR-1] Chromium 改動 7167943：https://chromium-review.googlesource.com/c/chromium/src/+/7167943
- [CR-2] Chromium 改動 7775615：https://chromium-review.googlesource.com/c/chromium/src/+/7775615
- [WK-297294] WebKit commit 297294@main：https://commits.webkit.org/297294@main
- [WK-REG] WebKit 原始碼 `WebLockRegistryProxy.cpp`：https://raw.githubusercontent.com/WebKit/WebKit/main/Source/WebKit/UIProcess/WebLockRegistryProxy.cpp
- [FX-LOCK] Firefox 原始碼 `LockManagerChild.cpp`：https://raw.githubusercontent.com/mozilla-firefox/firefox/main/dom/locks/LockManagerChild.cpp
