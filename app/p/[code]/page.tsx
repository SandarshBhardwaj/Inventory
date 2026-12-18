"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  ALL_STAGES,
  buildMergedCatalog,
  lookupInCatalog,
  type CustomProductInput,
  type InventoryMovement,
  type PurchaseOrder,
  type StageKey,
  type VariantInventory,
  type VariantOverride,
} from "../../../lib/catalog";
import {
  createPurchaseOrders,
  fetchInventorySnapshot,
  receivePurchaseOrder,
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
    desc: "Unfinished in workshop",
  },
  polish: {
    label: "Polish",
    short: "POLISH",
    desc: "Polishing & finishing",
  },
  rfd: {
    label: "RFD",
    short: "RFD",
    desc: "Ready for dispatch",
  },
  reject: {
    label: "Reject",
    short: "REJECT",
    desc: "Defective / rejected stock",
  },
  rto: {
    label: "RTO",
    short: "RTO",
    desc: "Courier return · RTO QC",
  },
};

type TransferOption = {
  target: StageKey;
  title: string;
  subtitle: string;
  tone: "forward" | "rework" | "reject";
  reasons: string[];
};

const TRANSFER_OPTIONS_BY_STAGE: Record<StageKey, TransferOption[]> = {
  raw: [
    {
      target: "polish",
      title: "Move to Polish",
      subtitle: "Raw to Polish (Send for finishing)",
      tone: "forward",
      reasons: [
        "Sent for Polishing",
        "Workshop Batch Ready",
        "Raw QC Approved",
      ],
    },
    {
      target: "reject",
      title: "Reject Raw",
      subtitle: "Raw to Reject Inventory (Defect / disliked)",
      tone: "reject",
      reasons: [
        "Wood / Stone Defect",
        "Crack / Structural Damage",
        "Not Up to Standard",
        "Artisan Reject",
      ],
    },
  ],
  polish: [
    {
      target: "rfd",
      title: "Move to RFD",
      subtitle: "Polish to RFD (Ready for dispatch)",
      tone: "forward",
      reasons: [
        "QC Passed · Ready for Dispatch",
        "Packed & Verified",
        "Polish Complete",
      ],
    },
    {
      target: "raw",
      title: "Repolish / Back to Production",
      subtitle: "Polish to Raw (Send back for rework)",
      tone: "rework",
      reasons: [
        "Needs Repolish",
        "Back to Production",
        "Surface Touch-Up Required",
      ],
    },
    {
      target: "reject",
      title: "Reject Polish",
      subtitle: "Polish to Reject Inventory (Damaged / defective)",
      tone: "reject",
      reasons: [
        "Finish Defect (Reject)",
        "Damaged in Polishing",
        "QC Rejected",
      ],
    },
  ],
  rfd: [
    {
      target: "polish",
      title: "Send Back to Polish",
      subtitle: "RFD to Polish (Touch-up / repolish)",
      tone: "rework",
      reasons: [
        "Needs Repolish / Touch-Up",
        "Pre-Dispatch QC Hold",
        "Finish Refresh",
      ],
    },
    {
      target: "reject",
      title: "Move to Reject",
      subtitle: "RFD to Reject Inventory (Damaged in storage)",
      tone: "reject",
      reasons: [
        "Damaged in Storage / Handling",
        "Pre-Dispatch Defect Found",
        "QC Reject",
      ],
    },
  ],
  rto: [
    {
      target: "rfd",
      title: "RTO QC Pass to RFD",
      subtitle: "RTO to RFD (Good condition, ready to re-dispatch)",
      tone: "forward",
      reasons: [
        "RTO QC Passed · Intact",
        "Repackaged for Dispatch",
        "Customer Undelivered · Clean",
      ],
    },
    {
      target: "polish",
      title: "RTO to Repolish",
      subtitle: "RTO to Polish (Minor scuff / touch-up needed)",
      tone: "rework",
      reasons: [
        "Minor Transit Scuff · Repolish",
        "Surface Touch-Up Required",
      ],
    },
    {
      target: "reject",
      title: "RTO Damaged to Reject",
      subtitle: "RTO to Reject Inventory (Broken in transit)",
      tone: "reject",
      reasons: [
        "Damaged in Courier Transit",
        "Broken / Cracked RTO",
        "RTO QC Rejected",
      ],
    },
  ],
  reject: [
    {
      target: "raw",
      title: "Recover to Raw",
      subtitle: "Reject to Raw (Rework in workshop)",
      tone: "rework",
      reasons: ["Sent for Rework", "Salvaged to Workshop"],
    },
    {
      target: "polish",
      title: "Recover to Polish",
      subtitle: "Reject to Polish (Repolish & restore)",
      tone: "forward",
      reasons: ["Sent for Repolish", "Restored to Finishing"],
    },
  ],
};

