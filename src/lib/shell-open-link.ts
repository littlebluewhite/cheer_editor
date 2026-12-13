// 點分享連結打開 App（萬用連結）：殼只拆出連結的那串字，網頁照分享連結的規則打開（src/lib/flow-file.svelte.ts 的 openLink）。
// 殼收著，App 開著就說 linkOpened，網頁再拿（takeOpenedLink，拿過就沒了）；App 剛打開，網頁一開始就先拿。
// 說的話：bridge-scenarios/current/openLink.json。
import type { Shell } from '#lib/host.js';

/** 「問殼」can() 的名字：殼會把點的分享連結交給網頁。 */
export const OPEN_LINK_FEATURE = 'openLink';

/** 拿殼收著的那條分享連結的那串字；沒有是 null。 */
export async function takeOpenedLink(shell: Shell): Promise<string | null> {
	const token = await shell.send('takeOpenedLink');
	return typeof token === 'string' && token ? token : null;
}
