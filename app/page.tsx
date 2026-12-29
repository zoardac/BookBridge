"use client";
import { useEffect, useState } from "react";
import { createClient } from "@supabase/supabase-js";
import {
  Inbox,
  Bookmark,
  BookOpen,
  Coins,
  LogOut,
  RefreshCw,
  Search,
  ArrowUpRight,
  Check,
  ChevronDown,
  Users,
  Undo2,
  X,
  BookCheck,
  Eye,
  LibraryBig,
} from "lucide-react";
import { Button } from "../components/ui/button";
import {
  canQueue,
  centralDate,
  countdown,
  expired,
  loansURL,
  remaining,
  type Book,
  type Stage,
  change,
  checkoutURL,
  needsSharing,
  parentURL,
  savings,
  money,
  link,
} from "../lib/model";
import { eligibleForPickup } from "../lib/dispatch";
import { sample } from "../lib/demo";
const endpoint = process.env.NEXT_PUBLIC_SUPABASE_URL,
  key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const demo = process.env.NODE_ENV === "development" && !endpoint && !key;
const client =
  endpoint && key
    ? createClient(endpoint, key, { auth: { flowType: "pkce" } })
    : null;
const nav = ["Requests", "Watchlist", "Bookshelf", "Savings"];
const icons = [Inbox, Bookmark, BookOpen, Coins];
const labels = {
  available: "Available now",
  missing: "No exact match",
  waitlist: "Waitlist",
  unknown: "Check library",
  incompatible: "Not Kindle compatible",
};
const stages = {
  pending: "Pending",
  approved: "Approved",
  borrowed: "Reading",
  finished: "Finished",
  watch: "Watching",
  declined: "Declined",
};
const date = (s: string) =>
  new Date(s).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const cache = "bookbridge-sample-1";
