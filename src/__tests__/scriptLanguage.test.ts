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
import { SCRIPT, card, cards, loadFixture } from './fixtures';
import { scriptsToHtml } from '../exportScript';
import { applyFixes, codeRenames, renameCategoryInCard, renameNamesInText, renamePathsInText, scriptRenameFixes } from '../assetRename';
import type { AssetRename } from '../assets';
import { NARRATOR_COLOR, Step, boxHistory, nameOf, previewSteps, speakerColors } from '../script/previewModel';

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

describe('資源改名跟著換', () => {
  const r = (path: string, from: string, to: string, fromLabel: string, toLabel: string): AssetRename => ({ path, from, to, fromLabel, toLabel });
  const bg = r('資源/背景/咖啡廳.png', '背景_咖啡廳', '背景_茶館', '咖啡廳', '茶館');
  const face = r('資源/角色/momoka/表情/一般.png', '角色_momoka_表情_一般', '角色_momoka_表情_開心', '一般', '開心');
  const byPath = new Map([bg, face].map((x) => [x.path, x]));
  const fixed = (l: string) => applyFixes(l, scriptRenameFixes(l, byPath));
  it('劇本：路徑參數只寫檔名', () => {
    expect(fixed('@bg 咖啡廳 in:fade')).toBe('@bg 茶館 in:fade');
    expect(fixed('#show momoka 一般 center')).toBe('#show momoka 開心 center');
  });
  it('劇本：別的資源、台詞裡剛好同名的不換', () => {
    expect(fixed('#show saki 一般 left')).toBe('#show saki 一般 left');
    expect(fixed('咖啡廳 一般')).toBe('咖啡廳 一般');
    expect(fixed('@bg 街道')).toBe('@bg 街道');
  });
  it('設定卡：整個名稱當一個詞換', () => {
    expect(renameNamesInText('[[背景_咖啡廳]] 背景:背景_咖啡廳\n背景_咖啡廳_夜 x背景_咖啡廳', [bg])).toEqual({ text: '[[背景_茶館]] 背景:背景_茶館\n背景_咖啡廳_夜 x背景_咖啡廳', count: 2 });
    expect(renameNamesInText('背景_咖啡廳', [r('p', 'a', 'a', 'a', 'a')])).toEqual({ text: '背景_咖啡廳', count: 0 });
  });
  it('類別改名：指令卡的參數名稱和路徑', () => {
    const cats = [{ path: '資源/背景', from: '背景', to: '場景' }];
    const plain = card('@bg2 [背景]', [['用法', '@bg2 [背景] <bg:[背景]> [背景?：說明] <[背景]>'], ['預覽', '背景 [背景]'], ['表情', '資源/背景/{背景}/x 資源/背景2']]);
    const r1 = renameCategoryInCard(plain, cats, '資源');
    expect(r1.name).toBe('@bg2 [場景]');
    expect(r1.fields.map((f) => f.value)).toEqual(['@bg2 [場景] <bg:[場景]> [場景?：說明] <[場景]>', '背景 [場景]', '資源/場景/{場景}/x 資源/背景2']);
    expect(r1.count).toBe(8);
    // 卡片自己有「背景」欄位：[背景] 是那個欄位，只換路徑
    const own = card('@bg', [['用法', '@bg [背景]'], ['背景', '資源/背景']]);
    expect(renameCategoryInCard(own, cats, '資源').fields.map((f) => f.value)).toEqual(['@bg [背景]', '資源/場景']);
  });
  it('設定卡裡直接寫的路徑', () => {
    const moves = [{ from: '資源/角色/momoka', to: '資源/角色/Momo' }];
    expect(renamePathsInText('資源/角色/momoka/表情/一般.png\n(資源/角色/momoka) 資源/角色/momoka2 x資源/角色/momoka 資源/角色/momoka.png', moves)).toEqual({
      text: '資源/角色/Momo/表情/一般.png\n(資源/角色/Momo) 資源/角色/momoka2 x資源/角色/momoka 資源/角色/momoka.png',
      count: 2,
    });
    expect(renamePathsInText('資源/背景/咖啡廳.png', [{ from: '資源/背景/咖啡廳.png', to: '資源/背景/茶館.png' }])).toEqual({ text: '資源/背景/茶館.png', count: 1 });
  });
  it('角色資料夾改名：代號跟著改', () => {
    const schemas = { characters: { nameParam: '角色', nameValue: '英文名', fields: [] } };
    const momoka = { ...card('桃花', [['英文名', 'momoka']]), id: 'm' };
    const saki = { ...card('紗季', [['英文名', 'saki']]), id: 's' };
    const cmds = [card('#show [角色]', [['表情', '資源/角色/{角色}/表情']])];
    const all = { characters: [momoka, saki], commands: cmds };
    const run = (from: string, to: string, c: typeof all = all) => codeRenames([{ from, to }], c, schemas, '資源', 'commands');
    expect(run('資源/角色/Momoka', '資源/角色/Momo')).toEqual([{ section: 'characters', id: 'm', cardName: '桃花', field: '英文名', param: '角色', from: 'momoka', to: 'Momo' }]);
    expect(run('資源/角色/momoka', '資源/角色/Momoka')).toEqual([{ section: 'characters', id: 'm', cardName: '桃花', field: '英文名', param: '角色', from: 'momoka', to: 'Momoka' }]);
    expect(run('資源/角色/momoka/表情', '資源/角色/momoka/臉')).toEqual([]); // 不是第一層
    expect(run('資源/角色/other', '資源/角色/x')).toEqual([]); // 沒有卡片對得到
    expect(run('資源/背景/momoka', '資源/背景/x')).toEqual([]); // 指令卡沒有用 資源/背景/{角色}
    expect(run('資源/角色/momoka', '資源/角色/x', { ...all, commands: [] })).toEqual([]);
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

  it('名字標籤沿用到下一次，只寫標籤名稱 = 清掉；「名字：台詞」只管那一句', () => {
    const { steps } = previewSteps('#name momoka\n一\n二\n紗季：三\n四\n#name\n五');
    expect(steps.map((s) => s.kind === 'line' && nameOf(s))).toEqual(['桃花', '桃花', '紗季', '桃花', '']);
  });
  const textOf = (s: Step) => (s.kind === 'line' ? s.units.map((u) => u.text).join('') : '');
  it('行頭 + 接在上一句台詞後面（全形也算），中間換行', () => {
    const { steps } = previewSteps('桃花：要喝點什麼？\n+有熱可可、\n\n＋還有蛋糕。\n紗季：好啊');
    expect(steps.map(textOf)).toEqual(['要喝點什麼？\n有熱可可、\n還有蛋糕。', '好啊']);
    expect([steps[0].source, steps[0].end]).toEqual([0, 3]);
  });
  it('上一步不是台詞時，+ 行自己一句', () => {
    const { steps } = previewSteps('= 第一章\n+開始了');
    expect(steps.map((s) => s.kind)).toEqual(['title', 'line']);
    expect(textOf(steps[1])).toBe('開始了');
  });
  it('對話框疊舊台詞：換人清空／只留最近幾句；標題清空，指令不算', () => {
    const { steps } = previewSteps('A：一\nA：二\n@bg x\nA：三\nB：四\nB：五\n= 章\nB：六');
    // 0 一、1 二、2 @bg、3 三、4 四、5 五、6 章、7 六
    expect(boxHistory(steps, 3, 'speaker', 3)).toEqual([1, 0]);
    expect(boxHistory(steps, 2, 'speaker', 3)).toEqual([1, 0]);
    expect(boxHistory(steps, 5, 'speaker', 3)).toEqual([4]);
    expect(boxHistory(steps, 5, 'keep', 3)).toEqual([4, 3]);
    expect(boxHistory(steps, 5, 'keep', 2)).toEqual([4]);
    expect(boxHistory(steps, 7, 'keep', 4)).toEqual([]);
  });
  it('劇本輸出 HTML：名字一欄（連續同一人只標一次）、指令翻成說明、標音、+ 行換行', () => {
    const html = scriptsToHtml({ title: 't', scripts: [{ name: 'a.vns', folder: '', text: '@bg 咖啡廳\n#name momoka\n{早安|おはよう}\n+今天也\n二\n@wait 1.5\n三' }], font: '' });
    expect(html).toContain('（背景：咖啡廳）');
    expect(html).toContain('（等待秒數：1.5）');
    expect(html).toContain('<ruby>早安<rt>おはよう</rt></ruby><br>今天也');
    expect(html.match(/<div class="who">桃花<\/div>/g)).toHaveLength(2); // 開頭一次、隔著 @wait 後再一次
  });
  it('說話者顏色照第一次出場的順序，旁白固定', () => {
    const colors = speakerColors(previewSteps('B：一\nA：二\n旁白\nB：三').steps);
    expect(colors.get('B')).not.toBe(colors.get('A'));
    expect(colors.get('')).toBe(NARRATOR_COLOR);
  });
});
