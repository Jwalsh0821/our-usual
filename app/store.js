import { config } from './config.js';
import { initialDemo } from './demo.js';
import { photoCache } from './photo-cache.js';
import { setPushConsent } from './push-consent.js';

const apiBase = config.supabaseUrl.replace(/\/$/, '');
const configured = Boolean(apiBase && config.supabaseKey);
const basePath = new URL('../', import.meta.url).pathname;
const prefix = 'our-usual:' + basePath + ':' + apiBase + ':';
const key = name => prefix + name;
const photoFiles = photoCache(key('photos'));
const roles = ['writer', 'runner'];
// Keep the client-side precheck aligned with the server's gift_pending rule.
export const giftDayNY = '2026-12-17';
const weekdayKeys = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const dateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
});
const hourFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23',
});
const empty = () => ({ cafes: [], plans: [], visits: [], memberNames: {} });
const subscribers = new Set();
const state = { mode: 'live', user: null, online: navigator.onLine, error: '', ...empty() };
let syncVersion = 0;
let sessionVersion = 0;
let pushEnabled = false;
let initialized = false;
let refreshesInFlight = 0;
const cacheWarning = 'Offline reading is unavailable. Free up space on this device and reconnect.';

export function todayNY(at = new Date()) {
  const parts = Object.fromEntries(dateFormatter.formatToParts(at).map(p => [p.type, p.value]));
  return [parts.year, parts.month, parts.day].join('-');
}

export function greetingNY(at = new Date()) {
  const hour = Number(hourFormatter.format(at));
  if (hour >= 5 && hour < 12) return 'Morning';
  if (hour >= 12 && hour < 17) return 'Afternoon';
  return 'Evening';
}

export function nextMorningNY(at = new Date(), todaySaved = false) {
  const today = todayNY(at);
  if (!todaySaved && Number(hourFormatter.format(at)) < 12) return today;
  const day = new Date(today + 'T12:00:00Z');
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

function checkDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw Error('Choose a date.');
  const date = new Date(value + 'T12:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw Error('Choose a valid date.');
  return value;
}

export function openingTime(cafe, day = todayNY()) {
  if (!day || !cafe) return null;
  const weekday = weekdayKeys[new Date(day + 'T12:00:00Z').getUTCDay()];
  const time = cafe.hours?.[weekday];
  if (!time) return null;
  const [hh, mm] = time.split(':');
  return (Number(hh) % 12 || 12) + ':' + mm + (Number(hh) >= 12 ? ' PM' : ' AM');
}

export function messagesUrl(text) {
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return 'sms:' + (ios ? '&' : '?') + 'body=' + encodeURIComponent(text);
}

export async function shareNudge(text) {
  if (typeof navigator.share === 'function') {
    try { await navigator.share({ text }); return 'shared'; }
    catch (error) { if (error.name === 'AbortError') return 'cancelled'; }
  }
  location.href = messagesUrl(text);
  return 'messages';
}

function read(name, storage = localStorage) {
  try { return JSON.parse(storage.getItem(key(name))); } catch { return null; }
}

function write(name, value, storage = localStorage) {
  storage.setItem(key(name), JSON.stringify(value));
}

function emit() { subscribers.forEach(fn => fn(state)); }
function update(fields) {
  if (Object.entries(fields).some(([field, value]) => JSON.stringify(state[field]) !== JSON.stringify(value))) {
    Object.assign(state, fields);
    emit();
  }
}

// A server receipt remains valid even when the device has no space for a copy.
// Discard any older snapshot so reopening offline cannot resurrect deleted data.
function publishPrivate(data, error = '') {
  try {
    write('private', data);
  } catch {
    try { localStorage.removeItem(key('private')); } catch { /* Storage is unavailable. */ }
    error = [cacheWarning, error].filter(Boolean).join(' ');
  }
  update({ ...data, error });
}

function order(data) {
  data.plans.sort((a, b) => a.date.localeCompare(b.date));
  data.visits.sort((a, b) => b.date.localeCompare(a.date));
  return data;
}

function demoData() { return read('demo') || initialDemo(); }
function showDemo() {
  const role = read('demoRole', sessionStorage) === 'runner' ? 'runner' : 'writer';
  update({ mode: 'demo', user: { id: 'demo-' + role, role }, error: '', ...order(demoData()),
    memberNames: { runner: 'Alex', writer: 'Sam' } });
}
function exclusive(name, fn) {
  return navigator.locks ? navigator.locks.request(key(name), fn) : fn();
}
function requireConnection() {
  if (!navigator.onLine) throw Error('Connect to the internet to make a change. Saved mornings are available to read.');
}
function requireMember() {
  requireConnection();
  if (!state.user) throw Error('Sign in to make a change.');
}
function writeDemo(fn) {
  return exclusive('demo-write', () => {
    const data = demoData();
    const result = fn(data);
    write('demo', data);
    update({ ...order(data), error: '' });
    return result;
  });
}

class ApiError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}
async function request(path, { method = 'GET', body, token, headers = {}, receiveBytes = false } = {}) {
  if (!configured) throw Error('Private sign-in is available after the two accounts are configured.');
  const upload = body instanceof Blob;
  let response;
  try {
    response = await fetch(apiBase + path, {
      method, cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { apikey: config.supabaseKey, ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(body !== undefined ? { 'Content-Type': upload ? body.type : 'application/json' } : {}), ...headers },
      body: upload ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(upload || receiveBytes ? 60000 : 15000),
    });
  } catch { throw new ApiError('Couldn’t reach the private app. Check your connection and try again.', 0); }
  if (response.ok && receiveBytes) return response.arrayBuffer();
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = null; }
  if (!response.ok) throw new ApiError(data?.message || data?.msg || data?.error_description || data?.error || 'The request failed. Try again.', response.status, data?.code || data?.error);
  return data;
}

function persistSession(auth) {
  write('auth', { userId: auth.user.id, access: auth.access_token, refresh: auth.refresh_token,
    expires: auth.expires_at || Math.floor(Date.now() / 1000) + auth.expires_in });
}

