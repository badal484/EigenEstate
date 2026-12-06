import { useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Columns3 } from "lucide-react";
import { cn } from "./cn";
import { EmptyState, Skeleton } from "./Display";

export interface DataTableColumn<T> {
  key: string;
  label: string;
  align?: "left" | "right";
  sortable?: boolean;
  hideable?: boolean;
  mono?: boolean;
  render: (row: T) => ReactNode;
  sortValue?: (row: T) => string | number;
}

export interface DataTableProps<T> {
  rows: readonly T[];
  columns: readonly DataTableColumn<T>[];
  rowKey: (row: T) => string;
  loading?: boolean;
  emptyMessage?: string;
  emptyAction?: ReactNode;
  selectable?: boolean;
  selectedKeys?: ReadonlySet<string>;
  onSelectionChange?: (keys: Set<string>) => void;
  bulkActions?: ReactNode;
  onRowClick?: (row: T) => void;
  stickyHeader?: boolean;
  columnToggleLabel?: string;
  selectAllLabel?: string;
  selectRowLabel?: string;
  pagination?: {
    page: number;
    pageSize: number;
    total: number;
    onPageChange: (page: number) => void;
    prevLabel?: string;
    nextLabel?: string;
    countLabel?: string;
  };
}

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  loading = false,
  emptyMessage = "No records",
  emptyAction,
  selectable = false,
  selectedKeys,
  onSelectionChange,
  bulkActions,
  onRowClick,
  stickyHeader = true,
  columnToggleLabel = "Columns",
  selectAllLabel = "Select all",
  selectRowLabel = "Select row",
  pagination,
}: DataTableProps<T>) {
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [hiddenCols, setHiddenCols] = useState<Set<string>>(new Set());
  const [colMenuOpen, setColMenuOpen] = useState(false);

  const visibleColumns = columns.filter((c) => !hiddenCols.has(c.key));
  const hideableColumns = columns.filter((c) => c.hideable !== false);

  const sortedRows = (() => {
    if (!sortKey) return rows;
    const col = columns.find((c) => c.key === sortKey);
    if (!col?.sortValue) return rows;
    const copy = [...rows];
    copy.sort((a, b) => {
      const av = col.sortValue!(a);
      const bv = col.sortValue!(b);
      if (av === bv) return 0;
      const cmp = av < bv ? -1 : 1;
      return sortDir === "asc" ? cmp : -cmp;
    });
    return copy;
  })();

  const allSelected =
    selectable &&
    selectedKeys &&
    sortedRows.length > 0 &&
    sortedRows.every((r) => selectedKeys.has(rowKey(r)));

  const toggleAll = () => {
    if (!onSelectionChange || !selectedKeys) return;
    if (allSelected) {
      onSelectionChange(new Set());
    } else {
      onSelectionChange(new Set(sortedRows.map(rowKey)));
    }
  };

  const toggleOne = (key: string) => {
    if (!onSelectionChange || !selectedKeys) return;
    const next = new Set(selectedKeys);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    onSelectionChange(next);
  };

  if (loading) {
    return (
      <div className="rounded-lg border border-border bg-surface-100 p-space-4 space-y-3">
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-row-height w-full" />
        <Skeleton className="h-row-height w-full" />
        <Skeleton className="h-row-height w-full" />
      </div>
    );
  }

  if (rows.length === 0) {
    return <EmptyState message={emptyMessage} action={emptyAction} />;
  }

  return (
    <div className="space-y-3">
      {(selectable && selectedKeys && selectedKeys.size > 0 && bulkActions) ||
      hideableColumns.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>{selectable && selectedKeys && selectedKeys.size > 0 ? bulkActions : null}</div>
          {hideableColumns.length > 0 ? (
            <div className="relative">
              <button
                type="button"
                onClick={() => setColMenuOpen((o) => !o)}
                className="inline-flex h-control-md md:h-control-sm items-center gap-1.5 rounded-pill border border-border-control bg-surface-100 px-3 caption text-ink hover:bg-surface-200 cursor-pointer"
              >
                <Columns3 className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>{columnToggleLabel}</span>
              </button>
              {colMenuOpen ? (
                <div className="absolute right-0 z-40 mt-1 w-48 rounded-md border border-border bg-surface-100 p-2 shadow-2 space-y-1">
                  {hideableColumns.map((col) => (
                    <label
                      key={col.key}
                      className="flex items-center gap-2 rounded-sm px-2 py-1 caption text-ink hover:bg-surface-200 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={!hiddenCols.has(col.key)}
                        onChange={() => {
                          const next = new Set(hiddenCols);
                          if (next.has(col.key)) next.delete(col.key);
                          else next.add(col.key);
                          setHiddenCols(next);
                        }}
                        className="h-3.5 w-3.5 accent-primary"
                      />
                      <span className="truncate">{col.label}</span>
                    </label>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Desktop table */}
      <div
        tabIndex={0}
        className="hidden md:block overflow-x-auto rounded-lg border border-border bg-surface-100 focus-visible:outline-2 focus-visible:outline-focus-ring"
      >
        <table className="w-full border-collapse text-left">
          <thead
            className={cn(
              "bg-surface-200 overline text-ink-muted",
              stickyHeader ? "sticky top-0 z-10" : "",
            )}
          >
            <tr className="h-9 border-b border-border">
              {selectable ? (
                <th className="w-10 px-space-3">
                  <input
                    type="checkbox"
                    aria-label={selectAllLabel}
                    checked={Boolean(allSelected)}
                    onChange={toggleAll}
                    className="h-4 w-4 rounded-sm border border-border-control accent-primary cursor-pointer"
                  />
                </th>
              ) : null}
              {visibleColumns.map((col) => (
                <th
                  key={col.key}
                  className={cn(
                    "px-space-3 font-semibold",
                    col.align === "right" ? "text-right" : "text-left",
                  )}
                >
                  {col.sortable && col.sortValue ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (sortKey === col.key) {
                          setSortDir((d) => (d === "asc" ? "desc" : "asc"));
                        } else {
                          setSortKey(col.key);
                          setSortDir("asc");
                        }
                      }}
                      className="inline-flex items-center gap-1 hover:text-ink cursor-pointer"
                    >
                      <span>{col.label}</span>
                      {sortKey === col.key ? (
                        sortDir === "asc" ? (
                          <ArrowUp className="h-3.5 w-3.5" strokeWidth={1.5} />
                        ) : (
                          <ArrowDown className="h-3.5 w-3.5" strokeWidth={1.5} />
                        )
                      ) : null}
                    </button>
                  ) : (
                    col.label
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sortedRows.map((row) => {
              const key = rowKey(row);
              const selected = Boolean(selectedKeys?.has(key));
              return (
                <tr
                  key={key}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={cn(
                    "min-h-row-height h-row-height border-t border-border transition-colors duration-150",
                    selected ? "bg-surface-200" : "hover:bg-surface-300",
                    onRowClick ? "cursor-pointer" : "",
                  )}
                >
                  {selectable ? (
                    <td
                      onClick={(e) => e.stopPropagation()}
                      className={cn(
                        "w-10 px-space-3",
                        selected ? "border-l-2 border-l-brand-marigold" : "",
                      )}
                    >
                      <input
                        type="checkbox"
                        aria-label={selectRowLabel}
                        checked={selected}
                        onChange={() => toggleOne(key)}
                        className="h-4 w-4 rounded-sm border border-border-control accent-primary cursor-pointer"
                      />
                    </td>
                  ) : null}
                  {visibleColumns.map((col) => (
                    <td
                      key={col.key}
                      className={cn(
                        "px-space-3 py-space-2 body text-ink",
                        col.align === "right" ? "text-right" : "text-left",
                        col.mono ? "font-mono data tabular-nums" : "",
                      )}
                    >
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile card view */}
      <div className="grid gap-3 md:hidden">
        {sortedRows.map((row) => {
          const key = rowKey(row);
          const selected = Boolean(selectedKeys?.has(key));
          return (
            <div
              key={key}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              className={cn(
                "rounded-lg border border-border p-space-4 space-y-2",
                selected ? "bg-surface-200 border-l-2 border-l-brand-marigold" : "bg-surface-100",
                onRowClick ? "cursor-pointer" : "",
              )}
            >
              {visibleColumns.map((col) => (
                <div key={col.key} className="flex items-start justify-between gap-3">
                  <span className="caption text-ink-muted shrink-0">{col.label}</span>
                  <div
                    className={cn(
                      "body text-ink text-right",
                      col.mono ? "font-mono tabular-nums" : "",
                    )}
                  >
                    {col.render(row)}
                  </div>
                </div>
              ))}
            </div>
          );
        })}
      </div>

      {pagination ? (
        <div className="flex items-center justify-between gap-3 pt-1">
          <span className="caption text-ink-muted tabular-nums">
            {pagination.countLabel ??
              `${(pagination.page - 1) * pagination.pageSize + 1}–${Math.min(
                pagination.page * pagination.pageSize,
                pagination.total,
              )} / ${pagination.total}`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pagination.page <= 1}
              onClick={() => pagination.onPageChange(pagination.page - 1)}
              className="h-control-md md:h-control-sm rounded-pill border border-border-control bg-surface-100 px-3 caption text-ink hover:bg-surface-200 disabled:opacity-40 cursor-pointer"
            >
              {pagination.prevLabel ?? "Prev"}
            </button>
            <button
              type="button"
              disabled={pagination.page * pagination.pageSize >= pagination.total}
              onClick={() => pagination.onPageChange(pagination.page + 1)}
              className="h-control-md md:h-control-sm rounded-pill border border-border-control bg-surface-100 px-3 caption text-ink hover:bg-surface-200 disabled:opacity-40 cursor-pointer"
            >
              {pagination.nextLabel ?? "Next"}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
