/* Minimal 360° viewer for the Rabdan Edition tour. No dependencies.
   Draws an equirectangular picture on a full-screen triangle; drag to look, wheel or pinch to zoom,
   and cross-dissolves between two pictures while the camera keeps moving (used for walking between rooms). */
(() => {
  'use strict';
  const VS = `attribute vec2 p; varying vec2 v; void main(){ v = p; gl_Position = vec4(p, 0.0, 1.0); }`;
  const FS = `precision highp float;
    varying vec2 v; uniform sampler2D A, B; uniform float mixv, yawA, yawB, pitch, tanH, tanHB, aspect, hasB, mirror;
    const float PI = 3.141592653589793;
    vec3 look(float yaw, float th){
      // looking up/down shifts the picture instead of tilting the camera (architectural two-point view):
      // walls, doors and wardrobe joints stay truly vertical, like the designer's renders, instead of fanning out
      vec3 d = normalize(vec3(v.x * th * aspect, v.y * th + tan(pitch), -1.0));
      float cy = cos(yaw), sy = sin(yaw);
      return vec3(d.x * cy - d.z * sy, d.y, d.x * sy + d.z * cy);
    }
    vec4 pick(sampler2D t, float yaw, float th){
      vec3 d = look(yaw, th);
      vec2 uv = vec2(atan(d.x, -d.z) / (2.0 * PI) + 0.5, acos(clamp(d.y, -1.0, 1.0)) / PI);
      if (mirror > 0.5) uv.x = 1.0 - uv.x;                              // a mirror-image home: the same rooms, left and right swapped
      return texture2D(t, uv);
    }
    void main(){
      vec4 a = pick(A, yawA, tanH);
      gl_FragColor = hasB > 0.5 ? mix(a, pick(B, yawB, tanHB), mixv) : a;   // each picture has its own lens while they cross
    }`;
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const ease = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

  class Pano {
    constructor(canvas, opts = {}) {
      this.c = canvas;
      const gl = this.gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'high-performance' });
      if (!gl) throw new Error('WebGL is not available');
      const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
      const pr = this.pr = gl.createProgram();
      gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr); gl.useProgram(pr);
      const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      this.u = {}; ['A', 'B', 'mixv', 'yawA', 'yawB', 'pitch', 'tanH', 'tanHB', 'aspect', 'hasB', 'mirror'].forEach(n => this.u[n] = gl.getUniformLocation(pr, n));
      this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      this.texA = null; this.texB = null; this.mix = 0;
      this.yaw = 0; this.pitch = 0; this.fov = opts.fov || 60;            // vertical field of view, degrees (was 78: too wide, it stretched and bent the rooms)
      this.yawB = 0; this.fovB = this.fov; this.minFov = 42; this.maxFov = 62;
      this.tyaw = 0; this.tpitch = 0; this.tfov = this.fov;              // where the hand asks to look; the view eases towards it
      this.vy = 0; this.vp = 0; this.drift = 0; this.idle = 0; this.running = false; this.onframe = null;
      this.held = 0; this.last = 0; this.pause = false;
      // 28 Nov: textures of the next rooms, uploaded ahead in small strips while nothing moves (url -> texture), so a walk starts at once
      this.gpu = new Map(); this.gpuMax = opts.gpuMax != null ? opts.gpuMax : 2; this.priming = null;
      this._bind();
    }
    _tex(img) {
      const gl = this.gl, t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      let src = img;
      if (img.width > this.maxTex) {                                    // older phones: scale the picture down to what the GPU takes
        const k = this.maxTex / img.width, cv = document.createElement('canvas');
        cv.width = this.maxTex; cv.height = Math.round(img.height * k); cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height); src = cv;
      }
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);   // 30 Nov: RGBA = the decoded picture's own layout, no repacking on the CPU (RGB cost ~100 ms per strip)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    }
    /** load and decode a picture off the main thread; the last few stay ready so the next room opens without a pause */
    static load(url) {
      const C = Pano.cache; let pr = C.get(url);
      if (pr) { C.delete(url); C.set(url, pr); return pr; }
      pr = new Promise((res, rej) => { const i = new Image(); i.decoding = 'async'; i.onerror = () => { C.delete(url); rej(new Error('picture not loaded: ' + url)); };
        i.onload = () => (i.decode ? i.decode().catch(() => {}) : Promise.resolve()).then(() => res(i)); i.src = url; });
      C.set(url, pr); while (C.size > 6) C.delete(C.keys().next().value);      // a room plus all its doors
      return pr;
    }
    /** the texture for a picture: the one uploaded ahead if there is one (it leaves the cache), otherwise upload it now */
    _take(url, img) {
      if (this.priming && this.priming.url === url) { this.priming.abort = true; }
      const t = this.gpu.get(url); if (t) { this.gpu.delete(url); return t; }
      return this._tex(img);
    }
    /** 30 Nov: the same, but a picture that was not uploaded ahead is decoded off the main thread first (createImageBitmap),
        so the upload no longer stalls the page for ~120 ms on every room change */
    async _takeA(url, img) {
      if (this.priming && this.priming.url === url) { this.priming.abort = true; }
      const t = this.gpu.get(url); if (t) { this.gpu.delete(url); return t; }
      const w = img.naturalWidth || img.width;
      if (typeof createImageBitmap === 'function' && w <= this.maxTex) {
        try { const bm = await createImageBitmap(img); const gl = this.gl, tx = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tx);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bm); bm.close && bm.close();
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          return tx; } catch (e) {}
      }
      return this._tex(img);
    }
    /** upload a picture ahead of time, a strip per frame (createImageBitmap crops off the main thread), so nothing stutters */
    async prime(url) {
      if (!url || this.gpu.has(url) || (this.priming && this.priming.url === url) || !this.gpuMax || typeof createImageBitmap !== 'function') return;
      const job = { url, abort: false }; if (this.priming) this.priming.abort = true; this.priming = job;
      const gl = this.gl; let t = null;
      try {
        const img = await Pano.load(url); if (job.abort) return;
        const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height; if (w > this.maxTex) return;
        t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        ['TEXTURE_MIN_FILTER', 'TEXTURE_MAG_FILTER'].forEach(k => gl.texParameteri(gl.TEXTURE_2D, gl[k], gl.LINEAR));
        ['TEXTURE_WRAP_S', 'TEXTURE_WRAP_T'].forEach(k => gl.texParameteri(gl.TEXTURE_2D, gl[k], gl.CLAMP_TO_EDGE));
        const sh = Math.max(32, Math.floor(450000 / w));                 // 30 Nov: smaller strips, each well inside one frame
        // 30 Nov: decode ONCE (off the main thread) and cut the strips from that bitmap; cropping the <img> itself
        // re-decoded the whole 5760 px picture for every strip (~110 ms each: the site felt heavy on every move)
        const full = await createImageBitmap(img); if (job.abort) { full.close && full.close(); gl.deleteTexture(t); return; }
        try {
        for (let y = 0; y < h; y += sh) {
          const bm = await createImageBitmap(full, 0, y, w, Math.min(sh, h - y));
          await new Promise(r => requestAnimationFrame(r));
          if (job.abort) { bm.close && bm.close(); gl.deleteTexture(t); return; }
          gl.bindTexture(gl.TEXTURE_2D, t); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, gl.RGBA, gl.UNSIGNED_BYTE, bm); bm.close && bm.close();
        }
        } finally { full.close && full.close(); }
        this.gpu.set(url, t);
        while (this.gpu.size > this.gpuMax) { const k = this.gpu.keys().next().value; gl.deleteTexture(this.gpu.get(k)); this.gpu.delete(k); }
      } catch (e) { if (typeof t !== 'undefined' && t && !this.gpu.has(url)) try { gl.deleteTexture(t); } catch (err) {} /* priming is only a help */ }
      finally { if (this.priming === job) this.priming = null; }
    }
    /** keep only these pictures uploaded ahead (the rooms you can reach next) */
    keep(urls) { for (const [k, t] of this.gpu) if (!urls.includes(k)) { this.gl.deleteTexture(t); this.gpu.delete(k); } }
    setFov(v) { this.fov = this.tfov = v; }
    /** turn by some degrees (keyboard) */
    turn(yawDeg, pitchDeg = 0) { this.tyaw += yawDeg * Math.PI / 180; this.tpitch = clamp(this.tpitch + pitchDeg * Math.PI / 180, -0.22, 0.22); this.idle = 0; this.vy = this.vp = 0; }

    /** show a picture at once, looking towards yaw (degrees) */
    async show(url, yaw = 0, pitch = 0) {
      const img = await Pano.load(url);
      const tex = await this._takeA(url, img);
      if (this.texA) this.gl.deleteTexture(this.texA);
      this.texA = tex; this.yaw = this.tyaw = yaw * Math.PI / 180; this.pitch = this.tpitch = pitch * Math.PI / 180; this.mix = 0;
      this.vy = this.vp = 0; this.idle = 0; this.tfov = this.fov;
      if (this.texB) { this.gl.deleteTexture(this.texB); this.texB = null; }
      this.start();
    }
    /** walk to another picture: turn towards `via` (deg, in the current room), push in, dissolve, arrive looking `yaw` (deg, in the next room).
        One direction only: room A keeps pushing in for the whole move while room B arrives slightly wide and pushes in to rest,
        so both pictures travel forward through the dissolve (no pull-back at the end). */
    async walk(url, { via = null, yaw = 0, pitch = 0, ms = 1300, home = null, mid = null } = {}) {
      const img = await Pano.load(url);
      if (this.texB) { this.gl.deleteTexture(this.texB); this.texB = null; }   // nothing half-gone is drawn while the next one decodes
      this.texB = await this._takeA(url, img);
      const y0 = this.yaw, p0 = this.pitch, f0 = this.fov, fh = home || f0;
      let y1 = via === null ? y0 : via * Math.PI / 180;
      y1 = y0 + Math.atan2(Math.sin(y1 - y0), Math.cos(y1 - y0));       // shortest turn
      const turn = Math.abs(y1 - y0), arrive = yaw * Math.PI / 180, pt = pitch * Math.PI / 180;
      const tt = via === null ? 0 : clamp(0.25 + turn / Math.PI * 0.3, 0.25, 0.55);   // share of the move spent turning (a big turn takes longer)
      this.vy = this.vp = 0; this.busy = true; this.fovB = fh + 12;
      await this._tween(ms + 300 * Math.min(1, turn / Math.PI), t => {     // a door behind you adds up to 0.3 s for the turn
        this.yaw = y0 + (y1 - y0) * (tt ? ease(Math.min(1, t / tt)) : 1);
        this.pitch = p0 + (pt - p0) * ease(Math.min(1, t / 0.6));   // eases to the next room's own start pitch
        this.fov = f0 - 26 * Math.pow(t, 1.6);                           // A: a steady push towards the door
        const m = clamp((t - Math.max(0.3, tt * 0.8)) / 0.45, 0, 1);
        this.mix = m * m * (3 - 2 * m); if (mid && this.mix > 0.35) { mid(); mid = null; }   // 30 Nov: the room's words arrive with it
        this.fovB = fh + 12 * (1 - ease(clamp((t - 0.25) / 0.75, 0, 1)));   // B: from a little wide to the home lens
        this.yawB = arrive;
      });
      if (mid) mid();
      this.gl.deleteTexture(this.texA); this.texA = this.texB; this.texB = null;
      this.yaw = this.tyaw = arrive; this.pitch = this.tpitch = pt; this.mix = 0; this.fov = this.tfov = this.fovB = fh; this.idle = 0; this.busy = false;
    }
    /** 28 Nov: two rooms with no door between them. No cream flash: the camera keeps easing forward while the next room
        dissolves in through it, slightly wide, and settles on its own lens (the same shader as the walk, without the turn) */
    async dissolve(url, { yaw = 0, pitch = 0, ms = 1050, home = null, mid = null } = {}) {
      const img = await Pano.load(url);
      if (this.texB) { this.gl.deleteTexture(this.texB); this.texB = null; }   // nothing half-gone is drawn while the next one decodes
      this.texB = await this._takeA(url, img);
      const f0 = this.fov, fh = home || f0, arrive = yaw * Math.PI / 180, pt = pitch * Math.PI / 180, y0 = this.yaw, p0 = this.pitch, drift = (this.tyaw - this.yaw);
      this.vy = this.vp = 0; this.busy = true; this.fovB = fh + 8; this.yawB = arrive;
      await this._tween(ms, t => {
        this.fov = f0 - 9 * ease(t);                                      // A: a short, soft push
        this.yaw = y0 + drift * t; this.pitch = p0 + (pt - p0) * ease(t);
        const m = clamp((t - 0.12) / 0.66, 0, 1); this.mix = m * m * (3 - 2 * m); if (mid && this.mix > 0.35) { mid(); mid = null; }
        this.fovB = fh + 8 * (1 - ease(clamp((t - 0.1) / 0.9, 0, 1)));   // B: arrives a little wide and settles
        this.yawB = arrive;
      });
      if (mid) mid();
      this.gl.deleteTexture(this.texA); this.texA = this.texB; this.texB = null;
      this.yaw = this.tyaw = arrive; this.pitch = this.tpitch = pt; this.mix = 0; this.fov = this.tfov = this.fovB = fh; this.idle = 0; this.busy = false;
    }
    /** animate the field of view (used when arriving from the tower and when leaving) */
    zoom(from, to, ms) { return this._tween(ms, t => { this.fov = this.tfov = from + (to - from) * ease(t); }); }
    _tween(ms, fn) {
      return new Promise(res => { const t0 = performance.now();
        const step = now => { const t = clamp((now - t0) / ms, 0, 1); fn(t); t < 1 ? requestAnimationFrame(step) : res(); };
        requestAnimationFrame(step); });
    }
    /** screen position (0..1) of a direction given in degrees, or null when it is behind the camera */
    project(yawDeg, pitchDeg) {
      const y = yawDeg * Math.PI / 180 - this.yaw, p = pitchDeg * Math.PI / 180;
      const d = [Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p)];
      if (d[2] > -0.05) return null;
      const th = Math.tan(this.fov * Math.PI / 360), as = this.c.width / this.c.height;
      return [0.5 + (d[0] / -d[2]) / (th * as) / 2, 0.5 - (d[1] / -d[2] - Math.tan(this.pitch)) / th / 2];   // same shifted view as the shader
    }
    /** the inverse of project(): a screen position (0..1) -> [yawDeg, pitchDeg]; used by the ?edit=1 calibration mode */
    unproject(px, py) {
      const th = Math.tan(this.fov * Math.PI / 360), as = this.c.width / this.c.height;
      const x = (px * 2 - 1) * th * as, y = (1 - py * 2) * th + Math.tan(this.pitch);
      const w = (a => ((a + 540) % 360) - 180)((this.yaw + Math.atan2(x, 1)) * 180 / Math.PI);
      return [w, Math.atan2(y, Math.hypot(x, 1)) * 180 / Math.PI];
    }
    _bind() {
      const c = this.c; let last = null, pinch = 0, lastT = 0; const pts = new Map();
      c.addEventListener('pointerdown', e => { try { c.setPointerCapture(e.pointerId); } catch {} pts.set(e.pointerId, e); last = e; lastT = performance.now();
        this.vy = this.vp = 0; this.idle = 0; this.held = pts.size; });
      c.addEventListener('pointermove', e => {
        if (!pts.has(e.pointerId) || this.busy) return;
        pts.set(e.pointerId, e);
        if (pts.size === 2) {
          const [a, b] = [...pts.values()], d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
          if (pinch) this.tfov = clamp(this.tfov * pinch / d, this.minFov, this.maxFov);
          pinch = d; return;
        }
        const now = performance.now(), dtm = Math.max(8, now - lastT) / 1000;
        const k = (this.fov * Math.PI / 180) / c.clientHeight;
        const dx = (e.clientX - last.clientX) * k, dy = (e.clientY - last.clientY) * k;
        this.tyaw -= dx; this.tpitch = clamp(this.tpitch + dy, -0.22, 0.22);
        this.vy = clamp(this.vy * 0.6 - (dx / dtm) * 0.4, -1.0, 1.0); this.vp = clamp(this.vp * 0.6 + (dy / dtm) * 0.4, -0.5, 0.5);   // a gentle glide, never a spin
        last = e; lastT = now; this.idle = 0;
      });
      const up = e => { pts.delete(e.pointerId); pinch = 0; this.held = pts.size; if (pts.size === 1) { last = [...pts.values()][0]; }
        if (performance.now() - lastT > 90) this.vy = this.vp = 0; };
      c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
      c.addEventListener('wheel', e => { e.preventDefault(); this.tfov = clamp(this.tfov + e.deltaY * 0.035, this.minFov, this.maxFov); this.idle = 0; }, { passive: false });
    }
    resize() {
      const r = Math.min(window.devicePixelRatio || 1, 2), w = Math.round(this.c.clientWidth * r), h = Math.round(this.c.clientHeight * r);
      if (this.c.width !== w || this.c.height !== h) { this.c.width = w; this.c.height = h; this.gl.viewport(0, 0, w, h); }
    }
    start() { if (this.running) return; this.running = true; this.last = 0; const loop = now => { if (!this.running) return; this.frame(now); requestAnimationFrame(loop); }; requestAnimationFrame(loop); }
    stop() { this.running = false; }
    frame(now = performance.now()) {
      const gl = this.gl; if (!this.texA) return;
      this.resize();
      const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 1 / 60; this.last = now;
      if (!this.busy) {
        if (!this.held) {                                                // glide after a drag, then a very slow drift when left alone
          this.tyaw += this.vy * dt; this.tpitch = clamp(this.tpitch + this.vp * dt, -0.22, 0.22);
          const f = Math.exp(-dt / 0.32); this.vy *= f; this.vp *= f;
          this.idle += dt; if (this.pause) this.idle = Math.min(this.idle, 4); if (this.idle > 4 && this.drift) this.tyaw += this.drift * dt * Math.min(1, (this.idle - 4) / 2);
        }
        const k = 1 - Math.exp(-dt / 0.085), kf = 1 - Math.exp(-dt / 0.14);   // the view follows the hand with a soft, short lag
        this.yaw += (this.tyaw - this.yaw) * k; this.pitch += (this.tpitch - this.pitch) * k; this.fov += (this.tfov - this.fov) * kf;
      }
      gl.useProgram(this.pr);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.texA); gl.uniform1i(this.u.A, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.texB || this.texA); gl.uniform1i(this.u.B, 1);
      gl.uniform1f(this.u.mirror, this.mirror ? 1 : 0); gl.uniform1f(this.u.hasB, this.texB ? 1 : 0); gl.uniform1f(this.u.mixv, this.mix);
      gl.uniform1f(this.u.yawA, this.yaw); gl.uniform1f(this.u.yawB, this.yawB); gl.uniform1f(this.u.pitch, this.pitch);
      gl.uniform1f(this.u.tanH, Math.tan(this.fov * Math.PI / 360)); gl.uniform1f(this.u.tanHB, Math.tan((this.texB ? this.fovB : this.fov) * Math.PI / 360));
      gl.uniform1f(this.u.aspect, this.c.width / this.c.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (this.onframe) this.onframe();
    }
  }
  Pano.cache = new Map();
  window.RabdanPano = Pano;
})();
