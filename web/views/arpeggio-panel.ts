/*! Copyright (c) 2026 Ward-Beck Systems (Ward-Beck.ca). All rights reserved. */
/**
 * ABS-1 Bit Spitter arpeggio: an 8-channel song on its own flow (wbs-flow-bit-spitter-arp)
 * and AES67 transmitter (.22). A miniature Pro Tools: one track per channel, each a keyboard
 * note roll 4 bars long (64 sixteenths) and 4 octaves high. The selected track's notes are
 * bright, the others ghosted in their colours; a click adds a note of the chosen length, a
 * click on a note takes it away. GENERATE writes a new 8-channel song (bass, arpeggios,
 * pad, melody, then a kit: kick, snare, closed and open hi-hat).
 *
 * A track is a tone (sine, triangle, saw, square, pluck) or a drum (kick, snare, closed hat,
 * open hat; a closed hat chokes the open one). A drum's notes are hits: picking a drum track
 * turns the roll into a drum grid, a lane per drum track. Each drum has a TUNE and a DECAY
 * beside its LEVEL. Every track has its meter right under its name (as in Pro Tools).
 *
 * The TAP plays it (Generators/rust/src/arpeggio.rs); this panel talks to the TAP at
 * /api/arpeggio and /api/aes67. With the TAP off it only says so.
 */

import type { ApiTarget } from '../../../src/app/api-hover';

