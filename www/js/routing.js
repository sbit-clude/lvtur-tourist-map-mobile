/* 智能路线规划：自动选择步行 / 公交地铁 / 打车，并基于根据地安排路线 */
const routeCache = new Map();
const distCache = new Map();
let replanChain = Promise.resolve();
let routeTimer = null;

function decodePolyline(polylineStr, target) {
  String(polylineStr || '').split(';').forEach((pair) => {
    const [lng, lat] = pair.split(',').map(Number);
    if (isFinite(lng) && isFinite(lat)) target.push([lat, lng]);
  });
}

function parseStepsPolyline(steps, originLoc, destLoc) {
  const pts = [];
  (Array.isArray(steps) ? steps : []).forEach((step) => decodePolyline(step && step.polyline, pts));
  if (pts.length < 2) {
    return [[originLoc[1], originLoc[0]], [destLoc[1], destLoc[0]]];
  }
  return pts;
}

function estimateTaxiCost(distanceM, durationS) {
  const km = (Number(distanceM) || 0) / 1000;
  const minutes = (Number(durationS) || 0) / 60;
  const cost = 13 + Math.max(0, km - 3) * 2.6 + Math.min(minutes, 90) * 0.4;
  return Math.max(13, Math.round(cost));
}

async function fetchWalkingRoute(origin, destination, originLoc, destLoc) {
  try {
    const res = await amapGetLimited('/v3/direction/walking', { origin, destination }, 1);
    const p = res.ok && res.data && res.data.route && Array.isArray(res.data.route.paths) ? res.data.route.paths[0] : null;
    if (!p) return null;
    return {
      distance: Number(p.distance) || 0,
      duration: Number(p.duration) || 0,
      polyline: parseStepsPolyline(p.steps, originLoc, destLoc)
    };
  } catch (err) {
    return null;
  }
}

async function fetchDrivingRoute(origin, destination, originLoc, destLoc) {
  try {
    const res = await amapGetLimited('/v3/direction/driving', { origin, destination, strategy: 0, extensions: 'base' }, 1);
    const p = res.ok && res.data && res.data.route && Array.isArray(res.data.route.paths) ? res.data.route.paths[0] : null;
    if (!p) return null;
    return {
      distance: Number(p.distance) || 0,
      duration: Number(p.duration) || 0,
      polyline: parseStepsPolyline(p.steps, originLoc, destLoc)
    };
  } catch (err) {
    return null;
  }
}

async function fetchTransitRoute(origin, destination) {
  const cityCode = String((state.city && (state.city.citycode || state.city.adcode)) || '');
  try {
    const res = await amapGetLimited('/v3/direction/transit/integrated', {
      origin,
      destination,
      city: cityCode,
      cityd: cityCode,
      strategy: 0,
      nightflag: 0
    }, 1);
    const transits = res.ok && res.data && res.data.route && Array.isArray(res.data.route.transits) ? res.data.route.transits : [];
    if (!transits.length) return null;
    const best = transits.slice().sort((a, b) => (Number(a.duration) || 1e9) - (Number(b.duration) || 1e9))[0];
    const pts = [];
    const labels = [];
    const rides = [];
    const steps = [];
    let hasSubway = false;
    let walkedMeters = 0;

    (best.segments || []).forEach((seg) => {
      const walking = seg.walking || {};
      const walkDist = Number(walking.distance) || 0;
      let walkDur = Number(walking.duration) || 0;
      (walking.steps || []).forEach((st) => decodePolyline(st && st.polyline, pts));
      if (walkDist > 0 || walkDur > 0) {
        if (!walkDur && walkDist) walkDur = Math.round(walkDist / 1.15);
        if (walkDist >= 10 || walkDur >= 20) {
          const walkStep = { type: 'walk', distance: Math.round(walkDist), duration: Math.round(walkDur) };
          steps.push(walkStep);
          walkedMeters += walkDist;
        }
      }
      const buses = seg.bus && Array.isArray(seg.bus.buslines) ? seg.bus.buslines : [];
      if (buses.length) {
        const bus = buses[0];
        const rawName = String(bus.name || '').replace(/\(.*?\)|（.*?）/g, '').trim();
        const isSubway = /地铁|号线/.test(rawName) || /地铁/.test(bus.type || '');
        if (isSubway) hasSubway = true;
        const label = isSubway ? rawName : (/^公交/.test(rawName) ? rawName : `公交${rawName}`);
        if (label && !labels.includes(label)) labels.push(label);
        const depStop = bus.departure_stop && bus.departure_stop.name ? String(bus.departure_stop.name) : '';
        const arrStop = bus.arrival_stop && bus.arrival_stop.name ? String(bus.arrival_stop.name) : '';
        const stops = Number(bus.via_num) || 0;
        const busDur = Number(bus.duration) || 0;
        if (label) {
          rides.push({
            label,
            kind: isSubway ? 'subway' : 'bus',
            from: depStop,
            to: arrStop,
            stops,
            duration: busDur
          });
          steps.push({
            type: 'ride',
            label,
            kind: isSubway ? 'subway' : 'bus',
            from: depStop,
            to: arrStop,
            stops,
            duration: busDur
          });
        }
        decodePolyline(bus.polyline, pts);
      }
    });

    const [oLng, oLat] = origin.split(',').map(Number);
    const [dLng, dLat] = destination.split(',').map(Number);
    const polyline = [];
    if (isFinite(oLat) && isFinite(oLng)) polyline.push([oLat, oLng]);
    pts.forEach((pt) => {
      const last = polyline[polyline.length - 1];
      if (!last || Math.abs(last[0] - pt[0]) + Math.abs(last[1] - pt[1]) > 1e-6) polyline.push(pt);
    });
    if (isFinite(dLat) && isFinite(dLng)) polyline.push([dLat, dLng]);

    return {
      distance: Number(best.distance) || 0,
      duration: Number(best.duration) || 0,
      cost: Number(best.cost) || 0,
      walkingDistance: Number(best.walking_distance) || Math.round(walkedMeters),
      labels,
      rides,
      steps,
      kind: hasSubway ? 'subway' : 'bus',
      polyline
    };
  } catch (err) {
    return null;
  }
}

