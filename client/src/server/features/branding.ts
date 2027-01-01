import "server-only";
import { owners } from "../domain/access";
import { json, string } from "../api/input";
import { etag, identify, matchVersion, type Context, type Route } from "../api/context";
import { invalid, missing } from "../api/problem";
import { audit } from "../services/audit";

/** Matches the database check: a small browser-compressed raster logo. */
export const MAX_LOGO_DATA_URL_LENGTH = 131_072;
const LOGO_PATTERN = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const HEX = /^#[0-9A-F]{6}$/;

export type Brand = {
  name: string;
  shortName: string;
  tagline: string;
  logoDataUrl: string | null;
  palette: string[];
  version: number;
  updatedAt: string;
};

export const brandProjection = `name, short_name AS "shortName", tagline, logo_data_url AS "logoDataUrl", palette, version, updated_at AS "updatedAt"`;

export function brandInput(body: Record<string, unknown>, current: Brand) {
  const name = body.name == null ? current.name : string(body.name, "name", 60).trim();
  if (!name) invalid("Brand name is required.");
  const shortName = body.shortName == null ? (body.name == null ? current.shortName : name.slice(0, 24)) : string(body.shortName, "shortName", 24).trim();
  if (!shortName) invalid("Short name is required.");
  const tagline = body.tagline == null ? current.tagline : typeof body.tagline === "string" && body.tagline.length <= 80
    ? body.tagline.trim() : invalid("tagline must be at most 80 characters.");
  let logoDataUrl = current.logoDataUrl;
  if (body.logoDataUrl === null) logoDataUrl = null;
  else if (body.logoDataUrl !== undefined) {
    if (typeof body.logoDataUrl !== "string" || body.logoDataUrl.length > MAX_LOGO_DATA_URL_LENGTH || !LOGO_PATTERN.test(body.logoDataUrl)) {
      invalid("Logo must be a PNG, JPEG or WebP image under 96 KB. The app shrinks it for you before upload.");
    }
    logoDataUrl = body.logoDataUrl;
  }
  let palette = current.palette;
  if (body.palette !== undefined) {
    if (!Array.isArray(body.palette) || body.palette.length > 3) invalid("palette must have at most three colours.");
    palette = body.palette.map((value) => {
      const hex = typeof value === "string" ? value.toUpperCase() : "";
      if (!HEX.test(hex)) invalid("palette colours must be hex like #5B4FD6.");
      return hex;
    });
  }
  if (logoDataUrl === null && body.palette === undefined) palette = [];
  return { name, shortName, tagline, logoDataUrl, palette };
}

async function readBrand(context: Context, lock = false): Promise<Brand> {
  const brand = await context.db.one<Brand>(`SELECT ${brandProjection} FROM forge.brand_settings WHERE id=1${lock ? " FOR UPDATE" : ""}`);
  if (!brand) missing("Brand settings are missing. Run the latest database migration.");
  return brand;
}

async function getBrand(context: Context) {
  const brand = await readBrand(context);
  etag(context, brand.version);
  // Public and identical for everyone, so browsers may reuse it briefly.
  context.headers.set("Cache-Control", "public, max-age=60, stale-while-revalidate=600");
  return brand;
}

async function putBrand(context: Context) {
  const actor = identify(context);
  const body = await json(context, 196_608);
  return context.db.transaction(async () => {
    const current = await readBrand(context, true);
    matchVersion(context, current.version);
    const next = brandInput(body, current);
    const saved = await context.db.one<Brand>(`
      UPDATE forge.brand_settings SET name=$1, short_name=$2, tagline=$3, logo_data_url=$4, palette=$5::text[],
        version=version+1, updated_by=$6, updated_at=now()
      WHERE id=1 RETURNING ${brandProjection}
    `, [next.name, next.shortName, next.tagline, next.logoDataUrl, next.palette, actor.userId]);
    if (!saved) missing("Brand settings are missing.");
    await audit(context, "brand.updated", "brand", "1", {
      name: next.name, logoChanged: next.logoDataUrl !== current.logoDataUrl,
    });
    etag(context, saved.version);
    return saved;
  });
}

export const brandingRoutes: Route[] = [
  { method: "GET", path: "/branding", access: "public", handler: getBrand },
  { method: "PUT", path: "/branding", access: owners, handler: putBrand },
];