const TAP = 'http://localhost:8467';
const TX_ID = 'wbs-flow-bit-spitter-arp';
const STEPS = 64;
const PITCHES = 48;
const CELL_W = 12;
const CELL_H = 7;
const KEYS_W = 34;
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
const ICON = (d: string) => `<svg viewBox="0 0 24 10" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>`;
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
  private timer = 0;
  private raf = 0;
  /** The playhead: the TAP's step at a moment, then counted on here. */
  private head = { step: 0, at: 0 };

  html(): string {
    return `
      <div class="rc-arp-panel wbs-bay">
        <!-- Only modules (XTM docs/MODULE-CONTRACT.md): transport, the tracks (a meter under each), the
             selected channel's voice, then the note roll filling the rest of the bay -->
        <section class="wbs-mod">
          <div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span></span></div><div class="wbs-mod-does">ARP</div>
          <div class="wbs-mod-grp"><div class="wbs-keys" style="--wbs-keys:2">
            <button type="button" class="wbs-key" data-arp="play" title="The song plays">PLAY</button>
            <button type="button" class="wbs-key" data-arp="tx" title="AES67 .22 · 8 ch L24 48k on the network">TX</button></div></div>
          <div class="wbs-mod-grp" data-title="TEMPO"><div class="wbs-keys">
            <button type="button" class="wbs-key" data-arp="slower" title="Slower">−</button><span class="wbs-mod-label rc-arp-bpm" id="arpBpm">—</span><button type="button" class="wbs-key" data-arp="faster" title="Faster">+</button></div></div>
          <div class="wbs-mod-grp rc-arp-len" data-title="NOTE"><div class="wbs-keys" role="group" aria-label="Note length">${LENS.map(([v, l]) => `<button type="button" class="wbs-key" data-arp-len="${v}">${l}</button>`).join('')}</div></div>
          <div class="wbs-mod-grp" data-title="SONG"><div class="wbs-keys" style="--wbs-keys:2"><button type="button" class="wbs-key" data-arp="generate" title="Write a new 8-channel song">NEW</button><button type="button" class="wbs-key" data-arp="clear" title="Every track empty">CLEAR</button></div></div>
        </section>
        <section class="wbs-mod rc-arp-tracks-mod">
          <div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span></span></div><div class="wbs-mod-does">TRACKS</div>
          <div class="rc-arp-tracks" role="tablist" aria-label="Tracks">${Array.from({ length: TRACKS }, (_, i) => `
            <div class="rc-arp-trk" style="--arp-hue:${HUES[i]}">
              <button type="button" role="tab" class="wbs-sel rc-arp-tab" data-arp-track="${i}"><i class="rc-arp-ico"></i><b>${i + 1}</b><span></span></button>
              <div class="rc-arp-vu" data-meter-ch="${i}" title="CH ${i + 1} level"></div>
            </div>`).join('')}
          </div>
        </section>
        <section class="wbs-mod rc-arp-ch-mod">
          <div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span></span></div><div class="wbs-mod-does rc-arp-ch">CH 1</div>
          <div class="wbs-mod-grp" data-title="TONE"><div class="wbs-sels" role="group" aria-label="Tone">${TONES.map(([w, l, d]) =>
            `<button type="button" class="wbs-sel" data-arp-wave="${w}" title="${l}">${ICON(d)}<span>${l}</span></button>`).join('')}</div></div>
          <div class="wbs-mod-grp" data-title="DRUM"><div class="wbs-sels" role="group" aria-label="Drum">${DRUMS.map(([w, l, d]) =>
            `<button type="button" class="wbs-sel" data-arp-wave="${w}" title="${l}">${ICON(d)}<span>${l}</span></button>`).join('')}</div></div>
          <div class="wbs-mod-grp" data-title="LEVEL dBFS"><div class="wbs-keys" style="--wbs-keys:5">${LEVELS.map(([v, l]) =>
            `<button type="button" class="wbs-key" data-arp-level="${v === null ? 'off' : v}">${l}</button>`).join('')}</div></div>
          <div class="wbs-mod-grp rc-arp-tune" data-title="TUNE Hz"><div class="wbs-keys" style="--wbs-keys:${ROW_KEYS}"></div></div>
          <div class="wbs-mod-grp rc-arp-decay" data-title="DECAY ms"><div class="wbs-keys" style="--wbs-keys:${ROW_KEYS}"></div></div>
        </section>
        <section class="wbs-mod rc-arp-roll-mod">
          <div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span></span></div><div class="wbs-mod-does">ROLL</div>
          <canvas class="rc-arp-roll" width="${KEYS_W + STEPS * CELL_W}" height="${PITCHES * CELL_H}" aria-label="Note roll: click to add or remove a note"></canvas>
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
        const r = cv.getBoundingClientRect();
        const x = ((e as MouseEvent).clientX - r.left) * (cv.width / r.width) - KEYS_W;
        const y = ((e as MouseEvent).clientY - r.top) * (cv.height / r.height);
        if (x < 0) return;
        const step = Math.floor(x / CELL_W);
        if (step < 0 || step >= STEPS) return;
        // A drum: the grid's lane is the track; a hit has no pitch
        const lanes = this.lanes();
        if (lanes.length) {
          const t = lanes[Math.floor(y / (cv.height / lanes.length))];
          if (t === undefined) return;
          this.sel = t;
          const notes = this.song.tracks[t].notes;
          const i = notes.findIndex((n) => n[0] === step);
          if (i >= 0) notes.splice(i, 1); else notes.push([step, 1, 0, 0.8]);
          this.paint();
          void this.post({ toggle: { track: t, step } });
          return;
        }
        const pitch = PITCHES - 1 - Math.floor(y / CELL_H);
        if (pitch < 0 || pitch >= PITCHES) return;
        // Draw it now; the TAP's answer puts it right
        const tr = this.song.tracks[this.sel];
        const i = tr.notes.findIndex((n) => n[2] === pitch && (step - n[0] + STEPS) % STEPS < n[1]);
        if (i >= 0) tr.notes.splice(i, 1); else tr.notes.push([step, this.len, pitch, 0.8]);
        this.draw();
        void this.post({ toggle: { track: this.sel, step, pitch, len: this.len } });
      }
    });
    // A meter under every track: the micro POD-22 bar in each [data-meter-ch] slot, laid flat by the CSS
    const mh = panel.querySelector<HTMLElement>('.rc-arp-tracks');
    if (mh && this.meters) this.drawMeters = this.meters(mh, TX_ID);
    else panel.querySelectorAll('.rc-arp-vu').forEach((v) => v.remove());
    window.clearInterval(this.timer);
    const tick = () => {
      if (!root.isConnected) return window.clearInterval(this.timer);
      if (panel.offsetParent !== null) void this.refresh();
    };
    this.timer = window.setInterval(tick, 1000);
    void this.refresh();
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      if (panel.offsetParent === null) return;
      if (this.song?.running) this.draw();
      if (this.drawMeters) {
        this.drawMeters();
        // The bar stretches to its strip (the CSS lays it on its side)
        panel.querySelectorAll<SVGElement>('.rc-arp-vu svg:not([preserveAspectRatio])').forEach((v) => v.setAttribute('preserveAspectRatio', 'none'));
      }
    };
    cancelAnimationFrame(this.raf);
    loop();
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
    if (d.arpLen) { this.len = +d.arpLen; return this.paint(); }
    if (d.arpTrack) { this.sel = +d.arpTrack; return this.paint(); }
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
    const s = this.song, d = h.dataset, tr = s?.tracks[this.sel];
    const module = 'ABS-1 Bit Spitter Arpeggio';
    const does = `An 8-channel song on its own flow (${TX_ID}) and AES67 transmitter (.22); the Audio Tap plays it`;
    const post = (control: string, value: string, range: string, body: Record<string, unknown>, read: string): ApiTarget =>
      ({ module, does, control, value, range, method: 'POST', path: '/api/arpeggio', body, read: `/api/arpeggio → ${read}` });
    const ch = `CH ${this.sel + 1}`;
    const off = (v: number | null | undefined) => (v === null ? 'OFF' : v === undefined ? '—' : String(v));
    if (h.matches('canvas.rc-arp-roll')) {
      const drum = this.lanes().length > 0;
      return post(`ROLL (${ch})`, `${tr?.notes.length ?? 0} notes`, drum ? 'step 0 … 63: a hit on or off' : 'step 0 … 63 · pitch 0 … 47 (from base_midi) · len in sixteenths: a note on or off',
        { toggle: drum ? { track: this.sel, step: 0 } : { track: this.sel, step: 0, pitch: 24, len: this.len } }, `tracks[${this.sel}].notes`);
    }
    if (d.arpLen) {
      return { module, does, control: 'NOTE', value: LENS.find(([v]) => v === this.len)?.[1] ?? String(this.len), range: LENS.map(([, l]) => l).join(' | '),
        method: 'LOCAL', path: 'the length a click on the roll writes: toggle.len in POST /api/arpeggio' };
    }
    if (d.arpTrack) {
      return { module, does, control: `TRACK ${+d.arpTrack + 1}`, value: s?.tracks[+d.arpTrack]?.name ?? '—', range: 'CH 1 … 8',
        method: 'LOCAL', path: 'picks the track the CH module and the roll edit', read: `/api/arpeggio → tracks[${d.arpTrack}]` };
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

  /** With a drum track picked: the drum tracks, one grid lane each (top down); else none (the note roll). */
  private lanes(): number[] {
    const s = this.song;
    if (!s || !isDrum(s.tracks[this.sel]?.wave ?? '')) return [];
    return s.tracks.map((t, i) => (isDrum(t.wave) ? i : -1)).filter((i) => i >= 0);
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
    const drum = isDrum(s.tracks[this.sel]?.wave ?? '');
    // NOTE lengths are for tones: a drum hit has none
    panel.querySelector('.rc-arp-len')?.classList.toggle('wbs-dim', drum);
    // Tracks: the rows stay put (their meters live in them); only names, icons and the lit one change
    panel.querySelectorAll<HTMLButtonElement>('.rc-arp-tab').forEach((b) => {
      const i = +b.dataset.arpTrack!, t = s.tracks[i];
      if (!t) return;
      const key = JSON.stringify([t.name, t.wave, t.level_db, i === this.sel]);
      if (b.dataset.key === key) return;
      b.dataset.key = key;
      const v = [...TONES, ...DRUMS].find(([w]) => w === t.wave);
      b.querySelector('.rc-arp-ico')!.innerHTML = v ? ICON(v[2]) : '';
      b.querySelector('span')!.textContent = t.name;
      b.classList.toggle('active', i === this.sel);
      b.classList.toggle('rc-arp-muted', t.level_db === null);
      b.setAttribute('aria-selected', String(i === this.sel));
      b.title = `CH ${i + 1} ${t.name}: ${v?.[1] ?? t.wave}, ${t.level_db === null ? 'off' : `${t.level_db} dBFS`}`;
    });
    // The selected channel's voice
    const tr = s.tracks[this.sel];
    const ctl = panel.querySelector<HTMLElement>('.rc-arp-ch-mod')!;
    const ckey = JSON.stringify([this.sel, tr.wave, tr.level_db, tr.tune_hz, tr.decay_ms]);
    if (ctl.dataset.key !== ckey) {
      ctl.dataset.key = ckey;
      ctl.style.setProperty('--arp-hue', String(HUES[this.sel]));
      ctl.querySelector('.rc-arp-ch')!.textContent = `CH ${this.sel + 1}`;
      ctl.querySelectorAll<HTMLElement>('[data-arp-wave]').forEach((b) => b.classList.toggle('active', b.dataset.arpWave === tr.wave));
      ctl.querySelectorAll<HTMLElement>('[data-arp-level]').forEach((b) => b.classList.toggle('active', b.dataset.arpLevel === (tr.level_db === null ? 'off' : String(tr.level_db))));
      // TUNE and DECAY: the drum's own keys; a tone has neither (greyed out)
      const keys = DRUM_KEYS[tr.wave];
      const hats = tr.wave.startsWith('hat');
      const row = (sel: string, title: string, attr: string, list: [number, string][] | undefined, now: number | undefined, unit: string) => {
        const g = ctl.querySelector<HTMLElement>(sel)!;
        g.dataset.title = title;
        g.classList.toggle('wbs-dim', !list);
        const caps = list ?? Array.from({ length: ROW_KEYS }, () => [0, '—'] as [number, string]);
        g.querySelector('.wbs-keys')!.innerHTML = caps.map(([v, l]) =>
          `<button type="button" class="wbs-key${list && v === now ? ' active' : ''}" ${list ? `data-arp-${attr}="${v}" title="${v} ${unit}"` : 'disabled'}>${l}</button>`).join('');
      };
      row('.rc-arp-tune', hats ? 'TUNE kHz' : 'TUNE Hz', 'tune', keys?.tune, tr.tune_hz, 'Hz');
      row('.rc-arp-decay', 'DECAY ms', 'decay', keys?.decay, tr.decay_ms, 'ms');
    }
    this.draw();
  }

  /** The roll: keys, grid, every track's notes (the selected one bright) and the playhead. */
  private draw(): void {
    const cv = this.boundTo?.querySelector<HTMLCanvasElement>('canvas.rc-arp-roll');
    const s = this.song;
    if (!cv || !s) return;
    const g = cv.getContext('2d')!;
    const ink = getComputedStyle(cv).color || '#ddd';
    const W = cv.width, H = cv.height;
    g.clearRect(0, 0, W, H);
    const lanes = this.lanes();
    if (lanes.length) return this.drawDrums(g, lanes, ink);
    // Rows: black keys darker; C rows marked
    for (let p = 0; p < PITCHES; p++) {
      const y = (PITCHES - 1 - p) * CELL_H;
      const name = NAMES[(s.base_midi + p) % 12];
      const black = name.includes('#');
      g.globalAlpha = black ? 0.16 : 0.06;
      g.fillStyle = ink;
      g.fillRect(KEYS_W, y, W - KEYS_W, CELL_H);
      g.globalAlpha = 1;
      g.fillStyle = black ? '#222' : '#eee';
      g.fillRect(0, y, KEYS_W - 2, CELL_H - 0.5);
      if (name === 'C') {
        g.fillStyle = '#555';
        g.font = '6px monospace';
        g.fillText(`C${Math.floor((s.base_midi + p) / 12) - 1}`, 2, y + CELL_H - 1);
      }
    }
    // Beat and bar lines
    for (let st = 0; st <= STEPS; st++) {
      g.globalAlpha = st % 16 === 0 ? 0.6 : st % 4 === 0 ? 0.25 : 0.08;
      g.fillStyle = ink;
      g.fillRect(KEYS_W + st * CELL_W, 0, st % 16 === 0 ? 1.5 : 1, H);
    }
    g.globalAlpha = 1;
    // Notes: the others ghosted first, then the selected track
    const order = s.tracks.map((_, i) => i).filter((i) => i !== this.sel && !isDrum(s.tracks[i].wave)).concat([this.sel]);
    for (const t of order) {
      const on = t === this.sel;
      const muted = s.tracks[t].level_db === null;
      g.fillStyle = `hsl(${HUES[t]} ${on ? 85 : 55}% ${on ? 58 : 50}%)`;
      g.globalAlpha = on ? (muted ? 0.45 : 1) : 0.22;
      for (const [st, len, p] of s.tracks[t].notes) {
        const y = (PITCHES - 1 - p) * CELL_H;
        // A note past the 4th bar wraps to the start
        const draw = (x0: number, w: number) => g.fillRect(KEYS_W + x0 * CELL_W + 1, y + 1, w * CELL_W - 2, CELL_H - 2);
        const first = Math.min(len, STEPS - st);
        draw(st, first);
        if (len > first) draw(0, len - first);
      }
    }
    g.globalAlpha = 1;
    this.drawHead(g, H);
  }

  /** The drum grid: a lane per drum track (its colour in the key column), a block per hit, louder = brighter. */
  private drawDrums(g: CanvasRenderingContext2D, lanes: number[], ink: string): void {
    const s = this.song!;
    const cv = g.canvas, W = cv.width, H = cv.height, lh = H / lanes.length;
    lanes.forEach((t, k) => {
      const y = k * lh, on = t === this.sel;
      g.globalAlpha = on ? 0.18 : k % 2 ? 0.1 : 0.05;
      g.fillStyle = ink;
      g.fillRect(KEYS_W, y, W - KEYS_W, lh);
      g.globalAlpha = 1;
      // The lane's key wears its track's colour (its name is on the TRACKS strip)
      g.fillStyle = `hsl(${HUES[t]} 80% ${on ? 60 : 40}%)`;
      g.fillRect(0, y + 1, KEYS_W - 2, lh - 2);
    });
    for (let st = 0; st <= STEPS; st++) {
      g.globalAlpha = st % 16 === 0 ? 0.6 : st % 4 === 0 ? 0.25 : 0.08;
      g.fillStyle = ink;
      g.fillRect(KEYS_W + st * CELL_W, 0, st % 16 === 0 ? 1.5 : 1, H);
    }
    lanes.forEach((t, k) => {
      const on = t === this.sel, muted = s.tracks[t].level_db === null;
      g.fillStyle = `hsl(${HUES[t]} ${on ? 85 : 60}% ${on ? 58 : 52}%)`;
      for (const [st, , , vel] of s.tracks[t].notes) {
        g.globalAlpha = (muted ? 0.4 : 1) * (0.45 + 0.55 * (vel ?? 0.8)) * (on ? 1 : 0.75);
        g.fillRect(KEYS_W + st * CELL_W + 1.5, k * lh + 2, CELL_W - 3, lh - 4);
      }
    });
    g.globalAlpha = 1;
    this.drawHead(g, H);
  }

  /** The playhead (glows while the song plays). */
  private drawHead(g: CanvasRenderingContext2D, H: number): void {
    const s = this.song!;
    if (s.running) {
      const spb = 60 / s.bpm / 4;
      const pos = (this.head.step + (performance.now() - this.head.at) / 1000 / spb) % STEPS;
      const x = KEYS_W + pos * CELL_W;
      g.fillStyle = '#22c55e';
      g.shadowColor = 'rgba(34, 197, 94, 0.8)';
      g.shadowBlur = 6;
      g.fillRect(x, 0, 2, H);
      g.shadowBlur = 0;
    }
  }
}
