//! Native Win32 HID worker for Cosmic Byte Firefly (`04D9:A1CD`, Holtek HT).
//!
//! Safety guarantees:
//!   - Reads (`0x80` HELLO, `0x88` GET_LED, `MI_01` input listener) never write flash.
//!   - Every write (`ApplyLighting`, `ApplyPerKey`) passes through `WriteGuard`
//!     (>= 2.0 s gap between writes, <= 60 writes/hr, no-op deduplication).
//!   - Also provides `active_foreground_exe()` & `list_running_apps()` for per-app rules.

use crate::protocol::{
    build_color_table_report, build_per_key_header_report, build_per_key_pages,
    build_set_mode_report, format_hex, parse_fw_response, parse_get_led_response,
    parse_status_input_report, wrap_feature, DeviceStatus, FireflyLighting, FirmwareInfo,
    WriteGuard, CMD_USAGE_PAGE, FIREFLY_PID, FIREFLY_VID, GET_LED_CMD, HELLO_CMD,
    MODE_USER_DEFINE_1, START_CMD, STATUS_USAGE_PAGE,
};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::ptr::{null, null_mut};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use windows_sys::Win32::Devices::DeviceAndDriverInstallation::{
    SetupDiDestroyDeviceInfoList, SetupDiEnumDeviceInterfaces, SetupDiGetClassDevsW,
    SetupDiGetDeviceInterfaceDetailW, DIGCF_DEVICEINTERFACE, DIGCF_PRESENT,
    SP_DEVICE_INTERFACE_DATA,
};
use windows_sys::Win32::Devices::HumanInterfaceDevice::{
    HidD_FreePreparsedData, HidD_GetAttributes, HidD_GetFeature, HidD_GetHidGuid,
    HidD_GetPreparsedData, HidD_SetFeature, HidP_GetCaps, HIDD_ATTRIBUTES, HIDP_CAPS,
};
use windows_sys::Win32::Foundation::{
    CloseHandle, GetLastError, BOOL, GENERIC_READ, GENERIC_WRITE, HANDLE, HWND,
    INVALID_HANDLE_VALUE, LPARAM,
};
use windows_sys::Win32::Storage::FileSystem::{
    CreateFileW, WriteFile, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
};
use windows_sys::Win32::System::IO::CancelIoEx;
use windows_sys::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetForegroundWindow, GetWindowTextLengthW, GetWindowThreadProcessId,
    IsWindowVisible,
};

