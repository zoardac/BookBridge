import { z } from "zod";
export const stages = [
  "pending",
  "approved",
  "watch",
  "borrowed",
  "finished",
  "declined",
] as const;
export const availability = [
  "available",
  "waitlist",
  "missing",
  "unknown",
  "incompatible",
] as const;
export const status = z.enum(availability);
export const catalog = z
  .object({
    availability: status,
    media: z
      .string()
      .regex(/^\d{1,16}$/)
      .nullable(),
    cover: z
      .string()
      .max(550)
      .regex(
        /^https:\/\/(?:img\d+\.od-cdn\.com|m\.media-amazon\.com|images(?:-na)?\.ssl-images-amazon\.com|images\.amazon\.com)\/[^\s?#]+$/i,
      )
      .nullable(),
  })
  .refine(
    (x) => !["available", "waitlist"].includes(x.availability) || !!x.media,
  );
export const incoming = z
  .object({
    source: z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/),
    title: z.string().trim().min(1).max(200),
    author: z.string().trim().min(1).max(120),
    child: z.string().trim().min(1).max(60),
    cents: z.number().int().min(0).max(1000000),
    requested: z.iso.datetime(),
  })
  .and(catalog);
export type Stage = (typeof stages)[number];
export type Book = Omit<z.infer<typeof incoming>, "source"> & {
  id: string;
  stage: Stage;
  checked: string;
  revision: number;
  auto_ticket?: string | null;
  queued_at?: string | null;
  loan_due?: string | null;
  loan: string | null;
  shared_at?: string | null;
};
export const parentURL =
  "https://parents.amazon.com/settings/add-content?isChildSelected=false";
export function needsSharing(b: Book) {
  return b.stage === "borrowed" && !b.shared_at && !expired(b);
}
export function checkoutURL(b: Book) {
  return b.media && b.availability === "available" && !b.loan ? link(b) : null;
}
export function change(b: Book, stage: Stage, now: string, shared?: boolean) {
  const active = stage === "borrowed" || stage === "finished";
  if (
    shared !== undefined &&
    (!b.loan || b.stage !== "borrowed" || stage !== "borrowed")
  )
    throw Error("A confirmed loan is required to update sharing.");
  return {
    stage,
    revision: b.revision + 1,
    loan: active ? b.loan || now : null,
    shared_at:
      !active || shared === false ? null : b.shared_at || (shared ? now : null),
  };
}
export function savings(books: Book[]) {
  const seen = new Set<string>();
  return books.reduce((total, b) => {
    const key = JSON.stringify([b.title, b.author]).toLowerCase();
    if (!b.loan || seen.has(key)) return total;
    seen.add(key);
    return total + b.cents;
  }, 0);
}
export const money = (c: number) => "$" + (c / 100).toFixed(2);
export function link(b: Book) {
  return (
    "https://reads.overdrive.com/" +
    (b.media
      ? "media/" + b.media
      : "search?query=" +
        encodeURIComponent(
          b.title.replace(/\s+\([^)]+ Graphic Novel #\d+\)$/i, ""),
        ))
  );
}

export const loansURL = "https://reads.overdrive.com/account/loans";
export function centralDate(now = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}
export function remaining(b: Book, today = centralDate()) {
  return b.loan && b.loan_due
    ? (Date.parse(b.loan_due) - Date.parse(today)) / 86400000
    : null;
}
export function countdown(days: number | null) {
  if (days === null) return "Due date unknown";
  if (days < 0) return "Expired";
  if (days === 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  return days + " days left";
}
export function canQueue(b: Book) {
  return (
    b.child === "Orri" &&
    !b.queued_at &&
    ["pending", "watch"].includes(b.stage) &&
    !!checkoutURL(b)
  );
}
export function expired(b: Book, today = centralDate()) {
  return (remaining(b, today) ?? 0) < 0;
}
