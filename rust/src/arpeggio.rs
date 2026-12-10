// Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca).
//! ABS-1 Bit Spitter arpeggio: an 8-channel song. Each channel is one track, a keyboard
//! note roll 4 bars long (64 sixteenth steps) and 4 octaves high (48 semitones from
//! `base_midi`), like a miniature Pro Tools MIDI editor. A song can be written note by
//! note, or generated from a chord progression (`Song::generate`): bass, two arpeggios,
//! two pad voices, a melody, a sparkle arpeggio and chord stabs, one per channel.
//!
//! `ArpSynth` plays a song on a loop: every track's notes are voices with a short attack
//! and release (no clicks), in the track's wave, at its level.
//!
//! A track can also be a drum: its wave is one of the four drum voices (kick, snare, closed
//! hi-hat, open hi-hat), each note is a hit (its pitch is not used), and the track has two
//! more parameters beside its level: `tune_hz` and `decay_ms`. All four are synthesised:
//! - kick: a sine swept down from 4x its tune to its tune, with a click on the front;
//! - snare: a two-sine body at its tune plus high-passed noise (the snares);
//! - hi-hats: six detuned squares (TR-808 ratios) and noise through a high-pass at the tune;
//!   closed is short, open is long, and a closed hit chokes every open hat that rings.
//! `decay_ms` is the time to fall 60 dB.

/// Bars in a song.
pub const BARS: usize = 4;
/// Sixteenth steps per bar.
pub const STEPS_PER_BAR: usize = 16;
pub const STEPS: usize = BARS * STEPS_PER_BAR;
pub const OCTAVES: usize = 4;
/// Semitones in the roll (pitch 0 = `base_midi`).
pub const PITCHES: usize = OCTAVES * 12;
/// One track per channel.
pub const TRACKS: usize = 8;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Wave {
    Sine,
    Triangle,
    Saw,
    Square,
    /// A plucked string: bright, then dying away.
    Pluck,
    /// Drum voices: every note is a hit (see the module doc).
    Kick,
    Snare,
    HatClosed,
    HatOpen,
}

impl Wave {
    pub const ALL: [Wave; 9] = [Wave::Sine, Wave::Triangle, Wave::Saw, Wave::Square, Wave::Pluck, Wave::Kick, Wave::Snare, Wave::HatClosed, Wave::HatOpen];
    pub const TONES: [Wave; 5] = [Wave::Sine, Wave::Triangle, Wave::Saw, Wave::Square, Wave::Pluck];
    pub const DRUMS: [Wave; 4] = [Wave::Kick, Wave::Snare, Wave::HatClosed, Wave::HatOpen];

    pub fn is_drum(self) -> bool {
        Wave::DRUMS.contains(&self)
    }

    /// The name people read ("Closed hat").
    pub fn label(self) -> &'static str {
        match self {
            Wave::Sine => "Sine",
            Wave::Triangle => "Triangle",
            Wave::Saw => "Saw",
            Wave::Square => "Square",
            Wave::Pluck => "Pluck",
            Wave::Kick => "Kick",
            Wave::Snare => "Snare",
            Wave::HatClosed => "Closed hat",
            Wave::HatOpen => "Open hat",
        }
    }

    /// A drum's (tune Hz, decay ms) out of the box; a tone has neither (0, 0).
    pub fn drum_defaults(self) -> (f64, f64) {
        match self {
            Wave::Kick => (50.0, 300.0),
            Wave::Snare => (180.0, 180.0),
            Wave::HatClosed => (8000.0, 60.0),
            Wave::HatOpen => (8000.0, 450.0),
            _ => (0.0, 0.0),
        }
    }

    /// The tune a drum can take, Hz (kick: its pitch, snare: its body, hats: the high-pass).
    pub fn tune_range(self) -> (f64, f64) {
        match self {
            Wave::Kick => (20.0, 200.0),
            Wave::Snare => (80.0, 600.0),
            Wave::HatClosed | Wave::HatOpen => (2000.0, 16000.0),
            _ => (0.0, 0.0),
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Wave::Sine => "sine",
            Wave::Triangle => "triangle",
            Wave::Saw => "saw",
            Wave::Square => "square",
            Wave::Pluck => "pluck",
            Wave::Kick => "kick",
            Wave::Snare => "snare",
            Wave::HatClosed => "hat_closed",
            Wave::HatOpen => "hat_open",
        }
    }

    pub fn parse(s: &str) -> Option<Wave> {
        Wave::ALL.into_iter().find(|w| w.name().eq_ignore_ascii_case(s.trim()))
    }

    /// One sample at phase `p` (0 … 1), band-limited enough for test use (PolyBLEP edges).
    fn at(self, p: f64, dp: f64) -> f64 {
        let blep = |t: f64| -> f64 {
            if t < dp {
                let t = t / dp;
                t + t - t * t - 1.0
            } else if t > 1.0 - dp {
                let t = (t - 1.0) / dp;
                t * t + t + t + 1.0
            } else {
                0.0
            }
        };
        match self {
            Wave::Sine => (std::f64::consts::TAU * p).sin(),
            Wave::Triangle => 1.0 - 4.0 * (p - 0.5).abs(),
            Wave::Saw | Wave::Pluck => (2.0 * p - 1.0) - blep(p),
            Wave::Square => {
                let s = if p < 0.5 { 1.0 } else { -1.0 };
                s + blep(p) - blep((p + 0.5) % 1.0)
            }
            Wave::Kick | Wave::Snare | Wave::HatClosed | Wave::HatOpen => 0.0,
        }
    }
}

