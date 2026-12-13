// 資源改名／搬移後，劇本和設定卡裡的舊名稱跟著換（純函式，不碰畫面）
import type { AssetRename, CategoryRename } from './assets';
import type { Card } from './model';
import { scriptChips } from './scriptLanguage';

export type RenameFix = { start: number; end: number; name: string; path: string };

// 劇本的一行：跟劇本方塊同一套判斷，只換真的對到那個資源的字（要在改名「之前」算，劇本資料還是舊的）
//   完整名稱 背景_教室 → 背景_走廊；路徑參數只寫檔名的（@show 桃花 一般）→ 新的檔名
export function scriptRenameFixes(line: string, byPath: Map<string, AssetRename>): RenameFix[] {
  return scriptChips(line).flatMap((c) => {
    if (c.target.kind !== 'asset') return [];
    const r = byPath.get(c.target.path);
    if (!r) return [];
    const word = line.slice(c.start, c.end);
    const name = word === r.from ? r.to : word === r.fromLabel ? r.toLabel : null;
    return name && name !== word ? [{ start: c.start, end: c.end, name, path: r.path }] : [];
  });
}

export const applyFixes = (line: string, fixes: { start: number; end: number; name: string }[]) =>
  [...fixes].sort((a, b) => a.start - b.start).reduceRight((s, f) => s.slice(0, f.start) + f.name + s.slice(f.end), line);

// 設定卡的欄位、詳細內容：整個名稱當一個詞換（前後是空白、標點或 [[ ]]；CG_all 不會換到 CG_all_black 裡面）
const EDGE = '\\s:：\\[\\]|=,，、()（）{}「」『』"\'<>';
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function renameNamesInText(text: string, renames: AssetRename[]): { text: string; count: number } {
  const map = new Map(renames.filter((r) => r.from !== r.to).map((r) => [r.from, r.to]));
  if (!map.size || !text) return { text, count: 0 };
  const names = [...map.keys()].sort((a, b) => b.length - a.length).map(escapeRe);
  const re = new RegExp(`(?<![^${EDGE}])(?:${names.join('|')})(?![^${EDGE}])`, 'g');
  let count = 0;
  const out = text.replace(re, (m) => (count++, map.get(m)!));
  return { text: out, count };
}

// 類別改名：指令卡的參數名稱 [立繪]（[立繪?]、[立繪=…]、<x:[立繪]>、路徑裡的 {立繪} 也算）和資料夾路徑 資源/立繪/… 跟著換
//   卡片自己有叫「立繪」的欄位（路徑、選項）：[立繪] 指的是那個欄位，不是類別，參數名稱不換，只換路徑
//   卡片名稱也可能寫了用法（#name [角色]），name 有變就要改名
export function renameCategoryInCard(card: Card, cats: CategoryRename[], assetDir: string): { fields: Card['fields']; name: string; count: number } {
  let count = 0;
  const swap = (text: string) => {
    let out = text;
    for (const c of cats) {
      const from = escapeRe(c.from);
      if (!card.fields.some((f) => f.key === c.from)) {
        out = out.replace(new RegExp(`\\[(\\s*)${from}(\\s*)(?=[\\]:：?=])`, 'g'), (_m, a: string, b: string) => (count++, `[${a}${c.to}${b}`));
        out = out.replace(new RegExp(`\\{${from}\\}`, 'g'), () => (count++, `{${c.to}}`));
      }
      out = out.replace(new RegExp(`(?<!\\S)${escapeRe(assetDir)}/${from}(?![^\\s/])`, 'g'), () => (count++, `${assetDir}/${c.to}`));
    }
    return out;
  };
  const fields = card.fields.map((f) => {
    const value = swap(f.value);
    return value === f.value ? f : { ...f, value };
  });
  return { fields, name: swap(card.name), count };
}
