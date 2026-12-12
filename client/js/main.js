// Entry point: wires up network, lobby, map and UI.
import { Net } from './net.js';
import { Lobby } from './ui/lobby.js';
import { Hud } from './ui/hud.js';
import { openShipInfo } from './ui/shipinfo.js';
import { AdminPanel } from './ui/admin.js';
import { InvitePanel } from './ui/invites.js';
import { BlockedDialog } from './ui/blocked.js';
import { FriendsPanel } from './ui/friends.js';
import { DebugDialog } from './ui/debug.js';
import { bindKeys, toggleKeys } from './ui/keys.js';
import { sceneReady, leaveTo } from './ui/scene.js';
import { showAnnouncement } from './ui/announce.js';
import { openNews, hasNews, newsOnHello } from './ui/news.js';
import { bindRanking, showRanking } from './ui/ranking.js';
import { bindPrivacy, showPrivacy } from './ui/privacy.js';
import { initPresets, presetsFromServer, onPresets, autoPreset } from './presets.js';
import { presetMatches } from '../shared/presets.js';
import { oreOf } from '../shared/rules.js';
import { bindEmoji } from './ui/emoji.js';
import { emojify } from '../shared/emoji.js';
import { releaseOf } from '../shared/version.js';
import { openPassword, bindPassword } from './ui/password.js';
import { openDelete, bindDelete } from './ui/delete.js';
import { openGameEnd, bindGameEnd } from './ui/gameend.js';
import { openBattle } from './ui/battle.js';
import { battleKey } from './render/courses.js';
import { MapView } from './render/map.js';
import { SpaceView } from './render/space.js';
import { sfx, bindUi, LOG_SFX, IMPACT_LEAD } from './audio/sfx.js';
import { music, bindMusic } from './audio/music.js';
import { Voice } from './voice.js';
import { radio } from './audio/radio.js';
import { crewSay, orderKind, hasColonists, yardSay, crewReply, setCrewRequest } from './audio/crew.js';
import { enhanceSelects, syncSelects } from './ui/select.js';
import { compact } from './ui/viewport.js';
import { bindTips } from './ui/tips.js';
import { fillSliders } from './ui/range.js';
import { initLocale, useLocale, onLocaleChange, localeName, t, availableLocales, getLocale } from './i18n.js';

const $ = s => document.querySelector(s);
// Too narrow or too low for docks side by side: then the sheet bar applies.
// The decision is based on space, not on the kind of pointer - a split window
// on a computer has the same problem as a phone.
const narrow = compact;

// Language first: markup and panels are then already built translated.
initLocale();
languagePicker();
bindUi();
bindMusic();
bindTips();
fillSliders();
// Safari on iPad and iPhone ignores user-scalable: a pinch on a panel would
// zoom the whole page. The map handles two fingers itself (pointer events).
addEventListener('gesturestart', (e) => e.preventDefault());
enhanceSelects();
// Texts and select lists are in place: let the start menu float in.
sceneReady();

/**
 * Select fields for the language, in the start menu and in the game (gear at
 * the bottom right). A change stores the choice, translates the markup again
 * and lets the panels rebuild themselves - without reloading, so a running
 * game continues.
 */
function languagePicker() {
  // Start menu and in-game map settings - both show the same choice.
  const fields = ['#in-lang', '#in-lang-game'].map(s => document.querySelector(s)).filter(Boolean);
  if (!fields.length) return;
  // Build once; later only refresh the texts so the custom select list
  // (select.js) does not have to be rebuilt.
  for (const sel of fields) {
    sel.innerHTML = availableLocales()
      .map(code => `<option value="${code}"></option>`).join('');
    sel.onchange = () => useLocale(sel.value);
  }
  const paint = () => {
    for (const sel of fields) {
      for (const opt of sel.options) opt.textContent = localeName(opt.value);
      sel.value = getLocale();
    }
  };
  paint();
  onLocaleChange(() => {
    paint();
    syncSelects();                 // button labels of the custom lists
    lobby?.relabel();
    // The language change rewrites the tabs from the markup - but when
    // spectating, the first one is called "Empires", not "Research".
    hud?.chrome();
    if (hud?.view) hud.update(hud.view);
  });
}

/**
 * Account and sign-out below the language picker. If the server runs without
 * sign-in (HO_AUTH=off), /api/auth/me answers with 404 and the row stays hidden.
 */
async function account() {
  const row = document.querySelector('#account-row');
  const name = document.querySelector('#account-name');
  if (!row) return;
  let who = null, me = null;
  try {
    const r = await fetch('api/auth/me', { cache: 'no-store' });
    if (!r.ok) return;
    me = await r.json();
    who = me.display || me.user;
  } catch { return; }
  if (!who) return;
  // The display name is set by the profile (net 'hello'); it may differ from
  // the account name. This only says which account you are signed in with.
  const paint = () => {
    name.textContent = t('auth.signedInAs', { user: who });
  };
  paint();
  onLocaleChange(paint);
  row.classList.remove('hidden');
  bindPassword();
  document.querySelector('#pw-user').value = me.user;
  document.querySelector('#link-password').onclick = (e) => {
    e.preventDefault();
    openPassword(me.minPassword);
  };
  // The message key goes along: nothing of the account stays in this browser.
  bindDelete(() => { net.forget(); friends.forgetKey(); });
  document.querySelector('#del-user').value = me.user;
  document.querySelector('#link-delete').onclick = (e) => {
    e.preventDefault();
    openDelete();
  };
  document.querySelector('#link-logout').onclick = async (e) => {
    e.preventDefault();
    net.forget();
    // Signed out, the message key leaves this browser - the next sign-in opens it again.
    await friends.forgetKey();
    try { await fetch('api/auth/logout', { method: 'POST' }); } catch { /* never mind */ }
    leaveTo('login.html');
  };
}

