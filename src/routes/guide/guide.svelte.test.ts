import { fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeHost, fakeShell } from '#lib/test-fakes.js';
import Guide from './+page.svelte';

describe('使用說明', () => {
	it('有五章，目錄每一項都連到頁面裡的一節', () => {
		render(Guide);
		for (const name of ['1 這是什麼', '2 先認識幾個詞', '3 排一支流程的八步', '4 每個功能，一步一步', '5 新手試跑']) {
			expect(screen.getByRole('heading', { level: 2, name })).toBeTruthy();
		}
		const toc = screen.getByRole('navigation', { name: '目錄' });
		for (const link of toc.querySelectorAll('a')) {
			const id = link.getAttribute('href')!.slice(1);
			expect(document.getElementById(id), id).not.toBeNull();
		}
	});

	it('每張圖都有替代文字', () => {
		render(Guide);
		const images = document.querySelectorAll('img');
		expect(images.length).toBe(22);
		for (const img of images) expect(img.alt.length).toBeGreaterThan(10);
	});

	it('有一節講拍點：怎麼選、在拍點小窗怎麼放、怎麼清、哪些情況會拿掉、在哪裡看到', () => {
		render(Guide);
		const toc = screen.getByRole('navigation', { name: '目錄' });
		const link = [...toc.querySelectorAll('a')].find((a) => a.textContent === '4.7 拍點');
		expect(link?.getAttribute('href')).toBe('#cues');
		const section = document.getElementById('cues')!;
		const text = section.textContent!;
		for (const words of ['拍子', '步驟', '手位', '給誰', '拍點小窗', 'Shift', '清掉', '口號段', '八拍表', '大字']) {
			expect(text, words).toContain(words);
		}
		expect(section.querySelector('img')?.alt).toContain('拍點');
	});

	it('4.9 有一小節「輸出影片」：做什麼、哪些瀏覽器可以、放不下時會怎樣、流程改了要再輸出一次', () => {
		render(Guide);
		const head = document.getElementById('輸出影片')!;
		expect(head.closest('section')?.id).toBe('save');
		let text = '';
		for (let el = head.nextElementSibling; el && el.tagName !== 'H4'; el = el.nextElementSibling) text += el.textContent;
		for (const words of ['流程影片', 'MP4', '手機', '「開始」', '流程名字.mp4', 'Chrome、Edge', '這個瀏覽器不能輸出影片，請用電腦的 Chrome 或 Edge', '放不下', '⋯還有 N 個動作', '再輸出一次']) {
			expect(text, words).toContain(words);
		}
		for (const avoid of ['匯出', '錄影', '動畫']) expect(text, avoid).not.toContain(avoid);
	});

	it('有一節講練習：在拍點格子加環節、在場上分組、記錄頁、總表、怎麼算、會清掉紀錄的情況', () => {
		render(Guide);
		const toc = screen.getByRole('navigation', { name: '目錄' });
		const link = [...toc.querySelectorAll('a')].find((a) => a.textContent === '4.10 練習');
		expect(link?.getAttribute('href')).toBe('#practice');
		const section = document.getElementById('practice')!;
		const text = section.textContent!;
		for (const words of [
			'記成功率', '環節', '上法', '中段', '轉接', '下法', '拋法', '翻法', '跳法', '標拍', '組', '每個人自己算',
			'記號', '成功', '小失誤', '失敗', '整個', '只練幾個環節', '刪掉上一次', '復原',
			'總表', '期間', '練法', '大字看', '明細', '記一次全上', '這個沒做', '後面都沒做', '改第 n 次', '刪掉這一次', '全上', '分段練',
			'成功率', '完成率', '整次成功率', '保留舊紀錄', '清掉重算',
			'拍點格子', '口號段', '改環節', '組號小圓', '分組浮動列', '數字鍵', 'n 人沒分組'
		]) {
			expect(text, words).toContain(words);
		}
		// 拿掉的東西不再出現：記成功率的勾勾、環節清單、組的選單
		for (const gone of ['打開記成功率', '「記成功率」', '環節清單', '選第幾組', '組的選單']) {
			expect(text, gone).not.toContain(gone);
		}
		// 記錄頁和總表都能記一次全上
		expect(text).toContain('在記錄頁最上面或總表按「＋ 記一次全上」');
		// 記號不叫「標記」（標記是圓點上的字）
		expect(text).not.toContain('標記');
		const alts = [...section.querySelectorAll('img')].map((img) => img.alt);
		expect(alts.some((a) => a.includes('記錄頁'))).toBe(true);
		expect(alts.some((a) => a.includes('總表'))).toBe(true);
		expect(alts.some((a) => a.includes('環節') && a.includes('拍點格子'))).toBe(true);
		expect(alts.some((a) => a.includes('分組浮動列'))).toBe(true);
	});

	it('名詞對照表的「組」「環節」跟名詞表一樣：組號不跳號、開始分組全部進第 1 組、只有一組時新人進第 1 組、口號段的環節不標拍', () => {
		render(Guide);
		const row = (word: string) =>
			[...document.querySelectorAll('#words tr')].find((tr) => tr.querySelector('td b')?.textContent === word)!.textContent!;
		expect(row('組')).toContain('組號從 1 連續往下排，不跳號');
		expect(row('組')).toContain('加第一個環節時，全部的人先在第 1 組；大類從騰翻、跳躍換成要分組的大類時也一樣');
		expect(row('組')).toContain('動作只有一組時，新加進來、沒帶組的人進第 1 組');
		expect(row('環節')).toContain('在口號段不數拍，環節不標拍');
		expect(row('環節')).toContain('拍被清光，環節就沒了');
	});

	it('第 5 章的編輯器連結開在新分頁，說明頁不會被蓋掉', () => {
		render(Guide);
		const links = [...document.querySelectorAll<HTMLAnchorElement>('#cold-read a[href]')].filter(
			(a) => !a.getAttribute('href')!.startsWith('#')
		);
		expect(links.length).toBeGreaterThan(0);
		for (const a of links) {
			expect(a.target, a.textContent!).toBe('_blank');
			expect(a.rel).toContain('noopener');
		}
	});

	it('用字跟畫面一樣：「整個場地」「移出組」「0 秒」，不寫「全場」「拿出組」「0s」', () => {
		render(Guide);
		const text = document.body.textContent!;
		for (const gone of ['全場', '拿出組', '0s']) expect(text, gone).not.toContain(gone);
		expect(text).toContain('按「整個場地」');
		expect(text).toContain('「✕」移出組');
	});

	it('每個交叉引用（見 4.x、見下面的「…」、（4.x））都是連結，連得到頁面裡的小標題', () => {
		render(Guide);
		const walker = document.createTreeWalker(document.querySelector('main')!, NodeFilter.SHOW_TEXT);
		for (let n = walker.nextNode(); n; n = walker.nextNode()) {
			if (n.parentElement!.closest('a')) continue;
			const t = n.textContent!;
			expect(t, t).not.toMatch(/見\s*(上面|下面)|見\s*[0-9圖]|（[0-9]\.[0-9]/);
			// 連結後面不留沒連到的「…」：整句「4.1 的「最近的流程」」都在連結裡
			if (n.previousSibling?.nodeName === 'A') expect(t, t).not.toMatch(/^\s*的「/);
		}
		const links = [...document.querySelectorAll<HTMLAnchorElement>('main a[href^="#"]')];
		expect(links.length).toBeGreaterThan(60);
		for (const a of links) expect(document.getElementById(decodeURIComponent(a.hash.slice(1))), a.textContent!).not.toBeNull();
		// 小標題都有 id，可以直接連過去
		for (const h4 of document.querySelectorAll('main h4')) expect(h4.id, h4.textContent!).not.toBe('');
		// 小節目錄的連結只寫小標題，不算
		const recent = [...document.querySelectorAll('a[href="#最近的流程"]')].filter((a) => !a.closest('.mini-toc'));
		expect(recent[0]?.textContent).toBe('4.1 的「最近的流程」');
	});

	it('有一節「隊員怎麼看流程」：開檔、手機的檢視畫面、「我」、八拍表只看自己，不會改到流程', () => {
		render(Guide);
		const toc = screen.getByRole('navigation', { name: '目錄' });
		const link = [...toc.querySelectorAll('a')].find((a) => a.textContent === '4.12 隊員怎麼看流程');
		expect(link?.getAttribute('href')).toBe('#viewers');
		const text = document.getElementById('viewers')!.textContent!;
		for (const words of ['開啟流程檔', '檢視模式', '前後八拍', '我', '播放', '印誰', '「編輯」', '只能看、只能播放', '最近的流程', '丟掉']) {
			expect(text, words).toContain(words);
		}
		// 手機的檢視畫面：放大場地、點場上的人看是誰、「我」以外的人畫淡；按鈕收在「選單」和「⋯」裡
		for (const words of ['很快點兩下', '放大場地', '「整個場地」', '圓點不跟著變大', '點他一下', '別人畫淡', '「選單」的「回首頁」', '「選單」（左上角三條線）的「八拍表」']) {
			expect(text, words).toContain(words);
		}
		// 選了「我」再點別人：跟畫面一樣，兩個人的走位線都畫（#329）
		expect(text).not.toContain('只畫你的走位線');
		expect(text).toContain('再點別人，也畫他的走位線');
		// 只看有人的地方（#333）：範圍不變、不跟著「我」
		expect(text).toContain('「只看有人的地方」');
		expect(text).toContain('播放時範圍不變，畫面不跟著你');
	});

	it('手機的上方列、選單、播放區寫的是一排的樣子：按鈕收在「選單」和「⋯」裡', () => {
		render(Guide);
		const row = (word: string) =>
			[...document.querySelectorAll('#words tr')].find((tr) => tr.querySelector('td b')?.textContent === word)!.textContent!;
		expect(row('上方列')).toContain('上方列只有「選單」（只畫三條線）、流程名字、「編排」「練習」');
		expect(row('上方列')).toContain('「回開頭」、節拍器、重複和「A」「B」「✕」收在「⋯」裡');
		expect(row('選單')).toContain('「開啟流程檔」「回首頁」「存檔」、「八拍表」、「使用說明」');
		expect(document.body.textContent).not.toContain('手機上沒有選單');
		expect(document.body.textContent).not.toContain('「‹ 八拍」');
	});

	it('進度條（#330）：手機播放區上面、檢視模式場地下面一條，拖了放開停在最近的八拍開頭，播放中照樣播', () => {
		render(Guide);
		const row = (word: string) =>
			[...document.querySelectorAll('#words tr')].find((tr) => tr.querySelector('td b')?.textContent === word)!.textContent!;
		expect(row('上方列')).toContain('播放區上面有一條進度條');
		expect(row('編輯、檢視模式')).toContain('場地下面有一條進度條');
		const viewers = document.getElementById('viewers')!.textContent!;
		for (const words of ['按住播放區上面的進度條拖', '放開停在最近的八拍開頭', '口號段整段算一個八拍', '播放中照樣接著播']) {
			expect(viewers, words).toContain(words);
		}
	});

	it('有一節講雲端：登入、雲端流程和本機流程、傳上雲端、下載、分享和權限、分享連結、移交、一起改、一起記成功率、離線副本', () => {
		render(Guide);
		const toc = screen.getByRole('navigation', { name: '目錄' });
		const link = [...toc.querySelectorAll('a')].find((a) => a.textContent === '4.13 雲端：登入、分享、一起改');
		expect(link?.getAttribute('href')).toBe('#cloud');
		const section = document.getElementById('cloud')!;
		const part = (h4: string) => {
			const head = [...section.querySelectorAll('h4')].find((h) => h.id === h4);
			expect(head, h4).toBeTruthy();
			let text = '';
			for (let el = head!.nextElementSibling; el && el.tagName !== 'H4'; el = el.nextElementSibling) text += el.textContent;
			return text;
		};
		const has = (h4: string, words: string[]) => {
			const text = part(h4);
			for (const w of words) expect(text, `${h4}：${w}`).toContain(w);
		};
		has('登入和帳號', ['登入', '管理員', '邀請', '設密碼', '30 天', '忘記密碼', '我的帳號', '登出這台裝置', '不登入也能用']);
		has('雲端流程和本機流程', ['雲端流程', '本機流程', '我的流程', '分享給我的', '這台裝置', '存在', '✓ 已存', '沒有存檔']);
		has('傳上雲端', ['☁ 傳上雲端', '草稿', '60 MB', '兩支']);
		has('下載成流程檔', ['「選單」的「下載成流程檔」', '流程檔', '擁有者', '編輯者', '不帶']);
		has('分享和權限', ['分享', '擁有者', '編輯者', '記錄者', '檢視者', '收回', '離開這支流程', '刪掉這支流程', '這個 email 還沒有帳號']);
		has('分享連結', ['分享連結', '不用登入', '看不到練習頁', '換一條新的']);
		has('移交', ['移交', '設為擁有者（移交）', '編輯者', '不用接受', '管理員']);
		has('一起改', ['同時', '退回', '剛改了同一個地方', '復原', '後來改過，這步不能復原', '斷線了・連上才能改', '連上了。', '沒送到', '誰開著']);
		has('一起記成功率', ['加入，記別的組', '我記哪幾組', '拿著', '存這次全上（你記的 N 欄）', '已經記了這次全上', '沒傳', '現在再試', '加到主畫面', '先不要登出', '刪掉我的上一次']);
		has('離線副本', ['離線副本', '5 支', '離線可開', '⚠ 沒有網路', '登出', '草稿']);
	});

	it('說明跟畫面一樣：練習時可以控制播放、場上的人按空白鍵是播放、拍點格子一直有環節列', () => {
		render(Guide);
		const row = (word: string) =>
			[...document.querySelectorAll('#words tr')].find((tr) => tr.querySelector('td b')?.textContent === word)!.textContent!;
		expect(row('上方列')).toContain('練習時播放區保留播放鍵和目前位置，重複播放時也看得到第幾次');
		expect(row('拍點格子')).toContain('環節列');
		const keys = document.getElementById('keys')!.textContent!;
		expect(keys).toContain('Tab 停到場上的人，再按 Enter');
		expect(keys).not.toContain('Enter／空白鍵');
		expect(keys).toContain('場上的人');
		expect(document.getElementById('practice')!.textContent).not.toContain('拍點格子多一條「環節」');
	});

	it('拍點那一節跟格子一樣（#427）：自己打的字有拍點用到才是按鈕、小窗裡 ← → 移選取、點拍點看全文、字往右邊空格寫', () => {
		render(Guide);
		const text = document.getElementById('cues')!.textContent!;
		expect(text).not.toContain('下次直接按');
		expect(text).toContain('還有拍點用到的字才是按鈕');
		expect(text).toContain('焦點在拍點小窗的按鈕上也一樣');
		expect(text).toContain('小窗上面寫出全文');
		expect(text).toContain('右邊空著');
		expect(document.getElementById('keys')!.textContent).toContain('（在拍點格子、拍點小窗的按鈕上）');
	});

	it('試跑的勾選框重新整理後還在', async () => {
		localStorage.clear();
		const first = render(Guide);
		const boxes = () => [...document.querySelectorAll<HTMLInputElement>('#cold-read input[type=checkbox]')];
		await fireEvent.click(boxes()[0]);
		await fireEvent.click(boxes()[2]);
		first.unmount();

		render(Guide);
		await tick();
		expect(boxes().map((b) => b.checked).slice(0, 4)).toEqual([true, false, true, false]);

		await fireEvent.click(boxes()[0]);
		expect(boxes()[0].checked).toBe(false);
		localStorage.clear();
	});

	it('「組」只用在成功率：動作是一群隊員，複製人照新的選項文字', () => {
		render(Guide);
		const text = document.body.textContent!;
		expect(text).not.toContain('一組隊員');
		expect(text).not.toContain('整組帶進來');
		expect(text).toContain('從別的動作複製人（連任務角色和組）…');
	});

	describe('從編輯器打開（網址有 ?from=editor）', () => {
		afterEach(() => {
			history.replaceState(null, '', '/');
			vi.restoreAllMocks();
			vi.useRealTimers();
		});

		it('左上的大標題是關掉這個分頁；關不掉就寫怎麼回編輯器', async () => {
			history.replaceState(null, '', '/guide?from=editor');
			vi.useFakeTimers();
			const close = vi.spyOn(window, 'close').mockImplementation(() => {});
			render(Guide);
			await tick();
			const back = screen.getByRole('button', { name: '關掉這個分頁，回到編輯器' });
			await fireEvent.click(back);
			expect(close).toHaveBeenCalled();
			await vi.advanceTimersByTimeAsync(500);
			expect(screen.getByRole('status').textContent).toContain('關不掉這個分頁');
		});

		it('App 裡沒有分頁（說明開在同一個畫面）：大標題是回編輯器的連結，不叫關分頁、不寫「關掉分頁」', async () => {
			history.replaceState(null, '', '/guide?from=editor');
			fakeHost({ shell: fakeShell() });
			const close = vi.spyOn(window, 'close').mockImplementation(() => {});
			render(Guide);
			await tick();
			expect(screen.queryByRole('button', { name: '關掉這個分頁，回到編輯器' })).toBeNull();
			expect(screen.getByRole('link', { name: '競技啦啦隊流程編輯器' }).getAttribute('href')).toBe('/');
			expect(close).not.toHaveBeenCalled();
			expect(document.querySelector('.head')!.textContent).not.toContain('分頁');
			expect(document.querySelector('.head-hint-short')?.textContent).toBe('點左上回編輯器');
		});

		it('不是從編輯器打開：大標題照舊是連到編輯器的連結', async () => {
			render(Guide);
			await tick();
			expect(screen.queryByRole('button', { name: '關掉這個分頁，回到編輯器' })).toBeNull();
			expect(screen.getByRole('link', { name: '競技啦啦隊流程編輯器' })).toBeTruthy();
		});
	});

	it('窄螢幕也有短提示，和一顆「回目錄」連到目錄', () => {
		render(Guide);
		expect(document.querySelector('.head-hint-short')?.textContent).toBe('關掉分頁回編輯器');
		const top = screen.getByRole('link', { name: '回目錄' });
		expect(document.getElementById(top.getAttribute('href')!.slice(1))).toBe(screen.getByRole('navigation', { name: '目錄' }));
	});
});

