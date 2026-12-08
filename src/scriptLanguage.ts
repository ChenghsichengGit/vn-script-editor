// 劇本（.vns）的語言功能：指令上色、打指令時自動補齊、選參數、行尾的參數提示色塊、參數類型錯誤的紅色波浪線
import monaco from './monaco';
import { Card, CardSectionId, Schemas } from './model';
import { COMMANDS_ID, sectionDef, sectionMeta } from './sections';
import { rubyProblems } from './ruby';
import { openCardById } from './cardLinks';
import { CommandPart, TAG, commandParts, commandPrefixes, isTagName, lineKind, prefixOfName, setCommandPrefixes } from './commandSyntax';
import { ASSET_DIR, Asset, AssetTree, assetScriptTitle, assetsByNote, findAsset, folderNote, openAsset, placeTitles } from './assets';

export const LANGUAGE_ID = 'vns';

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
const TYPE_RE = 'int|float|text|string|bool|color';

// color 類型可以填的顏色名稱（補齊清單列這些，旁邊附中文）
export const COLOR_NAMES: { name: string; zh: string; css: string }[] = [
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
const COLOR_HINT = '要填顏色名稱或 #色號';

// 選項（用法裡的 < >）：可以不寫、順序不限、每個最多一次
//   <nowait> 開關（flag）；<in:cut/fade> 寫成 in:cut、in:fade；<dur:float> 寫成 dur:1.5（類型同 [ ]，沒寫類型 = 任何字）
//   <face:[表情]> 寫成 face:微笑，可以填的值跟 [表情] 一樣（ref）；<[角色]> = <角色:[角色]>
type OptParam = { kind: 'option'; key: string; flag: boolean; values?: string[]; type?: ParamType; ref?: string; desc?: string };
type Param =
  | { kind: 'ref'; name: string; type?: ParamType; optional: boolean; def?: string; desc?: string } // [名字]、[time:int=0]、[time:int?：說明]
  | { kind: 'choice'; options: string[] } // in|out
  | { kind: 'literal'; text: string; desc?: string } // 固定字（in：淡入）
  | OptParam;
// filter：打字時也比對這段（資源的顯示名稱）；display：清單上顯示的字（資源的顯示名稱；寫進去的還是 label）
type Choice = { label: string; detail: string; filter?: string; display?: string; sub?: string; swatch?: string }; // sub：display 旁邊的小字（寫入的名稱）；swatch：顏色（color 類型）

interface Usage {
  params: Param[]; // 照順序的參數
  opts: OptParam[]; // < > 選項
  format: string; // 去掉說明的格式，顯示在補齊清單旁邊
  description: string;
  ownOptions: Map<string, Choice[]>; // 指令卡上和參數同名的欄位列出的選項（參數名稱 → 選項）
  paths: Map<string, string>; // 指令卡上和參數同名的欄位寫的是資料夾路徑（資源/角色/{角色}/**/表情）：值 = 那些資料夾裡的檔名
}

type Command = { name: string; usages: Usage[]; description: string; cardId: string; preview: string[] }; // preview：指令卡「預覽」欄位的每一行（背景 [背景]） // name 含開頭符號，例如 #speaker、@fade；cardId：寫這個指令的（第一張）指令卡
// 設定卡：方塊點了要開哪張卡、畫什麼顏色（區塊圖示的顏色）；where = 「角色／桃花」，滑鼠提示用
type CardRef = { section: CardSectionId; id: string; color?: string; where: string };
// title：給人看的名稱（資源：立繪_桃花_一般；名稱寫入別的欄位的設定卡：卡片名稱「紗季」，value 是 saki）；card：值是設定卡的名稱或欄位
type ParamValue = { value: string; source: string; title?: string; filter?: string; card?: CardRef };

let commands: Command[] = [];
let cardRefs = new Map<string, CardRef>(); // 劇本裡可以寫成 \名稱\ 的名字 → 哪張卡
let paramValues = new Map<string, ParamValue[]>(); // 參數名稱 → 可選的值
let paramSources = new Map<string, string[]>(); // 參數名稱 → 在欄位設定裡是哪個區塊的哪個欄位（例如「角色的名稱」）
let assetCategoryNames = new Set<string>(); // 資源類別（也是參數名稱）
let assetTree: AssetTree = { exists: false, categories: [] };
let missingValues = new Map<string, Map<string, string>>(); // 名稱寫入別的欄位、那個欄位還沒填的卡：參數名稱 → 卡片名稱 → 欄位名稱

const fieldOf = (card: Card, key: string) => card.fields.find((f) => f.key === key)?.value.trim() ?? '';
const linesOf = (text: string) => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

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

function paramLabel(p: Param) {
  if (p.kind === 'choice') return p.options.join('/');
  if (p.kind === 'literal') return p.text;
  if (p.kind === 'option') return p.flag ? p.key : `${p.key}:${p.values ? p.values.join('/') : p.ref ? `[${p.ref}]` : p.type}`;
  const core = [p.type, p.desc || p.name].filter(Boolean).join(' ');
  return p.optional ? `[${core}]` : core;
}

const cleanToken = (p: Param) =>
  p.kind === 'ref'
    ? `[${p.name}${p.type ? ':' + p.type : ''}${p.optional && p.def === undefined ? '?' : ''}${p.def !== undefined ? '=' + p.def : ''}]`
    : p.kind === 'choice'
      ? p.options.join('|')
      : p.kind === 'option'
        ? `<${paramLabel(p)}>`
        : p.text;

// 一行用法拆成：沒有說明的格式、整行說明、參數（照順序的）、選項（< >）。整行說明的冒號前面要有空白（或接在 ] > 後面）
function parseUsage(line: string): { format: string; desc: string; name: string; params: Param[]; opts: OptParam[] } {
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

function parseOptions(text: string): Choice[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const m = /^\s*([^：:]+?)\s*(?:[：:]\s*(.*))?$/.exec(line);
    return m && m[1] ? [{ label: m[1], detail: m[2]?.trim() ?? '' }] : [];
  });
}

export function setScriptData(cards: Record<CardSectionId, Card[]>, schemas: Schemas, assets: AssetTree) {
  const byName = new Map<string, Command>();
  const prefixes = new Set<string>();
  for (const card of cards.commands) {
    const lines = linesOf(fieldOf(card, '用法'));
    const title = card.name.trim();
    if (lines.length === 0 || /\s/.test(title)) lines.unshift(title);
    const description = fieldOf(card, '說明');
    for (const line of lines) {
      const { format, desc, name, params, opts } = parseUsage(line);
      const prefix = prefixOfName(name); // 開頭符號看用法實際寫的（#speaker、@fade）
      if (!prefix || name.length <= prefix.length) continue;
      prefixes.add(prefix);
      const ownOptions = new Map<string, Choice[]>();
      const paths = new Map<string, string>();
      const refNames = [...params.flatMap((p) => (p.kind === 'ref' ? [p.name] : [])), ...opts.flatMap((o) => (o.ref ? [o.ref] : []))];
      for (const ref of refNames) {
        const field = card.fields.find((f) => f.key === ref && f.value.trim());
        if (!field) continue;
        if (isAssetPath(field.value)) paths.set(field.key, field.value.trim());
        else ownOptions.set(field.key, parseOptions(field.value));
      }
      const preview = linesOf(fieldOf(card, '預覽'));
      const cmd = byName.get(name) ?? byName.set(name, { name, usages: [], description, cardId: card.id, preview }).get(name)!;
      cmd.description ||= description;
      if (!cmd.preview.length) cmd.preview = preview;
      if (!cmd.usages.some((u) => u.format === format)) cmd.usages.push({ params, opts, format, description: desc, ownOptions, paths });
    }
  }
  commands = [...byName.values()];
  if (setCommandPrefixes([...prefixes]) && registered) setTokenizer(); // 程式碼式編輯器的上色跟著換
  paramValues = new Map();
  paramSources = new Map();
  const addSource = (param: string, text: string) => paramSources.set(param, [...(paramSources.get(param) ?? []), text]);
  const refOf = (section: CardSectionId, card: Card, field?: string): CardRef => ({
    section,
    id: card.id,
    color: sectionDef(section)?.color,
    where: `${sectionMeta(section).title}／${card.name.trim()}${field ? `的「${field}」` : ''}`,
  });
  const collect = (param: string, section: CardSectionId, valueOf: (card: Card) => string, field?: string) => {
    const list = paramValues.get(param) ?? [];
    for (const card of cards[section] ?? []) {
      const value = valueOf(card);
      if (value && !list.some((v) => v.value === value)) list.push({ value, source: `${sectionMeta(section).title}／${card.name}`, card: refOf(section, card, field) });
    }
    paramValues.set(param, list);
  };
  missingValues = new Map();
  // 名稱當參數、但寫入的是別的欄位（例如英文名）：劇本裡寫 saki，畫面上顯示「紗季」
  const collectNamed = (param: string, section: CardSectionId, field: string) => {
    const list = paramValues.get(param) ?? [];
    const missing = missingValues.get(param) ?? new Map<string, string>();
    for (const card of cards[section] ?? []) {
      const name = card.name.trim();
      const value = fieldOf(card, field);
      if (!value) {
        if (name && !missing.has(name)) missing.set(name, field);
        continue;
      }
      if (!list.some((v) => v.value === value))
        list.push({ value, source: `${sectionMeta(section).title}／${card.name}`, title: name, filter: `${value} ${name}`, card: refOf(section, card) });
    }
    paramValues.set(param, list);
    if (missing.size) missingValues.set(param, missing);
  };
  for (const section of Object.keys(schemas) as CardSectionId[]) {
    const { nameParam, nameValue, fields } = schemas[section];
    const title = sectionMeta(section).title;
    if (nameParam && nameValue) collectNamed(nameParam, section, nameValue), addSource(nameParam, `${title}的名稱（寫入「${nameValue}」）`);
    else if (nameParam) collect(nameParam, section, (card) => card.name.trim()), addSource(nameParam, `${title}的名稱`);
    for (const field of fields) if (field.param) collect(field.param, section, (card) => fieldOf(card, field.key), field.key), addSource(field.param, `${title}的「${field.key}」`);
  }
  // \名稱\：所有設定卡的名稱，加上設成指令參數的欄位內容（只有一行的）；同名的以先找到的為準
  cardRefs = new Map();
  const addRef = (name: string, ref: CardRef) => void (name && !/[\\\r\n]/.test(name) && !cardRefs.has(name) && cardRefs.set(name, ref));
  const settingSections = (Object.keys(cards) as CardSectionId[]).filter((s) => s !== COMMANDS_ID);
  for (const s of settingSections) for (const card of cards[s] ?? []) addRef(card.name.trim(), refOf(s, card));
  for (const s of settingSections)
    for (const field of schemas[s]?.fields ?? []) if (field.param) for (const card of cards[s] ?? []) addRef(fieldOf(card, field.key), refOf(s, card, field.key));
  // 資源：類別名稱就是參數名稱（資源/立繪 → [立繪]）
  for (const category of assets.categories) {
    const list = paramValues.get(category.name) ?? [];
    for (const a of category.assets) {
      if (list.some((v) => v.value === a.name)) continue;
      const where = [ASSET_DIR, ...placeTitles(a)].join('／'); // 資料夾有顯示名稱就用顯示名稱
      const title = assetScriptTitle(a);
      list.push({ value: a.name, source: where, title, filter: [...new Set([a.name, a.note, title])].filter(Boolean).join(' ') });
    }
    paramValues.set(category.name, list);
    addSource(category.name, `${ASSET_DIR}／${placeTitles({ category: category.name, folder: '' })[0]}`);
  }
  assetCategoryNames = new Set(assets.categories.map((c) => c.name));
  assetTree = assets;
  for (const model of monaco.editor.getModels()) refresh(model);
  for (const cb of [...dataListeners]) cb();
}

