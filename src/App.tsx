import { useEffect, useMemo, useRef, useState } from 'react';
import ActivityBar from './components/ActivityBar';
import Sidebar from './components/Sidebar';
import FloatLayer from './components/FloatLayer';
import { MoveItem, folderKey, remapFolderKeys } from './components/SectionPanel';
import EditorDock, { EditorDockHandle } from './components/EditorDock';
import StatusBar from './components/StatusBar';
import WelcomeScreen from './components/WelcomeScreen';
import SettingsDialog from './components/SettingsDialog';
import { DEFAULT_UI_FONT, getSettings, textPx, updateSettings, useSettings, withFallback } from './settings';
import { ensureFont } from './fonts';
import {
  Card,
  CardOps,
  CardSectionId,
  ItemOrder,
  Scenes,
  SchemaEdit,
  FieldRemoval,
  Schemas,
  SectionId,
  applySchema,
  cardTabId,
  defaultSchema,
  defaultSchemas,
  parseCardTab,
  folderOrderKey,
  perSection,
  SAVE_ALL_EVENT,
} from './model';
import SchemaDialog from './components/SchemaDialog';
import CloseDialog from './components/CloseDialog';
import UpdateDialog from './components/UpdateDialog';
import HelpDialog, { HelpTopic } from './components/HelpDialog';
import Tooltip from './components/Tooltip';
import ImageViewerHost from './components/ImageViewer';
import AssetViewerHost from './components/AssetViewer';
import AssetEditorHost from './components/AssetEditor';
import MemoryViewerHost, { closeCardViewer, openCardViewer } from './components/MemoryViewer';
import { renameCardLinks, setLinkCards, setLinkOpener } from './cardLinks';
import RubyPromptHost from './components/RubyPrompt';
import Icon, { fileIcon } from './components/Icon';
import QuickPick, { QuickPickItem } from './components/QuickPick';
import ProblemsPanel, { ProblemGroup } from './components/ProblemsPanel';
import BottomPanel, { PanelTab } from './components/BottomPanel';
import SearchPanel, { SearchState, emptySearch } from './components/SearchPanel';
import { SearchGroup, SearchHit, SearchMatch, SearchTarget, replaceAllInText, replaceOneInText } from './projectSearch';
import { playEdit } from './aiPlayback';
import { waitForPlayback } from './components/VnsPlayback';
import monaco from './monaco';
import type { DiskChanges } from './projectFiles';
import { dragWith, errorText, useKeys, useLatest, writeJSON } from './hooks';
import { AI_GUIDE_NAME, buildAiGuide } from './aiGuide';
import { buildProjectExport, exportFileName, scriptOrder } from './exportProject';
import { FIXED_COMMAND_FIELDS, checkScript, displayNameFixes, migrateFormatField, paramValueSpots, revealInEditor, setScriptData } from './scriptLanguage';
import { SectionDef, SectionRemoval, cardSectionIds, getCardSections, sectionMeta, sectionOrder, setCardSections } from './sections';
import SectionsDialog from './components/SectionsDialog';
import { removeUnusedImages, setImageRoot } from './images';
import { flushAssetMeta, isAssetMetaPath, loadAssetMeta, resetAssets, scanAssets, setAssetActions, setScannedAssets, touchesAssets, useAssets } from './assets';
import { groupKey, groupOf, showFieldGroup } from './components/FieldGroupTabs';
import { remapMemories, scriptPath } from './memories';
import { setProgress } from './progress';
import { SceneInfo, remapScenePaths, renameInScenes, sceneItems } from './scene';
import { applyTextMinimal, clearAllMarks, markCardChange, markFileChange, suspendMarks } from './changeMarks';
import {
  FLOAT_DEFAULT_H,
  FLOAT_DEFAULT_W,
  FLOAT_MIN_H,
  FLOAT_MIN_W,
  LAYOUT_KEY,
  Layout,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  Side,
  dockSection,
  floatSection,
  hostOf,
  loadLayout,
  membersOf,
  reconcileLayout,
  stackSection,
  unstack,
} from './layout';
import {
  ProjectData,
  ProjectStore,
  assertProject,
  folderBase,
  findChildFolder,
  isInFolder,
  joinFolder,
  openRecent,
  parentFolder,
  pickFolder,
  rememberProject,
  sanitizeName,
  validateName,
  withScriptExt,
} from './projectFiles';

const emptyCards = (): Record<CardSectionId, Card[]> => perSection(cardSectionIds(), () => [] as Card[]);
const emptyFolders = (): Record<SectionId, string[]> => ({ files: [], ...perSection(cardSectionIds(), () => [] as string[]) });

const fileKey = (id: string) => `file:${id}`;
const SAVE_DELAY = 1000; // 停止輸入多久後自動存檔（毫秒）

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

