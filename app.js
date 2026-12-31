// The page: the player's disk, the emulator, the picture, the controls and the menu.
"use strict";
const App = (() => {
  // Some private modes throw on any storage access. Treat that as "no storage" so the game still runs.
  for (const k of ["localStorage", "indexedDB"]) { let ok = false; try { ok = !!window[k]; } catch {} if (!ok) try { Object.defineProperty(window, k, { value: undefined, configurable: true }); } catch {} }
  const $ = (id) => document.getElementById(id);
  const app = { emu: null, ready: false, paused: false, stats: { drawn: 0, redraws: 0, moved: 0 } };
  const setting = (k, v) => { try { if (v === undefined) return localStorage.getItem("speedball2-" + k); localStorage.setItem("speedball2-" + k, v); } catch {} return null; };

  // ---- what is kept on this device
  const db = () => new Promise((yes, no) => { const r = indexedDB.open("speedball2", 1); r.onupgradeneeded = () => r.result.createObjectStore("f"); r.onsuccess = () => yes(r.result); r.onerror = () => no(r.error); });
  const store = async (mode, f) => { const d = await db(); return new Promise((yes, no) => { const t = d.transaction("f", mode), q = f(t.objectStore("f")); t.oncomplete = () => yes(q && q.result); t.onerror = t.onabort = () => no(t.error); }); };
  const keep = (k, v) => store("readwrite", (s) => s.put(v, k));
  const kept = (k) => store("readonly", (s) => s.get(k)).catch(() => null);
  const drop = (k) => store("readwrite", (s) => s.delete(k)).catch(() => {});
  let disk = null, place = null;

  // ---- the three looks
  const LOOKS = ["classic", "hd", "enhanced"], NAMES = { classic: "Classic", hd: "HD", enhanced: "Enhanced" };
  const NOTES = {
    classic: "The Amiga’s own pixels, colours and 25 frames a second.",
    hd: "Smooth edges at four times the detail, original colours, up to 60 frames a second.",
    enhanced: "HD with richer colours, floodlights, shadows and glow, up to 60 frames a second.",
  };
  let look = LOOKS.includes(setting("look")) ? setting("look") : "enhanced";
  let smooth = setting("motion") !== "off", fill = setting("fill") === "on", sound = setting("sound") !== "off";
  const REACH = [18, 24, 34], STEER = ["quick", "normal", "steady"];
  let steer = REACH[setting("steer") ?? 1] ? +(setting("steer") ?? 1) : 1;
  const ASSIST = ["off", "steer", "run"], HELP = { off: "off", steer: "steer", run: "steer and run" };
  let assist = ASSIST.includes(setting("assist")) ? setting("assist") : "run";
  let energy = setting("energy") === "on", money = setting("money") === "on";
  function labels() {
    for (const b of document.querySelectorAll("[data-look]")) b.setAttribute("aria-pressed", b.dataset.look === look);
    for (const p of document.querySelectorAll(".lookNote")) p.textContent = NOTES[look];
    $("look").textContent = NAMES[look];
    $("motion").textContent = "Smooth motion: " + (look === "classic" ? "not in Classic" : smooth ? "on" : "off");
    $("motion").disabled = look === "classic";
    $("fill").textContent = "Picture: " + (fill ? "stretched to fill" : "true shape");
    $("steering").textContent = "Steering: " + STEER[steer];
    $("assist").textContent = "Ball help: " + HELP[assist];
    $("energy").textContent = "Energy: " + (energy ? "unlimited" : "normal");
    $("money").textContent = "Money: " + (money ? "unlimited" : "normal");
    $("sound").textContent = "Sound: " + (sound ? "on" : "off");
  }
  function setLook(l) { look = l; setting("look", l); lighter = false; pace.done = false; pace.ticks = pace.trial = 0; motion.lost(); dirty = true; labels(); show(performance.now()); }

  // ---- the Amiga's memory, inside the emulator's
  const heap = () => (app.emu.gameManager.Module || app.emu.Module).HEAPU8;
  let base = -1, looked = 0;
  const read = (a) => heap()[base + a];
  // The game's code for losing energy ($10634) and for drawing a match ($11e0c).
  const CODE = [[0x10638, [0x6a, 0, 0, 6, 0x42, 0x2d, 0, 0x45]], [0x11e0c, [0x48, 0xe7, 0x1f, 0x1e, 0x61, 0, 1, 0xe8]]];
  const here = (h, b) => CODE.every(([a, v]) => v.every((x, i) => h[b + a + i] === x));
  function locate(now) {
    const h = heap();
    if (base >= 0) return here(h, base);
    if (now - looked < 700) return false;
    looked = now;
    const words = new Int32Array(h.buffer, 0, h.length >> 2);
    for (let i = words.indexOf(0x0600006a); i >= 0; i = words.indexOf(0x0600006a, i + 1)) {
      const b = i * 4 - 0x10638;
      // The disk's copy of the code has nothing where the running game keeps its screens.
      if (b >= 0 && here(h, b) && h[b + 0x16b20] === 0 && (h[b + 0x16b21] | h[b + 0x16b22] | h[b + 0x16b23]) && h[b + 0x16b21] < 8) { base = b; app.base = b; return true; }
    }
    return false;
  }
  // [address, the game's bytes, ours, when]: losing energy is skipped; prices aren't taken off.
  const CHANGES = [[0x10634, [0x97, 0x2d], [0x60, 0x0a], () => energy], [0xb09e, [0x91, 0x78], [0x4a, 0x78], () => money], [0xb380, [0x97, 0x78], [0x4a, 0x78], () => money]];
  function change() {
    const h = heap();
    for (const [a, was, ours, when] of CHANGES) {
      const at = base + a, is = (v) => h[at] === v[0] && h[at + 1] === v[1], want = when() ? ours : was;
      if (!is(want) && (is(was) || is(ours))) { h[at] = want[0]; h[at + 1] = want[1]; }
    }
  }

  // ---- the picture
  const { W, H } = Motion, LEFT = 20, TOP = 18, FW = 360, FH = 288;      // the game's 320 x 200, inside the Amiga's screen
  let canvas = $("screen"), dirty = true, lighter = false;
  const gpu = Screen.create(canvas, true, () => { dirty = true; });
  if (!gpu) { const plain = canvas.cloneNode(); canvas.replaceWith(plain); canvas = plain; }
  const paint = gpu ? null : canvas.getContext("2d", { alpha: false });
  const motion = Motion.create(read), help = Help.create(read);
  const raw = new Uint8Array(W * H * 4), rows = new Uint32Array(raw.buffer), picture = new Uint32Array(W * H);
  let gl = null, seen = -1, period = 2, last = 0, began = 0, moving = false;
  function grab() {
    const bound = gl.getParameter(gl.FRAMEBUFFER_BINDING), pack = gl.getParameter(gl.PACK_ALIGNMENT);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 4);
    gl.readPixels(LEFT, FH - TOP - H, W, H, gl.RGBA, gl.UNSIGNED_BYTE, raw);
    gl.bindFramebuffer(gl.FRAMEBUFFER, bound);
    gl.pixelStorei(gl.PACK_ALIGNMENT, pack);
    for (let y = 0; y < H; ++y) picture.set(rows.subarray((H - 1 - y) * W, (H - y) * W), y * W);
    if (!gpu) for (let i = 0; i < W * H; ++i) picture[i] |= 0xff000000;
    dirty = true;
  }
  // After each step of the emulator, however many there are to one picture of the phone's.
  function step(now) {
    if (!app.ready) return;
    const n = app.emu.gameManager.getFrameNum();
    if (n === seen) return;
    const skipped = n - seen;
    seen = n;
    if (!(n % 8)) { if (locate(now)) change(); }
    if (!(n & 1) && base >= 0) help.watch(BITS.indexOf(sent[0] & 15));
    if (look === "classic" || !smooth || base < 0) { moving = false; return grab(); }
    if (skipped > 2 || skipped < 0) motion.lost();
    if (motion.frame()) {
      grab();
      ++app.stats.redraws;
      moving = motion.take(picture);
      if (moving) {
        if (n - last < 7) period += (n - last - period) * 0.2;
        // The redraw may come a little early or late: keep the pace even.
        const due = began + (n - last) * 20;
        began = Math.abs(now - due) < 12 ? due + (now - due) * 0.2 : now;
      }
      last = n;
    } else if (!motion.active()) { moving = false; grab(); }
  }
  let shown = -1;
  function show(now) {
    if (!app.ready) return;
    const k = look === "classic" ? 1 : gpu ? 4 : 1;
    if (canvas.width !== W * k) { canvas.width = W * k; canvas.height = H * k; dirty = true; }
    let pixels = picture, camera = null;
    if (moving && motion.active()) {
      // Where things would be on this picture, between this redraw and the next.
      const phase = Math.max(0, Math.min(1, (now - began) / (period * 20)));
      const step = Math.round(phase * 24);
      if (!dirty && step === shown) return;
      shown = step;
      pixels = motion.compose(phase, look === "enhanced" && !lighter);
      camera = motion.camera(phase);
      ++app.stats.moved;
    } else if (!dirty) return;
    else if (look === "enhanced" && base >= 0) camera = motion.place(picture);        // a match, standing still
    dirty = false;
    ++app.stats.drawn;
    if (gpu) gpu.draw(new Uint8Array(pixels.buffer, pixels.byteOffset, W * H * 4), H, k, look === "enhanced" && !lighter ? (camera ? [...camera, 1] : [0, 0, 0]) : null);
    else paint.putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, W * H * 4), W, H), 0, 0);
  }
  // Enhanced slowing the game down gives way to HD, if that turns out to help.
  const pace = { ticks: 0, from: 0, trial: 0, done: false };
  function watchPace(now) {
    if (pace.done || look !== "enhanced" || !app.ready || app.paused) { pace.ticks = 0; return; }
    if (!pace.ticks++) { pace.from = now; return; }
    if (pace.ticks <= 120) return;
    const each = (now - pace.from) / (pace.ticks - 1);
    pace.ticks = 0;
    if (pace.trial) { pace.done = true; if (each > pace.trial * 0.8) lighter = false; } else if (each > 26) { pace.trial = each; lighter = true; }
  }

  // The emulator's loop. The game keeps time by the clock, not by the screen: a phone that is hot or saving
  // power gives a page 30 pictures a second, and the steps missed are taken before the next picture.
  {
    const raf = window.requestAnimationFrame.bind(window), STEP = 1000 / 60;
    let inside = false, again = null, before = 0, owed = 0, cost = 8;
    window.requestAnimationFrame = (f) => {
      if (f.name !== "MainLoop_runner") return raf(f);
      if (inside) { again = f; return 0; }
      return raf((t) => {
        owed = Math.min(3, owed + (before ? Math.min(200, t - before) : STEP) / STEP);
        before = t;
        const from = performance.now();
        let next = f;
        inside = true;
        try {
          for (let n = 0; next && (n < 1 || owed >= 0.9 && n < 3 && performance.now() - from + cost < 22); ++n) {
            again = null;
            const g = next, at = performance.now();
            --owed;
            g(t);
            next = again;
            step(t);
            cost += (performance.now() - at - cost) * 0.1;
          }
        } finally { inside = false; }
        owed = Math.max(-1, Math.min(owed, 1));
        again = null;
        show(t);
        watchPace(t);
        if (next) window.requestAnimationFrame(next);
      });
    };
  }

  // ---- as big as it goes: what can be seen of the window, bars and notch allowed for
  let fitted = "";
  function fit() {
    const g = $("game"), v = window.visualViewport;
    if (g.hidden) return;
    if (scrollX || scrollY) scrollTo(0, 0);
    let x = 0, y = 0, w = innerWidth, h = innerHeight;
    if (v) { x = Math.max(0, v.offsetLeft); y = Math.max(0, v.offsetTop); w = v.width; h = v.height; }
    // On its side, Safari can lay its bar over the top without saying so. What is left is the least height a page can have.
    const least = $("least").offsetHeight, room = h - least;
    if ((!v || Math.abs(v.scale - 1) < 0.02) && innerWidth > innerHeight && matchMedia("(pointer:coarse)").matches && !document.fullscreenElement && !standalone() && room > 4 && room < 140) { y += room; h = least; }
    const now = [x, y, w, h, fill].join();
    if (now === fitted) return;
    fitted = now;
    Object.assign(g.style, { left: x + "px", top: y + "px", right: "auto", bottom: "auto", width: w + "px", height: h + "px" });
    const SHAPE = 1024 / 600, wide = w > h;                   // 320 x 200 of a PAL television's pixels
    let cw = Math.min(w, h * SHAPE), ch = cw / SHAPE;
    if (fill && wide) { cw = w; ch = h; }
    const top = wide ? (h - ch) / 2 : parseFloat(getComputedStyle($("menu")).paddingTop) > 20 ? parseFloat(getComputedStyle($("menu")).paddingTop) : 0;
    Object.assign(canvas.style, { width: cw + "px", height: ch + "px", left: (w - cw) / 2 + "px", top: top + "px" });
  }
  const standalone = () => navigator.standalone || matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches;
  for (const o of [window, window.visualViewport]) if (o) for (const e of ["resize", "scroll", "orientationchange", "pageshow"]) o.addEventListener(e, () => { fit(); setTimeout(fit, 150); setTimeout(fit, 700); });
  setInterval(fit, 500);                                       // Safari doesn't always say when its bars move

  // ---- the controls: bits in, the emulator's joystick out
  const UP = 1, DOWN = 2, LEFTWARD = 4, RIGHT = 8, FIRE = 16, INPUTS = [[FIRE, 0], [UP, 4], [DOWN, 5], [LEFTWARD, 6], [RIGHT, 7]];
  const held = { stick: 0, a: 0, keys: 0 }, pads = [0, 0], sent = [0, 0], since = [{}, {}], throwing = { fire: false, from: -1, way: -1, until: 0 };
  const KEYS = { ArrowUp: UP, ArrowDown: DOWN, ArrowLeft: LEFTWARD, ArrowRight: RIGHT, KeyW: UP, KeyS: DOWN, KeyA: LEFTWARD, KeyD: RIGHT, KeyZ: FIRE, KeyX: FIRE, Space: FIRE, Enter: FIRE };
  function send() {
    if (!app.ready || app.paused) return;
    const now = performance.now();
    let stick = held.stick;
    // The thumb may be helped, in a match only. Keys and controllers are left alone.
    if (assist !== "off" && base >= 0 && app.ready && !app.paused && !held.keys && !pads[0] && !$("game").classList.contains("keys") && motion.panel(picture)) {
      // A throw takes its direction as Fire is pressed: that is settled first, and kept while it is thrown.
      const way = BITS.indexOf(stick), pressed = held.a && !throwing.fire;
      if (pressed) { throwing.from = way; throwing.way = help.pass(way); throwing.until = throwing.way === way ? 0 : now + 220; }
      const to = now < throwing.until && way === throwing.from ? throwing.way : help.aim(way, assist === "run");
      stick = to < 0 ? 0 : BITS[to];
    }
    throwing.fire = !!held.a;
    [stick | held.a | held.keys | pads[0], pads[1]].forEach((want, port) => {
      if ((want & 3) === 3) want &= ~3;
      if ((want & 12) === 12) want &= ~12;
      for (const [bit, input] of INPUTS) {
        const on = !!(want & bit), was = !!(sent[port] & bit);
        // The game looks every other frame, so a quick tap is made long enough to count, and so is the gap
        // between two of Fire. A turn isn't held up: the old direction goes the moment there is a new one.
        const wait = now - (since[port][bit] || 0) < (was ? 60 : 45);
        if (on === was || wait && (bit === FIRE || was && !(want & 15))) continue;
        sent[port] ^= bit;
        since[port][bit] = now;
        app.emu.gameManager.simulateInput(port, input, on ? 1 : 0);
      }
    });
  }
  const letGo = () => { held.stick = held.a = held.keys = 0; };
  const BITS = [RIGHT, RIGHT | DOWN, DOWN, DOWN | LEFTWARD, LEFTWARD, LEFTWARD | UP, UP, UP | RIGHT];
  function ways(x, y, dead) {
    if (Math.hypot(x, y) < dead) return 0;
    return BITS[Math.round(Math.atan2(y, x) / (Math.PI / 4)) & 7];
  }
  setInterval(() => {
    let i = 0;
    pads[0] = pads[1] = 0;
    for (const p of navigator.getGamepads?.() ?? []) {
      if (!p || i > 1) continue;
      const b = (n) => p.buttons[n]?.pressed;
      pads[i++] = ways(p.axes[0] || 0, p.axes[1] || 0, 0.4) | (b(12) && UP) | (b(13) && DOWN) | (b(14) && LEFTWARD) | (b(15) && RIGHT) | ((b(0) || b(1) || b(2) || b(7)) && FIRE);
      if (pads[0]) $("game").classList.add("keys");
      if (b(9) && !app.start) { app.start = true; if (app.paused) resume(); else pause(); } else if (!b(9)) app.start = false;
    }
    send();
  }, 8);
  {
    // In CSS pixels. The stick starts wherever the thumb lands. DEAD: how far it moves to count.
    // reach: past this the stick comes along behind it. TURN: pulled back this far, it is a turn round.
    const zone = $("stick"), ring = $("ring"), DEAD = 7, TURN = 11, DEGREE = Math.PI / 180, STICKY = 3 * DEGREE;
    // The game's eight directions. Diagonals are harder to hit with a thumb: 50 degrees each, the others 40.
    const half = (w) => (w & 1 ? 25 : 20) * DEGREE;
    let finger = null, cx = 0, cy = 0, way = -1, fx = 0, fy = 0;
    $("steer").hidden = setting("steered") === "yes";
    const apart = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
    const place = (x, y) => { const b = zone.getBoundingClientRect(); ring.style.left = x - b.left + "px"; ring.style.top = y - b.top + "px"; };
    // The knob shows the direction the game is given, not the thumb's exact place.
    const knob = () => {
      ring.classList.toggle("on", finger !== null);
      ring.style.setProperty("--x", way < 0 ? "0px" : Math.cos(way * Math.PI / 4) * 32 + "px");
      ring.style.setProperty("--y", way < 0 ? "0px" : Math.sin(way * Math.PI / 4) * 32 + "px");
    };
    const rest = () => { ring.style.left = ring.style.top = ""; knob(); };
    const move = (px, py) => {
      const reach = REACH[steer], was = way;
      // Back from the furthest point it got to, mostly against the way it was going: a turn round,
      // wherever the middle is.
      if (way >= 0) {
        const a = way * Math.PI / 4, tx = px - fx, ty = py - fy, gone = Math.hypot(tx, ty);
        if (tx * Math.cos(a) + ty * Math.sin(a) >= 0) { fx = px; fy = py; }
        else if (gone >= TURN && apart(Math.atan2(ty, tx), a) > 2.1) { cx = px - tx / gone * reach * 0.6; cy = py - ty / gone * reach * 0.6; }
      }
      let x = px - cx, y = py - cy;
      const d = Math.hypot(x, y);
      if (d > reach) { cx += x * (1 - reach / d); cy += y * (1 - reach / d); x *= reach / d; y *= reach / d; }
      if (d < (way < 0 ? DEAD : DEAD - 2)) way = -1;
      else {
        // A direction is kept until the thumb is clearly in the next one, so a wobble on the line changes nothing.
        const angle = Math.atan2(y, x);
        if (way < 0 || apart(angle, way * Math.PI / 4) > half(way) + STICKY) {
          const straight = Math.round(angle / (Math.PI / 2)) * 2 & 7;
          way = apart(angle, straight * Math.PI / 4) <= half(straight) ? straight : Math.floor(angle / (Math.PI / 2)) * 2 + 1 & 7;
        }
      }
      if (way !== was) { fx = px; fy = py; }
      held.stick = way < 0 ? 0 : BITS[way];
      if (held.stick && !$("steer").hidden) { $("steer").hidden = true; setting("steered", "yes"); }
    };
    const drop = () => { finger = null; way = -1; held.stick = 0; rest(); send(); };
    zone.addEventListener("pointerdown", (e) => {
      $("game").classList.remove("keys");
      finger = e.pointerId; cx = e.clientX; cy = e.clientY; way = -1; held.stick = 0;
      try { zone.setPointerCapture(finger); } catch {}
      place(cx, cy); knob(); send();
    });
    zone.addEventListener("pointermove", (e) => {
      if (e.pointerId !== finger) return;
      // Every place the thumb was since the last event, so a fast flick isn't cut short.
      const all = e.getCoalescedEvents?.() ?? [];
      for (const p of all.length ? all : [e]) move(p.clientX, p.clientY);
      place(cx, cy); knob(); send();
    });
    for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) zone.addEventListener(t, (e) => { if (e.pointerId === finger) drop(); });
    knob();
    const right = $("fire"), fingers = new Set();
    const fire = () => { held.a = fingers.size ? FIRE : 0; $("a").classList.toggle("on", !!fingers.size); send(); };
    right.addEventListener("pointerdown", (e) => { $("game").classList.remove("keys"); fingers.add(e.pointerId); try { right.setPointerCapture(e.pointerId); } catch {} fire(); });
    for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) right.addEventListener(t, (e) => { fingers.delete(e.pointerId); fire(); });
    // iOS doesn't always say that a finger has gone: every touch is checked against the fingers really there.
    const check = (e) => {
      const on = (z) => [...e.touches].filter((t) => z.contains(t.target)).length;
      if (finger !== null && !on(zone)) drop();
      if (fingers.size && !on(right)) { fingers.clear(); fire(); }
    };
    for (const t of ["touchstart", "touchend", "touchcancel"]) document.addEventListener(t, check, { capture: true, passive: true });
    for (const z of [zone, right]) for (const t of ["touchstart", "touchmove"]) z.addEventListener(t, (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
    for (const t of ["blur", "pagehide", "orientationchange"]) addEventListener(t, () => { fingers.clear(); fire(); drop(); letGo(); });
  }
  for (const type of ["keydown", "keyup"]) window.addEventListener(type, (e) => {
    if ($("game").hidden) return;
    if (type === "keydown" && e.code === "Escape" && !e.repeat) { if (app.paused) resume(); else pause(); return; }
    const bit = KEYS[e.code];
    if (!bit || app.paused) return;
    e.preventDefault();
    $("game").classList.add("keys");
    if (type === "keydown") held.keys |= bit; else held.keys &= ~bit;
    send();
  });

  // ---- sound
  const wake = () => { try { const c = (app.emu.gameManager.Module || app.emu.Module).AL?.currentCtx?.audioCtx; if (c && c.state !== "running") c.resume().catch(() => {}); } catch {} };
  const tellSound = (on) => { app.emu.muted = !on; app.emu.setVolume(on ? 0.7 : 0); };
  for (const t of ["pointerdown", "touchend"]) document.addEventListener(t, () => { if (app.emu) wake(); }, { capture: true, passive: true });

  // ---- the menu
  function pause() {
    if (!app.ready || app.paused) return;
    letGo(); pads[0] = pads[1] = 0; send();
    for (const [bit, input] of INPUTS) for (const port of [0, 1]) if (sent[port] & bit) app.emu.gameManager.simulateInput(port, input, 0);
    sent[0] = sent[1] = 0;
    app.paused = true;
    app.emu.gameManager.toggleMainLoop(0);
    if (sound) tellSound(false);
    $("note").textContent = "";
    $("load").disabled = !place;
    $("menu").hidden = false;
    $("resume").focus({ preventScroll: true });
  }
  function resume() {
    if (!app.paused) return;
    app.paused = false;
    $("menu").hidden = true;
    motion.lost(); seen = -1;
    wake();
    if (sound) tellSound(true);
    app.emu.gameManager.toggleMainLoop(1);
  }
  const goTo = (state) => { motion.forget(); app.emu.gameManager.loadState(state); };
  const toggle = (id, f) => $(id).addEventListener("click", () => { f(); labels(); });
  for (const b of document.querySelectorAll("[data-look]")) b.addEventListener("click", () => setLook(b.dataset.look));
  $("look").addEventListener("click", () => setLook(LOOKS[(LOOKS.indexOf(look) + 1) % 3]));
  toggle("motion", () => { smooth = !smooth; setting("motion", smooth ? "on" : "off"); });
  toggle("fill", () => { fill = !fill; setting("fill", fill ? "on" : "off"); fit(); });
  toggle("steering", () => { steer = (steer + 1) % 3; setting("steer", steer); });
  toggle("assist", () => { assist = ASSIST[(ASSIST.indexOf(assist) + 2) % 3]; setting("assist", assist); });
  toggle("energy", () => { energy = !energy; setting("energy", energy ? "on" : "off"); if (base >= 0) change(); });
  toggle("money", () => { money = !money; setting("money", money ? "on" : "off"); if (base >= 0) change(); });
  toggle("sound", () => { sound = !sound; setting("sound", sound ? "on" : "off"); });
  $("pause").addEventListener("click", pause);
  $("resume").addEventListener("click", resume);
  $("save").addEventListener("click", async () => {
    place = app.emu.gameManager.getState().slice();
    $("load").disabled = false;
    try { await keep("place", place); $("note").textContent = "Saved on this device"; } catch { $("note").textContent = "Saved until you close this page: the browser would not store it"; }
  });
  $("load").addEventListener("click", () => { goTo(place); resume(); });
  $("restart").addEventListener("click", () => { goTo(app.menu); resume(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });

  // ---- the player's file
  const problem = (t) => { $("problem").hidden = !t; $("problem").textContent = t || ""; };
  function ready() {
    $("play").textContent = disk ? "Start" : "Choose game file";
    $("hint").hidden = !!disk;
    $("gameState").textContent = disk ? disk.name : "";
  }
  $("gameFile").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    problem(); $("gameState").textContent = "Reading the file";
    try {
      disk = await Files.find(file.name, new Uint8Array(await file.arrayBuffer()));
      await drop("menu");
      ready();
      keep("disk", disk).catch(() => { $("gameState").textContent += ". The browser would not store it, so choose it again next time."; });
      navigator.storage?.persist?.().catch(() => {});
    } catch (x) { ready(); problem(x.message); }
    e.target.value = "";
  });
  $("change").addEventListener("click", () => $("gameFile").click());
  $("play").addEventListener("click", () => { if (disk) launch(); else $("gameFile").click(); });

  // ---- the emulator
  const script = (src) => new Promise((yes, no) => { const s = document.createElement("script"); s.src = src; s.onload = yes; s.onerror = () => no(new Error("Could not load " + src)); document.head.append(s); });
  const done = (part, text) => { $("done").style.setProperty("--done", part); if (text) $("waitText").textContent = text; };
  async function bytes(url, total) {
    const r = await fetch(url);
    if (!r.ok) throw new Error("Could not load " + url);
    if (!r.body) return new Uint8Array(await r.arrayBuffer());
    const from = r.body.getReader(), parts = [];
    let n = 0;
    for (;;) { const { done: end, value } = await from.read(); if (end) break; parts.push(value); n += value.length; done(0.5 * Math.min(1, n / total)); }
    const out = new Uint8Array(n);
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }
  const CORE = "puae-1";                                       // a saved place only fits the core that made it
  async function launch() {
    problem();
    $("play").disabled = true;
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch {}     // heard with the ring switch on silent
    if (!standalone() && matchMedia("(pointer:coarse)").matches) document.documentElement.requestFullscreen?.({ navigationUI: "hide" }).catch(() => {});
    $("setup").hidden = true;
    $("game").hidden = false;
    document.documentElement.style.overflow = "hidden";
    document.body.style.background = "#000";
    fit();
    try {
      const options = { puae_kickstart: "aros", puae_model: "A500", puae_crop: "disabled", puae_video_resolution: "lores", puae_video_vresolution: "single", puae_video_aspect: "1:1", puae_floppy_speed: "0", puae_floppy_sound: "100" };
      const [wasm, menu, kept2] = await Promise.all([bytes("core/puae_libretro.wasm", 29117837), kept("menu"), kept("place")]);
      place = kept2 || null;
      const css = document.createElement("link");
      css.rel = "stylesheet"; css.href = "ejs/emulator.css";
      document.head.append(css);
      for (const f of ["emulator", "nipplejs", "shaders", "storage", "gamepad", "GameManager", "compression"]) await script("ejs/src/" + f + ".js");
      await script("core/puae_libretro.js");
      const runtime = window.EJS_Runtime, P = EmulatorJS.prototype;
      window.EJS_Runtime = (o) => { o.wasmBinary = wasm; return runtime(o); };
      P.downloadGameCore = function () {
        this.defaultCoreOpts = { supportsMouse: true, file: "PUAE/PUAE.opt", settings: options };
        this.extensions = ["adf"]; this.coreName = "puae"; this.saveFileExt = "nvr"; this.repository = "https://github.com/EmulatorJS/libretro-uae"; this.enableMouseLock = false;
        this.initModule(wasm);
      };
      P.checkForUpdates = () => {};
      if (!window.indexedDB) EJS_GameManager.prototype.mountFileSystems = async function () { this.mkdir("/data"); this.mkdir("/data/saves"); };
      P.checkCompression = async (d, m, each) => { if (each) { each("!!notCompressedData", d); return {}; } return { "!!notCompressedData": d }; };
      // Keep each drawn frame readable.
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (t, o) { return getContext.call(this, t, /webgl/.test(t) && this !== canvas ? { ...o, preserveDrawingBuffer: true } : o); };
      done(0.5, "Starting the Amiga");
      const emu = app.emu = window.EJS_emulator = new EmulatorJS("#gamebox", {
        gameUrl: new File([disk.data], "Speedball2.adf"), gameName: "Speedball2", dataPath: "ejs/", system: "puae", startOnLoad: true, threads: false,
        disableLocalStorage: true, disableDatabases: true, color: "#ff5a2b", backgroundColor: "#000", defaultControllers: { 0: {}, 1: {}, 2: {}, 3: {} },
        defaultOptions: { ...options, "save-state-location": "browser" },
        buttonOpts: { netplay: false, cheat: false, cacheManager: false, screenshot: false, screenRecord: false, saveSavFiles: false, loadSavFiles: false }, shaders: {},
      });
      emu.on("start", () => {
        emu.canvas.width = FW; emu.canvas.height = FH;
        gl = emu.canvas.getContext("webgl2") || emu.canvas.getContext("webgl");
        emu.setVolume(0);
        boot(menu && menu.core === CORE ? menu.state : null);
      });
    } catch (e) { console.error(e); failed(e.message); }
  }
  function failed(text) {
    $("waitText").textContent = text + " Reload the page to try again.";
    $("done").hidden = true;
  }

  // From power on to the game's own menu, as fast as it goes: once. After that the menu is kept, and comes at once.
  // The menu is known by the top of its picture, where it says SELECT GAME.
  const MENU = 1891962266, LIMIT = 9000;
  function top() { grab(); let h = 0; for (let i = 0; i < 14 * W; ++i) h = h * 31 + (picture[i] & 0xffffff) | 0; return h; }
  function boot(menu) {
    const gm = app.emu.gameManager;
    if (menu) {
      gm.loadState(menu);
      const from = gm.getFrameNum();
      const t = setInterval(() => { if (Math.abs(gm.getFrameNum() - from) < 6) return; clearInterval(t); if (locate(1e9)) play(menu); else { drop("menu"); boot(null); } }, 30);
      return;
    }
    gm.setFastForwardRatio(0);
    gm.toggleFastForward(1);
    // Fire goes past the credits, the title and the story: on a picture that has stood still a while, never on the menu.
    let pressed = 0, down = false, was = 0, still = 0;
    const press = (on, n) => { down = on; pressed = n; gm.simulateInput(0, 0, on ? 1 : 0); };
    const t = setInterval(() => {
      const n = gm.getFrameNum(), h = top(), there = locate(performance.now());
      done(0.5 + 0.5 * Math.min(1, n / BOOT), "Loading Speedball 2");
      if (h !== was) { was = h; still = n; }
      if (there && h === MENU) {
        if (down) press(false, n);
        gm.toggleFastForward(0);
        if (n - still < 6) return;
        clearInterval(t);
        const state = gm.getState().slice();
        keep("menu", { core: CORE, state }).catch(() => {});
        return play(state);
      }
      if (n > LIMIT) { clearInterval(t); gm.toggleFastForward(0); gm.toggleMainLoop(0); drop("disk"); return failed("This copy of the disk stops at a screen of its own. Choose another one, or the .zip that holds them all."); }
      if (down ? n - pressed > 8 : n - pressed > 60 && (!there || h && n - still > 30)) press(!down, n);
    }, 20);
  }
  const BOOT = 2300;
  function play(menu) {
    app.menu = menu;
    app.ready = true;
    tellSound(sound);
    $("wait").hidden = true;
    motion.forget();
    fit();
  }

  labels();
  $("home").hidden = !!standalone();
  kept("disk").then((d) => { if (d && !disk) { disk = d; ready(); } });
  if ("serviceWorker" in navigator && /^http/.test(location.protocol) && !/claude/.test(location.hostname)) navigator.serviceWorker.register("sw.js").catch(() => {});
  return Object.assign(app, { locate, setLook, grab, picture, play, motion, gpu, read });
})();
window.App = App;