/// One note on the roll.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Note {
    /// 0 … STEPS-1
    pub step: usize,
    /// Steps it lasts (1 … STEPS)
    pub len: usize,
    /// 0 … PITCHES-1 above `base_midi`
    pub pitch: usize,
    /// 0 … 1
    pub vel: f64,
}

impl Note {
    pub fn new(step: usize, len: usize, pitch: usize, vel: f64) -> Note {
        Note { step: step % STEPS, len: len.clamp(1, STEPS), pitch: pitch.min(PITCHES - 1), vel: vel.clamp(0.0, 1.0) }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Track {
    pub name: String,
    pub wave: Wave,
    /// dBFS; None = muted
    pub level_db: Option<f64>,
    /// Drums only: the kick's pitch, the snare's body, the hats' high-pass (Hz)
    pub tune_hz: f64,
    /// Drums only: time to fall 60 dB (ms)
    pub decay_ms: f64,
    pub notes: Vec<Note>,
}

impl Track {
    pub fn new(name: &str, wave: Wave, level_db: f64) -> Track {
        let (tune_hz, decay_ms) = wave.drum_defaults();
        Track { name: name.into(), wave, level_db: Some(level_db), tune_hz, decay_ms, notes: Vec::new() }
    }

    /// A new wave; a drum it was not already takes that drum's tune and decay.
    pub fn set_wave(&mut self, wave: Wave) {
        if wave != self.wave {
            self.wave = wave;
            (self.tune_hz, self.decay_ms) = wave.drum_defaults();
        }
    }

    /// Sets a drum's tune and decay inside their ranges (a tone keeps 0, 0).
    pub fn set_drum(&mut self, tune_hz: Option<f64>, decay_ms: Option<f64>) {
        if !self.wave.is_drum() {
            return;
        }
        let (lo, hi) = self.wave.tune_range();
        if let Some(t) = tune_hz {
            self.tune_hz = t.clamp(lo, hi);
        }
        if let Some(d) = decay_ms {
            self.decay_ms = d.clamp(10.0, 2000.0);
        }
    }

    /// Adds a note there, or takes away the note that covers that step and pitch.
    pub fn toggle(&mut self, step: usize, pitch: usize, len: usize) {
        let covers = |n: &Note| n.pitch == pitch && (step + STEPS - n.step) % STEPS < n.len;
        if let Some(i) = self.notes.iter().position(covers) {
            self.notes.remove(i);
        } else {
            self.notes.push(Note::new(step, len, pitch, 0.8));
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Song {
    pub bpm: f64,
    /// MIDI note of pitch 0 (36 = C2: the roll is C2 … B5)
    pub base_midi: u8,
    pub tracks: Vec<Track>,
    /// The seed it was generated from (0: written by hand)
    pub seed: u64,
}

impl Default for Song {
    fn default() -> Self {
        Song::generate(1)
    }
}

/// xorshift64*
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545_f491_4f6c_dd1d)
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n.max(1) as u64) as usize
    }
    fn chance(&mut self, p: f64) -> bool {
        (self.next() >> 11) as f64 / (1u64 << 53) as f64 <= p
    }
}

const MAJOR: [usize; 7] = [0, 2, 4, 5, 7, 9, 11];
const MINOR: [usize; 7] = [0, 2, 3, 5, 7, 8, 10];
/// Progressions as scale degrees (0 = I), one chord a bar.
const PROGRESSIONS: [[usize; 4]; 6] = [[0, 4, 5, 3], [5, 3, 0, 4], [0, 5, 3, 4], [0, 3, 4, 3], [0, 3, 5, 4], [3, 4, 0, 0]];

impl Song {
    /// An empty song (8 named tracks, no notes): four tones, then a kit of four drums.
    pub fn empty() -> Song {
        let t = |n, w, l| Track::new(n, w, l);
        Song {
            bpm: 120.0,
            base_midi: 36,
            seed: 0,
            tracks: vec![
                t("Bass", Wave::Saw, -6.0),
                t("Arp", Wave::Square, -12.0),
                t("Pad", Wave::Sine, -12.0),
                t("Melody", Wave::Pluck, -4.0),
                t("Kick", Wave::Kick, -6.0),
                t("Snare", Wave::Snare, -10.0),
                t("Closed hat", Wave::HatClosed, -16.0),
                t("Open hat", Wave::HatOpen, -18.0),
            ],
        }
    }

