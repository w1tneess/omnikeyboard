#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#![allow(dead_code)]

mod hid_generic;
mod hid_win;
mod profile;
mod protocol;
mod tray_win;
mod win_kb;

use hid_generic::{enumerate_all_hid, GenericHidManager};
use hid_win::{active_foreground_exe, list_running_apps, HidBridge, HidCommand, HidEvent};
use profile::{
    app_state_path, export_state_json, import_state_json, load_state, save_state, AppState,
};
use protocol::FireflyLighting;
use serde::Deserialize;
use serde_json::json;
use std::borrow::Cow;
use std::cell::RefCell;
use std::collections::BTreeMap;
use std::rc::Rc;
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};
use tao::dpi::LogicalSize;
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tao::platform::windows::WindowExtWindows;
use tao::window::{Icon, WindowBuilder};
use tray_win::{TrayAction, TrayHandle};
use win_kb::{apply_system_keyboard, read_system_keyboard, WinKeyboardSettings};
use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_USE_IMMERSIVE_DARK_MODE};
use wry::http::{header::CONTENT_TYPE, Response, StatusCode};
use wry::WebViewBuilder;

static UI_HTML: &str = include_str!("../ui/index.html");
static UI_CSS: &str = include_str!("../ui/styles.css");
static UI_JS: &str = include_str!("../ui/app.js");
static UI_DESIGNS_JS: &str = include_str!("../ui/designs.js");
static UI_WEBHID_BRIDGE: &str = include_str!("../ui/webhid-bridge.js");
static UI_UNIVERSAL_JS: &str = include_str!("../ui/universal.js");
static UI_OM_KB_PROTOCOL: &[u8] = include_bytes!("../ui/protocol/om-keyboard-protocol.js");
static UI_FONT_DM_SANS: &[u8] = include_bytes!("../ui/fonts/DMSans-Variable.ttf");
static UI_LOGO_SVG: &[u8] = include_bytes!("../ui/logo.svg");
static APP_ICON_RGBA: &[u8] = include_bytes!("../assets/icon-64.rgba");

