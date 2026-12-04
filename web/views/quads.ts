/*! Copyright (c) 2026 Ward-Beck Systems (Ward-Beck.ca). All rights reserved. */
/**
 * Quadrants (user, 2026-12-01: "think quadrants"): a module's groups laid out 2 × 2. Each quadrant is a
 * column of groups on the XTM's one row pitch (--wbs-row): rows never stretch to fill a quarter
 * ("spacing between these should be the same across the app"), the bottom pair starts under the taller
 * top one, and what is left over stays at the module's foot. The look is the module kit's
 * (XTM css/components/wbs-modules.css, .wbs-quads).
 */

/** One group's markup (`rows` is kept for callers; the pitch, not the share, sets its height now). */
export interface QuadGroup { html: string; rows?: number }

/** Four quadrants: top left, top right, bottom left, bottom right. */
export function quads(q: [QuadGroup[], QuadGroup[], QuadGroup[], QuadGroup[]]): string {
  return `<div class="wbs-quads rc-quads">${q
    .map((groups) => `<div class="wbs-quad rc-quad">${groups.map((g) => g.html).join('')}</div>`)
    .join('')}</div>`;
}

/** A group of choices: ONE scribble strip (a line per choice) with its column of latching keys. */
export function strip(title: string, lines: string, aria = title, role = 'group'): string {
  return `<div class="wbs-mod-grp"${title ? ` data-title="${title}"` : ''}><div class="wbs-sels" role="${role}" aria-label="${aria}">${lines}</div></div>`;
}

/** A spitter's meter on top of its module (user, 2026-12-03: "each spitter needs a meter"): a bar per channel
 *  `chans` of `flow`; the view fills the [data-meter-ch] slots from the host's micro POD-22s (GeneratorsView). */
export const spitterMeter = (flow: string, chans: number[]): string =>
  `<div class="wbs-mod-meter bs-meter" data-bs-flow="${flow}" aria-hidden="true">${chans.map((c) => `<div class="bs-meter-ch" data-meter-ch="${c}"></div>`).join('')}</div>`;