    /// An 8-channel song from `seed`: a key, major or minor, a 4-chord progression, and
    /// one part per channel.
    pub fn generate(seed: u64) -> Song {
        let mut r = Rng(seed.wrapping_mul(0x9e37_79b9_7f4a_7c15) | 1);
        for _ in 0..4 {
            r.next();
        }
        let mut s = Song::empty();
        s.seed = seed;
        s.bpm = [96.0, 108.0, 120.0, 128.0][r.below(4)];
        let key = r.below(12);
        let scale = if r.chance(0.5) { MAJOR } else { MINOR };
        let prog = PROGRESSIONS[r.below(PROGRESSIONS.len())];
        // A scale degree (may run past 7) as a pitch on the roll in `octave`; past the top of the
        // roll it folds down an octave (the same note, not the top key over and over)
        let deg = |d: usize, octave: usize| -> usize {
            let mut p = key + scale[d % 7] + 12 * (d / 7) + 12 * octave;
            while p >= PITCHES {
                p -= 12;
            }
            p
        };
        let triad = |root: usize| [root, root + 2, root + 4];
        // The groove, the same every bar: kick, hats in eighths or sixteenths, open hats on off-beats
        let kick: &[usize] = [&[0usize, 4, 8, 12][..], &[0, 6, 8, 11][..], &[0, 7, 10][..]][r.below(3)];
        let hat_every = if r.chance(0.5) { 1 } else { 2 };
        let open: &[usize] = [&[2usize, 6, 10, 14][..], &[14][..], &[6, 14][..]][r.below(3)];
        let fill = r.chance(0.6);
        for (bar, &root) in prog.iter().enumerate() {
            let b0 = bar * STEPS_PER_BAR;
            let ch = triad(root);
            // 1 Bass: root on 1 and the and-of-2, fifth on 4
            let tb = &mut s.tracks[0].notes;
            tb.push(Note::new(b0, 3, deg(root, 0), 1.0));
            tb.push(Note::new(b0 + 6, 2, deg(root, 0), 0.8));
            tb.push(Note::new(b0 + 12, 3, deg(root + 4, 0), 0.9));
            // 2 Arp: sixteenths up through the chord, two octaves
            let up: Vec<usize> = (0..6).map(|i| deg(ch[i % 3] + 7 * (i / 3), 2)).collect();
            for i in 0..STEPS_PER_BAR {
                s.tracks[1].notes.push(Note::new(b0 + i, 1, up[i % up.len()], if i % 4 == 0 { 0.9 } else { 0.6 }));
            }
            // 3 Pad: the whole chord, held
            for &t in &ch {
                s.tracks[2].notes.push(Note::new(b0, STEPS_PER_BAR, deg(t, 1), 0.6));
            }
            // 4 Melody: a walk on the scale from a chord tone, eighths and quarters, rests
            let mut d = ch[r.below(3)] + 7;
            let mut i = 0;
            while i < STEPS_PER_BAR {
                let len = if r.chance(0.35) { 4 } else { 2 };
                if r.chance(0.8) {
                    s.tracks[3].notes.push(Note::new(b0 + i, len, deg(d, 2), 0.75));
                }
                d = match r.below(4) {
                    0 => d.saturating_sub(1).max(7),
                    1 => d + 1,
                    2 => d.saturating_sub(2).max(7),
                    _ => d + 2,
                }
                .min(7 + 9);
                i += len;
            }
            // 5-8 Drums (hits: pitch 0)
            let last = bar == BARS - 1;
            for &st in kick {
                s.tracks[4].notes.push(Note::new(b0 + st, 1, 0, if st % 4 == 0 { 1.0 } else { 0.8 }));
            }
            for &st in &[4usize, 12] {
                s.tracks[5].notes.push(Note::new(b0 + st, 1, 0, 1.0));
            }
            if last && fill {
                for (st, vel) in [(13usize, 0.55), (14, 0.7), (15, 0.85)] {
                    s.tracks[5].notes.push(Note::new(b0 + st, 1, 0, vel));
                }
            } else if r.chance(0.3) {
                s.tracks[5].notes.push(Note::new(b0 + 7, 1, 0, 0.35));
            }
            for st in (0..STEPS_PER_BAR).step_by(hat_every) {
                if !open.contains(&st) {
                    s.tracks[6].notes.push(Note::new(b0 + st, 1, 0, if st % 4 == 0 { 0.9 } else { 0.55 }));
                }
            }
            for &st in open {
                s.tracks[7].notes.push(Note::new(b0 + st, 1, 0, 0.7));
            }
        }
        s
    }

