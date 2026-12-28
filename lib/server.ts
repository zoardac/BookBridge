import { createClient } from "@supabase/supabase-js";
import { timingSafeEqual } from "node:crypto";
export const db = () =>
  createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
export const reply = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
export const fail = (status = 400) =>
  reply({ error: "Request failed" }, status);
function token(r: Request) {
  return /^Bearer (\S+)$/.exec(r.headers.get("authorization") || "")?.[1] || "";
}
export function machine(r: Request) {
  const key = Buffer.from(process.env.SYNC_SECRET || ""),
    supplied = Buffer.from(token(r));
  return (
    key.length >= 32 &&
    supplied.length === key.length &&
    timingSafeEqual(key, supplied)
  );
}
export async function family(r: Request) {
  if (!token(r)) return false;
  const {
    data: { user },
    error,
  } = await db().auth.getUser(token(r));
  const allowed = (process.env.FAMILY_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return !!(
    !error &&
    user?.email_confirmed_at &&
    user.app_metadata.provider === "google" &&
    allowed.includes(user.email!.toLowerCase())
  );
}
