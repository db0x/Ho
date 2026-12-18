// Ship profile: satellite (see ../shipshd.js).
import { RED, GREEN, WHITE } from './kit.js';
import { drawMeshTop } from '../lowpoly.js';
import SATELLITE from '../models/satellite.js';

// The low-poly model (tools/models/satellite.py), Mk I: a guard platform, not
// a radio satellite. A hexagonal core with a band in the empire colour, the
// turret on it with one long barrel along +x, two rectangular solar wings on
// struts, their tips in the empire colour, a sensor dish behind.
export const SATELLITE_MODEL = {
  model: SATELLITE,
  wingtips: { x: 0, y: 48.4, z: 1.2 },
  turret: { x: 0, y: 0, z: 11.5 },
  dish: { x: -19, y: 0, z: 0 },
  map: 1.4
};

export const satellite = {
  r: 52,
  engines: [],
  lights: [
    { ...SATELLITE_MODEL.wingtips, y: -SATELLITE_MODEL.wingtips.y, r: 0.9, color: RED, off: 0 },
    { ...SATELLITE_MODEL.wingtips, r: 0.9, color: GREEN, off: 0 },
    { ...SATELLITE_MODEL.turret, r: 0.8, color: WHITE, off: 0.3, strobe: true }
  ],
  solid: { mesh: SATELLITE },
  body(ctx, color) { drawMeshTop(ctx, SATELLITE, color); }
};
