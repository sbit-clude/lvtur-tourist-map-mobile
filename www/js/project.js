/* 本地行程文件（.lvtur）：导入导出、自定义路径与自动保存 */
const PROJECT_FORMAT = 'lvtur-project';
const PROJECT_VERSION = 1;

let projectSaveTimer = null;
let projectSaveSuspended = false;
let projectSaveErrorAt = 0;
let projectBusy = false;

function projectBasename(filePath) {
  const parts = String(filePath || '').split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
}

function projectSamePath(a, b) {
  const na = String(a || '').replace(/\//g, '\\').toLowerCase();
  const nb = String(b || '').replace(/\//g, '\\').toLowerCase();
  return !!na && na === nb;
}

function buildProjectData() {
  const routes = {};
  Object.keys(state.routes || {}).forEach((dayId) => {
    const r = state.routes[dayId];
    if (!r || r.status !== 'done' || !Array.isArray(r.legs) || !r.legs.length) return;
    routes[dayId] = {
      status: 'done',
      legs: r.legs,
      totalDistance: Number(r.totalDistance) || 0,
      totalDuration: Number(r.totalDuration) || 0,
      totalCost: Number(r.totalCost) || 0
    };
  });
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    app: '旅图 V1.0.0 Android',
    exportedAt: new Date().toISOString(),
    city: state.city || null,
    plan: state.plan,
    wishlist: state.wishlist || [],
    home: state.home || null,
    notes: state.notes || {},
    routes
  };
}

function normalizeProjectCity(raw) {
  if (!raw || typeof raw !== 'object' || !raw.name) return null;
  if (!Array.isArray(raw.center) || raw.center.length < 2) return null;
  const lng = Number(raw.center[0]);
  const lat = Number(raw.center[1]);
  if (!isFinite(lng) || !isFinite(lat)) return null;
  const adcode = pickStr(raw.adcode);
  return {
    name: pickStr(raw.name),
    adcode,
    queryAdcode: pickStr(raw.queryAdcode) || adcode,
    citycode: pickStr(raw.citycode) || adcode,
    center: [lng, lat],
    level: pickStr(raw.level) || 'city',
    province: pickStr(raw.province)
  };
}

function normalizeProjectWishlist(raw) {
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

function normalizeProjectNotes(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  Object.keys(raw).slice(0, 2000).forEach((k) => {
    if (typeof raw[k] === 'string') out[String(k)] = raw[k].slice(0, 5000);
  });
  return out;
}

function normalizeProjectRoutes(raw, plan) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  plan.days.forEach((day) => {
    const r = raw[day.id];
    if (!r || typeof r !== 'object' || !Array.isArray(r.legs)) return;
    const legs = [];
    r.legs.forEach((l) => {
      if (!l || typeof l !== 'object' || !Array.isArray(l.polyline)) return;
      const polyline = [];
      l.polyline.forEach((pt) => {
        if (!Array.isArray(pt) || pt.length < 2) return;
        const lat = Number(pt[0]);
        const lng = Number(pt[1]);
        if (isFinite(lat) && isFinite(lng)) polyline.push([lat, lng]);
      });
      if (polyline.length < 2) return;
      const mode = l.mode === 'walk' || l.mode === 'transit' || l.mode === 'taxi' ? l.mode : 'taxi';
      const normRide = (x) => ({
        label: String(x.label || ''),
        kind: x.kind === 'subway' ? 'subway' : 'bus',
        from: String(x.from || ''),
        to: String(x.to || ''),
        stops: Number(x.stops) || 0,
        duration: Number(x.duration) || 0
      });
      const leg = {
        fromId: pickStr(l.fromId),
        toId: pickStr(l.toId),
        ok: !!l.ok,
        mode,
        transitLabels: Array.isArray(l.transitLabels) ? l.transitLabels.map(String) : [],
        transitRides: Array.isArray(l.transitRides)
          ? l.transitRides.filter((x) => x && typeof x === 'object').map(normRide)
          : [],
        transitSteps: Array.isArray(l.transitSteps)
          ? l.transitSteps.filter((x) => x && typeof x === 'object').map((x) => {
            if (x.type === 'walk') {
              return { type: 'walk', distance: Number(x.distance) || 0, duration: Number(x.duration) || 0 };
            }
            return { type: 'ride', ...normRide(x) };
          })
          : [],
        distance: Number(l.distance) || 0,
        duration: Number(l.duration) || 0,
        cost: Number(l.cost) || 0,
        polyline,
        tip: pickStr(l.tip)
      };
      if (l.transitKind === 'subway' || l.transitKind === 'bus') leg.transitKind = l.transitKind;
      if (isFinite(Number(l.walkingDistance))) leg.walkingDistance = Number(l.walkingDistance);
      legs.push(leg);
    });
    if (!legs.length) return;
    const okLegs = legs.filter((l) => l.ok);
    out[day.id] = {
      status: 'done',
      legs,
      totalDistance: okLegs.reduce((s, l) => s + l.distance, 0),
      totalDuration: okLegs.reduce((s, l) => s + l.duration, 0),
      totalCost: legs.reduce((s, l) => s + (l.cost || 0), 0)
    };
  });
  return out;
}

function normalizeProjectData(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (raw.format && raw.format !== PROJECT_FORMAT) return null;
  if (!raw.plan || typeof raw.plan !== 'object') return null;
  const plan = normalizePlan(raw.plan);
  return {
    city: normalizeProjectCity(raw.city),
    plan,
    wishlist: normalizeProjectWishlist(raw.wishlist),
    home: normalizeHome(raw.home),
    notes: normalizeProjectNotes(raw.notes),
    routes: normalizeProjectRoutes(raw.routes, plan)
  };
}

function projectHasContent() {
  const hasPlanItems = (state.plan.days || []).some((d) => d.items && d.items.length);
  return hasPlanItems || (state.wishlist || []).length > 0 || !!state.home || !!state.city;
}

function applyProjectData(data, opts = {}) {
  projectSaveSuspended = true;
  try {
    state.city = data.city;
    state.plan = data.plan;
    state.wishlist = data.wishlist;
    state.home = data.home;
    state.notes = data.notes;
    state.routes = data.routes;
    state.visible = { sight: true, food: true, route: true, wish: true };
    state.routeSeq = {};
    state.plan.days.forEach((d) => {
      state.routeSeq[d.id] = (state.routeSeq[d.id] || 0) + 100;
    });
    state.category = 'sight';
    state.keyword = '';
    state.searchKeyword = '';
    state.searchLoading = false;
    state.searchResults = [];
    state.pois = { sight: [], food: [] };
    state.cityPois = { sight: [], food: [] };
    state.selectedPoiId = null;
    state.focusItem = null;
    state.focusLeg = null;
    state.detailPoi = null;
    state.detailDayId = null;
    state.galleryIndex = 0;
    state.homeEditing = false;
    state.homeResults = [];
    state.homeSearchKeyword = '';
    state.homeSearchLoading = false;
    state.wishDayId = null;
    state.cityError = null;
    state.loadingCity = false;
    if (opts.path) state.projectPath = opts.path;
    if (typeof resetAreaState === 'function') resetAreaState();
    if (typeof clearAreaCache === 'function') clearAreaCache();
    if (typeof poiCache !== 'undefined') poiCache.clear();
    if (typeof routeCache !== 'undefined') routeCache.clear();
    if (typeof distCache !== 'undefined') distCache.clear();
    saveCity();
    savePlan();
    saveWishlist();
    saveHome();
    saveNotes();
    if (state.projectPath) writeStore(STORAGE_KEYS.projectPath, state.projectPath);
    else {
      try { localStorage.removeItem(STORAGE_KEYS.projectPath); } catch (err) { /* ignore */ }
    }
  } finally {
    projectSaveSuspended = false;
  }
}

function renderProjectFileHint() {
  const el = $('#planSaveHintText');
  if (el) {
    if (state.projectPath) {
      el.textContent = `配置文件：${state.projectPath}（修改自动保存）`;
      el.title = `当前配置文件：${state.projectPath}\n修改会自动保存到该文件；「导出」只是另存分享副本，不会改变这里`;
    } else {
      el.textContent = '配置文件尚未初始化';
      el.title = '正在初始化本地配置文件';
    }
  }
  const btn = $('#changeProjectPathBtn');
  if (btn) btn.disabled = !state.projectPath;
}

// 首次启动时把配置落到一个明确的本地文件，避免只存在于 Local Storage 里找不到
async function initProjectFile() {
  if (!window.projectApi || typeof window.projectApi.defaultPath !== 'function') return;
  try {
    if (!state.projectPath) {
      const res = await window.projectApi.defaultPath();
      if (res && res.ok && res.path) {
        state.projectPath = res.path;
        writeStore(STORAGE_KEYS.projectPath, state.projectPath);
      }
    }
    if (state.projectPath) await flushProjectSave();
  } catch (err) {
    /* ignore */
  }
  renderProjectFileHint();
}

async function changeProjectPathFile() {
  if (projectBusy) return;
  if (!window.projectApi || typeof window.projectApi.chooseConfigPath !== 'function') {
    toast('当前环境不支持修改配置路径', 'warn');
    return;
  }
  const btn = $('#changeProjectPathBtn');
  projectBusy = true;
  if (btn) btn.disabled = true;
  try {
    const suggested = state.projectPath ? projectBasename(state.projectPath) : '我的行程.lvtur';
    const picked = await window.projectApi.chooseConfigPath(suggested);
    if (!picked || picked.ok === false) {
      toast(`选择配置位置失败：${(picked && picked.error) || '未知错误'}`, 'error');
      return;
    }
    if (picked.canceled) return;
    if (projectSamePath(state.projectPath, picked.path)) {
      await flushProjectSave();
      renderProjectFileHint();
      toast(`当前配置文件仍为：${state.projectPath}`, 'info');
      return;
    }
    if (state.projectPath) await flushProjectSave();
    const res = await window.projectApi.write(picked.path, buildProjectData());
    if (!res || res.ok === false) {
      toast(`保存配置文件失败：${(res && res.error) || '请检查路径是否可写'}`, 'error');
      return;
    }
    const oldPath = state.projectPath;
    state.projectPath = res.path || picked.path;
    writeStore(STORAGE_KEYS.projectPath, state.projectPath);
    renderProjectFileHint();
    toast(`配置文件已切换到：${state.projectPath}${oldPath ? '（旧文件仍保留在原位置）' : ''}`, 'success');
  } catch (err) {
    toast(`修改配置位置失败：${err.message || err}`, 'error');
  } finally {
    projectBusy = false;
    if (btn) btn.disabled = !state.projectPath;
  }
}

async function flushProjectSave() {
  clearTimeout(projectSaveTimer);
  projectSaveTimer = null;
  if (!state.projectPath) return;
  if (projectSaveSuspended) return;
  if (!window.projectApi || typeof window.projectApi.write !== 'function') return;
  const filePath = state.projectPath;
  const data = buildProjectData();
  try {
    const res = await window.projectApi.write(filePath, data);
    if (!res || res.ok === false) {
      const now = Date.now();
      if (now - projectSaveErrorAt > 10000) {
        projectSaveErrorAt = now;
        if (typeof toast === 'function') {
          toast(`当前行程文件无法写入（${(res && res.error) || '请检查文件是否只读'}），可用「导出」另存到其他位置`, 'warn');
        }
      }
    }
  } catch (err) {
    /* 忽略自动保存异常，数据仍保存在本机 */
  }
}

function scheduleProjectSave() {
  if (!state.projectPath || projectSaveSuspended) return;
  clearTimeout(projectSaveTimer);
  projectSaveTimer = setTimeout(() => {
    projectSaveTimer = null;
    flushProjectSave();
  }, 350);
}

function fitProjectView() {
  if (typeof map === 'undefined' || !map) return;
  const pts = [];
  (state.plan.days || []).forEach((day) => {
    (day.items || []).forEach((it) => {
      if (Array.isArray(it.location) && isFinite(it.location[1])) pts.push([it.location[1], it.location[0]]);
    });
  });
  (state.wishlist || []).forEach((w) => {
    if (Array.isArray(w.location) && isFinite(w.location[1])) pts.push([w.location[1], w.location[0]]);
  });
  if (state.home && Array.isArray(state.home.location) && isFinite(state.home.location[1])) {
    pts.push([state.home.location[1], state.home.location[0]]);
  }
  Object.keys(state.routes || {}).forEach((dayId) => {
    const route = state.routes[dayId];
    if (!route || !Array.isArray(route.legs)) return;
    route.legs.forEach((leg) => {
      (leg.polyline || []).forEach((p) => {
        if (Array.isArray(p) && isFinite(p[0]) && isFinite(p[1])) pts.push([p[0], p[1]]);
      });
    });
  });
  if (!pts.length) {
    if (state.city && Array.isArray(state.city.center)) {
      map.setView([state.city.center[1], state.city.center[0]], 12, { animate: false });
    }
    return;
  }
  if (pts.length === 1) {
    map.setView(pts[0], 15, { animate: false });
    return;
  }
  const bounds = L.latLngBounds(pts);
  if (bounds.isValid()) map.fitBounds(bounds.pad(0.14), { padding: [50, 50], maxZoom: 15.5, animate: false });
}

async function refreshUIAfterProjectLoad() {
  const keyBound = !!(state.amapKeyStatus && state.amapKeyStatus.bound);
  const kw = $('#keywordInput');
  if (kw) kw.value = '';
  const kwClear = $('#keywordClear');
  if (kwClear) kwClear.hidden = true;
  renderCityHead();
  renderTabs();
  renderScopeBar();
  renderList();
  renderHomeCard();
  renderPlaceDetail();
  renderWishCard();
  renderPlan();
  if (typeof updateWishButtons === 'function') updateWishButtons();
  renderMarkers();
  renderRouteLines();
  renderProjectFileHint();
  if (typeof switchRightTab === 'function') switchRightTab('plan');
  if (state.city && keyBound) {
    try {
      await loadCity(state.city, { skipSave: true });
    } catch (err) { /* 城市加载失败时仍保留已导入的标点与路线 */ }
  }
  fitProjectView();
  if (keyBound) {
    state.plan.days.forEach((day) => {
      if (day.items.length && !state.routes[day.id]) {
        if (typeof computeDayRoute === 'function') computeDayRoute(day.id);
      }
    });
  }
}

async function exportProjectFile() {
  if (projectBusy) return;
  if (!window.projectApi || typeof window.projectApi.exportFile !== 'function') {
    toast('当前环境不支持导出文件', 'warn');
    return;
  }
  const btn = $('#exportProjectBtn');
  projectBusy = true;
  if (btn) btn.disabled = true;
  try {
    if (state.projectPath) await flushProjectSave();
    const cityName = (state.city && state.city.name) || '我的行程';
    const suggested = `旅图行程-${cityName}-${todayStr()}`;
    const res = await window.projectApi.exportFile(buildProjectData(), suggested);
    if (!res || res.ok === false) {
      toast(`导出失败：${(res && res.error) || '未知错误'}`, 'error');
      return;
    }
    if (res.canceled) return;
    // 导出只是另存分享副本，不改变当前配置文件，避免后续编辑把导出的文件覆盖掉
    const totalItems = state.plan.days.reduce((s, d) => s + d.items.length, 0);
    toast(`已导出副本：${projectBasename(res.path)}（${state.plan.days.length} 天 · ${totalItems} 个地点 · ${(state.wishlist || []).length} 个预选），当前配置文件不变`, 'success');
  } catch (err) {
    toast(`导出失败：${err.message || err}`, 'error');
  } finally {
    projectBusy = false;
    if (btn) btn.disabled = false;
  }
}

async function importProjectFile() {
  if (projectBusy) return;
  if (!window.projectApi || typeof window.projectApi.importFile !== 'function') {
    toast('当前环境不支持导入文件', 'warn');
    return;
  }
  const btn = $('#importProjectBtn');
  projectBusy = true;
  if (btn) btn.disabled = true;
  try {
    const res = await window.projectApi.importFile();
    if (!res || res.ok === false) {
      toast(`导入失败：${(res && res.error) || '未知错误'}`, 'error');
      return;
    }
    if (res.canceled) return;
    const data = normalizeProjectData(res.data);
    if (!data) {
      toast('文件格式不正确，请选择旅图导出的 .lvtur 行程文件', 'error');
      return;
    }
    const samePath = projectSamePath(state.projectPath, res.path);
    const hasOwn = projectHasContent();
    if (hasOwn && !samePath) {
      const msg = state.projectPath
        ? `导入后会把所选文件作为当前行程文件，之后修改会自动保存到该文件。\n\n你当前的行程「${projectBasename(state.projectPath)}」会先保存在应用内，不会被覆盖；之后可再点「导入」切回自己的行程文件。\n\n确定继续导入吗？`
        : '导入会把所选文件作为当前行程文件。\n\n你当前的行程会先自动备份在应用内，不会被覆盖。\n\n确定继续导入吗？';
      if (!window.confirm(msg)) return;
    }
    let backupPath = '';
    if (hasOwn && !samePath) {
      if (state.projectPath) {
        await flushProjectSave();
        backupPath = state.projectPath;
      } else {
        const bk = await window.projectApi.backup(buildProjectData());
        if (bk && bk.ok) backupPath = bk.path;
      }
    }
    applyProjectData(data, { path: res.path });
    await refreshUIAfterProjectLoad();
    if (backupPath) {
      toast(`你原来的行程已保留：${projectBasename(backupPath)}`, 'info');
    }
    const totalItems = state.plan.days.reduce((s, d) => s + d.items.length, 0);
    toast(`已导入：${projectBasename(res.path)}（${state.plan.days.length} 天 · ${totalItems} 个地点 · ${(state.wishlist || []).length} 个预选）`, 'success');
  } catch (err) {
    toast(`导入失败：${err.message || err}`, 'error');
  } finally {
    projectBusy = false;
    if (btn) btn.disabled = false;
  }
}
