// 劇本裡的方塊（Notion 式編輯器）：
//   資源參數（例如 #切換立繪 桃花 左 立繪_momoka_normal）：淺藍底、帶縮圖的小標籤「立繪_桃花_一般」
//   設定卡：指令參數是卡片名稱或欄位內容、一般文字裡的 \名稱\ → 區塊顏色的標籤（\ 藏起來）
//   標籤是一整塊：游標左右移動直接跳過、Backspace／Delete 整個刪掉、選取時一起反白
//   點一下：選取整顆（再按 Enter 換別的、F2 改原文、Delete 刪掉）；點右邊的 ▾：直接打開清單換別的
//   雙擊：變回原文修改（Enter 套用、Esc 還原，游標離開就變回標籤）；Ctrl＋點：開啟詳情
//   文件裡存的還是原文
import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { EditorState, Plugin, PluginKey, TextSelection, Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, EditorView } from '@tiptap/pm/view';
import { ScriptChip, chipClass, colorSpots, displayNameFixes, onScriptDataChange, scriptChips } from '../scriptLanguage';
import { imageSrc } from '../images';
import { openAsset } from '../assets';
import { openCardById } from '../cardLinks';
import { getCompletion, openReplaceCompletion } from './VnsCompletion';
import { liveSelection } from './ParamLineInput';

type Chip = { from: number; to: number; chip: ScriptChip };
const CHIP_BLOCKS = new Set(['vnsCommand', 'paragraph', 'heading']); // 註解不算
// 區塊的文字：標音（一個節點）算一個字，位置才對得上
export const blockText = (node: PMNode) => node.textBetween(0, node.content.size, undefined, '￼');
// openAt：雙擊打開、正在顯示原文的那一個（標籤的起點；null = 沒有）
// swatches：color 類型的值前面的小色塊
type Swatch = { pos: number; css: string };
// draft：改原文前的字（Esc 還原用）；from～to 跟著文件位置移動，游標離開這段就不算了
type Draft = { from: number; to: number; orig: string };
// picked：點一下選中的那一顆（標籤的起點；游標放在它後面）。瀏覽器沒辦法選取藏起來的原文，所以自己記
type ChipState = { chips: Chip[]; swatches: Swatch[]; set: DecorationSet; openAt: number | null; picked: number | null; sig: string; draft?: Draft | null };
type Meta = { openAt: number | null } | { pick: number | null } | 'refresh' | 'fix';

const key = new PluginKey<ChipState>('vnsAssetChips');

function findChips(doc: PMNode): Chip[] {
  const out: Chip[] = [];
  doc.forEach((node, offset) => {
    if (!CHIP_BLOCKS.has(node.type.name)) return;
    for (const c of scriptChips(blockText(node))) out.push({ from: offset + 1 + c.start, to: offset + 1 + c.end, chip: c });
  });
  return out;
}
function findSwatches(doc: PMNode): Swatch[] {
  const out: Swatch[] = [];
  doc.forEach((node, offset) => {
    if (node.type.name !== 'vnsCommand' && node.type.name !== 'paragraph') return;
    for (const s of colorSpots(blockText(node))) out.push({ pos: offset + 1 + s.start, css: s.css });
  });
  return out;
}
function swatchWidget(css: string) {
  const el = document.createElement('span');
  el.className = 'vns-color-swatch';
  el.style.background = css;
  el.contentEditable = 'false';
  return el;
}

const touches = (c: Chip, from: number, to: number) => from <= c.to && to >= c.from;
// 選取範圍整個蓋住這個標籤
const covered = (c: Chip, from: number, to: number) => from < to && from <= c.from && to >= c.to;

