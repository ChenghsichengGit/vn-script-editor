import { useSyncExternalStore } from 'react';
import { errorText } from './hooks';
import { notify } from './components/Dialog';
// 圖片：統一放在專案的「圖片/」資料夾，卡片欄位和詳細內容裡記相對路徑（例如 圖片/立繪.png）

let root: string | null = null;
export const setImageRoot = (r: string | null) => {
  root = r;
};

const EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
};

const BASE = navigator.userAgent.includes('Windows') ? 'http://vnimg.localhost/' : 'vnimg://localhost/';

// 圖片版本：外部改了圖片檔（AI 放圖、雲端同步、換掉同名檔案）就把那張圖的版本加一
//   網址後面帶 ?v=版本，網址變了畫面才會重新讀（不然讀失敗過一次、或換了同名檔案，要重開才看得到）
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i;
const versions = new Map<string, number>(); // key = 小寫、/ 分隔的絕對路徑
const failed = new Map<string, string>(); // 讀取失敗過的圖：key → 絕對路徑（切回視窗時再試一次）
let tick = 0;
const tickListeners = new Set<() => void>();
const keyOf = (abs: string) => abs.replace(/\\/g, '/').toLowerCase();

export function imageSrc(path: string): string {
  const p = path.trim();
  if (!p) return '';
  if (/^(https?:|data:|blob:)/i.test(p)) return p;
  if (!root) return '';
  const abs = /^([a-zA-Z]:)?[\\/]/.test(p) ? p : `${root.replace(/[\\/]+$/, '')}/${p}`;
  const v = (versions.get(keyOf(abs)) ?? 0) + allVersion;
  return BASE + encodeURIComponent(abs) + (v ? `?v=${v}` : '');
}

// 重新讀取（Ctrl+R）：所有圖片都重新讀一次（雲端硬碟換掉同名檔案時可能沒有變動通知）
let allVersion = 0;
export function reloadAllImages() {
  allVersion++;
  failed.clear();
  tick++;
  tickListeners.forEach((f) => f());
}

// 檔案監看通知的路徑：圖片檔的版本加一
export function bumpImages(paths: string[]) {
  let changed = false;
  for (const p of paths) {
    if (!IMAGE_EXT.test(p)) continue;
    const key = keyOf(p);
    versions.set(key, (versions.get(key) ?? 0) + 1);
    failed.delete(key);
    changed = true;
  }
  if (!changed) return;
  tick++;
  tickListeners.forEach((f) => f());
}

// <img> 讀取失敗時呼叫（傳 imageSrc 給的網址）
export function imageFailed(src: string) {
  if (!src.startsWith(BASE)) return;
  try {
    const abs = decodeURIComponent(src.slice(BASE.length).split('?')[0]);
    failed.set(keyOf(abs), abs);
  } catch {
  }
}

// 讀取失敗過的圖全部再試一次（切回編輯器視窗時；萬一雲端硬碟漏送檔案變動通知）
export const retryFailedImages = () => bumpImages([...failed.values()]);

// 圖片版本變了就重畫（用到 imageSrc 的元件呼叫）
export const useImageTick = () =>
  useSyncExternalStore(
    (f) => (tickListeners.add(f), () => void tickListeners.delete(f)),
    () => tick,
  );

export const imageFiles = (list: FileList | null | undefined): File[] => [...(list ?? [])].filter((f) => f.type in EXT);

const pad = (n: number) => String(n).padStart(2, '0');
function stamp() {
  const d = new Date();
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export async function saveImageFile(file: File): Promise<string> {
  if (!root) throw new Error('還沒有開啟專案');
  const ext = EXT[file.type] ?? 'png';
  const pasted = !file.name || /^image\.\w+$/i.test(file.name);
  const name = pasted ? `貼上-${stamp()}.${ext}` : file.name;
  return window.api.saveImage(root, name, new Uint8Array(await file.arrayBuffer()));
}

export const pickImage = (): Promise<string | null> => (root ? window.api.importImage(root) : Promise.resolve(null));

const UNUSED_MIN_AGE = 24 * 60 * 60;
export async function removeUnusedImages(root: string, texts: string[]): Promise<void> {
  let used = texts.join('\n');
  used += '\n' + used.replace(/(%[0-9A-Fa-f]{2})+/g, (m) => {
    try {
      return decodeURIComponent(m);
    } catch {
      return m;
    }
  });
  try {
    await window.api.removeUnusedImages(root, used, UNUSED_MIN_AGE);
  } catch {
  }
}

export const imageError = (e: unknown) => void notify(`圖片儲存失敗：${errorText(e)}`);
