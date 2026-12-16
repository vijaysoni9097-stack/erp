# Pre-clinic desktop

The existing pharmacy web application, packaged as a Windows/macOS desktop application with its own SQLite database. The normal interface, routes, styling, billing, stock, suppliers, purchase orders, expiry alerts, employee accounts, settings, migration imports and customer credit workflows are retained. Features that are placeholders in the web application remain placeholders here.

All desktop source, tooling and generated artifacts live in this folder. The parent web application's source, credentials and database are not changed or copied into the desktop database. This directory is self-contained and can also be maintained as a separate repository.

## Install and use

Use the installer for your operating system and processor from `release/`:

- macOS: open the `.dmg` and drag **Pre-clinic** to Applications. Apple Silicon and Intel require their corresponding builds.
- Windows x64: run the `windows-x64-setup.exe` installer. A desktop shortcut and Start menu entry are created.

On first launch, create the local superadmin with a mobile number and password.
Email is optional. Passwords require at least five characters with no application
maximum. Existing installations retain email sign-in; a unique mobile can also be
used. There is no default password. Users created in **User Management** belong to
this installation. Web accounts and cloud transactions do not automatically appear
on this computer; use migration CSV templates to bring over shop records.

## Version 0.2.6

This release fixes Google Drive resumable uploads and keeps only one backup for
each of the latest two successful backup days per computer. Daily backups still
run while Preclinic is open and catch up the next time it starts.

## Version 0.2.5

This release adds **Settings → Google Drive Backup** for desktop administrators.
Connect a Google account, choose a recovery passphrase, and Preclinic encrypts a
consistent local database snapshot before uploading it. The first backup runs
when you connect; later backups run daily while the app is open and catch up the
next time it starts. The latest two successful backup days are retained for each
computer.

The recovery passphrase is required to restore the encrypted backup and cannot
be recovered if lost. Store it somewhere safe and separate from the computer.
Restore asks for confirmation, validates the downloaded backup, and keeps a
safety copy of the current database. Google Drive backups require an internet
connection and a Desktop OAuth client configured in the release build.

## Version 0.2.3

The sign-in and Forgot password screens now include **Offline owner password
reset**. It opens native confirmation and works without internet, email or SMTP.
The File menu recovery option remains available.

This release adds supplier GSTINs, medicine GST rates and HSN codes, GST-inclusive
bill/invoice breakdowns, purchase discounts, and free-unit deals with separate
paid/free delivery tracking. Existing prices stay GST-inclusive. Configure each
medicine's rate under **Medicines → Edit details**; legacy rates start at 0%.
Website registration and computer-bound activation remain available.

This desktop release includes the current web workflows:

- **Reference Library**, bundled for offline use: 6,736 medicine references and
  565 supplier references, separate from the shop's actual inventory.
- Purchase orders accept new items by name before a catalog exists. Complete
  batch, expiry, units and prices during receiving, and edit salts/generic names
  later in **Medicines → Edit details**.
- **Settings → Import Existing Data** provides blank and sample CSV downloads for
  bulk suppliers, opening stock, opening cash in hand, medicines, customers,
  historical sales and customer opening balances. Superadmin access is required.
- Mobile sign-in and optional email apply to first-run setup, user creation and
  profile settings. Five-character minimum passwords apply to setup, sign-in,
  changes and resets. Accounts without email can have passwords reset by their
  superadmin.

Installing the update preserves the local data folder. Startup backs up an existing
database before applying schema upgrades. Shared catalog data is packaged in the
frozen backend; browsing it does not create stock or automatically add suppliers.

## Local owner password recovery (0.2.1)

If you forget the installation owner's password, select **Offline owner password
reset** on the sign-in or Forgot password screen. You can also choose **File → Reset
Local Owner Password…** in the desktop application's menu. Confirm **Choose New Password**,
enter a new password twice (at least five characters), then sign in with it. This
works offline, including for accounts without email or configured SMTP. On Windows,
press **Alt** to show the File menu.

This native action targets the first local superadmin only. It issues a single-use
reset valid for 15 minutes; completing it revokes existing sessions and preserves
shop records. The screen button opens the same native confirmation as the File
menu; only the native process holds the control key and requests the reset after
confirmation. Other employee accounts continue to use
**User Management → Reset Password** through the superadmin.

