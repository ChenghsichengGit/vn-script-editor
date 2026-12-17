// 卡片輸出成 HTML：一個 .html 檔，圖片直接包在檔案裡（傳給別人雙擊就能看）；用瀏覽器列印可以另存 PDF（一張卡一頁）
//   版面：上面是第一張圖片（立繪）＋名稱＋簡短的欄位，下面是各分類的欄位，最後是詳細內容
//   多張卡：最前面加目錄
import { Editor } from '@tiptap/core';
import type { Card, SchemaField } from './model';
import type { SectionDef } from './sections';
import { imageSrc } from './images';
import { fieldImagePath } from './assets';
import { parseCardRefs } from './cardLinks';
import { findFont } from './fonts';
import { richExtensions } from './components/RichTextEditor';

// 輸出用的主色（淺色紙張上看得清楚的版本），對應區塊的顏色名稱
const ACCENTS: Record<string, string> = {
  red: '#b5524a',
  orange: '#b8733a',
  yellow: '#9c7f22',
  green: '#4f8a5b',
  teal: '#3f8585',
  blue: '#4a72a8',
  purple: '#6b5b95',
  gray: '#6e6e6e',
};
const SHORT = 24; // 這麼短（而且只有一行）的欄位放在名稱旁邊的小方塊

export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const RUBY = /\{([^{}|\n]+)\|([^{}\n]+)\}/g;
const plain = (s: string) => s.replace(RUBY, '$1');
// 欄位文字：標音、[文字](網址)、直接寫的網址
function inline(s: string) {
  return esc(s)
    .replace(RUBY, '<ruby>$1<rt>$2</rt></ruby>')
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>')
    .replace(/(^|[^"'>=])(https?:\/\/[^\s<]+)/g, '$1<a href="$2">$2</a>');
}
// 欄位值：每一行都是「- 」開頭 = 清單，否則一般文字（保留換行）
function fieldValue(v: string) {
  const lines = v.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length && lines.every((l) => /^\s*-\s/.test(l))) return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*-\s/, ''))}</li>`).join('')}</ul>`;
  return `<p>${lines.map(inline).join('<br>')}</p>`;
}

// 圖片讀進來變成 data: 網址（讀不到 = null，那張圖就不放）
const imageCache = new Map<string, Promise<string | null>>();
function imageData(path: string): Promise<string | null> {
  const src = imageSrc(path);
  if (!src) return Promise.resolve(null);
  if (src.startsWith('data:')) return Promise.resolve(src);
  let p = imageCache.get(src);
  if (!p) {
    p = fetch(src)
      .then((r) => (r.ok ? r.blob() : null))
      .then(
        (blob) =>
          blob &&
          new Promise<string | null>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
            reader.onerror = () => resolve(null);
            reader.readAsDataURL(blob);
          }),
      )
      .catch(() => null);
    imageCache.set(src, p);
  }
  return p;
}

// 詳細內容（Markdown）→ HTML：用和編輯器一樣的擴充功能轉，表格、螢光、標音、卡片連結、圖片都一樣
async function detailHtml(markdown: string) {
  if (!markdown.trim()) return '';
  const editor = new Editor({ extensions: richExtensions, content: markdown });
  const html = editor.getHTML();
  editor.destroy();
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  for (const img of [...doc.querySelectorAll('img')]) {
    const data = await imageData(img.getAttribute('src') ?? '');
    if (data) img.setAttribute('src', data);
    else img.replaceWith(Object.assign(doc.createElement('span'), { className: 'missing', textContent: `（找不到圖片：${img.getAttribute('src')}）` }));
  }
  return doc.body.firstElementChild!.innerHTML;
}

interface CardParts {
  card: Card;
  anchor: string;
}

