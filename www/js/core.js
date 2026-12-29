/* 基础工具、图标与全局状态 */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

const pickStr = (value) => (Array.isArray(value) || value === null || value === undefined ? '' : String(value).trim());

const STORAGE_KEYS = {
  plan: 'lvtur.plan.v1',
  city: 'lvtur.city.v1',
  notes: 'lvtur.notes.v1',
  home: 'lvtur.home.v1',
  wishlist: 'lvtur.wishlist.v1',
  projectPath: 'lvtur.projectPath.v1'
};

const DAY_COLORS = ['#e8593c', '#2f7ff2', '#15a34a', '#8b3fe0', '#d92662', '#d97706', '#0891b2', '#be185d'];

const PROVINCE_BY_ADCODE = {
  '11': '北京', '12': '天津', '13': '河北', '14': '山西', '15': '内蒙古',
  '21': '辽宁', '22': '吉林', '23': '黑龙江', '31': '上海', '32': '江苏',
  '33': '浙江', '34': '安徽', '35': '福建', '36': '江西', '37': '山东',
  '41': '河南', '42': '湖北', '43': '湖南', '44': '广东', '45': '广西',
  '46': '海南', '50': '重庆', '51': '四川', '52': '贵州', '53': '云南',
  '54': '西藏', '61': '陕西', '62': '甘肃', '63': '青海', '64': '宁夏',
  '65': '新疆', '71': '台湾', '81': '香港', '82': '澳门'
};

const ICONS = {
  star: '<svg viewBox="0 0 24 24" width="12" height="12"><path d="M12 2.6l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.5 6.1 20.6l1.2-6.5L2.5 9.5l6.6-.9L12 2.6z"/></svg>',
  plus: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  check: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>',
  x: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  arrowUp: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 15l6-6 6 6"/></svg>',
  arrowDown: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
  chevronLeft: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
  chevronRight: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg>',
  pinSm: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s7-6.1 7-11a7 7 0 1 0-14 0c0 4.9 7 11 7 11z"/><circle cx="12" cy="10" r="2.4"/></svg>',
  clock: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/></svg>',
  car: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 16l1.6-5.2A2 2 0 0 1 8.5 9.4h7a2 2 0 0 1 1.9 1.4L19 16"/><rect x="3.5" y="15" width="17" height="4.5" rx="1.6"/><circle cx="7.5" cy="19.5" r="1.2"/><circle cx="16.5" cy="19.5" r="1.2"/></svg>',
  target: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>',
  trash: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4.5h6V7M6.5 7l.8 12.5h9.4L17.5 7M10 11v5M14 11v5"/></svg>',
  turnRight: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 20v-8a4 4 0 0 1 4-4h7"/><path d="M14 4l4 4-4 4"/></svg>',
  route: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="5" cy="18" r="2.2"/><circle cx="19" cy="6" r="2.2"/><path d="M7.2 17c4-1 1.5-5 4.8-6s2-4 4.8-4" stroke-dasharray="2.5 3"/></svg>',
  photo: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="15" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="M4 17l5-5 4 4 2.5-2.5L20 17"/></svg>',
  empty: '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.6-3.6"/><path d="M8.5 11h5"/></svg>',
  wallet: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M3 10h18M16 14.5h2"/></svg>',
  tag: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12V4h8l10 10-8 8L3 12z"/><circle cx="7.5" cy="8.5" r="1.3"/></svg>',
  compass: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5 5-2z"/></svg>',
  phone: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4h4l1.5 4.5L8 10.5a12 12 0 0 0 5.5 5.5l2-2.5L20 15v4a1.5 1.5 0 0 1-1.6 1.5C10.6 20 4 13.4 3.5 5.6A1.5 1.5 0 0 1 5 4z"/></svg>',
  layers: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/></svg>',
  book: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5v-16z"/><path d="M4 19a2.5 2.5 0 0 1 2.5-2.5H20"/></svg>',
  edit: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z"/><path d="M13.5 5.5l3 3"/></svg>',
  home: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 11.5L12 4l8.5 7.5"/><path d="M5.5 10v9.5h13V10"/><path d="M10 19.5v-5h4v5"/></svg>',
  walk: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="13" cy="4.5" r="1.7"/><path d="M10 20l2.2-5.2L9 12.5l1.6-3.8 3.6-.6 2 3 2.6 1"/><path d="M12.2 14.8L15 20"/></svg>',
  bus: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="3.5" width="14" height="14" rx="2.6"/><path d="M5 10h14M8 17.5v2M16 17.5v2"/><circle cx="8.5" cy="14" r="1"/><circle cx="15.5" cy="14" r="1"/></svg>',
  subway: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5.5" y="3" width="13" height="14" rx="3"/><path d="M5.5 10.5h13M8.5 20l2-3M15.5 20l-2-3"/><circle cx="9" cy="14" r="1"/><circle cx="15" cy="14" r="1"/></svg>',
  taxi: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 16l1.6-5.2A2 2 0 0 1 8.5 9.4h7a2 2 0 0 1 1.9 1.4L19 16"/><rect x="3.5" y="15" width="17" height="4.5" rx="1.6"/><circle cx="7.5" cy="19.5" r="1.2"/><circle cx="16.5" cy="19.5" r="1.2"/><path d="M9.5 6.5h5"/></svg>',
  sparkles: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M11 3l1.7 4.5L17 9l-4.3 1.5L11 15l-1.7-4.5L5 9l4.3-1.5L11 3z"/><path d="M18.5 14l.9 2.3 2.3.9-2.3.9-.9 2.3-.9-2.3-2.3-.9 2.3-.9.9-2.3z"/></svg>',
  send: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 3L10 14"/><path d="M21 3l-7 18-4-7-7-4 18-7z"/></svg>',
  sort: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h9M4 12h6M4 17h4"/><path d="M15 5l5 5-5 5"/></svg>',
  grip: '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>'
};

