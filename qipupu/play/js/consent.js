const PREFIX = 'ffunnel:qipupu:';

export function createConsentGate({ platform, storage, funnel, initFunnel, showPrompt }) {
  const ios = platform === 'ios';
  let initialized = false;
  let available = Boolean(storage);
  const safeGet = key => {
    if (!available) return null;
    try { return storage.getItem(PREFIX + key); }
    catch { available = false; return null; }
  };
  let consent = ios ? safeGet('consent') : null;

  function start() {
    if (!available) return;
    if (!ios) { initialized = true; return initFunnel(); }
    if (consent === 'yes') {
      try { storage.removeItem(PREFIX + 'optout'); initialized = true; return initFunnel(); }
      catch { available = false; return; }
    }
    if (consent !== 'no') showPrompt();
  }

  async function setEnabled(on) {
    if (!available) throw new Error('storage unavailable');
    if (!ios) return funnel.setEnabled(on);
    const next = on ? 'yes' : 'no';
    if (!on && initialized) await funnel.setEnabled(false);   // 關閉先在記憶體停送，儲存寫失敗也不會再送（11/8 二次審查）
    storage.setItem(PREFIX + 'consent', next);
    consent = next;
    if (on) {
      storage.removeItem(PREFIX + 'optout');
      if (!initialized) { initialized = true; await initFunnel(); }
      else await funnel.setEnabled(true);
    } else {
      storage.setItem(PREFIX + 'optout', '1');
      if (initialized) await funnel.setEnabled(false);
      else storage.removeItem(PREFIX + 'queue');
    }
  }

  return {
    start,
    setEnabled,
    respond: setEnabled,
    step(name) { if (available && (!ios || (consent === 'yes' && initialized))) return funnel.step(name); },
    get checked() {
      return available && safeGet('off') !== '1' && available && safeGet('optout') !== '1' && available &&
        (!ios || consent === 'yes');
    },
  };
}
