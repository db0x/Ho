// Sound effects. Everything is synthesized in the browser - no audio files,
// no dependencies, no build step.
//
// Structure: play(name) looks up a recipe, creates a bus (volume + stereo
// position) for this one sound and assembles it from tones and noise.
// Throttling prevents a turn with five space battles from turning into noise:
// identical effects are staggered and limited.

const KEY = 'ho-audio';
// Output boost: the recipes are mixed quietly so ten simultaneous effects do
// not build up. The limiter catches the peaks.
const TRIM = 2.0;
// A running audio context costs CPU time even in silence; after this much
// silence we suspend it, and the next sound wakes it up again.
const IDLE_SUSPEND_MS = 20000;

export class Sfx {
  constructor() {
    const s = load();
    this.on = s.on;
    this.volume = s.volume;
    this.ctx = null;
    this.master = null;
    this._noise = null;
    this._recent = new Map();   // recipe name -> {last, n, since}
    this._pitch = 1;            // random spread of the current sound
    this._idle = null;          // suspend timer
    this._rendered = new Map(); // render function -> cached buffer variants
    this._everRan = false;
  }

  /** Audio may only start after a user action - hence late and lazy. */
  start() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { this.ctx = new AC(); } catch { return null; }
      // Limiter so simultaneous effects do not clip
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 6;
      comp.attack.value = 0.004;
      comp.release.value = 0.18;
      this.master = this.ctx.createGain();
      this.master.gain.value = this.on ? this.volume * TRIM : 0;
      this.master.connect(comp);
      comp.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    if (this.ctx.state === 'running') this._everRan = true;
    return this.ctx;
  }

  /** Suspend the context after a longer silence - otherwise it keeps computing. */
  keepAwake() {
    clearTimeout(this._idle);
    this._idle = setTimeout(() => {
      if (this.ctx?.state === 'running') this.ctx.suspend().catch(() => {});
    }, IDLE_SUSPEND_MS);
  }

  setEnabled(on) {
    this.on = !!on;
    save(this);
    if (this.on) { this.start(); this.apply(); this.keepAwake(); return; }
    if (this.master) this.master.gain.value = 0;
    clearTimeout(this._idle);
    if (this.ctx?.state === 'running') this.ctx.suspend().catch(() => {});
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    save(this);
    this.apply();
  }

  apply() {
    if (this.master) this.master.gain.value = this.on ? this.volume * TRIM : 0;
  }

  /**
   * Plays an effect.
   * @param {string} name recipe name
   * @param {{pan?:number, gain?:number}} opts pan -1..1 (left/right), gain factor
   */
  play(name, opts = {}) {
    if (!this.on) return;
    const rec = RECIPES[name];
    if (!rec) return;
    const ctx = this.start();
    if (!ctx || ctx.state === 'closed') return;
    // Before the first user action the browser allows no sound - then do not
    // schedule anything, otherwise everything bursts out at once on wake-up.
    if (ctx.state !== 'running' && !this._everRan) return;

    // A little lead time on wake-up so the beginning is not swallowed
    const lead = ctx.state === 'running' ? 0.005 : 0.09;
    const now = ctx.currentTime;
    const r = this._recent.get(name) || { last: 0, n: 0, since: 0 };
    if (now - r.since > 1) { r.n = 0; r.since = now; }
    if (r.n >= (rec.max ?? 4)) return;
    const at = Math.max(now + lead, r.last + (rec.gap ?? 0.07));
    if (at > now + 0.9) return;          // too much at once: discard
    r.last = at; r.n++;
    this._recent.set(name, r);

    // Slight pitch spread so repetitions do not sound mechanical
    this._pitch = 1 + (Math.random() - 0.5) * (rec.vary ?? 0.05);
    rec.build(this, this.bus(opts), at);
    this.keepAwake();
  }

  /** Bus for a single sound: volume and position in the stereo image. */
  bus({ pan = 0, gain = 1 } = {}) {
    const g = this.ctx.createGain();
    g.gain.value = gain;
    if (this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      g.connect(p);
      p.connect(this.master);
    } else {
      g.connect(this.master);          // older browsers: centered
    }
    return g;
  }

  // -------------------------------------------------------- Building blocks

  /** A tone with an envelope; from/to describe the pitch curve. */
  tone(bus, at, { type = 'sine', from, to = from, dur = 0.2, gain = 0.2, attack = 0.005, filter = 0, q = 0 }) {
    const ctx = this.ctx;
    const f0 = Math.max(10, from * this._pitch), f1 = Math.max(10, to * this._pitch);
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, at);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, at + dur);
    const g = env(ctx, at, dur, gain, attack);
    o.connect(g);
    let tail = g;
    if (filter) {
      const bq = ctx.createBiquadFilter();
      bq.type = 'lowpass';
      bq.frequency.value = filter;
      if (q) bq.Q.value = q;
      g.connect(bq);
      tail = bq;
    }
    tail.connect(bus);
    o.start(at);
    o.stop(at + dur + 0.03);
  }

  /** Filtered noise - explosions, engines, wind. */
  noise(bus, at, { dur = 0.3, type = 'lowpass', from = 1200, to = from, q = 1, gain = 0.2, attack = 0.005 }) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer();
    src.loop = true;
    const bq = ctx.createBiquadFilter();
    bq.type = type;
    bq.Q.value = q;
    const f0 = Math.max(20, from * this._pitch), f1 = Math.max(20, to * this._pitch);
    bq.frequency.setValueAtTime(f0, at);
    if (f1 !== f0) bq.frequency.exponentialRampToValueAtTime(f1, at + dur);
    const g = env(ctx, at, dur, gain, attack);
    src.connect(bq);
    bq.connect(g);
    g.connect(bus);
    src.start(at);
    src.stop(at + dur + 0.03);
  }

  /** Sequence of tones spaced by step. */
  seq(bus, at, freqs, step, opts) {
    freqs.forEach((f, i) => this.tone(bus, at + i * step, { ...opts, from: f, to: opts.to ?? f }));
  }

  /** A sound rendered sample by sample, from one of a few cached variants; pitch via playback rate. */
  rendered(bus, at, render, { gain = 0.3 } = {}) {
    const ctx = this.ctx;
    if (!this._rendered.has(render)) this._rendered.set(render, []);
    const set = this._rendered.get(render);
    const k = Math.floor(Math.random() * RENDER_VARIANTS);
    set[k] ??= render(ctx);
    const src = ctx.createBufferSource();
    src.buffer = set[k];
    src.playbackRate.value = this._pitch;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(g);
    g.connect(bus);
    src.start(at);
  }

  noiseBuffer() {
    if (!this._noise) {
      const n = Math.floor(this.ctx.sampleRate * 0.8);
      const buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      this._noise = buf;
    }
    return this._noise;
  }
}

