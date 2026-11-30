// 頭像上的字（誰開著、分享框的名單，#437）：平常寫名字第一個字；第一個字跟別人撞了，
// 寫第一個跟那幾個人都不一樣的字（教練3／4／5 寫 3、4、5，王教練／王小明寫 教、小；空白不算，Amy Lin／Amy 寫 L、A）。
// 找不到（整個名字一樣、一個是另一個的開頭）就寫第一個字。

/** 照 names 的順序回每個人頭像上的字（names 是同一排一起顯示的名字）。 */
export function faceLetters(names: readonly string[]): string[] {
	const chars = names.map((n) => [...n.trim()]);
	return chars.map((c, i) => {
		const same = chars.filter((o, j) => j !== i && o[0] === c[0]);
		if (!same.length) return c[0] ?? '';
		const at = c.findIndex((ch, k) => ch.trim() !== '' && same.every((o) => o[k] !== ch));
		return c[at < 0 ? 0 : at] ?? '';
	});
}
