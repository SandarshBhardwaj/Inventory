import { NextResponse } from "next/server";
import { promises as fs } from "fs";
import path from "path";
import {
  ALL_STAGES,
  normalizeVariantInventory,
  type InventoryMovement,
  type POCategory,
  type POOrderType,
  type POStatus,
  type PurchaseOrder,
  type StageKey,
  type VariantInventory,
} from "../../../lib/catalog";

export const dynamic = "force-dynamic";

type InventoryStore = {
  stock: Record<string, VariantInventory>;
  movements: InventoryMovement[];
  purchaseOrders: PurchaseOrder[];
};

const STORE_PATH = path.join(process.cwd(), "data", "inventory-store.json");
const SHEETS_WEBHOOK = process.env.GOOGLE_SHEETS_WEBHOOK_URL?.trim() || "";

let memoryStore: InventoryStore = {
  stock: {},
  movements: [],
  purchaseOrders: [],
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
};

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { store } = await readStore();
    const now = new Date().toISOString();
    const todayIso = now.slice(0, 10);

    // -------------------------------------------------------------------------
    // BRANCH A: Create Incoming PO (single item or multi-item batch)
    // -------------------------------------------------------------------------
    if (body.kind === "create_po") {
      const items: POItemInput[] = Array.isArray(body.items) ? body.items : [];
      if (items.length === 0) {
        return NextResponse.json(
          { error: "Add at least one item to the PO." },
          { status: 400 }
        );
      }

      const sellerName = String(body.sellerName || "").trim() || "Workshop / Vendor";
      const orderType = (body.orderType || "Bulk Restock") as POOrderType;
      const orderDate = String(body.orderDate || todayIso).trim();
      const initialStatus = (body.initialStatus || "Incoming (Pending)") as string;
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
          receivedDate: recDate,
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

        // If any quantity was received immediately, add it to RAW inventory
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
    // BRANCH B: Receive (full or partial) an existing Incoming PO -> adds to RAW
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
    // BRANCH C: Delete PO record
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
    // BRANCH D: Standard Stage Movement (Raw / Polish / RFD / Reject / RTO)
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
