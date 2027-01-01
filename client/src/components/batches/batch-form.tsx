"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { MoneyInput } from "@/components/ui/money-input";
import { Notice } from "@/components/ui/notice";
import { PickOrType } from "@/components/ui/pick-or-type";
import { WholeNumberInput } from "@/components/ui/whole-number-input";
import { useSession } from "@/lib/auth/session-context";
import {
  formatWeekdays, SUGGESTED_LEVELS, SUGGESTED_STYLES, useDanceApi, WEEKDAYS,
  type BatchInput, type BatchSummary, type DanceLevel, type DanceStyle,
} from "@/lib/dance/dance-api";
import {
  clock, endTime, errorText, FEE_PERIODS, feeText, inputClass, labelClass, minutesOf, mutedClass,
  type FeeOption, type TrainerOption,
} from "./shared";

const AGE_GROUPS = ["All ages", "Kids (4-7)", "Juniors (8-12)", "Teens (13-17)", "Adults"];
const DAY_PRESETS = [
  { value: "weekdays", label: "Mon-Fri", days: [1, 2, 3, 4, 5] },
  { value: "weekend", label: "Sat-Sun", days: [6, 7] },
];
const CUSTOM = "custom";
const presetOf = (days: number[]) => DAY_PRESETS.find((p) => p.days.join() === [...days].sort().join())?.value ?? (days.length ? CUSTOM : "");
/** The same name twice would be hard to tell apart, so later ones are numbered. */
function freeName(base: string, taken: string[]) {
  if (!base) return "";
  let name = base;
  for (let n = 2; taken.some((other) => same(other, name)); n += 1) name = `${base} ${n}`;
  return name;
}
const STYLE_COLORS = ["#C81E5A", "#D97706", "#7C3AED", "#0891B2", "#DB2777", "#2563EB", "#059669", "#DC2626"];
const NEW = "new";

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** Names already in use first, then the usual ones that nobody has added yet. */
const choices = (own: string[], usual: string[]) => [...own, ...usual.filter((name) => !own.some((n) => same(n, name)))];

const chipClass = (on: boolean, size = "px-4") =>
  `flex min-h-11 cursor-pointer items-center rounded-full border text-sm font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--color-accent)] ${size} ${on ? "border-[var(--color-accent)] bg-[var(--color-accent-soft)]" : "border-[var(--color-border)]"}`;

