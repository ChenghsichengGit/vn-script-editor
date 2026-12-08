import { useState } from 'react';
import { useKeys } from '../hooks';
import { Dialog, DialogButton, DialogButtons } from './Dialog';

export default function CloseDialog({ message = '有尚未儲存的變更，要先儲存嗎？', onSave, onDiscard, onCancel }: {
  message?: string;
  onSave: () => Promise<string | null>; // 存完回傳 null；失敗回傳錯誤訊息
  onDiscard: () => void;
  onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (busy) return;
    setBusy(true);
    setError(await onSave());
    setBusy(false);
  };
  // Enter = 儲存；焦點在其他按鈕上時，Enter 照那顆按鈕的功能
  useKeys((e) => {
    if (e.key !== 'Enter') return false;
    const el = document.activeElement;
    if (el instanceof HTMLButtonElement && !el.dataset.save) return false;
    void save();
    return true;
  }, [save]);
  return (
    <Dialog
      label="尚未儲存"
      onClose={onCancel}
      closeOnBackdrop={false}
      footer={
        <DialogButtons>
          <DialogButton data-save primary disabled={busy} onClick={() => void save()} autoFocus>{busy ? '儲存中…' : '儲存'}</DialogButton>
          <DialogButton disabled={busy} onClick={onDiscard}>不儲存</DialogButton>
          <DialogButton disabled={busy} onClick={onCancel}>取消</DialogButton>
        </DialogButtons>
      }
    >
      <div className="dlg-message">{message}</div>
      {error && <div className="dlg-error">儲存失敗：{error}</div>}
    </Dialog>
  );
}
