// 共用對話框
//   <Dialog>：半透明背景 + 面板（標題、內容、按鈕列）
//     - Esc 只關最上面那一層（hooks.ts 的 useEscape 堆疊；裡面的輸入框、補齊清單先處理自己的 Esc）
//     - 焦點留在對話框裡（Tab 在裡面繞），關掉後回到打開前的地方
//     - 點背景：按下和放開都在背景上才算（在輸入框裡拖選到外面不會關掉）
//   ask()：在任何地方 await ask({...})，跳出確認框，回傳按下的按鈕的 value；Esc／點背景 = cancel
//   notify()：取代 window.alert
//   按鈕排法（Windows 慣例）：整排靠右，主要的在左，取消在最右；危險的動作預設焦點在取消
import { ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useEscape } from '../hooks';
import './Dialog.css';

const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

export type DialogProps = {
  title?: ReactNode;
  onClose: () => void; // Esc、×、點背景
  children: ReactNode;
  footer?: ReactNode; // 按鈕列（用 <DialogButtons>）
  width?: number | string; // 沒有 = 看內容
  height?: number | string;
  className?: string; // 加在面板上
  closeOnBackdrop?: boolean; // 預設 true
  showClose?: boolean; // 右上角 ×（有標題時預設顯示）
  label?: string; // 沒有標題時給輔助工具讀的名稱
};

export function Dialog({ title, onClose, children, footer, width, height, className, closeOnBackdrop = true, showClose = !!title, label }: DialogProps) {
  const panel = useRef<HTMLDivElement>(null);
  const downOnBackdrop = useRef(false);
  useEscape(onClose);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    // 沒有 autoFocus 的元素就聚焦面板本身，鍵盤才不會留在後面的編輯器
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus();
    return () => {
      if (before && document.contains(before)) before.focus({ preventScroll: true });
    };
  }, []);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab' || !panel.current) return;
    const all = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
    if (all.length === 0) return;
    const first = all[0];
    const last = all[all.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) (e.preventDefault(), last.focus());
    else if (!e.shiftKey && document.activeElement === last) (e.preventDefault(), first.focus());
  };
  return (
    <div
      className="dlg-backdrop"
      onMouseDown={(e) => void (downOnBackdrop.current = e.target === e.currentTarget)}
      onMouseUp={(e) => {
        if (closeOnBackdrop && downOnBackdrop.current && e.target === e.currentTarget) onClose();
        downOnBackdrop.current = false;
      }}
    >
      <div
        ref={panel}
        className={`dlg-panel${className ? ` ${className}` : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : label}
        tabIndex={-1}
        style={{ width, height }}
        onKeyDown={onKeyDown}
      >
        {(title || showClose) && (
          <div className="dlg-header">
            <div className="dlg-title">{title}</div>
            {showClose && (
              <button type="button" className="dlg-x" data-tip="關閉（Esc）" aria-label="關閉" onClick={onClose}>
                <span className="codicon codicon-close" />
              </button>
            )}
          </div>
        )}
        <div className="dlg-body">{children}</div>
        {footer && <div className="dlg-footer">{footer}</div>}
      </div>
    </div>
  );
}

// 按鈕列：left 放在最左邊（例如「全部恢復預設」），其餘靠右
export function DialogButtons({ left, children }: { left?: ReactNode; children: ReactNode }) {
  return (
    <>
      {left && <div className="dlg-footer-left">{left}</div>}
      <div className="dlg-buttons">{children}</div>
    </>
  );
}

export function DialogButton({ primary, danger, className, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean; danger?: boolean }) {
  return <button type="button" className={`dlg-btn${primary ? ' primary' : ''}${danger ? ' danger' : ''}${className ? ` ${className}` : ''}`} {...rest} />;
}

// ---- ask / notify ----
export type AskButton<T> = { label: string; value: T; primary?: boolean; danger?: boolean; detail?: string; disabled?: boolean };
type AskRequest = {
  id: number;
  title?: string;
  message: ReactNode;
  buttons: AskButton<unknown>[];
  cancel: unknown;
  resolve: (v: unknown) => void;
};
let queue: AskRequest[] = [];
let nextId = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function ask<T>(opts: { title?: string; message: ReactNode; buttons: AskButton<T>[]; cancel: T }): Promise<T> {
  return new Promise<T>((resolve) => {
    queue = [...queue, { ...opts, id: ++nextId, resolve: resolve as (v: unknown) => void } as AskRequest];
    emit();
  });
}

// 是／否：回傳 true = 按了確認的按鈕
export const confirmAsk = (message: ReactNode, opts: { title?: string; ok?: string; cancel?: string; danger?: boolean } = {}) =>
  ask<boolean>({
    title: opts.title,
    message,
    buttons: [
      { label: opts.ok ?? '確定', value: true, primary: !opts.danger, danger: opts.danger },
      { label: opts.cancel ?? '取消', value: false },
    ],
    cancel: false,
  });

export const notify = (message: ReactNode, title?: string) => ask<void>({ title, message, buttons: [{ label: '確定', value: undefined, primary: true }], cancel: undefined });

function AskDialog({ req }: { req: AskRequest }) {
  const [done, setDone] = useState(false);
  const finish = (v: unknown) => {
    if (done) return;
    setDone(true);
    queue = queue.filter((q) => q !== req);
    emit();
    req.resolve(v);
  };
  const danger = req.buttons.some((b) => b.danger);
  // 有危險的按鈕：預設焦點在最後一個（取消）；不然在主要按鈕
  const focusIndex = danger ? req.buttons.length - 1 : Math.max(0, req.buttons.findIndex((b) => b.primary));
  const detailed = req.buttons.some((b) => b.detail);
  return (
    <Dialog title={req.title} onClose={() => finish(req.cancel)} className="dlg-ask" closeOnBackdrop={!danger} label="確認">
      <div className="dlg-message">{req.message}</div>
      <div className={detailed ? 'dlg-choices' : 'dlg-buttons dlg-ask-buttons'}>
        {req.buttons.map((b, i) =>
          detailed ? (
            <button key={i} type="button" className={`dlg-choice${b.danger ? ' danger' : ''}${b.primary ? ' primary' : ''}`} disabled={b.disabled} autoFocus={i === focusIndex} onClick={() => finish(b.value)}>
              <span className="dlg-choice-label">{b.label}</span>
              {b.detail && <span className="dlg-choice-detail">{b.detail}</span>}
            </button>
          ) : (
            <DialogButton key={i} primary={b.primary} danger={b.danger} disabled={b.disabled} autoFocus={i === focusIndex} onClick={() => finish(b.value)}>
              {b.label}
            </DialogButton>
          ),
        )}
      </div>
    </Dialog>
  );
}

const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
// 放在 App 最外層一次
export function DialogHost() {
  const list = useSyncExternalStore(subscribe, () => queue);
  return (
    <>
      {list.map((req) => (
        <AskDialog key={req.id} req={req} />
      ))}
    </>
  );
}
