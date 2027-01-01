"use client";

import React, { useCallback, useEffect, useState } from "react";
import { GraduationCap, Pencil, Play, Plus, Trash2 } from "lucide-react";
import { Coupons } from "@/components/courses/coupons";
import { CourseForm, LessonForm } from "@/components/courses/course-editor";
import { CourseStudents } from "@/components/courses/course-students";
import { LessonPlayer } from "@/components/courses/lesson-video";
import { PageHeader } from "@/components/layout/page-header";
import type { FieldContext } from "@/components/student-app/fields";
import { moved, MoveButtons } from "@/components/student-app/home-designer";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState, NoMatches } from "@/components/ui/empty-state";
import { FilterBar, SearchField } from "@/components/ui/filter-bar";
import { ListFooter } from "@/components/ui/list-footer";
import { Notice } from "@/components/ui/notice";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SkeletonRows } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { Toast } from "@/components/ui/toast";
import { useDemoStore } from "@/demo/demo-store";
import { can } from "@/lib/access/permissions";
import { useSession } from "@/lib/auth/session-context";
import { useCoursesApi, type AdminCourse, type AdminLesson } from "@/lib/courses/admin-api";
import { lengthText } from "@/lib/courses/shared";
import { formatMoneyMinor } from "@/lib/format";
import { fileSize } from "@/lib/media/plan";

type Open = AdminCourse & { lessons: AdminLesson[] };
const TABS = [{ key: "lessons", label: "Lessons" }, { key: "details", label: "Details and price" }, { key: "students", label: "Students" }] as const;
type Tab = (typeof TABS)[number]["key"];
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const priceText = (course: AdminCourse) => (course.priceMinor ? formatMoneyMinor(course.priceMinor, course.currency) : "Free");
function StateBadge({ course }: { course: AdminCourse }) {
  return course.status === "published" ? <StatusBadge tone="active" label="On sale" /> : <StatusBadge tone="neutral" label="Hidden" />;
}

