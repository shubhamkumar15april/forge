"use client";

import React from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import {
  APP_SCREENS, CARD_TYPES, MAX_MENU_ITEMS, MENU_ICONS, isLinkUrl, type AppCard, type AppLook, type AppMenuItem, type MenuIcon,
} from "@/lib/student-app/config";
import { Field, inputClass } from "./fields";
import { moved, MoveButtons } from "./home-designer";

const introClass = "text-sm text-[var(--color-text-secondary)]";

export function CardsDesigner({ value, onChange }: { value: AppCard[]; onChange: (value: AppCard[]) => void }) {
  const update = (index: number, patch: Partial<AppCard>) => onChange(value.map((c, i) => (i === index ? { ...c, ...patch } : c)));
  return (
    <Card className="space-y-3">
      <CardTitle>Summary cards</CardTitle>
      <p className={introClass}>The coloured cards on the home screen. Four fit best. Rename them however you like.</p>
      <ul className="divide-y divide-[var(--color-border)]">
        {value.map((card, index) => {
          const name = CARD_TYPES.find((c) => c.key === card.key)!.label;
          return (
            <li key={card.key} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
              <label className="flex min-h-10 min-w-44 flex-1 items-center gap-3 text-sm font-semibold">
                <input type="checkbox" className="size-5 shrink-0" checked={card.visible} onChange={(e) => update(index, { visible: e.target.checked })} />{name}
              </label>
              <input aria-label={`Name of the ${name} card`} required maxLength={24} value={card.label} onChange={(e) => update(index, { label: e.target.value })} className={`${inputClass} max-w-52`} />
              <MoveButtons name={name} index={index} count={value.length} onMove={(to) => onChange(moved(value, index, to))} />
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

const ICON_LABELS: Record<MenuIcon, string> = {
  home: "Home", megaphone: "Megaphone", calendar: "Calendar", trophy: "Trophy", wallet: "Wallet", attendance: "Check-in", user: "Person",
  link: "Website", whatsapp: "WhatsApp", phone: "Phone", instagram: "Instagram", youtube: "YouTube", map: "Map", mail: "Email",
  video: "Video", music: "Music", book: "Book", image: "Photo", gift: "Gift", star: "Star",
  award: "Medal", dumbbell: "Dumbbell", food: "Food", clock: "Clock", users: "Group", chat: "Chat", leave: "Day off", bell: "Bell", live: "Live",
};

export function MenuDesigner({ value, onChange }: { value: AppMenuItem[]; onChange: (value: AppMenuItem[]) => void }) {
  const update = (index: number, patch: Partial<AppMenuItem>) => onChange(value.map((m, i) => (i === index ? { ...m, ...patch } : m)));
  return (
    <Card className="space-y-3">
      <CardTitle>Side menu</CardTitle>
      <p className={introClass}>Choose what is in the menu, rename it and put it in order. A page&apos;s heading follows its name here. The logo at the top comes from Appearance &amp; menu.</p>
      <ul className="divide-y divide-[var(--color-border)]">
        {value.map((item, index) => {
          const screen = APP_SCREENS.find((s) => `screen:${s.key}` === item.target);
          const name = screen?.label ?? (item.label || `Link ${index + 1}`);
          return (
            <li key={screen?.key ?? `link-${index}`} className="flex flex-wrap items-center gap-2 py-3">
              <label className="flex min-h-10 min-w-36 flex-1 items-center gap-3 text-sm font-semibold">
                <input type="checkbox" className="size-5 shrink-0" checked={item.visible} disabled={screen?.key === "home"} onChange={(e) => update(index, { visible: e.target.checked })} />{screen ? name : "Your link"}
              </label>
              <select aria-label={`Icon for ${name}`} className={`${inputClass} max-w-36`} value={item.icon} onChange={(e) => update(index, { icon: e.target.value as MenuIcon })}>
                {MENU_ICONS.map((icon) => <option key={icon} value={icon}>{ICON_LABELS[icon]}</option>)}
              </select>
              <input aria-label={`Menu name for ${name}`} required maxLength={24} placeholder="Name" value={item.label} className={`${inputClass} max-w-44`} onChange={(e) => update(index, { label: e.target.value })} />
              <MoveButtons name={name} index={index} count={value.length} onMove={(to) => onChange(moved(value, index, to))} />
              {screen ? null : (
                <div className="flex w-full items-center gap-2">
                  <input aria-label={`Address for ${name}`} required placeholder="https://" value={item.target} aria-invalid={item.target !== "" && !isLinkUrl(item.target)}
                    className={`${inputClass} flex-1 aria-[invalid=true]:border-[var(--color-danger)]`} onChange={(e) => update(index, { target: e.target.value.trim() })} />
                  <Button type="button" variant="ghost" aria-label={`Remove ${name}`} onClick={() => onChange(value.filter((_, i) => i !== index))}><Trash2 className="size-4" aria-hidden="true" /></Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {value.length < MAX_MENU_ITEMS ? <Button type="button" variant="secondary" onClick={() => onChange([...value, { target: "", label: "", icon: "link", visible: true }])}><Plus className="size-4" aria-hidden="true" />Add a link</Button> : null}
      <p className={introClass}>A link can open a YouTube playlist, a photo album, a form or WhatsApp.</p>
    </Card>
  );
}

export function LookDesigner({ value, onChange }: { value: AppLook; onChange: (value: AppLook) => void }) {
  return (
    <Card className="space-y-4">
      <CardTitle>Colours and lettering</CardTitle>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="look-theme" label="Light or dark" hint="Students can switch it for themselves in the side menu.">
          <select id="look-theme" className={inputClass} value={value.theme} onChange={(e) => onChange({ ...value, theme: e.target.value as AppLook["theme"] })}>
            <option value="system">Same as the student&apos;s phone</option><option value="light">Light</option><option value="dark">Dark</option>
          </select>
        </Field>
        <Field id="look-cards" label="Summary cards" hint="The academy's colour is taken from your logo in Appearance & menu.">
          <select id="look-cards" className={inputClass} value={value.cards} onChange={(e) => onChange({ ...value, cards: e.target.value as AppLook["cards"] })}>
            <option value="colourful">A different colour each</option><option value="soft">Soft colours</option><option value="academy">Plain, with the academy&apos;s colour</option>
          </select>
        </Field>
        <Field id="look-font" label="Lettering">
          <select id="look-font" className={inputClass} value={value.font} onChange={(e) => onChange({ ...value, font: e.target.value as AppLook["font"] })}>
            <option value="clean">Clean: slim and modern</option><option value="stage">Stage: wide and bold headings</option><option value="friendly">Friendly: rounded headings</option>
          </select>
        </Field>
        <Field id="look-size" label="Text size">
          <select id="look-size" className={inputClass} value={value.size} onChange={(e) => onChange({ ...value, size: e.target.value as AppLook["size"] })}>
            <option value="small">Small</option><option value="normal">Normal</option><option value="large">Large</option>
          </select>
        </Field>
      </div>
    </Card>
  );
}