const net = new Net();
const lobby = new Lobby(net);
const voice = new Voice({ send: m => net.send(m) });
const admin = new AdminPanel(net);
const invites = new InvitePanel(net);
const blockDialog = new BlockedDialog(net);
const friends = new FriendsPanel(net);
const debug = new DebugDialog();
let devMode = false;
bindKeys(() => ({
  space: map?.view?.mode === 'space',
  spectator: app.spectator,
  // The talk key only while the CB radio is on offer in this game.
  voiceKey: map && !$('#voice-opts').classList.contains('hidden') ? voice.keyLabel() : null,
  dev: devMode
}));
$('#help-keys').onclick = () => toggleKeys(true);

/**
 * Escape closes a dialog, like every other one. On the document in the
 * capture phase: after whatever lies above it (key overview, ship profile -
 * they stop the key on the window first), before the map, which would
 * otherwise also drop its selection.
 */
function escCloses(el, close = () => el.classList.add('hidden')) {
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !el.classList.contains('hidden')) { e.stopPropagation(); close(); }
  }, true);
}
escCloses($('#help'));
escCloses($('#quit'));
account();
let map = null;
let hud = null;
// From the manual: in the game with your own tech levels, otherwise with the starting level.
document.querySelector('#help-ships').onclick = () => {
  if (hud) hud.showShip('scout');
  else openShipInfo('scout');
};
let lastTurn = 0;

const app = {
  selection: null,
  spectator: false,
  // Battle records per "turn:world". The server only sends them along for the
  // latest turn, so they are collected here.
  battles: new Map(),
  openBattle(key) {
    const b = app.battles.get(key);
    const v = map?.view;
    if (!b || !v) return;
    openBattle({ battle: b.battle, planet: b.planetId != null ? v.planets[b.planetId] : null, near: b.near,
      players: v.players, you: v.you, alliances: v.diplomacy?.alliances || [] });
  },
  send: (m) => net.send(m),
  setSelection(sel) {
    // A station is part of its world: whoever means it, means the world.
    if (sel?.type === 'station') sel = { type: 'planet', id: sel.id };
    // An own fleet newly picked may answer over the radio.
    if (sel?.type === 'fleet' && (app.selection?.type !== 'fleet' || app.selection.id !== sel.id) && !app.spectator) {
      const f = map?.view?.fleets.find(x => x.id === sel.id);
      if (f?.mine) crewSay(hasColonists(f) ? 'selectColony' : 'select', f);
    }
    // An own planet with a shipyard newly picked: its yard may answer, by name.
    // Its station holds the shipyard once it is ready - it answers the same way.
    if ((sel?.type === 'planet' || sel?.type === 'station') && (app.selection?.type !== sel.type || app.selection.id !== sel.id) && !app.spectator) {
      const p = map?.view?.planets[sel.id];
      if (p && p.owner === map.view.you && p.pop >= 1) yardSay(sel.id);
    }
    app.selection = sel;
    if (map) { map.selection = sel; map.poke(); }
    if (hud) hud.selection();
    // On a phone the panel is not visible alongside: tapped means opened -
    // at half height, so the map stays big enough to play on - and tapping
    // empty map means closed. The selection moves into the part of the map
    // that the sheet leaves free.
    if (narrow.matches) {
      app.showSheet?.(sel ? 'right' : '', 'peek');
      app.refocus();
    }
  },
  /** Moves the selection into the part of the map that no sheet covers. */
  refocus() {
    const sel = app.selection;
    if (!sel || !map) return;
    const target = sel.type === 'planet' || sel.type === 'station' ? map.view?.planets[sel.id]
      : sel.type === 'hole' ? map.view?.wormholes?.find(m => m.id === sel.id)
      : sel.type === 'meteor' ? map.view?.meteors?.find(m => m.id === sel.id)
      : map.view?.fleets.find(f => f.id === sel.id);
    if (target) map.focus(target, app.freeArea());
  },
  order(planetId) {
    const fleetId = app.orderFleet();
    if (!fleetId) return;
    net.send({ t: 'orders', move: { fleetId, planetId } });
    sfx.play('course', { pan: panOf(planetId) });
    const fleet = map?.view?.fleets.find(f => f.id === fleetId);
    crewSay(orderKind(map?.view, fleet, planetId), fleet);
  },
  /** Intercept a foreign fleet - the server finds the meeting point. */
  orderChase(target) {
    const fleetId = app.orderFleet();
    if (!fleetId) return;
    const prey = map?.view?.fleets.find(f => f.id === target);
    // Switched off in the lobby: a right click on a fleet does nothing.
    if (map?.view?.interception === false || !prey || prey.mine || prey.allied) { sfx.play('deny'); return; }
    net.send({ t: 'orders', move: { fleetId, chase: target } });
    sfx.play('course');
    crewSay('chase', map?.view?.fleets.find(f => f.id === fleetId));
  },
  /** Catch a meteor - the server finds the meeting point; only transporters can. */
  orderCatch(meteor) {
    const fleetId = app.orderFleet();
    if (!fleetId) return;
    const fleet = map?.view?.fleets.find(f => f.id === fleetId);
    if (!oreOf(fleet?.ships || []).hold) { hud?.toast(t('meteor.needTransport')); sfx.play('deny'); return; }
    net.send({ t: 'orders', move: { fleetId, meteor } });
    sfx.play('course');
    crewSay('move', fleet);
  },
  /** Course into a wormhole mouth: the fleet jumps when it gets there. */
  orderHole(hole) {
    const fleetId = app.orderFleet();
    if (!fleetId) return;
    net.send({ t: 'orders', move: { fleetId, hole } });
    sfx.play('course');
    crewSay('hole', map?.view?.fleets.find(f => f.id === fleetId));
  },
  /**
   * The next fleet in the same orbit as the selected one (back with -1),
   * in the order of the planet panel. False if there is none to switch to.
   */
  nextFleet(step = 1) {
    if (app.selection?.type !== 'fleet') return false;
    const fleets = map?.view?.fleets || [];
    const cur = fleets.find(f => f.id === app.selection.id);
    if (cur?.at == null) return false;
    const orbit = fleets.filter(f => f.at === cur.at);
    if (orbit.length < 2) return false;
    const next = orbit[(orbit.indexOf(cur) + step + orbit.length) % orbit.length];
    app.setSelection({ type: 'fleet', id: next.id });
    sfx.play('selectFleet');
    return true;
  },
  /**
   * The selected own fleet falls apart into single ships, without the
   * split dialog - in orbit as in flight (then all keep the course).
   */
  splitAll() {
    if (app.spectator || app.selection?.type !== 'fleet') return;
    const fleet = map?.view?.fleets.find(f => f.id === app.selection.id);
    if (!fleet?.mine || fleet.ships.length < 2) { sfx.play('deny'); return; }
    net.send({ t: 'orders', split: { fleetId: fleet.id, ships: fleet.ships.map(s => s.id), each: true } });
    hud?.toast(t('fleet.splitAllDone', { n: fleet.ships.length, count: fleet.ships.length }));
    sfx.play('course');
  },
  /** The fleet a course order is for - null (with a hint) if there is none. */
  orderFleet() {
    if (app.spectator) return null;
    const sel = app.selection;
    // A foreign fleet in the panel: the order is for the last own one.
    const picked = sel?.type === 'fleet' ? map?.view?.fleets.find(f => f.id === sel.id) : null;
    const fleetId = picked?.mine ? picked.id : hud?.lastFleetId;
    // Only order a fleet that really exists in this view and belongs to us -
    // otherwise the server swallows the order and it looks as if the button
    // did not register.
    const fleet = map?.view?.fleets.find(f => f.id === fleetId);
    if (!fleetId || !fleet || !fleet.mine) {
      hud?.toast(t('fleet.selectFirst')); sfx.play('deny'); return null;
    }
    return fleetId;
  },
  get map() { return map; },
  /**
   * The part of the map that no sheet currently covers. In portrait the sheet
   * sits at the bottom, in landscape at the side - both come out here as a
   * free rectangle so the selection lands in the visible part.
   */
  freeArea() {
    const area = { w: map ? map.w : innerWidth, h: map ? map.h : innerHeight };
    if (!narrow.matches) return area;
    const open = document.querySelector('#screen-game[data-sheet]:not([data-sheet=""])');
    if (!open) return area;
    const sheet = [...open.querySelectorAll('#leftdock, #rightdock, #logdock')]
      .find(e => getComputedStyle(e).display !== 'none');
    if (!sheet) return area;
    const r = sheet.getBoundingClientRect();
    // If it takes the full width, it sits at the bottom; otherwise at the side.
    if (r.width > area.w * 0.9) area.h = Math.max(140, r.top);
    else area.w = Math.max(160, r.left);
    return area;
  }
};

