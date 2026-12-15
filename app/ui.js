import { cafeSearchUrl, giftDayNY, greetingNY, nextMorningNY, openingTime, shareNudge, store, todayNY } from './store.js';
import { icon, postmark, stamp, sunburst } from './graphics.js';
import { installPhotoGallery, offlineJpegUrl } from './gallery.js';
import { preparePhoto } from './photo.js';
import { installVisitSheetSizing } from './visit-sheet.js';

const dateFormat = (day, opts) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...opts }).format(new Date(day + 'T12:00:00Z'));
const h = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]),
  );
const fullDate = (day) =>
  dateFormat(day, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const shortDate = (day) => dateFormat(day, { month: 'short', day: 'numeric' });
const state = store.state;
const cafe = (id) => state.cafes.find((c) => c.id === id);
const visit = (id) => state.visits.find((v) => v.id === id);
const plan = (id) => state.plans.find((p) => p.id === id);
const placeName = (v) => v?.place || cafe(v?.cafeId)?.name || 'A morning together';
function hours(c, day, unknown = 'Opening time unknown') {
  const time = openingTime(c, day);
  return time ? 'Usually opens at ' + time : unknown;
}
const action = (name, label, style = 'secondary', id = '') =>
  `<button type="button" class="${style}" data-action="${name}" data-id="${h(id)}">${label}</button>`;
const mapsLink = (c) =>
  c
    ? `<a class="text-link" href="${h(c.mapsUrl)}" target="_blank" rel="noopener noreferrer">${
      icon('pin', 16)
    } ${
      state.mode === 'demo' && c.mapsUrl === 'https://maps.apple.com/?q=West%20Village%2C%20New%20York'
        ? 'Neighborhood map'
        : c.mapsUrl === cafeSearchUrl(c.name)
        ? 'Search Apple Maps'
        : 'Apple Maps'
    } ${icon('link', 14)}</a>`
    : '';
function noteBy(role) {
  if (role === state.user?.role) return 'Your note';
  const name = state.memberNames?.[role];
  return name ? 'From ' + name : 'From your partner';
}
function cardNote(v) {
  const own = state.user.role;
  const author = Object.keys(v.notes).find((role) => role !== own && v.notes[role]) || own;
  return { text: v.notes[author], signature: state.memberNames?.[author] };
}
const brand = '<span class="brand"><img src="./assets/bear-postmark.svg" width="39" height="39" alt=""><span>Our Usual</span></span>';
const view = { page: 'today', date: todayNY(), automaticDate: true, giftVisitId: null, cafeId: null, month: '', linkedPlanId: null };
let giftRequest = null, openingFromCode = false, interaction = 0;
function leaveGift() {
  giftRequest = null;
  view.giftVisitId = null;
}
function selectMorning(day, linkedPlanId = null) {
  view.linkedPlanId = linkedPlanId;
  view.date = day;
  view.automaticDate = false;
  leaveGift();
}
let oldUser = '', pendingEmail = '', shareText = '', pickerContext = null, lastFocus = null, lastMarkup = '';
const main = document.querySelector('#main'),
  sheet = document.querySelector('#sheet'),
  panel = document.querySelector('#sheet-content');
const setSheetVisit = installVisitSheetSizing(sheet);
const pageStatus = document.createElement('div');
let lastStatus = '', sheetDetail = null, lastSheetMarkup = '', lastShell = '';
const gallery = installPhotoGallery(sheet);
const photoDrafts = new WeakMap();
function navs() {
  return [['today', 'sun', 'Today'], ['mornings', 'book', 'Our mornings'], ['places', 'pin', 'Places']].map((
    [key, mark, name],
  ) =>
    `<button class="nav-item ${view.page === key ? 'active' : ''}" data-action="nav" data-id="${key}" ${
      view.page === key ? 'aria-current="page"' : ''
    }>${icon(mark, 18)}<span>${name}</span></button>`
  ).join('');
}
function shell() {
  const logged = Boolean(state.user);
  const shellKey = [state.mode, logged, view.page].join('/');
  if (lastShell === shellKey) return;
  lastShell = shellKey;
  const nav = logged ? navs() : '';
  const demo = state.mode === 'demo' ? action('settings', '<i></i> Fictional demo', 'demo-indicator') : '';
  document.querySelector('#header').innerHTML =
    `<div class="header-inner"><button class="brand-button" data-action="nav" data-id="today" aria-label="Our Usual home">${brand}</button>${
      logged ? `<nav class="desktop-nav" aria-label="Main navigation">${nav}</nav>` : ''
    }<div class="header-end">${demo}${
      logged
        ? '<button class="gear icon-button" data-action="settings" aria-label="Settings">' +
          icon('settings', 21) + '</button>'
        : ''
    }</div></div>`;
  document.querySelector('#phone-nav').innerHTML = nav;
  document.body.classList.toggle('signed-in', logged);
}
function featuredCard(v, gift = false) {
  const name = placeName(v), note = cardNote(v);
  const heading = h(name).replace(/ · (.+)$/, ' <span class="place-subtitle">$1</span>');
  const names = ['writer', 'runner'].map((role) => state.memberNames?.[role]);
  const caption = names.every(Boolean)
    ? names.map(h).join(' <b aria-hidden="true">✦</b> ')
    : 'WEST VILLAGE <b aria-hidden="true">✦</b> NEW YORK';
  const number = state.visits.length - state.visits.indexOf(v);
  const first = v.featured && number === 1;
  const serial = String(number).padStart(3, '0');
  return `<article class="ticket-wrap">
    <div class="ticket">
      <div class="picture"><img src="./assets/village-cafe.webp" alt="An illustration of an imagined West Village café"><span class="print-caption">${caption}</span></div>
      <div class="memory-copy">
        <div class="card-meta"><span class="eyebrow">${
    icon('bookmark', 13)
  } ${first ? 'Our first morning' : 'A saved morning'}</span><span class="serial">Nº ${serial}</span></div>
        <h2 aria-label="${h(name)}">${heading}</h2><div class="memory-date">${icon('calendar', 15)} ${h(fullDate(v.date))}</div>
        ${note.text ? `<blockquote>“${h(note.text)}”</blockquote>` : ''}
        ${note.text && note.signature ? `<span class="note-signature">— ${h(note.signature)}</span>` : ''}
        <div class="memory-footer">${gift
          ? `<button type="button" class="open-postcard" data-action="visit" data-id="${h(v.id)}" aria-label="Open morning"></button>`
          : action('visit', `Open morning ${icon('right', 16)}`, 'text-link', v.id)
        }${postmark()}</div>
      </div>
    </div></article>`;
}
function choice(type, cafes, showSuggestion) {
  const usual = type === 'usual';
  const c = cafes[0];
  let detail = usual ? 'Choose a favorite café' : 'Add a café you have in mind';
  if (usual && showSuggestion && cafes.length === 1) detail = c.name;
  if (!usual && c) detail = 'Pick a spot or add a café';
  const opens = usual && cafes.length === 1 ? hours(c, view.date, '') : '';
  return `<button class="choice ${usual ? 'rose' : 'sage'}" data-action="pick" data-id="${type}">${
    stamp(usual ? 'coffee' : 'map')
  }<span class="choice-copy"><strong>${usual ? 'Our usual' : 'Somewhere new'}</strong><span>${
    h(detail)
  }</span>${opens ? `<small class="choice-hours">${icon('clock', 13)} ${h(opens)}</small>` : ''}</span><span class="circle-arrow">${icon('right', 19)}</span></button>`;
}
function dateChoice() {
  return `<button type="button" class="date-choice" data-action="date" aria-label="Change date, ${h(fullDate(view.date))}">${icon('calendar', 15)} ${view.date === todayNY() ? 'Today' : dateFormat(view.date, { weekday: 'short' })}, ${shortDate(view.date)} ${icon('down', 13)}</button>`;
}
function visitCard(v, i = 0) {
  const note = cardNote(v).text;
  const photo = view.page === 'mornings' && !v.deleting && v.photos?.[0];
  const stampLabel = dateFormat(v.date, view.page === 'mornings' ? { weekday: 'short' } : { month: 'short' });
  return `<button class="archive-row tone-${i % 3}" data-action="visit" data-id="${
    h(v.id)
  }"><time class="date-stamp" datetime="${h(v.date)}" aria-label="${h(fullDate(v.date))}"><small>${stampLabel}</small><strong>${
    v.date.slice(8).replace(/^0/, '')
  }</strong></time><span class="row-copy"><strong>${h(placeName(v))}</strong>${note ? `<span>${h(note)}</span>` : ''}</span>${
    photo ? `<span class="archive-photo" data-photo="${h(photo.id)}" role="img" aria-label="Includes photos">${icon('photo', 17)}</span>` : icon('chevron', 15)
  }</button>`;
}
// Show a tiny print only for a photo already on this phone. Scrolling the
// history must not download a library of full-resolution private images.
const prints = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    prints.unobserve(entry.target);
    showPrint(entry.target).catch(() => {}); // The photo mark remains available.
  }
});
async function showPrint(target) {
  const bytes = await store.loadPhotoBytes(target.closest('button').dataset.id, target.dataset.photo, { cachedOnly: true });
  if (!bytes || !target.isConnected) return;
  const image = new Image();
  image.src = offlineJpegUrl(bytes);
  await image.decode();
  if (!target.isConnected) return;
  const print = document.createElement('canvas');
  print.width = print.height = 120;
  const size = Math.min(image.width, image.height);
  print.getContext('2d').drawImage(image, (image.width - size) / 2, (image.height - size) / 2, size, size, 0, 0, 120, 120);
  target.replaceChildren(print);
}
function savedPlanVisit(p) {
  return state.visits.find((v) => v.planId === p.id) || state.visits.find((v) => v.date === p.date);
}
function planCard(p) {
  const c = cafe(p.cafeId), active = p.date === todayNY();
  return `<div class="plan-card" id="shared-plan"><div class="plan-name"><h3>${
    h(c?.name || 'Our café')
  }</h3>${mapsLink(c)}</div><p class="plan-hours">${icon('clock', 15)} ${h(hours(c, p.date))}</p>${c?.detail ? `<p class="plan-detail">${h(c.detail)}</p>` : ''}${
    active
      ? `<div class="actions nudge-actions" role="group" aria-label="Morning nudges">
    ${action('meet', 'Meet me back here ☕', 'secondary', p.id)}
    ${action('heading', 'Heading back', 'secondary', p.id)}
  </div>`
      : ''
  }<div class="actions">${
    p.date <= todayNY() ? action('save-plan', 'Save this morning', 'primary', p.id) : ''
  }${
    p.date >= todayNY() ? action('change-plan', 'Change plan', active ? 'text-link' : 'secondary', p.id) : ''
  }${p.date < todayNY() ? action('cancel-plan', 'Cancel plan', 'text-link', p.id) : ''}</div></div>`;
}
function morningPlanner(p, completed, remaining, now) {
  let title = view.automaticDate && view.date === now ? 'Where to this morning?' : 'Choose a café';
  if (completed) title = 'Our saved morning';
  else if (p) title = p.date === now ? 'Today’s plan' : (p.date > now ? 'Our next morning' : 'An earlier plan');
  const content = completed ? `<div id="shared-plan">${featuredCard(completed)}</div>` : p ? planCard(p) :
    `<div class="choices">${choice('usual', state.cafes.filter(c => c.usual && !c.archived), view.automaticDate)}${choice('new', state.cafes.filter(c => !c.usual && !c.archived), view.automaticDate)}</div>`;
  const links = (plans) => plans.map(other => action('view-plan',
    `${h(shortDate(other.date))} · ${h(cafe(other.cafeId)?.name)} ${icon('chevron', 12)}`, 'mini-plan', other.id)).join('');
  const future = remaining.filter(other => other.date >= now);
  const past = remaining.filter(other => other.date < now);
  return `<section class="pick-section"><div class="section-head"><h2>${title}</h2>${dateChoice()}</div>
    ${content}
    ${future.length ? `<details class="earlier-plans"><summary>Other planned mornings</summary><div class="other-plans">${links(future)}</div></details>` : ''}
    ${past.length ? `<details class="earlier-plans"><summary>Earlier plans</summary><div class="other-plans">${links(past)}</div></details>` : ''}
  </section>`;
}
function linkedMorningDate(id) {
  return state.visits.find(v => v.planId === id)?.date || plan(id)?.date;
}
function postcard(v, next, member, now) {
  const holiday = now <= '2026-12-25';
  const salutation = holiday ? 'Merry Christmas' : 'For you';
  const title = member ? `${salutation}, <span><em>${h(member)}.</em> ${sunburst()}</span>` : salutation;
  const invitation = next ? 'See our next morning' : 'Pick our next morning';
  return `<section class="gift-opening">
    <div class="greeting"><h1>${title}</h1></div>
    ${featuredCard(v, true)}
    ${action('from-postcard', invitation + ' ' + icon('right', 18), 'primary', next?.id)}
  </section>`;
}
function today() {
  // Keep the planner from flashing up behind a first sign-in while the server
  // checks the receipt. A returning session and offline reading stay immediate.
  if (openingFromCode && giftRequest) return '<p class="loading" role="status">Opening our mornings…</p>';
  const instant = new Date();
  const now = todayNY(instant);
  const greeting = greetingNY(instant);
  const member = state.memberNames?.[state.user.role];
  const christmas = now.endsWith('-12-25');
  const salutation = christmas ? 'Merry Christmas,' : greeting + ',';
  const lead = member ? salutation : (christmas ? 'Merry' : 'Good');
  const ending = member || (christmas ? 'Christmas' : greeting.toLowerCase());
  const openPlans = state.plans.filter(p => !savedPlanVisit(p)).sort((a, b) => a.date.localeCompare(b.date));
  const featured = view.giftVisitId && state.visits.find(v => v.featured && !v.deleting && v.id === view.giftVisitId);
  if (featured) return postcard(featured, openPlans.find(p => p.date >= now), member, now);
  if (view.linkedPlanId) view.date = linkedMorningDate(view.linkedPlanId) || view.date;
  else if (view.automaticDate) {
    const upcoming = openPlans.find(p => p.date >= now);
    view.date = upcoming?.date || nextMorningNY(instant, state.visits.some(v => v.date === now));
  }
  const p = openPlans.find(plan => plan.date === view.date);
  const completed = state.visits.find(v => v.date === view.date);
  const planner = morningPlanner(p, completed, openPlans.filter(other => other.date !== view.date), now);
  const recent = state.visits.filter(v => v.id !== completed?.id).slice(0, 2);
  const heading = `<div class="greeting"><div><div class="eyebrow date-line"><span></span>${
    h(dateFormat(now, { weekday: 'long', month: 'long', day: 'numeric' }))
  }</div><h1${christmas ? ' class="christmas-greeting"' : ''}>${lead} <span><em>${h(ending)}.</em> ${greeting === 'Evening' ? icon('moon', 29) : sunburst()}</span></h1></div><span class="locale">${
    icon('pin', 14)
  } West Village, NY</span></div>`;
  const overview = !completed
    ? `<div class="morning-sections everyday-home">${heading}<div class="neighborhood-print" aria-hidden="true"><img src="./assets/village-cafe.webp" alt=""></div>${planner}</div>`
    : `${heading}<div class="morning-sections">${planner}</div>`;
  return `${overview}
  ${recent.length ? `<section class="recent-section"><div class="section-head"><h2>Recently saved</h2>${
    action('nav', `View all ${icon('right', 15)}`, 'text-link', 'mornings')
  }</div>
  <div class="recent-grid">${recent.map(visitCard).join('')}</div></section>` : ''}`;
}
function mornings() {
  const matchesMonth = (v) => !view.month || v.date.startsWith(view.month);
  const atPlace = state.visits.filter((v) => !view.cafeId || v.cafeId === view.cafeId);
  const filtered = atPlace.filter(matchesMonth);
  const placeIds = new Set(state.visits.filter(matchesMonth).map((v) => v.cafeId));
  const places = state.cafes.filter((c) => placeIds.has(c.id) || c.id === view.cafeId);
  const months = new Set(atPlace.map((v) => v.date.slice(0, 7)));
  if (view.month) months.add(view.month);
  const monthLabel = (m) => dateFormat(m + '-01', { month: 'long', year: 'numeric' });
  const placeFilter = view.cafeId || (places.length && placeIds.size > 1)
    ? `<label>Place<select id="filter-cafe"><option value="">All places</option>${places.map((c) =>
      `<option value="${h(c.id)}" ${c.id === view.cafeId ? 'selected' : ''}>${h(c.name)}</option>`
    ).join('')}</select></label>`
    : '';
  const monthFilter = view.month || months.size > 1
    ? `<label>Month<select id="filter-month"><option value="">All months</option>${[...months].sort().reverse().map((m) =>
      `<option value="${h(m)}" ${m === view.month ? 'selected' : ''}>${monthLabel(m)}</option>`
    ).join('')}</select></label>`
    : '';
  const rows = filtered.map((v, i) => {
    const month = v.date.slice(0, 7);
    const startsMonth = !i || !filtered[i - 1].date.startsWith(month);
    return (startsMonth ? `<h2 class="archive-month">${monthLabel(month)}</h2>` : '') + visitCard(v, i);
  }).join('');
  return `<div class="page-head"><h1>Our <em>mornings.</em></h1>${
    action('new-visit', icon('plus', 17) + ' Save a morning', 'primary')
  }</div>
  ${placeFilter || monthFilter ? `<div class="filters">${placeFilter}${monthFilter}</div>` : ''}
  <div class="history-list">${rows || '<p class="empty-state">No saved mornings here yet.</p>'}</div>`;
}
function places() {
  const active = state.cafes.filter(c => !c.archived);
  return `<div class="page-head"><h1>Our <em>places.</em></h1>${
    action('add-cafe', icon('plus', 17) + ' Add a place', 'primary')
  }</div><div class="section-head"><h2>Opening times</h2>${dateChoice()}</div><div class="cafe-grid">${
    active.map((c) =>
      `<button class="cafe-tile" data-action="cafe" data-id="${h(c.id)}"><span class="cafe-tile-meta">${
        icon(c.usual ? 'cup' : 'pin', 24)
      }${c.usual ? '<span>OUR USUAL</span>' : ''}</span><strong>${h(c.name)}</strong>${
        c.detail ? `<span>${h(c.detail)}</span>` : ''
      }<small>${icon('clock', 14)} ${h(hours(c, view.date))}</small></button>`
    ).join('') || '<div class="empty-state">Add a café to your collection.</div>'
  }</div>`;
}
function removedPlaces() {
  const removed = state.cafes.filter(c => c.archived);
  return removed.length ? `<details class="removed-places"><summary>Restore a café</summary>${
    removed.map(c => action('cafe', h(c.name) + ' ' + icon('chevron', 14), 'text-link', c.id)).join('')
  }</details>` : '';
}
function emailLogin() {
  return `<details class="hours-details" ${pendingEmail ? 'open' : ''}><summary>Use an email code</summary>
      <form method="post" data-form="${pendingEmail ? 'verify' : 'request-code'}">${
        pendingEmail
          ? `<p class="subtle">Enter the code sent to <strong>${
            h(pendingEmail)
          }</strong>.</p><label>Email code<input autocomplete="one-time-code" inputmode="numeric" name="code" required autofocus></label>`
          : '<label>Your invited email<input type="email" name="email" required autocomplete="email" placeholder="you@example.com"></label>'
      }<p class="form-error" role="alert"></p><button class="primary" type="submit">${
        pendingEmail ? 'Open our mornings' : 'Email me a code'
      } ${icon('right', 16)}</button>${
        pendingEmail ? action('change-email', 'Use another email', 'text-link') : ''
      }</form></details>`;
}
function login() {
  return `<div class="welcome-wrap"><div class="welcome"><div class="welcome-art"><img src="./assets/village-cafe.webp" alt="An illustrated neighborhood café"></div><div class="welcome-body"><span class="eyebrow">${
    icon('lock', 14)
  } Private invitation</span><h1>Our <em>Usual.</em></h1>${
    store.configured
      ? `<p id="gift-code-hint">Use the code below the QR on your card. Dashes are optional.</p>
      <form id="auth-form" method="post" data-form="gift-sign-in" autocomplete="off">
        <div class="gift-code-label"><label for="gift-code">Gift code</label><button type="button" id="gift-code-toggle" aria-controls="gift-code">Show code</button></div>
        <input id="gift-code" name="giftCode" type="password" aria-describedby="gift-code-hint gift-code-error" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" enterkeyhint="go" required>
        <p id="gift-code-error" class="form-error" role="alert"></p><button class="primary" type="submit">Open our mornings ${icon('right', 16)}</button>
      </form>${store.emailCodes ? emailLogin() : ''}`
      : '<p class="subtle">The private invitation opens once the two accounts are configured.</p>'
  }${store.configured ? '' : action('demo', 'Explore the fictional demo', 'text-link')}</div></div></div>`;
}
// Keep one native, pasteable password field. Count the characters before
// the caret so a correction in the first group doesn't jump to the end.
function formatGiftCode(event) {
  const input = event.target;
  if (input.id !== 'gift-code' || event.isComposing) return;
  const compact = value => value.toUpperCase().replace(/[\s-]/g, '');
  const original = input.value;
  const grouped = compact(original).match(/.{1,4}/g)?.join('-') || '';
  if (original === grouped) return;
  const count = compact(original.slice(0, input.selectionStart)).length;
  let caret = count + Math.max(0, Math.floor((count - 1) / 4));
  if (event.inputType === 'deleteContentForward' && grouped[caret] === '-') caret++;
  input.value = grouped;
  input.setSelectionRange(caret, caret);
}
main.addEventListener('input', formatGiftCode);
main.addEventListener('compositionend', formatGiftCode);

