import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, Download, GraduationCap, LoaderCircle, Lock, Maximize2, Minimize2, Play, Trash2, X } from "lucide-react";
import { onlineFilm, play } from "@/lib/courses/player";
import { lengthText, MAX_LESSONS, type PieceLinks, type VideoTicket } from "@/lib/courses/shared";
import { fileSize } from "@/lib/media/plan";
import type { AppContent, AppCourse, AppLesson, AppPersonal } from "@/lib/student-app/config";
import { Beats, Empty, EmptyScreen, Picture } from "./components";
import { api, downloadPiece } from "./lib/api";
import { dayKey, money, plainDate } from "./lib/dates";
import { canSave, keepPosition, offlineProblem, positionOf, removeLesson, savedFilm, saveLesson, useDownloads, type DownloadState } from "./lib/downloads";
import { isPreview } from "./lib/mode";
import { isNative } from "./lib/native";
import { buyCourse, checkCourse, coursePrice, problemText, type CoursePrice } from "./lib/requests";
import { hrefFor } from "./lib/route";
import { finishLesson, lessonDone, type AppData } from "./lib/store";
import { guardScreen } from "./lib/vault";
import type { ScreenProps } from "./screens";

/** The student's own courses first. Courses without a watchable lesson are not worth showing. */
export function homeCourses(content: AppContent, me: AppPersonal): AppCourse[] {
  const owned = new Set(me.courses.owned.map((c) => c.courseId));
  return content.courses.filter((c) => c.lessons.length).sort((a, b) => Number(owned.has(b.id)) - Number(owned.has(a.id)));
}
const ownership = (me: AppPersonal, courseId: string, now = Date.now()) => me.courses.owned.find((c) => c.courseId === courseId && !(c.endsAt && Date.parse(c.endsAt) <= now));
const minutes = (course: AppCourse) => lengthText(course.lessons.reduce((sum, l) => sum + l.seconds, 0));
const priceText = (course: AppCourse) => (course.priceMinor ? money(course.priceMinor, course.currency) : "Free");

export function CourseList({ courses, me, data }: { courses: AppCourse[]; me: AppPersonal; data: AppData }) {
  return (
    <div className="stack">
      {courses.map((course) => {
        const mine = Boolean(ownership(me, course.id));
        const done = course.lessons.filter((l) => lessonDone(l.id, data)).length;
        const count = course.lessons.length;
        return (
          <a key={course.id} className="card course" href={hrefFor("courses", course.id)}>
            <span className={`course-cover bg-${course.background}`}>{course.imageRef ? <Picture source={course.imageRef} /> : <GraduationCap size={28} strokeWidth={1.6} aria-hidden="true" />}</span>
            <span className="row-main">
              <b>{course.title}</b>
              <small>{count} {count === 1 ? "lesson" : "lessons"}, {minutes(course)}</small>
              {mine ? <span className="course-progress"><Beats value={done / count} label={`${done} of ${count} lessons watched`} /></span>
                // The Android app may not sell or price courses (Google Play rules).
                : isNative ? null : <span className="course-price">{priceText(course)}</span>}
            </span>
          </a>
        );
      })}
    </div>
  );
}

export function Courses({ content, me, data }: ScreenProps) {
  const all = homeCourses(content, me);
  if (!all.length) return <EmptyScreen icon={GraduationCap} title="No courses yet">Video courses from the academy will be here.</EmptyScreen>;
  const mine = all.filter((c) => ownership(me, c.id));
  const others = all.filter((c) => !ownership(me, c.id));
  return (
    <>
      {mine.length ? <section className="section"><div className="section-head"><h2>My courses</h2></div><CourseList courses={mine} me={me} data={data} /></section> : null}
      {others.length ? <section className="section">{mine.length ? <div className="section-head"><h2>More courses</h2></div> : null}<CourseList courses={others} me={me} data={data} /></section> : null}
    </>
  );
}

