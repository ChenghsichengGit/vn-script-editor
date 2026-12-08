// 指令卡「用法」的寫法：參數、選項、類型、顏色；一行用法拆成參數（不看專案資料）
import { Card, CardSectionId } from '../model';
import { ASSET_DIR } from '../assets';

type ParamType = 'int' | 'float' | 'text' | 'bool' | 'color'; // 寫 string 等於 text
// 參數可以寫的類型（[time:int]）：清單和說明用
export const PARAM_TYPES: { name: string; desc: string }[] = [
  { name: 'int', desc: '整數，例如 3、-1' },
  { name: 'float', desc: '小數，例如 0.5' },
  { name: 'text', desc: '任何文字' },
  { name: 'string', desc: '任何文字（跟 text 一樣）' },
  { name: 'bool', desc: '只能填 true 或 false' },
  { name: 'color', desc: '顏色：red、white… 或色號 #ff8800（# 標籤裡寫 ff8800）' },
];
export const TYPE_RE = 'int|float|text|string|bool|color';

// color 類型可以填的顏色名稱（補齊清單列這些，旁邊附中文）
const COLOR_NAMES: { name: string; zh: string; css: string }[] = [
  { name: 'white', zh: '白', css: '#ffffff' },
  { name: 'black', zh: '黑', css: '#000000' },
  { name: 'gray', zh: '灰', css: '#808080' },
  { name: 'red', zh: '紅', css: '#ff0000' },
  { name: 'orange', zh: '橘', css: '#ffa500' },
  { name: 'yellow', zh: '黃', css: '#ffff00' },
  { name: 'green', zh: '綠', css: '#008000' },
  { name: 'cyan', zh: '青', css: '#00ffff' },
  { name: 'blue', zh: '藍', css: '#0000ff' },
  { name: 'purple', zh: '紫', css: '#800080' },
  { name: 'magenta', zh: '洋紅', css: '#ff00ff' },
  { name: 'pink', zh: '粉紅', css: '#ffc0cb' },
  { name: 'brown', zh: '棕', css: '#a52a2a' },
  { name: 'transparent', zh: '透明', css: 'transparent' },
];
// 顏色值 → CSS 顏色（不是顏色 = null）
//   #RGB、#RRGGBB、#RRGGBBAA；不寫 # 的 6／8 碼也算（# 標籤裡的 # 會被 ink 當成新標籤，只能不寫）
export function colorCss(word: string): string | null {
  const named = COLOR_NAMES.find((c) => c.name === word);
  if (named) return named.css;
  if (/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(word)) return word;
  if (/^([0-9a-f]{6}|[0-9a-f]{8})$/i.test(word)) return `#${word}`;
  return null;
}
export const COLOR_HINT = '要填顏色名稱或 #色號';

// 選項（用法裡的 < >）：可以不寫、順序不限、每個最多一次
//   <nowait> 開關（flag）；<in:cut/fade> 寫成 in:cut、in:fade；<dur:float> 寫成 dur:1.5（類型同 [ ]，沒寫類型 = 任何字）
//   <face:[表情]> 寫成 face:微笑，可以填的值跟 [表情] 一樣（ref）；<[角色]> = <角色:[角色]>
type OptParam = { kind: 'option'; key: string; flag: boolean; values?: string[]; type?: ParamType; ref?: string; desc?: string };
export type Param =
  | { kind: 'ref'; name: string; type?: ParamType; optional: boolean; def?: string; desc?: string } // [名字]、[time:int=0]、[time:int?：說明]
  | { kind: 'choice'; options: string[] } // in|out
  | { kind: 'literal'; text: string; desc?: string } // 固定字（in：淡入）
  | OptParam;
// filter：打字時也比對這段（資源的顯示名稱）；display：清單上顯示的字（資源的顯示名稱；寫進去的還是 label）
export type Choice = { label: string; detail: string; filter?: string; display?: string; sub?: string; swatch?: string; image?: string }; // image：資源圖片的路徑（清單上畫縮圖） // sub：display 旁邊的小字（寫入的名稱）；swatch：顏色（color 類型）

export interface Usage {
  params: Param[]; // 照順序的參數
  opts: OptParam[]; // < > 選項
  format: string; // 去掉說明的格式，顯示在補齊清單旁邊
  description: string;
  ownOptions: Map<string, Choice[]>; // 指令卡上和參數同名的欄位列出的選項（參數名稱 → 選項）
  paths: Map<string, string>; // 指令卡上和參數同名的欄位寫的是資料夾路徑（資源/角色/{角色}/**/表情）：值 = 那些資料夾裡的檔名
}

