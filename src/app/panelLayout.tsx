// 側邊欄／浮動面板的版面：哪些區塊顯示在哪、開關區塊、拉寬度、拖區塊（疊成標籤、換邊、變浮動）
import { useEffect, useRef, useState } from 'react';
import Icon from '../components/Icon';
import { ContextMenuItem, SEP } from '../components/ContextMenu';
import { confirmAsk } from '../components/Dialog';
import { dragWith, writeJSON } from '../hooks';
import { SectionId } from '../model';
import { sectionMeta, sectionOrder } from '../sections';
import {
  FLOAT_DEFAULT_H,
  FLOAT_DEFAULT_W,
  FLOAT_MIN_H,
  FLOAT_MIN_W,
  LAYOUT_KEY,
  Layout,
  defaultLayout,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  Side,
  dockSection,
  floatSection,
  hostOf,
  loadLayout,
  membersOf,
  stackSection,
  unstack,
} from '../layout';

type Box = { left: number; top: number; width: number; height: number };
export type PanelHit =
  | { kind: 'dock'; side: Side; before: SectionId | null; mark: 'line' | 'zone'; rect: Box } // 放進側邊欄，插在 before 前面（null = 最後）
  | { kind: 'float'; mark: 'zone'; rect: Box } // 變成浮動視窗
  | { kind: 'stack'; host: SectionId; before: SectionId | null; mark: 'line' | 'zone'; rect: Box }; // 疊到某一格，插在 before 這個標籤前面
type PanelDrag = {
  id: SectionId;
  single: boolean; // 拖的是一個標籤（不是整格）
  ghost: boolean; // 從側邊欄拉出來的才有跟著滑鼠的標籤；浮動面板是整個視窗本身在動
  x: number;
  y: number;
  hit: PanelHit | null;
};

