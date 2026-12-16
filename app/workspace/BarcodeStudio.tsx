"use client";

import React, {
  memo,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import JsBarcode from "jsbarcode";
import QRCode from "qrcode";
import type { CatalogProduct } from "../../lib/catalog";
import "./barcode-preview-overrides.css";

type LabelFormat = "qr" | "code128";
type StickerSize = "50x25" | "38x25" | "a4grid";

type LabelItem = {
  id: string;
  code: string;
};

const qrSvgCache = new Map<string, string>();

const QrGraphic = memo(function QrGraphic({
  value,
  size = 76,
}: {
  value: string;
  size?: number;
}) {
  const [svgMarkup, setSvgMarkup] = useState<string>(
    () => qrSvgCache.get(value) || ""
  );

  useEffect(() => {
    const cached = qrSvgCache.get(value);
    if (cached) {
      setSvgMarkup(cached);
      return;
    }
    let mounted = true;
    QRCode.toString(value, {
      type: "svg",
      errorCorrectionLevel: "M",
      margin: 1,
      color: { dark: "#111111", light: "#ffffff" },
    })
      .then((svg) => {
        qrSvgCache.set(value, svg);
        if (mounted) setSvgMarkup(svg);
      })
      .catch(() => {
        if (mounted) setSvgMarkup("");
      });
    return () => {
      mounted = false;
    };
  }, [value]);

  return (
    <div
      className="qr-graphic"
      style={{ width: size, height: size }}
      dangerouslySetInnerHTML={{ __html: svgMarkup }}
    />
  );
});

const MiniBarcodeGraphic = memo(function MiniBarcodeGraphic({
  value,
}: {
  value: string;
}) {
  const ref = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (!ref.current || !value) return;
    try {
      JsBarcode(ref.current, value, {
        format: "CODE128",
        width: 1.45,
        height: 40,
        displayValue: false,
        margin: 4,
        background: "#ffffff",
        lineColor: "#111111",
      });
    } catch {
      // Ignore unsupported characters
    }
  }, [value]);

  return (
    <div className="mini-barcode-graphic">
      <svg
        ref={ref}
        style={{
          display: "block",
          width: "auto",
          maxWidth: "100%",
          height: "auto",
          shapeRendering: "crispEdges",
        }}
      />
    </div>
  );
});

