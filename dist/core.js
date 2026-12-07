(function (root) {
  'use strict';
  const clean = value => String(value ?? '').trim();
  const upper = value => clean(value).toUpperCase();
  const norm = value => upper(value).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const memoText = value => clean(value).replace(/\bNO:\s*\d{6}(?=[A-Z])/gi,' ');
  const wraps = value => ` ${norm(value)} `;
  const tmeReferences = value => [...new Set([...clean(value).matchAll(/TME[\s-]*(\d{2})[\s-]*(\d{6})(?![A-Z0-9])/gi)].map(match=>`TME ${match[1]} ${match[2]}`))];
  const codeOf = value => upper(value);
  const invoiceKey = item => [item.currency, item.code, item.kind, upper(item.number)].join('|');
  const bankKey = item => {
    const fields = [item.account, item.date, item.amount, item.balance ?? '', norm(item.memo)];
    if (item.balance == null && clean(item.reference)) fields.push(upper(item.reference));
    return hash(fields.join('|'));
  };
  const bankDuplicateKey = item => item.balance !== undefined && item.balance !== '' ? bankKey(item) : [item.account, item.date, upper(item.reference) || norm(item.memo), item.amount].join('|');
  const sum = values => values.reduce((total, value) => total + value, 0);
  const isMYR = item => item.currency === 'MYR';

  function ignoredChannel(receipt){
    const memo=wraps(memoText(receipt.memo));
    if(/\bGRAB\s*MART\b/.test(memo))return 'GrabMart';
    if(/\b(?:GRAB\s*PAY|GPAY NETWORK)\b/.test(memo))return 'GrabPay';
    if(/\b(?:TOUCH\s*(?:(?:N|AND)\s*)?GO|TNG\s+DIGITAL)\b/.test(memo))return 'Touch ’n Go';
    return '';
  }

  function receiptHasReference(receipt,reference){
    const ref=upper(reference);
    if(!ref)return false;
    const bankReference=/\bNO:\s*(\d{6})(?!\d)/i.exec(receipt.memo)?.[1];
    return upper(receipt.reference)===ref || Boolean(bankReference&&(norm(ref)===bankReference||/^\d{1,5}$/.test(norm(ref))&&norm(ref).padStart(6,'0')===bankReference)) || norm(ref).length>=6&&wraps(memoText(receipt.memo)).includes(wraps(ref));
  }

  function hash(value) {
    let number = 14695981039346656037n;
    for (const character of value) number = BigInt.asUintN(64, (number ^ BigInt(character.codePointAt(0))) * 1099511628211n);
    return number.toString(36).padStart(13, '0');
  }

  function cents(value) {
    const text = clean(value).replace(/^(MYR|RM)\s*/i, '').replace(/^\((.+)\)$/, '-$1');
    if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(text)) throw new Error(`Invalid amount “${clean(value)}”`);
    const [whole, fraction = ''] = text.replaceAll(',', '').replace(/^-/, '').split('.');
    const result = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    if (!Number.isSafeInteger(result)) throw new Error('Amount exceeds the supported range');
    return text.startsWith('-') ? -result : result;
  }

  function isoDate(value) {
    const text = clean(value);
    let iso = text;
    const local = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
    if (local) iso = `${local[3]}-${local[2].padStart(2, '0')}-${local[1].padStart(2, '0')}`;
    if (/^\d{5}(?:\.0+)?$/.test(text) && Number(text) >= 30000 && Number(text) < 80000) {
      iso = new Date(Date.UTC(1899, 11, 30) + Number(text) * 86400000).toISOString().slice(0, 10);
    }
    if (!/^\d{4}-\d\d-\d\d$/.test(iso) || !Number.isFinite(Date.parse(iso)) || new Date(iso).toISOString().slice(0, 10) !== iso) {
      throw new Error(`Invalid date “${text}”`);
    }
    return iso;
  }

  function readDelimited(text) {
    text = text.replace(/^\uFEFF/, '');
    const first = text.split(/\r?\n/, 1)[0];
    const delimiter = first.includes('\t') ? '\t' : ',';
    const rows = [];
    let row = [], value = '', quoted = false;
    for (let cursor = 0; cursor < text.length; cursor++) {
      const character = text[cursor];
      if (character === '"') {
        if (quoted && text[cursor + 1] === '"') { value += '"'; cursor++; }
        else if (quoted || !value) quoted = !quoted;
        else value += character;
      } else if (!quoted && (character === delimiter || character === '\r' || character === '\n')) {
        row.push(value); value = '';
        if (character === delimiter) continue;
        if (row.some(entry => clean(entry))) rows.push(row);
        row = [];
        if (character === '\r' && text[cursor + 1] === '\n') cursor++;
      } else value += character;
    }
    if (quoted) throw new Error('A quoted CSV field is incomplete');
    row.push(value);
    if (row.some(entry => clean(entry))) rows.push(row);
    return rows;
  }

  const columns = {
    debtors: ['DebtorCode','DebtorName'],
    invoices: ['InvoiceNo','DebtorCode','DocumentType','InvoiceDate','DueDate','Currency','Amount','Outstanding'],
    credits: ['CreditNoteNo','DebtorCode','InvoiceNo','Currency','Available'],
    bank: ['Date','Account','Reference','Description','Currency','Credit','RunningBalance'],
    advice: ['BankReference','InvoiceNo','DebtorCode','CashAmount','CreditNoteNo','Deduction']
  };
  const aliases = {
    DebtorCode:['accountno','accno','customercode','debtor'], DebtorName:['name','debtorcompanyname','companyname','customername'],
    InvoiceNo:['invoicenumber','docno','documentno','invoiceno'], DocumentType:['doctype','type','t'], InvoiceDate:['docdate','date'],
    Currency:['currencycode','curr'], Outstanding:['outstandingamount','outstandingbalance','balance'],
    CreditNoteNo:['creditnotenumber','cnno','docno'], Available:['availableamount','outstanding','creditamount','amount'],
    Date:['transactiondate','postingdate','valuedate'], Account:['bankaccount','accountno','bank'],
    Reference:['bankreference','refno','reference no','transactionid'], Description:['transactiondescription','memo','narrative','details','remarks'],
    Credit:['creditamount','deposit','moneyin'], RunningBalance:['balance','runningbalance'],
    BankReference:['reference','refno','paymentreference'], CashAmount:['cash','paidamount','paymentamount','amount'], Deduction:['creditnoteamount','deductionamount'],
    CustomerReference:['customerpono','customerpo','poreference','pono','reference','externalreference']
  };
  const required = {
    debtors:['DebtorCode','DebtorName'], invoices:['InvoiceNo','DebtorCode','Outstanding'], credits:['CreditNoteNo','DebtorCode','Available'],
    bank:['Date','Description','Credit'], advice:['BankReference','InvoiceNo','CashAmount']
  };
  const headerKey = name => clean(name).toLowerCase().replace(/[^a-z0-9]/g,'');

  function parseTable(kind, matrix) {
    if (!columns[kind] || matrix.length > 40001) throw new Error('Invalid source or too many rows');
    const fields = kind==='invoices'?[...columns[kind],'CustomerReference']:columns[kind];
    const find = headers => Object.fromEntries(fields.map(key => {
      const names = [key,...(aliases[key] ?? [])].map(headerKey);
      return [key, names.map(name => headers.indexOf(name)).find(index => index >= 0) ?? -1];
    }));
    const heading = matrix.slice(0, 20).findIndex(row => required[kind].every(key => find(row.map(headerKey))[key] >= 0));
    if (heading < 0) throw new Error(`Required columns: ${required[kind].join(', ')}`);
    const map = find(matrix[heading].map(headerKey));
    const out = [], issues = [];
    for (let index = heading + 1; index < matrix.length; index++) {
      const row = matrix[index];
      if (!row.some(entry => clean(entry))) continue;
      if (kind === 'advice' && !clean(row[map.InvoiceNo]) && !clean(row[map.CashAmount]) && !clean(row[map.Deduction])) continue;
      const read = name => clean(row[map[name]]);
      const need = name => { const value = read(name); if (!value) throw new Error(`${name} is missing`); return value; };
      const amount = (name, fallback) => read(name) ? cents(read(name)) : fallback;
      const currency = () => { const value = upper(read('Currency')) || 'MYR'; if (!/^[A-Z]{3}$/.test(value)) throw new Error('Invalid currency'); return value; };
      try {
        if (kind === 'debtors') out.push({code:codeOf(need('DebtorCode')),name:need('DebtorName')});
        if (kind === 'invoices') {
          const documentType = upper(read('DocumentType')) || 'IN';
          if (!['IN','DN','RI','RD'].includes(documentType)) throw new Error('Document type must be IN or DN');
          const outstanding = cents(need('Outstanding'));
          const reference=read('CustomerReference');
          out.push({number:need('InvoiceNo'),code:codeOf(need('DebtorCode')),kind:['DN','RD'].includes(documentType)?'DN':'IN',date:read('InvoiceDate') ? isoDate(read('InvoiceDate')) : '',due:read('DueDate') ? isoDate(read('DueDate')) : '',currency:currency(),amount:amount('Amount',outstanding),outstanding,...(reference?{reference}:{})});
        }
        if (kind === 'credits') {
          const available = Math.abs(cents(need('Available')));
          out.push({number:need('CreditNoteNo'),code:codeOf(need('DebtorCode')),invoice:read('InvoiceNo'),currency:currency(),available});
        }
        if (kind === 'bank' && amount('Credit',0) > 0) {
          if (currency() !== 'MYR') throw new Error('Only MYR bank receipts are supported');
          out.push({date:isoDate(need('Date')),account:upper(read('Account')) || 'BANK',reference:read('Reference'),memo:need('Description'),amount:cents(need('Credit')),balance:amount('RunningBalance',undefined)});
        }
        if (kind === 'advice') {
          const cash = cents(need('CashAmount'));
          const deduction = amount('Deduction',0);
          if (cash < 0 || deduction < 0 || !cash && !deduction) throw new Error('Cash or deduction must be positive');
          if (deduction && !read('CreditNoteNo')) throw new Error('CreditNoteNo is required for a deduction');
          out.push({reference:need('BankReference'),number:need('InvoiceNo'),code:codeOf(read('DebtorCode')),cash,deduction,credit:read('CreditNoteNo')});
        }
      } catch (error) { issues.push(`Row ${index + 1} · ${error.message}`); }
    }
    if (issues.length) throw new Error(issues.slice(0,8).join('\n') + (issues.length > 8 ? `\n${issues.length-8} more rows need attention.` : ''));
    return out;
  }

  function validate(data) {
    const codes = new Set(data.debtors.map(row => row.code));
    const problems = [];
    const unique = (list, key, label) => {
      const seen = new Set();
      for (const item of list) { const value = key(item); if (seen.has(value)) problems.push(`Duplicate ${label} ${value}`); seen.add(value); }
    };
    unique(data.debtors, row => row.code, 'debtor');
    unique(data.invoices, invoiceKey, 'invoice');
    unique(data.credits, row => [row.currency,row.code,upper(row.number)].join('|'), 'credit note');
    for (const item of [...data.invoices,...data.credits]) if (!codes.has(item.code)) problems.push(`${item.number} has unknown debtor ${item.code}`);
    return problems;
  }

  function reviewCollection(report,data){
    const byDoc=new Map(), byReference=new Map();
    const index=(list,key,item)=>{
      if(!key)return;
      if(!list.has(key))list.set(key,[]);
      list.get(key).push(item);
    };
    for(const invoice of data.invoices){
      index(byDoc,norm(invoice.number),invoice);
      index(byReference,norm(invoice.reference),invoice);
    }
    const lines=report.lines.map(line=>{
      const result=(reason,invoice=null)=>({...line,reason,invoice});
      if(!['IN','DB','DN'].includes(upper(line.type))||line.cash<=0)return result('This document type needs a manual review.');
      let found=byDoc.get(norm(line.number))??[];
      if(!found.length&&line.reference){
        found=byReference.get(norm(line.reference))??[];
        if(!found.length&&/^TME[\s-]*\d{2}[\s-]*\d{6}$/i.test(clean(line.reference)))found=byDoc.get(norm(line.reference))??[];
      }
      if(found.length>1)return result('The reference matches more than one outstanding invoice.');
      if(!found.length)return result('No invoice number or recorded purchase order reference matches.');
      const invoice=found[0];
      if(!isMYR(invoice)||invoice.outstanding<line.cash)return result('The currency or outstanding balance needs review.',invoice);
      return result('',invoice);
    });
    const result=(reason,bank=null,allocations=[])=>({lines,reason,bank,allocations});
    if(!lines.length||sum(lines.map(line=>line.cash))!==report.total)return result('The advice lines do not add up to the stated total.');
    if(lines.some(line=>line.reason))return result('Resolve the invoice references before confirming a bank receipt.');
    const payer=norm(report.company).replace(/\b(?:SDN BHD|SENDIRIAN BERHAD|BERHAD|BHD|LTD|LIMITED)\b$/,'').trim();
    const dated=data.bank.filter(receipt=>!ignoredChannel(receipt)&&lines.every(line=>!line.invoice.date||line.invoice.date<=receipt.date));
    const payerReceipts=dated.filter(receipt=>report.bankReference?receiptHasReference(receipt,report.bankReference):payer.length>=6&&wraps(memoText(receipt.memo)).includes(` ${payer} `));
    const exact=payerReceipts.filter(receipt=>receipt.amount===report.total);
    if(exact.length>1)return result('More than one bank receipt has the same payer and total. Confirm the bank reference.');
    if(!exact.length)return result(payerReceipts.length?'The payer has receipts, but none match the advice total.':'No bank receipt with a verified payer or payment reference was found.');
    const allocations=lines.map(line=>({key:invoiceKey(line.invoice),cash:line.cash,deduction:0,credit:''}));
    const issue=approvalIssue({bank:exact[0]},allocations,data,[]);
    return issue?result(issue):result('',exact[0],allocations);
  }

  function matches(data) {
    const invoices = data.invoices.filter(item => item.outstanding > 0 && isMYR(item));
    const exactIndex = new Map();
    for (const item of invoices) {
      const key = norm(item.number);
      if (!exactIndex.has(key)) exactIndex.set(key, []);
      exactIndex.get(key).push(item);
    }
    const legal = /\b(?:SDN\s*BHD|SENDIRIAN BERHAD|BERHAD|BHD|PLT|ENTERPRISE|S B)\b/;
    const payerText = value => norm(value.replace(/(?<=[A-Z])(?=\d)/gi,' '));
    const names = data.debtors.flatMap(debtor=>{
      const full=payerText(debtor.name), suffix=legal.exec(full);
      const base=suffix?full.slice(0,suffix.index).trim():payerText(debtor.name.split('(')[0]);
      return [...new Set([full,base,...[...debtor.name.matchAll(/\(([^)]+)\)/g)].map(match=>payerText(match[1]))])]
        .filter(name=>name.replaceAll(' ','').length>=5).map(name=>({name,base,code:debtor.code}));
    });
    for(const alias of data.payerAliases??[]){
      if(typeof alias?.text!=='string'||!data.debtors.some(debtor=>debtor.code===alias.code))continue;
      const name=payerText(alias.text);
      if(name.length>=6)names.push({name,base:name,code:alias.code});
    }
    const dated=(item,row)=>!item.date||item.date<=row.date;
    const bankBody=value=>clean(value).replace(/^.*?\bNO:\s*\d{6}/i,'').replace(/^IMEPS\d+\s+\d{5}/i,'').replace(/^X+\d{4}\s*/i,'').trim();
    const compact=value=>payerText(value).replace(/\bSYKT\b/g,'SYARIKAT').replaceAll(' ','');
    const spellings=data.debtors.map(debtor=>{
      const full=payerText(debtor.name), suffix=legal.exec(full);
      return {code:debtor.code,base:compact(suffix?full.slice(0,suffix.index):debtor.name.split('(')[0]),full:compact(debtor.name.split('(')[0])};
    });
    // The bank glues free text to the payer, drops spaces and cuts DuitNow names at 25 characters.
    const looseCodes=body=>{
      const text=compact(body);
      const prefixes=spellings.filter(({base})=>base.length>=7&&text.startsWith(base));
      const longest=Math.max(0,...prefixes.map(({base})=>base.length));
      if(longest)return prefixes.filter(({base})=>base.length===longest).map(({code})=>code);
      const cut=body.length>25?compact(body.slice(0,25)):'';
      const cutOff=cut.length>=14?spellings.filter(({full})=>full.startsWith(cut)):[];
      return new Set(cutOff.map(({base})=>base)).size===1?cutOff.map(({code})=>code):[];
    };
    const distance=(a,b)=>{
      let line=Array.from({length:b.length+1},(_,index)=>index);
      for(let i=1;i<=a.length;i++){
        const next=[i];
        for(let j=1;j<=b.length;j++)next[j]=Math.min(next[j-1]+1,line[j]+1,line[j-1]+(a[i-1]===b[j-1]?0:1));
        line=next;
      }
      return Math.min(...line);
    };
    const similarCodes=body=>{
      const text=compact(body);
      const scored=spellings.filter(({base})=>base.length>=10).map(item=>({...item,gap:distance(item.base,text.slice(0,item.base.length+2))})).filter(({gap})=>gap<=2);
      const best=scored.filter(({gap})=>gap===Math.min(...scored.map(item=>item.gap)));
      return new Set(best.map(({base})=>base)).size===1?best.map(({code})=>code):[];
    };
    const payerCodes=body=>{
      const text=payerText(body.replace(/(?<=[a-z])TME(?=[ -]*\d{2}[ -]*\d{6})/ig,' TME'));
      const found=names.filter(({name})=>text===name||text.startsWith(`${name} `));
      const length=Math.max(0,...found.map(({name})=>name.length));
      const closest=found.filter(({name})=>name.length===length);
      const bases=new Set(closest.filter(({name,base})=>name===base||legal.test(name)&&name===`${base} ${legal.exec(name)[0]}`).map(({base})=>base));
      return [...new Set([...closest,...names.filter(({base})=>bases.has(base))].map(({code})=>code))];
    };
    const byAmount=new Map();
    for(const item of invoices){
      if(!byAmount.has(item.outstanding))byAmount.set(item.outstanding,[]);
      byAmount.get(item.outstanding).push(item);
    }
    const bankCounts = new Map();
    for (const row of data.bank) { const key = bankDuplicateKey(row); bankCounts.set(key, (bankCounts.get(key) ?? 0) + 1); }
    const adviceGroups = new Map();
    for (const row of data.advice) { const key = upper(row.reference); if (!adviceGroups.has(key)) adviceGroups.set(key,[]); adviceGroups.get(key).push(row); }
    const covered = new Map();
    for (const row of data.bank) for (const key of adviceGroups.keys()) {
      if (receiptHasReference(row,key)) covered.set(key,(covered.get(key) ?? 0)+1);
    }
    const collections=new Map();
    for(const doc of data.collections??[]){
      const check=reviewCollection(doc,data);
      if(!check.bank)continue;
      const key=bankKey(check.bank);
      if(!collections.has(key))collections.set(key,[]);
      collections.get(key).push(check.allocations);
    }
    const allocation = (item, cash) => ({key:invoiceKey(item),cash,deduction:0,credit:''});
    const results = data.bank.map(row => {
      const key = bankKey(row), memo = wraps(memoText(row.memo));
      const result = (category, reason, allocations=[], evidence={}) => ({key,bank:row,category,reason,allocations,...evidence});
      const channel=ignoredChannel(row);
      if(channel)return result('ignored',`${channel} payout skipped.`);
      if (bankCounts.get(bankDuplicateKey(row)) > 1) return result('duplicate','Same receipt appears more than once. Verify each reference against the bank.');
      const advice = [...adviceGroups.entries()].filter(([ref]) => receiptHasReference(row,ref));
      const documents=collections.get(key)??[];
      if(documents.length){
        if(documents.length+advice.length>1)return result('advice-reference','More than one payment advice applies to this receipt. Review the source documents.');
        const allocations=documents[0];
        const codes=new Set(allocations.map(line=>line.key.split('|')[1]));
        return result(codes.size>1?'group':'matched','Collection Advice invoices and bank receipt reconcile.',allocations);
      }
      if (advice.length) {
        if (advice.length > 1 || covered.get(advice[0][0]) !== 1) return result('advice-reference','The payment advice reference matches more than one record.');
        const lines = advice[0][1], adjusted = [];
        for (const line of lines) {
          const candidates = (exactIndex.get(norm(line.number)) ?? []).filter(item => !line.code || item.code === line.code);
          if (candidates.length !== 1) return result('advice-document','An invoice or debtor on the payment advice could not be verified.');
          const item = candidates[0];
          if (item.date && item.date > row.date) return result('invoice-date','An invoice on the payment advice is dated after the bank receipt.');
          if (line.cash + line.deduction > item.outstanding) return result('advice-allocation','A payment advice allocation exceeds the outstanding balance.');
          if (line.deduction && !data.credits.some(credit => upper(credit.number) === upper(line.credit) && credit.code === item.code && isMYR(credit) && credit.available >= line.deduction && (!credit.invoice || upper(credit.invoice) === upper(item.number)))) return result('credit-note','A deduction has no verified matching credit note.');
          adjusted.push({...allocation(item,line.cash),deduction:line.deduction,credit:line.credit});
        }
        if (sum(adjusted.map(line => line.cash)) !== row.amount) return result('advice-amount','The payment advice cash total differs from the bank receipt.');
        const issue=approvalIssue({bank:row},adjusted,data,[]);
        if (issue) return result('advice-allocation',issue);
        const codes = new Set(adjusted.map(line => line.key.split('|')[1]));
        return result(codes.size>1?'group':adjusted.some(line=>line.deduction)?'deduction':'matched','Payment advice and bank credit reconcile.',adjusted);
      }
      const body=bankBody(row.memo);
      if (/\bDEP-MERCHANT PYMT\b/i.test(row.memo)) return result('non-ar','Card merchant settlement. Review separately.');
      if (/\bTME RENT\b|(?:\b|BHD)rental\b|\bTME\s*TRANSFER\b/i.test(body)) return result('non-ar','Rent or account transfer. Review separately.');
      const known=payerCodes(body);
      const loose=known.length?known:looseCodes(body);
      const similar=loose.length?[]:similarCodes(body);
      const codes=loose.length?loose:similar;
      const open=invoices.filter(item=>codes.includes(item.code)&&dated(item,row));
      const evidence={payerCodes:codes,openCount:open.length,...(similar.length?{similarPayer:true}:{})};
      if (/\bAEON\b/.test(memo)) return result('outlet-advice','AEON payment. Upload its advice to check each outlet invoice and the combined bank total.',[],evidence);
      const standardRefs=tmeReferences(codes.length?row.memo.replace(/TIME(?=[ -]*\d{2}[ -]*\d{6})/ig,'TME'):row.memo);
      if (codes.length) {
        const year=row.date.slice(2,4);
        for(const match of body.matchAll(/(?<!\d)(?:(\d{2})-?)?(0?[78]\d{4})(?!\d)/g)) {
          if(/PV[\s-]*$/i.test(body.slice(0,match.index)))continue;
          const ref=`TME ${match[1]??year} ${match[2].padStart(6,'0')}`;
          const ledgerItems=exactIndex.get(ref)??[];
          if(!standardRefs.includes(ref)&&(ledgerItems.some(item=>codes.includes(item.code))||!ledgerItems.length&&match[2].startsWith('0')&&(!match[1]||match[1]===year)))standardRefs.push(ref);
        }
      }
      // "088514,823" means 088514 and 088823. Use it only when both belong to the payer.
      for(const match of codes.length?body.matchAll(/(\d{3})(\d{3})((?:\s*[,\/&]\s*\d{3}(?!\d))+)/g):[]){
        const first=standardRefs.find(ref=>ref.endsWith(match[1]+match[2]));
        const extra=first?[...match[3].matchAll(/\d{3}/g)].map(part=>first.slice(0,-3)+part[0]):[];
        if(extra.every(ref=>(exactIndex.get(ref)??[]).some(item=>codes.includes(item.code))))standardRefs.push(...extra.filter(ref=>!standardRefs.includes(ref)));
      }
      const missingRefs=standardRefs.filter(ref=>!exactIndex.has(ref));
      const standardSet=new Set(standardRefs);
      const refs = [...exactIndex.entries()].filter(([ref]) => standardSet.has(ref) || /\d/.test(ref) && ref.replaceAll(' ','').length >= 6 && memo.includes(` ${ref} `));
      if (refs.some(([,items])=>items.length !== 1)) return result('ambiguous','An invoice reference appears under multiple documents.');
      const direct = refs.map(([,items]) => items[0]);
      if (missingRefs.length) {
        const missing=missingRefs.map(ref=>ref.replaceAll(' ','-')).join(', ');
        return codes.length?result('likely-or',`Likely already receipted (OR). ${missing} is absent from the outstanding list.`,[],evidence)
          :result('unmatched',`Payer could not be verified and ${missing} is absent from the outstanding list.`);
      }
      if (direct.length) {
        const details={...evidence,candidates:direct};
        if (direct.some(item=>!dated(item,row))) return result('invoice-date','A referenced invoice is dated after the bank receipt.',[],details);
        const outstanding = sum(direct.map(item=>item.outstanding));
        if (codes.length && !direct.every(item=>codes.includes(item.code))) return result('payer-unverified','Invoice found, but it belongs to a different debtor account.',[],{...details,compared:outstanding});
        if (!codes.length) {
          const possible=direct.length===1&&direct[0].date&&outstanding===row.amount?direct:[];
          return result('payer-unverified','Invoice found. The bank payer could not be verified in the Debtor List.',[],{...details,compared:outstanding,amountOnly:possible});
        }
        if (outstanding===row.amount) return result(direct.length===1?'matched':new Set(direct.map(item=>item.code)).size>1?'group':'multiple','Payer, invoice reference and amount agree.',direct.map(item=>allocation(item,item.outstanding)),details);
        return result('amount-mismatch','Referenced invoices differ from the receipt. Check Credit Note, partial payment or another invoice.',[],{...details,compared:outstanding,referenceMatched:true,direct});
      }
      if (!codes.length) return result('unmatched','Payer and invoice could not be verified.',[],{amountOnly:(byAmount.get(row.amount)??[]).filter(item=>item.kind==='IN'&&item.date&&dated(item,row))});
      if (!open.length) return result('invoice-missing',invoices.some(item=>codes.includes(item.code))?'Debtor found. Its open documents are dated after the receipt.':'Debtor found. No unpaid document is listed.',[],evidence);
      return result('advice','Payer found. Invoice allocation is pending.',[],{...evidence,open});
    });

    for(const row of results)if(row.similarPayer){
      const name=data.debtors.find(debtor=>debtor.code===row.payerCodes[0]).name;
      const note=` Bank name is close to ${name}. Check that it is the same customer.`;
      if(row.allocations.length){row.category='similar-payer';row.reason='Invoice reference and amount agree.'+note;}
      else if(row.category!=='advice')row.reason+=note;
    }

    const reserved=new Set(results.flatMap(row=>row.allocations.map(line=>line.key)));
    const unallocated=item=>!reserved.has(invoiceKey(item));
    const rm=amount=>`RM ${(amount/100).toLocaleString('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
    function choices(row) {
      const open=row.open.filter(unallocated);
      const exact=open.filter(item=>item.outstanding===row.bank.amount);
      if(exact.length)return exact.map(item=>[item]);
      if(row.payerCodes.length!==1||open.length>160)return [];
      const pairs=[];
      for(let i=0;i<open.length;i++)for(let j=i+1;j<open.length;j++){
        if(open[i].outstanding+open[j].outstanding===row.bank.amount)pairs.push([open[i],open[j]]);
      }
      return pairs;
    }
    function accept(proposals, unknown=false){
      const claims=new Map();
      for(const [,sets] of proposals)for(const item of sets[0]?.filter(item=>sets.every(set=>set.includes(item)))??[]){
        const key=invoiceKey(item);claims.set(key,(claims.get(key)??0)+1);
      }
      let count=0;
      for(const [row,sets] of proposals)if(sets.length===1&&sets[0].every(item=>claims.get(invoiceKey(item))===1)){
        const items=sets[0];
        for(const item of items)reserved.add(invoiceKey(item));
        row.category=unknown?'possible-cash-bill':row.similarPayer?'similar-payer':items.length===1?'matched':'multiple';
        const payer=row.similarPayer?data.debtors.find(debtor=>debtor.code===row.payerCodes[0]).name:'';
        row.reason=unknown?'Only the amount agrees. The bank payer is not in the Debtor List, so this invoice may belong to someone else. Possible cash bill.':payer?`Amount agrees and the bank name is close to ${payer}. Check that it is the same customer.`:'Verified payer and invoice total agree. No invoice reference needed.';
        row.allocations=items.map(item=>allocation(item,item.outstanding));
        row.candidates=items;
        row.compared=row.bank.amount;
        count++;
      }
      return count;
    }
    while(accept(results.filter(row=>row.category==='advice'&&row.open).map(row=>[row,choices(row)]))){}
    for(const row of results.filter(row=>row.amountOnly?.length)) row.candidates=row.amountOnly.filter(unallocated).sort((a,b)=>(b.date||'').localeCompare(a.date||''));
    accept(results.filter(row=>row.amountOnly?.length).map(row=>[row,row.candidates.map(item=>[item])]),true);
    // Name and amount agree but several identical invoices fit: take the oldest still open, in payment-date order.
    for(const row of results.filter(row=>row.category==='advice'&&row.open&&row.payerCodes.length===1).sort((a,b)=>a.bank.date.localeCompare(b.bank.date))){
      const open=row.open.filter(unallocated);
      let count=0, each=0, same=[];
      for(let k=1;k<=6&&!count;k++){
        const part=row.bank.amount/k, fits=open.filter(item=>item.outstanding===part);
        if(Number.isInteger(part)&&fits.length>=k){count=k;each=part;same=fits;}
      }
      if(!count)continue;
      const items=same.sort((a,b)=>(a.date||'').localeCompare(b.date||'')||a.number.localeCompare(b.number)).slice(0,count);
      for(const item of items)reserved.add(invoiceKey(item));
      row.category=count===1?'matched':'multiple';
      row.reason=`Name and amount agree. ${same.length} open invoices are ${rm(each)} each, so the oldest ${count===1?'one was':`${count} were`} taken. Change it if the payer paid a different one.`;
      row.allocations=items.map(item=>allocation(item,item.outstanding));
      row.candidates=items;
      row.compared=row.bank.amount;
    }
    for(const row of results.filter(row=>row.category==='advice'&&row.open)){
      const sets=choices(row);
      const candidates=[...new Set(sets.flat())];
      if(candidates.length){
        row.candidates=candidates;
        row.compared=row.bank.amount;
        const equal=candidates.every(item=>item.outstanding===candidates[0].outstanding);
        const count=row.bank.amount/candidates[0].outstanding;
        row.reason=equal&&Number.isInteger(count)&&candidates.length>count?`${candidates.length} unpaid invoices of ${rm(candidates[0].outstanding)} each. Received ${rm(row.bank.amount)}, enough for ${count}. Which invoices were paid is unconfirmed.`:'More than one allocation is possible or another receipt claims the same invoice.';
      }else if(row.payerCodes.length===1){
        row.category='amount-mismatch';
        row.candidates=row.open.filter(unallocated).sort((a,b)=>Math.abs(a.outstanding-row.bank.amount)-Math.abs(b.outstanding-row.bank.amount)).slice(0,3);
        row.compared=row.candidates[0]?.outstanding;
        row.reason=row.candidates.length?'No exact allocation found. Check Credit Note, partial payment or a combined payment.':'The debtor’s unpaid invoices are already matched to other receipts.';
      }else{
        row.category='outlet-advice';
        row.reason='Payer has related accounts. Payment Advice is needed to allocate this receipt.';
      }
    }
    const usedCredits=new Set();
    const creditKey=credit=>[credit.currency,credit.code,upper(credit.number)].join('|');
    const claim=(row,items)=>{for(const item of items)reserved.add(invoiceKey(item));row.candidates=items;row.compared=row.bank.amount;};
    const unused=codes=>data.credits.filter(credit=>credit.available>0&&isMYR(credit)&&codes.includes(credit.code)&&!usedCredits.has(creditKey(credit)));
    const creditText=credits=>credits.map(credit=>`${credit.number} (${rm(credit.available)})`).join(' + ');

    // Invoices already named by the payer, paid short by exactly one set of unused credit notes.
    const short=results.filter(row=>row.category==='amount-mismatch'&&row.direct&&row.compared>row.bank.amount&&row.direct.every(unallocated)).map(row=>{
      const sets=creditSets(unused([...new Set(row.direct.map(item=>item.code))]),row.direct,row.compared-row.bank.amount);
      return {row,sets};
    });
    const wanted=new Map();
    for(const {sets} of short)for(const key of new Set(sets.flat().map(creditKey)))wanted.set(key,(wanted.get(key)??0)+1);
    const invoiceClaims=new Map();
    for(const {row} of short)for(const item of row.direct)invoiceClaims.set(invoiceKey(item),(invoiceClaims.get(invoiceKey(item))??0)+1);
    for(const {row,sets} of short){
      if(sets.length===1&&sets[0].every(credit=>wanted.get(creditKey(credit))===1)&&row.direct.every(item=>invoiceClaims.get(invoiceKey(item))===1)){
        const gap=row.compared-row.bank.amount;
        row.category='deduction';
        row.reason=`Paid ${rm(gap)} less than the invoice. Unused credit note ${creditText(sets[0])} covers it exactly.`;
        row.allocations=knockOff(row.direct,sets[0]);
        for(const credit of sets[0])usedCredits.add(creditKey(credit));
        claim(row,row.direct);
      }else if(sets.length)row.reason=`Paid ${rm(row.compared-row.bank.amount)} less than the invoice. More than one credit note could cover it. Choose the right one.`;
    }

    const periodLabel=month=>new Date(month+'-01T00:00:00Z').toLocaleDateString('en-GB',{month:'short',year:'numeric',timeZone:'UTC'});
    function periods(pool,bank){
      const sets=[], byMonth=new Map();
      for(const item of pool)if(item.date){const month=item.date.slice(0,7);byMonth.set(month,[...(byMonth.get(month)??[]),item]);}
      for(const [month,items] of byMonth)sets.push({items,label:`All ${periodLabel(month)} invoices`});
      for(const [,day,month,year] of bank.memo.matchAll(/(?<!\d)(\d{2})[-\/.](\d{2})[-\/.](20\d{2})(?!\d)/g)){
        const start=`${year}-${month}-${day}`;
        if(!Number.isFinite(Date.parse(start)))continue;
        for(let days=0;days<5;days++){
          const end=new Date(Date.parse(start)+days*86400000).toISOString().slice(0,10);
          const items=pool.filter(item=>item.date>=start&&item.date<=end);
          if(items.length&&items.some(item=>item.date===end))sets.push({items,label:`All invoices dated ${start.split('-').reverse().join('/')}${days?` to ${end.split('-').reverse().join('/')}`:''}`});
        }
      }
      return sets.map(set=>({...set,total:sum(set.items.map(item=>item.outstanding))}));
    }
    const signature=items=>items.map(invoiceKey).sort().join(',');
    const distinct=options=>options.filter((option,index)=>options.findIndex(other=>signature(other.items)===signature(option.items))===index);
    const later=results.filter(row=>row.payerCodes?.length&&!row.similarPayer&&(row.category==='outlet-advice'||row.category==='amount-mismatch'&&!row.direct));
    const planned=later.map(row=>{
      const pool=invoices.filter(item=>row.payerCodes.includes(item.code)&&dated(item,row.bank)&&unallocated(item));
      // Outlets of one group are often spelled differently. Include them only for whole periods, where an exact total is strong evidence.
      const stems=new Set(spellings.filter(({code})=>row.payerCodes.includes(code)).map(({full})=>full.slice(0,7)).filter(stem=>stem.length===7));
      const family=new Set([...row.payerCodes,...(row.category==='outlet-advice'?spellings.filter(({full})=>stems.has(full.slice(0,7))).map(({code})=>code):[])]);
      const wide=invoices.filter(item=>family.has(item.code)&&dated(item,row.bank)&&unallocated(item));
      const whole=periods(pool,row.bank);
      if(family.size>row.payerCodes.length)whole.push(...periods(wide,row.bank));
      const day=/(?<!\d)(\d{2})[-\/.](\d{2})[-\/.](20\d{2})(?!\d)/.exec(row.bank.memo);
      const named=day?wide.filter(item=>item.date===`${day[3]}-${day[2]}-${day[1]}`):[];
      return {row,pool,whole,named,day,exact:distinct(whole.filter(set=>set.total===row.bank.amount))};
    });
    // Whole periods first, so a looser guess cannot take their invoices.
    for(const plan of planned.filter(plan=>plan.exact.length===1)){
      const [{items,label}]=plan.exact;
      if(!items.every(unallocated))continue;
      plan.done=true;
      plan.row.category='suggested-split';
      plan.row.hint=label;
      plan.row.reason=`${label} of this payer add up to the receipt. Confirm it matches the payer’s records.`;
      plan.row.allocations=items.map(item=>allocation(item,item.outstanding));
      claim(plan.row,items);
    }
    for(const {row,pool,whole,named,day,exact,done} of planned){
      if(done)continue;
      const free=pool.filter(unallocated);
      const credits=unused(row.payerCodes);
      const cnOptions=[];
      if(credits.length){
        const sources=distinct([...whole.filter(set=>set.items.every(unallocated)),...(free.length<=40?free.map(item=>({items:[item],label:'',total:item.outstanding})):[])]);
        for(const set of sources)if(set.total>row.bank.amount)for(const picked of creditSets(credits,set.items,set.total-row.bank.amount))cnOptions.push({...set,credits:picked});
      }
      if(cnOptions.length===1){
        const [{items,label,credits:picked,total}]=cnOptions;
        row.category='suggested-credit';
        row.hint=label;
        row.reason=`${label||items[0].number} less unused credit note ${creditText(picked)} equals the receipt (${rm(total)} − ${rm(total-row.bank.amount)}). The bank reference does not name them, so check before confirming.`;
        row.allocations=knockOff(items,picked);
        for(const credit of picked)usedCredits.add(creditKey(credit));
        claim(row,items);
        continue;
      }
      if(row.category!=='outlet-advice')continue;
      const oldest=[...free].sort((a,b)=>(a.date||'').localeCompare(b.date||'')||a.number.localeCompare(b.number));
      const natural=exact.filter(set=>set.items.every(unallocated));
      let running=0;
      for(let index=0;index<oldest.length&&running<row.bank.amount;index++){running+=oldest[index].outstanding;if(running===row.bank.amount)natural.push({items:oldest.slice(0,index+1),label:'Oldest invoices first'});}
      for(const items of splitOptions(named.filter(unallocated),row.bank.amount))natural.push({items,label:`Invoices dated ${day[1]}/${day[2]}/${day[3]}`});
      const labelled=distinct([...natural,...splitOptions(free,row.bank.amount).map(items=>({items,label:''}))]).slice(0,4);
      if(labelled.length){
        row.category='split-options';
        row.splitOptions=labelled.map(option=>option.items);
        row.splitLabels=labelled.map(option=>option.label);
        row.candidates=[...new Set(row.splitOptions.flat())];
        row.compared=row.bank.amount;
        row.reason=`${labelled.length>=4?'Several combinations':labelled.length===1?'One combination':`${labelled.length} combinations`} of open invoices ${labelled.length===1?'adds':'add'} up to the receipt. Equal amounts alone are not proof, so check the payer’s records before choosing.`;
        continue;
      }
      const near=whole.filter(set=>Math.abs(set.total-row.bank.amount)*100<=row.bank.amount).sort((a,b)=>Math.abs(a.total-row.bank.amount)-Math.abs(b.total-row.bank.amount))[0];
      if(near){const gap=near.total-row.bank.amount;row.hint=`${near.label}: ${rm(near.total)} (${rm(Math.abs(gap))} ${gap>0?'more':'less'})`;row.reason+=` ${near.label} total ${rm(near.total)}, ${rm(Math.abs(gap))} ${gap>0?'more':'less'} than the receipt.`;}
    }
    for (const row of results){delete row.open;delete row.amountOnly;delete row.direct;}
    return results;
  }

  // Every set of up to three unused credit notes that covers the gap and fits its own account's invoices.
  function creditSets(credits,items,gap){
    const room=new Map();
    for(const item of items)room.set(item.code,(room.get(item.code)??0)+item.outstanding);
    const usable=credits.filter(credit=>credit.available<=gap&&room.has(credit.code)&&(!credit.invoice||items.some(item=>item.code===credit.code&&upper(item.number)===upper(credit.invoice))));
    const found=[];
    const walk=(start,left,picked)=>{
      if(found.length>1)return;
      if(!left){
        const taken=new Map();
        for(const credit of picked)taken.set(credit.code,(taken.get(credit.code)??0)+credit.available);
        if([...taken].every(([code,amount])=>amount<=room.get(code)))found.push([...picked]);
        return;
      }
      if(picked.length===3)return;
      for(let index=start;index<usable.length;index++)if(usable[index].available<=left)walk(index+1,left-usable[index].available,[...picked,usable[index]]);
    };
    if(gap>0)walk(0,gap,[]);
    return found;
  }

  function knockOff(items,credits){
    const lines=[], left=new Map(items.map(item=>[item,item.outstanding]));
    for(const credit of credits){
      let amount=credit.available;
      for(const item of items){
        if(!amount)break;
        if(item.code!==credit.code||credit.invoice&&upper(item.number)!==upper(credit.invoice))continue;
        const used=Math.min(amount,left.get(item));
        if(!used)continue;
        lines.push({key:invoiceKey(item),cash:0,deduction:used,credit:credit.number});
        left.set(item,left.get(item)-used);amount-=used;
      }
      if(amount)return [];
    }
    for(const item of items){
      const cash=left.get(item), line=lines.find(line=>line.key===invoiceKey(item));
      if(line)line.cash=cash;
      else lines.push({key:invoiceKey(item),cash,deduction:0,credit:''});
    }
    return lines;
  }

  function splitOptions(pool,target){
    const items=pool.filter(item=>item.outstanding>0&&item.outstanding<=target).sort((a,b)=>b.outstanding-a.outstanding||(a.date||'').localeCompare(b.date||''));
    if(!items.length||items.length>70)return [];
    const suffix=items.map((_,index)=>sum(items.slice(index).map(item=>item.outstanding)));
    const found=[], picked=[];
    let steps=0;
    const walk=(index,left)=>{
      if(found.length>=4||++steps>400000)return;
      if(left===0){found.push([...picked]);return;}
      if(index>=items.length||suffix[index]<left)return;
      for(let next=index;next<items.length;next++){
        const value=items[next].outstanding;
        if(value>left)continue;
        if(suffix[next]<left)return;
        picked.push(items[next]);
        walk(next+1,left-value);
        picked.pop();
        if(found.length>=4||steps>400000)return;
      }
    };
    walk(0,target);
    if(steps>400000)return [];
    return found.map(set=>set.sort((a,b)=>(a.date||'').localeCompare(b.date||'')||a.number.localeCompare(b.number)));
  }

  function approvalIssue(result, chosen, data, accepted) {
    if (ignoredChannel(result.bank)) return 'This payment channel is ignored.';
    if (result.category==='duplicate') return 'Resolve the duplicate bank receipt first.';
    if (!chosen.length) return 'Enter at least one invoice allocation.';
    if (chosen.some(a=>!Number.isSafeInteger(a.cash) || !Number.isSafeInteger(a.deduction) || a.cash < 0 || a.deduction < 0 || !a.cash && !a.deduction)) return 'Each allocation needs a positive cash or credit amount.';
    if (sum(chosen.map(a=>a.cash))!==result.bank.amount) return 'Cash allocations must equal the bank credit.';
    const all = [...accepted.flatMap(record=>record.allocations),...chosen];
    for (const a of chosen) {
      const item = data.invoices.find(row=>invoiceKey(row)===a.key);
      if (!item || !isMYR(item) || item.date && item.date>result.bank.date) return 'A selected document is invalid, non-MYR or dated after the receipt.';
      if (sum(all.filter(b=>b.key===a.key).map(b=>b.cash+b.deduction))>item.outstanding) return `Approvals would exceed outstanding for ${item.number}.`;
      if (!a.deduction) continue;
      const credit = data.credits.find(row=>upper(row.number)===upper(a.credit) && row.code===item.code && isMYR(row) && (!row.invoice || upper(row.invoice)===upper(item.number)));
      if (!credit || sum(all.filter(b=>upper(b.credit)===upper(a.credit) && b.key.split('|')[1]===item.code).map(b=>b.deduction))>credit.available) return 'Credit note is unverified or exceeds its available balance.';
    }
    return '';
  }

  const csv = rows => '\uFEFF' + rows.map(row => row.map(value => {
    let text = String(value ?? '');
    if (typeof value !== 'number' && /^\s*[=+\-@]/.test(text)) text = "'"+text;
    return '"'+text.replaceAll('"','""')+'"';
  }).join(',')).join('\r\n');

  const api = {clean,cents,isoDate,invoiceKey,bankKey,bankDuplicateKey,columns,readDelimited,parseTable,validate,matches,reviewCollection,approvalIssue,csv,hash,sum};
  if (typeof module !== 'undefined') module.exports=api;
  root.TMECore=api;
})(globalThis);