    /// Samples per sixteenth step at `rate`.
    pub fn samples_per_step(&self, rate: f64) -> f64 {
        rate * 60.0 / self.bpm.clamp(20.0, 300.0) / 4.0
    }

    /// Hz of a roll pitch.
    pub fn hz(&self, pitch: usize) -> f64 {
        440.0 * 2f64.powf((self.base_midi as f64 + pitch as f64 - 69.0) / 12.0)
    }
}

#[derive(Clone, Debug)]
struct Voice {
    /// The wave it started with
    kind: Wave,
    hz: f64,
    phase: f64,
    vel: f64,
    /// samples until release
    gate: u64,
    env: f64,
    releasing: bool,
    /// pluck: its own decay
    age: u64,
    /// Drums: the hit's own state
    drum: Option<Box<Hit>>,
}

/// TR-808 hi-hat oscillator ratios (205.3, 304.4, 369.6, 522.7, 540, 800 Hz) over the first.
const HAT_RATIOS: [f64; 6] = [1.0, 1.4827, 1.8003, 2.5460, 2.6303, 3.8967];

/// A two-pole high-pass (RBJ cookbook).
#[derive(Clone, Debug, Default)]
struct HighPass {
    b: [f64; 3],
    a: [f64; 2],
    x: [f64; 2],
    y: [f64; 2],
}

impl HighPass {
    fn new(hz: f64, q: f64, rate: f64) -> HighPass {
        let w = std::f64::consts::TAU * hz.min(rate * 0.45) / rate;
        let (sn, cs) = w.sin_cos();
        let al = sn / (2.0 * q);
        let a0 = 1.0 + al;
        HighPass {
            b: [(1.0 + cs) / 2.0 / a0, -(1.0 + cs) / a0, (1.0 + cs) / 2.0 / a0],
            a: [-2.0 * cs / a0, (1.0 - al) / a0],
            ..Default::default()
        }
    }
    fn run(&mut self, x: f64) -> f64 {
        let y = self.b[0] * x + self.b[1] * self.x[0] + self.b[2] * self.x[1] - self.a[0] * self.y[0] - self.a[1] * self.y[1];
        self.x = [x, self.x[0]];
        self.y = [y, self.y[0]];
        y
    }
}

/// One drum hit: its tune and decay as they were when it struck.
#[derive(Clone, Debug)]
struct Hit {
    tune: f64,
    /// seconds to -60 dB
    decay: f64,
    phases: [f64; 6],
    noise: u64,
    hp: HighPass,
    /// 1, falling fast once a closed hat chokes it
    choke: f64,
    choking: bool,
}

impl Hit {
    fn new(kind: Wave, tune: f64, decay_ms: f64, rate: f64, seed: u64) -> Hit {
        let hp = match kind {
            Wave::Snare => HighPass::new(1800.0, 0.7, rate),
            _ => HighPass::new(tune, 0.9, rate),
        };
        Hit { tune, decay: (decay_ms / 1000.0).max(0.005), phases: [0.0; 6], noise: seed | 1, hp, choke: 1.0, choking: false }
    }

