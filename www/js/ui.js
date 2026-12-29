/* 界面渲染、交互与初始化 */
let cityLoadSeq = 0;
let hintTimer = null;
let areaLoadTimer = null;
let areaLoadSeq = 0;
let lastMapInteractAt = 0;

function toast(message, type = 'info') {
  const wrap = $('#toastWrap');
  if (!wrap) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  wrap.appendChild(el);
  while (wrap.children.length > 3) wrap.firstElementChild.remove();
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 280);
  }, 2600);
}

function setMapLoading(show, text) {
  const el = $('#mapLoading');
  if (text) $('#mapLoadingText').textContent = text;
  el.hidden = !show;
}

function photoFallbackHtml(kind, big = false) {
  const cls = big ? 'gallery-fallback' : 'thumb-fallback';
  return `<div class="${cls} ${kind === 'food' ? 'food' : 'sight'}">${ICONS.photo}</div>`;
}

function bindImageFallbacks(root) {
  $$('img.lazy-img', root).forEach((img) => {
    if (img.dataset.bound === '1') return;
    img.dataset.bound = '1';
    if (img.complete) {
      img.classList.add(img.naturalWidth > 0 ? 'img-loaded' : 'img-error');
      return;
    }
    img.addEventListener('load', () => img.classList.add('img-loaded'));
    img.addEventListener('error', () => img.classList.add('img-error'));
  });
}

function skeletonListHtml() {
  return Array.from({ length: 6 }).map(() => `
    <div class="skeleton-card">
      <div class="sk sk-thumb"></div>
      <div class="sk-lines">
        <div class="sk sk-line w80"></div>
        <div class="sk sk-line w40"></div>
        <div class="sk sk-line w60"></div>
      </div>
    </div>`).join('');
}

/* ---------- 左侧：城市头部 / 标签 / 列表 ---------- */
function updateMapWelcome() {
  const el = $('#mapWelcome');
  if (el) el.hidden = !!state.city;
}

function renderCityHead() {
  const c = state.city;
  const refreshBtn = $('#refreshCityBtn');
  updateMapWelcome();
  if (!c) {
    $('#cityName').textContent = '搜索城市';
    $('#cityProvince').textContent = '中国';
    $('#citySub').textContent = '输入城市名称，开始探索景点、美食与行程规划';
    $('#cityInput').value = '';
    if (refreshBtn) {
      refreshBtn.hidden = true;
      refreshBtn.title = '请先搜索城市';
    }
    return;
  }
  if (refreshBtn) {
    refreshBtn.hidden = false;
    refreshBtn.title = '重新获取当前城市数据';
  }
  $('#cityName').textContent = c.name;
  $('#cityProvince').textContent = c.province || '';
  let sub;
  if (state.loadingCity) sub = '正在从高德地图获取景点与美食数据…';
  else if (state.cityError) sub = '数据加载失败，可点击右上角刷新按钮重试';
  else {
    const data = state.cityPois && (state.cityPois.sight.length || state.cityPois.food.length) ? state.cityPois : state.pois;
    sub = `已收录 ${data.sight.length} 处景点 · ${data.food.length} 家美食 · 高德地图提供数据`;
  }
  $('#citySub').textContent = sub;
  $('#cityInput').value = c.name;
}

function renderTabs() {
  $$('#categoryTabs .tab').forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.tab === state.category);
  });
  $('#sightCount').textContent = state.pois.sight.length;
  $('#foodCount').textContent = state.pois.food.length;
  $('#searchCount').textContent = state.searchResults.length;
  const searchTab = $('#searchTab');
  searchTab.hidden = !state.searchKeyword;
  searchTab.title = state.searchKeyword ? `关键词：${state.searchKeyword}` : '';
}

function renderLegend() {
  $$('#mapLegend .legend-chip').forEach((chip) => {
    const layer = chip.dataset.layer;
    if (!layer || !(layer in state.visible)) return;
    chip.classList.toggle('active', !!state.visible[layer]);
  });
}

function poiCardHtml(poi) {
  const url = poi.photos && poi.photos[0] ? poi.photos[0] : '';
  const ratingHtml = poi.rating ? `<span class="rating">${ICONS.star}${esc(poi.rating)}</span>` : '';
  const typeChip = poi.keytag
    ? `<span class="chip keytag">${esc(poi.keytag)}</span>`
    : `<span class="chip ${poi.kind}">${esc(poi.typeName || categoryLabel(poi))}</span>`;
  const priceHtml = poi.cost
    ? `<span class="price">${poi.kind === 'food' ? '人均' : '参考'} ¥${formatCost(poi.cost)}</span>`
    : '';
  const addr = [poi.adname, poi.address].filter(Boolean).join(' · ') || poi.businessArea || '地址暂无';
  return `
    <article class="poi-card${state.selectedPoiId === poi.id ? ' selected' : ''}" data-id="${esc(poi.id)}">
      <div class="poi-thumb">
        ${photoFallbackHtml(poi.kind)}
        ${url ? `<img class="lazy-img" src="${esc(url)}" loading="lazy" alt="" referrerpolicy="no-referrer" />` : ''}
      </div>
      <div class="poi-info">
        <div class="poi-top">
          <h3 class="poi-name" title="${esc(poi.name)}">${esc(poi.name)}</h3>
          <div class="poi-top-actions">
            <button class="wish-mini-btn${typeof isWished === 'function' && isWished(poi.id) ? ' active' : ''}" data-action="wish" title="${typeof isWished === 'function' && isWished(poi.id) ? '已在预选清单，点击移出' : '先加入预选清单，之后随时加入行程'}">${ICONS.star}</button>
            <button class="add-mini-btn" data-action="add" title="加入当前选中的行程天">${ICONS.plus}行程</button>
          </div>
        </div>
        <div class="poi-meta">${ratingHtml}${typeChip}${priceHtml}</div>
        <p class="poi-addr">${ICONS.pinSm}<span>${esc(addr)}</span></p>
      </div>
    </article>`;
}

function loadMoreHtmlFor(list) {
  if (state.scope !== 'area') return '';
  if (state.category !== 'sight' && state.category !== 'food') return '';
  const kind = state.category;
  if (state.area.loadingMore && state.area.loadingMore[kind]) {
    return `<div class="load-more-wrap"><div class="load-more-tip loading"><span class="leg-dot"></span>正在加载更多…</div></div>`;
  }
  if (state.area.exhausted && state.area.exhausted[kind]) {
    return `<div class="load-more-wrap"><div class="load-more-tip">已显示当前区域全部 ${list.length} 个结果</div></div>`;
  }
  return `<div class="load-more-wrap">
    <button type="button" class="load-more-btn" data-action="load-more">${ICONS.plus}<span>加载更多</span><em>已显示 ${list.length} 个</em></button>
  </div>`;
}

function renderList() {
  const wrap = $('#poiList');
  if (!state.city) {
    wrap.innerHTML = `
      <div class="list-state">
        <div class="state-icon">${ICONS.compass}</div>
        <h4>先搜索一个城市</h4>
        <p>在上方或地图中央输入城市名并搜索，之后这里会显示该城市的景点与美食；未搜索城市前不会默认加载任何城市。</p>
      </div>`;
    return;
  }
  if (state.loadingCity || (state.scope === 'area' && state.area.loading)) {
    wrap.innerHTML = skeletonListHtml();
    return;
  }
  if (state.cityError) {
    wrap.innerHTML = `
      <div class="list-state error">
        <div class="state-icon">${ICONS.empty}</div>
        <h4>数据加载失败</h4>
        <p>${esc(state.cityError)}</p>
        <button class="btn-retry" data-action="retry-city">重新加载</button>
      </div>`;
    return;
  }
  if (state.category === 'search' && state.searchLoading) {
    wrap.innerHTML = skeletonListHtml();
    return;
  }

  let list;
  if (state.category === 'search') list = state.searchResults;
  else list = state.pois[state.category] || [];

  if (!list.length) {
    if (state.category === 'search') {
      wrap.innerHTML = `
        <div class="list-state">
          <div class="state-icon">${ICONS.empty}</div>
          <h4>没有找到相关地点</h4>
          <p>在 ${esc(state.city.name)} 中没有搜到「${esc(state.searchKeyword)}」，换个关键词试试，例如景点名、餐厅名或酒店名。</p>
        </div>`;
    } else if (state.scope === 'area') {
      const label = state.category === 'sight' ? '景点' : '美食';
      const kind = state.category;
      const loadingMore = state.area.loadingMore && state.area.loadingMore[kind];
      const exhausted = state.area.exhausted && state.area.exhausted[kind];
      wrap.innerHTML = `
        <div class="list-state">
          <div class="state-icon">${ICONS.empty}</div>
          <h4>当前区域没有找到${label}</h4>
          <p>拖动或放大地图到其他街区，或加载更多继续查找；也可以点上方「城市热门」返回全市推荐。</p>
          ${loadingMore
            ? `<div class="load-more-tip loading"><span class="leg-dot"></span>正在加载更多…</div>`
            : exhausted
              ? `<p class="list-state-sub">当前区域已没有更多结果</p>`
              : `<button class="btn-retry" data-action="load-more">加载更多</button>`}
        </div>`;
    } else {
      const label = state.category === 'sight' ? '景点' : '美食';
      wrap.innerHTML = `
        <div class="list-state">
          <div class="state-icon">${ICONS.empty}</div>
          <h4>暂时没有${label}数据</h4>
          <p>可以点击右上角的刷新按钮重新获取，或换一个城市搜索试试。</p>
        </div>`;
    }
    return;
  }

  wrap.innerHTML = list.map(poiCardHtml).join('') + loadMoreHtmlFor(list);
  bindImageFallbacks(wrap);
}

