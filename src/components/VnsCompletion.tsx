// 劇本指令的自動補齊（Notion 式編輯器）：在指令區塊打字時自動跳出清單，Ctrl+Space 也能叫出來
//   上下鍵選、Enter／Tab 接受、Esc 關掉；接受後還有下一個參數就再跳出來
//   候選項目由 scriptLanguage.ts 的 completionsAt 算（跟舊的 Monaco 編輯器同一套）
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { Editor, Extension } from '@tiptap/core';
import { EditorState, Plugin, PluginKey, TextSelection, Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import { ReplaceStep } from '@tiptap/pm/transform';
import { completionsAt, markCompletions, markSectionOf, pickMarkSection, ScriptCompletion } from '../scriptLanguage';

// from～to：要被換掉的字（文件裡的位置）；index：反白的那一項
// replace：換掉已經寫好的參數（不補空白、選完不再跳下一個）
export type CompletionState = { open: boolean; items: ScriptCompletion[]; index: number; from: number; to: number; replace?: boolean };
type Meta = { type: 'open' } | { type: 'close' } | { type: 'move'; index: number } | { type: 'accept'; retrigger: boolean } | { type: 'replace'; from: number; to: number };

const CLOSED: CompletionState = { open: false, items: [], index: 0, from: 0, to: 0 };
export const completionKey = new PluginKey<CompletionState>('vnsCompletion');

// 只留標籤含有已打的字的項目（不分大小寫，保持原本順序）；只剩跟打的字一模一樣的就不用跳了
export function filterCompletions(items: ScriptCompletion[], typed: string) {
  const t = typed.toLowerCase();
  const out = items.filter((c) => (c.filterText ?? c.label).toLowerCase().includes(t)); // 資源也比對備註名稱
  return out.every((c) => c.label.toLowerCase() === t) ? [] : out;
}

// 會跳清單的區塊：指令（指令、參數），一般文字和標題（\名稱\）
const COMPLETE_BLOCKS = new Set(['vnsCommand', 'paragraph', 'heading']);
const textBefore = (node: PMNode, offset: number) => node.textBetween(0, offset, undefined, '￼'); // 標音算一個字

// 游標所在的區塊：游標前的文字、區塊內容的起點
function caretContext(state: EditorState) {
  const { empty, $head } = state.selection;
  if (!empty || !COMPLETE_BLOCKS.has($head.parent.type.name)) return null;
  return { before: textBefore($head.parent, $head.parentOffset), start: $head.start(), caret: $head.pos };
}

// 依游標位置重算；prev 有給就盡量留住原本反白的那一項
function compute(state: EditorState, prev?: CompletionState): CompletionState {
  const ctx = caretContext(state);
  if (!ctx) return CLOSED;
  const { from, items } = completionsAt(ctx.before);
  const list = filterCompletions(items, ctx.before.slice(from));
  if (!list.length) return CLOSED;
  const keep = prev?.open ? list.findIndex((c) => c.label === prev.items[prev.index]?.label) : -1;
  return { open: true, items: list, index: Math.max(keep, 0), from: ctx.start + from, to: ctx.caret };
}

// 換掉一個已經寫好的參數或 \名稱\（點了標籤）：列出這個位置所有可以選的，反白目前的那一個
function computeReplace(state: EditorState, from: number, to: number): CompletionState {
  const $from = state.doc.resolve(from);
  const current = state.doc.textBetween(from, to);
  const mark = current.startsWith('\\');
  if (mark ? !COMPLETE_BLOCKS.has($from.parent.type.name) : $from.parent.type.name !== 'vnsCommand') return CLOSED;
  const before = mark ? '' : textBefore($from.parent, $from.parentOffset);
  const r = mark ? { items: markCompletions(true, markSectionOf(current)), from: 0 } : completionsAt(before);
  const { items } = r;
  if (!items.length) return CLOSED;
  // 選項的值（角色:saki 的 saki）：清單項目是 角色:桃花，從 角色: 開始換
  const start = mark ? from : from - (before.length - r.from);
  const whole = state.doc.textBetween(start, to);
  return { open: true, items, index: Math.max(items.findIndex((c) => (mark ? c.insertText : c.label) === whole), 0), from: start, to, replace: true };
}

// 這一筆是打字造成的（有插入文字，不是貼上、拖放、外部重新載入）
function typed(tr: Transaction) {
  const root: Transaction = tr.getMeta('appendedTransaction') ?? tr;
  if (root.getMeta(completionKey) || root.getMeta('preventUpdate') || root.getMeta('uiEvent')) return false;
  return root.steps.some((s) => s instanceof ReplaceStep && s.slice.size > 0);
}

export const getCompletion = (state: EditorState) => completionKey.getState(state) ?? null;

// 接受第 index 項：換掉 from～to 的字；還有下一個參數就再跳出來
export function acceptCompletion(editor: Editor, index?: number) {
  const c = getCompletion(editor.state);
  const item = c?.open ? c.items[index ?? c.index] : undefined;
  if (!c || !item) return false;
  if (item.pick) pickMarkSection(item.pick); // 選了分類：重新打開時列出那一類的名稱
  const text = c.replace && item.kind !== 'mark' ? item.label : item.insertText; // \名稱\ 的 insertText 本來就含 \
  const tr = editor.state.tr.insertText(text, c.from, c.to).scrollIntoView();
  if (c.replace) tr.setSelection(TextSelection.create(tr.doc, c.from + text.length));
  editor.view.dispatch(tr.setMeta(completionKey, { type: 'accept', retrigger: !c.replace && item.retrigger } satisfies Meta));
  return true;
}

export const selectCompletion = (editor: Editor, index: number) =>
  editor.view.dispatch(editor.state.tr.setMeta(completionKey, { type: 'move', index } satisfies Meta));

const send = (editor: Editor, meta: Meta) => (editor.view.dispatch(editor.state.tr.setMeta(completionKey, meta)), true);

// 打開清單、選好的換掉 from～to（資源標籤點一下）；游標先放在 from
let replaceAnchor: HTMLElement | null = null; // 被點的標籤（清單放在它下面）
export function openReplaceCompletion(view: EditorView, from: number, to: number, anchor: HTMLElement) {
  replaceAnchor = anchor;
  view.focus(); // 先拿到焦點（拿焦點時會重設游標，清單會被關掉）
  const tr = view.state.tr.setSelection(TextSelection.create(view.state.doc, from));
  view.dispatch(tr.setMeta(completionKey, { type: 'replace', from, to } satisfies Meta));
}

export const VnsCompletion = Extension.create({
  name: 'vnsCompletion',
  priority: 1000, // 比 Enter 換行等內建按鍵先處理
  addKeyboardShortcuts() {
    const open = () => !!getCompletion(this.editor.state)?.open;
    const move = (d: number) => {
      const c = getCompletion(this.editor.state);
      if (!c?.open) return false;
      const n = c.items.length;
      return send(this.editor, { type: 'move', index: (c.index + d + n) % n });
    };
    return {
      'Ctrl-Space': () => send(this.editor, { type: 'open' }),
      ArrowUp: () => move(-1),
      ArrowDown: () => move(1),
      Enter: () => acceptCompletion(this.editor),
      Tab: () => acceptCompletion(this.editor),
      Escape: () => open() && send(this.editor, { type: 'close' }),
    };
  },
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin<CompletionState>({
        key: completionKey,
        state: {
          init: () => CLOSED,
          apply(tr, old, _oldState, state) {
            const meta = tr.getMeta(completionKey) as Meta | undefined;
            if (meta?.type === 'close') return CLOSED;
            if (meta?.type === 'open') return compute(state);
            if (meta?.type === 'replace') return computeReplace(state, meta.from, meta.to);
            if (meta?.type === 'accept') return meta.retrigger ? compute(state) : CLOSED;
            if (meta?.type === 'move') return old.open ? { ...old, index: Math.min(Math.max(meta.index, 0), old.items.length - 1) } : old;
            if (tr.docChanged && typed(tr)) return compute(state, old);
            // 開著時游標移動、刪字：重算（離開區塊或沒有項目就關掉）
            if (old.open && (tr.docChanged || tr.selectionSet)) return compute(state, old);
            return old;
          },
        },
        props: {
          handleDOMEvents: {
            blur: () => (getCompletion(editor.state)?.open && send(editor, { type: 'close' }), false),
          },
        },
      }),
    ];
  },
});

