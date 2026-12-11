importScripts("topic-engine.js?v=20261212mob");

const BRANDS = {};

function applyWorkerEdit(idx, path, body) {
  if (!idx) return;
  if (path === "/api/topic/rename") {
    for (const t of idx.topics) if (t[0] === body.label) t[0] = body.newLabel;
    if (idx.topicSens && Object.prototype.hasOwnProperty.call(idx.topicSens, body.label)) {
      idx.topicSens[body.newLabel] = idx.topicSens[body.label];
      delete idx.topicSens[body.label];
    }
  } else if (path === "/api/article/remove") {
    const id = body.artId;
    for (const t of idx.topics) {
      const k = t[1].indexOf(id);
      if (k >= 0) t[1].splice(k, 1);
    }
    if (!idx.noise.includes(id)) idx.noise.push(id);
  } else if (path === "/api/article/assign") {
    const id = body.artId, label = body.label;
    for (const t of idx.topics) {
      const k = t[1].indexOf(id);
      if (k >= 0) t[1].splice(k, 1);
    }
    idx.noise = idx.noise.filter((x) => x !== id);
    const target = idx.topics.find((t) => t[0] === label);
    if (target && !target[1].includes(id)) target[1].push(id);
  }
  invalidateFastIndex(idx);
}

function hydrateArticles(data, brand) {
  const d = data.dict, pool = data.pool, dates = data.dates || [];
  const arts = new Array(data.rows.length);
  const byDate = {};
  for (let i = 0; i < data.rows.length; i++) {
    const r = data.rows[i];
    const date = dates[r[21]] || "";
    const t = r[0] || "";
    const title = pool[r[1]] || "";
    const src = r[6] || "";
    const author = r[10] || "";
    const acct = src.trim() && src.trim() !== "微信" ? src.trim() : (author.trim() || "微信公众号");
    const a = {
      id: i,
      brand,
      date,
      t,
      title,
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
    arts[i] = a;
    (byDate[date] = byDate[date] || []).push(a);
  }
  return { arts, byDate };
}

function prepareBrand(brand, indexUrl, articlesUrl) {
  if (BRANDS[brand]) return BRANDS[brand].promise;
  const entry = { index: null, arts: null, byDate: null };
  entry.promise = (async () => {
    const jobs = [];
    if (indexUrl) {
      jobs.push((async () => {
        const idx = await fetchGzJson(indexUrl);
        self.postMessage({ type: "indexReady", brand, index: idx });
        ensureFastIndex(idx);
        precomputeCommonRanges(idx);
        entry.index = idx;
      })());
    }
    if (articlesUrl) {
      jobs.push((async () => {
        const raw = await fetchGzJson(articlesUrl);
        const { arts, byDate } = hydrateArticles(raw, brand);
        entry.arts = arts;
        entry.byDate = byDate;
        self.postMessage({ type: "articlesReady", brand, arts, byDate });
      })());
    }
    await Promise.all(jobs);
    self.postMessage({ type: "brandReady", brand });
  })().catch((e) => {
    delete BRANDS[brand];
    self.postMessage({ type: "brandError", brand, message: String((e && e.message) || e) });
  });
  BRANDS[brand] = entry;
  return entry.promise;
}

self.onmessage = (e) => {
  const msg = e.data || {};
  if (msg.type === "preload") {
    prepareBrand(msg.brand || "kimi", msg.indexUrl, msg.articlesUrl);
    return;
  }
  const entry = BRANDS[msg.brand || "kimi"];
  if (!entry) return;
  if (msg.type === "edit" && msg.edit) {
    applyWorkerEdit(entry.index, msg.edit.path, msg.edit.body);
    return;
  }
  if (msg.type === "applyEdits" && Array.isArray(msg.edits)) {
    for (const ed of msg.edits) applyWorkerEdit(entry.index, ed.path, ed.body);
    return;
  }
  if (msg.type === "cluster") {
    try {
      if (!entry.index) throw new Error("话题索引尚未就绪");
      const { reqId, sDate, eDate, metricMode = "reads" } = msg;
      const bundle = aggregateLiteRange(entry.index, sDate, eDate);
      const dayTops = getDayTopsFast(entry.index, sDate, eDate);
      self.postMessage({ type: "topics", reqId, key: `${sDate}_${eDate}_${metricMode}`, topics: bundle[metricMode] || [], dayTops });
    } catch (err) {
      self.postMessage({ type: "error", reqId, message: String((err && err.message) || err) });
    }
  }
};
