"use client";

import type {
  CatalogVariant,
  CustomProductInput,
  InventoryMovement,
  POCategory,
  POOrderType,
  PurchaseOrder,
  StageKey,
  VariantInventory,
  VariantOverride,
} from "./catalog";
import {
  getDefaultVariantInventory,
  normalizeVariantInventory,
} from "./catalog";

export const STOCK_CACHE_KEY = "mazia-inventory-stages-v4";
export const MOVEMENTS_CACHE_KEY = "mazia-inventory-movements-v4";
export const PO_CACHE_KEY = "mazia-inventory-pos-v4";
export const CUSTOM_PRODUCTS_CACHE_KEY = "mazia-custom-products-v4";
export const VARIANT_OVERRIDES_CACHE_KEY = "mazia-variant-overrides-v4";
export const DELETED_HANDLES_CACHE_KEY = "mazia-deleted-handles-v4";
export const EXTRA_VARIANTS_CACHE_KEY = "mazia-extra-variants-v4";
export const DELETED_VARIANTS_CACHE_KEY = "mazia-deleted-variants-v4";
export const SHADES_CACHE_KEY = "mazia-shades-v4";
export const PACKAGING_CACHE_KEY = "mazia-packaging-v4";

export type SupplyItem = {
  id: string;
  kind: "shade" | "packaging";
  name: string;
  variant: string;
  sku: string;
  finish: string;
  dimensions: string;
  qty: number;
  status: string;
};
export const INVENTORY_CHANNEL_NAME = "mazia-inventory-live-sync";

export type InventorySnapshot = {
  stock: Record<string, VariantInventory>;
  movements: InventoryMovement[];
  purchaseOrders: PurchaseOrder[];
  customProducts: CustomProductInput[];
  variantOverrides: Record<string, VariantOverride>;
  deletedHandles: string[];
  extraVariants: Record<string, { id: string; productHandle: string; sku: string | null; label: string; finish?: string; image?: string | null }[]>;
  deletedVariantIds: string[];
  shades: SupplyItem[];
  packaging: SupplyItem[];
  mode: "google-sheets" | "local-json" | "memory" | "local-cache";
};

export type LiveSyncMessage = {
  type: "INVENTORY_UPDATED";
  variantId?: string;
  balance?: VariantInventory;
  movement?: InventoryMovement;
  stock: Record<string, VariantInventory>;
  movements: InventoryMovement[];
  purchaseOrders: PurchaseOrder[];
  customProducts: CustomProductInput[];
  variantOverrides: Record<string, VariantOverride>;
  deletedHandles?: string[];
  timestamp: number;
};

function normalizeStockMap(
  rawMap: Record<string, Partial<VariantInventory>> | undefined
): Record<string, VariantInventory> {
  const out: Record<string, VariantInventory> = {};
  if (!rawMap) return out;
  for (const [k, v] of Object.entries(rawMap)) {
    out[k] = normalizeVariantInventory(v);
  }
  return out;
}

export function readLocalInventoryCache(): InventorySnapshot {
  try {
    const stock = normalizeStockMap(
      JSON.parse(localStorage.getItem(STOCK_CACHE_KEY) || "{}")
    );
    const movements = JSON.parse(
      localStorage.getItem(MOVEMENTS_CACHE_KEY) || "[]"
    );
    const purchaseOrders = JSON.parse(
      localStorage.getItem(PO_CACHE_KEY) || "[]"
    );
    const customProducts = JSON.parse(
      localStorage.getItem(CUSTOM_PRODUCTS_CACHE_KEY) || "[]"
    );
    const variantOverrides = JSON.parse(
      localStorage.getItem(VARIANT_OVERRIDES_CACHE_KEY) || "{}"
    );
    const deletedHandles = JSON.parse(
      localStorage.getItem(DELETED_HANDLES_CACHE_KEY) || "[]"
    );
    return {
      stock,
      movements,
      purchaseOrders,
      customProducts,
      variantOverrides,
      deletedHandles: Array.isArray(deletedHandles) ? deletedHandles : [],
      extraVariants: (() => { try { return JSON.parse(localStorage.getItem(EXTRA_VARIANTS_CACHE_KEY) || "{}"); } catch { return {}; } })(),
      deletedVariantIds: (() => { try { return JSON.parse(localStorage.getItem(DELETED_VARIANTS_CACHE_KEY) || "[]"); } catch { return []; } })(),
      shades: (() => { try { return JSON.parse(localStorage.getItem(SHADES_CACHE_KEY) || "[]"); } catch { return []; } })(),
      packaging: (() => { try { return JSON.parse(localStorage.getItem(PACKAGING_CACHE_KEY) || "[]"); } catch { return []; } })(),
      mode: "local-cache",
    };
  } catch {
    return {
      stock: {},
      movements: [],
      purchaseOrders: [],
      customProducts: [],
      variantOverrides: {},
      deletedHandles: [],
      extraVariants: {},
      deletedVariantIds: [],
      shades: [],
      packaging: [],
      mode: "local-cache",
    };
  }
}

