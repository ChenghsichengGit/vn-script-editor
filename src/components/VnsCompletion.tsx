// 劇本指令的自動補齊（Notion 式編輯器）：在指令區塊打字時自動跳出清單，Ctrl+Space 也能叫出來
//   上下鍵選、Enter／Tab 接受、Esc 關掉；接受後還有下一個參數就再跳出來
//   候選項目由 scriptLanguage.ts 的 completionsAt 算（跟舊的 Monaco 編輯器同一套）
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { Editor, Extension } from '@tiptap/core';
import { EditorState, Plugin, PluginKey, TextSelection, Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import { ReplaceStep } from '@tiptap/pm/transform';
import { imageSrc } from '../images';
import { completionsAt, markCompletions, markSectionOf, onScriptDataChange, paramHint, pickMarkSection, ScriptCompletion, wordAfter } from '../scriptLanguage';

// from～to：要被換掉的字（文件裡的位置）；index：反白的那一項
// replace：換掉已經寫好的參數（不補空白、選完不再跳下一個）
// complete：這一行已經寫完整、清單裡都是選填的；explicit：使用者主動要的清單（Ctrl+Space、用方向鍵挑過）
//   complete 又不是 explicit 時，Enter 是換行（不會把選填的東西寫進去），Tab 才是選
// typed：游標前已經打的字（清單上標出來）；hint：要不要顯示參數提示（打字時顯示，游標自己移走、Esc 就收起來）
export type CompletionState = {
  open: boolean;
  items: ScriptCompletion[];
  index: number;
  from: number;
  to: number;
  replace?: boolean;
  complete?: boolean;
  explicit?: boolean;
  typed?: string;
  hint?: boolean;
};
type Meta =
  { type: 'open' } | { type: 'close' } | { type: 'move'; index: number; mouse?: boolean } | { type: 'accept'; retrigger: boolean } | { type: 'replace'; from: number; to: number };

const CLOSED: CompletionState = { open: false, items: [], index: 0, from: 0, to: 0 };
export const completionKey = new PluginKey<CompletionState>('vnsCompletion');

// 最近選過的（還沒打字時排前面）
const recent: string[] = [];
const remember = (label: string) => {
  const i = recent.indexOf(label);
  if (i >= 0) recent.splice(i, 1);
  recent.unshift(label);
  recent.length = Math.min(recent.length, 30);
};

// 只留含有已打的字的項目（不分大小寫；名稱、顯示名稱、備註都算）；只剩跟打的字一模一樣的就不用跳了
//   排序：一模一樣 > 名稱開頭就對 > 顯示名稱開頭就對 > 名稱含有 > 備註、資料夾含有；同一級照原本順序
//   還沒打字：最近選過的排前面
export function filterCompletions(items: ScriptCompletion[], typed: string) {
  const t = typed.toLowerCase();
  const rank = (c: ScriptCompletion) => {
    const label = c.label.toLowerCase();
    if (!t) {
      const r = recent.indexOf(c.label);
      return r < 0 ? recent.length : r;
    }
    if (label === t) return 0;
    if (label.startsWith(t)) return 1;
    if (c.display?.toLowerCase().startsWith(t)) return 2;
    if (label.includes(t) || c.display?.toLowerCase().includes(t)) return 3;
    if ([c.filterText, c.sub].some((x) => x?.toLowerCase().includes(t))) return 4;
    return -1;
  };
  const out = items
    .map((c, i) => ({ c, i, r: rank(c) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.c);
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
function compute(state: EditorState, prev?: CompletionState, explicit = false): CompletionState {
  const ctx = caretContext(state);
  if (!ctx) return CLOSED;
  const { from, items, complete } = completionsAt(ctx.before);
  const list = filterCompletions(items, ctx.before.slice(from));
  if (!list.length) return CLOSED;
  const keep = prev?.open ? list.findIndex((c) => c.label === prev.items[prev.index]?.label) : -1;
  const typedText = ctx.before.slice(from);
  return { open: true, items: list, index: Math.max(keep, 0), from: ctx.start + from, to: ctx.caret, complete, explicit: explicit || !!prev?.explicit, typed: typedText };
}

// 清單開著時 Enter 是不是換行（見 CompletionState 的說明）
export const enterIsNewline = (c: CompletionState | null) => !!c?.open && !!c.complete && !c.explicit && !c.replace;

// 換掉一個已經寫好的參數或 \名稱\（點了標籤）：列出這個位置所有可以選的，反白目前的那一個
function computeReplace(state: EditorState, from: number, to: number): CompletionState {
  const $from = state.doc.resolve(from);
  const current = state.doc.textBetween(from, to);
  const mark = current.startsWith('\\');
  if (!COMPLETE_BLOCKS.has($from.parent.type.name)) return CLOSED; // 台詞後面標籤的方塊也可以換（只換方塊那一段，後面的標籤不動）
  const before = mark ? '' : textBefore($from.parent, $from.parentOffset);
  const r = mark ? { items: markCompletions(true, markSectionOf(current)), from: 0 } : completionsAt(before);
  const { items } = r;
  if (!items.length) return CLOSED;
  // 選項的值（角色:saki 的 saki）：清單項目是 角色:桃花，從 角色: 開始換
  const start = mark ? from : from - (before.length - r.from);
  const whole = state.doc.textBetween(start, to);
  const index = Math.max(
    items.findIndex((c) => (mark ? c.insertText : c.label) === whole),
    0,
  );
  return { open: true, items, index, from: start, to, replace: true, explicit: true };
}

// 這一筆是打字造成的（有插入文字，不是貼上、拖放、外部重新載入）
function typed(tr: Transaction) {
  const root: Transaction = tr.getMeta('appendedTransaction') ?? tr;
  // 復原／重做（history$）不算打字，不跳清單
  if (root.getMeta(completionKey) || root.getMeta('preventUpdate') || root.getMeta('uiEvent') || root.getMeta('history$')) return false;
  return root.steps.some((s) => s instanceof ReplaceStep && s.slice.size > 0);
}

export const getCompletion = (state: EditorState) => completionKey.getState(state) ?? null;

// 接受第 index 項：換掉 from～to 的字；還有下一個參數就再跳出來
export function acceptCompletion(editor: Editor, index?: number) {
  const c = getCompletion(editor.state);
  const item = c?.open ? c.items[index ?? c.index] : undefined;
  if (!c || !item) return false;
  if (item.pick)
    pickMarkSection(item.pick); // 選了分類：重新打開時列出那一類的名稱
  else remember(item.label);
  let text = c.replace && item.kind !== 'mark' ? item.label : item.insertText; // \名稱\ 的 insertText 本來就含 \
  let to = c.to;
  if (!c.replace) {
    // 從字中間選的：游標後面同一個字剩下的部分一起換掉；後面本來就有空白就不再補
    const $to = editor.state.doc.resolve(c.to);
    const after = $to.parent.textBetween($to.parentOffset, $to.parent.content.size, undefined, '￼');
    const n = wordAfter(after, item.kind === 'mark');
    to += n;
    if (text.endsWith(' ') && /^\s/.test(after.slice(n))) text = text.slice(0, -1);
  }
  const tr = editor.state.tr.insertText(text, c.from, to).scrollIntoView();
  if (c.replace) tr.setSelection(TextSelection.create(tr.doc, c.from + text.length));
  editor.view.dispatch(tr.setMeta(completionKey, { type: 'accept', retrigger: !c.replace && item.retrigger } satisfies Meta));
  return true;
}

// mouse：滑鼠移過（不算使用者挑過，Enter 還是照原本的規則）
export const selectCompletion = (editor: Editor, index: number, mouse = false) =>
  editor.view.dispatch(editor.state.tr.setMeta(completionKey, { type: 'move', index, mouse } satisfies Meta));

const withHint = (s: CompletionState, hint: boolean): CompletionState => (!!s.hint === hint ? s : { ...s, hint });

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
      // 這一行已經完整、清單是自己跳出來的：Enter 照常換行
      Enter: () => (enterIsNewline(getCompletion(this.editor.state)) ? (send(this.editor, { type: 'close' }), false) : acceptCompletion(this.editor)),
      Tab: () => acceptCompletion(this.editor),
      Escape: () => (open() || !!getCompletion(this.editor.state)?.hint) && send(this.editor, { type: 'close' }),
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
            if (meta?.type === 'open') return withHint(compute(state, undefined, true), true);
            if (meta?.type === 'replace') return computeReplace(state, meta.from, meta.to);
            if (meta?.type === 'accept') return withHint(meta.retrigger ? compute(state) : CLOSED, true);
            if (meta?.type === 'move') return old.open ? { ...old, index: Math.min(Math.max(meta.index, 0), old.items.length - 1), explicit: old.explicit || !meta.mouse } : old;
            if (tr.docChanged && typed(tr)) return withHint(compute(state, old), true);
            // 開著時游標移動、刪字：重算（離開區塊或沒有項目就關掉）
            if (old.open && (tr.docChanged || tr.selectionSet)) return withHint(compute(state, old), !!old.hint);
            // 清單關著、只有提示：刪字還留著，游標自己移走就收起來
            if (old.hint && tr.docChanged) return old;
            if (old.hint && tr.selectionSet) return CLOSED;
            return old;
          },
        },
        props: {
          // 打字時游標那一行不顯示行尾的「缺參數」小字（上面的參數提示已經講了）
          decorations: (state) => {
            const c = completionKey.getState(state);
            const $h = state.selection.$head;
            if (!c || !(c.open || c.hint) || c.replace || $h.depth < 1) return null;
            return DecorationSet.create(state.doc, [Decoration.node($h.before(1), $h.after(1), { class: 'vns-hint-off' })]);
          },
          handleDOMEvents: {
            blur: () => {
              const c = getCompletion(editor.state);
              if (c?.open || c?.hint) send(editor, { type: 'close' });
              return false;
            },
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
  const sig = c && (c.open || c.hint) && !c.replace && editor ? hintAt(editor.state) : null;
  const open = !!c?.open || !!sig;
  // 每次重畫都量一次：放不下就往上翻、左右夾在視窗裡
  useLayoutEffect(() => {
    if (!open || !editor || !ref.current) return setPos(null);
    // 換標籤時原文藏起來量不到位置，改用標籤本身
    //   標籤重畫過（選取時會換一個新的）就量開頭：結尾在藏起來的原文裡，行尾的話會量到 0
    const at = c!.replace
      ? replaceAnchor?.isConnected
        ? replaceAnchor.getBoundingClientRect()
        : editor.view.coordsAtPos(c!.from)
      : editor.view.coordsAtPos(c!.open ? c!.to : editor.state.selection.head);
    const box = ref.current.getBoundingClientRect();
    const below = at.bottom + 2;
    const top = below + box.height > window.innerHeight && at.top - box.height - 2 >= 0 ? at.top - box.height - 2 : below;
    const next = { left: Math.max(0, Math.min(at.left, window.innerWidth - box.width)), top: Math.max(0, Math.min(top, window.innerHeight - box.height)) };
    setPos((p) => (p && Math.abs(p.left - next.left) < 1 && Math.abs(p.top - next.top) < 1 ? p : next)); // 差不到 1px 不重畫（避免來回重算）
  });
  useLayoutEffect(() => {
    listRef.current?.querySelector<HTMLElement>('.vns-complete-item.on')?.scrollIntoView({ block: 'nearest' });
  }, [open, c?.index, c?.items]);
  if (!open || !editor || !c) return null;
  const on = c.open ? c.items[c.index] : undefined;
  const doc = on?.documentation;
  const preview = on?.image && !brokenImages.has(on.image) ? on.image : undefined;
  return (
    <div className="vns-complete" ref={ref} style={pos ?? { left: -9999, top: -9999 }} onMouseDown={(e) => e.preventDefault()}>
      <div className="vns-complete-main">
        {sig && (
          <div className="vns-complete-sig">
            <div className="vns-sig-line">
              {sig.tokens.map((t, i) => (
                <span key={i} className={i === 0 ? 'vns-sig-name' : i === sig.current ? 'vns-sig-on' : undefined}>
                  {t}
                </span>
              ))}
              {sig.more > 0 && <span className="vns-sig-more">（還有 {sig.more} 種寫法）</span>}
            </div>
            {sig.note && <div className="vns-sig-note">{sig.note}</div>}
            {sig.empty && <div className="vns-sig-empty">{sig.empty}</div>}
          </div>
        )}
        {c.open && (
          <div className="vns-complete-list" ref={listRef}>
            {c.items.map((item, i) => (
              <div
                key={item.label}
                className={`vns-complete-item${i === c.index ? ' on' : ''}`}
                onMouseEnter={() => i !== c.index && selectCompletion(editor, i, true)}
                onMouseDown={(e) => (e.preventDefault(), acceptCompletion(editor, i))}
              >
                {item.kind === 'category' && <span className={`vns-complete-dot vns-card-chip vns-chip-${item.color ?? 'none'}`} />}
                {item.swatch && <span className="vns-color-swatch" style={{ background: item.swatch }} />}
                {item.image && !brokenImages.has(item.image) && (
                  <img className="vns-complete-thumb" src={imageSrc(item.image)} alt="" draggable={false} onError={() => (brokenImages.add(item.image!), rerender())} />
                )}
                <span className={`vns-complete-label ${item.kind}`}>{highlight(item.display ?? item.label, c.typed)}</span>
                {item.sub && <span className="vns-complete-sub">{highlight(item.sub, c.typed)}</span>}
                {item.detail && <span className="vns-complete-detail">{item.detail}</span>}
              </div>
            ))}
          </div>
        )}
        {c.open && <div className="vns-complete-keys">{enterIsNewline(c) ? 'Tab 選取　Enter 換行　↑↓ 挑選' : 'Enter／Tab 選取　Esc 關閉'}</div>}
      </div>
      {(doc || preview) && (
        <div className="vns-complete-doc">
          {preview && <img className="vns-complete-preview" src={imageSrc(preview)} alt="" draggable={false} onError={() => (brokenImages.add(preview), rerender())} />}
          {doc}
        </div>
      )}
    </div>
  );
}

// 讀不到的圖（檔案還沒放）：不畫旁邊的大圖
const brokenImages = new Set<string>();
onScriptDataChange(() => brokenImages.clear()); // 資源換了（可能補了圖）：重新試

// 游標所在那一行的參數提示
function hintAt(state: EditorState) {
  const ctx = caretContext(state);
  return ctx ? paramHint(ctx.before) : null;
}

// 清單上把打中的字標出來（第一個符合的地方）
function highlight(text: string, typed?: string) {
  const i = typed ? text.toLowerCase().indexOf(typed.toLowerCase()) : -1;
  if (i < 0 || !typed) return text;
  return (
    <>
      {text.slice(0, i)}
      <b className="vns-complete-hit">{text.slice(i, i + typed.length)}</b>
      {text.slice(i + typed.length)}
    </>
  );
}
