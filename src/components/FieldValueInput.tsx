import { useLayoutEffect, useRef, useState } from 'react';
import { hasList, listKey } from '../listText';
import FieldText from './FieldText';
import type { Suggestion, SuggestResult } from './SuggestInput';
import './SuggestInput.css';

interface Props {
  value: string;
  onChange: (value: string) => void;
  suggest?: (value: string, caret: number) => SuggestResult | null; // 打字時跳出的清單（指令卡參數欄位的資料夾路徑）
}

export default function FieldValueInput({ value, onChange, suggest }: Props) {
  const [editing, setEditing] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const pendingCursor = useRef<number | null>(null);
  const [list, setList] = useState<(SuggestResult & { index: number; box: DOMRect }) | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && pendingCursor.current !== null) {
      el.setSelectionRange(pendingCursor.current, pendingCursor.current);
      pendingCursor.current = null;
    }
  });
  const refresh = (text: string, caret: number) => {
    const r = suggest?.(text, caret);
    setList(r && r.items.length > 0 && ref.current ? { ...r, index: 0, box: ref.current.getBoundingClientRect() } : null);
  };
  const apply = (item: Suggestion) => {
    if (!list) return;
    const next = value.slice(0, list.from) + item.insert + value.slice(list.to);
    pendingCursor.current = list.from + item.insert.length;
    onChange(next);
    refresh(next, pendingCursor.current); // 資源/ 之後接著列下一層
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (list && !e.nativeEvent.isComposing) {
      const n = list.items.length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        return setList({ ...list, index: (list.index + (e.key === 'ArrowDown' ? 1 : n - 1)) % n });
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        return apply(list.items[list.index]);
      }
      if (e.key === 'Escape') {
        e.stopPropagation(); // 只關清單
        return setList(null);
      }
    }
    if (e.key !== 'Enter' && e.key !== 'Backspace') return;
    if (e.nativeEvent.isComposing || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
    const el = e.currentTarget;
    if (el.selectionStart !== el.selectionEnd) return;
    const r = listKey(el.value, el.selectionStart, e.key);
    if (!r) return;
    e.preventDefault();
    pendingCursor.current = r.cursor;
    onChange(r.text);
  };
  if (!editing && hasList(value)) {
    return (
      <div className="field-value-view" tabIndex={0} data-tip="點一下編輯" onClick={() => setEditing(true)} onFocus={() => setEditing(true)}>
        <FieldText text={value} />
      </div>
    );
  }
  return (
    <>
      <textarea
        ref={ref}
        rows={1}
        value={value}
        placeholder="內容（行首打「- 」或「1. 」變成條列）"
        autoFocus={editing}
        onFocus={() => setEditing(true)}
        onBlur={() => (setEditing(false), setList(null))}
        onKeyDown={onKeyDown}
        onChange={(e) => {
          onChange(e.target.value);
          refresh(e.target.value, e.target.selectionStart ?? e.target.value.length);
        }}
      />
      {list && (
        <div className="suggest-list" style={{ left: list.box.left, top: list.box.bottom + 2, minWidth: Math.min(list.box.width, 360) }}>
          {list.items.map((item, i) => (
            <div
              key={item.label}
              className={`suggest-item${i === list.index ? ' active' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                apply(item);
              }}
              onMouseEnter={() => setList({ ...list, index: i })}
            >
              <span className="suggest-label">{item.label}</span>
              {item.detail && <span className="suggest-detail">{item.detail}</span>}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
