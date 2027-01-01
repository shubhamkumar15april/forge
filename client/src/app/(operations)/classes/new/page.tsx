"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { FORM_WIDE, FormSection } from "@/components/ui/form-section";
import { Notice } from "@/components/ui/notice";
import { RequiredMark } from "@/components/ui/required-mark";
import { WholeNumberInput } from "@/components/ui/whole-number-input";
import { useDemoStore } from "@/demo/demo-store";
import { isDemoMode } from "@/lib/data/mode";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import {
  CLASS_DELIVERY_OPTIONS,
  allowsStudioLocation,
  requiresMeetingUrl,
  type ClassDeliveryMode,
} from "@/lib/class-delivery";

interface ServerTrainerOpt {
  id: string;
  name: string;
  status: string;
}

export default function NewClassPage() {
  const router = useRouter();
  const demo = isDemoMode();
  const { state, createClass } = useDemoStore();
  const { authenticated, apiFetch } = useSession();

  const [serverTrainers, setServerTrainers] = useState<ServerTrainerOpt[]>([]);
  const [name, setName] = useState("");
  const [trainerId, setTrainerId] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [startTime, setStartTime] = useState("07:00");
  const [endTime, setEndTime] = useState("08:00");
  const [capacity, setCapacity] = useState(12);
  const [deliveryMode, setDeliveryMode] = useState<ClassDeliveryMode>("in_person");
  const [meetingUrl, setMeetingUrl] = useState("");
  const [location, setLocation] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (demo || !authenticated) return;
    let active = true;
    void apiFetch<{ items: ServerTrainerOpt[] }>("/api/v1/trainers")
      .then(({ data }) => {
        if (active) setServerTrainers(data.items.filter((t) => t.status === "active"));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [apiFetch, authenticated, demo]);

  const trainers = demo ? state.trainers : serverTrainers;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (demo) {
      const res = createClass({
        name,
        trainerId: trainerId || null,
        startsAt: `${date}T${startTime}:00Z`,
        endsAt: `${date}T${endTime}:00Z`,
        capacity,
        deliveryMode,
        meetingUrl: requiresMeetingUrl(deliveryMode) ? meetingUrl.trim() || null : null,
        location: allowsStudioLocation(deliveryMode) ? location.trim() || null : null,
      });
      if (!res.ok || !res.data) {
        setError(res.error ?? "Failed to create class.");
        return;
      }
      router.push(`/classes/${res.data.id}`);
      return;
    }

    setSubmitting(true);
    try {
      const { data } = await apiFetch<{ id: string }>("/api/v1/classes", {
        method: "POST",
        body: {
          name: name.trim(),
          trainerId: trainerId || null,
          startsAt: `${date}T${startTime}:00Z`,
          endsAt: `${date}T${endTime}:00Z`,
          capacity,
          deliveryMode,
          meetingUrl: requiresMeetingUrl(deliveryMode) ? meetingUrl.trim() || null : null,
          location: allowsStudioLocation(deliveryMode) ? location.trim() || null : null,
        },
      });
      router.push(`/classes/${data.id}`);
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to create class.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Create class" subtitle="Schedule studio, hybrid, or online sessions" backHref="/classes" backLabel="Classes" />
      <div className="grid gap-5 xl:grid-cols-12">
        <Card className="@container xl:col-span-8">
          <form onSubmit={handleSubmit} onChange={() => setDirty(true)} className="space-y-6">
            <FormSection title="Class details" hint="Name, instructor, and maximum seats.">
              <div className={FORM_WIDE}>
                <label htmlFor="cls-name" className="mb-1 block text-xs font-medium">
                  Class name <RequiredMark />
                </label>
                <input
                  id="cls-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="field"
                />
              </div>

              <div>
                <label htmlFor="cls-trainer" className="mb-1 block text-xs font-medium">
                  Instructor (optional)
                </label>
                <select
                  id="cls-trainer"
                  value={trainerId}
                  onChange={(e) => setTrainerId(e.target.value)}
                  className="field"
                >
                  <option value="">No instructor</option>
                  {trainers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="cls-cap" className="mb-1 block text-xs font-medium">
                  Capacity <RequiredMark />
                </label>
                <WholeNumberInput
                  id="cls-cap"
                  required
                  value={String(capacity)}
                  onValueChange={(v) => setCapacity(v === "" ? 1 : Math.max(1, Number(v)))}
                  unit="seats"
                  className="field"
                />
              </div>
            </FormSection>

            <FormSection title="Schedule" hint="Date and time window for the session.">
              <div className="grid gap-4 @lg:col-span-2 @lg:grid-cols-3 @7xl:col-span-4">
                <div>
                  <label htmlFor="cls-date" className="mb-1 block text-xs font-medium">
                    Date <RequiredMark />
                  </label>
                  <input
                    id="cls-date"
                    type="date"
                    required
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="field"
                  />
                </div>
                <div>
                  <label htmlFor="cls-start" className="mb-1 block text-xs font-medium">
                    Start <RequiredMark />
                  </label>
                  <input
                    id="cls-start"
                    type="time"
                    required
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="field"
                  />
                </div>
                <div>
                  <label htmlFor="cls-end" className="mb-1 block text-xs font-medium">
                    End <RequiredMark />
                  </label>
                  <input
                    id="cls-end"
                    type="time"
                    required
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="field"
                  />
                </div>
              </div>
            </FormSection>

            <FormSection title="Format & location" hint="In-person studio, online link, or hybrid.">
              <div className={FORM_WIDE}>
                <label htmlFor="cls-delivery" className="mb-1 block text-xs font-medium">
                  Class format
                </label>
                <select
                  id="cls-delivery"
                  value={deliveryMode}
                  onChange={(e) => setDeliveryMode(e.target.value as ClassDeliveryMode)}
                  className="field"
                >
                  {CLASS_DELIVERY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
                  {CLASS_DELIVERY_OPTIONS.find((opt) => opt.value === deliveryMode)?.hint}
                </p>
              </div>

              {allowsStudioLocation(deliveryMode) ? (
                <div className={FORM_WIDE}>
                  <label htmlFor="cls-location" className="mb-1 block text-xs font-medium">
                    Studio / room {deliveryMode === "hybrid" ? "(optional for in-person attendees)" : "(optional)"}
                  </label>
                  <input
                    id="cls-location"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="e.g. Studio A or Main Hall"
                    className="field"
                  />
                </div>
              ) : null}

              {requiresMeetingUrl(deliveryMode) ? (
                <div className={FORM_WIDE}>
                  <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="cls-meeting-url" className="block text-xs font-medium">
                      Meeting link <RequiredMark />
                    </label>
                    <div className="flex items-center gap-3 text-xs">
                      {deliveryMode === "google_meet" || deliveryMode === "hybrid" ? (
                        <a
                          href="https://meet.google.com/new"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[var(--color-accent-text)] hover:underline"
                        >
                          Create Google Meet link
                        </a>
                      ) : null}
                      {deliveryMode === "zoom" || deliveryMode === "hybrid" ? (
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
                    id="cls-meeting-url"
                    type="url"
                    required
                    value={meetingUrl}
                    onChange={(e) => setMeetingUrl(e.target.value)}
                    placeholder={
                      deliveryMode === "zoom"
                        ? "https://zoom.us/j/1234567890"
                        : "https://meet.google.com/abc-defg-hij"
                    }
                    className="field"
                  />
                </div>
              ) : null}
            </FormSection>

            <Notice tone="error">{error}</Notice>

            {dirty ? (
              <div
                role="region"
                aria-label="Unsaved changes bar"
                className="no-print sticky bottom-2 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 py-2.5 shadow-lg max-lg:bottom-20"
              >
                <span className="text-xs font-medium text-[var(--color-text-secondary)]">Unsaved class changes</span>
                <div className="flex items-center gap-2">
                  <Button type="button" size="sm" variant="secondary" onClick={() => router.push("/classes")}>
                    Discard
                  </Button>
                  <Button type="submit" size="sm" loading={submitting}>
                    Save class
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="secondary" onClick={() => router.push("/classes")}>
                  Cancel
                </Button>
                <Button type="submit" loading={submitting}>
                  Save class
                </Button>
              </div>
            )}
          </form>
        </Card>

      <div className="space-y-4 xl:col-span-4">
        <Card className="space-y-2.5 text-xs text-[var(--color-text-secondary)]">
          <CardTitle className="text-sm">Class Scheduling Rules</CardTitle>
          <ul className="list-disc space-y-1.5 pl-4">
            <li>Instructors cannot be double-booked on overlapping time slots.</li>
            <li>Students booking past capacity automatically enter an ordered waitlist.</li>
            <li>Online and Hybrid classes require a valid Google Meet or Zoom URL.</li>
          </ul>
        </Card>
      </div>
    </div>
    </div>
  );
}
