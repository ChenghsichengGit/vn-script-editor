// 把設定裡的外觀（畫面縮放、顏色主題、字型、各區文字大小）套到整個視窗
import { useEffect } from 'react';
import { ensureFont } from '../fonts';
import { DEFAULT_UI_FONT, Settings, textPx, withFallback } from '../settings';

export function useAppearance(settings: Settings) {
  useEffect(() => void window.api.setZoom(settings.uiZoom), [settings.uiZoom]);
  useEffect(() => {
    if (settings.theme === 'dark') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = settings.theme;
  }, [settings.theme]);
  // UI 字型、內容字型（劇本編輯器自己套內容字型，其他內容用 --content-font）
  useEffect(() => {
    const css = document.documentElement.style;
    css.setProperty('--ui-font', withFallback(settings.uiFontFamily, DEFAULT_UI_FONT));
    css.setProperty('--content-font', withFallback(settings.scriptFontFamily, DEFAULT_UI_FONT));
    void ensureFont(settings.uiFontFamily);
    void ensureFont(settings.scriptFontFamily);
  }, [settings.uiFontFamily, settings.scriptFontFamily]);
  // 各區域的文字大小（除掉 UI 大小，畫面放大時文字不跟著變）
  useEffect(() => {
    const css = document.documentElement.style;
    const card = textPx(settings, 'cardFontSize');
    css.setProperty('--card-font-size', `${card}px`);
    css.setProperty('--card-field-size', `${(card * 13) / 15}px`); // 欄位、名稱：比詳細內容小一點（預設 13 對 15）
    css.setProperty('--side-zoom', String(textPx(settings, 'sidebarFontSize') / 13)); // 側邊欄內容原本以 13px 為準
    css.setProperty('--viewer-zoom', String(textPx(settings, 'viewerFontSize') / 13));
  }, [settings.cardFontSize, settings.sidebarFontSize, settings.viewerFontSize, settings.uiZoom]);
  // 不顯示瀏覽器內建的右鍵選單（上一頁、重新整理、檢查…）；文字輸入框保留（剪下、複製、貼上）
  useEffect(() => {
    const block = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      if (!el?.closest?.('input, textarea, [contenteditable="true"]')) e.preventDefault();
    };
    window.addEventListener('contextmenu', block);
    return () => window.removeEventListener('contextmenu', block);
  }, []);
}
