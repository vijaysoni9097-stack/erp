# Desktop release validation — 1 December 2026

Release **0.2.3** contains supplier GSTINs, GST-inclusive dispensing and invoice
breakdowns, purchase discounts and free-unit deals, and the existing Engineer
Square registration/activation/renewal flow.

## Build identity

- Source snapshot: `52c4ada4f52124b5694b8f23e7ad415eadd7d527`.
- Windows x64: [successful native build](https://github.com/vijaysoni9097-stack/erp/actions/runs/46572499999).
- Mac: Apple Silicon (`arm64`), Node 22.23.5, Python 3.11.9, Electron 45.3.0.
- Both use the same versioned source and existing licensing verification key.

## Checks

| Check | Result |
| --- | --- |
| Shared source comparison | Web and desktop app source match; the desktop login photograph is bundled locally. |
| Native runtime and licensing tests | All 5 passed on Mac and Windows, including signature/device/product/expiry/revocation checks. |
| Desktop integration and storage tests | All 13 passed on Mac and Windows with disposable data. |
| Backend regression suite | All 115 passed on both platforms. |
| Frontend scripts | All 15 passed on both platforms. |
| Frozen backend and desktop smoke | Passed on both platforms, including GST-inclusive billing, supplier GSTIN, discount/free-unit PO creation, backup/restart, CSV imports and offline owner reset. |
| Mac packaging | DMG passed `hdiutil verify`; ZIP passed `unzip -tq`. |
| Windows download | Artifact matched GitHub's archive SHA-256; extracted EXE matched its supplied checksum and has valid PE headers. |
| Packaged licensing content | Mac app archive contains version 0.2.3, the fixed ES licensing endpoint, unchanged public key and the packaged-app activation gate. |
| ES handoff | Windows EXE and Mac DMG copied to `ES-website/artifacts/pharma-erp`; copied bytes and hashes verified. |

The licensed packaged app was not activated against the live website. Business
smoke checks use unpackaged Electron with the frozen backend; licensing checks
use synthetic signed licences. No customer registration or licence was created.

## Latest artifacts

- `release/PHARMA-ERP-0.2.3-windows-x64-setup.exe`
- `release/PHARMA-ERP-0.2.3-mac-arm64.dmg`
- `release/PHARMA-ERP-0.2.3-mac-arm64.zip`
- `release/SHA256SUMS.txt`
- `release/release.json` and `release/ES-SYNC.txt`

The ES artifact folder contains the EXE, DMG, matching checksums and the same
sync manifest. It records version, platform, architecture, byte size, SHA-256,
source commit and suggested Blob object paths. Its state is
`ready-for-website-sync`; public download URLs/catalogue were not changed.

## Cleanup and retained evidence

Superseded 0.2.2 installers, artifact ZIP downloads, unpacked temporary app,
PyInstaller working files, tool caches and older validation outputs were removed.
Cleanup removed approximately **1456.3 MiB** of generated files across both
projects. Only the latest 0.2.3 release files and validation remain. Development
dependencies, the Node 22 runtime and the latest runnable UI/backend were kept.

Current reports/screenshots are under `test-output/latest-0.2.3/` and
`test-output/windows-0.2.3/`; logs and cleanup inventories are in `.cache/*0.2.3*`.
The temporary unpacked Mac app was removed to avoid duplicate macOS app entries.
The installed application and pharmacy data were not changed by this release task.

These local builds are unsigned; Mac is not notarized. Intel Mac builds are not
included. The NSIS setup wizard was not interactively installed by the Windows
job. Live SMTP, WhatsApp and physical printing were not invoked.
