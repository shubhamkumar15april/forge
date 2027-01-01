"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { APP_SCREENS } from "@/lib/student-app/config";
import { fromField, toField } from "@/lib/student-app/time";
import { type AdminBanner, type AdminEvent, type BannerInput, type EventInput } from "@/lib/student-app/admin-api";
import { AnimationField, AudienceField, BackgroundField, Field, inputClass, PictureField, type FieldContext } from "./fields";

interface EditorProps<T> { value: T; editing: boolean; busy: boolean; onChange: (value: T) => void; onSave: (value: T) => void; onCancel: () => void; context: FieldContext }

/** Publish and draft buttons share one form, so both run the browser's required-field checks. */
export function EditorButtons({ published, editing, busy, onCancel }: { published: boolean; editing: boolean; busy: boolean; onCancel: () => void }) {
  return (
    <div className="flex flex-wrap gap-2 sm:col-span-2">
      <Button type="submit" value="published" loading={busy}>{editing && published ? "Save changes" : "Publish"}</Button>
      <Button type="submit" value="draft" variant="secondary" disabled={busy}>{editing && published ? "Unpublish" : "Save as draft"}</Button>
      <Button type="button" variant="ghost" allowOffline onClick={onCancel}>Close</Button>
    </div>
  );
}
export const chosenStatus = (e: React.FormEvent) => ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === "draft" ? "draft" as const : "published" as const;

export function BannerEditor({ value, editing, busy, onChange, onSave, onCancel, context, events }: EditorProps<BannerInput> & { events: AdminEvent[] }) {
  const set = (patch: Partial<BannerInput>) => onChange({ ...value, ...patch });
  const target = value.buttonTarget;
  const posterOnly = Boolean(value.pictureOnly && value.imageRef);
  const [linking, setLinking] = useState(Boolean(target && !/^(screen|event):/.test(target)));
  return (
    <Card className="space-y-4">
      <CardTitle>{editing ? "Edit banner" : "New banner"}</CardTitle>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); onSave({ ...value, pictureOnly: posterOnly, status: chosenStatus(e) }); }}>
        <Field id="banner-title" label="Title" wide><input id="banner-title" required maxLength={80} value={value.title} onChange={(e) => set({ title: e.target.value })} className={inputClass} /></Field>
        <Field id="banner-body" label="Text (optional)" wide><textarea id="banner-body" rows={2} maxLength={240} value={value.body ?? ""} onChange={(e) => set({ body: e.target.value || null })} className={`${inputClass} py-2`} /></Field>
        <PictureField id="banner-picture" value={value.imageRef} onChange={(imageRef) => set({ imageRef })} context={context} />
        {value.imageRef ? (
          <label className="flex min-h-11 items-start gap-3 text-sm font-semibold sm:col-span-2">
            <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={value.pictureOnly ?? false} onChange={(e) => set({ pictureOnly: e.target.checked })} />
            <span>Show only the picture<span className="block text-xs font-normal text-[var(--color-text-secondary)]">For posters that already have their own words. A picture twice as wide as it is tall fills the banner.</span></span>
          </label>
        ) : null}
        <BackgroundField id="banner-background" value={value.background} onChange={(background) => set({ background })} />
        <AnimationField id="banner-animation" label="Animation" value={value.animationRef} onChange={(animationRef) => set({ animationRef })} context={context} />
        <Field id="banner-target" label={posterOnly ? "Tapping it opens" : "Button opens"}>
          <select id="banner-target" className={inputClass} value={linking ? "link" : target ?? ""}
            onChange={(e) => {
              const next = e.target.value;
              setLinking(next === "link");
              set(next === "" ? { buttonTarget: null, buttonLabel: null } : { buttonTarget: next === "link" ? "" : next, buttonLabel: value.buttonLabel ?? "Open" });
            }}>
            <option value="">{posterOnly ? "Nothing" : "No button"}</option>
            <optgroup label="App screen">{APP_SCREENS.filter((s) => s.key !== "home").map((s) => <option key={s.key} value={`screen:${s.key}`}>{s.label}</option>)}</optgroup>
            {events.length ? <optgroup label="Event">{events.map((e) => <option key={e.id} value={`event:${e.id}`}>{e.title}</option>)}</optgroup> : null}
            <option value="link">A link</option>
          </select>
        </Field>
        {target !== null && !posterOnly ? <Field id="banner-label" label="Button text"><input id="banner-label" required maxLength={24} value={value.buttonLabel ?? ""} onChange={(e) => set({ buttonLabel: e.target.value })} className={inputClass} /></Field> : null}
        {linking ? <Field id="banner-link" label="Link" wide><input id="banner-link" required placeholder="https://" value={target ?? ""} onChange={(e) => set({ buttonTarget: e.target.value.trim() })} className={inputClass} /></Field> : null}
        <AudienceField id="banner-audience" audience={value.audience} audienceId={value.audienceId} onChange={set} context={context} />
        <Field id="banner-start" label="Show from"><input id="banner-start" type="datetime-local" required value={toField(value.startsAt, context.zone)} onChange={(e) => { if (e.target.value) set({ startsAt: fromField(e.target.value, context.zone) }); }} className={inputClass} /></Field>
        <Field id="banner-end" label="Show until (optional)"><input id="banner-end" type="datetime-local" value={toField(value.endsAt, context.zone)} onChange={(e) => set({ endsAt: e.target.value ? fromField(e.target.value, context.zone) : null })} className={inputClass} /></Field>
        <EditorButtons published={value.status === "published"} editing={editing} busy={busy} onCancel={onCancel} />
      </form>
    </Card>
  );
}

