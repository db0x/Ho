// Star map: camera, background, planets, fleets, course lines.
import { ownerColor } from '../owners.js';
import { drawPlanet, planetRadius, planetThumb, planetLabels, label, orbitScale } from './planets.js';
import { drawShip, drawTrail, drawFleetShips, fleetScale, drawPlanetStation, drawPlanetWreck, WRECK_COLOR } from './ships.js';
import { drawFleetSolid } from './shipsprites.js';

// The fleets as solids (shipsprites.js), seen this far from straight above.
const SOLID_POSE = { tilt: 0.5 };
import { dist, tempColor, rgb, holeZone, route, routeLength, reachOutline, supplyDistance, cutOff, travelDistance, WORMHOLE, meteorMeet, oreOf } from '../../shared/rules.js';
import { drawMeteor, drawMeteorCourse, meteorRadius, meteorLines, METEOR_MIN_PX, METEOR_COLOR, drawThreatCourse, drawThreatHalo, drawImpactTarget, drawImpactFx, IMPACT_MS } from './meteors.js';
import { suppliesMe } from '../allies.js';
import { t } from '../i18n.js';
import {
  glowSprite, drawBlackHole, drawHoleZone, HOLE_SCALE, HOLE_MIN_PX, STAR_ALPHA, drawHexShield, SHIELD_MIN, shieldShow, FOCUS_DIM,
  drawWormhole, drawWormLink, WORMHOLE_MIN_PX
} from './fx.js';
import { BattleFx } from './battlefx.js';
import {
  orbitSlots, fanOut, courseStyle, arrowHead, midpoint, courseTarget, isMouth, portalsOf, nearestPlanet
} from './courses.js';

const ORBIT_R = 20;
// A wormhole that appears unfolds over this long.
export const HOLE_OPEN_MS = 1600;

// The sky is built in tiles instead of once for a fixed galaxy size - that
// way it grows along with the map. At low zoom a coarser level is used so
// there are always about the same number of stars on screen.
const SKY_TILE = 900;
// Three star layers instead of one cloud: many small ones far back, few big
// ones in front. Each drifts past at its own pace - together that gives the
// calm depth a static star field lacks.
const SKY_LAYERS = [
  { p: 0.45, n: 20, r: 1 },
  { p: 0.70, n: 8, r: 2 },
  { p: 1.00, n: 4, r: 3 }
];
const DRIFT_PX = 7;        // pixels per second on the frontmost layer

