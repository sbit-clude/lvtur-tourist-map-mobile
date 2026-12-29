/* 旅图 Android 移动端桥接：用 Capacitor / 浏览器能力替代桌面 Electron 主进程接口 */
(function () {
  const NATIVE = !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
  const plugin = (name) => (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins[name]) || null;

  const LS = {
    key: 'lvtur.mobile.amapKey',
    license: 'lvtur.mobile.license',
    project: 'lvtur.mobile.projectData',
    backup: 'lvtur.mobile.projectBackup',
    device: 'lvtur.mobile.deviceCode'
  };

  function maskKey(key) {
    if (!key) return '';
    if (key.length <= 8) return '••••';
    return `${key.slice(0, 4)}••••${key.slice(-4)}`;
  }

  async function requestJson(url, timeoutMs = 15000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: ctrl.signal,
        headers: { Accept: 'application/json' }
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (fetchErr) {
      const Http = plugin('CapacitorHttp');
      if (NATIVE && Http && typeof Http.request === 'function') {
        try {
          const res = await Http.request({
            url,
            method: 'GET',
            headers: { 'User-Agent': 'LvTuTravelMap-Mobile/1.0', Accept: 'application/json' },
            connectTimeout: timeoutMs,
            readTimeout: timeoutMs
          });
          if (!res || res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res && res.status}`);
          return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
        } catch (nativeErr) {
          throw nativeErr;
        }
      }
      throw fetchErr;
    } finally {
      clearTimeout(timer);
    }
  }

  /* ---------- 高德 Key 与接口 ---------- */
  const readKey = () => localStorage.getItem(LS.key) || '';

  window.amapApi = {
    async keyStatus() {
      const key = readKey();
      return { ok: true, bound: !!key, custom: !!key, masked: maskKey(key), message: '请在底部「我的 → 绑定信息」中管理高德 Key' };
    },
    async setKey(rawKey) {
      const key = String(rawKey || '').trim();
      if (!/^[A-Za-z0-9_-]{16,64}$/.test(key)) {
        return { ok: false, error: '请输入正确的高德 Web 服务 Key（通常为 32 位字母数字）' };
      }
      try {
        const data = await requestJson(`https://restapi.amap.com/v3/ip?key=${encodeURIComponent(key)}`, 10000);
        if (!data || String(data.status) !== '1') {
          const info = (data && data.info) || 'Key 无效或未授权';
          const code = data && data.infocode ? `（${data.infocode}）` : '';
          return { ok: false, error: `Key 验证失败：${info}${code}` };
        }
      } catch (err) {
        const timeout = err && (err.name === 'AbortError' || err.name === 'TimeoutError');
        return { ok: false, error: timeout ? '验证超时，请检查网络连接' : `验证失败：${(err && err.message) || err}` };
      }
      localStorage.setItem(LS.key, key);
      return { ok: true, bound: true, custom: true, masked: maskKey(key), message: '高德 Key 绑定成功' };
    },
    async get(apiPath, params = {}) {
      if (typeof apiPath !== 'string' || !/^\/v[345]\/[a-z0-9/]+$/i.test(apiPath)) {
        return { ok: false, error: '不支持的接口路径' };
      }
      const key = readKey();
      if (!key) {
        return { ok: false, error: '尚未配置高德 Key，请在底部「我的 → 绑定信息」中填写自己的高德 Web 服务 Key', needKey: true };
      }
      const url = new URL('https://restapi.amap.com' + apiPath);
      url.searchParams.set('key', key);
      Object.entries(params || {}).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
      });
      try {
        const data = await requestJson(url.toString(), 15000);
        if (data && data.status !== undefined && String(data.status) !== '1') {
          const code = String(data.infocode || '');
          const info = String(data.info || '');
          const keyIssue = /INVALID_USER_KEY|USERKEY_PLAT_NOMATCH|INVALID_USER_SCODE|USER_KEY_RECYCLED/.test(code) || /USERKEY|INVALID_USER_KEY/i.test(info);
          const error = keyIssue
            ? `高德 Key 不可用（${info || code}），请在底部「我的 → 绑定信息」中检查或更换`
            : `${info || '高德接口返回异常'}${code ? `（${code}）` : ''}`;
          return { ok: false, error, data };
        }
        return { ok: true, data };
      } catch (err) {
        const timeout = err && (err.name === 'AbortError' || err.name === 'TimeoutError');
        return { ok: false, error: timeout ? '请求超时，请检查网络连接' : `网络请求失败：${(err && err.message) || err}` };
      }
    }
  };

  /* ---------- 离线授权（Ed25519 验签 + 设备码） ---------- */
  function b64ToBytes(str) {
    const bin = atob(String(str || '').replace(/\s+/g, ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function b64urlToBytes(str) {
    let s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    return b64ToBytes(s);
  }
  let pubKeyPromise = null;
  function getPublicKeyBytes() {
    if (!pubKeyPromise) {
      pubKeyPromise = fetch('assets/license-public-key.pem')
        .then((r) => { if (!r.ok) throw new Error('公钥读取失败'); return r.text(); })
        .then((pem) => {
          const m = pem.match(/-----BEGIN PUBLIC KEY-----([\s\S]+?)-----END PUBLIC KEY-----/);
          if (!m) throw new Error('公钥格式错误');
          const der = b64ToBytes(m[1]);
          // SPKI DER 末尾 32 字节即 Ed25519 原始公钥
          return der.slice(-32);
        });
    }
    return pubKeyPromise;
  }

  function hash16Hex(input) {
    const s = String(input || 'lvtur-mobile-device');
    let h1 = 0xdeadbeef ^ s.length;
    let h2 = 0x41c6ce57 ^ s.length;
    for (let i = 0; i < s.length; i++) {
      const ch = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')).toUpperCase();
  }
  let deviceCodePromise = null;
  function getDeviceCode() {
    if (!deviceCodePromise) {
      deviceCodePromise = (async () => {
        let raw = '';
        try {
          const Device = plugin('Device');
          if (NATIVE && Device && typeof Device.getId === 'function') {
            const res = await Device.getId();
            raw = String((res && res.identifier) || '');
          }
        } catch (err) { /* 回退到本地设备码 */ }
        let hex = String(raw || '').toUpperCase().replace(/[^0-9A-F]/g, '');
        if (!/^[0-9A-F]{16}$/.test(hex)) {
          let saved = localStorage.getItem(LS.device);
          if (!/^[0-9A-F]{16}$/.test(saved || '')) {
            let fallback = raw || '';
            if (!fallback) {
              const arr = new Uint8Array(8);
              if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(arr);
              else for (let i = 0; i < 8; i++) arr[i] = Math.floor(Math.random() * 256);
              fallback = Array.from(arr).map((b) => b.toString(16).padStart(2, '0')).join('');
            }
            saved = hash16Hex(fallback);
            localStorage.setItem(LS.device, saved);
          }
          hex = saved;
        }
        return hex.match(/.{1,4}/g).join('-');
      })();
    }
    return deviceCodePromise;
  }

  function formatRemainingMs(ms) {
    const totalMin = Math.max(0, Math.floor(ms / 60000));
    const days = Math.floor(totalMin / 1440);
    const hours = Math.floor((totalMin % 1440) / 60);
    const mins = totalMin % 60;
    if (days > 0) return `剩余 ${days} 天 ${hours} 小时 ${mins} 分钟`;
    if (hours > 0) return `剩余 ${hours} 小时 ${mins} 分钟`;
    return `剩余 ${mins} 分钟`;
  }

  function loadLicenseRecord() {
    try {
      const raw = JSON.parse(localStorage.getItem(LS.license) || 'null');
      return raw && typeof raw === 'object' ? raw : null;
    } catch (err) { return null; }
  }
  function saveLicenseRecord(rec) {
    localStorage.setItem(LS.license, JSON.stringify(rec));
  }

  async function verifyActivationCode(rawCode) {
    const cleaned = String(rawCode || '').replace(/\s+/g, '');
    const m = cleaned.match(/^LVTU1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/);
    if (!m) return { ok: false, error: '激活码格式不正确，请完整粘贴作者生成的激活码' };
    let payloadBuf;
    let sigBuf;
    try {
      payloadBuf = b64urlToBytes(m[1]);
      sigBuf = b64urlToBytes(m[2]);
    } catch (err) {
      return { ok: false, error: '激活码内容无法解析' };
    }
    let valid = false;
    try {
      const pub = await getPublicKeyBytes();
      if (window.nacl && nacl.sign && nacl.sign.detached) {
        valid = nacl.sign.detached.verify(payloadBuf, sigBuf, pub);
      }
    } catch (err) { valid = false; }
    if (!valid) return { ok: false, error: '激活码无效或已被修改' };
    let payload;
    try { payload = JSON.parse(new TextDecoder().decode(payloadBuf)); }
    catch (err) { return { ok: false, error: '激活码内容损坏' }; }
    if (!payload || payload.v !== 1 || typeof payload.d !== 'string' || typeof payload.e !== 'string' || typeof payload.n !== 'string' || !payload.n.trim()) {
      return { ok: false, error: '激活码信息不完整' };
    }
    const deviceCode = await getDeviceCode();
    if (payload.d !== deviceCode) {
      return { ok: false, error: '该激活码不适用于当前设备（设备码不匹配）' };
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(payload.e)) return { ok: false, error: '激活码有效期格式不正确' };
    const timeStr = payload.t === undefined || payload.t === null || payload.t === '' ? '23:59' : String(payload.t);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(timeStr)) return { ok: false, error: '激活码到期时间格式不正确' };
    const expEnd = new Date(`${payload.e}T${timeStr}:59`);
    if (!isFinite(expEnd.getTime())) return { ok: false, error: '激活码有效期无效' };
    const now = new Date();
    if (/^\d{4}-\d{2}-\d{2}$/.test(payload.i || '')) {
      const issued = new Date(`${payload.i}T00:00:00`);
      if (isFinite(issued.getTime()) && now.getTime() < issued.getTime() - 24 * 3600 * 1000) {
        return { ok: false, error: '系统时间异常（早于激活码签发日期），请校准系统时间后再试' };
      }
    }
    return {
      ok: true,
      payload: { ...payload, t: timeStr, expiresAt: `${payload.e} ${timeStr}`, cleanedCode: cleaned }
    };
  }

  async function licenseStatus() {
    const deviceCode = await getDeviceCode();
    const rec = loadLicenseRecord();
    if (!rec || !rec.code) {
      return { ok: true, activated: false, valid: false, deviceCode, reason: 'not_activated' };
    }
    const verified = await verifyActivationCode(rec.code);
    if (!verified.ok) {
      return { ok: true, activated: true, valid: false, deviceCode, reason: 'invalid', error: verified.error };
    }
    const p = verified.payload;
    const now = new Date();
    const expTime = p.t || '23:59';
    const expiresAt = `${p.e} ${expTime}`;
    const expEnd = new Date(`${p.e}T${expTime}:59`);
    const issuedAt = /^\d{4}-\d{2}-\d{2}$/.test(p.i || '') ? p.i : '';
    const lastSeen = rec.lastSeenAt ? new Date(rec.lastSeenAt) : null;
    if (lastSeen && isFinite(lastSeen.getTime()) && now.getTime() + 24 * 3600 * 1000 < lastSeen.getTime()) {
      return { ok: true, activated: true, valid: false, deviceCode, reason: 'clock_rollback', name: p.n, exp: p.e, expTime, expiresAt, issuedAt, error: '检测到系统时间被调回，请恢复正确的系统时间后再使用' };
    }
    if (now.getTime() > expEnd.getTime()) {
      return { ok: true, activated: true, valid: false, deviceCode, reason: 'expired', expired: true, name: p.n, exp: p.e, expTime, expiresAt, issuedAt, error: `体验授权已于 ${expiresAt} 到期，请联系作者获取新的激活码` };
    }
    if (!rec.lastSeenAt || !isFinite(new Date(rec.lastSeenAt).getTime()) || now.getTime() - new Date(rec.lastSeenAt).getTime() > 5 * 60 * 1000) {
      rec.lastSeenAt = now.toISOString();
      rec.activatedAt = rec.activatedAt || now.toISOString();
      rec.code = p.cleanedCode || rec.code;
      try { saveLicenseRecord(rec); } catch (err) { /* ignore */ }
    }
    const remainMs = expEnd.getTime() - now.getTime();
    const daysLeft = Math.max(0, Math.ceil(remainMs / 86400000));
    return {
      ok: true, activated: true, valid: true, deviceCode, name: p.n, exp: p.e, expTime, expiresAt, issuedAt,
      daysLeft, remaining: formatRemainingMs(remainMs)
    };
  }

  window.licenseApi = {
    status: licenseStatus,
    async activate(rawCode) {
      const verified = await verifyActivationCode(rawCode);
      if (!verified.ok) return { ok: false, error: verified.error };
      const p = verified.payload;
      const now = new Date();
      if (now.getTime() > new Date(`${p.e}T${p.t}:59`).getTime()) {
        return { ok: false, error: `这个激活码已于 ${p.expiresAt} 到期，请向作者索取新的激活码` };
      }
      const rec = loadLicenseRecord() || {};
      rec.code = p.cleanedCode;
      rec.activatedAt = now.toISOString();
      rec.lastSeenAt = now.toISOString();
      try { saveLicenseRecord(rec); }
      catch (err) { return { ok: false, error: `保存激活信息失败：${(err && err.message) || err}` }; }
      return { ...(await licenseStatus()), message: '激活成功' };
    }
  };

  /* ---------- 文件导入导出 / 分享 ---------- */
  function safeFileName(rawName, fallback, ext) {
    let name = String(rawName || '').replace(/[\\/:*?"<>|\r\n\t]+/g, '-').replace(/\s+/g, ' ').trim();
    if (!name) name = fallback;
    if (name.length > 80) name = name.slice(0, 80);
    if (!name.toLowerCase().endsWith(ext)) name += ext;
    return name;
  }

  function browserDownload(fileName, data, mime) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: mime || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  async function nativeShareFile(fileName, data, isBase64) {
    const FS = plugin('Filesystem');
    const Share = plugin('Share');
    const writeOpts = { path: fileName, data, directory: 'CACHE' };
    if (!isBase64) writeOpts.encoding = 'utf8';
    await FS.writeFile(writeOpts);
    const uriRes = await FS.getUri({ path: fileName, directory: 'CACHE' });
    const uri = uriRes && uriRes.uri;
    if (!uri) throw new Error('无法生成分享文件');
    if (Share && typeof Share.share === 'function') {
      await Share.share({ title: fileName, files: [uri], dialogTitle: `导出/分享 ${fileName}` });
      return { ok: true, path: fileName, uri };
    }
    return { ok: true, path: fileName, uri };
  }

  window.projectApi = {
    async defaultPath() {
      return { ok: true, path: '本机行程.lvtur' };
    },
    async chooseConfigPath() {
      return { ok: true, canceled: true };
    },
    async write(filePath, data) {
      try {
        localStorage.setItem(LS.project, JSON.stringify(data));
        return { ok: true, path: filePath || '本机行程.lvtur' };
      } catch (err) {
        return { ok: false, error: `保存失败：${(err && err.message) || err}` };
      }
    },
    async backup(data) {
      try {
        localStorage.setItem(LS.backup, JSON.stringify(data));
        return { ok: true, path: '本机行程备份.lvtur' };
      } catch (err) {
        return { ok: false, error: String((err && err.message) || err) };
      }
    },
    async exportFile(data, suggestedName) {
      try {
        const name = safeFileName(suggestedName, `旅图行程-${new Date().toISOString().slice(0, 10)}`, '.lvtur');
        const text = JSON.stringify(data, null, 2);
        if (NATIVE && plugin('Filesystem')) {
          return await nativeShareFile(name, text, false);
        }
        browserDownload(name, text, 'application/json;charset=utf-8');
        return { ok: true, canceled: false, path: name };
      } catch (err) {
        return { ok: false, error: `导出失败：${(err && err.message) || err}` };
      }
    },
    async importFile() {
      return await new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.lvtur,application/json,application/octet-stream,text/plain,*/*';
        input.style.position = 'fixed';
        input.style.left = '-9999px';
        document.body.appendChild(input);
        let done = false;
        const finish = (result) => {
          if (done) return;
          done = true;
          window.removeEventListener('focus', onFocus);
          setTimeout(() => input.remove(), 800);
          resolve(result);
        };
        const onFocus = () => {
          setTimeout(() => {
            if (!done && (!input.files || !input.files.length)) finish({ ok: true, canceled: true });
          }, 700);
        };
        window.addEventListener('focus', onFocus);
        input.addEventListener('change', () => {
          const file = input.files && input.files[0];
          if (!file) { finish({ ok: true, canceled: true }); return; }
          const reader = new FileReader();
          reader.onload = () => {
            try {
              const data = JSON.parse(String(reader.result || ''));
              finish({ ok: true, canceled: false, path: file.name, data });
            } catch (err) {
              finish({ ok: false, error: '文件内容不是有效的旅图行程文件' });
            }
          };
          reader.onerror = () => finish({ ok: false, error: '读取文件失败' });
          reader.readAsText(file, 'utf-8');
        });
        input.click();
      });
    }
  };

  window.exportApi = {
    async savePng(dataUrl, defaultName) {
      try {
        const name = safeFileName(defaultName, '旅图路线图', '.png');
        const raw = String(dataUrl || '');
        const b64 = raw.includes(',') ? raw.split(',')[1] : raw;
        if (NATIVE && plugin('Filesystem')) {
          return await nativeShareFile(name, b64, true);
        }
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        browserDownload(name, new Blob([bytes], { type: 'image/png' }));
        return { ok: true, canceled: false, path: name };
      } catch (err) {
        return { ok: false, error: `保存图片失败：${(err && err.message) || err}` };
      }
    },
    async saveHtml(html, defaultName) {
      try {
        const name = safeFileName(defaultName, '旅图行程单', '.html');
        const text = String(html || '');
        if (NATIVE && plugin('Filesystem')) {
          return await nativeShareFile(name, text, false);
        }
        browserDownload(name, text, 'text/html;charset=utf-8');
        return { ok: true, canceled: false, path: name };
      } catch (err) {
        return { ok: false, error: `保存文档失败：${(err && err.message) || err}` };
      }
    }
  };

  /* ---------- 检查更新（GitHub Releases 中的 Android APK） ---------- */
  const UPDATE_CONFIG = {
    owner: 'sbit-clude',
    repo: 'lvtur-tourist-map-mobile',
    currentVersion: '1.0.0'
  };
  function parseVersion(text) {
    const m = String(text || '').match(/(\d+)\.(\d+)\.(\d+)/);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  }
  function compareVersions(a, b) {
    for (let i = 0; i < 3; i++) {
      if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) - (b[i] || 0);
    }
    return 0;
  }

  window.updateApi = {
    async check() {
      try {
        const releases = await requestJson(
          `https://api.github.com/repos/${UPDATE_CONFIG.owner}/${UPDATE_CONFIG.repo}/releases?per_page=50`,
          15000
        );
        const list = (Array.isArray(releases) ? releases : []).filter((r) => {
          if (!r || r.draft) return false;
          return Array.isArray(r.assets) && r.assets.some((a) => /\.apk$/i.test(a.name || ''));
        });
        if (!list.length) {
          return { ok: false, currentVersion: UPDATE_CONFIG.currentVersion, error: 'GitHub 上暂未发布 Android 安装包' };
        }
        let best = null;
        list.forEach((release) => {
          const assets = (release.assets || []).filter((a) =>
            /\.apk$/i.test(a.name || '') && (!a.state || a.state === 'uploaded') && a.browser_download_url
          );
          if (!assets.length) return;
          let ver = parseVersion(release.tag_name);
          if (!ver) {
            for (const a of assets) {
              const v = parseVersion(a.name);
              if (v) { ver = v; break; }
            }
          }
          if (!ver) return;
          const asset = assets[0];
          if (!best || compareVersions(ver, best.ver) > 0) {
            best = { release, asset, ver, verStr: ver.join('.') };
          }
        });
        if (!best) {
          return { ok: false, currentVersion: UPDATE_CONFIG.currentVersion, error: 'GitHub 上暂未找到可用的 Android 安装包' };
        }
        const current = parseVersion(UPDATE_CONFIG.currentVersion) || [1, 0, 0];
        const hasUpdate = compareVersions(best.ver, current) > 0;
        return {
          ok: true,
          hasUpdate,
          currentVersion: UPDATE_CONFIG.currentVersion,
          latestVersion: best.verStr,
          releaseName: best.release.name || best.release.tag_name || '',
          notes: best.release.body || '',
          publishedAt: best.release.published_at || '',
          installerAsset: {
            name: best.asset.name,
            url: best.asset.browser_download_url,
            size: best.asset.size || 0
          },
          releaseUrl: best.release.html_url || `https://github.com/${UPDATE_CONFIG.owner}/${UPDATE_CONFIG.repo}/releases`
        };
      } catch (err) {
        const timeout = err && (err.name === 'AbortError' || err.name === 'TimeoutError');
        return {
          ok: false,
          currentVersion: UPDATE_CONFIG.currentVersion,
          error: timeout ? '检查更新超时，请检查网络连接后重试' : `检查更新失败：${(err && err.message) || err}`
        };
      }
    },
    async openExternal(url) {
      const target = String(url || '').trim();
      if (!/^https:\/\//i.test(target)) return { ok: false, error: '只支持打开 https 链接' };
      try {
        const Browser = plugin('Browser');
        if (NATIVE && Browser && typeof Browser.open === 'function') {
          await Browser.open({ url: target });
          return { ok: true };
        }
        window.open(target, '_blank');
        return { ok: true };
      } catch (err) {
        return { ok: false, error: String((err && err.message) || err) };
      }
    }
  };
})();
