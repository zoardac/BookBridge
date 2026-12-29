import { db, machine, fail, reply } from "../../../lib/server";
import { incoming, catalog } from "../../../lib/model";
import { z } from "zod";
export async function POST(r: Request) {
  if (!machine(r)) return fail(401);
  const item = incoming.safeParse(await r.json().catch(() => null));
  if (!item.success) return fail();
  const { error } = await db().rpc("ingest_book", { b: item.data });
  return error ? fail(500) : reply({ ok: true });
}
export async function GET(r: Request) {
  if (!machine(r)) return fail(401);
  if (new URL(r.url).searchParams.get("unmatched") === "1") {
    const { data, error } = await db()
      .from("books")
      .select("id,source,title,author,availability,revision,stage,media")
      .in("stage", ["pending", "approved"])
      .in("availability", ["unknown", "missing"])
      .is("loan", null)
      .is("queued_at", null)
      .is("auto_ticket", null)
      .order("checked")
      .limit(5);
    return error ? fail(500) : reply(data);
  }
  if (new URL(r.url).searchParams.get("loans") === "1") {
    const { data, error } = await db()
      .from("books")
      .select("id,title,child,loan_due,loan,shared_at,queued_at,stage")
      .in("stage", ["borrowed", "finished"])
      .not("loan", "is", null)
      .order("loan", { ascending: false });
    return error ? fail(500) : reply(data);
  }
  const { data, error } = await db()
    .from("books")
    .select("id,source,title,author,availability,revision,child,cents,media")
    .eq("stage", "watch")
    .order("checked")
    .limit(20);
  return error ? fail(500) : reply(data);
}
export async function PATCH(r: Request) {
  if (!machine(r)) return fail(401);
  const parsed = catalog
    .and(z.object({ id: z.uuid(), revision: z.number().int() }))
    .safeParse(await r.json().catch(() => null));
  if (!parsed.success) return fail();
  const { id, revision, availability, media, cover } = parsed.data;
  if (new URL(r.url).searchParams.get("unmatched") === "1") {
    const { data, error } = await db()
      .from("books")
      .update({
        ...(media
          ? { availability, media, cover: cover || undefined }
          : {}),
        checked: new Date().toISOString(),
        revision: revision + 1,
      })
      .eq("id", id)
      .eq("revision", revision)
      .in("stage", ["pending", "approved"])
      .in("availability", ["unknown", "missing"])
      .is("loan", null)
      .is("queued_at", null)
      .is("auto_ticket", null)
      .select("id")
      .maybeSingle();
    return error ? fail(500) : reply({ ok: !!data });
  }
  if (new URL(r.url).searchParams.has("loans")) return fail();
  const { data, error } = await db()
    .from("books")
    .update({
      ...(media
        ? {
            ...(availability === "unknown" ? {} : { availability }),
            media,
            cover: cover || undefined,
          }
        : {}),
      checked: new Date().toISOString(),
      revision: revision + 1,
    })
    .eq("stage", "watch")
    .eq("id", id)
    .eq("revision", revision)
    .select("id")
    .maybeSingle();
  return error ? fail(500) : reply({ ok: !!data });
}