// ------------------------------------------------------------------ Messages
net.on('hello', (m) => {
  // Blocked: the dialog and nothing else - the server answers no other
  // request anyway. Lifting the block reconnects, and this hello is normal.
  blockDialog.set(m.blocked, m.appeal);
  if (m.blocked) {
    admin.setEnabled(false);
    invites.setEnabled(false);
    return;
  }
  voice.configure(m.voice);
  lobby.setVoice(!!m.voice);
  lobby.setRadioStatus(m.radio);
  lobby.showOpenGames(m.openGames);
  lobby.showMySeats(m.mySeats);
  if (m.profile) lobby.setProfile(m.profile, true);
  // Friends need an account - the handle only exists with one.
  friends.setEnabled(m.profile?.handle || null);
  admin.setEnabled(m.admin);
  // Admins create and see invites in their own panel - the box is for inviters.
  invites.setEnabled(m.inviter && !m.admin);
  // Dev mode (HO_DEV on the server) opens the debug dialog with its testing
  // aids - for admins, or for everyone without sign-in. Otherwise it is off.
  debug.setEnabled(m.dev);
  devMode = !!m.dev;
  debug.setDev(m.dev ? app : null);
  // Admins cannot delete their own account (the server refuses it too).
  $('#link-delete').classList.toggle('hidden', !!m.admin);
  showPendingNotice();
  // What is new in this release: once by itself, any time from the menu.
  hasNews(m.version).then(has => {
    for (const link of document.querySelectorAll('.news-link')) {
      link.classList.toggle('hidden', !has);
      link.onclick = (e) => { e.preventDefault(); openNews([releaseOf(m.version)]); };
    }
  });
  newsOnHello(m, msg => net.send(msg));
  bindRanking(!!m.ranking, msg => net.send(msg));
  bindPrivacy(m.privacy, msg => net.send(msg));
  initPresets(m.presets, msg => net.send(msg));
  if (!net.session) lobby.show('menu');
  // Testing aid: ?solo=N starts a game against N AI empires right away
  const solo = new URLSearchParams(location.search).get('solo');
  if (solo && !net.session) lobby.quickStart(Math.max(1, Math.min(15, +solo)));
});

net.on('games', (m) => { lobby.showOpenGames(m.openGames); lobby.showMySeats(m.mySeats); });
net.on('adminData', (m) => admin.update(m));
net.on('adminRadioData', (m) => admin.showRadio(m));
net.on('ranking', (m) => showRanking(m));
net.on('privacy', (m) => showPrivacy(m.privacy));
net.on('presets', (m) => presetsFromServer(m.presets));
// A changed list shows at once in the research tab.
onPresets(() => { if (hud?.view?.me) hud.presetsBox(); });
net.on('inviteData', (m) => invites.update(m));
net.on('appealData', (m) => blockDialog.update(m.msgs));
net.on('inviteCreated', (m) => invites.created(m));
// An admin granted or took away the inviter role while this tab was open.
net.on('roles', (m) => invites.setEnabled(m.inviter && !m.admin));
net.on('friends', (m) => friends.update(m));
net.on('friendLookup', (m) => friends.onLookup(m));
net.on('friendHistory', (m) => friends.onHistory(m));
net.on('friendMsg', async (m) => {
  const text = await friends.onMessage(m);
  // In a game the friends are a window behind a button - unless that
  // conversation is open, a toast says who wrote, and a click answers.
  if (!m.msg.mine && hud && friends.inGame && !friends.reading(m.with)) {
    const who = friends.data.friends.find(p => p.handle === m.with)?.name || '#' + m.with;
    const line = text != null ? t('friends.toast', { name: who, text: text.slice(0, 80) }) : t('friends.toastLocked', { name: who });
    hud.toast(line, '#8ad6ff', () => openFriends(m.with), '↩ ' + t('chat.reply'));
  }
});

