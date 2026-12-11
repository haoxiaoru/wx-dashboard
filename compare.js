/* In-page multi-brand comparison ("横向对比"):
 * - 2~4 brand multi-select chips (default all ready brands, synced to ?brands=).
 * - Absolute volume timeline with single-pass brand legend + totals.
 * - Topics / Articles (all articles + 10万+ marker) / Accounts as independent per-brand panels
 *   (responsive grid on desktop, stacked full-width cards on mobile — no horizontal carousel).
 * - Unified "仅看敏感" toggle per category synced across brand panels.
 */
(() => {
  const YQ = window.YQ;
  if (!YQ) return;
  const { $, state, fmtNum, fmtCompact, escapeHtml } = YQ;

  const BRAND_STYLE = {
    kimi: { name: "Kimi", color: "#1d1d1f", soft: "rgba(29, 29, 31, 0.05)" },
    deepseek: { name: "DeepSeek", color: "#4d6bfe", soft: "rgba(77, 107, 254, 0.05)" },
    zhipu: { name: "智谱", color: "#0d9488", soft: "rgba(13, 148, 136, 0.05)" },
    minimax: { name: "MiniMax", color: "#e0458a", soft: "rgba(224, 69, 138, 0.05)" },
  };
  const BRAND_ORDER = ["kimi", "deepseek", "zhipu", "minimax"];
  const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
  const COL_PAGE_LIMIT = 100;
  const isMobileCmp = () => window.innerWidth <= 768;

  const CMP = {
    data: null,
    promise: null,
    artsPromise: null,
    arts: {},
    available: [],
    selected: [],
    sensTopics: false,
    sensArts: false,
    sensAccts: false,
    aggCache: new Map(),
    timelineChart: null,
    overview: null,
  };

  function brandName(b) { return (BRAND_STYLE[b] && BRAND_STYLE[b].name) || b; }
  function brandColor(b) { return (BRAND_STYLE[b] && BRAND_STYLE[b].color) || "#1d1d1f"; }
  function fmtReadsVal(v) { return v >= 100000 ? "10万+" : fmtCompact(v || 0); }

  function showCmpToast(msg) {
    let el = $("yqToast");
    if (!el) {
      el = document.createElement("div");
      el.id = "yqToast";
      el.className = "yq-toast";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(showCmpToast._t);
    showCmpToast._t = setTimeout(() => el.classList.remove("show"), 2400);
  }

  function lowerBound(arr, target) {
    let lo = 0, hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (arr[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function applyCmpEdit(brand, path, body) {
    const b = CMP.data && CMP.data[brand];
    if (!b) return;
    if (path === "/api/topic/rename") {
      for (const t of b.topics) if (t[0] === body.label) t[0] = body.newLabel;
      if (b.topicSens && Object.prototype.hasOwnProperty.call(b.topicSens, body.label)) {
        b.topicSens[body.newLabel] = b.topicSens[body.label];
        delete b.topicSens[body.label];
      }
    } else if (path === "/api/article/remove") {
      const id = body.artId;
      for (const t of b.topics) {
        const idx = t[2].indexOf(id);
        if (idx >= 0) t[2].splice(idx, 1);
      }
      if (!b.noise.includes(id)) b.noise.push(id);
    } else if (path === "/api/article/assign") {
      const id = body.artId, label = body.label;
      for (const t of b.topics) {
        const idx = t[2].indexOf(id);
        if (idx >= 0) t[2].splice(idx, 1);
      }
      b.noise = b.noise.filter((x) => x !== id);
      const target = b.topics.find((t) => t[0] === label);
      if (target && !target[2].includes(id)) target[2].push(id);
    }
    refreshDerived(b);
  }

  function refreshDerived(b) {
    b._artTopic = new Map();
    for (const [label, , artIds] of b.topics) {
      for (let k = 0; k < artIds.length; k++) b._artTopic.set(artIds[k], label);
    }
  }

  function prepareBrand(b) {
    b._d32 = Int32Array.from(b.d);
    b._s8 = Uint8Array.from(b.s);
    b._r64 = Float64Array.from(b.r || new Array(b.d.length).fill(0));
    refreshDerived(b);
  }

  function precomputeDailyTopTopics(brand) {
    const b = CMP.data[brand];
    if (!b) return;
    const dates = CMP.data.dates;
    const cMaps = dates.map(() => new Map());
    const rMaps = dates.map(() => new Map());
    for (const [label, , artIds] of b.topics) {
      if (artIds.length < 2) continue;
      for (let k = 0; k < artIds.length; k++) {
        const id = artIds[k];
        const di = b._d32[id];
        if (di < 0 || di >= cMaps.length) continue;
        const cm = cMaps[di];
        cm.set(label, (cm.get(label) || 0) + 1);
        const rd = b._r64[id] || 0;
        if (rd > 0) {
          const rm = rMaps[di];
          rm.set(label, (rm.get(label) || 0) + rd);
        }
      }
    }
    const pick = (m) => {
      let best = "", bestN = 0;
      for (const [lbl, n] of m) if (n > bestN) { best = lbl; bestN = n; }
      return [best, bestN];
    };
    b._dayTop = cMaps.map(pick);
    b._dayTopReads = rMaps.map((rm, i) => {
      const r = pick(rm);
      return r[1] > 0 ? r : b._dayTop[i];
    });
  }

  function buildOverview() {
    if (!CMP.data) return null;
    const dates = CMP.data.dates;
    const active = CMP.available.map((b) => CMP.data[b].days);
    const footer = $("appVersion");
    if (footer) {
      const baseVer = footer.textContent.split(" · ")[0];
      footer.textContent = `${baseVer} · 公共对比区间 ${CMP.data.startDate.replace(/-/g, ".")}–${CMP.data.endDate.replace(/-/g, ".")} · 支持篇数 / 阅读量对比`;
    }
    CMP.overview = {
      startDate: CMP.data.startDate,
      endDate: CMP.data.endDate,
      days: dates.map((date, i) => {
        let total = 0, sens = 0;
        for (const arr of active) { total += arr[i][0] || 0; sens += arr[i][1] || 0; }
        return { date, total, sens, nonSens: total - sens, sensRate: total ? +(sens / total * 100).toFixed(2) : 0 };
      }),
    };
    return CMP.overview;
  }

  function syncSelectionFromUrl() {
    const raw = new URLSearchParams(location.search).get("brands");
    const picked = raw ? raw.split(",").map((s) => s.trim()).filter((b) => CMP.available.includes(b)) : [];
    const uniq = [...new Set(picked)];
    CMP.selected = uniq.length >= 2
      ? BRAND_ORDER.filter((b) => uniq.includes(b))
      : CMP.available.slice(0, 4);
  }

  function syncUrl() {
    const url = new URL(location.href);
    url.searchParams.set("brands", CMP.selected.join(","));
    history.replaceState(null, "", url.pathname + "?" + url.searchParams.toString() + url.hash);
  }

  function renderBrandChips() {
    const wrap = $("cmpBrandChips");
    if (!wrap) return;
    wrap.innerHTML = BRAND_ORDER.map((b) => {
      const ready = CMP.available.includes(b);
      const on = ready && CMP.selected.includes(b);
      const color = brandColor(b);
      return `<button type="button" class="cmp-brand-chip${on ? " active" : ""}" data-brand="${b}" style="--brand-color:${color}" ${ready ? `aria-pressed="${on}"` : 'disabled title="数据首批构建中，即将上线"'}>
        <i class="cbc-dot"></i><span>${escapeHtml(brandName(b))}</span>${ready ? '<span class="cbc-check">✓</span>' : '<span class="cbc-soon">待上线</span>'}
      </button>`;
    }).join("");
    wrap.querySelectorAll("button[data-brand]:not(:disabled)").forEach((btn) => {
      btn.onclick = () => {
        const b = btn.dataset.brand;
        if (CMP.selected.includes(b)) {
          if (CMP.selected.length <= 2) {
            showCmpToast("至少保留 2 个品牌进行对比");
            return;
          }
          CMP.selected = CMP.selected.filter((x) => x !== b);
        } else {
          CMP.selected = BRAND_ORDER.filter((x) => CMP.selected.includes(x) || x === b);
        }
        syncUrl();
        renderBrandChips();
        render();
      };
    });
  }

  function ensureBrandArticles() {
    if (CMP.artsPromise) return CMP.artsPromise;
    CMP.artsPromise = Promise.all(CMP.available.map((b) => YQ.loadBrandArticles(b).then((arts) => {
      CMP.arts[b] = arts || [];
    }).catch(() => { CMP.arts[b] = []; }))).then(() => {
      if (state.brand === "compare") {
        const agg = getAggregation();
        if (agg) { renderArticles(agg); renderAccounts(agg); }
      }
    });
    return CMP.artsPromise;
  }

  function ensureLoaded(force = false) {
    if (CMP.data && !force) {
      ensureBrandArticles();
      return Promise.resolve(CMP.data);
    }
    if (CMP.promise && !force) return CMP.promise;
    CMP.promise = YQ.fetchGzJson("data/compare_index.json.gz").then((data) => {
      CMP.data = data;
      CMP.available = Array.isArray(data.availableBrands) && data.availableBrands.length
        ? BRAND_ORDER.filter((b) => data.availableBrands.includes(b) && data[b])
        : BRAND_ORDER.filter((b) => data[b]);
      for (const brand of CMP.available) {
        prepareBrand(data[brand]);
        for (const ed of YQ.readPendingEdits(brand)) applyCmpEdit(brand, ed.path, ed.body);
        precomputeDailyTopTopics(brand);
      }
      syncSelectionFromUrl();
      renderBrandChips();
      buildOverview();
      CMP.aggCache.clear();
      ensureBrandArticles();
      return data;
    }).catch((e) => { CMP.promise = null; throw e; });
    return CMP.promise;
  }

  function aggregateBrand(brand, sIdx, eIdx) {
    const b = CMP.data[brand];
    const dArr = b._d32, sArr = b._s8, rArr = b._r64;
    const sensMap = b.topicSens || {};
    const topics = [];

    for (let ti = 0; ti < b.topics.length; ti++) {
      const label = b.topics[ti][0], artIds = b.topics[ti][2];
      let count = 0, sens = 0, reads = 0, sensReads = 0;
      const ids = [];
      for (let k = 0; k < artIds.length; k++) {
        const id = artIds[k];
        const di = dArr[id];
        if (di < sIdx || di > eIdx) continue;
        ids.push(id);
        count++;
        const rd = rArr[id] || 0;
        reads += rd;
        if (sArr[id] === 1) { sens++; sensReads += rd; }
      }
      if (!count) continue;
      const rate = (sens / count) * 100;
      topics.push({
        title: label, brand, count, sens, reads, sensReads,
        isSens: Object.prototype.hasOwnProperty.call(sensMap, label) ? !!sensMap[label] : rate >= 20,
        sensRate: rate,
        readsSensRate: reads ? (sensReads / reads) * 100 : 0,
        artIds: ids,
      });
    }

    let otherCount = 0, otherSens = 0, otherReads = 0, otherSensReads = 0;
    const otherIds = [];
    for (const id of b.noise || []) {
      const di = dArr[id];
      if (di < sIdx || di > eIdx) continue;
      const rd = rArr[id] || 0;
      otherIds.push(id);
      otherCount++;
      otherReads += rd;
      if (sArr[id] === 1) { otherSens++; otherSensReads += rd; }
    }
    if (otherCount > 0) {
      topics.push({
        title: "其他 / 未分类", brand, count: otherCount, sens: otherSens, reads: otherReads, sensReads: otherSensReads,
        isSens: false, isOther: true, sensRate: (otherSens / otherCount) * 100,
        readsSensRate: otherReads ? (otherSensReads / otherReads) * 100 : 0, artIds: otherIds,
      });
    }

    const daySlice = b.days.slice(sIdx, eIdx + 1);
    let total = 0, totalSens = 0, totalReads = 0, totalSensReads = 0;
    for (const d of daySlice) {
      total += d[0] || 0;
      totalSens += d[1] || 0;
      totalReads += d[3] || 0;
      totalSensReads += d[4] || 0;
    }

    return {
      total, totalSens, totalReads, totalSensReads, topics, daySlice,
      topTopics: b._dayTop.slice(sIdx, eIdx + 1),
      topTopicsReads: (b._dayTopReads || b._dayTop).slice(sIdx, eIdx + 1),
    };
  }

  function getAggregation() {
    const { curDays } = YQ.getRangeWindow();
    const focusInfo = state.focusDate ? state.dayMap[state.focusDate] : null;
    const viewDays = focusInfo ? [focusInfo] : curDays;
    if (!viewDays.length || !CMP.data) return null;
    const sDate = viewDays[0].date, eDate = viewDays[viewDays.length - 1].date;
    const key = `${sDate}_${eDate}`;
    let agg = CMP.aggCache.get(key);
    if (agg) return agg;
    const dates = CMP.data.dates;
    const sIdx = lowerBound(dates, sDate), eIdx = lowerBound(dates, eDate);
    agg = { sDate, eDate, isSingleDay: sDate === eDate, dates: dates.slice(sIdx, eIdx + 1), brands: {} };
    for (const b of CMP.available) {
      agg.brands[b] = aggregateBrand(b, sIdx, eIdx);
      agg[b] = agg.brands[b];
    }
    if (CMP.aggCache.size > 32) CMP.aggCache.delete(CMP.aggCache.keys().next().value);
    CMP.aggCache.set(key, agg);
    return agg;
  }

  let peakHintTimer = null;
  let peakHintShown = false;

  function clearPeakHint(hideTip = true) {
    if (peakHintTimer) { clearTimeout(peakHintTimer); peakHintTimer = null; }
    if (peakHintShown && CMP.timelineChart) {
      peakHintShown = false;
      if (hideTip) CMP.timelineChart.dispatchAction({ type: "hideTip" });
    }
  }

  function isTopicModalOpen() {
    const m = $("topicModal");
    return !!(m && m.style.display !== "none");
  }

  function onPeakHintPointerMove(e) {
    if (!e || (!peakHintTimer && !peakHintShown)) return;
    if (isTopicModalOpen()) { clearPeakHint(true); return; }
    const chartEl = $("cmpTimelineChart");
    const overChart = !!(chartEl && e.target && chartEl.contains(e.target));
    if (!overChart) return;
    clearPeakHint(false);
  }

  function schedulePeakHint(rawSeriesMap) {
    clearPeakHint(true);
    if (isMobileCmp()) return;
    const eligible = !isTopicModalOpen() && !state.customRange && [7, 30, 365].includes(Number(state.rangeDays)) && !state.focusDate;
    const keys = Object.keys(rawSeriesMap);
    if (!eligible || !keys.length) return;
    const first = rawSeriesMap[keys[0]];
    let peakIdx = -1, peakVal = -1;
    for (let i = 0; i < first.length; i++) {
      let sum = 0;
      for (const k of keys) sum += rawSeriesMap[k][i] || 0;
      if (sum > peakVal) { peakVal = sum; peakIdx = i; }
    }
    if (peakIdx < 0 || peakVal <= 0) return;
    peakHintTimer = setTimeout(() => {
      peakHintTimer = null;
      if (!CMP.timelineChart || isTopicModalOpen() || state.brand !== "compare" || state.focusDate || state.customRange || ![7, 30, 365].includes(Number(state.rangeDays))) return;
      CMP.timelineChart.dispatchAction({ type: "showTip", seriesIndex: 0, dataIndex: peakIdx });
      peakHintShown = true;
    }, 160);
  }

  function renderTimeline(agg) {
    const el = $("cmpTimelineChart");
    if (!CMP.timelineChart) {
      CMP.timelineChart = echarts.init(el);
      CMP.timelineChart.getZr().on("click", (e) => {
        const pt = [e.offsetX, e.offsetY];
        const chart = CMP.timelineChart;
        if (!chart.containPixel("grid", pt)) return;
        const idx = chart.convertFromPixel({ seriesIndex: 0 }, pt)[0];
        if (idx === null || idx === undefined || Number.isNaN(idx)) return;
        const curAgg = getAggregation();
        const d = curAgg && curAgg.dates[Math.round(idx)];
        if (d) YQ.setFocusDate(d);
      });
    }
    const byCount = state.metricMode !== "reads";
    const n = agg.dates.length;
    const labels = agg.dates.map((d) => d.slice(5));
    const selIdx = state.focusDate ? agg.dates.indexOf(state.focusDate) : -1;
    const hasFocus = !!state.focusDate;
    const isMobile = isMobileCmp();
    const tickInterval = isMobile
      ? (n <= 7 ? 0 : Math.ceil(n / 5) - 1)
      : (n > 240 ? 30 : n > 120 ? 14 : n > 60 ? 6 : n > 14 ? 1 : 0);
    const active = CMP.selected.filter((b) => agg.brands[b]);

    const rawMap = {}, topMap = {};
    for (const b of active) {
      const ba = agg.brands[b];
      rawMap[b] = ba.daySlice.map((d) => (byCount ? d[0] : d[3]) || 0);
      topMap[b] = byCount ? ba.topTopics : ba.topTopicsReads;
    }

    const hintEl = $("cmpTimelineHint");
    if (hintEl) hintEl.textContent = byCount ? "每日发文篇数 · 点击任意日期下钻单日" : "每日总阅读量 · 点击任意日期下钻单日";
    const ranked = active.slice().sort((a, b) => {
      const va = byCount ? (agg.brands[a].total || 0) : (agg.brands[a].totalReads || 0);
      const vb = byCount ? (agg.brands[b].total || 0) : (agg.brands[b].totalReads || 0);
      return vb - va;
    });
    $("cmpTimelineSub").innerHTML = ranked.map((b) => {
      const ba = agg.brands[b];
      const val = byCount ? `${fmtNum(ba.total)} 篇` : fmtCompact(ba.totalReads);
      return `<span class="cv-item"><i class="cv-dot" style="background:${brandColor(b)}"></i><span>${escapeHtml(brandName(b))}</span><b>${val}</b></span>`;
    }).join('<span class="cv-sep">｜</span>');

    CMP.timelineChart.setOption({
      animation: false,
      grid: isMobile ? { left: 46, right: 12, top: 22, bottom: n > 30 ? 48 : 24 } : { left: 64, right: 28, top: 26, bottom: n > 30 ? 56 : 30 },
      tooltip: {
        trigger: "axis",
        triggerOn: isMobile ? "click" : "mousemove|click",
        confine: true,
        axisPointer: { type: "line", lineStyle: { color: "#c7c7cc", type: "dashed" } },
        backgroundColor: "rgba(255,255,255,0.97)",
        borderColor: "#e5e5ea",
        extraCssText: "z-index:50;white-space:normal;max-width:340px;box-shadow:0 8px 24px rgba(0,0,0,0.10);border-radius:12px;padding:10px 12px;",
        textStyle: { color: "#1d1d1f", fontSize: 12 },
        formatter: (params) => {
          if (!params || !params.length) return "";
          const i = params[0].dataIndex;
          const dt = agg.dates[i];
          const wd = WEEKDAYS[new Date(dt + "T00:00:00").getDay()];
          const entries = active.map((b) => ({
            name: brandName(b), color: brandColor(b),
            raw: rawMap[b][i] || 0,
            top: topMap[b][i] || ["", 0],
          })).sort((a, b) => b.raw - a.raw);
          let html = `<div style="font-weight:700;margin-bottom:6px">${dt} · 周${wd}</div>`;
          entries.forEach((en, idx) => {
            const valText = byCount ? `${fmtNum(en.raw)} 篇` : `${fmtNum(en.raw)} 阅读`;
            html += `<div style="display:flex;align-items:center;gap:8px;${idx > 0 ? "margin-top:6px;" : ""}"><i style="width:8px;height:8px;border-radius:50%;background:${en.color};flex-shrink:0"></i><span>${escapeHtml(en.name)}</span><b style="margin-left:auto;padding-left:18px">${valText}</b></div>`;
            if (en.top[0]) {
              const topVal = byCount ? `${fmtNum(en.top[1])}篇` : `${fmtCompact(en.top[1])}阅读`;
              html += `<div style="color:#86868b;font-size:11px;max-width:310px;line-height:1.4;margin-top:2px">↳ ${escapeHtml(en.top[0])}（${topVal}）</div>`;
            }
          });
          return html;
        },
      },
      xAxis: {
        type: "category",
        boundaryGap: false,
        data: labels,
        axisTick: { show: false },
        axisLine: { lineStyle: { color: "#e5e5ea" } },
        axisLabel: { color: "#86868b", fontSize: 11, interval: tickInterval },
      },
      yAxis: {
        type: "value",
        min: 0,
        max: isMobile ? undefined : (v) => Math.max(10, Math.ceil(v.max * 1.12)),
        splitNumber: isMobile ? 3 : 5,
        splitLine: { lineStyle: { color: "#f2f2f7" } },
        axisLabel: {
          color: "#86868b", fontSize: isMobile ? 10.5 : 11, margin: isMobile ? 6 : 8,
          formatter: (v) => (isMobile && v >= 10000 && v % 10000 === 0 ? `${v / 10000}万` : fmtCompact(v)),
        },
      },
      dataZoom: n > 30
        ? [{ type: "slider", height: 16, bottom: 8, borderColor: "#e5e5ea", fillerColor: "rgba(58,58,60,0.08)" }]
        : undefined,
      series: active.map((b, bi) => ({
        name: brandName(b),
        type: "line",
        data: rawMap[b],
        smooth: 0.25,
        showSymbol: n <= 45,
        symbol: "circle",
        symbolSize: bi === 0 ? 5 : 4.5,
        lineStyle: { color: brandColor(b), width: bi === 0 ? 2.2 : 2 },
        itemStyle: { color: brandColor(b) },
        areaStyle: bi === 0 ? { color: (BRAND_STYLE[b] && BRAND_STYLE[b].soft) || "rgba(29,29,31,0.05)" } : undefined,
        markArea: bi === 0 && hasFocus && selIdx >= 0 ? {
          silent: true,
          itemStyle: { color: "rgba(29, 29, 31, 0.06)" },
          data: [[{ xAxis: selIdx }, { xAxis: selIdx }]],
        } : undefined,
        z: active.length - bi + 1,
      })),
    }, true);
    schedulePeakHint(rawMap);
    setTimeout(() => CMP.timelineChart && CMP.timelineChart.resize(), 0);
  }

  /* ===== Independent per-brand cards in horizontal snap tracks (desktop + mobile) ===== */
  const isStackedCmp = () => window.innerWidth <= 768;
  const TRACKS = [
    { id: "cmpTopicsGroup", progWrap: "cmpTopicsProgWrap", prog: "cmpTopicsProg" },
    { id: "cmpArtsGroup", progWrap: "cmpArtsProgWrap", prog: "cmpArtsProg" },
    { id: "cmpAcctGroup", progWrap: "cmpAcctProgWrap", prog: "cmpAcctProg" },
  ];

  function updateTrackNav(t) {
    const track = $(t.id);
    if (!track || !track.parentElement) return;
    const wrap = track.parentElement;
    const canScroll = window.innerWidth > 768 && track.scrollWidth > track.clientWidth + 6;
    const atStart = track.scrollLeft <= 4;
    const atEnd = track.scrollLeft + track.clientWidth >= track.scrollWidth - 6;
    track.classList.toggle("can-scroll", canScroll && !atEnd);
    const prev = wrap.querySelector(".cmp-track-nav.prev");
    const next = wrap.querySelector(".cmp-track-nav.next");
    if (prev) prev.style.display = canScroll && !atStart ? "inline-flex" : "none";
    if (next) next.style.display = canScroll && !atEnd ? "inline-flex" : "none";
    const pw = $(t.progWrap), pf = $(t.prog);
    if (pw && pf) {
      pw.style.display = canScroll ? "block" : "none";
      if (canScroll) {
        const ratio = Math.min(1, track.clientWidth / track.scrollWidth);
        pf.style.width = `${(ratio * 100).toFixed(2)}%`;
        pf.style.transform = `translateX(${((track.scrollLeft / Math.max(1, track.clientWidth)) * 100).toFixed(2)}%)`;
      }
    }
  }

  function syncMobileTabsActive(track) {
    const wrap = track.parentElement;
    const bar = wrap && wrap.querySelector(".cmp-mobile-tabs");
    if (!bar) return;
    const cards = [...track.querySelectorAll(".cmp-brand-panel")];
    if (!cards.length) return;
    let bestIdx = 0, bestDist = Infinity;
    for (let i = 0; i < cards.length; i++) {
      const d = Math.abs(cards[i].offsetLeft - track.offsetLeft - track.scrollLeft);
      if (d < bestDist) { bestDist = d; bestIdx = i; }
    }
    const cur = cards[bestIdx].dataset.brand;
    bar.querySelectorAll(".cmp-mtab").forEach((b) => b.classList.toggle("active", b.dataset.brand === cur));
  }

  function setupMobileTabs(track) {
    const wrap = track.parentElement;
    if (!wrap) return;
    let bar = wrap.querySelector(".cmp-mobile-tabs");
    if (!isStackedCmp()) {
      if (bar) bar.remove();
      return;
    }
    const brands = [...track.querySelectorAll(".cmp-brand-panel")].map((p) => p.dataset.brand);
    const sig = brands.join(",");
    if (!bar) {
      bar = document.createElement("div");
      bar.className = "cmp-mobile-tabs";
      wrap.insertBefore(bar, track);
    }
    if (bar.dataset.sig !== sig) {
      bar.dataset.sig = sig;
      bar.innerHTML = brands.map((b) => `<button type="button" class="cmp-mtab" data-brand="${b}" style="--brand-color:${brandColor(b)}"><i></i>${escapeHtml(brandName(b))}</button>`).join("") + '<span class="cmp-mtab-hint">左右滑动切换</span>';
    }
    syncMobileTabsActive(track);
  }

  function refreshAllTracks() {
    requestAnimationFrame(() => {
      TRACKS.forEach(updateTrackNav);
      document.querySelectorAll("#compareView .cmp-group").forEach(setupMobileTabs);
    });
  }
  const STACKED_INITIAL = 10;
  const DESKTOP_FIRST = { topics: 24, arts: 50, accts: 50 };
  const DESKTOP_BATCH = 50;
  const PANEL_LISTS = { topics: {}, arts: {}, accts: {} };
  let cmpEventsBound = false;

  function sensBtnHtml(cat, on, title) {
    return `<button type="button" class="rt-sens-filter sens-toggle-btn cmp-sens-btn${on ? " active" : ""}" data-cat="${cat}" aria-pressed="${on ? "true" : "false"}" title="${escapeHtml(title)}"><span class="rsf-check" aria-hidden="true"><svg viewBox="0 0 10 10"><path d="M2 5.2L4.2 7.2L8 3"/></svg></span><span>仅看敏感</span></button>`;
  }

  function brandPanelShell({ cat, brand, title, sensOnly, sensTitle, metaText, bodyHtml, bodyClass }) {
    const bName = brandName(brand);
    const color = brandColor(brand);
    return `
    <section class="panel cmp-panel cmp-brand-panel cmp-${cat}-panel" data-brand="${brand}" data-cat="${cat}" style="--brand-color:${color}">
      <div class="panel-head cmp-brand-head">
        <div class="panel-title-wrap">
          <h2 class="panel-title">${escapeHtml(title)}</h2>
          <span class="cmp-panel-brand"><i></i>${escapeHtml(bName)}</span>
          <span class="scope-chip cmp-scope-chip"></span>
          ${sensBtnHtml(cat, sensOnly, sensTitle)}
        </div>
        <span class="panel-sub cmp-panel-meta">${metaText}</span>
      </div>
      <div class="${bodyClass}" id="cmpBody_${cat}_${brand}" data-brand="${brand}" data-cat="${cat}">${bodyHtml}</div>
      <div class="cmp-panel-foot" id="cmpFoot_${cat}_${brand}" style="display:none"></div>
    </section>`;
  }

  function syncStackedFooter(cat, brand, unit) {
    const foot = $(`cmpFoot_${cat}_${brand}`);
    const rec = PANEL_LISTS[cat][brand];
    if (!foot || !rec) return;
    const total = rec.items.length;
    if (!isStackedCmp() || total <= STACKED_INITIAL) {
      foot.style.display = "none";
      return;
    }
    foot.style.display = "block";
    if (!rec.expanded) {
      foot.innerHTML = `<button type="button" class="topic-more-btn cmp-more-btn" data-act="more" data-cat="${cat}" data-brand="${brand}">展开更多（还有 ${fmtNum(total - STACKED_INITIAL)} ${unit}）</button>`;
    } else {
      foot.innerHTML = `<button type="button" class="topic-more-btn cmp-more-btn" data-act="collapse" data-cat="${cat}" data-brand="${brand}">收起</button>`;
    }
  }

  function renderListItems(cat, brand) {
    const rec = PANEL_LISTS[cat][brand];
    const body = $(`cmpBody_${cat}_${brand}`);
    if (!rec || !body) return;
    const limit = isStackedCmp()
      ? (rec.expanded ? COL_PAGE_LIMIT : STACKED_INITIAL)
      : (rec.rendered || DESKTOP_FIRST[cat]);
    const end = Math.min(rec.items.length, limit);
    rec.rendered = end;
    body.innerHTML = rec.rowHtml(0, end);
    syncStackedFooter(cat, brand, rec.unit);
  }

  function appendDesktopBatch(cat, brand) {
    if (isStackedCmp()) return;
    const rec = PANEL_LISTS[cat][brand];
    const body = $(`cmpBody_${cat}_${brand}`);
    if (!rec || !body || rec.rendered >= rec.items.length) return;
    const start = rec.rendered;
    const end = Math.min(rec.items.length, start + DESKTOP_BATCH);
    body.insertAdjacentHTML("beforeend", rec.rowHtml(start, end));
    rec.rendered = end;
  }

  /* ===== Topics panels ===== */
  function topicHeat(t, sensOnly, byCount) {
    if (!t) return 0;
    if (sensOnly) return byCount ? (t.sens || 0) : (t.sensReads || 0);
    return byCount ? (t.count || 0) : (t.reads || 0);
  }

  function heatLabel(val, sensOnly, byCount) {
    if (sensOnly) return byCount ? `${fmtNum(val)}<small>敏感</small>` : `${fmtCompact(val)}<small>敏感阅读</small>`;
    return byCount ? `${fmtNum(val)}<small>篇</small>` : `${fmtCompact(val)}<small>阅读</small>`;
  }

  function topicRowHtml(t, idx, maxVal, sensOnly, byCount) {
    const heat = topicHeat(t, sensOnly, byCount);
    const pct = maxVal > 0 && heat > 0 ? Math.max(2, (heat / maxVal) * 100) : 0;
    const isOther = !!t.isOther;
    const isSensTopic = !isOther && !!t.isSens;
    const tip = `${t.title}｜共 ${fmtNum(t.count)} 篇 · 阅读 ${fmtNum(t.reads || 0)}｜敏感 ${fmtNum(t.sens)} 篇 · 敏感阅读 ${fmtNum(t.sensReads || 0)}`;
    return `
    <div class="rt-row${isOther ? " is-other" : (isSensTopic ? " is-sens-topic" : "")}" data-tidx="${idx}">
      <div class="rt-left">
        <div class="rt-title-line">
          <span class="rt-rank">${isOther ? "···" : idx + 1}</span>
          <span class="rt-title" title="${escapeHtml(tip)}">${escapeHtml(t.title)}</span>
        </div>
        <div class="rt-bar-track"><div class="rt-bar-fill" style="width:${pct.toFixed(1)}%"></div></div>
      </div>
      <div class="rt-right">
        <span class="rt-count${heat === 0 ? " is-zero" : ""}">${heatLabel(heat, sensOnly, byCount)}</span>
      </div>
    </div>`;
  }

  function renderTop10(agg) {
    const sensOnly = CMP.sensTopics;
    const byCount = state.metricMode !== "reads";
    const group = $("cmpTopicsGroup");
    if (!group) return;
    const filterFn = (t) => {
      if (sensOnly) return !t.isOther && t.isSens && (byCount ? t.sens > 0 : t.sensReads > 0);
      if (t.isOther) return byCount ? t.count > 0 : t.reads >= 1000;
      return byCount ? t.count > 0 : t.reads >= 1000;
    };
    const active = CMP.selected.filter((b) => agg.brands[b]);
    group.dataset.count = String(active.length);
    PANEL_LISTS.topics = {};
    group.innerHTML = active.map((b) => {
      const real = [], others = [];
      for (const t of agg.brands[b].topics.filter(filterFn)) {
        if (t.isOther) others.push(t);
        else real.push(t);
      }
      real.sort((x, y) => (topicHeat(y, sensOnly, byCount) - topicHeat(x, sensOnly, byCount)) || (y.count - x.count) || (x.title < y.title ? -1 : 1));
      const shown = sensOnly ? real : real.concat(others);
      const maxVal = shown.reduce((m, t) => Math.max(m, t.isOther ? 0 : topicHeat(t, sensOnly, byCount)), 0);
      PANEL_LISTS.topics[b] = {
        items: shown, maxVal, sensOnly, byCount, rendered: 0, expanded: false, unit: "个",
        rowHtml: (s, e) => {
          let h = "";
          for (let i = s; i < e; i++) h += topicRowHtml(shown[i], i, maxVal, sensOnly, byCount);
          return h;
        },
      };
      const bodyHtml = !shown.length
        ? `<div class="cmp-100k-empty">${sensOnly ? "当前区间暂无敏感话题" : "当前区间暂无匹配话题"}</div>`
        : "";
      return brandPanelShell({
        cat: "topics", brand: b, title: "话题", sensOnly,
        sensTitle: "只看敏感话题，再次点击显示全部话题",
        metaText: `共 ${fmtNum(real.length)} 个`,
        bodyHtml, bodyClass: "topics-scroll cmp-panel-scroll",
      });
    }).join("");
    for (const b of active) if (PANEL_LISTS.topics[b].items.length) renderListItems("topics", b);
    syncCompareFocusBadge();
    refreshAllTracks();
  }

  /* ===== Shared helpers for full articles & accounts ===== */
  function artsInRange(brand, sDate, eDate, sensOnly) {
    const arts = CMP.arts[brand] || [];
    const out = [];
    for (let i = 0; i < arts.length; i++) {
      const a = arts[i];
      if (a.date < sDate || a.date > eDate) continue;
      if (sensOnly && a.sent !== "敏感") continue;
      out.push(a);
    }
    return out;
  }

  function openCmpAccountModal(brand, acctName) {
    const agg = getAggregation();
    if (!agg || !acctName) return;
    const all = artsInRange(brand, agg.sDate, agg.eDate, false);
    const list = all.filter((a) => (a._acct || YQ.acctOf(a)) === acctName);
    if (!list.length) return;
    const pseudo = {
      title: acctName,
      brand,
      isAccountModal: true,
      arts: list.slice(),
      artIds: list.map((a) => a.id),
      isSens: false,
      isOther: false,
    };
    if (YQ.recalcTopicFromArts) YQ.recalcTopicFromArts(pseudo);
    YQ.openTopicModal(pseudo, `${agg.sDate} ~ ${agg.eDate}`);
  }

  function openCmpTopicByLabel(brand, label) {
    const agg = getAggregation();
    if (!agg || !label) return;
    const t = ((agg.brands[brand] && agg.brands[brand].topics) || []).find((x) => x.title === label);
    if (t) YQ.openTopicModal(t, `${agg.sDate} ~ ${agg.eDate}`);
  }

  /* ===== Articles columns (all articles, with 10万+ marker) ===== */
  function artRowHtml(a, b, brand) {
    const topicLabel = b._artTopic ? (b._artTopic.get(a.id) || "") : "";
    const acctName = a._acct || YQ.acctOf(a);
    const dtLabel = a._dt || (a.date + (a.t ? " " + a.t : ""));
    return `
    <div class="cmp-100k-item">
      <a class="cmp-100k-title" href="${escapeHtml(a.url || "#")}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(a.title)}">${escapeHtml(a.title)}</a>
      <div class="cmp-100k-meta">
        <span>${escapeHtml(dtLabel)}</span>
        <span class="sep">·</span>
        <button type="button" class="cmp-art-acct-link" data-brand="${brand}" data-acct="${escapeHtml(acctName)}" title="查看该公众号的文章">${escapeHtml(acctName)}</button>
        <span class="sep">·</span>
        <span>阅读 ${fmtReadsVal(a.reads)}</span>
        ${a.shares > 0 ? `<span class="sep">·</span><span>分享 ${fmtCompact(a.shares)}</span>` : ""}
      </div>
      ${topicLabel && topicLabel !== "其他 / 未分类" ? `<button type="button" class="cmp-100k-topic" data-brand="${brand}" data-label="${escapeHtml(topicLabel)}" title="查看该话题的文章明细">${escapeHtml(topicLabel)}</button>` : ""}
    </div>`;
  }

  function renderArticles(agg) {
    const sensOnly = CMP.sensArts;
    const byCount = state.metricMode !== "reads";
    const group = $("cmpArtsGroup");
    if (!group) return;
    const active = CMP.selected.filter((b) => agg.brands[b]);
    group.dataset.count = String(active.length);
    PANEL_LISTS.arts = {};
    group.innerHTML = active.map((b) => {
      const list = artsInRange(b, agg.sDate, agg.eDate, sensOnly).sort((x, y) => (x._dt < y._dt ? 1 : x._dt > y._dt ? -1 : ((y.reads || 0) - (x.reads || 0))));
      const hot100k = list.filter((a) => (a.reads || 0) >= 100000).length;
      const ready = !!CMP.arts[b];
      if (ready) {
        PANEL_LISTS.arts[b] = {
          items: list, rendered: 0, expanded: false, unit: "篇",
          rowHtml: (s, e) => {
            let h = "";
            for (let i = s; i < e; i++) h += artRowHtml(list[i], CMP.data[b], b);
            return h;
          },
        };
      }
      const metaText = !ready ? "" : (byCount ? `10万+ ${fmtNum(hot100k)} 篇` : `共 ${fmtNum(list.length)} 篇，10万+ ${fmtNum(hot100k)} 篇`);
      const bodyHtml = !ready
        ? '<div class="cmp-100k-empty">加载文章中…</div>'
        : (!list.length
          ? `<div class="cmp-100k-empty">${sensOnly ? "当前区间暂无敏感文章" : "当前区间暂无文章"}</div>`
          : "");
      return brandPanelShell({
        cat: "arts", brand: b, title: "文章", sensOnly,
        sensTitle: "只看敏感文章，再次点击显示全部文章",
        metaText, bodyHtml, bodyClass: "cmp-100k-list cmp-panel-scroll",
      });
    }).join("");
    for (const b of active) if (PANEL_LISTS.arts[b] && PANEL_LISTS.arts[b].items.length) renderListItems("arts", b);
    syncCompareFocusBadge();
    refreshAllTracks();
  }

  /* ===== Accounts panels ===== */
  function acctRowHtml(rec, rank, maxVal, byCount, sensOnly) {
    const val = sensOnly ? (byCount ? rec.sens : rec.sensReads) : (byCount ? rec.count : rec.reads);
    const pct = maxVal > 0 ? Math.max(2, (val / maxVal) * 100) : 0;
    const avg = rec.count ? Math.round(rec.reads / rec.count) : 0;
    const mainVal = byCount ? `${fmtNum(val)}<small>篇</small>` : `${fmtCompact(val)}<small>阅读</small>`;
    return `
    <div class="cmp-acct-row" data-acct="${escapeHtml(rec.name)}">
      <div class="cmp-acct-top">
        <span class="cmp-acct-rank">${rank}</span>
        <span class="cmp-acct-name" title="${escapeHtml(rec.name)}">${escapeHtml(rec.name)}</span>
        <span class="cmp-acct-reads">${mainVal}</span>
      </div>
      <div class="cmp-acct-sub">
        <span>${fmtNum(rec.count)} 篇 · 篇均 ${fmtCompact(avg)}</span>${sensOnly ? `<span>·</span><span class="is-sens">敏感 ${fmtNum(rec.sens)} 篇</span>` : ""}
      </div>
      <div class="cmp-acct-bar"><div class="cmp-acct-bar-fill" style="width:${pct.toFixed(1)}%"></div></div>
    </div>`;
  }

  function renderAccounts(agg) {
    const sensOnly = CMP.sensAccts;
    const byCount = state.metricMode !== "reads";
    const group = $("cmpAcctGroup");
    if (!group) return;
    const active = CMP.selected.filter((b) => agg.brands[b]);
    group.dataset.count = String(active.length);
    PANEL_LISTS.accts = {};
    group.innerHTML = active.map((b) => {
      const ready = !!CMP.arts[b];
      let recs = [];
      if (ready) {
        const all = artsInRange(b, agg.sDate, agg.eDate, false);
        const map = new Map();
        for (const a of all) {
          const name = a._acct || YQ.acctOf(a);
          let rec = map.get(name);
          if (!rec) { rec = { name, count: 0, reads: 0, sens: 0, sensReads: 0 }; map.set(name, rec); }
          rec.count++;
          rec.reads += a.reads || 0;
          if (a.sent === "敏感") { rec.sens++; rec.sensReads += a.reads || 0; }
        }
        recs = [...map.values()].filter((r) => !sensOnly || r.sens > 0);
        recs.sort((x, y) => {
          const vx = sensOnly ? (byCount ? x.sens : x.sensReads) : (byCount ? x.count : x.reads);
          const vy = sensOnly ? (byCount ? y.sens : y.sensReads) : (byCount ? y.count : y.reads);
          return (vy - vx) || (y.reads - x.reads) || (y.count - x.count);
        });
        const maxVal = recs.length ? (sensOnly ? (byCount ? recs[0].sens : recs[0].sensReads) : (byCount ? recs[0].count : recs[0].reads)) : 0;
        PANEL_LISTS.accts[b] = {
          items: recs, rendered: 0, expanded: false, unit: "个",
          rowHtml: (s, e) => {
            let h = "";
            for (let i = s; i < e; i++) h += acctRowHtml(recs[i], i + 1, maxVal, byCount, sensOnly);
            return h;
          },
        };
      }
      const bodyHtml = !ready
        ? '<div class="cmp-100k-empty">加载公众号中…</div>'
        : (!recs.length
          ? `<div class="cmp-100k-empty">${sensOnly ? "当前区间暂无有敏感文章的公众号" : "当前区间暂无公众号"}</div>`
          : "");
      return brandPanelShell({
        cat: "accts", brand: b, title: "公众号", sensOnly,
        sensTitle: "只看有敏感文章的公众号，再次点击显示全部",
        metaText: ready ? `共 ${fmtNum(recs.length)} 个` : "",
        bodyHtml, bodyClass: "cmp-acct-list cmp-panel-scroll",
      });
    }).join("");
    for (const b of active) if (PANEL_LISTS.accts[b] && PANEL_LISTS.accts[b].items.length) renderListItems("accts", b);
    syncCompareFocusBadge();
    refreshAllTracks();
  }

  function syncCompareFocusBadge() {
    const info = YQ.getActiveScopeInfo ? YQ.getActiveScopeInfo() : null;
    const tl = $("cmpTimelineFocusBadge");
    if (tl) {
      tl.textContent = info ? info.chipText : "";
      tl.style.display = info ? "inline-flex" : "none";
    }
    document.querySelectorAll("#compareView .cmp-scope-chip").forEach((el) => {
      el.textContent = info ? info.chipText : "";
      el.classList.toggle("is-day", !!(info && info.isDay));
    });
    document.body.classList.toggle("cmp-has-focus", !!state.focusDate);
  }

  function bindControls() {
    document.addEventListener("pointermove", onPeakHintPointerMove, { passive: true });
    if (cmpEventsBound) return;
    cmpEventsBound = true;
    const root = $("compareView");
    if (!root) return;

    root.addEventListener("click", (e) => {
      const mtab = e.target.closest(".cmp-mtab[data-brand]");
      if (mtab) {
        const wrap = mtab.closest(".cmp-track-wrap");
        const track = wrap && wrap.querySelector(".cmp-group");
        const card = track && track.querySelector(`.cmp-brand-panel[data-brand="${mtab.dataset.brand}"]`);
        if (track && card) track.scrollTo({ left: card.offsetLeft - track.offsetLeft, behavior: "smooth" });
        return;
      }
      const navBtn = e.target.closest(".cmp-track-nav[data-target]");
      if (navBtn) {
        const track = $(navBtn.dataset.target);
        if (track) {
          const card = track.querySelector(".cmp-brand-panel");
          const step = card ? card.offsetWidth + 20 : track.clientWidth * 0.8;
          track.scrollBy({ left: navBtn.classList.contains("next") ? step : -step, behavior: "smooth" });
        }
        return;
      }
      const sensBtn = e.target.closest(".cmp-sens-btn[data-cat]");
      if (sensBtn) {
        const cat = sensBtn.dataset.cat;
        const agg = getAggregation();
        if (!agg) return;
        if (cat === "topics") { CMP.sensTopics = !CMP.sensTopics; renderTop10(agg); }
        else if (cat === "arts") { CMP.sensArts = !CMP.sensArts; renderArticles(agg); }
        else if (cat === "accts") { CMP.sensAccts = !CMP.sensAccts; renderAccounts(agg); }
        return;
      }
      const moreBtn = e.target.closest(".cmp-more-btn[data-act]");
      if (moreBtn) {
        const { cat, brand, act } = moreBtn.dataset;
        const rec = PANEL_LISTS[cat] && PANEL_LISTS[cat][brand];
        if (!rec) return;
        rec.expanded = act === "more";
        renderListItems(cat, brand);
        if (!rec.expanded) {
          const panel = moreBtn.closest(".cmp-brand-panel");
          if (panel) {
            const y = panel.getBoundingClientRect().top + window.scrollY - (window.innerWidth <= 768 ? 112 : 20);
            window.scrollTo({ top: Math.max(0, y), behavior: "instant" });
          }
        }
        return;
      }
      const acctBtn = e.target.closest(".cmp-art-acct-link[data-acct]");
      if (acctBtn) { openCmpAccountModal(acctBtn.dataset.brand, acctBtn.dataset.acct); return; }
      const tag = e.target.closest(".cmp-100k-topic[data-label]");
      if (tag) { openCmpTopicByLabel(tag.dataset.brand, tag.dataset.label); return; }
      const tRow = e.target.closest("#cmpTopicsGroup .rt-row");
      if (tRow) {
        const body = tRow.closest("[data-brand]");
        const rec = body && PANEL_LISTS.topics[body.dataset.brand];
        const t = rec && rec.items[Number(tRow.dataset.tidx)];
        if (t) {
          const agg = getAggregation();
          YQ.openTopicModal(t, agg ? `${agg.sDate} ~ ${agg.eDate}` : "");
        }
        return;
      }
      const aRow = e.target.closest("#cmpAcctGroup .cmp-acct-row[data-acct]");
      if (aRow) {
        const body = aRow.closest("[data-brand]");
        if (body) openCmpAccountModal(body.dataset.brand, aRow.dataset.acct);
      }
    });

    root.addEventListener("scroll", (e) => {
      const sc = e.target;
      if (!sc || !sc.classList || !sc.classList.contains("cmp-panel-scroll")) return;
      if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 320) {
        appendDesktopBatch(sc.dataset.cat, sc.dataset.brand);
      }
    }, true);

    for (const t of TRACKS) {
      const track = $(t.id);
      if (!track) continue;
      let tabRaf = 0;
      track.addEventListener("scroll", () => {
        updateTrackNav(t);
        if (!tabRaf) {
          tabRaf = requestAnimationFrame(() => { tabRaf = 0; syncMobileTabsActive(track); });
        }
      }, { passive: true });
      if ("ResizeObserver" in window) new ResizeObserver(() => updateTrackNav(t)).observe(track);
    }

    let wasStacked = isStackedCmp();
    window.addEventListener("resize", () => {
      if (state.brand !== "compare") return;
      if (CMP.timelineChart) CMP.timelineChart.resize();
      refreshAllTracks();
      const nowStacked = isStackedCmp();
      if (nowStacked !== wasStacked) {
        wasStacked = nowStacked;
        render();
      }
    });
  }

  function render() {
    if (state.brand !== "compare" || !CMP.data) return;
    const agg = getAggregation();
    if (!agg) return;
    syncCompareFocusBadge();
    renderTimeline(agg);
    renderTop10(agg);
    renderArticles(agg);
    renderAccounts(agg);
  }

  bindControls();

  window.CompareView = {
    ensureLoaded,
    render,
    clearPeakHint,
    getOverview: () => CMP.overview || buildOverview(),
    applyEdit(brand, path, body) {
      if (!CMP.data || !CMP.data[brand]) return;
      applyCmpEdit(brand, path, body);
      precomputeDailyTopTopics(brand);
      CMP.aggCache.clear();
      if (state.brand === "compare") render();
    },
    reloadFromServer() {
      CMP.artsPromise = null;
      ensureLoaded(true).then(() => { if (state.brand === "compare") render(); }).catch(() => {});
    },
  };
})();