async function cardHtml({ card, anchor }: CardParts, section: SectionDef, schema: SchemaField[]) {
  const spec = (key: string) => schema.find((s) => s.key === key);
  const isImage = (key: string, type?: string) => (spec(key) ? spec(key)!.type : type) === 'image';
  // 卡片欄位（[[紗季]]、[[苓]]）只寫名稱：紗季、苓
  const filled = card.fields
    .filter((f) => f.value.trim())
    .map((f) => (spec(f.key)?.type === 'card' ? { ...f, value: parseCardRefs(f.value).join('、') } : f));
  const imageFields = filled.filter((f) => isImage(f.key, f.type));
  const textFields = filled.filter((f) => !isImage(f.key, f.type));
  const images = (await Promise.all(imageFields.map(async (f) => ({ key: f.key, data: await imageData(fieldImagePath(f.value)) })))).filter((i) => i.data);
  const [portrait, ...moreImages] = images;

  // 名稱：有欄位寫成 {名稱|讀音} 就拿來當名稱的標音，那個欄位不再另外列
  const nameField = textFields.find((f) => /\{[^{}|\n]+\|[^{}\n]+\}/.test(f.value) && plain(f.value).trim() === card.name.trim());
  const rest = textFields.filter((f) => f !== nameField);
  // 分類：照欄位順序；沒有分類的欄位、或第一個分類（例如「基本」）裡短的欄位放到上面
  const groups: { name: string; fields: typeof rest }[] = [];
  for (const f of rest) {
    const name = spec(f.key)?.group ?? '';
    let g = groups.find((x) => x.name === name);
    if (!g) groups.push((g = { name, fields: [] }));
    g.fields.push(f);
  }
  const headGroup = groups.find((g) => g.name === '') ?? groups[0];
  const isShort = (v: string) => plain(v).length <= SHORT && !v.includes('\n');
  const facts = headGroup ? headGroup.fields.filter((f) => isShort(f.value)) : [];
  const blocks = groups
    .map((g) => ({ ...g, fields: g.fields.filter((f) => !facts.includes(f)) }))
    .filter((g) => g.fields.length);

  const detail = await detailHtml(card.detail);
  return `
<article class="sheet" id="${anchor}">
  <header class="hero${portrait ? '' : ' no-image'}">
    ${portrait ? `<div class="portrait"><img src="${portrait.data}" alt="${esc(portrait.key)}"></div>` : ''}
    <div class="intro">
      <div class="kind">${esc(section.title)}${card.folder ? ` › ${esc(card.folder.split('/').join(' › '))}` : ''}</div>
      <h1>${nameField ? inline(nameField.value) : esc(card.name || '（未命名）')}</h1>
      ${facts.length ? `<dl class="facts">${facts.map((f) => `<div><dt>${esc(f.key)}</dt><dd>${inline(f.value)}</dd></div>`).join('')}</dl>` : ''}
    </div>
  </header>
  <main>
    ${blocks.length ? `<section class="groups${blocks.length === 1 ? ' single' : ''}">${blocks.map((g) => `
      <div class="group">${g.name ? `<h2>${esc(g.name)}</h2>` : ''}${g.fields.map((f) => `<div class="field"><div class="k">${esc(f.key)}</div><div class="v">${fieldValue(f.value)}</div></div>`).join('')}</div>`).join('')}
    </section>` : ''}
    ${moreImages.length ? `<section class="gallery">${moreImages.map((i) => `<figure><img src="${i.data}" alt=""><figcaption>${esc(i.key)}</figcaption></figure>`).join('')}</section>` : ''}
    ${detail ? `<section class="detail">${detail}</section>` : ''}
  </main>
</article>`;
}

export interface ExportOptions {
  title: string; // 檔案的標題（一張卡 = 卡片名稱）
  section: SectionDef;
  schema: SchemaField[];
  cards: Card[];
  font: string; // 設定的「內容字型」（空白 = 預設）
}

// 區塊顏色 → 輸出用的主色
export const accentOf = (color?: string) => ACCENTS[color ?? ''] ?? ACCENTS.purple;
// 內容字型：網路字型要的 <link>，和 CSS 的 font-family
export function fontHead(font: string) {
  const web = findFont(font);
  const fontLink = web?.web
    ? `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${encodeURIComponent(web.family).replace(/%20/g, '+')}&display=swap">`
    : '';
  const family = `${font ? `${font}, ` : ''}"Microsoft JhengHei", "微軟正黑體", "Noto Sans TC", sans-serif`;
  return { fontLink, family };
}

