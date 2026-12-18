import slimProducts from "../data/catalog-index.json";

export type SlimVariant = {
  id: string;
  sku: string | null;
  options?: { name: string; value: string }[];
  optionLabel: string;
  image: string | null;
};

export type SlimProduct = {
  handle: string;
  title: string;
  vendor: string;
  image: string | null;
  parsedFinish: string | null;
  parsedMaterial: string | null;
  plainText: string;
  variants: SlimVariant[];
};

export type CatalogVariant = {
  id: string;
  productHandle: string;
  sku: string | null;
  cleanSku: string | null;
  scanCode: string;
  fallbackCode: string;
  hasRealSku: boolean;
  label: string;
  finish: string;
  image: string | null;
  initialStock: number;
};

export type CatalogProduct = {
  index: number;
  shortCode: string;
  handle: string;
  title: string;
  vendor: string;
  finish: string;
  material: string;
  hasShade: boolean;
  isCustom?: boolean;
  image: string | null;
  variants: CatalogVariant[];
};

export type VariantOverride = {
  sku?: string;
  label?: string;
  finish?: string;
  image?: string;
};

export type CustomProductInput = {
  handle: string;
  shortCode: string;
  title: string;
  vendor?: string;
  finish: string;
  material: string;
  image?: string | null;
  createdAt?: string;
  variants: {
    id: string;
    sku: string | null;
    label: string;
    finish?: string;
    image?: string | null;
  }[];
};

export type StageKey = "raw" | "polish" | "rfd" | "reject" | "rto";

export const ALL_STAGES: StageKey[] = ["raw", "polish", "rfd", "reject", "rto"];

export type VariantInventory = {
  raw: number;
  polish: number;
  rfd: number;
  reject: number;
  rto: number;
  updatedAt?: string;
};

export type InventoryMovement = {
  id: string;
  timestamp: string;
  productHandle: string;
  productTitle: string;
  variantId: string;
  variantLabel: string;
  sku: string;
  action: "in" | "out" | "transfer";
  stage: StageKey;
  targetStage?: StageKey;
  quantity: number;
  reason: string;
  note?: string;
  balanceAfter: VariantInventory;
};

export type POCategory = "Product" | "Shades" | "Packaging";
export type POOrderType =
  | "Bulk Restock"
  | "Made to Order (MTO)"
  | "Sample / Prototype"
  | "Urgent Replenishment";
export type POStatus = "Pending" | "Partial Fulfilled" | "Received";

export type PurchaseOrder = {
  id: string;
  poNumber: string;
  orderDate: string;
  deliveryDate?: string;
  receivedDate?: string;
  customSize?: string;
  category: POCategory;
  productHandle: string;
  itemName: string;
  variantId: string;
  variantLabel: string;
  sku: string;
  sellerName: string;
  orderType: POOrderType;
  orderedQty: number;
  receivedQty: number;
  status: POStatus;
  note?: string;
  createdAt: string;
  updatedAt: string;
};

const SKU_TOKEN_LABELS: Record<string, string> = {
  DRM: "Drum Shade",
  TPR: "Tapered Shade",
  BLK: "Black",
  WNT: "Walnut",
  BRN: "Brown",
  WHT: "White",
  GRN: "Green",
  TC: "Terracotta",
  NAT: "Natural",
  N: "Natural",
  T: "Tan",
  SET: "Set",
  L: "Large",
  M: "Medium",
  S: "Small",
  A: "Size A",
  B: "Size B",
};

