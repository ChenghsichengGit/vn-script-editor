// 劇本檢查：紅線（參數錯誤、缺少參數、標音）和行尾的參數提示
import { rubyProblems } from '../ruby';
import { codeOf, HEADING } from '../commandSyntax';
import { COLOR_HINT, optionOf, optionValue, Param, paramLabel, positionalCount, slotAt, Usage } from './usage';
import { lineCache } from './data';
import { accepts, findCommand, lineParts, matchUsages, missingValueOf, noteMatches, ParsedPart, pathMessage } from './match';

export type ScriptProblem = { line: number; startColumn: number; endColumn: number; message: string };

export function checkScript(lines: string[]): ScriptProblem[] {
  const problems: ScriptProblem[] = [];
  lines.forEach((raw, index) => {
    for (const p of lineProblems(raw)) problems.push({ line: index + 1, startColumn: p.start + 1, endColumn: p.end + 1, message: p.message });
  });
  return problems;
}

// 一行的問題（start/end 是第幾個字，0 起算）：標音的先，再來是每段指令或標籤
const lineProblems = lineCache((raw): { message: string; start: number; end: number }[] => {
  if (HEADING.test(raw)) return [];
  const out = rubyProblems(codeOf(raw)).map((p) => ({ message: p.message, start: p.start, end: p.end }));
  for (const line of lineParts(raw)) {
    const p = partProblem(line);
    if (p) out.push(p);
  }
  return out;
});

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

// 看這一行最後一段指令或標籤（台詞後面的標籤也算）
function missingLabel(text: string): { label: string; more: number } | null {
  const line = lineParts(text).pop();
  const cmd = line && findCommand(line.name);
  if (!line || !cmd) return null;
  // 對不上任何寫法（填錯了）：紅線已經說了，不再提示缺什麼
  const done = line.words;
  const usages = matchUsages(cmd, done);
  // 只提示還沒寫的必填參數（可以不寫的 [x?]、< > 選項不提示）；用白話寫「缺 角色、圖片」
  const rests = usages.map((u) => u.params.slice(positionalCount(u, done)).filter((p) => !(p.kind === 'ref' && p.optional)));
  if (usages.length === 0 || rests.some((r) => r.length === 0)) return null;
  const names = [...new Set(rests.map((r) => r.map(missingName).join('、')))];
  return names.length === 1 ? { label: `缺 ${names[0]}`, more: 0 } : { label: `還缺參數（有 ${names.length} 種寫法）`, more: 0 };
}
const missingName = (p: Param) => (p.kind === 'ref' ? p.name : p.kind === 'choice' ? p.options.join('／') : p.kind === 'literal' ? p.text : paramLabel(p));

// 行尾的參數提示：這一行（不含 // 註解）還缺哪些必填參數（more 目前都是 0：多種寫法直接寫在 label 裡）
export const missingHint = lineCache((line) => missingLabel(codeOf(line)));