export async function cardsToHtml({ title, section, schema, cards, font }: ExportOptions): Promise<string> {
  const accent = accentOf(section.color);
  const { fontLink, family } = fontHead(font);
  const parts = cards.map((card, i) => ({ card, anchor: `card-${i + 1}` }));
  const sheets = [];
  for (const p of parts) sheets.push(await cardHtml(p, section, schema));
  const toc =
    cards.length > 1
      ? `<nav class="sheet toc"><div class="kind">${esc(section.title)}</div><h1>${esc(title)}</h1><ol>${parts
          .map(({ card, anchor }) => `<li><a href="#${anchor}">${esc(card.name || '（未命名）')}</a>${card.folder ? `<span>${esc(card.folder.split('/').join(' › '))}</span>` : ''}</li>`)
          .join('')}</ol></nav>`
      : '';
  return `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="VN Script Editor">
<title>${esc(title)}</title>
${fontLink}
<style>
  :root { --ink: #2b2a28; --dim: #77736c; --line: #e6e1d8; --paper: #fbf9f5; --card: #fff; --accent: ${accent}; --accent-soft: color-mix(in srgb, var(--accent) 12%, white); }
  * { box-sizing: border-box; }
  html { background: #e9e6e0; }
  body { margin: 0; padding: 32px 16px; color: var(--ink); font: 15px/1.75 ${family}; }
  a { color: var(--accent); }
  .sheet { max-width: 860px; margin: 0 auto 32px; background: var(--paper); border-radius: 10px; box-shadow: 0 6px 30px rgba(0,0,0,.12); overflow: hidden; }
  .kind { font-size: 12px; letter-spacing: .2em; color: var(--accent); font-weight: 700; }
  .toc { padding: 40px 48px; }
  .toc h1 { margin: 6px 0 20px; font-size: 34px; }
  .toc ol { margin: 0; padding-left: 1.6em; columns: 2; column-gap: 40px; }
  .toc li { padding: 3px 0; break-inside: avoid; }
  .toc li span { margin-left: 8px; color: var(--dim); font-size: 12px; }
  .hero { display: grid; grid-template-columns: 300px 1fr; background: var(--card); border-bottom: 1px solid var(--line); }
  .hero.no-image { grid-template-columns: 1fr; }
  .portrait { background: linear-gradient(160deg, var(--accent-soft), #fff); display: flex; align-items: flex-end; justify-content: center; min-height: 360px; }
  .portrait img { width: 100%; max-height: 460px; object-fit: contain; object-position: bottom; }
  .intro { padding: 36px 36px 28px; display: flex; flex-direction: column; gap: 14px; }
  .no-image .intro { padding-bottom: 24px; }
  h1 { margin: 0; font-size: 40px; line-height: 1.3; letter-spacing: .04em; }
  h1 rt { font-size: 17px; letter-spacing: .1em; color: var(--accent); font-weight: 600; }
  rt { font-size: .7em; font-weight: 600; }
  .facts { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 8px; margin: 0; }
  .facts div { background: var(--paper); border: 1px solid var(--line); border-radius: 8px; padding: 8px 12px; }
  .facts dt { font-size: 12px; color: var(--dim); }
  .facts dd { margin: 0; font-weight: 600; }
  main { padding: 28px 36px 36px; display: flex; flex-direction: column; gap: 24px; }
  main:empty { display: none; }
  .groups { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; align-items: start; }
  .groups.single { grid-template-columns: 1fr; }
  .group { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 16px 20px 12px; break-inside: avoid; }
  .group h2 { margin: 0 0 10px; font-size: 14px; letter-spacing: .15em; color: var(--accent); border-bottom: 2px solid var(--accent-soft); padding-bottom: 6px; }
  .field { display: grid; grid-template-columns: 6em 1fr; gap: 10px; padding: 6px 0; border-top: 1px dashed var(--line); }
  .field:first-of-type { border-top: none; }
  .field .k { color: var(--dim); font-size: 13px; padding-top: 2px; }
  .field p, .field ul { margin: 0; }
  .field ul { padding-left: 1.1em; }
  .gallery { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 16px; }
  .gallery figure { margin: 0; background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 10px; text-align: center; break-inside: avoid; }
  .gallery img { max-width: 100%; max-height: 320px; object-fit: contain; }
  .gallery figcaption { color: var(--dim); font-size: 12px; }
  .detail { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 8px 32px 20px; }
  .detail h1 { font-size: 24px; margin: 24px 0 8px; }
  .detail h2 { font-size: 20px; margin: 26px 0 8px; padding-left: 10px; border-left: 4px solid var(--accent); }
  .detail h3 { font-size: 16px; margin: 18px 0 4px; color: var(--accent); }
  .detail p { margin: 0 0 10px; text-align: justify; }
  .detail img { max-width: 100%; border-radius: 6px; }
  .detail table { border-collapse: collapse; margin: 8px 0 14px; width: 100%; }
  .detail th, .detail td { border: 1px solid var(--line); padding: 6px 10px; text-align: left; vertical-align: top; }
  .detail th { background: var(--accent-soft); }
  .detail mark { background: #fff1a8; padding: 0 2px; }
  .detail .card-link { color: var(--accent); font-weight: 600; }
  .detail .missing { color: var(--dim); font-size: 12px; }
  .detail blockquote { margin: 0 0 10px; padding: 4px 14px; border-left: 3px solid var(--line); color: var(--dim); }
  footer { text-align: center; color: var(--dim); font-size: 12px; padding: 0 0 8px; }
  @media (max-width: 720px) {
    .hero { grid-template-columns: 1fr; } .portrait { min-height: 240px; } .groups { grid-template-columns: 1fr; } .toc ol { columns: 1; }
    main, .intro, .toc { padding-left: 20px; padding-right: 20px; }
  }
  @page { size: A4; margin: 12mm; }
  @media print {
    html, body { background: #fff; padding: 0; }
    .sheet { box-shadow: none; border-radius: 0; max-width: none; margin: 0; break-after: page; }
    .hero { grid-template-columns: 38% 1fr; }
    .group, .gallery figure, .detail h2, .detail h3 { break-inside: avoid; }
    .detail h2, .detail h3 { break-after: avoid-page; }
    footer { display: none; }
    * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  }
</style>
</head>
<body>
${toc}
${sheets.join('\n')}
<footer>由 VN Script Editor 輸出成 HTML　·　用瀏覽器列印可以另存 PDF</footer>
</body>
</html>
`;
}

// 檔名不能用的字換掉
export const htmlFileName = (name: string) => `${(name.trim() || '卡片').replace(/[\\/:*?"<>|]/g, '_')}.html`;
