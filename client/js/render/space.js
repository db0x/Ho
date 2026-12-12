// 3D star map. The same game as in the classic view, just with height: the
// worlds lie in a lens, and the camera orbits freely around it.
//
// Projection is done by hand onto the same 2D canvas - no library, no build
// step. Worlds and ships remain the familiar sprites and always face the
// camera; the space becomes readable through three aids:
//   - a grid in the galaxy's mid-plane,
//   - a plumb line from every world to that plane (shows the height),
//   - size and brightness by distance.
import { ownerColor } from '../owners.js';
import { drawPlanet, planetRadius, planetThumb, planetLabels, label, orbitScale } from './planets.js';
import { drawShip, drawTrail, drawFleetShips, fleetScale, drawPlanetStation, drawPlanetWreck, WRECK_COLOR } from './ships.js';
import { drawFleetSolid } from './shipsprites.js';
import { dist, holeZone, route, routeLength, travelDistance, supplyDistance, cutOff, WORMHOLE, meteorMeet, oreOf } from '../../shared/rules.js';
import { drawMeteor, drawMeteorCourse, meteorRadius, meteorLines, METEOR_MIN_PX, METEOR_COLOR, drawThreatCourse, drawThreatHalo, drawImpactTarget, drawImpactFx, IMPACT_MS } from './meteors.js';
import { suppliesMe } from '../allies.js';
import { t } from '../i18n.js';
import {
  glowSprite, drawHoleCore, swirlPoint, swirlStroke, SWIRL,
  HOLE_SCALE, HOLE_MIN_PX, STAR_ALPHA, drawHexShield, SHIELD_MIN, shieldShow, FOCUS_DIM,
  drawWormhole, drawWormLink, WORMHOLE_MIN_PX
} from './fx.js';
import { BattleFx } from './battlefx.js';
import { orbitSlots, fanOut, courseStyle, arrowHead, midpoint, courseTarget, isMouth, portalsOf } from './courses.js';
import { noteMouths, mouthOpen, mouthLines, HOLE_OPEN_MS, noteRifts, riftOpen, RIFT_MS } from './map.js';

const FOV = 50 * Math.PI / 180;
const NEAR = 2;
const PITCH_MAX = 1.5;           // just under 86°, otherwise the basis flips
const ORBIT_R = 20;
// Projected and twinkling anew every frame - 2400 fill the sky just as well
// as the 4000 before and cost little more than half.
const STAR_COUNT = 2400;
// Territory layer at this fraction of the CSS resolution.
const TERR_RES = 0.5;
// Three star sizes as on the flat map. Instead of drifting, the sky rotates
// slowly - the larger (i.e. imagined closer), the faster.
const SKY_CLASSES = [
  { r: 1, spin: 0.0045 },
  { r: 2, spin: 0.007 },
  { r: 3, spin: 0.01 }
];

