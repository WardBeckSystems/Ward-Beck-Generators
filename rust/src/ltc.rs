// Copyright (c) 2026 Ward-Beck Systems (Ward-Beck.com - Ward-Beck.ca). All rights reserved.
//! SMPTE ST 12-1 linear timecode (LTC) as PCM: the 80-bit word, biphase mark, 29.97 / 59.94 drop frame.
//!
//! Every sample is a pure function of its time of day (no state carried between blocks): the
//! generator is given a sample's position as samples since midnight and works out the frame,
//! the bit and the phase inside the bit from exact integer ratios. So frame 00 bit 0 sits on
//! every second boundary of the reference (at the integer rates), two generators of the same
//! rate fed the same clock are sample-identical, and nothing drifts block to block.
//!
//! The word (ST 12-1, bit 0 first): frame units 0-3, frame tens 8-9, drop frame 10, colour
//! frame 11, seconds units 16-19, tens 24-26, minutes units 32-35, tens 40-42, hours units
//! 48-51, tens 56-57; user bits in the eight groups 4, 12, 20, 28, 36, 44, 52, 60; binary
//! group flags; the biphase phase correction (bit 27 at 24 / 30 / 60, bit 59 at 25 and its
//! multiples) set so every word has an even number of zeros, and the sync word 64-79
//! (0011 1111 1111 1101).
//!
//! Biphase mark: every bit cell starts with a transition, a 1 has a second one half way. With
//! the phase correction every word starts at the same level, so a sample's level is the
//! parity of the transitions before it in its word. Each output sample is the mean of 8 sub
//! samples across its own interval (a box filter: the edges are slewed over a sample, about
//! 21 µs at 48 kHz, inside ST 12-1's 25 ± 5 µs rise time) at half scale (-6 dBFS).

/// One LTC rate: the XTM's model number (TC24 …), frames a second as a ratio, drop frame.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rate {
    pub key: &'static str,
    pub model: &'static str,
    pub num: u64,
    pub den: u64,
    pub drop: bool,
}

impl Rate {
    /// The labels' frames a second (30 for 29.97).
    pub fn nominal(&self) -> u64 {
        self.num.div_ceil(self.den)
    }
    pub fn fps(&self) -> f64 {
        self.num as f64 / self.den as f64
    }
    /// "29.97 DF", "25".
    pub fn name(&self) -> String {
        let f = self.fps();
        let n = if f.fract() == 0.0 { format!("{f:.0}") } else { format!("{f:.2}") };
        if self.drop { format!("{n} DF") } else { n }
    }
}

/// The seven rates (user, 2026-12-06: "TC24 TC25 TC29 TC30 TC59 TC60 TC100").
pub const RATES: [Rate; 7] = [
    Rate { key: "24", model: "TC24", num: 24, den: 1, drop: false },
    Rate { key: "25", model: "TC25", num: 25, den: 1, drop: false },
    Rate { key: "29df", model: "TC29", num: 30000, den: 1001, drop: true },
    Rate { key: "30", model: "TC30", num: 30, den: 1, drop: false },
    Rate { key: "59df", model: "TC59", num: 60000, den: 1001, drop: true },
    Rate { key: "60", model: "TC60", num: 60, den: 1, drop: false },
    Rate { key: "100", model: "TC100", num: 100, den: 1, drop: false },
];

pub const DAY_S: u64 = 86_400;
/// Half scale: -6 dBFS.
pub const LEVEL: f64 = 0.5;
const SUB: u64 = 8;

/// A timecode label.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Tc {
    pub h: u32,
    pub m: u32,
    pub s: u32,
    pub f: u32,
}

impl std::fmt::Display for Tc {
    fn fmt(&self, w: &mut std::fmt::Formatter) -> std::fmt::Result {
        write!(w, "{:02}:{:02}:{:02}:{:02}", self.h, self.m, self.s, self.f)
    }
}

/// The label of real frame `n` since midnight (drop frame: 2 labels a minute dropped at 29.97, 4 at 59.94, but not
/// on the tenth minutes).
pub fn label(r: &Rate, n: u64) -> Tc {
    let fps = r.nominal();
    let n = if r.drop {
        let d = fps / 15; // 2 at 30, 4 at 60
        let per10 = fps * 600 - 9 * d; // real frames in ten minutes
        let per1 = fps * 60 - d; // in a dropped minute
        let (tens, rem) = (n / per10, n % per10);
        let extra = if rem < d { 0 } else { d * ((rem - d) / per1) };
        n + 9 * d * tens + extra
    } else {
        n
    };
    let f = n % fps;
    let s = n / fps;
    Tc { h: ((s / 3600) % 24) as u32, m: ((s / 60) % 60) as u32, s: (s % 60) as u32, f: f as u32 }
}

