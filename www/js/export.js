/* 单日行程导出：路线图 PNG + 手机行程单 HTML */

const EXPORT_FONT = '"Microsoft YaHei", "PingFang SC", "Segoe UI", sans-serif';
const EXPORT_MODE_STYLE = {
  walk: { label: '步行', color: '#0e9f8a', kind: 'walk' },
  subway: { label: '地铁', color: '#2f7ff2', kind: 'subway' },
  bus: { label: '公交', color: '#0ea5c4', kind: 'bus' },
  taxi: { label: '打车', color: '#e8890c', kind: 'taxi' }
};

function exportEsc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function exportWeekday(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  if (!m) return '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (!isFinite(d.getTime())) return '';
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()] || '';
}

function exportNowText() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function exportModeVisual(leg) {
  if (leg && leg.mode === 'walk') return EXPORT_MODE_STYLE.walk;
  if (leg && leg.mode === 'transit') return leg.transitKind === 'subway' ? EXPORT_MODE_STYLE.subway : EXPORT_MODE_STYLE.bus;
  return EXPORT_MODE_STYLE.taxi;
}

function exportLegDetail(leg) {
  if (!leg) return '等待规划路线';
  const visual = exportModeVisual(leg);
  if (!leg.ok) return `${visual.label}路线获取失败，直线约 ${formatDistance(leg.distance)}`;
  if (leg.mode === 'walk') return `${formatDistance(leg.distance)} · 约 ${formatDuration(leg.duration)}`;
  if (leg.mode === 'transit') {
    const labels = leg.transitLabels && leg.transitLabels.length
      ? leg.transitLabels.join(' → ')
      : ((leg.transitRides || []).map((r) => r.label).filter(Boolean).join(' → ') || '公交 / 地铁');
    return `${labels} · 约 ${formatDuration(leg.duration)}${leg.cost ? ` · ¥${formatCost(leg.cost)}` : ''}`;
  }
  return `${formatDistance(leg.distance)} · 约 ${formatDuration(leg.duration)} · 预估 ¥${formatCost(leg.cost)}`;
}

function exportLegRides(leg) {
  if (!leg || leg.mode !== 'transit' || !Array.isArray(leg.transitRides) || !leg.transitRides.length) return [];
  return leg.transitRides.map((r) => {
    const from = r.from || '上车';
    const to = r.to || '下车';
    const stops = r.stops ? `（${r.stops} 站）` : '';
    return `${r.label || '公共交通'}：${from} → ${to}${stops}`;
  });
}

function buildDayExportModel(dayId) {
  const days = state.plan.days || [];
  const day = days.find((d) => d.id === dayId) || days.find((d) => d.id === state.plan.activeDayId) || days[0];
  if (!day || !day.items || !day.items.length) return { error: '这一天还没有安排地点' };
  const route = state.routes[day.id];
  if (!route || route.status === 'loading') return { error: '这一天的路线还在规划中，请稍等几秒再导出' };
  const dayIdx = days.indexOf(day);
  const color = dayColor(dayIdx);
  const home = typeof getHomeNode === 'function' ? getHomeNode() : state.home;
  const withHome = !!(home && home.location && day.items.length > 0);
  const schedule = computeSchedule(day);
  const legs = Array.isArray(route.legs) ? route.legs : [];

  const stops = day.items.map((item, i) => {
    const sch = schedule.items[i] || {};
    return {
      order: i + 1,
      kind: item.kind,
      name: item.name || '未命名地点',
      typeName: item.typeName || (typeof kindLabel === 'function' ? kindLabel(item.kind) : '地点'),
      adname: item.adname || '',
      location: item.location,
      timeText: sch.text || '--:--',
      timeLabel: sch.label || '',
      note: item.note || ''
    };
  });

  const timeline = [];
  let legIdx = 0;
  const pushLeg = (fromName, toName, fromLoc, toLoc) => {
    timeline.push({
      type: 'leg',
      leg: legs[legIdx] || null,
      legIndex: legIdx,
      fromName,
      toName,
      fromLoc,
      toLoc
    });
    legIdx += 1;
  };

  if (withHome) {
    timeline.push({
      type: 'home',
      kind: 'start',
      timeText: schedule.departText || day.startTime || '09:00',
      timeLabel: '出发',
      name: home.name || '根据地'
    });
  }
  stops.forEach((stop, i) => {
    if (i === 0) {
      if (withHome) pushLeg(home.name || '根据地', stop.name, home.location, stop.location);
    } else {
      pushLeg(stops[i - 1].name, stop.name, stops[i - 1].location, stop.location);
    }
    timeline.push({ type: 'stop', stop });
  });
  if (withHome) {
    const last = stops[stops.length - 1];
    pushLeg(last.name, home.name || '根据地', last.location, home.location);
    const ret = schedule.returnHome || { text: '--:--', nextDay: false };
    timeline.push({
      type: 'home',
      kind: 'return',
      timeText: ret.text || '--:--',
      timeLabel: ret.nextDay ? '次日到达' : '预计到达',
      name: home.name || '根据地'
    });
  }

  const pathNames = [];
  if (withHome) pathNames.push(home.name || '根据地');
  stops.forEach((s) => pathNames.push(s.name));
  if (withHome) pathNames.push(`返回${home.name || '根据地'}`);

  const okLegs = legs.filter((l) => l && l.ok);
  let totalDistance = Number(route.totalDistance);
  if (!isFinite(totalDistance) || totalDistance <= 0) totalDistance = okLegs.reduce((s, l) => s + (Number(l.distance) || 0), 0);
  let totalDuration = Number(route.totalDuration);
  if (!isFinite(totalDuration) || totalDuration <= 0) totalDuration = okLegs.reduce((s, l) => s + (Number(l.duration) || 0), 0);
  let totalCost = Number(route.totalCost);
  if (!isFinite(totalCost) || totalCost <= 0) totalCost = legs.reduce((s, l) => s + (Number(l && l.cost) || 0), 0);

  const rawCity = state.city && state.city.name ? String(state.city.name).replace(/市$/, '') : '我的行程';
  const cityName = rawCity || '我的行程';

  return {
    day,
    dayIdx,
    cityName,
    title: `${cityName} · 第 ${dayIdx + 1} 天路线`,
    date: day.date || '',
    weekday: exportWeekday(day.date),
    startTime: day.startTime || '09:00',
    color,
    withHome,
    home: withHome ? home : null,
    stops,
    timeline,
    routePath: pathNames.join(' → '),
    totalDistance,
    totalDuration,
    totalCost
  };
}