export class SpaceView {
  constructor(canvas) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    // Target point, view direction and distance - the camera needs nothing more.
    this.cam = { tx: 0, ty: 0, tz: 0, yaw: -0.9, pitch: 0.62, dist: 2600 };
    this.view = null;
    this.focusMine = false;     // key held: everything not yours steps back
    this.hit = [];
    this.hover = null;
    this.selection = null;
    this.showNames = true;
    this.showRange = false;
    this.showTerritory = true;
    this.showStars = true;
    this.phase = 0;
    this._activeUntil = 0;
    this.onSelect = () => {};
    this.onOrder = () => {};
    this.onHoverChange = () => {};
    this.stars = makeStars(STAR_COUNT);
    this.battleFx = new BattleFx();
    this._bind();
    this.resize();
  }

  // --------------------------------------------------------------- Camera
  /** Pixel density of the map: the screen's (at most 2), 1 with "Fewer effects". */
  targetDpr() { return this.lite ? 1 : Math.min(2, window.devicePixelRatio || 1); }

  resize() {
    const dpr = this.targetDpr();
    this._w = this.cv.clientWidth;
    this._h = this.cv.clientHeight;
    this.cv.width = Math.round(this._w * dpr);
    this.cv.height = Math.round(this._h * dpr);
    this.dpr = dpr;
  }

  get w() { return this._w; }
  get h() { return this._h; }

  poke(ms = 700) { this._activeUntil = performance.now() + ms; }
  get busy() { return performance.now() < this._activeUntil; }

  /** Let the battles of the last turn flash at their worlds. */
  playBattles(list, you) {
    this.battleFx.start(list, you);
    this.poke(this.battleFx.remaining() + 100);
  }

  /** When the battle at this place starts or ends on the map - null if none plays there. */
  battleMoment(where, when) { return this.battleFx.moment(where, when); }

  /** A meteor struck these worlds in the last turn: flash, shockwave, debris. */
  playImpacts(planetIds) {
    this.impacts ||= [];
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

  /** Target rings with their countdown around worlds a meteor is aimed at, and the impacts. */
  drawThreats(ctx, v) {
    const now = performance.now();
    for (const m of v.meteors || []) {
      const p = m.impact != null ? v.planets[m.impact] : null;
      const pr = p && this.project(p.x, p.y, p.z || 0);
      if (!pr) continue;
      drawImpactTarget(ctx, pr.x, pr.y, planetRadius(p) * pr.s, m.left, now / 1000);
    }
    this.impacts = (this.impacts || []).filter(i => now - i.t0 < IMPACT_MS);
    for (const i of this.impacts) {
      const p = v.planets[i.planetId];
      const pr = p && this.project(p.x, p.y, p.z || 0);
      if (pr) drawImpactFx(ctx, pr.x, pr.y, Math.max(4, planetRadius(p) * pr.s), (now - i.t0) / IMPACT_MS, p.id + 1);
    }
  }

  /** Right-handed basis from view direction, right and up. */
  basis() {
    const cp = Math.cos(this.cam.pitch), sp = Math.sin(this.cam.pitch);
    const f = [cp * Math.cos(this.cam.yaw), cp * Math.sin(this.cam.yaw), -sp];
    const r = unit(cross(f, [0, 0, 1]));
    const u = cross(r, f);
    return { f, r, u };
  }

  eye(b = this.basis()) {
    const c = this.cam;
    return [c.tx - b.f[0] * c.dist, c.ty - b.f[1] * c.dist, c.tz - b.f[2] * c.dist];
  }

  /** World point in camera coordinates: [right, up, forward]. */
  toCam(x, y, z) {
    const b = this._b, e = this._eye;
    const dx = x - e[0], dy = y - e[1], dz = (z || 0) - e[2];
    return [
      dx * b.r[0] + dy * b.r[1] + dz * b.r[2],
      dx * b.u[0] + dy * b.u[1] + dz * b.u[2],
      dx * b.f[0] + dy * b.f[1] + dz * b.f[2]
    ];
  }

  /** Screen point including scale, or null behind the camera. */
  project(x, y, z) {
    const c = this.toCam(x, y, z);
    if (c[2] <= NEAR) return null;
    const s = this.focal / c[2];
    return { x: this.w / 2 + c[0] * s, y: this.h / 2 - c[1] * s, s, depth: c[2] };
  }

  /** For sound positioning: only the screen position. */
  w2s(x, y, z) {
    this._prep();
    const p = this.project(x, y, z);
    return p ? [p.x, p.y] : [this.w / 2, this.h / 2];
  }

  /**
   * Choose the distance so that the box of all worlds just fits into the
   * picture - a sphere would waste a lot of space with the flat lens.
   */
  fit(margin = 0.88) {
    if (!this.view?.planets?.length) return;
    const b = bounds(this.view.planets);
    const tx = (b.x0 + b.x1) / 2, ty = (b.y0 + b.y1) / 2, tz = (b.z0 + b.z1) / 2;
    this.cam.tx = tx; this.cam.ty = ty; this.cam.tz = tz;
    const focal = (this.h / 2) / Math.tan(FOV / 2);
    const bas = this.basis();
    const halfW = this.w / 2 * margin, halfH = this.h / 2 * margin;
    let need = 150;
    for (const cx of [b.x0, b.x1]) for (const cy of [b.y0, b.y1]) for (const cz of [b.z0, b.z1]) {
      const d = [cx - tx, cy - ty, cz - tz];
      const px = dot(d, bas.r), py = dot(d, bas.u), pz = dot(d, bas.f);
      need = Math.max(need, focal * Math.abs(px) / halfW - pz, focal * Math.abs(py) / halfH - pz);
    }
    this.cam.dist = need;
    this.poke();
  }

  /** Set the target point to a world or fleet, keep the view angle. */
  /**
   * Bring a world into view. `free` is the visible rectangle {w, h} - if a
   * sheet lies over the map, the target point is shifted far enough for the
   * world to stand in the free part.
   */
  focus(p, free) {
    if (!p) return;
    this.cam.tx = p.x; this.cam.ty = p.y; this.cam.tz = p.z || 0;
    this.cam.dist = Math.min(this.cam.dist, 1400);
    this._prep();
    const w = free?.w ?? this.w, h = free?.h ?? this.h;
    if (w < this.w || h < this.h) this.pan((this.w - w) / 2, -(this.h - h) / 2);
    this.poke();
  }

  centerOn(x, y) { this.focus({ x, y, z: 0 }); }

  zoomBy(f) {
    this.cam.dist = Math.max(120, Math.min(90000, this.cam.dist / f));
    this.poke();
  }

  /** Top-down view - matches the classic view. */
  topView() { this.cam.pitch = PITCH_MAX; this.cam.yaw = -Math.PI / 2; this.poke(); }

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
      const home = view.me ? view.planets.find(p => p.id === view.me.homeworld) : null;
      if (home) { this.focus(home); this.cam.dist = 1500; }
    }
  }

  // ------------------------------------------------------------- Drawing
  _prep() {
    this.focal = (this.h / 2) / Math.tan(FOV / 2);
    this._b = this.basis();
    this._eye = this.eye(this._b);
  }

  draw(dt) {
    this.phase += dt;
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (!this.view) {
      ctx.fillStyle = '#04060f';
      ctx.fillRect(0, 0, this.w, this.h);
      return;
    }
    this._prep();
    this.hit = [];

    const v = this.view;
    const colorOf = id => ownerColor(v, id);

    this.drawBackdrop(ctx, colorOf);
    this._spots = this.fleetSpots(v);
    ctx.globalAlpha = this.dim(null);
    this.drawLinks(ctx);
    this.drawMeteorCourses(ctx);
    ctx.globalAlpha = 1;
    this.drawCourses(ctx);
    // Marks, dimming and supply line only with "Show range" switched on.
    this._reach = this.showRange ? this.reachMap() : null;

    // Everything spatial from back to front - the painter's algorithm replaces
    // the depth buffer that a 2D canvas does not have.
    const items = [];
    for (const p of v.planets) {
      const pr = this.project(p.x, p.y, p.z);
      if (!pr) continue;
      if (pr.x < -120 || pr.y < -120 || pr.x > this.w + 120 || pr.y > this.h + 120) continue;
      items.push({ depth: pr.depth, kind: 'planet', p, pr });
    }
    for (const f of v.fleets) {
      const anchor = f.at != null ? v.planets[f.at] : f;
      if (!anchor) continue;
      const pr = this.project(anchor.x, anchor.y, anchor.z);
      if (!pr) continue;
      items.push({ depth: pr.depth - 1, kind: 'fleet', f, pr, anchor });
    }
    const bh = v.galaxy.blackHole;
    if (bh) {
      const pr = this.project(bh.x, bh.y, bh.z || 0);
      if (pr) items.push({ depth: pr.depth, kind: 'hole', bh, pr });
    }
    for (const m of v.wormholes || []) {
      const pr = this.project(m.x, m.y, m.z || 0);
      if (pr) items.push({ depth: pr.depth, kind: 'mouth', m, pr });
    }
    for (const m of v.meteors || []) {
      const pr = this.project(m.x, m.y, m.z || 0);
      if (pr) items.push({ depth: pr.depth, kind: 'meteor', m, pr });
    }
    const now = performance.now();
    for (const r of v.rifts || []) {
      const open = riftOpen(this, v, r, now);
      const pr = open != null && this.project(r.x, r.y, r.z || 0);
      if (pr) items.push({ depth: pr.depth, kind: 'rift', open, pr });
    }
    items.sort((a, b) => b.depth - a.depth);

    // Names belong in the same order as their world: collected and drawn at
    // the end, the name of a distant world would lie above everything standing
    // in front of it.
    for (const it of items) {
      const labels = [];
      if (it.kind === 'planet') this.drawWorld(ctx, it, colorOf, labels);
      else if (it.kind === 'mouth') {
        ctx.globalAlpha = this.dim(null);
        this.drawMouth(ctx, it, labels);
      } else if (it.kind === 'hole') {
        ctx.globalAlpha = this.dim(null);
        this.drawHole(ctx, it, labels);
      } else if (it.kind === 'meteor') {
        ctx.globalAlpha = this.dim(null);
        this.drawMeteorItem(ctx, it, labels);
      } else if (it.kind === 'rift') {
        drawWormhole(ctx, it.pr.x, it.pr.y, this.mouthRadius(it.pr) * 1.3, this.phase,
          { seed: 'rift', open: it.open, alien: true, alpha: depthFade(it.pr.depth, this.cam.dist) });
      } else this.drawFleet(ctx, it, colorOf);
      ctx.globalAlpha = it.kind === 'planet' ? this.dim(it.p.owner) : ['hole', 'mouth', 'meteor'].includes(it.kind) ? this.dim(null) : 1;
      for (const l of labels) label(ctx, l.text, l.x, l.y, l.color, 1, l.size);
      ctx.globalAlpha = 1;
    }
    if (this._eta) this.badge(ctx, this._eta.at[0], this._eta.at[1], this._eta.text, '#ffd877', true);
    this.drawThreats(ctx, v);
    // Battles on top - they should stand out, even behind a nearby world.
    this.battleFx.draw(ctx, performance.now(), (id, at) => {
      if (at) {
        const pr = this.project(at.x, at.y, at.z || 0);
        return pr && { x: pr.x, y: pr.y, r: 5 * pr.s, s: Math.max(0.55, Math.min(1.8, 0.7 + pr.s * 0.45)),
          alpha: depthFade(pr.depth, this.cam.dist), shieldR: 0, shielded: false };
      }
      const p = v.planets[id];
      const pr = p && this.project(p.x, p.y, p.z);
      if (!pr) return null;
      return { x: pr.x, y: pr.y, r: planetRadius(p) * pr.s,
        s: Math.max(0.55, Math.min(1.8, 0.7 + pr.s * 0.45)), alpha: depthFade(pr.depth, this.cam.dist),
        shieldR: planetRadius(p) * pr.s * 1.14 + 20 * orbitScale(pr.s), shielded: p.defenses >= SHIELD_MIN };
    }, colorOf);
    this.drawCoursePreview(ctx);
    if (this.hover?.type === 'planet' || this.hover?.type === 'station') {
      this.drawSupplyLine(ctx, v.planets[this.hover.id]);
      this.tooltip(ctx, v.planets[this.hover.id]);
    }
    if (this.hover?.type === 'hole') {
      const m = v.wormholes?.find(x => x.id === this.hover.id);
      const pr = m && this.project(m.x, m.y, m.z || 0);
      if (pr) this.tooltipAt(ctx, pr.x, pr.y, t('hole.name'), mouthLines(v, m));
    }
    if (this.hover?.type === 'meteor') {
      const m = v.meteors?.find(x => x.id === this.hover.id);
      const pr = m && this.project(m.x, m.y, m.z || 0);
      if (pr) {
        const f = this.selection?.type === 'fleet' ? v.fleets.find(x => x.id === this.selection.id) : null;
        if (f?.mine && !v.spectator) this.catchPreview(ctx, f, m, pr);
        this.tooltipAt(ctx, pr.x, pr.y, t('meteor.name'), meteorLines(m, m.impact != null ? v.planets[m.impact] : null));
      }
    }
  }

  /** A meteor: the rock with its tail along the projected direction of flight. */
  drawMeteorItem(ctx, it, labels) {
    const { m, pr } = it;
    const R = Math.max(METEOR_MIN_PX, meteorRadius(m) * pr.s);
    // The direction on screen: where it will be a little later.
    const ahead = this.project(m.x + m.vx * 0.2, m.y + m.vy * 0.2, (m.z || 0) + (m.vz || 0) * 0.2);
    const angle = ahead ? Math.atan2(ahead.y - pr.y, ahead.x - pr.x) : 0;
    const back = this.project(m.x - m.vx * 0.8, m.y - m.vy * 0.8, (m.z || 0) - (m.vz || 0) * 0.8);
    const tail = Math.max(R * 5, back ? Math.hypot(back.x - pr.x, back.y - pr.y) : 0);
    if (m.impact != null) drawThreatHalo(ctx, pr.x, pr.y, R, performance.now() / 1000);
    drawMeteor(ctx, pr.x, pr.y, R, angle, this.phase,
      { seed: m.seed, tail, alpha: depthFade(pr.depth, this.cam.dist) });
    if (this.selection?.type === 'meteor' && this.selection.id === m.id) this.ringAt(ctx, pr.x, pr.y, R * 1.6 + 4);
    if (this.showNames && meteorRadius(m) * pr.s > 2.3) {
      labels.push({ text: t('meteor.label', { metal: m.metal }), x: pr.x, y: pr.y + R * 1.6 + 16, color: m.impact != null ? '#ff6a5c' : METEOR_COLOR, size: 11 });
    }
    this.hit.push({ type: 'meteor', id: m.id, x: pr.x, y: pr.y, r: Math.max(12, R * 1.3) });
  }

  /** The straight courses of the meteors ahead - below everything, like the tunnels. */
  drawMeteorCourses(ctx) {
    const sel = this.selection, hov = this.hover;
    const toScreen = (p) => { const q = this.project(p.x, p.y, p.z || 0); return q && [q.x, q.y]; };
    for (const m of this.view.meteors || []) {
      if (m.impact != null) { drawThreatCourse(ctx, m, toScreen, performance.now() / 1000); continue; }
      const hot = (sel?.type === 'meteor' && sel.id === m.id) || (hov?.type === 'meteor' && hov.id === m.id);
      drawMeteorCourse(ctx, m, toScreen, this.phase, { hot });
    }
  }

  /**
   * With an own fleet selected and a meteor under the pointer: where they
   * would meet and in how many turns - or why it will not work.
   */
  catchPreview(ctx, f, m, mp) {
    const v = this.view;
    if (!oreOf(f.ships).hold) { this.badge(ctx, mp.x, mp.y - 26, t('meteor.needTransport'), '#ff7a7a', true); return; }
    const src = f.at != null ? v.planets[f.at] : f;
    const meet = meteorMeet(src, f.stats?.speed || 0, m, holeZone(v.galaxy));
    if (!meet) { this.badge(ctx, mp.x, mp.y - 26, t('meteor.tooFast'), '#ff7a7a', true); return; }
    const spot = this._spots?.get(f.id);
    const a = spot || this.project(src.x, src.y, src.z || 0);
    const b = this.project(meet.at.x, meet.at.y, meet.at.z || 0);
    if (!a || !b) return;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,190,120,.55)';
    ctx.lineWidth = 1.2; ctx.setLineDash([3, 4]);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = METEOR_COLOR;
    ctx.beginPath(); ctx.arc(b.x, b.y, 7, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
    this.badge(ctx, (a.x + b.x) / 2, (a.y + b.y) / 2, t('word.turns', { n: meet.turns, count: meet.turns }), '#ffd877', true);
  }

  /** Screen radius of a mouth at this projection. */
  mouthRadius(pr) {
    return Math.max(WORMHOLE_MIN_PX, WORMHOLE.radius * pr.s);
  }

  /**
   * A wormhole mouth always faces the camera, like the worlds - it is a
   * sphere seen from every side, after all.
   */
  drawMouth(ctx, it, labels) {
    const { m, pr } = it;
    const R = this.mouthRadius(pr);
    const alpha = depthFade(pr.depth, this.cam.dist) * this.dim(null);
    drawWormhole(ctx, pr.x, pr.y, R, this.phase,
      { seed: m.id, unstable: m.unstable, open: mouthOpen(this, m, performance.now()), alpha });
    if (this.selection?.type === 'hole' && this.selection.id === m.id) this.ringAt(ctx, pr.x, pr.y, R * 1.05);
    if (this.showNames && R > 9) {
      labels.push({ text: m.link ? t('hole.labelKnown') : t('hole.label'), x: pr.x, y: pr.y + R * 1.2 + 10,
        color: m.unstable ? '#ffb08a' : '#cdb4ff', size: 11.5 });
    }
    this.hit.push({ type: 'hole', id: m.id, x: pr.x, y: pr.y, r: Math.max(14, R * 0.9) });
  }

  /** Tunnels between the mouths whose both ends are known - drawn below everything. */
  drawLinks(ctx) {
    const list = this.view.wormholes || [];
    for (const m of list) {
      const b = m.link && list.find(x => x.id === m.link);
      if (!b || m.id > b.id) continue;
      const pa = this.project(m.x, m.y, m.z || 0), pb = this.project(b.x, b.y, b.z || 0);
      if (pa && pb) drawWormLink(ctx, pa, pb, this.phase, m.unstable);
    }
  }

  /**
   * Stars, grid and territory colors only change when the camera moves or a
   * turn passes - so draw them once into an intermediate canvas and only copy
   * afterwards.
   */
  drawBackdrop(ctx, colorOf) {
    const c = this.cam;
    const key = `${c.tx.toFixed(1)}|${c.ty.toFixed(1)}|${c.tz.toFixed(1)}`
      + `|${c.yaw.toFixed(4)}|${c.pitch.toFixed(4)}|${c.dist.toFixed(1)}`
      + `|${this.w}|${this.h}|${this.view.turn}|${this.showTerritory ? 1 : 0}|${this.focusMine ? 1 : 0}`;
    if (this._skyKey !== key) {
      this._skyKey = key;
      this.renderBackdrop(colorOf);
    }
    ctx.drawImage(this._sky, 0, 0, this.w, this.h);
    ctx.globalAlpha = this.dim(null);           // the sky belongs to nobody
    if (this.showStars) this.drawSky(ctx);    // live, keeps rotating
    ctx.globalAlpha = 1;
  }

  renderBackdrop(colorOf) {
    if (!this._sky) this._sky = document.createElement('canvas');
    const cv = this._sky;
    const W = Math.max(1, Math.round(this.w * this.dpr)), H = Math.max(1, Math.round(this.h * this.dpr));
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; this._skyCtx = null; }
    const ctx = this._skyCtx || (this._skyCtx = cv.getContext('2d'));
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#04060f';
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.globalAlpha = this.dim(null);
    this.drawGrid(ctx);
    ctx.globalAlpha = 1;
    if (this.showTerritory) {
      // The territory blobs are soft anyway - at half the CSS resolution
      // (a quarter or less of the pixels at DPR 2) they look the same, and
      // while the camera moves they are redrawn every frame.
      if (!this._terr) this._terr = document.createElement('canvas');
      const tc = this._terr;
      const tw = Math.max(1, Math.round(this.w * TERR_RES)), th = Math.max(1, Math.round(this.h * TERR_RES));
      if (tc.width !== tw || tc.height !== th) { tc.width = tw; tc.height = th; this._terrCtx = null; }
      const tx = this._terrCtx || (this._terrCtx = tc.getContext('2d'));
      tx.setTransform(1, 0, 0, 1, 0, 0);
      tx.clearRect(0, 0, tw, th);
      tx.setTransform(TERR_RES, 0, 0, TERR_RES, 0, 0);
      this.drawTerritory(tx, colorOf);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(tc, 0, 0, this.w, this.h);
      ctx.restore();
    }
  }

  /** Stars are far away: only the rotation counts - and it differs a little
   *  per size class, which gives the sky depth. */
  drawSky(ctx) {
    const b = this._b;
    const spin = SKY_CLASSES.map(c => {
      const a = this.phase * c.spin;
      return [Math.cos(a), Math.sin(a)];
    });
    const buckets = this._buckets || (this._buckets = Array.from({ length: 12 }, () => []));
    for (const bk of buckets) bk.length = 0;
    for (const s of this.stars) {
      const [co, si] = spin[s.li];
      const vx = s.v[0] * co - s.v[1] * si;
      const vy = s.v[0] * si + s.v[1] * co;
      const vz = s.v[2];
      const pz = vx * b.f[0] + vy * b.f[1] + vz * b.f[2];
      if (pz <= 0.2) continue;
      const k = this.focal / pz;
      const sx = this.w / 2 + (vx * b.r[0] + vy * b.r[1] + vz * b.r[2]) * k;
      const sy = this.h / 2 - (vx * b.u[0] + vy * b.u[1] + vz * b.u[2]) * k;
      if (sx < 0 || sy < 0 || sx > this.w || sy > this.h) continue;
      const tw = 0.8 + 0.2 * Math.sin(this.phase * 1.4 + s.tw);
      buckets[Math.max(0, Math.min(11, Math.floor(s.a * tw * 12)))].push(sx | 0, sy | 0, s.r);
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

  /** Grid in the mid-plane - without a floor everything floats in nothingness. */
  drawGrid(ctx) {
    const g = this.view.galaxy;
    const x0 = g.minX ?? 0, y0 = g.minY ?? 0;
    const x1 = g.maxX ?? g.width, y1 = g.maxY ?? g.height;
    const step = niceStep(Math.max(x1 - x0, y1 - y0) / 12);
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(120,160,220,0.11)';
    ctx.beginPath();
    for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) this.seg(ctx, [x, y0, 0], [x, y1, 0]);
    for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) this.seg(ctx, [x0, y, 0], [x1, y, 0]);
    ctx.stroke();
    // Map border a little stronger
    ctx.strokeStyle = 'rgba(140,180,240,0.22)';
    ctx.beginPath();
    this.seg(ctx, [x0, y0, 0], [x1, y0, 0]);
    this.seg(ctx, [x1, y0, 0], [x1, y1, 0]);
    this.seg(ctx, [x1, y1, 0], [x0, y1, 0]);
    this.seg(ctx, [x0, y1, 0], [x0, y0, 0]);
    ctx.stroke();
    ctx.restore();
  }

  /** A segment in space, clipped at the near plane. */
  seg(ctx, a, b) {
    let A = this.toCam(a[0], a[1], a[2]);
    let B = this.toCam(b[0], b[1], b[2]);
    if (A[2] <= NEAR && B[2] <= NEAR) return;
    if (A[2] <= NEAR) A = clipNear(A, B);
    else if (B[2] <= NEAR) B = clipNear(B, A);
    const p = this.toScreen(A), q = this.toScreen(B);
    ctx.moveTo(p[0], p[1]);
    ctx.lineTo(q[0], q[1]);
  }

  toScreen(c) {
    const s = this.focal / c[2];
    return [this.w / 2 + c[0] * s, this.h / 2 - c[1] * s];
  }

  drawTerritory(ctx, colorOf) {
    const v = this.view;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of v.planets) {
      if (!p.owner) continue;
      const pr = this.project(p.x, p.y, p.z);
      if (!pr) continue;
      // Close to the world the upper limit caps the filled area - otherwise a
      // single world paints half the screen.
      const r = Math.min(480, (230 + Math.min(45, p.pop || 0) * 4.5) * pr.s);
      if (pr.x + r < 0 || pr.y + r < 0 || pr.x - r > this.w || pr.y - r > this.h) continue;
      ctx.globalAlpha = (p.known === 'memory' ? 0.45 : 1) * this.dim(p.owner);
      ctx.drawImage(glowSprite(colorOf(p.owner)), pr.x - r, pr.y - r, r * 2, r * 2);
    }
    ctx.restore();
  }

  /**
   * Course lines from the ship along the path around the black hole, with
   * an arrowhead at the target. The fleet in focus (selected or under the
   * pointer) on top and in bold, the others step back.
   */
  drawCourses(ctx) {
    const v = this.view;
    const zone = holeZone(v.galaxy);
    const focusId = this.hover?.type === 'fleet' ? this.hover.id
      : this.selection?.type === 'fleet' ? this.selection.id : null;
    this._eta = null;
    const moving = v.fleets.filter(f => courseTarget(v, f))
      .sort((a, b) => (a.id === focusId) - (b.id === focusId));
    for (const f of moving) {
      const target = courseTarget(v, f);
      const path = route(f, target, zone);
      const spot = this._spots.get(f.id);
      const st = courseStyle(f, focusId);
      // Only the direction known (fog of war): fine dots, a little fainter.
      ctx.globalAlpha = this.dim(f.owner) * (target.heading ? 0.75 : 1);
      ctx.save();
      ctx.strokeStyle = st.color;
      ctx.lineWidth = st.width;
      ctx.setLineDash(target.heading ? [2, 4] : [6, 5]);
      ctx.lineDashOffset = -this.phase * 22;
      ctx.beginPath();
      // First piece from the ship on screen, the rest in space (clipped at
      // the near plane).
      const first = path[0] && this.project(path[0].x, path[0].y, path[0].z || 0);
      let prev = [f.x, f.y, f.z || 0];
      if (spot && first) {
        ctx.moveTo(spot.x, spot.y);
        ctx.lineTo(first.x, first.y);
        prev = [path[0].x, path[0].y, path[0].z || 0];
      }
      for (const w of (spot && first ? path.slice(1) : path)) {
        const p = [w.x, w.y, w.z || 0];
        this.seg(ctx, prev, p);
        prev = p;
      }
      ctx.stroke();
      ctx.restore();
      // Screen points of the whole line - for the arrowhead and the label.
      const pts = [spot ? [spot.x, spot.y] : null,
        ...path.map(w => { const q = this.project(w.x, w.y, w.z || 0); return q && [q.x, q.y]; })].filter(Boolean);
      const tp = this.project(target.x, target.y, target.z || 0);
      if (tp && pts.length > 1) {
        const [fx, fy] = pts[pts.length - 2];
        const tr = target.heading ? 0 : isMouth(target) ? this.mouthRadius(tp) * 0.7 + 6 : planetRadius(target) * tp.s + 10;
        arrowHead(ctx, fx, fy, tp.x, tp.y, tr, st.hot ? 11 : 8, st.color);
      }
      ctx.globalAlpha = 1;
      if (st.hot && f.mine && f.stats?.speed > 0 && pts.length > 1) {
        const turns = Math.max(1, Math.ceil(routeLength(f, path) / f.stats.speed));
        this._eta = { at: midpoint(pts), text: t('word.turns', { n: turns, count: turns }) };
      }
    }
  }

  /**
   * Screen position of every fleet: in orbit on the side of its course
   * (courses.js), en route where it flies.
   * @returns {Map<string, {x, y, heading, idx}>}
   */
  fleetSpots(v) {
    const spots = new Map();
    const byWorld = new Map();
    for (const f of v.fleets) {
      if (f.at == null) {
        const pr = this.project(f.x, f.y, f.z || 0);
        if (pr) spots.set(f.id, { x: pr.x, y: pr.y, heading: this.headingAngle(f, pr.x, pr.y) ?? 0, idx: 0 });
      } else if (v.planets[f.at]) {
        if (!byWorld.has(f.at)) byWorld.set(f.at, []);
        byWorld.get(f.at).push(f);
      }
    }
    // Fanned out at the size of a ship near the middle of the depth range.
    fanOut(v.fleets.filter(f => f.at == null && spots.has(f.id)).map(f => spots.get(f.id)), 30);
    for (const [pid, here] of byWorld) {
      const p = v.planets[pid];
      const pr = this.project(p.x, p.y, p.z || 0);
      if (!pr) continue;
      const scale = fleetScale(pr.s);
      const orr = planetRadius(p) * pr.s + ORBIT_R * scale;
      const slots = orbitSlots(here, f => this.headingAngle(f, pr.x, pr.y), f => f.owner === v.you);
      here.forEach((f, idx) => {
        const { a, heading } = slots.get(f.id);
        spots.set(f.id, { x: pr.x + Math.cos(a) * orr, y: pr.y + Math.sin(a) * orr, heading, idx });
      });
    }
    return spots;
  }

  /**
   * Range in space: the reach is a sphere around every own world, and drawn
   * spheres cannot be read. So instead of the space the targets are marked -
   * each world reachable for the selected own fleet gets a halo, the rest
   * recede. Same rule as the server (supplyNeed in shared/rules.js): distance
   * from the nearest supply base along the flyable path, a known wormhole
   * carrying the supply to its far side - or, for a fleet cut off from all
   * of them, from where it is.
   * Per planet: {need, ok, via, base} - via is the portal used, if any.
   * Cached per view, fleet and range; null without a selected own fleet.
   */
  reachMap() {
    const v = this.view;
    const f = this.selection?.type === 'fleet' ? v.fleets.find(x => x.id === this.selection.id) : null;
    if (!f?.mine || !(f.stats?.speed > 0)) return null;
    const range = f.stats.range || 0;
    const key = `${f.id}|${range}|${f.at}|${Math.round(f.x)}|${Math.round(f.y)}|${Math.round(f.z || 0)}`;
    if (this._reachFor === v && this._reachKey === key) return this._reachMap;
    const zone = holeZone(v.galaxy);
    const bases = v.planets.filter(p => suppliesMe(v, p.owner) && p.pop > 0.5);
    const nearest = (pt) => {
      let best = null, d = Infinity;
      for (const b of bases) {
        const x = travelDistance(b, pt, zone);
        if (x < d) { d = x; best = b; }
      }
      return { base: best, d };
    };
    // Portals that carry the supply to this fleet: only for a fleet on the
    // far side (as in supplyNeed).
    const direct = bases.length ? supplyDistance(bases, f, zone) : Infinity;
    const portals = [];
    for (const { a, b } of portalsOf(v)) {
      const home = nearest(a);
      if (home.base && home.d + travelDistance(b, f, zone) < direct) portals.push({ a, b, home });
    }
    // Cut off from all of them: its range counts from where it is (reachNeed).
    const alone = cutOff(bases, f, range, zone, portalsOf(v));
    const map = new Map();
    for (const p of v.planets) {
      const h = nearest(p);
      let r = { need: h.d, base: h.base, via: null };
      for (const w of portals) {
        const n = w.home.d + travelDistance(w.b, p, zone);
        if (n < r.need) r = { need: n, base: w.home.base, via: w };
      }
      if (alone) {
        const n = travelDistance(f, p, zone);
        if (n < r.need) r = { need: n, base: f, via: null };
      }
      if (!r.base) continue;
      r.need = Math.round(r.need);
      r.ok = r.need <= range;
      map.set(p.id, r);
    }
    map.range = range;
    this._reachFor = v; this._reachKey = key; this._reachMap = map;
    return map;
  }

  /**
   * On hover with an own fleet selected: the course it would fly, from the
   * ship (in flight from where it is, in orbit from its world) along the
   * path around the black hole to the world or wormhole under the pointer,
   * labeled with the turns - as on the flat map.
   */
  drawCoursePreview(ctx) {
    const v = this.view;
    const f = this.selection?.type === 'fleet' ? v.fleets.find(x => x.id === this.selection.id) : null;
    if (!f?.mine || v.spectator || !['planet', 'station', 'hole'].includes(this.hover?.type)) return;
    const target = this.hover.type === 'hole' ? v.wormholes?.find(m => m.id === this.hover.id) : v.planets[this.hover.id];
    const src = f.at != null ? v.planets[f.at] : f;
    if (!target || !src || (this.hover.type !== 'hole' && target.id === f.at)) return;
    const path = route(src, target, holeZone(v.galaxy));
    const spot = this._spots?.get(f.id);
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,.45)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    // First piece from the ship on screen, the rest in space
    const first = path[0] && this.project(path[0].x, path[0].y, path[0].z || 0);
    let prev = [src.x, src.y, src.z || 0];
    if (spot && first) { ctx.moveTo(spot.x, spot.y); ctx.lineTo(first.x, first.y); prev = [path[0].x, path[0].y, path[0].z || 0]; }
    for (const w of (spot && first ? path.slice(1) : path)) {
      const q = [w.x, w.y, w.z || 0];
      this.seg(ctx, prev, q);
      prev = q;
    }
    ctx.stroke();
    ctx.restore();
    const pts = [spot ? [spot.x, spot.y] : null,
      ...path.map(w => { const q = this.project(w.x, w.y, w.z || 0); return q && [q.x, q.y]; })].filter(Boolean);
    if (pts.length > 1 && f.stats?.speed > 0) {
      const turns = Math.max(1, Math.ceil(routeLength(src, path) / f.stats.speed));
      // Out of reach: the supply line says why (drawSupplyLine) - its numbers
      // go into this one label instead of a second one on top of it.
      const r = this.hover.type !== 'hole' && this._reach?.get(target.id);
      const far = r && r.need > 0 && !r.ok;
      const text = t('word.turns', { n: turns, count: turns })
        + (far ? ' · ' + t('map.reachNeed', { need: r.need, range: this._reach.range }) : '');
      this.badge(ctx, ...midpoint(pts), text, far ? '#ff7a7a' : '#ffd877', true);
    }
  }

  /**
   * On hover with an own fleet selected, for a world out of its reach: the
   * line the supply runs along, from the nearest own world (through the
   * wormhole, if that is shorter) to the target, labeled "need / range" in
   * red - why the fleet cannot fly there. Within reach the course preview
   * from the ship says all, and a second line from another world would only
   * confuse.
   */
  drawSupplyLine(ctx, p) {
    const r = p && this._reach?.get(p.id);
    if (!r || r.need === 0 || r.ok) return;
    const zone = holeZone(this.view.galaxy);
    const color = r.ok ? (r.via ? '#c4a0ff' : '#8cc4ff') : '#ff7a7a';
    const legs = r.via
      ? [[r.base, ...route(r.base, r.via.a, zone)], [r.via.b, ...route(r.via.b, p, zone)]]
      : [[r.base, ...route(r.base, p, zone)]];
    ctx.save();
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.75;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([2, 5]);
    ctx.lineDashOffset = -this.phase * 10;
    const pts = [];
    for (const leg of legs) {
      ctx.beginPath();
      for (let i = 0; i + 1 < leg.length; i++) {
        this.seg(ctx, [leg[i].x, leg[i].y, leg[i].z || 0], [leg[i + 1].x, leg[i + 1].y, leg[i + 1].z || 0]);
      }
      ctx.stroke();
      for (const w of leg) {
        const q = this.project(w.x, w.y, w.z || 0);
        if (q) pts.push([q.x, q.y]);
      }
    }
    ctx.restore();
    // Its numbers stand in the course preview's label - unless there is none.
    const f = v => v.fleets.find(x => x.id === this.selection?.id);
    if (pts.length > 1 && !(f(this.view)?.stats?.speed > 0)) {
      this.badge(ctx, ...midpoint(pts), t('map.reachNeed', { need: r.need, range: this._reach.range }), color, true);
    }
  }

  /** Halo behind a world the selected fleet can reach. */
  drawReachHalo(ctx, x, y, r, via) {
    const rgb = via ? '176,112,255' : '90,160,255';
    // Kept quiet: it marks, it should not compete with the owner rings.
    const R = r * 1.15 + 7;
    const g = ctx.createRadialGradient(x, y, r * 0.95, x, y, R);
    g.addColorStop(0, `rgba(${rgb},.14)`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = `rgba(${rgb},.28)`;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(x, y, r * 1.1 + 5, 0, Math.PI * 2); ctx.stroke();
  }

  drawWorld(ctx, it, colorOf, labels) {
    const { p, pr } = it;
    const reach = this._reach?.get(p.id);
    // With a fleet selected, worlds out of its range recede.
    const ctxAlpha = depthFade(pr.depth, this.cam.dist) * this.dim(p.owner)
      * (this._reach && !reach?.ok ? 0.4 : 1);
    // Plumb line to the mid-plane: only that shows how high the world lies
    if (Math.abs(p.z || 0) > 1) {
      const foot = this.project(p.x, p.y, 0);
      ctx.save();
      // Unexplored worlds recede, otherwise the picture is a forest of needles
      ctx.globalAlpha = (p.known === 'unknown' ? 0.15 : 0.33) * ctxAlpha;
      ctx.strokeStyle = p.owner ? colorOf(p.owner) : '#7d8aa5';
      ctx.lineWidth = 1;
      ctx.beginPath();
      this.seg(ctx, [p.x, p.y, p.z], [p.x, p.y, 0]);
      ctx.stroke();
      if (foot) {
        ctx.fillStyle = p.owner ? colorOf(p.owner) : '#7d8aa5';
        ctx.fillRect(foot.x - 1.5, foot.y - 1.5, 3, 3);
      }
      ctx.restore();
    }

    // focal/depth is exactly what the zoom is on the flat map:
    // a world dimension times this factor gives pixels.
    const scale = pr.s;
    ctx.save();
    ctx.globalAlpha = ctxAlpha;
    if (reach?.ok && reach.need > 0) this.drawReachHalo(ctx, pr.x, pr.y, planetRadius(p) * scale, reach.via);
    drawPlanet(ctx, p, pr.x, pr.y, scale, {
      scale,
      ownerColor: p.owner ? colorOf(p.owner) : null,
      selected: this.selection?.type === 'planet' && this.selection.id === p.id,
      hovered: this.hover?.type === 'planet' && this.hover.id === p.id,
      showName: false
    });
    ctx.restore();
    const r = planetRadius(p) * scale;

    // Orbital defense: the same circular orbit as on the flat map, just with
    // the projected size. The satellites always stay at home, so they belong
    // to the world and not to the fleets.
    if (p.defenses >= SHIELD_MIN) {
      ctx.save();
      ctx.globalAlpha = ctxAlpha * shieldShow(p);
      drawHexShield(ctx, pr.x, pr.y, r * 1.14 + 20 * orbitScale(scale), this.phase + p.id, 1, colorOf(p.owner));
      ctx.globalAlpha = ctxAlpha;
      this.badge(ctx, pr.x + r + 16, pr.y - r - 10, '×' + p.defenses, colorOf(p.owner));
      ctx.restore();
    } else if (p.defenses > 0) {
      const n = p.defenses;
      const sc = orbitScale(scale);
      ctx.save();
      ctx.globalAlpha = ctxAlpha;
      for (let i = 0; i < n; i++) {
        const a = this.phase * 0.25 + i * (Math.PI * 2 / n);
        const orr = r * 1.14 + 20 * sc;
        drawShip(ctx, {
          type: 'satellite', x: pr.x + Math.cos(a) * orr, y: pr.y + Math.sin(a) * orr,
          angle: a + Math.PI / 2, len: 19 * sc,
          color: colorOf(p.owner), phase: this.phase + i
        });
      }
      ctx.restore();
    }
    let st = null;
    if (p.station && p.owner) {
      ctx.save();
      ctx.globalAlpha = ctxAlpha;
      st = drawPlanetStation(ctx, p, pr.x, pr.y, r, orbitScale(scale), colorOf(p.owner), this.phase);
      ctx.restore();
    }
    let wr = null;
    if (p.wreck) {
      ctx.save();
      ctx.globalAlpha = ctxAlpha;
      wr = drawPlanetWreck(ctx, p, pr.x, pr.y, r, orbitScale(scale), this.phase);
      ctx.restore();
    }

    // Names fade out with size as on the flat map - in depth that means:
    // near worlds are labeled, distant ones are not.
    if (this.showNames) labels.push(...planetLabels(p, pr.x, pr.y, scale, r));
    this.hit.push({ type: 'planet', id: p.id, x: pr.x, y: pr.y, r: Math.max(10, r + 5) });
    // The station is part of its world: a click on its yard picks the world.
    if (st) this.hit.push({ type: 'planet', id: p.id, x: st.x, y: st.y, r: st.r });
    if (wr) this.hit.push({ type: 'planet', id: p.id, x: wr.x, y: wr.y, r: wr.r });
  }

  /**
   * Direction the ship icon points in - on screen, not in the world: in 3D
   * the camera tilts, so a world direction would be wrong here. The first
   * piece of the path is used (on the arc around the black hole the fleet
   * flies at an angle to the target), namely the first one that is long
   * enough when projected - otherwise the nose jitters at nearly reached
   * waypoints.
   */
  headingAngle(f, x, y) {
    const v = this.view;
    const target = courseTarget(v, f);
    if (!target) return null;
    for (const w of route(f, target, holeZone(v.galaxy))) {
      const t = this.project(w.x, w.y, w.z || 0);
      if (!t) continue;
      const dx = t.x - x, dy = t.y - y;
      if (dx * dx + dy * dy > 1) return Math.atan2(dy, dx);
    }
    return null;
  }

  /** Heading of a fleet with a course (from `from`, its world when in orbit) in the world - climbing or sinking too - {x, y, z} of length 1; null without a course. */
  worldHeading(f, from = f) {
    const target = courseTarget(this.view, f);
    if (!target) return null;
    for (const w of route(from, target, holeZone(this.view.galaxy))) {
      const dx = w.x - from.x, dy = w.y - from.y, dz = (w.z || 0) - (from.z || 0), l = Math.hypot(dx, dy, dz);
      if (l > 1) return { x: dx / l, y: dy / l, z: dz / l };
    }
    return null;
  }

  /**
   * How a ship at world point P with its bow at `angle` on screen lies as a
   * solid (shipsprites.js): in the plane of the galaxy, seen along the line
   * from the eye to P - with perspective that is not the camera's own
   * direction, away from the middle the plane is seen from another angle
   * and leans sideways. Null where it cannot be worked out.
   * @param {{x:number,y:number}} [dir] its heading in the world, if known - else from `angle`
   * @returns {{yaw:number, tilt:number, roll:number} | null}
   */
  solidPose(P, angle, dir) {
    const z = P.z || 0;
    let hx, hy, hz = 0;
    if (dir) ({ x: hx, y: hy, z: hz = 0 } = dir);
    else {
      // The direction in the plane whose picture on screen points at
      // `angle`: the projection near P, inverted.
      const d = 20;
      const S = this.project(P.x, P.y, z), X = this.project(P.x + d, P.y, z), Y = this.project(P.x, P.y + d, z);
      if (!S || !X || !Y) return null;
      const j11 = X.x - S.x, j21 = X.y - S.y, j12 = Y.x - S.x, j22 = Y.y - S.y;
      const det = j11 * j22 - j12 * j21;
      if (Math.abs(det) < 1e-9) return null;
      const cx = Math.cos(angle), cy = Math.sin(angle);
      hx = (j22 * cx - j12 * cy) / det; hy = (-j21 * cx + j11 * cy) / det;
      const hl = Math.hypot(hx, hy) || 1;
      hx /= hl; hy /= hl;
    }
    // The view at P: toward the viewer, and the screen's right and up across it
    const e = this._eye, b = this._b;
    const zt = unit([e[0] - P.x, e[1] - P.y, e[2] - z]);
    const rz = b.r[0] * zt[0] + b.r[1] * zt[1] + b.r[2] * zt[2];
    const x = unit([b.r[0] - rz * zt[0], b.r[1] - rz * zt[1], b.r[2] - rz * zt[2]]);
    const y = cross(zt, x);
    // The ship's up: the galaxy's (world z), tipped only as far as a climb
    // or a dive needs - the wings stay level.
    const up = unit([-hz * hx, -hz * hy, 1 - hz * hz]);
    const dot = (v, w) => v[0] * w[0] + v[1] * w[1] + v[2] * w[2];
    // That up leans sideways on screen by `roll`; in a view turned by that
    // the stage needs no lean, only the tilt.
    const rho = Math.atan2(-dot(up, x), dot(up, y));
    const c = Math.cos(rho), sn = Math.sin(rho);
    const x2 = [c * x[0] + sn * y[0], c * x[1] + sn * y[1], c * x[2] + sn * y[2]];
    const y2 = cross(zt, x2);
    const tilt = Math.atan2(dot(up, y2), dot(up, zt));
    const h = [hx, hy, hz];
    const a = Math.atan2(dot(h, y2) * Math.cos(tilt) - dot(h, zt) * Math.sin(tilt), dot(h, x2));
    return { yaw: a - Math.PI / 2, tilt, roll: -rho };
  }

  drawFleet(ctx, it, colorOf) {
    const { f, pr } = it;
    const v = this.view;
    const col = colorOf(f.owner);
    const lead = leadType(f);
    const scale = fleetScale(pr.s);
    ctx.save();
    ctx.globalAlpha = depthFade(pr.depth, this.cam.dist) * this.dim(f.owner);
    const spot = this._spots?.get(f.id);
    let x = spot?.x ?? pr.x, y = spot?.y ?? pr.y;
    // The heading in the world, so the ship keeps still while the camera
    // moves: taken from the screen it would turn with the camera (and be lost
    // when looking along the path). In flight and in orbit with a course the
    // way to the target; parked in orbit a fixed direction - as on the flat
    // map, own ones to +x, foreign ones the other way.
    const dir = courseTarget(v, f) ? this.worldHeading(f, it.anchor)
      : f.at != null ? { x: f.owner === v.you ? 1 : -1, y: 0, z: 0 } : null;
    const ship = (o) => {
      const pose = !this.lite && this.solidPose(it.anchor, o.angle, dir);
      if (!pose || !drawFleetSolid(ctx, o, f, lead, pose)) drawFleetShips(ctx, o, f, lead);
    };
    if (f.at != null) {
      ship({ x, y, angle: spot?.heading ?? 0, len: 24 * scale, color: col, phase: this.phase + (spot?.idx ?? 0) });
    } else {
      const ang = spot?.heading ?? this.headingAngle(f, x, y) ?? 0;
      drawTrail(ctx, x, y, ang, 46 * scale, col);
      ship({ x, y, angle: ang, len: 26 * scale, color: col, phase: this.phase });
    }
    const n = f.ships ? f.ships.length : f.count;
    if (n > 1) this.badge(ctx, x + 13 * scale, y - 11 * scale, '×' + n, col);
    if (this.selection?.type === 'fleet' && this.selection.id === f.id) this.ringAt(ctx, x, y, 16 * scale);
    ctx.restore();
    this.hit.push({ type: 'fleet', id: f.id, x, y, r: 14 * scale });
  }

  /**
   * Black hole with swirl. The arms lie in the galactic plane, not on a disc
   * facing the camera - that is why the perspective is right, and the rear
   * half disappears behind the maw.
   */
  drawHole(ctx, it, labels) {
    const { bh, pr } = it;
    const r = Math.max(HOLE_MIN_PX, bh.r * pr.s * HOLE_SCALE);
    const R = bh.r * HOLE_SCALE;                 // world dimension for the arms
    const z = bh.z || 0;
    const pieces = Math.max(6, Math.min(18, Math.round(r / 5)));

    const behind = [], inFront = [];
    for (let k = 0; k < SWIRL.arms; k++) {
      let prev = null;
      for (let i = 0; i <= pieces; i++) {
        const t = i / pieces;
        const [dx, dy] = swirlPoint(R, this.phase, k, t);
        const p = [bh.x + dx, bh.y + dy, z];
        if (prev) {
          const mid = this.toCam((prev[0] + p[0]) / 2, (prev[1] + p[1]) / 2, z);
          (mid[2] > pr.depth ? behind : inFront).push([prev, p, t]);
        }
        prev = p;
      }
    }
    const paintArms = (list) => {
      for (const [a, b, t] of list) {
        swirlStroke(ctx, r, t);
        ctx.beginPath();
        this.seg(ctx, a, b);
        ctx.stroke();
      }
    };
    ctx.save();
    paintArms(behind);
    drawHoleCore(ctx, pr.x, pr.y, r);
    paintArms(inFront);
    // Border of the exclusion zone, in the galactic plane - otherwise the
    // fleets' detour looks like a bug.
    const zr = holeZone(this.view.galaxy).r;
    ctx.strokeStyle = 'rgba(150,190,255,.26)';
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 7]);
    ctx.lineDashOffset = this.phase * 9;
    ctx.beginPath();
    const N = 48;
    for (let i = 0; i < N; i++) {
      const a0 = i / N * Math.PI * 2, a1 = (i + 1) / N * Math.PI * 2;
      this.seg(ctx, [bh.x + Math.cos(a0) * zr, bh.y + Math.sin(a0) * zr, z],
                    [bh.x + Math.cos(a1) * zr, bh.y + Math.sin(a1) * zr, z]);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
    if (this.showNames) {
      labels.push({ text: bh.name, x: pr.x, y: pr.y + r * 1.5 + 11, color: '#9ec8f5', size: 12.5 });
    }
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
    const pr = this.project(p.x, p.y, p.z);
    if (!pr) return;
    const lines = [];
    if (p.known === 'unknown') {
      lines.push([t('map.tooltipUnknown'), '#9aa8c4']);
    } else {
      const owner = p.owner ? (this.view.players.find(q => q.id === p.owner) || {}) : null;
      lines.push([t('map.tooltipTemp', { temp: Math.round(p.temp), grav: (+p.grav).toFixed(2) }), '#d6deef']);
      lines.push([t('map.tooltipPop', { pop: (+p.pop).toFixed(1), ore: Math.round(p.metalReserve) }), '#9aa8c4']);
      if (owner) lines.push([owner.name, owner.color || '#fff']);
      if (p.wreck) lines.push([t('map.tooltipWreck', { metal: Math.round(p.wreck.metal) }), WRECK_COLOR]);
    }
    lines.push([t('map.tooltipHeight', { z: ((p.z || 0) > 0 ? '+' : '') + Math.round(p.z || 0) }), '#67738c']);
    this.tooltipAt(ctx, pr.x, pr.y, p.name, lines);
  }

  /** Box beside a point on screen: a title and colored lines. */
  tooltipAt(ctx, px, py, title, lines) {
    ctx.save();
    ctx.font = '13px Inter, system-ui, sans-serif';
    const w = Math.max(...lines.map(l => ctx.measureText(l[0]).width), ctx.measureText(title).width) + 18;
    const h = lines.length * 16 + 28;
    let x = px + 18, y = py - h / 2;
    if (x + w > this.w - 8) x = px - 18 - w;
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

  /** Move the target point in the image plane - step size by distance. */
  pan(dx, dy) {
    const k = this.cam.dist / this.focal;
    const b = this._b || this.basis();
    this.cam.tx -= (b.r[0] * dx - b.u[0] * dy) * k;
    this.cam.ty -= (b.r[1] * dx - b.u[1] * dy) * k;
    this.cam.tz -= (b.r[2] * dx - b.u[2] * dy) * k;
  }

  _bind() {
    const cv = this.cv;
    // rightMouse: the press is a right mouse click - pointerup orders the
    // course then, contextmenu must not do it a second time.
    let dragging = false, moved = false, panning = false, rightMouse = false, last = null;
    // Two fingers: distance zooms, the midpoint moves the target point.
    // Rotating stays with the single finger - otherwise no course could be
    // held in 3D.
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
      panning = e.shiftKey || e.button === 1;
      rightMouse = e.pointerType === 'mouse' && e.button === 2;
      last = { x: e.offsetX, y: e.offsetY };
    });

    cv.addEventListener('pointermove', (e) => {
      this.poke();
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      if (pointers.size >= 2 && pinch) {
        const now = midpoint();
        if (pinch.d > 0 && now.d > 0) this.zoomBy(now.d / pinch.d);
        this.pan(now.x - pinch.x, now.y - pinch.y);
        pinch = now;
        return;
      }
      if (dragging) {
        const dx = e.offsetX - last.x, dy = e.offsetY - last.y;
        if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
        if (moved) {
          if (panning) {
            this.pan(dx, dy);
          } else {
            this.cam.yaw -= dx * 0.006;
            this.cam.pitch = Math.max(-PITCH_MAX, Math.min(PITCH_MAX, this.cam.pitch + dy * 0.006));
          }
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
      const wasMulti = pointers.size > 1;
      release(e);
      if (wasMulti) { dragging = false; return; }
      dragging = false;
      cv.classList.remove('dragging');
      if (moved) return;
      const h = this.pick(e.offsetX, e.offsetY);
      if (e.button === 2) { this.onOrder(h); return; }
      if (e.shiftKey) { this.onOrder(h); return; }
      this.onSelect(h);
    });

    // Only for a long press on touch or the menu key - a right mouse click is
    // already handled on pointerup (before, it ordered the course twice).
    cv.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (rightMouse) return;
      this.onOrder(this.pick(e.offsetX, e.offsetY));
    });

    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.poke();
      this.zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15);
    }, { passive: false });

    window.addEventListener('resize', () => this.resize());
  }
}

