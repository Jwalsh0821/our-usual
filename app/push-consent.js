// The worker cannot see localStorage. Give it only the fingerprint of the
// opted-in endpoint, never a session, account ID, push credentials or history.
const name = 'our-usual-push:' + new URL('../', import.meta.url).pathname;
let pending = Promise.resolve();

async function persist(subscription, stillCurrent) {
  const endpoint = subscription?.endpoint;
  if (subscription && !endpoint) return false;
  const fingerprint = endpoint &&
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('consent');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    if (!stillCurrent()) return false;
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('consent', 'readwrite');
      const store = transaction.objectStore('consent');
      if (fingerprint) store.put(fingerprint, 'endpoint');
      else store.delete('endpoint');
      transaction.oncomplete = () => resolve(true);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export function setPushConsent(subscription, stillCurrent = () => true) {
  // A sign-out must finish after any in-progress device registration.
  pending = pending.then(() => persist(subscription, stillCurrent)).catch(() => false);
  return pending;
}
