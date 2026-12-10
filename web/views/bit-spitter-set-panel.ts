/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (1@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * ABS-1 Audio Bit Spitter set: the Bit Spitter's own flows, 1, 2, 4, 8 and 16 channels
 * (wbs-flow-bit-spitter-<n>), each with its own AES67 transmitter (groups .11 … .15).
 * One tab per flow; a tab glows while its flow is on the wire.
 *
 * Per flow: ACTIVATE (the flow plays), TRANSMIT (its AES67 sender), FLOW GOOD / BAD / UGLY
 * (the network the packets cross: lost, late, re-ordered, doubled packets; UGLY adds loss
 * bursts, wrong timestamps and damaged payloads), then one row per AES pair with its own
 * source, level, tone, channel B and line fault.
 *
 * The TAP plays it (Generators/rust/src/spitter8.rs, SpitterBank); this panel talks to the
 * TAP directly at /api/bitspitter/<n> and /api/aes67. With the TAP off it only says so.
 */

import { DEFAULT_SPITTER8_PAIR } from '../sources/spitter8-synth';
import type { Spitter8Pair } from '../sources/spitter8-synth';
import { quads, spitterMeter, strip, type QuadGroup } from './quads';
import { paintStep, stepHtml, stepScreenClick, type StepOpt } from '../../../src/views/xtm/lib/dot-step';
import type { ApiTarget } from '../../../src/app/api-hover';
import { shownEvery } from '../../../src/modules/visible-loop';

const TAP = 'http://localhost:8467';
export const SPITTER_SIZES = [1, 2, 4, 8, 16] as const;
type Size = (typeof SPITTER_SIZES)[number];
const QUALITIES = [['good', 'Good', 'Every packet on time'], ['bad', 'Bad', 'A busy network: the odd packet lost, late, re-ordered or doubled'],
  ['ugly', 'Ugly', 'A broken network: loss bursts, late and re-ordered packets, doubles, wrong timestamps, damaged payloads']] as const;
type Quality = (typeof QUALITIES)[number][0];

const pairsFor = (n: number): number => Math.max(1, Math.ceil(n / 2));
const flowId = (n: number): string => `wbs-flow-bit-spitter-${n}`;
const pairName = (n: number, i: number): string => (n === 1 ? 'AES 1 A' : `AES ${2 * i + 1}/${2 * i + 2}`);
/** A pair module's model no.: the output it makes, ABS-12, ABS-34 … (the SET is the ABS-16: it does 16 channels; user 2026-12-06) */
const pairModel = (n: number, i: number): string => (n === 1 ? 'ABS-1' : `ABS-${2 * i + 1}${2 * i + 2}`);

interface Flow { active: boolean; pairs: Spitter8Pair[] }
interface Tx { running: boolean; quality: Quality; multicast_ip?: string; impairments?: Record<string, number>; error?: string | null }

type Opt = StepOpt;
interface Col { title: string; key: keyof Spitter8Pair; opts: readonly Opt[]; step?: boolean }

/** The SOURCE and LINE FAULT rings (dot-step.ts): two rows on the screen, what it is and what kind. */
export const SOURCES: readonly StepOpt[] = [
  ['sweep', 'Sweep', '20 Hz → 20 kHz', ['SWEEP', '20-20K']], ['tone', 'Tone', undefined, ['TONE', 'SINE']],
  ['pink', 'Pink', undefined, ['PINK', 'NOISE']], ['white', 'White', undefined, ['WHITE', 'NOISE']], ['brown', 'Brown', undefined, ['BROWN', 'NOISE']],
  ['walk1s', 'Walking 1s', undefined, ['WALKING', '1S']], ['prbs', 'PRBS-15', undefined, ['PRBS-15', 'PATTERN']], ['minmax', 'Min/Max', undefined, ['MIN/MAX', 'PATTERN']],
];
export const FAULTS: readonly StepOpt[] = [
  ['clean', 'Clean', undefined, ['CLEAN', 'LINE']], ['noise', 'Noise', 'Hiss on the line and the odd bit error', ['NOISE', 'HISS']],
  ['badeq', 'Bad EQ', 'Long cable, no equaliser', ['BAD EQ', 'CABLE']], ['jitter', 'Jitter', 'A wandering clock', ['JITTER', 'CLOCK']],
  ['drop', 'Dropouts', 'The receiver loses lock and mutes', ['DROPOUTS', 'MUTES']], ['slip', 'Slips', 'A frame repeated now and then', ['SLIPS', 'FRAMES']],
  ['biphase', 'Bi-phase', 'Coding errors: crackle bursts', ['BI-PHASE', 'ERRORS']], ['noclock', 'No clock', 'Silence', ['NO CLOCK', 'SILENCE']],
];

const COLS: Col[] = [
  { title: 'SOURCE', key: 'pattern', step: true, opts: SOURCES },
  { title: 'LEVEL dBFS', key: 'level_db', opts: [['0', '0'], ['-12', '-12'], ['-20', '-20'], ['off', 'Off']] },
  { title: 'TONE', key: 'tone_hz', opts: [['1000', '1 kHz'], ['400', '400 Hz']] },
  { title: 'CHANNEL B', key: 'ch_b', opts: [['same', 'Same as A'], ['cycle', 'Cycle', 'Channel B on / off every half second'], ['invert', 'Ø 180°', 'Channel B out of phase'], ['off', 'Muted', 'Channel B muted']] },
  { title: 'LINE FAULT', key: 'fault', step: true, opts: FAULTS },
];
/** A 1-channel flow has no channel B. */
const colsFor = (n: number): Col[] => (n === 1 ? COLS.filter((c) => c.key !== 'ch_b') : COLS);

/** A button's value as the API wants it. */
const wire = (key: keyof Spitter8Pair, v: string): unknown =>
  key === 'level_db' ? (v === 'off' ? null : +v) : key === 'tone_hz' ? +v : v;
/** Does a pair's setting light this button? */
const lit = (key: keyof Spitter8Pair, v: string, p: Spitter8Pair): boolean =>
  key === 'level_db' ? (v === 'off' ? p.level_db === null : p.level_db === +v) : key === 'tone_hz' ? p.tone_hz === +v : p[key] === v;

/** A ring key's data attributes: pair `i`, field `key` (the group's data-step "i:key"), to the state `v`. */
const stepAttrs = (step: string, v: string): Record<string, string> => {
  const [i, key] = step.split(':');
  return { 'bsset-pair': i!, 'bsset-key': key!, 'bsset-val': v };
};

const IMPAIR_LABELS: [string, string][] = [['lost', 'lost'], ['late', 'late'], ['reordered', 'out of order'], ['doubled', 'doubled'], ['bad_timestamp', 'bad stamp'], ['damaged', 'damaged']];

export class BitSpitterSetPanel {
  private boundTo?: HTMLElement;
  private sel: Size = 8;
  private flows = new Map<number, Flow>(SPITTER_SIZES.map((n) => [n, { active: false, pairs: Array.from({ length: pairsFor(n) }, () => ({ ...DEFAULT_SPITTER8_PAIR })) }]));
  private txs = new Map<number, Tx>(SPITTER_SIZES.map((n) => [n, { running: false, quality: 'good' }]));
  /** null = not asked yet, false = the TAP did not answer. */
  private tap: boolean | null = null;
  private stopTimer: () => void = () => {};

  html(): string {
    return `
      <div class="rc-bsset-panel wbs-contents">
        <!-- Only modules: the set's control module (flow size, ACTIVE, TX, network), then one module per AES pair -->
        <section class="wbs-mod">
          <div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span>ABS-16</span></div><div class="wbs-mod-does">SET</div>
          <div class="bs-set-meter"></div>
          ${quads([
            [{ html: strip('CHANNELS', SPITTER_SIZES.map((n) =>
              `<button type="button" role="tab" class="wbs-sel" data-bsset-size="${n}" title="${n} channels: ${flowId(n)}"><span>${n} ch</span></button>`).join(''), 'Bit Spitter flows', 'tablist') }],
            [{ html: strip('NETWORK', QUALITIES.map(([v, l, t]) =>
              `<button type="button" class="wbs-sel" data-bsset-q="${v}" title="${t}"><span>${l}</span></button>`).join(''), 'Flow quality') }],
            [{ html: strip('FLOW', `<button type="button" class="wbs-sel" data-bsset-act="active" title="The flow plays"><span>Active</span></button>`
              + `<button type="button" class="wbs-sel" data-bsset-act="tx" title="Its AES67 transmitter on the network"><span>TX</span></button>`) }],
            [],
          ])}
        </section>
        <div class="rc-bsset-body wbs-contents"></div>
      </div>`;
  }

  /** The selected flow's controls and pair rows (rebuilt when the tab changes). */
  private body(): string {
    const n = this.sel, cols = colsFor(n);
    return Array.from({ length: pairsFor(n) }, (_, i) => {
      const g = (key: keyof Spitter8Pair): QuadGroup[] => cols.filter((c) => c.key === key).map((c) => ({
        html: c.step ? stepHtml(c.title, `${i}:${c.key}`, `${pairName(n, i)} ${c.title}`) : strip(c.title, c.opts
          .map(([v, l, t]) => `<button type="button" class="wbs-sel" data-bsset-pair="${i}" data-bsset-key="${c.key}" data-bsset-val="${v}" title="${t ?? l}"><span>${l}</span></button>`).join(''), `${pairName(n, i)} ${c.title}`),
      }));
      // SOURCE | LINE FAULT over LEVEL + TONE | CHANNEL B (1 channel, no B: LEVEL | TONE)
      const bottom: [QuadGroup[], QuadGroup[]] = n === 1 ? [g('level_db'), g('tone_hz')] : [[...g('level_db'), ...g('tone_hz')], g('ch_b')];
      return `
        <section class="wbs-mod" data-bsset-row="${i}" aria-label="${pairName(n, i)}">
          <div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span>${pairModel(n, i)}</span></div><div class="wbs-mod-does">${pairName(n, i)}</div>
          ${spitterMeter(flowId(n), n === 1 ? [0] : [2 * i, 2 * i + 1])}
          ${quads([g('pattern'), g('fault'), ...bottom])}
        </section>`;
    }).join('');
  }

  bind(root: HTMLElement): void {
    if (this.boundTo === root) return;
    this.boundTo = root;
    this.render(root);
    root.addEventListener('click', (e) => {
      if (stepScreenClick(e, (grp) => COLS.find((c) => c.key === grp.dataset.step!.split(':')[1])?.opts, (grp, v) => stepAttrs(grp.dataset.step!, v))) return;
      const t = (e.target as Element).closest('button');
      if (!t || !t.closest('.rc-bsset-panel')) return;
      const d = t.dataset, n = this.sel;
      if (d.bssetSize) {
        this.sel = +d.bssetSize as Size;
        this.render(root);
        return;
      }
      if (d.bssetAct === 'active') return void this.postFlow(n, { active: !this.flows.get(n)!.active });
      if (d.bssetAct === 'tx') {
        const on = !this.txs.get(n)!.running;
        // Transmitting a silent flow helps nobody: TRANSMIT starts the flow too
        if (on && !this.flows.get(n)!.active) void this.postFlow(n, { active: true });
        return void this.postTx({ flow_id: flowId(n), enabled: on });
      }
      if (d.bssetQ) {
        this.txs.get(n)!.quality = d.bssetQ as Quality;
        this.paint(root);
        return void this.postTx({ flow_id: flowId(n), quality: d.bssetQ });
      }
      if (d.bssetPair === undefined || !d.bssetKey || d.bssetVal === undefined) return;
      const key = d.bssetKey as keyof Spitter8Pair, i = +d.bssetPair;
      const pairs: (Partial<Record<keyof Spitter8Pair, unknown>> | null)[] = Array.from({ length: pairsFor(n) }, () => null);
      pairs[i] = { [key]: wire(key, d.bssetVal) };
      // Light it now; the TAP's answer puts it right
      (this.flows.get(n)!.pairs[i] as any)[key] = wire(key, d.bssetVal);
      this.paint(root);
      void this.postFlow(n, { pairs });
    });
    // Keep in step with the TAP (another page may change it) while on screen
    this.stopTimer();
    this.stopTimer = shownEvery(root, 2000, () => void this.refresh()); // lazy: only while on screen
  }

  /** What a SET key is on the Audio Tap, for the card a resting pointer opens (XTM src/app/api-hover.ts). */
  apiOf(el: Element): ApiTarget | null {
    const h = el as HTMLElement;
    if (h.tagName !== 'BUTTON' || !h.closest('.rc-bsset-panel')) return null;
    const d = h.dataset, n = this.sel, id = flowId(n), f = this.flows.get(n)!, tx = this.txs.get(n)!;
    const does = `The Bit Spitter's own ${n}-channel flow (${id}) and its AES67 transmitter; the Audio Tap plays it`;
    const module = `ABS-16 Bit Spitter SET · ${n} ch`;
    const txRead = `/api/aes67 → transmitters[flow_id = ${id}]`;
    if (d.bssetSize) {
      const k = +d.bssetSize;
      return { module, does, control: `${k} ch`, value: `${n} ch shown`, range: SPITTER_SIZES.map((x) => `${x} ch`).join(' | '), method: 'LOCAL',
        path: `the flow this set shows (${flowId(k)}); each is its own /api/bitspitter/${k}`, read: '/api/bitspitters → spitters[].channel_count' };
    }
    if (d.bssetAct === 'active') {
      return { module, does, control: 'ACTIVE', value: f.active ? 'playing' : 'off', range: 'true | false', method: 'POST', path: `/api/bitspitter/${n}`,
        body: { active: !f.active }, read: `/api/bitspitter/${n} → active` };
    }
    if (d.bssetAct === 'tx') {
      return { module, does, control: 'TX', value: tx.running ? `on air${tx.multicast_ip ? `, ${tx.multicast_ip}` : ''}` : 'off', range: 'true | false (TX on also makes the flow active)',
        method: 'POST', path: '/api/aes67', body: { flow_id: id, enabled: !tx.running }, read: `${txRead}.running` };
    }
    if (d.bssetQ) {
      return { module, does, control: 'NETWORK', value: tx.quality, range: QUALITIES.map(([v]) => v).join(' | '), method: 'POST', path: '/api/aes67',
        body: { flow_id: id, quality: d.bssetQ }, read: `${txRead}.quality` };
    }
    if (d.bssetPair === undefined || !d.bssetKey || d.bssetVal === undefined) return null;
    const key = d.bssetKey as keyof Spitter8Pair, i = +d.bssetPair, p = f.pairs[i];
    const col = COLS.find((c) => c.key === key);
    if (!col) return null;
    const pairs: (Record<string, unknown> | null)[] = Array.from({ length: pairsFor(n) }, () => null);
    pairs[i] = { [key]: wire(key, d.bssetVal) };
    return { module: `${pairModel(n, i)} Bit Spitter · ${pairName(n, i)}`, does, control: col.title,
      value: (p && col.opts.find(([v]) => lit(key, v, p))?.[1]) ?? '—', range: col.opts.map(([, l]) => l).join(' | '),
      method: 'POST', path: `/api/bitspitter/${n}`, body: { pairs }, read: `/api/bitspitter/${n} → pairs[${i}].${key}` };
  }

  private render(root: HTMLElement): void {
    const b = root.querySelector('.rc-bsset-panel .rc-bsset-body');
    if (b) b.innerHTML = this.body();
    // the SET module meters the whole flow: a bar per channel
    const m = root.querySelector('.rc-bsset-panel .bs-set-meter');
    if (m) m.innerHTML = spitterMeter(flowId(this.sel), Array.from({ length: this.sel }, (_, c) => c));
    this.paint(root);
  }

  private async call(path: string, body?: unknown): Promise<any> {
    try {
      const res = await fetch(TAP + path, body === undefined ? { cache: 'no-store' }
        : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (res.ok) { this.tap = true; return await res.json(); }
      if (res.status === 404) this.tap = false;
    } catch {
      this.tap = false;
    }
    return null;
  }

  private takeFlow(s: any): void {
    if (s && typeof s.channel_count === 'number' && Array.isArray(s.pairs)) this.flows.set(s.channel_count, { active: !!s.active, pairs: s.pairs });
  }

  private takeTxs(d: any): void {
    for (const t of Array.isArray(d?.transmitters) ? d.transmitters : []) {
      const n = SPITTER_SIZES.find((k) => flowId(k) === t.flow_id);
      if (n) this.txs.set(n, { running: !!t.running, quality: t.quality ?? 'good', multicast_ip: t.multicast_ip, impairments: t.impairments, error: t.error });
    }
  }

  private async refresh(): Promise<void> {
    const [all, tx] = await Promise.all([this.call('/api/bitspitters'), this.call('/api/aes67')]);
    for (const s of Array.isArray(all?.spitters) ? all.spitters : []) this.takeFlow(s);
    this.takeTxs(tx);
    if (this.boundTo) this.paint(this.boundTo);
  }

  private async postFlow(n: number, body: unknown): Promise<void> {
    this.takeFlow(await this.call(`/api/bitspitter/${n}`, body));
    if (this.boundTo) this.paint(this.boundTo);
  }

  private async postTx(body: unknown): Promise<void> {
    this.takeTxs(await this.call('/api/aes67', body));
    if (this.boundTo) this.paint(this.boundTo);
  }

  paint(root: HTMLElement): void {
    const panel = root.querySelector('.rc-bsset-panel');
    if (!panel) return;
    const n = this.sel, f = this.flows.get(n)!, tx = this.txs.get(n)!, up = this.tap === true;
    // Tabs: selected, and glowing while that flow is on the wire
    panel.querySelectorAll<HTMLElement>('[data-bsset-size]').forEach((b) => {
      const k = +b.dataset.bssetSize!;
      b.classList.toggle('active', k === n);
      b.classList.toggle('live', up && !!this.flows.get(k)?.active && !!this.txs.get(k)?.running);
    });
    panel.querySelectorAll<HTMLElement>('[data-bsset-pair]').forEach((b) => {
      const p = f.pairs[+b.dataset.bssetPair!];
      b.classList.toggle('active', !!p && lit(b.dataset.bssetKey as keyof Spitter8Pair, b.dataset.bssetVal!, p));
    });
    // SOURCE and LINE FAULT: the screen says the state, BACK and NEXT point round the ring
    panel.querySelectorAll<HTMLElement>('.dm-step[data-step]').forEach((grp) => {
      const [i, key] = grp.dataset.step!.split(':') as [string, keyof Spitter8Pair];
      const col = COLS.find((c) => c.key === key), p = f.pairs[+i];
      if (col && p) paintStep(grp, col.opts, String(p[key] ?? ''), (v) => stepAttrs(grp.dataset.step!, v));
    });
    panel.querySelectorAll('[data-bsset-row]').forEach((row) => row.classList.toggle('playing', up && f.active));
    panel.querySelectorAll<HTMLElement>('[data-bsset-q]').forEach((b) => b.classList.toggle('active', b.dataset.bssetQ === tx.quality));
    const btn = (act: string, on: boolean, yes: string, no: string) => {
      const b = panel.querySelector<HTMLButtonElement>(`[data-bsset-act="${act}"]`);
      if (!b) return;
      b.classList.toggle('active', up && on);
      b.disabled = this.tap === false;
      b.title = up && on ? yes : no;
    };
    btn('active', f.active, 'ACTIVE', 'ACTIVATE');
    btn('tx', tx.running, 'ON AIR', 'TRANSMIT');
    // On the wire: where it goes and what the network did to it (only what happened)
    const w = panel.querySelector('#bssetWire');
    if (w) {
      const hits = IMPAIR_LABELS.map(([k, l]) => [tx.impairments?.[k] ?? 0, l] as const).filter(([v]) => v > 0).map(([v, l]) => `${v} ${l}`);
      w.textContent = up && tx.running ? [tx.multicast_ip, ...hits].filter(Boolean).join(' · ') : '';
    }
    const st = panel.querySelector('#bssetStatus');
    if (st) {
      st.textContent = this.tap === false ? 'needs the TAP' : tx.error ?? '';
      st.classList.toggle('warn', this.tap === false || !!tx.error);
    }
  }
}
