"use client";

import React, { useState } from "react";
import { UserPlus } from "lucide-react";
import { MemberCombobox } from "@/components/members/member-combobox";
import type { MeetingsApi } from "@/lib/meetings/admin-api";

/** Calls one more student into a running class. */
export function InviteDuring({ api, meetingId }: { api: MeetingsApi; meetingId: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const invite = async (memberId: string, name: string) => {
    setText(`Inviting ${name}…`);
    try {
      await api.invite(meetingId, [memberId]);
      setText(`${name} was invited and can walk in.`);
    } catch (error) {
      setText(error instanceof Error ? error.message : "The invitation could not be sent.");
    }
  };
  return (
    <>
      <button type="button" className="live-button" aria-expanded={open} onClick={() => setOpen(!open)}><UserPlus aria-hidden="true" />Invite a student</button>
      {open ? <MemberCombobox id="live-invite" label="Student" placeholder="Name, code or phone" value="" onChange={(memberId, option) => { if (memberId) void invite(memberId, option?.displayName ?? "The student"); }} /> : null}
      {text ? <p className="live-hint" role="status">{text}</p> : null}
    </>
  );
}
