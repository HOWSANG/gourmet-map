import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

// 뉴스 RSS(구글 뉴스)와 Overpass 는 브라우저에서 직접 부르면 CORS 로 막히거나
// 응답 헤더를 신뢰할 수 없어서 개발 서버 프록시를 경유한다.
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    port: Number(process.env.DEV_PORT ?? 5180),
    proxy: {
      '/gnews': {
        target: 'https://news.google.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/gnews/, ''),
      },
      '/overpass': {
        target: 'https://overpass-api.de',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/overpass/, '/api'),
      },
    },
  },
  build: {
    target: 'es2022',
    // deck.gl + maplibre 는 덩치가 커서 경고 임계값만 올려 둔다.
    chunkSizeWarningLimit: 2500,
  },
});
