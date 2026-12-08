import { defineConfig } from 'vitest/config';

// 自動測試：只測純邏輯（劇本解析、檢查、補齊、預覽、卡片檔格式），不開視窗
export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.ts'],
    css: false,
    setupFiles: ['src/__tests__/setup.ts'],
  },
});
