// Kindle Requests v3.5 | Private Gmail project
// Replace v3.4 in the same project. Run preview to authorize catalog reads.
// Existing checkRequests timers and sent history carry over. Run resendRequests
// once if you want fresh emails for the previous seven days. No purchase actions.
// Only book search terms and numeric edition IDs go to Tennessee READS.
// Cover images load from OverDrive or Amazon when displayed by your mail client.
// Paste this whole file into a private project at https://script.google.com/create
// Run preview first. Check the execution log. Run install to send yourself
// search links for matching requests from the past 7 days and check every
// 15 minutes. Run stop to remove this project's check. No web deployment.
// GmailApp requests broad mailbox permission. This script reads matching
// threads and emails only the account running it. No purchase or checkout.

function preview() { scan_(true); }
function resendRequests() { scan_(false, true); }
function install() {
  stop();
  checkRequests();
  ScriptApp.newTrigger('checkRequests').timeBased().everyMinutes(15).create();
}
function stop() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'checkRequests')
    .forEach(t => ScriptApp.deleteTrigger(t));
}
function checkRequests() { scan_(false); }

function scan_(dry, resend) {
  const lock = LockService.getUserLock();
  if (!lock.tryLock(5000)) return;
  try {
    const properties = PropertiesService.getUserProperties();
    const week = 7 * 86400000;
    const now = Date.now();
    const seen = properties.getProperties();
    if (!dry) Object.keys(seen).forEach(k => {
      if (k.startsWith('sent_') && Number(seen[k]) < now - 2*week)
        properties.deleteProperty(k);
    });
    const query = 'newer_than:7d from:amazon.com "has requested a download"';
    let count = 0;
    const unique = new Set();
    for (const thread of GmailApp.search(query, 0, 100)) {
      for (const msg of thread.getMessages().reverse()) {
        if (msg.getDate().getTime() < now-week) continue;
        const from = msg.getFrom().trim();
        const address = (from.match(/<([^<>]+)>$/) || [null,from])[1];
        if (!/^[^@\s<>]+@(?:[\w-]+\.)*amazon\.com$/i.test(address)) continue;
        const key = 'sent_' + msg.getId();

        const original = msg.getBody();
        const item = parseRequest_(original) || parseRequest_(msg.getPlainBody());
        if (!item) {
          if (dry) console.log('Unrecognized message. Check the original Amazon email.');
          continue;
        }
        count++;
        // Keep full subtitles in the identity so series volumes stay separate.
        const book = 'sent_book_' + JSON.stringify([item.title,item.author])
          .toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g,' ');
        if (unique.has(book)) continue;
        unique.add(book);
        if (!dry && !resend && (seen[key] || Number(seen[book]) > now-week)) continue;
        const result = lookup_(item, false, original);
        const extra = amazonExtras_(original);
        item.review = extra.review;
        item.original = thread.getPermalink();
        if (!result.cover) result.cover = extra.cover;
        if (dry) console.log('Amazon review link found = '+Boolean(item.review)+' | Cover found = '+Boolean(result.cover));
        const body = review_(item, result);
        if (dry) console.log(body);
        else {
          const self = Session.getEffectiveUser().getEmail();
          if (!self) throw Error('Could not determine your Gmail address.');
          MailApp.sendEmail(self, (state_(result).label+' | ' + short_(item.title)).slice(0,145), body,
            {htmlBody: card_(item, result)});
          properties.setProperty(book, String(now));
        }
      }
    }
    if (dry) console.log('Recognized requests: ' + count + '. Unique books: ' + unique.size + '. No emails sent.');
  } finally { lock.releaseLock(); }
}

