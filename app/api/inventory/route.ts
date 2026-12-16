import { NextResponse } from "next/server";
import { promises as fs } from "fs";
import path from "path";
import {
  normalizeVariantInventory,
  type InventoryMovement,
  type StageKey,
  type VariantInventory,
} from "../../../lib/catalog";

export const dynamic = "force-dynamic";

type InventoryStore = {
  stock: Record<string, VariantInventory>;
  movements: InventoryMovement[];
};

const STORE_PATH = path.join(process.cwd(), "data", "inventory-store.json");
const SHEETS_WEBHOOK = process.env.GOOGLE_SHEETS_WEBHOOK_URL?.trim() || "";

let memoryStore: InventoryStore = { stock: {}, movements: [] };

const ALLOWED_TRANSITIONS: Record<StageKey, StageKey[]> = {
  raw: ["polish", "reject"],
  polish: ["rfd", "raw", "reject"],
  rfd: ["polish", "reject"],
  reject: ["raw", "polish"],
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
    };
    memoryStore = store;
    return { store, mode: "local-json" };
  } catch {
    return { store: memoryStore, mode: "local-json" };
  }
}

async function writeStore(
  store: InventoryStore,
  latestMovement: InventoryMovement
): Promise<"google-sheets" | "local-json" | "memory"> {
  memoryStore = store;

  if (SHEETS_WEBHOOK) {
    try {
      const res = await fetch(SHEETS_WEBHOOK, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          movement: latestMovement,
          variantId: latestMovement.variantId,
          sku: latestMovement.sku,
          productTitle: latestMovement.productTitle,
          variantLabel: latestMovement.variantLabel,
          balance: latestMovement.balanceAfter,
        }),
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
    mode,
  });
}

type UpdatePayload = {
  variantId: string;
  productHandle: string;
  productTitle: string;
  variantLabel: string;
  sku: string;
  action: "in" | "out" | "transfer";
  stage: StageKey;
  targetStage?: StageKey;
  quantity: number;
  reason?: string;
  note?: string;
};

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as UpdatePayload;

    const qty = Number(body.quantity);
    if (!body.variantId || !Number.isInteger(qty) || qty < 1) {
      return NextResponse.json(
        { error: "Quantity must be a positive whole number." },
        { status: 400 }
      );
    }

    const validStages: StageKey[] = ["raw", "polish", "rfd", "reject"];
    if (!validStages.includes(body.stage)) {
      return NextResponse.json({ error: "Invalid stage." }, { status: 400 });
    }

    const { store } = await readStore();
    const current = normalizeVariantInventory(store.stock[body.variantId]);
    const next: VariantInventory = { ...current };

    if (body.action === "in") {
      // Only Raw (new workshop receipt) or RFD (RTO / showroom return) can receive Inventory In
      if (body.stage !== "raw" && body.stage !== "rfd") {
        return NextResponse.json(
          {
            error:
              "Direct Inventory In is only allowed for Raw (workshop receipt) or RFD (returns/restock).",
          },
          { status: 400 }
        );
      }
      next[body.stage] = current[body.stage] + qty;
    } else if (body.action === "out") {
      // Dispatch / Showroom / Inventory Out ONLY allowed from RFD (or scrap from Reject)
      if (body.stage !== "rfd" && body.stage !== "reject") {
        return NextResponse.json(
          {
            error:
              "Dispatch / Inventory Out is only allowed from RFD (Ready for Dispatch) stock.",
          },
          { status: 400 }
        );
      }
      if (qty > current[body.stage]) {
        return NextResponse.json(
          {
            error: `Not enough ${body.stage.toUpperCase()} stock (available: ${current[body.stage]}).`,
          },
          { status: 400 }
        );
      }
      next[body.stage] = current[body.stage] - qty;
    } else if (body.action === "transfer") {
      const target = body.targetStage;
      const allowedTargets = ALLOWED_TRANSITIONS[body.stage] || [];
      if (!target || !allowedTargets.includes(target)) {
        return NextResponse.json(
          {
            error: `Cannot move stock from ${body.stage.toUpperCase()} to ${String(target || "").toUpperCase()}.`,
          },
          { status: 400 }
        );
      }
      if (qty > current[body.stage]) {
        return NextResponse.json(
          {
            error: `Not enough ${body.stage.toUpperCase()} stock to move (available: ${current[body.stage]}).`,
          },
          { status: 400 }
        );
      }
      next[body.stage] = current[body.stage] - qty;
      next[target] = current[target] + qty;
    } else {
      return NextResponse.json({ error: "Invalid action." }, { status: 400 });
    }

    const now = new Date().toISOString();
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
      stage: body.stage,
      targetStage: body.action === "transfer" ? body.targetStage : undefined,
      quantity: qty,
      reason: (body.reason || "Manual Update").trim(),
      note: body.note?.trim() || undefined,
      balanceAfter: next,
    };

    store.stock[body.variantId] = next;
    store.movements = [movement, ...store.movements].slice(0, 500);

    const mode = await writeStore(store, movement);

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
