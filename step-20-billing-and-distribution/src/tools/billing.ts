import { inputRequired, type McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { BillingContext } from "../billing/context";
import { ensureCheckoutSession } from "../billing/checkout";
import { upgradeUrlFor } from "../billing/gate";
import {
  effectiveLimit,
  monthResetsAt,
  nextPlan,
  PAID_PLAN_IDS,
  planFor,
  PLAN_IDS,
  PLANS,
  usageMonth,
} from "../billing/plans";
import { isCompanyAdmin } from "../tenant";
import {
  argsHash,
  checkConfirmation,
  type ConfirmationCodec,
  type ConfirmationPayload,
} from "../security/confirmations";
import { MY_PLAN_URI } from "../widgets/uris";

export interface BillingToolDeps {
  billing: BillingContext;
  /** Undefined when REQUEST_STATE_SECRET is not configured. */
  confirmationCodec?: ConfirmationCodec;
}

const planSummarySchema = z.object({
  id: z.enum(PLAN_IDS),
  name: z.string(),
  monthlyUnits: z.number(),
  priceCents: z.number(),
  description: z.string(),
});

function refuse(text: string) {
  return { isError: true as const, content: [{ type: "text" as const, text }] };
}

/**
 * The plan and usage tools.
 *
 * - get_my_plan: read the company's plan, its limit and this month's usage.
 * - upgrade_plan: start a Stripe Checkout for the company (owner/admin only),
 *   through a URL-mode elicitation so card details never enter the chat.
 *
 * Neither changes a plan by itself. Only the webhook does, after Stripe
 * confirms a payment.
 */
export function registerBillingTools(server: McpServer, deps: BillingToolDeps): void {
  const { billing, confirmationCodec } = deps;
  const { tenant } = billing;
  const now = () => billing.now?.() ?? new Date();

  server.registerTool(
    "get_my_plan",
    {
      title: "Get my plan and usage",
      description:
        "Read-only. Shows your company's plan, what it includes and how many tool-call units it has used this month (UTC). " +
        "Plans and usage are per company, so every member sees the same numbers. " +
        "When an upgrade is possible the result includes a Stripe Checkout link that opens outside the chat; the widget shows it as a button. " +
        "No card details are ever asked for here.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        planId: z.enum(PLAN_IDS),
        planName: z.string(),
        status: z.string(),
        month: z.string(),
        limit: z.number(),
        used: z.number(),
        remaining: z.number(),
        resetsAt: z.string(),
        upgrade: z
          .object({ planId: z.enum(PAID_PLAN_IDS), name: z.string(), url: z.string().nullable() })
          .nullable(),
        upgradeLinks: z.boolean(),
        plans: z.array(planSummarySchema),
      }),
      _meta: { ui: { resourceUri: MY_PLAN_URI } },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        // Reuses one Checkout session for an hour, so calling again is safe.
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async () => {
      const at = now();
      const month = usageMonth(at);
      const plan = await billing.store.getPlan(tenant.orgId);
      const limit = effectiveLimit(plan);
      const snapshot = await billing.usage.snapshot(month, limit);
      const upgradePlan = nextPlan(plan.planId);
      const upgradeUrl = upgradePlan ? await upgradeUrlFor(billing, upgradePlan) : null;

      const lines = [
        `You are on the ${planFor(plan.planId).name} plan (subscription: ${plan.status}).`,
        `${snapshot.used} of ${snapshot.limit} tool-call units used in ${month}; ${snapshot.remaining} left.`,
        `The allowance resets on ${monthResetsAt(at).slice(0, 10)} (UTC).`,
      ];
      if (upgradePlan) {
        lines.push(
          upgradeUrl
            ? `Upgrade to ${planFor(upgradePlan).name}: ${upgradeUrl} (opens Stripe outside the chat).`
            : `Ask me to "upgrade my plan" to see the ${planFor(upgradePlan).name} plan.`,
        );
      } else {
        lines.push("You are on the highest plan.");
      }

      return {
        content: [{ type: "text", text: lines.join("\n") }],
        structuredContent: {
          planId: plan.planId,
          planName: planFor(plan.planId).name,
          status: plan.status,
          month,
          limit,
          used: snapshot.used,
          remaining: snapshot.remaining,
          resetsAt: monthResetsAt(at),
          upgrade: upgradePlan
            ? { planId: upgradePlan, name: planFor(upgradePlan).name, url: upgradeUrl }
            : null,
          upgradeLinks: billing.upgradeLinks,
          plans: PLAN_IDS.map((id) => ({ ...PLANS[id] })),
        },
      };
    },
  );

  server.registerTool(
    "upgrade_plan",
    {
      title: "Upgrade the company's plan",
      description:
        "Owner or admin only. Starts a Stripe Checkout for the company and opens it with a URL-mode elicitation " +
        "(payment happens on Stripe's page, never in this chat). The plan changes only when Stripe's webhook confirms it. " +
        "For clients without elicitation, call with previewOnly and then requestToken after paying.",
      inputSchema: z.object({
        plan: z.enum(PAID_PLAN_IDS).describe("The plan to buy."),
        previewOnly: z
          .boolean()
          .optional()
          .describe("Return the Checkout link and a sealed token instead of an elicitation."),
        requestToken: z
          .string()
          .max(1000)
          .optional()
          .describe("The sealed token from a previewOnly call, after paying."),
      }),
      outputSchema: z.object({
        requestedPlan: z.enum(PAID_PLAN_IDS),
        planId: z.enum(PLAN_IDS),
        status: z.string(),
        checkoutUrl: z.string().nullable(),
        changed: z.boolean(),
        note: z.string(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ plan: requested, previewOnly, requestToken }, ctx) => {
      // Paying is a company-level action: a member may not start it.
      if (!isCompanyAdmin(tenant.role)) {
        return refuse(
          `Forbidden (403): upgrade_plan requires the owner or admin role. Your role in this company is "${tenant.role}".`,
        );
      }

      const priceId = billing.prices[requested];
      if (!billing.stripe || !priceId) {
        return refuse(
          `Upgrading is not configured on this deployment. An admin must set STRIPE_SECRET_KEY and the price for the ${requested} plan (STRIPE_PRICE_${requested.toUpperCase()}).`,
        );
      }

      const expected: ConfirmationPayload = {
        tool: "upgrade_plan",
        // Control fields (previewOnly) are not part of what the user confirms.
        argsHash: await argsHash({ plan: requested }),
        word: requested,
      };

      let state: ConfirmationPayload | undefined;
      if (requestToken) {
        if (!confirmationCodec) return refuse("Confirmations are not configured on this server.");
        try {
          state = await confirmationCodec.verify(requestToken, ctx);
        } catch {
          return refuse(
            "That request token is invalid, expired, or was issued to another user or company.",
          );
        }
      } else {
        state = ctx.mcpReq.requestState<ConfirmationPayload>();
      }

      const current = await billing.store.getPlan(tenant.orgId);
      if (
        !state &&
        current.planId === requested &&
        (current.status === "active" || current.status === "trialing")
      ) {
        return {
          content: [
            {
              type: "text",
              text: `Your company is already on the ${planFor(requested).name} plan (${current.status}).`,
            },
          ],
          structuredContent: {
            requestedPlan: requested,
            planId: current.planId,
            status: current.status,
            checkoutUrl: null,
            changed: false,
            note: "Already on that plan.",
          },
        };
      }

      const session = await ensureCheckoutSession(
        {
          store: billing.store,
          stripe: billing.stripe,
          tenant,
          baseUrl: billing.baseUrl,
          now: billing.now,
        },
        requested,
        priceId,
      );

      if (!state) {
        if (!confirmationCodec) return refuse("Confirmations are not configured on this server.");
        const sealed = await confirmationCodec.mint(expected, ctx);
        const message =
          `Pay for the ${planFor(requested).name} plan in Stripe Checkout. ` +
          "Card details are entered on Stripe's page, never here. " +
          "Your plan changes only when Stripe confirms the payment.";

        if (previewOnly) {
          return {
            content: [
              {
                type: "text",
                text:
                  `${message}\n\nOpen: ${session.url}\n\n` +
                  `No elicitation? After paying, call upgrade_plan again with requestToken: ${sealed}`,
              },
            ],
            structuredContent: {
              requestedPlan: requested,
              planId: current.planId,
              status: current.status,
              checkoutUrl: session.url,
              changed: false,
              note: "Open checkoutUrl to pay, then retry with requestToken.",
            },
          };
        }

        return inputRequired({
          requestState: sealed,
          inputRequests: {
            checkout: inputRequired.elicitUrl({ message, url: session.url }),
          },
        });
      }

      const check = checkConfirmation(state, expected);
      if (!check.ok) return refuse(check.reason);

      const after = await billing.store.getPlan(tenant.orgId);
      const changed = after.planId === requested && after.status === "active";
      return {
        content: [
          {
            type: "text",
            text:
              `Checkout is open at ${session.url}. Your company is still on the ` +
              `${planFor(after.planId).name} plan (${after.status}); it changes only when Stripe's webhook confirms the payment.`,
          },
        ],
        structuredContent: {
          requestedPlan: requested,
          planId: after.planId,
          status: after.status,
          checkoutUrl: session.url,
          changed,
          note: "The plan changes only when Stripe's webhook confirms the payment.",
        },
      };
    },
  );
}