function chooseBestLeg(originNode, destNode, walk, drive, transit) {
  const straightM = haversineKm(originNode.location, destNode.location) * 1000;
  const walkDist = walk ? walk.distance : Infinity;
  const closeWalk = straightM <= 1500;
  if (walk && (walkDist <= 1500 || closeWalk || (walkDist <= 2500 && walk.duration <= 33 * 60 && (!drive || walk.duration <= drive.duration * 4)))) {
    return {
      ok: true,
      mode: 'walk',
      transitLabels: [],
      distance: walk.distance,
      duration: walk.duration,
      cost: 0,
      polyline: walk.polyline,
      tip: closeWalk ? '距离很近，推荐步行' : '距离较近，推荐步行'
    };
  }

  // 直线距离很近但步行接口未返回结果时，直接按步行兜底，避免误推荐打车
  if (closeWalk) {
    const dist = Math.round(Math.max(50, straightM * 1.25));
    const duration = Math.round((dist / 1000 / 4.5) * 3600);
    return {
      ok: true,
      mode: 'walk',
      transitLabels: [],
      distance: dist,
      duration,
      cost: 0,
      polyline: [[originNode.location[1], originNode.location[0]], [destNode.location[1], destNode.location[0]]],
      tip: '距离很近，推荐步行'
    };
  }

  const taxi = drive ? {
    ok: true,
    mode: 'taxi',
    transitLabels: [],
    distance: drive.distance,
    duration: drive.duration,
    cost: estimateTaxiCost(drive.distance, drive.duration),
    polyline: drive.polyline,
    tip: `打车预估：约 ${formatDistance(drive.distance)}，${formatDuration(drive.duration)}`
  } : null;

  const bus = transit ? {
    ok: true,
    mode: 'transit',
    transitKind: transit.kind,
    transitLabels: transit.labels,
    transitRides: transit.rides || [],
    transitSteps: transit.steps || [],
    distance: transit.distance,
    duration: transit.duration,
    cost: transit.cost,
    polyline: transit.polyline,
    tip: `公共交通：${(transit.steps || []).map((s) => (s.type === 'walk' ? '步行' : s.label)).join(' → ') || transit.labels.join(' → ') || '公交 / 地铁'}，含步行约 ${Math.round(transit.walkingDistance)} 米`
  } : null;

  if (bus && taxi) {
    const transferPenalty = Math.max(0, (bus.transitLabels ? bus.transitLabels.length : 1) - 1) * 300;
    if (bus.duration + transferPenalty <= taxi.duration * 1.6 + 600) return bus;
    return taxi;
  }
  if (bus) return bus;
  if (taxi) return taxi;
  if (walk) {
    return { ok: true, mode: 'walk', transitLabels: [], distance: walk.distance, duration: walk.duration, cost: 0, polyline: walk.polyline, tip: '推荐步行' };
  }

  // 所有路线接口都失败时，用直线距离兜底
  const straight = haversineKm(originNode.location, destNode.location) * 1000 * 1.25;
  const isWalk = originNode.location && haversineKm(originNode.location, destNode.location) <= 1.2;
  const mode = isWalk ? 'walk' : 'taxi';
  const duration = Math.round((straight / 1000 / (isWalk ? 4.5 : 30)) * 3600);
  return {
    ok: false,
    mode,
    transitLabels: [],
    distance: Math.round(straight),
    duration,
    cost: isWalk ? 0 : estimateTaxiCost(straight, duration),
    polyline: [[originNode.location[1], originNode.location[0]], [destNode.location[1], destNode.location[0]]],
    tip: '路线规划接口暂时不可用'
  };
}

