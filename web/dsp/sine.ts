/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * Fixed-frequency sine test tones (1 kHz and 400 Hz alignment tones).
 */

export function startSineTone(ctx: AudioContext, dest: AudioNode, freqHz: number): OscillatorNode {
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freqHz, ctx.currentTime);
  osc.connect(dest);
  osc.start();
  return osc;
}
