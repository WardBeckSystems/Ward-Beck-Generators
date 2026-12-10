/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (1@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * ABS-1 Bit Spitter arpeggio: an 8-channel song on its own flow (wbs-flow-bit-spitter-arp)
 * and AES67 transmitter (.22). Ten modules (user, 2026-12-07: "one instrument selector and piano
 * roll per channel"): a module per channel — its voice, its LEVEL, and its own roll 4 octaves wide
 * and 4 bars (64 sixteenths) long, the keyboard across the top and the notes falling from it
 * (user: "flip this vertically so the notes fall from the piano"), a key lighting as its note
 * plays; its voice (tone or drum, LEVEL, a drum's TUNE / DECAY) behind its bottom screw — then the eight meters, then ARP (transport, tempo, note length, NEW / CLEAR). A click
 * on a roll adds a note of the chosen length, a click on a note takes it away. NEW writes a new
 * 8-channel song (bass, arpeggios, pad, melody, then a kit: kick, snare, closed and open hi-hat).
 *
 * A track is a tone (sine, triangle, saw, square, pluck) or a drum (kick, snare, closed hat,
 * open hat; a closed hat chokes the open one). A drum's notes are hits: its roll is one lane of
 * steps, and its module shows a TUNE and a DECAY under its LEVEL.
 *
 * The TAP plays it (Generators/rust/src/arpeggio.rs); this panel talks to the TAP at
 * /api/arpeggio and /api/aes67. With the TAP off it only says so.
 */

import type { ApiTarget } from '../../../src/app/api-hover';
import { shownEvery, shownFrames } from '../../../src/modules/visible-loop';

const TAP = 'http://localhost:8467';
const TX_ID = 'wbs-flow-bit-spitter-arp';
const STEPS = 64;
const PITCHES = 48;
/** The roll's canvas: a column per pitch, a row per sixteenth, the keyboard on top. */
const COL_W = 4;
const ROW_H = 5;
const KEYS_H = 26;
/** A colour per track: the same in the strip, the roll and the ghosts. */
const HUES = [0, 30, 55, 140, 180, 215, 265, 310];
const LENS: [number, string][] = [[1, '1/16'], [2, '1/8'], [4, '1/4'], [8, '1/2'], [16, '1 bar']];
const LEVELS: [number | null, string][] = [[0, '0'], [-6, '-6'], [-12, '-12'], [-20, '-20'], [null, 'OFF']];
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const TRACKS = 8;

/** The voices a track can be: the TAP's wave name, the words on its scribble strip, its icon (24 x 10). */
const TONES: [string, string, string][] = [
  ['sine', 'Sine', 'M0 5Q3-1 6 5T12 5T18 5T24 5'],
  ['triangle', 'Triangle', 'M0 5L3 1L9 9L15 1L21 9L24 5'],
  ['saw', 'Saw', 'M0 9L8 1V9L16 1V9L24 1'],
  ['square', 'Square', 'M0 9V1H6V9H12V1H18V9H24'],
  ['pluck', 'Pluck', 'M0 5L2 0L4 10L6 1L8 9L10 2.5L12 7.5L14 4L16 6L18 4.8L24 5'],
];
const DRUMS: [string, string, string][] = [
  ['kick', 'Kick', 'M0 5Q3-4 7 5Q11 14 15 5Q18 0 21 5L24 5'],
  ['snare', 'Snare', 'M0 5L1 1L2 9L3 2L4 8L5 1L6 9L7 3L8 7L9 2L10 8L11 4L12 6L13 3.5L14 6.5L15 4.5L16 5.5L24 5'],
  ['hat_closed', 'Closed hat', 'M0 5L1 1L2 9L3 3L4 7L5 4.5L6 5.5L7 5L24 5'],
  ['hat_open', 'Open hat', 'M0 5L1 1L2 9L3 2L4 8L5 2L6 8L7 3L8 7L9 3L10 7L11 3.5L12 6.5L13 3.5L14 6.5L15 4L16 6L17 4L18 6L19 4.5L20 5.5L22 5L24 5'],
];
const isDrum = (w: string) => DRUMS.some(([k]) => k === w);
/** A drum's TUNE and DECAY keys: [value, cap]. Hats tune in kHz (the high-pass). */
const DRUM_KEYS: Record<string, { tune: [number, string][]; decay: [number, string][] }> = {
  kick: { tune: [[40, '40'], [50, '50'], [60, '60'], [80, '80']], decay: [[150, '150'], [300, '300'], [500, '500'], [800, '800']] },
  snare: { tune: [[140, '140'], [180, '180'], [240, '240'], [320, '320']], decay: [[100, '100'], [180, '180'], [280, '280'], [400, '400']] },
  hat_closed: { tune: [[6000, '6k'], [8000, '8k'], [10000, '10k'], [12000, '12k']], decay: [[30, '30'], [60, '60'], [100, '100'], [160, '160']] },
  hat_open: { tune: [[6000, '6k'], [8000, '8k'], [10000, '10k'], [12000, '12k']], decay: [[250, '250'], [450, '450'], [700, '700'], [1000, '1000']] },
};
const ROW_KEYS = 4;

interface Track { name: string; wave: string; level_db: number | null; tune_hz?: number; decay_ms?: number; notes: [number, number, number, number][] }
interface Song { active: boolean; running: boolean; bpm: number; base_midi: number; seed: number; step: number; tracks: Track[]; waves: string[] }

/** The host draws a flow's 8-channel meters into `host`; the returned function redraws them. */
export type MeterRackFactory = (host: HTMLElement, flowId: string) => () => void;

export class ArpeggioPanel {
  /** The XTM's AMS-8 style meters (micro POD-22 rack), when the host offers them. */
  meters?: MeterRackFactory;
  private drawMeters?: () => void;
  private boundTo?: HTMLElement;
  private song: Song | null = null;
  private tx = false;
  private tap: boolean | null = null;
  private sel = 0;
  private len = 2;
  private stops: Array<() => void> = [];
  /** The playhead: the TAP's step at a moment, then counted on here. */
  private head = { step: 0, at: 0 };

  html(): string {
    const top = (right = '') => `<div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span>${right}</span></div>`;
    // the label is the key (no icons on the caps): short names, the full one as its title
    const CAP: Record<string, string> = { sine: 'SIN', triangle: 'TRI', saw: 'SAW', square: 'SQR', pluck: 'PLK', kick: 'KICK', snare: 'SNR', hat_closed: 'CH', hat_open: 'OH' };
    const keys = (list: [string, string, string][]) => list.map(([w, l]) =>
      `<button type="button" class="wbs-key rc-arp-voice" data-arp-wave="${w}" title="${l}">${CAP[w]}</button>`).join('');
    const channel = (i: number) => `
        <section class="wbs-mod rc-arp-ch-mod" data-arp-trk="${i}" style="--arp-hue:${HUES[i]}">
          ${top()}
          <div class="rc-arp-name"><b>${i + 1}</b><span></span></div>
          <div class="rc-arp-set" role="group" aria-label="CH ${i + 1} voice">
          <div class="wbs-mod-grp" data-title="TONE"><div class="wbs-keys" style="--wbs-keys:${TONES.length}" role="group" aria-label="Tone">${keys(TONES)}</div></div>
          <div class="wbs-mod-grp" data-title="DRUM"><div class="wbs-keys" style="--wbs-keys:${DRUMS.length}" role="group" aria-label="Drum">${keys(DRUMS)}</div></div>
          <div class="wbs-mod-grp" data-title="LEVEL dBFS"><div class="wbs-keys" style="--wbs-keys:5">${LEVELS.map(([v, l]) =>
            `<button type="button" class="wbs-key" data-arp-level="${v === null ? 'off' : v}">${l}</button>`).join('')}</div></div>
          <div class="wbs-mod-grp rc-arp-tune" data-title="TUNE Hz"><div class="wbs-keys" style="--wbs-keys:${ROW_KEYS}"></div></div>
          <div class="wbs-mod-grp rc-arp-decay" data-title="DECAY ms"><div class="wbs-keys" style="--wbs-keys:${ROW_KEYS}"></div></div>
          </div>
          <button type="button" class="rc-arp-screw" data-arp-screw aria-expanded="false" title="CH ${i + 1} voice: tone or drum, level, tune, decay"></button>
          <canvas class="rc-arp-roll" data-arp-roll="${i}" width="${PITCHES * COL_W}" height="${KEYS_H + STEPS * ROW_H}" aria-label="CH ${i + 1} roll: click to add or remove a note"></canvas>
          <div class="wbs-mod-does">CH ${i + 1}</div>
        </section>`;
    return `
      <div class="rc-arp-panel wbs-bay">
        <!-- Only modules (XTM docs/MODULE-CONTRACT.md): a module per channel (voice, level, its roll), the meters, ARP -->
        ${Array.from({ length: TRACKS }, (_, i) => channel(i)).join('')}
        <section class="wbs-mod rc-arp-tracks-mod">
          ${top()}<div class="wbs-mod-does">TRACKS</div>
          <div class="rc-arp-tracks">${Array.from({ length: TRACKS }, (_, i) => `<div class="rc-arp-vu" data-meter-ch="${i}" title="CH ${i + 1} level"></div>`).join('')}</div>
        </section>
        <section class="wbs-mod">
          ${top()}<div class="wbs-mod-does">ARP</div>
          <div class="wbs-mod-grp"><div class="wbs-keys" style="--wbs-keys:2">
            <button type="button" class="wbs-key" data-arp="play" title="The song plays">PLAY</button>
            <button type="button" class="wbs-key" data-arp="tx" title="AES67 .22 · 8 ch L24 48k on the network">TX</button></div></div>
          <div class="wbs-mod-grp" data-title="TEMPO"><div class="wbs-keys">
            <button type="button" class="wbs-key" data-arp="slower" title="Slower">−</button><span class="wbs-mod-label rc-arp-bpm" id="arpBpm">—</span><button type="button" class="wbs-key" data-arp="faster" title="Faster">+</button></div></div>
          <div class="wbs-mod-grp rc-arp-len" data-title="NOTE"><div class="wbs-keys" role="group" aria-label="Note length">${LENS.map(([v, l]) => `<button type="button" class="wbs-key" data-arp-len="${v}">${l}</button>`).join('')}</div></div>
          <div class="wbs-mod-grp" data-title="SONG"><div class="wbs-keys" style="--wbs-keys:2"><button type="button" class="wbs-key" data-arp="generate" title="Write a new 8-channel song">NEW</button><button type="button" class="wbs-key" data-arp="clear" title="Every track empty">CLEAR</button></div></div>
        </section>
      </div>`;
  }

  bind(root: HTMLElement): void {
    if (this.boundTo === root) return;
    this.boundTo = root;
    const panel = root.querySelector<HTMLElement>('.rc-arp-panel');
    if (!panel) return;
    panel.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const b = t.closest<HTMLButtonElement>('button');
      if (b) return this.button(b);
      const cv = t.closest<HTMLCanvasElement>('canvas.rc-arp-roll');
      if (cv && this.song) {
        const tk = +cv.dataset.arpRoll!;
        const r = cv.getBoundingClientRect();
        const x = ((e as MouseEvent).clientX - r.left) * (cv.width / r.width);
        const y = ((e as MouseEvent).clientY - r.top) * (cv.height / r.height) - KEYS_H;
        const step = Math.floor(y / ROW_H);
        if (y < 0 || step < 0 || step >= STEPS) return;
        this.sel = tk;
        const tr = this.song.tracks[tk];
        if (!tr) return;
        // A drum: the lane is the track, a hit has no pitch
        if (isDrum(tr.wave)) {
          const i = tr.notes.findIndex((n) => n[0] === step);
          if (i >= 0) tr.notes.splice(i, 1); else tr.notes.push([step, 1, 0, 0.8]);
          this.drawRoll(cv);
          void this.post({ toggle: { track: tk, step } });
          return;
        }
        const pitch = Math.floor(x / COL_W);
        if (pitch < 0 || pitch >= PITCHES) return;
        // Draw it now; the TAP's answer puts it right
        const i = tr.notes.findIndex((n) => n[2] === pitch && (step - n[0] + STEPS) % STEPS < n[1]);
        if (i >= 0) tr.notes.splice(i, 1); else tr.notes.push([step, this.len, pitch, 0.8]);
        this.drawRoll(cv);
        void this.post({ toggle: { track: tk, step, pitch, len: this.len } });
      }
    });
    // The eight meters in their own module (micro POD-22 pairs)
    const mh = panel.querySelector<HTMLElement>('.rc-arp-tracks');
    if (mh && this.meters) this.drawMeters = this.meters(mh, TX_ID);
    else panel.querySelectorAll('.rc-arp-vu').forEach((v) => v.remove());
    // lazy: polled and drawn only while on screen
    this.stops.forEach((stop) => stop());
    void this.refresh();
    this.stops = [
      shownEvery(panel, 1000, () => void this.refresh()),
      shownFrames(panel, () => {
        if (this.song?.running) this.draw();
        this.drawMeters?.();
      }),
    ];
  }

  private async call(path: string, body?: unknown): Promise<any> {
    try {
      const r = await fetch(`${TAP}${path}`, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await r.json();
      this.tap = true;
      return d;
    } catch {
      this.tap = false;
      return null;
    }
  }

  private take(d: any): void {
    if (!d || !Array.isArray(d.tracks)) return;
    this.song = d as Song;
    this.head = { step: d.step ?? 0, at: performance.now() };
  }

  private takeTx(d: any): void {
    const t = (d?.transmitters ?? []).find((x: any) => x.flow_id === TX_ID);
    if (t) this.tx = !!t.running;
  }

  private async refresh(): Promise<void> {
    const [s, tx] = await Promise.all([this.call('/api/arpeggio'), this.call('/api/aes67')]);
    this.take(s);
    this.takeTx(tx);
    this.paint();
  }

  private async post(body: unknown): Promise<void> {
    const d = await this.call('/api/arpeggio', body);
    if (d?.error) { this.status(d.error); return; }
    this.take(d);
    this.paint();
  }

  private status(msg: string): void {
    const el = this.boundTo?.querySelector<HTMLElement>('#arpStatus');
    if (el) el.textContent = msg;
  }

  private button(b: HTMLButtonElement): void {
    const d = b.dataset, s = this.song;
    // behind the bottom screw (user, 2026-12-07: "this should all be behind the bottom screw"): the channel's voice
    if (d.arpScrew !== undefined) {
      const m = b.closest<HTMLElement>('.rc-arp-ch-mod')!;
      const open = m.classList.toggle('rc-arp-open');
      b.setAttribute('aria-expanded', String(open));
      return;
    }
    if (d.arpLen) { this.len = +d.arpLen; return this.paint(); }
    const trk = b.closest<HTMLElement>('[data-arp-trk]');
    if (trk) this.sel = +trk.dataset.arpTrk!;
    if (!s) return;
    if (d.arpWave) return void this.post({ tracks: this.only({ wave: d.arpWave }) });
    if (d.arpLevel !== undefined) return void this.post({ tracks: this.only({ level_db: d.arpLevel === 'off' ? null : +d.arpLevel }) });
    if (d.arpTune) return void this.post({ tracks: this.only({ tune_hz: +d.arpTune }) });
    if (d.arpDecay) return void this.post({ tracks: this.only({ decay_ms: +d.arpDecay }) });
    switch (d.arp) {
      case 'play': return void this.post({ active: !s.active });
      case 'tx': {
        const on = !this.tx;
        // Transmitting silence helps nobody: TRANSMIT plays the song too
        if (on && !s.active) void this.post({ active: true });
        void this.call('/api/aes67', { flow_id: TX_ID, enabled: on }).then((x) => { this.takeTx(x); this.paint(); });
        return;
      }
      case 'slower': return void this.post({ bpm: Math.max(40, s.bpm - 4) });
      case 'faster': return void this.post({ bpm: Math.min(240, s.bpm + 4) });
      case 'generate': return void this.post({ generate: null });
      case 'clear': return void this.post({ clear: true });
    }
  }

  /** What an arpeggio control is on the Audio Tap, for the card a resting pointer opens (XTM src/app/api-hover.ts). */
  apiOf(el: Element): ApiTarget | null {
    const h = el as HTMLElement;
    if ((h.tagName !== 'BUTTON' && !h.matches('canvas.rc-arp-roll')) || !this.boundTo?.contains(h) || !h.closest('.rc-arp-panel')) return null;
    const trk = h.closest<HTMLElement>('[data-arp-trk]');
    if (trk) this.sel = +trk.dataset.arpTrk!;
    const s = this.song, d = h.dataset, tr = s?.tracks[this.sel];
    const module = 'ABS-1 Bit Spitter Arpeggio';
    const does = `An 8-channel song on its own flow (${TX_ID}) and AES67 transmitter (.22); the Audio Tap plays it`;
    const post = (control: string, value: string, range: string, body: Record<string, unknown>, read: string): ApiTarget =>
      ({ module, does, control, value, range, method: 'POST', path: '/api/arpeggio', body, read: `/api/arpeggio → ${read}` });
    const ch = `CH ${this.sel + 1}`;
    const off = (v: number | null | undefined) => (v === null ? 'OFF' : v === undefined ? '—' : String(v));
    if (h.matches('canvas.rc-arp-roll')) {
      const drum = isDrum(tr?.wave ?? '');
      return post(`ROLL (${ch})`, `${tr?.notes.length ?? 0} notes`, drum ? 'step 0 … 63: a hit on or off' : 'step 0 … 63 · pitch 0 … 47 (from base_midi) · len in sixteenths: a note on or off',
        { toggle: drum ? { track: this.sel, step: 0 } : { track: this.sel, step: 0, pitch: 24, len: this.len } }, `tracks[${this.sel}].notes`);
    }
    if (d.arpLen) {
      return { module, does, control: 'NOTE', value: LENS.find(([v]) => v === this.len)?.[1] ?? String(this.len), range: LENS.map(([, l]) => l).join(' | '),
        method: 'LOCAL', path: 'the length a click on the roll writes: toggle.len in POST /api/arpeggio' };
    }
    if (d.arpWave) return post(`${ch} VOICE`, tr?.wave ?? '—', [...TONES, ...DRUMS].map(([w]) => w).join(' | '), { tracks: this.only({ wave: d.arpWave }) }, `tracks[${this.sel}].wave`);
    if (d.arpLevel !== undefined) {
      return post(`${ch} LEVEL`, `${off(tr?.level_db)} dBFS`, LEVELS.map(([, l]) => l).join(' | ') + ' dBFS (OFF: null)',
        { tracks: this.only({ level_db: d.arpLevel === 'off' ? null : +d.arpLevel }) }, `tracks[${this.sel}].level_db`);
    }
    if (d.arpTune) {
      const k = DRUM_KEYS[tr?.wave ?? '']?.tune;
      return post(`${ch} TUNE`, `${tr?.tune_hz ?? '—'} Hz`, k ? `${k[0][0]} … ${k[k.length - 1][0]} Hz` : 'drums only', { tracks: this.only({ tune_hz: +d.arpTune }) }, `tracks[${this.sel}].tune_hz`);
    }
    if (d.arpDecay) {
      return post(`${ch} DECAY`, `${tr?.decay_ms ?? '—'} ms`, '10 … 2000 ms (to fall 60 dB)', { tracks: this.only({ decay_ms: +d.arpDecay }) }, `tracks[${this.sel}].decay_ms`);
    }
    const bpm = s?.bpm ?? 120;
    switch (d.arp) {
      case 'play': return post('PLAY', s?.active ? 'playing' : 'stopped', 'true | false', { active: !s?.active }, 'active');
      case 'tx': return { module, does, control: 'TX', value: this.tx ? 'on air' : 'off', range: 'true | false (TX on also plays the song)',
        method: 'POST', path: '/api/aes67', body: { flow_id: TX_ID, enabled: !this.tx }, read: `/api/aes67 → transmitters[flow_id = ${TX_ID}].running` };
      case 'slower': return post('TEMPO −', `${Math.round(bpm)} BPM`, '40 … 240 BPM, 4 a press', { bpm: Math.max(40, bpm - 4) }, 'bpm');
      case 'faster': return post('TEMPO +', `${Math.round(bpm)} BPM`, '40 … 240 BPM, 4 a press', { bpm: Math.min(240, bpm + 4) }, 'bpm');
      case 'generate': return post('NEW', s ? `seed ${s.seed}` : '—', 'null: a new song; a number: that seed\'s song', { generate: null }, 'seed');
      case 'clear': return post('CLEAR', s ? `${s.tracks.reduce((n, t) => n + t.notes.length, 0)} notes` : '—', 'every track empty', { clear: true }, 'tracks[].notes');
    }
    return null;
  }

  /** A tracks list changing only the selected track. */
  private only(change: Partial<Track>): (Partial<Track> | null)[] {
    return Array.from({ length: TRACKS }, (_, i) => (i === this.sel ? change : null));
  }

  paint(): void {
    const root = this.boundTo, panel = root?.querySelector<HTMLElement>('.rc-arp-panel');
    if (!panel) return;
    const s = this.song, up = this.tap === true;
    if (!up || !s) {
      this.status(this.tap === false ? 'The TAP is not running: the arpeggio plays in the TAP.' : '');
      panel.classList.add('rc-arp-off');
      return;
    }
    panel.classList.remove('rc-arp-off');
    this.status('');
    const set = (sel: string, on: boolean, label?: string) => {
      const b = panel.querySelector<HTMLElement>(sel);
      if (!b) return;
      b.classList.toggle('active', on);
      if (label) b.title = `${label} ${on ? 'on' : 'off'}`;
    };
    set('[data-arp="play"]', s.active, 'PLAY');
    set('[data-arp="tx"]', this.tx, 'TRANSMIT');
    panel.querySelector('#arpBpm')!.textContent = `${Math.round(s.bpm)} BPM`;
    panel.querySelectorAll<HTMLElement>('[data-arp-len]').forEach((b) => b.classList.toggle('active', +b.dataset.arpLen! === this.len));
    // Each channel module: its name, voice, level, a drum's TUNE and DECAY (a tone has none: the rows go)
    panel.querySelectorAll<HTMLElement>('.rc-arp-ch-mod').forEach((ctl) => {
      const i = +ctl.dataset.arpTrk!, tr = s.tracks[i];
      if (!tr) return;
      const ckey = JSON.stringify([tr.name, tr.wave, tr.level_db, tr.tune_hz, tr.decay_ms]);
      if (ctl.dataset.key === ckey) return;
      ctl.dataset.key = ckey;
      const v = [...TONES, ...DRUMS].find(([w]) => w === tr.wave);
      ctl.querySelector('.rc-arp-name span')!.textContent = tr.name;
      ctl.classList.toggle('rc-arp-muted', tr.level_db === null);
      ctl.title = `CH ${i + 1} ${tr.name}: ${v?.[1] ?? tr.wave}, ${tr.level_db === null ? 'off' : `${tr.level_db} dBFS`}`;
      ctl.querySelectorAll<HTMLElement>('[data-arp-wave]').forEach((b) => b.classList.toggle('active', b.dataset.arpWave === tr.wave));
      ctl.querySelectorAll<HTMLElement>('[data-arp-level]').forEach((b) => b.classList.toggle('active', b.dataset.arpLevel === (tr.level_db === null ? 'off' : String(tr.level_db))));
      const keys = DRUM_KEYS[tr.wave];
      const hats = tr.wave.startsWith('hat');
      const row = (sel: string, title: string, attr: string, list: [number, string][] | undefined, now: number | undefined, unit: string) => {
        const g = ctl.querySelector<HTMLElement>(sel)!;
        g.dataset.title = title;
        g.hidden = !list;
        g.querySelector('.wbs-keys')!.innerHTML = (list ?? []).map(([val, l]) =>
          `<button type="button" class="wbs-key${val === now ? ' active' : ''}" data-arp-${attr}="${val}" title="${val} ${unit}">${l}</button>`).join('');
      };
      row('.rc-arp-tune', hats ? 'TUNE kHz' : 'TUNE Hz', 'tune', keys?.tune, tr.tune_hz, 'Hz');
      row('.rc-arp-decay', 'DECAY ms', 'decay', keys?.decay, tr.decay_ms, 'ms');
    });
    this.draw();
  }

  /** Every channel's roll. */
  private draw(): void {
    this.boundTo?.querySelectorAll<HTMLCanvasElement>('canvas.rc-arp-roll').forEach((cv) => this.drawRoll(cv));
  }

  /** The playhead's step now (fractional), or null while stopped. */
  private pos(): number | null {
    const s = this.song;
    if (!s?.running) return null;
    const spb = 60 / s.bpm / 4;
    return (this.head.step + (performance.now() - this.head.at) / 1000 / spb) % STEPS;
  }

  /** A channel's roll: the keyboard across the top (a key lit while its note plays), the notes falling from it, a
   *  line every beat and bar, the playhead running down. A drum's roll is one lane: a hit a step. */
  private drawRoll(cv: HTMLCanvasElement): void {
    const s = this.song, t = +cv.dataset.arpRoll!, tr = s?.tracks[t];
    if (!s || !tr) return;
    const g = cv.getContext('2d')!;
    const ink = getComputedStyle(cv).color || '#ddd';
    const W = cv.width, H = cv.height, drum = isDrum(tr.wave);
    const muted = tr.level_db === null;
    const hue = HUES[t];
    const pos = this.pos();
    const now = pos === null ? -1 : Math.floor(pos);
    const sounding = new Set<number>();
    for (const [st, len, p] of tr.notes) if (now >= 0 && (now - st + STEPS) % STEPS < (drum ? 1 : len)) sounding.add(drum ? 0 : p);
    g.clearRect(0, 0, W, H);
    // the columns: a black key's darker
    if (!drum) {
      for (let p = 0; p < PITCHES; p++) {
        const black = NAMES[(s.base_midi + p) % 12].includes('#');
        g.globalAlpha = black ? 0.16 : 0.05;
        g.fillStyle = ink;
        g.fillRect(p * COL_W, KEYS_H, COL_W, H - KEYS_H);
        if (NAMES[(s.base_midi + p) % 12] === 'C') { g.globalAlpha = 0.3; g.fillRect(p * COL_W, KEYS_H, 0.6, H - KEYS_H); }
      }
    } else {
      g.globalAlpha = 0.08;
      g.fillStyle = ink;
      g.fillRect(0, KEYS_H, W, H - KEYS_H);
    }
    // beat and bar lines across
    for (let st = 0; st <= STEPS; st++) {
      g.globalAlpha = st % 16 === 0 ? 0.6 : st % 4 === 0 ? 0.25 : 0.07;
      g.fillStyle = ink;
      g.fillRect(0, KEYS_H + st * ROW_H, W, st % 16 === 0 ? 1.5 : 0.6);
    }
    // the notes
    g.fillStyle = `hsl(${hue} 85% 58%)`;
    for (const [st, len, p, vel] of tr.notes) {
      g.globalAlpha = (muted ? 0.4 : 1) * (drum ? 0.45 + 0.55 * (vel ?? 0.8) : 1);
      const x = drum ? 3 : p * COL_W + 0.5, w = drum ? W - 6 : COL_W - 1;
      const first = drum ? 1 : Math.min(len, STEPS - st);
      g.fillRect(x, KEYS_H + st * ROW_H + 0.5, w, first * ROW_H - 1);
      // a note past the 4th bar wraps to the top
      if (!drum && len > first) g.fillRect(x, KEYS_H + 0.5, w, (len - first) * ROW_H - 1);
    }
    g.globalAlpha = 1;
    // the keyboard on top: white keys, the black ones shorter; a key lights while its note plays
    if (drum) {
      g.fillStyle = sounding.size ? `hsl(${hue} 90% 62%)` : `hsl(${hue} 60% 30%)`;
      g.fillRect(1, 1, W - 2, KEYS_H - 3);
    } else {
      g.fillStyle = '#0b0c0e';
      g.fillRect(0, 0, W, KEYS_H);
      for (let p = 0; p < PITCHES; p++) {
        const black = NAMES[(s.base_midi + p) % 12].includes('#');
        if (black) continue;
        g.fillStyle = sounding.has(p) ? `hsl(${hue} 90% 62%)` : '#eeeae0';
        g.fillRect(p * COL_W - (p > 0 && NAMES[(s.base_midi + p - 1) % 12].includes('#') ? COL_W / 2 : 0) + 0.5, 0,
          COL_W * (1 + (p > 0 && NAMES[(s.base_midi + p - 1) % 12].includes('#') ? 0.5 : 0) + (p < PITCHES - 1 && NAMES[(s.base_midi + p + 1) % 12].includes('#') ? 0.5 : 0)) - 1, KEYS_H - 2);
      }
      for (let p = 0; p < PITCHES; p++) {
        if (!NAMES[(s.base_midi + p) % 12].includes('#')) continue;
        g.fillStyle = sounding.has(p) ? `hsl(${hue} 90% 55%)` : '#16171a';
        g.fillRect(p * COL_W, 0, COL_W, KEYS_H * 0.6);
      }
    }
    // the playhead (glows while the song plays)
    if (pos !== null) {
      g.fillStyle = '#22c55e';
      g.shadowColor = 'rgba(34, 197, 94, 0.8)';
      g.shadowBlur = 6;
      g.fillRect(0, KEYS_H + pos * ROW_H, W, 2);
      g.shadowBlur = 0;
    }
  }
}
