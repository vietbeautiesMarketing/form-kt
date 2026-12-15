interface PagesEnv {
  API_WORKER?: {
    fetch: (request: Request) => Promise<Response>;
  };
  API_WORKER_URL?: string;
}

interface PagesContext {
  request: Request;
  env: PagesEnv;
}

const DEFAULT_WORKER_URL = 'https://miyako-packing-form.marketing-3e9.workers.dev';

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;

  // Nếu đã gắn Service Binding "API_WORKER" trên Cloudflare Pages -> gọi thẳng nội bộ
  if (env.API_WORKER) {
    return env.API_WORKER.fetch(request);
  }

  // Fallback gọi qua URL của Worker
  const baseUrl = (env.API_WORKER_URL || DEFAULT_WORKER_URL).replace(/\/+$/, '');
  const incomingUrl = new URL(request.url);
  const targetUrl = `${baseUrl}${incomingUrl.pathname}${incomingUrl.search}`;

  const headers = new Headers(request.headers);
  headers.delete('host');

  const init: RequestInit & { duplex?: 'half' } = {
    method: request.method,
    headers,
    redirect: 'manual',
  };

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = request.body;
    init.duplex = 'half';
  }

  return fetch(targetUrl, init);
}