async function fetchAutoLeg(a, b) {
  const cityCode = state.city ? cityQueryCode(state.city) : '';
  const key = `auto|${cityCode}|${a.location[0].toFixed(6)},${a.location[1].toFixed(6)}|${b.location[0].toFixed(6)},${b.location[1].toFixed(6)}`;
  if (routeCache.has(key)) return routeCache.get(key);

  const origin = `${a.location[0]},${a.location[1]}`;
  const destination = `${b.location[0]},${b.location[1]}`;
  const straightM = haversineKm(a.location, b.location) * 1000;
  const closeWalk = straightM <= 1500;
  const wantWalk = straightM <= 3500;
  const wantTransit = !closeWalk && straightM > 700;

  // 近距离只请求步行接口，省去驾车/公交请求，也避免步行接口异常时误判为打车
  const [walk, drive, transit] = await Promise.all([
    wantWalk ? fetchWalkingRoute(origin, destination, a.location, b.location) : Promise.resolve(null),
    closeWalk ? Promise.resolve(null) : fetchDrivingRoute(origin, destination, a.location, b.location),
    wantTransit ? fetchTransitRoute(origin, destination) : Promise.resolve(null)
  ]);
  const leg = chooseBestLeg(a, b, walk, drive, transit);
  routeCache.set(key, leg);
  return leg;
}

/* ---------- 按天计算路线（含根据地的出发与返程） ---------- */
async function computeDayRoute(dayId) {
  const day = state.plan.days.find((d) => d.id === dayId);
  if (!day) return;
  const seq = (state.routeSeq[dayId] || 0) + 1;
  state.routeSeq[dayId] = seq;

  const home = getHomeNode();
  const nodes = [];
  if (home) nodes.push(home);
  day.items.forEach((it) => nodes.push(it));
  if (home && day.items.length) nodes.push(home);

  if (nodes.length < 2) {
    state.routes[dayId] = { status: 'done', legs: [], totalDistance: 0, totalDuration: 0, totalCost: 0 };
    renderRouteLines();
    renderPlan();
    return;
  }

  state.routes[dayId] = { status: 'loading', legs: [] };
  renderPlan();
  renderRouteLines();

  const legs = [];
  for (let i = 0; i < nodes.length - 1; i++) {
    if (state.routeSeq[dayId] !== seq) return;
    const a = nodes[i];
    const b = nodes[i + 1];
    const leg = await fetchAutoLeg(a, b);
    if (state.routeSeq[dayId] !== seq) return;
    legs.push({ fromId: a.id, toId: b.id, ...leg });
  }
  if (state.routeSeq[dayId] !== seq) return;

  const okLegs = legs.filter((l) => l.ok);
  state.routes[dayId] = {
    status: 'done',
    legs,
    totalDistance: okLegs.reduce((s, l) => s + l.distance, 0),
    totalDuration: okLegs.reduce((s, l) => s + l.duration, 0),
    totalCost: legs.reduce((s, l) => s + (l.cost || 0), 0)
  };
  renderRouteLines();
  renderPlan();
}

async function computeAllRoutesNow() {
  const days = state.plan.days.slice();
  await Promise.all(days.map((day) => computeDayRoute(day.id)));
}

function scheduleRouteCompute() {
  clearTimeout(routeTimer);
  routeTimer = setTimeout(() => {
    computeAllRoutesNow();
  }, 160);
}

function requestReplan(opts = {}) {
  clearTimeout(routeTimer);
  replanChain = replanChain.then(async () => {
    if (opts.optimize === 'all') {
      const changed = await optimizeAllDaysInternal();
      if (changed) {
        savePlan();
        renderPlan();
        renderMarkers();
        renderRouteLines();
      }
    } else if (opts.optimize === 'day' && opts.dayId) {
      const day = state.plan.days.find((d) => d.id === opts.dayId);
      if (day && day.items.length >= 2) {
        const changed = await optimizeDayOrder(day);
        if (changed) {
          savePlan();
          renderPlan();
          renderMarkers();
          renderRouteLines();
        }
      }
    }
    if (opts.dayId && state.plan.days.some((d) => d.id === opts.dayId)) {
      await computeDayRoute(opts.dayId);
    } else {
      await computeAllRoutesNow();
    }
  }).catch((err) => {
    console.warn('replan failed', err);
    scheduleRouteCompute();
  });
  return replanChain;
}

