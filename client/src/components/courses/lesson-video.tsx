"use client";

import React, { useEffect, useRef, useState } from "react";
import { Upload } from "lucide-react";
import { hintClass, labelClass } from "@/components/student-app/fields";
import { Button } from "@/components/ui/button";
import type { CoursesApi } from "@/lib/courses/admin-api";
import { onlineFilm, play } from "@/lib/courses/player";
import { lengthText } from "@/lib/courses/shared";
import type { UploadedVideo, UploadState } from "@/lib/courses/upload";
import { fileSize } from "@/lib/media/plan";

/** Shows a lesson as students get it: fetched in encrypted pieces and opened in this page. */
export function LessonPlayer({ api, videoId, title }: { api: CoursesApi; videoId: string; title: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stop: (() => void) | null = null;
    let left = false;
    void (async () => {
      try {
        const film = await onlineFilm(await api.watch(videoId), (from) => api.watchMore(videoId, from));
        if (!left && video.current) stop = play(video.current, film, setError);
      } catch (problem) {
        if (!left) setError(problem instanceof Error ? problem.message : "This lesson could not be opened.");
      }
    })();
    return () => { left = true; stop?.(); };
  }, [api, videoId]);
  if (error) return <p role="alert" className="rounded-lg bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]">{error}</p>;
  return (
    <video ref={video} aria-label={title} controls playsInline disablePictureInPicture controlsList="nodownload noremoteplayback" onContextMenu={(e) => e.preventDefault()}
      className="aspect-video w-full max-w-2xl rounded-xl bg-black" />
  );
}

/**
 * Picks a lesson's video, converts and encrypts it on this device, and uploads it.
 * HD is on for every new video until the person turns it off.
 */
export function LessonVideoField({ api, ready, current, onBusy, onDone, onName }: {
  api: CoursesApi; ready: boolean; current: { seconds: number | null; bytes: number | null; hd: boolean | null } | null;
  onBusy: (busy: boolean) => void; onDone: (video: UploadedVideo & { hd: boolean }) => void; onName: (fileName: string) => void;
}) {
  const [hd, setHd] = useState(true);
  const [state, setState] = useState<UploadState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stop = useRef<AbortController | null>(null);
  // Closing the form stops the work, and the pieces already sent are deleted.
  useEffect(() => () => stop.current?.abort(), []);
  useEffect(() => {
    if (!state) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [state]);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    const control = new AbortController();
    stop.current = control;
    setError(null);
    setState({ done: 0, sentBytes: 0, waiting: false });
    onBusy(true);
    onName(file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim());
    try {
      // The video tools are loaded only when someone picks a video.
      const { uploadLesson } = await import("@/lib/courses/upload");
      const video = await uploadLesson(file, { hd, signal: control.signal, onState: setState, api: api.video });
      if (!control.signal.aborted) onDone({ ...video, hd });
    } catch (problem) {
      if (!control.signal.aborted) setError(problem instanceof Error ? problem.message : "The video could not be uploaded.");
    } finally {
      if (stop.current === control) { setState(null); onBusy(false); }
    }
  };

  const facts = current?.seconds ? [lengthText(current.seconds), current.bytes ? fileSize(current.bytes) : null, current.hd ? "HD" : "Standard"].filter(Boolean).join(" · ") : null;
  return (
    <fieldset className="space-y-3 sm:col-span-2">
      <legend className={labelClass}>Video</legend>
      {facts ? <p className="text-sm">Uploaded: {facts}</p> : null}
      {!ready ? <p className={hintClass}>{api.demo ? "Demo mode has no video storage. Use the live app to upload lessons." : "Video uploads need file storage. Follow docs/STUDENT_APP.md to turn it on."}</p> : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <Button asChild variant="secondary" loading={Boolean(state)}>
              <label className="cursor-pointer">
                <Upload className="size-4" aria-hidden="true" />{facts ? "Replace video" : "Upload video"}
                <input type="file" accept="video/*,.mkv" disabled={Boolean(state)} className="sr-only" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
            </Button>
            <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
              <input type="checkbox" className="size-5" checked={hd} disabled={Boolean(state)} onChange={(e) => setHd(e.target.checked)} />HD
            </label>
            <span className={hintClass}>{hd ? "Sharp 1080p, about 38 MB a minute." : "720p, about 13 MB a minute. Better for slow connections."}</span>
          </div>
          {state ? (
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <progress aria-label="Preparing and uploading" max={1} value={state.done || undefined} className="h-2 min-w-40 flex-1" />
                <span role="status">{state.waiting ? "Waiting for the connection…" : `${Math.round(state.done * 100)}% · ${fileSize(state.sentBytes)} sent`}</span>
                <Button type="button" size="sm" variant="ghost" onClick={() => { stop.current?.abort(); stop.current = null; setState(null); onBusy(false); }}>Stop</Button>
              </div>
              <p className={hintClass}>The video is converted and locked on this device, then sent. Keep this page open.</p>
            </div>
          ) : null}
          {error ? <p role="alert" className="text-sm text-[var(--color-danger-text)]">{error}</p> : null}
        </>
      )}
    </fieldset>
  );
}
