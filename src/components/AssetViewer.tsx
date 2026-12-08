// 資源的放大檢視：每個資料夾一組（照層級縮排，點標題列可以摺疊），資源排成大縮圖；可以用名稱或備註篩選，點一下開啟資源的編輯分頁
import { useRef, useState } from 'react';
import { Asset, openAsset, placeRel, placeTitles, useAssets } from '../assets';
import { imageSrc } from '../images';
import { compareZhNumeric } from '../model';
import { ASSETS_ID, sectionMeta } from '../sections';
import { eventChannel, readJSON, writeJSON } from '../hooks';
import { Dialog } from './Dialog';

const OPEN_KEY = 'vn-asset-viewer-expanded'; // 展開的資料夾（placeRel）；沒記到的都收著（新資料夾也是）
import { useCtrlWheel } from '../settings';
import Icon from './Icon';

// onPick：選圖片模式（圖片欄位的「從資源選…」）——列出圖片和還沒有檔案的資源，點一下就選它
type Request = { onPick?: (a: Asset) => void };
const channel = eventChannel<Request>('vn-open-asset-viewer');
export const openAssetViewer = () => channel.open({});
export const pickImageAsset = (onPick: (a: Asset) => void) => channel.open({ onPick });

export default function AssetViewerHost() {
  const [req, setReq] = channel.useValue();
  return req ? <AssetViewer onPick={req.onPick} onClose={() => setReq(null)} /> : null;
}