function Brand() {
  return (
    <div className="brand">
      <img src="/bridge.svg" alt="" width="38" />
      BookBridge
    </div>
  );
}
function Cover({ b }: { b: Book }) {
  const [failed, set] = useState(false);
  if (b.cover && !failed)
    return (
      <img className="cover" src={b.cover} onError={() => set(true)} alt="" />
    );
  const n = Number(b.id.slice(-1)) || 0;
  return (
    <div className={"cover art c" + (n % 4)} aria-hidden>
      <small>✦</small>
      {b.title.slice(0, 45)}
      <svg viewBox="0 0 100 62">
        <circle cx="66" cy="21" r="15" fill="#ffdf9e" />
        <path d="M0 48L31 13 54 38 68 30 100 54V62H0" fill="#ffffff77" />
        <path d="M0 41Q25 30 48 45T100 36V65H0" fill="#102d43aa" />
        <path d="M0 61Q35 40 72 51L100 58V65H0" fill="#0b302f" />
      </svg>
    </div>
  );
}
async function api(update?: object, pickup = false) {
  const session = (await client!.auth.getSession()).data.session;
  if (!session) throw Error("Please sign in again.");
  const res = await fetch(pickup ? "/api/books?pickup=1" : "/api/books", {
    method: update ? "PATCH" : "GET",
    headers: {
      authorization: "Bearer " + session.access_token,
      "Content-Type": "application/json",
    },
    body: update ? JSON.stringify(update) : undefined,
    cache: "no-store",
  });
  if (!res.ok)
    throw Error(
      res.status === 403
        ? "This Google account does not have family access."
        : res.status === 409
          ? "This book changed. Refresh before trying again."
          : "Could not reach the family library. Try refreshing.",
    );
  return res.json();
}
export default function Home() {
  const [copied, copy] = useState("");
  const [books, set] = useState<Book[]>([]),
    [tab, go] = useState(0),
    [user, login] = useState(""),
    [err, error] = useState(""),
    [busy, wait] = useState(false);
  const [child, pick] = useState(""),
    [q, search] = useState(""),
    [closed, archive] = useState(false),
    [message, note] = useState("");
  const [today, setToday] = useState("");
  useEffect(() => {
    const tick = () => setToday(centralDate());
    tick();
    const timer = setInterval(tick, 60000);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, []);
  const [focusId, focusBook] = useState("");
  useEffect(() => {
    const shelf =
      new URLSearchParams(location.search).get("shelf") ||
      sessionStorage.getItem("bbShelfLogin");
    sessionStorage.removeItem("bbShelfLogin");
    const id =
      shelf ||
      new URLSearchParams(location.search).get("watch") ||
      sessionStorage.getItem("bbWatchLogin") ||
      "";
    sessionStorage.removeItem("bbWatchLogin");
    if (/^[a-f0-9-]{36}$/i.test(id)) {
      go(shelf ? 2 : 1);
      focusBook(id);
    }
  }, []);
  async function refresh() {
    wait(true);
    error("");
    try {
      set(
        demo
          ? JSON.parse(localStorage.getItem(cache) || "null") || sample()
          : await api(),
      );
    } catch (e) {
      error((e as Error).message);
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    if (demo) {
      login("Demo");
      void refresh();
      return;
    }
    if (!client) return;
    const { data } = client.auth.onAuthStateChange((event, s) => {
      if (!s) {
        set([]);
        login("");
        return;
      }
      if (event === "SIGNED_IN" || event === "INITIAL_SESSION") {
        login(s.user.email || "Parent");
        setTimeout(refresh, 0);
      }
    });
    return () => data.subscription.unsubscribe();
  }, []);
  function navigate(n: number) {
    if (focusId) {
      focusBook("");
      history.replaceState(history.state, "", "/");
    }
    go(n);
    search("");
    archive(false);
    note("");
  }
  async function move(
    b: Book,
    stage: Stage,
    destination?: string | null,
    shared?: boolean,
    due?: string,
    intent?: "date" | "rewatch" | "auto",
  ) {
    // Open during the tap, then navigate only after a successful write.
    const next =
      destination && !demo ? window.open("about:blank", "_blank") : null;
    if (next) {
      next.opener = null;
      next.document.title = "Saving BookBridge update";
      next.document.body.textContent = "Saving your update…";
    }
    wait(true);
    error("");
    try {
      const updated = demo
        ? {
            ...b,
            ...change(b, stage, new Date().toISOString(), shared),
            loan_due:
              stage === "borrowed" || stage === "finished"
                ? (due ?? b.loan_due)
                : null,
            queued_at: intent === "auto" ? new Date().toISOString() : null,
            ...(intent === "rewatch"
              ? {
                  id: crypto.randomUUID(),
                  availability: "unknown",
                  requested: new Date().toISOString(),
                }
              : {}),
          }
        : await api({
            id: b.id,
            stage,
            revision: b.revision,
            shared,
            due,
            intent,
          });
      const all =
        intent === "rewatch"
          ? [updated, ...books]
          : books.map((x) => (x.id === b.id ? updated : x));
      if (demo) localStorage.setItem(cache, JSON.stringify(all));
      set(all);
      if (intent === "rewatch") {
        navigate(1);
        pick("");
        focusBook(updated.id);
      }
      if (intent === "auto" || (b.stage === "watch" && stage === "approved"))
        navigate(0);
      note(
        b.title +
          " · " +
          (intent === "auto"
            ? "Approved. Firefox can start this loan automatically within 24 hours."
            : intent === "date"
              ? "Due date saved"
              : intent === "rewatch"
                ? "Watching again"
                : shared === true
                  ? "Sharing confirmed for " + b.child
                  : shared === false
                    ? "Sharing reopened"
                    : stage === "approved"
                      ? "Approval saved. No automatic delivery was requested."
                      : needsSharing(updated)
                        ? "Loan recorded. Confirm sharing after Amazon."
                        : stages[stage]),
      );
      if (destination && !demo) {
        if (next && !next.closed) next.location.replace(destination);
        else window.location.assign(destination);
      }
      return updated as Book;
    } catch (e) {
      next?.close();
      error((e as Error).message);
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    if (demo || !user) return;
    async function record(event: Event) {
      const { id, revision, action, due, nonce } = JSON.parse(
        (event as CustomEvent<string>).detail,
      );
      if (action === "pickup" || action === "confirmPickup") {
        let payload: object = { unavailable: true };
        try {
          if (!busy) {
            if (action === "pickup") {
              payload = await api(undefined, true);
            } else {
              const fresh: Book[] = await api();
              const claimed = fresh.find(
                (item) =>
                  item.id === id &&
                  item.revision === revision &&
                  item.stage === "approved" &&
                  item.child === "Orri" &&
                  !item.loan &&
                  !item.auto_ticket,
              );
              if (claimed) {
                set(fresh);
                payload = { confirmed: true };
              }
            }
          }
        } catch {
          /* A logged-out or unreachable dashboard cannot start a loan. */
        }
        window.dispatchEvent(
          new CustomEvent("bb:result", {
            detail: JSON.stringify({ nonce, ...payload }),
          }),
        );
        return;
      }
      const b = books.find(
        (x) => x.id === id && x.revision === revision && x.child === "Orri",
      );
      let result: Book | undefined;
      if (b && !busy) {
        if (
          action === "approve" &&
          ["pending", "watch"].includes(b.stage) &&
          checkoutURL(b)
        )
          result = await move(b, "approved");
        if (action === "loan" && b.stage === "approved" && due)
          result = await move(b, "borrowed", null, undefined, due);
        if (action === "share" && needsSharing(b))
          result = await move(b, "borrowed", null, true);
      }
      window.dispatchEvent(
        new CustomEvent("bb:result", {
          detail: JSON.stringify({ nonce, revision: result?.revision }),
        }),
      );
    }
    window.addEventListener("bb:record", record);
    return () => window.removeEventListener("bb:record", record);
  }, [books, user, busy]);
  // While waiting on a phone, reflect the Mac's progress. Never replace a
  // newer revision or let a slow poll interfere with checkout writes.
  useEffect(() => {
    if (
      !user ||
      demo ||
      busy ||
      !books.some(
        (b) =>
          b.queued_at &&
          !b.shared_at &&
          Date.now() - Date.parse(b.queued_at) < 86400000,
      )
    )
      return;
    let live = true;
    const timer = setInterval(async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const fresh: Book[] = await api();
        if (live)
          set((old) =>
            old.map((b) => {
              const next = fresh.find((x) => x.id === b.id);
              return next && next.revision > b.revision ? next : b;
            }),
          );
      } catch {
        /* Manual refresh surfaces connection errors. */
      }
    }, 20000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [user, books, busy]);
  if (!user)
    return (
      <main className="login">
        <Brand />
        <h1>Family library</h1>
        <p>
          {client
            ? "Sign in with a parent account to review requests."
            : demo
              ? "Loading sample books…"
              : "Connect Supabase to open your private library."}
        </p>
        {client && (
          <Button
            onClick={async () => {
              if (focusId)
                sessionStorage.setItem(
                  tab === 2 ? "bbShelfLogin" : "bbWatchLogin",
                  focusId,
                );
              const { error: e } = await client.auth.signInWithOAuth({
                provider: "google",
                options: { redirectTo: location.origin + "/" },
              });
              if (e) error(e.message);
            }}
          >
            Continue with Google
          </Button>
        )}
        {err}
      </main>
    );
  const children = Array.from(new Set(books.map((b) => b.child)));
  const family = books.filter((b) => !child || child === b.child);
  const queued = (b: Book) => !!b.queued_at && b.stage === "pending";
  const urgency = (b: Book) =>
    b.stage === "finished"
      ? 100000
      : expired(b, today)
        ? 90000
        : (remaining(b, today) ?? 80000);
  const queue = family
    .filter((b) => ["pending", "approved"].includes(b.stage) || needsSharing(b))
    .sort((a, b) => Number(queued(b)) - Number(queued(a)));
  const groups = [
    closed ? family.filter((b) => b.stage === "declined") : queue,
    family
      .filter((b) => b.stage === "watch")
      .sort((a, b) => Number(b.id === focusId) - Number(a.id === focusId)),
    family
      .filter((b) => b.loan)
      .sort(
        (a, b) =>
          Number(b.id === focusId) - Number(a.id === focusId) ||
          urgency(a) - urgency(b),
      ),
    family.filter((b) => b.loan),
  ];
  const list = groups[tab].filter((b) =>
    (b.title + " " + b.author).toLowerCase().includes(q.trim().toLowerCase()),
  );
  const subtitles = [
    queue.filter((b) => !b.loan && b.availability === "available").length +
      " available now · " +
      queue.filter((b) => b.stage === "pending" && !queued(b)).length +
      " awaiting review" +
      (queue.some(queued)
        ? " · " + queue.filter(queued).length + " queued for Firefox"
        : "") +
      (queue.some(needsSharing)
        ? " · " + queue.filter(needsSharing).length + " to share"
        : ""),
    "Hourly alerts when enabled · Up to 20 titles per check.",
    groups[2].filter((b) => b.stage === "borrowed" && urgency(b) <= 3).length +
      " due within 3 days · " +
      groups[2].filter((b) => expired(b, today)).length +
      " expired",
    "Estimated Amazon value of confirmed library loans, counted once per title and author.",
  ];
  return (
    <>
      <header>
        <div className="wrap bar">
          <Brand />
          <nav>
            {nav.map((name, n) => {
              const Icon = icons[n];
              return (
                <button
                  key={name}
                  aria-current={tab === n ? "page" : undefined}
                  onClick={() => navigate(n)}
                >
                  <Icon size={18} />
                  {name}
                </button>
              );
            })}
          </nav>
          <div className="tools">
            {demo ? (
              <button
                onClick={() => {
                  localStorage.removeItem(cache);
                  pick("");
                  navigate(0);
                  void refresh();
                }}
              >
                Reset demo
              </button>
            ) : (
              <button
                title="Sign out"
                aria-label="Sign out"
                onClick={() => client?.auth.signOut()}
              >
                <LogOut size={18} />
              </button>
            )}
            <span title={user}>{user[0].toUpperCase()}</span>
          </div>
        </div>
      </header>
      <main className="wrap">
        <section className="hero">
          <div>
            <div className="eyebrow">
              {demo ? "Demo library" : "Family library"} &nbsp; / &nbsp;
              Tennessee READS
            </div>
            <h1 className={tab === 3 ? "long" : ""}>
              {tab === 3 ? money(savings(family)) + " in books" : nav[tab]}
            </h1>
            <p>{subtitles[tab]}</p>
            {!demo && <div data-bb-receiver="" />}
          </div>
          <img src="/shelf.svg" alt="" />
        </section>
        <div className="controls">
          <label className="field grow">
            <Search size={18} />
            <input
              aria-label="Find books"
              type="search"
              value={q}
              onChange={(e) => search(e.target.value)}
              placeholder="Title or author"
            />
          </label>
          <label className="field">
            <Users size={17} />
            <select
              aria-label="Reader"
              value={child}
              onChange={(e) => pick(e.target.value)}
            >
              <option value="">All readers</option>
              {children.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <ChevronDown size={15} />
          </label>
          <Button
            variant="outline"
            aria-label="Refresh"
            onClick={refresh}
            disabled={busy}
          >
            <RefreshCw size={17} className={busy ? "animate-spin" : ""} />
          </Button>
        </div>
        <div className="row">
          <strong>
            {tab === 0
              ? closed
                ? "Declined"
                : "Open requests"
              : ["", "Watching", "Reading & finished", "Confirmed loans"][
                  tab
                ]}{" "}
            <b>{list.length}</b>
          </strong>
          {tab === 0 && (
            <button
              onClick={() => {
                archive(!closed);
                note("");
              }}
            >
              {closed ? "View open requests" : "View declined"}
            </button>
          )}
        </div>
        {err && <p role="alert">{err}</p>}
        {message && (
          <p className="notice" role="status">
            {message}
            <button aria-label="Dismiss" onClick={() => note("")}>
              <X size={16} />
            </button>
          </p>
        )}
        {!list.length && !err && (
          <div className="empty">
            <LibraryBig />
            {busy
              ? "Loading…"
              : q
                ? "No matching books"
                : !books.length
                  ? "New Kindle requests will appear here after sync."
                  : "No books here yet."}
          </div>
        )}
        <div className="cards">
          {list.map((b) => {
            function action(
              stage: Stage,
              text: string,
              Icon = Check,
              primary = false,
              destination?: string | null,
              shared?: boolean,
            ) {
              return (
                <Button
                  disabled={busy}
                  variant={primary ? "default" : "outline"}
                  onClick={() => move(b, stage, destination, shared)}
                >
                  <Icon size={15} />
                  {text}
                </Button>
              );
            }
            const start = checkoutURL(b);
            const days = remaining(b, today || centralDate());
            const ended = days !== null && days < 0;
            const watching = books.some(
              (x) =>
                x.stage === "watch" &&
                x.child === b.child &&
                x.title === b.title &&
                x.author === b.author,
            );
            const approve = action(
              "approved",
              start ? "Approve & open" : "Approve only",
              start ? ArrowUpRight : Check,
              true,
              start,
            );
            return (
              <article key={b.id}>
                <div className="row">
                  <span className="reader">
                    <i
                      data-tone={
                        Array.from(b.child).reduce(
                          (a, c) => a + c.charCodeAt(0),
                          0,
                        ) % 3
                      }
                    >
                      {b.child[0]}
                    </i>
                    {b.child}
                  </span>
                  <span>
                    {b.loan ? "Borrowed " : "Requested "}
                    {date(b.loan || b.requested)}
                  </span>
                </div>
                <div className="book">
                  <Cover b={b} />
                  <div>
                    <small className={b.loan ? "borrowed" : b.availability}>
                      {queued(b)
                        ? "Queued for Firefox"
                        : needsSharing(b)
                          ? "Ready to share"
                          : b.loan
                            ? stages[b.stage]
                            : labels[b.availability]}
                    </small>
                    <h2>{b.title}</h2>
                    <p>{b.author}</p>
                    <p className="price">{money(b.cents)} on Amazon</p>
                  </div>
                </div>
                {tab === 2 && b.loan && (
                  <section
                    className="guide loanpanel"
                    data-tone={
                      ended
                        ? "expired"
                        : days !== null && days <= 3
                          ? "soon"
                          : "normal"
                    }
                  >
                    <strong>
                      {countdown(days)}
                      {b.loan_due &&
                        " · " +
                          new Date(
                            b.loan_due + "T12:00:00Z",
                          ).toLocaleDateString("en-US", {
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                            timeZone: "UTC",
                          })}
                    </strong>
                    <div>
                      {!demo && (
                        <a href={loansURL} target="_blank" rel="noreferrer">
                          Check renewal options ↗
                        </a>
                      )}
                      {ended &&
                        (watching ? (
                          <span>Already watching</span>
                        ) : (
                          <button
                            disabled={busy}
                            onClick={() =>
                              move(
                                b,
                                "watch",
                                null,
                                undefined,
                                undefined,
                                "rewatch",
                              )
                            }
                          >
                            Watch again
                          </button>
                        ))}
                    </div>
                    <details key={b.loan_due || "empty"}>
                      <summary>
                        {b.loan_due ? "Update after renewal" : "Add due date"}
                      </summary>
                      <p>
                        Enter the date shown on your READS loan. Saving updates
                        BookBridge only.
                      </p>
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const value = String(
                            new FormData(e.currentTarget).get("due"),
                          );
                          if (value && value !== b.loan_due)
                            void move(
                              b,
                              b.stage,
                              null,
                              undefined,
                              value,
                              "date",
                            );
                        }}
                      >
                        <input
                          type="date"
                          name="due"
                          aria-label={"Due date for " + b.title}
                          defaultValue={b.loan_due || ""}
                          required
                        />
                        <Button disabled={busy} type="submit">
                          Save date
                        </Button>
                      </form>
                    </details>
                  </section>
                )}
                {tab !== 3 &&
                  !demo &&
                  ["pending", "approved"].includes(b.stage) &&
                  ["unknown", "missing"].includes(b.availability) && (
                    <section className="guide">
                      <strong>Waiting for a verified Kindle edition</strong>
                      <p>
                        Approval alone won’t start a loan. After a match, undo
                        any manual approval and choose auto-delivery.
                      </p>
                    </section>
                  )}
                {tab !== 3 && !demo && canQueue(b) && (
                  <Button
                    className="queueAction"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      if (
                        window.confirm(
                          "Authorize your Mac to borrow “" +
                            b.title +
                            "” for 21 days and share it with Orri via Amazon Kids? Firefox can start automatically for the next 24 hours. No purchase.",
                        )
                      )
                        void move(
                          b,
                          "pending",
                          null,
                          undefined,
                          undefined,
                          "auto",
                        );
                    }}
                  >
                    Approve auto-delivery on Mac
                  </Button>
                )}
                {queued(b) && (
                  <section className="guide">
                    <strong>
                      {b.auto_ticket
                        ? eligibleForPickup(b)
                          ? "Waiting for Mac"
                          : "Approval expired"
                        : "Manual approval"}
                    </strong>
                    <p>
                      {b.auto_ticket
                        ? eligibleForPickup(b)
                          ? "Keep BookBridge open in Firefox with auto-delivery on. You can cancel until pickup."
                          : "Cancel the queue and approve again to restart."
                        : "Open Firefox and choose Approve & Deliver."}
                    </p>
                  </section>
                )}
                {!b.loan && (
                  <div className="row detail">
                    <span>
                      {queued(b) ? "Approved" : stages[b.stage]} · Last check{" "}
                      {date(b.checked)}
                    </span>
                    {!demo && (
                      <a target="_blank" rel="noreferrer" href={link(b)}>
                        {b.media ? "View ebook" : "Search READS"}{" "}
                        <ArrowUpRight size={15} />
                      </a>
                    )}
                  </div>
                )}
                {tab !== 3 && (b.stage === "approved" || needsSharing(b)) && (
                  <section className="guide">
                    <strong>
                      {b.stage === "approved"
                        ? b.queued_at
                          ? "Mac picked up this approval"
                          : "1 of 2 · Library checkout"
                        : "2 of 2 · Share with " + b.child}
                    </strong>
                    {b.stage === "approved" ? (
                      <>
                        <p>
                          {b.queued_at && (
                            <strong>
                              Let Firefox finish. If interrupted, check READS
                              Loans before retrying.{" "}
                            </strong>
                          )}
                          After borrowing, choose <b>Read with Kindle</b>, then{" "}
                          <b>Get Library Book</b> on Amazon. If you placed a
                          hold, wait for the loan before continuing.
                        </p>
                      </>
                    ) : (
                      <>
                        <p>
                          On Amazon’s Add Content page, find this title and
                          enable it for <b>{b.child}</b>. Confirm below after
                          sharing.
                        </p>
                        <div>
                          <button
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(b.title);
                                copy(b.id);
                                setTimeout(() => copy(""), 2000);
                              } catch {
                                error("Copy the book title manually.");
                              }
                            }}
                          >
                            {copied === b.id ? "Copied!" : "Copy title"}
                          </button>
                          {!demo && (
                            <a
                              href={parentURL}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Open Add Content ↗
                            </a>
                          )}
                        </div>
                      </>
                    )}
                  </section>
                )}
                {!demo &&
                  tab !== 3 &&
                  b.child === "Orri" &&
                  ((start &&
                    ["pending", "watch", "approved"].includes(b.stage)) ||
                    needsSharing(b)) && (
                    <div
                      data-delivery={JSON.stringify({
                        id: b.id,
                        title: b.title,
                        author: b.author,
                        child: b.child,
                        stage: b.stage,
                        media: b.media,
                        revision: b.revision,
                      })}
                      data-busy={busy}
                    />
                  )}
                {tab !== 3 && b.shared_at && (
                  <p className="stamp">
                    Shared with {b.child} · {date(b.shared_at)}
                  </p>
                )}
                {tab !== 3 && (
                  <footer>
                    {queued(b) && action("pending", "Cancel queue", Undo2)}
                    {b.stage === "pending" && !queued(b) && (
                      <>
                        {approve}
                        {action("watch", "Watch", Eye)}
                        {action("declined", "Decline", X)}
                      </>
                    )}
                    {b.stage === "approved" && (
                      <>
                        {action(
                          "borrowed",
                          "Borrowed · add content",
                          ArrowUpRight,
                          true,
                          parentURL,
                        )}
                        {action("pending", "Undo approval", Undo2)}
                      </>
                    )}
                    {b.stage === "watch" && (
                      <>
                        {approve}
                        {action("pending", "Stop watching", Undo2)}
                      </>
                    )}
                    {closed && action("pending", "Restore request", Undo2)}
                    {ended &&
                      b.stage === "borrowed" &&
                      action("finished", "Mark finished", Check)}
                    {b.stage === "borrowed" && !ended && (
                      <>
                        {needsSharing(b) ? (
                          action(
                            "borrowed",
                            "Mark shared",
                            BookCheck,
                            true,
                            null,
                            true,
                          )
                        ) : (
                          <>
                            {action("finished", "Mark finished", Check, true)}
                            {action(
                              "borrowed",
                              "Undo sharing",
                              Undo2,
                              false,
                              null,
                              false,
                            )}
                          </>
                        )}
                        {action("approved", "Undo loan", Undo2)}
                      </>
                    )}
                    {b.stage === "finished" &&
                      !ended &&
                      action("borrowed", "Return to reading", BookOpen)}
                  </footer>
                )}
              </article>
            );
          })}
        </div>
        <p className="fine">
          {demo ? "Sample data stays in this browser. " : ""}Approval opens
          available titles in Tennessee READS. You confirm borrowing at the
          library and sharing on{" "}
          <a href={parentURL} target="_blank" rel="noreferrer">
            Amazon’s Add Content page
          </a>
          .
        </p>
      </main>
    </>
  );
}
