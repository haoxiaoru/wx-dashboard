/* Lightweight global-topic aggregation engine v9.0
 * Inverted day-bucket index: builds per-day topic buckets & daily Top topics once (~2ms),
 * precomputes standard presets (7/30/90/180/all), and answers any custom range by
 * summing only active day buckets via reusable typed arrays.
 */
function acctOf(a) {
  const s = (a.src || "").trim();
  return s && s !== "微信" ? s : ((a.author || "").trim() || "微信公众号");
}

function decorateTopicHeat(t, metricMode) {
  const byCount = metricMode === "count";
  t.heat = byCount ? t.count : t.reads;
  t.countSensRate = t.count ? (t.sens / t.count) * 100 : 0;
  t.readsSensRate = t.reads ? (t.sensReads / t.reads) * 100 : 0;
  t.sensRate = byCount ? t.countSensRate : t.readsSensRate;
  return t;
}

function compareTitle(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sortTopicsForMode(raw, metricMode) {
  const byCount = metricMode === "count";
  const real = [];
  let other = null;
  for (let i = 0; i < raw.length; i++) {
    const t = decorateTopicHeat({ ...raw[i] }, metricMode);
    if (t.isOther) other = t;
    else real.push(t);
  }
  if (byCount) {
    real.sort((a, b) => (b.count - a.count) || compareTitle(a.title, b.title));
  } else {
    real.sort((a, b) => (b.reads - a.reads) || compareTitle(a.title, b.title));
  }
  if (other) real.push(other);
  return real;
}

function ensureTypedArrays(idx) {
  if (!idx._d32 || idx._d32.length !== idx.d.length) {
    idx._d32 = Int32Array.from(idx.d);
    idx._s8 = Uint8Array.from(idx.s);
    idx._r64 = idx.r ? Float64Array.from(idx.r) : new Float64Array(idx.d.length);
    idx._lowerCache = new Map();
  }
}

function lowerBoundDate(dates, target) {
  let lo = 0, hi = dates.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (dates[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function dateRangeIdx(idx, sDate, eDate) {
  ensureTypedArrays(idx);
  const dates = idx.dates;
  let sIdx = idx._lowerCache.get(sDate);
  if (sIdx === undefined) { sIdx = lowerBoundDate(dates, sDate); idx._lowerCache.set(sDate, sIdx); }
  let eIdx = idx._lowerCache.get(eDate);
  if (eIdx === undefined) { eIdx = lowerBoundDate(dates, eDate); idx._lowerCache.set(eDate, eIdx); }
  return [sIdx, Math.min(eIdx, dates.length - 1)];
}

function isTopicSens(idx, ti, label, sens, count, isOther) {
  if (isOther) return false;
  const fixed = idx._topicIsSens[ti];
  if (fixed !== 2) return fixed === 1;
  const cRate = count ? (sens / count) * 100 : 0;
  return cRate >= 20 || (sens >= 5 && cRate >= 15);
}

function buildDayTopsFromBuckets(buckets, idx) {
  const real = [];
  let other = null;
  for (let i = 0; i < buckets.length; i++) {
    const b = buckets[i];
    const isOther = b.ti === idx._otherTi;
    const title = isOther ? "其他 / 未分类" : idx.topics[b.ti][0];
    const t = {
      title, count: b.count, reads: b.reads, sens: b.sens, sensReads: b.sensReads, isOther,
      isSens: isTopicSens(idx, b.ti, title, b.sens, b.count, isOther),
    };
    if (isOther) other = t; else real.push(t);
  }
  const readsSorted = real.slice().sort((a, b) => (b.reads - a.reads) || compareTitle(a.title, b.title)).filter((t) => t.reads >= 1000);
  if (other && other.reads >= 1000) readsSorted.push(other);
  const countSorted = real.slice().sort((a, b) => (b.count - a.count) || compareTitle(a.title, b.title));
  if (other) countSorted.push(other);
  return { readsTop: readsSorted.slice(0, 6), countTop: countSorted.slice(0, 6) };
}

function ensureFastIndex(idx) {
  ensureTypedArrays(idx);
  if (idx._fastReady) return;
  const dates = idx.dates, nDays = dates.length, topics = idx.topics, nTopics = topics.length;
  const nArts = idx.d.length, dArr = idx._d32, sArr = idx._s8, rArr = idx._r64;
  const otherTi = nTopics;
  idx._otherTi = otherTi;

  const sensMap = idx.topicSens || {};
  const topicIsSens = new Uint8Array(nTopics);
  for (let ti = 0; ti < nTopics; ti++) {
    const label = topics[ti][0];
    topicIsSens[ti] = Object.prototype.hasOwnProperty.call(sensMap, label) ? (sensMap[label] ? 1 : 0) : 2;
  }
  idx._topicIsSens = topicIsSens;

  const artTopic = new Int32Array(nArts).fill(-1);
  for (let ti = 0; ti < nTopics; ti++) {
    const ids = topics[ti][1];
    for (let k = 0; k < ids.length; k++) artTopic[ids[k]] = ti;
  }
  const noise = idx.noise || [];
  for (let k = 0; k < noise.length; k++) artTopic[noise[k]] = otherTi;
  idx._artTopic = artTopic;

  const dayArtIds = Array.from({ length: nDays }, () => []);
  for (let id = 0; id < nArts; id++) {
    const di = dArr[id];
    if (di >= 0 && di < nDays && artTopic[id] >= 0) dayArtIds[di].push(id);
  }

  const dayBuckets = new Array(nDays);
  const dayTops = {};
  for (let di = 0; di < nDays; di++) {
    const ids = dayArtIds[di];
    if (!ids.length) {
      dayBuckets[di] = null;
      dayTops[dates[di]] = { readsTop: [], countTop: [] };
      continue;
    }
    const map = new Map();
    for (let k = 0; k < ids.length; k++) {
      const id = ids[k];
      const ti = artTopic[id];
      let b = map.get(ti);
      if (!b) { b = { ti, count: 0, reads: 0, sens: 0, sensReads: 0, ids: [] }; map.set(ti, b); }
      b.count++;
      const rd = rArr[id];
      b.reads += rd;
      if (sArr[id] === 1) { b.sens++; b.sensReads += rd; }
      b.ids.push(id);
    }
    const buckets = Array.from(map.values());
    dayBuckets[di] = buckets;
    dayTops[dates[di]] = buildDayTopsFromBuckets(buckets, idx);
  }
  idx._dayBuckets = dayBuckets;
  idx._dayTops = dayTops;
  idx._rangeCache = new Map();
  const slots = nTopics + 1;
  idx._accCount = new Int32Array(slots);
  idx._accReads = new Float64Array(slots);
  idx._accSens = new Int32Array(slots);
  idx._accSensReads = new Float64Array(slots);
  idx._accMinDi = new Int32Array(slots);
  idx._accMaxDi = new Int32Array(slots);
  idx._accIds = Array.from({ length: slots }, () => []);
  idx._fastReady = true;
}

function invalidateFastIndex(idx) {
  if (!idx) return;
  idx._fastReady = false;
  idx._rangeCache = null;
  idx._dayTops = null;
  idx._dayBuckets = null;
}

function aggregateSingleDay(idx, di) {
  const buckets = idx._dayBuckets[di];
  if (!buckets || !buckets.length) return { count: [], reads: [] };
  const dt = idx.dates[di];
  const raw = [];
  for (let i = 0; i < buckets.length; i++) {
    const b = buckets[i];
    const isOther = b.ti === idx._otherTi;
    const title = isOther ? "其他 / 未分类" : idx.topics[b.ti][0];
    raw.push({
      title, count: b.count, reads: b.reads, sens: b.sens, sensReads: b.sensReads,
      isSens: isTopicSens(idx, b.ti, title, b.sens, b.count, isOther),
      firstDate: dt, lastDate: dt, isOther, artIds: b.ids.slice(),
    });
  }
  return { count: sortTopicsForMode(raw, "count"), reads: sortTopicsForMode(raw, "reads") };
}

function aggregateLiteRange(idx, sDate, eDate) {
  ensureFastIndex(idx);
  const cacheKey = `${sDate}_${eDate}`;
  const hit = idx._rangeCache.get(cacheKey);
  if (hit) return hit;
  const [sIdx, eIdx] = dateRangeIdx(idx, sDate, eDate);
  if (sIdx > eIdx || sIdx >= idx.dates.length) return { count: [], reads: [] };
  if (sIdx === eIdx) {
    const single = aggregateSingleDay(idx, sIdx);
    idx._rangeCache.set(cacheKey, single);
    return single;
  }

  const aCount = idx._accCount, aReads = idx._accReads, aSens = idx._accSens, aSensReads = idx._accSensReads;
  const aMinDi = idx._accMinDi, aMaxDi = idx._accMaxDi, aIds = idx._accIds;
  const touched = [];
  for (let di = sIdx; di <= eIdx; di++) {
    const buckets = idx._dayBuckets[di];
    if (!buckets) continue;
    for (let k = 0; k < buckets.length; k++) {
      const b = buckets[k], ti = b.ti;
      if (aCount[ti] === 0) {
        touched.push(ti);
        aMinDi[ti] = di;
      }
      aCount[ti] += b.count;
      aReads[ti] += b.reads;
      aSens[ti] += b.sens;
      aSensReads[ti] += b.sensReads;
      aMaxDi[ti] = di;
      const dst = aIds[ti], src = b.ids;
      for (let j = 0; j < src.length; j++) dst.push(src[j]);
    }
  }

  const dates = idx.dates, raw = [];
  for (let i = 0; i < touched.length; i++) {
    const ti = touched[i];
    const count = aCount[ti], reads = aReads[ti], sens = aSens[ti], sensReads = aSensReads[ti];
    const isOther = ti === idx._otherTi;
    const title = isOther ? "其他 / 未分类" : idx.topics[ti][0];
    raw.push({
      title, count, reads, sens, sensReads,
      isSens: isTopicSens(idx, ti, title, sens, count, isOther),
      firstDate: dates[aMinDi[ti]], lastDate: dates[aMaxDi[ti]], isOther, artIds: aIds[ti].slice(),
    });
    aCount[ti] = 0; aReads[ti] = 0; aSens[ti] = 0; aSensReads[ti] = 0;
    aIds[ti].length = 0;
  }

  const bundle = {
    count: sortTopicsForMode(raw, "count"),
    reads: sortTopicsForMode(raw, "reads"),
  };
  if (idx._rangeCache.size > 80) idx._rangeCache.delete(idx._rangeCache.keys().next().value);
  idx._rangeCache.set(cacheKey, bundle);
  return bundle;
}

function precomputeCommonRanges(idx) {
  ensureFastIndex(idx);
  const dates = idx.dates, n = dates.length;
  if (!n) return;
  const end = dates[n - 1];
  for (const days of [7, 30, 90, 180, 365, n]) {
    const start = dates[Math.max(0, n - days)];
    aggregateLiteRange(idx, start, end);
  }
  for (let di = 0; di < n; di++) aggregateLiteRange(idx, dates[di], dates[di]);
}

function getDayTopsFast(idx, sDate, eDate) {
  ensureFastIndex(idx);
  const [sIdx, eIdx] = dateRangeIdx(idx, sDate, eDate);
  const out = {};
  for (let di = sIdx; di <= eIdx && di < idx.dates.length; di++) {
    const dt = idx.dates[di];
    out[dt] = idx._dayTops[dt];
  }
  return out;
}

function aggregateLiteTopics(idx, sDate, eDate, metricMode = "reads") {
  return aggregateLiteRange(idx, sDate, eDate)[metricMode] || [];
}

async function fetchGzJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error("fetch failed: " + url);
  const enc = (res.headers.get("content-encoding") || "").toLowerCase();
  if (enc.includes("gzip")) return res.json();
  const stream = res.body.pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).json();
}

self.acctOf = acctOf;
self.aggregateLiteTopics = aggregateLiteTopics;
self.aggregateLiteRange = aggregateLiteRange;
self.decorateTopicHeat = decorateTopicHeat;
self.fetchGzJson = fetchGzJson;
self.ensureFastIndex = ensureFastIndex;
self.invalidateFastIndex = invalidateFastIndex;
self.precomputeCommonRanges = precomputeCommonRanges;
self.getDayTopsFast = getDayTopsFast;
