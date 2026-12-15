if ('serviceWorker' in navigator && window.isSecureContext) {
  const worker = new URL('../sw.js', import.meta.url);
  let registration, pending, lastCheck = 0;
  async function prepare() {
    if (pending || !navigator.onLine) return;
    pending = true;
    lastCheck = Date.now();
    try {
      if (registration) await registration.update();
      else registration = await navigator.serviceWorker.register(worker, { updateViaCache: 'none' });
    } catch (error) {
      console.warn('Could not prepare Our Usual for offline reading.', error.name);
    } finally {
      pending = false;
    }
  }
  prepare();
  // A Home Screen app can stay open for days. Stage new releases on return,
  // without reloading over an open note, picker or photo upload.
  window.addEventListener('online', prepare);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - lastCheck >= 60 * 60 * 1000) prepare();
  });
}
