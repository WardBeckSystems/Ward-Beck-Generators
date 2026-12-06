/*! Copyright (c) 2026 Ward-Beck Systems (Ward-Beck.ca). All rights reserved. */
/**
 * Generators view (footer tab "generators").
 * POD-33 reference tones (four, to align to loudness standards), the CBC / Radio-Canada MXL
 * test pattern studio (shown in the host's MXL tab when a cbcHost is given), and the ABS-1 Audio Bit Spitter
 * (see bit-set-panel.ts), then the Bit Spitter set: its 1, 2, 4, 8 and 16-channel flows and their AES67 transmitters (bit-spitter-set-panel.ts, TAP only),
 * then the batch: odd flows across the multicast blocks (bit-spitter-batch-panel.ts, TAP only).
 *
 * POD-33 and ABS-1 state lives in the Web Router (its CH 3 / CH 4 inputs
 * engage them), so these panels read and write it through the router.
 */

import type { GeneratorRouter } from '../host';
import { BitSetPanel } from './bit-set-panel';
import { BitSpitterSetPanel } from './bit-spitter-set-panel';
import { BitSpitterBatchPanel } from './bit-spitter-batch-panel';
import { ArpeggioPanel, type MeterRackFactory } from './arpeggio-panel';
import type { Pod33Config } from '../sources/pod33-generator';
import { registerApiHover, type ApiTarget } from '../../../src/app/api-hover';
import { shownEvery, shownFrames } from '../../../src/modules/visible-loop';
import { renderDotMatrix, dotPaths } from '../../../src/views/xtm/lib/dot-matrix';
import { DM_GREEN, DM_GREEN_OFF, DM_RED, DM_RED_OFF } from '../../../src/views/xtm/lib/dot-name';

const DAEMON = 'http://localhost:8467';

/** CBC / Radio-Canada MXL test containers, reached through the daemon (/api/cbc/*). */
const CBC_SERVICES: [string, string, number][] = [
  ['generator', 'Generator', 9600], ['player', 'File Player', 9602], ['webrtc', 'WebRTC', 9601], ['info', 'MXL Info', 9699],
];

interface CbcStatus {
  online?: boolean;
  running?: boolean;
  services?: Record<string, { label?: string; port?: number; url?: string; up?: boolean }>;
  patterns?: { video?: string[]; audio?: string[] };
  video_pattern?: string;
  audio_pattern?: string;
  level_db?: number;
  resolution?: string;
  framerate?: string;
  flows?: Record<string, string>;
}

/* The POD-33's choices on red dot-matrix screens (user, 2026-12-05: "can we make these dot matrix … maybe one that is
   a level meter … two twos of tones … be creative show movement"): each line is dot art beside a short dot label,
   red, green when picked. While its REF plays, the picked line moves: waves scroll, the level meter sweeps up to its
   level. The art is a 7-dot-high window ART dots wide, the label LBL letters (squeezed in when longer). */
