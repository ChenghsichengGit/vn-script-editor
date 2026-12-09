// 指令卡的格式輸入（指令名稱那一行、用法的每一行）：單行的小編輯器
//   [立繪]、[time:int?：漸變時間] 這種參數畫成一整塊的淺藍標籤（類型是裡面的小徽章），存的還是原文
//   標籤：左右鍵整塊跳過、Backspace／Delete 整塊刪、選取時一起反白
//         點名稱：換別的參數；點類型徽章：換類型；雙擊：變回原文修改（游標離開就變回標籤）；Ctrl＋點：資源類別開資源總覽
//   打 [ 或 [名字: 會跳出清單（跟原本的輸入框一樣）
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Schema } from '@tiptap/pm/model';
import { EditorState, Plugin, PluginKey, TextSelection, Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, EditorView } from '@tiptap/pm/view';
import { history, redo, undo } from '@tiptap/pm/history';
import { keymap } from '@tiptap/pm/keymap';
import { baseKeymap } from '@tiptap/pm/commands';
import { BracketPart, bracketParts, onScriptDataChange, paramNameChoices, paramTypeChoices } from '../scriptLanguage';
import type { Suggestion, SuggestResult } from './SuggestInput';
import { openAssetViewer } from './AssetViewer';
import './SuggestInput.css';

const views = new WeakMap<Element, EditorView>(); // 外框 → 編輯器（給 focusParamLine 用）
const schema = new Schema({ nodes: { doc: { content: 'text*' }, text: {} } });
const docOf = (text: string) => schema.node('doc', null, text ? [schema.text(text)] : []);

type ChipState = { parts: BracketPart[]; openAt: number | null; set: DecorationSet; sig: string };
type Meta = { openAt: number | null } | 'refresh';
const key = new PluginKey<ChipState>('paramChips');

const tipOf = (p: BracketPart) =>
  [
    `[${p.name}${p.type ? ':' + p.type : ''}${p.rest}]`,
    p.sources.length ? `值從：${p.sources.join('、')}` : '',
    `點名稱：換參數${p.type ? '　點類型：換類型' : ''}　雙擊：改原文${p.assetCategory ? '　Ctrl＋左鍵：資源總覽' : ''}`,
  ]
    .filter(Boolean)
    .join('\n');

type Handlers = { pick: (view: EditorView, list: Suggestion[], from: number, to: number, anchor: HTMLElement, current: string) => void; close: () => void };

function chipWidget(part: BracketPart, selected: boolean, handlers: Handlers) {
  return (view: EditorView) => {
    const el = document.createElement('span');
    el.className = `param-chip${selected ? ' selected' : ''}`;
    el.contentEditable = 'false';
    el.dataset.tip = tipOf(part);
    const name = document.createElement('span');
    name.className = 'param-chip-name';
    name.textContent = part.title.trim() || '（沒有名字）';
    el.appendChild(name);
    let typeEl: HTMLElement | null = null;
    if (part.type) {
      typeEl = document.createElement('span');
      typeEl.className = 'param-chip-type';
      typeEl.textContent = part.type;
      el.appendChild(typeEl);
    }
    if (part.rest) {
      const rest = document.createElement('span');
      rest.className = 'param-chip-rest';
      rest.textContent = part.rest;
      el.appendChild(rest);
    }
    // 位置要現找（文件改過，建立標籤時的位置可能已經不對）
    const current = () => {
      try {
        const pos = view.posAtDOM(el, 0);
        return key.getState(view.state)?.parts.find((p) => p.from === pos) ?? part;
      } catch {
        return part;
      }
    };
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (e.button !== 0 || !view.editable) return;
      const p = current();
      if (e.ctrlKey || e.metaKey) {
        if (p.assetCategory) openAssetViewer();
        return;
      }
      view.focus();
      if (e.detail >= 2) {
        handlers.close(); // 第一下打開的清單
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, p.to)).setMeta(key, { openAt: p.from } satisfies Meta));
        return;
      }
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, p.from)));
      const onType = typeEl && typeEl.contains(e.target as Node);
      if (onType && p.typeFrom !== undefined && p.typeTo !== undefined) handlers.pick(view, paramTypeChoices(), p.typeFrom, p.typeTo, typeEl!, p.type ?? '');
      else handlers.pick(view, paramNameChoices(), p.nameFrom, p.nameTo, name, p.name.trim());
    });
    return el;
  };
}

const touches = (p: BracketPart, from: number, to: number) => from <= p.to && to >= p.from;
const covered = (p: BracketPart, from: number, to: number) => from < to && from <= p.from && to >= p.to;

