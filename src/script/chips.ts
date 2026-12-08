// 劇本裡畫成方塊的字（資源、設定卡、\名稱\）和顏色值的色塊
import { CardSectionId } from '../model';
import { codeOf, HEADING, lineKind } from '../commandSyntax';
import { Asset, assetScriptTitle, findAsset } from '../assets';
import { CardRef, colorCss, optionValue, slotAt, slotsOf } from './usage';
import { cardRefs, lineCache, paramValues } from './data';
import { findCommand, lineParts, matchUsages, ParsedPart, pathAssets } from './match';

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
  target: ChipTarget; // Ctrl＋左鍵要開的（畫面那邊開）
};
// 方塊點了要開什麼：資源（路徑）或設定卡
export type ChipTarget = { kind: 'asset'; path: string } | { kind: 'card'; section: CardSectionId; id: string };
const CHIP_HINT = '點一下選取・Enter／▾ 換別的・F2 改原文・Ctrl＋點開詳情';
// short：只顯示資源自己的名稱（路徑參數：角色已經寫在前面，不用再顯示 立繪_桃花_）；完整名稱放在滑鼠提示
function assetChip(start: number, end: number, a: Asset, short = false): ScriptChip {
  const label = short ? a.note || a.label : assetScriptTitle(a);
  return {
    kind: 'asset',
    start,
    end,
    label,
    image: a.image ? a.path : undefined,
    tip: `${short && assetScriptTitle(a) !== a.name ? `${assetScriptTitle(a)}\n` : ''}${a.name}\n${CHIP_HINT}`,
    key: `a${a.path}\u0000${label}\u0000${a.image}\u0000${short}`,
    mark: false,
    target: { kind: 'asset', path: a.path },
  };
}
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
  target: { kind: 'card', section: r.section, id: r.id },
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
  const all = parts.map((p) => p.word);
  parts.forEach((part, i) => {
    const prev = all.slice(0, i);
    const end = part.start + part.word.length;
    for (const u of matchUsages(cmd, prev)) {
      const p = slotAt(u, [...prev, part.word], i);
      // 選項 角色:saki（<[角色]>、<角色:[角色]>）：方塊只蓋冒號後面的值
      const name = p?.kind === 'ref' ? p.name : p?.kind === 'option' && p.ref ? p.ref : null;
      const word = p?.kind === 'option' ? optionValue(p, part.word) : part.word;
      if (!name || !word || u.ownOptions.has(name)) continue;
      const start = end - word.length;
      // 資料夾路徑參數（資源/character/{角色}）：剛好對到一個檔案才畫成方塊（同名、對不到就照原文）
      if (u.paths.has(name)) {
        const hits = pathAssets(u, name, word, all);
        if (hits.length === 1) return void out.push(assetChip(start, end, hits[0], true));
        continue;
      }
      const asset = findAsset(name, word);
      if (asset) return void out.push(assetChip(start, end, asset));
      const v = paramValues.get(name)?.find((v) => v.value === word && v.card);
      if (v?.card) return void out.push(v.title ? cardChip(start, end, v.title, v.card, false, v.value) : cardChip(start, end, word, v.card, false));
    }
  });
  return out;
}

// 一行裡 color 類型的值：start 是值的第一個字（選項 tint:red 是 red 的位置），css 是顏色
export const colorSpots = lineCache((raw): { start: number; css: string }[] => {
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
});

// 參數的文字樣式（指令上色用）：start～end 是第幾個字
//   key：選項名稱（mode:、角色:，冒號剛打就算；照指令卡的用法判斷，文字裡剛好有冒號不算）
//   text：text 類型的值（自由文字，跟固定字、數字分開上色）
export type ArgSpan = { start: number; end: number; kind: 'key' | 'text' };
export const argSpans = lineCache((raw): ArgSpan[] =>
  lineParts(raw).flatMap((line) => {
    const cmd = findCommand(line.name);
    if (!cmd) return [];
    const re = /\S+/g;
    re.lastIndex = line.indent + line.name.length;
    const parts: { word: string; start: number }[] = [];
    for (let m = re.exec(line.text); m; m = re.exec(line.text)) parts.push({ word: m[0], start: m.index });
    const all = parts.map((p) => p.word);
    // 用對得上的寫法（最後一個字還在打、對不上也沒關係）；都對不上就用第一種寫法
    const u = matchUsages(cmd, all)[0] ?? matchUsages(cmd, all.slice(0, -1))[0] ?? cmd.usages[0];
    if (!u) return [];
    const slots = slotsOf(u, all);
    const out: ArgSpan[] = [];
    parts.forEach(({ word, start }, i) => {
      const p = slots[i];
      if (p?.kind === 'option' && !p.flag) {
        const k = p.key.length + 1;
        out.push({ start, end: start + k, kind: 'key' });
        if (p.type === 'text' && word.length > k) out.push({ start: start + k, end: start + word.length, kind: 'text' });
      } else if (p?.kind === 'ref' && p.type === 'text') out.push({ start, end: start + word.length, kind: 'text' });
    });
    return out;
  }),
);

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
export function openMark(before: string) {
  let i = before.indexOf('\\');
  while (i >= 0) {
    const j = before.indexOf('\\', i + 1);
    if (j < 0) return /\s/.test(before.slice(i + 1)) ? -1 : i;
    i = cardRefs.has(before.slice(i + 1, j)) ? before.indexOf('\\', j + 1) : j;
  }
  return -1;
}

// 一行裡的方塊：指令行、標籤行看參數；標題看 \名稱\；台詞看 \名稱\ 和後面接的標籤的參數；註解不算
export const scriptChips = lineCache((raw): ScriptChip[] => {
  const text = codeOf(raw);
  if (HEADING.test(text)) return markChips(text);
  const parts = lineParts(raw);
  if (lineKind(text)) return parts.flatMap(argChips);
  return [...markChips(parts.length ? text.slice(0, parts[0].part.start) : text), ...parts.flatMap(argChips)]; // 台詞後面的標籤（#speaker 角色:紗季）也畫
});

// 方塊的 class：資源淺藍；設定卡用區塊顏色（vns-chip-green…，沒設顏色 = 灰）
export const chipClass = (c: ScriptChip) => (c.kind === 'asset' ? '' : ` vns-card-chip vns-chip-${c.color ?? 'none'}`);
