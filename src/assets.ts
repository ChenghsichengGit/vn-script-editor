// 資源：專案裡的「資源/」資料夾，檔案在檔案總管裡管理，這裡只負責讀出來
// 第一層資料夾是類別（立繪、道具、序列圖…），類別名稱也是指令參數的名稱：用法寫 [立繪] 就會列出立繪的名稱
// 類別下面的檔案就是資源，名稱 = 從類別開始的路徑用 _ 接起來、去掉副檔名
//   資源/立繪/桃花/常服/一般.png → 立繪_桃花_常服_一般
//   檔名開頭已經寫了後面幾層（資源/立繪/桃花/常服/桃花_常服_一般.png）就不重複接 → 立繪_桃花_常服_一般
// 每個資源另外可以有備註名稱和說明，存在專案根目錄的「資源.json」（key = 相對專案的路徑）；備註名稱只用來顯示，劇本裡存的一律是名稱
// 也可以先新增還沒有檔案的資源：只記在資源.json（key = 不含副檔名的路徑，「待補檔案」: true），之後再給檔案
import { useSyncExternalStore } from 'react';
import { folderBase, joinPath, parentFolder } from './paths';
import { compareZhNumeric } from './model';
import { notify } from './components/Dialog';
import { ASSET_DIR, ASSET_META_FILE, EMPTY_ASSETS, byName, assetName, placeRel, splitExt, cleanName, nameProblem } from './assetScan';
import type { Asset, AssetTree, AssetPlace } from './assetScan';
export * from './assetScan'; // 搬出去的部分，舊的引用照樣能用


export interface AssetInfo {
  備註?: string;
  說明?: string;
  待補檔案?: boolean; // 還沒有檔案的資源（key 是不含副檔名的路徑）
}

let root = '';
let scanned: AssetTree = EMPTY_ASSETS;
let meta: Record<string, AssetInfo> = {};
let merged: AssetTree = EMPTY_ASSETS;
let byPath = new Map<string, Asset>();
let lastWritten: string | null = null; // 最後一次自己寫出去的內容：監看通知讀回來一樣就不用重讀
let writeTimer: number | undefined;
const listeners = new Set<() => void>();
let keepForHmr = () => {}; // 開發版：狀態變了就存一份給熱更新後的新版（見檔案最後）

const metaPath = () => joinPath(root, ASSET_META_FILE);
const normPath = (p: string) => p.replace(/\\/g, '/');

// 資源.json 裡還沒有檔案的資源 → 資源/類別/資料夾…/名稱
function placeholderOf(key: string): { category: string; folder: string; label: string } | null {
  const parts = key.split('/');
  if (parts.length < 3 || parts[0] !== ASSET_DIR) return null;
  return { category: parts[1], folder: parts.slice(2, -1).join('/'), label: parts[parts.length - 1] };
}

function rebuild() {
  byPath = new Map();
  const categories = scanned.categories.map((c) => ({ ...c, folders: [...c.folders], assets: [...c.assets] }));
  for (const [key, info] of Object.entries(meta)) {
    if (!info.待補檔案) continue;
    const at = placeholderOf(key);
    if (!at) continue;
    let cat = categories.find((c) => c.name === at.category);
    if (!cat) {
      if (!scanned.exists) continue;
      cat = { name: at.category, folders: [], assets: [] };
      categories.push(cat);
      categories.sort((a, b) => byName(a.name, b.name));
    }
    const segs = at.folder.split('/').filter(Boolean);
    for (let i = 1; i <= segs.length; i++) {
      const f = segs.slice(0, i).join('/');
      if (!cat.folders.includes(f)) cat.folders.push(f), cat.folders.sort(byName);
    }
    // 同一個資料夾裡已經有同名的檔案：就是那個檔案（setScannedAssets 會把記錄搬過去）
    if (cat.assets.some((a) => a.folder === at.folder && a.label.toLowerCase() === at.label.toLowerCase())) continue;
    cat.assets.push({ name: assetName(at.category, at.folder, at.label), label: at.label, folder: at.folder, path: key, image: false, duplicate: false, category: at.category, note: '', desc: '', missing: true });
  }
  merged = {
    exists: scanned.exists,
    categories: categories.map((c) => {
      const count = new Map<string, number>();
      for (const a of c.assets) count.set(a.name, (count.get(a.name) ?? 0) + 1);
      const assets = c.assets
        .map((a) => {
          const info = meta[a.path];
          const out = { ...a, note: info?.備註?.trim() ?? '', desc: info?.說明 ?? '', duplicate: (count.get(a.name) ?? 0) > 1 };
          byPath.set(a.path, out);
          return out;
        })
        .sort((a, b) => byName(a.label, b.label) || byName(a.path, b.path));
      return { ...c, assets };
    }),
  };
  keepForHmr();
  listeners.forEach((f) => f());
}

