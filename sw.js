const CACHE = "roadbook-shell-595eecb356ec";
const ASSETS = ["index.html", "app.js", "style.css", "store.js", "map.js", "scan.js", "offline.js", "export-day.js", "manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png", "import-list.js", "vendor/core.LICENSE.txt", "vendor/eng.traineddata.gz", "vendor/fflate-LICENSE.txt", "vendor/jsqr.js", "vendor/jsqr.LICENSE.txt", "vendor/leaflet/leaflet.css", "vendor/leaflet/leaflet.js", "vendor/leaflet/LICENSE", "vendor/mnist-digits.bin", "vendor/mnist-LICENSE.txt", "vendor/ocr.js", "vendor/reader.js", "vendor/reader.LICENSE.txt", "vendor/tesseract-core-lstm.wasm.js", "vendor/tesseract.LICENSE.txt", "vendor/worker.js", "vendor/zip.mjs"];
self.addEventListener('install',event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS)).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('roadbook-shell-') && k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET' || new URL(request.url).origin!==location.origin)return;
  event.respondWith(caches.open(CACHE).then(async cache=>{
    if(request.mode==='navigate')return await cache.match('./index.html') || fetch(request);
    return await cache.match(request) || fetch(request);
  }));
});
