/* 高德地图数据获取与整理 */
const POI_QUERY_PLAN = {
  sight: [
    { keywords: '景点', types: '110000', pages: [1, 2] },
    { keywords: '旅游景点', types: '110000', pages: [1] },
    { keywords: '博物馆', types: '140200', pages: [1] },
    { keywords: '公园', types: '110101', pages: [1] }
  ],
  food: [
    { keywords: '美食', types: '050000', pages: [1, 2] },
    { keywords: '餐厅', types: '050000', pages: [1] },
    { keywords: '小吃', types: '050000', pages: [1] }
  ]
};

const poiCache = new Map();

async function amapGet(apiPath, params) {
  if (!window.amapApi || typeof window.amapApi.get !== 'function') {
    return { ok: false, error: '应用接口未就绪' };
  }
  try {
    return await window.amapApi.get(apiPath, params);
  } catch (err) {
    return { ok: false, error: `调用高德接口失败：${err.message || err}` };
  }
}

// 限制并发并自动重试，避免触发高德接口的 QPS 限流导致结果缺失
class AmapLimiter {
  constructor(max) {
    this.max = max;
    this.active = 0;
    this.queue = [];
  }
  async run(task) {
    if (this.active >= this.max) {
      await new Promise((resolve) => this.queue.push(resolve));
    }
    this.active++;
    try {
      return await task();
    } finally {
      this.active--;
      const next = this.queue.shift();
      if (next) next();
    }
  }
}

const amapLimiter = new AmapLimiter(2);

async function amapGetLimited(apiPath, params, retries = 2) {
  let res = { ok: false, error: '请求失败' };
  for (let attempt = 0; attempt <= retries; attempt++) {
    res = await amapLimiter.run(() => amapGet(apiPath, params));
    if (res.ok) return res;
    if (attempt < retries) await new Promise((resolve) => setTimeout(resolve, 450 * (attempt + 1)));
  }
  return res;
}

function buildIntro(poi) {
  if (!poi) return '';
  const label = categoryLabel(poi);
  const cityText = [poi.pname, poi.cityname].filter(Boolean).join(' ');
  const loc = [cityText, poi.adname].filter(Boolean).join(' ') || '当地';
  const addr = poi.address ? `，地址位于${poi.address}` : '';
  const area = poi.businessArea ? `，地处${poi.businessArea}片区` : '';
  const rating = poi.rating ? `高德地图用户评分为 ${poi.rating} 分（满分 5 分）。` : '';
  const costText = poi.cost
    ? (poi.kind === 'food' ? `参考人均消费约 ¥${formatCost(poi.cost)}。` : `参考票价约 ¥${formatCost(poi.cost)}。`)
    : '';
  const openLabel = poi.kind === 'food' ? '营业时间' : '开放时间';
  const openTime = poi.openTime ? `${openLabel}：${poi.openTime}。` : '';
  const tel = poi.tel ? `联系电话：${poi.tel}。` : '';

  if (poi.kind === 'food') {
    return `「${poi.name}」位于${loc}${addr}${area}，是一家${poi.typeName || '当地美食'}店铺。${rating}${costText}${openTime}${tel}把它加入行程后，可以在游览间隙就近安排用餐；建议错开用餐高峰，必要时提前电话确认营业情况。`;
  }

  if (label === '景点') {
    const grade = /^\dA/.test(poi.keytag || '') ? `，为${poi.keytag}` : '';
    const typeText = poi.typeName ? `，属于${poi.typeName}` : '';
    return `「${poi.name}」位于${loc}${addr}${area}${typeText}${grade}，是当地值得游览的景点。${rating}${costText}${openTime}${tel}建议结合开放时间合理安排游览顺序，并预留充足时间；点击「加入行程」即可把它安排到对应天数，系统会自动规划前往下一站的路线。`;
  }

  return `「${poi.name}」位于${loc}${addr}${area}${poi.typeName ? `，类型为${poi.typeName}` : ''}。${rating}${costText}${openTime}${tel}可以把它作为行程中的出发点、中转点或目的地，加入行程后会自动参与路线规划。`;
}

