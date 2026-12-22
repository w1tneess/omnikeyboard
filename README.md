<div align="center">

  <img src="assets/logo-256.png" alt="OmniKeyboard logo" width="116" height="116" />

  <h1>OmniKeyboard</h1>

  <p><strong>Universal, zero-bloat native Rust Windows keyboard studio — 17+ gaming brands via OpenMouse + verified Cosmic Byte Firefly (<code>04D9:A1CD</code>) + per-key RGB studio &amp; NKRO tester.</strong></p>

  <p>
    <a href="https://github.com/w1tneess/omnikeyboard/actions/workflows/ci.yml"><img src="https://github.com/w1tneess/omnikeyboard/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="https://github.com/w1tneess/omnikeyboard/releases/latest"><img src="https://img.shields.io/github/v/release/w1tneess/omnikeyboard?color=61a9f6&amp;label=release" alt="Latest release" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--or--later-3b82f6" alt="License: AGPL-3.0-or-later" /></a>
    <img src="https://img.shields.io/badge/platform-Windows%2010%20%2F%2011-0078d4" alt="Windows 10 / 11" />
    <img src="https://img.shields.io/badge/drivers-17%2B%20brands-22d3ee" alt="17+ keyboard brands" />
  </p>

  <p>
    <a href="#download--install"><strong>Download</strong></a> &nbsp;·&nbsp;
    <a href="#supported-brands">Brands</a> &nbsp;·&nbsp;
    <a href="#features">Features</a> &nbsp;·&nbsp;
    <a href="#keyboard-shortcuts">Shortcuts</a> &nbsp;·&nbsp;
    <a href="#build-from-source">Build</a> &nbsp;·&nbsp;
    <a href="SECURITY.md">Security</a> &nbsp;·&nbsp;
    <a href="docs/PROTOCOL.md">Protocol</a>
  </p>

  <br />

  <img src="docs/screenshot.png" alt="OmniKeyboard v0.2.0 showing the sculpted keycap logo, Cobalt OKLCH design system, live synced Cosmic Byte Firefly (04D9:A1CD, FW 0x0401), and OpenMouse drivers" width="100%" />

  <p><sub><em>Pure-Rust <code>wry</code> + <code>tao</code> shell · Native Win32 WebHID bridge · Offline <code>@openmouse/keyboard-protocol</code> bundle · Zero Node.js at runtime</em></sub></p>

</div>

---

## At a Glance

| Portable Size | Flash Guard | Brands Covered | Telemetry / Cloud | Background Daemon |
| :---: | :---: | :---: | :---: | :---: |
| **`2.34 MB`** | **`≥ 2.0 s · 60/hr`** | **`17+` + Universal OS** | **`0` calls** (offline) | **Off by default** |

