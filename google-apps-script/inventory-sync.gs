/**
 * MAZIA Inventory — Google Sheets ERP Backend (v5)
 * Stage tabs (Col A=Name, B=Variant, C=SKU, D=Finish, E=Dimensions, F=Total Qty, G=Status):
 *   - Raw:       "Raw Inventory"
 *   - Polish:    "Polish product Inventory"
 *   - RFD:       "IMS Master Backend"
 *   - Reject:    "Reject inventory"
 *   - RTO:       "RTO inventory"
 * Supply tabs (same A:G format):
 *   - Shades:    "Shade Inventory"
 *   - Packaging: "Packaging box inventory"
 * PO tabs:
 *   - Product:   "Incoming PO"          (A=Date, B=PO#, C=Item, D=Variant, E=SKU, F=Vendor, G=Qty Added, H=Status, I=Delivery Date, J=Received Date)
 *   - Shades:    "PO Intake Shades"     (A=Date, B=PO#, C=Shade Name, D=Shade Type, E=Size, F=SKU, G=Vendor, H=Qty Added, I=Status, J=Delivery Date, K=Received Date)
 *   - Packaging: "PO Intake Packaging"  (A=Date, B=PO#, C=Item Name, D=Variant/Type, E=Size, F=SKU, G=Vendor, H=Qty Added, I=Status, J=Delivery Date, K=Received Date)
 */

const STAGE_TABS = {
  raw: "Raw Inventory",
  polish: "Polish product Inventory",
  rfd: "IMS Master Backend",
  reject: "Reject inventory",
  rto: "RTO inventory",
};

const SHADE_SHEET_NAME = "Shade Inventory";
const PACKAGING_SHEET_NAME = "Packaging box inventory";
const PO_PRODUCT_SHEET = "Incoming PO";
const PO_SHADE_SHEET = "PO Intake Shades";
const PO_PACKAGING_SHEET = "PO Intake Packaging";
const STOCK_SHEET_NAME = "Inventory_Stock";
const LOG_SHEET_NAME = "Inventory_Movements";

function getOrCreateSheet(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    if (headers && headers.length) {
      sheet.appendRow(headers);
      sheet.setFrozenRows(1);
    }
  }
  return sheet;
}

function emptyStageObj() {
  return { raw: 0, polish: 0, rfd: 0, reject: 0, rto: 0, updatedAt: "" };
}

function computeStatus(qty) {
  if (qty <= 0) return "Out of Stock";
  if (qty <= 5) return "Low Stock";
  return "In Stock";
}

function formatDateCell(val) {
  if (!val) return "";
  if (val instanceof Date) {
    return Utilities.formatDate(val, "Asia/Kolkata", "yyyy-MM-dd");
  }
  return String(val).trim();
}

function normalizePOStatus(raw) {
  const s = String(raw || "Pending").trim().toLowerCase();
  if (s.includes("partial")) return "Partial Fulfilled";
  if (s.includes("receiv")) return "Received";
  return "Pending";
}

function isRealSku(sku) {
  const u = String(sku || "").trim().toUpperCase();
  return u.length > 0 && u !== "NO SKU" && u !== "N/A";
}

// Strip shade/finish suffix to match base SKU in Raw/Polish (e.g. MZ-FL-86-DRM -> MZ-FL-86)
function getBaseSku(sku) {
  const s = String(sku || "").trim().toUpperCase();
  return s.replace(/-(DRM|TPR|DRUM|TAPER)$/i, "");
}

