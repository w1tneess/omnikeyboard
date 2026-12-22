//! Pure, unit-tested protocol codec for Cosmic Byte Firefly (`04D9:A1CD`, Holtek HT).
//!
//! Verified interfaces on live `04D9:A1CD` (`bcd=0104`, `fw=0x0401`):
//!   - `MI_02` (`UP:0xFF01`, `U:0x0001`): 9-byte Feature report (ID 0 + 8 B), 65-byte Output report (ID 0 + 64 B)
//!   - `MI_01 Col01` (`UP:0xFF02`, `U:0x0001`): 12-byte Input status report
//!
//! Settings persist to onboard flash memory, so all write paths go through `WriteGuard`
//! (>= 2.0 s gap between writes, <= 60 writes/hour, no-op deduplication).

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, VecDeque};
use std::time::{Duration, Instant};

pub const FIREFLY_VID: u16 = 0x04D9;
pub const FIREFLY_PID: u16 = 0xA1CD;
pub const CMD_USAGE_PAGE: u16 = 0xFF01;
pub const STATUS_USAGE_PAGE: u16 = 0xFF02;

pub const MODE_USER_DEFINE_1: u8 = 0x33;
pub const BRIGHTNESS_MIN: u8 = 0;
pub const BRIGHTNESS_MAX: u8 = 0x3F;
pub const SPEED_MIN: u8 = 1;
pub const SPEED_MAX: u8 = 7;
pub const CUSTOM_COLOR_SLOT: u8 = 6;

pub const HELLO_CMD: [u8; 8] = [0x80, 0x00, 0x00, 0x00, 0x00, 0x55, 0xAA, 0x00];
pub const GET_LED_CMD: [u8; 8] = [0x88, 0x00, 0x00, 0x00, 0x00, 0x55, 0xAA, 0x00];
pub const START_CMD: [u8; 8] = [0x30, 0x00, 0x00, 0x00, 0x00, 0x55, 0xAA, 0x00];
pub const TRAILER: [u8; 2] = [0xC4, 0x3B];

/// 64-byte colour table template (from Firefly capture; only bytes 18..22 are modified).
pub const TABLE_TEMPLATE: [u8; 64] = [
    0x3F, 0x00, 0x00, 0x00, 0x3F, 0x00, 0x3F, 0x3F, 0x00, 0x00, 0x00, 0x3F, 0x00, 0x3F, 0x3F, 0x3F,
    0x00, 0x3F, 0x3F, 0x3F, 0x3F, 0x00, 0x77, 0x00, 0xA8, 0x49, 0x92, 0x06, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x28, 0x1F, 0x93, 0x02, 0xB8, 0xBD, 0x65, 0x00, 0xA4, 0x43, 0xC6, 0x67,
    0x00, 0x00, 0x00, 0x00, 0x59, 0x00, 0x00, 0x00, 0x18, 0xBF, 0x65, 0x00, 0x40, 0x58, 0x45, 0x05,
];

