// 劇本輸出成 HTML（劇本式）：左邊一欄說話者、右邊台詞；指令翻成說明（換背景、CG、立繪…）放在台詞之間
//   跟預覽用同一套規則：#speaker 沿用到下一次、+ 行接在上一句後面、標音、\名稱\ 拿掉反斜線、註解不輸出
//   多個劇本：最前面加目錄；用瀏覽器列印可以另存 PDF（一個劇本從新的一頁開始）
import { esc, accentOf, fontHead } from './exportHtml';
import { previewSteps, POS_LABEL, type Step, type Unit } from './script/previewModel';
import type { PreviewEffect } from './script/preview';
import { findCommand } from './script/match';

export interface ScriptExport {
  name: string; // 檔名（含 .vns）
  folder: string;
  text: string;
}

// 台詞：標音畫成 <ruby>，+ 行的換行變 <br>
function unitsHtml(units: Unit[]) {
  let out = '';
  for (let i = 0; i < units.length;) {
    const u = units[i];
    if (u.text === '\n') {
      out += '<br>';
      i++;
    } else if (u.group === undefined) {
      out += esc(u.text);
      i++;
    } else {
      let j = i;
      while (j < units.length && units[j].group === u.group) j++;
      out += `<ruby>${esc(
        units
          .slice(i, j)
          .map((x) => x.text)
          .join(''),
      )}<rt>${esc(u.rt ?? '')}</rt></ruby>`;
      i = j;
    }
  }
  return out;
}

// 一個效果翻成說明（名字、說話不用：左邊那欄已經看得出是誰在說）
function effectText(e: PreviewEffect): string | null {
  const who = 'whoName' in e ? (e.whoName ?? e.who) : undefined;
  switch (e.kind) {
    case 'bg':
      return `背景：${e.value}`;
    case 'bg-off':
      return '拿掉背景';
    case 'cg':
      return `CG：${e.value}`;
    case 'cg-off':
      return '拿掉 CG';
    case 'sprite':
      return `立繪：${[who, e.value].filter(Boolean).join(' ')}${e.pos ? `（${POS_LABEL[e.pos]}）` : ''}`;
    case 'sprite-off':
      return `立繪退場：${who ?? e.value ?? (e.pos ? POS_LABEL[e.pos] : '全部')}`;
    default:
      return null;
  }
}

// 一個指令或標籤翻成說明：有預覽效果就照效果；只有名字／說話 = 不用寫；都沒有 = 指令卡的說明加上參數
function stageText(cmd: { text: string; effects: PreviewEffect[] }): string | null {
  if (cmd.effects.length) {
    const parts = cmd.effects.map(effectText).filter((x): x is string => !!x);
    return parts.length ? parts.join('、') : null;
  }
  const [name, ...args] = cmd.text.split(/\s+/);
  const desc = findCommand(name)?.description.trim();
  const rest = args.join(' ');
  return desc ? `${desc}${rest ? `：${rest}` : ''}` : cmd.text;
}

// 一個劇本的內容
function scriptBody(steps: Step[]) {
  const rows: string[] = [];
  let prevWho: string | null = null; // 上一句是誰說的（中間隔著說明或標題就重新標名字）
  const stage = (text: string | null) => {
    if (!text) return;
    rows.push(`<div class="row stage"><div></div><div>（${esc(text)}）</div></div>`);
    prevWho = null;
  };
  for (const s of steps) {
    for (const c of s.cmds) stage(stageText(c));
    if (s.kind === 'title') {
      rows.push(`<h${s.level + 1} class="scene">${esc(s.text)}</h${s.level + 1}>`);
      prevWho = null;
    } else if (s.kind === 'cmd') stage(stageText(s.cmd));
    else {
      const who = s.who;
      const name = who && who !== prevWho ? esc(who) : '';
      rows.push(`<div class="row line${who ? '' : ' narr'}"><div class="who">${name}</div><div class="say">${unitsHtml(s.units)}</div></div>`);
      prevWho = who;
    }
  }
  return rows.join('\n');
}

