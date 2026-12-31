// The picture on the graphics chip: xBR edge smoothing as a shader, once for 2 times
// the size and twice for 4, and the Enhanced look on top of it.
// From the Xenon 2 web player (RXDK-Xenon2, GPL-3.0), with a new look for Speedball 2.
const Screen = (() => {
  const VERTEX = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }`;
  const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D image;
uniform ivec2 size;        // of the image
uniform int scale;         // 1: as it is, 2: smoothed
uniform int flip;          // the height drawn to the page, whose rows go upwards; else 0
out vec4 color;

ivec3 at(ivec2 p) { return ivec3(texelFetch(image, clamp(p, ivec2(0), size - 1), 0).rgb * 255.0 + 0.5); }
int thousandth(int v) { return v < 0 ? -(-v / 1000) : v / 1000; }
ivec3 yuv(ivec3 c) {
  return ivec3(thousandth(299 * c.r + 587 * c.g + 114 * c.b), thousandth(-169 * c.r - 331 * c.g + 500 * c.b), thousandth(500 * c.r - 419 * c.g - 81 * c.b));
}
int diff(ivec3 a, ivec3 b) { ivec3 d = abs(a - b); return d.x + d.y + d.z; }
void blend(inout ivec3 to, ivec3 with, int part) { to = (to * (256 - part) + with * part) >> 8; }

// The corner towards r and d of the pixel at p; part: which of the three
// pixels it changes this one is (3: in the corner, 1: above it, 2: beside it).
void corner(ivec2 p, ivec2 r, ivec2 d, int part, inout ivec3 to) {
  if (part == 0) return;
  ivec3 e = at(p), f = at(p + r), h = at(p + d);
  if (e == h || e == f) return;
  ivec3 c = at(p + r - d), g = at(p + d - r), b = at(p - d), l = at(p - r);
  ivec3 E = yuv(e), F = yuv(f), H = yuv(h), C = yuv(c), G = yuv(g), B = yuv(b), L = yuv(l), I = yuv(at(p + r + d));
  int ec = diff(E, C), eg = diff(E, G), ei = diff(E, I), lh = diff(L, H), bf = diff(B, F);
  int hi5 = diff(H, yuv(at(p + r + 2 * d))), fi4 = diff(F, yuv(at(p + 2 * r + d)));
  int across = ec + eg + diff(yuv(at(p + 2 * d)), I) + diff(I, yuv(at(p + 2 * r))) + 4 * diff(H, F);
  int along = lh + hi5 + fi4 + bf + 4 * ei;
  if (across > along) return;
  ivec3 with = diff(E, F) <= diff(E, H) ? f : h;
  if (across < along && ((bf >= 32 && lh >= 32) || (ei < 32 && fi4 >= 32 && hi5 >= 32) || eg < 32 || ec < 32)) {
    int flatter = diff(F, G), steeper = diff(H, C);
    bool left = flatter * 2 <= steeper && e != g && l != g;
    bool up = flatter >= steeper * 2 && e != c && b != c;
    if (part == 2) { if (left) blend(to, with, 64); }
    else if (part == 1) { if (up) blend(to, with, 64); }
    else blend(to, with, left && up ? 224 : left || up ? 192 : 128);
  } else if (part == 3) blend(to, with, 128);
}

void main() {
  ivec2 o = ivec2(gl_FragCoord.xy);
  if (flip > 0) o.y = flip - 1 - o.y;
  ivec2 p = o / scale;
  ivec3 to = at(p);
  if (scale == 2 && !(to == at(p - ivec2(1, 0)) && to == at(p + ivec2(1, 0))) && !(to == at(p - ivec2(0, 1)) && to == at(p + ivec2(0, 1)))) {
    int s = (o.x & 1) + 2 * (o.y & 1);         // top left, top right, bottom left, bottom right
    corner(p, ivec2(1, 0), ivec2(0, 1), s, to);
    corner(p, ivec2(0, -1), ivec2(1, 0), ivec4(1, 3, 0, 2)[s], to);
    corner(p, ivec2(-1, 0), ivec2(0, -1), 3 - s, to);
    corner(p, ivec2(0, 1), ivec2(-1, 0), ivec4(2, 0, 3, 1)[s], to);
  }
  color = vec4(vec3(to) / 255.0, 1.0);
}`;

  // Enhanced, first part: what glows, blurred, at the game's size.
  const GLOW = `#version 300 es
precision highp float;
uniform sampler2D image;
uniform ivec2 size;
uniform ivec2 along;       // the blur's direction; 0, 0: pick what glows
out vec4 color;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (along == ivec2(0)) {
    vec4 t = texelFetch(image, p, 0);
    vec3 c = t.rgb;
    float high = max(c.r, max(c.g, c.b)), low = min(c.r, min(c.g, c.b));
    float vivid = smoothstep(0.5, 0.9, high) * smoothstep(0.45, 0.85, (high - low) / max(high, 0.001));
    float white = smoothstep(0.80, 1.0, low);
    color = vec4(c * min(1.0, vivid + 0.45 * white), 1.0);
    return;
  }
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int i = -4; i <= 4; ++i) {
    float w = exp(-float(i * i) / 7.0);
    sum += w * texelFetch(image, clamp(p + along * i, ivec2(0), size - 1), 0);
    total += w;
  }
  color = sum / total;
}`;
  // Second part: light, colour and depth. The Amiga had 16 steps of each of red, green
  // and blue, and 32 colours at once; this makes gradients of them.
  const ENHANCE = `#version 300 es
precision highp float;
uniform sampler2D image;   // 4 times the game's size
uniform sampler2D glow;
uniform sampler2D small;   // the game's size; alpha: 0.5 a player or the ball, 0.78 a shadow, 1 the pitch
uniform ivec2 size;
uniform vec3 pitch;        // the camera's place over it, and 1 in a match, 0 in the menus
out vec4 color;
const vec3 LUMA = vec3(0.299, 0.587, 0.114);
const ivec2 NEAR[12] = ivec2[12](ivec2(3, 0), ivec2(1, 3), ivec2(-2, 3), ivec2(-3, 0), ivec2(-1, -3), ivec2(2, -3),
  ivec2(5, 3), ivec2(0, 6), ivec2(-5, 3), ivec2(-5, -3), ivec2(0, -6), ivec2(5, -3));
vec3 at(ivec2 p) { return texelFetch(image, clamp(p, ivec2(0), size - 1), 0).rgb; }
float shadow(ivec2 p) { float a = texelFetch(small, clamp(p, ivec2(0), size / 4 - 1), 0).a; return a > 0.65 && a < 0.9 ? 1.0 : 0.0; }
float who(ivec2 p) { return texelFetch(small, clamp(p, ivec2(0), size / 4 - 1), 0).a < 0.6 ? 1.0 : 0.0; }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  p.y = size.y - 1 - p.y;
  vec3 c = at(p), sum = c;
  float total = 1.0;
  bool plain = at(p + ivec2(6, 0)) == c && at(p - ivec2(6, 0)) == c && at(p + ivec2(0, 6)) == c && at(p - ivec2(0, 6)) == c;
  if (!plain) for (int i = 0; i < 12; ++i) {
    vec3 n = at(p + NEAR[i]), d = n - c;
    float w = exp(-dot(d, d) * 38.0) * (i < 6 ? 1.0 : 0.7);
    sum += n * w;
    total += w;
  }
  vec3 s = sum / total;
  vec2 uv = (vec2(p) + 0.5) / vec2(size);
  bool field = pitch.z > 0.5 && p.y < 184 * 4;
  // How much of a player is here: 0 to 1 without steps. body: well inside the outline.
  vec2 q = (vec2(p) + 0.5) / 4.0 - 0.5, part = fract(q);
  ivec2 o = ivec2(floor(q));
  float near = field ? mix(mix(who(o), who(o + ivec2(1, 0)), part.x), mix(who(o + ivec2(0, 1)), who(o + ivec2(1, 1)), part.x), part.y) : 0.0;
  float body = smoothstep(0.55, 1.0, near);
  // The game's own shadow, with a clean edge. Next to a player: how much of what isn't the player is shadow.
  float under = field ? mix(mix(shadow(o), shadow(o + ivec2(1, 0)), part.x), mix(shadow(o + ivec2(0, 1)), shadow(o + ivec2(1, 1)), part.x), part.y) : 0.0;
  under = smoothstep(0.3, 0.7, under / max(1.0 - near, 0.02));
  float beside = 0.0;                          // 1 on the pitch within a pixel of a player
  if (field) { ivec2 c = p / 4; for (int i = 0; i < 9; ++i) beside = max(beside, who(c + ivec2(i % 3 - 1, i / 3 - 1))); }
  vec4 light = texture(glow, uv);
  // Light from the top left on what the shading says is raised: strongest on armour.
  float slope = dot(at(p + ivec2(3, 3)) - at(p - ivec2(3, 3)), LUMA), lit = dot(s, LUMA);
  // Not across a player's outline, where it would draw a ring.
  s *= 1.0 + clamp(slope, -0.35, 0.35) * mix(0.45 * (1.0 - beside), 0.5, body) * smoothstep(0.04, 0.25, lit);
  // More contrast, then more colour where there is some.
  s = clamp(s, 0.0, 1.2);
  s = mix(s, s * s * (3.0 - 2.0 * min(s, vec3(1.0))), 0.55);
  lit = dot(s, LUMA);
  float high = max(s.r, max(s.g, s.b)), low = min(s.r, min(s.g, s.b)), much = (high - low) / max(high, 0.001);
  s = max(vec3(0.0), mix(vec3(lit), s, 1.0 + (field ? mix(0.45, 0.8, body) : 0.85) * smoothstep(0.03, 0.3, much) * (1.2 - much)));
  if (field) {
    // The pitch: deeper steel, floodlights that stay where they are as it scrolls,
    // brushed metal, and the shadows. The same light falls on the players.
    vec2 world = pitch.xy + vec2(p) / 4.0;
    vec2 lamp = vec2(cos(world.x * 0.01963), cos(world.y * 0.02182));       // one every 320 x 288
    float pool = 0.5 + 0.25 * (lamp.x + lamp.y);
    float brushed = fract(sin(dot(floor(vec2(world.x * 0.25, world.y * 4.0)), vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    s *= mix(mix(vec3(0.62, 0.68, 0.80), vec3(1.06, 1.05, 1.02), pool), vec3(1.10), body * 0.8) * (1.0 + brushed * 0.035 * (1.0 - near));
    s += vec3(0.05, 0.07, 0.09) * pool * pool * (1.0 - body);
    s *= 1.0 - 0.5 * under * (1.0 - smoothstep(0.2, 0.8, near));
    s += vec3(0.26, 0.32, 0.38) * smoothstep(0.62, 0.95, lit) * body;       // the shine on armour
  } else {
    s *= mix(vec3(0.94, 1.0, 1.10), vec3(1.08, 1.04, 0.96), smoothstep(0.08, 0.7, lit)) * 1.08;
  }
  s += light.rgb * (field ? 0.75 : 0.6) * (1.0 - 0.6 * min(s, vec3(1.0)));
  vec2 v = uv - 0.5;
  s *= 1.0 - (field ? 0.30 : 0.12) * dot(v, v);
  float noise = fract(52.9829189 * fract(dot(vec2(p), vec2(0.06711056, 0.00583715)))) - 0.5;
  color = vec4(s + noise / 255.0, 1.0);
}`;

  // Draws on `canvas`, or null where there is no graphics chip to do it (the
  // canvas is then still free for "2d"). redraw(): the picture was lost.
  function create(canvas, force, redraw) {
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, failIfMajorPerformanceCaveat: !force });
    if (!gl) return null;
    let plain, glowing, enhancing, small, twice, full, lights, blurred, rows = 0, lost = false;
    const texture = (soft) => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, soft ? gl.LINEAR : gl.NEAREST], [gl.TEXTURE_MAG_FILTER, soft ? gl.LINEAR : gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]])
        gl.texParameteri(gl.TEXTURE_2D, k, v);
      return t;
    };
    function build(fragment, names) {
      const program = gl.createProgram();
      for (const [type, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, text);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
      }
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
      return { program, ...Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(program, n)])) };
    }
    function setUp() {
      plain = build(FRAGMENT, ["size", "scale", "flip"]);
      glowing = build(GLOW, ["size", "along"]);
      enhancing = build(ENHANCE, ["size", "glow", "small", "pitch"]);
      if (!plain) return false;
      gl.bindVertexArray(gl.createVertexArray());
      const target = (scale, soft) => ({ texture: texture(soft), scale, frame: gl.createFramebuffer() });
      small = target(1);
      twice = target(2);
      full = target(4);
      lights = target(1, true);
      blurred = target(1, true);
      rows = 0;
      return true;
    }
    if (!setUp()) return null;
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); lost = true; });
    canvas.addEventListener("webglcontextrestored", () => { lost = !setUp(); redraw(); });
    const pass = (from, w, h, scale, to) => {
      gl.useProgram(plain.program);
      gl.bindFramebuffer(gl.FRAMEBUFFER, to ? to.frame : null);
      gl.bindTexture(gl.TEXTURE_2D, from.texture);
      gl.viewport(0, 0, w * scale, h * scale);
      gl.uniform2i(plain.size, w, h);
      gl.uniform1i(plain.scale, scale);
      gl.uniform1i(plain.flip, to ? 0 : h * scale);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const glowPass = (from, to, h, x, y) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, to.frame);
      gl.bindTexture(gl.TEXTURE_2D, from.texture);
      gl.uniform2i(glowing.along, x, y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    function enhance(h, pitch) {
      gl.useProgram(glowing.program);
      gl.viewport(0, 0, 320, h);
      gl.uniform2i(glowing.size, 320, h);
      glowPass(small, lights, h, 0, 0);
      glowPass(lights, blurred, h, 1, 0);
      glowPass(blurred, lights, h, 0, 1);
      gl.useProgram(enhancing.program);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, 1280, h * 4);
      gl.uniform2i(enhancing.size, 1280, h * 4);
      gl.uniform1i(enhancing.glow, 1);
      gl.uniform1i(enhancing.small, 2);
      gl.uniform3f(enhancing.pitch, pitch[0], pitch[1], pitch[2]);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, small.texture);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, lights.texture);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, full.texture);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, null);         // they are drawn to next time
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE0);
    }
    // 320 x h RGBA pixels, on a canvas already `scale` (1, 2 or 4) times that;
    // enhanced takes 4, and is [camera x, camera y, 1 in a match] or null.
    function draw(pixels, h, scale, enhanced) {
      if (lost) return;
      if (h !== rows) {
        rows = h;
        for (const t of [small, twice, full, lights, blurred]) {
          gl.bindTexture(gl.TEXTURE_2D, t.texture);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 320 * t.scale, h * t.scale, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
          gl.bindFramebuffer(gl.FRAMEBUFFER, t.frame);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.texture, 0);
        }
      }
      gl.bindTexture(gl.TEXTURE_2D, small.texture);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 320, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      if (scale === 4) {
        const last = enhanced && glowing && enhancing;
        pass(small, 320, h, 2, twice);
        pass(twice, 640, h * 2, 2, last ? full : null);
        if (last) enhance(h, enhanced);
      } else {
        pass(small, 320, h, scale, null);
      }
    }
    return { gl, draw };
  }
  return { create };
})();
