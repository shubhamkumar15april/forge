import { useEffect, useRef } from "react";
import { ArrowUpRight, ChevronRight, Moon, RefreshCw, Smartphone, Sun, X } from "lucide-react";
import type { AppMenuItem, ThemeChoice } from "@/lib/student-app/config";
import { ICONS } from "./icons";
import { ago } from "./lib/dates";
import { isPreview } from "./lib/mode";
import { hrefFor, targetHref, type Screen } from "./lib/route";
import { chooseTheme, sync, type AppData } from "./lib/store";
import { Logo } from "./sign-in";

const THEMES: { key: ThemeChoice; label: string; icon: typeof Sun }[] = [
  { key: "light", label: "Light", icon: Sun },
  { key: "dark", label: "Dark", icon: Moon },
  { key: "system", label: "Auto", icon: Smartphone },
];

export function ThemePicker({ value }: { value: ThemeChoice }) {
  return (
    <div className="themes" role="group" aria-label="Colours">
      {THEMES.map(({ key, label, icon: Icon }) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => chooseTheme(key)}><Icon size={16} aria-hidden="true" />{label}</button>
      ))}
    </div>
  );
}

/** The slide-out menu. A modal dialog, so focus stays inside and Escape closes it. */
export function SideMenu({ open, onClose, data, items, screen, theme }: {
  open: boolean; onClose: () => void; data: AppData; items: AppMenuItem[]; screen: Screen; theme: ThemeChoice;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const box = dialog.current;
    if (!box) return;
    if (open && !box.open) box.showModal();
    if (!open && box.open) box.close();
  }, [open]);
  return (
    <dialog ref={dialog} className="drawer" aria-label="Menu" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="drawer-body">
        <button type="button" className="icon-button" aria-label="Close menu" onClick={onClose}><X size={24} aria-hidden="true" /></button>
        <div className="drawer-brand"><Logo brand={data.brand} /><span className="display">{data.brand?.name}</span></div>
        <nav aria-label="Main">
          {items.filter((item) => item.visible).map((item) => {
            const Icon = ICONS[item.icon];
            const link = targetHref(item.target);
            return (
              <a key={item.target + item.label} href={link.href} onClick={onClose} aria-current={!link.outside && link.href === hrefFor(screen) ? "page" : undefined}
                {...(link.outside ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
                <Icon size={22} aria-hidden="true" /><span>{item.label}</span>{link.outside ? <ArrowUpRight size={18} aria-hidden="true" /> : <ChevronRight size={18} aria-hidden="true" />}
              </a>
            );
          })}
        </nav>
        <div className="drawer-foot">
          <ThemePicker value={theme} />
          {!isPreview() ? (
            <button type="button" className="refresh" disabled={data.syncing} onClick={() => void sync({ manual: true })}>
              <RefreshCw size={16} aria-hidden="true" className={data.syncing ? "spin" : ""} />
              {data.syncing ? "Updating…" : <>Refresh{data.syncedAt ? <small>Updated {ago(data.syncedAt)}</small> : null}</>}
            </button>
          ) : null}
        </div>
      </div>
    </dialog>
  );
}