enum UserEvent {
    Ipc(String),
    Tick,
    GhidReply {
        id: u64,
        ok: bool,
        payload: serde_json::Value,
    },
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum IpcMessage {
    Ready,
    GhidCall {
        id: u64,
        op: String,
        #[serde(default)]
        path: String,
        #[serde(default, rename = "reportId")]
        report_id: u8,
        #[serde(default)]
        data: Vec<u8>,
    },
    Rescan,
    QueryStatus,
    ClearLogs,
    SaveState { state: AppState },
    ExportJson,
    ImportJson { json: String },
    ApplyLighting {
        lighting: FireflyLighting,
        #[serde(default)]
        force: bool,
    },
    ApplyPerKey {
        colors: BTreeMap<u8, [u8; 3]>,
        brightness: u8,
        custom_rgb: [u8; 3],
    },
    SaveAndExit { lighting: FireflyLighting },
    ReloadWinKb,
    ApplyWinKb { win_kb: WinKeyboardSettings },
    ListRunningApps,
    OpenConfigFolder,
    OpenWinKbSettings,
}

fn build_app_icon() -> Option<Icon> {
    Icon::from_rgba(APP_ICON_RGBA.to_vec(), 64, 64).ok()
}

fn enable_dark_titlebar(hwnd: isize) {
    let dark: i32 = 1;
    unsafe {
        let _ = DwmSetWindowAttribute(
            hwnd as *mut _,
            DWMWA_USE_IMMERSIVE_DARK_MODE as u32,
            &dark as *const i32 as *const _,
            std::mem::size_of::<i32>() as u32,
        );
    }
}

fn push_js(webview: &wry::WebView, value: &serde_json::Value) {
    if let Ok(encoded) = serde_json::to_string(value) {
        let script = format!("window.__kbReceive && window.__kbReceive({encoded});");
        let _ = webview.evaluate_script(&script);
    }
}

fn serve_asset(path: &str) -> Response<Cow<'static, [u8]>> {
    let (status, mime, body): (StatusCode, &str, Cow<'static, [u8]>) = match path {
        "/" | "/index.html" => (StatusCode::OK, "text/html; charset=utf-8", Cow::Borrowed(UI_HTML.as_bytes())),
        "/styles.css" => (StatusCode::OK, "text/css; charset=utf-8", Cow::Borrowed(UI_CSS.as_bytes())),
        "/app.js" => (StatusCode::OK, "application/javascript; charset=utf-8", Cow::Borrowed(UI_JS.as_bytes())),
        "/designs.js" => (StatusCode::OK, "application/javascript; charset=utf-8", Cow::Borrowed(UI_DESIGNS_JS.as_bytes())),
        "/webhid-bridge.js" => (StatusCode::OK, "application/javascript; charset=utf-8", Cow::Borrowed(UI_WEBHID_BRIDGE.as_bytes())),
        "/universal.js" => (StatusCode::OK, "application/javascript; charset=utf-8", Cow::Borrowed(UI_UNIVERSAL_JS.as_bytes())),
        "/protocol/om-keyboard-protocol.js" => (StatusCode::OK, "application/javascript; charset=utf-8", Cow::Borrowed(UI_OM_KB_PROTOCOL)),
        "/fonts/DMSans-Variable.ttf" => (StatusCode::OK, "font/ttf", Cow::Borrowed(UI_FONT_DM_SANS)),
        "/logo.svg" => (StatusCode::OK, "image/svg+xml", Cow::Borrowed(UI_LOGO_SVG)),
        _ => (StatusCode::NOT_FOUND, "text/plain", Cow::Borrowed(b"Not found")),
    };
    Response::builder()
        .status(status)
        .header(CONTENT_TYPE, mime)
        .body(body)
        .unwrap()
}

