// 卡片編輯器裡的一列欄位：拖曳把手、名稱、值（依欄位種類換輸入方式）、「⋯」選單（文字／圖片、側邊欄收合、刪除）
import { useEffect, useRef, useState } from 'react';
import { Card, Field, SchemaField } from '../model';
import { fieldIconDef } from '../fieldIcons';
import { useContextMenu } from './ContextMenu';
import ParamLineInput, { focusParamLine } from './ParamLineInput';
import Icon from './Icon';
import FieldValueInput from './FieldValueInput';
import PreviewFieldInput from './PreviewFieldInput';
import ImageFieldInput from './ImageFieldInput';
import CardRefFieldInput from './CardRefFieldInput';
import { assetPathSuggest, bracketSuggest, onScriptDataChange, refFieldStatus, sourcelessParams } from '../scriptLanguage';

interface Props {
  card: Card;
  field: Field;
  schemaField?: SchemaField; // 範本欄位：名稱、類型固定，不能刪
  isCommand: boolean;
  special?: string; // 指令卡的特殊欄位或參數：說明文字
  isRef: boolean; // 指令卡的參數欄位（值可以是資源路徑）
  className: string; // 閃一下、外部修改、拖曳中
  rowRef: (el: HTMLDivElement | null) => void;
  onGrip: (e: React.MouseEvent) => void;
  onSet: (patch: Partial<Field>) => void;
  onRemove: () => void;
  onDone?: () => void; // 游標離開這一欄的值
  onAddField?: (key: string) => void; // 指令卡「用法」下面：替還沒設定的參數新增欄位
}

export default function CardFieldRow({ card, field: f, schemaField, isCommand, special: use, isRef, className, rowRef, onGrip, onSet, onRemove, onDone, onAddField }: Props) {
  const locked = !!schemaField;
  const iconDef = fieldIconDef(schemaField);
  const tip = [use, locked ? '（範本欄位：名稱要到區塊的「欄位設定」裡改）' : ''].filter(Boolean).join('\n\n');
  const menu = useContextMenu();
  const isImage = (schemaField ? schemaField.type : f.type) === 'image';
  const isCard = schemaField?.type === 'card'; // 卡片欄位只能在欄位設定裡設定
  const openMenu = (e: React.MouseEvent) =>
    menu.below(e.currentTarget, [
      { label: f.type === 'image' ? '改成文字欄位' : '改成圖片欄位', disabled: locked, onClick: () => onSet({ type: f.type === 'image' ? undefined : 'image' }) },
      { label: f.collapsed ? '側邊欄裡展開顯示' : '側邊欄裡收合（點了才展開）', onClick: () => onSet({ collapsed: !f.collapsed }) },
      { label: locked ? '刪除欄位（範本欄位不能刪）' : '刪除欄位', disabled: locked, onClick: onRemove },
    ]);
  const key = f.key.trim();
  return (
    <div className={`card-editor-row ${className}`} ref={rowRef} data-tip={tip || undefined}>
      <span className="field-grip" data-tip="按住上下拖曳排序" onMouseDown={onGrip}>
        <Icon icon="gripper" />
      </span>
      {locked ? (
        <div className="field-key-locked">
          {iconDef ? <Icon icon={iconDef} className="field-icon" /> : <Icon icon="lock" className="field-lock" />} {f.key}
          {use && <Icon icon="sparkle" className="field-special" />}
          {f.collapsed && <Icon icon="collapse-all" className="field-folded" title="側邊欄裡收合" />}
        </div>
      ) : (
        <div className="field-key-cell">
          <input value={f.key} placeholder="欄位名稱" onChange={(e) => onSet({ key: e.target.value })} />
          {use && <Icon icon="sparkle" className="field-special" />}
          {f.collapsed && <Icon icon="collapse-all" className="field-folded" title="側邊欄裡收合" />}
        </div>
      )}
      {isCommand && key === '用法' ? (
        <UsageEditor card={card} value={f.value} onChange={(value) => onSet({ value })} onAddField={onAddField} />
      ) : isCommand && key === '預覽' ? (
        <PreviewFieldInput card={card} value={f.value} onChange={(value) => onSet({ value })} />
      ) : isImage ? (
        <ImageFieldInput value={f.value} onChange={(value) => onSet({ value })} />
      ) : isCard ? (
        <CardRefFieldInput value={f.value} section={schemaField?.cards} self={card.name.trim()} onChange={(value) => onSet({ value })} />
      ) : (
        <div className="field-value-wrap" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && onDone?.()}>
          <FieldValueInput
            value={f.value}
            onChange={(value) => onSet({ value })}
            suggest={use && isRef ? (value, caret) => assetPathSuggest(card, key, value, caret) : undefined}
          />
          {isCommand && <RefFieldNote card={card} field={f} />}
        </div>
      )}
      <button className="icon-btn field-more" data-tip="欄位選項" aria-label="欄位選項" onClick={openMenu}>
        <Icon icon="ellipsis" />
      </button>
      {menu.element}
    </div>
  );
}

