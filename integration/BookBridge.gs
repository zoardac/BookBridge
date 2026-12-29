// Add this file alongside Kindle Requests v3.5 in the same private Apps Script.
// No edits to your email trigger. See README for Script Properties.
function bridgeApi_(method, body, loans) {
  const p = PropertiesService.getScriptProperties();
  const host = p.getProperty("BOOKBRIDGE_URL") || "";
  const secret = p.getProperty("SYNC_SECRET") || "";
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(host) || secret.length < 32)
    throw Error(
      "Set BOOKBRIDGE_URL (HTTPS origin without trailing slash) and SYNC_SECRET.",
    );
  const options = {
    method,
    headers: { Authorization: "Bearer " + secret },
    followRedirects: false,
    muteHttpExceptions: true,
  };
  if (body) {
    options.contentType = "application/json";
    options.payload = JSON.stringify(body);
  }
  const response = UrlFetchApp.fetch(
    host + "/api/sync" + (loans === "retry" ? "?unmatched=1" : loans ? "?loans=1" : ""),
    options,
  );
  if (response.getResponseCode() !== 200)
    throw Error("BookBridge HTTP " + response.getResponseCode());
  return JSON.parse(response.getContentText());
}
function bridgeCatalog_(r) {
  const id = (r.url || "").match(
    /^https:\/\/reads\.overdrive\.com\/media\/(\d+)$/,
  );
  const availability =
    id && r.kindle && /^Available now/.test(r.status)
      ? "available"
      : id && r.kindle && /^Waitlist/.test(r.status)
        ? "waitlist"
        : /^No exact/.test(r.status)
          ? "missing"
          : /^Kindle format not listed/.test(r.status)
            ? "incompatible"
            : "unknown";
  return { availability, media: id ? id[1] : null, cover: r.cover || null };
}
// Stable hashed source connects a row to its original request, without storing
// message IDs, private Amazon links or email bodies in Supabase.
function bridgeSource_(msg) {
  return Utilities.base64EncodeWebSafe(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, "bb_" + msg.getId()),
  ).replace(/=+$/, "");
}
function bridgeRemember_(props, source, ids) {
  if (!ids || ids.ambiguous || !(ids.asin || ids.isbn)) return;
  props.setProperty("bookIdentifiers:" + source, JSON.stringify({asin:ids.asin||"",isbn:ids.isbn||""}));
}
function bridgeIdentifiers_(b, props) {
  if (!b.source) return {};
  try {
    const stored=props.getProperty("bookIdentifiers:"+b.source);
    if (stored) return JSON.parse(stored);
  } catch {}
  return {};
}
// One pass, only when a recheck needs a recent original email. Extract IDs
// from the same message hash, never from a similarly titled request.
function bridgeRecoverIdentifiers_(rows, props) {
  const wanted=new Set(rows.filter(b=>b.source&&!b.media&&!props.getProperty("bookIdentifiers:"+b.source)).map(b=>b.source));
  if(!wanted.size) return;
  for(const t of GmailApp.search('newer_than:7d from:amazon.com "has requested a download"',0,100)) {
    for(const msg of t.getMessages()) {
      const source=bridgeSource_(msg);
      if(!wanted.has(source)) continue;
      const from=msg.getFrom().trim();
      if(!/^[^@\s<>]+@(?:[\w-]+\.)*amazon\.com$/i.test((from.match(/<([^<>]+)>$/)||[null,from])[1])) continue;
      bridgeRemember_(props,source,requestIdentifiers_(msg.getBody()));
      wanted.delete(source);
      if(!wanted.size) return;
    }
  }
}
function syncBookBridge() {
  const props = PropertiesService.getUserProperties();
  const now = Date.now(),
    day = 86400000;
  const seen = props.getProperties();
  for (const k in seen)
    if (k.startsWith("bb_") && Number(seen[k]) < now - 14 * day)
      props.deleteProperty(k);
  let sent = 0,
    failed = 0;
  const threads = GmailApp.search(
    'newer_than:7d from:amazon.com "has requested a download"',
    0,
    100,
  );
  scan: for (const thread of threads)
    for (const msg of thread.getMessages().reverse()) {
      const key = "bb_" + msg.getId();
      if (seen[key] || msg.getDate().getTime() < now - 7 * day) continue;
      const from = msg.getFrom().trim();
      if (
        !/^[^@\s<>]+@(?:[\w-]+\.)*amazon\.com$/i.test(
          (from.match(/<([^<>]+)>$/) || [null, from])[1],
        )
      )
        continue;
      const html = msg.getBody();
      const i = parseRequest_(html) || parseRequest_(msg.getPlainBody());
      if (!i) continue;
      try {
        const source = bridgeSource_(msg);
        const ids = requestIdentifiers_(html);
        bridgeRemember_(props, source, ids);
        const result=lookup_(i,false,html);
        const r = bridgeCatalog_(result);
        if (!r.cover) r.cover = amazonExtras_(html).cover || null;
        console.log(i.title+" | ASIN: "+(ids.asin||"not present")+" | ISBN: "+(ids.isbn||"not present")+" | "+(result.resolution||"unresolved")+" | "+(r.media||"no media ID")+" | "+r.availability);
        const cents = Math.round(Number(i.price.replace(/[^0-9.]/g, "")) * 100);
        bridgeApi_("post", {
          source,
          title: i.title,
          author: i.author,
          child: i.child || "Reader",
          cents,
          requested: msg.getDate().toISOString(),
          ...r,
        });
        props.setProperty(key, String(now));
        sent++;
      } catch (e) {
        console.log(
          String(e.message).match(/BookBridge HTTP \d+/)?.[0] ||
            "Sync failed. Check project settings.",
        );
        failed++;
      }
      if (sent + failed >= 20) break scan;
    }
  console.log("Processed " + sent + " messages. Failed " + failed + ".");
  if (failed)
    throw Error(
      "Some requests failed. Pending records will retry for seven days.",
    );
}
// Only change the watch schedule. Never touch Gmail sync or Kindle Requests.
function installHourlyWatchlist() {
  const count = bridgeApi_("get").length;
  const old = ScriptApp.getProjectTriggers().filter(
    (t) => t.getHandlerFunction() === "checkBookBridgeWatchlist",
  );
  ScriptApp.newTrigger("checkBookBridgeWatchlist")
    .timeBased()
    .everyHours(1)
    .create();
  old.forEach((t) => ScriptApp.deleteTrigger(t));
  console.log("Hourly Watchlist installed. Books in next batch: " + count);
}