function normalizePoi(raw, kindHint) {
  if (!raw || !raw.name || !raw.location) return null;
  const parts = String(raw.location).split(',').map(Number);
  if (parts.length < 2 || !isFinite(parts[0]) || !isFinite(parts[1])) return null;

  const typecode = pickStr(raw.typecode);
  const codes = typecode.split('|').filter(Boolean);
  const typeParts = pickStr(raw.type).split(/[;；,，]/).map((s) => s.trim()).filter(Boolean);
  const kind = kindHint || (codes.some((c) => c.startsWith('05')) ? 'food' : 'sight');

  // 美食结果里过滤掉酒店、快餐连锁等混合类型
  if (kindHint === 'food' && codes.some((c) => c.startsWith('1001') || c.startsWith('0503'))) return null;

  const biz = raw.biz_ext && typeof raw.biz_ext === 'object' ? raw.biz_ext : {};
  const photos = [];
  (Array.isArray(raw.photos) ? raw.photos : []).forEach((ph) => {
    const u = normalizePhotoUrl(ph && ph.url);
    if (u && !photos.includes(u)) photos.push(u);
  });

  const rawKeytag = pickStr(raw.keytag);
  const keytag = /[;；,，]/.test(rawKeytag) || rawKeytag.length > 10 ? '' : rawKeytag;

  const poi = {
    id: pickStr(raw.id) || `${pickStr(raw.name)}_${raw.location}`,
    name: pickStr(raw.name),
    kind,
    typecode,
    typeName: typeParts[typeParts.length - 1] || (kind === 'food' ? '美食' : '景点'),
    typeFull: pickStr(raw.type),
    rating: pickStr(biz.rating),
    cost: pickStr(biz.cost),
    openTime: pickStr(biz.opentime2) || pickStr(biz.open_time),
    tel: pickStr(raw.tel),
    address: pickStr(raw.address),
    adname: pickStr(raw.adname),
    cityname: pickStr(raw.cityname),
    pname: pickStr(raw.pname),
    businessArea: pickStr(raw.business_area),
    keytag,
    location: [parts[0], parts[1]],
    photos
  };
  poi.intro = buildIntro(poi);
  return poi;
}

function scorePoi(poi, kind, center) {
  const rating = parseFloat(poi.rating) || 0;
  let score = rating * 10 + (poi.photos.length ? 3 : 0) + (poi.cost ? 1.5 : 0);
  if (Array.isArray(center) && center.length === 2 && isFinite(center[0])) {
    const dist = haversineKm(center, poi.location);
    if (dist <= 15) score += 6;
    else if (dist <= 30) score += 2;
    else if (dist > 60) score -= 8;
  }
  if (kind === 'sight') {
    if (poi.keytag) score += 8;
    if (String(poi.typecode).startsWith('1102')) score += 2;
  }
  return score;
}

function cityQueryCode(city) {
  return String(city.queryAdcode || city.adcode || city.citycode || '');
}

function normalizeRegionName(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[\s·.,，。]/g, '')
    .replace(/(特别行政区|维吾尔自治区|壮族自治区|回族自治区|自治区|自治州|地区|省|市|区|县|盟)$/g, '');
}

// 校验地名是否与用户输入匹配，避免高德模糊匹配把不存在的城市解析成其它城市
function cityNameMatches(query, name) {
  const q = normalizeRegionName(query);
  const n = normalizeRegionName(name);
  if (!q || !n) return false;
  return q === n || n.includes(q) || q.includes(n) || q.startsWith(n) || n.startsWith(q);
}

async function resolveCity(query) {
  const keyword = String(query || '').trim();
  if (!keyword) return null;

  const r = await amapGet('/v3/config/district', { keywords: keyword, subdistrict: 1, extensions: 'base' });
  if (r.ok && r.data && Array.isArray(r.data.districts) && r.data.districts.length) {
    const list = r.data.districts.filter((d) => d && d.center && d.adcode && cityNameMatches(keyword, d.name));
    const normQuery = normalizeRegionName(keyword);
    const picked = list.find((d) => d.level === 'city' && normalizeRegionName(d.name) === normQuery)
      || list.find((d) => normalizeRegionName(d.name) === normQuery)
      || list.find((d) => d.level === 'city')
      || list.find((d) => d.level === 'district')
      || list.find((d) => d.level === 'province')
      || list[0];
    if (picked) {
      const center = String(picked.center).split(',').map(Number);
      if (center.length === 2 && isFinite(center[0]) && isFinite(center[1])) {
        let queryAdcode = String(picked.adcode);
        // 省级结果（如“浙江”）取其中心最近的下属城市来查询 POI；直辖市（如“北京”）直接使用自身 adcode
        if (picked.level === 'province' && !/市$/.test(picked.name || '')) {
          const children = Array.isArray(picked.districts) ? picked.districts.filter((c) => c && c.adcode && c.center) : [];
          const cityChildren = children.filter((c) => c.level === 'city');
          const pool = cityChildren.length ? cityChildren : children;
          let nearest = null;
          let nearestDist = Infinity;
          pool.forEach((c) => {
            const [cLng, cLat] = String(c.center).split(',').map(Number);
            if (!isFinite(cLng) || !isFinite(cLat)) return;
            const dist = haversineKm([center[0], center[1]], [cLng, cLat]);
            if (dist < nearestDist) {
              nearestDist = dist;
              nearest = c;
            }
          });
          const childCity = nearest || pool[0];
          if (childCity) queryAdcode = String(childCity.adcode);
        }
        const province = picked.province || PROVINCE_BY_ADCODE[String(picked.adcode).slice(0, 2)] || '';
        return {
          name: String(picked.name || keyword),
          adcode: String(picked.adcode),
          queryAdcode,
          citycode: String(picked.citycode || picked.adcode),
          center,
          level: String(picked.level || 'city'),
          province
        };
      }
    }
  }

  // 兜底：用地理编码解析
  const g = await amapGet('/v3/geocode/geo', { address: keyword });
  const geo = g.ok && g.data && Array.isArray(g.data.geocodes) ? g.data.geocodes[0] : null;
  if (geo && geo.location) {
    const center = String(geo.location).split(',').map(Number);
    const adcode = String(geo.adcode || '');
    const geoName = String(geo.city || geo.province || '');
    if (center.length === 2 && isFinite(center[0]) && isFinite(center[1]) && geoName && cityNameMatches(keyword, geoName)) {
      return {
        name: geoName,
        adcode,
        queryAdcode: adcode,
        citycode: adcode,
        center,
        level: 'city',
        province: String(geo.province || '').replace(/(省|市|壮族自治区|回族自治区|维吾尔自治区|自治区|特别行政区)$/g, '')
      };
    }
  }
  return null;
}