export default function App() {
  const [layout, setLayout] = useState<Layout>(loadLayout);
  const leftVisible = !layout.leftCollapsed;
  const setLeftVisible = (v: boolean | ((visible: boolean) => boolean)) =>
    setLayout((l) => ({ ...l, leftCollapsed: !(typeof v === 'function' ? v(!l.leftCollapsed) : v) }));
  const settings = useSettings();
  const [showSettings, setShowSettings] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set()); // 被摺起來的資料夾（所有區塊共用，key 含區塊名）
  const [project, setProject] = useState<{ store: ProjectStore; name: string } | null>(null); // null = 顯示開始畫面
  const [cards, setCards] = useState(emptyCards);
  const [activeTab, setActiveTab] = useState<string | null>(null);
  const dockRef = useRef<EditorDockHandle>(null);
  const [contents, setContents] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, { name: string; folder: string }>>({});
  const [folders, setFolders] = useState(emptyFolders);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const [schemas, setSchemas] = useState<Schemas>(() => defaultSchemas(cardSectionIds()));
  const [, setSections] = useState<SectionDef[]>([]);
  const [schemaDialog, setSchemaDialog] = useState<CardSectionId | null>(null);
  const [sectionsDialog, setSectionsDialog] = useState(false);
  const [order, setOrder] = useState<ItemOrder>({});
  const [scenes, setScenes] = useState<Scenes>({}); // 「本場」手動固定的卡：劇本路徑 → 卡片名稱
  const [sceneFile, setSceneFile] = useState(''); // 目前進度：最後看的劇本（切到卡片分頁時不變）
  useEffect(() => {
    if (activeTab && files[activeTab]) setSceneFile(activeTab);
  }, [activeTab, files]);
  const scriptList = useMemo(() => scriptOrder(files, folders, order), [files, folders, order]);
  const sceneScript = files[sceneFile];
  const scenePath = sceneScript ? scriptPath(sceneScript) : '';
  useEffect(() => setProgress({ fileId: sceneScript ? sceneFile : '', path: scenePath, order: scriptList }), [sceneFile, sceneScript, scenePath, scriptList]);
  const sceneText = sceneScript ? (contents[sceneFile] ?? '') : '';
  const sceneList = useMemo(() => sceneItems(sceneText, scenePath, cards, scenes, schemas), [sceneText, scenePath, cards, scenes, schemas]);
  const assets = useAssets(); // 「資源/」資料夾讀出來的樹（含資源.json 的備註）
  const assetRoot = useRef<string | null>(null); // 目前專案的資料夾（開／關專案時馬上更新，讀完資源時用來判斷專案換了沒）
  const loadAssets = (root: string) =>
    scanAssets(root).then(
      (tree) => assetRoot.current === root && setScannedAssets(root, tree),
      (e) => reportError(e),
    );
  useEffect(() => setScriptData(cards, schemas, assets), [cards, schemas, assets]);
  // 欄位設定把名稱改成寫入別的欄位（例如英文名）之後：劇本裡還直接寫卡片名稱的（#speaker 紗季），問要不要一次換成寫入的值
  //   放在 setScriptData 後面：要用新的設定來算
  const pendingNameFix = useRef(false);
  useEffect(() => {
    if (!pendingNameFix.current) return;
    pendingNameFix.current = false;
    rewriteScripts(
      (line) => displayNameFixes(line, true),
      (count, where) => `${where}裡有 ${count} 處直接寫了卡片名稱，要全部換成新設定的寫入值嗎？\n（劇本裡照樣顯示名稱）`,
    );
  }, [schemas]);
  useEffect(() => setLinkCards(cards), [cards]);
  useEffect(() => setLinkOpener((section, id) => openCardViewer(section, id)), []);
  // 不顯示瀏覽器內建的右鍵選單（上一頁、重新整理、檢查…）；文字輸入框保留（剪下、複製、貼上）
  useEffect(() => {
    const block = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      if (!el?.closest?.('input, textarea, [contenteditable="true"]')) e.preventDefault();
    };
    window.addEventListener('contextmenu', block);
    return () => window.removeEventListener('contextmenu', block);
  }, []);
  const [problems, setProblems] = useState<ProblemGroup[]>([]);
  useEffect(() => {
    const timer = setTimeout(() => {
      const groups: ProblemGroup[] = [];
      for (const [fileId, f] of Object.entries(files)) {
        if (!/\.vns$/i.test(f.name)) continue;
        const lines = (contents[fileId] ?? '').split(/\r?\n/);
        const found = checkScript(lines);
        if (found.length > 0) groups.push({ fileId, name: f.name, folder: f.folder, lines, problems: found });
      }
      groups.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
      setProblems(groups);
    }, 300);
    return () => clearTimeout(timer);
  }, [files, contents, cards, schemas]);
  const problemCount = problems.reduce((n, g) => n + g.problems.length, 0);
  const guideRef = useRef<{ root: string; text: string } | null>(null);
  useEffect(() => {
    if (!project) return;
    const timer = setTimeout(() => {
      const text = buildAiGuide(project.name, cards, schemas);
      if (guideRef.current?.root === project.store.root && guideRef.current.text === text) return;
      guideRef.current = { root: project.store.root, text };
      window.api.writeText(`${project.store.root}/${AI_GUIDE_NAME}`, text).catch(reportError);
    }, 2000);
    return () => clearTimeout(timer);
  }, [project, cards.commands, schemas]);
  const [dirty, setDirty] = useState<Set<string>>(new Set());
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [saveError, setSaveError] = useState('');
  const markDirty = (key: string) => setDirty((d) => (d.has(key) ? d : new Set(d).add(key)));
  const unmarkDirty = (key: string) =>
    setDirty((d) => {
      const next = new Set(d);
      next.delete(key);
      return next;
    });
  const latest = useLatest({ project, files, contents, cards, dirty, activeTab });
  const flush = async (only?: string[]): Promise<string | null> => {
    const { project, files, contents, cards, dirty } = latest.current;
    if (!only) await flushAssetMeta().catch(reportError); // 資源的備註還沒寫出去的也一起寫
    const keys = [...dirty].filter((k) => !only || only.includes(k));
    if (!project || keys.length === 0) return null;
    setDirty((d) => new Set([...d].filter((k) => !keys.includes(k))));
    setSaveState('saving');
    try {
      for (const key of keys) {
        const card = parseCardTab(key);
        if (card) {
          const c = cards[card.section].find((x) => x.id === card.id);
          const moved = c && (await project.store.saveCard(card.section, c));
          if (moved) followKidsFolder(card.section, moved.from, moved.to);
        } else {
          const id = key.slice('file:'.length);
          if (files[id]) await project.store.saveFile(id, {
              name: files[id].name,
              folder: files[id].folder,
              content: contents[id] ?? '',
            });
        }
      }
      setSaveState('saved');
      return null;
    } catch (e) {
      const message = errorText(e);
      setDirty((d) => new Set([...d, ...keys]));
      setSaveState('error');
      setSaveError(message);
      return message;
    }
  };
  const flushRef = useLatest(flush);
  const saveActive = () => {
    const tab = latest.current.activeTab;
    if (tab) void flushRef.current([parseCardTab(tab) ? tab : fileKey(tab)]);
  };
  const saveActiveRef = useLatest(saveActive);
  useEffect(() => {
    const onSaveAll = () => void flushRef.current();
    window.addEventListener(SAVE_ALL_EVENT, onSaveAll);
    return () => window.removeEventListener(SAVE_ALL_EVENT, onSaveAll);
  }, []);
  const [help, setHelp] = useState<HelpTopic | null>(null);
  const [updateCheck, setUpdateCheck] = useState(0);
  const [quickPick, setQuickPick] = useState<string | null>(null);
  const [closePrompt, setClosePrompt] = useState(false);
  const [tabClose, setTabClose] = useState<{ tabId: string; resolve: (close: boolean) => void } | null>(null);
  const [conflict, setConflict] = useState<{ label: string; resolve: (takeTheirs: boolean) => void } | null>(null);
  useEffect(() => {
    if (dirty.size === 0 || !settings.autoSave || closePrompt || tabClose || conflict) return;
    const timer = setTimeout(() => flushRef.current(), SAVE_DELAY);
    return () => clearTimeout(timer);
  }, [dirty, contents, cards, files, settings.autoSave, closePrompt, tabClose, conflict]);
  useEffect(() => void window.api.setZoom(settings.uiZoom), [settings.uiZoom]);
  useEffect(() => {
    if (settings.theme === 'dark') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = settings.theme;
  }, [settings.theme]);
  // UI 字型、內容字型（劇本編輯器自己套內容字型，其他內容用 --content-font）
  useEffect(() => {
    const css = document.documentElement.style;
    css.setProperty('--ui-font', withFallback(settings.uiFontFamily, DEFAULT_UI_FONT));
    css.setProperty('--content-font', withFallback(settings.scriptFontFamily, DEFAULT_UI_FONT));
    void ensureFont(settings.uiFontFamily);
    void ensureFont(settings.scriptFontFamily);
  }, [settings.uiFontFamily, settings.scriptFontFamily]);
  // 各區域的文字大小（除掉 UI 大小，畫面放大時文字不跟著變）
  useEffect(() => {
    const css = document.documentElement.style;
    const card = textPx(settings, 'cardFontSize');
    css.setProperty('--card-font-size', `${card}px`);
    css.setProperty('--card-field-size', `${(card * 13) / 15}px`); // 欄位、名稱：比詳細內容小一點（預設 13 對 15）
    css.setProperty('--side-zoom', String(textPx(settings, 'sidebarFontSize') / 13)); // 側邊欄內容原本以 13px 為準
    css.setProperty('--viewer-zoom', String(textPx(settings, 'viewerFontSize') / 13));
  }, [settings.cardFontSize, settings.sidebarFontSize, settings.viewerFontSize, settings.uiZoom]);
  const dirtyKeyOf = (tabId: string) => (parseCardTab(tabId) ? tabId : fileKey(tabId));
  const confirmTabClose = (tabId: string) =>
    latest.current.dirty.has(dirtyKeyOf(tabId))
      ? new Promise<boolean>((resolve) => setTabClose({ tabId, resolve }))
      : Promise.resolve(true);
  const revertTab = async (tabId: string) => {
    const store = latest.current.project?.store;
    const ref = parseCardTab(tabId);
    try {
      if (store && ref) {
        const saved = await store.readSavedCard(ref.section, ref.id);
        if (saved) setCards((all) => ({ ...all, [ref.section]: all[ref.section].map((c) => (c.id === ref.id ? saved : c)) }));
      } else if (store) {
        const saved = await store.readSavedFile(tabId);
        if (saved) {
          setFiles((all) => ({ ...all, [tabId]: { ...all[tabId], name: saved.name } }));
          setContents((c) => ({ ...c, [tabId]: saved.content }));
        }
      }
    } catch (e) {
      reportError(e);
    }
    unmarkDirty(dirtyKeyOf(tabId));
  };
  const tabCloseDialog = () =>
    tabClose && (
      <CloseDialog
        message={`「${tabLabel(tabClose.tabId)}」有尚未儲存的變更，要先儲存嗎？`}
        onSave={async () => {
          const error = await flushRef.current([dirtyKeyOf(tabClose.tabId)]);
          if (!error) {
            tabClose.resolve(true);
            setTabClose(null);
          }
          return error;
        }}
        onDiscard={async () => {
          await revertTab(tabClose.tabId);
          tabClose.resolve(true);
          setTabClose(null);
        }}
        onCancel={() => {
          tabClose.resolve(false);
          setTabClose(null);
        }}
      />
    );
  const playingRef = useRef(new Set<string>());
  const [flash, setFlash] = useState<{ tabId: string; keys: string[] } | null>(null);
  const askConflict = (label: string) => new Promise<boolean>((resolve) => setConflict({ label, resolve }));
  const setModelText = (fileId: string, text: string) => {
    const model = monaco.editor.getModels().find((m) => m.uri.path.replace(/^\//, '') === fileId);
    if (model) applyTextMinimal(model, text);
  };
  // 一次改所有劇本：每一行算出要換掉的地方，有的話先問（question 拿到處數和「哪些劇本」），確定才換
  const rewriteScripts = (fixesOf: (line: string) => { start: number; end: number; name: string }[], question: (count: number, where: string) => string) => {
    const { contents, files } = latest.current;
    const edits: [string, string][] = [];
    let count = 0;
    for (const [id, text] of Object.entries(contents)) {
      if (!files[id]?.name.toLowerCase().endsWith('.vns')) continue;
      let changed = false;
      const lines = text.split('\n').map((line) => {
        const fixes = fixesOf(line);
        if (!fixes.length) return line;
        changed = true;
        count += fixes.length;
        return fixes.reduceRight((s, f) => s.slice(0, f.start) + f.name + s.slice(f.end), line);
      });
      if (changed) edits.push([id, lines.join('\n')]);
    }
    if (!count) return;
    const where = edits.length === 1 ? `「${files[edits[0][0]].name}」` : `${edits.length} 個劇本`;
    if (!window.confirm(`${question(count, where)}\n\n開著的劇本可以用 Ctrl+Z 復原；沒開的劇本不能復原。`)) return;
    for (const [id, text] of edits) {
      setModelText(id, text);
      markDirty(fileKey(id));
    }
    setContents((c) => ({ ...c, ...Object.fromEntries(edits) }));
    setStatusNote(`已換掉 ${count} 處`);
  };
  // 名稱寫入的欄位（例如英文名）改了值：記住改之前的值，游標離開那一欄時問要不要把劇本裡的舊值換掉
  const valueBefore = useRef(new Map<string, string>()); // 「區塊:卡片 id」→ 開始改之前的值
  const onCardChange = (section: CardSectionId, id: string, patch: Partial<Card>) => {
    const field = schemas[section]?.nameParam ? schemas[section].nameValue : undefined;
    if (field && patch.fields && !valueBefore.current.has(`${section}:${id}`)) {
      const card = latest.current.cards[section]?.find((c) => c.id === id);
      const before = card?.fields.find((f) => f.key === field)?.value.trim() ?? '';
      const after = patch.fields.find((f) => f.key === field)?.value.trim() ?? '';
      if (before && before !== after) valueBefore.current.set(`${section}:${id}`, before);
    }
    cardOps.update(section, id, patch);
  };
  const onFieldDone = (section: CardSectionId, id: string, key: string) => {
    const { nameParam, nameValue } = schemas[section] ?? {};
    const before = valueBefore.current.get(`${section}:${id}`);
    if (!nameParam || key !== nameValue || before === undefined) return;
    valueBefore.current.delete(`${section}:${id}`);
    const card = latest.current.cards[section]?.find((c) => c.id === id);
    const after = card?.fields.find((f) => f.key === nameValue)?.value.trim() ?? '';
    if (!after || after === before) return;
    rewriteScripts(
      (line) => paramValueSpots(line, nameParam, before).map((s) => ({ ...s, name: after })),
      (count, where) => `${where}裡有 ${count} 處寫「${before}」（${card?.name.trim()}），要全部換成「${after}」嗎？`,
    );
  };
  const applyFile = async (id: string, text: string) => {
    const { aiPlayback, aiSpeed } = getSettings();
    const oldText = latest.current.contents[id] ?? '';
    if (aiPlayback) {
      openTab(id);
      const target = await waitForPlayback(id);
      if (target) {
        playingRef.current.add(id);
        const resumeMarks = suspendMarks(id); // 播放中先不追蹤標記，播完由 markFileChange 重新算位置
        try {
          if (target.player) await target.player.play(text, aiSpeed);
          else await playEdit(target.editor!, target.editor!.getValue(), text, aiSpeed);
        } finally {
          playingRef.current.delete(id);
          resumeMarks();
        }
      }
    } else setModelText(id, text);
    setContents((c) => ({ ...c, [id]: text }));
    markFileChange(id, oldText, text);
  };
  const applyCard = async (section: CardSectionId, card: Card, isNew: boolean) => {
    const before = latest.current.cards[section].find((c) => c.id === card.id);
    markCardChange(cardTabId(section, card.id), before, card);
    setCards((all) => ({ ...all, [section]: isNew ? [...all[section], card] : all[section].map((c) => (c.id === card.id ? card : c)) }));
    if (!getSettings().aiPlayback) return;
    const keys = card.fields
      .filter((f) => before?.fields.find((b) => b.key === f.key)?.value !== f.value)
      .map((f) => f.key);
    if (!before || before.name !== card.name) keys.push('__name');
    if (!before || before.detail !== card.detail) keys.push('__detail');
    if (JSON.stringify(before?.memories ?? []) !== JSON.stringify(card.memories ?? [])) keys.push('__memories');
    const tabId = cardTabId(section, card.id);
    openTab(tabId);
    setFlash({ tabId, keys });
    await new Promise((r) => setTimeout(r, 1800));
    setFlash((f) => (f?.tabId === tabId ? null : f));
  };
  const applyChanges = async (ch: DiskChanges) => {
    const { dirty } = latest.current;
    setFolders(ch.folders);
    if (ch.meta) {
      setSchemas(ch.meta.schemas);
      setOrder(ch.meta.order);
      setScenes(ch.meta.scenes);
    }
    const gone = [...ch.files.removed, ...(Object.keys(ch.cards) as CardSectionId[]).flatMap((s) => ch.cards[s].removed.map((id) => cardTabId(s, id)))];
    if (gone.length > 0) {
      setFiles((all) => Object.fromEntries(Object.entries(all).filter(([id]) => !ch.files.removed.includes(id))));
      setCards((all) => {
        const next = { ...all };
        for (const s of Object.keys(ch.cards) as CardSectionId[]) next[s] = all[s].filter((c) => !ch.cards[s].removed.includes(c.id));
        return next;
      });
      closeTabs(gone);
      for (const id of ch.files.removed) unmarkDirty(fileKey(id));
      for (const s of Object.keys(ch.cards) as CardSectionId[]) for (const id of ch.cards[s].removed) unmarkDirty(cardTabId(s, id));
    }
    for (const f of ch.files.added) {
      setFiles((all) => ({ ...all, [f.id]: { name: f.name, folder: f.folder } }));
      setContents((c) => ({ ...c, [f.id]: '' }));
      await applyFile(f.id, f.content);
    }
    for (const f of ch.files.changed) {
      if (dirty.has(fileKey(f.id))) {
        if (!(await askConflict(f.name))) continue; // 保留我的版本：下次存檔會蓋過去
        unmarkDirty(fileKey(f.id));
      }
      await applyFile(f.id, f.content);
    }
    for (const section of Object.keys(ch.cards) as CardSectionId[]) {
      for (const card of ch.cards[section].added) await applyCard(section, card, true);
      for (const card of ch.cards[section].changed) {
        if (dirty.has(cardTabId(section, card.id))) {
          if (!(await askConflict(card.name))) continue;
          unmarkDirty(cardTabId(section, card.id));
        }
        await applyCard(section, card, false);
      }
    }
  };
  const syncing = useRef<{ running: boolean; again: boolean }>({ running: false, again: false });
  const syncFromDisk = async () => {
    const store = latest.current.project?.store;
    if (!store) return;
    if (syncing.current.running) {
      syncing.current.again = true;
      return;
    }
    syncing.current.running = true;
    try {
      do {
        syncing.current.again = false;
        await applyChanges(await store.syncFromDisk());
      } while (syncing.current.again);
    } catch (e) {
      reportError(e);
    } finally {
      syncing.current.running = false;
    }
  };
  const syncRef = useLatest(syncFromDisk);
  // 重新讀「資源/」資料夾（讀完時專案已經換了就丟掉結果）
  const rescanAssets = () => {
    if (assetRoot.current) void loadAssets(assetRoot.current);
  };
  useEffect(() => {
    let timer: number | undefined;
    let assetTimer: number | undefined;
    return window.api.onFsChange((paths) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void syncRef.current(), 300);
      const root = assetRoot.current;
      if (root && touchesAssets(root, paths)) {
        window.clearTimeout(assetTimer);
        assetTimer = window.setTimeout(() => void loadAssets(root), 300);
      }
      if (root && isAssetMetaPath(root, paths)) void loadAssetMeta(root).catch(reportError);
    });
  }, []);
  const conflictDialog = conflict && (
    <div className="close-backdrop">
      <div className="close-panel" role="dialog" aria-label="外部修改">
        <div className="close-message">「{conflict.label}」在程式外面被修改了，但你這邊也有還沒存的修改。要用哪一邊的版本？</div>
        <div className="close-buttons">
          {(['用外面改的版本', '保留我的版本'] as const).map((label, i) => (
            <button key={label} type="button" className={`close-btn${i ? '' : ' primary'}`} onClick={() => (conflict.resolve(!i), setConflict(null))}>
              {label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
  const cleanupImages = async () => {
    const { project, contents, cards, dirty } = latest.current;
    if (!project || dirty.size > 0) return;
    await removeUnusedImages(project.store.root, [JSON.stringify(cards), ...Object.values(contents)]);
  };
  const cleanupImagesRef = useLatest(cleanupImages);
  useEffect(() => {
    return window.api.onAppClosing(async () => {
      if (latest.current.dirty.size > 0) return setClosePrompt(true);
      await cleanupImagesRef.current();
      window.api.readyToClose();
    });
  }, []);
  const closeDialog = closePrompt && (
    <CloseDialog
      onSave={async () => {
        const error = await flushRef.current();
        if (!error) {
          await cleanupImages();
          window.api.readyToClose();
        }
        return error;
      }}
      onDiscard={() => window.api.readyToClose()}
      onCancel={() => setClosePrompt(false)}
    />
  );
  const togglePanel = (tab: PanelTab) =>
    setLayout((l) => (l.problemsOpen && l.panelTab === tab ? { ...l, problemsOpen: false } : { ...l, problemsOpen: true, panelTab: tab }));
  const togglePanelRef = useLatest(togglePanel);
  const [search, setSearch] = useState<SearchState>(emptySearch);
  const [searchFocus, setSearchFocus] = useState(0);
  const openSearch = () => {
    if (!latest.current.project) return;
    const editor = monaco.editor.getEditors().find((e) => e.hasTextFocus());
    const sel = editor?.getSelection();
    const picked = sel && !sel.isEmpty() && sel.startLineNumber === sel.endLineNumber ? editor?.getModel()?.getValueInRange(sel) : '';
    if (picked) setSearch((s) => ({ ...s, query: picked, regex: false }));
    setLayout((l) => ({ ...l, problemsOpen: true, panelTab: 'search' }));
    setSearchFocus((n) => n + 1);
  };
  const openSearchRef = useLatest(openSearch);
  const targetText = (t: SearchTarget): string | null => {
    const { contents, cards } = latest.current;
    if (t.kind === 'file') return contents[t.fileId] ?? null;
    const card = cards[t.section].find((c) => c.id === t.cardId);
    if (!card) return null;
    if (t.part === 'name') return card.name;
    if (t.part === 'detail') return card.detail;
    return card.fields[t.part.field]?.value ?? null;
  };
  const setTargetText = (t: SearchTarget, text: string) => {
    if (t.kind === 'file') {
      setModelText(t.fileId, text);
      setContents((c) => ({ ...c, [t.fileId]: text }));
      markDirty(fileKey(t.fileId));
      return;
    }
    if (t.part === 'name') return; // 卡片名稱不取代（改名會連帶改檔名）
    const card = latest.current.cards[t.section].find((c) => c.id === t.cardId);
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
      const card = latest.current.cards[first.section].find((c) => c.id === first.cardId);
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
  const replaceAll = (groups: SearchGroup[], re: RegExp) => {
    const editable = groups.filter((g) => g.hits.some((h) => !h.readonly));
    const total = editable.reduce((n, g) => n + g.hits.filter((h) => !h.readonly).reduce((m, h) => m + h.matches.length, 0), 0);
    const where = groups.length === 1 ? `「${groups[0].name}」` : `${editable.length} 個檔案或設定卡`;
    const note = '開著的劇本可以用 Ctrl+Z 復原；沒開的劇本和設定卡不能復原。';
    if (!window.confirm(`要在${where}中取代 ${total.toLocaleString()} 處嗎？\n\n${note}`)) return;
    setStatusNote(`已取代 ${replaceInGroups(groups, re).toLocaleString()} 處`);
  };
  const replaceOne = (hit: SearchHit, match: SearchMatch, re: RegExp) => {
    const before = targetText(hit.target);
    const after = before === null ? null : replaceOneInText(before, match, re, search.replace, search.regex);
    if (after !== null) setTargetText(hit.target, after); // null = 內容已經變了，對不上（等它重新搜尋完再按）
  };
  const jumpToMatch = (_g: SearchGroup, hit: SearchHit, m: SearchMatch) => {
    const t = hit.target;
    if (t.kind === 'file') {
      openTab(t.fileId);
      revealInEditor(t.fileId, m.line, m.start + 1, m.end + 1);
    } else {
      // 找到的欄位在別的分類：切到那個分類
      const key = typeof t.part === 'object' ? findCard(t.section, t.cardId)?.fields[t.part.field]?.key : undefined;
      if (key) showFieldGroup(groupKey('editor', cardTabId(t.section, t.cardId)), groupOf(schemas[t.section].fields, key));
      cardOps.open(t.section, t.cardId);
    }
  };
  const searchData = useMemo(() => ({ files, contents, cards }), [files, contents, cards]);
  const chord = useRef(0); // 按了 Ctrl+K 的時間：之後 1.5 秒內按 S = 全部存檔、按 Ctrl+\ = 向下分割
  useKeys((e) => {
    const key = e.key.toLowerCase();
    const inChord = Date.now() - chord.current < 1500;
    if (!e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && key === 's' && inChord) {
      chord.current = 0;
      return !(e.target as HTMLElement | null)?.closest?.('.monaco-editor') && (void flushRef.current(), true);
    }
    if (import.meta.env.PROD && (key === 'f5' || (e.ctrlKey && key === 'r'))) return true; // 正式版不能重新載入
    if (['control', 'shift', 'alt'].includes(key)) return false;
    chord.current = 0;
    if (!e.ctrlKey || e.altKey || e.metaKey) return false;
    if (!e.shiftKey && key === 'k') return void (chord.current = Date.now());
    const keys: Record<string, () => void> = e.shiftKey
      ? { m: () => togglePanelRef.current('problems'), f: () => openSearchRef.current(), p: () => setQuickPick('>'), n: () => void window.api.newWindow() }
      : {
          '\\': () => dockRef.current?.splitActive(inChord ? 'below' : 'right'),
          p: () => setQuickPick(''),
          b: () => setLeftVisible((v) => !v),
          s: () => saveActiveRef.current(),
          o: menu('open-project'),
          w: menu('close-tab'),
          ',': menu('open-settings'),
        };
    return keys[key] ? (keys[key](), true) : false;
  }, []);
  const reportError = (e: unknown) => {
    setSaveState('error');
    setSaveError(errorText(e));
  };
  const loadProject = (store: ProjectStore, data: ProjectData) => {
    dockRef.current?.saveLayout(); // 從別的專案切過來時，先把舊專案的版面存起來
    setCardSections(data.sections);
    setSections(data.sections);
    setLayout((l) => reconcileLayout(l, sectionOrder()));
    const ids = Object.keys(data.files);
    setFiles(Object.fromEntries(ids.map((id) => [id, { name: data.files[id].name, folder: data.files[id].folder }])));
    setFolders(data.folders);
    setContents(Object.fromEntries(ids.map((id) => [id, data.files[id].content])));
    const migrated: string[] = [];
    const commands = data.cards.commands.map((card) => {
      const next = migrateFormatField(card);
      if (!next) return card;
      migrated.push(cardTabId('commands', card.id));
      return next;
    });
    setCards({ ...data.cards, commands });
    let nextSchemas = data.schemas;
    const cmdFields = data.schemas.commands.fields;
    if (cmdFields.some((f) => f.key === '格式')) {
      const kept = cmdFields.filter((f) => f.key !== '格式');
      const fields = kept.some((f) => f.key === '用法') ? kept : [{ key: '用法' }, ...kept];
      nextSchemas = { ...data.schemas, commands: { ...data.schemas.commands, fields } };
      store.saveSchemas(nextSchemas).catch(reportError);
    }
    setSchemas(nextSchemas);
    setOrder(data.order);
    setScenes(data.scenes);
    setActiveTab(null);
    setSceneFile('');
    setDirty(new Set(migrated));
    setSaveState('saved');
    setProject({ store, name: data.name });
    setImageRoot(store.root); // 圖片的相對路徑都接在這個資料夾後面
    clearAllMarks(); // 上一個專案的「外部修改」標記不要帶過來
    window.api.watchProject(store.root).catch(reportError);
    assetRoot.current = store.root;
    resetAssets(store.root);
    void loadAssetMeta(store.root).catch(reportError);
    void loadAssets(store.root);
  };
  const [createKey, setCreateKey] = useState(0);
  const [startInCreate, setStartInCreate] = useState(false);
  const flushBeforeLeave = async (question: string) => {
    await flushRef.current();
    return !(latest.current.dirty.size > 0 && !window.confirm(question));
  };
  const closeProject = async (): Promise<boolean> => {
    if (!(await flushBeforeLeave('有內容存檔失敗，確定要關閉專案嗎？'))) return false;
    await cleanupImages();
    setStartInCreate(false);
    dockRef.current?.saveLayout(); // 編輯區即將卸載，先把版面存起來
    setProject(null);
    setImageRoot(null);
    await flushAssetMeta().catch(reportError);
    assetRoot.current = null;
    resetAssets('');
    clearAllMarks();
    setFiles({});
    setFolders(emptyFolders);
    setContents({});
    setCards(emptyCards);
    setActiveTab(null);
    setSceneFile('');
    setScenes({});
    setDirty(new Set());
    void window.api.releaseProject(); // 別的視窗就可以開這個專案了
    return true;
  };
  const openOpened = async ({ store, data }: { store: ProjectStore; data: ProjectData }) => {
    await rememberProject(data.name, store.root);
    loadProject(store, data);
  };
  const [statusNote, setStatusNote] = useState<string | null>(null);
  useEffect(() => {
    if (!statusNote) return;
    const timer = setTimeout(() => setStatusNote(null), 3000);
    return () => clearTimeout(timer);
  }, [statusNote]);
  const packProject = async () => {
    const { project } = latest.current;
    if (!project) {
      window.alert('請先開啟專案。');
      return;
    }
    const error = await flushRef.current();
    if (error && !window.confirm(`有內容存檔失敗（${error}），還是要打包嗎？沒存到的內容不會在打包檔裡。`)) return;
    try {
      if (await window.api.packProject(project.store.root, `${sanitizeName(project.name)}.vnpack`, [AI_GUIDE_NAME])) setStatusNote('已打包專案');
    } catch (e) {
      window.alert(`打包失敗：${errorText(e)}`);
    }
  };
  const exportProject = async (to: 'copy' | 'file') => {
    const { project, files, contents, cards } = latest.current;
    if (!project) {
      window.alert('請先開啟專案。');
      return;
    }
    const text = buildProjectExport({ name: project.name, files, contents, cards, folders, order, schemas });
    try {
      if (to === 'copy') {
        await navigator.clipboard.writeText(text);
        setStatusNote(`已複製整個專案（${text.length.toLocaleString()} 字元），可以貼到網頁版 AI`);
      } else if (await window.api.exportSaveText(exportFileName(project.name), text)) {
        setStatusNote('已匯出專案');
      }
    } catch (e) {
      window.alert(`匯出失敗：${errorText(e)}`);
    }
  };
  const onMenu = async (ev: MenuEvent) => {
    const leave = () => flushBeforeLeave('有內容存檔失敗，確定要離開目前的專案嗎？');
    const open = async (root: string | null) => root && (await window.api.claimProject(root)) && (await openOpened(await ProjectStore.open(root)));
    try {
      switch (ev.type) {
        case 'open-settings': return setShowSettings(true);
        case 'close-tab': return dockRef.current?.closeActive();
        case 'show-shortcuts': return setHelp('shortcuts');
        case 'show-syntax': return setHelp('syntax');
        case 'show-about': return setHelp('about');
        case 'check-update': return setUpdateCheck((n) => n + 1);
        case 'copy-for-ai': return void exportProject('copy');
        case 'export-project': return void exportProject('file');
        case 'pack-project': return void (await packProject());
        case 'close-project': return void (await closeProject());
        case 'new-project':
          if (!(await leave())) return;
          await closeProject();
          setStartInCreate(true);
          return setCreateKey((k) => k + 1);
        case 'open-project': {
          if (!(await leave())) return;
          const root = await pickFolder();
          if (root) await assertProject(root); // 不是專案的資料夾：不打開（錯誤訊息在下面的 catch 顯示）
          return void (await open(root));
        }
        case 'open-recent':
          if (!(await leave())) return;
          await openRecent(ev.path);
          await assertProject(ev.path);
          return void (await open(ev.path));
        case 'import-project':
          if (!(await leave())) return;
          return void (await open(await window.api.unpackProject()));
      }
    } catch (e) {
      window.alert(`發生錯誤：${errorText(e)}`);
    }
  };
  const onMenuRef = useLatest(onMenu);
  useEffect(() => window.api.onMenu((ev) => void onMenuRef.current(ev)), []);
  useEffect(() => writeJSON(LAYOUT_KEY, layout), [layout]);
  const existing = new Set(sectionOrder());
  // 疊成標籤：一格裡現在看得到的區塊（存在、沒被隱藏），照標籤順序
  const tabsIn = (slot: SectionId) => membersOf(layout, slot).filter((s) => existing.has(s) && !layout.hidden.includes(s));
  const shownIn = (slot: SectionId) => {
    const list = tabsIn(slot);
    const cur = layout.current[slot];
    return cur && list.includes(cur) ? cur : (list[0] ?? slot);
  };
  const visibleIds = (ids: SectionId[]) => ids.filter((s) => tabsIn(s).length > 0);
  const leftSections = visibleIds(layout.left.sections);
  const rightSections = visibleIds(layout.right.sections);
  const floatPanels = layout.floating.filter((f) => tabsIn(f.id).length > 0);
  const showLeft = leftVisible && leftSections.length > 0;
  const showRight = rightSections.length > 0;
  const activeSections = sectionOrder().filter((s) => !layout.hidden.includes(s) && (layout.left.sections.includes(hostOf(layout, s)) ? leftVisible : true));
  const toggleSection = (id: SectionId) => {
    const slot = hostOf(layout, id);
    // 疊在後面的標籤：切過去（看不到的話順便打開），不是隱藏
    if (membersOf(layout, slot).length > 1 && shownIn(slot) !== id) {
      setLayout((l) => ({ ...l, current: { ...l.current, [slot]: id }, hidden: l.hidden.filter((s) => s !== id) }));
      if (layout.left.sections.includes(slot)) setLeftVisible(true);
      return;
    }
    if (activeSections.includes(id)) {
      setLayout((l) => ({ ...l, hidden: [...l.hidden, id] }));
    } else {
      setLayout((l) => ({ ...l, hidden: l.hidden.filter((s) => s !== id), ...(membersOf(l, slot).length > 1 && { current: { ...l.current, [slot]: id } }) }));
      if (layout.left.sections.includes(slot)) setLeftVisible(true);
    }
  };
  const startWidthResize = (side: Side, e: React.MouseEvent) => {
    e.preventDefault();
    dragWith((ev) => {
      const w = side === 'left' ? ev.clientX - 48 : window.innerWidth - ev.clientX;
      setLayout((l) => ({ ...l, [side]: { ...l[side], width: Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, w)) } }));
    });
  };
  const patchFloat = (id: SectionId, patch: Partial<Layout['floating'][number]>) =>
    setLayout((l) => ({ ...l, floating: l.floating.map((f) => (f.id === id ? { ...f, ...patch } : f)) }));
  const bringToFront = (id: SectionId) =>
    setLayout((l) => {
      const z = Math.max(0, ...l.floating.map((f) => f.z)) + 1;
      return { ...l, floating: l.floating.map((f) => (f.id === id ? { ...f, z } : f)) };
    });
  const mainRef = useRef<HTMLDivElement>(null);
  const [panelDrag, setPanelDrag] = useState<{
    id: SectionId;
    single: boolean; // 拖的是一個標籤（不是整格）
    ghost: boolean; // 從側邊欄拉出來的才有跟著滑鼠的標籤；浮動面板是整個視窗本身在動
    x: number;
    y: number;
    hit: PanelHit | null;
  } | null>(null);
  // single = 按住的是標籤：只拖這一個區塊（從那一疊拿出來）；否則拖的是整格（標題列空白處；浮動視窗就是移動視窗）
  const startPanelDrag = (id: SectionId, e: React.MouseEvent, single = false) => {
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const float = single ? undefined : layout.floating.find((f) => f.id === id);
    const alone = membersOf(layout, hostOf(layout, id)).length < 2;
    const skipSlot = !single || alone ? id : null; // 放到自己身上沒意義的那一格
    const layerRect = mainRef.current!.getBoundingClientRect();
    const shown = float
      ? document.querySelector<HTMLElement>(`.float-panel[data-float="${id}"]`)?.getBoundingClientRect()
      : undefined;
    const floatW = shown?.width ?? float?.w ?? 0;
    const floatH = shown?.height ?? float?.h ?? 0;
    const grabX = float ? startX - (shown?.left ?? layerRect.left + float.x) : 0;
    const grabY = float ? startY - (shown?.top ?? layerRect.top + float.y) : 0;
    let started = false;
    let hit: PanelHit | null = null;
    dragWith(
      (ev) => {
        if (!started && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
        started = true;
        hit = hitTestPanel(ev.clientX, ev.clientY, id, skipSlot, !float);
        if (float) {
          const x = Math.min(Math.max(0, ev.clientX - layerRect.left - grabX), Math.max(0, layerRect.width - floatW));
          const y = Math.min(Math.max(0, ev.clientY - layerRect.top - grabY), Math.max(0, layerRect.height - floatH));
          patchFloat(id, { x, y, w: floatW, h: floatH }); // 一開始拖就把縮小後的大小定下來，面板才不會邊拖邊變大
        }
        setPanelDrag({ id, single, ghost: !float, x: ev.clientX, y: ev.clientY, hit });
      },
      (ev) => {
        setPanelDrag(null);
        const target = hit;
        if (!started || !target) return;
        // 只拖一個標籤：先從那一疊拿出來（拿走佔位的區塊時，原本插在它前面的改成插在接手的區塊前面）
        const free = (l: Layout) => (single ? unstack(l, id) : l);
        const heir = single ? membersOf(layout, id).find((s) => s !== id) : undefined;
        if (target.kind === 'stack') {
          setLayout((l) => stackSection(l, id, target.host, target.before, !single));
          if (layout.left.sections.includes(target.host)) setLeftVisible(true);
        } else if (target.kind === 'dock') {
          const before = target.before === id && heir ? heir : target.before;
          setLayout((l) => dockSection(free(l), id, target.side, before));
          if (target.side === 'left') setLeftVisible(true);
        } else if (!float) {
          const w = Math.min(FLOAT_DEFAULT_W, layerRect.width);
          const h = Math.min(FLOAT_DEFAULT_H, layerRect.height);
          const x = Math.min(Math.max(0, ev.clientX - layerRect.left - 40), Math.max(0, layerRect.width - w));
          const y = Math.min(Math.max(0, ev.clientY - layerRect.top - 12), Math.max(0, layerRect.height - h));
          setLayout((l) => floatSection(free(l), id, { x, y, w: Math.max(FLOAT_MIN_W, w), h: Math.max(FLOAT_MIN_H, h) }));
        }
      },
    );
  };
  const openTab = (id: string) => dockRef.current?.open(id);
  const closeTabs = (ids: string[]) => dockRef.current?.closeTabs(ids);
  // 資源視窗：打開前先關掉卡片的放大檢視；重新讀資源資料夾
  useEffect(
    () =>
      setAssetActions({
        beforeOpen: closeCardViewer,
        rescan: () => {
          if (assetRoot.current) void loadAssets(assetRoot.current);
        },
      }),
    [],
  );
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
  const saveSchema = (section: CardSectionId, nameParam: string, nameValue: string, edits: SchemaEdit[], removals: FieldRemoval[] = []) => {
    const schema = edits.map(({ key, param, icon, color, type, collapsed, group }) => ({
      key,
      ...(collapsed && { collapsed: true }),
      ...(param && { param }),
      ...(icon && { icon }),
      ...(icon && color && { color }),
      ...(type && { type }),
      ...(group && { group }),
    }));
    const renames = new Map(edits.filter((e) => e.from && e.from !== e.key).map((e) => [e.from!, e.key]));
    const removeMode = new Map(removals.map((r) => [r.key, r.mode]));
    // 「預設摺疊」有切換的欄位：所有卡片的這個欄位跟著摺起來／展開
    const wasFolded = new Set(schemas[section].fields.filter((f) => f.collapsed).map((f) => f.key));
    const flips = new Map(edits.filter((e) => !!e.collapsed !== wasFolded.has(e.from ?? e.key)).map((e) => [e.key, !!e.collapsed]));
    const fix = (f: Card['fields'][number]) => {
      const key = renames.get(f.key) ?? f.key;
      const fold = flips.get(key);
      if (fold === undefined) return key === f.key ? f : { ...f, key };
      const { collapsed: _old, ...rest } = f;
      return { ...rest, key, ...(fold && { collapsed: true }) };
    };
    const adjust = (fields: Card['fields']) => {
      const kept = fields.filter((f) => {
        const mode = removeMode.get(f.key);
        return !(mode === 'all' || (mode === 'empty' && f.value.trim() === ''));
      });
      return applySchema(kept.map(fix), schema);
    };
    const store = project?.store;
    const updated = new Map<string, Card>();
    for (const c of cards[section]) {
      const fields = adjust(c.fields);
      if (JSON.stringify(fields) === JSON.stringify(c.fields)) continue;
      const card = { ...c, fields };
      updated.set(c.id, card);
      if (!store) continue;
      if (!dirty.has(cardTabId(section, c.id))) {
        store.saveCard(section, card).catch(reportError);
      } else {
        store
          .readSavedCard(section, c.id)
          .then((saved) => {
            if (!saved) return;
            const savedFields = adjust(saved.fields);
            if (JSON.stringify(savedFields) !== JSON.stringify(saved.fields)) return store.saveCard(section, { ...saved, fields: savedFields });
          })
          .catch(reportError);
      }
    }
    setCards((all) => ({ ...all, [section]: all[section].map((c) => updated.get(c.id) ?? c) }));
    const next = { ...schemas, [section]: nameParam ? { nameParam, ...(nameValue && { nameValue }), fields: schema } : { fields: schema } };
    // 名稱改成寫入別的欄位：劇本資料更新後，問要不要把舊劇本裡直接寫卡片名稱的換掉
    const old = schemas[section];
    if (nameParam && nameValue && (old.nameParam !== nameParam || old.nameValue !== nameValue)) pendingNameFix.current = true;
    setSchemas(next);
    project?.store.saveSchemas(next).catch(reportError);
  };
  const saveSections = async (next: SectionDef[], removals: SectionRemoval[]) => {
    const store = latest.current.project?.store;
    if (!store) return;
    await flushRef.current();
    let loaded: Awaited<ReturnType<ProjectStore['updateSections']>>;
    try {
      loaded = await store.updateSections(next, removals);
    } catch (e) {
      window.alert(`區塊設定失敗：${errorText(e)}`);
      return;
    }
    const removed = removals.map((r) => r.id);
    const { cards: allCards } = latest.current;
    const tabIds = removed.flatMap((id) => (allCards[id] ?? []).map((c) => cardTabId(id, c.id)));
    closeTabs(tabIds);
    setDirty((d) => new Set([...d].filter((k) => !tabIds.includes(k))));
    setCardSections(next);
    setSections(next);
    const without = <T,>(rec: Record<string, T>) => Object.fromEntries(Object.entries(rec).filter(([id]) => !removed.includes(id)));
    setCards((all) => ({ ...without(all), ...Object.fromEntries(loaded.map((l) => [l.id, l.cards])) }));
    setFolders((all) => ({ ...without(all), ...Object.fromEntries(loaded.map((l) => [l.id, l.folders])) }));
    const nextSchemas = { ...without(schemas), ...Object.fromEntries(loaded.map((l) => [l.id, defaultSchema(l.id)])) };
    setSchemas(nextSchemas);
    store.saveSchemas(nextSchemas).catch(reportError);
    if (removed.some((id) => orderRef.current[id])) commitOrder(without(orderRef.current) as ItemOrder);
    setLayout((l) => reconcileLayout(l, sectionOrder()));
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
          if (detail === c.detail) return c;
          changed = true;
          markDirty(cardTabId(section, c.id));
          return { ...c, detail };
        });
      }
      return changed ? next : all;
    });
  const scenesRef = useLatest(scenes);
  const commitScenes = (next: Scenes) => {
    if (next === scenesRef.current) return;
    scenesRef.current = next;
    setScenes(next);
    latest.current.project?.store.saveScenes(next).catch(reportError);
  };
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
    remove: (section, id) => {
      const card = findCard(section, id);
      const kids = card && findChildFolder(folders[section], card);
      const hasKids = !!kids && (cards[section].some((c) => c.id !== id && isInFolder(c.folder ?? '', kids)) || folders[section].some((f) => f !== kids && isInFolder(f, kids)));
      const withKids = hasKids && window.confirm(`「${card!.name}」底下還有子卡片。\n\n按「確定」：子卡片一起刪除\n按「取消」：子卡片移到上一層，保留下來`);
      setCards((all) => ({ ...all, [section]: all[section].filter((c) => c.id !== id) }));
      unmarkDirty(cardTabId(section, id));
      project?.store.deleteCard(section, id).catch(reportError);
      closeTabs([cardTabId(section, id)]);
      if (!kids) return;
      if (withKids || !hasKids) void folderOps.remove(section, kids); // 空的子卡片資料夾也一起清掉
      else void liftKids(section, kids);
    },
  };
  const orderRef = useLatest(order);
  const commitOrder = (next: ItemOrder) => {
    orderRef.current = next;
    setOrder(next);
    latest.current.project?.store.saveOrder(next).catch(reportError);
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
  // 子卡片資料夾在硬碟上改了路徑：畫面上的資料夾、卡片位置、摺疊狀態跟著換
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
    window.alert(`${action}失敗：${errorText(e)}`);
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
    if (failed.length) return window.alert(`上一層已經有同名的項目，這些留在資料夾「${folderBase(kids)}」裡：${failed.join('、')}`);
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
      if (isInFolder(toFolder, item.folder)) return window.alert('不能把資料夾移到它自己或它的子資料夾裡');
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
    if (takenNames(section, toFolder).has(name.toLowerCase())) return window.alert('目標資料夾裡已經有同名的項目');
    const movingCard = item.kind === 'card' ? findCard(section as CardSectionId, item.id) : undefined;
    const kids = movingCard ? findChildFolder(folders[section], movingCard) : null; // 卡片有子卡片：資料夾一起搬
    if (kids && isInFolder(toFolder.toLowerCase(), kids.toLowerCase())) return window.alert('不能把卡片放進它自己的子卡片裡');
    if (kids && takenNames(section, toFolder).has(folderBase(kids).toLowerCase())) return window.alert('目標資料夾裡已經有同名的資料夾，子卡片放不過去');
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
  const tabLabel = (tabId: string) => {
    const ref = parseCardTab(tabId);
    if (!ref) return files[tabId]?.name ?? '';
    return findCard(ref.section, ref.id)?.name || '（未命名）';
  };
  const tabIcon = (tabId: string) => {
    const ref = parseCardTab(tabId);
    if (!ref) return files[tabId] ? fileIcon(files[tabId].name) : null;
    return sectionMeta(ref.section).icon;
  };
  const activeCardRef = activeTab ? parseCardTab(activeTab) : null;
  const activeCard = activeCardRef ? findCard(activeCardRef.section, activeCardRef.id) : undefined;
  let status = { left: '沒有開啟的檔案', right: '' };
  if (activeCardRef && activeCard) {
    status = { left: `${sectionMeta(activeCardRef.section).title}／${activeCard.name}`, right: `詳細內容 ${countChars(activeCard.detail)} 字` };
  } else if (activeTab && !activeCardRef && files[activeTab]) {
    status = { left: files[activeTab]?.name ?? '', right: `行 ${cursor.line}，欄 ${cursor.column}　｜　字數 ${countChars(contents[activeTab])}` };
  }
  const where = (title: string, folder?: string) => (folder ? `${title}／${folder}` : title);
  const quickFiles: QuickPickItem[] = project
    ? [
        ...Object.entries(files).map(([id, f]) => ({
          id: `file:${id}`,
          label: f.name,
          detail: where('劇本', f.folder),
          icon: fileIcon(f.name),
          run: () => openTab(id),
        })),
        ...(Object.keys(cards) as CardSectionId[]).flatMap((section) =>
          cards[section].map((c) => ({
            id: cardTabId(section, c.id),
            label: c.name || '（未命名）',
            detail: where(sectionMeta(section).title, c.folder),
            icon: sectionMeta(section).icon,
            run: () => cardOps.open(section, c.id),
          })),
        ),
      ]
    : [];
  const menu = (type: MenuEvent['type']) => () => void onMenuRef.current({ type } as MenuEvent);
  const quickCommands: QuickPickItem[] = [
    { id: 'new-window', label: '新視窗', keybinding: 'Ctrl+Shift+N', icon: 'add', run: () => void window.api.newWindow() },
    { id: 'open-project', label: '開啟專案資料夾…', keybinding: 'Ctrl+O', icon: 'folder-opened', run: menu('open-project') },
    { id: 'new-project', label: '新增專案…', icon: 'new-folder', run: menu('new-project') },
    { id: 'settings', label: '設定…', keybinding: 'Ctrl+,', icon: 'settings-gear', run: () => setShowSettings(true) },
    ...(['dark', 'light', 'hc'] as const).map((theme, i) => ({
      id: `theme-${theme}`,
      label: `顏色主題：${['深色', '淺色', '高對比'][i]}`,
      icon: 'color-mode',
      run: () => updateSettings({ theme }),
    })),
    { id: 'help-shortcuts', label: '說明：鍵盤快捷鍵', icon: 'keyboard', run: () => setHelp('shortcuts') },
    { id: 'help-syntax', label: '說明：劇本語法', icon: 'book', run: () => setHelp('syntax') },
    { id: 'check-update', label: '檢查更新…', icon: 'sync', run: () => setUpdateCheck((n) => n + 1) },
    ...(project
      ? [
          { id: 'save', label: '存檔（目前的分頁）', keybinding: 'Ctrl+S', icon: 'save', run: () => saveActive() },
          { id: 'save-all', label: '全部存檔', keybinding: 'Ctrl+K S', icon: 'save', run: () => void flushRef.current() },
          { id: 'close-tab', label: '關閉分頁', keybinding: 'Ctrl+W', icon: 'close', run: menu('close-tab') },
          { id: 'split-right', label: '向右分割', keybinding: 'Ctrl+\\', icon: 'split-horizontal', run: () => dockRef.current?.splitActive('right') },
          { id: 'split-down', label: '向下分割', keybinding: 'Ctrl+K Ctrl+\\', icon: 'split-vertical', run: () => dockRef.current?.splitActive('below') },
          { id: 'toggle-left', label: '收起／打開左側欄', keybinding: 'Ctrl+B', icon: 'layout-sidebar-left', run: () => setLeftVisible((v) => !v) },
          { id: 'toggle-problems', label: '打開／收起問題面板', keybinding: 'Ctrl+Shift+M', icon: 'error', run: () => togglePanel('problems') },
          { id: 'search', label: '在整個專案中搜尋／取代', keybinding: 'Ctrl+Shift+F', icon: 'search', run: () => openSearch() },
          {
            id: 'new-script',
            label: '新增劇本',
            icon: fileIcon('.vns'),
            run: () => ({ placeholder: '劇本檔名（沒寫副檔名會自動補 .vns）', submit: (name: string) => fileOps.add('', name) }),
          },
          ...(Object.keys(cards) as CardSectionId[]).map((section) => ({
            id: `new-${section}`,
            label: `新增${sectionMeta(section).title}`,
            icon: sectionMeta(section).icon,
            run: () => ({ placeholder: `${sectionMeta(section).title}的名稱`, submit: (name: string) => cardOps.add(section, '', name) }),
          })),
          ...(Object.keys(cards) as CardSectionId[]).map((section) => ({
            id: `schema-${section}`,
            label: `${sectionMeta(section).title}的欄位設定…`,
            icon: 'list-tree',
            run: () => setSchemaDialog(section),
          })),
          { id: 'copy-for-ai', label: '複製整個專案（給網頁版 AI）', icon: 'copy', run: () => void exportProject('copy') },
          { id: 'export-project', label: '匯出專案為單一文字檔…', icon: 'export', run: () => void exportProject('file') },
          { id: 'pack-project', label: '打包專案成一個檔案（.vnpack）…', icon: 'export', run: () => void packProject() },
          { id: 'edit-sections', label: '區塊設定…（新增、改名、刪除區塊）', icon: 'list-tree', run: () => setSectionsDialog(true) },
          { id: 'close-project', label: '關閉專案', icon: 'root-folder', run: menu('close-project') },
        ]
      : []),
  ];
  // 有沒有開專案都會用到的對話框
  const common = (
    <>
      {showSettings && <SettingsDialog onClose={() => setShowSettings(false)} />}
      {closeDialog}
      <UpdateDialog beforeInstall={() => flushRef.current()} manualCheck={updateCheck} />
      {help && <HelpDialog topic={help} onClose={() => setHelp(null)} />}
      <Tooltip />
      <ImageViewerHost />
      <AssetViewerHost />
      <AssetEditorHost />
      {quickPick !== null && <QuickPick key={quickPick} initial={quickPick} files={quickFiles} commands={quickCommands} onClose={() => setQuickPick(null)} />}
    </>
  );
  if (!project) {
    return (
      <>
        <WelcomeScreen key={createKey} startInCreateMode={startInCreate} onOpen={loadProject} />
        {common}
      </>
    );
  }
  const saveLabel = statusNote ??
    (saveState === 'error' ? `⚠ 存檔失敗：${saveError}` : saveState === 'saving' ? '儲存中…' : dirty.size > 0 ? '尚未儲存' : '已儲存');
  const sceneInfo: SceneInfo = {
    path: scenePath,
    items: sceneList,
    isPinned: (name) => (scenes[scenePath] ?? []).includes(name),
    togglePin: (name) => {
      if (!scenePath) return;
      const cur = scenesRef.current;
      const list = cur[scenePath] ?? [];
      const nextList = list.includes(name) ? list.filter((n) => n !== name) : [...list, name];
      const next = { ...cur };
      if (nextList.length > 0) next[scenePath] = nextList;
      else delete next[scenePath];
      commitScenes(next);
    },
  };
  const treeProps = {
    files,
    fileOps,
    folders,
    folderOps,
    cards,
    cardOps,
    activeTab,
    onOpenFile: openTab,
    collapsed,
    setCollapsed,
    onMove: moveItem,
    order,
    onReorder: reorder,
    onHeaderDrag: startPanelDrag,
    onEditSchema: setSchemaDialog,
    schemas,
    folded: layout.folded,
    onFold: (id: SectionId, fold: boolean) => setLayout((l) => ({ ...l, folded: fold ? [...new Set([...l.folded, id])] : l.folded.filter((s) => s !== id) })),
    scene: sceneInfo,
    stacks: {
      members: tabsIn,
      shown: shownIn,
      pick: (slot: SectionId, id: SectionId) => setLayout((l) => ({ ...l, current: { ...l.current, [slot]: id } })),
      onTabDrag: (id: SectionId, e: React.MouseEvent) => startPanelDrag(id, e, true),
    },
    assets,
    projectRoot: project?.store.root ?? '',
    onRescanAssets: rescanAssets,
  };
  const onLayoutChange = (patch: Partial<Layout>) => setLayout((l) => ({ ...l, ...patch }));
  const dockZones: Side[] = panelDrag ? (['left', 'right'] as Side[]).filter((s) => !(s === 'left' ? showLeft : showRight)) : [];
  return (
    <div className="app">
      <div className="main" ref={mainRef}>
        <ActivityBar active={activeSections} onToggle={toggleSection} leftOpen={leftVisible} onToggleLeft={() => setLeftVisible((v) => !v)} onEditSections={() => setSectionsDialog(true)} />
        {showLeft && (
          <>
            <Sidebar {...treeProps} side="left" sections={leftSections} layout={layout} onLayoutChange={onLayoutChange} />
            <div className="splitter" onMouseDown={(e) => startWidthResize('left', e)} />
          </>
        )}
        <EditorDock
          key={project.store.root} // 換專案時整個編輯區重建，各自還原自己的版面
          ref={dockRef}
          rootPath={project.store.root}
          files={files}
          contents={contents}
          cards={cards}
          schemas={schemas}
          isDirty={(tabId) => dirty.has(parseCardTab(tabId) ? tabId : fileKey(tabId))}
          tabLabel={tabLabel}
          tabIcon={tabIcon}
          onFileChange={(id, text) => {
            setContents((c) => ({ ...c, [id]: text }));
            if (!playingRef.current.has(id)) markDirty(fileKey(id));
          }}
          onCardChange={onCardChange}
          onFieldDone={onFieldDone}
          onCursor={setCursor}
          openTab={openTab}
          onActiveTabChange={setActiveTab}
          confirmClose={confirmTabClose}
          flash={flash}
          bottom={
            layout.problemsOpen && (
              <BottomPanel
                tab={layout.panelTab}
                onTab={(panelTab) => setLayout((l) => ({ ...l, panelTab }))}
                problemCount={problemCount}
                height={layout.problemsHeight}
                onResize={(h) => setLayout((l) => ({ ...l, problemsHeight: h }))}
                onClose={() => setLayout((l) => ({ ...l, problemsOpen: false }))}
              >
                {layout.panelTab === 'problems' ? (
                  <ProblemsPanel
                    groups={problems}
                    onJump={(fileId, line, column) => {
                      openTab(fileId);
                      revealInEditor(fileId, line, column);
                    }}
                  />
                ) : (
                  <SearchPanel
                    data={searchData}
                    state={search}
                    onState={(patch) => setSearch((s) => ({ ...s, ...patch }))}
                    focusKey={searchFocus}
                    onJump={jumpToMatch}
                    onReplaceOne={replaceOne}
                    onReplaceAll={replaceAll}
                  />
                )}
              </BottomPanel>
            )
          }
        />
        {showRight && (
          <>
            <div className="splitter" onMouseDown={(e) => startWidthResize('right', e)} />
            <Sidebar {...treeProps} side="right" sections={rightSections} layout={layout} onLayoutChange={onLayoutChange} />
          </>
        )}
        <FloatLayer {...treeProps} panels={floatPanels} onChange={patchFloat} onFront={bringToFront} />
        {dockZones.map((side) => (
          <div
            key={side}
            className={`dock-zone ${side}${panelDrag?.hit?.kind === 'dock' && panelDrag.hit.side === side ? ' hot' : ''}`}
            data-dock-zone={side}
          />
        ))}
      </div>
      {panelDrag?.hit && (
        <div className={panelDrag.hit.mark === 'line' ? 'drop-line' : 'drop-zone'} style={{ ...panelDrag.hit.rect }} />
      )}
      {panelDrag?.ghost && (
        <div className="drag-ghost" style={{ left: panelDrag.x + 12, top: panelDrag.y + 8 }}>
          {(panelDrag.single ? [panelDrag.id] : tabsIn(panelDrag.id)).map((s) => (
            <span key={s} className="drag-ghost-item">
              <Icon icon={sectionMeta(s).icon} /> {sectionMeta(s).title}
            </span>
          ))}
        </div>
      )}
      <StatusBar
        problems={problemCount}
        onProblems={() => togglePanel('problems')}
        left={`${project.name}　｜　${status.left}`}
        right={status.right ? `${status.right}　｜　${saveLabel}` : saveLabel}
      />
      {common}
      <MemoryViewerHost cards={cards} files={files} schemaFields={(s) => schemas[s]?.fields ?? []} openTab={openTab} />
      <RubyPromptHost />
      {tabCloseDialog()}
      {conflictDialog}
      {sectionsDialog && (
        <SectionsDialog
          sections={getCardSections()}
          cardCount={(id) => cards[id]?.length ?? 0}
          onSave={(next, removals) => void saveSections(next, removals)}
          onClose={() => setSectionsDialog(false)}
        />
      )}
      {schemaDialog && (
        <SchemaDialog
          key={schemaDialog}
          title={sectionMeta(schemaDialog).title}
          icon={sectionMeta(schemaDialog).icon}
          schema={schemas[schemaDialog]}
          specialFields={schemaDialog === 'commands' ? FIXED_COMMAND_FIELDS : []}
          cards={cards[schemaDialog]}
          onSave={(nameParam, nameValue, edits, removals) => saveSchema(schemaDialog, nameParam, nameValue, edits, removals)}
          onClose={() => setSchemaDialog(null)}
        />
      )}
    </div>
  );
}

