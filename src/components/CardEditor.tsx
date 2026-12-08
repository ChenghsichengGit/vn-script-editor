import { useEffect, useRef, useState } from 'react';
import { Card, Field, SchemaField } from '../model';
import RichTextEditor, { toMarkdown, useRichEditor } from './RichTextEditor';
import ChangeBar from './ChangeBar';
import { changeKey, changedBlocks, externalReplaceMeta, setChangedBlocksMeta } from './ChangeHighlight';
import { blockMarks, clearFieldMark, fieldMarks, setBlockMarks, useChangeMarks } from '../changeMarks';
import Outline, { Heading } from './Outline';
import { useContextMenu } from './ContextMenu';
import ParamLineInput from './ParamLineInput';
import CardFieldRow from './CardFieldRow';
import MemoryPanel, { MemoryLinks } from './MemoryPanel';
import { FIXED_COMMAND_FIELDS, bracketSuggest, cardRefNames, commandSpecialFields } from '../scriptLanguage';
import { dragWith, reorderAt } from '../hooks';
import { useCtrlWheel } from '../settings';
import FieldGroupTabs, { groupKey, groupOf, groupsIn, useFieldGroup } from './FieldGroupTabs';

const lastPane = new Map<string, 'detail' | 'memory'>();
const PANE_EVENT = 'vn-card-pane';

export function showCardMemory(tabId: string) {
  lastPane.set(tabId, 'memory');
  window.dispatchEvent(new CustomEvent<string>(PANE_EVENT, { detail: tabId }));
}

