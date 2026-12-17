// Ships as low-poly models: flat facets, each in one colour of a small
// palette, lit by one light - the look of the models they come from
// (tools/models/glb2js.mjs turns a .glb into a module under ./models/).
// The same model is drawn from above on a canvas (the flat icon and the
// detailed profile) and as a solid on the WebGL stage (ships3d.js).
// The two orange tones of a model carry the empire colour.

/** Palette colours that take the empire colour, and how much lighter. */
const ACCENT = { '#c46229': 0, '#d6977e': 0.42 };

/** The light: from ahead, to port, above (x bow, y starboard, z up). */
const LIGHT = norm([0.35, -0.5, 0.8]);
const AMBIENT = 0.5, DIFFUSE = 0.62;

function norm(v) { const l = Math.hypot(...v) || 1; return v.map(c => c / l); }
const hexRgb = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
function rgbOf(c) {
  if (c[0] === '#') return hexRgb(c.length === 4 ? '#' + [...c.slice(1)].map(d => d + d).join('') : c);
  const m = c.match(/[\d.]+/g);
  return m ? m.slice(0, 3).map(Number) : [160, 170, 190];
}
const bytes = (b64) => Uint8Array.from(atob(b64), ch => ch.charCodeAt(0));

const decoded = new WeakMap();
/**
 * The model unpacked, once: points in units, triangles, and per triangle its
 * colour, its normal and the height of its middle.
 */
export function meshOf(model) {
  let m = decoded.get(model);
  if (m) return m;
  const q = new Int16Array(bytes(model.points).buffer);
  const pts = Float32Array.from(q, v => v / model.q);
  const tris = new Uint16Array(bytes(model.tris).buffer);
  const cols = bytes(model.colors);
  const n = cols.length, normals = new Float32Array(n * 3), mid = new Float32Array(n * 3);
  for (let t = 0; t < n; t++) {
    const [a, b, c] = [tris[t * 3] * 3, tris[t * 3 + 1] * 3, tris[t * 3 + 2] * 3];
    const u = [pts[b] - pts[a], pts[b + 1] - pts[a + 1], pts[b + 2] - pts[a + 2]];
    const v = [pts[c] - pts[a], pts[c + 1] - pts[a + 1], pts[c + 2] - pts[a + 2]];
    // The conversion keeps the model's winding: the cross product points out
    const nn = norm([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]);
    normals.set(nn, t * 3);
    for (let k = 0; k < 3; k++) mid[t * 3 + k] = (pts[a + k] + pts[b + k] + pts[c + k]) / 3;
  }
  // Seen from above: the facets turned up, the lowest first
  const top = [];
  for (let t = 0; t < n; t++) if (normals[t * 3 + 2] > 0.02) top.push(t);
  top.sort((a, b) => mid[a * 3 + 2] - mid[b * 3 + 2]);
  m = { pts, tris, cols, normals, top, palette: model.palette };
  decoded.set(model, m);
  return m;
}

/** The palette as RGB with the empire colour in place of the accents. */
export function paletteFor(model, color) {
  const e = rgbOf(color);
  return model.palette.map((hex) => {
    if (!(hex in ACCENT)) return hexRgb(hex);
    const f = ACCENT[hex];
    return e.map(c => Math.round(c + (255 - c) * f));
  });
}

/** How much light a facet with normal n gets. */
export const lit = (nx, ny, nz) => AMBIENT + DIFFUSE * Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);

/**
 * The model from above on a canvas, in units of ship length / 100 (the
 * caller scales), bow to +x. Every facet is filled and gets a hairline of
 * its own colour, so no seam shows between neighbours.
 */
export function drawMeshTop(ctx, model, color) {
  const m = meshOf(model), pal = paletteFor(model, color), P = m.pts;
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineWidth = 0.18;
  for (const t of m.top) {
    const [a, b, c] = [m.tris[t * 3] * 3, m.tris[t * 3 + 1] * 3, m.tris[t * 3 + 2] * 3];
    const k = lit(m.normals[t * 3], m.normals[t * 3 + 1], m.normals[t * 3 + 2]);
    const rgb = pal[m.cols[t]].map(v => Math.min(255, Math.round(v * k)));
    ctx.fillStyle = ctx.strokeStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
    ctx.beginPath();
    ctx.moveTo(P[a], P[a + 1]); ctx.lineTo(P[b], P[b + 1]); ctx.lineTo(P[c], P[c + 1]);
    ctx.closePath(); ctx.fill(); ctx.stroke();
  }
  ctx.restore();
}

/**
 * The model for WebGL: every corner of every facet with its position (y to
 * port, as the stage has it), the facet's normal and its colour (0-1).
 */
export function meshVertices(model, color) {
  const m = meshOf(model), pal = paletteFor(model, color), n = m.cols.length;
  const out = new Float32Array(n * 3 * 9);
  let o = 0;
  for (let t = 0; t < n; t++) {
    const nx = m.normals[t * 3], ny = m.normals[t * 3 + 1], nz = m.normals[t * 3 + 2];
    const rgb = pal[m.cols[t]];
    for (let k = 0; k < 3; k++) {
      const p = m.tris[t * 3 + k] * 3;
      out.set([m.pts[p], -m.pts[p + 1], m.pts[p + 2], nx, -ny, nz, rgb[0] / 255, rgb[1] / 255, rgb[2] / 255], o);
      o += 9;
    }
  }
  return out;
}