The installed app includes its backend and Python runtime. End users do **not** need Node, Python, PostgreSQL, a browser, or a separate server installation. Core operations run without internet. Email delivery, password recovery by email and WhatsApp require internet and configured provider credentials, just as they do on the web.

The installer never changes the hosted web application's database. Desktop data is local to the current OS user and computer, with no automatic synchronization. A shared multi-computer database is a separate deployment mode and is not enabled by pointing multiple installations at the same SQLite file.

## Local storage

The database is created automatically outside the application installation, so upgrading the app does not replace it:

| Platform | Data folder |
| --- | --- |
| macOS | `~/Library/Application Support/PHARMA ERP/data/` |
| Windows | `%APPDATA%\PHARMA ERP\data\` |

The app keeps its original `PHARMA ERP` data folder, `pharma-erp.sqlite3` database, `com.pharmaerp.desktop` application ID, and `pharma-erp` licensing ID/password-reset scheme so existing installations retain their data and activation. The visible product name and new installer filenames use `Pre-clinic`. SQLite foreign keys and WAL are enabled. The desktop app binds the backend to loopback on a dynamically selected port, and supplies a per-launch access key from Electron's main process. A second native-only key protects database maintenance. The renderer has no Node or filesystem access. These controls isolate the local service; the SQLite file itself is not encrypted.

Use **File → Open Data Folder** to locate the database, integration configuration and `desktop.log`. On Windows the menu is hidden until you press **Alt**. The app allows one instance per OS user and closes its backend on exit; if the desktop process crashes, closing its private pipe also stops the backend.

## Backup and restore

- **File → Back Up Database…** saves a consistent snapshot including committed WAL data. Use this rather than copying a live `.sqlite3` file.
- **File → Restore Database…** validates a selected Pre-clinic backup, asks before replacing local records, keeps a safety backup, stops the backend, restores the database and opens the login screen. The current database and its sidecar files are also retained in `data/recovery/`.
- Before the first launch each day, the backend saves an automatic snapshot before applying migrations. The latest seven automatic daily snapshots are kept in `data/backups/`. Manual and pre-restore safety backups are not rotated automatically.
- **Settings → Google Drive Backup** uploads an encrypted snapshot after administrator setup. Use the same Google account and recovery passphrase to restore it on this or another computer.

Finish billing and data entry before restoring. Backups contain all pharmacy records and should be stored with the same care as the live database. Restoring is a replacement operation, not a merge. A compatible desktop backup can be moved between Windows and macOS.

## Email and WhatsApp

Open **File → Email and WhatsApp Settings…**. Edit `integrations.env` in the data folder and restart the app. Only the integration variables in `resources/integrations.env.example` are loaded. Database configuration from this file or a developer shell cannot switch desktop storage to the hosted database.

Password recovery uses a `pharma-erp://reset-password?...` link. Open the link on the computer containing the installation whose account you are recovering. The installer registers this protocol; links open the existing password-reset screen. No passwords are emailed. Invoice printing and CSV import/download use the same app screens and the OS print/file dialogs.

## Development setup

Build prerequisites: Node **22.12+ within major 22**, npm, and Python **3.11**. On Windows install the Python launcher (`py`) or set `ERP_DESKTOP_PYTHON` to a Python 3.11 executable. On macOS `python3` is used unless that override is set. Electron, Python and compiled wheels must target the same processor architecture.

```sh
cd desktop-app
npm ci
npm run setup
npm run dev
```

`setup` creates an isolated `.venv`, installs Python dependencies, installs the desktop frontend dependencies and ensures the original login photograph is bundled locally. It needs internet once. `dev` builds the identical web interface against `/api/v1` and starts the source backend inside Electron using the desktop database location. It never starts or connects to the hosted API. Running development creates a real local desktop installation; use smoke tests for disposable test data.

```sh
npm run build:ui
npm test
npm run build
npm run test:smoke
```

`npm test` runs the desktop integration checks, the copied web backend regression suite and frontend test scripts. The desktop checks start real local HTTP processes against temporary databases, including hostile inherited PostgreSQL settings to verify local-only storage. `test:smoke` launches an actual Electron window and frozen backend, exercises setup/login/navigation/CSV import/billing/restart, and writes screenshots and a report to `test-output/`. It uses a disposable user-data directory and never touches your normal pharmacy database. GUI and loopback networking access are required.

