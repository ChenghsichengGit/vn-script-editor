import { useMemo, useRef, useState } from 'react';
import Icon from './Icon';
import IconPicker, { pickerPosition } from './IconPicker';
import { dragWith, reorderAt } from '../hooks';
import { COMMANDS_ID, FILES_SECTION, SectionDef, SectionRemoval, colorVar } from '../sections';
import { sanitizeName } from '../projectFiles';
import { Dialog, DialogButton, DialogButtons, ask } from './Dialog';
import './SchemaDialog.css';

interface Row extends SectionDef {
  key: number; // React key
  isNew?: boolean;
}

export default function SectionsDialog({ sections, cardCount, onSave, onClose }: {
  sections: SectionDef[];
  cardCount: (id: string) => number; // 這個區塊目前有幾張卡（刪除時提醒用）
  onSave: (next: SectionDef[], removals: SectionRemoval[]) => void;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<Row[]>(() => sections.map((s, i) => ({ ...s, key: i })));
  const [nextKey, setNextKey] = useState(sections.length);
  const [removals, setRemovals] = useState<SectionRemoval[]>([]);
  const [picker, setPicker] = useState<{ key: number; x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const rowEls = useRef(new Map<number, HTMLDivElement>());
  const patch = (key: number, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const add = () => {
    setRows((rs) => [...rs, { key: nextKey, id: `s${Date.now().toString(36)}${nextKey}`, title: '', dir: '', icon: 'tag', isNew: true }]);
    setNextKey(nextKey + 1);
  };
  const removeRow = (row: Row, deleteFolder?: boolean) => {
    setRows((rs) => rs.filter((r) => r.key !== row.key));
    if (picker?.key === row.key) setPicker(null);
    if (!row.isNew) setRemovals((list) => [...list.filter((x) => x.id !== row.id), { id: row.id, deleteFolder: !!deleteFolder }]);
  };
  const askRemove = async (row: Row) => {
    if (row.isNew) return removeRow(row);
    const count = cardCount(row.id);
    const choice = await ask<'hide' | 'delete' | null>({
      title: `刪除區塊「${row.title}」`,
      message: `這個區塊目前有 ${count} 張卡，放在專案的「${row.dir}」資料夾。\n選完要按「儲存」才會真的改。`,
      buttons: [
        { label: '只是不在編輯器裡顯示', detail: '資料夾和卡片都留在硬碟上；之後新增同名的區塊，就會再讀回來。', value: 'hide', primary: true },
        { label: '連資料夾一起刪掉', detail: count > 0 ? `${count} 張卡會一起刪除，不能復原。` : '資料夾裡沒有卡片。', value: 'delete', danger: true },
        { label: '取消', value: null },
      ],
      cancel: null,
    });
    if (choice) removeRow(row, choice === 'delete');
  };
  const startDrag = (key: number, e: React.MouseEvent) => {
    e.preventDefault();
    setDragging(key);
    dragWith(
      (ev) => setRows((rs) => reorderAt(rs, rs.find((r) => r.key === key)!, ev.clientY, (r) => rowEls.current.get(r.key)?.getBoundingClientRect())),
      () => setDragging(null),
    );
  };
  const error = useMemo(() => {
    const dirs = new Set([FILES_SECTION.dir.toLowerCase()]);
    for (const r of rows) {
      const title = r.title.trim();
      if (!title) return '區塊名稱不能是空白';
      const dir = (r.id === COMMANDS_ID ? r.dir : sanitizeName(title)).toLowerCase();
      if (dirs.has(dir)) return `「${title}」跟其他區塊（或劇本資料夾）重複了`;
      dirs.add(dir);
    }
    return null;
  }, [rows]);
  const save = () => {
    if (error) return;
    const out: SectionDef[] = rows.map(({ key: _k, isNew: _n, ...s }) => {
      const title = s.title.trim();
      const def: SectionDef = { ...s, title, dir: s.id === COMMANDS_ID ? s.dir : sanitizeName(title) };
      const newName = s.newName?.trim();
      if (newName) def.newName = newName;
      else delete def.newName;
      if (!def.memory) delete def.memory;
      return def;
    });
    onSave(out, removals);
    onClose();
  };
  // 有改過才問：關掉前要儲存、放棄，還是繼續改
  const snapshot = JSON.stringify([rows, removals]);
  const initial = useRef(snapshot);
  const tryClose = async () => {
    if (snapshot === initial.current) return onClose();
    const choice = await ask({
      title: '區塊設定',
      message: '區塊設定改過了，還沒儲存。',
      buttons: [
        ...(error ? [] : [{ label: '儲存', value: 'save' as const, primary: true }]),
        { label: '不儲存', value: 'discard' as const },
        { label: '繼續編輯', value: 'stay' as const },
      ],
      cancel: 'stay' as const,
    });
    if (choice === 'save') save();
    else if (choice === 'discard') onClose();
  };
  const pickerRow = picker ? rows.find((r) => r.key === picker.key) : undefined;
  return (
    <Dialog
      title="區塊設定"
      onClose={() => void tryClose()}
      className="schema-panel"
      footer={
        <DialogButtons>
          <DialogButton primary disabled={!!error} onClick={save}>儲存</DialogButton>
          <DialogButton onClick={() => void tryClose()}>取消</DialogButton>
        </DialogButtons>
      }
    >
        <div spellCheck={false}>
          <div className="schema-note">左邊活動列和側邊欄的區塊。每個區塊對應專案裡一個同名資料夾，改名時資料夾也會跟著改名。按住左邊的 ⋮⋮ 可以上下拖曳排序。</div>
          <div className="schema-table">
            <div className="schema-row schema-head">
              <span className="schema-grip" />
              <span className="schema-icon" />
              <span className="schema-col">區塊名稱（資料夾）</span>
              <span className="schema-col">新項目的預設名稱</span>
              <span className="schema-memory" data-tip="勾了之後，這個區塊的卡片多一個「記憶」：什麼時候認識誰、怎麼稱呼、印象…">記憶</span>
              <span className="schema-del" />
            </div>
            <div className="schema-row">
              <span className="schema-grip" />
              <span className="schema-icon" data-tip="劇本區塊固定在最上面">
                <Icon icon={{ name: FILES_SECTION.icon, color: colorVar(FILES_SECTION.color) }} />
              </span>
              <span className="schema-col"><span className="schema-fixed">檔案（劇本）</span></span>
              <span className="schema-col" />
              <span className="schema-memory" />
              <span className="schema-del" />
            </div>
            {rows.map((r) => {
              const locked = r.id === COMMANDS_ID;
              return (
                <div
                  key={r.key}
                  className={`schema-row${dragging === r.key ? ' dragging' : ''}`}
                  ref={(el) => {
                    if (el) rowEls.current.set(r.key, el);
                    else rowEls.current.delete(r.key);
                  }}
                >
                  <span className="schema-grip" data-tip="按住上下拖曳排序" onMouseDown={(e) => startDrag(r.key, e)}><Icon icon="gripper" /></span>
                  <button
                    type="button"
                    className={`schema-icon schema-icon-btn${picker?.key === r.key ? ' open' : ''}`}
                    data-tip="選擇圖示和顏色"
                    onClick={(e) => {
                      const at = pickerPosition(e.currentTarget);
                      setPicker((p) => (p?.key === r.key ? null : { key: r.key, ...at }));
                    }}
                  >
                    <Icon icon={{ name: r.icon, color: colorVar(r.color) }} />
                  </button>
                  <span className="schema-col schema-name-cell">
                    {locked ? (
                      <span className="schema-fixed" data-tip="指令區塊跟劇本語法綁在一起，不能改名或刪除">{r.title}</span>
                    ) : (
                      <input
                        type="text"
                        className="schema-input"
                        value={r.title}
                        placeholder="例如：道具、地點"
                        autoFocus={r.isNew}
                        onChange={(e) => patch(r.key, { title: e.target.value })}
                      />
                    )}
                  </span>
                  <span className="schema-col schema-name-cell">
                    <input
                      type="text"
                      className="schema-input"
                      value={r.newName ?? ''}
                      placeholder={`新${r.title.trim() || '項目'}`}
                      onChange={(e) => patch(r.key, { newName: e.target.value })}
                    />
                  </span>
                  <span className="schema-memory">
                    {!locked && (
                      <input type="checkbox" checked={!!r.memory} data-tip="這個區塊的卡片有「記憶」" onChange={(e) => patch(r.key, { memory: e.target.checked })} />
                    )}
                  </span>
                  {locked ? (
                    <span className="schema-del" />
                  ) : (
                    <button type="button" className="schema-del" data-tip="刪除這個區塊" onClick={() => void askRemove(r)}><Icon icon="close" /></button>
                  )}
                </div>
              );
            })}
          </div>
          <button type="button" className="schema-add" onClick={add}>＋ 新增區塊</button>
          {error && <div className="schema-error">{error}</div>}
        </div>
      {picker && pickerRow && (
        <IconPicker
          x={picker.x}
          y={picker.y}
          icon={pickerRow.icon}
          color={pickerRow.color}
          allowNone={false}
          extraIcons={[['terminal', '指令'], ['files', '檔案']]}
          onChange={(p) => patch(pickerRow.key, { ...(p.icon !== undefined && { icon: p.icon }), ...('color' in p && { color: p.color }) })}
          onClose={() => setPicker(null)}
        />
      )}
    </Dialog>
  );
}