export function CourseDetail({ content, me, data, now, id }: ScreenProps & { id: string }) {
  const [watching, setWatching] = useState<string | null>(null);
  const downloads = useDownloads();
  const course = content.courses.find((c) => c.id === id);
  if (!course) return <Empty>This course is no longer listed.</Empty>;
  const mine = ownership(me, id, now);
  const lesson = course.lessons.find((l) => l.id === watching);
  const next = lesson ? course.lessons[course.lessons.indexOf(lesson) + 1] : undefined;
  const open = (l: AppLesson) => Boolean(mine) || l.preview;
  const groups: { name: string | null; lessons: AppLesson[] }[] = [];
  for (const l of course.lessons) {
    if (!groups.length || groups.at(-1)!.name !== l.section) groups.push({ name: l.section, lessons: [] });
    groups.at(-1)!.lessons.push(l);
  }
  return (
    <>
      {lesson ? <LessonView key={lesson.id} course={course} lesson={lesson} data={data} me={me} onClose={() => setWatching(null)} onNext={next && open(next) ? () => setWatching(next.id) : undefined} /> : (
        <div className={`banner event-hero bg-${course.background}${course.imageRef ? " with-picture" : ""}`}>
          {course.imageRef ? <Picture source={course.imageRef} className="banner-picture" /> : null}
          <div className="banner-text"><h3>{course.title}</h3><p>{course.lessons.length} {course.lessons.length === 1 ? "lesson" : "lessons"}, {minutes(course)}</p></div>
        </div>
      )}
      {lesson ? null : course.summary ? <p className="prose">{course.summary}</p> : null}
      {mine ? <p className="venue owned"><Check size={18} aria-hidden="true" />{mine.endsAt ? `Yours until ${plainDate(dayKey(mine.endsAt, me.branch.timeZone))}` : "Yours to keep"}</p>
        : isNative ? <p className="alert">This course is not in your account yet.</p> : course.onSale ? <BuyPanel course={course} me={me} /> : null}
      {groups.map((group, index) => (
        <section key={index} className="section">
          {group.name ? <div className="section-head"><h2>{group.name}</h2></div> : null}
          <ul className="card lessons">
            {group.lessons.map((l) => (
              <LessonRow key={l.id} course={course} lesson={l} me={me} number={course.lessons.indexOf(l) + 1} playing={l.id === watching} done={lessonDone(l.id, data)}
                open={open(l)} owned={Boolean(mine)} saved={downloads.get(l.id)} onOpen={() => setWatching(l.id)} />
            ))}
          </ul>
        </section>
      ))}
      {mine ? <SaveAll course={course} me={me} saved={downloads} /> : null}
    </>
  );
}

