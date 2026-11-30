// 欄位錯誤的共用規則（#412）。表單、對話框的錯誤都照這幾條：
// 1. 寫在出錯的那一格（或按的那顆按鈕）正下方：`<p class="error" id={id} {@attach revealAlert(again)}>`，出現就捲進畫面、報讀器念。
// 2. 那一格標紅：欄位上 `{...invalid(error, id)}`（aria-invalid 由 app.css 標紅，aria-errormessage 指到那一行）。
// 3. 那一格一改就清掉：Ask 的格（commitField 給格名）打字時已經 ask.edited(格名)；自己管的錯誤在那一格的 input／change 清掉。
//    只清那一格自己的錯誤（例：連不上伺服器不是哪一格的錯，留著）。
// 4. 按鈕、整張表單送出的錯誤（ask.error）：送出前記下是哪個地方送的，錯誤畫在那裡（ActionForm 的 errorAt、FlowSettings 的 errorAt）。
// 5. 會自己收的提示（「這一拍每個人都在動作裡」「要回原狀請按復原」）記下它講的那件事（那時候的流程、選取、播放頭），
//    現在不一樣了就不顯示，不靠計時器。

/** 欄位上的屬性：有錯誤時標紅、指到寫錯誤的那一行（id）；沒錯誤時什麼都不加。`<input {...invalid(error, id)} />` */
export function invalid(error: unknown, id: string): { 'aria-invalid'?: 'true'; 'aria-errormessage'?: string } {
	return error ? { 'aria-invalid': 'true', 'aria-errormessage': id } : {};
}
