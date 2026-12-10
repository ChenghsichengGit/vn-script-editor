// 劇本編輯器的 TipTap 擴充：區塊種類（註解、指令、標題屬性）、打字自動換區塊、註解開關、指令上色
import { Editor } from '@tiptap/react';
import { Extension, Node } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { EditorState, Plugin, PluginKey, TextSelection, Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { RubyNode } from './RubyMark';
import { blockOf, isCommandText, isCommentText, lineOf } from '../vnsDoc';
import { argSpans, onScriptDataChange } from '../scriptLanguage';
import { commandParts } from '../commandSyntax';
import { blockText } from './VnsAssetChips';
import { VnsDiagnostics } from './VnsDiagnostics';
import { VnsAssetChips } from './VnsAssetChips';
import { VnsCompletion, completionKey } from './VnsCompletion';

export const HeadingAttrs = Extension.create({
  name: 'vnsHeadingAttrs',
  addGlobalAttributes: () => [
    {
      types: ['heading'],
      attributes: {
        indent: { default: '', rendered: false },
        sep: { default: ' ', rendered: false },
        // 被註解掉的標題：h1/h2/h3 加 data-comment，CSS 在前面畫出 //
        comment: { default: false, parseHTML: (el) => el.hasAttribute('data-comment'), renderHTML: (a) => (a.comment ? { 'data-comment': '' } : {}) },
      },
    },
  ],
});
// 註解：整行原文（縮排、// 都是文字），// 被刪掉就變回一般文字
export const VnsComment = Node.create({
  name: 'vnsComment',
  group: 'block',
  content: 'text*',
  marks: '',
  priority: 1000,
  parseHTML: () => [{ tag: 'p.vns-comment' }],
  renderHTML: () => ['p', { class: 'vns-comment' }, 0],
});
export const VnsCommand = Node.create({
  name: 'vnsCommand',
  group: 'block',
  content: 'text*',
  marks: '',
  priority: 1000,
  parseHTML: () => [{ tag: 'p.vns-command' }],
  renderHTML: () => ['p', { class: 'vns-command' }, 0],
});

// 所選範圍裡的每一行（最上層的區塊）
export const selectedBlocks = (editor: Editor) => {
  const { doc, selection } = editor.state;
  const out: { node: import('@tiptap/pm/model').Node; pos: number }[] = [];
  doc.nodesBetween(selection.from, selection.to, (node, pos, parent) => (parent === doc && out.push({ node, pos }), false));
  return out;
};

export type PMNode = import('@tiptap/pm/model').Node;
export const isCommented = (node: PMNode) => node.type.name === 'vnsComment' || (node.type.name === 'heading' && !!node.attrs.comment);
// 去掉一個 //（和後面的一格空白），縮排留著
export const stripComment = (line: string) => line.replace(/^(\s*)\/\/ ?/, '$1');

// 註解切換（Ctrl+/）：全部都已註解 → 取消註解；否則把還沒註解的行註解掉
//   標題：只切換 comment（//= 標題）；其他行：縮排後面加「// 」，取消時去掉 // 和後面的一格空白
export function toggleComment(editor: Editor) {
  const blocks = selectedBlocks(editor);
  const uncomment = blocks.every((b) => isCommented(b.node));
  const { schema } = editor.state;
  const tr = editor.state.tr;
  for (const { node, pos } of blocks.reverse()) {
    if (!uncomment && isCommented(node)) continue;
    if (node.type.name === 'heading') {
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, comment: !uncomment });
      continue;
    }
    const line = lineOf(node);
    const next = uncomment
      ? schema.nodeFromJSON(blockOf(stripComment(line)))
      : schema.text(line.replace(/^(\s*)(.*)$/, (_, s: string, rest: string) => `${s}//${rest ? ' ' : ''}${rest}`));
    if (uncomment) tr.replaceWith(pos, pos + node.nodeSize, next);
    else tr.replaceWith(pos, pos + node.nodeSize, schema.nodes.vnsComment.create(null, next));
  }
  editor.view.dispatch(tr);
}

// 設成標題／一般文字之前：所選的註解行先去掉 //（「// 文字」「//= 標題」都變成乾淨的內容），游標留在同一行
export function uncommentBlocks(editor: Editor) {
  const { schema } = editor.state;
  const tr = editor.state.tr;
  for (const { node, pos } of selectedBlocks(editor).reverse()) {
    if (node.type.name === 'heading' && node.attrs.comment) tr.setNodeMarkup(pos, undefined, { ...node.attrs, comment: false });
    if (node.type.name !== 'vnsComment') continue;
    const json = blockOf(stripComment(node.textContent));
    const next = schema.nodeFromJSON(json.type === 'heading' ? { type: 'paragraph', content: json.content } : json);
    tr.setNodeMarkup(pos, next.type, next.attrs).replaceWith(pos + 1, pos + 1 + node.content.size, next.content);
  }
  if (tr.docChanged) editor.view.dispatch(tr);
}

