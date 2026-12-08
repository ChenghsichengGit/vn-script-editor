// 劇本的簡易預覽（偵錯用）：一次出一行，打字機效果；跳過註解
//   名字：台詞 → 上面顯示名字；沒有「：」= 旁白；= 標題 → 置中顯示
//   指令行（@bgm…）自己一步，用灰字顯示在對話框裡；# 標籤列在下一句的對話框上面；右邊是目前狀態
//   點一下／空白／Enter：還在打就整行出來，打完了就下一行；← / Backspace：上一行；Esc：關掉
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { POS_LABEL, Step, Unit, nameOf, placeSprites, previewSteps, sceneAt, stateAt } from '../script/previewModel';
import { imageSrc } from '../images';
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
          {cmds.length > 0 && (
            <div className="script-preview-cmds">
              {cmds.map((c, i) => (
                <div key={i} className={c.problem ? 'bad' : ''} data-tip={`第 ${c.source + 1} 行`}>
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
        <button type="button" className="icon-btn" data-tip="關閉（Esc）" onClick={onClose}><Icon icon="close" /></button>
      </div>
    </div>,
    document.body,
  );
}
