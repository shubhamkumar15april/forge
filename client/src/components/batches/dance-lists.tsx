"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import type { DanceLevel, DanceStyle } from "@/lib/dance/dance-api";
import { inputClass, mutedClass } from "./shared";

type Item = DanceStyle | DanceLevel;

function List<T extends Item>({ title, items, busy, onChange }: { title: string; items: T[]; busy: boolean; onChange: (item: T, patch: { name?: string; active?: boolean }) => void }) {
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  return (
    <div>
      <p className="mb-1 text-sm font-bold">{title}</p>
      {!items.length ? <p className={mutedClass}>None yet. They are added when you create a batch.</p> : (
        <ul className="divide-y divide-[var(--color-border)]">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm">
              {editing?.id === item.id ? (
                <form className="flex flex-1 gap-2" onSubmit={(e) => {
                  e.preventDefault();
                  if (editing.name.trim()) onChange(item, { name: editing.name.trim() });
                  setEditing(null);
                }}>
                  <input autoFocus aria-label={`New name for ${item.name}`} maxLength={80} value={editing.name} onChange={(e) => setEditing({ id: item.id, name: e.target.value })} className={inputClass} />
                  <Button type="submit" size="sm">Save</Button>
                </form>
              ) : (
                <>
                  <span className={item.active ? "" : "text-[var(--color-text-secondary)] line-through"}>{item.name}</span>
                  <span className="flex gap-1">
                    <Button type="button" size="sm" variant="ghost" aria-label={`Rename ${item.name}`} onClick={() => setEditing({ id: item.id, name: item.name })}>Rename</Button>
                    <Button type="button" size="sm" variant="ghost" aria-label={`${item.active ? "Hide" : "Show"} ${item.name}`} disabled={busy} onClick={() => onChange(item, { active: !item.active })}>{item.active ? "Hide" : "Show"}</Button>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Tidying up only: new styles and levels are added on the batch form. */
export function DanceLists({ styles, levels, busy, onStyle, onLevel, onClose }: {
  styles: DanceStyle[]; levels: DanceLevel[]; busy: boolean;
  onStyle: (style: DanceStyle, patch: { name?: string; active?: boolean }) => void;
  onLevel: (level: DanceLevel, patch: { name?: string; active?: boolean }) => void;
  onClose: () => void;
}) {
  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <CardTitle>Styles and levels</CardTitle>
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>Done</Button>
      </div>
      <p className={mutedClass}>Hidden ones are no longer offered for new batches.</p>
      <div className="grid gap-6 sm:grid-cols-2">
        <List title="Dance styles" items={styles} busy={busy} onChange={onStyle} />
        <List title="Levels" items={levels} busy={busy} onChange={onLevel} />
      </div>
    </Card>
  );
}
