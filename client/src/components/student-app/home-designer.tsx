"use client";

import React from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { WholeNumberInput } from "@/components/ui/whole-number-input";
import { LINK_ICONS, SECTION_TYPES, isLinkUrl, type AppLink, type AppMotion, type AppSection, type AppSettings } from "@/lib/student-app/config";
import { AnimationField, Field, hintClass, inputClass, type FieldContext } from "./fields";

export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  const [item] = next.splice(from, 1);
  if (item !== undefined) next.splice(to, 0, item);
  return next;
}

export function MoveButtons({ name, index, count, onMove }: { name: string; index: number; count: number; onMove: (to: number) => void }) {
  const style = "inline-flex size-10 items-center justify-center rounded-lg text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)] disabled:opacity-30";
  return (
    <span className="flex shrink-0">
      <button type="button" className={style} disabled={index === 0} aria-label={`Move ${name} up`} onClick={() => onMove(index - 1)}><ArrowUp className="size-4" aria-hidden="true" /></button>
      <button type="button" className={style} disabled={index === count - 1} aria-label={`Move ${name} down`} onClick={() => onMove(index + 1)}><ArrowDown className="size-4" aria-hidden="true" /></button>
    </span>
  );
}

const ENTRANCE_LABELS: Record<AppMotion["entrance"], string> = { none: "No movement", fade: "Fade in", rise: "Rise up", slide: "Slide in from the side", pop: "Pop in" };
const ICON_LABELS: Record<AppLink["icon"], string> = { link: "Website", whatsapp: "WhatsApp", phone: "Phone", instagram: "Instagram", youtube: "YouTube", map: "Map", mail: "Email" };

export function HomeDesigner({ value, onChange }: { value: AppSettings; onChange: (value: AppSettings) => void }) {
  const update = (index: number, patch: Partial<AppSection>) =>
    onChange({ ...value, sections: value.sections.map((s, i) => (i === index ? { ...s, ...patch } : s)) });
  return (
    <Card className="space-y-3">
      <CardTitle>Home screen sections</CardTitle>
      <p className="text-sm text-[var(--color-text-secondary)]">Tick what students should see and put it in order. A section with nothing in it, such as Events with no events, hides itself.</p>
      <ul className="divide-y divide-[var(--color-border)]">
        {value.sections.map((section, index) => {
          const meta = SECTION_TYPES.find((s) => s.type === section.type)!;
          return (
            <li key={section.type} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
              <label className="flex min-h-10 min-w-44 flex-1 items-center gap-3">
                <input type="checkbox" className="size-5 shrink-0" checked={section.visible} onChange={(e) => update(index, { visible: e.target.checked })} />
                <span><span className="block text-sm font-semibold">{meta.label}</span><span className="block text-xs text-[var(--color-text-secondary)]">{meta.hint}</span></span>
              </label>
              {section.type === "banners" ? null : (
                <input aria-label={`Heading for ${meta.label}`} maxLength={40} value={section.title} placeholder="No heading" disabled={!section.visible}
                  onChange={(e) => update(index, { title: e.target.value })} className={`${inputClass} max-w-52 disabled:opacity-50`} />
              )}
              <MoveButtons name={meta.label} index={index} count={value.sections.length} onMove={(to) => onChange({ ...value, sections: moved(value.sections, index, to) })} />
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

export function MotionDesigner({ value, onChange, context }: { value: AppMotion; onChange: (value: AppMotion) => void; context: FieldContext }) {
  const set = (patch: Partial<AppMotion>) => onChange({ ...value, ...patch });
  return (
    <Card className="space-y-4">
      <CardTitle>Animation</CardTitle>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="motion-entrance" label="How sections appear">
          <select id="motion-entrance" className={inputClass} value={value.entrance} onChange={(e) => set({ entrance: e.target.value as AppMotion["entrance"] })}>
            {Object.entries(ENTRANCE_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </Field>
        <Field id="motion-speed" label="Speed">
          <select id="motion-speed" className={inputClass} value={value.speed} onChange={(e) => set({ speed: e.target.value as AppMotion["speed"] })}>
            <option value="slow">Slow</option><option value="normal">Normal</option><option value="fast">Fast</option>
          </select>
        </Field>
        <AnimationField id="motion-opening" label="When the app opens" value={value.opening} onChange={(opening) => set({ opening })} context={context} />
        <AnimationField id="motion-celebrate" label="When a student taps “I'm coming”" value={value.celebrate} onChange={(celebrate) => set({ celebrate })} context={context} />
        <Field id="motion-banner" label="Change banner every (seconds)" hint="0 means students swipe by hand.">
          <WholeNumberInput id="motion-banner" unit="sec" className={inputClass} value={String(value.bannerSeconds)}
            onValueChange={(raw) => set({ bannerSeconds: raw === "" ? 0 : Math.min(30, Math.max(0, Number(raw))) })} />
        </Field>
      </div>
      <p className={hintClass}>Students who turn on “Reduce motion” on their phone see the app without these.</p>
    </Card>
  );
}

export function LinksDesigner({ value, onChange }: { value: AppLink[]; onChange: (value: AppLink[]) => void }) {
  const update = (index: number, patch: Partial<AppLink>) => onChange(value.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  return (
    <Card className="space-y-3">
      <CardTitle>Quick links</CardTitle>
      <p className="text-sm text-[var(--color-text-secondary)]">Buttons shown in the Quick links section. For WhatsApp use https://wa.me/91 followed by your number; for calls use tel:+91 followed by your number.</p>
      {value.map((link, index) => (
        <div key={index} className="flex flex-wrap items-center gap-2">
          <select aria-label={`Link ${index + 1} icon`} className={`${inputClass} max-w-32`} value={link.icon} onChange={(e) => update(index, { icon: e.target.value as AppLink["icon"] })}>
            {LINK_ICONS.map((icon) => <option key={icon} value={icon}>{ICON_LABELS[icon]}</option>)}
          </select>
          <input aria-label={`Link ${index + 1} name`} required maxLength={24} placeholder="Name" value={link.label} className={`${inputClass} max-w-40`} onChange={(e) => update(index, { label: e.target.value })} />
          <input aria-label={`Link ${index + 1} address`} required placeholder="https://" value={link.url} aria-invalid={link.url !== "" && !isLinkUrl(link.url)}
            className={`${inputClass} min-w-48 flex-1 aria-[invalid=true]:border-[var(--color-danger)]`} onChange={(e) => update(index, { url: e.target.value.trim() })} />
          <Button type="button" variant="ghost" aria-label={`Remove link ${index + 1}`} onClick={() => onChange(value.filter((_, i) => i !== index))}><Trash2 className="size-4" aria-hidden="true" /></Button>
        </div>
      ))}
      {value.length < 8 ? <Button type="button" variant="secondary" onClick={() => onChange([...value, { label: "", icon: "link", url: "" }])}><Plus className="size-4" aria-hidden="true" />Add link</Button> : null}
    </Card>
  );
}
