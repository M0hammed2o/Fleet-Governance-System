import { forwardRef } from "react";
import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";

export interface FieldProps {
  label: string;
  htmlFor?: string;
  hint?: ReactNode;
  error?: string;
  required?: boolean;
  children: ReactNode;
}

/** Label above, 36px field, error renders as one consequence sentence — not a
 * generic "invalid input" message (e.g. "This date has passed. The vehicle
 * cannot depart until a new disc is uploaded."). */
export function Field({ label, htmlFor, hint, error, required, children }: FieldProps) {
  return (
    <div>
      <label htmlFor={htmlFor} className="block text-[11.5px] font-semibold text-ink-2">
        {label}
        {required ? <span className="text-crit-strong"> *</span> : null}
      </label>
      <div className="mt-1">{children}</div>
      {error ? (
        <p className="mt-1 flex items-center gap-1.5 text-[12px] font-medium text-crit-dark">
          <span className="h-1.5 w-1.5 shrink-0 bg-crit-strong" aria-hidden="true" />
          {error}
        </p>
      ) : hint ? (
        <p className="mt-1 text-[11.5px] text-ink-3">{hint}</p>
      ) : null}
    </div>
  );
}

interface InputBaseProps extends InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
  /** Registration/VIN/odometer/reference fields render in mono, uppercase on entry. */
  mono?: boolean;
  /** Fixed suffix cell for measured fields, e.g. "km" / "L". */
  unit?: string;
  locked?: boolean;
  /** Shown on locked/derived fields, e.g. "SCANNED", "FROM TRACKER", "PRE-FILLED". */
  provenance?: string;
}

export const Input = forwardRef<HTMLInputElement, InputBaseProps>(function Input(
  { invalid, mono, unit, locked, provenance, className = "", ...rest },
  ref,
) {
  const field = (
    <input
      ref={ref}
      readOnly={locked || rest.readOnly}
      className={`h-[36px] w-full rounded-control border px-2.5 text-[13px] focus:outline-none focus:ring-2 focus:ring-accent/20 ${
        invalid ? "border-crit-strong" : "border-line-strong focus:border-accent"
      } ${mono ? "font-mono uppercase" : ""} ${locked ? "bg-raised text-ink-2" : "bg-white"} ${unit ? "rounded-r-none" : ""} ${className}`}
      {...rest}
    />
  );

  const wrapped = unit ? (
    <div className="flex">
      <div className="flex-1">{field}</div>
      <span className="flex items-center rounded-r-control border border-l-0 border-line-strong bg-raised px-2.5 font-mono text-[11.5px] text-ink-2">
        {unit}
      </span>
    </div>
  ) : (
    field
  );

  if (!provenance) return wrapped;

  return (
    <div>
      {wrapped}
      <span className="mt-1 inline-block rounded-badge bg-raised px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-ink-3">
        {provenance}
      </span>
    </div>
  );
});

export const Select = forwardRef<
  HTMLSelectElement,
  SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }
>(function Select({ invalid, className = "", children, ...rest }, ref) {
  return (
    <select
      ref={ref}
      className={`h-[36px] w-full rounded-control border bg-white px-2.5 text-[13px] focus:outline-none focus:ring-2 focus:ring-accent/20 ${
        invalid ? "border-crit-strong" : "border-line-strong focus:border-accent"
      } ${className}`}
      {...rest}
    >
      {children}
    </select>
  );
});

/** Binary, operationally significant choices (e.g. "Load secured") — two
 * buttons, not a checkbox. */
export function BinaryChoice({
  value,
  onChange,
  trueLabel = "OK",
  falseLabel = "Problem",
  name,
}: {
  value: boolean | null;
  onChange: (value: boolean) => void;
  trueLabel?: string;
  falseLabel?: string;
  name?: string;
}) {
  return (
    <div className="flex gap-2" role="radiogroup" aria-label={name}>
      <button
        type="button"
        role="radio"
        aria-checked={value === true}
        onClick={() => onChange(true)}
        className={`h-[38px] flex-1 rounded-control border text-[13px] font-semibold transition-colors ${
          value === true
            ? "border-ok-strong bg-ok-tint text-ok-dark"
            : "border-line-strong bg-white text-ink-2 hover:bg-raised"
        }`}
      >
        {trueLabel}
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={value === false}
        onClick={() => onChange(false)}
        className={`h-[38px] flex-1 rounded-control border text-[13px] font-semibold transition-colors ${
          value === false
            ? "border-crit-strong bg-crit-tint text-crit-dark"
            : "border-line-strong bg-white text-ink-2 hover:bg-raised"
        }`}
      >
        {falseLabel}
      </button>
    </div>
  );
}
