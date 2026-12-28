import { db, family, fail, reply } from "../../../lib/server";
import { stages, change } from "../../../lib/model";
import { z } from "zod";
const fields =
  "id,title,author,child,cents,requested,checked,availability,media,cover,stage,loan,loan_due,shared_at,revision";
export async function GET(r: Request) {
  if (!(await family(r))) return fail(403);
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
      due: z.iso.date().optional(),
      shared: z.boolean().optional(),
    })
    .safeParse(await r.json().catch(() => null));
  if (!input.success) return fail();
  const { id, revision, stage, shared, due } = input.data;
  if (due && (stage !== "borrowed" || shared !== undefined)) return fail();
  const client = db();
  const { data: b } = await client
    .from("books")
    .select("*")
    .eq("id", id)
    .eq("revision", revision)
    .maybeSingle();
  if (!b) return fail(409);
  if (
    shared !== undefined &&
    (!b.loan || b.stage !== "borrowed" || stage !== "borrowed")
  )
    return fail();
  const { data, error } = await client
    .from("books")
    .update({
      ...change(b, stage, new Date().toISOString(), shared),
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
