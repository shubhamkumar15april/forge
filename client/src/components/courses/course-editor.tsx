"use client";

import { PickOrType } from "@/components/ui/pick-or-type";
import { WholeNumberInput } from "@/components/ui/whole-number-input";
import React, { useState } from "react";
import { BackgroundField, Field, type FieldContext, hintClass, inputClass, PictureField } from "@/components/student-app/fields";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import type { AdminCourse, AdminLesson, CourseInput, CoursesApi, LessonInput } from "@/lib/courses/admin-api";
import type { UploadedVideo } from "@/lib/courses/upload";
import { LessonVideoField } from "./lesson-video";

/** "1499.50" as paise, or null when it is not an amount. */
export function toMinor(text: string): number | null {
  const clean = text.trim().replace(/,/g, "");
  return /^\d{1,8}(\.\d{1,2})?$/.test(clean) ? Math.round(Number(clean) * 100) : null;
}
export const fromMinor = (minor: number) => (minor % 100 ? (minor / 100).toFixed(2) : String(minor / 100));

export function CourseForm({ course, currency, busy, context, onSave, onCancel }: {
  course: AdminCourse | null; currency: string; busy: boolean; context: FieldContext; onSave: (input: Partial<CourseInput>) => void; onCancel?: () => void;
}) {
  const [title, setTitle] = useState(course?.title ?? "");
  const [summary, setSummary] = useState(course?.summary ?? "");
  const [imageRef, setImageRef] = useState(course?.imageRef ?? null);
  const [background, setBackground] = useState(course?.background ?? "brand");
  const [price, setPrice] = useState(course ? fromMinor(course.priceMinor) : "");
  const [days, setDays] = useState(course?.accessDays ? String(course.accessDays) : "");
  const priceMinor = toMinor(price);
  const wrong = priceMinor === null || (priceMinor > 0 && priceMinor < 100);
  return (
    <Card className="space-y-4">
      <CardTitle>{course ? "Course details" : "New course"}</CardTitle>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => {
        e.preventDefault();
        if (wrong) { context.onError("Enter the price as an amount, such as 1499, or 0 for a free course."); return; }
        onSave({ title: title.trim(), summary: summary.trim() || null, imageRef, background, priceMinor, accessDays: days ? Number(days) : null });
      }}>
        <Field id="course-title" label="Course name" wide><input id="course-title" required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} /></Field>
        <Field id="course-summary" label="What students learn (optional)" wide>
          <textarea id="course-summary" rows={4} maxLength={4000} value={summary} onChange={(e) => setSummary(e.target.value)} className={`${inputClass} py-2`} />
        </Field>
        <Field id="course-price" label={`Price (${currency})`} hint="0 makes the course free."><input id="course-price" required inputMode="decimal" value={price} aria-invalid={price !== "" && wrong} onChange={(e) => setPrice(e.target.value)} className={inputClass} /></Field>
        <Field id="course-days" label="Days to watch (optional)" hint="Counted from the day of buying. Empty means no end."><WholeNumberInput id="course-days" value={days} onValueChange={setDays} unit="days" className={inputClass} /></Field>
        <PictureField id="course-picture" value={imageRef} onChange={setImageRef} context={context} />
        <BackgroundField id="course-background" value={background} onChange={setBackground} />
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit" loading={busy}>{course ? "Save details" : "Save and add lessons"}</Button>
          {onCancel ? <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button> : null}
        </div>
      </form>
    </Card>
  );
}

export function LessonForm({ api, lesson, sections, uploadsReady, busy, onSave, onCancel }: {
  api: CoursesApi; lesson: AdminLesson | null; sections: string[]; uploadsReady: boolean; busy: boolean; onSave: (input: LessonInput) => void; onCancel: () => void;
}) {
  const [title, setTitle] = useState(lesson?.title ?? "");
  // The next lesson usually belongs to the same chapter as the last one.
  const [section, setSection] = useState(lesson ? lesson.section ?? "" : sections.at(-1) ?? "");
  const [notes, setNotes] = useState(lesson?.notes ?? "");
  const [preview, setPreview] = useState(lesson?.preview ?? false);
  const [video, setVideo] = useState<(UploadedVideo & { hd: boolean }) | null>(null);
  const [uploading, setUploading] = useState(false);
  const videoId = video?.videoId ?? lesson?.videoId ?? null;
  return (
    <Card className="space-y-4">
      <CardTitle>{lesson ? "Edit lesson" : "Add a lesson"}</CardTitle>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => {
        e.preventDefault();
        onSave({ title: title.trim(), section: section.trim() || null, notes: notes.trim() || null, preview, videoId });
      }}>
        <LessonVideoField api={api} ready={uploadsReady} current={video ?? lesson} onBusy={setUploading} onDone={setVideo} onName={(name) => setTitle((now) => now || name.slice(0, 120))} />
        <Field id="lesson-title" label="Lesson name"><input id="lesson-title" required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} /></Field>
        <Field id="lesson-section" label="Chapter (optional)">
          <PickOrType id="lesson-section" value={section} onChange={setSection} options={sections} emptyLabel="No chapter" newLabel="+ New chapter"
            newFieldLabel="New chapter name" maxLength={80} placeholder="Week 1: Footwork" className={inputClass} />
        </Field>
        <Field id="lesson-notes" label="Notes under the video (optional)" wide>
          <textarea id="lesson-notes" rows={3} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} className={`${inputClass} py-2`} />
        </Field>
        <label className="flex min-h-11 items-center gap-3 text-sm sm:col-span-2">
          <input type="checkbox" className="size-5" checked={preview} onChange={(e) => setPreview(e.target.checked)} />
          <span><span className="block font-semibold">Free preview</span><span className={hintClass}>Every student can watch this lesson before buying.</span></span>
        </label>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit" loading={busy} disabled={uploading}>Save lesson</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
          <span className={hintClass}>{uploading ? "You can save once the video has arrived." : videoId ? "" : "Students see the lesson once it has a video."}</span>
        </div>
      </form>
    </Card>
  );
}
