// Ship profile: scout (see ../shipshd.js).
import { RED, GREEN, WHITE } from './kit.js';
import { drawMeshTop } from '../lowpoly.js';
import SCOUT from '../models/scout.js';

// The low-poly model (tools/models/scout.py): the shape from its template,
// the surface from the fighter. As on an A-10 the two big engines sit out
// to the sides high on the rear body, the fins on their outer flanks.
export const SCOUT_MODEL = {
  model: SCOUT,
  nozzles: [-1, 1].map(s => ({ x: -41.5, y: s * 16.1, z: 11.4, r: 5 })),
  tips: { x: -0.6, y: 31.4, z: -8.5 },
  fins: { x: -42, y: 29.8, z: 36 }
};

export const scout = {
  r: 62,
  engines: SCOUT_MODEL.nozzles.map(e => ({ ...e, color: '#7fd8ff' })),
  lights: [
    { ...SCOUT_MODEL.tips, y: -SCOUT_MODEL.tips.y, r: 1, color: RED, off: 0 },
    { ...SCOUT_MODEL.tips, r: 1, color: GREEN, off: 0 },
    { ...SCOUT_MODEL.fins, y: -SCOUT_MODEL.fins.y, r: 0.8, color: WHITE, off: 1, strobe: true },
    { ...SCOUT_MODEL.fins, r: 0.8, color: WHITE, off: 1, strobe: true }
  ],
  solid: { mesh: SCOUT },
  body(ctx, color) { drawMeshTop(ctx, SCOUT, color); }
};
