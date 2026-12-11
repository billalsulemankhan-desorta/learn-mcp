import { useEffect, useState, type CSSProperties } from "react";
import { DataTable } from "./blocks";
import { baseStyles, colors, parseStructured, useWidget } from "./shared";
import type { TableBlock } from "./view-model";

interface OrderRow {
  order_id: string;
  order_date: string;
  customer_name: string;
  customer_city: string;
  payment_method: string;
  sales_rep: string;
  items: number;
  total: string;
}

interface OrdersPage {
  orders: OrderRow[];
  nextCursor: string | null;
  summary: string;
}

/**
 * Linked to list_orders: shows the page as a table (the shared DataTable
 * block), and "Load more" calls the same tool again with the cursor - the
 * widget-to-server round trip.
 */
export function OrdersTable() {
  const { app, toolResult, isConnected, error } = useWidget();
  const [extraOrders, setExtraOrders] = useState<OrderRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");

  // The first page arrives as the tool result; later pages are appended.
  useEffect(() => {
    const page = parseStructured<OrdersPage>(toolResult);
    if (page) {
      setSummary(page.summary);
      setNextCursor(page.nextCursor);
    }
  }, [toolResult]);

  async function loadMore() {
    if (!app || !nextCursor) return;
    setBusy(true);
    setLoadError("");
    try {
      const result = await app.callServerTool({
        name: "list_orders",
        arguments: { cursor: nextCursor },
      });
      const page = parseStructured<OrdersPage>(result);
      if (page) {
        setExtraOrders((current) => [...current, ...page.orders]);
        setNextCursor(page.nextCursor);
        setSummary(page.summary);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Could not load more orders.");
    } finally {
      setBusy(false);
    }
  }

  const orders = [...(parseStructured<OrdersPage>(toolResult)?.orders ?? []), ...extraOrders];

  if (error) return <p style={{ ...baseStyles, color: colors.danger }}>Widget error: {error.message}</p>;
  if (!isConnected) return <p style={baseStyles}>Connecting…</p>;

  const block: TableBlock = {
    kind: "table",
    title: summary || "Orders",
    columns: [
      { key: "order_id", label: "Order" },
      { key: "order_date", label: "Date" },
      { key: "customer_name", label: "Customer" },
      { key: "customer_city", label: "City" },
      { key: "total", label: "Total", align: "right" },
    ],
    rows: orders.map((order) => ({
      order_id: order.order_id,
      order_date: order.order_date,
      customer_name: order.customer_name,
      customer_city: order.customer_city,
      total: order.total,
    })),
  };

  return (
    <div style={{ ...baseStyles, padding: "8px" }}>
      <DataTable block={block} />
      <div style={{ marginTop: "8px", display: "flex", gap: "8px", alignItems: "center" }}>
        {nextCursor ? (
          <button type="button" onClick={loadMore} disabled={busy} style={button}>
            {busy ? "Loading…" : "Load more"}
          </button>
        ) : (
          <span style={{ color: colors.muted }}>That is the last page.</span>
        )}
        <span role="status" aria-live="polite" style={{ color: colors.danger }}>
          {loadError}
        </span>
      </div>
    </div>
  );
}

const button: CSSProperties = {
  padding: "6px 12px",
  borderRadius: "6px",
  border: `1px solid ${colors.border}`,
  background: colors.surface,
  color: colors.text,
  cursor: "pointer",
};