/** The friends window in the game - on a phone no other sheet stays open beneath it. */
function openFriends(handle = null) {
  if (narrow.matches) app.showSheet?.('');
  friends.show(true, handle);
}
friends.onOnline = (p) => hud?.toast(t('friends.nowOnline', { name: p.name }), '#7fd99a',
  () => openFriends(p.handle), '✉ ' + t('friends.write'));
net.on('adminMsgSent', (m) => admin.messageSent(m));
net.on('adminInviteCreated', (m) => admin.inviteCreated(m));
// An admin speaks to everyone in the game: a banner that has to be
// acknowledged, plus a line in the radio log for later.
net.on('adminMsg', (m) => {
  showAnnouncement(m);
  hud?.chat(`📢 ${m.from || 'Admin'}`, m.text, { system: true });
  sfx.play('warn');
});
// Answer to every profile change - also to a rejected one, then with the old
// state, so no field shows something that does not apply.
net.on('profile', (m) => { lobby.setProfile(m.profile); lobby.relabel(); });
net.on('lobby', (m) => lobby.update(m));
net.on('kicked', () => { net.forget(); location.reload(); });
// An admin ended the game: back to the start screen, and say why once it is there.
net.on('ended', (m) => {
  try { sessionStorage.setItem(NOTICE_KEY, JSON.stringify({ key: m.key, params: m.params })); } catch {}
  net.forget();
  location.reload();
});

// The seat moved to another device of this account: back to the start
// screen, where it can be taken back.
net.on('takenOver', (m) => {
  try { sessionStorage.setItem(NOTICE_KEY, JSON.stringify({ key: 'notice.takenOver', params: { code: m.code } })); } catch {}
  location.reload();
});

// The server sends keys, not sentences - translation happens here.
const message = (m) => m.key ? t(m.key, m.params) : (m.msg || '');

// A message that has to survive a reload (e.g. "an admin ended your game").
const NOTICE_KEY = 'ho-notice';
function showPendingNotice() {
  let notice = null;
  try { notice = JSON.parse(sessionStorage.getItem(NOTICE_KEY) || 'null'); sessionStorage.removeItem(NOTICE_KEY); } catch {}
  // Stays until the next message replaces it - unlike errors it must not
  // vanish before the player has looked at the screen.
  if (notice) $('#menu-error').textContent = message(notice);
}
net.on('error', (m) => {
  // Behind the block dialog the refusals of the block itself are only noise
  // (a resumed seat, say); what is said about a message goes into the dialog.
  if (blockDialog.open) {
    if (m.key !== 'err.blocked') blockDialog.error(message(m));
    return;
  }
  const txt = message(m);
  if (!$('#screen-lobby').classList.contains('hidden')) lobby.error('#lobby-error', txt);
  else if (!$('#screen-menu').classList.contains('hidden')) lobby.error('#menu-error', txt);
  else hud?.toast(txt, '#ff5f5f');
  sfx.play('deny');
});
net.on('notice', (m) => { hud?.toast(message(m), '#ffb347'); sfx.play('warn'); });
net.on('swarmed', (m) => {
  hud?.toast(t('fleet.swarmDone', { n: m.sent, count: m.sent })
    + (m.left ? ' ' + t('fleet.swarmLeft', { n: m.left, count: m.left }) : ''), '#7fd99a');
  sfx.play('course');
});
net.on('recycled', (m) => {
  hud?.toast(t('recycle.done', { n: m.count, count: m.count, money: Math.round(m.money), metal: Math.round(m.metal) }), '#7fd99a');
  sfx.play('recycle', { pan: panOf(m.planetId) });
});

net.on('view', (m) => {
  const view = m.view;
  app.spectator = !!view.spectator;
  if (!map) {
    lobby.show('game');
    // Classic is flat, space can be rotated freely - otherwise the same game.
    map = view.mode === 'space' ? new SpaceView($('#map')) : new MapView($('#map'));
    map.resize();
    hud = new Hud(app);
    bindGame();
    friends.setInGame(true);
    requestAnimationFrame(loop);
    if (view.turn <= 1) sfx.play('start');
  }
  lobby.show('game');
  map.setView(view);
  voice.setView(view);
  // Spectators have nothing of their own to bring forward.
  $('#btn-mine').classList.toggle('hidden', !!view.spectator);
  map.selection = app.selection;

  // Clear the selection if it no longer exists
  if ((app.selection?.type === 'fleet' && !view.fleets.some(f => f.id === app.selection.id))
    || (app.selection?.type === 'hole' && !view.wormholes?.some(m => m.id === app.selection.id))
    || (app.selection?.type === 'meteor' && !view.meteors?.some(m => m.id === app.selection.id))) {
    app.selection = null;
    map.selection = null;
  }
  // A station shot down: its world stays selected.
  if (app.selection?.type === 'station' && !view.planets[app.selection.id]?.station) {
    app.selection = { type: 'planet', id: app.selection.id };
    map.selection = app.selection;
  }

  const newTurn = view.turn > lastTurn;
  const newBattles = collectBattles(view);
  hud.update(view);
  applyStartPreset(view);
  if (newTurn && lastTurn > 0) {
    if (!view.spectator) showTurnBanner(view);
    playTurnSounds(view);
    // When spectating, the log runs along anyway - only the big moments as
    // pop-ups, otherwise they plaster the screen at a fast pace.
    const loud = view.spectator
      ? ['eliminated', 'victory']
      : ['combat', 'invade', 'colonize', 'eliminated', 'victory', 'galaxy', 'wormhole', 'alien', 'meteor', 'alarm', 'impact', 'averted'];
    for (const l of settled(view)) {
      for (const e of l.entries) {
        if (!loud.includes(e.type)) continue;
        const key = battleKey(l.turn, e);
        hud.toast(hud.logText(e), null, app.battles.has(key) && e.battle ? () => app.openBattle(key) : null);
      }
    }
    if (newBattles.length) map.playBattles?.(newBattles, view.you);
    // Meteors that struck a world: the impact plays out there.
    const struck = settled(view).flatMap(l => l.entries).filter(e => e.type === 'impact' && e.planetId != null).map(e => e.planetId)
      .filter((id, i, all) => all.indexOf(id) === i);
    if (struck.length) {
      // The sound starts early by its rushing-in, so the hit falls on the flash.
      const starts = map.playImpacts?.(struck) || struck.map((planetId, i) => ({ planetId, delay: 1000 + i * 400 }));
      for (const { planetId, delay } of starts) {
        setTimeout(() => sfx.play('impact', { pan: panOf(planetId) }), Math.max(0, delay - IMPACT_LEAD * 1000));
      }
    }
  }
  lastTurn = view.turn;

  if (view.state === 'over') showWinnerBanner(view);
  else hideWinnerBanner();
});

