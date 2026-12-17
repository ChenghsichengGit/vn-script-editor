// 更新提示：像 VS Code 一樣在右下角跳小通知（不擋畫面、不搶焦點）
//   開啟時自動檢查；選單「檢查更新」的結果（檢查中、已經是最新版、檢查失敗）也用同一個通知顯示
import { errorText } from '../hooks';
import { useEffect, useState } from 'react';
import { check, Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { DialogButton } from './Dialog';

export default function UpdateDialog({ beforeInstall, manualCheck }: { beforeInstall: () => Promise<unknown>; manualCheck: number }) {
  const [update, setUpdate] = useState<Update | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; kind: 'info' | 'error'; auto?: boolean } | null>(null); // 手動檢查的結果
  useEffect(() => {
    if (import.meta.env.DEV || !window.api.isFirstWindow) return;
    check()
      .then((u) => u && setUpdate(u))
      .catch(() => {
      });
  }, []);
  useEffect(() => {
    if (manualCheck === 0) return;
    setNotice({ text: '檢查更新中…', kind: 'info' });
    check()
      .then((u) => {
        if (u) {
          setNotice(null);
          setUpdate(u);
        } else setNotice({ text: '已經是最新版本了。', kind: 'info', auto: true });
      })
      .catch((e) => setNotice({ text: `無法檢查更新：${errorText(e)}`, kind: 'error' }));
  }, [manualCheck]);
  // 「已經是最新版本了」5 秒後自己消失
  useEffect(() => {
    if (!notice?.auto) return;
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  if (!update) {
    if (!notice) return null;
    return (
      <div className="update-toast" role="status">
        <div className="update-toast-head">
          <span className={`codicon codicon-${notice.kind === 'error' ? 'error' : 'info'} update-toast-icon${notice.kind === 'error' ? ' error' : ''}`} />
          <span className="update-toast-title">{notice.text}</span>
          <button type="button" className="update-toast-x" data-tip="關閉" aria-label="關閉" onClick={() => setNotice(null)}>
            <span className="codicon codicon-close" />
          </button>
        </div>
      </div>
    );
  }
  const install = async () => {
    setError(null);
    try {
      await beforeInstall();
      let done = 0;
      setProgress({ done: 0, total: 0 });
      await update.downloadAndInstall((event) => {
        if (event.event === 'Started') setProgress({ done: 0, total: event.data.contentLength ?? 0 });
        else if (event.event === 'Progress') {
          done += event.data.chunkLength;
          setProgress((p) => ({ done, total: p?.total ?? 0 }));
        }
      });
      await relaunch();
    } catch (e) {
      setProgress(null);
      setError(errorText(e));
    }
  };
  const percent = progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : null;
  return (
    <div className="update-toast" role="status">
      <div className="update-toast-head">
        <span className="codicon codicon-info update-toast-icon" />
        <span className="update-toast-title">
          有新版本 <b>{update.version}</b>（目前 {update.currentVersion}）
        </span>
        {!progress && (
          <button type="button" className="update-toast-x" data-tip="稍後再說" aria-label="關閉" onClick={() => setUpdate(null)}>
            <span className="codicon codicon-close" />
          </button>
        )}
      </div>
      {update.body && <div className="update-notes">{update.body}</div>}
      {progress && (
        <div className="update-progress">
          <div className="update-bar" style={{ width: `${percent ?? 100}%` }} />
          <span>{percent !== null ? `下載中… ${percent}%` : '下載中…'}</span>
        </div>
      )}
      {error && <div className="dlg-error">更新失敗：{error}</div>}
      {!progress && (
        <div className="update-toast-buttons">
          <DialogButton primary onClick={() => void install()}>更新</DialogButton>
          <DialogButton onClick={() => setUpdate(null)}>稍後再說</DialogButton>
        </div>
      )}
    </div>
  );
}