function parseRequest_(source) {
  const entities = {amp:'&',quot:'"',apos:"'",lt:'<',gt:'>',nbsp:' ',rsquo:'’',reg:'®'};
  const text = source.replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi,' ')
    .replace(/<!--[\s\S]*?-->|<[^>]*>/g,' ')
    .replace(/&(#x[\da-f]+|#\d+|\w+);/gi,(all,k) => {
      if (k[0] !== '#') return entities[k.toLowerCase()] || all;
      const n = /^#x/i.test(k) ? parseInt(k.slice(2),16) : Number(k.slice(1));
      return n <= 0x10ffff ? String.fromCodePoint(n) : '';
    }).replace(/[\u200b-\u200f\ufeff]/g,'').replace(/\s+/g,' ').trim();
  const match = text.match(/has requested a download that requires your approval\s*\.?\s*(.{1,180}?)\s+by\s+(.{1,100}?)\s+(\$\s*\d+(?:\.\d\d)?|free)\b/i);
  if (!match || /https?:|www\.|@/i.test(match[1]+match[2])) return null;
  const who = text.match(/([A-Za-zÀ-ž'-]{1,30}) has requested a download/i);
  return {child:who ? who[1] : '', price:match[3], title:match[1].trim(), author:match[2].trim().replace(/^([^,]+),\s*([^,]+)$/,'$2 $1')};
}

const ROOT_ = 'https://reads.overdrive.com';
const READS_KIDS_ = ROOT_+'/reads-hendersonville/kids';
function short_(s) {
  return s.replace(/:\s+.{50,}$/, '').trim() || s;
}
function clean_(s) {
  return s.replace(/<[^>]+>/g,' ').replace(/&amp;/g,'&')
    .replace(/&#(?:x([a-f0-9]+)|(\d+));/gi, (_,h,d) =>
      String.fromCodePoint(Math.min(1114111,h ? parseInt(h,16) : Number(d))))
    .replace(/&(quot|apos|nbsp|rsquo|lsquo|ndash|mdash);/g,
      (_,k)=>({quot:'"',apos:"'",nbsp:' ',rsquo:"'",lsquo:"'",ndash:'-',mdash:'-'})[k])
    .replace(/\s+/g,' ').trim();
}
function norm_(s) {
  return s.normalize('NFKC').toLowerCase().replace(/[’‘]/g,"'").replace(/[–—]/g,'-').replace(/\s+/g,' ').trim();
}
function attr_(tag,k) {
  const m=tag.match(new RegExp('\\s'+k+'\\s*=\\s*(["\\x27])([\\s\\S]*?)\\1','i'));
  return m ? clean_(m[2]) : '';
}
// Inspect only public catalog HTML. Never execute page scripts.
function testGraphicEdition() {
  const result=lookup_({title:"I Survived the Great Molasses Flood, 1919 (I Survived Graphic Novel #11)",author:"Lauren Tarshis"},true);
  console.log(result.status+" | "+(result.url||result.search));
}
function catalogTest() {
  for (const item of [{title:"Ms. Bixby's Last Day",author:'John David Anderson'},
                      {title:'How to Draw Everything',author:'Peter Gray'}]) {
    const result=lookup_(item,true);
    console.log(item.title+' | '+result.status+' | '+(result.url||result.search));
  }
}
function records_(raw) {
  const out=[];
  // Track nested JSON boundaries so a record's fields cannot leak to another edition.
  function inspect(s) {
    const stack=[];
    const tokens=/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[{}]/g;
    let m;
    while((m=tokens.exec(s))) {
      const token=m[0];
      if(token==='{') stack.push({pos:m.index});
      else if(token==='}') {
        const x=stack.pop();
        if(!x || !x.title || m.index-x.pos>350000) continue;
        let obj;
        try {obj=JSON.parse(s.slice(x.pos,m.index+1));}catch(e){continue;}
        const id=String(obj.id || obj.mediaId || '');
        const type=String((obj.type && obj.type.id)||obj.type||obj.mediaType||'').toLowerCase();
        if(!/^\d+$/.test(id)||typeof obj.title!=='string'||!['ebook','audiobook','magazine'].includes(type)) continue;
        const creator=obj.firstCreatorName || (obj.creators && obj.creators[0] && obj.creators[0].name);
        const formats=Array.isArray(obj.formats)?obj.formats.map(f=>f && (f.id||f.name||f)):[];
        out.push({id,type,title:clean_(obj.title),author:typeof creator==='string'?clean_(creator):'',
          formatsKnown:formats.length>0,
          kindle:formats.some(f=>/^(ebook-kindle|Kindle Book)$/i.test(String(f))),
          available:obj.isAvailable,hold:obj.isHoldable || obj.availableCopies===0 && obj.ownedCopies>0 && obj.isHoldable!==false});
      } else if(token==='"title"' && stack.length) stack[stack.length-1].title=true;
    }
  }
  for(const block of raw.match(/<script\b[^>]*>[\s\S]*?<\/script>/gi)||[]) {
    const js=block.slice(block.indexOf('>')+1,-9);
    if(!/title/i.test(js)) continue;
    inspect(js);
    for(const match of js.matchAll(/JSON\.parse\(\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')\s*\)/g)) {
      const str=match[1];
      try {
        inspect(str[0]==='"'?JSON.parse(str):str.slice(1,-1).replace(/\\'/g,"'").replace(/\\"/g,'"').replace(/\\\\/g,'\\'));
      } catch(e) {}
    }
  }
  return out;
}
function getPage_(url,debug) {
  const r=UrlFetchApp.fetch(url,{muteHttpExceptions:true,followRedirects:false});
  if(r.getResponseCode()!==200) throw Error('HTTP '+r.getResponseCode());
  const raw=r.getContentText();
  const html=raw.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,'').replace(/<!--[\s\S]*?-->/g,'');
  const rows=records_(raw);
  if(debug) console.log(JSON.stringify({page:url.includes('/media/')?'detail':'search',
    chars:raw.length,links:(html.match(/href=["']\/media\/\d+/g)||[]).length,
    records:rows.length,knownIdPresent:raw.includes('2405081'),
    titleFields:(raw.match(/"title"\s*:/g)||[]).length,
    creatorFields:(raw.match(/firstCreatorName/g)||[]).length,
    possibleChallenge:/captcha|just a moment|access denied/i.test(clean_(html).slice(0,400))}));
  return {html,rows};
}
// Extract only public book identifiers. Never fetch request/review links or log URLs.
function isbn_(value) {
  const x=String(value||'').replace(/[\s-]/g,'').toUpperCase();
  if(/^97[89]\d{10}$/.test(x) &&
     [...x].reduce((sum,n,i)=>sum+Number(n)*(i%2?3:1),0)%10===0) return x;
  if(/^\d{9}[\dX]$/.test(x) &&
     [...x].reduce((sum,n,i)=>sum+(n==='X'?10:Number(n))*(10-i),0)%11===0) return x;
  return '';
}
function requestIdentifiers_(html) {
  const asins=new Set(),isbns=new Set();
  const addAsin=x=>{if(/^[A-Z0-9]{10}$/i.test(x||'')) asins.add(x.toUpperCase());};
  const addIsbn=x=>{const n=isbn_(x);if(n) isbns.add(n);};
  const decode=x=>{try{return decodeURIComponent(x);}catch{return x;}};
  function inspect(url,depth) {
    if(!/^https:\/\/(?:[a-z0-9-]+\.)*amazon\.com(?:\/|$)/i.test(url)) return;
    const path=url.split(/[?#]/)[0];
    const m=path.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?:\/|$)/i);
    if(m) addAsin(m[1]);
    for(const pair of (url.split('?')[1]||'').split('#')[0].split('&')) {
      const eq=pair.indexOf('=');
      if(eq<0) continue;
      const k=decode(pair.slice(0,eq)).toLowerCase(),v=decode(pair.slice(eq+1));
      if(/^(?:asin|productasin|itemasin|contentasin|bookasin)$/.test(k)) addAsin(v);
      if(/^(?:isbn|eisbn|isbn13|isbn10)$/.test(k)) addIsbn(v);
      // Decode an explicit nested Amazon product URL locally; do not follow redirects.
      if(depth===0 && /^(?:url|u|redirect|target|destination)$/.test(k)) inspect(v,1);
    }
  }
  for(const tag of (html||'').match(/<a\s[^>]*>/gi)||[]) {
    inspect(attr_(tag,'href'),0);
    addAsin(attr_(tag,'data-asin'));
  }
  const plain=clean_(String(html||'').replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi,' '));
  for(const m of plain.matchAll(/\bASIN\s*:\s*([A-Z0-9]{10})\b/gi)) addAsin(m[1]);
  for(const m of plain.matchAll(/\b(?:e-?ISBN|ISBN(?:-1[03])?)\s*:\s*([\dX-]{10,17})(?![\dX-])/gi)) addIsbn(m[1]);
  return {asin:asins.size===1?[...asins][0]:'',isbn:isbns.size===1?[...isbns][0]:'',
    ambiguous:asins.size>1||isbns.size>1};
}
function requestAsin_(html) {return requestIdentifiers_(html).asin;}
function identifierSearch_(id) {
  // The public Advanced Search ISBN field also accepts Kindle ASINs.
  return READS_KIDS_+'/search/title?isbn='+encodeURIComponent(id)+'&sortBy=newlyadded';
}
function seriesSuffix_(value) {
  return value.match(/^(.+?)\s+\(([^()]+)\)$/);
}
function collectionMatches_(links,suffix) {
  const expected=norm_(suffix);
  return links.some(a=>{
    const m=attr_(a,'aria-label').match(/^Search for all titles in the (.+?) series\.?$/i);
    if(!m) return false;
    const actual=norm_(m[1]);
    return actual===expected||actual.startsWith(expected+': ');
  });
}
function graphic_(value) {
  return value.match(/^(.+?)\s+\((.+?)\s+Graphic Novel\s+#(\d+)\)$/i);
}
function seriesMatches_(links,edition) {
  const expected=norm_(edition[2])+' graphic novel';
  const normalize=s=>norm_(s).replace(/:\s*(?:the\s+)?graphic novel$/,' graphic novel');
  return links.some(a=>{
    const label=attr_(a,'aria-label');
    const full=label.match(/^#(\d+) in the (.+?) series(?:\.|$)/i);
    if(full) return full[1]===edition[3] && normalize(full[2])===expected;
    const series=label.match(/^Search for all titles in the (.+?) series\.?$/i);
    return series && normalize(series[1])===expected &&
      norm_(clean_(a))==='#'+edition[3]+' in series';
  });
}
function catalogLookup_(item,debug,html,identifierOnly) {
  const edition=graphic_(item.title);
  const suffix=edition?null:seriesSuffix_(item.title);
  const title=edition?edition[1]:suffix?suffix[1]:short_(item.title);
  // Verified against the Hendersonville detail page. Never cache inventory.
  const pinned=norm_(item.title)==='i survived the great molasses flood, 1919 (i survived graphic novel #11)' &&
    norm_(item.author)==='lauren tarshis' ? '10643816' : '';
  const extracted=requestIdentifiers_(html);
  const asin=/^[A-Z0-9]{10}$/.test(item.asin||'')?item.asin:extracted.ambiguous?'':extracted.asin;
  const isbn=isbn_(item.isbn)||(extracted.ambiguous?'':extracted.isbn);
  const identifier=asin||isbn;
  const key=identifier && 'verifiedEdition:'+identifier;
  const props=key && PropertiesService.getUserProperties();
  const identity=JSON.stringify([norm_(item.title),norm_(item.author)]);
  let cached;
  try { cached=key && JSON.parse(props.getProperty(key)||'null'); } catch {}
  const known=item.media || (!debug && cached && cached.identity===identity && cached.id);
  let direct=/^\d{1,16}$/.test(known||'') ? String(known) : '';
  const search=READS_KIDS_+'/search?query='+encodeURIComponent(title).replace(/%20/g,'+').replace(/'/g,'%27');
  const fallback=status=>({search,status});
  const matches=s=>[norm_(title),norm_(item.title)].includes(norm_(s));
  try {
    let response,exact='',rejectedIdentifier=false,resolution=direct?'stored ID':'title';
    if(!direct && !extracted.ambiguous) {
      for(const id of [...new Set([asin,isbn].filter(Boolean))]) {
        try {
          const candidate=getPage_(identifierSearch_(id),debug);
          // Validate that the server actually applied the identifier filter.
          const heading=(candidate.html.match(/<h1\b[^>]*>[\s\S]*?<\/h1>/gi)||[]).map(clean_);
          if(heading.some(h=>/Showing\s+1\s*[-–]\s*1\s+of\s+1\s+result\b/i.test(h)&&h.includes(id))) {
            response=candidate; exact=id; resolution=id===asin?'ASIN':'ISBN'; break;
          }
          if(heading.some(h=>/couldn.t find any matches|no results/i.test(h)&&h.includes(id))) rejectedIdentifier=true;
          if(heading.some(h=>/Showing\s+\d+\s*[-–]\s*\d+\s+of\s+([2-9]|\d{2,})\s+results?\b/i.test(h)&&h.includes(id)))
            return fallback('Multiple identifier matches · review manually');
        } catch(e) { /* identifier lookup unavailable; use verified catalog fallback */ }
      }
    }
    if(identifierOnly && !response && !direct) return fallback('Metadata ISBN not verified');
    if(!response && !direct && pinned) {direct=pinned;resolution='known ID';}
    if(!response) response=direct?{html:'',rows:[]}:getPage_(search,debug);
    const page=response.html;
    const ids=new Set(direct?[direct]:[]);
    let count=0;
    const same=row=>row.type==='ebook' && matches(row.title) && norm_(row.author)===norm_(item.author);
    for(const row of response.rows) {
      if(row.type==='ebook' && matches(row.title) && (!row.author || same(row))) ids.add(row.id);
    }
    for(const a of page.match(/<a\s[^>]*>/gi)||[]) {
      const m=attr_(a,'href').replace(/^https:\/\/reads\.overdrive\.com/i,'').match(/^\/(?:reads-hendersonville\/(?:kids|content)\/|library\/kids\/)?media\/(\d+)(?:[?#].*)?$/);
      if(!m) continue;
      const type=attr_(a,'data-type').toLowerCase();
      const label=attr_(a,'aria-label');
      if(type && attr_(a,'data-title')) {
        count++;
        if(type==='ebook' && matches(attr_(a,'data-title'))) ids.add(m[1]);
      } else if(/ ebook$/i.test(label) && [title,item.title].some(s=>
        norm_(label).startsWith(norm_(s+' by '+item.author)+' ') ||
        norm_(label)===norm_(s+' - ebook'))) ids.add(m[1]);
    }
    if(exact && ids.size!==1) return fallback('Could not verify unique identifier result');
    if(ids.size>5) return fallback('Multiple editions · review search results');
    const found=[];
    for(const id of ids) {
      const url=ROOT_+'/media/'+id;
      const data=getPage_(READS_KIDS_+'/media/'+id,debug);
      const detail=data.html;
      if(data.rows.some(row=>row.id===id && (row.type!=="ebook" || !matches(row.title) || (row.author && !same(row))))) continue;
      let verified=data.rows.concat(response.rows).find(row=>row.id===id && same(row));
      // Some detail pages render the borrow control only in the browser.
      // Inventory from search is usable only for the very same edition.
      if(direct && (!verified || typeof verified.available!=='boolean') && !/TitleActionButton/.test(detail)) {
        try {
          verified=getPage_(identifier?identifierSearch_(identifier):search,debug).rows.find(row=>row.id===id && same(row)) || verified;
        } catch {}
      }
      const headings=detail.match(/<h1\b[^>]*>[\s\S]*?<\/h1>/gi)||[];
      const h=headings.find(x=>matches(clean_(x)));
      const links=detail.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi)||[];
      const creators=links.filter(a=>/TitleDetailsHeading-creatorLink|Search for all titles by/i.test(a));
      if(edition && !seriesMatches_(links,edition) &&
         (!pinned || links.some(a=>/^#\d+ in the .+ series/i.test(attr_(a,'aria-label'))))) continue;
      if(suffix && !exact && !direct && !collectionMatches_(links,suffix[2]) &&
         !(h && norm_(clean_(h))===norm_(item.title)) &&
         !(verified && norm_(verified.title)===norm_(item.title))) continue;
      if(!edition && links.some(a=>/graphic novel series/i.test(attr_(a,'aria-label'))) &&
         !/graphic novel/i.test(item.title)) continue;
      if(!h && headings.some(x=>/TitleDetailsHeading-title/.test(x))) continue;
      if(creators.length && !creators.some(a=>norm_(clean_(a))===norm_(item.author))) continue;
      if(!h || !creators.length) {
        if(!verified) return fallback('Could not verify title and author');
        const status=!verified.kindle?(verified.formatsKnown?'Kindle format not listed':'Kindle format unverified'):
          verified.available===true?'Available now · Kindle Book':
          verified.available===false && verified.hold?'Waitlist · Kindle Book':'Kindle Book · availability unverified';
        found.push({url,search,status,kindle:verified.kindle,resolution});
        continue;
      }
      if(!matches(clean_(h)) || !creators.some(a=>norm_(clean_(a))===norm_(item.author))) continue;
      const formats=(detail.match(/<h3\b[^>]*>[\s\S]*?<\/h3>/gi)||[])
        .filter(x=>x.includes('TitleDetails-formatHeading')).map(clean_);
      const kindle=formats.includes('Kindle Book') || Boolean(verified && verified.kindle);
      const actions=links.concat(detail.match(/<button\b[^>]*>[\s\S]*?<\/button>/gi)||[]);
      const action=actions.find(a=>attr_(a,'data-media-id')===id &&
        attr_(a,'data-type')==='ebook' && /TitleActionButton/.test(a));
      const button=action ? clean_(action) : verified && verified.available===true?'Borrow':
        verified && verified.available===false && verified.hold?'Place a hold':'';
      const status=!kindle ? (formats.length||verified?.formatsKnown?'Kindle format not listed':'Kindle format unverified') :
        /^borrow$/i.test(button)?'Available now · Kindle Book':
        /^place (a )?hold$/i.test(button)?'Waitlist · Kindle Book':'Kindle Book · availability unverified';
      const img=(detail.match(/<img\b[^>]*>/gi)||[]).find(x=>attr_(x,'alt').startsWith('Cover image for'));
      const cover=img ? attr_(img,'src') : '';
      found.push({url,search,status,kindle,resolution,cover:/^https:\/\/img\d+\.od-cdn\.com\//.test(cover)?cover:''});
    }
    if(found.length===1) {
      const result=found[0];
      // A definite identifier miss must not silently authorize a different Kindle edition.
      if(rejectedIdentifier && !exact && !direct && result.kindle) return fallback('Identifier not found · verify edition manually');
      if(key && exact && !debug && result.url && /^(Available now|Waitlist|Kindle format not listed|Kindle Book)/.test(result.status))
        props.setProperty('verifiedEdition:'+exact,JSON.stringify({identity,id:result.url.split('/').pop()}));
      return result;
    }
    if(found.length>1) {
      return fallback('Multiple editions · review search results');
    }
    return fallback(exact?'Could not verify exact identifier edition':count || ids.size || response.rows.length && /Showing [0-9]|results for/i.test(clean_(page)) ? 'No exact ebook match on first results page' : 'Could not verify catalog results');
  } catch(e) {
    console.log('Catalog lookup failed: '+(/^HTTP [0-9]+$/.test(e.message)?e.message:'fetch or parse error'));
    return fallback('Library lookup failed · check manually');
  }
}
// Metadata services receive only public title/author strings. No email or review URL.
// Only edition-level electronic ISBNs are eligible; never use a work's ISBN list.
function metadataJson_(url) {
  const r=UrlFetchApp.fetch(url,{muteHttpExceptions:true,followRedirects:false});
  if(r.getResponseCode()!==200) throw Error('Metadata HTTP '+r.getResponseCode());
  return JSON.parse(r.getContentText());
}
function isbn13_(value) {
  const id=isbn_(value);
  if(id.length!==10) return id;
  const root='978'+id.slice(0,9);
  return root+((10-[...root].reduce((sum,n,i)=>sum+Number(n)*(i%2?3:1),0)%10)%10);
}
function metadataTitle_(item) {
  const g=graphic_(item.title),s=g?null:seriesSuffix_(item.title);
  return {base:g?g[1]:s?s[1]:item.title,full:item.title,suffix:g?g[2]+' Graphic Novel #'+g[3]:s?s[2]:'',
    // Only an unnumbered collection may inherit series evidence from a matching print record.
    collection:!!s && /\b(?:books?|collection|library|series)\b/i.test(s[2]) &&
      !/\d|graphic|comic|manga|audio|abridged|illustrated|adapt|summary|omnibus|box set|large print|edition|chapter|board book/i.test(s[2])};
}
function metadataIds_(item,debug) {
  const t=metadataTitle_(item),list=[],evidence=[];
  const same=s=>typeof s==='string'&&[norm_(t.base),norm_(t.full)].includes(norm_(s));
  const full=s=>typeof s==='string'&&norm_(s)===norm_(t.full);
  const collection=s=>typeof s==='string'&&norm_(s)===norm_(t.suffix);
  const author=s=>typeof s==='string'&&norm_(s)===norm_(item.author);
  const strings=a=>Array.isArray(a)?a.filter(s=>typeof s==='string'):[];
  const publishers=a=>strings(a).map(norm_).filter(Boolean);
  const idlist=a=>[...new Set(strings(a).map(isbn13_).filter(Boolean))];
  const add=(row)=>{ if(row.ids.length) list.push(row); };
  let complete=true;
  try {
    const query='https://openlibrary.org/search.json?title='+encodeURIComponent(t.base)+'&author='+encodeURIComponent(item.author)+'&fields=key,title,author_name,author_key,edition_count&limit=12';
    const data=metadataJson_(query);
    if(!Array.isArray(data.docs)) throw Error('Metadata response');
    // Search is intentionally small. Do not silently ignore possible alternate editions.
    const works=data.docs.filter(w=>same(w.title)&&strings(w.author_name).some(author)&&/^\/works\/OL\d+W$/.test(w.key||''));
    if(works.length>5 || Number(data.numFound||data.num_found)>12) complete=false;
    for(const w of works.slice(0,5)) {
      const authorKeys=strings(w.author_name).map((n,i)=>author(n)?w.author_key?.[i]:'').filter(k=>/^OL\d+A$/.test(k||''));
      if(!authorKeys.length) continue;
      const book=metadataJson_('https://openlibrary.org'+w.key+'/editions.json?limit=30');
      if(!Array.isArray(book.entries)) throw Error('Edition response');
      if(Number(book.size)>30) complete=false;
      for(const e of book.entries) {
        if(!same(e.title) && !same(e.full_title)) continue;
        if(!Array.isArray(e.authors)||!e.authors.some(a=>authorKeys.some(k=>a?.key==='/authors/'+k))) continue;
        if(Array.isArray(e.languages)&&e.languages.length&&!e.languages.some(l=>l?.key==='/languages/eng')) continue;
        const series=strings(e.series),pub=publishers(e.publishers);
        const exact=full(e.title)||full(e.full_title)||(t.suffix&&series.some(collection));
        if(t.collection&&exact&&pub.length) evidence.push(...pub);
        const format=String(e.physical_format||'');
        const notes=typeof e.notes==='string'?e.notes:e.notes?.value||'';
        const electronic=/^(?:e[- ]?book|electronic(?: book| resource)?|digital(?: book)?|epub|pdf|kindle(?: edition)?)$/i.test(format.trim()) ||
          (!format && (/^electronic book\.?$/i.test(notes.trim())||/^1 online resource\b/i.test(e.pagination||'')));
        if(!electronic) continue;
        const ids=idlist([...strings(e.isbn_13),...strings(e.isbn_10)]);
        add({ids,exact,pub,source:'Open Library'});
      }
    }
  } catch(e) {
    if(debug) console.log('Open Library unavailable or incomplete.');
    complete=false;
  }
  // Google books is optional; unauthenticated requests have a zero quota on some networks.
  let googleKey='';
  try {googleKey=PropertiesService.getScriptProperties().getProperty('BOOKS_API_KEY')||'';}catch{}
  if(googleKey) {
    try {
      const q='intitle:"'+t.base.replace(/"/g,'')+'" inauthor:"'+item.author.replace(/"/g,'')+'"';
      const data=metadataJson_('https://www.googleapis.com/books/v1/volumes?q='+encodeURIComponent(q)+'&filter=ebooks&maxResults=20&key='+encodeURIComponent(googleKey));
      if(!Array.isArray(data.items)&&data.totalItems!==0) throw Error('Google metadata response');
      if(Number(data.totalItems)>20) complete=false;
      for(const v of data.items||[]) {
        const b=v.volumeInfo||{},title=b.title||'',combined=b.subtitle?title+': '+b.subtitle:title;
        if(v.saleInfo?.isEbook!==true || !strings(b.authors).some(author)||(!same(title)&&!same(combined))) continue;
        if(b.subtitle&&!full(title)&&!full(combined)) continue;
        if(b.language&&b.language!=='en') continue;
        const ids=idlist((b.industryIdentifiers||[]).filter(x=>/^ISBN_(10|13)$/.test(x.type)).map(x=>x.identifier));
        add({ids,exact:full(title)||full(combined),pub:publishers([b.publisher]),source:'Google Books'});
      }
    }catch(e){if(debug)console.log('Optional Google Books lookup unavailable.');}
  }
  // Match exact requested edition label or a separately corroborated, unnumbered collection
  // from the identical author/title/publisher. Never inherit format or numbered volume labels.
  const candidates=new Map();
  for(const r of list) {
    if(t.suffix&&!r.exact&&!(t.collection&&r.pub.some(p=>evidence.includes(p)))) continue;
    for(const id of r.ids) candidates.set(id,r.source);
  }
  if(debug) console.log('Metadata candidates: '+[...candidates.keys()].join(', ')+' | complete: '+complete);
  return {candidates,complete};
}
function lookup_(item,debug,html) {
  const result=catalogLookup_(item,debug,html);
  const ids=requestIdentifiers_(html);
  // A request-specific identifier or an already resolved media ID is authoritative.
  // Do not override it with a bibliographic guess or resolve conflicting email IDs.
  if(result.url||item.media||item.asin||item.isbn||ids.asin||ids.isbn||ids.ambiguous) return result;
  const meta=metadataIds_(item,debug);
  if(!meta.complete||meta.candidates.size!==1) return result;
  const [id,source]=[...meta.candidates][0];
  const found=catalogLookup_({...item,isbn:id},debug,undefined,true);
  if(!found.url||!['ISBN','stored ID'].includes(found.resolution)) return result;
  return {...found,resolution:source+' ISBN '+id};
}
// Read only: tests the same path as an incoming request, without supplying a known ISBN.
function testMetadataLookup() {
  for(const item of [
    {title:'The Berenstain Bears in the Dark (First Time Books)',author:'Stan Berenstain'},
    {title:'Bears in the Night (Bright & Early Books)',author:'Stan Berenstain'}
  ]) {
    const result=lookup_(item,true);
    console.log(item.title+' | '+(result.resolution||'unresolved')+' | '+result.status+' | '+(result.url||'no ID'));
  }
}

// Read-only catalog smoke test; no mail, approvals or borrowing.
function testIdentifierLookup() {
  for(const item of [
    {title:'The Firefly Code',author:'Megan Frazer Blakemore',asin:'B01D1RUMVU'},
    {title:'Bears in the Night (Bright & Early Books)',author:'Stan Berenstain',isbn:'9780375983245'}
  ]) {
    const result=lookup_(item,true);
    console.log(item.title+' | '+(result.resolution||'unresolved')+' | '+result.status+' | '+(result.url||'no ID'));
  }
}
function review_(i,r) {
  return [i.child?i.child+' requested': 'Book request',i.title,i.author,r.status,r.url,
    'Search Tennessee READS',r.search,'Amazon request: '+i.price,
    'Share after borrowing: https://parents.amazon.com/'].filter(Boolean).join('\n');
}
function esc_(v) {
  return String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function amazonExtras_(html) {
  // Never follow links in an incoming message or log its review URL.
  let review='', cover='';
  for (const a of html.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi)||[]) {
    if (!/^review (?:the )?request$/i.test(clean_(a))) continue;
    const url=attr_(a.split('>')[0],'href');
    if (/^https:\/\/(?:(?:www|parents)\.)?amazon\.com\/[a-z0-9_/-]*(?:request|approval|parent|kids)[^\s<>"\\]*$/i.test(url)
        && !/redirect|\/gp\/r\.html|buy-now|checkout|one-click|[?&](?:url|redirect|target)=/i.test(url)) {
      review=url;
      break;
    }
  }
  for (const img of html.match(/<img\s[^>]*>/gi)||[]) {
    const src=attr_(img,'src');
    if (/^https:\/\/(?:m\.media-amazon\.com|images(?:-na)?\.ssl-images-amazon\.com|images\.amazon\.com)\/images\/I\/[a-z0-9%+_.~-]+\.(?:jpg|jpeg|png|webp)$/i.test(src)
        && !/logo|pixel|spacer/i.test(attr_(img,'alt'))) {
      cover=src;
      break;
    }
  }
  return {review,cover};
}
function state_(r) {
  if (r.url && r.kindle && /^Available now/.test(r.status))
    return {label:'Available now',bg:'#ddf5e7',fg:'#135536',action:'Borrow from library'};
  if (r.url && r.kindle && /^Waitlist/.test(r.status))
    return {label:'Waitlist',bg:'#fff1d1',fg:'#754400',action:'View hold options'};
  return {label:/^Kindle format not listed/.test(r.status)?'Not Kindle compatible':/^No exact/.test(r.status)?'No exact match':'Check library',
    bg:'#eef0f3',fg:'#3c4757',action:r.url?'Check ebook details':'Search Tennessee READS'};
}
function card_(i,r) {
  const s=state_(r);
  const link=(url,label)=>'<a style="color:#14564e;text-decoration:underline" href="'+esc_(url)+'">'+label+'</a>';
  const button=(url,label,primary)=>'<a href="'+esc_(url)+'" style="display:block;text-align:center;padding:13px 6px;margin:10px 0;border:1px solid #14564e;border-radius:9px;font-weight:bold;text-decoration:none;background:'+(primary?'#14564e;color:#ffffff':'#ffffff;color:#14564e')+'">'+label+'</a>';
  const review=i.review||i.original;
  return '<div style="max-width:480px;padding:20px;border:1px solid #d9e2e1;border-radius:16px;font:16px/1.45 Arial,sans-serif;color:#203432">'+
    '<strong style="color:#22685f">'+esc_(i.child?i.child+' requested a book':'Kindle request')+'</strong>'+
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0"><tr><td valign="top">'+
    '<div style="font:bold 23px/1.2 Arial,sans-serif;margin-bottom:6px">'+esc_(short_(i.title))+'</div>'+esc_(i.author)+
    '<div style="margin-top:12px;color:#465659;font-size:14px">Amazon price · '+esc_(i.price)+'</div></td>'+
    (r.cover?'<td valign="top" width="84" align="right"><img alt="" width="72" style="border-radius:4px" src="'+esc_(r.cover)+'"></td>':'')+
    '</tr></table><div style="padding:12px;margin-bottom:16px;border-radius:8px;font-weight:bold;color:'+s.fg+';background:'+s.bg+'">'+esc_(r.status)+'</div>'+
    button(r.url||r.search,s.action,true)+
    (review?button(review,i.review?'Review Amazon request':'Open original Amazon email',false):'')+
    '<div style="font-size:13px;color:#526260;margin:14px 0">Opening a link does not approve a purchase or borrow a book.</div>'+
    '<div style="font-size:14px">'+(r.url?link(r.search,'All results')+' &nbsp;·&nbsp; ':'')+
    link('https://parents.amazon.com/','Amazon Parent Dashboard')+'</div></div>';
}
