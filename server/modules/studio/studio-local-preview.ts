import { BadRequestException, HttpException, PayloadTooLargeException, ValidationPipe } from '@nestjs/common';
import type { Type } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import { StudioImagesDto, StudioStartDto, StudioTaskCredentialsDto } from './studio.dto';
import { StudioService } from './studio.service';

const PREFIX = '/__studio_local_ai';
const OWNER = 'studio-local-preview';
const MAX_BODY_BYTES = 8 * 1024 * 1024;

type LocalHandler = { method: 'GET' | 'POST'; run: (body: unknown) => unknown };

function fail(response: Response, status: number, code: string, message: string): void {
  response.status(status).json({ error: { code, message } });
}

function matchesProxy(request: Request, host: string, token: Buffer): boolean {
  const ip = request.socket.remoteAddress;
  if ((ip !== '127.0.0.1' && ip !== '::ffff:127.0.0.1') || request.headers.host !== host ||
      request.headers.origin !== undefined || Object.keys(request.headers).some(name => name.startsWith('sec-fetch-'))) {
    return false;
  }
  const header = request.get('X-Cyberboard-Local-Proxy');
  if (!header || header.length !== token.length) return false;
  const candidate = Buffer.from(header);
  return candidate.length === token.length && timingSafeEqual(candidate, token);
}

async function readBody(request: Request): Promise<object> {
  const tooLarge = (): never => {
    request.resume();
    throw new PayloadTooLargeException('创作请求超过 8 MB，请减少参考图。');
  };
  if (Number(request.headers['content-length']) > MAX_BODY_BYTES) tooLarge();
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) tooLarge();
    chunks.push(chunk);
  }
  try {
    const body: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, bytes)));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {
    // Send the same message for any malformed JSON without including request content.
  }
  throw new BadRequestException('创作请求的 JSON 无效。');
}

export function registerStudioLocalPreview(app: NestExpressApplication, host: string, port: number): void {
  const sharedToken = process.env.CYBERBOARD_LOCAL_AI_PROXY_TOKEN;
  if (process.env.NODE_ENV !== 'development' || process.env.CYBERBOARD_LOCAL_PREVIEW !== '1' ||
      host !== '127.0.0.1' || !Number.isInteger(port) || port < 1 || port > 65535 ||
      !sharedToken || !/^[A-Za-z0-9_-]{43,128}$/u.test(sharedToken)) return;

  const token = Buffer.from(sharedToken);
  const expectedHost = `${host}:${port}`;
  const service = app.get(StudioService);
  const pipe = new ValidationPipe({ forbidUnknownValues: true, transform: true,
    transformOptions: { enableImplicitConversion: true } });
  async function validated<T>(body: unknown, type: Type<T>): Promise<T> {
    return await pipe.transform(body, { type: 'body', metatype: type }) as T;
  }

  const handlers = new Map<string, LocalHandler>([
    ['/health', { method: 'GET', run: () => service.health() }],
    ['/start', { method: 'POST', run: async body => service.start(OWNER, await validated(body, StudioStartDto)) }],
    ['/status', { method: 'POST', run: async body => service.status(OWNER, await validated(body, StudioTaskCredentialsDto)) }],
    ['/cancel', { method: 'POST', run: async body => service.cancel(OWNER, await validated(body, StudioTaskCredentialsDto)) }],
    ['/test', { method: 'POST', run: () => service.test(OWNER) }],
    ['/images', { method: 'POST', run: async body => service.images(OWNER, await validated(body, StudioImagesDto)) }],
  ]);

  app.use(PREFIX, (request: Request, response: Response): void => {
    response.set('Cache-Control', 'no-store');
    response.set('X-Content-Type-Options', 'nosniff');
    if (!matchesProxy(request, expectedHost, token)) {
      fail(response, 403, 'local_ai_denied', '本地创作服务只接受工作室预览请求。');
      return;
    }
    const handler = request.baseUrl === PREFIX ? handlers.get(request.url) : undefined;
    if (!handler) {
      fail(response, 404, 'local_ai_endpoint', '创作服务接口不存在。');
      return;
    }
    if (request.method !== handler.method) {
      response.set('Allow', handler.method);
      fail(response, 405, 'local_ai_method', '创作服务接口不支持此方法。');
      return;
    }

    const encoding = request.get('Content-Encoding');
    if (handler.method === 'POST' && (!request.is('application/json') || (encoding && encoding.toLowerCase() !== 'identity'))) {
      fail(response, 415, 'local_ai_content_type', '创作请求需使用未压缩的 JSON 格式。');
      return;
    }
    const run = async (): Promise<void> => {
      try {
        const body = handler.method === 'POST' ? await readBody(request) : undefined;
        const result = await handler.run(body);
        if (!response.destroyed) response.json(result);
      } catch (error: unknown) {
        if (response.destroyed) return;
        if (error instanceof PayloadTooLargeException) {
          fail(response, 413, 'local_ai_request_limit', error.message);
        } else if (error instanceof HttpException && error.getStatus() < 500) {
          fail(response, error.getStatus(), 'local_ai_request', error.message);
        } else if (error instanceof HttpException && error.getStatus() === 503) {
          fail(response, 503, 'local_ai_unavailable', error.message);
        } else {
          fail(response, 500, 'local_ai_failed', '创作服务未能完成请求，请稍后再试。');
        }
      }
    };
    void run();
  });
}
