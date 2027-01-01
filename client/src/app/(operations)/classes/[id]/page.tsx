"use client";

import React, { use, useCallback, useEffect, useState } from "react";
import { Check, Copy, ExternalLink, MapPin, Video } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Avatar } from "@/components/ui/avatar";
import { CapacityBar } from "@/components/ui/capacity-bar";
import { EditableArea, EditModeSwitch, useEditMode } from "@/components/ui/edit-mode";
import { EmptyState } from "@/components/ui/empty-state";
import { Notice } from "@/components/ui/notice";
import { RequiredMark } from "@/components/ui/required-mark";
import { SkeletonLines } from "@/components/ui/skeleton";
import { Toast } from "@/components/ui/toast";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { MemberCombobox } from "@/components/members/member-combobox";
import {
  CLASS_DELIVERY_OPTIONS,
  allowsStudioLocation,
  getDeliveryBadgeTone,
  getDeliveryLabel,
  getJoinButtonLabel,
  normalizeDeliveryMode,
  requiresMeetingUrl,
  type ClassDeliveryMode,
} from "@/lib/class-delivery";
import { can } from "@/lib/access/permissions";

interface ServerClassDetail {
  id: string;
  name: string;
  trainerId: string | null;
  startsAt: string;
  endsAt: string;
  capacity: number;
  status: string;
  deliveryMode: string;
  meetingUrl: string | null;
  location: string | null;
  version?: number;
}

interface ServerBookingRow {
  id: string;
  memberId: string;
  memberName?: string;
  status: string;
  waitlistSeq: number | null;
  skipReason: string | null;
}

