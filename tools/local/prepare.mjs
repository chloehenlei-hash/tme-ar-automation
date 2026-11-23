import {readFileSync, writeFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
const {xml2js} = require(process.env.TME_NODE_PACKAGES ? process.env.TME_NODE_PACKAGES + '/xml-js' : 'xml-js');
const [debtorFile, invoiceFile, bankFile, output] = process.argv.slice(2);
const parse = path => xml2js(gunzipSync(readFileSync(path)).toString('utf8')).elements.find(item => item.name === 'PreviewSerializer');
const children = (node, name) => node.elements?.find(child => child.name === name)?.elements ?? [];
const attrs = item => item.attributes ?? {};
const labels = item => item.BrickType === 'Label';
const x = item => Number(item.Rect?.split(',')[0]);
const y = item => Number(item.Rect?.split(',')[1]);
const value = item => item?.TextValue_type === 'System.DBNull' ? '' : String(item?.TextValue ?? item?.Text ?? '').trim();

function reportPages(document) {
  const options = document.elements.find(item => item.name === 'Options');
  const shared = children(options, 'SharedBricks').map(attrs);
  return document.elements.filter(item => /^Page\d+$/.test(item.name)).map(page =>
    children(children(page, 'InnerBricks')[0], 'InnerBricks').map(item => {
    const local = attrs(item);
    const match = local.BrickType === 'Label' ? null : shared.find(entry => entry.Index === local.Index);
    return {attributes: {...match, ...local}, cells: children(item, 'Bricks').map(attrs)};
  }));
}

const debtors = new Map();
const conflicts = [];
for (const page of reportPages(parse(debtorFile))) {
  const entries = page.map(item => item.attributes).filter(labels);
  for (const entry of entries) {
    if (x(entry) !== 0 || !/^\d{3,5}-[A-Z0-9]+$/i.test(value(entry))) continue;
    const code = value(entry).toUpperCase();
    const name = value(entries.find(candidate => x(candidate) === 201 && y(candidate) === y(entry)));
    if (!name) { conflicts.push(code); continue; }
    if (debtors.has(code) && debtors.get(code).name !== name) throw new Error('Conflicting debtor name');
    debtors.set(code, {code, name});
  }
}

const invoices = [];
let currency = '';
let invoicePanels = 0;
const nonInvoices = {};
const cents = amount => {
  const text = String(amount).replaceAll(',', '').trim();
  if (!/^-?\d+\.\d{2}$/.test(text)) throw new Error('Invalid statement amount');
  return Number(text.replace('.', ''));
};
for (const page of reportPages(parse(invoiceFile))) {
  for (let i = 0; i < page.length; i++) {
    const row = page[i];
    if (value(row.attributes) === 'Currency :') currency = value(page[i + 1]?.attributes);
    const byX = col => value(row.cells.find(item => x(item) === col));
    const date = byX(0);
    const number = byX(276);
    const code = byX(510);
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || !number || !code) continue;
    invoicePanels++;
    const type = byX(204);
    if (type !== 'IN') {
      nonInvoices[type] = (nonInvoices[type] ?? 0) + 1;
      if (type !== 'DN') continue;
    }
    if (!/^[A-Z]{3}$/.test(currency)) throw new Error('Missing invoice currency');
    invoices.push({number, code, date, currency, kind:type, outstanding: cents(byX(1851)), due: byX(1524), amount: cents(byX(1170))});
  }
}

const bank = [];
const statement = readFileSync(bankFile, 'utf8');
const moneyPattern = /(-?[\d,]+\.\d{2})(?=\s*$)/;
let previous;
let opening = null;
let closing = null;
let credits = 0;
let debits = 0;
let detail = null;
let errors = 0;
const dateIndex = /^(\d\d)\/(\d\d)\/(\d{4})\s{2,}(.*)$/;
for (const raw of statement.split(/\r?\n|\f/)) {
  const line = raw.trimEnd();
  const row = dateIndex.exec(line);
  if (!row) {
    if (detail && /^ {14,36}\S/.test(line) && !line.includes('Printed Date/Time')) detail.memo += ' ' + line.trim();
    else if (line.trim()) detail = null;
    continue;
  }
  detail = null;
  const date = `${row[3]}-${row[2]}-${row[1]}`;
  const balancePart = moneyPattern.exec(row[4]);
  if (!balancePart) { errors++; continue; }
  const balance = cents(balancePart[1]);
  const body = row[4].slice(0, balancePart.index).trimEnd();
  if (/^OPENING BALANCE$/i.test(body)) { opening = balance; previous = balance; continue; }
  if (/^CLOSING BALANCE$/i.test(body)) { closing = balance; continue; }
  const posted = /\s{2,}(-?[\d,]+\.\d{2})$/.exec(body);
  if (!posted || previous === undefined || cents(posted[1]) !== Math.abs(balance - previous)) {
    errors++;
    previous = balance;
    continue;
  }
  const memo = body.slice(0, posted.index).trim();
  const amount = balance - previous;
  previous = balance;
  if (amount > 0) {
    credits += amount;
    detail = {date, amount, balance, memo, account: 'CIMB'};
    bank.push(detail);
  } else debits -= amount;
}

if (errors || opening === null || closing === null || opening + credits - debits !== closing) {
  throw new Error(JSON.stringify({error:'Bank statement does not reconcile', errors, count:bank.length, hasOpening:opening!==null, hasClosing:closing!==null}));
}
if (!debtors.size || !invoices.length) throw new Error('Report rows were not extracted');
const bankRows = bank.map(({date, amount, balance, memo, account}) => ({date, amount, balance, memo: memo.replace(/\s+/g, ' '), account}));
const payload = {format: 1, debtors: [...debtors.values()], invoices, credits: [], bank: bankRows, advice: [], source: 'Recovered TME documents'};
writeFileSync(output, JSON.stringify(payload), {mode:0o600});
const invoiceKeys = new Set(invoices.map(item => `${item.currency}|${item.code}|${item.kind}|${item.number.toUpperCase()}`));
console.log(JSON.stringify({debtors:debtors.size, missingDebtorNames:conflicts.length, invoicePanels, nonInvoices, invoices:invoices.length, duplicateInvoiceKeys:invoices.length-invoiceKeys.size, unmatchedDebtorCodes:new Set(invoices.filter(item=>!debtors.has(item.code)).map(item=>item.code)).size, currencies:[...new Set(invoices.map(item=>item.currency))], creditRows:bank.length, statementReconciled:true, start:bank[0]?.date,end:bank.at(-1)?.date}));
