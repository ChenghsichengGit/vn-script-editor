// 設定卡的 .md 檔格式：開頭 YAML（名稱、欄位、記憶）＋ 後面的詳細內容
import { dump, load } from 'js-yaml';
import { Card, Field, MEMORY_KINDS, Memory } from './model';

export const FRONT_MATTER = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

export function parseCard(id: string, fileName: string, text: string): Card {
  const baseName = fileName.replace(/\.md$/i, '');
  const fallback: Card = { id, name: baseName, fields: [], detail: text };
  const m = FRONT_MATTER.exec(text);
  if (!m) return fallback;
  let meta: unknown;
  try {
    meta = load(m[1]);
  } catch {
    return fallback;
  }
  if (meta === null || typeof meta !== 'object' || Array.isArray(meta)) return fallback;
  const obj = meta as Record<string, unknown>;
  const name = obj.name != null && String(obj.name).trim() !== '' ? String(obj.name) : baseName;
  const fields: Field[] = [];
  if (Array.isArray(obj.fields)) {
    for (const f of obj.fields) {
      if (f === null || typeof f !== 'object') continue;
      const r = f as Record<string, unknown>;
      const field: Field = { key: r.key == null ? '' : String(r.key), value: r.value == null ? '' : String(r.value) };
      if (r.collapsed === true) field.collapsed = true;
      if (r.type === 'image') field.type = 'image';
      fields.push(field);
    }
  }
  const memories: Memory[] = [];
  if (Array.isArray(obj.memories)) {
    const str = (v: unknown) => (v == null ? '' : String(v));
    for (const x of obj.memories) {
      if (x === null || typeof x !== 'object') continue;
      const r = x as Record<string, unknown>;
      const kind = MEMORY_KINDS.find((k) => k === r.kind) ?? '事件';
      memories.push({ time: str(r.time), target: str(r.target), kind, text: str(r.text), source: str(r.source) });
    }
  }
  const detail = text.slice(m[0].length).replace(/^\r?\n/, '');
  return { id, name, fields, detail, ...(memories.length > 0 && { memories }) };
}

export function serializeCard(card: Card): string {
  const fields = card.fields.map((f) => {
    const out: Record<string, unknown> = { key: f.key, value: f.value };
    if (f.collapsed) out.collapsed = true; // 沒摺疊就不寫
    if (f.type === 'image') out.type = 'image'; // 文字欄位不寫
    return out;
  });
  const memories = (card.memories ?? []).map((mem) => {
    const out: Record<string, string> = { time: mem.time, target: mem.target, kind: mem.kind, text: mem.text, source: mem.source };
    for (const k of ['time', 'target', 'source'] as const) if (!out[k]) delete out[k];
    return out;
  });
  const yaml = dump({ name: card.name, fields, ...(memories.length > 0 && { memories }) }, { lineWidth: -1 });
  return `---\n${yaml}---\n\n${card.detail}`;
}