/** Take over the battle records from the view; returns the new ones. */
function collectBattles(view) {
  const fresh = [];
  for (const l of view.log) {
    for (const e of l.entries) {
      if (!e.battle || (e.planetId == null && !e.at)) continue;
      const key = battleKey(l.turn, e);
      const b = { planetId: e.planetId, at: e.at || null, near: e.params?.near ?? null, battle: e.battle };
      if (!app.battles.has(key)) fresh.push(b);
      app.battles.set(key, b);
    }
  }
  while (app.battles.size > 40) app.battles.delete(app.battles.keys().next().value);
  return fresh;
}

net.on('chat', (m) => {
  const text = message({ key: m.key, params: m.params, msg: m.text });
  const mine = !!m.fromId && m.fromId === map?.view?.you;
  hud?.chat(m.from, text, { fromId: m.fromId, system: m.system, mine });
  // Only real system messages pop up as such - recognised by the server's
  // flag, not by the name: a player could be called "System". Lines from
  // other players announce themselves in hud.chat as long as the comms
  // are out of sight.
  if (m.system) hud?.toast(text);
  if (!mine) sfx.play('chat');
});

net.on('voice', (m) => voice.onState(m));
// Radio chatter of the AI colonies and the aliens - the server picks the line,
// the player how much of it they want (radio.level). The subtitle goes on the
// comms when the line is actually spoken - or right away as text, when there
// is no sound for it; a spoken line can be played again from there. Short
// calls ("Open fire!") only sound, they would flood the comms.
net.on('radio', (m) => m.crew ? crewReply(m) : radio.receive(m));
setCrewRequest(m => net.send(m));
net.on('radioStatus', (m) => lobby.setRadioStatus(m.radio));
radio.blocked = () => !!voice.floor;
radio.moment = (where, when) => map?.battleMoment?.(where, when) ?? null;
radio.onLine((item) => {
  if (item.debug || item.short || item.replay) return;
  const alien = item.speaker === 'alien';
  hud?.chat(alien ? t('alien.name') : item.name || '?', alien ? t('radio.alien') : item.clip.text, {
    fromId: alien ? null : item.from, radio: true,
    onReplay: item.clip.file ? () => radio.replay(item) : null,
    // About a planet: a jump there, as from the log.
    onGoto: item.planetId != null ? () => {
      const p = map?.view?.planets[item.planetId];
      if (!p) return;
      map.focus(p, app.freeArea());
      app.setSelection({ type: 'planet', id: p.id });
    } : null
  });
});
net.on('rtc', (m) => voice.onSignal(m));

net.on('close', () => {
  voice.lost();
  hud?.toast(t('net.lost'), '#ff5f5f');
  sfx.play('offline');
});

