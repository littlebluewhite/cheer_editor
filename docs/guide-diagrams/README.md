# 使用說明的圖

`src/routes/guide/+page.svelte` 用的六張圖。這裡是原始檔（JSON），`src/lib/guide/*.svg` 是產生出來的圖。
用 fireworks-tech-graph skill（Style 1 Flat Icon）產生，改圖就改 JSON 再重新產生，不要直接改 SVG。

| JSON | 種類（mode） | 在說明的哪裡 |
| --- | --- | --- |
| `time.json` | `flowchart` | 2 先認識幾個詞：時間怎麼算 |
| `screen-map.json` | `architecture` | 2.2 畫面上的名稱：編輯畫面的四個區域 |
| `workflow.json` | `flowchart` | 3 排一支流程的八步 |
| `walk.json` | `flowchart` | 4.5 站位：站位和走位 |
| `drag.json` | `flowchart` | 4.5 站位：拖人時改哪一張站位 |
| `files.json` | `data-flow` | 4.9 復原、存檔、分享、列印 |

```sh
F=~/.claude/skills/fireworks-tech-graph/scripts/fireworks.py
python3 "$F" render flowchart docs/guide-diagrams/time.json src/lib/guide/time.svg
python3 "$F" check src/lib/guide/time.svg
```

圖上的字跟說明一樣，只用 `GLOSSARY.md` 的詞和畫面上的字。

## 畫面截圖

說明裡另外有 16 張真的畫面截圖（`src/lib/guide/shots/*.webp`，紅框和號碼是拍的時候畫上去的）。
改了編輯器的畫面之後，重拍一次：

```sh
npm run guide:shots
```

腳本是 `scripts/guide-screenshots.mjs`：自己開 `vite dev` 和 headless Chrome，照第 5 章「新手試跑」點一次，邊做邊拍。
最後一張 `overlap.webp`（金字塔的環節佔同樣的拍）不在試跑裡：試跑只有技巧，拍完總表再回編排加一個金字塔來拍。
Chrome 不在 macOS 預設位置時，加 `CHROME=/path/to/chrome`。重拍後看一下圖，紅框有沒有框對地方。
號碼自己找地方放，放的地方不對時，在腳本那一格給位置（`{ x, y, dx, dy }`），還是被挪走就加 `fixed: true`。

## 冷讀測試（cold read test）

第 5 章「新手試跑」也拿來測說明本身：找一個沒看過這個編輯器的人，只給他使用說明這一頁，不在旁邊提示，請他照第 5 章做一次。
他停下來、問問題、或「你應該看到」對不上的地方，就是說明或畫面要改的地方。改完再找另一個沒看過的人測一次。
（原本寫在說明第 5 章最後，教練看了會疑惑，移到這裡，#440。）