// 指令卡的「用法」：一行一種寫法，Enter 在下面加一行
function UsageEditor({ card, value, onChange, onAddField }: { card: Card; value: string; onChange: (value: string) => void; onAddField?: (key: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const focusLine = useRef<number | null>(null);
  useEffect(() => {
    if (focusLine.current === null) return;
    focusParamLine(box.current?.querySelectorAll('.chip-line')[focusLine.current]);
    focusLine.current = null;
  });
  const lines = value.split('\n');
  const set = (next: string[]) => onChange(next.join('\n'));
  return (
    <div className="usage-list" ref={box}>
      {lines.map((line, j) => (
        <div className="usage-row" key={j}>
          <ParamLineInput
            className="cmd-format usage-input"
            value={line}
            placeholder="#指令 參數：說明"
            suggest={bracketSuggest}
            onChange={(v) => set(lines.map((l, k) => (k === j ? v : l)))}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              focusLine.current = j + 1;
              set([...lines.slice(0, j + 1), '', ...lines.slice(j + 1)]);
            }}
          />
          <button className="icon-btn" data-tip="刪除這種用法" onClick={() => set(lines.length > 1 ? lines.filter((_, k) => k !== j) : [''])}>
            ×
          </button>
        </div>
      ))}
      <button
        className="text-btn"
        onClick={() => {
          focusLine.current = lines.length;
          set([...lines, '']);
        }}
      >
        ＋ 新增用法
      </button>
      {onAddField && <ParamSources card={card} onAdd={onAddField} />}
    </div>
  );
}

// 用法裡還沒設定「可以填什麼」的參數：點一下新增同名欄位（寫清單或資源資料夾路徑）
function ParamSources({ card, onAdd }: { card: Card; onAdd: (key: string) => void }) {
  const missing = sourcelessParams(card);
  if (!missing.length) return null;
  return (
    <div className="usage-sources">
      <span className="usage-sources-label">這些參數還沒設定可以填什麼：</span>
      {missing.map((n) => (
        <button key={n} className="usage-source-btn" data-tip={`新增「${n}」欄位：寫可以選的值（一行一個），或資源資料夾路徑`} onClick={() => onAdd(n)}>
          [{n}] ＋
        </button>
      ))}
    </div>
  );
}

// 指令卡參數欄位下方的小字：資料夾路徑對到幾個檔案（綠）、找不到（黃）、不是路徑 = 當成清單（灰）
function RefFieldNote({ card, field }: { card: Card; field: Field }) {
  const [, redraw] = useState(0);
  useEffect(() => onScriptDataChange(() => redraw((n) => n + 1)), []); // 資源換了也要重算
  const s = refFieldStatus(card, field.key, field.value);
  if (!s) return null;
  const more = (shown: string[], total: number) => shown.join('、') + (total > shown.length ? `…（共 ${total} 個）` : '');
  const text =
    s.kind === 'path'
      ? `✓ 對到 ${s.count} 個${s.folders ? '資料夾' : '檔案'}：${more(s.sample, s.count)}${s.params.length ? `（${s.params.map((p) => `{${p}}`).join('、')} 會照同一行填的值縮小範圍）` : ''}`
      : s.kind === 'missing'
        ? '找不到符合的資料夾或檔案：這個參數不檢查'
        : `清單：只能填 ${more(s.values.slice(0, 5), s.values.length)}（要用資料夾就寫 資源/… 開頭的路徑）`;
  return <div className={`field-ref-note ${s.kind}`}>{text}</div>;
}
