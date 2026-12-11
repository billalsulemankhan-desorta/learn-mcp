import { useEffect, useState, type CSSProperties } from "react";
import { BlockList } from "./blocks";
import { baseStyles, colors, parseStructured, useWidget } from "./shared";
import type { Block, PoCardPayload } from "./view-model";

/**
 * Linked to get_purchase_order.
 *
 * Shows one purchase order and lets the user act on it through the host:
 * "Approve" (a manager; the server refuses staff) and "Receive delivery"
 * (which writes the stock movements). The widget never talks to the database
 * itself; the host proxies the call, so the same auth and audit apply.
 */
export function PurchaseOrderCard() {
  const { app, toolResult, isConnected, error } = useWidget();
  const [po, setPo] = useState<PoCardPayload["purchaseOrder"] | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const payload = parseStructured<PoCardPayload>(toolResult);
    if (payload) setPo(payload.purchaseOrder);
  }, [toolResult]);

  async function run(tool: "approve_purchase_order" | "receive_purchase_order") {
    if (!app || !po) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await app.callServerTool({ name: tool, arguments: { poId: po.po_id } });
      const first = result.content?.[0];
      setMessage(first && first.type === "text" ? first.text : "Done.");
      if (!result.isError) {
        const refreshed = await app.callServerTool({
          name: "get_purchase_order",
          arguments: { poId: po.po_id },
        });
        const payload = parseStructured<PoCardPayload>(refreshed);
        if (payload) setPo(payload.purchaseOrder);
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "The call failed.");
    } finally {
      setBusy(false);
    }
  }

  if (error) return <p style={{ ...baseStyles, color: colors.danger }}>Widget error: {error.message}</p>;
  if (!isConnected) return <p style={baseStyles}>Connecting…</p>;
  if (!po) return <p style={baseStyles}>Waiting for the purchase order…</p>;

  const blocks: Block[] = [
    { kind: "kpi", title: "Status", value: po.status, detail: `${po.line_count} line(s)` },
    { kind: "kpi", title: "Total", value: po.total, detail: po.supplier_name },
    {
      kind: "table",
      title: "Lines",
      columns: [
        { key: "sku", label: "SKU" },
        { key: "product_name", label: "Product" },
        { key: "quantity", label: "Qty", align: "right" },
        { key: "unit_cost", label: "Unit cost", align: "right" },
        { key: "line_total", label: "Line total", align: "right" },
      ],
      rows: po.items.map((item) => ({
        sku: item.sku,
        product_name: item.product_name,
        quantity: item.quantity,
        unit_cost: item.unit_cost,
        line_total: item.line_total,
      })),
    },
    {
      kind: "report",
      title: "Order details",
      sections: [
        {
          heading: "Dates",
          lines: [
            `Ordered: ${po.order_date}`,
            `Expected: ${po.expected_date ?? "not set"}`,
            `Updated: ${po.updated_at.slice(0, 10)}`,
          ],
        },
        {
          heading: "People",
          lines: [`Created by: ${po.created_by}`, `Approved by: ${po.approved_by ?? "not yet"}`],
        },
        ...(po.notes ? [{ heading: "Notes (company data)", lines: [po.notes] }] : []),
      ],
    },
  ];

  const canApprove = po.status === "pending_approval";
  const canReceive = po.status === "approved" || po.status === "sent";

  return (
    <div style={{ ...baseStyles, padding: "8px", display: "grid", gap: "10px" }}>
      <BlockList blocks={blocks} />
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
        {canApprove ? (
          <button type="button" disabled={busy} onClick={() => run("approve_purchase_order")} style={button}>
            Approve (manager)
          </button>
        ) : null}
        {canReceive ? (
          <button type="button" disabled={busy} onClick={() => run("receive_purchase_order")} style={button}>
            Receive delivery
          </button>
        ) : null}
        {!canApprove && !canReceive ? (
          <span style={{ color: colors.muted, fontSize: "12px" }}>No action left on this order.</span>
        ) : null}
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
