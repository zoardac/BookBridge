import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
for (const path of [
  "media",
  "reads-hendersonville/content/media",
  "reads-hendersonville/kids/media",
  "library/kids/media",
])
  test("Verified loan and sharing via " + path, () => simulate(path));
for (const stage of ["approved", "borrowed", "duplicate"])
  test("Resume " + stage, () => simulate("media", stage));
async function simulate(path, mode) {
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
    media: "773353",
    title: "Liar & Spy",
    author: "Rebecca Stead",
  };
  const msg = (url, id, op, extra = {}, openerTabId) =>
    handle({ op, ...extra }, { tab: { id, openerTabId }, url, frameId: 0 });
  await msg(app, 1, "start", { b: { ...b, child: "Solvei" } });
  assert.equal(job, undefined);
  if (mode) {
    const duplicate = mode === "duplicate";
    await msg(app, 1, "start", {
      b: { ...b, stage: duplicate ? "approved" : mode },
      resume: !duplicate,
    });
    if (duplicate) {
      const item = "https://reads.overdrive.com/media/773353";
      const claim = await msg(item, 2, "claim");
      await msg(item, 2, "existing", claim);
    }
    assert.equal(job.phase, "loans");
    const url =
      "https://reads.overdrive.com/reads-hendersonville/kids/account/loans";
    assert.equal(await msg(url, 3, "claim"), undefined);
    assert.equal(await msg(url + "-other", 2, "claim"), undefined);
    const claim = await msg(url, 2, "claim");
    assert.equal(claim.phase, "loans");
    assert.deepEqual(saves, []);
    const due = "2027-01-18";
    await msg(url, 2, "advance", { ...claim, due: duplicate ? null : due });
    const kindle = "https://www.amazon.com/kindle-dbs/redeem";
    const redeem = await msg(kindle, 2, "claim");
    assert.equal(redeem.phase, "redeem");
    await msg(kindle, 2, "advance", { ...redeem, due });
    assert.equal(job.phase, "success");
    assert.deepEqual(saves, mode === "borrowed" ? [] : ["loan"]);
    return;
  }
  await msg(app, 1, "start", { b });
  await msg(app, 1, "start", { b });
  assert.deepEqual(saves, ["approve"]);
  const reads = "https://reads.overdrive.com/" + path + "/773353";
  const manifest = JSON.parse(readFileSync("extension/manifest.json", "utf8"));
  assert.ok(
    manifest.content_scripts.some(
      (s) =>
        s.js.includes("checkout.js") &&
        s.matches.some((pattern) =>
          new RegExp(
            "^" +
              pattern
                .split("*")
                .map((part) => part.replaceAll(".", "\\."))
                .join(".*") +
              "$",
          ).test(reads),
        ),
    ),
  );
  assert.equal(await msg(reads, 7, "claim"), undefined);
  assert.equal(await msg(reads + "4", 2, "claim"), undefined);
  const loan = await msg(reads, 2, "claim");
  assert.equal(await msg(reads, 2, "claim"), undefined);
  assert.equal(
    await msg(reads, 2, "advance", { ...loan, due: "2027-01-18" }),
    false,
  );
  await msg(reads, 2, "loan", { ...loan, due: "2027-01-18" });
  assert.deepEqual(saves, ["approve", "loan"]);
  await msg(reads, 2, "advance", { ...loan, due: "2027-01-18" });
  const amazon = "https://www.amazon.com/kindle-dbs/";
  const prompt = await msg(amazon + "redeem", 8, "claim");
  assert.equal(prompt.attach, true);
  assert.equal(job.claimed, false);
  assert.equal(
    await msg(amazon + "redeem", 8, "attach", { run: "stale" }),
    undefined,
  );
  assert.equal(await msg(amazon + "redeem", 8, "claim", {}, 44), undefined);
  const redeem =
    path === "media"
      ? await handle(
          { op: "attach", run: prompt.run },
          { tab: { id: 8, active: true }, url: amazon + "redeem", frameId: 0 },
        )
      : await msg(amazon + "redeem", 8, "claim", {}, 2);
  assert.equal(redeem.phase, "redeem");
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
}
