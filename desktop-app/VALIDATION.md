# Desktop validation — 28 November 2026

Release **0.2.2** was built and validated on macOS Apple Silicon (`darwin`,
`arm64`) using Node 22.23.5, Python 3.11.9 and Electron 45.3.0.

| Check | Result |
| --- | --- |
| Web source comparison | Shared UI and backend source match the parent application, with the login photograph bundled locally. |
| Native runtime unit checks | All 4 passed, including recovery IPC sender/frame validation. |
| Desktop integration checks | All 10 passed against temporary local databases. |
| Copied backend regression suite | All 109 tests passed. |
| Frontend regression scripts | All 14 scripts passed. |
| Frozen backend | Passed setup, login, persistence, backup, restart and offline password reset using its bundled Python runtime. |
| Packaged application | Passed setup, login, navigation, CSV imports, billing, backup and persistence after restart. |
| Offline recovery | Sign-in and Forgot password screens expose the button. Native cancellation leaves the page unchanged; confirming opens the reset form. Reset and subsequent sign-in with the new password passed without email configuration. |
| Installer integrity | DMG passed `hdiutil verify`; ZIP passed `unzip -tq`. SHA-256 checksums are in `release/SHA256SUMS.txt`. |
| Installed application | `/Applications/PHARMA ERP.app` was updated to 0.2.2 after the user closed it. Its application archive matches the tested release. |

## Current artifacts

- `release/PHARMA-ERP-0.2.2-mac-arm64.dmg`
- `release/PHARMA-ERP-0.2.2-mac-arm64.zip`
- `release/PHARMA-ERP-0.2.2-windows-x64-setup.exe`
- `release/SHA256SUMS.txt`

Only the latest installers and Mac ZIP remain. The unpacked Mac build copy was
removed after installation to prevent a duplicate app entry in macOS. Older installers, block maps, PyInstaller
working files, download caches and older test screenshots were removed. The latest
runtime build, development dependencies, Node 22 runtime and validation evidence
were retained. Cleanup removed approximately **1058.4 MiB** of generated files.

## Evidence

`test-output/packaged-0.2.2/smoke-result.json` records the packaged application
checks alongside screenshots. Current logs and the cleanup inventory are in
`.cache/*0.2.2*`. DMG creation initially failed inside the sandbox and completed
successfully with access to macOS disk-image services.

Tests used disposable data directories. Installation replaced only the application
bundle; the user's pharmacy data folder was not modified by the installation or
cleanup. The hosted API and its database were not used by desktop checks.

## Windows x64 validation

The Windows installer was built on a native GitHub Windows runner from commit
`6cf70d9a22e9d4694a3c450320a335a52fad5fd8` on `build/windows-0.2.2`.
The [successful build run](https://github.com/vijaysoni9097-stack/erp/actions/runs/46166191077)
passed all 4 native runtime tests, 13 desktop integration/storage tests, 109 backend
regression tests and 14 frontend scripts. Bundled-backend and Electron desktop
smoke checks passed, including offline password reset and subsequent sign-in.

The first Windows run exposed SQLite connections left open during backup
validation and copying. The adapter now explicitly closes each connection before
moving or deleting backup files. Regression tests verify both successful and
failed validation release their file handles.

The downloaded artifact matched GitHub's SHA-256 archive digest. The extracted
installer matched its supplied checksum and has valid Windows executable headers.
The temporary artifact ZIP was removed after extraction. Its receipt and complete
Windows logs are in `.cache/windows-build-0.2.2.json` and
`.cache/windows-tests-0.2.2.log`; screenshots and the smoke report are in
`test-output/windows-0.2.2/`.

## Platform limits

Installers are available for Apple Silicon Macs and Windows x64. Intel macOS has
not been built. These builds are unsigned; the Mac installer is not notarized.
The Windows NSIS setup wizard was not interactively installed by the build job;
the job tested the bundled backend and desktop runtime on Windows.

Live SMTP, WhatsApp delivery and physical printer output were not invoked.