describe('第 5 批：說明跟現在的畫面一樣（#232）', () => {
	/** 第 5 章第 n 步（從 1 數）的整段字。 */
	const trialStep = (n: number) => document.querySelectorAll('#cold-read ol.trial > li')[n - 1].textContent!;

	it('八拍表的寫法跟現在一樣：時間寫「八拍-拍 到 八拍-拍・幾拍」，不再寫「第幾拍開始」「3 的 &」（T01）', () => {
		render(Guide);
		const text = document.body.textContent!;
		for (const old of ['第幾拍開始', '的 &」']) expect(text, old).not.toContain(old);
		const sheet = document.getElementById('八拍表')!.parentElement!.textContent!;
		expect(sheet).toContain('「4-1 到 4-8・8 拍」');
		expect(sheet).toContain('「站位 2 開場・3-1（2-1 出發）」');
		const step = trialStep(13);
		expect(step).toContain('技巧·Lib：全隊 3 人：阿明（主底）、阿強（側底）」');
		expect(step).toContain('「站位 2・2-1（1-1 出發）」');
		expect(step).toContain('↳ Lib 繼續');
	});

	it('第 5 章：加完動作播放頭在動作結束（5-1），要點回 4 才看得到黃框；挪站位不說小圖變窄（T02、T03）', () => {
		render(Guide);
		const add = trialStep(11);
		expect(add).toContain('目前位置寫「音樂 1 5-1」');
		const back = add.indexOf('點八拍尺上的「4」');
		expect(back).toBeGreaterThan(-1);
		expect(add.indexOf('黃框')).toBeGreaterThan(back);
		expect(trialStep(10)).not.toContain('變窄');
	});

	it('有 iPhone、LINE 怎麼開流程檔和另存新檔，目錄連得到（T18）', () => {
		render(Guide);
		const toc = screen.getByRole('navigation', { name: '目錄' });
		const label = (id: string) => toc.querySelector(`a[href="#${id}"]`)?.textContent;
		expect(label('手機開流程檔')).toBe('用 iPhone 開 LINE 傳來的流程檔');
		expect(label('另存新檔')).toBe('另存新檔（留一份舊的）');
		const phone = document.getElementById('手機開流程檔')!.parentElement!.textContent!;
		for (const words of ['LINE', '儲存到「檔案」', '開啟流程檔', '不要解壓縮']) expect(phone, words).toContain(words);
		const saveAs = document.getElementById('另存新檔')!.nextElementSibling!.textContent!;
		expect(saveAs).toContain('沒有「另存新檔」');
	});

	it('第 4 章每一節開頭有小節目錄，連到這一節的每個小標題（T18）', async () => {
		render(Guide);
		await tick();
		for (const section of document.querySelectorAll('#features ~ section')) {
			const heads = [...section.querySelectorAll('h4')];
			if (heads.length < 2) continue;
			const nav = section.querySelector('nav.mini-toc');
			expect(nav, section.id).not.toBeNull();
			expect(nav!.getAttribute('aria-label')).toBe(`${section.querySelector('h3')!.textContent} 的小節`);
			const links = [...nav!.querySelectorAll('a')];
			expect(links.map((a) => decodeURIComponent(a.hash.slice(1)))).toEqual(heads.map((h) => h.id));
			expect(links.map((a) => a.textContent)).toEqual(heads.map((h) => h.textContent));
		}
	});

	it('段落不要太密：一段（換行分開的也算一段）最多 250 個字（T18）', () => {
		render(Guide);
		const blocks = [...document.querySelectorAll('main p, main li, main td')].filter((e) => !e.querySelector('p, li, ul, ol'));
		for (const el of blocks) {
			for (const piece of el.innerHTML.split(/<br\s*\/?>/)) {
				const text = piece.replace(/<[^>]*>/g, '').replace(/&[a-z]+;/g, '&').replace(/\s+/g, '');
				expect(text.length, text.slice(0, 40)).toBeLessThanOrEqual(250);
			}
		}
	});

	it('寫到這次的新功能和新版面', () => {
		render(Guide);
		const text = document.body.textContent!;
		for (const words of [
			'看的版面', '裁短', '「復原」', '選人工具列', '鏡像', '排成一橫排', '排成一直排', '平均分開', '跟第 [_] 張一樣',
			'⌘C', '⌘V', '只改這張', '撞位 N・走太快 N・很喘 N', '格的號碼', '✋', '「⋯」裡的「回開頭」', '「‹」「›」', '拿掉音樂', '右鍵'
		]) {
			expect(text, words).toContain(words);
		}
		const tools = document.getElementById('選人工具列')!.parentElement!.textContent!;
		for (const words of ['選 1 人以上', '選 2 人以上', '選 3 人以上', '右鍵', '往後帶', '復原的一步', '自動帶入']) {
			expect(tools, words).toContain(words);
		}
		expect([...document.querySelectorAll('img')].some((img) => img.alt.includes('選人工具列'))).toBe(true);
	});

	it('名詞表有鏡像、對齊、平均分開、裁短，意思跟 GLOSSARY 一樣', () => {
		render(Guide);
		const row = (word: string) =>
			[...document.querySelectorAll('#words tr')].find((tr) => tr.querySelector('td b')?.textContent === word)?.textContent ?? '';
		expect(row('鏡像')).toContain('左右照正面看的方向對調，前後位置不變');
		expect(row('對齊')).toContain('一橫排（前後位置一樣）或一直排（左右位置一樣）');
		expect(row('平均分開')).toContain('兩端的人不動，中間的人照順序排在兩端之間，間隔都一樣');
		expect(row('裁短')).toContain('整個動作都在段外時才刪掉');
	});

	it('「跟第 [_] 張一樣」有一句說明（T15）', () => {
		render(Guide);
		const tools = document.getElementById('選人工具列')!.parentElement!.textContent!;
		expect(tools).toContain('「跟第 [_] 張一樣」：把選到的人放回第幾張站位裡他們站的位置');
	});

	it('快捷鍵表列出全部快捷鍵：站位 ⌘C／⌘V、按住 H、Alt（Mac：Option）＋拖、右鍵；Alt 寫得讓 Mac 看得懂（T17）', () => {
		render(Guide);
		const keys = document.getElementById('keys')!.textContent!;
		for (const words of ['⌘C', '⌘V', '選了站位小圖', '按住 H', 'Alt（Mac：Option）＋拖場上的人', 'Alt（Mac：Option）＋點八拍尺', '右鍵', '「跟第 [_] 張一樣」的框裡']) {
			expect(keys, words).toContain(words);
		}
		const text = document.body.textContent!;
		expect(text).not.toContain('Option（Windows：Alt）');
		expect(text).not.toMatch(/(?<!Ctrl\+)(?<!（)Alt(?!（Mac：Option）)/);
	});
});

