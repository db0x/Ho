// Turns a low-poly model (.glb, one mesh coloured from a palette texture)
// into a module the client can draw without a model loader: the points on
// the grid of 100 units of ship length (bow to +x, y to starboard as in the
// drawings, z up), the triangles, and one palette colour per triangle.
//
//   node tools/models/glb2js.mjs <model.glb> <out.js> [--up 9] [--grid -19,37.6]
//
// The model's length runs along its x axis with the bow at -x, its height
// along y (Blender's glTF export). --up moves it down by that many units, so
// the plane of the ship lies near z = 0. --grid says where the model reaches
// along x on the grid, for what is not 100 units long (the satellite); else
// it is stretched to 100 units, from -50 to 50.
import { readFileSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { basename } from 'node:path';

const [src, out, ...rest] = process.argv.slice(2);
if (!src || !out) {
  console.error('usage: node tools/models/glb2js.mjs <model.glb> <out.js> [--up 9] [--grid lo,hi]');
  process.exit(1);
}
const flag = (name, dflt) => { const i = rest.indexOf(name); return i < 0 ? dflt : rest[i + 1]; };
const up = +flag('--up', 0);
const [lo, hi] = flag('--grid', '-50,50').split(',').map(Number);

// --- glb
const glb = readFileSync(src);
if (glb.readUInt32LE(0) !== 0x46546c67) throw new Error('not a glb file');
const jsonLen = glb.readUInt32LE(12);
const gltf = JSON.parse(glb.subarray(20, 20 + jsonLen).toString('utf8'));
const bin = glb.subarray(20 + jsonLen + 8);
const prim = gltf.meshes[0].primitives[0];
const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3 };
const ARR = { 5126: Float32Array, 5123: Uint16Array, 5125: Uint32Array };
function accessor(i) {
  const a = gltf.accessors[i], v = gltf.bufferViews[a.bufferView];
  const off = bin.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0);
  const T = ARR[a.componentType];
  return new T(bin.buffer.slice(off, off + a.count * SIZE[a.type] * T.BYTES_PER_ELEMENT));
}
const P = accessor(prim.attributes.POSITION);
const UV = accessor(prim.attributes.TEXCOORD_0);
const IDX = accessor(prim.indices);

// --- the palette texture (png: 8 bit, RGB or RGBA, not interlaced)
function png(buf) {
  let w, h, type, idat = [];
  for (let o = 8; o < buf.length;) {
    const len = buf.readUInt32BE(o), kind = buf.toString('ascii', o + 4, o + 8), data = buf.subarray(o + 8, o + 8 + len);
    if (kind === 'IHDR') {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4); type = data[9];
      if (data[8] !== 8 || data[12] || ![2, 6].includes(type)) throw new Error('png: only 8 bit RGB/RGBA, not interlaced');
    } else if (kind === 'IDAT') idat.push(data);
    o += 12 + len;
  }
  const bpp = type === 6 ? 4 : 3, raw = inflateSync(Buffer.concat(idat)), px = Buffer.alloc(w * h * bpp);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (w * bpp + 1)], line = raw.subarray(y * (w * bpp + 1) + 1, (y + 1) * (w * bpp + 1));
    for (let i = 0; i < w * bpp; i++) {
      const a = i >= bpp ? px[y * w * bpp + i - bpp] : 0, b = y ? px[(y - 1) * w * bpp + i] : 0;
      const c = i >= bpp && y ? px[(y - 1) * w * bpp + i - bpp] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
      px[y * w * bpp + i] = (line[i] + pred) & 255;
    }
  }
  return { w, h, at: (x, y) => [0, 1, 2].map(k => px[(y * w + x) * bpp + k]) };
}
const img = gltf.images[0], iv = gltf.bufferViews[img.bufferView];
const tex = png(bin.subarray(iv.byteOffset || 0, (iv.byteOffset || 0) + iv.byteLength));

// --- points on the grid, shared where they coincide
let minX = Infinity, maxX = -Infinity;
for (let i = 0; i < P.length; i += 3) { minX = Math.min(minX, P[i]); maxX = Math.max(maxX, P[i]); }
const k = (hi - lo) / (maxX - minX);
const Q = 64;                    // stored in 1/64 units
const points = [], seen = new Map(), remap = [];
for (let i = 0; i < P.length / 3; i++) {
  const q = [hi - (P[i * 3] - minX) * k, P[i * 3 + 2] * k, P[i * 3 + 1] * k - up].map(v => Math.round(v * Q));
  const key = q.join();
  if (!seen.has(key)) { seen.set(key, points.length / 3); points.push(...q); }
  remap.push(seen.get(key));
}
// --- triangles and their colour: the texel under the middle of their UVs
const palette = [], colorOf = new Map(), tris = [], cols = [];
for (let t = 0; t < IDX.length; t += 3) {
  const v = [IDX[t], IDX[t + 1], IDX[t + 2]];
  const u = v.reduce((s, i) => s + UV[i * 2], 0) / 3, w = v.reduce((s, i) => s + UV[i * 2 + 1], 0) / 3;
  const px = Math.min(tex.w - 1, Math.floor((u - Math.floor(u)) * tex.w));
  const py = Math.min(tex.h - 1, Math.floor((w - Math.floor(w)) * tex.h));
  const hex = '#' + tex.at(px, py).map(c => c.toString(16).padStart(2, '0')).join('');
  if (!colorOf.has(hex)) { colorOf.set(hex, palette.length); palette.push(hex); }
  const r = v.map(i => remap[i]);
  if (r[0] === r[1] || r[1] === r[2] || r[0] === r[2]) continue;   // degenerate
  tris.push(...r);
  cols.push(colorOf.get(hex));
}
const b64 = (T, a) => Buffer.from(new T(a).buffer).toString('base64');
const js = `// Generated by tools/models/glb2js.mjs from ${basename(src)} - do not edit.
// ${points.length / 3} points, ${cols.length} triangles; points in 1/${Q} units of ship length / 100,
// bow to +x, y to starboard, z up; one palette colour per triangle.
export default {
  q: ${Q},
  palette: ${JSON.stringify(palette)},
  points: '${b64(Int16Array, points)}',
  tris: '${b64(Uint16Array, tris)}',
  colors: '${b64(Uint8Array, cols)}'
};
`;
writeFileSync(out, js);
console.log(`${out}: ${points.length / 3} points, ${cols.length} triangles, ${palette.length} colours, ${js.length} bytes`);