function writeLocalCache(
  stock: Record<string, VariantInventory>,
  movements: InventoryMovement[],
  purchaseOrders: PurchaseOrder[],
  customProducts: CustomProductInput[],
  variantOverrides: Record<string, VariantOverride>,
  deletedHandles: string[] = []
) {
  try {
    localStorage.setItem(STOCK_CACHE_KEY, JSON.stringify(stock));
    localStorage.setItem(
      MOVEMENTS_CACHE_KEY,
      JSON.stringify(movements.slice(0, 200))
    );
    localStorage.setItem(
      PO_CACHE_KEY,
      JSON.stringify(purchaseOrders.slice(0, 300))
    );
    localStorage.setItem(
      CUSTOM_PRODUCTS_CACHE_KEY,
      JSON.stringify(customProducts)
    );
    localStorage.setItem(
      VARIANT_OVERRIDES_CACHE_KEY,
      JSON.stringify(variantOverrides)
    );
    localStorage.setItem(
      DELETED_HANDLES_CACHE_KEY,
      JSON.stringify(deletedHandles)
    );
  } catch {
    // Ignore storage quota issues
  }
}

function broadcastInventoryUpdate(msg: LiveSyncMessage) {
  if (typeof window === "undefined") return;
  try {
    if ("BroadcastChannel" in window) {
      const ch = new BroadcastChannel(INVENTORY_CHANNEL_NAME);
      ch.postMessage(msg);
      ch.close();
    }
  } catch {
    // Fallback handled via localStorage storage event
  }
}

export async function fetchInventorySnapshot(): Promise<InventorySnapshot> {
  const cached = readLocalInventoryCache();
  try {
    const res = await fetch("/api/inventory", { cache: "no-store" });
    if (!res.ok) return cached;
    const data = await res.json();
    const serverStock = normalizeStockMap(data.stock);
    const mergedStock = { ...cached.stock, ...serverStock };
    const movements =
      Array.isArray(data.movements) && data.movements.length > 0
        ? data.movements
        : cached.movements;
    const purchaseOrders =
      Array.isArray(data.purchaseOrders) && data.purchaseOrders.length > 0
        ? data.purchaseOrders
        : cached.purchaseOrders;
    const customProducts =
      Array.isArray(data.customProducts) && data.customProducts.length > 0
        ? data.customProducts
        : cached.customProducts;
    const variantOverrides =
      data.variantOverrides && Object.keys(data.variantOverrides).length > 0
        ? { ...cached.variantOverrides, ...data.variantOverrides }
        : cached.variantOverrides;

    const deletedHandles = Array.isArray(data.deletedHandles) ? data.deletedHandles : cached.deletedHandles;
    writeLocalCache(
      mergedStock,
      movements,
      purchaseOrders,
      customProducts,
      variantOverrides,
      deletedHandles
    );
    return {
      stock: mergedStock,
      movements,
      purchaseOrders,
      customProducts,
      variantOverrides,
      deletedHandles,
      extraVariants: data.extraVariants || cached.extraVariants || {},
      deletedVariantIds: Array.isArray(data.deletedVariantIds) ? data.deletedVariantIds : (cached.deletedVariantIds || []),
      shades: Array.isArray(data.shades) ? data.shades : (cached.shades || []),
      packaging: Array.isArray(data.packaging) ? data.packaging : (cached.packaging || []),
      mode: data.mode || "local-json",
    };
  } catch {
    return cached;
  }
}