describe('上方列：永遠一行，不常按的五樣在「選單」裡（#281）', () => {
	it('沒有句子還說開啟、新建、輸出影片、流程設定、使用說明在上方列外面', () => {
		render(Guide);
		const text = document.querySelector('main')!.textContent!;
		for (const name of ['開啟', '開啟流程檔', '新建', '輸出影片', '流程設定', '使用說明']) {
			expect(text, name).not.toMatch(new RegExp(`上方列(的|右邊的?|左邊的?)?「${name}」`));
		}
	});

	it('開檔、新建、流程設定、輸出影片的步驟都寫在「選單」裡', () => {
		render(Guide);
		const section = (id: string) => document.getElementById(id)!.textContent!;
		expect(section('start')).toContain('「選單」的「新建」');
		expect(section('start')).toContain('「選單」的「開啟流程檔」');
		expect(section('settings')).toContain('「選單」的「流程設定」');
		expect(section('save')).toContain('「選單」的「輸出影片」');
		expect(section('cold-read')).toContain('「選單」的「開啟流程檔」');
	});

	it('「畫面上的名稱」的上方列和圖：左邊選單、流程名字、編排｜練習，中間播放區，右邊編輯｜檢視、復原、重做、八拍表、存檔', () => {
		render(Guide);
		const row = (word: string) =>
			[...document.querySelectorAll('#words tr')].find((tr) => tr.querySelector('td b')?.textContent === word)!.textContent!;
		const top = row('上方列');
		expect(top).toContain('左邊是「選單」、流程名字、「編排」「練習」切換');
		expect(top).toContain('右邊是「編輯｜檢視」切換、「復原」「重做」「八拍表」「存檔」');
		expect(row('選單')).toContain('「開啟流程檔」「新建」「回首頁」「輸出影片」「流程設定」「名詞對照表」「使用說明」');
		const map = [...document.querySelectorAll('img')].find((img) => img.alt.startsWith('編輯畫面的四個區域'))!;
		for (const words of ['選單', '流程名字', '編排｜練習', '播放區', '編輯｜檢視', '復原', '重做', '八拍表', '存檔']) {
			expect(map.alt, words).toContain(words);
		}
		expect(map.alt).not.toContain('使用說明');
	});

	it('沒有句子還說電腦的上方列會變兩行、播放區換到第二行', () => {
		render(Guide);
		const text = document.querySelector('main')!.textContent!;
		expect(text).not.toContain('第二行');
		expect(text).toContain('上方列永遠一行');
	});
});

