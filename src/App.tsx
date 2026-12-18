import { useEffect, useMemo, useRef, useState } from 'react';
import ActivityBar from './components/ActivityBar';
import Sidebar from './components/Sidebar';
import FloatLayer from './components/FloatLayer';
import EditorDock, { EditorDockHandle } from './components/EditorDock';
import StatusBar from './components/StatusBar';
import WelcomeScreen from './components/WelcomeScreen';
import SettingsDialog from './components/SettingsDialog';
import { getSettings, useSettings } from './settings';
import { Card, CardSectionId, Scenes, SchemaEdit, FieldRemoval, Schemas, SectionId, ItemOrder, applySchema, cardTabId, defaultSchema, defaultSchemas, parseCardTab, perSection, SAVE_ALL_EVENT, compareZh } from './model';
import SchemaDialog from './components/SchemaDialog';
import CloseDialog from './components/CloseDialog';
import UpdateDialog from './components/UpdateDialog';
import HelpDialog, { HelpTopic } from './components/HelpDialog';
import Tooltip from './components/Tooltip';
import { DialogHost, confirmAsk, notify } from './components/Dialog';
import ImageViewerHost from './components/ImageViewer';
import AssetViewerHost from './components/AssetViewer';
import AssetEditorHost from './components/AssetEditor';
import MemoryViewerHost, { closeCardViewer, openCardViewer } from './components/MemoryViewer';
import { setLinkCards, setLinkOpener } from './cardLinks';
import RubyPromptHost from './components/RubyPrompt';
import { fileIcon } from './components/Icon';
import QuickPick from './components/QuickPick';
import ProblemsPanel, { ProblemGroup } from './components/ProblemsPanel';
import BottomPanel from './components/BottomPanel';
import SearchPanel from './components/SearchPanel';
import { playEdit } from './aiPlayback';
import { waitForPlayback } from './components/VnsPlayback';
import monaco from './monaco';
import type { DiskChanges } from './projectFiles';
import { errorText, useKeys, useLatest } from './hooks';
import { AI_GUIDE_NAME, buildAiGuide } from './aiGuide';
import { buildProjectExport, exportFileName, scriptOrder } from './exportProject';
import { FIXED_COMMAND_FIELDS, checkScript, displayNameFixes, migrateFormatField, paramValueSpots, setScriptData } from './scriptLanguage';
import { revealInEditor } from './editorViews';
import { COMMANDS_ID, SectionDef, SectionRemoval, cardSectionIds, getCardSections, sectionMeta, sectionOrder, setCardSections } from './sections';
import SectionsDialog from './components/SectionsDialog';
import { bumpImages, reloadAllImages, removeUnusedImages, retryFailedImages, setImageRoot } from './images';
import { applyFixes, codeRenames, RenameFix, renameCategoryInCard, renameNamesInText, renamePathsInText, scriptRenameFixes } from './assetRename';
import { ASSET_DIR, RenamePlan, flushAssetMeta, isAssetMetaPath, loadAssetMeta, resetAssets, scanAssets, setAssetActions, setScannedAssets, touchesAssets, useAssets } from './assets';
import { scriptPath } from './memories';
import { setProgress } from './progress';
import { SceneInfo, sceneItems } from './scene';
import { applyTextMinimal, clearAllMarks, markCardChange, markFileChange, suspendMarks } from './changeMarks';
import { reconcileLayout } from './layout';
import { ProjectData, ProjectStore, assertProject, openRecent, pickFolder, rememberProject, sanitizeName } from './projectFiles';
import { PanelDragOverlay, usePanelLayout } from './app/panelLayout';
import { useAppearance } from './app/useAppearance';
import { useItemOrder } from './app/useItemOrder';
import { useProjectSearch } from './app/useProjectSearch';
import { useConflictPrompt, useTabClosePrompt } from './app/prompts';
import { quickCommands, quickFiles } from './app/quickItems';
import { createTreeOps, fileKey } from './app/treeOps';