export function resolveVariantStock(
  stockMap: Record<string, VariantInventory>,
  variant: CatalogVariant
): VariantInventory {
  const byId = stockMap[variant.id];
  if (byId) return normalizeVariantInventory(byId);

  const bySku =
    (variant.cleanSku && stockMap[variant.cleanSku]) ||
    stockMap[variant.scanCode];
  if (bySku) return normalizeVariantInventory(bySku);

  // Fallback for base-lamp SKUs in Raw/Polish (e.g. MZ-FL-86-DRM -> MZ-FL-86)
  const rawSku = (variant.cleanSku || variant.scanCode || "").toUpperCase();
  const baseSku = rawSku.replace(/-(DRM|TPR|DRUM|TAPER)$/i, "");
  if (baseSku && baseSku !== rawSku && stockMap[baseSku]) {
    return normalizeVariantInventory(stockMap[baseSku]);
  }

  return getDefaultVariantInventory(variant);
}

export async function submitInventoryChange(params: {
  variant: CatalogVariant;
  productTitle: string;
  action: "in" | "out" | "transfer";
  stage: StageKey;
  targetStage?: StageKey;
  quantity: number;
  reason: string;
  note?: string;
}): Promise<{
  ok: boolean;
  error?: string;
  balance?: VariantInventory;
  movement?: InventoryMovement;
  mode?: InventorySnapshot["mode"];
}> {
  const payload = {
    variantId: params.variant.id,
    productHandle: params.variant.productHandle,
    productTitle: params.productTitle,
    variantLabel: params.variant.label,
    sku: params.variant.scanCode,
    action: params.action,
    stage: params.stage,
    targetStage: params.targetStage,
    quantity: params.quantity,
    reason: params.reason,
    note: params.note,
  };

  try {
    const res = await fetch("/api/inventory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      return { ok: false, error: data.error || "Could not update stock." };
    }

    const normalizedBalance = normalizeVariantInventory(data.balance);
    const cached = readLocalInventoryCache();
    const updatedStock = {
      ...cached.stock,
      [params.variant.id]: normalizedBalance,
    };
    const updatedMovements = [data.movement, ...cached.movements].slice(0, 200);
    writeLocalCache(
      updatedStock,
      updatedMovements,
      cached.purchaseOrders,
      cached.customProducts,
      cached.variantOverrides
    );

    broadcastInventoryUpdate({
      type: "INVENTORY_UPDATED",
      variantId: params.variant.id,
      balance: normalizedBalance,
      movement: data.movement,
      stock: updatedStock,
      movements: updatedMovements,
      purchaseOrders: cached.purchaseOrders,
      customProducts: cached.customProducts,
      variantOverrides: cached.variantOverrides,
      timestamp: Date.now(),
    });

    return {
      ok: true,
      balance: normalizedBalance,
      movement: data.movement,
      mode: data.mode,
    };
  } catch {
    return {
      ok: false,
      error: "Network error — could not reach inventory server.",
    };
  }
}

export async function addCustomProduct(params: {
  title: string;
  finish: string;
  material: string;
  image?: string;
  variants: {
    sku?: string;
    label: string;
    finish?: string;
    image?: string;
  }[];
}): Promise<{
  ok: boolean;
  error?: string;
  product?: CustomProductInput;
  customProducts?: CustomProductInput[];
  variantOverrides?: Record<string, VariantOverride>;
}> {
  try {
    const res = await fetch("/api/inventory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "add_product", ...params }),
    });
    const data = await res.json();
    if (!res.ok) {
      return { ok: false, error: data.error || "Could not add product." };
    }

    const cached = readLocalInventoryCache();
    const nextCustomProducts = Array.isArray(data.customProducts)
      ? data.customProducts
      : [data.product, ...cached.customProducts];
    const nextOverrides = data.variantOverrides || cached.variantOverrides;

    writeLocalCache(
      cached.stock,
      cached.movements,
      cached.purchaseOrders,
      nextCustomProducts,
      nextOverrides
    );
    broadcastInventoryUpdate({
      type: "INVENTORY_UPDATED",
      stock: cached.stock,
      movements: cached.movements,
      purchaseOrders: cached.purchaseOrders,
      customProducts: nextCustomProducts,
      variantOverrides: nextOverrides,
      timestamp: Date.now(),
    });

    return {
      ok: true,
      product: data.product,
      customProducts: nextCustomProducts,
      variantOverrides: nextOverrides,
    };
  } catch {
    return { ok: false, error: "Network error — could not add product." };
  }
}