    /// White noise, -1 … 1
    fn noise(&mut self) -> f64 {
        let mut x = self.noise;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.noise = x;
        (x >> 11) as f64 / (1u64 << 52) as f64 - 1.0
    }

    /// The next sample `t` seconds in; None once it has died away.
    fn next(&mut self, kind: Wave, t: f64, rate: f64) -> Option<f64> {
        use std::f64::consts::TAU;
        let env = (-6.907_755 * t / self.decay).exp();
        if self.choking {
            self.choke *= (-1.0 / (0.004 * rate)).exp();
        }
        if env * self.choke < 1e-4 {
            return None;
        }
        let s = match kind {
            Wave::Kick => {
                let f = self.tune * (1.0 + 3.0 * (-t / 0.012).exp());
                self.phases[0] = (self.phases[0] + f / rate) % 1.0;
                let click = self.noise() * (-t / 0.0015).exp() * 0.25;
                ((TAU * self.phases[0]).sin() + click) * env
            }
            Wave::Snare => {
                self.phases[0] = (self.phases[0] + self.tune / rate) % 1.0;
                self.phases[1] = (self.phases[1] + self.tune * 1.47 / rate) % 1.0;
                let body = (0.6 * (TAU * self.phases[0]).sin() + 0.4 * (TAU * self.phases[1]).sin()) * (-6.907_755 * t / (self.decay * 0.5)).exp();
                let n = self.noise();
                let snares = self.hp.run(n) * env;
                0.55 * body + 0.75 * snares
            }
            _ => {
                // Six squares a little apart, and noise, through a high-pass at the tune
                let f0 = 205.3 * self.tune / 8000.0;
                let mut m = 0.0;
                for (ph, r) in self.phases.iter_mut().zip(HAT_RATIOS) {
                    *ph = (*ph + f0 * r / rate) % 1.0;
                    m += if *ph < 0.5 { 1.0 } else { -1.0 };
                }
                let n = self.noise();
                let x = m / 6.0 * 0.6 + n * 0.5;
                // A short attack so the front is not a step
                self.hp.run(x) * env * (t / 0.0005).min(1.0) * 1.6
            }
        };
        Some(s * self.choke)
    }
}

/// Plays a song on a loop, one track per channel.
pub struct ArpSynth {
    pub song: Song,
    rate: f64,
    /// samples since the song started
    pos: u64,
    voices: Vec<Vec<Voice>>,
    attack: f64,
    release: f64,
    /// Seeds each drum hit's noise
    hits: u64,
}

impl ArpSynth {
    pub fn new(song: Song, rate: f64) -> ArpSynth {
        ArpSynth {
            song,
            rate,
            pos: 0,
            voices: vec![Vec::new(); TRACKS],
            attack: 1.0 / (0.004 * rate),
            release: 1.0 / (0.05 * rate),
            hits: 0x2545_f491_4f6c_dd1d,
        }
    }

    /// The step being played (for a playhead).
    pub fn step(&self) -> usize {
        (self.pos as f64 / self.song.samples_per_step(self.rate)) as usize % STEPS
    }

    /// Takes a new song; voices sounding carry on into it.
    pub fn set_song(&mut self, song: Song) {
        self.song = song;
    }