function hideMapHintSoon() {
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => {
    const hint = $('#mapHint');
    if (hint) hint.classList.add('hide');
  }, 6000);
}

/* ---------- 地图可视区域加载与区域缓存 ---------- */
function resetAreaState() {
  clearTimeout(areaLoadTimer);
  areaLoadSeq++;
  state.scope = 'city';
  state.area = {
    key: '',
    center: null,
    radius: 0,
    loading: false,
    loadingMore: { sight: false, food: false },
    exhausted: { sight: false, food: false },
    error: null
  };
}

function isAreaMoved() {
  if (state.scope !== 'area' || !state.area.key || !state.city) return false;
  try {
    return computeAreaContext().key !== state.area.key;
  } catch (err) {
    return false;
  }
}

function renderScopeBar() {
  const bar = $('#scopeBar');
  if (!bar) return;
  bar.hidden = !state.city;
  if (!state.city) return;
  const areaMode = state.scope === 'area';
  const loading = !!state.area.loading;
  const moved = !loading && isAreaMoved();
  const textEl = $('#scopeText');
  const areaBtn = $('#scopeAreaBtn');
  const cityBtn = $('#scopeCityBtn');
  bar.classList.toggle('area', areaMode);
  bar.classList.toggle('loading', loading);
  bar.classList.toggle('stale', moved);
  if (textEl) {
    if (loading) textEl.textContent = '正在加载当前地图区域…';
    else if (areaMode && moved) textEl.textContent = '地图已移动 · 点击加载当前区域';
    else if (areaMode) {
      const km = Math.max(0.1, (state.area.radius || 0) / 1000);
      textEl.textContent = `地图可视区域 · 约 ${km >= 10 ? Math.round(km) : km.toFixed(1)} 公里范围`;
    } else {
      textEl.textContent = '城市热门推荐';
    }
  }
  if (areaBtn) {
    areaBtn.disabled = loading;
    areaBtn.classList.toggle('primary', moved || !areaMode);
    areaBtn.textContent = loading ? '加载中…' : ((areaMode && !moved) ? '刷新区域' : '加载此区域');
  }
  if (cityBtn) {
    cityBtn.hidden = !areaMode;
    cityBtn.disabled = loading;
  }
}

function computeAreaContext() {
  const centerLatLng = map.getCenter();
  const zoom = map.getZoom();
  const bounds = map.getBounds();
  const center = [centerLatLng.lng, centerLatLng.lat];
  const radius = Math.round(Math.min(50000, Math.max(800, map.distance(centerLatLng, bounds.getNorthEast()))));
  const spanLng = Math.max(0.001, bounds.getEast() - bounds.getWest());
  const spanLat = Math.max(0.001, bounds.getNorth() - bounds.getSouth());
  const stepLng = Math.max(0.002, spanLng / 2);
  const stepLat = Math.max(0.002, spanLat / 2);
  const zBucket = Math.round(zoom * 2) / 2;
  const key = `${cityQueryCode(state.city)}|${zBucket}|${Math.round(center[1] / stepLat)}|${Math.round(center[0] / stepLng)}`;
  return { key, center, radius, zoom };
}

function applyAreaEntry(entry) {
  state.scope = 'area';
  state.area = {
    key: entry.key,
    center: entry.center,
    radius: entry.radius,
    loading: false,
    loadingMore: { sight: false, food: false },
    exhausted: {
      sight: !!entry.kinds.sight.exhausted,
      food: !!entry.kinds.food.exhausted
    },
    error: null
  };
  state.pois = {
    sight: entry.kinds.sight.items.slice(),
    food: entry.kinds.food.items.slice()
  };
}

function refreshAreaUI() {
  renderScopeBar();
  renderTabs();
  renderList();
  renderMarkers();
}

function setScopeCity() {
  if (state.loadingCity) return;
  clearTimeout(areaLoadTimer);
  areaLoadSeq++;
  state.scope = 'city';
  state.area.loading = false;
  state.area.loadingMore = { sight: false, food: false };
  state.area.error = null;
  state.pois = {
    sight: (state.cityPois.sight || []).slice(),
    food: (state.cityPois.food || []).slice()
  };
  refreshAreaUI();
}

function scheduleViewportAreaLoad(delay = 560) {
  clearTimeout(areaLoadTimer);
  areaLoadTimer = setTimeout(() => {
    loadViewportArea({ auto: true, silent: true });
  }, delay);
}

async function loadViewportArea(opts = {}) {
  if (!state.city) return;
  if (state.loadingCity) {
    if (!opts.silent) toast('城市数据还在加载中，请稍候', 'warn');
    return;
  }
  const ctx = computeAreaContext();
  const minZoom = opts.auto ? 12 : 11;
  if (ctx.zoom < minZoom) {
    if (!opts.silent) toast('请先放大地图到街区级别，再搜索当前区域', 'warn');
    return;
  }
  if (state.area.loading && state.area.key === ctx.key) return;

  if (opts.force) dropAreaEntry(ctx.key);
  const cached = opts.force ? null : getAreaEntry(ctx.key);
  if (cached) {
    areaLoadSeq++;
    const changed = state.scope !== 'area' || state.area.key !== ctx.key;
    applyAreaEntry(cached);
    refreshAreaUI();
    if (changed && !opts.auto && !opts.silent) toast('已加载当前地图区域的景点与美食', 'success');
    return;
  }

  const requestId = ++areaLoadSeq;
  const prev = {
    scope: state.scope,
    pois: state.pois,
    areaKey: state.area.key,
    center: state.area.center,
    radius: state.area.radius,
    exhausted: { ...state.area.exhausted },
    loadingMore: { ...state.area.loadingMore }
  };
  state.scope = 'area';
  state.area.loading = true;
  state.area.loadingMore = { sight: false, food: false };
  state.area.exhausted = { sight: false, food: false };
  state.area.error = null;
  state.area.key = ctx.key;
  state.area.center = ctx.center;
  state.area.radius = ctx.radius;
  renderScopeBar();
  renderList();

  try {
    const { entry } = await fetchAreaPois(ctx.key, ctx.center, ctx.radius);
    if (requestId !== areaLoadSeq) return;
    applyAreaEntry(entry);
    refreshAreaUI();
    if (!opts.auto && !opts.silent) toast('已加载当前地图区域的景点与美食', 'success');
  } catch (err) {
    if (requestId !== areaLoadSeq) return;
    state.scope = prev.scope;
    state.pois = prev.pois;
    state.area.key = prev.areaKey;
    state.area.center = prev.center;
    state.area.radius = prev.radius;
    state.area.exhausted = prev.exhausted;
    state.area.loadingMore = prev.loadingMore;
    state.area.loading = false;
    state.area.error = (err && err.message) || '当前区域加载失败';
    renderScopeBar();
    renderTabs();
    renderList();
    renderMarkers();
    if (!opts.silent) toast(`加载当前区域失败：${state.area.error}`, 'error');
  }
}

async function handleLoadMore() {
  if (state.scope !== 'area' || !state.area.key) return;
  const kind = state.category;
  if (kind !== 'sight' && kind !== 'food') return;
  if (state.area.loadingMore[kind] || state.area.exhausted[kind]) return;
  const key = state.area.key;
  const seqAtStart = areaLoadSeq;
  const listEl = $('#poiList');
  const keepScroll = listEl ? listEl.scrollTop : 0;
  state.area.loadingMore[kind] = true;
  renderList();
  if (listEl) listEl.scrollTop = keepScroll;
  try {
    const res = await loadMoreAreaKind(key, kind);
    if (seqAtStart !== areaLoadSeq || state.scope !== 'area' || state.area.key !== key) return;
    const entry = getAreaEntry(key);
    state.area.loadingMore[kind] = false;
    if (entry) {
      state.area.exhausted[kind] = !!res.exhausted;
      state.pois[kind] = entry.kinds[kind].items.slice();
    }
    const keep = listEl ? listEl.scrollTop : 0;
    renderTabs();
    renderList();
    if (listEl) listEl.scrollTop = keep;
    renderMarkers();
    if (res.error) toast(`加载更多失败：${res.error}`, 'error');
    else if (!res.added) toast('当前区域没有更多结果了', 'info');
  } catch (err) {
    if (seqAtStart !== areaLoadSeq) return;
    state.area.loadingMore[kind] = false;
    renderList();
    if (listEl) listEl.scrollTop = keepScroll;
    toast(`加载更多失败：${err.message || err}`, 'error');
  }
}

