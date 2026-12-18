// Ship profile: transporter (see ../shipshd.js).
import { WHITE, RED, GREEN } from './kit.js';
import { drawMeshTop } from '../lowpoly.js';
import TRANSPORT from '../models/transport.js';

// The empire's hauler, an open cargo frame, as a low-poly model
// (tools/models/transport.py) in the fighter's surface: the scout's nose and
// cockpit at the bow, a spine with four blocks of containers round it, at
// the stern three of the fighter's nacelles - two at the flanks, one raised.

/** The model is built in the drawings' units (bow 48.6, stern -51.5) and scaled to the length 100. */
const K = 100 / 100.1, MID = -1.45;
const at = (x, y, z = 0) => ({ x: (x - MID) * K, y: y * K, z: K * z + 9 * (K - 1) });

export const TRANSPORT_MODEL = {
  model: TRANSPORT,
  nozzles: [[-13.6, 0.6, 4.4], [0, 8.6, 3.6], [13.6, 0.6, 4.4]].map(([y, z, r]) => ({ ...at(-51.5, y, z), r: r * 0.8 * K }))
};

export const transport = {
  r: 60,
  engines: TRANSPORT_MODEL.nozzles.map(e => ({ ...e, color: '#7fd8ff' })),
  lights: [
    { ...at(23.2, 0, 12.2), r: 0.9, color: WHITE, off: 0.8, strobe: true },
    { ...at(19.6, -11.4, 4.7), r: 0.8, color: RED, off: 0 },
    { ...at(19.6, 11.4, 4.7), r: 0.8, color: GREEN, off: 0 },
    { ...at(-21, -11.4, 4.7), r: 0.7, color: '#ffe8b0', off: 0.2 },
    { ...at(-21, 11.4, 4.7), r: 0.7, color: '#ffe8b0', off: 1.4 }
  ],
  solid: { mesh: TRANSPORT },
  body(ctx, color) { drawMeshTop(ctx, TRANSPORT, color); }
};
