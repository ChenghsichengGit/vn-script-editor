// 劇本的簡易預覽（偵錯用）：一次出一行，打字機效果；跳過註解
//   名字：台詞 → 上面顯示名字；沒有「：」= 旁白；= 標題 → 置中顯示
//   指令行（@bgm…）自己一步，用灰字顯示在對話框裡；# 標籤列在下一句的對話框上面；右邊是目前狀態
//   點一下／空白／Enter：還在打就整行出來，打完了就下一行；← / Backspace：上一行；Esc：關掉
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { lineKind, commandParts } from '../commandSyntax';
import { PreviewEffect, SpritePos, checkScript, previewEffects } from '../scriptLanguage';
import { imageSrc } from '../images';
import { findRubies } from '../ruby';
import { useKeys } from '../hooks';
import { DEFAULT_FONT_FAMILY, useSettings } from '../settings';
import Icon from './Icon';
import './ScriptPreview.css';

type Unit = { text: string; rt?: string; group?: number }; // 一個字；標音的字帶 rt，同一組標音 group 一樣
// 一個指令或標籤；problem = 那一行的紅線說明；effects = 指令卡「預覽」欄位寫的效果（換背景、CG、名字）
type Cmd = { text: string; source: number; problem?: string; effects: PreviewEffect[] };
// cmds = 上一步到這一步之間的標籤（含這一句後面接的標籤）
type Step = ({ kind: 'line'; name: string; units: Unit[] } | { kind: 'title'; level: number; text: string } | { kind: 'cmd'; cmd: Cmd }) & { source: number; cmds: Cmd[] };

const HEADING = /^(={1,3})\s+(.*)$/;
const codeOf = (line: string) => {
  const i = line.indexOf('//');
  return i < 0 ? line : line.slice(0, i);
};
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
      if (title) steps.push({ kind: 'title', level: h[1].length, text: title.replace(/\{([^{}|\n]+)\|[^{}|\n]*\}/g, '$1'), source, cmds: pending }), take();
      return;
    }
    const code = codeOf(raw);
    const parts = commandParts(code);
    const kind = lineKind(code.trim());
    if (kind === 'command') {
      // 指令行：自己一步，顯示在對話框裡
      steps.push({ kind: 'cmd', cmd: cmd(code, source), source, cmds: pending });
      take();
      return;
    }
    if (kind === 'tag') {
      // # 標籤自己一行：列在下一句上面
      for (const p of parts) pending.push(cmd(code.slice(p.start, p.end), source));
      return;
    }
    const body = unmark((parts.length ? code.slice(0, parts[0].start) : code).trim()); // 台詞後面接的 #標籤 拿掉
    if (!body) return;
    const m = /^([^：\s]{1,20})：\s*(.*)$/.exec(body);
    const [name, line] = m ? [m[1], m[2]] : ['', body];
    const cmds = [...pending, ...parts.map((p) => cmd(code.slice(p.start, p.end), source))];
    steps.push({ kind: 'line', name, units: unitsOf(line), source, cmds });
    take();
  });
  return { steps, tail: pending };
}

