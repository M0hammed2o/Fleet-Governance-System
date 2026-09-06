import type { HTMLAttributes, ReactNode, TableHTMLAttributes } from "react";

/** Standard responsive table shell — wraps the existing per-page
 * `overflow-x-auto` + `min-w-[Npx]` idiom so every table scrolls consistently
 * instead of overflowing the viewport at 390px. */
export function Table({
  minWidth = 560,
  className = "",
  children,
  ...rest
}: TableHTMLAttributes<HTMLTableElement> & { minWidth?: number }) {
  return (
    <div className="overflow-x-auto">
      <table
        className={`w-full text-left text-[13px] ${className}`}
        style={{ minWidth }}
        {...rest}
      >
        {children}
      </table>
    </div>
  );
}

export function TableHead({ children, ...rest }: HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <thead className="bg-sunken" {...rest}>
      {children}
    </thead>
  );
}

export function TableHeaderCell({
  className = "",
  children,
  ...rest
}: HTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      scope="col"
      className={`px-3.5 py-2 text-[10.5px] font-semibold uppercase tracking-wider text-ink-2 ${className}`}
      {...rest}
    >
      {children}
    </th>
  );
}

export function TableRow({
  selected = false,
  className = "",
  children,
  ...rest
}: HTMLAttributes<HTMLTableRowElement> & { selected?: boolean }) {
  return (
    <tr
      className={`border-b border-line-soft ${selected ? "bg-row-selected" : ""} ${className}`}
      {...rest}
    >
      {children}
    </tr>
  );
}

export function TableCell({
  compact = false,
  className = "",
  children,
  ...rest
}: HTMLAttributes<HTMLTableCellElement> & { compact?: boolean }) {
  return (
    <td className={`px-3.5 ${compact ? "py-[7px]" : "py-[11px]"} ${className}`} {...rest}>
      {children}
    </td>
  );
}

/** Replaces the table header entirely while rows are selected — destructive
 * bulk actions are never offered here (single-record only), per spec. */
export function BulkActionBar({
  count,
  actions,
  onClear,
}: {
  count: number;
  actions: ReactNode;
  onClear: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-accent-tint-line bg-accent-tint px-3.5 py-2.5 text-[12.8px] font-semibold text-accent-on-tint">
      <span>{count} selected</span>
      <div className="flex flex-wrap items-center gap-3">
        {actions}
        <button type="button" onClick={onClear} className="font-medium underline">
          Clear
        </button>
      </div>
    </div>
  );
}
