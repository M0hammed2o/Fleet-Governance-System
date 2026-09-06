"use client";

import { useId, useState } from "react";
import type { ReactNode } from "react";

export interface TabItem {
  key: string;
  label: string;
  /** Only shown when something needs attention — counts elsewhere are noise. */
  count?: number;
}

export interface TabsProps {
  items: TabItem[];
  value?: string;
  defaultValue?: string;
  onChange?: (key: string) => void;
  className?: string;
}

export function Tabs({ items, value, defaultValue, onChange, className = "" }: TabsProps) {
  const [internal, setInternal] = useState(defaultValue ?? items[0]?.key);
  const active = value ?? internal;
  const groupId = useId();

  function select(key: string) {
    setInternal(key);
    onChange?.(key);
  }

  return (
    <div
      role="tablist"
      className={`flex gap-4 overflow-x-auto border-b border-line ${className}`}
    >
      {items.map((item) => {
        const isActive = item.key === active;
        return (
          <button
            key={item.key}
            id={`${groupId}-${item.key}`}
            role="tab"
            type="button"
            aria-selected={isActive}
            onClick={() => select(item.key)}
            className={`shrink-0 whitespace-nowrap border-b-2 pb-2.5 pt-1 text-[13px] transition-colors ${
              isActive
                ? "border-accent font-semibold text-ink"
                : "border-transparent font-normal text-ink-2 hover:text-ink"
            }`}
          >
            {item.label}
            {item.count ? (
              <span className="ml-1.5 rounded-pill bg-crit-tint px-1.5 py-0.5 text-[10.5px] font-semibold text-crit-dark">
                {item.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export interface SegmentedControlProps<T extends string> {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  className = "",
}: SegmentedControlProps<T>) {
  return (
    <div
      className={`inline-flex rounded-control border border-line p-0.5 ${className}`}
      role="radiogroup"
    >
      {options.map((option) => {
        const isActive = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={isActive}
            onClick={() => onChange(option.value)}
            className={`rounded-[4px] px-[13px] py-1.5 text-[12.8px] font-medium transition-colors ${
              isActive ? "bg-chrome-900 text-white" : "text-ink-2 hover:text-ink"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function TabPanel({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}) {
  if (!active) return null;
  return <div>{children}</div>;
}
