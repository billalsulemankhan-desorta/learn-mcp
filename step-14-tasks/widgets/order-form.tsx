import { useState, type CSSProperties, type FormEvent } from "react";
import { baseStyles, colors, parseStructured, useWidget } from "./shared";

interface CreatedOrder {
  order_id: string;
  customer_name: string;
  total: string;
  items: { product_name: string; quantity: number; unit_price: string }[];
}

/**
 * Linked to create_order: the form calls create_order back through the host
 * (app.callServerTool) and shows the result - the widget-to-server round trip.
 */
export function OrderForm() {
  const { app, isConnected } = useWidget();
  const [customerEmail, setCustomerEmail] = useState("");
  const [orderDate, setOrderDate] = useState(new Date().toISOString().slice(0, 10));
  const [paymentMethod, setPaymentMethod] = useState<"Cash" | "Bank Transfer">("Cash");
  const [salesRep, setSalesRep] = useState("");
  const [productName, setProductName] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [created, setCreated] = useState<CreatedOrder | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!app) return;
    setBusy(true);
    setMessage("");
    setCreated(null);
    try {
      const result = await app.callServerTool({
        name: "create_order",
        arguments: {
          orderDate,
          customerEmail,
          paymentMethod,
          salesRep,
          items: [{ productName, quantity }],
        },
      });
      if (result.isError) {
        const text = result.content?.[0];
        setMessage(text && text.type === "text" ? text.text : "The order was refused.");
      } else {
        setCreated(parseStructured<CreatedOrder>(result));
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not create the order.");
    } finally {
      setBusy(false);
    }
  }

  if (!isConnected) return <p style={baseStyles}>Connecting…</p>;

  return (
    <form onSubmit={submit} style={{ ...baseStyles, padding: "8px", display: "grid", gap: "8px" }}>
      <h2 style={{ fontSize: "15px", margin: 0 }}>New order</h2>

      <label style={label}>
        Customer email
        <input
          type="email"
          required
          value={customerEmail}
          onChange={(event) => setCustomerEmail(event.target.value)}
          style={field}
        />
      </label>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
        <label style={label}>
          Order date
          <input type="date" required value={orderDate} onChange={(event) => setOrderDate(event.target.value)} style={field} />
        </label>
        <label style={label}>
          Payment method
          <select
            value={paymentMethod}
            onChange={(event) => setPaymentMethod(event.target.value as "Cash" | "Bank Transfer")}
            style={field}
          >
            <option value="Cash">Cash</option>
            <option value="Bank Transfer">Bank Transfer</option>
          </select>
        </label>
      </div>

      <label style={label}>
        Sales rep
        <input required value={salesRep} onChange={(event) => setSalesRep(event.target.value)} style={field} />
      </label>

      <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: "8px" }}>
        <label style={label}>
          Product name
          <input
            required
            value={productName}
            onChange={(event) => setProductName(event.target.value)}
            placeholder="Basmati Rice 5kg"
            style={field}
          />
        </label>
        <label style={label}>
          Quantity
          <input
            type="number"
            min={1}
            max={10000}
            required
            value={quantity}
            onChange={(event) => setQuantity(Number(event.target.value))}
            style={field}
          />
        </label>
      </div>

      <button type="submit" disabled={busy} style={button}>
        {busy ? "Creating…" : "Create order"}
      </button>

      <div role="status" aria-live="polite">
        {message ? <p style={{ color: colors.danger, margin: 0 }}>{message}</p> : null}
        {created ? (
          <p style={{ margin: 0 }}>
            Created <strong>{created.order_id}</strong> for {created.customer_name}, total{" "}
            <strong>{created.total}</strong>.
          </p>
        ) : null}
      </div>
    </form>
  );
}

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
  background: colors.surface,
  color: colors.text,
  cursor: "pointer",
  justifySelf: "start",
};
