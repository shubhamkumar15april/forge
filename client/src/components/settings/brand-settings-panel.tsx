"use client";

import { useId, useRef, useState } from "react";
import { ImagePlus, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { useBrand } from "@/lib/brand/brand-context";
import { useCustomization } from "@/lib/customization/preferences";
import { compressLogo, extractLogoSeeds, readLogoPixels } from "@/lib/theme/logo-palette";

const ACCEPTED = "image/png,image/jpeg,image/webp,image/svg+xml";
const MAX_SOURCE_BYTES = 8 * 1024 * 1024;

/**
 * Academy-wide brand: name, tagline and logo. Uploading a logo also picks its
 * colours and switches this device to the matching theme; everyone else on the
 * default theme follows automatically.
 */
export function BrandSettingsPanel({ canEdit }: { canEdit: boolean }) {
  const { brand, updateBrand } = useBrand();
  const { updatePrefs } = useCustomization();
  const [name, setName] = useState<string | null>(null);
  const [tagline, setTagline] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const nameId = useId();
  const taglineId = useId();

  const nameValue = name ?? brand.name;
  const taglineValue = tagline ?? brand.tagline;
  const dirty = (name !== null && name.trim() !== brand.name) || (tagline !== null && tagline.trim() !== brand.tagline);

  async function run(task: () => Promise<string>) {
    setBusy(true);
    setMessage(null);
    try {
      setMessage({ tone: "ok", text: await task() });
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "Could not save the brand." });
    } finally {
      setBusy(false);
    }
  }

  async function onLogo(file: File | undefined) {
    if (!file) return;
    if (!ACCEPTED.split(",").includes(file.type)) {
      setMessage({ tone: "error", text: "Choose a PNG, JPEG, WebP or SVG logo." });
      return;
    }
    if (file.size > MAX_SOURCE_BYTES) {
      setMessage({ tone: "error", text: "That file is over 8 MB. Export a smaller logo." });
      return;
    }
    await run(async () => {
      const [logoDataUrl, pixels] = await Promise.all([compressLogo(file), readLogoPixels(file)]);
      const palette = extractLogoSeeds(pixels);
      await updateBrand({ logoDataUrl, palette });
      updatePrefs((prev) => ({ ...prev, accentPreset: "logo" }));
      return palette.length
        ? "Logo saved. The theme now uses colours from your logo."
        : "Logo saved. No strong colours were found, so the theme stays as it is.";
    });
  }

  return (
    <section aria-labelledby="brand-heading" className="space-y-4 border-t border-[var(--color-border)] pt-5">
      <div>
        <h3 id="brand-heading" className="text-sm font-semibold">Academy brand</h3>
        <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
          One name and logo for every branch. {canEdit ? "Only super admins can change it." : "Your super admin manages this."}
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-[auto_minmax(0,1fr)]">
        <div className="flex flex-col items-center gap-2">
          <div className="grid size-24 place-items-center overflow-hidden rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-subtle)]">
            {brand.logoDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- small data URL, no optimisation needed
              <img src={brand.logoDataUrl} alt={`${brand.name} logo`} className="max-h-full max-w-full object-contain" />
            ) : (
              <span className="font-display text-2xl font-bold text-[var(--color-accent-text)]" aria-hidden="true">
                {brand.shortName.slice(0, 2).toUpperCase()}
              </span>
            )}
          </div>
          {canEdit ? (
            <div className="flex gap-1">
              <input
                ref={fileRef}
                type="file"
                accept={ACCEPTED}
                className="sr-only"
                aria-label="Upload logo"
                data-testid="brand-logo-input"
                onChange={(event) => {
                  void onLogo(event.currentTarget.files?.[0]);
                  event.currentTarget.value = "";
                }}
              />
              <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => fileRef.current?.click()}>
                {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <ImagePlus className="size-3.5" aria-hidden="true" />}
                {brand.logoDataUrl ? "Replace" : "Upload logo"}
              </Button>
              {brand.logoDataUrl ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  aria-label="Remove logo"
                  onClick={() => void run(async () => {
                    await updateBrand({ logoDataUrl: null, palette: [] });
                    return "Logo removed.";
                  })}
                >
                  <Trash2 className="size-3.5" aria-hidden="true" />
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="space-y-3">
          <div>
            <label htmlFor={nameId} className="mb-1 block text-xs font-semibold">Academy name</label>
            <input
              id={nameId}
              value={nameValue}
              maxLength={60}
              disabled={!canEdit}
              onChange={(event) => setName(event.target.value)}
              className="field disabled:opacity-70"
            />
          </div>
          <div>
            <label htmlFor={taglineId} className="mb-1 block text-xs font-semibold">Tagline</label>
            <input
              id={taglineId}
              value={taglineValue}
              maxLength={80}
              disabled={!canEdit}
              onChange={(event) => setTagline(event.target.value)}
              className="field disabled:opacity-70"
            />
          </div>
          {brand.palette.length ? (
            <div className="flex items-center gap-2 text-xs text-[var(--color-text-secondary)]">
              <span>Colours found in logo:</span>
              {brand.palette.map((color) => (
                <span key={color} title={color} className="size-4 rounded-full border border-[var(--color-border-strong)]" style={{ backgroundColor: color }} />
              ))}
            </div>
          ) : null}
          {canEdit ? (
            <Button
              type="button"
              size="sm"
              disabled={busy || !dirty || !nameValue.trim()}
              onClick={() => void run(async () => {
                const next = await updateBrand({ name: nameValue.trim(), shortName: nameValue.trim().slice(0, 24), tagline: taglineValue.trim() });
                setName(null);
                setTagline(null);
                return `Saved. Everyone now sees "${next.name}".`;
              })}
            >
              Save brand
            </Button>
          ) : null}
          <Notice tone={message?.tone === "ok" ? "success" : "error"}>{message?.text}</Notice>
        </div>
      </div>
    </section>
  );
}