/* ---------- 城市加载 ---------- */
async function loadCity(city, opts = {}) {
  if (!city) return;
  const seq = ++cityLoadSeq;
  state.city = city;
  if (opts && opts.skipSave) writeStore(STORAGE_KEYS.city, state.city);
  else saveCity();
  state.loadingCity = true;
  state.cityError = null;
  state.category = 'sight';
  state.keyword = '';
  state.searchKeyword = '';
  state.searchLoading = false;
  state.searchResults = [];
  resetAreaState();
  clearAreaCache();
  state.cityPois = { sight: [], food: [] };
  state.pois = { sight: [], food: [] };
  state.selectedPoiId = null;
  state.detailPoi = null;
  state.homeEditing = false;
  state.homeResults = [];
  state.homeSearchKeyword = '';
  state.homeSearchLoading = false;
  $('#keywordInput').value = '';
  $('#keywordClear').hidden = true;
  $('#refreshCityBtn').classList.add('spinning');

  setMapLoading(true, `正在加载 ${city.name} 的景点与美食…`);
  renderCityHead();
  renderTabs();
  renderScopeBar();
  renderList();
  renderHomeCard();
  renderPlaceDetail();
  renderMarkers();
  renderRouteLines();
  map.setView([city.center[1], city.center[0]], 12, { animate: false });

  try {
    const [sight, food] = await Promise.all([fetchCityPois('sight', city), fetchCityPois('food', city)]);
    if (seq !== cityLoadSeq) return;
    state.cityPois = { sight, food };
    state.pois = { sight: sight.slice(), food: food.slice() };
    state.loadingCity = false;
    $('#refreshCityBtn').classList.remove('spinning');
    setMapLoading(false);
    renderCityHead();
    renderTabs();
    renderScopeBar();
    renderList();
    renderHomeCard();
    if (typeof renderChatQuick === 'function') renderChatQuick();
    renderMarkers();
    fitCityView();
    hideMapHintSoon();
    if (!sight.length && !food.length) toast(`没有在${city.name}找到景点或美食数据`, 'warn');
  } catch (err) {
    if (seq !== cityLoadSeq) return;
    state.loadingCity = false;
    state.cityError = err.message || '加载失败，请检查网络连接';
    $('#refreshCityBtn').classList.remove('spinning');
    setMapLoading(false);
    renderCityHead();
    renderTabs();
    renderScopeBar();
    renderList();
    renderHomeCard();
    renderMarkers();
    toast(`加载 ${city.name} 数据失败：${state.cityError}`, 'error');
  }
}

async function handleCitySearch(query) {
  const q = String(query || '').trim();
  if (!q) {
    toast('请输入要搜索的城市名称，例如：青岛', 'warn');
    return false;
  }
  const btn = $('#citySubmitBtn');
  btn.disabled = true;
  setMapLoading(true, `正在查找「${q}」…`);
  try {
    const resolved = await resolveCity(q);
    if (!resolved) {
      setMapLoading(false);
      $('#cityInput').value = state.city ? state.city.name : '';
      toast(`没有找到城市「${q}」，请检查名称是否正确`, 'error');
      return false;
    }
    await loadCity(resolved);
    return true;
  } catch (err) {
    setMapLoading(false);
    toast(`搜索城市失败：${err.message || err}`, 'error');
    return false;
  } finally {
    btn.disabled = false;
  }
}

function setCategory(tab) {
  if (!tab) return;
  state.category = tab;
  renderTabs();
  renderList();
  renderMarkers();
  $('#poiList').scrollTop = 0;
}

async function handleKeywordSearch() {
  const kw = $('#keywordInput').value.trim();
  if (!kw) {
    if (state.category === 'search') clearSearch();
    return;
  }
  if (!state.city) return;
  state.keyword = kw;
  state.searchKeyword = kw;
  state.category = 'search';
  state.searchLoading = true;
  state.searchResults = [];
  $('#keywordClear').hidden = false;
  renderTabs();
  renderList();
  try {
    const results = await searchPlaces(kw, state.city);
    state.searchResults = results;
  } catch (err) {
    state.searchResults = [];
    toast(`搜索失败：${err.message || err}`, 'error');
  }
  state.searchLoading = false;
  renderTabs();
  renderList();
  renderMarkers();
  if (state.searchResults.length) {
    const pts = state.searchResults.map((p) => [p.location[1], p.location[0]]);
    if (pts.length === 1) map.flyTo(pts[0], 15, { duration: 0.6 });
    else map.fitBounds(L.latLngBounds(pts).pad(0.15), { padding: [50, 50], maxZoom: 15, animate: true });
  } else {
    toast(`在${state.city.name}没有找到「${kw}」相关地点`, 'warn');
  }
}

function clearSearch() {
  state.keyword = '';
  state.searchKeyword = '';
  state.searchLoading = false;
  state.searchResults = [];
  $('#keywordInput').value = '';
  $('#keywordClear').hidden = true;
  state.category = 'sight';
  renderTabs();
  renderList();
  renderMarkers();
}

/* ---------- 右侧标签与固定侧栏详情 ---------- */
function switchRightTab(tab) {
  const target = (tab === 'detail' || tab === 'wish') ? tab : 'plan';
  state.rightTab = target;
  $$('#rightTabs .rtab').forEach((b) => b.classList.toggle('active', b.dataset.rtab === target));
  const views = { plan: $('#viewPlan'), wish: $('#viewWish'), detail: $('#viewDetail') };
  Object.keys(views).forEach((k) => {
    if (views[k]) views[k].hidden = k !== target;
  });
  if (target === 'detail' && !state.detailPoi) renderPlaceDetail();
  if (target === 'wish' && typeof renderWishCard === 'function') renderWishCard();
  if (typeof window.onRightTabChanged === 'function') {
    try { window.onRightTabChanged(target); } catch (err) { /* ignore */ }
  }
}

function renderPlaceDetail() {
  const wrap = $('#placeDetail');
  if (!wrap) return;
  const poi = state.detailPoi;
  if (!poi) {
    wrap.innerHTML = `
      <div class="side-detail-empty">
        <div class="state-icon">${ICONS.pinSm}</div>
        <h4>还没有选择地点</h4>
        <p>点击「探索」里的景点 / 美食卡片，或直接点击地图上的标记，详细介绍会显示在这里。</p>
      </div>`;
    return;
  }
  wrap.innerHTML = `<div class="detail-gallery" id="detailGallery"></div><div class="detail-body" id="detailBody"></div>`;
  renderDetailGallery();
  renderDetailBody();
}

function statCard(cls, icon, label, value) {
  return `<div class="stat-card">
    <div class="stat-icon ${cls}">${icon}</div>
    <div><small>${esc(label)}</small><strong title="${esc(value)}">${esc(value)}</strong></div>
  </div>`;
}

function infoRow(full, icon, label, value) {
  return `<div class="info-row${full ? ' full' : ''}">
    <span class="info-icon">${icon}</span>
    <span class="info-label">${esc(label)}</span>
    <span class="info-value">${esc(value)}</span>
  </div>`;
}

function renderDetailGallery() {
  const poi = state.detailPoi;
  if (!poi) return;
  const gal = $('#detailGallery');
  if (!gal) return;
  const photos = Array.isArray(poi.photos) ? poi.photos : [];
  const count = photos.length;
  const idx = count ? Math.min(Math.max(state.galleryIndex, 0), count - 1) : 0;
  const url = count ? photos[idx] : '';
  state.galleryIndex = idx;

  const tags = [];
  if (poi.keytag) tags.push(`<span class="caption-tag keytag">${esc(poi.keytag)}</span>`);
  if (poi.rating) tags.push(`<span class="caption-tag">★ ${esc(poi.rating)} 分</span>`);
  tags.push(`<span class="caption-tag">${esc(poi.typeName || categoryLabel(poi))}</span>`);

  gal.innerHTML = `
    <div class="gallery-main">
      ${photoFallbackHtml(poi.kind, true)}
      ${url ? `<img class="lazy-img" src="${esc(url)}" alt="${esc(poi.name)}" referrerpolicy="no-referrer" />` : ''}
    </div>
    ${count > 1 ? `
      <button class="gallery-nav prev" id="galleryPrev" title="上一张">${ICONS.chevronLeft}</button>
      <button class="gallery-nav next" id="galleryNext" title="下一张">${ICONS.chevronRight}</button>
      <div class="gallery-dots">${photos.map((_, i) => `<span class="${i === idx ? 'active' : ''}" data-index="${i}"></span>`).join('')}</div>
      <div class="gallery-photo-count">${idx + 1} / ${count}</div>` : ''}
    <div class="gallery-caption">
      <h2>${esc(poi.name)}</h2>
      <div class="caption-tags">${tags.join('')}</div>
    </div>`;
  bindImageFallbacks(gal);
}