`npm run start` starts an already built backend/UI. `npm run dev` runs the source backend. Both use the same desktop data folder for that OS user.

## Build installers

Build on each target operating system. PyInstaller includes the active platform's Python interpreter; a macOS backend cannot be placed in a Windows installer. See the [PyInstaller platform explanation](https://pyinstaller.org/en/stable/operating-mode.html).

```sh
# On macOS, matching your Node/Python processor architecture:
npm run dist:mac

# On Windows x64:
npm run dist:win
```

Installers, archives and `SHA256SUMS.txt` are written to `release/`. The frozen backend is under `build/backend/pharma-erp-api/` and the bundled frontend under `build/ui/`. The same app source is packaged for both systems; build Intel macOS on an Intel runner and Apple Silicon on an arm64 runner.

For automatic customer publishing, configure the repository Actions secret
`PRECLINIC_DESKTOP_GOOGLE_DRIVE_CLIENT_JSON` with the Google OAuth **Desktop app**
JSON. A successful latest `main` build publishes after both platform builds and
the matched release pair pass verification. Publishing also requires the
downloads publishing App credentials. Never commit either credential to the
repository. A manual workflow run can publish by enabling `publish_downloads`.

The Windows build uses `../.github/workflows/build-windows.yml`. It runs on a
Windows x64 GitHub runner for `build/windows-*` branches and supports manual runs
when installed on the default branch. After regression, bundled-backend and
Electron smoke tests pass, the run uploads a `Pre-clinic-VERSION-windows-x64`
artifact containing `Pre-clinic-VERSION-windows-x64-setup.exe` and checksums.
Download the artifact from the run's **Artifacts** section and extract the ZIP
to obtain the installer. End users do not need Node or Python.

The optional all-platform workflow template is `ci/build-desktop.yml`. Copy it to
the repository's `.github/workflows/build-desktop.yml` to enable native Windows,
Intel macOS and Apple Silicon macOS builds. It also supports a standalone desktop
repository. Each platform runs its tests and uploads its own installers.

Mac test builds use an explicit ad-hoc signature for the complete app bundle,
including nested code, with hardened-runtime entitlements for Electron. The Mac
ZIP is extracted and checked with `codesign --verify --deep --strict` before
publication. Version 0.2.4 fixes the incomplete signature in the earlier packages
that caused macOS to report the app as damaged.

Ad-hoc signing does not identify Engineer Square to Apple or provide notarization.
For these test builds, macOS may still require **System Settings → Privacy &
Security → Open Anyway** after the first launch attempt, as described in
[Apple's instructions](https://support.apple.com/102445). Normal customer
distribution requires a Developer ID Application certificate and Apple
notarization; replace the ad-hoc identity in the release configuration when those
credentials are available. Windows publisher verification likewise requires an
Authenticode certificate. The repository contains no signing credentials.

## Updating the app source

`frontend/src`, `frontend/public` and `backend/app` are snapshots of the current web application. To deliberately refresh them while this directory is inside the ERP monorepo:

```sh
npm run sync:web
npm run setup
npm run build
npm test
```

`sync:web` copies only allowlisted application files, package manifests and tests. It excludes web `.env` files, databases, virtual environments, node modules, caches and deployment configuration. Desktop setup, launchers and packaging configuration are preserved. Review dependency lock changes after syncing. The only desktop presentation adaptation is using a local copy of the exact login photograph; the app screens and styles are retained.

## Folder map

```text
desktop-app/
  frontend/              Existing React UI plus one-time setup entry
  backend/app/           Existing business API and models
  backend/entry.py       Packaged backend entry point
  backend/desktop_runtime.py  Local hosting, setup, email links and native controls
  backend/storage.py     Validated SQLite snapshots
  electron/              Native window, menus, process lifecycle and smoke checks
  resources/             Integration template and snapshot provenance
  scripts/               Setup, source sync, build and test commands
  tests/                 Desktop-specific process and database integration checks
  ci/                    Windows/macOS build workflow template
  build/                 Generated UI and Python backend (ignored)
  release/               Generated installers and checksums (ignored)
  test-output/           Electron screenshots and reports (ignored)
```