// ---------------------------------------------------------------------- Game
function bindGame() {
  bindGameEnd();
  $('#winnerbanner-continue').onclick = () => showGameEnd(map.view);
  map.onSelect = (hit) => {
    if (!hit) { app.setSelection(null); sfx.play('deselect'); return; }
    app.setSelection({ type: hit.type, id: hit.id });
    sfx.play(hit.type === 'fleet' ? 'selectFleet' : 'select',
      { pan: hit.type === 'planet' || hit.type === 'station' ? panOf(hit.id) : 0 });
  };
  map.onOrder = (hit) => {
    // A station is a target like its world.
    if (hit?.type === 'planet' || hit?.type === 'station') app.order(hit.id);
    if (hit?.type === 'hole') app.orderHole(hit.id);
    if (hit?.type === 'fleet') app.orderChase(hit.id);
    if (hit?.type === 'meteor') app.orderCatch(hit.id);
  };
  map.onHoverChange = () => {};

  $('#btn-endturn').onclick = () => {
    if (map.view?.state === 'over') return showGameEnd(map.view);
    const ready = map.view?.me.ready;
    // Last warning in case the build order cannot be paid for - the turn is
    // ended anyway, just no longer as a surprise.
    const pl = !ready ? hud?.plan() : null;
    if (pl && (pl.missingMoney || pl.missingMetal)) {
      const missing = [pl.missingMoney ? Math.round(pl.missingMoney) + ' ' + t('unit.cr') : null,
                       pl.missingMetal ? Math.round(pl.missingMetal) + ' ' + t('unit.metal') : null]
        .filter(Boolean).join(` ${t('word.and')} `);
      hud.toast(t('yard.endTurnWarning', { missing }), '#ffb347');
    }
    net.send({ t: 'ready', value: !ready });
    sfx.play(ready ? 'unready' : 'ready');
  };
  // Host: hold the game for everyone, and let it continue
  $('#btn-pause').onclick = () => {
    const paused = !!map.view?.paused;
    net.send({ t: 'pause', value: !paused });
    sfx.play(paused ? 'ready' : 'unready');
  };
  // Spectators: pace instead of ending the turn
  $('#sp-play').onclick = () => net.send({ t: 'pace', paused: !(map.view?.pace?.paused) });
  $('#sp-step').onclick = () => net.send({ t: 'step' });
  for (const b of document.querySelectorAll('.sp-speeds button')) {
    b.onclick = () => net.send({ t: 'pace', ms: +b.dataset.ms, paused: false });
  }

  // Leave the game - with confirmation, because it cannot be undone
  $('#btn-quit').onclick = () => {
    // Spectators do not leave a game they play in - title, text and buttons
    // follow the role. Through data-i18n, so a language change keeps them.
    const sp = app.spectator;
    const say = (sel, key) => { const el = $(sel); el.dataset.i18n = key; el.textContent = t(key); };
    say('#quit-title', sp ? 'quit.spectatorTitle' : 'quit.title');
    // Only AI games run on the spectators' pace; without anyone watching the server drops them.
    say('#quit-text', sp ? (map.view?.pace ? 'quit.spectatorBots' : 'quit.spectator') : 'quit.player');
    say('#quit-yes', sp ? 'quit.spectatorYes' : 'quit.yes');
    say('#quit-no', sp ? 'quit.spectatorNo' : 'quit.no');
    $('#quit').classList.remove('hidden');
  };
  $('#quit-no').onclick = () => $('#quit').classList.add('hidden');
  $('#quit-yes').onclick = () => {
    net.send({ t: 'leave' });
    net.forget();
    setTimeout(() => location.reload(), 120);    // a moment for signing off
  };

  $('#btn-fit').onclick = () => map.fit();
  // The menu opens the game manual, like H; the key overview is one click
  // further, in the manual itself.
  $('#btn-manual').onclick = () => {
    if (narrow.matches) showSheet(''); else showOpts(false);
    $('#help').classList.remove('hidden');
  };
  $('#btn-friends').onclick = () => { if (friends.shown) friends.show(false); else openFriends(); };
  $('#btn-zoomin').onclick = () => map.zoomBy(1.25);
  $('#btn-zoomout').onclick = () => map.zoomBy(1 / 1.25);
  // Sheets on narrow devices: only one open at a time, controlled via the bar
  // at the bottom. On wide windows the bar is hidden and data-sheet stays
  // empty - the docks then stand side by side as usual.
  const game = $('#screen-game'), bar = $('#tabbar');
  // size: 'full' or 'peek' (half height) - only portrait phones tell them
  // apart, see the stylesheet.
  const showSheet = (name, size = 'full') => {
    game.dataset.sheet = name || '';
    game.dataset.size = size;
    for (const b of bar.querySelectorAll('button')) {
      b.classList.toggle('active', (b.dataset.sheet || '') === (name || ''));
    }
    showOpts(name === 'opts');
    // One sheet at a time - the friends window is one too ("Map" closes it as well).
    if (narrow.matches || name) friends.show(false);
    if (name && name !== 'opts' && hud?.view) hud.update(hud.view);
    hud?.chatSeen();
  };
  for (const b of bar.querySelectorAll('button')) {
    b.onclick = () => showSheet(b.dataset.sheet || '');
  }
  app.showSheet = showSheet;
  // Grip at the top of every sheet: a tap switches between half and full
  // height, dragging up opens it fully, dragging down first shrinks it and
  // then closes it.
  const resize = (size) => {
    game.dataset.size = size;
    if (game.dataset.sheet === 'right') app.refocus();
  };
  for (const dock of ['#leftdock', '#rightdock', '#logdock'].map($)) {
    const grip = document.createElement('div');
    grip.className = 'sheet-grip only-phone';
    dock.prepend(grip);
    let y0 = null;
    grip.addEventListener('pointerdown', (e) => { y0 = e.clientY; grip.setPointerCapture(e.pointerId); });
    grip.addEventListener('pointercancel', () => { y0 = null; });
    grip.addEventListener('pointerup', (e) => {
      if (y0 == null) return;
      const dy = e.clientY - y0, full = game.dataset.size !== 'peek';
      y0 = null;
      if (Math.abs(dy) < 8) resize(full ? 'peek' : 'full');
      else if (dy < 0) resize('full');
      else if (full) resize('peek');
      else showSheet('');
    });
  }
  // When the window gets wide, the bar disappears - then no sheet may stay
  // stuck, otherwise a dock would suddenly be missing.
  narrow.addEventListener('change', (e) => { if (!e.matches) showSheet(''); });

  // Display and sound sit collapsed behind the gear.
  const opts = $('#mapsettings'), optsBtn = $('#btn-mapopts');
  const showOpts = (open) => {
    opts.classList.toggle('hidden', !open);
    optsBtn.classList.toggle('open', open);
    optsBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  };
  optsBtn.onclick = () => {
    const open = opts.classList.contains('hidden');
    if (narrow.matches) showSheet(open ? 'opts' : '');
    else showOpts(open);
  };
  // Tapping beside it means close; the click on the map may still go through.
  addEventListener('pointerdown', (e) => {
    if (opts.classList.contains('hidden')) return;
    if (e.target.closest('#mapcorner') || e.target.closest('#tabbar')) return;
    if (narrow.matches) showSheet(''); else showOpts(false);
  });
  // What the map shows is remembered in the browser, like sound and language.
  const MAP_OPTS = 'ho-map';
  let mapOpts = {};
  try { mapOpts = JSON.parse(localStorage.getItem(MAP_OPTS) || '{}') || {}; } catch {}
  for (const [id, prop] of [['#chk-names', 'showNames'], ['#chk-range', 'showRange'],
    ['#chk-terr', 'showTerritory'], ['#chk-stars', 'showStars'], ['#chk-lite', 'lite']]) {
    const box = $(id);
    if (typeof mapOpts[prop] === 'boolean') box.checked = mapOpts[prop];
    map[prop] = box.checked;
    // "Fewer effects" also stills the decoration of the panels (style.css: body.fx-lite).
    if (prop === 'lite') document.body.classList.toggle('fx-lite', box.checked);
    box.onchange = (e) => {
      map[prop] = mapOpts[prop] = e.target.checked;
      if (prop === 'lite') document.body.classList.toggle('fx-lite', e.target.checked);
      map.poke();
      try { localStorage.setItem(MAP_OPTS, JSON.stringify(mapOpts)); } catch {}
    };
  }
  const snd = $('#chk-sound'), vol = $('#snd-vol');
  snd.checked = sfx.on;
  vol.value = Math.round(sfx.volume * 100);
  snd.onchange = e => { sfx.setEnabled(e.target.checked); if (e.target.checked) sfx.play('select'); };
  vol.oninput = e => sfx.setVolume(+e.target.value / 100);
  vol.onchange = () => sfx.play('select');
  const mus = $('#chk-music'), mvol = $('#music-vol');
  mus.checked = music.on;
  mvol.value = Math.round(music.volume * 100);
  const next = $('#music-next');
  next.disabled = !music.on;
  mus.onchange = e => { music.setEnabled(e.target.checked); next.disabled = !e.target.checked; };
  next.onclick = () => music.next();
  mvol.oninput = e => music.setVolume(+e.target.value / 100);
  const radioSel = $('#sel-radio');
  radioSel.value = radio.level;
  syncSelects();
  radioSel.onchange = e => radio.setLevel(e.target.value);
  // Full screen where the browser can do it (Android, iPad, desktop). Safari on
  // the iPhone cannot - there only "Add to Home Screen" helps (manifest).
  // Started from the home screen, the browser bars are gone anyway.
  const root = document.documentElement;
  const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement;
  const fsRequest = root.requestFullscreen || root.webkitRequestFullscreen;
  const fsExit = document.exitFullscreen || document.webkitExitFullscreen;
  const installed = matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches;
  if (fsRequest && !installed && (document.fullscreenEnabled ?? document.webkitFullscreenEnabled)) {
    const fs = $('#chk-fullscreen');
    $('#row-fullscreen').classList.remove('hidden');
    const sync = () => { fs.checked = !!fsElement(); };
    fs.onchange = () => {
      const p = fs.checked ? fsRequest.call(root, { navigationUI: 'hide' }) : fsExit.call(document);
      Promise.resolve(p).catch(sync);
    };
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
  }
  const emojiPicker = bindEmoji($('#chat-input'), $('#chat-emoji'));
  onLocaleChange(() => emojiPicker.relabel());
  $('#chat-input').onkeydown = (e) => {
    if (e.key === 'Enter' && e.target.value.trim()) {
      // A smiley at the very end only counts now that the line is finished.
      net.send({ t: 'chat', text: emojify(e.target.value) });
      e.target.value = '';
    }
  };
  // "Only mine": everything that is not yours steps back to half strength.
  // Hold E, or the flag button - a tap latches it (the way on a phone, where
  // there are no keys), holding the button shows it only while held.
  const mineBtn = $('#btn-mine');
  let mineKey = false, mineTouch = false, mineLatched = false, mineDown = 0;
  const applyMine = () => {
    const on = mineKey || mineTouch || mineLatched;
    map?.setFocusMine(on);
    mineBtn.classList.toggle('active', on);
    mineBtn.setAttribute('aria-pressed', String(on));
  };
  mineBtn.addEventListener('pointerdown', (e) => {
    mineDown = performance.now();
    mineTouch = true;
    mineBtn.setPointerCapture?.(e.pointerId);
    applyMine();
  });
  mineBtn.addEventListener('pointerup', () => {
    if (!mineTouch) return;
    mineTouch = false;
    if (performance.now() - mineDown < 300) mineLatched = !mineLatched;
    applyMine();
  });
  mineBtn.addEventListener('pointercancel', () => { mineTouch = false; applyMine(); });
  mineBtn.addEventListener('contextmenu', (e) => e.preventDefault());
  // Enter or space on the focused button: no pointer involved, just toggle.
  mineBtn.addEventListener('click', (e) => { if (e.detail === 0) { mineLatched = !mineLatched; applyMine(); } });
  addEventListener('keyup', (e) => { if (e.key === 'e' || e.key === 'E') { mineKey = false; applyMine(); } });
  addEventListener('blur', () => { mineKey = false; mineTouch = false; applyMine(); });

  addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    if ((e.key === 'e' || e.key === 'E') && !e.repeat && !app.spectator) { mineKey = true; applyMine(); }
    if (e.key === ' ') { e.preventDefault(); $(app.spectator ? '#sp-play' : '#btn-endturn').click(); }
    if (e.key === 'f' || e.key === 'F') map.fit();
    if ((e.key === 'p' || e.key === 'P') && !$('#btn-pause').classList.contains('hidden')) $('#btn-pause').click();
    if (e.key === 't' || e.key === 'T') map.topView?.();
    if (e.key === 'Escape') {
      if (!opts.classList.contains('hidden')) showOpts(false);
      else app.setSelection(null);
    }
    if (e.key === 'h' || e.key === 'H') $('#help').classList.toggle('hidden');
    if (e.key === '?') toggleKeys();
    if ((e.key === 's' || e.key === 'S') && !e.repeat) app.splitAll();
    // Only taken from the browser where there is a fleet to switch to.
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey && app.nextFleet(e.shiftKey ? -1 : 1)) e.preventDefault();
    if (e.key === '+') map.zoomBy(1.25);
    if (e.key === '-') map.zoomBy(1 / 1.25);
  });
}