function renderDetailBody() {
  const poi = state.detailPoi;
  if (!poi) return;
  const body = $('#detailBody');
  if (!body) return;
  const label = categoryLabel(poi);
  const note = state.notes[poi.id] || '';
  const days = state.plan.days;
  const selectedDayId = days.some((d) => d.id === state.detailDayId) ? state.detailDayId : (state.plan.activeDayId || (days[0] && days[0].id) || '');
  const dayOptions = days.length
    ? days.map((d, i) => `<option value="${esc(d.id)}" ${d.id === selectedDayId ? 'selected' : ''}>第 ${i + 1} 天 · ${esc(d.date)}</option>`).join('')
    : `<option value="">将自动创建第 1 天</option>`;

  const stats = [];
  if (poi.rating) stats.push(statCard('rating', ICONS.star, '高德评分', `${poi.rating} 分`));
  if (poi.cost) stats.push(statCard('cost', ICONS.wallet, poi.kind === 'food' ? '人均消费' : '参考票价', `¥${formatCost(poi.cost)}`));
  stats.push(statCard('type', ICONS.tag, '分类', poi.typeName || label));

  const fullAddr = [poi.pname, poi.cityname, poi.adname, poi.address].filter(Boolean).join(' ');
  const rows = [];
  rows.push(infoRow(true, ICONS.pinSm, '地址', fullAddr || '暂无地址信息'));
  if (poi.openTime) rows.push(infoRow(false, ICONS.clock, poi.kind === 'food' ? '营业时间' : '开放时间', poi.openTime));
  if (poi.businessArea) rows.push(infoRow(false, ICONS.compass, '所在片区', poi.businessArea));
  if (poi.tel) rows.push(infoRow(false, ICONS.phone, '联系电话', poi.tel));
  if (poi.typeFull) {
    const typeParts = Array.from(new Set(poi.typeFull.split(/[;；,，]/).map((s) => s.trim()).filter(Boolean)));
    rows.push(infoRow(true, ICONS.layers, '详细分类', typeParts.join(' / ')));
  }

  body.innerHTML = `
    <div class="detail-stats">${stats.join('')}</div>
    <div class="info-grid">${rows.join('')}</div>
    <div class="detail-section">
      <h4>${ICONS.book}${label}介绍</h4>
      <p class="intro-text">${esc(poi.intro || buildIntro(poi))}</p>
    </div>
    <div class="detail-section">
      <h4>${ICONS.edit}我的备注<span class="hint">仅保存在本机</span></h4>
      <textarea class="note-textarea" id="detailNote" placeholder="例如：需提前预约，建议傍晚来看日落…">${esc(note)}</textarea>
    </div>
    <div class="detail-footer">
      <label class="day-picker">加入行程
        <select id="detailDaySelect">${dayOptions}</select>
      </label>
      <div class="detail-footer-btns">
        <button class="btn-ghost" id="detailHomeBtn">${ICONS.home}设为根据地</button>
        <button class="btn-ghost wish-detail-btn" id="detailWishBtn">${ICONS.star}预选</button>
        <button class="btn-primary" id="detailAddBtn">${ICONS.plus}加入行程</button>
      </div>
    </div>`;
  state.detailDayId = selectedDayId || null;
  updateDetailAddState();
}

function refreshDetailDaySelect(selectedId) {
  const sel = $('#detailDaySelect');
  if (!sel) return;
  sel.innerHTML = state.plan.days
    .map((d, i) => `<option value="${esc(d.id)}">第 ${i + 1} 天 · ${esc(d.date)}</option>`)
    .join('');
  if (selectedId) sel.value = selectedId;
  if (!sel.value && state.plan.days[0]) sel.value = state.plan.days[0].id;
}

function updateDetailAddState() {
  const poi = state.detailPoi;
  if (!poi) return;
  const homeBtn = $('#detailHomeBtn');
  if (homeBtn) {
    const isHome = typeof isHomePoi === 'function' && isHomePoi(poi);
    homeBtn.disabled = isHome;
    homeBtn.innerHTML = isHome ? `${ICONS.check}已是根据地` : `${ICONS.home}设为根据地`;
  }
  const wishBtn = $('#detailWishBtn');
  if (wishBtn) {
    const wished = typeof isWished === 'function' && isWished(poi.id);
    wishBtn.classList.toggle('active', wished);
    wishBtn.innerHTML = wished ? `${ICONS.check}已预选` : `${ICONS.star}预选`;
    wishBtn.title = wished ? '点击移出预选清单' : '先加入预选清单，之后随时加入行程';
  }
  const sel = $('#detailDaySelect');
  const btn = $('#detailAddBtn');
  if (!sel || !btn) return;
  const day = state.plan.days.find((d) => d.id === sel.value);
  if (day && day.items.some((it) => it.id === poi.id)) {
    btn.disabled = true;
    btn.innerHTML = `${ICONS.check}已在当天行程`;
  } else {
    btn.disabled = false;
    btn.innerHTML = `${ICONS.plus}加入行程`;
  }
}

function openDetail(poi) {
  if (!poi) return;
  const target = findPoiById(poi.id) || poi;
  state.detailPoi = target;
  state.selectedPoiId = target.id;
  state.galleryIndex = 0;
  state.detailDayId = state.plan.activeDayId || (state.plan.days[0] && state.plan.days[0].id) || null;
  switchRightTab('detail');
  renderPlaceDetail();
  clearTimeout(areaLoadTimer);
  if (Array.isArray(target.location) && isFinite(target.location[1])) {
    const zoom = Math.min(Math.max(map.getZoom(), 14), 16);
    map.flyTo([target.location[1], target.location[0]], zoom, { duration: 0.6 });
    showPoiPopup(target);
  }
  renderMarkers();
  renderList();
}

function handleDetailAdd() {
  const poi = state.detailPoi;
  if (!poi) return;
  const sel = $('#detailDaySelect');
  let dayId = sel ? sel.value : '';
  if (!dayId) {
    const day = addDay({ silent: true });
    dayId = day.id;
    refreshDetailDaySelect(dayId);
  }
  const ok = addToDay(poi, dayId);
  if (ok) {
    state.detailDayId = dayId;
    refreshDetailDaySelect(dayId);
    updateDetailAddState();
  }
}

/* ---------- 离线体验授权（一机一码） ---------- */
let appDataStarted = false;
let licenseTimer = null;

function renderLicenseUI() {
  const st = state.license;
  const badge = $('#licenseBadge');
  if (st && st.valid) {
    const name = st.name || '体验用户';
    if (badge) {
      badge.hidden = false;
      badge.textContent = `被授权：${name}`;
      badge.title = '点击查看授权信息、修改或续期授权';
    }
  } else if (badge) {
    badge.hidden = true;
  }
}