// 版面狀態（存在 localStorage）和所有版面操作
export function usePanelLayout() {
  const [layout, setLayout] = useState<Layout>(loadLayout);
  useEffect(() => writeJSON(LAYOUT_KEY, layout), [layout]);
  const leftVisible = !layout.leftCollapsed;
  const setLeftVisible = (v: boolean | ((visible: boolean) => boolean)) =>
    setLayout((l) => ({ ...l, leftCollapsed: !(typeof v === 'function' ? v(!l.leftCollapsed) : v) }));

  const existing = new Set(sectionOrder());
  // 疊成標籤：一格裡現在看得到的區塊（存在、沒被隱藏），照標籤順序
  const tabsIn = (slot: SectionId) => membersOf(layout, slot).filter((s) => existing.has(s) && !layout.hidden.includes(s));
  const shownIn = (slot: SectionId) => {
    const list = tabsIn(slot);
    const cur = layout.current[slot];
    return cur && list.includes(cur) ? cur : (list[0] ?? slot);
  };
  const visibleIds = (ids: SectionId[]) => ids.filter((s) => tabsIn(s).length > 0);
  const leftSections = visibleIds(layout.left.sections);
  const rightSections = visibleIds(layout.right.sections);
  const floatPanels = layout.floating.filter((f) => tabsIn(f.id).length > 0);
  const showLeft = leftVisible && leftSections.length > 0;
  const showRight = rightSections.length > 0;
  const activeSections = sectionOrder().filter((s) => !layout.hidden.includes(s) && (layout.left.sections.includes(hostOf(layout, s)) ? leftVisible : true));
  const toggleSection = (id: SectionId) => {
    const slot = hostOf(layout, id);
    // 疊在後面的標籤：切過去（看不到的話順便打開），不是隱藏
    if (membersOf(layout, slot).length > 1 && shownIn(slot) !== id) {
      setLayout((l) => ({ ...l, current: { ...l.current, [slot]: id }, hidden: l.hidden.filter((s) => s !== id) }));
      if (layout.left.sections.includes(slot)) setLeftVisible(true);
      return;
    }
    if (activeSections.includes(id)) {
      setLayout((l) => ({ ...l, hidden: [...l.hidden, id] }));
    } else {
      setLayout((l) => ({ ...l, hidden: l.hidden.filter((s) => s !== id), ...(membersOf(l, slot).length > 1 && { current: { ...l.current, [slot]: id } }) }));
      if (layout.left.sections.includes(slot)) setLeftVisible(true);
    }
  };
  const startWidthResize = (side: Side, e: React.MouseEvent) => {
    e.preventDefault();
    dragWith((ev) => {
      const w = side === 'left' ? ev.clientX - 48 : window.innerWidth - ev.clientX;
      setLayout((l) => ({ ...l, [side]: { ...l[side], width: Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, w)) } }));
    });
  };
  const patchFloat = (id: SectionId, patch: Partial<Layout['floating'][number]>) =>
    setLayout((l) => ({ ...l, floating: l.floating.map((f) => (f.id === id ? { ...f, ...patch } : f)) }));
  const bringToFront = (id: SectionId) =>
    setLayout((l) => {
      const z = Math.max(0, ...l.floating.map((f) => f.z)) + 1;
      return { ...l, floating: l.floating.map((f) => (f.id === id ? { ...f, z } : f)) };
    });
  const mainRef = useRef<HTMLDivElement>(null);
  const [panelDrag, setPanelDrag] = useState<PanelDrag | null>(null);
  // single = 按住的是標籤：只拖這一個區塊（從那一疊拿出來）；否則拖的是整格（標題列空白處；浮動視窗就是移動視窗）
  const startPanelDrag = (id: SectionId, e: React.MouseEvent, single = false) => {
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const float = single ? undefined : layout.floating.find((f) => f.id === id);
    const alone = membersOf(layout, hostOf(layout, id)).length < 2;
    const skipSlot = !single || alone ? id : null; // 放到自己身上沒意義的那一格
    const layerRect = mainRef.current!.getBoundingClientRect();
    const shown = float
      ? document.querySelector<HTMLElement>(`.float-panel[data-float="${id}"]`)?.getBoundingClientRect()
      : undefined;
    const floatW = shown?.width ?? float?.w ?? 0;
    const floatH = shown?.height ?? float?.h ?? 0;
    const grabX = float ? startX - (shown?.left ?? layerRect.left + float.x) : 0;
    const grabY = float ? startY - (shown?.top ?? layerRect.top + float.y) : 0;
    let started = false;
    let hit: PanelHit | null = null;
    dragWith(
      (ev) => {
        if (!started && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
        started = true;
        hit = hitTestPanel(ev.clientX, ev.clientY, id, skipSlot, !float);
        if (float) {
          const x = Math.min(Math.max(0, ev.clientX - layerRect.left - grabX), Math.max(0, layerRect.width - floatW));
          const y = Math.min(Math.max(0, ev.clientY - layerRect.top - grabY), Math.max(0, layerRect.height - floatH));
          patchFloat(id, { x, y, w: floatW, h: floatH }); // 一開始拖就把縮小後的大小定下來，面板才不會邊拖邊變大
        }
        setPanelDrag({ id, single, ghost: !float, x: ev.clientX, y: ev.clientY, hit });
      },
      (ev) => {
        setPanelDrag(null);
        const target = hit;
        if (!started || !target) return;
        // 只拖一個標籤：先從那一疊拿出來（拿走佔位的區塊時，原本插在它前面的改成插在接手的區塊前面）
        const free = (l: Layout) => (single ? unstack(l, id) : l);
        const heir = single ? membersOf(layout, id).find((s) => s !== id) : undefined;
        if (target.kind === 'stack') {
          setLayout((l) => stackSection(l, id, target.host, target.before, !single));
          if (layout.left.sections.includes(target.host)) setLeftVisible(true);
        } else if (target.kind === 'dock') {
          const before = target.before === id && heir ? heir : target.before;
          setLayout((l) => dockSection(free(l), id, target.side, before));
          if (target.side === 'left') setLeftVisible(true);
        } else if (!float) {
          const w = Math.min(FLOAT_DEFAULT_W, layerRect.width);
          const h = Math.min(FLOAT_DEFAULT_H, layerRect.height);
          const x = Math.min(Math.max(0, ev.clientX - layerRect.left - 40), Math.max(0, layerRect.width - w));
          const y = Math.min(Math.max(0, ev.clientY - layerRect.top - 12), Math.max(0, layerRect.height - h));
          setLayout((l) => floatSection(free(l), id, { x, y, w: Math.max(FLOAT_MIN_W, w), h: Math.max(FLOAT_MIN_H, h) }));
        }
      },
    );
  };
  const togglePanel = (tab: Layout['panelTab']) =>
    setLayout((l) => (l.problemsOpen && l.panelTab === tab ? { ...l, problemsOpen: false } : { ...l, problemsOpen: true, panelTab: tab }));
  const onLayoutChange = (patch: Partial<Layout>) => setLayout((l) => ({ ...l, ...patch }));
  // 區塊標題列右鍵的「版面」選單：不用拖也能換位置（slot = 這一格佔位的區塊，疊在一起的標籤一起搬）
  const layoutMenu = (slot: SectionId): ContextMenuItem[] => {
    const onLeft = layout.left.sections.includes(slot);
    const onRight = layout.right.sections.includes(slot);
    const floating = layout.floating.some((f) => f.id === slot);
    const toFloat = () => {
      const box = mainRef.current?.getBoundingClientRect();
      const w = Math.min(FLOAT_DEFAULT_W, box?.width ?? FLOAT_DEFAULT_W);
      const h = Math.min(FLOAT_DEFAULT_H, box?.height ?? FLOAT_DEFAULT_H);
      const x = Math.max(0, ((box?.width ?? w) - w) / 2);
      const y = Math.max(0, ((box?.height ?? h) - h) / 3);
      setLayout((l) => floatSection(l, slot, { x, y, w: Math.max(FLOAT_MIN_W, w), h: Math.max(FLOAT_MIN_H, h) }));
    };
    return [
      SEP,
      {
        label: '版面',
        children: [
          { label: '移到左側欄', disabled: onLeft, onClick: () => (setLayout((l) => dockSection(l, slot, 'left', null)), setLeftVisible(true)) },
          { label: '移到右側欄', disabled: onRight, onClick: () => setLayout((l) => dockSection(l, slot, 'right', null)) },
          { label: '變成浮動視窗', disabled: floating, onClick: toFloat },
          SEP,
          { label: '隱藏這個區塊', onClick: () => setLayout((l) => ({ ...l, hidden: [...new Set([...l.hidden, ...membersOf(l, slot)])] })) },
          {
            label: '重設整個版面…',
            onClick: async () => {
              if (await confirmAsk('所有區塊回到左側欄的預設位置，浮動視窗、疊成標籤、寬度都會還原。', { title: '重設版面', ok: '重設' })) setLayout(defaultLayout());
            },
          },
        ],
      },
    ];
  };
  // 拖區塊時，沒有側邊欄的那一邊顯示可以放的區域
  const dockZones: Side[] = panelDrag ? (['left', 'right'] as Side[]).filter((s) => !(s === 'left' ? showLeft : showRight)) : [];
  return {
    layout,
    setLayout,
    onLayoutChange,
    layoutMenu,
    leftVisible,
    setLeftVisible,
    tabsIn,
    shownIn,
    leftSections,
    rightSections,
    floatPanels,
    showLeft,
    showRight,
    activeSections,
    toggleSection,
    togglePanel,
    startWidthResize,
    patchFloat,
    bringToFront,
    mainRef,
    panelDrag,
    startPanelDrag,
    dockZones,
  };
}