function chipWidget(chip: Chip, selected: boolean) {
  return (view: EditorView) => {
    const el = document.createElement('span');
    el.className = `vns-asset-chip${chipClass(chip.chip)}${selected ? ' selected' : ''}`;
    el.contentEditable = 'false';
    el.dataset.tip = chip.chip.tip;
    if (chip.chip.image) {
      const img = document.createElement('img');
      img.src = imageSrc(chip.chip.image);
      img.alt = '';
      img.draggable = false;
      img.onerror = () => img.remove();
      el.appendChild(img);
    }
    const label = document.createElement('span');
    label.className = 'vns-chip-label';
    label.textContent = chip.chip.label;
    el.appendChild(label);
    const drop = document.createElement('span');
    drop.className = 'vns-chip-drop codicon codicon-chevron-down';
    drop.dataset.tip = '換成別的';
    el.appendChild(drop);
    // 位置要現找（文件改過，建立標籤時的位置可能已經不對）
    const current = () => {
      try {
        const pos = view.posAtDOM(el, 0);
        return key.getState(view.state)?.chips.find((c) => c.from === pos);
      } catch {
        return undefined;
      }
    };
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (e.button !== 0 || !view.editable) return;
      const c = current() ?? chip;
      if (e.ctrlKey || e.metaKey) {
        const t = c.chip.target;
        return void (t.kind === 'asset' ? openAsset(t.path) : openCardById(t.section, t.id));
      }
      if (e.detail >= 2) return void openRaw(view, c); // 雙擊：變回原文
      if ((e.target as HTMLElement).closest('.vns-chip-drop')) return void openReplaceCompletion(view, c.from, c.to, el);
      // 點本體：選中整顆（游標放在它後面）
      view.focus();
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, c.to)).setMeta(key, { pick: c.from } satisfies Meta));
    });
    return el;
  };
}

// 變回原文修改，游標放在名稱後面
function openRaw(view: EditorView, c: Chip) {
  view.focus();
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, c.to)).setMeta(key, { openAt: c.from } satisfies Meta));
}

// 改原文的草稿：跟著文件移動；打開時記下原本的字，關掉或游標離開就丟掉
function withDraft(next: ChipState, old: ChipState, tr: Transaction, meta: Meta | undefined, state: EditorState): ChipState {
  let draft = old.draft ?? null;
  if (draft && tr.docChanged) draft = { from: tr.mapping.map(draft.from, -1), to: tr.mapping.map(draft.to, 1), orig: draft.orig };
  if (meta && typeof meta === 'object' && 'openAt' in meta) {
    const c = meta.openAt === null ? undefined : next.chips.find((x) => x.from === meta.openAt);
    draft = c ? { from: c.from, to: c.to, orig: state.doc.textBetween(c.from, c.to) } : null;
  }
  const { head } = state.selection;
  if (draft && (head < draft.from || head > draft.to)) draft = null;
  return next.draft === draft ? next : { ...next, draft };
}

// Esc：改原文時還原成打開前的字
function restoreDraft(view: EditorView) {
  const d = key.getState(view.state)?.draft;
  if (!d) return false;
  const tr = view.state.tr.insertText(d.orig, d.from, d.to);
  tr.setSelection(TextSelection.create(tr.doc, d.from + d.orig.length));
  view.dispatch(tr.setMeta(key, { openAt: null } satisfies Meta));
  return true;
}

// 選中的那一顆（點一下選的，或選取範圍剛好是一整顆）
function selectedChip(state: EditorState) {
  const st = key.getState(state);
  if (!st) return undefined;
  if (st.picked !== null) return st.chips.find((c) => c.from === st.picked);
  const { from, to } = state.selection;
  return st.chips.find((c) => c.from !== st.openAt && c.from === from && c.to === to);
}
const unpick = (view: EditorView) => {
  if (key.getState(view.state)?.picked == null) return false;
  view.dispatch(view.state.tr.setMeta(key, { pick: null } satisfies Meta));
  return true;
};

// 方塊在畫面上的元素（找不到 = null）
function chipEl(view: EditorView, chip: Chip): HTMLElement | null {
  for (const el of view.dom.querySelectorAll<HTMLElement>('.vns-asset-chip')) {
    try {
      if (view.posAtDOM(el, 0) === chip.from) return el;
    } catch {
      /* 不是這個 */
    }
  }
  return null;
}

