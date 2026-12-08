// 指令卡的欄位：固定欄位說明、用法裡的 [ ] 標籤、參數欄位的補齊和狀態、舊「格式」欄位搬家
import { Card } from '../model';
import { ASSET_DIR, placeTitles } from '../assets';
import { fieldOf, isAssetPath, linesOf, PARAM_TYPES, parseOptions, parseUsage, TYPE_RE } from './usage';
import { assetCategoryNames, assetTree, paramSources } from './data';
import { inPath, pathSegs, patternChoices } from './match';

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

export function commandSpecialFields(card: Card): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of FIXED_COMMAND_FIELDS) out.set(f.name, f.description);
  for (const name of cardRefNames(card))
    if (!out.has(name))
      out.set(name, `參數 [${name}] 可以選的值：一行一個，冒號後面是說明，例如\nblack：黑色\n\n或寫資料夾路徑（打「資」會列出來），例如\n資源/角色/{角色}/**/表情`);
  return out;
}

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

// 用法裡還沒有地方設定「可以填什麼」的參數：沒寫類型、這張卡沒有同名欄位、欄位設定裡也沒有區塊用它（例如角色的名稱）
//   指令卡編輯頁在「用法」下面列出來，點一下就新增那個欄位
export function sourcelessParams(card: Card): string[] {
  const has = new Set(card.fields.map((f) => f.key.trim()));
  const out = new Set<string>();
  for (const line of [card.name, ...linesOf(fieldOf(card, '用法'))]) {
    const { params, opts } = parseUsage(line);
    for (const p of params) if (p.kind === 'ref' && !p.type) out.add(p.name);
    for (const o of opts) if (o.ref) out.add(o.ref);
  }
  return [...out].filter((n) => !has.has(n) && !paramSources.has(n));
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
type RefFieldStatus =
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