async function fetchCityPois(kind, city) {
  const cacheKey = `${kind}:${cityQueryCode(city)}`;
  if (poiCache.has(cacheKey)) return poiCache.get(cacheKey);

  const tasks = [];
  POI_QUERY_PLAN[kind].forEach((plan) => {
    plan.pages.forEach((page) => {
      tasks.push(amapGetLimited('/v3/place/text', {
        keywords: plan.keywords,
        types: plan.types,
        city: cityQueryCode(city),
        citylimit: true,
        offset: 25,
        page,
        extensions: 'all'
      }));
    });
  });

  const results = await Promise.all(tasks);
  const failed = results.filter((r) => !r.ok);
  if (failed.length === results.length) {
    throw new Error((failed[0] && failed[0].error) || '高德地图数据请求失败');
  }

  const seenIds = new Set();
  const seenKeys = new Set();
  const list = [];
  results.forEach((res) => {
    if (!res.ok || !res.data) return;
    const raws = Array.isArray(res.data.pois) ? res.data.pois : [];
    raws.forEach((raw) => {
      const poi = normalizePoi(raw, kind);
      if (!poi || seenIds.has(poi.id)) return;
      let key;
      if (kind === 'sight') {
        key = poi.name.replace(/\s+/g, '').replace(/[（(].*?[)）]/g, '');
      } else {
        key = poi.name.replace(/\s+/g, '') + '@' + poi.location.map((n) => n.toFixed(4)).join(',');
      }
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      seenIds.add(poi.id);
      list.push(poi);
    });
  });

  list.sort((a, b) => scorePoi(b, kind, city.center) - scorePoi(a, kind, city.center));
  const top = list.slice(0, 40);
  poiCache.set(cacheKey, top);
  return top;
}

async function searchPlaces(keyword, city) {
  const params = {
    keywords: keyword,
    city: cityQueryCode(city),
    citylimit: true,
    offset: 25,
    page: 1,
    extensions: 'all'
  };
  let res = await amapGetLimited('/v3/place/text', params, 1);
  let raws = res.ok && res.data && Array.isArray(res.data.pois) ? res.data.pois : [];

  if (!res.ok) throw new Error(res.error || '搜索失败');

  // 本城没有结果时，退回全国范围搜索
  if (!raws.length) {
    const fallback = await amapGetLimited('/v3/place/text', { keywords: keyword, offset: 15, page: 1, extensions: 'all' }, 1);
    raws = fallback.ok && fallback.data && Array.isArray(fallback.data.pois) ? fallback.data.pois : [];
  }

  const seen = new Set();
  const out = [];
  raws.forEach((raw) => {
    const poi = normalizePoi(raw, null);
    if (!poi || seen.has(poi.id)) return;
    seen.add(poi.id);
    out.push(poi);
  });
  return out;
}

/* ---------- 地图可视区域周边搜索：区域缓存 + 加载更多 ---------- */
const AREA_PAGE_SIZE = 25;
const AREA_MAX_PAGES = 10;
const AREA_CACHE_LIMIT = 12;
const AREA_QUERY_PLAN = {
  sight: [{ keywords: '景点', types: '110000' }],
  food: [{ keywords: '美食', types: '050000' }]
};
const areaCache = new Map();

