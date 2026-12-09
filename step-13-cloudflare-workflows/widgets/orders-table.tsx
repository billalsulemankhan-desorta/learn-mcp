import { useEffect, useState, type CSSProperties } from "react";
import { baseStyles, colors, parseStructured, useWidget } from "./shared";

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
 * Linked to list_orders: shows the page as a table, and "Load more" calls the
 * same tool again with the cursor - the widget-to-server round trip.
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

  const orders = [...parseStructured<OrdersPage>(toolResult)?.orders ?? [], ...extraOrders];

  if (error) return <p style={{ ...baseStyles, color: colors.danger }}>Widget error: {error.message}</p>;
  if (!isConnected) return <p style={baseStyles}>Connecting…</p>;

  return (
    <div style={{ ...baseStyles, padding: "8px" }}>
      <p style={{ margin: "0 0 8px", color: colors.muted }}>{summary || "Orders"}</p>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
        <caption style={{ textAlign: "left", color: colors.muted, paddingBottom: "4px" }}>
          Your company's orders
        </caption>
        <thead>
          <tr>
            {["Order", "Date", "Customer", "City", "Total"].map((heading) => (
              <th
                key={heading}
                scope="col"
                style={{
                  textAlign: "left",
                  padding: "6px",
                  borderBottom: `1px solid ${colors.border}`,
                  color: colors.muted,
                  fontWeight: 600,
                }}
              >
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {orders.map((order) => (
            <tr key={order.order_id}>
              <td style={cell}>{order.order_id}</td>
              <td style={cell}>{order.order_date}</td>
              <td style={cell}>{order.customer_name}</td>
              <td style={cell}>{order.customer_city}</td>
              <td style={{ ...cell, textAlign: "right" }}>{order.total}</td>
            </tr>
          ))}
          {orders.length === 0 ? (
            <tr>
              <td colSpan={5} style={{ ...cell, color: colors.muted }}>
                No orders returned.
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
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

const cell: CSSProperties = {
  padding: "6px",
  borderBottom: `1px solid ${colors.border}`,
  verticalAlign: "top",
};

const button: CSSProperties = {
  padding: "6px 12px",
  borderRadius: "6px",
  border: `1px solid ${colors.border}`,
  background: colors.surface,
  color: colors.text,
  cursor: "pointer",
};
