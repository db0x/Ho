// All panels of the game screen. The Hud holds what they share - the view,
// the selection, the docks and tooltips - and puts the panels together;
// each panel lives in ./hud/ with its own part of the game.
import { buildTypesFor, ALIEN_TYPES } from '../../shared/rules.js';
import { updateRedAlert } from './redalert.js';
import { t } from '../i18n.js';
import { makeDialog } from '../ui/dialog.js';
import { openShipInfo } from '../ui/shipinfo.js';
import { compact, desktop } from '../ui/viewport.js';
import { commsMethods } from './hud/comms.js';
import { empireMethods } from './hud/empire.js';
import { fleetMethods } from './hud/fleet.js';
import { planetMethods } from './hud/planet.js';
import { playersMethods } from './hud/players.js';
import { researchMethods } from './hud/research.js';
import { shipyardMethods } from './hud/shipyard.js';
import { topbarMethods } from './hud/topbar.js';
import { treasuryMethods } from './hud/treasury.js';
import { wormholeMethods } from './hud/wormhole.js';
import { meteorMethods } from './hud/meteor.js';

const $ = s => document.querySelector(s);

export class Hud {
  constructor(app) {
    this.app = app;             // { send, map, selection, setSelection }
    this.view = null;
    this.dragging = null;       // slider currently being dragged
    this.unread = 0;            // chat lines from others not seen yet
    // Sliders fire up to 60 times per second, and every message pulls a
    // complete new view after it - hence the throttled sending.
    this.sendSlider = throttle(m => this.app.send(m), 100);
    this.bindStatic();
  }

