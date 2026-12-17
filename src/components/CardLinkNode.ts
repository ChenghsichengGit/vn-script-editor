// 卡片連結：詳細內容裡寫 [[卡片名稱]]，顯示成帶區塊圖示的小標籤；找不到這張卡時畫成紅色虛線
// 寫資源的名稱（[[立繪_桃花_常服_一般]]）會顯示成帶縮圖的備註名稱，點了開啟資源的編輯分頁
// 閱讀（側邊欄、放大檢視）點一下打開那張卡的放大檢視；編輯頁要 Ctrl＋點，雙擊可以改連到哪張卡
import { InputRule, Node, type Editor } from '@tiptap/core';
import { NodeSelection, Plugin } from '@tiptap/pm/state';
import type { NodeType } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import type MarkdownIt from 'markdown-it';
import { cardChoices, onLinkCardsChange, openLinkedCard, resolveCardLink } from '../cardLinks';
import './SuggestInput.css';
import { openRubyPrompt } from './RubyPrompt';
import { assetNamed, assetTitle, assetsByNote, onAssetsChange, openAsset } from '../assets';
import { imageSrc } from '../images';

const LINK_TEXT = /\[\[([^[\]\n]+)\]\]/;

// [[名稱]] 連到的資源：不是卡片的話，先找寫入的名稱，再找顯示名稱（只有一個叫這個名稱的才算）
function linkedAsset(name: string) {
  if (resolveCardLink(name)) return undefined;
  const a = assetNamed(name);
  if (a) return a;
  const hits = assetsByNote(name);
  return hits.length === 1 ? hits[0] : undefined;
}
// 寫進檔案的名稱：寫的是資源的顯示名稱就換成寫入的名稱
const storedName = (name: string) => linkedAsset(name)?.name ?? name;

// Markdown → 文件：[[名稱]] 先變成 <span data-card-link="名稱">名稱</span>，再由 parseHTML 讀成連結
function cardLinkPlugin(md: MarkdownIt) {
  md.inline.ruler.before('link', 'card_link', (state, silent) => {
    if (state.src.charCodeAt(state.pos) !== 0x5b || state.src.charCodeAt(state.pos + 1) !== 0x5b) return false; // [[
    const m = new RegExp('^' + LINK_TEXT.source).exec(state.src.slice(state.pos));
    if (!m || !m[1].trim()) return false;
    if (!silent) {
      state.push('card_link_open', 'span', 1).attrs = [['data-card-link', m[1].trim()]];
      state.push('text', '', 0).content = m[1].trim();
      state.push('card_link_close', 'span', -1);
    }
    state.pos += m[0].length;
    return true;
  });
}

export const CardLinkNode = Node.create({
  name: 'cardLink',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: () => ({ name: { default: '', rendered: false, parseHTML: () => null } }),
  extendNodeSchema: () => ({ leafText: (node: { attrs: Record<string, string> }) => `[[${node.attrs.name}]]` }),
  parseHTML: () => [{ tag: 'span[data-card-link]', getAttrs: (el) => ({ name: el.getAttribute('data-card-link') ?? '' }) }],
  renderHTML: ({ node }) => ['span', { 'data-card-link': node.attrs.name, class: 'card-link' }, node.attrs.name],
  renderText: ({ node }) => `[[${node.attrs.name}]]`,
  addNodeView() {
    return ({ node, editor }) => {
      const dom = document.createElement('span');
      const icon = document.createElement('span');
      const label = document.createElement('span');
      dom.append(icon, label);
      dom.setAttribute('data-card-link', node.attrs.name);
      let name: string = node.attrs.name;
      const thumb = document.createElement('img');
      thumb.className = 'card-link-thumb';
      thumb.alt = '';
      thumb.draggable = false;
      thumb.onerror = () => (thumb.style.display = 'none');
      const paint = () => {
        const hit = resolveCardLink(name);
        const asset = linkedAsset(name); // 不是卡片的話看看是不是資源
        thumb.remove();
        if (asset) {
          dom.className = 'card-link asset-link';
          icon.className = asset.image ? '' : 'codicon codicon-file-media';
          icon.style.color = '';
          if (asset.image) {
            thumb.style.display = '';
            thumb.src = imageSrc(asset.path);
            dom.insertBefore(thumb, label);
          }
          label.textContent = assetTitle(asset);
          dom.dataset.tip = `${asset.note ? `${asset.note}（${asset.name}）` : asset.name}\n${editor.isEditable ? 'Ctrl＋點一下開啟這個資源，雙擊改連到哪裡' : '點一下開啟這個資源'}`;
          return;
        }
        dom.className = `card-link${hit ? '' : ' missing'}`;
        icon.className = hit ? `codicon codicon-${hit.icon.name}` : 'codicon codicon-link';
        icon.style.color = hit?.icon.color ?? '';
        label.textContent = name;
        dom.dataset.tip = hit
          ? editor.isEditable ? `Ctrl＋點一下看「${name}」，雙擊改連到哪張卡` : `看「${name}」`
          : `找不到「${name}」這張卡或資源`;
      };
      paint();
      const offs = [onLinkCardsChange(paint), onAssetsChange(paint)];
      const off = () => offs.forEach((f) => f());
      return {
        dom,
        update: (next) => {
          if (next.type.name !== 'cardLink') return false;
          name = next.attrs.name;
          paint();
          return true;
        },
        destroy: off,
      };
    };
  },
  addStorage: () => ({
    markdown: {
      serialize: (state: { write: (s: string) => void }, node: { attrs: { name: string } }) => state.write(`[[${storedName(node.attrs.name)}]]`),
      parse: { setup: (markdownit: MarkdownIt) => markdownit.use(cardLinkPlugin) },
    },
  }),
  addInputRules() {
    const type = this.type;
    return [
      new InputRule({
        find: new RegExp(LINK_TEXT.source + '$'),
        handler: ({ state, range, match }) => {
          if (!match[1].trim() || !state.doc.resolve(range.from).parent.type.contentMatch.matchType(type)) return null;
          state.tr.replaceWith(range.from, range.to, type.create({ name: storedName(match[1].trim()) }));
        },
      }),
    ];
  },
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      cardLinkSuggest(this.type),
      new Plugin({
        props: {
          handleDOMEvents: {
            click: (view, event) => {
              const el = (event.target as HTMLElement | null)?.closest?.('[data-card-link]');
              if (!el) return false;
              if (view.editable && !(event.ctrlKey || event.metaKey)) return false; // 編輯中一般點擊 = 選取
              event.preventDefault();
              const name = el.getAttribute('data-card-link') ?? '';
              const asset = linkedAsset(name);
              if (asset) openAsset(asset.path);
              else openLinkedCard(name);
              return true;
            },
          },
          handleDoubleClickOn: (view, pos, node) => {
            if (node.type.name !== 'cardLink' || !view.editable) return false;
            view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
            promptCardLink(editor, pos);
            return true;
          },
        },
      }),
    ];
  },
});