export const VnsBehavior = Extension.create({
  name: 'vnsBehavior',
  addKeyboardShortcuts() {
    return {
      'Mod-/': () => (toggleComment(this.editor), true),
      // 標題看不到的 = 不能用鍵盤刪掉：標題開頭按退格只會刪掉上面的空行（空的標題才變回一般文字）
      Backspace: () => {
        const { state, view } = this.editor;
        const { $from, empty } = state.selection;
        if (!empty || $from.depth !== 1 || $from.parentOffset !== 0 || $from.parent.type.name !== 'heading') return false;
        if ($from.parent.content.size === 0) return this.editor.commands.setNode('paragraph');
        const i = $from.index(0);
        const prev = i > 0 ? state.doc.child(i - 1) : null;
        if (prev && prev.content.size === 0) view.dispatch(state.tr.delete($from.before() - prev.nodeSize, $from.before()));
        return true;
      },
      // 標題上一行的行尾按 Delete：空行就刪掉，否則不併進標題
      Delete: () => {
        const { state, view } = this.editor;
        const { $from, empty } = state.selection;
        if (!empty || $from.depth !== 1 || $from.parentOffset !== $from.parent.content.size) return false;
        const i = $from.index(0);
        if (i + 1 >= state.doc.childCount || state.doc.child(i + 1).type.name !== 'heading') return false;
        if ($from.parent.content.size === 0) {
          const tr = state.tr.delete($from.before(), $from.after());
          view.dispatch(tr.setSelection(TextSelection.create(tr.doc, $from.before() + 1)));
        }
        return true;
      },
    };
  },
  addProseMirrorPlugins() {
    return [
      // 打字時依那一行開頭的寫法換區塊種類；輸入法選字中先不換（換了會重複輸入，例如 # 變 ##），選完再換
      new Plugin({
        appendTransaction(trs, _old, state) {
          if (!trs.some((t) => t.docChanged) || trs.some((t) => t.getMeta('composition'))) return null;
          return retype(state);
        },
        props: {
          handleDOMEvents: {
            compositionend: (view) => {
              setTimeout(() => {
                const tr = view.isDestroyed || view.composing ? null : retype(view.state);
                // 換成指令行時順便打開自動補齊（不是指令行會自己關掉）
                if (tr) view.dispatch(tr.setMeta(completionKey, { type: 'open' }));
              }, 30);
              return false;
            },
          },
        },
      }),
      // 指令上色：@指令名稱、參數、#標籤、行尾的 // 註解
      new Plugin({
        key: new PluginKey('vnsCommandColors'),
        state: {
          init: (_, state) => commandDecorations(state.doc),
          // 指令資料換了（指令卡改了）整份重算；打字只重算改到的那幾行
          apply: (tr, old) => (tr.getMeta('vnsScriptData') ? commandDecorations(tr.doc) : tr.docChanged ? updateCommandDecorations(tr, old) : old),
        },
        props: {
          decorations(state) {
            return this.getState(state);
          },
        },
        view: (view) => {
          const off = onScriptDataChange(() => {
            if (view.isDestroyed) return;
            view.dispatch((retypeAll(view.state) ?? view.state.tr).setMeta('vnsScriptData', true));
          });
          return { destroy: off };
        },
      }),
    ];
  },
});

// 依游標那一行開頭的寫法換區塊種類（沒有要換就回傳 null）
export function retype(state: EditorState) {
  const $h = state.selection.$head;
  if ($h.depth < 1) return null;
  const block = $h.node(1);
  const pos = $h.before(1);
  // 只看第一段純文字（後面可能有標音）
  const t = block.firstChild?.isText ? block.firstChild.text! : '';
  const plain = block.childCount === 0 || block.content.content.every((n) => n.isText);
  const { nodes } = state.schema;
  const to = (type: typeof nodes.paragraph, attrs: Record<string, unknown> | null, strip: number) => {
    const tr = state.tr.setNodeMarkup(pos, type, attrs);
    return strip ? tr.delete(pos + 1, pos + 1 + strip) : tr;
  };
  // 「= 」「//= 」：標記去掉，變成標題（記住縮排和空白）
  const heading = (re: RegExp, comment: boolean) => {
    const h = re.exec(t);
    return h && to(nodes.heading, { level: h[2].length, indent: h[1], sep: h[3], comment }, h[0].length);
  };
  if (block.type.name === 'paragraph') {
    const h = heading(/^(\s*)(={1,3})(?!=)(\s+)/, false);
    if (h) return h;
    if (plain && isCommentText(t)) return to(nodes.vnsComment, null, 0);
    if (plain && isCommandText(t)) return to(nodes.vnsCommand, null, 0);
  }
  if (block.type.name === 'vnsComment') return heading(/^(\s*)\/\/(={1,3})(?!=)(\s+)/, true) || (isCommentText(t) ? null : to(nodes.paragraph, null, 0));
  if (block.type.name === 'vnsCommand' && !isCommandText(t)) return to(nodes.paragraph, null, 0);
  return null;
}