async function clearPrivatePhotos() {
  if (typeof indexedDB === 'undefined') return true;
  // A connection can close during a tab switch. Retry before warning at sign-out.
  const clear = () => photoFiles('private', files => files.clear());
  try { await clear(); }
  catch { try { await clear(); } catch { return false; } }
  return true;
}

function clearPrivate() {
  ++sessionVersion;
  ++syncVersion;
  pushEnabled = false;
  for (const name of ['auth', 'private', 'pushOwner']) localStorage.removeItem(key(name));
  if (state.mode === 'live') update({ user: null, ...empty(), error: '' });
  return Promise.all([clearPrivatePhotos(), setPushConsent(null)]);
}

async function session() {
  const current = read('auth');
  if (!current) throw new ApiError('Sign in to open your mornings.', 401);
  if (current.expires > Date.now() / 1000 + 60) return current;
  return exclusive('refresh-auth', async () => {
    const old = read('auth');
    if (!old || old.userId !== current.userId) throw new ApiError('Sign in to open your mornings.', 401);
    if (old.expires > Date.now() / 1000 + 60) return old;
    let next;
    try {
      next = await request('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: old.refresh } });
    } catch (error) {
      if ([400, 401, 403].includes(error.status) && read('auth')?.refresh === old.refresh) clearPrivate();
      throw error;
    }
    if (read('auth')?.refresh !== old.refresh) throw new ApiError('Your sign-in changed. Try again.', 401);
    persistSession(next);
    return read('auth');
  });
}

// An action belongs to the person who tapped it. Another tab can change the
// shared session before this tab receives the browser's storage event.
async function memberSession(userId = state.user?.id) {
  const auth = await session();
  if (state.mode !== 'live' || state.user?.id !== userId || auth.userId !== userId ||
      read('auth')?.userId !== userId) {
    throw new ApiError('Your sign-in changed. Open this morning again.', 401);
  }
  return auth;
}

async function rows(table, fields, token, sort) {
  const result = [];
  const limit = 500;
  while (true) {
    const params = new URLSearchParams({ select: fields, order: sort, limit: String(limit), offset: String(result.length) });
    const page = await request('/rest/v1/' + table + '?' + params, { token });
    result.push(...page);
    if (page.length < limit) return result;
  }
}

async function refresh() {
  if (state.mode !== 'live' || !read('auth') || !navigator.onLine) return;
  const version = ++syncVersion;
  const userId = read('auth').userId;
  ++refreshesInFlight;
  try {
    const auth = await session();
    const token = auth.access;
    const current = () => version === syncVersion && state.mode === 'live' && read('auth')?.userId === userId;
    if (!current()) return;
    const members = await rows('approved_members', 'user_id,role,name', token, 'role.asc');
    const me = members.find(m => m.user_id === userId);
    if (!current()) return;
    if (!me) throw new ApiError('This account hasn’t been invited to these mornings.', 403);
    const [cafes, plans, visits, notes, photos] = await Promise.all([
      rows('cafes', 'id,name,maps_url,detail,hours,is_usual,is_archived', token, 'name.asc,id.asc'),
      rows('plans', 'id,day,cafe_id', token, 'day.asc'),
      rows('visits', 'id,day,cafe_id,place,plan_id,featured,is_deleting', token, 'day.desc'),
      rows('notes', 'visit_id,user_id,body', token, 'visit_id.asc,user_id.asc'),
      rows('visit_photos', 'visit_id,user_id,id,created_at', token, 'created_at.asc,id.asc').catch(() => null),
    ]);
    if (!current()) return;
    const notesByVisit = {};
    const roleById = Object.fromEntries(members.map(m => [m.user_id, m.role]));
    for (const note of notes) {
      if (roleById[note.user_id]) (notesByVisit[note.visit_id] ||= {})[roleById[note.user_id]] = note.body;
    }
    const photosByVisit = {};
    if (photos) {
      for (const photo of photos) (photosByVisit[photo.visit_id] ||= []).push({
        id: photo.id, userId: photo.user_id, createdAt: photo.created_at,
      });
    }
    if (state.user?.id === userId) {
      const visitIds = new Set(visits.map(v => v.id));
      for (const visit of state.visits) {
        if (!visitIds.has(visit.id)) clearVisitPhotos('private', userId, visit.id);
        else if (!photos) photosByVisit[visit.id] = visit.photos || [];
        else for (const old of visit.photos || []) {
          if (!photosByVisit[visit.id]?.some(p => p.id === old.id)) {
            photoFiles('private', files => files.delete([userId, visit.id, old.id])).catch(() => {});
          }
        }
      }
    }
    const data = { user: { id: userId, role: me.role },
      memberNames: Object.fromEntries(members.filter(m => m.name?.trim()).map(m => [m.role, m.name.trim()])),
      cafes: cafes.map(cafeFromRow),
      plans: plans.map(planFromRow),
      visits: visits.map(v => visitFromRow(v, notesByVisit[v.id], photosByVisit[v.id])),
    };
    publishPrivate(data, photos ? '' : 'Photos couldn’t refresh. They’ll try again when connected.');
  } catch (error) {
    if (version !== syncVersion || state.mode !== 'live' || read('auth')?.userId !== userId) return;
    if (error.status === 401 || error.status === 403) clearPrivate();
    update({ error: error.message });
    throw error;
  } finally {
    --refreshesInFlight;
  }
}

function backgroundRefresh() {
  // A foreground sign-in or save is already waiting for its own fresh data.
  if (!refreshesInFlight) refresh().catch(() => {});
}
function showLive() {
  const auth = read('auth');
  const cached = read('private');
  if (!cached && state.mode === 'live' && state.user && state.user.id === auth?.userId) {
    // A full device may have only the current in-memory copy.
    update({ error: cacheWarning });
    return;
  }
  const allowed = auth && cached?.user?.id === auth.userId;
  update({ mode: 'live', user: null, ...empty(), ...(allowed ? cached : {}), error: '' });
}
function liveMode() {
  write('mode', 'live', sessionStorage);
  ++syncVersion;
  showLive();
}

async function init() {
  if (initialized) return;
  initialized = true;
  const preferred = read('mode', sessionStorage);
  if (new URL(location.href).searchParams.has('demo') || (!configured && preferred !== 'live')) showDemo();
  else showLive();
  window.addEventListener('storage', event => {
    if (state.mode === 'demo' && event.key === key('demo')) showDemo();
    if (state.mode === 'live' && (!event.key || event.key === key('auth'))) {
      const auth = read('auth');
      if (!auth || auth.userId !== state.user?.id) {
        ++sessionVersion;
        ++syncVersion;
        pushEnabled = false;
        showLive();
        if (auth) { backgroundRefresh(); checkPush(); }
      }
    }
    if (state.mode === 'live' && event.key === key('private')) showLive();
  });
  for (const event of ['online', 'offline']) window.addEventListener(event, () => {
    update({ online: navigator.onLine });
    if (navigator.onLine) { backgroundRefresh(); checkPush(true); }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { backgroundRefresh(); checkPush(); }
  });
  window.addEventListener('pageshow', () => {
    if (state.mode === 'live') { showLive(); backgroundRefresh(); }
  });
  window.setInterval(() => { if (!document.hidden) backgroundRefresh(); }, 12000);
  if (state.mode === 'live' && read('auth')) {
    if (state.user) backgroundRefresh(); else await refresh().catch(() => {});
    checkPush();
  }
}

function patchPrivateCache(userId, apply) {
  if (state.mode !== 'live' || state.user?.id !== userId || read('auth')?.userId !== userId) return;
  const { user, memberNames, cafes, plans, visits } = state;
  const cached = read('private') || structuredClone({ user, memberNames, cafes, plans, visits });
  if (cached?.user?.id !== userId) return;
  ++syncVersion;
  const data = order({ ...cached, ...apply(cached) });
  publishPrivate(data);
}

async function afterWrite(fn, confirmedChange) {
  const auth = await memberSession();
  const result = await fn(auth.access);
  const record = Array.isArray(result) ? result[0] : result;
  if (read('auth')?.userId === auth.userId && state.mode === 'live') {
    // The write succeeded even if the next list request loses its connection.
    if (confirmedChange) patchPrivateCache(auth.userId, cached => confirmedChange(cached, record));
    await refresh().catch(() => {});
  }
  return record?.id;
}
async function rpc(method, body, token) {
  try {
    return await request('/rest/v1/rpc/' + method, { method: 'POST', body, token });
  } catch (error) {
    const savingVisit = method === 'save_visit' || method === 'save_visit_checked';
    const savingPlan = method === 'set_plan' || method === 'set_plan_checked';
    if (savingPlan && error.message.includes('This café has been archived')) {
      throw Error('This café was removed. Choose another or restore it in Settings.');
    }
    if (error.code === '23505' && savingPlan) {
      throw Error('There is already a plan for this date. Choose another date or open the existing plan.');
    }
    if (error.code === '23505' && savingVisit) {
      throw Error('A morning is already saved for this date or plan. Open it in Our mornings.');
    }
    if (error.code === '23503' && savingVisit && body.p_plan_id) {
      throw Error('This plan is no longer available. You can still save a morning in Our mornings.');
    }
    if (error.code === '40001' && savingPlan) {
      throw Error('The plan has changed. Reopen it before making changes.');
    }
    if (error.code === 'P0002' && savingPlan && body.p_id) {
      throw Error('This plan is no longer available. Choose a café to plan again.');
    }
    throw error;
  }
}

async function giftOpening(visitId, acknowledge) {
  const { mode, user } = state;
  const eligible = () => user?.role === 'writer' && state.mode === mode && state.user?.id === user.id &&
    state.visits.some(visit => visit.id === visitId && visit.featured && !visit.deleting);
  if (!eligible()) return false;
  try {
    if (mode === 'demo') {
      return await exclusive('demo-gift-opening', () => {
        if (!eligible() || read('demoGiftOpened')) return false;
        if (acknowledge) write('demoGiftOpened', true);
        return true;
      });
    }
    if (!navigator.onLine || todayNY() < giftDayNY) return false;
    const auth = await memberSession(user.id);
    if (!eligible()) return false;
    const result = await rpc(acknowledge ? 'claim_gift_opening' : 'gift_pending', { p_visit_id: visitId }, auth.access);
    return result === true && eligible() && read('auth')?.userId === user.id;
  } catch {
    // Home remains available if the gift receipt service cannot be reached.
    return false;
  }
}

export function cafeSearchUrl(name) {
  const url = new URL('https://maps.apple.com/');
  url.searchParams.set('q', name + ', West Village, New York');
  return url.href;
}

function cafeFromRow(row) {
  return { id: row.id, name: row.name, mapsUrl: row.maps_url, detail: row.detail,
    hours: row.hours, usual: row.is_usual, archived: Boolean(row.is_archived) };
}

function planFromRow(row) {
  return { id: row.id, date: row.day, cafeId: row.cafe_id };
}

function visitFromRow(row, notes = {}, photos = []) {
  return { id: row.id, date: row.day, cafeId: row.cafe_id, place: row.place,
    planId: row.plan_id, featured: row.featured, deleting: Boolean(row.is_deleting), notes, photos };
}

function replaceRecord(records, record) {
  return [...records.filter(item => item.id !== record.id), record];
}

function validateCafe(value) {
  const name = value.name?.trim();
  if (!name) throw Error('Give this café a name.');
  let url;
  try { url = new URL(value.mapsUrl?.trim() || cafeSearchUrl(name)); } catch {}
  const applePlace = url?.hostname === 'maps.apple.com' ||
    (url?.hostname === 'maps.apple' && url.pathname.startsWith('/p/') && url.pathname.length > 3);
  if (!applePlace || url.protocol !== 'https:' || url.username || url.password || url.port) {
    throw Error('Paste an Apple Maps link for this café.');
  }
  const hours = {};
  for (const [day, time] of Object.entries(value.hours || {})) {
    if (!time) continue;
    if (!weekdayKeys.includes(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw Error('Enter a valid opening time.');
    hours[day] = time;
  }
  return { name, mapsUrl: url.href, detail: (value.detail || '').trim(), hours, usual: Boolean(value.usual) };
}
async function saveCafe(input) {
  requireMember();
  const value = validateCafe(input);
  const draftId = input.id ? null : input.draftId;
  function recoverDraft(cafe) {
    if (!cafe || cafe.archived || cafe.name !== value.name || cafe.mapsUrl !== value.mapsUrl
        || cafe.detail !== value.detail || cafe.usual !== value.usual
        || !weekdayKeys.every(day => cafe.hours?.[day] === value.hours[day])) {
      throw Error('This café was already added. Open it in Places to check its details.');
    }
    return cafe.id;
  }
  if (state.mode === 'demo') return writeDemo(data => {
    const previous = draftId && data.cafes.find(c => c.id === draftId);
    if (previous) return recoverDraft(previous);
    let cafe = input.id && data.cafes.find(c => c.id === input.id);
    if (input.id && !cafe) throw Error('This café could not be found.');
    if (!cafe) { cafe = { id: draftId || crypto.randomUUID() }; data.cafes.push(cafe); }
    Object.assign(cafe, value);
    return cafe.id;
  });
  return afterWrite(async token => {
    const path = '/rest/v1/cafes';
    const result = await request(path + (input.id ? '?id=eq.' + encodeURIComponent(input.id) : ''), {
      token, method: input.id ? 'PATCH' : 'POST',
      headers: { Prefer: draftId ? 'resolution=ignore-duplicates,return=representation' : 'return=representation' },
      body: { ...(draftId ? { id: draftId } : {}), name: value.name, maps_url: value.mapsUrl,
        detail: value.detail, hours: value.hours, is_usual: value.usual },
    });
    if (draftId && !result?.length) {
      const [row] = await request(path + '?id=eq.' + encodeURIComponent(draftId), { token });
      recoverDraft(row && cafeFromRow(row));
      return row;
    }
    if (!result?.length) throw Error('This café could not be saved.');
    return result;
  }, (cached, row) => ({
    cafes: replaceRecord(cached.cafes, cafeFromRow(row)).sort((a, b) => a.name.localeCompare(b.name)),
  }));
}

async function setCafeArchived(id, archived) {
  requireMember();
  if (typeof archived !== 'boolean') throw Error('Choose whether to archive this café.');
  if (state.mode === 'demo') return writeDemo(data => {
    const cafe = data.cafes.find(c => c.id === id);
    if (!cafe) throw Error('This café could not be found.');
    cafe.archived = archived;
  });
  await afterWrite(token => rpc('set_cafe_archived', { p_id: id, p_archived: archived }, token), cached => ({
    cafes: cached.cafes.map(c => c.id === id ? { ...c, archived } : c),
  }));
}

async function setPlan({ date, cafeId, id, expectedDay, expectedCafeId }) {
  requireMember();
  if (checkDate(date) < todayNY()) throw Error('Pick today or a future morning.');
  if (!state.cafes.some(c => c.id === cafeId)) throw Error('Choose a café.');
  if (state.mode === 'demo') return writeDemo(data => {
    const sameDay = data.plans.find(p => p.date === date);
    let plan = id ? data.plans.find(p => p.id === id) : sameDay;
    if (id && (!plan || ((plan.date !== expectedDay || plan.cafeId !== expectedCafeId) &&
        (plan.date !== date || plan.cafeId !== cafeId)))) {
      throw Error('The plan has changed. Reopen it before making changes.');
    }
    if (sameDay && (sameDay !== plan || (!id && cafeId !== sameDay.cafeId))) {
      throw Error('There is already a plan for this date. Open the existing plan to change it.');
    }
    if (data.visits.some(v => v.date === date || (plan && v.planId === plan.id))) throw Error('This morning is saved. Edit it in Our mornings.');
    if (plan?.cafeId !== cafeId && data.cafes.find(c => c.id === cafeId)?.archived) {
      throw Error('This café has been archived. Pick another café or restore it in Settings.');
    }
    if (!plan) { plan = { id: crypto.randomUUID() }; data.plans.push(plan); }
    Object.assign(plan, { date, cafeId });
    return plan.id;
  });
  const fields = { p_day: date, p_cafe_id: cafeId, p_id: id || null };
  if (id) Object.assign(fields, { p_expected_day: expectedDay ?? null, p_expected_cafe_id: expectedCafeId ?? null });
  return afterWrite(token => rpc(id ? 'set_plan_checked' : 'set_plan', fields, token),
    (cached, row) => ({ plans: replaceRecord(cached.plans, planFromRow(row)) }));
}

async function cancelPlan({ id, date, cafeId }) {
  requireMember();
  if (state.mode === 'demo') return writeDemo(data => {
    const plan = data.plans.find(p => p.id === id);
    if (!plan) return;
    if (plan.date !== date || plan.cafeId !== cafeId) throw Error('The plan has changed. Reopen it before canceling.');
    if (data.visits.some(v => v.planId === id || v.date === date)) {
      throw Error('This morning has already been saved. Open it in Our mornings.');
    }
    data.plans = data.plans.filter(p => p.id !== id);
  });
  await afterWrite(token => rpc('cancel_plan', { p_id: id, p_day: date, p_cafe_id: cafeId }, token), cached => ({
    plans: cached.plans.filter(p => p.id !== id),
  }));
}

function applyNote(visit, role, text) {
  if (text == null) return;
  if (text.trim()) visit.notes[role] = text.trim(); else delete visit.notes[role];
}
async function saveVisit({ id, planId, date, cafeId, place, note, featured, expectedDay, expectedCafeId }) {
  requireMember();
  if (checkDate(date) > todayNY()) throw Error('Save the morning after it happens.');
  const cafe = cafeId && state.cafes.find(c => c.id === cafeId);
  if (cafeId && !cafe) throw Error('Choose a café from the collection.');
  const title = (place || cafe?.name || '').trim();
  if (!title) throw Error('Choose a café or write where you went.');
  const role = state.user.role;
  // Saving a morning twice is a retry. Only Edit may erase a note or unpin a visit.
  if (!id) {
    if (!note?.trim()) note = null;
    if (!featured) featured = null;
  }
  const fromPlan = !id && Boolean(planId);
  if (fromPlan) {
    const original = state.plans.find(p => p.id === planId);
    expectedDay ??= original?.date;
    expectedCafeId ??= original?.cafeId;
    if (!expectedDay || !expectedCafeId) throw Error('This plan is no longer available. Open Today to check the plan.');
  }
  if (state.mode === 'demo') return writeDemo(data => {
    const byPlan = planId && data.visits.find(v => v.planId === planId);
    const byDay = data.visits.find(v => v.date === date);
    let visit = id ? data.visits.find(v => v.id === id) : byPlan || byDay;
    if (id && (!visit || (planId && visit.planId !== planId))) throw Error('This morning has changed. Open it again before editing.');
    if (byDay && byDay !== visit) throw Error('A morning is already saved on this date.');
    const linked = planId && data.plans.find(p => p.id === planId);
    if (planId && !linked) throw Error('This plan could not be found.');
    if (fromPlan && (linked.date > todayNY() || linked.date !== expectedDay || linked.cafeId !== expectedCafeId)) {
      throw Error('The plan has changed. Reopen it before saving.');
    }
    if (byPlan && byPlan !== visit) throw Error('This plan already has a saved morning.');
    if (!id && visit && (visit.place !== title || visit.cafeId !== (cafeId || null) || visit.planId !== (planId || null) || visit.date !== date)) throw Error('There’s already a morning here. Open it to make changes.');
    if (!id && visit) {
      if (note && visit.notes[role] && visit.notes[role] !== note.trim()) {
        throw Error('You already added a note. Open the saved morning to edit it.');
      }
      applyNote(visit, role, note);
      return visit.id;
    }
    if (!visit) { visit = { id: crypto.randomUUID(), notes: {}, featured: false }; data.visits.push(visit); }
    Object.assign(visit, { date, cafeId: cafeId || null, place: title, planId: planId || visit.planId || null });
    if (featured === true) data.visits.forEach(v => { v.featured = v === visit; });
    if (featured === false) visit.featured = false;
    applyNote(visit, role, note);
    return visit.id;
  });
  const body = { p_day: date, p_cafe_id: cafeId || null, p_place: title,
    p_plan_id: planId || null, p_id: id || null, p_featured: featured ?? null, p_note: note ?? null };
  if (fromPlan) Object.assign(body, { p_expected_day: expectedDay, p_expected_cafe_id: expectedCafeId });
  return afterWrite(token => rpc(fromPlan ? 'save_visit_checked' : 'save_visit', body, token), (cached, row) => {
    const previous = cached.visits.find(v => v.id === row.id);
    const saved = visitFromRow(row, { ...previous?.notes }, previous?.photos);
    applyNote(saved, role, note);
    if (saved.featured) cached.visits.forEach(v => { v.featured = false; });
    return { visits: replaceRecord(cached.visits, saved) };
  });
}
async function saveNote(visitId, body) {
  requireMember();
  const role = state.user.role;
  if (state.mode === 'demo') return writeDemo(data => {
    const visit = data.visits.find(v => v.id === visitId);
    if (!visit) throw Error('This morning could not be found.');
    applyNote(visit, role, body);
    return visit.id;
  });
  await afterWrite(token => rpc('save_note', { p_visit_id: visitId, p_body: body }, token), cached => {
    const visit = cached.visits.find(v => v.id === visitId);
    if (visit) applyNote(visit, role, body ?? '');
    return { visits: cached.visits };
  });
  return visitId;
}

const photoBucket = '/storage/v1/object/morning-photos';
const photoUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function clearVisitPhotos(scope, owner, visitId) {
  // Keys have the form [owner, visit, photo UUID]. An array sorts after every UUID string.
  return photoFiles(scope, files => files.delete(IDBKeyRange.bound([owner, visitId], [owner, visitId, []])))
    .catch(() => {});
}

function withoutVisit(data, visitId, deletedPlanIds) {
  const visit = data.visits.find(v => v.id === visitId);
  const visits = data.visits.filter(v => v.id !== visitId);
  // An interrupted reply may be retried after the server already removed the
  // plan. Use the same association rules for that cached view and for the demo.
  const ids = deletedPlanIds?.length ? new Set(deletedPlanIds) : new Set(data.plans
    .filter(p => visit && (p.id === visit.planId || p.date === visit.date) &&
      !visits.some(v => p.id === v.planId || p.date === v.date)).map(p => p.id));
  return { visits, plans: data.plans.filter(p => !ids.has(p.id)) };
}

async function deleteVisit(visitId, expected = state.visits.find(v => v.id === visitId)) {
  requireMember();
  if (!visitId || !expected) throw Error('Reopen this morning before deleting it.');
  const { mode, user } = state;
  if (mode === 'demo') {
    await writeDemo(data => {
      if (state.mode !== mode || state.user?.id !== user.id) throw Error('Your sign-in changed. Open this morning again.');
      const visit = data.visits.find(v => v.id === visitId);
      if (visit && (visit.date !== expected.date || visit.place !== expected.place)) {
        throw Error('This morning has changed. Reopen it before deleting.');
      }
      Object.assign(data, withoutVisit(data, visitId));
    });
    await clearVisitPhotos('demo', 'demo', visitId);
    return;
  }
  try {
    await afterWrite(async token => {
      const paths = await rpc('begin_delete_visit', { p_id: visitId, p_day: expected.date, p_place: expected.place }, token);
      if (!Array.isArray(paths) || paths.some(path => typeof path !== 'string' || !path.startsWith(visitId + '/'))) {
        throw Error('Couldn’t confirm which photos belong to this morning. Try again.');
      }
      patchPrivateCache(user.id, data => ({
        visits: data.visits.map(v => v.id === visitId ? { ...v, deleting: true, featured: false } : v),
      }));
      for (let start = 0; start < paths.length; start += 100) {
        const auth = await memberSession(user.id);
        await request(photoBucket, { method: 'DELETE', token: auth.access, body: { prefixes: paths.slice(start, start + 100) } });
      }
      // The server checks that every object is gone before committing the
      // visit, notes and plan deletion. A Storage response alone is insufficient.
      const auth = await memberSession(user.id);
      const planIds = await rpc('finish_delete_visit', { p_id: visitId }, auth.access);
      if (!Array.isArray(planIds)) throw Error('Couldn’t confirm deletion. Try again.');
      return { planIds };
    }, (cached, result) => withoutVisit(cached, visitId, result.planIds));
  } catch (error) {
    if (error.status === 0 || error.status >= 500) throw Error('Couldn’t confirm deletion. Reconnect and try again.');
    throw error;
  }
  await clearVisitPhotos('private', user.id, visitId);
}

function photoContext(visitId) {
  const { mode, user } = state;
  function check() {
    if (!user || mode !== state.mode || user.id !== state.user?.id ||
        (mode === 'live' && read('auth')?.userId !== user.id)) {
      throw Error('Your sign-in changed. Open this morning again.');
    }
  }
  check();
  const visit = state.visits.find(v => v.id === visitId);
  if (!visit) throw Error('Open a saved morning to see its photos.');
  const scope = mode === 'demo' ? 'demo' : 'private';
  return { visit, userId: user.id, check, scope,
    cacheKey: id => [scope === 'demo' ? 'demo' : user.id, visitId, id] };
}

function photoPath(visitId, photo) {
  return [visitId, photo.userId, photo.id].map(encodeURIComponent).join('/') + '.jpg';
}

async function cachePhoto(ctx, cacheKey, blob, check = ctx.check) {
  // WebKit can reject storing a Blob even when IndexedDB has space.
  const bytes = await blob.arrayBuffer();
  await photoFiles(ctx.scope, files => files.put(bytes, cacheKey), check);
}

async function loadPhotoBytes(visitId, photoId, { cachedOnly = false } = {}) {
  const ctx = photoContext(visitId);
  const photo = ctx.visit.photos?.find(p => p.id === photoId);
  if (!photo) throw Error('This photo is no longer here.');
  const check = () => {
    ctx.check();
    if (!state.visits.find(v => v.id === visitId)?.photos?.some(p => p.id === photoId)) {
      throw Error('This photo is no longer here.');
    }
  };
  const cacheKey = ctx.cacheKey(photoId);
  const cached = await photoFiles(ctx.scope, files => files.get(cacheKey), check).catch(() => null);
  check();
  if (cached || cachedOnly) return cached || null;
  if (ctx.scope === 'demo') throw Error('This demo photo is no longer on this device.');
  if (!navigator.onLine) throw Error('Connect to open this photo for the first time.');
  const auth = await memberSession(ctx.userId);
  const bytes = await request('/storage/v1/object/authenticated/morning-photos/' + photoPath(visitId, photo), {
    token: auth.access, receiveBytes: true,
  });
  await photoFiles(ctx.scope, files => files.put(bytes, cacheKey), check).catch(() => {});
  check();
  return bytes;
}

async function loadPhoto(visitId, photoId) {
  return new Blob([await loadPhotoBytes(visitId, photoId)], { type: 'image/jpeg' });
}

function addVisitPhoto(data, visitId, photo) {
  const visit = data.visits.find(v => v.id === visitId);
  if (!visit) throw Error('This morning is no longer here.');
  visit.photos ||= [];
  if (!visit.photos.some(p => p.id === photo.id && p.userId === photo.userId)) visit.photos.push(photo);
  return { visits: data.visits };
}

async function addPhoto(visitId, blob, draftId = crypto.randomUUID()) {
  requireMember();
  const ctx = photoContext(visitId);
  if (!(blob instanceof Blob) || blob.type !== 'image/jpeg' || !blob.size || blob.size > 2 * 1024 * 1024) {
    throw Error('Choose a photo that can be saved as a JPEG under 2 MB.');
  }
  if (!photoUuid.test(draftId)) throw Error('Choose the photo again.');
  const photo = { id: draftId, userId: ctx.userId, createdAt: new Date().toISOString() };
  const cacheKey = ctx.cacheKey(draftId);
  const existing = ctx.visit.photos?.some(p => p.id === draftId && p.userId === ctx.userId);
  if (existing) return draftId;
  if (ctx.scope === 'demo') {
    await cachePhoto(ctx, cacheKey, blob)
      .catch(() => { throw Error('This device couldn’t store the demo photo. Check the available space and try again.'); });
    try {
      await writeDemo(data => { ctx.check(); addVisitPhoto(data, visitId, photo); });
    } catch (error) {
      await photoFiles('demo', files => files.delete(cacheKey)).catch(() => {});
      throw error;
    }
  } else {
    let recoveredUpload = false;
    await afterWrite(async token => {
      try {
        await request(photoBucket + '/' + photoPath(visitId, photo), {
          method: 'POST', body: blob, token, headers: { 'x-upsert': 'false', 'Cache-Control': 'no-store' },
        });
      } catch (error) {
        // A retry may find the exact immutable upload from a lost response.
        if (!['KeyAlreadyExists', 'Duplicate', 'ResourceAlreadyExists'].includes(error.code) &&
            !/already exists|duplicate/i.test(error.message)) throw error;
        const query = new URLSearchParams({ select: 'id', visit_id: 'eq.' + visitId,
          user_id: 'eq.' + ctx.userId, id: 'eq.' + draftId });
        const previous = await request('/rest/v1/visit_photos?' + query, { token });
        if (!previous?.length) throw error;
        recoveredUpload = true;
      }
      return photo;
    }, data => addVisitPhoto(data, visitId, photo));
    if (!recoveredUpload) {
      await cachePhoto(ctx, cacheKey, blob, () => {
        ctx.check();
        if (!state.visits.find(v => v.id === visitId)?.photos?.some(p => p.id === draftId)) {
          throw Error('This photo is no longer here.');
        }
      }).catch(() => {});
    }
  }
  return draftId;
}

async function removePhoto(visitId, photoId) {
  requireMember();
  const ctx = photoContext(visitId);
  const photo = ctx.visit.photos?.find(p => p.id === photoId);
  if (!photo) return;
  if (photo.userId !== ctx.userId) throw Error('Only the person who added this photo can remove it.');
  const remove = data => {
    const visit = data.visits.find(v => v.id === visitId);
    if (visit) visit.photos = (visit.photos || []).filter(p => p.id !== photoId);
    return { visits: data.visits };
  };
  if (ctx.scope === 'demo') await writeDemo(data => { ctx.check(); remove(data); });
  else {
    await afterWrite(async token => {
      const path = photoPath(visitId, photo);
      const removed = await request(photoBucket, { method: 'DELETE', token, body: { prefixes: [path] } });
      if (!removed?.some(item => item.name === path)) {
        const query = new URLSearchParams({ select: 'id', visit_id: 'eq.' + visitId, user_id: 'eq.' + ctx.userId, id: 'eq.' + photoId });
        const remaining = await request('/rest/v1/visit_photos?' + query, { token });
        if (remaining?.length) throw Error('The photo couldn’t be removed. Try again.');
      }
    }, remove);
  }
  await photoFiles(ctx.scope, files => files.delete(ctx.cacheKey(photoId)), ctx.check).catch(() => {});
}

async function requestCode(email) {
  requireConnection();
  await request('/auth/v1/otp', { method: 'POST', body: { email: email.trim(), create_user: false } });
}
async function signIn(email, code) {
  requireConnection();
  const attempt = ++sessionVersion;
  const auth = await request('/auth/v1/verify', {
    method: 'POST', body: { email: email.trim(), token: code.trim(), type: 'email' },
  });
  await openPrivateSession(auth, attempt);
}
async function signInWithGiftCode(input) {
  requireConnection();
  const attempt = ++sessionVersion;
  const invalidCode = 'That gift code didn’t work. Check the letters and numbers and try again.';
  const password = input.trim().toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (!/^[0-9A-HJKMNP-TV-Z]{20}$/.test(password)) throw Error(invalidCode);
  const bytes = new TextEncoder().encode('our-usual:gift-login:v1:' + password);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const lookup = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  const email = await request('/rest/v1/rpc/gift_login_email', { method: 'POST', body: { p_lookup: lookup } });
  if (!email) throw Error(invalidCode);
  let auth;
  try {
    auth = await request('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
  } catch (error) {
    if ([400, 401, 403, 422].includes(error.status)) throw Error(invalidCode);
    throw error;
  }
  await openPrivateSession(auth, attempt);
}
async function openPrivateSession(auth, attempt) {
  // A delayed response must never restore a session after sign-out.
  if (attempt !== sessionVersion) throw Error('Your sign-in changed. Try again.');
  const clearing = clearPrivate();
  const version = sessionVersion;
  await clearing;
  if (version !== sessionVersion || read('auth')) throw Error('Your sign-in changed. Try again.');
  persistSession(auth);
  liveMode();
  await refresh();
  if (version !== sessionVersion || state.user?.id !== auth.user.id) throw Error(state.error || 'Sign in again to open your mornings.');
  await checkPush();
}
function pushStatus() {
  if (state.mode === 'demo') return 'demo';
  if (!config.vapidPublicKey) return 'unconfigured';
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const installed = navigator.standalone || window.matchMedia('(display-mode: standalone)').matches;
  if (ios && !installed) return 'install';
  if (!('PushManager' in window) || !('Notification' in window) || !navigator.serviceWorker) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  return pushEnabled ? 'enabled' : 'available';
}
function currentSession(userId, version) {
  return sessionVersion === version && state.mode === 'live' && state.user?.id === userId && read('auth')?.userId === userId;
}
async function checkPush(reconnect = false) {
  if (!state.user || !['available', 'enabled'].includes(pushStatus())) return;
  const userId = state.user.id, version = sessionVersion;
  const ownsPush = () => currentSession(userId, version) && read('pushOwner') === userId;
  try {
    const registration = await navigator.serviceWorker.getRegistration(new URL('../', import.meta.url));
    const sub = await registration?.pushManager.getSubscription();
    if (!currentSession(userId, version)) return;
    const optedIn = Boolean(sub && ownsPush());
    const stored = optedIn ? await setPushConsent(sub, ownsPush) : await setPushConsent(null);
    if (!currentSession(userId, version)) return;
    const enabled = optedIn && stored && ownsPush();
    if (pushEnabled !== enabled) { pushEnabled = enabled; emit(); }
    if (reconnect && enabled) {
      const auth = await memberSession(userId);
      if (ownsPush()) await rpc('register_push', { p_subscription: sub.toJSON() }, auth.access);
    }
  } catch { /* The browser may disable push in private browsing. */ }
}
async function enablePush() {
  requireMember();
  const status = pushStatus();
  if (status === 'demo') throw Error('Notifications are available in the private app. You can try sharing a message here.');
  if (status === 'install') throw Error('Open Our Usual from your Home Screen to enable notifications.');
  if (status === 'unconfigured') throw Error('Push notifications haven’t been set up for this app. You can use Messages.');
  if (status === 'unsupported') throw Error('This browser can’t receive push notifications. You can use Messages.');
  if (status === 'blocked') throw Error('Allow notifications for Our Usual in your device settings.');
  const userId = state.user.id, version = sessionVersion;
  const current = () => currentSession(userId, version);
  // Keep the permission request directly within the opt-in button’s activation.
  if (await Notification.requestPermission() !== 'granted') throw Error('Notifications are off. You can still use Messages.');
  if (!current()) throw Error('Your sign-in changed. Try again.');
  const registration = await navigator.serviceWorker.getRegistration(new URL('../', import.meta.url));
  if (!registration?.active) throw Error('The app is still getting ready. Try enabling nudges again in a moment.');
  const encodedKey = config.vapidPublicKey.replace(/-/g, '+').replace(/_/g, '/');
  const serverKey = Uint8Array.from(atob(encodedKey), ch => ch.charCodeAt(0));
  const sub = await registration.pushManager.getSubscription() ||
    await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: serverKey });
  const auth = await memberSession(userId);
  await rpc('register_push', { p_subscription: sub.toJSON() }, auth.access);
  if (!current()) throw Error('Your sign-in changed. Try again.');
  try {
    write('pushOwner', userId);
    if (!await setPushConsent(sub, current)) throw Error('Consent unavailable.');
  } catch {
    if (!current()) throw Error('Your sign-in changed. Try again.');
    localStorage.removeItem(key('pushOwner'));
    pushEnabled = false;
    await Promise.all([
      setPushConsent(null),
      rpc('unregister_push', { p_endpoint: sub.endpoint }, auth.access).catch(() => {}),
    ]);
    throw Error('Couldn’t save notification settings. Free up space on this device and try again.');
  }
  if (!current()) throw Error('Your sign-in changed. Try again.');
  pushEnabled = true;
  emit();
}

async function signOut() {
  const auth = read('auth');
  const purge = clearPrivate();
  const version = sessionVersion;
  const signedOut = () => sessionVersion === version && !read('auth');
  localStorage.removeItem(key('demo'));
  sessionStorage.removeItem(key('demoRole'));
  liveMode();
  const [[photosCleared, consentCleared]] = await Promise.all([purge, photoFiles('demo', files => files.clear()).catch(() => {})]);
  const warnings = [];
  if (!photosCleared || !consentCleared) warnings.push('Couldn’t clear all offline data. Clear website data for this site in Settings.');
  // Detach the browser endpoint even when remote sign-out is unreachable.
  let registration, sub;
  try {
    registration = await navigator.serviceWorker?.getRegistration(new URL('../', import.meta.url));
    sub = await registration?.pushManager?.getSubscription();
    if (sub && signedOut()) await sub.unsubscribe();
  } catch { /* A device can go offline before its push subscription detaches. */ }
  try {
    const notifications = await registration?.getNotifications?.();
    if (signedOut()) notifications?.forEach(n => n.close());
  } catch { /* Local account data has already been cleared. */ }
  if (auth && navigator.onLine) {
    try {
      if (sub && signedOut()) await rpc('unregister_push', { p_endpoint: sub.endpoint }, auth.access);
    } catch { /* Expired endpoints are pruned by the sender. */ }
    try { await request('/auth/v1/logout?scope=local', { method: 'POST', token: auth.access }); }
    catch { warnings.push('Server sign-out could not be confirmed.'); }
  }
  if (warnings.length && signedOut()) update({ error: 'Signed out on this device. ' + warnings.join(' ') });
}

const nudgeResults = {
  accepted: ['sent', 'The push service accepted your nudge.'],
  already_sent: ['already_sent', 'This nudge was already sent to the push service.'],
  pending: ['uncertain', 'Your nudge is still being processed.'],
  failed: ['failed', 'The push service could not send your nudge. You can use Messages.'],
  uncertain: ['uncertain', 'The push service could not confirm your nudge. You can use Messages.'],
};
const nudgesInFlight = new Map();
async function nudge(planId, kind) {
  if (!state.user) throw Error('Sign in to send a nudge.');
  const plan = state.plans.find(p => p.id === planId);
  if (!plan || plan.date !== todayNY() || state.visits.some(v => v.planId === planId || v.date === plan.date)) throw Error('Nudges are for an active morning today.');
  // Old installed shells supplied only a plan ID. Their button already has a fixed label.
  if (kind === undefined) kind = state.user.role === 'writer' ? 'meet' : 'heading';
  if (kind !== 'meet' && kind !== 'heading') throw Error('Choose a morning nudge.');
  const cafe = state.cafes.find(c => c.id === plan.cafeId);
  const text = kind === 'meet' ? 'Meet me back at ' + (cafe?.name || 'the café') + ' ☕' : 'Heading back to ' + (cafe?.name || 'the café') + ' ☕';
  if (!navigator.onLine) return { status: 'unavailable', message: 'You’re offline. You can still open a draft in Messages.', text };
  if (state.mode === 'demo') return { status: 'unavailable', message: 'Demo nudges stay here. Try sharing a message instead.', text };
  if (!config.vapidPublicKey) return { status: 'unavailable', message: 'Push notifications haven’t been set up for this app. You can use Messages.', text };
  const id = state.user.id + ':' + planId + ':' + kind;
  if (nudgesInFlight.has(id)) return nudgesInFlight.get(id);
  const recipient = state.memberNames[roles.find(role => role !== state.user.role)] || 'your partner';
  const send = (async () => {
    let auth;
    try { auth = await memberSession(); }
    catch (error) {
      if (error.status !== 0) throw error;
      return { status: 'unavailable', message: 'Couldn’t connect to send a nudge. You can use Messages.', text };
    }
    try {
      const response = await request('/functions/v1/nudge', {
        method: 'POST', token: auth.access, body: { plan_id: planId, kind },
      });
      if (response?.status === 'unavailable') {
        return { status: 'unavailable', text,
          message: `${recipient} can’t receive notifications right now. Try Messages.` };
      }
      const [status, message] = nudgeResults[response?.status] || nudgeResults.uncertain;
      if (status === 'sent' && response.totalDevices > response.acceptedDevices) {
        return { status, text, message: `The push service accepted your nudge for ${response.acceptedDevices} of ${response.totalDevices} devices.` };
      }
      return { status, message, text };
    } catch (error) {
      if (error.status === 404) return { status: 'unavailable', message: 'Push is unavailable. You can use Messages.', text };
      if ([401, 403, 400, 409].includes(error.status)) throw error;
      const [status, message] = nudgeResults.uncertain;
      return { status, message, text };
    }
  })();
  nudgesInFlight.set(id, send);
  try { return await send; } finally { nudgesInFlight.delete(id); }
}

export const store = {
  state, configured, emailCodes: config.emailCodes === true, init, refresh, setPlan, saveVisit, saveNote, deleteVisit,
  giftPending: id => giftOpening(id, false),
  claimGiftOpening: id => giftOpening(id, true),
  addPhoto, loadPhoto, loadPhotoBytes, removePhoto,
  saveCafe, setCafeArchived, cancelPlan, requestCode, signIn, signInWithGiftCode, signOut, enablePush, pushStatus, nudge,
  subscribe(fn) { subscribers.add(fn); return () => subscribers.delete(fn); },
  enterDemo() {
    ++syncVersion;
    write('mode', 'demo', sessionStorage);
    showDemo();
  },
  async leaveDemo() {
    liveMode();
    await refresh().catch(() => {});
  },
  switchRole(role) {
    if (state.mode !== 'demo' || !roles.includes(role)) throw Error('This switch is for demo accounts.');
    write('demoRole', role, sessionStorage);
    showDemo();
  },
};
