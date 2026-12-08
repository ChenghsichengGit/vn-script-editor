// 補齊清單的篩選和排序
import { describe, expect, it } from 'vitest';
import { filterCompletions } from '../components/VnsCompletion';
import type { ScriptCompletion } from '../scriptLanguage';

const item = (label: string, extra: Partial<ScriptCompletion> = {}): ScriptCompletion => ({ kind: 'value', label, detail: '', insertText: label, retrigger: false, ...extra });
const labels = (list: ScriptCompletion[]) => list.map((c) => c.label);

describe('filterCompletions', () => {
  const items = [item('xfade'), item('fadein'), item('fade'), item('bg_a', { display: '教室', filterText: 'bg_a 教室' }), item('bg_b', { display: '走廊fa' })];
  it('一模一樣 > 開頭 > 顯示名稱開頭 > 含有', () => {
    expect(labels(filterCompletions(items, 'fa'))).toEqual(['fadein', 'fade', 'xfade', 'bg_b']);
    expect(labels(filterCompletions(items, 'fade'))).toEqual(['fade', 'fadein', 'xfade']);
  });
  it('顯示名稱、備註也搜得到', () => {
    expect(labels(filterCompletions(items, '教'))).toEqual(['bg_a']);
  });
  it('只剩一模一樣的就不跳', () => {
    expect(filterCompletions([item('fade')], 'fade')).toEqual([]);
  });
  it('沒打字照原本順序', () => {
    expect(labels(filterCompletions(items, ''))).toEqual(labels(items));
  });
});
