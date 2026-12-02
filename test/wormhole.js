// Wormholes: the mouths lie far apart and clear of worlds and the black
// hole, an empire only sees what its scanners reach, learns where a mouth
// leads by jumping - and can only travel on the far side as long as the
// wormhole carries the supply. Without it, there is no flying into the unknown.
import { createGame, startGame } from '../server/game/game.js';
import { buildView } from '../server/game/intel.js';
import { canReach } from '../server/game/movement.js';
import { setOrders } from '../server/game/orders.js';
import { addPlayer } from '../server/game/players.js';
import { resolveTurn } from '../server/game/turn.js';
import { runBot } from '../server/ai/bot.js';
import { openWormhole, devWormholes, findMouth } from '../server/wormholes.js';
import { WORMHOLE, holeZone, dist, travelDistance } from '../shared/rules.js';
import { fleetStats } from '../server/game/fleets.js';

let errors = 0;
const check = (ok, text) => { if (!ok) { console.log('  FAIL ' + text); errors++; } };

// ------------------------------------------------------------ Placement
for (const shape of ['scatter', 'spiral']) {
  const game = createGame('Holes');
  game.settings.seed = 'wormhole-' + shape;
  game.settings.shape = shape;
  for (let i = 0; i < 8; i++) addPlayer(game, { isBot: true });
  startGame(game);
  const g = game.galaxy;
  const span = WORMHOLE.span * Math.max(g.maxX - g.minX, g.maxY - g.minY);
  const zone = holeZone(g);
  let opened = 0, shortest = Infinity;
  for (let i = 0; i < 12; i++) {
    const hole = openWormhole(game);
    if (!hole) continue;
    opened++;
    const [a, b] = hole.mouths;
    shortest = Math.min(shortest, dist(a, b));
    check(a.id !== b.id, 'two mouths, two ids');
    for (const m of hole.mouths) {
      for (const p of g.planets) check(dist(m, p) >= WORMHOLE.clearance, `mouth ${m.id} too close to ${p.name}`);
      if (zone) check(dist(m, zone) > zone.r, `mouth ${m.id} inside the black hole's zone`);
    }
  }
  check(opened >= 2, `${shape}: only ${opened} wormholes found room`);
  check(shortest >= span * 0.6, `${shape}: mouths only ${Math.round(shortest)} ly apart (span ${Math.round(span)})`);
  console.log(`${shape}: ${opened} wormholes, mouths at least ${Math.round(shortest)} ly apart (span ${Math.round(span)} ly).`);
}

