"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  getAllProducts,
  type CatalogProduct,
  type CatalogVariant,
  type InventoryMovement,
  type PurchaseOrder,
  type StageKey,
  type VariantInventory,
} from "../../lib/catalog";
import {
  fetchInventorySnapshot,
  INVENTORY_CHANNEL_NAME,
  MOVEMENTS_CACHE_KEY,
  PO_CACHE_KEY,
  readLocalInventoryCache,
  resolveVariantStock,
  STOCK_CACHE_KEY,
  type LiveSyncMessage,
} from "../../lib/inventoryClient";
import BarcodeStudio from "./BarcodeStudio";
import POInwardView from "./POInwardView";
import "./workspace-upgrades.css";

type SearchResult = {
  product: CatalogProduct;
  variant: CatalogVariant | null;
  matchType: string;
  matchedValue: string;
};

type StageCardConfig = {
  key: StageKey;
  title: string;
  subtitle: string;
};

const STAGE_CARDS: StageCardConfig[] = [
  { key: "raw", title: "RAW STOCK", subtitle: "Workshop unfinished" },
  { key: "polish", title: "POLISH STOCK", subtitle: "In polishing & finishing" },
  { key: "rfd", title: "RFD STOCK", subtitle: "Ready for dispatch" },
  { key: "reject", title: "REJECT STOCK", subtitle: "Defective / rejected" },
  { key: "rto", title: "RTO STOCK", subtitle: "Return to origin · QC" },
];

const products = getAllProducts();

const sections = [
  { id: "overview", label: "Overview", mobileLabel: "Overview", icon: "◫" },
  { id: "po-inward", label: "PO Inward", mobileLabel: "PO Inward", icon: "⊞" },
  { id: "products", label: "Products & Stock", mobileLabel: "Stock", icon: "▦" },
  { id: "barcodes", label: "Barcode & QR Studio", mobileLabel: "Labels", icon: "▥" },
  { id: "activity", label: "Activity Log", mobileLabel: "Activity", icon: "≡" },
];

