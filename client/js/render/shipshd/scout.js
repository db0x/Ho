// Ship profile: scout (see ../shipshd.js).
import { RED, GREEN, WHITE } from './kit.js';
import { drawMeshTop } from '../lowpoly.js';
import SCOUT from '../models/scout.js';

// The low-poly model (tools/models/scout.py), a sibling of the fighter: its
// fuselage and canopy, long straight wings covered in blue glass panels -
// range, not combat - two small engine nacelles close together at the
// stern, a flat sensor dome and an antenna on the spine.
export const SCOUT_MODEL = {
  model: SCOUT,
  nozzles: [-1, 1].map(s => ({ x: -41, y: s * 6.6, z: 9.1, r: 4.2 })),
  tips: { x: -4.6, y: 34, z: -8.6 },
  strobe: { x: -47, y: 0, z: 12 }
};

export const scout = {
  r: 56,
  engines: SCOUT_MODEL.nozzles.map(e => ({ ...e, color: '#7fd8ff' })),
  lights: [
    { ...SCOUT_MODEL.tips, y: -SCOUT_MODEL.tips.y, r: 1, color: RED, off: 0 },
    { ...SCOUT_MODEL.tips, r: 1, color: GREEN, off: 0 },
    { ...SCOUT_MODEL.strobe, r: 0.8, color: WHITE, off: 1, strobe: true }
  ],
  solid: { mesh: SCOUT },
  body(ctx, color) { drawMeshTop(ctx, SCOUT, color); }
};