export async function updateVariantSku(params: {
  variantId: string;
  sku: string;
  label?: string;
  finish?: string;
}): Promise<{
  ok: boolean;
  error?: string;
  customProducts?: CustomProductInput[];
  variantOverrides?: Record<string, VariantOverride>;
}> {
  try {
    const res = await fetch("/api/inventory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "update_variant_sku", ...params }),
    });
    const data = await res.json();
    if (!res.ok) {
      return { ok: false, error: data.error || "Could not update SKU." };
    }

    const cached = readLocalInventoryCache();
    const nextCustomProducts = Array.isArray(data.customProducts)
      ? data.customProducts
      : cached.customProducts;
    const nextOverrides = data.variantOverrides || {
      ...cached.variantOverrides,
      [params.variantId]: data.override,
    };

    writeLocalCache(
      cached.stock,
      cached.movements,
      cached.purchaseOrders,
      nextCustomProducts,
      nextOverrides
    );
    broadcastInventoryUpdate({
      type: "INVENTORY_UPDATED",
      variantId: params.variantId,
      stock: cached.stock,
      movements: cached.movements,
      purchaseOrders: cached.purchaseOrders,
      customProducts: nextCustomProducts,
      variantOverrides: nextOverrides,
      timestamp: Date.now(),
    });

    return {
      ok: true,
      customProducts: nextCustomProducts,
      variantOverrides: nextOverrides,
    };
  } catch {
    return { ok: false, error: "Network error — could not update SKU." };
  }
}

export async function createPurchaseOrders(params: {
  poNumber?: string;
  sellerName: string;
  orderType: POOrderType;
  orderDate: string;
  deliveryDate?: string;
  initialStatus: "Incoming (Pending)" | "Received" | "Partial Fulfilled";
  receivedDate?: string;
  note?: string;
  items: {
    category: POCategory;
    productHandle: string;
    itemName: string;
    variantId: string;
    variantLabel: string;
    sku: string;
    orderedQty: number;
    receivedQty: number;
    customSize?: string;
  }[];
}): Promise<{
  ok: boolean;
  error?: string;
  stock?: Record<string, VariantInventory>;
  movements?: InventoryMovement[];
  purchaseOrders?: PurchaseOrder[];
}> {
  try {
    const res = await fetch("/api/inventory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "create_po", ...params }),
    });
    const data = await res.json();
    if (!res.ok) {
      return { ok: false, error: data.error || "Could not create PO." };
    }

    const cached = readLocalInventoryCache();
    const nextStock = data.stock
      ? normalizeStockMap(data.stock)
      : cached.stock;
    const nextMovements = Array.isArray(data.movements)
      ? data.movements
      : cached.movements;
    const nextPOs = [
      ...(data.purchaseOrders || []),
      ...cached.purchaseOrders,
    ].slice(0, 300);

    writeLocalCache(
      nextStock,
      nextMovements,
      nextPOs,
      cached.customProducts,
      cached.variantOverrides
    );
    broadcastInventoryUpdate({
      type: "INVENTORY_UPDATED",
      variantId: params.items[0]?.variantId,
      stock: nextStock,
      movements: nextMovements,
      purchaseOrders: nextPOs,
      customProducts: cached.customProducts,
      variantOverrides: cached.variantOverrides,
      timestamp: Date.now(),
    });

    return {
      ok: true,
      stock: nextStock,
      movements: nextMovements,
      purchaseOrders: nextPOs,
    };
  } catch {
    return {
      ok: false,
      error: "Network error — could not create PO.",
    };
  }
}

