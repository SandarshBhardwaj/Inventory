"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  lookupCatalogByCode,
  type InventoryMovement,
  type StageKey,
  type VariantInventory,
} from "../../../lib/catalog";
import {
  fetchInventorySnapshot,
  resolveVariantStock,
  submitInventoryChange,
} from "../../../lib/inventoryClient";
import "./page.css";

const STAGE_META: Record<
  StageKey,
  { label: string; short: string; desc: string }
> = {
  raw: {
    label: "Raw",
    short: "RAW",
    desc: "Unfinished base in workshop",
  },
  polish: {
    label: "Polish",
    short: "POLISH",
    desc: "Finished & ready to dispatch",
  },
  shade: {
    label: "Shade",
    short: "SHADE",
    desc: "Lamp shades / paired tops",
  },
};

const REASONS_BY_ACTION: Record<"in" | "out" | "transfer", string[]> = {
  in: [
    "New Production",
    "Vendor / Workshop Receipt",
    "RTO Restock",
    "Stock Audit (+)",
  ],
  out: [
    "Order Dispatch",
    "Showroom / Display",
    "Damaged / QC Reject",
    "Stock Audit (-)",
  ],
  transfer: [
    "Polishing Completed",
    "Sent to Finishing",
    "Rework Required",
  ],
};

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function ProductLandingContent() {
  const params = useParams<{ code: string }>();
  const router = useRouter();
  const rawCode = decodeURIComponent(String(params.code || "")).trim();

  const match = useMemo(() => lookupCatalogByCode(rawCode), [rawCode]);
  const product = match?.product || null;

  const [selectedVariantId, setSelectedVariantId] = useState<string>("");
  const [stockMap, setStockMap] = useState<Record<string, VariantInventory>>({});
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [storageMode, setStorageMode] = useState<string>("loading");
  const [loading, setLoading] = useState(true);

  const [action, setAction] = useState<"in" | "out" | "transfer">("in");
  const [stage, setStage] = useState<StageKey>("polish");
  const [targetStage, setTargetStage] = useState<StageKey>("polish");
  const [quantity, setQuantity] = useState<number>(1);
  const [reason, setReason] = useState<string>(REASONS_BY_ACTION.in[0]);
  const [note, setNote] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [jumpCode, setJumpCode] = useState("");

  // Sync selected variant whenever scanned code changes
  useEffect(() => {
    if (match?.variant) {
      setSelectedVariantId(match.variant.id);
    } else if (product?.variants[0]) {
      setSelectedVariantId(product.variants[0].id);
    }
    setQuantity(1);
    setFeedback(null);
  }, [rawCode, match, product]);

  // Load live inventory from backend API
  useEffect(() => {
    let active = true;
    fetchInventorySnapshot().then((snap) => {
      if (!active) return;
      setStockMap(snap.stock);
      setMovements(snap.movements);
      setStorageMode(snap.mode);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  const selectedVariant = useMemo(() => {
    if (!product) return null;
    return (
      product.variants.find((v) => v.id === selectedVariantId) ||
      product.variants[0] ||
      null
    );
  }, [product, selectedVariantId]);

  const currentInventory = useMemo(() => {
    if (!selectedVariant) return { raw: 0, polish: 0, shade: 0 };
    return resolveVariantStock(stockMap, selectedVariant);
  }, [stockMap, selectedVariant]);

  const recentForVariant = useMemo(() => {
    if (!selectedVariant) return [];
    return movements
      .filter((m) => m.variantId === selectedVariant.id)
      .slice(0, 8);
  }, [movements, selectedVariant]);

  function handleActionChange(nextAction: "in" | "out" | "transfer") {
    setAction(nextAction);
    setReason(REASONS_BY_ACTION[nextAction][0]);
    setFeedback(null);
    if (nextAction === "transfer") {
      setStage("raw");
      setTargetStage("polish");
    }
  }

  function handleStageSelect(nextStage: StageKey) {
    setStage(nextStage);
    if (action === "transfer" && targetStage === nextStage) {
      setTargetStage(nextStage === "raw" ? "polish" : "raw");
    }
    setFeedback(null);
  }

  async function handleConfirm() {
    if (!product || !selectedVariant || saving) return;
    if (!Number.isInteger(quantity) || quantity < 1) {
      setFeedback({ type: "error", text: "Enter a whole number greater than 0." });
      return;
    }

    if (
      (action === "out" || action === "transfer") &&
      quantity > currentInventory[stage]
    ) {
      setFeedback({
        type: "error",
        text: `Only ${currentInventory[stage]} unit(s) available in ${STAGE_META[stage].label}.`,
      });
      return;
    }

    setSaving(true);
    setFeedback(null);

    const res = await submitInventoryChange({
      variant: selectedVariant,
      productTitle: product.title,
      action,
      stage,
      targetStage: action === "transfer" ? targetStage : undefined,
      quantity,
      reason,
      note,
    });

    setSaving(false);

    if (!res.ok || !res.balance || !res.movement) {
      setFeedback({
        type: "error",
        text: res.error || "Update failed. Please try again.",
      });
      return;
    }

    setStockMap((prev) => ({ ...prev, [selectedVariant.id]: res.balance! }));
    setMovements((prev) => [res.movement!, ...prev]);
    if (res.mode) setStorageMode(res.mode);
    setQuantity(1);
    setNote("");

    const summaryText =
      action === "in"
        ? `Added +${res.movement.quantity} to ${STAGE_META[stage].label} (${selectedVariant.scanCode}).`
        : action === "out"
          ? `Deducted −${res.movement.quantity} from ${STAGE_META[stage].label} (${selectedVariant.scanCode}).`
          : `Moved ${res.movement.quantity} from ${STAGE_META[stage].label} → ${STAGE_META[targetStage].label}.`;

    setFeedback({ type: "success", text: summaryText });
  }

  function handleJumpSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = jumpCode.trim();
    if (!cleaned) return;
    setJumpCode("");
    router.push(`/p/${encodeURIComponent(cleaned)}`);
  }

  if (loading) {
    return (
      <main className="portal-loading">
        <div className="loading-mark">MÂZIA.</div>
        <span>LOADING INVENTORY…</span>
      </main>
    );
  }

  if (!product || !selectedVariant) {
    return (
      <main className="portal-page">
        <header className="portal-header">
          <a className="portal-logo" href="/workspace">
            MÂZIA<span>.</span>
          </a>
          <div className="header-right">
            <span className="live-dot" />
            INVENTORY PORTAL
          </div>
        </header>

        <section className="portal-empty">
          <div className="empty-icon">?</div>
          <span className="portal-eyebrow">CODE NOT RECOGNIZED</span>
          <h1>Product not found.</h1>
          <p>
            No matching SKU or product code was found for{" "}
            <strong>{rawCode || "empty code"}</strong>. Double-check the SKU or
            scan another label.
          </p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button
              className="portal-confirm"
              type="button"
              onClick={() => router.push("/scan")}
            >
              Open Scanner
            </button>
            <button
              className="portal-secondary"
              type="button"
              onClick={() => router.push("/workspace")}
            >
              Go to Workspace
            </button>
          </div>
        </section>
      </main>
    );
  }

  const totalUnits =
    currentInventory.raw + currentInventory.polish + currentInventory.shade;
  const activeStageBalance = currentInventory[stage];
  const projectedBalance =
    action === "in"
      ? activeStageBalance + quantity
      : Math.max(0, activeStageBalance - quantity);
  const insufficientStock =
    (action === "out" || action === "transfer") && quantity > activeStageBalance;

  return (
    <main className="portal-page">
      <header className="portal-header">
        <a className="portal-logo" href="/workspace">
          MÂZIA<span>.</span>
        </a>
        <div className="header-right">
          <span className="live-dot" />
          <a href="/scan" className="header-scan-link">
            SCAN NEXT
          </a>
        </div>
      </header>

      <div className="portal-content">
        <section className="portal-intro">
          <div>
            <span className="portal-eyebrow">PRODUCT LANDING · {product.shortCode}</span>
            <h1>{product.title}</h1>
            <p>
              Select a SKU variant below to inspect and update its separate Raw,
              Polish, and Shade stock.
            </p>
          </div>
          <div className="identified-pill">
            <i />
            {selectedVariant.scanCode}
          </div>
        </section>

        {/* HERO PRODUCT + VARIANT CARD */}
        <section className="portal-product">
          <div className="portal-image">
            {selectedVariant.image || product.image ? (
              <img
                src={selectedVariant.image || product.image || ""}
                alt={`${product.title} — ${selectedVariant.label}`}
              />
            ) : (
              <div className="image-placeholder">MÂZIA</div>
            )}
          </div>

          <div className="portal-product-info">
            <span className="portal-eyebrow">{product.vendor}</span>
            <h2>{selectedVariant.label}</h2>
            <p className="portal-sku">
              SKU: <strong>{selectedVariant.cleanSku || "Not assigned"}</strong>
              {!selectedVariant.hasRealSku && ` · Tag ${selectedVariant.scanCode}`}
            </p>

            <div className="finish-badges">
              <div className="finish-chip">
                <span>FINISH</span>
                <strong>{selectedVariant.finish}</strong>
              </div>
              <div className="finish-chip">
                <span>MATERIAL</span>
                <strong>{product.material}</strong>
              </div>
            </div>

            <div className="product-meta">
              <span>{product.variants.length} SKU VARIANT{product.variants.length > 1 ? "S" : ""}</span>
              <span>·</span>
              <span>TOTAL TRACKED: {totalUnits}</span>
            </div>
          </div>
        </section>

        {/* VARIANT SWITCHER BY SKU — ALWAYS VISIBLE SO STAFF CAN SWITCH VARIANTS */}
        {product.variants.length > 1 && (
          <section className="portal-panel">
            <div className="section-heading">
              <div>
                <span className="portal-eyebrow">CHOOSE VARIANT BY SKU</span>
                <h2>Separate inventory per SKU</h2>
              </div>
              <span className="section-note">
                {product.variants.length} VARIANTS
              </span>
            </div>

            <div className="portal-variants">
              {product.variants.map((v) => {
                const vStock = resolveVariantStock(stockMap, v);
                const isSelected = v.id === selectedVariant.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    className={`portal-variant ${isSelected ? "selected" : ""}`}
                    onClick={() => {
                      setSelectedVariantId(v.id);
                      setQuantity(1);
                      setFeedback(null);
                    }}
                  >
                    {v.image ? (
                      <img src={v.image} alt={v.label} />
                    ) : (
                      <div className="variant-swatch" />
                    )}
                    <div className="variant-copy">
                      <strong>{v.label}</strong>
                      <small>{v.scanCode}</small>
                      <div className="variant-stage-pills">
                        <span>R:{vStock.raw}</span>
                        <span>P:{vStock.polish}</span>
                        <span>S:{vStock.shade}</span>
                      </div>
                    </div>
                    {isSelected && <span className="variant-check">✓</span>}
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* LIVE STAGE STOCK CARDS (TAP TO SELECT STAGE) */}
        <section className="stage-cards-grid" aria-label="Stock by stage">
          {(["raw", "polish", "shade"] as StageKey[]).map((key) => {
            const count = currentInventory[key];
            const isActive = stage === key;
            return (
              <button
                key={key}
                type="button"
                className={`stage-card ${isActive ? "active" : ""}`}
                onClick={() => handleStageSelect(key)}
              >
                <div className="stage-card-top">
                  <span className="portal-eyebrow">{STAGE_META[key].short}</span>
                  {isActive && <span className="stage-active-dot" />}
                </div>
                <div className="stage-card-number">{count}</div>
                <small>{STAGE_META[key].desc}</small>
              </button>
            );
          })}
        </section>

        {/* INVENTORY IN / OUT / TRANSFER OPERATION PANEL */}
        <section className="portal-panel operation-panel">
          <div className="section-heading">
            <div>
              <span className="portal-eyebrow">UPDATE STOCK · {selectedVariant.scanCode}</span>
              <h2>Inventory movement</h2>
            </div>
            <span className="section-note">
              {STAGE_META[stage].short}: {activeStageBalance}
            </span>
          </div>

          <div className="operation-tabs three-tabs">
            <button
              type="button"
              className={action === "in" ? "active tab-in" : ""}
              onClick={() => handleActionChange("in")}
            >
              + Inventory In
            </button>
            <button
              type="button"
              className={action === "out" ? "active tab-out" : ""}
              onClick={() => handleActionChange("out")}
            >
              − Inventory Out
            </button>
            <button
              type="button"
              className={action === "transfer" ? "active" : ""}
              onClick={() => handleActionChange("transfer")}
            >
              ⇄ Move Stage
            </button>
          </div>

          <div className="spec-grid">
            <label className="field-label">
              {action === "transfer" ? "FROM STAGE" : "STAGE (RAW / POLISH / SHADE)"}
              <select
                value={stage}
                onChange={(e) => handleStageSelect(e.target.value as StageKey)}
              >
                <option value="raw">Raw ({currentInventory.raw})</option>
                <option value="polish">Polish ({currentInventory.polish})</option>
                <option value="shade">Shade ({currentInventory.shade})</option>
              </select>
            </label>

            {action === "transfer" ? (
              <label className="field-label">
                TO STAGE
                <select
                  value={targetStage}
                  onChange={(e) => setTargetStage(e.target.value as StageKey)}
                >
                  {(["raw", "polish", "shade"] as StageKey[])
                    .filter((k) => k !== stage)
                    .map((k) => (
                      <option key={k} value={k}>
                        {STAGE_META[k].label} ({currentInventory[k]})
                      </option>
                    ))}
                </select>
              </label>
            ) : (
              <label className="field-label">
                REASON
                <select
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                >
                  {REASONS_BY_ACTION[action].map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <div className="quantity-heading">
            <span className="portal-eyebrow">QUANTITY</span>
            <span className="available-note">
              Available in {STAGE_META[stage].label}: {activeStageBalance}
            </span>
          </div>

          <div className="portal-quantity">
            <button
              type="button"
              onClick={() => setQuantity((q) => Math.max(1, q - 1))}
              disabled={quantity <= 1}
              aria-label="Decrease quantity"
            >
              −
            </button>
            <input
              type="number"
              min={1}
              inputMode="numeric"
              className="qty-input"
              value={quantity}
              onChange={(e) => {
                const n = parseInt(e.target.value, 10);
                setQuantity(Number.isNaN(n) ? 1 : Math.max(1, n));
              }}
              aria-label="Quantity"
            />
            <button
              type="button"
              onClick={() => setQuantity((q) => q + 1)}
              aria-label="Increase quantity"
            >
              +
            </button>
          </div>

          <div className="quick-qty-row">
            {[1, 2, 5, 10].map((preset) => (
              <button
                key={preset}
                type="button"
                className="quick-qty-chip"
                onClick={() => setQuantity(preset)}
              >
                {preset}
              </button>
            ))}
          </div>

          <label className="field-label reason-field">
            OPTIONAL NOTE (ORDER ID / ARTISAN / BATCH)
            <input
              type="text"
              className="portal-text-input"
              placeholder="e.g. Order #1284 or Polish Batch B"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>

          <div className="movement-summary">
            <div>
              <span>SKU · Variant</span>
              <strong>
                {selectedVariant.scanCode} · {selectedVariant.label}
              </strong>
            </div>
            <div>
              <span>
                {action === "transfer"
                  ? `${STAGE_META[stage].label} → ${STAGE_META[targetStage].label}`
                  : `${STAGE_META[stage].label} Stock`}
              </span>
              <strong>
                {action === "transfer"
                  ? `${currentInventory[stage]} → ${Math.max(0, currentInventory[stage] - quantity)}  |  ${currentInventory[targetStage]} → ${currentInventory[targetStage] + quantity}`
                  : `${activeStageBalance} → ${projectedBalance}`}
              </strong>
            </div>
          </div>

          <button
            type="button"
            className="portal-confirm"
            disabled={saving || insufficientStock}
            onClick={handleConfirm}
          >
            {saving
              ? "SAVING…"
              : action === "in"
                ? `CONFIRM +${quantity} ${STAGE_META[stage].short} IN`
                : action === "out"
                  ? `CONFIRM −${quantity} ${STAGE_META[stage].short} OUT`
                  : `MOVE ${quantity} ${STAGE_META[stage].short} → ${STAGE_META[targetStage].short}`}
          </button>

          {insufficientStock && (
            <p className="portal-message error" role="alert">
              Not enough stock in {STAGE_META[stage].label} (available: {activeStageBalance}).
            </p>
          )}
          {feedback && (
            <p className={`portal-message ${feedback.type}`} role="status">
              {feedback.text}
            </p>
          )}

          <p className="local-note">
            Sync mode: <strong>{storageMode}</strong>.{" "}
            {storageMode === "google-sheets"
              ? "Synced live with Google Sheets."
              : storageMode === "local-json"
                ? "Saved to server data/inventory-store.json."
                : "Running in browser/memory cache — add GOOGLE_SHEETS_WEBHOOK_URL for multi-device cloud sync."}
          </p>
        </section>

        {/* RECENT MOVEMENTS FOR THIS SKU */}
        {recentForVariant.length > 0 && (
          <section className="recent-movements">
            <div className="section-heading">
              <div>
                <span className="portal-eyebrow">HISTORY FOR {selectedVariant.scanCode}</span>
                <h2>Recent movements</h2>
              </div>
              <span className="section-note">{recentForVariant.length} LOGS</span>
            </div>

            {recentForVariant.map((mv) => (
              <div className="movement-row" key={mv.id}>
                <div>
                  <strong>
                    {mv.action === "in"
                      ? `Inventory In · ${STAGE_META[mv.stage].label}`
                      : mv.action === "out"
                        ? `Inventory Out · ${STAGE_META[mv.stage].label}`
                        : `Moved ${STAGE_META[mv.stage].label} → ${STAGE_META[mv.targetStage || "polish"].label}`}
                  </strong>
                  <span>
                    {mv.reason}
                    {mv.note ? ` — ${mv.note}` : ""}
                  </span>
                  <small>
                    {formatTime(mv.timestamp)} · After: R:{mv.balanceAfter.raw} / P:{mv.balanceAfter.polish} / S:{mv.balanceAfter.shade}
                  </small>
                </div>
                <b
                  style={{
                    color:
                      mv.action === "in"
                        ? "#52613d"
                        : mv.action === "out"
                          ? "#a34e40"
                          : "#4b5563",
                  }}
                >
                  {mv.action === "in" ? "+" : mv.action === "out" ? "−" : "⇄"}
                  {mv.quantity}
                </b>
              </div>
            ))}
          </section>
        )}

        {/* FOOTER NAVIGATION */}
        <div className="portal-footer-actions">
          <button
            type="button"
            className="portal-secondary"
            onClick={() => router.push("/scan")}
          >
            Open Camera Scanner
          </button>

          <form className="portal-another" onSubmit={handleJumpSubmit}>
            <input
              type="text"
              placeholder="Jump to another SKU..."
              value={jumpCode}
              onChange={(e) => setJumpCode(e.target.value)}
            />
            <button type="submit">
              Go <span>→</span>
            </button>
          </form>
        </div>
      </div>

      <footer className="portal-bottom">
        <span>MÂZIA HOME</span>
        <span>·</span>
        <span>RAW / POLISH / SHADE INVENTORY</span>
      </footer>
    </main>
  );
}

export default function ProductLandingPage() {
  return (
    <Suspense
      fallback={
        <main className="portal-loading">
          <div className="loading-mark">MÂZIA.</div>
          <span>LOADING…</span>
        </main>
      }
    >
      <ProductLandingContent />
    </Suspense>
  );
}
