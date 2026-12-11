import { BlockList } from "./blocks";
import { baseStyles, colors, useStructuredResult } from "./shared";
import type { Block } from "./view-model";

interface ReportSummary {
  year: number;
  totalRevenue: string;
  totalOrders: number;
  byMonth: { month: string; revenue: string; orders: number }[];
  topProducts: { product_name: string; revenue: string }[];
  topCustomers: { customer_name: string; revenue: string }[];
}

interface ReportPayload {
  reportId: string;
  status: string;
  error: string | null;
  reportStatus: string;
  summary: ReportSummary | null;
}

/**
 * Linked to get_report_status.
 *
 * A report runs as a durable Workflow and waits for an approval; the widget
 * shows where it is and, once finished, the saved summary. It never triggers
 * the approval itself - that stays an explicit model/tool call.
 */
export function SalesReport() {
  const payload = useStructuredResult<ReportPayload>();

  if (!payload) {
    return <p style={{ ...baseStyles, color: colors.muted }}>Waiting for the report…</p>;
  }

  const summary = payload.summary;
  const blocks: Block[] = [
    {
      kind: "kpi",
      title: "Report",
      value: payload.reportStatus,
      detail: payload.reportId,
    },
    {
      kind: "kpi",
      title: "Workflow",
      value: payload.status,
      detail: payload.error ?? "durable run, safe to check again",
    },
  ];

  if (summary) {
    blocks.push(
      {
        kind: "kpi",
        title: `Revenue ${summary.year}`,
        value: summary.totalRevenue,
        detail: `${summary.totalOrders} order(s)`,
      },
      {
        kind: "table",
        title: "By month",
        columns: [
          { key: "month", label: "Month" },
          { key: "revenue", label: "Revenue", align: "right" },
          { key: "orders", label: "Orders", align: "right" },
        ],
        rows: summary.byMonth,
      },
      {
        kind: "table",
        title: "Top products",
        columns: [
          { key: "product_name", label: "Product" },
          { key: "revenue", label: "Revenue", align: "right" },
        ],
        rows: summary.topProducts,
      },
      {
        kind: "table",
        title: "Top customers",
        columns: [
          { key: "customer_name", label: "Customer" },
          { key: "revenue", label: "Revenue", align: "right" },
        ],
        rows: summary.topCustomers,
      },
    );
  } else {
    blocks.push({
      kind: "report",
      title: "What now",
      sections: [
        {
          heading: "The summary is not ready yet",
          lines: [
            `The report is "${payload.reportStatus}".`,
            "Check again with get_report_status, or approve it with approve_report if it is waiting for a manager.",
            "Nothing is lost while it waits: the Workflow saves each step.",
          ],
        },
      ],
    });
  }

  return (
    <div style={{ ...baseStyles, padding: "8px" }}>
      <BlockList blocks={blocks} />
    </div>
  );
}
