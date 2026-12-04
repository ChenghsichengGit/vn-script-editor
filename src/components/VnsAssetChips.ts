// 劇本裡的方塊（Notion 式編輯器）：
//   資源參數（例如 #切換立繪 桃花 左 立繪_momoka_normal）：淺藍底、帶縮圖的小標籤「立繪_桃花_一般」
//   設定卡：指令參數是卡片名稱或欄位內容、一般文字裡的 \名稱\ → 區塊顏色的標籤（\ 藏起來）
//   標籤是一整塊：游標左右移動直接跳過、Backspace／Delete 整個刪掉、選取時一起反白
//   點一下：打開清單換別的；雙擊：變回原文修改（游標離開就變回標籤）；Ctrl＋點：開啟詳情
//   文件裡存的還是原文
import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { EditorState, Plugin, PluginKey, TextSelection, Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, EditorView } from '@tiptap/pm/view';
import { ScriptChip, chipClass, colorSpots, displayNameFixes, onScriptDataChange, scriptChips } from '../scriptLanguage';
import { imageSrc } from '../images';
import { getCompletion, openReplaceCompletion } from './VnsCompletion';
import { liveSelection } from './ParamLineInput';

type Chip = { from: number; to: number; chip: ScriptChip };
const CHIP_BLOCKS = new Set(['vnsCommand', 'paragraph', 'heading']); // 註解不算
// 區塊的文字：標音（一個節點）算一個字，位置才對得上
export const blockText = (node: PMNode) => node.textBetween(0, node.content.size, undefined, '￼');
// openAt：雙擊打開、正在顯示原文的那一個（標籤的起點；null = 沒有）
// swatches：color 類型的值前面的小色塊
type Swatch = { pos: number; css: string };
type ChipState = { chips: Chip[]; swatches: Swatch[]; set: DecorationSet; openAt: number | null; sig: string };
type Meta = { openAt: number | null } | 'refresh' | 'fix';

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
    el.title = chip.chip.tip;
    if (chip.chip.image) {
      const img = document.createElement('img');
      img.src = imageSrc(chip.chip.image);
      img.alt = '';
      img.draggable = false;
      img.onerror = () => img.remove();
      el.appendChild(img);
    }
    const label = document.createElement('span');
    label.textContent = chip.chip.label;
    el.appendChild(label);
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
      if (e.ctrlKey || e.metaKey) return void c.chip.open();
      if (e.detail >= 2) {
        // 雙擊：變回原文，游標放在名稱後面
        view.focus();
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, c.to)).setMeta(key, { openAt: c.from } satisfies Meta));
        return;
      }
      openReplaceCompletion(view, c.from, c.to, el);
    });
    return el;
  };
}

function build(state: EditorState, chips: Chip[], swatches: Swatch[], openAt: number | null): ChipState {
  const { from, to } = state.selection;
  const open = openAt !== null && chips.find((c) => c.from === openAt && touches(c, from, to));
  const decos: Decoration[] = swatches.map((s) => Decoration.widget(s.pos, () => swatchWidget(s.css), { side: -1, ignoreSelection: true, key: `sw${s.css}` }));
  const sig: string[] = [];
  for (const c of chips) {
    if (c === open) {
      decos.push(Decoration.inline(c.from, c.to, { class: 'vns-asset-open', title: c.chip.tip }));
      sig.push('o');
      continue;
    }
    const selected = covered(c, from, to);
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
  return { chips, swatches, openAt: open ? open.from : null, set: DecorationSet.create(state.doc, decos), sig: sig.join('') };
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
//   檢查剛改過、游標所在、游標剛離開的指令行；游標還碰著的那個字先不換（可能還在打）
function fixDisplayNames(trs: readonly Transaction[], oldState: EditorState, newState: EditorState) {
  if (!trs.some((t) => t.docChanged || t.selectionSet) || trs.some((t) => t.getMeta(key) === 'fix')) return null;
  let oldHead = oldState.selection.head;
  for (const t of trs) oldHead = t.mapping.map(oldHead, -1); // 往左靠：在行尾按 Enter 時，留在剛打完的那一行，不跟著跑到新的一行
  const caret = newState.selection.head;
  const blocks = new Set<number>();
  const blockAt = (pos: number) => {
    const $p = newState.doc.resolve(Math.min(pos, newState.doc.content.size));
    if ($p.depth >= 1 && $p.parent.type.name === 'vnsCommand') blocks.add($p.before());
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
  if (!state.selection.empty) return false;
  const st = key.getState(state);
  const head = state.selection.head;
  const chip = st?.chips.find((c) => c.from !== st.openAt && (event.key === 'Backspace' ? c.to === head : c.from === head));
  if (!chip) return false;
  view.dispatch(state.tr.delete(chip.from, chip.to).scrollIntoView());
  return true;
}

// 標籤在畫面上的位置（找不到 = null）
function chipRect(view: EditorView, chip: Chip): DOMRect | null {
  for (const el of view.dom.querySelectorAll<HTMLElement>('.vns-asset-chip')) {
    try {
      if (view.posAtDOM(el, 0) === chip.from) return el.getBoundingClientRect();
    } catch {
      /* 不是這個 */
    }
  }
  return null;
}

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
    const finish = () => !getCompletion(this.editor.state)?.open && closeOpen(this.editor.view, true);
    return { Enter: finish, Escape: finish };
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
            let openAt = old.openAt === null ? null : tr.mapping.map(old.openAt);
            if (meta && typeof meta === 'object') openAt = meta.openAt;
            if (tr.docChanged || meta) return build(state, findChips(state.doc), findSwatches(state.doc), openAt);
            if (!tr.selectionSet) return old;
            const next = build(state, old.chips, old.swatches, openAt);
            return next.openAt === old.openAt && next.sig === old.sig ? old : next; // 開著的、反白的有變才重畫
          },
        },
        props: {
          decorations: (state) => key.getState(state)?.set,
          handleKeyDown: (view, event) => (vertical.keyDown(view, event), deleteChip(view, event)), // 也處理左右鍵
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