const ART = 10, LBL = 4, DPITCH = 6.2;
type Lit = (x: number, y: number) => boolean;
/** A sine across the art (period ART dots × `per`), `cyc` cycles, in rows y0…y1 (flip: upside down). */
const sineRows = (cyc: number, y0: number, y1: number, flip = false): Lit => {
  const mid = (y0 + y1) / 2, a = (y1 - y0) / 2;
  return (x, y) => Math.round(mid - (flip ? -1 : 1) * a * Math.sin((x / ART) * cyc * 2 * Math.PI)) === y;
};
const flatRow = (row: number): Lit => (_x, y) => y === row;
const any = (...f: Lit[]): Lit => (x, y) => f.some((g) => g(x, y));
/** Dots for a cycle count: 100 Hz one cycle across, 20 kHz five (as fine as 10 dots draw). */
const dcyc = (hz: number) => Math.max(1, Math.min(5, Math.round(1 + Math.log2(hz / 100) * 0.6)));
/** One screen: `lit` dot art (rolling: drawn twice so a scroll of ART dots loops) then the label. */
function podScreen(lit: Lit, label: string, roll: boolean, extra = ''): string {
  const one = (on: string, off: string, cls: string) => {
    // one path per colour (dotPaths), not a circle a dot
    let grid = '', lit1 = '';
    for (let x = 0; x < ART; x++) for (let y = 0; y < 7; y++) {
      grid += `M${x} ${y}h0`;
      if (lit(x, y)) for (const k of roll ? [0, ART] : [0]) lit1 += `M${x + k} ${y}h0`;
    }
    grid = dotPaths({ [off]: grid }, 0.38);
    const run = lit1 ? dotPaths({ [on]: lit1 }, 0.38) : '';
    const tw = LBL * DPITCH - 1.2, w = ART + 0.6 + tw;
    const txt = label.length > LBL
      ? `<svg x="${ART + 0.6}" y="-0.5" width="${tw}" height="7" viewBox="-0.5 -0.5 ${(label.length * DPITCH - 1.2).toFixed(1)} 7" preserveAspectRatio="none" overflow="visible">${renderDotMatrix(label, 0, 0, 1, on, off)}</svg>`
      : renderDotMatrix(label.padStart(LBL), ART + 1.1, 0, 1, on, off);
    return `<svg class="${cls}" viewBox="-0.8 -0.8 ${(w + 1.6).toFixed(1)} 7.6" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${grid}`
      + `<svg x="-0.5" y="-0.5" width="${ART}" height="7" viewBox="-0.5 -0.5 ${ART} 7" overflow="hidden"><g class="${roll ? 'rc-ico-roll' : 'rc-dm-art'}" style="--roll:-${ART}px">${extra ? extra.replace(/\{ON\}/g, on).replace(/\{OFF\}/g, off) : run}</g></svg>${txt}</svg>`;
  };
  return one(DM_RED, DM_RED_OFF, 'dm-r') + one(DM_GREEN, DM_GREEN_OFF, 'dm-g');
}
const freqScreen = (v: string | number, label: string) => {
  const [l, r] = String(v).split('/').map(Number);
  if (!l) return podScreen(flatRow(3), 'OFF', false);
  // two tones: two waves, L over R
  const lit = r ? any(sineRows(dcyc(l), 0, 2), sineRows(dcyc(r), 4, 6)) : sineRows(dcyc(l), 0, 6);
  return podScreen(lit, label.replace(/ ?Hz/, '').replace(/k/g, 'K'), true);
};
/** A level meter: a wedge of dot columns, lit up to the level (0 dBFS all ten, −60 none); OFF a cross. */
const levelScreen = (db: number, label: string) => {
  if (db <= -100) return podScreen((x, y) => { const d = Math.round((x / (ART - 1)) * 6); return d === y || d === 6 - y; }, 'OFF', false);
  const n = Math.max(1, Math.round((ART * (db + 60)) / 60));
  let cols = '';
  for (let x = 0; x < n; x++) {
    let dots = '';
    for (let y = 6 - Math.round((x * 6) / (ART - 1)); y < 7; y++) dots += `M${x} ${y}h0`;
    cols += `<g class="rc-lv-c" style="--i:${x}">${dotPaths({ '{ON}': dots }, 0.38)}</g>`;
  }
  return podScreen(() => false, label.split(' ')[0], false, cols);
};
/** L on the top rows, R below: a wave where the channel sounds, a flat line where it doesn't, R upside down for Ø. */
const chScreen = (mode: string) => podScreen(any(
  mode === 'right' ? flatRow(1) : sineRows(2, 0, 2),
  mode === 'left' ? flatRow(5) : sineRows(2, 4, 6, mode === 'invert'),
), ({ stereo: 'ST', left: 'L', right: 'R', invert: 'INV' } as Record<string, string>)[mode] ?? mode, true);
const dmBtn = (art: string, label: string) => `<span class="dm-name" style="--dm-cols:6"><span class="dm-sr">${label}</span>${art}</span>`;

export class GeneratorsView {
  private unsubscribe?: () => void;
  private bitSet: BitSetPanel;
  /** The host's micro POD-22 bars (the spitters' meters). */
  private meters?: MeterRackFactory;
  private bitSet8 = new BitSpitterSetPanel();
  private batch = new BitSpitterBatchPanel();
  private arp = new ArpeggioPanel();
  private cbc: CbcStatus = {};
  private stopCbc: () => void = () => {};
  private cbcBusy = false;

  /** Where the CBC panel lives: the host's MXL tab when given, else this view. */
  private cbcRoot: HTMLElement;
  /** Where the POD-33 lives: the host's Ref Tones tab when given, else this view. */
  private podRoot: HTMLElement;

  constructor(private container: HTMLElement, private router: GeneratorRouter, private cbcHost?: HTMLElement | null, meters?: MeterRackFactory, private podHost?: HTMLElement | null, private arpHost?: HTMLElement | null,
    private podMeter?: (host: HTMLElement, n: number) => () => void) {
    this.bitSet = new BitSetPanel(router);
    this.arp.meters = meters;
    this.meters = meters;
    this.cbcRoot = container;
    this.podRoot = container;
    // the module sells itself: one resolver for the tab, each panel answers for its own keys
    registerApiHover((el) => this.apiOf(el));
  }