fn format_tray_tip(snap: &hid_win::DeviceSnapshot) -> String {
    if snap.connected {
        let mode = snap
            .status
            .as_ref()
            .map(|s| s.mode_name.as_str())
            .unwrap_or("Connected");
        let fw = snap
            .firmware
            .as_ref()
            .map(|f| f.version.as_str())
            .unwrap_or("");
        if fw.is_empty() {
            format!("OmniKeyboard — {mode}")
        } else {
            format!("OmniKeyboard — {mode} · FW {fw}")
        }
    } else {
        "OmniKeyboard — Disconnected".into()
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let mut builder = WindowBuilder::new()
        .with_title("OmniKeyboard — Universal Keyboard Studio")
        .with_inner_size(LogicalSize::new(1280.0, 840.0))
        .with_min_inner_size(LogicalSize::new(980.0, 660.0));
    if let Some(icon) = build_app_icon() {
        builder = builder.with_window_icon(Some(icon));
    }
    let window = builder.build(&event_loop)?;
    enable_dark_titlebar(window.hwnd());

    let bridge = HidBridge::spawn();
    let ghid = Arc::new(GenericHidManager::new());
    let initial_state = load_state();
    let initial_tray_on = initial_state.tray_mode;
    let app_state = Rc::new(RefCell::new(initial_state));

    let mut tray = if initial_tray_on {
        let t = TrayHandle::start(format_tray_tip(&bridge.snapshot()));
        let st = app_state.borrow();
        let active_idx = st
            .active_preset_id
            .as_ref()
            .and_then(|id| st.presets.iter().position(|p| &p.id == id));
        t.set_presets(st.presets.iter().map(|p| p.name.clone()).collect(), active_idx);
        t
    } else {
        TrayHandle::inactive()
    };

    let mut last_tray_tip = String::new();
    let mut last_fg_check = Instant::now();
    let mut last_switched_preset: Option<String> = None;

    let ipc_proxy = event_loop.create_proxy();
    let webview = WebViewBuilder::new()
        .with_background_color((12, 13, 15, 255))
        .with_custom_protocol("app".into(), |_id, req| serve_asset(req.uri().path()))
        .with_ipc_handler(move |req| {
            let _ = ipc_proxy.send_event(UserEvent::Ipc(req.body().clone()));
        })
        .with_url("http://app.localhost/index.html")
        .build(&window)?;

    let tick_proxy = proxy.clone();
    thread::Builder::new()
        .name("omnikeyboard-ui-tick".into())
        .spawn(move || loop {
            thread::sleep(Duration::from_millis(450));
            if tick_proxy.send_event(UserEvent::Tick).is_err() {
                break;
            }
        })?;

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                if app_state.borrow().tray_mode && tray.is_active() {
                    window.set_visible(false);
                } else {
                    ghid.close_all();
                    tray.stop();
                    *control_flow = ControlFlow::Exit;
                }
            }
            Event::UserEvent(UserEvent::GhidReply { id, ok, payload }) => {
                if let Ok(encoded) = serde_json::to_string(&payload) {
                    let script = format!(
                        "window.__nativeHidResolve && window.__nativeHidResolve({id}, {ok}, {encoded});"
                    );
                    let _ = webview.evaluate_script(&script);
                }
            }
            Event::UserEvent(UserEvent::Tick) => {
                let snap = bridge.snapshot();
                let logs = bridge.drain_logs();
                let events = bridge.drain_events();
                let mut should_exit = false;

                for ev in &events {
                    if let HidEvent::ExitReady = ev {
                        should_exit = true;
                    }
                }

                // Drain generic WebHID input reports
                let ghid_inputs = ghid.drain_input_events();
                if !ghid_inputs.is_empty() {
                    if let Ok(encoded) = serde_json::to_string(&ghid_inputs) {
                        let script = format!(
                            "window.__nativeHidInput && window.__nativeHidInput({encoded});"
                        );
                        let _ = webview.evaluate_script(&script);
                    }
                }

                // Handle tray actions
                let mut tray_actions = Vec::new();
                while let Ok(a) = tray.rx.try_recv() {
                    tray_actions.push(a);
                }
                for a in tray_actions {
                    match a {
                        TrayAction::OpenWindow => {
                            window.set_visible(true);
                            window.set_focus();
                        }
                        TrayAction::RefreshStatus => bridge.send(HidCommand::QueryStatus),
                        TrayAction::LedOff => {
                            bridge.send(HidCommand::ApplyLighting {
                                lighting: FireflyLighting {
                                    mode: 0,
                                    brightness: 0,
                                    speed: 1,
                                    direction: 1,
                                    color: 6,
                                    custom_rgb: [0, 0, 0],
                                },
                                force: true,
                            });
                        }
                        TrayAction::SwitchPreset(idx) => {
                            let maybe_preset = app_state.borrow().presets.get(idx).cloned();
                            if let Some(p) = maybe_preset {
                                if p.kind == "perkey" {
                                    bridge.send(HidCommand::ApplyPerKey {
                                        colors: p.per_key_colors,
                                        brightness: p.lighting.brightness,
                                        custom_rgb: p.lighting.custom_rgb,
                                    });
                                } else {
                                    bridge.send(HidCommand::ApplyLighting {
                                        lighting: p.lighting,
                                        force: false,
                                    });
                                }
                                let mut st = app_state.borrow_mut();
                                st.active_preset_id = Some(p.id.clone());
                                let _ = save_state(&st);
                            }
                        }
                        TrayAction::ExitApp => should_exit = true,
                    }
                }

                // Update tray tooltip
                if tray.is_active() {
                    let tip = format_tray_tip(&snap);
                    if tip != last_tray_tip {
                        last_tray_tip = tip.clone();
                        tray.set_tooltip(tip);
                    }
                }

                // Per-app auto-switching (checked every 2.5s; WriteGuard protects flash)
                if last_fg_check.elapsed() >= Duration::from_millis(2500) {
                    last_fg_check = Instant::now();
                    let rule_hit = {
                        let st = app_state.borrow();
                        if st.auto_switch_enabled && snap.connected {
                            active_foreground_exe().and_then(|exe| {
                                st.app_rules
                                    .iter()
                                    .find(|r| r.enabled && exe.eq_ignore_ascii_case(r.exe_name.trim()))
                                    .and_then(|r| {
                                        st.presets.iter().find(|p| p.id == r.preset_id).cloned()
                                    })
                            })
                        } else {
                            None
                        }
                    };
                    if let Some(preset) = rule_hit {
                        if last_switched_preset.as_deref() != Some(preset.id.as_str()) {
                            last_switched_preset = Some(preset.id.clone());
                            if preset.kind == "perkey" {
                                bridge.send(HidCommand::ApplyPerKey {
                                    colors: preset.per_key_colors.clone(),
                                    brightness: preset.lighting.brightness,
                                    custom_rgb: preset.lighting.custom_rgb,
                                });
                            } else {
                                bridge.send(HidCommand::ApplyLighting {
                                    lighting: preset.lighting.clone(),
                                    force: false,
                                });
                            }
                            push_js(
                                &webview,
                                &json!({
                                    "type": "auto_switch",
                                    "preset_id": preset.id,
                                    "preset_name": preset.name
                                }),
                            );
                        }
                    }
                }

                push_js(
                    &webview,
                    &json!({
                        "type": "tick",
                        "snapshot": snap,
                        "logs": logs,
                        "events": events,
                    }),
                );

                if should_exit {
                    ghid.close_all();
                    tray.stop();
                    *control_flow = ControlFlow::Exit;
                }
            }
            Event::UserEvent(UserEvent::Ipc(body)) => {
                let Ok(msg) = serde_json::from_str::<IpcMessage>(&body) else {
                    return;
                };
                match msg {
                    IpcMessage::Ready => {
                        let st = app_state.borrow().clone();
                        let snap = bridge.snapshot();
                        let win_kb = read_system_keyboard();
                        push_js(
                            &webview,
                            &json!({
                                "type": "init",
                                "state": st,
                                "snapshot": snap,
                                "win_kb": win_kb,
                                "config_path": app_state_path().to_string_lossy(),
                                "version": env!("CARGO_PKG_VERSION"),
                            }),
                        );
                    }
                    IpcMessage::GhidCall {
                        id,
                        op,
                        path,
                        report_id,
                        data,
                    } => {
                        let ghid_clone = Arc::clone(&ghid);
                        let p = proxy.clone();
                        thread::spawn(move || {
                            let res: Result<serde_json::Value, String> = match op.as_str() {
                                "list" => serde_json::to_value(enumerate_all_hid())
                                    .map_err(|e| e.to_string()),
                                "open" => ghid_clone.open(&path).map(|_| json!(true)),
                                "close" => {
                                    ghid_clone.close(&path);
                                    Ok(json!(true))
                                }
                                "close_all" => {
                                    ghid_clone.close_all();
                                    Ok(json!(true))
                                }
                                "send_feature" => ghid_clone
                                    .send_feature(&path, report_id, &data)
                                    .map(|_| json!(true)),
                                "receive_feature" => ghid_clone
                                    .receive_feature(&path, report_id)
                                    .map(|b| json!(b)),
                                "send_report" => ghid_clone
                                    .send_report(&path, report_id, &data)
                                    .map(|_| json!(true)),
                                _ => Err(format!("Unknown HID op: {op}")),
                            };
                            let (ok, payload) = match res {
                                Ok(v) => (true, v),
                                Err(e) => (false, json!(e)),
                            };
                            let _ = p.send_event(UserEvent::GhidReply { id, ok, payload });
                        });
                    }
                    IpcMessage::Rescan => {
                        bridge.send(HidCommand::Rescan);
                    }
                    IpcMessage::QueryStatus => {
                        bridge.send(HidCommand::QueryStatus);
                    }
                    IpcMessage::ClearLogs => {
                        bridge.send(HidCommand::ClearLogs);
                    }
                    IpcMessage::SaveState { state } => {
                        let clean = state.normalized();
                        let want_tray = clean.tray_mode;
                        let active_idx = clean
                            .active_preset_id
                            .as_ref()
                            .and_then(|id| clean.presets.iter().position(|p| &p.id == id));
                        let preset_names: Vec<String> =
                            clean.presets.iter().map(|p| p.name.clone()).collect();
                        if want_tray && !tray.is_active() {
                            tray = TrayHandle::start(format_tray_tip(&bridge.snapshot()));
                            last_tray_tip.clear();
                        } else if !want_tray && tray.is_active() {
                            tray.stop();
                        }
                        tray.set_presets(preset_names, active_idx);
                        let _ = save_state(&clean);
                        *app_state.borrow_mut() = clean;
                    }
                    IpcMessage::ExportJson => {
                        let st = app_state.borrow().clone();
                        match export_state_json(&st) {
                            Ok(json_str) => {
                                push_js(&webview, &json!({ "type": "export_json", "json": json_str }));
                            }
                            Err(err) => {
                                push_js(&webview, &json!({ "type": "toast", "level": "bad", "message": err }));
                            }
                        }
                    }
                    IpcMessage::ImportJson { json: raw } => match import_state_json(&raw) {
                        Ok(clean) => {
                            let _ = save_state(&clean);
                            *app_state.borrow_mut() = clean.clone();
                            push_js(&webview, &json!({ "type": "state_replaced", "state": clean }));
                            push_js(&webview, &json!({ "type": "toast", "level": "ok", "message": "Imported backup JSON" }));
                        }
                        Err(err) => {
                            push_js(&webview, &json!({ "type": "toast", "level": "bad", "message": err }));
                        }
                    },
                    IpcMessage::ApplyLighting { lighting, force } => {
                        bridge.send(HidCommand::ApplyLighting { lighting, force });
                    }
                    IpcMessage::ApplyPerKey {
                        colors,
                        brightness,
                        custom_rgb,
                    } => {
                        bridge.send(HidCommand::ApplyPerKey {
                            colors,
                            brightness,
                            custom_rgb,
                        });
                    }
                    IpcMessage::SaveAndExit { lighting } => {
                        let st = app_state.borrow().clone();
                        let _ = save_state(&st);
                        bridge.send(HidCommand::ApplyAndExit { lighting });
                    }
                    IpcMessage::ReloadWinKb => {
                        let cfg = read_system_keyboard();
                        push_js(&webview, &json!({ "type": "win_kb", "win_kb": cfg }));
                    }
                    IpcMessage::ApplyWinKb { win_kb } => match apply_system_keyboard(&win_kb) {
                        Ok(applied) => {
                            push_js(&webview, &json!({ "type": "win_kb", "win_kb": applied }));
                            push_js(&webview, &json!({ "type": "toast", "level": "ok", "message": "Windows keyboard settings updated" }));
                        }
                        Err(err) => {
                            push_js(&webview, &json!({ "type": "toast", "level": "bad", "message": err }));
                        }
                    },
                    IpcMessage::ListRunningApps => {
                        let apps = list_running_apps();
                        push_js(&webview, &json!({ "type": "running_apps", "apps": apps }));
                    }
                    IpcMessage::OpenConfigFolder => {
                        let path = app_state_path();
                        if let Some(dir) = path.parent() {
                            let _ = std::fs::create_dir_all(dir);
                            let _ = std::process::Command::new("explorer.exe").arg(dir).spawn();
                        }
                    }
                    IpcMessage::OpenWinKbSettings => {
                        let _ = std::process::Command::new("control.exe").arg("keyboard").spawn();
                    }
                }
            }
            _ => {}
        }
    });
}