function uid() {
  return 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function addDays(dateStr, n) {
  const [y, m, d] = String(dateStr || todayStr()).split('-').map(Number);
  const dt = new Date(y || new Date().getFullYear(), (m || 1) - 1, d || 1);
  dt.setDate(dt.getDate() + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function formatDistance(meters) {
  const m = Number(meters) || 0;
  if (m < 1000) return `${Math.round(m)} 米`;
  return `${(m / 1000).toFixed(1)} 公里`;
}

function formatDuration(seconds) {
  const s = Number(seconds) || 0;
  const minutes = Math.round(s / 60);
  if (minutes < 1) return '不到 1 分钟';
  if (minutes < 60) return `${minutes} 分钟`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} 小时 ${m} 分钟` : `${h} 小时`;
}

function timeToMinutes(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  if (!m) return 9 * 60;
  return Number(m[1]) * 60 + Number(m[2]);
}

function fmtHM(totalMinutes) {
  const m = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

function formatCost(cost) {
  const n = Number(cost);
  if (!isFinite(n) || n <= 0) return String(cost || '');
  return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, '');
}

function haversineKm(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

function dayColor(index) {
  return DAY_COLORS[index % DAY_COLORS.length];
}

function normalizePhotoUrl(url) {
  let u = String(url || '').trim();
  if (!u) return '';
  if (u.startsWith('//')) u = 'https:' + u;
  if (u.startsWith('http://')) u = 'https://' + u.slice(7);
  return u;
}

/* ---------- 本地存储 ---------- */
function readStore(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (err) {
    return fallback;
  }
}

function writeStore(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    /* 本地存储不可用时不影响当前会话 */
  }
}

function makeDay(index, date, mode) {
  return {
    id: uid(),
    date: date || todayStr(),
    startTime: '09:00',
    mode: mode === 'walking' ? 'walking' : 'driving',
    items: []
  };
}

function createDefaultPlan() {
  const first = makeDay(0);
  return { days: [first], activeDayId: first.id, autoOrder: false };
}

function sanitizePlanItem(it) {
  if (!it || !it.name) return null;
  const loc = Array.isArray(it.location) ? it.location.map(Number) : [];
  if (loc.length < 2 || !isFinite(loc[0]) || !isFinite(loc[1])) return null;
  return {
    id: String(it.id || `${it.name}_${loc.join(',')}`),
    name: String(it.name),
    kind: it.kind === 'food' ? 'food' : 'sight',
    typecode: pickStr(it.typecode),
    typeName: pickStr(it.typeName),
    typeFull: pickStr(it.typeFull),
    rating: pickStr(it.rating),
    cost: pickStr(it.cost),
    openTime: pickStr(it.openTime),
    tel: pickStr(it.tel),
    address: pickStr(it.address),
    adname: pickStr(it.adname),
    cityname: pickStr(it.cityname),
    pname: pickStr(it.pname),
    businessArea: pickStr(it.businessArea),
    keytag: pickStr(it.keytag),
    location: [loc[0], loc[1]],
    photos: Array.isArray(it.photos) ? it.photos.filter(Boolean).map(String) : [],
    intro: pickStr(it.intro)
  };
}

function normalizePlan(raw) {
  if (!raw || !Array.isArray(raw.days) || !raw.days.length) return createDefaultPlan();
  const days = raw.days.map((d) => ({
    id: String((d && d.id) || uid()),
    date: /^\d{4}-\d{2}-\d{2}$/.test((d && d.date) || '') ? d.date : todayStr(),
    startTime: /^\d{2}:\d{2}$/.test((d && d.startTime) || '') ? d.startTime : '09:00',
    mode: d && d.mode === 'walking' ? 'walking' : 'driving',
    items: d && Array.isArray(d.items) ? d.items.map(sanitizePlanItem).filter(Boolean) : []
  }));
  const activeDayId = days.some((d) => d.id === raw.activeDayId) ? raw.activeDayId : (days[0] ? days[0].id : null);
  // 行程顺序默认按用户选择保留，不再自动重排
  return { days, activeDayId, autoOrder: false };
}

function loadPlan() {
  return normalizePlan(readStore(STORAGE_KEYS.plan, null));
}

function scheduleProjectAutoSave() {
  if (typeof scheduleProjectSave === 'function') scheduleProjectSave();
}

function savePlan() {
  writeStore(STORAGE_KEYS.plan, state.plan);
  scheduleProjectAutoSave();
}

function saveCity() {
  writeStore(STORAGE_KEYS.city, state.city);
  scheduleProjectAutoSave();
}

function saveNotes() {
  writeStore(STORAGE_KEYS.notes, state.notes);
  scheduleProjectAutoSave();
}

function normalizeHome(raw) {
  if (!raw) return null;
  const home = sanitizePlanItem(raw);
  if (!home) return null;
  home.savedId = pickStr(raw.savedId) || home.id;
  return home;
}

function loadHome() {
  return normalizeHome(readStore(STORAGE_KEYS.home, null));
}

function saveHome() {
  if (state.home) writeStore(STORAGE_KEYS.home, state.home);
  else writeStore(STORAGE_KEYS.home, null);
  scheduleProjectAutoSave();
}

function loadWishlist() {
  const raw = readStore(STORAGE_KEYS.wishlist, []);
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  raw.forEach((it) => {
    const poi = sanitizePlanItem(it);
    if (!poi || seen.has(poi.id)) return;
    seen.add(poi.id);
    out.push(poi);
  });
  return out;
}

function saveWishlist() {
  writeStore(STORAGE_KEYS.wishlist, state.wishlist || []);
  scheduleProjectAutoSave();
}

const storedCity = readStore(STORAGE_KEYS.city, null);
const initialCity = storedCity && Array.isArray(storedCity.center) && storedCity.center.length === 2 && storedCity.name
  ? storedCity
  : null;

const state = {
  city: initialCity,
  category: 'sight',
  keyword: '',
  searchKeyword: '',
  cityError: null,
  searchLoading: false,
  loadingCity: false,
  pois: { sight: [], food: [] },
  cityPois: { sight: [], food: [] },
  scope: 'city',
  area: {
    key: '',
    center: null,
    radius: 0,
    loading: false,
    loadingMore: { sight: false, food: false },
    exhausted: { sight: false, food: false },
    error: null
  },
  searchResults: [],
  visible: { sight: true, food: true, route: true, wish: true },
  plan: loadPlan(),
  home: loadHome(),
  wishlist: loadWishlist(),
  wishDayId: null,
  projectPath: (() => { const p = readStore(STORAGE_KEYS.projectPath, ''); return typeof p === 'string' ? p : ''; })(),
  amapKeyStatus: null,
  license: null,
  notes: readStore(STORAGE_KEYS.notes, {}),
  routes: {},
  routeSeq: {},
  selectedPoiId: null,
  focusItem: null,
  focusLeg: null,
  detailPoi: null,
  detailDayId: null,
  galleryIndex: 0,
  rightTab: 'plan',
  homeEditing: false,
  homeSearchKeyword: '',
  homeSearchLoading: false,
  homeResults: []
};

function kindLabel(kind) {
  return kind === 'food' ? '美食' : '景点';
}

function categoryLabel(poi) {
  if (!poi) return '景点';
  if (poi.kind === 'food') return '美食';
  const code = String(poi.typecode || '');
  if (code.startsWith('11') || /风景|旅游|景点|公园/.test(poi.typeFull || '')) return '景点';
  return '地点';
}

function modeLabel(mode) {
  return mode === 'walking' ? '步行' : '驾车';
}
