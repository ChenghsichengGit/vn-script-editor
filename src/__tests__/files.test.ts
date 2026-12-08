// 檔案格式、劇本文件轉換、預覽、排序的「現況」測試
import { beforeAll, describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import { Node as PMNode } from '@tiptap/pm/model';
import { docToVns, vnsToDoc } from '../vnsDoc';
import { vnsExtensions } from '../components/VnsEditor';
import { parseCard, serializeCard, sanitizeName, validateName, withScriptExt } from '../projectFiles';
import { orderEntries, applySchema } from '../model';
import { assetName } from '../assets';
import { placeSprites, previewSteps, sceneAt, stateAt } from '../script/previewModel';
import { findRubies, rubyProblems } from '../ruby';
import { SCRIPT, loadFixture } from './fixtures';

beforeAll(loadFixture);

describe('vnsToDoc / docToVns 往返', () => {
  const schema = getSchema(vnsExtensions);
  const round = (src: string, eol = '\n') => docToVns(PMNode.fromJSON(schema, vnsToDoc(src)), eol);
  it('範例劇本一字不差', () => expect(round(SCRIPT)).toBe(SCRIPT));
  it('CRLF、尾端空行、縮排標題、註解標題', () => {
    const src = ['  = 縮排標題', '//== 註解的標題', '===\t小標', '台詞{漢字|かんじ}和{秘儀|アルカナ}', '  @bg 咖啡廳 // 註解', '', ''].join('\r\n');
    expect(round(src, '\r\n')).toBe(src);
  });
  it('區塊種類', () => expect(vnsToDoc(SCRIPT)).toMatchSnapshot());
});

describe('設定卡檔案', () => {
  it('parse → serialize', () => {
    const text = "---\nname: 小明\nfields:\n  - key: 年齡\n    value: '17'\n  - key: 個性\n    value: |-\n      開朗\n      迷糊\n    collapsed: true\n  - key: 立繪\n    value: '[[立繪_a]]'\n    type: image\nmemories:\n  - time: '4/12'\n    target: 小紅\n    kind: 稱呼\n    text: 那個店員\n---\n\n# 標題\n內容";
    const c = parseCard('x', '小明.md', text);
    expect(c).toMatchSnapshot();
    expect(serializeCard(c)).toMatchSnapshot();
    expect(parseCard('x', '小明.md', serializeCard(c))).toEqual(c);
  });
  it('壞掉的檔案退回成純文字', () => {
    expect(parseCard('y', '壞.md', '沒有 front matter')).toMatchSnapshot();
    expect(parseCard('y', '壞.md', '---\n: [壞\n---\n內容')).toMatchSnapshot();
  });
  it('名稱', () => {
    expect(['a/b', 'c:d*e?', '  空白  ', '#fade'].map(sanitizeName)).toMatchSnapshot();
    expect(['', 'ok', 'a/b', '..', 'con'].map(validateName)).toMatchSnapshot();
    expect(['序章', '序章.vns', 'x.txt'].map(withScriptExt)).toMatchSnapshot();
  });
  it('applySchema / orderEntries', () => {
    expect(applySchema([{ key: 'b', value: '1' }, { key: 'z', value: '2' }], [{ key: 'a', collapsed: true }, { key: 'b' }])).toMatchSnapshot();
    expect(orderEntries(['f1', 'x/f2'], ['乙', '甲', '丙'], (s) => s, ['丙', 'f2/'])).toMatchSnapshot();
  });
  it('assetName', () => {
    expect([assetName('立繪', '桃花/常服', '一般.png'), assetName('立繪', '桃花', '立繪_桃花_哭.png'), assetName('背景', '', '背景_街.jpg'), assetName('bgm', '', 'a.b.ogg')]).toMatchSnapshot();
  });
  it('標音', () => {
    expect(findRubies('{漢字|かんじ}與{a|b}')).toMatchSnapshot();
    expect(rubyProblems('{壞|')).toMatchSnapshot();
  });
});

describe('預覽', () => {
  const { steps, tail } = previewSteps(SCRIPT);
  it('步驟', () => expect({ steps, tail }).toMatchSnapshot());
  it('每一步的狀態與畫面', () => {
    for (let i = 0; i <= steps.length; i++) {
      const scene = sceneAt(steps, tail, i);
      expect([i, stateAt(steps, tail, i), scene, placeSprites(scene.sprites, scene.speaker)]).toMatchSnapshot();
    }
  });
});
