import { db, family, fail, reply } from "../../../lib/server";
import { stages, change, canQueue, expired } from "../../../lib/model";
import { approvalWindow } from "../../../lib/dispatch";
import { z } from "zod";
const fields =
  "id,title,author,child,cents,requested,checked,availability,media,cover,stage,loan,loan_due,queued_at,auto_ticket,shared_at,revision";
export async function GET(r: Request) {
  if (!(await family(r))) return fail(403);
  if (new URL(r.url).searchParams.get("pickup") === "1") {
    const { data, error } = await db()
      .from("books")
      .select("auto_ticket,revision")
      .not("auto_ticket", "is", null)
      .eq("stage", "pending")
      .eq("child", "Orri")
      .eq("availability", "available")
      .not("media", "is", null)
      .is("loan", null)
      .gt("queued_at", new Date(Date.now() - approvalWindow).toISOString())
      .order("queued_at")
      .limit(1)
      .maybeSingle();
    return error
      ? fail(500)
      : reply(
          data
            ? { ticket: data.auto_ticket, revision: data.revision }
            : { empty: true },
        );
  }
  const { data, error } = await db()
    .from("books")
    .select(fields)
    .order("requested", { ascending: false });
  return error ? fail(500) : reply(data);
}
export async function PATCH(r: Request) {
  if (!(await family(r))) return fail(403);
  const input = z
    .object({
      id: z.uuid(),
      revision: z.number().int(),
      stage: z.enum(stages),
      intent: z.enum(["queue", "rewatch", "date", "auto"]).optional(),
      due: z.iso.date().optional(),
      shared: z.boolean().optional(),
    })
    .safeParse(await r.json().catch(() => null));
  if (!input.success) return fail();
  const { id, revision, stage, shared, due, intent } = input.data;
  if (
    due &&
    ((stage !== "borrowed" && intent !== "date") || shared !== undefined)
  )
    return fail();
  const client = db();
  const { data: b } = await client
    .from("books")
    .select("*")
    .eq("id", id)
    .eq("revision", revision)
    .maybeSingle();
  if (!b) return fail(409);
  if (intent && shared !== undefined) return fail();
  if (
    (intent === "auto" || intent === "queue") &&
    (stage !== "pending" || !canQueue(b) || due)
  )
    return fail();
  if (
    intent === "date" &&
    (!b.loan ||
      !due ||
      stage !== b.stage ||
      !["borrowed", "finished"].includes(stage))
  )
    return fail();
  if (intent === "rewatch") {
    if (!expired(b) || stage !== "watch" || due) return fail();
    const { data, error } = await client
      .from("books")
      .insert({
        source: "rewatch:" + id,
        title: b.title,
        author: b.author,
        child: b.child,
        cents: b.cents,
        media: b.media,
        cover: b.cover,
        stage: "watch",
        availability: "unknown",
        requested: new Date().toISOString(),
      })
      .select(fields)
      .single();
    return error ? fail(error.code === "23505" ? 409 : 500) : reply(data);
  }
  if (shared && expired(b)) return fail(409);
  if (
    shared !== undefined &&
    (!b.loan || b.stage !== "borrowed" || stage !== "borrowed")
  )
    return fail();
  const { data, error } = await client
    .from("books")
    .update({
      ...change(b, stage, new Date().toISOString(), shared),
      auto_ticket: intent === "auto" ? crypto.randomUUID() : null,
      queued_at:
        intent === "queue" || intent === "auto"
          ? new Date().toISOString()
          : ["approved", "borrowed", "finished"].includes(stage)
            ? b.queued_at
            : null,
      loan_due: ["borrowed", "finished"].includes(stage)
        ? (due ?? b.loan_due)
        : null,
    })
    .eq("id", id)
    .eq("revision", revision)
    .select(fields)
    .maybeSingle();
  return error ? fail(500) : data ? reply(data) : fail(409);
}
