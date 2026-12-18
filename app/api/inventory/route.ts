import { NextResponse } from "next/server";
import { promises as fs } from "fs";
import path from "path";
import {
  ALL_STAGES,
  buildMergedCatalog,
  cleanSkuValue,
  normalizeVariantInventory,
  type CustomProductInput,
  type InventoryMovement,
  type POCategory,
  type POOrderType,
  type POStatus,
  type PurchaseOrder,
  type StageKey,
  type VariantInventory,
  type VariantOverride,
} from "../../../lib/catalog";

export const dynamic = "force-dynamic";

type InventoryStore = {
  stock: Record<string, VariantInventory>;
  movements: InventoryMovement[];
  purchaseOrders: PurchaseOrder[];
  customProducts: CustomProductInput[];
  variantOverrides: Record<string, VariantOverride>;
  deletedHandles: string[];
  extraVariants: Record<string, { id: string; productHandle: string; sku: string | null; label: string; finish?: string; image?: string | null }[]>;
  deletedVariantIds: string[];
  shades: Record<string, unknown>[];
  packaging: Record<string, unknown>[];
};

const STORE_PATH = path.join(process.cwd(), "data", "inventory-store.json");
const SHEETS_WEBHOOK = process.env.GOOGLE_SHEETS_WEBHOOK_URL?.trim() || "";

let memoryStore: InventoryStore = {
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
};

const ALLOWED_TRANSITIONS: Record<StageKey, StageKey[]> = {
  raw: ["polish", "reject"],
  polish: ["rfd", "raw", "reject"],
  rfd: ["polish", "reject"],
  reject: ["raw", "polish"],
  rto: ["rfd", "polish", "reject"],
};

async function readStore(): Promise<{
  store: InventoryStore;
  mode: "google-sheets" | "local-json" | "memory";
}> {
  if (SHEETS_WEBHOOK) {
    try {
      const res = await fetch(`${SHEETS_WEBHOOK}?action=get`, {
        cache: "no-store",
      });
      if (res.ok) {
        const data = (await res.json()) as Partial<InventoryStore>;
        const normalizedStock: Record<string, VariantInventory> = {};
        for (const [k, v] of Object.entries(data.stock || {})) {
          normalizedStock[k] = normalizeVariantInventory(v);
        }
        const store: InventoryStore = {
          stock: normalizedStock,
          movements: Array.isArray(data.movements) ? data.movements : [],
          purchaseOrders: Array.isArray(data.purchaseOrders)
            ? data.purchaseOrders
            : memoryStore.purchaseOrders,
          customProducts: Array.isArray(data.customProducts)
            ? data.customProducts
            : memoryStore.customProducts,
          variantOverrides:
            data.variantOverrides && typeof data.variantOverrides === "object"
              ? data.variantOverrides
              : memoryStore.variantOverrides,
          deletedHandles: Array.isArray(data.deletedHandles)
            ? data.deletedHandles
            : memoryStore.deletedHandles,
          extraVariants: data.extraVariants && typeof data.extraVariants === "object"
            ? data.extraVariants
            : memoryStore.extraVariants,
          deletedVariantIds: Array.isArray(data.deletedVariantIds)
            ? data.deletedVariantIds
            : memoryStore.deletedVariantIds,
          shades: Array.isArray(data.shades) ? data.shades : memoryStore.shades,
          packaging: Array.isArray(data.packaging) ? data.packaging : memoryStore.packaging,
        };
        memoryStore = store;
        return { store, mode: "google-sheets" };
      }
    } catch (err) {
      console.error("Google Sheets GET failed, falling back:", err);
    }
  }

  try {
    const raw = await fs.readFile(STORE_PATH, "utf8");
    const parsed = JSON.parse(raw) as Partial<InventoryStore>;
    const normalizedStock: Record<string, VariantInventory> = {};
    for (const [k, v] of Object.entries(parsed.stock || {})) {
      normalizedStock[k] = normalizeVariantInventory(v);
    }
    const store: InventoryStore = {
      stock: normalizedStock,
      movements: Array.isArray(parsed.movements) ? parsed.movements : [],
      purchaseOrders: Array.isArray(parsed.purchaseOrders)
        ? parsed.purchaseOrders
        : [],
      customProducts: Array.isArray(parsed.customProducts)
        ? parsed.customProducts
        : [],
      variantOverrides:
        parsed.variantOverrides && typeof parsed.variantOverrides === "object"
          ? parsed.variantOverrides
          : {},
      deletedHandles: Array.isArray(parsed.deletedHandles)
        ? parsed.deletedHandles
        : [],
      extraVariants: parsed.extraVariants && typeof parsed.extraVariants === "object"
        ? parsed.extraVariants
        : {},
      deletedVariantIds: Array.isArray(parsed.deletedVariantIds)
        ? parsed.deletedVariantIds
        : [],
      shades: Array.isArray(parsed.shades) ? parsed.shades : [],
      packaging: Array.isArray(parsed.packaging) ? parsed.packaging : [],
    };
    memoryStore = store;
    return { store, mode: "local-json" };
  } catch {
    return { store: memoryStore, mode: "local-json" };
  }
}

