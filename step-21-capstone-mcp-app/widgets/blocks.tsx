import type { App } from "@modelcontextprotocol/ext-apps";
import { useState, type CSSProperties, type FormEvent } from "react";
import { colors } from "./shared";
import type {
  Block,
  ChartBlock,
  FormBlock,
  KpiBlock,
  ReportBlock,
  TableBlock,
} from "./view-model";

/**
 * The widget library: one component per block kind.
 *
 * Every widget in this step renders some combination of these, so a KPI card
 * looks the same in the dashboard, the import status and anywhere else. The
 * props are the plain objects from src/dashboard/blocks.ts; the theming comes
 * from the host's CSS variables (see shared.tsx), never a hard-coded palette.
 */

const card: CSSProperties = {
  border: `1px solid ${colors.border}`,
  borderRadius: "8px",
  padding: "10px 12px",
  background: colors.surface,
};

const heading: CSSProperties = {
  margin: "0 0 6px",
  fontSize: "13px",
  fontWeight: 600,
  color: colors.muted,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
};

export function KpiCard({ block }: { block: KpiBlock }) {
  return (
    <div style={card}>
      <p style={heading}>{block.title}</p>
      <p style={{ margin: 0, fontSize: "22px", fontWeight: 700 }}>{block.value}</p>
      {block.detail ? (
        <p style={{ margin: "2px 0 0", fontSize: "12px", color: colors.muted }}>{block.detail}</p>
      ) : null}
    </div>
  );
}

export function DataTable({ block }: { block: TableBlock }) {
  return (
    <div style={card}>
      <p style={heading}>{block.title}</p>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
          <thead>
            <tr>
              {block.columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  style={{
                    textAlign: column.align ?? "left",
                    padding: "6px",
                    borderBottom: `1px solid ${colors.border}`,
                    color: colors.muted,
                    fontWeight: 600,
                    whiteSpace: "nowrap",
                  }}
                >
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, index) => (
              <tr key={index}>
                {block.columns.map((column) => (
                  <td
                    key={column.key}
                    style={{
                      padding: "6px",
                      borderBottom: `1px solid ${colors.border}`,
                      textAlign: column.align ?? "left",
                      verticalAlign: "top",
                    }}
                  >
                    {String(row[column.key] ?? "-")}
                  </td>
                ))}
              </tr>
            ))}
            {block.rows.length === 0 ? (
              <tr>
                <td colSpan={block.columns.length} style={{ padding: "6px", color: colors.muted }}>
                  No rows.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {block.note ? (
        <p style={{ margin: "8px 0 0", fontSize: "12px", color: colors.muted }}>{block.note}</p>
      ) : null}
    </div>
  );
}

export function BarChart({ block }: { block: ChartBlock }) {
  const max = Math.max(1, ...block.series.map((point) => Math.abs(point.value)));
  const hasEstimate = block.series.some((point) => point.estimated);

  return (
    <div style={card}>
      <p style={heading}>{block.title}</p>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "6px" }}>
        {block.series.map((point, index) => (
          <li key={index}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: "12px" }}>
              <span>{point.label}</span>
              <span style={{ color: colors.muted }}>
                {point.value.toFixed(2)}
                {point.estimated ? " (est.)" : ""}
              </span>
            </div>
            <div
              role="img"
              aria-label={`${point.label}: ${point.value.toFixed(2)}${point.estimated ? " estimated" : ""}`}
              style={{
                height: "10px",
                width: `${Math.max(2, (Math.abs(point.value) / max) * 100)}%`,
                borderRadius: "4px",
                background: point.estimated ? "transparent" : colors.accent,
                border: point.estimated ? `1px dashed ${colors.accent}` : "none",
                boxSizing: "border-box",
              }}
            />
          </li>
        ))}
      </ul>
      {hasEstimate ? (
        <p style={{ margin: "8px 0 0", fontSize: "12px", color: colors.muted }}>
          Outlined bars are estimates.
        </p>
      ) : null}
      {block.note ? (
        <p style={{ margin: "4px 0 0", fontSize: "12px", color: colors.muted }}>{block.note}</p>
      ) : null}
    </div>
  );
}