function AssetViewer({ onClose, onPick }: { onClose: () => void; onPick?: (a: Asset) => void }) {
  const tree = useAssets();
  const [filter, setFilter] = useState('');
  const boxRef = useRef<HTMLDivElement>(null);
  useCtrlWheel(boxRef, 'viewerFontSize');
  const close = () => (filter ? setFilter('') : onClose()); // Esc：先清掉篩選，再按才關
  const [expanded, setExpanded] = useState(() => new Set(Array.isArray(readJSON(OPEN_KEY)) ? (readJSON(OPEN_KEY) as string[]) : []));
  const saveExpanded = (next: Set<string>) => (setExpanded(next), writeJSON(OPEN_KEY, [...next]));
  const q = filter.trim().toLowerCase();
  const hit = (a: Asset) =>
    (!onPick || a.image || a.missing) && (!q || a.name.toLowerCase().includes(q) || a.note.toLowerCase().includes(q) || a.label.toLowerCase().includes(q));
  // 每個類別、資料夾一組，照層級排（子資料夾接在上層後面）；count 含子資料夾
  const all = tree.categories.flatMap((cat) => {
    const list = ['', ...cat.folders].map((folder) => {
      const segs = folder.split('/').filter(Boolean);
      const inside = (a: Asset) => a.folder === folder || (folder === '' ? true : a.folder.startsWith(`${folder}/`));
      return {
        key: placeRel({ category: cat.name, folder }),
        category: cat.name,
        folder,
        segs,
        assets: cat.assets.filter((a) => a.folder === folder && hit(a)),
        count: cat.assets.filter((a) => inside(a) && hit(a)).length,
      };
    });
    return list.sort((a, b) => {
      for (let i = 0; i < Math.min(a.segs.length, b.segs.length); i++) {
        const c = compareZhNumeric(a.segs[i], b.segs[i]);
        if (c) return c;
      }
      return a.segs.length - b.segs.length;
    });
  });
  // 預設收著，展開過的才記住；篩選時全部展開；沒篩選時，上層收著的就不顯示
  const isFolded = (key: string) => !q && !expanded.has(key);
  const hiddenByParent = (g: (typeof all)[number]) =>
    !q && g.segs.some((_, i) => !expanded.has(placeRel({ category: g.category, folder: g.segs.slice(0, i).join('/') })));
  const groups = all.filter((g) => g.count > 0 && !hiddenByParent(g));
  // 按住 Alt：底下所有子資料夾也一起展開／收起
  const toggle = (key: string, deep: boolean) => {
    const open = !expanded.has(key);
    const next = new Set(expanded);
    for (const k of deep ? all.map((g) => g.key).filter((k) => k === key || k.startsWith(`${key}/`)) : [key]) {
      if (open) next.add(k);
      else next.delete(k);
    }
    saveExpanded(next);
  };
  const foldAll = () => saveExpanded(new Set());
  const unfoldAll = () => saveExpanded(new Set(all.map((g) => g.key)));
  const total = tree.categories.reduce((n, c) => n + c.assets.filter((a) => !onPick || a.image || a.missing).length, 0);
  const open = (a: Asset) => {
    onClose();
    if (onPick) onPick(a);
    else openAsset(a.path);
  };
  return (
    <Dialog className="memory-viewer asset-viewer" label="資源" showClose={false} onClose={close} width="min(1200px, calc(100% - 32px))" height="min(860px, calc(100% - 32px))">
      <div className="memory-viewer-box" ref={boxRef}>
        <div className="memory-viewer-head">
          <span className="memory-viewer-title">
            <Icon icon={sectionMeta(ASSETS_ID).icon} /> {onPick ? `選擇資源圖片（${total}）` : `資源（${total}）`}
          </span>
          <span className="memory-viewer-spacer" />
          <button type="button" className="icon-btn" data-tip="全部摺疊" disabled={!!q} onClick={foldAll}><Icon icon="collapse-all" /></button>
          <button type="button" className="icon-btn" data-tip="全部展開" disabled={!!q} onClick={unfoldAll}><Icon icon="expand-all" /></button>
          <input className="asset-viewer-filter" autoFocus value={filter} placeholder="用顯示名稱或檔名篩選…" onChange={(e) => setFilter(e.target.value)} />
          <button type="button" className="icon-btn" data-tip="關閉（Esc）" onClick={onClose}><Icon icon="close" /></button>
        </div>
        <div className="memory-viewer-body">
          {groups.length === 0 && <div className="asset-viewer-empty">{q ? '沒有符合的資源。' : onPick ? '資源裡還沒有圖片。' : '還沒有資源。'}</div>}
          {groups.map((g) => (
            <div key={g.key} className="asset-viewer-group" style={{ marginLeft: g.segs.length * 18 }}>
              <button
                type="button"
                className={`asset-viewer-path${isFolded(g.key) ? ' folded' : ''}`}
                data-tip={`${isFolded(g.key) ? '展開' : '摺疊'}（按住 Alt：連底下的資料夾一起）`}
                disabled={!!q}
                onClick={(e) => toggle(g.key, e.altKey)}
              >
                <Icon icon={isFolded(g.key) ? 'chevron-right' : 'chevron-down'} />
                <Icon icon={isFolded(g.key) ? 'folder' : 'folder-opened'} />
                <b>{placeTitles(g).slice(-1)[0]}</b>{/* 照層級縮排了，只寫自己這一層 */}
                <span className="asset-viewer-count">{g.count}</span>
              </button>
              {!isFolded(g.key) && g.assets.length > 0 && (
              <div className="asset-viewer-grid">
                {g.assets.map((a) => (
                  <button
                    key={a.path}
                    type="button"
                    className={`asset-viewer-item${a.missing ? ' missing' : ''}`}
                    data-tip={`${a.note ? `${a.note}\n` : ''}寫入的名稱：${a.name}${a.missing ? '\n還沒有檔案' : `\n${a.path}`}${a.desc ? `\n\n${a.desc}` : ''}`}
                    onClick={() => open(a)}
                  >
                    <span className="asset-viewer-thumb">
                      {a.image ? (
                        <img src={imageSrc(a.path)} loading="lazy" alt="" draggable={false} onError={(e) => (e.currentTarget.style.visibility = 'hidden')} />
                      ) : a.missing ? (
                        <small>還沒有檔案</small>
                      ) : (
                        <Icon icon="file" />
                      )}
                    </span>
                    <span className="asset-viewer-note">{a.note || a.label}</span>
                    <span className="asset-viewer-name">{a.name}</span>
                  </button>
                ))}
              </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </Dialog>
  );
}
