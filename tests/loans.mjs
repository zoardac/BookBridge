import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import {
  centralDate,
  remaining,
  countdown,
  expired,
  canQueue,
  needsSharing,
  savings,
} from "../lib/model.ts";
import { PGlite } from "@electric-sql/pglite";
const b = {
  id: "abc",
  title: "Test book",
  author: "Lee",
  child: "Orri",
  cents: 499,
  loan: "2026-12-28T20:00:00Z",
  stage: "borrowed",
  loan_due: "2027-01-18",
  availability: "available",
  media: "773353",
};
test("Central day boundaries, spring DST and overdue display", () => {
  assert.equal(centralDate(new Date("2027-01-19T05:59:59Z")), "2027-01-18");
  assert.equal(centralDate(new Date("2027-01-19T06:00:00Z")), "2027-01-19");
  assert.equal(remaining({ ...b, loan_due: "2027-03-15" }, "2027-03-12"), 3);
  assert.equal(countdown(remaining(b, "2027-01-17")), "Due tomorrow");
  assert.equal(countdown(remaining(b, "2027-01-18")), "Due today");
  assert(expired(b, "2027-01-19"));
  assert.equal(
    countdown(remaining({ ...b, loan_due: null })),
    "Due date unknown",
  );
  assert(!needsSharing({ ...b, loan_due: "2000-01-01" }));
  assert.equal(savings([b, { ...b, id: "new" }]), 499);
});
test("Only matched, available, unqueued requests for the configured reader can queue", () => {
  const request = { ...b, loan: null, stage: "pending" };
  assert(canQueue(request));
  assert(canQueue({ ...request, stage: "watch" }));
  for (const invalid of [
    { child: "Alex" },
    { queued_at: b.loan },
    { stage: "declined" },
    { availability: "waitlist" },
    { media: null },
    { loan: b.loan },
  ])
    assert(!canQueue({ ...request, ...invalid }));
});
test("Loan alerts retry, suppress duplicates, skip finished and expired books and handle renewals", () => {
  const props = {},
    sent = [],
    rows = [
      { ...b },
      { ...b, id: "old", loan_due: "2027-01-14" },
      { ...b, id: "done", stage: "finished" },
      { ...b, id: "unknown", loan_due: null },
    ];
  let today = "2027-01-15",
    hour = "07",
    offline = true;
  const env = {
    LockService: {
      getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }),
    },
    Utilities: {
      formatDate: (date, zone, format) => {
        assert.equal(zone, "America/Chicago");
        return format === "HH" ? hour : today;
      },
    },
    PropertiesService: {
      getUserProperties: () => ({
        getProperty: (k) => props[k],
        setProperty: (k, v) => (props[k] = v),
        getProperties: () => props,
        deleteProperty: (k) => delete props[k],
      }),
      getScriptProperties: () => ({ getProperty: () => "https://example.org" }),
    },
    Session: {
      getEffectiveUser: () => ({ getEmail: () => "test@example.org" }),
    },
    MailApp: {
      sendEmail(...args) {
        if (offline) throw Error();
        sent.push(args);
      },
    },
  };
  vm.runInNewContext(readFileSync("integration/BookBridge.gs", "utf8"), env);
  env.bridgeApi_ = (method, body, loans) => {
    assert.equal(method, "get");
    assert(loans);
    return rows;
  };
  const run = env.checkLoanAlerts;
  run();
  hour = "08";
  assert.throws(run, /failed/);
  offline = false;
  run();
  run();
  assert.equal(sent.length, 1);
  assert.match(sent[0][2], /shelf=abc/);
  rows[0].loan_due = "2027-02-01";
  run();
  assert.equal(sent.length, 1);
  today = "2027-01-30";
  run();
  run();
  assert.equal(sent.length, 2);
  rows[0].queued_at = new Date(Date.now() - 1000).toISOString();
  rows[0].shared_at = new Date().toISOString();
  run();
  run();
  assert.equal(sent.length, 3);
  assert.match(sent[2][1], /Shared with/);
});
test("Migration is repeatable and preserves the existing library", async () => {
  const db = new PGlite();
  try {
    await db.exec(
      "create role anon;create role authenticated;create role service_role bypassrls;",
    );
    await db.exec(readFileSync("supabase/setup.sql", "utf8"));
    await db.exec(
      "insert into books(source,title,author,child,cents,requested,availability) values ('request','Title','Lee','Reader',499,now(),'available')",
    );
    const migration = readFileSync("supabase/loans.sql", "utf8");
    await db.exec(migration);
    await db.exec(migration);
    assert.equal(
      (await db.query("select queued_at from books")).rows[0].queued_at,
      null,
    );
  } finally {
    await db.close();
  }
});
