export interface Notice {
  ok: boolean;
  text: string;
}

export async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || 'Có lỗi xảy ra, vui lòng thử lại');
  return data;
}

export function sendJson<T>(url: string, method: string, body: unknown): Promise<T> {
  return requestJson<T>(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function toErrorNotice(err: unknown): Notice {
  return { ok: false, text: err instanceof Error ? err.message : 'Lỗi kết nối máy chủ' };
}
