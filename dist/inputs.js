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

  function pdfPageOrder(source) {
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
      if (!object || visited.has(key) || visited.size >= 300) throw new Error(pdfFailure);
      visited.add(key);
      if (/\/Type\s*\/Page\b/.test(object.body)) {
        const contents = Number(/\/Contents\s+(\d+)\s+0\s+R/.exec(object.body)?.[1]);
        const stream = objects.get(contents);
        if (!stream) throw new Error(pdfFailure);
        pages.push(stream);
        return;
      }
      const kids = /\/Kids\s*\[([^\]]+)\]/.exec(object.body)?.[1];
      if (!kids) throw new Error(pdfFailure);
      for (const child of kids.matchAll(/(\d+)\s+0\s+R/g)) walk(Number(child[1]));
    };
    walk(root);
    return pages;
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
      const stream = /\bstream\r?\n/.exec(page.body);
      const length = Number(/\/Length\s+(\d+)\s*(?!\d)(?!\s+0\s+R)/.exec(page.body.slice(0, stream?.index))?.[1]);
      if (!stream || !Number.isSafeInteger(length) || length <= 0) throw new Error(pdfFailure);
      const start = page.begin + stream.index + stream[0].length;
      const body = latin.decode(await decompress('deflate', bytes.subarray(start, start + length), 2_000_000));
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

  async function readFile(kind, file, onPage) {
    if (!file.size || file.size > 15_000_000) throw new Error('Select a non-empty file up to 15 MB.');
    const name = file.name.toLowerCase();
    if (name.endsWith('.pdf') && kind === 'bank') return readBankPdf(await file.arrayBuffer(), onPage);
    if (name.endsWith('.gz') && ['debtors', 'invoices'].includes(kind)) return readReport(kind, file);
    if (name.endsWith('.xlsx')) return C.parseTable(kind, await root.TMEWorkbook.readXlsx(await file.arrayBuffer()));
    if (name.endsWith('.csv') || name.endsWith('.tsv')) return C.parseTable(kind, C.readDelimited(await file.text()));
    throw new Error('This file format is unsupported. Choose one of the accepted formats.');
  }

  const api = {readFile, readBankPdf};
  root.TMEInputs = api;
  if (typeof module !== 'undefined') module.exports = api;
})(globalThis);
