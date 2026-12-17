// 詳細內容裡的卡片連結 [[名稱]]：記住目前有哪些卡片，讓連結知道要畫成哪個區塊的圖示、點了要開哪張卡
import { Card, CardSectionId } from './model';
import { findTargetCard } from './memories';
import { COMMANDS_ID, sectionMeta } from './sections';
import type { IconDef } from './components/Icon';

let cards: Record<CardSectionId, Card[]> = {} as Record<CardSectionId, Card[]>;
const listeners = new Set<() => void>();

export function setLinkCards(next: Record<CardSectionId, Card[]>) {
  cards = next;
  listeners.forEach((f) => f());
}

export function onLinkCardsChange(f: () => void) {
  listeners.add(f);
  return () => void listeners.delete(f);
}

// prefer = 先找哪個區塊（卡片欄位指定的區塊）；同名的卡在別的區塊也找得到
export function resolveCardLink(name: string, prefer?: CardSectionId): { section: CardSectionId; id: string; icon: IconDef } | null {
  const first = prefer ?? (Object.keys(cards)[0] as CardSectionId | undefined);
  if (!first) return null;
  const hit = findTargetCard(cards, name, first);
  return hit ? { section: hit.section, id: hit.card.id, icon: sectionMeta(hit.section).icon } : null;
}

// 卡片欄位（欄位設定裡類型是「卡片」）：值寫成 [[紗季]]、[[苓]]
//   讀的時候沒有 [[ ]] 的也算一個名稱（手打或別的程式寫的「紗季、苓」）
export function parseCardRefs(value: string): string[] {
  const out: string[] = [];
  for (const part of value.split(/[、,，\n]/)) {
    const m = /^\s*\[\[([^[\]\n]+)\]\]\s*$/.exec(part);
    const name = (m ? m[1] : part).trim();
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}
export const formatCardRefs = (names: string[]) => names.map((n) => `[[${n}]]`).join('、');

// 卡片欄位可以選的卡：section = 只列那個區塊；沒有 = 全部區塊（指令卡不算）
export function cardChoices(section?: CardSectionId): { name: string; section: CardSectionId; icon: IconDef; folder: string }[] {
  const ids = section ? [section] : (Object.keys(cards) as CardSectionId[]).filter((s) => s !== COMMANDS_ID);
  return ids.flatMap((s) =>
    (cards[s] ?? []).filter((c) => c.name.trim()).map((c) => ({ name: c.name.trim(), section: s, icon: sectionMeta(s).icon, folder: c.folder ?? '' })),
  );
}

// 點連結時打開那張卡（App 設定成放大檢視）
let opener: (section: CardSectionId, id: string) => void = () => undefined;
export const setLinkOpener = (f: typeof opener) => void (opener = f);
export const openCardById = (section: CardSectionId, id: string) => opener(section, id);
export function openLinkedCard(name: string) {
  const hit = resolveCardLink(name);
  if (hit) opener(hit.section, hit.id);
}

// 卡片改名：詳細內容、卡片欄位裡的 [[舊名]] 換成 [[新名]]
export function renameCardLinks(markdown: string, from: string, to: string): string {
  if (!markdown.includes('[[')) return markdown;
  return markdown.split(`[[${from}]]`).join(`[[${to}]]`);
}