// 還沒有檔案的資源，資料夾裡出現了同名的檔案（例如在檔案總管放進去）：備註、說明搬給那個檔案
function adoptFiles() {
  let next: Record<string, AssetInfo> | null = null;
  const moves: [string, string][] = [];
  for (const [key, info] of Object.entries(meta)) {
    if (!info.待補檔案) continue;
    const at = placeholderOf(key);
    const file = at && scanned.categories.find((c) => c.name === at.category)?.assets.find((a) => a.folder === at.folder && a.label.toLowerCase() === at.label.toLowerCase());
    if (!file) continue;
    next ??= { ...meta };
    delete next[key];
    const { 待補檔案: _, ...rest } = info;
    next[file.path] = { ...rest, ...next[file.path] };
    moves.push([key, file.path]);
  }
  if (!next) return;
  meta = next;
  scheduleWrite();
  for (const [from, to] of moves) assetMoved(from, to);
}

export function onAssetsChange(f: () => void) {
  listeners.add(f);
  return () => void listeners.delete(f);
}
export const getAssets = () => merged;
export const useAssets = () => useSyncExternalStore(onAssetsChange, getAssets);

// 換專案（root 空字串 = 關閉專案）
export function resetAssets(next: string) {
  window.clearTimeout(writeTimer);
  writeTimer = undefined;
  root = next;
  scanned = EMPTY_ASSETS;
  meta = {};
  lastWritten = null;
  rebuild();
  setOpenPath(null);
}

export function setScannedAssets(forRoot: string, tree: AssetTree) {
  if (forRoot !== root) return;
  scanned = tree;
  adoptFiles();
  rebuild();
}

function parseMeta(text: string): Record<string, AssetInfo> {
  try {
    const data = JSON.parse(text) as unknown;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    const out: Record<string, AssetInfo> = {};
    for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
      if (!v || typeof v !== 'object') continue;
      const { 備註, 說明, 待補檔案 } = v as Record<string, unknown>;
      const info: AssetInfo = {};
      if (typeof 備註 === 'string') info.備註 = 備註;
      if (typeof 說明 === 'string') info.說明 = 說明;
      if (待補檔案 === true) info.待補檔案 = true;
      out[normPath(k)] = info;
    }
    return out;
  } catch {
    return {};
  }
}

// 讀資源.json（打開專案、檔案監看說它變了的時候）；自己還有沒寫出去的修改就先不讀
export async function loadAssetMeta(forRoot: string) {
  if (forRoot !== root || writeTimer !== undefined) return;
  const path = metaPath();
  const text = (await window.api.exists(path)) ? await window.api.readText(path).catch(() => null) : '';
  if (text === null || forRoot !== root || writeTimer !== undefined || text === lastWritten) return;
  meta = text.trim() ? parseMeta(text) : {};
  adoptFiles();
  rebuild();
}

export const isAssetMetaPath = (forRoot: string, paths: string[]) => {
  const target = normPath(joinPath(forRoot, ASSET_META_FILE)).toLowerCase();
  return paths.some((p) => normPath(p).toLowerCase() === target);
};

function serialize() {
  const out: Record<string, AssetInfo> = {};
  for (const key of Object.keys(meta).sort(compareZhNumeric)) {
    const info: AssetInfo = {};
    if (meta[key].備註?.trim()) info.備註 = meta[key].備註;
    if (meta[key].說明?.trim()) info.說明 = meta[key].說明;
    if (meta[key].待補檔案) info.待補檔案 = true;
    if (Object.keys(info).length) out[key] = info;
  }
  return JSON.stringify(out, null, 2) + '\n';
}

// 修改先反映在畫面上，停一下才寫檔（打字時不會每個字寫一次）
function scheduleWrite() {
  window.clearTimeout(writeTimer);
  const forRoot = root;
  writeTimer = window.setTimeout(() => void flushAssetMeta(forRoot), 400);
}
export async function flushAssetMeta(forRoot = root) {
  if (writeTimer === undefined || forRoot !== root) return;
  window.clearTimeout(writeTimer);
  writeTimer = undefined;
  const text = serialize();
  lastWritten = text;
  keepForHmr();
  const exists = await window.api.exists(metaPath()).catch(() => false);
  if (!exists && text.trim() === '{}') return; // 沒有任何備註：不用特地建檔
  await window.api.writeText(metaPath(), text).catch((e) => notify(`無法儲存「${ASSET_META_FILE}」：${e instanceof Error ? e.message : String(e)}`));
}

