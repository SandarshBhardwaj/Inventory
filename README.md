# MAZIA Inventory — Standalone Project (v2.0)

This is a complete, ready-to-run Next.js project with your full 133-product catalog, compact QR + Mini Code 128 studio, rear-camera scanner, and separate Raw / Polish / Shade inventory per SKU.

## Quick Start (New Folder)
1. Unzip this folder anywhere on your computer.
2. Open a terminal inside the extracted folder and install dependencies:
   ```bash
   npm install
   ```
3. Start the app:
   ```bash
   npm run dev
   ```
4. Open [http://localhost:3000/workspace](http://localhost:3000/workspace) (or [http://localhost:3000](http://localhost:3000) for the staff sign-in screen).

## Key Routes
- `/workspace` — Overview, Products & Stock (Raw/Polish/Shade), Barcode & QR Studio, Activity Log + CSV export
- `/scan` — Built-in rear-camera QR & barcode scanner + manual SKU entry
- `/p/[code]` — Mobile product landing page (e.g. `/p/MZ-TL-89-DRM-BRN`) with SKU variant switcher, finish, and In / Out / Stage Transfer

## Optional: Free Multi-Device Cloud Sync (Google Sheets)
Locally, stock saves to `data/inventory-store.json`. When deploying to Vercel so phones can scan with Google Lens and share live stock:
1. Open a Google Sheet -> **Extensions -> Apps Script**.
2. Paste `google-apps-script/inventory-sync.gs` and click **Deploy -> New deployment -> Web app** (*Execute as: Me*, *Who has access: Anyone*).
3. Add `GOOGLE_SHEETS_WEBHOOK_URL=https://script.google.com/macros/s/YOUR_ID/exec` to `.env.local` (and Vercel Environment Variables).
