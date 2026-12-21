// IndexedDB persistence for courier records. Zero dependencies, ES module.
// Records are stored via structured clone, so photo Blobs (and File/Bitmap-like
// cloneable values) round-trip natively: put a Blob in, get a Blob out.
//
// Every promise resolves only after the IndexedDB transaction has COMMITTED
// (tx 'complete'), never on request success alone — so after `await save(...)`
// or `await update(...)` the data is durably visible to a subsequent all().
//
// API:
//   all() -> Promise<record[]>
//   save(record, {createOnly:false}?) -> Promise<id>
//       Default is upsert (put). With {createOnly:true} uses add(): if the id
//       already exists the transaction aborts and the promise rejects with a
//       DOMException whose name is 'ConstraintError'.
//   update(id, patch) -> Promise<record>
//       Atomic read-modify-write inside one readwrite transaction. Patch keys
//       merge over the stored record; a key set to `undefined` deletes that
//       field; `id` is never changed. Rejects with name 'NotFoundError' if the
//       record does not exist.
//
// The tracking number (`record.id`, e.g. JY/N2… from scan.js) is the keyPath,
// which is what makes ids unique in the store.

const DB_NAME = 'courier'
const STORE = 'records'
const VERSION = 1

let dbPromise

function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, {keyPath: 'id'})
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
      req.onblocked = () => reject(new Error('IndexedDB open blocked: close other tabs of this app and retry'))
    })
    dbPromise.catch(() => { dbPromise = undefined }) // allow retry after a failed open
  }
  return dbPromise
}

// Settles with the transaction outcome, not with a single request.
function committed(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'))
  })
}

function checkId(id) {
  if (typeof id !== 'string' || !id.trim()) throw new TypeError('record.id (tracking number) must be a non-empty string')
  return id.trim()
}

export async function all() {
  const db = await openDB()
  const tx = db.transaction(STORE, 'readonly')
  const req = tx.objectStore(STORE).getAll()
  await committed(tx) // resolve only once the read transaction finishes
  return req.result
}

export async function save(record, {createOnly = false} = {}) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) throw new TypeError('save(record): record must be an object')
  const id = checkId(record.id)
  const db = await openDB()
  const tx = db.transaction(STORE, 'readwrite')
  const store = tx.objectStore(STORE)
  if (createOnly) store.add(record) // ConstraintError -> tx aborts -> duplicate rejected
  else store.put(record)            // upsert
  await committed(tx)               // resolves on commit
  return id
}

export async function update(id, patch) {
  const key = checkId(id)
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new TypeError('update(id, patch): patch must be an object')
  const db = await openDB()
  // One readwrite transaction: get + put are serialized against every other
  // transaction on this store, so the patch can never clobber a concurrent write.
  const tx = db.transaction(STORE, 'readwrite')
  const store = tx.objectStore(STORE)
  let missing = false
  let updated = null
  const getReq = store.get(key)
  getReq.onsuccess = () => {
    const existing = getReq.result
    if (existing === undefined) { missing = true; return } // no write issued; tx commits empty
    updated = Object.assign({}, existing)
    for (const k of Object.keys(patch)) {
      if (k === 'id') continue
      if (patch[k] === undefined) delete updated[k]
      else updated[k] = patch[k]
    }
    updated.id = key
    store.put(updated)
  }
  await committed(tx) // the read+write pair is durable together, on commit
  if (missing) { const e = new Error('record not found: ' + key); e.name = 'NotFoundError'; throw e }
  return updated
}

// Move a legacy short key and its proofs together. A duplicate aborts the transaction.
export async function correctTracking(oldId, patch) {
  const db = await openDB();
  const tx = db.transaction(STORE, 'readwrite');
  const store = tx.objectStore(STORE);
  const read = store.get(checkId(oldId));
  const id = checkId(patch.id);
  read.onsuccess = () => {
    if (!read.result) { tx.abort(); return; }
    store.add({...read.result, ...patch, id});
    store.delete(oldId);
  };
  await committed(tx);
}