/* ---------- Canvas 基础工具 ---------- */
function exportRoundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function exportWrapLines(ctx, text, maxWidth) {
  const paragraphs = String(text || '').split('\n');
  const lines = [];
  paragraphs.forEach((par) => {
    if (!par) {
      lines.push('');
      return;
    }
    let line = '';
    for (const ch of par) {
      const test = line + ch;
      if (line && ctx.measureText(test).width > maxWidth) {
        lines.push(line);
        line = ch;
      } else {
        line = test;
      }
    }
    if (line) lines.push(line);
  });
  return lines.length ? lines : [''];
}

function exportPathPoint(pts, ratio) {
  if (!Array.isArray(pts) || pts.length < 2) return null;
  const segLens = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const len = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    segLens.push(len);
    total += len;
  }
  if (total <= 0) return { x: pts[0][0], y: pts[0][1], angle: 0 };
  const target = total * ratio;
  let acc = 0;
  for (let i = 0; i < segLens.length; i++) {
    if (acc + segLens[i] >= target || i === segLens.length - 1) {
      const t = segLens[i] > 0 ? Math.min(1, Math.max(0, (target - acc) / segLens[i])) : 0.5;
      const a = pts[i];
      const b = pts[i + 1];
      return {
        x: a[0] + (b[0] - a[0]) * t,
        y: a[1] + (b[1] - a[1]) * t,
        angle: Math.atan2(b[1] - a[1], b[0] - a[0])
      };
    }
    acc += segLens[i];
  }
  return null;
}

