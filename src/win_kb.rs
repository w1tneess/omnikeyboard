//! Universal Windows OS keyboard settings via `SystemParametersInfoW`.

use serde::{Deserialize, Serialize};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    SystemParametersInfoW, SPIF_SENDCHANGE, SPIF_UPDATEINIFILE, SPI_GETKEYBOARDDELAY,
    SPI_GETKEYBOARDSPEED, SPI_SETKEYBOARDDELAY, SPI_SETKEYBOARDSPEED,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WinKeyboardSettings {
    /// 0 (250 ms shortest) .. 3 (1000 ms longest)
    pub repeat_delay: u32,
    /// 0 (~2.5 cps slowest) .. 31 (~30 cps fastest)
    pub repeat_speed: u32,
}

impl Default for WinKeyboardSettings {
    fn default() -> Self {
        Self {
            repeat_delay: 1,
            repeat_speed: 31,
        }
    }
}

pub fn read_system_keyboard() -> WinKeyboardSettings {
    let mut delay: i32 = 1;
    let mut speed: u32 = 31;
    unsafe {
        let _ = SystemParametersInfoW(
            SPI_GETKEYBOARDDELAY,
            0,
            &mut delay as *mut i32 as *mut _,
            0,
        );
        let _ = SystemParametersInfoW(
            SPI_GETKEYBOARDSPEED,
            0,
            &mut speed as *mut u32 as *mut _,
            0,
        );
    }
    WinKeyboardSettings {
        repeat_delay: delay.clamp(0, 3) as u32,
        repeat_speed: speed.min(31),
    }
}

pub fn apply_system_keyboard(cfg: &WinKeyboardSettings) -> Result<WinKeyboardSettings, String> {
    let delay = cfg.repeat_delay.min(3);
    let speed = cfg.repeat_speed.min(31);
    let flags = SPIF_UPDATEINIFILE | SPIF_SENDCHANGE;
    unsafe {
        if SystemParametersInfoW(SPI_SETKEYBOARDDELAY, delay, std::ptr::null_mut(), flags) == 0 {
            return Err("Failed to set Windows keyboard repeat delay".into());
        }
        if SystemParametersInfoW(SPI_SETKEYBOARDSPEED, speed, std::ptr::null_mut(), flags) == 0 {
            return Err("Failed to set Windows keyboard repeat speed".into());
        }
    }
    Ok(read_system_keyboard())
}
