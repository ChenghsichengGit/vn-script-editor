// 指令卡「預覽」欄位：規則的讀寫，和一個指令在預覽（F5）裡的效果
import { Asset, findAsset, placeTitles } from '../assets';
import { linesOf, Usage } from './usage';
import { assetTree, paramValues } from './data';
import { findCommand, inPath, lineValueOf, matchUsages, pathSegs } from './match';

// ── 預覽效果：指令卡「預覽」欄位寫的（背景 [背景]、CG [cg]、名字 [show] [角色]、立繪 [表情] 角色 [角色] 位置 [at] 拿掉 [out]、說話 [角色]） ──
//   一行一個效果；後面可以寫好幾個參數，用第一個有填的
//   立繪：一個角色一份（「角色」參數分辨是誰；沒選就用圖片分辨），再下一次指令 = 換圖或換位置；位置填 left/center/right、左/中/右
//   劇本裡寫了「拿掉」的選項（out、out:fade）或值寫 none／off／關閉 = 拿掉
export type PreviewKind = 'bg' | 'cg' | 'name' | 'sprite' | 'speak' | 'bg-off' | 'cg-off';
export const PREVIEW_KINDS: { kind: PreviewKind; label: string; desc: string; hidden?: boolean }[] = [
  { kind: 'bg', label: '背景', desc: '換背景圖（參數的值是資源圖片）' },
  { kind: 'cg', label: 'CG', desc: '顯示 CG，蓋在背景和立繪上' },
  { kind: 'name', label: '名字', desc: '這一句的名字（設定卡的值顯示卡片名稱）' },
  { kind: 'sprite', label: '立繪', desc: '顯示立繪：一個角色一份，再下一次指令就換圖或換位置' },
  { kind: 'speak', label: '說話', desc: '誰在說話：說話者原大原色、排在最前，其他人縮小壓暗（值要跟立繪的「角色」一樣）' },
  // 舊的寫法：照樣讀得懂，選單不列
  { kind: 'cg-off', label: 'CG 關閉', desc: '拿掉 CG', hidden: true },
  { kind: 'bg-off', label: '背景 關閉', desc: '拿掉背景圖', hidden: true },
];
// who：立繪是哪個角色的參數；pos：立繪位置的參數；off：劇本寫了這個選項（out、out:fade）就拿掉
export type PreviewRule = { kind: PreviewKind; params: string[]; who?: string; pos?: string; off?: string };
const RULE_WORDS = ['角色', '位置', '拿掉'] as const;
export function parsePreviewRules(text: string): PreviewRule[] {
  const out: PreviewRule[] = [];
  for (const line of linesOf(text)) {
    const m = /^(\S+)\s*(.*)$/.exec(line);
    if (!m) continue;
    const off = /^(關閉|off)$/i.test(m[2].trim());
    const k = PREVIEW_KINDS.find((x) => x.label.split(' ')[0].toLowerCase() === m[1].toLowerCase() && x.kind.endsWith('-off') === off);
    if (!k) continue;
    if (off) {
      out.push({ kind: k.kind, params: [] });
      continue;
    }
    // 「角色 [x]」「位置 [x]」「拿掉 [x]」：關鍵字在 [ ] 外面（[角色] 這種參數名稱不算）
    const parts = ` ${m[2]}`.split(/\s+(角色|位置|拿掉)\s*(?=\[)/);
    const refs = (t = '') => [...t.matchAll(/\[([^\[\]]+)\]/g)].map((x) => x[1].trim());
    const seg: Partial<Record<(typeof RULE_WORDS)[number], string>> = {};
    for (let i = 1; i < parts.length; i += 2) seg[parts[i] as (typeof RULE_WORDS)[number]] = refs(parts[i + 1])[0];
    const r: PreviewRule = { kind: k.kind, params: refs(parts[0]) };
    if (k.kind === 'sprite') (r.who = seg['角色'] ?? ''), (r.pos = seg['位置'] ?? '');
    if (seg['拿掉'] && (k.kind === 'bg' || k.kind === 'cg' || k.kind === 'sprite')) r.off = seg['拿掉'];
    out.push(r);
  }
  return out;
}
export const previewRuleText = (r: PreviewRule) =>
  [
    PREVIEW_KINDS.find((k) => k.kind === r.kind)!.label,
    ...r.params.filter(Boolean).map((p) => `[${p}]`),
    ...(r.kind === 'sprite' && r.who ? ['角色', `[${r.who}]`] : []),
    ...(r.kind === 'sprite' && r.pos ? ['位置', `[${r.pos}]`] : []),
    ...(r.off && (r.kind === 'bg' || r.kind === 'cg' || r.kind === 'sprite') ? ['拿掉', `[${r.off}]`] : []),
  ].join(' ');

export type SpritePos = 'left' | 'center' | 'right';
export type PreviewEffect =
  | { kind: 'bg' | 'cg'; value: string; image?: string } // image：資源的路徑（找不到圖 = 沒有）
  | { kind: 'bg-off' | 'cg-off' }
  // 立繪：who = 角色（沒選角色參數 = 用圖片分辨）；沒寫的（圖片、位置）維持原樣
  | { kind: 'sprite'; who?: string; whoName?: string; value?: string; image?: string; pos?: SpritePos } // whoName：角色給人看的名稱（設定卡名稱），輸出用
  | { kind: 'sprite-off'; who?: string; whoName?: string; value?: string; pos?: SpritePos } // 都沒有 = 全部拿掉
  | { kind: 'speak'; who: string } // who 空的 = 沒有人在說話
  | { kind: 'name'; value: string; name: string }; // name：顯示的名字（設定卡的名稱）；空的 = 清掉名字
const isOff = (v: string) => /^(none|off|關閉)$/i.test(v);
const spritePos = (v = ''): SpritePos => (/^(left|l|左)$/i.test(v) ? 'left' : /^(right|r|右)$/i.test(v) ? 'right' : 'center');
// 參數值 → 圖片：先找同名類別的資源，再找任何類別裡檔名或寫入名稱一樣的圖片
//   參數欄位寫了資料夾路徑（資源/character/{角色}）：照同一行填的值，只在那個資料夾找，找不到就是沒有
//   沒寫路徑：同名的圖好幾張時，挑資料夾名稱（或備註）對到同一行別的值的（momoka、桃花）
function previewImage(u: Usage | undefined, line: string[], param: string, value: string) {
  const fits = (a: Asset) => a.image && !a.missing && (a.name === value || a.label === value);
  const all = assetTree.categories.flatMap((c) => c.assets).filter(fits);
  const pattern = u?.paths.get(param);
  if (pattern) {
    const { segs } = pathSegs(pattern, (n) => lineValueOf(u!, line, n));
    return all.find((a) => inPath(segs, [a.category, ...a.folder.split('/').filter(Boolean)]))?.path;
  }
  const own = findAsset(param, value);
  if (own?.image && !own.missing) return own.path;
  const hints = new Set<string>();
  for (const w of line) {
    const v = w.includes(':') ? w.slice(w.indexOf(':') + 1) : w;
    if (!v || v === value) continue;
    hints.add(v);
    for (const list of paramValues.values()) for (const x of list) if (x.value === v && x.title) hints.add(x.title);
  }
  const score = (a: Asset) => [a.category, ...a.folder.split('/').filter(Boolean), ...placeTitles(a)].filter((d) => hints.has(d)).length;
  return all.reduce<Asset | undefined>((best, a) => (!best || score(a) > score(best) ? a : best), undefined)?.path;
}
// 一個指令或標籤（「@bg 咖啡廳 in:fade」）在預覽裡的效果
export function previewEffects(text: string): PreviewEffect[] {
  const [name, ...words] = text.trim().split(/\s+/);
  const cmd = name ? findCommand(name) : undefined;
  if (!cmd?.preview.length) return [];
  const u = matchUsages(cmd, words)[0] ?? cmd.usages[0];
  const valueOf = (p: string) => (u ? lineValueOf(u, words, p) : undefined);
  const out: PreviewEffect[] = [];
  for (const r of parsePreviewRules(cmd.preview.join('\n'))) {
    if (r.kind === 'bg-off' || r.kind === 'cg-off') {
      out.push({ kind: r.kind });
      continue;
    }
    // 第一個有填的參數
    const param = r.params.find((p) => valueOf(p) !== undefined);
    const value = param ? valueOf(param)! : undefined;
    const removing = !!r.off && words.some((w) => w === r.off || w.startsWith(`${r.off}:`)); // 劇本寫了「拿掉」的選項（out、out:fade）
    if (r.kind === 'sprite') {
      const who = r.who ? valueOf(r.who) : undefined;
      const whoName = who !== undefined && r.who ? (paramValues.get(r.who) ?? []).find((v) => v.value === who && v.title)?.title : undefined;
      const named = { ...(who !== undefined && { who }), ...(whoName && { whoName }) };
      const posWord = r.pos ? valueOf(r.pos) : undefined;
      const pos = posWord !== undefined ? spritePos(posWord) : undefined;
      if (removing || (value !== undefined && isOff(value))) out.push({ kind: 'sprite-off', ...named, ...(value !== undefined && !isOff(value) && { value }), ...(pos && { pos }) });
      else if (who !== undefined || value !== undefined)
        out.push({ kind: 'sprite', ...named, ...(value !== undefined && param && { value, image: previewImage(u, words, param, value) }), ...(pos && { pos }) });
      continue;
    }
    if (removing) {
      if (r.kind === 'bg' || r.kind === 'cg') out.push({ kind: r.kind === 'bg' ? 'bg-off' : 'cg-off' });
      continue;
    }
    // 名字、說話沒填（只寫 #speaker）= 沒有說話者（名字會沿用到下一次，所以要明白說清掉了）
    if ((r.kind === 'name' || r.kind === 'speak') && (value === undefined || isOff(value))) {
      out.push(r.kind === 'name' ? { kind: 'name', value: '', name: '' } : { kind: 'speak', who: '' });
      continue;
    }
    if (value === undefined || !param) continue;
    if (r.kind === 'name') out.push({ kind: 'name', value, name: (paramValues.get(param) ?? []).find((v) => v.value === value && v.title)?.title ?? value });
    else if (r.kind === 'speak') out.push({ kind: 'speak', who: value });
    else if (r.kind === 'bg' || r.kind === 'cg') out.push(isOff(value) ? { kind: r.kind === 'bg' ? 'bg-off' : 'cg-off' } : { kind: r.kind, value, image: previewImage(u, words, param, value) });
  }
  return out;
}