function exportDrawPathArrow(ctx, pts, ratio, color) {
  const info = exportPathPoint(pts, ratio);
  if (!info) return;
  ctx.save();
  ctx.translate(info.x, info.y);
  ctx.rotate(info.angle);
  ctx.beginPath();
  ctx.moveTo(13, 0);
  ctx.lineTo(-8, -8);
  ctx.lineTo(-4, 0);
  ctx.lineTo(-8, 8);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/* ---------- 路线示意图 Canvas ---------- */
function drawExportRouteMap(model) {
  const W = 1000;
  const H = 700;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, W, H);

  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, '#f2faf8');
  grad.addColorStop(1, '#eaf2f7');
  exportRoundRect(ctx, 0, 0, W, H, 28);
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.save();
  exportRoundRect(ctx, 0, 0, W, H, 28);
  ctx.clip();
  ctx.strokeStyle = 'rgba(14, 147, 132, 0.07)';
  ctx.lineWidth = 1;
  for (let x = 36; x < W; x += 56) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
  }
  for (let y = 36; y < H; y += 56) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }
  ctx.restore();

  const mapRect = { x: 40, y: 66, w: W - 80, h: H - 66 - 76 };
  exportRoundRect(ctx, mapRect.x, mapRect.y, mapRect.w, mapRect.h, 18);
  ctx.strokeStyle = 'rgba(146, 176, 184, 0.38)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const geoPoints = [];
  model.stops.forEach((s) => {
    if (Array.isArray(s.location)) geoPoints.push([s.location[0], s.location[1]]);
  });
  if (model.withHome && model.home && Array.isArray(model.home.location)) {
    geoPoints.push([model.home.location[0], model.home.location[1]]);
  }
  const legPolys = model.timeline.filter((t) => t.type === 'leg').map((t) => {
    let pts = [];
    if (t.leg && Array.isArray(t.leg.polyline) && t.leg.polyline.length >= 2) {
      pts = t.leg.polyline.map((p) => [p[1], p[0]]);
    }
    if (!pts.length && Array.isArray(t.fromLoc) && Array.isArray(t.toLoc)) {
      pts = [[t.fromLoc[0], t.fromLoc[1]], [t.toLoc[0], t.toLoc[1]]];
    }
    pts.forEach((p) => geoPoints.push(p));
    return { entry: t, pts };
  });

  let minLng = 103.5;
  let maxLng = 105.5;
  let minLat = 34.5;
  let maxLat = 36.5;
  if (geoPoints.length) {
    const lngs = geoPoints.map((p) => p[0]);
    const lats = geoPoints.map((p) => p[1]);
    minLng = Math.min(...lngs);
    maxLng = Math.max(...lngs);
    minLat = Math.min(...lats);
    maxLat = Math.max(...lats);
  }
  const meanLat = (minLat + maxLat) / 2;
  const cosLat = Math.cos((meanLat * Math.PI) / 180) || 1;
  const rawXs = geoPoints.map((p) => p[0] * cosLat);
  const rawYs = geoPoints.map((p) => p[1]);
  let minX = geoPoints.length ? Math.min(...rawXs) : 0;
  let maxX = geoPoints.length ? Math.max(...rawXs) : 1;
  let minY = geoPoints.length ? Math.min(...rawYs) : 0;
  let maxY = geoPoints.length ? Math.max(...rawYs) : 1;
  const spanX = Math.max(maxX - minX, 0.004 * cosLat);
  const spanY = Math.max(maxY - minY, 0.003);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const inner = {
    x: mapRect.x + 68,
    y: mapRect.y + 54,
    w: mapRect.w - 136,
    h: mapRect.h - 108
  };
  const project = (lngLat) => {
    const rx = lngLat[0] * cosLat;
    const ry = lngLat[1];
    const nx = (rx - (cx - spanX / 2)) / spanX;
    const ny = ((cy + spanY / 2) - ry) / spanY;
    return [inner.x + nx * inner.w, inner.y + ny * inner.h];
  };

  legPolys.forEach(({ entry, pts }) => {
    if (pts.length < 2) return;
    const projected = pts.map(project);
    const leg = entry.leg;
    const visual = exportModeVisual(leg);
    const ok = !leg || leg.ok !== false;
    const color = ok ? visual.color : '#94a3b8';

    const strokePath = (width, strokeColor, dash) => {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      projected.forEach((p, i) => {
        if (i === 0) ctx.moveTo(p[0], p[1]);
        else ctx.lineTo(p[0], p[1]);
      });
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = width;
      ctx.setLineDash(dash || []);
      ctx.stroke();
      ctx.restore();
    };
    strokePath(18, 'rgba(255,255,255,0.96)', []);
    let dash = [];
    if (ok && visual.kind === 'walk') dash = [0.1, 13];
    else if (ok && visual.kind === 'bus') dash = [17, 10];
    strokePath(9, color, dash);
    if (projected.length >= 2) exportDrawPathArrow(ctx, projected, 0.55, color);
  });

  const markers = [];
  if (model.withHome && model.home && Array.isArray(model.home.location)) {
    const [mx, my] = project([model.home.location[0], model.home.location[1]]);
    markers.push({ x: mx, y: my, label: '住', name: model.home.name || '根据地', color: '#0f766e', isHome: true });
  }
  model.stops.forEach((s) => {
    if (!Array.isArray(s.location)) return;
    const [mx, my] = project([s.location[0], s.location[1]]);
    markers.push({ x: mx, y: my, label: String(s.order), name: s.name, color: model.color, isHome: false });
  });

  markers.forEach((m) => {
    ctx.save();
    ctx.shadowColor = 'rgba(10, 35, 45, 0.25)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 4;
    ctx.beginPath();
    ctx.arc(m.x, m.y, m.isHome ? 21 : 20, 0, Math.PI * 2);
    ctx.fillStyle = m.color;
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(m.x, m.y, m.isHome ? 21 : 20, 0, Math.PI * 2);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${m.isHome ? 20 : 22}px ${EXPORT_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(m.label, m.x, m.y + 1);
  });

  markers.forEach((m) => {
    ctx.font = `700 20px ${EXPORT_FONT}`;
    let label = String(m.name || '').slice(0, 14);
    if ((m.name || '').length > 14) label += '…';
    while (label.length > 2 && ctx.measureText(label).width > 240) label = `${label.slice(0, -2)}…`;
    const textW = ctx.measureText(label).width;
    const lw = Math.min(280, textW + 26);
    const lh = 36;
    let lx = m.x - lw / 2;
    lx = Math.max(mapRect.x + 12, Math.min(mapRect.x + mapRect.w - lw - 12, lx));
    let ly = m.y + 30;
    if (ly + lh > mapRect.y + mapRect.h - 12) ly = m.y - 30 - lh;
    if (ly < mapRect.y + 10) ly = m.y + 30;
    ctx.save();
    ctx.shadowColor = 'rgba(10, 35, 45, 0.12)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 2;
    exportRoundRect(ctx, lx, ly, lw, lh, 10);
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.fill();
    ctx.restore();
    exportRoundRect(ctx, lx, ly, lw, lh, 10);
    ctx.strokeStyle = 'rgba(190, 210, 216, 0.85)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = '#17212b';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `700 20px ${EXPORT_FONT}`;
    ctx.fillText(label, lx + 13, ly + lh / 2 + 1);
  });

  ctx.save();
  ctx.font = `700 20px ${EXPORT_FONT}`;
  const badgeText = '路线示意图';
  const bw = ctx.measureText(badgeText).width + 26;
  exportRoundRect(ctx, 24, 18, bw, 36, 18);
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.fill();
  ctx.fillStyle = '#2d5a67';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, 37, 37);
  ctx.restore();

  const legendItems = [
    { kind: 'walk', label: '步行' },
    { kind: 'subway', label: '地铁' },
    { kind: 'bus', label: '公交' },
    { kind: 'taxi', label: '打车' }
  ];
  ctx.font = `700 20px ${EXPORT_FONT}`;
  const legendWidths = legendItems.map((it) => 46 + ctx.measureText(it.label).width + 24);
  const legendTotal = legendWidths.reduce((s, n) => s + n, 0);
  let lx = Math.max(28, (W - legendTotal) / 2);
  const ly = H - 30;
  exportRoundRect(ctx, lx - 16, ly - 24, legendTotal + 32, 48, 24);
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.fill();
  legendItems.forEach((it, idx) => {
    const style = EXPORT_MODE_STYLE[it.kind];
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = style.color;
    ctx.lineWidth = 6;
    if (it.kind === 'walk') ctx.setLineDash([0.1, 10]);
    else if (it.kind === 'bus') ctx.setLineDash([12, 7]);
    else ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(lx, ly);
    ctx.lineTo(lx + 36, ly);
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = '#36556c';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `700 20px ${EXPORT_FONT}`;
    ctx.fillText(it.label, lx + 46, ly + 1);
    lx += legendWidths[idx];
  });

  return canvas;
}