function build(state: EditorState, chips: Chip[], swatches: Swatch[], openAt: number | null, picked: number | null = null): ChipState {
  const { from, to } = state.selection;
  const open = openAt !== null && chips.find((c) => c.from === openAt && touches(c, from, to));
  const decos: Decoration[] = swatches.map((s) => Decoration.widget(s.pos, () => swatchWidget(s.css), { side: -1, ignoreSelection: true, key: `sw${s.css}` }));
  const sig: string[] = [];
  for (const c of chips) {
    if (c === open) {
      decos.push(Decoration.inline(c.from, c.to, { class: 'vns-asset-open', 'data-tip': c.chip.tip }));
      sig.push('o');
      continue;
    }
    const selected = c.from === picked || covered(c, from, to);
    sig.push(selected ? 's' : '-');
    decos.push(Decoration.inline(c.from, c.to, { class: 'vns-asset-raw' }));
    decos.push(
      Decoration.widget(c.from, chipWidget(c, selected), {
        side: 1, // 畫在游標右邊：游標在標籤前面時，畫面上也在標籤前面
        ignoreSelection: true,
        stopEvent: (e) => e.type.startsWith('mouse') || e.type === 'click' || e.type === 'dblclick', // 滑鼠交給標籤自己處理，編輯器不要再移游標
        key: `${c.chip.key}\u0000${c.from}\u0000${selected}`,
      }),
    );
  }
  const pick = picked !== null && chips.some((c) => c.from === picked && c !== open) ? picked : null;
  return { chips, swatches, openAt: open ? open.from : null, picked: pick, set: DecorationSet.create(state.doc, decos), sig: sig.join('') };
}

// 游標跑進關著的標籤中間（左右鍵、點擊）：移到標籤的邊上，往哪邊走就移到哪邊
function skipChips(oldState: EditorState, newState: EditorState): Transaction | null {
  const sel = newState.selection;
  if (!sel.empty) return null;
  const st = key.getState(newState);
  const head = sel.head;
  const chip = st?.chips.find((c) => c.from < head && head < c.to && c.from !== st.openAt);
  if (!chip) return null;
  const old = oldState.selection.head;
  const target = old >= chip.to ? chip.from : old <= chip.from ? chip.to : head - chip.from < chip.to - head ? chip.from : chip.to;
  return newState.tr.setSelection(TextSelection.create(newState.doc, target));
}

// 打的是顯示名稱（資源的顯示名稱、名稱寫入別的欄位的設定卡名稱）：打完（後面按了空白，或游標離開那一行）就換成寫入的名稱，畫面上還是顯示標籤
//   檢查剛改過、游標所在、游標剛離開的指令行（和台詞行後面的標籤）；游標還碰著的那個字先不換（可能還在打）
function fixDisplayNames(trs: readonly Transaction[], oldState: EditorState, newState: EditorState) {
  if (!trs.some((t) => t.docChanged || t.selectionSet) || trs.some((t) => t.getMeta(key) === 'fix')) return null;
  let oldHead = oldState.selection.head;
  for (const t of trs) oldHead = t.mapping.map(oldHead, -1); // 往左靠：在行尾按 Enter 時，留在剛打完的那一行，不跟著跑到新的一行
  const caret = newState.selection.head;
  const blocks = new Set<number>();
  const blockAt = (pos: number) => {
    const $p = newState.doc.resolve(Math.min(pos, newState.doc.content.size));
    if ($p.depth >= 1 && ($p.parent.type.name === 'vnsCommand' || $p.parent.type.name === 'paragraph')) blocks.add($p.before()); // 台詞後面的標籤也換
  };
  blockAt(caret);
  blockAt(oldHead);
  if (!blocks.size) return null;
  let tr: Transaction | null = null;
  for (const start of [...blocks].sort((a, b) => b - a)) {
    const node = newState.doc.nodeAt(start);
    if (!node) continue;
    const fixes = displayNameFixes(node.textContent)
      .map((f) => ({ ...f, from: start + 1 + f.start, to: start + 1 + f.end }))
      .filter((f) => caret < f.from || caret > f.to);
    for (const f of fixes.reverse()) (tr ??= newState.tr).insertText(f.name, f.from, f.to);
  }
  return tr && tr.setMeta(key, 'fix');
}

