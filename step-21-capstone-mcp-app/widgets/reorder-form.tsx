import { useState, type CSSProperties, type FormEvent } from "react";
import { BlockList } from "./blocks";
import { baseStyles, colors, useStructuredResult, useWidget } from "./shared";
import type { Block, ReorderPayload } from "./view-model";

/**
 * Linked to get_reorder_suggestions.
 *
 * The suggestions are grouped by supplier; the form adds the chosen line to
 * the per-user purchase-order draft (add_to_po_draft through the host). The
 * draft itself is shown by the po-draft widget when the user opens it.
 */
export function ReorderForm() {
  const { app } = useWidget();
  const payload = useStructuredResult<ReorderPayload>();
  const [supplierId, setSupplierId] = useState("");
  const [lineIndex, setLineIndex] = useState("0");
  const [quantity, setQuantity] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const suggestions = payload?.suggestions ?? [];
  const supplierOptions = [...new Set(suggestions.map((row) => row.supplier_id))]
    .filter((id): id is number => id !== null)
    .map((id) => ({
      id,
      name: suggestions.find((row) => row.supplier_id === id)?.supplier_name ?? `#${id}`,
    }));
  const lines = suggestions.filter((row) => String(row.supplier_id) === supplierId);
  const selected = lines[Number(lineIndex)] ?? lines[0];

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!app) return;
    if (!selected) {
      setMessage("Pick a supplier and a product first.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const result = await app.callServerTool({
        name: "add_to_po_draft",
        arguments: {
          productId: selected.product_id,
          quantity: Number(quantity) > 0 ? Number(quantity) : selected.suggested_quantity,
          supplierId: selected.supplier_id ?? undefined,
        },
      });
      const first = result.content?.[0];
      setMessage(first && first.type === "text" ? first.text : "Added to the draft.");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not add the line.");
    } finally {
      setBusy(false);
    }
  }

  if (!payload) return <p style={baseStyles}>Waiting for reorder suggestions…</p>;

  const blocks: Block[] = [
    {
      kind: "table",
      title: "Suggested reorder lines",
      columns: [
        { key: "supplier_name", label: "Supplier" },
        { key: "sku", label: "SKU" },
        { key: "product_name", label: "Product" },
        { key: "on_hand", label: "On hand", align: "right" },
        { key: "suggested_quantity", label: "Order", align: "right" },
        { key: "line_value", label: "Cost", align: "right" },
      ],
      rows: suggestions.map((row) => ({
        supplier_name: row.supplier_name,
        sku: row.sku,
        product_name: row.product_name,
        on_hand: row.on_hand,
        suggested_quantity: row.suggested_quantity,
        line_value: row.line_value,
      })),
      note: payload.summary,
    },
  ];

  return (
    <div style={{ ...baseStyles, padding: "8px", display: "grid", gap: "10px" }}>
      <BlockList blocks={blocks} />
      {suggestions.length > 0 ? (
        <form onSubmit={submit} style={formStyles}>
          <p style={{ margin: 0, fontSize: "13px", fontWeight: 600 }}>Add a line to the PO draft</p>
          <label style={label}>
            Supplier
            <select
              value={supplierId}
              onChange={(event) => {
                setSupplierId(event.target.value);
                setLineIndex("0");
              }}
              style={field}
            >
              <option value="">(pick a supplier)</option>
              {supplierOptions.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>
                  {supplier.name}
                </option>
              ))}
            </select>
          </label>
          <label style={label}>
            Product
            <select value={lineIndex} onChange={(event) => setLineIndex(event.target.value)} style={field}>
              {(lines.length > 0 ? lines : suggestions).map((row, index) => (
                <option key={row.sku} value={index}>
                  {row.sku} - {row.product_name} (on hand {row.on_hand})
                </option>
              ))}
            </select>
          </label>
          <label style={label}>
            Quantity (blank uses the suggestion)
            <input
              type="number"
              min={1}
              max={100000}
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
              style={field}
            />
          </label>
          <button type="submit" disabled={busy || !app} style={button}>
            {busy ? "Adding…" : "Add to draft"}
          </button>
          {message ? (
            <p role="status" aria-live="polite" style={{ margin: 0, fontSize: "12px", color: colors.muted }}>
              {message}
            </p>
          ) : null}
        </form>
      ) : (
        <p style={{ color: colors.muted }}>Nothing needs reordering right now.</p>
      )}
    </div>
  );
}

const formStyles: CSSProperties = {
  border: `1px solid ${colors.border}`,
  borderRadius: "8px",
  padding: "10px 12px",
  display: "grid",
  gap: "8px",
  background: colors.surface,
};
const label: CSSProperties = { display: "grid", gap: "2px", fontSize: "12px", color: colors.muted };
const field: CSSProperties = {
  padding: "6px",
  borderRadius: "6px",
  border: `1px solid ${colors.border}`,
  background: colors.background,
  color: colors.text,
  fontSize: "13px",
};
const button: CSSProperties = {
  padding: "8px 12px",
  borderRadius: "6px",
  border: `1px solid ${colors.border}`,
  background: colors.background,
  color: colors.text,
  cursor: "pointer",
  justifySelf: "start",
};
