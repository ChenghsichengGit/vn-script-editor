// 更新提示：像 VS Code 一樣在右下角跳小通知（不擋畫面、不搶焦點）
//   開啟時、開著時每小時、切回視窗時自動檢查；選單「檢查更新」的結果（檢查中、已經是最新版、檢查失敗）也用同一個通知顯示
import { errorText } from '../hooks';
import { useEffect, useSyncExternalStore } from 'react';
import { check, Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { DialogButton } from './Dialog';

const MINUTE = 60_000;
const CHECK_EVERY = 60 * MINUTE; // 一直開著時多久檢查一次
const FOCUS_GAP = 10 * MINUTE; // 切回視窗時，距離上次檢查要滿這麼久才再檢查

interface State {
  update: Update | null;
  progress: { done: number; total: number } | null; // 有值 = 正在更新
  error: string | null;
  notice: { text: string; kind: 'info' | 'error'; auto?: boolean } | null; // 手動檢查的結果
}

// 狀態放在元件外面：開專案、關專案時元件會重建，通知、下載進度和「稍後再說」都不能因此不見
let state: State = { update: null, progress: null, error: null, notice: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  listeners.forEach((f) => f());
};
const subscribe = (f: () => void) => (listeners.add(f), () => void listeners.delete(f));
let lastCheck = 0;
let later: string | null = null; // 按過「稍後再說」的版本：自動檢查不再跳出來
let installing = false; // 更新中不要再檢查，免得換掉正在下載的那一個
let manualDone = 0; // 已經處理過的手動檢查

const runCheck = () => {
  lastCheck = Date.now();
  return check();
};
// 已經顯示同一個版本就不動（更新失敗的訊息要留著）
const show = (update: Update) => {
  if (!installing && state.update?.version !== update.version) set({ update, error: null });
};
const dismiss = () => {
  later = state.update?.version ?? null;
  set({ update: null, error: null });
};
const autoCheck = (gap: number) => {
  if (installing || Date.now() - lastCheck < gap) return;
  runCheck()
    .then((u) => u && u.version !== later && show(u))
    .catch(() => {
    });
};
const manualRun = () => {
  if (installing) return;
  set({ notice: { text: '檢查更新中…', kind: 'info' } });
  runCheck()
    .then((u) => {
      set({ notice: u ? null : { text: '已經是最新版本了。', kind: 'info', auto: true } });
      if (u) show(u);
    })
    .catch((e) => set({ notice: { text: `無法檢查更新：${errorText(e)}`, kind: 'error' } }));
};

export default function UpdateDialog({ beforeInstall, manualCheck }: { beforeInstall: () => Promise<unknown>; manualCheck: number }) {
  const { update, progress, error, notice } = useSyncExternalStore(subscribe, () => state);
  useEffect(() => {
    if (import.meta.env.DEV || !window.api.isFirstWindow) return;
    const onFocus = () => autoCheck(FOCUS_GAP);
    onFocus(); // 剛開啟（還沒檢查過）
    const timer = setInterval(() => autoCheck(CHECK_EVERY), MINUTE);
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, []);
  useEffect(() => {
    if (manualCheck === manualDone) return;
    manualDone = manualCheck;
    manualRun();
  }, [manualCheck]);
  // 「已經是最新版本了」5 秒後自己消失
  useEffect(() => {
    if (!notice?.auto) return;
    const t = setTimeout(() => set({ notice: null }), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  if (!update) {
    if (!notice) return null;
    return (
      <div className="update-toast" role="status">
        <div className="update-toast-head">
          <span className={`codicon codicon-${notice.kind === 'error' ? 'error' : 'info'} update-toast-icon${notice.kind === 'error' ? ' error' : ''}`} />
          <span className="update-toast-title">{notice.text}</span>
          <button type="button" className="update-toast-x" data-tip="關閉" aria-label="關閉" onClick={() => set({ notice: null })}>
            <span className="codicon codicon-close" />
          </button>
        </div>
      </div>
    );
  }
  const install = async () => {
    if (installing) return;
    installing = true;
    set({ error: null });
    try {
      await beforeInstall();
      let done = 0;
      set({ progress: { done: 0, total: 0 } });
      await update.downloadAndInstall((event) => {
        if (event.event === 'Started') set({ progress: { done: 0, total: event.data.contentLength ?? 0 } });
        else if (event.event === 'Progress') {
          done += event.data.chunkLength;
          set({ progress: { done, total: state.progress?.total ?? 0 } });
        }
      });
      await relaunch();
    } catch (e) {
      installing = false;
      set({ progress: null, error: errorText(e) });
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
          <button type="button" className="update-toast-x" data-tip="稍後再說" aria-label="關閉" onClick={dismiss}>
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
          <DialogButton onClick={dismiss}>稍後再說</DialogButton>
        </div>
      )}
    </div>
  );
}