// 打 [[ 跳出卡片清單：繼續打字篩選，↑↓ 選、Enter／Tab 插入連結，Esc 關掉（這一組 [[ 不再跳）
function cardLinkSuggest(type: NodeType) {
  let open: { from: number; to: number; items: ReturnType<typeof cardChoices>; index: number } | null = null;
  let dismissed: number | null = null; // 按過 Esc 的那個 [[ 的位置
  let list: HTMLDivElement | null = null;
  let view: EditorView | null = null;
  const close = () => {
    open = null;
    list?.remove();
    list = null;
  };
  const choose = (i: number) => {
    if (!open || !view) return;
    const item = open.items[i];
    if (!item) return;
    const { from, to } = open;
    close();
    view.dispatch(view.state.tr.replaceWith(from, to, type.create({ name: item.name })));
    view.focus();
  };
  const paint = () => {
    if (!open || !view) return close();
    if (!list) {
      list = document.createElement('div');
      list.className = 'suggest-list';
      document.body.append(list);
    }
    const at = view.coordsAtPos(open.from);
    list.style.left = `${at.left}px`;
    list.style.top = `${at.bottom + 2}px`;
    list.style.minWidth = '200px';
    list.replaceChildren(
      ...open.items.map((c, i) => {
        const row = document.createElement('div');
        row.className = `suggest-item${i === open!.index ? ' active' : ''}`;
        const label = document.createElement('span');
        label.className = 'suggest-label';
        const icon = document.createElement('span');
        icon.className = `codicon codicon-${c.icon.name}`;
        icon.style.color = c.icon.color ?? '';
        label.append(icon, ` ${c.name}`);
        row.append(label);
        if (c.folder) {
          const detail = document.createElement('span');
          detail.className = 'suggest-detail';
          detail.textContent = c.folder;
          row.append(detail);
        }
        row.onmousedown = (e) => (e.preventDefault(), choose(i));
        row.onmouseenter = () => open && ((open.index = i), paint());
        return row;
      }),
    );
    list.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  };
  const refresh = (v: EditorView) => {
    const { selection } = v.state;
    const $pos = selection.$from;
    if (!v.editable || !v.hasFocus() || !selection.empty || !$pos.parent.isTextblock || !$pos.parent.type.contentMatch.matchType(type)) return close();
    const before = $pos.parent.textBetween(0, $pos.parentOffset, '\n', '￼');
    const m = /\[\[([^[\]\n]*)$/.exec(before);
    if (!m) return (dismissed = null), close();
    const from = $pos.pos - m[0].length;
    if (dismissed === from) return close();
    const q = m[1].trim().toLowerCase();
    const items = cardChoices()
      .filter((c) => !q || c.name.toLowerCase().includes(q))
      .sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)))
      .slice(0, 50);
    if (!items.length) return close();
    open = { from, to: $pos.pos, items, index: open && open.from === from ? Math.min(open.index, items.length - 1) : 0 };
    paint();
  };
  return new Plugin({
    view: (v) => {
      view = v;
      return { update: (next) => ((view = next), refresh(next)), destroy: close };
    },
    props: {
      handleKeyDown: (_v, e) => {
        if (!open || e.isComposing) return false;
        const n = open.items.length;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          open.index = (open.index + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
          paint();
          return true;
        }
        if (e.key === 'Enter' || e.key === 'Tab') {
          choose(open.index);
          return true;
        }
        if (e.key === 'Escape') {
          dismissed = open.from;
          close();
          return true;
        }
        return false;
      },
      handleDOMEvents: { blur: () => (close(), false) },
    },
  });
}

// 改連到哪張卡；清空 = 換回一般文字
function promptCardLink(editor: Editor, pos: number) {
  const node = editor.state.doc.nodeAt(pos);
  if (!node) return;
  const at = editor.view.coordsAtPos(pos);
  openRubyPrompt({
    x: at.left,
    y: at.bottom + 6,
    base: '連到',
    rt: node.attrs.name,
    placeholder: '卡片名稱',
    submitLabel: '確定',
    onSubmit: (value) => {
      const { state } = editor;
      const range = { from: pos, to: pos + node.nodeSize };
      const tr = value
        ? state.tr.replaceWith(range.from, range.to, node.type.create({ name: storedName(value) }))
        : state.tr.replaceWith(range.from, range.to, state.schema.text(node.attrs.name));
      editor.view.dispatch(tr);
    },
    onClose: () => editor.commands.focus(),
  });
}
