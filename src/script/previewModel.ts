// 劇本預覽（F5）的資料：劇本 → 要播的每一步、播到某一步的畫面（背景、CG、立繪、誰在說話）；畫面在 components/ScriptPreview
import { codeOf, commandParts, lineKind } from '../commandSyntax';
import { checkScript } from './check';
import { PreviewEffect, SpritePos, previewEffects } from './preview';
import { findRubies } from '../ruby';

export type Unit = { text: string; rt?: string; group?: number }; // 一個字；標音的字帶 rt，同一組標音 group 一樣
// 一個指令或標籤；problem = 那一行的紅線說明；effects = 指令卡「預覽」欄位寫的效果（換背景、CG、名字）
type Cmd = { text: string; source: number; problem?: string; effects: PreviewEffect[] };
// cmds = 上一步到這一步之間的標籤（含這一句後面接的標籤）；end = 這一步最後是第幾行（台詞後面接 + 行時比 source 大）
// line 的 name = 「名字：台詞」寫的名字；who = 這一句實際顯示的名字（見 previewSteps 最後）
export type Step = ({ kind: 'line'; name: string; who: string; units: Unit[] } | { kind: 'title'; level: number; text: string } | { kind: 'cmd'; cmd: Cmd }) & { source: number; end: number; cmds: Cmd[] };
// 行頭的 +（全形也算）：接在上一句台詞後面，跟它一起顯示
const JOIN = /^[+＋]\s*/;

// 預覽用的標題（行已經去掉縮排，註解掉的標題不播）
// 預覽用的標題：行已經去掉前後空白；註解掉的標題（//=）不會到這裡
const HEADING = /^(={1,3})\s+(.*)$/;
const unmark = (text: string) => text.replace(/\\([^\\\r\n]+)\\/g, '$1'); // \紗季\ → 紗季

// 一行字拆成一個一個字（標音的字記著讀音）
function unitsOf(text: string): Unit[] {
  const out: Unit[] = [];
  let at = 0;
  findRubies(text).forEach((r, group) => {
    for (const ch of text.slice(at, r.start)) out.push({ text: ch });
    for (const ch of r.base) out.push({ text: ch, rt: r.rt, group });
    at = r.end;
  });
  for (const ch of text.slice(at)) out.push({ text: ch });
  return out;
}

