// 改寫劇本用：顯示名稱換成寫入的名稱、找出某個參數填某個值的地方
import { slotAt, slotsOf, Usage } from './usage';
import { accepts, allowedValues, anyValue, findCommand, lineParts, matchUsages, noteTarget, ParsedPart } from './match';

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
//   選項寫法 <角色:[角色]> 的 角色:saki 也算（只換冒號後面）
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
      const word = m[0];
      const colon = word.search(/[:：]/);
      // 這個字在 [param] 的位置上：整個字（一般參數）或冒號後面（選項）是 from 才算
      const spot = (u: Usage) => {
        const slots = slotsOf(u, [...words, word]);
        const p = slots[i];
        if (!p || u.ownOptions.has(param) || !words.every((w, k) => slots[k] && accepts(u, slots[k]!, w))) return null;
        if (p.kind === 'ref' && p.name === param && word === from) return 0;
        if (p.kind === 'option' && p.ref === param && colon > 0 && word.slice(colon + 1) === from) return colon + 1;
        return null;
      };
      const at = cmd.usages.map(spot).find((x) => x !== null);
      if (at !== undefined && at !== null) out.push({ start: m.index + at, end: m.index + word.length });
      words.push(m[0]);
    }
    return out;
  });
}