const RENDER_VARIANTS = 4;

/**
 * Red alert in the spirit of an old starship bridge: a hollow, tubular whoop
 * that climbs from about 460 to 880 Hz in 0.7 s, nearly evenly, with a slight
 * stepped warble - then a long breath of pause, every 1.8 s, three times.
 * Built from harmonics: the second loudest, the first and third 6 dB below,
 * the rest falling away steeply - that gives the hollow sound. Loudest a
 * little past the middle, then fading, cut off at the top. Two soft echoes,
 * as if it rang down the ship's corridors.
 */
const RED_ALERT_HARMONICS = [0.5, 1, 0.5, 0.13, 0.035, 0.022];
function renderRedAlert(ctx) {
  const sr = ctx.sampleRate;
  const whoops = 3, period = 1.8, sweep = 0.7, release = 0.03;
  const dur = period * (whoops - 1) + sweep + 0.5;
  const n = Math.floor(sr * dur);
  const dry = new Float32Array(n);
  const norm = RED_ALERT_HARMONICS.reduce((s, h) => s + h, 0);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const k = Math.floor(t / period), u = t - k * period;
    if (k >= whoops || u > sweep + release) { phase = 0; continue; }
    const p = Math.min(1, u / sweep);
    // 460 -> 880 Hz, evenly at first, levelling off at the top, warbling in small steps
    const f = (460 + 420 * (1 - Math.pow(1 - p, 1.2))) * (1 + 0.008 * Math.sin(2 * Math.PI * 9 * u));
    phase = (phase + f / sr) % 1;
    let osc = 0;
    for (let h = 0; h < RED_ALERT_HARMONICS.length; h++) osc += RED_ALERT_HARMONICS[h] * Math.sin(2 * Math.PI * (h + 1) * phase);
    // Swells to its peak at 55 %, sinks to 60 % by the top, then cut off
    const shape = p < 0.55 ? 0.7 + 0.3 * Math.sin(Math.PI / 2 * p / 0.55) : 1 - 0.4 * (p - 0.55) / 0.45;
    const env = Math.min(1, u / 0.03) * (u < sweep ? 1 : Math.max(0, 1 - (u - sweep) / release)) * shape;
    dry[i] = Math.tanh(osc / norm * env * 1.6);
  }
  // Corridor: one echo feeding back, one dull slap
  const buf = ctx.createBuffer(1, n, sr);
  const d = buf.getChannelData(0);
  const d1 = Math.floor(sr * 0.115), d2 = Math.floor(sr * 0.19);
  let peak = 0, dull = 0;
  for (let i = 0; i < n; i++) {
    const slap = i >= d2 ? dry[i - d2] : 0;
    dull += 0.25 * (slap - dull);
    d[i] = dry[i] + (i >= d1 ? 0.18 * d[i - d1] : 0) + 0.12 * dull;
    peak = Math.max(peak, Math.abs(d[i]));
  }
  const fade = Math.floor(sr * 0.08);
  for (let i = 0; i < fade; i++) d[n - 1 - i] *= i / fade;
  if (peak > 0) for (let i = 0; i < n; i++) d[i] /= peak;
  return buf;
}