function build(state: EditorState, parts: BracketPart[], openAt: number | null, handlers: Handlers): ChipState {
  const { from, to } = state.selection;
  const open = openAt !== null ? parts.find((p) => p.from === openAt && touches(p, from, to)) : undefined;
  const decos: Decoration[] = [];
  const sig: string[] = [];
  for (const p of parts) {
    if (p === open) {
      decos.push(Decoration.inline(p.from, p.to, { class: 'param-chip-open' }));
      sig.push('o');
      continue;
    }
    const selected = covered(p, from, to);
    sig.push(selected ? 's' : '-');
    decos.push(Decoration.inline(p.from, p.to, { class: 'param-chip-raw' }));
    decos.push(
      Decoration.widget(p.from, chipWidget(p, selected, handlers), {
        side: 1, // 畫在游標右邊：游標在標籤前面時，畫面上也在前面
        ignoreSelection: true,
        stopEvent: (e) => e.type.startsWith('mouse') || e.type === 'click' || e.type === 'dblclick',
        key: `p${p.from}\u0000${p.to}\u0000${tipOf(p)}\u0000${p.title}\u0000${selected}`,
      }),
    );
  }
  // < > 選項整段不換行（輸入框太窄時，換行只換在選項和選項之間）
  const text = state.doc.textContent;
  for (const m of text.matchAll(/<[^<>\n]*>/g)) decos.push(Decoration.inline(m.index!, m.index! + m[0].length, { class: 'param-opt' }));
  return { parts, openAt: open ? open.from : null, set: DecorationSet.create(state.doc, decos), sig: sig.join('') };
}

const closedParts = (state: EditorState) => {
  const st = key.getState(state);
  return st ? st.parts.filter((p) => p.from !== st.openAt) : [];
};

// 畫面上游標現在的位置（連續按鍵時，編輯器還沒讀到上一次移動的結果）
//   先讓編輯器讀進畫面上的游標（ProseMirror 內部的 domObserver），不然設定新位置時會以為畫面已經是那樣而沒更新
export function liveSelection(view: EditorView) {
  try {
    (view as unknown as { domObserver?: { flush?: () => void } }).domObserver?.flush?.();
  } catch {
    /* 讀不到就用原本的 */
  }
  const { anchor, head } = view.state.selection;
  return { anchor, head };
}

// 左右鍵碰到標籤：一次跳過；按著 Shift 就整個選進去
function moveOver(view: EditorView, event: KeyboardEvent) {
  if (event.altKey || event.metaKey) return false;
  // 只有一行：Home／End 也自己處理（交給瀏覽器的話，緊接著按左右鍵時編輯器還沒讀到新位置）
  if ((event.key === 'Home' || event.key === 'End') && !event.ctrlKey) {
    const { anchor } = liveSelection(view);
    const { state } = view;
    const target = event.key === 'Home' ? 0 : state.doc.content.size;
    view.dispatch(state.tr.setSelection(event.shiftKey ? TextSelection.create(state.doc, anchor, target) : TextSelection.create(state.doc, target)).scrollIntoView());
    return true;
  }
  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return false;
  if (event.ctrlKey) return false;
  const { head, anchor } = liveSelection(view);
  const { state } = view;
  const right = event.key === 'ArrowRight';
  // 有選取、沒按 Shift：收到選取的那一邊
  if (!event.shiftKey && head !== anchor) {
    view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, right ? Math.max(head, anchor) : Math.min(head, anchor))));
    return true;
  }
  // 全部自己移（瀏覽器從藏起來的原文裡面往旁邊移，會直接跳到行尾）
  const p = closedParts(state).find((x) => (right ? x.from === head : x.to === head));
  let target = p ? (right ? p.to : p.from) : head + (right ? 1 : -1);
  if (!p) {
    target = Math.max(0, Math.min(state.doc.content.size, target));
    // 不要停在兩個字組成的字（例如 emoji）中間
    const code = state.doc.textBetween(Math.min(head, target), Math.max(head, target)).charCodeAt(0);
    if (right ? code >= 0xd800 && code <= 0xdbff : code >= 0xdc00 && code <= 0xdfff) target = Math.max(0, Math.min(state.doc.content.size, target + (right ? 1 : -1)));
  }
  view.dispatch(state.tr.setSelection(event.shiftKey ? TextSelection.create(state.doc, anchor, target) : TextSelection.create(state.doc, target)).scrollIntoView());
  return true;
}

// Backspace 在標籤後面、Delete 在標籤前面：整塊刪掉
function deleteOver(view: EditorView, event: KeyboardEvent) {
  if (event.key !== 'Backspace' && event.key !== 'Delete') return false;
  if (event.ctrlKey || event.altKey || event.metaKey) return false;
  liveSelection(view);
  const { state } = view;
  if (!state.selection.empty) return false;
  const head = state.selection.head;
  const p = closedParts(state).find((x) => (event.key === 'Backspace' ? x.to === head : x.from === head));
  if (!p) return false;
  view.dispatch(state.tr.delete(p.from, p.to));
  return true;
}

