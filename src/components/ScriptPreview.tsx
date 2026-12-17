// 劇本的簡易預覽（偵錯用）：一次出一行，打字機效果；跳過註解
//   名字：台詞 → 上面顯示名字；沒有「：」= 旁白；= 標題 → 置中顯示
//   指令行（@bgm…）自己一步，列在對話框上方（框裡留著上一句）；# 標籤列在下一句的對話框上面；右邊是目前狀態
//   點一下／空白／Enter：還在打就整行出來，打完了就下一行；← / Backspace：上一行；Esc：關掉
//   AUTO：打完字停一下自動下一行；快進（按鈕或按住 Ctrl）：整行直接出來、很快換下一行；到劇本結束都會停
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BoxMode, POS_LABEL, Step, Unit, boxHistory, nameOf, placeSprites, previewSteps, sceneAt, speakerColors, stateAt } from '../script/previewModel';
import { imageSrc, useImageTick } from '../images';
import { useEscape, useKeys } from '../hooks';
import { DEFAULT_FONT_FAMILY, useSettings } from '../settings';
import Icon from './Icon';
import './ScriptPreview.css';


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
const SKIP_MS = 60; // 快進：每一行停多久
// AUTO：打完字後停多久（台詞越長停越久）
const autoWait = (step: Step | undefined) => (step?.kind === 'line' ? Math.min(4000, 1200 + step.units.length * 40) : 600);
const loadSpeed = (): SpeedId => {
  try {
    const v = localStorage.getItem(SPEED_KEY);
    return SPEEDS.some((s) => s.id === v) ? (v as SpeedId) : 'normal';
  } catch {
    return 'normal';
  }
};

