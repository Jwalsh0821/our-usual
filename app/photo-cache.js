// IndexedDB holds only pictures opened on this device. The public service
// worker never sees them. Demo pictures have a separate object store.
export function photoCache(name) {
  let connection;
  async function open() {
    if (!connection) {
      connection = new Promise((resolve, reject) => {
        const request = indexedDB.open(name, 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore('demo');
          request.result.createObjectStore('private');
        };
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => { connection = null; db.close(); };
          db.onclose = () => { connection = null; };
          resolve(db);
        };
        request.onerror = () => reject(request.error);
      }).catch(error => { connection = null; throw error; });
    }
    return connection;
  }

  return async function access(scope, operation, check = () => {}) {
    const db = await open();
    check();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(scope, 'readwrite');
      const request = operation(transaction.objectStore(scope));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error || Error('Photo storage is unavailable.'));
    });
  };
}
