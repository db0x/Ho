// Ship profile: colony ship (see ../shipshd.js).
import { RED, GREEN, WHITE, TAU } from './kit.js';
import { drawMeshTop } from '../lowpoly.js';
import COLONY from '../models/colony.js';

// A long hauler, the largest of the civilian ships, as a low-poly model
// (tools/models/colony.py) in the fighter's surface: a deep hull from the
// armoured bow to the stern block with the bridge and three engines - and on
// its back three biospheres, the hallmark of the settler ship: parks of
// meadows, woods and a lake in their collars, each under a vault of glass.
// The model holds the parks; the glass is drawn over them - from above as a
// gloss and a bright rim, in space as real vaults (ships3d.js).
/** The biospheres from stern to bow: position, radius, and how far its park is turned. */
export const DOMES = [[-26.5, 10, 2.1], [-3.5, 13.3, -0.9], [21, 11, 0.5]];
/** How high the parks lie in their collars. */
const PARK_Z = 3.2;

export const COLONY_MODEL = {
  model: COLONY,
  nozzles: [{ x: -50, y: 0, z: -3, r: 5.2 }, { x: -49, y: -8.6, z: -3, r: 3.6 }, { x: -49, y: 8.6, z: -3, r: 3.6 }]
};

/** The vault of glass over a park, seen from above: a few ribs, shade towards the rim, a gloss. */
export function vault(ctx, x, R) {
  ctx.save();
  ctx.beginPath(); ctx.arc(x, 0, R, 0, TAU); ctx.clip();
  ctx.strokeStyle = 'rgba(230,250,255,.34)'; ctx.lineWidth = Math.max(0.35, R * 0.03);
  for (const k of [0.34, 0.72]) {
    ctx.beginPath(); ctx.ellipse(x, 0, R, R * k, 0, 0, TAU); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(x, 0, R * k, R, 0, 0, TAU); ctx.stroke();
  }
  const rim = ctx.createRadialGradient(x, 0, R * 0.62, x, 0, R);
  rim.addColorStop(0, 'rgba(0,25,35,0)'); rim.addColorStop(1, 'rgba(0,25,35,.45)');
  ctx.fillStyle = rim; ctx.fillRect(x - R, -R, R * 2, R * 2);
  ctx.fillStyle = 'rgba(255,255,255,.45)';
  ctx.beginPath(); ctx.ellipse(x - R * 0.22, -R * 0.55, R * 0.5, R * 0.17, -0.25, 0, TAU); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.75)';
  ctx.beginPath(); ctx.ellipse(x - R * 0.46, -R * 0.4, R * 0.1, R * 0.06, -0.6, 0, TAU); ctx.fill();
  ctx.restore();
  ctx.lineWidth = Math.max(0.5, R * 0.07); ctx.strokeStyle = 'rgba(205,250,255,.9)';
  ctx.beginPath(); ctx.arc(x, 0, R, 0, TAU); ctx.stroke();
}

export const colony = {
  r: 64,
  engines: COLONY_MODEL.nozzles.map(e => ({ ...e, color: '#8fdcff' })),
  lights: [
    { x: DOMES[1][0], y: -DOMES[1][1] - 2.4, z: 3.6, r: 0.9, color: RED, off: 0 },
    { x: DOMES[1][0], y: DOMES[1][1] + 2.4, z: 3.6, r: 0.9, color: GREEN, off: 0 },
    { x: 49, y: 0, z: 0.2, r: 0.9, color: WHITE, off: 1.4, strobe: true },
    { x: -40, y: 0, z: 5.2, r: 0.8, color: WHITE, off: 0.4, strobe: true }
  ],
  solid: { mesh: COLONY, domes: DOMES.map(([x, R]) => ({ x, y: 0, r: R, h: R * 0.72, z: PARK_Z })) },
  body(ctx, color) {
    drawMeshTop(ctx, COLONY, color);
    for (const [x, R] of DOMES) vault(ctx, x, R);
  }
};
