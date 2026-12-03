import { useEffect, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { useKeys } from '../hooks';

export type HelpTopic = 'shortcuts' | 'syntax' | 'about';

const SHORTCUTS: [string, string][] = [
  ['Ctrl+P', '快速開啟劇本或設定卡'],
  ['Ctrl+Shift+P', '指令面板（找所有功能）'],
  ['Ctrl+S', '存檔（目前的分頁）'],
  ['Ctrl+K S', '全部存檔（先按 Ctrl+K，再按 S）'],
  ['Ctrl+W', '關閉分頁'],
  ['Ctrl+O', '開啟專案資料夾'],
  ['Ctrl+Shift+N', '新視窗'],
  ['Ctrl+,', '設定'],
  ['Ctrl+B', '收起／打開左側欄'],
  ['Ctrl+Shift+M', '打開／收起問題面板'],
  ['Ctrl+Shift+F', '在整個專案中搜尋／取代'],
  ['Ctrl+\\', '向右分割'],
  ['Ctrl+K Ctrl+\\', '向下分割'],
  ['Ctrl+/', '劇本：加上／拿掉 // 註解'],
  ['Ctrl+Shift+R', '標音（選取的文字加上讀音；在標音上按是修改讀音）'],
  ['Ctrl+Shift+H', '詳細內容：螢光標記'],
  ['Ctrl+點一下', '詳細內容（編輯中）：打開網址連結或 [[卡片連結]]'],
  ['Ctrl+Space', '劇本：在指令行打開自動補齊（Notion 式編輯器）'],
  ['Ctrl+F／Ctrl+H', '劇本：尋找／取代（只有程式碼式編輯器）'],
  ['Ctrl+G', '劇本：跳到第幾行（只有程式碼式編輯器）'],
  ['F8', '劇本：跳到下一個錯誤（只有程式碼式編輯器）'],
  ['Alt+↑／↓', '劇本：上下搬移這一行（只有程式碼式編輯器）'],
  ['Ctrl+滑鼠滾輪', '劇本：放大／縮小文字'],
  ['F1', '劇本編輯器的指令面板（只有程式碼式編輯器）'],
  ['滑鼠中鍵', '在分頁上按：關閉分頁'],
];

const SYNTAX: [string, string][] = [
  ['小明：早安。', '一般的一行：對白或旁白，照原樣輸出'],
  ['@fade in 2', '行首是指令開頭（看指令卡用法寫的，例如 @）的是指令，自己一行；參數用空白分開。打開頭符號會自動列出可以用的指令'],
  ['早安。 #speaker 桃花', '# 是標籤（ink 的 tag），接在台詞後面跟著那一句出去，也可以自己一行。標籤顯示成灰字，打 # 會列出可以用的標籤和參數；台詞裡沒定義過的 #xxx 標成錯誤'],
  ['// 這裡之後要改', '// 到行尾是註解，不會輸出。Ctrl+/ 可以整行加上或拿掉'],
  ['= 第一章', '大標題；== 中標題、=== 小標題（= 後面要有空格）。只用來分段，右邊的大綱會列出來，不會輸出。前面加 // 就是註解掉的標題'],
  ['{漢字|かんじ}', '標音：讀音顯示在本文上方；設定卡的詳細內容也能用'],
  ['\\桃花\\：早安。', '劇本裡標記設定卡：\\ 中間是設定卡的名稱（或設成指令參數的欄位內容）就顯示成區塊顏色的方塊，Ctrl＋點打開那張卡、點一下換別的、雙擊改原文；打 \\ 會列出可以選的名稱。指令參數是設定卡名稱的也會變成同色方塊'],
  ['[[苓]]', '設定卡詳細內容：連到另一張卡，點一下打開它（編輯中要 Ctrl＋點，雙擊改連到哪張）；找不到的卡畫成紅色虛線；卡片改名會跟著改'],
  ['[[立繪_桃花_常服_一般]]', '設定卡詳細內容：寫資源的名稱會顯示成帶縮圖的顯示名稱，點一下開啟那個資源；圖片欄位也可以用「從資源選…」連到資源'],
  ['資源的顯示名稱', '在資源的編輯視窗填。畫面上（資源區、自動完成、劇本裡的資源參數）都顯示這個名稱，存檔和輸出的還是由檔名算出來的名稱'],
  ['==重點==、[文字](https://…)', '設定卡詳細內容：螢光標記、網址連結（用瀏覽器打開）；表格用 | 欄 | 欄 | 的寫法'],
  ['設定 →「Notion 式劇本編輯器」（預設開啟）', '標題、標音直接顯示效果（看不到 = 和 {|}），註解的 // 照常顯示。行首打「= 」「== 」「=== 」變標題，Ctrl+/ 可以把標題註解掉，要變回一般文字用右鍵或工具列的「一般文字」；行首 # 是指令、// 是註解'],
  ['#name [名字]', '指令卡的格式：[名字] 從清單選；[t:int] 整數、[x:float] 小數、[s:text]（也可以寫 string）任何文字、[b:bool] 只能填 true 或 false；[t:int=0]、[note?] 可以不填；in/out 只能選其中一個。說明：in：淡入（字後緊接冒號＝那個字的說明）、[time:int?：漸變時間]（[ ] 裡的冒號後＝參數說明）、行尾「 ：整行說明」（冒號前有空格＝整行說明）'],
];

export default function HelpDialog({ topic, onClose }: { topic: HelpTopic; onClose: () => void }) {
  const [version, setVersion] = useState('');
  useEffect(() => void getVersion().then(setVersion, () => setVersion('')), []);
  useKeys((e) => (e.key === 'Escape' || (topic === 'about' && e.key === 'Enter')) && (onClose(), true), [topic, onClose]);
  const title = topic === 'shortcuts' ? '鍵盤快捷鍵' : topic === 'syntax' ? '劇本語法說明' : '關於';
  return (
    <div className="close-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="close-panel help-panel" role="dialog" aria-label={title}>
        <div className="help-title">{title}</div>
        {topic === 'shortcuts' && (
          <table className="help-table">
            <tbody>
              {SHORTCUTS.map(([key, what]) => (
                <tr key={key}>
                  <td><kbd>{key}</kbd></td>
                  <td>{what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {topic === 'syntax' && (
          <table className="help-table">
            <tbody>
              {SYNTAX.map(([code, what]) => (
                <tr key={code}>
                  <td><code>{code}</code></td>
                  <td>{what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {topic === 'about' && (
          <div className="help-about">
            <div className="help-app">VN Script Editor {version}</div>
            <div>視覺小說劇本編輯器</div>
            <div className="help-dim">https://github.com/ChenghsichengGit/vn-script-editor</div>
          </div>
        )}
        <div className="close-buttons"><button type="button" className="close-btn primary" onClick={onClose} autoFocus>關閉</button></div>
      </div>
    </div>
  );
}
