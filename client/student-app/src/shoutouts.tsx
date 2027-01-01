import { useState } from "react";
import { Award } from "lucide-react";
import type { AppItem } from "@/lib/student-app/config";
import { Animation, EmptyScreen, initials, Picture, SPEED } from "./components";
import { fullDate } from "./lib/dates";
import type { ScreenProps } from "./screens";

type Person = NonNullable<AppItem["people"]>[number];
const Name = ({ person }: { person: Person }) => <><b>{person.name}</b>{person.you ? <span className="badge-you">You</span> : null}{person.note ? <small>{person.note}</small> : null}</>;
const PLACES = ["first", "second", "third"] as const;

/** One shout out: winners on steps when it is ranked, faces side by side when it is not. */
export function ShoutCard({ item, zone }: { item: AppItem; zone: string }) {
  const people = item.people ?? [];
  const steps = item.ranked && people.length >= 3 ? people.slice(0, 3) : [];
  const rest = steps.length ? people.slice(3) : [];
  return (
    <article className={`shout bg-${item.background}`}>
      {item.imageRef ? <Picture source={item.imageRef} className="shout-picture" /> : null}
      <h3>{item.title}</h3>
      {item.body ? <p>{item.body}</p> : null}
      {steps.length ? (
        <ol className="steps" style={{ listStyle: "none", padding: 0 }}>
          {steps.map((person, i) => (
            <li key={i} className={`step ${PLACES[i]}${person.you ? " you" : ""}`}>
              <span className="face" aria-hidden="true">{initials(person.name)}</span><Name person={person} />
              <span className="step-block"><span className="sr">Place </span>{i + 1}</span>
            </li>
          ))}
        </ol>
      ) : people.length ? (
        <div className="solo">{people.map((person, i) => (
          <div key={i} className={person.you ? "you" : undefined}><span className="face" aria-hidden="true">{initials(person.name)}</span><Name person={person} /></div>
        ))}</div>
      ) : null}
      {rest.length ? <ol className="rest" start={4} style={{ listStyle: "none" }}>{rest.map((person, i) => (
        <li key={i}><b>{i + 4}</b><span>{person.name}{person.note ? <small>{person.note}</small> : null}</span>{person.you ? <span className="badge-you">You</span> : null}</li>
      ))}</ol> : steps.length ? null : <small>{fullDate(item.startsAt, zone)}</small>}
    </article>
  );
}

export function ShoutOuts({ content, me }: ScreenProps) {
  const items = content.items.filter((item) => item.kind === "shoutout");
  const { celebrate, speed } = content.settings.motion;
  const [party, setParty] = useState(() => items.some((item) => item.people?.some((p) => p.you)));
  if (!items.length) return <EmptyScreen icon={Award} title="No shout outs yet">Top students and special mentions from the academy will be here.</EmptyScreen>;
  return (
    <>
      <div className="stack" style={{ gap: 18 }}>{items.map((item) => <ShoutCard key={item.id} item={item} zone={me.branch.timeZone} />)}</div>
      {party && celebrate ? <Animation name={celebrate} loop={false} speed={SPEED[speed]} className="celebrate" onDone={() => setParty(false)} /> : null}
    </>
  );
}