function checkBookBridgeWatchlist() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) {
    console.log("Watchlist already running.");
    return;
  }
  try {
    const rows = bridgeApi_("get");
    const props = PropertiesService.getUserProperties();
    bridgeRecoverIdentifiers_(rows, props);
    const host =
      PropertiesService.getScriptProperties().getProperty("BOOKBRIDGE_URL");
    let sent = 0,
      failed = 0,
      skipped = 0;
    for (const b of rows) {
      try {
        const key = "watchAlert:" + b.id;
        const pending = props.getProperty(key);
        let update;
        try {
          update = bridgeCatalog_(lookup_({...b,...bridgeIdentifiers_(b,props)}));
        } catch {
          update = { availability: "unknown", media: null, cover: null };
        }
        // A transient catalog miss must not reset an existing availability alert.
        if (
          ["available", "waitlist"].includes(b.availability) &&
          !["available", "waitlist"].includes(update.availability)
        )
          update.availability = "unknown";
        const alert =
          update.availability === "available" &&
          (b.availability !== "available" || pending === String(b.revision));
        // Stage a retry before saving. A stale revision never authorizes an email.
        if (
          alert ||
          (update.availability === "unknown" && pending === String(b.revision))
        )
          props.setProperty(key, String(b.revision + 1));
        const saved = bridgeApi_("patch", {
          id: b.id,
          revision: b.revision,
          ...update,
        });
        if (!saved.ok) {
          props.deleteProperty(key);
          skipped++;
          continue;
        }
        console.log(b.title + " — " + update.availability);
        if (update.availability === "unknown") {
          skipped++;
          continue;
        }
        if (alert) {
          const link = host + "/?watch=" + encodeURIComponent(b.id);
          MailApp.sendEmail(
            Session.getEffectiveUser().getEmail(),
            ("Available on Kindle | " + b.title)
              .replace(/[\r\n]+/g, " ")
              .slice(0, 145),
            b.title +
              " by " +
              b.author +
              " is available on Tennessee READS.\n\n" +
              "Review in BookBridge\n" +
              link +
              "\n\n" +
              "Availability can change. Opening this link does not borrow a book or approve a purchase.",
          );
          sent++;
        }
        props.deleteProperty(key);
      } catch {
        failed++;
        console.log("Could not finish watch check for " + b.title);
      }
    }
    console.log(
      "Watched: " +
        rows.length +
        ". Alerts: " +
        sent +
        ". Skipped: " +
        skipped +
        ". Errors: " +
        failed,
    );
    retryUnmatchedBooks();
    if (failed) throw Error("Watchlist had errors. Check the execution log.");
  } finally {
    lock.releaseLock();
  }
}
function stopBookBridge() {
  for (const t of ScriptApp.getProjectTriggers())
    if (
      [
        "syncBookBridge",
        "checkBookBridgeWatchlist",
        "checkLoanAlerts",
      ].includes(t.getHandlerFunction())
    )
      ScriptApp.deleteTrigger(t);
}
function installBookBridge() {
  bridgeApi_("get");
  stopBookBridge();
  installLoanAlerts();
  ScriptApp.newTrigger("syncBookBridge").timeBased().everyMinutes(15).create();
  ScriptApp.newTrigger("checkBookBridgeWatchlist")
    .timeBased()
    .everyHours(1)
    .create();
  syncBookBridge();
}

