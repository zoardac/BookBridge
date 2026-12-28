// Optional smoke tests: run with Playwright and Chromium installed.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const code = fs.readFileSync("extension/checkout.js", "utf8");
const title = "The Firefly Code",
  author = "Megan Frazer Blakemore";
const date = new Date(Date.now() + 20 * 86400000);
const printed = date.toLocaleDateString("en-US", {
  month: "long",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const due = date.toISOString().slice(0, 10);
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ["--no-sandbox"],
  });
  try {
    const page = await browser.newPage();
    async function run(phase, html, expect, child = "Orri") {
      const url = {
        verify: "https://parents.amazon.com/settings/add-content",
        reads: "https://reads.overdrive.com/media/123",
        kids: "https://parents.amazon.com/settings/add-content",
        redeem: "https://www.amazon.com/kindle-dbs/redeem",
        success: "https://www.amazon.com/kindle-dbs/thankYouPage",
      }[phase];
      await page.route(
        url,
        (r) => r.fulfill({ contentType: "text/html", body: html }),
        { times: 1 },
      );
      await page.goto(url);
      await page.evaluate(
        (j) => {
          window.log = [];
          window.browser = {
            runtime: {
              sendMessage: async (m) => {
                if (m.op === "claim") return j;
                if (m.op !== "check") window.log.push(m.op + (m.due || ""));
                return true;
              },
            },
          };
          document.addEventListener(
            "click",
            (e) => {
              if (e.target.id) window.log.push(e.target.id);
            },
            true,
          );
        },
        { phase, other: false, title, author, media: "123", child, due },
      );
      await page.evaluate(
        code.replace("i < 100", "i < 4").replace("sleep(250)", "sleep(20)"),
      );
      assert.deepEqual(await page.evaluate(() => window.log), expect);
    }
    const reads = `<h1 class="TitleDetailsHeading-title">${title}</h1><a class="TitleDetailsHeading-creatorLink">${author}</a><h3 class="TitleDetails-formatHeading">Kindle Book</h3>
 <button id="openLoan" class="js-borrow" data-type="ebook" data-media-id="123" onclick="modal.hidden=false">Borrow</button>
 <div role="dialog" id="modal" hidden><b>${title}</b> Ebook Borrow for <select id="days"><option>7 days</option><option>21 days</option></select><button id="borrow" onclick="if(days.value==='21 days') success.hidden=false">Borrow</button><button>Cancel</button></div>
 <div id="success" hidden>${title} is checked out to you until ${printed}. <button id="kindle">Read now with Kindle</button></div>`;
    await run("reads", reads, [
      "openLoan",
      "borrow",
      "advance" + due,
      "kindle",
    ]);
    await run("reads", reads.replace("21 days", "14 days"), [
      "openLoan",
      "fail",
    ]);
    await run("reads", reads.replace(author, "Other"), ["fail"]);
    const amazon = `<h1>${title} Kindle version</h1>by ${author} (Author) About library lending Loan expires: ${printed}<button id="get">Get Library Book</button><button id="buy">Buy Now</button>`;
    await run("redeem", amazon, ["advance", "get"]);
    await run("redeem", amazon.replace("Get Library Book", "Buy Now"), [
      "fail",
    ]);
    await run(
      "success",
      "Your digital library book will be delivered the next time Kindle for Web syncs.",
      ["advance"],
    );
    const book = `<span>${title}</span><div>Book by Blakemore, Megan Frazer</div>`;
    const row = `<div id="row" onclick="panel.hidden=false">${book}</div>`;
    const kids = `${row}<section hidden id="panel"><h2>Manage access</h2>${book}
 <div><span>Solvei</span><input id="daughter" type="checkbox"></div>
 <div><span>Orri</span><input id="son" type="checkbox"></div>
 <button id="done" onclick="panel.hidden=true">Done</button><button id="cancel" onclick="panel.hidden=true">Cancel</button></section>`;
    await run("kids", kids, ["row", "son", "done", "reload"]);
    await run("kids", kids.replace('id="son"', 'id="son" checked'), [
      "row",
      "cancel",
      "advance",
    ]);
    await run(
      "kids",
      kids.replace('id="son"', 'id="son" onclick="daughter.checked=true"'),
      ["row", "son", "fail"],
    );
    await run("kids", kids.replace("Solvei", "Orri"), ["row", "fail"]);
    await run("kids", kids + row, ["fail"]);
    await run("kids", kids, ["fail"], "Solvei");
    await run("verify", kids.replace('id="son"', 'id="son" checked'), [
      "row",
      "cancel",
      "advance",
    ]);
    await run("verify", kids, ["row", "fail"]);
    console.log("14 checkout fixture tests passed");
  } finally {
    await browser.close();
  }
})();