const RFD_OUT_REASONS = [
  "Order Dispatch",
  "Move to Showroom / Display",
  "B2B / Wholesale Dispatch",
  "Sample / Event Out",
  "Stock Audit (−)",
];

const IN_REASONS_BY_STAGE: Partial<Record<StageKey, string[]>> = {
  rfd: ["Showroom Return", "Opening / Audit Stock (+)"],
  rto: [
    "Courier RTO Parcel Received",
    "Delhivery / 3PL RTO Return",
    "Undelivered Order Return",
    "RTO Audit (+)",
  ],
};

const REJECT_OUT_REASONS = [
  "Scrap / Disposed",
  "Write-Off / Damaged Beyond Repair",
  "Stock Audit (−)",
];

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
  const searchParams = useSearchParams();
  const router = useRouter();
  const rawCode = decodeURIComponent(String(params.code || "")).trim();
  const initialStageParam = (searchParams.get("stage") || "").toLowerCase() as StageKey;

  const [customProducts, setCustomProducts] = useState<CustomProductInput[]>([]);
  const [variantOverrides, setVariantOverrides] = useState<
    Record<string, VariantOverride>
  >({});

  const mergedCatalog = useMemo(
    () => buildMergedCatalog(customProducts, variantOverrides),
    [customProducts, variantOverrides]
  );

  const match = useMemo(
    () => lookupInCatalog(mergedCatalog, rawCode),
    [mergedCatalog, rawCode]
  );
  const product = match?.product || null;

  const [selectedVariantId, setSelectedVariantId] = useState<string>("");
  const [stockMap, setStockMap] = useState<Record<string, VariantInventory>>({});
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [storageMode, setStorageMode] = useState<string>("loading");
  const [loading, setLoading] = useState(true);

  const [stage, setStage] = useState<StageKey>("rfd");
  const [action, setAction] = useState<"in" | "out" | "transfer">("out");
  const [targetStage, setTargetStage] = useState<StageKey>("polish");
  const [quantity, setQuantity] = useState<number>(1);
  const [reason, setReason] = useState<string>(RFD_OUT_REASONS[0]);
  const [note, setNote] = useState<string>("");

  // Quick PO Inward fields when logging Raw Inward on mobile
  const [poVendor, setPoVendor] = useState<string>("");
  const [poNumberInput, setPoNumberInput] = useState<string>("");

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [jumpCode, setJumpCode] = useState("");

  useEffect(() => {
    if (match?.variant) {
      setSelectedVariantId(match.variant.id);
    } else if (product?.variants[0]) {
      setSelectedVariantId(product.variants[0].id);
    }
    setQuantity(1);
    setFeedback(null);

    if (ALL_STAGES.includes(initialStageParam)) {
      selectStageCard(initialStageParam);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawCode, match, product, initialStageParam]);

  useEffect(() => {
    let active = true;
    fetchInventorySnapshot().then((snap) => {
      if (!active) return;
      setStockMap(snap.stock);
      setMovements(snap.movements);
      setPurchaseOrders(snap.purchaseOrders || []);
      setCustomProducts(snap.customProducts || []);
      setVariantOverrides(snap.variantOverrides || {});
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
    if (!selectedVariant) {
      return { raw: 0, polish: 0, rfd: 0, reject: 0, rto: 0 };
    }
    return resolveVariantStock(stockMap, selectedVariant);
  }, [stockMap, selectedVariant]);

  const openPOsForVariant = useMemo(() => {
    if (!selectedVariant) return [];
    return purchaseOrders.filter(
      (po) =>
        po.variantId === selectedVariant.id &&
        (po.status === "Pending" || po.status === "Partial Fulfilled")
    );
  }, [purchaseOrders, selectedVariant]);

  const recentForVariant = useMemo(() => {
    if (!selectedVariant) return [];
    return movements
      .filter((m) => m.variantId === selectedVariant.id)
      .slice(0, 8);
  }, [movements, selectedVariant]);

  function selectStageCard(nextStage: StageKey) {
    setStage(nextStage);
    setFeedback(null);

    if (nextStage === "raw") {
      setAction("transfer");
      const firstOpt = TRANSFER_OPTIONS_BY_STAGE.raw[0];
      setTargetStage(firstOpt.target);
      setReason(firstOpt.reasons[0]);
    } else if (nextStage === "polish") {
      setAction("transfer");
      const firstOpt = TRANSFER_OPTIONS_BY_STAGE.polish[0];
      setTargetStage(firstOpt.target);
      setReason(firstOpt.reasons[0]);
    } else if (nextStage === "rfd") {
      setAction("out");
      setTargetStage("polish");
      setReason(RFD_OUT_REASONS[0]);
    } else if (nextStage === "rto") {
      setAction("transfer");
      const firstOpt = TRANSFER_OPTIONS_BY_STAGE.rto[0];
      setTargetStage(firstOpt.target);
      setReason(firstOpt.reasons[0]);
    } else if (nextStage === "reject") {
      setAction("transfer");
      const firstOpt = TRANSFER_OPTIONS_BY_STAGE.reject[0];
      setTargetStage(firstOpt.target);
      setReason(firstOpt.reasons[0]);
    }
  }

  function handleActionTabChange(nextAction: "in" | "out" | "transfer") {
    setAction(nextAction);
    setFeedback(null);

    if (nextAction === "transfer") {
      const opts = TRANSFER_OPTIONS_BY_STAGE[stage];
      const firstOpt = opts[0];
      setTargetStage(firstOpt.target);
      setReason(firstOpt.reasons[0]);
    } else if (nextAction === "out") {
      setReason(
        stage === "reject" ? REJECT_OUT_REASONS[0] : RFD_OUT_REASONS[0]
      );
    } else if (nextAction === "in") {
      const inReasons = IN_REASONS_BY_STAGE[stage] || ["PO Inward Receipt"];
      setReason(inReasons[0]);
    }
  }

  function handleTransferTargetPick(opt: TransferOption) {
    setTargetStage(opt.target);
    setReason(opt.reasons[0]);
    setFeedback(null);
  }

  const activeReasons = useMemo(() => {
    if (action === "transfer") {
      const opt =
        TRANSFER_OPTIONS_BY_STAGE[stage].find(
          (o) => o.target === targetStage
        ) || TRANSFER_OPTIONS_BY_STAGE[stage][0];
      return opt ? opt.reasons : ["Stage Transfer"];
    }
    if (action === "out") {
      return stage === "reject" ? REJECT_OUT_REASONS : RFD_OUT_REASONS;
    }
    return IN_REASONS_BY_STAGE[stage] || ["PO Inward Receipt"];
  }, [stage, action, targetStage]);

  async function handleReceiveExistingPO(po: PurchaseOrder) {
    if (saving) return;
    setSaving(true);
    setFeedback(null);
    const res = await receivePurchaseOrder({ poId: po.id });
    setSaving(false);
    if (!res.ok) {
      setFeedback({
        type: "error",
        text: res.error || "Could not receive PO.",
      });
      return;
    }
    if (res.stock) setStockMap(res.stock);
    if (res.movements) setMovements(res.movements);
    if (res.purchaseOrders) setPurchaseOrders(res.purchaseOrders);
    const rem = po.orderedQty - po.receivedQty;
    setFeedback({
      type: "success",
      text: `Received +${rem} Raw units from ${po.poNumber} (${po.sellerName}).`,
    });
  }


  // When a Set variant (e.g. D-1020-SET or "Set of 2") is selected, apply equal qty to each component variant
  function getSetComponentVariants(prod: typeof product, activeVar: typeof selectedVariant) {
    if (!prod || !activeVar) return [];
    const isSet =
      /\bSET\b/i.test(activeVar.scanCode) ||
      /\bset\s+of\b/i.test(activeVar.label);
    if (!isSet) return [activeVar];

    const singles = prod.variants.filter(
      (v) =>
        v.id !== activeVar.id &&
        !/\bSET\b/i.test(v.scanCode) &&
        !/\bset\s+of\b/i.test(v.label)
    );
    return singles.length > 0 ? singles : [activeVar];
  }

  async function handleConfirm() {
    if (!product || !selectedVariant || saving) return;
    if (!Number.isInteger(quantity) || quantity < 1) {
      setFeedback({
        type: "error",
        text: "Enter a whole number greater than 0.",
      });
      return;
    }

    // If logging Raw Inward, create a real Received PO record so it syncs with the PO Inward dashboard!
    if (stage === "raw" && action === "in") {
      setSaving(true);
      setFeedback(null);
      const todayIso = new Date().toISOString().slice(0, 10);
      const poRes = await createPurchaseOrders({
        poNumber: poNumberInput.trim() || undefined,
        sellerName: poVendor.trim() || "Workshop / Artisan",
        orderType: "Bulk Restock",
        orderDate: todayIso,
        initialStatus: "Received",
        receivedDate: todayIso,
        note: note.trim() || undefined,
        items: getSetComponentVariants(product, selectedVariant).map((tv) => ({
          category: "Product" as const,
          productHandle: product.handle,
          itemName: product.title,
          variantId: tv.id,
          variantLabel: tv.label,
          sku: tv.scanCode,
          orderedQty: quantity,
          receivedQty: quantity,
        })),
      });
      setSaving(false);

      if (!poRes.ok) {
        setFeedback({
          type: "error",
          text: poRes.error || "Failed to log PO Inward.",
        });
        return;
      }

      if (poRes.stock) setStockMap(poRes.stock);
      if (poRes.movements) setMovements(poRes.movements);
      if (poRes.purchaseOrders) setPurchaseOrders(poRes.purchaseOrders);
      setQuantity(1);
      setNote("");
      setPoNumberInput("");
      setFeedback({
        type: "success",
        text: `Logged PO Inward (+${quantity} Raw) for ${selectedVariant.scanCode}.`,
      });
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

    const targets = getSetComponentVariants(product, selectedVariant);
    let lastRes: Awaited<ReturnType<typeof submitInventoryChange>> | null = null;
    for (const tv of targets) {
      const r = await submitInventoryChange({
        variant: tv,
        productTitle: product.title,
        action,
        stage,
        targetStage: action === "transfer" ? targetStage : undefined,
        quantity,
        reason,
        note: targets.length > 1 ? `Set ${selectedVariant.scanCode}${note ? " · " + note : ""}` : note,
      });
      if (!r.ok) {
        lastRes = r;
        break;
      }
      lastRes = r;
      if (r.balance) setStockMap((prev) => ({ ...prev, [tv.id]: r.balance! }));
      if (r.movement) setMovements((prev) => [r.movement!, ...prev]);
    }
    const res = lastRes || { ok: false, error: "Update failed." };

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
          ? `Dispatched / Out −${res.movement.quantity} from ${STAGE_META[stage].label} (${reason}).`
          : `Moved ${res.movement.quantity} from ${STAGE_META[stage].label} to ${STAGE_META[targetStage].label}.`;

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
          <a className="portal-logo" href="/">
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
              onClick={() => router.push("/")}
            >
              Staff Login
            </button>
          </div>
        </section>
      </main>
    );
  }

  const activeTotal =
    currentInventory.raw +
    currentInventory.polish +
    currentInventory.rfd +
    currentInventory.rto;
  const activeStageBalance = currentInventory[stage];
  const projectedBalance =
    action === "in"
      ? activeStageBalance + quantity
      : Math.max(0, activeStageBalance - quantity);
  const insufficientStock =
    (action === "out" || action === "transfer") && quantity > activeStageBalance;

  const transferOptions = TRANSFER_OPTIONS_BY_STAGE[stage] || [];

  return (
    <main className="portal-page">
      <header className="portal-header">
        <a className="portal-logo" href="/">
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
            <span className="portal-eyebrow">
              PRODUCT LANDING · {product.shortCode}
            </span>
            <h1>{product.title}</h1>
            <p>
              Manage separate Raw, Polish, RFD, Reject, and RTO stock per SKU
              variant.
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
              <span>
                {product.variants.length} SKU VARIANT
                {product.variants.length > 1 ? "S" : ""}
              </span>
              <span>·</span>
              <span>ACTIVE STOCK: {activeTotal}</span>
              {currentInventory.reject > 0 && (
                <>
                  <span>·</span>
                  <span style={{ color: "#9c3d30" }}>
                    REJECTED: {currentInventory.reject}
                  </span>
                </>
              )}
            </div>
          </div>
        </section>

        {/* VARIANT SWITCHER BY SKU */}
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
                        <span>Raw:{vStock.raw}</span>
                        <span>Pol:{vStock.polish}</span>
                        <span className="pill-rfd">RFD:{vStock.rfd}</span>
                        {vStock.rto > 0 && (
                          <span className="pill-rto">RTO:{vStock.rto}</span>
                        )}
                        {vStock.reject > 0 && (
                          <span className="pill-rej">Rej:{vStock.reject}</span>
                        )}
                      </div>
                    </div>
                    {isSelected && <span className="variant-check">✓</span>}
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* 3 MAIN PRODUCTION STAGE CARDS: RAW / POLISH / RFD */}
        <section className="stage-cards-grid" aria-label="Stock by stage">
          {(["raw", "polish", "rfd"] as StageKey[]).map((key) => {
            const count = currentInventory[key];
            const isActive = stage === key;
            return (
              <button
                key={key}
                type="button"
                className={`stage-card stage-card-${key} ${isActive ? "active" : ""}`}
                onClick={() => selectStageCard(key)}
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

        {/* SECONDARY ROW: RTO INVENTORY & REJECT INVENTORY */}
        <div className="secondary-buckets-grid">
          <button
            type="button"
            className={`bucket-strip-card bucket-rto ${stage === "rto" ? "active" : ""}`}
            onClick={() => selectStageCard("rto")}
          >
            <div className="bucket-strip-left">
              <span className="bucket-dot dot-rto" />
              <div>
                <strong>RTO Inventory</strong>
                <small>Courier returns awaiting QC</small>
              </div>
            </div>
            <div className="bucket-strip-right">
              <strong>{currentInventory.rto}</strong>
              <span>{stage === "rto" ? "SELECTED" : "MANAGE"}</span>
            </div>
          </button>

          <button
            type="button"
            className={`bucket-strip-card bucket-reject ${stage === "reject" ? "active" : ""}`}
            onClick={() => selectStageCard("reject")}
          >
            <div className="bucket-strip-left">
              <span className="bucket-dot dot-reject" />
              <div>
                <strong>Reject Inventory</strong>
                <small>Defective / rejected units</small>
              </div>
            </div>
            <div className="bucket-strip-right">
              <strong>{currentInventory.reject}</strong>
              <span>{stage === "reject" ? "SELECTED" : "MANAGE"}</span>
            </div>
          </button>
        </div>

        {/* STAGE-LOCKED INVENTORY MOVEMENT PANEL */}
        <section className="portal-panel operation-panel">
          <div className="section-heading">
            <div>
              <span className="portal-eyebrow">
                {STAGE_META[stage].short} STAGE · {selectedVariant.scanCode}
              </span>
              <h2>
                {stage === "raw"
                  ? "Move Raw or log PO Inward"
                  : stage === "polish"
                    ? "Move Polish to RFD or rework"
                    : stage === "rfd"
                      ? "Dispatch, showroom, or return RFD"
                      : stage === "rto"
                        ? "Receive or QC route RTO stock"
                        : "Manage Reject stock"}
              </h2>
            </div>
            <span className="section-note">
              {STAGE_META[stage].short}: {activeStageBalance}
            </span>
          </div>

          {/* STAGE-SPECIFIC ACTION TABS */}
          {stage === "raw" && (
            <div className="operation-tabs two-tabs">
              <button
                type="button"
                className={action === "transfer" ? "active" : ""}
                onClick={() => handleActionTabChange("transfer")}
              >
                Move / Reject Raw
              </button>
              <button
                type="button"
                className={action === "in" ? "active tab-in" : ""}
                onClick={() => handleActionTabChange("in")}
              >
                + PO Inward (Raw In)
              </button>
            </div>
          )}

          {stage === "polish" && (
            <div className="stage-rule-banner">
              Polish stock can only move forward to <strong>RFD</strong>, go
              back for <strong>Repolish (Raw)</strong>, or move to{" "}
              <strong>Reject</strong>. Dispatch is locked until RFD.
            </div>
          )}

          {stage === "rfd" && (
            <div className="operation-tabs three-tabs">
              <button
                type="button"
                className={action === "out" ? "active tab-out" : ""}
                onClick={() => handleActionTabChange("out")}
              >
                − Dispatch / Out
              </button>
              <button
                type="button"
                className={action === "transfer" ? "active" : ""}
                onClick={() => handleActionTabChange("transfer")}
              >
                Send Back / Reject
              </button>
              <button
                type="button"
                className={action === "in" ? "active tab-in" : ""}
                onClick={() => handleActionTabChange("in")}
              >
                + Return In
              </button>
            </div>
          )}

          {stage === "rto" && (
            <div className="operation-tabs two-tabs">
              <button
                type="button"
                className={action === "transfer" ? "active" : ""}
                onClick={() => handleActionTabChange("transfer")}
              >
                Route RTO (RFD / Polish / Reject)
              </button>
              <button
                type="button"
                className={action === "in" ? "active tab-in" : ""}
                onClick={() => handleActionTabChange("in")}
              >
                + Receive RTO In
              </button>
            </div>
          )}

          {stage === "reject" && (
            <div className="operation-tabs two-tabs">
              <button
                type="button"
                className={action === "transfer" ? "active" : ""}
                onClick={() => handleActionTabChange("transfer")}
              >
                Recover / Rework
              </button>
              <button
                type="button"
                className={action === "out" ? "active tab-out" : ""}
                onClick={() => handleActionTabChange("out")}
              >
                − Scrap / Write-Off
              </button>
            </div>
          )}

          {/* OPEN INCOMING POs FOR THIS SKU WHEN ON RAW + PO INWARD */}
          {stage === "raw" && action === "in" && openPOsForVariant.length > 0 && (
            <div
              style={{
                marginBottom: 16,
                padding: 14,
                borderRadius: 14,
                border: "1px solid #d5dcc8",
                background: "#f3f6ed",
              }}
            >
              <span className="portal-eyebrow" style={{ marginBottom: 8 }}>
                OPEN INCOMING POS FOR {selectedVariant.scanCode}
              </span>
              <div style={{ display: "grid", gap: 8 }}>
                {openPOsForVariant.map((po) => {
                  const rem = po.orderedQty - po.receivedQty;
                  return (
                    <div
                      key={po.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 10,
                        padding: "10px 12px",
                        borderRadius: 10,
                        background: "#fff",
                        border: "1px solid #e4e6dc",
                      }}
                    >
                      <div>
                        <strong style={{ fontSize: 12.5 }}>
                          {po.poNumber} · {po.sellerName}
                        </strong>
                        <div style={{ fontSize: 11, color: "#686a5e" }}>
                          Ordered: {po.orderedQty} · Received: {po.receivedQty}{" "}
                          (Remaining: {rem})
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleReceiveExistingPO(po)}
                        style={{
                          height: 36,
                          padding: "0 12px",
                          borderRadius: 9,
                          border: 0,
                          background: "#455c2b",
                          color: "#fff",
                          fontSize: 11.5,
                          fontWeight: 600,
                          cursor: "pointer",
                          whiteSpace: "nowrap",
                        }}
                      >
                        Receive +{rem}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* PO VENDOR + PO NUMBER FIELDS WHEN ON RAW + PO INWARD */}
          {stage === "raw" && action === "in" && (
            <div className="spec-grid" style={{ marginBottom: 4 }}>
              <label className="field-label">
                SELLER / VENDOR NAME
                <input
                  type="text"
                  className="portal-text-input"
                  placeholder="e.g. Shree Ram Stone Art"
                  value={poVendor}
                  onChange={(e) => setPoVendor(e.target.value)}
                />
              </label>

              <label className="field-label">
                PO NUMBER (AUTO IF BLANK)
                <input
                  type="text"
                  className="portal-text-input"
                  placeholder="e.g. PO-105"
                  value={poNumberInput}
                  onChange={(e) => setPoNumberInput(e.target.value)}
                />
              </label>
            </div>
          )}

          {/* DESTINATION CARDS WHEN MOVING STAGE */}
          {action === "transfer" && (
            <div className="transfer-choice-block">
              <span className="portal-eyebrow" style={{ marginBottom: 8 }}>
                CHOOSE DESTINATION
              </span>
              <div className="transfer-choice-grid">
                {transferOptions.map((opt) => {
                  const isPicked = targetStage === opt.target;
                  return (
                    <button
                      key={opt.target}
                      type="button"
                      className={`transfer-choice-card tone-${opt.tone} ${
                        isPicked ? "selected" : ""
                      }`}
                      onClick={() => handleTransferTargetPick(opt)}
                    >
                      <div className="transfer-choice-head">
                        <strong>{opt.title}</strong>
                        <span className="transfer-target-count">
                          {STAGE_META[opt.target].short}:{" "}
                          {currentInventory[opt.target]}
                        </span>
                      </div>
                      <small>{opt.subtitle}</small>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* REASON SELECTOR (HIDDEN ON RAW PO INWARD SINCE PO FIELDS REPLACE IT) */}
          {!(stage === "raw" && action === "in") && (
            <div className="spec-grid single-col-reason">
              <label className="field-label">
                REASON
                <select
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                >
                  {activeReasons.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}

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
            OPTIONAL NOTE (ORDER ID / AWB / ARTISAN)
            <input
              type="text"
              className="portal-text-input"
              placeholder="e.g. Order #1284, AWB 1492..., or Polish Batch B"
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
                  ? `${STAGE_META[stage].label} to ${STAGE_META[targetStage].label}`
                  : `${STAGE_META[stage].label} Stock`}
              </span>
              <strong>
                {action === "transfer"
                  ? `${currentInventory[stage]} to ${Math.max(
                      0,
                      currentInventory[stage] - quantity
                    )}  |  ${currentInventory[targetStage]} to ${
                      currentInventory[targetStage] + quantity
                    }`
                  : `${activeStageBalance} to ${projectedBalance}`}
              </strong>
            </div>
          </div>

          <button
            type="button"
            className={`portal-confirm ${
              action === "transfer" && targetStage === "reject"
                ? "btn-reject"
                : ""
            }`}
            disabled={saving || insufficientStock}
            onClick={handleConfirm}
          >
            {saving
              ? "SAVING…"
              : stage === "raw" && action === "in"
                ? `LOG PO INWARD (+${quantity} RAW)`
                : action === "in"
                  ? `CONFIRM +${quantity} ${STAGE_META[stage].short} IN`
                  : action === "out"
                    ? `CONFIRM −${quantity} ${STAGE_META[stage].short} OUT (${reason.toUpperCase()})`
                    : targetStage === "reject"
                      ? `REJECT ${quantity} ${STAGE_META[stage].short} TO REJECT INVENTORY`
                      : `MOVE ${quantity} ${STAGE_META[stage].short} TO ${STAGE_META[targetStage].short}`}
          </button>

          {insufficientStock && (
            <p className="portal-message error" role="alert">
              Not enough stock in {STAGE_META[stage].label} (available:{" "}
              {activeStageBalance}).
            </p>
          )}
          {feedback && (
            <p className={`portal-message ${feedback.type}`} role="status">
              {feedback.text}
            </p>
          )}

          <p className="local-note">
            Sync mode: <strong>{storageMode}</strong> — updates reflect live in
            the Workspace Dashboard.
          </p>
        </section>

        {/* RECENT MOVEMENTS FOR THIS SKU */}
        {recentForVariant.length > 0 && (
          <section className="recent-movements">
            <div className="section-heading">
              <div>
                <span className="portal-eyebrow">
                  HISTORY FOR {selectedVariant.scanCode}
                </span>
                <h2>Recent movements</h2>
              </div>
              <span className="section-note">
                {recentForVariant.length} LOGS
              </span>
            </div>

            {recentForVariant.map((mv) => (
              <div className="movement-row" key={mv.id}>
                <div>
                  <strong>
                    {mv.action === "in"
                      ? `Inventory In · ${STAGE_META[mv.stage]?.label || mv.stage}`
                      : mv.action === "out"
                        ? `Inventory Out · ${STAGE_META[mv.stage]?.label || mv.stage}`
                        : `Moved ${STAGE_META[mv.stage]?.label || mv.stage} to ${
                            STAGE_META[mv.targetStage || "polish"]?.label ||
                            mv.targetStage
                          }`}
                  </strong>
                  <span>
                    {mv.reason}
                    {mv.note ? ` — ${mv.note}` : ""}
                  </span>
                  <small>
                    {formatTime(mv.timestamp)} · After: Raw:
                    {mv.balanceAfter.raw} / Pol:{mv.balanceAfter.polish} / RFD:
                    {mv.balanceAfter.rfd ?? 0} / Rej:
                    {mv.balanceAfter.reject ?? 0} / RTO:
                    {mv.balanceAfter.rto ?? 0}
                  </small>
                </div>
                <b
                  style={{
                    color:
                      mv.targetStage === "reject" || mv.action === "out"
                        ? "#a34e40"
                        : mv.action === "in"
                          ? "#52613d"
                          : "#3b4d34",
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
            <button type="submit">Go</button>
          </form>
        </div>
      </div>

      <footer className="portal-bottom">
        <span>MÂZIA HOME</span>
        <span>·</span>
        <span>RAW / POLISH / RFD / REJECT / RTO</span>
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
