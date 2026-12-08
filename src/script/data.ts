// 劇本用的專案資料：指令、參數可以填的值、\名稱\ 對到的設定卡、資源；setScriptData 換資料時通知大家
import { Card, CardSectionId, Schemas } from '../model';
import { COMMANDS_ID, sectionDef, sectionMeta } from '../sections';
import { prefixOfName, setCommandPrefixes } from '../commandSyntax';
import { ASSET_DIR, assetScriptTitle, AssetTree, placeTitles } from '../assets';
import { CardRef, Choice, Command, fieldOf, isAssetPath, linesOf, ParamValue, parseOptions, parseUsage } from './usage';

export let commands: Command[] = [];
export let cardRefs = new Map<string, CardRef>(); // 劇本裡可以寫成 \名稱\ 的名字 → 哪張卡
export let paramValues = new Map<string, ParamValue[]>(); // 參數名稱 → 可選的值
export let paramSources = new Map<string, string[]>(); // 參數名稱 → 在欄位設定裡是哪個區塊的哪個欄位（例如「角色的名稱」）
export let assetCategoryNames = new Set<string>(); // 資源類別（也是參數名稱）
export let assetTree: AssetTree = { exists: false, categories: [] };
export let missingValues = new Map<string, Map<string, string>>(); // 名稱寫入別的欄位、那個欄位還沒填的卡：參數名稱 → 卡片名稱 → 欄位名稱

