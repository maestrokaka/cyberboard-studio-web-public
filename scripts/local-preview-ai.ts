import { randomBytes } from 'node:crypto';
import { request as requestHttp, type IncomingMessage, type ServerResponse } from 'node:http';

const methods = { health: 'GET', start: 'POST', status: 'POST', cancel: 'POST', test: 'POST', images: 'POST' } as const;

function sendError(response: ServerResponse, status: number, code: string, message: string) {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify({ error: { code, message } }));
}

export function localPreviewAI(base: string, port: string, proxyToken: string | undefined) {
  if (!proxyToken || !/^[a-f\d]{64}$/.test(proxyToken)) return undefined;
  const browserToken = randomBytes(32).toString('hex');
  const prefix = `${base}__studio_local_ai/`;
  const endpoints = Object.fromEntries(Object.entries(methods).map(([name, method]) => [name, {
    path: prefix + name,
    method,
    timeoutMs: name === 'test' ? 65_000 : name === 'images' ? 45_000 : 20_000,
  }]));
  const script = `<script>{
    const routes = ${JSON.stringify(endpoints)};
    for (const route of Object.values(routes)) route.url = new URL(route.path, location.origin).href;
    window.CyberboardMiaodaPlatform = {mode: 'local', endpoints: routes, getCsrfToken: () => ${JSON.stringify(browserToken)}};
  }</script>`;

  function handle(request: IncomingMessage, response: ServerResponse, next: () => void) {
    const pathname = request.url?.split('?', 1)[0];
    if (!pathname?.startsWith(prefix)) return next();

    const { host, origin } = request.headers;
    const socket = request.socket.remoteAddress;
    const fetchSite = request.headers['sec-fetch-site'];
    if (!host || !/^(127\.0\.0\.1|localhost)(:\d{1,5})?$/.test(host) ||
        (socket !== '127.0.0.1' && socket !== '::ffff:127.0.0.1' && socket !== '::1') ||
        (origin && origin !== `http://${host}`) || (fetchSite && fetchSite !== 'same-origin') ||
        request.headers['x-suda-csrf-token'] !== browserToken) {
      return sendError(response, 403, 'local_ai_forbidden', '本机创作会话未通过校验，请刷新工作室。');
    }

    const action = pathname.slice(prefix.length) as keyof typeof methods;
    if (!Object.hasOwn(methods, action) || request.method !== methods[action]) {
      return sendError(response, 404, 'local_ai_endpoint', '本机创作接口不存在。');
    }

    const headers: Record<string, string> = { 'X-Cyberboard-Local-Proxy': proxyToken! };
    for (const name of ['content-type', 'content-length']) {
      const value = request.headers[name];
      if (typeof value === 'string') headers[name] = value;
    }

    const upstream = requestHttp({ hostname: '127.0.0.1', port, method: methods[action],
      path: `/__studio_local_ai/${action}`, headers, timeout: 70_000 }, reply => {
      if (!reply.headers['content-type']?.startsWith('application/json')) {
        reply.resume();
        sendError(response, 502, 'local_ai_unavailable', '本机创作后台未就绪，请重新启动 Web 预览。');
        return;
      }
      response.writeHead(reply.statusCode ?? 502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      reply.on('error', () => response.destroy());
      reply.pipe(response);
    });
    upstream.on('timeout', () => upstream.destroy());
    upstream.on('error', () => sendError(response, 502, 'local_ai_unavailable', '本机创作后台未连接，请重新启动 Web 预览。'));
    request.on('error', () => upstream.destroy());
    response.on('close', () => { if (!response.writableEnded) upstream.destroy(); });
    request.pipe(upstream);
  }

  return { script, handle };
}
