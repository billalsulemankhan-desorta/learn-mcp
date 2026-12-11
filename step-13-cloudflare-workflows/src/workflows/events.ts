/**
 * Workflow event names, shared by the sender (a tool) and the waiter (the
 * Workflow) so they cannot drift apart.
 *
 * Cloudflare event types allow letters, digits, `-` and `_` but NOT `.`:
 * "report.approved" is rejected with workflow.invalid_event_type.
 */
export const REPORT_APPROVAL_EVENT = "report-approved";