  /** What a generator control is on the Audio Tap, for the card a resting pointer opens (XTM src/app/api-hover.ts). */
  private apiOf(el: Element): ApiTarget | null {
    return this.podApi(el) ?? this.cbcApi(el) ?? this.bitSet.apiOf(el) ?? this.bitSet8.apiOf(el) ?? this.batch.apiOf(el) ?? this.arp.apiOf(el);
  }

  /** A POD-33 REF key: the TAP plays one output at a time (POST /api/test_tone, as the Web Router's toneBody builds it). */
  private podApi(el: Element): ApiTarget | null {
    const h = el as HTMLElement, d = h.dataset;
    if (h.tagName !== 'BUTTON' || (d.podOut === undefined && d.podPower === undefined) || !this.podRoot.contains(h)) return null;
    const r = this.router, n = +(d.podPower ?? d.podOut!), on = this.refOn(n);
    const o: Pod33Config = { ...r.pod33Config, ...(r.pod33Outputs?.[n] ?? {}) };
    const tone = (c: Pod33Config, restart: boolean) => ({ freq: c.freq, freq_r: c.freqR ?? null, level_db: c.levelDb, channel: c.channelMode,
      beep_hz: c.beep ?? 0, beep_left: !!c.beepLeft, pps: c.pps ?? 0, restart });
    const module = `POD-33 Reference Tone · REF ${n + 1}`;
    const does = 'Four reference tones to line up to the loudness standards; one plays at a time, on the Audio Tap (wbs-flow-ref-tone)';
    if (d.podPower !== undefined) {
      return { module, does, control: `REF ${n + 1}`, value: on ? 'playing' : 'off', range: 'on | off (restart: true plays it, false stops)', method: 'POST', path: '/api/test_tone',
        body: tone(o, !on), read: '/api/test_tone → active' };
    }
    let control: string, value: string, range: string, field: string, patch: Partial<Pod33Config>;
    if (d.podFreq !== undefined) {
      const [fl, fr] = d.podFreq.split('/').map(Number);
      [control, field, patch] = ['FREQUENCY', 'freq, freq_r', { freq: fl, freqR: fr ?? null }];
      value = !o.freq ? 'silence' : o.freqR ? `${o.freq} / ${o.freqR} Hz` : `${o.freq} Hz`;
      range = '100 | 400 | 1000 Hz · splits L/R 100/400, 1000/4000, 10000/20000 · 0 = silence';
    } else if (d.podLvl !== undefined) {
      [control, field, patch] = ['LEVEL', 'level_db', { levelDb: +d.podLvl }];
      value = o.levelDb <= -100 ? 'off' : `${o.levelDb} dBFS`;
      range = '0 | -12 | -14 | -18 | -20 | -24 | -40 dBFS · -100 = off';
    } else if (d.podCh !== undefined) {
      [control, field, patch] = ['CHANNEL', 'channel', { channelMode: d.podCh as Pod33Config['channelMode'] }];
      [value, range] = [o.channelMode, 'stereo | left | right | invert (right 180°)'];
    } else if (d.podBeep !== undefined) {
      [control, field, patch] = ['BEEP', 'beep_hz', { beep: +d.podBeep, pps: 0 }];
      [value, range] = [o.beep ? `${o.beep} a second` : 'steady', '0 (steady) | 1 | 2 | 3 | 4 beeps a second'];
    } else if (d.podPps !== undefined) {
      [control, field, patch] = ['PPS', 'pps', { pps: o.pps === +d.podPps ? 0 : +d.podPps, beep: 0 }];
      [value, range] = [o.pps ? `${o.pps} PPS` : 'off', '0 | 1 | 2 | 10 pulses a second (10 ms of 400 Hz on the UTC second)'];
    } else if (d.podBeepl !== undefined) {
      [control, field, patch] = ['L ONLY', 'beep_left', { beepLeft: !o.beepLeft }];
      [value, range] = [o.beepLeft ? 'left beeps' : 'both', 'true | false'];
    } else return null;
    const body = tone({ ...o, ...patch }, true);
    const read = `/api/test_tone → ${field}`;
    // a REF not playing: the page keeps it; the body is what POST /api/test_tone sends when it plays (posting it plays it)
    return on ? { module, does, control, value, range, method: 'POST', path: '/api/test_tone', body, read }
      : { module, does, control, value, range, method: 'LOCAL', path: `kept in the page for REF ${n + 1}; REF ${n + 1} on sends it: POST /api/test_tone`, body, read };
  }

