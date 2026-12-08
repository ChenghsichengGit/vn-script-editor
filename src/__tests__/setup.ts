// jsdom 少的瀏覽器功能（Monaco 載入時會用到）
const doc = document as unknown as Record<string, unknown>;
doc.queryCommandSupported ??= () => false;
window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
