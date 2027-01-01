"use client";

import React, { useEffect, useRef, useState } from "react";
import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ANIMATIONS, BACKGROUNDS, isBuiltInAnimation, isUploadedVideo, MEDIA_KEY } from "@/lib/student-app/config";
import { readAnimation, type Audience, type Uploaded, type UploadOptions } from "@/lib/student-app/admin-api";
import { prepareMedia } from "@/lib/media/compress";
import { fileSize, savedText, type MediaKind } from "@/lib/media/plan";
import type { BatchSummary, DanceStyle } from "@/lib/dance/dance-api";

export const inputClass = "min-h-11 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 text-sm";
export const labelClass = "mb-1 block text-xs font-semibold";
export const hintClass = "mt-1 text-xs text-[var(--color-text-secondary)]";

export interface FieldContext {
  zone: string;
  uploadsReady: boolean;
  upload: (file: Blob, options?: UploadOptions) => Promise<Uploaded>;
  onError: (message: string | null) => void;
  batches: BatchSummary[];
  styles: DanceStyle[];
}

export function Field({ id, label, hint, wide, children }: { id: string; label: string; hint?: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
      <label htmlFor={id} className={labelClass}>{label}</label>
      {children}
      {hint ? <p className={hintClass}>{hint}</p> : null}
    </div>
  );
}

function UploadButton({ label, accept, context, prepare, onDone }: {
  label: string; accept: string; context: FieldContext; prepare: (file: File) => Promise<Blob>; onDone: (ref: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    context.onError(null);
    try {
      onDone((await context.upload(await prepare(file))).ref);
    } catch (error) {
      context.onError(error instanceof Error ? error.message : "The file could not be uploaded.");
    } finally {
      setBusy(false);
    }
  };
  if (!context.uploadsReady) return null;
  return (
    <Button asChild variant="secondary" loading={busy}>
      <label className="cursor-pointer">
        <Upload className="size-4" aria-hidden="true" />{busy ? "Uploading…" : label}
        <input type="file" accept={accept} className="sr-only" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
      </label>
    </Button>
  );
}

const WORDS: Record<MediaKind, { button: string; accept: string; doing: string }> = {
  picture: { button: "Upload picture", accept: "image/*", doing: "Shrinking the picture" },
  video: { button: "Upload video", accept: "video/*,.mkv", doing: "Shrinking the video" },
};

/**
 * Picks a photo or video, makes it smaller on this computer or phone, and
 * uploads it. HD sends the original and is off again after every upload.
 */
export function MediaUpload({ kind, context, onDone }: {
  kind: MediaKind; context: FieldContext; onDone: (ref: string, posterRef: string | null) => void;
}) {
  const [hd, setHd] = useState(false);
  const [busy, setBusy] = useState<{ step: string; progress: number } | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null);
  const words = WORDS[kind];
  // Closing the form stops the work.
  useEffect(() => () => stop.current?.abort(), []);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    const control = new AbortController();
    stop.current = control;
    const { signal } = control;
    const show = (step: string) => (progress: number) => { if (!signal.aborted) setBusy({ step, progress }); };
    context.onError(null);
    setResult(null);
    show(hd ? "Reading the file" : words.doing)(0);
    try {
      const media = await prepareMedia(file, { hd, signal, onProgress: show(words.doing) });
      if (media.kind !== kind) throw new Error(kind === "video" ? "Choose a video." : "Choose a picture.");
      show("Uploading")(0);
      const { ref, storage } = await context.upload(media.blob, { signal, onProgress: show("Uploading") });
      // A missing still is no reason to lose the video.
      const poster = media.poster ? await context.upload(media.poster, { signal }).then((sent) => sent.ref, () => null) : null;
      signal.throwIfAborted();
      onDone(ref, poster);
      setHd(false);
      setResult(`${hd ? `Uploaded in HD: ${fileSize(media.blob.size)}.` : `Uploaded: ${savedText(media.originalBytes, media.blob.size)}.`}${storage ? ` Storage used: ${fileSize(storage.usedBytes)} of ${fileSize(storage.limitBytes)}.` : ""}`);
    } catch (error) {
      if (!signal.aborted) context.onError(error instanceof Error ? error.message : "The file could not be uploaded.");
    } finally {
      if (stop.current === control) setBusy(null);
    }
  };

  if (!context.uploadsReady) return null;
  return (
    <div className="w-full space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button asChild variant="secondary" loading={Boolean(busy)}>
          <label className="cursor-pointer">
            <Upload className="size-4" aria-hidden="true" />{words.button}
            <input type="file" accept={words.accept} disabled={Boolean(busy)} className="sr-only" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
        </Button>
        <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
          <input type="checkbox" className="size-5" checked={hd} disabled={Boolean(busy)} onChange={(e) => setHd(e.target.checked)} />HD
        </label>
        <span className={hintClass}>{hd ? "The original is sent without shrinking. It uses much more storage and mobile data." : "Shrunk on this device before it is sent."}</span>
      </div>
      {busy ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <progress aria-label={busy.step} max={1} value={busy.progress || undefined} className="h-2 min-w-40 flex-1" />
          <span role="status">{busy.step}{busy.progress ? ` ${Math.round(busy.progress * 100)}%` : "…"}</span>
          <Button type="button" size="sm" variant="ghost" onClick={() => { stop.current?.abort(); setBusy(null); }}>Stop</Button>
        </div>
      ) : null}
      {result ? <p role="status" className={hintClass}>{result}</p> : null}
    </div>
  );
}

