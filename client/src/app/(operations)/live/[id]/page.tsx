"use client";

import React, { use, useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { InviteDuring } from "@/components/meetings/invite-during";
import { MeetingRoom } from "@/components/meetings/room";
import { useRecording } from "@/components/meetings/use-recording";
import { useDemoStore } from "@/demo/demo-store";
import { can } from "@/lib/access/permissions";
import { useSession } from "@/lib/auth/session-context";
import { useMeetingsApi, type AdminMeeting } from "@/lib/meetings/admin-api";
import { meetingSocketUrl } from "@/lib/meetings/engine";

/** One live class, full screen in its own tab. */
export default function LiveRoomPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const api = useMeetingsApi();
  const router = useRouter();
  const { user, authenticated, branchTimeZone } = useSession();
  const { state: demoState } = useDemoStore();
  const [meeting, setMeeting] = useState<AdminMeeting | null>(null);
  const [error, setError] = useState<string | null>(null);
  const zone = (api.demo ? demoState.branch.timeZone : branchTimeZone) || "Asia/Kolkata";

  useEffect(() => {
    // The browser allows the camera per loaded page, so arriving from another page needs a fresh load.
    const policy = (document as { featurePolicy?: { allowsFeature: (name: string) => boolean } }).featurePolicy;
    if (policy && !policy.allowsFeature("camera") && !sessionStorage.getItem("forge.live.reloaded")) {
      sessionStorage.setItem("forge.live.reloaded", "1");
      location.reload();
      return;
    }
    sessionStorage.removeItem("forge.live.reloaded");
    if (!api.demo && !authenticated) return;
    let active = true;
    void api.get(id).then((found) => { if (active) { setMeeting(found); document.title = found.title; } }, (problem: unknown) => { if (active) setError(problem instanceof Error ? problem.message : "The live class could not be opened."); });
    return () => { active = false; };
  }, [api, authenticated, id]);

  const { control, stop, after } = useRecording(meeting?.title ?? "Live class");
  const inside = useCallback((on: boolean) => { if (!on) void stop(true); }, [stop]);
  const back = () => router.push("/live");
  if (!meeting) {
    return <div className="live"><div className="live-over"><h1>{error ? "This class can't be opened" : "Opening the class…"}</h1>{error ? <><p>{error}</p><button type="button" className="live-button big" onClick={back}>Back to live classes</button></> : null}</div></div>;
  }
  const manages = can(api.demo ? { role: demoState.activeRole } : user, "live.manage");
  return (
    <MeetingRoom
      title={meeting.title} host url={meetingSocketUrl(location.origin)} ticket={() => api.ticket(id)} onClose={back} onEnd={async () => { await stop(true); await api.end(id); }}
      when={`${new Date(meeting.startsAt).toLocaleString("en-IN", { timeZone: zone, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} · ${meeting.hostName}`}
      record={control} after={after} onInside={inside} invite={manages ? <InviteDuring api={api} meetingId={id} /> : undefined}
    />
  );
}