  bindStatic() {
    for (const b of document.querySelectorAll('#leftdock .tabs button')) {
      b.onclick = () => {
        document.querySelectorAll('#leftdock .tabs button').forEach(x => x.classList.toggle('active', x === b));
        for (const tab of ['research', 'empire', 'players']) {
          $('#tab-' + tab).classList.toggle('hidden', tab !== b.dataset.tab);
        }
      };
    }
    for (const b of document.querySelectorAll('#logdock .tabs button[data-ltab]')) {
      b.onclick = () => {
        document.querySelectorAll('#logdock .tabs button[data-ltab]').forEach(x => x.classList.toggle('active', x === b));
        const chat = b.dataset.ltab === 'chat';
        $('#log-list').classList.toggle('hidden', chat);
        $('#chat-list').classList.toggle('hidden', !chat);
        $('#chat-input-row').classList.toggle('hidden', !chat);
        if (chat && desktop.matches) $('#chat-input').focus();
        this.chatSeen();
      };
    }
    // The log is a window: movable, resizable from every edge, minimizable.
    this.logDlg = makeDialog($('#logdock'), {
      handle: $('#log-bar'), grip: $('#log-grip'), collapse: $('#log-collapse'), icon: $('#tray-log'), key: 'ho-logdock',
      w: 460, h: 240, minW: 250, minH: 110, avoid: $('#rightdock'),
      onToggle: () => this.chatSeen()
    });
    // The dock at the top left likewise.
    this.leftDlg = makeDialog($('#leftdock'), {
      handle: $('#left-bar'), grip: $('#left-grip'), collapse: $('#left-collapse'), icon: $('#tray-left'), key: 'ho-leftdock',
      x: 12, y: 72, w: 320, h: Math.max(260, Math.min(520, innerHeight - 332)), minW: 220, minH: 130,
      avoid: $('#rightdock')
    });

    // Ledger: hover with the pointer to view it, pinned with a click.
    const res = $('#res'), ledger = $('#ledger');
    let pinned = false;
    const show = (open) => {
      ledger.classList.toggle('hidden', !open);
      for (const b of res.querySelectorAll('button')) b.setAttribute('aria-expanded', String(open));
      if (open) this.ledger();
    };
    for (const b of res.querySelectorAll('button')) {
      b.onclick = () => { pinned = !pinned; show(pinned); };
    }
    res.onpointerenter = (e) => { if (e.pointerType === 'mouse' && this.view?.me) show(true); };
    res.onpointerleave = (e) => { if (e.pointerType === 'mouse' && !pinned) show(false); };
    addEventListener('pointerdown', (e) => {
      if (ledger.classList.contains('hidden') || res.contains(e.target)) return;
      pinned = false; show(false);
    });
    addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !ledger.classList.contains('hidden')) { pinned = false; show(false); }
    });

    // While a slider is being dragged, the panel must not be rebuilt: the
    // rebuild replaces the element and the drag breaks off.
    addEventListener('pointerdown', (e) => {
      if (e.target?.matches?.('input[type=range]')) this.dragging = e.target;
    }, true);
    const release = () => {
      if (!this.dragging) return;
      this.dragging = null;
      if (this.view) this.update(this.view);     // catch up on what was left over
    };
    // The sheet on a phone shows "nothing selected" instead of what the
    // slid-in panel still holds.
    compact.addEventListener('change', () => { if (this.view) this.selection(); });
    addEventListener('pointerup', release, true);
    addEventListener('pointercancel', release, true);
  }

  update(view) {
    this.view = view;
    if (!!view.spectator !== !!this._spectating) { this._spectating = !!view.spectator; this.chrome(); }
    this.topbar();
    updateRedAlert(view, this.app);
    this.log();
    if (view.spectator) {
      this.league();
      if (!this.dragging) this.selection();
      return;
    }
    this.empire();
    this.players();
    this.noticeOffers();
    // Skip panels with sliders while dragging (see bindStatic)
    if (!this.dragging) { this.research(); this.selection(); }
  }

  /** Rebuild the UI for spectating: no empire of your own, the pace instead. */
  chrome() {
    const sp = !!this._spectating;
    $('#btn-endturn').classList.toggle('hidden', sp);
    $('#spectate').classList.toggle('hidden', !sp);
    document.querySelector('#topbar .res').classList.toggle('hidden', sp);
    const tabs = [...document.querySelectorAll('#leftdock .tabs button')];
    tabs[0].textContent = t(sp ? 'tab.empires' : 'tab.research');
    // The icon of the minimized window is named after its tabs - when
    // spectating there is only the one.
    const trayLabel = $('#tray-left .lbl');
    trayLabel.dataset.i18n = sp ? 'tab.empires' : 'dock.trayLeft';
    trayLabel.textContent = t(trayLabel.dataset.i18n);
    // Leaving lives in the menu - for spectators it means to stop watching.
    const quit = $('#btn-quit');
    quit.dataset.i18n = sp ? 'quit.spectatorYes' : 'top.quit';
    quit.textContent = t(quit.dataset.i18n);
    for (const b of tabs.slice(1)) b.classList.toggle('hidden', sp);
    if (sp) {
      tabs[0].click();                                  // always show the table
      $('#chat-input-row').classList.add('hidden');
    }
    const chatTab = document.querySelector('#logdock .tabs button[data-ltab="chat"]');
    if (chatTab) chatTab.classList.toggle('hidden', sp);
  }

  /**
   * Is the selected object one the own sensors are scouting right now - not
   * ours, and in sight this turn? A foreign or allied fleet, a world or
   * station of someone else (or of nobody) seen live or in the latest scan,
   * a wormhole mouth. Remembered worlds and spectators: no.
   */
  scanned(sel) {
    const v = this.view;
    if (!sel || !v || v.spectator) return false;
    if (sel.type === 'fleet') { const f = v.fleets.find(x => x.id === sel.id); return !!f && !f.mine; }
    if (sel.type === 'hole') return true;
    if (sel.type === 'planet' || sel.type === 'station') {
      const p = v.planets[sel.id];
      return !!p && p.owner !== v.you && (p.known === 'live' || !!p.scanned);
    }
    return false;
  }

  selection() {
    const sel = this.app.selection;
    const box = $('#selection');
    // A ship being renamed: a new view must not throw away what is typed.
    if (box.contains(document.activeElement) && document.activeElement.classList.contains('rename-input')) return;
    // On the desktop the panel sits at the right edge and slides out only
    // while something is selected. Sliding back in it keeps its content -
    // otherwise it would go empty in the middle of the movement.
    // The windows make way for it and come back when it is gone.
    const dock = $('#rightdock');
    // Also without a change: the first time the game screen is shown, the
    // panel only now has a size to measure.
    const glide = dock.classList.contains('open') !== !!sel;
    dock.classList.toggle('open', !!sel);
    // Something not ours that the sensors pick up right now: faint radar waves behind the panel.
    dock.classList.toggle('scan', this.scanned(sel));
    this.logDlg.refresh(glide);
    this.leftDlg.refresh(glide);
    if (!sel) {
      this.shownSel = null;
      if (compact.matches) { box.classList.remove('split'); box.innerHTML = `<p class="muted pad">${t('sel.empty')}</p>`; }
      return;
    }
    // On the phone the whole panel scrolls (on the desktop the planet's part
    // does, see planetPanel). A rebuild - every order, e.g. + in the
    // shipyard, brings a new view - must not throw it back to the top: the
    // panel is built in steps (the shipyard rows come last), and a layout in
    // between clamps the position to the shorter content. So it is put back
    // once everything is there - for the same selection; a new one starts at
    // the top.
    const same = this.shownSel === `${sel.type}:${sel.id}`;
    const keep = same ? box.scrollTop : 0;
    this.shownSel = `${sel.type}:${sel.id}`;
    box.classList.remove('split');                      // only the planet panel is in two parts
    if (sel.type === 'planet') this.planetPanel(box, this.view.planets[sel.id]);
    else if (sel.type === 'hole') this.holePanel(box, this.view.wormholes?.find(m => m.id === sel.id));
    else if (sel.type === 'meteor') this.meteorPanel(box, this.view.meteors?.find(m => m.id === sel.id));
    else this.fleetPanel(box, this.view.fleets.find(f => f.id === sel.id));
    box.scrollTop = keep;
  }

  /**
   * Hover tooltips in the style of the map tooltip, for every [data-tip]
   * element in box. The panels are rebuilt on every update - a tooltip
   * under the mouse is shown again for the new element right away.
   * @param {(el: HTMLElement) => string} html content for an element
   */
  wireTips(box, html) {
    const tip = this.tipEl ||= document.body.appendChild(Object.assign(document.createElement('div'), { className: 'hovertip' }));
    const show = (el) => {
      tip.innerHTML = html(el);
      tip.classList.add('on');
      const r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
      // Beside the entry, preferably towards the map; never off screen.
      let x = r.left - w - 10;
      if (x < 8) x = Math.min(r.right + 10, innerWidth - w - 8);
      tip.style.left = Math.max(8, x) + 'px';
      tip.style.top = Math.max(8, Math.min(innerHeight - h - 8, r.top)) + 'px';
    };
    const hide = () => tip.classList.remove('on');
    let over = null;
    for (const el of box.querySelectorAll('[data-tip]')) {
      el.onmouseenter = () => show(el);
      el.onmouseleave = hide;
      if (el.matches(':hover')) over = el;
    }
    if (over) show(over); else hide();
  }

  /** Profile of a ship type; without arguments, with your own tech levels. */
  showShip(type, tech, color, note) {
    const me = this.view?.me;
    // The aliens at the end - in a game with them, so they can be looked up.
    const types = [...buildTypesFor(this.view), ...(this.view?.aliens !== false ? ALIEN_TYPES : [])];
    openShipInfo(type, { tech: tech || me?.tech || {}, color: color || me?.color, note, types });
  }
}

Object.assign(Hud.prototype,
  topbarMethods, treasuryMethods, researchMethods, empireMethods, playersMethods,
  planetMethods, shipyardMethods, fleetMethods, wormholeMethods, meteorMethods, commsMethods);

/** First call right away, then at most one per window - the last value
 *  always goes out at the end. */
function throttle(fn, ms) {
  let timer = null, queued = null;
  return (...args) => {
    if (timer) { queued = args; return; }
    fn(...args);
    timer = setTimeout(() => {
      timer = null;
      if (queued) { const q = queued; queued = null; fn(...q); }
    }, ms);
  };
}