const countChars = (text: string) => text.replace(/\s/g, '').length.toLocaleString();

type Box = { left: number; top: number; width: number; height: number };
type PanelHit =
  | { kind: 'dock'; side: Side; before: SectionId | null; mark: 'line' | 'zone'; rect: Box } // 放進側邊欄，插在 before 前面（null = 最後）
  | { kind: 'float'; mark: 'zone'; rect: Box } // 變成浮動視窗
  | { kind: 'stack'; host: SectionId; before: SectionId | null; mark: 'line' | 'zone'; rect: Box }; // 疊到某一格，插在 before 這個標籤前面
const boxOf = (r: DOMRect): Box => ({ left: r.left, top: r.top, width: r.width, height: r.height });

// 滑鼠在某一格（側邊欄或浮動視窗）的標題列上：疊進去；有標籤列就算插在哪個標籤前面
function hitTestStack(x: number, y: number, dragId: SectionId, skipSlot: SectionId | null): PanelHit | null {
  for (const el of document.elementsFromPoint(x, y)) {
    const header = (el as HTMLElement).closest?.<HTMLElement>('.section-header');
    const section = header?.parentElement;
    if (!header || !section?.classList.contains('section')) continue;
    const host = section.dataset.slot as SectionId | undefined;
    if (!host || host === skipSlot) continue; // 是自己（例如正在拖的浮動視窗）：看底下那一層
    const tabs = [...header.querySelectorAll<HTMLElement>('.section-tab')].filter((t) => t.dataset.tab !== dragId);
    if (tabs.length === 0) return { kind: 'stack', host, before: null, mark: 'zone', rect: boxOf(header.getBoundingClientRect()) };
    const hr = header.getBoundingClientRect();
    let before: SectionId | null = null;
    let lineX = tabs[tabs.length - 1].getBoundingClientRect().right;
    for (const t of tabs) {
      const tr = t.getBoundingClientRect();
      if (x < tr.left + tr.width / 2) {
        before = t.dataset.tab as SectionId;
        lineX = tr.left;
        break;
      }
    }
    return { kind: 'stack', host, before, mark: 'line', rect: { left: lineX - 1, top: hr.top + 2, width: 3, height: hr.height - 4 } };
  }
  return null;
}

