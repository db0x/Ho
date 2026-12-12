// Red alert: a meteor is on a collision course with a world of yours or an
// ally's (server/meteors.js threatMeteor). As long as it flies, a banner in
// alarm red stands at the top - where it hits, in how many turns, a button to
// look at it - and the edges of the screen pulse red, faster in the last two
// turns. The alarm sounds when it comes in and once more just before the
// impact. Caught or struck, it all goes away again.
import { suppliesMe } from '../allies.js';
import { t } from '../i18n.js';
import { sfx } from '../audio/sfx.js';
import { escapeHtml } from './hud/format.js';

/** Meteor id -> the countdown last sounded for, so each alarm rings once. */
const rung = new Map();

/** The meteors aimed at a world of this empire or its allies, soonest first. */
export function threatsOf(v) {
  if (!v || v.spectator) return [];
  return (v.meteors || [])
    .filter(m => m.impact != null && suppliesMe(v, v.planets[m.impact]?.owner))
    .sort((a, b) => a.left - b.left);
}

/**
 * Shows, updates or hides the banner and the red edge for this view.
 * @param {object} app for selecting and focusing the meteor
 */
export function updateRedAlert(v, app) {
  const box = document.getElementById('redalert');
  const edge = document.getElementById('redvignette');
  if (!box || !edge) return;
  const list = threatsOf(v);
  for (const id of [...rung.keys()]) if (!list.some(m => m.id === id)) rung.delete(id);
  if (!list.length) {
    box.classList.add('hidden'); edge.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  const m = list[0];
  const planet = v.planets[m.impact];
  const urgent = m.left <= 2;
  box.classList.toggle('urgent', urgent);
  edge.classList.toggle('urgent', urgent);
  box.innerHTML = `
    <div class="ra-light"></div>
    <div class="ra-body">
      <div class="ra-title">🚨 ${t('alert.title')}${list.length > 1 ? `<span class="ra-more">+${list.length - 1}</span>` : ''}</div>
      <div class="ra-text">${t('alert.text', { planet: escapeHtml(planet?.name ?? '?'), n: m.left, count: m.left })}</div>
      <div class="ra-hint">${t('alert.hint')}</div>
    </div>
    <button type="button" class="ra-show">${t('alert.show')}</button>`;
  const show = () => {
    app.setSelection({ type: 'meteor', id: m.id });
    app.map?.focus?.(m);
  };
  box.querySelector('.ra-show').onclick = (e) => { e.stopPropagation(); show(); };
  box.onclick = show;
  box.classList.remove('hidden'); edge.classList.remove('hidden');
  // The alarm: when it first appears, and once more for the last turn.
  for (const x of list) {
    const was = rung.get(x.id);
    if (was == null || (x.left <= 1 && was > 1)) {
      rung.set(x.id, x.left);
      sfx.play('alarm');
      break;
    }
  }
}