/**
 * One explosion as a buffer: brown noise for the rumble, white noise behind
 * a filter that opens only to a muffled 2.6 kHz at the bang and then closes,
 * a dull crackle in the first half second, a deep thump - and everything
 * driven into saturation, which is what makes it sound big. A last low-pass
 * takes the fizz off the saturation: heard through a hull, not in open air.
 * Full level for a moment, then a tail of about a second.
 */
function renderBlast(ctx, dur = 1.4) {
  const sr = ctx.sampleRate, n = Math.floor(sr * dur);
  const buf = ctx.createBuffer(1, n, sr);
  const d = buf.getChannelData(0);
  let brown = 0, lp = 0, lp2 = 0, crack = 0, phase = 0, peak = 0, out = 0;
  const crackFade = Math.exp(-1 / (0.006 * sr));
  const dull = 1 - Math.exp(-2 * Math.PI * 1500 / sr);   // final low-pass at 1.5 kHz
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const w = Math.random() * 2 - 1;
    brown = (brown + 0.02 * w) / 1.02;
    // Filter: from about 2.6 kHz at the bang down to a dull 140 Hz
    const fc = 140 + 2500 * Math.exp(-t / 0.07);
    lp += (1 - Math.exp(-2 * Math.PI * fc / sr)) * (w - lp);
    lp2 += (1 - Math.exp(-2 * Math.PI * fc / sr)) * (lp - lp2);
    const env = t < 0.006 ? t / 0.006 : t < 0.08 ? 1 : Math.exp(-(t - 0.08) / 0.3);
    // Crackle: sparse bursts of filtered noise - debris, not sparks
    if (t < 0.45 && Math.random() < 50 * (1 - t / 0.45) / sr) crack = 0.2 + Math.random() * 0.35;
    crack *= crackFade;
    // Thump: 54 -> 36 Hz, carrying the blast for a fifth of a second
    phase += 2 * Math.PI * (36 + 18 * Math.exp(-t / 0.09)) / sr;
    const thump = Math.sin(phase) * Math.exp(-t / 0.18);
    const x = (brown * 3.6 + lp2 * 1.2) * env + crack * lp * 2 + thump * 1.3;
    out += dull * (Math.tanh(x * 1.8) - out);
    d[i] = out;
    peak = Math.max(peak, Math.abs(d[i]));
  }
  // Fade the last 50 ms so the tail does not click off
  const fade = Math.floor(sr * 0.05);
  for (let i = 0; i < fade; i++) d[n - 1 - i] *= i / fade;
  if (peak > 0) for (let i = 0; i < n; i++) d[i] /= peak;
  return buf;
}

/**
 * A blaster shot in the style of the struck steel cable: in a wire the high
 * frequencies travel faster than the low ones, so a hit arrives as a very
 * fast falling chirp with a metallic sheen - "pew". The wave runs back along
 * the wire and comes again, softer and duller - the "-ew".
 */
function renderLaser(ctx, dur = 0.26) {
  const sr = ctx.sampleRate, n = Math.floor(sr * dur);
  const buf = ctx.createBuffer(1, n, sr);
  const d = buf.getChannelData(0);
  const f0 = 3600 + Math.random() * 900, f1 = 170 + Math.random() * 60;
  const tau = 0.04 + Math.random() * 0.012;
  const wobble = 55 + Math.random() * 25;            // the cable's own vibration
  const chirp = (t, ph) => {
    const f = f1 + (f0 - f1) * Math.exp(-t / tau);
    ph.p += 2 * Math.PI * f * (1 + 0.04 * Math.sin(2 * Math.PI * wobble * t)) / sr;
    // Fundamental plus a slightly inharmonic overtone: metal, not a pure beep
    return Math.sin(ph.p) + 0.35 * Math.sin(ph.p * 2.76) + 0.15 * Math.sin(ph.p * 5.4);
  };
  const echo = 0.034, a = { p: 0 }, b = { p: 0 };
  let peak = 0, lp = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const env = (t < 0.002 ? t / 0.002 : 1) * Math.exp(-t / 0.06);
    let x = chirp(t, a) * env;
    if (t >= echo) {
      const te = t - echo;
      x += chirp(te, b) * 0.45 * Math.exp(-te / 0.07);
    }
    lp += 0.45 * (x - lp);                            // takes the edge off the overtones
    d[i] = Math.tanh(lp * 1.6);
    peak = Math.max(peak, Math.abs(d[i]));
  }
  const fade = Math.floor(sr * 0.02);
  for (let i = 0; i < fade; i++) d[n - 1 - i] *= i / fade;
  if (peak > 0) for (let i = 0; i < n; i++) d[i] /= peak;
  return buf;
}

