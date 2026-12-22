# Cosmic Byte Firefly HID Protocol Reference

Verified against a live connected **Cosmic Byte Firefly** (`VID 0x04D9 / PID 0xA1CD`, `bcd=0104`, manufacturer `HTLTEK`, firmware **`0x0401`**), the Firefly V5 (July 23) `HWDef.bin` LED map, public captures ([CalcProgrammer1/OpenRGB#2641](https://gitlab.com/CalcProgrammer1/OpenRGB/-/issues/2641)), and cross-checked with [`cddharthsingh-x/cosmic-byte-gk16-firefly-mac`](https://github.com/cddharthsingh-x/cosmic-byte-gk16-firefly-mac) and [`@openmouse/keyboard-protocol/holtek`](https://github.com/OpenMouse-Project/keyboard-protocol).

## Transport & Interfaces

- **USB Vendor ID:** `0x04D9` (Holtek Semiconductor)
- **USB Product ID:** `0xA1CD` (Cosmic Byte CB-GK-16 / Firefly TKL)
- **Command Collection (`MI_02`):** `UsagePage = 0xFF01`, `Usage = 0x0001`
  - `FeatureReportByteLength = 9` (`1`-byte Report ID `0x00` + `8`-byte payload)
  - `OutputReportByteLength = 65` (`1`-byte Report ID `0x00` + `64`-byte payload)
  - `InputReportByteLength = 65`
- **Status Notification Collection (`MI_01 Col01`):** `UsagePage = 0xFF02`, `Usage = 0x0001`
  - `InputReportByteLength = 12` (emits lighting state reports on query or hardware Fn-key changes)
- **Consumer Control (`MI_01 Col02`):** `UsagePage = 0x000C`, `Usage = 0x0001`, `InputReportByteLength = 3`

## Feature Report Framing (`Report ID 0x00`)

All commands are fixed 8-byte payloads sent with a leading Report ID `0x00` via `HidD_SetFeature` (9 bytes total). Reads set the high bit (`CMD | 0x80`) and read back via `HidD_GetFeature` after a `~25 ms` pause.

| Command | Payload (8 bytes, hex) | Purpose |
| --- | --- | --- |
| `GET_FW` (`0x80`) | `80 00 00 00 00 55 AA 00` | Read-only firmware query; reply bytes `[1..3]` hold version (e.g. `0x0401`) |
| `GET_LED` (`0x88`) | `88 00 00 00 00 55 AA 00` | Read-only active lighting query (supported on `fw=0x0401`) |
| `START` (`0x30`) | `30 00 00 00 00 55 AA 00` | Start lighting/per-key transaction before sending 64-byte color table |
| `SET_MODE` (`0x08`) | `08 MM BB SS DD CC C4 3B` | Set mode `MM`, brightness `BB`, speed `SS`, direction `DD`, color slot `CC` |
| `PER_KEY` (`0x12`) | `12 00 00 PP 00 55 AA 00` | Select per-key upload page `PP` (`0..=3`), followed by `2 × 64` output bytes |

## Live Read-Only Probe Captures (`04D9:A1CD`, `fw=0x0401`)

```text
GET_FW  (0x80) RX: 00 80 04 01 04 53 08 11 01   -> firmware 0x0401
GET_LED (0x88) RX: 00 88 33 3F 01 00 07 C4 3B   -> mode 0x33 (Per-Key Custom), brightness 63/63, speed 1, dir 0, color 7
GET_PROFILE (0xA1) RX: 00 A1 00 00 00 00 55 AA 00 -> echoed (not used on this firmware)
```

## 64-Byte Color Table (`START 0x30` + Output Report)

Following `START (0x30)`, OmniKeyboard writes a 65-byte Output report (`0x00` + 64-byte template). Color channels use **6-bit values (`0..=63`)**, converted via `round(v * 63 / 255)`:

- Bytes `0..18`: Fixed palette slots `0..5` (Red, Green, Yellow, Blue, Cyan, Magenta)
- Bytes `18..21`: **Custom color slot `6`** (`[R6, G6, B6]`)
- Byte `21`: `0x00` when custom RGB is black `(0, 0, 0)`, otherwise `0x3F`

## Lighting Modes (`SET_MODE 0x08`)

| Mode ID | Name | Notes |
| --- | --- | --- |
| `0` | Static | Solid color |
| `1` | Breathe | Breathing pulse |
| `2` | Fade | Smooth spectrum cycle |
| `3` | Reactive | Lights pressed key ("Getting Off" in vendor app) |
| `4` | Little Stars | Random twinkling keys |
| `5` | Laser | Horizontal row sweep |
| `6` | Wave | Rainbow wave |
| `7` | Neon | Whole-board rainbow shift |
| `8` | Raindrop | Falling rain streaks |
| `9` | Ripple | Expanding ring on keypress |
| `10` | Diagonal Wave | Diagonal rainbow wave ("Wave 2") |
| `11` | Swirl | **Requires `direction = 0`** (firmware rejects `1`) |
| `0x33` | Per-Key Custom | Activates uploaded `User Define 1` pages |

Parameters:
- **Brightness (`BB`):** `0..=63` (6-bit)
- **Speed (`SS`):** `1` (slowest) .. `7` (fastest)
- **Direction (`DD`):** `0` or `1` (forced to `0` for mode `11`)
- **Color Slot (`CC`):** `0..=5` fixed palette, `6` custom RGB table slot

## Per-Key RGB Upload (`0x12`, Mode `0x33`)

1. Send `START (0x30)` feature report.
2. Wait `20 ms`, send 64-byte color table output report.
3. For each page `PP` in `0..=3` (128 bytes per page, sent as two 64-byte output reports):
   - **Page `0`:** `0x10` for every lit LED index, `0x00` for off
   - **Page `1`:** Red (`0..=63`)
   - **Page `2`:** Green (`0..=63`)
   - **Page `3`:** Blue (`0..=63`)
4. Send `SET_MODE` with `mode = 0x33`.

### Key → Firmware LED Index Table (87-Key TKL, Firefly V5)

- **F-row:** `Esc=0`, `F1..F12=1..12`, `Prt=13`, `Scr=14`, `Pau=15`
- **Number row:** `` `=16 ``, `1..0=17..26`, `-=27`, `==28`, `Back=29`, `Ins=30`, `Hom=31`, `PgU=62`
- **Top alpha:** `Tab=32`, `Q..P=33..42`, `[=43`, `]=44`, `\=45`, `Del=46`, `End=47`, `PgD=63`
- **Home row:** `Caps=48`, `A..L=49..57`, `;=58`, `'=59`, `Enter=60`
- **Bottom alpha:** `LShift=64`, `Z..M=65..71`, `,=72`, `.=73`, `/=74`, `RShift=75`, `Up=78`
- **Bottom row:** `LCtrl=80`, `Win=81`, `LAlt=82`, `Space=85`, `RAlt=88`, `Fn=89`, `App=90`, `RCtrl=91`, `Left=94`, `Down=95`, `Right=79`

## Status Input Report (`MI_01 Col01`, `UP:0xFF02`)

12-byte report: `04 00 xx 08 MM BB SS DD CC C4 3B ff` (decoded in `protocol::parse_status_input_report`).

## Flash Wear Safety (`WriteGuard`)

On Holtek `04D9:A1CD` boards, **every lighting write persists to onboard flash memory**. Because flash has finite erase/write cycles:
- Never stream continuous PC-driven RGB frames over USB.
- OmniKeyboard routes all writes through `protocol::WriteGuard`:
  - Minimum **`2.0 s`** gap between writes
  - Maximum **`60` writes/hour**
  - Automatic **no-op deduplication** (skips writes matching last applied state)
