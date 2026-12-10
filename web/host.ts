/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * What the generators need from the app that hosts them. Nothing here imports the
 * host: XTM's audio engine and Web Router satisfy these shapes structurally, and the
 * host hands over its audio-graph and autoplay helpers once with configureGenerators().
 */
import type { Pod33Config, BitBuddyConfig } from './sources/pod33-generator';

/** The audio engine fields the browser generators read and write. */
export interface GeneratorEngine {
  ctx: AudioContext | null;
  sourceType: string;
  testType: string;
  testOsc: OscillatorNode | AudioBufferSourceNode | null;
  testGain: GainNode | null;
  toneCalDb: number;
  sweepTimer: any;
  onStatusChange: ((status: any) => void) | null;
  /** A live MXL flow feed; a generator replaces it (they cannot mix). */
  mxlFeed?: { stop(): void } | null;
  setupAudioGraph(sourceObj: any, isDirectNode?: boolean): void;
  stopCurrentSource(): void;
}

/** The router state the generators tab drives (XTM: the Web Router owns it). */
export interface GeneratorRouter {
  pod33Config: Pod33Config;
  /** The four rear AES outputs, each its own frequency / level / channel (optional for older hosts). */
  pod33Outputs?: Pick<Pod33Config, 'freq' | 'freqR' | 'levelDb' | 'channelMode' | 'beep' | 'beepLeft' | 'pps'>[];
  /** Which output is playing. */
  pod33Out?: number;
  setPod33Output?(n: number, patch: Partial<Pick<Pod33Config, 'freq' | 'freqR' | 'levelDb' | 'channelMode' | 'beep' | 'beepLeft' | 'pps'>>): void;
  /** Play output n: it becomes the one the POD-33 sends, and the POD-33 runs (optional for older hosts). */
  playPod33Output?(n: number): void;
  pod33Engaged: boolean;
  /** Each REF on or off by itself (optional for older hosts: then one plays at a time). */
  pod33On?: boolean[];
  setPod33Ref?(n: number, on: boolean): void;
  bitBuddyConfig: BitBuddyConfig;
  bitBuddyEngaged: boolean;
  readonly extRefLocked: boolean;
  onChange(cb: (router: any) => void): () => void;
  setPod33(on: boolean): void;
  setPod33Config(patch: Partial<Pod33Config>): void;
  setBitBuddy(on: boolean): void;
  setBitBuddyConfig(patch: Partial<BitBuddyConfig>): void;
  /** Load the Bit Spitter's looped file (decoded PCM) into the host's player(s). */
  setBitBuddyFile?(name: string, l: Float32Array, r: Float32Array, rate: number): Promise<boolean>;
}

export interface GeneratorHooks {
  /** Build (once) and return the host's summing bus that generators feed. */
  ensureAudioGraph(engine: GeneratorEngine): GainNode | null;
  /** Resume a suspended AudioContext within the browser's autoplay rules. */
  resumeAudio(ctx: AudioContext | null | undefined): void;
}

export const hooks: GeneratorHooks = {
  ensureAudioGraph: () => null,
  resumeAudio: (ctx) => { if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {}); },
};

/** Called once by the host before any generator starts. */
export function configureGenerators(h: Partial<GeneratorHooks>): void {
  Object.assign(hooks, h);
}
