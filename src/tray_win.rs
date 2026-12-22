//! Opt-in pure-Win32 system tray icon for OmniKeyboard.
//! Created ONLY when the user enables tray mode; removed cleanly on disable/exit.

use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::Shell::{
    Shell_NotifyIconW, NIF_ICON, NIF_MESSAGE, NIF_TIP, NIM_ADD, NIM_DELETE, NIM_MODIFY,
    NOTIFYICONDATAW,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    AppendMenuW, CreatePopupMenu, CreateWindowExW, DefWindowProcW, DestroyMenu, DestroyWindow,
    DispatchMessageW, GetCursorPos, GetMessageW, LoadIconW, PostMessageW, PostQuitMessage,
    RegisterClassW, SetForegroundWindow, TrackPopupMenu, TranslateMessage, MF_CHECKED,
    MF_SEPARATOR, MF_STRING, MF_UNCHECKED, MSG, TPM_BOTTOMALIGN, TPM_LEFTALIGN, TPM_RETURNCMD,
    WM_APP, WM_CLOSE, WM_DESTROY, WM_LBUTTONDBLCLK, WM_LBUTTONUP, WM_RBUTTONUP, WNDCLASSW,
};

const WM_TRAY_CALLBACK: u32 = WM_APP + 52;
const WM_TRAY_UPDATE: u32 = WM_APP + 53;

const MENU_OPEN: usize = 1001;
const MENU_REFRESH: usize = 1002;
const MENU_LED_OFF: usize = 1003;
const MENU_EXIT: usize = 1004;
const MENU_PRESET_BASE: usize = 2000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TrayAction {
    OpenWindow,
    RefreshStatus,
    SwitchPreset(usize),
    LedOff,
    ExitApp,
}

static GLOBAL_TX: Mutex<Option<Sender<TrayAction>>> = Mutex::new(None);
static GLOBAL_TIP: Mutex<Option<String>> = Mutex::new(None);
static GLOBAL_PRESETS: Mutex<(Vec<String>, Option<usize>)> = Mutex::new((Vec::new(), None));

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn fill_fixed(dst: &mut [u16], text: &str) {
    dst.fill(0);
    let max = dst.len().saturating_sub(1);
    for (i, ch) in text.encode_utf16().take(max).enumerate() {
        dst[i] = ch;
    }
}

pub struct TrayHandle {
    hwnd: Arc<Mutex<isize>>,
    pub rx: Receiver<TrayAction>,
    active: bool,
}

impl TrayHandle {
    pub fn inactive() -> Self {
        let (_tx, rx) = mpsc::channel();
        Self {
            hwnd: Arc::new(Mutex::new(0)),
            rx,
            active: false,
        }
    }

    pub fn is_active(&self) -> bool {
        self.active
    }

    pub fn start(initial_tip: String) -> Self {
        let (tx, rx) = mpsc::channel::<TrayAction>();
        if let Ok(mut g) = GLOBAL_TX.lock() {
            *g = Some(tx);
        }
        if let Ok(mut g) = GLOBAL_TIP.lock() {
            *g = Some(initial_tip);
        }
        let hwnd_slot = Arc::new(Mutex::new(0isize));
        let hwnd_thread = Arc::clone(&hwnd_slot);

        let _ = thread::Builder::new()
            .name("omnikeyboard-tray".into())
            .spawn(move || unsafe {
                let hinst = GetModuleHandleW(std::ptr::null());
                let class_name = wide("OmniKeyboardTrayWnd");
                let wc = WNDCLASSW {
                    style: 0,
                    lpfnWndProc: Some(tray_wndproc),
                    cbClsExtra: 0,
                    cbWndExtra: 0,
                    hInstance: hinst,
                    hIcon: std::ptr::null_mut(),
                    hCursor: std::ptr::null_mut(),
                    hbrBackground: std::ptr::null_mut(),
                    lpszMenuName: std::ptr::null(),
                    lpszClassName: class_name.as_ptr(),
                };
                RegisterClassW(&wc);
                let hwnd = CreateWindowExW(
                    0,
                    class_name.as_ptr(),
                    class_name.as_ptr(),
                    0,
                    0,
                    0,
                    0,
                    0,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    hinst,
                    std::ptr::null(),
                );
                if hwnd.is_null() {
                    return;
                }
                if let Ok(mut slot) = hwnd_thread.lock() {
                    *slot = hwnd as isize;
                }

                let mut nid: NOTIFYICONDATAW = std::mem::zeroed();
                nid.cbSize = std::mem::size_of::<NOTIFYICONDATAW>() as u32;
                nid.hWnd = hwnd;
                nid.uID = 1;
                nid.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP;
                nid.uCallbackMessage = WM_TRAY_CALLBACK;
                nid.hIcon = LoadIconW(hinst, 1usize as *const u16);
                if let Ok(t) = GLOBAL_TIP.lock() {
                    fill_fixed(&mut nid.szTip, t.as_deref().unwrap_or("OmniKeyboard"));
                }
                Shell_NotifyIconW(NIM_ADD, &nid);

                let mut msg: MSG = std::mem::zeroed();
                while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                    TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }

                Shell_NotifyIconW(NIM_DELETE, &nid);
                if let Ok(mut slot) = hwnd_thread.lock() {
                    *slot = 0;
                }
            });

