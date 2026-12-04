(function (root) {
  'use strict';
  const C = root.TMECore;
  const limit = 24_000_000;
  const latin = new TextDecoder('windows-1252');

  async function decompress(format, input, max = limit) {
    const reader = new Blob([input]).stream().pipeThrough(new DecompressionStream(format)).getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) {
        await reader.cancel();
        throw new Error('The uncompressed file is too large. Export a shorter date range.');
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return bytes;
  }

  const reportValue = item => item?.getAttribute('TextValue_type') === 'System.DBNull' ? '' : C.clean(item?.getAttribute('TextValue') ?? item?.getAttribute('Text'));
  const point = item => (item?.getAttribute('Rect') ?? '').split(',').map(Number);
  const named = (item, name) => [...(item?.children ?? [])].find(child => child.tagName === name);
  const children = (item, name) => [...(named(item, name)?.children ?? [])];

  async function readReport(kind, file) {
    const bytes = await decompress('gzip', await file.arrayBuffer());
    const doc = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'application/xml');
    const report = doc.documentElement;
    if (report.tagName !== 'PreviewSerializer') throw new Error('Select a report exported from AutoCount as a GZ file.');
    const pages = [...report.children].filter(child => /^Page\d+$/.test(child.tagName));
    const rows = [];
    let currency = '';
    for (const page of pages) {
      const entries = children(children(page, 'InnerBricks')[0], 'InnerBricks');
      const label = kind === 'debtors' ? /Debtor Listing/i : /Outstanding AR Invoice/i;
      if (!entries.some(item => label.test(reportValue(item)))) continue;
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        if (kind === 'debtors') {
          const [x, y] = point(entry);
          const code = reportValue(entry);
          if (x !== 0 || !/^\d{3,5}-[A-Z0-9]+$/i.test(code)) continue;
          const name = reportValue(entries.find(candidate => { const [cx, cy] = point(candidate); return cx === 201 && cy === y; }));
          if (name) rows.push([code, name]);
          continue;
        }
        if (reportValue(entry) === 'Currency :') currency = reportValue(entries[i + 1]);
        const line = new Map(children(entry, 'Bricks').map(item => [point(item)[0], reportValue(item)]));
        if (!/^\d{4}-\d{2}-\d{2}$/.test(line.get(0) ?? '') || !['IN', 'DN'].includes(line.get(204))) continue;
        if (!/^[A-Z]{3}$/.test(currency)) throw new Error('The report does not specify a valid currency.');
        rows.push([line.get(276),line.get(510),line.get(204),line.get(0),line.get(1524),currency,line.get(1170),line.get(1851)]);
      }
    }
    if (!rows.length) throw new Error('No records of this type were found. Check that you selected the right report.');
    return C.parseTable(kind, [C.columns[kind], ...rows]);
  }

  const pdfFailure = 'This bank PDF could not be read or reconciled. Upload a text-based Public Bank Account Summary PDF or an Excel or CSV export from your bank.';
  const pdfText = value => value.replace(/\\(?:([0-7]{1,3})|\r\n|([\s\S]))/g, (_, octal, character) => {
    if (octal) return latin.decode(Uint8Array.of(parseInt(octal, 8) & 255));
    return ({n:'\n',r:'\r',t:'\t',b:'\b',f:'\f','\n':'','\r':''})[character] ?? character ?? '';
  });

  function pdfPageOrder(source, failure = pdfFailure) {
    const objects = new Map();
    const starts = [...source.matchAll(/(?:^|[\r\n])(\d+)\s+0\s+obj\b/g)];
    for (let i = 0; i < starts.length; i++) {
      const entry = starts[i];
      const begin = entry.index + entry[0].length;
      const end = starts[i + 1]?.index ?? source.length;
      objects.set(Number(entry[1]), {begin, body:source.slice(begin, end)});
    }
    const catalog = [...objects.values()].find(({body}) => /\/Type\s*\/Catalog\b/.test(body));
    const root = Number(/\/Pages\s+(\d+)\s+0\s+R/.exec(catalog?.body ?? '')?.[1]);
    const pages = [], visited = new Set();
    const walk = key => {
      const object = objects.get(key);
      if (!object || visited.has(key) || visited.size >= 300) throw new Error(failure);
      visited.add(key);
      if (/\/Type\s*\/Page\b/.test(object.body)) {
        const contents=/\/Contents\s*(\[[^\]]+\]|\d+\s+0\s+R)/.exec(object.body)?.[1];
        if(!contents)throw new Error(failure);
        const pointers=value=>[...value.matchAll(/(\d+)\s+0\s+R/g)].map(match=>objects.get(Number(match[1])));
        const files=pointers(contents).flatMap(item=>{
          const array=/^\s*(\[[^\]]+\])/.exec(item?.body??'');
          return array?pointers(array[1]):[item];
        });
        if(!files.length||files.some(item=>!item))throw new Error(failure);
        const resources=/\/Resources\s+(\d+)\s+0\s+R/.exec(object.body)?.[1];
        files.fonts=new Map();
        for(const font of (resources?objects.get(Number(resources))?.body??'':object.body).matchAll(/\/([^\s\/<>\[\]()]+)\s+(\d+)\s+0\s+R/g)){
          const map=/\/ToUnicode\s+(\d+)\s+0\s+R/.exec(objects.get(Number(font[2]))?.body??'')?.[1];
          if(map)files.fonts.set(font[1],objects.get(Number(map)));
        }
        pages.push(files);
        return;
      }
      const kids = /\/Kids\s*\[([^\]]+)\]/.exec(object.body)?.[1];
      if (!kids) throw new Error(failure);
      for (const child of kids.matchAll(/(\d+)\s+0\s+R/g)) walk(Number(child[1]));
    };
    walk(root);
    return pages;
  }

  async function pdfPageText(bytes,files,failure){
    const chunks=[];
    for(const page of files){
      const stream=/\bstream(?:\r\n|\n|\r)/.exec(page.body);
      if(!stream)throw new Error(failure);
      const header=page.body.slice(0,stream.index);
      const length=Number(/\/Length\s+(\d+)\s*(?!\d)(?!\s+0\s+R)/.exec(header)?.[1]);
      if(!Number.isSafeInteger(length)||length<=0||length>2_000_000)throw new Error(failure);
      const start=page.begin+stream.index+stream[0].length;
      if(start+length>bytes.length)throw new Error(failure);
      const raw=bytes.subarray(start,start+length);
      if(/\/FlateDecode\b/.test(header)){
        // AutoCount declares a smaller window than its data uses, which strict zlib readers reject.
        const data=raw.length>6&&(raw[0]&15)===8&&raw[0]>>4<7&&!(raw[1]&32)?await decompress('deflate-raw',raw.subarray(2,-4),2_000_000):await decompress('deflate',raw,2_000_000);
        chunks.push(latin.decode(data));
      }
      else if(/\/Filter\b/.test(header))throw new Error(failure);
      else chunks.push(latin.decode(raw));
    }
    return chunks.join('\n');
  }

  async function readBankPdf(buffer, onPage = () => {}) {
    const bytes = new Uint8Array(buffer);
    const source = latin.decode(bytes);
    if (!source.startsWith('%PDF-') || /\/Encrypt\s+\d+\s+0\s+R/.test(source)) throw new Error(pdfFailure);
    const pages = pdfPageOrder(source);
    const datePattern = /^\d{2}\/\d{2}\/\d{4}$/;
    const numberPattern = /^-?[\d,]+\.\d{2}$/;
    const money = [];
    let opening, closing, running;
    for (let i = 0; i < pages.length; i++) {
      const page = pages[i];
      const body=await pdfPageText(bytes,page,pdfFailure);
      const points = [...body.matchAll(/1\s+0\s+0\s+1\s+(-?[\d.]+)\s+(-?[\d.]+)\s+Tm\s*(?:\/F\d+\s+[\d.]+\s+Tf\s*)?\(((?:\\[\s\S]|[^\\)])*)\)\s*Tj/g)]
        .map((item, order) => ({x:Number(item[1]), y:Number(item[2]), text:C.clean(pdfText(item[3])), order}));
      if (i === 0 && !points.some(item => /Public Bank Berhad/i.test(item.text))) throw new Error(pdfFailure);
      const dates = points.filter(item => item.x >= 36 && item.x <= 45 && datePattern.test(item.text)).sort((a,b) => b.y - a.y);
      for (let index = 0; index < dates.length; index++) {
        const date = dates[index];
        const below = dates[index + 1]?.y ?? 129;
        const memo = points.filter(item => item.x >= 123 && item.x < 297 && item.y <= date.y && item.y > below)
          .sort((a,b) => b.y-a.y || a.x-b.x || a.order-b.order).map(item => item.text).join(' ').replace(/\s+/g,' ').trim();
        const amounts = points.filter(item => item.x >= 297 && item.y === date.y && numberPattern.test(item.text));
        const balances = amounts.filter(item => item.x >= 471.8);
        if (balances.length !== 1 || !memo) throw new Error(pdfFailure);
        const balance = C.cents(balances[0].text);
        if (/^OPENING BALANCE$/i.test(memo) && opening === undefined) { opening = balance; running = balance; continue; }
        if (/^CLOSING BALANCE$/i.test(memo) && closing === undefined) { closing = balance; continue; }
        const posted = amounts.filter(item => item.x < 471.8);
        const delta = balance - running;
        if (opening === undefined || closing !== undefined || posted.length !== 1 || C.cents(posted[0].text) !== Math.abs(delta) || (posted[0].x >= 384.6) !== (delta > 0)) throw new Error(pdfFailure);
        running = balance;
        if (delta > 0) money.push({date:C.isoDate(date.text),account:'PUBLIC BANK',amount:delta,balance,memo});
      }
      onPage((i + 1) / pages.length);
    }
    if (opening === undefined || closing !== running || !money.length) throw new Error(pdfFailure);
    return money;
  }

  const autoCountReports = {
    debtors:{title:'Debtor Listing',label:'Debtor List'},
    invoices:{title:'Outstanding AR Invoice',label:'Outstanding Invoice List'},
    credits:{title:'AR Credit Note Listing',label:'Credit Note'}
  };

  function glyphMap(text){
    const map=new Map(), chars=hex=>String.fromCharCode(...hex.match(/.{4}/g).map(part=>parseInt(part,16)));
    for(const [,block] of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
      for(const [,code,value] of block.matchAll(/<([0-9a-f]{4})>\s*<((?:[0-9a-f]{4})+)>/gi))map.set(parseInt(code,16),chars(value));
    for(const [,block] of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g))
      for(const [,first,last,value] of block.matchAll(/<([0-9a-f]{4})>\s*<([0-9a-f]{4})>\s*<([0-9a-f]{4})>/gi))
        for(let code=parseInt(first,16);code<=parseInt(last,16);code++)map.set(code,String.fromCharCode(parseInt(value,16)+code-parseInt(first,16)));
    return map;
  }

  async function readAutoCountPdf(kind,buffer,onPage=()=>{}){
    const expected=autoCountReports[kind];
    const failure=`This PDF could not be read as an AutoCount ${expected.title}. Export that report from AutoCount as PDF, or upload it as Excel or CSV.`;
    const bytes=new Uint8Array(buffer), source=latin.decode(bytes);
    if(!source.startsWith('%PDF-')||/\/Encrypt\s+\d+\s+0\s+R/.test(source))throw new Error(failure);
    const pages=pdfPageOrder(source,failure), glyphs=new Map();
    const money=/^\(?-?[\d,]+\.\d{2}\)?$/, date=/^\d{2}\/\d{2}\/\d{4}$/, code=/^\d{3,5}-[A-Z0-9]+$/i;
    const rows=[];
    let currency='', subtotal=0, open=kind==='credits', stated=null;
    for(let index=0;index<pages.length;index++){
      const page=pages[index];
      for(const object of page.fonts.values())if(!glyphs.has(object))glyphs.set(object,glyphMap(await pdfPageText(bytes,[object],failure)));
      const body=await pdfPageText(bytes,page,failure);
      const cells=[];
      for(const [,block] of body.matchAll(/\bBT\s([\s\S]*?)\sET\b/g)){
        const start=/\/(\S+)\s+[\d.]+\s+Tf\s+(-?[\d.]+)\s+(-?[\d.]+)\s+Td/.exec(block);
        if(!start)continue;
        const map=glyphs.get(page.fonts.get(start[1]));
        if(!map)throw new Error(failure);
        const lines=[...block.matchAll(/(?:\[([^\]]*)\]\s*TJ|<([0-9a-f]*)>\s*Tj)/gi)].map(match=>{
          const hex=match[2]??[...match[1].matchAll(/<([0-9a-f]*)>/gi)].map(part=>part[1]).join('');
          return (hex.match(/.{4}/g)??[]).map(part=>{
            const value=map.get(parseInt(part,16));
            if(value===undefined)throw new Error(failure);
            return value;
          }).join('');
        });
        cells.push({x:Number(start[2]),y:Number(start[3]),lines,text:C.clean(lines.join(''))});
      }
      const title=Object.values(autoCountReports).find(report=>cells.some(cell=>cell.text===report.title));
      if(!title)throw new Error(failure);
      if(title!==expected)throw new Error(`This is the AutoCount ${title.title}. Upload it under ${title.label}.`);
      const marker=cells.map(cell=>/^Page (\d+) of (\d+)$/.exec(cell.text)).find(Boolean);
      if(!marker||Number(marker[1])!==index+1||Number(marker[2])!==pages.length)throw new Error('Some pages of this report are missing or out of order. Export the full report again.');
      if(cells.some(cell=>cell.text==='Paid Amount'||cell.text==='Original Amount'))throw new Error('This report includes knock-off details. Export the AR Credit Note Listing without them.');
      const groups=[];
      for(const cell of cells.sort((a,b)=>b.y-a.y||a.x-b.x)){
        const group=groups.at(-1);
        if(group&&Math.abs(group[0].y-cell.y)<.3)group.push(cell);
        else groups.push([cell]);
      }
      for(const group of groups){
        const row=group.sort((a,b)=>a.x-b.x), text=row.map(cell=>cell.text);
        if(kind==='debtors'){
          if(!code.test(text[0])||row[0].x>60)continue;
          const name=row.find(cell=>cell.x>70&&cell.x<200);
          if(!name?.text)throw new Error(failure);
          rows.push([text[0],name.lines.map(C.clean).join(' ').replace(/- /g,'-').replace(/\s+/g,' ').trim()]);
        }else if(kind==='invoices'){
          if(text[0]==='Currency :'){if(open&&text[1]!==currency)throw new Error(failure);currency=text[1];open=true;continue;}
          if(text.length===10&&date.test(text[0])&&/^(IN|DN)$/.test(text[1])&&code.test(text[3])&&money.test(text[4])&&date.test(text[6])&&money.test(text[8])&&money.test(text[9])){
            if(!/^[A-Z]{3}$/.test(currency))throw new Error(failure);
            rows.push([text[2],text[3],text[1],text[0],text[6],currency,text[4],text[8]]);
            subtotal+=C.cents(text[9]);
          }else if(date.test(text[0]))throw new Error(failure);
        }else if(text.length===6&&code.test(text[1])&&/^[A-Z]{3}$/.test(text[2])&&money.test(text[4])&&money.test(text[5])){
          rows.push([text[0],text[1],'',text[2],text[4]]);
          subtotal+=C.cents(text[5]);
        }
        if(kind==='debtors')continue;
        if(text.includes('Count:'))stated=Number(text[text.indexOf('Count:')+1]?.replaceAll(',',''));
        const label=row.find(cell=>cell.text==='Total :');
        if(label){
          const value=cells.find(cell=>cell.x>label.x+20&&Math.abs(cell.y-label.y)<3&&money.test(cell.text));
          if(!open||!value||C.cents(value.text)!==subtotal)throw new Error('The rows read from this PDF do not add up to the total printed in the report. Nothing was imported.');
          open=false;subtotal=0;
        }
      }
      onPage((index+1)/pages.length);
    }
    if(!rows.length||open||stated!==null&&stated!==rows.length)throw new Error(failure);
    if(kind==='credits'&&rows.some(row=>/^[A-Z]+-\d{4}-\d{3}$/i.test(row[0])))throw new Error('AutoCount cuts the last digit off the credit note numbers in this PDF, so they cannot be used safely. Nothing was imported. In AutoCount, export AR Credit Note Listing with KnockOff Detail to Excel instead.');
    return C.parseTable(kind,[C.columns[kind],...rows]);
  }

  async function readCollectionAdvice(buffer){
    const failure='This Collection Advice PDF could not be read or checked. Use a text-based PDF in the supported Collection Advice layout, or the Payment Advice CSV template.';
    const bytes=new Uint8Array(buffer),source=latin.decode(bytes);
    if(!source.startsWith('%PDF-')||/\/Encrypt\s+\d+\s+0\s+R/.test(source))throw new Error(failure);
    const report={company:'',customer:'',date:'',bankReference:'',total:null,lines:[]};
    const money=/^\(?-?[\d,]+\.\d{2}\)?$/;
    const date=/^\d{2}\/\d{2}\/\d{4}$/;
    const sameRow=(a,b)=>Math.abs(a.y-b.y)<.2;
    for(const page of pdfPageOrder(source,failure)){
      const body=await pdfPageText(bytes,page,failure);
      const points=[...body.matchAll(/(-?[\d.]+)\s+(-?[\d.]+)\s+Td\s*\(((?:\\[\s\S]|[^\\)])*)\)\s*Tj/g)]
        .map(item=>({x:Number(item[1]),y:Number(item[2]),text:C.clean(pdfText(item[3]))}));
      const title=points.find(item=>item.text==='Collection Advice');
      const heading=points.find(item=>item.text==='Doc. No');
      if(!heading||!points.some(item=>item.text==='Amount')||!points.some(item=>item.text==='Reference'))throw new Error(failure);
      const total=points.find(item=>/^Total\s*:/i.test(item.text));
      const valueAfter=label=>points.find(item=>item.x>label.x+16&&sameRow(item,label));
      if(title&&!report.company){
        report.company=points.filter(item=>item.x<120&&item.y>=title.y&&item.text).sort((a,b)=>b.y-a.y)[0]?.text??'';
        const sold=points.find(item=>/^Sold$/i.test(item.text));
        const dateLabel=points.find(item=>/^DATE\s*:/i.test(item.text));
        const bankLabel=points.find(item=>/^(?:Bank Reference|Payment Reference)\s*:/i.test(item.text));
        if(sold)report.customer=valueAfter(sold)?.text??'';
        const stated=dateLabel&&valueAfter(dateLabel)?.text;
        if(stated&&date.test(stated))report.date=C.isoDate(stated);
        if(bankLabel)report.bankReference=valueAfter(bankLabel)?.text??'';
      }
      if(total){
        const stated=points.find(item=>item.x>total.x+25&&sameRow(item,total)&&money.test(item.text));
        if(!stated)throw new Error(failure);
        report.total=C.cents(stated.text);
      }
      const visible=points.filter(item=>item.y<heading.y&&(!total||item.y>total.y));
      for(const point of visible.filter(item=>item.x>85&&item.x<145&&date.test(item.text)).sort((a,b)=>b.y-a.y)){
        const row=visible.filter(item=>sameRow(item,point));
        const doc=row.find(item=>item.x<85&&/[A-Z0-9]/i.test(item.text));
        const type=row.find(item=>item.x>200&&item.x<246&&/^[A-Z]{2}$/i.test(item.text));
        const amount=row.find(item=>item.x>395&&item.x<480&&money.test(item.text));
        const reference=row.find(item=>item.x>=246&&item.x<395)?.text??'';
        if(!doc||!type||!amount)throw new Error(failure);
        report.lines.push({number:doc.text,reference,type:type.text,cash:C.cents(amount.text),date:C.isoDate(point.text)});
      }
    }
    if(!report.company||!report.lines.length||report.total!==C.sum(report.lines.map(line=>line.cash)))throw new Error(failure);
    return {...report,id:C.hash(JSON.stringify(report))};
  }

  // AutoCount's "AR Credit Note Listing with KnockOff Detail" in Excel. Only the part not knocked off yet is available.
  function readCreditListing(matrix){
    const rows=matrix.map(row=>Array.from(row,value=>C.clean(value)).filter(Boolean));
    if(!rows.some(row=>row.length===1&&row[0]==='AR Credit Note Listing'))return null;
    const amount=value=>/^-?\d+(?:\.\d+)?(?:E-?\d+)?$/i.test(value)?Math.round(Number(value)*100):NaN;
    const serial=value=>/^\d{5}(?:\.\d+)?$/.test(value);
    const notes=[];
    let total=null, details=false;
    for(const row of rows){
      if(row.includes('Paid Amount')){details=true;continue;}
      const at=row.findIndex((value,index)=>/^\d{3,5}-[A-Z0-9]+$/i.test(value)&&/^[A-Z]{3}$/.test(row.slice(index+1).find(next=>/^[A-Z]{3}$/.test(next))??''));
      if(at>0){
        const currency=row.slice(at+1).find(value=>/^[A-Z]{3}$/.test(value));
        const [rate,original,local]=row.slice(row.indexOf(currency,at)+1).map(amount);
        if(![rate,original,local].every(Number.isSafeInteger))throw new Error('A credit note amount in this listing could not be read. Nothing was imported.');
        notes.push({number:row[at-1],code:row[at].toUpperCase(),currency,original,local,used:0});
      }else if(row[0]==='Count:'){
        total={count:Number(row[1]),amount:amount(row.at(-1))};
      }else if(row.length===5&&serial(row[0])&&row.slice(2).every(value=>Number.isSafeInteger(amount(value)))&&notes.length){
        notes.at(-1).used+=amount(row[4]);
      }
    }
    if(!notes.length||!total||total.count!==notes.length||total.amount!==C.sum(notes.map(note=>note.local)))throw new Error('The credit notes read from this listing do not match the count and total printed in it. Nothing was imported.');
    if(!details)throw new Error('This listing does not show which credit notes are already used. In AutoCount, choose AR Credit Note Listing with KnockOff Detail and export it to Excel.');
    if(notes.some(note=>note.used<0||note.used>note.original))throw new Error('A credit note in this listing is knocked off for more than its amount. Nothing was imported.');
    return notes.filter(note=>note.original>note.used).map(note=>({number:note.number,code:note.code,invoice:'',currency:note.currency,available:note.original-note.used}));
  }

  async function readFile(kind, file, onPage) {
    if (!file.size || file.size > 15_000_000) throw new Error('Select a non-empty file up to 15 MB.');
    const name = file.name.toLowerCase();
    if (name.endsWith('.pdf') && kind === 'bank') return readBankPdf(await file.arrayBuffer(), onPage);
    if (name.endsWith('.pdf') && kind === 'advice') return readCollectionAdvice(await file.arrayBuffer());
    if (name.endsWith('.pdf') && autoCountReports[kind]) return readAutoCountPdf(kind, await file.arrayBuffer(), onPage);
    if (name.endsWith('.gz') && ['debtors', 'invoices'].includes(kind)) return readReport(kind, file);
    if (name.endsWith('.xlsx')) {
      const matrix=await root.TMEWorkbook.readXlsx(await file.arrayBuffer());
      return (kind==='credits'&&readCreditListing(matrix))||C.parseTable(kind,matrix);
    }
    if (name.endsWith('.csv') || name.endsWith('.tsv')) return C.parseTable(kind, C.readDelimited(await file.text()));
    throw new Error('This file format is unsupported. Choose one of the accepted formats.');
  }

  const api = {readFile, readAutoCountPdf, readCreditListing, readBankPdf, readCollectionAdvice};
  root.TMEInputs = api;
  if (typeof module !== 'undefined') module.exports = api;
})(globalThis);