export function cleanSkuValue(sku: string | null | undefined): string | null {
  if (!sku) return null;
  const cleaned = sku.trim().replace(/^'+/, "").trim();
  return cleaned.length > 0 ? cleaned : null;
}

function inferFinish(p: SlimProduct): string {
  if (p.parsedFinish) return p.parsedFinish;
  const text = `${p.title} ${p.plainText}`.toLowerCase();
  if (text.includes("textured matte black")) return "Textured Matte Black";
  if (text.includes("matte black")) return "Matte Black";
  if (text.includes("charcoal")) return "Charcoal";
  if (text.includes("textured brown")) return "Textured Brown";
  if (text.includes("walnut")) return "Walnut";
  if (text.includes("terracotta")) return "Terracotta";
  if (text.includes("brass")) return "Brass";
  if (text.includes("honed")) return "Honed (Matte)";
  if (text.includes("polished")) return "Polished";
  if (text.includes("natural honey")) return "Natural Honey";
  if (text.includes("dark brown")) return "Dark Brown";
  if (text.includes("warm brown")) return "Warm Brown";
  if (text.includes("mid-brown")) return "Mid-Brown";
  if (text.includes("deep brown")) return "Deep Brown";
  if (text.includes("natural")) return "Natural";
  return "Standard Finish";
}

function inferMaterial(p: SlimProduct): string {
  if (p.parsedMaterial) return p.parsedMaterial;
  const text = `${p.title} ${p.plainText}`.toLowerCase();
  if (text.includes("mango wood")) return "Mango Wood";
  if (text.includes("travertine")) return "Travertine";
  if (text.includes("marble")) return "Marble";
  if (text.includes("terrazzo")) return "Terrazzo";
  if (text.includes("sandstone")) return "Sandstone";
  if (text.includes("metal")) return "Metal";
  if (text.includes("wood") || text.includes("timber")) return "Solid Wood";
  return "Handcrafted";
}

function inferVariantLabel(
  variant: SlimVariant,
  totalVariants: number,
  index: number,
  cleanSku: string | null
): string {
  if (variant.options && variant.options.length > 0) {
    const joined = variant.options.map((o) => o.value).filter(Boolean).join(" / ");
    if (joined && joined.toLowerCase() !== "default title") return joined;
  }
  if (variant.optionLabel && variant.optionLabel.toLowerCase() !== "default title") {
    return variant.optionLabel;
  }
  if (totalVariants === 1) {
    return cleanSku ? `Standard (${cleanSku})` : "Standard";
  }
  if (cleanSku) {
    const parts = cleanSku.toUpperCase().split(/[-_\s]+/);
    const matched: string[] = [];
    for (const token of parts.slice(-2)) {
      if (SKU_TOKEN_LABELS[token]) matched.push(SKU_TOKEN_LABELS[token]);
    }
    if (matched.length > 0) return matched.join(" · ");
  }
  const imgUrl = (variant.image || "").toLowerCase();
  if (imgUrl) {
    if (imgUrl.includes("terracotta")) return "Terracotta";
    if (imgUrl.includes("natural")) return "Natural";
    if (imgUrl.includes("large")) return "Large";
    if (imgUrl.includes("medium")) return "Medium";
    if (imgUrl.includes("small")) return "Small";
    if (imgUrl.includes("black")) return "Black";
    if (imgUrl.includes("white")) return "White";
    if (imgUrl.includes("brown")) return "Brown";
    if (imgUrl.includes("green")) return "Green";
  }
  return `Variant ${index + 1}`;
}

function inferVariantFinish(
  variantLabel: string,
  cleanSku: string | null,
  productFinish: string
): string {
  const combined = `${variantLabel} ${cleanSku || ""}`.toLowerCase();
  if (/\b(blk|black)\b/.test(combined)) return "Matte Black";
  if (/\b(wnt|walnut)\b/.test(combined)) return "Walnut";
  if (/\b(brn|brown)\b/.test(combined)) return "Brown";
  if (/\b(wht|white)\b/.test(combined)) return "White";
  if (/\b(tc|terracotta)\b/.test(combined)) return "Terracotta";
  if (/\b(tan)\b/.test(combined)) return "Tan";
  if (/\b(natural)\b/.test(combined)) return "Natural";
  return productFinish;
}

const staticCatalogList: CatalogProduct[] = (slimProducts as SlimProduct[]).map(
  (product, idx) => {
    const shortCode = `P${String(idx + 1).padStart(3, "0")}`;
    const finish = inferFinish(product);
    const material = inferMaterial(product);
    const hasShade = /lamp|pendant|shade|sconce|light/i.test(
      `${product.title} ${product.handle}`
    );

    const variants: CatalogVariant[] = (product.variants || []).map((v, vIdx) => {
      const cleanSku = cleanSkuValue(v.sku);
      const fallbackCode = `${shortCode}-V${vIdx + 1}`;
      const scanCode = cleanSku || fallbackCode;
      const label = inferVariantLabel(
        v,
        product.variants.length,
        vIdx,
        cleanSku
      );
      const variantFinish = inferVariantFinish(label, cleanSku, finish);

      return {
        id: v.id,
        productHandle: product.handle,
        sku: v.sku,
        cleanSku,
        scanCode,
        fallbackCode,
        hasRealSku: Boolean(cleanSku),
        label,
        finish: variantFinish,
        image: v.image || product.image || null,
        initialStock: 0,
      };
    });

    return {
      index: idx + 1,
      shortCode,
      handle: product.handle,
      title: product.title,
      vendor: product.vendor || "MÂZIA",
      finish,
      material,
      hasShade,
      isCustom: false,
      image: product.image || variants[0]?.image || null,
      variants,
    };
  }
);

export function getAllProducts(): CatalogProduct[] {
  return staticCatalogList;
}

export type ExtraVariantInput = {
  id: string;
  productHandle: string;
  sku: string | null;
  label: string;
  finish?: string;
  image?: string | null;
};

export function buildMergedCatalog(
  customProducts: CustomProductInput[] = [],
  variantOverrides: Record<string, VariantOverride> = {},
  deletedHandles: string[] = [],
  extraVariants: Record<string, ExtraVariantInput[]> = {},
  deletedVariantIds: string[] = []
): CatalogProduct[] {
  const hasOverrides = Object.keys(variantOverrides).length > 0;
  const deletedSet = new Set(deletedHandles);
  const deletedVarSet = new Set(deletedVariantIds);
  const hasExtras = Object.keys(extraVariants).length > 0;
  if (customProducts.length === 0 && !hasOverrides && deletedSet.size === 0 && !hasExtras && deletedVarSet.size === 0) {
    return staticCatalogList;
  }

  const mergedStatic = hasOverrides
    ? staticCatalogList.map((product) => {
        if (!product.variants.some((v) => variantOverrides[v.id])) {
          return product;
        }
        const updatedVariants = product.variants.map((variant) => {
          const ov = variantOverrides[variant.id];
          if (!ov) return variant;

          const hasSkuKey = Object.prototype.hasOwnProperty.call(ov, "sku");
          const nextCleanSku = hasSkuKey
            ? cleanSkuValue(ov.sku)
            : variant.cleanSku;
          const nextScanCode = nextCleanSku || variant.fallbackCode;
          const nextLabel = ov.label?.trim() || variant.label;
          const nextFinish = ov.finish?.trim() || variant.finish;
          const nextImage = ov.image?.trim() || variant.image;

          return {
            ...variant,
            sku: nextCleanSku,
            cleanSku: nextCleanSku,
            scanCode: nextScanCode,
            hasRealSku: Boolean(nextCleanSku),
            label: nextLabel,
            finish: nextFinish,
            image: nextImage,
          };
        });

        const extraList = (extraVariants[product.handle] || []).map((ev, eIdx) => {
          const ov = variantOverrides[ev.id];
          const rawSku = ov && Object.prototype.hasOwnProperty.call(ov, "sku") ? ov.sku : ev.sku;
          const cleanSku = cleanSkuValue(rawSku);
          const fallbackCode = `${product.shortCode}-E${eIdx + 1}`;
          return {
            id: ev.id,
            productHandle: product.handle,
            sku: cleanSku,
            cleanSku,
            scanCode: cleanSku || fallbackCode,
            fallbackCode,
            hasRealSku: Boolean(cleanSku),
            label: ov?.label?.trim() || ev.label?.trim() || `Variant ${eIdx + 1}`,
            finish: ov?.finish?.trim() || ev.finish?.trim() || product.finish,
            image: ov?.image?.trim() || ev.image || product.image || null,
            initialStock: 0,
          };
        });
        const filteredVars = [...updatedVariants, ...extraList].filter((v) => !deletedVarSet.has(v.id));
        return { ...product, variants: filteredVars };
      })
    : staticCatalogList.map((product) => {
        const extraList = (extraVariants[product.handle] || []).map((ev, eIdx) => {
          const cleanSku = cleanSkuValue(ev.sku);
          const fallbackCode = `${product.shortCode}-E${eIdx + 1}`;
          return {
            id: ev.id,
            productHandle: product.handle,
            sku: cleanSku,
            cleanSku,
            scanCode: cleanSku || fallbackCode,
            fallbackCode,
            hasRealSku: Boolean(cleanSku),
            label: ev.label?.trim() || `Variant ${eIdx + 1}`,
            finish: ev.finish?.trim() || product.finish,
            image: ev.image || product.image || null,
            initialStock: 0,
          };
        });
        if (extraList.length === 0 && !product.variants.some((v) => deletedVarSet.has(v.id))) {
          return product;
        }
        return { ...product, variants: [...product.variants, ...extraList].filter((v) => !deletedVarSet.has(v.id)) };
      });

  if (customProducts.length === 0) return deletedSet.size ? mergedStatic.filter((p) => !deletedSet.has(p.handle)) : mergedStatic;

  const mappedCustom: CatalogProduct[] = customProducts.map((cp, idx) => {
    const index = staticCatalogList.length + idx + 1;
    const shortCode = cp.shortCode || `P${String(index).padStart(3, "0")}`;
    const finish = cp.finish?.trim() || "Standard Finish";
    const material = cp.material?.trim() || "Handcrafted";
    const hasShade = /lamp|pendant|shade|sconce|light/i.test(cp.title);

    const variants: CatalogVariant[] = (cp.variants || []).map((v, vIdx) => {
      const ov = variantOverrides[v.id];
      const rawSku =
        ov && Object.prototype.hasOwnProperty.call(ov, "sku")
          ? ov.sku
          : v.sku;
      const cleanSku = cleanSkuValue(rawSku);
      const fallbackCode = `${shortCode}-V${vIdx + 1}`;
      const scanCode = cleanSku || fallbackCode;
      const label =
        ov?.label?.trim() ||
        v.label?.trim() ||
        (cp.variants.length === 1 ? "Standard" : `Variant ${vIdx + 1}`);
      const variantFinish = ov?.finish?.trim() || v.finish?.trim() || finish;
      const image = ov?.image?.trim() || v.image || cp.image || null;

      return {
        id: v.id,
        productHandle: cp.handle,
        sku: cleanSku,
        cleanSku,
        scanCode,
        fallbackCode,
        hasRealSku: Boolean(cleanSku),
        label,
        finish: variantFinish,
        image,
        initialStock: 0,
      };
    });

    return {
      index,
      shortCode,
      handle: cp.handle,
      title: cp.title,
      vendor: cp.vendor || "MÂZIA",
      finish,
      material,
      hasShade,
      isCustom: true,
      image: cp.image || variants[0]?.image || null,
      variants,
    };
  });

  const combined = [...mappedCustom, ...mergedStatic];
  return deletedSet.size ? combined.filter((p) => !deletedSet.has(p.handle)) : combined;
}

export type LookupMatch = {
  product: CatalogProduct;
  variant: CatalogVariant | null;
  matchedBy: "variant" | "parent";
};

export function extractCodeFromScan(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return "";

  try {
    if (/^https?:\/\//i.test(trimmed)) {
      const url = new URL(trimmed);
      const parts = url.pathname.split("/").filter(Boolean);
      const pIdx = parts.findIndex((seg) => seg === "p" || seg === "scanner");
      if (pIdx !== -1 && parts[pIdx + 1]) {
        return decodeURIComponent(parts[pIdx + 1]).trim();
      }
      if (parts.length > 0) {
        return decodeURIComponent(parts[parts.length - 1]).trim();
      }
    }
  } catch {
    // Not a URL; fall through
  }

  return trimmed.replace(/^\/?(?:p|scanner)\//i, "").trim();
}

export function lookupInCatalog(
  products: CatalogProduct[],
  rawCode: string
): LookupMatch | null {
  const normalized = extractCodeFromScan(rawCode).replace(/^'+/, "").toLowerCase();
  if (!normalized) return null;

  for (const product of products) {
    for (const variant of product.variants) {
      const candidates = [
        variant.scanCode,
        variant.cleanSku,
        variant.sku,
        variant.fallbackCode,
        variant.id,
      ]
        .filter(Boolean)
        .map((s) => String(s).trim().toLowerCase());

      if (candidates.includes(normalized)) {
        return { product, variant, matchedBy: "variant" };
      }
    }
  }

  for (const product of products) {
    const parentCandidates = [
      product.shortCode,
      product.handle,
      `mzp-${product.handle}`,
    ].map((s) => s.toLowerCase());

    if (parentCandidates.includes(normalized)) {
      return {
        product,
        variant: product.variants[0] || null,
        matchedBy: "parent",
      };
    }
  }

  return null;
}

export function lookupCatalogByCode(rawCode: string): LookupMatch | null {
  return lookupInCatalog(staticCatalogList, rawCode);
}

export function normalizeVariantInventory(
  raw?: Partial<VariantInventory> | null
): VariantInventory {
  return {
    raw: Math.max(0, Number(raw?.raw) || 0),
    polish: Math.max(0, Number(raw?.polish) || 0),
    rfd: Math.max(0, Number(raw?.rfd) || 0),
    reject: Math.max(0, Number(raw?.reject) || 0),
    rto: Math.max(0, Number(raw?.rto) || 0),
    updatedAt: raw?.updatedAt,
  };
}

export function getDefaultVariantInventory(
  _variant?: CatalogVariant
): VariantInventory {
  return {
    raw: 0,
    polish: 0,
    rfd: 0,
    reject: 0,
    rto: 0,
  };
}
