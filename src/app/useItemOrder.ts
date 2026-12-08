// 側邊欄項目的手動排序（每個區塊、每個資料夾一份名稱清單），改了馬上寫進專案
import { useState } from 'react';
import { useLatest } from '../hooks';
import { ItemOrder, SectionId, folderOrderKey } from '../model';
import { isInFolder, parentFolder } from '../paths';
import type { ProjectStore } from '../projectFiles';

export function useItemOrder(store: () => ProjectStore | undefined, reportError: (e: unknown) => void) {
  const [order, setOrder] = useState<ItemOrder>({});
  const orderRef = useLatest(order);
  const commitOrder = (next: ItemOrder) => {
    orderRef.current = next;
    setOrder(next);
    store()?.saveOrder(next).catch(reportError);
  };
  const reorder = (section: SectionId, folder: string, names: string[]) => {
    const cur = orderRef.current;
    commitOrder({ ...cur, [section]: { ...cur[section], [folder]: names } });
  };
  // 新增的項目排在資料夾下面、所有項目的最上面
  const putFirst = (section: SectionId, folder: string, name: string) => {
    const list = (orderRef.current[section]?.[folder] ?? []).filter((n) => n !== name);
    const at = list.findIndex((n) => !n.endsWith('/'));
    list.splice(at < 0 ? list.length : at, 0, name);
    reorder(section, folder, list);
  };
  const renameInOrder = (section: SectionId, folder: string, from: string, to: string) => {
    const list = orderRef.current[section]?.[folder];
    if (list?.includes(from)) reorder(section, folder, list.map((n) => (n === from ? to : n)));
  };
  const renameFolderInOrder = (section: SectionId, oldPath: string, newPath: string) => {
    const lists = orderRef.current[section];
    if (!lists) return;
    const moved: Record<string, string[]> = Object.fromEntries(
      Object.entries(lists).map(([f, names]) => [isInFolder(f, oldPath) ? newPath + f.slice(oldPath.length) : f, names]),
    );
    const parent = parentFolder(oldPath);
    const oldKey = folderOrderKey(oldPath);
    if (moved[parent]?.includes(oldKey)) {
      moved[parent] =
        parentFolder(newPath) === parent
          ? moved[parent].map((n) => (n === oldKey ? folderOrderKey(newPath) : n))
          : moved[parent].filter((n) => n !== oldKey);
    }
    commitOrder({ ...orderRef.current, [section]: moved });
  };
  return { order, setOrder, orderRef, commitOrder, reorder, putFirst, renameInOrder, renameFolderInOrder };
}
