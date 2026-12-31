// Smooth motion. The game draws a match 25 times a second. This moves the pitch
// and everything on it a little further for each picture the phone shows between.
//
// Nothing is guessed: the game works out positions two redraws before it shows
// them, so while redraw k is on the screen its memory already says where each
// thing will be in redraw k + 1. That is also why this adds no delay.
"use strict";
const Motion = (() => {
  const W = 320, H = 200, VIEW = 184;                 // rows below VIEW are the score panel
  const PW = 720, PH = 1280;                          // the whole pitch, with room to spare
  const CAMERA_X = 0x18e, CAMERA_Y = 0x190, LAG = 2, FAR = 24;
  // The game's objects, in the order it draws them ($11e0c): 0x10 width, 0x12 height,
  // 0x14 x, 0x16 y, 0x22 flags (bit 7: not drawn), 0x24 and 0x26 offsets.
  const FIRST = [0x5ff6, 0x6276, 0x62a0, 0x62ca, 0x62f4], POINTERS = [0x6c22, 4], NEXT = [0x60e6, 0x610e, 0x6136, 0x6046, 0x606e, 0x6096, 0x60be];
  const PLAYERS = [0x11f8c, 20], LAST = [0x5fce, 0x615e, 0x6186, 0x601e];

  // read(address): a byte of the Amiga's memory.
  function create(read) {
    const word = (a) => (read(a) << 8 | read(a + 1)) << 16 >> 16;
    const long = (a) => (read(a) << 24 | read(a + 1) << 16 | read(a + 2) << 8 | read(a + 3)) >>> 0;
    const plate = new Uint32Array(PW * PH);           // the pitch with nothing on it, as far as it has been seen
    const picture = new Uint32Array(W * H), ground = new Uint32Array(W * H), out = new Uint32Array(W * H);
    const owner = new Uint8Array(W * VIEW);           // which object a pixel belongs to; 0: the pitch
    const shade = new Uint8Array(W * VIEW);           // 1: the shadow the game draws under a player
    let states = [], now = null, then = null, before = null, stale = 0;

    function state() {
      const list = [];
      const add = (a) => {
        if (a < 0x400 || a > 0x20000 || a & 1 || read(a + 0x22) & 0x80) return;
        const w = word(a + 0x10), h = word(a + 0x12);
        if (w <= 0 || h <= 0 || w > 128 || h > 128) return;
        list.push({ a, x: word(a + 0x14) - (w >> 1) + word(a + 0x24), y: word(a + 0x16) - (h >> 1) + word(a + 0x26), w, h });
      };
      FIRST.forEach(add);
      for (let i = 0; i < POINTERS[1]; ++i) add(long(POINTERS[0] + 4 * i));
      NEXT.forEach(add);
      for (let i = 0; i < PLAYERS[1]; ++i) add(long(PLAYERS[0] + 4 * i));
      LAST.forEach(add);
      const s = { x: word(CAMERA_X), y: word(CAMERA_Y), list };
      s.key = s.x + "," + s.y + "," + list.map((o) => o.a + ":" + o.x + ":" + o.y).sort().join();   // the game re-sorts its list half way
      s.ok = s.x >= 0 && s.y >= 0 && s.x + W + 32 < PW && s.y + VIEW + 32 < PH;
      return s;
    }

    // Once for every frame of the Amiga. True: the picture on the screen is a new redraw.
    function frame() {
      const s = state(), last = states[states.length - 1];
      if (last && last.key === s.key) {
        // Nothing moves (before the throw-off, say): the picture is of what is there now.
        if (++stale < 7) return false;
        states = [s, s, s];
        return s.ok && !(stale & 1);
      }
      stale = 0;
      states.push(s);
      if (states.length > LAG + 1) states.shift();
      return states.length > LAG && states.every((s) => s.ok);
    }
    const forget = () => { states = []; now = before = null; plate.fill(0); };

    // The score panel's top row never changes in a match, and nothing else has it.
    const panel = (picture) => { let h = 0; for (let x = 0; x < W; ++x) h = Math.imul(h, 31) + (picture[VIEW * W + x] & 0xffffff) | 0; return h === 1439780736; };

    // Takes the picture (RGBA, 320 x 200) after frame() said true. False: not a match, show it as it is.
    function take(pixels) {
      const s = states[0], next = states[1];
      for (let i = 0; i < W * H; ++i) picture[i] = pixels[i] | 0xff000000;
      now = null;
      if (!panel(picture)) { before = null; return false; }
      if (!s || !next || Math.abs(next.x - s.x) > FAR || Math.abs(next.y - s.y) > FAR) { before = null; return false; }
      owner.fill(0);
      s.list.forEach((o, i) => {
        const x0 = Math.max(0, o.x - s.x), x1 = Math.min(W, o.x - s.x + o.w), y0 = Math.max(0, o.y - s.y), y1 = Math.min(VIEW, o.y - s.y + o.h);
        for (let y = y0; y < y1; ++y) for (let x = x0; x < x1; ++x) owner[y * W + x] = i + 1;
      });
      // Is this the pitch, scrolled as the memory says? Compare with what was seen of it.
      let same = 0, all = 0;
      for (let y = 3; y < VIEW; y += 5) for (let x = 2; x < W; x += 3) {
        const p = plate[(y + s.y) * PW + x + s.x];
        if (!p || owner[y * W + x]) continue;
        ++all;
        if (p === picture[y * W + x]) ++same;
      }
      const good = all < 400 || same > all * 0.93;
      if (!good) { if (before === false) plate.fill(0); before = false; if (all) return false; }
      before = true;
      for (let y = 0; y < VIEW; ++y) {
        let q = (y + s.y) * PW + s.x, i = y * W, left = 0, right = 0, until = -1;
        for (let x = 0; x < W; ++x, ++q, ++i) {
          const c = picture[i];
          if (!owner[i]) { plate[q] = ground[i] = left = c; continue; }
          const p = plate[q];
          if (p) { ground[i] = left = p; if (p === c) owner[i] = 0; continue; }
          // Not seen without something on it yet: most likely as it is on either side.
          if (x > until) { until = x; while (until < W && owner[y * W + until]) ++until; right = until < W ? picture[y * W + until] : 0; }
          if (c === left || c === right) { ground[i] = c; owner[i] = 0; } else ground[i] = left || right || c;
        }
      }
      // The shadow is one flat colour. Armour has specks of it too, so it counts only in patches.
      shade.fill(0);
      const dark = (i) => (picture[i] & 0xffffff) === 0x666644, clear = (i) => !owner[i] || dark(i);
      for (let y = 1; y < VIEW - 1; ++y) for (let x = 1, i = y * W + 1; x < W - 1; ++x, ++i) {
        if (!owner[i] || !dark(i) || !clear(i - 1) || !clear(i + 1) || !clear(i - W) || !clear(i + W)) continue;
        for (const j of [i, i - 1, i + 1, i - W, i + W]) if (owner[j] && dark(j)) shade[j] = 1;
      }
      // Its corners and thin ends: dark pixels that touch a patch, twice over.
      for (let pass = 1; pass < 3; ++pass) for (let y = 1; y < VIEW - 1; ++y) for (let x = 1, i = y * W + 1; x < W - 1; ++x, ++i) {
        if (shade[i] || !owner[i] || !dark(i)) continue;
        for (const j of [i - 1, i + 1, i - W, i + W, i - W - 1, i - W + 1, i + W - 1, i + W + 1]) if (shade[j] && shade[j] <= pass) { shade[i] = pass + 1; break; }
      }
      // And its dotted purple edge, where no armour is next to it.
      const dot = (i) => (picture[i] & 0xffffff) === 0x886666;
      for (let y = 1; y < VIEW - 1; ++y) for (let x = 1, i = y * W + 1; x < W - 1; ++x, ++i) {
        if (shade[i] || !owner[i] || !dot(i)) continue;
        let touches = false, armour = 0;
        for (const j of [i - 1, i + 1, i - W, i + W]) if (owner[j] && !shade[j] && !dot(j)) ++armour;
        if (armour > 0) continue;
        for (const j of [i - 1, i + 1, i - W, i + W, i - W - 1, i - W + 1, i + W - 1, i + W + 1]) if (shade[j] && shade[j] < 4) { touches = true; break; }
        if (touches) shade[i] = 4;
      }
      now = s;
      then = next;
      const to = new Map(next.list.map((o) => [o.a, o]));
      now.moves = s.list.map((o) => {
        const t = to.get(o.a);
        return t && Math.abs(t.x - o.x) <= FAR && Math.abs(t.y - o.y) <= FAR ? [t.x - o.x, t.y - o.y] : [0, 0];
      });
      return true;
    }

    // The commonest colour along an edge: what a part of the pitch not seen yet most likely is.
    function common(from, step, n) {
      const count = new Map();
      let best = 0, most = 0;
      for (let i = 0; i < n; ++i) { const c = ground[from + i * step], k = (count.get(c) || 0) + 1; count.set(c, k); if (k > most) { most = k; best = c; } }
      return best;
    }

    // The picture `phase` (0 to 1) of the way to the next redraw. Things that move over
    // the pitch are marked in the alpha byte (128; the pitch is 255). For the Enhanced look (`lit`) their shadows are
    // left out and marked (200) instead, as it draws its own there.
    function compose(phase, lit) {
      if (!now) return picture;
      const cx = Math.round((then.x - now.x) * phase), cy = Math.round((then.y - now.y) * phase);
      const edgeY = cy ? common(cy < 0 ? 0 : (VIEW - 1) * W, 1, W) : 0, edgeX = cx ? common(cx < 0 ? 0 : W - 1, W, VIEW) : 0;
      out.set(picture.subarray(VIEW * W), VIEW * W);
      for (let y = 0; y < VIEW; ++y) {
        const sy = y + cy, inside = sy >= 0 && sy < VIEW, row = sy * W, q = (sy + now.y) * PW + now.x + cx;
        for (let x = 0, i = y * W; x < W; ++x, ++i) {
          const sx = x + cx;
          out[i] = inside && sx >= 0 && sx < W ? ground[row + sx] : (q + x >= 0 && plate[q + x]) || (inside ? edgeX : edgeY);
        }
      }
      for (let n = 0; n < now.list.length; ++n) {
        const o = now.list[n], m = now.moves[n], dx = Math.round((m[0] - then.x + now.x) * phase), dy = Math.round((m[1] - then.y + now.y) * phase);
        const left = o.x - now.x, top = o.y - now.y, x0 = Math.max(0, left), x1 = Math.min(W, left + o.w), y0 = Math.max(0, top), y1 = Math.min(VIEW, top + o.h);
        if (x0 >= x1 || y0 >= y1) continue;
        // What the edge of the screen cut off comes into view: its last row or column again.
        const fx = x0 > left ? 0 : x0 + dx, tx = x1 < left + o.w ? W : x1 + dx, fy = y0 > top ? 0 : y0 + dy, ty = y1 < top + o.h ? VIEW : y1 + dy;
        for (let y = Math.max(0, fy); y < Math.min(VIEW, ty); ++y) {
          const sy = Math.max(y0, Math.min(y1 - 1, y - dy)) * W;
          for (let x = Math.max(0, fx), i = y * W + x; x < Math.min(W, tx); ++x, ++i) {
            const s = sy + Math.max(x0, Math.min(x1 - 1, x - dx));
            if (owner[s] === n + 1) out[i] = lit && shade[s] ? (out[i] >>> 24 === 128 ? out[i] : out[i] & 0xffffff | 0xc8000000) : picture[s] & 0xffffff | 0x80000000;
          }
        }
      }
      return out;
    }
    return { panel, frame, take, compose, forget, active: () => !!now, place: (picture) => panel(picture) ? [word(CAMERA_X), word(CAMERA_Y)] : null, camera: (phase) => now ? [now.x + Math.round((then.x - now.x) * phase), now.y + Math.round((then.y - now.y) * phase)] : [0, 0], lost: () => { states = []; now = null; } };
  }
  return { create, W, H, VIEW };
})();
if (typeof module !== "undefined") module.exports = Motion;