#[derive(Debug, Clone, Serialize)]
pub struct PacketLogEntry {
    pub ts_ms: u64,
    pub dir: &'static str, // "TX" | "RX" | "ERR" | "INFO"
    pub label: String,
    pub hex: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct DeviceSnapshot {
    pub connected: bool,
    pub product_name: String,
    pub vid: u16,
    pub pid: u16,
    pub firmware: Option<FirmwareInfo>,
    pub status: Option<DeviceStatus>,
    pub writes_this_hour: usize,
    pub max_writes_per_hour: usize,
    pub cooldown_ms: u64,
    pub last_message: String,
}

impl Default for DeviceSnapshot {
    fn default() -> Self {
        Self {
            connected: false,
            product_name: "Cosmic Byte Firefly".into(),
            vid: FIREFLY_VID,
            pid: FIREFLY_PID,
            firmware: None,
            status: None,
            writes_this_hour: 0,
            max_writes_per_hour: 60,
            cooldown_ms: 0,
            last_message: "Scanning for Firefly keyboard...".into(),
        }
    }
}

pub enum HidCommand {
    Rescan,
    QueryStatus,
    ApplyLighting {
        lighting: FireflyLighting,
        force: bool,
    },
    ApplyPerKey {
        colors: BTreeMap<u8, [u8; 3]>,
        brightness: u8,
        custom_rgb: [u8; 3],
    },
    ApplyAndExit {
        lighting: FireflyLighting,
    },
    ClearLogs,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum HidEvent {
    Toast { level: &'static str, message: String },
    ExitReady,
    StatusChanged { status: DeviceStatus },
}

pub struct HidBridge {
    tx: Sender<HidCommand>,
    shared: Arc<Mutex<SharedData>>,
}

struct SharedData {
    snapshot: DeviceSnapshot,
    logs: VecDeque<PacketLogEntry>,
    events: VecDeque<HidEvent>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn push_log(shared: &Arc<Mutex<SharedData>>, dir: &'static str, label: impl Into<String>, hex: String) {
    if let Ok(mut g) = shared.lock() {
        g.logs.push_back(PacketLogEntry {
            ts_ms: now_ms(),
            dir,
            label: label.into(),
            hex,
        });
        while g.logs.len() > 160 {
            g.logs.pop_front();
        }
    }
}

fn push_event(shared: &Arc<Mutex<SharedData>>, ev: HidEvent) {
    if let Ok(mut g) = shared.lock() {
        g.events.push_back(ev);
        while g.events.len() > 40 {
            g.events.pop_front();
        }
    }
}

struct SafeHandle(HANDLE);
unsafe impl Send for SafeHandle {}

impl Drop for SafeHandle {
    fn drop(&mut self) {
        if self.0 != INVALID_HANDLE_VALUE && !self.0.is_null() {
            unsafe {
                CloseHandle(self.0);
            }
        }
    }
}

struct DiscoveredPaths {
    cmd_path: Option<String>,
    status_path: Option<String>,
}

fn discover_firefly_paths() -> DiscoveredPaths {
    let mut out = DiscoveredPaths {
        cmd_path: None,
        status_path: None,
    };
    unsafe {
        let mut guid = std::mem::zeroed();
        HidD_GetHidGuid(&mut guid);
        let hdev = SetupDiGetClassDevsW(
            &guid,
            null(),
            null_mut(),
            DIGCF_PRESENT | DIGCF_DEVICEINTERFACE,
        );
        if hdev == INVALID_HANDLE_VALUE as isize || hdev == 0 {
            return out;
        }
        let mut ifdata: SP_DEVICE_INTERFACE_DATA = std::mem::zeroed();
        ifdata.cbSize = std::mem::size_of::<SP_DEVICE_INTERFACE_DATA>() as u32;
        let mut idx = 0u32;
        while SetupDiEnumDeviceInterfaces(hdev, null(), &guid, idx, &mut ifdata) != 0 {
            idx += 1;
            let mut req = 0u32;
            SetupDiGetDeviceInterfaceDetailW(hdev, &ifdata, null_mut(), 0, &mut req, null_mut());
            if req == 0 {
                continue;
            }
            let mut buf = vec![0u8; req as usize];
            // cbSize on 64-bit Windows is 8 bytes
            let cb_size: u32 = if cfg!(target_pointer_width = "64") { 8 } else { 6 };
            buf[0..4].copy_from_slice(&cb_size.to_le_bytes());
            if SetupDiGetDeviceInterfaceDetailW(
                hdev,
                &ifdata,
                buf.as_mut_ptr() as *mut _,
                req,
                &mut req,
                null_mut(),
            ) == 0
            {
                continue;
            }
            let u16_slice = std::slice::from_raw_parts(
                buf.as_ptr().add(4) as *const u16,
                (req as usize - 4) / 2,
            );
            let len = u16_slice.iter().position(|&c| c == 0).unwrap_or(u16_slice.len());
            let path = OsString::from_wide(&u16_slice[..len]).to_string_lossy().into_owned();
            if !path.to_ascii_lowercase().contains("vid_04d9&pid_a1cd") {
                continue;
            }
            let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
            let h = CreateFileW(
                wide.as_ptr(),
                GENERIC_READ | GENERIC_WRITE,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                null(),
                OPEN_EXISTING,
                0,
                null_mut(),
            );
            if h == INVALID_HANDLE_VALUE || h.is_null() {
                continue;
            }
            let mut attr: HIDD_ATTRIBUTES = std::mem::zeroed();
            attr.Size = std::mem::size_of::<HIDD_ATTRIBUTES>() as u32;
            let ok_attr = HidD_GetAttributes(h, &mut attr) != 0;
            let mut pp: isize = 0;
            let mut caps: HIDP_CAPS = std::mem::zeroed();
            let ok_caps = if HidD_GetPreparsedData(h, &mut pp) != 0 {
                let r = HidP_GetCaps(pp, &mut caps);
                HidD_FreePreparsedData(pp);
                r != 0
            } else {
                false
            };
            CloseHandle(h);
            if ok_attr && ok_caps && attr.VendorID == FIREFLY_VID && attr.ProductID == FIREFLY_PID {
                if caps.UsagePage == CMD_USAGE_PAGE {
                    out.cmd_path = Some(path);
                } else if caps.UsagePage == STATUS_USAGE_PAGE {
                    out.status_path = Some(path);
                }
            }
        }
        SetupDiDestroyDeviceInfoList(hdev);
    }
    out
}

fn open_rw(path: &str) -> Option<SafeHandle> {
    let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
    let h = unsafe {
        CreateFileW(
            wide.as_ptr(),
            GENERIC_READ | GENERIC_WRITE,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            null(),
            OPEN_EXISTING,
            0,
            null_mut(),
        )
    };
    if h == INVALID_HANDLE_VALUE || h.is_null() {
        None
    } else {
        Some(SafeHandle(h))
    }
}

fn set_feature(h: HANDLE, data: &[u8]) -> Result<(), String> {
    let mut buf = data.to_vec();
    let ok = unsafe { HidD_SetFeature(h, buf.as_mut_ptr() as *mut _, buf.len() as u32) };
    if ok == 0 {
        let err = unsafe { GetLastError() };
        Err(format!("HidD_SetFeature failed (Win32 error {err})"))
    } else {
        Ok(())
    }
}

fn get_feature(h: HANDLE, report_id: u8, len: usize) -> Result<Vec<u8>, String> {
    let mut buf = vec![0u8; len];
    buf[0] = report_id;
    let ok = unsafe { HidD_GetFeature(h, buf.as_mut_ptr() as *mut _, len as u32) };
    if ok == 0 {
        let err = unsafe { GetLastError() };
        Err(format!("HidD_GetFeature failed (Win32 error {err})"))
    } else {
        Ok(buf)
    }
}

fn write_output(h: HANDLE, data: &[u8]) -> Result<(), String> {
    let mut written = 0u32;
    let ok = unsafe {
        WriteFile(
            h,
            data.as_ptr() as *const _,
            data.len() as u32,
            &mut written,
            null_mut(),
        )
    };
    if ok == 0 {
        let err = unsafe { GetLastError() };
        Err(format!("WriteFile output failed (Win32 error {err})"))
    } else {
        Ok(())
    }
}

fn query_fw_and_led(
    cmd: &SafeHandle,
    shared: &Arc<Mutex<SharedData>>,
) -> (Option<FirmwareInfo>, Option<DeviceStatus>) {
    let mut fw = None;
    let hello = wrap_feature(HELLO_CMD);
    if set_feature(cmd.0, &hello).is_ok() {
        push_log(shared, "TX", "GET_FW (0x80)", format_hex(&hello));
        thread::sleep(Duration::from_millis(25));
        match get_feature(cmd.0, 0, 9) {
            Ok(rep) => {
                push_log(shared, "RX", "GET_FW reply", format_hex(&rep));
                fw = parse_fw_response(&rep);
            }
            Err(e) => push_log(shared, "ERR", "GET_FW read", e),
        }
    }

    let mut st = None;
    let get_led = wrap_feature(GET_LED_CMD);
    if set_feature(cmd.0, &get_led).is_ok() {
        push_log(shared, "TX", "GET_LED (0x88)", format_hex(&get_led));
        thread::sleep(Duration::from_millis(25));
        match get_feature(cmd.0, 0, 9) {
            Ok(rep) => {
                push_log(shared, "RX", "GET_LED reply", format_hex(&rep));
                st = parse_get_led_response(&rep);
            }
            Err(e) => push_log(shared, "ERR", "GET_LED read", e),
        }
    }
    (fw, st)
}

fn spawn_status_listener(
    status_path: String,
    shared: Arc<Mutex<SharedData>>,
    stop_flag: Arc<std::sync::atomic::AtomicBool>,
) -> Option<(Arc<Mutex<Option<isize>>>, thread::JoinHandle<()>)> {
    let handle_slot = Arc::new(Mutex::new(None));
    let slot_clone = Arc::clone(&handle_slot);
    let jh = thread::Builder::new()
        .name("firefly-status-rx".into())
        .spawn(move || {
            let Some(h) = open_rw(&status_path) else {
                return;
            };
            if let Ok(mut s) = slot_clone.lock() {
                *s = Some(h.0 as isize);
            }
            let mut buf = [0u8; 64];
            let mut read = 0u32;
            while !stop_flag.load(std::sync::atomic::Ordering::Relaxed) {
                let ok = unsafe {
                    windows_sys::Win32::Storage::FileSystem::ReadFile(
                        h.0,
                        buf.as_mut_ptr() as *mut _,
                        buf.len() as u32,
                        &mut read,
                        null_mut(),
                    )
                };
                if ok == 0 {
                    break;
                }
                if read > 0 {
                    let slice = &buf[..read as usize];
                    if let Some(st) = parse_status_input_report(slice) {
                        push_log(&shared, "RX", format!("Status {}", st.mode_name), format_hex(slice));
                        if let Ok(mut g) = shared.lock() {
                            g.snapshot.status = Some(st.clone());
                        }
                        push_event(&shared, HidEvent::StatusChanged { status: st });
                    }
                }
            }
            if let Ok(mut s) = slot_clone.lock() {
                *s = None;
            }
        })
        .ok()?;
    Some((handle_slot, jh))
}

fn update_guard_stats(shared: &Arc<Mutex<SharedData>>, guard: &mut WriteGuard) {
    let now = Instant::now();
    if let Ok(mut g) = shared.lock() {
        g.snapshot.writes_this_hour = guard.used_this_hour(now);
        g.snapshot.max_writes_per_hour = guard.max_per_hour();
        g.snapshot.cooldown_ms = guard.cooldown_ms(now);
    }
}

fn apply_lighting_hw(
    cmd: &SafeHandle,
    lighting: &FireflyLighting,
    force: bool,
    last_written: &mut Option<FireflyLighting>,
    guard: &mut WriteGuard,
    shared: &Arc<Mutex<SharedData>>,
) -> Result<String, String> {
    let next = lighting.normalized();
    if !force {
        if let Some(prev) = last_written {
            if prev.same_on_device(&next) {
                return Ok("Already applied — no flash write needed".into());
            }
        }
    }
    let now = Instant::now();
    guard.check(now)?;

    let start = wrap_feature(START_CMD);
    let table = build_color_table_report(next.custom_rgb);
    let mode_pkt = build_set_mode_report(&next);

    set_feature(cmd.0, &start)?;
    push_log(shared, "TX", "START (0x30)", format_hex(&start));
    thread::sleep(Duration::from_millis(20));

    write_output(cmd.0, &table)?;
    push_log(shared, "TX", "Color table (64 B)", format_hex(&table[..24]));
    thread::sleep(Duration::from_millis(20));

    set_feature(cmd.0, &mode_pkt)?;
    push_log(shared, "TX", format!("SET_MODE ({})", next.mode_name()), format_hex(&mode_pkt));

    guard.record(Instant::now());
    *last_written = Some(next.clone());
    if let Ok(mut g) = shared.lock() {
        g.snapshot.status = Some(DeviceStatus {
            mode: next.mode,
            brightness: next.brightness,
            speed: next.speed,
            direction: next.direction,
            color: next.color,
            mode_name: next.mode_name().to_string(),
        });
        g.snapshot.last_message = format!("Applied {} (brightness {}/63)", next.mode_name(), next.brightness);
    }
    update_guard_stats(shared, guard);
    Ok(format!("Applied {}", next.mode_name()))
}

fn apply_per_key_hw(
    cmd: &SafeHandle,
    colors: &BTreeMap<u8, [u8; 3]>,
    brightness: u8,
    custom_rgb: [u8; 3],
    last_written: &mut Option<FireflyLighting>,
    guard: &mut WriteGuard,
    shared: &Arc<Mutex<SharedData>>,
) -> Result<String, String> {
    let now = Instant::now();
    guard.check(now)?;

    let pages = build_per_key_pages(colors);
    let start = wrap_feature(START_CMD);
    let table = build_color_table_report(custom_rgb);

    set_feature(cmd.0, &start)?;
    push_log(shared, "TX", "START (0x30)", format_hex(&start));
    thread::sleep(Duration::from_millis(20));

    write_output(cmd.0, &table)?;
    push_log(shared, "TX", "Color table (64 B)", format_hex(&table[..24]));
    thread::sleep(Duration::from_millis(20));

    for (page_idx, page) in pages.iter().enumerate() {
        let hdr = build_per_key_header_report(page_idx as u8);
        set_feature(cmd.0, &hdr)?;
        push_log(shared, "TX", format!("PER_KEY page {page_idx}"), format_hex(&hdr));
        thread::sleep(Duration::from_millis(18));

        let mut chunk0 = [0u8; 65];
        chunk0[1..65].copy_from_slice(&page[0..64]);
        write_output(cmd.0, &chunk0)?;
        thread::sleep(Duration::from_millis(12));

        let mut chunk1 = [0u8; 65];
        chunk1[1..65].copy_from_slice(&page[64..128]);
        write_output(cmd.0, &chunk1)?;
        thread::sleep(Duration::from_millis(18));
    }

    let state = FireflyLighting {
        mode: MODE_USER_DEFINE_1,
        brightness: brightness.min(0x3F),
        speed: 1,
        direction: 1,
        color: 6,
        custom_rgb,
    };
    let mode_pkt = build_set_mode_report(&state);
    set_feature(cmd.0, &mode_pkt)?;
    push_log(shared, "TX", "SET_MODE (Per-Key Custom)", format_hex(&mode_pkt));

    guard.record(Instant::now());
    *last_written = Some(state.clone());
    if let Ok(mut g) = shared.lock() {
        g.snapshot.status = Some(DeviceStatus {
            mode: state.mode,
            brightness: state.brightness,
            speed: state.speed,
            direction: state.direction,
            color: state.color,
            mode_name: "Per-Key Custom".into(),
        });
        g.snapshot.last_message = format!("Uploaded {} lit keys (brightness {}/63)", colors.len(), state.brightness);
    }
    update_guard_stats(shared, guard);
    Ok(format!("Uploaded per-key design ({} keys)", colors.len()))
}

impl HidBridge {
    pub fn spawn() -> Self {
        let (tx, rx) = mpsc::channel::<HidCommand>();
        let shared = Arc::new(Mutex::new(SharedData {
            snapshot: DeviceSnapshot::default(),
            logs: VecDeque::new(),
            events: VecDeque::new(),
        }));
        let worker_shared = Arc::clone(&shared);
        let _ = thread::Builder::new()
            .name("firefly-hid-worker".into())
            .spawn(move || worker_loop(rx, worker_shared));
        Self { tx, shared }
    }

    pub fn send(&self, cmd: HidCommand) {
        let _ = self.tx.send(cmd);
    }

    pub fn snapshot(&self) -> DeviceSnapshot {
        self.shared
            .lock()
            .map(|g| g.snapshot.clone())
            .unwrap_or_default()
    }

    pub fn drain_logs(&self) -> Vec<PacketLogEntry> {
        self.shared
            .lock()
            .map(|mut g| g.logs.drain(..).collect())
            .unwrap_or_default()
    }

    pub fn drain_events(&self) -> Vec<HidEvent> {
        self.shared
            .lock()
            .map(|mut g| g.events.drain(..).collect())
            .unwrap_or_default()
    }
}

fn worker_loop(rx: Receiver<HidCommand>, shared: Arc<Mutex<SharedData>>) {
    let mut cmd_handle: Option<SafeHandle> = None;
    let mut stop_flag = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let mut rx_slot: Option<Arc<Mutex<Option<isize>>>> = None;
    let mut guard = WriteGuard::default();
    let mut last_written: Option<FireflyLighting> = None;
    let mut last_scan = Instant::now() - Duration::from_secs(10);

    let stop_listener = |flag: &Arc<std::sync::atomic::AtomicBool>,
                         slot: &mut Option<Arc<Mutex<Option<isize>>>>| {
        flag.store(true, std::sync::atomic::Ordering::Relaxed);
        if let Some(s) = slot.take() {
            if let Ok(g) = s.lock() {
                if let Some(raw_h) = *g {
                    unsafe {
                        CancelIoEx(raw_h as HANDLE, null());
                    }
                }
            }
        }
    };

    let try_connect = |cmd_h: &mut Option<SafeHandle>,
                       flag: &mut Arc<std::sync::atomic::AtomicBool>,
                       slot: &mut Option<Arc<Mutex<Option<isize>>>>,
                       shared: &Arc<Mutex<SharedData>>| {
        stop_listener(flag, slot);
        *cmd_h = None;
        let paths = discover_firefly_paths();
        let Some(cp) = paths.cmd_path else {
            if let Ok(mut g) = shared.lock() {
                g.snapshot.connected = false;
                g.snapshot.last_message = "Firefly keyboard (04D9:A1CD) not connected".into();
            }
            return;
        };
        let Some(h) = open_rw(&cp) else {
            push_log(shared, "ERR", "Open MI_02", "Failed to open command interface".into());
            return;
        };
        let (fw, st) = query_fw_and_led(&h, shared);
        *flag = Arc::new(std::sync::atomic::AtomicBool::new(false));
        if let Some(sp) = paths.status_path {
            if let Some((new_slot, _)) = spawn_status_listener(sp, Arc::clone(shared), Arc::clone(flag)) {
                *slot = Some(new_slot);
            }
        }
        if let Ok(mut g) = shared.lock() {
            g.snapshot.connected = true;
            g.snapshot.firmware = fw.clone();
            if let Some(s) = st.clone() {
                g.snapshot.status = Some(s);
            }
            g.snapshot.last_message = match &fw {
                Some(f) => format!("Connected · firmware {}", f.version),
                None => "Connected to Cosmic Byte Firefly".into(),
            };
        }
        push_log(
            shared,
            "INFO",
            "Connected",
            format!("04D9:A1CD · FW {}", fw.map(|f| f.version).unwrap_or_else(|| "?".into())),
        );
        *cmd_h = Some(h);
    };

    loop {
        if cmd_handle.is_none() && last_scan.elapsed() >= Duration::from_secs(3) {
            last_scan = Instant::now();
            try_connect(&mut cmd_handle, &mut stop_flag, &mut rx_slot, &shared);
        }
        update_guard_stats(&shared, &mut guard);

        match rx.recv_timeout(Duration::from_millis(250)) {
            Ok(HidCommand::Rescan) => {
                try_connect(&mut cmd_handle, &mut stop_flag, &mut rx_slot, &shared);
                last_scan = Instant::now();
            }
            Ok(HidCommand::QueryStatus) => {
                if let Some(ref h) = cmd_handle {
                    let (fw, st) = query_fw_and_led(h, &shared);
                    if let Ok(mut g) = shared.lock() {
                        if fw.is_some() {
                            g.snapshot.firmware = fw;
                        }
                        if st.is_some() {
                            g.snapshot.status = st;
                        }
                    }
                }
            }
            Ok(HidCommand::ApplyLighting { lighting, force }) => {
                let Some(ref h) = cmd_handle else {
                    push_event(&shared, HidEvent::Toast { level: "warn", message: "Firefly keyboard is not connected".into() });
                    continue;
                };
                match apply_lighting_hw(h, &lighting, force, &mut last_written, &mut guard, &shared) {
                    Ok(msg) => push_event(&shared, HidEvent::Toast { level: "ok", message: msg }),
                    Err(err) => {
                        push_log(&shared, "ERR", "Apply lighting", err.clone());
                        push_event(&shared, HidEvent::Toast { level: "warn", message: err });
                    }
                }
            }
            Ok(HidCommand::ApplyPerKey { colors, brightness, custom_rgb }) => {
                let Some(ref h) = cmd_handle else {
                    push_event(&shared, HidEvent::Toast { level: "warn", message: "Firefly keyboard is not connected".into() });
                    continue;
                };
                match apply_per_key_hw(h, &colors, brightness, custom_rgb, &mut last_written, &mut guard, &shared) {
                    Ok(msg) => push_event(&shared, HidEvent::Toast { level: "ok", message: msg }),
                    Err(err) => {
                        push_log(&shared, "ERR", "Upload per-key", err.clone());
                        push_event(&shared, HidEvent::Toast { level: "warn", message: err });
                    }
                }
            }
            Ok(HidCommand::ApplyAndExit { lighting }) => {
                if let Some(ref h) = cmd_handle {
                    let _ = apply_lighting_hw(h, &lighting, false, &mut last_written, &mut guard, &shared);
                }
                push_event(&shared, HidEvent::ExitReady);
            }
            Ok(HidCommand::ClearLogs) => {
                if let Ok(mut g) = shared.lock() {
                    g.logs.clear();
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
    stop_listener(&stop_flag, &mut rx_slot);
}

fn exe_name_for_pid(pid: u32) -> Option<String> {
    if pid == 0 {
        return None;
    }
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return None;
        }
        let mut buf = vec![0u16; 512];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut len);
        CloseHandle(h);
        if ok == 0 || len == 0 {
            return None;
        }
        let full = OsString::from_wide(&buf[..len as usize]).to_string_lossy().into_owned();
        let name = std::path::Path::new(&full)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())?;
        Some(name)
    }
}

pub fn active_foreground_exe() -> Option<String> {
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.is_null() {
            return None;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        exe_name_for_pid(pid)
    }
}

pub fn list_running_apps() -> Vec<String> {
    unsafe extern "system" fn cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
        if IsWindowVisible(hwnd) == 0 || GetWindowTextLengthW(hwnd) == 0 {
            return 1;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if let Some(name) = exe_name_for_pid(pid) {
            let set = &mut *(lparam as *mut BTreeSet<String>);
            if !name.eq_ignore_ascii_case("explorer.exe")
                && !name.eq_ignore_ascii_case("omnikeyboard.exe")
            {
                set.insert(name);
            }
        }
        1
    }
    let mut set = BTreeSet::new();
    unsafe {
        EnumWindows(Some(cb), &mut set as *mut BTreeSet<String> as LPARAM);
    }
    set.into_iter().collect()
}
