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
  loan: string | null;
};
export function change(b: Book, stage: Stage, now: string) {
  return {
    stage,
    revision: b.revision + 1,
    loan: stage === "borrowed" || stage === "finished" ? b.loan || now : null,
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
      : "search?query=" + encodeURIComponent(b.title))
  );
}