// 播到第 index 步（含）為止，每個指令最後一次寫的參數（@bgm → cafe）；已經播完（index = 步數）就連 tail 也算
function stateAt(steps: Step[], tail: Cmd[], index: number) {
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
const POS_LABEL: Record<SpritePos, string> = { left: '左', center: '中', right: '右' };
function sceneAt(steps: Step[], tail: Cmd[], index: number): Scene {
  const scene: Scene = { sprites: [] };
  let order = 0;
  const apply = (c: Cmd) => {
    for (const e of c.effects) {
      if (e.kind === 'bg') scene.bg = e;
      else if (e.kind === 'cg') scene.cg = e;
      else if (e.kind === 'bg-off') scene.bg = undefined;
      else if (e.kind === 'cg-off') scene.cg = undefined;
      else if (e.kind === 'speak') scene.speaker = e.who;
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
function placeSprites(sprites: Sprite[], speaker: string | undefined): Placed[] {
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
// 這一句的名字：標籤（#speaker 角色:saki）的「名字」效果優先
const nameOf = (step: Extract<Step, { kind: 'line' }>) => {
  const e = step.cmds.flatMap((c) => c.effects).filter((x) => x.kind === 'name').pop();
  return e?.kind === 'name' ? e.name : step.name;
};

const STATE_KEY = 'vn-preview-state-open';
const loadStateOpen = () => {
  try {
    return localStorage.getItem(STATE_KEY) === '1';
  } catch {
    return false;
  }
};

const SPEEDS = [
  { id: 'slow', label: '慢', cps: 18 },
  { id: 'normal', label: '中', cps: 36 },
  { id: 'fast', label: '快', cps: 80 },
] as const;
type SpeedId = (typeof SPEEDS)[number]['id'];
const SPEED_KEY = 'vn-preview-speed';
const loadSpeed = (): SpeedId => {
  try {
    const v = localStorage.getItem(SPEED_KEY);
    return SPEEDS.some((s) => s.id === v) ? (v as SpeedId) : 'normal';
  } catch {
    return 'normal';
  }
};

// 打到第 shown 個字：標音同一組只要出現一個字就把讀音一起畫上去
function renderUnits(units: Unit[], shown: number) {
  const out: React.ReactNode[] = [];
  for (let i = 0; i < Math.min(shown, units.length); ) {
    const u = units[i];
    if (u.group === undefined) {
      out.push(u.text);
      i++;
      continue;
    }
    let j = i;
    while (j < units.length && units[j].group === u.group) j++;
    const groupEnd = j;
    out.push(
      <ruby key={i}>
        {units.slice(i, Math.min(groupEnd, shown)).map((x) => x.text).join('')}
        <rt>{u.rt}</rt>
      </ruby>,
    );
    i = groupEnd;
  }
  return out;
}

// 標籤用灰字列在對話框上面、指令顯示在對話框裡（有紅線的用紅字），右邊列出目前狀態
export default function ScriptPreview({ text, startLine, onClose }: { text: string; startLine: number; onClose: () => void }) {
  const settings = useSettings();
  const { steps, tail } = useMemo(() => previewSteps(text), [text]);
  const first = Math.max(0, steps.findIndex((s) => s.source >= startLine));
  const [index, setIndex] = useState(steps.some((s) => s.source >= startLine) ? first : steps.length);
  const [shown, setShown] = useState(0);
  const [speed, setSpeed] = useState<SpeedId>(loadSpeed);
  const step = steps[index] as Step | undefined;
  const total = step?.kind === 'line' ? step.units.length : 0;
  const typing = shown < total;

  // 打字機：每一格多出一個字
  useEffect(() => {
    if (!typing) return;
    const cps = SPEEDS.find((s) => s.id === speed)!.cps;
    const t = window.setTimeout(() => setShown((n) => n + 1), 1000 / cps);
    return () => window.clearTimeout(t);
  }, [typing, shown, speed]);

  const go = (to: number) => {
    setIndex(Math.max(0, Math.min(to, steps.length)));
    setShown(0);
  };
  const next = () => (typing ? setShown(total) : index < steps.length ? go(index + 1) : onClose());
  const prev = () => index > 0 && go(index - 1);
  const pickSpeed = (id: SpeedId) => {
    setSpeed(id);
    try {
      localStorage.setItem(SPEED_KEY, id);
    } catch {
      /* 存不了就只有這次有效 */
    }
  };

  useKeys(
    (e) => {
      if (e.key === 'Escape') return onClose(), true;
      if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowRight' || e.key === 'ArrowDown') return next(), true;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'Backspace') return prev(), true;
      return e.key === 'F5'; // 預覽開著時再按 F5 不要重新整理
    },
    [index, shown, total, typing],
  );

  const font = settings.scriptFontFamily.trim() ? `${settings.scriptFontFamily}, ${DEFAULT_FONT_FAMILY}` : DEFAULT_FONT_FAMILY;
  const cmds = step ? step.cmds : tail;
  const state = useMemo(() => stateAt(steps, tail, index), [steps, tail, index]);
  const scene = useMemo(() => sceneAt(steps, tail, index), [steps, tail, index]);
  const [stateOpen, setStateOpen] = useState(loadStateOpen);
  const toggleState = () => {
    setStateOpen(!stateOpen);
    try {
      localStorage.setItem(STATE_KEY, stateOpen ? '0' : '1');
    } catch {
      /* 存不了就只有這次有效 */
    }
  };
  // 背景／CG 寫了但找不到圖：左上角用字標出來
  const sprites = placeSprites(scene.sprites, scene.speaker);
  const missing = [
    scene.bg && !scene.bg.image && `背景：${scene.bg.value}`,
    ...sprites.map((v) => !v.image && `立繪（${POS_LABEL[v.pos]}）：${v.value ?? v.key}`),
    scene.cg && !scene.cg.image && `CG：${scene.cg.value}`,
  ].filter(Boolean) as string[];
  const name = step?.kind === 'line' ? nameOf(step) : '';
  // 放在 body 底下：編輯器面板（dockview）自己是一層，放在裡面會被側邊欄的框線蓋過去
  return createPortal(
    <div className="script-preview" onMouseDown={(e) => e.preventDefault()}>
      <div className="script-preview-stage" style={{ fontFamily: font }} onClick={next}>
        {scene.bg?.image && <div className="script-preview-bg" style={{ backgroundImage: `url("${imageSrc(scene.bg.image)}")` }} />}
        {sprites.map(
          (v) =>
            v.image && (
              <img
                key={v.key}
                className={`script-preview-sprite ${v.pos}`}
                style={{ zIndex: 10 - v.layer, transform: `translateX(calc(-50% + ${v.shift}%)) scale(${v.scale})`, filter: v.bright < 1 ? `brightness(${v.bright})` : undefined }}
                src={imageSrc(v.image)}
                alt=""
                title={v.key}
                draggable={false}
              />
            ),
        )}
        {scene.cg?.image && <img className="script-preview-cg" src={imageSrc(scene.cg.image)} alt="" draggable={false} />}
        {missing.length > 0 && (
          <div className="script-preview-missing" title="指令卡「預覽」欄位用到的參數值找不到圖片">
            {missing.map((m) => <div key={m}>{m}（沒有圖片）</div>)}
          </div>
        )}
        <div className={`script-preview-state${stateOpen ? ' open' : ''}`} onClick={(e) => e.stopPropagation()}>
          <button type="button" className="script-preview-state-head" onClick={toggleState} title={stateOpen ? '收起' : '展開目前狀態'}>
            <Icon icon={stateOpen ? 'chevron-down' : 'chevron-right'} />
            目前狀態
            <span className="count">{state.length}</span>
          </button>
          {stateOpen &&
            (state.length === 0 ? (
              <div className="script-preview-state-empty">還沒有指令</div>
            ) : (
              state.map(([name, args]) => (
                <div key={name} className="script-preview-state-row">
                  <span className="name">{name}</span>
                  <span className="args">{args || '（沒有參數）'}</span>
                </div>
              ))
            ))}
        </div>
        <div className="script-preview-bottom">
          {cmds.length > 0 && (
            <div className="script-preview-cmds">
              {cmds.map((c, i) => (
                <div key={i} className={c.problem ? 'bad' : ''} title={`第 ${c.source + 1} 行`}>
                  {c.text}
                  {c.problem && <span className="why">　← {c.problem}</span>}
                </div>
              ))}
            </div>
          )}
          {!step ? (
            <div className="script-preview-title end">（劇本結束）</div>
          ) : step.kind === 'title' ? (
            <div className={`script-preview-title level-${step.level}`}>{step.text}</div>
          ) : step.kind === 'cmd' ? (
            <div className="script-preview-box">
              <div className={`script-preview-cmd${step.cmd.problem ? ' bad' : ''}`}>
                {step.cmd.text}
                {step.cmd.problem && <span className="why">　← {step.cmd.problem}</span>}
                <span className="script-preview-more">▼</span>
              </div>
            </div>
          ) : (
            <div className="script-preview-box">
              {name && <div className="script-preview-name">{name}</div>}
              <div className="script-preview-text">
                {renderUnits(step.units, shown)}
                {!typing && <span className="script-preview-more">▼</span>}
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="script-preview-bar" onClick={(e) => e.stopPropagation()}>
        <span className="script-preview-pos">{step ? `第 ${step.source + 1} 行（${index + 1} / ${steps.length}）` : `${steps.length} / ${steps.length}`}</span>
        <span className="script-preview-hint">點一下／空白：下一行　←：上一行　Esc：關閉</span>
        <span className="script-preview-speed">
          {SPEEDS.map((s) => (
            <button key={s.id} type="button" className={speed === s.id ? 'on' : ''} onClick={() => pickSpeed(s.id)}>{s.label}</button>
          ))}
        </span>
        <button type="button" className="icon-btn" title="關閉（Esc）" onClick={onClose}><Icon icon="close" /></button>
      </div>
    </div>,
    document.body,
  );
}