function showLicenseGate(st, opts = {}) {
  const modal = $('#licenseModal');
  if (!modal) return;
  const wasHidden = modal.hidden;
  modal.hidden = false;
  const title = $('#licenseModalTitle');
  const desc = $('#licenseModalDesc');
  const codeEl = $('#licenseDeviceCode');
  const input = $('#licenseCodeInput');
  const status = $('#licenseStatus');
  const closeBtn = $('#licenseModalClose');
  const cancelBtn = $('#licenseCancelBtn');
  const activateBtn = $('#licenseActivateBtn');
  const editing = !!(opts.editing && st && st.valid);
  if (codeEl) codeEl.textContent = st.deviceCode || '----';
  if (editing) {
    const expiresAt = st.expiresAt || st.exp;
    const remain = st.remaining ? `（${st.remaining}）` : '';
    if (title) title.textContent = '修改 / 续期授权';
    if (desc) desc.textContent = `当前被授权：${st.name}，有效期至 ${expiresAt}${remain}。粘贴新的激活码即可修改被授权人或有效期（可延长或缩短）。`;
    if (status) {
      status.textContent = '如需调整有效期，请用注册工具重新生成激活码，再粘贴到下方。';
      status.className = 'key-modal-status';
    }
    if (closeBtn) closeBtn.hidden = false;
    if (cancelBtn) cancelBtn.hidden = false;
    if (activateBtn) activateBtn.textContent = '更新激活码';
    if (input) input.placeholder = '粘贴新的激活码（LVTU1 开头）';
  } else {
    if (title) {
      title.textContent = st.reason === 'expired'
        ? '体验授权已到期'
        : (st.reason === 'clock_rollback' ? '系统时间异常' : (st.reason === 'invalid' ? '激活信息无效' : '激活体验授权'));
    }
    if (desc) {
      desc.textContent = st.reason === 'expired'
        ? `当前设备的体验授权已于 ${st.expiresAt || st.exp} 到期，请把下方设备码发给作者获取新的激活码。`
        : (st.reason === 'clock_rollback'
          ? '检测到系统时间被调回，请先把系统时间恢复到正确日期，再点击激活。'
          : (st.reason === 'invalid'
            ? '本机保存的激活信息无效，请重新粘贴作者提供的激活码。'
            : '本软件为个人体验版本，需要先激活后使用。请把下方设备码发给作者，换取专属激活码。'));
    }
    if (status) {
      status.textContent = st.error || '';
      status.className = `key-modal-status${st.error ? ' error' : ''}`;
    }
    if (closeBtn) closeBtn.hidden = true;
    if (cancelBtn) cancelBtn.hidden = true;
    if (activateBtn) activateBtn.textContent = '激活并开始使用';
    if (input) input.placeholder = '粘贴作者发给你的激活码（LVTU1 开头）';
  }
  if (input && (opts.initial || wasHidden)) input.value = '';
}

function openLicenseModalForEdit() {
  if (!state.license || !state.license.valid) return;
  showLicenseGate(state.license, { initial: true, editing: true });
}

function closeLicenseModal() {
  if (!state.license || !state.license.valid) return;
  const modal = $('#licenseModal');
  if (modal) modal.hidden = true;
}

async function refreshLicenseGate() {
  if (!window.licenseApi || typeof window.licenseApi.status !== 'function') {
    return { ok: true, valid: true, reason: 'dev' };
  }
  try {
    const st = await window.licenseApi.status();
    if (!st || !st.ok) return null;
    state.license = st;
    renderLicenseUI();
    const modal = $('#licenseModal');
    if (!st.valid) {
      if (!modal || modal.hidden) showLicenseGate(st, { initial: true });
      else showLicenseGate(st, { initial: false });
    } else if (modal) {
      modal.hidden = true;
    }
    return st;
  } catch (err) {
    return null;
  }
}

function copyTextToClipboard(text) {
  const value = String(text || '');
  if (!value) return Promise.resolve(false);
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    return navigator.clipboard.writeText(value).then(() => true).catch(() => false);
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return Promise.resolve(ok);
  } catch (err) {
    return Promise.resolve(false);
  }
}

async function activateLicenseFromModal() {
  const input = $('#licenseCodeInput');
  const status = $('#licenseStatus');
  const btn = $('#licenseActivateBtn');
  const wasEditing = !!(state.license && state.license.valid);
  const code = String((input && input.value) || '').trim();
  if (!code) {
    if (status) { status.textContent = '请先粘贴作者发给你的激活码'; status.className = 'key-modal-status error'; }
    if (input) input.focus();
    return;
  }
  if (!window.licenseApi || typeof window.licenseApi.activate !== 'function') {
    if (status) { status.textContent = '当前环境不支持激活'; status.className = 'key-modal-status error'; }
    return;
  }
  if (btn) { btn.disabled = true; btn.textContent = '正在验证…'; }
  if (status) { status.textContent = '正在验证激活码…'; status.className = 'key-modal-status'; }
  try {
    const res = await window.licenseApi.activate(code);
    if (!res || !res.ok || !res.valid) {
      if (status) { status.textContent = (res && res.error) || '激活失败，请检查激活码'; status.className = 'key-modal-status error'; }
      return;
    }
    state.license = res;
    renderLicenseUI();
    const modal = $('#licenseModal');
    if (modal) modal.hidden = true;
    toast(`激活成功 · 被授权：${res.name}，有效期至 ${res.expiresAt || res.exp}`, 'success');
    await afterLicenseReady();
  } catch (err) {
    if (status) { status.textContent = `激活失败：${err.message || err}`; status.className = 'key-modal-status error'; }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = wasEditing ? '更新激活码' : '激活并开始使用'; }
  }
}

async function afterLicenseReady() {
  const keySt = await refreshAmapKeyStatus();
  if (keySt && keySt.bound && !appDataStarted) {
    appDataStarted = true;
    if (state.city) {
      loadCity(state.city);
      if (state.plan.days.some((d) => d.items.length >= 1)) requestReplan({});
    } else {
      renderCityHead();
      renderTabs();
      renderScopeBar();
      renderList();
    }
  }
}

function startLicenseWatch() {
  if (licenseTimer) clearInterval(licenseTimer);
  licenseTimer = setInterval(async () => {
    if (!state.license || !state.license.valid) return;
    try {
      const st = await window.licenseApi.status();
      if (!st || !st.ok) return;
      state.license = st;
      renderLicenseUI();
      if (!st.valid) showLicenseGate(st, { initial: false });
    } catch (err) { /* 忽略轮询异常 */ }
  }, 60000);
}

/* ---------- 高德 Key 绑定 ---------- */
function renderAmapKeyStatus() {
  const btn = $('#amapKeyBtn');
  const txt = $('#amapKeyText');
  if (!btn || !txt) return;
  const st = state.amapKeyStatus;
  if (st && st.bound) {
    btn.classList.add('bound');
    txt.textContent = '高德 Key · 已绑定';
    btn.title = `已绑定自定义 Key（${st.masked}），点击更换`;
  } else {
    btn.classList.remove('bound');
    txt.textContent = '配置高德 Key';
    btn.title = '点击填写自己的高德 Web 服务 Key';
  }
}

async function refreshAmapKeyStatus() {
  if (!window.amapApi || typeof window.amapApi.keyStatus !== 'function') return null;
  try {
    const st = await window.amapApi.keyStatus();
    if (!st || !st.ok) return null;
    state.amapKeyStatus = st;
    renderAmapKeyStatus();
    if (!st.bound) openKeyModal({ first: true });
    return st;
  } catch (err) {
    return null;
  }
}

function openKeyModal(opts = {}) {
  const modal = $('#keyModal');
  if (!modal) return;
  const st = state.amapKeyStatus || { bound: false, masked: '' };
  const title = $('#keyModalTitle');
  const desc = $('#keyModalDesc');
  const input = $('#keyModalInput');
  const status = $('#keyModalStatus');
  const closeBtn = $('#keyModalClose');
  const cancelBtn = $('#keyModalCancelBtn');
  const saveBtn = $('#keyModalSaveBtn');
  modal.hidden = false;
  if (input) input.value = '';
  if (status) {
    status.textContent = st.bound ? `当前已绑定自定义 Key：${st.masked}` : '尚未配置高德 Key，请先填入自己的 Key';
    status.className = 'key-modal-status';
  }
  if (st.bound) {
    modal.classList.remove('mandatory');
    if (title) title.textContent = '更换高德 Key';
    if (desc) desc.textContent = '输入新的高德 Web 服务 Key 并验证通过后，将切换为新的 Key。';
    if (closeBtn) closeBtn.hidden = false;
    if (cancelBtn) cancelBtn.hidden = false;
    if (saveBtn) saveBtn.textContent = '更换并验证';
  } else {
    modal.classList.add('mandatory');
    if (title) title.textContent = '首次使用：配置你的高德 Key';
    if (desc) desc.textContent = '软件不内置公共 Key，需要先绑定你自己的高德 Web 服务 Key，才能搜索周边景点、美食并规划路线。';
    if (closeBtn) closeBtn.hidden = true;
    if (cancelBtn) cancelBtn.hidden = true;
    if (saveBtn) saveBtn.textContent = '验证并开始使用';
  }
  setTimeout(() => { try { if (input) input.focus(); } catch (err) { /* ignore */ } }, 50);
}

function closeKeyModal() {
  const st = state.amapKeyStatus;
  if (!st || !st.bound) return;
  const modal = $('#keyModal');
  if (modal) modal.hidden = true;
}

function reloadAfterKeyChange() {
  if (typeof poiCache !== 'undefined') poiCache.clear();
  if (typeof basePickCache !== 'undefined') basePickCache.clear();
  if (typeof clearAreaCache === 'function') clearAreaCache();
  if (typeof routeCache !== 'undefined') routeCache.clear();
  if (typeof distCache !== 'undefined') distCache.clear();
  appDataStarted = true;
  if (state.city) {
    loadCity(state.city);
    if (state.plan.days.some((d) => d.items.length >= 1)) requestReplan({});
  } else {
    renderCityHead();
    renderTabs();
    renderScopeBar();
    renderList();
  }
}

