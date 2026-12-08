/* Lector viñeta a viñeta
 * Se ejecuta sobre la página del sitio de manga (como bookmarklet).
 * No descarga ni guarda nada: usa las mismas imágenes que ya muestra el sitio,
 * detecta las viñetas y las enseña una a una con zoom táctil.
 */
(function () {
  'use strict';
  const old = document.getElementById('vinetas-host');
  if (window.__vinetas && old) return;
  if (old) old.remove();
  window.__vinetas = true;
  try { main(); } catch (e) {
    delete window.__vinetas;
    const h = document.getElementById('vinetas-host');
    if (h) h.remove();
    alert('Lector de viñetas: hubo un error.\n\n' + (e && e.message || e));
  }

  function main() {

  /* ---------- Ajustes guardados en este navegador ---------- */
  const CFG_KEY = 'vinetas:cfg';
  const cfg = { rtl: true, mode: 'panels' };
  try { Object.assign(cfg, JSON.parse(localStorage.getItem(CFG_KEY) || '{}')); } catch (e) { /* sin almacenamiento */ }
  const saveCfg = () => { try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch (e) { /* nada */ } };

  /* ---------- 1. Encontrar las páginas del capítulo ---------- */
  const LAZY = ['data-src', 'data-original', 'data-lazy-src', 'data-lazy', 'data-url', 'data-echo'];
  const absUrl = v => { try { return new URL(v.trim().split(/\s+/)[0], location.href).href; } catch (e) { return null; } };

  function urlOf(img) {
    if (img.naturalWidth >= 200 && (img.currentSrc || img.src)) return img.currentSrc || img.src;
    for (const a of LAZY) {
      const v = img.getAttribute(a);
      if (v && !v.startsWith('data:')) return absUrl(v);
    }
    return img.currentSrc || img.src || null;
  }

  function findPages() {
    const cands = [];
    for (const img of document.images) {
      const r = img.getBoundingClientRect();
      const nat = img.naturalWidth >= 300 && img.naturalHeight >= 250;
      const lazy = img.naturalWidth < 300 && LAZY.some(a => img.hasAttribute(a));
      const shown = r.width >= Math.min(300, innerWidth * 0.6) && r.height > 100;
      if (!nat && !lazy && !shown) continue;
      const url = urlOf(img);
      if (url) cands.push({ el: img, url, dw: r.width });
    }
    const maxW = Math.max(0, ...cands.map(c => c.dw));
    const seen = new Set(), out = [];
    for (const c of cands) {
      if (maxW > 0 && c.dw > 0 && c.dw < maxW * 0.55) continue; // anuncios, avatares…
      if (seen.has(c.url)) continue;
      seen.add(c.url);
      out.push({ url: c.url, el: c.el });
    }
    return out;
  }

  /* ---------- 2. Leer píxeles (solo si el sitio lo permite) ---------- */
  function loadImg(url, cors) {
    return new Promise((ok, ko) => {
      const i = new Image();
      if (cors) i.crossOrigin = 'anonymous';
      i.onload = () => ok(i);
      i.onerror = ko;
      i.src = url;
    });
  }

  function readPixels(img) { // lanza SecurityError si la imagen es de otro dominio sin CORS
    const W = img.naturalWidth, H = img.naturalHeight;
    const s = Math.min(1, 640 / W, Math.sqrt(2.5e6 / (W * H)));
    const w = Math.max(1, Math.round(W * s)), h = Math.max(1, Math.round(H * s));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0, w, h);
    return { d: x.getImageData(0, 0, w, h).data, w, h, W, H };
  }

  /* ---------- 3. Detectar viñetas ----------
   * a) Se rellena el blanco conectado con el borde de la página: eso son las calles.
   *    El blanco dentro de una viñeta (cielo, globos) queda encerrado por su marco y no cuenta.
   * b) Corte recursivo por filas/columnas que son "casi todo calle" (un globo puede taparla en parte).
   * c) Si un trozo ya no se puede cortar en recto, se separan sus manchas de dibujo sueltas.
   */
  function detect(px) {
    const { d, w, h } = px, n = w * h;
    const L = new Uint8Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) L[i] = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8;

    // Color de fondo = mediana del borde de la página (blanco casi siempre, a veces negro)
    const hist = new Uint32Array(256);
    let cnt = 0;
    for (let x = 0; x < w; x++) { hist[L[x]]++; hist[L[n - w + x]]++; cnt += 2; }
    for (let y = 0; y < h; y++) { hist[L[y * w]]++; hist[L[y * w + w - 1]]++; cnt += 2; }
    let med = 255;
    for (let v = 0, a = 0; v < 256; v++) { a += hist[v]; if (a >= cnt / 2) { med = v; break; } }
    const light = med >= 128;

    const TH = Object.assign({ bg: 30, f: 0.6, e: 0.5, fill: 0.2, sfill: 0.45, small: 0.06, cover: 0.85, blob: 0.9, pa: 0.04 }, window.__vinetasTH || {});

    // a) Calles: relleno desde el borde por píxeles de color fondo
    const G = new Uint8Array(n), st = new Int32Array(n);
    let sp = 0;
    const isBg = i => light ? L[i] >= med - TH.bg : L[i] <= med + TH.bg;
    const push = i => { if (!G[i] && isBg(i)) { G[i] = 1; st[sp++] = i; } };
    for (let x = 0; x < w; x++) { push(x); push(n - w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (sp) {
      const i = st[--sp], x = i % w;
      if (x > 0) push(i - 1);
      if (x < w - 1) push(i + 1);
      if (i >= w) push(i - w);
      if (i < n - w) push(i + w);
    }

    const gap = Math.max(2, Math.round(Math.min(w, h) * 0.006));
    const tall = h > w * 2.2; // webtoon
    const minW = w * 0.1, minH = tall ? w * 0.3 : h * 0.05;
    const minArea = n * 0.012;

    // Perfil de una zona: fracción de calle por línea y en los dos extremos de la línea
    function prof(r, rows) {
      const [x0, y0, x1, y1] = r;
      const len = rows ? y1 - y0 : x1 - x0, span = rows ? x1 - x0 : y1 - y0;
      const e = Math.max(1, Math.round(span * 0.06));
      const f = new Float32Array(len), a = new Float32Array(len), b = new Float32Array(len);
      for (let y = y0; y < y1; y++) {
        const o = y * w;
        for (let x = x0; x < x1; x++) {
          const g = G[o + x], k = rows ? y - y0 : x - x0, t = rows ? x - x0 : y - y0;
          f[k] += g;
          if (t < e) a[k] += g;
          if (t >= span - e) b[k] += g;
        }
      }
      for (let k = 0; k < len; k++) { f[k] /= span; a[k] /= e; b[k] /= e; }
      return { f, a, b };
    }
    const gutter = (P, k) => P.f[k] >= TH.f && P.a[k] >= TH.e && P.b[k] >= TH.e;
    function fillOf(r) { // parte de la zona que no es calle
      let s = 0;
      for (let y = r[1]; y < r[3]; y++) for (let x = r[0], o = y * w; x < r[2]; x++) s += G[o + x];
      return 1 - s / Math.max(1, (r[2] - r[0]) * (r[3] - r[1]));
    }

    function runs(P) { // tramos que no son calle, separados por calles de al menos `gap`
      const segs = [];
      let s = -1, last = -1;
      for (let k = 0; k < P.f.length; k++) {
        if (gutter(P, k)) continue;
        if (s < 0) s = k;
        else if (k - last - 1 >= gap) { segs.push([s, last + 1]); s = k; }
        last = k;
      }
      if (s >= 0) segs.push([s, last + 1]);
      return segs;
    }
    function mergeSmall(segs, min) {
      segs = segs.slice();
      while (segs.length > 1) {
        let k = -1, kl = Infinity;
        segs.forEach((s, i) => { const l = s[1] - s[0]; if (l < min && l < kl) { k = i; kl = l; } });
        if (k < 0) break;
        const gp = k > 0 ? segs[k][0] - segs[k - 1][1] : Infinity;
        const gn = k < segs.length - 1 ? segs[k + 1][0] - segs[k][1] : Infinity;
        const a = Math.min(k, gp <= gn ? k - 1 : k + 1);
        segs.splice(a, 2, [segs[a][0], segs[a + 1][1]]);
      }
      return segs;
    }
    function trim(r) { // recortar las líneas que son calle pura
      const edge = (P, span) => {
        const full = 1 - 2 / span;
        let s = 0, e = P.f.length;
        while (s < e && P.f[s] > full) s++;
        while (e > s && P.f[e - 1] > full) e--;
        return [s, e];
      };
      const [r0, r1] = edge(prof(r, true), r[2] - r[0]), [c0, c1] = edge(prof(r, false), r[3] - r[1]);
      if (r1 - r0 < 4 || c1 - c0 < 4) return null;
      return [r[0] + c0, r[1] + r0, r[0] + c1, r[1] + r1];
    }

    // c) Manchas sueltas (componentes conexos de lo que no es calle)
    const lab = new Int32Array(n), comps = [];
    for (let i0 = 0; i0 < n; i0++) {
      if (G[i0] || lab[i0]) continue;
      const id = comps.length + 1, c = { x0: w, y0: h, x1: 0, y1: 0, a: 0 };
      lab[i0] = id; st[0] = i0; sp = 1;
      while (sp) {
        const i = st[--sp], x = i % w, y = (i - x) / w;
        c.a++;
        if (x < c.x0) c.x0 = x; if (x >= c.x1) c.x1 = x + 1;
        if (y < c.y0) c.y0 = y; if (y >= c.y1) c.y1 = y + 1;
        if (x > 0 && !G[i - 1] && !lab[i - 1]) { lab[i - 1] = id; st[sp++] = i - 1; }
        if (x < w - 1 && !G[i + 1] && !lab[i + 1]) { lab[i + 1] = id; st[sp++] = i + 1; }
        if (y > 0 && !G[i - w] && !lab[i - w]) { lab[i - w] = id; st[sp++] = i - w; }
        if (y < h - 1 && !G[i + w] && !lab[i + w]) { lab[i + w] = id; st[sp++] = i + w; }
      }
      comps.push(c);
    }
    const big = comps.filter(c => c.a >= minArea).map(c => Object.assign([c.x0, c.y0, c.x1, c.y1], { fill: c.a / ((c.x1 - c.x0) * (c.y1 - c.y0)), area: c.a }));
    const areaOf = r => Math.max(0, r[2] - r[0]) * Math.max(0, r[3] - r[1]);
    const inter = (p, q) => areaOf([Math.max(p[0], q[0]), Math.max(p[1], q[1]), Math.min(p[2], q[2]), Math.min(p[3], q[3])]);
    const union = (p, q) => [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[2], q[2]), Math.max(p[3], q[3])];
    const dist = (p, q) => Math.hypot(Math.max(0, p[0] - q[2], q[0] - p[2]), Math.max(0, p[1] - q[3], q[1] - p[3]));
    function blobs(r) {
      const inR = big.filter(b => inter(b, r) >= areaOf(b) * 0.8)
        .map(b => Object.assign([Math.max(b[0], r[0]), Math.max(b[1], r[1]), Math.min(b[2], r[2]), Math.min(b[3], r[3])], { fill: b.fill, area: b.area }));
      // Cuenta como viñeta una mancha grande, o una pequeña con forma de cuadro; el resto (globos sueltos) se pega a una viñeta
      const isPanel = b => b.area >= n * TH.pa || b.fill >= TH.blob;
      const bs = inR.filter(isPanel), loose = inR.filter(b => !isPanel(b));
      for (let again = true; again && bs.length > 1;) { // juntar cuadros que se solapan mucho
        again = false;
        for (let i = 0; i < bs.length && !again; i++) for (let j = i + 1; j < bs.length && !again; j++) {
          if (inter(bs[i], bs[j]) > 0.3 * Math.min(areaOf(bs[i]), areaOf(bs[j]))) { bs[i] = union(bs[i], bs[j]); bs.splice(j, 1); again = true; }
        }
      }
      if (!bs.length) return [];
      // Globos y dibujos sin marco: se pegan a la viñeta más cercana para no perder su texto
      for (const l of loose) {
        let best = 0, bd = Infinity;
        bs.forEach((b, i) => { const dd = inter(b, l) > 0 ? -inter(b, l) : dist(b, l); if (dd < bd) { bd = dd; best = i; } });
        bs[best] = union(bs[best], l);
      }
      return bs;
    }

    const leavesOf = nd => { const out = []; (function lv(q) { if (!q) return; if (q.kids && q.kids.length) q.kids.forEach(lv); else out.push(q.r); })(nd); return out; };
    function covered(node) { return coverOk(node.r, leavesOf(node)); }
    function coverOk(r, leaves) { // ¿las viñetas cubren casi todo el dibujo de la zona r?
      let tot = 0, cov = 0;
      for (let y = r[1]; y < r[3]; y++) for (let x = r[0], o = y * w; x < r[2]; x++) {
        if (G[o + x]) continue;
        tot++;
        if (leaves.some(q => x >= q[0] && x < q[2] && y >= q[1] && y < q[3])) cov++;
      }
      return !tot || cov >= tot * TH.cover;
    }
    function cut(r, depth) {
      r = trim(r);
      if (!r) return null;
      const node = { r };
      if (depth > 9) return node;
      for (const rows of [true, false]) {
        let segs = mergeSmall(runs(prof(r, rows)), rows ? minH : minW);
        const seg = ([a, b]) => rows ? [r[0], r[1] + a, r[2], r[1] + b] : [r[0] + a, r[1], r[0] + b, r[3]];
        for (let k; segs.length > 1 && (k = segs.findIndex(sg => { const t = trim(seg(sg)); if (!t) return true;
          const fl = fillOf(t);
          return fl < TH.fill || (areaOf(t) < n * TH.small && fl < TH.sfill); })) >= 0;) {
          const gp = k > 0 ? segs[k][0] - segs[k - 1][1] : Infinity;
          const gn = k < segs.length - 1 ? segs[k + 1][0] - segs[k][1] : Infinity;
          const a = Math.min(k, gp <= gn ? k - 1 : k + 1);
          segs.splice(a, 2, [segs[a][0], segs[a + 1][1]]);
        }
        if (segs.length < 2) continue;
        node.axis = rows ? 'rows' : 'cols';
        const parts = segs.map(sg => ({ z: seg(sg), nd: cut(seg(sg), depth + 1) }));
        // Dibujo muy claro (casi blanco): si el recorte se come más de la mitad del trozo, usar el trozo entero
        for (const p of parts) if (p.nd && !p.nd.kids && areaOf(p.nd.r) < areaOf(p.z) * 0.5) p.nd.r = p.z;
        node.kids = parts.map(p => p.nd).filter(Boolean);
        if (parts.every(p => coverOk(p.z, leavesOf(p.nd)))) return node;
        delete node.axis; delete node.kids;
        break;
      }
      const bs = blobs(r);
      if (bs.length > 1 && bs.every(b => areaOf(b) < areaOf(r) * 0.9)) {
        node.axis = 'free';
        node.kids = bs.map(b => ({ r: b }));
        if (!covered(node)) { delete node.axis; delete node.kids; }
      }
      return node;
    }

    const root = cut([0, 0, w, h], 0);
    const sx = px.W / w, sy = px.H / h;
    (function sc(nd) {
      if (!nd) return;
      nd.r = [nd.r[0] * sx, nd.r[1] * sy, nd.r[2] * sx, nd.r[3] * sy];
      (nd.kids || []).forEach(sc);
    })(root);
    return root;
  }

  // Orden de lectura de viñetas sueltas: por franjas de arriba abajo, y en cada franja según el sentido
  function sortFree(kids, rtl) {
    const ks = kids.slice().sort((p, q) => p.r[1] - q.r[1]), bands = [];
    for (const k of ks) {
      const b = bands[bands.length - 1], hgt = k.r[3] - k.r[1];
      if (b && k.r[1] < b.bottom - hgt * 0.5) { b.items.push(k); b.bottom = Math.max(b.bottom, k.r[3]); }
      else bands.push({ bottom: k.r[3], items: [k] });
    }
    const cx = k => (k.r[0] + k.r[2]) / 2;
    return bands.flatMap(b => b.items.sort((p, q) => rtl ? cx(q) - cx(p) : cx(p) - cx(q)));
  }

  function flatten(nd, rtl) {
    if (!nd) return [];
    if (!nd.kids || !nd.kids.length) return [nd.r];
    const k = nd.axis === 'free' ? sortFree(nd.kids, rtl) : nd.axis === 'cols' && rtl ? nd.kids.slice().reverse() : nd.kids;
    return k.flatMap(c => flatten(c, rtl));
  }

  /* ---------- 4. Visor ---------- */
  const pages = findPages();
  const host = document.createElement('div');
  host.id = 'vinetas-host';
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;';
  const root = host.attachShadow({ mode: 'open' });
  const ICON_X = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  root.innerHTML = `<style>
:host{all:initial}
*{box-sizing:border-box}
.ui{position:fixed;inset:0;background:#0d0d10;color:#f4f1ea;font:15px/1.3 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overflow:hidden;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent}
.stage{position:absolute;inset:0;touch-action:none;cursor:grab}
.fade{position:absolute;inset:0;transition:opacity .2s}
.layer{position:absolute;left:0;top:0;transform-origin:0 0;will-change:transform}
.layer img{position:absolute;left:0;top:0;width:100%;height:100%;max-width:none;display:block;pointer-events:none;-webkit-user-drag:none}
.dim{opacity:.14}
.bar{position:absolute;left:0;right:0;display:flex;align-items:center;gap:6px;padding:6px 8px;transition:transform .25s,opacity .25s}
.top{top:0;padding-top:max(6px,env(safe-area-inset-top));background:linear-gradient(#000d,#0000)}
.bot{bottom:0;padding-bottom:max(10px,env(safe-area-inset-bottom));background:linear-gradient(#0000,#000d)}
.rtl .bot{flex-direction:row-reverse}
.hide .top{transform:translateY(-110%);opacity:0}
.hide .bot{transform:translateY(110%);opacity:0}
button{font:inherit;color:inherit;background:#ffffff14;border:1px solid #ffffff2a;border-radius:10px;min-height:44px;min-width:44px;padding:0 12px;cursor:pointer;white-space:nowrap}
button:active{background:#ffffff33}
button:focus-visible{outline:2px solid #ff5a4e;outline-offset:2px}
.ic{padding:0;display:grid;place-items:center}
.lbl{flex:1;text-align:center;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:14px}
.nav{flex:1;font-weight:700;font-size:16px;min-height:50px}
.next{background:#e8322f;border-color:#e8322f;color:#fff}
.prog{position:absolute;left:0;bottom:0;height:3px;background:#e8322f;transition:width .3s}
.toast{position:absolute;left:50%;bottom:104px;transform:translateX(-50%);width:max-content;max-width:min(90vw,420px);background:#f4f1eaf2;color:#141414;padding:10px 14px;border-radius:12px;font-size:14px;text-align:center;opacity:0;transition:opacity .3s;pointer-events:none}
.toast.on{opacity:1}
.fit{position:absolute;right:10px;bottom:96px;display:none;background:#0d0d10cc}
.zoomed .fit{display:block}
.hide .fit{bottom:16px}
.spin{position:absolute;left:50%;top:50%;width:38px;height:38px;margin:-19px;border:3px solid #ffffff33;border-top-color:#e8322f;border-radius:50%;animation:r .8s linear infinite;display:none}
.loading .spin{display:block}
@keyframes r{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.layer,.layer img{transition:none!important}}
</style>
<div class="ui" part="ui">
  <div class="stage"><div class="fade"><div class="layer"><img class="dim" alt=""><img class="main" alt=""></div></div></div>
  <div class="spin"></div>
  <div class="bar top">
    <button class="ic close" aria-label="Cerrar">${ICON_X}</button>
    <div class="lbl"></div>
    <button class="mode"></button>
    <button class="dir"></button>
  </div>
  <div class="bar bot">
    <button class="nav prev"></button>
    <button class="nav next"></button>
    <div class="prog"></div>
  </div>
  <button class="fit">Ajustar</button>
  <div class="toast" role="status"></div>
</div>`;
  const $ = s => root.querySelector(s);
  const ui = $('.ui'), stage = $('.stage'), fade = $('.fade'), layer = $('.layer');
  const imgMain = $('.main'), imgDim = $('.dim'), lbl = $('.lbl'), prog = $('.prog'), toastEl = $('.toast');
  document.documentElement.appendChild(host);

  let toastT = 0;
  function toast(msg, ms) {
    toastEl.textContent = msg;
    toastEl.classList.add('on');
    clearTimeout(toastT);
    toastT = setTimeout(() => toastEl.classList.remove('on'), ms || 2600);
  }

  if (!pages.length) {
    ui.style.background = 'transparent';
    ui.style.pointerEvents = 'none';
    root.querySelectorAll('.bar,.fit').forEach(e => e.remove());
    toast('No encontré páginas de manga en esta web', 3200);
    setTimeout(() => { host.remove(); delete window.__vinetas; }, 3600);
    return;
  }

  // Pantalla del móvil: fijar el viewport mientras el visor está abierto
  let vp = document.querySelector('meta[name=viewport]');
  const vpOld = vp ? vp.getAttribute('content') : null;
  if (!vp) { vp = document.createElement('meta'); vp.name = 'viewport'; (document.head || document.documentElement).appendChild(vp); }
  vp.setAttribute('content', 'width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover');
  const ovOld = document.documentElement.style.overflow;
  document.documentElement.style.overflow = 'hidden';

  const MAXFIT = 4;
  const EASE = '.4s cubic-bezier(.2,.75,.25,1)';
  let F = { s: 1, tx: 0, ty: 0 }, T = { s: 1, tx: 0, ty: 0 };
  let views = [], cur = { pi: 0, vi: 0 }, shownPage = -1, navTok = 0, warned = false;

  function area() {
    const W = stage.clientWidth, H = stage.clientHeight, ch = !ui.classList.contains('hide');
    const top = ch ? 60 : 8, bot = ch ? 86 : 8;
    return { x: 8, y: top, w: W - 16, h: H - top - bot };
  }

  function panelsOf(p) {
    if (cfg.mode !== 'panels' || !p.tree) return null;
    const A = p.w * p.h;
    const ps = flatten(p.tree, cfg.rtl).filter(r => (r[2] - r[0]) * (r[3] - r[1]) > A * 0.012);
    return ps.length ? ps : null;
  }

  function viewsOf(p) {
    const ps = panelsOf(p) || [[0, 0, p.w, p.h]];
    const a = area(), out = [];
    const pad = Math.round(Math.min(p.w, p.h) * 0.01);
    for (const q of ps) {
      const r = [Math.max(0, q[0] - pad), Math.max(0, q[1] - pad), Math.min(p.w, q[2] + pad), Math.min(p.h, q[3] + pad)];
      const rw = r[2] - r[0], rh = r[3] - r[1], sW = Math.min(a.w / rw, MAXFIT);
      if (rh * sW > a.h * 1.3) { // viñeta muy alta (webtoon): bajar por tramos
        const stepH = a.h / sW, adv = stepH * 0.85, n = Math.ceil((rh - stepH) / adv) + 1;
        for (let i = 0; i < n; i++) {
          const y = r[1] + Math.min(i * adv, rh - stepH);
          out.push({ r: [r[0], y, r[2], y + stepH], c: r });
        }
      } else out.push({ r, c: r });
    }
    return out;
  }

  const zoomed = () => T.s > F.s * 1.05;
  const clampS = s => Math.min(Math.max(s, F.s * 0.6), Math.max(F.s * 8, 3));
  function clampPan() {
    const p = pages[cur.pi], W = stage.clientWidth, H = stage.clientHeight;
    T.tx = Math.min(Math.max(T.tx, W / 2 - p.w * T.s), W / 2);
    T.ty = Math.min(Math.max(T.ty, H / 2 - p.h * T.s), H / 2);
  }
  function apply(anim) {
    layer.style.transition = anim ? 'transform ' + EASE : 'none';
    layer.style.transform = `translate3d(${T.tx}px,${T.ty}px,0) scale(${T.s})`;
    ui.classList.toggle('zoomed', zoomed());
  }
  function fitTo(v) {
    const a = area(), vw = v[2] - v[0], vh = v[3] - v[1];
    const s = Math.min(a.w / vw, a.h / vh, MAXFIT);
    F = { s, tx: a.x + (a.w - vw * s) / 2 - v[0] * s, ty: a.y + (a.h - vh * s) / 2 - v[1] * s };
  }
  function toFit() { T = { ...F }; apply(true); }

  function label() {
    const n = pages.length, p = pages[cur.pi];
    const per = panelsOf(p) ? ` · viñeta ${cur.vi + 1}/${views.length}` : (views.length > 1 ? ` · ${cur.vi + 1}/${views.length}` : '');
    lbl.textContent = `Pág ${cur.pi + 1}/${n}${per}`;
    prog.style.width = ((cur.pi + (cur.vi + 1) / views.length) / n * 100) + '%';
  }

  function showView(anim) {
    const v = views[cur.vi], p = pages[cur.pi];
    fitTo(v.r);
    T = { ...F };
    imgMain.style.transition = anim ? 'clip-path ' + EASE : 'none';
    imgMain.style.clipPath = `inset(${v.c[1]}px ${p.w - v.c[2]}px ${p.h - v.c[3]}px ${v.c[0]}px)`;
    apply(anim);
    label();
  }

  function ensure(p) {
    if (!p) return Promise.resolve();
    return p.ready || (p.ready = (async () => {
      let disp = null, px = null;
      const el = p.el;
      if (el && el.complete && el.naturalWidth && (el.currentSrc || el.src) === p.url) {
        try { px = readPixels(el); disp = el; } catch (e) { /* imagen de otro dominio */ }
      }
      if (!px) {
        try { disp = await loadImg(p.url, true); px = readPixels(disp); p.cors = true; } catch (e) { disp = null; }
      }
      if (!disp) disp = await loadImg(p.url, false);
      p.w = disp.naturalWidth; p.h = disp.naturalHeight;
      if (px) { try { p.tree = detect(px); } catch (e) { /* sin viñetas */ } }
    })().catch(() => { p.err = true; p.w = p.w || 800; p.h = p.h || 1200; }));
  }

  async function setPage(p) {
    fade.style.opacity = '0';
    layer.style.width = p.w + 'px';
    layer.style.height = p.h + 'px';
    for (const im of [imgMain, imgDim]) {
      if (p.cors) im.crossOrigin = 'anonymous'; else im.removeAttribute('crossorigin');
      im.src = p.url;
    }
    try { await imgMain.decode(); } catch (e) { /* se pinta igual */ }
  }

  function go(pi, vi) {
    return go2(pi, vi).catch(e => { ui.classList.remove('loading'); toast('Error: ' + (e && e.message || e), 6000); });
  }
  async function go2(pi, vi) {
    const tok = ++navTok, p = pages[pi];
    let anim = true;
    if (pi !== shownPage) {
      ui.classList.add('loading');
      await ensure(p);
      if (tok !== navTok) return;
      await setPage(p);
      if (tok !== navTok) return;
      ui.classList.remove('loading');
      shownPage = pi;
      anim = false;
      if (p.err) toast('No pude cargar la página ' + (pi + 1));
      else if (!p.tree && cfg.mode === 'panels' && !warned) {
        warned = true;
        toast('Este sitio no deja analizar sus imágenes: verás la página completa. Pellizca para hacer zoom.', 5000);
      }
    }
    cur.pi = pi;
    views = viewsOf(p);
    cur.vi = vi < 0 ? views.length - 1 : Math.min(vi, views.length - 1);
    showView(anim);
    requestAnimationFrame(() => { fade.style.opacity = '1'; });
    ensure(pages[pi + 1]);
  }

  function next() {
    if (navTok && ui.classList.contains('loading')) return;
    if (cur.vi < views.length - 1) { cur.vi++; showView(true); }
    else if (cur.pi < pages.length - 1) go(cur.pi + 1, 0);
    else toast('Fin del capítulo');
  }
  function prev() {
    if (navTok && ui.classList.contains('loading')) return;
    if (cur.vi > 0) { cur.vi--; showView(true); }
    else if (cur.pi > 0) go(cur.pi - 1, -1);
    else toast('Estás en la primera viñeta');
  }
  function relayout(keep) {
    if (shownPage < 0) return;
    views = viewsOf(pages[cur.pi]);
    cur.vi = keep ? Math.min(cur.vi, views.length - 1) : 0;
    showView(true);
  }

  /* ---------- Botones ---------- */
  function syncButtons() {
    ui.classList.toggle('rtl', cfg.rtl);
    $('.mode').textContent = cfg.mode === 'panels' ? 'Viñetas' : 'Página';
    $('.dir').textContent = cfg.rtl ? 'Manga' : 'Cómic';
    $('.prev').textContent = cfg.rtl ? 'Anterior ›' : '‹ Anterior';
    $('.next').textContent = cfg.rtl ? '‹ Siguiente' : 'Siguiente ›';
  }
  $('.close').onclick = () => close();
  $('.prev').onclick = prev;
  $('.next').onclick = next;
  $('.fit').onclick = toFit;
  $('.mode').onclick = () => {
    cfg.mode = cfg.mode === 'panels' ? 'page' : 'panels';
    saveCfg(); syncButtons(); relayout(false);
    toast(cfg.mode === 'panels' ? 'Modo viñeta a viñeta' : 'Modo página completa');
  };
  $('.dir').onclick = () => {
    cfg.rtl = !cfg.rtl;
    saveCfg(); syncButtons(); relayout(false);
    toast(cfg.rtl ? 'Manga: de derecha a izquierda' : 'Cómic: de izquierda a derecha');
  };

  /* ---------- Gestos: toque, deslizar, pellizcar, doble toque ---------- */
  const ptrs = new Map();
  let g = null, multi = false, lastTap = 0, lastXY = [0, 0], tapTimer = 0;

  function begin() {
    const pts = [...ptrs.values()];
    g = { n: pts.length, t0: performance.now(), s: T.s, tx: T.tx, ty: T.ty, moved: false };
    if (pts.length === 1) { g.x0 = pts[0].x; g.y0 = pts[0].y; }
    else {
      const [a, b] = pts;
      g.d0 = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      g.mx = (a.x + b.x) / 2; g.my = (a.y + b.y) / 2;
    }
    apply(false);
  }
  stage.addEventListener('pointerdown', e => {
    try { stage.setPointerCapture(e.pointerId); } catch (err) { /* nada */ }
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size > 1) multi = true;
    begin();
  });
  stage.addEventListener('pointermove', e => {
    if (!ptrs.has(e.pointerId) || !g) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...ptrs.values()];
    if (pts.length >= 2 && g.n >= 2) {
      const [a, b] = pts;
      const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const s = clampS(g.s * d / g.d0);
      const ix = (g.mx - g.tx) / g.s, iy = (g.my - g.ty) / g.s;
      T = { s, tx: mx - ix * s, ty: my - iy * s };
      g.moved = true;
      apply(false);
    } else if (pts.length === 1 && g.n === 1) {
      const dx = pts[0].x - g.x0, dy = pts[0].y - g.y0;
      if (Math.hypot(dx, dy) > 10) g.moved = true;
      if (zoomed() || multi) { T.tx = g.tx + dx; T.ty = g.ty + dy; clampPan(); apply(false); }
      else if (g.moved) { T.tx = g.tx + dx * 0.35; apply(false); }
    }
  });
  function up(e) {
    if (!ptrs.has(e.pointerId) || !g) return;
    const p = ptrs.get(e.pointerId);
    ptrs.delete(e.pointerId);
    if (ptrs.size) { begin(); return; }
    const dt = performance.now() - g.t0, dx = p.x - g.x0, dy = p.y - g.y0, wasMulti = multi;
    multi = false;
    if (wasMulti) { if (T.s < F.s * 1.03) toFit(); return; }
    if (!g.moved && dt < 350) { tap(p.x, p.y); return; }
    if (!zoomed()) {
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        const forward = cfg.rtl ? dx > 0 : dx < 0;
        if (forward) next(); else prev();
      } else toFit();
    }
  }
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', up);

  function zoomAt(x, y, f, anim) {
    const s = clampS(T.s * f), ix = (x - T.tx) / T.s, iy = (y - T.ty) / T.s;
    T = { s, tx: x - ix * s, ty: y - iy * s };
    clampPan();
    apply(anim);
  }
  function tap(x, y) {
    const now = performance.now();
    if (now - lastTap < 300 && Math.hypot(x - lastXY[0], y - lastXY[1]) < 40) {
      clearTimeout(tapTimer);
      lastTap = 0;
      if (zoomed()) toFit(); else zoomAt(x, y, 2.5, true);
      return;
    }
    lastTap = now;
    lastXY = [x, y];
    tapTimer = setTimeout(() => {
      const z = x / stage.clientWidth;
      if (z < 0.3) { if (cfg.rtl) next(); else prev(); }
      else if (z > 0.7) { if (cfg.rtl) prev(); else next(); }
      else { ui.classList.toggle('hide'); relayout(true); }
    }, 260);
  }

  stage.addEventListener('wheel', e => {
    e.preventDefault();
    zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0025), false);
    if (T.s < F.s) toFit();
  }, { passive: false });

  function onKey(e) {
    const k = e.key;
    if (k === 'Escape') close();
    else if (k === ' ' || k === 'PageDown') next();
    else if (k === 'PageUp') prev();
    else if (k === 'ArrowRight') { if (cfg.rtl) prev(); else next(); }
    else if (k === 'ArrowLeft') { if (cfg.rtl) next(); else prev(); }
    else if (k === '+' || k === '=') zoomAt(stage.clientWidth / 2, stage.clientHeight / 2, 1.4, true);
    else if (k === '-') toFit();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
  const onResize = () => relayout(true);

  /* ---------- Abrir y cerrar ---------- */
  let pushed = false;
  try { history.pushState({ vinetas: 1 }, ''); pushed = true; } catch (e) { /* marco sin historial */ }
  const onPop = () => { pushed = false; close(); };
  addEventListener('popstate', onPop);
  addEventListener('keydown', onKey, true);
  addEventListener('resize', onResize);

  function close() {
    removeEventListener('popstate', onPop);
    removeEventListener('keydown', onKey, true);
    removeEventListener('resize', onResize);
    host.remove();
    if (vpOld === null) vp.remove(); else vp.setAttribute('content', vpOld);
    document.documentElement.style.overflow = ovOld;
    if (pushed) { pushed = false; try { history.back(); } catch (e) { /* nada */ } }
    const el = pages[cur.pi] && pages[cur.pi].el;
    if (el && el.scrollIntoView) setTimeout(() => el.scrollIntoView({ block: 'start' }), 60);
    delete window.__vinetas;
  }

  // Empezar por la página que el usuario está mirando
  let start = 0;
  for (let i = 0; i < pages.length; i++) {
    const r = pages[i].el.getBoundingClientRect();
    if (r.height && r.bottom > innerHeight * 0.3) { start = i; break; }
  }
  syncButtons();
  go(start, 0);
  toast(cfg.rtl ? 'Toca el lado izquierdo para avanzar · pellizca o toca dos veces para zoom'
                : 'Toca el lado derecho para avanzar · pellizca o toca dos veces para zoom', 3800);
  }
})();
