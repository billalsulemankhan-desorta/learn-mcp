import { useEffect, useState, type CSSProperties } from "react";
import { BlockList } from "./blocks";
import { baseStyles, colors, parseStructured, useWidget } from "./shared";
import type { Block, Draft, DraftPayload } from "./view-model";

function headerLines(draft: Draft | null): string[] {
  if (!draft) return ["No draft yet. Add a product below to start one."];
  return [
    draft.supplierName ? `Supplier: ${draft.supplierName}` : "Supplier: not set",
    draft.expectedDate ? `Expected: ${draft.expectedDate}` : "Expected date: not set",
    draft.notes ? `Notes: ${draft.notes}` : "Notes: none",
  ];
}

/**
 * Linked to add_to_po_draft and view_po_draft.
 *
 * Composes the library: a form block adds a line (the form calls
 * add_to_po_draft through the host), a table shows the draft, and two buttons
 * call submit_po_draft or clear_po_draft. The draft itself lives in the user's
 * Durable Object, so it survives between messages.
 */
export function PoDraft() {
  const { app, toolResult, isConnected, error } = useWidget();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const payload = parseStructured<DraftPayload>(toolResult);
    if (payload) setDraft(payload.draft);
  }, [toolResult]);

  async function run(tool: "submit_po_draft" | "clear_po_draft") {
    if (!app) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await app.callServerTool({ name: tool, arguments: {} });
      const first = result.content?.[0];
      setMessage(first && first.type === "text" ? first.text : "Done.");
      if (!result.isError) setDraft(null);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "The call failed.");
    } finally {
      setBusy(false);
    }
  }

  if (error) return <p style={{ ...baseStyles, color: colors.danger }}>Widget error: {error.message}</p>;
  if (!isConnected) return <p style={baseStyles}>Connecting…</p>;

  const blocks: Block[] = [
    {
      kind: "table",
      title: "Draft lines",
      columns: [
        { key: "product", label: "Product" },
        { key: "quantity", label: "Quantity", align: "right" },
        { key: "cost", label: "Unit cost", align: "right" },
      ],
      rows: (draft?.items ?? []).map((item) => ({
        product: `${item.sku} ${item.productName}`,
        quantity: item.quantity,
        cost: item.unitCost !== undefined ? String(item.unitCost) : "current",
      })),
      note: headerLines(draft).join(" · "),
    },
    {
      kind: "form",
      title: "Add a line",
      submitTool: "add_to_po_draft",
      submitLabel: "Add to draft",
      fields: [
        { name: "productId", label: "Product id", type: "number", required: true },
        { name: "quantity", label: "Quantity", type: "number", required: true, value: "1" },
        { name: "supplierId", label: "Supplier id (optional)", type: "number" },
        { name: "expectedDate", label: "Expected date (optional)", type: "date" },
        { name: "notes", label: "Notes (optional)", type: "text" },
      ],
    },
  ];

  return (
    <div style={{ ...baseStyles, padding: "8px", display: "grid", gap: "10px" }}>
      <BlockList
        blocks={blocks}
        app={app}
        onFormResult={(result) => {
          const payload = parseStructured<DraftPayload>(result);
          if (payload) setDraft(payload.draft);
        }}
      />
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
        <button type="button" disabled={busy || !draft} onClick={() => run("submit_po_draft")} style={button}>
          Submit draft as a purchase order
        </button>
        <button type="button" disabled={busy || !draft} onClick={() => run("clear_po_draft")} style={button}>
          Clear draft
        </button>
      </div>
      {message ? (
        <p role="status" aria-live="polite" style={{ margin: 0, fontSize: "12px", color: colors.muted }}>
          {message}
        </p>
      ) : null}
    </div>
  );
}

const button: CSSProperties = {
  padding: "8px 12px",
  borderRadius: "6px",
  border: `1px solid ${colors.border}`,
  background: colors.surface,
  color: colors.text,
  cursor: "pointer",
};