export async function receivePurchaseOrder(params: {
  poId: string;
  receiveQty?: number;
  receivedDate?: string;
}): Promise<{
  ok: boolean;
  error?: string;
  stock?: Record<string, VariantInventory>;
  movements?: InventoryMovement[];
  purchaseOrders?: PurchaseOrder[];
}> {
  try {
    const res = await fetch("/api/inventory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "receive_po", ...params }),
    });
    const data = await res.json();
    if (!res.ok) {
      return { ok: false, error: data.error || "Could not mark PO received." };
    }

    const cached = readLocalInventoryCache();
    const nextStock = data.stock
      ? normalizeStockMap(data.stock)
      : cached.stock;
    const nextMovements = Array.isArray(data.movements)
      ? data.movements
      : cached.movements;
    const nextPOs = Array.isArray(data.purchaseOrders)
      ? data.purchaseOrders
      : cached.purchaseOrders;

    writeLocalCache(
      nextStock,
      nextMovements,
      nextPOs,
      cached.customProducts,
      cached.variantOverrides
    );
    broadcastInventoryUpdate({
      type: "INVENTORY_UPDATED",
      variantId: data.variantId,
      balance: data.balance,
      movement: data.movement,
      stock: nextStock,
      movements: nextMovements,
      purchaseOrders: nextPOs,
      customProducts: cached.customProducts,
      variantOverrides: cached.variantOverrides,
      timestamp: Date.now(),
    });

    return {
      ok: true,
      stock: nextStock,
      movements: nextMovements,
      purchaseOrders: nextPOs,
    };
  } catch {
    return {
      ok: false,
      error: "Network error — could not update PO.",
    };
  }
}

export async function deletePurchaseOrder(poId: string): Promise<{
  ok: boolean;
  purchaseOrders?: PurchaseOrder[];
}> {
  try {
    const res = await fetch("/api/inventory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "delete_po", poId }),
    });
    const data = await res.json();
    const cached = readLocalInventoryCache();
    const nextPOs = Array.isArray(data.purchaseOrders)
      ? data.purchaseOrders
      : cached.purchaseOrders.filter((p) => p.id !== poId);

    writeLocalCache(
      cached.stock,
      cached.movements,
      nextPOs,
      cached.customProducts,
      cached.variantOverrides
    );
    broadcastInventoryUpdate({
      type: "INVENTORY_UPDATED",
      stock: cached.stock,
      movements: cached.movements,
      purchaseOrders: nextPOs,
      customProducts: cached.customProducts,
      variantOverrides: cached.variantOverrides,
      timestamp: Date.now(),
    });

    return { ok: true, purchaseOrders: nextPOs };
  } catch {
    return { ok: false };
  }
}


export async function deleteVariantStock(params: {
  variant: CatalogVariant;
  productTitle: string;
}): Promise<{
  ok: boolean;
  error?: string;
  stock?: Record<string, VariantInventory>;
  movements?: InventoryMovement[];
}> {
  try {
    const res = await fetch("/api/inventory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "delete_stock",
        variantId: params.variant.id,
        productHandle: params.variant.productHandle,
        productTitle: params.productTitle,
        variantLabel: params.variant.label,
        sku: params.variant.scanCode,
      }),
    });
    const data = await res.json();
    if (!res.ok) return { ok: false, error: data.error || "Could not delete stock." };

    const cached = readLocalInventoryCache();
    const nextStock = data.stock ? normalizeStockMap(data.stock) : { ...cached.stock, [params.variant.id]: data.balance };
    const nextMovements = Array.isArray(data.movements) ? data.movements : [data.movement, ...cached.movements];

    writeLocalCache(nextStock, nextMovements, cached.purchaseOrders, cached.customProducts, cached.variantOverrides, cached.deletedHandles);
    broadcastInventoryUpdate({
      type: "INVENTORY_UPDATED",
      variantId: params.variant.id,
      balance: data.balance,
      movement: data.movement,
      stock: nextStock,
      movements: nextMovements,
      purchaseOrders: cached.purchaseOrders,
      customProducts: cached.customProducts,
      variantOverrides: cached.variantOverrides,
      deletedHandles: cached.deletedHandles,
      timestamp: Date.now(),
    });
    return { ok: true, stock: nextStock, movements: nextMovements };
  } catch {
    return { ok: false, error: "Network error — could not delete stock." };
  }
}

