// 自動產生專案資料夾最上層的「AI說明.md」：給 AI（Claude、GPT 等）看的說明書
import { Card, CardSectionId, Schemas } from './model';
import { FILES_SECTION, getCardSections, sectionMeta } from './sections';

export const AI_GUIDE_NAME = 'AI說明.md';

const fieldOf = (card: Card, key: string) => card.fields.find((f) => f.key === key)?.value.trim() ?? '';

export function buildAiGuide(projectName: string, cards: Record<CardSectionId, Card[]>, schemas: Schemas): string {
  const out: string[] = [];
  const line = (s = '') => out.push(s);
  line(`# ${projectName}：給 AI 的說明`);
  line();
  line('> 由 VN Script Editor 自動產生（指令或欄位設定有變就會重寫），請不要手動修改。修改這個專案前請先讀完；編輯器開著時，外面改的檔案會即時顯示在編輯器裡。');
  line();
  line('## 資料夾結構');
  line();
  line('| 位置 | 內容 |');
  line('|---|---|');
  line('| `劇本/**/*.vns` | 劇本（純文字），子資料夾可以自由建立 |');
  for (const s of getCardSections()) line(`| \`${s.dir}/**/*.md\` | ${s.title}的設定卡，一張卡一個檔案 |`);
  line('| `圖片/` | 卡片的圖片欄位和詳細內容裡用到的圖（編輯器貼上或選圖時自動放進來） |');
  line('| `project.json` | 專案設定（欄位設定 `schemas`、自訂區塊 `sections`、左側清單順序 `order`、「本場」固定的卡 `scenes`），一般不需要改 |');
  line();
  line('- 所有檔案都是 UTF-8；以 `.` 開頭的資料夾（例如 `.git`）會被忽略。');
  line();
  line('## 劇本語法（.vns）');
  line();
  line('- 一般的一行就是對白或旁白，照原樣顯示。');
  line('- **指令**：行首是指令的開頭符號（看「目前的指令」裡的寫法，例如 `@`），`@指令名稱 參數1 參數2 …`，參數用空白分開（前面可以有空白），自己一行。');
  line('- **標籤**（ink 的 tag）：`#` 開頭，跟著台詞一起出去。寫在台詞後面，例如 `早安。 #speaker 桃花 #face smile`（一個 `#` 一個標籤），也可以自己一行寫在台詞上面。台詞裡不要出現沒定義過的 `#`（會被當成標籤）。');
  line('- 能用的指令和標籤列在下面「目前的指令」。');
  line('- `//` 到行尾是**註解**，不會輸出；指令後面也可以接註解，例如 `@fade in 3 // 慢一點`。');
  line('- `= 大標題`、`== 中標題`、`=== 小標題`（`=` 後面要有空格）：分段用的標題，編輯器右邊的大綱會列出來，**不會輸出**。前面加 `//` 是註解掉的標題，例如 `//= 草稿`。');
  line('- `{本文|讀音}`：**標音**，讀音會顯示在本文上方，例如 `{漢字|かんじ}`、`{秘儀|アルカナ}`。本文和讀音裡不能有 `{`、`}`、`|`。設定卡的詳細內容也用同一種寫法。');
  line('- `\\名稱\\`：**標記設定卡**，例如 `\\桃花\\：早安。`、`拿出\\灯守名片\\`。名稱要是某張設定卡的名稱，或設成指令參數的欄位內容；編輯器裡會顯示成那個區塊顏色的方塊（看不到 `\\`），Ctrl＋點可以打開那張卡。不是設定過的名稱就照原樣當文字。註解和指令行裡不用。');
  line('- 編輯器會檢查指令：沒有這種寫法、參數不在選項裡、類型不對、多填或少填參數，都會標成錯誤。');
  line();
  line('## 設定卡格式（.md）');
  line();
  line('開頭是 YAML（`---` 包起來），後面是 Markdown 的「詳細內容」：');
  line();
  line('```markdown');
  line('---');
  line('name: 小明');
  line('fields:');
  line('  - key: 年齡');
  line("    value: '17'");
  line('  - key: 個性');
  line('    value: |-');
  line('      開朗');
  line('      有點迷糊');
  line('    collapsed: true');
  line('---');
  line();
  line('# 大標題');
  line('這裡是詳細內容（Markdown：# ## ### 標題、條列、編號、粗體）。');
  line('```');
  line();
  line('- 詳細內容還能用：`[[卡片名稱]]` 連到另一張卡（名稱要和卡片完全相同）、`==螢光==`、`[文字](https://…)` 網址、`| 欄 | 欄 |` 表格（第一列是標題列，格子裡只寫單行文字）。');
  line('- `name`：卡片名稱。**檔名要等於名稱**（`\\ / : * ? " < > |` 換成 `_`），例如名稱 `#fade` 的檔名是 `#fade.md`。');
  line('- `fields`：條列欄位，照順序排；`value` 多行時用 `|-`，一開頭就換行的值在側邊欄會整段顯示在欄位名稱下面。`collapsed: true` = 側邊欄只顯示欄位名稱（可省略）。');
  line('- 同一個資料夾裡的卡片名稱不能重複。');
  line('- 子卡片：和卡片同一層、名稱跟卡片檔名一樣的資料夾，裡面的卡就是那張卡的子卡片（例如 `桃花家.md` 和 `桃花家/桃花房間.md`）。卡片改名時，這個資料夾也要一起改名。');
  line();
  const memorySections = getCardSections().filter((d) => d.memory);
  if (memorySections.length > 0) {
    line('## 記憶（' + memorySections.map((d) => d.title).join('、') + '）');
    line();
    line('這些區塊的卡片可以有 `memories`：這張卡（例如角色）記得的事。**清單順序就是時間順序**，新的記憶接在後面，插在中間要照劇情先後。');
    line();
    line('```yaml');
    line('memories:');
    line("  - time: '4/12'");
    line('    target: 小明');
    line('    kind: 事件');
    line('    text: 在咖啡廳第一次見面');
    line('    source: 第一章/序章.vns');
    line("  - time: '4/12'");
    line('    target: 小明');
    line('    kind: 稱呼');
    line('    text: 「那個店員」');
    line('    source: 第一章/序章.vns');
    line('```');
    line();
    line('- `kind`：`事件`（發生過的事）、`稱呼`（從這時候起怎麼叫對方）、`印象`（從這時候起對對方的看法）。稱呼和印象改變時新增一筆，不要改舊的。');
    line('- `target`：對象的卡片名稱（可省略）。`time`：故事裡的日期，格式隨意（可省略）。');
    line(`- \`source\`：出處，劇本相對於 \`${FILES_SECTION.dir}/\` 的路徑（可省略）。`);
    line('- 記憶是單向的：A 卡上記的是 A 的記憶，B 怎麼看 A 要記在 B 卡上。');
    line();
  }
  line('## 各區塊的固定欄位');
  line();
  line('每張卡都一定要有這些欄位（新卡片照這個順序，之後每張卡可以自己排）。標「指令參數」的，內容（或卡片名稱）可以填進指令的 `[參數]`。');
  line('標「分類」的欄位在編輯器裡分頁顯示，只是看的方式，卡片檔案裡照樣寫在 `fields` 清單裡，不用另外標分類。');
  line('標「圖片」或有 `type: image` 的欄位，`value` 是圖檔相對於專案資料夾的路徑（例如 `圖片/立繪.png`），或寫成 `[[資源名稱]]` 連到「資源/」裡的圖（例如 `[[立繪_saki_normal]]`，名稱 = 資源/ 底下的路徑用 _ 接起來、去掉副檔名），沒有圖就留空；詳細內容裡的圖片寫成 `![](圖片/x.png)`，調過寬度的寫成 `<img src="圖片/x.png" width="400">`。');
  line('標「卡片」的欄位連到別的卡片，`value` 寫成 `[[卡片名稱]]`，好幾張用頓號隔開（例如 `[[紗季]]、[[苓]]`），名稱要跟那張卡的名稱一字不差；標了「從某區塊選」的只能填那個區塊的卡。');
  line();
  for (const s of getCardSections().map((d) => d.id)) {
    const schema = schemas[s] ?? { fields: [] };
    const items = [
      ...(schema.nameParam
        ? [
            schema.nameValue
              ? `名稱（指令參數 \`[${schema.nameParam}]\`，但劇本裡要寫那張卡的「${schema.nameValue}」欄位的值，不是名稱）`
              : `名稱（指令參數 \`[${schema.nameParam}]\`）`,
          ]
        : []),
      ...schema.fields.map((f) => {
        const notes = [
          f.group ? `分類「${f.group}」` : '',
          f.type === 'image' ? '圖片' : '',
          f.type === 'card' ? (f.cards ? `卡片，從「${sectionMeta(f.cards).title}」選` : '卡片') : '',
          f.collapsed ? '新卡片預設摺疊' : '',
          f.param ? `指令參數 \`[${f.param}]\`` : '',
        ].filter(Boolean);
        return notes.length > 0 ? `${f.key}（${notes.join('，')}）` : f.key;
      }),
    ];
    line(`- **${sectionMeta(s).title}**：${items.length > 0 ? items.join('、') : '（沒有規定）'}`);
  }
  line();
  line('## 指令卡的寫法');
  line();
  line('- 開頭符號照用法寫的：`#` 開頭是標籤，其他符號（例如 `@`）開頭是指令；字母、中文開頭的不算。');
  line('- 卡片名稱就是指令格式，例如 `#name [名字]`，「說明」欄位寫這個指令做什麼；同一個指令有好幾種寫法時，名稱寫 `#fade`，在「用法」欄位一行寫一種：');
  line('  ```');
  line('  #fade in：淡入 [time:int?：漸變時間]');
  line('  #fade out：淡出 [time:int?：漸變時間]');
  line('  #fade default [color] [time:int=0] ：淡到指定顏色');
  line('  ```');
  line('- 說明的寫法：字後面緊接冒號（`in：淡入`）是那個字的說明；`[ ]` 裡冒號後面（`[time:int?：漸變時間]`）是參數說明；冒號前面有空格（` ：淡到指定顏色`）是整行用法的說明。補齊清單和行尾提示會顯示這些說明。');
  line('- 參數寫法：`[名字]` 從清單選；`[time:int]` 整數、`[x:float]` 小數、`[t:text]`（或 `[t:string]`）文字、`[b:bool]` 只能填 true 或 false、`[c:color]` 顏色（white、black、gray、red、orange、yellow、green、cyan、blue、purple、magenta、pink、brown、transparent，或色號 `#f80`、`#ff8800`、`#ff880080`；`#` 標籤裡的色號不寫 `#`，例如 `#tint ff8800`，因為 ink 會把 `#` 當成新標籤）；`[time:int=0]`、`[note?]` 可以不填；`in/out` 或 `in|out` 只能選其中一個；其他字照抄。');
  line('- 選項寫法 `< >`：放在參數後面，劇本裡可以不寫、順序不限、每個最多一次。`<nowait>` 是開關（寫了就有）；`<in:cut/fade>` 在劇本裡寫成 `in:cut` 或 `in:fade`；`<dur:float>` 寫成 `dur:1.5`（類型同 `[ ]`）；冒號後面不是類型、也沒有 / 的是說明，例如 `<nowait:不等演出結束>`；值或類型後面再一個冒號也是說明，例如 `<in:cut/fade:轉場方式>`；只有一個值可選時寫成 `<mode:fast/>`；`<face:[表情]>` 寫成 `face:微笑`，可以填的值跟 `[表情]` 一樣；`<[角色]>` 等於 `<角色:[角色]>`，寫成 `角色:saki`。');
  line('- 指令卡的「預覽」欄位：這個指令在劇本預覽裡的效果，一行一個：`背景 [背景]`、`CG [cg]`、`名字 [角色]`、`立繪 [face] 角色 [角色] 位置 [at]`（位置的參數填 left/center/right 或 左/中/右；一個角色只有一份立繪，同一個角色再下一次就是換表情或換位置）、`說話 [角色]`（說話的人原大原色，其他立繪縮小壓暗；同一位置站好幾人時說話的人在最前面）。[ ] 寫用法裡的參數名稱（選項 `<show:string>` 寫 `[show]`）；寫好幾個參數時用第一個有填的，例如 `名字 [show] [角色]`。背景、CG、立繪後面可以加 ``拿掉 [out]``：劇本裡寫了 out 選項（``out`` 或 ``out:fade``）就拿掉，例如 ``立繪 [face] 角色 [角色] 位置 [at] 拿掉 [out]``；值寫 none 也會拿掉。');
  line('- `[參數]` 可以選的值：指令卡上同名的欄位（一行一個選項，`in：淡入` 冒號後面是說明），沒有的話用上面「固定欄位」裡設成那個指令參數的內容。');
  line('- 指令卡上同名的欄位也可以寫資料夾路徑，例如「表情」欄位寫 `資源/角色/{角色}/{服裝}/表情`：值 = 那些資料夾裡的檔名（不含副檔名）；`{角色}` 換成同一行 `[角色]` 或 `角色`／`[角色]` 選項填的值，沒填 = 任何幾層資料夾；`*` 任何一層、`**` 任何幾層；路徑最後加 `/`（`資源/角色/{角色}/*/`）= 列資料夾名稱。找不到資料夾或裡面沒有檔案時不檢查。');  line();
  line('## 目前的指令');
  line();
  if (cards.commands.length === 0) {
    line('（還沒有指令）');
    line();
  }
  for (const card of cards.commands) {
    const usages = fieldOf(card, '用法').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const lines = usages.length === 0 || /\s/.test(card.name.trim()) ? [card.name.trim(), ...usages] : usages;
    line(`### ${card.name.trim() || '（未命名）'}`);
    const desc = fieldOf(card, '說明');
    if (desc) line(desc);
    line();
    for (const u of lines) line(`- \`${u}\``);
    for (const f of card.fields) {
      if (f.key === '用法' || f.key === '說明' || !f.value.trim()) continue;
      if (!lines.some((u) => u.includes(`[${f.key}`))) continue;
      const options = f.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      line(`- \`[${f.key}]\` 可以填：${options.map((o) => `\`${o}\``).join('、')}`);
    }
    line();
  }

  line('## 修改時要注意');
  line();
  line('- 只改需要改的地方，不要重新排版整個檔案。');
  line('- 新增設定卡時，放在對應區塊的資料夾，照上面的格式寫。');
  line('- 劇本裡用的指令要符合「目前的指令」的寫法；需要新的指令時，先在 `指令/` 新增一張指令卡。');
  line(`- 不要修改 \`${AI_GUIDE_NAME}\`（會被自動蓋掉）。`);
  line();
  return out.join('\n');
}