function LessonRow({ course, lesson, me, number, playing, done, open, owned, saved, onOpen }: {
  course: AppCourse; lesson: AppLesson; me: AppPersonal; number: number; playing: boolean; done: boolean; open: boolean; owned: boolean; saved: DownloadState | undefined; onOpen: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const percent = Math.round((saved?.done ?? 0) * 100);
  const facts = [lengthText(lesson.seconds), !owned && lesson.preview ? "Free to watch" : null,
    saved?.status === "saved" ? "Saved on this phone" : saved?.status === "saving" ? `Saving ${percent}%` : saved?.status === "waiting" ? "Waiting to save" : saved?.status === "paused" ? saved.problem ?? `Stopped at ${percent}%` : null,
  ].filter(Boolean).join(", ");
  return (
    <li className={`row${playing ? " playing" : ""}`}>
      <button type="button" className="lesson-open" disabled={!open} aria-current={playing || undefined} onClick={onOpen}>
        <span className={`lesson-mark${done ? " done" : ""}`} aria-hidden="true">{!open ? <Lock size={17} /> : done ? <Check size={19} /> : playing ? <Play size={17} /> : number}</span>
        <span className="row-main"><b>{lesson.title}{done ? <span className="sr"> (watched)</span> : null}</b><small>{facts}</small></span>
      </button>
      {!owned || !(canSave() || isPreview()) ? null : asking ? (
        <span className="lesson-ask">
          <button type="button" className="chip quiet" onClick={() => { setAsking(false); void removeLesson(lesson.id); }}>Remove</button>
          <button type="button" className="icon-button" aria-label="Keep it" onClick={() => setAsking(false)}><X size={20} aria-hidden="true" /></button>
        </span>
      ) : saved?.status === "saved" ? <button type="button" className="icon-button" aria-label={`Remove ${lesson.title} from this phone`} onClick={() => setAsking(true)}><Trash2 size={20} aria-hidden="true" /></button>
        : saved?.status === "saving" || saved?.status === "waiting" ? <button type="button" className="icon-button" aria-label={`Stop saving ${lesson.title}`} onClick={() => void removeLesson(lesson.id)}><LoaderCircle size={22} className="spin" aria-hidden="true" /></button>
          : <button type="button" className="icon-button" aria-label={`Save ${lesson.title} on this phone`} onClick={() => void saveLesson(course.id, me.student.id, lesson)}><Download size={21} aria-hidden="true" /></button>}
    </li>
  );
}

function SaveAll({ course, me, saved }: { course: AppCourse; me: AppPersonal; saved: ReadonlyMap<string, DownloadState> }) {
  if (!canSave() && !isPreview()) {
    return <p className="alert">To watch without internet, {/iPhone|iPad/.test(navigator.userAgent) ? "add this app to your Home Screen: tap Share, then “Add to Home Screen”. Then open it from there." : "install this app on your phone and open it from there."}</p>;
  }
  const states = course.lessons.map((l) => saved.get(l.id)?.status);
  const left = course.lessons.filter((_, i) => states[i] !== "saved");
  const busy = states.some((s) => s === "saving" || s === "waiting");
  if (!left.length) return <p className="chat-note">All lessons are saved. They play only in this app, also without internet.</p>;
  return (
    <div className="stack">
      {busy ? <p className="chat-note" role="status">Keep the app open until the lessons are saved.</p> : (
        <button type="button" className="button quiet" onClick={() => { for (const l of left.slice(0, MAX_LESSONS)) void saveLesson(course.id, me.student.id, l); }}>
          <Download size={19} aria-hidden="true" />Save {left.length === course.lessons.length ? "all lessons" : `the other ${left.length}`} ({fileSize(left.reduce((sum, l) => sum + l.bytes, 0))})
        </button>
      )}
      <p className="chat-note">Saved lessons play only in this app, also without internet. Use Wi-Fi to save mobile data.</p>
    </div>
  );
}

// ---------- Watching ----------

function LessonView({ course, lesson, data, me, onClose, onNext }: { course: AppCourse; lesson: AppLesson; data: AppData; me: AppPersonal; onClose: () => void; onNext?: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [ended, setEnded] = useState(false);
  const [big, setBig] = useState(false);
  const [wide, setWide] = useState(true);
  const [attempt, setAttempt] = useState(0);
  // A change from the academy while the lesson plays must not restart it.
  const [first] = useState({ me, syncedAt: data.syncedAt });

  useEffect(() => { box.current?.scrollIntoView({ block: "start" }); }, []);
  useEffect(() => {
    guardScreen(true);
    return () => guardScreen(false);
  }, []);
  useEffect(() => {
    let left = false;
    let stop: (() => void) | null = null;
    const screen = video.current;
    void (async () => {
      if (isPreview()) throw new Error("This is a preview. Lessons play in the real app.");
      const kept = await savedFilm(lesson, first.me.student.id);
      if (kept) {
        const no = offlineProblem(first.me, course.id, first.syncedAt);
        if (no) throw new Error(no);
      }
      const path = `/app/lessons/${encodeURIComponent(lesson.id)}/video`;
      const film = kept ?? await onlineFilm(await api<VideoTicket>("GET", path), (from) => api<PieceLinks>("GET", `${path}?from=${from}`), downloadPiece);
      if (left || !screen) return;
      const start = positionOf(lesson.id);
      if (start && start < film.info.seconds - 10) screen.addEventListener("loadedmetadata", () => { screen.currentTime = start; }, { once: true });
      stop = play(screen, film, (message) => { if (!left) setProblem(message); });
      // Phones may refuse to start by themselves; the play button is right there.
      void screen.play().catch(() => undefined);
    })().catch((error: unknown) => {
      if (left) return;
      const text = problemText(error);
      setProblem(text.startsWith("You're offline") && canSave() ? "You're offline, and this lesson is not saved on this phone." : text);
    });
    return () => { left = true; if (screen && screen.currentTime) keepPosition(lesson.id, screen.ended ? 0 : screen.currentTime); stop?.(); };
  }, [attempt, course.id, first, lesson]);

  const noted = useRef(0);
  const onTime = () => {
    const screen = video.current!;
    setEnded(false);
    if (Math.abs(screen.currentTime - noted.current) < 5) return;
    noted.current = screen.currentTime;
    keepPosition(lesson.id, screen.currentTime);
    if (screen.currentTime > lesson.seconds * 0.95) void finishLesson(lesson.id);
  };
  return (
    <div ref={box} className="section">
      <div className={`film${big ? " big" : ""}${wide ? " wide" : ""}`}>
        {problem ? (
          <div className="film-note" role="alert"><p>{problem}</p>{isPreview() ? null : <button type="button" className="chip" onClick={() => { setProblem(null); setReady(false); setAttempt(attempt + 1); }}>Try again</button>}</div>
        ) : <>
          <video ref={video} controls playsInline disablePictureInPicture controlsList="nodownload nofullscreen noremoteplayback" aria-label={lesson.title} onContextMenu={(e) => e.preventDefault()}
            onLoadedData={() => { setReady(true); setWide(video.current!.videoWidth > video.current!.videoHeight); }} onTimeUpdate={onTime} onEnded={() => { setEnded(true); keepPosition(lesson.id, 0); void finishLesson(lesson.id); }} />
          {ready ? null : <div className="film-note" role="status"><LoaderCircle size={30} className="spin" aria-hidden="true" /><span className="sr">Opening the lesson</span></div>}
          <button type="button" className="film-size" aria-label={big ? "Smaller" : "Full screen"} onClick={() => setBig(!big)}>{big ? <Minimize2 size={20} aria-hidden="true" /> : <Maximize2 size={20} aria-hidden="true" />}</button>
        </>}
      </div>
      <div className="lesson-head">
        <div className="row-main"><h2>{lesson.title}</h2><small>{course.title}</small></div>
        {ended && onNext ? <button type="button" className="chip" onClick={onNext}><Play size={16} aria-hidden="true" />Next lesson</button>
          : <button type="button" className="icon-button" aria-label="Close lesson" onClick={onClose}><X size={22} aria-hidden="true" /></button>}
      </div>
      {lesson.notes ? <p className="prose">{lesson.notes}</p> : null}
    </div>
  );
}

// ---------- Buying (website and iPhone app only) ----------

function BuyPanel({ course, me }: { course: AppCourse; me: AppPersonal }) {
  const [code, setCode] = useState("");
  const [typing, setTyping] = useState(false);
  const [price, setPrice] = useState<CoursePrice | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const waiting = me.courses.waiting.includes(course.id);
  const total = price?.totalMinor ?? course.priceMinor;
  const canPay = total === 0 || Boolean(me.online?.pay);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(null);
    try { await action(); } catch (error) { setProblem(problemText(error)); } finally { setBusy(false); }
  };
  const apply = (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;
    void run(async () => { setPrice(null); setPrice(await coursePrice(course.id, code)); setTyping(false); });
  };
  return (
    <div className="card stack buy">
      <div className="buy-price">
        <span className="amount">{total ? money(total, course.currency) : "Free"}</span>
        {price && total < course.priceMinor ? <s>{money(course.priceMinor, course.currency)}</s> : null}
        <small>{course.accessDays ? `Watch for ${course.accessDays} days` : "Yours to keep"}</small>
      </div>
      {price?.couponCode ? <p className="tag good buy-coupon">Coupon {price.couponCode} used<button type="button" aria-label="Remove coupon" onClick={() => { setPrice(null); setCode(""); }}><X size={15} aria-hidden="true" /></button></p> : null}
      {typing ? (
        <form className="buy-code" onSubmit={apply}>
          <label className="field"><span className="sr">Coupon code</span><input autoFocus autoCapitalize="characters" autoComplete="off" placeholder="Coupon code" maxLength={40} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} /></label>
          <button className="button quiet" disabled={busy || !code.trim()}>Apply</button>
        </form>
      ) : null}
      {problem ? <p className="alert bad" role="alert">{problem}</p> : null}
      {canPay ? (
        <button type="button" className="button" disabled={busy} onClick={() => void run(() => buyCourse(course.id, price?.couponCode ?? null))}>
          {busy ? "One moment..." : total ? waiting ? "Continue payment" : `Buy for ${money(total, course.currency)}` : "Get this course"}
        </button>
      ) : <p className="alert">Ask the front desk to buy this course.</p>}
      {waiting ? <button type="button" className="button quiet" disabled={busy} onClick={() => void run(async () => {
        if (!await checkCourse(course.id)) setProblem("The payment has not arrived yet. It can take a minute.");
      })}>I have paid</button> : null}
      {!typing && !price && course.priceMinor ? <button type="button" className="text-button" onClick={() => setTyping(true)}>I have a coupon</button> : null}
    </div>
  );
}