/** Stereo position of a planet on screen, -0.7 to 0.7. */
function panOf(planetId) {
  const p = planetId != null ? map?.view?.planets[planetId] : null;
  if (!p) return 0;
  const [sx] = map.w2s(p.x, p.y, p.z);
  return Math.max(-1, Math.min(1, (sx / map.w) * 2 - 1)) * 0.7;
}

// Important things first: with many events, the rest falls by the wayside.
const SFX_PRIO = ['victory', 'eliminated', 'averted', 'lost', 'alien', 'invade', 'combat', 'wormhole', 'meteor', 'expand',
  'colonize', 'settle', 'tech', 'build', 'terra', 'arrive', 'warn'];

/**
 * What the turn resolution that just ran reported. The server increments the
 * turn first and files the messages afterwards - so they already carry the
 * new number. With "view.turn - 1", toasts and sounds came one turn too late
 * (and looked duplicated next to the log).
 */
function settled(view) {
  return view.log.filter(l => l.turn === view.turn);
}

/** Turn resolution: first the gong, then the events of the last turn. */
function playTurnSounds(view) {
  // When spectating at a fast pace, the gong would strike every second
  if (!view.spectator || (view.pace?.ms ?? 1500) >= 1000) sfx.play('turn');
  const picks = [];
  for (const l of settled(view)) {
    for (const e of l.entries) {
      const name = LOG_SFX[e.type];
      // A battle with a record is heard shot by shot along with its
      // animation on the map (BattleFx) - not as one summary sound.
      if (e.battle) continue;
      if (name) picks.push({ name, pan: panOf(e.planetId) });
    }
  }
  picks.sort((a, b) => SFX_PRIO.indexOf(a.name) - SFX_PRIO.indexOf(b.name));
  picks.slice(0, view.spectator ? 3 : 10).forEach((pick, i) => {
    setTimeout(() => sfx.play(pick.name, { pan: pick.pan }), 180 + i * 90);
  });
}

