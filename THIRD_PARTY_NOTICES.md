# Third-Party Notices & Attributions

OmniKeyboard is licensed under the **GNU Affero General Public License v3.0 or later** ([`LICENSE`](LICENSE)).

## Bundled Protocol Engine

- **`@openmouse/keyboard-protocol` (`ui/protocol/om-keyboard-protocol.js`)** — Copyright OpenMouse Project contributors, licensed under the **GNU Affero General Public License v3.0 or later** (`AGPL-3.0-or-later`). Bundled from [`OpenMouse-Project/keyboard-protocol`](https://github.com/OpenMouse-Project/keyboard-protocol) commit `93160d97c15a0169440eac005f116e72a60f5742` via [`scripts/bundle-openmouse-keyboard-protocol.mjs`](scripts/bundle-openmouse-keyboard-protocol.mjs).

## Reference & Credits

- Architecture and native Win32 WebHID bridge adapted from [`w1tneess/omnimouse`](https://github.com/w1tneess/omnimouse).
- Design tokens and instrument aesthetic guided by [`OpenMouse-Project/openmouse`](https://github.com/OpenMouse-Project/openmouse) `DESIGN.md`.
- Cosmic Byte CB-GK-16 Firefly (`04D9:A1CD`) protocol reference and TKL LED index map credited to [`cddharthsingh-x/cosmic-byte-gk16-firefly-mac`](https://github.com/cddharthsingh-x/cosmic-byte-gk16-firefly-mac) and [CalcProgrammer1/OpenRGB#2641](https://gitlab.com/CalcProgrammer1/OpenRGB/-/issues/2641).

## Bundled Assets

- **DM Sans Variable Font (`ui/fonts/DMSans-Variable.ttf`)** — Copyright The DM Sans Project Authors, licensed under the **SIL Open Font License 1.1** ([`ui/fonts/DM-Sans-OFL.txt`](ui/fonts/DM-Sans-OFL.txt)).

## Rust Dependencies

Compiled statically into `omnikeyboard.exe` via Cargo (`Cargo.toml` / `Cargo.lock`):

| Crate | License | Purpose |
| --- | --- | --- |
| `wry` | Apache-2.0 OR MIT | Native Windows WebView2 window embedding |
| `tao` | Apache-2.0 | Cross-platform native window & event loop |
| `http` | MIT OR Apache-2.0 | Custom offline protocol response types |
| `serde` / `serde_json` | MIT OR Apache-2.0 | Profile, preset, and IPC JSON serialization |
| `windows-sys` | MIT OR Apache-2.0 | Direct Win32 HID, Shell tray, GDI, DWM, and keyboard settings bindings |

## Trademarks & Non-Affiliation

- **Cosmic Byte**, **Firefly**, **Holtek**, **Wooting**, **Keychron**, **Logitech**, **Razer**, **SteelSeries**, **ATK**, **Attack Shark**, **AULA**, **Glorious**, **MCHOSE**, **Redragon**, **Arbiter Studio**, **AJAZZ**, **Wuque Studio**, and all other brand names are trademarks of their respective owners.
- **Windows** and **WebView2** are trademarks of Microsoft Corporation.
- OmniKeyboard is an independent open-source project and is **not affiliated with, endorsed by, or sponsored by** any hardware manufacturer or the OpenMouse Project.