export async function deleteProduct(handle: string): Promise<{
  ok: boolean;
  error?: string;
  customProducts?: CustomProductInput[];
  deletedHandles?: string[];
}> {
  try {
    const res = await fetch("/api/inventory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "delete_product", handle }),
    });
    const data = await res.json();
    if (!res.ok) return { ok: false, error: data.error || "Could not delete product." };

    const cached = readLocalInventoryCache();
    const nextCustom = Array.isArray(data.customProducts)
      ? data.customProducts
      : cached.customProducts.filter((p) => p.handle !== handle);
    const nextDeleted = Array.isArray(data.deletedHandles)
      ? data.deletedHandles
      : Array.from(new Set([...cached.deletedHandles, handle]));

    writeLocalCache(cached.stock, cached.movements, cached.purchaseOrders, nextCustom, cached.variantOverrides, nextDeleted);
    broadcastInventoryUpdate({
      type: "INVENTORY_UPDATED",
      stock: cached.stock,
      movements: cached.movements,
      purchaseOrders: cached.purchaseOrders,
      customProducts: nextCustom,
      variantOverrides: cached.variantOverrides,
      deletedHandles: nextDeleted,
      timestamp: Date.now(),
    });
    return { ok: true, customProducts: nextCustom, deletedHandles: nextDeleted };
  } catch {
    return { ok: false, error: "Network error — could not delete product." };
  }
}


export async function addVariantToProduct(params: {
  productHandle: string;
  label: string;
  sku?: string;
  finish?: string;
  image?: string;
}): Promise<{
  ok: boolean;
  error?: string;
  extraVariants?: Record<string, { id: string; productHandle: string; sku: string | null; label: string; finish?: string; image?: string | null }[]>;
  deletedVariantIds?: string[];
}> {
  try {
    const res = await fetch("/api/inventory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "add_variant", ...params }),
    });
    const data = await res.json();
    if (!res.ok) return { ok: false, error: data.error || "Could not add variant." };
    try {
      localStorage.setItem(EXTRA_VARIANTS_CACHE_KEY, JSON.stringify(data.extraVariants || {}));
    } catch {}
    return {
      ok: true,
      extraVariants: data.extraVariants || {},
      deletedVariantIds: data.deletedVariantIds || [],
    };
  } catch {
    return { ok: false, error: "Network error — could not add variant." };
  }
}

export async function deleteVariantFromProduct(params: {
  variantId: string;
  productHandle: string;
}): Promise<{
  ok: boolean;
  error?: string;
  extraVariants?: Record<string, { id: string; productHandle: string; sku: string | null; label: string; finish?: string; image?: string | null }[]>;
  deletedVariantIds?: string[];
}> {
  try {
    const res = await fetch("/api/inventory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "delete_variant", ...params }),
    });
    const data = await res.json();
    if (!res.ok) return { ok: false, error: data.error || "Could not delete variant." };
    try {
      localStorage.setItem(EXTRA_VARIANTS_CACHE_KEY, JSON.stringify(data.extraVariants || {}));
      localStorage.setItem(DELETED_VARIANTS_CACHE_KEY, JSON.stringify(data.deletedVariantIds || []));
    } catch {}
    return {
      ok: true,
      extraVariants: data.extraVariants || {},
      deletedVariantIds: data.deletedVariantIds || [],
    };
  } catch {
    return { ok: false, error: "Network error — could not delete variant." };
  }
}


export async function saveSupplyItem(item: SupplyItem): Promise<{
  ok: boolean;
  error?: string;
  shades?: SupplyItem[];
  packaging?: SupplyItem[];
}> {
  try {
    const res = await fetch("/api/inventory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "upsert_supply", item }),
    });
    const data = await res.json();
    if (!res.ok) return { ok: false, error: data.error || "Could not save item." };
    try {
      if (Array.isArray(data.shades)) localStorage.setItem(SHADES_CACHE_KEY, JSON.stringify(data.shades));
      if (Array.isArray(data.packaging)) localStorage.setItem(PACKAGING_CACHE_KEY, JSON.stringify(data.packaging));
    } catch {}
    return { ok: true, shades: data.shades, packaging: data.packaging };
  } catch {
    return { ok: false, error: "Network error — could not save item." };
  }
}