function Chips({ legend, name, options, value, onChange }: { legend: string; name: string; options: { value: string; label: string }[]; value: string; onChange: (value: string) => void }) {
  return (
    <fieldset>
      <legend className={labelClass}>{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <label key={option.value} className={chipClass(value === option.value)}>
            <input type="radio" name={name} className="sr-only" checked={value === option.value} onChange={() => onChange(option.value)} />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4 border-t border-[var(--color-border)] pt-4 first:border-t-0 first:pt-0">
      <h3 className="text-sm font-bold">{title}</h3>
      {children}
    </section>
  );
}

export interface BatchFormProps {
  batch: BatchSummary | null;
  styles: DanceStyle[];
  levels: DanceLevel[];
  batches: BatchSummary[];
  trainers: TrainerOption[];
  fees: FeeOption[];
  currency: string;
  canSeeFees: boolean;
  canAddFee: boolean;
  canAddInstructor: boolean;
  onSaved: (message: string) => void;
  onCancel: () => void;
  /** Something was added on the way, so the lists need loading again. */
  onListsChanged: () => void;
}

/** One form for a new or existing batch. New styles, levels, instructors and fees are added from here. */
export function BatchForm({ batch, styles, levels, batches, trainers, fees, currency, canSeeFees, canAddFee, canAddInstructor, onSaved, onCancel, onListsChanged }: BatchFormProps) {
  const api = useDanceApi();
  const { apiFetch } = useSession();
  const [style, setStyle] = useState(batch?.styleName ?? "");
  const [ownStyle, setOwnStyle] = useState("");
  const [level, setLevel] = useState(batch?.levelName ?? "");
  const [ownLevel, setOwnLevel] = useState("");
  const [ageGroup, setAgeGroup] = useState(batch?.ageGroup ?? "");
  const [weekdays, setWeekdays] = useState<number[]>(batch?.weekdays ?? []);
  const [dayChoice, setDayChoice] = useState(presetOf(batch?.weekdays ?? []));
  const [start, setStart] = useState(batch?.startTime ?? "17:00");
  const [end, setEnd] = useState(batch ? endTime(batch.startTime, batch.durationMinutes) : "18:00");
  const [startsOn, setStartsOn] = useState(batch?.startsOn ?? new Date().toLocaleDateString("en-CA"));
  const [endsOn, setEndsOn] = useState(batch?.endsOn ?? "");
  const [instructors, setInstructors] = useState<string[]>(batch?.instructorIds ?? (batch?.instructorId ? [batch.instructorId] : []));
  const [addingInstructor, setAddingInstructor] = useState(false);
  const [instructorName, setInstructorName] = useState("");
  const [instructorPhone, setInstructorPhone] = useState("");
  const [room, setRoom] = useState(batch?.room ?? "");
  const [capacity, setCapacity] = useState(batch?.capacity ?? 20);
  const [fee, setFee] = useState(batch?.planId ?? "");
  const [amount, setAmount] = useState("");
  const [days, setDays] = useState<number>(30);
  const [name, setName] = useState(batch?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const styleNames = choices(styles.filter((s) => s.active || s.name === batch?.styleName).map((s) => s.name), SUGGESTED_STYLES);
  const levelNames = choices(levels.filter((l) => l.active || l.name === batch?.levelName).map((l) => l.name), SUGGESTED_LEVELS);
  const rooms = [...new Set(batches.flatMap((b) => (b.room ? [b.room] : [])))];
  const styleName = (style === NEW ? ownStyle : style).trim();
  const levelName = (level === NEW ? ownLevel : level).trim();
  const duration = minutesOf(end) - minutesOf(start);
  const suggested = freeName([styleName, levelName].filter(Boolean).join(" "), batches.filter((b) => b.id !== batch?.id).map((b) => b.name));

  const missing = !styleName ? "Choose a dance style." : !weekdays.length ? "Choose the class days."
    : duration < 15 || duration > 480 ? "The class must end 15 minutes to 8 hours after it starts."
      : addingInstructor && !instructorName.trim() ? "Enter the instructor's name."
        : fee === NEW && !(Number(amount) > 0) ? "Enter the fee amount." : null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (missing) {
      setError(missing);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      let styleId = styles.find((s) => same(s.name, styleName))?.id;
      if (!styleId) {
        await api.createStyle({ name: styleName, color: STYLE_COLORS[styles.length % STYLE_COLORS.length] });
        styleId = (await api.listStyles()).find((s) => same(s.name, styleName))?.id;
      }
      if (!styleId) throw new Error("The dance style could not be saved.");
      let levelId = levelName ? levels.find((l) => same(l.name, levelName))?.id ?? null : null;
      if (levelName && !levelId) {
        await api.createLevel({ name: levelName, sortOrder: levels.length });
        levelId = (await api.listLevels()).find((l) => same(l.name, levelName))?.id ?? null;
      }
      // Each new record is chosen as soon as it exists, so trying again does not add it twice.
      let instructorIds = instructors;
      if (addingInstructor) {
        const { data } = await apiFetch<{ id: string }>("/api/v1/trainers", { method: "POST", body: { name: instructorName.trim(), phone: instructorPhone.trim() || null } });
        instructorIds = [...instructors, data.id];
        setInstructors(instructorIds);
        setAddingInstructor(false);
        setInstructorName("");
        setInstructorPhone("");
        onListsChanged();
      }
      const title = name.trim() || suggested;
      let planId = fee || null;
      if (fee === NEW) {
        const { data } = await apiFetch<{ id: string }>("/api/v1/plans", {
          method: "POST",
          body: { name: `${title} fee`.slice(0, 120), description: "", durationDays: days, priceMinor: Math.round(Number(amount) * 100), freezeAllowed: false, maxFreezeDays: 0 },
        });
        planId = data.id;
        setFee(data.id);
        onListsChanged();
      }
      const input: BatchInput = {
        name: title, styleId, levelId, instructorId: instructorIds[0] ?? null, instructorIds, ageGroup: ageGroup.trim() || null, weekdays, startTime: start,
        durationMinutes: duration, room: room.trim() || null, capacity, startsOn, endsOn: endsOn || null,
        ...(canSeeFees ? { planId } : {}),
      };
      if (batch) {
        await api.updateBatch(batch.id, batch.version, input);
        onSaved("Batch saved. Upcoming classes follow the new details.");
      } else {
        const result = await api.createBatch(input);
        onSaved(`${title} is created with its own group chat. ${result.sessionsCreated} classes are scheduled for the next 4 weeks.`);
      }
    } catch (problem) {
      setError(errorText(problem, "The batch could not be saved."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="mx-auto max-w-3xl space-y-4">
      <CardTitle>{batch ? `Edit ${batch.name}` : "New batch"}</CardTitle>
      <form onSubmit={save} onChange={() => setError(null)} className="space-y-5" noValidate>
        <Section title="The class">
          <Chips legend="Dance style" name="batch-style" value={style} onChange={setStyle}
            options={[...styleNames.map((n) => ({ value: n, label: n })), { value: NEW, label: "+ Another style" }]} />
          {style === NEW ? (
            <label className="block"><span className={labelClass}>New style name</span>
              <input autoFocus maxLength={80} value={ownStyle} onChange={(e) => setOwnStyle(e.target.value)} className={inputClass} placeholder="e.g. Semi-classical" />
            </label>
          ) : null}
          <Chips legend="Level" name="batch-level" value={level} onChange={setLevel}
            options={[{ value: "", label: "All levels" }, ...levelNames.map((n) => ({ value: n, label: n })), { value: NEW, label: "+ Another level" }]} />
          {level === NEW ? (
            <label className="block"><span className={labelClass}>New level name</span>
              <input autoFocus maxLength={80} value={ownLevel} onChange={(e) => setOwnLevel(e.target.value)} className={inputClass} placeholder="e.g. Grade 2" />
            </label>
          ) : null}
          <div><label htmlFor="batch-age" className={labelClass}>Age group</label>
            <PickOrType id="batch-age" value={ageGroup} onChange={setAgeGroup} options={AGE_GROUPS} emptyLabel="Not set" newLabel="+ Another age group"
              newFieldLabel="Age group name" maxLength={40} placeholder="e.g. Seniors (50+)" className={inputClass} />
          </div>
        </Section>

        <Section title="Class timings">
          <Chips legend="Days" name="batch-days" value={dayChoice}
            options={[...DAY_PRESETS, { value: CUSTOM, label: "Custom" }]}
            onChange={(value) => {
              setDayChoice(value);
              const preset = DAY_PRESETS.find((p) => p.value === value);
              if (preset) setWeekdays(preset.days);
            }} />
          {dayChoice === CUSTOM ? (
            <fieldset>
              <legend className={labelClass}>Choose the days</legend>
              <div className="flex flex-wrap gap-2">
                {WEEKDAYS.map((d) => {
                  const on = weekdays.includes(d.value);
                  return (
                    <label key={d.value} className={chipClass(on, "min-w-14 justify-center px-3")}>
                      <input type="checkbox" className="sr-only" aria-label={d.label} checked={on}
                        onChange={(e) => setWeekdays(e.target.checked ? [...weekdays, d.value].sort() : weekdays.filter((x) => x !== d.value))} />
                      <span aria-hidden="true">{d.short}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <label><span className={labelClass}>Starts at</span>
              <input type="time" required value={start} className={inputClass} onChange={(e) => {
                const next = e.target.value;
                // The class keeps its length when the start moves.
                if (next && duration > 0) setEnd(endTime(next, duration));
                setStart(next);
              }} />
            </label>
            <label><span className={labelClass}>Ends at</span>
              <input type="time" required value={end} onChange={(e) => setEnd(e.target.value)} className={inputClass} />
            </label>
            <label><span className={labelClass}>First day</span>
              <input type="date" required value={startsOn} onChange={(e) => setStartsOn(e.target.value)} className={inputClass} />
            </label>
            <label><span className={labelClass}>Last day (optional)</span>
              <input type="date" min={startsOn} value={endsOn} onChange={(e) => setEndsOn(e.target.value)} className={inputClass} />
            </label>
          </div>
        </Section>

        <Section title="Instructors and studio">
          <fieldset>
            <legend className={labelClass}>Instructors (choose one or more)</legend>
            <div className="flex flex-wrap gap-2">
              {trainers.map((t) => {
                const on = instructors.includes(t.id);
                return (
                  <label key={t.id} className={chipClass(on)}>
                    <input type="checkbox" className="sr-only" checked={on}
                      onChange={(e) => setInstructors(e.target.checked ? [...instructors, t.id] : instructors.filter((x) => x !== t.id))} />
                    {t.name}
                  </label>
                );
              })}
              {canAddInstructor ? (
                <label className={chipClass(addingInstructor)}>
                  <input type="checkbox" className="sr-only" checked={addingInstructor} onChange={(e) => setAddingInstructor(e.target.checked)} />
                  + New instructor
                </label>
              ) : null}
            </div>
            {!trainers.length && !canAddInstructor ? <p className={mutedClass}>No instructors yet.</p> : null}
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            {addingInstructor ? (
              <>
                <label><span className={labelClass}>Instructor name</span>
                  <input autoFocus maxLength={120} value={instructorName} onChange={(e) => setInstructorName(e.target.value)} className={inputClass} />
                </label>
                <label><span className={labelClass}>Instructor mobile (optional)</span>
                  <input type="tel" maxLength={40} value={instructorPhone} onChange={(e) => setInstructorPhone(e.target.value)} className={inputClass} />
                </label>
              </>
            ) : null}
            <div><label htmlFor="batch-room" className={labelClass}>Studio or room</label>
              <PickOrType id="batch-room" value={room} onChange={setRoom} options={rooms} emptyLabel="Not set" newLabel="+ New studio or room"
                newFieldLabel="Studio or room name" maxLength={120} placeholder="e.g. Studio A" className={inputClass} />
            </div>
            <label><span className={labelClass}>Most students allowed</span>
              <WholeNumberInput required value={String(capacity)} onValueChange={(v) => setCapacity(v === "" ? 1 : Math.max(1, Math.min(500, Number(v))))} unit="seats" className={inputClass} />
            </label>
          </div>
        </Section>

        {canSeeFees ? (
          <Section title="Fee">
            <div className="grid gap-3 sm:grid-cols-2">
              <div><label htmlFor="batch-fee" className={labelClass}>Batch fee</label>
                <select id="batch-fee" value={fee} onChange={(e) => setFee(e.target.value)} className={inputClass}>
                  <option value="">No fee set</option>
                  {fees.map((f) => <option key={f.id} value={f.id}>{f.name}: {feeText(f.priceMinor, f.days, f.currency)}</option>)}
                  {canAddFee ? <option value={NEW}>+ New fee</option> : null}
                </select>
              </div>
              {fee === NEW ? (
                <div className="grid grid-cols-2 gap-3">
                  <label><span className={labelClass}>Amount ({currency})</span>
                    <MoneyInput
                      autoFocus
                      value={amount}
                      symbol={currency === "INR" ? "₹" : ""}
                      onValueChange={setAmount}
                      className={inputClass}
                    />
                  </label>
                  <div><label htmlFor="batch-fee-days" className={labelClass}>Charged</label>
                    <select id="batch-fee-days" value={days} onChange={(e) => setDays(Number(e.target.value))} className={inputClass}>
                      {FEE_PERIODS.map((p) => <option key={p.days} value={p.days}>{p.label}</option>)}
                    </select>
                  </div>
                </div>
              ) : null}
            </div>
          </Section>
        ) : null}

        <Section title="Batch name">
          <label className="block"><span className={labelClass}>Name (leave empty to use the suggestion)</span>
            <input maxLength={120} value={name} onChange={(e) => setName(e.target.value)} className={inputClass} placeholder={suggested || "e.g. Kathak Beginner"} />
          </label>
          <p className={mutedClass} aria-live="polite">
            {[styleName, levelName || "All levels", ageGroup, weekdays.length ? formatWeekdays(weekdays) : "", duration > 0 ? `${clock(start)} to ${clock(end)}` : ""].filter(Boolean).join(" · ")}
          </p>
        </Section>

        <Notice tone="error">{error}</Notice>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={busy}>{batch ? "Save changes" : "Create batch"}</Button>
          <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}