/** Randomness that depends only on the tile - the same sky on every visit. */
function tileRng(level, layer, tx, ty) {
  let h = Math.imul(tx | 0, 0x27d4eb2d) ^ Math.imul(ty | 0, 0x165667b1)
    ^ Math.imul(level + 1, 0x9e3779b1) ^ Math.imul(Math.round(layer * 100), 0x85ebca6b);
  h = (h ^ (h >>> 15)) >>> 0;
  return () => {
    h = (h + 0x6D2B79F5) | 0;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const nebCache = new Map();
/** Nebula once per hue into a small canvas; blitting it scaled is cheaper
 *  than a large gradient per frame. */
function nebulaSprite(hue) {
  let cv = nebCache.get(hue);
  if (cv) return cv;
  const S = 256;
  cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d');
  const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grad.addColorStop(0, `hsla(${hue},72%,58%,0.105)`);
  grad.addColorStop(0.5, `hsla(${hue},70%,46%,0.045)`);
  grad.addColorStop(1, 'hsla(0,0%,0%,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  nebCache.set(hue, cv);
  return cv;
}

export class MapView {
  constructor(canvas) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.cam = { x: 0, y: 0, zoom: 1 };
    this.view = null;
    this.hit = [];
    this.hover = null;
    this.focusMine = false;     // key held: everything not yours steps back
    this.selection = null;     // {type:'planet'|'fleet', id}
    this.showNames = true;
    this.showRange = false;
    this.showTerritory = true;
    this.showStars = true;
    this.phase = 0;
    this.onSelect = () => {};
    this.onOrder = () => {};
    this.onHoverChange = () => {};
    this._activeUntil = 0;
    this._tiles = new Map();
    this.battleFx = new BattleFx();
    this.impacts = [];
    this._bind();
    this.resize();
  }

  // ------------------------------------------------------------- Camera
  /** Pixel density of the map: the screen's (at most 2), 1 with "Fewer effects". */
  targetDpr() { return this.lite ? 1 : Math.min(2, window.devicePixelRatio || 1); }

  resize() {
    const dpr = this.targetDpr();
    // Cached, because every access to clientWidth forces a layout
    // recalculation - and w2s() asks for it hundreds of times per frame.
    this._w = this.cv.clientWidth;
    this._h = this.cv.clientHeight;
    this.cv.width = Math.round(this._w * dpr);
    this.cv.height = Math.round(this._h * dpr);
    this.dpr = dpr;
    this._bg = null;
  }

  get w() { return this._w; }
  get h() { return this._h; }

  /** Request the full frame rate - input, new view, moving camera. */
  poke(ms = 700) { this._activeUntil = performance.now() + ms; }
  get busy() { return performance.now() < this._activeUntil; }

  /** Let the battles of the last turn flash at their worlds. */
  playBattles(list, you) {
    this.battleFx.start(list, you);
    this.poke(this.battleFx.remaining() + 100);
  }

  /** A meteor struck these worlds in the last turn: flash, shockwave, debris. */
  playImpacts(planetIds) {
    const now = performance.now();
    // After the turn banner (main.js showTurnBanner, 1.1 s) - not hidden behind it.
    const starts = planetIds.map((id) => {
      const t0 = now + 1000 + this.impacts.length * 400;
      this.impacts.push({ planetId: id, t0 });
      return { planetId: id, delay: t0 - now };
    });
    this.poke(IMPACT_MS + 1000 + this.impacts.length * 400 + 200);
    // When each one flashes, from now in ms - for the sound (main.js).
    return starts;
  }

  /** When the battle at this place starts or ends on the map - null if none plays there. */
  battleMoment(where, when) { return this.battleFx.moment(where, when); }

  w2s(x, y) {
    return [(x - this.cam.x) * this.cam.zoom + this.w / 2, (y - this.cam.y) * this.cam.zoom + this.h / 2];
  }
  s2w(sx, sy) {
    return [(sx - this.w / 2) / this.cam.zoom + this.cam.x, (sy - this.h / 2) / this.cam.zoom + this.cam.y];
  }

  fit(padding = 90) {
    if (!this.view) return;
    const g = this.view.galaxy;
    // Bounds instead of dimensions: the map grows, coordinates can become negative.
    const x0 = g.minX ?? 0, y0 = g.minY ?? 0;
    const x1 = g.maxX ?? g.width, y1 = g.maxY ?? g.height;
    const zx = (this.w - padding * 2) / Math.max(1, x1 - x0);
    const zy = (this.h - padding * 2 - 90) / Math.max(1, y1 - y0);
    this.cam.zoom = Math.max(0.04, Math.min(zx, zy));
    this.cam.x = (x0 + x1) / 2;
    this.cam.y = (y0 + y1) / 2;
    this.poke();
  }

  /** Point of view on a world or fleet - in the plane z does not count. */
  /**
   * Bring a world into view. `free` is the visible rectangle {w, h}: if a
   * sheet lies over the map, the world should land in the center of the
   * *free* part and not behind it.
   */
  focus(p, free) {
    if (!p) return;
    this.centerOn(p.x, p.y);
    const w = free?.w ?? this.w, h = free?.h ?? this.h;
    this.cam.x += (this.w - w) / 2 / this.cam.zoom;
    this.cam.y += (this.h - h) / 2 / this.cam.zoom;
    this.poke();
  }

  centerOn(x, y, zoom) {
    this.cam.x = x; this.cam.y = y;
    if (zoom) this.cam.zoom = zoom;
    this.poke();
  }

  zoomBy(f, sx = this.w / 2, sy = this.h / 2) {
    const [wx, wy] = this.s2w(sx, sy);
    this.cam.zoom = Math.max(0.04, Math.min(3.2, this.cam.zoom * f));
    const [nx, ny] = this.s2w(sx, sy);
    this.cam.x += wx - nx;
    this.cam.y += wy - ny;
    this.poke();
  }

  /** Only your own worlds and fleets at full strength - everything else at half. */
  setFocusMine(on) {
    if (this.focusMine === !!on) return;
    this.focusMine = !!on;
    this._skyKey = null;
  }

  /** Alpha for something belonging to owner while the focus is on. */
  dim(owner) {
    return this.focusMine && owner !== this.view?.you ? FOCUS_DIM : 1;
  }

  setView(view) {
    const first = !this.view;
    this.view = view;
    this.poke(900);
    if (noteMouths(this, view, first)) this.poke(HOLE_OPEN_MS + 200);
    if (noteRifts(this, view)) this.poke(RIFT_MS + 200);
    if (first) {
      this.fit();
      // Spectators have no homeworld - for them the overall view stays.
      const home = view.me ? view.planets.find(p => p.id === view.me.homeworld) : null;
      if (home) this.centerOn(home.x, home.y, Math.max(0.95, Math.min(1.4, this.cam.zoom * 3)));
    }
  }

  /** Tile level: the further zoomed out, the larger the tiles. */
  skyLevel() {
    return Math.max(0, Math.min(9, Math.round(Math.log2(0.9 / Math.max(0.01, this.cam.zoom)))));
  }

  /** Stars of a tile on one of the three layers. */
  skyTile(level, li, tx, ty) {
    const key = `s${level}|${li}|${tx}|${ty}`;
    const hit = this._tiles.get(key);
    if (hit) return hit;
    const size = SKY_TILE * (1 << level);
    const rnd = tileRng(level, li + 1, tx, ty);
    const L = SKY_LAYERS[li];
    const stars = [];
    // Keep twice as many: the zoom decides how many of them are drawn (see
    // drawStars) - that keeps the density the same across all tile levels.
    for (let i = 0; i < L.n * 2; i++) {
      stars.push({
        x: (tx + rnd()) * size, y: (ty + rnd()) * size,
        r: Math.max(1, Math.round(L.r)),
        a: 0.3 + rnd() * 0.65,
        tw: rnd() * Math.PI * 2
      });
    }
    if (this._tiles.size > 1200) this._tiles.clear();
    this._tiles.set(key, stars);
    return stars;
  }

  /** Nebulae are fixed in the map and do not drift along. */
  nebTile(level, tx, ty) {
    const key = `n${level}|${tx}|${ty}`;
    const hit = this._tiles.get(key);
    if (hit !== undefined) return hit;
    const size = SKY_TILE * (1 << level);
    const rnd = tileRng(level, 99, tx, ty);
    const neb = rnd() < 0.2
      ? {
        x: (tx + rnd()) * size, y: (ty + rnd()) * size,
        r: size * (0.35 + rnd() * 0.45),
        hue: [200, 265, 320, 180][Math.floor(rnd() * 4)]
      } : null;
    this._tiles.set(key, neb);
    return neb;
  }

  /** Calls fn for every visible tile (without parallax). */
  forSkyTiles(level, fn) {
    const size = SKY_TILE * (1 << level);
    const z = Math.max(0.0001, this.cam.zoom);
    const hw = (this.w / 2) / z, hh = (this.h / 2) / z;
    const x0 = Math.floor((this.cam.x - hw) / size), x1 = Math.floor((this.cam.x + hw) / size);
    const y0 = Math.floor((this.cam.y - hh) / size), y1 = Math.floor((this.cam.y + hh) / size);
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) fn(this.nebTile(level, tx, ty));
    }
  }

  /**
   * Starry sky: three layers drifting past evenly. The shift happens in world
   * coordinates so the tiles move along - on screen that gives each layer a
   * different pace, faster in front than at the back.
   */
  drawStars(ctx) {
    const level = this.skyLevel();
    const size = SKY_TILE * (1 << level);
    const z = this.cam.zoom;
    const cx = this.w / 2, cy = this.h / 2;
    const drift = (this.phase * DRIFT_PX) / Math.max(0.02, z);
    // The tile level jumps in steps of two, so the number of visible tiles
    // jumps in steps of four. This share compensates for that.
    const q = ((1 << level) * z) / 0.9;
    const share = Math.max(0.1, Math.min(1, (q * q) / 2));
    const buckets = this._buckets || (this._buckets = Array.from({ length: 12 }, () => []));
    for (const b of buckets) b.length = 0;

    for (let li = 0; li < SKY_LAYERS.length; li++) {
      const zl = z * SKY_LAYERS[li].p;
      const camY = this.cam.y + drift;
      const hw = (this.w / 2) / zl, hh = (this.h / 2) / zl;
      const x0 = Math.floor((this.cam.x - hw) / size), x1 = Math.floor((this.cam.x + hw) / size);
      const y0 = Math.floor((camY - hh) / size), y1 = Math.floor((camY + hh) / size);
      for (let ty = y0; ty <= y1; ty++) {
        for (let tx = x0; tx <= x1; tx++) {
          const tile = this.skyTile(level, li, tx, ty);
          const take = Math.max(1, Math.round(tile.length * share));
          for (let i = 0; i < take; i++) {
            const s = tile[i];
            const px = (s.x - this.cam.x) * zl + cx;
            const py = (s.y - camY) * zl + cy;
            if (px < 0 || py < 0 || px > this.w || py > this.h) continue;
            const tw = 0.8 + 0.2 * Math.sin(this.phase * 1.4 + s.tw);
            // Whole pixels: without subpixels there is no smoothing, and the
            // dots are as sharp as in the original.
            buckets[Math.max(0, Math.min(11, Math.floor(s.a * tw * 12)))]
              .push(px | 0, py | 0, s.r);
          }
        }
      }
    }
    // One path per brightness level instead of one call per star - that saves
    // the rasterizer hundreds of individual shapes per frame.
    for (let k = 0; k < 12; k++) {
      const arr = buckets[k];
      if (!arr.length) continue;
      ctx.fillStyle = STAR_ALPHA[k];
      ctx.beginPath();
      for (let i = 0; i < arr.length; i += 3) ctx.rect(arr[i], arr[i + 1], arr[i + 2], arr[i + 2]);
      ctx.fill();
    }
  }

  // ------------------------------------------------------------- Drawing
  draw(dt) {
    this.phase += dt;
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (!this.view) {
      ctx.fillStyle = '#04060f';
      ctx.fillRect(0, 0, this.w, this.h);
      return;
    }
    // Opaque sky - clears the image, so a clearRect is unnecessary.
    this.drawBackdrop();
    this.hit = [];

    const v = this.view;
    const colorOf = id => ownerColor(v, id);

    // Range circles for the selected fleet
    const selFleet = this.selection?.type === 'fleet'
      ? v.fleets.find(f => f.id === this.selection.id) : null;
    if ((this.showRange || selFleet) && selFleet?.mine) {
      const range = selFleet.stats.range || 0;
      // Outline instead of a circle: at the black hole the fleet reaches less
      // far because it has to go around. A full circle would show worlds as
      // reachable that the server then rejects.
      const bases = v.planets.filter(p => suppliesMe(v, p.owner) && p.pop > 0.5);
      const home = bases.map(p => ({ center: p, outline: this.reachArea(p, range) }));
      // All areas together form one surface: same tint everywhere, dashed
      // line only along its outer edge.
      this.drawUnion(ctx, home, 'rgba(70,125,210,0.06)', 'rgba(120,180,255,.3)');
      // Beyond a known wormhole the supply reaches as far as is left after
      // the way to its mouth.
      const far = farSide(v, selFleet).map(({ mouth, left }) => ({ center: mouth, outline: this.reachArea(mouth, left) }));
      this.drawUnion(ctx, far, 'rgba(176,112,255,0.05)', 'rgba(190,150,255,.3)');
      // Cut off from all supply (shared/rules.js cutOff): the fleet's own
      // range around where it is - in warm amber, it lives on what it carries.
      const zone = holeZone(v.galaxy);
      if (cutOff(bases, selFleet, range, zone, portalsOf(v))) {
        const outline = this.reachArea({ id: `${selFleet.id}@${Math.round(selFleet.x)},${Math.round(selFleet.y)}`,
          x: selFleet.x, y: selFleet.y, z: selFleet.z || 0 }, range);
        this.drawUnion(ctx, [{ center: selFleet, outline }], 'rgba(255,170,80,0.08)', 'rgba(255,190,110,.75)');
      }
    }

    this.drawMouths(ctx, v);
    this.drawRifts(ctx, v);
    this.drawMeteors(ctx, v);

    // Where every fleet stands on screen - in orbit on the side of its course.
    const zone = holeZone(v.galaxy);
    const fleetSize = fleetScale(this.cam.zoom);
    const spots = this.fleetSpots(v, zone, fleetSize);

    // Course lines - from the ship, around the black hole the way it is
    // flown, with an arrowhead at the target. The fleet in focus (selected
    // or under the pointer) on top and in bold, the others step back.
    const focusId = this.hover?.type === 'fleet' ? this.hover.id
      : this.selection?.type === 'fleet' ? this.selection.id : null;
    this._eta = null;
    const moving = v.fleets.filter(f => courseTarget(v, f))
      .sort((a, b) => (a.id === focusId) - (b.id === focusId));
    for (const f of moving) {
      const target = courseTarget(v, f);
      const spot = spots.get(f.id);
      const path = route(f, target, zone);
      const pts = [[spot.x, spot.y], ...path.map(w => this.w2s(w.x, w.y))];
      const [bx, by] = pts[pts.length - 1];
      const st = courseStyle(f, focusId);
      const tr = target.heading ? 0 : isMouth(target) ? this.mouthRadius() * 0.7 + 6 : planetRadius(target) * this.cam.zoom + 15;
      // Only the direction known (fog of war): fine dots, a little fainter.
      ctx.globalAlpha = this.dim(f.owner) * (target.heading ? 0.75 : 1);
      ctx.save();
      ctx.strokeStyle = st.color;
      ctx.lineWidth = st.width;
      ctx.setLineDash(target.heading ? [2, 4] : [6, 5]);
      ctx.lineDashOffset = -this.phase * 22;
      ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
      for (const [wx, wy] of pts.slice(1)) ctx.lineTo(wx, wy);
      ctx.stroke();
      ctx.restore();
      // The arrowhead marks the target - a ring around it would only double
      // the selection ring.
      const [fx, fy] = pts[pts.length - 2];
      arrowHead(ctx, fx, fy, bx, by, tr, st.hot ? 11 : 8, st.color);
      ctx.globalAlpha = 1;
      // Turns until arrival for your own fleet in focus - drawn last, above the worlds.
      if (st.hot && f.mine && f.stats?.speed > 0) {
        const turns = Math.max(1, Math.ceil(routeLength(f, path) / f.stats.speed));
        this._eta = { at: midpoint(pts), text: t('word.turns', { n: turns, count: turns }) };
      }
    }

    // Planets
    const z = this.cam.zoom;
    const labels = [];
    for (const p of v.planets) {
      const [sx, sy] = this.w2s(p.x, p.y);
      const r = planetRadius(p) * z;
      if (sx < -80 || sy < -80 || sx > this.w + 80 || sy > this.h + 80) continue;
      const alpha = this.dim(p.owner);
      ctx.globalAlpha = alpha;
      drawPlanet(ctx, p, sx, sy, z, {
        scale: z,
        ownerColor: p.owner ? colorOf(p.owner) : null,
        selected: this.selection?.type === 'planet' && this.selection.id === p.id,
        hovered: this.hover?.type === 'planet' && this.hover.id === p.id,
        showName: false
      });
      if (this.showNames) labels.push(...planetLabels(p, sx, sy, z, planetRadius(p) * z).map(l => ({ ...l, alpha })));
      this.hit.push({ type: 'planet', id: p.id, x: sx, y: sy, r: Math.max(12, r + 6) });

      // Orbital defense: a few satellites circle individually, from
      // SHIELD_MIN on they close ranks into a shield around the world.
      if (p.defenses >= SHIELD_MIN) {
        ctx.globalAlpha = alpha * shieldShow(p);
        drawHexShield(ctx, sx, sy, r * 1.14 + 20 * orbitScale(z), this.phase + p.id, 1, colorOf(p.owner));
        ctx.globalAlpha = alpha;
        this.badge(ctx, sx + r + 16, sy - r - 10, '×' + p.defenses, colorOf(p.owner));
      } else if (p.defenses > 0) {
        const n = p.defenses;
        for (let i = 0; i < n; i++) {
          const a = this.phase * 0.25 + i * (Math.PI * 2 / n);
          const sc = orbitScale(z);
          const orr = r * 1.14 + 20 * sc;
          drawShip(ctx, {
            type: 'satellite', x: sx + Math.cos(a) * orr, y: sy + Math.sin(a) * orr,
            angle: a + Math.PI / 2, len: 19 * sc,
            color: colorOf(p.owner), phase: this.phase + i
          });
        }
      }
      // The station is a ring around its world and part of it: a click on
      // its yard, which stands out beyond the world's own disc, picks the world.
      const st = p.owner ? drawPlanetStation(ctx, p, sx, sy, r, orbitScale(z), colorOf(p.owner), this.phase) : null;
      if (st) this.hit.push({ type: 'planet', id: p.id, x: st.x, y: st.y, r: st.r });
      // The wreck of an alien carrier tumbles in the orbit; a click on it picks the world.
      const wr = drawPlanetWreck(ctx, p, sx, sy, r, orbitScale(z), this.phase);
      if (wr) this.hit.push({ type: 'planet', id: p.id, x: wr.x, y: wr.y, r: wr.r });
      ctx.globalAlpha = 1;
    }

    // Fleets
    for (const f of v.fleets) {
      ctx.globalAlpha = this.dim(f.owner);
      const inOrbit = f.at !== null && f.at !== undefined;
      const col = colorOf(f.owner);
      const lead = leadType(f);
      const scale = fleetSize;
      if (inOrbit) {
        const spot = spots.get(f.id);
        if (!spot) continue;
        const { x, y, idx } = spot;
        const o = { x, y, angle: spot.heading, len: 24 * scale, color: col, phase: this.phase + idx };
        if (this.lite || !drawFleetSolid(ctx, o, f, lead, SOLID_POSE)) drawFleetShips(ctx, o, f, lead);
        const n = f.ships ? f.ships.length : f.count;
        if (n > 1) this.badge(ctx, x + 13 * scale, y - 11 * scale, '×' + n, col);
        if (this.selection?.type === 'fleet' && this.selection.id === f.id) this.ringAt(ctx, x, y, 16 * scale);
        this.hit.push({ type: 'fleet', id: f.id, x, y, r: 14 * scale });
      } else {
        const spot = spots.get(f.id);
        const sx = spot.x, sy = spot.y, ang = spot.heading;
        drawTrail(ctx, sx, sy, ang, 46 * scale, col);
        const o = { x: sx, y: sy, angle: ang, len: 26 * scale, color: col, phase: this.phase };
        if (this.lite || !drawFleetSolid(ctx, o, f, lead, SOLID_POSE)) drawFleetShips(ctx, o, f, lead);
        const n = f.ships ? f.ships.length : f.count;
        if (n > 1) this.badge(ctx, sx + 15 * scale, sy - 12 * scale, '×' + n, col);
        if (this.selection?.type === 'fleet' && this.selection.id === f.id) this.ringAt(ctx, sx, sy, 17 * scale);
        this.hit.push({ type: 'fleet', id: f.id, x: sx, y: sy, r: 15 * scale });
      }
    }
    ctx.globalAlpha = 1;

    this.drawThreats(ctx, v);
    this.battleFx.draw(ctx, performance.now(), (id, at) => {
      if (at) {
        // In open space: a small spot to circle around, no world, no shield.
        const [sx, sy] = this.w2s(at.x, at.y);
        if (sx < -200 || sy < -200 || sx > this.w + 200 || sy > this.h + 200) return null;
        return { x: sx, y: sy, r: 5 * Math.max(0.6, z), s: Math.max(0.55, Math.min(1.8, 0.7 + z * 0.45)), shieldR: 0, shielded: false };
      }
      const p = v.planets[id];
      if (!p) return null;
      const [sx, sy] = this.w2s(p.x, p.y);
      if (sx < -200 || sy < -200 || sx > this.w + 200 || sy > this.h + 200) return null;
      return { x: sx, y: sy, r: planetRadius(p) * z, s: Math.max(0.55, Math.min(1.8, 0.7 + z * 0.45)),
        shieldR: planetRadius(p) * z * 1.14 + 20 * orbitScale(z), shielded: p.defenses >= SHIELD_MIN };
    }, colorOf);

    // Fog of war over everything out of sensor reach - the names stay readable above it.
    this.drawFog(ctx);

    // Labels last, so ships in orbit do not cover them
    for (const l of labels) {
      ctx.globalAlpha = l.alpha;
      label(ctx, l.text, l.x, l.y, l.color, z, l.size);
    }
    ctx.globalAlpha = this.dim(null);
    const bh = v.galaxy.blackHole;
    if (bh && this.showNames) {
      const [bx, by] = this.w2s(bh.x, bh.y);
      const br = Math.max(HOLE_MIN_PX, bh.r * z * HOLE_SCALE);
      label(ctx, bh.name, bx, by + br * 1.5 + 11, '#9ec8f5', z, 12.5);
    }
    ctx.globalAlpha = 1;

    if (this._eta) this.badge(ctx, this._eta.at[0], this._eta.at[1], this._eta.text, '#ffd877', true);

    // Course preview for the selected fleet
    if (selFleet?.mine && ['planet', 'station', 'hole'].includes(this.hover?.type)) {
      const target = this.hover.type === 'hole' ? v.wormholes?.find(m => m.id === this.hover.id)
        : this.view.planets[this.hover.id];
      const src = selFleet.at != null ? this.view.planets[selFleet.at] : selFleet;
      if (target && src && target.id !== selFleet.at) {
        // From the ship, like the course lines.
        const sp = spots.get(selFleet.id);
        const [ax, ay] = sp ? [sp.x, sp.y] : this.w2s(src.x, src.y);
        const path = route(src, target, holeZone(this.view.galaxy));
        const speed = selFleet.stats.speed || 1;
        const turns = Math.max(1, Math.ceil(routeLength(src, path) / speed));
        ctx.save();
        ctx.strokeStyle = 'rgba(255,255,255,.35)';
        ctx.lineWidth = 1; ctx.setLineDash([3, 4]);
        ctx.beginPath(); ctx.moveTo(ax, ay);
        for (const w of path) { const [wx, wy] = this.w2s(w.x, w.y); ctx.lineTo(wx, wy); }
        ctx.stroke();
        ctx.setLineDash([]);
        // Badge at the middle of the path, not at the middle of the straight line
        const mid = path[Math.floor(path.length / 2)];
        const [mx, my] = path.length > 1 ? this.w2s(mid.x, mid.y)
          : [(ax + this.w2s(target.x, target.y)[0]) / 2, (ay + this.w2s(target.x, target.y)[1]) / 2];
        this.badge(ctx, mx, my, t('word.turns', { n: turns, count: turns }), '#ffd877', true);
        ctx.restore();
      }
    }

    if (this.hover?.type === 'planet' || this.hover?.type === 'station') this.tooltip(ctx, this.view.planets[this.hover.id]);
    if (this.hover?.type === 'hole') {
      const m = v.wormholes?.find(x => x.id === this.hover.id);
      if (m) this.tooltipAt(ctx, ...this.w2s(m.x, m.y), this.mouthRadius() * 0.7, t('hole.name'), mouthLines(v, m));
    }
    if (this.hover?.type === 'meteor') {
      const m = v.meteors?.find(x => x.id === this.hover.id);
      if (m) {
        if (selFleet?.mine && !v.spectator) this.catchPreview(ctx, selFleet, m, spots.get(selFleet.id));
        this.tooltipAt(ctx, ...this.w2s(m.x, m.y), Math.max(METEOR_MIN_PX, meteorRadius(m) * this.cam.zoom),
          t('meteor.name'), meteorLines(m, m.impact != null ? v.planets[m.impact] : null));
      }
    }
  }

  /**
   * Meteors: the course ahead first, faint (bright for the one selected or
   * under the pointer), then the rock with its tail. They belong to nobody.
   */
  drawMeteors(ctx, v) {
    const list = v.meteors || [];
    if (!list.length) return;
    const z = this.cam.zoom;
    const toScreen = (p) => this.w2s(p.x, p.y);
    ctx.globalAlpha = this.dim(null);
    const now = performance.now() / 1000;
    for (const m of list) {
      // On a collision course: in alarm red, right down to the world.
      if (m.impact != null) { drawThreatCourse(ctx, m, toScreen, now); continue; }
      const hot = (this.selection?.type === 'meteor' || this.hover?.type === 'meteor')
        && (this.selection?.id === m.id || this.hover?.id === m.id);
      drawMeteorCourse(ctx, m, toScreen, this.phase, { hot });
    }
    for (const m of list) {
      const [sx, sy] = this.w2s(m.x, m.y);
      const R = Math.max(METEOR_MIN_PX, meteorRadius(m) * z);
      if (sx < -R * 8 || sy < -R * 8 || sx > this.w + R * 8 || sy > this.h + R * 8) continue;
      const angle = Math.atan2(m.vy, m.vx);
      // The tail reaches back most of the way it came in the last turn.
      const tail = Math.max(R * 5, Math.hypot(m.vx, m.vy) * 0.8 * z);
      ctx.globalAlpha = this.dim(null);
      if (m.impact != null) drawThreatHalo(ctx, sx, sy, R, now);
      drawMeteor(ctx, sx, sy, R, angle, this.phase, { seed: m.seed, tail });
      if (this.selection?.type === 'meteor' && this.selection.id === m.id) this.ringAt(ctx, sx, sy, R * 1.6 + 4);
      if (this.showNames && z > 0.3) {
        label(ctx, t('meteor.label', { metal: m.metal }), sx, sy + R * 1.6 + 16, m.impact != null ? '#ff6a5c' : METEOR_COLOR, z, 11);
      }
      this.hit.push({ type: 'meteor', id: m.id, x: sx, y: sy, r: Math.max(12, R * 1.3) });
    }
    ctx.globalAlpha = 1;
  }

  /**
   * Over the worlds: the target ring with its countdown around every world
   * a meteor is aimed at, and the impacts of the last turn playing out.
   */
  drawThreats(ctx, v) {
    const z = this.cam.zoom, now = performance.now();
    for (const m of v.meteors || []) {
      const p = m.impact != null ? v.planets[m.impact] : null;
      if (!p) continue;
      const [sx, sy] = this.w2s(p.x, p.y);
      const r = planetRadius(p) * z;
      if (sx < -r - 80 || sy < -r - 80 || sx > this.w + r + 80 || sy > this.h + r + 80) continue;
      drawImpactTarget(ctx, sx, sy, r, m.left, now / 1000);
    }
    this.impacts = this.impacts.filter(i => now - i.t0 < IMPACT_MS);
    for (const i of this.impacts) {
      const p = v.planets[i.planetId];
      if (!p) continue;
      const [sx, sy] = this.w2s(p.x, p.y);
      drawImpactFx(ctx, sx, sy, Math.max(4, planetRadius(p) * z), (now - i.t0) / IMPACT_MS, p.id + 1);
    }
  }

  /**
   * With an own fleet selected and a meteor under the pointer: where they
   * would meet and in how many turns - or why it will not work.
   */
  catchPreview(ctx, f, m, spot) {
    const v = this.view;
    const src = f.at != null ? v.planets[f.at] : f;
    const [ax, ay] = spot ? [spot.x, spot.y] : this.w2s(src.x, src.y);
    const [mx, my] = this.w2s(m.x, m.y);
    if (!oreOf(f.ships).hold) { this.badge(ctx, mx, my - 26, t('meteor.needTransport'), '#ff7a7a', true); return; }
    const meet = meteorMeet(src, f.stats?.speed || 0, m, holeZone(v.galaxy));
    if (!meet) { this.badge(ctx, mx, my - 26, t('meteor.tooFast'), '#ff7a7a', true); return; }
    const path = route(src, meet.at, holeZone(v.galaxy));
    ctx.save();
    ctx.strokeStyle = 'rgba(255,190,120,.55)';
    ctx.lineWidth = 1.2; ctx.setLineDash([3, 4]);
    ctx.beginPath(); ctx.moveTo(ax, ay);
    for (const w of path) { const [wx, wy] = this.w2s(w.x, w.y); ctx.lineTo(wx, wy); }
    ctx.stroke();
    ctx.setLineDash([]);
    const [bx, by] = this.w2s(meet.at.x, meet.at.y);
    ctx.strokeStyle = METEOR_COLOR;
    ctx.beginPath(); ctx.arc(bx, by, 7, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
    this.badge(ctx, (ax + bx) / 2, (ay + by) / 2, t('word.turns', { n: meet.turns, count: meet.turns }), '#ffd877', true);
  }

  /** Screen radius of a wormhole mouth. */
  mouthRadius() {
    return Math.max(WORMHOLE_MIN_PX, WORMHOLE.radius * this.cam.zoom);
  }

  /**
   * Wormhole mouths: first the tunnels of those whose both ends are known,
   * then the mouths themselves. They belong to nobody, like the black hole.
   */
  drawRifts(ctx, v) {
    const now = performance.now();
    const R = this.mouthRadius() * 1.3;
    for (const r of v.rifts || []) {
      const open = riftOpen(this, v, r, now);
      if (open == null) continue;
      const [sx, sy] = this.w2s(r.x, r.y);
      ctx.globalAlpha = 1;
      drawWormhole(ctx, sx, sy, R, this.phase, { seed: 'rift', open, alien: true });
    }
    ctx.globalAlpha = 1;
  }

  drawMouths(ctx, v) {
    const list = v.wormholes || [];
    if (!list.length) return;
    const R = this.mouthRadius();
    ctx.globalAlpha = this.dim(null);
    for (const m of list) {
      const b = m.link && list.find(x => x.id === m.link);
      if (!b || m.id > b.id) continue;                  // each tunnel once
      const [ax, ay] = this.w2s(m.x, m.y), [bx, by] = this.w2s(b.x, b.y);
      drawWormLink(ctx, { x: ax, y: ay }, { x: bx, y: by }, this.phase, m.unstable);
    }
    const now = performance.now();
    for (const m of list) {
      const [sx, sy] = this.w2s(m.x, m.y);
      if (sx < -R * 3 || sy < -R * 3 || sx > this.w + R * 3 || sy > this.h + R * 3) continue;
      ctx.globalAlpha = this.dim(null);
      drawWormhole(ctx, sx, sy, R, this.phase, { seed: m.id, unstable: m.unstable, open: mouthOpen(this, m, now) });
      if (this.selection?.type === 'hole' && this.selection.id === m.id) this.ringAt(ctx, sx, sy, R * 1.05);
      else if (this.hover?.type === 'hole' && this.hover.id === m.id) {
        ctx.strokeStyle = 'rgba(220,200,255,.45)';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(sx, sy, R * 1.05, 0, Math.PI * 2); ctx.stroke();
      }
      if (this.showNames && this.cam.zoom > 0.25) {
        label(ctx, m.link ? t('hole.labelKnown') : t('hole.label'), sx, sy + R * 1.2 + 10,
          m.unstable ? '#ffb08a' : '#cdb4ff', this.cam.zoom, 11.5);
      }
      this.hit.push({ type: 'hole', id: m.id, x: sx, y: sy, r: Math.max(14, R * 0.9) });
    }
    ctx.globalAlpha = 1;
  }

  /**
   * The sky only changes when the camera moves - so it is drawn into its own
   * canvas and otherwise only copied. The twinkling of the stars gets four
   * steps per second; real stars do not twinkle evenly either.
   */
  /**
   * Background in three layers: gradient, nebulae and territories live in an
   * intermediate canvas and are only rebuilt when the camera moves; above that
   * the drifting stars and finally the black hole - it should cover the stars,
   * not the other way round.
   *
   * The order matters for speed: one opaque blit plus a few hundred star dots
   * costs half as much as a full-screen fill plus a transparent overlay,
   * because the image is only written completely once.
   */
  drawBackdrop() {
    const ctx = this.ctx;
    const key = `${Math.round(this.cam.x * 2)}|${Math.round(this.cam.y * 2)}|${this.cam.zoom.toFixed(4)}`
      + `|${this.w}|${this.h}|${this.view.turn}|${this.showTerritory ? 1 : 0}|${this.focusMine ? 1 : 0}`;
    if (this._skyKey !== key) {
      this._skyKey = key;
      this.renderOverlay();
    }
    ctx.drawImage(this._sky, 0, 0, this.w, this.h);
    // Sky, stars and the black hole belong to nobody - with the focus on
    // they step back like everything else that is not yours.
    ctx.globalAlpha = this.dim(null);
    if (this.showStars) this.drawStars(ctx);

    const bh = this.view.galaxy.blackHole;
    if (bh) {
      const [bx, by] = this.w2s(bh.x, bh.y);
      const br = Math.max(HOLE_MIN_PX, bh.r * this.cam.zoom * HOLE_SCALE);
      drawBlackHole(ctx, bx, by, br, this.phase);
      drawHoleZone(ctx, bx, by, holeZone(this.view.galaxy).r * this.cam.zoom, this.phase);
    }
    ctx.globalAlpha = 1;
  }

  renderOverlay() {
    if (!this._sky) this._sky = document.createElement('canvas');
    const cv = this._sky;
    const W = Math.max(1, Math.round(this.w * this.dpr)), H = Math.max(1, Math.round(this.h * this.dpr));
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; this._skyCtx = null; this._bg = null; }
    const ctx = this._skyCtx || (this._skyCtx = cv.getContext('2d'));
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (!this._bg) {
      this._bg = ctx.createLinearGradient(0, 0, 0, this.h);
      this._bg.addColorStop(0, '#060814');
      this._bg.addColorStop(1, '#03040a');
    }
    ctx.fillStyle = this._bg;
    ctx.fillRect(0, 0, this.w, this.h);
    const level = this.skyLevel();
    const z = this.cam.zoom;
    this.forSkyTiles(level, (n) => {
      if (!n) return;
      const [sx, sy] = this.w2s(n.x, n.y);
      const r = n.r * z;
      if (sx + r < 0 || sy + r < 0 || sx - r > this.w || sy - r > this.h) return;
      ctx.globalAlpha = this.dim(null);
      ctx.drawImage(nebulaSprite(n.hue), sx - r, sy - r, r * 2, r * 2);
    });
    ctx.globalAlpha = 1;
    this.drawTerritory(ctx);
  }

  /**
   * Fog of war (view.sensors, only when the game has it on): everything
   * beyond the reach of the own and allied sensors - sky, remembered worlds,
   * unknown ones - lies under a dark veil; the covered area stays clear,
   * with a soft edge and no line of its own, so it cannot be mistaken for
   * the dashed range of a fleet. Rendered again only when the camera or the
   * sensors change.
   */
  drawFog(ctx) {
    const eyes = this.view?.sensors;
    if (!eyes) return;
    if (!this._fog) this._fog = document.createElement('canvas');
    const fc = this._fog;
    const W = Math.max(1, Math.round(this.w * this.dpr)), H = Math.max(1, Math.round(this.h * this.dpr));
    const key = `${this._skyKey}|${eyes.length}`;
    if (fc.width !== W || fc.height !== H) { fc.width = W; fc.height = H; this._fogKey = null; }
    if (this._fogKey !== key) { this._fogKey = key; this.renderFog(fc, eyes); }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.drawImage(fc, 0, 0);
    ctx.restore();
  }

  renderFog(fc, eyes) {
    const f = fc.getContext('2d');
    f.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    f.globalCompositeOperation = 'source-over';
    f.clearRect(0, 0, this.w, this.h);
    f.fillStyle = 'rgba(2, 3, 8, 0.6)';
    f.fillRect(0, 0, this.w, this.h);
    // Every eye cuts its sphere out of the veil, fading out at the edge.
    f.globalCompositeOperation = 'destination-out';
    const z = this.cam.zoom;
    for (const e of eyes) {
      const [sx, sy] = this.w2s(e.x, e.y);
      const r = e.r * z;
      if (sx + r < 0 || sy + r < 0 || sx - r > this.w || sy - r > this.h) continue;
      const g = f.createRadialGradient(sx, sy, r * 0.82, sx, sy, r);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      f.fillStyle = g;
      f.beginPath(); f.arc(sx, sy, r, 0, Math.PI * 2); f.fill();
    }
  }

  /**
   * Subtle tinting of territories: a soft blob in its empire's color per
   * settled world. Neighboring worlds merge into one area, so you can see at
   * a glance who owns which corner.
   */
  drawTerritory(ctx) {
    if (!this.showTerritory || !this.view) return;
    const v = this.view, z = this.cam.zoom;
    const colors = new Map(v.players.map(p => [p.id, p.color]));
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of v.planets) {
      if (!p.owner) continue;
      // Generous radius so that at low zoom areas form and not just halos
      // around individual worlds
      const r = (230 + Math.min(45, p.pop || 0) * 4.5) * z;
      const [sx, sy] = this.w2s(p.x, p.y);
      if (sx + r < 0 || sy + r < 0 || sx - r > this.w || sy - r > this.h) continue;
      // Only remembered worlds paler - the ownership there may be outdated
      ctx.globalAlpha = (p.known === 'memory' ? 0.45 : 1) * this.dim(p.owner);
      ctx.drawImage(glowSprite(colors.get(p.owner) || '#8899aa'), sx - r, sy - r, r * 2, r * 2);
    }
    ctx.restore();
  }

  /**
   * Draws the union of several areas as one surface. Fill: all outlines go
   * into one path (nonzero winding), so overlaps are filled only once and
   * never get brighter. Border: every outline is stroked on an offscreen
   * layer, then everything inside any area (each outline pulled in a little
   * towards its center) is erased, so only the outer edge of the union
   * remains.
   * @param areas [{center, outline}] - world coordinates
   */
  drawUnion(ctx, areas, fill, stroke) {
    if (!areas.length) return;
    const trace = (c, list, inset) => {
      c.beginPath();
      for (const { center, outline } of list) {
        const [cx, cy] = this.w2s(center.x, center.y);
        outline.forEach((q, i) => {
          let [qx, qy] = this.w2s(q.x, q.y);
          if (inset) {
            const d = Math.hypot(qx - cx, qy - cy);
            const k = d > inset ? (d - inset) / d : 0;
            qx = cx + (qx - cx) * k; qy = cy + (qy - cy) * k;
          }
          i === 0 ? c.moveTo(qx, qy) : c.lineTo(qx, qy);
        });
        c.closePath();
      }
    };
    // All outlines run the same way round, so 'nonzero' fills the union.
    ctx.save();
    ctx.fillStyle = fill;
    trace(ctx, areas, 0);
    ctx.fill('nonzero');
    ctx.restore();

    if (!this._union) this._union = document.createElement('canvas');
    const cv = this._union;
    const W = Math.max(1, Math.round(this.w * this.dpr)), H = Math.max(1, Math.round(this.h * this.dpr));
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; this._unionCtx = null; }
    const lc = this._unionCtx || (this._unionCtx = cv.getContext('2d'));
    lc.setTransform(1, 0, 0, 1, 0, 0);
    lc.globalCompositeOperation = 'source-over';
    lc.clearRect(0, 0, W, H);
    lc.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    lc.strokeStyle = stroke;
    lc.lineWidth = 1; lc.setLineDash([4, 6]);
    for (const a of areas) { trace(lc, [a], 0); lc.stroke(); }
    lc.setLineDash([]);
    lc.globalCompositeOperation = 'destination-out';
    lc.fillStyle = '#000';
    trace(lc, areas, 1.5);
    lc.fill('nonzero');
    lc.globalCompositeOperation = 'source-over';
    ctx.drawImage(cv, 0, 0, this.w, this.h);
  }

  /**
   * Outline of the reachable area, cached per base and range - the bisection
   * search behind it should not run again every frame.
   */
  reachArea(base, range) {
    const zone = holeZone(this.view.galaxy);
    const key = `${base.id}|${Math.round(range)}|${zone ? 1 : 0}`;
    this._reach = this._reach || new Map();
    let u = this._reach.get(key);
    if (!u) {
      u = reachOutline(base, range, zone);
      if (this._reach.size > 64) this._reach.clear();
      this._reach.set(key, u);
    }
    return u;
  }

  /**
   * Screen position of every fleet. In orbit each one gets a slot on the
   * side of its course (courses.js); en route it is where it flies.
   * @returns {Map<string, {x, y, heading, idx}>}
   */
  fleetSpots(v, zone, scale) {
    const spots = new Map();
    const byWorld = new Map();
    for (const f of v.fleets) {
      if (f.at == null) {
        const [x, y] = this.w2s(f.x, f.y);
        let heading = 0;
        const target = courseTarget(v, f);
        if (target) {
          // First path segment that is long enough - on the arc around the
          // black hole the fleet flies at an angle to the target.
          for (const w of route(f, target, zone)) {
            const dx = w.x - f.x, dy = w.y - f.y;
            if (dx * dx + dy * dy > 1e-6) { heading = Math.atan2(dy, dx); break; }
          }
        }
        spots.set(f.id, { x, y, heading, idx: 0 });
      } else if (v.planets[f.at]) {
        if (!byWorld.has(f.at)) byWorld.set(f.at, []);
        byWorld.get(f.at).push(f);
      }
    }
    fanOut(v.fleets.filter(f => f.at == null).map(f => spots.get(f.id)), 30 * scale);
    for (const [pid, here] of byWorld) {
      const p = v.planets[pid];
      const [sx, sy] = this.w2s(p.x, p.y);
      const orr = planetRadius(p) * this.cam.zoom + ORBIT_R * scale;
      const headingOf = (f) => {
        const target = courseTarget(v, f);
        if (!target) return null;
        for (const w of route(p, target, zone)) {
          const [wx, wy] = this.w2s(w.x, w.y);
          if ((wx - sx) ** 2 + (wy - sy) ** 2 > 1) return Math.atan2(wy - sy, wx - sx);
        }
        return null;
      };
      const slots = orbitSlots(here, headingOf, f => f.owner === v.you);
      here.forEach((f, idx) => {
        const { a, heading } = slots.get(f.id);
        spots.set(f.id, { x: sx + Math.cos(a) * orr, y: sy + Math.sin(a) * orr, heading, idx });
      });
    }
    return spots;
  }

  badge(ctx, x, y, text, color, center = false) {
    ctx.save();
    ctx.font = '600 12px Inter, system-ui, sans-serif';
    const w = ctx.measureText(text).width + 12;
    const bx = center ? x - w / 2 : x;
    ctx.fillStyle = 'rgba(6,10,20,.88)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(bx, y - 9, w, 18, 9);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = color;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, bx + w / 2, y + 0.5);
    ctx.restore();
  }

  ringAt(ctx, x, y, r) {
    ctx.save();
    ctx.strokeStyle = '#ffd877';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 4]);
    ctx.lineDashOffset = -this.phase * 14;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  tooltip(ctx, p) {
    if (!p) return;
    const [sx, sy] = this.w2s(p.x, p.y);
    const lines = [];
    if (p.known === 'unknown') {
      lines.push([t('map.tooltipUnknown'), '#9aa8c4']);
    } else {
      const owner = p.owner ? (this.view.players.find(q => q.id === p.owner) || {}) : null;
      lines.push([t('map.tooltipTemp', { temp: Math.round(p.temp), grav: (+p.grav).toFixed(2) }), '#d6deef']);
      lines.push([t('map.tooltipPop', { pop: (+p.pop).toFixed(1), ore: Math.round(p.metalReserve) }), '#9aa8c4']);
      if (owner) lines.push([owner.name, owner.color || '#fff']);
      if (p.wreck) lines.push([t('map.tooltipWreck', { metal: Math.round(p.wreck.metal) }), WRECK_COLOR]);
      if (p.known === 'memory') lines.push([t('map.tooltipSeen', { turn: p.turn }), '#67738c']);
    }
    this.tooltipAt(ctx, sx, sy, planetRadius(p) * this.cam.zoom, p.name, lines);
  }

  /** Box beside something on screen: a title and colored lines. */
  tooltipAt(ctx, sx, sy, r, title, lines) {
    ctx.save();
    ctx.font = '13px Inter, system-ui, sans-serif';
    const w = Math.max(...lines.map(l => ctx.measureText(l[0]).width), ctx.measureText(title).width + 10) + 18;
    const h = lines.length * 16 + 14;
    let x = sx + r + 14, y = sy - h / 2;
    if (x + w > this.w - 8) x = sx - r - 14 - w;
    y = Math.max(4, Math.min(this.h - h - 4, y));
    ctx.fillStyle = 'rgba(10,13,23,.95)';
    ctx.strokeStyle = 'rgba(148,170,215,.26)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 10); ctx.fill(); ctx.stroke();
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    let yy = y + 14;
    ctx.font = '600 13.5px Inter, system-ui, sans-serif';
    ctx.fillStyle = '#fff';
    ctx.fillText(title, x + 9, yy);
    ctx.font = '13px Inter, system-ui, sans-serif';
    for (const [t, c] of lines) {
      yy += 16;
      ctx.fillStyle = c;
      ctx.fillText(t, x + 9, yy);
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------- Input
  pick(sx, sy) {
    for (let i = this.hit.length - 1; i >= 0; i--) {
      const h = this.hit[i];
      const dx = sx - h.x, dy = sy - h.y;
      if (dx * dx + dy * dy <= h.r * h.r) return h;
    }
    return null;
  }

  _bind() {
    const cv = this.cv;
    // rightMouse: the press is a right mouse click - pointerup orders the
    // course then, contextmenu must not do it a second time.
    let dragging = false, moved = false, rightMouse = false, last = null;
    // Multi-touch: two fingers zoom (distance) and pan (midpoint).
    // Stored per pointer, so mouse and fingers take the same path.
    const pointers = new Map();
    let pinch = null;

    const midpoint = () => {
      const p = [...pointers.values()];
      return { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2,
        d: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) };
    };

    cv.addEventListener('pointerdown', (e) => {
      this.poke();
      cv.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      if (pointers.size === 2) { pinch = midpoint(); moved = true; dragging = false; return; }
      dragging = true; moved = false;
      rightMouse = e.pointerType === 'mouse' && e.button === 2;
      last = { x: e.offsetX, y: e.offsetY };
    });

    cv.addEventListener('pointermove', (e) => {
      this.poke();
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      if (pointers.size >= 2 && pinch) {
        const now = midpoint();
        if (pinch.d > 0 && now.d > 0) this.zoomBy(now.d / pinch.d, now.x, now.y);
        this.cam.x -= (now.x - pinch.x) / this.cam.zoom;
        this.cam.y -= (now.y - pinch.y) / this.cam.zoom;
        pinch = now;
        return;
      }
      if (dragging) {
        const dx = e.offsetX - last.x, dy = e.offsetY - last.y;
        if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
        if (moved) {
          this.cam.x -= dx / this.cam.zoom;
          this.cam.y -= dy / this.cam.zoom;
          cv.classList.add('dragging');
        }
        last = { x: e.offsetX, y: e.offsetY };
        return;
      }
      // With a finger there is no hover - the tap selects right away.
      if (e.pointerType === 'touch') return;
      const h = this.pick(e.offsetX, e.offsetY);
      const changed = JSON.stringify(h) !== JSON.stringify(this.hover);
      this.hover = h;
      if (changed) { this.onHoverChange(h); this.poke(150); }
      cv.style.cursor = h ? 'pointer' : 'grab';
    });

    const release = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (pointers.size === 1) {
        const p = [...pointers.values()][0];
        last = { x: p.x, y: p.y };
        dragging = true;
      }
    };
    cv.addEventListener('pointercancel', (e) => { release(e); dragging = false; moved = true; });

    cv.addEventListener('pointerup', (e) => {
      this.poke();
      const wasMulti = pointers.size > 1;
      release(e);
      if (wasMulti) { dragging = false; return; }
      dragging = false;
      cv.classList.remove('dragging');
      if (moved) return;
      const h = this.pick(e.offsetX, e.offsetY);
      if (e.shiftKey || e.button === 2) { this.onOrder(h); return; }
      this.onSelect(h);
    });

    // Only for a long press on touch or the menu key - a right mouse click is
    // already handled on pointerup (before, it ordered the course twice).
    cv.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (rightMouse) return;
      const h = this.pick(e.offsetX, e.offsetY);
      this.onOrder(h);
    });

    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.offsetX, e.offsetY);
    }, { passive: false });

    window.addEventListener('resize', () => this.resize());
  }
}