// 指令資料變動的通知（Notion 式編輯器重算提示和紅線）
const dataListeners = new Set<() => void>();
export function onScriptDataChange(cb: () => void): () => void {
  dataListeners.add(cb);
  return () => void dataListeners.delete(cb);
}

const codeOf = (text: string) => {
  const i = text.indexOf('//');
  return i < 0 ? text : text.slice(0, i);
};

// 一段指令或標籤：text = 這一行只留這一段（其他地方換成空白，位置不變）；indent = 名稱從第幾個字開始
type ParsedPart = { text: string; part: CommandPart; indent: number; name: string; rest: string; words: string[]; endsWithSpace: boolean };
function parsePart(code: string, part: CommandPart): ParsedPart {
  const seg = code.slice(part.start, part.end);
  const name = /^\S*/.exec(seg)![0];
  const rest = seg.slice(name.length);
  const words = rest.split(/\s+/).filter(Boolean);
  return { text: ' '.repeat(part.start) + seg, part, indent: part.start, name, rest, words, endsWithSpace: /\s$/.test(rest) };
}
// 一行裡的指令和標籤（標題不算；// 註解去掉）
function lineParts(raw: string): ParsedPart[] {
  if (HEADING.test(raw)) return [];
  const code = codeOf(raw);
  return commandParts(code).map((p) => parsePart(code, p));
}

const findCommand = (name: string) => commands.find((c) => c.name === name);

const allowedValues = (u: Usage, name: string) => u.ownOptions.get(name)?.map((c) => c.label) ?? (paramValues.get(name) ?? []).map((v) => v.value);
// 這個參數什麼都可以填（沒有可選的值）；名稱寫入別的欄位、只是都還沒填的不算
const anyValue = (u: Usage, name: string, list: string[]) => list.length === 0 && (u.ownOptions.has(name) || !missingValues.has(name));

// 類型對不對：int 整數、float 數字、bool true/false、color 顏色；其他都可以（null = 還要看可選的值）
const typeOk = (type: ParamType | undefined, word: string): boolean | null =>
  type === 'int'
    ? /^-?\d+$/.test(word)
    : type === 'float'
      ? /^-?\d+(\.\d+)?$/.test(word)
      : type === 'bool'
        ? word === 'true' || word === 'false'
        : type === 'color'
          ? colorCss(word) !== null
          : null;
const colorChoices = (): Choice[] => COLOR_NAMES.map((c) => ({ label: c.name, detail: c.zh, swatch: c.css }));
// 選項的值：in:cut → cut（不是這個選項 = null）
const optionValue = (o: OptParam, word: string) => (o.flag ? null : word.startsWith(`${o.key}:`) ? word.slice(o.key.length + 1) : null);
const optionOf = (u: Usage, word: string) => u.opts.find((o) => (o.flag ? word === o.key : word.startsWith(`${o.key}:`)));
// 每個字對到這種寫法的哪個參數：是選項（<nowait>、in:…）就對到選項，其他照順序；同一個選項第二次 = null（不合）
function slotsOf(u: Usage, words: string[]): (Param | null)[] {
  let pos = 0;
  const used = new Set<string>();
  return words.map((w) => {
    const o = optionOf(u, w);
    if (o) return used.has(o.key) ? null : (used.add(o.key), o);
    return u.params[pos++] ?? null;
  });
}
const slotAt = (u: Usage, words: string[], i: number) => slotsOf(u, words.slice(0, i + 1))[i];
// 照順序的參數用掉幾個（選項不算）；還沒用過的選項
const positionalCount = (u: Usage, words: string[]) => words.filter((w) => !optionOf(u, w)).length;
const unusedOptions = (u: Usage, words: string[]) => u.opts.filter((o) => !words.some((w) => optionOf(u, w) === o));

// ── 欄位寫資料夾路徑：值 = 那些資料夾裡的檔名 ──
//   資源/角色/{角色}/**/表情：{角色} 換成同一行 [角色]（或 <x:[角色]>、<角色:…>）填的值，沒填 = 任何幾層資料夾（可以沒有）
//   * = 任何一層資料夾，** = 任何幾層（可以沒有）；資料夾名稱、資料夾的備註名稱都可以對
const isAssetPath = (value: string) => !/\n/.test(value.trim()) && value.trim().startsWith(`${ASSET_DIR}/`);
// 這一行裡，參數 name 填的值（沒填 = undefined）
function lineValueOf(u: Usage, line: string[], name: string): string | undefined {
  const slots = slotsOf(u, line);
  for (let i = 0; i < line.length; i++) {
    const p = slots[i];
    if (p?.kind === 'ref' && p.name === name) return line[i];
    if (p?.kind === 'option' && (p.ref === name || p.key === name)) return optionValue(p, line[i]) ?? undefined;
  }
  return undefined;
}
type PathSeg = { kind: 'name'; names: Set<string> } | { kind: 'any' } | { kind: 'deep' };
// 路徑裡 {角色} 對到的值：寫的字，加上那張設定卡的名稱（劇本寫 momoka、資料夾叫 桃花）
function valueNames(param: string, value: string) {
  const names = new Set([value]);
  for (const v of paramValues.get(param) ?? []) if (v.value === value && v.title) names.add(v.title);
  return names;
}
// valueOf：{名字} 填的值（沒填 = undefined）
function pathSegs(pattern: string, valueOf: (name: string) => string | undefined): { segs: PathSeg[]; filled: string[] } {
  const filled: string[] = [];
  const segs = pattern
    .split('/')
    .slice(1)
    .filter(Boolean)
    .map((s): PathSeg => {
      if (s === '**') return { kind: 'deep' };
      if (s === '*') return { kind: 'any' };
      const ph = /^\{(.+)\}$/.exec(s);
      if (!ph) return { kind: 'name', names: new Set([s]) };
      const value = valueOf(ph[1].trim());
      if (value === undefined) return { kind: 'deep' }; // 沒填：任何幾層（沒有服裝那一層也算）
      filled.push(value);
      return { kind: 'name', names: valueNames(ph[1].trim(), value) };
    });
  return { segs, filled };
}
// dirs：類別＋資料夾（資源/角色/桃花/表情 → [角色, 桃花, 表情]）
function inPath(segs: PathSeg[], dirs: string[]) {
  const ok = (seg: PathSeg, i: number) =>
    seg.kind !== 'name' || seg.names.has(dirs[i]) || seg.names.has(folderNote([ASSET_DIR, ...dirs.slice(0, i + 1)].join('/')));
  const match = (pi: number, di: number): boolean =>
    pi === segs.length
      ? di === dirs.length
      : segs[pi].kind === 'deep'
        ? match(pi + 1, di) || (di < dirs.length && match(pi, di + 1))
        : di < dirs.length && ok(segs[pi], di) && match(pi + 1, di + 1);
  return match(0, 0);
}
// 參數 name 照路徑可以填的檔名；路徑最後是 / = 列資料夾名稱（例如服裝：資源/角色/{角色}/*/）
//   null = 這個參數不是路徑；空的 = 找不到資料夾或沒有檔案（不檢查）
function pathChoices(u: Usage, name: string, line: string[]): { choices: Choice[]; filled: string[] } | null {
  const pattern = u.paths.get(name);
  return pattern ? patternChoices(pattern, (n) => lineValueOf(u, line, n)) : null;
}
function patternChoices(pattern: string, valueOf: (name: string) => string | undefined): { choices: Choice[]; filled: string[] } {
  const folders = pattern.endsWith('/');
  const { segs, filled } = pathSegs(pattern, valueOf);
  const seen = new Map<string, Choice>();
  const dirsOf = (category: string, folder: string) => [category, ...folder.split('/').filter(Boolean)];
  for (const c of assetTree.categories) {
    if (folders) {
      for (const f of c.folders) {
        const dirs = dirsOf(c.name, f);
        const label = dirs[dirs.length - 1];
        if (!seen.has(label) && inPath(segs, dirs)) seen.set(label, { label, detail: [ASSET_DIR, ...placeTitles({ category: c.name, folder: f })].join('／') });
      }
      continue;
    }
    for (const a of c.assets)
      if (!seen.has(a.label) && inPath(segs, dirsOf(a.category, a.folder)))
        seen.set(a.label, { label: a.label, detail: [ASSET_DIR, ...placeTitles(a)].join('／'), ...(a.note && { sub: a.note }) });
  }
  return { choices: [...seen.values()], filled };
}
// 值對不對（路徑參數）：null = 不是路徑參數
function pathOk(u: Usage, name: string, word: string, line: string[]): boolean | null {
  const r = pathChoices(u, name, line);
  return r && (r.choices.length === 0 || r.choices.some((c) => c.label === word));
}

