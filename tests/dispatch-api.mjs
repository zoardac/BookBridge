// Run the actual request handlers against a local, in-memory PostgREST fixture.
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
const original = {
  id: crypto.randomUUID(),
  revision: 0,
  stage: "pending",
  queued_at: null,
  auto_ticket: null,
  loan: null,
  loan_due: null,
  shared_at: null,
  child: "Orri",
  title: "Test title",
  author: "Test author",
  media: "123",
  availability: "available",
};
let row, authenticated;
function query() {
  const predicates = [];
  let updates;
  return {
    select() {
      return this;
    },
    eq(k, v) {
      predicates.push((r) => r[k] === v);
      return this;
    },
    in(k, values) {
      predicates.push((r) => values.includes(r[k]));
      return this;
    },
    is(k, v) {
      return this.eq(k, v);
    },
    not(k, op, v) {
      assert.equal(op, "is");
      predicates.push((r) => r[k] !== v);
      return this;
    },
    gt(k, v) {
      predicates.push((r) => r[k] > v);
      return this;
    },
    order() {
      return this;
    },
    limit() {
      return this;
    },
    update(delta) {
      updates = delta;
      return this;
    },
    async maybeSingle() {
      if (!predicates.every((fn) => fn(row))) return { data: null };
      if (updates) Object.assign(row, updates);
      return { data: structuredClone(row) };
    },
  };
}
const handlers = registerHooks({
  resolve(specifier, ctx, next) {
    if (specifier === "../../../lib/server")
      return { url: "mock:server", shortCircuit: true };
    if (specifier.startsWith("../../../lib/"))
      return next(specifier + ".ts", ctx);
    return next(specifier, ctx);
  },
  load(url, ctx, next) {
    if (url !== "mock:server") return next(url, ctx);
    return {
      format: "module",
      shortCircuit: true,
      source:
        "export const machine=()=>globalThis.mobile.allowed(), family=()=>globalThis.mobile.allowed(), db=()=>({from:globalThis.mobile.query}), reply=Response.json.bind(Response), fail=(status=400)=>new Response(null,{status});",
    };
  },
});
globalThis.mobile = { allowed: () => authenticated, query };
const books = await import("../app/api/books/route.ts");
const dispatch = await import("../app/api/dispatch/route.ts");
const sync = await import("../app/api/sync/route.ts");
handlers.deregister();
const patch = (changes) =>
  books.PATCH(
    new Request("https://example.org/api/books", {
      method: "PATCH",
      body: JSON.stringify({
        id: row.id,
        stage: "pending",
        revision: row.revision,
        ...changes,
      }),
    }),
  );
const poll = () =>
  books.GET(new Request("https://example.org/api/books?pickup=1"));
const claim = (ticket) =>
  dispatch.POST(
    new Request("https://example.org/api/dispatch", {
      method: "POST",
      body: JSON.stringify(ticket),
    }),
  );
test("Family-only approval, canceled pickup, single winner under contention", async () => {
  row = { ...original };
  authenticated = false;
  assert.equal((await poll()).status, 403);
  assert.equal((await patch({ intent: "auto" })).status, 403);
  authenticated = true;
  assert.equal((await patch({ intent: "auto" })).status, 200);
  const canceled = await (await poll()).json();
  assert.ok(canceled.ticket);
  await patch({});
  assert.equal((await claim(canceled)).status, 409);
  assert.equal((await patch({ intent: "auto" })).status, 200);
  const active = await (await poll()).json();
  assert.notEqual(active.ticket, canceled.ticket);
  const results = await Promise.all([claim(active), claim(active)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal(row.stage, "approved");
  assert.equal(row.auto_ticket, null);
  assert.equal((await claim(active)).status, 409);
});
test("Legacy approvals and expired tickets cannot be picked up", async () => {
  row = { ...original };
  authenticated = true;
  await patch({ intent: "queue" });
  assert.deepEqual(await (await poll()).json(), { empty: true });
  await patch({});
  await patch({ intent: "auto" });
  const old = await (await poll()).json();
  row.queued_at = "2020-01-01T00:00:00Z";
  assert.equal((await claim(old)).status, 409);
  assert.deepEqual(await (await poll()).json(), { empty: true });
});

test("Retry updates only unresolved, unqueued requests without issuing approval", async () => {
  const retry = () =>
    sync.PATCH(
      new Request("https://example.org/api/sync?unmatched=1", {
        method: "PATCH",
        body: JSON.stringify({
          id: original.id,
          revision: 0,
          availability: "available",
          media: "10643816",
          cover: null,
        }),
      }),
    );
  authenticated = false;
  assert.equal((await retry()).status, 401);
  authenticated = true;
  for (const stage of ["pending", "approved"]) {
    row = { ...original, stage, media: null, availability: "unknown" };
    assert.equal((await (await retry()).json()).ok, true);
    assert.equal(row.stage, stage);
    assert.equal(row.media, "10643816");
    assert.equal(row.auto_ticket, null);
    assert.equal(row.revision, 1);
  }
  for (const change of [
    { revision: 1 },
    { stage: "declined" },
    { stage: "borrowed" },
    { loan: "2026-12-28" },
    { availability: "available" },
    { queued_at: new Date().toISOString() },
    { auto_ticket: crypto.randomUUID() },
  ]) {
    row = { ...original, availability: "missing", ...change };
    assert.equal((await (await retry()).json()).ok, false);
    assert.equal(row.media, "123");
  }
});

test("Identifier retry stores incompatible media ID without creating a delivery", async()=>{
  authenticated=true;
  row={...original,media:null,availability:"unknown"};
  const res=await sync.PATCH(new Request("https://example.org/api/sync?unmatched=1",{method:"PATCH",body:JSON.stringify({id:row.id,revision:0,availability:"incompatible",media:"525299",cover:null})}));
  assert.equal((await res.json()).ok,true);
  assert.equal(row.media,"525299");
  assert.equal(row.availability,"incompatible");
  assert.equal(row.auto_ticket,null);
  assert.equal(row.stage,"pending");
  assert.notEqual((await patch({intent:"auto"})).status,200);
});
