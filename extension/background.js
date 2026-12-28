const store = browser.storage.session,
  tabs = browser.tabs;
const app = "https://bookbridge-gilt.vercel.app",
  parents = "https://parents.amazon.com/settings/add-content";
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
      j = { b, home: id, until: Date.now() + 180000, run: crypto.randomUUID() };
      await save(j);
      browser.alarms.create("deadline", { when: j.until });
      if (b.stage === "borrowed")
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
      reads:
        url.origin === "https://reads.overdrive.com" &&
        ["/media/", "/reads-hendersonville/content/media/"].some(
          (p) => url.pathname === p + j.b.media,
        ),
      redeem: path === "https://www.amazon.com/kindle-dbs/redeem",
      success: path === "https://www.amazon.com/kindle-dbs/thankYouPage",
      kids: path === parents,
      verify: path === parents,
    };
    if (m.op === "claim") {
      if (
        j.claimed ||
        !allowed[phase] ||
        (id !== j.tab && !(phase === "redeem" && s.tab.openerTabId === j.tab))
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
    if (m.op !== "advance") return;
    if (phase === "reads") {
      j.due = m.due;
      await record(j, "loan");
      await tell(j, "Borrowed until " + j.due + ". Waiting for Kindle.");
      j.phase = "redeem";
    } else if (phase === "redeem") j.phase = "success";
    else if (phase === "success") {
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
