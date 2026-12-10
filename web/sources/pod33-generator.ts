/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (1@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * WBS POD-33 Digital Audio Reference & Precision Tone Generator
 * and ABB-1 Audio Bit Buddy / ABS-1 Bit Spitter Generator.
 *
 * Implements authentic Ward-Beck Systems calibration reference generators:
 * - POD-33: 100 Hz, 400 Hz, 1000 Hz (1 kHz) reference sine wave, digital silence,
 *   calibrated output levels (0 to -60 dBFS), genlock reference clock hierarchy,
 *   and stereo/left/right/inverted-phase (Ø 180°) channel routing.
 * - ABB-1 / ABS-1: AES3 Channel Status Bit Spitter, Professional vs Consumer mode,
 *   walking-1s, PRBS-15 pseudo-random sequences, and polarity stress test patterns.
 *
 * Supports simultaneous concurrent operation ("Dual Flow Spitting") where both
 * generators run at the same time and create independent MXL / audio flows:
 *   - POD-33: wbs-flow-ref-tone
 *   - Bit Spitter: wbs-flow-bit-spitter
 */

import type { GeneratorEngine } from '../host';
import { hooks } from '../host';
import { whenRunning } from './when-running';
import { SpitterSynth } from './spitter-synth';

/** The looped file the Bit Spitter plays (pattern 'file'), decoded by the page. */
let spitterFile: { l: Float32Array; r: Float32Array; rate: number } | null = null;
export function setSpitterFile(f: { l: Float32Array; r: Float32Array; rate: number } | null): void { spitterFile = f; }

export interface Pod33Config {
  freq: number;            // 100, 400, 1000, 0 (silence)
  /** Split tone: the right channel's own frequency (e.g. 1 kHz left / 4 kHz right); null = same as left. */
  freqR?: number | null;
  /** Beeps per second (1, 2, 3, 4: a beep every 1/1, 1/2, 1/3, 1/4 s); 0 / absent = steady tone. */
  beep?: number;
  /** Beep the left channel only (the right stays steady): a stereo ident. */
  beepLeft?: boolean;
  /** Pulses per second (1, 2, 10): a 10 ms burst of a 400 Hz square on each tick of the UTC second; 0 / absent = none. */
  pps?: number;
  levelDb: number;         // 0, -6, -12, -14, -18, -20, -24, -40, -50, -60, -100 (off)
  refClock: 'video' | 'aes' | 'int48' | 'int96';
  channelMode: 'stereo' | 'left' | 'right' | 'invert';
}

export interface BitBuddyConfig {
  /** Source: tone, noise, test patterns or a looped WAV / MP3 file. */
  pattern: 'sweep' | 'tone' | 'pink' | 'white' | 'brown' | 'walk1s' | 'prbs' | 'minmax' | 'file';
  sampleRate: 48000 | 44100 | 32000 | 96000;
  proMode: boolean;            // true = Professional AES3, false = Consumer S/PDIF
  audioData: 'audio' | 'data'; // PCM audio or non-audio bitstream
  /* ABS-1 Bit Spitter front panel (abs1v103.asm PROCESS) */
  level: 0 | -12 | -20 | null; // AUDIO LEVEL lamps: 0 / -12 / -20 dBFS, null = OFF
  tone: 1000 | 400;            // TONE: 1KHz / 400Hz
  ext: boolean;                // SAMPLE RATE stepped to EXT (lock to an AES reference)
  cycle: boolean;              // CHB CYCLE: channel B on/off every ~0.5 s
  invert: boolean;             // CHB INVERT: channel B out of phase
  bOff: boolean;               // CHB OFF: channel B muted
  invalid: boolean;            // INVALID: validity bit set on the AES stream
  /** A fault on the AES3 line (what the receiver hears). */
  fault: 'clean' | 'noise' | 'badeq' | 'jitter' | 'drop' | 'slip' | 'biphase' | 'noclock';
  /** The looped file's name (pattern 'file'). */
  fileName?: string;
}

export const DEFAULT_POD33_CONFIG: Pod33Config = {
  freq: 1000,
  levelDb: -18, // Ward-Beck EBU Standard 0 VU Calibration
  refClock: 'int48',
  channelMode: 'stereo'
};

export const DEFAULT_BITBUDDY_CONFIG: BitBuddyConfig = {
  pattern: 'sweep',
  sampleRate: 48000,
  proMode: true,
  audioData: 'audio',
  level: -20,
  tone: 1000,
  ext: false,
  cycle: false,
  invert: false,
  bOff: false,
  invalid: false,
  fault: 'clean',
};

function updateGeneratorEngineStatus(engine: GeneratorEngine): void {
  const hasPod33 = !!(engine as any).pod33Node;
  const hasBitBuddy = !!(engine as any).bitBuddyNode;

  if (hasPod33 && hasBitBuddy) {
    engine.sourceType = 'test';
    engine.onStatusChange?.({
      type: 'test',
      label: `POD-33 Tone & ABS-1 Bit Spitter (Dual Concurrent Flows Active)`
    });
  } else if (hasPod33) {
    engine.sourceType = 'test';
    const cfg = (engine as any).pod33Node?.config || DEFAULT_POD33_CONFIG;
    engine.onStatusChange?.({
      type: 'test',
      label: `POD-33 Tone (${cfg.freq}Hz @ ${cfg.levelDb}dBFS ${cfg.channelMode.toUpperCase()})`
    });
  } else if (hasBitBuddy) {
    engine.sourceType = 'test';
    const cfg = (engine as any).bitBuddyNode?.config || DEFAULT_BITBUDDY_CONFIG;
    engine.onStatusChange?.({
      type: 'test',
      label: `ABS-1 Bit Spitter (${cfg.pattern.toUpperCase()} · ${cfg.proMode ? 'PRO' : 'CONS'})`
    });
  }
}

/**
 * Start the POD-33 Digital Audio Reference & Precision Tone Generator
 * (Allows concurrent operation with Bit Spitter)
 */
export function startPod33Generator(engine: GeneratorEngine, config: Pod33Config = DEFAULT_POD33_CONFIG): void {
  hooks.resumeAudio(engine.ctx);
  if (whenRunning(engine, 'pod33', () => startPod33Generator(engine, config))) return;
  const bus = hooks.ensureAudioGraph(engine);
  const ctx = engine.ctx;
  if (!ctx || !bus) return;

  // Stop previous POD-33 node if running without disrupting Bit Buddy
  stopPod33Generator(engine, false);
  // A generator replaces an MXL flow feed (it cannot mix with it)
  if (engine.mxlFeed) { engine.mxlFeed.stop(); engine.mxlFeed = null; }

  engine.sourceType = 'test';
  engine.testType = `pod33_${config.freq}_${config.levelDb}_${config.channelMode}`;

  const lin = config.levelDb <= -90 ? 0.0 : Math.pow(10, config.levelDb / 20);

  if (config.freq > 0 && lin > 0) {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = config.freq;

    const merger = ctx.createChannelMerger(2);
    const leftGain = ctx.createGain();
    const rightGain = ctx.createGain();

    const leftMul = config.channelMode === 'right' ? 0.0 : lin;
    let rightMul = lin;
    if (config.channelMode === 'left') {
      rightMul = 0.0;
    } else if (config.channelMode === 'invert') {
      rightMul = -lin; // Exactly 180° out of phase
    }

    leftGain.gain.value = leftMul;
    rightGain.gain.value = rightMul;

    osc.connect(leftGain);
    leftGain.connect(merger, 0, 0);

    // Split tone: the right channel runs its own oscillator
    let oscR: OscillatorNode | null = null;
    if (config.freqR && config.freqR !== config.freq) {
      oscR = ctx.createOscillator();
      oscR.type = 'sine';
      oscR.frequency.value = config.freqR;
      oscR.connect(rightGain);
      oscR.start();
    } else osc.connect(rightGain);
    rightGain.connect(merger, 0, 1);

    const outGain = ctx.createGain();
    outGain.gain.value = 1.0;
    merger.connect(outGain);

    // Beep: the tone on for half of each 1/n s, on both channels or the left only
    let beepOsc: OscillatorNode | null = null;
    if (config.beep && config.beep > 0) {
      beepOsc = ctx.createOscillator();
      beepOsc.type = 'square';
      beepOsc.frequency.value = config.beep;
      const depth = ctx.createGain();
      depth.gain.value = 0.5;
      beepOsc.connect(depth);
      // On the clock: the square starts high at the next UTC second (silent until then), as the TAP counts it
      const startAt = ctx.currentTime + (1000 - (Date.now() % 1000)) / 1000;
      for (const g of config.beepLeft ? [leftGain] : [leftGain, rightGain]) {
        const gate = ctx.createGain();
        gate.gain.value = 0;
        gate.gain.setValueAtTime(0.5, startAt); // 0.5 ± 0.5 = on / off
        depth.connect(gate.gain);
        // re-route the channel through its gate
        g.disconnect();
        g.connect(gate);
        gate.connect(merger, 0, g === leftGain ? 0 : 1);
      }
      beepOsc.start(startAt);
    }
    outGain.connect(bus);

    osc.start();

    (engine as any).pod33Node = { osc, oscR, beepOsc, leftGain, rightGain, merger, outGain, config };
    (engine as any).testOsc = osc;
    (engine as any).testGain = merger;
  } else {
    // Calibrated digital silence
    const silenceGain = ctx.createGain();
    silenceGain.gain.value = 0.0;
    silenceGain.connect(bus);
    (engine as any).pod33Node = { outGain: silenceGain, config };
  }

  updateGeneratorEngineStatus(engine);
}

/**
 * Stop the POD-33 Generator (leaves Bit Spitter running undisturbed)
 */
export function stopPod33Generator(engine: GeneratorEngine, notify = true): void {
  delete (engine as any)._pendingGen?.pod33;
  const node = (engine as any).pod33Node;
  if (node) {
    if (node.osc) {
      try { node.osc.stop(); } catch (_) {}
      try { node.osc.disconnect(); } catch (_) {}
    }
    if (node.beepOsc) {
      try { node.beepOsc.stop(); } catch (_) {}
    }
    if (node.oscR) {
      try { node.oscR.stop(); } catch (_) {}
      try { node.oscR.disconnect(); } catch (_) {}
    }
    if (node.outGain) {
      try { node.outGain.disconnect(); } catch (_) {}
    }
    (engine as any).pod33Node = null;
  }
  if ((engine as any).testOsc === node?.osc) {
    (engine as any).testOsc = null;
  }
  if (notify) updateGeneratorEngineStatus(engine);
}

/**
 * Start the ABB-1 Audio Bit Buddy / ABS-1 Bit Spitter Generator
 * (Allows concurrent operation with POD-33)
 */
export function startBitBuddyGenerator(engine: GeneratorEngine, config: BitBuddyConfig = DEFAULT_BITBUDDY_CONFIG): void {
  hooks.resumeAudio(engine.ctx);
  if (whenRunning(engine, 'bitbuddy', () => startBitBuddyGenerator(engine, config))) return;
  const bus = hooks.ensureAudioGraph(engine);
  const ctx = engine.ctx;
  if (!ctx || !bus) return;

  // Stop previous Bit Buddy node if running without disrupting POD-33
  stopBitBuddyGenerator(engine, false);
  if (engine.mxlFeed) { engine.mxlFeed.stop(); engine.mxlFeed = null; }

  engine.sourceType = 'test';
  engine.testType = `bitbuddy_${config.pattern}`;

  // Everything (source, channel B, the line fault) is made sample by sample in
  // SpitterSynth, the same code the TAP runs in Rust.
  const synth = new SpitterSynth({
    pattern: config.pattern, level: config.level, tone: config.tone, cycle: config.cycle, invert: config.invert,
    bOff: config.bOff, muted: config.ext, fault: config.fault ?? 'clean', file: spitterFile,
  }, ctx.sampleRate);
  const proc = ctx.createScriptProcessor(2048, 0, 2);
  proc.onaudioprocess = (e) => {
    const l = e.outputBuffer.getChannelData(0), r = e.outputBuffer.getChannelData(1);
    for (let i = 0; i < l.length; i++) { const [a, b] = synth.next(); l[i] = a; r[i] = b; }
  };
  const merger = proc;
  const masterGain = ctx.createGain();
  masterGain.gain.value = 0.5;
  const extras: AudioScheduledSourceNode[] = [];
  const sourceNode: OscillatorNode | AudioBufferSourceNode | null = null;
  merger.connect(masterGain);
  masterGain.connect(bus);

  (engine as any).bitBuddyNode = { source: sourceNode, extras, merger, masterGain, config };
  if (!(engine as any).pod33Node) {
    (engine as any).testOsc = sourceNode;
    (engine as any).testGain = masterGain;
  }

  updateGeneratorEngineStatus(engine);
}

/**
 * Stop the Bit Buddy Generator (leaves POD-33 running undisturbed)
 */
export function stopBitBuddyGenerator(engine: GeneratorEngine, notify = true): void {
  delete (engine as any)._pendingGen?.bitbuddy;
  const node = (engine as any).bitBuddyNode;
  if (node) {
    if (node.source) {
      try { node.source.stop(); } catch (_) {}
      try { node.source.disconnect(); } catch (_) {}
    }
    for (const x of node.extras || []) {
      try { x.stop(); } catch (_) {}
    }
    if (node.masterGain) {
      try { node.masterGain.disconnect(); } catch (_) {}
    }
    if (node.merger) {
      try { node.merger.onaudioprocess = null; node.merger.disconnect(); } catch (_) {}
    }
    (engine as any).bitBuddyNode = null;
  }
  if (notify) updateGeneratorEngineStatus(engine);
}
