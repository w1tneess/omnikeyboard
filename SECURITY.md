# Security Policy

## Supported Versions

Only the latest published release receives security updates and protocol/safety fixes.

| Version | Supported |
| --- | --- |
| `0.1.x` | Yes |
| `< 0.1.0` | No — please upgrade to the latest release |

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities (for example: arbitrary file write, malicious JSON import parsing, unintended HID device access, or WebView/IPC injection).

Instead, report vulnerabilities privately through **[GitHub Security Advisories](https://github.com/w1tneess/omnikeyboard/security/advisories/new)**. Include:

1. Affected version (`v0.1.x`, installer vs portable `.exe`).
2. Steps or minimal proof-of-concept to reproduce.
3. Expected vs. actual impact.

We aim to acknowledge reports within 72 hours and publish a fix or mitigation promptly.

## Security & Privacy Design

- **100% offline & zero telemetry:** No cloud accounts, analytics, crash uploaders, auto-updaters, or outbound network requests.
- **Offline WebView asset server:** All HTML/CSS/JS/font/protocol assets are served strictly from in-memory `include_bytes!` buffers via `http://app.localhost/` (`wry` custom protocol). No external scripts, CDNs, or remote fonts are loaded.
- **Scoped Win32 HID access:**
  - The native Cosmic Byte Firefly backend (`src/hid_win.rs`) opens read/write handles only on `VID 0x04D9 / PID 0xA1CD` (`UsagePage 0xFF01` command & `0xFF02` status).
  - The generic Win32 WebHID bridge (`src/hid_generic.rs`) opens descriptor/metadata handles during enumeration and opens feature/report handles only for the user-selected `@openmouse/keyboard-protocol` device (`93160d97c15a0169440eac005f116e72a60f5742`), closing cleanly when switching devices or exiting.
- **Flash-wear protection & no firmware flashing:**
  - No DFU/bootloader flashing commands exist.
  - All Firefly flash writes pass through `WriteGuard` (≥ `2.0 s` gap, ≤ `60` writes/hour, no-op deduplication).
- **Input validation:** Imported JSON backups are validated and clamped (`AppState::normalized`).
- **Least-privilege installer:** `OmniKeyboard-Setup-0.1.0.exe` installs per-user by default without requiring administrator elevation.

## Verifying Downloads

Every release publishes `SHA256SUMS.txt` alongside `OmniKeyboard-Setup-<ver>.exe` and the portable `omnikeyboard.exe`. Verify locally in PowerShell:

```powershell
Get-FileHash .\OmniKeyboard-Setup-0.1.0.exe -Algorithm SHA256
Get-FileHash .\omnikeyboard.exe -Algorithm SHA256
```

## SmartScreen Notice

Release binaries are currently **unsigned** open-source builds compiled from public source on Windows. Windows Defender SmartScreen may display an *"Unknown publisher"* warning until reputation builds or code signing is added. You can inspect the source, check CI logs, or compile locally with `cargo build --release --locked`.