// ---------------------------------------------------------------- Tools
function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function unit(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
function clipNear(a, b) {
  const t = (NEAR - a[2]) / (b[2] - a[2]);
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, NEAR];
}
function bounds(planets) {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (const p of planets) {
    if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x;
    if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y;
    const z = p.z || 0;
    if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  return { x0, y0, z0, x1, y1, z1 };
}
/** Distant worlds recede - otherwise front and back are equally loud. */
/**
 * Depth effect: whatever lies behind the target point recedes - everything in
 * front of it stays opaque. The old curve already faded the foreground (in the
 * fitted view no world was fully opaque anymore): stars and grid shone through
 * the planets, and the painter's algorithm lost exactly the occlusion it is
 * there for.
 */
function depthFade(depth, camDist) {
  const t = depth / Math.max(1, camDist);
  return Math.max(0.5, Math.min(1, 1 - (t - 1.05) * 0.5));
}
function niceStep(raw) {
  const pow = Math.pow(10, Math.floor(Math.log10(Math.max(1, raw))));
  const n = raw / pow;
  return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * pow;
}
function makeStars(n) {
  let seed = 90210;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const stars = [];
  for (let i = 0; i < n; i++) {
    // evenly distributed on the sphere
    const u = rnd() * 2 - 1, a = rnd() * Math.PI * 2, s = Math.sqrt(1 - u * u);
    const w = rnd();
    const li = w < 0.72 ? 0 : w < 0.93 ? 1 : 2;     // many small, few large
    stars.push({
      v: [s * Math.cos(a), s * Math.sin(a), u],
      li,
      r: Math.max(1, Math.round(SKY_CLASSES[li].r)),
      a: 0.3 + rnd() * 0.65,
      tw: rnd() * Math.PI * 2
    });
  }
  return stars;
}
function leadType(f) {
  const order = ['alienCarrier', 'alienFighter', 'destroyer', 'fighter', 'colony', 'transport', 'tanker', 'scout', 'satellite'];
  const types = new Set((f.ships || []).map(s => s.type));
  for (const t of order) if (types.has(t)) return t;
  return 'fighter';
}

export { planetThumb, planetRadius };