/** Seconds of the meteor rushing in before the impact sound hits - start it this much early. */
export const IMPACT_LEAD = 0.55;

/**
 * A meteor strikes a world. First it rushes in: noise behind a filter
 * sinking from a hiss to a roar, swelling, a falling whistle on top - cut
 * short by the hit. Then a sharp crack, a deep thump sinking to 28 Hz, and a
 * wall of brown noise behind a closing filter that rolls on for seconds,
 * all driven into saturation. Under the tail the fire crackles in sparse,
 * dull pops. A last low-pass: heard through the hull of a ship in orbit.
 */
function renderImpact(ctx, dur = 4.4) {
  const sr = ctx.sampleRate, n = Math.floor(sr * dur);
  const buf = ctx.createBuffer(1, n, sr);
  const d = buf.getChannelData(0);
  const lead = IMPACT_LEAD;
  let roarLo = 0, roarHi = 0, whistle = 0, brown = 0, lp = 0, lp2 = 0, crackLp = 0;
  let phase = 0, pop = 0, popLp = 0, out = 0, peak = 0;
  const popFade = Math.exp(-1 / (0.012 * sr));
  const dull = 1 - Math.exp(-2 * Math.PI * 3200 / sr);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const w = Math.random() * 2 - 1;
    brown = (brown + 0.02 * w) / 1.02;
    let x = 0;
    if (t < lead) {
      // Rushing in: a band of noise from a hiss down to a roar, swelling
      const q = t / lead;
      const fc = 3200 * Math.pow(0.2, q);
      roarHi += (1 - Math.exp(-2 * Math.PI * fc / sr)) * (w - roarHi);
      roarLo += (1 - Math.exp(-2 * Math.PI * fc * 0.35 / sr)) * (w - roarLo);
      whistle += 2 * Math.PI * (950 * Math.pow(0.4, q)) / sr;
      x = ((roarHi - roarLo) * 2.2 + Math.sin(whistle) * 0.12) * q * q;
    } else {
      const u = t - lead;
      // Crack: bright noise, gone within a few milliseconds
      crackLp += 0.35 * (w - crackLp);
      const crack = (w - crackLp) * Math.exp(-u / 0.012) * 1.4;
      // Thump: 68 -> 28 Hz
      phase += 2 * Math.PI * (28 + 40 * Math.exp(-u / 0.12)) / sr;
      const thump = Math.sin(phase) * Math.exp(-u / 0.55) * 1.5;
      // Rumble: a filter closing from 2 kHz to 110 Hz, rolling slowly
      const fc = 110 + 1900 * Math.exp(-u / 0.1);
      const a = 1 - Math.exp(-2 * Math.PI * fc / sr);
      lp += a * (w - lp);
      lp2 += a * (lp - lp2);
      const env = (u < 0.008 ? u / 0.008 : Math.exp(-u / 1.0)) * (1 + 0.3 * Math.sin(2 * Math.PI * 2.7 * u) * Math.min(1, u / 0.4));
      const rumble = (brown * 3.8 + lp2 * 1.4) * env;
      // The fire: sparse pops, thinning out
      if (u > 0.35 && Math.random() < 22 * Math.exp(-u / 2.2) / sr) pop = 0.25 + Math.random() * 0.4;
      pop *= popFade;
      popLp += 0.18 * (w * pop - popLp);
      x = crack + thump + rumble + popLp * 2.2 * Math.exp(-u / 2.5);
    }
    out += dull * (Math.tanh(x * 1.7) - out);
    d[i] = out;
    peak = Math.max(peak, Math.abs(out));
  }
  const fade = Math.floor(sr * 0.15);
  for (let i = 0; i < fade; i++) d[n - 1 - i] *= i / fade;
  if (peak > 0) for (let i = 0; i < n; i++) d[i] /= peak;
  return buf;
}