pub const MODE_NAMES: [&str; 12] = [
    "Static",
    "Breathe",
    "Fade",
    "Reactive",
    "Little Stars",
    "Laser",
    "Wave",
    "Neon",
    "Raindrop",
    "Ripple",
    "Diagonal Wave",
    "Swirl",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct FireflyLighting {
    pub mode: u8,
    pub brightness: u8,
    pub speed: u8,
    pub direction: u8,
    pub color: u8,
    pub custom_rgb: [u8; 3],
}

impl Default for FireflyLighting {
    fn default() -> Self {
        Self {
            mode: 6, // Wave
            brightness: BRIGHTNESS_MAX,
            speed: 4,
            direction: 1,
            color: CUSTOM_COLOR_SLOT,
            custom_rgb: [97, 169, 246],
        }
    }
}

impl FireflyLighting {
    pub fn normalized(&self) -> Self {
        let mode = if self.mode == MODE_USER_DEFINE_1 {
            MODE_USER_DEFINE_1
        } else {
            self.mode.min(11)
        };
        // Mode 11 (Swirl) rejects direction=1 on real hardware.
        let direction = if mode == 11 { 0 } else { self.direction.min(1) };
        Self {
            mode,
            brightness: self.brightness.clamp(BRIGHTNESS_MIN, BRIGHTNESS_MAX),
            speed: self.speed.clamp(SPEED_MIN, SPEED_MAX),
            direction,
            color: self.color.min(7),
            custom_rgb: self.custom_rgb,
        }
    }

    pub fn same_on_device(&self, other: &Self) -> bool {
        let a = self.normalized();
        let b = other.normalized();
        if a.mode != b.mode
            || a.brightness != b.brightness
            || a.speed != b.speed
            || a.direction != b.direction
            || a.color != b.color
        {
            return false;
        }
        a.color != CUSTOM_COLOR_SLOT || a.custom_rgb == b.custom_rgb
    }

    pub fn mode_name(&self) -> &'static str {
        if self.mode == MODE_USER_DEFINE_1 {
            "Per-Key Custom"
        } else {
            MODE_NAMES.get(self.mode as usize).copied().unwrap_or("Unknown")
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct FirmwareInfo {
    pub major: u8,
    pub minor: u8,
    pub version: String,
    pub raw_hex: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DeviceStatus {
    pub mode: u8,
    pub brightness: u8,
    pub speed: u8,
    pub direction: u8,
    pub color: u8,
    pub mode_name: String,
}

/// Convert 8-bit channel (0..255) to Holtek 6-bit channel (0..63).
pub fn to_6bit(v: u8) -> u8 {
    (((v as u32) * 63 + 127) / 255).min(63) as u8
}

/// Builds the 65-byte Output report (leading report ID `0x00` + 64-byte color table).
pub fn build_color_table_report(custom_rgb: [u8; 3]) -> [u8; 65] {
    let mut out = [0u8; 65];
    out[1..65].copy_from_slice(&TABLE_TEMPLATE);
    let r = to_6bit(custom_rgb[0]);
    let g = to_6bit(custom_rgb[1]);
    let b = to_6bit(custom_rgb[2]);
    out[1 + 18] = r;
    out[1 + 19] = g;
    out[1 + 20] = b;
    out[1 + 21] = if r == 0 && g == 0 && b == 0 { 0x00 } else { 0x3F };
    out
}

/// Builds a 9-byte Feature report (leading report ID `0x00` + 8-byte payload).
pub fn wrap_feature(cmd: [u8; 8]) -> [u8; 9] {
    let mut out = [0u8; 9];
    out[1..9].copy_from_slice(&cmd);
    out
}

pub fn build_set_mode_report(state: &FireflyLighting) -> [u8; 9] {
    let s = state.normalized();
    wrap_feature([
        0x08,
        s.mode,
        s.brightness,
        s.speed,
        s.direction,
        s.color,
        TRAILER[0],
        TRAILER[1],
    ])
}

pub fn build_per_key_header_report(page: u8) -> [u8; 9] {
    wrap_feature([0x12, 0x00, 0x00, page & 0x03, 0x00, 0x55, 0xAA, 0x00])
}

/// Builds the 4 x 128-byte per-key pages (page 0 = `0x10` flag, 1 = R, 2 = G, 3 = B in 0..63).
pub fn build_per_key_pages(colors: &BTreeMap<u8, [u8; 3]>) -> [[u8; 128]; 4] {
    let mut pages = [[0u8; 128]; 4];
    for (&idx, &[r, g, b]) in colors {
        if idx >= 128 {
            continue;
        }
        let rr = to_6bit(r);
        let gg = to_6bit(g);
        let bb = to_6bit(b);
        if rr == 0 && gg == 0 && bb == 0 {
            continue;
        }
        let i = idx as usize;
        pages[0][i] = 0x10;
        pages[1][i] = rr;
        pages[2][i] = gg;
        pages[3][i] = bb;
    }
    pages
}

pub fn parse_fw_response(raw: &[u8]) -> Option<FirmwareInfo> {
    let bytes = strip_report_id(raw, 8)?;
    if bytes.len() < 8 || bytes[0] != 0x80 {
        return None;
    }
    let major = bytes[1];
    let minor = bytes[2];
    Some(FirmwareInfo {
        major,
        minor,
        version: format!("0x{:02X}{:02X}", major, minor),
        raw_hex: format_hex(bytes),
    })
}

pub fn parse_get_led_response(raw: &[u8]) -> Option<DeviceStatus> {
    let bytes = strip_report_id(raw, 8)?;
    if bytes.len() < 8 || bytes[0] != 0x88 {
        return None;
    }
    let mode = bytes[1];
    let mode_name = if mode == MODE_USER_DEFINE_1 {
        "Per-Key Custom".to_string()
    } else {
        MODE_NAMES
            .get(mode as usize)
            .copied()
            .unwrap_or("Unknown")
            .to_string()
    };
    Some(DeviceStatus {
        mode,
        brightness: bytes[2].min(BRIGHTNESS_MAX),
        speed: bytes[3].clamp(SPEED_MIN, SPEED_MAX),
        direction: bytes[4].min(1),
        color: bytes[5].min(7),
        mode_name,
    })
}

/// Decodes a 12-byte status report from `MI_01 Col01` (`UP:0xFF02`):
/// `04 00 xx 08 mode bright speed dir color c4 3b flag`
pub fn parse_status_input_report(raw: &[u8]) -> Option<DeviceStatus> {
    let bytes = if raw.len() >= 12 && raw[0] == 0x04 && raw[3] == 0x08 {
        raw
    } else if raw.len() >= 13 && raw[0] == 0x00 && raw[1] == 0x04 && raw[4] == 0x08 {
        &raw[1..]
    } else {
        return None;
    };
    let mode = bytes[4];
    let mode_name = if mode == MODE_USER_DEFINE_1 {
        "Per-Key Custom".to_string()
    } else {
        MODE_NAMES
            .get(mode as usize)
            .copied()
            .unwrap_or("Unknown")
            .to_string()
    };
    Some(DeviceStatus {
        mode,
        brightness: bytes[5].min(BRIGHTNESS_MAX),
        speed: bytes[6].clamp(SPEED_MIN, SPEED_MAX),
        direction: bytes[7].min(1),
        color: bytes[8].min(7),
        mode_name,
    })
}

fn strip_report_id(raw: &[u8], expected_payload: usize) -> Option<&[u8]> {
    if raw.len() == expected_payload + 1 && raw[0] == 0x00 {
        Some(&raw[1..])
    } else if raw.len() >= expected_payload {
        Some(&raw[..expected_payload])
    } else {
        None
    }
}

pub fn format_hex(bytes: &[u8]) -> String {
    bytes
        .iter()
        .map(|b| format!("{:02X}", b))
        .collect::<Vec<_>>()
        .join(" ")
}

/// Flash-wear guard for Holtek boards that persist every RGB write to onboard flash.
pub struct WriteGuard {
    min_gap: Duration,
    max_per_hour: usize,
    history: VecDeque<Instant>,
}

impl Default for WriteGuard {
    fn default() -> Self {
        Self::new(Duration::from_millis(2000), 60)
    }
}

impl WriteGuard {
    pub fn new(min_gap: Duration, max_per_hour: usize) -> Self {
        Self {
            min_gap,
            max_per_hour,
            history: VecDeque::new(),
        }
    }

    fn prune(&mut self, now: Instant) {
        let hour = Duration::from_secs(3600);
        while let Some(&front) = self.history.front() {
            if now.duration_since(front) > hour {
                self.history.pop_front();
            } else {
                break;
            }
        }
    }

    pub fn check(&mut self, now: Instant) -> Result<(), String> {
        self.prune(now);
        if let Some(&last) = self.history.back() {
            let elapsed = now.duration_since(last);
            if elapsed < self.min_gap {
                let wait = self.min_gap.saturating_sub(elapsed).as_secs_f32();
                return Err(format!("Flash guard: wait {wait:.1}s between writes"));
            }
        }
        if self.history.len() >= self.max_per_hour {
            return Err(format!(
                "Flash guard: hourly limit reached ({}/hr)",
                self.max_per_hour
            ));
        }
        Ok(())
    }

    pub fn record(&mut self, now: Instant) {
        self.prune(now);
        self.history.push_back(now);
    }

    pub fn used_this_hour(&mut self, now: Instant) -> usize {
        self.prune(now);
        self.history.len()
    }

    pub fn max_per_hour(&self) -> usize {
        self.max_per_hour
    }

    pub fn cooldown_ms(&mut self, now: Instant) -> u64 {
        self.prune(now);
        if let Some(&last) = self.history.back() {
            let elapsed = now.duration_since(last);
            if elapsed < self.min_gap {
                return self.min_gap.saturating_sub(elapsed).as_millis() as u64;
            }
        }
        0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_live_fw_and_led_responses() {
        let fw_raw = [0x00, 0x80, 0x04, 0x01, 0x04, 0x53, 0x08, 0x11, 0x01];
        let fw = parse_fw_response(&fw_raw).unwrap();
        assert_eq!(fw.version, "0x0401");
        assert_eq!(fw.major, 4);
        assert_eq!(fw.minor, 1);

        let led_raw = [0x00, 0x88, 0x33, 0x3F, 0x01, 0x00, 0x07, 0xC4, 0x3B];
        let led = parse_get_led_response(&led_raw).unwrap();
        assert_eq!(led.mode, MODE_USER_DEFINE_1);
        assert_eq!(led.brightness, 63);
        assert_eq!(led.speed, 1);
        assert_eq!(led.direction, 0);
        assert_eq!(led.color, 7);
        assert_eq!(led.mode_name, "Per-Key Custom");
    }

    #[test]
    fn swirl_forces_direction_zero() {
        let s = FireflyLighting {
            mode: 11,
            brightness: 99,
            speed: 0,
            direction: 1,
            color: 6,
            custom_rgb: [255, 0, 128],
        }
        .normalized();
        assert_eq!(s.direction, 0);
        assert_eq!(s.brightness, 63);
        assert_eq!(s.speed, 1);
        let pkt = build_set_mode_report(&s);
        assert_eq!(pkt, [0x00, 0x08, 11, 63, 1, 0, 6, 0xC4, 0x3B]);
    }

    #[test]
    fn color_table_encodes_6bit_and_black_flag() {
        let white = build_color_table_report([255, 255, 255]);
        assert_eq!(white[0], 0x00);
        assert_eq!(&white[19..23], &[63, 63, 63, 0x3F]);

        let off = build_color_table_report([0, 0, 0]);
        assert_eq!(&off[19..23], &[0, 0, 0, 0x00]);
    }

    #[test]
    fn per_key_pages_map_flag_and_6bit_rgb() {
        let mut map = BTreeMap::new();
        map.insert(0u8, [255, 0, 128]);
        map.insert(85u8, [0, 0, 0]); // skipped
        let pages = build_per_key_pages(&map);
        assert_eq!(pages[0][0], 0x10);
        assert_eq!(pages[1][0], 63);
        assert_eq!(pages[2][0], 0);
        assert_eq!(pages[3][0], to_6bit(128));
        assert_eq!(pages[0][85], 0x00);
    }

    #[test]
    fn write_guard_enforces_gap_and_cap() {
        let mut guard = WriteGuard::new(Duration::from_secs(2), 2);
        let t0 = Instant::now();
        assert!(guard.check(t0).is_ok());
        guard.record(t0);
        assert!(guard.check(t0 + Duration::from_millis(500)).is_err());
        assert!(guard.check(t0 + Duration::from_secs(3)).is_ok());
        guard.record(t0 + Duration::from_secs(3));
        assert!(guard.check(t0 + Duration::from_secs(10)).is_err());
        assert_eq!(guard.used_this_hour(t0 + Duration::from_secs(10)), 2);
    }
}
