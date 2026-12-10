# Test: Generators

The test-signal generators: the POD-33 reference tones, the ABS Bit Spitters and their set, the ABF-1 batch and the arpeggio.

## Automated

From the XTM ([XTM.WBSps.ca](https://github.com/WardBeckSystems/XTM.WBSps.ca), where this repo is a submodule):

```sh
node tools/module-test.mjs Generators.WBSps.ca
```

It runs what [test/module-test.json](test/module-test.json) lists:

- links: every link in this repo's Markdown and HTML resolves, files tracked by git, `#anchors` on their headings
- rust: `cargo test` of the crate in the Audio Tap's checkout (`Generators/rust/Cargo.toml`)
- browser: the XTM built and opened headless, TONES → REF TONES pressed: at least 5 modules; POD-33 shown; no part spilling out of a module, no script error
- browser: the XTM built and opened headless, TONES → SPITTERS pressed: at least 8 modules; ABS-1, ABS-2, ABS-16, ABF-1 shown; no part spilling out of a module, no script error
- browser: the XTM built and opened headless, TONES → ARPEGGIO pressed: at least 10 modules; `.rc-arp-roll`; no part spilling out of a module, no script error
- api (when the Tap answers on :8467, GET only): `/api/bitbuddy`, `/api/bitspitters`, `/api/batch`, `/api/arpeggio` answer 200 JSON with the listed keys

Exit 0: every part passed or was skipped. A failure says why under the summary table; the screenshot is in the scratch folder.

## By hand

Start the Audio Tap (`http://localhost:8467`) and open the XTM.

1. Open TONES → REF TONES. On a REF module set FREQUENCY 1 kHz and LEVEL −18 (EBU); play it: its meter and the console meters read the tone. Play another REF: the first stops (one at a time).
2. Set CHANNEL to Ø 180°: the phase meter swings to −1. Set BEEP 1 PPS: the tone beeps on the UTC second.
3. Open TONES → SPITTERS. On the ABS-1 step LEVEL and TONE: its micro POD-22 bars follow. On the ABS-2 pick a SOURCE (pink noise, sweep, walking 1s) and a LINE FAULT: the receiving meters show it.
4. On an ABS-16 SET module press TRANSMIT: its flow appears in DISCOVERY and the transmitters; FLOW GOOD / BAD / UGLY changes what a receiver hears.
5. Press the ABF-1 key: a strip per batch flow lights while it sends. Press again: they stop.
6. Open TONES → ARPEGGIO. GENERATE writes a new song (the eight note rolls change), PLAY starts it, TEMPO changes its speed.

## Links

[.github/workflows/links.yml](.github/workflows/links.yml) checks every Markdown link on each push, pull request and weekly
(two at a time; a 429 counts as fine). Outside links from here: add `--external` to the command above.
