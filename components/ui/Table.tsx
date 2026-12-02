import React from "react";

interface Column<T> {
  header: React.ReactNode;
  accessor: (row: T) => React.ReactNode;
  className?: string;
}

interface TableProps<T> {
  columns: Column<T>[];
  data: T[];
  keyExtractor: (row: T) => string | number;
  onRowClick?: (row: T) => void;
  rowClassName?: string | ((row: T) => string);
  emptyMessage?: string;
  /**
   * Parity fix slice H (2026-12-01): rich empty state (the shared
   * EmptyState primitive — icon well, friendly line, one CTA) for
   * desktop list pages, mirroring the /m lists. When set it renders
   * instead of the plain emptyMessage text; callers that pass only
   * emptyMessage keep the old plain line.
   */
  emptyState?: React.ReactNode;
}

export function Table<T>({
  columns,
  data,
  keyExtractor,
  onRowClick,
  rowClassName,
  emptyMessage = "No data found",
  emptyState,
}: TableProps<T>) {
  if (data.length === 0) {
    if (emptyState != null) return <>{emptyState}</>;
    return (
      <div className="text-center py-8 text-gray-500">
        {emptyMessage}
      </div>
    );
  }

  const getRowClassName = (row: T): string => {
    const base = "border-b border-gray-100 transition-colors";
    const extra =
      typeof rowClassName === "function"
        ? rowClassName(row)
        : rowClassName || "";
    const interactive = onRowClick ? "cursor-pointer hover:bg-gray-50" : "";
    return `${base} ${interactive} ${extra}`.trim();
  };

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-gray-200">
            {columns.map((col, i) => (
              <th key={i} className="text-left py-3 px-3 sm:px-4 font-medium text-gray-600">
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((row) => (
            <tr
              key={keyExtractor(row)}
              className={getRowClassName(row)}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
            >
              {columns.map((col, i) => (
                <td key={i} className={`py-3 px-3 sm:px-4 ${col.className || ""}`}>
                  {col.accessor(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
