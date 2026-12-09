import { useApp } from "@modelcontextprotocol/ext-apps/react";
import { useHostStyleVariables } from "@modelcontextprotocol/ext-apps/react";
import type { CallToolResult } from "@modelcontextprotocol/client";
import { useEffect, useState } from "react";

/**
 * Connects the widget to its host (Claude, ChatGPT, ...) with the standard
 * MCP Apps API, applies the host's theme variables and exposes the tool
 * result the model's tool call produced.
 */
export function useWidget() {
  const [toolResult, setToolResult] = useState<CallToolResult | null>(null);

  const { app, isConnected, error } = useApp({
    appInfo: { name: "Stockroom widget", version: "1.0.0" },
    capabilities: {},
    onAppCreated: (created) => {
      created.ontoolresult = (result) => setToolResult(result);
    },
  });

  useHostStyleVariables(app, app?.getHostContext());

  return { app, isConnected, error, toolResult };
}

/** The tool's structured result, falling back to parsing its first text block. */
export function parseStructured<T>(result: CallToolResult | null): T | null {
  if (!result) return null;
  if (result.structuredContent) return result.structuredContent as T;
  const first = result.content?.[0];
  if (first && first.type === "text") {
    try {
      return JSON.parse(first.text) as T;
    } catch {
      return null;
    }
  }
  return null;
}

/** Re-renders when the host sends a new tool result. */
export function useStructuredResult<T>(): T | null {
  const { toolResult } = useWidget();
  const [data, setData] = useState<T | null>(null);
  useEffect(() => {
    setData(parseStructured<T>(toolResult));
  }, [toolResult]);
  return data;
}

export const colors = {
  background: "var(--color-background-primary, #ffffff)",
  surface: "var(--color-background-secondary, #f6f6f6)",
  text: "var(--color-text-primary, #111111)",
  muted: "var(--color-text-secondary, #666666)",
  border: "var(--color-border-primary, #dddddd)",
  accent: "var(--color-text-accent, #1f6feb)",
  danger: "var(--color-text-danger, #c62828)",
};

export const baseStyles = {
  fontFamily: "var(--font-sans, system-ui, sans-serif)",
  color: colors.text,
  background: colors.background,
};
