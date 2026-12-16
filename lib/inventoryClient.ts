"use client";

import type {
  CatalogVariant,
  InventoryMovement,
  StageKey,
  VariantInventory,
} from "./catalog";
import {
  getDefaultVariantInventory,
  normalizeVariantInventory,
} from "./catalog";

export const STOCK_CACHE_KEY = "mazia-inventory-stages-v4";
export const MOVEMENTS_CACHE_KEY = "mazia-inventory-movements-v4";
export const INVENTORY_CHANNEL_NAME = "mazia-inventory-live-sync";

export type InventorySnapshot = {
  stock: Record<string, VariantInventory>;
  movements: InventoryMovement[];
  mode: "google-sheets" | "local-json" | "memory" | "local-cache";
};

export type LiveSyncMessage = {
  type: "INVENTORY_UPDATED";
  variantId: string;
  balance: VariantInventory;
  movement: InventoryMovement;
  stock: Record<string, VariantInventory>;
  movements: InventoryMovement[];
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
    return { stock, movements, mode: "local-cache" };
  } catch {
    return { stock: {}, movements: [], mode: "local-cache" };
  }
}

function writeLocalCache(
  stock: Record<string, VariantInventory>,
  movements: InventoryMovement[]
) {
  try {
    localStorage.setItem(STOCK_CACHE_KEY, JSON.stringify(stock));
    localStorage.setItem(
      MOVEMENTS_CACHE_KEY,
      JSON.stringify(movements.slice(0, 200))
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
    writeLocalCache(mergedStock, movements);
    return { stock: mergedStock, movements, mode: data.mode || "local-json" };
  } catch {
    return cached;
  }
}

export function resolveVariantStock(
  stockMap: Record<string, VariantInventory>,
  variant: CatalogVariant
): VariantInventory {
  return stockMap[variant.id]
    ? normalizeVariantInventory(stockMap[variant.id])
    : getDefaultVariantInventory(variant);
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
    writeLocalCache(updatedStock, updatedMovements);

    broadcastInventoryUpdate({
      type: "INVENTORY_UPDATED",
      variantId: params.variant.id,
      balance: normalizedBalance,
      movement: data.movement,
      stock: updatedStock,
      movements: updatedMovements,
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
