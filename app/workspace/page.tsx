"use client";
import SuppliesView from "./SuppliesView";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  buildMergedCatalog,
  type CatalogProduct,
  type CatalogVariant,
  type CustomProductInput,
  type InventoryMovement,
  type PurchaseOrder,
  type StageKey,
  type VariantInventory,
  type VariantOverride,
} from "../../lib/catalog";
import {
  addCustomProduct,
  CUSTOM_PRODUCTS_CACHE_KEY,
  addVariantToProduct,
  deleteProduct,
  deleteVariantFromProduct,
  deleteVariantStock,
  fetchInventorySnapshot,
  INVENTORY_CHANNEL_NAME,
  MOVEMENTS_CACHE_KEY,
  PO_CACHE_KEY,
  readLocalInventoryCache,
  computeSetInventory,
  resolveVariantDimensions,
  resolveVariantStock,
  STOCK_CACHE_KEY,
  updateVariantSku,
  VARIANT_OVERRIDES_CACHE_KEY,
  type LiveSyncMessage,
  deleteSupplyItem,
  saveSupplyItem,
  type SupplyItem,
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

type DraftVariantRow = {
  id: string;
  label: string;
  sku: string;
  image: string;
};

const STAGE_CARDS: StageCardConfig[] = [
  { key: "raw", title: "RAW STOCK", subtitle: "Workshop unfinished" },
  { key: "polish", title: "POLISH STOCK", subtitle: "In polishing & finishing" },
  { key: "rfd", title: "RFD STOCK", subtitle: "Ready for dispatch" },
  { key: "reject", title: "REJECT STOCK", subtitle: "Defective / rejected" },
  { key: "rto", title: "RTO STOCK", subtitle: "Return to origin · QC" },
];

const sections = [
  { id: "overview", label: "Overview", mobileLabel: "Overview", icon: "◫" },
  { id: "po-inward", label: "PO Inward", mobileLabel: "PO", icon: "⊞" },
  { id: "products", label: "Products & Stock", mobileLabel: "Stock", icon: "▦" },
  { id: "shades", label: "Shades", mobileLabel: "Shades", icon: "◐" },
  { id: "packaging", label: "Box Inventory", mobileLabel: "Boxes", icon: "⬡" },
  { id: "barcodes", label: "Barcode & QR Studio", mobileLabel: "Labels", icon: "▥" },
  { id: "activity", label: "Activity Log", mobileLabel: "Log", icon: "≡" },
];

export default function Workspace() {
  const router = useRouter();
  const [authChecked, setAuthChecked] = useState(false);
  const [staffEmail, setStaffEmail] = useState("MAZIA Staff");

  const [active, setActive] = useState(() => {
    if (typeof window !== "undefined") {
      try {
        return sessionStorage.getItem("mazia_active_tab") || "overview";
      } catch {}
    }
    return "overview";
  });
  const [, startTabTransition] = useTransition();
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [productsPageLimit, setProductsPageLimit] = useState(36);
  const [selectedProductHandle, setSelectedProductHandle] = useState<string | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null);
  const [pmPreviewVariantId, setPmPreviewVariantId] = useState<string | null>(null);
const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [mobileAccountOpen, setMobileAccountOpen] = useState(false);
  // Runtime catalog extensions (added products & added/edited SKUs)
  const [customProducts, setCustomProducts] = useState<CustomProductInput[]>([]);
  const [variantOverrides, setVariantOverrides] = useState<Record<string, VariantOverride>>({});
  const [deletedHandles, setDeletedHandles] = useState<string[]>([]);
  const [extraVariants, setExtraVariants] = useState<
    Record<string, { id: string; productHandle: string; sku: string | null; label: string; finish?: string; image?: string | null }[]>
  >({});
  const [deletedVariantIds, setDeletedVariantIds] = useState<string[]>([]);
  const [showAddVariantForm, setShowAddVariantForm] = useState(false);
  const [newVarLabel, setNewVarLabel] = useState("");
  const [newVarSku, setNewVarSku] = useState("");
  const [newVarFinish, setNewVarFinish] = useState("");
  const [addingVariant, setAddingVariant] = useState(false);
  const [modalOrigin, setModalOrigin] = useState<{ x: string; y: string }>({ x: "50%", y: "50%" });

  const products = useMemo(
    () => buildMergedCatalog(customProducts, variantOverrides, deletedHandles, extraVariants, deletedVariantIds),
    [customProducts, variantOverrides, deletedHandles, extraVariants, deletedVariantIds]
  );

  const selectedProduct = useMemo(() => {
    if (!selectedProductHandle) return null;
    return products.find((p) => p.handle === selectedProductHandle) || null;
  }, [products, selectedProductHandle]);

  const [stockMap, setStockMap] = useState<Record<string, VariantInventory>>({});
  const [dimensionsMap, setDimensionsMap] = useState<Record<string, string>>({});
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [syncMode, setSyncMode] = useState<string>("loading");
  const [shadesList, setShadesList] = useState<SupplyItem[]>([]);
  const [packagingList, setPackagingList] = useState<SupplyItem[]>([]);

  // Overview stage drill-down
  const [activeStageDrill, setActiveStageDrill] = useState<StageKey | null>(() => {
    if (typeof window !== "undefined") {
      try {
        const saved = sessionStorage.getItem("mazia_active_stage") as StageKey | null;
        if (saved && ["raw", "polish", "rfd", "reject", "rto"].includes(saved)) return saved;
      } catch {}
    }
    return null;
  });
  const [drillOnlyInStock, setDrillOnlyInStock] = useState<boolean>(true);
  const [drillSearch, setDrillSearch] = useState<string>("");
  const deferredDrillSearch = useDeferredValue(drillSearch);
  const [recentlyUpdatedIds, setRecentlyUpdatedIds] = useState<Record<string, number>>({});

  // Products & Stock: SKU filter + local filter
  const [skuFilter, setSkuFilter] = useState<"all" | "no-sku" | "has-sku">("all");
  const [catalogFilterQuery, setCatalogFilterQuery] = useState("");
  const deferredCatalogQuery = useDeferredValue(catalogFilterQuery);

  // Inline Edit / Add SKU state inside Product Detail modal
  const [editingVariantId, setEditingVariantId] = useState<string | null>(null);
  const [editSkuValue, setEditSkuValue] = useState("");
  const [editLabelValue, setEditLabelValue] = useState("");
  const [editFinishValue, setEditFinishValue] = useState("");
  const [skuEditSaving, setSkuEditSaving] = useState(false);
  const [skuEditFeedback, setSkuEditFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Add New Product Modal state
  const [showAddProductModal, setShowAddProductModal] = useState(false);
  const [newProdTitle, setNewProdTitle] = useState("");
  const [newProdFinish, setNewProdFinish] = useState("Natural");
  const [newProdMaterial, setNewProdMaterial] = useState("Mango Wood");
  const [newProdImage, setNewProdImage] = useState("");
  const [newProdVariants, setNewProdVariants] = useState<DraftVariantRow[]>([
    { id: "dv_1", label: "Standard", sku: "", image: "" },
  ]);
  const [addingProduct, setAddingProduct] = useState(false);
  const [addProductError, setAddProductError] = useState("");

  // Pre-selected labels when jumping to Barcode & QR Studio via "Create QR"
  const [studioPreselectIds, setStudioPreselectIds] = useState<string[]>([]);
  const [studioOpenPreview, setStudioOpenPreview] = useState(false);

  const drillPanelRef = useRef<HTMLDivElement>(null);

  // Close Product Management modal with Escape key
  useEffect(() => {
    if (!selectedProductHandle) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setSelectedProductHandle(null);
        setSelectedVariantId(null);
        setPmPreviewVariantId(null);
        setEditingVariantId(null);
        setSkuEditFeedback(null);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedProductHandle]);

  // Auth gate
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
    } catch {}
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

  const lastFingerprintRef = useRef<string>("");

  const refreshInventory = useCallback(async () => {
    const snap = await fetchInventorySnapshot();
    const fingerprint = JSON.stringify({
      stock: snap.stock,
      dimensions: (snap as { dimensions?: Record<string, string> }).dimensions || {},
      mvId: snap.movements[0]?.id || "",
      poCount: snap.purchaseOrders?.length || 0,
      shCount: snap.shades?.length || 0,
      pkCount: snap.packaging?.length || 0,
      cpCount: snap.customProducts?.length || 0,
      ovCount: Object.keys(snap.variantOverrides || {}).length,
      evCount: Object.keys(snap.extraVariants || {}).length,
      dvCount: (snap.deletedVariantIds || []).length,
      mode: snap.mode,
    });

    if (fingerprint === lastFingerprintRef.current) {
      return;
    }
    lastFingerprintRef.current = fingerprint;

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
    setDimensionsMap((snap as { dimensions?: Record<string, string> }).dimensions || {});
    setMovements(snap.movements);
    setPurchaseOrders(snap.purchaseOrders || []);
    setShadesList(snap.shades || []);
    setPackagingList(snap.packaging || []);
    setCustomProducts(snap.customProducts || []);
    setVariantOverrides(snap.variantOverrides || {});
    setDeletedHandles(snap.deletedHandles || []);
    setExtraVariants(snap.extraVariants || {});
    setDeletedVariantIds(snap.deletedVariantIds || []);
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
            if (event.data.purchaseOrders) setPurchaseOrders(event.data.purchaseOrders);
            if (event.data.customProducts) setCustomProducts(event.data.customProducts);
            if (event.data.variantOverrides) setVariantOverrides(event.data.variantOverrides);
            if (event.data.deletedHandles) setDeletedHandles(event.data.deletedHandles);
            if (event.data.variantId) markVariantUpdated(event.data.variantId);
          }
        };
      }
    } catch {}

    function onStorage(e: StorageEvent) {
      if (
        e.key === STOCK_CACHE_KEY ||
        e.key === MOVEMENTS_CACHE_KEY ||
        e.key === PO_CACHE_KEY ||
        e.key === CUSTOM_PRODUCTS_CACHE_KEY ||
        e.key === VARIANT_OVERRIDES_CACHE_KEY
      ) {
        const snap = readLocalInventoryCache();
        setStockMap(snap.stock);
        setMovements(snap.movements);
        setPurchaseOrders(snap.purchaseOrders || []);
        setCustomProducts(snap.customProducts || []);
        setVariantOverrides(snap.variantOverrides || {});
      }
    }

    function onVisibilityOrFocus() {
      if (document.visibilityState === "visible") refreshInventory();
    }

    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", onVisibilityOrFocus);
    document.addEventListener("visibilitychange", onVisibilityOrFocus);

    const pollTimer = setInterval(() => {
      if (document.visibilityState === "visible") refreshInventory();
    }, 5000);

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

    const productsMissingSku = products.filter((p) => p.variants.some((v) => !v.hasRealSku)).length;

    return {
      totalVariants,
      readySkus,
      productsMissingSku,
      productsWithSku: products.length - productsMissingSku,
      byStage: {
        raw: rawTotal,
        polish: polishTotal,
        rfd: rfdTotal,
        reject: rejectTotal,
        rto: rtoTotal,
      } as Record<StageKey, number>,
      skuCounts,
    };
  }, [products, stockMap]);

  const filteredCatalogProducts = useMemo(() => {
    const q = deferredCatalogQuery.trim().toLowerCase();
    return products.filter((p) => {
      const hasMissingSku = p.variants.some((v) => !v.hasRealSku);
      if (skuFilter === "no-sku" && !hasMissingSku) return false;
      if (skuFilter === "has-sku" && hasMissingSku) return false;

      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.shortCode.toLowerCase().includes(q) ||
        p.finish.toLowerCase().includes(q) ||
        p.material.toLowerCase().includes(q) ||
        p.variants.some(
          (v) => v.scanCode.toLowerCase().includes(q) || v.label.toLowerCase().includes(q)
        )
      );
    });
  }, [products, skuFilter, deferredCatalogQuery]);

  function handleStageCardClick(stageKey: StageKey) {
    if (activeStageDrill === stageKey) {
      setActiveStageDrill(null);
      return;
    }
    try { sessionStorage.setItem("mazia_active_stage", stageKey); } catch {}
    setActiveStageDrill(stageKey);
    setDrillSearch("");
    setDrillOnlyInStock(totals.byStage[stageKey] > 0);
    setTimeout(() => {
      drillPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }, 60);
  }

  const drillItems = useMemo(() => {
    if (!activeStageDrill) return [];
    const q = deferredDrillSearch.trim().toLowerCase();

    const rows: {
      product: CatalogProduct;
      variant: CatalogVariant;
      inventory: VariantInventory;
      stageQty: number;
    }[] = [];

    products.forEach((product) => {
      product.variants.forEach((variant) => {
        const inventory = computeSetInventory(product, variant, stockMap);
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
  }, [activeStageDrill, deferredDrillSearch, drillOnlyInStock, products, stockMap]);

  const searchResults = useMemo((): SearchResult[] => {
    const query = deferredSearch.trim().toLowerCase();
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
            matchType: variant.hasRealSku ? "SKU" : "NO SKU",
            matchedValue: variant.scanCode,
          });
        }
      });
    });

    return results.slice(0, 12);
  }, [products, deferredSearch]);

  function navigate(section: string) {
    try { sessionStorage.setItem("mazia_active_tab", section); } catch {}
    startTabTransition(() => {
      setActive(section);
      setSelectedProductHandle(null);
      setSelectedVariantId(null);
      setEditingVariantId(null);
      setSkuEditFeedback(null);
      setProductsPageLimit(36);
      setMobileMenuOpen(false);
    setMobileSearchOpen(false);
    setMobileAccountOpen(false);
      setSearch("");
    });
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }

  function openSearchResult(result: SearchResult) {
    setActive("products");
    setSelectedProductHandle(result.product.handle);
    setSelectedVariantId(result.variant?.id ?? null);
    setEditingVariantId(null);
    setSkuEditFeedback(null);
    setSearch("");
  }

  function openCreateQrForVariants(variantIds: string[]) {
    setSelectedProductHandle(null);
    setSelectedVariantId(null);
    setEditingVariantId(null);
    setStudioPreselectIds(variantIds.map((vid) => `variant:${vid}`));
    setStudioOpenPreview(true);
    setActive("barcodes");
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }

  function startEditingVariant(v: CatalogVariant) {
    setEditingVariantId(v.id);
    setEditSkuValue(v.cleanSku || "");
    setEditLabelValue(v.label);
    setEditFinishValue(v.finish);
    setSkuEditFeedback(null);
  }

  async function handleSaveVariantSku(variant: CatalogVariant, alsoCreateQr: boolean) {
    if (skuEditSaving) return;
    setSkuEditSaving(true);
    setSkuEditFeedback(null);

    const res = await updateVariantSku({
      variantId: variant.id,
      sku: editSkuValue.trim(),
      label: editLabelValue.trim(),
      finish: editFinishValue.trim(),
    });

    setSkuEditSaving(false);

    if (!res.ok) {
      setSkuEditFeedback({ type: "error", text: res.error || "Could not save SKU." });
      return;
    }

    if (res.customProducts) setCustomProducts(res.customProducts);
    if (res.variantOverrides) setVariantOverrides(res.variantOverrides);
    setEditingVariantId(null);

    if (alsoCreateQr) {
      openCreateQrForVariants([variant.id]);
      return;
    }

    setSkuEditFeedback({
      type: "success",
      text: editSkuValue.trim()
        ? `Updated SKU to ${editSkuValue.trim()}.`
        : "Cleared custom SKU (using auto short code).",
    });
  }

  function captureOriginFromEvent(e: React.MouseEvent<HTMLElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = Math.round(rect.left + rect.width / 2);
    const cy = Math.round(rect.top + rect.height / 2);
    setModalOrigin({ x: `${cx}px`, y: `${cy}px` });
  }

  async function handleAddVariantSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedProduct || !newVarLabel.trim() || addingVariant) return;
    setAddingVariant(true);
    setSkuEditFeedback(null);
    const res = await addVariantToProduct({
      productHandle: selectedProduct.handle,
      label: newVarLabel.trim(),
      sku: newVarSku.trim() || undefined,
      finish: newVarFinish.trim() || selectedProduct.finish,
    });
    setAddingVariant(false);
    if (!res.ok) {
      setSkuEditFeedback({ type: "error", text: res.error || "Could not add variant." });
      return;
    }
    if (res.extraVariants) setExtraVariants(res.extraVariants);
    if (res.deletedVariantIds) setDeletedVariantIds(res.deletedVariantIds);
    setNewVarLabel("");
    setNewVarSku("");
    setNewVarFinish("");
    setShowAddVariantForm(false);
    setSkuEditFeedback({ type: "success", text: `Added new variant "${newVarLabel.trim()}".` });
  }

  async function handleDeleteVariant(variant: CatalogVariant, productHandle: string) {
    const confirmed = window.confirm(`Delete variant "${variant.label}" (${variant.scanCode}) from this product?`);
    if (!confirmed) return;
    const res = await deleteVariantFromProduct({ variantId: variant.id, productHandle });
    if (!res.ok) {
      setSkuEditFeedback({ type: "error", text: res.error || "Could not delete variant." });
      return;
    }
    if (res.extraVariants) setExtraVariants(res.extraVariants);
    if (res.deletedVariantIds) setDeletedVariantIds(res.deletedVariantIds);
    setSkuEditFeedback({ type: "success", text: `Removed variant "${variant.label}".` });
  }

  async function handleDeleteVariantStock(variant: CatalogVariant, productTitle: string) {
    const confirmed = window.confirm(
      `Reset all stock (Raw, Polish, RFD, Reject, RTO) to 0 for "${productTitle} — ${variant.label}" (${variant.scanCode})?`
    );
    if (!confirmed) return;
    const res = await deleteVariantStock({ variant, productTitle });
    if (!res.ok) {
      setSkuEditFeedback({ type: "error", text: res.error || "Could not delete stock." });
      return;
    }
    if (res.stock) setStockMap(res.stock);
    if (res.movements) setMovements(res.movements);
    setSkuEditFeedback({ type: "success", text: `Cleared stock to 0 for ${variant.scanCode}.` });
  }

  async function handleDeleteProduct(product: CatalogProduct) {
    const confirmed = window.confirm(`Delete "${product.title}" from the dashboard catalog?`);
    if (!confirmed) return;
    const res = await deleteProduct(product.handle);
    if (!res.ok) {
      setSkuEditFeedback({ type: "error", text: res.error || "Could not delete product." });
      return;
    }
    if (res.customProducts) setCustomProducts(res.customProducts);
    if (res.deletedHandles) setDeletedHandles(res.deletedHandles);
    setSelectedProductHandle(null);
    setSelectedVariantId(null);
    setPmPreviewVariantId(null);
  }

  function openAddProductModal() {
    setNewProdTitle("");
    setNewProdFinish("Natural");
    setNewProdMaterial("Mango Wood");
    setNewProdImage("");
    setNewProdVariants([{ id: `dv_${Date.now()}`, label: "Standard", sku: "", image: "" }]);
    setAddProductError("");
    setShowAddProductModal(true);
  }

  function addDraftVariantRow() {
    setNewProdVariants((prev) => [
      ...prev,
      { id: `dv_${Date.now()}_${prev.length + 1}`, label: `Variant ${prev.length + 1}`, sku: "", image: "" },
    ]);
  }

  function updateDraftVariantRow(id: string, field: keyof DraftVariantRow, value: string) {
    setNewProdVariants((prev) => prev.map((row) => (row.id === id ? { ...row, [field]: value } : row)));
  }

  function removeDraftVariantRow(id: string) {
    setNewProdVariants((prev) => (prev.length > 1 ? prev.filter((r) => r.id !== id) : prev));
  }

  async function handleCreateProduct(alsoCreateQr: boolean) {
    if (addingProduct) return;
    setAddProductError("");

    if (!newProdTitle.trim()) {
      setAddProductError("Please enter a product name.");
      return;
    }

    setAddingProduct(true);
    const res = await addCustomProduct({
      title: newProdTitle.trim(),
      finish: newProdFinish.trim() || "Standard Finish",
      material: newProdMaterial.trim() || "Handcrafted",
      image: newProdImage.trim() || undefined,
      variants: newProdVariants.map((v, idx) => ({
        sku: v.sku.trim() || undefined,
        label: v.label.trim() || (newProdVariants.length === 1 ? "Standard" : `Variant ${idx + 1}`),
        finish: newProdFinish.trim() || undefined,
        image: v.image.trim() || newProdImage.trim() || undefined,
      })),
    });
    setAddingProduct(false);

    if (!res.ok || !res.product) {
      setAddProductError(res.error || "Could not create product.");
      return;
    }

    if (res.customProducts) setCustomProducts(res.customProducts);
    if (res.variantOverrides) setVariantOverrides(res.variantOverrides);
    setShowAddProductModal(false);

    if (alsoCreateQr) {
      openCreateQrForVariants(res.product.variants.map((v) => v.id));
    } else {
      setActive("products");
      setSkuFilter("all");
      setSelectedProductHandle(res.product.handle);
    }
  }

  function exportActivityCsv() {
    const headers = [
      "Timestamp", "SKU", "Product", "Variant", "Action", "Stage", "Target Stage",
      "Qty", "Reason", "Note", "Raw After", "Polish After", "RFD After", "Reject After", "RTO After",
    ];
    const rows = movements.map((m) => [
      m.timestamp, m.sku, m.productTitle, m.variantLabel, m.action, m.stage, m.targetStage || "",
      String(m.quantity), m.reason, m.note || "",
      String(m.balanceAfter.raw), String(m.balanceAfter.polish), String(m.balanceAfter.rfd ?? 0),
      String(m.balanceAfter.reject ?? 0), String(m.balanceAfter.rto ?? 0),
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
        <button
          type="button"
          className="mobile-topbar-logo"
          onClick={() => navigate("overview")}
          style={{ background: "none", border: 0, padding: 0, cursor: "pointer" }}
        >
          MÂZIA<span>.</span>
        </button>

        <div style={{ display: "flex", gap: 8, alignItems: "center", position: "relative" }}>
          <a className="mobile-scan-pill" href="/scan">
            <span>⌖</span> Scan Tag
          </a>
          <button
            type="button"
            className="mobile-account-btn"
            aria-label="Account"
            onClick={() => {
              setMobileAccountOpen((v) => !v);
              setMobileMenuOpen(false);
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
              <circle cx="12" cy="7" r="4" />
            </svg>
          </button>

          {mobileAccountOpen && (
            <div className="mobile-account-popover">
              <div className="mobile-account-meta">
                <strong>{staffEmail}</strong>
                <span>{syncMode.toUpperCase()}</span>
              </div>
              <button
                type="button"
                className="mobile-account-signout"
                onClick={handleSignOut}
              >
                Sign Out
              </button>
            </div>
          )}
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
          <a className="nav-item" href="/scan" style={{ textDecoration: "none" }}>
            <span className="nav-icon">⌖</span>
            Open Scanner
          </a>
        </nav>

        <div className="sidebar-bottom">
          <div className="staff-avatar">M</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <strong style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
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
                <button className="global-search-clear" onClick={() => setSearch("")} aria-label="Clear search">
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
                              src={result.variant?.image || result.product.image || ""}
                              alt={result.product.title}
                            />
                          ) : (
                            <span>—</span>
                          )}
                        </div>

                        <div className="search-result-info">
                          <strong>{result.product.title}</strong>
                          <span>{result.variant ? result.variant.label : result.product.finish}</span>
                          <small>{result.matchedValue}</small>
                        </div>

                        <span className="search-result-type">{result.matchType}</span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            <button type="button" className="secondary-action refresh-stock-btn" onClick={refreshInventory}>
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
                  Tap any stage card below to inspect its live product list — counts update automatically as stock moves.
                </p>
              </div>
              <span className="live-sync-pill">
                <i /> LIVE SYNC · {products.length} ITEMS / {totals.totalVariants} SKUS
              </span>
            </div>

            <div className="overview-cards five-stage-cards" role="group" aria-label="Inventory stages">
              {STAGE_CARDS.map((card) => {
                const count = totals.byStage[card.key];
                const skuCount = totals.skuCounts[card.key];
                const isSelected = activeStageDrill === card.key;
                return (
                  <button
                    key={card.key}
                    type="button"
                    className={`stage-kpi-btn kpi-${card.key} ${isSelected ? "active" : ""}`}
                    onClick={() => handleStageCardClick(card.key)}
                  >
                    <div>
                      <div className="kpi-card-top">
                        <span>{card.title}</span>
                        <i className={`kpi-dot dot-${card.key}`} />
                      </div>
                      <strong>{count}</strong>
                      <small>
                        {card.subtitle} · {skuCount} SKU{skuCount === 1 ? "" : "s"}
                      </small>
                    </div>
                    <div className="kpi-card-cta">
                      <span>{isSelected ? "VIEWING LIST" : "VIEW PRODUCTS"}</span>
                    </div>
                  </button>
                );
              })}
            </div>

            {activeStageDrill && activeStageMeta && (
              <section
                className="stage-drilldown-panel"
                ref={drillPanelRef}
                aria-label={`${activeStageMeta.title} products`}
              >
                <div className="drilldown-header">
                  <div className="drilldown-title-block">
                    <span className="panel-eyebrow">
                      LIVE STAGE BREAKDOWN · {totals.byStage[activeStageDrill]} TOTAL UNITS
                    </span>
                    <h2>
                      {activeStageMeta.title} ({drillItems.length} SKU{drillItems.length === 1 ? "" : "s"})
                    </h2>
                    <p>
                      {activeStageMeta.subtitle}. Updates live whenever stock is moved via Update Stock or QR scan.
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
                      className={`drilldown-filter-btn ${drillOnlyInStock ? "active" : ""}`}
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
                    Currently <strong>0 units</strong> in {activeStageMeta.title}. Showing all SKUs below — click{" "}
                    <strong>Update Stock</strong> on any SKU to add or move units and watch this list update live.
                  </div>
                )}

                {drillItems.length === 0 ? (
                  <div className="drilldown-empty-note">
                    No matching SKUs found. Try clearing the search filter or toggling <strong>Showing All</strong>.
                  </div>
                ) : (
                  <div className="drilldown-list">
                    {drillItems.map(({ product, variant, inventory, stageQty }) => {
                      const isUpdated = Boolean(recentlyUpdatedIds[variant.id]);
                      return (
                        <div
                          className={`drilldown-item-row ${isUpdated ? "just-updated" : ""}`}
                          key={variant.id}
                        >
                          <div className="drilldown-item-main">
                            <div className="drilldown-thumb">
                              {variant.image ? (
                                <img src={variant.image} alt={variant.label} loading="lazy" />
                              ) : (
                                <span>—</span>
                              )}
                            </div>

                            <div className="drilldown-meta">
                              <strong>
                                {product.title} — {variant.label}
                              </strong>
                              <span>
                                SKU: <strong>{variant.scanCode}</strong> · Finish: {variant.finish} · {product.material}
                              </span>
                              <small>
                                <span className="stage-pill-group" style={{ marginTop: 4 }}>
                                  <span className={`stage-pill stage-${activeStageDrill}`}>
                                    {activeStageDrill === "raw"
                                      ? "Raw"
                                      : activeStageDrill === "polish"
                                        ? "Polish"
                                        : activeStageDrill === "rfd"
                                          ? "RFD"
                                          : activeStageDrill === "reject"
                                            ? "Reject"
                                            : "RTO"}
                                    : {stageQty}
                                  </span>
                                </span>
                              </small>
                            </div>
                          </div>

                          <div className="drilldown-item-right">
                            <div className="drilldown-focus-count">
                              <strong>{stageQty}</strong>
                              <span>{isUpdated ? "UPDATED" : activeStageDrill.toUpperCase()}</span>
                            </div>

                            <a
                              className="open-landing-link"
                              href={`/p/${encodeURIComponent(variant.scanCode)}?stage=${activeStageDrill}`}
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
                <h2>Create Inward POs, add SKUs, or print compact QR tags.</h2>
                <p>
                  Place vendor POs to bring Raw inventory in, assign missing SKUs on existing products, or generate
                  compact QR labels.
                </p>
              </div>

              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <button className="primary-action" onClick={() => navigate("po-inward")}>
                  Open PO Inward
                </button>
                <button
                  className="secondary-action"
                  onClick={() => {
                    navigate("products");
                    setSkuFilter("no-sku");
                  }}
                >
                  View No-SKU Products ({totals.productsMissingSku})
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
            shades={shadesList}
            packaging={packagingList}
            onDataUpdated={(payload) => {
              if (payload.stock) setStockMap(payload.stock);
              if (payload.movements) setMovements(payload.movements);
              if (payload.purchaseOrders) setPurchaseOrders(payload.purchaseOrders);
            }}
          />
        )}

        {active === "products" && (
          <div className="catalogue">
            <div className="catalogue-intro">
              <div>
                <span className="panel-eyebrow">PRODUCT &amp; SKU MANAGER</span>
                <h2>All products.</h2>
                <p>
                  Add new products, assign or edit SKUs on existing items, and generate compact QR tags.
                </p>
              </div>

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="primary-action"
                  onClick={(e) => {
                    captureOriginFromEvent(e);
                    openAddProductModal();
                  }}
                >
                  + Add Product
                </button>
              </div>
            </div>

            <div className="products-filter-bar">
              <div className="po-filter-pills">
                <button
                  type="button"
                  className={skuFilter === "all" ? "active" : ""}
                  onClick={() => setSkuFilter("all")}
                >
                  All Products ({products.length})
                </button>
                <button
                  type="button"
                  className={skuFilter === "no-sku" ? "active" : ""}
                  onClick={() => setSkuFilter("no-sku")}
                >
                  No SKU ({totals.productsMissingSku})
                </button>
                <button
                  type="button"
                  className={skuFilter === "has-sku" ? "active" : ""}
                  onClick={() => setSkuFilter("has-sku")}
                >
                  Has SKU ({totals.productsWithSku})
                </button>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <input
                  type="search"
                  className="po-table-search"
                  placeholder="Filter products, SKU, finish..."
                  value={catalogFilterQuery}
                  onChange={(e) => setCatalogFilterQuery(e.target.value)}
                />
              </div>
            </div>

            {selectedProduct && (() => {
              const showcaseVariant =
                selectedProduct.variants.find((v) => v.id === (pmPreviewVariantId || selectedVariantId)) ||
                selectedProduct.variants[0];

              const productTotals = selectedProduct.variants.reduce(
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

              function closeProductStudio() {
                setSelectedProductHandle(null);
                setSelectedVariantId(null);
                setPmPreviewVariantId(null);
                setEditingVariantId(null);
                setSkuEditFeedback(null);
              }

              return (
                <div
                  className="pm-modal-backdrop"
                  role="dialog"
                  aria-modal="true"
                  aria-label={selectedProduct.title}
                  onClick={(e) => {
                    if (e.target === e.currentTarget) closeProductStudio();
                  }}
                >
                  <div
                    className="pm-studio-sheet"
                    style={{ "--origin-x": modalOrigin.x, "--origin-y": modalOrigin.y } as React.CSSProperties}
                  >
                    <div className="pm-studio-topbar">
                      <div className="pm-topbar-brand">
                        <span className="pm-wordmark-badge">MÂZIA</span>
                        <span className="pm-meta-chip">{selectedProduct.shortCode}</span>
                        <span className="pm-meta-chip wood">{selectedProduct.material}</span>
                        {selectedProduct.isCustom && <span className="pm-meta-chip">CUSTOM</span>}
                      </div>

                      <div className="pm-topbar-actions">
                        <button
                          type="button"
                          className="primary-action"
                          onClick={() => openCreateQrForVariants(selectedProduct.variants.map((v) => v.id))}
                        >
                          Create All QRs ({selectedProduct.variants.length})
                        </button>
                        <button
                          type="button"
                          className="pm-danger-btn"
                          onClick={() => handleDeleteProduct(selectedProduct)}
                        >
                          Delete Product
                        </button>
                        <button
                          type="button"
                          className="pm-close-circle"
                          onClick={closeProductStudio}
                          aria-label="Close product studio"
                        >
                          ×
                        </button>
                      </div>
                    </div>

                    <div className="pm-studio-body">
                      <aside className="pm-showcase-card">
                        <div className="pm-pedestal-frame">
                          {showcaseVariant?.image || selectedProduct.image ? (
                            <img
                              src={showcaseVariant?.image || selectedProduct.image || ""}
                              alt={selectedProduct.title}
                            />
                          ) : (
                            <div className="pm-pedestal-placeholder">MÂZIA</div>
                          )}
                        </div>

                        <span className="panel-eyebrow">PRODUCT IDENTITY</span>
                        <h2 className="pm-showcase-title">{selectedProduct.title}</h2>

                        <div className="pm-spec-grid">
                          <div className="pm-spec-tile">
                            <span>DEFAULT FINISH</span>
                            <strong>{selectedProduct.finish}</strong>
                          </div>
                          <div className="pm-spec-tile">
                            <span>MATERIAL</span>
                            <strong>{selectedProduct.material}</strong>
                          </div>
                        </div>

                        <div className="pm-total-strip">
                          <span>TOTAL ACROSS VARIANTS</span>
                          <strong>
                            R:{productTotals.raw} · P:{productTotals.polish} · RFD:{productTotals.rfd}
                          </strong>
                        </div>
                      </aside>

                      <div className="pm-variants-col">
                        <div className="pm-variants-header">
                          <div>
                            <span className="panel-eyebrow">SKU &amp; STAGE INVENTORY</span>
                            <h3>Variants ({selectedProduct.variants.length})</h3>
                          </div>
                          <button
                            type="button"
                            className="secondary-action"
                            style={{ height: 34, padding: "0 13px", fontSize: 11.5 }}
                            onClick={() => setShowAddVariantForm((v) => !v)}
                          >
                            {showAddVariantForm ? "Cancel" : "+ Add Variant"}
                          </button>
                        </div>

                        {showAddVariantForm && (
                          <form className="inline-sku-editor" onSubmit={handleAddVariantSubmit} style={{ marginTop: 0 }}>
                            <div className="po-row-3">
                              <div className="po-field">
                                <label>VARIANT LABEL *</label>
                                <input
                                  type="text"
                                  placeholder="e.g. Large / Walnut"
                                  value={newVarLabel}
                                  onChange={(e) => setNewVarLabel(e.target.value)}
                                  required
                                />
                              </div>
                              <div className="po-field">
                                <label>SKU (OPTIONAL)</label>
                                <input
                                  type="text"
                                  placeholder="e.g. MZ-TL-99-L"
                                  value={newVarSku}
                                  onChange={(e) => setNewVarSku(e.target.value)}
                                />
                              </div>
                              <div className="po-field">
                                <label>FINISH</label>
                                <input
                                  type="text"
                                  placeholder={selectedProduct.finish}
                                  value={newVarFinish}
                                  onChange={(e) => setNewVarFinish(e.target.value)}
                                />
                              </div>
                            </div>
                            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 10 }}>
                              <button type="submit" className="primary-action" disabled={addingVariant}>
                                {addingVariant ? "Adding..." : "Save Variant"}
                              </button>
                            </div>
                          </form>
                        )}

                        {skuEditFeedback && (
                          <p className={`po-banner ${skuEditFeedback.type}`} style={{ marginTop: 0 }} role="status">
                            {skuEditFeedback.text}
                          </p>
                        )}

                        {selectedProduct.variants.map((variant) => {
                          const inv = computeSetInventory(selectedProduct, variant, stockMap);
                          const dim = resolveVariantDimensions(dimensionsMap, variant);
                          const isEditing = editingVariantId === variant.id;
                          const isHighlighted =
                            selectedVariantId === variant.id || pmPreviewVariantId === variant.id;

                          return (
                            <div
                              key={variant.id}
                              className={`pm-variant-glass-card ${isHighlighted ? "is-highlighted" : ""}`}
                              onClick={() => setPmPreviewVariantId(variant.id)}
                            >
                              <div className="pm-variant-top">
                                <div className="pm-variant-thumb">
                                  {variant.image ? (
                                    <img src={variant.image} alt={variant.label} loading="lazy" />
                                  ) : (
                                    <span>—</span>
                                  )}
                                </div>

                                <div className="pm-variant-title-block">
                                  <div className="pm-variant-title-row">
                                    <strong>{variant.label}</strong>
                                    <span className={`sku-status ${variant.hasRealSku ? "ready" : "missing"}`}>
                                      {variant.hasRealSku
                                        ? `SKU: ${variant.cleanSku}`
                                        : `NO SKU · Tag ${variant.scanCode}`}
                                    </span>
                                  </div>
                                  <span className="pm-variant-sub">
                                    Finish: {variant.finish}
                                    {dim ? ` · Size: ${dim}` : ""}
                                  </span>
                                </div>
                              </div>

                              <div className="pm-stage-matrix">
                                <div className="pm-stage-cell">
                                  <span>RAW</span>
                                  <strong>{inv.raw}</strong>
                                </div>
                                <div className="pm-stage-cell">
                                  <span>POLISH</span>
                                  <strong>{inv.polish}</strong>
                                </div>
                                <div className="pm-stage-cell cell-rfd">
                                  <span>RFD</span>
                                  <strong>{inv.rfd}</strong>
                                </div>
                                <div className="pm-stage-cell cell-reject">
                                  <span>REJECT</span>
                                  <strong>{inv.reject}</strong>
                                </div>
                                <div className="pm-stage-cell cell-rto">
                                  <span>RTO</span>
                                  <strong>{inv.rto}</strong>
                                </div>
                              </div>

                              <div className="pm-variant-actions" onClick={(e) => e.stopPropagation()}>
                                <button
                                  type="button"
                                  className="secondary-action"
                                  style={{ height: 36, padding: "0 14px" }}
                                  onClick={() => (isEditing ? setEditingVariantId(null) : startEditingVariant(variant))}
                                >
                                  {isEditing ? "Cancel" : variant.hasRealSku ? "Edit SKU" : "+ Add SKU"}
                                </button>

                                <button
                                  type="button"
                                  className="secondary-action"
                                  style={{
                                    height: 36,
                                    padding: "0 14px",
                                    borderColor: "rgba(139, 94, 52, 0.35)",
                                    color: "#784c24",
                                  }}
                                  onClick={() => openCreateQrForVariants([variant.id])}
                                >
                                  Create QR
                                </button>

                                <button
                                  type="button"
                                  className="pm-danger-btn"
                                  onClick={() => handleDeleteVariantStock(variant, selectedProduct.title)}
                                >
                                  Delete Stock
                                </button>

                                <button
                                  type="button"
                                  className="pm-danger-btn"
                                  onClick={() => handleDeleteVariant(variant, selectedProduct.handle)}
                                >
                                  Delete Variant
                                </button>

                                <a
                                  className="open-landing-link"
                                  href={`/p/${encodeURIComponent(variant.scanCode)}`}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  Update Stock
                                </a>
                              </div>

                              {isEditing && (
                                <div className="inline-sku-editor" onClick={(e) => e.stopPropagation()}>
                                  <div className="po-row-3">
                                    <div className="po-field">
                                      <label>SKU CODE</label>
                                      <input
                                        type="text"
                                        placeholder="e.g. MZ-DC-01"
                                        value={editSkuValue}
                                        onChange={(e) => setEditSkuValue(e.target.value)}
                                      />
                                    </div>

                                    <div className="po-field">
                                      <label>VARIANT LABEL</label>
                                      <input
                                        type="text"
                                        placeholder="e.g. Drum Shade / Natural"
                                        value={editLabelValue}
                                        onChange={(e) => setEditLabelValue(e.target.value)}
                                      />
                                    </div>

                                    <div className="po-field">
                                      <label>FINISH</label>
                                      <input
                                        type="text"
                                        placeholder="e.g. Natural / Matte Black"
                                        value={editFinishValue}
                                        onChange={(e) => setEditFinishValue(e.target.value)}
                                      />
                                    </div>
                                  </div>

                                  <div
                                    style={{
                                      display: "flex",
                                      justifyContent: "flex-end",
                                      gap: 8,
                                      marginTop: 12,
                                      flexWrap: "wrap",
                                    }}
                                  >
                                    <button
                                      type="button"
                                      className="secondary-action"
                                      disabled={skuEditSaving}
                                      onClick={() => handleSaveVariantSku(variant, false)}
                                    >
                                      {skuEditSaving ? "Saving..." : "Save SKU"}
                                    </button>
                                    <button
                                      type="button"
                                      className="primary-action"
                                      disabled={skuEditSaving}
                                      onClick={() => handleSaveVariantSku(variant, true)}
                                    >
                                      Save &amp; Create QR
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            {!selectedProduct && (
              <>
                {filteredCatalogProducts.length === 0 ? (
                  <div className="empty-catalogue">
                    <h3>No products match this filter.</h3>
                    <p>
                      Try switching between All Products, No SKU, and Has SKU, or clearing your search filter.
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="product-grid">
                      {(deferredCatalogQuery.trim()
                        ? filteredCatalogProducts
                        : filteredCatalogProducts.slice(0, productsPageLimit)
                      ).map((product) => {
                        const hasMissingSku = product.variants.some((v) => !v.hasRealSku);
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
                            onClick={(e) => {
                              captureOriginFromEvent(e);
                              setSelectedProductHandle(product.handle);
                              setSelectedVariantId(null);
                              setEditingVariantId(null);
                              setSkuEditFeedback(null);
                            }}
                          >
                            <div className="product-card-image">
                              {product.image ? (
                                <img src={product.image} alt={product.title} loading="lazy" />
                              ) : (
                                <span>No image</span>
                              )}

                              {hasMissingSku && <span className="card-nosku-badge">NO SKU</span>}

                              <span className="variant-count">
                                {product.variants.length} SKU{product.variants.length > 1 ? "S" : ""}
                              </span>
                            </div>

                            <div className="product-card-info">
                              <span className="product-vendor">
                                {product.shortCode} · {product.finish}
                              </span>

                              <h3>{product.title}</h3>

                              <div className="product-card-footer">
                                <span>
                                  R:{pTotals.raw} · P:{pTotals.polish} · RFD:{pTotals.rfd}
                                  {pTotals.rto > 0 ? ` · RTO:${pTotals.rto}` : ""}
                                  {pTotals.reject > 0 ? ` · Rej:${pTotals.reject}` : ""}
                                </span>
                                <span>Manage</span>
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                    {!deferredCatalogQuery.trim() && filteredCatalogProducts.length > productsPageLimit && (
                      <div
                        style={{
                          marginTop: 22,
                          display: "flex",
                          justifyContent: "center",
                          gap: 10,
                          flexWrap: "wrap",
                        }}
                      >
                        <button
                          type="button"
                          className="secondary-action"
                          onClick={() => setProductsPageLimit((n) => n + 48)}
                        >
                          Load 48 More ({filteredCatalogProducts.length - productsPageLimit} remaining)
                        </button>
                        <button
                          type="button"
                          className="secondary-action"
                          onClick={() => setProductsPageLimit(filteredCatalogProducts.length)}
                        >
                          Show All ({filteredCatalogProducts.length})
                        </button>
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        )}

        {active === "shades" && (
          <SuppliesView
            kind="shade"
            title="Shade Inventory"
            subtitle="Live synced with your Shade Inventory Google Sheet tab."
            items={shadesList}
            onSaveItem={async (item) => {
              const res = await saveSupplyItem(item);
              if (res.ok && res.shades) setShadesList(res.shades);
            }}
            onDeleteItem={async (item) => {
              if (!window.confirm(`Delete "${item.name}" from Shade Inventory?`)) return;
              const res = await deleteSupplyItem(item);
              if (res.ok && res.shades) setShadesList(res.shades);
            }}
          />
        )}

        {active === "packaging" && (
          <SuppliesView
            kind="packaging"
            title="Box & Packaging Inventory"
            subtitle="Live synced with your Packaging box inventory Google Sheet tab."
            items={packagingList}
            onSaveItem={async (item) => {
              const res = await saveSupplyItem(item);
              if (res.ok && res.packaging) setPackagingList(res.packaging);
            }}
            onDeleteItem={async (item) => {
              if (!window.confirm(`Delete "${item.name}" from Packaging box inventory?`)) return;
              const res = await deleteSupplyItem(item);
              if (res.ok && res.packaging) setPackagingList(res.packaging);
            }}
          />
        )}

        {active === "barcodes" && (
          <BarcodeStudio
            products={products}
            initialSelectedIds={studioPreselectIds}
            initialOpenPreview={studioOpenPreview}
            onConsumeInitialSelection={() => {
              setStudioPreselectIds([]);
              setStudioOpenPreview(false);
            }}
          />
        )}

        {active === "activity" && (
          <div className="activity-panel">
            <div className="activity-toolbar">
              <div>
                <span className="panel-eyebrow">INVENTORY MOVEMENTS</span>
                <h2 style={{ margin: "6px 0 0", fontSize: 20 }}>Recent Log ({movements.length})</h2>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" className="secondary-action" onClick={refreshInventory}>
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
                No stock movements logged yet. Open any product&apos;s landing page or place an Inward PO to log
                inventory updates.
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
                          <div style={{ fontSize: 11, color: "#6f7064" }}>{mv.productTitle}</div>
                        </td>
                        <td>
                          <span className={`activity-badge ${mv.action}`}>{mv.action}</span>
                        </td>
                        <td style={{ textTransform: "uppercase" }}>
                          {mv.action === "transfer" ? `${mv.stage} to ${mv.targetStage}` : mv.stage}
                        </td>
                        <td>
                          <strong>
                            {mv.action === "in" ? "+" : mv.action === "out" ? "−" : "⇄"}
                            {mv.quantity}
                          </strong>
                        </td>
                        <td>
                          {mv.reason}
                          {mv.note && <div style={{ fontSize: 11, color: "#777" }}>{mv.note}</div>}
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          R:{mv.balanceAfter.raw} · P:{mv.balanceAfter.polish} · RFD:{mv.balanceAfter.rfd ?? 0} ·
                          Rej:{mv.balanceAfter.reject ?? 0} · RTO:{mv.balanceAfter.rto ?? 0}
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

      {/* ADD NEW PRODUCT MODAL */}
      {showAddProductModal && (
        <div
          className="label-preview-modal"
          role="dialog"
          aria-modal="true"
          style={{ padding: 16, overflowY: "auto" }}
        >
          <div
            className="add-product-dialog"
            style={{ "--origin-x": modalOrigin.x, "--origin-y": modalOrigin.y } as React.CSSProperties}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "flex-start",
                gap: 12,
                marginBottom: 16,
              }}
            >
              <div>
                <span className="panel-eyebrow">NEW CATALOG ITEM</span>
                <h2 style={{ fontSize: 22, fontWeight: 500, marginTop: 4 }}>Add Product &amp; Create QR</h2>
              </div>
              <button
                type="button"
                className="drilldown-close-btn"
                onClick={() => setShowAddProductModal(false)}
              >
                Close ×
              </button>
            </div>

            <div className="po-row-2">
              <div className="po-field">
                <label>PRODUCT NAME *</label>
                <input
                  type="text"
                  placeholder="e.g. Kairo Sculpted Wood Table Lamp"
                  value={newProdTitle}
                  onChange={(e) => setNewProdTitle(e.target.value)}
                />
              </div>

              <div className="po-field">
                <label>FINISH</label>
                <input
                  type="text"
                  placeholder="e.g. Natural / Matte Black / Walnut"
                  value={newProdFinish}
                  onChange={(e) => setNewProdFinish(e.target.value)}
                />
              </div>
            </div>

            <div className="po-row-2">
              <div className="po-field">
                <label>MATERIAL</label>
                <input
                  type="text"
                  placeholder="e.g. Mango Wood / Travertine"
                  value={newProdMaterial}
                  onChange={(e) => setNewProdMaterial(e.target.value)}
                />
              </div>

              <div className="po-field">
                <label>PRODUCT IMAGE URL (OPTIONAL)</label>
                <input
                  type="url"
                  placeholder="https://cdn.shopify.com/..."
                  value={newProdImage}
                  onChange={(e) => setNewProdImage(e.target.value)}
                />
              </div>
            </div>

            <div
              style={{
                marginTop: 14,
                padding: 14,
                borderRadius: 12,
                background: "#f5f3eb",
                border: "1px solid #e3e0d5",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: 10,
                }}
              >
                <span className="panel-eyebrow">VARIANTS &amp; SKUS ({newProdVariants.length})</span>
                <button
                  type="button"
                  className="secondary-action"
                  style={{ height: 32, padding: "0 10px", fontSize: 11 }}
                  onClick={addDraftVariantRow}
                >
                  + Add Variant
                </button>
              </div>

              <div style={{ display: "grid", gap: 10 }}>
                {newProdVariants.map((row, idx) => (
                  <div
                    key={row.id}
                    style={{
                      padding: 10,
                      borderRadius: 10,
                      background: "#fff",
                      border: "1px solid #e4e2d8",
                    }}
                  >
                    <div className="po-row-3">
                      <div className="po-field">
                        <label>VARIANT {idx + 1} LABEL</label>
                        <input
                          type="text"
                          placeholder="e.g. Drum Shade / Large"
                          value={row.label}
                          onChange={(e) => updateDraftVariantRow(row.id, "label", e.target.value)}
                        />
                      </div>

                      <div className="po-field">
                        <label>SKU (OPTIONAL)</label>
                        <input
                          type="text"
                          placeholder="e.g. MZ-TL-112-DRM"
                          value={row.sku}
                          onChange={(e) => updateDraftVariantRow(row.id, "sku", e.target.value)}
                        />
                      </div>

                      <div className="po-field">
                        <label>VARIANT IMAGE URL (OPTIONAL)</label>
                        <input
                          type="url"
                          placeholder="Uses main image if blank"
                          value={row.image}
                          onChange={(e) => updateDraftVariantRow(row.id, "image", e.target.value)}
                        />
                      </div>
                    </div>

                    {newProdVariants.length > 1 && (
                      <div style={{ marginTop: 8, textAlign: "right" }}>
                        <button
                          type="button"
                          className="po-btn-delete"
                          onClick={() => removeDraftVariantRow(row.id)}
                        >
                          Remove Variant
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {addProductError && (
              <p className="po-banner error" role="alert">
                {addProductError}
              </p>
            )}

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: 8,
                marginTop: 18,
                flexWrap: "wrap",
              }}
            >
              <button
                type="button"
                className="secondary-action"
                disabled={addingProduct}
                onClick={() => handleCreateProduct(false)}
              >
                {addingProduct ? "Saving..." : "Save Product"}
              </button>
              <button
                type="button"
                className="primary-action"
                disabled={addingProduct}
                onClick={() => handleCreateProduct(true)}
              >
                {addingProduct ? "Saving..." : "Save & Create QR"}
              </button>
            </div>
          </div>
        </div>
      )}

      
      {/* MOBILE SEARCH OVERLAY (BLURRED BACKDROP + TOP EXPANDED SEARCH) */}
      {mobileSearchOpen && (
        <div
          className="mobile-search-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileSearchOpen(false);
          }}
        >
          <div className="mobile-search-sheet">
            <div className="mobile-search-bar">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                type="search"
                autoFocus
                placeholder="Search pages, products, SKUs..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setMobileSearchOpen(false);
                }}
              >
                Close
              </button>
            </div>

            <div className="mobile-search-results">
              {search.trim() ? (
                <>
                  {sections
                    .filter((s) => s.label.toLowerCase().includes(search.trim().toLowerCase()))
                    .map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        className="mobile-search-item"
                        onClick={() => {
                          navigate(s.id);
                          setSearch("");
                        }}
                      >
                        <span className="mobile-search-icon">{s.icon}</span>
                        <div>
                          <strong>{s.label}</strong>
                          <small>Page</small>
                        </div>
                      </button>
                    ))}
                  {searchResults.map((result, index) => (
                    <button
                      key={`${result.product.handle}-${result.variant?.id ?? "p"}-${index}`}
                      type="button"
                      className="mobile-search-item"
                      onClick={() => {
                        openSearchResult(result);
                        setMobileSearchOpen(false);
                      }}
                    >
                      <div className="mobile-search-thumb">
                        {result.variant?.image || result.product.image ? (
                          <img
                            src={result.variant?.image || result.product.image || ""}
                            alt={result.product.title}
                          />
                        ) : (
                          <span>—</span>
                        )}
                      </div>
                      <div>
                        <strong>{result.product.title}</strong>
                        <small>{result.matchedValue}</small>
                      </div>
                    </button>
                  ))}
                </>
              ) : (
                <div className="mobile-search-hint">
                  Type a page name, product, or SKU to jump directly.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* FIXED 3-ITEM MOBILE BOTTOM BAR WITH SLIDING PILL */}
      {(mobileMenuOpen || mobileAccountOpen) && (
        <div
          className="mobile-outside-backdrop"
          onClick={() => {
            setMobileMenuOpen(false);
            setMobileAccountOpen(false);
          }}
          aria-hidden="true"
        />
      )}

      {/* FIXED 3-ITEM MOBILE BOTTOM BAR WITH SLIDING PILL */}
      {(() => {
        const activeNavIdx = mobileSearchOpen
          ? 1
          : mobileMenuOpen
            ? 2
            : active === "po-inward"
              ? 0
              : -1;

        return (
          <nav
            className="mobile-bottom-nav mobile-bottom-minimal"
            aria-label="Primary mobile navigation"
          >
            {activeNavIdx >= 0 && (
              <span
                className="mobile-nav-slider"
                style={{
                  transform: `translateX(${activeNavIdx * 100}%)`,
                }}
                aria-hidden="true"
              />
            )}

            <button
              type="button"
              className={`mobile-nav-slot mobile-po-stacked ${
                activeNavIdx === 0 ? "is-active" : ""
              }`}
              onClick={() => navigate("po-inward")}
            >
              <strong>PO</strong>
              <span>Inward</span>
            </button>

            <button
              type="button"
              className={`mobile-nav-slot ${
                activeNavIdx === 1 ? "is-active" : ""
              }`}
              aria-label="Search pages and products"
              onClick={() => {
                setMobileSearchOpen(true);
                setMobileMenuOpen(false);
                setMobileAccountOpen(false);
              }}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
            </button>

            <div className="mobile-menu-anchor">
              <button
                type="button"
                className={`mobile-nav-slot ${
                  activeNavIdx === 2 ? "is-active" : ""
                }`}
                aria-label="Open navigation menu"
                onClick={() => {
                  setMobileMenuOpen((v) => !v);
                  setMobileAccountOpen(false);
                }}
              >
                <svg
                  width="21"
                  height="21"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                >
                  <line x1="4" y1="7" x2="20" y2="7" />
                  <line x1="4" y1="12" x2="20" y2="12" />
                  <line x1="4" y1="17" x2="20" y2="17" />
                </svg>
              </button>

              {mobileMenuOpen && (
                <div className="mobile-dropup-menu">
                  {sections.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={active === item.id ? "active" : ""}
                      onClick={() => navigate(item.id)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </nav>
        );
      })()}
    </main>
  );
}