// Install once, independently of Gmail intake and availability checks.
function installLoanAlerts() {
  const loans = bridgeApi_("get", null, true);
  if (!Array.isArray(loans) || loans.some((b) => !b.loan))
    throw Error("Deploy the loan API first.");
  const previous = ScriptApp.getProjectTriggers().filter(
    (t) => t.getHandlerFunction() === "checkLoanAlerts",
  );
  ScriptApp.newTrigger("checkLoanAlerts").timeBased().everyHours(1).create();
  previous.forEach((t) => ScriptApp.deleteTrigger(t));
  console.log("Hourly loan alerts installed.");
}
function checkLoanAlerts() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    const now = new Date();
    const today = Utilities.formatDate(now, "America/Chicago", "yyyy-MM-dd");
    const hour = Number(Utilities.formatDate(now, "America/Chicago", "HH"));
    const rows = bridgeApi_("get", null, true);
    const props = PropertiesService.getUserProperties();
    const host =
      PropertiesService.getScriptProperties().getProperty("BOOKBRIDGE_URL");
    const owner = Session.getEffectiveUser().getEmail();
    let sent = 0,
      errors = 0;
    for (const b of rows) {
      if (!b.loan) throw Error("Deploy the loan API first.");
      const notify = (key, subject, body) => {
        if (props.getProperty(key)) return;
        try {
          MailApp.sendEmail(
            owner,
            subject.replace(/[\r\n]+/g, " ").slice(0, 145),
            body,
          );
          props.setProperty(key, String(+now));
          sent++;
        } catch {
          errors++;
        }
      };
      const shelf = host + "/?shelf=" + encodeURIComponent(b.id);
      const days = (Date.parse(b.loan_due) - Date.parse(today)) / 86400000;
      if (
        b.stage === "borrowed" &&
        days >= 0 &&
        days <= 3 &&
        hour >= 8 &&
        hour < 21
      )
        notify(
          "loanDue:" + b.id + ":" + b.loan_due,
          "Due " + b.loan_due + " | " + b.title,
          b.title +
            " for " +
            b.child +
            " is due " +
            b.loan_due +
            ".\n\nCheck renewal options on Tennessee READS\nhttps://reads.overdrive.com/account/loans\n\nAfter renewing, update the due date in BookBridge\n" +
            shelf,
        );
      if (
        b.queued_at &&
        b.shared_at &&
        Date.parse(b.shared_at) >= Date.parse(b.queued_at) &&
        +now - Date.parse(b.shared_at) < 7 * 86400000
      )
        notify(
          "loanShared:" + b.id + ":" + b.queued_at,
          "Shared with " + b.child + " | " + b.title,
          "BookBridge recorded Amazon Kids sharing for " +
            b.title +
            ". Sync the Kindle to check the download.\n" +
            shelf,
        );
    }
    for (const [key, value] of Object.entries(props.getProperties()))
      if (
        /^loan(Due|Shared):/.test(key) &&
        Number(value) < +now - 90 * 86400000
      )
        props.deleteProperty(key);
    console.log(
      "Loans: " +
        rows.length +
        ". Emails sent: " +
        sent +
        ". Errors: " +
        errors,
    );
    if (errors) throw Error("Some loan emails failed. Check mail quota.");
  } finally {
    lock.releaseLock();
  }
}

// Recheck existing rows in place. No email scan, alerts, approvals or loans.
function retryUnmatchedBooks() {
  const rows = bridgeApi_("get", undefined, "retry");
  const props=PropertiesService.getUserProperties();
  bridgeRecoverIdentifiers_(rows,props);
  let checked = 0;
  for (const b of rows) {
    if (!["pending","approved"].includes(b.stage) || !["unknown","missing"].includes(b.availability)) continue;
    const result = lookup_({...b,...bridgeIdentifiers_(b,props)});
    const update = bridgeCatalog_(result);
    const saved = bridgeApi_("patch", { id:b.id, revision:b.revision, ...update }, "retry");
    console.log(b.title + " | " + (saved.ok ? (result.resolution || "unresolved") + " | " + result.status + " | " + (update.media || "no ID") : "changed, skipped"));
    checked++;
  }
  console.log("Rechecked " + checked + " unmatched requests.");
}

function inspectBookIdentifiers() {
  let count=0;
  for(const t of GmailApp.search('newer_than:7d from:amazon.com "has requested a download"',0,20)) {
    for(const msg of t.getMessages().reverse()) {
      const from=msg.getFrom().trim();
      if(!/^[^@\s<>]+@(?:[\w-]+\.)*amazon\.com$/i.test((from.match(/<([^<>]+)>$/)||[null,from])[1])) continue;
      const html=msg.getBody(),item=parseRequest_(html);
      if(!item) continue;
      const ids=requestIdentifiers_(html);
      console.log(item.title+" | ASIN: "+(ids.asin||"not present")+" | ISBN: "+(ids.isbn||"not present")+(ids.ambiguous?" | ambiguous IDs":""));
      if(++count>=10) return;
    }
  }
  if(!count) console.log("No recent request messages recognized.");
}
