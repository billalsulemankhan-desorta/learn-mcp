export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_DRAFT_ITEMS = 30;
export const MAX_DRAFT_QUANTITY = 100_000;

export interface DraftItem {
  productId: number;
  sku: string;
  productName: string;
  quantity: number;
  /** Agreed unit cost; omitted means the product's current cost. */
  unitCost?: number;
}

export interface Draft {
  supplierId?: number;
  supplierName?: string;
  expectedDate?: string;
  notes?: string;
  items: DraftItem[];
  updatedAt: number;
  submitting: boolean;
}

export interface DraftHeader {
  supplierId?: number;
  supplierName?: string;
  expectedDate?: string;
  notes?: string;
}

/** Adds a line, merging the quantity when the product is already in the draft. */
export function mergeDraftItem(items: DraftItem[], item: DraftItem): DraftItem[] {
  const existing = items.find((line) => line.productId === item.productId);
  if (!existing) {
    return [...items, item].slice(0, MAX_DRAFT_ITEMS);
  }
  return items.map((line) =>
    line.productId === item.productId
      ? {
          ...line,
          quantity: Math.min(MAX_DRAFT_QUANTITY, line.quantity + item.quantity),
          unitCost: item.unitCost ?? line.unitCost,
        }
      : line,
  );
}

/** What is missing before the draft can become a real purchase order. */
export function draftProblems(draft: Draft | null): string[] {
  if (!draft) return ["The draft is empty."];
  const problems: string[] = [];
  if (!draft.supplierId) problems.push("supplierId is missing (pick the supplier).");
  if (draft.items.length === 0) problems.push("Add at least one product.");
  return problems;
}
