"use client";

import React from "react";
import { cn } from "@/lib/utils";

/** Strips non-numeric characters and keeps at most one decimal point with up to `decimals` fractional digits. */
export function moneyText(typed: string, decimals = 2): string {
  const cleaned = typed.replace(/[^\d.]/g, "");
  const dot = cleaned.indexOf(".");
  if (dot === -1) return cleaned.replace(/^0+(?=\d)/, "");
  const whole = cleaned.slice(0, dot).replace(/^0+(?=\d)/, "") || "0";
  const fraction = cleaned.slice(dot + 1).replace(/\./g, "").slice(0, decimals);
  return `${whole}.${fraction}`;
}

type InputProps = Omit<React.ComponentProps<"input">, "type" | "inputMode" | "value" | "defaultValue" | "onChange">;

/**
 * Currency amount input: decimal keypad on phones, no browser spinners, wheel-scroll safe,
 * right-aligned tabular figures, and optional currency symbol prefix (defaults to "₹").
 */
export function MoneyInput({
  value,
  onValueChange,
  symbol = "₹",
  decimals = 2,
  className,
  onWheel,
  ...input
}: InputProps & {
  value: string;
  onValueChange: (value: string) => void;
  symbol?: string;
  decimals?: number;
}) {
  const field = (
    <input
      {...input}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={value}
      onChange={(event) => onValueChange(moneyText(event.target.value, decimals))}
      onWheel={(event) => {
        event.currentTarget.blur();
        onWheel?.(event);
      }}
      className={cn("field text-right tabular-nums", symbol && "pl-7", className)}
    />
  );

  if (!symbol) return field;
  return (
    <span className="relative block">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-xs font-medium text-[var(--color-text-secondary)]"
      >
        {symbol}
      </span>
      {field}
    </span>
  );
}