export default function CardEditor({ card, isCommand, schemaFields, flashKeys, markKey, memory, onChange, onFieldDone }: {
  card: Card;
  markKey: string; // 這張卡的分頁 id：「外部修改」標記記在這個名字底下
  isCommand: boolean;
  schemaFields: SchemaField[];
  flashKeys?: string[]; // 剛被外部（AI）改過的欄位，亮一下；'__name' = 名稱、'__detail' = 詳細內容
  memory?: MemoryLinks; // 這個區塊有「記憶」時才有（區塊設定裡勾選）
  onChange: (patch: Partial<Card>) => void;
  onFieldDone?: (key: string) => void; // 游標離開某個欄位的內容（改完了）：例如英文名改了，問要不要替換劇本
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  useCtrlWheel(scrollRef, 'cardFontSize');
  const emitted = useRef<string[]>([]);
  const editor = useRichEditor(
    card.detail,
    (detail) => {
      emitted.current = [...emitted.current.slice(-30), detail];
      onChange({ detail });
    },
    (blocks) => setBlockMarks(markKey, blocks),
  );
  const marksVersion = useChangeMarks();
  const changedFields = fieldMarks(markKey);
  const [pane, setPaneState] = useState<'detail' | 'memory'>(() => lastPane.get(markKey) ?? 'detail');
  const setPane = (p: 'detail' | 'memory') => {
    lastPane.set(markKey, p);
    setPaneState(p);
  };
  const showMemory = !!memory && pane === 'memory';
  useEffect(() => {
    const on = (e: Event) => {
      if ((e as CustomEvent<string>).detail === markKey) setPaneState('memory');
    };
    window.addEventListener(PANE_EVENT, on);
    return () => window.removeEventListener(PANE_EVENT, on);
  }, [markKey]);
  useEffect(() => {
    if (!memory || !flashKeys) return;
    if (flashKeys.includes('__detail')) setPane('detail');
    else if (flashKeys.includes('__memories')) setPane('memory');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flashKeys]);
  const detailMarked = blockMarks(markKey).length > 0;
  const memoryMarked = changedFields.some((k) => k.startsWith('__mem:'));
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (emitted.current.includes(card.detail) || toMarkdown(editor) === card.detail) return;
    emitted.current = [];
    editor
      .chain()
      .command(({ tr }) => {
        externalReplaceMeta(tr);
        return true;
      })
      .setContent(card.detail, false)
      .run();
  }, [editor, card.detail]);
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const want = blockMarks(markKey);
    const state = changeKey.getState(editor.state);
    const cur = state ? changedBlocks(editor.state.doc, state.set) : [];
    if (cur.length === want.length && cur.every((b, i) => b === want[i])) return;
    editor.view.dispatch(setChangedBlocksMeta(editor.state.tr, want));
  }, [editor, marksVersion, card.detail]);
  const [headings, setHeadings] = useState<Heading[]>([]);
  const [active, setActive] = useState(0);
  const setField = (i: number, patch: Partial<Field>) => {
    clearFieldMark(markKey, card.fields[i].key); // 你自己改了這個欄位：「外部修改」的標記拿掉
    onChange({ fields: card.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) });
  };
  const addField = (key: string) => onChange({ fields: [...card.fields, { key, value: '' }] });
  // 拖曳排序：拖的時候只換畫面上的順序，放開才存
  const rowEls = useRef<(HTMLDivElement | null)[]>([]);
  const [order, setOrder] = useState<Field[] | null>(null);
  const [dragged, setDragged] = useState<Field | null>(null);
  const fields = order ?? card.fields;
  // 卡片自己新增的欄位（不在範本裡）：排在固定欄位底下
  const isOwn = (f: Field) => !schemaFields.some((s) => s.key === f.key);
  const startDrag = (f: Field, e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const base = card.fields;
    let list = base;
    setDragged(f);
    setOrder(base);
    dragWith(
      (ev) => {
        // 只在同一段裡換位置（固定欄位 / 自己新增的欄位）
        const rect = (t: Field) => (isOwn(t) === isOwn(f) ? rowEls.current[list.indexOf(t)]?.getBoundingClientRect() : undefined);
        const next = reorderAt(list, f, ev.clientY, rect);
        if (next !== list) setOrder((list = next));
      },
      () => {
        setDragged(null);
        setOrder(null);
        if (list !== base) onChange({ fields: list });
      },
    );
  };
  const groups = groupsIn(card.fields, schemaFields);
  const [group, setGroup] = useFieldGroup(groupKey('editor', markKey), groups);
  // AI 剛改了某個分類裡的欄位：切過去讓它看得到閃一下
  useEffect(() => {
    const hit = flashKeys?.map((k) => groupOf(schemaFields, k)).find((g) => g && g !== group);
    if (hit) setGroup(hit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flashKeys]);
  const special = isCommand ? commandSpecialFields(card) : new Map<string, string>();
  const refNames = isCommand ? cardRefNames(card) : [];
  const addMenu = useContextMenu();
  const openAddMenu = (e: React.MouseEvent) => {
    if (!isCommand) return addField('');
    const has = new Set(card.fields.map((f) => f.key));
    const item = (n: string) => ({ label: n, disabled: has.has(n), onClick: () => addField(n) });
    const params = [...special.keys()].filter((n) => !FIXED_COMMAND_FIELDS.some((f) => f.name === n));
    addMenu.below(e.currentTarget as HTMLElement, [
      ...FIXED_COMMAND_FIELDS.map((f) => item(f.name)),
      { label: '自訂參數', disabled: params.length === 0, children: params.map(item) },
      { label: '自訂欄位', onClick: () => addField('') },
    ]);
  };
  useEffect(() => {
    if (!editor) return;
    const collect = () => {
      const list: Heading[] = [];
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'heading') list.push({ level: node.attrs.level, text: node.textContent, pos });
      });
      setHeadings(list);
    };
    collect();
    editor.on('update', collect);
    return () => {
      editor.off('update', collect);
    };
  }, [editor]);
  const headingTop = (h: Heading) => {
    const el = editor?.view.nodeDOM(h.pos) as HTMLElement | null;
    const box = scrollRef.current!;
    return el ? el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop : 0;
  };
  const jumping = useRef(false);
  const onScroll = () => {
    if (jumping.current) return;
    const top = scrollRef.current!.scrollTop + 40;
    let current = 0;
    headings.forEach((h, i) => {
      if (headingTop(h) <= top) current = i;
    });
    setActive(current);
  };
  const jump = (i: number) => {
    const box = scrollRef.current!;
    setActive(i);
    jumping.current = true;
    const done = () => {
      jumping.current = false;
      box.removeEventListener('scrollend', done);
    };
    box.addEventListener('scrollend', done);
    setTimeout(done, 1000); // 保險：已經在目標位置（不會捲動）或瀏覽器不支援 scrollend 時
    box.scrollTo({ top: headingTop(headings[i]) - 12, behavior: 'smooth' });
  };
  const fieldRow = (f: Field, i: number) => (
    <CardFieldRow
      key={i}
      card={card}
      field={f}
      schemaField={schemaFields.find((x) => x.key === f.key)}
      isCommand={isCommand}
      special={special.get(f.key.trim())}
      isRef={refNames.includes(f.key.trim())}
      className={`${flashKeys?.includes(f.key) ? ' ai-flash' : ''}${changedFields.includes(f.key) ? ' ext-changed' : ''}${dragged === f ? ' dragging' : ''}`}
      rowRef={(el) => void (rowEls.current[i] = el)}
      onGrip={(e) => startDrag(f, e)}
      onSet={(patch) => setField(i, patch)}
      onRemove={() => onChange({ fields: card.fields.filter((_, j) => j !== i) })}
      onDone={() => onFieldDone?.(f.key)}
      onAddField={addField}
    />
  );
  return (
    <div
      className={`card-editor${flashKeys?.includes('__name') ? ' ai-flash-name' : ''}${flashKeys?.includes('__detail') ? ' ai-flash-detail' : ''}`}
      spellCheck={false}
      ref={scrollRef} // 整頁一起捲：滾動條在最右邊（目錄的右側），目錄固定在右上
      onScroll={onScroll}
    >
      <div className="card-editor-scroll">
        <ChangeBar markKey={markKey} />
        <div className="card-editor-inner">
          {isCommand ? (
            <ParamLineInput
              className={`card-editor-name cmd-format cmd-name${changedFields.includes('__name') ? ' ext-changed' : ''}`}
              value={card.name}
              placeholder="#指令 [參數]"
              suggest={bracketSuggest}
              onChange={(name) => {
                clearFieldMark(markKey, '__name');
                onChange({ name });
              }}
            />
          ) : (
            <input
              className={`card-editor-name${changedFields.includes('__name') ? ' ext-changed' : ''}`}
              value={card.name}
              placeholder="名稱"
              onChange={(e) => {
                clearFieldMark(markKey, '__name');
                onChange({ name: e.target.value });
              }}
            />
          )}
          <div className="card-editor-fields">
            {fields.map((f, i) => {
              if (isOwn(f) || groupOf(schemaFields, f.key)) return null; // 有分類的放到下面的分頁裡
              return fieldRow(f, i);
            })}
            <FieldGroupTabs
              groups={groups}
              current={group}
              onPick={setGroup}
              className="card-editor-groups"
              marked={(g) => changedFields.some((k) => groupOf(schemaFields, k) === g)}
            />
            {fields.map((f, i) => {
              const g = groupOf(schemaFields, f.key);
              return g && g === group ? fieldRow(f, i) : null;
            })}
            {fields.map((f, i) => (isOwn(f) ? fieldRow(f, i) : null))}
            <button className="text-btn card-editor-add" onClick={openAddMenu}>＋ 新增欄位</button>
          </div>
          {memory ? (
            <div className="card-editor-label card-pane-tabs">
              <button type="button" className={pane === 'detail' ? 'on' : ''} onClick={() => setPane('detail')}>
                詳細內容{detailMarked && pane !== 'detail' && <span className="ext-dot" data-tip="有其他人的修改" />}
              </button>
              <button type="button" className={pane === 'memory' ? 'on' : ''} onClick={() => setPane('memory')}>
                記憶{card.memories?.length ? ` (${card.memories.length})` : ''}
                {memoryMarked && pane !== 'memory' && <span className="ext-dot" data-tip="有其他人的修改" />}
              </button>
            </div>
          ) : (
            <div className="card-editor-label">詳細內容</div>
          )}
          {showMemory && (
            <MemoryPanel
              memories={card.memories ?? []}
              markKey={markKey}
              changed={changedFields}
              onChange={(memories) => onChange({ memories })}
              {...memory}
            />
          )}
          <div style={showMemory ? { display: 'none' } : undefined}><RichTextEditor editor={editor} /></div>
        </div>
      </div>
      {!showMemory && <Outline headings={headings} active={active} onJump={jump} />}
      {addMenu.element}
    </div>
  );
}
