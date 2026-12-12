// 等首屏資源載完才註冊；不支援或禁用 Service Worker 的環境安靜略過。
window.addEventListener('load', () => {
  try {
    const { protocol, hostname, host } = window.location;
    if (protocol !== 'https:' && !(protocol === 'http:' && hostname === 'localhost')) return;
    if (host === 'appassets.androidplatform.net' || window.qipupuNative) return;
    navigator.serviceWorker?.register('./sw.js').catch(() => {});
  } catch { /* 私密瀏覽或受限環境可能直接拒絕存取 */ }
});
