/* 地图、标记、根据地与行程渲染 */
const map = L.map('map', {
  zoomControl: false,
  attributionControl: false,
  minZoom: 3,
  maxZoom: 18,
  zoomSnap: 0.5,
  zoomDelta: 0.5
});

L.control.zoom({ position: 'bottomright', zoomInTitle: '放大', zoomOutTitle: '缩小' }).addTo(map);
L.control.attribution({ position: 'bottomleft', prefix: false }).addAttribution('地图数据 © 高德地图').addTo(map);

map.createPane('poiPane');
map.getPane('poiPane').style.zIndex = '610';
map.createPane('routePane');
map.getPane('routePane').style.zIndex = '615'; // 路线在普通标记之上，避免被密集标记遮挡
map.createPane('planPane');
map.getPane('planPane').style.zIndex = '625';
map.createPane('wishPane');
map.getPane('wishPane').style.zIndex = '622';
map.createPane('homePane');
map.getPane('homePane').style.zIndex = '635';

const tileLayer = L.tileLayer('https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}', {
  subdomains: ['1', '2', '3', '4'],
  minZoom: 3,
  maxZoom: 18
});
tileLayer.addTo(map);

if (state.city && Array.isArray(state.city.center)) {
  map.setView([state.city.center[1], state.city.center[0]], 12);
} else {
  // 未选择城市时展示中国地图，搜索城市后再定位到目标城市
  map.fitBounds([[18.0, 73.5], [53.6, 135.1]], { padding: [16, 16], animate: false });
}

const routeLayer = L.layerGroup().addTo(map);
const poiLayer = L.layerGroup().addTo(map);
const wishLayer = L.layerGroup().addTo(map);
const planLayer = L.layerGroup().addTo(map);
const homeLayer = L.layerGroup().addTo(map);

let tileErrorNotified = false;
tileLayer.on('tileerror', () => {
  if (tileErrorNotified) return;
  tileErrorNotified = true;
  if (typeof toast === 'function') toast('高德底图加载较慢，请检查网络连接', 'warn');
});

const HOME_NODE_ID = '__home__';
let activeMapPopup = null;
let lastPlanHadItems = null;
map.on('popupclose', () => { activeMapPopup = null; });

const ROUTE_MODE_STYLE = {
  walk: { color: '#0e9f8a', dashArray: '2 8', label: '步行' },
  subway: { color: '#2f7ff2', dashArray: null, label: '地铁' },
  bus: { color: '#0ea5c4', dashArray: '10 5', label: '公交' },
  taxi: { color: '#e8890c', dashArray: null, label: '打车' }
};

function legRouteStyle(leg) {
  if (leg && leg.mode === 'walk') return ROUTE_MODE_STYLE.walk;
  if (leg && leg.mode === 'transit') return leg.transitKind === 'subway' ? ROUTE_MODE_STYLE.subway : ROUTE_MODE_STYLE.bus;
  return ROUTE_MODE_STYLE.taxi;
}

function legModeTitle(leg) {
  if (!leg) return '';
  if (leg.mode === 'walk') return '步行';
  if (leg.mode === 'transit') {
    const steps = transitStepsOf(leg);
    const hasWalk = steps.some((s) => s.type === 'walk');
    const hasRide = steps.some((s) => s.type === 'ride');
    if (hasWalk && hasRide) return leg.transitKind === 'subway' ? '步行 + 地铁' : '步行 + 公交';
    if (hasWalk && !hasRide) return '步行';
    return leg.transitKind === 'subway' ? '地铁/公交' : '公交';
  }
  if (leg.mode === 'taxi') return '打车';
  return '路线';
}

// 兼容旧数据：没有 transitSteps 时用 rides/labels 兜底
function transitStepsOf(leg) {
  if (!leg) return [];
  if (Array.isArray(leg.transitSteps) && leg.transitSteps.length) return leg.transitSteps;
  if (Array.isArray(leg.transitRides) && leg.transitRides.length) {
    return leg.transitRides.map((r) => ({ type: 'ride', ...r }));
  }
  return (Array.isArray(leg.transitLabels) ? leg.transitLabels : []).map((label) => ({
    type: 'ride',
    label,
    kind: /地铁|号线/.test(label) ? 'subway' : 'bus',
    from: '',
    to: '',
    stops: 0
  }));
}

// 行程右侧的公共交通链路摘要，例如：步行 5 分钟 → 地铁 2 号线（3站）→ 步行 4 分钟
function transitChainHtml(leg) {
  const steps = transitStepsOf(leg);
  if (!steps.length) return '<strong>公交 / 地铁</strong>';
  return steps.map((s) => {
    if (s.type === 'walk') {
      const mins = Math.max(1, Math.round((Number(s.duration) || 0) / 60));
      return `<span class="tc-walk">步行 ${mins} 分钟</span>`;
    }
    const cls = s.kind === 'subway' ? 'subway' : 'bus';
    const stops = Number(s.stops) > 0 ? `（${Number(s.stops)} 站）` : '';
    return `<strong class="tc-ride ${cls}">${esc(s.label || '公交 / 地铁')}${stops}</strong>`;
  }).join('<span class="tc-arrow">→</span>');
}

function legModeIcon(leg) {
  if (!leg) return ICONS.route;
  if (leg.mode === 'walk') return ICONS.walk;
  if (leg.mode === 'transit') return leg.transitKind === 'subway' ? ICONS.subway : ICONS.bus;
  return ICONS.taxi;
}

function bearingDeg(a, b) {
  const p1 = a[1] * Math.PI / 180;
  const p2 = b[1] * Math.PI / 180;
  const dl = (b[0] - a[0]) * Math.PI / 180;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

// 取折线中点（沿路径累计距离的一半）以及该处朝向，用于方向箭头与弹窗定位
function polylineMidInfo(pts) {
  if (!Array.isArray(pts) || pts.length < 2) return null;
  const segLens = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = haversineKm([pts[i - 1][1], pts[i - 1][0]], [pts[i][1], pts[i][0]]);
    segLens.push(d);
    total += d;
  }
  if (total <= 0) {
    const p = pts[Math.floor(pts.length / 2)];
    return { lat: p[0], lng: p[1], angle: 0 };
  }
  const target = total * 0.5;
  let acc = 0;
  for (let i = 0; i < segLens.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (acc + segLens[i] >= target || i === segLens.length - 1) {
      const t = segLens[i] > 0 ? Math.min(1, Math.max(0, (target - acc) / segLens[i])) : 0.5;
      const angle = bearingDeg([a[1], a[0]], [b[1], b[0]]);
      return {
        lat: a[0] + (b[0] - a[0]) * t,
        lng: a[1] + (b[1] - a[1]) * t,
        angle
      };
    }
    acc += segLens[i];
  }
  const last = pts[pts.length - 1];
  return { lat: last[0], lng: last[1], angle: 0 };
}

function routeArrowIcon(angle, color, dim) {
  return L.divIcon({
    className: 'route-arrow-wrap',
    html: `<div class="route-arrow${dim ? ' dim' : ''}" style="--ang:${Number(angle || 0).toFixed(1)}deg;--rc:${color}">
      <svg viewBox="0 0 20 20" width="20" height="20">
        <path d="M10 17V4M4.5 9.5L10 4l5.5 5.5" fill="none" stroke="${color}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    </div>`,
    iconSize: [20, 20],
    iconAnchor: [10, 10]
  });
}

function normalizeFocusState() {
  if (state.focusItem) {
    const day = state.plan.days.find((d) => d.id === state.focusItem.dayId);
    if (!day || !day.items.some((it) => it.id === state.focusItem.itemId)) state.focusItem = null;
  }
  if (state.focusLeg) {
    const day = state.plan.days.find((d) => d.id === state.focusLeg.dayId);
    const route = day ? state.routes[day.id] : null;
    if (!route || !Array.isArray(route.legs) || !route.legs[state.focusLeg.legIndex]) state.focusLeg = null;
  }
}

// 规划路线后默认隐藏周边景点/美食地标，只保留行程编号标记与路线；用户仍可点图例重新显示
function syncPoiMarkerVisibility() {
  const hasItems = state.plan.days.some((d) => d.items.length > 0);
  if (lastPlanHadItems === null) {
    if (hasItems) {
      state.visible.sight = false;
      state.visible.food = false;
    }
  } else if (hasItems !== lastPlanHadItems) {
    state.visible.sight = !hasItems;
    state.visible.food = !hasItems;
  }
  lastPlanHadItems = hasItems;
}

