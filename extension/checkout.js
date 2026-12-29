(async () => {
  let j = await browser.runtime.sendMessage({ op: "claim" });
  if (j?.attach) {
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.textContent = "Continue BookBridge in this tab";
    trigger.style.cssText =
      "position:fixed;bottom:18px;left:18px;z-index:2147483647;background:#10594e;color:white;padding:15px;border-radius:10px;cursor:pointer";
    document.body.append(trigger);
    const run = j.run;
    j = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 180000);
      trigger.onclick = async (e) => {
        if (!e.isTrusted || trigger.disabled) return;
        trigger.disabled = true;
        clearTimeout(timer);
        resolve(
          await browser.runtime
            .sendMessage({ op: "attach", run })
            .catch(() => null),
        );
      };
    });
    trigger.remove();
    if (!j) {
      trigger.textContent = "Session ended. Use Resume from Loans.";
      trigger.disabled = true;
      document.body.append(trigger);
      return;
    }
  }
  if (!j) return;
  const send = (op, extra = {}) =>
    browser.runtime.sendMessage({ op, run: j.run, phase: j.phase, ...extra });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (s) =>
    (s || "")
      .normalize("NFKC")
      .replace(/[’‘]/g, "'")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  const text = (e) =>
    clean(e?.innerText || e?.value || e?.getAttribute("aria-label"));
  const visible = (e) =>
    e?.getClientRects().length &&
    getComputedStyle(e).visibility === "visible" &&
    !e.closest("[hidden],[inert],[aria-hidden=true]");
  const all = (q, root = document) =>
    Array.from(root.querySelectorAll(q)).filter(visible);
  function must(ok) {
    if (!ok) throw Error("Unverified step");
    return ok;
  }
  function one(a) {
    must(a.length <= 1);
    return a[0];
  }
  async function wait(find) {
    for (let i = 0; i < 100; i++) {
      const value = find();
      if (value) return value;
      await sleep(250);
    }
    throw Error("Timeout");
  }
  const btn = (label, root = document) =>
    one(
      all(
        "a,button,[role=button],input[type=submit],input[type=button]",
        root,
      ).filter((e) => text(e) === label),
    );
  const title = clean(j.title),
    author = clean(j.author),
    parts = author.split(" ");
  // The READS title is shorter. Amazon must still match the requested edition.
  const graphic = title.match(/^(.+?)\s+\((.+?)\s+graphic novel\s+#(\d+)\)$/);
  const libraryTitle = graphic ? graphic[1] : title;
  function editionMatches() {
    if (!graphic) return true;
    if (
      title ===
        "i survived the great molasses flood, 1919 (i survived graphic novel #11)" &&
      author === "lauren tarshis"
    )
      return String(j.media) === "10643816";
    return all("a[href*='seriesId']").some((a) => {
      const label = clean(a.getAttribute("aria-label"));
      const series = graphic[2] + ": the graphic novel series";
      const number = "#" + graphic[3];
      return (
        label.startsWith(number + " in the " + series + ".") ||
        (text(a) === number + " in series" &&
          label === "search for all titles in the " + series)
      );
    });
  }
  const reverse = parts.at(-1) + ", " + parts.slice(0, -1).join(" ");
  const exact = (s, root = document) =>
    all("span,div,p,b,strong,h1,h2,h3,h4,a,label,li,button,em", root).filter(
      (e) =>
        text(e) === s && !Array.from(e.children).some((c) => text(c) === s),
    );
  function ancestor(e, test) {
    for (
      let p = e?.parentElement;
      p && p !== document.body;
      p = p.parentElement
    )
      if (test(p)) return p;
  }
  const ready = (e) =>
    visible(e) && !e.matches(":disabled,[aria-disabled=true]");
  async function click(e, verify, advance = false, extra = {}) {
    must(ready(e) && verify());
    must(await send(advance ? "advance" : "check", extra));
    must(ready(e) && verify());
    if (
      advance &&
      ["reads", "loans"].includes(j.phase) &&
      e.tagName === "A" &&
      e.target === "_blank"
    )
      e.target = "_self";
    e.click();
  }
  function due(s) {
    const date = s.match(
      /(?:checked out to you until|loan expires\s*:?)\s*([a-z]+ \d{1,2}, \d{4})/i,
    )?.[1];
    if (!date) return;
    const d = new Date(date + " 12:00 UTC");
    if (
      !Number.isFinite(+d) ||
      +d < Date.now() - 86400000 ||
      +d > Date.now() + 23 * 86400000
    )
      return;
    return d.toISOString().slice(0, 10);
  }
  function kindleButtons(root) {
    return all("a,button,[role=button],input[type=submit]", root).filter(
      (el) => {
        if (!ready(el)) return false;
        const label = text(el);
        if (
          label === "read with kindle" ||
          label === "read now with kindle" ||
          label === "read now withkindle"
        )
          return true;
        if (!["read with", "read now with"].includes(label)) return false;
        const accessible = clean(el.getAttribute("aria-label") || el.title);
        if (accessible === "read now with kindle") return true;
        return [el, ...el.querySelectorAll("img,svg,span,i,[role=img]")].some(
          (icon) =>
            [
              icon.getAttribute("alt"),
              icon.getAttribute("aria-label"),
              icon.getAttribute("title"),
              icon.querySelector("title")?.textContent,
            ].some((v) => clean(v) === "kindle") ||
            /(^|[^a-z])kindle([^a-z]|$)/i.test(
              icon.getAttribute("class") || "",
            ),
        );
      },
    );
  }
  const existing = () =>
    text(document.body).includes("this title is already in your account");
  async function loans() {
    // Only an exact title link for this edition, in an isolated loan card.
    function find() {
      const links = all("a[href]").filter(
        (a) =>
          a.origin === location.origin && /\/media\/\d+\/?$/.test(a.pathname),
      );
      const link = one(
        links.filter(
          (a) =>
            a.pathname.replace(/\/$/, "").endsWith("/media/" + j.media) &&
            text(a) === libraryTitle,
        ),
      );
      if (!link) return;
      const card = ancestor(link, (p) => {
        if (
          links.some(
            (x) =>
              p.contains(x) &&
              x.pathname.replace(/\/$/, "") !==
                link.pathname.replace(/\/$/, ""),
          )
        )
          return false;
        if (!exact(author, p).length && !exact("by " + author, p).length)
          return false;
        if (
          all("[data-media-id]", p).some(
            (x) => x.dataset.mediaId !== String(j.media),
          )
        )
          return false;
        return !!one(kindleButtons(p));
      });
      if (!card) return;
      const target = one(kindleButtons(card));
      const raw = text(card).match(
        /(?:due(?: date)?|expires?|loan ends|checked out (?:to you )?until)[: ]+(?:on )?([a-z]+ \d{1,2}, \d{4})/i,
      )?.[1];
      const date = raw ? must(due("loan expires: " + raw)) : null;
      return { target, date };
    }
    const { target, date } = await wait(find);
    await click(
      target,
      () => {
        const current = find();
        return current?.target === target && current.date === date;
      },
      true,
      { due: date },
    );
  }
  async function reads() {
    const matches = () =>
      editionMatches() &&
      text(one(all("h1.TitleDetailsHeading-title"))) === libraryTitle &&
      all(".TitleDetailsHeading-creatorLink").some((e) => text(e) === author) &&
      all(
        ".TitleDetails-formatHeading, #TitleDetailsSidebar-formatsHeader + ul li",
      ).some((e) => text(e) === "kindle book") &&
      location.pathname.endsWith("/media/" + j.media);
    const borrow = () =>
      one(
        all(
          '.js-borrow[data-type="ebook"][data-media-id="' + j.media + '"]',
        ).filter((e) => text(e) === "borrow"),
      );
    const first = await wait(() => existing() || (matches() && borrow()));
    if (existing()) return send("existing");
    await click(first, () => !existing() && matches() && borrow() === first);
    const modal = () =>
      one(
        all("[role=dialog],.reveal-modal,.modal,dialog").filter(
          (e) => text(e).includes("borrow for") && btn("cancel", e),
        ),
      ) ||
      ancestor(
        btn("cancel"),
        (e) => text(e).includes("borrow for") && btn("borrow", e),
      );
    const dialog = await wait(() => existing() || modal());
    if (existing()) return send("existing");
    const valid = () =>
      matches() &&
      modal() === dialog &&
      exact(libraryTitle, dialog).length === 1 &&
      /\bebook\b/.test(text(dialog));
    must(valid());
    const select = one(all("select", dialog));
    const chosen = () =>
      select
        ? clean(select.selectedOptions[0]?.textContent) === "21 days"
        : /borrow for 21 days\b/.test(text(dialog));
    if (select && !chosen()) {
      const option = must(
        one(
          [...select.options].filter(
            (o) => !o.disabled && clean(o.textContent) === "21 days",
          ),
        ),
      );
      must(await send("check"));
      select.value = option.value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await sleep(400);
    }
    const confirm = btn("borrow", dialog);
    await click(
      confirm,
      () => valid() && chosen() && btn("borrow", dialog) === confirm,
    );
    // Confirm the loan independently of the rendering of the Kindle logo.
    const confirmation = () => {
      const phrase = libraryTitle + " is checked out to you until";
      const candidates = all(
        "section,article,div,p,dialog,[role=dialog]",
      ).filter((p) => {
        const content = text(p);
        return (
          (content.startsWith(phrase) || content.includes(" " + phrase)) &&
          due(content)
        );
      });
      return one(
        candidates.filter(
          (p) => !candidates.some((child) => child !== p && p.contains(child)),
        ),
      );
    };
    const result = await wait(() => existing() || confirmation());
    if (existing()) return send("existing");
    const date = due(text(result));
    must(await send("loan", { due: date }));
    const findKindle = () => {
      const message = confirmation();
      if (!message || due(text(message)) !== date) return;
      const matches = kindleButtons(document);
      const target = one(matches);
      if (!target) return;
      const group = message.contains(target)
        ? message
        : ancestor(message, (p) => p.contains(target));
      if (group && location.pathname.endsWith("/media/" + j.media))
        return target;
    };
    const hint = document.createElement("aside");
    hint.style.cssText =
      "position:fixed;bottom:10px;left:10px;padding:14px;background:#163d36;color:white;z-index:2147483647;pointer-events:none";
    hint.textContent =
      "BookBridge saved your loan. Looking for the Kindle button…";
    document.body.append(hint);
    try {
      const kindle = await wait(findKindle);
      await click(kindle, () => findKindle() === kindle, true, { due: date });
      hint.textContent =
        "If Amazon hasn’t opened, click Read now with Kindle once. Your loan is saved.";
    } catch {
      hint.remove();
      throw Error("Kindle handoff incomplete");
    }
  }
  let reason = "";
  function libraryAction() {
    const label = "get library book";
    const controls =
      "button,a[href],input[type=submit],input[type=button],input[type=image],[role=button]";
    const actions = new Set();
    const check = (el, wrapper) => {
      if (!ready(el)) return;
      const labels = [
        el.innerText,
        el.getAttribute("aria-label"),
        el.getAttribute("alt"),
        el.value,
        el.title,
      ]
        .map(clean)
        .filter(Boolean);
      if (
        labels.some((l) =>
          /\b(buy|purchase|order|rent|subscribe|cart|pay|1-click)\b|[$€£]/.test(
            l,
          ),
        )
      )
        return;
      if (!wrapper && !labels.includes(label)) return;
      if (wrapper && labels.some((l) => l !== label && l !== "submit")) return;
      if (
        el.tagName === "A" &&
        el.hasAttribute("href") &&
        el.origin !== location.origin
      )
        return;
      if (
        el.form &&
        (el.hasAttribute("formaction")
          ? new URL(el.formAction, location.href)
          : new URL(el.form.action, location.href)
        ).origin !== location.origin
      )
        return;
      actions.add(el);
    };
    for (const el of all(controls)) check(el, false);
    // Amazon can put the visible label beside a transparent submit input.
    for (const box of all(".a-button,.a-button-inner")) {
      if (text(box) !== label) continue;
      const inner = all(controls, box);
      if (inner.length === 1) check(inner[0], true);
    }
    const unique = [...actions].filter(
      (el) => ![...actions].some((other) => other !== el && el.contains(other)),
    );
    reason =
      unique.length > 1
        ? "Multiple library buttons"
        : "Library button not verified";
    return one(unique);
  }
  async function redeem() {
    function inspect() {
      const body = text(document.body);
      reason = "Already in Kindle library";
      if (body.includes("already in your kindle library")) return;
      reason = "Missing library lending notice";
      if (!body.includes("about library lending")) return;
      reason = "Title mismatch";
      const titles = [
        title,
        title + " kindle version",
        title + " kindle edition",
        title + "kindle version",
        title + "kindle edition",
      ];
      const primary = all("h1,#productTitle,#ebooksProductTitle");
      if (primary.length && !primary.some((e) => titles.includes(text(e))))
        return;
      if (
        !all(
          "h1,h2,#productTitle,#ebooksProductTitle,#title,.a-size-extra-large,.a-size-large,.a-text-bold,[role=heading]",
        ).some((e) => titles.includes(text(e))) &&
        !body
          .split("about library lending")[0]
          .includes(title + " kindle version")
      )
        return;
      reason = "Author mismatch";
      const byline = body.replace(/\s*\(author\)/g, " (author)");
      if (
        !byline.includes("by " + author + " (author)") &&
        !byline.includes("by" + author + " (author)")
      )
        return;
      reason =
        "Cannot verify Amazon loan expiration. READS: " + (j.due || "unknown");
      const expiry = due(body);
      if (!expiry) return;
      // Keep the READS due date even if Amazon displays the next calendar day.
      if (j.due && expiry !== j.due) {
        const delta = Date.parse(expiry) - Date.parse(j.due);
        if (delta !== 86400000) {
          reason = "Loan dates differ. READS: " + j.due + ", Amazon: " + expiry;
          return;
        }
      }
      reason = "Cannot verify the Get Library Book button";
      const target = libraryAction();
      if (!target) return;
      reason = "BookBridge could not confirm the handoff";
      return { target, expiry };
    }
    const { target, expiry } = await wait(inspect);
    await click(
      target,
      () => {
        const current = inspect();
        return current?.target === target && current.expiry === expiry;
      },
      true,
      j.due ? {} : { due: expiry },
    );
  }
  // Use the visible book text, never the position or the profile count.
  const kidsText = (e) =>
    clean(e.innerText || e.textContent).replace(/[\u200b-\u200f\ufeff]/g, "");
  function leaves(label, root = document) {
    const list = all(
      "div,p,span,li,h1,h2,h3,h4,h5,h6,small,b,strong,a,button,label,section,article,[role=heading]",
      root,
    ).filter((e) => kidsText(e) === label);
    return list.filter((e) => !list.some((x) => x !== e && e.contains(x)));
  }
  function action(label, p) {
    const matches = all(
      "button,[role=button],input[type=button],input[type=submit]",
      p,
    ).filter((e) => text(e) === label);
    if (matches.length) return one(matches);
    return one(
      leaves(label, p).filter((e) => getComputedStyle(e).cursor === "pointer"),
    );
  }
  function drawer() {
    const heading = one(leaves("manage access"));
    return ancestor(heading, (p) => action("done", p) && action("cancel", p));
  }
  // The Amazon book card paints its metadata inside an aria-hidden flex child.
  // Only read rendered text here. Click targets still require normal visibility.
  function bookLabels(p, label) {
    const nodes = Array.from(
      p.querySelectorAll("p,span,div,h1,h2,h3,h4,h5,h6,small,b,strong,label"),
    ).filter(
      (e) =>
        e.getClientRects().length &&
        !e.closest("[hidden],[inert]") &&
        getComputedStyle(e).visibility === "visible" &&
        kidsText(e) === label,
    );
    return nodes.filter((e) => !nodes.some((n) => n !== e && e.contains(n)));
  }
  function identifies(p) {
    const bylines = [
      ...bookLabels(p, "book by " + reverse),
      ...bookLabels(p, "book by " + author),
    ];
    const content = kidsText(p);
    return (
      bookLabels(p, title).length === 1 &&
      bylines.length === 1 &&
      (content.match(/book by /g) || []).length === 1
    );
  }
  function row() {
    const selector = ".content-card-container .content-card-clickable";
    if (document.querySelector(selector)) {
      const cards = all(selector).filter(
        (card) =>
          !card.closest("a[href],[disabled],[aria-disabled=true]") &&
          identifies(card),
      );
      reason =
        cards.length > 1
          ? "Multiple matching Amazon cards."
          : "Amazon card title and author could not be verified.";
      return one(cards);
    }
    const titles = leaves(title);
    const rows = [];
    for (const label of titles) {
      const block = ancestor(label, (p) => identifies(p));
      if (!block) continue;
      // The title and byline often share a non-clickable text wrapper.
      const hit = label.closest(
        'button,[role=button],a,[onclick],[tabindex="0"]',
      );
      const target =
        hit && (block.contains(hit) || hit === block || identifies(hit))
          ? hit
          : label;
      if (target.closest("a[href], [aria-disabled=true], [disabled]")) continue;
      rows.push(target);
    }
    reason =
      rows.length > 1
        ? "More than one matching book."
        : "Could not match the title and author.";
    return one(rows);
  }
  const switchSelector =
    "input[type=checkbox],[role=switch],[role=checkbox],button[aria-pressed],[role=button][aria-pressed]";
  function switches(root) {
    const items = all(switchSelector, root);
    return items.filter((x) => !items.some((y) => x !== y && x.contains(y)));
  }
  function access() {
    reason =
      "Waiting for Manage access. If it stays closed, click the book title once.";
    const p = drawer();
    if (!p) return;
    reason = "The book in Manage access could not be verified.";
    if (!identifies(p)) return;
    reason = "Could not verify both profile switches. Leave the panel open.";
    const items = switches(p);
    if (items.length !== 2) return;
    const state = {};
    for (const name of ["orri", "solvei"]) {
      const other = name === "orri" ? "solvei" : "orri";
      const label = one(leaves(name, p));
      const group =
        label &&
        ancestor(
          label,
          (g) =>
            p.contains(g) &&
            switches(g).length === 1 &&
            !leaves(other, g).length,
        );
      const named = one(
        items.filter((x) => clean(x.getAttribute("aria-label")) === name),
      );
      const el = group ? switches(group)[0] : named;
      if (
        !el ||
        !items.includes(el) ||
        (named && named !== el) ||
        clean(el.getAttribute("aria-label")).includes(other)
      )
        return;
      const values = [
        el.getAttribute("aria-checked"),
        el.getAttribute("aria-pressed"),
      ].filter((v) => v !== null);
      if (el.matches("input")) {
        if (el.indeterminate) return;
        values.push(String(el.checked));
      }
      if (new Set(values).size !== 1 || !["true", "false"].includes(values[0]))
        return;
      state[name] = { el, on: values[0] === "true" };
    }
    if (state.orri.el === state.solvei.el) return;
    return state;
  }
  async function kids() {
    must(j.child === "Orri");
    const hint = document.createElement("aside");
    hint.style.cssText =
      "position:fixed;bottom:14px;left:14px;max-width:85%;border-radius:10px;padding:14px;background:#163d36;color:white;z-index:2147483647;pointer-events:none";
    hint.textContent = "BookBridge is checking Amazon Kids…";
    document.body.append(hint);
    try {
      const target = await wait(() => (drawer() ? true : row()));
      if (target !== true) {
        target.scrollIntoView({ block: "nearest" });
        await click(target, () => !drawer() && row() === target);
        hint.textContent =
          "If Manage access stays closed, click the title once. BookBridge will check the switches.";
      }
      const initial = await wait(access),
        other = initial.solvei.on;
      const valid = (on) => {
        const a = access();
        if (!a) return false;
        reason =
          "The profile settings changed unexpectedly. Check both switches before saving.";
        must(a.solvei.on === other);
        return a.orri.on === on;
      };
      if (j.phase === "verify") {
        reason =
          "Amazon did not confirm sharing after reload. Check both profiles.";
        must(initial.orri.on && other === j.other);
      }
      if (!initial.orri.on) {
        hint.textContent = "Enabling access for Orri…";
        await click(
          initial.orri.el,
          () => valid(false) && access().orri.el === initial.orri.el,
        );
        await wait(() => valid(true));
        await sleep(450);
        const done = action("done", drawer());
        await click(
          done,
          () => valid(true) && action("done", drawer()) === done,
        );
        reason = "Amazon did not close Manage access after saving.";
        await wait(() => !drawer());
        hint.textContent = "Checking saved access…";
        await sleep(1000);
        await send("reload", { other });
        return;
      }
      must(valid(true));
      const cancel = action("cancel", drawer());
      await click(
        cancel,
        () => valid(true) && action("cancel", drawer()) === cancel,
      );
      await wait(() => !drawer());
      await send("advance");
    } finally {
      hint.remove();
    }
  }
  try {
    if (j.phase === "reads") await reads();
    else if (j.phase === "loans") await loans();
    else if (j.phase === "redeem") await redeem();
    else if (j.phase === "success") {
      await wait(() =>
        text(document.body).includes(
          "your digital library book will be delivered",
        ),
      );
      await send("advance");
    } else if (j.phase === "kids" || j.phase === "verify") await kids();
  } catch {
    await send("fail");
    const notice = document.createElement("div");
    notice.textContent = ["redeem", "kids", "verify"].includes(j.phase)
      ? "BookBridge paused. " +
        (reason || "Could not verify Amazon settings.").replace(/\.?$/, ".")
      : j.phase === "loans"
        ? "BookBridge could not verify a unique Kindle button for this loan. No new loan was requested. Check the title and author."
        : j.phase === "reads" &&
            text(document.body).includes(
              libraryTitle + " is checked out to you until",
            )
          ? "Already borrowed. Click Read now with Kindle once to continue. Check BookBridge for the loan."
          : "BookBridge stopped here. Check your loan and sharing settings before continuing manually.";
    notice.style.cssText =
      "position:fixed;bottom:10px;left:10px;max-width:80%;padding:15px;background:#163d36;color:white;z-index:2147483647";
    document.body.append(notice);
  }
})();
