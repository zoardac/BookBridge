const store = browser.storage.session,
  tabs = browser.tabs;
const app = "https://bookbridge-gilt.vercel.app",
  parents = "https://parents.amazon.com/settings/add-content";
const loansURL = "https://reads.overdrive.com/account/loans";
const read = async () => (await store.get("job")).job;
const save = (j) => store.set({ job: j });
const tell = (j, text, running = true) =>
  tabs
    .sendMessage(j.home, {
      op: "status",
      text: j.b.title + " · " + text,
      running,
    })
    .catch(() => {});
async function end(j, text) {
  await store.remove("job");
  await browser.alarms.clear("deadline");
  await tell(j, text, false);
}
async function record(j, action) {
  const { id, revision } = j.b;
  const next = await tabs.sendMessage(j.home, {
    op: "save",
    action,
    id,
    revision,
    due: j.due,
  });
  if (next !== revision + 1) throw Error("Dashboard update failed");
  j.b.revision = next;
}
async function launchTab(j, phase, url) {
  const tab = await tabs.create({ url: "about:blank" });
  j.tab = tab.id;
  j.phase = phase;
  await save(j);
  await tabs.update(j.tab, { url });
}
async function handle(m, s) {
  let j = await read();
  if (j && Date.now() >= j.until) {
    await end(j, "Timed out. Check READS and Amazon before retrying.");
    j = null;
  }
  if (!s?.tab || s.frameId !== 0) return;
  const url = new URL(s.url),
    path = url.origin + url.pathname,
    id = s.tab.id;
  try {
    if (url.origin === app) {
      if (m.op === "stop" && j?.home === id)
        return end(j, "Stopped. Check any loan already made.");
      if (m.op !== "start") return;
      if (j)
        return "Another delivery is in progress. Keep the original dashboard open.";
      const b = m.b;
      if (
        b.child !== "Orri" ||
        !b.title?.trim() ||
        !b.author?.trim() ||
        !["pending", "watch", "approved", "borrowed"].includes(b.stage) ||
        (b.stage !== "borrowed" && !/^\d{1,16}$/.test(b.media))
      )
        return "Invalid request";
      if (
        m.resume &&
        (!["approved", "borrowed"].includes(b.stage) ||
          !/^\d{1,16}$/.test(b.media))
      )
        return "Cannot identify this loan.";
      j = { b, home: id, until: Date.now() + 180000, run: crypto.randomUUID() };
      await save(j);
      browser.alarms.create("deadline", { when: j.until });
      if (m.resume) await launchTab(j, "loans", loansURL);
      else if (b.stage === "borrowed")
        await launchTab(j, "kids", parents + "?isChildSelected=false");
      else {
        if (b.stage !== "approved") await record(j, "approve");
        await launchTab(
          j,
          "reads",
          "https://reads.overdrive.com/media/" + b.media,
        );
      }
      await tell(j, "In progress. Leave these tabs open.");
      return;
    }
    if (!j) return;
    const phase = j.phase;
    const allowed = {
      loans:
        url.origin === "https://reads.overdrive.com" &&
        /^\/(?:reads-hendersonville\/(?:kids\/|content\/)?|library\/kids\/)?account\/loans\/?$/.test(
          url.pathname,
        ),
      reads:
        url.origin === "https://reads.overdrive.com" &&
        [
          "/media/",
          "/reads-hendersonville/content/media/",
          "/reads-hendersonville/kids/media/",
          "/library/kids/media/",
        ].some((p) => url.pathname === p + j.b.media),
      redeem: path === "https://www.amazon.com/kindle-dbs/redeem",
      success: path === "https://www.amazon.com/kindle-dbs/thankYouPage",
      kids: path === parents,
      verify: path === parents,
    };
    if (m.op === "claim" || m.op === "attach") {
      // Without an opener, require a trusted click in the new tab before binding.
      const detached =
        phase === "redeem" &&
        allowed.redeem &&
        !j.claimed &&
        id !== j.tab &&
        s.tab.openerTabId == null;
      if (m.op === "attach" && (!detached || m.run !== j.run || !s.tab.active))
        return;
      if (detached && m.op === "claim") return { attach: true, run: j.run };
      if (
        j.claimed ||
        !allowed[phase] ||
        (!detached &&
          id !== j.tab &&
          !(phase === "redeem" && s.tab.openerTabId === j.tab))
      )
        return;
      j.tab = id;
      j.claimed = true;
      await save(j);
      return {
        phase,
        run: j.run,
        title: j.b.title,
        author: j.b.author,
        child: j.b.child,
        media: j.b.media,
        due: j.due,
        other: j.other,
      };
    }
    if (
      !j.claimed ||
      id !== j.tab ||
      m.run !== j.run ||
      !allowed[phase] ||
      m.phase !== phase
    )
      return;
    if (m.op === "check") return true;
    if (phase === "reads" && m.op === "existing") {
      j.phase = "loans";
      j.claimed = false;
      await save(j);
      await tell(j, "Already borrowed. Checking your Loans page.");
      await tabs.update(id, { url: loansURL });
      return true;
    }
    if (phase === "loans" && m.op === "advance") {
      if (m.due && !/^\d{4}-\d{2}-\d{2}$/.test(m.due)) return false;
      j.resuming = true;
      j.due = m.due || null;
      if (j.due && j.b.stage !== "borrowed") await record(j, "loan");
      j.phase = "redeem";
      j.claimed = false;
      await save(j);
      await tell(j, "Existing loan found. Waiting for Kindle.");
      return true;
    }
    if (m.op === "fail") {
      await end(
        j,
        "Paused at " + phase + ". Check the open page and finish manually.",
      );
      return;
    }
    if (phase === "kids" && m.op === "reload" && typeof m.other === "boolean") {
      j.claimed = false;
      j.other = m.other;
      j.phase = "verify";
      await save(j);
      await tabs.reload(id, { bypassCache: true });
      return true;
    }
    if (
      m.op === "loan" &&
      phase === "reads" &&
      !j.due &&
      /^\d{4}-\d{2}-\d{2}$/.test(m.due)
    ) {
      j.due = m.due;
      await record(j, "loan");
      await tell(j, "Borrowed until " + j.due + ". Waiting for Kindle.");
      await save(j);
      return true;
    }
    if (m.op !== "advance") return;
    if (phase === "reads") {
      if (!j.due || m.due !== j.due) return false;
      j.phase = "redeem";
    } else if (phase === "redeem") {
      if (j.resuming && !j.due) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(m.due)) return false;
        j.due = m.due;
        if (j.b.stage !== "borrowed") await record(j, "loan");
      }
      j.phase = "success";
    } else if (phase === "success") {
      await tell(j, "Kindle loan redeemed. Checking Amazon Kids.");
      j.claimed = false;
      await launchTab(j, "kids", parents + "?isChildSelected=false");
      return true;
    } else if (phase === "kids" || phase === "verify") {
      await record(j, "share");
      await end(j, "Shared with Orri. Sync his Kindle to check delivery.");
      await tabs.update(j.home, { active: true });
      return true;
    }
    j.claimed = false;
    await save(j);
    return true;
  } catch {
    if (j)
      await end(
        j,
        "Could not continue. Check the loan and refresh BookBridge before retrying.",
      );
    return false;
  }
}
// Serialize handoffs so a newly opened tab cannot duplicate a checkout.
let queue = Promise.resolve();
function enqueue(m, s) {
  const result = queue.then(() => handle(m, s));
  queue = result.catch(() => {});
  return result;
}
browser.runtime.onMessage.addListener(enqueue);
browser.alarms.onAlarm.addListener(() => enqueue({}));
