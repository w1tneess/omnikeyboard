# Architecture

OmniKeyboard is a single-binary pure-Rust Windows desktop application (`wry` + `tao` over Windows WebView2 + direct `windows-sys` Win32 APIs). All HTML, CSS, JavaScript, the self-hosted **DM Sans Variable** font, and the pinned offline `@openmouse/keyboard-protocol` bundle (`ui/protocol/om-keyboard-protocol.js`, 17+ brands) are compiled directly into the executable via `include_str!` / `include_bytes!` and served offline via `http://app.localhost/`. Zero Node.js or npm is required at runtime.

## Module Layout

| File | Responsibility |
| --- | --- |
| `build.rs` | Compiles `assets/omnikeyboard.ico` via Windows Kits `rc.exe` into the executable's PE icon resource (zero external crates). |
| `assets/omnikeyboard.ico` / `icon-64.rgba` | Multi-resolution Windows icon (`16–256 px`) and runtime window RGBA icon. |
| `installer/omnikeyboard.iss` | Inno Setup 6 Windows installer definition producing `OmniKeyboard-Setup-<ver>.exe` with custom obsidian/emerald banners, per-user install, shortcuts, and clean uninstaller. |
| `scripts/bundle-openmouse-keyboard-protocol.mjs` | Reproducible `esbuild` script bundling `OpenMouse-Project/keyboard-protocol` (`93160d97c15a0169440eac005f116e72a60f5742`) into `ui/protocol/om-keyboard-protocol.js`. |
| `src/main.rs` | `tao` native window (`1280×840`, min `980×660`), Windows 11 dark titlebar, embedded RGBA icon, `wry` custom protocol asset server, async `GhidCall` RPC dispatch, `Save & exit`, opt-in tray/auto-switch orchestration, and `450 ms` UI tick push loop. |
| `src/hid_generic.rs` | Generic Win32 WebHID bridge enumerating connected HID collections with real `ReportID` lists, async open/close, `HidD_SetFeature` / `HidD_GetFeature` / `WriteFile`, and `CancelIoEx`-backed `inputreport` threads. |
| `src/hid_win.rs` | Dedicated native Win32 HID worker for Cosmic Byte Firefly (`04D9:A1CD`), passive `MI_01` status listener, `WriteGuard`-protected writes, `ApplyAndExit`, foreground `.exe` lookup, and ring-buffered hex packet logger. |
| `src/protocol.rs` | Pure, unit-tested protocol codec for Cosmic Byte Firefly (`04D9:A1CD`): `GET_FW (0x80)`, `GET_LED (0x88)`, `START (0x30)`, 64-byte color table, `SET_MODE (0x08)`, 4-page per-key builder (`0x12`), `MI_01` status decoder, and `WriteGuard`. |
| `src/tray_win.rs` | Opt-in pure-Win32 `Shell_NotifyIconW` tray icon loading embedded PE icon resource ID `1`, live mode/firmware tooltip, preset switcher, Lights off, and Exit popup menu. |
| `src/win_kb.rs` | Universal Win32 keyboard settings (`SystemParametersInfoW`: repeat delay `0–3`, repeat speed `0–31`). |
| `src/profile.rs` | Preset/rule/theme JSON persistence (`%APPDATA%\omnikeyboard\state.json`), validation/clamping, and JSON backup export/import. |
| `ui/webhid-bridge.js` | Standard W3C `HIDDevice` shim over Rust IPC plus `discoverKeyboards()` driver matching/ranking. |
| `ui/universal.js` | Sidebar multi-device switcher, deferred `om-keyboard-protocol.js` loader, dynamic capability-driven UI for 17+ OpenMouse brands, and read-only HID descriptor JSON exporter. |
| `ui/designs.js` | Exact 87-key staggered TKL geometry, Firefly V5 LED index map, DOM `KeyboardEvent.code` → LED mapping, and all 36 ready-made per-key designs. |
| `ui/index.html` / `styles.css` / `app.js` | Full desktop shell, live animated keyboard preview, 12 hardware modes, interactive click-and-drag per-key painter, NKRO key tester, 6 accent themes, and `Ctrl+K` Command Palette. |
| `ui/fonts/DMSans-Variable.ttf` | Self-hosted DM Sans variable font (SIL OFL 1.1; license in `ui/fonts/DM-Sans-OFL.txt`). |

## Threading Model

- **Main / Event Loop Thread (`tao` + `wry`):** Hosts the WebView and dispatches typed `IpcMessage` JSON commands.
- **HID Worker Thread (`firefly-hid-worker`):** Owns the `MI_02` command handle, processes queued `HidCommand` messages through `WriteGuard`, rescans every `3 s` on disconnect, and records `TX`/`RX`/`ERR`/`INFO` packet logs.
- **Status Listener Thread (`firefly-status-rx`):** Passively reads `MI_01 Col01` (`UP:0xFF02`) 12-byte status reports to keep hardware state synced.
- **UI Tick Thread (`omnikeyboard-ui-tick`):** Fires every `450 ms` to push snapshots, packet logs, generic WebHID input reports, tray actions, and foreground auto-switch checks (`2.5 s` interval).
- **Opt-In Tray Thread (`omnikeyboard-tray`, only when enabled):** Owns a hidden Win32 message-only window and `Shell_NotifyIconW` icon; exits and calls `NIM_DELETE` immediately when disabled or closed.

## Safety Guards

- **Flash-wear protection (`WriteGuard`):** Enforces ≥ `2.0 s` between writes, ≤ `60` writes/hour, and skips no-op writes matching the last applied state.
- **No unprompted writes:** Hovering effects or editing per-key colors previews strictly in the UI; hardware writes happen only on explicit **Apply** / **Upload** clicks or active per-app auto-switch rules.
- **Swirl direction guard:** Mode `11` (`Swirl`) automatically forces `direction = 0`.
- **Bounded inputs:** Brightness clamps to `0–63`, speed to `1–7`, repeat delay to `0–3`, repeat speed to `0–31`, and per-key indices to `0–127`.
