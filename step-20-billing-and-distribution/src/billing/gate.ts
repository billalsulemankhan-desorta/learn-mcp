import { isInputRequiredResult, type McpServer } from "@modelcontextprotocol/server";
import type { BillingContext } from "./context";
import { ensureCheckoutSession } from "./checkout";
import {
  effectiveLimit,
  nextPlan,
  planFor,
  toolCost,
  UNMETERED_TOOLS,
  usageMonth,
  type PaidPlanId,
} from "./plans";
import type { CompanyPlan } from "./store";
import type { UsageSnapshot } from "./usage";

/**
 * The paid-plan check, on every tool call.
 *
 * The model, the chat window and the widget are all untrusted: only this
 * server-side wrapper decides whether a call runs. It reads the company's plan
 * from Neon and reserves the call's units in the company's Durable Object
 * counter, which counts concurrent calls one at a time.
 */

/** An upgrade link, when one can be made; never a reason to fail the message. */
export async function upgradeUrlFor(
  deps: BillingContext,
  planId: PaidPlanId | null,
): Promise<string | null> {
  if (!planId || !deps.upgradeLinks || !deps.stripe) return null;
  const priceId = deps.prices[planId];
  if (!priceId) return null;
  try {
    const session = await ensureCheckoutSession(
      {
        store: deps.store,
        stripe: deps.stripe,
        tenant: deps.tenant,
        baseUrl: deps.baseUrl,
        now: deps.now,
      },
      planId,
      priceId,
    );
    return session.url;
  } catch (err) {
    // A broken Stripe link must not hide the limit message itself.
    console.error("[billing] could not create a Checkout link for a limit message:", err);
    return null;
  }
}

export function limitReachedResult(input: {
  plan: CompanyPlan;
  snapshot: UsageSnapshot;
  tool: string;
  upgradeUrl: string | null;
}) {
  const plan = planFor(input.plan.planId);
  const lines = [
    `Monthly limit reached for your company: ${input.snapshot.used} of ${input.snapshot.limit} tool-call units used on the ${plan.name} plan (${input.snapshot.month}, UTC). ${input.tool} did not run, and nothing was changed.`,
    "The allowance resets on the first day of next month (UTC).",
    input.upgradeUrl
      ? `Upgrade here (Stripe opens outside this chat): ${input.upgradeUrl}`
      : 'Ask me to "upgrade my plan" to see the paid plans.',
  ];
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: lines.join("\n") }],
  };
}

type AnyHandler = (input: unknown, ctx: unknown) => unknown;

/**
 * Wraps every tool registration with the plan check.
 *
 * Like the audit wrapper, it patches the one registration method, so a new
 * tool is covered automatically. `get_my_plan` and `upgrade_plan` are exempt:
 * a company at its limit must still be able to see its plan and pay.
 */
export function installPlanGate(server: McpServer, deps: BillingContext): void {
  const original = server.registerTool.bind(server);

  server.registerTool = function (
    this: McpServer,
    name: string,
    config: Parameters<typeof original>[1],
    handler: Parameters<typeof original>[2],
  ) {
    if (UNMETERED_TOOLS.has(name)) return original(name, config, handler);

    const wrapped: AnyHandler = async (input, ctx) => {
      const month = usageMonth(deps.now?.() ?? new Date());

      let plan: CompanyPlan;
      try {
        plan = await deps.store.getPlan(deps.tenant.orgId);
      } catch (err) {
        console.error("[billing] the plan check could not read the plan:", err);
        return {
          isError: true as const,
          content: [
            {
              type: "text" as const,
              text: "Could not check your company's plan right now, so nothing was changed. Try again in a moment.",
            },
          ],
        };
      }

      const cost = toolCost(name);
      const reservation = await deps.usage.take(month, cost, effectiveLimit(plan));
      if (!reservation.accepted) {
        return limitReachedResult({
          plan,
          snapshot: reservation,
          tool: name,
          upgradeUrl: await upgradeUrlFor(deps, nextPlan(plan.planId)),
        });
      }

      const result = await (handler as unknown as AnyHandler)(input, ctx);
      // A call that stopped to ask for confirmation did not do the work yet:
      // give the reservation back, so the confirmed retry is charged once.
      if (isInputRequiredResult(result as Record<string, unknown>)) {
        await deps.usage.refund(month, cost);
      }
      return result;
    };

    return original(name, config, wrapped as never);
  } as typeof server.registerTool;
}