// line：這一行的字（路徑參數要看同一行別的參數填了什麼；沒給 = 只看已知的）
function accepts(u: Usage, p: Param, word: string, line: string[] = []) {
  if (p.kind === 'literal') return word === p.text;
  if (p.kind === 'choice') return p.options.includes(word);
  if (p.kind === 'option') {
    if (p.flag) return word === p.key;
    const v = optionValue(p, word);
    if (!v) return false;
    if (p.ref) {
      const ok = pathOk(u, p.ref, v, line);
      if (ok !== null) return ok;
      const list = allowedValues(u, p.ref);
      return anyValue(u, p.ref, list) || list.includes(v);
    }
    return p.values ? p.values.includes(v) : (typeOk(p.type, v) ?? true);
  }
  if (p.type === 'bool' || p.type === 'color') return !!typeOk(p.type, word);
  if (typeOk(p.type, word) === false) return false;
  const byPath = pathOk(u, p.name, word, line);
  if (byPath !== null) return byPath;
  const list = allowedValues(u, p.name);
  return anyValue(u, p.name, list) || list.includes(word) || !!noteTarget(u, p, word); // 顯示名稱也算（之後會換成寫入的名稱）
}
// 這個位置打的是顯示名稱：資源的顯示名稱，或名稱寫入別的欄位的設定卡名稱（紗季 → saki）；回傳符合的（可能不只一個）
type NoteHit = { name: string; asset: boolean };
function noteMatches(u: Usage, p: Param, word: string): NoteHit[] {
  if (p.kind !== 'ref' || u.ownOptions.has(p.name) || u.paths.has(p.name)) return [];
  const cards = (paramValues.get(p.name) ?? []).filter((v) => v.card && v.title === word).map((v) => ({ name: v.value, asset: false }));
  return [...assetsByNote(word, p.name).map((a) => ({ name: a.name, asset: true })), ...cards];
}
// 名稱寫入別的欄位、但那張卡的欄位還沒填：回傳欄位名稱
function missingValueOf(u: Usage, p: Param | undefined, word: string) {
  return p?.kind === 'ref' && !u.ownOptions.has(p.name) ? missingValues.get(p.name)?.get(word) : undefined;
}
// 只有一個符合 = 可以換成它的寫入名稱
function noteTarget(u: Usage, p: Param, word: string) {
  const hits = noteMatches(u, p, word);
  return hits.length === 1 ? hits[0] : null;
}

// 這一行裡寫成「顯示名稱」的參數 → 要換成寫入的名稱（start/end 是第幾個字，0 起算，end 不含）
//   資源的顯示名稱、名稱寫入別的欄位的設定卡名稱；cardsOnly = 只換設定卡的（存欄位設定時一次換掉舊劇本用）
//   只換確定的：只有一個叫這個顯示名稱，而且這個字不是本來就合法的值
export function displayNameFixes(raw: string, cardsOnly = false): { start: number; end: number; name: string }[] {
  return lineParts(raw).flatMap((line) => partDisplayNameFixes(line, cardsOnly));
}
function partDisplayNameFixes(line: ParsedPart, cardsOnly: boolean): { start: number; end: number; name: string }[] {
  const { text } = line;
  const cmd = findCommand(line.name);
  if (!cmd) return [];
  const re = /\S+/g;
  re.lastIndex = line.indent + line.name.length;
  const out: { start: number; end: number; name: string }[] = [];
  const words: string[] = [];
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const word = m[0];
    const usages = matchUsages(cmd, words);
    const i = words.length;
    const slot = (u: Usage) => slotAt(u, [...words, word], i);
    const plain = usages.some((u) => {
      const p = slot(u);
      if (!p) return false;
      if (p.kind !== 'ref') return accepts(u, p, word);
      const list = allowedValues(u, p.name);
      return anyValue(u, p.name, list) || list.includes(word);
    });
    const target = plain ? null : usages.map((u) => { const p = slot(u); return p && noteTarget(u, p, word); }).find(Boolean);
    if (target && !(cardsOnly && target.asset)) out.push({ start: m.index, end: m.index + word.length, name: target.name });
    words.push(target ? target.name : word);
  }
  return out;
}

// 這一行裡，參數 [param] 的位置上寫的是 from 的地方（start/end 是第幾個字，0 起算，end 不含）
//   名稱寫入的欄位改了值（saki → saki2）時，用來替換劇本；只看指令參數，台詞裡剛好有這個字不算
export function paramValueSpots(raw: string, param: string, from: string): { start: number; end: number }[] {
  return lineParts(raw).flatMap((line) => {
    const cmd = findCommand(line.name);
    if (!cmd) return [];
    const re = /\S+/g;
    re.lastIndex = line.indent + line.name.length;
    const words: string[] = [];
    const out: { start: number; end: number }[] = [];
    for (let m = re.exec(line.text); m; m = re.exec(line.text)) {
      const i = words.length;
      const here = (u: Usage) => {
        const slots = slotsOf(u, [...words, m![0]]);
        const p = slots[i];
        return p?.kind === 'ref' && p.name === param && !u.ownOptions.has(param) && words.every((w, k) => slots[k] && accepts(u, slots[k]!, w));
      };
      if (m[0] === from && cmd.usages.some(here)) out.push({ start: m.index, end: m.index + m[0].length });
      words.push(m[0]);
    }
    return out;
  });
}

const matchUsages = (cmd: Command, words: string[]) =>
  cmd.usages.filter((u) => {
    const slots = slotsOf(u, words);
    return words.every((w, i) => slots[i] && accepts(u, slots[i]!, w, words));
  });
function paramChoices(u: Usage, p: Param, line: string[] = []): Choice[] {
  if (p.kind === 'choice') return p.options.map((o) => ({ label: o, detail: '' }));
  if (p.kind === 'literal') return [{ label: p.text, detail: p.desc || u.description || u.format }];
  if (p.kind === 'option') return []; // 選項另外列（completionsAt）
  if (p.type === 'bool') return [{ label: 'true', detail: p.desc || '是' }, { label: 'false', detail: p.desc || '否' }];
  if (p.type === 'color') return colorChoices();
  const byPath = pathChoices(u, p.name, line);
  if (byPath) return byPath.choices;
  return refChoices(u, p.name, p.def);
}
// [名字] 可以選的值：指令卡上同名欄位列的、設定卡、資源；都沒有就列預設值
function refChoices(u: Usage, name: string, def?: string): Choice[] {
  const values = u.ownOptions.get(name) ?? (paramValues.get(name) ?? []).map((v): Choice => (v.title ? { label: v.value, detail: v.source, filter: v.filter, display: v.title, sub: v.value } : { label: v.value, detail: v.source }));
  return values.length > 0 || def === undefined ? values : [{ label: def, detail: '預設值' }];
}
// 路徑參數的值不對：「桃花沒有「xxx」這個表情」（不是路徑參數 = null）
function pathMessage(u: Usage, name: string, value: string, line: string[]) {
  const r = pathChoices(u, name, line);
  if (!r || r.choices.length === 0 || r.choices.some((c) => c.label === value)) return null;
  return `${r.filled.join('／')}沒有「${value}」這個${name}`;
}

export type ScriptProblem = { line: number; startColumn: number; endColumn: number; message: string };

export function checkScript(lines: string[]): ScriptProblem[] {
  const problems: ScriptProblem[] = [];
  lines.forEach((raw, index) => {
    if (HEADING.test(raw)) return;
    const text = codeOf(raw);
    const mark = (message: string, start: number, end: number) => problems.push({ line: index + 1, startColumn: start + 1, endColumn: end + 1, message });
    for (const p of rubyProblems(text)) mark(p.message, p.start, p.end);
    for (const line of lineParts(raw)) {
      const p = partProblem(line);
      if (p) mark(p.message, p.start, p.end);
    }
  });
  return problems;
}

// 一段指令或標籤的問題（沒問題 = null）
//   台詞後面的 #xxx 沒定義過也要標：ink 會把台詞裡的 # 都當成標籤
function partProblem(line: ParsedPart): { message: string; start: number; end: number } | null {
  const { text } = line;
  const cmd = findCommand(line.name);
  if (!cmd) return line.part.inline ? { message: `沒有「${line.name}」這個標籤（台詞裡的 # 會被當成標籤）`, start: line.indent, end: line.indent + line.name.length } : null;
  const re = /\S+/g;
  re.lastIndex = line.indent + line.name.length;
  const parts: { word: string; start: number }[] = [];
  for (let m = re.exec(text); m; m = re.exec(text)) parts.push({ word: m[0], start: m.index });
  // 第一個對不上任何寫法的段落標「參數錯誤」（後面的不再檢查）；都對但還缺必填的參數，指令名稱標「缺少參數」
  const all = parts.map((p) => p.word);
  const bad = parts.find((part, i) =>
    !matchUsages(cmd, all.slice(0, i)).some((u) => {
      const p = slotAt(u, all, i);
      return p && accepts(u, p, part.word, all);
    }),
  );
  if (bad) {
    // 打的是顯示名稱，但有好幾個叫這個名稱：要從清單選；名稱寫入別的欄位、那張卡還沒填：提醒去填
    const i = parts.indexOf(bad);
    const prev = all.slice(0, i);
    const usages = matchUsages(cmd, prev);
    const slot = (u: Usage) => slotAt(u, all, i) ?? undefined;
    const same = usages.map((u) => { const p = slot(u); return p ? noteMatches(u, p, bad.word) : []; }).find((hits) => hits.length > 1);
    const missing = usages.map((u) => missingValueOf(u, slot(u), bad.word)).find(Boolean);
    // 選項：寫了兩次、值不對
    const opt = usages.map((u) => optionOf(u, bad.word)).find(Boolean);
    const twice = opt && usages.some((u) => prev.some((w) => optionOf(u, w)?.key === opt.key));
    const color = usages.some((u) => { const p = slot(u); return p?.kind === 'ref' && p.type === 'color'; });
    // 路徑參數（資源/角色/{角色}/**/表情）：這個角色沒有這個表情
    const byPath = usages
      .map((u) => {
        const p = slot(u);
        if (p?.kind === 'ref') return pathMessage(u, p.name, bad.word, all);
        const v = p?.kind === 'option' && p.ref ? optionValue(p, bad.word) : null;
        return p?.kind === 'option' && p.ref && v ? pathMessage(u, p.ref, v, all) : null;
      })
      .find(Boolean);
    const message = byPath
      ? byPath
      : same
      ? `有 ${same.length} 個${same.every((h) => h.asset) ? '資源' : ''}叫「${bad.word}」，請從清單選`
      : missing
        ? `「${bad.word}」還沒填${missing}`
        : twice
          ? `「${opt.key}」寫了兩次`
          : opt && !opt.flag
            ? `「${opt.key}:」後面${opt.values ? `只能是 ${opt.values.join('／')}` : opt.ref ? `要從「${opt.ref}」的清單選` : opt.type === 'int' ? '要填整數' : opt.type === 'float' ? '要填數字' : opt.type === 'bool' ? '只能是 true／false' : opt.type === 'color' ? COLOR_HINT : '要填值'}`
            : color
              ? COLOR_HINT
              : '參數錯誤';
    return { message, start: bad.start, end: bad.start + bad.word.length };
  }
  const words = all;
  if (!matchUsages(cmd, words).some((u) => u.params.slice(positionalCount(u, words)).every((p) => p.kind === 'ref' && p.optional)))
    return { message: '缺少參數', start: line.indent, end: line.indent + line.name.length };
  return null;
}