export default function Workspace() {
  const router = useRouter();
  const [authChecked, setAuthChecked] = useState(false);
  const [staffEmail, setStaffEmail] = useState("MAZIA Staff");

  const [active, setActive] = useState("overview");
  const [search, setSearch] = useState("");
  const [selectedProduct, setSelectedProduct] = useState<CatalogProduct | null>(
    null
  );
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(
    null
  );
  const [stockMap, setStockMap] = useState<Record<string, VariantInventory>>({});
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [syncMode, setSyncMode] = useState<string>("loading");

  const [activeStageDrill, setActiveStageDrill] = useState<StageKey | null>(
    null
  );
  const [drillOnlyInStock, setDrillOnlyInStock] = useState<boolean>(true);
  const [drillSearch, setDrillSearch] = useState<string>("");
  const [recentlyUpdatedIds, setRecentlyUpdatedIds] = useState<
    Record<string, number>
  >({});

  const drillPanelRef = useRef<HTMLDivElement>(null);

  // Auth gate: prevent jumping from scanner/QR directly into admin dashboard without signing in on /
  useEffect(() => {
    try {
      const rawSession = sessionStorage.getItem("mazia_staff_session");
      if (!rawSession) {
        router.replace("/");
        return;
      }
      const parsed = JSON.parse(rawSession);
      if (parsed?.email) setStaffEmail(parsed.email);
      setAuthChecked(true);
    } catch {
      router.replace("/");
    }
  }, [router]);

  function handleSignOut() {
    try {
      sessionStorage.removeItem("mazia_staff_session");
    } catch {
      // Ignore
    }
    router.push("/");
  }

  const markVariantUpdated = useCallback((variantId: string) => {
    setRecentlyUpdatedIds((prev) => ({ ...prev, [variantId]: Date.now() }));
    setTimeout(() => {
      setRecentlyUpdatedIds((prev) => {
        const next = { ...prev };
        delete next[variantId];
        return next;
      });
    }, 4500);
  }, []);

  const refreshInventory = useCallback(async () => {
    const snap = await fetchInventorySnapshot();
    setStockMap((prev) => {
      for (const [vid, inv] of Object.entries(snap.stock)) {
        const old = prev[vid];
        if (
          old &&
          (old.raw !== inv.raw ||
            old.polish !== inv.polish ||
            old.rfd !== inv.rfd ||
            old.reject !== inv.reject ||
            old.rto !== inv.rto)
        ) {
          markVariantUpdated(vid);
        }
      }
      return snap.stock;
    });
    setMovements(snap.movements);
    setPurchaseOrders(snap.purchaseOrders || []);
    setSyncMode(snap.mode);
  }, [markVariantUpdated]);

  useEffect(() => {
    if (!authChecked) return;
    refreshInventory();

    let bc: BroadcastChannel | null = null;
    try {
      if (typeof window !== "undefined" && "BroadcastChannel" in window) {
        bc = new BroadcastChannel(INVENTORY_CHANNEL_NAME);
        bc.onmessage = (event: MessageEvent<LiveSyncMessage>) => {
          if (event.data?.type === "INVENTORY_UPDATED") {
            setStockMap(event.data.stock);
            setMovements(event.data.movements);
            if (event.data.purchaseOrders) {
              setPurchaseOrders(event.data.purchaseOrders);
            }
            if (event.data.variantId) {
              markVariantUpdated(event.data.variantId);
            }
          }
        };
      }
    } catch {
      // Ignore
    }

    function onStorage(e: StorageEvent) {
      if (
        e.key === STOCK_CACHE_KEY ||
        e.key === MOVEMENTS_CACHE_KEY ||
        e.key === PO_CACHE_KEY
      ) {
        const snap = readLocalInventoryCache();
        setStockMap(snap.stock);
        setMovements(snap.movements);
        setPurchaseOrders(snap.purchaseOrders || []);
      }
    }

    function onVisibilityOrFocus() {
      if (document.visibilityState === "visible") {
        refreshInventory();
      }
    }

    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", onVisibilityOrFocus);
    document.addEventListener("visibilitychange", onVisibilityOrFocus);

    const pollTimer = setInterval(() => {
      if (document.visibilityState === "visible") {
        refreshInventory();
      }
    }, 4000);

    return () => {
      if (bc) bc.close();
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onVisibilityOrFocus);
      document.removeEventListener("visibilitychange", onVisibilityOrFocus);
      clearInterval(pollTimer);
    };
  }, [authChecked, refreshInventory, markVariantUpdated]);

  const totals = useMemo(() => {
    let totalVariants = 0;
    let rawTotal = 0;
    let polishTotal = 0;
    let rfdTotal = 0;
    let rejectTotal = 0;
    let rtoTotal = 0;
    let readySkus = 0;

    const skuCounts: Record<StageKey, number> = {
      raw: 0,
      polish: 0,
      rfd: 0,
      reject: 0,
      rto: 0,
    };

    products.forEach((p) => {
      p.variants.forEach((v) => {
        totalVariants += 1;
        if (v.hasRealSku) readySkus += 1;
        const inv = resolveVariantStock(stockMap, v);
        rawTotal += inv.raw;
        polishTotal += inv.polish;
        rfdTotal += inv.rfd;
        rejectTotal += inv.reject;
        rtoTotal += inv.rto;

        if (inv.raw > 0) skuCounts.raw += 1;
        if (inv.polish > 0) skuCounts.polish += 1;
        if (inv.rfd > 0) skuCounts.rfd += 1;
        if (inv.reject > 0) skuCounts.reject += 1;
        if (inv.rto > 0) skuCounts.rto += 1;
      });
    });

    return {
      totalVariants,
      readySkus,
      byStage: {
        raw: rawTotal,
        polish: polishTotal,
        rfd: rfdTotal,
        reject: rejectTotal,
        rto: rtoTotal,
      } as Record<StageKey, number>,
      skuCounts,
    };
  }, [stockMap]);

  function handleStageCardClick(stageKey: StageKey) {
    if (activeStageDrill === stageKey) {
      setActiveStageDrill(null);
      return;
    }
    setActiveStageDrill(stageKey);
    setDrillSearch("");
    setDrillOnlyInStock(totals.byStage[stageKey] > 0);
    setTimeout(() => {
      drillPanelRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    }, 60);
  }

  const drillItems = useMemo(() => {
    if (!activeStageDrill) return [];
    const q = drillSearch.trim().toLowerCase();

    const rows: {
      product: CatalogProduct;
      variant: CatalogVariant;
      inventory: VariantInventory;
      stageQty: number;
    }[] = [];

    products.forEach((product) => {
      product.variants.forEach((variant) => {
        const inventory = resolveVariantStock(stockMap, variant);
        const stageQty = inventory[activeStageDrill];

        if (drillOnlyInStock && stageQty <= 0) return;

        if (q) {
          const hit =
            product.title.toLowerCase().includes(q) ||
            product.shortCode.toLowerCase().includes(q) ||
            variant.scanCode.toLowerCase().includes(q) ||
            variant.label.toLowerCase().includes(q) ||
            variant.finish.toLowerCase().includes(q);
          if (!hit) return;
        }

        rows.push({ product, variant, inventory, stageQty });
      });
    });

    rows.sort((a, b) => b.stageQty - a.stageQty);
    return rows;
  }, [activeStageDrill, drillSearch, drillOnlyInStock, stockMap]);

  const searchResults = useMemo((): SearchResult[] => {
    const query = search.trim().toLowerCase();
    if (!query) return [];
    const results: SearchResult[] = [];

    products.forEach((product) => {
      const productMatch =
        product.title.toLowerCase().includes(query) ||
        product.handle.toLowerCase().includes(query) ||
        product.shortCode.toLowerCase().includes(query) ||
        product.finish.toLowerCase().includes(query);

      if (productMatch) {
        results.push({
          product,
          variant: null,
          matchType: "PRODUCT",
          matchedValue: `${product.shortCode} · ${product.finish}`,
        });
      }

      product.variants.forEach((variant) => {
        if (
          variant.scanCode.toLowerCase().includes(query) ||
          variant.label.toLowerCase().includes(query) ||
          variant.finish.toLowerCase().includes(query)
        ) {
          results.push({
            product,
            variant,
            matchType: variant.hasRealSku ? "SKU" : "AUTO",
            matchedValue: variant.scanCode,
          });
        }
      });
    });

    return results.slice(0, 12);
  }, [search]);

  function navigate(section: string) {
    setActive(section);
    setSelectedProduct(null);
    setSelectedVariantId(null);
    setSearch("");
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }

  function openSearchResult(result: SearchResult) {
    setActive("products");
    setSelectedProduct(result.product);
    setSelectedVariantId(result.variant?.id ?? null);
    setSearch("");
  }

  function exportActivityCsv() {
    const headers = [
      "Timestamp",
      "SKU",
      "Product",
      "Variant",
      "Action",
      "Stage",
      "Target Stage",
      "Qty",
      "Reason",
      "Note",
      "Raw After",
      "Polish After",
      "RFD After",
      "Reject After",
      "RTO After",
    ];
    const rows = movements.map((m) => [
      m.timestamp,
      m.sku,
      m.productTitle,
      m.variantLabel,
      m.action,
      m.stage,
      m.targetStage || "",
      String(m.quantity),
      m.reason,
      m.note || "",
      String(m.balanceAfter.raw),
      String(m.balanceAfter.polish),
      String(m.balanceAfter.rfd ?? 0),
      String(m.balanceAfter.reject ?? 0),
      String(m.balanceAfter.rto ?? 0),
    ]);
    const csv = [headers, ...rows]
      .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(","))
      .join("\n");

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `mazia-inventory-log-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (!authChecked) {
    return (
      <main
        style={{
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          background: "#f5f3ed",
          color: "#77786c",
          fontSize: 12,
          letterSpacing: "1.4px",
        }}
      >
        VERIFYING ACCESS…
      </main>
    );
  }

  const activeStageMeta = activeStageDrill
    ? STAGE_CARDS.find((c) => c.key === activeStageDrill) || null
    : null;

  return (
    <main className="workspace">
      {/* MOBILE STICKY TOPBAR */}
      <div className="mobile-topbar">
        <div className="mobile-topbar-logo">
          MÂZIA<span>.</span>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <a className="mobile-scan-pill" href="/scan">
            <span>⌖</span> Scan Tag
          </a>
          <button
            type="button"
            onClick={handleSignOut}
            style={{
              height: 36,
              padding: "0 11px",
              borderRadius: 999,
              border: "1px solid #dcdad0",
              background: "#fff",
              color: "#43463b",
              fontSize: 11,
              fontWeight: 600,
            }}
          >
            Sign Out
          </button>
        </div>
      </div>

      {/* DESKTOP STICKY SIDEBAR */}
      <aside className="workspace-sidebar">
        <div className="workspace-logo">
          MÂZIA<span>.</span>
        </div>
        <p className="sidebar-caption">INTERNAL OPERATIONS</p>

        <div className="sidebar-section-label">WORKSPACE</div>

        <nav className="workspace-nav">
          {sections.map((item) => (
            <button
              key={item.id}
              className={`nav-item ${active === item.id ? "active" : ""}`}
              onClick={() => navigate(item.id)}
            >
              <span className="nav-icon">{item.icon}</span>
              {item.label}
            </button>
          ))}
          <a
            className="nav-item"
            href="/scan"
            style={{ textDecoration: "none" }}
          >
            <span className="nav-icon">⌖</span>
            Open Scanner
          </a>
        </nav>

        <div className="sidebar-bottom">
          <div className="staff-avatar">M</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <strong
              style={{
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {staffEmail}
            </strong>
            <span>{syncMode.toUpperCase()}</span>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            style={{
              border: "1px solid #d5d3c8",
              background: "#fff",
              borderRadius: 6,
              padding: "5px 8px",
              fontSize: 10,
              fontWeight: 600,
              color: "#4a4d41",
            }}
          >
            Exit
          </button>
        </div>
      </aside>

      <section className="workspace-main">
        <header className="workspace-header">
          <div className="header-page-title">
            <span className="header-eyebrow">MAZIA HOME / OPERATIONS</span>
            <h1>{sections.find((s) => s.id === active)?.label}</h1>
          </div>

          <div className="header-tools">
            <div className="global-search">
              <span className="global-search-icon">⌕</span>

              <input
                type="search"
                placeholder="Search products, SKUs..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Search all products and SKUs"
              />

              {search && (
                <button
                  className="global-search-clear"
                  onClick={() => setSearch("")}
                  aria-label="Clear search"
                >
                  ×
                </button>
              )}

              {search.trim() && (
                <div className="global-search-results">
                  <div className="search-results-heading">
                    <span>SEARCH RESULTS</span>
                    <span>{searchResults.length} MATCHES</span>
                  </div>

                  {searchResults.length === 0 ? (
                    <div className="search-no-results">
                      <strong>No matches found.</strong>
                      <span>Try a product name, SKU, finish, or short code.</span>
                    </div>
                  ) : (
                    searchResults.map((result, index) => (
                      <button
                        className="global-search-result"
                        key={`${result.product.handle}-${result.variant?.id ?? "p"}-${index}`}
                        onClick={() => openSearchResult(result)}
                      >
                        <div className="search-result-image">
                          {result.variant?.image || result.product.image ? (
                            <img
                              src={
                                result.variant?.image ||
                                result.product.image ||
                                ""
                              }
                              alt={result.product.title}
                            />
                          ) : (
                            <span>—</span>
                          )}
                        </div>

                        <div className="search-result-info">
                          <strong>{result.product.title}</strong>
                          <span>
                            {result.variant
                              ? result.variant.label
                              : result.product.finish}
                          </span>
                          <small>{result.matchedValue}</small>
                        </div>

                        <span className="search-result-type">
                          {result.matchType}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              className="secondary-action refresh-stock-btn"
              onClick={refreshInventory}
            >
              ↻ Refresh
            </button>
          </div>
        </header>

        {active === "overview" && (
          <>
            <div className="welcome-section">
              <div>
                <h2>Inventory Overview.</h2>
                <p>
                  Tap any stage card below to inspect its live product list —
                  counts update automatically as stock moves.
                </p>
              </div>
              <span className="live-sync-pill">
                <i /> LIVE SYNC · {products.length} ITEMS / {totals.totalVariants}{" "}
                SKUS
              </span>
            </div>

            {/* 5 CLICKABLE STAGE KPI BUTTONS: RAW / POLISH / RFD / REJECT / RTO */}
            <div
              className="overview-cards five-stage-cards"
              role="group"
              aria-label="Inventory stages"
            >
              {STAGE_CARDS.map((card) => {
                const count = totals.byStage[card.key];
                const skuCount = totals.skuCounts[card.key];
                const isSelected = activeStageDrill === card.key;
                return (
                  <button
                    key={card.key}
                    type="button"
                    className={`stage-kpi-btn kpi-${card.key} ${
                      isSelected ? "active" : ""
                    }`}
                    onClick={() => handleStageCardClick(card.key)}
                  >
                    <div>
                      <div className="kpi-card-top">
                        <span>{card.title}</span>
                        <i className={`kpi-dot dot-${card.key}`} />
                      </div>
                      <strong>{count}</strong>
                      <small>
                        {card.subtitle} · {skuCount} SKU
                        {skuCount === 1 ? "" : "s"}
                      </small>
                    </div>
                    <div className="kpi-card-cta">
                      <span>{isSelected ? "VIEWING LIST" : "VIEW PRODUCTS"}</span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* LIVE DRILL-DOWN LIST FOR THE CLICKED STAGE */}
            {activeStageDrill && activeStageMeta && (
              <section
                className="stage-drilldown-panel"
                ref={drillPanelRef}
                aria-label={`${activeStageMeta.title} products`}
              >
                <div className="drilldown-header">
                  <div className="drilldown-title-block">
                    <span className="panel-eyebrow">
                      LIVE STAGE BREAKDOWN ·{" "}
                      {totals.byStage[activeStageDrill]} TOTAL UNITS
                    </span>
                    <h2>
                      {activeStageMeta.title} ({drillItems.length} SKU
                      {drillItems.length === 1 ? "" : "s"})
                    </h2>
                    <p>
                      {activeStageMeta.subtitle}. Updates live whenever stock is
                      moved via Update Stock or QR scan.
                    </p>
                  </div>

                  <div className="drilldown-controls">
                    <input
                      type="search"
                      className="drilldown-search"
                      placeholder="Filter SKU, product, finish..."
                      value={drillSearch}
                      onChange={(e) => setDrillSearch(e.target.value)}
                    />
                    <button
                      type="button"
                      className={`drilldown-filter-btn ${
                        drillOnlyInStock ? "active" : ""
                      }`}
                      onClick={() => setDrillOnlyInStock((v) => !v)}
                    >
                      {drillOnlyInStock
                        ? `In Stock Only (${totals.skuCounts[activeStageDrill]})`
                        : `Showing All (${totals.totalVariants})`}
                    </button>
                    <button
                      type="button"
                      className="drilldown-close-btn"
                      onClick={() => setActiveStageDrill(null)}
                    >
                      Close ×
                    </button>
                  </div>
                </div>

                {totals.byStage[activeStageDrill] === 0 && (
                  <div className="drilldown-empty-note">
                    Currently <strong>0 units</strong> in{" "}
                    {activeStageMeta.title}. Showing all SKUs below — click{" "}
                    <strong>Update Stock</strong> on any SKU to add or move
                    units and watch this list update live.
                  </div>
                )}

                {drillItems.length === 0 ? (
                  <div className="drilldown-empty-note">
                    No matching SKUs found. Try clearing the search filter or
                    toggling <strong>Showing All</strong>.
                  </div>
                ) : (
                  <div className="drilldown-list">
                    {drillItems.map(({ product, variant, inventory, stageQty }) => {
                      const isUpdated = Boolean(recentlyUpdatedIds[variant.id]);
                      return (
                        <div
                          className={`drilldown-item-row ${
                            isUpdated ? "just-updated" : ""
                          }`}
                          key={variant.id}
                        >
                          <div className="drilldown-item-main">
                            <div className="drilldown-thumb">
                              {variant.image ? (
                                <img
                                  src={variant.image}
                                  alt={variant.label}
                                  loading="lazy"
                                />
                              ) : (
                                <span>—</span>
                              )}
                            </div>

                            <div className="drilldown-meta">
                              <strong>
                                {product.title} — {variant.label}
                              </strong>
                              <span>
                                SKU: <strong>{variant.scanCode}</strong> ·
                                Finish: {variant.finish} · {product.material}
                              </span>
                              <small>
                                <span
                                  className="stage-pill-group"
                                  style={{ marginTop: 4 }}
                                >
                                  <span className="stage-pill stage-raw">
                                    Raw: {inventory.raw}
                                  </span>
                                  <span className="stage-pill stage-polish">
                                    Polish: {inventory.polish}
                                  </span>
                                  <span className="stage-pill stage-rfd">
                                    RFD: {inventory.rfd}
                                  </span>
                                  <span className="stage-pill stage-reject">
                                    Reject: {inventory.reject}
                                  </span>
                                  <span className="stage-pill stage-rto">
                                    RTO: {inventory.rto}
                                  </span>
                                </span>
                              </small>
                            </div>
                          </div>

                          <div className="drilldown-item-right">
                            <div className="drilldown-focus-count">
                              <strong>{stageQty}</strong>
                              <span>
                                {isUpdated
                                  ? "UPDATED"
                                  : activeStageDrill.toUpperCase()}
                              </span>
                            </div>

                            <a
                              className="open-landing-link"
                              href={`/p/${encodeURIComponent(
                                variant.scanCode
                              )}?stage=${activeStageDrill}`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Update Stock
                            </a>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            <div className="workspace-panel">
              <div>
                <span className="panel-eyebrow">QUICK WORKFLOW</span>
                <h2>Create Inward POs or print compact QR labels.</h2>
                <p>
                  Place bulk vendor purchase orders to bring Raw inventory in,
                  or generate minimal QR labels for phone scanning.
                </p>
              </div>

              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <button
                  className="primary-action"
                  onClick={() => navigate("po-inward")}
                >
                  Open PO Inward
                </button>
                <button
                  className="secondary-action"
                  onClick={() => navigate("barcodes")}
                >
                  Open Label Studio
                </button>
              </div>
            </div>
          </>
        )}

        {active === "po-inward" && (
          <POInwardView
            products={products}
            stockMap={stockMap}
            purchaseOrders={purchaseOrders}
            onDataUpdated={(payload) => {
              if (payload.stock) setStockMap(payload.stock);
              if (payload.movements) setMovements(payload.movements);
              if (payload.purchaseOrders)
                setPurchaseOrders(payload.purchaseOrders);
            }}
          />
        )}

        {active === "products" && (
          <div className="catalogue">
            <div className="catalogue-intro">
              <div>
                <span className="panel-eyebrow">LIVE STAGE INVENTORY</span>
                <h2>All products.</h2>
                <p>
                  Tap any product to inspect per-SKU Raw, Polish, RFD, Reject,
                  and RTO stock or open its mobile landing page.
                </p>
              </div>

              <span className="catalogue-count">
                {products.length} PRODUCTS
              </span>
            </div>

            {selectedProduct && (
              <div className="product-detail">
                <div className="detail-heading">
                  <div>
                    <span className="panel-eyebrow">
                      {selectedProduct.shortCode} ·{" "}
                      {selectedProduct.material.toUpperCase()}
                    </span>
                    <h2>{selectedProduct.title}</h2>
                    <p>Default Finish: {selectedProduct.finish}</p>
                  </div>

                  <button
                    className="detail-close"
                    onClick={() => {
                      setSelectedProduct(null);
                      setSelectedVariantId(null);
                    }}
                  >
                    Close ×
                  </button>
                </div>

                <div className="variant-list">
                  {selectedProduct.variants.map((variant) => {
                    const inv = resolveVariantStock(stockMap, variant);
                    return (
                      <div
                        className={`variant-row ${
                          selectedVariantId === variant.id
                            ? "variant-row-highlight"
                            : ""
                        }`}
                        key={variant.id}
                      >
                        <div className="variant-row-top">
                          <div className="variant-image">
                            {variant.image ? (
                              <img
                                src={variant.image}
                                alt={variant.label}
                                loading="lazy"
                              />
                            ) : (
                              <span>—</span>
                            )}
                          </div>

                          <div className="variant-info">
                            <strong>{variant.label}</strong>
                            <span>SKU: {variant.scanCode}</span>
                            <span>Finish: {variant.finish}</span>
                          </div>
                        </div>

                        <div className="variant-row-bottom">
                          <div className="stage-pill-group">
                            <span className="stage-pill stage-raw">
                              Raw: {inv.raw}
                            </span>
                            <span className="stage-pill stage-polish">
                              Polish: {inv.polish}
                            </span>
                            <span className="stage-pill stage-rfd">
                              RFD: {inv.rfd}
                            </span>
                            <span className="stage-pill stage-reject">
                              Reject: {inv.reject}
                            </span>
                            <span className="stage-pill stage-rto">
                              RTO: {inv.rto}
                            </span>
                          </div>

                          <a
                            className="open-landing-link"
                            href={`/p/${encodeURIComponent(variant.scanCode)}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Update Stock
                          </a>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {!selectedProduct && (
              <div className="product-grid">
                {products.map((product) => {
                  const pTotals = product.variants.reduce(
                    (acc, v) => {
                      const inv = resolveVariantStock(stockMap, v);
                      return {
                        raw: acc.raw + inv.raw,
                        polish: acc.polish + inv.polish,
                        rfd: acc.rfd + inv.rfd,
                        reject: acc.reject + inv.reject,
                        rto: acc.rto + inv.rto,
                      };
                    },
                    { raw: 0, polish: 0, rfd: 0, reject: 0, rto: 0 }
                  );

                  return (
                    <button
                      key={product.handle}
                      className="product-card"
                      onClick={() => {
                        setSelectedProduct(product);
                        setSelectedVariantId(null);
                      }}
                    >
                      <div className="product-card-image">
                        {product.image ? (
                          <img
                            src={product.image}
                            alt={product.title}
                            loading="lazy"
                          />
                        ) : (
                          <span>No image</span>
                        )}

                        <span className="variant-count">
                          {product.variants.length} SKU
                          {product.variants.length > 1 ? "S" : ""}
                        </span>
                      </div>

                      <div className="product-card-info">
                        <span className="product-vendor">
                          {product.shortCode} · {product.finish}
                        </span>

                        <h3>{product.title}</h3>

                        <div className="product-card-footer">
                          <span>
                            R:{pTotals.raw} · P:{pTotals.polish} · RFD:
                            {pTotals.rfd}
                            {pTotals.rto > 0 ? ` · RTO:${pTotals.rto}` : ""}
                            {pTotals.reject > 0 ? ` · Rej:${pTotals.reject}` : ""}
                          </span>
                          <span>View</span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {active === "barcodes" && <BarcodeStudio products={products} />}

        {active === "activity" && (
          <div className="activity-panel">
            <div className="activity-toolbar">
              <div>
                <span className="panel-eyebrow">INVENTORY MOVEMENTS</span>
                <h2 style={{ margin: "6px 0 0", fontSize: 20 }}>
                  Recent Log ({movements.length})
                </h2>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  className="secondary-action"
                  onClick={refreshInventory}
                >
                  ↻ Refresh
                </button>
                <button
                  type="button"
                  className="primary-action"
                  onClick={exportActivityCsv}
                  disabled={movements.length === 0}
                >
                  Export CSV
                </button>
              </div>
            </div>

            {movements.length === 0 ? (
              <p style={{ color: "#7a7b6f", fontSize: 13 }}>
                No stock movements logged yet. Open any product&apos;s landing
                page or place an Inward PO to log inventory updates.
              </p>
            ) : (
              <div className="activity-table-wrap">
                <table className="activity-table">
                  <thead>
                    <tr>
                      <th>TIME</th>
                      <th>SKU / PRODUCT</th>
                      <th>ACTION</th>
                      <th>STAGE</th>
                      <th>QTY</th>
                      <th>REASON</th>
                      <th>AFTER</th>
                    </tr>
                  </thead>
                  <tbody>
                    {movements.map((mv) => (
                      <tr key={mv.id}>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {new Date(mv.timestamp).toLocaleString("en-IN", {
                            day: "2-digit",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </td>
                        <td>
                          <strong>{mv.sku}</strong>
                          <div style={{ fontSize: 11, color: "#6f7064" }}>
                            {mv.productTitle}
                          </div>
                        </td>
                        <td>
                          <span className={`activity-badge ${mv.action}`}>
                            {mv.action}
                          </span>
                        </td>
                        <td style={{ textTransform: "uppercase" }}>
                          {mv.action === "transfer"
                            ? `${mv.stage} to ${mv.targetStage}`
                            : mv.stage}
                        </td>
                        <td>
                          <strong>
                            {mv.action === "in"
                              ? "+"
                              : mv.action === "out"
                                ? "−"
                                : "⇄"}
                            {mv.quantity}
                          </strong>
                        </td>
                        <td>
                          {mv.reason}
                          {mv.note && (
                            <div style={{ fontSize: 11, color: "#777" }}>
                              {mv.note}
                            </div>
                          )}
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          R:{mv.balanceAfter.raw} · P:{mv.balanceAfter.polish} ·
                          RFD:{mv.balanceAfter.rfd ?? 0} · Rej:
                          {mv.balanceAfter.reject ?? 0} · RTO:
                          {mv.balanceAfter.rto ?? 0}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      {/* FIXED MOBILE BOTTOM TAB BAR */}
      <nav
        className="mobile-bottom-nav"
        aria-label="Primary mobile navigation"
        style={{ gridTemplateColumns: "repeat(5, 1fr)" }}
      >
        {sections.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`mobile-tab ${active === item.id ? "active" : ""}`}
            onClick={() => navigate(item.id)}
          >
            <span className="mobile-tab-icon">{item.icon}</span>
            <span>{item.mobileLabel}</span>
          </button>
        ))}
      </nav>
    </main>
  );
}
