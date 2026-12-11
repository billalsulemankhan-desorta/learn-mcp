import type { McpServer } from "@modelcontextprotocol/server";
import { readSettings, type CompanySettingsDeps } from "../company-settings";

/**
 * A fixed URI, with no company in it: the resource resolves through the
 * tenant context of the request, like every tool does. A client cannot ask
 * for another company's settings by editing the URI.
 */
export function registerCompanySettingsResource(
  server: McpServer,
  deps: CompanySettingsDeps,
): void {
  server.registerResource(
    "company-settings",
    "company://settings",
    {
      title: "Company settings",
      description:
        "The current company's settings (currency, fiscal year start, low-stock buffer, lead time, reorder rules and approvers).",
      mimeType: "application/json",
    },
    async (uri) => {
      const { settings } = await readSettings(deps);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(settings, null, 2),
          },
        ],
      };
    },
  );
}