// 左右鍵碰到標籤：一次跳過整個標籤（瀏覽器自己移的話會連行尾一起跳過）；按著 Shift 就把整個標籤選進去
function moveOverChip(view: EditorView, event: KeyboardEvent) {
  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return false;
  if (event.ctrlKey || event.altKey || event.metaKey) return false;
  const { head, anchor } = liveSelection(view); // 連續按鍵時，編輯器可能還沒讀到上一次移動的結果
  const { state } = view;
  const st = key.getState(state);
  const empty = head === anchor;
  const right = event.key === 'ArrowRight';
  if (!event.shiftKey && !empty) return false;
  const closed = st ? st.chips.filter((c) => c.from !== st.openAt) : [];
  const chip = closed.find((c) => (right ? c.from === head : c.to === head));
  let target = chip ? (right ? chip.to : chip.from) : -1;
  if (!chip) {
    // 游標在標籤邊上、往外移一格：自己移（瀏覽器從藏起來的原文裡往旁邊移，會直接跳到行尾）
    if (!closed.some((c) => c.from === head || c.to === head)) return false;
    const $head = state.doc.resolve(head);
    target = head + (right ? 1 : -1);
    if (target < $head.start() || target > $head.end()) return false; // 出了這一行：交給瀏覽器換行
    const code = state.doc.textBetween(Math.min(head, target), Math.max(head, target)).charCodeAt(0);
    if (right ? code >= 0xd800 && code <= 0xdbff : code >= 0xdc00 && code <= 0xdfff) target += right ? 1 : -1;
  }
  const sel = event.shiftKey ? TextSelection.create(state.doc, anchor, target) : TextSelection.create(state.doc, target);
  view.dispatch(state.tr.setSelection(sel).scrollIntoView());
  return true;
}

// Backspace 在標籤後面、Delete 在標籤前面：整個刪掉
function deleteChip(view: EditorView, event: KeyboardEvent) {
  if (moveOverChip(view, event)) return true;
  if (event.key !== 'Backspace' && event.key !== 'Delete') return false;
  if (event.ctrlKey || event.altKey || event.metaKey) return false;
  liveSelection(view);
  const { state } = view;
  const st = key.getState(state);
  const picked = st?.picked != null && st.chips.find((c) => c.from === st.picked);
  if (picked) return view.dispatch(state.tr.delete(picked.from, picked.to).scrollIntoView()), true; // 點一下選中的那一顆
  if (!state.selection.empty) return false;
  const head = state.selection.head;
  const chip = st?.chips.find((c) => c.from !== st.openAt && (event.key === 'Backspace' ? c.to === head : c.from === head));
  if (!chip) return false;
  view.dispatch(state.tr.delete(chip.from, chip.to).scrollIntoView());
  return true;
}

// 標籤在畫面上的位置（找不到 = null）
const chipRect = (view: EditorView, chip: Chip) => chipEl(view, chip)?.getBoundingClientRect() ?? null;