    /// `n` frames into `out` (planar, TRACKS channels).
    pub fn fill(&mut self, out: &mut Vec<Vec<f64>>, n: usize) {
        out.resize(TRACKS, Vec::new());
        for ch in out.iter_mut() {
            ch.clear();
            ch.resize(n, 0.0);
        }
        let sps = self.song.samples_per_step(self.rate);
        let gains: Vec<f64> = self.song.tracks.iter().map(|t| t.level_db.map(|d| 10f64.powf(d / 20.0)).unwrap_or(0.0)).collect();
        for i in 0..n {
            // A step starts on this sample: its notes begin
            let p = self.pos as f64;
            let step_now = (p / sps).floor();
            if (p - step_now * sps) < 1.0 {
                let step = step_now as usize % STEPS;
                for (t, tr) in self.song.tracks.iter().enumerate().take(TRACKS) {
                    for nt in tr.notes.iter().filter(|nt| nt.step == step) {
                        if tr.wave == Wave::HatClosed {
                            // A closed hat chokes every open one ringing
                            for (u, other) in self.song.tracks.iter().enumerate().take(TRACKS) {
                                if other.wave == Wave::HatOpen {
                                    for h in self.voices[u].iter_mut().filter_map(|v| v.drum.as_mut()) {
                                        h.choking = true;
                                    }
                                }
                            }
                        }
                        self.hits = self.hits.wrapping_add(0x9e37_79b9_7f4a_7c15);
                        self.voices[t].push(Voice {
                            kind: tr.wave,
                            hz: self.song.hz(nt.pitch),
                            phase: 0.0,
                            vel: nt.vel,
                            gate: (nt.len as f64 * sps * 0.92) as u64,
                            env: 0.0,
                            releasing: false,
                            age: 0,
                            drum: tr.wave.is_drum().then(|| Box::new(Hit::new(tr.wave, tr.tune_hz, tr.decay_ms, self.rate, self.hits))),
                        });
                    }
                }
            }
            for t in 0..TRACKS {
                let mut acc = 0.0;
                for v in self.voices[t].iter_mut() {
                    if let Some(h) = v.drum.as_mut() {
                        match h.next(v.kind, v.age as f64 / self.rate, self.rate) {
                            Some(x) => acc += x * v.vel,
                            None => v.releasing = true,
                        }
                        v.age += 1;
                        continue;
                    }
                    let wave = v.kind;
                    if v.gate == 0 {
                        v.releasing = true;
                    } else {
                        v.gate -= 1;
                    }
                    v.env = if v.releasing { (v.env - self.release).max(0.0) } else { (v.env + self.attack).min(1.0) };
                    let dp = v.hz / self.rate;
                    let mut s = wave.at(v.phase, dp) * v.env * v.vel;
                    if wave == Wave::Pluck {
                        s *= (-(v.age as f64) / (0.18 * self.rate)).exp();
                    }
                    acc += s;
                    v.phase = (v.phase + dp) % 1.0;
                    v.age += 1;
                }
                self.voices[t].retain(|v| !(v.releasing && (v.env <= 0.0 || v.drum.is_some())));
                // Headroom for chords, then a soft ceiling
                let y = acc * 0.7 * gains.get(t).copied().unwrap_or(0.0);
                out[t][i] = y.tanh();
            }
            self.pos += 1;
            // Wrap at the song's end, on a whole number of steps
            if self.pos as f64 >= sps * STEPS as f64 {
                self.pos = 0;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generated_songs_fill_every_channel() {
        for seed in 1..20 {
            let s = Song::generate(seed);
            assert_eq!(s.tracks.len(), TRACKS);
            for t in &s.tracks {
                assert!(!t.notes.is_empty(), "seed {seed}: {} has notes", t.name);
                assert!(t.notes.iter().all(|n| n.step < STEPS && n.pitch < PITCHES && n.len >= 1));
            }
        }
        assert_eq!(Song::generate(7), Song::generate(7), "same seed, same song");
        assert_ne!(Song::generate(7), Song::generate(8));
    }

    #[test]
    fn plays_eight_channels_in_time() {
        let mut a = ArpSynth::new(Song::generate(3), 48000.0);
        let mut out = Vec::new();
        let sps = a.song.samples_per_step(48000.0) as usize;
        let mut peaks = [0f64; TRACKS];
        // one bar
        for _ in 0..(16 * sps / 256 + 1) {
            a.fill(&mut out, 256);
            for (c, ch) in out.iter().enumerate() {
                peaks[c] = peaks[c].max(ch.iter().fold(0.0, |m, v| m.max(v.abs())));
                assert!(ch.iter().all(|v| v.abs() <= 1.0));
            }
        }
        for (c, p) in peaks.iter().enumerate() {
            assert!(*p > 0.01, "channel {} silent", c + 1);
        }
        assert!(a.step() >= 15 || a.step() == 0, "a bar in: step {}", a.step());
    }

    #[test]
    fn muted_track_is_silent_and_toggle_edits() {
        let mut s = Song::generate(2);
        s.tracks[0].level_db = None;
        let mut a = ArpSynth::new(s, 48000.0);
        let mut out = Vec::new();
        a.fill(&mut out, 4800);
        assert!(out[0].iter().all(|v| *v == 0.0));
        let mut t = Track::new("x", Wave::Sine, -6.0);
        t.toggle(4, 12, 4);
        assert_eq!(t.notes, vec![Note::new(4, 4, 12, 0.8)]);
        t.toggle(6, 12, 1); // inside it: removes
        assert!(t.notes.is_empty());
        assert!((Song::empty().hz(33) - 440.0).abs() < 1e-9, "pitch 33 above C2 is A4");
        assert_eq!(Wave::parse("PLUCK"), Some(Wave::Pluck));
        assert_eq!(Wave::parse("hat_open"), Some(Wave::HatOpen));
    }

    /// Peak and RMS of one channel over `n` samples of a song.
    fn render(song: Song, ch: usize, n: usize) -> (f64, f64, Vec<f64>) {
        let mut a = ArpSynth::new(song, 48000.0);
        let mut out = Vec::new();
        let mut all = Vec::new();
        while all.len() < n {
            a.fill(&mut out, 256);
            all.extend_from_slice(&out[ch]);
        }
        let peak = all.iter().fold(0f64, |m, v| m.max(v.abs()));
        let rms = (all.iter().map(|v| v * v).sum::<f64>() / all.len() as f64).sqrt();
        (peak, rms, all)
    }

    fn one_drum(wave: Wave, steps: &[usize]) -> Song {
        let mut s = Song::empty();
        for t in s.tracks.iter_mut() {
            t.notes.clear();
        }
        let tr = &mut s.tracks[4];
        tr.set_wave(wave);
        tr.level_db = Some(0.0);
        for &st in steps {
            tr.notes.push(Note::new(st, 1, 0, 1.0));
        }
        s
    }

    #[test]
    fn drums_strike_and_die_away() {
        for w in Wave::DRUMS {
            let (peak, rms, all) = render(one_drum(w, &[0]), 4, 48000);
            assert!(peak > 0.1 && peak < 1.0, "{w:?} peak {peak}");
            assert!(rms > 0.001, "{w:?} rms {rms}");
            // Gone by its decay (and a little): the tail is silent
            let (_, dec) = w.drum_defaults();
            let end = ((dec / 1000.0 * 1.4) * 48000.0) as usize;
            assert!(all[end..all.len().min(end + 2000)].iter().all(|v| v.abs() < 1e-3), "{w:?} rings past its decay");
        }
        // Tune moves a kick: more zero crossings when it is higher
        let crossings = |tune: f64| {
            let mut s = one_drum(Wave::Kick, &[0]);
            s.tracks[4].set_drum(Some(tune), None);
            let (_, _, all) = render(s, 4, 9600);
            all[2400..].windows(2).filter(|w| w[0] < 0.0 && w[1] >= 0.0).count()
        };
        assert!(crossings(100.0) > crossings(40.0) + 5);
        let mut t = Track::new("x", Wave::Kick, -6.0);
        t.set_drum(Some(5.0), Some(1e6));
        assert_eq!((t.tune_hz, t.decay_ms), (20.0, 2000.0), "clamped");
        t.set_wave(Wave::HatOpen);
        assert_eq!((t.tune_hz, t.decay_ms), Wave::HatOpen.drum_defaults());
    }

    #[test]
    fn closed_hat_chokes_the_open_hat() {
        let mut s = one_drum(Wave::HatOpen, &[0]);
        let (_, _, free) = render(s.clone(), 4, 48000);
        s.tracks[5].set_wave(Wave::HatClosed);
        s.tracks[5].notes.push(Note::new(1, 1, 0, 1.0));
        let (_, _, choked) = render(s, 4, 48000);
        let sps = Song::empty().samples_per_step(48000.0) as usize;
        let tail = |v: &[f64]| v[sps + 1500..sps + 6000].iter().fold(0f64, |m, x| m.max(x.abs()));
        assert!(tail(&free) > 0.02, "the open hat rings on its own");
        assert!(tail(&choked) < 1e-3, "and stops when a closed hat strikes: {}", tail(&choked));
    }
}
