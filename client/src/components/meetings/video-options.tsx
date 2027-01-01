"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import type { MeetingEngine } from "@/lib/meetings/engine";
import { GRID_CHOICES, SCREEN_CHOICES, VIDEO_SWITCHES, type VideoOptions } from "@/lib/meetings/types";

const screenText = (choice: (typeof SCREEN_CHOICES)[number]) => `${choice.label} (${choice.hint})`;
const SCREEN = "Shared screens, pictures a second";
const GRID = "Pictures on one page";

/** In the class: every change counts at once and for this class only. */
export function RoomVideoOptions({ engine, options }: { engine: MeetingEngine; options: VideoOptions }) {
  const set = (change: Partial<VideoOptions>) => engine.host({ do: "options", set: change });
  return (
    <div className="live-block live-devices" role="group" aria-label="Video and data">
      <h3>Video and data, for this class</h3>
      <label>{GRID}<select value={options.grid} onChange={(e) => set({ grid: Number(e.target.value) as VideoOptions["grid"] })}>{GRID_CHOICES.map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
      <label>{SCREEN}<select value={options.screenFps} onChange={(e) => set({ screenFps: Number(e.target.value) as VideoOptions["screenFps"] })}>{SCREEN_CHOICES.map((c) => <option key={c.key} value={c.key}>{screenText(c)}</option>)}</select></label>
      {VIDEO_SWITCHES.map(({ key, label, hint }) => (
        <label key={key} className="live-check"><input type="checkbox" checked={options[key]} onChange={(e) => set({ [key]: e.target.checked })} /><span><b>{label}</b><small>{hint}</small></span></label>
      ))}
    </div>
  );
}

const selectClass = "mt-1 min-h-11 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-sm";
/** On the Live Classes page: how every class of the branch starts. */
export function BranchVideoOptions({ saved, busy, onSave }: { saved: VideoOptions; busy: boolean; onSave: (options: VideoOptions) => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(saved);
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  const set = (change: Partial<VideoOptions>) => setDraft({ ...draft, ...change });
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><CardTitle>Video and data</CardTitle><p className="text-xs text-[var(--color-text-secondary)]">How every live class of this branch starts. A host can change it inside a class.</p></div>
        <Button type="button" size="sm" variant="secondary" aria-expanded={open} onClick={() => { setDraft(saved); setOpen(!open); }}>{open ? "Close" : "Change"}</Button>
      </div>
      {open ? (
        <form className="mt-4 space-y-4" onSubmit={(event) => { event.preventDefault(); onSave(draft); }}>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-medium">{GRID}<select className={selectClass} value={draft.grid} onChange={(e) => set({ grid: Number(e.target.value) as VideoOptions["grid"] })}>{GRID_CHOICES.map((n) => <option key={n} value={n}>{n}{n === 9 ? " (4 on phones)" : n > 9 ? " (8 on phones)" : ""}</option>)}</select></label>
            <label className="text-sm font-medium">{SCREEN}<select className={selectClass} value={draft.screenFps} onChange={(e) => set({ screenFps: Number(e.target.value) as VideoOptions["screenFps"] })}>{SCREEN_CHOICES.map((c) => <option key={c.key} value={c.key}>{screenText(c)}</option>)}</select></label>
          </div>
          <ul className="space-y-3">
            {VIDEO_SWITCHES.map(({ key, label, hint }) => (
              <li key={key}><label className="flex cursor-pointer gap-3"><input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={draft[key]} onChange={(e) => set({ [key]: e.target.checked })} /><span><b className="block text-sm">{label}</b><span className="text-xs text-[var(--color-text-secondary)]">{hint}</span></span></label></li>
            ))}
          </ul>
          <Button type="submit" loading={busy} disabled={!changed}>Save</Button>
        </form>
      ) : null}
    </Card>
  );
}
