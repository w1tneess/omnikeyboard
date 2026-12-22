# Contributing

Thank you for helping improve **OmniKeyboard**.

## Development Setup

- **OS:** Windows 10 (1809+) or Windows 11 with Microsoft Edge WebView2 Runtime (preinstalled on Windows 11).
- **Toolchain:** Stable Rust (`x86_64-pc-windows-msvc`) + Visual Studio Build Tools (C++ workload, includes Windows Kits `rc.exe` for PE icon embedding).
- **Optional:** [Inno Setup 6](https://jrsoftware.org/isinfo.php) to compile the Windows installer (`installer\omnikeyboard.iss`).
- No Node.js, npm, Vite, or Electron build steps are required unless regenerating `ui/protocol/om-keyboard-protocol.js`.

## Common Commands

```powershell
# Run unit tests (protocol framing, LED/FW decode, per-key pages, WriteGuard)
cargo test --locked

# Build standalone optimized executable (target\release\omnikeyboard.exe)
cargo build --release --locked

# Optional: rebuild embedded @openmouse/keyboard-protocol bundle (pinned commit; requires Node.js + esbuild)
git -C <path-to-OpenMouse-keyboard-protocol> checkout 93160d97c15a0169440eac005f116e72a60f5742
npx --yes esbuild --version
node scripts\bundle-openmouse-keyboard-protocol.mjs <path-to-OpenMouse-keyboard-protocol>

# Build Windows installer (requires Inno Setup 6)
& "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe" installer\omnikeyboard.iss
```

## Ground Rules for Hardware Protocol PRs

1. **Never guess HID bytes:** Every new opcode, payload length, or mode flag must be verified against official vendor binaries, USB/HID captures, or documented references (such as `OpenMouse-Project/keyboard-protocol`).
2. **Protect onboard flash memory:** Boards that persist RGB changes to flash (such as Holtek `04D9:A1CD`) must route all writes through `WriteGuard` — never add continuous streaming loops.
3. **No unverified firmware flashing:** Do not add DFU/bootloader write paths.
4. **Add unit tests:** Pure protocol codecs in `src/protocol.rs` and validation logic should ship with unit tests.
5. **Stay zero-bloat & offline:** Avoid heavy runtime dependencies, telemetry, outbound network calls, or mandatory background daemons.

## Pull Request Checklist

- `cargo test --locked` passes with zero failures.
- `cargo build --release --locked` succeeds cleanly with zero warnings.
- `node --check ui/app.js` (if installed) reports no syntax errors.
- Relevant docs (`README.md`, `CHANGELOG.md`, `docs/PROTOCOL.md`, `docs/ARCHITECTURE.md`) are updated.

## Licensing

By submitting a contribution, you agree that it will be licensed under the **GNU Affero General Public License v3.0 or later** (`AGPL-3.0-or-later`), matching [`LICENSE`](LICENSE).