// 拖區塊時的放置位置提示和跟著滑鼠的標籤
export function PanelDragOverlay({ drag, tabsIn }: { drag: PanelDrag | null; tabsIn: (slot: SectionId) => SectionId[] }) {
  if (!drag) return null;
  return (
    <>
      {drag.hit && <div className={drag.hit.mark === 'line' ? 'drop-line' : 'drop-zone'} style={{ ...drag.hit.rect }} />}
      {drag.ghost && (
        <div className="drag-ghost" style={{ left: drag.x + 12, top: drag.y + 8 }}>
          {(drag.single ? [drag.id] : tabsIn(drag.id)).map((s) => (
            <span key={s} className="drag-ghost-item">
              <Icon icon={sectionMeta(s).icon} /> {sectionMeta(s).title}
            </span>
          ))}
        </div>
      )}
    </>
  );
}

const boxOf = (r: DOMRect): Box => ({ left: r.left, top: r.top, width: r.width, height: r.height });

// 滑鼠在某一格（側邊欄或浮動視窗）的標題列上：疊進去；有標籤列就算插在哪個標籤前面
function hitTestStack(x: number, y: number, dragId: SectionId, skipSlot: SectionId | null): PanelHit | null {
  for (const el of document.elementsFromPoint(x, y)) {
    const header = (el as HTMLElement).closest?.<HTMLElement>('.section-header');
    const section = header?.parentElement;
    if (!header || !section?.classList.contains('section')) continue;
    const host = section.dataset.slot as SectionId | undefined;
    if (!host || host === skipSlot) continue; // 是自己（例如正在拖的浮動視窗）：看底下那一層
    const tabs = [...header.querySelectorAll<HTMLElement>('.section-tab')].filter((t) => t.dataset.tab !== dragId);
    if (tabs.length === 0) return { kind: 'stack', host, before: null, mark: 'zone', rect: boxOf(header.getBoundingClientRect()) };
    const hr = header.getBoundingClientRect();
    let before: SectionId | null = null;
    let lineX = tabs[tabs.length - 1].getBoundingClientRect().right;
    for (const t of tabs) {
      const tr = t.getBoundingClientRect();
      if (x < tr.left + tr.width / 2) {
        before = t.dataset.tab as SectionId;
        lineX = tr.left;
        break;
      }
    }
    return { kind: 'stack', host, before, mark: 'line', rect: { left: lineX - 1, top: hr.top + 2, width: 3, height: hr.height - 4 } };
  }
  return null;
}

