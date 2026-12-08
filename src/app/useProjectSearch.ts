// 整個專案的搜尋／取代（下方面板「搜尋」分頁）：狀態、打開、跳到結果、取代一個／全部
import { useState } from 'react';
import monaco from '../monaco';
import { Card, CardOps, CardSectionId, Schemas, cardTabId } from '../model';
import { SearchState, emptySearch } from '../components/SearchPanel';
import { SearchGroup, SearchHit, SearchMatch, SearchTarget, replaceAllInText, replaceOneInText } from '../projectSearch';
import { confirmAsk } from '../components/Dialog';
import { revealInEditor } from '../editorViews';
import { groupKey, groupOf, showFieldGroup } from '../components/FieldGroupTabs';

interface SearchDeps {
  current: () => { hasProject: boolean; contents: Record<string, string>; cards: Record<CardSectionId, Card[]> };
  schemas: Schemas;
  showPanel: () => void; // 打開下方面板的搜尋分頁
  setFileText: (fileId: string, text: string) => void; // 換掉劇本內容（編輯器、內容、未存）
  cardOps: CardOps;
  openTab: (id: string) => void;
  setStatusNote: (note: string) => void;
}

export function useProjectSearch(deps: SearchDeps) {
  const [search, setSearch] = useState<SearchState>(emptySearch);
  const [searchFocus, setSearchFocus] = useState(0);
  const { cardOps } = deps;
  const findCard = (section: CardSectionId, id: string) => deps.current().cards[section].find((c) => c.id === id);
  const openSearch = () => {
    if (!deps.current().hasProject) return;
    const picked = selectedLine();
    if (picked) setSearch((s) => ({ ...s, query: picked, regex: false }));
    deps.showPanel();
    setSearchFocus((n) => n + 1);
  };
  const targetText = (t: SearchTarget): string | null => {
    if (t.kind === 'file') return deps.current().contents[t.fileId] ?? null;
    const card = findCard(t.section, t.cardId);
    if (!card) return null;
    if (t.part === 'name') return card.name;
    if (t.part === 'detail') return card.detail;
    return card.fields[t.part.field]?.value ?? null;
  };
  const setTargetText = (t: SearchTarget, text: string) => {
    if (t.kind === 'file') return deps.setFileText(t.fileId, text);
    if (t.part === 'name') return; // 卡片名稱不取代（改名會連帶改檔名）
    const card = findCard(t.section, t.cardId);
    if (!card) return;
    if (t.part === 'detail') cardOps.update(t.section, t.cardId, { detail: text });
    else {
      const i = t.part.field;
      cardOps.update(t.section, t.cardId, { fields: card.fields.map((f, j) => (j === i ? { ...f, value: text } : f)) });
    }
  };
  const replaceInGroups = (groups: SearchGroup[], re: RegExp) => {
    const { replace, regex } = search;
    let count = 0;
    for (const g of groups) {
      const hits = g.hits.filter((h) => !h.readonly);
      if (hits.length === 0) continue;
      const first = hits[0].target;
      if (first.kind === 'file') {
        const before = targetText(first);
        if (before === null) continue;
        const r = replaceAllInText(before, re, replace, regex);
        count += r.count;
        if (r.count > 0) setTargetText(first, r.text);
        continue;
      }
      const card = findCard(first.section, first.cardId);
      if (!card) continue;
      let detail = card.detail;
      const fields = card.fields.map((f) => ({ ...f }));
      for (const h of hits) {
        const t = h.target;
        if (t.kind !== 'card' || t.part === 'name') continue;
        const before = t.part === 'detail' ? detail : fields[t.part.field]?.value;
        if (before === undefined) continue;
        const r = replaceAllInText(before, re, replace, regex);
        count += r.count;
        if (t.part === 'detail') detail = r.text;
        else fields[t.part.field].value = r.text;
      }
      cardOps.update(first.section, first.cardId, { detail, fields });
    }
    return count;
  };
  const replaceAll = async (groups: SearchGroup[], re: RegExp) => {
    const editable = groups.filter((g) => g.hits.some((h) => !h.readonly));
    const total = editable.reduce((n, g) => n + g.hits.filter((h) => !h.readonly).reduce((m, h) => m + h.matches.length, 0), 0);
    const where = groups.length === 1 ? `「${groups[0].name}」` : `${editable.length} 個檔案或設定卡`;
    const note = '開著的劇本可以用 Ctrl+Z 復原；沒開的劇本和設定卡不能復原。';
    if (!(await confirmAsk(`要在${where}中取代 ${total.toLocaleString()} 處嗎？\n\n${note}`, { title: '全部取代', ok: '全部取代' }))) return;
    deps.setStatusNote(`已取代 ${replaceInGroups(groups, re).toLocaleString()} 處`);
  };
  const replaceOne = (hit: SearchHit, match: SearchMatch, re: RegExp) => {
    const before = targetText(hit.target);
    const after = before === null ? null : replaceOneInText(before, match, re, search.replace, search.regex);
    if (after !== null) setTargetText(hit.target, after); // null = 內容已經變了，對不上（等它重新搜尋完再按）
  };
  const jumpToMatch = (_g: SearchGroup, hit: SearchHit, m: SearchMatch) => {
    const t = hit.target;
    if (t.kind === 'file') {
      deps.openTab(t.fileId);
      revealInEditor(t.fileId, m.line, m.start + 1, m.end + 1);
    } else {
      // 找到的欄位在別的分類：切到那個分類
      const key = typeof t.part === 'object' ? findCard(t.section, t.cardId)?.fields[t.part.field]?.key : undefined;
      if (key) showFieldGroup(groupKey('editor', cardTabId(t.section, t.cardId)), groupOf(deps.schemas[t.section].fields, key));
      cardOps.open(t.section, t.cardId);
    }
  };
  return { search, setSearch, searchFocus, openSearch, replaceAll, replaceOne, jumpToMatch };
}

// 目前選取的字（只取一行內的）：程式碼編輯器、輸入框、劇本／詳細內容編輯器都算
function selectedLine(): string {
  const code = monaco.editor.getEditors().find((e) => e.hasTextFocus());
  let text = '';
  if (code) {
    const sel = code.getSelection();
    text = sel && !sel.isEmpty() ? (code.getModel()?.getValueInRange(sel) ?? '') : '';
  } else {
    const el = document.activeElement;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) text = el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0);
    else text = window.getSelection()?.toString() ?? '';
  }
  return /[\r\n]/.test(text) ? '' : text;
}
