if ('serviceWorker' in navigator && window.isSecureContext) {
  const worker = new URL('../sw.js', import.meta.url);
  navigator.serviceWorker.register(worker, { updateViaCache: 'none' }).catch(error => {
    console.warn('Could not prepare Our Usual for offline reading.', error.name);
  });
}
