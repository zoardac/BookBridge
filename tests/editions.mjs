import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";
import assert from "node:assert/strict";
import { link } from "../lib/model.ts";
const root = "https://reads.overdrive.com";
const title = "I Survived the Great Molasses Flood, 1919";
const author = "Lauren Tarshis";
const request = { title: title + " (I Survived Graphic Novel #11)", author };
const graphic = "10643816";
function catalog() {
  const calls = [],
    props = new Map(),
    pages = new Map();
  const env = {
    console,
    PropertiesService: {
      getUserProperties: () => ({
        getProperty: (k) => props.get(k),
        setProperty: (k, v) => props.set(k, v),
      }),
    },
    UrlFetchApp: {
      fetch(url) {
        calls.push(url);
        const page = pages.get(
          url.includes("/search?") ? "search" : url.split("/").pop(),
        );
        return {
          getResponseCode: () => (page ? 200 : 404),
          getContentText: () => page,
        };
      },
    },
  };
  for (const file of ["KindleRequests", "BookBridge"])
    vm.runInNewContext(
      readFileSync("integration/" + file + ".gs", "utf8"),
      env,
    );
  return { env, calls, props, pages };
}
const record = (id, available = true, type = "ebook") => ({
  id,
  type,
  title,
  firstCreatorName: author,
  formats: [{ id: "ebook-kindle" }],
  isAvailable: available,
  isHoldable: true,
});
const page = (...items) => "<script>" + JSON.stringify(items) + "</script>";
const series = (n) =>
  '<a href="/search/seriesId?query=1793531" aria-label="#' +
  n +
  ' in the I Survived: The Graphic Novel series. Search for all titles in the I Survived: The Graphic Novel series">#' +
  n +
  " in series</a>";
test("Known ID reads current inventory and preserves exact Amazon edition", () => {
  const { env, calls, pages } = catalog();
  pages.set(graphic, page(record(graphic)) + series(11));
  assert.equal(
    env.bridgeCatalog_(env.lookup_(request)).availability,
    "available",
  );
  assert.deepEqual(calls, [root + "/media/" + graphic]);
  pages.set(graphic, page(record(graphic, false)) + series(11));
  assert.equal(
    env.bridgeCatalog_(env.lookup_(request)).availability,
    "waitlist",
  );
  pages.set(graphic, page(record(graphic)) + series(12));
  assert.equal(env.lookup_(request).url, undefined);
  assert.equal(
    decodeURIComponent(link(request)),
    root + "/search?query=" + title,
  );
});
test("Only the exact ID can supply inventory, even with same-title prose and audio", () => {
  const { env, pages } = catalog();
  pages.set(graphic, "<h1>" + title + "</h1>" + series(11));
  pages.set(
    "search",
    page(record("4890168"), record("4791520", true, "audiobook")),
  );
  assert.equal(env.lookup_(request).url, undefined);
  pages.set("search", page(record("4890168"), record(graphic, false)));
  assert.equal(
    env.bridgeCatalog_(env.lookup_(request)).availability,
    "waitlist",
  );
  pages.set(
    graphic,
    page({ ...record(graphic), firstCreatorName: "Someone Else" }),
  );
  assert.equal(env.lookup_(request).url, undefined);
});
test("Unmapped volume needs matching series and number, then reuses ASIN mapping", () => {
  const { env, calls, pages } = catalog();
  const b = { ...request, title: request.title.replace("#11", "#12") };
  const html = '<a href="https://www.amazon.com/dp/B012345678">Kindle</a>';
  pages.set(
    "search",
    page(record("12"), record("13"), record("14", true, "audiobook")),
  );
  pages.set("12", page(record("12")) + series(11));
  pages.set("13", page(record("13")));
  assert.equal(env.lookup_(b).url, undefined);
  pages.set("12", page(record("12")) + series(12));
  assert.equal(env.lookup_(b, false, html).url, root + "/media/12");
  assert(!calls[0].includes("Graphic"));
  calls.length = 0;
  env.lookup_(b, false, html);
  assert.deepEqual(calls, [root + "/media/12"]);
  assert.equal(
    env.requestAsin_(html + html.replace("B012345678", "B099999999")),
    "",
  );
  assert.equal(
    env.requestAsin_(html.replace("www.amazon.com", "www.amazon.com.evil.org")),
    "",
  );
});
test("Manual retry leaves prior decisions alone and skips resolved requests", () => {
  const { env, pages } = catalog();
  pages.set(graphic, page(record(graphic)));
  const saves = [];
  env.bridgeApi_ = (method, body, mode) => {
    assert.equal(mode, "retry");
    if (method === "get")
      return [
        {
          ...request,
          id: "id",
          revision: 5,
          stage: "approved",
          availability: "unknown",
        },
        { stage: "declined", availability: "unknown" },
        { stage: "pending", availability: "available" },
      ];
    saves.push(body);
    return { ok: true };
  };
  env.retryUnmatchedBooks();
  assert.equal(saves.length, 1);
  assert.equal(saves[0].media, graphic);
  assert.equal(saves[0].revision, 5);
  assert(!("stage" in saves[0]));
});
test("Firefox uses the short READS title only with the graphic media ID, preserving Amazon title", () => {
  const code = readFileSync("extension/checkout.js", "utf8");
  const helpers = code.slice(
    code.indexOf("const clean ="),
    code.indexOf("const reverse ="),
  );
  for (const media of [graphic, "4890168", "4791520"]) {
    const env = { j: { ...request, media } };
    vm.runInNewContext(
      helpers + ";result={title,libraryTitle,ok:editionMatches()}",
      env,
    );
    assert.equal(env.result.title, request.title.toLowerCase());
    assert.equal(env.result.libraryTitle, title.toLowerCase());
    assert.equal(env.result.ok, media === graphic);
  }
});
