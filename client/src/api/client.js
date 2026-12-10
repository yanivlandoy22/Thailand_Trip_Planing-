// Thin fetch wrapper. In dev, Vite proxies /api to the Express server.
// In production the server serves the client, so /api is same-origin.
// VITE_API_URL overrides for split deployments (Netlify client + Render server).
import { useAuthStore } from '../store/authStore';
import { useUiStore } from '../store/uiStore';
import { withRetry, RetryableError, isRetryableStatus, resolveApiBase } from '../utils/retry';

const BASE = resolveApiBase(import.meta.env.VITE_API_URL);
const WAKING_AFTER_MS = 3000;

// Fire-and-forget ping on app load so a sleeping Render server starts waking
// before the first real request.
export function warmUpServer() {
  fetch(`${BASE}/health`).catch(() => {});
}

// Render's free tier sleeps and answers a sleeping service with an HTML
// "loading" page (HTTP 200). Before any mutation/upload (never auto-retried),
// make sure the API really answers JSON, polling /health while it wakes.
let lastAlive = 0;
const AWAKE_TTL_MS = 4 * 60 * 1000;
const WAKE_DELAYS = [1500, 2500, 4000, 6000, 8000, 10000, 12000, 15000];

async function pingHealth() {
  try {
    const res = await fetch(`${BASE}/health`, { cache: 'no-store' });
    const json = await res.json();
    if (json && json.ok) return;
  } catch {
    /* fall through */
  }
  throw new RetryableError('השרת מתעורר');
}

async function ensureAwake() {
  if (Date.now() - lastAlive < AWAKE_TTL_MS) return;
  await withRetry(pingHealth, { delays: WAKE_DELAYS });
  lastAlive = Date.now();
}

async function attempt(path, { method, body, formData }) {
  const headers = {};
  const token = useAuthStore.getState().token;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';

  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers,
      body: formData || (body ? JSON.stringify(body) : undefined),
    });
  } catch {
    throw new RetryableError('אין חיבור לשרת — בדקו את החיבור לאינטרנט');
  }

  let data = {};
  let parsedOk = false;
  let rawText = '';
  try {
    rawText = await res.text();
    data = JSON.parse(rawText);
    parsedOk = true;
  } catch {
    /* empty or non-JSON body */
  }

  if (!res.ok) {
    if (isRetryableStatus(res.status)) throw new RetryableError('השרת מתעורר — נסו שוב בעוד רגע');
    if (res.status === 401) useAuthStore.getState().handleUnauthorized();
    throw new Error(data.error || 'אירעה שגיאה — נסו שוב');
  }
  // A 2xx that isn't JSON (e.g. an HTML page from a misrouted /api call) is a failure.
  if (!parsedOk) {
    const snippet = rawText.replace(/\s+/g, ' ').trim().slice(0, 400) || '(ריקה)';
    // Almost always the sleeping-server HTML page: retryable for GETs.
    console.error('Invalid API response body:', rawText);
    throw new RetryableError(`תשובה לא תקינה מהשרת (HTTP ${res.status}, ${method} ${path}): ${snippet}`);
  }
  lastAlive = Date.now();
  return data;
}

async function request(path, { method = 'GET', body, formData } = {}) {
  // Show "server is waking up" if a request is still pending after 3s.
  const { beginSlow, endSlow } = useUiStore.getState();
  let slow = false;
  const timer = setTimeout(() => {
    slow = true;
    beginSlow();
  }, WAKING_AFTER_MS);

  try {
    // Only idempotent GETs are auto-retried — never mutations or uploads.
    // Those instead wait for the server to be awake BEFORE being sent once.
    if (method !== 'GET') {
      try {
        await ensureAwake();
      } catch {
        /* still asleep after ~60s: send anyway, the error surfaces below */
      }
    }
    return await withRetry(() => attempt(path, { method, body, formData }), {
      delays: method === 'GET' ? undefined : [],
    });
  } finally {
    clearTimeout(timer);
    if (slow) endSlow();
  }
}

export const api = {
  getTrip: () => request('/trip'),

  createBooking: (booking) => request('/bookings', { method: 'POST', body: booking }),
  updateBooking: (id, patch) => request(`/bookings/${id}`, { method: 'PUT', body: patch }),
  deleteBooking: (id) => request(`/bookings/${id}`, { method: 'DELETE' }),

  parseText: (text) => request('/parse/text', { method: 'POST', body: { text } }),
  backfillDates: () => request('/bookings/backfill-dates', { method: 'POST' }),

  uploadTicket: (id, file) => {
    const formData = new FormData();
    formData.append('file', file);
    return request(`/bookings/${id}/ticket`, { method: 'POST', formData });
  },
  deleteTicket: (id) => request(`/bookings/${id}/ticket`, { method: 'DELETE' }),
  // Always fetched fresh per click — signed URLs are short-lived, never cache.
  getTicketUrl: (id, { download } = {}) =>
    request(`/bookings/${id}/ticket-url${download ? '?download=1' : ''}`),
  parsePdf: (file) => {
    const formData = new FormData();
    formData.append('file', file);
    return request('/parse/pdf', { method: 'POST', formData });
  },

  addChecklistItem: (label, sub) => request('/checklist', { method: 'POST', body: { label, sub } }),
  updateChecklistItem: (id, patch) => request(`/checklist/${id}`, { method: 'PUT', body: patch }),
  deleteChecklistItem: (id) => request(`/checklist/${id}`, { method: 'DELETE' }),

  addParticipant: (name) => request('/participants', { method: 'POST', body: { name } }),
  deleteParticipant: (id) => request(`/participants/${id}`, { method: 'DELETE' }),

  addExpense: (expense) => request('/expenses', { method: 'POST', body: expense }),
  updateExpense: (id, patch) => request(`/expenses/${id}`, { method: 'PUT', body: patch }),
  deleteExpense: (id) => request(`/expenses/${id}`, { method: 'DELETE' }),

  updateSettings: (patch) => request('/settings', { method: 'PUT', body: patch }),

  loginOrganizer: (password) => request('/auth/organizer', { method: 'POST', body: { password } }),

  chat: (messages) => request('/chat', { method: 'POST', body: { messages } }),
};