async function saveAmapKeyFromModal() {
  const input = $('#keyModalInput');
  const status = $('#keyModalStatus');
  const saveBtn = $('#keyModalSaveBtn');
  const key = String((input && input.value) || '').trim();
  if (!key) {
    if (status) { status.textContent = '请先粘贴你的高德 Web 服务 Key'; status.className = 'key-modal-status error'; }
    if (input) input.focus();
    return;
  }
  if (!window.amapApi || typeof window.amapApi.setKey !== 'function') {
    if (status) { status.textContent = '当前环境不支持保存 Key'; status.className = 'key-modal-status error'; }
    return;
  }
  if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = '正在验证…'; }
  if (status) { status.textContent = '正在向高德验证 Key，请稍候…'; status.className = 'key-modal-status'; }
  try {
    const res = await window.amapApi.setKey(key);
    if (!res || !res.ok) {
      if (status) { status.textContent = (res && res.error) || '保存失败，请检查 Key 是否正确'; status.className = 'key-modal-status error'; }
      return;
    }
    state.amapKeyStatus = res;
    renderAmapKeyStatus();
    closeKeyModal();
    toast('高德 Key 验证成功，正在加载数据', 'success');
    reloadAfterKeyChange();
  } catch (err) {
    if (status) { status.textContent = `保存失败：${err.message || err}`; status.className = 'key-modal-status error'; }
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = state.amapKeyStatus && state.amapKeyStatus.bound ? '更换并验证' : '验证并开始使用';
    }
  }
}

/* ---------- 检查更新（GitHub Releases） ---------- */
let lastUpdateInfo = null;

function openUpdateModal(info) {
  const modal = $('#updateModal');
  if (!modal) return;
  const title = $('#updateModalTitle');
  const versions = $('#updateVersions');
  const notes = $('#updateNotes');
  const hint = $('#updateHint');
  const dl = $('#updateDownloadBtn');
  if (title) title.textContent = info.releaseName ? `发现新版本 ${info.latestVersion}` : '发现新版本';
  if (versions) {
    versions.textContent = `当前版本 V${info.currentVersion} → 最新版本 V${info.latestVersion}${info.publishedAt ? ` · 发布于 ${String(info.publishedAt).slice(0, 10)}` : ''}`;
  }
  if (notes) notes.textContent = info.notes ? String(info.notes).slice(0, 4000) : '作者没有填写更新说明。';
  if (dl) dl.hidden = !(info.installerAsset && info.installerAsset.url);
  if (hint) hint.textContent = '下载 Android 安装包（APK）后按系统提示安装即可，原有高德 Key、授权信息、本机行程与预选清单都会保留。';
  modal.hidden = false;
}

async function checkForUpdates() {
  const btn = $('#checkUpdateBtn');
  const txt = $('#checkUpdateText');
  if (!window.updateApi || typeof window.updateApi.check !== 'function') {
    toast('当前环境不支持检查更新', 'warn');
    return;
  }
  if (btn && btn.disabled) return;
  if (btn) btn.disabled = true;
  if (txt) txt.textContent = '检查中…';
  try {
    const res = await window.updateApi.check();
    if (!res || res.ok === false) {
      toast((res && res.error) || '检查更新失败', res && res.unconfigured ? 'warn' : 'error');
      return;
    }
    if (res.hasUpdate) {
      lastUpdateInfo = res;
      openUpdateModal(res);
    } else {
      toast(`当前已是最新版本 V${res.currentVersion}`, 'success');
    }
  } catch (err) {
    toast(`检查更新失败：${err.message || err}`, 'error');
  } finally {
    if (btn) btn.disabled = false;
    if (txt) txt.textContent = '检查更新';
  }
}

async function openUpdateLink(url) {
  if (!url) return;
  if (!window.updateApi || typeof window.updateApi.openExternal !== 'function') {
    window.open(url, '_blank');
    return;
  }
  const res = await window.updateApi.openExternal(url);
  if (res && res.ok === false) toast(res.error || '打开链接失败', 'error');
}