/**
 * A ship goes into the scrap press: the hydraulics groan, the hull crunches
 * in grainy bursts behind a filter that closes as the metal gets denser,
 * and in between plates fall off and ring - inharmonic partials, like
 * struck sheet metal. Ends in silence for the chime of the recovered metal.
 */
function renderRecycle(ctx, dur = 0.85) {
  const sr = ctx.sampleRate, n = Math.floor(sr * dur);
  const buf = ctx.createBuffer(1, n, sr);
  const d = buf.getChannelData(0);
  // Falling plates: when, pitch, loudness
  const clanks = [0.06, 0.19, 0.31, 0.47].map((at, i) => ({
    at: at + Math.random() * 0.03, f: (980 - i * 150) * (0.92 + Math.random() * 0.16), g: 0.55 - i * 0.08
  }));
  const partials = [1, 2.76, 5.4, 8.93];
  let bp1 = 0, bp2 = 0, grain = 0, motor = 0, peak = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const w = Math.random() * 2 - 1;
    // Crunching: short grains of noise, densest at the start
    if (Math.random() < 260 * Math.exp(-t / 0.35) / sr) grain = 0.4 + Math.random() * 0.6;
    grain *= Math.exp(-1 / (0.012 * sr));
    // Resonant band-pass (state variable), sweeping from 2.4 kHz down to 500 Hz
    const fc = 500 + 1900 * Math.exp(-t / 0.22);
    const k = 2 * Math.sin(Math.PI * fc / sr);
    bp2 += k * bp1;
    bp1 += k * (w * grain - bp2 - 0.35 * bp1);
    // The press: a low saw that sags under the load
    motor = (motor + (48 + 22 * Math.exp(-t / 0.3)) / sr) % 1;
    const press = (motor * 2 - 1) * 0.35 * Math.min(1, t / 0.03) * Math.exp(-t / 0.4);
    let ring = 0;
    for (const c of clanks) {
      const tc = t - c.at;
      if (tc < 0) continue;
      const e = c.g * Math.exp(-tc / 0.09);
      partials.forEach((m, j) => { ring += e * Math.sin(2 * Math.PI * c.f * m * tc) / (1 + j * 1.3); });
    }
    const fadeOut = t > dur - 0.25 ? (dur - t) / 0.25 : 1;
    d[i] = Math.tanh((bp1 * 1.6 + press + ring * 0.8) * 1.4) * fadeOut;
    peak = Math.max(peak, Math.abs(d[i]));
  }
  if (peak > 0) for (let i = 0; i < n; i++) d[i] /= peak;
  return buf;
}

function env(ctx, at, dur, gain, attack) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), at + Math.min(attack, dur * 0.5));
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  return g;
}