export type Command = { name: string; usages: Usage[]; description: string; cardId: string; preview: string[] }; // preview：指令卡「預覽」欄位的每一行（背景 [背景]） // name 含開頭符號，例如 #speaker、@fade；cardId：寫這個指令的（第一張）指令卡
// 設定卡：方塊點了要開哪張卡、畫什麼顏色（區塊圖示的顏色）；where = 「角色／桃花」，滑鼠提示用
export type CardRef = { section: CardSectionId; id: string; color?: string; where: string };
// title：給人看的名稱（資源：立繪_桃花_一般；名稱寫入別的欄位的設定卡：卡片名稱「紗季」，value 是 saki）；card：值是設定卡的名稱或欄位
export type ParamValue = { value: string; source: string; title?: string; filter?: string; card?: CardRef };

export const fieldOf = (card: Card, key: string) => card.fields.find((f) => f.key === key)?.value.trim() ?? '';
export const linesOf = (text: string) => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

// [名字]、[time:int?：說明]：全形：一定是說明；半形:後面不是類型寫法才是說明
function parseBracket(inner: string): Param | null {
  let head = inner;
  let desc = '';
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch !== '：' && ch !== ':') continue;
    const after = inner.slice(i + 1);
    if (ch === ':' && new RegExp(`^(${TYPE_RE})\\??(=[^：:]*)?(?=[：:]|$)`).test(after)) continue;
    head = inner.slice(0, i);
    desc = after.trim();
    break;
  }
  const ref = new RegExp(`^([^:?=]+)(?::(${TYPE_RE}))?(\\?)?(?:=(.*))?$`).exec(head.trim());
  if (!ref) return null;
  const type = (ref[2] === 'string' ? 'text' : ref[2]) as ParamType | undefined;
  return { kind: 'ref', name: ref[1].trim(), type, optional: !!ref[3] || ref[4] !== undefined, def: ref[4], desc };
}

function parseParam(token: string): Param {
  if (token.startsWith('[') && token.endsWith(']')) {
    const p = parseBracket(token.slice(1, -1));
    if (p) return p;
  }
  const m = /^([^：:]+)[：:](\S+)$/.exec(token);
  const word = m ? m[1] : token;
  if (/[|/]/.test(word)) return { kind: 'choice', options: word.split(/[|/]/).filter(Boolean) };
  return { kind: 'literal', text: word, desc: m?.[2] };
}

// < > 裡面：冒號（全形半形都行）前面是選項名稱，後面看寫什麼
//   類型（int/float/text/bool）→ 填那種值；有 / 或 | → 從這幾個選一個；其他 → 說明（這個選項是開關）
//   類型或值後面再一個冒號 → 說明。例：<full:全螢幕>、<in:cut/fade>、<dur:float:淡入秒數>、<in:cut/fade：轉場>
//   只有一個值可以選：寫成 <mode:fast/>
function parseOption(inner: string): OptParam | null {
  // <[角色]> = <角色:[角色]>：選項名稱和清單都是「角色」；<[角色]:說話的人> 冒號後是說明
  const own = /^\[([^\[\]:：\s]+)\]\s*(?:[:：](.*))?$/.exec(inner.trim());
  if (own) return { kind: 'option', key: own[1], flag: false, ref: own[1], desc: own[2]?.trim() || undefined };
  const [keyPart, ...rest] = inner.split(/[:：]/);
  const key = keyPart.trim();
  if (!key || /\s/.test(key)) return null;
  if (!rest.length) return { kind: 'option', key, flag: true };
  const first = rest[0].trim();
  const after = rest.slice(1).join('：').trim() || undefined; // 第二個冒號後面的說明
  if (new RegExp(`^(${TYPE_RE})$`).test(first)) return { kind: 'option', key, flag: false, type: (first === 'string' ? 'text' : first) as ParamType, desc: after };
  const ref = /^\[([^\[\]]+)\]$/.exec(first);
  if (ref) return { kind: 'option', key, flag: false, ref: ref[1].trim(), desc: after };
  if (/[|/]/.test(first)) return { kind: 'option', key, flag: false, values: first.split(/[|/]/).map((v) => v.trim()).filter(Boolean), desc: after };
  return { kind: 'option', key, flag: true, desc: rest.join('：').trim() || undefined };
}

export function paramLabel(p: Param) {
  if (p.kind === 'choice') return p.options.join('/');
  if (p.kind === 'literal') return p.text;
  if (p.kind === 'option') return p.flag ? p.key : `${p.key}:${p.values ? p.values.join('/') : p.ref ? `[${p.ref}]` : p.type}`;
  const core = [p.type, p.desc || p.name].filter(Boolean).join(' ');
  return p.optional ? `[${core}]` : core;
}