export function updateAssetInfo(path: string, patch: AssetInfo) {
  meta = { ...meta, [path]: { ...meta[path], ...patch } };
  rebuild();
  scheduleWrite();
}

// 在編輯器裡改名／搬移：備註跟著搬（資料夾 = 裡面所有的檔案）
export function moveAssetInfo(from: string, to: string) {
  let changed = false;
  const next: Record<string, AssetInfo> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (k === from || k.startsWith(`${from}/`)) {
      next[to + k.slice(from.length)] = v;
      changed = true;
    } else next[k] = v;
  }
  if (!changed) return;
  meta = next;
  rebuild();
  scheduleWrite();
}

// 在編輯器裡刪除：備註一起刪掉
export function dropAssetInfo(rel: string) {
  const keys = Object.keys(meta).filter((k) => k === rel || k.startsWith(`${rel}/`));
  if (!keys.length) return;
  meta = { ...meta };
  for (const k of keys) delete meta[k];
  rebuild();
  scheduleWrite();
}

export const assetAt = (path: string) => byPath.get(path);
export const findAsset = (category: string, name: string) => merged.categories.find((c) => c.name === category)?.assets.find((a) => a.name === name);
// 詳細內容的 [[名稱]]：卡片找不到時看看是不是資源（第一個同名的）
export function assetNamed(name: string) {
  for (const c of merged.categories) {
    const hit = c.assets.find((a) => a.name === name);
    if (hit) return hit;
  }
  return undefined;
}
export const assetTitle = (a: Asset) => a.note || a.name;
// 劇本裡給人看的名稱：類別＋資料夾＋資源，都用顯示名稱，用 _ 接起來（例如 立繪_桃花_一般）
export const assetScriptTitle = (a: Asset) => [...placeTitles(a), a.note || a.label].join('_');
// 用顯示名稱找資源（category 有給 = 只找那個類別）；「立繪_桃花_一般」這種完整的寫法也算；可能不只一個
export function assetsByNote(note: string, category?: string): Asset[] {
  const n = note.trim();
  if (!n) return [];
  return merged.categories
    .filter((c) => !category || c.name === category)
    .flatMap((c) => c.assets.filter((a) => a.note === n || (a.name !== n && assetScriptTitle(a) === n)));
}

// 資料夾（含類別）的顯示名稱：也存在資源.json 的「備註」，key 是資料夾路徑（例如 資源/立繪/saki）
//   只是畫面上顯示用，寫入的名稱、指令參數都還是用資料夾原本的名字
export const folderNote = (rel: string) => meta[rel]?.備註?.trim() ?? '';
export const setFolderNote = (rel: string, note: string) => updateAssetInfo(rel, { 備註: note.trim() });
// 類別／資料夾路徑的每一段，用顯示名稱（沒設 = 原名）
export function placeTitles(place: AssetPlace): string[] {
  const segs = [place.category, ...place.folder.split('/').filter(Boolean)];
  return segs.map((s, i) => folderNote([ASSET_DIR, ...segs.slice(0, i + 1)].join('/')) || s);
}

// 圖片欄位可以連到資源：值寫成 [[資源名稱]]，顯示時才去找資源的檔案（資源換檔、搬資料夾都會跟著變）
export const linkedAssetName = (value: string) => /^\[\[([^\]\n]+)\]\]$/.exec(value.trim())?.[1].trim() ?? null;
export const assetLink = (name: string) => `[[${name}]]`;
export function imageAssetNamed(name: string) {
  const all = merged.categories.flatMap((c) => c.assets.filter((a) => a.name === name));
  return all.find((a) => a.image && !a.missing) ?? all[0];
}
// 連到的資源為什麼顯示不出來（顯示得出來 = null）
export function linkProblem(name: string) {
  const a = imageAssetNamed(name);
  if (!a) return `找不到資源：${name}`;
  if (a.missing) return `「${assetTitle(a)}」還沒有檔案`;
  if (!a.image) return `「${assetTitle(a)}」不是圖片`;
  return null;
}
// 圖片欄位實際要顯示的檔案（連到的資源找不到或還沒有檔案 = ''）
export function fieldImagePath(value: string) {
  const name = linkedAssetName(value);
  if (name === null) return value.trim();
  const a = imageAssetNamed(name);
  return a && a.image && !a.missing ? a.path : '';
}

