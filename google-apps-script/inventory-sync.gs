/**
 * Multi-Device Cloud Sync via Google Sheets (Raw / Polish / RFD / Reject / RTO)
 * -----------------------------------------------------------------------------
 * 1. Open your Google Sheet -> Extensions -> Apps Script
 * 2. Paste this code -> Deploy -> New deployment -> Web app
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 3. Copy the Web App URL into `.env.local` and Vercel Environment Variables:
 *    GOOGLE_SHEETS_WEBHOOK_URL=https://script.google.com/macros/s/.../exec
 */

const STOCK_SHEET_NAME = "Inventory_Stock";
const LOG_SHEET_NAME = "Inventory_Movements";

function getOrCreateSheet(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function doGet(e) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const stockSheet = getOrCreateSheet(ss, STOCK_SHEET_NAME, [
    "Variant ID", "SKU", "Product", "Variant", "Raw", "Polish", "RFD", "Reject", "RTO", "Updated At"
  ]);
  const logSheet = getOrCreateSheet(ss, LOG_SHEET_NAME, [
    "ID", "Timestamp", "SKU", "Product", "Variant", "Action", "Stage", "Target Stage",
    "Qty", "Reason", "Note", "Raw After", "Polish After", "RFD After", "Reject After", "RTO After",
    "Variant ID", "Product Handle"
  ]);

  const stock = {};
  const stockValues = stockSheet.getDataRange().getValues();
  for (let i = 1; i < stockValues.length; i++) {
    const row = stockValues[i];
    if (!row[0]) continue;
    stock[String(row[0])] = {
      raw: Number(row[4]) || 0,
      polish: Number(row[5]) || 0,
      rfd: Number(row[6]) || 0,
      reject: Number(row[7]) || 0,
      rto: Number(row[8]) || 0,
      updatedAt: String(row[9] || ""),
    };
  }

  const movements = [];
  const logValues = logSheet.getDataRange().getValues();
  for (let i = logValues.length - 1; i >= 1 && movements.length < 200; i--) {
    const r = logValues[i];
    if (!r[0]) continue;
    movements.push({
      id: String(r[0]),
      timestamp: String(r[1]),
      sku: String(r[2]),
      productTitle: String(r[3]),
      variantLabel: String(r[4]),
      action: String(r[5]),
      stage: String(r[6]),
      targetStage: r[7] ? String(r[7]) : undefined,
      quantity: Number(r[8]) || 0,
      reason: String(r[9] || ""),
      note: r[10] ? String(r[10]) : undefined,
      balanceAfter: {
        raw: Number(r[11]) || 0,
        polish: Number(r[12]) || 0,
        rfd: Number(r[13]) || 0,
        reject: Number(r[14]) || 0,
        rto: Number(r[15]) || 0,
      },
      variantId: String(r[16] || ""),
      productHandle: String(r[17] || ""),
    });
  }

  return ContentService
    .createTextOutput(JSON.stringify({ stock, movements }))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  const payload = JSON.parse(e.postData.contents);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const stockSheet = getOrCreateSheet(ss, STOCK_SHEET_NAME, [
    "Variant ID", "SKU", "Product", "Variant", "Raw", "Polish", "RFD", "Reject", "RTO", "Updated At"
  ]);
  const logSheet = getOrCreateSheet(ss, LOG_SHEET_NAME, [
    "ID", "Timestamp", "SKU", "Product", "Variant", "Action", "Stage", "Target Stage",
    "Qty", "Reason", "Note", "Raw After", "Polish After", "RFD After", "Reject After", "RTO After",
    "Variant ID", "Product Handle"
  ]);

  const variantId = String(payload.variantId);
  const balance = payload.balance || { raw: 0, polish: 0, rfd: 0, reject: 0, rto: 0 };
  const now = new Date().toISOString();

  const data = stockSheet.getDataRange().getValues();
  let foundRow = -1;
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === variantId) {
      foundRow = i + 1;
      break;
    }
  }

  const rowValues = [
    variantId,
    payload.sku || "",
    payload.productTitle || "",
    payload.variantLabel || "",
    Number(balance.raw) || 0,
    Number(balance.polish) || 0,
    Number(balance.rfd) || 0,
    Number(balance.reject) || 0,
    Number(balance.rto) || 0,
    now,
  ];

  if (foundRow > 0) {
    stockSheet.getRange(foundRow, 1, 1, rowValues.length).setValues([rowValues]);
  } else {
    stockSheet.appendRow(rowValues);
  }

  const mv = payload.movement;
  if (mv) {
    logSheet.appendRow([
      mv.id,
      mv.timestamp,
      mv.sku,
      mv.productTitle,
      mv.variantLabel,
      mv.action,
      mv.stage,
      mv.targetStage || "",
      mv.quantity,
      mv.reason || "",
      mv.note || "",
      balance.raw,
      balance.polish,
      balance.rfd,
      balance.reject,
      balance.rto,
      mv.variantId,
      mv.productHandle,
    ]);
  }

  return ContentService
    .createTextOutput(JSON.stringify({ ok: true }))
    .setMimeType(ContentService.MimeType.JSON);
}
