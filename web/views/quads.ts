/*! Copyright (c) 2026 Ward-Beck Systems (Ward-Beck.ca). All rights reserved. */
/**
 * Quadrants (user, 2026-12-01: "think quadrants"): a module's groups laid out 2 × 2 so the
 * face is used top to bottom. Each quadrant is a column of groups; the two rows share the
 * face in proportion to what they hold, and a group's keys spread over its share
 * (generators-bitset.css, .rc-quads).
 */

/** One group's markup and the rows it needs (its keys, plus one for the legend). */
export interface QuadGroup { html: string; rows: number }

const sum = (q: QuadGroup[] = []) => q.reduce((n, g) => n + g.rows, 0);

/** Four quadrants: top left, top right, bottom left, bottom right. */
export function quads(q: [QuadGroup[], QuadGroup[], QuadGroup[], QuadGroup[]]): string {
  const top = Math.max(1, sum(q[0]), sum(q[1])), bottom = Math.max(1, sum(q[2]), sum(q[3]));
  return `<div class="rc-quads" style="grid-template-rows:minmax(0,${top}fr) minmax(0,${bottom}fr)">${q
    .map((groups) => `<div class="rc-quad">${groups.map((g) => `<div class="rc-q-grp" style="flex:${g.rows} 1 0">${g.html}</div>`).join('')}</div>`)
    .join('')}</div>`;
}