// ------------------------------------------------------- Jump and supply
{
  const game = createGame('Jump');
  game.settings.seed = 'wormhole-jump';
  game.settings.wormholes = false;              // no random ones in between
  const me = addPlayer(game, { name: 'Tester' });
  addPlayer(game, { isBot: true });
  startGame(game);
  const home = game.galaxy.planets[me.homeworld];
  const scouts = game.fleets.find(f => f.owner === me.id && f.ships.every(s => s.type === 'scout'));

  // Opened next to the homeworld: the near end is seen, the far one is not.
  check(devWormholes(game, me, 'open', home), 'opening a wormhole next to the homeworld');
  const hole = game.wormholes[0];
  const [near, far] = hole.mouths;
  let view = buildView(game, me);
  check(view.wormholes.length === 1 && view.wormholes[0].id === near.id, 'only the near mouth is in sight');
  check(view.wormholes[0].link === null, 'where it leads is unknown before the jump');
  check(!JSON.stringify(view).includes(far.id), 'the far mouth does not leak into the view');

  // Orders: never to a mouth not seen, and the far side is no target from home.
  check(setOrders(game, me, { move: { fleetId: scouts.id, hole: far.id } })?.error === 'err.noSuchHole',
    'a mouth not seen cannot be targeted');
  const beyond = game.galaxy.planets.filter(p => dist(p, far) < 250).sort((a, b) => dist(a, far) - dist(b, far))[0];
  check(beyond && !canReach(game, scouts, beyond).ok, 'a world beyond the wormhole is out of reach from home');

  check(!setOrders(game, me, { move: { fleetId: scouts.id, hole: near.id } }), 'course into the near mouth');
  check(scouts.hole === near.id && scouts.dest == null, 'the course is set on the mouth');
  for (let t = 0; t < 10 && scouts.hole; t++) { me.ready = true; resolveTurn(game); }
  check(!scouts.hole && scouts.at == null, 'the fleet has jumped');
  check(dist(scouts, far) < 1, `the fleet came out of the far mouth (${Math.round(dist(scouts, far))} ly away)`);
  check(me.knownHoles.has(hole.id), 'both ends are known now');
  view = buildView(game, me);
  check(view.wormholes.find(m => m.id === near.id)?.link === far.id, 'the view shows where it leads');
  check(game.log.some(l => l.entries.some(e => e.key === 'log.holeJump' && e.private === me.id)), 'the jump is in the log');

  // On the far side the wormhole carries the supply ...
  if (beyond) {
    check(canReach(game, scouts, beyond).ok, 'beyond the wormhole the fleet may fly on while it is open');
    // ... but a fleet at home still cannot fly straight there.
    const stay = game.fleets.find(f => f.owner === me.id && f !== scouts && f.at === home.id);
    if (stay) check(!canReach(game, stay, beyond).ok, 'from home there is no straight way into the far side');
  }
  // The way back: into the far mouth, out at home.
  check(canReach(game, scouts, far).ok, 'the way back through the wormhole is open');
  // Even without any range left the fleet standing on the mouth may jump
  // back - otherwise it would be stuck where nothing is in reach.
  const ranges = scouts.ships.map(x => x.range);
  for (const x of scouts.ships) x.range = 1;
  check(canReach(game, scouts, far).ok, 'a fleet on the mouth may always jump through it');
  check(beyond == null || !canReach(game, scouts, beyond).ok, 'but without range nothing else is in reach');
  check(!setOrders(game, me, { move: { fleetId: scouts.id, hole: far.id } }), 'the jump back is accepted');
  me.ready = true;
  resolveTurn(game);
  check(dist(scouts, near) < 1 && !scouts.hole, `the fleet jumped back home in one turn (${Math.round(dist(scouts, near))} ly from the near mouth)`);
  scouts.ships.forEach((x, i) => { x.range = ranges[i]; });

  // Collapse: afterwards the far side is cut off.
  devWormholes(game, me, 'close');
  check(!game.wormholes.length && !me.knownHoles.size, 'closed and forgotten');
  if (beyond) check(!canReach(game, scouts, beyond).ok, 'once collapsed, the fleet beyond is cut off');
  check(buildView(game, me).wormholes.length === 0, 'the view no longer shows it');
}

// --------------------------------------------- Collapse while en route
{
  const game = createGame('Collapse');
  game.settings.seed = 'wormhole-collapse';
  game.settings.wormholes = false;
  const me = addPlayer(game, { name: 'Tester' });
  addPlayer(game, { isBot: true });
  startGame(game);
  const home = game.galaxy.planets[me.homeworld];
  const settlers = game.fleets.find(f => f.owner === me.id && f.ships.some(s => s.type === 'colony'));
  devWormholes(game, me, 'open', home);
  const hole = game.wormholes[0];
  setOrders(game, me, { move: { fleetId: settlers.id, hole: hole.mouths[0].id } });
  hole.closes = game.turn;                        // collapses as this turn resolves
  const far = dist(settlers, hole.mouths[0]) > settlers.ships[0].speed;
  me.ready = true;
  resolveTurn(game);
  check(!game.wormholes.length, 'the wormhole collapsed on time');
  if (far) {
    check(settlers.hole == null, 'the fleet heading for it stopped');
    check(game.log.at(-1).entries.some(e => e.key === 'log.holeLost'), 'and was told why');
  }
  check(findMouth(game, hole.mouths[0].id) === null, 'its mouths are gone');
}

