import { db, fail, reply } from "../../../lib/server";
import { approvalWindow, eligibleForPickup } from "../../../lib/dispatch";
import { z } from "zod";

// This endpoint only consumes an existing approval. It cannot issue one.
// The extension takes the book identity directly from the server response.
export async function POST(request: Request) {
  const input = z
    .object({ ticket: z.uuid(), revision: z.number().int().nonnegative() })
    .strict()
    .safeParse(await request.json().catch(() => null));
  if (!input.success) return fail();
  const { ticket, revision } = input.data;
  const client = db();
  const { data: b, error } = await client
    .from("books")
    .select(
      "id,title,author,child,stage,availability,media,loan,auto_ticket,queued_at",
    )
    .eq("auto_ticket", ticket)
    .eq("revision", revision)
    .maybeSingle();
  if (error) return fail(500);
  if (!b || !eligibleForPickup(b)) return fail(409);
  const { data, error: writeError } = await client
    .from("books")
    .update({ auto_ticket: null, stage: "approved", revision: revision + 1 })
    .eq("id", b.id)
    .eq("revision", revision)
    .eq("auto_ticket", ticket)
    .eq("stage", "pending")
    .eq("child", "Orri")
    .eq("availability", "available")
    .eq("media", b.media)
    .is("loan", null)
    .gt("queued_at", new Date(Date.now() - approvalWindow).toISOString())
    .select("id,title,author,child,stage,media,revision")
    .maybeSingle();
  return writeError ? fail(500) : data ? reply(data) : fail(409);
}
