# LedgerBridge

**Open-Source • Free to Use • 100% Offline**

A lightweight Tally data extraction and audit export tool built specifically for real-world Indian CA firm hardware.

![Open Source](https://img.shields.io/badge/Open%20Source-Yes-brightgreen)
![Free to Use](https://img.shields.io/badge/Free%20to%20Use-100%25-blue)
![Offline First](https://img.shields.io/badge/Mode-100%25%20Offline-navy)

---

## The Story Behind LedgerBridge

Most small and mid-sized CA and accounting firms in India still operate on legacy office workstations—typically **4 GB RAM and dual-core processors**. For a modern application like Tally, that hardware is a serious bottleneck.

While working in a firm with similar machines, exporting ledgers for a large company during an audit routinely took nearly **30 minutes**—and most of the time, the export crashed midway. Every major audit turned into a firm-wide hunt just to find one system capable of finishing a basic ledger dump.

I built **LedgerBridge** to solve that exact problem for everyone dealing with the same struggle. It is **open-source, completely free to use, and 100% offline**, letting you export Tally data reliably even on slower office systems—or work directly with an already exported XML file provided by your client.

---

## Why LedgerBridge?

- **Open Source:** Full source code is openly available to inspect, verify, customize, and contribute to.
- **Free to Use:** No subscriptions, paywalls, or per-client licensing—built for the accounting and audit community.
- **100% Offline & Client-Data Safe:** Zero cloud uploads, zero external APIs, and zero telemetry. Client financial data, export manifests, backups, and audit logs never leave your local machine.
- **Built for Low-Spec PCs:** Engineered with a minimal footprint so 4 GB RAM / dual-core workstations stay responsive.
- **No Tally License Required:** Works seamlessly even in **Tally Educational Mode**, with **no restriction on showing dates** when viewing or exporting data.

---

## How It Works

Instead of relying on Tally's memory-heavy UI export pipeline, LedgerBridge acts as a lean local bridge between your PC and Tally's XML interface (or your local XML files):

1. **Zero-Install Portable Runtime:** Packages a React + TypeScript interface inside a single portable Windows executable (`.exe`) powered by a minimal C#/.NET local HTTP server (`HttpListener`) and Windows system tray controller—keeping RAM overhead low on older PCs.
2. **Automatic Tally Endpoint Discovery:** Scans running local Tally processes and LAN endpoints, checks reachability and latency, discovers open companies, and detects active company drift before pulling data.
3. **Direct XML Bridge + Offline XML Engine:** Sends targeted XML requests directly to Tally's local server and decodes responses locally—or bypasses Tally completely by parsing and inspecting client-provided XML files offline.
4. **Structured Audit & Batch Exports:** Processes Companies, Ledgers, Ledger Vouchers, Trial Balances, and Bills Payable into clean, customizable columnar outputs with batch export support and full local export history.

---

## Key Features

- **Live Tally & Offline XML Modes:** Connect to a running Tally instance (local or LAN) or load pre-exported client XML files without even opening Tally.
- **Tally Educational Mode Support:** View and export data across dates without license or Educational Mode date display restrictions.
- **Ledger & Batch Exporter:** Pull individual ledgers or run multi-ledger batch exports with Indian `DD-MM-YYYY` date inputs and custom columnar layouts.
- **Reports & Audit Workspace:** Dedicated modules for Ledgers, Ledger Vouchers, Trial Balance, and Bills Payable.
- **XML Inspector & Compatibility Registry:** Inspect raw XML payloads and handle structural variations cleanly across Tally setups.
- **Local Diagnostics & Redaction:** Includes local audit logs, export history manifests, raw payload retention controls, and diagnostic redaction options.

---

## Quick User Manual

### 1. Launch LedgerBridge
- Download `LedgerBridge V1.0.0.exe` from the **Releases** page and double-click to run (no installation or admin rights required).
- The app opens automatically in a clean desktop window and stays accessible from your Windows system tray.

### 2. Choose Your Data Source
- **Option A — Live Tally Mode:** Open Tally (Licensed or Educational Mode) with your client's company loaded and Tally's local server enabled (see the setup guide below). Head to the **Local Server** tab in LedgerBridge to auto-discover and test the connection.
- **Option B — Offline Client XML Mode:** If your client already shared an XML export, skip Tally entirely—load the XML file directly inside LedgerBridge and verify its structure anytime in the **XML Inspector**.

### 3. Select Company, Dates & Layout
- Pick your target company from the discovered list.
- Set your audit date range using standard `DD-MM-YYYY` inputs.
- Open **Columnar Config** if you want to customize which fields appear in your export.

### 4. Run Your Exports & Audit Checks
- **Single or Multiple Ledgers:** Use **Ledger Exporter** for targeted pulls, or launch **Batch Export** to extract multiple ledgers smoothly without crashing your machine.
- **Financial Schedules:** Switch to **Reports & Audit** to work with Trial Balances, Ledger Vouchers, and Bills Payable.

### 5. Access Exports & Exit Cleanly
- Every completed run is recorded in your local export history and saved directly to your local `exports` folder alongside local logs and backups.
- Right-click the **LedgerBridge icon in your Windows system tray** anytime to reopen the window or shut down the local server cleanly.

---

## Enabling Tally's Local Server (For Live Mode)

To let LedgerBridge pull data directly from a running Tally instance, turn on Tally's built-in HTTP/XML server once. *(If you are only working with client-provided XML files, you can skip this section.)*

> **Important:** Make sure **TallyPrime acts as** (or **Tally.ERP 9 is acting as**) is explicitly set to **`Both`**, then save (`Ctrl+A`) and restart Tally so the local server activates properly.
>
> **Works Without a Tally License:** LedgerBridge works in **Tally Educational Mode** with **no restriction on showing dates** when viewing or exporting your data.

### TallyPrime
1. Open **TallyPrime** (Licensed or Educational Mode).
2. Press **`F1` (Help)** → **Settings** → **Connectivity** → **Client/Server Configuration** *(also available in some releases via **`Alt+Z` (Exchange)** → **Configure** → **Client/Server Configuration**)*.
3. Configure the following settings:
   - **TallyPrime acts as:** `Both`
   - **Enable ODBC:** `Yes`
   - **Port:** `9000` *(default)*
4. Press **`Ctrl+A`** to save and restart TallyPrime if prompted.

### Tally.ERP 9
1. From the **Gateway of Tally**, press **`F12` (Configure)** → **Advanced Configuration**.
2. Set **Tally.ERP 9 is acting as** to **`Both`**.
3. Set **Enable ODBC Server** to **`Yes`** and **Port** to **`9000`**.
4. Accept to save and restart Tally.ERP 9.

### Quick Verification
- Keep the target **Company open** inside Tally.
- Open any web browser on the same PC and go to `http://localhost:9000`.
- If you see a short message confirming that Tally's server is running, LedgerBridge is ready to connect.

### Troubleshooting
- **Port `9000` is already in use:** Run `netstat -ano | findstr 9000` in Command Prompt to check for conflicts. Change Tally's port to `9001` or `9005`, restart Tally, and re-scan inside LedgerBridge's **Local Server** tab.
- **Connecting from another PC on the Office LAN:** Same-PC (`localhost`) connections need no firewall edits. To pull from Tally running on another office PC, allow Tally through **Windows Defender Firewall** on **Private networks** (or add an Inbound TCP rule for port `9000` on the Tally host PC) and connect using the host's LAN IP (e.g., `192.168.x.x:9000`).
- **Security Note:** Keep Tally's server port limited to `localhost` or your private office LAN—never expose port `9000` to the public internet.

---

## Tech Stack

- **Frontend:** React, TypeScript, Vite
- **Portable Windows Runtime:** C# / .NET Framework (`HttpListener`, embedded frontend assets, Chromium app window, Windows System Tray)
- **Dev / Server Runtime:** Node.js, TypeScript (`server.ts`, `tally-bridge.mjs`), local database, background job manager, and offline Tally simulator

---

## Running from Source

```bash
git clone [https://github.com/](https://github.com/)<your-username>/<your-repo>.git
cd <your-repo>
npm install
npm run dev