// Debug access for the console and automated tests
window.__ho = { app, get map() { return map; }, get view() { return map?.view; }, net, sfx };

// Frame rate by situation - the game is turn-based, only stars, course lines
// and orbits move by themselves:
// - busy (input, a new view, battles, a wormhole opening; map.poke()): at
//   most 60, even on a 144 Hz screen;
// - idle: 20; after 10 s without input or with the window out of focus: 5;
// - "Fewer effects": nothing at all while idle - the picture stands still until
//   something happens.
const BUSY_FPS = 60, IDLE_FPS = 20, REST_FPS = 5, REST_AFTER = 10000;
let last = performance.now();
let lastDraw = 0, lastTimer = 0, lastInput = performance.now();
for (const ev of ['pointerdown', 'pointermove', 'wheel', 'keydown']) {
  addEventListener(ev, () => {
    lastInput = performance.now();
    // A click or key may change what the map shows (a button in a panel, a
    // shortcut) - a short burst of frames picks that up even with "Fewer effects".
    // Hovering over the map pokes on its own once the target changes.
    if (ev !== 'pointermove') map?.poke(400);
  }, { passive: true, capture: true });
}
function loop(now) {
  requestAnimationFrame(loop);
  if (document.hidden) { last = now; return; }
  // The turn clock ticks on even while the map stands still.
  if (now - lastTimer > 250) { lastTimer = now; hud.timer(); }
  const resting = now - lastInput > REST_AFTER || !document.hasFocus();
  const fps = map.busy ? BUSY_FPS : map.lite ? 0 : resting ? REST_FPS : IDLE_FPS;
  // A resize clears the canvas - then draw at once, whatever the rate.
  const resized = map.cv.clientWidth !== map.w || map.cv.clientHeight !== map.h
    || map.targetDpr() !== map.dpr;
  if (!resized && (!fps || now - lastDraw < 1000 / fps - 2)) return;
  const dt = Math.min(0.12, (now - last) / 1000);
  last = now;
  lastDraw = now;
  if (resized) map.resize();
  map.draw(dt);
}

/**
 * The start preset (★, presets.js) goes into a new game by itself: once per
 * game, in its first turn, and only if the settings are not already that.
 * Remembered per game code, so a reload does not apply it over changes made since.
 */
function applyStartPreset(view) {
  const code = net.session?.code;
  if (view.spectator || !view.me || view.turn !== 1 || !code) return;
  // Marked on the first view of the game, preset or not: one saved later in
  // this turn must not jump in and undo what was set by hand since.
  const KEY = 'ho-preset-applied';
  try { if (localStorage.getItem(KEY) === code) return; localStorage.setItem(KEY, code); } catch { return; }
  const p = autoPreset();
  if (!p || presetMatches(p, view.me.research)) return;
  net.send({ t: 'orders', research: { budgetPct: p.budgetPct, weights: { ...p.weights } } });
  hud.toast(t('research.presetApplied', { name: p.name }));
}

function showTurnBanner(view) {
  const b = $('#turnbanner');
  b.innerHTML = `<div class="big">${t('log.turnHeader', { turn: view.turn })}</div>`;
  b.classList.remove('hidden');
  clearTimeout(showTurnBanner._t);
  showTurnBanner._t = setTimeout(() => b.classList.add('hidden'), 1100);
}

/** Who won, right on the screen - stays up until the game is left or
 * continued; "Weiter" (bound in bindGame()) is what opens the dialog about
 * either of those. */
function showWinnerBanner(view) {
  $('#winnerbanner-text').textContent = winnerText(view);
  $('#winnerbanner').classList.remove('hidden');
}

function hideWinnerBanner() {
  $('#winnerbanner').classList.add('hidden');
}

/** Who won - alone, or allies together. */
function winnerText(view) {
  const name = id => view.players.find(p => p.id === id)?.name;
  if (view.winners?.length > 1) return t('over.winners', { players: view.winners.map(name).join(' & ') });
  return t('over.winner', { player: name(view.winner) || '—' });
}

/** Opens the dialog about a game that has ended: ask whether to keep playing,
 * with more turns, or go back to the start screen. Triggered by "Weiter" -
 * on the winner banner, or the same button at the top once the game is over.
 * Only the host gets asked - others only get the option to leave or dismiss. */
function showGameEnd(view) {
  openGameEnd({
    winnerText: winnerText(view),
    isHost: view.host === view.you,
    // Staying without going back to the start screen: the same wording the
    // leave-game dialog uses for "never mind" - by role, same as there.
    stayLabel: t(view.spectator ? 'quit.spectatorNo' : 'quit.no'),
    continueCallback: (turns) => net.send({ t: 'continue', turns }),
    leaveCallback: () => { net.forget(); location.reload(); },
    dismissCallback: () => {}
  });
}