function updateStageTabQuantity(ss, stageKey, sku, productTitle, variantLabel, qty) {
  const sheetName = STAGE_TABS[stageKey];
  if (!sheetName || !isRealSku(sku)) return;
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return;

  const data = sheet.getDataRange().getValues();
  const targetSku = String(sku).trim().toUpperCase();
  const baseSku = getBaseSku(targetSku);
  let foundRow = -1;
  let fallbackRow = -1;

  for (let i = 1; i < data.length; i++) {
    const rowSku = String(data[i][2] || "").trim().toUpperCase();
    if (!rowSku) continue;
    if (rowSku === targetSku) {
      foundRow = i + 1;
      break;
    }
    if (fallbackRow === -1 && baseSku && baseSku !== targetSku && rowSku === baseSku) {
      fallbackRow = i + 1;
    }
  }

  const rowToUpdate = foundRow > 0 ? foundRow : fallbackRow;
  const safeQty = Math.max(0, Number(qty) || 0);
  if (rowToUpdate > 0) {
    sheet.getRange(rowToUpdate, 6).setValue(safeQty); // Col F: Total Quantity
    sheet.getRange(rowToUpdate, 7).setValue(computeStatus(safeQty)); // Col G: Stock Status
  } else {
    sheet.appendRow([
      productTitle || "",
      variantLabel || "Default Title",
      sku,
      "",
      "",
      safeQty,
      computeStatus(safeQty),
    ]);
  }
}

function upsertStockRow(stockSheet, variantId, sku, productTitle, variantLabel, balance, now) {
  if (!variantId) return;
  const data = stockSheet.getDataRange().getValues();
  let foundRow = -1;
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === String(variantId)) { foundRow = i + 1; break; }
  }
  const rowValues = [
    String(variantId), sku || "", productTitle || "", variantLabel || "",
    Number(balance.raw) || 0, Number(balance.polish) || 0, Number(balance.rfd) || 0,
    Number(balance.reject) || 0, Number(balance.rto) || 0, now,
  ];
  if (foundRow > 0) stockSheet.getRange(foundRow, 1, 1, rowValues.length).setValues([rowValues]);
  else stockSheet.appendRow(rowValues);
}

function syncAllStageTabsForBalance(ss, sku, productTitle, variantLabel, balance) {
  if (!isRealSku(sku) || !balance) return;
  Object.keys(STAGE_TABS).forEach(function(stageKey) {
    if (balance[stageKey] !== undefined) {
      updateStageTabQuantity(ss, stageKey, sku, productTitle, variantLabel, balance[stageKey]);
    }
  });
}

function readSupplySheet(ss, name, kind) {
  const sheet = ss.getSheetByName(name);
  if (!sheet) return [];
  const values = sheet.getDataRange().getValues();
  const out = [];
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    const itemName = String(r[0] || "").trim();
    const sku = String(r[2] || "").trim();
    if (!itemName && !sku) continue;
    out.push({
      id: kind + "_" + (sku || (i + 1)),
      kind: kind,
      name: itemName,
      variant: String(r[1] || kind).trim(),
      sku: sku,
      finish: String(r[3] || "").trim(),
      dimensions: String(r[4] || "").trim(),
      qty: Math.max(0, Number(r[5]) || 0),
      status: String(r[6] || computeStatus(Number(r[5]) || 0)).trim(),
      row: i + 1,
    });
  }
  return out;
}

function readProductPOs(ss) {
  const sheet = ss.getSheetByName(PO_PRODUCT_SHEET);
  if (!sheet) return [];
  const values = sheet.getDataRange().getValues();
  const out = [];
  for (let i = values.length - 1; i >= 1 && out.length < 300; i--) {
    const r = values[i];
    const itemName = String(r[2] || "").trim();
    const poNum = String(r[1] || "").trim();
    if (!itemName && !poNum) continue;
    const qty = Math.max(0, Number(r[6]) || 0);
    const status = normalizePOStatus(r[7]);
    const orderDate = formatDateCell(r[0]);
    const deliveryDate = formatDateCell(r[8]) || undefined;
    const receivedDate = formatDateCell(r[9]) || (status === "Received" ? orderDate : undefined);
    out.push({
      id: "po_prod_" + (i + 1),
      poNumber: poNum || ("ROW-" + (i + 1)),
      orderDate: orderDate,
      deliveryDate: deliveryDate,
      receivedDate: receivedDate,
      category: "Product",
      itemName: itemName,
      variantLabel: String(r[3] || "Default Title").trim(),
      sku: String(r[4] || "").trim(),
      sellerName: String(r[5] || "").trim(),
      orderType: "Bulk Restock",
      orderedQty: qty,
      receivedQty: status === "Received" ? qty : 0,
      status: status,
      variantId: "",
      productHandle: "",
      updatedAt: orderDate,
      createdAt: orderDate,
    });
  }
  return out;
}