describe('環節：金字塔的環節可以佔同樣的拍', () => {
	const words = () => {
		const row = (word: string) =>
			[...document.querySelectorAll('#words tr')].find((tr) => tr.querySelector('td b')?.textContent === word)!.textContent!;
		return { phase: row('環節'), attempt: row('一次') };
	};
	/** 從小標題到下一個小標題之間的字。 */
	const part = (id: string) => {
		let text = '';
		for (let el = document.getElementById(id)!.nextElementSibling; el && el.tagName !== 'H4'; el = el.nextElementSibling) text += el.textContent;
		return text;
	};

	it('名詞對照表的「環節」「一次」跟詞彙表一樣', () => {
		render(Guide);
		const { phase, attempt } = words();
		expect(phase).toContain('金字塔的環節可以佔同樣的拍，例如第一個三層停在中段時，第二個三層還在上法，其他大類的環節不佔同樣的拍');
		expect(phase).toContain('金字塔有環節佔同樣的拍時，要先分開才能換到技巧、拋投、騰翻、跳躍');
		expect(phase).toContain('同一個動作裡，每一組記的環節都一樣');
		expect(attempt).toContain('中途失敗，失敗的環節做完之後才開始的環節空著；金字塔裡跟失敗的環節佔同樣拍的環節是同時在做的，還可以打記號，沒打就空著');
		expect(attempt).toContain('口號段不數拍，失敗的環節後面的都空著');
		expect(attempt).not.toContain('中途失敗，後面的環節空著');
	});

	it('環節那一段：可以佔同樣的拍、怎麼標、疊著的往下多一排、點哪條改哪條清哪條、別的大類不行、換大類要先分開', () => {
		render(Guide);
		const text = part('環節');
		for (const words of [
			'金字塔的環節可以佔同樣的拍', '第一個三層停在中段', '第二個三層還在上法', '不會切到別的環節',
			'往下多一排', '點哪一條就改哪一條', '只清那一條', '排前面的那個',
			'技巧、拋投、騰翻、跳躍的環節不能佔同樣的拍', '有環節佔同樣的拍，先分開才能換成技巧'
		]) {
			expect(text, words).toContain(words);
		}
		// 環節佔的是「拍」，不叫拍點
		expect(text).not.toMatch(/環節(佔|標|的)的?拍點/);
		const shot = [...document.querySelectorAll<HTMLImageElement>('#practice img')].find((img) => img.alt.includes('佔同樣的拍'));
		expect(shot?.alt).toContain('兩排');
		// 圖跟截圖一樣：點的是中段 第二個那一條（跟中段 第一個都佔 7-1 到 7-4）
		expect(shot?.alt).toContain('點了中段 第二個');
		expect(shot?.closest('figure')?.textContent).toContain('點了中段「第二個」那一條');
	});

	it('練習那一段：打 ✗ 之後哪些空著、什麼時候先不自動存、「存這一次」在哪', () => {
		render(Guide);
		const text = document.getElementById('practice')!.textContent!;
		for (const words of [
			'做完之後才開始的環節', '同時在做', '沒按就空著',
			'還有同時在做的環節沒打。打完會自動存，也可以按「存這一次」',
			'全上的一次每個環節都要有記號（✗ 做完之後才開始的、跟 ✗ 佔同樣拍的不用）'
		]) {
			expect(text, words).toContain(words);
		}
		for (const old of ['後面環節的按鈕變灰', '它後面的環節就空著', '（✗ 後面的不用）', '中途失敗之後的', '按到 ✗ 也馬上存，後面的環節空著']) {
			expect(text, old).not.toContain(old);
		}
	});
});

