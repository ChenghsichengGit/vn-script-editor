// 快速開啟（Ctrl+P）的檔案清單和命令選擇區（Ctrl+Shift+P）的命令
import type { QuickPickItem } from '../components/QuickPick';
import { fileIcon } from '../components/Icon';
import { Card, CardSectionId, cardTabId } from '../model';
import { sectionMeta } from '../sections';
import { updateSettings } from '../settings';

const where = (title: string, folder?: string) => (folder ? `${title}／${folder}` : title);

// 所有劇本和設定卡
export function quickFiles(
  files: Record<string, { name: string; folder: string }>,
  cards: Record<CardSectionId, Card[]>,
  openFile: (id: string) => void,
  openCard: (section: CardSectionId, id: string) => void,
): QuickPickItem[] {
  return [
    ...Object.entries(files).map(([id, f]) => ({
      id: `file:${id}`,
      label: f.name,
      detail: where('劇本', f.folder),
      icon: fileIcon(f.name),
      run: () => openFile(id),
    })),
    ...(Object.keys(cards) as CardSectionId[]).flatMap((section) =>
      cards[section].map((c) => ({
        id: cardTabId(section, c.id),
        label: c.name || '（未命名）',
        detail: where(sectionMeta(section).title, c.folder),
        icon: sectionMeta(section).icon,
        run: () => openCard(section, c.id),
      })),
    ),
  ];
}

export interface QuickActions {
  menu: (type: MenuEvent['type']) => () => void; // 跟選單列一樣的動作
  openSettings: () => void;
  openHelp: (topic: 'shortcuts' | 'syntax') => void;
  checkUpdate: () => void;
  saveActive: () => void;
  saveAll: () => void;
  split: (dir: 'right' | 'below') => void;
  toggleLeft: () => void;
  toggleProblems: () => void;
  openSearch: () => void;
  addFile: (name: string) => string | null;
  addCard: (section: CardSectionId, name: string) => string | null;
  editSchema: (section: CardSectionId) => void;
  exportProject: (to: 'copy' | 'file') => void;
  packProject: () => void;
  editSections: () => void;
}

// hasProject = false 時只有不用專案的命令；sections = 有哪些設定卡區塊
export function quickCommands(a: QuickActions, hasProject: boolean, sections: CardSectionId[]): QuickPickItem[] {
  return [
    { id: 'new-window', label: '新視窗', keybinding: 'Ctrl+Shift+N', icon: 'add', run: () => void window.api.newWindow() },
    { id: 'open-project', label: '開啟專案資料夾…', keybinding: 'Ctrl+O', icon: 'folder-opened', run: a.menu('open-project') },
    { id: 'new-project', label: '新增專案…', icon: 'new-folder', run: a.menu('new-project') },
    { id: 'settings', label: '設定…', keybinding: 'Ctrl+,', icon: 'settings-gear', run: a.openSettings },
    ...(['dark', 'light', 'hc'] as const).map((theme, i) => ({
      id: `theme-${theme}`,
      label: `顏色主題：${['深色', '淺色', '高對比'][i]}`,
      icon: 'color-mode',
      run: () => updateSettings({ theme }),
    })),
    { id: 'help-shortcuts', label: '說明：鍵盤快捷鍵', icon: 'keyboard', run: () => a.openHelp('shortcuts') },
    { id: 'help-syntax', label: '說明：劇本語法', icon: 'book', run: () => a.openHelp('syntax') },
    { id: 'check-update', label: '檢查更新…', icon: 'sync', run: a.checkUpdate },
    ...(hasProject
      ? [
          { id: 'save', label: '儲存（目前的分頁）', keybinding: 'Ctrl+S', icon: 'save', run: a.saveActive },
          { id: 'save-all', label: '全部儲存', keybinding: 'Ctrl+K S', icon: 'save', run: a.saveAll },
          { id: 'reload-files', label: '重新讀取檔案（圖片、資源、劇本和設定卡）', keybinding: 'Ctrl+R', icon: 'refresh', run: a.menu('reload-files') },
          { id: 'close-tab', label: '關閉分頁', keybinding: 'Ctrl+W', icon: 'close', run: a.menu('close-tab') },
          { id: 'split-right', label: '向右分割', keybinding: 'Ctrl+\\', icon: 'split-horizontal', run: () => a.split('right') },
          { id: 'split-down', label: '向下分割', keybinding: 'Ctrl+K Ctrl+\\', icon: 'split-vertical', run: () => a.split('below') },
          { id: 'toggle-left', label: '收起／打開左側欄', keybinding: 'Ctrl+B', icon: 'layout-sidebar-left', run: a.toggleLeft },
          { id: 'toggle-problems', label: '打開／收起問題面板', keybinding: 'Ctrl+Shift+M', icon: 'error', run: a.toggleProblems },
          { id: 'search', label: '在整個專案中搜尋／取代', keybinding: 'Ctrl+Shift+F', icon: 'search', run: a.openSearch },
          {
            id: 'new-script',
            label: '新增劇本',
            icon: fileIcon('.vns'),
            run: () => ({ placeholder: '劇本檔名（沒寫副檔名會自動補 .vns）', submit: (name: string) => a.addFile(name) }),
          },
          ...sections.map((section) => ({
            id: `new-${section}`,
            label: `新增${sectionMeta(section).title}`,
            icon: sectionMeta(section).icon,
            run: () => ({ placeholder: `${sectionMeta(section).title}的名稱`, submit: (name: string) => a.addCard(section, name) }),
          })),
          ...sections.map((section) => ({
            id: `schema-${section}`,
            label: `${sectionMeta(section).title}的欄位設定…`,
            icon: 'list-tree',
            run: () => a.editSchema(section),
          })),
          { id: 'copy-for-ai', label: '複製整個專案（給網頁版 AI）', icon: 'copy', run: () => a.exportProject('copy') },
          { id: 'export-project', label: '匯出專案為單一文字檔…', icon: 'export', run: () => a.exportProject('file') },
          { id: 'pack-project', label: '打包專案成一個檔案（.vnpack）…', icon: 'export', run: a.packProject },
          { id: 'edit-sections', label: '區塊設定…（新增、改名、刪除區塊）', icon: 'list-tree', run: a.editSections },
          { id: 'close-project', label: '關閉專案', icon: 'root-folder', run: a.menu('close-project') },
        ]
      : []),
  ];
}