function readTypedPOs(ss, sheetName, category, idPrefix) {
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return [];
  const values = sheet.getDataRange().getValues();
  const out = [];
  for (let i = values.length - 1; i >= 1 && out.length < 300; i--) {
    const r = values[i];
    const itemName = String(r[2] || "").trim();
    const poNum = String(r[1] || "").trim();
    if (!itemName && !poNum) continue;
    const qty = Math.max(0, Number(r[7]) || 0);
    const status = normalizePOStatus(r[8]);
    const orderDate = formatDateCell(r[0]);
    const shadeType = String(r[3] || "").trim();
    const size = String(r[4] || "").trim();
    const deliveryDate = formatDateCell(r[9]) || undefined;
    const receivedDate = formatDateCell(r[10]) || (status === "Received" ? orderDate : undefined);
    out.push({
      id: idPrefix + (i + 1),
      poNumber: poNum || ("ROW-" + (i + 1)),
      orderDate: orderDate,
      deliveryDate: deliveryDate,
      receivedDate: receivedDate,
      category: category,
      itemName: itemName,
      variantLabel: shadeType || category,
      customSize: size || undefined,
      sku: String(r[5] || "").trim(),
      sellerName: String(r[6] || "").trim(),
      orderType: "Bulk Restock",
      orderedQty: qty,
      receivedQty: status === "Received" ? qty : 0,
      status: status,
      variantId: "",
      productHandle: "",
      updatedAt: orderDate,
      createdAt: orderDate,
    });
  }
  return out;
}

function upsertPORowByCategory(ss, po) {
  const cat = String(po.category || "Product");
  const isShade = cat === "Shades";
  const isPkg = cat === "Packaging";
  const sheetName = isShade ? PO_SHADE_SHEET : isPkg ? PO_PACKAGING_SHEET : PO_PRODUCT_SHEET;
  const headers = isShade
    ? ["Date", "PO Number", "Shade Name", "Shade Type", "Size", "SKU", "Seller / Vendor", "Qty Added", "Status", "Delivery Date", "Received Date"]
    : isPkg
      ? ["Date", "PO Number", "Item Name", "Variant / Type", "Size", "SKU", "Seller / Vendor", "Qty Added", "Status", "Delivery Date", "Received Date"]
      : ["Date", "PO Number", "Item Name", "Variant / Option", "SKU", "Seller / Vendor", "Qty Added", "Status", "Delivery Date", "Received Date"];

  const sheet = getOrCreateSheet(ss, sheetName, headers);
  const rowValues = (isShade || isPkg)
    ? [
        po.orderDate || "", po.poNumber || "", po.itemName || "", po.variantLabel || "",
        po.customSize || "", po.sku || "", po.sellerName || "", Number(po.orderedQty) || 0,
        po.status || "Pending", po.deliveryDate || "", po.receivedDate || "",
      ]
    : [
        po.orderDate || "", po.poNumber || "", po.itemName || "", po.variantLabel || "Default Title",
        po.sku || "", po.sellerName || "", Number(po.orderedQty) || 0,
        po.status || "Pending", po.deliveryDate || "", po.receivedDate || "",
      ];

  const poId = String(po.id || "");
  const matchPrefix = isShade ? "po_shd_" : isPkg ? "po_pkg_" : "po_prod_";
  if (poId.indexOf(matchPrefix) === 0) {
    const rowIdx = Number(poId.replace(matchPrefix, ""));
    if (rowIdx >= 2) {
      sheet.getRange(rowIdx, 1, 1, rowValues.length).setValues([rowValues]);
      return;
    }
  }
  sheet.appendRow(rowValues);
}

