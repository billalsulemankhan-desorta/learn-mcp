import { BlockList } from "./blocks";
import { baseStyles, colors, parseStructured, useWidget } from "./shared";
import type { Block } from "./view-model";

interface PlanSummary {
  id: string;
  name: string;
  monthlyUnits: number;
  priceCents: number;
  description: string;
}

interface PlanPayload {
  planId: string;
  planName: string;
  status: string;
  month: string;
  limit: number;
  used: number;
  remaining: number;
  resetsAt: string;
  upgrade: { planId: string; name: string; url: string | null } | null;
  upgradeLinks: boolean;
  plans: PlanSummary[];
}

/**
 * Linked to get_my_plan.
 *
 * Shows the company's plan and this month's usage as cards and a bar. The
 * upgrade button opens Stripe in the user's browser through the host's
 * openLink request - there is no checkout, and no card field, inside the
 * widget. When the deployment is a ChatGPT listing (upgradeLinks false) the
 * button is replaced by a note, because OpenAI's guidelines forbid promoting
 * a subscription inside a plugin.
 */
export function MyPlan() {
  const { app, toolResult } = useWidget();
  const payload = parseStructured<PlanPayload>(toolResult);

  if (!payload) {
    return <p style={{ ...baseStyles, color: colors.muted }}>Waiting for your plan…</p>;
  }

  const percent = payload.limit > 0 ? Math.min(100, Math.round((payload.used / payload.limit) * 100)) : 100;
  const nearLimit = percent >= 90;

  const blocks: Block[] = [
    {
      kind: "kpi",
      title: "Plan",
      value: payload.planName,
      detail: `subscription: ${payload.status}`,
    },
    {
      kind: "kpi",
      title: `Usage ${payload.month}`,
      value: `${payload.used} / ${payload.limit}`,
      detail: `${payload.remaining} units left; resets ${payload.resetsAt.slice(0, 10)}`,
    },
    {
      kind: "table",
      title: "Plans",
      columns: [
        { key: "name", label: "Plan" },
        { key: "units", label: "Units / month", align: "right" },
        { key: "price", label: "Price", align: "right" },
      ],
      rows: payload.plans.map((plan) => ({
        name: plan.id === payload.planId ? `${plan.name} (current)` : plan.name,
        units: plan.monthlyUnits,
        price: plan.priceCents === 0 ? "free" : `$${(plan.priceCents / 100).toFixed(0)}/mo`,
      })),
      note: "One unit is a cheap tool call; heavy jobs cost more (for example a year-end report costs 25).",
    },
  ];

  blocks.push({
    kind: "report",
    title: "How this works",
    sections: [
      {
        heading: "Limits are per company",
        lines: [
          "Every member of your company shares this month's allowance, and no other company's usage counts against it.",
          "When the allowance is used up, tools return a clear message instead of running.",
        ],
      },
      ...(payload.upgrade && !payload.upgradeLinks
        ? [
            {
              heading: "Upgrades are not sold here",
              lines: [
                "This listing does not show plans or upgrade links.",
                "Ask your company admin to manage the plan on the Stockroom website.",
              ],
            },
          ]
        : []),
    ],
  });

  return (
    <div style={{ ...baseStyles, padding: "8px", display: "grid", gap: "12px" }}>
      <div>
        <div
          style={{
            height: "10px",
            borderRadius: "999px",
            background: colors.surface,
            border: `1px solid ${colors.border}`,
            overflow: "hidden",
          }}
        >
          <div
            style={{
              width: `${percent}%`,
              height: "100%",
              background: nearLimit ? colors.danger : colors.accent,
            }}
          />
        </div>
        <small style={{ color: colors.muted }}>
          {percent}% of this month's allowance used
        </small>
      </div>

      <BlockList blocks={blocks} />

      {payload.upgrade?.url && payload.upgradeLinks ? (
        <button
          type="button"
          onClick={() => {
            // Opens in the user's browser, outside the widget and the chat.
            void app?.openLink({ url: payload.upgrade.url as string });
          }}
          style={{
            justifySelf: "start",
            padding: "8px 14px",
            borderRadius: "8px",
            border: `1px solid ${colors.accent}`,
            background: colors.accent,
            color: "#ffffff",
            cursor: "pointer",
          }}
        >
          Upgrade to {payload.upgrade.name}
        </button>
      ) : null}
    </div>
  );
}