function ClassDeliveryCard({
  deliveryMode,
  meetingUrl,
  location,
  scheduled,
  onSave,
}: {
  deliveryMode: string;
  meetingUrl: string | null;
  location: string | null;
  scheduled: boolean;
  onSave?: (next: {
    deliveryMode: ClassDeliveryMode;
    meetingUrl: string | null;
    location: string | null;
  }) => Promise<string | null> | string | null;
}) {
  const normalizedMode = normalizeDeliveryMode(deliveryMode);
  const [draftMode, setDraftMode] = useState<ClassDeliveryMode>(normalizedMode);
  const [draftUrl, setDraftUrl] = useState(meetingUrl ?? "");
  const [draftLocation, setDraftLocation] = useState(location ?? "");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const editMode = useEditMode(false, () => {
    setDraftMode(normalizeDeliveryMode(deliveryMode));
    setDraftUrl(meetingUrl ?? "");
    setDraftLocation(location ?? "");
    setFormError(null);
  });

  const handleCopy = async () => {
    if (!meetingUrl) return;
    try {
      await navigator.clipboard.writeText(meetingUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSave) return;
    setFormError(null);
    setSaving(true);
    try {
      const err = await onSave({
        deliveryMode: draftMode,
        meetingUrl: requiresMeetingUrl(draftMode) ? draftUrl.trim() || null : null,
        location: allowsStudioLocation(draftMode) ? draftLocation.trim() || null : null,
      });
      if (err) {
        setFormError(err);
      } else {
        editMode.finish();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>Session format & meeting link</CardTitle>
            <StatusBadge tone={getDeliveryBadgeTone(normalizedMode)} label={getDeliveryLabel(normalizedMode)} />
          </div>
          {location ? (
            <p className="flex items-center gap-1.5 text-sm text-[var(--color-text-secondary)]">
              <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Studio / room: {location}</span>
            </p>
          ) : null}
          {meetingUrl ? (
            <p className="flex items-center gap-1.5 break-all text-xs text-[var(--color-text-secondary)]">
              <Video className="h-4 w-4 shrink-0 text-[var(--color-accent-text)]" aria-hidden="true" />
              <span>{meetingUrl}</span>
            </p>
          ) : normalizedMode === "in_person" ? (
            <p className="text-xs text-[var(--color-text-secondary)]">
              In-person class. Switch to Google Meet, Zoom, or Hybrid to attach an online video link.
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {scheduled && meetingUrl ? (
            <>
              <Button asChild size="sm">
                <a href={meetingUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{getJoinButtonLabel(normalizedMode)}</span>
                </a>
              </Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => void handleCopy()}>
                {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                <span>{copied ? "Copied" : "Copy link"}</span>
              </Button>
            </>
          ) : null}
          {scheduled && onSave ? (
            <EditModeSwitch mode={editMode} label="Edit format / link" />
          ) : null}
        </div>
      </div>

      <EditableArea mode={editMode}>
        <form onSubmit={handleSubmit} className="mt-4 space-y-3 border-t border-[var(--color-border)] pt-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="edit-cls-delivery" className="mb-1 block text-xs font-medium">
                Class format
              </label>
              <select
                id="edit-cls-delivery"
                value={draftMode}
                onChange={(e) => setDraftMode(e.target.value as ClassDeliveryMode)}
                className="field"
              >
                {CLASS_DELIVERY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            {allowsStudioLocation(draftMode) ? (
              <div>
                <label htmlFor="edit-cls-location" className="mb-1 block text-xs font-medium">
                  Studio / room (optional)
                </label>
                <input
                  id="edit-cls-location"
                  value={draftLocation}
                  onChange={(e) => setDraftLocation(e.target.value)}
                  placeholder="e.g. Studio A"
                  className="field"
                />
              </div>
            ) : null}
          </div>

          {requiresMeetingUrl(draftMode) ? (
            <div>
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="edit-cls-meeting-url" className="block text-xs font-medium">
                  Meeting link <RequiredMark />
                </label>
                <div className="flex items-center gap-3 text-xs">
                  {draftMode === "google_meet" || draftMode === "hybrid" ? (
                    <a
                      href="https://meet.google.com/new"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[var(--color-accent-text)] hover:underline"
                    >
                      Create Google Meet link
                    </a>
                  ) : null}
                  {draftMode === "zoom" || draftMode === "hybrid" ? (
                    <a
                      href="https://zoom.us/meeting/schedule"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[var(--color-accent-text)] hover:underline"
                    >
                      Schedule Zoom link
                    </a>
                  ) : null}
                </div>
              </div>
              <input
                id="edit-cls-meeting-url"
                type="url"
                required
                value={draftUrl}
                onChange={(e) => setDraftUrl(e.target.value)}
                placeholder={
                  draftMode === "zoom" ? "https://zoom.us/j/1234567890" : "https://meet.google.com/abc-defg-hij"
                }
                className="field"
              />
            </div>
          ) : null}

          <Notice tone="error">{formError}</Notice>

          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => editMode.request(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={saving}>
              Save format &amp; link
            </Button>
          </div>
        </form>
      </EditableArea>
    </Card>
  );
}

function ServerClassDetailView({ id }: { id: string }) {
  const { user, authenticated, branchTimeZone, apiFetch } = useSession();
  const isDesk = can(user, "classes.manage");
  const [cls, setCls] = useState<ServerClassDetail | null>(null);
  const [etag, setEtag] = useState<string | null>(null);
  const [bookings, setBookings] = useState<ServerBookingRow[]>([]);
  const [selectedMemberId, setSelectedMemberId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [cancelBookingTarget, setCancelBookingTarget] = useState<{ id: string; label: string } | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [c, b] = await Promise.all([
        apiFetch<ServerClassDetail>(`/api/v1/classes/${id}`),
        apiFetch<{ items: ServerBookingRow[] }>(`/api/v1/classes/${id}/bookings`),
      ]);
      setCls(c.data);
      setEtag(c.etag);
      setBookings(b.data.items);
    } catch {
      // ignore
    }
  }, [apiFetch, id]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    Promise.all([
      apiFetch<ServerClassDetail>(`/api/v1/classes/${id}`),
      apiFetch<{ items: ServerBookingRow[] }>(`/api/v1/classes/${id}/bookings`),
    ])
      .then(([c, b]) => {
        if (!active) return;
        setCls(c.data);
        setEtag(c.etag);
        setBookings(b.data.items);
        setLoadError(null);
      })
      .catch((err) => {
        if (active) {
          setLoadError(err instanceof ApiProblemError ? err.message : "Failed to load class details.");
        }
      });
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, id]);

  if (!cls) {
    return (
      <div className="space-y-4">
        <PageHeader title="Class details" backHref="/classes" backLabel="Classes" />
        {loadError ? (
          <Notice tone="error">{loadError}</Notice>
        ) : (
          <SkeletonLines label="Loading class details" />
        )}
      </div>
    );
  }

  const booked = bookings.filter((b) => b.status === "booked");
  const waitlisted = bookings
    .filter((b) => b.status === "waitlisted")
    .sort((a, b) => (a.waitlistSeq ?? 0) - (b.waitlistSeq ?? 0));
  const skipped = bookings.filter((b) => b.status === "skipped");

  const handleBook = async () => {
    if (!selectedMemberId) return;
    setError(null);
    try {
      const { data } = await apiFetch<{ status: string; waitlistPosition: number | null }>("/api/v1/bookings", {
        method: "POST",
        idempotencyKey: crypto.randomUUID(),
        body: { classId: cls.id, memberId: selectedMemberId },
      });
      setToast(`Booking status: ${data.status}${data.waitlistPosition ? ` (#${data.waitlistPosition})` : ""}`);
      await refresh();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Booking failed.");
    }
  };

  const handleCancelBooking = async (bookingId: string) => {
    setError(null);
    try {
      const { data } = await apiFetch<{ promotedBookingId: string | null }>(`/api/v1/bookings/${bookingId}/cancel`, {
        method: "POST",
      });
      setToast(
        data.promotedBookingId
          ? `Booking cancelled; waitlisted booking ${data.promotedBookingId} promoted.`
          : "Booking cancelled; FIFO waitlist evaluated.",
      );
      await refresh();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to cancel booking.");
    }
  };

  const handleCancelClass = async () => {
    setCancelConfirmOpen(false);
    setError(null);
    try {
      await apiFetch(`/api/v1/classes/${cls.id}/cancel`, { method: "POST" });
      setToast("Class and all linked bookings cancelled.");
      await refresh();
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to cancel class.");
    }
  };

  const handleUpdateDelivery = async (next: {
    deliveryMode: ClassDeliveryMode;
    meetingUrl: string | null;
    location: string | null;
  }): Promise<string | null> => {
    setError(null);
    try {
      await apiFetch(`/api/v1/classes/${cls.id}`, {
        method: "PATCH",
        ifMatch: etag ?? cls.version ?? 1,
        body: next,
      });
      setToast("Class format and meeting link updated.");
      await refresh();
      return null;
    } catch (err) {
      return err instanceof ApiProblemError ? err.message : "Failed to update class format.";
    }
  };

  const zone = branchTimeZone || "Asia/Kolkata";
  const formattedStart = new Date(cls.startsAt).toLocaleString("en-IN", {
    timeZone: zone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={cls.name}
        subtitle={`${formattedStart} · Capacity ${booked.length}/${cls.capacity}`}
        backHref="/classes"
        backLabel="Classes"
        status={
          <StatusBadge
            tone={cls.status === "cancelled" ? "danger" : "scheduled"}
            label={cls.status === "cancelled" ? "Cancelled" : "Scheduled"}
          />
        }
        actions={
          isDesk && cls.status === "scheduled" ? (
            <Button type="button" variant="danger" onClick={() => setCancelConfirmOpen(true)}>
              Cancel class
            </Button>
          ) : undefined
        }
      />

      <Notice tone="error">{error}</Notice>
      <Toast onClose={() => setToast(null)}>{toast}</Toast>

      <Card className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-text-secondary)]">
          <span>Seat occupancy</span>
          <span className="tabular-nums font-medium text-[var(--color-text-primary)]">{booked.length} / {cls.capacity}</span>
        </div>
        <CapacityBar booked={booked.length} capacity={cls.capacity} />
      </Card>

      <ClassDeliveryCard
        deliveryMode={cls.deliveryMode ?? "in_person"}
        meetingUrl={cls.meetingUrl ?? null}
        location={cls.location ?? null}
        scheduled={isDesk && cls.status === "scheduled"}
        onSave={isDesk ? handleUpdateDelivery : undefined}
      />

      {isDesk && cls.status === "scheduled" ? (
        <Card>
          <CardTitle>Book student (staff only)</CardTitle>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <MemberCombobox
              id="cls-book-member"
              label="Student to book"
              value={selectedMemberId}
              onChange={(nextId) => setSelectedMemberId(nextId)}
              placeholder="Search student by name, code, or phone…"
              className="min-w-0 flex-1"
            />
            <Button type="button" onClick={() => void handleBook()}>
              Book seat
            </Button>
          </div>
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="space-y-3">
          <CardTitle>Booked ({booked.length})</CardTitle>
          {booked.length === 0 ? (
            <EmptyState title="No seats booked yet" />
          ) : (
            <ul className="space-y-2 text-sm">
              {booked.map((b) => (
                <li key={b.id} className="flex items-center justify-between gap-2 border-b border-[var(--color-border)] pb-2 last:border-b-0">
                  <span className="flex min-w-0 items-center gap-2">
                    <Avatar name={b.memberName ?? b.memberId} />
                    <span className="truncate">{b.memberName ?? b.memberId}</span>
                  </span>
                  {isDesk ? (
                    <button
                      type="button"
                      aria-label={`Cancel booking for ${b.memberName ?? b.memberId}`}
                      onClick={() => setCancelBookingTarget({ id: b.id, label: b.memberName ?? b.memberId })}
                      className="text-xs font-medium text-[var(--color-danger-text)] hover:underline"
                    >
                      Remove
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="space-y-3">
          <CardTitle>FIFO Waitlist ({waitlisted.length})</CardTitle>
          {waitlisted.length === 0 ? (
            <EmptyState title="Waitlist is empty" />
          ) : (
            <ul className="space-y-2 text-sm">
              {waitlisted.map((b) => (
                <li key={b.id} className="flex items-center gap-2 border-b border-[var(--color-border)] pb-2 last:border-b-0">
                  <Avatar name={b.memberName ?? b.memberId} />
                  <span className="truncate">
                    #{b.waitlistSeq} · {b.memberName ?? b.memberId}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="space-y-3">
          <CardTitle>Skipped log ({skipped.length})</CardTitle>
          {skipped.length === 0 ? (
            <EmptyState title="No skipped bookings" />
          ) : (
            <ul className="space-y-2 text-xs">
              {skipped.map((b) => (
                <li key={b.id} className="rounded-xl bg-[var(--color-bg-subtle)] p-2.5">
                  <strong>{b.memberName ?? b.memberId}</strong>: {b.skipReason}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <ConfirmDialog
        open={cancelConfirmOpen}
        onOpenChange={setCancelConfirmOpen}
        title="Cancel class"
        description={`Cancel '${cls.name}' and all ${booked.length + waitlisted.length} active/waitlisted bookings?`}
        consequence="All booked and waitlisted seats will be marked cancelled."
        confirmLabel="Cancel class"
        onConfirm={() => void handleCancelClass()}
      />
      <ConfirmDialog
        open={Boolean(cancelBookingTarget)}
        onOpenChange={(open) => {
          if (!open) setCancelBookingTarget(null);
        }}
        title="Remove student from class?"
        description={cancelBookingTarget ? `Remove ${cancelBookingTarget.label} from ${cls.name}?` : ""}
        consequence="Their seat is freed and the next waitlisted student is promoted."
        confirmLabel="Remove booking"
        onConfirm={() => {
          if (!cancelBookingTarget) return;
          const bookingId = cancelBookingTarget.id;
          setCancelBookingTarget(null);
          void handleCancelBooking(bookingId);
        }}
      />
    </div>
  );
}

function DemoClassDetailView({ id }: { id: string }) {
  const { state, updateClassDelivery, bookClass, cancelBooking, cancelClass } = useDemoStore();
  const isDesk =
    state.activeRole === "owner" || state.activeRole === "manager" || state.activeRole === "reception";
  const [selectedMemberId, setSelectedMemberId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [cancelBookingTarget, setCancelBookingTarget] = useState<{ id: string; label: string } | null>(null);

  const cls = state.classes.find((c) => c.id === id);
  if (!cls) {
    return (
      <div>
        <PageHeader title="Class not found" backHref="/classes" backLabel="Classes" />
      </div>
    );
  }

  const trainer = state.trainers.find((t) => t.id === cls.trainerId);
  const classBookings = state.bookings.filter((b) => b.classId === cls.id);
  const booked = classBookings.filter((b) => b.status === "booked");
  const waitlisted = classBookings.filter((b) => b.status === "waitlisted").sort((a, b) => (a.waitlistSeq ?? 0) - (b.waitlistSeq ?? 0));
  const skipped = classBookings.filter((b) => b.status === "skipped");

  const zone = state.branch.timeZone || "Asia/Kolkata";
  const formattedStart = new Date(cls.startsAt).toLocaleString("en-IN", {
    timeZone: zone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={cls.name}
        subtitle={`Instructor: ${trainer?.name ?? "Unassigned"} · ${formattedStart} · Capacity ${booked.length}/${cls.capacity}`}
        backHref="/classes"
        backLabel="Classes"
        status={
          <StatusBadge
            tone={cls.status === "cancelled" ? "danger" : "scheduled"}
            label={cls.status === "cancelled" ? "Cancelled" : "Scheduled"}
          />
        }
        actions={
          isDesk && cls.status === "scheduled" ? (
            <Button type="button" variant="danger" onClick={() => setCancelConfirmOpen(true)}>
              Cancel class
            </Button>
          ) : undefined
        }
      />

      <Notice tone="error">{error}</Notice>
      <Toast onClose={() => setToast(null)}>{toast}</Toast>

      <Card className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-text-secondary)]">
          <span>Seat occupancy</span>
          <span className="tabular-nums font-medium text-[var(--color-text-primary)]">{booked.length} / {cls.capacity}</span>
        </div>
        <CapacityBar booked={booked.length} capacity={cls.capacity} />
      </Card>

      <ClassDeliveryCard
        deliveryMode={cls.deliveryMode ?? "in_person"}
        meetingUrl={cls.meetingUrl ?? null}
        location={cls.location ?? null}
        scheduled={isDesk && cls.status === "scheduled"}
        onSave={isDesk ? (next) => {
          const res = updateClassDelivery({
            classId: cls.id,
            deliveryMode: next.deliveryMode,
            meetingUrl: next.meetingUrl,
            location: next.location,
          });
          if (!res.ok) return res.error ?? "Failed to update class format.";
          setToast("Class format and meeting link updated.");
          return null;
        } : undefined}
      />

      {isDesk && cls.status === "scheduled" ? (
        <Card>
          <CardTitle>Book student (staff only)</CardTitle>
          <div className="mt-3 flex flex-wrap gap-2">
            <select
              aria-label="Student to book"
              value={selectedMemberId}
              onChange={(e) => setSelectedMemberId(e.target.value)}
              className="field min-w-0 flex-1"
            >
              <option value="">Select student...</option>
              {state.members.filter((m) => m.status !== "anonymized").map((m) => (
                <option key={m.id} value={m.id}>
                  {m.firstName} {m.lastName} ({m.memberCode})
                </option>
              ))}
            </select>
            <Button
              type="button"
              onClick={() => {
                if (!selectedMemberId) return;
                const res = bookClass(cls.id, selectedMemberId);
                if (res.ok && res.data) {
                  setError(null);
                  setToast(`Booking status: ${res.data.status}${res.data.waitlistSeq ? ` (#${res.data.waitlistSeq})` : ""}`);
                } else {
                  setError(res.error ?? "Booking failed.");
                }
              }}
            >
              Book seat
            </Button>
          </div>
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="space-y-3">
          <CardTitle>Booked ({booked.length})</CardTitle>
          {booked.length === 0 ? (
            <EmptyState title="No seats booked yet" />
          ) : (
            <ul className="space-y-2 text-sm">
              {booked.map((b) => {
                const m = state.members.find((mem) => mem.id === b.memberId);
                const label = m ? `${m.firstName} ${m.lastName}` : b.memberId;
                return (
                  <li key={b.id} className="flex items-center justify-between gap-2 border-b border-[var(--color-border)] pb-2 last:border-b-0">
                    <span className="flex min-w-0 items-center gap-2">
                      <Avatar name={label} />
                      <span className="truncate">{label}</span>
                    </span>
                    {isDesk ? (
                      <button
                        type="button"
                        aria-label={`Cancel booking for ${label}`}
                        onClick={() => setCancelBookingTarget({ id: b.id, label })}
                        className="text-xs font-medium text-[var(--color-danger-text)] hover:underline"
                      >
                        Remove
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card className="space-y-3">
          <CardTitle>FIFO Waitlist ({waitlisted.length})</CardTitle>
          {waitlisted.length === 0 ? (
            <EmptyState title="Waitlist is empty" />
          ) : (
            <ul className="space-y-2 text-sm">
              {waitlisted.map((b) => {
                const m = state.members.find((mem) => mem.id === b.memberId);
                const label = m ? `${m.firstName} ${m.lastName}` : b.memberId;
                return (
                  <li key={b.id} className="flex items-center gap-2 border-b border-[var(--color-border)] pb-2 last:border-b-0">
                    <Avatar name={label} />
                    <span className="truncate">
                      #{b.waitlistSeq} · {label}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card className="space-y-3">
          <CardTitle>Skipped log ({skipped.length})</CardTitle>
          {skipped.length === 0 ? (
            <EmptyState title="No skipped bookings" />
          ) : (
            <ul className="space-y-2 text-xs">
              {skipped.map((b) => {
                const m = state.members.find((mem) => mem.id === b.memberId);
                return (
                  <li key={b.id} className="rounded-xl bg-[var(--color-bg-subtle)] p-2.5">
                    <strong>{m ? `${m.firstName} ${m.lastName}` : b.memberId}</strong>: {b.skipReason}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      <ConfirmDialog
        open={cancelConfirmOpen}
        onOpenChange={setCancelConfirmOpen}
        title="Cancel class"
        description={`Cancel '${cls.name}' and all ${booked.length + waitlisted.length} active/waitlisted bookings?`}
        consequence="All booked and waitlisted seats will be marked cancelled."
        confirmLabel="Cancel class"
        onConfirm={() => {
          cancelClass(cls.id);
          setCancelConfirmOpen(false);
          setToast("Class and all linked bookings cancelled.");
        }}
      />
      <ConfirmDialog
        open={Boolean(cancelBookingTarget)}
        onOpenChange={(open) => {
          if (!open) setCancelBookingTarget(null);
        }}
        title="Remove student from class?"
        description={cancelBookingTarget ? `Remove ${cancelBookingTarget.label} from ${cls.name}?` : ""}
        consequence="Their seat is freed and the next waitlisted student is promoted."
        confirmLabel="Remove booking"
        onConfirm={() => {
          if (!cancelBookingTarget) return;
          cancelBooking(cancelBookingTarget.id);
          setCancelBookingTarget(null);
          setToast("Booking cancelled; FIFO waitlist evaluated.");
        }}
      />
    </div>
  );
}

export default function ClassDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return isDemoMode() ? <DemoClassDetailView id={id} /> : <ServerClassDetailView id={id} />;
}