Sibling project to **[OmniMouse](https://github.com/w1tneess/omnimouse)** — sharing the same zero-bloat native Rust Windows architecture, offline WebView2 shell, and OpenMouse design language.

---

## Download & Install

Grab **`v0.2.0`** from **[GitHub Releases](https://github.com/w1tneess/omnikeyboard/releases/tag/v0.2.0)**:

| Artifact | Best For | Details |
| :--- | :--- | :--- |
| **[`OmniKeyboard-Setup-0.2.0.exe`](https://github.com/w1tneess/omnikeyboard/releases/download/v0.2.0/OmniKeyboard-Setup-0.2.0.exe)** | Most users | Per-user Inno Setup 6 installer (no admin prompt required), Start Menu shortcut, optional Desktop shortcut, clean uninstaller. |
| **[`omnikeyboard.exe`](https://github.com/w1tneess/omnikeyboard/releases/download/v0.2.0/omnikeyboard.exe)** | Portable use | Single offline executable containing the Rust HID engine, 17+ keyboard protocol drivers, 36 per-key designs, and DM Sans font. |
| **[`SHA256SUMS.txt`](https://github.com/w1tneess/omnikeyboard/releases/download/v0.1.0/SHA256SUMS.txt)** | Verification | SHA-256 hashes for verifying both downloads. |

> [!NOTE]
> Release binaries are unsigned open-source builds, so Windows SmartScreen may display an *"Unknown publisher"* warning. Verify checksums locally or see [`SECURITY.md`](SECURITY.md#smartscreen-notice).

---

## Supported Brands

OmniKeyboard embeds OpenMouse's [`@openmouse/keyboard-protocol`](https://github.com/OpenMouse-Project/keyboard-protocol) (`93160d97c15a0169440eac005f116e72a60f5742`, `AGPL-3.0-or-later`) over a **native Rust Win32 WebHID bridge** (`src/hid_generic.rs`) — no Chrome permission prompts, no cloud login, and 100% offline:

| Tier | Coverage |
| :--- | :--- |
| **Hardware-Verified Native Backend** | **Cosmic Byte Firefly** (`04D9:A1CD`, `bcd=0104`, `fw=0x0401`, Holtek HT) — read-only `GET_FW`/`GET_LED`, passive `MI_01` status listener, all 12 modes, custom 6-bit RGB table, 4-page per-key RGB painter (`0x33`), 36 built-in designs, Flash Guard |
| **OpenMouse Community Drivers (`17+` Brands)** | Wooting, Keychron, Logitech, Razer, SteelSeries, VIA / QMK, Cosmic Byte Artemis (`04D9:A1CE`), ATK, Attack Shark, AULA, Glorious, MCHOSE, Redragon, Arbiter Studio, AJAZZ, Kochi, and Wuque Studio |
| **Universal OS Fallback (Any Keyboard)** | Every USB / 2.4 GHz / Bluetooth keyboard gets the live **Key Tester & NKRO** rollover visualizer, Windows repeat delay/speed tuning, and a **read-only HID descriptor JSON exporter** |

> [!TIP]
> Controls in the **Device studio** are generated **strictly from each driver's actual capabilities**. Community OpenMouse drivers outside `Cosmic Byte Firefly (04D9:A1CD)` were bundled from OpenMouse's codebase and have not been physically tested on every hardware model here.

---

## Features

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>Verified Firefly Studio &amp; Flash Guard</h3>
      <ul>
        <li>Read-only <code>GET_FW (0x80)</code> &amp; <code>GET_LED (0x88)</code> sync on startup — zero unprompted flash writes.</li>
        <li>All 12 built-in hardware modes (hover to preview live on the 87-key TKL canvas), brightness (<code>0–63</code>), speed (<code>1–7</code>), direction (auto-locked to <code>0</code> for Swirl), and custom 6-bit RGB slot.</li>
        <li><strong>Flash Guard</strong> protects onboard flash memory with ≥ <code>2.0 s</code> write gap, ≤ <code>60</code> writes/hour cap, and automatic no-op deduplication.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>Per-Key RGB Painter &amp; 36 Designs</h3>
      <ul>
        <li>Interactive click-and-drag 87-key staggered TKL painter with Brush, Eraser (or right-click), Row Fill, Eyedropper, Fill All, and Clear.</li>
        <li><strong>36 ready-made designs</strong> (Cobalt Pulse, Synthwave, Aurora, Fire, Ocean, Rainbow, Cyberpunk, Vaporwave, Matrix, Galaxy, Hearts, FPS Gamer, Vim Pro, and more).</li>
        <li>Uploads directly to <code>User Define 1</code> (<code>0x33</code>) across 4 × 128-byte pages.</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>NKRO Key Tester &amp; Windows Controls</h3>
      <ul>
        <li>Real-time rollover visualizer tracking currently held keys, peak NKRO, total keystrokes, and last DOM key / code.</li>
        <li>Windows keyboard repeat delay (<code>0–3</code>) &amp; repeat speed (<code>0–31</code>) tuning via <code>SystemParametersInfoW</code> with a live typing test box.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>Presets, Auto-Switch &amp; Zero-Bloat</h3>
      <ul>
        <li>Save mode or per-key presets, switch automatically by foreground <code>.exe</code>, and enable the opt-in Win32 system tray icon.</li>
        <li><strong>6 accent themes</strong>, <code>Ctrl+K</code> Command Palette, validated JSON backup export/import, raw TX/RX packet logger, and read-only HID descriptor JSON exporter.</li>
      </ul>
    </td>
  </tr>
</table>

---

## Keyboard Shortcuts

| Shortcut | Action |
| :---: | :--- |
| `Ctrl + K` | Open **Command Palette** |
| `Ctrl + S` | Apply active lighting or per-key design to keyboard |
| `Ctrl + Q` | **Save &amp; exit** (flush state and quit cleanly) |
| `Ctrl + R` | Rescan connected keyboards |
| `Ctrl + B` | Collapse / expand sidebar |
| `1` – `6` | Switch tabs (`Overview` through `Windows & HID`) |
| `Ctrl + Z` / `Y` | Undo / redo in **Per-key** studio |
| `?` | Open **Keyboard shortcuts** modal |
| `Esc` | Dismiss open modals |

---

<a id="build-from-source"></a>
<details>
<summary><strong>Build from Source (Rust + optional bundle / Inno Setup 6)</strong></summary>

<br />

**Requirements:** Windows 10 (1809+) or Windows 11 with WebView2 Runtime, stable Rust (`x86_64-pc-windows-msvc`), and VS C++ Build Tools (`rc.exe`). `ui/protocol/om-keyboard-protocol.js` is already committed for zero-Node builds; Node.js is only needed if you regenerate the bundle.

```powershell
git clone https://github.com/w1tneess/omnikeyboard.git
cd omnikeyboard

# Unit tests + release executable (target\release\omnikeyboard.exe)
cargo test --locked
cargo build --release --locked

# Optional: rebuild @openmouse/keyboard-protocol bundle (pinned commit; requires Node.js + esbuild)
git -C <path-to-OpenMouse-keyboard-protocol> checkout 93160d97c15a0169440eac005f116e72a60f5742
npx --yes esbuild --version
node scripts\bundle-openmouse-keyboard-protocol.mjs <path-to-OpenMouse-keyboard-protocol>

# Optional: build Windows installer (dist\OmniKeyboard-Setup-0.1.0.exe)
& "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe" installer\omnikeyboard.iss
```

</details>

<details>
<summary><strong>Project Layout</strong></summary>

<br />

```text
omnikeyboard/
├── .github/                  # Windows CI workflow & bug/feature issue templates
├── assets/                   # Logo SVG/PNGs, icon-64.rgba & multi-size omnikeyboard.ico
├── docs/                     # PROTOCOL.md & ARCHITECTURE.md
├── installer/                # Inno Setup 6 script & obsidian/cobalt wizard banners
├── scripts/                  # Reproducible @openmouse/keyboard-protocol offline bundler
├── src/
│   ├── main.rs               # tao/wry shell, offline server, async IPC, tray & auto-switch
│   ├── hid_generic.rs        # Generic Win32 WebHID bridge (17+ brands, CancelIoEx reader)
│   ├── hid_win.rs            # Native Cosmic Byte Firefly worker & MI_01 status listener
│   ├── protocol.rs           # Pure verified Firefly codec, WriteGuard & unit tests
│   ├── tray_win.rs           # Opt-in pure-Win32 Shell_NotifyIconW tray icon
│   ├── win_kb.rs             # Universal SystemParametersInfoW keyboard controls
│   └── profile.rs            # JSON store, validation, presets & auto-switch rules
└── ui/                       # index.html, styles.css, app.js, designs.js, universal.js,
                              # webhid-bridge.js, protocol/om-keyboard-protocol.js & DM Sans font
```

</details>

---

## Documentation & Governance

- [Protocol Reference (`docs/PROTOCOL.md`)](docs/PROTOCOL.md) · [Architecture (`docs/ARCHITECTURE.md`)](docs/ARCHITECTURE.md) · [Changelog (`CHANGELOG.md`)](CHANGELOG.md)
- [Security Policy (`SECURITY.md`)](SECURITY.md) · [Contributing (`CONTRIBUTING.md`)](CONTRIBUTING.md) · [Code of Conduct (`CODE_OF_CONDUCT.md`)](CODE_OF_CONDUCT.md) · [Third-Party Notices (`THIRD_PARTY_NOTICES.md`)](THIRD_PARTY_NOTICES.md)

<div align="center">
  <p><sub>
    Built with <a href="https://github.com/OpenMouse-Project/keyboard-protocol"><code>@openmouse/keyboard-protocol</code></a> · Sibling to <a href="https://github.com/w1tneess/omnimouse">OmniMouse</a>.<br />
    Independent open-source project — not affiliated with any keyboard manufacturer or the OpenMouse Project.<br />
    Licensed under <a href="LICENSE"><strong>GNU AGPL-3.0-or-later</strong></a>.
  </sub></p>
</div>