// 劇本 → 要播的每一步；source = 原本是第幾行（0 起算）；tail = 最後一步後面還有的標籤（在「劇本結束」那一頁列出）
export function previewSteps(text: string): { steps: Step[]; tail: Cmd[] } {
  const steps: Step[] = [];
  const lines = text.split(/\r?\n/);
  const problems = new Map<number, string>();
  for (const p of checkScript(lines)) problems.set(p.line - 1, problems.has(p.line - 1) ? `${problems.get(p.line - 1)}；${p.message}` : p.message);
  let pending: Cmd[] = [];
  const cmd = (t: string, source: number): Cmd => ({ text: t.trim(), source, effects: previewEffects(t), ...(problems.has(source) && { problem: problems.get(source) }) });
  const take = () => ((pending = []), pending);
  lines.forEach((raw, source) => {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('//')) return;
    const h = HEADING.exec(trimmed);
    if (h) {
      const title = unmark(codeOf(h[2])).trim();
      if (title) steps.push({ kind: 'title', level: h[1].length, text: title.replace(/\{([^{}|\n]+)\|[^{}|\n]*\}/g, '$1'), source, end: source, cmds: pending }), take();
      return;
    }
    const code = codeOf(raw);
    const parts = commandParts(code);
    const kind = lineKind(code.trim());
    if (kind === 'command') {
      // 指令行：自己一步，顯示在對話框裡；前面單獨一行的 # 標籤留給下一句台詞（ink 也是這樣，中間夾著指令也一樣）
      steps.push({ kind: 'cmd', cmd: cmd(code, source), source, end: source, cmds: [] });
      return;
    }
    if (kind === 'tag') {
      // # 標籤自己一行：列在下一句上面
      for (const p of parts) pending.push(cmd(code.slice(p.start, p.end), source));
      return;
    }
    const body = unmark((parts.length ? code.slice(0, parts[0].start) : code).trim()); // 台詞後面接的 #標籤 拿掉
    if (!body) return;
    const cmds = [...pending, ...parts.map((p) => cmd(code.slice(p.start, p.end), source))];
    // + 行：上一步是台詞就接在它後面（換一行），一起打字；不是台詞就當一般的一行
    const last = steps[steps.length - 1];
    if (JOIN.test(body) && last?.kind === 'line') {
      last.units.push({ text: '\n' }, ...unitsOf(body.replace(JOIN, '')));
      last.cmds.push(...cmds);
      last.end = source;
      take();
      return;
    }
    const m = /^([^：\s]{1,20})：\s*(.*)$/.exec(body);
    const [name, line] = m ? [m[1], m[2]] : ['', body.replace(JOIN, '')];
    steps.push({ kind: 'line', name, who: name, units: unitsOf(line), source, end: source, cmds });
    take();
  });
  // 名字：標籤或指令的「名字」效果（#speaker 角色:saki）一直用到下一次（只寫 #speaker = 清掉）；「名字：台詞」只管那一句、優先
  let current = '';
  for (const s of steps) {
    for (const e of [...s.cmds, ...(s.kind === 'cmd' ? [s.cmd] : [])].flatMap((c) => c.effects)) if (e.kind === 'name') current = e.name;
    if (s.kind === 'line') s.who = s.name || current;
  }
  return { steps, tail: pending };
}

// 對話框疊舊台詞：speaker = 換人說話時清空；keep = 只留最近幾句（含現在這句）
export type BoxMode = 'speaker' | 'keep';
// 第 index 步時，對話框裡疊在下面的舊台詞是第幾步（新的在前）；指令那一步不算進去也不會清空，標題會清空
export function boxHistory(steps: Step[], index: number, mode: BoxMode, keep: number): number[] {
  const cur = steps[index];
  if (!cur || cur.kind === 'title') return [];
  const out: number[] = [];
  let who = cur.kind === 'line' ? nameOf(cur) : undefined;
  for (let i = index - 1; i >= 0 && (mode === 'speaker' || out.length < keep - 1); i--) {
    const s = steps[i];
    if (s.kind === 'title') break;
    if (s.kind === 'cmd') continue;
    const name = nameOf(s);
    if (mode === 'speaker' && who !== undefined && name !== who) break;
    who = name;
    out.push(i);
  }
  return out;
}

// 每個說話者一個顏色：照劇本裡第一次出場的順序分配，旁白灰色（預覽畫面是暗底，用亮一點的顏色）
const SPEAKER_COLORS = ['#ff8fb1', '#5fd0a8', '#7aa2ff', '#ffb86b', '#c3a6ff', '#6fd3ff', '#e6d36b', '#ff7f7f'];
export const NARRATOR_COLOR = 'rgba(255, 255, 255, 0.35)';
export function speakerColors(steps: Step[]): Map<string, string> {
  const out = new Map<string, string>([['', NARRATOR_COLOR]]);
  for (const s of steps) {
    if (s.kind !== 'line') continue;
    const name = nameOf(s);
    if (!out.has(name)) out.set(name, SPEAKER_COLORS[(out.size - 1) % SPEAKER_COLORS.length]);
  }
  return out;
}

// 播到第 index 步（含）為止，每個指令最後一次寫的參數（@bgm → cafe）；已經播完（index = 步數）就連 tail 也算
export function stateAt(steps: Step[], tail: Cmd[], index: number) {
  const state = new Map<string, string>();
  const apply = (c: Cmd) => {
    const [name, ...args] = c.text.split(/\s+/);
    state.delete(name); // 刪掉再放：最近變動的排在最後
    state.set(name, args.join(' '));
  };
  steps.slice(0, index + 1).forEach((s) => (s.cmds.forEach(apply), s.kind === 'cmd' && apply(s.cmd)));
  if (index >= steps.length) tail.forEach(apply);
  return [...state];
}