/**
 * Remembers when each mouth was first seen. Those that appear while playing
 * unfold (HOLE_OPEN_MS); those already there when the map opens just stand.
 * @returns {boolean} whether a new one appeared
 */
export const RIFT_MS = 3400;

/**
 * Alien rifts of the turn: each one tears open, stays a moment for the
 * swarm to come through (or to leave) and closes again - once, when the
 * turn's view arrives. Returns whether there is a new one to animate.
 */
export function noteRifts(view3, view) {
  const born = view3._rifts || (view3._rifts = new Map());
  let fresh = false;
  for (const r of view.rifts || []) {
    const key = `${view.turn}:${r.kind}:${r.x}:${r.y}`;
    if (born.has(key)) continue;
    born.set(key, performance.now());
    fresh = true;
  }
  if (born.size > 40) born.delete(born.keys().next().value);
  return fresh;
}

/** How far open a rift is right now (0..1), or null once it has closed. */
export function riftOpen(view3, view, r, now) {
  const t0 = view3._rifts?.get(`${view.turn}:${r.kind}:${r.x}:${r.y}`);
  if (t0 == null) return null;
  const e = now - t0;
  if (e > RIFT_MS) return null;
  return Math.min(1, e / 600, (RIFT_MS - e) / 900);
}

export function noteMouths(view3, view, first) {
  const born = view3._born || (view3._born = new Map());
  let fresh = false;
  for (const m of view.wormholes || []) {
    if (born.has(m.id)) continue;
    born.set(m.id, first ? -Infinity : performance.now());
    fresh = fresh || !first;
  }
  return fresh;
}

