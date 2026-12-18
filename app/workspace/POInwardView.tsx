"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import type {
  CatalogProduct,
  CatalogVariant,
  InventoryMovement,
  POCategory,
  POOrderType,
  PurchaseOrder,
  VariantInventory,
} from "../../lib/catalog";
import {
  createPurchaseOrders,
  deletePurchaseOrder,
  receivePurchaseOrder,
  resolveVariantStock,
  updatePurchaseOrder,
  type SupplyItem,
} from "../../lib/inventoryClient";

type BatchLine = {
  id: string;
  category: POCategory;
  productHandle: string;
  itemName: string;
  variantId: string;
  variantLabel: string;
  sku: string;
  orderedQty: number;
  receivedQty: number;
};

type Props = {
  products: CatalogProduct[];
  stockMap: Record<string, VariantInventory>;
  purchaseOrders: PurchaseOrder[];
  shades?: SupplyItem[];
  packaging?: SupplyItem[];
  onDataUpdated: (payload: {
    stock?: Record<string, VariantInventory>;
    movements?: InventoryMovement[];
    purchaseOrders?: PurchaseOrder[];
  }) => void;
};

function formatDisplayDate(isoDate: string): string {
  if (!isoDate) return "—";
  try {
    const d = new Date(`${isoDate}T00:00:00`);
    return d.toLocaleDateString("en-US", {
      month: "short",
      day: "2-digit",
      year: "numeric",
    });
  } catch {
    return isoDate;
  }
}