export const cleanToken = (p: Param) =>
  p.kind === 'ref'
    ? `[${p.name}${p.type ? ':' + p.type : ''}${p.optional && p.def === undefined ? '?' : ''}${p.def !== undefined ? '=' + p.def : ''}]`
    : p.kind === 'choice'
      ? p.options.join('|')
      : p.kind === 'option'
        ? `<${paramLabel(p)}>`
        : p.text;

// 一行用法拆成：沒有說明的格式、整行說明、參數（照順序的）、選項（< >）。整行說明的冒號前面要有空白（或接在 ] > 後面）
export function parseUsage(line: string): { format: string; desc: string; name: string; params: Param[]; opts: OptParam[] } {
  let depth = 0;
  let split = -1;
  let seenSpace = false;
  for (let i = 0; i < line.length && split < 0; i++) {
    const ch = line[i];
    if (ch === '[' || ch === '<') depth++;
    else if (ch === ']' || ch === '>') depth--;
    else if (depth === 0 && /\s/.test(ch)) seenSpace = true;
    else if (depth === 0 && (ch === '：' || ch === ':') && (!seenSpace || i === 0 || /[\s\]>]/.test(line[i - 1]))) split = i;
  }
  const head = (split < 0 ? line : line.slice(0, split)).trim();
  const desc = split < 0 ? '' : line.slice(split + 1).trim();
  const tokens: string[] = [];
  let cur = '';
  depth = 0;
  for (const ch of head) {
    if (ch === '[' || ch === '<') depth++;
    else if (ch === ']' || ch === '>') depth--;
    if (depth <= 0 && /\s/.test(ch)) {
      if (cur) tokens.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) tokens.push(cur);
  const [name = '', ...rest] = tokens;
  const params: Param[] = [];
  const opts: OptParam[] = [];
  for (const t of rest) {
    const o = t.startsWith('<') && t.endsWith('>') ? parseOption(t.slice(1, -1)) : null;
    if (o) !opts.some((x) => x.key === o.key) && opts.push(o);
    else params.push(parseParam(t));
  }
  return { format: [name, ...params.map(cleanToken), ...opts.map(cleanToken)].join(' '), desc, name, params, opts };
}

export function parseOptions(text: string): Choice[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const m = /^\s*([^：:]+?)\s*(?:[：:]\s*(.*))?$/.exec(line);
    return m && m[1] ? [{ label: m[1], detail: m[2]?.trim() ?? '' }] : [];
  });
}

// 類型對不對：int 整數、float 數字、bool true/false、color 顏色；其他都可以（null = 還要看可選的值）
export const typeOk = (type: ParamType | undefined, word: string): boolean | null =>
  type === 'int'
    ? /^-?\d+$/.test(word)
    : type === 'float'
      ? /^-?\d+(\.\d+)?$/.test(word)
      : type === 'bool'
        ? word === 'true' || word === 'false'
        : type === 'color'
          ? colorCss(word) !== null
          : null;
export const colorChoices = (): Choice[] => COLOR_NAMES.map((c) => ({ label: c.name, detail: c.zh, swatch: c.css }));
// 選項的值：in:cut → cut（不是這個選項 = null）
export const optionValue = (o: OptParam, word: string) => (o.flag ? null : word.startsWith(`${o.key}:`) ? word.slice(o.key.length + 1) : null);
export const optionOf = (u: Usage, word: string) => u.opts.find((o) => (o.flag ? word === o.key : word.startsWith(`${o.key}:`)));
// 每個字對到這種寫法的哪個參數：是選項（<nowait>、in:…）就對到選項，其他照順序；同一個選項第二次 = null（不合）
export function slotsOf(u: Usage, words: string[]): (Param | null)[] {
  let pos = 0;
  const used = new Set<string>();
  return words.map((w) => {
    const o = optionOf(u, w);
    if (o) return used.has(o.key) ? null : (used.add(o.key), o);
    return u.params[pos++] ?? null;
  });
}
export const slotAt = (u: Usage, words: string[], i: number) => slotsOf(u, words.slice(0, i + 1))[i];
// 照順序的參數用掉幾個（選項不算）；還沒用過的選項
export const positionalCount = (u: Usage, words: string[]) => words.filter((w) => !optionOf(u, w)).length;
export const unusedOptions = (u: Usage, words: string[]) => u.opts.filter((o) => !words.some((w) => optionOf(u, w) === o));

export const isAssetPath = (value: string) => !/\n/.test(value.trim()) && value.trim().startsWith(`${ASSET_DIR}/`);