function replanForDay(dayId) {
  // 添加/移出行程时按用户选择顺序保留，不自动重排
  return requestReplan({ dayId });
}

/* ---------- 最优顺序（TSP） ---------- */
function locationPairKey(a, b) {
  return `${a[0].toFixed(5)},${a[1].toFixed(5)}|${b[0].toFixed(5)},${b[1].toFixed(5)}`;
}

async function buildCostMatrix(nodes) {
  const n = nodes.length;
  const tasks = [];
  for (let j = 0; j < n; j++) {
    const dest = nodes[j].location;
    const missing = [];
    for (let i = 0; i < n; i++) {
      if (i === j) continue;
      const key = locationPairKey(nodes[i].location, dest);
      if (!distCache.has(key)) missing.push({ i, key });
    }
    if (!missing.length) continue;
    tasks.push((async () => {
      const originsStr = missing.map((m) => `${nodes[m.i].location[0].toFixed(6)},${nodes[m.i].location[1].toFixed(6)}`).join('|');
      const destStr = `${dest[0].toFixed(6)},${dest[1].toFixed(6)}`;
      try {
        const res = await amapGetLimited('/v3/distance', { origins: originsStr, destination: destStr, type: 1 }, 1);
        const results = res.ok && res.data && Array.isArray(res.data.results) ? res.data.results : [];
        missing.forEach((m, idx) => {
          const item = results.find((r) => Number(r.origin_id) === idx + 1) || results[idx];
          if (item && Number(item.distance) > 0) {
            distCache.set(m.key, { distance: Number(item.distance), duration: Number(item.duration) || 0 });
          }
        });
      } catch (err) {
        /* 使用直线估算兜底 */
      }
    })());
  }
  await Promise.all(tasks);

  const matrix = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const hit = distCache.get(locationPairKey(nodes[i].location, nodes[j].location));
      matrix[i][j] = hit ? hit.distance : Math.round(haversineKm(nodes[i].location, nodes[j].location) * 1000 * 1.3);
    }
  }
  return matrix;
}

// 从家出发、访问全部地点并返回家的最短闭环（节点 0 为家，1..m 为地点）
function solveClosedTour(cost, m) {
  const size = 1 << m;
  const INF = Infinity;
  const dp = Array.from({ length: size }, () => new Float64Array(m + 1).fill(INF));
  const parent = Array.from({ length: size }, () => new Int16Array(m + 1).fill(-1));
  for (let i = 0; i < m; i++) dp[1 << i][i + 1] = cost[0][i + 1];
  for (let mask = 1; mask < size; mask++) {
    for (let last = 0; last < m; last++) {
      if (!(mask & (1 << last))) continue;
      const node = last + 1;
      const cur = dp[mask][node];
      if (cur === INF) continue;
      for (let nxt = 0; nxt < m; nxt++) {
        if (mask & (1 << nxt)) continue;
        const nd = mask | (1 << nxt);
        const val = cur + cost[node][nxt + 1];
        if (val < dp[nd][nxt + 1]) {
          dp[nd][nxt + 1] = val;
          parent[nd][nxt + 1] = node;
        }
      }
    }
  }
  const full = size - 1;
  let best = INF;
  let bestLast = -1;
  for (let last = 0; last < m; last++) {
    const node = last + 1;
    if (dp[full][node] === INF) continue;
    const total = dp[full][node] + cost[node][0];
    if (total < best) {
      best = total;
      bestLast = node;
    }
  }
  const order = [];
  let mask = full;
  let cur = bestLast;
  while (cur !== -1) {
    order.push(cur - 1);
    const prev = parent[mask][cur];
    mask ^= 1 << (cur - 1);
    cur = prev;
  }
  order.reverse();
  return order;
}