export default function POInwardView({
  products,
  stockMap,
  purchaseOrders,
  shades = [],
  packaging = [],
  onDataUpdated,
}: Props) {
  const autocompleteRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (
        autocompleteRef.current &&
        !autocompleteRef.current.contains(event.target as Node)
      ) {
        setShowItemDropdown(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  // Form state matching SS 2 ("Place New PO / Order")
  const [category, setCategory] = useState<POCategory>("Product");
  const [skuSearch, setSkuSearch] = useState("");
  const [itemQuery, setItemQuery] = useState("");
  const [showItemDropdown, setShowItemDropdown] = useState(false);

  const [selectedProduct, setSelectedProduct] = useState<CatalogProduct | null>(
    null
  );
  const [selectedVariantId, setSelectedVariantId] = useState<string>("");
  const [customItemName, setCustomItemName] = useState("");
  const [customSku, setCustomSku] = useState("");

  const [sellerName, setSellerName] = useState("");
  const [poNumber, setPoNumber] = useState("");
  const [orderType, setOrderType] = useState<POOrderType>("Bulk Restock");
  const [quantity, setQuantity] = useState<number>(10);
  const [orderDate, setOrderDate] = useState<string>(todayIso);
  const [deliveryDate, setDeliveryDate] = useState<string>("");
  const [showCustomSize, setShowCustomSize] = useState<boolean>(false);
  const [customSizeValue, setCustomSizeValue] = useState<string>("");
  const [editingPo, setEditingPo] = useState<PurchaseOrder | null>(null);
  const [editSaving, setEditSaving] = useState<boolean>(false);
  const [initialStatus, setInitialStatus] = useState<
    "Incoming (Pending)" | "Received" | "Partial Fulfilled"
  >("Incoming (Pending)");
  const [receivedDate, setReceivedDate] = useState<string>(todayIso);
  const [receivedQty, setReceivedQty] = useState<number>(10);
  const [note, setNote] = useState<string>("");

  const [batchLines, setBatchLines] = useState<BatchLine[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [banner, setBanner] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Table filter & partial-receive state
  const [tableFilter, setTableFilter] = useState<
    "All" | "Pending" | "Partial Fulfilled" | "Received"
  >("All");
  const [tableSearch, setTableSearch] = useState("");
  const [partialModalPo, setPartialModalPo] = useState<PurchaseOrder | null>(
    null
  );
  const [partialQtyInput, setPartialQtyInput] = useState<number>(1);
  const [partialDateInput, setPartialDateInput] = useState<string>(todayIso);

  // Filter catalog items by category & typed itemQuery
  const matchingProducts = useMemo(() => {
    const q = itemQuery.trim().toLowerCase();
    return products
      .filter((p) => {
        if (category === "Shades") {
          return (
            p.hasShade ||
            /shade|pendant|drum|tapered/i.test(`${p.title} ${p.handle}`)
          );
        }
        return true;
      })
      .filter((p) => {
        if (!q) return true;
        return (
          p.title.toLowerCase().includes(q) ||
          p.shortCode.toLowerCase().includes(q) ||
          p.variants.some((v) => v.scanCode.toLowerCase().includes(q))
        );
      })
      .slice(0, 12);
  }, [products, category, itemQuery]);

  const selectedVariant: CatalogVariant | null = useMemo(() => {
    if (!selectedProduct) return null;
    return (
      selectedProduct.variants.find((v) => v.id === selectedVariantId) ||
      selectedProduct.variants[0] ||
      null
    );
  }, [selectedProduct, selectedVariantId]);

  const selectedVariantInventory = useMemo(() => {
    if (!selectedVariant) return null;
    return resolveVariantStock(stockMap, selectedVariant);
  }, [stockMap, selectedVariant]);

  // Auto-fill Product + Variant + Category when user types/scans a SKU
  function handleSkuLookupChange(val: string) {
    setSkuSearch(val);
    const cleaned = val.trim().toLowerCase();
    if (!cleaned) return;

    for (const p of products) {
      for (const v of p.variants) {
        if (
          v.scanCode.toLowerCase() === cleaned ||
          v.cleanSku?.toLowerCase() === cleaned
        ) {
          setSelectedProduct(p);
          setSelectedVariantId(v.id);
          setItemQuery(p.title);
          setShowItemDropdown(false);
          if (/shade/i.test(p.title)) setCategory("Shades");
          else setCategory("Product");
          return;
        }
      }
    }
  }

  function handleSelectProduct(p: CatalogProduct) {
    setSelectedProduct(p);
    setSelectedVariantId(p.variants[0]?.id || "");
    setItemQuery(p.title);
    setSkuSearch(p.variants[0]?.scanCode || "");
    setShowItemDropdown(false);
  }

  function buildCurrentLine(): BatchLine | null {
    const qty = Math.max(1, Math.floor(Number(quantity) || 0));
    const rec =
      initialStatus === "Received"
        ? qty
        : initialStatus === "Partial Fulfilled"
          ? Math.min(qty, Math.max(1, Math.floor(Number(receivedQty) || 1)))
          : 0;

    if (selectedProduct && selectedVariant) {
      return {
        id: `line_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        category,
        productHandle: selectedProduct.handle,
        itemName: selectedProduct.title,
        variantId: selectedVariant.id,
        variantLabel: selectedVariant.label,
        sku: selectedVariant.scanCode,
        orderedQty: qty,
        receivedQty: rec,
      };
    }

    // Support custom Shades or Packaging line items not in Shopify product JSON
    if (
      (category === "Shades" || category === "Packaging") &&
      customItemName.trim()
    ) {
      const generatedSku =
        customSku.trim() ||
        `${category === "Shades" ? "MZ-SHD" : "MZ-PKG"}-${Date.now()
          .toString()
          .slice(-4)}`;
      return {
        id: `line_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        category,
        productHandle: "",
        itemName: customItemName.trim(),
        variantId: "",
        variantLabel: category,
        sku: generatedSku,
        orderedQty: qty,
        receivedQty: rec,
      };
    }

    return null;
  }

  function handleAddToBatch() {
    setBanner(null);
    const line = buildCurrentLine();
    if (!line) {
      setBanner({
        type: "error",
        text: "Select a product and variant (or enter a Shade/Packaging item name) first.",
      });
      return;
    }
    setBatchLines((prev) => [...prev, line]);
    setSelectedProduct(null);
    setSelectedVariantId("");
    setItemQuery("");
    setSkuSearch("");
    setCustomItemName("");
    setCustomSku("");
    setBanner({
      type: "success",
      text: `Added ${line.itemName} (${line.sku}) × ${line.orderedQty} to batch.`,
    });
  }

  async function handlePlacePO(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setBanner(null);

    const linesToSubmit = [...batchLines];
    const activeLine = buildCurrentLine();
    if (activeLine) {
      linesToSubmit.push(activeLine);
    }

    if (linesToSubmit.length === 0) {
      setBanner({
        type: "error",
        text: "Select an item & variant (or add items to the batch) before placing a PO.",
      });
      return;
    }

    setSubmitting(true);
    const res = await createPurchaseOrders({
      poNumber: poNumber.trim() || undefined,
      sellerName: sellerName.trim() || "Workshop / Vendor",
      orderType,
      orderDate,
      deliveryDate: deliveryDate || undefined,
      initialStatus,
      receivedDate:
        initialStatus === "Incoming (Pending)" ? undefined : receivedDate,
      note: note.trim() || undefined,
      items: linesToSubmit.map((l) => ({
        category: l.category,
        productHandle: l.productHandle,
        itemName: l.itemName,
        variantId: l.variantId,
        variantLabel: l.variantLabel,
        sku: l.sku,
        orderedQty: l.orderedQty,
        receivedQty: l.receivedQty,
        customSize: customSizeValue.trim() || undefined,
      })),
    });
    setSubmitting(false);

    if (!res.ok) {
      setBanner({
        type: "error",
        text: res.error || "Failed to place incoming PO.",
      });
      return;
    }

    onDataUpdated({
      stock: res.stock,
      movements: res.movements,
      purchaseOrders: res.purchaseOrders,
    });

    setBatchLines([]);
    setSelectedProduct(null);
    setSelectedVariantId("");
    setItemQuery("");
    setSkuSearch("");
    setCustomItemName("");
    setCustomSku("");
    setPoNumber("");
    setNote("");
    setQuantity(10);
    setReceivedQty(10);

    setBanner({
      type: "success",
      text:
        initialStatus === "Incoming (Pending)"
          ? `Placed Incoming PO for ${linesToSubmit.length} item(s).`
          : `Placed PO and added received units directly into Raw inventory.`,
    });
  }

  async function handleMarkReceived(po: PurchaseOrder) {
    if (submitting) return;
    setSubmitting(true);
    setBanner(null);
    const res = await receivePurchaseOrder({
      poId: po.id,
      receivedDate: todayIso,
    });
    setSubmitting(false);
    if (!res.ok) {
      setBanner({
        type: "error",
        text: res.error || "Could not mark PO received.",
      });
      return;
    }
    onDataUpdated({
      stock: res.stock,
      movements: res.movements,
      purchaseOrders: res.purchaseOrders,
    });
    setBanner({
      type: "success",
      text: `Marked ${po.poNumber} (${po.sku}) as Received and added remaining units to Raw stock.`,
    });
  }

  async function handleConfirmPartialReceive(e: React.FormEvent) {
    e.preventDefault();
    if (!partialModalPo || submitting) return;
    setSubmitting(true);
    const res = await receivePurchaseOrder({
      poId: partialModalPo.id,
      receiveQty: partialQtyInput,
      receivedDate: partialDateInput,
    });
    setSubmitting(false);
    setPartialModalPo(null);
    if (!res.ok) {
      setBanner({
        type: "error",
        text: res.error || "Could not record partial receipt.",
      });
      return;
    }
    onDataUpdated({
      stock: res.stock,
      movements: res.movements,
      purchaseOrders: res.purchaseOrders,
    });
    setBanner({
      type: "success",
      text: `Received +${partialQtyInput} Raw units for ${partialModalPo.poNumber}.`,
    });
  }

  async function handleDeletePO(po: PurchaseOrder) {
    const res = await deletePurchaseOrder(po.id);
    if (res.ok && res.purchaseOrders) {
      onDataUpdated({ purchaseOrders: res.purchaseOrders });
    }
  }

  // Top 5 KPI calculations matching SS 2
  const poMetrics = useMemo(() => {
    const totalPOs = purchaseOrders.length;
    const totalUnits = purchaseOrders.reduce((s, p) => s + p.orderedQty, 0);
    const receivedPOs = purchaseOrders.filter(
      (p) => p.status === "Received"
    ).length;
    const pendingPOs = purchaseOrders.filter(
      (p) => p.status !== "Received"
    ).length;
    const fulfillmentRate =
      totalPOs > 0 ? Math.round((receivedPOs / totalPOs) * 1000) / 10 : 0;

    let rawInStockSkus = 0;
    let zeroRawSkus = 0;
    products.forEach((p) => {
      p.variants.forEach((v) => {
        const inv = resolveVariantStock(stockMap, v);
        if (inv.raw > 0) rawInStockSkus += 1;
        else zeroRawSkus += 1;
      });
    });

    return {
      totalPOs,
      totalUnits,
      receivedPOs,
      pendingPOs,
      fulfillmentRate,
      rawInStockSkus,
      zeroRawSkus,
    };
  }, [purchaseOrders, products, stockMap]);

  const filteredPOs = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    return purchaseOrders.filter((po) => {
      if (po.category !== category) return false;
      if (tableFilter !== "All" && po.status !== tableFilter) return false;
      if (!q) return true;
      return (
        po.poNumber.toLowerCase().includes(q) ||
        po.itemName.toLowerCase().includes(q) ||
        po.sku.toLowerCase().includes(q) ||
        po.sellerName.toLowerCase().includes(q)
      );
    });
  }, [purchaseOrders, category, tableFilter, tableSearch]);

  const isReceiveFieldsEnabled = initialStatus !== "Incoming (Pending)";

  return (
    <div className="po-inward-root">
      {/* 5 TOP KPI CARDS MATCHING ADMIN PO & ORDER INTAKE DASHBOARD */}
      <div className="po-kpi-grid">
        <div className="po-kpi-card">
          <span>TOTAL INWARD POS</span>
          <strong>{poMetrics.totalPOs}</strong>
          <small>{poMetrics.totalUnits} total units ordered</small>
        </div>

        <div className="po-kpi-card">
          <span>RECEIVED</span>
          <strong style={{ color: "#2f6b3b" }}>{poMetrics.receivedPOs}</strong>
          <small>{poMetrics.fulfillmentRate}% fulfillment rate</small>
        </div>

        <div className="po-kpi-card">
          <span>PENDING / PARTIAL</span>
          <strong style={{ color: "#b36b19" }}>{poMetrics.pendingPOs}</strong>
          <small>Awaiting raw inward</small>
        </div>

        <div className="po-kpi-card">
          <span>IN-STOCK RAW SKUS</span>
          <strong style={{ color: "#365f99" }}>
            {poMetrics.rawInStockSkus}
          </strong>
          <small>Active workshop bases</small>
        </div>

        <div className="po-kpi-card">
          <span>ZERO RAW SKUS</span>
          <strong style={{ color: "#b54738" }}>{poMetrics.zeroRawSkus}</strong>
          <small>Need raw restock PO</small>
        </div>
      </div>

      {/* 2-COLUMN INTAKE FORM + SELECTED ITEM DETAILS */}
      <div className="po-intake-layout">
        {/* LEFT: PLACE NEW INWARD PO */}
        <form className="po-form-card" onSubmit={handlePlacePO}>
          <div className="po-card-head">
            <h2>Place New Inward PO</h2>
            <p>
              Select an item to load available variants and SKUs. Received units
              automatically increase Raw inventory.
            </p>
          </div>

          <div className="po-row-2">
            <div className="po-field">
              <label>PO INTAKE CATEGORY</label>
              <div className="po-cat-pills">
                {(["Product", "Shades", "Packaging"] as POCategory[]).map(
                  (cat) => (
                    <button
                      key={cat}
                      type="button"
                      className={category === cat ? "active" : ""}
                      onClick={() => {
                        setCategory(cat);
                        setSelectedProduct(null);
                        setSelectedVariantId("");
                        setItemQuery("");
                      }}
                    >
                      {cat}
                    </button>
                  )
                )}
              </div>
            </div>

            <div className="po-field">
              <label>SEARCH BY SKU (AUTO-FILLS ITEM)</label>
              <input
                type="text"
                placeholder="Enter SKU (e.g. MZ-TL-89-DRM-BRN, P001)"
                value={skuSearch}
                onChange={(e) => handleSkuLookupChange(e.target.value)}
              />
            </div>
          </div>

          {category === "Product" || category === "Shades" ? (
            <div className="po-row-2">
              <div className="po-field po-autocomplete-wrap" ref={autocompleteRef}>
                <label>ITEM NAME *</label>
                <input
                  type="text"
                  placeholder="Type product name..."
                  value={itemQuery}
                  onFocus={() => setShowItemDropdown(true)}
                  onChange={(e) => {
                    setItemQuery(e.target.value);
                    setShowItemDropdown(true);
                    if (selectedProduct && e.target.value !== selectedProduct.title) {
                      setSelectedProduct(null);
                      setSelectedVariantId("");
                    }
                  }}
                />
                {showItemDropdown && (category === "Shades" ? shades.length > 0 : matchingProducts.length > 0) && (
                  <div className="po-autocomplete-menu">
                    {category === "Shades"
                      ? shades
                          .filter((s) => {
                            const q = itemQuery.trim().toLowerCase();
                            return !q || s.name.toLowerCase().includes(q) || s.sku.toLowerCase().includes(q);
                          })
                          .map((s) => (
                            <button
                              key={s.id}
                              type="button"
                              className="po-autocomplete-item"
                              onClick={() => {
                                setCustomItemName(s.name);
                                setCustomSku(s.sku);
                                setItemQuery(s.name);
                                setSkuSearch(s.sku);
                                setShowItemDropdown(false);
                              }}
                            >
                              <div>
                                <strong>{s.name}</strong>
                                <span>{s.sku || "No SKU"} · {s.variant} · Stock: {s.qty}</span>
                              </div>
                            </button>
                          ))
                      : matchingProducts.map((p) => (
                      <button
                        key={p.handle}
                        type="button"
                        className="po-autocomplete-item"
                        onClick={() => handleSelectProduct(p)}
                      >
                        <div>
                          <strong>{p.title}</strong>
                          <span>
                            {p.shortCode} · {p.finish} · {p.variants.length}{" "}
                            variant(s)
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="po-field">
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <label>VARIANT / SIZE / SKU</label>
                  <button
                    type="button"
                    onClick={() => setShowCustomSize((v) => !v)}
                    style={{
                      border: 0,
                      background: "transparent",
                      color: "#8b5e34",
                      fontSize: 10.5,
                      fontWeight: 700,
                      cursor: "pointer",
                      padding: 0,
                    }}
                  >
                    {showCustomSize ? "Close custom" : "+ Custom size"}
                  </button>
                </div>
                {selectedProduct ? (
                  <select
                    value={selectedVariantId}
                    onChange={(e) => {
                      setSelectedVariantId(e.target.value);
                      const v = selectedProduct.variants.find(
                        (x) => x.id === e.target.value
                      );
                      if (v) setSkuSearch(v.scanCode);
                    }}
                  >
                    {selectedProduct.variants.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label} ({v.scanCode})
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    disabled
                    value="Type an item name to choose variant & SKU"
                    className="po-disabled-input"
                  />
                )}
                {showCustomSize && (
                  <input
                    type="text"
                    placeholder="Enter custom size / variant (e.g. 15×15×10 in or Custom Drum)"
                    value={customSizeValue}
                    onChange={(e) => setCustomSizeValue(e.target.value)}
                    style={{ marginTop: 6 }}
                  />
                )}
              </div>
            </div>
          ) : (
            <div className="po-row-2">
              <div className="po-field po-autocomplete-wrap" ref={autocompleteRef}>
                <label>PACKAGING ITEM NAME *</label>
                <input
                  type="text"
                  placeholder="Select or type packaging item..."
                  value={customItemName}
                  onFocus={() => setShowItemDropdown(true)}
                  onChange={(e) => {
                    setCustomItemName(e.target.value);
                    setShowItemDropdown(true);
                  }}
                />
                {showItemDropdown && packaging.length > 0 && (
                  <div className="po-autocomplete-menu">
                    {packaging
                      .filter((it) => {
                        const q = customItemName.trim().toLowerCase();
                        return !q || it.name.toLowerCase().includes(q) || it.sku.toLowerCase().includes(q);
                      })
                      .map((it) => (
                        <button
                          key={it.id}
                          type="button"
                          className="po-autocomplete-item"
                          onClick={() => {
                            setCustomItemName(it.name);
                            setCustomSku(it.sku);
                            setSkuSearch(it.sku);
                            setShowItemDropdown(false);
                          }}
                        >
                          <div>
                            <strong>{it.name}</strong>
                            <span>{it.sku || "No SKU"} · {it.finish} · Stock: {it.qty}</span>
                          </div>
                        </button>
                      ))}
                  </div>
                )}
              </div>
              <div className="po-field">
                <label>PACKAGING SKU / CODE</label>
                <input
                  type="text"
                  placeholder="Auto-filled from sheet"
                  value={customSku}
                  onChange={(e) => setCustomSku(e.target.value)}
                />
              </div>
            </div>
          )}

          <div className="po-row-2">
            <div className="po-field">
              <label>SELLER / VENDOR NAME</label>
              <input
                type="text"
                placeholder="Enter seller or artisan name"
                value={sellerName}
                onChange={(e) => setSellerName(e.target.value)}
              />
            </div>

            <div className="po-field">
              <label>PO / ORDER ID (OID)</label>
              <input
                type="text"
                placeholder="Auto-generated if left blank"
                value={poNumber}
                onChange={(e) => setPoNumber(e.target.value)}
              />
            </div>
          </div>

          <div className="po-row-4">
            <div className="po-field">
              <label>ORDER TYPE</label>
              <select
                value={orderType}
                onChange={(e) => setOrderType(e.target.value as POOrderType)}
              >
                <option value="Bulk Restock">Bulk Restock</option>
                <option value="Made to Order (MTO)">Made to Order (MTO)</option>
                <option value="Sample / Prototype">Sample / Prototype</option>
                <option value="Urgent Replenishment">
                  Urgent Replenishment
                </option>
              </select>
            </div>

            <div className="po-field">
              <label>QUANTITY *</label>
              <input
                type="number"
                min={1}
                value={quantity}
                onChange={(e) => {
                  const n = Math.max(1, parseInt(e.target.value, 10) || 1);
                  setQuantity(n);
                  if (initialStatus === "Received") setReceivedQty(n);
                }}
              />
            </div>

            <div className="po-field">
              <label>ORDER DATE</label>
              <input
                type="date"
                value={orderDate}
                onChange={(e) => setOrderDate(e.target.value)}
              />
            </div>

            <div className="po-field">
              <label>INITIAL STATUS</label>
              <select
                value={initialStatus}
                onChange={(e) => {
                  const st = e.target.value as
                    | "Incoming (Pending)"
                    | "Received"
                    | "Partial Fulfilled";
                  setInitialStatus(st);
                  if (st === "Received") setReceivedQty(quantity);
                  if (st === "Partial Fulfilled")
                    setReceivedQty(Math.max(1, Math.floor(quantity / 2)));
                }}
              >
                <option value="Incoming (Pending)">Incoming (Pending)</option>
                <option value="Received">Received (Add to Raw)</option>
                <option value="Partial Fulfilled">Partial Received</option>
              </select>
            </div>
          </div>

          <div className="po-row-3">
            <div className="po-field">
              <label>EXPECTED DELIVERY DATE</label>
              <input
                type="date"
                value={deliveryDate}
                onChange={(e) => setDeliveryDate(e.target.value)}
              />
            </div>
            <div className="po-field">
              <label>RECEIVED DATE</label>
              <input
                type="date"
                disabled={!isReceiveFieldsEnabled}
                className={!isReceiveFieldsEnabled ? "po-disabled-input" : ""}
                value={receivedDate}
                onChange={(e) => setReceivedDate(e.target.value)}
              />
            </div>

            <div className="po-field">
              <label>RECEIVED QTY</label>
              <input
                type="number"
                min={1}
                max={quantity}
                disabled={!isReceiveFieldsEnabled}
                className={!isReceiveFieldsEnabled ? "po-disabled-input" : ""}
                value={isReceiveFieldsEnabled ? receivedQty : quantity}
                onChange={(e) =>
                  setReceivedQty(
                    Math.min(
                      quantity,
                      Math.max(1, parseInt(e.target.value, 10) || 1)
                    )
                  )
                }
              />
            </div>
          </div>

          <div className="po-field" style={{ marginTop: 10 }}>
            <label>BATCH / ARTISAN NOTE (OPTIONAL)</label>
            <input
              type="text"
              placeholder="e.g. Jodhpur lot #4, seasoned mango wood"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>

          {/* QUEUED BATCH ITEMS */}
          {batchLines.length > 0 && (
            <div className="po-batch-box">
              <span className="panel-eyebrow">
                BATCH ITEMS ({batchLines.length})
              </span>
              {batchLines.map((line) => (
                <div className="po-batch-row" key={line.id}>
                  <div>
                    <strong>{line.itemName}</strong>
                    <span>
                      {line.variantLabel} · {line.sku} · Qty: {line.orderedQty}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setBatchLines((prev) =>
                        prev.filter((x) => x.id !== line.id)
                      )
                    }
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="po-form-footer">
            <button
              type="button"
              className="secondary-action"
              onClick={handleAddToBatch}
            >
              + Add Item to Batch
            </button>

            <button
              type="submit"
              className="primary-action"
              disabled={submitting}
            >
              {submitting ? "Saving..." : "+ Place Incoming PO"}
            </button>
          </div>

          {banner && (
            <p className={`po-banner ${banner.type}`} role="status">
              {banner.text}
            </p>
          )}
        </form>

        {/* RIGHT: SELECTED ITEM DETAILS */}
        <aside className="po-details-card">
          <div className="po-card-head">
            <h2>Selected Item Details</h2>
            <p>Live specs &amp; stage balances from MAZIA catalog</p>
          </div>

          {selectedProduct && selectedVariant && selectedVariantInventory ? (
            <div className="po-selected-preview">
              <div className="po-selected-img">
                {selectedVariant.image ? (
                  <img
                    src={selectedVariant.image}
                    alt={selectedVariant.label}
                  />
                ) : (
                  <span>MÂZIA</span>
                )}
              </div>

              <span className="panel-eyebrow">
                {selectedProduct.shortCode} · {selectedVariant.scanCode}
              </span>
              <h3>{selectedProduct.title}</h3>
              <p className="po-selected-variant">{selectedVariant.label}</p>

              <div className="po-spec-pairs">
                <div>
                  <span>FINISH</span>
                  <strong>{selectedVariant.finish}</strong>
                </div>
                <div>
                  <span>MATERIAL</span>
                  <strong>{selectedProduct.material}</strong>
                </div>
              </div>

              <div className="po-live-stages">
                <span className="stage-pill stage-raw">
                  Raw: {selectedVariantInventory.raw}
                </span>
                <span className="stage-pill stage-polish">
                  Polish: {selectedVariantInventory.polish}
                </span>
                <span className="stage-pill stage-rfd">
                  RFD: {selectedVariantInventory.rfd}
                </span>
                <span className="stage-pill stage-reject">
                  Reject: {selectedVariantInventory.reject}
                </span>
                <span className="stage-pill stage-rto">
                  RTO: {selectedVariantInventory.rto}
                </span>
              </div>
            </div>
          ) : (
            <div className="po-details-empty">
              Select an item on the left to inspect its SKU, material, finish,
              and live stock across Raw, Polish, RFD, Reject, and RTO.
            </div>
          )}
        </aside>
      </div>

      {/* BOTTOM TABLE: INCOMING PO ORDERS (STOCK INWARD) */}
      <section className="po-table-card">
        <div className="po-table-header">
          <div>
            <h2>Incoming PO Orders — {category === "Shades" ? "PO Intake Shades" : category === "Packaging" ? "PO Intake Packaging" : "Incoming PO"}</h2>
            <p>
              Bulk purchase orders placed here increase Raw inventory when
              marked received.
            </p>
          </div>
          <span className="po-count-pill">
            {purchaseOrders.length} Incoming POs
          </span>
        </div>

        <div className="po-table-toolbar">
          <div className="po-filter-pills">
            {(
              ["All", "Pending", "Partial Fulfilled", "Received"] as const
            ).map((st) => (
              <button
                key={st}
                type="button"
                className={tableFilter === st ? "active" : ""}
                onClick={() => setTableFilter(st)}
              >
                {st}
              </button>
            ))}
          </div>

          <input
            type="search"
            className="po-table-search"
            placeholder="Filter PO #, item, SKU, vendor..."
            value={tableSearch}
            onChange={(e) => setTableSearch(e.target.value)}
          />
        </div>

        {filteredPOs.length === 0 ? (
          <div className="po-table-empty">
            No incoming purchase orders match the current filter. Create your
            first PO above.
          </div>
        ) : (
          <div className="activity-table-wrap">
            <table className="activity-table">
              <thead>
                <tr>
                  <th>DATE</th>
                  <th>PO NUMBER</th>
                  <th>ITEM NAME</th>
                  <th>VARIANT / SKU</th>
                  <th>SELLER / VENDOR</th>
                  <th>QTY ADDED</th>
                  <th>STATUS</th>
                  <th>DELIVERY DATE</th>
                  <th>RECEIVED DATE</th>
                  <th>ACTION</th>
                </tr>
              </thead>
              <tbody>
                {filteredPOs.map((po) => {
                  const statusClass =
                    po.status === "Received"
                      ? "po-status-received"
                      : po.status === "Partial Fulfilled"
                        ? "po-status-partial"
                        : "po-status-pending";
                  const remaining = Math.max(0, po.orderedQty - po.receivedQty);

                  return (
                    <tr key={po.id}>
                      <td style={{ whiteSpace: "nowrap" }}>
                        {formatDisplayDate(po.orderDate)}
                      </td>
                      <td>
                        <strong>{po.poNumber}</strong>
                      </td>
                      <td>
                        <strong>{po.itemName}</strong>
                        {po.category !== "Product" && (
                          <div style={{ fontSize: 10.5, color: "#6d6e63" }}>
                            {po.category}
                          </div>
                        )}
                      </td>
                      <td>
                        {po.variantLabel} ({po.sku})
                      </td>
                      <td>{po.sellerName}</td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <strong>
                          {po.receivedQty}/{po.orderedQty}
                        </strong>
                      </td>
                      <td>
                        <span className={`po-status-pill ${statusClass}`}>
                          {po.status}
                        </span>
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        {po.deliveryDate
                          ? formatDisplayDate(po.deliveryDate)
                          : "—"}
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        {po.receivedDate
                          ? formatDisplayDate(po.receivedDate)
                          : "—"}
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <div className="po-row-actions">
                          {po.status !== "Received" ? (
                            <>
                              <button
                                type="button"
                                className="po-btn-receive"
                                disabled={submitting}
                                onClick={() => handleMarkReceived(po)}
                              >
                                Mark Received
                              </button>
                              <button
                                type="button"
                                className="po-btn-partial"
                                disabled={submitting}
                                onClick={() => {
                                  setPartialModalPo(po);
                                  setPartialQtyInput(Math.max(1, remaining));
                                  setPartialDateInput(todayIso);
                                }}
                              >
                                Partial
                              </button>
                            </>
                          ) : (
                            <span className="po-stock-updated-tag">
                              Stock Updated
                            </span>
                          )}
                          <button
                            type="button"
                            className="secondary-action"
                            style={{ height: 32, padding: "0 10px", fontSize: 11 }}
                            onClick={() => setEditingPo({ ...po })}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="po-btn-delete"
                            onClick={() => handleDeletePO(po)}
                            title="Delete PO"
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* PARTIAL RECEIPT MODAL */}
      {partialModalPo && (
        <div className="label-preview-modal" role="dialog" aria-modal="true">
          <div className="po-partial-dialog">
            <span className="panel-eyebrow">
              PARTIAL RECEIPT · {partialModalPo.poNumber}
            </span>
            <h3>{partialModalPo.itemName}</h3>
            <p>
              Ordered: <strong>{partialModalPo.orderedQty}</strong> · Already
              Received: <strong>{partialModalPo.receivedQty}</strong> ·
              Remaining:{" "}
              <strong>
                {partialModalPo.orderedQty - partialModalPo.receivedQty}
              </strong>
            </p>

            <form onSubmit={handleConfirmPartialReceive}>
              <div className="po-row-2" style={{ marginTop: 14 }}>
                <div className="po-field">
                  <label>RECEIVE QTY NOW</label>
                  <input
                    type="number"
                    min={1}
                    max={
                      partialModalPo.orderedQty - partialModalPo.receivedQty
                    }
                    value={partialQtyInput}
                    onChange={(e) =>
                      setPartialQtyInput(
                        Math.max(1, parseInt(e.target.value, 10) || 1)
                      )
                    }
                  />
                </div>
                <div className="po-field">
                  <label>RECEIVED DATE</label>
                  <input
                    type="date"
                    value={partialDateInput}
                    onChange={(e) => setPartialDateInput(e.target.value)}
                  />
                </div>
              </div>

              <div
                style={{
                  display: "flex",
                  justifyContent: "flex-end",
                  gap: 8,
                  marginTop: 18,
                }}
              >
                <button
                  type="button"
                  className="secondary-action"
                  onClick={() => setPartialModalPo(null)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="primary-action"
                  disabled={submitting}
                >
                  Confirm Partial Inward
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* FULL EDIT EXISTING PO MODAL */}
      {editingPo && (
        <div className="label-preview-modal" role="dialog" aria-modal="true" style={{ padding: 16, overflowY: "auto" }}>
          <div className="add-product-dialog">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, marginBottom: 14 }}>
              <div>
                <span className="panel-eyebrow">EDIT PURCHASE ORDER · {editingPo.category.toUpperCase()}</span>
                <h3 style={{ fontFamily: "var(--font-display)", fontSize: 22, fontWeight: 400, marginTop: 4 }}>
                  {editingPo.poNumber}
                </h3>
              </div>
              <button type="button" className="drilldown-close-btn" onClick={() => setEditingPo(null)}>
                Close ×
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!editingPo || editSaving) return;
                setEditSaving(true);
                const res = await updatePurchaseOrder({
                  poId: editingPo.id,
                  poNumber: editingPo.poNumber,
                  orderDate: editingPo.orderDate,
                  deliveryDate: editingPo.deliveryDate || "",
                  receivedDate: editingPo.receivedDate || "",
                  category: editingPo.category,
                  itemName: editingPo.itemName,
                  variantLabel: editingPo.variantLabel,
                  customSize: editingPo.customSize || "",
                  sku: editingPo.sku,
                  sellerName: editingPo.sellerName,
                  orderType: editingPo.orderType,
                  orderedQty: editingPo.orderedQty,
                  receivedQty: editingPo.receivedQty,
                  status: editingPo.status,
                  note: editingPo.note || "",
                });
                setEditSaving(false);
                if (!res.ok) {
                  setBanner({ type: "error", text: res.error || "Could not save PO changes." });
                  return;
                }
                if (res.purchaseOrders) onDataUpdated({ purchaseOrders: res.purchaseOrders });
                setEditingPo(null);
                setBanner({ type: "success", text: `Updated ${editingPo.poNumber}.` });
              }}
            >
              <div className="po-row-2">
                <div className="po-field">
                  <label>PO NUMBER</label>
                  <input value={editingPo.poNumber} onChange={(e) => setEditingPo({ ...editingPo, poNumber: e.target.value })} />
                </div>
                <div className="po-field">
                  <label>SELLER / VENDOR</label>
                  <input value={editingPo.sellerName} onChange={(e) => setEditingPo({ ...editingPo, sellerName: e.target.value })} />
                </div>
              </div>

              <div className="po-row-2">
                <div className="po-field">
                  <label>ITEM NAME</label>
                  <input value={editingPo.itemName} onChange={(e) => setEditingPo({ ...editingPo, itemName: e.target.value })} />
                </div>
                <div className="po-field">
                  <label>SKU</label>
                  <input value={editingPo.sku} onChange={(e) => setEditingPo({ ...editingPo, sku: e.target.value })} />
                </div>
              </div>

              <div className="po-row-2">
                <div className="po-field">
                  <label>VARIANT / TYPE</label>
                  <input value={editingPo.variantLabel} onChange={(e) => setEditingPo({ ...editingPo, variantLabel: e.target.value })} />
                </div>
                <div className="po-field">
                  <label>CUSTOM SIZE</label>
                  <input value={editingPo.customSize || ""} onChange={(e) => setEditingPo({ ...editingPo, customSize: e.target.value })} placeholder="e.g. 12×12×9 in" />
                </div>
              </div>

              <div className="po-row-3" style={{ marginBottom: 12 }}>
                <div className="po-field">
                  <label>ORDER DATE</label>
                  <input type="date" value={editingPo.orderDate || ""} onChange={(e) => setEditingPo({ ...editingPo, orderDate: e.target.value })} />
                </div>
                <div className="po-field">
                  <label>EXPECTED DELIVERY DATE</label>
                  <input type="date" value={editingPo.deliveryDate || ""} onChange={(e) => setEditingPo({ ...editingPo, deliveryDate: e.target.value })} />
                </div>
                <div className="po-field">
                  <label>RECEIVED DATE</label>
                  <input type="date" value={editingPo.receivedDate || ""} onChange={(e) => setEditingPo({ ...editingPo, receivedDate: e.target.value })} />
                </div>
              </div>

              <div className="po-row-3" style={{ marginBottom: 12 }}>
                <div className="po-field">
                  <label>ORDERED QTY</label>
                  <input type="number" min={1} value={editingPo.orderedQty} onChange={(e) => setEditingPo({ ...editingPo, orderedQty: Math.max(1, parseInt(e.target.value, 10) || 1) })} />
                </div>
                <div className="po-field">
                  <label>RECEIVED QTY</label>
                  <input type="number" min={0} max={editingPo.orderedQty} value={editingPo.receivedQty} onChange={(e) => setEditingPo({ ...editingPo, receivedQty: Math.max(0, parseInt(e.target.value, 10) || 0) })} />
                </div>
                <div className="po-field">
                  <label>STATUS</label>
                  <select value={editingPo.status} onChange={(e) => setEditingPo({ ...editingPo, status: e.target.value as "Pending" | "Partial Fulfilled" | "Received" })}>
                    <option value="Pending">Pending</option>
                    <option value="Partial Fulfilled">Partial Fulfilled</option>
                    <option value="Received">Received</option>
                  </select>
                </div>
              </div>

              <div className="po-field">
                <label>NOTE</label>
                <input value={editingPo.note || ""} onChange={(e) => setEditingPo({ ...editingPo, note: e.target.value })} />
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 18 }}>
                <button type="button" className="secondary-action" onClick={() => setEditingPo(null)}>
                  Cancel
                </button>
                <button type="submit" className="primary-action" disabled={editSaving}>
                  {editSaving ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}