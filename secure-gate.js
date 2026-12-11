/* Password gate + transparent AES-GCM decryption proxy for the public dashboard build.
 * Zero impact when data/auth.json is absent (e.g. intranet PageHost or local dev).
 * All data/* requests wait until unlocked, then fetch data/*.enc and decrypt in-memory.
 */
(() => {
  const DECRYPT_RUNTIME = `
    (() => {
      if (self.__wxGateInstalled) return;
      self.__wxGateInstalled = true;
      const origFetch = self.fetch.bind(self);
      let keyPromise = null;
      let rawKeyB64 = self.__WX_RAW_KEY || "";
      let resolveKey;
      const keyReady = rawKeyB64 ? Promise.resolve() : new Promise((r) => { resolveKey = r; });
      const pendingMsgs = [];
      const origOnMessage = self.onmessage;
      self.addEventListener("message", (e) => {
        if (e.data && e.data.__wxKey !== undefined) {
          rawKeyB64 = e.data.__wxKey;
          if (resolveKey) resolveKey();
        }
      });
      function b64ToBytes(b64) {
        const bin = atob(b64);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
      }
      function getKey() {
        if (!keyPromise) {
          const raw = b64ToBytes(rawKeyB64);
          keyPromise = crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["decrypt"]);
        }
        return keyPromise;
      }
      async function fetchWithRetry(u, opt) {
        let lastErr;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const r = await origFetch(u, opt);
            if (r.ok || r.status === 404 || (r.status >= 400 && r.status < 500 && r.status !== 429)) return r;
            lastErr = new Error("HTTP " + r.status + ": " + u);
          } catch (e) { lastErr = e; }
          await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
        }
        throw lastErr;
      }
      self.fetch = async function(input, init) {
        const url = typeof input === "string" ? input : (input && input.url) || "";
        if (!/(?:^|\\/)data\\//.test(url)) return origFetch(input, init);
        await keyReady;
        if (!rawKeyB64) return origFetch(input, init);
        const encUrl = url + ".enc";
        const res = await fetchWithRetry(encUrl, init);
        if (res.status === 404) return origFetch(input, init);
        const buf = await res.arrayBuffer();
        const key = await getKey();
        let plain;
        try {
          plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: buf.slice(0, 12) }, key, buf.slice(12));
        } catch (e) {
          self.postMessage({ __wxAuthExpired: true });
          throw new Error("访问密钥已过期，请刷新后重新解锁");
        }
        return new Response(plain, { status: 200, headers: { "Content-Type": "application/json" } });
      };
    })();
  `;

  const isWorker = typeof window === "undefined";
  if (isWorker) return;

  let resolveReady;
  const readyPromise = new Promise((r) => { resolveReady = r; });
  let rawKeyB64 = "";

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function bytesToB64(bytes) {
    let bin = "";
    const arr = new Uint8Array(bytes);
    for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
    return btoa(bin);
  }

  const REMEMBER_KEY = "wx_dash_remember_v1";
  const REMEMBER_DAYS = 30;

  function clearSavedKeys() {
    try { sessionStorage.removeItem("wx_dash_key"); } catch (_) {}
    try { localStorage.removeItem(REMEMBER_KEY); } catch (_) {}
  }

  function readSavedKey() {
    try {
      const s = sessionStorage.getItem("wx_dash_key");
      if (s) return s;
    } catch (_) {}
    try {
      const raw = localStorage.getItem(REMEMBER_KEY);
      if (!raw) return "";
      const obj = JSON.parse(raw);
      if (!obj || !obj.k || !obj.exp || Date.now() > obj.exp) {
        localStorage.removeItem(REMEMBER_KEY);
        return "";
      }
      return obj.k;
    } catch (_) { return ""; }
  }

  function saveKey(k) {
    try {
      sessionStorage.setItem("wx_dash_key", k);
      sessionStorage.removeItem("wx_dash_reloaded");
    } catch (_) {}
    try {
      localStorage.setItem(REMEMBER_KEY, JSON.stringify({ k, exp: Date.now() + REMEMBER_DAYS * 86400000 }));
    } catch (_) {}
  }

  function recoverFromStaleKey() {
    clearSavedKeys();
    try {
      if (!sessionStorage.getItem("wx_dash_reloaded")) {
        sessionStorage.setItem("wx_dash_reloaded", "1");
        location.reload();
      }
    } catch (_) {}
  }

  function recordError(kind, err) {
    try {
      const msg = err && (err.message || err.name) ? `${err.name || ""}: ${err.message || ""}` : String(err);
      const stack = err && err.stack ? String(err.stack).slice(0, 1500) : "";
      sessionStorage.setItem("wx_last_error", JSON.stringify({ at: new Date().toISOString(), kind, msg, stack, url: location.href }));
    } catch (_) {}
  }
  window.addEventListener("error", (e) => recordError("error", e.error || e.message));
  window.addEventListener("unhandledrejection", (e) => recordError("unhandledrejection", e.reason));

  async function fetchWithRetry(u, opt) {
    let lastErr;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const r = await origFetch(u, opt);
        if (r.ok || r.status === 404 || (r.status >= 400 && r.status < 500 && r.status !== 429)) return r;
        lastErr = new Error("数据加载失败（HTTP " + r.status + "）：" + u);
      } catch (e) { lastErr = e; }
      await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
    }
    throw lastErr;
  }

  const origFetch = window.fetch.bind(window);
  let cachedKey = null;
  window.fetch = async function(input, init) {
    const url = typeof input === "string" ? input : (input && input.url) || "";
    if (!/(?:^|\/)data\//.test(url) || /\/data\/auth\.json(?:$|\?)/.test(url)) return origFetch(input, init);
    await readyPromise;
    if (!rawKeyB64) return fetchWithRetry(url, init);
    const res = await fetchWithRetry(url + ".enc", init);
    if (res.status === 404) return fetchWithRetry(url, init);
    const buf = await res.arrayBuffer();
    let plain;
    try {
      plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: buf.slice(0, 12) }, cachedKey, buf.slice(12));
    } catch (e) {
      recordError("decrypt", e);
      recoverFromStaleKey();
      throw new Error("访问密钥已过期，请重新输入密码解锁");
    }
    return new Response(plain, { status: 200, headers: { "Content-Type": "application/json" } });
  };

  const OrigWorker = window.Worker;
  const liveWorkers = new Set();
  window.Worker = function(scriptURL, opts) {
    if (rawKeyB64 === null) return new OrigWorker(scriptURL, opts);
    const abs = new URL(scriptURL, location.href).href;
    const baseHref = new URL(".", location.href).href;
    const boot = DECRYPT_RUNTIME + `
      const __wxBase = ${JSON.stringify(baseHref)};
      const __wxOrigImport = self.importScripts.bind(self);
      self.importScripts = (...urls) => __wxOrigImport(...urls.map((u) => new URL(u, __wxBase).href));
      importScripts(${JSON.stringify(abs)});`;
    const blob = new Blob([boot], { type: "application/javascript" });
    const w = new OrigWorker(URL.createObjectURL(blob), opts);
    const queue = [];
    const origPost = w.postMessage.bind(w);
    let flushed = false;
    w.postMessage = function(data, transfer) {
      if (!flushed) { queue.push([data, transfer]); return; }
      origPost(data, transfer || []);
    };
    w.__wxFlush = (k) => {
      origPost({ __wxKey: k });
      flushed = true;
      for (const [d, t] of queue) origPost(d, t || []);
      queue.length = 0;
    };
    w.addEventListener("message", (e) => {
      if (e.data && e.data.__wxAuthExpired) recoverFromStaleKey();
    });
    liveWorkers.add(w);
    if (rawKeyB64) w.__wxFlush(rawKeyB64);
    return w;
  };

  async function deriveAndVerify(auth, password) {
    const enc = new TextEncoder();
    const base = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: b64ToBytes(auth.salt), iterations: auth.iter || 200000, hash: "SHA-256" },
      base, { name: "AES-GCM", length: 256 }, true, ["decrypt", "encrypt"]
    );
    const buf = b64ToBytes(auth.verify);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: buf.slice(0, 12) }, key, buf.slice(12));
    if (new TextDecoder().decode(plain) !== "wx-dashboard-ok") throw new Error("bad password");
    return key;
  }

  async function boot() {
    let auth = null;
    try {
      const r = await origFetch("data/auth.json?t=" + Date.now(), { cache: "no-store" });
      if (r.ok) auth = await r.json();
    } catch (_) {}
    if (!auth || !auth.salt) {
      rawKeyB64 = null;
      for (const w of liveWorkers) w.__wxFlush("");
      resolveReady();
      return;
    }

    const style = document.createElement("style");
    style.textContent = `
      #wxGate { position: fixed; inset: 0; z-index: 9999; display: flex; align-items: center; justify-content: center;
        background: #f5f5f7; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif; }
      .wxg-card { width: 340px; max-width: calc(100vw - 40px); background: #fff; border-radius: 22px; padding: 32px 28px 26px;
        box-shadow: 0 12px 40px rgba(0,0,0,0.06), 0 0 0 0.5px rgba(0,0,0,0.04); text-align: center; }
      .wxg-logo { width: 44px; height: 44px; margin-bottom: 14px; }
      .wxg-title { margin: 0 0 6px; font-size: 20px; font-weight: 700; color: #1d1d1f; letter-spacing: -0.02em; }
      .wxg-sub { margin: 0 0 20px; font-size: 13px; color: #86868b; }
      .wxg-input { width: 100%; box-sizing: border-box; height: 42px; padding: 0 14px; border-radius: 11px; border: 1px solid #d2d2d7;
        background: #f5f5f7; font-size: 16px; color: #1d1d1f; outline: none; transition: all .15s ease; text-align: center; }
      .wxg-input:focus { background: #fff; border-color: #07C160; box-shadow: 0 0 0 3.5px rgba(7,193,96,0.15); }
      .wxg-btn { width: 100%; height: 42px; margin-top: 12px; border: 0; border-radius: 11px; background: #1d1d1f; color: #fff;
        font-size: 14px; font-weight: 600; cursor: pointer; transition: opacity .15s ease; }
      .wxg-btn:hover { opacity: .88; }
      .wxg-btn:disabled { opacity: .5; cursor: default; }
      .wxg-err { min-height: 18px; margin-top: 10px; font-size: 12px; color: #d70015; }
    `;
    document.head.appendChild(style);

    const gate = document.createElement("div");
    gate.id = "wxGate";
    gate.innerHTML = `
      <form class="wxg-card" autocomplete="on" action="#" method="post">
        <img class="wxg-logo" src="assets/favicon.svg" alt="" />
        <h1 class="wxg-title">公众号传播看板</h1>
        <p class="wxg-sub">请输入访问密码查看内容（30 天内免密）</p>
        <input type="text" name="username" autocomplete="username" value="wx-dashboard" readonly tabindex="-1" aria-hidden="true" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0" />
        <input class="wxg-input" type="password" name="password" autocomplete="current-password" placeholder="访问密码" aria-label="访问密码" required />
        <button class="wxg-btn" type="submit">解锁看板</button>
        <div class="wxg-err" role="alert"></div>
      </form>`;
    (document.body || document.documentElement).appendChild(gate);
    const input = gate.querySelector(".wxg-input");
    const btn = gate.querySelector(".wxg-btn");
    const err = gate.querySelector(".wxg-err");
    if (window.innerWidth > 768) setTimeout(() => input.focus({ preventScroll: true }), 50);

    async function finishWithKey(key, existingB64, persist) {
      cachedKey = key;
      rawKeyB64 = existingB64 || bytesToB64(await crypto.subtle.exportKey("raw", key));
      if (persist) saveKey(rawKeyB64);
      else { try { sessionStorage.setItem("wx_dash_key", rawKeyB64); } catch (_) {} }
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      for (const w of liveWorkers) w.__wxFlush(rawKeyB64);
      gate.remove();
      resolveReady();
    }

    const saved = readSavedKey();
    if (saved) {
      try {
        const key = await crypto.subtle.importKey("raw", b64ToBytes(saved), { name: "AES-GCM" }, false, ["decrypt"]);
        const buf = b64ToBytes(auth.verify);
        const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: buf.slice(0, 12) }, key, buf.slice(12));
        if (new TextDecoder().decode(plain) !== "wx-dashboard-ok") throw new Error("bad password");
        await finishWithKey(key, saved, true);
        return;
      } catch (_) { clearSavedKeys(); }
    }

    gate.querySelector("form").addEventListener("submit", async (e) => {
      e.preventDefault();
      err.textContent = "";
      btn.disabled = true;
      btn.textContent = "验证中…";
      try {
        const key = await deriveAndVerify(auth, input.value);
        await finishWithKey(key, "", true);
      } catch (_) {
        err.textContent = "密码不正确，请重试";
        input.select();
        btn.disabled = false;
        btn.textContent = "解锁看板";
      }
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