export function ReportCard({ block }: { block: ReportBlock }) {
  return (
    <div style={card}>
      <p style={heading}>{block.title}</p>
      {block.sections.map((section, index) => (
        <section key={index} style={{ marginBottom: "8px" }}>
          <h3 style={{ margin: "0 0 2px", fontSize: "13px" }}>{section.heading}</h3>
          <ul style={{ margin: 0, paddingLeft: "18px", fontSize: "13px", color: colors.muted }}>
            {section.lines.map((line, lineIndex) => (
              <li key={lineIndex}>{line}</li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/**
 * A form block: renders the fields, then calls the block's submitTool through
 * the host (app.callServerTool). The widget never talks to the server itself;
 * the host proxies the call, so the same auth and audit apply as a model call.
 */
export function BlockForm({
  block,
  app,
  onResult,
}: {
  block: FormBlock;
  app?: App;
  /** Lets a composed screen react to the call (for example refresh its data). */
  onResult?: (result: Awaited<ReturnType<App["callServerTool"]>>) => void;
}) {
  const initial = Object.fromEntries(
    block.fields.map((field) => [field.name, field.value ?? ""]),
  ) as Record<string, string>;
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!app) {
      setMessage("This widget is not connected to the server yet.");
      return;
    }
    const args: Record<string, unknown> = {};
    for (const field of block.fields) {
      const raw = values[field.name] ?? "";
      if (raw === "") {
        if (field.required) {
          setMessage(`${field.label} is required.`);
          return;
        }
        continue;
      }
      args[field.name] = field.type === "number" ? Number(raw) : raw;
    }

    setBusy(true);
    setMessage("");
    try {
      const result = await app.callServerTool({ name: block.submitTool, arguments: args });
      const first = result.content?.[0];
      const text = first && first.type === "text" ? first.text : "Done.";
      setMessage(text);
      onResult?.(result);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "The call failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} style={{ ...card, display: "grid", gap: "8px" }}>
      <p style={heading}>{block.title}</p>
      {block.fields.map((field) => (
        <label key={field.name} style={{ display: "grid", gap: "2px", fontSize: "12px", color: colors.muted }}>
          {field.label}
          {field.type === "select" ? (
            <select
              value={values[field.name] ?? ""}
              required={field.required}
              onChange={(event) =>
                setValues((current) => ({ ...current, [field.name]: event.target.value }))
              }
              style={fieldStyle}
            >
              {field.required ? null : <option value="">(not set)</option>}
              {(field.options ?? []).map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          ) : (
            <input
              type={field.type}
              value={values[field.name] ?? ""}
              required={field.required}
              placeholder={field.placeholder}
              onChange={(event) =>
                setValues((current) => ({ ...current, [field.name]: event.target.value }))
              }
              style={fieldStyle}
            />
          )}
        </label>
      ))}
      <button type="submit" disabled={busy || !app} style={button}>
        {busy ? "Working…" : block.submitLabel}
      </button>
      {message ? (
        <p role="status" aria-live="polite" style={{ margin: 0, fontSize: "12px", color: colors.muted }}>
          {message}
        </p>
      ) : null}
      {block.note ? (
        <p style={{ margin: 0, fontSize: "12px", color: colors.muted }}>{block.note}</p>
      ) : null}
    </form>
  );
}

/** Renders any block from the library. */
export function BlockView({
  block,
  app,
  onFormResult,
}: {
  block: Block;
  app?: App;
  onFormResult?: (result: Awaited<ReturnType<App["callServerTool"]>>) => void;
}) {
  switch (block.kind) {
    case "kpi":
      return <KpiCard block={block} />;
    case "table":
      return <DataTable block={block} />;
    case "chart":
      return <BarChart block={block} />;
    case "form":
      return <BlockForm block={block} app={app} onResult={onFormResult} />;
    case "report":
      return <ReportCard block={block} />;
  }
}

/** A vertical stack of blocks, the shape every composed screen uses. */
export function BlockList({
  blocks,
  app,
  onFormResult,
}: {
  blocks: Block[];
  app?: App;
  onFormResult?: (result: Awaited<ReturnType<App["callServerTool"]>>) => void;
}) {
  return (
    <div style={{ display: "grid", gap: "10px" }}>
      {blocks.map((block, index) => (
        <BlockView key={index} block={block} app={app} onFormResult={onFormResult} />
      ))}
    </div>
  );
}

const fieldStyle: CSSProperties = {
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
