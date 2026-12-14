import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { defineConfig } from '@lark-apaas/coding-preset-vite-react';
import { localPreviewAI } from './scripts/local-preview-ai';
import { isStudioLayout, renderStudioLayout, studioLayouts } from './shared/studio-layout';

export default defineConfig({
  plugins: [
    {
      name: 'cyberboard-local-preview',
      apply: (_config, { command }) => command === 'serve' && process.env.CYBERBOARD_LOCAL_PREVIEW === '1',
      config() {
        // 仅在客户端开启 SDK 的离线徽标开关，Vite 仍按全栈模式提供页面。
        const define = { 'process.env.MIAODA_BUILD_TARGET': JSON.stringify('standalone') };
        return {
          define,
          optimizeDeps: { rolldownOptions: { transform: { define } } },
        };
      },
      configureServer: {
        order: 'pre',
        handler(server) {
          const base = server.config.base;
          const ai = localPreviewAI(base, process.env.SERVER_PORT || '3000', process.env.CYBERBOARD_LOCAL_AI_PROXY_TOKEN);
          if (ai) server.middlewares.use(ai.handle);
          const studioIndex = path.join(server.config.publicDir, 'studio/index.html');
          const localShell = path.resolve(__dirname, 'client/src/local-preview.html');
          const layoutPages = new Map(studioLayouts.map(layout => [base + 'studio/' + layout + '.html', layout]));
          const pages = new Map([[base + 'studio/index.html', studioIndex]]);
          for (const previewPath of layoutPages.keys()) pages.set(previewPath, studioIndex);
          // The platform preset obtains its app ID from /app/<id>/. Without that
          // host, the static Studio can run directly in a same-origin iframe.
          if (!/^\/app\/[^/]+/.test(base)) {
            pages.set(base, localShell);
            pages.set(base + 'index.html', localShell);
          }

          // 本地预览直接提供工作室静态页，避免妙搭将 iframe 导航转给需要登录的 Nest 路由。
          server.middlewares.use(async (request, response, next) => {
            const [pathname, query] = (request.url || '').split('?', 2);
            const file = pathname && pages.get(pathname);
            if (!file || (request.method !== 'GET' && request.method !== 'HEAD')) {
              next();
              return;
            }

            try {
              let html = await readFile(file, 'utf8');
              const layout = layoutPages.get(pathname);
              if (layout) {
                html = renderStudioLayout(html, layout);
              } else if (file === localShell) {
                if (ai) html = html.replace('</head>', `${ai.script}</head>`);
                const requestedLayout = new URLSearchParams(query).get('layout') ?? 'floating-v2';
                if (isStudioLayout(requestedLayout)) {
                  html = html.replace('./studio/index.html', `./studio/${requestedLayout}.html`);
                }
              }
              response.writeHead(200, {
                'Cache-Control': 'no-cache',
                'Content-Type': 'text/html; charset=utf-8',
                'Content-Length': Buffer.byteLength(html),
                'Permissions-Policy': 'serial=(self), microphone=(self), camera=()',
                'X-Frame-Options': 'SAMEORIGIN',
              });
              response.end(request.method === 'HEAD' ? undefined : html);
            } catch (error) {
              next(error);
            }
          });
        },
      },
    },
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'client/src'),
    },
  },
});