// ---------------------------------------------------------------- Recipes
// max/gap = throttling, vary = pitch spread.
const RECIPES = {
  // UI
  click: { max: 5, gap: 0.03, build: (s, b, t) => {
    s.tone(b, t, { type: 'triangle', from: 520, to: 430, dur: 0.045, gain: 0.05 });
    s.noise(b, t, { dur: 0.03, type: 'highpass', from: 2600, gain: 0.025 });
  } },
  select: { gap: 0.04, build: (s, b, t) => {
    s.tone(b, t, { type: 'sine', from: 620, to: 880, dur: 0.1, gain: 0.08 });
  } },
  selectFleet: { gap: 0.04, build: (s, b, t) => {
    s.tone(b, t, { type: 'triangle', from: 430, to: 560, dur: 0.11, gain: 0.07 });
    s.noise(b, t, { dur: 0.13, type: 'bandpass', from: 900, to: 1700, q: 2, gain: 0.05 });
  } },
  deselect: { gap: 0.04, build: (s, b, t) => {
    s.tone(b, t, { type: 'sine', from: 520, to: 380, dur: 0.08, gain: 0.045 });
  } },
  deny: { max: 2, build: (s, b, t) => {
    s.tone(b, t, { type: 'square', from: 190, to: 150, dur: 0.17, gain: 0.07, filter: 900 });
  } },
  chat: { max: 2, gap: 0.12, build: (s, b, t) => {
    s.seq(b, t, [659, 988], 0.06, { type: 'sine', dur: 0.12, gain: 0.05 });
  } },
  offline: { max: 1, build: (s, b, t) => {
    s.seq(b, t, [400, 300, 220], 0.12, { type: 'square', dur: 0.2, gain: 0.06, filter: 800 });
  } },

  // Orders
  course: { max: 3, gap: 0.08, vary: 0.09, build: (s, b, t) => {
    s.noise(b, t, { dur: 0.34, type: 'lowpass', from: 300, to: 2800, q: 1.3, gain: 0.1, attack: 0.09 });
    s.tone(b, t, { type: 'sawtooth', from: 180, to: 760, dur: 0.3, gain: 0.05, filter: 1800 });
  } },
  ready: { max: 2, build: (s, b, t) => {
    s.seq(b, t, [587, 880], 0.085, { type: 'sine', dur: 0.2, gain: 0.1 });
  } },
  unready: { max: 2, build: (s, b, t) => {
    s.seq(b, t, [740, 494], 0.08, { type: 'sine', dur: 0.18, gain: 0.08 });
  } },

  // Turn change
  start: { max: 1, build: (s, b, t) => {
    s.tone(b, t, { type: 'sine', from: 60, to: 120, dur: 1.1, gain: 0.2, attack: 0.35 });
    s.seq(b, t + 0.25, [392, 523, 659], 0.1, { type: 'triangle', dur: 0.6, gain: 0.08 });
  } },
  turn: { max: 1, build: (s, b, t) => {
    s.tone(b, t, { type: 'sine', from: 92, to: 54, dur: 0.6, gain: 0.22 });
    s.noise(b, t, { dur: 0.5, type: 'lowpass', from: 420, to: 120, gain: 0.07 });
    s.seq(b, t + 0.06, [523, 659, 784], 0.055, { type: 'triangle', dur: 0.5, gain: 0.06 });
  } },

  // Turn events
  combat: { max: 3, gap: 0.14, vary: 0.16, build: (s, b, t) => {
    for (let i = 0; i < 3; i++) {                     // laser shots
      s.tone(b, t + i * 0.05 + Math.random() * 0.02,
        { type: 'sawtooth', from: 2100 - i * 200, to: 620, dur: 0.08, gain: 0.05, filter: 3200 });
    }
    for (let i = 0; i < 3; i++) {                     // impacts
      const at = t + 0.06 + i * 0.09 + Math.random() * 0.04;
      s.noise(b, at, { dur: 0.3, type: 'lowpass', from: 1800, to: 180, q: 0.9, gain: 0.15 });
      s.tone(b, at, { type: 'square', from: 300 - i * 60, to: 70, dur: 0.22, gain: 0.06, filter: 1200 });
    }
  } },
  // Battle window: a single shot and a perishing ship
  // In the spirit of the classic blaster "pew": see renderLaser
  laser: { max: 7, gap: 0.035, vary: 0.18, build: (s, b, t) => {
    s.rendered(b, t, renderLaser, { gain: 0.07 });
  } },
  // Rendered sample by sample (see renderBlast) - assembled from tones and
  // filtered white noise it only ever sounded like a balloon or a hiss.
  boom: { max: 3, gap: 0.09, vary: 0.16, build: (s, b, t) => {
    s.rendered(b, t, renderBlast, { gain: 0.34 });
  } },
  // Ships into the scrap press (renderRecycle), then the metal is booked:
  // a magnetic rise and a bright chime.
  recycle: { max: 2, gap: 0.3, vary: 0.08, build: (s, b, t) => {
    s.rendered(b, t, renderRecycle, { gain: 0.22 });
    s.noise(b, t + 0.62, { dur: 0.4, type: 'bandpass', from: 500, to: 3200, q: 3, gain: 0.05, attack: 0.3 });
    s.seq(b, t + 0.78, [659, 988, 1319], 0.07, { type: 'triangle', dur: 0.45, gain: 0.07 });
    s.tone(b, t + 0.92, { type: 'sine', from: 2637, dur: 0.6, gain: 0.025, attack: 0.01 });
  } },
  invade: { max: 2, gap: 0.2, build: (s, b, t) => {
    s.tone(b, t, { type: 'square', from: 110, to: 42, dur: 0.75, gain: 0.2, filter: 700 });
    s.noise(b, t, { dur: 0.8, type: 'lowpass', from: 900, to: 90, gain: 0.17, attack: 0.02 });
    s.seq(b, t + 0.12, [196, 147], 0.14, { type: 'sawtooth', dur: 0.4, gain: 0.06, filter: 900 });
  } },
  colonize: { max: 3, gap: 0.18, build: (s, b, t) => {
    s.seq(b, t, [523, 659, 784, 1046], 0.065, { type: 'triangle', dur: 0.4, gain: 0.08 });
    s.noise(b, t, { dur: 0.5, type: 'highpass', from: 3000, to: 6500, gain: 0.03, attack: 0.15 });
  } },
  settle: { max: 3, gap: 0.14, build: (s, b, t) => {
    s.seq(b, t, [523, 784], 0.07, { type: 'triangle', dur: 0.26, gain: 0.06 });
  } },
  build: { max: 3, gap: 0.11, vary: 0.09, build: (s, b, t) => {
    s.noise(b, t, { dur: 0.12, type: 'bandpass', from: 1400, q: 6, gain: 0.13 });
    s.tone(b, t, { type: 'square', from: 240, to: 180, dur: 0.1, gain: 0.07, filter: 1400 });
    s.noise(b, t + 0.1, { dur: 0.22, type: 'bandpass', from: 760, q: 4, gain: 0.08 });
    s.tone(b, t + 0.3, { type: 'triangle', from: 392, to: 523, dur: 0.18, gain: 0.05 });
  } },
  tech: { max: 2, gap: 0.25, build: (s, b, t) => {
    s.tone(b, t, { type: 'sine', from: 196, to: 392, dur: 0.6, gain: 0.06 });
    s.seq(b, t, [784, 988, 1175, 1568], 0.06, { type: 'sine', dur: 0.45, gain: 0.07 });
    s.noise(b, t + 0.05, { dur: 0.6, type: 'highpass', from: 4000, to: 9000, gain: 0.025, attack: 0.2 });
  } },
  terra: { max: 2, gap: 0.2, build: (s, b, t) => {
    s.noise(b, t, { dur: 0.6, type: 'bandpass', from: 400, to: 1800, q: 1.2, gain: 0.1, attack: 0.28 });
    s.tone(b, t, { type: 'sine', from: 220, to: 330, dur: 0.6, gain: 0.05 });
  } },
  arrive: { max: 3, gap: 0.09, build: (s, b, t) => {
    s.tone(b, t, { type: 'sine', from: 1175, to: 880, dur: 0.16, gain: 0.07 });
  } },
  warn: { max: 2, gap: 0.3, build: (s, b, t) => {
    s.seq(b, t, [880, 880], 0.12, { type: 'square', dur: 0.09, gain: 0.055, filter: 2400 });
  } },
  lost: { max: 2, gap: 0.25, build: (s, b, t) => {
    s.tone(b, t, { type: 'sine', from: 110, to: 70, dur: 0.9, gain: 0.12 });
    s.seq(b, t, [440, 349, 262], 0.13, { type: 'triangle', dur: 0.4, gain: 0.1 });
  } },
  eliminated: { max: 1, build: (s, b, t) => {
    s.tone(b, t, { type: 'sawtooth', from: 120, to: 48, dur: 1.5, gain: 0.15, filter: 500 });
    s.noise(b, t, { dur: 1.5, type: 'lowpass', from: 600, to: 80, gain: 0.1, attack: 0.12 });
  } },
  // The map expands: a wide, rising sound
  expand: { max: 1, build: (s, b, t) => {
    s.tone(b, t, { type: 'sine', from: 110, to: 220, dur: 1.3, gain: 0.12, attack: 0.3 });
    s.noise(b, t, { dur: 1.1, type: 'bandpass', from: 300, to: 2600, q: 0.8, gain: 0.09, attack: 0.5 });
    s.seq(b, t + 0.25, [440, 659, 880, 1319], 0.13, { type: 'sine', dur: 0.7, gain: 0.055 });
  } },
  // A wormhole: a deep, wavering drone sinking away, air rushing into the
  // throat, and a glassy shimmer on top - space folds.
  wormhole: { max: 1, gap: 0.6, build: (s, b, t) => {
    s.tone(b, t, { type: 'sine', from: 220, to: 55, dur: 1.6, gain: 0.13, attack: 0.25 });
    s.tone(b, t + 0.05, { type: 'triangle', from: 233, to: 58, dur: 1.5, gain: 0.06, attack: 0.3 });
    s.noise(b, t, { dur: 1.4, type: 'bandpass', from: 3200, to: 180, q: 2.2, gain: 0.1, attack: 0.5 });
    s.seq(b, t + 0.2, [1568, 1397, 1175, 988], 0.11, { type: 'sine', dur: 0.6, gain: 0.03 });
  } },
  // A meteor: rushing past - filtered noise sweeping down like a body
  // through thin air, a low rumble under it, a bright crackle of hot rock.
  meteor: { max: 1, gap: 0.5, build: (s, b, t) => {
    s.noise(b, t, { dur: 1.1, type: 'bandpass', from: 4200, to: 380, q: 1.4, gain: 0.1, attack: 0.18 });
    s.tone(b, t + 0.1, { type: 'sine', from: 92, to: 54, dur: 1.0, gain: 0.1, attack: 0.2 });
    s.noise(b, t + 0.25, { dur: 0.35, type: 'highpass', from: 6000, to: 3500, gain: 0.03, attack: 0.02 });
  } },
  // Red alert: the starship klaxon (renderRedAlert), always at the same pitch.
  alarm: { max: 1, gap: 5, vary: 0, build: (s, b, t) => {
    s.rendered(b, t, renderRedAlert, { gain: 0.2 });
  } },
  // The impact: rushing in, the hit, the rumble, the fire (renderImpact).
  // Started IMPACT_LEAD early, so the hit falls on the flash on the map.
  impact: { max: 3, gap: 0.35, vary: 0.06, build: (s, b, t) => {
    s.rendered(b, t, renderImpact, { gain: 0.4 });
  } },
  // Averted: relief - a warm chord opening upwards.
  averted: { max: 1, gap: 1, build: (s, b, t) => {
    s.seq(b, t, [392, 523, 659, 784], 0.09, { type: 'triangle', dur: 0.7, gain: 0.07 });
    s.tone(b, t + 0.3, { type: 'sine', from: 1046, dur: 1, gain: 0.05, attack: 0.05 });
  } },
  // Aliens: space tears open with a hiss, then an alien call - two
  // detuned voices sliding against each other over a pulsing throb.
  alien: { max: 1, gap: 0.8, build: (s, b, t) => {
    s.noise(b, t, { dur: 0.7, type: 'bandpass', from: 5200, to: 600, q: 3, gain: 0.09, attack: 0.04 });
    s.tone(b, t + 0.15, { type: 'sawtooth', from: 98, to: 82, dur: 1.4, gain: 0.07, filter: 700, attack: 0.2 });
    s.tone(b, t + 0.3, { type: 'sine', from: 740, to: 494, dur: 0.9, gain: 0.05, attack: 0.15 });
    s.tone(b, t + 0.32, { type: 'sine', from: 784, to: 466, dur: 0.9, gain: 0.045, attack: 0.15 });
    s.seq(b, t + 0.35, [110, 110, 110], 0.32, { type: 'square', dur: 0.1, gain: 0.04, filter: 400 });
  } },
  victory: { max: 1, build: (s, b, t) => {
    s.seq(b, t, [523, 659, 784, 1046], 0.11, { type: 'triangle', dur: 0.5, gain: 0.11 });
    s.tone(b, t + 0.45, { type: 'triangle', from: 523, dur: 1.3, gain: 0.08, attack: 0.03 });
    s.tone(b, t + 0.45, { type: 'sine', from: 1046, dur: 1.2, gain: 0.09, attack: 0.03 });
    s.tone(b, t + 0.45, { type: 'sine', from: 1318, dur: 1.2, gain: 0.07, attack: 0.03 });
  } }
};