describe('App 的做法（#398）', () => {
	const appText = () => [...document.querySelectorAll('main .app')].map((el) => el.textContent ?? '');

	it('在 App 裡：每一節旁邊有「App 裡：…」，寫各存各的、各登各的、草稿搬家、刪掉 App、換手機、列印的「分享」、沒有輸出影片', () => {
		fakeHost({ shell: fakeShell() });
		render(Guide);
		const all = appText();
		expect(all.length).toBeGreaterThan(0);
		for (const t of all) expect(t.trim().startsWith('App 裡：'), t.slice(0, 20)).toBe(true);
		const near = (id: string) => {
			const head = document.getElementById(id)!;
			let text = '';
			for (let el = head.nextElementSibling; el && !/^H[234]$/.test(el.tagName); el = el.nextElementSibling) text += el.textContent;
			return text;
		};
		const text = all.join('\n');
		for (const w of ['各存各的、各登各的', '先存成流程檔', '刪掉 App', 'App Store 更新']) expect(text, w).toContain(w);
		expect(text, '文字大小：真機試過字沒變大（#397）').not.toContain('文字大小');
		expect(near('開啟流程檔'), '「檔案」點 .cheer').toMatch(/App 裡：.*「檔案」App.*\.cheer/);
		expect(near('存檔'), '存回原本的檔').toMatch(/App 裡：.*存回那個檔.*問存到哪/);
		expect(near('另存新檔'), '先複製一份').toMatch(/App 裡：.*複製一份/);
		expect(near('傳給隊員'), '傳給別人').toContain('「選單」的「傳給別人」');
		expect(near('延遲校正'), '每個喇叭').toMatch(/App 裡：.*每個喇叭各記一個/);
		expect(near('手機開流程檔'), '分享選單').toMatch(/App 裡：.*「流程編輯器」.*第一排/);
		expect(near('最近的流程'), '刪掉 App').toContain('刪掉 App，裡面的草稿就沒了');
		expect(near('八拍表'), '分享').toContain('在列印畫面按「分享」');
		expect(near('輸出影片'), '沒有輸出影片').toMatch(/App 裡：.*沒有「輸出影片」/);
		expect(near('登入和帳號'), '各登各的').toContain('各登各的');
		expect(near('雲端流程和本機流程'), '各存各的').toContain('各存各的、各登各的');
		expect(near('一起記成功率'), '不用加').toContain('不用加到主畫面');
		expect(near('一起記成功率'), '換手機').toContain('換手機前');
	});

	it('網頁版：上架後（#402）也看得到「App 裡：…」，第 1 章有 App Store 的連結；「加到主畫面」那段標「網頁版」', () => {
		render(Guide);
		expect(appText().length).toBeGreaterThan(0);
		const first = document.querySelector('main li.app')!;
		const store = [...first.querySelectorAll('a')].find((a) => a.textContent === 'App Store')!;
		expect(store.getAttribute('href')).toBe('https://apps.apple.com/tw/app/id6838406228');
		expect(first.textContent).toMatch(/只上台灣.*iOS／iPadOS 18\.4 以上/);
		const item = [...document.querySelectorAll('#cloud li')].find((li) => li.textContent?.includes('加到主畫面'))!;
		expect(item.textContent).toContain('網頁版');
	});

	it('在 App 裡段落也不要太密、交叉引用都連得到', () => {
		fakeHost({ shell: fakeShell() });
		render(Guide);
		for (const el of document.querySelectorAll('main .app')) {
			expect(el.textContent!.replace(/\s+/g, '').length).toBeLessThanOrEqual(250);
			for (const a of el.querySelectorAll('a[href^="#"]')) expect(document.getElementById(decodeURIComponent(a.getAttribute('href')!.slice(1)))).not.toBeNull();
		}
	});
});