function hitTestPanel(x: number, y: number, dragId: SectionId, skipSlot: SectionId | null, allowFloat: boolean): PanelHit | null {
  const inside = (r: DOMRect) => x >= r.left && x < r.right && y >= r.top && y < r.bottom;
  const onHeader = hitTestStack(x, y, dragId, skipSlot);
  if (onHeader) return onHeader;
  for (const side of ['left', 'right'] as Side[]) {
    const bar = document.querySelector<HTMLElement>(`.sidebar[data-side="${side}"]`);
    if (bar) {
      const r = bar.getBoundingClientRect();
      if (!inside(r)) continue;
      const panels = [...bar.querySelectorAll<HTMLElement>(':scope > .section')].filter((el) => el.dataset.slot !== skipSlot);
      let before: SectionId | null = null;
      let lineY = panels.length ? panels[panels.length - 1].getBoundingClientRect().bottom : r.top;
      for (const el of panels) {
        const pr = el.getBoundingClientRect();
        if (y < pr.top + pr.height / 2) {
          before = el.dataset.slot as SectionId;
          lineY = pr.top;
          break;
        }
      }
      return { kind: 'dock', side, before, mark: 'line', rect: { left: r.left, top: lineY - 1, width: r.width, height: 3 } };
    }
    const zone = document.querySelector<HTMLElement>(`[data-dock-zone="${side}"]`);
    if (zone && inside(zone.getBoundingClientRect())) {
      return { kind: 'dock', side, before: null, mark: 'zone', rect: boxOf(zone.getBoundingClientRect()) };
    }
  }
  if (allowFloat) {
    const editor = document.querySelector<HTMLElement>('.editor-area');
    if (editor && inside(editor.getBoundingClientRect())) {
      return { kind: 'float', mark: 'zone', rect: boxOf(editor.getBoundingClientRect()) };
    }
  }
  return null;
}