export function PictureField({ id, value, onChange, context }: { id: string; value: string | null; onChange: (value: string | null) => void; context: FieldContext }) {
  const uploaded = Boolean(value && MEDIA_KEY.test(value));
  return (
    <Field id={id} label="Picture (optional)" wide
      hint={context.uploadsReady ? "Wide pictures work best." : "Paste a direct https link to a picture. Uploads can be turned on later (see docs/STUDENT_APP.md)."}>
      <div className="flex flex-wrap gap-2">
        {uploaded ? (
          <>
            <input id={id} readOnly value="Uploaded picture" className={`${inputClass} flex-1`} />
            <Button type="button" variant="secondary" onClick={() => onChange(null)}>Remove picture</Button>
          </>
        ) : (
          <input id={id} type="url" pattern="https://.*" value={value ?? ""} placeholder="https://" onChange={(e) => onChange(e.target.value.trim() || null)} className={`${inputClass} flex-1`} />
        )}
        <MediaUpload kind="picture" context={context} onDone={onChange} />
      </div>
    </Field>
  );
}

/** A video link, or a video uploaded from this device. `onChange` also gets a still taken from an upload. */
export function VideoField({ id, value, onChange, context }: { id: string; value: string | null; onChange: (value: string | null, posterRef?: string | null) => void; context: FieldContext }) {
  const uploaded = Boolean(value && isUploadedVideo(value));
  return (
    <Field id={id} label={context.uploadsReady ? "Video link or upload" : "Video link"} wide
      hint="YouTube, Google Drive or any https link costs no storage. YouTube pictures appear by themselves.">
      <div className="flex flex-wrap gap-2">
        {uploaded ? (
          <>
            <input id={id} readOnly value="Uploaded video" className={`${inputClass} flex-1`} />
            <Button type="button" variant="secondary" onClick={() => onChange(null)}>Remove video</Button>
          </>
        ) : (
          <input id={id} type="url" required pattern="https://.*" placeholder="https://" value={value ?? ""} onChange={(e) => onChange(e.target.value.trim() || null)} className={`${inputClass} flex-1`} />
        )}
        <MediaUpload kind="video" context={context} onDone={onChange} />
      </div>
    </Field>
  );
}

const CUSTOM = "custom";

export function AnimationField({ id, label, value, onChange, context, wide }: {
  id: string; label: string; value: string | null; onChange: (value: string | null) => void; context: FieldContext; wide?: boolean;
}) {
  const [own, setOwn] = useState(Boolean(value && !isBuiltInAnimation(value)));
  const uploaded = Boolean(value?.startsWith("media/"));
  return (
    <Field id={id} label={label} wide={wide}>
      <select id={id} className={inputClass} value={own ? CUSTOM : value ?? ""}
        onChange={(e) => { setOwn(e.target.value === CUSTOM); onChange(e.target.value === CUSTOM ? null : e.target.value || null); }}>
        <option value="">No animation</option>
        {ANIMATIONS.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
        <option value={CUSTOM}>My own Lottie file</option>
      </select>
      {own ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <input aria-label={`${label}: link`} type="text" readOnly={uploaded} value={uploaded ? "Uploaded animation" : value ?? ""} placeholder="https://lottie.host/…"
            onChange={(e) => onChange(e.target.value.trim() || null)} className={`${inputClass} flex-1`} />
          <UploadButton label="Upload .lottie" accept=".lottie,.json,application/json" context={context} prepare={readAnimation} onDone={onChange} />
        </div>
      ) : null}
    </Field>
  );
}

export function BackgroundField({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  return (
    <Field id={id} label="Background colour">
      <select id={id} className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
        {BACKGROUNDS.map((b) => <option key={b.key} value={b.key}>{b.label}</option>)}
      </select>
    </Field>
  );
}

export function AudienceField({ id, audience, audienceId, onChange, context }: {
  id: string; audience: Audience; audienceId: string | null; onChange: (value: { audience: Audience; audienceId: string | null }) => void; context: FieldContext;
}) {
  return (
    <Field id={id} label="Who sees it">
      <select id={id} className={inputClass} value={audience === "all" ? "all" : `${audience}:${audienceId}`}
        onChange={(e) => {
          const [kind, ...rest] = e.target.value.split(":");
          onChange(kind === "all" ? { audience: "all", audienceId: null } : { audience: kind as Audience, audienceId: rest.join(":") });
        }}>
        <option value="all">All students in this branch</option>
        {context.styles.length ? <optgroup label="One dance style">{context.styles.map((s) => <option key={s.id} value={`style:${s.id}`}>{s.name}</option>)}</optgroup> : null}
        {context.batches.length ? <optgroup label="One batch">{context.batches.map((b) => <option key={b.id} value={`batch:${b.id}`}>{b.name}</option>)}</optgroup> : null}
      </select>
    </Field>
  );
}
