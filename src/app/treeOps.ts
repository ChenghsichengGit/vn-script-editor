// 側邊欄的檔案、設定卡、資料夾操作：新增、改名、刪除、搬移（連帶改排序、本場、記憶來源、[[連結]]、子卡片資料夾）
//   每次畫面更新時重新建立（跟原本寫在 App 裡一樣，拿到的都是這一輪的狀態）
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { MoveItem, folderKey, remapFolderKeys } from '../components/SectionPanel';
import { ask, notify } from '../components/Dialog';
import { errorText } from '../hooks';
import { Card, CardOps, CardSectionId, Scenes, Schemas, SectionId, applySchema, cardTabId } from '../model';
import { renameCardLinks } from '../cardLinks';
import { remapMemories, scriptPath } from '../memories';
import { remapScenePaths, renameInScenes } from '../scene';
import {
  ProjectStore,
  findChildFolder,
  folderBase,
  isInFolder,
  joinFolder,
  parentFolder,
  sanitizeName,
  validateName,
  withScriptExt,
} from '../projectFiles';

export const fileKey = (id: string) => `file:${id}`;

export interface FileOps {
  add: (folder: string, name: string) => string | null;
  rename: (id: string, name: string) => string | null;
  remove: (id: string) => void;
}

export interface FolderOps {
  create: (section: SectionId, parent: string, name: string) => Promise<string | null>;
  rename: (section: SectionId, folder: string, name: string) => Promise<string | null>;
  remove: (section: SectionId, folder: string) => Promise<void>;
}

type Files = Record<string, { name: string; folder: string }>;
type Set_<T> = Dispatch<SetStateAction<T>>;

export interface TreeCtx {
  project: { store: ProjectStore } | null;
  latest: MutableRefObject<{ project: { store: ProjectStore } | null }>; // 非同步做到一半時拿最新的專案
  files: Files;
  folders: Record<SectionId, string[]>;
  cards: Record<CardSectionId, Card[]>;
  schemas: Schemas;
  dirty: Set<string>;
  setFiles: Set_<Files>;
  setContents: Set_<Record<string, string>>;
  setFolders: Set_<Record<SectionId, string[]>>;
  setCards: Set_<Record<CardSectionId, Card[]>>;
  setDirty: Set_<Set<string>>;
  setCollapsed: Set_<Set<string>>;
  markDirty: (key: string) => void;
  unmarkDirty: (key: string) => void;
  openTab: (id: string) => void;
  closeTabs: (ids: string[]) => void;
  flushRef: MutableRefObject<(only?: string[]) => Promise<string | null>>;
  reportError: (e: unknown) => void;
  putFirst: (section: SectionId, folder: string, name: string) => void;
  renameInOrder: (section: SectionId, folder: string, from: string, to: string) => void;
  renameFolderInOrder: (section: SectionId, oldPath: string, newPath: string) => void;
  scenesRef: MutableRefObject<Scenes>;
  commitScenes: (next: Scenes) => void;
}

