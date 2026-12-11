import { BlockList } from "./blocks";
import { baseStyles, colors, parseStructured, useWidget } from "./shared";
import type { DashboardPayload } from "./view-model";

/**
 * Linked to get_inventory_dashboard.
 *
 * The server decides which blocks fit the user's intent and fills them with
 * live data; this widget only lays them out. That is the generative-UI split:
 * the model chooses the screen, the server supplies the data, the widget
 * renders whatever combination arrives.
 */
export function Dashboard() {
  const { app, toolResult, isConnected, error } = useWidget();
  const payload = parseStructured<DashboardPayload>(toolResult);

  if (error) {
    return <p style={{ ...baseStyles, color: colors.danger }}>Widget error: {error.message}</p>;
  }
  if (!isConnected) return <p style={baseStyles}>Connecting…</p>;
  if (!payload) return <p style={baseStyles}>Waiting for the dashboard…</p>;

  return (
    <div style={{ ...baseStyles, padding: "8px" }}>
      <h2 style={{ fontSize: "15px", margin: "0 0 8px" }}>{payload.title}</h2>
      <BlockList blocks={payload.blocks} app={app} />
    </div>
  );
}