// 无根据地时：访问全部地点的最短开放路径（节点 0..m-1 为地点）
function solveOpenPath(cost, m) {
  const size = 1 << m;
  const INF = Infinity;
  const dp = Array.from({ length: size }, () => new Float64Array(m).fill(INF));
  const parent = Array.from({ length: size }, () => new Int16Array(m).fill(-1));
  for (let i = 0; i < m; i++) dp[1 << i][i] = 0;
  for (let mask = 1; mask < size; mask++) {
    for (let last = 0; last < m; last++) {
      if (!(mask & (1 << last))) continue;
      const cur = dp[mask][last];
      if (cur === INF) continue;
      for (let nxt = 0; nxt < m; nxt++) {
        if (mask & (1 << nxt)) continue;
        const nd = mask | (1 << nxt);
        const val = cur + cost[last][nxt];
        if (val < dp[nd][nxt]) {
          dp[nd][nxt] = val;
          parent[nd][nxt] = last;
        }
      }
    }
  }
  const full = size - 1;
  let best = INF;
  let bestLast = -1;
  for (let last = 0; last < m; last++) {
    if (dp[full][last] < best) {
      best = dp[full][last];
      bestLast = last;
    }
  }
  const order = [];
  let mask = full;
  let cur = bestLast;
  while (cur !== -1) {
    order.push(cur);
    const prev = parent[mask][cur];
    mask ^= 1 << cur;
    cur = prev;
  }
  order.reverse();
  return order;
}

function heuristicOrder(cost, count, startIdx, closed) {
  const unvisited = new Set();
  for (let i = 0; i < count; i++) {
    if (!closed || i !== startIdx) unvisited.add(i);
  }
  const route = [startIdx];
  let last = startIdx;
  while (unvisited.size) {
    let best = -1;
    let bestCost = Infinity;
    unvisited.forEach((i) => {
      if (cost[last][i] < bestCost) {
        bestCost = cost[last][i];
        best = i;
      }
    });
    route.push(best);
    unvisited.delete(best);
    last = best;
  }
  // 2-opt 简单优化
  const dist = (a, b) => cost[a][b];
  let improved = true;
  let guard = 0;
  while (improved && guard < 30) {
    improved = false;
    guard++;
    for (let i = 0; i < route.length - 1; i++) {
      for (let j = i + 1; j < route.length; j++) {
        const a = route[i - 1];
        const b = route[i];
        const c = route[j];
        const d = j + 1 < route.length ? route[j + 1] : (closed ? startIdx : -1);
        if (a === undefined) continue;
        const before = (a !== undefined ? dist(a, b) : 0) + (d !== undefined ? dist(c, d) : 0);
        const after = (a !== undefined ? dist(a, c) : 0) + (d !== undefined ? dist(b, d) : 0);
        if (after + 1 < before) {
          const seg = route.slice(i, j + 1).reverse();
          route.splice(i, j - i + 1, ...seg);
          improved = true;
        }
      }
    }
  }
  return closed ? route.slice(1) : route;
}

async function optimizeDayOrder(day) {
  if (!day || !Array.isArray(day.items) || day.items.length < 2) return false;
  const home = getHomeNode();
  const nodes = home ? [home, ...day.items] : [...day.items];
  const matrix = await buildCostMatrix(nodes);
  if (!state.plan.days.includes(day)) return false;

  let order;
  if (home) {
    const m = day.items.length;
    order = m <= 12 ? solveClosedTour(matrix, m) : heuristicOrder(matrix, m + 1, 0, true);
    const before = day.items.map((it) => it.id).join('|');
    day.items = order.map((idx) => day.items[idx]);
    return before !== day.items.map((it) => it.id).join('|');
  }
  const m = day.items.length;
  if (m <= 12) {
    order = solveOpenPath(matrix, m);
  } else {
    let best = null;
    for (let s = 0; s < Math.min(m, 6); s++) {
      const cand = heuristicOrder(matrix, m, s, false);
      let total = 0;
      for (let i = 0; i < cand.length - 1; i++) total += matrix[cand[i]][cand[i + 1]];
      if (!best || total < best.total) best = { total, order: cand };
    }
    order = best.order;
  }
  const before = day.items.map((it) => it.id).join('|');
  day.items = order.map((idx) => day.items[idx]);
  return before !== day.items.map((it) => it.id).join('|');
}

async function optimizeAllDaysInternal() {
  let changed = false;
  const ids = state.plan.days.filter((d) => d.items.length >= 2).map((d) => d.id);
  for (const id of ids) {
    const day = state.plan.days.find((d) => d.id === id);
    if (!day) continue;
    const res = await optimizeDayOrder(day);
    changed = changed || res;
  }
  return changed;
}

async function optimizeAllDaysNow(opts = {}) {
  const changed = await optimizeAllDaysInternal();
  if (changed) {
    savePlan();
    renderPlan();
    renderMarkers();
    renderRouteLines();
  }
  if (!opts.silent) {
    toast(changed ? '已按最优路线重新排序，正在重新规划交通与路线' : '当前顺序已经是最优路线', 'success');
  }
  return requestReplan({});
}