describe('使用說明改正（#440）', () => {
	/** 4.11 快捷鍵表：每一列的 [按鍵, 做什麼]。 */
	const keyRows = () =>
		[...document.querySelectorAll('#keys tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent!.trim()));
	const keyRow = (keys: string) => keyRows().find(([k]) => k === keys);

	it('4.11 快捷鍵表跟鍵盤做的一樣：空白鍵在前、Shift＋← → 跳八拍的 1、/ 找書籤、選了好幾個人方向鍵移整組、選單 ↑ ↓（B33）', () => {
		render(Guide);
		const rows = keyRows();
		expect(rows[0][0]).toBe('空白鍵');
		expect(rows[1][0]).toBe('Shift＋空白鍵');
		const arrows = keyRow('← →（Shift＋← →）')![1];
		expect(arrows).toContain('Shift＋← → 跳到上一個、下一個八拍的 1');
		expect(arrows).not.toContain('（一個八拍）');
		expect(arrows).toContain('場上選了 2 個人以上時，方向鍵（↑ ↓ ← →）移這整組');
		expect(keyRow('/')?.[1]).toContain('找書籤');
		expect(keyRow('↑ ↓（在「選單」「⋯」小窗裡）')?.[1]).toContain('換項');
		// 勾選框（「⋯」小窗裡的、上方列的節拍器）空白鍵都是勾；勾選框不吃 Enter
		const where = document.querySelector('#keys .where')!.textContent!;
		expect(where).toContain('「⋯」小窗裡的勾選框和上方列的節拍器都一樣');
		expect(where).not.toContain('跟 Enter 一樣');
		// Tab 停到的人：照名單號碼走、外圈是虛線；滑鼠點一下只選他
		const tabRow = rows.find(([k]) => k.startsWith('Tab 停到場上的人'))![1];
		expect(tabRow).toContain('照名單號碼');
		expect(tabRow).toContain('虛線');
		expect(tabRow).toContain('用滑鼠點的人只是選到');
	});

	it('位置、順序跟畫面一樣：站位時間在左邊欄上面的「現在站位」卡片裡，流程設定是名字、場地、規則警告、標記、自訂任務角色（U49）', () => {
		render(Guide);
		const step10 = document.querySelectorAll('#cold-read ol.trial > li')[9].textContent!;
		expect(step10).toContain('左邊欄上面「現在站位」卡片裡的「站位時間」框');
		expect(step10).not.toContain('靠下面');
		const items = [...document.querySelectorAll('#settings > ul > li > b:first-child')].map((b) => b.textContent);
		expect(items).toEqual(['流程名字：', '場地（調整場地）：', '規則警告（只提醒，不擋）：', '標記：', '自訂任務角色：']);
	});

	it('「自己考一下」的題目列沒有連結，點哪裡都是展開答案；節號連結在答案裡（U56）', () => {
		render(Guide);
		const quiz = [...document.querySelectorAll('.quiz details')];
		expect(quiz.length).toBe(6);
		for (const d of quiz) {
			expect(d.querySelector('summary a'), d.querySelector('summary')!.textContent!).toBeNull();
			expect(d.querySelector('summary ~ * a[href^="#"]'), d.querySelector('summary')!.textContent!).not.toBeNull();
		}
		expect(document.querySelector('.quiz')!.previousElementSibling!.textContent).not.toContain('括號');
	});

	it('看不到寫給維護者的冷讀測試段落（U57）', () => {
		render(Guide);
		expect(document.body.textContent).not.toContain('冷讀');
		expect(document.body.textContent).not.toContain('維護');
	});

	it('左邊目錄只列章和節，常被問到的小節另外列一區（U59）', () => {
		render(Guide);
		const toc = screen.getByRole('navigation', { name: '目錄' });
		const main = [...toc.querySelectorAll('ol.chapters a')].map((a) => a.textContent!);
		expect(main.length).toBe(18);
		for (const label of main) expect(label, label).toMatch(/^[1-5](\.[0-9]+)? /);
		const faq = screen.getByRole('list', { name: '常被問到' });
		expect(toc.contains(faq)).toBe(true);
		expect([...faq.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['#另存新檔', '#手機開流程檔']);
	});
});