/** Every effect by name - for the admins' debug dialog. */
export const SFX_NAMES = Object.keys(RECIPES);

/** Event type from the turn log -> effect. */
export const LOG_SFX = {
  combat: 'combat', invade: 'invade', colonize: 'colonize', settle: 'settle',
  build: 'build', tech: 'tech', terra: 'terra', arrive: 'arrive', warn: 'warn',
  galaxy: 'expand', wormhole: 'wormhole', alien: 'alien', meteor: 'meteor',
  // Red alert itself sounds from ui/redalert.js - also when the dev mode sends one;
  // the impact from main.js, along with its picture on the map.
  averted: 'averted',
  lost: 'lost', eliminated: 'eliminated', victory: 'victory'
};

// --------------------------------------------------------------- Settings
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s) return { on: s.on !== false, volume: typeof s.volume === 'number' ? s.volume : 0.7 };
  } catch {}
  return { on: true, volume: 0.7 };
}
function save(s) {
  try { localStorage.setItem(KEY, JSON.stringify({ on: s.on, volume: s.volume })); } catch {}
}

export const sfx = new Sfx();

/**
 * Click for all buttons in one place - and the first key press or click wakes
 * the audio context, which the browser would otherwise keep muted.
 */
export function bindUi() {
  const wake = () => sfx.start();
  addEventListener('pointerdown', wake, { once: true, capture: true });
  addEventListener('keydown', wake, { once: true, capture: true });
  addEventListener('pointerdown', (e) => {
    const b = e.target.closest?.('button');
    if (!b || b.disabled) return;
    if (b.dataset.sfx === 'none') return;     // own sound elsewhere
    sfx.play(b.dataset.sfx || 'click');
  }, true);
}