// App 提供的動作：打開資源視窗前（關掉卡片的放大檢視）、重新讀資料夾
// prepareRenames：改名／搬移「之前」呼叫（劇本資料還是舊的，才找得到用到舊名稱的地方）；回傳的函式在搬完之後呼叫，只給成功的那些
type AssetActions = { beforeOpen: () => void; rescan: () => void; prepareRenames: (plan: RenamePlan) => (done: RenamePlan) => void };
let actions: AssetActions = { beforeOpen: () => undefined, rescan: () => undefined, prepareRenames: () => () => undefined };
export const setAssetActions = (a: AssetActions) => void ((actions = a), keepForHmr());
export const rescanAssetFolder = () => actions.rescan();

// 開著的資源編輯視窗（null = 關著）
let openPath: string | null = null;
const openListeners = new Set<() => void>();
function setOpenPath(p: string | null) {
  openPath = p;
  keepForHmr();
  openListeners.forEach((f) => f());
}
export const useOpenAsset = () =>
  useSyncExternalStore(
    (f) => (openListeners.add(f), () => void openListeners.delete(f)),
    () => openPath,
  );
export const openAsset = (path: string) => (actions.beforeOpen(), setOpenPath(path));
export const closeAsset = () => setOpenPath(null);
// 改名或搬移：開著的視窗跟著換到新路徑
export function assetMoved(from: string, to: string) {
  if (openPath && (openPath === from || openPath.startsWith(`${from}/`))) setOpenPath(to + openPath.slice(from.length));
}

// 改名／搬移後寫入名稱會變的資源：劇本、設定卡裡用到舊名稱的地方要跟著換
//   from/to = 寫入的名稱；fromLabel/toLabel = 檔名（路徑參數只寫檔名，例如 @show 桃花 一般）
//   同名（重複）的資源不算：劇本裡分不出寫的是哪一個
export interface AssetRename {
  path: string;
  from: string;
  to: string;
  fromLabel: string;
  toLabel: string;
}
// 類別資料夾改名（資源/立繪 → 資源/角色立繪）：類別名稱就是參數名稱，指令卡裡的 [立繪]、資源/立繪/… 也要換
export interface CategoryRename {
  path: string; // 改名前的類別資料夾（資源/立繪）
  from: string;
  to: string;
}
// paths：搬移的路徑本身（資源/角色/momoka → 資源/角色/Momo），設定卡裡直接寫路徑的也要換
export type PathMove = { from: string; to: string };
export type RenamePlan = { assets: AssetRename[]; categories: CategoryRename[]; paths: PathMove[] };
const inside = (path: string, rel: string) => path === rel || path.startsWith(`${rel}/`);
export function categoryRenames(moves: [string, string][]): CategoryRename[] {
  return moves.flatMap(([from, to]) => {
    const a = from.split('/');
    const b = to.split('/');
    return a.length === 2 && b.length === 2 && a[0] === ASSET_DIR && b[0] === ASSET_DIR && a[1] !== b[1] ? [{ path: from, from: a[1], to: b[1] }] : [];
  });
}
export function assetRenames(moves: [string, string][]): AssetRename[] {
  const out: AssetRename[] = [];
  for (const [from, to] of moves) {
    for (const c of merged.categories)
      for (const a of c.assets) {
        if (a.duplicate || !inside(a.path, from)) continue;
        const parts = (to + a.path.slice(from.length)).split('/');
        if (parts.length < 3 || parts[0] !== ASSET_DIR) continue;
        const file = parts[parts.length - 1];
        const name = assetName(parts[1], parts.slice(2, -1).join('/'), file);
        const label = a.missing ? file : splitExt(file)[0];
        if (name !== a.name || label !== a.label) out.push({ path: a.path, from: a.name, to: name, fromLabel: a.label, toLabel: label });
      }
  }
  return out;
}
// 搬之前呼叫：回傳的函式在搬完之後呼叫，給成功搬走的路徑（搬移前的）
export function prepareAssetMoves(moves: [string, string][]): (done: string[]) => void {
  const paths = moves.filter(([from, to]) => from !== to).map(([from, to]) => ({ from, to }));
  const plan: RenamePlan = { assets: assetRenames(moves), categories: categoryRenames(moves), paths };
  if (!plan.assets.length && !plan.categories.length && !plan.paths.length) return () => undefined;
  const finish = actions.prepareRenames(plan);
  return (done) => {
    const ok = (r: { path: string }) => done.some((d) => inside(r.path, d));
    const kept: RenamePlan = { assets: plan.assets.filter(ok), categories: plan.categories.filter(ok), paths: plan.paths.filter((p) => done.includes(p.from)) };
    if (kept.assets.length || kept.categories.length || kept.paths.length) finish(kept);
  };
}

