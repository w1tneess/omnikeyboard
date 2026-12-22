# Changelog

All notable changes to **OmniKeyboard** are documented in this file.

## [0.1.0] - 2026-12-22

### Added
- **Initial standalone release** (`2.34 MB` offline executable, pure Rust `tao` + `wry` + `windows-sys`, zero Node.js at runtime).
- **Hardware-verified Cosmic Byte Firefly (`04D9:A1CD`, `fw=0x0401`) backend:**
  - Read-only `GET_FW (0x80)` and `GET_LED (0x88)` queries on connect with zero flash writes.
  - Passive `MI_01 Col01` (`UP:0xFF02`) 12-byte status listener.
  - All 12 onboard lighting modes (`Static` through `Swirl`, with direction auto-locked to `0` for `Swirl`), brightness (`0–63`), speed (`1–7`), 6 fixed palette slots, and custom 6-bit RGB table.
  - 4-page per-key RGB upload (`0x12`, mode `0x33`) using the Firefly V5 (July 23) LED index table.
  - **Flash Guard (`WriteGuard`)** enforcing ≥ `2.0 s` gap between writes, ≤ `60` writes/hour, and no-op deduplication.
- **Per-Key Studio & 36 Ready-Made Designs:**
  - Click-and-drag 87-key staggered TKL painter with Brush, Eraser, Row Fill, Eyedropper, Fill All, and Clear.
  - 36 categorized presets (Studio, Neon, Nature, Gaming, Heart, Space, Coding, Flag) with live mini previews.
- **OpenMouse `@openmouse/keyboard-protocol` Offline Bundle (`17+` brands):**
  - Pinned commit `93160d97c15a0169440eac005f116e72a60f5742` bundled into `ui/protocol/om-keyboard-protocol.js` over native Win32 WebHID (`src/hid_generic.rs`).
- **Universal Tools & Shell:**
  - Live **Key Tester & NKRO** rollover visualizer with peak simultaneous keys and session counters.
  - Windows keyboard repeat delay (`0–3`) and repeat speed (`0–31`) controls via `SystemParametersInfoW`.
  - Saved presets, per-app auto-switch rules (foreground `.exe` matcher), opt-in Win32 system tray icon, 6 accent themes, `Ctrl+K` Command Palette, JSON backup export/import, raw TX/RX packet logger, and read-only HID descriptor JSON exporter.
  - Inno Setup 6 per-user Windows installer (`OmniKeyboard-Setup-0.1.0.exe`).
  - Full documentation & governance suite (`README.md`, `docs/PROTOCOL.md`, `docs/ARCHITECTURE.md`, `SECURITY.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `THIRD_PARTY_NOTICES.md`, issue templates, CI workflow).
