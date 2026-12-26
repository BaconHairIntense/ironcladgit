# Ironclad — Windows Desktop Productivity Blocker

Ironclad is a local Windows Electron desktop application that enforces website and desktop application blocks at the operating-system level with zero cloud accounts, databases, or external API dependencies.

## How Real Windows Enforcement Works

- **Firefox Website Blocking (`distribution\policies.json`)**: Writes Mozilla Enterprise Policy `WebsiteFilter` rules and sets `DNSOverHTTPS: { Enabled: false, Locked: true }` while website blocks are active so Firefox cannot bypass local OS DNS blocking.
- **System-Wide Website Blocking (`hosts`)**: Maintains a delimited managed block (`# BEGIN IRONCLAD MANAGED BLOCKS` ... `# END IRONCLAD MANAGED BLOCKS`) in `C:\Windows\System32\drivers\etc\hosts` and runs `ipconfig /flushdns`.
- **Windows Desktop App Blocking (`tasklist` / `taskkill`)**: Polls active Windows processes every 1.5 seconds via `execFile('tasklist', ['/FO', 'CSV', '/NH'])` and terminates active blocked `.exe` targets via `execFile('taskkill', ['/F', '/IM', '<App>.exe'])`.
- **Background Enforcement**: Stays active in the Windows System Tray when the window closes so Strict schedules, Limit session countdowns, and cooldown timers keep running reliably.
- **Local JSON Storage**: Persists all blocks, daily usage counters, active/cooldown timers, and Settings Lock state (hashed PIN / delay timestamps) atomically in `%APPDATA%\Ironclad\config.json`.

## Windows Administrator Privileges

Editing `C:\Windows\System32\drivers\etc\hosts` and `C:\Program Files\Mozilla Firefox\distribution\policies.json` requires Windows Administrator rights:
- The packaged Windows NSIS `.exe` installer requests `requireAdministrator` via its Windows UAC manifest (`electron-builder.json`).
- During local development (`npm run electron:dev`), open PowerShell or Command Prompt **as Administrator**, or click **Relaunch as Admin** inside Ironclad's **Windows Setup** view.

## Prerequisites (Windows)

- Windows 10 or Windows 11 (x64)
- Node.js 20+ (`node -v`)
- Mozilla Firefox installed (auto-detected at `C:\Program Files\Mozilla Firefox`, configurable in **Windows Setup**)

## Run Locally on Windows (Development)

Open **PowerShell as Administrator** in the project directory:

```powershell
# 1. Install base dependencies
npm install

# 2. Install Electron desktop & Windows packaging dependencies
npm install -D electron electron-builder concurrently wait-on cross-env

# 3. Compile Electron main/preload and launch Vite + Electron together
npm run electron:dev
```

## Build Windows `.exe` Installer (NSIS)

```powershell
npm run dist:win
```

The standalone installer is created at:

```text
release\Ironclad Setup 1.0.0.exe
```

## Project Structure

- `shared/` — Shared TypeScript types, rule/schedule/session evaluator, domain & `.exe` validators, and exact `hosts` + Firefox `policies.json` generators.
- `electron/` — Electron main process (`main.ts`), preload IPC bridge (`preload.ts`), atomic local JSON store (`store.ts`), and native Windows OS enforcer (`enforcer.ts`).
- `src/` — React + Vite + Tailwind renderer UI communicating over `window.electronAPI`.
