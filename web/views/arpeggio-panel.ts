/*! Copyright (c) 2026 Ward-Beck Systems (Ward-Beck.ca). All rights reserved. */
/**
 * ABS-1 Bit Spitter arpeggio: an 8-channel song on its own flow (wbs-flow-bit-spitter-arp)
 * and AES67 transmitter (.22). A miniature Pro Tools: one track per channel, each a keyboard
 * note roll 4 bars long (64 sixteenths) and 4 octaves high. The selected track's notes are
 * bright, the others ghosted in their colours; a click adds a note of the chosen length, a
 * click on a note takes it away. GENERATE writes a new 8-channel song (bass, arpeggios,
 * pads, melody, sparkle, stabs).
 *
 * The TAP plays it (Generators/rust/src/arpeggio.rs); this panel talks to the TAP at
 * /api/arpeggio and /api/aes67. With the TAP off it only says so.
 */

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

interface Track { name: string; wave: string; level_db: number | null; notes: [number, number, number, number][] }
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
        <!-- Only modules (XTM docs/MODULE-CONTRACT.md): transport, tracks, the AMS-8 meters, then the note roll
             filling the rest of the bay -->
        <section class="wbs-mod">
          <div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span>ARP</span></div>
          <div class="wbs-mod-grp"><div class="wbs-keys" style="--wbs-keys:2">
            <button type="button" class="wbs-key" data-arp="play" title="The song plays">PLAY</button>
            <button type="button" class="wbs-key" data-arp="tx" title="AES67 .22 · 8 ch L24 48k on the network">TX</button></div></div>
          <div class="wbs-mod-grp" data-title="TEMPO"><div class="wbs-keys">
            <button type="button" class="wbs-key" data-arp="slower" title="Slower">−</button><span class="wbs-mod-label rc-arp-bpm" id="arpBpm">—</span><button type="button" class="wbs-key" data-arp="faster" title="Faster">+</button></div></div>
          <div class="wbs-mod-grp" data-title="NOTE"><div class="wbs-keys" role="group" aria-label="Note length">${LENS.map(([v, l]) => `<button type="button" class="wbs-key" data-arp-len="${v}">${l}</button>`).join('')}</div></div>
          <div class="wbs-mod-grp" data-title="SONG"><div class="wbs-keys" style="--wbs-keys:2"><button type="button" class="wbs-key" data-arp="generate" title="Write a new 8-channel song">NEW</button><button type="button" class="wbs-key" data-arp="clear" title="Every track empty">CLEAR</button></div></div>
        </section>
        <section class="wbs-mod">
          <div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span>TRACKS</span></div>
          <div class="wbs-mod-grp"><div class="wbs-keys rc-arp-tracks" style="--wbs-keys:2" role="tablist" aria-label="Tracks"></div></div>
          <div class="rc-arp-track-ctl"></div>
        </section>
        <section class="wbs-mod rc-arp-meter-mod" title="What the arpeggio is playing: CH1-CH8 of ${TX_ID}">
          <div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span>AMS-8</span></div>
          <div class="rc-arp-meters"></div>
        </section>
        <section class="wbs-mod rc-arp-roll-mod">
          <div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span>ROLL</span></div>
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
        const step = Math.floor(x / CELL_W), pitch = PITCHES - 1 - Math.floor(y / CELL_H);
        if (step < 0 || step >= STEPS || pitch < 0 || pitch >= PITCHES) return;
        // Draw it now; the TAP's answer puts it right
        const tr = this.song.tracks[this.sel];
        const i = tr.notes.findIndex((n) => n[2] === pitch && (step - n[0] + STEPS) % STEPS < n[1]);
        if (i >= 0) tr.notes.splice(i, 1); else tr.notes.push([step, this.len, pitch, 0.8]);
        this.draw();
        void this.post({ toggle: { track: this.sel, step, pitch, len: this.len } });
      }
    });
    const mh = panel.querySelector<HTMLElement>('.rc-arp-meters');
    if (mh && this.meters) this.drawMeters = this.meters(mh, TX_ID);
    else mh?.remove();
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
      this.drawMeters?.();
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

  /** A tracks list changing only the selected track. */
  private only(change: Partial<Track>): (Partial<Track> | null)[] {
    return Array.from({ length: 8 }, (_, i) => (i === this.sel ? change : null));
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
    const tracks = panel.querySelector<HTMLElement>('.rc-arp-tracks')!;
    const tkey = JSON.stringify([s.tracks.map((t) => [t.name, t.level_db]), this.sel]);
    if (tracks.dataset.key !== tkey) {
      tracks.dataset.key = tkey;
      tracks.innerHTML = s.tracks.map((t, i) => `<button type="button" role="tab" class="wbs-key rc-arp-tab${i === this.sel ? ' active' : ''}${t.level_db === null ? ' rc-arp-muted' : ''}" style="--arp-hue:${HUES[i]}" data-arp-track="${i}" aria-selected="${i === this.sel}" title="CH ${i + 1} ${t.name}"><b>${i + 1}</b>&nbsp;${t.name}</button>`).join('');
    }
    const tr = s.tracks[this.sel];
    const ctl = panel.querySelector<HTMLElement>('.rc-arp-track-ctl')!;
    const ckey = JSON.stringify([this.sel, tr.wave, tr.level_db]);
    if (ctl.dataset.key !== ckey) {
      ctl.dataset.key = ckey;
      ctl.innerHTML = `
        <div class="wbs-mod-grp" data-title="CH ${this.sel + 1} WAVE"><div class="wbs-keys">${(s.waves ?? ['sine', 'triangle', 'saw', 'square', 'pluck']).map((w) =>
          `<button type="button" class="wbs-key${w === tr.wave ? ' active' : ''}" data-arp-wave="${w}" title="${w}">${w.slice(0, 4).toUpperCase()}</button>`).join('')}</div></div>
        <div class="wbs-mod-grp" data-title="LEVEL dBFS"><div class="wbs-keys">${LEVELS.map(([v, l]) =>
          `<button type="button" class="wbs-key${v === tr.level_db ? ' active' : ''}" data-arp-level="${v === null ? 'off' : v}">${l}</button>`).join('')}</div></div>`;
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
    const order = s.tracks.map((_, i) => i).filter((i) => i !== this.sel).concat([this.sel]);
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
    // Playhead (glows while the song plays)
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
