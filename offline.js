const status = document.createElement('p');
status.className = 'offline-status';
status.setAttribute('role','status');
document.querySelector('main').append(status);
if ('serviceWorker' in navigator) {
  status.textContent = '正在准备离线工作台…';
  navigator.serviceWorker.register('./sw.js').then(async registration => {
    const installing = registration.installing;
    installing?.addEventListener('statechange', () => {
      if (installing.state === 'redundant') status.textContent = '离线资源未准备好，请联网刷新。';
    });
    await navigator.serviceWorker.ready;
    status.textContent = '离线工作台已就绪 · 地图底图与地址查询需要联网';
  }).catch(() => {status.textContent = '离线资源未准备好，请保持联网。';});
}
if (navigator.serviceWorker?.controller) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    const refresh = document.createElement('button');
    refresh.textContent = '新版已就绪 · 点此刷新';
    refresh.style.cssText='position:fixed;bottom:12px;right:12px;z-index:1000';
    refresh.onclick = () => location.reload();
    document.body.append(refresh);
  }, {once:true});
}
