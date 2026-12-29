(() => {
  const send = (m) => browser.runtime.sendMessage(m);
  let banner;
  function status(text, running) {
    if (!banner) {
      banner = document.createElement("aside");
      banner.style.cssText =
        "position:fixed;bottom:16px;left:5%;max-width:90%;background:#114e45;color:white;padding:16px;border-radius:12px;z-index:2147483647";
      banner.setAttribute("role", "status");
      document.body.append(banner);
    }
    const close = document.createElement("button");
    close.style.cssText =
      "color:white;margin-left:16px;text-decoration:underline;cursor:pointer";
    close.textContent = running ? "Stop" : "Dismiss";
    close.onclick = async (e) => {
      if (!e.isTrusted) return;
      if (running) await send({ op: "stop" });
      banner.remove();
      banner = null;
    };
    banner.replaceChildren(text, close);
  }
  browser.runtime.onMessage.addListener((m) => {
    if (m.op === "status") {
      status(m.text, m.running);
      return;
    }
    if (m.op !== "save") return;
    return new Promise((resolve) => {
      const nonce = crypto.randomUUID();
      const finish = (value) => {
        clearTimeout(timer);
        window.removeEventListener("bb:result", listener);
        resolve(value);
      };
      function listener(e) {
        const result = JSON.parse(e.detail);
        if (result.nonce === nonce)
          finish(
            ["pickup", "confirmPickup"].includes(m.action)
              ? result
              : (result.revision ?? null),
          );
      }
      const timer = setTimeout(() => finish(null), 12000);
      window.addEventListener("bb:result", listener);
      window.dispatchEvent(
        new CustomEvent("bb:record", {
          detail: JSON.stringify({ ...m, nonce }),
        }),
      );
    });
  });
  let enabled = false,
    checking = false,
    caption = "Waiting for a new approval";
  function paintReceiver() {
    const slot = document.querySelector("[data-bb-receiver]");
    if (!slot) return;
    let button = slot.querySelector("button");
    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      button.style.cssText =
        "display:block;max-width:100%;margin:0 0 14px;border:1px solid #a9c9bd;border-radius:10px;padding:9px 14px;cursor:pointer;color:#10594e;font-weight:600;background:#eff8f2";
      button.onclick = async (e) => {
        if (!e.isTrusted) return;
        if (
          !enabled &&
          !window.confirm(
            "Enable automatic delivery in this Firefox profile? While BookBridge is open, new mobile approvals can start real 21-day loans and share them with Orri. Check that READS and Amazon are signed into your accounts.",
          )
        )
          return;
        await browser.storage.local.set({ autoDelivery: !enabled });
      };
      slot.append(button);
    }
    const label = enabled
      ? "Auto-delivery on · " + caption + " · Turn off"
      : "Enable auto-delivery on this Mac";
    if (button.textContent !== label) button.textContent = label;
  }
  async function poll() {
    if (!enabled || checking || !document.querySelector("[data-bb-receiver]"))
      return;
    checking = true;
    try {
      const state = await send({ op: "poll" });
      if (state !== "standby")
        caption =
          {
            waiting: "Watching for approvals",
            active: "Delivery in progress",
            paused: "Check Requests before resuming",
            unavailable: "Check sign-in or connection",
          }[state] || "Waiting for approvals";
      if (state === "paused")
        status(
          "Approval saved. Check your READS loans and refresh BookBridge before continuing.",
          false,
        );
    } catch {
      caption = "Reload BookBridge to reconnect";
    } finally {
      checking = false;
      paintReceiver();
    }
  }
  function configure(active) {
    enabled = active === true;
    caption = "Waiting for approvals";
    paintReceiver();
    if (enabled) void poll();
  }
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.autoDelivery)
      configure(changes.autoDelivery.newValue);
  });
  browser.storage.local
    .get("autoDelivery")
    .then((v) => configure(v.autoDelivery));
  setInterval(poll, 60000);
  function render() {
    paintReceiver();
    for (const slot of document.querySelectorAll("[data-delivery]")) {
      const book = JSON.parse(slot.dataset.delivery);
      const share = book.stage === "borrowed";
      if (slot.firstChild && slot.firstChild.dataset.stage === book.stage)
        continue;
      const button = document.createElement("button");
      button.dataset.stage = book.stage;
      button.textContent = share ? "Share with Orri" : "Approve & Deliver";
      button.style.cssText =
        "width:100%;background:#10594e;color:white;padding:12px;border-radius:10px;font-weight:bold;cursor:pointer;margin:8px 0";
      const start = async (e, resume = false) => {
        if (!e.isTrusted || slot.dataset.busy === "true" || !slot.isConnected)
          return;
        const b = JSON.parse(slot.dataset.delivery);
        if (b.stage !== book.stage || b.child !== "Orri") return;
        button.disabled = true;
        status(b.title + " · Starting…", true);
        try {
          const result = await send({ op: "start", b, resume });
          if (result) status(result, true);
        } catch {
          status(
            "Extension disconnected. Check your loan before retrying.",
            false,
          );
        } finally {
          button.disabled = false;
        }
      };
      button.onclick = (e) => start(e);
      const hint = document.createElement("p");
      hint.style.cssText =
        "font:14px/1.45 system-ui;color:#40534e;margin:0 0 12px";
      hint.textContent = share
        ? "Checks Amazon Kids and enables this title for Orri."
        : "Starts a real 21-day library loan and shares it with Orri through Amazon Kids.";
      slot.replaceChildren(button, hint);
      if (
        ["approved", "borrowed"].includes(book.stage) &&
        /^\d{1,16}$/.test(book.media)
      ) {
        const resume = button.cloneNode(false);
        resume.textContent = "Resume from Loans";
        resume.onclick = (e) => start(e, true);
        const help = hint.cloneNode(false);
        help.textContent =
          "Continue an existing loan through Kindle and share with Orri. Skips Borrow.";
        if (share) slot.replaceChildren(button, hint, resume, help);
        else slot.replaceChildren(resume, help, button, hint);
      }
    }
  }
  new MutationObserver(render).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["data-delivery"],
  });
  render();
})();
