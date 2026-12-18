// Ship profile: destroyer - the carrier (see ../shipshd.js).
import { RED, GREEN, WHITE } from './kit.js';
import { drawMeshTop } from '../lowpoly.js';
import CARRIER from '../models/carrier.js';

// The capital ship as a low-poly model (tools/models/carrier.py): the shape
// of the drawings, the surface of the fighter. In front a broad head whose
// flanks curve out backwards, a ribbed deck set into it; behind it the
// taller midsection with its raised spine, the emblem and gun turrets all
// along; at the stern two engine nacelles with machinery in between. Far
// out on the sides two landing decks, open at both ends, held by three
// cross struts. The empire colour: a band across the head, marks at its
// tip and at the front corners of the landing decks, the emblem's ring.

/** The model is built in the drawings' units (bow 52.2, stern -38) and scaled to the length 100. */
const K = 100 / 90.2, MID = 7.1;
const at = (x, y, z = 0) => ({ x: (x - MID) * K, y: y * K, z: K * z + 9 * (K - 1) });

export const CARRIER_MODEL = {
  model: CARRIER,
  nozzles: [
    { ...at(-38, -6.6), r: 3.2 * K }, { ...at(-38, 6.6), r: 3.2 * K },
    { ...at(-35.5, -1.5), r: 1.2 * K }, { ...at(-35.5, 1.5), r: 1.2 * K }
  ]
};

export const destroyer = {
  r: 58,
  engines: CARRIER_MODEL.nozzles.map(e => ({ ...e, color: '#8fd0ff' })),
  lights: [
    { ...at(16.6, -19.4, 0), r: 0.7, color: RED, off: 0 },
    { ...at(16.6, 19.4, 0), r: 0.7, color: GREEN, off: 0 },
    { ...at(-32.5, 0, 2.2), r: 0.6, color: WHITE, off: 1.4, strobe: true }
  ],
  solid: { mesh: CARRIER },
  body(ctx, color) { drawMeshTop(ctx, CARRIER, color); }
};