// ------------------------------------- Cut off on the far side: own range
// A fleet left behind when the wormhole collapses is not stuck with the long
// way home: its range then counts from where it is - worlds close enough to
// it are in reach, to settle or to take. Fleets in supply keep the old rule.
{
  const game = createGame('Stranded');
  game.settings.seed = 'wormhole-stranded';
  game.settings.wormholes = false;
  const me = addPlayer(game, { name: 'Tester' });
  addPlayer(game, { isBot: true });
  startGame(game);
  const home = game.galaxy.planets[me.homeworld];
  const scouts = game.fleets.find(f => f.owner === me.id && f.ships.every(s => s.type === 'scout'));
  devWormholes(game, me, 'open', home);
  const [near, far] = game.wormholes[0].mouths;
  setOrders(game, me, { move: { fleetId: scouts.id, hole: near.id } });
  for (let t = 0; t < 10 && scouts.hole; t++) { me.ready = true; resolveTurn(game); }
  check(dist(scouts, far) < 1, 'the fleet came out on the far side');
  devWormholes(game, me, 'close');
  check(scouts.stranded === true, 'the collapse leaves the fleet stranded');
  check(buildView(game, me).fleets.find(f => f.id === scouts.id)?.stranded === true, 'the view tells the client');
  const range = fleetStats(scouts).range, zone = holeZone(game.galaxy);
  const byDist = game.galaxy.planets.map(p => ({ p, d: travelDistance(scouts, p, zone) })).sort((a, b) => a.d - b.d);
  const close = byDist.find(x => x.d <= range - 1)?.p;
  const beyond = byDist.find(x => x.d > range + 1 && !canReach(game, { ...scouts, x: home.x, y: home.y, z: home.z }, x.p).ok)?.p;
  check(close, `a world within ${range} ly of the stranded fleet`);
  if (close) {
    check(canReach(game, scouts, close).ok, `cut off, the fleet may head for ${close.name} within its own range`);
    check(!setOrders(game, me, { move: { fleetId: scouts.id, planetId: close.id } }), 'and the course is accepted');
    for (let t = 0; t < 10 && scouts.at !== close.id; t++) { me.ready = true; resolveTurn(game); }
    check(scouts.at === close.id, `the fleet arrived at ${close.name}`);
  }
  if (beyond) check(!canReach(game, scouts, beyond).ok, `but not ${beyond.name}, out of its own range as well`);
  check(canReach(game, scouts, home).ok, 'the long way home stays open');
  // Back in supply the old rule holds: a fleet at home reaches no further.
  const stay = game.fleets.find(f => f.owner === me.id && f !== scouts && f.at === home.id && fleetStats(f).speed > 0);
  const outside = stay && game.galaxy.planets.find(p => travelDistance(home, p, zone) < fleetStats(stay).range * 2
    && !game.galaxy.planets.some(b => b.owner === me.id && b.pop > 0.5 && travelDistance(b, p, zone) <= fleetStats(stay).range));
  if (outside) check(!canReach(game, stay, outside).ok, 'a fleet in supply gains no range from where it stands');
  console.log(`Stranded: range ${range} ly, ${close ? close.name + ' in reach' : 'nothing near'}${beyond ? ', ' + beyond.name + ' not' : ''}.`);
}

// ------------------------------------------------ Long game with bots
{
  const game = createGame('Long');
  game.settings.seed = 'wormhole-long';
  game.settings.shape = 'spiral';
  game.settings.mode = 'space';
  for (let i = 0; i < 10; i++) addPlayer(game, { isBot: true });
  startGame(game);
  const seen = new Set();
  let maxOpen = 0, jumps = 0;
  const jumpers = new Set();
  for (let t = 0; t < 120 && game.state === 'running'; t++) {
    for (const b of game.players.filter(p => p.isBot && p.alive)) runBot(game, b);
    resolveTurn(game);
    for (const e of game.log.at(-1)?.entries || []) {
      if (e.key !== 'log.holeJump') continue;
      jumps++;
      jumpers.add(game.players.find(p => p.id === e.private)?.persona);
    }
    for (const h of game.wormholes) {
      seen.add(h.id);
      check(h.opened >= WORMHOLE.firstTurn, `wormhole ${h.id} opened too early (turn ${h.opened})`);
      check(h.closes - h.opened <= WORMHOLE.life[1], `wormhole ${h.id} lives too long`);
    }
    maxOpen = Math.max(maxOpen, game.wormholes.length);
    check(game.wormholes.length <= WORMHOLE.max, 'too many wormholes at once');
    for (const p of game.players) for (const id of p.seenMouths) check(findMouth(game, id), `${p.name} remembers a mouth that is gone`);
  }
  check(seen.size >= 2, `only ${seen.size} wormholes in 120 turns`);
  // Curious AI personalities use them; the others leave them alone.
  check(jumps >= 2, `the AI jumped only ${jumps} times`);
  check([...jumpers].every(k => ['settler', 'raider', 'vulture'].includes(k)), `unexpected jumpers: ${[...jumpers]}`);
  console.log(`Long game: ${seen.size} wormholes in ${game.turn - 1} turns, at most ${maxOpen} at once; `
    + `${jumps} AI jumps (${[...jumpers].join(', ')}).`);
}

if (errors) { console.error(`\n${errors} wormhole checks failed.`); process.exit(1); }
console.log('\nAll wormhole checks passed.');