export function createTreeOps(ctx: TreeCtx) {
  const { project, latest, files, folders, cards, schemas, dirty } = ctx;
  const { setFiles, setContents, setFolders, setCards, setDirty, setCollapsed, markDirty, unmarkDirty, openTab, closeTabs, flushRef, reportError } = ctx;
  const { putFirst, renameInOrder, renameFolderInOrder, scenesRef, commitScenes } = ctx;
  const takenNames = (section: SectionId, folder: string, except: { id?: string; folder?: string } = {}) => {
    const taken = new Set<string>();
    for (const f of folders[section]) {
      if (parentFolder(f) === folder && f !== except.folder) taken.add(folderBase(f).toLowerCase());
    }
    if (section === 'files') {
      for (const [id, f] of Object.entries(files)) {
        if (f.folder === folder && id !== except.id) taken.add(f.name.toLowerCase());
      }
    } else {
      for (const c of cards[section]) {
        if ((c.folder ?? '') === folder && c.id !== except.id) taken.add((sanitizeName(c.name) + '.md').toLowerCase());
      }
    }
    return taken;
  };
  const nameError = (
    section: SectionId,
    folder: string,
    raw: string,
    candidate: string,
    dupMessage: string,
    except?: { id?: string; folder?: string },
  ) => validateName(raw) ?? (takenNames(section, folder, except).has(candidate.toLowerCase()) ? dupMessage : null);
  const cardNameError = (section: CardSectionId, folder: string, name: string, id?: string) => {
    if (name === '') return '請輸入名稱';
    return takenNames(section, folder, { id }).has((sanitizeName(name) + '.md').toLowerCase()) ? '已經有同名的項目' : null;
  };
  const findCard = (section: CardSectionId, id: string) => cards[section].find((c) => c.id === id);
  const remapAllMemories = (change: Parameters<typeof remapMemories>[1]) =>
    setCards((all) => {
      const r = remapMemories(all, change);
      for (const c of r.changed) markDirty(cardTabId(c.section, c.id));
      return r.changed.length ? r.cards : all;
    });
  // 卡片改名：所有卡片詳細內容裡的 [[舊名]] 跟著改
  const renameLinksInDetails = (from: string, to: string) =>
    setCards((all) => {
      let changed = false;
      const next = { ...all };
      for (const section of Object.keys(all) as CardSectionId[]) {
        next[section] = all[section].map((c) => {
          const detail = renameCardLinks(c.detail, from, to);
          // 欄位裡的 [[舊名]] 也換（卡片欄位、文字裡寫的連結）
          const fields = c.fields.map((f) => {
            const value = renameCardLinks(f.value, from, to);
            return value === f.value ? f : { ...f, value };
          });
          if (detail === c.detail && fields.every((f, i) => f === c.fields[i])) return c;
          changed = true;
          markDirty(cardTabId(section, c.id));
          return { ...c, detail, fields };
        });
      }
      return changed ? next : all;
    });
  const remapSources = (from: string, to: string, isFolder: boolean) => {
    commitScenes(remapScenePaths(scenesRef.current, from, to, isFolder));
    remapSourcesInMemories(from, to, isFolder);
  };
  const remapSourcesInMemories = (from: string, to: string, isFolder: boolean) =>
    remapAllMemories((m) => {
      if (m.source === from && !isFolder) return { ...m, source: to };
      if (isFolder && isInFolder(m.source, from)) return { ...m, source: to + m.source.slice(from.length) };
      return m;
    });
  const cardOps: CardOps = {
    open: (section, id) => openTab(cardTabId(section, id)),
    add: (section, folder, rawName) => {
      const name = rawName.trim();
      const err = cardNameError(section, folder, name);
      if (err) return err;
      const card: Card = { id: Date.now().toString(36), name, fields: applySchema([], schemas[section].fields), detail: '', folder };
      setCards((all) => ({ ...all, [section]: [...all[section], card] }));
      putFirst(section, folder, name);
      markDirty(cardTabId(section, card.id));
      openTab(cardTabId(section, card.id));
      return null;
    },
    rename: (section, id, rawName) => {
      const card = findCard(section, id);
      const name = rawName.trim();
      if (!card || name === card.name) return null;
      const err = cardNameError(section, card.folder ?? '', name, id);
      if (err) return err;
      const kids = findChildFolder(folders[section], card);
      const kidsTo = joinFolder(card.folder ?? '', sanitizeName(name));
      if (kids && kidsTo.toLowerCase() !== kids.toLowerCase() && folders[section].some((f) => f.toLowerCase() === kidsTo.toLowerCase())) {
        return '已經有同名的資料夾，子卡片放不過去';
      }
      cardOps.update(section, id, { name });
      // 子卡片資料夾馬上跟著改名（排在之後的存檔前面，存檔時就不會再改一次）
      if (kids && kidsTo !== kids) {
        project?.store
          .renameFolder(section, kids, folderBase(kidsTo))
          .then((rel) => followKidsFolder(section, kids, rel))
          .catch((e) => showFolderError('子卡片資料夾改名', e));
      }
      renameInOrder(section, card.folder ?? '', card.name, name);
      const stillUsed = Object.values(cards).some((list) => list.some((c) => c.id !== id && c.name === card.name));
      if (!stillUsed) {
        remapAllMemories((m) => (m.target === card.name ? { ...m, target: name } : m));
        commitScenes(renameInScenes(scenesRef.current, card.name, name));
        renameLinksInDetails(card.name, name);
      }
      return null;
    },
    update: (section, id, patch) => {
      setCards((all) => ({ ...all, [section]: all[section].map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
      markDirty(cardTabId(section, id));
    },
    remove: async (section, id) => {
      const card = findCard(section, id);
      const kids = card && findChildFolder(folders[section], card);
      const hasKids = !!kids && (cards[section].some((c) => c.id !== id && isInFolder(c.folder ?? '', kids)) || folders[section].some((f) => f !== kids && isInFolder(f, kids)));
      // 有子卡片：保留子卡片（移到上一層）／一起刪／取消（什麼都不做）
      const choice = !hasKids
        ? 'none'
        : await ask({
            title: '刪除設定卡',
            message: `「${card!.name}」底下還有子卡片。`,
            buttons: [
              { label: '保留子卡片', detail: '子卡片移到上一層，只刪這張卡', value: 'lift' as const, primary: true },
              { label: '連子卡片一起刪除', detail: '這張卡和底下所有子卡片都刪掉', value: 'all' as const, danger: true },
              { label: '取消', value: 'cancel' as const },
            ],
            cancel: 'cancel' as const,
          });
      if (choice === 'cancel') return;
      const withKids = choice === 'all';
      setCards((all) => ({ ...all, [section]: all[section].filter((c) => c.id !== id) }));
      unmarkDirty(cardTabId(section, id));
      project?.store.deleteCard(section, id).catch(reportError);
      closeTabs([cardTabId(section, id)]);
      if (!kids) return;
      if (withKids || !hasKids) void folderOps.remove(section, kids); // 空的子卡片資料夾也一起清掉
      else void liftKids(section, kids);
    },
  };
  const followKidsFolder = (section: SectionId, oldPath: string, newPath: string) => {
    remapFolder(section, oldPath, newPath);
    setCollapsed((c) => remapFolderKeys(c, section, oldPath, newPath));
  };
  const remapFolder = (section: SectionId, oldPath: string, newPath: string) => {
    const remap = (p: string) => (isInFolder(p, oldPath) ? newPath + p.slice(oldPath.length) : p);
    setFolders((f) => ({ ...f, [section]: f[section].map(remap) }));
    renameFolderInOrder(section, oldPath, newPath);
    if (section !== 'files') return setCards((all) => ({ ...all, [section]: all[section].map((c) => ({ ...c, folder: remap(c.folder ?? '') })) }));
    setFiles((all) => Object.fromEntries(Object.entries(all).map(([id, f]) => [id, { ...f, folder: remap(f.folder) }])));
    remapSources(oldPath, newPath, true);
  };
  const fileOps: FileOps = {
    add: (folder, rawName) => {
      const typed = rawName.trim();
      const name = withScriptExt(typed);
      const err = nameError('files', folder, typed, name, '已經有同名的檔案');
      if (err) return err;
      const id = Date.now().toString(36);
      setFiles((all) => ({ ...all, [id]: { name, folder } }));
      setContents((c) => ({ ...c, [id]: '' }));
      putFirst('files', folder, name);
      markDirty(fileKey(id));
      openTab(id);
      return null;
    },
    rename: (id, rawName) => {
      const file = files[id];
      const typed = rawName.trim();
      if (!file) return null;
      const name = withScriptExt(typed);
      if (name === file.name) return null;
      const err = nameError('files', file.folder, typed, name, '已經有同名的檔案', { id });
      if (err) return err;
      setFiles((all) => ({ ...all, [id]: { ...all[id], name } }));
      markDirty(fileKey(id));
      renameInOrder('files', file.folder, file.name, name);
      remapSources(scriptPath(file), scriptPath({ ...file, name }), false);
      return null;
    },
    remove: (id) => {
      setFiles((all) => Object.fromEntries(Object.entries(all).filter(([fileId]) => fileId !== id)));
      setContents((c) => Object.fromEntries(Object.entries(c).filter(([fileId]) => fileId !== id)));
      unmarkDirty(fileKey(id));
      project?.store.deleteFile(id).catch(reportError);
      closeTabs([id]);
    },
  };
  const showFolderError = (action: string, e: unknown) =>
    void notify(`${action}失敗：${errorText(e)}`);
  const folderOps: FolderOps = {
    create: async (section, parent, rawName) => {
      const name = rawName.trim();
      const err = nameError(section, parent, name, name, '已經有同名的項目');
      if (err) return err;
      try {
        const rel = await latest.current.project!.store.createFolder(section, parent, name);
        setFolders((f) => ({ ...f, [section]: [...f[section], rel] }));
      } catch (e) {
        showFolderError('新增資料夾', e);
      }
      return null;
    },
    rename: async (section, folder, rawName) => {
      const name = rawName.trim();
      if (name === folderBase(folder)) return null;
      const err = nameError(section, parentFolder(folder), name, name, '已經有同名的項目', { folder });
      if (err) return err;
      await flushRef.current();
      try {
        remapFolder(section, folder, await latest.current.project!.store.renameFolder(section, folder, name));
      } catch (e) {
        showFolderError('重新命名資料夾', e);
      }
      return null;
    },
    remove: async (section, folder) => {
      const inside =
        section === 'files'
          ? Object.keys(files).filter((id) => isInFolder(files[id].folder, folder))
          : cards[section].filter((c) => isInFolder(c.folder ?? '', folder)).map((c) => c.id);
      const keys = inside.map((id) => (section === 'files' ? fileKey(id) : cardTabId(section, id)));
      const tabIds = inside.map((id) => (section === 'files' ? id : cardTabId(section, id)));
      const wasDirty = keys.filter((k) => dirty.has(k));
      setDirty((d) => new Set([...d].filter((k) => !keys.includes(k))));
      try {
        await latest.current.project!.store.deleteFolder(section, folder);
      } catch (e) {
        setDirty((d) => new Set([...d, ...wasDirty]));
        showFolderError('刪除資料夾', e);
        return;
      }
      setFolders((f) => ({ ...f, [section]: f[section].filter((p) => !isInFolder(p, folder)) }));
      if (section === 'files') {
        const gone = new Set(inside);
        setFiles((all) => Object.fromEntries(Object.entries(all).filter(([id]) => !gone.has(id))));
        setContents((c) => Object.fromEntries(Object.entries(c).filter(([id]) => !gone.has(id))));
      } else {
        setCards((all) => ({ ...all, [section]: all[section].filter((c) => !inside.includes(c.id)) }));
      }
      closeTabs(tabIds);
    },
  };
  // 刪掉父卡片但保留子卡片：裡面的卡和資料夾搬到上一層，全部搬完才刪掉空資料夾
  const liftKids = async (section: CardSectionId, kids: string) => {
    const store = latest.current.project?.store;
    if (!store) return;
    const to = parentFolder(kids);
    const failed: string[] = [];
    const moved = new Set<string>();
    for (const c of cards[section].filter((c) => (c.folder ?? '') === kids)) {
      try {
        await store.moveCard(section, c.id, to);
        moved.add(c.id);
      } catch {
        failed.push(c.name);
      }
    }
    setCards((all) => ({ ...all, [section]: all[section].map((c) => (moved.has(c.id) ? { ...c, folder: to } : c)) }));
    for (const sub of folders[section].filter((f) => parentFolder(f) === kids)) {
      try {
        followKidsFolder(section, sub, await store.moveFolder(section, sub, to));
      } catch {
        failed.push(folderBase(sub));
      }
    }
    if (failed.length) return void notify(`上一層已經有同名的項目，這些留在資料夾「${folderBase(kids)}」裡：${failed.join('、')}`);
    try {
      await store.removeEmptyFolder(section, kids);
      setFolders((f) => ({ ...f, [section]: f[section].filter((p) => p !== kids) }));
    } catch {
      // 資料夾裡還有不是卡片的檔案：留著
    }
  };
  const moveItem = async (section: SectionId, item: MoveItem, toFolder: string) => {
    const store = latest.current.project?.store;
    if (!store) return;
    let from: string;
    let name: string;
    if (item.kind === 'folder') {
      if (isInFolder(toFolder, item.folder)) return void notify('不能把資料夾移到它自己或它的子資料夾裡');
      from = parentFolder(item.folder);
      name = folderBase(item.folder);
    } else if (item.kind === 'file') {
      const f = files[item.id];
      if (!f) return;
      from = f.folder;
      name = f.name;
    } else {
      const c = findCard(section as CardSectionId, item.id);
      if (!c) return;
      from = c.folder ?? '';
      name = sanitizeName(c.name) + '.md';
    }
    if (from === toFolder) return; // 已經在那裡
    if (takenNames(section, toFolder).has(name.toLowerCase())) return void notify('目標資料夾裡已經有同名的項目');
    const movingCard = item.kind === 'card' ? findCard(section as CardSectionId, item.id) : undefined;
    const kids = movingCard ? findChildFolder(folders[section], movingCard) : null; // 卡片有子卡片：資料夾一起搬
    if (kids && isInFolder(toFolder.toLowerCase(), kids.toLowerCase())) return void notify('不能把卡片放進它自己的子卡片裡');
    if (kids && takenNames(section, toFolder).has(folderBase(kids).toLowerCase())) return void notify('目標資料夾裡已經有同名的資料夾，子卡片放不過去');
    await flushRef.current();
    try {
      // 拖到一張還沒有子卡片的卡上：先建出它的子卡片資料夾
      if (toFolder && !folders[section].includes(toFolder)) {
        const rel = await store.createFolder(section, parentFolder(toFolder), folderBase(toFolder));
        setFolders((f) => ({ ...f, [section]: [...f[section], rel] }));
      }
      if (item.kind === 'file') {
        await store.moveFile(item.id, toFolder);
        setFiles((all) => ({ ...all, [item.id]: { ...all[item.id], folder: toFolder } }));
        remapSources(scriptPath(files[item.id]), scriptPath({ ...files[item.id], folder: toFolder }), false);
      } else if (item.kind === 'card') {
        await store.moveCard(section as CardSectionId, item.id, toFolder);
        setCards((all) => ({ ...all, [section]: all[section as CardSectionId].map((c) => (c.id === item.id ? { ...c, folder: toFolder } : c)) }));
        if (kids) followKidsFolder(section, kids, await store.moveFolder(section, kids, toFolder));
      } else {
        const newRel = await store.moveFolder(section, item.folder, toFolder);
        remapFolder(section, item.folder, newRel);
        setCollapsed((c) => remapFolderKeys(c, section, item.folder, newRel));
      }
      const targetKey = folderKey(section, toFolder);
      setCollapsed((c) => (c.has(targetKey) ? new Set([...c].filter((k) => k !== targetKey)) : c));
    } catch (e) {
      showFolderError('移動', e);
    }
  };
  return { cardOps, fileOps, folderOps, moveItem, findCard, takenNames, followKidsFolder, remapAllMemories };
}