function openMapPopup(latlng, html, opts = {}) {
  if (!latlng) return null;
  if (activeMapPopup) {
    map.closePopup(activeMapPopup);
    activeMapPopup = null;
  }
  activeMapPopup = L.popup({
    className: opts.className || 'poi-popup',
    closeButton: true,
    offset: opts.offset || [0, -10],
    maxWidth: opts.maxWidth || 300,
    minWidth: opts.minWidth || 220,
    autoPan: true,
    autoPanPadding: [46, 46]
  }).setLatLng(latlng).setContent(html).openOn(map);
  return activeMapPopup;
}

function nodeName(day, nodeId) {
  if (nodeId === HOME_NODE_ID) return state.home ? `根据地 · ${state.home.name}` : '根据地';
  const it = day.items.find((x) => x.id === nodeId);
  return it ? it.name : '';
}

function resolveNodeLocation(day, nodeId) {
  if (nodeId === HOME_NODE_ID) return state.home ? state.home.location : null;
  const it = day.items.find((x) => x.id === nodeId);
  return it ? it.location : null;
}

function buildLegInfoHtml(day, dayIdx, legIndex, leg) {
  const icon = legModeIcon(leg);
  const fromName = nodeName(day, leg.fromId);
  const toName = nodeName(day, leg.toId);
  let body = '';
  if (!leg.ok) {
    body = `<div class="leg-info-line error">路线接口暂时不可用，按直线估算 ${formatDistance(leg.distance)} · 约 ${formatDuration(leg.duration)}</div>`;
  } else if (leg.mode === 'walk') {
    body = `<div class="leg-info-line">步行 <strong>${formatDistance(leg.distance)}</strong> · 约 <strong>${formatDuration(leg.duration)}</strong></div>`;
  } else if (leg.mode === 'taxi') {
    body = `<div class="leg-info-line">打车 <strong>${formatDistance(leg.distance)}</strong> · 约 <strong>${formatDuration(leg.duration)}</strong> · 预估 <strong>¥${formatCost(leg.cost)}</strong></div>`;
  } else if (leg.mode === 'transit') {
    const steps = transitStepsOf(leg);
    const rideHtml = steps.map((s) => {
      if (s.type === 'walk') {
        const mins = Math.max(1, Math.round((Number(s.duration) || 0) / 60));
        return `
      <div class="leg-ride walk">
        <span class="leg-ride-badge walk-badge">步行</span>
        <span class="leg-ride-stops">约 ${formatDistance(s.distance)} · ${mins} 分钟</span>
      </div>`;
      }
      const cls = s.kind === 'subway' ? 'subway' : 'bus';
      return `
      <div class="leg-ride ${cls}">
        <span class="leg-ride-badge">${esc(s.label || '公交 / 地铁')}${s.duration ? `<em class="leg-ride-dur">约 ${formatDuration(s.duration)}</em>` : ''}</span>
        ${s.from || s.to ? `<span class="leg-ride-stops">${esc(s.from || '上车')}<i>→</i>${esc(s.to || '下车')}${s.stops ? `<em>${s.stops} 站</em>` : ''}</span>` : ''}
      </div>`;
    }).join('');
    body = `${rideHtml}
      <div class="leg-info-line">全程约 <strong>${formatDuration(leg.duration)}</strong>${leg.cost ? ` · 票价约 <strong>¥${formatCost(leg.cost)}</strong>` : ''}${leg.walkingDistance ? ` · 含步行约 ${Math.round(leg.walkingDistance)} 米` : ''}</div>`;
  } else {
    body = `<div class="leg-info-line">约 ${formatDuration(leg.duration)}</div>`;
  }
  return `<div class="leg-info-card" style="--day:${dayColor(dayIdx)}">
    <div class="leg-info-head">
      <span class="leg-info-seq">第 ${dayIdx + 1} 天 · 第 ${legIndex + 1} 段</span>
      <span class="leg-info-mode mode-${leg.mode || 'taxi'}">${icon}<span>${esc(legModeTitle(leg))}</span></span>
    </div>
    <div class="leg-info-route"><span>${esc(fromName)}</span><i>→</i><span>${esc(toName)}</span></div>
    <div class="leg-info-body">${body}</div>
  </div>`;
}

/* ---------- 图标 ---------- */
function poiMarkerIcon(kind, active, dimmed) {
  const color = kind === 'food' ? '#0e9f8a' : '#ff6b4a';
  return L.divIcon({
    className: 'poi-marker-wrap',
    html: `<div class="poi-pin ${kind}${active ? ' active' : ''}${dimmed ? ' dim' : ''}">
      <svg viewBox="0 0 32 42" width="28" height="38">
        <path d="M16 1C7.7 1 1 7.6 1 15.8 1 27 16 41 16 41s15-14 15-25.2C31 7.6 24.3 1 16 1z" fill="${color}"/>
        <circle cx="16" cy="15.5" r="7.4" fill="#ffffff"/>
        <circle cx="16" cy="15.5" r="3.4" fill="${color}"/>
      </svg>
    </div>`,
    iconSize: [28, 38],
    iconAnchor: [14, 38],
    tooltipAnchor: [0, -36]
  });
}

function dayMarkerIcon(num, color, active, focused) {
  return L.divIcon({
    className: 'day-marker-wrap',
    html: `<div class="day-marker${active ? ' active' : ''}${focused ? ' focused' : ''}" style="--day:${color}"><span>${num}</span></div>`,
    iconSize: [30, 38],
    iconAnchor: [15, 36],
    tooltipAnchor: [0, -36]
  });
}