const emptyCards = (): Record<CardSectionId, Card[]> => perSection(cardSectionIds(), () => [] as Card[]);
const emptyFolders = (): Record<SectionId, string[]> => ({ files: [], ...perSection(cardSectionIds(), () => [] as string[]) });

const SAVE_DELAY = 1000; // 停止輸入多久後自動存檔（毫秒）

export default function App() {
  const {
    layout,
    setLayout,
    onLayoutChange,
    layoutMenu,
    leftVisible,
    setLeftVisible,
    tabsIn,
    shownIn,
    leftSections,
    rightSections,
    floatPanels,
    showLeft,
    showRight,
    activeSections,
    toggleSection,
    togglePanel,
    startWidthResize,
    patchFloat,
    bringToFront,
    mainRef,
    panelDrag,
    startPanelDrag,
    dockZones,
  } = usePanelLayout();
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
  const { order, setOrder, orderRef, commitOrder, reorder, putFirst, renameInOrder, renameFolderInOrder } = useItemOrder(() => latest.current.project?.store, (e) => reportError(e));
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
  useAppearance(settings);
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
      groups.sort((a, b) => compareZh(a.name, b.name));
      setProblems(groups);
    }, 300);
    return () => clearTimeout(timer);
  }, [files, contents, cards, schemas, assets]); // 資源改了也要重算（缺的圖、改名）；每一行有快取，沒改的行不重算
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
  const tabPrompt = useTabClosePrompt({
    isDirty: (tabId) => latest.current.dirty.has(dirtyKeyOf(tabId)),
    label: (tabId) => tabLabel(tabId),
    save: (tabId) => flushRef.current([dirtyKeyOf(tabId)]),
    revert: (tabId) => revertTab(tabId),
  });
  const conflictPrompt = useConflictPrompt();
  useEffect(() => {
    if (dirty.size === 0 || !settings.autoSave || closePrompt || tabPrompt.open || conflictPrompt.open) return;
    const timer = setTimeout(() => flushRef.current(), SAVE_DELAY);
    return () => clearTimeout(timer);
  }, [dirty, contents, cards, files, settings.autoSave, closePrompt, tabPrompt.open, conflictPrompt.open]);
  const dirtyKeyOf = (tabId: string) => (parseCardTab(tabId) ? tabId : fileKey(tabId));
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
  const playingRef = useRef(new Set<string>());
  const [flash, setFlash] = useState<{ tabId: string; keys: string[] } | null>(null);
  const askConflict = conflictPrompt.askConflict;
  const setModelText = (fileId: string, text: string) => {
    const model = monaco.editor.getModels().find((m) => m.uri.path.replace(/^\//, '') === fileId);
    if (model) applyTextMinimal(model, text);
  };
  // 一次改所有劇本：每一行算出要換掉的地方，有的話先問（question 拿到處數和「哪些劇本」），確定才換
  const rewriteScripts = async (fixesOf: (line: string) => { start: number; end: number; name: string }[], question: (count: number, where: string) => string) => {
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
    if (!(await confirmAsk(`${question(count, where)}\n\n開著的劇本可以用 Ctrl+Z 復原；沒開的劇本不能復原。`, { ok: '取代' }))) return;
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
  useEffect(() => {
    let timer: number | undefined;
    let assetTimer: number | undefined;
    let imageTimer: number | undefined;
    const changedImages = new Set<string>();
    // 切回編輯器視窗：重新讀資源、讀取失敗過的圖再試一次（萬一雲端硬碟漏送檔案變動通知）
    const onFocus = () => {
      if (assetRoot.current) void loadAssets(assetRoot.current);
      retryFailedImages();
    };
    window.addEventListener('focus', onFocus);
    const off = window.api.onFsChange((paths) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void syncRef.current(), 300);
      // 圖片檔變了（AI 放圖、換掉同名檔案）：等寫完（0.3 秒沒有新通知）再讓畫面重新讀
      paths.forEach((p) => changedImages.add(p));
      window.clearTimeout(imageTimer);
      imageTimer = window.setTimeout(() => {
        bumpImages([...changedImages]);
        changedImages.clear();
      }, 300);
      const root = assetRoot.current;
      if (root && touchesAssets(root, paths)) {
        window.clearTimeout(assetTimer);
        assetTimer = window.setTimeout(() => void loadAssets(root), 300);
      }
      if (root && isAssetMetaPath(root, paths)) void loadAssetMeta(root).catch(reportError);
    });
    return () => {
      off();
      window.removeEventListener('focus', onFocus);
    };
  }, []);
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
  const togglePanelRef = useLatest(togglePanel);
  const searchData = useMemo(() => ({ files, contents, cards }), [files, contents, cards]);
  const chord = useRef(0); // 按了 Ctrl+K 的時間：之後 1.5 秒內按 S = 全部存檔、按 Ctrl+\ = 向下分割
  useKeys((e) => {
    const key = e.key.toLowerCase();
    const inChord = Date.now() - chord.current < 1500;
    if (!e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && key === 's' && inChord) {
      chord.current = 0;
      return !(e.target as HTMLElement | null)?.closest?.('.monaco-editor') && (void flushRef.current(), true);
    }
    if (e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && key === 'r') return menu('reload-files')(), true; // 重新讀取檔案（不是重新載入整個畫面）
    if (import.meta.env.PROD && key === 'f5') return true; // 正式版不能重新載入
    if (['control', 'shift', 'alt'].includes(key)) return false;
    chord.current = 0;
    if (!e.ctrlKey || e.altKey || e.metaKey) return false;
    if (!e.shiftKey && key === 'k') return void (chord.current = Date.now());
    // 詳細內容（有粗體）裡的 Ctrl+B 是粗體，不是開關側邊欄
    if (!e.shiftKey && key === 'b' && (e.target as HTMLElement | null)?.closest?.('.rich-editor')) return false;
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
    return !(latest.current.dirty.size > 0 && !(await confirmAsk(question, { ok: '不存了，繼續', danger: true })));
  };
  const closeProject = async (): Promise<boolean> => {
    if (!(await flushBeforeLeave('有內容儲存失敗，確定要關閉專案嗎？'))) return false;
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
    if (!project) return void notify('請先開啟專案。');
    const error = await flushRef.current();
    if (error && !(await confirmAsk(`有內容儲存失敗（${error}），還是要打包嗎？沒存到的內容不會在打包檔裡。`, { ok: '還是要打包' }))) return;
    try {
      if (await window.api.packProject(project.store.root, `${sanitizeName(project.name)}.vnpack`, [AI_GUIDE_NAME])) setStatusNote('已打包專案');
    } catch (e) {
      void notify(`打包失敗：${errorText(e)}`);
    }
  };
  const exportProject = async (to: 'copy' | 'file') => {
    const { project, files, contents, cards } = latest.current;
    if (!project) return void notify('請先開啟專案。');
    const text = buildProjectExport({ name: project.name, files, contents, cards, folders, order, schemas });
    try {
      if (to === 'copy') {
        await navigator.clipboard.writeText(text);
        setStatusNote(`已複製整個專案（${text.length.toLocaleString()} 字元），可以貼到網頁版 AI`);
      } else if (await window.api.exportSaveText(exportFileName(project.name), text)) {
        setStatusNote('已匯出專案');
      }
    } catch (e) {
      void notify(`匯出失敗：${errorText(e)}`);
    }
  };
  // 重新讀取檔案（Ctrl+R）：雲端硬碟換掉同名檔案時可能沒有變動通知，畫面還是舊的
  //   所有圖片重新讀、重新讀資源和資源.json、劇本和設定卡跟磁碟同步（跟收到變動通知時一樣，沒存的修改不會被蓋掉）
  const reloadFiles = () => {
    const root = assetRoot.current;
    if (!root) return;
    reloadAllImages();
    void loadAssets(root);
    void loadAssetMeta(root).catch(reportError);
    void syncRef.current();
    setStatusNote('已重新讀取檔案');
  };
  const onMenu = async (ev: MenuEvent) => {
    const leave = () => flushBeforeLeave('有內容儲存失敗，確定要離開目前的專案嗎？');
    const open = async (root: string | null) => root && (await window.api.claimProject(root)) && (await openOpened(await ProjectStore.open(root)));
    try {
      switch (ev.type) {
        case 'open-settings': return setShowSettings(true);
        case 'close-tab': return dockRef.current?.closeActive();
        case 'save': return void saveActiveRef.current();
        case 'save-all': return void flushRef.current();
        case 'reload-files': return reloadFiles();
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
      void notify(`發生錯誤：${errorText(e)}`);
    }
  };
  const onMenuRef = useLatest(onMenu);
  useEffect(() => window.api.onMenu((ev) => void onMenuRef.current(ev)), []);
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
        prepareRenames: (list) => prepareRenamesRef.current(list),
      }),
    [],
  );
  const saveSchema = (section: CardSectionId, nameParam: string, nameValue: string, edits: SchemaEdit[], removals: FieldRemoval[] = []) => {
    const schema = edits.map(({ key, param, icon, color, type, cards: from, collapsed, group }) => ({
      key,
      ...(collapsed && { collapsed: true }),
      ...(param && { param }),
      ...(icon && { icon }),
      ...(icon && color && { color }),
      ...(type && { type }),
      ...(type === 'card' && from && { cards: from }),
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
      void notify(`區塊設定失敗：${errorText(e)}`);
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
  const scenesRef = useLatest(scenes);
  const commitScenes = (next: Scenes) => {
    if (next === scenesRef.current) return;
    scenesRef.current = next;
    setScenes(next);
    latest.current.project?.store.saveScenes(next).catch(reportError);
  };
  const { cardOps, fileOps, folderOps, moveItem, findCard, followKidsFolder } = createTreeOps({
    project,
    latest,
    files,
    folders,
    cards,
    schemas,
    dirty,
    setFiles,
    setContents,
    setFolders,
    setCards,
    setDirty,
    setCollapsed,
    markDirty,
    unmarkDirty,
    openTab,
    closeTabs,
    flushRef,
    reportError,
    putFirst,
    renameInOrder,
    renameFolderInOrder,
    scenesRef,
    commitScenes,
  });
  const { search, setSearch, searchFocus, openSearch, replaceAll, replaceOne, jumpToMatch } = useProjectSearch({
    current: () => ({ hasProject: !!latest.current.project, contents: latest.current.contents, cards: latest.current.cards }),
    schemas,
    showPanel: () => setLayout((l) => ({ ...l, problemsOpen: true, panelTab: 'search' })),
    setFileText: (fileId, text) => {
      setModelText(fileId, text);
      setContents((c) => ({ ...c, [fileId]: text }));
      markDirty(fileKey(fileId));
    },
    cardOps,
    openTab,
    setStatusNote,
  });
  const openSearchRef = useLatest(openSearch);
  // 資源改名／搬移：搬之前先找出劇本裡用到的地方（劇本資料還是舊的），搬完再問要不要一起換（設定卡到時候再找）
  const prepareRenames = (plan: RenamePlan) => {
    const byPath = new Map(plan.assets.map((r) => [r.path, r]));
    const { contents, files } = latest.current;
    const scripts: { id: string; text: string; lines: { i: number; fixes: RenameFix[] }[] }[] = [];
    for (const [id, text] of Object.entries(contents)) {
      if (!files[id]?.name.toLowerCase().endsWith('.vns')) continue;
      const lines = text.split('\n').flatMap((line, i) => {
        const fixes = scriptRenameFixes(line, byPath);
        return fixes.length ? [{ i, fixes }] : [];
      });
      if (lines.length) scripts.push({ id, text, lines });
    }
    return async ({ assets: done, categories, paths }: RenamePlan) => {
      const ok = new Set(done.map((r) => r.path));
      const now = latest.current;
      // 角色資料夾改名（資源/Character/Momoka → Momo）：指令卡用 資源/Character/{角色} 找資料夾，{角色} 是卡片的「代號」
      //   代號和舊資料夾名稱一樣（不分大小寫）的卡片，代號跟著改；劇本裡寫舊代號的參數也換
      const codeMoves = codeRenames(paths, now.cards, schemas, ASSET_DIR, COMMANDS_ID);
      let count = 0;
      const fileEdits: [string, string][] = [];
      for (const [id, text] of Object.entries(now.contents)) {
        if (!now.files[id]?.name.toLowerCase().endsWith('.vns')) continue;
        const lines = text.split('\n');
        let n = 0;
        const s = scripts.find((x) => x.id === id);
        // 這段時間內容改過了：資源名稱的位置對不上，不換
        if (s && s.text === text) {
          for (const { i, fixes } of s.lines) {
            const use = fixes.filter((f) => ok.has(f.path));
            if (!use.length) continue;
            lines[i] = applyFixes(lines[i], use);
            n += use.length;
          }
        }
        for (const c of codeMoves) {
          lines.forEach((line, i) => {
            const spots = paramValueSpots(line, c.param, c.from);
            if (!spots.length) return;
            lines[i] = applyFixes(line, spots.map((p) => ({ ...p, name: c.to })));
            n += spots.length;
          });
        }
        if (n) (count += n), fileEdits.push([id, lines.join('\n')]);
      }
      const cardEdits: { section: CardSectionId; id: string; patch: Partial<Card>; name?: string; n: number }[] = [];
      let commandCards = 0;
      for (const section of Object.keys(now.cards) as CardSectionId[]) {
        for (const card of now.cards[section] ?? []) {
          let n = 0;
          const code = codeMoves.find((c) => c.section === section && c.id === card.id);
          let fields = card.fields.map((f) => {
            if (code && f.key === code.field) return (n++, { ...f, value: code.to });
            const r = renameNamesInText(f.value, done);
            const p = renamePathsInText(r.text, paths);
            n += r.count + p.count;
            return r.count || p.count ? { ...f, value: p.text } : f;
          });
          const named = renameNamesInText(card.detail, done);
          const detail = renamePathsInText(named.text, paths);
          n += named.count + detail.count;
          let name: string | undefined;
          // 類別改名：指令卡的參數名稱和資料夾路徑
          if (categories.length && section === COMMANDS_ID) {
            const r = renameCategoryInCard({ ...card, fields }, categories, ASSET_DIR);
            if (r.count) {
              commandCards++;
              n += r.count;
              fields = r.fields;
              if (r.name !== card.name) name = r.name;
            }
          }
          if (n) cardEdits.push({ section, id: card.id, patch: { fields, detail: detail.text }, name, n });
        }
      }
      count += cardEdits.reduce((m, c) => m + c.n, 0);
      const catNote = categories.map((c) => `「${c.from}」→「${c.to}」`).join('、');
      if (!count) {
        if (categories.length) setStatusNote(`類別 ${catNote} 改名了，沒有地方用到舊名稱`);
        return;
      }
      // 不問，直接換（開著的劇本可以 Ctrl+Z）
      const where = [fileEdits.length && `${fileEdits.length} 個劇本`, cardEdits.length && `${cardEdits.length} 張設定卡`].filter(Boolean).join('、');
      const cmdNote = commandCards ? `；${commandCards} 張指令卡的參數名稱 [${categories[0].from}] 和資料夾路徑也改了` : '';
      const codeNote = codeMoves.map((c) => `；${c.cardName}的${c.field}改成「${c.to}」`).join('');
      for (const [id, text] of fileEdits) {
        setModelText(id, text);
        markDirty(fileKey(id));
      }
      if (fileEdits.length) setContents((c) => ({ ...c, ...Object.fromEntries(fileEdits) }));
      const failed: string[] = [];
      for (const c of cardEdits) {
        cardOps.update(c.section, c.id, c.patch);
        if (c.name) {
          const err = cardOps.rename(c.section, c.id, c.name);
          if (err) failed.push(`${c.name}：${err}`);
        }
      }
      // 設定卡區塊的欄位也可以設參數名稱（欄位設定裡的「參數」），那個不會自動改
      const fieldParams = categories.filter((c) => Object.values(schemas).some((s) => s?.fields.some((f) => f.param === c.from)));
      const paramNote = fieldParams.length ? `；欄位設定裡還有參數叫 ${fieldParams.map((c) => `[${c.from}]`).join('、')}，要自己改` : '';
      setStatusNote(`已把 ${where}裡 ${count} 處舊名稱換成新名稱${cmdNote}${codeNote}${paramNote}`);
      if (failed.length) void notify(`有指令卡沒有改名：\n${failed.join('\n')}`);
    };
  };
  const prepareRenamesRef = useLatest(prepareRenames);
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
  const menu = (type: MenuEvent['type']) => () => void onMenuRef.current({ type } as MenuEvent);
  const quickFileItems = project ? quickFiles(files, cards, openTab, cardOps.open) : [];
  const quickCommandItems = quickCommands(
    {
      menu,
      openSettings: () => setShowSettings(true),
      openHelp: setHelp,
      checkUpdate: () => setUpdateCheck((n) => n + 1),
      saveActive,
      saveAll: () => void flushRef.current(),
      split: (dir) => dockRef.current?.splitActive(dir),
      toggleLeft: () => setLeftVisible((v) => !v),
      toggleProblems: () => togglePanel('problems'),
      openSearch,
      addFile: (name) => fileOps.add('', name),
      addCard: (section, name) => cardOps.add(section, '', name),
      editSchema: setSchemaDialog,
      exportProject: (to) => void exportProject(to),
      packProject: () => void packProject(),
      editSections: () => setSectionsDialog(true),
    },
    !!project,
    Object.keys(cards) as CardSectionId[],
  );
  // 有沒有開專案都會用到的對話框
  const common = (
    <>
      {showSettings && <SettingsDialog onClose={() => setShowSettings(false)} />}
      {closeDialog}
      <UpdateDialog beforeInstall={() => flushRef.current()} manualCheck={updateCheck} />
      {help && <HelpDialog topic={help} onClose={() => setHelp(null)} />}
      <Tooltip />
      <DialogHost />
      <ImageViewerHost />
      <AssetViewerHost />
      <AssetEditorHost />
      {quickPick !== null && <QuickPick key={quickPick} initial={quickPick} files={quickFileItems} commands={quickCommandItems} onClose={() => setQuickPick(null)} />}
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
    (saveState === 'error' ? `⚠ 儲存失敗：${saveError}` : saveState === 'saving' ? '儲存中…' : dirty.size > 0 ? '尚未儲存' : '已儲存');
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
    contents,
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
    onRescanAssets: menu('reload-files'),
    layoutMenu,
  };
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
          confirmClose={tabPrompt.confirmTabClose}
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
      <PanelDragOverlay drag={panelDrag} tabsIn={tabsIn} />
      <StatusBar
        problems={problemCount}
        onProblems={() => togglePanel('problems')}
        left={`${project.name}　｜　${status.left}`}
        right={status.right}
        save={{ label: saveLabel, error: !statusNote && saveState === 'error', onSave: !statusNote && (saveState === 'error' || dirty.size > 0) ? () => void flushRef.current() : undefined }}
      />
      {common}
      <MemoryViewerHost cards={cards} files={files} schemaFields={(s) => schemas[s]?.fields ?? []} openTab={openTab} />
      <RubyPromptHost />
      {tabPrompt.render()}
      {conflictPrompt.element}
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