  /** The CBC / Radio-Canada MXL test tools (/api/cbc/*). */
  private cbcApi(el: Element): ApiTarget | null {
    const h = el as HTMLElement;
    const ours = h.id === 'btnCbcPipeline' || h.hasAttribute('data-cbc-svc') || h.hasAttribute('data-cbc-lvl') || h.id === 'rcCbcVideoSelect' || h.id === 'rcCbcAudioSelect';
    if (!ours || !this.cbcRoot.contains(h)) return null;
    const st = this.cbc;
    const module = 'CBC / Radio-Canada MXL Test Tools';
    const does = 'The CBC test generator, file player, WebRTC and MXL Info containers, reached through the Audio Tap';
    if (h.id === 'btnCbcPipeline') {
      return { module, does, control: 'PIPELINE', value: st.running ? 'running' : st.online ? 'stopped' : 'generator not reachable', range: 'start | stop',
        method: 'POST', path: `/api/cbc/pipeline/${st.running ? 'stop' : 'start'}`, body: {}, read: '/api/cbc/status → running' };
    }
    if (h.dataset.cbcLvl !== undefined) {
      return { module, does, control: 'AUDIO LEVEL', value: typeof st.level_db === 'number' ? `${st.level_db} dBFS` : '—', range: 'dBFS',
        method: 'POST', path: '/api/cbc/audio_level', body: { level_db: parseFloat(h.dataset.cbcLvl) }, read: '/api/cbc/status → level_db' };
    }
    if (h.tagName === 'SELECT') {
      const target = h.id === 'rcCbcVideoSelect' ? 'video' : 'audio';
      return { module, does, control: `${target.toUpperCase()} PATTERN`, value: (target === 'video' ? st.video_pattern : st.audio_pattern) ?? '—',
        range: st.patterns?.[target]?.join(' | '), method: 'POST', path: '/api/cbc/pattern',
        body: { target, pattern: (h as HTMLSelectElement).value || '<name from status.patterns>' }, read: `/api/cbc/status → ${target}_pattern` };
    }
    const k = h.dataset.cbcSvc!, svc = st.services?.[k];
    return { module, does, control: svc?.label ?? k, value: svc?.up ? 'up' : 'down', range: 'up | down (click opens it)', method: 'GET', path: '/api/cbc/status',
      read: `/api/cbc/status → services.${k}.up` };
  }

  /** Every spitter's meter ([data-bs-flow] on top of its module): bars from the host, redrawn every frame
   *  while the tab shows; a module redrawn (the SET's flow size) gets new bars. */
  private spitterMeters(): void {
    const make = this.meters;
    const root = this.container;
    if (!make) { root.querySelectorAll('.bs-meter').forEach((m) => m.remove()); return; }
    const draws = new Map<HTMLElement, () => void>();
    // the hosts looked for again only when the modules were drawn again (a mutation), not every frame
    let stale = true;
    const stretched = new WeakSet<HTMLElement>();
    new MutationObserver(() => { stale = true; }).observe(root, { childList: true, subtree: true });
    // lazy: a frame loop only while the spitters are on screen
    shownFrames(root, () => {
      if (stale) {
        stale = false;
        for (const h of draws.keys()) if (!h.isConnected) draws.delete(h);
        root.querySelectorAll<HTMLElement>('[data-bs-flow]').forEach((h) => {
          if (draws.has(h)) return;
          draws.set(h, make(h, h.dataset.bsFlow!));
        });
      }
      draws.forEach((d, h) => {
        d();
        // the bars fill their slots (the POD-22 draws them at its own aspect): once, when first drawn
        if (stretched.has(h)) return;
        // pairs with their scale (the 5.1 strip's look) keep their aspect: the numbers are not stretched
        if (h.classList.contains('p22m-wide')) { stretched.add(h); return; }
        h.querySelectorAll('svg:not([preserveAspectRatio])').forEach((v) => { v.setAttribute('preserveAspectRatio', 'none'); stretched.add(h); });
      });
    });
  }

