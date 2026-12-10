// Copyright (c) 2016 Tony Kuzub, contributor and maintainer (1@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca).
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
//! group flags; the biphase phase correction (bit 27 at 24 / 30, bit 59 at 25 and at the high
//! rates) set so every word has an even number of zeros, and the sync word 64-79
//! (0011 1111 1111 1101).
//!
//! Above 30 fps the frame field (two bits of tens: 0 … 39) cannot hold the frame, so the word
//! counts frame groups as ST 12-1 does for 50 / 60 fps: at 59.94 / 60 the frame pair (0 … 29) with
//! bit 27 set on the pair's second frame; at 100 (four 25 fps frames a label, the same idea carried
//! on) the frame quad (0 … 24) with the frame in the quad in bits 27 (1) and 43 (2).
//!
//! Biphase mark: every bit cell starts with a transition, a 1 has a second one half way. With
//! the phase correction every word starts at the same level, so a sample's level is the
//! parity of the transitions before it in its word. Each output sample is the mean of 8 sub
//! samples across its own interval (a box filter: the edges are slewed over a sample, about
//! 21 µs at 48 kHz, inside ST 12-1's 25 ± 5 µs rise time) at half scale (-6 dBFS).
//!
//! `Decoder` reads it back (the TAP's TC-R reader): zero crossings with hysteresis, each interval a
//! whole bit cell (0) or half of one (two halves: 1) against a cell length it learns as it goes
//! (24 … 100 fps at any sample rate), the bits shifted in until the sync word closes a word.
//! Forwards only (a word played backwards is not read).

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

/// Frames a label at a rate: 1 up to 30 fps, 2 at 59.94 / 60, 4 at 100.
pub fn group(nominal: u64) -> u32 {
    if nominal <= 30 { 1 } else if nominal % 30 == 0 { (nominal / 30) as u32 } else { (nominal / 25) as u32 }
}

/// The 80 bits of a word (bit 0 first), user bits empty.
pub fn word(r: &Rate, tc: Tc) -> [bool; 80] {
    word_ub(r, tc, &UserBits::NONE)
}

/// What rides in a word beside the time: the eight user-bit groups (group 1 first, a nibble each) and the binary group
/// flags BGF0 / BGF1 / BGF2 (ST 12-1: bits 43 / 58 / 59 at 24 / 30 fps, 27 / 58 / 43 at 25; not carried at the high
/// rates, whose bits 27 / 43 count the frame in its group).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub struct UserBits {
    pub groups: [u8; 8],
    pub bgf: [bool; 3],
}

impl UserBits {
    pub const NONE: UserBits = UserBits { groups: [0; 8], bgf: [false; 3] };

    /// SMPTE ST 309 date and time zone (YYMMDD form): groups 1-2 the day, 3-4 the month, 5-6 the year (units first),
    /// 7-8 the zone code, BGF2 set (BGF0 clear) to say so. `zone_min` east of UTC; whole hours have their codes
    /// (00 UTC, 01 … 12 = UTC-1 … -12, 13 = +13, 14 … 25 = +12 … +1, in BCD), anything else 39 (undefined).
    pub fn st309(year: u32, month: u32, day: u32, zone_min: i32) -> UserBits {
        let code: u8 = if zone_min % 60 != 0 {
            0x39
        } else {
            let h = zone_min / 60;
            let n = match h { 0 => 0, -12..=-1 => -h, 13 => 13, 1..=12 => 26 - h, _ => -1 };
            if n < 0 { 0x39 } else { ((n / 10) << 4 | n % 10) as u8 }
        };
        let (y, m, d) = (year % 100, month, day);
        UserBits {
            groups: [(d % 10) as u8, (d / 10) as u8, (m % 10) as u8, (m / 10) as u8, (y % 10) as u8, (y / 10) as u8, code & 0xF, code >> 4],
            bgf: [false, false, true],
        }
    }

    /// The groups as hex, group 1 first (as `Word::user` reads them).
    pub fn hex(&self) -> String {
        self.groups.iter().map(|g| format!("{:X}", g & 0xF)).collect()
    }
}

/// The 80 bits of a word (bit 0 first) carrying `ub`.
pub fn word_ub(r: &Rate, tc: Tc, ub: &UserBits) -> [bool; 80] {
    let g = group(r.nominal());
    let sub = tc.f % g;
    let tc = Tc { f: tc.f / g, ..tc };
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
    for (i, v) in ub.groups.iter().enumerate() {
        put(4 + 8 * i, 4, *v as u32 & 0xF);
    }
    b[10] = r.drop;
    if g == 1 {
        let (f0, f2) = if r.nominal() == 25 { (27, 43) } else { (43, 59) };
        b[f0] = ub.bgf[0];
        b[58] = ub.bgf[1];
        b[f2] = ub.bgf[2];
    }
    if g > 1 {
        b[27] = sub & 1 == 1;
        b[43] = sub & 2 == 2;
    }
    // sync word 0011 1111 1111 1101
    for (i, v) in [0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1].iter().enumerate() {
        b[64 + i] = *v == 1;
    }
    let corr = if r.nominal() % 25 == 0 || g > 1 { 59 } else { 27 };
    b[corr] = false;
    let ones = b.iter().filter(|x| **x).count();
    b[corr] = ones % 2 == 1; // an even number of ones (and of zeros) in the word
    b
}

