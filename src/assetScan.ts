// 資源資料夾的讀取與命名規則（不碰目前專案的狀態）：掃「資源/」、資源名稱、檔名檢查
import { folderBase, joinPath, parentFolder } from './paths';
import { compareZhNumeric } from './model';

export const ASSET_DIR = '資源';
export const ASSET_META_FILE = '資源.json';
export const ASSET_DRAG_TYPE = 'application/x-vn-asset'; // 從資源樹拖曳：內容是 JSON 陣列（相對專案的路徑）
export const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif']);
export const MAX_DEPTH = 12; // 資料夾最多往下讀幾層（避免捷徑繞圈）

export interface Asset {
  name: string; // 指令裡用的名稱，例如 立繪_桃花_常服_一般
  label: string; // 樹狀清單上顯示的短名稱（檔名去掉副檔名），例如 一般
  folder: string; // 類別裡的子資料夾（/ 分隔，類別本身 = 空字串），例如 桃花/常服
  path: string; // 相對專案資料夾的路徑，例如 資源/立繪/桃花/常服/一般.png
  image: boolean;
  duplicate: boolean; // 同一個類別裡有別的檔案算出同一個名稱
  category: string;
  note: string; // 備註名稱（資源.json；沒有 = 空字串）
  desc: string; // 說明（資源.json）
  missing: boolean; // 還沒有檔案（只登記在資源.json；path 沒有副檔名）
}

export interface AssetCategory {
  name: string; // 類別名稱 = 參數名稱
  folders: string[]; // 所有子資料夾（/ 分隔）
  assets: Asset[];
}

export interface AssetTree {
  exists: boolean; // 專案裡有沒有「資源/」資料夾
  categories: AssetCategory[];
}

export const EMPTY_ASSETS: AssetTree = { exists: false, categories: [] };

export const byName = compareZhNumeric;
export const skipped = (name: string) => name.startsWith('.') || name.startsWith('~$') || /^(thumbs\.db|desktop\.ini)$/i.test(name);

// 寫入的名稱：類別＋資料夾＋檔名，用 _ 接起來（例如 立繪/momoka/一般.png → 立繪_momoka_一般）
//   檔名開頭已經寫了後面幾層（例如 momoka_一般.png）就不重複接
export function assetName(category: string, folder: string, file: string): string {
  const dot = file.lastIndexOf('.');
  const base = dot > 0 ? file.slice(0, dot) : file;
  const segs = [category, ...folder.split('/')].filter(Boolean);
  for (let k = 0; k < segs.length; k++) {
    const tail = segs.slice(k).join('_');
    if (base === tail || base.startsWith(`${tail}_`)) return [...segs.slice(0, k), base].join('_');
  }
  return [...segs, base].join('_');
}

export async function scanCategory(root: string, category: string): Promise<AssetCategory> {
  const folders: string[] = [];
  const assets: Asset[] = [];
  const walk = async (folder: string, depth: number) => {
    const rel = [ASSET_DIR, category, ...folder.split('/').filter(Boolean)];
    let entries: DirEntry[];
    try {
      entries = await window.api.listDir(joinPath(root, ...rel));
    } catch {
      return;
    }
    for (const e of entries) {
      if (skipped(e.name)) continue;
      if (e.kind === 'directory') {
        if (depth >= MAX_DEPTH) continue;
        const sub = folder ? `${folder}/${e.name}` : e.name;
        folders.push(sub);
        await walk(sub, depth + 1);
      } else {
        const dot = e.name.lastIndexOf('.');
        const ext = dot > 0 ? e.name.slice(dot + 1).toLowerCase() : '';
        assets.push({
          name: assetName(category, folder, e.name),
          label: dot > 0 ? e.name.slice(0, dot) : e.name,
          folder,
          path: [...rel, e.name].join('/'),
          image: IMAGE_EXTS.has(ext),
          duplicate: false,
          category,
          note: '',
          desc: '',
          missing: false,
        });
      }
    }
  };
  await walk('', 0);
  const count = new Map<string, number>();
  for (const a of assets) count.set(a.name, (count.get(a.name) ?? 0) + 1);
  for (const a of assets) a.duplicate = (count.get(a.name) ?? 0) > 1;
  folders.sort(byName);
  assets.sort((a, b) => byName(a.label, b.label) || byName(a.path, b.path));
  return { name: category, folders, assets };
}

export async function scanAssets(root: string): Promise<AssetTree> {
  const dir = joinPath(root, ASSET_DIR);
  if (!(await window.api.exists(dir))) return EMPTY_ASSETS;
  let entries: DirEntry[];
  try {
    entries = await window.api.listDir(dir);
  } catch {
    return EMPTY_ASSETS;
  }
  const names = entries.filter((e) => e.kind === 'directory' && !skipped(e.name)).map((e) => e.name).sort(byName);
  return { exists: true, categories: await Promise.all(names.map((n) => scanCategory(root, n))) };
}

// 位置：某個類別裡的某個資料夾（folder 空字串 = 類別本身）
export interface AssetPlace {
  category: string;
  folder: string;
}
export const placeRel = (p: AssetPlace) => [ASSET_DIR, p.category, ...p.folder.split('/').filter(Boolean)].join('/');

// 檔名拆成主檔名和副檔名（副檔名含點；沒有 = 空字串）
export function splitExt(file: string): [string, string] {
  const dot = file.lastIndexOf('.');
  return dot > 0 ? [file.slice(0, dot), file.slice(dot)] : [file, ''];
}

// 整理成可以用的檔名：去掉 Windows 不允許的字元、前後空白、結尾的點
export const cleanName = (name: string) => name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().replace(/\.+$/, '');

// 名稱不能用時回傳原因
export function nameProblem(name: string): string | null {
  const n = name.trim();
  if (!n) return '名稱不能是空的';
  if (/[\\/:*?"<>|\u0000-\u001f]/.test(n)) return '名稱不能有 \\ / : * ? " < > |';
  if (/\.$/.test(n)) return '名稱不能用「.」結尾';
  return null;
}

// 某個位置裡已經有的名稱（檔案和子資料夾，小寫）：新增、加入、搬移時檢查重複
export function namesIn(tree: AssetTree, place: AssetPlace): Set<string> {
  const cat = tree.categories.find((c) => c.name === place.category);
  const out = new Set<string>();
  if (!cat) return out;
  for (const a of cat.assets) if (a.folder === place.folder) out.add(folderBase(a.path).toLowerCase());
  for (const f of cat.folders) {
    if (parentFolder(f) === place.folder) out.add(folderBase(f).toLowerCase());
  }
  return out;
}

// 檔案監看通知的路徑裡有沒有「資源/」底下的（有才需要重新讀）
export function touchesAssets(root: string, paths: string[]): boolean {
  const base = `${root.replace(/\\/g, '/').replace(/\/+$/, '')}/${ASSET_DIR}`.toLowerCase();
  return paths.some((p) => {
    const q = p.replace(/\\/g, '/').toLowerCase();
    return q === base || q.startsWith(`${base}/`);
  });
}

// ───── 目前專案的資源（App 讀資料夾、讀資源.json 後放進來，編輯器、側邊欄、補全都從這裡拿） ─────
