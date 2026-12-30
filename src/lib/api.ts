import type { OfflineOp } from '../shared/types.ts';

let memoryToken = '';

export function setAuthToken(token: string): void {
  memoryToken = token;
}

export function getAuthToken(): string {
  return memoryToken;
}

export class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;
  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export async function apiFetch<T = Record<string, unknown>>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'MedCount');
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const res = await fetch(url, { ...options, headers, credentials: 'include' });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = {};
  }
  if (!res.ok) {
    throw new ApiError(
      String(json.error || json.message || 'حدث خطأ في الاتصال بالخادم'),
      res.status,
      json
    );
  }
  return json as T;
}

export async function apiPost<T = Record<string, unknown>>(
  url: string,
  body: unknown
): Promise<T> {
  return apiFetch<T>(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export async function apiPut<T = Record<string, unknown>>(
  url: string,
  body: unknown
): Promise<T> {
  return apiFetch<T>(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export async function apiUpload<T = Record<string, unknown>>(
  url: string,
  file: File
): Promise<T> {
  const form = new FormData();
  form.append('originalName', file.name);
  form.append('file', file);
  return apiFetch<T>(url, { method: 'POST', body: form });
}

export async function apiUploadField<T = Record<string, unknown>>(
  url: string,
  fieldName: string,
  file: File
): Promise<T> {
  const form = new FormData();
  form.append(fieldName, file);
  return apiFetch<T>(url, { method: 'POST', body: form });
}

export async function apiDelete<T = Record<string, unknown>>(url: string): Promise<T> {
  return apiFetch<T>(url, { method: 'DELETE' });
}

export async function downloadWithAuth(url: string, fallbackName: string): Promise<void> {
  const headers = new Headers();
  headers.set('X-Requested-With', 'MedCount');
  if (memoryToken) headers.set('Authorization', `Bearer ${memoryToken}`);
  const res = await fetch(url, { headers, credentials: 'include' });
  if (!res.ok) {
    let msg = 'تعذر تحميل الملف';
    try {
      const err = await res.json();
      if (err.error) msg = String(err.error);
    } catch {
      // ignore
    }
    throw new ApiError(msg, res.status);
  }
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
}

export function uid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// Offline queue stores ONLY count operations (never auth credentials/tokens)
const OFFLINE_KEY = 'medcount_offline_ops_v1';

export function getOfflineQueue(): OfflineOp[] {
  try {
    const raw = localStorage.getItem(OFFLINE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function pushOfflineOp(op: OfflineOp): void {
  const q = getOfflineQueue();
  q.push(op);
  localStorage.setItem(OFFLINE_KEY, JSON.stringify(q));
}

export function clearOfflineQueue(): void {
  localStorage.removeItem(OFFLINE_KEY);
}

export function formatNum(n: number | null | undefined, digits = 2): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return Number(n).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  });
}
