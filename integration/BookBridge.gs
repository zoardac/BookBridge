// Add this file alongside Kindle Requests v3.2 in the same private Apps Script.
// No edits to your email trigger. See README for Script Properties.
function bridgeApi_(method, body) {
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
  const response = UrlFetchApp.fetch(host + "/api/sync", options);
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
        const r = bridgeCatalog_(lookup_(i));
        if (!r.cover) r.cover = amazonExtras_(html).cover || null;
        const source = Utilities.base64EncodeWebSafe(
          Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, key),
        ).replace(/=+$/, "");
        const cents = Math.round(Number(i.price.replace(/[^0-9.]/g, "")) * 100);
        bridgeApi_("post", {
          source,
          title: short_(i.title),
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
function checkBookBridgeWatchlist() {
  const rows = bridgeApi_("get");
  for (const b of rows) {
    const result = lookup_(b);
    const update = bridgeCatalog_(result);

    const saved = bridgeApi_("patch", {
      id: b.id,
      revision: b.revision,
      ...update,
    });
    if (
      saved.ok &&
      update.availability === "available" &&
      b.availability !== "available"
    ) {
      MailApp.sendEmail(
        Session.getEffectiveUser().getEmail(),
        ("Now available | " + b.title).slice(0, 145),
        b.title +
          " by " +
          b.author +
          " is listed for Kindle on Tennessee READS.\n" +
          result.url,
      );
    }
  }
}
function stopBookBridge() {
  for (const t of ScriptApp.getProjectTriggers())
    if (
      ["syncBookBridge", "checkBookBridgeWatchlist"].includes(
        t.getHandlerFunction(),
      )
    )
      ScriptApp.deleteTrigger(t);
}
function installBookBridge() {
  bridgeApi_("get");
  stopBookBridge();
  ScriptApp.newTrigger("syncBookBridge").timeBased().everyMinutes(15).create();
  ScriptApp.newTrigger("checkBookBridgeWatchlist")
    .timeBased()
    .everyDays(1)
    .atHour(8)
    .create();
  syncBookBridge();
}