/// The 80 bits of a word (bit 0 first).
pub fn word(r: &Rate, tc: Tc) -> [bool; 80] {
    let mut b = [false; 80];
    let mut put = |at: usize, n: usize, v: u32| (0..n).for_each(|i| b[at + i] = v >> i & 1 == 1);
    put(0, 4, tc.f % 10);
    put(8, 2, tc.f / 10);
    put(16, 4, tc.s % 10);
    put(24, 3, tc.s / 10);
    put(32, 4, tc.m % 10);
    put(40, 3, tc.m / 10);
    put(48, 4, tc.h % 10);
    put(56, 2, tc.h / 10);
    b[10] = r.drop;
    // sync word 0011 1111 1111 1101
    for (i, v) in [0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1].iter().enumerate() {
        b[64 + i] = *v == 1;
    }
    let corr = if r.nominal() % 25 == 0 { 59 } else { 27 };
    let ones = b.iter().filter(|x| **x).count();
    b[corr] = ones % 2 == 1; // an even number of ones (and of zeros) in the word
    b
}

/// One generator's sample source: rate, PCM rate, and the frame it last built (a word is built once per frame).
pub struct Ltc {
    pub rate: Rate,
    pub sample_rate: u64,
    frame: u64,
    bits: [bool; 80],
    /// the level before each bit cell (biphase transitions so far in the word)
    starts: [bool; 80],
}

impl Ltc {
    pub fn new(rate: Rate, sample_rate: u32) -> Self {
        let mut l = Ltc { rate, sample_rate: sample_rate as u64, frame: u64::MAX, bits: [false; 80], starts: [false; 80] };
        l.build(0);
        l
    }

    fn build(&mut self, frame: u64) {
        self.frame = frame;
        self.bits = word(&self.rate, label(&self.rate, frame));
        let mut lvl = false;
        for i in 0..80 {
            lvl = !lvl; // the cell's opening transition
            self.starts[i] = lvl;
            if self.bits[i] {
                lvl = !lvl;
            }
        }
    }

    /// The level (±1) at sub-sample position `p` (units of 1 / (sample_rate · SUB) s since midnight).
    fn level(&mut self, p: u64) -> f64 {
        // bit cells since midnight = p · fps · 80 / (sample_rate · SUB), as an exact ratio
        let den = self.sample_rate * SUB * self.rate.den;
        let num = p as u128 * (self.rate.num * 80) as u128;
        let cell = (num / den as u128) as u64;
        let half = (num % den as u128) * 2 >= den as u128;
        let (frame, bit) = (cell / 80, (cell % 80) as usize);
        if frame != self.frame {
            self.build(frame);
        }
        let lvl = self.starts[bit] ^ (half && self.bits[bit]);
        if lvl { LEVEL } else { -LEVEL }
    }

    /// `out.len()` samples starting at sample `day_sample` since midnight (wraps at midnight).
    pub fn fill(&mut self, day_sample: u64, out: &mut [f64]) {
        let day = DAY_S * self.sample_rate;
        for (i, o) in out.iter_mut().enumerate() {
            let s = (day_sample + i as u64) % day;
            let mut acc = 0.0;
            for k in 0..SUB {
                acc += self.level(s * SUB + k);
            }
            *o = acc / SUB as f64;
        }
    }

