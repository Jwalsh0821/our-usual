import { icon } from './graphics.js';
import { store } from './store.js';

// WebKit can reject local blob: URLs offline. Build the
// image directly from the cached JPEG bytes without another resource request.
export function offlineJpegUrl(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return 'data:image/jpeg;base64,' + btoa(binary);
}

// The morning stays open underneath the viewer so Back preserves its size and scroll.
export function installPhotoGallery(sheet) {
  const viewer = document.createElement('dialog');
  viewer.id = 'photo-viewer';
  viewer.className = 'photo-viewer';
  viewer.setAttribute('aria-label', 'Photo viewer');
  const button = (style, label, mark) =>
    `<button type="button" class="${style} icon-button" aria-label="${label}">${icon(mark, 22)}</button>`;
  viewer.innerHTML = `<div class="viewer-layout" tabindex="-1" autofocus>
    <div class="viewer-toolbar">${button('viewer-back', 'Back to morning', 'back')}<span class="viewer-counter" aria-live="polite"></span></div>
    <div class="viewer-stage"><img alt="" hidden><div class="viewer-status" role="status"><span></span>
      <button type="button" class="viewer-retry" hidden>Try again</button></div></div>
    <div><div class="viewer-controls">${button('viewer-prev', 'Previous photo', 'back')}${button('viewer-next', 'Next photo', 'right')}${button('viewer-remove', 'Remove photo', 'trash')}</div>
    <div class="viewer-confirm" hidden><p>Remove this photo for both of you?</p><button type="button" class="viewer-cancel">Cancel</button>
    <button type="button" class="viewer-delete">Remove photo</button><p class="viewer-error" role="alert"></p></div></div></div>`;
  const find = name => viewer.querySelector(name);
  const stage = find('.viewer-stage'), image = stage.querySelector('img'), status = find('.viewer-status');
  const controls = find('.viewer-controls'), confirm = find('.viewer-confirm');
  const previous = find('.viewer-prev'), next = find('.viewer-next'), remove = find('.viewer-remove');
  let visitId, selectedId, gallery, photos = [], wasOnline = store.state.online;
  let imageVersion = 0;
  const resources = new Map();
  const tiles = () => gallery ? [...gallery.querySelectorAll('.gallery-tile')] : [];

  // Share the authenticated bytes between the thumbnail and its full-size view.
  async function photoUrl(id) {
    let entry = resources.get(id);
    if (!entry) {
      entry = {};
      resources.set(id, entry);
      entry.ready = store.loadPhotoBytes(visitId, id).catch(error => {
        if (resources.get(id) === entry) resources.delete(id);
        throw error;
      });
    }
    const bytes = await entry.ready;
    if (resources.get(id) !== entry) throw Error('This photo is no longer open.');
    if (!store.state.online) {
      entry.offlineUrl ||= offlineJpegUrl(bytes);
      return entry.offlineUrl;
    }
    entry.url ||= URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
    return entry.url;
  }

  async function loadTile(tile) {
    const thumb = tile.querySelector('img'), label = tile.querySelector('.photo-placeholder');
    if (!thumb.hidden || tile.dataset.loading) return;
    const online = store.state.online;
    tile.dataset.loading = 'true';
    try {
      const url = await photoUrl(tile.dataset.id);
      if (!tile.isConnected || !sheet.open) return;
      thumb.src = url;
      await thumb.decode();
      if (!tile.isConnected || !sheet.open) return;
      thumb.hidden = false;
      label.hidden = true;
    } catch {
      if (tile.isConnected) label.textContent = store.state.online ? 'Open photo' : 'Photo offline';
    } finally {
      delete tile.dataset.loading;
      if (thumb.hidden && gallery?.contains(tile) && online !== store.state.online) observer.observe(tile);
    }
  }
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting && gallery?.contains(entry.target)) {
        observer.unobserve(entry.target);
        loadTile(entry.target);
      }
    }
  }, { root: sheet, rootMargin: '160px 0px' });

  function close(focusId = selectedId) {
    if (!viewer.open) return;
    viewer.close();
    viewer.remove();
    image.removeAttribute('src');
    image.alt = '';
    selectedId = null;
    const target = tiles().find(tile => tile.dataset.id === focusId) || sheet.querySelector('[data-action="add-photo"]');
    if (sheet.open) target?.focus({ preventScroll: true });
  }

  function discard(id) {
    const entry = resources.get(id);
    if (entry?.url) URL.revokeObjectURL(entry.url);
    resources.delete(id);
  }
  function clear() {
    close();
    observer.disconnect();
    for (const tile of tiles()) tile.querySelector('img').removeAttribute('src');
    for (const id of resources.keys()) discard(id);
    gallery = null;
    photos = [];
    visitId = null;
  }

  async function showImage() {
    const id = selectedId, version = ++imageVersion;
    const current = () => viewer.open && version === imageVersion;
    image.hidden = true;
    image.removeAttribute('src');
    status.hidden = false;
    status.firstElementChild.textContent = 'Opening photo…';
    find('.viewer-retry').hidden = true;
    try {
      const url = await photoUrl(id);
      if (!current()) return;
      image.src = url;
      await image.decode();
      if (!current()) return;
      image.hidden = false;
      status.hidden = true;
      const tile = tiles().find(item => item.dataset.id === id);
      if (tile) loadTile(tile);
    } catch (error) {
      if (!current()) return;
      status.firstElementChild.textContent = error.message || 'Couldn’t open this photo.';
      find('.viewer-retry').hidden = !store.state.online;
    }
  }

  function updateControls() {
    const index = photos.findIndex(photo => photo.id === selectedId);
    const count = photos.length;
    const counter = find('.viewer-counter'), position = `${index + 1} of ${count}`;
    counter.hidden = count < 2;
    if (counter.textContent !== position) counter.textContent = position;
    const focused = document.activeElement;
    previous.hidden = next.hidden = count < 2;
    previous.disabled = index <= 0;
    next.disabled = index >= count - 1;
    if ((focused === previous && previous.disabled) || (focused === next && next.disabled)) {
      const other = focused === previous ? next : previous;
      (other.disabled ? find('.viewer-back') : other).focus({ preventScroll: true });
    }
    const morning = store.state.visits.find(v => v.id === visitId);
    remove.hidden = morning?.deleting || photos[index]?.userId !== store.state.user?.id;
    image.alt = `Photo ${index + 1} of ${count} from ${gallery.dataset.caption}`;
  }

  function open(id) {
    if (!photos.some(photo => photo.id === id)) return;
    selectedId = id;
    controls.hidden = false;
    confirm.hidden = true;
    find('.viewer-error').textContent = '';
    find('.viewer-delete').disabled = false;
    find('.viewer-cancel').disabled = false;
    find('.viewer-delete').textContent = 'Remove photo';
    if (!viewer.open) {
      document.body.append(viewer);
      viewer.showModal();
      find('.viewer-layout').focus({ preventScroll: true });
    }
    updateControls();
    showImage();
  }

  function sync(v) {
    if (visitId !== v.id) clear();
    const priorIndex = photos.findIndex(photo => photo.id === selectedId);
    visitId = v.id;
    photos = v.photos || [];
    const available = new Set(photos.map(photo => photo.id));
    const grid = sheet.querySelector('.visit-gallery');
    const networkChanged = wasOnline !== store.state.online;
    wasOnline = store.state.online;
    if (gallery !== grid || networkChanged) {
      gallery = grid;
      observer.disconnect();
      for (const tile of tiles()) observer.observe(tile);
    }
    if (viewer.open) {
      if (!available.has(selectedId)) close(photos[Math.min(priorIndex, photos.length - 1)]?.id);
      else {
        updateControls();
        if (networkChanged && image.hidden) showImage();
      }
    }
    for (const id of resources.keys()) if (!available.has(id)) discard(id);
  }

  function step(delta) {
    if (!confirm.hidden) return;
    const index = photos.findIndex(photo => photo.id === selectedId);
    const adjacent = photos[index + delta];
    if (adjacent) open(adjacent.id);
  }
  function cancelRemoval() {
    confirm.hidden = true;
    controls.hidden = false;
    remove.focus();
  }
  find('.viewer-back').onclick = () => close();
  find('.viewer-retry').onclick = showImage;
  previous.onclick = () => step(-1);
  next.onclick = () => step(1);
  remove.onclick = () => {
    controls.hidden = true;
    confirm.hidden = false;
    find('.viewer-error').textContent = '';
    find('.viewer-cancel').focus();
  };
  find('.viewer-cancel').onclick = cancelRemoval;
  find('.viewer-delete').onclick = async event => {
    const submit = event.currentTarget, morning = visitId, id = selectedId;
    submit.disabled = true;
    submit.textContent = 'Removing…';
    find('.viewer-cancel').disabled = true;
    try {
      await store.removePhoto(morning, id);
      if (viewer.open && selectedId === id && visitId === morning) close();
    } catch (error) {
      if (viewer.open && selectedId === id && visitId === morning) find('.viewer-error').textContent = error.message;
    } finally {
      submit.disabled = false;
      submit.textContent = 'Remove photo';
      find('.viewer-cancel').disabled = false;
    }
  };
  viewer.addEventListener('cancel', event => {
    event.preventDefault();
    if (confirm.hidden || find('.viewer-cancel').disabled) close(); else cancelRemoval();
  });
  viewer.addEventListener('keydown', event => {
    if (confirm.hidden && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault();
      step(event.key === 'ArrowLeft' ? -1 : 1);
    }
  });

  let start;
  stage.addEventListener('touchstart', event => {
    start = event.touches.length === 1 && (window.visualViewport?.scale || 1) <= 1
      ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null;
  }, { passive: true });
  stage.addEventListener('touchmove', event => {
    if (event.touches.length !== 1) start = null;
  }, { passive: true });
  stage.addEventListener('touchcancel', () => { start = null; });
  stage.addEventListener('touchend', event => {
    if (!start) return;
    const end = event.changedTouches[0], dx = end.clientX - start.x, dy = end.clientY - start.y;
    start = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
  }, { passive: true });
  return { sync, open, clear };
}