/* ---------- 事件绑定 ---------- */
function bindEvents() {
  // 体验授权激活 / 修改续期
  $('#licenseActivateBtn').addEventListener('click', activateLicenseFromModal);
  $('#licenseBadge').addEventListener('click', openLicenseModalForEdit);
  $('#licenseModalClose').addEventListener('click', closeLicenseModal);
  $('#licenseCancelBtn').addEventListener('click', closeLicenseModal);
  $('#copyDeviceCodeBtn').addEventListener('click', async () => {
    const code = (state.license && state.license.deviceCode) || ($('#licenseDeviceCode') && $('#licenseDeviceCode').textContent) || '';
    const ok = await copyTextToClipboard(code);
    toast(ok ? '设备码已复制，发给作者即可获取激活码' : '复制失败，请手动选中复制设备码', ok ? 'success' : 'warn');
  });
  $('#licenseCodeInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      activateLicenseFromModal();
    }
  });

  // 高德 Key 绑定与更换
  $('#amapKeyBtn').addEventListener('click', () => openKeyModal());
  $('#keyModalClose').addEventListener('click', () => closeKeyModal());
  $('#keyModalCancelBtn').addEventListener('click', () => closeKeyModal());
  $('#keyModalSaveBtn').addEventListener('click', saveAmapKeyFromModal);
  $('#keyModalInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      saveAmapKeyFromModal();
    }
  });
  $('#keyModal').addEventListener('click', (e) => {
    if (e.target === $('#keyModal')) closeKeyModal();
  });
  document.addEventListener('keydown', (e) => {
    const modal = $('#keyModal');
    if (e.key === 'Escape' && modal && !modal.hidden) closeKeyModal();
    const um = $('#updateModal');
    if (e.key === 'Escape' && um && !um.hidden) um.hidden = true;
    const hm = $('#helpModal');
    if (e.key === 'Escape' && hm && !hm.hidden) hm.hidden = true;
  });

  // 使用帮助
  const closeHelpModal = () => { const hm = $('#helpModal'); if (hm) hm.hidden = true; };
  $('#openHelpBtn').addEventListener('click', () => { const hm = $('#helpModal'); if (hm) hm.hidden = false; });
  $('#helpModalClose').addEventListener('click', closeHelpModal);
  $('#helpModalOk').addEventListener('click', closeHelpModal);
  $('#helpModal').addEventListener('click', (e) => {
    if (e.target === $('#helpModal')) closeHelpModal();
  });
  $('#helpGithubBtn').addEventListener('click', () => {
    openUpdateLink('https://github.com/sbit-clude/lvtur-tourist-map');
  });

  // 检查更新
  $('#checkUpdateBtn').addEventListener('click', checkForUpdates);
  $('#updateModalClose').addEventListener('click', () => { $('#updateModal').hidden = true; });
  $('#updateModal').addEventListener('click', (e) => {
    if (e.target === $('#updateModal')) $('#updateModal').hidden = true;
  });
  $('#updateDownloadBtn').addEventListener('click', () => {
    if (lastUpdateInfo && lastUpdateInfo.installerAsset) openUpdateLink(lastUpdateInfo.installerAsset.url);
  });
  $('#updateReleaseBtn').addEventListener('click', () => {
    if (lastUpdateInfo && lastUpdateInfo.releaseUrl) openUpdateLink(lastUpdateInfo.releaseUrl);
  });


  // 城市搜索
  $('#cityForm').addEventListener('submit', (e) => {
    e.preventDefault();
    handleCitySearch($('#cityInput').value);
  });
  $('#welcomeCityForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = $('#welcomeCityInput').value;
    $('#cityInput').value = q;
    handleCitySearch(q);
  });

  $('#refreshCityBtn').addEventListener('click', () => {
    if (!state.city) {
      toast('请先在上方搜索一个城市', 'warn');
      if ($('#cityInput')) $('#cityInput').focus();
      return;
    }
    if (state.loadingCity) return;
    const code = cityQueryCode(state.city);
    poiCache.delete('sight:' + code);
    poiCache.delete('food:' + code);
    loadCity(state.city);
  });

  // 类别标签
  $('#categoryTabs').addEventListener('click', (e) => {
    const tab = e.target.closest('.tab');
    if (!tab || tab.hidden) return;
    setCategory(tab.dataset.tab);
  });

  // 城市内关键词搜索
  $('#keywordBtn').addEventListener('click', handleKeywordSearch);
  $('#keywordInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleKeywordSearch();
    }
  });
  $('#keywordInput').addEventListener('input', () => {
    $('#keywordClear').hidden = !$('#keywordInput').value.trim();
  });
  $('#keywordClear').addEventListener('click', () => {
    $('#keywordInput').value = '';
    $('#keywordClear').hidden = true;
    if (state.category === 'search') clearSearch();
    $('#keywordInput').focus();
  });

  // 可视区域范围栏
  $('#scopeAreaBtn').addEventListener('click', () => {
    const sameArea = state.scope === 'area' && !isAreaMoved();
    loadViewportArea({ auto: false, force: sameArea });
  });
  $('#scopeCityBtn').addEventListener('click', setScopeCity);

  // 左侧列表：点击卡片 → 地图定位 + 右侧详情；点击「+行程」→ 加入行程
  $('#poiList').addEventListener('click', (e) => {
    if (e.target.closest('[data-action="retry-city"]')) {
      loadCity(state.city);
      return;
    }
    if (e.target.closest('[data-action="load-more"]')) {
      handleLoadMore();
      return;
    }
    if (e.target.closest('[data-action="refresh-area"]')) {
      loadViewportArea({ auto: false, force: true });
      return;
    }
    const card = e.target.closest('.poi-card');
    if (!card) return;
    const poi = findPoiById(card.dataset.id);
    if (!poi) return;
    if (e.target.closest('[data-action="wish"]')) {
      e.stopPropagation();
      if (typeof toggleWishlist === 'function') toggleWishlist(poi);
      return;
    }
    if (e.target.closest('[data-action="add"]')) {
      e.stopPropagation();
      addToDay(poi);
      return;
    }
    openDetail(poi);
  });

  // 右侧标签切换
  $('#rightTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.rtab');
    if (!btn) return;
    switchRightTab(btn.dataset.rtab);
  });

  // 根据地卡片
  const homeCard = $('#homeCard');
  homeCard.addEventListener('click', (e) => {
    if (e.target.closest('#homeSearchBtn')) {
      searchHomePlaces();
      return;
    }
    const res = e.target.closest('.home-result');
    if (res) {
      const poi = state.homeResults[Number(res.dataset.homeIdx) || 0];
      if (poi) setHome(poi);
      return;
    }
    if (e.target.closest('#homeEditBtn')) {
      state.homeEditing = true;
      state.homeResults = [];
      state.homeSearchKeyword = '';
      renderHomeCard();
      const input = $('#homeSearchInput');
      if (input) input.focus();
      return;
    }
    if (e.target.closest('#homeClearBtn')) {
      clearHome();
      return;
    }
    if (e.target.closest('#homeCancelEditBtn')) {
      state.homeEditing = false;
      state.homeResults = [];
      state.homeSearchKeyword = '';
      state.homeSearchLoading = false;
      renderHomeCard();
    }
  });
  homeCard.addEventListener('keydown', (e) => {
    if (e.target && e.target.id === 'homeSearchInput' && e.key === 'Enter') {
      e.preventDefault();
      searchHomePlaces();
    }
  });

  // 地图图例
  $('#mapLegend').addEventListener('click', (e) => {
    const chip = e.target.closest('.legend-chip');
    if (!chip) return;
    const layer = chip.dataset.layer;
    if (!layer) return;
    state.visible[layer] = !state.visible[layer];
    renderLegend();
    renderMarkers();
    renderRouteLines();
  });

  // 预选清单卡片
  const wishCard = $('#wishCard');
  if (wishCard) {
    wishCard.addEventListener('click', (e) => {
      if (e.target.closest('#wishClearBtn')) {
        if (!state.wishlist.length) return;
        state.wishlist = [];
        saveWishlist();
        if (typeof updateWishUI === 'function') updateWishUI();
        toast('已清空预选清单', 'info');
        return;
      }
      const itemEl = e.target.closest('.wish-item');
      if (!itemEl) return;
      const id = itemEl.dataset.wishId;
      const wish = (state.wishlist || []).find((w) => w.id === id);
      if (!wish) return;
      if (e.target.closest('[data-action="wish-remove"]')) {
        if (typeof removeWishItem === 'function') removeWishItem(id);
        return;
      }
      if (e.target.closest('[data-action="wish-add"]')) {
        const day = typeof wishTargetDay === 'function' ? wishTargetDay() : null;
        if (typeof addWishItemToDay === 'function') addWishItemToDay(id, day ? day.id : null);
        return;
      }
      if (e.target.closest('[data-action="wish-open"]')) {
        openDetail(wish);
      }
    });
    wishCard.addEventListener('change', (e) => {
      if (e.target.id === 'wishDaySelect') {
        state.wishDayId = e.target.value || null;
        if (typeof renderWishCard === 'function') renderWishCard();
      }
    });
  }

  // 地图操作按钮
  $('#fitCityBtn').addEventListener('click', fitCityView);
  $('#fitRouteBtn').addEventListener('click', () => fitDayView());
  map.on('click', (e) => {
    const hint = $('#mapHint');
    if (hint) hint.classList.add('hide');
    const oe = e.originalEvent;
    const target = oe && oe.target;
    if (target && target.closest && target.closest('.leaflet-marker-pane, .leaflet-tooltip-pane, .leaflet-tooltip, .leaflet-popup-pane, .leaflet-control, .route-line, .route-arrow-wrap, .leaflet-marker-icon')) return;
    if (typeof snapCustomMarker === 'function' && snapCustomMarker(e.latlng, oe)) return;
    const hasRoutes = !!(state.routes && Object.keys(state.routes).length);
    if (hasRoutes && typeof hitRouteAt === 'function' && hitRouteAt(e.latlng, 16)) return;
    if (state.loadingCity) return;
    if (typeof pickBaseMapPoi === 'function') pickBaseMapPoi(e.latlng);
  });

  // 地图移动/缩放后不再自动请求周边搜索，只更新范围栏提示，由用户主动点击「加载此区域」
  map.on('moveend zoomend', () => renderScopeBar());

  // 行程工具栏
  $('#addDayBtn').addEventListener('click', () => addDay());
  $('#clearPlanBtn').addEventListener('click', clearPlan);
  $('#importProjectBtn').addEventListener('click', importProjectFile);
  $('#exportProjectBtn').addEventListener('click', exportProjectFile);
  $('#changeProjectPathBtn').addEventListener('click', changeProjectPathFile);

  const planDaysEl = $('#planDays');
  let planDropAt = 0;
  let planPointer = null;

  const clearPlanDropMarks = () => {
    $$('#planDays .plan-item.drop-before, #planDays .plan-item.drop-after').forEach((el) => {
      el.classList.remove('drop-before', 'drop-after');
    });
  };
  const cleanupPlanPointerDrag = () => {
    clearPlanDropMarks();
    if (window.__planDragGhost) {
      window.__planDragGhost.remove();
      window.__planDragGhost = null;
    }
    $$('#planDays .plan-item.dragging').forEach((el) => el.classList.remove('dragging'));
    document.body.classList.remove('plan-dragging');
    window.removeEventListener('pointermove', onPlanPointerMove);
    window.removeEventListener('pointerup', onPlanPointerUp);
    window.removeEventListener('pointercancel', onPlanPointerCancel);
    planPointer = null;
  };

  function updatePlanDropTarget(clientX, clientY) {
    if (!planPointer) return;
    const containerRect = planDaysEl.getBoundingClientRect();
    // 拖到上下边缘时自动滚动行程列表
    if (clientY < containerRect.top + 38) planDaysEl.scrollTop -= 14;
    else if (clientY > containerRect.bottom - 38) planDaysEl.scrollTop += 14;

    clearPlanDropMarks();
    planPointer.targetDayId = null;
    planPointer.targetItemId = null;
    planPointer.placeAfter = false;
    let bestEl = null;
    let bestDist = Infinity;
    $$('#planDays .plan-item').forEach((el) => {
      if (el === planPointer.itemEl) return;
      const rect = el.getBoundingClientRect();
      if (rect.bottom < containerRect.top || rect.top > containerRect.bottom) return;
      const cy = rect.top + rect.height / 2;
      const dist = Math.abs(clientY - cy);
      if (dist < bestDist) {
        bestDist = dist;
        bestEl = el;
      }
    });
    if (bestEl) {
      const rect = bestEl.getBoundingClientRect();
      const after = clientY > rect.top + rect.height / 2;
      const card = bestEl.closest('.day-card');
      planPointer.targetDayId = card ? card.dataset.dayId : null;
      planPointer.targetItemId = bestEl.dataset.itemId;
      planPointer.placeAfter = after;
      bestEl.classList.add(after ? 'drop-after' : 'drop-before');
      return;
    }
    // 拖到某一天空白区域：追加到该天最后
    const elAt = document.elementFromPoint(clientX, clientY);
    const card = elAt && elAt.closest ? elAt.closest('.day-card') : null;
    if (card && card.dataset.dayId !== planPointer.fromDayId) {
      planPointer.targetDayId = card.dataset.dayId;
    }
  }

  function onPlanPointerMove(e) {
    if (!planPointer || e.pointerId !== planPointer.pointerId) return;
    if (!planPointer.dragging) {
      const dx = e.clientX - planPointer.startX;
      const dy = e.clientY - planPointer.startY;
      if (Math.hypot(dx, dy) < 6) return;
      planPointer.dragging = true;
      planPointer.itemEl.classList.add('dragging');
      document.body.classList.add('plan-dragging');
      const rect = planPointer.itemEl.getBoundingClientRect();
      const ghost = planPointer.itemEl.cloneNode(true);
      ghost.classList.remove('dragging', 'drop-before', 'drop-after');
      ghost.classList.add('plan-drag-ghost');
      ghost.style.width = `${Math.max(180, rect.width)}px`;
      document.body.appendChild(ghost);
      window.__planDragGhost = ghost;
      planPointer.ghost = ghost;
    }
    e.preventDefault();
    const g = planPointer.ghost;
    if (g) {
      g.style.left = `${e.clientX - planPointer.offsetX}px`;
      g.style.top = `${e.clientY - planPointer.offsetY}px`;
    }
    updatePlanDropTarget(e.clientX, e.clientY);
  }

  function onPlanPointerUp(e) {
    if (!planPointer || (e.pointerId !== undefined && e.pointerId !== planPointer.pointerId)) return;
    const drag = planPointer;
    if (!drag.dragging) {
      cleanupPlanPointerDrag();
      return;
    }
    const fromDayId = drag.fromDayId;
    const itemId = drag.itemId;
    const targetDayId = drag.targetDayId;
    const targetItemId = drag.targetItemId;
    const placeAfter = drag.placeAfter;
    cleanupPlanPointerDrag();
    planDropAt = Date.now();
    const fromDay = state.plan.days.find((d) => d.id === fromDayId);
    if (!fromDay) return;
    const idx = fromDay.items.findIndex((it) => it.id === itemId);
    if (idx < 0) return;
    const beforeOrder = fromDay.items.map((it) => it.id).join('|');
    let toDay = state.plan.days.find((d) => d.id === targetDayId);
    const dragged = fromDay.items[idx];
    if (targetItemId && toDay) {
      fromDay.items.splice(idx, 1);
      const tIdx = toDay.items.findIndex((it) => it.id === targetItemId);
      if (tIdx < 0) {
        fromDay.items.splice(idx, 0, dragged);
        return;
      }
      toDay.items.splice(placeAfter ? tIdx + 1 : tIdx, 0, dragged);
    } else if (toDay && toDay.id !== fromDayId) {
      fromDay.items.splice(idx, 1);
      toDay.items.push(dragged);
    } else {
      return;
    }
    if (toDay.id === fromDay.id && toDay.items.map((it) => it.id).join('|') === beforeOrder) return;
    state.plan.activeDayId = toDay.id;
    savePlan();
    renderPlan();
    renderMarkers();
    renderRouteLines();
    if (toDay.id === fromDayId) requestReplan({ dayId: toDay.id });
    else requestReplan({});
  }

  function onPlanPointerCancel() {
    cleanupPlanPointerDrag();
  }

  planDaysEl.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch' || e.pointerType === 'pen') return;
    if (planPointer || (e.button !== undefined && e.button !== 0) || e.isPrimary === false) return;
    if (e.target.closest('button, input, select, textarea, .plan-leg, .plan-item-actions')) return;
    const item = e.target.closest('.plan-item');
    if (!item) return;
    const dayCard = item.closest('.day-card');
    if (!dayCard) return;
    const rect = item.getBoundingClientRect();
    planPointer = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
      fromDayId: dayCard.dataset.dayId,
      itemId: item.dataset.itemId,
      itemEl: item,
      dragging: false,
      ghost: null,
      targetDayId: null,
      targetItemId: null,
      placeAfter: false
    };
    window.addEventListener('pointermove', onPlanPointerMove);
    window.addEventListener('pointerup', onPlanPointerUp);
    window.addEventListener('pointercancel', onPlanPointerCancel);
  });

  planDaysEl.addEventListener('click', (e) => {
    if (planDropAt && Date.now() - planDropAt < 280) {
      planDropAt = 0;
      return;
    }
    const dayCard = e.target.closest('.day-card');
    if (!dayCard) return;
    const dayId = dayCard.dataset.dayId;
    const actionEl = e.target.closest('[data-action]');
    if (actionEl) {
      const action = actionEl.dataset.action;
      if (action === 'remove-day') {
        e.stopPropagation();
        removeDay(dayId);
        return;
      }
      if (action === 'fit-day') {
        e.stopPropagation();
        fitDayView(dayId);
        return;
      }
      if (action === 'export-day-image') {
        e.stopPropagation();
        exportDayRouteImage(dayId);
        return;
      }
      if (action === 'export-day-doc') {
        e.stopPropagation();
        exportDayRouteDocument(dayId);
        return;
      }
      if (action === 'focus-leg') {
        const legIdx = Number(actionEl.dataset.legIndex);
        if (isFinite(legIdx)) focusLeg(dayId, legIdx);
        return;
      }
      const itemEl = actionEl.closest('.plan-item');
      if (!itemEl) return;
      const itemId = itemEl.dataset.itemId;
      if (action === 'open-item') {
        focusPlanItem(dayId, itemId);
        return;
      }
      if (action === 'move-up') {
        e.stopPropagation();
        moveItem(dayId, itemId, -1);
        return;
      }
      if (action === 'move-down') {
        e.stopPropagation();
        moveItem(dayId, itemId, 1);
        return;
      }
      if (action === 'remove-item') {
        e.stopPropagation();
        removeItem(dayId, itemId);
        return;
      }
      return;
    }
    if (e.target.closest('input, select, textarea')) return;
    setActiveDay(dayId);
  });

  planDaysEl.addEventListener('change', (e) => {
    const dayCard = e.target.closest('.day-card');
    if (!dayCard) return;
    const day = state.plan.days.find((d) => d.id === dayCard.dataset.dayId);
    if (!day) return;
    if (e.target.classList.contains('day-date')) {
      day.date = e.target.value || day.date;
      savePlan();
      renderPlan();
    } else if (e.target.classList.contains('day-time')) {
      day.startTime = e.target.value || '09:00';
      savePlan();
      renderPlan();
    }
  });

  // 右侧地点详情（固定面板，无遮罩）
  const placeDetail = $('#placeDetail');
  placeDetail.addEventListener('click', (e) => {
    const poi = state.detailPoi;
    if (e.target.closest('#detailAddBtn')) {
      handleDetailAdd();
      return;
    }
    if (e.target.closest('#detailHomeBtn')) {
      if (poi) setHome(poi);
      return;
    }
    if (e.target.closest('#detailWishBtn')) {
      if (poi && typeof toggleWishlist === 'function') toggleWishlist(poi);
      return;
    }
    if (!poi || !poi.photos || poi.photos.length < 2) return;
    const count = poi.photos.length;
    if (e.target.closest('#galleryPrev')) {
      state.galleryIndex = (state.galleryIndex - 1 + count) % count;
      renderDetailGallery();
    } else if (e.target.closest('#galleryNext')) {
      state.galleryIndex = (state.galleryIndex + 1) % count;
      renderDetailGallery();
    } else {
      const dot = e.target.closest('.gallery-dots span');
      if (dot) {
        state.galleryIndex = Number(dot.dataset.index) || 0;
        renderDetailGallery();
      }
    }
  });
  placeDetail.addEventListener('change', (e) => {
    if (e.target.id === 'detailDaySelect') {
      state.detailDayId = e.target.value || null;
      updateDetailAddState();
    }
  });
  placeDetail.addEventListener('input', (e) => {
    if (e.target.id === 'detailNote' && state.detailPoi) {
      state.notes[state.detailPoi.id] = e.target.value;
      saveNotes();
    }
  });
}

/* ---------- 启动 ---------- */
async function initApp() {
  bindEvents();
  if (typeof initProjectFile === 'function') await initProjectFile();
  renderCityHead();
  renderTabs();
  renderScopeBar();
  renderList();
  renderHomeCard();
  renderWishCard();
  renderPlan();
  renderPlaceDetail();
  renderMarkers();
  renderRouteLines();
  if (typeof renderProjectFileHint === 'function') renderProjectFileHint();
  switchRightTab('plan');
  const licSt = await refreshLicenseGate();
  if (licSt && licSt.valid) await afterLicenseReady();
  startLicenseWatch();
}

initApp();

