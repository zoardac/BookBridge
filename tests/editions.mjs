import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";
import assert from "node:assert/strict";
import { link } from "../lib/model.ts";
const root = "https://reads.overdrive.com";
const kids=root+"/reads-hendersonville/kids";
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
          url.startsWith("https://openlibrary.org/search.json?") ? "ol-search" : url.startsWith("https://openlibrary.org/works/") ? url.match(/OL\d+W/)[0] : url.startsWith("https://www.googleapis.com/books/") ? "google-books" : url.includes("/search/title?isbn=") ? new URL(url).searchParams.get("isbn") : url.includes("/search?") ? "search" : url.split("/").pop(),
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
const identifierResults=(id,...rows)=>'<h1>Showing 1-1 of 1 result for “'+id+'”</h1>'+page(...rows);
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
  assert.deepEqual(calls, [kids + "/media/" + graphic]);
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
  pages.set("B012345678", identifierResults("B012345678", record("12")));
  calls.length=0;
  assert.equal(env.lookup_(b, false, html).url, root + "/media/12");
  assert(calls[0].includes("isbn=B012345678"));
  calls.length = 0;
  env.lookup_(b, false, html);
  assert.deepEqual(calls, [kids + "/media/12"]);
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

test("ASIN is resolved through public Advanced Search, not text search",()=>{
  const {env,pages,calls}=catalog();
  const id="2640556", asin="B01D1RUMVU";
  const b={title:"The Firefly Code",author:"Megan Frazer Blakemore"};
  const row={...record(id),title:b.title,firstCreatorName:b.author};
  const email='<a href="https://www.amazon.com/gp/r.html?U='+encodeURIComponent('https://www.amazon.com/dp/'+asin)+'&amp;C=private">Review</a>';
  assert.equal(env.requestAsin_(email),asin);
  pages.set(asin,identifierResults(asin,row));
  pages.set(id,page(row));
  const result=env.lookup_(b,false,email);
  assert.equal(result.resolution,"ASIN");
  assert.equal(env.bridgeCatalog_(result).media,id);
  assert.equal(env.bridgeCatalog_(result).availability,"available");
  assert.deepEqual(calls,[kids+"/search/title?isbn="+asin+"&sortBy=newlyadded",kids+"/media/"+id]);
  assert(!calls.some(url=>url.includes("private")));
  calls.length=0;
  pages.set(id,page({...row,isAvailable:false}));
  assert.equal(env.bridgeCatalog_(env.lookup_(b,false,email)).availability,"waitlist");
  assert.deepEqual(calls,[kids+"/media/"+id]);
});

test("ISBN resolves the exact non-Kindle Bears edition; no delivery permission",()=>{
  const {env,pages,calls}=catalog();
  const isbn="9780375983245",id="525299";
  const b={title:"Bears in the Night (Bright & Early Books)",author:"Stan Berenstain"};
  const row={...record(id),title:"Bears in the Night",firstCreatorName:b.author,formats:[{id:"ebook-epub-adobe"},{id:"ebook-overdrive"}]};
  pages.set(isbn,identifierResults(isbn,row));
  pages.set(id,page(row));
  const r=env.lookup_(b,false,"<p>ISBN: "+isbn+"</p>");
  assert.equal(r.resolution,"ISBN");
  assert.equal(env.bridgeCatalog_(r).availability,"incompatible");
  assert.equal(env.bridgeCatalog_(r).media,id);
  assert.deepEqual(calls,[kids+"/search/title?isbn="+isbn+"&sortBy=newlyadded",kids+"/media/"+id]);
  assert.equal(env.requestIdentifiers_("ISBN: 9780375983246").isbn,"");
});

