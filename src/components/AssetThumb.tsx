import { imageFailed, imageSrc, useImageTick } from '../images';

// 資源的縮圖（資源面板、資源檢視、資源視窗）：讀不到就藏起來；圖片檔被外部改了（版本變了）就換一個新的 <img> 重新讀
export default function AssetThumb({ path, className, lazy }: { path: string; className?: string; lazy?: boolean }) {
  useImageTick();
  const src = imageSrc(path);
  return (
    <img
      key={src}
      className={className}
      src={src}
      loading={lazy ? 'lazy' : undefined}
      alt=""
      draggable={false}
      onError={(e) => {
        e.currentTarget.style.visibility = 'hidden';
        imageFailed(src);
      }}
    />
  );
}
