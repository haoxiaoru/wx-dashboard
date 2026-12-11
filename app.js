(() => {
  const $ = (id) => document.getElementById(id);
  const IS_LOCAL = /^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname) || location.protocol === "file:";
  const BRAND_ORDER = ["kimi", "deepseek", "zhipu", "minimax"];
  const VIEW_KEYS = [...BRAND_ORDER, "compare"];
  const URL_BRAND = new URLSearchParams(location.search).get("brand");
  const INITIAL_BRAND = VIEW_KEYS.includes(URL_BRAND) ? URL_BRAND
    : (BRAND_ORDER.includes(window.YQ_PAGE_BRAND || document.body.dataset.brand) ? (window.YQ_PAGE_BRAND || document.body.dataset.brand) : "kimi");
  const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
  const isMobileView = () => window.innerWidth <= 768;
  const PAGE_SIZE = 30;
  const PLAT_COLORS = ["#0d9488", "#3b82f6", "#f59e0b", "#8b5cf6", "#ec4899", "#14b8a6", "#f97316", "#6366f1", "#84cc16", "#06b6d4", "#e11d48", "#64748b"];
  const KEY_PLATFORMS = ["小红书", "微信", "Twitter"];
  let platDict = [];
  let platIdByName = new Map();
  let platTotals = {};
  let platDomTotals = [];
  let platIntTotals = [];

  const state = {
    overview: null,
    summaries: {},
    platSummaries: {},
    annual: null,
    mainView: "live",
    dayMap: {},
    brand: INITIAL_BRAND,
    modalBrand: INITIAL_BRAND,
    rangeDays: 30,
    metricMode: "reads",
    customRange: null,
    focusDate: null,
    viewSeq: 0,
    allArts: null,
    allArtsPromise: null,
    artsByDate: {},
    topicSort: "count",
    topicLimit: 8,
    topicCache: {},
    currentTopics: [],
    topicQuery: "",
    modalArts: [],
    modalPage: 1,
    mode: "raw",
    region: "all",
    platforms: new Set(),
    platSearch: "",
    platShowLimit: 100,
    chartType: "stack",
    selectedDate: null,
    dayCache: {},
    loadingDate: null,
    filters: { sent: "all", plat: "", kw: "", type: "", sortBy: "reads", hideDup: false, search: "", eventCid: null },
    page: 1,
  };


  const WX_KW_RULES = [
    ["Kimi", /kimi/i],
    ["月之暗面", /月之暗面/],
    ["Moonshot", /moonshot/i],
    ["杨植麟", /杨植麟/],
    ["张予彤", /张予彤/],
    ["周昕宇", /周昕宇/],
    ["张宇韬", /张宇韬/],
    ["吴育昕", /吴育昕/],
    ["Mooncake", /mooncake/i],
    ["K系列模型", /\bk[23](?:\.\d+)?(?:\s*[- ]?(?:pro|code|preview))?\b/i],
  ];
  let accDict = [];
  let accIdByName = new Map();

  function acctOf(a) {
    const s = (a.src || "").trim();
    return s && s !== "微信" ? s : ((a.author || "").trim() || "微信公众号");
  }

  function hitKws(title) {
    const t = title || "";
    const out = [];
    for (const [label, re] of WX_KW_RULES) {
      if (re.test(t)) {
        if (label === "K系列模型" && /K3\s*(领投|创投|Ventures)/i.test(t) && !/kimi|月之暗面|moonshot|杨植麟/i.test(t)) continue;
        out.push(label);
      }
    }
    return out;
  }

  function getAcctDayStat(d, aid) {
    const r = d.accMap ? d.accMap.get(aid) : null;
    if (!r) return { total: 0, sens: 0, rate: 0 };
    const total = state.mode === "uniq" ? r[3] : r[1];
    const sens = state.mode === "uniq" ? r[4] : r[2];
    return { total, sens, rate: total ? (sens / total) * 100 : 0 };
  }

  let chart = null;

  function fmtNum(n) {
    if (n === null || n === undefined || Number.isNaN(n)) return "0";
    return Number(n).toLocaleString("zh-CN");
  }

  function fmtCompact(n) {
    n = Number(n) || 0;
    if (n >= 1e8) return (n / 1e8).toFixed(n >= 1e9 ? 1 : 2) + "亿";
    if (n >= 1e4) return (n / 1e4).toFixed(n >= 1e5 ? 1 : 2) + "万";
    return fmtNum(n);
  }

  function fmtReads(n) {
    n = Number(n) || 0;
    if (n >= 100000) return "10万+";
    return fmtCompact(n);
  }

  function escapeHtml(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function deltaHtml(cur, prev, invert = false, suffix = "%", hasFullPrev = true) {
    if (!hasFullPrev) return '<span class="delta-flat">上期数据不足，暂不环比</span>';
    if (!prev) return '<span class="delta-flat">上期无基数</span>';
    const pct = ((cur - prev) / prev) * 100;
    const sign = pct > 0 ? "+" : "";
    let cls = "delta-flat";
    if (Math.abs(pct) >= 0.05) {
      const isUp = pct > 0;
      cls = invert ? (isUp ? "delta-up" : "delta-down") : (isUp ? "delta-down" : "delta-up");
    }
    const arrow = pct > 0 ? "↑" : pct < 0 ? "↓" : "";
    return `<span class="${cls}">${arrow} ${sign}${pct.toFixed(1)}${suffix}</span><span>较上一周期</span>`;
  }

  function getDayMetrics(d) {
    const count = d.total || 0;
    const sensCount = d.sens || 0;
    const reads = d.reads || 0;
    const sensReads = d.sensReads || 0;
    const countRate = count ? (sensCount / count) * 100 : 0;
    const readsRate = reads ? (sensReads / reads) * 100 : 0;
    if (state.metricMode === "count") {
      return {
        total: count, sens: sensCount, nonSens: count - sensCount, rate: countRate,
        count, sensCount, reads, sensReads, countRate, readsRate,
      };
    }
    return {
      total: reads, sens: sensReads, nonSens: reads - sensReads, rate: readsRate,
      count, sensCount, reads, sensReads, countRate, readsRate,
    };
  }

  function getPlatDayStat(d, pid) {
    const r = d.platMap ? d.platMap.get(pid) : null;
    if (!r) return { total: 0, sens: 0, rate: 0 };
    let total = 0, sens = 0;
    if (state.mode === "uniq") {
      if (state.region !== "境外") { total += r[3]; sens += r[4]; }
      if (state.region !== "境内") { total += r[7]; sens += r[8]; }
    } else {
      if (state.region !== "境外") { total += r[1]; sens += r[2]; }
      if (state.region !== "境内") { total += r[5]; sens += r[6]; }
    }
    return { total, sens, rate: total ? (sens / total) * 100 : 0 };
  }

  function matchRegion() { return true; }

  function matchPlat() { return true; }

  function selectedPlatNames() {
    return [...state.platforms].sort((a, b) => a - b).map((i) => platDict[i]).filter(Boolean);
  }

  function activeSingleKeyPlat() { return null; }
  function unusedActiveSingleKeyPlat() {
    if (state.platforms.size !== 1) return null;
    const name = platDict[[...state.platforms][0]];
    return KEY_PLATFORMS.includes(name) ? name : null;
  }

  function sumWindow(days) {
    let total = 0, sens = 0;
    for (const d of days) {
      const m = getDayMetrics(d);
      total += m.total;
      sens += m.sens;
    }
    return { total, sens, rate: total ? (sens / total) * 100 : 0 };
  }

  function quickRangeLabel() {
    if (state.rangeDays === 365 || state.rangeDays === "all") return "近1年";
    if (state.rangeDays === 180) return "近半年";
    if (state.rangeDays === 90) return "近3个月";
    return `近${state.rangeDays}天`;
  }

  function getRangeWindow() {
    const days = state.overview.days;
    if (state.customRange) {
      const { start, end } = state.customRange;
      const startIdx = days.findIndex((d) => d.date >= start);
      let endIdx = -1;
      for (let i = days.length - 1; i >= 0; i--) {
        if (days[i].date <= end) { endIdx = i; break; }
      }
      const curDays = startIdx !== -1 && endIdx >= startIdx ? days.slice(startIdx, endIdx + 1) : [];
      const n = curDays.length;
      const prevDays = startIdx > 0 && n > 0 ? days.slice(Math.max(0, startIdx - n), startIdx) : [];
      const label = n > 0 ? `${curDays[0].date.slice(5)}~${curDays[n - 1].date.slice(5)}` : "自选区间";
      return { curDays, prevDays, hasFullPrev: n > 0 && prevDays.length >= n, label };
    }
    const n = state.rangeDays === "all" ? days.length : Math.min(state.rangeDays, days.length);
    const curDays = days.slice(-n);
    const prevDays = days.slice(Math.max(0, days.length - n * 2), days.length - n);
    return { curDays, prevDays, hasFullPrev: prevDays.length >= n, label: quickRangeLabel() };
  }

  function renderKpis() {
    refreshDashboard();
  }

  const TITLE_WS_RE = /[^0-9a-zA-Z\u4e00-\u9fff]+/g;

  const BRAND_META = {
    kimi: {
      name: "Kimi",
      title: "公众号传播看板",
      overviewUrl: "data/overview_lite.json",
      indexUrl: "data/topics_index.json.gz",
      articlesUrl: "data/wechat_all.json.gz",
      storageKey: "kimi_wx_pending_edits",
      exportName: "kimi-cluster-edits.json",
      compareUrl: "compare.html",
      compareLabel: "多品牌对比",
      hasReads: true,
      rangeLabel: "近1年",
      detailSuffix: "",
    },
    deepseek: {
      name: "DeepSeek",
      title: "公众号传播看板",
      overviewUrl: "data/ds_overview_lite.json",
      indexUrl: "data/ds_topics_index.json.gz",
      articlesUrl: "data/deepseek_all.json.gz",
      storageKey: "kimi_ds_pending_edits",
      exportName: "deepseek-cluster-edits.json",
      compareUrl: "compare.html",
      compareLabel: "多品牌对比",
      hasReads: true,
      rangeLabel: "近1年",
      detailSuffix: "",
    },
    zhipu: {
      name: "智谱",
      title: "公众号传播看板",
      overviewUrl: "data/zhipu_overview_lite.json",
      indexUrl: "data/zhipu_topics_index.json.gz",
      articlesUrl: "data/zhipu_all.json.gz",
      storageKey: "zhipu_wx_pending_edits",
      exportName: "zhipu-cluster-edits.json",
      compareUrl: "compare.html",
      compareLabel: "多品牌对比",
      hasReads: true,
      rangeLabel: "近1年",
      detailSuffix: "",
    },
    minimax: {
      name: "MiniMax",
      title: "公众号传播看板",
      overviewUrl: "data/minimax_overview_lite.json",
      indexUrl: "data/minimax_topics_index.json.gz",
      articlesUrl: "data/minimax_all.json.gz",
      storageKey: "minimax_wx_pending_edits",
      exportName: "minimax-cluster-edits.json",
      compareUrl: "compare.html",
      compareLabel: "多品牌对比",
      hasReads: true,
      rangeLabel: "近1年",
      detailSuffix: "",
    },
  };
  const BRAND_CACHE = {};
  for (const b of BRAND_ORDER) {
    BRAND_CACHE[b] = { overview: null, liteIndex: null, allArts: null, artsByDate: null, ovPromise: null, idxPromise: null, artsPromise: null };
  }

  function readPendingEdits(brand) {
    if (!IS_LOCAL) return [];
    try { return JSON.parse(localStorage.getItem(BRAND_META[brand].storageKey) || "[]"); }
    catch (e) { return []; }
  }

  function loadBrandOverview(brand) {
    const c = BRAND_CACHE[brand];
    if (c.overview) return Promise.resolve(c.overview);
    if (c.ovPromise) return c.ovPromise;
    c.ovPromise = fetch(BRAND_META[brand].overviewUrl)
      .then((r) => {
        if (r.status === 404) throw new Error(`${BRAND_META[brand].name} 数据正在首批构建中，即将上线`);
        if (!r.ok) throw new Error("概览加载失败");
        return r.json();
      })
      .then((ov) => { c.overview = ov; return ov; })
      .catch((e) => { c.ovPromise = null; throw e; });
    return c.ovPromise;
  }

  function hydrateArticlesLocal(data, brand) {
    const d = data.dict, pool = data.pool, dates = data.dates || [];
    const arts = data.rows.map((r, i) => {
      const date = dates[r[21]] || "";
      const t = r[0] || "";
      const title = pool[r[1]] || "";
      const src = r[6] || "";
      const author = r[10] || "";
      const acct = src.trim() && src.trim() !== "微信" ? src.trim() : (author.trim() || "微信公众号");
      return {
        id: i, brand, date, t, title,
        url: r[3],
        ch: d.ch[r[4]],
        type: d.type[r[5]],
        src,
        sent: d.sent[r[9]],
        author,
        reach: r[12] || 0,
        reads: r[13] || 0,
        likes: r[14] || 0,
        comments: r[15] || 0,
        dup: r[18],
        wow: r[19] || 0,
        shares: r[20] || 0,
        deleted: r[22] || 0,
        collects: r[23] || 0,
        _acct: acct,
        _dt: date + " " + t,
        _search: (title + " " + acct + " " + author).toLowerCase(),
      };
    });
    const byDate = {};
    for (const a of arts) (byDate[a.date] = byDate[a.date] || []).push(a);
    return { arts, byDate };
  }

  function loadBrandArticles(brand) {
    const c = BRAND_CACHE[brand];
    if (c.allArts) return Promise.resolve(c.allArts);
    if (c.artsPromise) return c.artsPromise;
    c.artsPromise = (async () => {
      let res = null;
      if (getTopicWorker()) {
        try { res = await workerLoadBrand(brand, "articles"); } catch (_) { res = null; }
      }
      if (!res) {
        const data = await fetchGzJson(BRAND_META[brand].articlesUrl);
        res = hydrateArticlesLocal(data, brand);
      }
      const { arts, byDate } = res;
      c.allArts = arts;
      c.artsByDate = byDate;
      if (state.brand === brand) {
        state.allArts = arts;
        state.artsByDate = byDate;
      }
      return arts;
    })().catch((err) => { c.artsPromise = null; throw err; });
    return c.artsPromise;
  }

  function loadAllArticles() {
    const brand = state.brand === "compare" ? "kimi" : state.brand;
    return loadBrandArticles(brand);
  }

  function acctOf(a) {
    const s = (a.src || "").trim();
    return s && s !== "微信" ? s : ((a.author || "").trim() || "微信公众号");
  }

  function editSig(ed) {
    const body = { ...(ed.body || {}) };
    delete body.brand;
    const keys = Object.keys(body).sort();
    const sortedBody = {};
    for (const k of keys) sortedBody[k] = body[k];
    return ed.path + "|" + JSON.stringify(sortedBody);
  }

  function pruneSyncedEdits(idx, brand) {
    const pending = readPendingEdits(brand);
    const applied = new Set(idx.appliedEdits || []);
    if (!applied.size || !pending.length) return;
    const kept = pending.filter((ed) => !applied.has(editSig(ed)));
    if (kept.length !== pending.length) {
      localStorage.setItem(BRAND_META[brand].storageKey, JSON.stringify(kept));
      if (brand === state.brand) {
        ax.pendingEdits = kept;
        updateSyncBadge();
      }
    }
  }

  function applyEditToIndex(gt, path, body) {
    if (!gt) return;
    if (path === "/api/topic/rename") {
      for (const t of gt.topics) if (t[0] === body.label) t[0] = body.newLabel;
      if (gt.topicSens && Object.prototype.hasOwnProperty.call(gt.topicSens, body.label)) {
        gt.topicSens[body.newLabel] = gt.topicSens[body.label];
        delete gt.topicSens[body.label];
      }
    } else if (path === "/api/article/remove") {
      const id = body.artId;
      for (const t of gt.topics) {
        const idx = t[1].indexOf(id);
        if (idx >= 0) t[1].splice(idx, 1);
      }
      if (!gt.noise.includes(id)) gt.noise.push(id);
    } else if (path === "/api/article/assign") {
      const id = body.artId, label = body.label;
      for (const t of gt.topics) {
        const idx = t[1].indexOf(id);
        if (idx >= 0) t[1].splice(idx, 1);
      }
      gt.noise = gt.noise.filter((x) => x !== id);
      const target = gt.topics.find((t) => t[0] === label);
      if (target && !target[1].includes(id)) target[1].push(id);
    }
    if (typeof invalidateFastIndex === "function") invalidateFastIndex(gt);
  }

  function loadBrandIndex(brand) {
    const c = BRAND_CACHE[brand];
    if (c.liteIndex) return Promise.resolve(c.liteIndex);
    if (c.idxPromise) return c.idxPromise;
    c.idxPromise = (async () => {
      let data = null;
      if (getTopicWorker()) {
        try { data = await workerLoadBrand(brand, "index"); } catch (_) { data = null; }
      }
      if (!data) data = await fetchGzJson(BRAND_META[brand].indexUrl);
      pruneSyncedEdits(data, brand);
      const pending = readPendingEdits(brand);
      for (const ed of pending) applyEditToIndex(data, ed.path, ed.body);
      ensureFastIndex(data);
      precomputeCommonRanges(data);
      c.liteIndex = data;
      if (state.brand === brand) state.liteIndex = data;
      return data;
    })().catch((err) => { c.idxPromise = null; throw err; });
    return c.idxPromise;
  }

  function loadLiteIndex() {
    const brand = state.brand === "compare" ? "kimi" : state.brand;
    return loadBrandIndex(brand);
  }

  let topicWorker = null;
  const workerWaiters = new Map();
  const workerBrandRequests = new Map();
  let workerReqSeq = 0;

  function requestWorkerPreload(brand) {
    const w = getTopicWorker();
    if (!w) return;
    if (!workerBrandRequests.has(brand)) workerBrandRequests.set(brand, {});
    w.postMessage({
      type: "preload",
      brand,
      indexUrl: BRAND_META[brand].indexUrl,
      articlesUrl: BRAND_META[brand].articlesUrl,
    });
  }

  function workerLoadBrand(brand, kind) {
    const w = getTopicWorker();
    if (!w) return null;
    requestWorkerPreload(brand);
    const rec = workerBrandRequests.get(brand);
    const key = kind === "index" ? "index" : "articles";
    if (!rec[key]) {
      rec[key] = new Promise((resolve, reject) => {
        rec[key + "Resolve"] = resolve;
        rec[key + "Reject"] = reject;
      });
    }
    return rec[key];
  }

  function getTopicWorker() {
    if (topicWorker !== null) return topicWorker;
    try {
      const w = new Worker("topic-worker.js?v=20261212mob");
      w.onmessage = (e) => {
        const msg = e.data || {};
        const rec = workerBrandRequests.get(msg.brand);
        if (msg.type === "indexReady" && rec) {
          if (rec.indexResolve) { rec.indexResolve(msg.index); rec.indexResolve = null; }
          else rec.index = Promise.resolve(msg.index);
          const pending = readPendingEdits(msg.brand);
          if (pending.length) w.postMessage({ type: "applyEdits", brand: msg.brand, edits: pending });
          return;
        }
        if (msg.type === "articlesReady" && rec) {
          const payload = { arts: msg.arts, byDate: msg.byDate };
          if (rec.articlesResolve) { rec.articlesResolve(payload); rec.articlesResolve = null; }
          else rec.articles = Promise.resolve(payload);
          return;
        }
        if (msg.type === "brandReady") {
          ax.workerReady = true;
          return;
        }
        if (msg.type === "brandError" && rec) {
          if (rec.indexReject) rec.indexReject(new Error(msg.message));
          if (rec.articlesReject) rec.articlesReject(new Error(msg.message));
          workerBrandRequests.delete(msg.brand);
          return;
        }
        if (msg.type === "topics" && workerWaiters.has(msg.reqId)) {
          const { resolve } = workerWaiters.get(msg.reqId);
          workerWaiters.delete(msg.reqId);
          resolve(msg);
        } else if (msg.type === "error" && msg.reqId && workerWaiters.has(msg.reqId)) {
          const { reject } = workerWaiters.get(msg.reqId);
          workerWaiters.delete(msg.reqId);
          reject(new Error(msg.message));
        }
      };
      w.onerror = () => {
        topicWorker = false;
        for (const [, rec] of workerBrandRequests) {
          if (rec.indexReject) rec.indexReject(new Error("worker unavailable"));
          if (rec.articlesReject) rec.articlesReject(new Error("worker unavailable"));
        }
        workerBrandRequests.clear();
      };
      topicWorker = w;
      requestWorkerPreload(state.brand === "compare" ? "kimi" : state.brand);
    } catch (err) {
      topicWorker = false;
    }
    return topicWorker;
  }

  function setPanelLoading(id, show) {
    const el = $(id);
    if (el) el.style.display = show ? "flex" : "none";
  }

  function getActiveScopeInfo() {
    const fd = state.focusDate;
    if (fd) {
      const wd = WEEKDAYS[new Date(fd + "T00:00:00").getDay()];
      return {
        isDay: true,
        key: `day_${fd}`,
        chipText: `${fd.slice(5)} 周${wd} · 单日`,
        barDates: `${fd.slice(5)} 周${wd}`,
        barName: "",
      };
    }
    if (!state.overview || !state.overview.days) return null;
    const { curDays } = getRangeWindow();
    if (!curDays.length) return null;
    const s = curDays[0].date, e = curDays[curDays.length - 1].date;
    const fmtDot = (d) => d.replace(/-/g, ".");
    const dotDates = s === e ? fmtDot(s) : `${fmtDot(s)} ~ ${fmtDot(e)}`;
    let name = "";
    let chipText = dotDates;
    if (state.customRange) {
      const onBtn = $("dpQuick") && $("dpQuick").querySelector("button.on");
      name = onBtn ? onBtn.textContent.trim() : `共 ${curDays.length} 天`;
    } else {
      const activeBtn = $("rangeSeg") && $("rangeSeg").querySelector("button.active");
      name = activeBtn ? activeBtn.textContent.trim() : quickRangeLabel();
      chipText = name;
    }
    return { isDay: false, key: `range_${s}_${e}`, chipText, barDates: dotDates, barName: name };
  }

  function syncScopeChips() {
    const info = getActiveScopeInfo();
    const pill = $("globalScopePill");
    if (pill) {
      pill.style.display = info && info.isDay ? "inline-flex" : "none";
      if (info && info.isDay) {
        $("gsTag").textContent = info.isDay ? "单日视图" : (info.barName || "时间范围");
        $("gsDates").textContent = info.barDates;
        if ($("gsName")) $("gsName").style.display = "none";
        $("gsClose").style.display = info.isDay ? "" : "none";
        pill.title = info.isDay
          ? "全局单日视图：声量、话题、文章、公众号均只看当天（点击退出单日）"
          : "全局时间筛选：同步控制声量、话题、文章、公众号（点击修改日期）";
      }
    }
    for (const id of ["chartScopeChip", "topicsScopeChip", "artScopeChip", "acctScopeChip"]) {
      const el = $(id);
      if (!el || !info) continue;
      el.textContent = info.chipText;
      el.classList.toggle("is-day", info.isDay);
    }
  }

  let scopePulseTimer = null;
  function pulseScopeChips() {
    const els = [$("globalScopePill"), $("chartScopeChip"), $("topicsScopeChip"), $("artScopeChip"), $("acctScopeChip")].filter(Boolean);
    els.forEach((el) => { el.classList.remove("scope-pulse"); void el.offsetWidth; el.classList.add("scope-pulse"); });
    clearTimeout(scopePulseTimer);
    scopePulseTimer = setTimeout(() => els.forEach((el) => el.classList.remove("scope-pulse")), 1150);
  }

  function syncFocusUI() {
    const fd = state.focusDate;
    const active = !!fd;
    document.body.classList.toggle("has-day-focus", active);
    const rangeSeg = $("rangeSeg");
    if (rangeSeg) rangeSeg.classList.toggle("is-overridden", active);
    syncScopeChips();
    const hint = $("chartFocusHint");
    if (hint) {
      hint.style.display = "";
      hint.textContent = active
        ? "正在查看单日声量 · 点击空白处退出"
        : (state.metricMode === "count" ? "每日发文篇数 · 点击任意日期下钻单日" : "每日总阅读量 · 点击任意日期下钻单日");
    }
  }

  const panelLoadTimers = {};
  const panelLoadActive = { chart: false, topics: false, detail: false };
  const PANEL_IDS = { chart: "chartPanel", topics: "rangeTopicsCard", detail: "articleExplorer" };

  function syncGlobalProgress() {
    const bar = $("hcProgress");
    if (!bar) return;
    const any = panelLoadActive.chart || panelLoadActive.topics || panelLoadActive.detail;
    bar.classList.toggle("active", any);
  }

  function markPanelUpdating(name, show) {
    const panels = name === "detail"
      ? [$("articleExplorer"), $("accountExplorer")].filter(Boolean)
      : [$(PANEL_IDS[name])].filter(Boolean);
    if (!panels.length) return;
    clearTimeout(panelLoadTimers[name]);
    if (!show) {
      panelLoadActive[name] = false;
      panels.forEach((p) => p.classList.remove("is-updating"));
      syncGlobalProgress();
      return;
    }
    panelLoadTimers[name] = setTimeout(() => {
      panelLoadActive[name] = true;
      panels.forEach((p) => p.classList.add("is-updating"));
      syncGlobalProgress();
    }, 80);
  }

  function refreshDashboard(userAction = false) {
    const seq = ++state.viewSeq;
    syncFocusUI();
    const scopeInfo = getActiveScopeInfo();
    if (scopeInfo) {
      if (userAction && state.lastScopeKey && state.lastScopeKey !== scopeInfo.key) {
        requestAnimationFrame(() => pulseScopeChips());
      }
      state.lastScopeKey = scopeInfo.key;
    }
    if (state.brand === "compare") {
      setPanelLoading("chartLoading", false);
      setPanelLoading("topicsLoading", false);
      markPanelUpdating("chart", false);
      markPanelUpdating("topics", false);
      markPanelUpdating("detail", false);
      if (window.CompareView) window.CompareView.render();
      return;
    }
    if (state.liteIndex) {
      markPanelUpdating("chart", false);
      markPanelUpdating("topics", false);
      try { renderChart(); } catch (e) { console.error(e); }
      renderRangeTopics(seq);
    } else {
      markPanelUpdating("chart", true);
      markPanelUpdating("topics", true);
      loadLiteIndex().then(() => {
        if (seq !== state.viewSeq || state.brand === "compare") return;
        markPanelUpdating("chart", false);
        markPanelUpdating("topics", false);
        try { renderChart(); } catch (e) { console.error("[chart] render failed:", e); }
        try { renderRangeTopics(seq); } catch (e) { console.error("[topics] render failed:", e); }
      }).catch((err) => {
        console.error("[index] load failed:", err);
        if (seq !== state.viewSeq) return;
        markPanelUpdating("chart", false);
        markPanelUpdating("topics", false);
        if (!chart || !chart._noSensRate) {
          const loadingEl = $("chartLoading");
          if (loadingEl) {
            loadingEl.style.display = "flex";
            loadingEl.innerHTML = `<span>数据加载暂时失败 <a href="javascript:location.reload()" style="color:#1d1d1f;text-decoration:underline;margin-left:6px">点击重试</a></span>`;
          }
        }
      });
    }
    renderArticleExplorer(seq, userAction);
  }

  function setFocusDate(date) {
    state.focusDate = state.focusDate === date ? null : date;
    refreshDashboard(true);
  }

  const TOPIC_FIRST_BATCH = 24;
  const TOPIC_SCROLL_BATCH = 60;

  function topicQueryTerms() {
    return (state.topicQuery || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  }

  function topicTitleHtml(title) {
    const terms = topicQueryTerms();
    const raw = String(title || "");
    if (!terms.length) return escapeHtml(raw);
    const pattern = terms.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
    const re = new RegExp(`(${pattern})`, "gi");
    return raw.split(re).map((part, i) => (i % 2 === 1 ? `<mark class="rt-hl">${escapeHtml(part)}</mark>` : escapeHtml(part))).join("");
  }

  function topicRowHtml(t, idx, maxVal, byCount) {
    const heat = t.heat || 0;
    const pct = maxVal > 0 && heat > 0 ? Math.max(2, (heat / maxVal) * 100) : 0;
    const isOther = !!t.isOther;
    const mainNum = byCount
      ? `<span class="rt-count">${fmtNum(t.count)}<small>篇</small></span>`
      : `<span class="rt-count${t.reads === 0 ? " is-zero" : ""}">${fmtCompact(t.reads)}<small>阅读</small></span>`;
    const isSensTopic = !!t.isSens;
    return `
    <div class="rt-row${isOther ? " is-other" : (isSensTopic ? " is-sens-topic" : "")}" data-tidx="${idx}">
      <div class="rt-left">
        <div class="rt-title-line">
          <span class="rt-rank ${!isOther && idx < 3 ? "top3" : ""}">${isOther ? "···" : idx + 1}</span>
          <span class="rt-title" title="${escapeHtml(t.title)}">${topicTitleHtml(t.title)}</span>
        </div>
        <div class="rt-bar-track"><div class="rt-bar-fill" style="width:${pct.toFixed(1)}%"></div></div>
      </div>
      <div class="rt-right">
        ${mainNum}
      </div>
    </div>`;
  }

  function syncTopicMoreFooter() {
    const foot = $("rangeTopicFoot");
    if (!foot) return;
    if (!isMobileView()) { foot.style.display = "none"; return; }
    const total = (state.currentTopics || []).length;
    const shownCount = state.topicRenderedCount || 0;
    if (!total || shownCount >= total) { foot.style.display = "none"; return; }
    foot.style.display = "block";
    foot.innerHTML = `<button type="button" class="topic-more-btn" id="topicMoreBtn">展开更多话题（还有 ${fmtNum(total - shownCount)} 个）</button>`;
    $("topicMoreBtn").onclick = () => appendMoreTopics(true);
  }

  function appendMoreTopics(all = false) {
    const shown = state.currentTopics;
    const start = state.topicRenderedCount || 0;
    if (start >= shown.length) return;
    const end = all ? shown.length : Math.min(shown.length, start + TOPIC_SCROLL_BATCH);
    const byCount = state.metricMode === "count";
    const maxVal = state.topicMaxVal || 0;
    const html = [];
    for (let i = start; i < end; i++) html.push(topicRowHtml(shown[i], i, maxVal, byCount));
    $("rangeTopicList").insertAdjacentHTML("beforeend", html.join(""));
    state.topicRenderedCount = end;
    syncTopicMoreFooter();
  }

  function bindTopicListOnce() {
    const listEl = $("rangeTopicList");
    if (listEl.dataset.bound) return;
    listEl.dataset.bound = "1";
    listEl.addEventListener("click", (e) => {
      const row = e.target.closest(".rt-row");
      if (!row || !listEl.contains(row)) return;
      const t = state.currentTopics[Number(row.dataset.tidx)];
      if (t) openTopicModal(t, state.topicRangeLabel || "");
    });
    const scroller = $("topicsScroll");
    scroller.addEventListener("scroll", () => {
      if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 320) {
        appendMoreTopics();
      }
    }, { passive: true });
  }

  function renderRangeTopics(seq) {
    const mySeq = seq || state.viewSeq;
    const listEl = $("rangeTopicList");
    if (!listEl) return;
    bindTopicListOnce();
    if (!state.liteIndex) {
      markPanelUpdating("topics", true);
      loadLiteIndex().then(() => {
        if (mySeq !== state.viewSeq) return;
        markPanelUpdating("topics", false);
        renderRangeTopics(mySeq);
      }).catch((err) => {
        if (mySeq === state.viewSeq) {
          markPanelUpdating("topics", false);
          listEl.innerHTML = `<div class="empty">${escapeHtml(err.message || "话题加载失败")}</div>`;
        }
      });
      return;
    }
    markPanelUpdating("topics", false);
    try {
      const { curDays } = getRangeWindow();
      if (!curDays.length) return;
      const focusInfo = state.focusDate ? state.dayMap[state.focusDate] : null;
      const viewDays = focusInfo ? [focusInfo] : curDays;
      const sDate = viewDays[0].date, eDate = viewDays[viewDays.length - 1].date;
      const byCount = state.metricMode === "count";
      const rangeKey = `${sDate}_${eDate}`;

      let bundle = state.topicCache[rangeKey];
      if (!bundle) {
        bundle = aggregateLiteRange(state.liteIndex, sDate, eDate);
        state.topicCache[rangeKey] = bundle;
      }
      const sorted = bundle[state.metricMode] || [];
      const terms = topicQueryTerms();
      const rawQuery = (state.topicQuery || "").trim();
      const minReadsFiltered = (!byCount && !terms.length) ? sorted.filter((t) => (t.reads || 0) >= 1000) : sorted;
      let shown = state.sensOnly ? minReadsFiltered.filter((t) => !t.isOther && t.isSens) : minReadsFiltered;
      if (terms.length) {
        shown = shown.filter((t) => {
          const hay = (t.title || "").toLowerCase();
          return terms.every((w) => hay.includes(w));
        });
      }
      const totalRangeArts = viewDays.reduce((s, d) => s + (d.total || 0), 0);
      const topicCount = shown.reduce((s, t) => s + (t.isOther ? 0 : 1), 0);
      const subEl = $("rangeTopicsSub");
      subEl.textContent = `${terms.length ? "找到" : "共"} ${fmtNum(topicCount)} 个`;
      const sensFilterBtn = $("rtSensFilter");
      sensFilterBtn.classList.toggle("active", !!state.sensOnly);
      sensFilterBtn.setAttribute("aria-pressed", state.sensOnly ? "true" : "false");
      $("rangeTopicFoot").style.display = "none";
      state.currentTopics = shown;
      state.topicRangeLabel = `${sDate} ~ ${eDate}`;

      if (!shown.length) {
        state.topicRenderedCount = 0;
        state.topicMaxVal = 0;
        let emptyMsg;
        if (terms.length) {
          emptyMsg = `未找到匹配「${escapeHtml(rawQuery)}」的${state.sensOnly ? "敏感" : ""}话题，试试更换关键词或时间范围`;
        } else if (state.sensOnly) {
          emptyMsg = !byCount ? "当前区间没有阅读量达 1,000 的敏感话题" : "当前区间暂无敏感话题";
        } else if (!byCount && totalRangeArts > 0) {
          emptyMsg = focusInfo ? "当天暂无阅读量达 1,000 的话题" : "当前区间暂无阅读量达 1,000 的话题";
        } else {
          emptyMsg = focusInfo ? "当天暂无公众号文章" : "当前区间暂无公众号文章";
        }
        listEl.innerHTML = `<div class="empty">${emptyMsg}</div>`;
        return;
      }
      const firstReal = shown.find((t) => !t.isOther) || shown[0];
      const maxVal = firstReal.heat || 0;
      state.topicMaxVal = maxVal;
      const initialCount = Math.min(shown.length, isMobileView() ? 12 : TOPIC_FIRST_BATCH);
      const html = [];
      for (let i = 0; i < initialCount; i++) html.push(topicRowHtml(shown[i], i, maxVal, byCount));
      listEl.innerHTML = html.join("");
      state.topicRenderedCount = initialCount;
      syncTopicMoreFooter();
      const scroller = $("topicsScroll");
      if (scroller) scroller.scrollTop = 0;
    } catch (err) {
      listEl.innerHTML = `<div class="empty">${escapeHtml(err.message || "话题加载失败")}</div>`;
    }
  }

  let tmChart = null;
  let modalSortBy = "reads";

  function syncTmSortSeg() {
    const seg = $("tmSortSeg");
    if (!seg) return;
    seg.querySelectorAll("button[data-sort]").forEach((b) => b.classList.toggle("active", b.dataset.sort === modalSortBy));
  }


  function startTopicRename(topic) {
    const titleEl = $("tmTitle");
    const current = topic.title;
    titleEl.innerHTML = `<div class="tm-title-edit"><input class="tm-title-input" id="tmTitleInput" value="${escapeHtml(current)}" /><button type="button" class="tm-title-save" id="tmTitleSave">保存</button><button type="button" class="tm-title-cancel" id="tmTitleCancel">取消</button></div>`;
    const input = $("tmTitleInput");
    input.focus();
    input.select();
    $("tmTitleSave").onclick = async () => {
      const newLabel = input.value.trim();
      if (!newLabel || newLabel === current) {
        $("tmTitle").innerHTML = `<span id="tmTitleText">${escapeHtml(current)}</span><button type="button" class="tm-rename-btn" id="tmRenameBtn" title="重命名话题">重命名</button>`;
        $("tmRenameBtn").onclick = () => startTopicRename(topic);
        return;
      }
      try {
        await postEdit("/api/topic/rename", { label: current, newLabel });
        topic.title = newLabel;
        $("tmTitle").innerHTML = `<span id="tmTitleText">${escapeHtml(newLabel)}</span><button type="button" class="tm-rename-btn" id="tmRenameBtn" title="重命名话题">重命名</button>`;
        $("tmRenameBtn").onclick = () => startTopicRename(topic);
        renderRangeTopics();
      } catch (err) {
        alert(err.message || "重命名失败");
      }
    };
    $("tmTitleCancel").onclick = () => {
      $("tmTitle").innerHTML = `<span id="tmTitleText">${escapeHtml(current)}</span><button type="button" class="tm-rename-btn" id="tmRenameBtn" title="重命名话题">重命名</button>`;
      $("tmRenameBtn").onclick = () => startTopicRename(topic);
    };
    input.onkeydown = (e) => { if (e.key === "Enter") $("tmTitleSave").click(); if (e.key === "Escape") $("tmTitleCancel").click(); };
  }

  function isModalCountOnly() {
    return state.metricMode === "count";
  }

  function recalcTopicFromArts(topic) {
    if (!topic || !topic.arts) return;
    const arts = topic.arts;
    topic.count = arts.length;
    topic.reads = arts.reduce((s, a) => s + (a.reads || 0), 0);
    topic.sens = arts.filter((a) => a.sent === "敏感").length;
    topic.sensReads = arts.reduce((s, a) => s + (a.sent === "敏感" ? (a.reads || 0) : 0), 0);
    decorateTopicHeat(topic, isModalCountOnly() ? "count" : state.metricMode);
  }

  function topicSubText(topic) {
    decorateTopicHeat(topic, isModalCountOnly() ? "count" : state.metricMode);
    if (topic.isAccountModal) {
      const sRate = topic.count ? ((topic.sens / topic.count) * 100).toFixed(1) : "0.0";
      return `公众号 · 共 ${fmtNum(topic.count)} 篇 · 总阅读 ${fmtCompact(topic.reads)}` +
        (topic.sens > 0 ? ` · 敏感 ${fmtNum(topic.sens)} 篇（${sRate}%）` : " · 敏感 0 篇");
    }
    const brandTag = state.brand === "compare" && topic.brand ? `${BRAND_META[topic.brand].name} · ` : "";
    if (isModalCountOnly()) {
      return `${brandTag}${fmtNum(topic.count)} 篇` +
        (topic.sens > 0 ? ` · 敏感 ${fmtNum(topic.sens)} 篇（${topic.countSensRate.toFixed(1)}%）` : "") +
        ` · 总阅读 ${fmtCompact(topic.reads)}`;
    }
    return `${brandTag}总阅读 ${fmtNum(topic.reads)} · ${fmtNum(topic.count)} 篇` +
      (topic.sensReads > 0 ? ` · 敏感阅读 ${fmtCompact(topic.sensReads)}（${topic.readsSensRate.toFixed(1)}%）` : "");
  }

  async function openTopicModal(topic, rangeLabel) {
    clearPeakHint(true);
    if (chart) chart.dispatchAction({ type: "hideTip" });
    const tBrand = topic.brand || (state.brand === "compare" ? "kimi" : state.brand);
    state.modalBrand = tBrand;
    state.modalTopic = topic;
    state.modalPage = 1;
    state.modalDayFilter = state.focusDate || null;
    state.modalRangeMode = "active";
    $("tmRangeToggle").textContent = "全区间";
    const canEdit = IS_LOCAL && !topic.isAccountModal;
    $("tmTitle").innerHTML = `<span id="tmTitleText">${escapeHtml(topic.title)}</span>${canEdit ? '<button type="button" class="tm-rename-btn" id="tmRenameBtn" title="重命名话题">重命名</button>' : ""}`;
    if (canEdit) $("tmRenameBtn").onclick = () => startTopicRename(topic);
    $("tmSub").textContent = topicSubText(topic);
    $("tmSearch").value = "";
    modalSortBy = "reads";
    syncTmSortSeg();
    $("topicModal").style.display = "flex";
    document.body.style.overflow = "hidden";
    if (!topic.arts) {
      $("tmBody").innerHTML = '<div class="empty">正在加载文章详情…</div>';
      const arts = await loadBrandArticles(tBrand);
      if (state.modalTopic !== topic) return;
      topic.arts = (topic.artIds || []).map((id) => arts[id]).filter(Boolean);
      recalcTopicFromArts(topic);
      $("tmSub").textContent = topicSubText(topic);
    }
    state.modalArts = topic.arts.slice();
    renderTopicTrend();
    renderTopicModalList();
  }

  function closeTopicModal() {
    $("topicModal").style.display = "none";
    document.body.style.overflow = "";
    if (tmChart) { tmChart.dispose(); tmChart = null; }
    state.modalTopic = null;
    state.modalDayFilter = null;
  }

  function modalTrendDays() {
    const topic = state.modalTopic;
    const { curDays } = getRangeWindow();
    if (!topic) return curDays;
    if (state.modalRangeMode === "full") return curDays;
    const dates = topic.arts.map((a) => a.date).sort();
    if (!dates.length) return curDays;
    const first = dates[0], last = dates[dates.length - 1];
    const all = (BRAND_CACHE[state.modalBrand] && BRAND_CACHE[state.modalBrand].overview
      ? BRAND_CACHE[state.modalBrand].overview.days : state.overview.days);
    const fi = all.findIndex((d) => d.date === first);
    const li = all.findIndex((d) => d.date === last);
    const startDate = fi >= 0 ? all[Math.max(0, fi - 3)].date : first;
    const endDate = li >= 0 ? all[Math.min(all.length - 1, li + 3)].date : last;
    return curDays.filter((d) => d.date >= startDate && d.date <= endDate);
  }

  function syncModalFocusUI() {
    const fd = state.modalDayFilter;
    const active = !!fd;
    const badge = $("tmFocusBadge");
    const hint = $("tmFocusHint");
    const trendBox = $("tmTrend");
    if (trendBox) trendBox.classList.toggle("has-day-focus", active);
    if (hint) hint.style.display = active ? "" : "none";
    if (!badge) return;
    badge.style.display = active ? "inline-flex" : "none";
    if (active) {
      const wd = WEEKDAYS[new Date(fd + "T00:00:00").getDay()];
      badge.textContent = `${fd.slice(5)} 周${wd} · 单日 ✕`;
      badge.onclick = () => {
        state.modalDayFilter = null;
        state.modalPage = 1;
        renderTopicTrend();
        renderTopicModalList();
      };
    }
  }

  function renderTopicTrend() {
    const topic = state.modalTopic;
    if (!topic || !topic.arts) return;
    const byCount = isModalCountOnly();
    $("tmTrendCap").textContent = byCount ? "每日篇数趋势" : "每日阅读量趋势";
    const days = modalTrendDays();
    if (!days.length) return;
    const stats = new Map();
    const topArtByDate = new Map();
    for (const a of topic.arts) {
      if (!stats.has(a.date)) stats.set(a.date, { sens: 0, nonSens: 0, sensReads: 0, nonReads: 0 });
      const c = stats.get(a.date);
      const rd = a.reads || 0;
      if (a.sent === "敏感") { c.sens++; c.sensReads += rd; } else { c.nonSens++; c.nonReads += rd; }
      const prev = topArtByDate.get(a.date);
      if (!prev || rd > (prev.reads || 0) || (rd === (prev.reads || 0) && (a.shares || 0) > (prev.shares || 0))) {
        topArtByDate.set(a.date, a);
      }
    }
    const labels = days.map((d) => d.date.slice(5));
    const selIdx = days.findIndex((d) => d.date === state.modalDayFilter);
    const hasFocus = selIdx >= 0;
    const nonSensData = days.map((d) => {
      const c = stats.get(d.date) || {};
      return (byCount ? c.nonSens : c.nonReads) || 0;
    });
    const sensData = days.map((d) => {
      const c = stats.get(d.date) || {};
      return (byCount ? c.sens : c.sensReads) || 0;
    });
    const showDots = days.length <= 90 || hasFocus;
    if (!tmChart) tmChart = echarts.init($("tmTrendChart"));
    if (!tmChart._grads) {
      tmChart._grads = {
        non: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
          { offset: 0, color: "rgba(58, 58, 60, 0.12)" },
          { offset: 1, color: "rgba(58, 58, 60, 0.01)" },
        ]),
        sens: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
          { offset: 0, color: "rgba(228, 90, 79, 0.15)" },
          { offset: 1, color: "rgba(228, 90, 79, 0.01)" },
        ]),
      };
    }
    const isMobileTm = isMobileView();
    const tmTipWidth = isMobileTm ? Math.min(226, window.innerWidth - 80) : 256;
    tmChart.setOption({
      animation: false,
      grid: isMobileTm ? { left: 40, right: 12, top: 26, bottom: 22 } : { left: 52, right: 18, top: 28, bottom: 24 },
      legend: {
        show: true, top: 0, right: 8, itemWidth: 14, itemHeight: 8, itemGap: 16,
        data: byCount ? ["非敏感", "敏感"] : ["非敏感阅读", "敏感阅读"],
        textStyle: { fontSize: 11, color: "#6e6e73" },
      },
      tooltip: {
        trigger: "axis",
        triggerOn: isMobileTm ? "click" : "mousemove|click",
        confine: true,
        axisPointer: { type: "line", snap: true, lineStyle: { color: "#c7c7cc", type: "dashed", width: 1 } },
        backgroundColor: "rgba(255,255,255,0.97)",
        borderColor: "#e5e5ea",
        extraCssText: "white-space:normal;max-width:300px;box-shadow:0 8px 24px rgba(0,0,0,0.10);border-radius:12px;padding:10px 12px;",
        textStyle: { color: "#1d1d1f", fontSize: 12 },
        formatter: (params) => {
          const d = days[params[0].dataIndex];
          const top = topArtByDate.get(d.date);
          let html = `<div style="width:${tmTipWidth}px;box-sizing:border-box">`;
          html += `<div style="font-size:12px;font-weight:700;color:#1d1d1f">${d.date} · 周${WEEKDAYS[new Date(d.date + "T00:00:00").getDay()]}</div>`;
          if (!top) {
            html += `<div style="margin-top:6px;font-size:12px;color:#aeaeb2">当日暂无相关文章</div>`;
          } else {
            const acct = top._acct || acctOf(top);
            html += `<div style="margin-top:6px;font-size:11px;color:#8e8e93">当日最高阅读文章</div>`;
            html += `<div style="margin-top:4px;font-size:12.5px;font-weight:600;line-height:1.45;color:${top.sent === "敏感" ? "#bf3128" : "#1d1d1f"};word-break:break-word">${escapeHtml(top.title)}</div>`;
            html += `<div style="margin-top:5px;font-size:11.5px;color:#6e6e73">${escapeHtml(acct)} · 阅读 ${fmtReads(top.reads)}${top.shares > 0 ? ` · 分享 ${fmtCompact(top.shares)}` : ""}</div>`;
          }
          html += `<div style="margin-top:6px;font-size:11px;color:#aeaeb2">点击可查看当天文章</div>`;
          return html + `</div>`;
        },
      },
      xAxis: {
        type: "category", data: labels, boundaryGap: false,
        axisTick: { show: false },
        axisLine: { lineStyle: { color: "#cbd5e1" } },
        axisLabel: {
          color: "#64748b", fontSize: 10.5,
          interval: isMobileTm
            ? (days.length <= 7 ? 0 : Math.ceil(days.length / 4) - 1)
            : (days.length > 90 ? 30 : days.length > 30 ? 6 : days.length > 14 ? 1 : 0),
        },
      },
      yAxis: {
        type: "value", min: 0,
        max: isMobileTm ? undefined : (val) => (val.max > 0 ? Math.ceil(val.max * 1.18) : 4),
        splitNumber: isMobileTm ? 3 : 5,
        axisLabel: { color: "#64748b", fontSize: 10.5, formatter: (v) => fmtCompact(v) },
        splitLine: { lineStyle: { color: "#f1f5f9" } },
      },
      series: [
        {
          name: byCount ? "非敏感" : "非敏感阅读",
          type: "line",
          data: hasFocus
            ? nonSensData.map((v, i) => {
              const lit = i === selIdx;
              return {
                value: v,
                symbolSize: lit ? 11 : 4.5,
                itemStyle: lit
                  ? { color: "#1d1d1f", borderColor: "#ffffff", borderWidth: 2.5, shadowBlur: 10, shadowColor: "rgba(29,29,31,0.28)", opacity: 1 }
                  : { opacity: 0.25 },
                label: lit ? {
                  show: true, position: "top", distance: 8, fontSize: 12, fontWeight: 700, color: "#1d1d1f",
                  formatter: (p) => (byCount ? fmtNum(p.value) : fmtCompact(p.value)),
                } : { show: false },
              };
            })
            : nonSensData,
          smooth: 0.3,
          showSymbol: showDots,
          symbol: "circle",
          symbolSize: 4.5,
          lineStyle: { color: "#3a3a3c", width: 2.2, opacity: hasFocus ? 0.28 : 1 },
          itemStyle: { color: "#3a3a3c", opacity: hasFocus ? 0.25 : 1 },
          label: { show: false },
          areaStyle: { color: tmChart._grads.non, opacity: hasFocus ? 0.15 : 1 },
          markArea: hasFocus ? {
            silent: true,
            itemStyle: { color: "rgba(29, 29, 31, 0.07)" },
            data: [[{ xAxis: selIdx }, { xAxis: selIdx }]],
          } : { data: [] },
          z: 3,
        },
        {
          name: byCount ? "敏感" : "敏感阅读",
          type: "line",
          data: hasFocus
            ? sensData.map((v, i) => {
              const lit = i === selIdx;
              return {
                value: v,
                symbolSize: lit ? 11 : 4.5,
                itemStyle: lit
                  ? { color: "#e45a4f", borderColor: "#ffffff", borderWidth: 2.5, shadowBlur: 10, shadowColor: "rgba(228,90,79,0.35)", opacity: 1 }
                  : { opacity: 0.28 },
                label: lit ? {
                  show: true, position: v > nonSensData[i] ? "top" : "bottom", distance: 8, fontSize: 12, fontWeight: 700, color: "#bf3128",
                  formatter: (p) => (byCount ? fmtNum(p.value) : fmtCompact(p.value)),
                } : { show: false },
              };
            })
            : sensData,
          smooth: 0.3,
          showSymbol: showDots,
          symbol: "circle",
          symbolSize: 4.5,
          lineStyle: { color: "#e45a4f", width: 2.2, opacity: hasFocus ? 0.3 : 1 },
          itemStyle: { color: "#e45a4f", opacity: hasFocus ? 0.28 : 1 },
          label: { show: false },
          areaStyle: { color: tmChart._grads.sens, opacity: hasFocus ? 0.18 : 1 },
          z: 4,
        },
      ],
    }, true);
    tmChart.getZr().off("click");
    tmChart.getZr().on("click", (e) => {
      const point = [e.offsetX, e.offsetY];
      if (!tmChart.containPixel("grid", point)) return;
      const idx = tmChart.convertFromPixel({ seriesIndex: 0 }, point)[0];
      const d = days[Math.round(idx)];
      if (!d) return;
      state.modalDayFilter = state.modalDayFilter === d.date ? null : d.date;
      state.modalPage = 1;
      renderTopicTrend();
      renderTopicModalList();
    });
    syncModalFocusUI();
  }

  const LIST_BATCH = 100;
  const listBatch = () => (isMobileView() ? 20 : LIST_BATCH);
  let tmScrollBound = false;

  function tmArtRowHtml(a, canRemove) {
    const metrics = [];
    metrics.push(`<span class="metric">阅读 <strong>${fmtReads(a.reads)}</strong></span>`);
    if (a.shares > 0) metrics.push(`<span class="metric">分享 <strong>${fmtCompact(a.shares)}</strong></span>`);
    if (a.likes > 0) metrics.push(`<span class="metric">赞 <strong>${fmtCompact(a.likes)}</strong></span>`);
    if (a.wow > 0) metrics.push(`<span class="metric">在看 <strong>${fmtCompact(a.wow)}</strong></span>`);
    if (a.comments > 0) metrics.push(`<span class="metric">评论 <strong>${fmtCompact(a.comments)}</strong></span>`);
    if (a.collects > 0) metrics.push(`<span class="metric">收藏 <strong>${fmtCompact(a.collects)}</strong></span>`);
    return `
    <div class="art-row" data-id="${a.id}">
      <div class="art-head">
        <span class="sent-dot ${a.sent === "敏感" ? "sens" : ""}"></span>
        <div style="flex:1;min-width:0">${a.url ? `<a class="art-title art-title-link" href="${escapeHtml(a.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(a.title)}</a>` : `<span class="art-title">${escapeHtml(a.title)}</span>`}</div>
        ${a.sent === "敏感" ? '<span class="pill sens">敏感</span>' : ""}
      </div>
      <div class="art-meta">
        <span>${escapeHtml(a.date.slice(5))} ${escapeHtml(a.t)}</span>
        <span class="pill acct">${escapeHtml(a._acct || acctOf(a))}</span>
        ${a.type && a.type !== "原文" ? `<span class="dup-tag">${escapeHtml(a.type)}</span>` : ""}
        ${metrics.join("")}
        ${a.dup === 1 ? '<span class="dup-tag">相似转载</span>' : ""}
        ${a.deleted ? '<span class="dup-tag">已删除/不可见</span>' : ""}
        ${canRemove ? `<button type="button" class="art-remove" data-id="${a.id}" title="移出本话题，归入其他 / 未分类">移出</button>` : ""}
      </div>
    </div>`;
  }

  function syncModalMoreFooter() {
    const total = (state.modalFiltered || []).length;
    const shown = state.modalShownCount || 0;
    const pager = $("tmPager");
    if (!pager) return;
    if (total <= LIST_BATCH || shown >= total) { pager.style.display = "none"; return; }
    pager.style.display = "flex";
    $("tmPageInfo").textContent = `已显示 ${fmtNum(shown)} / ${fmtNum(total)} 篇 · 下滑自动加载`;
    $("tmPagerBtns").innerHTML = `<button type="button" class="more-btn" id="tmMoreBtn">显示下 ${fmtNum(Math.min(LIST_BATCH, total - shown))} 篇</button>`;
    $("tmMoreBtn").onclick = appendModalBatch;
  }

  function appendModalBatch() {
    const list = state.modalFiltered || [];
    const start = state.modalShownCount || 0;
    if (start >= list.length) return;
    const end = Math.min(list.length, start + LIST_BATCH);
    const canRemove = IS_LOCAL && state.modalTopic && !state.modalTopic.isAccountModal;
    let html = "";
    for (let i = start; i < end; i++) html += tmArtRowHtml(list[i], canRemove);
    $("tmBody").insertAdjacentHTML("beforeend", html);
    state.modalShownCount = end;
    syncModalMoreFooter();
  }

  function bindTmScrollOnce() {
    if (tmScrollBound) return;
    tmScrollBound = true;
    const body = $("tmBody");
    if (!body) return;
    body.addEventListener("scroll", () => {
      if (body.scrollTop + body.clientHeight >= body.scrollHeight - 500) appendModalBatch();
    }, { passive: true });
    body.addEventListener("click", async (e) => {
      const btn = e.target.closest(".art-remove");
      if (!btn || !IS_LOCAL) return;
      e.stopPropagation();
      const artId = Number(btn.dataset.id);
      btn.disabled = true;
      btn.textContent = "移出中…";
      try {
        await postEdit("/api/article/remove", { artId });
        const topic = state.modalTopic;
        if (topic) {
          topic.arts = (topic.arts || []).filter((a) => a.id !== artId);
          recalcTopicFromArts(topic);
          state.modalArts = topic.arts.slice();
          $("tmSub").textContent = topicSubText(topic);
          renderTopicTrend();
          renderTopicModalList(false);
          renderRangeTopics();
        }
      } catch (err) {
        btn.disabled = false;
        btn.textContent = "移出";
        alert(err.message || "移出失败");
      }
    });
  }

  function renderTopicModalList(resetScroll = true) {
    bindTmScrollOnce();
    const q = $("tmSearch").value.trim().toLowerCase();
    const sortBy = modalSortBy;
    const list = state.modalArts.filter((a) => {
      if (state.modalDayFilter && a.date !== state.modalDayFilter) return false;
      if (!q) return true;
      return (a._search || (a.title + " " + acctOf(a) + " " + (a.author || "")).toLowerCase()).includes(q);
    });
    list.sort((a, b) => {
      const adt = a._dt || (a.date + " " + a.t), bdt = b._dt || (b.date + " " + b.t);
      const dtCmp = adt < bdt ? 1 : adt > bdt ? -1 : 0;
      if (sortBy === "time") return dtCmp;
      return ((b[sortBy] || 0) - (a[sortBy] || 0)) || dtCmp || ((b.reach || 0) - (a.reach || 0));
    });
    state.modalFiltered = list;
    if (resetScroll || !state.modalShownCount) state.modalShownCount = LIST_BATCH;
    const shown = Math.min(list.length, state.modalShownCount);
    state.modalShownCount = shown;
    const canRemove = IS_LOCAL && state.modalTopic && !state.modalTopic.isAccountModal;
    if (!shown) {
      $("tmBody").innerHTML = '<div class="empty">没有匹配的文章</div>';
    } else {
      let html = "";
      for (let i = 0; i < shown; i++) html += tmArtRowHtml(list[i], canRemove);
      $("tmBody").innerHTML = html;
    }
    if (resetScroll) $("tmBody").scrollTop = 0;
    syncModalMoreFooter();
  }

  function getDayTopTopics(sDate, eDate) {
    if (!state.liteIndex) return null;
    return getDayTopsFast(state.liteIndex, sDate, eDate);
  }

  let peakHintTimer = null;
  let peakHintShown = false;

  function isTopicModalOpen() {
    const m = $("topicModal");
    return !!(m && m.style.display !== "none");
  }

  function clearPeakHint(hideTip = true) {
    if (peakHintTimer) { clearTimeout(peakHintTimer); peakHintTimer = null; }
    if (peakHintShown && chart) {
      peakHintShown = false;
      if (hideTip) chart.dispatchAction({ type: "hideTip" });
    }
    if (window.CompareView && window.CompareView.clearPeakHint) window.CompareView.clearPeakHint(hideTip);
  }

  function onPeakHintPointerMove(e) {
    if (!e || (!peakHintTimer && !peakHintShown)) return;
    if (isTopicModalOpen()) { clearPeakHint(true); return; }
    const chartEl = $("trendChart");
    const overChart = !!(chartEl && e.target && chartEl.contains(e.target));
    if (!overChart) return;
    clearPeakHint(false);
  }

  function schedulePeakHint(days) {
    clearPeakHint(true);
    if (isMobileView()) return;
    const eligible = !isTopicModalOpen() && !state.customRange && [7, 30, 365].includes(Number(state.rangeDays)) && !state.focusDate && !!state.liteIndex;
    if (!eligible || !days.length) return;
    const byCount = state.metricMode === "count";
    let peakIdx = -1, peakVal = -1;
    for (let i = 0; i < days.length; i++) {
      const d = days[i];
      const v = byCount ? (d.total || 0) : (d.reads || 0);
      if (v > peakVal) { peakVal = v; peakIdx = i; }
    }
    if (peakIdx < 0 || peakVal <= 0) return;
    peakHintTimer = setTimeout(() => {
      peakHintTimer = null;
      if (!chart || isTopicModalOpen() || state.focusDate || state.customRange || ![7, 30, 365].includes(Number(state.rangeDays))) return;
      chart.dispatchAction({ type: "showTip", seriesIndex: 0, dataIndex: peakIdx });
      peakHintShown = true;
    }, 160);
  }

  function renderChart() {
    const { curDays: days } = getRangeWindow();
    const n = days.length;
    if (!n) return;
    const byCount = state.metricMode === "count";
    const dayTops = getDayTopTopics(days[0].date, days[days.length - 1].date);

    const isMobile = isMobileView();
    const labels = days.map((d) => d.date.slice(5));
    const tickInterval = isMobile
      ? (n <= 7 ? 0 : Math.ceil(n / 5) - 1)
      : (n > 240 ? 30 : n > 120 ? 14 : n > 60 ? 6 : n > 14 ? 1 : 0);
    const tipWidth = isMobile ? Math.min(236, window.innerWidth - 96) : 264;
    const sensData = [], nonSensData = [];
    for (const d of days) {
      const m = getDayMetrics(d);
      sensData.push(m.sens);
      nonSensData.push(m.nonSens);
    }

    const selectedIdx = days.findIndex((d) => d.date === state.focusDate);
    const hasFocus = !!state.focusDate;
    const showDots = n <= 62 || hasFocus;
    const sumDays = hasFocus && selectedIdx >= 0 ? [days[selectedIdx]] : days;
    let sumVal = 0;
    for (const d of sumDays) sumVal += byCount ? (d.total || 0) : (d.reads || 0);
    const chartSummaryEl = $("chartSummary");
    if (chartSummaryEl) chartSummaryEl.textContent = byCount ? `共 ${fmtNum(sumVal)} 篇` : `总阅读 ${fmtCompact(sumVal)}`;

    if (!chart._grads) {
      chart._grads = {
        non: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
          { offset: 0, color: "rgba(58, 58, 60, 0.12)" },
          { offset: 1, color: "rgba(58, 58, 60, 0.01)" },
        ]),
        sens: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
          { offset: 0, color: "rgba(228, 90, 79, 0.15)" },
          { offset: 1, color: "rgba(228, 90, 79, 0.01)" },
        ]),
      };
    }
    const nonGrad = chart._grads.non;
    const sensGrad = chart._grads.sens;

    const option = {
      animation: false,
      grid: isMobile ? { left: 44, right: 12, top: 34, bottom: n > 30 ? 52 : 26 } : { left: 64, right: 28, top: 44, bottom: n > 30 ? 64 : 36 },
      legend: {
        top: 6,
        data: byCount ? ["非敏感", "敏感"] : ["非敏感阅读", "敏感阅读"],
        itemGap: isMobile ? 16 : 24,
      },
      tooltip: {
        trigger: "axis",
        triggerOn: isMobile ? "click" : "mousemove|click",
        confine: true,
        axisPointer: {
          type: "line",
          snap: true,
          lineStyle: { color: "#c7c7cc", type: "dashed", width: 1 },
        },
        backgroundColor: "rgba(255,255,255,0.97)",
        borderColor: "#e5e5ea",
        extraCssText: "z-index:50;white-space:normal;max-width:300px;box-shadow:0 8px 24px rgba(0,0,0,0.10);border-radius:12px;padding:10px 12px;",
        textStyle: { color: "#1d1d1f", fontSize: 12 },
        formatter: (params) => {
          const idx = params[0].dataIndex;
          const d = days[idx];
          const tp = (dayTops && dayTops[d.date]) || { readsTop: [], countTop: [] };
          let html = `<div style="width:${tipWidth}px;box-sizing:border-box">`;
          html += `<div style="font-size:12px;font-weight:700;color:#1d1d1f">${d.date} · 周${WEEKDAYS[new Date(d.date + "T00:00:00").getDay()]}</div>`;

          let tops = (byCount ? tp.countTop : tp.readsTop) || [];
          if (state.sensOnly) tops = tops.filter((t) => !t.isOther && t.isSens);
          tops = tops.slice(0, 3);
          html += `<div style="margin-top:6px;font-size:11px;color:#8e8e93">当日话题 Top 3${state.sensOnly ? "（仅看敏感）" : ""} · 按话题合并</div>`;
          if (!tops.length) {
            html += `<div style="font-size:12px;color:#aeaeb2;margin-top:4px">当日暂无话题</div>`;
          } else {
            html += tops.map((t, i) => {
              const val = byCount ? `${fmtNum(t.count)} 篇` : `${fmtCompact(t.reads)} 阅读`;
              const color = !t.isOther && t.isSens ? "#bf3128" : "#1d1d1f";
              const rank = t.isOther ? "···" : String(i + 1);
              return `
                <div style="display:flex;align-items:flex-start;gap:6px;margin-top:6px">
                  <span style="flex-shrink:0;width:14px;font-size:11px;color:#aeaeb2;line-height:1.45">${rank}</span>
                  <div style="flex:1;min-width:0;font-size:12px;font-weight:500;color:${color};line-height:1.4;white-space:normal;word-break:break-word;overflow-wrap:anywhere">${escapeHtml(t.title)}</div>
                  <span style="flex-shrink:0;font-size:11.5px;color:#6e6e73;font-variant-numeric:tabular-nums;line-height:1.45">${val}</span>
                </div>`;
            }).join("");
          }
          return html + `</div>`;
        },
      },
      xAxis: {
        type: "category",
        boundaryGap: false,
        data: labels,
        axisTick: { show: false },
        axisLine: { lineStyle: { color: "#cbd5e1" } },
        axisLabel: { color: "#64748b", fontSize: 11, interval: tickInterval },
      },
      yAxis: {
        type: "value",
        name: "",
        min: 0,
        max: isMobile ? undefined : (v) => Math.max(10, Math.ceil(v.max * 1.12)),
        splitNumber: isMobile ? 3 : 5,
        splitLine: { lineStyle: { color: "#f1f5f9" } },
        axisLabel: {
          color: "#64748b", fontSize: isMobile ? 10.5 : 12, margin: isMobile ? 6 : 8,
          formatter: (v) => (isMobile && v >= 10000 && v % 10000 === 0 ? `${v / 10000}万` : fmtCompact(v)),
        },
      },
      dataZoom: n > 30
        ? [{ type: "slider", height: 18, bottom: 14, borderColor: "#e2e8f0", fillerColor: "rgba(58,58,60,0.08)" }]
        : undefined,
      series: [
        {
          name: byCount ? "非敏感" : "非敏感阅读",
          type: "line",
          data: hasFocus && selectedIdx >= 0
            ? nonSensData.map((v, i) => {
              const lit = i === selectedIdx;
              return {
                value: v,
                symbolSize: lit ? 11 : 5,
                itemStyle: lit
                  ? { color: "#1d1d1f", borderColor: "#ffffff", borderWidth: 2.5, shadowBlur: 10, shadowColor: "rgba(29,29,31,0.28)", opacity: 1 }
                  : { opacity: 0.25 },
                label: lit ? {
                  show: true, position: "top", distance: 8, fontSize: 12, fontWeight: 700, color: "#1d1d1f",
                  formatter: (p) => (byCount ? fmtNum(p.value) : fmtCompact(p.value)),
                } : { show: false },
              };
            })
            : nonSensData,
          smooth: 0.3,
          showSymbol: showDots,
          symbol: "circle",
          symbolSize: 5,
          lineStyle: { color: "#3a3a3c", width: 2.2, opacity: hasFocus ? 0.28 : 1 },
          itemStyle: { color: "#3a3a3c", opacity: hasFocus ? 0.25 : 1 },
          label: { show: false },
          areaStyle: { color: nonGrad, opacity: hasFocus ? 0.15 : 1 },
          markArea: hasFocus && selectedIdx >= 0 ? {
            silent: true,
            itemStyle: { color: "rgba(29, 29, 31, 0.07)" },
            data: [[{ xAxis: selectedIdx }, { xAxis: selectedIdx }]],
          } : { data: [] },
          z: 3,
        },
        {
          name: byCount ? "敏感" : "敏感阅读",
          type: "line",
          data: hasFocus && selectedIdx >= 0
            ? sensData.map((v, i) => {
              const lit = i === selectedIdx;
              return {
                value: v,
                symbolSize: lit ? 11 : 5,
                itemStyle: lit
                  ? { color: "#e45a4f", borderColor: "#ffffff", borderWidth: 2.5, shadowBlur: 10, shadowColor: "rgba(228,90,79,0.35)", opacity: 1 }
                  : { opacity: 0.28 },
                label: lit ? {
                  show: true, position: v > nonSensData[i] ? "top" : "bottom", distance: 8, fontSize: 12, fontWeight: 700, color: "#bf3128",
                  formatter: (p) => (byCount ? fmtNum(p.value) : fmtCompact(p.value)),
                } : { show: false },
              };
            })
            : sensData,
          smooth: 0.3,
          showSymbol: showDots,
          symbol: "circle",
          symbolSize: 5,
          lineStyle: { color: "#e45a4f", width: 2.2, opacity: hasFocus ? 0.3 : 1 },
          itemStyle: { color: "#e45a4f", opacity: hasFocus ? 0.28 : 1 },
          label: { show: false },
          areaStyle: { color: sensGrad, opacity: hasFocus ? 0.18 : 1 },
          z: 4,
        },
      ],
    };
    const needReset = !chart._noSensRate || chart._lastZoom !== (n > 30) || chart._lastMetric !== state.metricMode;
    chart._noSensRate = true;
    chart._lastZoom = n > 30;
    chart._lastMetric = state.metricMode;
    chart.setOption(option, needReset);
    schedulePeakHint(days);
  }

  function syncRangeButtons() {
    const isCustom = !!state.customRange;
    $("rangeSeg").querySelectorAll("button").forEach((x) => {
      const val = x.dataset.days === "all" ? "all" : Number(x.dataset.days);
      x.classList.toggle("active", !isCustom && val === state.rangeDays);
    });
    const trig = $("dateTrigger");
    trig.classList.toggle("active", isCustom);
    if (isCustom) {
      const { curDays } = getRangeWindow();
      if (curDays.length) {
        const s = curDays[0].date.slice(5);
        const e = curDays[curDays.length - 1].date.slice(5);
        $("dateTriggerText").textContent = s === e ? s : `${s} ~ ${e}`;
      }
      $("dateTriggerSuffix").textContent = "✕";
      $("dateTriggerSuffix").title = "清除自选日期";
    } else {
      $("dateTriggerText").textContent = "自选日期";
      $("dateTriggerSuffix").textContent = "▾";
      $("dateTriggerSuffix").title = "";
    }
  }

  function clearCustomRange(rerender = true) {
    state.customRange = null;
    state.focusDate = null;
    if ($("dateStart")) $("dateStart").value = "";
    if ($("dateEnd")) $("dateEnd").value = "";
    if ($("dpQuick")) $("dpQuick").querySelectorAll("button").forEach((x) => x.classList.remove("on"));
    if ($("dpMsg")) { $("dpMsg").textContent = ""; $("dpMsg").style.display = "none"; }
    syncRangeButtons();
    if (rerender) refreshDashboard(true);
  }

  function applyCustomRange(sRaw, eRaw) {
    const minD = state.overview.startDate;
    const maxD = state.overview.endDate;
    const msg = $("dpMsg");
    if (!sRaw || !eRaw) {
      msg.style.display = "block"; msg.textContent = "请选择起止日期";
      msg.className = "dp-msg err";
      return false;
    }
    let s = sRaw, e = eRaw, swapped = false;
    if (s > e) { [s, e] = [e, s]; swapped = true; }
    if (s < minD) s = minD;
    if (e > maxD) e = maxD;
    const { days } = state.overview;
    const inRange = days.filter((d) => d.date >= s && d.date <= e);
    if (!inRange.length) {
      msg.style.display = "block"; msg.textContent = "该区间暂无数据";
      msg.className = "dp-msg err";
      return false;
    }
    $("dateStart").value = s;
    $("dateEnd").value = e;
    state.customRange = { start: s, end: e };
    state.focusDate = null;
    syncRangeButtons();
    refreshDashboard(true);

    msg.style.display = "block"; msg.textContent = `${swapped ? "已自动调整顺序 · " : ""}${inRange.length} 天 · 阅读 ${fmtCompact(inRange.reduce((s, d) => s + (d.reads || 0), 0))} · ${fmtNum(inRange.reduce((s, d) => s + (d.total || 0), 0))} 篇`;
    msg.className = "dp-msg ok";
    return true;
  }

  function applyDatePreset(key) {
    const end = state.overview.endDate;
    const [y, m] = end.split("-").map(Number);
    const fmt = (yy, mm, dd) => `${yy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
    let s = end, e = end;
    if (key === "14") {
      s = state.overview.days[Math.max(0, state.overview.days.length - 14)].date;
    } else if (key === "thisMonth") {
      s = fmt(y, m, 1);
    } else if (key === "lastMonth") {
      const ly = m === 1 ? y - 1 : y;
      const lm = m === 1 ? 12 : m - 1;
      s = fmt(ly, lm, 1);
      e = fmt(ly, lm, new Date(ly, lm, 0).getDate());
    } else if (key === "h1") {
      s = "2026-01-01"; e = "2026-06-30";
    } else if (key === "q3") {
      s = "2026-07-01"; e = "2026-09-30";
    } else if (key === "h2") {
      s = "2026-07-01"; e = end;
    } else if (key === "y2026") {
      s = "2026-01-01"; e = "2026-12-31";
    }
    $("dpQuick").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x.dataset.dq === key));
    return applyCustomRange(s, e);
  }

  function bindDatePicker() {
    const minD = state.overview.startDate;
    const maxD = state.overview.endDate;
    $("dpAvail").textContent = `${minD} 至 ${maxD}`;
    for (const id of ["dateStart", "dateEnd"]) {
      $(id).min = minD;
      $(id).max = maxD;
    }
    $("dateTrigger").onclick = (e) => {
      e.stopPropagation();
      if (state.customRange && e.target === $("dateTriggerSuffix")) {
        clearCustomRange(true);
        $("datePopover").style.display = "none";
        return;
      }
      const pop = $("datePopover");
      const show = pop.style.display === "none";
            pop.style.display = show ? "block" : "none";
      if (show && !state.customRange) {
        const { curDays } = getRangeWindow();
        if (!$("dateStart").value && !$("dateEnd").value) {
          $("dateStart").value = curDays[0].date;
          $("dateEnd").value = curDays[curDays.length - 1].date;
        }
        $("dpMsg").textContent = "";
        $("dpMsg").style.display = "none";
      }
    };
    $("datePopover").onclick = (e) => e.stopPropagation();
    const onDateChange = () => {
      $("dpQuick").querySelectorAll("button").forEach((x) => x.classList.remove("on"));
      const s = $("dateStart").value, e = $("dateEnd").value;
      if (s && e) applyCustomRange(s, e);
      else { $("dpMsg").textContent = ""; $("dpMsg").style.display = "none"; }
    };
    $("dateStart").onchange = onDateChange;
    $("dateEnd").onchange = onDateChange;
    $("dpQuick").querySelectorAll("button").forEach((b) => {
      b.onclick = () => applyDatePreset(b.dataset.dq);
    });
    $("dpReset").onclick = () => clearCustomRange(true);
    $("dpDone").onclick = () => {
      const s = $("dateStart").value, e = $("dateEnd").value;
      if (!s && !e) { $("datePopover").style.display = "none"; return; }
      if (applyCustomRange(s, e)) $("datePopover").style.display = "none";
    };
  }

  function bindEvents() {
    $("metricSeg").querySelectorAll("button[data-metric]").forEach((b) => {
      b.onclick = () => {
        if (state.metricMode === b.dataset.metric) return;
        state.metricMode = b.dataset.metric;
        $("metricSeg").querySelectorAll("button[data-metric]").forEach((x) => x.classList.toggle("active", x === b));
        if (state.modalTopic) {
          recalcTopicFromArts(state.modalTopic);
          $("tmSub").textContent = topicSubText(state.modalTopic);
          renderTopicTrend();
        }
        if (state.brand === "compare") {
          if (window.CompareView) window.CompareView.render();
          return;
        }
        syncFocusUI();
        try { renderChart(); } catch (e) { console.error(e); }
        renderRangeTopics(state.viewSeq);
        renderArticleExplorer(null, true);
      };
    });
    $("rangeSeg").querySelectorAll("button").forEach((b) => {
      b.onclick = () => {
        state.rangeDays = b.dataset.days === "all" ? "all" : Number(b.dataset.days);
        clearCustomRange(false);
        refreshDashboard(true);
      };
    });

    $("tmClose").onclick = closeTopicModal;
    $("topicModal").onclick = (e) => { if (e.target === $("topicModal")) closeTopicModal(); };
    $("tmSortSeg").querySelectorAll("button[data-sort]").forEach((b) => {
      b.onclick = () => {
        if (modalSortBy === b.dataset.sort) return;
        modalSortBy = b.dataset.sort;
        syncTmSortSeg();
        state.modalPage = 1;
        renderTopicModalList();
      };
    });
    let tmSearchTimer = null;
    $("tmSearch").oninput = () => {
      clearTimeout(tmSearchTimer);
      tmSearchTimer = setTimeout(() => { state.modalPage = 1; renderTopicModalList(); }, 150);
    };

    document.addEventListener("click", () => { $("datePopover").style.display = "none"; });
    document.addEventListener("click", (e) => {
      if (!state.focusDate) return;
      if (e.target.closest("#topicModal")) return;
      if (e.target.closest("#trendChart")) return;
      if (e.target.closest(".rt-row")) return;
      if (e.target.closest("#rtResetDay")) return;
      if (e.target.closest("#rangeSeg")) return;
      if (e.target.closest("#dateTrigger")) return;
      if (e.target.closest("#datePopover")) return;
      if (e.target.closest(".cmp-t10-label, .cmp-t10-track, #cmpSensSeg, #cmpTimelineChart, #cmpTop10List")) return;
      state.focusDate = null;
      refreshDashboard(true);
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") { $("datePopover").style.display = "none"; closeTopicModal(); } });

    let wasMobileLayout = isMobileView();
    window.addEventListener("resize", () => {
      if (chart) chart.resize();
      if (tmChart) tmChart.resize();
      const nowMobile = isMobileView();
      if (nowMobile !== wasMobileLayout) {
        wasMobileLayout = nowMobile;
        refreshDashboard();
      }
    });
    const stickyEl = $("stickyControls");
    if (stickyEl) {
      let stickThreshold = stickyEl.offsetTop;
      const onScroll = () => stickyEl.classList.toggle("is-stuck", window.scrollY >= stickThreshold - 1);
      window.addEventListener("resize", () => { stickThreshold = stickyEl.offsetTop; onScroll(); });
      window.addEventListener("scroll", onScroll, { passive: true });
      onScroll();
    }
    $("rtSensFilter").onclick = () => {
      state.sensOnly = !state.sensOnly;
      renderRangeTopics();
    };
    const topicSearchInput = $("topicSearch");
    if (topicSearchInput) {
      let topicSearchTimer = null;
      topicSearchInput.oninput = () => {
        clearTimeout(topicSearchTimer);
        topicSearchTimer = setTimeout(() => {
          state.topicQuery = topicSearchInput.value;
          renderRangeTopics();
        }, 100);
      };
      topicSearchInput.onkeydown = (e) => {
        if (e.key === "Escape" && topicSearchInput.value) {
          clearTimeout(topicSearchTimer);
          topicSearchInput.value = "";
          state.topicQuery = "";
          renderRangeTopics();
        }
      };
    }
    $("tmRangeToggle").onclick = () => {
      state.modalRangeMode = state.modalRangeMode === "active" ? "full" : "active";
      $("tmRangeToggle").textContent = state.modalRangeMode === "active" ? "全区间" : "活跃期";
      renderTopicTrend();
    };
  }


  const ax = {
    page: 1,
    acctPage: 1,
    acctQuery: "",
    sensOnly: false,
    sortBy: "time",
    acctSensOnly: false,
    acctCache: new Map(),
    query: "",
    labelOf: new Map(),
    allTopics: [],
    openArtId: null,
    pendingEdits: IS_LOCAL ? JSON.parse(localStorage.getItem("kimi_wx_pending_edits") || "[]") : [],
    apiMode: null,
  };

  function getRangeAccounts(sDate, eDate) {
    const key = `${state.brand}_${sDate}_${eDate}`;
    let list = ax.acctCache.get(key);
    if (list) return list;
    const map = new Map();
    const arts = state.allArts || [];
    for (let i = 0; i < arts.length; i++) {
      const a = arts[i];
      if (a.date < sDate || a.date > eDate) continue;
      const name = acctOf(a);
      let rec = map.get(name);
      if (!rec) {
        rec = { name, count: 0, reads: 0, sens: 0, shares: 0 };
        map.set(name, rec);
      }
      rec.count++;
      rec.reads += a.reads || 0;
      rec.shares += a.shares || 0;
      if (a.sent === "敏感") rec.sens++;
    }
    list = Array.from(map.values());
    if (ax.acctCache.size > 24) ax.acctCache.delete(ax.acctCache.keys().next().value);
    ax.acctCache.set(key, list);
    return list;
  }

  function currentExplorerRange() {
    const { curDays } = getRangeWindow();
    const sDate = state.focusDate || (curDays[0] && curDays[0].date) || "";
    const eDate = state.focusDate || (curDays[curDays.length - 1] && curDays[curDays.length - 1].date) || "";
    return { sDate, eDate };
  }

  function openAccountModal(acctName) {
    if (!acctName || !state.allArts) return;
    const { sDate, eDate } = currentExplorerRange();
    const arts = state.allArts.filter((a) => a.date >= sDate && a.date <= eDate && (a._acct || acctOf(a)) === acctName);
    const pseudo = {
      title: acctName,
      isAccountModal: true,
      arts: arts.slice(),
      artIds: arts.map((a) => a.id),
      isSens: false,
      isOther: false,
    };
    recalcTopicFromArts(pseudo);
    openTopicModal(pseudo, `${sDate} ~ ${eDate}`);
  }

  function openTopicByLabel(label) {
    if (!label || !state.liteIndex) return;
    const { sDate, eDate } = currentExplorerRange();
    const dArr = state.liteIndex._d32 || state.liteIndex.d;
    const dates = state.liteIndex.dates;
    let artIds;
    if (label === "其他 / 未分类") {
      artIds = (state.liteIndex.noise || []).filter((id) => {
        const dt = dates[dArr[id]];
        return dt >= sDate && dt <= eDate;
      });
    } else {
      const entry = (state.liteIndex.topics || []).find((t) => t[0] === label);
      if (!entry) return;
      artIds = entry[1].filter((id) => {
        const dt = dates[dArr[id]];
        return dt >= sDate && dt <= eDate;
      });
    }
    const sensMap = state.liteIndex.topicSens || {};
    const topicObj = {
      title: label,
      artIds,
      isOther: label === "其他 / 未分类",
      isSens: label !== "其他 / 未分类" && !!sensMap[label],
    };
    openTopicModal(topicObj, `${sDate} ~ ${eDate}`);
  }

  function syncExplorerRangeLabel(sDate, eDate) {
    const info = getActiveScopeInfo();
    const label = info ? info.chipText : (sDate === eDate ? sDate.replace(/-/g, ".") : `${sDate.replace(/-/g, ".")} ~ ${eDate.replace(/-/g, ".")}`);
    const isDay = !!(info && info.isDay);
    for (const id of ["artScopeChip", "acctScopeChip"]) {
      const el = $(id);
      if (!el) continue;
      el.textContent = label;
      el.classList.toggle("is-day", isDay);
    }
  }

  function syncAxToolbar() {
    ax._tbKey = `${state.brand}|${ax.sortBy}|${ax.sensOnly}|${ax.acctSensOnly}`;
    const sortSeg = $("axSortSeg");
    if (sortSeg) sortSeg.querySelectorAll("button[data-sort]").forEach((x) => x.classList.toggle("active", x.dataset.sort === ax.sortBy));
    const artSensBtn = $("axSensOnlyBtn");
    if (artSensBtn) {
      artSensBtn.classList.toggle("active", !!ax.sensOnly);
      artSensBtn.setAttribute("aria-pressed", ax.sensOnly ? "true" : "false");
    }
    const sensBtn = $("axAcctSensToggle");
    if (sensBtn) {
      sensBtn.classList.toggle("active", !!ax.acctSensOnly);
      sensBtn.setAttribute("aria-pressed", ax.acctSensOnly ? "true" : "false");
    }
  }

  function pageWindow(cur, totalPages) {
    if (totalPages <= 5) return Array.from({ length: totalPages }, (_, i) => i + 1);
    if (cur <= 3) return [1, 2, 3, 4, "…", totalPages];
    if (cur >= totalPages - 2) return [1, "…", totalPages - 3, totalPages - 2, totalPages - 1, totalPages];
    return [1, "…", cur - 1, cur, cur + 1, "…", totalPages];
  }

  function pagerHtml(cur, totalPages, total, unit) {
    const batch = listBatch();
    const start = (cur - 1) * batch + 1;
    const end = Math.min(total, cur * batch);
    const nums = pageWindow(cur, totalPages).map((p) => p === "…"
      ? '<span class="ax-page-ellipsis">…</span>'
      : `<button type="button" class="ax-page-btn num${p === cur ? " active" : ""}" data-p="${p}" ${p === cur ? 'aria-current="page"' : ""}>${p}</button>`).join("");
    return `<span class="ax-page-info">第 ${fmtNum(start)}–${fmtNum(end)} ${unit} · 共 ${fmtNum(total)} ${unit}</span>
      <div class="ax-page-controls">
        <button type="button" class="ax-page-btn prev" data-p="${cur - 1}" ${cur <= 1 ? "disabled" : ""}>上一页</button>
        ${nums}
        <button type="button" class="ax-page-btn next" data-p="${cur + 1}" ${cur >= totalPages ? "disabled" : ""}>下一页</button>
      </div>`;
  }

  function scrollPanelTopOnMobile(panelId) {
    if (!isMobileView()) return;
    const el = $(panelId);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function renderAxPage() {
    const list = ax.filteredArts || [];
    const total = list.length;
    const batch = listBatch();
    const totalPages = Math.max(1, Math.ceil(total / batch));
    ax.page = Math.min(Math.max(1, ax.page || 1), totalPages);
    const start = (ax.page - 1) * batch;
    const end = Math.min(total, start + batch);
    const listEl = $("axList");
    const pager = $("axPager");
    if (!total) {
      listEl.innerHTML = '<div class="empty" style="padding:32px 0;text-align:center;color:#86868b;font-size:13px">没有匹配的文章</div>';
      if (pager) pager.style.display = "none";
      return;
    }
    const sensMap = (state.liteIndex && state.liteIndex.topicSens) || {};
    let html = "";
    for (let i = start; i < end; i++) html += axArtRowHtml(list[i], sensMap);
    listEl.innerHTML = html;
    listEl.scrollTop = 0;
    if (pager) {
      if (total <= batch) { pager.style.display = "none"; return; }
      pager.style.display = "flex";
      pager.innerHTML = pagerHtml(ax.page, totalPages, total, "篇");
      pager.querySelectorAll("button[data-p]:not(:disabled):not(.active)").forEach((btn) => {
        btn.onclick = () => { ax.page = Number(btn.dataset.p); renderAxPage(); scrollPanelTopOnMobile("articleExplorer"); };
      });
    }
  }

  function axAcctRowHtml(x, rank, sortBy, maxVal) {
    const val = x[sortBy] || 0;
    const pct = maxVal > 0 && val > 0 ? Math.max(1.5, (val / maxVal) * 100) : 0;
    const sensRate = x.count ? (x.sens / x.count) * 100 : 0;
    const avgReads = x.count ? Math.round(x.reads / x.count) : 0;
    const sensText = x.sens > 0 ? `<span class="${sensRate > 15 ? "hot" : ""}">敏感 ${fmtNum(x.sens)} 篇（${sensRate.toFixed(0)}%）</span>` : "敏感 0 篇";
    let mainHtml, subHtml;
    if (sortBy === "reads") {
      mainHtml = `${fmtCompact(x.reads)}<small>阅读</small>`;
      subHtml = `${fmtNum(x.count)} 篇 · 篇均 ${fmtCompact(avgReads)} · ${sensText}`;
    } else if (sortBy === "sens") {
      mainHtml = `${fmtNum(x.sens)}<small>敏感篇</small>`;
      subHtml = `共 ${fmtNum(x.count)} 篇（${sensRate.toFixed(0)}%） · 阅读 ${fmtCompact(x.reads)}`;
    } else {
      mainHtml = `${fmtNum(x.count)}<small>篇</small>`;
      subHtml = `阅读 ${fmtCompact(x.reads)} · ${sensText}`;
    }
    return `
    <div class="ax-acct-row${sensRate > 30 && x.sens >= 5 ? " is-sens-heavy" : ""}" data-acct="${escapeHtml(x.name)}" title="查看该公众号在当前区间的文章">
      <div class="ax-acct-left">
        <span class="ax-acct-rank">${rank}</span>
        <span class="ax-acct-name" title="${escapeHtml(x.name)}">${escapeHtml(x.name)}</span>
        <span class="ax-acct-drill">查看文章 →</span>
      </div>
      <div class="ax-acct-right">
        <span class="ax-acct-main">${mainHtml}</span>
        <span class="ax-acct-sub">${subHtml}</span>
      </div>
      <div class="ax-acct-bar-track"><div class="ax-acct-bar-fill${sortBy === "sens" ? " sens" : ""}" style="width:${pct.toFixed(1)}%"></div></div>
    </div>`;
  }

  function renderAcctPage() {
    const list = ax.filteredAccts || [];
    const total = list.length;
    const batch = listBatch();
    const totalPages = Math.max(1, Math.ceil(total / batch));
    ax.acctPage = Math.min(Math.max(1, ax.acctPage || 1), totalPages);
    const start = (ax.acctPage - 1) * batch;
    const end = Math.min(total, start + batch);
    const listEl = $("acctList");
    const pager = $("acctPager");
    if (!total) {
      listEl.innerHTML = '<div class="empty" style="padding:32px 0;text-align:center;color:#86868b;font-size:13px">没有匹配的公众号</div>';
      if (pager) pager.style.display = "none";
      return;
    }
    let html = '<div class="ax-acct-list">';
    for (let i = start; i < end; i++) html += axAcctRowHtml(list[i], i + 1, ax._acctSortBy, ax._acctMaxVal);
    listEl.innerHTML = html + "</div>";
    listEl.scrollTop = 0;
    if (pager) {
      if (total <= batch) { pager.style.display = "none"; return; }
      pager.style.display = "flex";
      pager.innerHTML = pagerHtml(ax.acctPage, totalPages, total, "个");
      pager.querySelectorAll("button[data-p]:not(:disabled):not(.active)").forEach((btn) => {
        btn.onclick = () => { ax.acctPage = Number(btn.dataset.p); renderAcctPage(); scrollPanelTopOnMobile("accountExplorer"); };
      });
    }
  }

  function bindAcctListOnce() {
    const listEl = $("acctList");
    if (!listEl || listEl.dataset.bound) return;
    listEl.dataset.bound = "1";
    listEl.addEventListener("click", (e) => {
      const row = e.target.closest(".ax-acct-row");
      if (row && listEl.contains(row)) openAccountModal(row.dataset.acct);
    });
  }

  function renderAccountExplorer(sDate, eDate) {
    const listEl = $("acctList");
    if (!listEl) return;
    bindAcctListOnce();
    ax._sDate = sDate;
    ax._eDate = eDate;
    const q = ax.acctQuery.trim().toLowerCase();
    const sensOnly = !!ax.acctSensOnly;
    const all = getRangeAccounts(sDate, eDate);
    const filtered = all.filter((x) => {
      if (sensOnly && !(x.sens > 0)) return false;
      if (q && !x.name.toLowerCase().includes(q)) return false;
      return true;
    });
    const sortBy = sensOnly ? "sens" : (state.metricMode !== "reads" ? "count" : "reads");
    filtered.sort((a, b) => ((b[sortBy] - a[sortBy]) || (b.reads - a.reads) || (b.count - a.count)));

    $("acctTotal").textContent = `${q ? "找到" : "共"} ${fmtNum(filtered.length)} 个`;

    const acctFilterKey = `${state.brand}|${sDate}_${eDate}|${sortBy}|${q}`;
    if (ax._acctFilterKey !== acctFilterKey) {
      ax._acctFilterKey = acctFilterKey;
      ax.acctPage = 1;
    }
    ax.filteredAccts = filtered;
    ax._acctSortBy = sortBy;
    ax._acctMaxVal = filtered.length ? (filtered[0][sortBy] || 0) : 0;
    renderAcctPage();
  }

  function updateSyncBadge() {
    const badge = $("axSyncBadge");
    if (!badge) return;
    if (!IS_LOCAL) { badge.style.display = "none"; return; }
    const n = ax.pendingEdits.length;
    badge.style.display = n ? "inline-flex" : "none";
    if (!n) { badge.innerHTML = ""; return; }
    const syncBrand = state.brand === "compare" ? "kimi" : state.brand;
    const syncName = (BRAND_META[syncBrand] && BRAND_META[syncBrand].name) || "Kimi";
    badge.innerHTML = `<span class="ax-sync-export" title="导出待同步的修改给 ${escapeHtml(syncName)}">待同步 ${n} 条 · 导出</span><button type="button" class="ax-sync-clear" title="清除本地待同步草稿，恢复服务端数据">✕</button>`;
    badge.querySelector(".ax-sync-export").onclick = exportPendingEdits;
    badge.querySelector(".ax-sync-clear").onclick = async (e) => {
      e.stopPropagation();
      const brand = state.brand === "compare" ? "kimi" : state.brand;
      ax.pendingEdits = [];
      localStorage.removeItem(BRAND_META[brand].storageKey);
      updateSyncBadge();
      BRAND_CACHE[brand].liteIndex = null;
      BRAND_CACHE[brand].idxPromise = null;
      state.liteIndex = null;
      state.topicCache = {};
      await loadBrandIndex(brand);
      ax.labelOf.clear();
      if (window.CompareView) window.CompareView.reloadFromServer();
      refreshDashboard();
    };
  }

  function applyLocalEdit(path, body, targetBrand) {
    const eBrand = targetBrand || (body && body.brand) || state.modalBrand || (state.brand === "compare" ? "kimi" : state.brand);
    const gt = BRAND_CACHE[eBrand].liteIndex || (state.brand === eBrand ? state.liteIndex : null);
    applyEditToIndex(gt, path, body);
    if (state.brand === eBrand) {
      state.topicCache = {};
      if (state.dayTopCache) state.dayTopCache.clear();
      ax.labelOf.clear();
    }
    if (state.modalTopic && state.modalBrand === eBrand) {
      if (path === "/api/topic/rename" && state.modalTopic.title === body.label) {
        state.modalTopic.title = body.newLabel;
      } else if (path === "/api/article/remove") {
        const id = body.artId;
        state.modalTopic.artIds = (state.modalTopic.artIds || []).filter((x) => x !== id);
        if (state.modalTopic.arts) state.modalTopic.arts = state.modalTopic.arts.filter((a) => a.id !== id);
        recalcTopicFromArts(state.modalTopic);
        state.modalArts = (state.modalTopic.arts || []).slice();
      } else if (path === "/api/article/assign") {
        const id = body.artId;
        if (state.modalTopic.title !== body.label) {
          state.modalTopic.artIds = (state.modalTopic.artIds || []).filter((x) => x !== id);
          if (state.modalTopic.arts) state.modalTopic.arts = state.modalTopic.arts.filter((a) => a.id !== id);
          recalcTopicFromArts(state.modalTopic);
          state.modalArts = (state.modalTopic.arts || []).slice();
        }
      }
    }
    if (window.CompareView) window.CompareView.applyEdit(eBrand, path, body);
  }

  async function postEdit(path, body) {
    const eBrand = state.modalBrand || (state.brand === "compare" ? "kimi" : state.brand);
    const payload = { ...body, brand: eBrand };
    if (ax.apiMode !== "local") {
      try {
        const res = await fetch(path, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const ct = (res.headers.get("content-type") || "").toLowerCase();
        if (ct.includes("application/json")) {
          const data = await res.json();
          if (!res.ok || data.error) throw new Error(data.error || "保存失败");
          ax.apiMode = "local";
          applyLocalEdit(path, payload, eBrand);
          if (window.CompareView) window.CompareView.reloadFromServer();
          return "saved";
        }
        ax.apiMode = "draft";
      } catch (err) {
        if (ax.apiMode !== "draft") ax.apiMode = "draft";
      }
    }
    applyLocalEdit(path, payload, eBrand);
    const list = readPendingEdits(eBrand);
    list.push({ path, body: payload, at: new Date().toISOString() });
    localStorage.setItem(BRAND_META[eBrand].storageKey, JSON.stringify(list));
    if (state.brand === eBrand) {
      ax.pendingEdits = list;
      updateSyncBadge();
    }
    if (topicWorker) topicWorker.postMessage({ type: "edit", brand: eBrand, edit: { path, body: payload } });
    return "draft";
  }

  function buildArticleLabelMap() {
    ax.labelOf.clear();
    const topics = state.liteIndex?.topics || [];
    ax.allTopics = topics.map((t) => t[0]).sort((a, b) => a.localeCompare(b, "zh-CN"));
    for (const [label, ids] of topics) {
      for (const id of ids) ax.labelOf.set(id, label);
    }
  }

  function closeAxPopover() {
    document.querySelectorAll(".ax-popover").forEach((el) => el.remove());
    ax.openArtId = null;
  }

  function bindAxListOnce() {
    const listEl = $("axList");
    if (!listEl || listEl.dataset.bound) return;
    listEl.dataset.bound = "1";
    listEl.addEventListener("click", (e) => {
      const tagBtn = e.target.closest(".ax-tag-btn");
      if (tagBtn && listEl.contains(tagBtn)) {
        e.stopPropagation();
        openTopicByLabel(tagBtn.dataset.label);
        return;
      }
      const acctLink = e.target.closest(".ax-acct-link");
      if (acctLink && listEl.contains(acctLink)) {
        e.stopPropagation();
        openAccountModal(acctLink.dataset.acct);
      }
    });
  }

  function axSkeletonHtml() {
    let s = "";
    for (let i = 0; i < 5; i++) {
      s += `<div class="ax-skel-row"><div class="ax-skel-line w${70 - i * 6}"></div><div class="ax-skel-line sub"></div></div>`;
    }
    return s;
  }

  function dtDesc(a, b) {
    return a._dt < b._dt ? 1 : a._dt > b._dt ? -1 : 0;
  }

  function scrollDetailsToTopIfNeeded() {
    const el = $("articleExplorer");
    if (!el) return;
    if (el.getBoundingClientRect().top < 56) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function pulseExplorerUpdate() {
    for (const id of ["articleExplorer", "accountExplorer"]) {
      const card = $(id);
      if (!card || typeof card.animate !== "function") continue;
      card.querySelectorAll(".detail-range, .ax-total").forEach((t) => {
        t.animate([
          { backgroundColor: "rgba(29,29,31,0.09)", boxShadow: "0 0 0 4px rgba(29,29,31,0.09)", borderRadius: "6px" },
          { backgroundColor: "rgba(29,29,31,0)", boxShadow: "0 0 0 4px rgba(29,29,31,0)", borderRadius: "6px" },
        ], { duration: 750, easing: "ease-out" });
      });
      const list = card.querySelector(".ax-list");
      if (list) list.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 240, easing: "ease-out" });
    }
  }

  async function renderArticleExplorer(seq, userAction = false) {
    if (state.brand === "compare") return;
    if (userAction) scrollDetailsToTopIfNeeded();
    const listEl = $("axList");
    if (!listEl) return;
    bindAxListOnce();
    ax.reqCounter = (ax.reqCounter || 0) + 1;
    const mySeq = ax.reqCounter;
    if (!state.allArts || !state.liteIndex) {
      if (!ax.skeletonShown) {
        listEl.innerHTML = axSkeletonHtml();
        if ($("acctList")) $("acctList").innerHTML = axSkeletonHtml();
        ax.skeletonShown = true;
      }
      markPanelUpdating("detail", true);
      try { await Promise.all([loadAllArticles(), loadLiteIndex()]); }
      catch (e) {
        if (ax.reqCounter === mySeq) {
          markPanelUpdating("detail", false);
          listEl.innerHTML = '<div class="empty" style="padding:28px 0;text-align:center;color:#86868b;font-size:13px">文章明细加载失败，请刷新重试</div>';
        }
        return;
      }
      if (ax.reqCounter !== mySeq || state.brand === "compare") return;
      ax.skeletonShown = false;
      if (userAction) scrollDetailsToTopIfNeeded();
    }
    markPanelUpdating("detail", false);
    if (!ax.labelOf.size) buildArticleLabelMap();
    if (!ax.readsOrder || ax.readsOrder.length !== state.allArts.length) {
      ax.readsOrder = state.allArts.slice().sort((a, b) => (b.reads - a.reads) || dtDesc(a, b) || (b.reach - a.reach));
      ax.sharesOrder = state.allArts.slice().sort((a, b) => ((b.shares || 0) - (a.shares || 0)) || (b.reads - a.reads) || dtDesc(a, b));
      ax.timeOrder = state.allArts.slice().sort((a, b) => dtDesc(a, b) || ((b.reads || 0) - (a.reads || 0)));
    }
    const { curDays } = getRangeWindow();
    const sDate = state.focusDate || (curDays[0] && curDays[0].date) || "";
    const eDate = state.focusDate || (curDays[curDays.length - 1] && curDays[curDays.length - 1].date) || "";
    const rangeKey = `${sDate}_${eDate}`;
    if (ax.lastRangeKey !== rangeKey) {
      ax.lastRangeKey = rangeKey;
      ax.page = 1;
      ax.acctPage = 1;
      closeAxPopover();
    }
    syncExplorerRangeLabel(sDate, eDate);
    const tbKey = `${state.brand}|${ax.sortBy}|${ax.sensOnly}|${ax.acctSensOnly}`;
    if (ax._tbKey !== tbKey) {
      ax._tbKey = tbKey;
      syncAxToolbar();
    }

    const q = ax.query.trim().toLowerCase();
    const base = ax.sortBy === "time" ? ax.timeOrder : (ax.sortBy === "shares" ? ax.sharesOrder : ax.readsOrder);
    const sensOnly = !!ax.sensOnly;
    const filtered = [];
    let hot100k = 0;
    for (let i = 0; i < base.length; i++) {
      const a = base[i];
      if (a.date < sDate || a.date > eDate) continue;
      if (sensOnly && a.sent !== "敏感") continue;
      if (q && !(a._search || (a.title + " " + acctOf(a) + " " + (a.author || "")).toLowerCase()).includes(q)) continue;
      filtered.push(a);
      if ((a.reads || 0) >= 100000) hot100k++;
    }

    const hotLabel = "10万+";
    $("axTotal").textContent = state.metricMode === "count"
      ? `${hotLabel} ${fmtNum(hot100k)} 篇`
      : `${q ? "找到" : "共"} ${fmtNum(filtered.length)} 篇，${hotLabel} ${fmtNum(hot100k)} 篇`;
    const artFilterKey = `${state.brand}|${rangeKey}|${ax.sortBy}|${sensOnly}|${q}`;
    if (ax._artFilterKey !== artFilterKey) {
      ax._artFilterKey = artFilterKey;
      ax.page = 1;
    }
    ax.filteredArts = filtered;

    renderAccountExplorer(sDate, eDate);
    renderAxPage();
    if (userAction) pulseExplorerUpdate();
  }

  function axArtRowHtml(a, sensMap) {
    const label = ax.labelOf.get(a.id) || "其他 / 未分类";
    const isOther = label === "其他 / 未分类";
    const isSensTag = !isOther && !!sensMap[label];
    const acctName = a._acct || acctOf(a);
    return `
    <div class="ax-row" data-id="${a.id}">
      <a class="ax-title" href="${escapeHtml(a.url || "#")}" target="_blank" rel="noopener noreferrer">${escapeHtml(a.title)}</a>
      <div class="ax-meta">
        <span>${escapeHtml(a._dt || (a.date + " " + a.t))}</span>
        <span class="sep">·</span>
        <span class="ax-acct-link" data-acct="${escapeHtml(acctName)}" title="查看该公众号的文章">${escapeHtml(acctName)}</span>
        <span class="sep">·</span><span class="${a.reads > 0 ? "ax-reads" : "ax-reads-zero"}">阅读 ${fmtReads(a.reads)}</span>
        ${a.likes > 0 ? `<span class="sep">·</span><span>赞 ${fmtCompact(a.likes)}</span>` : ""}
        ${a.collects > 0 ? `<span class="sep">·</span><span>收藏 ${fmtCompact(a.collects)}</span>` : ""}
        ${a.shares > 0 ? `<span class="sep">·</span><span>分享 ${fmtCompact(a.shares)}</span>` : ""}
        ${a.wow > 0 ? `<span class="sep">·</span><span>在看 ${fmtCompact(a.wow)}</span>` : ""}
        ${a.comments > 0 ? `<span class="sep">·</span><span>评论 ${fmtCompact(a.comments)}</span>` : ""}
        ${a.deleted ? '<span class="sep">·</span><span class="dup-tag">已删除</span>' : ""}
        ${isOther && a.sent === "敏感" ? '<span class="sep">·</span><span class="pill sens">敏感</span>' : ""}
      </div>
      <div class="ax-tag-row">
        <button type="button" class="ax-tag-btn${isOther ? " other" : ""}${isSensTag ? " is-sens-tag" : ""}" data-id="${a.id}" data-label="${escapeHtml(label)}" title="查看话题详情">
          <span class="ax-tag-label">${escapeHtml(label)}</span>
        </button>
      </div>
    </div>`;
  }

  let axSearchTimer = null;
  $("axSearch").oninput = () => {
    clearTimeout(axSearchTimer);
    axSearchTimer = setTimeout(() => {
      ax.query = $("axSearch").value;
      ax.page = 1;
      closeAxPopover();
      renderArticleExplorer();
    }, 140);
  };
  let acctSearchTimer = null;
  if ($("acctSearch")) {
    $("acctSearch").oninput = () => {
      clearTimeout(acctSearchTimer);
      acctSearchTimer = setTimeout(() => {
        ax.acctQuery = $("acctSearch").value;
        ax.acctPage = 1;
        renderAccountExplorer(ax._sDate, ax._eDate);
      }, 140);
    };
  }
  if ($("globalScopePill")) {
    $("globalScopePill").onclick = (e) => {
      e.stopPropagation();
      if (state.focusDate) {
        state.focusDate = null;
        refreshDashboard(true);
        return;
      }
      if ($("dateTrigger")) $("dateTrigger").click();
    };
  }
  if ($("axSortSeg")) {
    $("axSortSeg").querySelectorAll("button[data-sort]").forEach((b) => {
      b.onclick = () => {
        if (ax.sortBy === b.dataset.sort) return;
        ax.sortBy = b.dataset.sort;
        ax.page = 1;
        closeAxPopover();
        syncAxToolbar();
        renderArticleExplorer(null, true);
      };
    });
  }
  if ($("axSensOnlyBtn")) {
    $("axSensOnlyBtn").onclick = () => {
      ax.sensOnly = !ax.sensOnly;
      ax.page = 1;
      closeAxPopover();
      syncAxToolbar();
      renderArticleExplorer(null, true);
    };
  }
  if ($("axAcctSensToggle")) {
    $("axAcctSensToggle").onclick = () => {
      ax.acctSensOnly = !ax.acctSensOnly;
      ax.acctPage = 1;
      syncAxToolbar();
      renderAccountExplorer(ax._sDate, ax._eDate);
      pulseExplorerUpdate();
    };
  }
  document.addEventListener("click", () => closeAxPopover());
  function exportPendingEdits() {
    const brand = state.brand === "compare" ? "kimi" : state.brand;
    const blob = new Blob([JSON.stringify(ax.pendingEdits, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = BRAND_META[brand].exportName;
    a.click();
    URL.revokeObjectURL(url);
  }

  let toastTimer = null;
  function showToast(msg) {
    let el = $("yqToast");
    if (!el) {
      el = document.createElement("div");
      el.id = "yqToast";
      el.className = "yq-toast";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
  }

  function closeBrandMenu() {
    const menu = $("brandSelectMenu");
    const trig = $("brandSelectTrigger");
    if (menu) menu.style.display = "none";
    if (trig) trig.setAttribute("aria-expanded", "false");
  }

  function syncBrandSelectUI(brand) {
    const wrap = $("brandSelectWrap");
    if (!wrap) return;
    const isCmp = brand === "compare";
    const meta = BRAND_META[brand] || BRAND_META.kimi;
    wrap.style.display = "";
    const lbl = $("brandSelectLabel");
    const dot = $("bsDot");
    if (lbl) lbl.textContent = isCmp ? "横向对比" : meta.name;
    if (dot) {
      dot.dataset.brand = brand;
      dot.style.display = isCmp ? "none" : "";
    }
    wrap.querySelectorAll(".brand-option[data-brand]").forEach((opt) => {
      const on = opt.dataset.brand === brand;
      opt.classList.toggle("active", on);
      opt.setAttribute("aria-selected", on ? "true" : "false");
    });
  }

  function applyBrandChrome(brand) {
    const isCompare = brand === "compare";
    const pageTitle = "公众号传播看板";
    document.querySelector(".app-title").textContent = pageTitle;
    document.title = pageTitle;
    syncBrandSelectUI(brand);
    const meta = isCompare ? null : BRAND_META[brand];
    const cmpLink = document.querySelector(".header-top .temp-compare-link");
    if (cmpLink && meta) {
      cmpLink.href = meta.compareUrl;
      cmpLink.innerHTML = `<span class="temp-tag">临时</span>${escapeHtml(meta.compareLabel)} <span class="temp-arrow">↗</span>`;
    }
    const syncBadge = $("axSyncBadge");
    if (syncBadge && meta) syncBadge.title = `导出待同步的修改给 ${meta.name}`;
  }

  function syncBrandFooter(brand, ov) {
    const footer = $("appVersion");
    if (!footer || !ov || !ov.startDate || !ov.endDate) return;
    const baseVer = footer.textContent.split(" · ")[0];
    const range = `${ov.startDate.replace(/-/g, ".")}–${ov.endDate.replace(/-/g, ".")}`;
    footer.textContent = brand === "compare"
      ? `${baseVer} · 公共对比区间 ${range} · 支持篇数 / 阅读量对比`
      : `${baseVer} · 数据区间 ${range}`;
  }

  let brandSwitchSeq = 0;
  async function setBrand(brand, force = false) {
    if (state.brand === brand && !force) return;
    const mySeq = ++brandSwitchSeq;
    closeTopicModal();
    closeAxPopover();
    state.brand = brand;
    const brandSeg = $("brandSeg");
    if (brandSeg) brandSeg.querySelectorAll("button[data-brand]").forEach((x) => x.classList.toggle("active", x.dataset.brand === brand));
    const isCompare = brand === "compare";
    if ($("singleView")) $("singleView").style.display = isCompare ? "none" : "";
    if ($("compareView")) $("compareView").style.display = isCompare ? "" : "none";
    if ($("cmpBrandChips")) $("cmpBrandChips").style.display = isCompare ? "inline-flex" : "none";
    if ($("metricSeg")) {
      $("metricSeg").style.display = isCompare ? "" : (BRAND_META[brand].hasReads ? "" : "none");
      $("metricSeg").querySelectorAll("button[data-metric]").forEach((x) => x.classList.toggle("active", x.dataset.metric === state.metricMode));
    }
    applyBrandChrome(brand);
    const allBtn = $("rangeSeg").querySelector('button[data-days="365"]');
    if (allBtn) allBtn.textContent = "近1年";
    const axTitle = $("articleExplorer").querySelector(".panel-title");
    if (axTitle && !isCompare) axTitle.textContent = "文章";

    if (isCompare) {
      await window.CompareView.ensureLoaded();
      if (mySeq !== brandSwitchSeq) return;
      state.overview = window.CompareView.getOverview();
      syncBrandFooter("compare", state.overview);
      state.dayMap = {};
      for (const d of state.overview.days) state.dayMap[d.date] = d;
      if (state.focusDate && !state.dayMap[state.focusDate]) state.focusDate = null;
      bindDatePicker();
      syncRangeButtons();
      refreshDashboard();
      return;
    }

    if (!BRAND_META[brand].hasReads) {
      state.metricMode = "count";
      $("metricSeg").querySelectorAll("button[data-metric]").forEach((x) => x.classList.toggle("active", x.dataset.metric === "count"));
    }
    const [ov, idx] = await Promise.all([loadBrandOverview(brand), loadBrandIndex(brand)]);
    if (mySeq !== brandSwitchSeq) return;
    state.overview = ov;
    syncBrandFooter(brand, ov);
    state.dayMap = {};
    for (const d of ov.days) state.dayMap[d.date] = d;
    state.liteIndex = idx;
    state.allArts = BRAND_CACHE[brand].allArts;
    state.artsByDate = BRAND_CACHE[brand].artsByDate || {};
    state.topicCache = {};
    ax.pendingEdits = readPendingEdits(brand);
    ax.acctCache.clear();
    ax.labelOf.clear();
    ax.readsOrder = null;
    ax.sharesOrder = null;
    ax.timeOrder = null;
    ax.lastRangeKey = null;
    ax.acctPage = 1;
    ax.acctQuery = "";
    ax.sensOnly = false;
    if ($("acctSearch")) $("acctSearch").value = "";
    ax.sortBy = "time";
    syncAxToolbar();
    if (state.focusDate && !state.dayMap[state.focusDate]) state.focusDate = null;
    if (state.customRange && (state.customRange.end < ov.startDate || state.customRange.start > ov.endDate)) {
      clearCustomRange(false);
    }
    bindDatePicker();
    syncRangeButtons();
    updateSyncBadge();
    if (chart) setTimeout(() => chart.resize(), 0);
    refreshDashboard();
    if (!state.allArts) {
      loadBrandArticles(brand).then(() => { if (state.brand === brand) renderArticleExplorer(); }).catch(() => {});
    }
  }

  if ($("brandSeg")) {
    $("brandSeg").querySelectorAll("button[data-brand]").forEach((b) => {
      b.onclick = () => { setBrand(b.dataset.brand).catch((e) => alert(e.message || "切换失败")); };
    });
  }
  if ($("brandSelectTrigger")) {
    const trig = $("brandSelectTrigger");
    const menu = $("brandSelectMenu");
    trig.onclick = (e) => {
      e.stopPropagation();
      const show = menu.style.display === "none";
      menu.style.display = show ? "block" : "none";
      trig.setAttribute("aria-expanded", show ? "true" : "false");
    };
    menu.onclick = (e) => e.stopPropagation();
    menu.querySelectorAll(".brand-option[data-brand]").forEach((opt) => {
      opt.onclick = async () => {
        const next = opt.dataset.brand;
        const prev = state.brand;
        closeBrandMenu();
        if (next === prev) return;
        trig.classList.add("is-loading");
        if ($("bsSpinner")) $("bsSpinner").style.display = "";
        try {
          await setBrand(next);
          const url = new URL(location.href);
          url.searchParams.set("brand", next);
          if (next !== "compare") url.searchParams.delete("brands");
          history.replaceState(null, "", url.pathname + "?" + url.searchParams.toString() + url.hash);
          if (next !== "compare") {
            BRAND_ORDER.filter((b) => b !== next).forEach((b, i) => setTimeout(() => requestWorkerPreload(b), 1200 * (i + 1)));
          }
        } catch (err) {
          state.brand = prev;
          const wasCmp = prev === "compare";
          if ($("singleView")) $("singleView").style.display = wasCmp ? "none" : "";
          if ($("compareView")) $("compareView").style.display = wasCmp ? "" : "none";
          if ($("cmpBrandChips")) $("cmpBrandChips").style.display = wasCmp ? "inline-flex" : "none";
          applyBrandChrome(prev);
          syncFocusUI();
          if (!wasCmp && state.overview) {
            const { curDays } = getRangeWindow();
            if (curDays.length) syncExplorerRangeLabel(state.focusDate || curDays[0].date, state.focusDate || curDays[curDays.length - 1].date);
          }
          showToast(err.message || "切换失败");
        } finally {
          trig.classList.remove("is-loading");
          if ($("bsSpinner")) $("bsSpinner").style.display = "none";
        }
      };
    });
    document.addEventListener("click", closeBrandMenu);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeBrandMenu(); });
  }

  window.YQ = {
    state, BRAND_CACHE, BRAND_META, BRAND_ORDER,
    $, fmtNum, fmtCompact, escapeHtml, acctOf,
    getRangeWindow, getActiveScopeInfo, setFocusDate, refreshDashboard,
    openTopicModal, closeTopicModal, fetchGzJson, recalcTopicFromArts,
    loadBrandArticles, loadBrandIndex, readPendingEdits, applyEditToIndex,
  };
  document.addEventListener("click", () => closeAxPopover());
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeAxPopover(); });
  updateSyncBadge();

  async function init() {
    try {
      const tStart = performance.now();
      const initBrand = state.brand === "compare" ? "kimi" : state.brand;
      requestWorkerPreload(initBrand);
      loadLiteIndex().catch(() => {});
      const ovRes = await fetch(BRAND_META[initBrand].overviewUrl);
      if (ovRes.status === 404 && initBrand !== "kimi") {
        state.brand = "kimi";
        showToast(`${BRAND_META[initBrand].name} 数据正在首批构建中，已为你打开 Kimi 看板`);
        return init();
      }
      if (!ovRes.ok) throw new Error("概览加载失败");
      state.overview = await ovRes.json();
      const runStep = (name, fn) => {
        try { fn(); } catch (e) { console.error(`[init] step "${name}" failed:`, e); }
      };
      if (document.body.dataset.page !== "compare") {
        runStep("brandChrome", () => {
          applyBrandChrome(initBrand);
          syncBrandFooter(initBrand, state.overview);
        });
      }
      for (const d of state.overview.days) state.dayMap[d.date] = d;

      chart = echarts.init($("trendChart"));
      document.addEventListener("pointermove", onPeakHintPointerMove, { passive: true });
      chart.getZr().on("click", (e) => {
        const point = [e.offsetX, e.offsetY];
        if (!chart.containPixel("grid", point)) return;
        const idx = chart.convertFromPixel({ seriesIndex: 0 }, point)[0];
        const days = getRangeWindow().curDays;
        const d = days[Math.round(idx)];
        if (d) setFocusDate(d.date);
      });

      runStep("bindDatePicker", bindDatePicker);
      runStep("bindEvents", bindEvents);
      runStep("syncRangeButtons", syncRangeButtons);
      if (document.body.dataset.page === "compare" || state.brand === "compare") {
        if (document.body.dataset.page === "compare") {
          state.rangeDays = 30;
          state.metricMode = "reads";
          $("metricSeg").querySelectorAll("button[data-metric]").forEach((x) => x.classList.toggle("active", x.dataset.metric === "reads"));
          syncRangeButtons();
        }
        await setBrand("compare", true);
      } else {
        refreshDashboard();
      }
      console.info("[perf] first paint triggered in", Math.round(performance.now() - tStart), "ms");

      try {
        let detailsRequested = false;
        const warmDetails = () => {
          if (detailsRequested || state.brand === "compare") return;
          detailsRequested = true;
          Promise.all([loadAllArticles(), loadLiteIndex()])
            .then(() => renderArticleExplorer())
            .catch(() => {});
        };
        const artEl = $("articleExplorer");
        if (artEl && "IntersectionObserver" in window) {
          const io = new IntersectionObserver((entries) => {
            if (entries.some((en) => en.isIntersecting)) { warmDetails(); io.disconnect(); }
          }, { rootMargin: "500px 0px" });
          io.observe(artEl);
        }
        setTimeout(warmDetails, 2500);
        if (document.body.dataset.page !== "compare") {
          BRAND_ORDER.filter((b) => b !== state.brand).forEach((b, i) => {
            setTimeout(() => requestWorkerPreload(b), 3500 + i * 1500);
          });
        }
      } catch (warmErr) {
        console.error("[init] warmup failed:", warmErr);
      }
    } catch (err) {
      console.error("[init] dashboard init failed:", err);
      const detail = (err && (err.message || err.name)) || String(err || "未知错误");
      const hint = IS_LOCAL ? "请确认已通过 server.py 启动本地服务。" : "请刷新页面重试；若刚更新过数据，重新输入访问密码即可恢复。";
      if (!state.overview && !chart) {
        $("trendChart").innerHTML = `<div class="empty">看板初始化失败：${escapeHtml(detail)}<br>${hint} <a href="javascript:location.reload()" style="color:#1d1d1f;text-decoration:underline">重新加载</a></div>`;
      } else {
        showToast(`部分模块初始化异常：${detail}`);
      }
    }
  }

  init();
})();
