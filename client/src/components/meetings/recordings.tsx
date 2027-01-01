"use client";

import React, { useCallback, useEffect, useState } from "react";
import { FolderOpen, Play, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { fileSize } from "@/lib/media/plan";
import { canChooseFolder, chooseFolder, listRecordings, mayWrite, savedFolder, type Recording, type RecordingFolder } from "@/lib/meetings/folder";

/** The recordings in the folder on this computer. They are read from the disk, never from the internet. */
export function Recordings({ zone, onError }: { zone: string; onError: (message: string | null) => void }) {
  const [folder, setFolder] = useState<RecordingFolder | null>(null);
  const [items, setItems] = useState<Recording[] | null>(null);
  const [locked, setLocked] = useState(false);
  const [playing, setPlaying] = useState<{ name: string; url: string } | null>(null);
  const [removal, setRemoval] = useState<Recording | null>(null);

  const read = useCallback(async (place: RecordingFolder, ask: boolean) => {
    try {
      const allowed = await mayWrite(place, ask);
      setLocked(!allowed);
      setItems(allowed ? await listRecordings(place) : null);
    } catch {
      setItems([]);
      onError("This folder can't be opened any more. It may have been moved or renamed. Choose it again.");
    }
  }, [onError]);
  useEffect(() => { void savedFolder().then((held) => { if (held) { setFolder(held); void read(held, false); } }); }, [read]);
  useEffect(() => () => { if (playing) URL.revokeObjectURL(playing.url); }, [playing]);

  const choose = async () => {
    onError(null);
    try {
      const next = await chooseFolder();
      if (!next) return;
      setFolder(next);
      setPlaying(null);
      await read(next, true);
    } catch (error) {
      onError(error instanceof Error ? error.message : "This folder can't be used.");
    }
  };
  if (!canChooseFolder()) {
    return <Card><p className="text-sm text-[var(--color-text-secondary)]">Open this page in Chrome or Edge on the computer you record with. Recordings are files on that computer and are not stored online.</p></Card>;
  }
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle>{folder ? `Recordings in “${folder.name}”` : "Recordings on this computer"}</CardTitle>
        <Button type="button" variant={folder ? "secondary" : "primary"} allowOffline onClick={() => void choose()}><FolderOpen className="size-4" aria-hidden="true" />{folder ? "Change folder" : "Choose a folder"}</Button>
      </div>
      <p className="text-sm text-[var(--color-text-secondary)]">{folder ? "These are ordinary video files. You can also open, copy or share them from the folder itself." : "Pick the folder where recordings are kept, such as a new one in Videos. You are asked again when you first record if you skip this."}</p>
      {locked && folder ? <Button type="button" allowOffline onClick={() => void read(folder, true)}>Open the folder</Button> : null}
      {playing ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2"><b className="text-sm">{playing.name}</b><Button type="button" size="sm" variant="ghost" allowOffline aria-label="Close the player" onClick={() => setPlaying(null)}><X className="size-4" aria-hidden="true" /></Button></div>
          <video key={playing.url} src={playing.url} controls autoPlay className="max-h-[70vh] w-full rounded-lg bg-black" />
        </div>
      ) : null}
      {items && !items.length ? <p className="text-sm">No recordings in this folder yet. Open a live class and press Record.</p> : null}
      <ul className="divide-y divide-[var(--color-border)]">
        {(items ?? []).map((item) => (
          <li key={item.name} className="flex flex-wrap items-center gap-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{item.name.replace(/\.mp4$/i, "")}</p>
              <p className="text-xs text-[var(--color-text-secondary)]">{new Date(item.at).toLocaleString("en-IN", { timeZone: zone, day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })} · {fileSize(item.size)}</p>
            </div>
            <Button type="button" size="sm" variant="secondary" allowOffline onClick={() => void item.open().then((file) => setPlaying({ name: item.name, url: URL.createObjectURL(file) }), () => onError("The file could not be opened."))}><Play className="size-4" aria-hidden="true" />Play</Button>
            <Button type="button" size="sm" variant="ghost" allowOffline aria-label={`Delete ${item.name}`} onClick={() => setRemoval(item)}><Trash2 className="size-4" aria-hidden="true" /></Button>
          </li>
        ))}
      </ul>
      <ConfirmDialog open={Boolean(removal)} onOpenChange={(open) => { if (!open) setRemoval(null); }} title="Delete recording" description={removal?.name ?? ""} confirmLabel="Delete"
        consequence="The file is deleted from this computer for good. There is no other copy."
        onConfirm={async () => {
          try { await removal!.remove(); } catch { onError("The file could not be deleted. It may be open in another program."); }
          setRemoval(null);
          if (folder) await read(folder, false);
        }} />
    </Card>
  );
}
