//! Generic Win32 HID bridge exposing standard WebHID semantics (`HIDDevice`)
//! to the embedded `@openmouse/protocol` driver engine (65+ mouse brands).
//!
//! Keeps Cosmic Byte Sentinel (`248A:5B2E/5B2F`) cleanly isolated in `hid_win.rs`
//! so verified M019 handling stays first-class while every other supported mouse
//! communicates natively over Win32 HID without Chromium permission prompts.

use serde::Serialize;
use std::collections::{BTreeSet, HashMap};
use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use windows_sys::core::GUID;
use windows_sys::Win32::Devices::DeviceAndDriverInstallation::{
    SetupDiDestroyDeviceInfoList, SetupDiEnumDeviceInterfaces, SetupDiGetClassDevsW,
    SetupDiGetDeviceInterfaceDetailW, DIGCF_DEVICEINTERFACE, DIGCF_PRESENT,
    SP_DEVICE_INTERFACE_DATA, SP_DEVICE_INTERFACE_DETAIL_DATA_W,
};
use windows_sys::Win32::Devices::HumanInterfaceDevice::{
    HidD_FreePreparsedData, HidD_GetAttributes, HidD_GetFeature, HidD_GetHidGuid,
    HidD_GetManufacturerString, HidD_GetPreparsedData, HidD_GetProductString, HidD_SetFeature,
    HidD_SetOutputReport, HidP_Feature, HidP_GetButtonCaps, HidP_GetCaps, HidP_GetValueCaps,
    HidP_Input, HidP_Output, HIDD_ATTRIBUTES, HIDP_BUTTON_CAPS, HIDP_CAPS, HIDP_VALUE_CAPS,
};
use windows_sys::Win32::Foundation::{
    CloseHandle, GetLastError, ERROR_IO_PENDING, GENERIC_READ, GENERIC_WRITE, HANDLE,
    INVALID_HANDLE_VALUE, WAIT_OBJECT_0,
};
use windows_sys::Win32::Storage::FileSystem::{
    CreateFileW, ReadFile, WriteFile, FILE_FLAG_OVERLAPPED, FILE_SHARE_READ, FILE_SHARE_WRITE,
    OPEN_EXISTING,
};
use windows_sys::Win32::System::Threading::{
    CreateEventW, SetEvent, WaitForMultipleObjects, INFINITE,
};
use windows_sys::Win32::System::IO::{CancelIoEx, GetOverlappedResult, OVERLAPPED};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GenericReportInfo {
    pub report_id: u8,
    pub byte_len: u16,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GenericHidDeviceInfo {
    pub path: String,
    pub vendor_id: u16,
    pub product_id: u16,
    pub version: u16,
    pub product_name: String,
    pub manufacturer: String,
    pub usage_page: u16,
    pub usage: u16,
    pub input_len: u16,
    pub output_len: u16,
    pub feature_len: u16,
    pub input_reports: Vec<GenericReportInfo>,
    pub output_reports: Vec<GenericReportInfo>,
    pub feature_reports: Vec<GenericReportInfo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GenericInputEvent {
    pub path: String,
    pub report_id: u8,
    pub data: Vec<u8>,
}

fn wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn read_hid_string(h: HANDLE, is_manufacturer: bool) -> String {
    let mut buf = [0u16; 128];
    let ok = unsafe {
        if is_manufacturer {
            HidD_GetManufacturerString(h, buf.as_mut_ptr() as *mut _, (buf.len() * 2) as u32)
        } else {
            HidD_GetProductString(h, buf.as_mut_ptr() as *mut _, (buf.len() * 2) as u32)
        }
    };
    if ok != 0 {
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        OsString::from_wide(&buf[..len])
            .to_string_lossy()
            .trim()
            .to_string()
    } else {
        String::new()
    }
}

unsafe fn collect_report_ids(
    pp: isize,
    report_type: i32,
    btn_count: u16,
    val_count: u16,
    total_len: u16,
) -> Vec<GenericReportInfo> {
    if total_len == 0 {
        return Vec::new();
    }
    let mut ids = BTreeSet::<u8>::new();
    let mut bits_by_id = HashMap::<u8, usize>::new();
    if btn_count > 0 {
        let mut len = btn_count;
        let mut caps: Vec<HIDP_BUTTON_CAPS> = vec![std::mem::zeroed(); btn_count as usize];
        let st = HidP_GetButtonCaps(report_type, caps.as_mut_ptr(), &mut len, pp);
        if st >= 0 {
            for c in caps.iter().take(len as usize) {
                ids.insert(c.ReportID);
                let count = if c.IsRange != 0 {
                    c.Anonymous
                        .Range
                        .UsageMax
                        .saturating_sub(c.Anonymous.Range.UsageMin) as usize
                        + 1
                } else {
                    1
                };
                *bits_by_id.entry(c.ReportID).or_insert(0) += count;
            }
        }
    }
    if val_count > 0 {
        let mut len = val_count;
        let mut caps: Vec<HIDP_VALUE_CAPS> = vec![std::mem::zeroed(); val_count as usize];
        let st = HidP_GetValueCaps(report_type, caps.as_mut_ptr(), &mut len, pp);
        if st >= 0 {
            for c in caps.iter().take(len as usize) {
                ids.insert(c.ReportID);
                let usages = if c.IsRange != 0 && (c.BitField & 0x02) != 0 {
                    c.Anonymous
                        .Range
                        .UsageMax
                        .saturating_sub(c.Anonymous.Range.UsageMin) as usize
                        + 1
                } else {
                    1
                };
                let bits = (c.BitSize as usize)
                    .saturating_mul(c.ReportCount.max(1) as usize)
                    .saturating_mul(usages);
                *bits_by_id.entry(c.ReportID).or_insert(0) += bits;
            }
        }
    }
    if ids.is_empty() {
        ids.insert(0);
    }
    let max_body_len = total_len.saturating_sub(1);
    let single_id = ids.len() == 1;
    ids.into_iter()
        .map(|report_id| {
            let byte_len = if single_id {
                max_body_len
            } else {
                let est = (bits_by_id.get(&report_id).copied().unwrap_or(0).saturating_add(7) / 8)
                    .min(u16::MAX as usize) as u16;
                if est == 0 {
                    max_body_len
                } else {
                    est.min(max_body_len)
                }
            };
            GenericReportInfo { report_id, byte_len }
        })
        .collect()
}

pub fn enumerate_all_hid() -> Vec<GenericHidDeviceInfo> {
    let mut out = Vec::new();
    unsafe {
        let mut guid = GUID {
            data1: 0,
            data2: 0,
            data3: 0,
            data4: [0; 8],
        };
        HidD_GetHidGuid(&mut guid);
        let hdev = SetupDiGetClassDevsW(
            &guid,
            std::ptr::null(),
            std::ptr::null_mut(),
            DIGCF_PRESENT | DIGCF_DEVICEINTERFACE,
        );
        if hdev == INVALID_HANDLE_VALUE as isize {
            return out;
        }
        let mut index = 0u32;
        loop {
            let mut did: SP_DEVICE_INTERFACE_DATA = std::mem::zeroed();
            did.cbSize = std::mem::size_of::<SP_DEVICE_INTERFACE_DATA>() as u32;
            if SetupDiEnumDeviceInterfaces(hdev, std::ptr::null(), &guid, index, &mut did) == 0 {
                break;
            }
            index += 1;

            let mut required = 0u32;
            SetupDiGetDeviceInterfaceDetailW(
                hdev,
                &did,
                std::ptr::null_mut(),
                0,
                &mut required,
                std::ptr::null_mut(),
            );
            if required == 0 {
                continue;
            }
            let mut raw = vec![0u8; required as usize];
            let detail = raw.as_mut_ptr() as *mut SP_DEVICE_INTERFACE_DETAIL_DATA_W;
            (*detail).cbSize = if cfg!(target_pointer_width = "64") { 8 } else { 6 };
            if SetupDiGetDeviceInterfaceDetailW(
                hdev,
                &did,
                detail,
                required,
                &mut required,
                std::ptr::null_mut(),
            ) == 0
            {
                continue;
            }
            let path_ptr = (*detail).DevicePath.as_ptr();
            let mut plen = 0usize;
            while *path_ptr.add(plen) != 0 {
                plen += 1;
            }
            let path = String::from_utf16_lossy(std::slice::from_raw_parts(path_ptr, plen));

            let wide = wide_null(&path);
            let h = CreateFileW(
                wide.as_ptr(),
                0,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                std::ptr::null(),
                OPEN_EXISTING,
                0,
                std::ptr::null_mut(),
            );
            if h == INVALID_HANDLE_VALUE {
                continue;
            }

            let mut attrs: HIDD_ATTRIBUTES = std::mem::zeroed();
            attrs.Size = std::mem::size_of::<HIDD_ATTRIBUTES>() as u32;
            let got_attrs = HidD_GetAttributes(h, &mut attrs) != 0;

            let mut caps: HIDP_CAPS = std::mem::zeroed();
            let mut pp = std::mem::zeroed();
            let (got_caps, in_reps, out_reps, feat_reps) = if HidD_GetPreparsedData(h, &mut pp) != 0
            {
                let ok = HidP_GetCaps(pp, &mut caps) != 0;
                let ir = if ok {
                    collect_report_ids(
                        pp,
                        HidP_Input,
                        caps.NumberInputButtonCaps,
                        caps.NumberInputValueCaps,
                        caps.InputReportByteLength,
                    )
                } else {
                    Vec::new()
                };
                let or = if ok {
                    collect_report_ids(
                        pp,
                        HidP_Output,
                        caps.NumberOutputButtonCaps,
                        caps.NumberOutputValueCaps,
                        caps.OutputReportByteLength,
                    )
                } else {
                    Vec::new()
                };
                let fr = if ok {
                    collect_report_ids(
                        pp,
                        HidP_Feature,
                        caps.NumberFeatureButtonCaps,
                        caps.NumberFeatureValueCaps,
                        caps.FeatureReportByteLength,
                    )
                } else {
                    Vec::new()
                };
                HidD_FreePreparsedData(pp);
                (ok, ir, or, fr)
            } else {
                (false, Vec::new(), Vec::new(), Vec::new())
            };

            let product_name = read_hid_string(h, false);
            let manufacturer = read_hid_string(h, true);
            CloseHandle(h);

            if !got_attrs || !got_caps || attrs.VendorID == 0 {
                continue;
            }

            out.push(GenericHidDeviceInfo {
                path,
                vendor_id: attrs.VendorID,
                product_id: attrs.ProductID,
                version: attrs.VersionNumber,
                product_name,
                manufacturer,
                usage_page: caps.UsagePage,
                usage: caps.Usage,
                input_len: caps.InputReportByteLength,
                output_len: caps.OutputReportByteLength,
                feature_len: caps.FeatureReportByteLength,
                input_reports: in_reps,
                output_reports: out_reps,
                feature_reports: feat_reps,
            });
        }
        SetupDiDestroyDeviceInfoList(hdev);
    }
    out.sort_by_key(|d| (d.vendor_id, d.product_id, d.usage_page, d.usage));
    out
}

/// Owns the Win32 handles for an opened HID collection so they stay alive
/// until every in-flight IPC worker and the overlapped reader thread finish.
struct HandleGuard {
    ctrl_handle: isize,
    ctrl_has_rw: bool,
    in_handle: isize,
    stop_event: isize,
    in_len: usize,
    out_len: usize,
    feat_len: usize,
    stop: AtomicBool,
    last_feat_len: Mutex<HashMap<u8, usize>>,
}

impl Drop for HandleGuard {
    fn drop(&mut self) {
        unsafe {
            if self.stop_event != 0 {
                CloseHandle(self.stop_event as HANDLE);
            }
            if self.in_handle != 0 {
                CloseHandle(self.in_handle as HANDLE);
            }
            if self.ctrl_handle != 0 {
                CloseHandle(self.ctrl_handle as HANDLE);
            }
        }
    }
}

fn norm_key(path: &str) -> String {
    path.to_ascii_lowercase()
}

pub struct GenericHidManager {
    lifecycle_mu: Mutex<()>,
    open_devs: Mutex<HashMap<String, Arc<HandleGuard>>>,
    events: Arc<Mutex<Vec<GenericInputEvent>>>,
}

impl GenericHidManager {
    pub fn new() -> Self {
        Self {
            lifecycle_mu: Mutex::new(()),
            open_devs: Mutex::new(HashMap::new()),
            events: Arc::new(Mutex::new(Vec::new())),
        }
    }

    fn get_dev(&self, path: &str) -> Result<Arc<HandleGuard>, String> {
        let key = norm_key(path);
        let m = self.open_devs.lock().map_err(|_| "HID lock error".to_string())?;
        m.get(&key)
            .cloned()
            .ok_or_else(|| "HID device not open".to_string())
    }

    pub fn drain_input_events(&self) -> Vec<GenericInputEvent> {
        self.events
            .lock()
            .map(|mut q| std::mem::take(&mut *q))
            .unwrap_or_default()
    }

    pub fn open(&self, path: &str) -> Result<(), String> {
        let _lifecycle = self
            .lifecycle_mu
            .lock()
            .map_err(|_| "HID lifecycle lock error".to_string())?;
        let key = norm_key(path);
        if self.open_devs.lock().map(|m| m.contains_key(&key)).unwrap_or(false) {
            return Ok(());
        }
        let info = enumerate_all_hid()
            .into_iter()
            .find(|d| d.path.eq_ignore_ascii_case(path))
            .ok_or_else(|| "HID interface no longer present".to_string())?;

        let wide = wide_null(&info.path);
        // Dedicated control handle: never shared with blocking input ReadFile.
        // Fall back to zero desired access for OS-locked mouse-class control
        // collections (e.g., Razer) where HidD_GetFeature/SetFeature still work.
        let mut ctrl_has_rw = true;
        let mut ctrl_h = unsafe {
            CreateFileW(
                wide.as_ptr(),
                GENERIC_READ | GENERIC_WRITE,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                std::ptr::null(),
                OPEN_EXISTING,
                0,
                std::ptr::null_mut(),
            )
        };
        if ctrl_h == INVALID_HANDLE_VALUE {
            ctrl_has_rw = false;
            ctrl_h = unsafe {
                CreateFileW(
                    wide.as_ptr(),
                    0,
                    FILE_SHARE_READ | FILE_SHARE_WRITE,
                    std::ptr::null(),
                    OPEN_EXISTING,
                    0,
                    std::ptr::null_mut(),
                )
            };
        }
        if ctrl_h == INVALID_HANDLE_VALUE {
            return Err(format!(
                "Cannot open HID device {:04X}:{:04X} (may be locked by OS or another app)",
                info.vendor_id, info.product_id
            ));
        }

        let in_len = info.input_len as usize;
        let out_len = info.output_len as usize;
        let feat_len = info.feature_len as usize;

        // Open a separate OVERLAPPED handle solely for inputreport reading so
        // ReadFile never blocks or serializes feature/output requests.
        let mut in_h: HANDLE = std::ptr::null_mut();
        let mut stop_ev: HANDLE = std::ptr::null_mut();
        if in_len > 0 {
            let candidate = unsafe {
                CreateFileW(
                    wide.as_ptr(),
                    GENERIC_READ,
                    FILE_SHARE_READ | FILE_SHARE_WRITE,
                    std::ptr::null(),
                    OPEN_EXISTING,
                    FILE_FLAG_OVERLAPPED,
                    std::ptr::null_mut(),
                )
            };
            if candidate != INVALID_HANDLE_VALUE {
                let ev = unsafe { CreateEventW(std::ptr::null(), 1, 0, std::ptr::null()) };
                if !ev.is_null() {
                    in_h = candidate;
                    stop_ev = ev;
                } else {
                    unsafe { CloseHandle(candidate) };
                }
            }
        }

        let guard = Arc::new(HandleGuard {
            ctrl_handle: ctrl_h as isize,
            ctrl_has_rw,
            in_handle: in_h as isize,
            stop_event: stop_ev as isize,
            in_len,
            out_len,
            feat_len,
            stop: AtomicBool::new(false),
            last_feat_len: Mutex::new(HashMap::new()),
        });

        if !in_h.is_null() && !stop_ev.is_null() {
            let dev_c = Arc::clone(&guard);
            let ev_q = Arc::clone(&self.events);
            let path_c = path.to_string();
            let spawn_res = thread::Builder::new()
                .name("omnimouse-hid-in".into())
                .spawn(move || {
                    let io_ev = unsafe { CreateEventW(std::ptr::null(), 1, 0, std::ptr::null()) };
                    if io_ev.is_null() {
                        return;
                    }
                    let mut buf = vec![0u8; dev_c.in_len.max(64)];
                    while !dev_c.stop.load(Ordering::Acquire) {
                        let mut ov: OVERLAPPED = unsafe { std::mem::zeroed() };
                        ov.hEvent = io_ev;
                        let mut read_bytes = 0u32;
                        let ok = unsafe {
                            ReadFile(
                                dev_c.in_handle as HANDLE,
                                buf.as_mut_ptr() as *mut _,
                                dev_c.in_len as u32,
                                &mut read_bytes,
                                &mut ov,
                            )
                        };
                        if ok == 0 {
                            let err = unsafe { GetLastError() };
                            if err != ERROR_IO_PENDING {
                                break;
                            }
                            let handles = [io_ev, dev_c.stop_event as HANDLE];
                            let wait =
                                unsafe { WaitForMultipleObjects(2, handles.as_ptr(), 0, INFINITE) };
                            if wait != WAIT_OBJECT_0 {
                                unsafe {
                                    CancelIoEx(dev_c.in_handle as HANDLE, &ov);
                                    GetOverlappedResult(
                                        dev_c.in_handle as HANDLE,
                                        &ov,
                                        &mut read_bytes,
                                        1,
                                    );
                                }
                                break;
                            }
                            let got = unsafe {
                                GetOverlappedResult(
                                    dev_c.in_handle as HANDLE,
                                    &ov,
                                    &mut read_bytes,
                                    0,
                                )
                            };
                            if got == 0 {
                                break;
                            }
                        }
                        if dev_c.stop.load(Ordering::Acquire) {
                            break;
                        }
                        if read_bytes > 0 {
                            let n = (read_bytes as usize).min(buf.len());
                            let report_id = buf[0];
                            let data = buf[1..n].to_vec();
                            if let Ok(mut q) = ev_q.lock() {
                                q.push(GenericInputEvent {
                                    path: path_c.clone(),
                                    report_id,
                                    data,
                                });
                                if q.len() > 256 {
                                    let drain = q.len() - 256;
                                    q.drain(0..drain);
                                }
                            }
                        }
                    }
                    unsafe { CloseHandle(io_ev) };
                });
            if spawn_res.is_err() {
                guard.stop.store(true, Ordering::Release);
            }
        }

        if let Ok(mut m) = self.open_devs.lock() {
            m.insert(key, guard);
        }
        Ok(())
    }

    pub fn close(&self, path: &str) {
        let _lifecycle = match self.lifecycle_mu.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        let key = norm_key(path);
        let removed = self.open_devs.lock().ok().and_then(|mut m| m.remove(&key));
        if let Some(dev) = removed {
            dev.stop.store(true, Ordering::Release);
            unsafe {
                if dev.stop_event != 0 {
                    SetEvent(dev.stop_event as HANDLE);
                }
                if dev.in_handle != 0 {
                    CancelIoEx(dev.in_handle as HANDLE, std::ptr::null());
                }
            }
            // Handles close cleanly in HandleGuard::drop once reader + workers drop their Arcs.
        }
    }

    pub fn close_all(&self) {
        let _lifecycle = match self.lifecycle_mu.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        let removed: Vec<Arc<HandleGuard>> = self
            .open_devs
            .lock()
            .map(|mut m| m.drain().map(|(_, v)| v).collect())
            .unwrap_or_default();
        for dev in removed {
            dev.stop.store(true, Ordering::Release);
            unsafe {
                if dev.stop_event != 0 {
                    SetEvent(dev.stop_event as HANDLE);
                }
                if dev.in_handle != 0 {
                    CancelIoEx(dev.in_handle as HANDLE, std::ptr::null());
                }
            }
        }
    }

    pub fn send_feature(&self, path: &str, report_id: u8, data: &[u8]) -> Result<(), String> {
        let dev = self.get_dev(path)?;
        let feat_len = dev.feat_len.max(1 + data.len());
        let mut buf = vec![0u8; feat_len];
        buf[0] = report_id;
        let copy = data.len().min(feat_len.saturating_sub(1));
        buf[1..1 + copy].copy_from_slice(&data[..copy]);
        let ok = unsafe {
            HidD_SetFeature(dev.ctrl_handle as HANDLE, buf.as_ptr() as *const _, feat_len as u32)
        };
        if ok != 0 {
            if let Ok(mut map) = dev.last_feat_len.lock() {
                map.insert(report_id, feat_len);
            }
            Ok(())
        } else {
            Err(format!("HidD_SetFeature failed for report 0x{report_id:02X}"))
        }
    }

    pub fn receive_feature(&self, path: &str, report_id: u8) -> Result<Vec<u8>, String> {
        let dev = self.get_dev(path)?;
        let cached_len = dev
            .last_feat_len
            .lock()
            .ok()
            .and_then(|m| m.get(&report_id).copied())
            .unwrap_or(0);
        let feat_len = dev.feat_len.max(cached_len);
        if feat_len == 0 {
            return Err(format!(
                "Unknown feature report length for report 0x{report_id:02X}"
            ));
        }
        let mut buf = vec![0u8; feat_len];
        buf[0] = report_id;
        let ok = unsafe {
            HidD_GetFeature(dev.ctrl_handle as HANDLE, buf.as_mut_ptr() as *mut _, feat_len as u32)
        };
        if ok != 0 {
            Ok(buf)
        } else {
            Err(format!("HidD_GetFeature failed for report 0x{report_id:02X}"))
        }
    }

    pub fn send_report(&self, path: &str, report_id: u8, data: &[u8]) -> Result<(), String> {
        let dev = self.get_dev(path)?;
        let out_len = dev.out_len.max(1 + data.len());
        let mut buf = vec![0u8; out_len];
        buf[0] = report_id;
        let copy = data.len().min(out_len.saturating_sub(1));
        buf[1..1 + copy].copy_from_slice(&data[..copy]);
        if dev.ctrl_has_rw {
            let mut written = 0u32;
            let ok = unsafe {
                WriteFile(
                    dev.ctrl_handle as HANDLE,
                    buf.as_ptr() as *const _,
                    out_len as u32,
                    &mut written,
                    std::ptr::null_mut(),
                )
            };
            if ok != 0 {
                return Ok(());
            }
        }
        let fb = unsafe {
            HidD_SetOutputReport(dev.ctrl_handle as HANDLE, buf.as_ptr() as *const _, out_len as u32)
        };
        if fb != 0 {
            Ok(())
        } else {
            Err(format!("Output report 0x{report_id:02X} failed"))
        }
    }
}

impl Drop for GenericHidManager {
    fn drop(&mut self) {
        self.close_all();
    }
}