export function scriptsToHtml({ title, scripts, font, color }: { title: string; scripts: ScriptExport[]; font: string; color?: string }): string {
  const accent = accentOf(color);
  const { fontLink, family } = fontHead(font);
  const parts = scripts.map((f, i) => ({ ...f, title: f.name.replace(/\.vns$/i, ''), anchor: `script-${i + 1}` }));
  const toc =
    parts.length > 1
      ? `<nav class="sheet toc"><div class="kind">劇本</div><h1>${esc(title)}</h1><ol>${parts
          .map((p) => `<li><a href="#${p.anchor}">${esc(p.title)}</a>${p.folder ? `<span>${esc(p.folder.split('/').join(' › '))}</span>` : ''}</li>`)
          .join('')}</ol></nav>`
      : '';
  const sheets = parts.map(
    (p) => `
<article class="sheet" id="${p.anchor}">
  <header><div class="kind">劇本${p.folder ? ` › ${esc(p.folder.split('/').join(' › '))}` : ''}</div><h1>${esc(p.title)}</h1></header>
  <main>
${scriptBody(previewSteps(p.text).steps)}
  </main>
</article>`,
  );
  return `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="VN Script Editor">
<title>${esc(title)}</title>
${fontLink}
<style>
  :root { --ink: #2b2a28; --dim: #8a857c; --line: #e6e1d8; --paper: #fbf9f5; --accent: ${accent}; --accent-soft: color-mix(in srgb, var(--accent) 12%, white); }
  * { box-sizing: border-box; }
  html { background: #e9e6e0; }
  body { margin: 0; padding: 32px 16px; color: var(--ink); font: 16px/1.9 ${family}; }
  a { color: var(--accent); }
  .sheet { max-width: 860px; margin: 0 auto 32px; background: var(--paper); border-radius: 10px; box-shadow: 0 6px 30px rgba(0,0,0,.12); padding: 40px 56px 48px; }
  .kind { font-size: 12px; letter-spacing: .2em; color: var(--accent); font-weight: 700; }
  h1 { margin: 6px 0 28px; font-size: 32px; line-height: 1.3; letter-spacing: .06em; }
  .toc ol { margin: 0; padding-left: 1.6em; columns: 2; column-gap: 40px; }
  .toc li { padding: 3px 0; break-inside: avoid; }
  .toc li span { margin-left: 8px; color: var(--dim); font-size: 12px; }
  .scene { margin: 32px 0 14px; text-align: center; letter-spacing: .12em; color: var(--accent); }
  h2.scene { font-size: 22px; } h3.scene { font-size: 19px; } h4.scene { font-size: 17px; }
  .scene::before, .scene::after { content: '──'; margin: 0 .6em; color: var(--line); }
  .row { display: grid; grid-template-columns: 6rem minmax(0, 1fr); gap: 0 20px; break-inside: avoid; } /* rem：說明的字比較小，名字欄還是一樣寬 */
  .who { text-align: right; color: var(--accent); font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .line { margin: 3px 0; }
  .narr .say { color: #5d5a54; }
  .stage { margin: 12px 0; font-size: 13px; color: var(--dim); }
  rt { font-size: .55em; color: var(--dim); }
  footer { text-align: center; color: var(--dim); font-size: 12px; padding: 0 0 8px; }
  @media (max-width: 720px) {
    .sheet { padding: 28px 20px; } .row { grid-template-columns: 4.5rem minmax(0, 1fr); gap: 0 12px; } .toc ol { columns: 1; }
  }
  @page { size: A4; margin: 16mm 14mm; }
  @media print {
    html, body { background: #fff; padding: 0; }
    .sheet { box-shadow: none; border-radius: 0; max-width: none; margin: 0; padding: 0; break-after: page; }
    .scene { break-after: avoid-page; }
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
