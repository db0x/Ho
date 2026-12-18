// Ship profile: tanker (see ../shipshd.js).
import { WHITE, RED, GREEN } from './kit.js';
import { drawMeshTop } from '../lowpoly.js';
import TANKER from '../models/tanker.js';

// The biggest of the empire's ships as a low-poly model
// (tools/models/tanker.py) in the fighter's surface: two huge tanks with
// domed ends, straps, valve caps, a band in the empire colour and a warning
// field, held by pipes to the spine between them. At its bow the scout's
// nose with a canopy only the fighter's size, at its stern one of the
// fighter's nacelles, huge.

/** The model is built in the drawings' units (bow 46, stern -58) and scaled to the length 100. */
const K = 100 / 104, MID = -6;
const at = (x, y, z = 0) => ({ x: (x - MID) * K, y: y * K, z: K * z + 9 * (K - 1) });

export const TANKER_MODEL = {
  model: TANKER,
  nozzles: [{ ...at(-58, 0, 0.4), r: 7.6 * 0.8 * K }]
};

export const tanker = {
  r: 60,
  engines: TANKER_MODEL.nozzles.map(e => ({ ...e, color: '#7fd8ff' })),
  lights: [
    { ...at(30, -39.2, 0), r: 1, color: RED, off: 0 },
    { ...at(30, 39.2, 0), r: 1, color: GREEN, off: 0 },
    { ...at(30, 2.1, 11.2), r: 0.8, color: WHITE, off: 2, strobe: true }
  ],
  solid: { mesh: TANKER },
  body(ctx, color) { drawMeshTop(ctx, TANKER, color); }
};