/// One generator's sample source: rate, PCM rate, and the frame it last built (a word is built once per frame).
pub struct Ltc {
    pub rate: Rate,
    /// the user bits every word carries (`set_user`)
    user: UserBits,
    pub sample_rate: u64,
    frame: u64,
    bits: [bool; 80],
    /// the level before each bit cell (biphase transitions so far in the word)
    starts: [bool; 80],
}

impl Ltc {
    pub fn new(rate: Rate, sample_rate: u32) -> Self {
        let mut l = Ltc { rate, user: UserBits::NONE, sample_rate: sample_rate as u64, frame: u64::MAX, bits: [false; 80], starts: [false; 80] };
        l.build(0);
        l
    }

    fn build(&mut self, frame: u64) {
        self.frame = frame;
        self.bits = word_ub(&self.rate, label(&self.rate, frame), &self.user);
        let mut lvl = false;
        for i in 0..80 {
            lvl = !lvl; // the cell's opening transition
            self.starts[i] = lvl;
            if self.bits[i] {
                lvl = !lvl;
            }
        }
    }

    /// The user bits from the next word on (the word in hand built again when they change).
    pub fn set_user(&mut self, ub: UserBits) {
        if ub != self.user {
            self.user = ub;
            let f = self.frame;
            self.build(f);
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

/// A word as read: the label, its flags, the user bits and the 80 bits themselves.
#[derive(Clone, Debug, PartialEq)]
pub struct Word {
    pub tc: Tc,
    pub drop: bool,
    pub colour: bool,
    /// the eight user-bit groups as hex, group 1 first ("00000000")
    pub user: String,
    /// bits 27, 43, 58, 59 (binary group flags and the phase correction, whose roles change with the rate)
    pub flags: [bool; 4],
    /// an even number of zeros (the phase correction did its work)
    pub parity_ok: bool,
    /// the 80 bits, bit 0 first
    pub bits: [bool; 80],
    /// the sample (since the decoder began) where the word ended
    pub at: u64,
}

impl Word {
    /// `g`: frames a label (group()), from the rate the reader hears
    fn of(b: &[bool; 80], at: u64, g: u32) -> Word {
        let n = |at: usize, w: usize| (0..w).map(|j| (b[at + j] as u32) << j).sum::<u32>();
        let sub = if g > 1 { b[27] as u32 + 2 * (b[43] as u32) * (g > 2) as u32 } else { 0 };
        let tc = Tc { h: n(56, 2) * 10 + n(48, 4), m: n(40, 3) * 10 + n(32, 4), s: n(24, 3) * 10 + n(16, 4), f: (n(8, 2) * 10 + n(0, 4)) * g + sub };
        let user: String = (0..8).map(|g| format!("{:X}", n(4 + 8 * g, 4))).collect();
        Word {
            tc,
            drop: b[10],
            colour: b[11],
            user,
            flags: [b[27], b[43], b[58], b[59]],
            parity_ok: b.iter().filter(|x| !**x).count() % 2 == 0,
            bits: *b,
            at,
        }
    }
}

const SYNC: [bool; 16] = [false, false, true, true, true, true, true, true, true, true, true, true, true, true, false, true];

/// LTC from PCM, a block at a time.
pub struct Decoder {
    rate: f64,
    /// samples seen
    n: u64,
    /// the level: high, and the last crossing (fractional sample)
    high: bool,
    last_edge: f64,
    /// the learnt bit cell, samples
    cell: f64,
    /// a half cell waiting for its pair
    half: bool,
    bits: [bool; 80],
    have: usize,
    /// the running peak (for the hysteresis)
    peak: f32,
    prev: f32,
}

impl Decoder {
    pub fn new(sample_rate: u32) -> Self {
        let rate = sample_rate as f64;
        Decoder { rate, n: 0, high: false, last_edge: -1.0, cell: rate / 2400.0, half: false, bits: [false; 80], have: 0, peak: 0.0, prev: 0.0 }
    }

    /// The bit cell learnt, in samples (the frame rate is sample_rate / (80 · cell)).
    pub fn cell(&self) -> f64 {
        self.cell
    }
    /// Frames a second by the cell learnt.
    pub fn fps(&self) -> f64 {
        self.rate / (80.0 * self.cell)
    }
    /// The level's peak (0 … 1).
    pub fn peak(&self) -> f32 {
        self.peak
    }

    fn bit(&mut self, v: bool, out: &mut Vec<Word>) {
        self.bits.copy_within(1.., 0);
        self.bits[79] = v;
        self.have = (self.have + 1).min(80);
        if self.have == 80 && self.bits[64..] == SYNC {
            // the rate heard says how many frames a label holds (above 40 fps: pairs; above 80: quads)
            let f = self.fps();
            let g = if f > 80.0 { 4 } else if f > 40.0 { 2 } else { 1 };
            out.push(Word::of(&self.bits, self.n, g));
            self.have = 16; // the sync word is the next word's start of nothing: 64 more bits to come
        }
    }

    fn interval(&mut self, d: f64, out: &mut Vec<Word>) {
        // a lost carrier, or a crossing far too soon or late: start over
        if d > self.cell * 3.0 || d < 1.0 {
            self.half = false;
            self.have = 0;
            if d > 1.0 && d < self.rate / 1000.0 {
                self.cell = d; // learn a new rate from a long interval
            }
            return;
        }
        if d < self.cell * 0.75 {
            self.cell += 0.05 * (2.0 * d - self.cell);
            if self.half {
                self.half = false;
                self.bit(true, out);
            } else {
                self.half = true;
            }
        } else {
            self.cell += 0.05 * (d - self.cell);
            if self.half {
                // a lone half: out of step
                self.half = false;
                self.have = 0;
            }
            self.bit(false, out);
        }
    }

    /// Read a block; the words it closed.
    pub fn push(&mut self, x: &[f32]) -> Vec<Word> {
        let mut out = Vec::new();
        for &v in x {
            self.peak = (self.peak * 0.9999).max(v.abs());
            let th = (self.peak * 0.1).max(0.002);
            let cross = if self.high { v < -th } else { v > th };
            if cross {
                // the crossing between the last sample and this one (linear)
                let frac = if (v - self.prev).abs() > 1e-9 { (-self.prev / (v - self.prev)).clamp(0.0, 1.0) as f64 } else { 0.5 };
                let at = self.n as f64 - 1.0 + frac;
                if self.last_edge >= 0.0 {
                    let d = at - self.last_edge;
                    self.interval(d, &mut out);
                }
                self.last_edge = at;
                self.high = !self.high;
            }
            self.prev = v;
            self.n += 1;
        }
        out
    }
}

/// The frame rate a run of words says: the highest frame label seen + 1, drop frame from the flag
/// (30 + DF = 29.97, 60 + DF = 59.94).
pub fn rate_of(max_frame: u32, drop: bool) -> String {
    match (max_frame + 1, drop) {
        (30, true) => "29.97 DF".into(),
        (60, true) => "59.94 DF".into(),
        (n, _) => n.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn st309_user_bits() {
        let ub = UserBits::st309(2026, 12, 10, -5 * 60);
        assert_eq!(ub.hex(), "01216250", "day 10, month 12, year 26, zone 05 (UTC-5)");
        assert_eq!(UserBits::st309(2026, 1, 2, 60).hex(), "20106252", "UTC+1 = 25");
        assert_eq!(UserBits::st309(2026, 1, 2, 330).hex(), "20106293", "half hours undefined (39)");
        for key in ["24", "25", "29df", "30"] {
            let rt = r(key);
            let b = word_ub(&rt, Tc { h: 1, m: 2, s: 3, f: 4 }, &ub);
            let w = Word::of(&b, 0, 1);
            assert_eq!(w.user, "01216250", "{key}: the groups read back");
            assert!(w.parity_ok, "{key}: still an even word");
            let (f0, f2) = if key == "25" { (27, 43) } else { (43, 59) };
            assert!(b[f2] && !b[f0], "{key}: BGF2 set, BGF0 clear");
        }
    }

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

    /// The labels a reader reads from `v`.
    fn decode(v: &[f64], _rate: &Rate, sr: f64) -> Vec<String> {
        let mut d = Decoder::new(sr as u32);
        let x: Vec<f32> = v.iter().map(|s| *s as f32).collect();
        x.chunks(480).flat_map(|c| d.push(c)).map(|w| w.tc.to_string()).collect()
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
    fn decoder_reads_every_rate() {
        for rate in RATES {
            for sr in [44100u32, 48000, 96000] {
                let mut g = Ltc::new(rate, sr);
                let mut v = vec![0.0; sr as usize * 2];
                g.fill(sr as u64 * (10 * 3600 + 20 * 60 + 30), &mut v);
                let x: Vec<f32> = v.iter().map(|s| *s as f32 * 0.3).collect();
                let mut d = Decoder::new(sr);
                let words: Vec<Word> = x.chunks(256).flat_map(|c| d.push(c)).collect();
                assert!(words.len() as f64 >= rate.fps() * 2.0 - 4.0, "{} @ {sr}: {} words", rate.key, words.len());
                let last = words.last().unwrap();
                assert!(last.tc.h == 10 && last.tc.m == 20 && last.tc.s == 31, "{} @ {sr}: {}", rate.key, last.tc);
                assert!(words.iter().all(|w| w.parity_ok && w.drop == rate.drop));
                let max = words.iter().map(|w| w.tc.f).max().unwrap();
                assert_eq!(rate_of(max, last.drop), rate.name(), "{} @ {sr}", rate.key);
                assert!((d.fps() - rate.fps()).abs() < rate.fps() * 0.02, "{} @ {sr}: fps {}", rate.key, d.fps());
            }
        }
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