// 打開視窗時要不要直接選取檔名欄（先給檔案、之後再取名）
let focusName: string | null = null;
export const requestAssetNameFocus = (path: string) => void (focusName = path);
export function takeAssetNameFocus(path: string) {
  if (focusName !== path) return false;
  focusName = null;
  return true;
}

// 某個位置裡有沒有同名（不看副檔名）的資源或資料夾；except = 自己（改名時）
export function stemTaken(place: AssetPlace, stem: string, except?: string) {
  const cat = merged.categories.find((c) => c.name === place.category);
  const s = stem.toLowerCase();
  if (!cat) return false;
  if (cat.assets.some((a) => a.folder === place.folder && a.path !== except && a.label.toLowerCase() === s)) return true;
  return cat.folders.some((f) => parentFolder(f) === place.folder && folderBase(f).toLowerCase() === s);
}

// 新增還沒有檔案的資源（只記在資源.json）；回傳路徑或錯誤
export function createEmptyAsset(place: AssetPlace, raw: string): { path: string } | { error: string } {
  const stem = raw.trim();
  const bad = nameProblem(stem);
  if (bad) return { error: bad };
  if (stemTaken(place, stem)) return { error: '這裡已經有同名的資源或資料夾' };
  const path = `${placeRel(place)}/${stem}`;
  meta = { ...meta, [path]: { 待補檔案: true } };
  rebuild();
  scheduleWrite();
  return { path };
}

export type AssetSource = { kind: 'path'; path: string } | { kind: 'file'; file: File };
const sourceName = (s: AssetSource) => (s.kind === 'path' ? s.path.replace(/\\/g, '/').split('/').pop() ?? '' : s.file.name);
async function writeSource(s: AssetSource, target: string) {
  if (s.kind === 'path') await window.api.copyAssetFile(s.path, target);
  else await window.api.writeAssetFile(target, new Uint8Array(await s.file.arrayBuffer()));
}

