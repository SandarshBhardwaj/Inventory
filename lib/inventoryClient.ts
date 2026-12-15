"use client";

import type {
  CatalogVariant,
  InventoryMovement,
  StageKey,
  VariantInventory,
} from "./catalog";
import { getDefaultVariantInventory } from "./catalog";

const STOCK_CACHE_KEY = "mazia-inventory-stages-v2";
const MOVEMENTS_CACHE_KEY = "mazia-inventory-movements-v2";

export type InventorySnapshot = {
  stock: Record<string, VariantInventory>;
  movements: InventoryMovement[];
  mode: "google-sheets" | "local-json" | "memory" | "local-cache";
};

function readLocalCache(): InventorySnapshot {
  try {
    const stock = JSON.parse(localStorage.getItem(STOCK_CACHE_KEY) || "{}");
    const movements = JSON.parse(localStorage.getItem(MOVEMENTS_CACHE_KEY) || "[]");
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

export async function fetchInventorySnapshot(): Promise<InventorySnapshot> {
  const cached = readLocalCache();
  try {
    const res = await fetch("/api/inventory", { cache: "no-store" });
    if (!res.ok) return cached;
    const data = (await res.json()) as InventorySnapshot;
    const mergedStock = { ...cached.stock, ...(data.stock || {}) };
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
  return stockMap[variant.id] || getDefaultVariantInventory(variant);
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
    fallbackInitialPolish: params.variant.initialStock,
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

    const cached = readLocalCache();
    const updatedStock = {
      ...cached.stock,
      [params.variant.id]: data.balance,
    };
    const updatedMovements = [data.movement, ...cached.movements].slice(0, 200);
    writeLocalCache(updatedStock, updatedMovements);

    return {
      ok: true,
      balance: data.balance,
      movement: data.movement,
      mode: data.mode,
    };
  } catch {
    return { ok: false, error: "Network error — could not reach inventory server." };
  }
}