/** 0..1 while a mouth unfolds. */
export function mouthOpen(view3, m, now) {
  return Math.min(1, (now - (view3._born?.get(m.id) ?? -Infinity)) / HOLE_OPEN_MS);
}

/** Tooltip lines for a mouth: state, and where it leads if known. */
export function mouthLines(v, m) {
  const lines = [[t(m.unstable ? 'hole.unstable' : 'hole.stable'), m.unstable ? '#ffb08a' : '#cdb4ff']];
  const near = nearestPlanet(v, m);
  if (near) lines.push([t('hole.near', { planet: near.name }), '#9aa8c4']);
  const b = m.link && v.wormholes.find(x => x.id === m.link);
  const exit = b && nearestPlanet(v, b);
  lines.push(exit ? [t('hole.leadsTo', { planet: exit.name }), '#d6deef'] : [t('hole.leadsUnknown'), '#d6deef']);
  return lines;
}

/**
 * For an own fleet on the far side of known wormholes: each exit mouth and
 * the range left there after the way from home to the entrance.
 */
export function farSide(v, f) {
  const out = [];
  if (!f?.mine || !v.wormholes?.length) return out;
  const zone = holeZone(v.galaxy);
  const bases = v.planets.filter(p => suppliesMe(v, p.owner) && p.pop > 0.5);
  if (!bases.length) return out;
  const direct = supplyDistance(bases, f, zone);
  for (const { a, b } of portalsOf(v)) {
    const home = supplyDistance(bases, a, zone);
    if (home + travelDistance(b, f, zone) >= direct) continue;
    const left = (f.stats?.range || 0) - home;
    if (left > 0) out.push({ mouth: b, left });
  }
  return out;
}

function leadType(f) {
  const order = ['alienCarrier', 'alienFighter', 'destroyer', 'fighter', 'colony', 'transport', 'tanker', 'scout', 'satellite'];
  const types = new Set((f.ships || []).map(s => s.type));
  for (const t of order) if (types.has(t)) return t;
  return 'fighter';
}

export { planetThumb, planetRadius };
