import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
test("Only the claimed tab advances a single loan and a verified share", async () => {
  let handle,
    job,
    tab = 1;
  const saves = [];
  const browser = {
    storage: {
      session: {
        get: async () => ({ job: structuredClone(job) }),
        set: async (v) => {
          job = structuredClone(v.job);
        },
        remove: async () => {
          job = null;
        },
      },
    },
    alarms: { create() {}, clear() {}, onAlarm: { addListener() {} } },
    tabs: {
      create: async () => ({ id: ++tab }),
      update: async () => {},
      reload: async () => {},
      sendMessage: async (id, m) => {
        if (m.op === "save") {
          saves.push(m.action);
          return m.revision + 1;
        }
      },
    },
    runtime: {
      onMessage: {
        addListener: (fn) => {
          handle = fn;
        },
      },
    },
  };
  vm.runInNewContext(readFileSync("extension/background.js", "utf8"), {
    browser,
    crypto,
    URL,
  });
  const app = "https://bookbridge-gilt.vercel.app/";
  const b = {
    id: "book",
    revision: 0,
    stage: "pending",
    child: "Orri",
    media: "123",
    title: "Test",
    author: "Name",
  };
  const msg = (url, id, op, extra = {}, openerTabId) =>
    handle({ op, ...extra }, { tab: { id, openerTabId }, url, frameId: 0 });
  await msg(app, 1, "start", { b: { ...b, child: "Solvei" } });
  assert.equal(job, undefined);
  await msg(app, 1, "start", { b });
  await msg(app, 1, "start", { b });
  assert.deepEqual(saves, ["approve"]);
  const reads = "https://reads.overdrive.com/media/123";
  assert.equal(await msg(reads + "4", 2, "claim"), undefined);
  const loan = await msg(reads, 2, "claim");
  assert.equal(await msg(reads, 2, "claim"), undefined);
  await msg(reads, 2, "advance", { ...loan, due: "2027-01-18" });
  const amazon = "https://www.amazon.com/kindle-dbs/";
  assert.equal(await msg(amazon + "redeem", 8, "claim"), undefined);
  const redeem = await msg(amazon + "redeem", 8, "claim", {}, 2);
  await msg(amazon + "redeem", 8, "advance", redeem);
  const success = await msg(amazon + "thankYouPage", 8, "claim");
  await msg(amazon + "thankYouPage", 8, "advance", success);
  const parent =
    "https://parents.amazon.com/settings/add-content?isChildSelected=false";
  const kids = await msg(parent, 3, "claim");
  await msg(parent, 3, "reload", { ...kids, other: false });
  assert.deepEqual(saves, ["approve", "loan"]);
  const verify = await msg(parent, 3, "claim");
  assert.equal(verify.phase, "verify");
  assert.equal(verify.other, false);
  await msg(parent, 3, "advance", verify);
  assert.deepEqual(saves, ["approve", "loan", "share"]);
  assert.equal(job, null);
});
