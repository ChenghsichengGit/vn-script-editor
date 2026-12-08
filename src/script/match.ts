// 一行指令對到指令卡的哪種寫法：每個字是哪個參數、值合不合、可以選什麼（含資料夾路徑參數）
import { codeOf, CommandPart, commandParts, HEADING } from '../commandSyntax';
import { Asset, ASSET_DIR, assetsByNote, folderNote, placeTitles } from '../assets';
import { Choice, colorChoices, Command, optionValue, Param, slotsOf, typeOk, Usage } from './usage';
import { assetTree, commands, missingValues, paramValues } from './data';

// 一段指令或標籤：text = 這一行只留這一段（其他地方換成空白，位置不變）；indent = 名稱從第幾個字開始
export type ParsedPart = { text: string; part: CommandPart; indent: number; name: string; rest: string; words: string[]; endsWithSpace: boolean };
function parsePart(code: string, part: CommandPart): ParsedPart {
  const seg = code.slice(part.start, part.end);
  const name = /^\S*/.exec(seg)![0];
  const rest = seg.slice(name.length);
  const words = rest.split(/\s+/).filter(Boolean);
  return { text: ' '.repeat(part.start) + seg, part, indent: part.start, name, rest, words, endsWithSpace: /\s$/.test(rest) };
}
// 一行裡的指令和標籤（標題不算；// 註解去掉）
export function lineParts(raw: string): ParsedPart[] {
  if (HEADING.test(raw)) return [];
  const code = codeOf(raw);
  return commandParts(code).map((p) => parsePart(code, p));
}

export const findCommand = (name: string) => commands.find((c) => c.name === name);

export const allowedValues = (u: Usage, name: string) => u.ownOptions.get(name)?.map((c) => c.label) ?? (paramValues.get(name) ?? []).map((v) => v.value);
// 這個參數什麼都可以填（沒有可選的值）；名稱寫入別的欄位、只是都還沒填的不算
export const anyValue = (u: Usage, name: string, list: string[]) => list.length === 0 && (u.ownOptions.has(name) || !missingValues.has(name));

// ── 欄位寫資料夾路徑：值 = 那些資料夾裡的檔名 ──
//   資源/角色/{角色}/**/表情：{角色} 換成同一行 [角色]（或 <x:[角色]>、<角色:…>）填的值，沒填 = 任何幾層資料夾（可以沒有）
//   * = 任何一層資料夾，** = 任何幾層（可以沒有）；資料夾名稱、資料夾的備註名稱都可以對

// 這一行裡，參數 name 填的值（沒填 = undefined）
export function lineValueOf(u: Usage, line: string[], name: string): string | undefined {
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
export function pathSegs(pattern: string, valueOf: (name: string) => string | undefined): { segs: PathSeg[]; filled: string[] } {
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
export function inPath(segs: PathSeg[], dirs: string[]) {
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
export function pathChoices(u: Usage, name: string, line: string[]): { choices: Choice[]; filled: string[] } | null {
  const pattern = u.paths.get(name);
  return pattern ? patternChoices(pattern, (n) => lineValueOf(u, line, n)) : null;
}
export function patternChoices(pattern: string, valueOf: (name: string) => string | undefined): { choices: Choice[]; filled: string[] } {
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
        seen.set(a.label, { label: a.label, detail: [ASSET_DIR, ...placeTitles(a)].join('／'), ...(a.note && { sub: a.note }), ...(a.image && { image: a.path }) });
  }
  return { choices: [...seen.values()], filled };
}
// 路徑參數的值對到的資源檔（沒去掉同名的：兩個資料夾都有 normal 就是兩個）；不是路徑參數、列資料夾的 = []
export function pathAssets(u: Usage, name: string, word: string, line: string[]): Asset[] {
  const pattern = u.paths.get(name);
  if (!pattern || pattern.endsWith('/')) return [];
  const { segs } = pathSegs(pattern, (n) => lineValueOf(u, line, n));
  return assetTree.categories.flatMap((c) => c.assets.filter((a) => a.label === word && inPath(segs, [a.category, ...a.folder.split('/').filter(Boolean)])));
}
// 值對不對（路徑參數）：null = 不是路徑參數
function pathOk(u: Usage, name: string, word: string, line: string[]): boolean | null {
  const r = pathChoices(u, name, line);
  return r && (r.choices.length === 0 || r.choices.some((c) => c.label === word));
}

// line：這一行的字（路徑參數要看同一行別的參數填了什麼；沒給 = 只看已知的）
export function accepts(u: Usage, p: Param, word: string, line: string[] = []) {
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
export function noteMatches(u: Usage, p: Param, word: string): NoteHit[] {
  if (p.kind !== 'ref' || u.ownOptions.has(p.name) || u.paths.has(p.name)) return [];
  const cards = (paramValues.get(p.name) ?? []).filter((v) => v.card && v.title === word).map((v) => ({ name: v.value, asset: false }));
  return [...assetsByNote(word, p.name).map((a) => ({ name: a.name, asset: true })), ...cards];
}
// 名稱寫入別的欄位、但那張卡的欄位還沒填：回傳欄位名稱
export function missingValueOf(u: Usage, p: Param | undefined, word: string) {
  return p?.kind === 'ref' && !u.ownOptions.has(p.name) ? missingValues.get(p.name)?.get(word) : undefined;
}
// 只有一個符合 = 可以換成它的寫入名稱
export function noteTarget(u: Usage, p: Param, word: string) {
  const hits = noteMatches(u, p, word);
  return hits.length === 1 ? hits[0] : null;
}

export const matchUsages = (cmd: Command, words: string[]) =>
  cmd.usages.filter((u) => {
    const slots = slotsOf(u, words);
    return words.every((w, i) => slots[i] && accepts(u, slots[i]!, w, words));
  });
export function paramChoices(u: Usage, p: Param, line: string[] = []): Choice[] {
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
export function refChoices(u: Usage, name: string, def?: string): Choice[] {
  const values = u.ownOptions.get(name) ?? (paramValues.get(name) ?? []).map((v): Choice => (v.title ? { label: v.value, detail: v.source, filter: v.filter, display: v.title, sub: v.value } : { label: v.value, detail: v.source }));
  return values.length > 0 || def === undefined ? values : [{ label: def, detail: '預設值' }];
}
// 路徑參數的值不對：「桃花沒有「xxx」這個表情」（不是路徑參數 = null）
export function pathMessage(u: Usage, name: string, value: string, line: string[]) {
  const r = pathChoices(u, name, line);
  if (!r || r.choices.length === 0 || r.choices.some((c) => c.label === value)) return null;
  return `${r.filled.join('／')}沒有「${value}」這個${name}`;
}
