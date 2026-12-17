import { useEffect, useState } from 'react';
import { imageError, imageFailed, imageFiles, imageSrc, pickImage, saveImageFile, useImageTick } from '../images';
import { ASSET_DRAG_TYPE, assetAt, assetLink, fieldImagePath, imageAssetNamed, linkProblem, linkedAssetName, openAsset, placeTitles, useAssets } from '../assets';
import { openImageViewer } from './ImageViewer';
import { pickImageAsset } from './AssetViewer';
import Icon from './Icon';

// 圖片欄位：值是圖片的路徑，或 [[資源名稱]]（連到資源，資源換檔或搬家都會跟著變）
export default function ImageFieldInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  useAssets(); // 資源有變就重新找連到的檔案
  const [over, setOver] = useState(false);
  const [broken, setBroken] = useState(false);
  const link = linkedAssetName(value);
  const linked = link !== null ? imageAssetNamed(link) : undefined;
  const path = fieldImagePath(value);
  useImageTick(); // 圖片檔被外部改了（版本變了）就重畫
  const src = imageSrc(path);
  useEffect(() => setBroken(false), [src]); // 換了圖、或圖片檔變了（AI 放圖、換掉同名檔案）就重新試著載入
  const set = (next: string | null) => {
    if (next === null) return;
    setBroken(false);
    onChange(next);
  };
  const choose = () => pickImage().then(set, imageError);
  const chooseAsset = () => pickImageAsset((a) => set(assetLink(a.name)));
  const saveFirst = (files: File[]) => {
    if (files.length > 0) saveImageFile(files[0]).then(set, imageError);
  };
  // 從資源區拖過來的：第一個圖片資源（還沒有檔案的也可以）
  const draggedAsset = (data: string) => {
    try {
      const rels = JSON.parse(data) as string[];
      return rels.map((r) => assetAt(r)).find((a) => a && (a.image || a.missing));
    } catch {
      return undefined;
    }
  };
  const openLinked = () => linked && openAsset(linked.path);
  return (
    <div
      className={`image-field${over ? ' drop' : ''}${value ? '' : ' empty'}`}
      tabIndex={0}
      data-tip={value || undefined}
      onPaste={(e) => {
        const files = imageFiles(e.clipboardData.files);
        if (files.length === 0) return;
        e.preventDefault();
        saveFirst(files);
      }}
      onDragOver={(e) => {
        const t = e.dataTransfer.types;
        if (!t.includes('Files') && !t.includes(ASSET_DRAG_TYPE)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = t.includes('Files') ? 'copy' : 'move';
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const data = e.dataTransfer.getData(ASSET_DRAG_TYPE);
        if (data) {
          e.preventDefault();
          e.stopPropagation();
          const a = draggedAsset(data);
          if (a) set(assetLink(a.name));
          return;
        }
        const files = imageFiles(e.dataTransfer.files);
        if (files.length === 0) return;
        e.preventDefault();
        saveFirst(files);
      }}
    >
      {value ? (
        link !== null && !path ? (
          <div className="image-field-missing">{linkProblem(link)}</div>
        ) : broken ? (
          <div className="image-field-missing">找不到圖片：{path}</div>
        ) : (
          <img className="image-field-img" src={src} alt={link ?? path} draggable={false} onError={() => (setBroken(true), imageFailed(src))} onClick={() => openImageViewer(path)} data-tip="點一下放大" />
        )
      ) : (
        <div className="image-field-placeholder-row">
          <button type="button" className="image-field-placeholder" onClick={choose}>選擇圖片，或拖進來、Ctrl+V 貼上</button>
          <button type="button" className="text-btn" onClick={chooseAsset}>從資源選…</button>
        </div>
      )}
      {value && (
        <div className="image-field-actions">
          {link !== null && (
            <button
              type="button"
              className="image-field-link"
              data-tip={linked ? `寫入的名稱：${link}\n${linked.missing ? '還沒有檔案' : linked.path}\n點一下打開這個資源` : '找不到這個資源'}
              onClick={openLinked}
              disabled={!linked}
            >
              <Icon icon="link" /> {linked ? [...placeTitles(linked), linked.note || linked.label].join(' › ') : link}
            </button>
          )}
          <button type="button" className="text-btn" onClick={choose}>換一張</button>
          <button type="button" className="text-btn" onClick={chooseAsset}>從資源選…</button>
          <button type="button" className="text-btn" onClick={() => onChange('')}>移除</button>
        </div>
      )}
    </div>
  );
}