// 指令（@…）：名稱＋參數；標籤（#…，自己一行或接在台詞後面）：淡色；指令行行尾的 // 註解
export function commandDecorations(doc: import('@tiptap/pm/model').Node) {
  const decos: Decoration[] = [];
  doc.forEach((node, offset) => decos.push(...blockCommandDecorations(node, offset)));
  return DecorationSet.create(doc, decos);
}

// 打字時只重算改到的區塊（長劇本每打一個字不用整份重來）
function updateCommandDecorations(tr: Transaction, old: DecorationSet) {
  let set = old.map(tr.mapping, tr.doc);
  const { doc } = tr;
  const seen = new Set<number>();
  tr.mapping.maps.forEach((map, i) => {
    const rest = tr.mapping.slice(i + 1);
    map.forEach((_a, _b, from, to) => {
      const a = Math.max(0, Math.min(rest.map(from, -1), doc.content.size));
      const z = Math.max(a, Math.min(rest.map(to, 1), doc.content.size));
      doc.nodesBetween(a, z, (node, pos) => {
        if (seen.has(pos)) return false;
        seen.add(pos);
        set = set.remove(set.find(pos + 1, pos + node.nodeSize - 1)).add(doc, blockCommandDecorations(node, pos));
        return false; // 只看最上層的區塊
      });
    });
  });
  return set;
}

// 一個區塊（一行）的指令上色
function blockCommandDecorations(node: import('@tiptap/pm/model').Node, offset: number): Decoration[] {
  const command = node.type.name === 'vnsCommand';
  if (!command && node.type.name !== 'paragraph') return [];
  const decos: Decoration[] = [];
  const t = blockText(node);
  const at = offset + 1;
  const comment = t.indexOf('//');
  const code = comment < 0 ? t : t.slice(0, comment);
  // 行頭是 +：接在上一句台詞後面一起顯示，縮排加左邊一條線
  if (!command && /^\s*[+＋]/.test(code)) decos.push(Decoration.node(offset, offset + node.nodeSize, { class: 'vns-join-line' }));
  for (const p of commandParts(code)) {
    const nameEnd = p.start + /^\S*/.exec(code.slice(p.start))![0].length;
    const end = p.start + code.slice(p.start, p.end).trimEnd().length;
    decos.push(Decoration.inline(at + p.start, at + nameEnd, { class: p.tag ? 'vns-tag-name' : 'vns-cmd-name' }));
    if (end > nameEnd) decos.push(Decoration.inline(at + nameEnd, at + end, { class: p.tag ? 'vns-tag-arg' : 'vns-cmd-arg' }));
  }
  // 選項名稱（角色:紗季 的「角色:」）淡一點、自由文字用正文色：值才是重點
  for (const s of argSpans(t)) decos.push(Decoration.inline(at + s.start, at + s.end, { class: s.kind === 'key' ? 'vns-opt-key' : 'vns-arg-text' }));
  // 行尾的 // 註解（指令行、台詞行一樣）
  if (comment >= 0) decos.push(Decoration.inline(at + comment, at + t.length, { class: 'vns-cmd-comment' }));
  return decos;
}

// 指令的開頭符號變了（指令卡改了）：已經開著的劇本重新判斷哪幾行是指令（只動純文字的區塊）
export function retypeAll(state: EditorState) {
  const { nodes } = state.schema;
  const tr = state.tr;
  state.doc.forEach((node, pos) => {
    const name = node.type.name;
    if (name !== 'paragraph' && name !== 'vnsCommand') return;
    if (!node.content.content.every((n) => n.isText)) return;
    const want = isCommandText(node.textContent) ? nodes.vnsCommand : nodes.paragraph;
    if (want !== node.type) tr.setNodeMarkup(pos, want);
  });
  return tr.docChanged ? tr.setMeta('addToHistory', false) : null;
}

export const vnsExtensions = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    bold: false,
    italic: false,
    strike: false,
    code: false,
    codeBlock: false,
    blockquote: false,
    bulletList: false,
    orderedList: false,
    listItem: false,
    horizontalRule: false,
    hardBreak: false,
  }),
  HeadingAttrs,
  VnsComment,
  VnsCommand,
  RubyNode,
  VnsBehavior,
  VnsDiagnostics,
  VnsCompletion,
  VnsAssetChips,
];
// 內建的 Markdown 輸入規則（「# 」變標題等）會跟 .vns 的 # 指令衝突，只留標音的
export const vnsInputRules = ['ruby'];
