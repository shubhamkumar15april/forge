import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import wasmUrl from "@lottiefiles/dotlottie-web/dotlottie-player.wasm?url";
import type { LucideIcon } from "lucide-react";
import type { AppMotion } from "@/lib/student-app/config";
import confetti from "./animations/confetti.lottie?url";
import hearts from "./animations/hearts.lottie?url";
import music from "./animations/music.lottie?url";
import pulse from "./animations/pulse.lottie?url";
import sparkles from "./animations/sparkles.lottie?url";
import spotlight from "./animations/spotlight.lottie?url";
import { useFile } from "./lib/files";
import { useStill } from "./lib/theme";

const BUILT_IN: Record<string, string> = { confetti, hearts, music, pulse, sparkles, spotlight };

/** A decorative Lottie animation. Draws nothing when the student prefers less motion. */
export function Animation({ name, loop = true, speed = 1, className, onDone }: {
  name: string; loop?: boolean; speed?: number; className?: string; onDone?: () => void;
}) {
  const still = useStill();
  const canvas = useRef<HTMLCanvasElement>(null);
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; }, [onDone]);
  const uploaded = useFile(BUILT_IN[name] || still ? null : name);
  const src = BUILT_IN[name] ?? uploaded;

  useEffect(() => {
    if (still) { done.current?.(); return; }
    if (src === null) { done.current?.(); return; }
    if (!src || !canvas.current) return;
    const target = canvas.current;
    let active = true;
    let player: { destroy: () => void } | null = null;
    void import("@lottiefiles/dotlottie-web").then(async ({ DotLottie }) => {
      const data = await (await fetch(src)).arrayBuffer();
      if (!active) return;
      DotLottie.setWasmUrl(new URL(wasmUrl, location.href).href);
      const instance = new DotLottie({
        canvas: target, data, loop, speed, autoplay: true, renderConfig: { autoResize: true, freezeOnOffscreen: true },
      });
      instance.addEventListener("complete", () => { if (!loop) done.current?.(); });
      instance.addEventListener("loadError", () => done.current?.());
      player = instance;
    }).catch(() => done.current?.());
    return () => { active = false; player?.destroy(); };
  }, [src, loop, speed, still]);

  if (still || !src) return null;
  return <canvas ref={canvas} className={className} aria-hidden="true" />;
}

export const SPEED: Record<AppMotion["speed"], number> = { slow: 0.7, normal: 1, fast: 1.4 };

export function Picture({ source, className, alt = "" }: { source: string; className?: string; alt?: string }) {
  const url = useFile(source);
  const [failed, setFailed] = useState<string | null>(null);
  if (!url || failed === url) return null;
  return <img src={url} alt={alt} className={className} draggable={false} onError={() => setFailed(url)} />;
}

export function Section({ title, action, motion, index, children }: {
  title: string; action?: ReactNode; motion: AppMotion; index: number; children: ReactNode;
}) {
  return (
    <section className={`section enter-${motion.entrance}`} style={{ "--i": index, "--speed": 1 / SPEED[motion.speed] } as CSSProperties}>
      {title || action ? <div className="section-head"><h2>{title}</h2>{action}</div> : null}
      {children}
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

/** A whole screen with nothing on it yet: what will be here, and what to do. */
export function EmptyScreen({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return <div className="empty tall"><Icon size={40} strokeWidth={1.5} aria-hidden="true" /><b>{title}</b><p>{children}</p></div>;
}

/** Progress counted in eights, as dancers do. */
export function Beats({ value, label }: { value: number; label: string }) {
  const on = value <= 0 ? 0 : Math.min(8, Math.max(1, Math.round(value * 8)));
  return <div className="beats" role="img" aria-label={label}>{Array.from({ length: 8 }, (_, i) => <i key={i} className={i < on ? "on" : undefined} />)}</div>;
}

export const initials = (name: string) => name.split(/\s+/).map((part) => part[0] ?? "").slice(0, 2).join("").toUpperCase();


export function DateTile({ day, month }: { day: string; month: string }) {
  return <span className="date-tile" aria-hidden="true"><b>{day}</b>{month}</span>;
}