async function writeStore(
  store: InventoryStore,
  extraWebhookPayload?: Record<string, unknown>
): Promise<"google-sheets" | "local-json" | "memory"> {
  memoryStore = store;

  if (SHEETS_WEBHOOK && extraWebhookPayload) {
    try {
      const res = await fetch(SHEETS_WEBHOOK, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(extraWebhookPayload),
      });
      if (res.ok) return "google-sheets";
    } catch (err) {
      console.error("Google Sheets POST failed:", err);
    }
  }

  try {
    await fs.mkdir(path.dirname(STORE_PATH), { recursive: true });
    await fs.writeFile(STORE_PATH, JSON.stringify(store, null, 2), "utf8");
    return "local-json";
  } catch {
    return "memory";
  }
}

export async function GET() {
  const { store, mode } = await readStore();
  return NextResponse.json({
    stock: store.stock,
    movements: store.movements.slice(0, 200),
    purchaseOrders: store.purchaseOrders.slice(0, 300),
    customProducts: store.customProducts,
    variantOverrides: store.variantOverrides,
    deletedHandles: store.deletedHandles,
    extraVariants: store.extraVariants,
    deletedVariantIds: store.deletedVariantIds,
    shades: store.shades,
    packaging: store.packaging,
    mode,
  });
}

type POItemInput = {
  category: POCategory;
  productHandle: string;
  itemName: string;
  variantId: string;
  variantLabel: string;
  sku: string;
  orderedQty: number;
  receivedQty: number;
  customSize?: string;
};

