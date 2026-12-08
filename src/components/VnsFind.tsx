// 劇本（Notion 式編輯器）裡的尋找／取代（Ctrl+F／Ctrl+H）和跳到第幾行（Ctrl+G）
//   比對的是畫面上看到的字：標音比對本文（漢字）、設定卡和資源的方塊比對顯示名稱
//   取代只換一般文字：碰到標音或方塊的那幾個不換（會跟你說略過幾個）；全部取代是一個步驟，Ctrl+Z 一次復原
import { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { EditorState, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { scriptChips } from '../scriptLanguage';
import { blockText } from './VnsAssetChips';
import Icon from './Icon';

// 一個找到的地方：編輯器裡的位置；plain = 全是一般文字（可以取代）
export type FindMatch = { from: number; to: number; plain: boolean };
type FindState = { query: string; matches: FindMatch[]; current: number; decos: DecorationSet };
type Meta = { query?: string; current?: number };

const key = new PluginKey<FindState>('vnsFind');
const CHIP_BLOCKS = new Set(['vnsCommand', 'paragraph', 'heading']);
const norm = (s: string) => s.toLowerCase();

// 一個區塊畫面上看到的字，每個字對到編輯器裡的範圍（標音、方塊的每個字都對到整個標音／方塊）
function visibleText(node: PMNode, start: number) {
  const chars: { from: number; to: number; plain: boolean }[] = [];
  let text = '';
  const chips = CHIP_BLOCKS.has(node.type.name) ? scriptChips(blockText(node)) : [];
  // blockText 的第 i 個字 = 區塊內容的第 i 個位置（標音節點算一個）
  let i = 0;
  const push = (s: string, from: number, to: number, plain: boolean) => {
    for (const ch of s) {
      text += ch;
      chars.push({ from, to, plain });
    }
  };
  node.forEach((child, offset) => {
    const pos = start + 1 + offset;
    if (child.isText) {
      for (let k = 0; k < child.text!.length; k++) {
        const at = i + k;
        const chip = chips.find((c) => c.start <= at && at < c.end);
        if (chip) {
          if (at === chip.start) push(chip.label, start + 1 + chip.start, start + 1 + chip.end, false);
          continue;
        }
        text += child.text![k];
        chars.push({ from: pos + k, to: pos + k + 1, plain: true });
      }
      i += child.text!.length;
    } else {
      const inChip = chips.find((c) => c.start <= i && i < c.end);
      if (!inChip) push(child.type.name === 'ruby' ? String(child.attrs.base ?? '') : '', pos, pos + child.nodeSize, false);
      else if (i === inChip.start) push(inChip.label, start + 1 + inChip.start, start + 1 + inChip.end, false);
      i += 1;
    }
  });
  return { text, chars };
}

function findAll(doc: PMNode, query: string): FindMatch[] {
  if (!query) return [];
  const q = norm(query);
  const out: FindMatch[] = [];
  doc.forEach((node, start) => {
    const { text, chars } = visibleText(node, start);
    const t = norm(text);
    for (let at = t.indexOf(q); at >= 0; at = t.indexOf(q, at + Math.max(q.length, 1))) {
      const part = chars.slice(at, at + q.length);
      if (!part.length) continue;
      const m = { from: part[0].from, to: part[part.length - 1].to, plain: part.every((c) => c.plain) };
      if (!out.length || out[out.length - 1].from !== m.from) out.push(m); // 同一個方塊裡重複找到只算一次
    }
  });
  return out;
}

function make(state: EditorState, query: string, current: number): FindState {
  const matches = findAll(state.doc, query);
  const cur = matches.length ? Math.min(Math.max(current, 0), matches.length - 1) : -1;
  const decos = matches.map((m, i) => Decoration.inline(m.from, m.to, { class: i === cur ? 'vns-find-match current' : 'vns-find-match' }));
  return { query, matches, current: cur, decos: DecorationSet.create(state.doc, decos) };
}

export const VnsFind = Extension.create({
  name: 'vnsFind',
  addProseMirrorPlugins() {
    return [
      new Plugin<FindState>({
        key,
        state: {
          init: () => ({ query: '', matches: [], current: -1, decos: DecorationSet.empty }),
          apply: (tr, old, _o, state) => {
            const meta = tr.getMeta(key) as Meta | undefined;
            if (meta) return make(state, meta.query ?? old.query, meta.current ?? old.current);
            return tr.docChanged && old.query ? make(state, old.query, old.current) : old;
          },
        },
        props: { decorations: (state) => key.getState(state)?.decos },
      }),
    ];
  },
});

const findState = (editor: Editor) => key.getState(editor.state)!;
const setFind = (editor: Editor, meta: Meta) => editor.view.dispatch(editor.state.tr.setMeta(key, meta));

// 把第 i 個找到的地方捲到畫面中間
function reveal(editor: Editor, m: FindMatch | undefined) {
  if (!m) return;
  const { node } = editor.view.domAtPos(m.from);
  const el = node instanceof HTMLElement ? node : node.parentElement;
  el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

export type FindMode = 'find' | 'replace' | 'goto';

// 劇本上方的搜尋列；mode = goto 時是「跳到第幾行」
//   seed：每按一次 Ctrl+F／H／G 就換一個 tick（把游標放回輸入框）；text = 選取的字，有就換成要找的字
export function VnsFindBar({ editor, mode, seed, onMode, onClose, onGoto }: {
  editor: Editor;
  mode: FindMode;
  seed: { text: string; tick: number };
  onMode: (m: FindMode) => void;
  onClose: (select?: FindMatch) => void;
  onGoto: (line: number) => void;
}) {
  const [query, setQuery] = useState(mode === 'goto' ? '' : seed.text);
  const [replacement, setReplacement] = useState('');
  const [note, setNote] = useState('');
  const [, rerender] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (seed.text && mode !== 'goto') setQuery(seed.text);
    if (mode === 'goto') setQuery('');
    input.current?.focus();
    input.current?.select();
  }, [mode === 'goto', seed.tick]);
  // 開始找：從游標後面第一個開始
  useEffect(() => {
    if (mode === 'goto') return void setFind(editor, { query: '' });
    const at = editor.state.selection.from;
    const matches = findAll(editor.state.doc, query);
    const first = Math.max(0, matches.findIndex((m) => m.from >= at));
    setFind(editor, { query, current: first });
    reveal(editor, matches[first]);
    setNote('');
    rerender((n) => n + 1);
  }, [query, mode === 'goto']);
  // 文件改了（打字、取代）：數字要跟著變
  useEffect(() => {
    const on = () => rerender((n) => n + 1);
    editor.on('transaction', on);
    return () => void editor.off('transaction', on);
  }, [editor]);
  useEffect(() => () => void (!editor.isDestroyed && setFind(editor, { query: '' })), [editor]); // 關掉：把底色拿掉

  if (mode === 'goto') {
    const total = editor.state.doc.childCount;
    return (
      <div
        className="vns-find"
        onMouseDown={(e) => e.target === e.currentTarget && e.preventDefault()}
        onKeyDown={(e) => e.key === 'Escape' && (e.preventDefault(), e.stopPropagation(), onClose())}
      >
        <span className="vns-find-label">跳到第</span>
        <input
          ref={input}
          className="vns-find-input goto"
          value={query}
          inputMode="numeric"
          placeholder={`1～${total}`}
          onChange={(e) => setQuery(e.target.value.replace(/[^\d]/g, ''))}
          onKeyDown={(e) => e.key === 'Enter' && query && (e.preventDefault(), onGoto(Math.min(Math.max(Number(query), 1), total)))}
        />
        <span className="vns-find-label">行（共 {total} 行）</span>
        <span className="vns-find-spacer" />
        <button type="button" className="icon-btn" data-tip="關閉（Esc）" onClick={() => onClose()}><Icon icon="close" /></button>
      </div>
    );
  }

  const st = findState(editor);
  const n = st.matches.length;
  const go = (d: number) => {
    if (!n) return;
    const next = (st.current + d + n) % n;
    setFind(editor, { current: next });
    reveal(editor, st.matches[next]);
    setNote('');
  };
  const replaceOne = () => {
    const m = st.matches[st.current];
    if (!m) return;
    if (!m.plain) return setNote('這一個碰到標音或方塊，不能取代'), go(1);
    editor.view.dispatch(editor.state.tr.insertText(replacement, m.from, m.to));
    const after = findState(editor);
    reveal(editor, after.matches[after.current]);
    setNote('');
  };
  const replaceAll = () => {
    const plain = st.matches.filter((m) => m.plain);
    const skipped = n - plain.length;
    if (plain.length) {
      const tr = editor.state.tr;
      for (const m of [...plain].reverse()) tr.insertText(replacement, m.from, m.to);
      editor.view.dispatch(tr);
    }
    setNote(`取代了 ${plain.length} 個${skipped ? `，略過 ${skipped} 個（碰到標音或方塊）` : ''}`);
  };
  const keys = (e: React.KeyboardEvent, enter: () => void) => {
    if (e.key === 'Enter') return e.preventDefault(), e.stopPropagation(), e.shiftKey ? go(-1) : enter();
  };
  return (
    <div
      className="vns-find"
      onMouseDown={(e) => e.target === e.currentTarget && e.preventDefault()}
      onKeyDown={(e) => e.key === 'Escape' && (e.preventDefault(), e.stopPropagation(), onClose(st.matches[st.current]))} // 焦點在按鈕上也能 Esc 關掉
    >
      <button type="button" className="icon-btn vns-find-toggle" data-tip={mode === 'replace' ? '收起取代' : '取代（Ctrl+H）'} onClick={() => onMode(mode === 'replace' ? 'find' : 'replace')}>
        <Icon icon={mode === 'replace' ? 'chevron-down' : 'chevron-right'} />
      </button>
      <div className="vns-find-rows">
        <div className="vns-find-row">
          <input ref={input} className="vns-find-input" value={query} placeholder="尋找" onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => keys(e, () => go(1))} />
          <span className={`vns-find-count${query && !n ? ' none' : ''}`}>{query ? (n ? `${st.current + 1} / ${n}` : '找不到') : ''}</span>
          <button type="button" className="icon-btn" data-tip="上一個（Shift+Enter）" disabled={!n} onClick={() => go(-1)}>↑</button>
          <button type="button" className="icon-btn" data-tip="下一個（Enter）" disabled={!n} onClick={() => go(1)}>↓</button>
          <button type="button" className="icon-btn" data-tip="關閉（Esc）" onClick={() => onClose(st.matches[st.current])}><Icon icon="close" /></button>
        </div>
        {mode === 'replace' && (
          <div className="vns-find-row">
            <input className="vns-find-input" value={replacement} placeholder="取代成" onChange={(e) => setReplacement(e.target.value)} onKeyDown={(e) => keys(e, replaceOne)} />
            <button type="button" className="vns-find-btn" disabled={!n} onClick={replaceOne}>取代</button>
            <button type="button" className="vns-find-btn" disabled={!n} onClick={replaceAll}>全部取代</button>
          </div>
        )}
        {note && <div className="vns-find-note">{note}</div>}
      </div>
    </div>
  );
}

