// 路徑和資料夾名稱的小工具（不碰硬碟）
//   專案裡的路徑一律用 /；硬碟路徑（joinPath、baseName）也認 \

// 硬碟路徑：接起來（base 結尾的斜線去掉）
export function joinPath(base: string, ...parts: string[]): string {
  return [base.replace(/[\\/]+$/, ''), ...parts].join('/');
}

// 硬碟路徑的最後一段（結尾的斜線不算）
export function baseName(p: string): string {
  const trimmed = p.replace(/[\\/]+$/, '');
  return trimmed.slice(Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\')) + 1) || trimmed;
}

// 專案裡的路徑（a/b/c）：上一層（a/b；最上層 = ''）、最後一段（c）
export const parentFolder = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
export const folderBase = (path: string) => path.slice(path.lastIndexOf('/') + 1);
export const joinFolder = (parent: string, name: string) => (parent ? `${parent}/${name}` : name);
// folder 是 ancestor 本身或在它裡面
export const isInFolder = (folder: string, ancestor: string) => folder === ancestor || folder.startsWith(ancestor + '/');
