"use client";

import React, { useState } from "react";
import { Copy, Share2 } from "lucide-react";
import type { MeetingEngine } from "@/lib/meetings/engine";
import { guestLink } from "@/lib/meetings/types";

/** For hosts: the link to hand out, and whether it lets people straight in. */
export function ShareLink({ engine, meetingId, code, title, open }: { engine: MeetingEngine; meetingId: string; code: string; title: string; open: boolean }) {
  const [copied, setCopied] = useState(false);
  const link = guestLink(location.origin, meetingId, code);
  const copy = () => navigator.clipboard.writeText(link).then(() => setCopied(true), () => engine.notify("Press and hold the link to copy it."));
  return (
    <div className="live-block live-share">
      <h3>Share the link</h3>
      <input readOnly aria-label="Class link" value={link} onFocus={(event) => event.currentTarget.select()} />
      <div className="live-row">
        <button type="button" className="live-button accent" onClick={() => void copy()}><Copy aria-hidden="true" />{copied ? "Copied" : "Copy link"}</button>
        {typeof navigator.share === "function" ? <button type="button" className="live-button" onClick={() => void navigator.share({ title, text: `Join ${title}`, url: link }).catch(() => undefined)}><Share2 aria-hidden="true" />Share</button> : null}
      </div>
      <label className="live-check"><input type="checkbox" checked={open} onChange={(event) => engine.host({ do: "open", on: event.target.checked })} /><span><b>Anyone with the link can join</b><small>{open ? "They come straight in." : "Anyone who is not invited waits until you admit them."}</small></span></label>
    </div>
  );
}
