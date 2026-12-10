/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (1@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
import type { GeneratorEngine } from '../host';

/**
 * A generator asked for before the first click: the context is still suspended, and starting an
 * oscillator on it makes the browser warn ("AudioContext was not allowed to start"). Start it
 * when the context runs; the latest request wins.
 */
export function whenRunning(engine: GeneratorEngine, key: string, start: () => void): boolean {
  const ctx = engine.ctx;
  if (!ctx || ctx.state === 'running') return false;
  const pend = ((engine as any)._pendingGen ??= {}) as Record<string, () => void>;
  const first = !Object.keys(pend).length;
  pend[key] = start;
  if (first) {
    const go = () => {
      if (ctx.state !== 'running') return;
      ctx.removeEventListener('statechange', go);
      const todo = Object.values(pend);
      for (const k of Object.keys(pend)) delete pend[k];
      for (const f of todo) f();
    };
    ctx.addEventListener('statechange', go);
  }
  return true;
}

