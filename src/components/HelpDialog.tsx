import { useEffect, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { useKeys } from '../hooks';
import Icon from './Icon';
import { Dialog, DialogButton, DialogButtons } from './Dialog';

export type HelpTopic = 'shortcuts' | 'syntax' | 'about';

// 快捷鍵依用途分組；說明視窗裡每組可以收起來（記在 localStorage）
const SHORTCUTS: { group: string; keys: [string, string][] }[] = [
  {
    group: '檔案與視窗',
    keys: [
      ['Ctrl+P', '快速開啟劇本或設定卡'],
      ['Ctrl+Shift+P', '指令面板（找所有功能）'],
      ['Ctrl+S', '儲存（目前的分頁）'],
      ['Ctrl+K S', '全部儲存（先按 Ctrl+K，再按 S）'],
      ['Ctrl+W', '關閉分頁'],
      ['Ctrl+O', '開啟專案資料夾'],
      ['Ctrl+Shift+N', '新視窗'],
      ['Ctrl+,', '設定'],
    ],
  },
  {
    group: '版面',
    keys: [
      ['Ctrl+B', '收起／打開左側欄'],
      ['Ctrl+Shift+M', '打開／收起問題面板'],
      ['Ctrl+Shift+F', '在整個專案中搜尋／取代'],
      ['Ctrl+\\', '向右分割'],
      ['Ctrl+K Ctrl+\\', '向下分割'],
      ['滑鼠中鍵', '在分頁上按：關閉分頁'],
      ['Ctrl+R', '重新讀取檔案：在外面換掉的圖片、資源、劇本和設定卡沒更新時用'],
    ],
  },
  {
    group: '劇本編輯',
    keys: [
      ['Ctrl+F', '在這個劇本裡尋找（Enter 下一個、Shift+Enter 上一個、Esc 關掉）'],
      ['Ctrl+H', '在這個劇本裡取代'],
      ['Ctrl+G', '跳到第幾行'],
      ['F8／Shift+F8', '跳到下一個／上一個問題（紅線）'],
      ['Alt+↑／↓', '把這一行（或選到的幾行）往上／往下搬'],
      ['Ctrl+X（沒選取）', '剪下整行；之後 Ctrl+V 會整行插在游標那一行前面'],
      ['Ctrl+/', '加上／拿掉 // 註解'],
      ['Ctrl+Shift+R', '標音（選取的文字加上讀音；在標音上按是修改讀音）'],
      ['Ctrl+Space', '在指令行打開自動補齊'],
      ['Tab／Enter（補齊清單開著）', '選這一項；這一行已經寫完整時 Enter 是換行，要選就按 Tab 或先用 ↑↓ 挑'],
      ['Ctrl+Z／Ctrl+Y', '復原／重做'],
      ['點方塊', '選取整顆；再按 Enter（或點右邊的 ▾）換別的、Delete 刪掉'],
      ['F2／雙擊方塊', '改方塊的原文：Enter 套用、Esc 還原'],
      ['Ctrl+點方塊', '打開劇本裡那張設定卡或資源'],
      ['Ctrl+滑鼠滾輪', '放大／縮小文字'],
    ],
  },
  {
    group: '預覽',
    keys: [
      ['F5', '從游標那一行開始預覽'],
      ['點一下／空白／Enter／→', '還在打字就整行出來，打完了就下一行'],
      ['←／↑／Backspace', '上一行'],
      ['按住 Ctrl', '快進（下面的「快進」按鈕也可以；「AUTO」自動播放）'],
      ['Esc', '結束預覽'],
    ],
  },
  {
    group: '設定卡詳細內容',
    keys: [
      ['Ctrl+Shift+H', '螢光標記'],
      ['Ctrl+Shift+R', '標音'],
      ['Ctrl+點一下', '編輯中：打開網址連結或 [[卡片連結]]'],
      ['Ctrl+V', '圖片欄位：貼上圖片'],
    ],
  },
  {
    group: '左側清單',
    keys: [
      ['↑／↓、Home／End', '移動'],
      ['→／←', '展開或進到第一個子項／收起或回到上一層'],
      ['Alt+→／←、Alt+點箭頭', '底下所有層一起展開／收起'],
      ['Enter', '打開'],
      ['空白鍵', '設定卡：展開／收起欄位'],
      ['F2', '改名'],
      ['Delete', '刪除'],
      ['Ctrl+A', '全選'],
      ['Ctrl+點／Shift+點', '加選／選一段'],
    ],
  },
  {
    group: '其他檔案（非劇本的文字檔）',
    keys: [
      ['Ctrl+F／Ctrl+H', '尋找／取代'],
      ['Ctrl+G', '跳到第幾行'],
      ['Alt+↑／↓', '上下搬移這一行'],
      ['F1', '編輯器的指令面板'],
    ],
  },
];
const FOLD_KEY = 'vn-help-folded';
const loadFolded = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(FOLD_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

const SYNTAX: [string, string][] = [
  ['小明：早安。', '一般的一行：對白或旁白，照原樣輸出'],
  ['@fade in 2', '行首是指令開頭（看指令卡用法寫的，例如 @）的是指令，自己一行；參數用空白分開。打開頭符號會自動列出可以用的指令'],
  ['早安。 #speaker 桃花', '# 是標籤（ink 的 tag），接在台詞後面跟著那一句出去，也可以自己一行。標籤顯示成灰字，打 # 會列出可以用的標籤和參數；台詞裡沒定義過的 #xxx 標成錯誤'],
  ['// 這裡之後要改', '// 到行尾是註解，不會輸出。Ctrl+/ 可以整行加上或拿掉'],
  ['= 第一章', '大標題；== 中標題、=== 小標題（= 後面要有空格）。只用來分段，右邊的大綱會列出來，不會輸出。前面加 // 就是註解掉的標題'],
  ['{漢字|かんじ}', '標音：讀音顯示在本文上方；設定卡的詳細內容也能用'],
  ['\\桃花\\：早安。', '劇本裡標記設定卡：\\ 中間是設定卡的名稱（或設成指令參數的欄位內容）就顯示成區塊顏色的方塊，Ctrl＋點打開那張卡、點一下選取（Enter 或 ▾ 換別的）、雙擊或 F2 改原文；打 \\ 會列出可以選的名稱。指令參數是設定卡名稱的也會變成同色方塊'],
  ['[[苓]]', '設定卡詳細內容：連到另一張卡，點一下打開它（編輯中要 Ctrl＋點，雙擊改連到哪張）；找不到的卡畫成紅色虛線；卡片改名會跟著改'],
  ['[[立繪_桃花_常服_一般]]', '設定卡詳細內容：寫資源的名稱會顯示成帶縮圖的顯示名稱，點一下開啟那個資源；圖片欄位也可以用「從資源選…」連到資源'],
  ['資源的顯示名稱', '在資源的編輯視窗填。畫面上（資源區、自動完成、劇本裡的資源參數）都顯示這個名稱，儲存和輸出的還是由檔名算出來的名稱'],
  ['==重點==、[文字](https://…)', '設定卡詳細內容：螢光標記、網址連結（用瀏覽器打開）；表格用 | 欄 | 欄 | 的寫法'],
  ['劇本編輯器的顯示', '標題、標音直接顯示效果（看不到 = 和 {|}），註解的 // 照常顯示。行首打「= 」「== 」「=== 」變標題，Ctrl+/ 可以把標題註解掉，要變回一般文字就再按一次工具列上亮著的標題鈕，或用右鍵的「一般文字」；行首 # 是指令、// 是註解'],
  ['#name [名字]', '指令卡的格式：[名字] 從清單選；[t:int] 整數、[x:float] 小數、[s:text]（也可以寫 string）任何文字、[b:bool] 只能填 true 或 false、[c:color] 顏色（red、white… 或色號 #ff8800；# 標籤裡寫 ff8800，不寫 #）；[t:int=0]、[note?] 可以不填；in/out 只能選其中一個。說明：in：淡入（字後緊接冒號＝那個字的說明）、[time:int?：漸變時間]（[ ] 裡的冒號後＝參數說明）、行尾「 ：整行說明」（冒號前有空格＝整行說明）'],
  ['@bg [background] <in:cut/fade> <dur:float> <nowait>', '指令卡的選項：< > 裡的可以不寫、順序不限、每個最多一次。<nowait> 是開關（寫了就有）；<in:cut/fade> 在劇本裡寫成 in:cut 或 in:fade；<dur:float> 寫成 dur:1.5（類型同 [ ]）。冒號後面不是類型、也沒有 / 的是說明，例如 <nowait:不等演出結束>；值或類型後面再一個冒號也是說明，例如 <in:cut/fade:轉場方式>；只有一個值可選時寫成 <mode:fast/>；<face:[表情]> 寫成 face:微笑，可以填的值跟 [表情] 一樣；<[角色]> 等於 <角色:[角色]>，寫成 角色:saki（值也會變成方塊）'],
  ['預覽欄位：名字 [show] [角色]', '指令卡的「預覽」欄位：這個指令在預覽（F5）裡做什麼，一行一個，用下拉選單選效果和參數：背景、CG（值是資源圖片）、名字（設定卡顯示卡片名稱）、立繪（圖片＋角色＋位置；位置的參數填 left／center／right 或 左／中／右，沒寫 = 中間；一個角色只有一份立繪，同一個角色再下一次就是換表情或換位置）、說話（角色：說話的人原大原色，其他立繪縮小壓暗；同一位置站好幾人時說話的人在最前面，其他人往後排、一層比一層小和暗、稍微錯開；還沒人說話時都正常顯示）。參數可以「＋或」選好幾個，用第一個有寫的：名字 [show] [角色] = 有寫 show 就顯示 show，沒有就顯示角色的名稱。「拿掉」選一個選項（例如 out）：劇本裡寫了它（out、out:fade）就拿掉背景、CG 或立繪（立繪拿掉同一行寫的角色或圖，沒寫就拿掉那個位置的，都沒寫 = 全部）；值寫 none 也會拿掉；找不到圖片時在畫面左上角用字標出來'],
  ['表情欄位：資源/角色/{角色}/{服裝}/表情', '指令卡上和參數同名的欄位可以寫資料夾路徑：可以填的值 = 那些資料夾裡的檔名。{角色} 換成同一行 [角色] 填的值（沒填 = 任何幾層資料夾，沒有服裝那層也算）；* 任何一層、** 任何幾層；最後加 /（資源/角色/{角色}/*/）= 列資料夾名稱。找不到資料夾或沒有檔案時不檢查。欄位不是路徑時，一行寫一個值當清單'],
];

export default function HelpDialog({ topic, onClose }: { topic: HelpTopic; onClose: () => void }) {
  const [version, setVersion] = useState('');
  useEffect(() => void getVersion().then(setVersion, () => setVersion('')), []);
  useKeys((e) => topic === 'about' && e.key === 'Enter' && (onClose(), true), [topic, onClose]);
  const [folded, setFolded] = useState(loadFolded);
  const toggleGroup = (group: string) => {
    const next = folded.includes(group) ? folded.filter((g) => g !== group) : [...folded, group];
    setFolded(next);
    try {
      localStorage.setItem(FOLD_KEY, JSON.stringify(next));
    } catch {
      /* 存不了就只有這次有效 */
    }
  };
  const title = topic === 'shortcuts' ? '鍵盤快捷鍵' : topic === 'syntax' ? '劇本語法說明' : '關於';
  return (
    <Dialog title={title} onClose={onClose} width="min(640px, calc(100vw - 32px))" footer={<DialogButtons><DialogButton primary onClick={onClose} autoFocus>關閉</DialogButton></DialogButtons>}>
        {topic === 'shortcuts' && (
          <div className="help-groups">
            {SHORTCUTS.map(({ group, keys }) => {
              const open = !folded.includes(group);
              return (
                <section key={group} className="help-group">
                  <button type="button" className="help-group-head" aria-expanded={open} onClick={() => toggleGroup(group)}>
                    <Icon icon={open ? 'chevron-down' : 'chevron-right'} />
                    {group}
                    <span className="help-group-count">{keys.length}</span>
                  </button>
                  {open && (
                    <table className="help-table">
                      <tbody>
                        {keys.map(([key, what]) => (
                          <tr key={key}>
                            <td><kbd>{key}</kbd></td>
                            <td>{what}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </section>
              );
            })}
          </div>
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
    </Dialog>
  );
}
