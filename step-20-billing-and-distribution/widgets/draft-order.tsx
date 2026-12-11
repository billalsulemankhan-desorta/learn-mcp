import { useEffect, useState, type CSSProperties } from "react";
import { BlockList } from "./blocks";
import { baseStyles, colors, parseStructured, useWidget } from "./shared";
import type { Block } from "./view-model";

interface DraftItem {
  productName: string;
  quantity: number;
}

interface Draft {
  items: DraftItem[];
  customerEmail?: string;
  orderDate?: string;
  paymentMethod?: string;
  salesRep?: string;
  updatedAt: number;
  submitting: boolean;
}

interface DraftPayload {
  draft: Draft | null;
}

function headerLines(draft: Draft | null): string[] {
  if (!draft) return ["No draft yet. Add a product below to start one."];
  return [
    draft.customerEmail ? `Customer: ${draft.customerEmail}` : "Customer: not set",
    draft.orderDate ? `Date: ${draft.orderDate}` : "Date: not set",
    draft.paymentMethod ? `Payment: ${draft.paymentMethod}` : "Payment: not set",
    draft.salesRep ? `Sales rep: ${draft.salesRep}` : "Sales rep: not set",
  ];
}

/**
 * Linked to add_to_draft and view_draft.
 *
 * Composes the library: a form block adds a line (the form calls add_to_draft
 * through the host), a table shows the draft, and two buttons call
 * submit_draft or clear_draft. The draft itself lives in the user's Durable
 * Object, so it survives between messages.
 */
export function DraftOrder() {
  const { app, toolResult, isConnected, error } = useWidget();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const payload = parseStructured<DraftPayload>(toolResult);
    if (payload) setDraft(payload.draft);
  }, [toolResult]);

  async function run(tool: "submit_draft" | "clear_draft") {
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
      ],
      rows: (draft?.items ?? []).map((item) => ({
        product: item.productName,
        quantity: item.quantity,
      })),
      note: headerLines(draft).join(" · "),
    },
    {
      kind: "form",
      title: "Add a line",
      submitTool: "add_to_draft",
      submitLabel: "Add to draft",
      fields: [
        { name: "productName", label: "Product name", type: "text", required: true },
        { name: "quantity", label: "Quantity", type: "number", required: true, value: "1" },
        { name: "customerEmail", label: "Customer email (optional)", type: "email" },
        { name: "orderDate", label: "Order date (optional)", type: "date" },
        {
          name: "paymentMethod",
          label: "Payment method (optional)",
          type: "select",
          options: ["Cash", "Bank Transfer"],
        },
        { name: "salesRep", label: "Sales rep (optional)", type: "text" },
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
        <button type="button" disabled={busy || !draft} onClick={() => run("submit_draft")} style={button}>
          Submit draft as an order
        </button>
        <button type="button" disabled={busy || !draft} onClick={() => run("clear_draft")} style={button}>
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
