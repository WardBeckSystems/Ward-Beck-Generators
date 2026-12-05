/*! Copyright (c) 2026 Ward-Beck Systems (Ward-Beck.ca). All rights reserved. */
/**
 * A setting as a red dot-matrix screen with BACK and NEXT (user, 2026-12-04: "this list to become a display red
 * that says what type of setting it currently is … a double row for some like the wave forms … a NEXT and BACK
 * and a loop of settings … state machines").
 *
 * Each group is a ring of states: NEXT goes to the one after, BACK to the one before, the last wraps to the first.
 * The screen says the state on two rows (what it is, then what kind: SWEEP / 20-20K, PINK / NOISE); a click on
 * the screen opens the whole list to jump straight to one.
 *
 * The keys carry the state they go to in the panel's own data attributes (`attrs(value)`), set on every paint,
 * so a panel's click handling and its API card work on them as on the old list keys.
 */
import { renderDotMatrix } from '../../../src/views/xtm/lib/dot-matrix';
import { DM_RED, DM_RED_OFF } from '../../../src/views/xtm/lib/dot-name';
import { openDotMenu, dotMenuOpenFrom, closeDotMenu } from '../../../src/views/xtm/lib/dot-select';

/** One state: its value, its name in the list, its two screen rows, what it does. */
export type StepOpt = readonly [value: string, label: string, title?: string, screen?: readonly [string, string?]];

/** The ring: the state `dir` steps on from `cur` (a state not on the ring: the first). */
export function ringStep(opts: readonly StepOpt[], cur: string, dir: 1 | -1): string {
  const i = opts.findIndex(([v]) => v === cur);
  const n = opts.length;
  return opts[i < 0 ? 0 : (i + dir + n) % n]![0];
}

const COLS = 8, PITCH = 6.2, ROW = 9;
const rows = (o: StepOpt | undefined): [string, string] => {
  const [a, b] = o?.[3] ?? [o?.[1] ?? '-', ''];
  return [a.toUpperCase().slice(0, COLS), (b ?? '').toUpperCase().slice(0, COLS)];
};
const centre = (t: string) => t.padStart(Math.floor((COLS + t.length) / 2)).padEnd(COLS);

/** The screen's inside: two rows of eight. */
function screenSvg(o: StepOpt | undefined): string {
  const [a, b] = rows(o);
  const w = COLS * PITCH - 1.2 + 1.6;
  return `<svg viewBox="-0.8 -0.8 ${w.toFixed(1)} ${(ROW + 7.6).toFixed(1)}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">`
    + renderDotMatrix(centre(a), 0, 0, 1, DM_RED, DM_RED_OFF) + renderDotMatrix(centre(b), 0, ROW, 1, DM_RED, DM_RED_OFF) + '</svg>';
}

/** A group: its title, the screen, BACK and NEXT. `id` names it inside its panel (data-step). */
export function stepHtml(title: string, id: string, aria = title): string {
  return `<div class="wbs-mod-grp dm-step" data-title="${title}" data-step="${id}" role="group" aria-label="${aria}">`
    + `<span class="dm-step-scr" role="button" tabindex="0" aria-haspopup="listbox" aria-label="${aria}: the list"></span>`
    + `<div class="dm-step-keys"><button type="button" class="wbs-key" data-step-dir="-1">BACK</button><button type="button" class="wbs-key" data-step-dir="1">NEXT</button></div></div>`;
}

/**
 * Show the state `cur` of the group `grp`, and point its keys at the states either side. `attrs(v)` are the
 * data attributes a key needs to go to `v` (the panel's own, e.g. { 'bsset-val': v }).
 */
export function paintStep(grp: Element, opts: readonly StepOpt[], cur: string, attrs: (v: string) => Record<string, string>): void {
  const o = opts.find(([v]) => v === cur);
  const scr = grp.querySelector<HTMLElement>('.dm-step-scr');
  if (scr && scr.dataset.dm !== cur) {
    scr.dataset.dm = cur;
    scr.title = o ? `${o[1]}${o[2] ? ` · ${o[2]}` : ''}` : '';
    scr.innerHTML = `<span class="dm-sr">${o?.[1] ?? ''}</span>${screenSvg(o)}`;
  }
  grp.querySelectorAll<HTMLButtonElement>('[data-step-dir]').forEach((k) => {
    const to = ringStep(opts, cur, +k.dataset.stepDir! as 1 | -1);
    for (const [a, v] of Object.entries(attrs(to))) k.setAttribute(`data-${a}`, v);
    const t = opts.find(([v]) => v === to);
    k.title = `${k.dataset.stepDir === '1' ? 'NEXT' : 'BACK'}: ${t?.[1] ?? to}`;
  });
}

/**
 * A click on a screen (call from the panel's click listener, before its own handling): opens the list; a pick
 * goes through the NEXT key (pointed at the pick), so the panel's own handling makes the change. True if it was
 * a screen.
 */
export function stepScreenClick(e: Event, optsOf: (grp: HTMLElement) => readonly StepOpt[] | undefined, attrs: (grp: HTMLElement, v: string) => Record<string, string>): boolean {
  const scr = (e.target as Element).closest<HTMLElement>('.dm-step-scr');
  const grp = scr?.closest<HTMLElement>('.dm-step');
  if (!scr || !grp) return false;
  e.preventDefault();
  e.stopPropagation();
  if (dotMenuOpenFrom(scr)) { closeDotMenu(); return true; }
  const opts = optsOf(grp);
  if (!opts) return true;
  openDotMenu(scr, opts.map(([value, label, title]) => ({ value, label, title })), scr.dataset.dm ?? '', (v) => {
    const k = grp.querySelector<HTMLButtonElement>('[data-step-dir="1"]');
    if (!k) return;
    for (const [a, val] of Object.entries(attrs(grp, v))) k.setAttribute(`data-${a}`, val);
    k.click();
  }, grp, grp.getAttribute('aria-label') ?? 'settings');
  return true;
}