        Self {
            hwnd: hwnd_slot,
            rx,
            active: true,
        }
    }

    pub fn set_tooltip(&self, tip: String) {
        if !self.active {
            return;
        }
        if let Ok(mut g) = GLOBAL_TIP.lock() {
            *g = Some(tip);
        }
        if let Ok(h) = self.hwnd.lock() {
            if *h != 0 {
                unsafe {
                    PostMessageW(*h as HWND, WM_TRAY_UPDATE, 0, 0);
                }
            }
        }
    }

    pub fn set_presets(&self, names: Vec<String>, active_idx: Option<usize>) {
        if let Ok(mut g) = GLOBAL_PRESETS.lock() {
            *g = (names, active_idx);
        }
    }

    pub fn stop(&mut self) {
        if !self.active {
            return;
        }
        self.active = false;
        if let Ok(h) = self.hwnd.lock() {
            if *h != 0 {
                unsafe {
                    PostMessageW(*h as HWND, WM_CLOSE, 0, 0);
                }
            }
        }
    }
}

impl Drop for TrayHandle {
    fn drop(&mut self) {
        self.stop();
    }
}

unsafe extern "system" fn tray_wndproc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    match msg {
        WM_TRAY_CALLBACK => {
            let ev = (lparam & 0xFFFF) as u32;
            if ev == WM_LBUTTONUP || ev == WM_LBUTTONDBLCLK {
                if let Ok(g) = GLOBAL_TX.lock() {
                    if let Some(tx) = g.as_ref() {
                        let _ = tx.send(TrayAction::OpenWindow);
                    }
                }
            } else if ev == WM_RBUTTONUP {
                let menu = CreatePopupMenu();
                let open_lbl = wide("Open OmniKeyboard");
                let ref_lbl = wide("Refresh status");
                let led_lbl = wide("Lights off");
                let exit_lbl = wide("Exit completely");
                AppendMenuW(menu, MF_STRING, MENU_OPEN, open_lbl.as_ptr());
                AppendMenuW(menu, MF_STRING, MENU_REFRESH, ref_lbl.as_ptr());
                AppendMenuW(menu, MF_STRING, MENU_LED_OFF, led_lbl.as_ptr());
                let snap = GLOBAL_PRESETS.lock().ok().map(|g| (g.0.clone(), g.1));
                if let Some((names, active)) = snap {
                    if !names.is_empty() {
                        AppendMenuW(menu, MF_SEPARATOR, 0, std::ptr::null());
                        for (i, n) in names.iter().take(10).enumerate() {
                            let lbl = wide(&format!("{}. {}", i + 1, n));
                            let flags = MF_STRING
                                | if active == Some(i) {
                                    MF_CHECKED
                                } else {
                                    MF_UNCHECKED
                                };
                            AppendMenuW(menu, flags, MENU_PRESET_BASE + i, lbl.as_ptr());
                        }
                    }
                }
                AppendMenuW(menu, MF_SEPARATOR, 0, std::ptr::null());
                AppendMenuW(menu, MF_STRING, MENU_EXIT, exit_lbl.as_ptr());

                let mut pt = POINT { x: 0, y: 0 };
                GetCursorPos(&mut pt);
                SetForegroundWindow(hwnd);
                let cmd = TrackPopupMenu(
                    menu,
                    TPM_RETURNCMD | TPM_LEFTALIGN | TPM_BOTTOMALIGN,
                    pt.x,
                    pt.y,
                    0,
                    hwnd,
                    std::ptr::null(),
                ) as usize;
                DestroyMenu(menu);

                if let Ok(g) = GLOBAL_TX.lock() {
                    if let Some(tx) = g.as_ref() {
                        match cmd {
                            MENU_OPEN => {
                                let _ = tx.send(TrayAction::OpenWindow);
                            }
                            MENU_REFRESH => {
                                let _ = tx.send(TrayAction::RefreshStatus);
                            }
                            MENU_LED_OFF => {
                                let _ = tx.send(TrayAction::LedOff);
                            }
                            MENU_EXIT => {
                                let _ = tx.send(TrayAction::ExitApp);
                            }
                            c if (MENU_PRESET_BASE..MENU_PRESET_BASE + 10).contains(&c) => {
                                let _ = tx.send(TrayAction::SwitchPreset(c - MENU_PRESET_BASE));
                            }
                            _ => {}
                        }
                    }
                }
            }
            0
        }
        WM_TRAY_UPDATE => {
            let mut nid: NOTIFYICONDATAW = std::mem::zeroed();
            nid.cbSize = std::mem::size_of::<NOTIFYICONDATAW>() as u32;
            nid.hWnd = hwnd;
            nid.uID = 1;
            nid.uFlags = NIF_TIP;
            if let Ok(g) = GLOBAL_TIP.lock() {
                fill_fixed(&mut nid.szTip, g.as_deref().unwrap_or("OmniKeyboard"));
            }
            Shell_NotifyIconW(NIM_MODIFY, &nid);
            0
        }
        WM_CLOSE => {
            DestroyWindow(hwnd);
            0
        }
        WM_DESTROY => {
            PostQuitMessage(0);
            0
        }
        _ => DefWindowProcW(hwnd, msg, wparam, lparam),
    }
}