const BarcodeProductCard = memo(function BarcodeProductCard({
  product,
  selectedSet,
  onToggle,
}: {
  product: CatalogProduct;
  selectedSet: Set<string>;
  onToggle: (id: string) => void;
}) {
  const parentId = `parent:${product.handle}`;
  return (
    <div className="barcode-product">
      <div className="barcode-product-heading">
        <div className="barcode-product-image">
          {product.image && (
            <img src={product.image} alt={product.title} loading="lazy" />
          )}
        </div>
        <div className="barcode-product-info">
          <span>
            {product.shortCode} · {product.finish.toUpperCase()}
          </span>
          <h3>{product.title}</h3>
          <small>
            {product.variants.length} variant
            {product.variants.length > 1 ? "s" : ""} · {product.material}
          </small>
        </div>
        <a
          className="studio-open-link"
          href={`/p/${encodeURIComponent(
            product.variants[0]?.scanCode || product.shortCode
          )}`}
          target="_blank"
          rel="noreferrer"
        >
          Open
        </a>
      </div>

      <label className="barcode-selection parent-selection">
        <input
          type="checkbox"
          checked={selectedSet.has(parentId)}
          onChange={() => onToggle(parentId)}
        />
        <div>
          <strong>Parent tag ({product.shortCode})</strong>
          <small>Opens product page with all variants</small>
        </div>
        <span className="selection-type">PARENT</span>
      </label>

      <div className="barcode-variants">
        {product.variants.map((v) => {
          const id = `variant:${v.id}`;
          return (
            <label className="barcode-selection" key={v.id}>
              <input
                type="checkbox"
                checked={selectedSet.has(id)}
                onChange={() => onToggle(id)}
              />
              <div className="barcode-variant-image">
                {v.image && <img src={v.image} alt={v.label} loading="lazy" />}
              </div>
              <div className="barcode-variant-info">
                <strong>{v.scanCode}</strong>
                <small>{v.label}</small>
              </div>
              <span
                className={`sku-status ${
                  v.hasRealSku ? "ready" : "auto-code"
                }`}
              >
                {v.hasRealSku ? "SKU" : "NO SKU"}
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
});

const INITIAL_VISIBLE_COUNT = 30;

export default function BarcodeStudio({
  products,
  initialSelectedIds = [],
  initialOpenPreview = false,
  onConsumeInitialSelection,
}: {
  products: CatalogProduct[];
  initialSelectedIds?: string[];
  initialOpenPreview?: boolean;
  onConsumeInitialSelection?: () => void;
}) {
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [selected, setSelected] = useState<string[]>(initialSelectedIds);
  const [showPreview, setShowPreview] = useState(initialOpenPreview);
  const [baseUrl, setBaseUrl] = useState("");
  const [format, setFormat] = useState<LabelFormat>("qr");
  const [stickerSize, setStickerSize] = useState<StickerSize>("50x25");
  const [onlyRealSkus, setOnlyRealSkus] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE_COUNT);

  const selectedSet = useMemo(() => new Set(selected), [selected]);

  useEffect(() => {
    setBaseUrl(window.location.origin.replace(/\/+$/, ""));
  }, []);

  useEffect(() => {
    if (initialSelectedIds.length > 0) {
      setSelected(initialSelectedIds);
      if (initialOpenPreview) {
        setShowPreview(true);
      }
      onConsumeInitialSelection?.();
    }
  }, [initialSelectedIds, initialOpenPreview, onConsumeInitialSelection]);

  useEffect(() => {
    if (!showPreview) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [showPreview]);

  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (onlyRealSkus && !p.variants.some((v) => v.hasRealSku)) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.handle.toLowerCase().includes(q) ||
        p.shortCode.toLowerCase().includes(q) ||
        p.finish.toLowerCase().includes(q) ||
        p.variants.some(
          (v) =>
            v.scanCode.toLowerCase().includes(q) ||
            v.label.toLowerCase().includes(q)
        )
      );
    });
  }, [deferredQuery, products, onlyRealSkus]);

  const displayedProducts = useMemo(() => {
    if (deferredQuery.trim()) return filtered;
    return filtered.slice(0, visibleLimit);
  }, [filtered, deferredQuery, visibleLimit]);

  const labels: LabelItem[] = useMemo(() => {
    if (selectedSet.size === 0) return [];
    const out: LabelItem[] = [];
    products.forEach((p) => {
      if (selectedSet.has(`parent:${p.handle}`)) {
        out.push({ id: `parent:${p.handle}`, code: p.shortCode });
      }
      p.variants.forEach((v) => {
        if (selectedSet.has(`variant:${v.id}`)) {
          out.push({ id: `variant:${v.id}`, code: v.scanCode });
        }
      });
    });
    return out;
  }, [products, selectedSet]);

  const toggle = React.useCallback((id: string) => {
    setSelected((s) =>
      s.includes(id) ? s.filter((x) => x !== id) : [...s, id]
    );
  }, []);

  function selectAllFiltered() {
    const ids = filtered.flatMap((p) =>
      p.variants
        .filter((v) => (!onlyRealSkus ? true : v.hasRealSku))
        .map((v) => `variant:${v.id}`)
    );
    setSelected((s) => Array.from(new Set([...s, ...ids])));
  }

  const readyCount = useMemo(
    () =>
      products.reduce(
        (n, p) => n + p.variants.filter((v) => v.hasRealSku).length,
        0
      ),
    [products]
  );
  const autoCodeCount = useMemo(
    () =>
      products.reduce(
        (n, p) => n + p.variants.filter((v) => !v.hasRealSku).length,
        0
      ),
    [products]
  );

  const cleanOrigin = baseUrl.trim().replace(/\/+$/, "");
  const qrDestination = (code: string) =>
    `${cleanOrigin}/p/${encodeURIComponent(code)}`;

  return (
    <div className="barcode-studio">
      <div className="barcode-intro">
        <div className="barcode-intro-copy">
          <span className="panel-eyebrow">COMPACT PRODUCT LABELS</span>
          <h2>Barcode &amp; QR Studio.</h2>
          <p>
            Print minimal tags with just QR, MÂZIA, and SKU — scannable in
            Google Lens or your phone camera.
          </p>
        </div>
        <div className="barcode-format">
          <span className="status-dot" />
          {format === "qr" ? "MINI QR · LENS READY" : "MINI 1D · SKU ONLY"}
        </div>
      </div>

      <div className="barcode-stats">
        <div>
          <span>ASSIGNED SKUS</span>
          <strong>{readyCount}</strong>
        </div>
        <div>
          <span>NO SKU (AUTO TAGS)</span>
          <strong>{autoCodeCount}</strong>
        </div>
        <div>
          <span>SELECTED</span>
          <strong>{selected.length}</strong>
        </div>
      </div>

      <div className="studio-config-panel">
        <div className="studio-config-field">
          <label>LABEL TYPE</label>
          <div className="studio-segmented">
            <button
              type="button"
              className={format === "qr" ? "active" : ""}
              onClick={() => setFormat("qr")}
            >
              Compact QR
            </button>
            <button
              type="button"
              className={format === "code128" ? "active" : ""}
              onClick={() => setFormat("code128")}
            >
              Mini 1D Barcode
            </button>
          </div>
        </div>

        <div className="studio-config-field">
          <label>STICKER LAYOUT</label>
          <select
            value={stickerSize}
            onChange={(e) => setStickerSize(e.target.value as StickerSize)}
          >
            <option value="50x25">50 × 25 mm Thermal Sticker</option>
            <option value="38x25">38 × 25 mm Mini Tag</option>
            <option value="a4grid">A4 Sheet (3-Column Grid)</option>
          </select>
        </div>

        {format === "qr" && (
          <div className="studio-config-field studio-url-field">
            <label>LIVE APP URL (ENCODED IN QR)</label>
            <input
              type="url"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://your-app.vercel.app"
            />
          </div>
        )}
      </div>

      <div className="studio-toolbar-v2">
        <div className="barcode-filter">
          <span>⌕</span>
          <input
            type="search"
            placeholder="Search product, SKU, or finish..."
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setVisibleLimit(INITIAL_VISIBLE_COUNT);
            }}
          />
          {query && (
            <button type="button" onClick={() => setQuery("")}>
              Clear
            </button>
          )}
        </div>

        <div className="studio-actions-row">
          <label className="studio-checkbox-pill">
            <input
              type="checkbox"
              checked={onlyRealSkus}
              onChange={(e) => {
                setOnlyRealSkus(e.target.checked);
                setVisibleLimit(INITIAL_VISIBLE_COUNT);
              }}
            />
            <span>Assigned SKUs only</span>
          </label>

          <button
            type="button"
            className="studio-btn-outline"
            onClick={selectAllFiltered}
          >
            Select all ({filtered.length})
          </button>

          <button
            type="button"
            className="studio-btn-outline"
            onClick={() => {
              setSelected([]);
              setShowPreview(false);
            }}
            disabled={selected.length === 0}
          >
            Clear ({selected.length})
          </button>

          {selected.length > 0 && (
            <button
              type="button"
              className="studio-btn-solid"
              onClick={() => setShowPreview(true)}
            >
              Preview ({selected.length})
            </button>
          )}
        </div>
      </div>

      <div className="barcode-product-list">
        {displayedProducts.map((p) => (
          <BarcodeProductCard
            key={p.handle}
            product={p}
            selectedSet={selectedSet}
            onToggle={toggle}
          />
        ))}
      </div>

      {!deferredQuery.trim() && filtered.length > visibleLimit && (
        <div
          style={{
            marginTop: 18,
            display: "flex",
            justifyContent: "center",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <button
            type="button"
            className="secondary-action"
            onClick={() => setVisibleLimit((n) => n + 40)}
          >
            Load 40 More ({filtered.length - visibleLimit} remaining)
          </button>
          <button
            type="button"
            className="secondary-action"
            onClick={() => setVisibleLimit(filtered.length)}
          >
            Show All ({filtered.length})
          </button>
        </div>
      )}

      {selected.length > 0 && !showPreview && (
        <div className="barcode-floating-bar">
          <div className="floating-bar-info">
            <strong>{selected.length} selected</strong>
            <span>{format === "qr" ? "Minimal QR + SKU" : "Mini 1D + SKU"}</span>
          </div>
          <div className="floating-bar-actions">
            <button
              type="button"
              className="floating-clear-btn"
              onClick={() => setSelected([])}
              aria-label="Clear selected labels"
            >
              Clear
            </button>
            <button
              type="button"
              className="floating-preview-btn"
              onClick={() => setShowPreview(true)}
            >
              Preview &amp; Print
            </button>
          </div>
        </div>
      )}

      {showPreview && labels.length > 0 && (
        <div className="label-preview-modal" role="dialog" aria-modal="true">
          <div className="label-preview-topbar">
            <div className="label-preview-topbar-inner">
              <div>
                <span className="panel-eyebrow">PRINT-READY TAGS</span>
                <h2>Label preview ({labels.length})</h2>
              </div>
              <div className="label-preview-controls">
                <button
                  type="button"
                  className="preview-close-btn"
                  onClick={() => setShowPreview(false)}
                >
                  Close
                </button>
                <button
                  type="button"
                  className="preview-print-btn"
                  onClick={() => window.print()}
                >
                  Print labels
                </button>
              </div>
            </div>
          </div>

          <div className="label-preview-body">
            {format === "qr" && cleanOrigin.includes("localhost") && (
              <p className="preview-localhost-warning">
                QR links currently use <strong>{cleanOrigin}</strong>. Before
                printing stickers for phones, deploy the app and update the Live
                App URL.
              </p>
            )}

            <div
              className={`compact-label-grid layout-${stickerSize} format-${format}`}
            >
              {labels.map((l) => (
                <div className="compact-label-card" key={l.id}>
                  {format === "qr" ? (
                    <div className="compact-qr-row">
                      <QrGraphic
                        value={qrDestination(l.code)}
                        size={stickerSize === "38x25" ? 64 : 74}
                      />
                      <div className="compact-label-meta">
                        <span className="label-brand">MÂZIA</span>
                        <strong className="label-sku">{l.code}</strong>
                      </div>
                    </div>
                  ) : (
                    <div className="compact-1d-col">
                      <span className="label-brand">MÂZIA</span>
                      <MiniBarcodeGraphic value={l.code} />
                      <strong className="label-sku">{l.code}</strong>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