// 播到第 index 步（含）為止的畫面：最後一次換的背景、還沒拿掉的 CG、立繪（一個角色一份）、誰在說話
type Shown = { value: string; image?: string };
type Sprite = { key: string; value?: string; image?: string; pos: SpritePos; order: number }; // key：角色（沒有角色參數 = 圖片的值）；order：越大越晚出場或越晚更新
type Scene = { bg?: Shown; cg?: Shown; sprites: Sprite[]; speaker?: string };
export const POS_LABEL: Record<SpritePos, string> = { left: '左', center: '中', right: '右' };
export function sceneAt(steps: Step[], tail: Cmd[], index: number): Scene {
  const scene: Scene = { sprites: [] };
  let order = 0;
  const apply = (c: Cmd) => {
    for (const e of c.effects) {
      if (e.kind === 'bg') scene.bg = e;
      else if (e.kind === 'cg') scene.cg = e;
      else if (e.kind === 'bg-off') scene.bg = undefined;
      else if (e.kind === 'cg-off') scene.cg = undefined;
      else if (e.kind === 'speak') scene.speaker = e.who || undefined;
      else if (e.kind === 'sprite') {
        // 同一個角色：沒寫的（圖片、位置）維持原樣
        const key = e.who ?? e.value!;
        const old = scene.sprites.find((x) => x.key === key);
        const next: Sprite = { key, value: e.value ?? old?.value, image: e.value !== undefined ? e.image : old?.image, pos: e.pos ?? old?.pos ?? 'center', order: ++order };
        scene.sprites = [...scene.sprites.filter((x) => x !== old), next];
      } else if (e.kind === 'sprite-off') {
        // 角色 → 那個角色；圖片 → 顯示這張圖的；位置 → 那個位置的；都沒寫 = 全部
        const gone = (x: Sprite) =>
          e.who !== undefined ? x.key === e.who : e.value !== undefined ? x.value === e.value || x.key === e.value : e.pos ? x.pos === e.pos : true;
        scene.sprites = scene.sprites.filter((x) => !gone(x));
      }
    }
  };
  steps.slice(0, index + 1).forEach((s) => (s.cmds.forEach(apply), s.kind === 'cmd' && apply(s.cmd)));
  if (index >= steps.length) tail.forEach(apply);
  return scene;
}
// 立繪怎麼畫：有人說話時，說話者原大原色，其他人縮到 0.92、壓暗到 70%
//   同一位置好幾個人：說話者在最前，其他照最近出場排；每往後一層再縮 10%、暗 30%、往畫面中間偏移
type Placed = Sprite & { layer: number; scale: number; bright: number; shift: number };
export function placeSprites(sprites: Sprite[], speaker: string | undefined): Placed[] {
  const out: Placed[] = [];
  for (const pos of ['left', 'center', 'right'] as SpritePos[]) {
    const here = sprites.filter((x) => x.pos === pos).sort((a, b) => (a.key === speaker ? -1 : b.key === speaker ? 1 : b.order - a.order));
    here.forEach((x, layer) => {
      const dim = speaker !== undefined && x.key !== speaker;
      const dir = pos === 'left' ? 1 : pos === 'right' ? -1 : layer % 2 ? 1 : -1;
      out.push({ ...x, layer, scale: (dim ? 0.92 : 1) * 0.9 ** layer, bright: (dim ? 0.7 : 1) * 0.7 ** layer, shift: dir * Math.ceil(layer / (pos === 'center' ? 2 : 1)) * 7 });
    });
  }
  return out;
}
// 這一句的名字（previewSteps 算好的 who）
export const nameOf = (step: Extract<Step, { kind: 'line' }>) => step.who;