  build(): void {
    this.container.innerHTML = this.renderHtml();
    const cbcPanel = this.container.querySelector('.rc-cbc-studio-panel');
    // cbcHost null: the host has no CBC test tools (removed, not polled)
    if (this.cbcHost === null) cbcPanel?.remove();
    else if (this.cbcHost && cbcPanel) {
      this.cbcHost.replaceChildren(cbcPanel);
      this.cbcRoot = this.cbcHost;
    }
    // The POD-33 in its own tab (Ref Tones), in the same rack styling
    const podPanel = this.container.querySelector('.rc-pod33-panel');
    if (this.podHost && podPanel) {
      this.podHost.replaceChildren(podPanel); // the bay is the whole tab
      this.podRoot = this.podHost;
    }
    // A stereo VU on each reference tone, from the host (the router's meter for that tone)
    const vus = [...(this.podRoot.querySelectorAll<HTMLElement>('[data-pod-vu]'))];
    if (this.podMeter && vus.length) {
      const draws = vus.map((h) => this.podMeter!(h, +h.dataset.podVu!));
      shownFrames(this.podRoot, () => draws.forEach((d) => d())); // lazy: only while the POD-33 is on screen
    } else vus.forEach((h) => h.remove());
    // The arpeggio in its own tab, in the same rack styling
    const arpPanel = this.container.querySelector('.rc-arp-panel');
    let arpRoot: HTMLElement = this.container;
    if (this.arpHost && arpPanel) {
      this.arpHost.replaceChildren(arpPanel); // the bay is the whole tab
      arpRoot = this.arpHost;
    }
    this.attachEvents();
    this.bitSet.bind(this.container);
    this.bitSet8.bind(this.container);
    this.batch.bind(this.container);
    this.spitterMeters();
    this.arp.bind(arpRoot);
    if (this.cbcHost !== null) this.startCbcPolling();
    this.unsubscribe?.();
    this.unsubscribe = this.router.onChange(() => this.refresh());
    this.refresh();
  }

  private renderHtml(): string {
    const r = this.router;
    return `
      <div class="routing-console-rack">
        <div class="routing-aux-panels">
        <!-- POD-33 REFERENCE TONE GENERATOR -->
        <div class="rc-pod33-panel wbs-bay" aria-label="POD-33 reference tones">
          <!-- Only modules (the global WBS module kit): four narrow M451-style REF modules, the meter on top,
               the REF name the power key (lit = POD-33 on), then latching keys -->
          ${[0, 1, 2, 3].map((n) => `
              <section class="wbs-mod rc-pod-out" data-pod-row="${n}">
                <div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span>POD-33</span></div><div class="wbs-mod-does">REFERENCE TONE</div>
                <button type="button" class="rc-pod-out-name" data-pod-power="${n}" title="REF ${n + 1} on / off">REF ${n + 1}</button>
                <div class="wbs-quads rc-quads">
                <div class="wbs-mod-grp" data-title="FREQUENCY"><div class="wbs-sels wbs-sels-dm rc-pod-dm" role="group" aria-label="REF ${n + 1} frequency">${([[100, '100 Hz'], [400, '400 Hz'], [1000, '1 kHz'], ['100/400', '100/400'], ['1000/4000', '1k/4k'], ['10000/20000', '10k/20k'], [0, 'Silence']] as const)
                  .map(([v, l]) => `<button type="button" class="wbs-sel" data-pod-out="${n}" data-pod-freq="${v}" title="${String(v).includes('/') ? `Split: left ${l.split('/')[0]}, right ${l.split('/')[1]}` : l}">${dmBtn(freqScreen(v, l), l)}</button>`).join('')}</div></div>
                <div class="wbs-mod-grp" data-title="LEVEL dBFS"><div class="wbs-sels wbs-sels-dm rc-pod-dm" role="group" aria-label="REF ${n + 1} level">${([[0, '0'], [-12, '-12'], [-14, '-14'], [-18, '-18 EBU'], [-20, '-20 SMPTE'], [-24, '-24'], [-40, '-40'], [-100, 'Off']] as const)
                  .map(([v, l]) => `<button type="button" class="wbs-sel" data-pod-out="${n}" data-pod-lvl="${v}" title="${v <= -100 ? 'Off' : `${l} dBFS`}">${dmBtn(levelScreen(v, l), l)}</button>`).join('')}</div></div>
                <div class="wbs-mod-grp" data-title="CHANNEL"><div class="wbs-sels wbs-sels-dm rc-pod-dm" role="group" aria-label="REF ${n + 1} channel">${([['stereo', 'Stereo'], ['left', 'Left'], ['right', 'Right'], ['invert', 'Ø 180°']] as const)
                  .map(([v, l]) => `<button type="button" class="wbs-sel" data-pod-out="${n}" data-pod-ch="${v}" title="${v === 'invert' ? 'Phase invert 180° on the right channel' : l}">${dmBtn(chScreen(v), l)}</button>`).join('')}</div></div>
                <div class="wbs-mod-grp" data-title="BEEP"><div class="wbs-toggles" role="group" aria-label="REF ${n + 1} beep">
                  <button type="button" class="wbs-toggle" data-pod-out="${n}" data-pod-beep="0" title="Steady tone (up: no beeping)"><span>STEADY</span></button>
                  <button type="button" class="wbs-toggle" data-pod-out="${n}" data-pod-beepl="1" title="Beep the left channel only (stereo ident)"><span>L ONLY</span></button></div>
                  <div class="wbs-keys rc-beep-gang" style="--wbs-keys:4" role="radiogroup" aria-label="REF ${n + 1} beeps per second">${[1, 2, 3, 4].map((v) =>
                    `<button type="button" class="wbs-key" data-pod-out="${n}" data-pod-beep="${v}" title="A beep every 1/${v} s, on the UTC second">${v}</button>`).join('')}</div>
                  <div class="wbs-keys rc-beep-gang" style="--wbs-keys:3" role="radiogroup" aria-label="REF ${n + 1} pulses per second">${[1, 2, 10].map((v) =>
                    `<button type="button" class="wbs-key" data-pod-out="${n}" data-pod-pps="${v}" title="${v} PPS: a 10 ms 400 Hz square pulse ${v} times a second, on the UTC second">${v} PPS</button>`).join('')}</div></div>
                </div>
              </section>`).join('<i class="wbs-spacer" aria-hidden="true"></i>')}
          <i class="wbs-spacer" aria-hidden="true"></i>
          <!-- the four REF meters on one output module, stacked REF 1 … 4; the REF modules keep only their keys,
               spread over the room the meters left (user, 2026-12-03) -->
          <section class="wbs-mod rc-pod-meters" aria-label="POD-33 output meters">
            <div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span>POD-33</span></div><div class="wbs-mod-does">OUTPUTS</div>
            ${[0, 1, 2, 3].map((n) => `<div class="rc-pod-meter-row" data-pod-row="${n}"><span class="rc-pod-meter-name">REF ${n + 1}</span><div class="wbs-mod-meter rc-pod-vu" data-pod-vu="${n}"></div></div>`).join('')}
          </section>
        </div>
        </div>

        <!-- CBC / RADIO-CANADA MXL TEST GENERATOR & PATTERN STUDIO -->
        <div class="rc-cbc-studio-panel">
          <div class="rc-cbc-header">
            <div class="rc-cbc-title">
              <a href="${DAEMON}/CBC" target="_blank" rel="noopener" title="Every CBC / Radio-Canada test tool on one page (patterns, level, flows, Generator, WebRTC, File Player, MXL Info): the TAP's /CBC, driven by /api/cbc"><strong>CBC / RADIO-CANADA MXL TEST TOOLS ↗</strong></a>
            </div>
            <div class="rc-cbc-svcs" id="rcCbcSvcs">
              ${CBC_SERVICES.map(([k, label, port]) => `<a class="rc-cbc-svc" data-cbc-svc="${k}" href="http://localhost:${port}" target="_blank" rel="noopener" title="${label} (:${port})"><span class="rc-led-dot"></span>${label}</a>`).join('')}
              <button type="button" class="rc-power-btn" id="btnCbcPipeline" title="Start / stop the CBC test generator pipeline">○ START</button>
            </div>
          </div>

        </div>
        <div class="wbs-bay rc-spitters-bay">${this.bitSet.html()}<i class="wbs-spacer" aria-hidden="true"></i>${this.bitSet8.html()}<i class="wbs-spacer" aria-hidden="true"></i>${this.batch.html()}</div>
${this.arp.html()}
        </div>
      </div>
    `;
  }

