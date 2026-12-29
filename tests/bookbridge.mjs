import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { PGlite } from "@electric-sql/pglite";
import { incoming, savings, change } from "../lib/model.ts";
const row = {
  source: "one",
  title: "River",
  author: "Lee",
  child: "Alex",
  media: "12",
  availability: "available",
  cover: null,
  requested: "2026-12-26T05:00:00.000Z",
  cents: 1099,
};
test("Library approval alone has no monetary value", () => {
  const b = { ...row, revision: 0, loan: null };
  assert.equal(savings([{ ...b, ...change(b, "approved", row.requested) }]), 0);
  const loan = { ...b, ...change(b, "borrowed", row.requested) };
  assert.equal(savings([loan, loan]), 1099);
  assert.equal(change(loan, "approved", row.requested).loan, null);
});
test("Reject unverified availability and third-party images", () => {
  assert(incoming.safeParse(row).success);
  for (const bad of [
    { media: null },
    { cover: "https://example.org/foo" },
    { cents: -1 },
  ])
    assert(!incoming.safeParse({ ...row, ...bad }).success);
});
test("Database retains decisions on replay, separates siblings and blocks public reads", async () => {
  const db = new PGlite();
  try {
    await db.exec(
      "create role anon; create role authenticated; create role service_role bypassrls;",
    );
    await db.exec(readFileSync("supabase/setup.sql", "utf8"));
    await db.exec("set role service_role");
    const insert = (b) =>
      db.query("select public.ingest_book($1::jsonb)", [JSON.stringify(b)]);
    await insert(row);
    await db.exec("update public.books set stage='approved'");
    await insert(row);
    await insert({ ...row, source: "two" });
    await insert({ ...row, source: "three", child: "Sam" });
    assert.deepEqual(
      (
        await db.query("select stage from public.books order by child")
      ).rows.map((x) => x.stage),
      ["approved", "pending"],
    );
    await db.exec("reset role;set role authenticated");
    await assert.rejects(
      db.query("select * from public.books"),
      /permission denied/,
    );
    await assert.rejects(insert(row), /permission denied/);
  } finally {
    await db.close();
  }
});
test("Watch alerts, retry, stale revisions and hourly trigger replacement", () => {
  const props = new Map(),
    sent = [],
    deleted = [];
  let status = "Waitlist",
    stale = false,
    offline = false,
    hours;
  const b = {
    ...row,
    id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    availability: "waitlist",
    revision: 0,
  };
  const env = {
    LockService: {
      getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: () => "https://bookbridge-gilt.vercel.app",
      }),
      getUserProperties: () => ({
        getProperty: (k) => props.get(k),
        setProperty: (k, v) => props.set(k, v),
        deleteProperty: (k) => props.delete(k),
      }),
    },
    ScriptApp: {
      getProjectTriggers: () =>
        ["syncBookBridge", "checkBookBridgeWatchlist", "checkRequests"].map(
          (name) => ({ getHandlerFunction: () => name }),
        ),
      newTrigger: (name) => ({
        timeBased() {
          assert.equal(name, "checkBookBridgeWatchlist");
          return this;
        },
        everyHours(n) {
          hours = n;
          return this;
        },
        create() {},
      }),
      deleteTrigger: (t) => deleted.push(t.getHandlerFunction()),
    },
    lookup_: () => ({
      status,
      kindle: true,
      url: "https://reads.overdrive.com/media/12",
    }),
    MailApp: {
      sendEmail(to, subject, body) {
        if (offline) throw Error();
        sent.push(body);
      },
    },
    Session: {
      getEffectiveUser: () => ({ getEmail: () => "test@example.com" }),
    },
  };
  vm.runInNewContext(readFileSync("integration/BookBridge.gs", "utf8"), env);
  env.bridgeApi_ = (method, patch) => {
    if (method === "get") return [{ ...b }];
    assert.equal(method, "patch");
    assert.equal(patch.revision, b.revision);
    if (stale) return { ok: false };
    b.revision++;
    if (patch.availability !== "unknown") b.availability = patch.availability;
    return { ok: true };
  };
  env.installHourlyWatchlist();
  assert.equal(hours, 1);
  assert.deepEqual(deleted, ["checkBookBridgeWatchlist"]);
  const check = env.checkBookBridgeWatchlist;
  check();
  status = "Available now";
  stale = true;
  check();
  assert.equal(sent.length, 0);
  stale = false;
  check();
  check();
  status = "No exact match";
  check();
  status = "Available now";
  check();
  assert.equal(sent.length, 1);
  assert(sent[0].includes("https://bookbridge-gilt.vercel.app/?watch=" + b.id));
  status = "Waitlist";
  check();
  status = "Available now";
  offline = true;
  assert.throws(check, /errors/);
  offline = false;
  check();
  check();
  assert.equal(sent.length, 2);
});
test("Gmail sync sends only book fields and skips successful retries", () => {
  const props = {},
    requests = [];
  const msg = {
    getFrom: () => "Amazon <notice@amazon.com>",
    getBody: () => "private html",
    getId: () => "gmail-id",
    getDate: () => new Date(),
  };
  const env = {
    console,
    PropertiesService: {
      getUserProperties: () => ({
        getProperties: () => ({ ...props }),
        setProperty: (k, v) => (props[k] = v),
      }),
    },
    GmailApp: { search: () => [{ getMessages: () => [msg] }] },
    Utilities: {
      DigestAlgorithm: {},
      base64EncodeWebSafe: () => "opaque",
      computeDigest: () => [],
    },
    requestIdentifiers_: () => ({ asin: "", isbn: "" }),
    parseRequest_: () => ({ ...row, price: "$10.99", review: "token" }),
    short_: (x) => x,
    amazonExtras_: () => ({}),
    lookup_: () => ({
      url: "https://reads.overdrive.com/media/12",
      kindle: true,
      status: "Available now · Kindle Book",
    }),
  };
  vm.runInNewContext(readFileSync("integration/BookBridge.gs", "utf8"), env);
  env.bridgeApi_ = (_, b) => requests.push(b);
  env.syncBookBridge();
  env.syncBookBridge();
  assert.equal(requests.length, 1);
  assert.deepEqual(incoming.parse(requests[0]), {
    ...row,
    source: "opaque",
    requested: requests[0].requested,
  });
  assert(!JSON.stringify(requests).includes("private html"));
});
import { needsSharing, checkoutURL } from "../lib/model.ts";
test("Only a matched available edition gets a checkout shortcut", () => {
  assert.equal(checkoutURL(row), "https://reads.overdrive.com/media/12");
  for (const availability of ["missing", "unknown", "waitlist", "incompatible"])
    assert.equal(checkoutURL({ ...row, availability }), null);
  assert.equal(checkoutURL({ ...row, media: null }), null);
});
test("Parent confirms loan and sharing separately without double counting", () => {
  let b = { ...row, revision: 0, stage: "pending" };
  const step = (stage, shared) => {
    b = { ...b, ...change(b, stage, row.requested, shared) };
  };
  step("approved");
  assert.throws(() => step("borrowed", true));
  step("borrowed");
  assert(needsSharing(b));
  step("borrowed", true);
  assert(!needsSharing(b));
  assert.equal(savings([b]), 1099);
  step("borrowed", false);
  assert(needsSharing(b));
  step("approved");
  assert.equal(savings([b]), 0);
  assert.equal(b.shared_at, null);
});
