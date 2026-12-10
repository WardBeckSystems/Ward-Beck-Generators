/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (1@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * Quadrants (user, 2026-12-01: "think quadrants"): a module's groups laid out 2 × 2. Each quadrant is a
 * column of groups on the XTM's one row pitch (--wbs-row): rows never stretch to fill a quarter
 * ("spacing between these should be the same across the app"), the bottom pair starts under the taller
 * top one, and what is left over stays at the module's foot. The look is the module kit's
 * (XTM css/components/wbs-modules.css, .wbs-quads).
 */

import { dotNameSvg, fitDots } from '../../../src/views/xtm/lib/dot-name';

/** One group's markup (`rows` is kept for callers; the pitch, not the share, sets its height now). */
export interface QuadGroup { html: string; rows?: number }

/** Four quadrants: top left, top right, bottom left, bottom right. */
export function quads(q: [QuadGroup[], QuadGroup[], QuadGroup[], QuadGroup[]]): string {
  return `<div class="wbs-quads rc-quads">${q
    .map((groups) => `<div class="wbs-quad rc-quad">${groups.map((g) => g.html).join('')}</div>`)
    .join('')}</div>`;
}

/** What the 5×7 font can draw of a label: capitals, the marks it lacks spelled out (Ø 180° → PHASE 180) */
const dmText = (l: string) => l.replace(/Ø/g, 'PHASE').replace(/°/g, '').replace(/…/g, '...').replace(/\s+/g, ' ').trim().toUpperCase();

/**
 * A group of choices: a red dot-matrix screen a line, its latching key beside it the selector (user, 2026-12-05:
 * "i want to see the list as dot matrix art … and a selector"); the line picked turns green, screen and key
 * (css/components/wbs-modules.css .wbs-sels-dm). Every screen is `cols` letters (DM_COLS), so the letters are one
 * size in every group; a longer label is shortened to fit (fitDots), never squeezed: dot matrix is a fixed width.
 */
const DM_COLS = 6;
export function strip(title: string, lines: string, aria = title, role = 'group'): string {
  const label = /(<button\b[^>]*\bclass="wbs-sel\b[^"]*"[^>]*>)<span>([^<]*)<\/span>/g;
  const cols = DM_COLS;
  const screens = lines.replace(label, (_, open: string, l: string) => {
    const t = fitDots(dmText(l), cols);
    return `${open}<span class="dm-name" style="--dm-cols:${cols}"><span class="dm-sr">${l}</span>`
      + dotNameSvg(t, cols, 'red').replace('<svg ', '<svg class="dm-r" ') + dotNameSvg(t, cols, 'green').replace('<svg ', '<svg class="dm-g" ') + '</span>';
  });
  return `<div class="wbs-mod-grp"${title ? ` data-title="${title}"` : ''}><div class="wbs-sels wbs-sels-dm" role="${role}" aria-label="${aria}">${screens}</div></div>`;
}

/** A spitter's meter on top of its module (user, 2026-12-03: "each spitter needs a meter"): a bar per channel
 *  `chans` of `flow`; the view fills the [data-meter-ch] slots from the host's micro POD-22s (GeneratorsView). */
export const spitterMeter = (flow: string, chans: number[]): string =>
  `<div class="wbs-mod-meter bs-meter" data-bs-flow="${flow}" aria-hidden="true">${chans.map((c) => `<div class="bs-meter-ch" data-meter-ch="${c}"></div>`).join('')}</div>`;