/* ---------- 手机长图海报 Canvas ---------- */
function drawExportPoster(model) {
  const W = 1080;
  const PAD = 56;
  const CW = W - PAD * 2;
  const tmp = document.createElement('canvas');
  tmp.width = W;
  tmp.height = Math.min(20000, Math.max(2200, 1300 + model.timeline.length * 230));
  const ctx = tmp.getContext('2d');
  ctx.fillStyle = '#f1f6f7';
  ctx.fillRect(0, 0, W, tmp.height);
  ctx.fillStyle = '#0e9384';
  ctx.fillRect(0, 0, W, 10);

  let y = 52;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.font = `700 22px ${EXPORT_FONT}`;
  ctx.fillStyle = '#0e7d70';
  ctx.fillText('旅图旅游地图 · 单日行程路线', PAD, y);
  ctx.textAlign = 'right';
  ctx.font = `500 19px ${EXPORT_FONT}`;
  ctx.fillStyle = '#7c8c9b';
  ctx.fillText(`生成于 ${exportNowText()}`, W - PAD, y);
  ctx.textAlign = 'left';

  y += 62;
  ctx.font = `800 46px ${EXPORT_FONT}`;
  ctx.fillStyle = '#17212b';
  const titleLines = exportWrapLines(ctx, model.title, CW);
  titleLines.forEach((line) => {
    y += 46;
    ctx.fillText(line, PAD, y);
    y += 12;
  });
  y += 12;

  ctx.font = `600 24px ${EXPORT_FONT}`;
  ctx.fillStyle = '#526476';
  const metaText = `日期：${model.date || '未设置'}${model.weekday ? `（${model.weekday}）` : ''} · 出发时间：${model.startTime}`;
  const metaLines = exportWrapLines(ctx, metaText, CW);
  metaLines.forEach((line) => {
    y += 28;
    ctx.fillText(line, PAD, y);
    y += 8;
  });
  y += 12;

  ctx.font = `600 23px ${EXPORT_FONT}`;
  ctx.fillStyle = '#36556c';
  const routeLines = exportWrapLines(ctx, `路线：${model.routePath}`, CW);
  routeLines.forEach((line) => {
    y += 26;
    ctx.fillText(line, PAD, y);
    y += 8;
  });
  y += 18;

  const stats = [];
  if (model.totalDistance > 0) stats.push(`全程约 ${formatDistance(model.totalDistance)}`);
  if (model.totalDuration > 0) stats.push(`耗时约 ${formatDuration(model.totalDuration)}`);
  if (model.totalCost > 0) stats.push(`交通约 ¥${formatCost(model.totalCost)}`);
  if (!stats.length) stats.push('单日行程');
  ctx.font = `700 24px ${EXPORT_FONT}`;
  const statsText = stats.join('  ·  ');
  const sw = Math.min(CW, ctx.measureText(statsText).width + 34);
  exportRoundRect(ctx, PAD, y, sw, 48, 14);
  ctx.fillStyle = '#e3f5ef';
  ctx.fill();
  ctx.fillStyle = '#0a6f64';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(statsText, PAD + 17, y + 25);
  ctx.textBaseline = 'alphabetic';
  y += 64;

  const mapCanvas = drawExportRouteMap(model);
  const mapW = CW;
  const mapH = Math.round((mapW * mapCanvas.height) / mapCanvas.width);
  ctx.save();
  exportRoundRect(ctx, PAD, y, mapW, mapH, 24);
  ctx.clip();
  ctx.drawImage(mapCanvas, PAD, y, mapW, mapH);
  ctx.restore();
  exportRoundRect(ctx, PAD, y, mapW, mapH, 24);
  ctx.strokeStyle = 'rgba(204, 222, 228, 0.9)';
  ctx.lineWidth = 2;
  ctx.stroke();
  y += mapH + 38;

  ctx.font = `800 30px ${EXPORT_FONT}`;
  ctx.fillStyle = '#17212b';
  ctx.textAlign = 'left';
  ctx.fillText('行程安排', PAD, y);
  y += 26;

  const railX = PAD + 30;
  const contentX = PAD + 84;
  const contentMax = CW - (contentX - PAD) - 6;
  let cursorY = y;
  let lastNodeY = null;
  const drawRail = (fromY, toY) => {
    if (fromY === null) return;
    ctx.save();
    ctx.strokeStyle = '#c9dfe2';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(railX, fromY);
    ctx.lineTo(railX, toY);
    ctx.stroke();
    ctx.restore();
  };

  model.timeline.forEach((entry) => {
    if (entry.type === 'home' || entry.type === 'stop') {
      const nodeY = cursorY + 32;
      drawRail(lastNodeY, nodeY);
      const isHome = entry.type === 'home';
      ctx.save();
      ctx.beginPath();
      ctx.arc(railX, nodeY, 20, 0, Math.PI * 2);
      ctx.fillStyle = isHome ? '#0f766e' : model.color;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 21px ${EXPORT_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(isHome ? '住' : String(entry.stop.order), railX, nodeY + 1);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';

      const timeText = isHome ? entry.timeText : entry.stop.timeText;
      const timeLabel = isHome ? entry.timeLabel : entry.stop.timeLabel;
      ctx.font = `800 24px ${EXPORT_FONT}`;
      ctx.fillStyle = '#17212b';
      ctx.fillText(timeText || '--:--', contentX, cursorY + 30);
      const tw = ctx.measureText(timeText || '--:--').width;
      ctx.font = `600 19px ${EXPORT_FONT}`;
      ctx.fillStyle = '#7c8c9b';
      ctx.fillText(timeLabel || '', contentX + tw + 10, cursorY + 29);

      const name = isHome ? entry.name : entry.stop.name;
      ctx.font = `800 29px ${EXPORT_FONT}`;
      ctx.fillStyle = '#17212b';
      const nameLines = exportWrapLines(ctx, name, contentMax).slice(0, 2);
      let ny = cursorY + 72;
      nameLines.forEach((line) => {
        ctx.fillText(line, contentX, ny);
        ny += 34;
      });
      const sub = isHome
        ? '根据地 / 酒店'
        : `${entry.stop.typeName || '地点'}${entry.stop.adname ? ` · ${entry.stop.adname}` : ''}`;
      ctx.font = `500 21px ${EXPORT_FONT}`;
      ctx.fillStyle = '#7c8c9b';
      ctx.fillText(sub, contentX, ny - 4);
      cursorY += Math.max(118, (ny - cursorY) + 30);
      lastNodeY = nodeY;
    } else if (entry.type === 'leg') {
      const visual = exportModeVisual(entry.leg);
      const ok = !entry.leg || entry.leg.ok !== false;
      const modeLabel = ok ? visual.label : '路线';
      const color = ok ? visual.color : '#94a3b8';
      ctx.font = `800 20px ${EXPORT_FONT}`;
      const pillW = ctx.measureText(modeLabel).width + 26;
      exportRoundRect(ctx, contentX, cursorY + 6, pillW, 36, 10);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(modeLabel, contentX + 13, cursorY + 25);
      ctx.textBaseline = 'alphabetic';

      const detailX = contentX + pillW + 12;
      const detailMax = Math.max(160, CW - (detailX - PAD));
      ctx.font = `600 22px ${EXPORT_FONT}`;
      ctx.fillStyle = '#41566b';
      const lines = exportWrapLines(ctx, exportLegDetail(entry.leg), detailMax);
      let dy = cursorY + 29;
      lines.forEach((line) => {
        ctx.fillText(line, detailX, dy);
        dy += 31;
      });
      const rides = exportLegRides(entry.leg);
      rides.forEach((ride) => {
        ctx.font = `500 20px ${EXPORT_FONT}`;
        ctx.fillStyle = '#6b7b89';
        const rLines = exportWrapLines(ctx, ride, detailMax);
        rLines.forEach((line) => {
          ctx.fillText(line, detailX, dy);
          dy += 28;
        });
      });
      cursorY = Math.max(cursorY + 58, dy - 4 + 16) + 8;
    }
  });

  y = cursorY + 22;
  const licenseLine = state.license && state.license.valid
    ? `本副本被授权给 ${state.license.name}，有效期至 ${state.license.expiresAt || state.license.exp}。`
    : '';
  const legalLine = '合规提醒：本行程单按现状提供，仅限个人学习与非商业使用；地图数据、路线与地点信息版权归高德地图及相关权利人所有，商业使用须取得高德官方授权。';
  ctx.font = `500 20px ${EXPORT_FONT}`;
  const legalLines = exportWrapLines(ctx, legalLine, CW - 36);
  const licLines = licenseLine ? exportWrapLines(ctx, licenseLine, CW - 36) : [];
  const boxH = 66 + licLines.length * 30 + legalLines.length * 30 + 14;
  exportRoundRect(ctx, PAD, y, CW, boxH, 16);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#dce9ed';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  let fy = y + 36;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `700 20px ${EXPORT_FONT}`;
  ctx.fillStyle = '#36556c';
  ctx.fillText(`由 旅图旅游地图 生成 · ${exportNowText()}`, PAD + 18, fy);
  fy += 32;
  if (licLines.length) {
    ctx.font = `600 20px ${EXPORT_FONT}`;
    ctx.fillStyle = '#8a5a11';
    licLines.forEach((line) => {
      ctx.fillText(line, PAD + 18, fy);
      fy += 30;
    });
  }
  ctx.font = `500 19px ${EXPORT_FONT}`;
  ctx.fillStyle = '#7c8c9b';
  legalLines.forEach((line) => {
    ctx.fillText(line, PAD + 18, fy);
    fy += 30;
  });
  y += boxH;

  const finalH = Math.min(tmp.height, Math.ceil(y + 34));
  const out = document.createElement('canvas');
  out.width = W;
  out.height = finalH;
  out.getContext('2d').drawImage(tmp, 0, 0, W, finalH, 0, 0, W, finalH);
  return out;
}

/* ---------- 手机行程单 HTML ---------- */
function buildDayExportHtml(model, mapDataUrl) {
  const timelineHtml = model.timeline.map((entry) => {
    if (entry.type === 'home') {
      return `
        <div class="tl-row">
          <div class="tl-dot home">住</div>
          <div class="tl-main">
            <div class="tl-time">${exportEsc(entry.timeText)} <span>${exportEsc(entry.timeLabel)}</span></div>
            <div class="tl-name">${exportEsc(entry.name)}</div>
            <div class="tl-sub">根据地 / 酒店</div>
          </div>
        </div>`;
    }
    if (entry.type === 'stop') {
      const s = entry.stop;
      return `
        <div class="tl-row">
          <div class="tl-dot" style="background:${model.color}">${s.order}</div>
          <div class="tl-main">
            <div class="tl-time">${exportEsc(s.timeText)} <span>${exportEsc(s.timeLabel)}</span></div>
            <div class="tl-name">${exportEsc(s.name)}</div>
            <div class="tl-sub">${exportEsc(s.typeName || '地点')}${s.adname ? ` · ${exportEsc(s.adname)}` : ''}</div>
          </div>
        </div>`;
    }
    const visual = exportModeVisual(entry.leg);
    const ok = !entry.leg || entry.leg.ok !== false;
    const modeLabel = ok ? visual.label : '路线';
    const color = ok ? visual.color : '#94a3b8';
    const rides = exportLegRides(entry.leg);
    return `
      <div class="tl-row leg">
        <div class="tl-main">
          <div class="leg-line">
            <span class="mode-pill" style="background:${color}">${exportEsc(modeLabel)}</span>
            <span class="leg-text">${exportEsc(exportLegDetail(entry.leg))}</span>
          </div>
          ${rides.length ? `<ul class="leg-rides">${rides.map((r) => `<li>${exportEsc(r)}</li>`).join('')}</ul>` : ''}
          <div class="leg-route">${exportEsc(entry.fromName)} → ${exportEsc(entry.toName)}</div>
        </div>
      </div>`;
  }).join('');

  const stats = [];
  if (model.totalDistance > 0) stats.push(`全程约 ${formatDistance(model.totalDistance)}`);
  if (model.totalDuration > 0) stats.push(`耗时约 ${formatDuration(model.totalDuration)}`);
  if (model.totalCost > 0) stats.push(`交通约 ¥${formatCost(model.totalCost)}`);
  if (!stats.length) stats.push('单日行程');
  const statsHtml = stats.map((s) => `<span class="stat-chip">${exportEsc(s)}</span>`).join('');
  const authHtml = state.license && state.license.valid
    ? `<div class="auth-line">本副本被授权给 ${exportEsc(state.license.name)}，有效期至 ${exportEsc(state.license.expiresAt || state.license.exp)}。</div>`
    : '';

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${exportEsc(model.title)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 16px 12px 30px; background: #eef5f6; color: #17212b; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif; line-height: 1.55; }
  .page { max-width: 720px; margin: 0 auto; }
  .hero { background: linear-gradient(150deg, #ffffff 0%, #f3fbf8 100%); border: 1px solid #dfecef; border-radius: 18px; padding: 20px 18px; margin-bottom: 12px; box-shadow: 0 10px 30px rgba(12, 44, 54, 0.08); }
  .brand { font-size: 12px; font-weight: 700; color: #0e7d70; letter-spacing: 0.3px; margin-bottom: 8px; }
  h1 { font-size: 22px; line-height: 1.35; margin: 0 0 10px; }
  .meta { font-size: 13px; color: #526476; margin-bottom: 6px; }
  .route-path { font-size: 13px; color: #36556c; font-weight: 600; margin-bottom: 12px; word-break: break-word; }
  .stats { display: flex; flex-wrap: wrap; gap: 7px; }
  .stat-chip { display: inline-block; padding: 5px 10px; border-radius: 999px; background: #e3f5ef; color: #0a6f64; font-size: 12px; font-weight: 700; }
  .card { background: #ffffff; border: 1px solid #dfecef; border-radius: 18px; padding: 16px; margin-bottom: 12px; box-shadow: 0 8px 24px rgba(12, 44, 54, 0.06); }
  .route-map { display: block; width: 100%; height: auto; border-radius: 13px; }
  h2 { font-size: 17px; margin: 0 0 14px; }
  .timeline { position: relative; padding-left: 44px; }
  .timeline::before { content: ""; position: absolute; left: 15px; top: 16px; bottom: 18px; width: 2px; background: #d7e6e9; }
  .tl-row { position: relative; margin-bottom: 17px; }
  .tl-row:last-child { margin-bottom: 0; }
  .tl-dot { position: absolute; left: -44px; top: 0; width: 32px; height: 32px; border-radius: 50%; color: #ffffff; font-size: 14px; font-weight: 800; display: flex; align-items: center; justify-content: center; border: 3px solid #ffffff; box-shadow: 0 2px 8px rgba(10, 35, 45, 0.18); background: #0f766e; z-index: 1; }
  .tl-dot.home { background: #0f766e; }
  .tl-time { font-size: 14px; font-weight: 800; color: #17212b; margin-bottom: 2px; }
  .tl-time span { font-size: 11.5px; font-weight: 600; color: #7c8c9b; margin-left: 5px; }
  .tl-name { font-size: 16px; font-weight: 800; color: #17212b; }
  .tl-sub { font-size: 12px; color: #7c8c9b; margin-top: 2px; }
  .tl-row.leg { padding: 0 0 2px; }
  .leg-line { font-size: 13px; color: #41566b; font-weight: 600; }
  .mode-pill { display: inline-block; padding: 2px 8px; border-radius: 6px; color: #ffffff; font-size: 11.5px; font-weight: 800; margin-right: 6px; vertical-align: 1px; }
  .leg-rides { list-style: none; padding: 0; margin: 5px 0 0; font-size: 12px; color: #6b7b89; line-height: 1.7; }
  .leg-route { font-size: 11.5px; color: #93a0ac; margin-top: 4px; }
  .foot { font-size: 11px; color: #7c8c9b; line-height: 1.7; padding: 4px 4px 0; }
  .auth-line { display: inline-block; padding: 6px 10px; border-radius: 8px; background: #fff8eb; border: 1px solid #f1dfbd; color: #8a5a11; font-size: 11.5px; font-weight: 700; margin: 6px 0 8px; }
  .foot .compliance { display: block; margin-top: 6px; }
  @media (max-width: 420px) {
    body { padding: 10px 8px 24px; }
    .hero, .card { border-radius: 14px; padding: 14px 13px; }
    h1 { font-size: 20px; }
  }
</style>
</head>
<body>
  <div class="page">
    <header class="hero">
      <div class="brand">旅图旅游地图 · 单日行程单</div>
      <h1>${exportEsc(model.title)}</h1>
      <div class="meta">日期：${exportEsc(model.date || '未设置')}${model.weekday ? `（${exportEsc(model.weekday)}）` : ''} · 出发时间：${exportEsc(model.startTime)}</div>
      <div class="route-path">路线：${exportEsc(model.routePath)}</div>
      <div class="stats">${statsHtml}</div>
    </header>
    <section class="card">
      <img class="route-map" src="${mapDataUrl}" alt="路线示意图" />
    </section>
    <section class="card">
      <h2>行程安排</h2>
      <div class="timeline">${timelineHtml}</div>
    </section>
    <footer class="foot">
      ${authHtml}
      <div>由 旅图旅游地图 生成 · ${exportEsc(exportNowText())}</div>
      <span class="compliance">合规提醒：本行程单按现状提供，仅限个人学习与非商业使用；地图数据、路线与地点信息版权归高德地图及相关权利人所有，商业使用须取得高德官方授权。</span>
    </footer>
  </div>
</body>
</html>`;
}

/* ---------- 导出入口 ---------- */
async function exportDayRouteImage(dayId) {
  const model = buildDayExportModel(dayId);
  if (model.error) {
    toast(model.error, 'warn');
    return;
  }
  if (!window.exportApi || typeof window.exportApi.savePng !== 'function') {
    toast('当前环境不支持导出图片', 'warn');
    return;
  }
  try {
    const canvas = drawExportPoster(model);
    const dataUrl = canvas.toDataURL('image/png');
    const fileName = `旅图路线图-${model.cityName}-第${model.dayIdx + 1}天-${model.date || '行程'}.png`;
    const res = await window.exportApi.savePng(dataUrl, fileName);
    if (res && res.ok && !res.canceled) toast(`路线图已保存：${res.path}，可发送到手机查看`, 'success');
    else if (res && !res.ok) toast(res.error || '保存路线图失败', 'error');
  } catch (err) {
    console.error('export image failed', err);
    toast(`生成路线图失败：${err.message || err}`, 'error');
  }
}

async function exportDayRouteDocument(dayId) {
  const model = buildDayExportModel(dayId);
  if (model.error) {
    toast(model.error, 'warn');
    return;
  }
  if (!window.exportApi || typeof window.exportApi.saveHtml !== 'function') {
    toast('当前环境不支持导出行程单', 'warn');
    return;
  }
  try {
    const mapCanvas = drawExportRouteMap(model);
    const mapDataUrl = mapCanvas.toDataURL('image/png');
    const html = buildDayExportHtml(model, mapDataUrl);
    const fileName = `旅图行程单-${model.cityName}-第${model.dayIdx + 1}天-${model.date || '行程'}.html`;
    const res = await window.exportApi.saveHtml(html, fileName);
    if (res && res.ok && !res.canceled) toast(`行程单已保存：${res.path}，发送到手机用浏览器打开即可`, 'success');
    else if (res && !res.ok) toast(res.error || '保存行程单失败', 'error');
  } catch (err) {
    console.error('export html failed', err);
    toast(`生成行程单失败：${err.message || err}`, 'error');
  }
}
