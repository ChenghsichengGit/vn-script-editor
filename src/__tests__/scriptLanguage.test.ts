// 劇本語言的「現況」測試：整修前後結果要一樣
import { beforeAll, describe, expect, it } from 'vitest';
import {
  assetPathSuggest,
  bracketParts,
  bracketSuggest,
  cardRefNames,
  checkScript,
  colorCss,
  colorSpots,
  completionsAt,
  displayNameFixes,
  missingHint,
  paramValueSpots,
  parsePreviewRules,
  previewEffects,
  previewRuleText,
  refFieldStatus,
  scriptChips,
  usedParams,
  wordAfter,
  paramHint,
} from '../scriptLanguage';
import { SCRIPT, cards, loadFixture } from './fixtures';
import { nameOf, previewSteps } from '../script/previewModel';

beforeAll(loadFixture);

const lines = SCRIPT.split('\n');
const slim = (r: ReturnType<typeof completionsAt>) => ({
  from: r.from,
  mark: r.mark,
  items: r.items.map((i) => [i.label, i.insertText, i.kind, i.retrigger ? 'R' : '', i.detail ?? ''].join(' | ')),
});

describe('checkScript', () => {
  it('整份範例劇本的問題', () => expect(checkScript(lines)).toMatchSnapshot());
  it('沒問題的行不報錯', () => {
    expect(checkScript(['@bg 咖啡廳', '#show momoka 一般 center', '@wait 2', '@fade in', '@fade default #ff8800 1', '普通台詞'])).toEqual([]);
  });
  it('每行單獨檢查', () => {
    for (const l of lines) expect([l, checkScript([l])]).toMatchSnapshot();
  });
});

describe('completionsAt', () => {
  const cases = ['@', '@b', '@bg ', '@bg 咖', '@bg 咖啡廳 ', '@bg 咖啡廳 in:', '#', '#sh', '#show ', '#show momoka ', '#show momoka 一般 ', '#show momoka 一般 center ', '台詞 #', '台詞 #na', '#name ', '@fade ', '@fade default ', '@fade default r', '@flag ', '@flag true ', '\\', '\\桃', '台詞\\紗', '@wait '];
  for (const c of cases) it(JSON.stringify(c), () => expect(slim(completionsAt(c))).toMatchSnapshot());
  // complete：必填都寫了、還沒開始打下一個字 → Enter 換行
  it('complete', () => {
    const done = ['@bg 咖啡廳 ', '#show momoka 一般 center ', '@fade in ', '@flag true ', '台詞 #name momoka '];
    const notDone = ['@bg ', '@bg 咖', '#show momoka ', '@fade ', '@bg 咖啡廳 i', '@fade default ', '@wait '];
    for (const c of done) expect([c, completionsAt(c).complete]).toEqual([c, true]);
    for (const c of notDone) expect([c, !!completionsAt(c).complete]).toEqual([c, false]);
  });
});

describe('paramHint', () => {
  const cases = ['@bg ', '@bg 咖', '@bg 咖啡廳 ', '@bg 咖啡廳 in:', '#show momoka ', '@wait ', '@fade ', '@fade default red ', '台詞 #name ', '@bg', '@nope ', '// @bg '];
  for (const c of cases) it(JSON.stringify(c), () => expect(paramHint(c)).toMatchSnapshot());
});

describe('wordAfter', () => {
  it('游標後面同一個字的長度', () => {
    expect(wordAfter('de dur:2', false)).toBe(2);
    expect(wordAfter(' dur:2', false)).toBe(0);
    expect(wordAfter('', false)).toBe(0);
    expect(wordAfter('ade// 註解', false)).toBe(3);
    expect(wordAfter('花\\：台詞', true)).toBe(2);
    expect(wordAfter('花 其他', true)).toBe(1);
  });
});

describe('名稱與晶片', () => {
  it('displayNameFixes', () => {
    for (const l of ['#show 桃花 一般 center', '#show 紗季 一般 left', '台詞 #name 桃花', '#show momoka 一般 center', '@bg 咖啡廳']) expect([l, displayNameFixes(l), displayNameFixes(l, true)]).toMatchSnapshot();
  });
  it('scriptChips', () => {
    for (const l of lines) expect([l, scriptChips(l).map((c) => ({ ...c }))]).toMatchSnapshot();
  });
  it('colorSpots / colorCss', () => {
    expect(colorSpots('@fade default red 2')).toMatchSnapshot();
    expect(colorSpots('@fade default ff8800 2')).toMatchSnapshot();
    expect(['red', '#f80', 'ff8800', 'ff880080', 'nope', '#12'].map((w) => colorCss(w))).toMatchSnapshot();
  });
  it('paramValueSpots', () => {
    expect(paramValueSpots('#show momoka 一般 center #name momoka', '角色', 'momoka')).toMatchSnapshot();
  });
  it('missingHint', () => {
    for (const l of ['#show ', '#show momoka', '@fade default', '@wait', '@bg 咖啡廳']) expect([l, missingHint(l)]).toMatchSnapshot();
  });
});

describe('指令卡欄位', () => {
  const show = cards.commands[1];
  it('預覽規則', () => {
    const rules = parsePreviewRules('背景 [背景]\nCG [cg] 拿掉 [out]\n名字 [show] [角色]\n立繪 [表情] 角色 [角色] 位置 [at] 拿掉 [out]\n說話 [角色]\n亂寫的');
    expect(rules).toMatchSnapshot();
    expect(rules.map(previewRuleText)).toMatchSnapshot();
  });
  it('previewEffects', () => {
    for (const l of lines) expect([l, previewEffects(l)]).toMatchSnapshot();
  });
  it('bracketParts / bracketSuggest', () => {
    expect(bracketParts('#show [角色] [表情] [at:left/center/right] <out> <in:cut/fade：轉場>')).toMatchSnapshot();
    expect(bracketSuggest('#show [', 7)).toMatchSnapshot();
    expect(bracketSuggest('#show [x:', 9)).toMatchSnapshot();
    expect(bracketSuggest('#show <k:', 9)).toMatchSnapshot();
  });
  it('cardRefNames / usedParams', () => {
    expect(cardRefNames(show)).toMatchSnapshot();
    expect([...usedParams()]).toMatchSnapshot();
  });
  it('assetPathSuggest / refFieldStatus', () => {
    for (const [v, c] of [['資', 1], ['資源/', 3], ['資源/角色/', 6], ['資源/角色/{', 7]] as const) expect([v, assetPathSuggest(show, '表情', v, c)]).toMatchSnapshot();
    for (const v of ['資源/角色/{角色}/表情', '資源/不存在', '一般\n微笑']) expect([v, refFieldStatus(show, '表情', v)]).toMatchSnapshot();
  });
});

describe('預覽', () => {
  it('單獨一行的 # 標籤給下一句台詞（中間夾著指令也一樣）', () => {
    const { steps } = previewSteps('#name momoka\n@bg 咖啡廳\n歡迎光臨！');
    const line = steps.find((s) => s.kind === 'line');
    expect(line?.kind === 'line' && nameOf(line)).toBe('桃花');
    expect(steps[0].cmds).toEqual([]);
  });
});