function slugifyHandle(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "product"
  );
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { store } = await readStore();
    const now = new Date().toISOString();
    const todayIso = now.slice(0, 10);




    // -------------------------------------------------------------------------
    // BRANCH: Upsert / Delete Shade or Packaging Supply Item
    // -------------------------------------------------------------------------
    if (body.kind === "upsert_supply" && body.item) {
      const item = body.item;
      const listKey = item.kind === "packaging" ? "packaging" : "shades";
      const currentList = Array.isArray(store[listKey]) ? [...store[listKey]] : [];
      const idx = currentList.findIndex(
        (x: Record<string, unknown>) =>
          String(x.id) === String(item.id) ||
          (item.sku && String(x.sku || "").toLowerCase() === String(item.sku).toLowerCase())
      );
      if (idx >= 0) currentList[idx] = item;
      else currentList.push(item);
      store[listKey] = currentList;

      const mode = await writeStore(store, {
        action: "upsert_supply",
        item,
      });

      return NextResponse.json({
        ok: true,
        shades: store.shades,
        packaging: store.packaging,
        mode,
      });
    }

    if (body.kind === "delete_supply") {
      const kind = body.itemKind === "packaging" ? "packaging" : "shades";
      const targetSku = String(body.sku || "").toLowerCase();
      const targetName = String(body.name || "").toLowerCase();
      const currentList = Array.isArray(store[kind]) ? [...store[kind]] : [];
      store[kind] = currentList.filter((x: Record<string, unknown>) => {
        if (targetSku && String(x.sku || "").toLowerCase() === targetSku) return false;
        if (!targetSku && targetName && String(x.name || "").toLowerCase() === targetName) return false;
        return true;
      });

      const mode = await writeStore(store, {
        action: "delete_supply",
        kind: body.itemKind === "packaging" ? "packaging" : "shade",
        sku: body.sku || "",
        name: body.name || "",
      });

      return NextResponse.json({
        ok: true,
        shades: store.shades,
        packaging: store.packaging,
        mode,
      });
    }

    // -------------------------------------------------------------------------
    // BRANCH: Add Variant to an Existing Product
    // -------------------------------------------------------------------------
    if (body.kind === "add_variant") {
      const productHandle = String(body.productHandle || "").trim();
      const label = String(body.label || "").trim();
      const cleanedSku = cleanSkuValue(body.sku);
      const finish = String(body.finish || "").trim() || undefined;
      const image = String(body.image || "").trim() || null;

      if (!productHandle || !label) {
        return NextResponse.json(
          { error: "Product handle and variant label are required." },
          { status: 400 }
        );
      }

      const newVariant = {
        id: `${productHandle}::extra_${Date.now().toString(36)}`,
        productHandle,
        sku: cleanedSku,
        label,
        finish,
        image,
      };

      const existing = store.extraVariants[productHandle] || [];
      store.extraVariants[productHandle] = [...existing, newVariant];

      const mode = await writeStore(store, {
        action: "add_variant",
        variant: newVariant,
      });

      return NextResponse.json({
        ok: true,
        variant: newVariant,
        extraVariants: store.extraVariants,
        deletedVariantIds: store.deletedVariantIds,
        mode,
      });
    }

    // -------------------------------------------------------------------------
    // BRANCH: Delete Variant from an Existing Product
    // -------------------------------------------------------------------------
    if (body.kind === "delete_variant") {
      const variantId = String(body.variantId || "").trim();
      const productHandle = String(body.productHandle || "").trim();
      if (!variantId) {
        return NextResponse.json({ error: "Variant ID is required." }, { status: 400 });
      }

      if (productHandle && store.extraVariants[productHandle]) {
        store.extraVariants[productHandle] = store.extraVariants[productHandle].filter(
          (v) => v.id !== variantId
        );
      }
      if (!store.deletedVariantIds.includes(variantId)) {
        store.deletedVariantIds = [...store.deletedVariantIds, variantId];
      }

      const mode = await writeStore(store, {
        action: "delete_variant",
        variantId,
        productHandle,
      });

      return NextResponse.json({
        ok: true,
        variantId,
        extraVariants: store.extraVariants,
        deletedVariantIds: store.deletedVariantIds,
        mode,
      });
    }

    // -------------------------------------------------------------------------
    // BRANCH: Delete / Reset Stock for a Variant (zeros all 5 stages + logs audit)
    // -------------------------------------------------------------------------
    if (body.kind === "delete_stock") {
      const variantId = String(body.variantId || "").trim();
      if (!variantId) {
        return NextResponse.json({ error: "Variant ID is required." }, { status: 400 });
      }
      const prev = normalizeVariantInventory(
        store.stock[variantId] || (body.sku ? store.stock[body.sku] : undefined)
      );
      const cleared: VariantInventory = {
        raw: 0,
        polish: 0,
        rfd: 0,
        reject: 0,
        rto: 0,
        updatedAt: now,
      };
      store.stock[variantId] = cleared;
      if (body.sku && store.stock[body.sku]) {
        store.stock[body.sku] = cleared;
      }

      const totalRemoved = prev.raw + prev.polish + prev.rfd + prev.reject + prev.rto;
      const mv: InventoryMovement = {
        id: `mv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        timestamp: now,
        productHandle: String(body.productHandle || ""),
        productTitle: String(body.productTitle || ""),
        variantId,
        variantLabel: String(body.variantLabel || ""),
        sku: String(body.sku || ""),
        action: "out",
        stage: "rfd",
        quantity: totalRemoved,
        reason: "Stock Deleted / Reset to 0",
        note: body.note ? String(body.note).trim() : "Cleared from Product Studio",
        balanceAfter: cleared,
      };
      store.movements = [mv, ...store.movements].slice(0, 500);

      const mode = await writeStore(store, {
        action: "update",
        movement: mv,
        variantId,
        sku: mv.sku,
        productTitle: mv.productTitle,
        variantLabel: mv.variantLabel,
        balance: cleared,
      });

      return NextResponse.json({
        ok: true,
        variantId,
        balance: cleared,
        movement: mv,
        stock: store.stock,
        movements: store.movements.slice(0, 200),
        mode,
      });
    }

    // -------------------------------------------------------------------------
    // BRANCH: Delete Product (removes custom product or hides catalog product)
    // -------------------------------------------------------------------------
    if (body.kind === "delete_product") {
      const handle = String(body.handle || "").trim();
      if (!handle) {
        return NextResponse.json({ error: "Product handle is required." }, { status: 400 });
      }
      store.customProducts = store.customProducts.filter((p) => p.handle !== handle);
      if (!store.deletedHandles.includes(handle)) {
        store.deletedHandles = [...store.deletedHandles, handle];
      }

      const mode = await writeStore(store, {
        action: "delete_product",
        handle,
      });

      return NextResponse.json({
        ok: true,
        handle,
        customProducts: store.customProducts,
        deletedHandles: store.deletedHandles,
        mode,
      });
    }

    // -------------------------------------------------------------------------
    // BRANCH 1: Add New Product (with 1 or more variants/SKUs)
    // -------------------------------------------------------------------------
    if (body.kind === "add_product") {
      const title = String(body.title || "").trim();
      if (!title) {
        return NextResponse.json(
          { error: "Product name is required." },
          { status: 400 }
        );
      }

      const rawVariants = Array.isArray(body.variants) ? body.variants : [];
      if (rawVariants.length === 0) {
        return NextResponse.json(
          { error: "Add at least one variant." },
          { status: 400 }
        );
      }

      const mergedCatalog = buildMergedCatalog(
        store.customProducts,
        store.variantOverrides
      );

      // Check duplicate SKUs
      const existingSkuSet = new Set<string>();
      for (const p of mergedCatalog) {
        for (const v of p.variants) {
          if (v.cleanSku) existingSkuSet.add(v.cleanSku.toLowerCase());
        }
      }

      const nextIndex = mergedCatalog.length + 1;
      const shortCode = `P${String(nextIndex).padStart(3, "0")}`;
      const handle = `custom-${slugifyHandle(title)}-${Date.now()
        .toString(36)
        .slice(-4)}`;
      const finish = String(body.finish || "").trim() || "Standard Finish";
      const material = String(body.material || "").trim() || "Handcrafted";
      const productImage = String(body.image || "").trim() || null;

      const builtVariants: CustomProductInput["variants"] = [];
      const seenBatchSkus = new Set<string>();

      for (let i = 0; i < rawVariants.length; i++) {
        const rv = rawVariants[i];
        const cleanedSku = cleanSkuValue(rv.sku);
        if (cleanedSku) {
          const lower = cleanedSku.toLowerCase();
          if (existingSkuSet.has(lower) || seenBatchSkus.has(lower)) {
            return NextResponse.json(
              { error: `SKU "${cleanedSku}" is already assigned to another product.` },
              { status: 400 }
            );
          }
          seenBatchSkus.add(lower);
        }

        builtVariants.push({
          id: `${handle}::v${i + 1}`,
          sku: cleanedSku,
          label:
            String(rv.label || "").trim() ||
            (rawVariants.length === 1 ? "Standard" : `Variant ${i + 1}`),
          finish: String(rv.finish || "").trim() || finish,
          image: String(rv.image || "").trim() || productImage,
        });
      }

      const newProduct: CustomProductInput = {
        handle,
        shortCode,
        title,
        vendor: "MÂZIA",
        finish,
        material,
        image: productImage,
        createdAt: now,
        variants: builtVariants,
      };

      store.customProducts = [newProduct, ...store.customProducts];

      const mode = await writeStore(store, {
        action: "add_product",
        customProduct: newProduct,
      });

      return NextResponse.json({
        ok: true,
        product: newProduct,
        customProducts: store.customProducts,
        variantOverrides: store.variantOverrides,
        mode,
      });
    }

    // -------------------------------------------------------------------------
    // BRANCH 2: Add or Change SKU (and optional label/finish) for an Existing Variant
    // -------------------------------------------------------------------------
    if (body.kind === "update_variant_sku") {
      const variantId = String(body.variantId || "").trim();
      if (!variantId) {
        return NextResponse.json(
          { error: "Variant ID is required." },
          { status: 400 }
        );
      }

      const nextSku = cleanSkuValue(body.sku);
      const nextLabel =
        body.label !== undefined ? String(body.label).trim() : undefined;
      const nextFinish =
        body.finish !== undefined ? String(body.finish).trim() : undefined;

      const mergedCatalog = buildMergedCatalog(
        store.customProducts,
        store.variantOverrides
      );

      // Ensure SKU isn't used by a DIFFERENT variant
      if (nextSku) {
        const lower = nextSku.toLowerCase();
        for (const p of mergedCatalog) {
          for (const v of p.variants) {
            if (v.id !== variantId && v.cleanSku?.toLowerCase() === lower) {
              return NextResponse.json(
                {
                  error: `SKU "${nextSku}" is already used by ${p.title} (${v.label}).`,
                },
                { status: 400 }
              );
            }
          }
        }
      }

      const existingOverride = store.variantOverrides[variantId] || {};
      const updatedOverride: VariantOverride = {
        ...existingOverride,
        sku: nextSku || "",
        ...(nextLabel !== undefined && nextLabel.length > 0
          ? { label: nextLabel }
          : {}),
        ...(nextFinish !== undefined && nextFinish.length > 0
          ? { finish: nextFinish }
          : {}),
      };

      store.variantOverrides[variantId] = updatedOverride;

      // Also update inside customProducts if it belongs to a custom product
      for (const cp of store.customProducts) {
        const vMatch = cp.variants.find((v) => v.id === variantId);
        if (vMatch) {
          vMatch.sku = nextSku;
          if (nextLabel) vMatch.label = nextLabel;
          if (nextFinish) vMatch.finish = nextFinish;
        }
      }

      const mode = await writeStore(store, {
        action: "update_variant_sku",
        variantId,
        override: updatedOverride,
      });

      return NextResponse.json({
        ok: true,
        variantId,
        override: updatedOverride,
        customProducts: store.customProducts,
        variantOverrides: store.variantOverrides,
        mode,
      });
    }

    // -------------------------------------------------------------------------
    // BRANCH 3: Create Incoming PO (single item or multi-item batch)
    // -------------------------------------------------------------------------
    if (body.kind === "create_po") {
      const items: POItemInput[] = Array.isArray(body.items) ? body.items : [];
      if (items.length === 0) {
        return NextResponse.json(
          { error: "Add at least one item to the PO." },
          { status: 400 }
        );
      }

      const sellerName =
        String(body.sellerName || "").trim() || "Workshop / Vendor";
      const orderType = (body.orderType || "Bulk Restock") as POOrderType;
      const orderDate = String(body.orderDate || todayIso).trim();
      const deliveryDate = String(body.deliveryDate || "").trim() || undefined;
      const initialStatus = (body.initialStatus ||
        "Incoming (Pending)") as string;
      const receivedDateInput = String(body.receivedDate || todayIso).trim();
      const note = String(body.note || "").trim();

      const nextSeq = store.purchaseOrders.length + 101;
      const basePoNumber =
        String(body.poNumber || "").trim() || `PO-${nextSeq}`;

      const createdPOs: PurchaseOrder[] = [];
      const createdMovements: InventoryMovement[] = [];

      for (const item of items) {
        const orderedQty = Math.max(1, Math.floor(Number(item.orderedQty) || 0));
        let recQty = 0;
        let status: POStatus = "Pending";
        let recDate: string | undefined = undefined;

        if (initialStatus === "Received") {
          recQty = orderedQty;
          status = "Received";
          recDate = receivedDateInput || todayIso;
        } else if (initialStatus === "Partial Fulfilled") {
          recQty = Math.min(
            orderedQty,
            Math.max(1, Math.floor(Number(item.receivedQty) || 1))
          );
          status = recQty >= orderedQty ? "Received" : "Partial Fulfilled";
          recDate = receivedDateInput || todayIso;
        }

        const po: PurchaseOrder = {
          id: `po_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          poNumber: basePoNumber,
          orderDate,
          deliveryDate,
          receivedDate: recDate,
          customSize: String(item.customSize || "").trim() || undefined,
          category: item.category || "Product",
          productHandle: item.productHandle,
          itemName: item.itemName,
          variantId: item.variantId,
          variantLabel: item.variantLabel,
          sku: item.sku,
          sellerName,
          orderType,
          orderedQty,
          receivedQty: recQty,
          status,
          note: note || undefined,
          createdAt: now,
          updatedAt: now,
        };

        createdPOs.push(po);

        if (recQty > 0 && item.variantId) {
          const current = normalizeVariantInventory(store.stock[item.variantId]);
          const nextBal: VariantInventory = {
            ...current,
            raw: current.raw + recQty,
            updatedAt: now,
          };
          store.stock[item.variantId] = nextBal;

          const mv: InventoryMovement = {
            id: `mv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            timestamp: now,
            productHandle: item.productHandle,
            productTitle: item.itemName,
            variantId: item.variantId,
            variantLabel: item.variantLabel,
            sku: item.sku,
            action: "in",
            stage: "raw",
            quantity: recQty,
            reason: `PO Inward (${basePoNumber})`,
            note: `Vendor: ${sellerName}${note ? ` · ${note}` : ""}`,
            balanceAfter: nextBal,
          };
          createdMovements.push(mv);
        }
      }

      store.purchaseOrders = [...createdPOs, ...store.purchaseOrders].slice(
        0,
        500
      );
      if (createdMovements.length > 0) {
        store.movements = [...createdMovements, ...store.movements].slice(
          0,
          500
        );
      }

      const mode = await writeStore(store, {
        action: "create_po",
        purchaseOrders: createdPOs,
        movements: createdMovements,
      });

      return NextResponse.json({
        ok: true,
        purchaseOrders: createdPOs,
        stock: store.stock,
        movements: store.movements.slice(0, 200),
        mode,
      });
    }

    // -------------------------------------------------------------------------
    // BRANCH 4: Receive existing Incoming PO -> adds to RAW
    // -------------------------------------------------------------------------
    if (body.kind === "receive_po") {
      const poId = String(body.poId || "");
      const idx = store.purchaseOrders.findIndex((p) => p.id === poId);
      if (idx === -1) {
        return NextResponse.json({ error: "PO not found." }, { status: 404 });
      }

      const po = store.purchaseOrders[idx];
      const remaining = Math.max(0, po.orderedQty - po.receivedQty);
      if (remaining <= 0) {
        return NextResponse.json(
          { error: "This PO is already fully received." },
          { status: 400 }
        );
      }

      const addQty =
        body.receiveQty !== undefined
          ? Math.min(remaining, Math.max(1, Math.floor(Number(body.receiveQty))))
          : remaining;

      const updatedReceived = po.receivedQty + addQty;
      const newStatus: POStatus =
        updatedReceived >= po.orderedQty ? "Received" : "Partial Fulfilled";
      const recDate = String(body.receivedDate || todayIso).trim();

      const updatedPO: PurchaseOrder = {
        ...po,
        receivedQty: updatedReceived,
        status: newStatus,
        receivedDate: recDate,
        updatedAt: now,
      };
      store.purchaseOrders[idx] = updatedPO;

      let updatedBalance: VariantInventory | undefined;
      let mv: InventoryMovement | undefined;

      if (po.variantId) {
        const current = normalizeVariantInventory(store.stock[po.variantId]);
        updatedBalance = {
          ...current,
          raw: current.raw + addQty,
          updatedAt: now,
        };
        store.stock[po.variantId] = updatedBalance;

        mv = {
          id: `mv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          timestamp: now,
          productHandle: po.productHandle,
          productTitle: po.itemName,
          variantId: po.variantId,
          variantLabel: po.variantLabel,
          sku: po.sku,
          action: "in",
          stage: "raw",
          quantity: addQty,
          reason: `PO Inward (${po.poNumber})`,
          note: `Vendor: ${po.sellerName} (${updatedReceived}/${po.orderedQty})`,
          balanceAfter: updatedBalance,
        };
        store.movements = [mv, ...store.movements].slice(0, 500);
      }

      const mode = await writeStore(store, {
        action: "receive_po",
        po: updatedPO,
        movement: mv,
        variantId: po.variantId,
        sku: po.sku,
        productTitle: po.itemName,
        variantLabel: po.variantLabel,
        balance: updatedBalance,
      });

      return NextResponse.json({
        ok: true,
        po: updatedPO,
        variantId: po.variantId,
        balance: updatedBalance,
        movement: mv,
        stock: store.stock,
        movements: store.movements.slice(0, 200),
        purchaseOrders: store.purchaseOrders.slice(0, 300),
        mode,
      });
    }


    // -------------------------------------------------------------------------
    // BRANCH: Edit Existing PO (every field editable)
    // -------------------------------------------------------------------------
    if (body.kind === "edit_po") {
      const poId = String(body.poId || "").trim();
      const idx = store.purchaseOrders.findIndex((p) => p.id === poId);
      if (idx === -1) {
        return NextResponse.json({ error: "PO not found." }, { status: 404 });
      }
      const existing = store.purchaseOrders[idx];
      const nextOrderedQty = Math.max(
        1,
        Math.floor(Number(body.orderedQty ?? existing.orderedQty) || 1)
      );
      const nextReceivedQty = Math.min(
        nextOrderedQty,
        Math.max(0, Math.floor(Number(body.receivedQty ?? existing.receivedQty) || 0))
      );
      const nextStatus: POStatus =
        body.status === "Received" || body.status === "Partial Fulfilled" || body.status === "Pending"
          ? body.status
          : nextReceivedQty >= nextOrderedQty
            ? "Received"
            : nextReceivedQty > 0
              ? "Partial Fulfilled"
              : "Pending";

      const updatedPO: PurchaseOrder = {
        ...existing,
        poNumber: String(body.poNumber ?? existing.poNumber).trim() || existing.poNumber,
        orderDate: String(body.orderDate ?? existing.orderDate).trim() || existing.orderDate,
        deliveryDate:
          body.deliveryDate !== undefined
            ? String(body.deliveryDate || "").trim() || undefined
            : existing.deliveryDate,
        receivedDate:
          body.receivedDate !== undefined
            ? String(body.receivedDate || "").trim() || undefined
            : existing.receivedDate,
        category: (body.category || existing.category) as POCategory,
        itemName: String(body.itemName ?? existing.itemName).trim() || existing.itemName,
        variantLabel: String(body.variantLabel ?? existing.variantLabel).trim() || existing.variantLabel,
        customSize:
          body.customSize !== undefined
            ? String(body.customSize || "").trim() || undefined
            : existing.customSize,
        sku: String(body.sku ?? existing.sku).trim(),
        sellerName: String(body.sellerName ?? existing.sellerName).trim(),
        orderType: (body.orderType || existing.orderType) as POOrderType,
        orderedQty: nextOrderedQty,
        receivedQty: nextReceivedQty,
        status: nextStatus,
        note:
          body.note !== undefined
            ? String(body.note || "").trim() || undefined
            : existing.note,
        updatedAt: now,
      };

      store.purchaseOrders[idx] = updatedPO;

      const mode = await writeStore(store, {
        action: "edit_po",
        po: updatedPO,
      });

      return NextResponse.json({
        ok: true,
        po: updatedPO,
        purchaseOrders: store.purchaseOrders.slice(0, 300),
        mode,
      });
    }

    // -------------------------------------------------------------------------
    // BRANCH 5: Delete PO record
    // -------------------------------------------------------------------------
    if (body.kind === "delete_po") {
      const poId = String(body.poId || "");
      store.purchaseOrders = store.purchaseOrders.filter((p) => p.id !== poId);
      const mode = await writeStore(store, { action: "delete_po", poId });
      return NextResponse.json({
        ok: true,
        purchaseOrders: store.purchaseOrders.slice(0, 300),
        mode,
      });
    }

    // -------------------------------------------------------------------------
    // BRANCH 6: Standard Stage Movement (Raw / Polish / RFD / Reject / RTO)
    // -------------------------------------------------------------------------
    const qty = Number(body.quantity);
    if (!body.variantId || !Number.isInteger(qty) || qty < 1) {
      return NextResponse.json(
        { error: "Quantity must be a positive whole number." },
        { status: 400 }
      );
    }

    const stage = body.stage as StageKey;
    if (!ALL_STAGES.includes(stage)) {
      return NextResponse.json({ error: "Invalid stage." }, { status: 400 });
    }

    const current = normalizeVariantInventory(store.stock[body.variantId]);
    const next: VariantInventory = { ...current };

    if (body.action === "in") {
      if (stage !== "raw" && stage !== "rfd" && stage !== "rto") {
        return NextResponse.json(
          {
            error:
              "Direct Inventory In is only allowed for Raw, RFD, or RTO returns.",
          },
          { status: 400 }
        );
      }
      next[stage] = current[stage] + qty;
    } else if (body.action === "out") {
      if (stage !== "rfd" && stage !== "reject") {
        return NextResponse.json(
          {
            error:
              "Dispatch / Inventory Out is only allowed from RFD (Ready for Dispatch) stock.",
          },
          { status: 400 }
        );
      }
      if (qty > current[stage]) {
        return NextResponse.json(
          {
            error: `Not enough ${stage.toUpperCase()} stock (available: ${current[stage]}).`,
          },
          { status: 400 }
        );
      }
      next[stage] = current[stage] - qty;
    } else if (body.action === "transfer") {
      const target = body.targetStage as StageKey;
      const allowedTargets = ALLOWED_TRANSITIONS[stage] || [];
      if (!target || !allowedTargets.includes(target)) {
        return NextResponse.json(
          {
            error: `Cannot move stock from ${stage.toUpperCase()} to ${String(target || "").toUpperCase()}.`,
          },
          { status: 400 }
        );
      }
      if (qty > current[stage]) {
        return NextResponse.json(
          {
            error: `Not enough ${stage.toUpperCase()} stock to move (available: ${current[stage]}).`,
          },
          { status: 400 }
        );
      }
      next[stage] = current[stage] - qty;
      next[target] = current[target] + qty;
    } else {
      return NextResponse.json({ error: "Invalid action." }, { status: 400 });
    }

    next.updatedAt = now;

    const movement: InventoryMovement = {
      id: `mv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: now,
      productHandle: body.productHandle,
      productTitle: body.productTitle,
      variantId: body.variantId,
      variantLabel: body.variantLabel,
      sku: body.sku,
      action: body.action,
      stage,
      targetStage: body.action === "transfer" ? body.targetStage : undefined,
      quantity: qty,
      reason: (body.reason || "Manual Update").trim(),
      note: body.note?.trim() || undefined,
      balanceAfter: next,
    };

    store.stock[body.variantId] = next;
    store.movements = [movement, ...store.movements].slice(0, 500);

    const mode = await writeStore(store, {
      action: "update",
      movement,
      variantId: movement.variantId,
      sku: movement.sku,
      productTitle: movement.productTitle,
      variantLabel: movement.variantLabel,
      balance: movement.balanceAfter,
    });

    return NextResponse.json({
      ok: true,
      variantId: body.variantId,
      balance: next,
      movement,
      mode,
    });
  } catch (err) {
    console.error("Inventory POST error:", err);
    return NextResponse.json(
      { error: "Failed to update inventory." },
      { status: 500 }
    );
  }
}
