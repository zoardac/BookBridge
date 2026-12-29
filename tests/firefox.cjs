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
        loans:
          "https://reads.overdrive.com/reads-hendersonville/kids/account/loans",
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
      "loan" + due,
      "advance" + due,
      "kindle",
    ]);
    for (const logo of [
      '<img alt="Kindle">',
      '<span class="kindle-logo"></span>',
      "<svg><title>Kindle</title></svg>",
    ]) {
      await run("reads", reads.replace("with Kindle", "with " + logo), [
        "openLoan",
        "borrow",
        "loan" + due,
        "advance" + due,
        "kindle",
      ]);
    }
    await run("reads", reads.replace("with Kindle", "with <img alt='Other'>"), [
      "openLoan",
      "borrow",
      "loan" + due,
      "fail",
    ]);
    await run(
      "reads",
      reads.replace(
        "with Kindle",
        "with Kindle</button><button>Read now with Kindle",
      ),
      ["openLoan", "borrow", "loan" + due, "fail"],
    );
    await run("reads", reads.replace("21 days", "14 days"), [
      "openLoan",
      "fail",
    ]);
    await run("reads", reads.replace(author, "Other"), ["fail"]);
    const banner =
      "<div>Error! This title is already in your account. You can find it on your Loans page.</div>";
    await run("reads", banner + reads, ["existing"]);
    await run(
      "reads",
      reads.replace(
        "success.hidden=false",
        "document.getElementById('alert').hidden=false",
      ) +
        '<section hidden id="alert">' +
        banner +
        "</section>",
      ["openLoan", "borrow", "existing"],
    );
    const card = `<article><a href="/reads-hendersonville/kids/media/123">${title}</a><p>by ${author}</p><div>Due: ${printed}</div><button id="go">Read now with <img alt="Kindle"></button><button id="return">Return</button></article>`;
    const other = card
      .replace("123", "456")
      .replace(title, "Other book")
      .replace('id="go"', 'id="wrong"');
    await run("loans", other + card, ["advance" + due, "go"]);
    await run("loans", card.replace("Due: " + printed, "20 days left"), [
      "advance",
      "go",
    ]);
    await run("loans", card + card, ["fail"]);
    await run("loans", card.replace(author, "Someone Else") + other, ["fail"]);
    await run("loans", card.replace("123", "456"), ["fail"]);
    await run("loans", card.replace("Read now with", "Borrow"), ["fail"]);
    await run(
      "loans",
      card.replace("</article>", "<button>Read with Kindle</button></article>"),
      ["fail"],
    );
    await run(
      "loans",
      card.replace('<button id="go"', '<button data-media-id="567" id="go"'),
      ["fail"],
    );
    const amazon = `<h1>${title} Kindle version</h1>by ${author} (Author) About library lending Loan expires: ${printed}<button id="get">Get Library Book</button><button id="buy">Buy Now</button>`;
    await run("redeem", amazon, ["advance", "get"]);
    const wrapped = amazon
      .replace(
        '<button id="get">Get Library Book</button>',
        '<span class="a-button"><span class="a-button-inner"><input type="submit" id="get" style="opacity:0"><span class="a-button-text">Get Library Book</span></span></span>',
      )
      .replace("<h1>", '<div class="a-size-extra-large">')
      .replace("</h1>", "</div>")
      .replace(" (Author)", "(Author)");
    await run("redeem", wrapped, ["advance", "get"]);
    const shifted = (days) => new Date(+date + days * 86400000)
      .toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" });
    await run("redeem", wrapped.replace(printed, shifted(1)), ["advance", "get"]);
    await run("redeem", wrapped.replace(": " + printed, ":" + printed), ["advance", "get"]);
    await run("redeem", wrapped.replace(printed, shifted(2)), ["fail"]);
    await run("redeem", wrapped.replace(printed, shifted(-1)), ["fail"]);
    await run("redeem", wrapped.replace(printed, ""), ["fail"]);
    await run(
      "redeem",
      wrapped.replace('id="get"', 'id="get" value="Buy Now"'),
      ["fail"],
    );
    await run("redeem", wrapped.replace(author, "Other Author"), ["fail"]);
    await run("redeem", wrapped.replace(title, "Another Book"), ["fail"]);
    await run("redeem", wrapped.replace(printed, "January 1, 2000"), ["fail"]);
    await run("redeem", wrapped + "<button>Get Library Book</button>", [
      "fail",
    ]);
    await run(
      "redeem",
      wrapped.replace("About library lending", "Kindle Store"),
      ["fail"],
    );
    await run(
      "redeem",
      amazon.replace('id="get"', 'id="get" aria-label="Buy Now"'),
      ["fail"],
    );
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
    const nested = kids.replace(
      row,
      `<main><article><div><h5 id="heading" onclick="panel.hidden=false">${title}</h5><small>Book by Blakemore, Megan Frazer</small></div><span>0</span></article><article><span>Another title</span><small>Book by Other, Author</small></article></main>`,
    );
    await run("kids", nested, ["heading", "son", "done", "reload"]);
    const switches = nested
      .replace(
        '<input id="son" type="checkbox">',
        `<button role="switch" id="son" aria-checked="false" onclick="this.setAttribute('aria-checked','true')">Set access</button>`,
      )
      .replace(
        '<input id="daughter" type="checkbox">',
        '<button aria-pressed="false" id="daughter">Switch</button>',
      );
    await run("kids", switches, ["heading", "son", "done", "reload"]);
    await run(
      "kids",
      switches.replace('aria-checked="false"', 'aria-checked="true"'),
      ["heading", "cancel", "advance"],
    );
    await run(
      "kids",
      switches.replace('aria-checked="false"', 'aria-checked="mixed"'),
      ["heading", "fail"],
    );
    await run(
      "kids",
      switches.replace(
        'aria-checked="false"',
        'aria-checked="false" aria-label="Solvei"',
      ),
      ["heading", "fail"],
    );
    await run(
      "kids",
      nested.replace(
        "Book by Blakemore, Megan Frazer",
        "Book by Other, Author",
      ),
      ["fail"],
    );
    await run(
      "kids",
      nested.replace(
        "<h2>Manage access</h2>" + book,
        "<h2>Manage access</h2><span>Another title</span>",
      ),
      ["heading", "fail"],
    );
    await run(
      "verify",
      nested.replaceAll('type="checkbox"', 'type="checkbox" checked'),
      ["heading", "fail"],
    );
    await run(
      "kids",
      nested.replace("<span>Orri</span>", "<span>Someone else</span>"),
      ["heading", "fail"],
    );
    const cardMarkup = `<div tabindex="-1"><div class="content-card-container css-abc"><div class="content-card-clickable" id="card" onclick="panel.hidden=false"><div style="display:flex"><div aria-hidden="true"><div class="content-card-thumbnail-container"></div><div><p class="two-line-ellipsis">${title}</p><p>Book by Blakemore, Megan Frazer</p></div></div><div class="toggle-onclick-disabled">0</div></div></div></div></div>`;
    const amazonKids = kids.replace(row, cardMarkup);
    const wrong = cardMarkup
      .replace(title, "Another book")
      .replace('id="card"', 'id="other"');
    await run("kids", wrong + amazonKids, ["card", "son", "done", "reload"]);
    await run("verify", amazonKids.replace('id="son"', 'id="son" checked'), [
      "card",
      "cancel",
      "advance",
    ]);
    await run("kids", amazonKids + cardMarkup, ["fail"]);
    await run(
      "kids",
      amazonKids.replace(
        "Book by Blakemore, Megan Frazer",
        "Book by Someone Else",
      ),
      ["fail"],
    );
    await run(
      "kids",
      amazonKids.replace('id="card"', 'aria-hidden="true" id="card"'),
      ["fail"],
    );
    await run("kids", amazonKids.replace('aria-hidden="true"', "hidden"), [
      "fail",
    ]);
    await run(
      "kids",
      amazonKids.replace('id="son"', 'id="son" aria-hidden="true"'),
      ["card", "fail"],
    );
    console.log("53 checkout fixture tests passed");
  } finally {
    await browser.close();
  }
})();
