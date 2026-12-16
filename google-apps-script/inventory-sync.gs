/**
 * Multi-Device Cloud Sync via Google Sheets
 * Tabs managed automatically:
 *   1. Inventory_Stock (Raw / Polish / RFD / Reject / RTO per variant)
 *   2. Inventory_Movements (Full audit log)
 *   3. Incoming_POs (Purchase Orders & Raw Stock Inward)
 */

const STOCK_SHEET_NAME = "Inventory_Stock";
const LOG_SHEET_NAME = "Inventory_Movements";
const PO_SHEET_NAME = "Incoming_POs";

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
  const poSheet = getOrCreateSheet(ss, PO_SHEET_NAME, [
    "ID", "PO Number", "Order Date", "Received Date", "Category", "Item Name",
    "Variant", "SKU", "Seller / Vendor", "Order Type", "Ordered Qty", "Received Qty",
    "Status", "Note", "Variant ID", "Product Handle", "Updated At"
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

  const purchaseOrders = [];
  const poValues = poSheet.getDataRange().getValues();
  for (let i = poValues.length - 1; i >= 1 && purchaseOrders.length < 300; i--) {
    const r = poValues[i];
    if (!r[0]) continue;
    purchaseOrders.push({
      id: String(r[0]),
      poNumber: String(r[1]),
      orderDate: String(r[2]),
      receivedDate: r[3] ? String(r[3]) : undefined,
      category: String(r[4] || "Product"),
      itemName: String(r[5]),
      variantLabel: String(r[6]),
      sku: String(r[7]),
      sellerName: String(r[8]),
      orderType: String(r[9] || "Bulk Restock"),
      orderedQty: Number(r[10]) || 0,
      receivedQty: Number(r[11]) || 0,
      status: String(r[12] || "Pending"),
      note: r[13] ? String(r[13]) : undefined,
      variantId: String(r[14] || ""),
      productHandle: String(r[15] || ""),
      updatedAt: String(r[16] || ""),
      createdAt: String(r[16] || ""),
    });
  }

  return ContentService
    .createTextOutput(JSON.stringify({ stock, movements, purchaseOrders }))
    .setMimeType(ContentService.MimeType.JSON);
}

function upsertStockRow(stockSheet, variantId, sku, productTitle, variantLabel, balance, now) {
  if (!variantId) return;
  const data = stockSheet.getDataRange().getValues();
  let foundRow = -1;
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === String(variantId)) {
      foundRow = i + 1;
      break;
    }
  }
  const rowValues = [
    String(variantId),
    sku || "",
    productTitle || "",
    variantLabel || "",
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
}

function upsertPORow(poSheet, po, now) {
  const data = poSheet.getDataRange().getValues();
  let foundRow = -1;
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === String(po.id)) {
      foundRow = i + 1;
      break;
    }
  }
  const rowValues = [
    po.id,
    po.poNumber,
    po.orderDate,
    po.receivedDate || "",
    po.category || "Product",
    po.itemName,
    po.variantLabel,
    po.sku,
    po.sellerName,
    po.orderType,
    Number(po.orderedQty) || 0,
    Number(po.receivedQty) || 0,
    po.status,
    po.note || "",
    po.variantId || "",
    po.productHandle || "",
    now,
  ];
  if (foundRow > 0) {
    poSheet.getRange(foundRow, 1, 1, rowValues.length).setValues([rowValues]);
  } else {
    poSheet.appendRow(rowValues);
  }
}

function appendMovementRow(logSheet, mv) {
  if (!mv) return;
  const b = mv.balanceAfter || { raw: 0, polish: 0, rfd: 0, reject: 0, rto: 0 };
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
    b.raw,
    b.polish,
    b.rfd,
    b.reject,
    b.rto,
    mv.variantId,
    mv.productHandle,
  ]);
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
  const poSheet = getOrCreateSheet(ss, PO_SHEET_NAME, [
    "ID", "PO Number", "Order Date", "Received Date", "Category", "Item Name",
    "Variant", "SKU", "Seller / Vendor", "Order Type", "Ordered Qty", "Received Qty",
    "Status", "Note", "Variant ID", "Product Handle", "Updated At"
  ]);

  const now = new Date().toISOString();

  if (payload.action === "add_product" || payload.action === "update_variant_sku") {
    syncCatalogState(ss, payload, now);
    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  }

  if (payload.action === "create_po") {
    const pos = payload.purchaseOrders || [];
    const mvs = payload.movements || [];
    for (let i = 0; i < pos.length; i++) upsertPORow(poSheet, pos[i], now);
    for (let j = 0; j < mvs.length; j++) {
      appendMovementRow(logSheet, mvs[j]);
      upsertStockRow(stockSheet, mvs[j].variantId, mvs[j].sku, mvs[j].productTitle, mvs[j].variantLabel, mvs[j].balanceAfter, now);
    }
    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  }

  if (payload.action === "receive_po") {
    if (payload.po) upsertPORow(poSheet, payload.po, now);
    if (payload.movement) appendMovementRow(logSheet, payload.movement);
    if (payload.balance) {
      upsertStockRow(stockSheet, payload.variantId, payload.sku, payload.productTitle, payload.variantLabel, payload.balance, now);
    }
    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  }

  if (payload.action === "delete_po") {
    const data = poSheet.getDataRange().getValues();
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]) === String(payload.poId)) {
        poSheet.deleteRow(i + 1);
        break;
      }
    }
    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  }

  // Standard inventory update
  if (payload.balance) {
    upsertStockRow(stockSheet, payload.variantId, payload.sku, payload.productTitle, payload.variantLabel, payload.balance, now);
  }
  if (payload.movement) {
    appendMovementRow(logSheet, payload.movement);
  }

  return ContentService
    .createTextOutput(JSON.stringify({ ok: true }))
    .setMimeType(ContentService.MimeType.JSON);
}


// Optional Catalog Sync Helpers (Custom_Products & Variant_Overrides)
function syncCatalogState(ss, payload, now) {
  if (payload.action === "add_product" && payload.customProduct) {
    const cpSheet = getOrCreateSheet(ss, "Custom_Products", [
      "Handle", "Short Code", "Title", "Finish", "Material", "Image", "Variants JSON", "Updated At"
    ]);
    const cp = payload.customProduct;
    cpSheet.appendRow([
      cp.handle,
      cp.shortCode,
      cp.title,
      cp.finish,
      cp.material,
      cp.image || "",
      JSON.stringify(cp.variants || []),
      now,
    ]);
  }
  if (payload.action === "update_variant_sku" && payload.variantId) {
    const ovSheet = getOrCreateSheet(ss, "Variant_Overrides", [
      "Variant ID", "SKU", "Label", "Finish", "Updated At"
    ]);
    const ov = payload.override || {};
    const data = ovSheet.getDataRange().getValues();
    let found = -1;
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]) === String(payload.variantId)) {
        found = i + 1;
        break;
      }
    }
    const row = [
      String(payload.variantId),
      ov.sku || "",
      ov.label || "",
      ov.finish || "",
      now,
    ];
    if (found > 0) ovSheet.getRange(found, 1, 1, row.length).setValues([row]);
    else ovSheet.appendRow(row);
  }
}