function render() {
  const identity = state.mode + '/' + (state.user?.id || '');
  if (identity !== oldUser) {
    view.linkedPlanId = null;
    leaveGift();
    view.automaticDate = true;
  }
  if (oldUser && oldUser !== identity) {
    gallery.clear();
    if (sheet.open) sheet.close();
    // Remove content synchronously, including when a tab signs out elsewhere.
    panel.replaceChildren();
    lastFocus = null;
    pendingEmail = '';
    interaction++;
    shareText = '';
    pickerContext = null;
    setRoute();
    view.date = todayNY();
    lastMarkup = '';
    clearTimeout(noticeTimer);
    document.querySelector('#notice').textContent = '';
  }
  oldUser = identity;
  shell();
  const offline = !state.online
    ? `<p class="status-ribbon">${icon('wifi', 16)} Offline reading · Reconnect to make changes.</p>`
    : '';
  const errors = state.error ? `<p class="status-ribbon" role="alert">${h(state.error)}</p>` : '';
  const status = offline + errors;
  if (lastStatus !== status) {
    pageStatus.innerHTML = status;
    lastStatus = status;
  }
  const html = !state.user
      ? login()
      : view.page === 'mornings'
      ? mornings()
      : view.page === 'places'
      ? places()
      : today();
  if (lastMarkup !== html) {
    prints.disconnect();
    main.innerHTML = html;
    main.prepend(pageStatus);
    main.querySelectorAll('.archive-photo').forEach(node => prints.observe(node));
    lastMarkup = html;
  }
  if (sheet.open && sheetDetail?.type) {
    const { type, id } = sheetDetail;
    const record = type === 'visit' ? visit(id) : cafe(id);
    if (record) handlers[type](id);
    else sheet.close();
  }
  main.removeAttribute('aria-busy');
}
function go(page, filter = null) {
  if (page !== 'today' || view.automaticDate) view.linkedPlanId = null;
  if (sheet.open) sheet.close();
  leaveGift();
  Object.assign(view, { page, cafeId: filter, month: '' });
  const url = new URL(location.href);
  url.hash = page === 'today' ? '' : page;
  url.searchParams.delete('plan');
  if (url.href !== location.href) history.pushState({}, '', url);
  render();
  window.scrollTo({ top: 0 });
  main.focus({ preventScroll: true });
  if (page === 'today') showOpeningGift();
}
function openSheet(title, body, kicker = '', detail = null) {
  const isVisit = detail?.type === 'visit';
  const nested = Boolean(detail?.parentVisit);
  if (nested) {
    if (sheetDetail?.parentVisit === detail.parentVisit) {
      detail.returnScroll = sheetDetail.returnScroll;
      detail.returnAction = sheetDetail.returnAction;
    } else {
      detail.returnScroll = sheetDetail?.id === detail.parentVisit ? sheet.scrollTop : 0;
    }
  }
  const back = nested
    ? `<button type="button" class="sheet-back icon-button" data-action="back-to-visit" aria-label="Back to morning">${icon('back', 20)}</button>`
    : '';
  const close = `<button class="close-btn icon-button" data-action="close" aria-label="Close">${icon('close', 19)}</button>`;
  const toolbar = isVisit
    ? `<div class="visit-toolbar"><button type="button" class="visit-grip" data-action="resize-visit" aria-label="Expand morning" aria-expanded="false"></button>${close}</div>`
    : '<div class="sheet-handle"></div>';
  const markup = `${toolbar}<div class="sheet-head${nested ? ' nested-head' : ''}">${back}<div>${
    kicker ? `<span class="eyebrow">${h(kicker)}</span>` : ''
  }<h2 id="sheet-title" tabindex="-1">${
    h(title)
  }</h2>${isVisit ? `<p class="info-line">${icon('calendar', 15)} ${fullDate(detail.date)}</p>` : ''}</div>${isVisit ? postmark() : close}</div>${body}<p class="sheet-status" role="status" aria-live="polite"></p>`;
  const sameDetail = sheet.open && detail?.type && sheetDetail?.type === detail.type && sheetDetail.id === detail.id;
  if (sameDetail && markup === lastSheetMarkup) return;
  const scrollTop = sameDetail ? sheet.scrollTop : 0;
  const focusedAction = sameDetail ? document.activeElement?.dataset.action : null;
  if (!sheet.open) {
    lastFocus = document.activeElement;
    sheet.showModal();
  }
  sheetDetail = detail;
  lastSheetMarkup = detail ? markup : '';
  if (!isVisit) gallery.clear();
  panel.innerHTML = markup;
  setSheetVisit(isVisit ? detail.id : null);
  sheet.scrollTop = scrollTop;
  const nextFocus = focusedAction && [...panel.querySelectorAll('[data-action]:not(:disabled)')]
    .find(button => button.dataset.action === focusedAction);
  (nextFocus || panel.querySelector('#sheet-title')).focus({ preventScroll: true });
}
function backToVisit() {
  const context = sheetDetail;
  if (!context?.parentVisit || !visit(context.parentVisit)) {
    sheet.close();
    notify('This morning is no longer in your history.');
    return;
  }
  openVisit(context.parentVisit);
  sheet.scrollTop = context.returnScroll;
  panel.querySelector(`[data-action="${context.returnAction}"]`)?.focus({ preventScroll: true });
}
sheet.addEventListener('cancel', event => {
  if (sheetDetail?.parentVisit) {
    event.preventDefault();
    backToVisit();
  }
});
let noticeTimer;
function notify(text) {
  const box = sheet.open ? panel.querySelector('.sheet-status') : document.querySelector('#notice');
  box.textContent = text;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => box.textContent = '', 4500);
}
sheet.addEventListener('close', () => {
  if (sheet.open) return;
  gallery.clear();
  sheetDetail = null;
  lastSheetMarkup = '';
  panel.innerHTML = '';
  if ((document.activeElement === document.body || document.activeElement === main) && lastFocus?.dataset.action) {
    const opener = lastFocus.isConnected ? lastFocus : [...main.querySelectorAll('[data-action]')]
      .find(button => button.dataset.action === lastFocus.dataset.action && button.dataset.id === lastFocus.dataset.id);
    (opener || main).focus({ preventScroll: true });
  }
  lastFocus = null;
});
sheet.addEventListener('click', (e) => {
  if (e.target === sheet) {
    const r = sheet.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) sheet.close();
  }
});

