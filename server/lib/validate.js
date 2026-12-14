// Field validation shared by the API routes (the client runs the same rules for instant feedback).
import { bad } from './http.js';

export const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/;
/** Optional email: empty → null; otherwise must look like name@domain.tld. Stored lower-case. */
export function email(v, label = 'Email') {
  if (v == null || String(v).trim() === '') return null;
  const s = String(v).trim().toLowerCase(); if (s.length > 200 || !EMAIL_RE.test(s)) throw bad(`${label} must be a valid email address, e.g. name@company.com`);
  return s;
}
/** Optional phone: digits with an optional leading +, spaces, dashes, dots or brackets; 7–15 digits (international E.164 length). */
export function phone(v, label = 'Phone number') {
  if (v == null || String(v).trim() === '') return null;
  const s = String(v).trim().replace(/\s+/g, ' ');
  if (!/^\+?[\d\s\-().]+$/.test(s)) throw bad(`${label} may contain only digits, spaces, dashes, brackets and a leading +`);
  const n = s.replace(/\D/g, '').length; if (n < 7 || n > 15) throw bad(`${label} must have between 7 and 15 digits`);
  return s;
}
export function url(v, label = 'Link') {
  if (v == null || String(v).trim() === '') return null; const s = String(v).trim();
  try { const u = new URL(/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`); if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) throw 0; return u.href; } catch { throw bad(`${label} must be a valid web address`); }
}