export default function CoursesPage() {
  const api = useCoursesApi();
  const { user, authenticated, branchTimeZone, branchCurrency } = useSession();
  const { state: demoState } = useDemoStore();
  const allowed = can(api.demo ? { role: demoState.activeRole } : user, "courses.manage");
  const zone = (api.demo ? demoState.branch.timeZone : branchTimeZone) || "Asia/Kolkata";
  const currency = (api.demo ? demoState.branch.currency : branchCurrency) || "INR";

  const [part, setPart] = useState<"courses" | "coupons">("courses");
  const [searchQuery, setSearchQuery] = useState("");
  const [courses, setCourses] = useState<AdminCourse[] | null>(null);
  const [uploadsReady, setUploadsReady] = useState(false);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<Open | null>(null);
  const [tab, setTab] = useState<Tab>("lessons");
  const [lessonDraft, setLessonDraft] = useState<{ existing: AdminLesson | null } | null>(null);
  const [watching, setWatching] = useState<string | null>(null);
  const [removal, setRemoval] = useState<{ kind: "course"; item: AdminCourse } | { kind: "lesson"; item: AdminLesson } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const list = await api.list();
    setCourses(list.items);
    setUploadsReady(list.uploadsReady);
  }, [api]);
  const show = useCallback(async (id: string) => setOpen(await api.get(id)), [api]);
  const refresh = async () => { await Promise.all([reload(), open ? show(open.id) : null]); };

  useEffect(() => {
    if (!allowed || (!api.demo && !authenticated)) return;
    let active = true;
    void api.list().then(
      (list) => { if (active) { setCourses(list.items); setUploadsReady(list.uploadsReady); } },
      (problem: unknown) => { if (active) setError(problem instanceof Error ? problem.message : "Could not load the courses."); },
    );
    return () => { active = false; };
  }, [allowed, api, authenticated]);

  const run = async (task: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      setNotice(await task());
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };
  const context: FieldContext = { zone, uploadsReady, upload: api.upload, onError: setError, batches: [], styles: [] };

  if (!allowed) {
    return (
      <div className="space-y-6">
        <PageHeader title="Courses" />
        <Card><p className="text-sm text-[var(--color-text-secondary)]">Ask a Super admin for access to manage courses.</p></Card>
      </div>
    );
  }

  const messages = (
    <>
      <Notice tone="error">{error}</Notice>
      <Toast onClose={() => setNotice(null)}>{notice}</Toast>
    </>
  );
  const confirm = (
    <ConfirmDialog open={Boolean(removal)} onOpenChange={(next) => { if (!next) setRemoval(null); }} title={removal?.kind === "course" ? "Delete course" : "Delete lesson"} description={removal?.item.title ?? ""} confirmLabel="Delete"
      consequence={removal?.kind === "course" ? "The course, its lessons and their videos are deleted for good." : "The lesson and its video are deleted for good, also for students who have the course."}
      onConfirm={() => run(async () => {
        const { kind, item } = removal!;
        if (kind === "course") { setRemoval(null); await api.remove(item.id); setOpen(null); await reload(); }
        else { await api.removeLesson(item.id); setRemoval(null); setWatching(null); await refresh(); }
        return `“${item.title}” deleted.`;
      })} />
  );

  if (open) {
    const published = open.status === "published";
    const sections = [...new Set(open.lessons.map((l) => l.section).filter((s): s is string => Boolean(s)))];
    const close = () => { setOpen(null); setLessonDraft(null); setWatching(null); setNotice(null); setError(null); setTab("lessons"); };
    return (
      <div className="space-y-6">
        <PageHeader title={open.title} subtitle={`${priceText(open)} · ${plural(open.lessonCount, "lesson")}${open.seconds ? ` · ${lengthText(open.seconds)}` : ""} · ${plural(open.studentCount, "student")}`} onBack={close} backHref="/courses" backLabel="All courses"
          actions={(
            <>
              <StateBadge course={open} />
              <Button type="button" variant={published ? "secondary" : "primary"} loading={busy} disabled={Boolean(lessonDraft)} onClick={() => void run(async () => {
                await api.save({ status: published ? "draft" : "published" }, open);
                await refresh();
                return published ? "Hidden. Nobody new can buy it. Students who have it can still watch." : "Published. Students see it the next time their app updates.";
              })}>{published ? "Hide" : "Publish"}</Button>
              <Button type="button" variant="ghost" aria-label="Delete course" disabled={busy || Boolean(lessonDraft)} onClick={() => setRemoval({ kind: "course", item: open })}><Trash2 className="size-4" aria-hidden="true" /></Button>
            </>
          )} />
        {messages}
        <SegmentedControl
          label="Part of the course"
          value={tab}
          onChange={(next) => { if (!lessonDraft || tab === next) setTab(next); }}
          options={TABS.map((t) => ({ value: t.key, label: t.label }))}
        />

        {tab === "details" ? (
          <CourseForm key={open.version} course={open} currency={open.currency} busy={busy} context={context} onSave={(input) => void run(async () => { await api.save(input, open); await refresh(); return "Details saved."; })} />
        ) : tab === "students" ? <CourseStudents api={api} course={open} zone={zone} busy={busy} run={run} onError={setError} onChange={refresh} /> : lessonDraft ? (
          <LessonForm key={lessonDraft.existing?.id ?? "new"} api={api} lesson={lessonDraft.existing} sections={sections} uploadsReady={uploadsReady} busy={busy} onCancel={() => setLessonDraft(null)}
            onSave={(input) => void run(async () => {
              await api.saveLesson(open.id, input, lessonDraft.existing ?? undefined);
              setLessonDraft(null);
              await refresh();
              return input.videoId ? "Lesson saved." : "Lesson saved. Students see it once it has a video.";
            })} />
        ) : (
          <Card className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <CardTitle>Lessons</CardTitle>
              <Button type="button" onClick={() => { setWatching(null); setLessonDraft({ existing: null }); }}><Plus className="size-4" aria-hidden="true" />Add a lesson</Button>
            </div>
            {!open.lessons.length ? (
              <EmptyState
                icon={GraduationCap}
                title="No lessons yet"
                description="Add the first lesson with its video. You can publish the course after that."
              />
            ) : (
              <ol className="divide-y divide-[var(--color-border)]">
                {open.lessons.map((lesson, index) => {
                  const facts = [lesson.section, lesson.seconds ? lengthText(lesson.seconds) : null, lesson.bytes ? fileSize(lesson.bytes) : null, lesson.videoId ? (lesson.hd ? "HD" : "Standard") : null].filter(Boolean).join(" · ");
                  return (
                    <li key={lesson.id} className="space-y-3 py-3">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                        <span className="w-6 text-right text-sm tabular-nums text-[var(--color-text-secondary)]">{index + 1}</span>
                        <div className="min-w-44 flex-1">
                          <p className="text-sm font-semibold">{lesson.title}</p>
                          <p className="text-xs text-[var(--color-text-secondary)]">{facts}</p>
                        </div>
                        {lesson.videoId ? null : <StatusBadge tone="warning" label="No video" />}
                        {lesson.preview ? <StatusBadge tone="scheduled" label="Free preview" /> : null}
                        <span className="flex items-center">
                          {lesson.videoId ? <Button type="button" size="sm" variant="ghost" aria-expanded={watching === lesson.id} aria-label={`Watch ${lesson.title}`} onClick={() => setWatching(watching === lesson.id ? null : lesson.id)}><Play className="size-4" aria-hidden="true" /></Button> : null}
                          <Button type="button" size="sm" variant="ghost" aria-label={`Edit ${lesson.title}`} disabled={busy} onClick={() => { setWatching(null); setLessonDraft({ existing: lesson }); }}><Pencil className="size-4" aria-hidden="true" /></Button>
                          <Button type="button" size="sm" variant="ghost" aria-label={`Delete ${lesson.title}`} disabled={busy} onClick={() => setRemoval({ kind: "lesson", item: lesson })}><Trash2 className="size-4" aria-hidden="true" /></Button>
                          <MoveButtons name={lesson.title} index={index} count={open.lessons.length} onMove={(to) => {
                            if (busy) return;
                            const lessons = moved(open.lessons, index, to);
                            setOpen({ ...open, lessons });
                            void run(async () => { await api.orderLessons(open.id, lessons.map((l) => l.id)).catch(async (problem) => { await show(open.id); throw problem; }); return "Order saved."; });
                          }} />
                        </span>
                      </div>
                      {watching === lesson.id && lesson.videoId ? <LessonPlayer api={api} videoId={lesson.videoId} title={lesson.title} /> : null}
                    </li>
                  );
                })}
              </ol>
            )}
          </Card>
        )}
        {confirm}
      </div>
    );
  }

  const query = searchQuery.trim().toLowerCase();
  const visibleCourses = courses
    ? (query ? courses.filter((c) => c.title.toLowerCase().includes(query)) : courses)
    : null;

  return (
    <div className="space-y-6">
      <PageHeader title="Courses" subtitle="Video lessons students buy and watch in the student app"
        actions={part === "courses" && !adding ? <Button type="button" onClick={() => { setNotice(null); setAdding(true); }}><Plus className="size-4" aria-hidden="true" />New course</Button> : undefined} />
      {messages}
      <SegmentedControl
        label="Part of the page"
        value={part}
        onChange={(key) => { setPart(key); setAdding(false); }}
        options={[
          { value: "courses", label: "Courses" },
          { value: "coupons", label: "Coupons" },
        ]}
      />
      {part === "coupons" ? <Coupons api={api} courses={courses ?? []} currency={currency} zone={zone} busy={busy} run={run} onError={setError} /> : adding ? (
        <CourseForm course={null} currency={currency} busy={busy} context={context} onCancel={() => setAdding(false)} onSave={(input) => void run(async () => {
          const { id } = await api.save(input);
          setAdding(false);
          await Promise.all([reload(), show(id)]);
          return "Course saved. Now add its lessons.";
        })} />
      ) : !courses ? (error ? null : <SkeletonRows label="Loading courses" rows={4} avatar />) : !courses.length ? (
        <Card>
          <EmptyState
            icon={GraduationCap}
            title="No courses yet"
            description="Make a course, upload its lessons and publish it. Students can then buy it, watch it, and save lessons on their phone."
            action={<Button type="button" onClick={() => { setNotice(null); setAdding(true); }}><Plus className="size-4" aria-hidden="true" />New course</Button>}
          />
        </Card>
      ) : (
        <>
          <FilterBar active={Boolean(query)} onClear={() => setSearchQuery("")}>
            <SearchField
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="Search courses…"
              label="Search courses"
            />
          </FilterBar>
          <Card className="space-y-3">
            {visibleCourses && visibleCourses.length === 0 ? (
              <NoMatches what="courses" active={Boolean(query)} onClear={() => setSearchQuery("")} />
            ) : (
              <ul className="divide-y divide-[var(--color-border)]">
                {(visibleCourses ?? []).map((course, index) => (
                  <li key={course.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                    <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]"><GraduationCap className="size-5" aria-hidden="true" /></span>
                    <button type="button" className="min-h-11 min-w-48 flex-1 text-left" onClick={() => void run(async () => { setTab("lessons"); await show(course.id); return null; })}>
                      <span className="block text-sm font-semibold hover:underline">{course.title}</span>
                      <span className="block text-xs text-[var(--color-text-secondary)]">
                        {priceText(course)} · {plural(course.lessonCount, "lesson")}{course.seconds ? ` · ${lengthText(course.seconds)}` : ""} · {plural(course.studentCount, "student")}{course.soldMinor ? ` · ${formatMoneyMinor(course.soldMinor, course.currency)} sold` : ""}
                      </span>
                    </button>
                    <StateBadge course={course} />
                    {!query ? (
                      <MoveButtons name={course.title} index={index} count={courses.length} onMove={(to) => {
                        if (busy) return;
                        const next = moved(courses, index, to);
                        setCourses(next);
                        void run(async () => { await api.order(next.map((c) => c.id)).catch(async (problem) => { await reload(); throw problem; }); return "Order saved."; });
                      }} />
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            <ListFooter
              shown={(visibleCourses ?? []).length}
              total={courses.length}
              hasMore={false}
              onMore={() => {}}
              label="Show more"
            />
          </Card>
        </>
      )}
      {confirm}
    </div>
  );
}
