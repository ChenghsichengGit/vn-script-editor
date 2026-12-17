// 卡片欄位（欄位設定裡類型是「卡片」）：值寫成 [[紗季]]、[[苓]]，一張卡一個小標籤
//   編輯：後面的輸入框打字或點一下跳出卡片清單（↑↓ 選、Enter 加入），× 拿掉；點小標籤打開那張卡
//   閱讀（側邊欄、放大檢視）：CardRefChips，只畫小標籤
import { useEffect, useRef, useState } from 'react';
import { cardChoices, formatCardRefs, onLinkCardsChange, openCardById, parseCardRefs, resolveCardLink } from '../cardLinks';
import type { CardSectionId } from '../model';
import Icon from './Icon';
import './SuggestInput.css';

const useLinkCards = () => {
  const [, redraw] = useState(0);
  useEffect(() => onLinkCardsChange(() => redraw((n) => n + 1)), []);
};

function CardRefChip({ name, section, onRemove }: { name: string; section?: CardSectionId; onRemove?: () => void }) {
  const hit = resolveCardLink(name, section);
  return (
    <span
      className={`card-link card-ref-chip${hit ? '' : ' missing'}`}
      data-tip={hit ? `點一下看「${name}」` : `找不到「${name}」這張卡`}
      onClick={(e) => {
        if (!hit) return;
        e.stopPropagation();
        openCardById(hit.section, hit.id);
      }}
    >
      <Icon icon={hit ? hit.icon : 'link'} />
      <span>{name}</span>
      {onRemove && (
        <button
          type="button"
          className="card-ref-remove"
          data-tip="拿掉"
          aria-label={`拿掉 ${name}`}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
        >
          ×
        </button>
      )}
    </span>
  );
}

export function CardRefChips({ value, section }: { value: string; section?: CardSectionId }) {
  useLinkCards();
  const names = parseCardRefs(value);
  if (!names.length) return null;
  return (
    <span className="card-ref-chips">
      {names.map((n) => (
        <CardRefChip key={n} name={n} section={section} />
      ))}
    </span>
  );
}

export default function CardRefFieldInput({ value, section, self, onChange }: { value: string; section?: CardSectionId; self?: string; onChange: (value: string) => void }) {
  useLinkCards();
  const names = parseCardRefs(value);
  const [typing, setTyping] = useState('');
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const q = typing.trim().toLowerCase();
  const items = open
    ? cardChoices(section)
        .filter((c) => !names.includes(c.name) && c.name !== self && (!q || c.name.toLowerCase().includes(q)))
        .sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)))
        .slice(0, 50)
    : [];
  const at = Math.min(index, Math.max(items.length - 1, 0));
  const set = (next: string[]) => onChange(formatCardRefs(next));
  const add = (name: string) => {
    set([...names, name]);
    setTyping('');
    setIndex(0);
  };
  const box = input.current?.getBoundingClientRect();
  return (
    <div className="card-ref-field" onClick={() => input.current?.focus()}>
      {names.map((n) => (
        <CardRefChip key={n} name={n} section={section} onRemove={() => set(names.filter((x) => x !== n))} />
      ))}
      <input
        ref={input}
        className="card-ref-input"
        value={typing}
        placeholder={names.length ? '' : '加入卡片…'}
        onFocus={() => setOpen(true)}
        onBlur={() => (setOpen(false), setTyping(''))}
        onChange={(e) => (setTyping(e.target.value), setIndex(0), setOpen(true))}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length) {
            e.preventDefault();
            setIndex((at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length);
          } else if (e.key === 'Enter' || e.key === 'Tab') {
            if (items[at]) (e.preventDefault(), add(items[at].name));
            else if (typing.trim() && e.key === 'Enter') (e.preventDefault(), add(typing.trim())); // 還沒有這張卡也可以先寫
          } else if (e.key === 'Escape' && open) {
            e.stopPropagation();
            setOpen(false);
          } else if (e.key === 'Backspace' && !typing && names.length) {
            e.preventDefault();
            set(names.slice(0, -1));
          }
        }}
      />
      {open && box && items.length > 0 && (
        <div className="suggest-list" style={{ left: box.left, top: box.bottom + 2, minWidth: 200 }}>
          {items.map((c, i) => (
            <div
              key={`${c.section}:${c.name}`}
              className={`suggest-item${i === at ? ' active' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                add(c.name);
              }}
              onMouseEnter={() => setIndex(i)}
            >
              <span className="suggest-label">
                <Icon icon={c.icon} /> {c.name}
              </span>
              {c.folder && <span className="suggest-detail">{c.folder}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
