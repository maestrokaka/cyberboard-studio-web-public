import { getCsrfToken } from '@lark-apaas/client-toolkit';
import { resolveAppUrl } from '@lark-apaas/client-toolkit/utils/resolveAppUrl';

export interface StudioPlatformEndpoint {
  method: 'GET' | 'POST';
  url: string;
  timeoutMs: number;
}

export interface StudioPlatformConfiguration {
  endpoints: Readonly<Record<string, StudioPlatformEndpoint>>;
  getCsrfToken: () => string;
}

/** Pass routing and CSRF metadata only. Private creation data stays in its iframe realm. */
export function createStudioPlatform(): StudioPlatformConfiguration {
  const endpoints: Record<string, StudioPlatformEndpoint> = {
      health: { method: 'GET', url: resolveAppUrl('/api/studio/health'), timeoutMs: 20000 },
      start: { method: 'POST', url: resolveAppUrl('/api/studio/tasks'), timeoutMs: 20000 },
      status: { method: 'POST', url: resolveAppUrl('/api/studio/tasks/status'), timeoutMs: 20000 },
      cancel: { method: 'POST', url: resolveAppUrl('/api/studio/tasks/cancel'), timeoutMs: 20000 },
      test: { method: 'POST', url: resolveAppUrl('/api/studio/ai/test'), timeoutMs: 65000 },
      images: { method: 'POST', url: resolveAppUrl('/api/studio/images/prepare'), timeoutMs: 45000 },
  };
  return Object.freeze({
    endpoints: Object.freeze(endpoints),
    getCsrfToken,
  });
}