export function EventEditor({ value, editing, busy, onChange, onSave, onCancel, context }: EditorProps<EventInput>) {
  const set = (patch: Partial<EventInput>) => onChange({ ...value, ...patch });
  return (
    <Card className="space-y-4">
      <CardTitle>{editing ? "Edit event" : "New event"}</CardTitle>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); onSave({ ...value, status: chosenStatus(e) }); }}>
        <Field id="event-title" label="Title" wide><input id="event-title" required maxLength={120} value={value.title} onChange={(e) => set({ title: e.target.value })} className={inputClass} /></Field>
        <Field id="event-start" label="Starts"><input id="event-start" type="datetime-local" required value={toField(value.startsAt, context.zone)}
          onChange={(e) => {
            if (!e.target.value) return;
            const startsAt = fromField(e.target.value, context.zone);
            // Keep the length of the event when its start moves.
            const length = Math.max(3_600_000, Date.parse(value.endsAt) - Date.parse(value.startsAt));
            set({ startsAt, endsAt: new Date(Date.parse(startsAt) + length).toISOString() });
          }} className={inputClass} /></Field>
        <Field id="event-end" label="Ends"><input id="event-end" type="datetime-local" required value={toField(value.endsAt, context.zone)} onChange={(e) => { if (e.target.value) set({ endsAt: fromField(e.target.value, context.zone) }); }} className={inputClass} /></Field>
        <Field id="event-venue" label="Venue (optional)" wide><input id="event-venue" maxLength={160} value={value.venue ?? ""} onChange={(e) => set({ venue: e.target.value || null })} className={inputClass} /></Field>
        <Field id="event-description" label="Details (optional)" wide><textarea id="event-description" rows={4} maxLength={2000} value={value.description ?? ""} onChange={(e) => set({ description: e.target.value || null })} className={`${inputClass} py-2`} /></Field>
        <PictureField id="event-picture" value={value.imageRef} onChange={(imageRef) => set({ imageRef })} context={context} />
        <BackgroundField id="event-background" value={value.background} onChange={(background) => set({ background })} />
        <AnimationField id="event-animation" label="Animation" value={value.animationRef} onChange={(animationRef) => set({ animationRef })} context={context} />
        <AudienceField id="event-audience" audience={value.audience} audienceId={value.audienceId} onChange={set} context={context} />
        <label className="flex min-h-11 items-center gap-3 self-end text-sm font-semibold">
          <input type="checkbox" className="size-5" checked={value.repliesOpen} onChange={(e) => set({ repliesOpen: e.target.checked })} />Ask students “Are you coming?”
        </label>
        <EditorButtons published={value.status === "published"} editing={editing} busy={busy} onCancel={onCancel} />
      </form>
    </Card>
  );
}

/** 6 pm or later at the branch, a week from now: a sensible first guess for a show. */
const nextWeekAt = (time: string, zone: string) => fromField(`${toField(new Date(Date.now() + 7 * 86_400_000).toISOString(), zone).slice(0, 10)}T${time}`, zone);
export const emptyBanner = (sortOrder: number): BannerInput => ({
  title: "", body: null, imageRef: null, background: "brand", animationRef: null, buttonLabel: null, buttonTarget: null, audience: "all",
  audienceId: null, startsAt: new Date(Math.floor(Date.now() / 60_000) * 60_000).toISOString(), endsAt: null, sortOrder, status: "draft", pictureOnly: false,
});
export const emptyEvent = (zone: string): EventInput => ({
  title: "", description: null, venue: null, imageRef: null, background: "brand", animationRef: null, audience: "all", audienceId: null,
  startsAt: nextWeekAt("18:00", zone), endsAt: nextWeekAt("20:00", zone), repliesOpen: true, status: "draft",
});
export const bannerInput = (b: AdminBanner): BannerInput => ({
  title: b.title, body: b.body, imageRef: b.imageRef, background: b.background, animationRef: b.animationRef, buttonLabel: b.buttonLabel,
  buttonTarget: b.buttonTarget, audience: b.audience, audienceId: b.audienceId, startsAt: b.startsAt, endsAt: b.endsAt, sortOrder: b.sortOrder, status: b.status,
  pictureOnly: b.pictureOnly ?? false,
});
export const eventInput = (e: AdminEvent): EventInput => ({
  title: e.title, description: e.description, venue: e.venue, imageRef: e.imageRef, background: e.background, animationRef: e.animationRef,
  audience: e.audience, audienceId: e.audienceId, startsAt: e.startsAt, endsAt: e.endsAt, repliesOpen: e.repliesOpen, status: e.status,
});