function clearAreaCache() {
  areaCache.clear();
}

function getAreaEntry(key) {
  const entry = areaCache.get(key);
  if (!entry) return null;
  areaCache.delete(key);
  areaCache.set(key, entry);
  return entry;
}

function dropAreaEntry(key) {
  areaCache.delete(key);
}

function areaPoiDedupeKey(poi, kind) {
  if (kind === 'sight') return poi.name.replace(/\s+/g, '').replace(/[（(].*?[)）]/g, '');
  return poi.name.replace(/\s+/g, '') + '@' + poi.location.map((n) => n.toFixed(4)).join(',');
}

function createAreaEntry(key, center, radius) {
  const makeKind = (kind) => ({
    items: [],
    queries: AREA_QUERY_PLAN[kind].map(() => ({ nextPage: 1, exhausted: false })),
    seenIds: new Set(),
    seenKeys: new Set(),
    exhausted: false,
    error: null,
    updatedAt: Date.now()
  });
  return {
    key,
    center: [center[0], center[1]],
    radius,
    kinds: { sight: makeKind('sight'), food: makeKind('food') },
    ts: Date.now()
  };
}

async function loadAreaKindPage(entry, kind) {
  const k = entry.kinds[kind];
  if (!k) return { added: 0, exhausted: true, error: null };
  const pending = [];
  k.queries.forEach((q, idx) => {
    if (!q.exhausted) pending.push({ q, plan: AREA_QUERY_PLAN[kind][idx] });
  });
  if (!pending.length) {
    k.exhausted = true;
    return { added: 0, exhausted: true, error: null };
  }

  const results = await Promise.all(pending.map(async ({ q, plan }) => {
    const page = q.nextPage;
    const res = await amapGetLimited('/v3/place/around', {
      location: `${entry.center[0].toFixed(6)},${entry.center[1].toFixed(6)}`,
      radius: Math.round(entry.radius),
      types: plan.types,
      keywords: plan.keywords,
      offset: AREA_PAGE_SIZE,
      page,
      extensions: 'all'
    }, 1);
    return { q, res, page };
  }));

  let anyOk = false;
  let lastError = '';
  const batch = [];
  results.forEach(({ q, res, page }) => {
    if (!res || !res.ok) {
      lastError = (res && res.error) || lastError;
      return;
    }
    anyOk = true;
    const raws = res.data && Array.isArray(res.data.pois) ? res.data.pois : [];
    raws.forEach((raw) => {
      const poi = normalizePoi(raw, kind);
      if (!poi) return;
      const dkey = areaPoiDedupeKey(poi, kind);
      if (k.seenIds.has(poi.id) || k.seenKeys.has(dkey)) return;
      k.seenIds.add(poi.id);
      k.seenKeys.add(dkey);
      batch.push(poi);
    });
    if (raws.length < AREA_PAGE_SIZE || page >= AREA_MAX_PAGES) q.exhausted = true;
    else q.nextPage = page + 1;
  });

  if (!anyOk) {
    k.error = lastError || '当前区域加载失败';
    return { added: 0, exhausted: false, error: k.error };
  }

  k.error = null;
  batch.sort((a, b) => scorePoi(b, kind, entry.center) - scorePoi(a, kind, entry.center));
  k.items.push(...batch);
  k.exhausted = k.queries.every((q) => q.exhausted);
  k.updatedAt = Date.now();
  entry.ts = Date.now();
  return { added: batch.length, exhausted: k.exhausted, error: null };
}

async function fetchAreaPois(key, center, radius) {
  const cached = getAreaEntry(key);
  if (cached) return { entry: cached, fromCache: true };
  const entry = createAreaEntry(key, center, radius);
  const [sightRes, foodRes] = await Promise.all([
    loadAreaKindPage(entry, 'sight'),
    loadAreaKindPage(entry, 'food')
  ]);
  if (sightRes.error && foodRes.error && !entry.kinds.sight.items.length && !entry.kinds.food.items.length) {
    throw new Error(sightRes.error || foodRes.error || '当前区域加载失败');
  }
  areaCache.set(key, entry);
  while (areaCache.size > AREA_CACHE_LIMIT) {
    const oldest = areaCache.keys().next().value;
    if (oldest === key) break;
    areaCache.delete(oldest);
  }
  return { entry, fromCache: false };
}

async function loadMoreAreaKind(key, kind) {
  const entry = getAreaEntry(key);
  if (!entry) throw new Error('区域缓存已失效，请重新搜索当前区域');
  const k = entry.kinds[kind];
  if (!k || k.exhausted) return { added: 0, exhausted: true, error: null };
  return loadAreaKindPage(entry, kind);
}