// 劇本裡畫成方塊的字（兩種劇本編輯器共用）：start/end 是第幾個字（0 起算，end 不含）
//   asset：資源參數，顯示「立繪_桃花_一般」＋縮圖
//   card：參數是設定卡的名稱或欄位內容、或寫成 \名稱\（mark）；用區塊圖示的顏色，\ 藏起來
export type ScriptChip = {
  kind: 'asset' | 'card';
  start: number;
  end: number;
  label: string;
  image?: string; // 縮圖（資源的路徑）
  color?: string; // 區塊顏色名稱（沒有 = 灰色）
  tip: string;
  key: string; // 內容一樣就不用重畫
  mark: boolean; // \名稱\
  open: () => void; // Ctrl＋左鍵
};
const CHIP_HINT = 'Ctrl＋左鍵：開啟詳情　點一下：換別的　雙擊：改原文';
const assetChip = (start: number, end: number, a: Asset): ScriptChip => ({
  kind: 'asset',
  start,
  end,
  label: assetScriptTitle(a),
  image: a.image ? a.path : undefined,
  tip: `${a.name}\n${CHIP_HINT}`,
  key: `a${a.path}\u0000${assetScriptTitle(a)}\u0000${a.image}`,
  mark: false,
  open: () => openAsset(a.path),
});
// written：寫在檔案裡的字跟顯示的不一樣時（名稱寫入別的欄位：顯示 紗季、寫 saki），滑鼠提示標出來
const cardChip = (start: number, end: number, label: string, r: CardRef, mark: boolean, written?: string): ScriptChip => ({
  kind: 'card',
  start,
  end,
  label,
  color: r.color,
  tip: `${written ? `${written}\n` : ''}${r.where}\n${CHIP_HINT}`,
  key: `c${label}\u0000${r.id}\u0000${r.color}\u0000${r.where}\u0000${mark}`,
  mark,
  open: () => openCardById(r.section, r.id),
});

// 指令行的參數：資源、設定卡的名稱／欄位內容
function argChips(line: ParsedPart): ScriptChip[] {
  const { text } = line;
  const cmd = findCommand(line.name);
  if (!cmd) return [];
  const re = /\S+/g;
  re.lastIndex = line.indent + line.name.length;
  const parts: { word: string; start: number }[] = [];
  for (let m = re.exec(text); m; m = re.exec(text)) parts.push({ word: m[0], start: m.index });
  const out: ScriptChip[] = [];
  parts.forEach((part, i) => {
    const prev = parts.slice(0, i).map((p) => p.word);
    const end = part.start + part.word.length;
    for (const u of matchUsages(cmd, prev)) {
      const p = slotAt(u, [...prev, part.word], i);
      // 選項 角色:saki（<[角色]>、<角色:[角色]>）：方塊只蓋冒號後面的值
      const name = p?.kind === 'ref' ? p.name : p?.kind === 'option' && p.ref ? p.ref : null;
      const word = p?.kind === 'option' ? optionValue(p, part.word) : part.word;
      if (!name || !word || u.ownOptions.has(name)) continue;
      const start = end - word.length;
      const asset = findAsset(name, word);
      if (asset) return void out.push(assetChip(start, end, asset));
      const v = paramValues.get(name)?.find((v) => v.value === word && v.card);
      if (v?.card) return void out.push(v.title ? cardChip(start, end, v.title, v.card, false, v.value) : cardChip(start, end, word, v.card, false));
    }
  });
  return out;
}

// 一行裡 color 類型的值：start 是值的第一個字（選項 tint:red 是 red 的位置），css 是顏色
export function colorSpots(raw: string): { start: number; css: string }[] {
  const text = codeOf(raw);
  if (HEADING.test(text) || !lineKind(text)) return [];
  return lineParts(raw).flatMap((line) => {
    const cmd = findCommand(line.name);
    if (!cmd) return [];
    const re = /\S+/g;
    re.lastIndex = line.indent + line.name.length;
    const parts: { word: string; start: number }[] = [];
    for (let m = re.exec(line.text); m; m = re.exec(line.text)) parts.push({ word: m[0], start: m.index });
    const all = parts.map((p) => p.word);
    const out: { start: number; css: string }[] = [];
    parts.forEach((part, i) => {
      for (const u of matchUsages(cmd, all.slice(0, i))) {
        const p = slotAt(u, all, i);
        const value = p?.kind === 'ref' && p.type === 'color' ? part.word : p?.kind === 'option' && p.type === 'color' ? optionValue(p, part.word) : null;
        const css = value && colorCss(value);
        if (css) return void out.push({ start: part.start + part.word.length - value.length, css });
      }
    });
    return out;
  });
}

// \名稱\：中間剛好是設定過的名稱才算，對不上的反斜線當一般文字
function markChips(text: string): ScriptChip[] {
  const out: ScriptChip[] = [];
  for (let i = text.indexOf('\\'); i >= 0; ) {
    const j = text.indexOf('\\', i + 1);
    if (j < 0) break;
    const name = text.slice(i + 1, j);
    const ref = cardRefs.get(name);
    if (!ref) {
      i = j;
      continue;
    }
    out.push(cardChip(i, j + 1, name, ref, true));
    i = text.indexOf('\\', j + 1);
  }
  return out;
}

// 游標前面還沒寫完的 \名稱：回傳那個 \ 的位置（沒有 = -1；已經打了空白就不算）
function openMark(before: string) {
  let i = before.indexOf('\\');
  while (i >= 0) {
    const j = before.indexOf('\\', i + 1);
    if (j < 0) return /\s/.test(before.slice(i + 1)) ? -1 : i;
    i = cardRefs.has(before.slice(i + 1, j)) ? before.indexOf('\\', j + 1) : j;
  }
  return -1;
}

// 一行裡的方塊：指令行、標籤行看參數；標題看 \名稱\；台詞只看 \名稱\（後面接的標籤照原文顯示）；註解不算
export function scriptChips(raw: string): ScriptChip[] {
  const text = codeOf(raw);
  if (HEADING.test(text)) return markChips(text);
  const parts = lineParts(raw);
  if (lineKind(text)) return parts.flatMap(argChips);
  return markChips(parts.length ? text.slice(0, parts[0].part.start) : text);
}

// 一般劇本編輯器：資源參數打的是顯示名稱 → 打完（後面按了空白，或游標離開那一行）換成寫入的名稱
//   游標還碰著的那個字先不換（可能還在打）
export function fixDisplayNamesIn(editor: monaco.editor.IStandaloneCodeEditor) {
  let lastLine = editor.getPosition()?.lineNumber ?? 1;
  const fixLine = (lineNumber: number) => {
    const model = editor.getModel();
    if (!model || model.getLanguageId() !== LANGUAGE_ID || lineNumber > model.getLineCount()) return;
    const pos = editor.getPosition();
    const caret = pos && pos.lineNumber === lineNumber ? pos.column - 1 : -1;
    const fixes = displayNameFixes(model.getLineContent(lineNumber)).filter((f) => caret < f.start || caret > f.end);
    if (!fixes.length) return;
    editor.executeEdits(
      'vns-display-name',
      fixes.map((f) => ({ range: new monaco.Range(lineNumber, f.start + 1, lineNumber, f.end + 1), text: f.name })),
    );
  };
  editor.onDidChangeCursorPosition((e) => {
    const line = e.position.lineNumber;
    if (line === lastLine) return;
    const prev = lastLine;
    lastLine = line;
    setTimeout(() => fixLine(prev), 0);
  });
  editor.onDidChangeModelContent((e) => {
    if (e.isFlush) return; // 整個換掉（載入檔案）不處理
    setTimeout(() => fixLine(editor.getPosition()?.lineNumber ?? 1), 0);
  });
}

// 方塊的 class：資源淺藍；設定卡用區塊顏色（vns-chip-green…，沒設顏色 = 灰）
export const chipClass = (c: ScriptChip) => (c.kind === 'asset' ? '' : ` vns-card-chip vns-chip-${c.color ?? 'none'}`);

// 點了 \名稱\ 方塊：下一次打開的補齊清單要換掉整個方塊（一般劇本編輯器）
let replaceMarkNext = false;

