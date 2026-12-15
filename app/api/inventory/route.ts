import { NextResponse } from "next/server";
import { promises as fs } from "fs";
import path from "path";
import type {
  InventoryMovement,
  StageKey,
  VariantInventory,
} from "../../../lib/catalog";

export const dynamic = "force-dynamic";

type InventoryStore = {
  stock: Record<string, VariantInventory>;
  movements: InventoryMovement[];
};

const STORE_PATH = path.join(process.cwd(), "data", "inventory-store.json");
const SHEETS_WEBHOOK = process.env.GOOGLE_SHEETS_WEBHOOK_URL?.trim() || "";

// In-memory fallback for read-only serverless runtimes when no Sheets webhook is set
let memoryStore: InventoryStore = { stock: {}, movements: [] };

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
        const store: InventoryStore = {
          stock: data.stock || {},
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
    const store: InventoryStore = {
      stock: parsed.stock || {},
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
    // Read-only filesystem (e.g. Vercel without webhook configured)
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
  fallbackInitialPolish?: number;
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

    const validStages: StageKey[] = ["raw", "polish", "shade"];
    if (!validStages.includes(body.stage)) {
      return NextResponse.json({ error: "Invalid stage." }, { status: 400 });
    }

    const { store } = await readStore();
    const current: VariantInventory = store.stock[body.variantId] || {
      raw: 0,
      polish: typeof body.fallbackInitialPolish === "number" ? body.fallbackInitialPolish : 0,
      shade: 0,
    };

    const next: VariantInventory = { ...current };

    if (body.action === "in") {
      next[body.stage] = current[body.stage] + qty;
    } else if (body.action === "out") {
      if (qty > current[body.stage]) {
        return NextResponse.json(
          {
            error: `Not enough ${body.stage} stock (available: ${current[body.stage]}).`,
          },
          { status: 400 }
        );
      }
      next[body.stage] = current[body.stage] - qty;
    } else if (body.action === "transfer") {
      const target: StageKey = body.targetStage || "polish";
      if (!validStages.includes(target) || target === body.stage) {
        return NextResponse.json(
          { error: "Select a different target stage for transfer." },
          { status: 400 }
        );
      }
      if (qty > current[body.stage]) {
        return NextResponse.json(
          {
            error: `Not enough ${body.stage} stock to move (available: ${current[body.stage]}).`,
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
      targetStage: body.action === "transfer" ? body.targetStage || "polish" : undefined,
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