// 對話框疊舊台詞的方式（換人清空／只留最近幾句）
const BOX_KEY = 'vn-preview-box';
const KEEPS = [2, 3, 4];
type BoxSetting = { mode: BoxMode; keep: number };
const loadBox = (): BoxSetting => {
  try {
    const v = JSON.parse(localStorage.getItem(BOX_KEY) ?? '{}');
    return { mode: v.mode === 'keep' ? 'keep' : 'speaker', keep: KEEPS.includes(v.keep) ? v.keep : 3 };
  } catch {
    return { mode: 'speaker', keep: 3 };
  }
};
// 疊在下面第 depth 層（0 = 現在這句）：越下面越小越淡
const OLD_OPACITY = [1, 0.55, 0.35, 0.22];
const layerStyle = (depth: number) => ({ fontSize: `${0.88 ** depth}em`, opacity: OLD_OPACITY[Math.min(depth, OLD_OPACITY.length - 1)] });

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
  const first = Math.max(0, steps.findIndex((s) => s.end >= startLine));
  const [index, setIndex] = useState(steps.some((s) => s.end >= startLine) ? first : steps.length);
  const [shown, setShown] = useState(0);
  const [speed, setSpeed] = useState<SpeedId>(loadSpeed);
  const [auto, setAuto] = useState(false);
  const [skipOn, setSkipOn] = useState(false);
  const [ctrl, setCtrl] = useState(false); // 按住 Ctrl
  const skipping = skipOn || ctrl;
  const step = steps[index] as Step | undefined;
  const atEnd = !step;
  const total = step?.kind === 'line' ? step.units.length : 0;
  const typing = !skipping && shown < total;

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
  const [box, setBox] = useState(loadBox);
  const pickBox = (next: Partial<BoxSetting>) => {
    const v = { ...box, ...next };
    setBox(v);
    try {
      localStorage.setItem(BOX_KEY, JSON.stringify(v));
    } catch {
      /* 存不了就只有這次有效 */
    }
  };
  // 對話框裡顯示哪一句：指令那一步列在對話框上方，框裡留著上一句台詞（中間隔著標題就沒有）
  const lineAt = useMemo(() => {
    if (steps[index]?.kind !== 'cmd') return index;
    for (let i = index - 1; i >= 0; i--) if (steps[i].kind !== 'cmd') return steps[i].kind === 'line' ? i : -1;
    return -1;
  }, [steps, index]);
  const boxLine = steps[lineAt]?.kind === 'line' ? (steps[lineAt] as Extract<Step, { kind: 'line' }>) : undefined;
  const history = useMemo(() => (lineAt < 0 ? [] : boxHistory(steps, lineAt, box.mode, box.keep)), [steps, lineAt, box]);
  const colors = useMemo(() => speakerColors(steps), [steps]);
  const bars = box.mode === 'keep';
  const colorOf = (s: Step) => (s.kind === 'line' ? colors.get(nameOf(s)) : undefined);
  const pickSpeed = (id: SpeedId) => {
    setSpeed(id);
    try {
      localStorage.setItem(SPEED_KEY, id);
    } catch {
      /* 存不了就只有這次有效 */
    }
  };

  // 快進：一行一行很快往下，到劇本結束就停（快進按鈕也關掉，不然按 ← 回去又馬上被推回結尾）
  useEffect(() => {
    if (atEnd) setSkipOn(false);
    if (!skipping || atEnd) return;
    const t = window.setTimeout(() => go(index + 1), SKIP_MS);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skipping, atEnd, index]);
  // AUTO：打完字停一下再下一行
  useEffect(() => {
    if (!auto || skipping || typing || atEnd) return;
    const t = window.setTimeout(() => go(index + 1), autoWait(step));
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, skipping, typing, atEnd, index]);
  // 按住 Ctrl 快進：放開、按了別的鍵（Ctrl＋其他是快捷鍵）、切到別的視窗就停
  useEffect(() => {
    const down = (e: KeyboardEvent) => setCtrl(e.key === 'Control');
    const up = (e: KeyboardEvent) => e.key === 'Control' && setCtrl(false);
    const off = () => setCtrl(false);
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', off);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', off);
    };
  }, []);

  // 打開時把焦點從編輯器拿過來（不然 Esc 會先被編輯器用掉、打的字會跑進劇本），關掉時還回去
  const rootRef = useRef<HTMLDivElement>(null);
  useImageTick(); // 圖片檔被外部改了（AI 放圖、換掉同名檔案）就重新讀
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    rootRef.current?.focus();
    return () => prev?.focus?.();
  }, []);

  useEscape(onClose);
  useKeys(
    (e) => {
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
  const name = boxLine ? nameOf(boxLine) : '';
  const isCmd = step?.kind === 'cmd';
  // 放在 body 底下：編輯器面板（dockview）自己是一層，放在裡面會被側邊欄的框線蓋過去
  return createPortal(
    <div ref={rootRef} tabIndex={-1} className="script-preview" onMouseDown={(e) => e.preventDefault()}>
      {/* 16:9 的遊戲畫面置中，多的地方留黑邊（點黑邊也是下一行） */}
      <div className="script-preview-frame" onClick={next}>
        <div className="script-preview-stage" style={{ fontFamily: font }}>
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
                  data-tip={v.key}
                  draggable={false}
                />
              ),
          )}
          {scene.cg?.image && <img className="script-preview-cg" src={imageSrc(scene.cg.image)} alt="" draggable={false} />}
          {missing.length > 0 && (
            <div className="script-preview-missing" data-tip="指令卡「預覽」欄位用到的參數值找不到圖片">
              {missing.map((m) => <div key={m}>{m}（沒有圖片）</div>)}
            </div>
          )}
          <div className={`script-preview-state${stateOpen ? ' open' : ''}`} onClick={(e) => e.stopPropagation()}>
            <button type="button" className="script-preview-state-head" onClick={toggleState} data-tip={stateOpen ? '收起' : '展開目前狀態'}>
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
            {/* 對話框上方：這一句前面的標籤；指令那一步 = 那個指令（亮一點，▼ 表示停在這裡） */}
            {(isCmd || cmds.length > 0) && (
              <div className={`script-preview-cmds${isCmd ? ' current' : ''}`}>
                {(step?.kind === 'cmd' ? [step.cmd] : cmds).map((c, i) => (
                  <div key={i} className={c.problem ? 'bad' : ''} data-tip={`第 ${c.source + 1} 行`}>
                    {c.text}
                    {c.problem && <span className="why">　← {c.problem}</span>}
                    {isCmd && <span className="script-preview-more">▼</span>}
                  </div>
                ))}
              </div>
            )}
            {!step ? (
              <div className="script-preview-title end">（劇本結束）</div>
            ) : step.kind === 'title' ? (
              <div className={`script-preview-title level-${step.level}`}>{step.text}</div>
            ) : (
              <div className="script-preview-box">
                {name && <div className="script-preview-name">{name}</div>}
                {/* 現在這一步在最上面，舊台詞往下疊（key = 第幾步，往下移時才有縮小變淡的動畫） */}
                <div className={`script-preview-lines${bars ? ' bars' : ''}`}>
                  {boxLine && (
                    <div key={lineAt} className="script-preview-text" style={{ ...layerStyle(0), borderColor: bars ? colorOf(boxLine) : undefined }}>
                      {renderUnits(boxLine.units, lineAt === index ? (skipping ? total : shown) : boxLine.units.length)}
                      {lineAt === index && !typing && <span className="script-preview-more">▼</span>}
                    </div>
                  )}
                  {history.map((i, d) => {
                    const old = steps[i] as Extract<Step, { kind: 'line' }>;
                    return (
                      <div key={i} className="script-preview-text old" style={{ ...layerStyle(d + 1), borderColor: bars ? colorOf(old) : undefined }}>
                        {renderUnits(old.units, old.units.length)}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
      <div className="script-preview-bar" onClick={(e) => e.stopPropagation()}>
        <span className="script-preview-pos">{step ? `第 ${step.source + 1} 行（${index + 1} / ${steps.length}）` : `${steps.length} / ${steps.length}`}</span>
        <span className="script-preview-hint">點一下／空白：下一行　←：上一行　按住 Ctrl：快進　Esc：結束</span>
        <span className="script-preview-speed">
          <button type="button" className={auto ? 'on' : ''} onClick={() => setAuto(!auto)} data-tip="自動播放：打完字停一下就換下一行">AUTO</button>
          <button type="button" className={skipping ? 'on' : ''} onClick={() => setSkipOn(!skipOn)} data-tip="快進：整行直接出來、很快換下一行（按住 Ctrl 也可以）">快進</button>
        </span>
        <span className="script-preview-speed">
          <button type="button" className={box.mode === 'speaker' ? 'on' : ''} onClick={() => pickBox({ mode: 'speaker' })} data-tip="對話框疊之前的台詞，換人說話時清空">
            換人清空
          </button>
          <button type="button" className={box.mode === 'keep' ? 'on' : ''} onClick={() => pickBox({ mode: 'keep' })} data-tip="對話框只留最近幾句台詞，左邊的顏色條標出是誰說的">
            保留最近
          </button>
          {bars &&
            KEEPS.map((n) => (
              <button key={n} type="button" className={box.keep === n ? 'on' : ''} onClick={() => pickBox({ keep: n })} data-tip={`最多 ${n} 句`}>
                {n}
              </button>
            ))}
        </span>
        <span className="script-preview-speed">
          {SPEEDS.map((s) => (
            <button key={s.id} type="button" className={speed === s.id ? 'on' : ''} onClick={() => pickSpeed(s.id)}>{s.label}</button>
          ))}
        </span>
        <span className="script-preview-speed">
          <button type="button" data-tip="Esc" onClick={onClose}>結束</button>
        </span>
      </div>
    </div>,
    document.body,
  );
}