function upsertSupplyRow(ss, sheetName, item) {
  const sheet = getOrCreateSheet(ss, sheetName, [
    "Product Name", "Variant / Option", "SKU", "Finish", "Dimensions", "Total Quantity", "Stock Status"
  ]);
  const data = sheet.getDataRange().getValues();
  const targetSku = String(item.sku || "").trim().toLowerCase();
  const targetName = String(item.name || "").trim().toLowerCase();
  let foundRow = -1;
  for (let i = 1; i < data.length; i++) {
    const rowSku = String(data[i][2] || "").trim().toLowerCase();
    const rowName = String(data[i][0] || "").trim().toLowerCase();
    if (targetSku && rowSku === targetSku) { foundRow = i + 1; break; }
    if (!targetSku && targetName && rowName === targetName) { foundRow = i + 1; break; }
  }
  const qty = Math.max(0, Number(item.qty) || 0);
  const rowValues = [item.name || "", item.variant || "", item.sku || "", item.finish || "", item.dimensions || "", qty, computeStatus(qty)];
  if (foundRow > 0) sheet.getRange(foundRow, 1, 1, rowValues.length).setValues([rowValues]);
  else sheet.appendRow(rowValues);
}

function deleteSupplyRow(ss, sheetName, sku, name) {
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return;
  const data = sheet.getDataRange().getValues();
  const tSku = String(sku || "").trim().toLowerCase();
  const tName = String(name || "").trim().toLowerCase();
  for (let i = data.length - 1; i >= 1; i--) {
    const rSku = String(data[i][2] || "").trim().toLowerCase();
    const rName = String(data[i][0] || "").trim().toLowerCase();
    if ((tSku && rSku === tSku) || (!tSku && tName && rName === tName)) { sheet.deleteRow(i + 1); break; }
  }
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
  Object.keys(STAGE_TABS).forEach(function(stageKey) {
    const tab = ss.getSheetByName(STAGE_TABS[stageKey]);
    if (!tab) return;
    const values = tab.getDataRange().getValues();
    for (let i = 1; i < values.length; i++) {
      const row = values[i];
      const sku = String(row[2] || "").trim();
      if (!isRealSku(sku)) continue;
      const qty = Math.max(0, Number(row[5]) || 0);
      if (!stock[sku]) stock[sku] = emptyStageObj();
      stock[sku][stageKey] = qty;
    }
  });

  // Overlay any Inventory_Stock snapshots saved by the web app
  const stockValues = stockSheet.getDataRange().getValues();
  for (let i = 1; i < stockValues.length; i++) {
    const row = stockValues[i];
    if (!row[0]) continue;
    const obj = {
      raw: Math.max(0, Number(row[4]) || 0),
      polish: Math.max(0, Number(row[5]) || 0),
      rfd: Math.max(0, Number(row[6]) || 0),
      reject: Math.max(0, Number(row[7]) || 0),
      rto: Math.max(0, Number(row[8]) || 0),
      updatedAt: String(row[9] || ""),
    };
    stock[String(row[0])] = obj;
    if (isRealSku(row[1])) stock[String(row[1]).trim()] = obj;
  }

  const shades = readSupplySheet(ss, SHADE_SHEET_NAME, "shade");
  const packaging = readSupplySheet(ss, PACKAGING_SHEET_NAME, "packaging");

  const movements = [];
  const logValues = logSheet.getDataRange().getValues();
  for (let i = logValues.length - 1; i >= 1 && movements.length < 200; i--) {
    const r = logValues[i];
    if (!r[0]) continue;
    movements.push({
      id: String(r[0]), timestamp: String(r[1]), sku: String(r[2]), productTitle: String(r[3]),
      variantLabel: String(r[4]), action: String(r[5]), stage: String(r[6]),
      targetStage: r[7] ? String(r[7]) : undefined, quantity: Number(r[8]) || 0,
      reason: String(r[9] || ""), note: r[10] ? String(r[10]) : undefined,
      balanceAfter: { raw: Number(r[11]) || 0, polish: Number(r[12]) || 0, rfd: Number(r[13]) || 0, reject: Number(r[14]) || 0, rto: Number(r[15]) || 0 },
      variantId: String(r[16] || ""), productHandle: String(r[17] || ""),
    });
  }

  const purchaseOrders = []
    .concat(readProductPOs(ss))
    .concat(readTypedPOs(ss, PO_SHADE_SHEET, "Shades", "po_shd_"))
    .concat(readTypedPOs(ss, PO_PACKAGING_SHEET, "Packaging", "po_pkg_"));

  return ContentService
    .createTextOutput(JSON.stringify({ stock, movements, purchaseOrders, shades, packaging }))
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
  const now = new Date().toISOString();

  if (payload.action === "create_po") {
    const pos = payload.purchaseOrders || [];
    const mvs = payload.movements || [];
    for (let i = 0; i < pos.length; i++) upsertPORowByCategory(ss, pos[i]);
    for (let j = 0; j < mvs.length; j++) {
      const m = mvs[j];
      const b = m.balanceAfter || emptyStageObj();
      upsertStockRow(stockSheet, m.variantId, m.sku, m.productTitle, m.variantLabel, b, now);
      syncAllStageTabsForBalance(ss, m.sku, m.productTitle, m.variantLabel, b);
      logSheet.appendRow([
        m.id, m.timestamp, m.sku, m.productTitle, m.variantLabel, m.action, m.stage, m.targetStage || "",
        m.quantity, m.reason || "", m.note || "", b.raw, b.polish, b.rfd, b.reject, b.rto, m.variantId, m.productHandle,
      ]);
    }
    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  }

  if (payload.action === "edit_po" && payload.po) {
    upsertPORowByCategory(ss, payload.po);
    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  }

  if (payload.action === "receive_po" && payload.po) {
    upsertPORowByCategory(ss, payload.po);
    if (payload.balance) {
      upsertStockRow(stockSheet, payload.variantId, payload.sku, payload.productTitle, payload.variantLabel, payload.balance, now);
      syncAllStageTabsForBalance(ss, payload.sku, payload.productTitle, payload.variantLabel, payload.balance);
    }
    if (payload.movement) {
      const m = payload.movement;
      const b = m.balanceAfter || emptyStageObj();
      logSheet.appendRow([
        m.id, m.timestamp, m.sku, m.productTitle, m.variantLabel, m.action, m.stage, m.targetStage || "",
        m.quantity, m.reason || "", m.note || "", b.raw, b.polish, b.rfd, b.reject, b.rto, m.variantId, m.productHandle,
      ]);
    }
    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  }

  if (payload.action === "upsert_supply" && payload.item) {
    const targetSheet = payload.item.kind === "packaging" ? PACKAGING_SHEET_NAME : SHADE_SHEET_NAME;
    upsertSupplyRow(ss, targetSheet, payload.item);
    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  }

  if (payload.action === "delete_supply") {
    const targetSheet = payload.kind === "packaging" ? PACKAGING_SHEET_NAME : SHADE_SHEET_NAME;
    deleteSupplyRow(ss, targetSheet, payload.sku, payload.name);
    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  }

  if (payload.balance) {
    upsertStockRow(stockSheet, payload.variantId, payload.sku, payload.productTitle, payload.variantLabel, payload.balance, now);
    syncAllStageTabsForBalance(ss, payload.sku, payload.productTitle, payload.variantLabel, payload.balance);
  }
  if (payload.movement) {
    const m = payload.movement;
    const b = m.balanceAfter || emptyStageObj();
    logSheet.appendRow([
      m.id, m.timestamp, m.sku, m.productTitle, m.variantLabel, m.action, m.stage, m.targetStage || "",
      m.quantity, m.reason || "", m.note || "", b.raw, b.polish, b.rfd, b.reject, b.rto, m.variantId, m.productHandle,
    ]);
  }

  return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
}
