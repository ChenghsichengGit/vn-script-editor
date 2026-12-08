// 測試用的小專案：兩個角色、幾張指令卡、幾個資源
import type { Card, Schemas } from '../model';
import { assetName, type Asset, type AssetTree } from '../assets';
import { setScriptData } from '../scriptLanguage';

let nextId = 0;
export const card = (name: string, fields: [string, string][], detail = ''): Card => ({
  id: `c${++nextId}`,
  name,
  fields: fields.map(([key, value]) => ({ key, value })),
  detail,
});

export const schemas: Schemas = {
  characters: { nameParam: '角色', nameValue: '英文名', fields: [{ key: '英文名' }, { key: '年齡' }] },
  world: { fields: [{ key: '類型' }] },
  commands: { fields: [{ key: '用法' }, { key: '說明' }] },
};

export const cards = {
  characters: [card('桃花', [['英文名', 'momoka'], ['年齡', '17']]), card('紗季', [['英文名', 'saki'], ['年齡', '18']]), card('無名', [['英文名', '']])],
  world: [card('咖啡廳', [['類型', '地點']])],
  commands: [
    card('@bg', [['用法', '@bg [背景] <in:cut/fade：轉場>'], ['說明', '換背景'], ['背景', '資源/背景'], ['預覽', '背景 [背景]']]),
    card('#show', [
      ['用法', '#show [角色] [表情] [at:left/center/right] <out>'],
      ['說明', '角色出場'],
      ['表情', '資源/角色/{角色}/表情'],
      ['預覽', '立繪 [表情] 角色 [角色] 位置 [at] 拿掉 [out]\n說話 [角色]'],
    ]),
    card('#name [角色]', [['用法', ''], ['說明', '名字框'], ['預覽', '名字 [角色]']]),
    card('@wait', [['用法', '@wait [time:float]'], ['說明', '等待秒數']]),
    card('@fade', [['用法', '@fade in：淡入 [time:int?：秒]\n@fade out：淡出 [time:int?]\n@fade default [c:color] [time:int=0] ：淡到顏色'], ['說明', '淡入淡出']]),
    card('@flag', [['用法', '@flag [on:bool] <note:text>'], ['說明', '旗標']]),
  ],
};

const asset = (category: string, folder: string, file: string): Asset => ({
  name: assetName(category, folder, file),
  label: file.replace(/\.[^.]+$/, ''),
  folder,
  path: ['資源', category, ...folder.split('/').filter(Boolean), file].join('/'),
  image: true,
  duplicate: false,
  category,
  note: '',
} as Asset);

export const assets: AssetTree = {
  exists: true,
  categories: [
    { name: '背景', folders: [], assets: [asset('背景', '', '咖啡廳.png'), asset('背景', '', '街道.png')] },
    {
      name: '角色',
      folders: ['momoka', 'momoka/表情', 'saki', 'saki/表情'],
      assets: [asset('角色', 'momoka/表情', '一般.png'), asset('角色', 'momoka/表情', '微笑.png'), asset('角色', 'saki/表情', '一般.png')],
    },
  ],
};

export const loadFixture = () => setScriptData(cards, schemas, assets);

export const SCRIPT = [
  '= 序章',
  '',
  '@bg 咖啡廳 in:fade',
  '#show momoka 一般 center',
  '\\桃花\\：歡迎光臨！ #name momoka',
  '今天也是平凡的一天。',
  '== 紗季登場',
  '#show saki 一般 left',
  '紗季：早安。 #name saki',
  '#show momoka 微笑 right',
  '桃花：{早安|おはよう}！',
  '@wait 1.5',
  '@bg 不存在的背景',
  '// 註解',
  '台詞 #unknown 這行有錯',
  '@wait abc',
  '@fade default red 2',
  '@fade default notacolor',
  '@flag maybe',
  '@flag true note:hello',
  '#show momoka 哭 center',
  '#show 紗季 一般 left',
  '{壞掉的|標音',
  '#show momoka 一般 center out',
  '@bg none',
].join('\n');
