/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (1@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * ABF-1 BATCH (bit flooding; user 2026-12-06): the Bit Spitter batch, odd AES67 flows spread over the multicast blocks
 * (239.255 / .254 / .253 local, 239.192 / .193 / .195 org, 239.1 / 239.100, 232 SSM,
 * 233.252 and 224.3 ad hoc, 234 unicast-prefix, 228 / 230 reserved), 1 to 16 channels,
 * 44.1 to 96 kHz, 125 µs to 4 ms packets, each announced on SAP.
 *
 * One module: its name is the latching key (lit = the batch on the wire), then a strip per
 * flow (name, format), four blocks in quadrants; a strip glows while its flow transmits.
 * The TAP owns the list (wbs_plugin::batch) and plays it: GET / POST /api/batch.
 */

import { quads, type QuadGroup } from './quads';
import type { ApiTarget } from '../../../src/app/api-hover';
import { shownEvery } from '../../../src/modules/visible-loop';

const TAP = 'http://localhost:8467';

interface BatchFlow { flow_id: string; name: string; channels: number; sample_rate: number; ptime_ms: number; running: boolean; error?: string | null }
interface Batch { active: boolean; running: boolean; flows: BatchFlow[] }

/** Its format, two lines: "8 ch · 44.1k" over "1.09 ms" ("250 µs" under 1 ms). */
const format = (f: BatchFlow): [string, string] => {
  const ms = f.ptime_ms;
  return [`${f.channels} ch · ${f.sample_rate / 1000}k`, ms < 1 ? `${Math.round(ms * 1000)} µs` : `${+ms.toFixed(2)} ms`];
};
/** The strip's name: the module says BATCH, the strip says the block. */
const short = (name: string): string => name.replace(/^Batch /, '');
/** Which quadrant a flow sits in: 239 local, 239 org, the rest of 239 + SSM / GLOP, the others. */
const quadOf = (f: BatchFlow): number => {
  const [a, b] = short(f.name).split(/[ .]/).map(Number);
  if (a === 239 && b >= 253) return 0;
  if (a === 239 && b >= 192 && b <= 195) return 1;
  if (a === 239 || a === 232 || a === 233) return 2;
  return 3;
};

export class BitSpitterBatchPanel {
  private boundTo?: HTMLElement;
  private st: Batch = { active: false, running: false, flows: [] };
  /** The flow list the strips were drawn for. */
  private drawn = '';
  /** null = not asked yet, false = the TAP did not answer. */
  private tap: boolean | null = null;
  private stopTimer: () => void = () => {};

  html(): string {
    return `
        <section class="wbs-mod rc-batch-mod" aria-label="Bit Spitter batch">
          <div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span>ABF-1</span></div><div class="wbs-mod-does">BATCH</div>
          <button type="button" class="wbs-key wbs-key-power" data-batch-power="1" title="The batch: every flow on the network, announced on SAP">BATCH</button>
          <div class="rc-batch-strips"></div>
        </section>`;
  }

  bind(root: HTMLElement): void {
    if (this.boundTo === root) return;
    this.boundTo = root;
    root.addEventListener('click', (e) => {
      const t = (e.target as Element).closest('button');
      if (!t?.dataset.batchPower || !t.closest('.rc-batch-mod')) return;
      const on = !(this.st.active && this.st.running);
      this.st.active = on; // light it now; the TAP's answer puts it right
      this.paint(root);
      void this.call({ active: on });
    });
    this.stopTimer();
    this.stopTimer = shownEvery(root, 2000, () => void this.call()); // lazy: only while on screen
  }

  /** The BATCH key on the Audio Tap, for the card a resting pointer opens (XTM src/app/api-hover.ts). */
  apiOf(el: Element): ApiTarget | null {
    const h = el as HTMLElement;
    if (!h.dataset.batchPower || !h.closest('.rc-batch-mod')) return null;
    const on = this.st.active && this.st.running, live = this.st.flows.filter((f) => f.running).length;
    return { module: 'ABF-1 Bit Flooding BATCH', does: 'Odd AES67 flows across the multicast blocks, 1 to 16 channels, 44.1 to 96 kHz, each announced on SAP',
      control: 'BATCH', value: on ? `on, ${live} of ${this.st.flows.length} flows on the wire` : 'off', range: 'active: true | false · quality: good | bad | ugly (all flows)',
      method: 'POST', path: '/api/batch', body: { active: !on }, read: '/api/batch → active, running, flows[].running' };
  }

  private async call(body?: unknown): Promise<void> {
    try {
      const res = await fetch(`${TAP}/api/batch`, body === undefined ? { cache: 'no-store' }
        : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (res.ok) {
        const d = await res.json();
        if (Array.isArray(d?.flows)) this.st = { active: !!d.active, running: !!d.running, flows: d.flows };
        this.tap = true;
      } else if (res.status === 404) this.tap = false;
    } catch {
      this.tap = false;
    }
    if (this.boundTo) this.paint(this.boundTo);
  }

  paint(root: HTMLElement): void {
    const mod = root.querySelector('.rc-batch-mod');
    if (!mod) return;
    const up = this.tap === true, flows = this.st.flows;
    const key = flows.map((f) => f.flow_id).join('|');
    const box = mod.querySelector('.rc-batch-strips');
    if (box && key !== this.drawn) {
      this.drawn = key;
      // a quadrant's flows are lines of ONE scribble strip (two pitches each: the block, then its format)
      const lines: string[][] = [[], [], [], []];
      for (const f of flows) {
        lines[quadOf(f)].push(`<div class="wbs-line rc-batch-strip" data-batch-flow="${f.flow_id}"><b>${short(f.name)}</b>${format(f).map((t) => `<span>${t}</span>`).join('')}</div>`);
      }
      const q = lines.map((l): QuadGroup[] => (l.length ? [{ html: `<div class="wbs-mod-grp"><div class="wbs-lines" style="--wbs-span:2">${l.join('')}</div></div>` }] : [])) as [QuadGroup[], QuadGroup[], QuadGroup[], QuadGroup[]];
      box.innerHTML = flows.length ? quads(q) : '';
    }
    const pwr = mod.querySelector<HTMLButtonElement>('[data-batch-power]');
    if (pwr) {
      pwr.classList.toggle('active', up && this.st.active && this.st.running);
      pwr.disabled = this.tap === false;
      pwr.title = this.tap === false ? 'Needs the TAP' : 'The batch: every flow on the network, announced on SAP';
    }
    // If it glows it goes: a strip glows while its flow is on the wire
    mod.querySelectorAll<HTMLElement>('[data-batch-flow]').forEach((s) => {
      const f = flows.find((x) => x.flow_id === s.dataset.batchFlow);
      s.classList.toggle('live', up && !!f?.running && !f?.error);
      s.classList.toggle('warn', up && !!f?.error);
      s.title = f?.error ?? '';
    });
  }
}
