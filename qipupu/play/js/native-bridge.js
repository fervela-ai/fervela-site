// App 殼的訊息通道（太守 10/17）：殼在頁面載完後用 postWebMessage 交來一個 port（訊息 "qipupu-port"），
// 這裡把它包成 window.qipupuNative，app.js 用它送證明書 PNG（存圖／分享）。一般瀏覽器沒有殼，什麼都不做。
// 殼在 App 切到背景時會送 {"type":"pause"}（資安長 10/17 建議②），轉成 qipupu-pause 事件讓 app.js 停麥克風。
let nextRequestId = 0;
const pending = new Map();
function settleReply(reply) {
  if (typeof reply === 'string') {
    try { reply = JSON.parse(reply); } catch { return; }
  }
  const id = Number(reply?.replyTo ?? reply?.id);
  if (!pending.has(id)) return;
  pending.get(id).resolve(reply);
}
window.qipupuNativeReply = settleReply;
function withRequests(bridge) {
  bridge.request = (message, { timeoutMs = 3000, onError = () => {}, onReply = () => {} } = {}) => {
    const id = ++nextRequestId;
    let done = false;
    let timer;
    const finish = reply => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      pending.delete(id);
      if (reply?.ok === false) onError({ name: reply.name || 'NativeBridgeError' });
      else onReply(reply);
    };
    const handle = { resolve: finish, cancel() {
      if (done) return;
      done = true;
      clearTimeout(timer);
      pending.delete(id);
    } };
    pending.set(id, handle);
    timer = setTimeout(() => {
      if (done) return;
      handle.cancel();
      onError({ name: 'TimeoutError' });
    }, timeoutMs);
    try { bridge.postMessage(JSON.stringify({ ...message, requestId: String(id) })); }
    catch (error) { handle.cancel(); throw error; }
    return handle;
  };
  return bridge;
}
if (window.webkit?.messageHandlers?.qipupu) {
  window.qipupuNative = withRequests({
    postMessage: text => window.webkit.messageHandlers.qipupu.postMessage(text),
    ios: true,
  });
}
window.addEventListener('message', event => {
  // 只有 Android 殼的頁面會收到殼交來的通道；網頁版被別站用框架嵌入時，不讓對方接管橋（11/22 L10）
  if (window.location?.host !== 'appassets.androidplatform.net') return;
  if (event.data !== 'qipupu-port' || !event.ports || !event.ports[0]) return;
  const port = event.ports[0];
  port.onmessage = msg => {
    try {
      const data = JSON.parse(msg.data);
      if (data.type === 'pause') window.dispatchEvent(new Event('qipupu-pause'));
      else settleReply(data);
    } catch (e) { /* 只認得 pause */ }
  };
  if (!window.qipupuNative?.ios) window.qipupuNative = withRequests({ postMessage: text => port.postMessage(text) });
});
