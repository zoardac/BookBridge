import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { PGlite } from "@electric-sql/pglite";
import { eligibleForPickup, approvalWindow } from "../lib/dispatch.ts";
const now = Date.now();
const row = {
  id: crypto.randomUUID(),
  revision: 1,
  stage: "pending",
  title: "Test",
  author: "Writer",
  child: "Orri",
  media: "123",
  availability: "available",
  loan: null,
  auto_ticket: crypto.randomUUID(),
  queued_at: new Date(now).toISOString(),
};
test("Only fresh, intentional deliveries for a matched Kindle book qualify", () => {
  assert(eligibleForPickup(row, now));
  for (const bad of [
    { auto_ticket: null },
    { queued_at: null },
    { child: "Other" },
    { media: "" },
    { stage: "approved" },
    { loan: "today" },
    { availability: "waitlist" },
    { queued_at: new Date(now - approvalWindow).toISOString() },
  ])
    assert(!eligibleForPickup({ ...row, ...bad }, now));
});
test("Migration keeps old approvals manual and a ticket is consumed at most once", async () => {
  const db = new PGlite();
  try {
    await db.exec(
      "create role anon;create role authenticated;create role service_role bypassrls;",
    );
    for (const file of ["setup", "loans"])
      await db.exec(readFileSync("supabase/" + file + ".sql", "utf8"));
    await db.exec(
      "insert into books(source,title,author,child,cents,requested,availability,queued_at) values ('one','Test','Writer','Orri',499,now(),'available',now())",
    );
    for (let n = 0; n < 2; n++)
      await db.exec(readFileSync("supabase/mobile.sql", "utf8"));
    assert.equal(
      (await db.query("select auto_ticket from books")).rows[0].auto_ticket,
      null,
    );
    await db.query("update books set auto_ticket=$1", [row.auto_ticket]);
    const claim = () =>
      db.query(
        "update books set stage='approved',revision=revision+1,auto_ticket=null where stage='pending' and auto_ticket=$1 and revision=0 returning id",
        [row.auto_ticket],
      );
    const results = await Promise.all([claim(), claim()]);
    assert.equal(results.flatMap((r) => r.rows).length, 1);
  } finally {
    await db.close();
  }
});
function receiver({
  enabled = true,
  stale = false,
  confirmed = true,
  child = "Orri",
} = {}) {
  let send,
    checks = 0,
    claims = 0;
  const state = {},
    nav = [],
    saves = [];
  const browser = {
    storage: {
      local: { get: async () => ({ autoDelivery: enabled }) },
      session: {
        get: async () => structuredClone(state),
        set: async (v) => Object.assign(state, structuredClone(v)),
        remove: async (k) => delete state[k],
      },
    },
    tabs: {
      create: async () => ({ id: 5 }),
      update: async (id, u) => nav.push(u),
      reload: async () => {},
      sendMessage: async (id, m) => {
        if (m.action === "pickup") {
          checks++;
          return { ticket: row.auto_ticket, revision: 1 };
        }
        if (m.action === "confirmPickup") return { confirmed };
        if (m.op === "save") {
          saves.push(m.action);
          return m.revision + 1;
        }
      },
    },
    alarms: { create() {}, clear() {}, onAlarm: { addListener() {} } },
    runtime: {
      onMessage: {
        addListener(fn) {
          send = fn;
        },
      },
    },
  };
  const fetch = async (url, opts) => {
    claims++;
    if (stale || claims > 1) return { status: 409 };
    return {
      ok: true,
      json: async () => ({ ...row, stage: "approved", revision: 2, child }),
    };
  };
  vm.runInNewContext(readFileSync("extension/background.js", "utf8"), {
    browser,
    crypto,
    URL,
    fetch,
    AbortSignal,
  });
  const msg = (
    id,
    op,
    extra = {},
    url = "https://bookbridge-gilt.vercel.app/",
    openerTabId,
  ) => send({ op, ...extra }, { tab: { id, openerTabId }, frameId: 0, url });
  return { state, msg, nav, saves, counts: () => [checks, claims] };
}
test("Disabled, canceled, unconfirmed and mismatched jobs never launch a tab", async () => {
  for (const opts of [
    { enabled: false },
    { stale: true },
    { confirmed: false },
    { child: "Other" },
  ]) {
    const r = receiver(opts);
    await r.msg(1, "poll");
    assert.equal(r.nav.length, 0);
    if (opts.enabled === false) assert.deepEqual(r.counts(), [0, 0]);
  }
});
test("Two dashboards, one checkout, no automatic retry after interruption", async () => {
  const r = receiver();
  await Promise.all([r.msg(1, "poll"), r.msg(2, "poll")]);
  assert.equal(r.nav.length, 1);
  assert.deepEqual(r.counts(), [1, 1]);
  await r.msg(1, "stop");
  delete r.state.lastPoll;
  await r.msg(2, "poll");
  assert.equal(r.nav.length, 1);
  assert.equal(r.state.job, undefined);
});
test("Mobile pickup through confirmed Amazon Kids sharing, using simulated pages", async () => {
  const r = receiver();
  assert.equal(await r.msg(1, "poll"), "active");
  const reads = "https://reads.overdrive.com/media/123",
    kindle = "https://www.amazon.com/kindle-dbs/",
    kids = "https://parents.amazon.com/settings/add-content";
  const msg = (id, url, op, fields = {}, opener) =>
    r.msg(id, op, fields, url, opener);
  const claim = await msg(5, reads, "claim");
  assert.equal(claim.title, "Test");
  const loan = { ...claim, due: "2027-01-18" };
  await msg(5, reads, "loan", loan);
  await msg(5, reads, "advance", loan);
  for (const [id, url, opener] of [
    [6, kindle + "redeem", 5],
    [6, kindle + "thankYouPage"],
    [5, kids],
    [5, kids],
  ]) {
    const step = await msg(id, url, "claim", {}, opener);
    if (step.phase === "kids")
      await msg(id, url, "reload", { ...step, other: false });
    else await msg(id, url, "advance", step);
  }
  assert.deepEqual(r.saves, ["loan", "share"]);
  assert.equal(r.state.job, undefined);
});