  private post(path: string, body: unknown): void {
    fetch(`${DAEMON}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => {});
  }

  private attachEvents(): void {
    const r = this.router;
    const roots = [...new Set([this.container, this.cbcRoot, this.podRoot])];

    const onClick = (root: HTMLElement) => (e: Event) => {
      const t = (e.target as HTMLElement).closest('button');
      if (!t || !root.contains(t)) return;
      const d = t.dataset;
      if (t.id === 'btnTogglePod33') return r.setPod33(!r.pod33Engaged);
      if (d.podPower !== undefined) return this.toggleRef(+d.podPower);
      if (t.id === 'btnCbcPipeline') return this.toggleCbcPipeline();
      if (d.podRef !== undefined) return r.setPod33Config({ refClock: d.podRef as any });
      const out = d.podOut !== undefined ? +d.podOut : r.pod33Out ?? 0;
      const setOut = (patch: any) => (r.setPod33Output ? r.setPod33Output(out, patch) : r.setPod33Config(patch));
      if (d.podFreq !== undefined) {
        const [fl, fr] = d.podFreq.split('/').map(Number);
        return setOut({ freq: fl, freqR: fr ?? null });
      }
      if (d.podLvl !== undefined) return setOut({ levelDb: +d.podLvl });
      if (d.podCh !== undefined) return setOut({ channelMode: d.podCh });
      if (d.podBeep !== undefined) return setOut({ beep: +d.podBeep, pps: 0 });
      if (d.podPps !== undefined) return setOut({ pps: (r.pod33Outputs?.[out] as any)?.pps === +d.podPps ? 0 : +d.podPps, beep: 0 });
      if (d.podBeepl !== undefined) return setOut({ beepLeft: !(r.pod33Outputs?.[out] as any)?.beepLeft });
      if (d.cbcLvl !== undefined) {
        const lvl = parseFloat(d.cbcLvl);
        this.cbcRoot.querySelectorAll('[data-cbc-lvl]').forEach((b) => b.classList.toggle('active', b === t));
        this.post('/api/cbc/audio_level', { level_db: lvl });
      }
    };
    roots.forEach((root) => root.addEventListener('click', onClick(root)));

    const onPattern = (target: 'video' | 'audio') => (e: Event) =>
      this.post('/api/cbc/pattern', { target, pattern: (e.target as HTMLSelectElement).value });
    this.cbcRoot.querySelector('#rcCbcVideoSelect')?.addEventListener('change', onPattern('video'));
    this.cbcRoot.querySelector('#rcCbcAudioSelect')?.addEventListener('change', onPattern('audio'));
  }

  /* ---------------- CBC / Radio-Canada MXL test generators ---------------- */

  /** Poll /api/cbc/status every 2.5 s while the CBC panel is on screen. */
  private startCbcPolling(): void {
    this.stopCbc();
    this.stopCbc = shownEvery(this.cbcRoot, 2500, () => this.pollCbc()); // lazy: only while on screen
  }

  private async pollCbc(): Promise<void> {
    try {
      const res = await fetch(`${DAEMON}/api/cbc/status`, { cache: 'no-store' });
      this.cbc = res.ok ? await res.json() : {};
    } catch {
      this.cbc = {}; // daemon not running
    }
    this.paintCbc();
  }

  private async toggleCbcPipeline(): Promise<void> {
    if (this.cbcBusy) return;
    this.cbcBusy = true;
    this.paintCbc();
    try {
      await fetch(`${DAEMON}/api/cbc/pipeline/${this.cbc.running ? 'stop' : 'start'}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
      });
    } catch { /* daemon offline: paint shows it */ }
    this.cbcBusy = false;
    await this.pollCbc();
  }

  private paintCbc(): void {
    const root = this.cbcRoot, st = this.cbc;
    const daemon = st.online !== undefined;
    CBC_SERVICES.forEach(([k, label, port]) => {
      const a = root.querySelector<HTMLAnchorElement>(`[data-cbc-svc="${k}"]`);
      if (!a) return;
      const svc = st.services?.[k];
      const up = svc ? !!svc.up : k === 'generator' && !!st.online;
      a.classList.toggle('up', up);
      a.querySelector('.rc-led-dot')?.classList.toggle('lit-green', up);
      if (svc?.url) a.href = svc.url;
      a.title = `${svc?.label ?? label} (:${svc?.port ?? port}) — ${!daemon ? 'daemon offline' : up ? 'up' : 'down'}`;
    });
    const btn = root.querySelector<HTMLButtonElement>('#btnCbcPipeline');
    if (btn) {
      btn.disabled = !st.online || this.cbcBusy;
      btn.classList.toggle('active', !!st.running);
      btn.textContent = this.cbcBusy ? '… WAIT' : st.running ? '● RUNNING' : '○ START';
      btn.title = !daemon ? 'Daemon offline (localhost:8467)' : !st.online ? 'Generator container (:9600) not reachable'
        : st.running ? 'Stop the CBC test generator pipeline' : 'Start the CBC test generator pipeline';
    }
    const fill = (id: string, list: string[] | undefined, cur: string | undefined) => {
      const sel = root.querySelector<HTMLSelectElement>(`#${id}`);
      if (!sel || !list?.length || document.activeElement === sel) return;
      const key = list.join('|');
      if (sel.dataset.key !== key) {
        sel.innerHTML = list.map((p) => `<option value="${p.replace(/"/g, '&quot;')}">${p}</option>`).join('');
        sel.dataset.key = key;
      }
      if (cur && list.includes(cur)) sel.value = cur;
    };
    fill('rcCbcVideoSelect', st.patterns?.video, st.video_pattern);
    fill('rcCbcAudioSelect', st.patterns?.audio, st.audio_pattern);
    const flows = st.flows ?? {};
    const short = (u?: string) => (u ? u.slice(0, 8) + '…' : '');
    const vid = root.querySelector('#rcCbcVideoFlow');
    if (vid) {
      vid.textContent = flows.video ? `${short(flows.video)} · ${st.resolution ?? ''} @ ${st.framerate ?? ''}` : '';
      (vid as HTMLElement).title = flows.video ?? '';
    }
    const aud = root.querySelector('#rcCbcAudioFlow');
    if (aud) {
      const ids = ['audio1', 'audio2'].filter((k) => flows[k]);
      aud.textContent = ids.map((k) => short(flows[k])).join(' · ');
      (aud as HTMLElement).title = ids.map((k) => `${k}: ${flows[k]}`).join('\n');
    }
    if (typeof st.level_db === 'number') {
      root.querySelectorAll('[data-cbc-lvl]').forEach((b) =>
        b.classList.toggle('active', Math.abs(+b.getAttribute('data-cbc-lvl')! - st.level_db!) < 0.05));
    }
  }

  /** Mirror router generator state onto buttons and LEDs. */
  /** REF n is on: the POD-33 runs and it is sending that output (one output plays at a time). */
  private refOn(n: number): boolean {
    return !!this.router.pod33Engaged && (this.router.pod33Out ?? 0) === n;
  }

  /**
   * REF n's own key (user, 2026-12-03: "REF 1 turns on 2 3 4", "turning on 2 turns on 1"): it plays that
   * output, and only its key lights; pressed again while it plays, the POD-33 stops.
   */
  private toggleRef(n: number): void {
    const r = this.router;
    if (this.refOn(n)) return r.setPod33(false);
    if (r.playPod33Output) return r.playPod33Output(n);
    r.setPod33(true); // an older host without per-output play: the POD-33 as one unit
  }

  private refresh(): void {
    const root = this.podRoot;
    const r = this.router;
    const pc = r.pod33Config;

    const pod = root.querySelector('#btnTogglePod33');
    if (pod) {
      pod.classList.toggle('active', r.pod33Engaged);
      pod.textContent = r.pod33Engaged ? '● POD-33 ACTIVE' : '○ ACTIVATE POD-33';
    }
    root.querySelectorAll('[data-pod-power]').forEach((b) => b.classList.toggle('active', this.refOn(+b.getAttribute('data-pod-power')!)));
    const mark = (attr: string, match: (v: string) => boolean) =>
      root.querySelectorAll(`[${attr}]`).forEach((b) => b.classList.toggle('active', match(b.getAttribute(attr)!)));
    mark('data-pod-ref', (v) => v === pc.refClock);
    // Each reference tone's own buttons light from its own settings
    const outOf = (b: Element) => r.pod33Outputs?.[+(b.getAttribute('data-pod-out') ?? r.pod33Out ?? 0)] ?? pc;
    const markOut = (attr: string, match: (v: string, o: { freq: number; levelDb: number; channelMode: string }) => boolean) =>
      root.querySelectorAll(`[${attr}]`).forEach((b) => b.classList.toggle('active', match(b.getAttribute(attr)!, outOf(b))));
    markOut('data-pod-freq', (v, o) => {
      const [fl, fr] = v.split('/').map(Number);
      return fl === o.freq && (fr ?? null) === ((o as any).freqR ?? null);
    });
    markOut('data-pod-lvl', (v, o) => +v === o.levelDb);
    markOut('data-pod-ch', (v, o) => v === o.channelMode);
    markOut('data-pod-beep', (v, o) => +v === ((o as any).beep ?? 0) && !(o as any).pps);
    markOut('data-pod-pps', (v, o) => +v === ((o as any).pps ?? 0));
    markOut('data-pod-beepl', (_v, o) => !!(o as any).beepLeft);
    root.querySelectorAll('[data-pod-row]').forEach((row) =>
      row.classList.toggle('playing', this.refOn(+row.getAttribute('data-pod-row')!)));
    // A REF whose LEVEL is Off greys out the rest of its controls; the LEVEL keys stay lit to turn it back on
    root.querySelectorAll('[data-pod-row]').forEach((row) => {
      const o = r.pod33Outputs?.[+row.getAttribute('data-pod-row')!] ?? pc;
      const off = o.levelDb <= -100;
      row.querySelectorAll('.wbs-mod-grp').forEach((g) => g.classList.toggle('wbs-dim', off && !g.querySelector('[data-pod-lvl]')));
    });
    root.querySelectorAll('[data-pod-ref] .rc-led-dot').forEach((dot) =>
      dot.classList.toggle('lit-green', dot.parentElement?.getAttribute('data-pod-ref') === pc.refClock));
    this.bitSet.paint(this.container);
    this.bitSet8.paint(this.container);
    this.batch.paint(this.container);
    this.arp.paint();
  }
}