// 游標跑進關著的標籤中間（點擊、Home/End 以外的移動）：移到比較近的邊上
function skipInside(oldState: EditorState, newState: EditorState): Transaction | null {
  const sel = newState.selection;
  if (!sel.empty) return null;
  const head = sel.head;
  const p = closedParts(newState).find((x) => x.from < head && head < x.to);
  if (!p) return null;
  const old = oldState.selection.head;
  const target = old >= p.to ? p.from : old <= p.from ? p.to : head - p.from < p.to - head ? p.from : p.to;
  return newState.tr.setSelection(TextSelection.create(newState.doc, target));
}

// 雙擊打開的原文：結束修改，變回標籤（Enter／Esc 時游標放到標籤後面；離開輸入框時游標不動）
function closeOpen(view: EditorView, moveCaret: boolean) {
  const st = key.getState(view.state);
  if (!st || st.openAt === null) return false;
  const p = st.parts.find((x) => x.from === st.openAt);
  const tr = view.state.tr.setMeta(key, { openAt: null } satisfies Meta);
  if (moveCaret && p) tr.setSelection(TextSelection.create(tr.doc, p.to));
  view.dispatch(tr);
  return true;
}

function chipPlugin(handlers: Handlers) {
  return new Plugin<ChipState>({
    key,
    state: {
      init: (_, state) => build(state, bracketParts(state.doc.textContent), null, handlers),
      apply: (tr, old, _o, state) => {
        const meta = tr.getMeta(key) as Meta | undefined;
        let openAt = old.openAt === null ? null : tr.mapping.map(old.openAt);
        if (meta && typeof meta === 'object') openAt = meta.openAt;
        if (tr.docChanged || meta) return build(state, bracketParts(state.doc.textContent), openAt, handlers);
        if (!tr.selectionSet) return old;
        const next = build(state, old.parts, openAt, handlers);
        return next.openAt === old.openAt && next.sig === old.sig ? old : next;
      },
    },
    props: { decorations: (state) => key.getState(state)?.set },
    appendTransaction: (_trs, oldState, newState) => skipInside(oldState, newState),
  });
}

type ListState = SuggestResult & { index: number; anchor: DOMRect; replace: boolean };

interface Props {
  value: string;
  onChange: (value: string) => void;
  suggest: (value: string, caret: number) => SuggestResult | null;
  className?: string;
  placeholder?: string;
  onKeyDown?: (e: KeyboardEvent) => void;
}

