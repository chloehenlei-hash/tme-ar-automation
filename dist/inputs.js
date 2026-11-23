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
      if(/\/FlateDecode\b/.test(header))chunks.push(latin.decode(await decompress('deflate',raw,2_000_000)));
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

  async function readFile(kind, file, onPage) {
    if (!file.size || file.size > 15_000_000) throw new Error('Select a non-empty file up to 15 MB.');
    const name = file.name.toLowerCase();
    if (name.endsWith('.pdf') && kind === 'bank') return readBankPdf(await file.arrayBuffer(), onPage);
    if (name.endsWith('.pdf') && kind === 'advice') return readCollectionAdvice(await file.arrayBuffer());
    if (name.endsWith('.gz') && ['debtors', 'invoices'].includes(kind)) return readReport(kind, file);
    if (name.endsWith('.xlsx')) return C.parseTable(kind, await root.TMEWorkbook.readXlsx(await file.arrayBuffer()));
    if (name.endsWith('.csv') || name.endsWith('.tsv')) return C.parseTable(kind, C.readDelimited(await file.text()));
    throw new Error('This file format is unsupported. Choose one of the accepted formats.');
  }

  const api = {readFile, readBankPdf, readCollectionAdvice};
  root.TMEInputs = api;
  if (typeof module !== 'undefined') module.exports = api;
})(globalThis);
