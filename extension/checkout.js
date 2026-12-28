(async () => {
  const j = await browser.runtime.sendMessage({ op: "claim" });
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
      j.phase === "reads" &&
      e.tagName === "A" &&
      e.target === "_blank"
    )
      e.target = "_self";
    e.click();
  }
  function due(s) {
    const date = s.match(
      /(?:checked out to you until|loan expires:?)\s+([a-z]+ \d{1,2}, \d{4})/i,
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
  async function reads() {
    const matches = () =>
      text(one(all("h1.TitleDetailsHeading-title"))) === title &&
      all(".TitleDetailsHeading-creatorLink").some((e) => text(e) === author) &&
      all(".TitleDetails-formatHeading").some(
        (e) => text(e) === "kindle book",
      ) &&
      location.pathname.endsWith("/media/" + j.media);
    const borrow = () =>
      one(
        all(
          '.js-borrow[data-type="ebook"][data-media-id="' + j.media + '"]',
        ).filter((e) => text(e) === "borrow"),
      );
    await click(
      await wait(() => matches() && borrow()),
      () => matches() && !!borrow(),
    );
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
    const dialog = await wait(modal);
    const valid = () =>
      matches() &&
      modal() === dialog &&
      exact(title, dialog).length === 1 &&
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
    const kindle = await wait(() => btn("read now with kindle"));
    const message = () =>
      ancestor(
        kindle,
        (p) =>
          text(p).includes(title + " is checked out to you until") &&
          due(text(p)),
      );
    const date = due(text(must(message())));
    await click(
      kindle,
      () =>
        !!message() &&
        due(text(message())) === date &&
        text(kindle) === "read now with kindle",
      true,
      { due: date },
    );
  }
  async function redeem() {
    const valid = () => {
      const body = text(document.body);
      return (
        all("h1,h2,#productTitle,#ebooksProductTitle").some((e) =>
          [
            title,
            title + " kindle version",
            title + " kindle edition",
          ].includes(text(e)),
        ) &&
        body.includes("by " + author + " (author)") &&
        body.includes("about library lending") &&
        due(body) === j.due &&
        !body.includes("already in your kindle library")
      );
    };
    const target = await wait(() => valid() && btn("get library book"));
    await click(
      target,
      () => valid() && target === btn("get library book"),
      true,
    );
  }
  const drawer = () =>
    ancestor(
      one(exact("manage access")),
      (p) => btn("done", p) && btn("cancel", p),
    );
  function row() {
    const authors = [
      ...exact("book by " + reverse),
      ...exact("book by " + author),
    ];
    const rows = authors.map((a) =>
      ancestor(
        a,
        (p) =>
          exact(title, p).length === 1 &&
          all("div,span,p", p).filter(
            (e) =>
              text(e).startsWith("book by ") &&
              !Array.from(e.children).some((c) =>
                text(c).startsWith("book by "),
              ),
          ).length === 1,
      ),
    );
    return one(rows.filter(Boolean));
  }
  const switches = (p) =>
    all("[role=switch],input[type=checkbox],[role=checkbox]", p);
  function access() {
    const p = drawer();
    if (
      !p ||
      exact(title, p).length !== 1 ||
      !(
        exact("book by " + reverse, p).length ||
        exact("book by " + author, p).length
      )
    )
      return;
    const items = switches(p);
    if (items.length !== 2) return;
    const state = {};
    for (const name of ["orri", "solvei"]) {
      const label = one(exact(name, p));
      if (!label) return;
      const group = ancestor(
        label,
        (g) =>
          p.contains(g) &&
          switches(g).length === 1 &&
          !exact(name === "orri" ? "solvei" : "orri", g).length,
      );
      if (!group) return;
      const el = switches(group)[0];
      const checked = el.matches("input")
        ? String(el.checked)
        : el.getAttribute("aria-checked");
      if (!["true", "false"].includes(checked)) return;
      state[name] = { el, on: checked === "true" };
    }
    if (state.orri.el === state.solvei.el) return;
    return state;
  }
  async function kids() {
    must(j.child === "Orri");
    async function inspect() {
      const target = await wait(() => !drawer() && row());
      await click(target, () => !drawer() && row() === target);
      return wait(access);
    }
    const initial = await inspect(),
      other = initial.solvei.on;
    const valid = (on) => {
      const a = access();
      return a?.orri.on === on && a.solvei.on === other;
    };
    if (j.phase === "verify") must(initial.orri.on && other === j.other);
    if (!initial.orri.on) {
      await click(
        initial.orri.el,
        () => valid(false) && access().orri.el === initial.orri.el,
      );
      await wait(() => valid(true));
      await sleep(450);
      const done = btn("done", drawer());
      await click(done, () => valid(true) && btn("done", drawer()) === done);
      await wait(() => !drawer());
      await sleep(1000);
      await send("reload", { other });
      return;
    }
    must(valid(true));
    await click(btn("cancel", drawer()), () => valid(true));
    await wait(() => !drawer());
    await send("advance");
  }
  try {
    if (j.phase === "reads") await reads();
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
    notice.textContent =
      "BookBridge stopped here. Check your loan and sharing settings before continuing manually.";
    notice.style.cssText =
      "position:fixed;bottom:10px;left:10px;max-width:80%;padding:15px;background:#163d36;color:white;z-index:2147483647";
    document.body.append(notice);
  }
})();
