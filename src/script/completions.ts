// 劇本的補齊清單：指令名稱、參數值、選項、\名稱\
import { CardSectionId } from '../model';
import { sectionDef, sectionMeta } from '../sections';
import { isTagName } from '../commandSyntax';
import { Choice, cleanToken, colorChoices, Param, PARAM_TYPES, positionalCount, unusedOptions, Usage } from './usage';
import { cardRefs, commands, paramValues } from './data';
import { findCommand, lineParts, matchUsages, paramChoices, pathChoices, refChoices } from './match';
import { openMark } from './chips';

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
  image?: string; // 資源圖片的路徑：清單上畫小縮圖，反白時旁邊畫大一點的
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
// complete：這一行已經符合某種寫法（必填都寫了），而且還沒開始打下一個字 → 清單裡剩下的都是選填的
export function completionsAt(before: string): { from: number; items: ScriptCompletion[]; mark?: boolean; complete?: boolean } {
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
  let complete = false;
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
    if (u.params.slice(pos).every((x) => x.kind === 'ref' && x.optional)) {
      if (!typing) complete = true;
      for (const o of left) {
        const detail = [o.desc, o.flag ? '' : o.values ? o.values.join('／') : o.ref ? `[${o.ref}]` : o.type].filter(Boolean).join('　') || '選項';
        if (o.flag) add({ label: o.key, detail }, left.length > 1 || u.params.length > pos);
        else add({ label: `${o.key}:`, detail }, true, true);
      }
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
    ...(c.image && { image: c.image }),
  }));
  return { from: before.length - typing.length, items, complete };
}

// 從字中間接受補齊時，游標後面還屬於同一個字的長度（到空白、// 註解為止；\名稱\ 含結尾的 \）
export function wordAfter(after: string, mark: boolean) {
  const m = mark ? /^[^\s\\]*\\?/.exec(after) : /^(?:(?!\/\/)\S)*/.exec(after);
  return m ? m[0].length : 0;
}

// 參數提示：游標在指令（或台詞後的標籤）的參數上時，這一行的用法和現在要填的是哪一個
//   tokens：指令名稱、參數、選項（照用法的順序）；current = 正在填的那一個（沒有 = -1）；note：那個參數的說明；more：還有幾種寫法
//   empty：這個參數應該從清單選、但清單是空的 → 說原因（「桃花沒有可選的圖片」「background 還沒有可選的項目」）
export type ParamHint = { tokens: string[]; current: number; note: string; more: number; empty?: string };
const typeNote = (type?: string) => PARAM_TYPES.find((t) => t.name === type)?.desc ?? '';
const paramNote = (p: Param) =>
  p.kind === 'ref'
    ? [p.desc || p.name, typeNote(p.type), p.optional ? '可以不寫' : ''].filter(Boolean).join('　')
    : p.kind === 'literal'
      ? [p.text, p.desc].filter(Boolean).join('：')
      : p.kind === 'choice'
        ? `只能填 ${p.options.join('／')}`
        : [p.desc, p.flag ? '寫了就開' : p.values ? `只能填 ${p.values.join('／')}` : p.ref ? `跟 [${p.ref}] 一樣` : typeNote(p.type), '可以不寫'].filter(Boolean).join('　');
export function paramHint(before: string): ParamHint | null {
  if (before.includes('//')) return null;
  const line = lineParts(before).pop();
  if (!line || line.rest === '') return null;
  const cmd = findCommand(line.name);
  if (!cmd) return null;
  const typing = line.endsWithSpace ? '' : (line.words[line.words.length - 1] ?? '');
  const done = line.endsWithSpace ? line.words : line.words.slice(0, -1);
  const matched = matchUsages(cmd, done);
  const u = matched[0] ?? cmd.usages[0];
  if (!u) return null;
  const all: Param[] = [...u.params, ...u.opts];
  const opt = u.opts.find((o) => (o.flag ? typing === o.key : typing.startsWith(`${o.key}:`)));
  const p = opt ?? (typing.includes(':') ? undefined : u.params[positionalCount(u, done)]);
  const current = p ? all.indexOf(p) : -1;
  const empty = p && emptyReason(u, p, done);
  return {
    tokens: [cmd.name, ...all.map(cleanToken)],
    current: current < 0 ? -1 : current + 1,
    note: p ? paramNote(p) : u.description,
    more: Math.max(matched.length, 1) - 1,
    ...(empty && { empty }),
  };
}
// 參數照資料夾路徑或資源／設定卡列值，但一個都沒有：說原因（自由填的參數不算）
function emptyReason(u: Usage, p: Param, done: string[]): string | null {
  const name = p.kind === 'ref' && !p.type ? p.name : p.kind === 'option' && p.ref ? p.ref : null;
  if (!name || u.ownOptions.has(name)) return null;
  const byPath = pathChoices(u, name, done);
  if (byPath) return byPath.choices.length ? null : `${byPath.filled.length ? byPath.filled.join('／') : '資料夾'}裡沒有可選的${name}（${u.paths.get(name)}）`;
  const values = paramValues.get(name);
  return values && values.length === 0 ? `「${name}」還沒有可選的項目：先在資源或設定卡加入` : null;
}