test("With no identifier, validate the actual series before trimming a collection suffix",()=>{
  const {env,pages,calls}=catalog();
  const b={title:"Bears in the Night (Bright & Early Books)",author:"Stan Berenstain"};
  const row={...record("525299"),title:"Bears in the Night",firstCreatorName:b.author,formats:[{id:"ebook-epub-adobe"}]};
  const detail=page(row)+'<a aria-label="Search for all titles in the Bright &amp; Early Books: Berenstain Bears series">Bright &amp; Early Books: Berenstain Bears</a>';
  pages.set("search",page(row));pages.set("525299",detail);
  const r=env.lookup_(b);
  assert.equal(env.bridgeCatalog_(r).media,"525299");
  assert.equal(env.bridgeCatalog_(r).availability,"incompatible");
  assert(!calls[0].includes("Bright"));
  pages.set("525299",page(row)+'<a aria-label="Search for all titles in the Different Books series">Different Books</a>');
  assert.equal(env.lookup_(b).url,undefined);
});

test("Reject conflicting identifiers, non-matching metadata, and explicit identifier misses",()=>{
  const {env,pages}=catalog();
  const asin="B01D1RUMVU",b={title:"The Firefly Code",author:"Megan Frazer Blakemore",asin};
  const row={...record("2640556"),title:b.title,firstCreatorName:b.author};
  pages.set(asin,identifierResults(asin,row));
  pages.set("2640556",page({...row,firstCreatorName:"Someone Else"}));
  assert.equal(env.lookup_(b).url,undefined);
  pages.set(asin,"<h1>We couldn't find any matches for "+asin+".</h1>");
  pages.set("2640556",page(row));pages.set("search",page(row));
  assert.equal(env.lookup_(b).url,undefined);
  assert.equal(env.requestIdentifiers_('<a href="https://amazon.com/dp/'+asin+'">A</a><a href="https://amazon.com/dp/B012345678">B</a>').ambiguous,true);
  assert.equal(env.requestAsin_('<a href="https://amazon.com.evil.org/dp/'+asin+'">A</a>'),"");
});

test("Recover identifier for an existing row by its original message hash",()=>{
  const {env,pages,props}=catalog();
  const asin="B01D1RUMVU",id="2640556";
  const b={title:"The Firefly Code",author:"Megan Frazer Blakemore",source:"bb_right",id:"row",revision:2,stage:"pending",availability:"unknown"};
  const row={...record(id),title:b.title,firstCreatorName:b.author};
  pages.set(asin,identifierResults(asin,row));pages.set(id,page(row));
  env.Utilities={DigestAlgorithm:{SHA_256:"sha"},computeDigest:(_,v)=>v,base64EncodeWebSafe:v=>v};
  const email=(id,code)=>({getId:()=>id,getFrom:()=>"requests@amazon.com",getBody:()=>'<a href="https://amazon.com/dp/'+code+'">Book</a>'});
  env.GmailApp={search:()=>[{getMessages:()=>[email("wrong","B012345678"),email("right",asin)]}]};
  const updates=[];
  env.bridgeApi_=(method,body)=>method==="get"?[b]:(updates.push(body),{ok:true});
  env.retryUnmatchedBooks();
  assert.equal(updates.length,1);
  assert.equal(updates[0].media,id);
  assert.equal(JSON.parse(props.get("bookIdentifiers:bb_right")).asin,asin);
  assert.equal(props.has("bookIdentifiers:bb_wrong"),false);
  assert(!("stage" in updates[0]));
});