// 上下鍵：瀏覽器自己移游標，但它找不到藏起來的原文後面，常會停在標籤前面
//   按下去前記住游標的左右位置；移完如果落在標籤上，看比較靠近標籤哪一邊就放哪邊
function verticalMove() {
  let pendingX: number | null = null;
  const caretX = (view: EditorView) => {
    const { head } = view.state.selection;
    const st = key.getState(view.state);
    const chip = st?.chips.find((c) => c.from !== st.openAt && (c.from === head || c.to === head));
    const rect = chip && chipRect(view, chip);
    if (chip && rect) return chip.to === head ? rect.right : rect.left;
    return view.coordsAtPos(head).left;
  };
  return {
    keyDown(view: EditorView, event: KeyboardEvent) {
      pendingX = null;
      if ((event.key !== 'ArrowUp' && event.key !== 'ArrowDown') || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      liveSelection(view);
      if (!view.state.selection.empty) return;
      try {
        pendingX = caretX(view);
      } catch {
        pendingX = null;
      }
    },
    fix(view: EditorView | null, trs: readonly Transaction[], newState: EditorState): Transaction | null {
      if (pendingX === null || !view || !trs.some((t) => t.selectionSet)) return null;
      const x = pendingX;
      pendingX = null;
      const sel = newState.selection;
      if (!sel.empty) return null;
      const st = key.getState(newState);
      const chip = st?.chips.find((c) => c.from !== st.openAt && c.from <= sel.head && sel.head <= c.to);
      const rect = chip && chipRect(view, chip);
      if (!chip || !rect) return null;
      const target = x >= rect.left + rect.width / 2 ? chip.to : chip.from;
      return target === sel.head ? null : newState.tr.setSelection(TextSelection.create(newState.doc, target));
    },
  };
}

// 雙擊打開的原文：結束修改，變回標籤（Enter／Esc 時游標放到標籤後面；離開編輯器時游標不動）
function closeOpen(view: EditorView, moveCaret: boolean) {
  const st = key.getState(view.state);
  if (!st || st.openAt === null) return false;
  const chip = st.chips.find((c) => c.from === st.openAt);
  const tr = view.state.tr.setMeta(key, { openAt: null } satisfies Meta);
  if (moveCaret && chip) tr.setSelection(TextSelection.create(tr.doc, chip.to));
  view.dispatch(tr);
  return true;
}

export const VnsAssetChips = Extension.create({
  name: 'vnsAssetChips',
  priority: 1001, // Enter／Esc 要比補齊清單、換行先處理（清單開著時讓給清單）
  addKeyboardShortcuts() {
    const listOpen = () => !!getCompletion(this.editor.state)?.open; // 清單開著時讓給清單
    return {
      // 改原文時：套用；選取了一整顆：打開清單換別的
      Enter: () => {
        const { view, state } = this.editor;
        if (listOpen()) return false;
        if (closeOpen(view, true)) return true;
        const c = selectedChip(state);
        const el = c && chipEl(view, c);
        return !!(c && el && (openReplaceCompletion(view, c.from, c.to, el), true));
      },
      // 改原文時：還原
      Escape: () => !listOpen() && (restoreDraft(this.editor.view) || closeOpen(this.editor.view, true) || unpick(this.editor.view)),
      // 選取了一整顆，或游標在方塊旁邊：改原文
      F2: () => {
        const { view, state } = this.editor;
        const st = key.getState(state);
        const { head, empty } = state.selection;
        const c = selectedChip(state) ?? (empty ? st?.chips.find((x) => x.from !== st.openAt && (x.from === head || x.to === head)) : undefined);
        return !!(c && (openRaw(view, c), true));
      },
    };
  },
  addProseMirrorPlugins() {
    const vertical = verticalMove();
    let editorView: EditorView | null = null;
    return [
      new Plugin<ChipState>({
        key,
        state: {
          init: (_, state) => build(state, findChips(state.doc), findSwatches(state.doc), null),
          apply: (tr, old, _o, state) => {
            const meta = tr.getMeta(key) as Meta | undefined;
            const obj = meta && typeof meta === 'object' ? meta : undefined;
            let openAt = old.openAt === null ? null : tr.mapping.map(old.openAt);
            if (obj && 'openAt' in obj) openAt = obj.openAt;
            // 點一下選中的：游標動了、文件改了就不算了
            const picked = obj && 'pick' in obj ? obj.pick : tr.docChanged || tr.selectionSet ? null : old.picked;
            if (tr.docChanged || meta) return withDraft(build(state, findChips(state.doc), findSwatches(state.doc), openAt, picked), old, tr, meta, state);
            if (!tr.selectionSet && picked === old.picked) return old;
            const next = build(state, old.chips, old.swatches, openAt, picked);
            return withDraft(next.openAt === old.openAt && next.picked === old.picked && next.sig === old.sig ? old : next, old, tr, meta, state); // 開著的、反白的有變才重畫
          },
        },
        props: {
          decorations: (state) => key.getState(state)?.set,
          // 也處理左右鍵；ProseMirror 自己補送的假 Backspace（瀏覽器刪了一行第一個字時）不理：這時重讀畫面會讀到行首，變成跟上一行合併
          handleKeyDown: (view, event) => event.isTrusted && (vertical.keyDown(view, event), deleteChip(view, event)),
          handleDOMEvents: { blur: (view) => (closeOpen(view, false), false) },
        },
        appendTransaction: (trs, oldState, newState) =>
          fixDisplayNames(trs, oldState, newState) ?? vertical.fix(editorView, trs, newState) ?? skipChips(oldState, newState),
        view: (view) => {
          editorView = view;
          // 資源、備註改了會跟著 setScriptData 通知
          const off = onScriptDataChange(() => {
            if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(key, 'refresh' satisfies Meta));
          });
          return { destroy: off };
        },
      }),
    ];
  },
});
