# Ward-Beck Generators

Every Ward-Beck test-signal generator in one place, shared by the XTM and the
Ward-Beck Audio Tap daemon.

| Generator | Browser (`web/`) | Daemon (`rust/`) |
|---|---|---|
| POD-33 reference tones: four REF modules (FREQUENCY 100 Hz / 400 Hz / 1 kHz or a split left / right; LEVEL 0 … -40 dBFS, -18 EBU, -20 SMPTE, Off; CHANNEL stereo / left / right / Ø 180°; BEEP STEADY / L ONLY, 1 2 3 4 a second, 1 / 2 / 10 PPS on the UTC second), one plays at a time, and an OUTPUTS module with the four meters | `views/generators-view.ts`, `sources/pod33-generator.ts` | `Tone` |
| ABS-1 Bit Spitter (ABB-1 Bit Buddy): LEVEL, TONE, SAMPLE RATE (EXT), CHANNEL B, VALIDITY; ABS-2 XTM EXTRAS (the fault generator): SOURCE (sweep, tone, pink / white / brown noise, walking 1s, PRBS-15, a looped WAV / MP3) and LINE FAULT, each a ring, CHANNEL STATUS, DATA | `views/bit-set-panel.ts`, `sources/spitter-synth.ts` | `spitter::SpitterSynth`, `WalkingOnes` |
| ABS-16 SET (16 channels at most): 1, 2, 4, 8, 16-channel flows (`wbs-flow-bit-spitter-<n>`), a source / level / tone / channel B / line fault per AES pair, each module named for its output (ABS-12, ABS-34 … ABS-1516; SOURCE and LINE FAULT as rings), TRANSMIT on its own AES67 transmitter, FLOW GOOD / BAD / UGLY | `views/bit-spitter-set-panel.ts`, `sources/spitter8-synth.ts` | `spitter8::SpitterBank` (`SIZES`) |
| ABF-1 BATCH (bit flooding): odd AES67 flows over the multicast blocks (1 to 16 channels, 44.1 to 96 kHz, 125 µs to 4 ms packets, each on SAP); one key, a strip per flow lit while it sends | `views/bit-spitter-batch-panel.ts` | — (the Tap's `wbs_plugin::batch`) |
| Arpeggio: an 8-channel song (`wbs-flow-bit-spitter-arp`), a track per channel, each a 4-bar × 4-octave note roll; tones (sine, triangle, saw, square, pluck) or drums (kick, snare, closed / open hat, TUNE and DECAY); GENERATE, PLAY, TEMPO. Modules ARP, TRACKS, CH n, ROLL | `views/arpeggio-panel.ts`, `arpeggio.css` | `arpeggio::Song`, `ArpSynth` |
| 8-channel test signals: channel ID (n × 100 Hz) and the 1 kHz diagonal | — | `multichannel::ChannelId`, `Diagonal` |
| Test tones: sine, pink noise, 20 Hz–20 kHz sweep | `sources/test-generator.ts`, `dsp/` | `synthesize_test_signal_buffer` |
| LTC: SMPTE ST 12-1 timecode as PCM, 24 / 25 / 29.97 DF / 30 / 59.94 DF / 60 / 100 fps (biphase mark, a pure function of the time of day; the TAP's TC24 … TC100 generators, UTC / computer / offset) | — | `ltc::Ltc` (`RATES`) |

Every spitter has a meter on top (the host's micro POD-22 bars, a bar per channel). A generator asked for before the
first click starts once the AudioContext runs (`sources/when-running.ts`). `views/quads.ts` lays a module's groups
out 2 × 2. Module faces: brand top left, model number (POD-33, ABS-1, ABS-2, ABS-16, ABS-12 …, ABF-1) top right, what it does at the foot.

## Browser

```ts
import { configureGenerators, GeneratorsView } from './Generators.WBSps.ca/web';
configureGenerators({ ensureAudioGraph, resumeAudio });   // once, from the host
new GeneratorsView(spittersEl, webRouter, null /* no CBC tools */, meters, refTonesEl, arpeggioEl,
  (host, n) => webRouter.refToneMeter(host, n)).build();
```

The host's audio engine and router fit the `GeneratorEngine` / `GeneratorRouter` shapes in `web/host.ts` (the XTM's
Web Router owns the POD-33 and Bit Buddy state). The views use three XTM helpers (`src/app/api-hover.ts`,
`src/modules/visible-loop.ts`, `src/views/xtm/lib/dot-step.ts`); frame loops and polls run only while on screen.
Rest the pointer on any control for its API call. Theme rules live in the XTM's `css/themes/`.

In the XTM: **ref tones**, **spitters** and **arpeggio**, in the footer's INPUTS drop-up.

## Audio Tap endpoints

| Endpoint | |
|---|---|
| `POST /api/test_tone` | the POD-33 REF playing |
| `GET` / `POST /api/bitbuddy`, `POST /api/bitbuddy/file` | the ABS-1 (through the Web Router) |
| `GET /api/bitspitters`, `POST /api/bitspitter/<n>` | the SET's flows |
| `GET` / `POST /api/batch` | the BATCH |
| `GET` / `POST /api/arpeggio` | the arpeggio |
| `GET` / `POST /api/aes67` | the transmitters the SET and arpeggio send on |
| `/api/cbc/…` | the CBC / Radio-Canada pattern studio (`GeneratorsView`'s `cbcHost`; the XTM passes `null`) |

## Daemon

```toml
[dependencies]
wbs-generators = { path = "Generators/rust" }
```

No I/O: the Tap owns the rings.

## Used by

- [XTM.WBSps.ca](https://xtm.wbsps.ca): submodule `Generators.WBSps.ca/`
- [Ward-Beck Audio Tap](https://github.com/WardBeckSystems/Ward-Beck-Audio-Tap): submodule `Generators/`

Test procedure and link check: [TEST.md](TEST.md).

Copyright (c) 2016 Tony Kuzub, contributor and maintainer (1@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca).