// 浮在游標下方的清單；反白那一項有說明就排在清單右邊
export function VnsCompletionPopup({ editor }: { editor: Editor | null }) {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => {
    if (!editor) return;
    editor.on('transaction', rerender);
    window.addEventListener('scroll', rerender, true);
    window.addEventListener('resize', rerender);
    return () => {
      editor.off('transaction', rerender);
      window.removeEventListener('scroll', rerender, true);
      window.removeEventListener('resize', rerender);
    };
  }, [editor]);
  const c = editor && !editor.isDestroyed ? getCompletion(editor.state) : null;
  const open = !!c?.open;
  // 每次重畫都量一次：放不下就往上翻、左右夾在視窗裡
  useLayoutEffect(() => {
    if (!open || !editor || !ref.current) return setPos(null);
    // 換標籤時原文藏起來量不到位置，改用標籤本身
    const at = c!.replace && replaceAnchor?.isConnected ? replaceAnchor.getBoundingClientRect() : editor.view.coordsAtPos(c!.to);
    const box = ref.current.getBoundingClientRect();
    const below = at.bottom + 2;
    const top = below + box.height > window.innerHeight && at.top - box.height - 2 >= 0 ? at.top - box.height - 2 : below;
    const next = { left: Math.max(0, Math.min(at.left, window.innerWidth - box.width)), top: Math.max(0, Math.min(top, window.innerHeight - box.height)) };
    setPos((p) => (p && p.left === next.left && p.top === next.top ? p : next));
  });
  useLayoutEffect(() => {
    listRef.current?.querySelector<HTMLElement>('.vns-complete-item.on')?.scrollIntoView({ block: 'nearest' });
  }, [open, c?.index, c?.items]);
  if (!open || !editor || !c) return null;
  const doc = c.items[c.index]?.documentation;
  return (
    <div className="vns-complete" ref={ref} style={pos ?? { left: -9999, top: -9999 }} onMouseDown={(e) => e.preventDefault()}>
      <div className="vns-complete-list" ref={listRef}>
        {c.items.map((item, i) => (
          <div
            key={item.label}
            className={`vns-complete-item${i === c.index ? ' on' : ''}`}
            onMouseEnter={() => i !== c.index && selectCompletion(editor, i)}
            onMouseDown={(e) => (e.preventDefault(), acceptCompletion(editor, i))}
          >
            {item.kind === 'category' && <span className={`vns-complete-dot vns-card-chip vns-chip-${item.color ?? 'none'}`} />}
            {item.swatch && <span className="vns-color-swatch" style={{ background: item.swatch }} />}
            <span className={`vns-complete-label ${item.kind}`}>{item.display ?? item.label}</span>
            {item.sub && <span className="vns-complete-sub">{item.sub}</span>}
            {item.detail && <span className="vns-complete-detail">{item.detail}</span>}
          </div>
        ))}
      </div>
      {doc && <div className="vns-complete-doc">{doc}</div>}
    </div>
  );
}