export async function deleteSupplyItem(item: SupplyItem): Promise<{
  ok: boolean;
  error?: string;
  shades?: SupplyItem[];
  packaging?: SupplyItem[];
}> {
  try {
    const res = await fetch("/api/inventory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "delete_supply",
        itemKind: item.kind,
        sku: item.sku,
        name: item.name,
      }),
    });
    const data = await res.json();
    if (!res.ok) return { ok: false, error: data.error || "Could not delete item." };
    try {
      if (Array.isArray(data.shades)) localStorage.setItem(SHADES_CACHE_KEY, JSON.stringify(data.shades));
      if (Array.isArray(data.packaging)) localStorage.setItem(PACKAGING_CACHE_KEY, JSON.stringify(data.packaging));
    } catch {}
    return { ok: true, shades: data.shades, packaging: data.packaging };
  } catch {
    return { ok: false, error: "Network error — could not delete item." };
  }
}


export async function updatePurchaseOrder(params: {
  poId: string;
  poNumber: string;
  orderDate: string;
  deliveryDate?: string;
  receivedDate?: string;
  category: POCategory;
  itemName: string;
  variantLabel: string;
  customSize?: string;
  sku: string;
  sellerName: string;
  orderType: POOrderType;
  orderedQty: number;
  receivedQty: number;
  status: "Pending" | "Partial Fulfilled" | "Received";
  note?: string;
}): Promise<{
  ok: boolean;
  error?: string;
  purchaseOrders?: PurchaseOrder[];
}> {
  try {
    const res = await fetch("/api/inventory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "edit_po", ...params }),
    });
    const data = await res.json();
    if (!res.ok) {
      return { ok: false, error: data.error || "Could not update PO." };
    }
    const cached = readLocalInventoryCache();
    const nextPOs = Array.isArray(data.purchaseOrders)
      ? data.purchaseOrders
      : cached.purchaseOrders.map((p) => (p.id === params.poId ? { ...p, ...data.po } : p));
    writeLocalCache(
      cached.stock,
      cached.movements,
      nextPOs,
      cached.customProducts,
      cached.variantOverrides,
      cached.deletedHandles
    );
    broadcastInventoryUpdate({
      type: "INVENTORY_UPDATED",
      stock: cached.stock,
      movements: cached.movements,
      purchaseOrders: nextPOs,
      customProducts: cached.customProducts,
      variantOverrides: cached.variantOverrides,
      deletedHandles: cached.deletedHandles,
      timestamp: Date.now(),
    });
    return { ok: true, purchaseOrders: nextPOs };
  } catch {
    return { ok: false, error: "Network error — could not update PO." };
  }
}
export function computeSetInventory(
  product: { variants: CatalogVariant[] },
  setVariant: CatalogVariant,
  stockMap: Record<string, VariantInventory>
): VariantInventory {
  const isSet =
    /\bSET\b/i.test(setVariant.scanCode) ||
    /\bset\s+of\b/i.test(setVariant.label);
  if (!isSet) return resolveVariantStock(stockMap, setVariant);

  const components = product.variants.filter(
    (v) =>
      v.id !== setVariant.id &&
      !/\bSET\b/i.test(v.scanCode) &&
      !/\bset\s+of\b/i.test(v.label)
  );
  if (components.length < 2) return resolveVariantStock(stockMap, setVariant);

  const stocks = components.map((v) => resolveVariantStock(stockMap, v));
  return {
    raw: Math.min(...stocks.map((s) => s.raw)),
    polish: Math.min(...stocks.map((s) => s.polish)),
    rfd: Math.min(...stocks.map((s) => s.rfd)),
    reject: Math.min(...stocks.map((s) => s.reject)),
    rto: Math.min(...stocks.map((s) => s.rto)),
  };
}

export function resolveVariantDimensions(
  dimensionsMap: Record<string, string> | undefined,
  variant: CatalogVariant
): string {
  if (!dimensionsMap) return "";
  const exact =
    (variant.cleanSku && dimensionsMap[variant.cleanSku]) ||
    dimensionsMap[variant.scanCode];
  if (exact) return exact;

  const rawSku = (variant.cleanSku || variant.scanCode || "").toUpperCase();
  const baseSku = rawSku.replace(/-(DRM|TPR|DRUM|TAPER)$/i, "");
  return (baseSku && dimensionsMap[baseSku]) || "";
}