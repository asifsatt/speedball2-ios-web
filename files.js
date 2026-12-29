// Finds the game disk in what the player picked: an .adf disk image, or a .zip of
// them, or a .zip of .zips. Everything happens on the player's own device.
"use strict";
const Files = (() => {
  const DISK = 901120;
  async function inflate(data) {
    if (!window.DecompressionStream) throw new Error("This browser can't open .zip files. Unzip it in the Files app and choose the .adf inside.");
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const isZip = (d) => d.length > 22 && d[0] === 0x50 && d[1] === 0x4b && d[2] === 3 && d[3] === 4;
  function entries(d) {
    const v = new DataView(d.buffer, d.byteOffset, d.length), list = [];
    let end = d.length - 22;
    while (end >= 0 && end > d.length - 65600 && v.getUint32(end, true) !== 0x06054b50) --end;
    if (end < 0 || v.getUint32(end, true) !== 0x06054b50) throw new Error("That .zip file is damaged.");
    let at = v.getUint32(end + 16, true);
    for (let n = v.getUint16(end + 10, true); n > 0 && at + 46 <= d.length && v.getUint32(at, true) === 0x02014b50; --n) {
      const name = v.getUint16(at + 28, true), local = v.getUint32(at + 42, true), size = v.getUint32(at + 20, true), full = v.getUint32(at + 24, true);
      list.push({
        name: new TextDecoder().decode(d.subarray(at + 46, at + 46 + name)), full,
        read: async () => {
          const from = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true), data = d.subarray(from, from + size);
          return v.getUint16(at0 + 10, true) === 0 ? data : inflate(data);
        },
      });
      const at0 = at;
      at += 46 + name + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    }
    return list;
  }
  // Versions that go straight to the game come before ones with a screen of their own to get past.
  const rank = (name) => (/\[t/i.test(name) ? 8 : 0) + (/\[f/i.test(name) ? 6 : 0) + (/RZR/i.test(name) ? 4 : 0) + (/\[a\d*\]/i.test(name) ? 2 : 0) + (/CSL\]/i.test(name) ? 0 : 1);
  const holds = (d, text) => { const c = [...text].map((x) => x.charCodeAt(0)); for (let i = d.indexOf(c[0]); i >= 0; i = d.indexOf(c[0], i + 1)) if (c.every((x, j) => d[i + j] === x)) return true; return false; };

  // One file's bytes to { name, data }, the disk to play.
  async function find(name, data, depth = 0) {
    if (data.length === DISK) {
      if (!holds(data, "REVOLVER")) throw new Error("That isn't a Speedball 2 disk this page can play. The versions marked CSL work, or choose the .zip that holds them all.");
      return { name: name.replace(/^.*\//, ""), data: data.slice() };
    }
    if (!isZip(data) || depth > 2) throw new Error("Choose a Speedball 2 disk for the Amiga: an .adf file, or a .zip with one inside.");
    const list = entries(data).filter((e) => /\.(adf|zip)$/i.test(e.name) && !/__MACOSX/.test(e.name) && e.full < 64e6).sort((a, b) => rank(a.name) - rank(b.name));
    let problem = new Error("There is no Amiga disk (.adf) in that .zip.");
    for (const e of list) try { return await find(e.name, await e.read(), depth + 1); } catch (x) { problem = x; }
    throw problem;
  }
  return { find };
})();
