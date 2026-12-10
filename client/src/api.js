// Thin fetch wrapper. Cookie session (httpOnly) is sent automatically; errors surface the server's message.
export async function api(method, url, body, { raw, contentType } = {}) {
  const res = await fetch(url, { method, credentials: 'same-origin',
    headers: raw ? { 'Content-Type': contentType || 'application/octet-stream' } : body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: raw ? body : body !== undefined ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `Request failed (${res.status})`); e.status = res.status; throw e; }
  return data;
}
export const get = (u) => api('GET', u);
export const post = (u, b = {}) => api('POST', u, b);
export const patch = (u, b) => api('PATCH', u, b);
export const put = (u, b) => api('PUT', u, b);
export const del = (u) => api('DELETE', u);
export const upload = (url, file) => api('POST', url, file, { raw: true, contentType: file.type });
export const qs = (o) => { const p = new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v != null)); return p.toString() ? `?${p}` : ''; };
