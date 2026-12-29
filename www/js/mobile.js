/* 旅图移动端：首页（地图 + 可拉动搜索面板）、规划、我的 */
(function () {
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));
  let resizeRaf = 0;

  function scheduleMapResize() {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = 0;
      try {
        if (typeof map !== 'undefined' && map && typeof map.invalidateSize === 'function') {
          map.invalidateSize({ animate: false });
        }
      } catch (err) { /* ignore */ }
    });
  }

  function invalidateMapSoon() {
    scheduleMapResize();
    setTimeout(scheduleMapResize, 80);
    setTimeout(scheduleMapResize, 320);
  }

  function setActiveTab(tab) {
    const active = tab || 'home';
    document.body.classList.remove('mtab-map', 'mtab-explore', 'mtab-home', 'mtab-plan', 'mtab-me');
    document.body.classList.add('mtab-' + active);
    $$('#mobileTabbar .mobile-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.mtab === active);
    });
    const mePanel = $('#mobileMePanel');
    if (mePanel) mePanel.hidden = active !== 'me';
    if (active === 'me') renderMePage();
  }

  function setTab(tab) {
    const target = ['home', 'plan', 'me'].includes(tab) ? tab : 'home';
    const wasPlan = document.body.classList.contains('mtab-plan');
    setActiveTab(target);
    if (target === 'plan' && !wasPlan && typeof switchRightTab === 'function') {
      const activeInner = document.querySelector('.plan-panel .rtab.active');
      const inner = activeInner && activeInner.dataset.rtab ? activeInner.dataset.rtab : 'plan';
      switchRightTab(inner);
    }
    if (target === 'home') {
      // 回到首页时恢复当前搜索面板高度
      applySheetHeight(sheetHeightPx, sheetState);
    }
    if (target === 'plan') {
      applyPlanHeight(planHeightPx || planHeights().half, planSheetState);
    }
    invalidateMapSoon();
  }

  window.setMobileTab = setTab;
  window.onRightTabChanged = function () {
    if (document.body.classList.contains('mtab-plan')) {
      $$('#mobileTabbar .mobile-tab').forEach((b) => b.classList.toggle('active', b.dataset.mtab === 'plan'));
    }
  };
  // 兼容测试/旧调用：'map' 等价 'home'，'explore' 也回到首页
  window.setMobileTabRaw = setTab;
  const _setTabCompat = function (tab) {
    const mapped = (tab === 'map' || tab === 'explore') ? 'home' : tab;
    return setTab(mapped);
  };
  window.setMobileTab = _setTabCompat;

  /* ---------- 首页底部搜索面板：收起 / 半屏 / 近乎全屏 三档 ---------- */
  let sheetState = 'peek';
  let sheetHeightPx = 112;

  function sheetHeights() {
    const ws = $('.workspace');
    const h = (ws && ws.getBoundingClientRect().height) || 700;
    return {
      peek: Math.round(Math.max(106, Math.min(120, h * 0.15))),
      half: Math.round(h * 0.5),
      full: Math.round(h * 0.9)
    };
  }

  function applySheetHeight(px, state) {
    const hs = sheetHeights();
    const h = Math.max(hs.peek * 0.82, Math.min(hs.full + 10, px));
    sheetHeightPx = Math.round(h);
    document.documentElement.style.setProperty('--explore-h', sheetHeightPx + 'px');
    if (state) {
      sheetState = state;
      document.body.dataset.sheet = state;
      document.body.classList.toggle('sheet-peek', state === 'peek');
    }
    scheduleMapResize();
  }

  function setSheetSnap(state) {
    if (!['peek', 'half', 'full'].includes(state)) state = 'half';
    const hs = sheetHeights();
    applySheetHeight(hs[state], state);
    scheduleMapResize();
    setTimeout(scheduleMapResize, 240);
  }

  function bindExploreHandle() {
    const handle = $('#exploreHandle');
    if (!handle) return;
    let drag = null;
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      if (!document.body.classList.contains('mtab-home')) return;
      const hs = sheetHeights();
      drag = {
        id: e.pointerId,
        startY: e.clientY,
        startH: sheetHeightPx,
        lastY: e.clientY,
        lastT: performance.now(),
        vy: 0,
        moved: false,
        hs
      };
      document.body.classList.add('explore-dragging');
      try { handle.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      e.preventDefault();
    });
    handle.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const now = performance.now();
      const dt = Math.max(1, now - drag.lastT);
      const dy = e.clientY - drag.startY;
      const step = e.clientY - drag.lastY;
      drag.vy = step / dt;
      drag.lastY = e.clientY;
      drag.lastT = now;
      if (Math.abs(dy) > 3) drag.moved = true;
      const h = drag.startH - dy;
      applySheetHeight(h);
      // 拖动过程中先显示面板内容，松手后再吸附
      document.body.classList.toggle('sheet-peek', h < drag.hs.peek + 26);
      e.preventDefault();
    });
    const finish = (e) => {
      if (!drag || (e.pointerId !== undefined && e.pointerId !== drag.id)) return;
      const d = drag;
      drag = null;
      document.body.classList.remove('explore-dragging');
      const hs = d.hs;
      if (!d.moved) {
        // 轻点横条：收起 / 半屏之间切换
        if (sheetState === 'peek') setSheetSnap('half');
        else if (sheetState === 'full') setSheetSnap('half');
        else setSheetSnap('peek');
        return;
      }
      let target = sheetState || 'half';
      if (d.vy < -0.45) {
        target = sheetHeightPx >= hs.full - 20 ? 'full' : 'half';
      } else if (d.vy > 0.45) {
        target = sheetHeightPx <= hs.peek + 30 ? 'peek' : 'half';
      } else {
        let best = 'peek';
        let bestDist = Infinity;
        ['peek', 'half', 'full'].forEach((k) => {
          const dist = Math.abs(sheetHeightPx - hs[k]);
          if (dist < bestDist) { bestDist = dist; best = k; }
        });
        target = best;
      }
      setSheetSnap(target);
    };
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', finish);
    handle.addEventListener('click', (e) => e.stopPropagation());
  }

  /* ---------- 规划页：地图 + 底部规划抽屉（低 / 半屏 / 近全屏） ---------- */
  let planSheetState = 'half';
  let planHeightPx = 0;

  function planHeights() {
    const ws = $('.workspace');
    const h = (ws && ws.getBoundingClientRect().height) || 700;
    return {
      low: Math.round(h * 0.42),
      half: Math.round(h * 0.58),
      full: Math.round(h * 0.9)
    };
  }

  function applyPlanHeight(px, state) {
    const hs = planHeights();
    const h = Math.max(hs.low * 0.88, Math.min(hs.full + 8, px));
    planHeightPx = Math.round(h);
    document.documentElement.style.setProperty('--plan-h', planHeightPx + 'px');
    if (state) {
      planSheetState = state;
      document.body.dataset.planSheet = state;
    }
    scheduleMapResize();
  }

  function setPlanSnap(state) {
    if (!['low', 'half', 'full'].includes(state)) state = 'half';
    const hs = planHeights();
    applyPlanHeight(hs[state], state);
    scheduleMapResize();
    setTimeout(scheduleMapResize, 120);
  }

  function bindPlanHandle() {
    const handle = $('#planHandle');
    if (!handle) return;
    let drag = null;
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      if (!document.body.classList.contains('mtab-plan')) return;
      const hs = planHeights();
      drag = {
        id: e.pointerId,
        startY: e.clientY,
        startH: planHeightPx || hs.half,
        lastY: e.clientY,
        lastT: performance.now(),
        vy: 0,
        moved: false,
        hs
      };
      document.body.classList.add('plan-sheet-dragging');
      try { handle.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      e.preventDefault();
    });
    handle.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const now = performance.now();
      const dt = Math.max(1, now - drag.lastT);
      const step = e.clientY - drag.lastY;
      drag.vy = step / dt;
      drag.lastY = e.clientY;
      drag.lastT = now;
      if (Math.abs(e.clientY - drag.startY) > 3) drag.moved = true;
      applyPlanHeight(drag.startH - (e.clientY - drag.startY));
      e.preventDefault();
    });
    const finish = (e) => {
      if (!drag || (e.pointerId !== undefined && e.pointerId !== drag.id)) return;
      const d = drag;
      drag = null;
      document.body.classList.remove('plan-sheet-dragging');
      if (!d.moved) {
        setPlanSnap(planSheetState === 'full' ? 'half' : (planSheetState === 'half' ? 'low' : 'half'));
        return;
      }
      let target = planSheetState;
      if (d.vy < -0.45) {
        target = planHeightPx >= d.hs.full - 24 ? 'full' : 'half';
      } else if (d.vy > 0.45) {
        target = planHeightPx <= d.hs.low + 30 ? 'low' : 'half';
      } else {
        let best = 'half';
        let bestDist = Infinity;
        ['low', 'half', 'full'].forEach((k) => {
          const dist = Math.abs(planHeightPx - d.hs[k]);
          if (dist < bestDist) { bestDist = dist; best = k; }
        });
        target = best;
      }
      setPlanSnap(target);
    };
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', finish);
    handle.addEventListener('click', (e) => e.stopPropagation());
  }

  /* ---------- 统一的搜索框：城市 / 当前城市景点美食酒店 ---------- */
  async function runKeywordSearch(q) {
    if (!state.city) return false;
    state.keyword = q;
    state.searchKeyword = q;
    state.category = 'search';
    state.searchLoading = true;
    state.searchResults = [];
    const kwInput = $('#keywordInput');
    if (kwInput) kwInput.value = q;
    const kwClear = $('#keywordClear');
    if (kwClear) kwClear.hidden = false;
    if (typeof renderTabs === 'function') renderTabs();
    if (typeof renderList === 'function') renderList();
    let results = [];
    try {
      results = await searchPlaces(q, state.city);
    } catch (err) {
      results = [];
    }
    state.searchResults = results;
    state.searchLoading = false;
    if (typeof renderTabs === 'function') renderTabs();
    if (typeof renderList === 'function') renderList();
    if (typeof renderMarkers === 'function') renderMarkers();
    if (results.length) {
      const pts = results.map((p) => [p.location[1], p.location[0]]);
      try {
        if (pts.length === 1) map.flyTo(pts[0], 15, { duration: 0.6 });
        else map.fitBounds(L.latLngBounds(pts).pad(0.15), { padding: [40, 40], maxZoom: 15, animate: true });
      } catch (err) { /* ignore */ }
    }
    return results.length > 0;
  }

  let searchMode = 'city';

  function updateSearchModeUI(clearInput) {
    const input = $('#unifiedSearchInput');
    const cityLabel = $('#searchModeCity');
    const hasCity = !!(state.city && state.city.name);
    if (searchMode === 'place' && !hasCity) searchMode = 'city';
    $$('#searchModeRow .search-mode-btn').forEach((btn) => {
      const mode = btn.dataset.searchMode;
      btn.classList.toggle('active', mode === searchMode);
      btn.classList.toggle('is-disabled', mode === 'place' && !hasCity);
    });
    if (cityLabel) cityLabel.textContent = hasCity ? `当前城市：${state.city.name}` : '尚未选择城市';
    if (input) {
      if (clearInput) input.value = '';
      if (searchMode === 'city') {
        input.placeholder = '输入城市名称，例如：杭州 / 青岛';
      } else {
        input.placeholder = hasCity ? `在${state.city.name}搜索景点 / 美食 / 酒店` : '请先搜索并选择城市';
      }
    }
  }

  function setSearchMode(mode, opts = {}) {
    if (mode === 'place' && !(state.city && state.city.name)) {
      if (typeof toast === 'function') toast('请先切换到「搜索城市」并搜索一个城市', 'warn');
      mode = 'city';
    }
    searchMode = mode === 'place' ? 'place' : 'city';
    updateSearchModeUI(opts.clearInput !== false);
  }

  async function handleUnifiedSearch(raw) {
    const q = String(raw || '').trim();
    const input = $('#unifiedSearchInput');
    if (!q) {
      if (typeof toast === 'function') toast(searchMode === 'city' ? '请输入要搜索的城市名称' : '请输入要搜索的景点、美食或酒店关键词', 'warn');
      return;
    }
    if (state.loadingCity) {
      if (typeof toast === 'function') toast('城市数据正在加载，请稍候', 'info');
      return;
    }
    if (searchMode === 'city') {
      setSheetSnap('half');
      const ok = await handleCitySearch(q);
      if (ok && state.city && state.city.name) {
        // 切换成功后自动进入市内搜索模式，后续可直接搜景点/美食/酒店
        setSearchMode('place', { clearInput: true });
        setSheetSnap('half');
      }
      return;
    }
    // 市内搜索
    if (!state.city) {
      setSearchMode('city', { clearInput: false });
      if (typeof toast === 'function') toast('请先搜索并选择城市，再使用市内搜索', 'warn');
      return;
    }
    if (sheetState === 'peek') setSheetSnap('half');
    const found = await runKeywordSearch(q);
    setSheetSnap('half');
    if (!found && typeof toast === 'function') toast(`在${state.city.name}没有找到「${q}」相关地点`, 'warn');
  }

  function bindUnifiedSearch() {
    const form = $('#unifiedSearchForm');
    const input = $('#unifiedSearchInput');
    if (!form || !input) return;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      input.blur();
      handleUnifiedSearch(input.value);
    });
    input.addEventListener('focus', () => {
      if (sheetState === 'peek') setTimeout(() => setSheetSnap('half'), 120);
    });
    const modeRow = $('#searchModeRow');
    if (modeRow) {
      modeRow.addEventListener('click', (e) => {
        const btn = e.target.closest('.search-mode-btn');
        if (!btn) return;
        setSearchMode(btn.dataset.searchMode, { clearInput: true });
      });
    }
    setTimeout(() => {
      setSearchMode(state.city && state.city.name ? 'place' : 'city', { clearInput: false });
    }, 350);
  }

  /* ---------- 地图上的「加载此区域」按钮：与搜索面板内按钮同步 ---------- */
  function bindMobileAreaButton() {
    const src = $('#scopeAreaBtn');
    const dst = $('#mobileAreaBtn');
    if (!src || !dst) return;
    const sync = () => {
      const label = (src.textContent || '加载此区域').trim();
      dst.textContent = label;
      dst.disabled = !!src.disabled;
      dst.classList.toggle('primary', src.classList.contains('primary'));
      dst.classList.toggle('loading', /加载中/.test(label));
    };
    new MutationObserver(sync).observe(src, {
      childList: true,
      characterData: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'disabled']
    });
    dst.addEventListener('click', () => {
      if (dst.disabled) return;
      src.click();
    });
    sync();
  }

  /* ---------- 地图弹窗进入详情 & 详情快速返回地图 ---------- */
  let returnSheetState = 'peek';
  window.onMobilePopupDetailOpen = function () {
    returnSheetState = sheetState;
    setTab('plan');
  };
  function bindDetailBack() {
    const btn = $('#detailBackToMapBtn');
    if (!btn) return;
    btn.addEventListener('click', () => {
      setTab('home');
      setSheetSnap(returnSheetState || 'peek');
    });
  }

  /* ---------- 「我的」页面 ---------- */
  let meRendering = false;
  async function renderMePage() {
    if (meRendering) return;
    meRendering = true;
    try {
      const keyEl = $('#meKeyStatus');
      const licEl = $('#meLicenseStatus');
      if (keyEl && window.amapApi && amapApi.keyStatus) {
        try {
          const ks = await window.amapApi.keyStatus();
          keyEl.textContent = ks && ks.bound ? `已绑定：${ks.masked || '••••••••'}` : '未绑定，请先配置自己的高德 Web 服务 Key';
          keyEl.classList.toggle('is-ok', !!(ks && ks.bound));
        } catch (err) {
          keyEl.textContent = '读取绑定信息失败';
        }
      }
      if (licEl && window.licenseApi && licenseApi.status) {
        try {
          const st = await window.licenseApi.status();
          if (st && st.valid) {
            licEl.textContent = `被授权：${st.name}\n有效期至 ${st.expiresAt}（${st.remaining || ''}）`;
            licEl.classList.add('is-ok');
          } else if (st && st.activated) {
            licEl.textContent = st.error || '授权已失效，请重新激活或续期';
            licEl.classList.remove('is-ok');
          } else {
            licEl.textContent = '尚未激活授权';
            licEl.classList.remove('is-ok');
          }
        } catch (err) {
          licEl.textContent = '读取授权信息失败';
        }
      }
    } finally {
      meRendering = false;
    }
  }
  function bindMeActions() {
    const keyBtn = $('#meKeyBtn');
    if (keyBtn) keyBtn.addEventListener('click', () => {
      const src = $('#amapKeyBtn');
      if (src) src.click();
    });
    const licBtn = $('#meLicenseBtn');
    if (licBtn) licBtn.addEventListener('click', () => {
      const src = $('#licenseBadge');
      if (src) src.click();
    });
    const helpBtn = $('#meHelpBtn');
    if (helpBtn) helpBtn.addEventListener('click', () => {
      const src = $('#openHelpBtn');
      if (src) src.click();
    });
    const updateBtn = $('#meCheckUpdateBtn');
    if (updateBtn) updateBtn.addEventListener('click', async () => {
      if (updateBtn.disabled) return;
      updateBtn.disabled = true;
      const oldText = updateBtn.textContent;
      updateBtn.textContent = '检查中…';
      try {
        if (typeof checkForUpdates === 'function') await checkForUpdates();
      } finally {
        updateBtn.disabled = false;
        updateBtn.textContent = oldText;
      }
    });
    const copyBtn = $('#meCopyWechatBtn');
    if (copyBtn) copyBtn.addEventListener('click', async () => {
      const text = 'DeepLove_MapleLeaf';
      let ok = false;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
          ok = true;
        }
      } catch (err) { /* fallback */ }
      if (!ok) {
        try {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.style.position = 'fixed';
          ta.style.left = '-9999px';
          document.body.appendChild(ta);
          ta.select();
          ok = document.execCommand('copy');
          ta.remove();
        } catch (err) { ok = false; }
      }
      if (typeof toast === 'function') toast(ok ? '已复制作者微信号：DeepLove_MapleLeaf' : '复制失败，请手动记录微信号', ok ? 'success' : 'warn');
    });
    const modalIds = ['#keyModal', '#licenseModal', '#helpModal'];
    modalIds.forEach((sel) => {
      const modal = $(sel);
      if (!modal) return;
      new MutationObserver(() => {
        if (modal.hidden && document.body.classList.contains('mtab-me')) renderMePage();
      }).observe(modal, { attributes: true, attributeFilter: ['hidden'] });
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    const bar = $('#mobileTabbar');
    if (bar) {
      bar.addEventListener('click', function (e) {
        const btn = e.target.closest('.mobile-tab');
        if (!btn) return;
        setTab(btn.dataset.mtab);
      });
    }
    bindExploreHandle();
    bindPlanHandle();
    bindUnifiedSearch();
    bindMobileAreaButton();
    bindDetailBack();
    bindMeActions();
    bindPlanTouchDrag();
    setActiveTab('home');
    setSheetSnap('peek');
    setPlanSnap('half');
    window.addEventListener('resize', () => {
      setSheetSnap(sheetState);
      setPlanSnap(planSheetState);
      invalidateMapSoon();
    });
  });

  /* ---------- 手机行程拖拽：按住拖动柄约 0.2 秒再开始，避免误触和跳位 ---------- */
  function bindPlanTouchDrag() {
    const planDays = $('#planDays');
    if (!planDays) return;
    let pending = null;
    let touchDrag = null;
    let autoScrollTimer = null;
    let suppressClickUntil = 0;

    planDays.addEventListener('click', (e) => {
      if (Date.now() < suppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);

    function clearAutoScroll() {
      if (autoScrollTimer) { clearInterval(autoScrollTimer); autoScrollTimer = null; }
    }
    function findDrop(clientY) {
      const containerRect = planDays.getBoundingClientRect();
      let best = null;
      let bestDist = Infinity;
      Array.from(planDays.querySelectorAll('.plan-item')).forEach((el) => {
        if (touchDrag && el === touchDrag.item) return;
        const r = el.getBoundingClientRect();
        if (r.bottom < containerRect.top || r.top > containerRect.bottom) return;
        const d = Math.abs(clientY - (r.top + r.height / 2));
        if (d < bestDist) { bestDist = d; best = el; }
        el.classList.remove('drop-before', 'drop-after');
      });
      if (!best) return null;
      const r = best.getBoundingClientRect();
      const after = clientY > r.top + r.height / 2;
      best.classList.add(after ? 'drop-after' : 'drop-before');
      const card = best.closest('.day-card');
      return {
        dayId: card ? card.dataset.dayId : null,
        itemId: best.dataset.itemId,
        after
      };
    }
    function refreshTarget(clientY) {
      touchDrag.target = findDrop(clientY);
    }
    function startAutoScroll(clientY) {
      clearAutoScroll();
      const containerRect = planDays.getBoundingClientRect();
      const edge = 56;
      let speed = 0;
      if (clientY < containerRect.top + edge) speed = -3;
      else if (clientY > containerRect.bottom - edge) speed = 3;
      if (!speed) return;
      autoScrollTimer = setInterval(() => {
        planDays.scrollTop += speed;
        if (touchDrag) refreshTarget(touchDrag.lastY);
      }, 16);
    }
    function cleanupTouchDrag() {
      clearAutoScroll();
      if (pending) { clearTimeout(pending.timer); pending = null; }
      planDays.querySelectorAll('.plan-item.dragging, .plan-item.drop-before, .plan-item.drop-after').forEach((el) => {
        el.classList.remove('dragging', 'drop-before', 'drop-after');
      });
      if (window.__planTouchGhost) { window.__planTouchGhost.remove(); window.__planTouchGhost = null; }
      document.body.classList.remove('plan-touch-dragging');
      touchDrag = null;
    }

    function startDrag(p, immediate) {
      const r = p.item.getBoundingClientRect();
      suppressClickUntil = Date.now() + 500;
      p.item.classList.add('dragging');
      document.body.classList.add('plan-touch-dragging');
      const ghost = p.item.cloneNode(true);
      ghost.classList.remove('dragging', 'drop-before', 'drop-after');
      ghost.classList.add('plan-drag-ghost', 'plan-touch-ghost');
      ghost.style.width = Math.max(200, r.width) + 'px';
      document.body.appendChild(ghost);
      window.__planTouchGhost = ghost;
      touchDrag = {
        pointerId: p.pointerId,
        item: p.item,
        dayId: p.dayId,
        itemId: p.itemId,
        offsetX: p.offsetX,
        offsetY: p.offsetY,
        ghost,
        lastY: p.startY,
        startX: p.startX,
        startY: p.startY,
        target: null,
        moved: false,
        immediate: !!immediate
      };
      if (navigator.vibrate) { try { navigator.vibrate(12); } catch (err) { /* ignore */ } }
      moveGhost(p.startX, p.startY);
      refreshTarget(p.startY);
    }

    planDays.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
      if (e.button !== undefined && e.button !== 0) return;
      if (pending || touchDrag) return;
      const item = e.target.closest('.plan-item');
      const dayCard = item && item.closest('.day-card');
      if (!item || !dayCard) return;
      const onHandle = !!e.target.closest('.plan-item-drag');
      // 排除行程项里的上移/下移/移除等操作按钮
      if (!onHandle && e.target.closest('button, select, input, textarea, a, .plan-item-actions')) return;
      const rect = item.getBoundingClientRect();
      const p = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        item,
        dayId: dayCard.dataset.dayId,
        itemId: item.dataset.itemId,
        offsetX: e.clientX - rect.left,
        offsetY: e.clientY - rect.top,
        width: rect.width,
        timer: null
      };
      if (onHandle) {
        // 直接按住左侧拖动柄即可拖动，不再等待
        try { e.target.closest('.plan-item-drag').setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        e.preventDefault();
        startDrag(p, true);
        return;
      }
      // 按住地点行空白处约 0.22 秒也可进入拖拽
      pending = p;
      pending.timer = setTimeout(() => {
        if (!pending) return;
        const cur = pending;
        pending = null;
        startDrag(cur, false);
      }, 220);
      try { item.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    });
    function moveGhost(x, y) {
      if (!touchDrag) return;
      touchDrag.ghost.style.left = (x - touchDrag.offsetX) + 'px';
      touchDrag.ghost.style.top = (y - touchDrag.offsetY) + 'px';
    }
    window.addEventListener('pointermove', (e) => {
      if (pending && e.pointerId === pending.pointerId) {
        if (Math.hypot(e.clientX - pending.startX, e.clientY - pending.startY) > 8) {
          clearTimeout(pending.timer);
          pending = null;
        }
        return;
      }
      if (!touchDrag || e.pointerId !== touchDrag.pointerId) return;
      e.preventDefault();
      if (Math.hypot(e.clientX - touchDrag.startX, e.clientY - touchDrag.startY) > 4) {
        touchDrag.moved = true;
      }
      touchDrag.lastY = e.clientY;
      moveGhost(e.clientX, e.clientY);
      refreshTarget(e.clientY);
      startAutoScroll(e.clientY);
    }, { passive: false });
    function finishTouchDrag(e) {
      if (pending && e.pointerId === pending.pointerId) {
        clearTimeout(pending.timer);
        pending = null;
        return;
      }
      if (!touchDrag || (e.pointerId !== undefined && e.pointerId !== touchDrag.pointerId)) return;
      const drag = touchDrag;
      const target = drag.target;
      const moved = drag.moved;
      cleanupTouchDrag();
      if (!moved || !target || !target.dayId) return;
      const fromDay = state.plan.days.find((d) => d.id === drag.dayId);
      const toDay = state.plan.days.find((d) => d.id === target.dayId);
      if (!fromDay || !toDay) return;
      const idx = fromDay.items.findIndex((it) => it.id === drag.itemId);
      if (idx < 0) return;
      const before = fromDay.items.map((it) => it.id).join('|');
      const dragged = fromDay.items[idx];
      if (target.itemId) {
        const tIdx = toDay.items.findIndex((it) => it.id === target.itemId);
        if (tIdx < 0) return;
        fromDay.items.splice(idx, 1);
        const insertAt = target.after ? tIdx + 1 : tIdx;
        toDay.items.splice(insertAt, 0, dragged);
      } else if (toDay.id !== fromDay.id) {
        fromDay.items.splice(idx, 1);
        toDay.items.push(dragged);
      } else {
        return;
      }
      if (toDay.id === fromDay.id && toDay.items.map((it) => it.id).join('|') === before) return;
      state.plan.activeDayId = toDay.id;
      suppressClickUntil = Date.now() + 500;
      savePlan();
      renderPlan();
      renderMarkers();
      renderRouteLines();
      if (toDay.id === fromDay.id) requestReplan({ dayId: toDay.id });
      else requestReplan({});
      if (typeof toast === 'function') toast('已调整行程顺序', 'success');
    }
    window.addEventListener('pointerup', finishTouchDrag);
    window.addEventListener('pointercancel', cleanupTouchDrag);
  }
})();
