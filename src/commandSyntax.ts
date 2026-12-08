// 劇本裡指令和標籤的開頭符號：從指令卡的用法收集（#speaker → #、@fade → @），# 一定有
//   #（標籤，ink 的 tag）：可以自己一行，也可以接在台詞後面（早安。 #speaker 桃花 #face smile），跟著那一句出去
//   其他開頭（@…）：指令，自己一行
export const TAG = '#';

let prefixes: string[] = [TAG]; // 長的在前（>> 要比 > 先比對）

// 指令名稱前面的符號；字母、數字、中文開頭的不算（不然一般台詞也會被當成指令）
//   //、=、\、{ 已經是註解、標題、\名稱\、標音的寫法，不能當開頭
export function prefixOfName(name: string): string {
  const m = /^[^\p{L}\p{N}\s[\]]+/u.exec(name);
  if (!m || /^(\/\/|=|\\|\{)/.test(m[0])) return '';
  return m[0].startsWith(TAG) ? TAG : m[0];
}

// 換一組開頭；有變才回傳 true
export function setCommandPrefixes(list: string[]): boolean {
  const next = [...new Set([TAG, ...list.filter(Boolean)])].sort((a, b) => b.length - a.length);
  if (next.join('\u0000') === prefixes.join('\u0000')) return false;
  prefixes = next;
  return true;
}
export const commandPrefixes = () => prefixes;
export const isTagName = (name: string) => name.startsWith(TAG);

// 這一行 // 註解前面的部分
export const codeOf = (text: string) => {
  const i = text.indexOf('//');
  return i < 0 ? text : text.slice(0, i);
};

// 標題：「= 大」「== 中」「=== 小」（=後面要有空白），前面加 // 是被註解掉的標題（大綱仍會列出）。群組：縮排、//、=們、空白、文字
export const HEADING = /^(\s*)(\/\/)?(={1,3})(?!=)(\s+)(.*)$/;

// 這一行開頭是什麼：command = 指令行（@…）、tag = 標籤行（#…）、null = 一般文字
export function lineKind(text: string): 'command' | 'tag' | null {
  const t = codeOf(text).trimStart();
  const p = prefixes.find((x) => t.startsWith(x));
  return !p ? null : p === TAG ? 'tag' : 'command';
}
export const isCommandText = (text: string) => lineKind(text) !== null;

// 一行（不含 // 註解）裡的指令或標籤：start～end 是第幾個字（end 不含，後面的空白也算在內）
//   指令行：整行一段；標籤行、台詞：從第一個 # 起，每個 # 開始新的一段（ink 也是這樣切）
//   inline = 接在台詞後面的標籤
export type CommandPart = { start: number; end: number; tag: boolean; inline: boolean };
export function commandParts(code: string): CommandPart[] {
  const kind = lineKind(code);
  if (kind === 'command') return [{ start: code.length - code.trimStart().length, end: code.length, tag: false, inline: false }];
  const out: CommandPart[] = [];
  for (let i = code.indexOf(TAG); i >= 0; ) {
    const j = code.indexOf(TAG, i + 1);
    out.push({ start: i, end: j < 0 ? code.length : j, tag: true, inline: kind === null });
    i = j;
  }
  return out;
}
