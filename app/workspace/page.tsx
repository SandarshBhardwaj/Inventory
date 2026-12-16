"use client";

import { useEffect, useMemo, useState } from "react";
import {
  getAllProducts,
  type CatalogProduct,
  type CatalogVariant,
  type InventoryMovement,
  type VariantInventory,
} from "../../lib/catalog";
import {
  fetchInventorySnapshot,
  resolveVariantStock,
} from "../../lib/inventoryClient";
import BarcodeStudio from "./BarcodeStudio";
import "./workspace-upgrades.css";

type SearchResult = {
  product: CatalogProduct;
  variant: CatalogVariant | null;
  matchType: string;
  matchedValue: string;
};

const products = getAllProducts();

const sections = [
  { id: "overview", label: "Overview", mobileLabel: "Overview", icon: "◫" },
  { id: "products", label: "Products & Stock", mobileLabel: "Stock", icon: "▦" },
  { id: "barcodes", label: "Barcode & QR Studio", mobileLabel: "Labels", icon: "▥" },
  { id: "activity", label: "Activity Log", mobileLabel: "Activity", icon: "↗" },
];

export default function Workspace() {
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
  const [syncMode, setSyncMode] = useState<string>("loading");

  async function refreshInventory() {
    const snap = await fetchInventorySnapshot();
    setStockMap(snap.stock);
    setMovements(snap.movements);
    setSyncMode(snap.mode);
  }

  useEffect(() => {
    refreshInventory();
  }, []);

  const totals = useMemo(() => {
    let totalVariants = 0;
    let rawTotal = 0;
    let polishTotal = 0;
    let rfdTotal = 0;
    let rejectTotal = 0;
    let readySkus = 0;

    products.forEach((p) => {
      p.variants.forEach((v) => {
        totalVariants += 1;
        if (v.hasRealSku) readySkus += 1;
        const inv = resolveVariantStock(stockMap, v);
        rawTotal += inv.raw;
        polishTotal += inv.polish;
        rfdTotal += inv.rfd;
        rejectTotal += inv.reject;
      });
    });

    return {
      totalVariants,
      readySkus,
      rawTotal,
      polishTotal,
      rfdTotal,
      rejectTotal,
    };
  }, [stockMap]);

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

  return (
    <main className="workspace">
      {/* MOBILE STICKY TOPBAR */}
      <div className="mobile-topbar">
        <div className="mobile-topbar-logo">
          MÂZIA<span>.</span>
        </div>
        <a className="mobile-scan-pill" href="/scan">
          <span>⌖</span> Scan Tag
        </a>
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
            Open Scanner ↗
          </a>
        </nav>

        <div className="sidebar-bottom">
          <div className="staff-avatar">M</div>
          <div>
            <strong>MAZIA Staff</strong>
            <span>{syncMode.toUpperCase()}</span>
          </div>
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
                  Separate tracking for Raw, Polish, RFD (Ready for Dispatch),
                  and Reject across every SKU variant.
                </p>
              </div>
              <span className="date-label">MAZIA INVENTORY · V2.2</span>
            </div>

            <div className="overview-cards">
              <div className="overview-card">
                <span>RAW STOCK</span>
                <strong>{totals.rawTotal}</strong>
                <small>Workshop unfinished</small>
              </div>

              <div className="overview-card">
                <span>POLISH STOCK</span>
                <strong>{totals.polishTotal}</strong>
                <small>In polishing &amp; finishing</small>
              </div>

              <div className="overview-card">
                <span>RFD STOCK</span>
                <strong>{totals.rfdTotal}</strong>
                <small>Ready for dispatch</small>
              </div>

              <div className="overview-card">
                <span>REJECT STOCK</span>
                <strong>{totals.rejectTotal}</strong>
                <small>
                  {products.length} items · {totals.totalVariants} SKUs
                </small>
              </div>
            </div>

            <div className="workspace-panel">
              <div>
                <span className="panel-eyebrow">QUICK WORKFLOW</span>
                <h2>Print minimal QR tags &amp; scan on your phone.</h2>
                <p>
                  Compact QR labels with just QR, MÂZIA, and SKU open each
                  product&apos;s mobile page directly in Google Lens or your
                  phone camera.
                </p>
              </div>

              <button
                className="primary-action"
                onClick={() => navigate("barcodes")}
              >
                Open Label Studio <span>→</span>
              </button>
            </div>
          </>
        )}

        {active === "products" && (
          <div className="catalogue">
            <div className="catalogue-intro">
              <div>
                <span className="panel-eyebrow">LIVE STAGE INVENTORY</span>
                <h2>All products.</h2>
                <p>
                  Tap any product to inspect per-SKU Raw, Polish, RFD, and
                  Reject stock or open its mobile landing page.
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
                          </div>

                          <a
                            className="open-landing-link"
                            href={`/p/${encodeURIComponent(variant.scanCode)}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Update Stock ↗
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
                      };
                    },
                    { raw: 0, polish: 0, rfd: 0, reject: 0 }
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
                            {pTotals.reject > 0 ? ` · Rej:${pTotals.reject}` : ""}
                          </span>
                          <span>View →</span>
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
                page or scan a QR label to log inventory updates.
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
                            ? `${mv.stage} → ${mv.targetStage}`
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
                          {mv.balanceAfter.reject ?? 0}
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
      <nav className="mobile-bottom-nav" aria-label="Primary mobile navigation">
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