function hitTestPanel(x: number, y: number, dragId: SectionId, skipSlot: SectionId | null, allowFloat: boolean): PanelHit | null {
  const inside = (r: DOMRect) => x >= r.left && x < r.right && y >= r.top && y < r.bottom;
  const onHeader = hitTestStack(x, y, dragId, skipSlot);
  if (onHeader) return onHeader;
  for (const side of ['left', 'right'] as Side[]) {
    const bar = document.querySelector<HTMLElement>(`.sidebar[data-side="${side}"]`);
    if (bar) {
      const r = bar.getBoundingClientRect();
      if (!inside(r)) continue;
      const panels = [...bar.querySelectorAll<HTMLElement>(':scope > .section')].filter((el) => el.dataset.slot !== skipSlot);
      let before: SectionId | null = null;
      let lineY = panels.length ? panels[panels.length - 1].getBoundingClientRect().bottom : r.top;
      for (const el of panels) {
        const pr = el.getBoundingClientRect();
        if (y < pr.top + pr.height / 2) {
          before = el.dataset.slot as SectionId;
          lineY = pr.top;
          break;
        }
      }
      return { kind: 'dock', side, before, mark: 'line', rect: { left: r.left, top: lineY - 1, width: r.width, height: 3 } };
    }
    const zone = document.querySelector<HTMLElement>(`[data-dock-zone="${side}"]`);
    if (zone && inside(zone.getBoundingClientRect())) {
      return { kind: 'dock', side, before: null, mark: 'zone', rect: boxOf(zone.getBoundingClientRect()) };
    }
  }
  if (allowFloat) {
    const editor = document.querySelector<HTMLElement>('.editor-area');
    if (editor && inside(editor.getBoundingClientRect())) {
      return { kind: 'float', mark: 'zone', rect: boxOf(editor.getBoundingClientRect()) };
    }
  }
  return null;
}