const dark={title:"The Berenstain Bears in the Dark (First Time Books)",author:"Stan Berenstain"};
const darkId="993340",darkISBN="9780449812587";
function darkMetadata({env,pages}) {
  const base="The Berenstain Bears in the dark";
  const work=(key)=>({key:"/works/"+key,title:base,author_name:["Stan Berenstain","Jan Berenstain"],author_key:["OL19823A","OL244866A"]});
  pages.set("ol-search",JSON.stringify({numFound:2,docs:[work("OL72963W"),work("OL20655314W")]}));
  const common={title:base,authors:[{key:"/authors/OL19823A"}],publishers:["Random House"]};
  const print={...common,series:["First time books"],isbn_10:["0394854438"],physical_format:"Paperback"};
  const digital={...common,notes:{value:"Electronic book."},pagination:"1 online resource",isbn_10:["0449812588"],isbn_13:[darkISBN]};
  pages.set("OL72963W",JSON.stringify({size:1,entries:[print]}));
  pages.set("OL20655314W",JSON.stringify({size:1,entries:[digital]}));
  const row={...record(darkId),title:base,firstCreatorName:dark.author};
  pages.set("search",page(row));
  pages.set(darkISBN,identifierResults(darkISBN,row));
  // OverDrive has a different series label than the publisher.
  pages.set(darkId,page(row)+'<a aria-label="Search for all titles in the The Berenstain Bears series">Series</a>');
  return {digital,print,row};
}
test("Unmatched Amazon series resolves by independently corroborated electronic ISBN",()=>{
  const c=catalog();
  darkMetadata(c);
  const r=c.env.lookup_({...dark,child:"private child"});
  assert.equal(r.resolution,"Open Library ISBN "+darkISBN);
  assert.equal(c.env.bridgeCatalog_(r).media,darkId);
  assert.equal(c.env.bridgeCatalog_(r).availability,"available");
  assert(c.calls.includes(kids+"/search/title?isbn="+darkISBN+"&sortBy=newlyadded"));
  assert(!c.calls.some(url=>url.includes("private")||url.includes("0394854438")));
});
test("Never substitute a print ISBN, different publisher, or unverified numbered volume",()=>{
  const c=catalog(),{digital,print}=darkMetadata(c);
  c.pages.set("OL20655314W",JSON.stringify({size:1,entries:[{...digital,publishers:["Other Publisher"]}]}));
  assert.equal(c.env.lookup_(dark).url,undefined);
  c.pages.set("OL20655314W",JSON.stringify({size:1,entries:[print]}));
  assert.equal(c.env.lookup_(dark).url,undefined);
  c.pages.set("OL20655314W",JSON.stringify({size:1,entries:[digital]}));
  assert.equal(c.env.lookup_({...dark,title:dark.title.replace("First Time Books","First Time Books #2")}).url,undefined);
  assert.equal(c.env.lookup_({...dark,title:dark.title.replace("First Time Books","Graphic Novel")}).url,undefined);
});
test("Multiple distinct ebook ISBNs or incomplete metadata stay unresolved",()=>{
  const c=catalog(),{digital}=darkMetadata(c);
  c.pages.set("OL20655314W",JSON.stringify({size:2,entries:[digital,{...digital,isbn_13:["9780375983245"],isbn_10:[]}]}));
  assert.equal(c.env.lookup_(dark).url,undefined);
  c.pages.set("OL20655314W",JSON.stringify({size:31,entries:[digital]}));
  assert.equal(c.env.lookup_(dark).url,undefined);
});
test("Metadata identifier must actually resolve; explicit Amazon identifiers cannot be replaced",()=>{
  const c=catalog(),{row}=darkMetadata(c);
  c.pages.delete(darkISBN);
  assert.equal(c.env.lookup_(dark).url,undefined);
  c.pages.set(darkISBN,identifierResults(darkISBN,row));
  c.pages.set("B012345678","<h1>We couldn't find any matches for B012345678.</h1>");
  c.calls.length=0;
  assert.equal(c.env.lookup_({...dark,asin:"B012345678"}).url,undefined);
  assert(!c.calls.some(url=>url.startsWith("https://openlibrary.org")));
});
test("Metadata retry updates existing record, does not approve or queue",()=>{
  const c=catalog();darkMetadata(c);
  const calls=[];
  c.env.bridgeApi_=(method,body)=>method==="get"?[{...dark,id:"existing",revision:5,stage:"pending",availability:"missing"}]:(calls.push(body),{ok:true});
  c.env.retryUnmatchedBooks();
  assert.equal(calls.length,1);
  assert.equal(calls[0].media,darkId);
  assert.equal(calls[0].availability,"available");
  assert(!("stage" in calls[0]));
});
