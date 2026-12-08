// 要等使用者選一邊才能繼續的對話框：外部修改衝突、關分頁前要不要存
import { useState } from 'react';
import CloseDialog from '../components/CloseDialog';
import { Dialog, DialogButton, DialogButtons } from '../components/Dialog';

// 外部修改了，但這邊也有沒存的修改：askConflict(名稱) → true = 用外面的版本
export function useConflictPrompt() {
  const [conflict, setConflict] = useState<{ label: string; resolve: (takeTheirs: boolean) => void } | null>(null);
  const askConflict = (label: string) => new Promise<boolean>((resolve) => setConflict({ label, resolve }));
  // 一定要選一邊，所以 Esc、點背景都不關
  const element = conflict && (
    <Dialog
      title="外部修改"
      showClose={false}
      closeOnBackdrop={false}
      onClose={() => {}}
      className="dlg-ask"
      footer={
        <DialogButtons>
          {(['用外面改的版本', '保留我的版本'] as const).map((label, i) => (
            <DialogButton key={label} primary={!i} autoFocus={!i} onClick={() => (conflict.resolve(!i), setConflict(null))}>
              {label}
            </DialogButton>
          ))}
        </DialogButtons>
      }
    >
      <div className="dlg-message">「{conflict.label}」在程式外面被修改了，但你這邊也有還沒存的修改。要用哪一邊的版本？</div>
    </Dialog>
  );
  return { askConflict, open: !!conflict, element };
}

interface TabCloseDeps {
  isDirty: (tabId: string) => boolean;
  label: (tabId: string) => string;
  save: (tabId: string) => Promise<string | null>; // 回傳錯誤訊息（null = 存好了）
  revert: (tabId: string) => Promise<void>; // 不存：改回硬碟上的版本
}

// 關分頁前，有沒存的修改就問：confirmTabClose(tabId) → true = 可以關
export function useTabClosePrompt(deps: TabCloseDeps) {
  const [tabClose, setTabClose] = useState<{ tabId: string; resolve: (close: boolean) => void } | null>(null);
  const confirmTabClose = (tabId: string) =>
    deps.isDirty(tabId) ? new Promise<boolean>((resolve) => setTabClose({ tabId, resolve })) : Promise.resolve(true);
  const done = (close: boolean) => {
    tabClose?.resolve(close);
    setTabClose(null);
  };
  // 畫面最後才呼叫（label 要用到 App 後面才定義的東西）
  const render = () =>
    tabClose && (
      <CloseDialog
        message={`「${deps.label(tabClose.tabId)}」有尚未儲存的變更，要先儲存嗎？`}
        onSave={async () => {
          const error = await deps.save(tabClose.tabId);
          if (!error) done(true);
          return error;
        }}
        onDiscard={async () => {
          await deps.revert(tabClose.tabId);
          done(true);
        }}
        onCancel={() => done(false)}
      />
    );
  return { confirmTabClose, open: !!tabClose, render };
}