export default function ParamLineInput({ value, onChange, suggest, className, placeholder, onKeyDown }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const [list, setListState] = useState<ListState | null>(null);
  const listRef = useRef<ListState | null>(null);
  const setList = (l: ListState | null) => ((listRef.current = l), setListState(l));
  // 每次重畫都換成最新的（編輯器只建立一次，裡面呼叫的都經過這個）
  const latest = useRef({ onChange, suggest, onKeyDown, value });
  latest.current = { onChange, suggest, onKeyDown, value };
  const [empty, setEmpty] = useState(!value);
  const applyRef = useRef<((view: EditorView, item: Suggestion) => void) | null>(null);

  useEffect(() => {
    const host = hostRef.current!;
    const handlers: Handlers = {
      pick: (_view, items, from, to, anchor, current) => {
        if (!items.length) return;
        setList({ items, from, to, index: Math.max(items.findIndex((i) => i.label === current), 0), anchor: anchor.getBoundingClientRect(), replace: true });
      },
      close: () => setList(null),
    };
    const apply = (view: EditorView, item: Suggestion) => {
      const l = listRef.current;
      if (!l) return;
      setList(null);
      const tr = view.state.tr.insertText(item.insert, l.from, l.to);
      tr.setSelection(TextSelection.create(tr.doc, l.from + item.insert.length));
      view.dispatch(tr.setMeta('picked', true));
    };
    applyRef.current = apply;
    const refresh = (view: EditorView) => {
      const { empty: noSel, head } = view.state.selection;
      const r = noSel ? latest.current.suggest(view.state.doc.textContent, head) : null;
      if (!r || !r.items.length) return setList(null);
      let anchor: DOMRect;
      try {
        const c = view.coordsAtPos(head);
        anchor = new DOMRect(c.left, c.top, 0, c.bottom - c.top);
      } catch {
        anchor = view.dom.getBoundingClientRect();
      }
      if (!anchor.top && !anchor.left) anchor = view.dom.getBoundingClientRect();
      setList({ ...r, index: 0, anchor, replace: false });
    };
    const listKeys = (view: EditorView, e: KeyboardEvent) => {
      const l = listRef.current;
      if (!l) return false;
      const n = l.items.length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        setList({ ...l, index: (l.index + (e.key === 'ArrowDown' ? 1 : n - 1)) % n });
        return true;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        apply(view, l.items[l.index]);
        return true;
      }
      if (e.key === 'Escape') {
        e.stopPropagation(); // 只關清單，不要連對話框一起關
        setList(null);
        return true;
      }
      return false;
    };
    const view = new EditorView(host, {
      state: EditorState.create({
        doc: docOf(value),
        plugins: [
          history(),
          keymap({ 'Mod-z': undo, 'Mod-y': redo, 'Shift-Mod-z': redo }),
          chipPlugin(handlers),
          keymap(baseKeymap),
        ],
      }),
      attributes: { class: 'param-line-editor', spellcheck: 'false', 'data-placeholder': placeholder ?? '' },
      handleKeyDown: (v, e) => {
        if (!e.isTrusted) return false; // ProseMirror 自己補送的假按鍵不理（重讀畫面會讀錯游標）
        if (listKeys(v, e)) return true;
        // 改完原文：Enter／Esc 變回標籤（這一下不新增下一行）
        if ((e.key === 'Enter' || e.key === 'Escape') && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && closeOpen(v, true)) {
          if (e.key === 'Escape') e.stopPropagation(); // 不要連對話框一起關
          return true;
        }
        if (moveOver(v, e) || deleteOver(v, e)) return true;
        latest.current.onKeyDown?.(e);
        if (e.defaultPrevented) return true;
        return e.key === 'Enter'; // 單行：不換行
      },
      transformPastedText: (text) => text.replace(/\r?\n/g, ' '),
      handleDOMEvents: {
        blur: (v) => (setList(null), closeOpen(v, false), false),
      },
      dispatchTransaction(tr) {
        const next = view.state.apply(tr);
        view.updateState(next);
        if (!tr.docChanged) {
          if (tr.selectionSet && listRef.current && !listRef.current.replace) refresh(view);
          else if (tr.selectionSet && listRef.current?.replace && tr.getMeta('pointer')) setList(null);
          return;
        }
        const text = next.doc.textContent;
        setEmpty(!text);
        if (text !== latest.current.value) {
          latest.current.value = text;
          latest.current.onChange(text);
        }
        // 打字、刪字之後重算清單（從外面換內容、選了清單項目時不用）
        if (!tr.getMeta('external') && !tr.getMeta('picked') && !tr.getMeta('history$')) refresh(view);
        else setList(null);
      },
    });
    viewRef.current = view;
    views.set(host, view);
    const off = onScriptDataChange(() => !view.isDestroyed && view.dispatch(view.state.tr.setMeta(key, 'refresh' satisfies Meta)));
    return () => {
      off();
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 從外面改了內容（例如復原整張卡、AI 改了）：換掉編輯器裡的字
  useEffect(() => {
    const view = viewRef.current;
    if (!view || view.state.doc.textContent === value) return;
    const tr = view.state.tr.replaceWith(0, view.state.doc.content.size, docOf(value).content).setMeta('external', true).setMeta('addToHistory', false);
    view.dispatch(tr);
    setEmpty(!value);
  }, [value]);

  // 清單放不下就往上翻
  const boxRef = useRef<HTMLDivElement>(null);
  const [flip, setFlip] = useState(false);
  useLayoutEffect(() => {
    if (!list || !boxRef.current) return;
    const h = boxRef.current.getBoundingClientRect().height;
    setFlip(list.anchor.bottom + 2 + h > window.innerHeight && list.anchor.top - h - 2 >= 0);
  }, [list]);

  return (
    <>
      <div
        ref={hostRef}
        className={`chip-line${empty ? ' chip-line-empty' : ''}${className ? ' ' + className : ''}`}
        onMouseDown={(e) => {
          // 點到外框的空白（不是字）：游標放到最後
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          focusParamLine(e.currentTarget);
        }}
      />
      {list && (
        <div
          ref={boxRef}
          className="suggest-list"
          style={{ left: list.anchor.left, top: flip ? undefined : list.anchor.bottom + 2, bottom: flip ? window.innerHeight - list.anchor.top + 2 : undefined }}
        >
          {list.items.map((item, i) => (
            <div
              key={item.label}
              className={`suggest-item${i === list.index ? ' active' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                if (viewRef.current) applyRef.current?.(viewRef.current, item);
              }}
              onMouseEnter={() => setList({ ...list, index: i })}
            >
              <span className="suggest-label">{item.label}</span>
              {item.detail && <span className="suggest-detail">{item.detail}</span>}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// 讓 CardEditor 可以把焦點放進某一個（游標放在最後）
export function focusParamLine(dom: Element | null | undefined) {
  const view = dom && views.get(dom);
  if (!view) return;
  view.focus();
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, view.state.doc.content.size)));
}
