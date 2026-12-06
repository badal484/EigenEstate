import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

export interface Column<Row> {
  key: string;
  header: ReactNode;
  cell: (row: Row) => ReactNode;
  /** Right-align numbers and money. */
  numeric?: boolean;
}

export interface TableProps<Row> {
  /** Describes the table for screen readers (can be visually hidden). */
  caption: string;
  captionHidden?: boolean;
  columns: Column<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string;
  empty?: ReactNode;
}

export function Table<Row>({
  caption,
  captionHidden,
  columns,
  rows,
  rowKey,
  empty,
}: TableProps<Row>) {
  const { t } = useTranslation();
  return (
    <div
      tabIndex={0}
      aria-label={caption}
      className="relative overflow-x-auto rounded-lg border border-border bg-surface-100 focus-visible:outline-2 focus-visible:outline-focus-ring"
    >
      <table className="w-full border-collapse body text-ink">
        <caption
          className={
            captionHidden ? "sr-only" : "px-space-3 py-space-2 text-left caption text-ink-muted"
          }
        >
          {caption}
        </caption>
        <thead className="bg-surface-200 overline text-ink-muted">
          <tr className="h-9 border-b border-border">
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                className={`px-space-3 font-semibold ${c.numeric ? "text-right" : "text-left"}`}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="py-space-6 text-center body text-ink-muted">
                {empty ?? t("table.empty")}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr
                key={rowKey(row)}
                className="h-row-height border-t border-border hover:bg-surface-300 transition-colors duration-150"
              >
                {columns.map((c) => (
                  <td
                    key={c.key}
                    className={`px-space-3 py-space-2 ${c.numeric ? "text-right font-mono data tabular-nums" : ""}`}
                  >
                    {c.cell(row)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
