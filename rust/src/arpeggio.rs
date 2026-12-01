// Copyright (c) 2026 Ward-Beck Systems (Ward-Beck.ca). All rights reserved.
//! ABS-1 Bit Spitter arpeggio: an 8-channel song. Each channel is one track, a keyboard
//! note roll 4 bars long (64 sixteenth steps) and 4 octaves high (48 semitones from
//! `base_midi`), like a miniature Pro Tools MIDI editor. A song can be written note by
//! note, or generated from a chord progression (`Song::generate`): bass, two arpeggios,
//! two pad voices, a melody, a sparkle arpeggio and chord stabs, one per channel.
//!
//! `ArpSynth` plays a song on a loop: every track's notes are voices with a short attack
//! and release (no clicks), in the track's wave, at its level.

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
}

impl Wave {
    pub const ALL: [Wave; 5] = [Wave::Sine, Wave::Triangle, Wave::Saw, Wave::Square, Wave::Pluck];

    pub fn name(self) -> &'static str {
        match self {
            Wave::Sine => "sine",
            Wave::Triangle => "triangle",
            Wave::Saw => "saw",
            Wave::Square => "square",
            Wave::Pluck => "pluck",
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
    pub notes: Vec<Note>,
}

impl Track {
    pub fn new(name: &str, wave: Wave, level_db: f64) -> Track {
        Track { name: name.into(), wave, level_db: Some(level_db), notes: Vec::new() }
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
    /// An empty song (8 named tracks, no notes).
    pub fn empty() -> Song {
        let t = |n, w, l| Track::new(n, w, l);
        Song {
            bpm: 120.0,
            base_midi: 36,
            seed: 0,
            tracks: vec![
                t("Bass", Wave::Saw, -6.0),
                t("Arp up", Wave::Square, -12.0),
                t("Arp down", Wave::Triangle, -8.0),
                t("Pad 3rd", Wave::Sine, -10.0),
                t("Pad 5th", Wave::Sine, -10.0),
                t("Melody", Wave::Pluck, -4.0),
                t("Sparkle", Wave::Sine, -12.0),
                t("Stabs", Wave::Saw, -14.0),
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
        // A scale degree (may run past 7) as a pitch on the roll in `octave`
        let deg = |d: usize, octave: usize| -> usize { (key + scale[d % 7] + 12 * (d / 7) + 12 * octave).min(PITCHES - 1) };
        let triad = |root: usize| [root, root + 2, root + 4];
        for (bar, &root) in prog.iter().enumerate() {
            let b0 = bar * STEPS_PER_BAR;
            let ch = triad(root);
            // 1 Bass: root on 1 and the and-of-2, fifth on 4
            let tb = &mut s.tracks[0].notes;
            tb.push(Note::new(b0, 3, deg(root, 0), 1.0));
            tb.push(Note::new(b0 + 6, 2, deg(root, 0), 0.8));
            tb.push(Note::new(b0 + 12, 3, deg(root + 4, 0), 0.9));
            // 2 Arp up: sixteenths through the chord, two octaves
            let up: Vec<usize> = (0..6).map(|i| deg(ch[i % 3] + 7 * (i / 3), 2)).collect();
            for i in 0..STEPS_PER_BAR {
                s.tracks[1].notes.push(Note::new(b0 + i, 1, up[i % up.len()], if i % 4 == 0 { 0.9 } else { 0.6 }));
            }
            // 3 Arp down: eighths, top down
            for i in 0..8 {
                s.tracks[2].notes.push(Note::new(b0 + 2 * i, 2, deg(ch[2 - i % 3], 1 + (i / 3) % 2), 0.7));
            }
            // 4, 5 Pads: the chord's third and fifth, held
            s.tracks[3].notes.push(Note::new(b0, STEPS_PER_BAR, deg(ch[1], 1), 0.6));
            s.tracks[4].notes.push(Note::new(b0, STEPS_PER_BAR, deg(ch[2], 1), 0.6));
            // 6 Melody: a walk on the scale from a chord tone, eighths and quarters, rests
            let mut d = ch[r.below(3)] + 7;
            let mut i = 0;
            while i < STEPS_PER_BAR {
                let len = if r.chance(0.35) { 4 } else { 2 };
                if r.chance(0.8) {
                    s.tracks[5].notes.push(Note::new(b0 + i, len, deg(d, 2), 0.75));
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
            // 7 Sparkle: sixteenths on chord tones, top octave, sparse
            for i in 0..STEPS_PER_BAR {
                if r.chance(0.45) {
                    s.tracks[6].notes.push(Note::new(b0 + i, 1, deg(ch[r.below(3)], 3), 0.5));
                }
            }
            // 8 Stabs: the whole chord on the off-beats
            for &st in &[2usize, 7, 10, 15] {
                if r.chance(0.7) {
                    for &t in &ch {
                        s.tracks[7].notes.push(Note::new(b0 + st, 1, deg(t, 2), 0.6));
                    }
                }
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
    hz: f64,
    phase: f64,
    vel: f64,
    /// samples until release
    gate: u64,
    env: f64,
    releasing: bool,
    /// pluck: its own decay
    age: u64,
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
                        self.voices[t].push(Voice {
                            hz: self.song.hz(nt.pitch),
                            phase: 0.0,
                            vel: nt.vel,
                            gate: (nt.len as f64 * sps * 0.92) as u64,
                            env: 0.0,
                            releasing: false,
                            age: 0,
                        });
                    }
                }
            }
            for t in 0..TRACKS {
                let wave = self.song.tracks.get(t).map(|x| x.wave).unwrap_or(Wave::Sine);
                let mut acc = 0.0;
                for v in self.voices[t].iter_mut() {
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
                self.voices[t].retain(|v| !(v.releasing && v.env <= 0.0));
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
        // Track 7 (sparkle) is random and may sit out a bar; the rest always play
        for (c, p) in peaks.iter().enumerate().filter(|(c, _)| *c != 6) {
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
    }
}
