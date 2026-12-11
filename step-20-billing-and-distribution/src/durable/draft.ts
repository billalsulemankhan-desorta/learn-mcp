export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_DRAFT_ITEMS = 20;
export const MAX_DRAFT_QUANTITY = 10_000;

export interface DraftItem {
  productName: string;
  quantity: number;
}

export interface Draft {
  items: DraftItem[];
  customerEmail?: string;
  orderDate?: string;
  paymentMethod?: "Cash" | "Bank Transfer";
  salesRep?: string;
  updatedAt: number;
  submitting: boolean;
}

export interface DraftHeader {
  customerEmail?: string;
  orderDate?: string;
  paymentMethod?: "Cash" | "Bank Transfer";
  salesRep?: string;
}

/** Adds a line, merging the quantity when the product is already in the draft. */
export function mergeDraftItem(items: DraftItem[], item: DraftItem): DraftItem[] {
  const existing = items.find((line) => line.productName === item.productName);
  if (!existing) {
    return [...items, item].slice(0, MAX_DRAFT_ITEMS);
  }
  return items.map((line) =>
    line.productName === item.productName
      ? {
          ...line,
          quantity: Math.min(MAX_DRAFT_QUANTITY, line.quantity + item.quantity),
        }
      : line,
  );
}

/** What is missing before the draft can become a real order. */
export function draftProblems(draft: Draft | null): string[] {
  if (!draft) return ["The draft is empty."];
  const problems: string[] = [];
  if (!draft.customerEmail) problems.push("customerEmail is missing.");
  if (!draft.orderDate) problems.push("orderDate is missing.");
  if (!draft.paymentMethod) problems.push("paymentMethod is missing.");
  if (!draft.salesRep) problems.push("salesRep is missing.");
  if (draft.items.length === 0) problems.push("Add at least one product.");
  return problems;
}