const errorsHtml = '<p class="form-error" role="alert"></p>';
const submit = (label) =>
  `${errorsHtml}<button class="primary full" type="submit">${label} ${icon('right', 16)}</button>`;
const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
function visitGallery(v) {
  const photos = v.photos || [];
  if (!photos.length) return '';
  const caption = placeName(v) + ' on ' + fullDate(v.date);
  return `<section class="visit-gallery" aria-label="Photos" data-caption="${h(caption)}">${photos.map((photo, i) =>
    `<button class="gallery-tile" type="button" data-action="open-photo" data-id="${h(photo.id)}" aria-label="Open photo ${i + 1} of ${photos.length}">
      <img hidden alt=""><span class="photo-placeholder">Photo ${i + 1}</span></button>`).join('')}</section>`;
}
function openVisit(id) {
  const v = visit(id);
  if (!v) return;
  const c = cafe(v.cafeId);
  const notes = ['runner', 'writer'].filter((role) => v.notes[role]).map((role) =>
    `<div class="saved-note"><small class="eyebrow">${h(noteBy(role))}</small><blockquote>“${
      h(v.notes[role])
    }”</blockquote></div>`
  ).join('');
  const controls = v.deleting
    ? `<p>Deletion has started for this morning.</p>${action('delete-visit', 'Finish deletion', 'secondary', id)}`
    : `<div class="actions">${action('note', v.notes[state.user.role] ? 'Edit your note' : 'Add a note', 'secondary', id)}${
      action('add-photo', 'Add photos', 'secondary', id)
    }${action('edit-visit', 'Edit morning', 'text-link', id)}</div>`;
  openSheet(
    placeName(v),
    `${visitGallery(v)}${notes}${controls}${
      c
        ? `<div class="visit-history-link">${
          action('cafe-history', 'All mornings at ' + h(c.name) + ' ' + icon('right', 14), 'text-link', c.id)
        }</div>`
        : ''
    }`,
    state.mode === 'demo' ? 'Fictional demo morning' : '',
    { type: 'visit', id, date: v.date },
  );
  gallery.sync(v);
}
function photoForm(id) {
  if (!state.online) { notify('Connect to add a photo.'); return; }
  const v = visit(id);
  if (!v) return;
  openSheet('Add photos', `<form data-form="photo" data-id="${h(id)}">
    <label>Choose photos<input type="file" name="photo" accept="image/*" multiple required></label>
    <div class="photo-previews"></div>
    <p class="photo-preparing" role="status"></p>
    ${errorsHtml}<button type="submit" class="primary full" disabled><span>Save photos</span> ${icon('right', 16)}</button>
    </form>`, placeName(v), { parentVisit: id, returnAction: 'add-photo' });
}
async function previewChosenPhoto(input) {
  const form = input.form, files = Array.from(input.files), owner = oldUser;
  const draft = { photos: [], saved: 0, ready: false };
  photoDrafts.set(form, draft);
  const current = () => photoDrafts.get(form) === draft && form.isConnected && sheet.open && oldUser === owner;
  const previews = form.querySelector('.photo-previews');
  previews.replaceChildren();
  const submitButton = form.querySelector('[type="submit"]'), status = form.querySelector('[role="status"]');
  submitButton.disabled = true;
  const saveLabel = submitButton.querySelector('span');
  saveLabel.textContent = files.length > 1 ? `Save ${files.length} photos` : 'Save photo';
  form.querySelector('.form-error').textContent = '';
  status.textContent = '';
  for (const [index, file] of files.entries()) {
    status.textContent = files.length === 1 ? 'Preparing photo…' : `Preparing photo ${index + 1} of ${files.length}…`;
    try {
      const blob = await preparePhoto(file);
      if (!current()) return;
      draft.photos.push({ id: crypto.randomUUID(), blob });
      const thumbnail = new Image();
      thumbnail.alt = `Selected photo ${index + 1}`;
      const url = URL.createObjectURL(blob);
      thumbnail.src = url;
      previews.append(thumbnail);
      thumbnail.decode().catch(() => {}).finally(() => URL.revokeObjectURL(url));
    } catch (error) {
      if (!current()) return;
      const which = files.length > 1 ? `Photo ${index + 1} of ${files.length}. ` : '';
      form.querySelector('.form-error').textContent = which + (error.message || 'Couldn’t open this photo.');
      status.textContent = '';
      return;
    }
  }
  draft.ready = files.length > 0;
  status.textContent = '';
  submitButton.disabled = !draft.ready;
}
function visitForm(v, p) {
  const id = v?.id || '', linked = v?.planId || p?.id || '', day = v?.date || p?.date || todayNY();
  const picked = v?.cafeId || p?.cafeId || '';
  const places = state.cafes.filter(c => !c.archived || c.id === picked);
  const custom = Boolean(v && !v.cafeId) || !places.length;
  openSheet(
    v ? 'Edit morning' : 'Save a morning',
    `<form data-form="visit" data-id="${h(id)}" data-plan="${
      h(linked)
    }" data-expected-day="${h(p?.date)}" data-expected-cafe="${h(p?.cafeId)}"><label>Date<input type="date" name="date" value="${day}" max="${todayNY()}" required></label><label>Where we went<select name="cafeId" required>${
      !picked && !custom ? '<option value="" selected disabled>Choose a place</option>' : ''
    }${
      places.map((c) =>
        `<option value="${h(c.id)}" ${picked === c.id ? 'selected' : ''}>${h(c.name)}</option>`
      ).join('')
    }<option value="elsewhere" ${
      custom ? 'selected' : ''
    }>Somewhere else / change of plans</option></select></label><label id="custom-place" ${
      custom ? '' : 'hidden'
    }>Where did you end up?<input name="place" maxlength="200" ${custom ? 'required' : ''} value="${
      custom ? h(v?.place) : ''
    }" placeholder="A walk around the Village"></label><label>Your note <small>Optional</small><textarea rows="2" name="note" maxlength="500" placeholder="One thing you remember…">${
      h(v?.notes[state.user.role])
    }</textarea></label>${
      state.user.role === 'runner' && todayNY() < giftDayNY
        ? `<label class="check-row"><input type="checkbox" name="featured" ${
          v?.featured || (!v && !state.visits.length) ? 'checked' : ''
        }> Feature on the gift screen</label>` : ''
    }${submit('Save morning')}</form>${
      v ? `<div class="sheet-footer">${action('delete-visit', 'Delete morning', 'text-link', id)}</div>` : ''
    }`,
    'Our mornings', v ? { parentVisit: id, returnAction: 'edit-visit' } : null,
  );
}
function morningDateInput(date) {
  return `<label>Morning date<input name="date" type="date" min="${todayNY()}" required value="${h(date)}"></label>`;
}
function planSubmit(label) {
  return `<p class="map-hint" data-plan-hint hidden aria-live="polite"></p>${submit(label)}`;
}
function planOn(date) {
  return state.plans.find(p => p.date === date && !savedPlanVisit(p));
}
function samePlan(a, b) {
  return a?.id === b?.id && a?.date === b?.date && a?.cafeId === b?.cafeId;
}
function showPlanAction(form) {
  const hint = form?.querySelector('[data-plan-hint]');
  if (!hint || form.dataset.busy) return;
  const button = form.querySelector('[type=submit]');
  button.dataset.normal ||= button.innerHTML;
  button.innerHTML = button.dataset.normal;
  const day = form.elements.date.value;
  const existing = planOn(day);
  const other = existing?.id !== pickerContext.rid ? existing : undefined;
  pickerContext.other = other;
  hint.hidden = !other;
  if (!other) return;
  const name = cafe(other.cafeId)?.name || 'our café';
  hint.textContent = `We already picked ${name} for ${shortDate(day)}.`;
  if (pickerContext.rid) {
    hint.textContent += ' Choose a different date.';
    return;
  }
  const adding = form.dataset.form === 'cafe';
  const selected = form.elements.cafeId?.value;
  if (!adding && !selected) return;
  const label = selected === other.cafeId ? 'View our plan' :
    (adding ? 'Save café & replace ' : 'Replace ') + name;
  button.innerHTML = h(label) + ' ' + icon('right', 16);
}
function planRequest(date) {
  const { rid, original, other } = pickerContext;
  const existing = planOn(date);
  if (rid) {
    if (!original || !samePlan(original, plan(rid))) throw Error('Our plan changed. Reopen it to make changes.');
    if (existing && existing.id !== rid) throw Error('We already have a plan that day. Choose a different date.');
  } else if (!samePlan(other, existing)) {
    // The other phone changed this day while the picker was open. A second
    // submission must explicitly name the new café before replacing it.
    throw Error('Our plan changed. Check the date and café before saving.');
  }
  const target = rid ? original : other;
  return { date, id: target?.id, expectedDay: target?.date, expectedCafeId: target?.cafeId };
}
function cafeForm(id, returnTo = '') {
  const c = cafe(id);
  const withPlan = returnTo === 'plan';
  const usual = c ? c.usual : withPlan && pickerContext.type === 'usual';
  const exactMap = c && c.mapsUrl !== cafeSearchUrl(c.name) ? c.mapsUrl : '';
  const pickerName = withPlan && pickerContext.type === 'new' ? 'Somewhere new' : 'Add a café';
  openSheet(
    c ? 'Edit place' : pickerName,
    `<form data-form="cafe" data-id="${h(id)}" data-return="${returnTo}">
    <label>Café name<input name="name" required maxlength="100" value="${h(c?.name)}"></label>
    ${withPlan ? morningDateInput(pickerContext.date) : ''}
    <details class="cafe-details" ${c ? 'open' : ''}><summary>Café details <small>Optional</small></summary>
    <label>One useful detail<textarea rows="2" maxlength="320" name="detail" placeholder="A good table or a favorite order…">${h(c?.detail)}</textarea></label>
    <label>Apple Maps link<input type="url" inputmode="url" name="mapsUrl" maxlength="2048" value="${h(exactMap)}" placeholder="https://maps.apple.com/…"></label>
    <p class="map-hint">Leave blank to search Apple Maps by name in the West Village.</p>
    <details class="hours-details"><summary>${
      icon('clock', 16)
    } Opening times</summary><p class="subtle">Add the days you know.</p><div class="weekday-inputs">${
      days.map((d) =>
        `<label>${d.charAt(0).toUpperCase() + d.slice(1)}<input type="time" name="${d}" value="${
          h(c?.hours[d])
        }"></label>`
      ).join('')
    }</div></details><label class="check-row"><input type="checkbox" name="usual" ${usual ? 'checked' : ''}>
    Include in “Our usual”</label></details>${withPlan ? planSubmit('Save café &amp; plan') : submit('Save place')}</form>
    ${withPlan && pickerContext.canReturn ? action('back-to-picker', 'Back to cafés', 'text-link') : ''}`,
    withPlan ? '' : 'Places',
  );
  if (withPlan) showPlanAction(panel.querySelector('form'));
}
function openCafe(id) {
  const c = cafe(id);
  if (!c) return;
  openSheet(
    c.name,
    `${c.detail ? `<p>${h(c.detail)}</p>` : ''}<p class="info-line">${icon('clock', 16)} ${h(shortDate(view.date))} · ${
      h(hours(c, view.date))
    }</p>${mapsLink(c)}<div class="divider"></div><div class="actions">${
      c.archived ? action('restore-cafe', 'Restore café', 'primary', id) : action('plan-cafe', 'Plan a morning here', 'primary', id)
    }${action('edit-cafe', 'Edit place', 'secondary', id)}</div>${
      action('cafe-history', 'View mornings here ' + icon('right', 16), 'text-link', id)
    }${c.archived ? '' : `<div class="sheet-footer">${action('remove-cafe', 'Remove café', 'text-link', id)}</div>`}`,
    c.archived ? 'Removed from Places' : c.usual ? 'Our usual' : 'Our places',
    { type: 'cafe', id },
  );
}
function pickSheet(type, selected = '', rid = '', draftDate = '', original = null) {
  const pid = rid && plan(rid);
  const preferredDate = draftDate || pid?.date || view.date;
  const today = todayNY();
  const date = preferredDate < today ? today : preferredDate;
  const options = state.cafes.filter((c) => {
    if (c.archived) return false;
    if (type === 'usual') return c.usual;
    if (type === 'new') return !c.usual;
    if (type === 'place') return c.id === selected;
    return true;
  });
  pickerContext = { type, rid, date, selected, original: original || pid, canReturn: options.length > 0 };
  if (!options.length) {
    cafeForm('', 'plan');
    return;
  }
  if (!options.some(c => c.id === selected)) selected = '';
  const single = options.length === 1 && !rid && type !== 'new' ? options[0] : null;
  const title = rid ? 'Change the plan' : type === 'usual' ? 'Our usual' :
    type === 'new' ? 'Somewhere new' : 'Plan a morning';
  const opening = (c) => `<small class="opening" data-hours="${h(c.id)}">${icon('clock', 14)} ${h(hours(c, date))}</small>`;
  const choice = single
    ? `<div class="single-place"><input type="hidden" name="cafeId" value="${h(single.id)}">
        ${single.detail ? `<p>${h(single.detail)}</p>` : ''}${opening(single)}</div>`
    : `<fieldset class="radio-list"><legend>Pick a café</legend>${
      options.map((c) => `<label class="radio-place"><input type="radio" name="cafeId" value="${h(c.id)}"
        ${c.id === selected ? 'checked' : ''} required><span><strong>${h(c.name)}</strong>
        ${c.detail ? `<small>${h(c.detail)}</small>` : ''}${opening(c)}</span></label>`).join('')
    }</fieldset>`;
  openSheet(
    single ? single.name : title,
    `<form data-form="plan" data-id="${h(rid)}">${morningDateInput(date)}${choice}
    ${planSubmit(rid ? 'Save changes' : 'Save our plan')}</form>
    <div class="picker-tools">${action('add-from-picker', icon('plus', 15) + ' Add a new café', 'text-link')}
    <span ${single || selected ? '' : 'hidden'}>${action('edit-picker-cafe', 'Edit selected café', 'text-link')}</span></div>
    ${rid ? `<div class="sheet-footer">${action('cancel-plan', 'Cancel plan', 'text-link', rid)}</div>` : ''}`,
    single ? title : '',
  );
  showPlanAction(panel.querySelector('form'));
}
function settings() {
  const demo = state.mode === 'demo', status = store.pushStatus();
  const copy = {
    enabled: 'This phone can receive nudges from your partner.',
    available: 'Turn on notifications to receive nudges from your partner on this phone.',
    demo: 'Try a nudge to share a message in the demo.',
    install: 'To receive nudges on iPhone, add Our Usual to your Home Screen and open it there.',
    unconfigured: 'Push notifications haven’t been set up for this app. You can use Messages.',
    unsupported: 'This browser can’t receive push notifications. You can use Messages.',
    blocked: 'To receive nudges, allow notifications for Our Usual in your device settings.',
  };
  openSheet(
    'Settings',
    `${
      demo
        ? `<section class="settings-block"><h3>Fictional demo</h3><p>These cafés and mornings are made up. Demo changes stay in this browser.</p><p class="field-label">Try the app as</p><div class="segmented">${
          ['writer', 'runner'].map((role) =>
            `<button data-action="role" data-id="${role}" aria-pressed="${state.user.role === role}">${
              h(state.memberNames[role])
            }</button>`
          ).join('')
        }</div></section>`
        : `<section class="settings-block"><h3>Your account</h3><p>${
          state.memberNames[state.user.role]
            ? 'Signed in as ' + h(state.memberNames[state.user.role]) + '.'
            : 'You’re signed in.'
        }</p></section>`
    }
  <section class="settings-block"><h3>${icon('bell', 17)} Morning nudges</h3><p>${copy[status]}</p>${
      status === 'available' ? action('enable-push', 'Enable notifications', 'secondary') : ''
    }</section>
  ${removedPlaces()}
  <section class="settings-block"><h3>Home Screen</h3><p>In Safari, tap Share, then Add to Home Screen.</p></section>
  ${
      demo
        ? (store.configured ? action('private', 'Open private sign-in', 'primary') : '')
        : action('sign-out', 'Sign out and clear this device', 'secondary')
    }`,
    'Our Usual',
  );
}
function dateSheet() {
  openSheet(
    'Pick a morning',
    `<form data-form="date"><label>New York date<input name="date" type="date" value="${h(view.date)}" ${
      view.page === 'today' ? 'min="' + todayNY() + '"' : ''
    } required></label>${submit('Use this date')}</form>`,
  );
}
function setRoute() {
  leaveGift();
  view.linkedPlanId = null;
  const tab = location.hash.slice(1);
  view.page = ['today', 'places', 'mornings'].includes(tab) ? tab : 'today';
  view.cafeId = null;
  view.month = '';
}
async function showOpeningGift(fromCode = false) {
  if (giftRequest || view.giftVisitId || !state.user || !state.online || document.hidden || sheet.open ||
      view.page !== 'today' || !view.automaticDate || new URL(location.href).searchParams.has('plan')) return;
  const pinned = state.visits.find(v => v.featured && !v.deleting);
  if (!pinned) return;
  const request = store.giftPending(pinned.id);
  giftRequest = request;
  openingFromCode = fromCode && state.user.role === 'writer';
  if (openingFromCode) render();
  const pending = await request;
  if (giftRequest !== request) return;
  giftRequest = null;
  if (!pending || document.hidden || sheet.open || !visit(pinned.id)?.featured) {
    if (openingFromCode) render();
    return;
  }
  view.giftVisitId = pinned.id;
  render();
  window.scrollTo({ top: 0 });
  main.focus({ preventScroll: true });
  // Only consume the opening after a visible card has had a chance to paint.
  // Interrupted checks and failed replies can then retry on the next Home visit.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (document.hidden || sheet.open || view.giftVisitId !== pinned.id) return;
    const card = main.querySelector('.ticket-wrap');
    const rect = card?.getBoundingClientRect();
    if (rect && rect.top < innerHeight && rect.bottom > 0) store.claimGiftOpening(pinned.id);
  }));
}
function openLanding(fromCode = false) {
  if (new URL(location.href).searchParams.has('plan')) return followDeepLink();
  return showOpeningGift(fromCode);
}
async function followDeepLink() {
  const target = new URL(location.href).searchParams.get('plan');
  if (!target || !state.user) return;
  view.page = 'today';
  selectMorning(linkedMorningDate(target) || view.date, target);
  render();
  // Keep following the plan ID while fresh data arrives. Its date (or its
  // saved visit's date) can differ from the copy initially read offline.
  if (state.online && state.mode === 'live') await store.refresh().catch(() => {});
  if (view.linkedPlanId !== target || !state.user) return;
  if (linkedMorningDate(target)) {
    requestAnimationFrame(() => document.querySelector('#shared-plan')?.scrollIntoView({ block: 'center' }));
  } else notify('This plan is unavailable.');
}
async function sendNudge(id, kind) {
  const identity = oldUser, started = interaction;
  const result = await store.nudge(id, kind);
  if (oldUser !== identity) return;
  if (started !== interaction || sheet.open || document.hidden || view.page !== 'today') {
    // A response for an older action must never replace a draft or a newer share.
    notify(result.message);
    return;
  }
  shareText = result.text;
  const notSent = result.status === 'unavailable' || result.status === 'failed';
  const accepted = result.status === 'sent' || result.status === 'already_sent';
  const share = action('share', icon('send', 16) + ' Share via Messages', accepted ? 'secondary' : 'primary');
  const done = action('close', 'Done', accepted ? 'primary' : 'secondary');
  openSheet(
    notSent ? 'Nudge wasn’t sent' : 'Morning nudge',
    `<p role="status">${h(result.message)}</p><p class="message-draft">“${h(result.text)}”</p>${
      accepted ? done + share : share + done
    }`,
  );
}
const handlers = {
  'delete-visit': id => {
    if (!state.online) { notify('Connect to delete a morning.'); return; }
    const v = visit(id);
    if (!v) { sheet.close(); return; }
    openSheet('Delete this morning?', `<p><strong>${h(placeName(v))}</strong><br>${h(fullDate(v.date))}</p>
      <p>This permanently deletes the morning, its notes and its photos for both of you.</p>
      ${v.featured ? '<p>This is the memory chosen for the gift opening.</p>' : ''}
      <form data-form="delete-visit" data-id="${h(v.id)}" data-date="${h(v.date)}" data-place="${h(v.place)}">
        ${submit('Delete morning')}</form>`, '', { parentVisit: id, returnAction: 'delete-visit' });
  },
  'cancel-plan': id => {
    const p = plan(id);
    if (!p || savedPlanVisit(p)) { render(); return; }
    openSheet('Cancel this plan?', `<p>${h(cafe(p.cafeId)?.name)} · ${h(fullDate(p.date))}</p>
      <form data-form="cancel-plan" data-id="${h(id)}"><input type="hidden" name="date" value="${h(p.date)}">
      <input type="hidden" name="cafeId" value="${h(p.cafeId)}">${submit('Cancel plan')}</form>${action('close', 'Keep plan', 'text-link')}`);
  },
  'remove-cafe': id => {
    const c = cafe(id);
    if (!c || c.archived) return;
    const planned = state.plans.some(p => p.cafeId === id && !savedPlanVisit(p));
    openSheet('Remove this café?', `<p>${h(c.name)} will be removed from both of your café choices. You can restore it in Settings.</p>
      ${planned ? '<p>You have a plan here. To change it, open the plan on Today.</p>' : ''}
      <form data-form="remove-cafe" data-id="${h(id)}">${submit('Remove café')}</form>${action('cafe', 'Keep café', 'text-link', id)}`);
  },
  'restore-cafe': async id => {
    const owner = oldUser, started = interaction;
    await store.setCafeArchived(id, false);
    if (owner !== oldUser || started !== interaction || !sheet.open) return;
    go('places');
    notify('Café restored.');
  },
  'close': () => sheet.close(),
  'back-to-visit': backToVisit,
  'nav': (id) => {
    view.automaticDate = true;
    if (id === 'places') view.date = todayNY();
    go(id);
  },
  'settings': settings,
  'from-postcard': id => {
    const next = id && plan(id);
    selectMorning(next?.date || nextMorningNY(new Date(), true), next?.id);
    go('today');
  },
  'visit': openVisit,
  'add-photo': photoForm,
  'open-photo': gallery.open,
  'new-visit': () => visitForm(),
  'save-plan': (id) => visitForm(null, plan(id)),
  'edit-visit': id => {
    const v = visit(id);
    if (v) visitForm(v);
    else sheet.close();
  },
  'cafe': openCafe,
  'add-cafe': () => cafeForm(''),
  'edit-cafe': (id) => cafeForm(id),
  'add-from-picker': () => {
    const form = panel.querySelector('[data-form=plan]');
    pickerContext.date = form.elements.date.value || pickerContext.date;
    pickerContext.selected = form.elements.cafeId.value;
    cafeForm('', 'plan');
  },
  'back-to-picker': () => pickSheet(pickerContext.type, pickerContext.selected, pickerContext.rid,
    panel.querySelector('[name=date]').value, pickerContext.original),
  'edit-picker-cafe': () => {
    const form = panel.querySelector('[data-form=plan]');
    pickerContext.date = form.elements.date.value || pickerContext.date;
    cafeForm(form.elements.cafeId.value, 'selection');
  },
  'date': dateSheet,
  'pick': (id) => pickSheet(id),
  'change-plan': (id) => pickSheet('all', plan(id).cafeId, id),
  'plan-cafe': (id) => pickSheet('place', id),
  'cafe-history': (id) => go('mornings', id),
  'view-plan': (id) => {
    selectMorning(plan(id).date, id);
    render();
    document.querySelector('#shared-plan')?.scrollIntoView({ block: 'center' });
  },
  'note': id => {
    const v = visit(id);
    if (!v) { sheet.close(); return; }
    openSheet(
      'Your note',
      `<form data-form="note" data-id="${h(id)}"><label>${
        h(placeName(v))
      }<textarea name="note" rows="3" maxlength="500">${
        h(v.notes[state.user.role])
      }</textarea></label>${submit('Save note')}</form>`,
      'Our mornings', { parentVisit: id, returnAction: 'note' },
    );
  },
  'role': async (id) => {
    await store.switchRole(id);
    settings();
  },
  'enable-push': async () => {
    await store.enablePush();
    settings();
  },
  'meet': (id) => sendNudge(id, 'meet'),
  'heading': (id) => sendNudge(id, 'heading'),
  'share': async () => {
    const result = await shareNudge(shareText);
    if (result === 'shared') notify('Shared using the system share sheet.');
  },
  'sign-out': async () => {
    sheet.close();
    history.replaceState({}, '', new URL('.', location.href));
    await store.signOut();
    pendingEmail = '';
    render();
    if (!state.error) notify('Signed out on this device.');
  },
  'private': async () => {
    sheet.close();
    const url = new URL(location.href);
    url.searchParams.delete('demo');
    history.replaceState({}, '', url);
    await store.leaveDemo();
    render();
  },
  'demo': () => {
    pendingEmail = '';
    store.enterDemo();
    render();
    showOpeningGift();
  },
  'change-email': () => {
    pendingEmail = '';
    render();
  },
};
document.addEventListener('click', async (e) => {
  const toggle = e.target.closest('#gift-code-toggle');
  if (toggle) {
    const input = toggle.form.elements.giftCode;
    const reveal = input.type === 'password';
    input.type = reveal ? 'text' : 'password';
    toggle.textContent = reveal ? 'Hide code' : 'Show code';
    return;
  }
  const button = e.target.closest('[data-action]');
  if (!button || button.disabled) return;
  const handler = handlers[button.dataset.action];
  if (!handler) return;
  const openingVisit = !sheet.open && button.dataset.action === 'visit';
  // A delayed gift response must never move the screen after someone starts using it.
  const waiting = giftRequest && openingFromCode;
  giftRequest = null;
  if (waiting) render();
  interaction++;
  button.disabled = true;
  try {
    await handler(button.dataset.id);
    if (openingVisit && sheet.open) lastFocus = button;
  } catch (error) {
    notify(error.message || 'Try again in a moment.');
  } finally {
    button.disabled = false;
  }
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.name === 'photo' && el.form?.dataset.form === 'photo') previewChosenPhoto(el);
  if (el.id === 'filter-cafe' || el.id === 'filter-month') {
    if (el.id === 'filter-cafe') view.cafeId = el.value;
    else view.month = el.value;
    render();
    (document.getElementById(el.id) || main).focus({ preventScroll: true });
  }
  if (el.name === 'cafeId' && el.closest('[data-form="visit"]')) {
    const custom = el.value === 'elsewhere', field = document.querySelector('#custom-place');
    field.hidden = !custom;
    field.querySelector('input').required = custom;
  }
  if (el.name === 'date' && el.closest('[data-form="plan"]') && el.value) {
    panel.querySelectorAll('[data-hours]').forEach((node) =>
      node.innerHTML = icon('clock', 13) + ' ' + h(hours(cafe(node.dataset.hours), el.value))
    );
  }
  if (el.name === 'cafeId' && el.closest('[data-form="plan"]')) {
    panel.querySelector('.picker-tools > span').hidden = false;
  }
  if (el.name === 'date' || el.name === 'cafeId') showPlanAction(el.form);
});
async function handleForm(form, values) {
  const id = form.dataset.id;
  const signedInAs = oldUser;
  const stillOpen = () => oldUser === signedInAs && form.isConnected && sheet.open;
  switch (form.dataset.form) {
    case 'delete-visit': {
      const owner = oldUser;
      await store.deleteVisit(id, { date: form.dataset.date, place: form.dataset.place });
      if (owner === oldUser && form.isConnected && sheet.open) {
        go('mornings');
        notify('Morning deleted.');
      }
      break;
    }
    case 'photo': {
      const draft = photoDrafts.get(form), owner = oldUser;
      if (!draft?.ready) throw Error('Choose your photos first.');
      const total = draft.photos.length, status = form.querySelector('.photo-preparing');
      const current = () => oldUser === owner && form.isConnected && sheet.open;
      form.querySelector('.form-error').textContent = '';
      form.elements.photo.disabled = true;
      try {
        while (draft.saved < total && current()) {
          const photo = draft.photos[draft.saved];
          status.textContent = total === 1 ? 'Saving photo…' : `Saving photo ${draft.saved + 1} of ${total}…`;
          await store.addPhoto(id, photo.blob, photo.id);
          draft.saved++;
        }
      } catch (error) {
        status.textContent = total > 1 ? `${draft.saved} of ${total} confirmed saved. Tap Save to retry.` : '';
        throw error;
      } finally {
        form.elements.photo.disabled = false;
      }
      if (current()) {
        openVisit(id);
        notify(total === 1 ? 'Photo saved.' : `${total} photos saved.`);
      }
      break;
    }
    case 'cancel-plan':
      await store.cancelPlan({ id, date: values.date, cafeId: values.cafeId });
      if (!stillOpen()) break;
      selectMorning(values.date < todayNY() ? nextMorningNY() : values.date);
      go('today');
      notify('Plan canceled.');
      break;
    case 'remove-cafe':
      await store.setCafeArchived(id, true);
      if (!stillOpen()) break;
      go('places');
      notify('Café removed from Places.');
      break;
    case 'plan': {
      const request = planRequest(values.date);
      const alreadyChosen = !id && request.id && request.expectedCafeId === values.cafeId;
      const planned = alreadyChosen ? request.id : await store.setPlan({ ...request, cafeId: values.cafeId });
      if (!stillOpen()) break;
      selectMorning(values.date, planned);
      go('today');
      if (!alreadyChosen) notify('Morning planned.');
      break;
    }
    case 'cafe': {
      const withPlan = form.dataset.return === 'plan';
      const request = withPlan ? planRequest(values.date) : null;
      const context = pickerContext;
      const hours = Object.fromEntries(days.filter((day) => values[day]).map((day) => [day, values[day]]));
      if (!id && !form.dataset.draftId) form.dataset.draftId = crypto.randomUUID();
      const saved = await store.saveCafe({
        id: id || undefined,
        draftId: form.dataset.draftId,
        name: values.name,
        mapsUrl: values.mapsUrl,
        detail: values.detail,
        hours,
        usual: values.usual === 'on',
      });
      if (oldUser !== signedInAs || (!withPlan && !stillOpen())) break;
      if (form.dataset.return === 'selection') {
        pickSheet(context.rid ? 'all' : 'place', saved, context.rid, context.date, context.original);
        notify('Café updated.');
        break;
      }
      if (!withPlan) {
        go('places');
        notify('Place saved.');
        break;
      }
      // A retry after a connection error should reuse the café that was just saved.
      form.dataset.id = saved;
      let planned;
      try {
        planned = await store.setPlan({ ...request, cafeId: saved });
      } catch (error) {
        throw Error('Café saved. ' + error.message);
      }
      if (!stillOpen()) break;
      selectMorning(values.date, planned);
      go('today');
      notify('Morning planned.');
      break;
    }
    case 'visit': {
      const owner = oldUser;
      const custom = values.cafeId === 'elsewhere';
      const saved = await store.saveVisit({
        id: id || undefined,
        planId: form.dataset.plan || undefined,
        expectedDay: form.dataset.expectedDay || undefined,
        expectedCafeId: form.dataset.expectedCafe || undefined,
        date: values.date,
        cafeId: custom ? null : values.cafeId,
        place: custom ? values.place : undefined,
        note: id || values.note.trim() ? values.note : undefined,
        featured: form.elements.featured && (id || values.featured) ? values.featured === 'on' : undefined,
      });
      if (owner !== oldUser || !form.isConnected || !sheet.open) break;
      if (view.page === 'today') selectMorning(values.date);
      render();
      if (saved && visit(saved)) openVisit(saved);
      else sheet.close();
      notify('Morning saved.');
      break;
    }
    case 'note': {
      const owner = oldUser;
      const note = values.note.trim();
      if (note === (visit(id)?.notes[state.user.role] || '')) {
        openVisit(id);
        break;
      }
      await store.saveNote(id, note);
      if (owner !== oldUser || !form.isConnected || !sheet.open) break;
      openVisit(id);
      notify(note ? 'Note saved.' : 'Note removed.');
      break;
    }
    case 'date':
      selectMorning(values.date);
      sheet.close();
      render();
      break;
    case 'request-code':
      await store.requestCode(values.email);
      pendingEmail = values.email.trim();
      render();
      break;
    case 'gift-sign-in':
    case 'verify': {
      if (form.dataset.form === 'gift-sign-in') await store.signInWithGiftCode(values.giftCode);
      else await store.signIn(pendingEmail, values.code);
      form.reset();
      pendingEmail = '';
      render();
      if (!sheet.open) {
        window.scrollTo({ top: 0 });
        main.focus({ preventScroll: true });
      }
      await openLanding(true);
      break;
    }
  }
}
document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (!form.dataset.form) return;
  event.preventDefault();
  if (form.dataset.busy) return;
  const values = Object.fromEntries(new FormData(form)),
    btn = form.querySelector('[type=submit]'),
    label = btn.innerHTML;
  form.dataset.busy = 'true';
  btn.disabled = true;
  btn.textContent = 'One moment…';
  try {
    await handleForm(form, values);
  } catch (error) {
    form.querySelector('.form-error').textContent = error.message || 'Couldn’t save. Try again.';
  } finally {
    delete form.dataset.busy;
    btn.disabled = false;
    btn.innerHTML = label;
    if (form.isConnected && sheet.open) showPlanAction(form);
  }
});
window.addEventListener('popstate', () => {
  interaction++;
  if (sheet.open) sheet.close();
  setRoute();
  render();
  followDeepLink();
});
let lastToday = todayNY(), lastGreeting = greetingNY();
function refreshDay() {
  const next = todayNY();
  const changed = lastToday !== next;
  if (changed) {
    if (view.date < next && !new URL(location.href).searchParams.has('plan')) {
      view.automaticDate = true;
      view.linkedPlanId = null;
    }
    leaveGift();
  }
  lastToday = next;
  lastGreeting = greetingNY();
  document.documentElement.classList.toggle('backgrounded', document.hidden);
  if (state.user) render();
  if (changed) showOpeningGift();
}
window.addEventListener('online', () => queueMicrotask(showOpeningGift));
window.addEventListener('pageshow', refreshDay);
window.setInterval(() => {
  if (!document.hidden && (todayNY() !== lastToday || greetingNY() !== lastGreeting)) refreshDay();
}, 60000);
document.addEventListener('visibilitychange', () => {
  document.documentElement.classList.toggle('backgrounded', document.hidden);
  if (document.hidden) { interaction++; giftRequest = null; return; }
  if (!sheet.open) leaveGift();
  refreshDay();
  showOpeningGift();
});
setRoute();
await store.init();
store.subscribe(render);
render();
openLanding();
