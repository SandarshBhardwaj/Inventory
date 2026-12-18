"use client";

import React, { useMemo, useState } from "react";

export type SupplyItem = {
  id: string;
  kind: "shade" | "packaging";
  name: string;
  variant: string;
  sku: string;
  finish: string;
  dimensions: string;
  qty: number;
  status: string;
};

type Props = {
  kind: "shade" | "packaging";
  title: string;
  subtitle: string;
  items: SupplyItem[];
  onSaveItem: (item: SupplyItem) => Promise<void>;
  onDeleteItem: (item: SupplyItem) => Promise<void>;
};

export default function SuppliesView({
  kind,
  title,
  subtitle,
  items,
  onSaveItem,
  onDeleteItem,
}: Props) {
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<SupplyItem | null>(null);
  const [name, setName] = useState("");
  const [variant, setVariant] = useState(kind === "packaging" ? "Cardboard Box" : "Drum");
  const [sku, setSku] = useState("");
  const [finish, setFinish] = useState(kind === "packaging" ? "Corrugated Kraft" : "Linen");
  const [dimensions, setDimensions] = useState("");
  const [qty, setQty] = useState(0);
  const [saving, setSaving] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        i.sku.toLowerCase().includes(q) ||
        i.variant.toLowerCase().includes(q) ||
        i.finish.toLowerCase().includes(q)
    );
  }, [items, query]);

  function openNew() {
    setEditing({
      id: `${kind}_${Date.now()}`,
      kind,
      name: "",
      variant: kind === "packaging" ? "Cardboard Box" : "Drum",
      sku: "",
      finish: kind === "packaging" ? "Corrugated Kraft" : "Linen",
      dimensions: "",
      qty: 0,
      status: "Out of Stock",
    });
    setName("");
    setVariant(kind === "packaging" ? "Cardboard Box" : "Drum");
    setSku("");
    setFinish(kind === "packaging" ? "Corrugated Kraft" : "Linen");
    setDimensions("");
    setQty(0);
  }

  function openEdit(item: SupplyItem) {
    setEditing(item);
    setName(item.name);
    setVariant(item.variant);
    setSku(item.sku);
    setFinish(item.finish);
    setDimensions(item.dimensions);
    setQty(item.qty);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    await onSaveItem({
      id: editing?.id || `${kind}_${Date.now()}`,
      kind,
      name: name.trim(),
      variant: variant.trim(),
      sku: sku.trim(),
      finish: finish.trim(),
      dimensions: dimensions.trim(),
      qty: Math.max(0, Number(qty) || 0),
      status: qty <= 0 ? "Out of Stock" : qty <= 5 ? "Low Stock" : "In Stock",
    });
    setSaving(false);
    setEditing(null);
  }

  async function adjustQty(item: SupplyItem, delta: number) {
    const nextQty = Math.max(0, item.qty + delta);
    await onSaveItem({
      ...item,
      qty: nextQty,
      status: nextQty <= 0 ? "Out of Stock" : nextQty <= 5 ? "Low Stock" : "In Stock",
    });
  }

  return (
    <div style={{ marginTop: 18 }}>
      <div className="products-filter-bar">
        <div>
          <span className="panel-eyebrow">{title.toUpperCase()}</span>
          <h2 style={{ fontFamily: "var(--font-display)", fontSize: 26, fontWeight: 400, marginTop: 4 }}>
            {title}
          </h2>
          <p style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 4 }}>{subtitle}</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input
            type="search"
            className="po-table-search"
            placeholder="Search name, SKU, finish..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button type="button" className="primary-action" onClick={openNew}>
            + Add {kind === "packaging" ? "Packaging" : "Shade"}
          </button>
        </div>
      </div>

      {editing && (
        <form className="po-form-card" onSubmit={handleSubmit} style={{ marginBottom: 18 }}>
          <div className="po-card-head">
            <h2>{editing.name ? `Edit ${editing.name}` : `New ${kind === "packaging" ? "Packaging Box" : "Lamp Shade"}`}</h2>
          </div>
          <div className="po-row-2">
            <div className="po-field">
              <label>ITEM NAME *</label>
              <input value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="po-field">
              <label>SKU</label>
              <input value={sku} onChange={(e) => setSku(e.target.value)} placeholder={kind === "packaging" ? "MZ-PKG-BOX-S" : "MZ-SHD-DR-12"} />
            </div>
          </div>
          <div className="po-row-4">
            <div className="po-field">
              <label>VARIANT / OPTION</label>
              <input value={variant} onChange={(e) => setVariant(e.target.value)} />
            </div>
            <div className="po-field">
              <label>FINISH / MATERIAL</label>
              <input value={finish} onChange={(e) => setFinish(e.target.value)} />
            </div>
            <div className="po-field">
              <label>DIMENSIONS</label>
              <input value={dimensions} onChange={(e) => setDimensions(e.target.value)} placeholder="12 x 12 x 14 in" />
            </div>
            <div className="po-field">
              <label>TOTAL QUANTITY</label>
              <input type="number" min={0} value={qty} onChange={(e) => setQty(Math.max(0, parseInt(e.target.value, 10) || 0))} />
            </div>
          </div>
          <div className="po-form-footer">
            <button type="button" className="secondary-action" onClick={() => setEditing(null)}>
              Cancel
            </button>
            <button type="submit" className="primary-action" disabled={saving}>
              {saving ? "Saving..." : "Save Item"}
            </button>
          </div>
        </form>
      )}

      <div className="supply-grid">
        {filtered.map((item) => (
          <div key={item.id} className="supply-card">
            <div className="supply-card-head">
              <div>
                <strong>{item.name}</strong>
                <small>
                  {item.sku || "No SKU"} · {item.variant}
                </small>
                <small>
                  {item.finish} {item.dimensions ? `· ${item.dimensions}` : ""}
                </small>
              </div>
              <span className={`sku-status ${item.qty > 0 ? "ready" : "missing"}`}>
                {item.qty > 5 ? "IN STOCK" : item.qty > 0 ? "LOW" : "OUT"}
              </span>
            </div>

            <div className="supply-qty-box">
              <div>
                <span style={{ display: "block", fontSize: 9, fontWeight: 700, letterSpacing: "0.08em", color: "var(--muted)" }}>
                  TOTAL QTY
                </span>
                <strong>{item.qty}</strong>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <button type="button" className="secondary-action" style={{ height: 34, padding: "0 12px" }} onClick={() => adjustQty(item, -1)}>
                  −1
                </button>
                <button type="button" className="primary-action" style={{ height: 34, padding: "0 12px" }} onClick={() => adjustQty(item, 1)}>
                  +1
                </button>
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="secondary-action" style={{ height: 32, padding: "0 12px", fontSize: 11.5 }} onClick={() => openEdit(item)}>
                Edit
              </button>
              <button type="button" className="pm-danger-btn" style={{ height: 32, padding: "0 12px", fontSize: 11.5 }} onClick={() => onDeleteItem(item)}>
                Delete
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
