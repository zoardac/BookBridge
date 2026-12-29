// Kindle Requests v3.3 | Private Gmail project
// Replace v3.2 in the same project. Run preview to authorize catalog reads.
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
// A product ID can identify a previously verified mapping, never a READS URL.
function requestAsin_(html) {
  const ids=new Set();
  for(const a of (html||'').match(/<a\s[^>]*>/gi)||[]) {
    const url=attr_(a,'href');
    const m=url.match(/^https:\/\/(?:www\.)?amazon\.com\/(?:[^/?#]+\/)?(?:dp|gp\/product)\/([A-Z0-9]{10})(?:[/?#]|$)/i);
    if(m) ids.add(m[1].toUpperCase());
  }
  return ids.size===1 ? [...ids][0] : '';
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
function lookup_(item,debug,html) {
  const edition=graphic_(item.title);
  const title=edition?edition[1]:short_(item.title);
  // Verified against the Hendersonville detail page. Never cache inventory.
  const pinned=norm_(item.title)==='i survived the great molasses flood, 1919 (i survived graphic novel #11)' &&
    norm_(item.author)==='lauren tarshis' ? '10643816' : '';
  const asin=requestAsin_(html);
  const key=asin && 'edition:'+asin;
  const props=key && PropertiesService.getUserProperties();
  const identity=JSON.stringify([norm_(item.title),norm_(item.author)]);
  let cached;
  try { cached=key && JSON.parse(props.getProperty(key)||'null'); } catch {}
  const known=pinned || item.media || (cached && cached.identity===identity && cached.id);
  const direct=/^\d{1,16}$/.test(known||'') ? String(known) : '';
  const search=ROOT_+'/search?query='+encodeURIComponent(title).replace(/%20/g,'+').replace(/'/g,'%27');
  const fallback=status=>({search,status});
  const matches=s=>[norm_(title),norm_(item.title)].includes(norm_(s));
  try {
    const response=direct?{html:'',rows:[]}:getPage_(search,debug);
    const page=response.html;
    const ids=new Set(direct?[direct]:[]);
    let count=0;
    const same=row=>row.type==='ebook' && matches(row.title) && norm_(row.author)===norm_(item.author);
    for(const row of response.rows) {
      if(row.type==='ebook' && matches(row.title) && (!row.author || same(row))) ids.add(row.id);
    }
    for(const a of page.match(/<a\s[^>]*>/gi)||[]) {
      const m=attr_(a,'href').match(/^\/(?:reads-hendersonville\/(?:kids|content)\/|library\/kids\/)?media\/(\d+)(?:[?#].*)?$/);
      if(!m) continue;
      const type=attr_(a,'data-type').toLowerCase();
      const label=attr_(a,'aria-label');
      if(type && attr_(a,'data-title')) {
        count++;
        if(type==='ebook' && matches(attr_(a,'data-title'))) ids.add(m[1]);
      } else if(/ ebook$/i.test(label) && [title,item.title].some(s=>
        norm_(label).startsWith(norm_(s+' by '+item.author)+' '))) ids.add(m[1]);
    }
    if(ids.size>5) return fallback('Multiple editions · review search results');
    const found=[];
    for(const id of ids) {
      const url=ROOT_+'/media/'+id;
      const data=getPage_(url,debug);
      const detail=data.html;
      if(data.rows.some(row=>row.id===id && (row.type!=="ebook" || !matches(row.title) || (row.author && !same(row))))) continue;
      let verified=data.rows.concat(response.rows).find(row=>row.id===id && same(row));
      // Some detail pages render the borrow control only in the browser.
      // Inventory from search is usable only for the very same edition.
      if(direct && (!verified || typeof verified.available!=='boolean') && !/TitleActionButton/.test(detail)) {
        try {
          verified=getPage_(search,debug).rows.find(row=>row.id===id && same(row)) || verified;
        } catch {}
      }
      const headings=detail.match(/<h1\b[^>]*>[\s\S]*?<\/h1>/gi)||[];
      const h=headings.find(x=>matches(clean_(x)));
      const links=detail.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi)||[];
      const creators=links.filter(a=>/TitleDetailsHeading-creatorLink|Search for all titles by/i.test(a));
      if(edition && !seriesMatches_(links,edition) &&
         (!pinned || links.some(a=>/^#\d+ in the .+ series/i.test(attr_(a,'aria-label'))))) continue;
      if(!edition && links.some(a=>/graphic novel series/i.test(attr_(a,'aria-label'))) &&
         !/graphic novel/i.test(item.title)) continue;
      if(!h && headings.some(x=>/TitleDetailsHeading-title/.test(x))) continue;
      if(creators.length && !creators.some(a=>norm_(clean_(a))===norm_(item.author))) continue;
      if(!h || !creators.length) {
        if(!verified) return fallback('Could not verify title and author');
        const status=!verified.kindle?'Kindle format unverified':
          verified.available===true?'Available now · Kindle Book':
          verified.available===false && verified.hold?'Waitlist · Kindle Book':'Kindle Book · availability unverified';
        found.push({url,search,status,kindle:verified.kindle});
        continue;
      }
      if(!matches(clean_(h)) || !creators.some(a=>norm_(clean_(a))===norm_(item.author))) continue;
      const formats=(detail.match(/<h3\b[^>]*>[\s\S]*?<\/h3>/gi)||[])
        .filter(x=>x.includes('TitleDetails-formatHeading')).map(clean_);
      const kindle=formats.includes('Kindle Book') || Boolean(verified && verified.kindle);
      const action=links.find(a=>attr_(a,'data-media-id')===id &&
        attr_(a,'data-type')==='ebook' && /TitleActionButton/.test(a));
      const button=action ? clean_(action) : verified && verified.available===true?'Borrow':
        verified && verified.available===false && verified.hold?'Place a hold':'';
      const status=!kindle ? (formats.length?'Kindle format not listed':'Kindle format unverified') :
        /^borrow$/i.test(button)?'Available now · Kindle Book':
        /^place (a )?hold$/i.test(button)?'Waitlist · Kindle Book':'Kindle Book · availability unverified';
      const img=(detail.match(/<img\b[^>]*>/gi)||[]).find(x=>attr_(x,'alt').startsWith('Cover image for'));
      const cover=img ? attr_(img,'src') : '';
      found.push({url,search,status,kindle,cover:/^https:\/\/img\d+\.od-cdn\.com\//.test(cover)?cover:''});
    }
    if(found.length===1) {
      const result=found[0];
      if(key && !debug && result.kindle && /^(Available now|Waitlist)/.test(result.status))
        props.setProperty(key,JSON.stringify({identity,id:result.url.split('/').pop()}));
      return result;
    }
    if(found.length>1) {
      const k=found.filter(x=>x.kindle);
      return !edition && k.length===1?k[0]:fallback('Multiple editions · review search results');
    }
    return fallback(count || ids.size || response.rows.length && /Showing [0-9]|results for/i.test(clean_(page)) ? 'No exact ebook match on first results page' : 'Could not verify catalog results');
  } catch(e) {
    console.log('Catalog lookup failed: '+(/^HTTP [0-9]+$/.test(e.message)?e.message:'fetch or parse error'));
    return fallback('Library lookup failed · check manually');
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
  return {label:/^No exact/.test(r.status)?'No exact match':'Check library',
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
