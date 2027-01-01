import * as React from "react";
import { Card } from "./card";

export function StatCard({
  label,
  value,
  period,
  unit,
  source,
  limitation,
}: {
  label: string;
  value: string | number;
  period: string;
  unit: string;
  source: string;
  limitation?: string;
}) {
  return (
    <Card className="flex flex-col justify-between gap-2 p-4">
      <div>
        <p className="text-sm text-[var(--color-text-secondary)]">{label}</p>
        <p className="stat-value font-display mt-1.5 text-[22px] leading-8 font-semibold tracking-tight text-[var(--color-text-primary)] tabular-nums">
          {value}
        </p>
      </div>
      <div className="border-t border-[var(--color-border)] pt-2 text-xs text-[var(--color-text-secondary)]">
        <p>
          <span>{period}</span> · <span>{unit}</span> · <span>Source: {source}</span>
        </p>
        {limitation ? <p className="mt-0.5 text-[var(--color-warning-text)]">{limitation}</p> : null}
      </div>
    </Card>
  );
}