// 給檔案（還沒有檔案的資源）或更換檔案：名稱不變，副檔名跟著新檔案
export async function attachAssetFile(rel: string, source: AssetSource): Promise<string | null> {
  const asset = byPath.get(rel);
  if (!asset) return '找不到這個資源';
  const ext = splitExt(sourceName(source))[1].toLowerCase();
  const dir = parentFolder(rel);
  const target = `${dir}/${asset.label}${ext}`;
  const abs = (p: string) => joinPath(root, ...p.split('/'));
  try {
    if (asset.missing) {
      if (await window.api.exists(abs(target))) return `「${asset.label}${ext}」已經存在`;
      await writeSource(source, abs(target));
    } else {
      // 先寫到暫存檔（. 開頭不會列出來），成功才換掉舊檔
      const temp = `${dir}/.替換中-${Date.now()}${ext}`;
      await writeSource(source, abs(temp));
      await window.api.remove(abs(rel), { recursive: false });
      if (target.toLowerCase() !== rel.toLowerCase() && (await window.api.exists(abs(target)))) await window.api.remove(abs(target), { recursive: false });
      await window.api.rename(abs(temp), abs(target));
    }
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  const info = meta[rel];
  if (info || target !== rel) {
    const next = { ...meta };
    delete next[rel];
    if (info) {
      const { 待補檔案: _, ...rest } = info;
      next[target] = rest;
    }
    meta = next;
    rebuild();
    scheduleWrite();
  }
  if (target !== rel) assetMoved(rel, target);
  rescanAssetFolder();
  return null;
}

// 先給檔案、之後再取名：用原本的檔名加入（重複就加 (2)），回傳加入後的路徑
export async function addAssetFiles(place: AssetPlace, sources: AssetSource[]): Promise<{ added: string[]; errors: string[] }> {
  const added: string[] = [];
  const errors: string[] = [];
  const used = new Set<string>();
  for (const s of sources) {
    const [rawStem, rawExt] = splitExt(sourceName(s));
    const stem0 = cleanName(rawStem) || '未命名';
    let stem = stem0;
    for (let i = 2; stemTaken(place, stem) || used.has(stem.toLowerCase()); i++) stem = `${stem0} (${i})`;
    used.add(stem.toLowerCase());
    const path = `${placeRel(place)}/${stem}${rawExt.toLowerCase()}`;
    try {
      await writeSource(s, joinPath(root, ...path.split('/')));
      added.push(path);
    } catch (e) {
      errors.push(`${sourceName(s)}：${e instanceof Error ? e.message : String(e)}`);
    }
  }
  rescanAssetFolder();
  return { added, errors };
}

// 刪除資源：有檔案就刪檔，備註一起刪
export const confirmDetach = (file: string) =>
  `要拿掉「${file}」嗎？\n檔案會直接從硬碟刪除，無法復原；資源會留著（變成「還沒有檔案」），顯示名稱和寫入的名稱都不變。`;
// 拿掉檔案：檔案從硬碟刪掉，資源留著變回「還沒有檔案」（顯示名稱、說明、寫入的名稱都不變）
export async function detachAssetFile(rel: string): Promise<string | null> {
  const asset = byPath.get(rel);
  if (!asset || asset.missing) return '這個資源沒有檔案';
  const key = `${parentFolder(rel)}/${asset.label}`;
  try {
    await window.api.remove(joinPath(root, ...rel.split('/')), { recursive: false });
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  // 掃描結果先拿掉這個檔案（不然重新掃描前會被當成「資料夾裡出現了檔案」又接回去）
  scanned = { ...scanned, categories: scanned.categories.map((c) => ({ ...c, assets: c.assets.filter((a) => a.path !== rel) })) };
  const next = { ...meta };
  const info = next[rel];
  delete next[rel];
  next[key] = { ...info, 待補檔案: true };
  meta = next;
  rebuild();
  scheduleWrite();
  assetMoved(rel, key);
  rescanAssetFolder();
  return null;
}

export async function removeAsset(rel: string) {
  if (!byPath.get(rel)?.missing) await window.api.remove(joinPath(root, ...rel.split('/')), { recursive: true });
  dropAssetInfo(rel);
}

// 改名（只改檔名，副檔名不變；name 含副檔名）：檢查、備註跟著搬、通知分頁
export async function renameAsset(rel: string, name: string): Promise<string | null> {
  const bad = nameProblem(name);
  if (bad) return bad;
  const base = folderBase(rel);
  if (name === base) return null;
  const target = `${parentFolder(rel)}/${name}`;
  const abs = (p: string) => joinPath(root, ...p.split('/'));
  const asset = byPath.get(rel);
  if (asset) {
    const place = { category: asset.category, folder: asset.folder };
    if (stemTaken(place, asset.missing ? name : splitExt(name)[0], rel)) return '這裡已經有同名的資源或資料夾';
  }
  if (asset?.missing) {
    // 還沒有檔案：只改資源.json 裡的記錄
    const follow = prepareAssetMoves([[rel, target]]);
    moveAssetInfo(rel, target);
    assetMoved(rel, target);
    follow([rel]);
    return null;
  }
  if (name.toLowerCase() !== base.toLowerCase() && (await window.api.exists(abs(target)))) return '已經有同名的檔案或資料夾';
  const follow = prepareAssetMoves([[rel, target]]);
  try {
    await window.api.rename(abs(rel), abs(target));
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  moveAssetInfo(rel, target);
  assetMoved(rel, target);
  rescanAssetFolder();
  follow([rel]);
  return null;
}

// 開發時改了這個檔案（熱更新）：讀過的資源、備註、開著的視窗留著，不然畫面會以為沒有資源
//   這個檔案的更新是由引用它的元件接手（App 等），舊版的 dispose 不一定會被呼叫，
//   所以狀態一變就存一份到 hot.data（新舊版共用同一個物件），新版載入時直接拿來用
if (import.meta.hot?.data) {
  const hot = import.meta.hot; // 自動測試（vitest）裡 hot 存在但沒有 data，不接手
  const saved = hot.data.assets as
    | { root: string; scanned: AssetTree; meta: Record<string, AssetInfo>; lastWritten: string | null; openPath: string | null; actions: AssetActions }
    | undefined;
  keepForHmr = () => void (hot.data.assets = { root, scanned, meta, lastWritten, openPath, actions });
  if (saved) {
    ({ root, scanned, meta, lastWritten, openPath, actions } = saved);
    rebuild();
  }
  hot.dispose(() => void flushAssetMeta());
}