    /// The label at sample `day_sample` since midnight.
    pub fn label_at(&self, day_sample: u64) -> Tc {
        let n = (day_sample % (DAY_S * self.sample_rate)) as u128 * self.rate.num as u128 / (self.sample_rate * self.rate.den) as u128;
        label(&self.rate, n as u64)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(key: &str) -> Rate {
        *RATES.iter().find(|r| r.key == key).unwrap()
    }

    #[test]
    fn drop_frame_labels() {
        let df = r("29df");
        assert_eq!(label(&df, 1799).to_string(), "00:00:59:29");
        assert_eq!(label(&df, 1800).to_string(), "00:01:00:02"); // 00 and 01 dropped
        assert_eq!(label(&df, 17982).to_string(), "00:10:00:00"); // not on the tenth minute
        assert_eq!(label(&df, 107892).to_string(), "01:00:00:00"); // 108 frames an hour
        let df60 = r("59df");
        assert_eq!(label(&df60, 3600).to_string(), "00:01:00:04");
        assert_eq!(label(&r("25"), 25 * 3661 + 7).to_string(), "01:01:01:07");
    }

    #[test]
    fn word_sync_and_even_parity() {
        for rate in RATES {
            let b = word(&rate, Tc { h: 23, m: 59, s: 59, f: (rate.nominal() - 1) as u32 });
            let sync: String = b[64..].iter().map(|x| if *x { '1' } else { '0' }).collect();
            assert_eq!(sync, "0011111111111101");
            assert_eq!(b.iter().filter(|x| !**x).count() % 2, 0, "{}", rate.key);
            assert_eq!(b[10], rate.drop);
        }
    }

    #[test]
    fn frames_start_on_the_second_and_the_same_level() {
        // integer rates: the sample at a second boundary opens frame 00 bit 0, at the word's opening level
        for rate in RATES.iter().filter(|r| !r.drop) {
            let mut g = Ltc::new(*rate, 48000);
            let at = 48000 * 3723; // 01:02:03
            assert_eq!(g.label_at(at).to_string(), "01:02:03:00");
            let mut a = [0.0; 4];
            g.fill(at, &mut a);
            let mut b = [0.0; 4];
            g.fill(at + 48000, &mut b);
            assert_eq!(a[0].signum(), b[0].signum());
            assert!(a.iter().all(|v| v.abs() <= LEVEL + 1e-12));
        }
    }

    /// A reader's view: edges → half / whole cells → bits → the sync word → the label.
    fn decode(v: &[f64], rate: &Rate, sr: f64) -> Vec<String> {
        let cell = sr / (rate.fps() * 80.0);
        let mut edges = vec![];
        for i in 1..v.len() {
            if v[i - 1].signum() != v[i].signum() {
                edges.push(i as f64);
            }
        }
        let mut bits = vec![];
        let mut k = 1;
        while k < edges.len() {
            let d = edges[k] - edges[k - 1];
            if d < cell * 0.75 {
                bits.push(true);
                k += 2;
            } else {
                bits.push(false);
                k += 1;
            }
        }
        let sync = [false, false, true, true, true, true, true, true, true, true, true, true, true, true, false, true];
        let mut out = vec![];
        for i in 64..bits.len().saturating_sub(16) {
            if bits[i..i + 16] == sync && i >= 64 {
                let b = &bits[i - 64..i];
                let n = |at: usize, w: usize| (0..w).map(|j| (b[at + j] as u32) << j).sum::<u32>();
                out.push(format!("{}{}:{}{}:{}{}:{}{}", n(56, 2), n(48, 4), n(40, 3), n(32, 4), n(24, 3), n(16, 4), n(8, 2), n(0, 4)));
            }
        }
        out
    }

    #[test]
    fn decodes_back() {
        for rate in RATES {
            let mut g = Ltc::new(rate, 48000);
            let start = 48000 * (13 * 3600 + 59 * 60 + 58); // 13:59:58, across a (drop frame) minute
            let mut v = vec![0.0; 48000 * 3];
            g.fill(start, &mut v);
            let got = decode(&v, &rate, 48000.0);
            assert!(got.len() as f64 >= rate.fps() * 3.0 - 2.0, "{} {}", rate.key, got.len());
            assert!(got.iter().all(|t| t.len() == 11));
            // integer rates: the first whole word after 13:59:58:00 is :01 (the one in progress at the start is cut);
            // drop frame labels run on real frames, so not on the second
            if !rate.drop {
                assert_eq!(got[0], "13:59:58:01", "{}", rate.key);
            }
            if rate.drop {
                assert!(got.iter().any(|t| t == "14:00:00:00")); // a tenth minute keeps 00
            }
        }
        // and a dropped minute: 00:00:59:29 → 00:01:00:02
        let df = RATES[2];
        let mut g = Ltc::new(df, 48000);
        let start = (59.5 * 48000.0) as u64;
        let mut v = vec![0.0; 48000];
        g.fill(start, &mut v);
        let got = decode(&v, &df, 48000.0);
        let i = got.iter().position(|t| t == "00:00:59:29").unwrap();
        assert_eq!(got[i + 1], "00:01:00:02");
    }

    #[test]
    fn transitions_per_second() {
        // 80 cells a frame, each one or two transitions: between 80 · fps and 160 · fps a second
        for rate in RATES {
            let mut g = Ltc::new(rate, 48000);
            let mut v = vec![0.0; 48000];
            g.fill(48000 * 100, &mut v);
            let edges = v.windows(2).filter(|w| w[0].signum() != w[1].signum()).count() as f64;
            let f = rate.fps();
            assert!(edges >= 80.0 * f * 0.98 && edges <= 160.0 * f * 1.02, "{} {edges}", rate.key);
        }
    }
}