export function setScriptData(cards: Record<CardSectionId, Card[]>, schemas: Schemas, assets: AssetTree) {
  const byName = new Map<string, Command>();
  const prefixes = new Set<string>();
  for (const card of cards.commands) {
    const lines = linesOf(fieldOf(card, '用法'));
    const title = card.name.trim();
    if (lines.length === 0 || /\s/.test(title)) lines.unshift(title);
    const description = fieldOf(card, '說明');
    for (const line of lines) {
      const { format, desc, name, params, opts } = parseUsage(line);
      const prefix = prefixOfName(name); // 開頭符號看用法實際寫的（#speaker、@fade）
      if (!prefix || name.length <= prefix.length) continue;
      prefixes.add(prefix);
      const ownOptions = new Map<string, Choice[]>();
      const paths = new Map<string, string>();
      const refNames = [...params.flatMap((p) => (p.kind === 'ref' ? [p.name] : [])), ...opts.flatMap((o) => (o.ref ? [o.ref] : []))];
      for (const ref of refNames) {
        const field = card.fields.find((f) => f.key === ref && f.value.trim());
        if (!field) continue;
        if (isAssetPath(field.value)) paths.set(field.key, field.value.trim());
        else ownOptions.set(field.key, parseOptions(field.value));
      }
      const preview = linesOf(fieldOf(card, '預覽'));
      const cmd = byName.get(name) ?? byName.set(name, { name, usages: [], description, cardId: card.id, preview }).get(name)!;
      cmd.description ||= description;
      if (!cmd.preview.length) cmd.preview = preview;
      if (!cmd.usages.some((u) => u.format === format)) cmd.usages.push({ params, opts, format, description: desc, ownOptions, paths });
    }
  }
  commands = [...byName.values()];
  setCommandPrefixes([...prefixes]);
  paramValues = new Map();
  paramSources = new Map();
  const addSource = (param: string, text: string) => paramSources.set(param, [...(paramSources.get(param) ?? []), text]);
  const refOf = (section: CardSectionId, card: Card, field?: string): CardRef => ({
    section,
    id: card.id,
    color: sectionDef(section)?.color,
    where: `${sectionMeta(section).title}／${card.name.trim()}${field ? `的「${field}」` : ''}`,
  });
  const collect = (param: string, section: CardSectionId, valueOf: (card: Card) => string, field?: string) => {
    const list = paramValues.get(param) ?? [];
    for (const card of cards[section] ?? []) {
      const value = valueOf(card);
      if (value && !list.some((v) => v.value === value)) list.push({ value, source: `${sectionMeta(section).title}／${card.name}`, card: refOf(section, card, field) });
    }
    paramValues.set(param, list);
  };
  missingValues = new Map();
  // 名稱當參數、但寫入的是別的欄位（例如英文名）：劇本裡寫 saki，畫面上顯示「紗季」
  const collectNamed = (param: string, section: CardSectionId, field: string) => {
    const list = paramValues.get(param) ?? [];
    const missing = missingValues.get(param) ?? new Map<string, string>();
    for (const card of cards[section] ?? []) {
      const name = card.name.trim();
      const value = fieldOf(card, field);
      if (!value) {
        if (name && !missing.has(name)) missing.set(name, field);
        continue;
      }
      if (!list.some((v) => v.value === value))
        list.push({ value, source: `${sectionMeta(section).title}／${card.name}`, title: name, filter: `${value} ${name}`, card: refOf(section, card) });
    }
    paramValues.set(param, list);
    if (missing.size) missingValues.set(param, missing);
  };
  for (const section of Object.keys(schemas) as CardSectionId[]) {
    const { nameParam, nameValue, fields } = schemas[section];
    const title = sectionMeta(section).title;
    if (nameParam && nameValue) collectNamed(nameParam, section, nameValue), addSource(nameParam, `${title}的名稱（寫入「${nameValue}」）`);
    else if (nameParam) collect(nameParam, section, (card) => card.name.trim()), addSource(nameParam, `${title}的名稱`);
    for (const field of fields) if (field.param) collect(field.param, section, (card) => fieldOf(card, field.key), field.key), addSource(field.param, `${title}的「${field.key}」`);
  }
  // \名稱\：所有設定卡的名稱，加上設成指令參數的欄位內容（只有一行的）；同名的以先找到的為準
  cardRefs = new Map();
  const addRef = (name: string, ref: CardRef) => void (name && !/[\\\r\n]/.test(name) && !cardRefs.has(name) && cardRefs.set(name, ref));
  const settingSections = (Object.keys(cards) as CardSectionId[]).filter((s) => s !== COMMANDS_ID);
  for (const s of settingSections) for (const card of cards[s] ?? []) addRef(card.name.trim(), refOf(s, card));
  for (const s of settingSections)
    for (const field of schemas[s]?.fields ?? []) if (field.param) for (const card of cards[s] ?? []) addRef(fieldOf(card, field.key), refOf(s, card, field.key));
  // 資源：類別名稱就是參數名稱（資源/立繪 → [立繪]）
  for (const category of assets.categories) {
    const list = paramValues.get(category.name) ?? [];
    for (const a of category.assets) {
      if (list.some((v) => v.value === a.name)) continue;
      const where = [ASSET_DIR, ...placeTitles(a)].join('／'); // 資料夾有顯示名稱就用顯示名稱
      const title = assetScriptTitle(a);
      list.push({ value: a.name, source: where, title, filter: [...new Set([a.name, a.note, title])].filter(Boolean).join(' ') });
    }
    paramValues.set(category.name, list);
    addSource(category.name, `${ASSET_DIR}／${placeTitles({ category: category.name, folder: '' })[0]}`);
  }
  assetCategoryNames = new Set(assets.categories.map((c) => c.name));
  assetTree = assets;
  for (const c of lineCaches) c.clear();
  for (const cb of [...dataListeners]) cb();
}

// 指令資料變動的通知（Notion 式編輯器重算提示和紅線）
const dataListeners = new Set<() => void>();

// 每一行的結果記起來（key = 這一行的原文）：每打一個字只有那一行要重算；專案資料（指令卡、設定卡、資源）一換就全部清掉
//   回傳的東西大家共用，不能改它
const lineCaches: Map<string, unknown>[] = [];
const LINE_CACHE_MAX = 20000;
export function lineCache<T>(fn: (raw: string) => T): (raw: string) => T {
  const cache = new Map<string, T>();
  lineCaches.push(cache);
  return (raw) => {
    if (cache.has(raw)) return cache.get(raw)!;
    if (cache.size >= LINE_CACHE_MAX) cache.clear();
    const v = fn(raw);
    cache.set(raw, v);
    return v;
  };
}
export function onScriptDataChange(cb: () => void): () => void {
  dataListeners.add(cb);
  return () => void dataListeners.delete(cb);
}

export function usedParams(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const cmd of commands)
    for (const p of cmd.usages.flatMap((u) => u.params)) {
      if (p.kind !== 'ref') continue;
      const list = out.get(p.name) ?? out.set(p.name, []).get(p.name)!;
      if (!list.includes(cmd.name)) list.push(cmd.name);
    }
  return out;
}

export const definedParams = () => paramSources;