// 一般劇本編輯器：方塊（資源參數、設定卡、\名稱\）——原文藏起來，畫成標籤，檔案裡存的還是原文
//   標籤是一整塊：游標左右移動直接跳過、Backspace／Delete 整個刪掉、選取時一起反白
//   點一下：打開清單換別的；雙擊：變回原文修改（游標離開就變回標籤）；Ctrl＋左鍵：開啟詳情
export function scriptChipsIn(editor: monaco.editor.IStandaloneCodeEditor) {
  const labels = editor.createDecorationsCollection();
  type Arg = { range: monaco.Range; chip: ScriptChip };
  let args: Arg[] = [];
  let open: { line: number; column: number } | null = null; // 雙擊打開、顯示原文的那一個（起點）
  const isOpen = (a: Arg) => !!open && open.line === a.range.startLineNumber && open.column === a.range.startColumn;
  const closedArgs = () => args.filter((a) => !isOpen(a));
  const scan = () => {
    const model = editor.getModel();
    args = [];
    if (!model || model.getLanguageId() !== LANGUAGE_ID) return;
    for (let n = 1; n <= model.getLineCount(); n++)
      for (const c of scriptChips(model.getLineContent(n))) args.push({ range: new monaco.Range(n, c.start + 1, n, c.end + 1), chip: c });
  };
  const paint = () => {
    const sel = editor.getSelection();
    // 游標離開打開的那一個 → 變回標籤
    if (open && sel) {
      const o = args.find(isOpen);
      if (!o || !monaco.Range.areIntersectingOrTouching(o.range, sel)) open = null;
    }
    labels.set(
      args.map((a): monaco.editor.IModelDeltaDecoration => {
        const { range, chip } = a;
        const hoverMessage = { value: chip.tip.replace('\n', '\n\n') };
        if (isOpen(a)) return { range, options: { inlineClassName: 'vns-asset-raw-open', hoverMessage } };
        const selected = !!sel && !sel.isEmpty() && sel.containsRange(range);
        return {
          range,
          options: {
            inlineClassName: 'vns-asset-hidden',
            inlineClassNameAffectsLetterSpacing: true,
            before: { content: chip.label, inlineClassName: `vns-asset-label${chipClass(chip)}${selected ? ' selected' : ''}`, cursorStops: monaco.editor.InjectedTextCursorStops.None },
            hoverMessage,
          },
        };
      }),
    );
  };
  const update = () => (scan(), paint());
  // 游標跑進關著的標籤中間：移到邊上，往哪邊走就移到哪邊
  let last = editor.getPosition();
  const skip = () => {
    const sel = editor.getSelection();
    const pos = editor.getPosition();
    const prev = last;
    last = pos;
    if (!sel || !pos || !sel.isEmpty()) return;
    const a = closedArgs().find((x) => x.range.startLineNumber === pos.lineNumber && x.range.startColumn < pos.column && pos.column < x.range.endColumn);
    if (!a) return;
    const { startColumn: s, endColumn: e } = a.range;
    const sameLine = prev && prev.lineNumber === pos.lineNumber;
    const column = sameLine && prev.column >= e ? s : sameLine && prev.column <= s ? e : pos.column - s < e - pos.column ? s : e;
    last = { lineNumber: pos.lineNumber, column } as monaco.Position;
    editor.setPosition({ lineNumber: pos.lineNumber, column });
  };
  const hitLabel = (e: monaco.editor.IEditorMouseEvent) => {
    const el = e.target.element;
    if (!el?.closest('.vns-asset-label') || !e.target.position) return null;
    const { lineNumber, column } = e.target.position;
    return closedArgs().find((a) => a.range.startLineNumber === lineNumber && column >= a.range.startColumn && column <= a.range.endColumn) ?? null;
  };
  let keep: monaco.Selection | null = null; // Ctrl＋按下前原本的游標
  let afterUp: (() => void) | null = null;
  const offs = [
    editor.onDidChangeModel(() => ((open = null), update())),
    editor.onDidChangeModelContent(update),
    editor.onDidChangeModelLanguage(update),
    editor.onDidChangeCursorSelection(() => (skip(), paint())),
    editor.onMouseDown((e) => {
      if (!e.event.leftButton) return;
      const hit = hitLabel(e);
      if (!hit) return;
      e.event.preventDefault();
      e.event.stopPropagation();
      if (e.event.ctrlKey || e.event.metaKey) {
        const before = keep;
        afterUp = () => before && editor.setSelection(before); // 游標留在原地
        hit.chip.open();
      } else if (e.event.detail >= 2) {
        // 雙擊：變回原文
        open = { line: hit.range.startLineNumber, column: hit.range.startColumn };
        afterUp = () => (editor.setPosition(hit.range.getEndPosition()), paint());
      } else {
        // 游標放在名稱前面打開清單，選了就換掉整個名稱
        afterUp = () => {
          replaceMarkNext = hit.chip.mark;
          editor.setPosition(hit.range.getStartPosition());
          editor.trigger('asset-label', 'editor.action.triggerSuggest', {});
        };
      }
    }),
    editor.onMouseUp(() => {
      const run = afterUp;
      afterUp = null;
      run?.();
    }),
    // 雙擊打開的原文：Enter／Esc 結束修改（補齊清單開著時讓給清單）、離開編輯器也結束
    editor.onKeyDown((e) => {
      if (!open || (e.keyCode !== monaco.KeyCode.Enter && e.keyCode !== monaco.KeyCode.Escape) || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
      if (editor.getDomNode()?.querySelector('.suggest-widget.visible')) return;
      const o = args.find(isOpen);
      open = null;
      e.preventDefault();
      e.stopPropagation();
      if (o) editor.setPosition(o.range.getEndPosition());
      paint();
    }),
    editor.onDidBlurEditorText(() => {
      if (!open) return;
      open = null;
      paint();
    }),
    editor.onKeyDown((e) => {
      const back = e.keyCode === monaco.KeyCode.Backspace;
      if ((!back && e.keyCode !== monaco.KeyCode.Delete) || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
      const sels = editor.getSelections();
      const pos = editor.getPosition();
      if (!pos || sels?.length !== 1 || !sels[0].isEmpty()) return;
      const a = closedArgs().find((x) => x.range.startLineNumber === pos.lineNumber && (back ? x.range.endColumn : x.range.startColumn) === pos.column);
      if (!a) return;
      e.preventDefault();
      e.stopPropagation();
      editor.executeEdits('asset-label', [{ range: a.range, text: '' }]);
    }),
  ];
  editor.getContainerDomNode().addEventListener('mousedown', (e) => void (keep = e.ctrlKey || e.metaKey ? editor.getSelection() : null), true);
  // 補全清單從標籤前面打開時，選了要換掉整個名稱（不是插在前面）
  editor.updateOptions({ suggest: { insertMode: 'replace' } });
  const offData = onScriptDataChange(update);
  update();
  editor.onDidDispose(() => (offs.forEach((d) => d.dispose()), offData()));
}

function validate(model: monaco.editor.ITextModel) {
  const problems = model.getLanguageId() === LANGUAGE_ID ? checkScript(model.getLinesContent()) : [];
  const markers = problems.map(({ line, ...p }) => ({ ...p, severity: monaco.MarkerSeverity.Error, startLineNumber: line, endLineNumber: line }));
  monaco.editor.setModelMarkers(model, LANGUAGE_ID, markers);
}

type ScriptView = { el: () => HTMLElement; reveal: (line: number, column: number, endColumn?: number) => void };
const scriptViews = new Map<string, Set<ScriptView>>();
// Notion 式劇本編輯器登記自己（回傳取消登記的函式）
export function registerScriptView(fileId: string, view: ScriptView) {
  const set = scriptViews.get(fileId) ?? scriptViews.set(fileId, new Set()).get(fileId)!;
  set.add(view);
  return () => void set.delete(view);
}

export function revealInEditor(fileId: string, line: number, column: number, endColumn?: number, tries = 30) {
  const view = [...(scriptViews.get(fileId) ?? [])].find((v) => v.el().offsetParent !== null);
  if (view) return view.reveal(line, column, endColumn);
  const editor = monaco.editor.getEditors().find((e) => e.getModel()?.uri.path.replace(/^\//, '') === fileId && e.getContainerDomNode().offsetParent !== null);
  if (!editor) return void (tries > 0 && setTimeout(() => revealInEditor(fileId, line, column, endColumn, tries - 1), 50));
  if (endColumn) editor.setSelection({ startLineNumber: line, startColumn: column, endLineNumber: line, endColumn });
  else editor.setPosition({ lineNumber: line, column });
  editor.revealLineInCenterIfOutsideViewport(line);
  editor.focus();
}

// 看這一行最後一段指令或標籤（台詞後面的標籤也算）
function missingLabel(text: string): { label: string; more: number } | null {
  const line = lineParts(text).pop();
  const cmd = line && findCommand(line.name);
  if (!line || !cmd) return null;
  let done = line.words;
  let usages = matchUsages(cmd, done);
  if (usages.length === 0 && !line.endsWithSpace) {
    done = line.words.slice(0, -1);
    usages = matchUsages(cmd, done);
  }
  // 只提示還沒寫的照順序參數（< > 選項可以不寫，不提示）
  if (usages.length === 0 || usages.some((u) => u.params.length <= positionalCount(u, done))) return null;
  const rests = [...new Set(usages.map((u) => u.params.slice(positionalCount(u, done)).map(paramLabel).join('  ')))];
  return { label: rests[0], more: rests.length - 1 };
}

// 標題：「= 大」「== 中」「=== 小」（=後面要有空白），前面加 // 是被註解掉的標題（大綱仍會列出）。群組：縮排、//、=們、空白、文字
export const HEADING = /^(\s*)(\/\/)?(={1,3})(?!=)(\s+)(.*)$/;

const headingLevel = (line: string) => HEADING.exec(line)?.[3].length ?? 0;
export const scriptHeadings = (lines: string[]) =>
  lines.flatMap((line, i) => {
    const m = HEADING.exec(line);
    return m ? [{ level: m[3].length, text: m[5].trim(), pos: i + 1 }] : [];
  });

export function setHeadingLevel(line: string, level: number): string {
  const m = HEADING.exec(line);
  const indent = /^\s*/.exec(line)![0];
  const text = m ? m[5] : line.trim();
  const comment = m?.[2] ?? '';
  if (level === 0) return comment ? `${indent}// ${text}` : indent + text;
  return `${indent}${comment}${'='.repeat(level)} ${text}`;
}

// 補齊：before = 這一行游標前面的文字；from = 要被取代的那一段從第幾個字開始（0 起算）
// 行首打指令名稱時列出指令；指令後面列出這個位置的參數可以選什麼（retrigger = 選完還有下一個參數，要接著再開清單）
const usageNote = (u: Usage) => {
  const note = u.description || u.params.flatMap((p) => (p.kind === 'literal' && p.desc ? [`${p.text} ${p.desc}`] : [])).join('、');
  return note ? `${u.format}：${note}` : u.format;
};

// 打 \ 先選的分類：key = 那個 \ 之前（含）的文字，游標還在同一個 \ 後面才算數
type MarkPick = { section: CardSectionId; key: string };
let markPick: MarkPick | null = null;
export const pickMarkSection = (pick: MarkPick) => void (markPick = pick);

export type ScriptCompletion = {
  kind: 'command' | 'value' | 'mark' | 'category'; // mark：\名稱\ 的名稱（換掉方塊時用 insertText，不用 label）；category：\ 後面先選的分類
  label: string;
  detail: string;
  documentation?: string;
  insertText: string;
  retrigger: boolean;
  filterText?: string;
  display?: string; // 清單上顯示的字（沒有 = label）
  sub?: string; // display 旁邊的小字
  color?: string; // 分類：區塊圖示的顏色
  swatch?: string; // color 類型的值：CSS 顏色（清單上畫色塊）
  pick?: MarkPick; // 分類：選了之後列出這個分類的名稱
};
// \名稱\ 可以選的名稱；wrapped = 換掉整個方塊（插入的字含前後的 \）；section = 只列這個分類的
export const markCompletions = (wrapped: boolean, section?: CardSectionId) =>
  [...cardRefs]
    .filter(([, r]) => !section || r.section === section)
    .map(([name, r]): ScriptCompletion => ({ kind: 'mark', label: name, detail: r.where, insertText: wrapped ? `\\${name}\\` : `${name}\\`, retrigger: false }));
// 方塊 \名稱\ 是哪個分類的（點方塊換名稱時只列同一類）
export const markSectionOf = (wrapped: string) => cardRefs.get(wrapped.slice(1, -1))?.section;
// 只打了 \：先列有名稱的分類
function markSections(key: string): ScriptCompletion[] {
  const count = new Map<CardSectionId, number>();
  for (const r of cardRefs.values()) count.set(r.section, (count.get(r.section) ?? 0) + 1);
  return [...count].map(([section, n]) => ({
    kind: 'category',
    label: sectionMeta(section).title,
    detail: `${n} 個`,
    insertText: '',
    retrigger: true,
    color: sectionDef(section)?.color,
    pick: { section, key },
  }));
}

// mark：正在打 \名稱（不是指令）
export function completionsAt(before: string): { from: number; items: ScriptCompletion[]; mark?: boolean } {
  const none = { from: before.length, items: [] };
  if (before.includes('//')) return none; // 在註解裡
  const line = lineParts(before).pop(); // 游標所在的那一段（台詞後面的標籤也算）
  if (!line) {
    const m = openMark(before);
    if (m < 0) return (markPick = null), none;
    // 選過分類就只列那一類；沒選分類又還沒打字先列分類；直接打字就在全部名稱裡找
    const key = before.slice(0, m + 1);
    const section = markPick?.key === key ? markPick.section : undefined;
    if (!section) markPick = null;
    const items = section || before.length > m + 1 ? markCompletions(false, section) : markSections(key);
    return { from: m + 1, items, mark: true };
  }
  if (line.rest === '') {
    // 打 # 只列標籤，打 @ 等等只列指令
    const items = commands.filter((c) => isTagName(c.name) === line.part.tag).map((c): ScriptCompletion => {
      const hasParams = c.usages.some((u) => u.params.length > 0 || u.opts.length > 0);
      return {
        kind: 'command',
        label: c.name,
        detail: c.usages.length > 1 ? `${c.usages[0].format}（共 ${c.usages.length} 種寫法）` : c.usages[0].format,
        documentation: [c.description, ...c.usages.map(usageNote)].filter(Boolean).join('\n'),
        insertText: hasParams ? `${c.name} ` : c.name,
        retrigger: hasParams,
      };
    });
    return { from: line.indent, items };
  }
  const cmd = findCommand(line.name);
  if (!cmd) return none;
  const typing = line.endsWithSpace ? '' : (line.words[line.words.length - 1] ?? '');
  const done = line.endsWithSpace ? line.words : line.words.slice(0, -1);
  const merged = new Map<string, { choice: Choice; hasMore: boolean; open?: boolean }>();
  const add = (c: Choice, hasMore: boolean, open = false) => {
    const seen = merged.get(c.label);
    if (seen) seen.hasMore ||= hasMore;
    else merged.set(c.label, { choice: c, hasMore, open });
  };
  for (const u of matchUsages(cmd, done)) {
    const pos = positionalCount(u, done);
    const left = unusedOptions(u, done);
    const p = u.params[pos];
    // 正在打 in:…：列出這個選項可以填的值
    const typingOpt = left.find((o) => !o.flag && typing.startsWith(`${o.key}:`));
    if (typingOpt) {
      const more = left.length > 1 || u.params.length > pos;
      if (typingOpt.type === 'color') {
        for (const c of colorChoices()) add({ ...c, label: `${typingOpt.key}:${c.label}` }, more);
        continue;
      }
      if (typingOpt.ref) {
        const k = `${typingOpt.key}:`;
        const choices = pathChoices(u, typingOpt.ref, done)?.choices ?? refChoices(u, typingOpt.ref);
        for (const c of choices)
          add({ ...c, label: k + c.label, ...(c.display && { display: k + c.display }), ...(c.filter && { filter: `${k}${c.label} ${c.filter}` }) }, more);
        continue;
      }
      const values = typingOpt.values ?? (typingOpt.type === 'bool' ? ['true', 'false'] : []);
      for (const v of values) add({ label: `${typingOpt.key}:${v}`, detail: typingOpt.desc ?? '' }, more);
      continue;
    }
    if (p) for (const c of paramChoices(u, p, done)) add(c, u.params.length > pos + 1 || left.length > 0);
    // 必填的都寫了：列出還沒用過的選項
    if (u.params.slice(pos).every((x) => x.kind === 'ref' && x.optional))
      for (const o of left) {
        const detail = [o.desc, o.flag ? '' : o.values ? o.values.join('／') : o.ref ? `[${o.ref}]` : o.type].filter(Boolean).join('　') || '選項';
        if (o.flag) add({ label: o.key, detail }, left.length > 1 || u.params.length > pos);
        else add({ label: `${o.key}:`, detail }, true, true);
      }
  }
  // open：選項名稱（in:）插入後不加空白，直接接著列出值
  const items = [...merged.values()].map(({ choice: c, hasMore, open }): ScriptCompletion => ({
    kind: 'value',
    label: c.label,
    detail: c.detail,
    insertText: open ? c.label : hasMore ? `${c.label} ` : c.label,
    retrigger: hasMore,
    ...(c.filter && { filterText: c.filter }),
    ...(c.display && { display: c.display }),
    ...(c.sub && { sub: c.sub }),
    ...(c.swatch && { swatch: c.swatch }),
  }));
  return { from: before.length - typing.length, items };
}

// 行尾的參數提示：這一行（不含 // 註解）還缺哪些參數；more = 另外還有幾種寫法
export const missingHint = (line: string) => missingLabel(codeOf(line));

const hintIds = new WeakMap<monaco.editor.ITextModel, string[]>();

const hintClasses = new Map<string, string>();
let hintSheet: CSSStyleSheet | null = null;
function hintClass(label: string, more: number) {
  const key = `${label}\u0000${more}`;
  let cls = hintClasses.get(key);
  if (!cls) {
    cls = `vns-h${hintClasses.size}`;
    hintClasses.set(key, cls);
    sheet().insertRule(`.monaco-editor .${cls}::before { content: ${JSON.stringify(label)}; }`);
    if (more > 0) sheet().insertRule(`.monaco-editor .${cls}::after { content: "+${more}"; }`);
  }
  return cls;
}
function sheet() {
  if (!hintSheet) {
    const style = document.createElement('style');
    document.head.appendChild(style);
    hintSheet = style.sheet!;
  }
  return hintSheet;
}

function showHints(model: monaco.editor.ITextModel) {
  const decorations: monaco.editor.IModelDeltaDecoration[] = [];
  if (model.getLanguageId() === LANGUAGE_ID) {
    for (let n = 1; n <= model.getLineCount(); n++) {
      const full = model.getLineContent(n);
      const level = headingLevel(full);
      if (level) {
        decorations.push({ range: new monaco.Range(n, 1, n, 1), options: { isWholeLine: true, className: `vns-h${level}-line` } });
        continue;
      }
      const text = codeOf(full); // 有註解時，提示畫在註解前面
      const hint = missingLabel(text);
      if (!hint) continue;
      const end = text.length + 1;
      const cls = ['vns-hint', hintClass(hint.label, hint.more), text !== full ? 'vns-hint-before-comment' : ''].filter(Boolean).join(' ');
      decorations.push({ range: new monaco.Range(n, end, n, end), options: { showIfCollapsed: true, afterContentClassName: cls } });
    }
  }
  hintIds.set(model, model.deltaDecorations(hintIds.get(model) ?? [], decorations));
}

function refresh(model: monaco.editor.ITextModel) {
  if (model.isDisposed()) return;
  showHints(model);
  validate(model);
}

let registered = false;

// 程式碼式編輯器的上色：指令的開頭看指令卡的用法，改了就重設
//   @指令：名稱＋參數；# 標籤（自己一行或接在台詞後面）：淡色
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
function setTokenizer() {
  const cmd = commandPrefixes().filter((p) => p !== TAG).map(escapeRe).join('|');
  const rules: monaco.languages.IMonarchLanguageRule[] = [
    [/^\s*===(?!=)\s.*/, 'heading3'],
    [/^\s*==(?!=)\s.*/, 'heading2'],
    [/^\s*=(?!=)\s.*/, 'heading1'],
    [/\/\/.*/, 'comment'],
    ...(cmd ? [[new RegExp(`^(\\s*)((?:${cmd})(?:[^\\s/]|\\/(?!\\/))*)((?:[^/]|\\/(?!\\/))*)`), ['', 'command', 'argument']] as monaco.languages.IMonarchLanguageRule] : []),
    [/#(?:[^#/]|\/(?!\/))*/, 'tag'],
    [/(?:[^#/]|\/(?!\/))+/, ''],
  ];
  monaco.languages.setMonarchTokensProvider(LANGUAGE_ID, { tokenizer: { root: rules } });
}

const PICK_SECTION_CMD = 'vns.pickMarkSection';
export function registerScriptLanguage() {
  if (registered) return;
  registered = true;
  monaco.languages.register({ id: LANGUAGE_ID, extensions: ['.vns'] });
  monaco.languages.setLanguageConfiguration(LANGUAGE_ID, { comments: { lineComment: '//' } });
  setTokenizer();
  // 配色：指令、參數、註解、大中小標題、標籤（深色、淺色、高對比各一套）
  const themes = [
    ['vn-dark', 'vs-dark', 'C586C0 9CDCFE 6A9955 E2C08D 7FB4E0 C8C8C8 8C8C8C'],
    ['vn-light', 'vs', 'AF00DB 0451A5 008000 9A6700 0451A5 444444 8A8A8A'],
    ['vn-hc', 'hc-black', 'E4A0FF 9CDCFE 7CA668 FFD700 9CDCFE FFFFFF C0C0C0'],
  ] as const;
  for (const [name, base, colors] of themes) {
    const rules = ['command', 'argument', 'comment', 'heading1', 'heading2', 'heading3', 'tag'].map((token, i) => ({
      token,
      foreground: colors.split(' ')[i],
      ...(i !== 1 && i !== 2 && i !== 6 && { fontStyle: 'bold' }),
    }));
    monaco.editor.defineTheme(name, { base, inherit: true, rules, colors: {} });
  }
  // 選了 \ 後面的分類：記住分類，再打開清單列出那一類的名稱
  monaco.editor.registerCommand(PICK_SECTION_CMD, (_accessor, pick: MarkPick) => {
    pickMarkSection(pick);
    monaco.editor.getEditors().find((e) => e.hasTextFocus())?.trigger('vns', 'editor.action.triggerSuggest', {});
  });
  monaco.languages.registerCompletionItemProvider(LANGUAGE_ID, {
    triggerCharacters: [' ', '\\', ...'#@$%&*!~^+-:;?.,<>'], // 指令的開頭符號不固定（看指令卡），常見的符號都會打開清單
    provideCompletionItems(model, position) {
      const lineText = model.getLineContent(position.lineNumber);
      const before = lineText.slice(0, position.column - 1);
      const after = lineText.slice(position.column - 1);
      // 點了 \名稱\ 方塊：游標在方塊前面，選了就換掉整個方塊
      const wrap = replaceMarkNext ? /^\\[^\\]+\\/.exec(after) : null;
      replaceMarkNext = false;
      const { from, items, mark } = wrap ? { from: before.length, items: markCompletions(true, markSectionOf(wrap[0])), mark: true } : completionsAt(before);
      const insert = new monaco.Range(position.lineNumber, from + 1, position.lineNumber, position.column);
      // 游標後面還接著字（例如點了資源標籤，游標在名稱前面）：選了就換掉整個字，不補空白、不再跳下一個
      //   \名稱\：換到後面那個 \ 為止
      const rest = wrap ? wrap[0].length : mark ? (/^[^\\\s]*\\/.exec(after)?.[0].length ?? 0) : /^[^\s]*/.exec(after)![0].length;
      const range = { insert, replace: insert.setEndPosition(position.lineNumber, position.column + rest) };
      const { Keyword, Value, Reference, Folder } = monaco.languages.CompletionItemKind;
      return {
        incomplete: !!mark, // \ 後面打字要重算（分類清單 → 全部名稱）
        suggestions: items.map(({ display, sub, color: _color, pick, ...c }, i) => ({
          ...c,
          ...(rest > 0 && c.kind !== 'mark' && { insertText: c.label }),
          // 資源顯示「立繪_桃花_一般」，旁邊小字是寫入的名稱，最右邊是路徑；寫進去的是 insertText
          label: display ? { label: display, detail: sub && ` ${sub}`, description: c.detail } : c.label,
          ...(display && { detail: undefined }),
          filterText: c.filterText ?? c.label,
          kind: c.kind === 'command' ? Keyword : c.kind === 'mark' ? Reference : c.kind === 'category' ? Folder : Value,
          command: pick
            ? { id: PICK_SECTION_CMD, title: '', arguments: [pick] }
            : c.retrigger && rest === 0
              ? { id: 'editor.action.triggerSuggest', title: '' }
              : undefined,
          range,
          sortText: String(i).padStart(4, '0'), // 照欄位裡寫的順序排，不要被改成字母順序
        })),
      };
    },
  });
  const watch = (model: monaco.editor.ITextModel) => {
    refresh(model);
    model.onDidChangeContent(() => refresh(model));
    model.onDidChangeLanguage(() => refresh(model));
  };
  monaco.editor.getModels().forEach(watch);
  monaco.editor.onDidCreateModel(watch);
}

export const FIXED_COMMAND_FIELDS: { name: string; description: string }[] = [
  {
    name: '用法',
    description:
      '這個指令的各種寫法：一行寫一種；字後面緊接冒號是那個字的說明，[ ] 裡冒號後面是參數說明，空白加冒號是整行說明，例如\n#fade in：淡入 [time:int?：漸變時間]\n< > 是選項：可以不寫、順序不限，例如\n@bg [background] <in:cut/fade> <dur:float> <nowait:不等演出結束>',
  },
  { name: '說明', description: '這個指令是做什麼的：會顯示在劇本的補齊清單裡' },
  {
    name: '預覽',
    description:
      '這個指令在預覽（F5）裡做什麼：一行一個效果，選用哪個參數的值；可以選好幾個參數，用第一個有填的，例如\n名字 [show] [角色]：有寫 show 就顯示 show，沒有就顯示角色的名稱',
  },
];

// ── 預覽效果：指令卡「預覽」欄位寫的（背景 [背景]、CG [cg]、名字 [show] [角色]、立繪 [表情] 角色 [角色] 位置 [at] 拿掉 [out]、說話 [角色]） ──
//   一行一個效果；後面可以寫好幾個參數，用第一個有填的
//   立繪：一個角色一份（「角色」參數分辨是誰；沒選就用圖片分辨），再下一次指令 = 換圖或換位置；位置填 left/center/right、左/中/右
//   劇本裡寫了「拿掉」的選項（out、out:fade）或值寫 none／off／關閉 = 拿掉
export type PreviewKind = 'bg' | 'cg' | 'name' | 'sprite' | 'speak' | 'bg-off' | 'cg-off';
export const PREVIEW_KINDS: { kind: PreviewKind; label: string; desc: string; hidden?: boolean }[] = [
  { kind: 'bg', label: '背景', desc: '換背景圖（參數的值是資源圖片）' },
  { kind: 'cg', label: 'CG', desc: '顯示 CG，蓋在背景和立繪上' },
  { kind: 'name', label: '名字', desc: '這一句的名字（設定卡的值顯示卡片名稱）' },
  { kind: 'sprite', label: '立繪', desc: '顯示立繪：一個角色一份，再下一次指令就換圖或換位置' },
  { kind: 'speak', label: '說話', desc: '誰在說話：說話者原大原色、排在最前，其他人縮小壓暗（值要跟立繪的「角色」一樣）' },
  // 舊的寫法：照樣讀得懂，選單不列
  { kind: 'cg-off', label: 'CG 關閉', desc: '拿掉 CG', hidden: true },
  { kind: 'bg-off', label: '背景 關閉', desc: '拿掉背景圖', hidden: true },
];
// who：立繪是哪個角色的參數；pos：立繪位置的參數；off：劇本寫了這個選項（out、out:fade）就拿掉
export type PreviewRule = { kind: PreviewKind; params: string[]; who?: string; pos?: string; off?: string };
const RULE_WORDS = ['角色', '位置', '拿掉'] as const;
export function parsePreviewRules(text: string): PreviewRule[] {
  const out: PreviewRule[] = [];
  for (const line of linesOf(text)) {
    const m = /^(\S+)\s*(.*)$/.exec(line);
    if (!m) continue;
    const off = /^(關閉|off)$/i.test(m[2].trim());
    const k = PREVIEW_KINDS.find((x) => x.label.split(' ')[0].toLowerCase() === m[1].toLowerCase() && x.kind.endsWith('-off') === off);
    if (!k) continue;
    if (off) {
      out.push({ kind: k.kind, params: [] });
      continue;
    }
    // 「角色 [x]」「位置 [x]」「拿掉 [x]」：關鍵字在 [ ] 外面（[角色] 這種參數名稱不算）
    const parts = ` ${m[2]}`.split(/\s+(角色|位置|拿掉)\s*(?=\[)/);
    const refs = (t = '') => [...t.matchAll(/\[([^\[\]]+)\]/g)].map((x) => x[1].trim());
    const seg: Partial<Record<(typeof RULE_WORDS)[number], string>> = {};
    for (let i = 1; i < parts.length; i += 2) seg[parts[i] as (typeof RULE_WORDS)[number]] = refs(parts[i + 1])[0];
    const r: PreviewRule = { kind: k.kind, params: refs(parts[0]) };
    if (k.kind === 'sprite') (r.who = seg['角色'] ?? ''), (r.pos = seg['位置'] ?? '');
    if (seg['拿掉'] && (k.kind === 'bg' || k.kind === 'cg' || k.kind === 'sprite')) r.off = seg['拿掉'];
    out.push(r);
  }
  return out;
}
export const previewRuleText = (r: PreviewRule) =>
  [
    PREVIEW_KINDS.find((k) => k.kind === r.kind)!.label,
    ...r.params.filter(Boolean).map((p) => `[${p}]`),
    ...(r.kind === 'sprite' && r.who ? ['角色', `[${r.who}]`] : []),
    ...(r.kind === 'sprite' && r.pos ? ['位置', `[${r.pos}]`] : []),
    ...(r.off && (r.kind === 'bg' || r.kind === 'cg' || r.kind === 'sprite') ? ['拿掉', `[${r.off}]`] : []),
  ].join(' ');
// 指令卡用法裡所有的選項名稱（含開關 <out>）和固定字（@cg out）：「拿掉」選單用
export function cardOptionNames(card: Card): string[] {
  const out = new Set<string>();
  for (const line of [card.name, ...linesOf(fieldOf(card, '用法'))]) {
    const { params, opts } = parseUsage(line);
    for (const o of opts) out.add(o.key);
    for (const p of params) if (p.kind === 'literal') out.add(p.text); // 固定字（@cg out 的 out）
  }
  return [...out];
}
// 指令卡用法裡所有可以拿值的參數：[名字]、<[名字]>、<show:string> 的 show
export function cardParamNames(card: Card): string[] {
  const out = new Set<string>();
  for (const line of [card.name, ...linesOf(fieldOf(card, '用法'))]) {
    const { params, opts } = parseUsage(line);
    for (const p of params) if (p.kind === 'ref') out.add(p.name);
    for (const o of opts) if (!o.flag) out.add(o.ref ?? o.key);
  }
  return [...out];
}
export type SpritePos = 'left' | 'center' | 'right';
export type PreviewEffect =
  | { kind: 'bg' | 'cg'; value: string; image?: string } // image：資源的路徑（找不到圖 = 沒有）
  | { kind: 'bg-off' | 'cg-off' }
  // 立繪：who = 角色（沒選角色參數 = 用圖片分辨）；沒寫的（圖片、位置）維持原樣
  | { kind: 'sprite'; who?: string; value?: string; image?: string; pos?: SpritePos }
  | { kind: 'sprite-off'; who?: string; value?: string; pos?: SpritePos } // 都沒有 = 全部拿掉
  | { kind: 'speak'; who: string }
  | { kind: 'name'; value: string; name: string }; // name：顯示的名字（設定卡的名稱）
const isOff = (v: string) => /^(none|off|關閉)$/i.test(v);
const spritePos = (v = ''): SpritePos => (/^(left|l|左)$/i.test(v) ? 'left' : /^(right|r|右)$/i.test(v) ? 'right' : 'center');
// 參數值 → 圖片：先找同名類別的資源，再找任何類別裡檔名或寫入名稱一樣的圖片
//   參數欄位寫了資料夾路徑（資源/character/{角色}）：照同一行填的值，只在那個資料夾找，找不到就是沒有
//   沒寫路徑：同名的圖好幾張時，挑資料夾名稱（或備註）對到同一行別的值的（momoka、桃花）
function previewImage(u: Usage | undefined, line: string[], param: string, value: string) {
  const fits = (a: Asset) => a.image && !a.missing && (a.name === value || a.label === value);
  const all = assetTree.categories.flatMap((c) => c.assets).filter(fits);
  const pattern = u?.paths.get(param);
  if (pattern) {
    const { segs } = pathSegs(pattern, (n) => lineValueOf(u!, line, n));
    return all.find((a) => inPath(segs, [a.category, ...a.folder.split('/').filter(Boolean)]))?.path;
  }
  const own = findAsset(param, value);
  if (own?.image && !own.missing) return own.path;
  const hints = new Set<string>();
  for (const w of line) {
    const v = w.includes(':') ? w.slice(w.indexOf(':') + 1) : w;
    if (!v || v === value) continue;
    hints.add(v);
    for (const list of paramValues.values()) for (const x of list) if (x.value === v && x.title) hints.add(x.title);
  }
  const score = (a: Asset) => [a.category, ...a.folder.split('/').filter(Boolean), ...placeTitles(a)].filter((d) => hints.has(d)).length;
  return all.reduce<Asset | undefined>((best, a) => (!best || score(a) > score(best) ? a : best), undefined)?.path;
}
// 一個指令或標籤（「@bg 咖啡廳 in:fade」）在預覽裡的效果
export function previewEffects(text: string): PreviewEffect[] {
  const [name, ...words] = text.trim().split(/\s+/);
  const cmd = name ? findCommand(name) : undefined;
  if (!cmd?.preview.length) return [];
  const u = matchUsages(cmd, words)[0] ?? cmd.usages[0];
  const valueOf = (p: string) => (u ? lineValueOf(u, words, p) : undefined);
  const out: PreviewEffect[] = [];
  for (const r of parsePreviewRules(cmd.preview.join('\n'))) {
    if (r.kind === 'bg-off' || r.kind === 'cg-off') {
      out.push({ kind: r.kind });
      continue;
    }
    // 第一個有填的參數
    const param = r.params.find((p) => valueOf(p) !== undefined);
    const value = param ? valueOf(param)! : undefined;
    const removing = !!r.off && words.some((w) => w === r.off || w.startsWith(`${r.off}:`)); // 劇本寫了「拿掉」的選項（out、out:fade）
    if (r.kind === 'sprite') {
      const who = r.who ? valueOf(r.who) : undefined;
      const posWord = r.pos ? valueOf(r.pos) : undefined;
      const pos = posWord !== undefined ? spritePos(posWord) : undefined;
      if (removing || (value !== undefined && isOff(value))) out.push({ kind: 'sprite-off', ...(who !== undefined && { who }), ...(value !== undefined && !isOff(value) && { value }), ...(pos && { pos }) });
      else if (who !== undefined || value !== undefined)
        out.push({ kind: 'sprite', ...(who !== undefined && { who }), ...(value !== undefined && param && { value, image: previewImage(u, words, param, value) }), ...(pos && { pos }) });
      continue;
    }
    if (removing) {
      if (r.kind === 'bg' || r.kind === 'cg') out.push({ kind: r.kind === 'bg' ? 'bg-off' : 'cg-off' });
      continue;
    }
    if (value === undefined || !param) continue;
    if (r.kind === 'name') out.push({ kind: 'name', value, name: (paramValues.get(param) ?? []).find((v) => v.value === value && v.title)?.title ?? value });
    else if (r.kind === 'speak') out.push({ kind: 'speak', who: value });
    else if (r.kind === 'bg' || r.kind === 'cg') out.push(isOff(value) ? { kind: r.kind === 'bg' ? 'bg-off' : 'cg-off' } : { kind: r.kind, value, image: previewImage(u, words, param, value) });
  }
  return out;
}

export function commandSpecialFields(card: Card): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of FIXED_COMMAND_FIELDS) out.set(f.name, f.description);
  for (const name of cardRefNames(card))
    if (!out.has(name))
      out.set(name, `參數 [${name}] 可以選的值：一行一個，冒號後面是說明，例如\nblack：黑色\n\n或寫資料夾路徑（打「資」會列出來），例如\n資源/角色/{角色}/**/表情`);
  return out;
}

export function usedParams(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const cmd of commands)
    for (const p of cmd.usages.flatMap((u) => u.params)) {
      if (p.kind !== 'ref') continue;
      const list = out.get(p.name) ?? out.set(p.name, []).get(p.name)!;
      if (!list.includes(cmd.name)) list.push(cmd.name);
    }
  return out;
}

export const definedParams = () => paramSources;

// 指令卡格式裡的 [ ]：畫成標籤用。位置都是字的位置（0 起算，to 不含）
export type BracketPart = {
  from: number; // [ 的位置
  to: number; // ] 後面
  name: string;
  nameFrom: number;
  nameTo: number;
  type?: string; // 照寫的（string 不換成 text）
  typeFrom?: number;
  typeTo?: number;
  rest: string; // 類型後面的部分（?、=預設值、：說明）
  title: string; // 名稱要顯示的字（資源類別有顯示名稱就用顯示名稱）
  sources: string[]; // 這個參數的值從哪來
  assetCategory: boolean;
};
export function bracketParts(text: string): BracketPart[] {
  const out: BracketPart[] = [];
  const re = /\[([^\[\]\n]*)\]/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const inner = m[1];
    const head = new RegExp(`^([^:?=：]*)(?::(${TYPE_RE}))?`).exec(inner)!;
    const name = head[1];
    const nameFrom = m.index + 1;
    const trimmed = name.trim();
    const assetCategory = assetCategoryNames.has(trimmed);
    out.push({
      from: m.index,
      to: m.index + m[0].length,
      name,
      nameFrom,
      nameTo: nameFrom + name.length,
      ...(head[2] && { type: head[2], typeFrom: nameFrom + name.length + 1, typeTo: nameFrom + name.length + 1 + head[2].length }),
      rest: inner.slice(head[0].length),
      title: (assetCategory && placeTitles({ category: trimmed, folder: '' })[0]) || name,
      sources: paramSources.get(trimmed) ?? [],
      assetCategory,
    });
  }
  return out;
}
// 點了標籤的名稱或類型：可以換成哪些（insert 只換那一段）
export const paramNameChoices = () => [...paramSources].map(([name, from]) => ({ label: name, detail: from.join('、'), insert: name }));
export const paramTypeChoices = () => PARAM_TYPES.map((t) => ({ label: t.name, detail: t.desc, insert: t.name }));

export function bracketSuggest(value: string, caret: number) {
  // 游標在 [ ] 或 < >（選項）裡：選項只列類型
  const square = value.lastIndexOf('[', caret - 1);
  const angle = value.lastIndexOf('<', caret - 1);
  const option = angle > square;
  const open = option ? angle : square;
  if (open < 0 || /[\]>]/.test(value.slice(open, caret))) return null;
  const typing = value.slice(open + 1, caret);
  // 打到 [名字: 或 <名字: 之後：列出類型
  const typed = /^[^\s:=?：]+:([a-z]*)$/.exec(typing);
  if (typed) {
    const start = caret - typed[1].length;
    const end = start + (/^[a-z]*/.exec(value.slice(start))?.[0].length ?? 0);
    const items = PARAM_TYPES.filter((t) => t.name.startsWith(typed[1])).map((t) => ({ label: t.name, detail: t.desc, insert: t.name }));
    return { items, from: start, to: end };
  }
  if (option || /[\s:=?]/.test(typing)) return null; // 已經在打預設值或說明了
  const to = value[caret] === ']' ? caret + 1 : caret;
  const items = [...paramSources]
    .filter(([name]) => name.includes(typing))
    .map(([name, from]) => ({ label: name, detail: from.join('、'), insert: `${name}]` }));
  return { items, from: open + 1, to };
}

// 指令卡用法裡的 [名字]、<x:[名字]>：這些名稱的欄位可以寫可選的值（清單或資料夾路徑）
export function cardRefNames(card: Card): string[] {
  const out = new Set<string>();
  for (const line of [card.name, ...linesOf(fieldOf(card, '用法'))]) {
    const { params, opts } = parseUsage(line);
    for (const p of params) if (p.kind === 'ref') out.add(p.name);
    for (const o of opts) if (o.ref) out.add(o.ref);
  }
  return [...out];
}

// 指令卡的參數欄位寫資料夾路徑時的補齊：打「資」提示 資源/；之後列下一層的資料夾、* 和 **、同一張卡的參數 {名字}
//   key：這個欄位的名稱（自己不列成 {名字}）
export function assetPathSuggest(card: Card, key: string, value: string, caret: number) {
  if (value.includes('\n')) return null;
  const before = value.slice(0, caret);
  const root = `${ASSET_DIR}/`;
  if (!before.startsWith(root)) {
    if (!before || !root.startsWith(before)) return null;
    return { items: [{ label: root, detail: '資源資料夾裡的路徑：可以填的值 = 那些資料夾裡的檔名', insert: root }], from: 0, to: caret };
  }
  const slash = before.lastIndexOf('/');
  const typing = before.slice(slash + 1);
  const end = value.indexOf('/', caret);
  const to = end < 0 ? value.length : end;
  // 已經寫的那幾層：{名字} 當成任何幾層
  const parentSegs = pathSegs(`${root}${before.slice(root.length, slash + 1)}`, () => undefined).segs;
  const seen = new Map<string, string>();
  for (const c of assetTree.categories) {
    for (const f of ['', ...c.folders]) {
      const dirs = [c.name, ...f.split('/').filter(Boolean)];
      const label = dirs[dirs.length - 1];
      if (seen.has(label) || !inPath(parentSegs, dirs.slice(0, -1))) continue;
      const title = placeTitles({ category: c.name, folder: dirs.slice(1).join('/') }).pop()!;
      seen.set(label, title !== label ? title : '資料夾');
    }
  }
  const items = [
    ...[...seen].map(([label, detail]) => ({ label, detail, insert: label })),
    ...cardRefNames(card)
      .filter((n) => n !== key)
      .map((n) => ({ label: `{${n}}`, detail: `換成同一行 [${n}] 填的值（沒填 = 任何幾層）`, insert: `{${n}}` })),
    { label: '*', detail: '任何一層資料夾', insert: '*' },
    { label: '**', detail: '任何幾層資料夾（可以沒有）', insert: '**' },
  ].filter((i) => !typing || i.label.includes(typing) || i.detail.includes(typing));
  // 已經打完整的一層就不用再列它自己
  if (items.length === 1 && items[0].insert === typing) return null;
  return { items, from: slash + 1, to };
}

// 指令卡參數欄位的狀態（欄位下方的小字）：路徑對到幾個檔案、找不到，或不是路徑 = 當成清單
export type RefFieldStatus =
  | { kind: 'path'; count: number; sample: string[]; folders: boolean; params: string[] }
  | { kind: 'missing' }
  | { kind: 'list'; values: string[] };
export function refFieldStatus(card: Card, key: string, value: string): RefFieldStatus | null {
  const name = key.trim();
  if (!value.trim() || !cardRefNames(card).includes(name)) return null;
  if (!isAssetPath(value)) return { kind: 'list', values: parseOptions(value).map((c) => c.label) };
  const pattern = value.trim();
  const { choices } = patternChoices(pattern, () => undefined);
  if (choices.length === 0) return { kind: 'missing' };
  const params = [...pattern.matchAll(/\{([^{}/]+)\}/g)].map((m) => m[1].trim());
  return { kind: 'path', count: choices.length, sample: choices.slice(0, 5).map((c) => c.label), folders: pattern.endsWith('/'), params };
}

export function migrateFormatField(card: Card): Card | null {
  const format = card.fields.find((f) => f.key === '格式');
  if (!format) return null;
  const usage = linesOf(fieldOf(card, '用法'));
  const moved = linesOf(format.value).filter((l) => usage.length === 0 || /\s/.test(parseUsage(l).format));
  const merged = [...moved, ...usage.filter((l) => !moved.includes(l))].join('\n');
  const rest = card.fields.filter((f) => f.key !== '格式');
  const fields = rest.some((f) => f.key === '用法')
    ? rest.map((f) => (f.key === '用法' ? { ...f, value: merged } : f))
    : [{ key: '用法', value: merged }, ...rest];
  return { ...card, fields };
}
