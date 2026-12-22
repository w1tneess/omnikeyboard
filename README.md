# OmniKeyboard

Universal, zero-bloat native Rust Windows keyboard studio — built as a sibling to [OmniMouse](https://github.com/w1tneess/omnimouse) using OpenMouse's [`@openmouse/keyboard-protocol`](https://github.com/OpenMouse-Project/keyboard-protocol) (`AGPL-3.0-or-later`) and a hardware-verified native backend for the **Cosmic Byte Firefly (`04D9:A1CD`, `fw=0x0401`)**.

## Features

- **Verified Cosmic Byte Firefly (`04D9:A1CD`) Native Backend**:
  - Zero-flash-write `GET_FW (0x80)` and `GET_LED (0x88)` reads + passive `MI_01` (`UP:0xFF02`) status listener.
  - All 12 onboard lighting modes (`Static` through `Swirl`), brightness (`0–63`), speed (`1–7`), direction (auto-locked to `0` for `Swirl`), 6 fixed slots + custom 6-bit RGB table.
  - **Per-Key RGB Studio**: Interactive click-and-drag 87-key staggered TKL painter with Brush, Eraser, Row Fill, Eyedropper, and **36 ready-made designs**, uploading to `User Define 1` (`0x33`).
  - **Flash Guard**: Protects onboard flash memory with ≥ 2.0 s minimum gap, ≤ 60 writes/hour cap, and no-op deduplication.
- **OpenMouse 17+ Brand Offline Bundle**:
  - Embedded `@openmouse/keyboard-protocol` over a native Rust Win32 WebHID bridge (`src/hid_generic.rs`) with zero Chrome permission prompts and zero Node.js at runtime.
  - Supports Wooting, Keychron, Logitech, Razer, SteelSeries, VIA/QMK, Cosmic Byte Artemis (`04D9:A1CE`), ATK, Attack Shark, AULA, Glorious, MCHOSE, Redragon, Arbiter Studio, AJAZZ, Kochi, and Wuque Studio.
- **Universal Tools**:
  - Live **Key Tester & NKRO** rollover visualizer with peak simultaneous keys and session stats.
  - Windows keyboard repeat delay (`0–3`) & repeat speed (`0–31`) controls.
  - Presets, **per-app auto-switch** rules, opt-in Win32 system tray, 6 accent themes, `Ctrl+K` Command Palette, JSON backup export/import, raw packet log, and read-only HID descriptor JSON exporter.

## Build from Source

```powershell
cargo test
cargo build --release
```

Output: `target\release\omnikeyboard.exe`

### Rebuild the offline `@openmouse/keyboard-protocol` bundle (optional)

```powershell
node scripts\bundle-openmouse-keyboard-protocol.mjs <path-to-OpenMouse-keyboard-protocol>
```

## License

GNU AGPL-3.0-or-later. See [LICENSE](LICENSE).
