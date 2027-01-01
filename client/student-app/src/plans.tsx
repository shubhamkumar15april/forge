import { useState } from "react";
import { ExternalLink, Play, Salad, Dumbbell, Video } from "lucide-react";
import { isUploadedVideo, type AppContent, type AppItem, type PlanSection } from "@/lib/student-app/config";
import { isoWeekday } from "@/lib/student-app/time";
import { WEEKDAYS } from "./blocks";
import { Beats, EmptyScreen, Picture } from "./components";
import { dayKey } from "./lib/dates";
import { useTicks } from "./lib/ticks";
import { Player } from "./player";
import type { ScreenProps } from "./screens";

const onDay = (section: PlanSection, weekday: number) => !section.days.length || section.days.includes(weekday);
const plansOf = (content: AppContent, kind: "practice" | "diet") => content.items.filter((item) => item.kind === kind);

/** The lines of one day or meal. They can only be ticked off today. */
function Lines({ planId, section, index, today, open }: { planId: string; section: PlanSection; index: number; today: string; open: boolean }) {
  const { done, toggle } = useTicks(today);
  return (
    <div className="card meal">
      <h3>{section.heading}</h3>
      <ul>
        {section.items.map((line, i) => {
          const key = `${planId}/${index}/${i}`;
          const text = <span><b>{line.name}</b>{line.detail ? <small>{line.detail}</small> : null}</span>;
          return (
            <li key={key} className="tick">
              {open ? <label><input type="checkbox" checked={done.has(key)} onChange={() => toggle(key)} />{text}</label> : text}
              {line.link ? <a className="chip quiet" href={line.link} target="_blank" rel="noopener noreferrer" aria-label={`Open ${line.name}`}><ExternalLink size={16} aria-hidden="true" />See how</a> : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function PlanSheet({ plan, weekday, today, open }: { plan: AppItem; weekday: number; today: string; open: boolean }) {
  const { done } = useTicks(today);
  const shown = (plan.sections ?? []).map((section, index) => ({ section, index })).filter(({ section }) => onDay(section, weekday));
  const keys = shown.flatMap(({ section, index }) => section.items.map((_, i) => `${plan.id}/${index}/${i}`));
  const count = keys.filter((key) => done.has(key)).length;
  return (
    <section className="plan-sheet">
      <div><h2>{plan.title}</h2>{plan.body ? <p className="prose" style={{ margin: "6px 0 0" }}>{plan.body}</p> : null}</div>
      {open && keys.length ? <div className="stack" style={{ gap: 8 }}><Beats value={count / keys.length} label={`${count} of ${keys.length} done`} /><small aria-hidden="true">{count === keys.length ? "All done for today" : `${count} of ${keys.length} done today`}</small></div> : null}
      {shown.length ? shown.map(({ section, index }) => <Lines key={index} planId={plan.id} section={section} index={index} today={today} open={open} />)
        : <p className="empty">Nothing planned for this day.</p>}
    </section>
  );
}

const EMPTY = {
  practice: { icon: Dumbbell, title: "No practice plan yet", text: "When your instructor gives you a plan, its days and exercises show up here." },
  diet: { icon: Salad, title: "No diet plan yet", text: "When the academy gives you a diet plan, its meals show up here." },
};

/** Practice and diet plans share one screen: choose a day, tick things off. */
export function Plans({ kind, me, content, now }: ScreenProps & { kind: "practice" | "diet" }) {
  const today = dayKey(now, me.branch.timeZone);
  const start = isoWeekday(today);
  const [weekday, setWeekday] = useState(start);
  const plans = plansOf(content, kind);
  if (!plans.length) return <EmptyScreen icon={EMPTY[kind].icon} title={EMPTY[kind].title}>{EMPTY[kind].text}</EmptyScreen>;
  return (
    <>
      <div className="week day-picker" role="group" aria-label="Day">
        {WEEKDAYS.map((d, i) => (
          <button key={d} type="button" aria-label={`${d}${start === i + 1 ? ", today" : ""}`} aria-pressed={weekday === i + 1}
            className={`${weekday === i + 1 ? "on" : ""}${start === i + 1 ? " today" : ""}`} onClick={() => setWeekday(i + 1)}>{d[0]}</button>
        ))}
      </div>
      {plans.map((plan) => <PlanSheet key={plan.id} plan={plan} weekday={weekday} today={today} open={weekday === start} />)}
      {kind === "diet" ? <small style={{ display: "block", marginTop: 20 }}>A diet plan is general guidance from the academy. Ask a doctor first if you have a health condition.</small> : null}
    </>
  );
}

/** Home: how much of today's practice and diet is left. Null when nothing is planned. */
export function todayPlans(content: AppContent, today: string) {
  const weekday = isoWeekday(today);
  return (["practice", "diet"] as const).flatMap((kind) => plansOf(content, kind).map((plan) => ({
    plan, kind, keys: (plan.sections ?? []).flatMap((section, index) => (onDay(section, weekday) ? section.items.map((_, i) => `${plan.id}/${index}/${i}`) : [])),
  }))).filter((entry) => entry.keys.length);
}

export function TodayPlans({ content, today }: { content: AppContent; today: string }) {
  const { done } = useTicks(today);
  return (
    <div className="stack">
      {todayPlans(content, today).map(({ plan, kind, keys }) => {
        const count = keys.filter((key) => done.has(key)).length;
        const Icon = EMPTY[kind].icon;
        return (
          <a key={plan.id} className="card" href={`#/${kind}`}>
            <span className="link-card" style={{ marginBottom: 14 }}>
              <span className="round-icon"><Icon size={22} aria-hidden="true" /></span>
              <span className="row-main"><b>{plan.title}</b><small>{count === keys.length ? "All done for today" : `${count} of ${keys.length} done`}</small></span>
            </span>
            <Beats value={count / keys.length} label={`${count} of ${keys.length} done`} />
          </a>
        );
      })}
    </div>
  );
}

// ---------- Videos ----------

/** YouTube shows a still picture for every video at a fixed address. */
function youtubeStill(link: string): string | null {
  const id = /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/))([\w-]{11})/.exec(link)?.[1];
  return id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : null;
}

export function VideoGrid({ items }: { items: AppItem[] }) {
  const [playing, setPlaying] = useState<AppItem | null>(null);
  return (
    <>
      <div className="video-grid">
        {items.map((video) => {
          const link = video.link ?? "";
          const uploaded = isUploadedVideo(link);
          const picture = video.imageRef ?? youtubeStill(link);
          const inner = (
            <>
              <div className={`thumb bg-${video.background}`}>{picture ? <Picture source={picture} /> : null}<span><Play size={20} aria-hidden="true" /></span></div>
              <span className="row-main"><b>{video.title}</b>{video.body ? <small>{video.body}</small> : null}</span>
            </>
          );
          return uploaded
            ? <button key={video.id} type="button" className="video-open" onClick={() => setPlaying(video)}>{inner}</button>
            : <a key={video.id} href={link || undefined} target="_blank" rel="noopener noreferrer">{inner}</a>;
        })}
      </div>
      {playing?.link ? <Player title={playing.title} source={playing.link} onClose={() => setPlaying(null)} /> : null}
    </>
  );
}

export function Videos({ content }: ScreenProps) {
  const videos = content.items.filter((item) => item.kind === "video");
  if (!videos.length) return <EmptyScreen icon={Video} title="No videos yet">Lessons, choreography and performances the academy shares will be here.</EmptyScreen>;
  const groups = new Map<string, AppItem[]>();
  for (const video of videos) groups.set(video.group ?? "", [...(groups.get(video.group ?? "") ?? []), video]);
  return [...groups].map(([name, items]) => (
    <section key={name} className="section">
      {name || groups.size > 1 ? <div className="section-head"><h2>{name || "More videos"}</h2></div> : null}
      <VideoGrid items={items} />
    </section>
  ));
}

