import { forwardRef } from "react";
import type { ButtonHTMLAttributes } from "react";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "tertiary"
  | "link"
  | "destructive-secondary"
  | "destructive-primary";

export type ButtonSize = "sm" | "md" | "lg" | "gate";

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "bg-accent text-white border border-transparent hover:bg-accent-hover disabled:bg-raised disabled:text-neutral-strong disabled:border-line",
  secondary:
    "bg-white text-ink border border-line hover:bg-raised hover:border-line-strong disabled:bg-raised disabled:text-neutral-strong disabled:border-line",
  tertiary:
    "bg-transparent text-ink-2 border border-transparent hover:bg-raised disabled:text-neutral-strong",
  link: "bg-transparent text-accent border border-transparent font-semibold hover:underline px-0",
  "destructive-secondary":
    "bg-white text-crit-dark border border-crit-line hover:bg-crit-tint disabled:bg-raised disabled:text-neutral-strong disabled:border-line",
  "destructive-primary":
    "bg-crit-strong text-white border border-transparent hover:bg-crit-dark disabled:bg-raised disabled:text-neutral-strong",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-[28px] px-2.5 text-[12.8px]",
  md: "h-[34px] px-3.5 text-[13px]",
  lg: "h-[44px] px-4 text-[14px] w-full sm:w-auto",
  gate: "h-[60px] px-6 text-[17px] font-bold uppercase tracking-wide w-full",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  loadingText?: string;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    {
      variant = "secondary",
      size = "md",
      loading = false,
      loadingText,
      disabled,
      className = "",
      children,
      ...rest
    },
    ref,
  ) {
    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        className={`inline-flex items-center justify-center gap-1.5 rounded-control font-semibold transition-colors disabled:cursor-not-allowed ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
        {...rest}
      >
        {loading ? (
          <>
            <span
              className="h-3 w-3 shrink-0 animate-[gbSpin_.7s_linear_infinite] rounded-full border-2 border-current border-t-transparent"
              aria-hidden="true"
            />
            {loadingText ?? "Submitting…"}
          </>
        ) : (
          children
        )}
      </button>
    );
  },
);