function wishMarkerIcon() {
  return L.divIcon({
    className: 'wish-marker-wrap',
    html: `<div class="wish-marker">
      <svg viewBox="0 0 24 24" width="15" height="15"><path d="M12 2.6l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.5 6.1 20.6l1.2-6.5L2.5 9.5l6.6-.9L12 2.6z" fill="#ffffff"/></svg>
    </div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    tooltipAnchor: [0, -24]
  });
}

function homeMarkerIcon() {
  return L.divIcon({
    className: 'home-marker-wrap',
    html: `<div class="home-marker">
      <div class="home-marker-pin">
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="#ffffff" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3.5 11.5L12 4l8.5 7.5"/><path d="M5.5 10v9.5h13V10"/><path d="M10 19.5v-5h4v5"/>
        </svg>
      </div>
      <span class="home-marker-tag">HOME</span>
    </div>`,
    iconSize: [46, 52],
    iconAnchor: [23, 44],
    tooltipAnchor: [0, -42]
  });
}

/* ---------- 查找地点 ---------- */
function findPoiById(id) {
  const pools = [state.pois.sight, state.pois.food, state.searchResults, state.wishlist || []];
  for (const pool of pools) {
    const hit = (pool || []).find((p) => p.id === id);
    if (hit) return hit;
  }
  for (const day of state.plan.days) {
    const hit = day.items.find((p) => p.id === id);
    if (hit) return hit;
  }
  return null;
}

function findPlanItem(dayId, itemId) {
  const day = state.plan.days.find((d) => d.id === dayId);
  return day ? day.items.find((it) => it.id === itemId) || null : null;
}

function getHomeNode() {
  if (!state.home || !Array.isArray(state.home.location)) return null;
  return { ...state.home, id: HOME_NODE_ID, isHome: true };
}

function isHomePoi(poi) {
  if (!state.home || !poi) return false;
  return state.home.savedId === poi.id || state.home.id === poi.id;
}

function getDisplayedPois() {
  const seen = new Set();
  const out = [];
  const add = (poi) => {
    if (!poi || seen.has(poi.id)) return;
    if (!state.visible[poi.kind]) return;
    seen.add(poi.id);
    out.push(poi);
  };
  (state.pois.sight || []).forEach(add);
  (state.pois.food || []).forEach(add);
  (state.searchResults || []).forEach(add);
  return out;
}

/* ---------- 地图弹窗与标记 ---------- */
function closeMapPopup() {
  if (!activeMapPopup) return;
  try { map.closePopup(activeMapPopup); } catch (err) { /* ignore */ }
  activeMapPopup = null;
}

function showPoiPopup(poi, opts = {}) {
  if (!poi || !Array.isArray(poi.location)) return;
  closeMapPopup();
  const photo = poi.photos && poi.photos[0] ? normalizePhotoUrl(poi.photos[0]) : '';
  const meta = [poi.rating ? `★ ${poi.rating}` : '', poi.typeName || ''].filter(Boolean).join(' · ');
  const addr = [poi.adname, poi.address].filter(Boolean).join(' · ');
  const badgeRow = opts.badge ? `
    <div class="popup-plan-head" style="--day:${opts.color || 'var(--brand)'}">
      <span class="plan-popup-badge">${esc(opts.badge)}</span>
      ${opts.time ? `<span class="plan-popup-time">${esc(opts.time)}</span>` : ''}
    </div>` : '';
  const tip = opts.tip || '详细介绍已显示在「规划 → 地点详情」';
  const html = `
    <div class="map-popup-card">
      ${photo ? `<div class="popup-photo"><img src="${esc(photo)}" alt="" referrerpolicy="no-referrer" /></div>` : ''}
      <div class="popup-body">
        ${badgeRow}
        <div class="popup-title">${esc(poi.name)}</div>
        ${meta ? `<div class="popup-meta">${esc(meta)}</div>` : ''}
        ${addr ? `<div class="popup-addr">${esc(addr)}</div>` : ''}
        <div class="popup-tip">${esc(tip)}</div>
        <div class="popup-open-detail">点击查看地点详情 ›</div>
      </div>
    </div>`;
  activeMapPopup = L.popup({
    className: 'poi-popup',
    closeButton: true,
    offset: [0, -34],
    maxWidth: 240,
    minWidth: 220,
    autoPan: true,
    autoPanPadding: [46, 46]
  }).setLatLng([poi.location[1], poi.location[0]]).setContent(html).openOn(map);
  const popupEl = activeMapPopup.getElement();
  const img = popupEl ? popupEl.querySelector('img') : null;
  if (img) img.addEventListener('error', () => img.remove());
  const card = popupEl ? popupEl.querySelector('.map-popup-card') : null;
  if (card) {
    card.classList.add('popup-clickable');
    card.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (ev.target.closest('.leaflet-popup-close-button')) return;
      if (typeof openDetail === 'function') {
        openDetail(poi);
        if (typeof window.onMobilePopupDetailOpen === 'function') window.onMobilePopupDetailOpen(poi);
      }
    });
  }
}

/* ---------- 地图底图地标点选（让底图上的默认地标也可选择） ---------- */
const BASE_PICK_TYPES = '05|06|07|08|09|10|11|12|13|14|15|16|17|18|19|20';
let basePickSeq = 0;
const basePickCache = new Map();
let snapTargets = [];

// 点击位置靠近某个已显示标记图标时，直接锁定该标记，避免落到附近别的地点
function snapCustomMarker(latlng, oe) {
  if (!snapTargets.length) return false;
  if (oe && isFinite(oe.clientX) && isFinite(oe.clientY)) {
    let best = null;
    let bestDist = 30;
    snapTargets.forEach((t) => {
      const el = t.marker && t.marker.getElement ? t.marker.getElement() : null;
      if (!el || !el.isConnected) return;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const dx = Math.max(r.left - oe.clientX, 0, oe.clientX - r.right);
      const dy = Math.max(r.top - oe.clientY, 0, oe.clientY - r.bottom);
      const d = Math.hypot(dx, dy);
      if (d < bestDist) { bestDist = d; best = t; }
    });
    if (best) { best.run(); return true; }
  }
  if (!latlng || !map) return false;
  const cp = map.latLngToContainerPoint(latlng);
  let best = null;
  let bestDist = 30;
  snapTargets.forEach((t) => {
    const ll = t.marker && t.marker.getLatLng ? t.marker.getLatLng() : null;
    if (!ll) return;
    const p = map.latLngToContainerPoint(ll);
    const d = Math.hypot(cp.x - p.x, cp.y - (p.y - 14));
    if (d < bestDist) { bestDist = d; best = t; }
  });
  if (best) { best.run(); return true; }
  return false;
}

function selectMapPoi(poi, opts = {}) {
  if (!poi || !Array.isArray(poi.location)) return;
  state.detailPoi = poi;
  state.selectedPoiId = poi.id;
  state.detailDayId = state.plan.activeDayId || (state.plan.days[0] && state.plan.days[0].id) || null;
  state.galleryIndex = 0;
  if (state.focusItem || state.focusLeg) {
    state.focusItem = null;
    state.focusLeg = null;
    renderPlan();
    renderRouteLines();
  }
  switchRightTab('detail');
  renderPlaceDetail();
  renderMarkers();
  renderList();
  showPoiPopup(poi, {
    badge: opts.badge || '地图选点',
    tip: '详情已显示在「行程 → 地点详情」· 可加入行程，或先加入「预选清单」'
  });
}

function handleBasePickResult(list, latlng) {
  if (!list || !list.length) {
    toast('没有点中地图上的地标，请双指放大地图后点击图标或文字', 'warn');
    return;
  }
  // 直接锁定手指附近最近的地标，不再弹出多选列表
  selectMapPoi(list[0], { badge: '地图选点' });
}

async function pickBaseMapPoi(latlng) {
  if (!latlng) return;
  const lng = Number(latlng.lng);
  const lat = Number(latlng.lat);
  if (!isFinite(lng) || !isFinite(lat)) return;
  const zoom = map && map.getZoom ? map.getZoom() : 14;
  const cacheKey = `${lng.toFixed(5)},${lat.toFixed(5)},${zoom}`;
  if (basePickCache.has(cacheKey)) {
    handleBasePickResult(basePickCache.get(cacheKey), latlng);
    return;
  }
  const clickPoint = map && map.latLngToContainerPoint ? map.latLngToContainerPoint(latlng) : null;
  const seq = ++basePickSeq;
  const res = await amapGetLimited('/v3/place/around', {
    location: `${lng.toFixed(6)},${lat.toFixed(6)}`,
    radius: 70,
    types: BASE_PICK_TYPES,
    offset: 25,
    page: 1,
    extensions: 'all'
  }, 1);
  if (seq !== basePickSeq) return;
  if (!res.ok) {
    toast(res.error || '附近地标识别失败，请稍后再试', 'warn');
    return;
  }
  const raws = res.data && Array.isArray(res.data.pois) ? res.data.pois : [];
  const seen = new Set();
  const allList = [];
  const preferred = [];
  // 底图上未显示图标的小型生活服务/公司/纯地址类地标，不参与优先匹配
  const hiddenType = (poi) => {
    const codes = String(poi.typecode || '').split('|').filter(Boolean);
    return codes.length > 0 && codes.every((c) => /^(07|17|19)/.test(c));
  };
  raws.forEach((raw) => {
    const poi = normalizePoi(raw, null);
    if (!poi || seen.has(poi.id)) return;
    seen.add(poi.id);
    poi._pickDist = Math.round(haversineKm([lng, lat], poi.location) * 1000);
    let pxDist = Infinity;
    if (clickPoint && map && map.latLngToContainerPoint) {
      const p = map.latLngToContainerPoint([poi.location[1], poi.location[0]]);
      pxDist = Math.hypot(clickPoint.x - p.x, clickPoint.y - p.y);
    } else {
      pxDist = poi._pickDist;
    }
    poi._pickPx = Math.round(pxDist);
    // 只接受手指落点附近的可见地标，避免点到别处的不知名地点
    const near = clickPoint ? pxDist <= 34 : poi._pickDist <= 55;
    if (!near) return;
    allList.push(poi);
    if (!hiddenType(poi)) preferred.push(poi);
  });
  const list = preferred.length ? preferred : allList;
  list.sort((a, b) => a._pickPx - b._pickPx);
  basePickCache.set(cacheKey, list);
  handleBasePickResult(list, latlng);
}

function renderMarkers() {
  normalizeFocusState();
  syncPoiMarkerVisibility();
  if (typeof renderLegend === 'function') renderLegend();
  poiLayer.clearLayers();
  wishLayer.clearLayers();
  planLayer.clearLayers();
  homeLayer.clearLayers();
  snapTargets = [];

  const planPoiIds = new Set();
  state.plan.days.forEach((d) => d.items.forEach((it) => planPoiIds.add(it.id)));
  const hasTabFocus = state.category === 'sight' || state.category === 'food';
  const seen = new Set();
  const addPoiMarker = (poi) => {
    if (!poi || seen.has(poi.id)) return;
    // 已加入行程的地点由编号标记显示，避免重复叠加；规划后周边地标默认隐藏
    if (state.visible.route && planPoiIds.has(poi.id)) return;
    const selected = poi.id === state.selectedPoiId;
    if (!state.visible[poi.kind] && !selected) return;
    seen.add(poi.id);
    const active = selected;
    const dimmed = hasTabFocus && poi.kind !== state.category && !active;
    const marker = L.marker([poi.location[1], poi.location[0]], {
      icon: poiMarkerIcon(poi.kind, active, dimmed),
      pane: 'poiPane',
      zIndexOffset: active ? 500 : 0,
      riseOnHover: true
    });
    marker.bindTooltip(`${esc(poi.name)}${poi.rating ? ` · ★ ${esc(poi.rating)}` : ''}`, {
      direction: 'top',
      offset: [0, -36],
      className: 'poi-tooltip',
      opacity: 1,
      interactive: true
    });
    marker.on('click', () => openDetail(poi));
    const poiTip = marker.getTooltip();
    if (poiTip) {
      poiTip.on('click', (e) => {
        if (e && e.originalEvent) L.DomEvent.stopPropagation(e.originalEvent);
        openDetail(poi);
      });
    }
    marker.addTo(poiLayer);
    snapTargets.push({ marker, run: () => openDetail(poi) });
  };
  (state.pois.sight || []).forEach(addPoiMarker);
  (state.pois.food || []).forEach(addPoiMarker);
  (state.searchResults || []).forEach(addPoiMarker);

  // 预选清单标记（独立于周边地标显示，方便随时加入行程）
  if (state.visible.wish && Array.isArray(state.wishlist)) {
    state.wishlist.forEach((wish) => {
      if (!wish || !Array.isArray(wish.location)) return;
      const marker = L.marker([wish.location[1], wish.location[0]], {
        icon: wishMarkerIcon(),
        pane: 'wishPane',
        zIndexOffset: 1200,
        riseOnHover: true
      });
      marker.bindTooltip(`预选 · ${esc(wish.name)}`, {
        direction: 'top',
        offset: [0, -28],
        className: 'poi-tooltip',
        opacity: 1,
        interactive: true
      });
      const openWish = (e) => {
        if (e && e.originalEvent) L.DomEvent.stopPropagation(e.originalEvent);
        openDetail(wish);
      };
      marker.on('click', openWish);
      const wishTip = marker.getTooltip();
      if (wishTip) wishTip.on('click', openWish);
      marker.addTo(wishLayer);
      snapTargets.push({ marker, run: () => openDetail(wish) });
    });
  }

  if (state.home) {
    const home = state.home;
    const marker = L.marker([home.location[1], home.location[0]], {
      icon: homeMarkerIcon(),
      pane: 'homePane',
      zIndexOffset: 3000
    });
    marker.bindTooltip(`根据地 · ${esc(home.name)}`, {
      direction: 'top',
      offset: [0, -42],
      className: 'poi-tooltip',
      opacity: 1,
      interactive: true
    });
    const focusHome = (e) => {
      if (e && e.originalEvent) L.DomEvent.stopPropagation(e.originalEvent);
      map.flyTo([home.location[1], home.location[0]], Math.max(map.getZoom(), 15), { duration: 0.5 });
      toast(`根据地：${home.name}`, 'info');
    };
    marker.on('click', focusHome);
    const homeTip = marker.getTooltip();
    if (homeTip) homeTip.on('click', focusHome);
    marker.addTo(homeLayer);
    snapTargets.push({ marker, run: () => focusHome() });
  }

  if (!state.visible.route) return;
  state.plan.days.forEach((day, dayIdx) => {
    const color = dayColor(dayIdx);
    const isActiveDay = day.id === state.plan.activeDayId;
    day.items.forEach((item, idx) => {
      const focused = !!(state.focusItem && state.focusItem.dayId === day.id && state.focusItem.itemId === item.id);
      const marker = L.marker([item.location[1], item.location[0]], {
        icon: dayMarkerIcon(idx + 1, color, isActiveDay, focused),
        pane: 'planPane',
        zIndexOffset: focused ? 2000 : (isActiveDay ? 900 : 300 + dayIdx)
      });
      marker.bindTooltip(`第 ${dayIdx + 1} 天 · 第 ${idx + 1} 站 ${esc(item.name)}`, {
        direction: 'top',
        offset: [0, -36],
        className: 'poi-tooltip',
        opacity: 1,
        interactive: true
      });
      const focusDayItem = (e) => {
        if (e && e.originalEvent) L.DomEvent.stopPropagation(e.originalEvent);
        focusPlanItem(day.id, item.id);
      };
      marker.on('click', focusDayItem);
      const dayTip = marker.getTooltip();
      if (dayTip) dayTip.on('click', focusDayItem);
      marker.addTo(planLayer);
      snapTargets.push({ marker, run: () => focusPlanItem(day.id, item.id) });
    });
  });
}

function renderRouteLines() {
  normalizeFocusState();
  routeLayer.clearLayers();
  const legendEl = $('#routeLegend');
  if (!state.visible.route) {
    if (legendEl) legendEl.hidden = true;
    return;
  }
  const focus = state.focusLeg;
  const records = [];
  state.plan.days.forEach((day, dayIdx) => {
    const route = state.routes[day.id];
    if (!route || !Array.isArray(route.legs) || !route.legs.length) return;
    const isActiveDay = day.id === state.plan.activeDayId;
    route.legs.forEach((leg, legIdx) => {
      if (!leg.polyline || leg.polyline.length < 2) return;
      const isFocus = !!(focus && focus.dayId === day.id && focus.legIndex === legIdx);
      records.push({ day, dayIdx, leg, legIdx, isActiveDay, isFocus });
    });
  });
  if (legendEl) legendEl.hidden = !records.length;
  // 非当前天先画，当前天居中，焦点段最后画在最上层
  records.sort((a, b) => {
    const pa = a.isFocus ? 3 : (a.isActiveDay ? 2 : 1);
    const pb = b.isFocus ? 3 : (b.isActiveDay ? 2 : 1);
    return pa - pb;
  });

  const arrowRecords = [];
  records.forEach((rec) => {
    const { day, dayIdx, leg, legIdx, isActiveDay, isFocus } = rec;
    const style = legRouteStyle(leg);
    const baseWeight = isFocus ? 7 : (focus ? (isActiveDay ? 4.5 : 3) : (isActiveDay ? 5.5 : 3.5));
    const baseOpacity = isFocus ? 1 : (focus ? (isActiveDay ? 0.38 : 0.16) : (isActiveDay ? 0.95 : 0.24));
    const dashArray = leg.ok ? style.dashArray : '7 8';

    L.polyline(leg.polyline, {
      pane: 'routePane',
      color: '#ffffff',
      weight: baseWeight + 4.5,
      opacity: isFocus ? 0.98 : (focus ? 0.24 : (isActiveDay ? 0.95 : 0.26)),
      lineCap: 'round',
      lineJoin: 'round',
      interactive: false
    }).addTo(routeLayer);

    const main = L.polyline(leg.polyline, {
      pane: 'routePane',
      color: style.color,
      weight: baseWeight,
      opacity: baseOpacity,
      dashArray: dashArray || null,
      lineCap: 'round',
      lineJoin: 'round',
      interactive: true,
      className: 'route-line'
    }).addTo(routeLayer);

    main.bindTooltip(buildLegInfoHtml(day, dayIdx, legIdx, leg), {
      sticky: true,
      direction: 'top',
      offset: [0, -6],
      className: 'route-tooltip',
      opacity: 1
    });
    main.on('mouseover', () => {
      main.setStyle({ weight: baseWeight + 3, opacity: 1 });
      main.bringToFront();
    });
    main.on('mouseout', () => {
      main.setStyle({ weight: baseWeight, opacity: baseOpacity });
    });
    main.on('click', (e) => {
      if (e && e.originalEvent) L.DomEvent.stopPropagation(e.originalEvent);
      focusLeg(day.id, legIdx);
    });

    // 行进方向：当前天（未聚焦具体路段时）或焦点段叠加流动光点，并在路径中点显示方向箭头
    if (isFocus || (!focus && isActiveDay)) {
      L.polyline(leg.polyline, {
        pane: 'routePane',
        color: '#ffffff',
        weight: 3,
        opacity: isFocus ? 0.95 : 0.85,
        dashArray: '0.1 15',
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false,
        className: 'route-flow'
      }).addTo(routeLayer);
      const mid = polylineMidInfo(leg.polyline);
      if (mid) arrowRecords.push({ mid, color: style.color });
    }
  });

  arrowRecords.forEach(({ mid, color }) => {
    L.marker([mid.lat, mid.lng], {
      icon: routeArrowIcon(mid.angle, color, false),
      pane: 'routePane',
      interactive: false,
      keyboard: false,
      zIndexOffset: 700
    }).addTo(routeLayer);
  });
}

/* ---------- 地图点击优先命中路线：避免点路线时误选到底图地标 ---------- */
function hitRouteAt(latlng, thresholdPx = 16) {
  if (!map || !latlng || !state.routes) return false;
  let cp;
  try { cp = map.latLngToContainerPoint(latlng); } catch (err) { return false; }
  if (!cp) return false;
  const distToSegment = (p, a, b) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (!dx && !dy) return Math.hypot(p.x - a.x, p.y - a.y);
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  };
  let best = null;
  let bestDist = thresholdPx;
  Object.keys(state.routes).forEach((dayId) => {
    const route = state.routes[dayId];
    if (!route || !Array.isArray(route.legs)) return;
    route.legs.forEach((leg, legIdx) => {
      const pts = leg && Array.isArray(leg.polyline) ? leg.polyline : [];
      for (let i = 0; i < pts.length - 1; i++) {
        let a;
        let b;
        try {
          a = map.latLngToContainerPoint([pts[i][1], pts[i][0]]);
          b = map.latLngToContainerPoint([pts[i + 1][1], pts[i + 1][0]]);
        } catch (err) { continue; }
        const d = distToSegment(cp, a, b);
        if (d < bestDist) {
          bestDist = d;
          best = { dayId, legIdx };
        }
      }
    });
  });
  if (!best) return false;
  if (typeof focusLeg === 'function') {
    focusLeg(best.dayId, best.legIdx);
    return true;
  }
  return false;
}

/* ---------- 点击行程地点 / 路段在地图上定位（再次点击取消选中） ---------- */
function focusPlanItem(dayId, itemId) {
  const day = state.plan.days.find((d) => d.id === dayId);
  if (!day) return;
  const dayIdx = state.plan.days.indexOf(day);
  const itemIdx = day.items.findIndex((it) => it.id === itemId);
  if (itemIdx < 0) return;
  const item = day.items[itemIdx];
  const same = !!(state.focusItem && state.focusItem.dayId === dayId && state.focusItem.itemId === itemId);

  // 第二次点击同一个地点：释放选中状态与地图卡片
  if (same) {
    state.focusItem = null;
    state.focusLeg = null;
    if (state.selectedPoiId === itemId) state.selectedPoiId = null;
    if (state.detailPoi && state.detailPoi.id === itemId) {
      state.detailPoi = null;
      if (typeof renderPlaceDetail === 'function') renderPlaceDetail();
    }
    closeMapPopup();
    if (typeof renderList === 'function') renderList();
    renderPlan();
    renderMarkers();
    renderRouteLines();
    return;
  }

  state.focusItem = { dayId, itemId };
  state.focusLeg = null;
  state.visible.route = true;
  // 同步右侧「地点详情」内容（但不强制切换右侧标签）
  state.detailPoi = item;
  state.selectedPoiId = item.id;
  state.detailDayId = dayId;
  state.galleryIndex = 0;
  if (typeof renderPlaceDetail === 'function') renderPlaceDetail();
  if (state.plan.activeDayId !== dayId) {
    state.plan.activeDayId = dayId;
    savePlan();
  }
  renderPlan();
  renderMarkers();
  renderRouteLines();
  const latlng = [item.location[1], item.location[0]];
  map.flyTo(latlng, Math.max(map.getZoom(), 15.5), { duration: 0.55 });
  const sch = computeSchedule(day);
  const schItem = sch.items[itemIdx] || {};
  showPoiPopup(item, {
    badge: `第 ${dayIdx + 1} 天 · 第 ${itemIdx + 1} 站`,
    color: dayColor(dayIdx),
    time: `${schItem.text || '--:--'} ${schItem.label || ''}`.trim(),
    tip: '详情已同步至「行程 → 地点详情」· 再次点击可取消选中'
  });
}

function focusLeg(dayId, legIndex) {
  const day = state.plan.days.find((d) => d.id === dayId);
  if (!day) return;
  const route = state.routes[dayId];
  const leg = route && Array.isArray(route.legs) ? route.legs[legIndex] : null;
  if (!leg) {
    toast('这段路线还在规划中，请稍候', 'warn');
    return;
  }
  const same = !!(state.focusLeg && state.focusLeg.dayId === dayId && state.focusLeg.legIndex === legIndex);

  // 第二次点击同一路段：释放路线选中状态
  if (same) {
    state.focusLeg = null;
    closeMapPopup();
    renderPlan();
    renderMarkers();
    renderRouteLines();
    return;
  }

  const dayIdx = state.plan.days.indexOf(day);
  state.focusLeg = { dayId, legIndex };
  if (state.focusItem) {
    if (state.selectedPoiId === state.focusItem.itemId) state.selectedPoiId = null;
    state.focusItem = null;
    if (typeof renderList === 'function') renderList();
  }
  state.visible.route = true;
  if (state.plan.activeDayId !== dayId) {
    state.plan.activeDayId = dayId;
    savePlan();
  }
  renderPlan();
  renderMarkers();
  renderRouteLines();

  const pts = leg.polyline && leg.polyline.length >= 2 ? leg.polyline : null;
  if (pts) {
    map.fitBounds(L.latLngBounds(pts).pad(0.16), { padding: [64, 64], maxZoom: 16, animate: true });
  } else {
    const fromLoc = resolveNodeLocation(day, leg.fromId);
    if (fromLoc) map.flyTo([fromLoc[1], fromLoc[0]], 15, { duration: 0.5 });
  }
  let anchor = pts ? polylineMidInfo(pts) : null;
  if (!anchor) {
    const fromLoc = resolveNodeLocation(day, leg.fromId);
    const toLoc = resolveNodeLocation(day, leg.toId);
    const loc = fromLoc || toLoc;
    if (loc) anchor = { lat: loc[1], lng: loc[0] };
  }
  if (anchor) {
    openMapPopup([anchor.lat, anchor.lng], buildLegInfoHtml(day, dayIdx, legIndex, leg), {
      className: 'leg-popup',
      offset: [0, 0],
      maxWidth: 310,
      minWidth: 240
    });
  }
}

/* ---------- 视野 ---------- */
function fitCityView() {
  if (!state.city) return;
  const center = state.city.center;
  const pts = [];
  [...state.pois.sight.slice(0, 40), ...state.pois.food.slice(0, 40)].forEach((poi) => {
    if (haversineKm(center, poi.location) <= 45) pts.push([poi.location[1], poi.location[0]]);
  });
  if (pts.length >= 2) {
    map.fitBounds(L.latLngBounds(pts).pad(0.08), { padding: [44, 44], maxZoom: 13.5, animate: true });
  } else {
    map.setView([center[1], center[0]], 12, { animate: true });
  }
}

function fitDayView(dayId) {
  const targetId = dayId || state.plan.activeDayId;
  const day = state.plan.days.find((d) => d.id === targetId);
  if (!day || !day.items.length) {
    if (typeof toast === 'function') toast('当前这一天还没有安排地点，先从「探索」添加景点或美食吧', 'warn');
    return;
  }
  const pts = day.items.map((it) => [it.location[1], it.location[0]]);
  if (state.home && Array.isArray(state.home.location)) {
    pts.push([state.home.location[1], state.home.location[0]]);
  }
  const route = state.routes[day.id];
  if (route && Array.isArray(route.legs)) {
    route.legs.forEach((leg) => (leg.polyline || []).forEach((pt) => pts.push(pt)));
  }
  if (pts.length === 1) {
    map.flyTo(pts[0], 15, { duration: 0.6 });
  } else {
    map.fitBounds(L.latLngBounds(pts).pad(0.12), { padding: [50, 50], maxZoom: 15.5, animate: true });
  }
}

/* ---------- 根据地 ---------- */
function setHome(poi, opts = {}) {
  if (!poi || !Array.isArray(poi.location)) return false;
  const savedId = poi.savedId || (state.home && isHomePoi(poi) ? state.home.savedId : poi.id) || '';
  state.home = { ...poi, savedId, id: 'home-' + (savedId || uid()) };
  state.homeEditing = false;
  state.homeResults = [];
  state.homeSearchKeyword = '';
  state.homeSearchLoading = false;
  saveHome();
  renderHomeCard();
  renderMarkers();
  renderPlan();
  renderRouteLines();
  if (!opts.noReplan) requestReplan({});
  if (typeof updateDetailAddState === 'function') updateDetailAddState();
  if (!opts.silent) toast(`已将「${poi.name}」设为根据地，路线将从这里出发并返回`, 'success');
  return true;
}

function clearHome() {
  if (!state.home) return;
  state.home = null;
  state.homeEditing = false;
  state.homeResults = [];
  state.homeSearchKeyword = '';
  saveHome();
  renderHomeCard();
  renderMarkers();
  renderPlan();
  renderRouteLines();
  requestReplan({});
  if (typeof updateDetailAddState === 'function') updateDetailAddState();
  toast('已清除根据地', 'info');
}

async function searchHomePlaces() {
  const input = $('#homeSearchInput');
  const kw = input ? input.value.trim() : state.homeSearchKeyword;
  if (!kw) {
    toast('请输入酒店或地点名称，例如：如家酒店、青岛站', 'warn');
    return;
  }
  state.homeSearchKeyword = kw;
  state.homeSearchLoading = true;
  state.homeResults = [];
  renderHomeCard();
  try {
    state.homeResults = await searchPlaces(kw, state.city);
  } catch (err) {
    state.homeResults = [];
    toast(`搜索失败：${err.message || err}`, 'error');
  }
  state.homeSearchLoading = false;
  renderHomeCard();
}

function renderHomeCard() {
  const wrap = $('#homeCard');
  if (!wrap) return;
  const home = state.home;
  const showSearch = !home || state.homeEditing;
  let html = '';
  if (home && !state.homeEditing) {
    const homeCity = String(home.cityname || '').replace(/市$/, '');
    const curCity = String((state.city && state.city.name) || '').replace(/市$/, '');
    const differentCity = homeCity && curCity && homeCity !== curCity;
    html = `
      <div class="home-card-inner">
        <div class="home-badge">${ICONS.home}</div>
        <div class="home-info">
          <div class="home-label">我的根据地 <em>HOME</em> · 路线起点与终点</div>
          <div class="home-name" title="${esc(home.name)}">${esc(home.name)}</div>
          <div class="home-addr" title="${esc(home.address || '')}">${esc([home.adname, home.address].filter(Boolean).join(' · ') || '已设为根据地')}</div>
          ${differentCity ? `<div class="home-warn">根据地在${esc(home.cityname)}，与当前城市不同</div>` : ''}
        </div>
        <div class="home-actions">
          <button type="button" class="mini-text-btn" id="homeEditBtn" title="更换根据地">更换</button>
          <button type="button" class="mini-icon-btn danger" id="homeClearBtn" title="清除根据地">${ICONS.x}</button>
        </div>
      </div>`;
  }
  if (showSearch) {
    const resultsHtml = state.homeSearchLoading
      ? `<div class="home-results-tip"><span class="leg-dot"></span>正在搜索酒店与地点…</div>`
      : (state.homeResults.length
        ? `<div class="home-results">${state.homeResults.slice(0, 6).map((p, i) => `
            <button type="button" class="home-result" data-home-idx="${i}">
              <span class="home-result-name">${esc(p.name)}</span>
              <span class="home-result-sub">${esc([p.typeName, p.adname, p.address].filter(Boolean).join(' · ') || '点击设为根据地')}</span>
            </button>`).join('')}</div>`
        : (state.homeSearchKeyword && !state.homeSearchLoading ? `<div class="home-results-tip">没有找到「${esc(state.homeSearchKeyword)}」，换个更简短的关键词试试</div>` : ''));
    html += `
      <div class="home-search-box">
        <div class="home-card-title">${ICONS.home}<span>${home ? '更换根据地' : '设置根据地 / Home'}</span><small>所有路线将以它为起点并返回</small></div>
        <div class="home-search-row">
          <input id="homeSearchInput" type="text" value="${esc(state.homeSearchKeyword)}" placeholder="搜索酒店或出发点，如 如家酒店、青岛站" spellcheck="false" autocomplete="off" />
          <button type="button" id="homeSearchBtn">搜索</button>
        </div>
        ${resultsHtml}
        ${home ? `<div class="home-edit-actions"><button type="button" class="text-btn" id="homeCancelEditBtn">取消更换，保留原根据地</button></div>` : ''}
      </div>`;
  }
  wrap.innerHTML = html;
  if (showSearch && state.homeSearchKeyword && !state.homeSearchLoading) {
    const input = $('#homeSearchInput');
    if (input) {
      input.focus();
      try { input.setSelectionRange(input.value.length, input.value.length); } catch (e) { /* ignore */ }
    }
  }
}

/* ---------- 行程增删改 ---------- */
function updatePlanToolbar() {
  const clearBtn = $('#clearPlanBtn');
  const totalItems = state.plan.days.reduce((s, d) => s + d.items.length, 0);
  if (clearBtn) clearBtn.disabled = totalItems === 0 && state.plan.days.length <= 1;
}

function setActiveDay(dayId) {
  if (state.plan.activeDayId === dayId) return;
  if (!state.plan.days.some((d) => d.id === dayId)) return;
  state.plan.activeDayId = dayId;
  savePlan();
  renderPlan();
  renderMarkers();
  renderRouteLines();
}

function addDay(opts = {}) {
  const days = state.plan.days;
  const last = days[days.length - 1];
  const day = makeDay(days.length, last ? addDays(last.date, 1) : todayStr(), 'auto');
  if (opts.startTime) day.startTime = opts.startTime;
  days.push(day);
  state.plan.activeDayId = day.id;
  savePlan();
  renderPlan();
  renderMarkers();
  renderRouteLines();
  if (!opts.silent) {
    requestAnimationFrame(() => {
      const el = $(`.day-card[data-day-id="${day.id}"]`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }
  return day;
}

function addToDay(poi, dayId) {
  if (!poi) return false;
  if (!state.plan.days.length) addDay({ silent: true });
  const day = state.plan.days.find((d) => d.id === dayId) || state.plan.days.find((d) => d.id === state.plan.activeDayId) || state.plan.days[0];
  if (!day) return false;
  if (day.items.some((it) => it.id === poi.id)) {
    toast(`「${poi.name}」已经在第 ${state.plan.days.indexOf(day) + 1} 天的行程里了`, 'warn');
    return false;
  }
  day.items.push({ ...poi, intro: poi.intro || buildIntro(poi) });
  state.plan.activeDayId = day.id;
  // 加入行程后仍保留在预选清单，除非用户自己取消预选
  savePlan();
  renderPlan();
  renderMarkers();
  renderRouteLines();
  const dayNo = state.plan.days.indexOf(day) + 1;
  toast(`已加入第 ${dayNo} 天 · ${poi.name}`, 'success');
  replanForDay(day.id);
  return true;
}

function removeDay(dayId) {
  const idx = state.plan.days.findIndex((d) => d.id === dayId);
  if (idx < 0) return;
  const day = state.plan.days[idx];
  if (day.items.length && !window.confirm(`第 ${idx + 1} 天还有 ${day.items.length} 个地点，确定删除这一天吗？`)) return;
  state.routeSeq[dayId] = (state.routeSeq[dayId] || 0) + 1;
  delete state.routes[dayId];
  state.plan.days.splice(idx, 1);
  if (state.plan.activeDayId === dayId) {
    const next = state.plan.days[Math.min(idx, state.plan.days.length - 1)];
    state.plan.activeDayId = next ? next.id : null;
  }
  savePlan();
  renderPlan();
  renderMarkers();
  renderRouteLines();
  scheduleRouteCompute();
}

function removeItem(dayId, itemId) {
  const day = state.plan.days.find((d) => d.id === dayId);
  if (!day) return;
  const idx = day.items.findIndex((it) => it.id === itemId);
  if (idx < 0) return;
  const removed = day.items.splice(idx, 1)[0];
  savePlan();
  renderPlan();
  renderMarkers();
  renderRouteLines();
  toast(`已移出第 ${state.plan.days.indexOf(day) + 1} 天 · ${removed.name}`, 'info');
  replanForDay(day.id);
}

function moveItem(dayId, itemId, delta) {
  const day = state.plan.days.find((d) => d.id === dayId);
  if (!day) return;
  const idx = day.items.findIndex((it) => it.id === itemId);
  const target = idx + delta;
  if (idx < 0 || target < 0 || target >= day.items.length) return;
  [day.items[idx], day.items[target]] = [day.items[target], day.items[idx]];
  savePlan();
  renderPlan();
  renderMarkers();
  renderRouteLines();
  requestReplan({});
}

function clearPlan() {
  const total = state.plan.days.reduce((s, d) => s + d.items.length, 0);
  if (!total && state.plan.days.length <= 1) return;
  if (!window.confirm('确定要清空全部行程吗？所有天数和已安排的地点都会被移除。')) return;
  state.plan.days.forEach((d) => {
    state.routeSeq[d.id] = (state.routeSeq[d.id] || 0) + 1;
  });
  state.routes = {};
  state.plan = createDefaultPlan();
  savePlan();
  renderPlan();
  renderMarkers();
  renderRouteLines();
  toast('行程已清空', 'info');
}

/* ---------- 预选清单（想去的地方） ---------- */
function isWished(id) {
  return (state.wishlist || []).some((w) => w.id === id);
}

function wishTargetDay() {
  const days = state.plan.days || [];
  return days.find((d) => d.id === state.wishDayId) || days.find((d) => d.id === state.plan.activeDayId) || days[0] || null;
}

function updateWishButtons() {
  $$('#poiList .poi-card').forEach((card) => {
    const btn = card.querySelector('.wish-mini-btn');
    if (!btn) return;
    const active = isWished(card.dataset.id);
    btn.classList.toggle('active', active);
    btn.title = active ? '已在预选清单，点击移出' : '先加入预选清单，之后随时加入行程';
  });
  if (typeof updateDetailAddState === 'function') updateDetailAddState();
}

function renderWishCard() {
  const wrap = $('#wishCard');
  if (!wrap) return;
  const list = Array.isArray(state.wishlist) ? state.wishlist : [];
  const summary = $('#wishSummary');
  if (summary) summary.textContent = `${list.length} 个备选地点 · 选择天数后点 + 加入行程`;
  const tabCount = $('#wishTabCount');
  if (tabCount) tabCount.textContent = String(list.length);
  if (!list.length) {
    wrap.innerHTML = `
      <div class="wish-page-empty">
        <div class="wish-page-icon">${ICONS.star}</div>
        <h4>预选清单还是空的</h4>
        <p>点击「探索」列表卡片的星标、地点详情里的「预选」，或直接点地图上的地标，把想去的地方先放这里；想去了再回来点 + 加入对应天的行程。</p>
      </div>`;
    return;
  }
  const target = wishTargetDay();
  const dayOptions = state.plan.days.length
    ? state.plan.days.map((d, i) =>
      `<option value="${esc(d.id)}"${target && d.id === target.id ? ' selected' : ''}>第 ${i + 1} 天</option>`
    ).join('')
    : '<option value="">加入时自动创建第 1 天</option>';
  const planDayIndex = {};
  state.plan.days.forEach((d, i) => {
    d.items.forEach((it) => {
      if (!(it.id in planDayIndex)) planDayIndex[it.id] = i;
    });
  });
  wrap.innerHTML = `
    <div class="wish-card-head">
      <span class="wish-title">${ICONS.star}<strong>备选地点</strong><em>${list.length}</em></span>
      <span class="wish-head-actions">
        <select id="wishDaySelect" title="选择要加入的行程天数">${dayOptions}</select>
        <button type="button" class="mini-text-btn danger" id="wishClearBtn" title="清空预选清单">清空</button>
      </span>
    </div>
    <div class="wish-list">
      ${list.map((w) => {
        const inDay = planDayIndex[w.id];
        return `
        <div class="wish-item${inDay !== undefined ? ' in-plan' : ''}" data-wish-id="${esc(w.id)}">
          <button type="button" class="wish-item-main" data-action="wish-open" title="查看详情">
            <span class="wish-item-name">${esc(w.name)}</span>
            <span class="wish-item-sub">${inDay !== undefined ? `<em class="wish-inplan-tag">已在第 ${inDay + 1} 天</em>` : ''}${esc(w.typeName || kindLabel(w.kind))}${w.adname ? ` · ${esc(w.adname)}` : ''}</span>
          </button>
          <button type="button" class="wish-add-btn" data-action="wish-add" title="${inDay !== undefined ? '再次加入所选天的行程' : '加入所选天的行程'}">${ICONS.plus}</button>
          <button type="button" class="wish-remove-btn" data-action="wish-remove" title="移出预选清单">${ICONS.x}</button>
        </div>`;
      }).join('')}
    </div>`;
}

function updateWishUI() {
  renderWishCard();
  renderMarkers();
  updateWishButtons();
}

function toggleWishlist(poi) {
  if (!poi || !Array.isArray(poi.location)) return false;
  const idx = (state.wishlist || []).findIndex((w) => w.id === poi.id);
  if (idx >= 0) {
    state.wishlist.splice(idx, 1);
    saveWishlist();
    updateWishUI();
    toast(`已移出预选清单 · ${poi.name}`, 'info');
    return false;
  }
  state.wishlist.push({ ...poi, intro: poi.intro || buildIntro(poi) });
  saveWishlist();
  updateWishUI();
  toast(`已加入预选清单 · ${poi.name}（可随时加入行程）`, 'success');
  return true;
}

function removeWishItem(id) {
  const idx = (state.wishlist || []).findIndex((w) => w.id === id);
  if (idx < 0) return;
  const removed = state.wishlist.splice(idx, 1)[0];
  saveWishlist();
  updateWishUI();
  toast(`已移出预选清单 · ${removed.name}`, 'info');
}

function addWishItemToDay(id, dayId) {
  const wish = (state.wishlist || []).find((w) => w.id === id);
  if (!wish) return;
  // 还没有任何行程天时，选择“自动创建第 1 天”也能直接加入
  if (!state.plan.days.length) {
    addToDay(wish, null);
    return;
  }
  const day = state.plan.days.find((d) => d.id === dayId) || wishTargetDay();
  if (!day) return;
  if (day.items.some((it) => it.id === wish.id)) {
    toast(`「${wish.name}」已经在第 ${state.plan.days.indexOf(day) + 1} 天的行程里了`, 'warn');
    return;
  }
  addToDay(wish, day.id);
}

/* ---------- 行程渲染 ---------- */
function computeSchedule(day) {
  const route = state.routes[day.id];
  const startMin = timeToMinutes(day.startTime);
  const withHome = !!getHomeNode() && day.items.length > 0;
  const legs = route && Array.isArray(route.legs) ? route.legs : null;
  let cur = startMin;
  let known = true;
  const items = [];

  day.items.forEach((item, i) => {
    let leg = null;
    if (withHome) leg = legs ? legs[i] : null;
    else if (i > 0) leg = legs ? legs[i - 1] : null;
    if (i === 0 && !withHome) {
      items.push({ arrive: cur, label: '出发' });
      return;
    }
    if (leg && leg.ok) {
      if (known) cur += Math.round(leg.duration / 60);
      items.push({ arrive: known ? cur : null, label: '' });
    } else {
      known = false;
      items.push({ arrive: null, label: '' });
    }
  });

  items.forEach((it, i) => {
    if (it.arrive === null || it.arrive === undefined) {
      it.text = '--:--';
      it.label = '待规划';
      return;
    }
    it.text = fmtHM(it.arrive);
    it.label = it.arrive >= 1440 ? '次日到达' : (withHome ? '预计到达' : (i === 0 ? '出发' : '预计到达'));
  });

  let returnHome = null;
  if (withHome) {
    const retLeg = legs && legs.length >= day.items.length + 1 ? legs[day.items.length] : null;
    if (known && retLeg && retLeg.ok) {
      cur += Math.round(retLeg.duration / 60);
      returnHome = { text: fmtHM(cur), nextDay: cur >= 1440, known: true };
    } else {
      returnHome = { text: '--:--', nextDay: false, known: false };
    }
  }
  return { items, returnHome, departText: fmtHM(startMin), withHome };
}

function renderLegHtml(leg, loading, dayId, legIdx) {
  if (loading) return `<div class="plan-leg loading"><span class="leg-dot"></span>正在智能推荐步行 / 公交地铁 / 打车…</div>`;
  if (!leg) return `<div class="plan-leg"><span class="leg-dot"></span>等待规划路线…</div>`;
  const mode = leg.mode || 'taxi';
  const icon = mode === 'walk' ? ICONS.walk : (mode === 'transit' ? (leg.transitKind === 'subway' ? ICONS.subway : ICONS.bus) : ICONS.taxi);
  const focused = !!(state.focusLeg && state.focusLeg.dayId === dayId && state.focusLeg.legIndex === legIdx);
  const attrs = `data-action="focus-leg" data-day-id="${esc(dayId)}" data-leg-index="${legIdx}" role="button" tabindex="0"`;
  if (leg.ok) {
    let text;
    if (mode === 'walk') {
      text = `步行 <strong>${formatDistance(leg.distance)}</strong> · 约 <strong>${formatDuration(leg.duration)}</strong>`;
    } else if (mode === 'transit') {
      text = `${transitChainHtml(leg)} · 约 <strong>${formatDuration(leg.duration)}</strong>${leg.cost ? ` · ¥${formatCost(leg.cost)}` : ''}`;
    } else {
      text = `打车 <strong>${formatDistance(leg.distance)}</strong> · 约 <strong>${formatDuration(leg.duration)}</strong> · 预估 ¥${formatCost(leg.cost)}`;
    }
    return `<div class="plan-leg mode-${mode}${focused ? ' focused' : ''}" ${attrs} title="点击在地图上查看这段路线${leg.tip ? `：${esc(leg.tip)}` : ''}（再次点击取消选中）">${icon}<span>${text}</span></div>`;
  }
  return `<div class="plan-leg error${focused ? ' focused' : ''}" ${attrs} title="点击在地图上查看这段路线（再次点击取消选中）">${icon}<span>${mode === 'walk' ? '步行' : '路线'}获取失败，直线约 <strong>${formatDistance(leg.distance)}</strong></span></div>`;
}

function renderPlan() {
  const wrap = $('#planDays');
  if (!wrap) return;
  normalizeFocusState();
  const days = state.plan.days;
  const home = getHomeNode();
  const totalItems = days.reduce((s, d) => s + d.items.length, 0);
  $('#planSummary').textContent = `${days.length} 天 · ${totalItems} 个地点`;
  updatePlanToolbar();

  if (!days.length) {
    wrap.innerHTML = `
      <div class="plan-empty">
        <div class="state-icon">${ICONS.route}</div>
        <h4>还没有行程</h4>
        <p>点击下方「添加一天」，再从「探索」把想去的景点和美食加入对应天数；设置根据地后会自动规划往返路线。</p>
      </div>`;
    return;
  }

  const keepPlanScroll = wrap.scrollTop;
  wrap.innerHTML = days.map((day, dayIdx) => {
    const color = dayColor(dayIdx);
    const active = day.id === state.plan.activeDayId;
    const route = state.routes[day.id];
    const loading = !route || route.status === 'loading';
    const withHome = !!home && day.items.length > 0;
    const schedule = computeSchedule(day);

    let itemsHtml = '';
    if (withHome) {
      itemsHtml += `
        <div class="plan-home-row">
          <div class="plan-home-time"><strong>${schedule.departText}</strong><span>出发</span></div>
          <div class="plan-home-badge">${ICONS.home}</div>
          <div class="plan-home-main">
            <div class="plan-home-title">从根据地出发</div>
            <div class="plan-home-sub">${esc(home.name)}</div>
          </div>
        </div>`;
      itemsHtml += renderLegHtml(route && route.legs ? route.legs[0] : null, loading, day.id, 0);
    }

    day.items.forEach((item, i) => {
      const sch = schedule.items[i] || {};
      const focusedItem = !!(state.focusItem && state.focusItem.dayId === day.id && state.focusItem.itemId === item.id);
      itemsHtml += `
        <div class="plan-item${focusedItem ? ' focused' : ''}" data-item-id="${esc(item.id)}" data-action="open-item" draggable="false" title="在地图上显示详情卡片，并同步「地点详情」（再次点击取消选中）">
          <span class="plan-item-drag" title="按住拖拽调整顺序或拖到其他天">${ICONS.grip}</span>
          <div class="plan-item-time"><strong>${sch.text || '--:--'}</strong><span>${sch.label || '待规划'}</span></div>
          <div class="plan-item-no">${i + 1}</div>
          <div class="plan-item-main">
            <div class="plan-item-name">${esc(item.name)}</div>
            <div class="plan-item-sub">${esc(item.typeName || kindLabel(item.kind))}${item.adname ? ` · ${esc(item.adname)}` : ''}</div>
          </div>
          <div class="plan-item-actions">
            <button class="mini-icon-btn" data-action="move-up" title="上移" ${i === 0 ? 'disabled' : ''}>${ICONS.arrowUp}</button>
            <button class="mini-icon-btn" data-action="move-down" title="下移" ${i === day.items.length - 1 ? 'disabled' : ''}>${ICONS.arrowDown}</button>
            <button class="mini-icon-btn danger" data-action="remove-item" title="移出行程">${ICONS.x}</button>
          </div>
        </div>`;
      if (i < day.items.length - 1) {
        const legIdx = withHome ? i + 1 : i;
        itemsHtml += renderLegHtml(route && route.legs ? route.legs[legIdx] : null, loading, day.id, legIdx);
      }
    });

    if (!day.items.length) {
      itemsHtml = `
        <div class="day-empty">
          ${ICONS.route}
          <span>这一天还没有安排地点<br>点击「探索」里的「+ 行程」添加${home ? '，路线会自动从根据地出发并返回' : '，设置根据地后自动规划往返路线'}</span>
        </div>`;
    } else if (withHome) {
      const retLegIdx = day.items.length;
      itemsHtml += renderLegHtml(route && route.legs ? route.legs[retLegIdx] : null, loading, day.id, retLegIdx);
      const ret = schedule.returnHome || { text: '--:--', nextDay: false };
      itemsHtml += `
        <div class="plan-home-row return">
          <div class="plan-home-time"><strong>${ret.text}</strong><span>${ret.nextDay ? '次日到达' : '预计到达'}</span></div>
          <div class="plan-home-badge">${ICONS.home}</div>
          <div class="plan-home-main">
            <div class="plan-home-title">返回根据地</div>
            <div class="plan-home-sub">${esc(home.name)}</div>
          </div>
        </div>`;
    }

    let footHtml = '';
    if (day.items.length) {
      if (loading) {
        footHtml = `<div class="day-foot"><span>正在智能规划路线与交通方式…</span></div>`;
      } else if (route && Array.isArray(route.legs) && route.legs.length) {
        const cost = Math.round(route.totalCost || 0);
        footHtml = `<div class="day-foot"><span>全程约 <strong>${formatDistance(route.totalDistance)}</strong> · 耗时约 <strong>${formatDuration(route.totalDuration)}</strong></span><span>${cost > 0 ? `交通约 <strong>¥${cost}</strong>` : '智能出行'}</span></div>`;
      } else {
        footHtml = `<div class="day-foot"><span>再加 1 个地点，或设置根据地为起点，即可自动规划路线</span></div>`;
      }
    }

    const exportHtml = day.items.length ? `
        <div class="day-export-row">
          <button type="button" class="day-export-btn" data-action="export-day-image" data-day-id="${esc(day.id)}" title="生成这一天的路线图图片（PNG），方便发到手机查看">路线图图片</button>
          <button type="button" class="day-export-btn" data-action="export-day-doc" data-day-id="${esc(day.id)}" title="生成这一天的手机行程单文档（HTML），可在手机浏览器打开">行程单文档</button>
        </div>` : '';

    return `
      <section class="day-card${active ? ' active' : ''}" data-day-id="${esc(day.id)}" style="--day:${color}">
        <div class="day-head">
          <div class="day-title">
            <span class="day-badge">第 ${dayIdx + 1} 天</span>
            <input type="date" class="day-date" value="${esc(day.date)}" title="游玩日期" />
          </div>
          <div class="day-head-actions">
            <button class="day-tool" data-action="fit-day" title="在地图上查看当天路线">${ICONS.target}</button>
            <button class="day-tool danger" data-action="remove-day" title="删除这一天">${ICONS.trash}</button>
          </div>
        </div>
        <div class="day-settings">
          <span class="setting-pill" title="出发时间">${ICONS.clock}<input type="time" class="day-time" value="${esc(day.startTime)}" /></span>
          <span class="setting-pill auto-pill" title="系统会自动在步行、公交/地铁、打车之间选择最合适的方式">${ICONS.sparkles}<span>智能推荐交通</span></span>
        </div>
        <div class="day-items">${itemsHtml}</div>
        ${footHtml}${exportHtml}
      </section>`;
  }).join('');
  if (keepPlanScroll > 0) wrap.scrollTop = keepPlanScroll;

  if (typeof refreshDetailDaySelect === 'function' && $('#detailDaySelect')) refreshDetailDaySelect(state.detailDayId);
  renderWishCard();
  if (typeof updateWishButtons === 'function') updateWishButtons();
}