// Alt+↑／↓：把游標所在（或選到）的那幾行整個往上／往下搬一行
export const VnsMoveLines = Extension.create({
  name: 'vnsMoveLines',
  addKeyboardShortcuts() {
    const move = (dir: -1 | 1) => () => {
      const { state, view } = this.editor;
      const { doc, selection } = state;
      const first = selection.$from.index(0);
      const last = selection.$to.index(0);
      const other = dir < 0 ? first - 1 : last + 1;
      if (other < 0 || other >= doc.childCount) return true;
      let start = 0;
      for (let i = 0; i < Math.min(first, other); i++) start += doc.child(i).nodeSize;
      const lo = Math.min(first, other);
      const hi = Math.max(last, other);
      const nodes: PMNode[] = [];
      for (let i = lo; i <= hi; i++) nodes.push(doc.child(i));
      const moved = dir < 0 ? [...nodes.slice(1), nodes[0]] : [nodes[nodes.length - 1], ...nodes.slice(0, -1)];
      const end = start + nodes.reduce((s, x) => s + x.nodeSize, 0);
      const shift = (dir < 0 ? -1 : 1) * doc.child(other).nodeSize;
      const tr = state.tr.replaceWith(start, end, moved);
      tr.setSelection(TextSelection.create(tr.doc, selection.anchor + shift, selection.head + shift)).scrollIntoView();
      view.dispatch(tr);
      return true;
    };
    return { 'Alt-ArrowUp': move(-1), 'Alt-ArrowDown': move(1) };
  },
});
