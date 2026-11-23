(function () {
  'use strict';
  const C=window.TMECore, W=window.TMEWorkbook, I=window.TMEInputs, demo=window.TMEDemo;
  const sheetStorageKey='tme-ar-finance-sheet-url';
  const sheetsLanding='https://docs.google.com/spreadsheets/u/0/';
  let financeSheet='';
  try{financeSheet=normalizeSheetUrl(localStorage.getItem(sheetStorageKey));}catch{}
  let mode=window.location.hash==='#live'?'live':'demo';
  const isDemo=()=>mode==='demo';
  const storageKey=()=>isDemo()?'tme-ar-demo-v1':'tme-ar-workspace-v1';
  const required=['debtors','invoices'];
  const accountingSources=[...required,'credits'];
  const sheets=[...accountingSources,'bank','advice'];
  const sourceLabels={debtors:'Debtor List',invoices:'Outstanding Invoice List',credits:'Credit Note',bank:'Bank Statement',advice:'Payment Advice'};
  const statuses={matched:['Invoice matched','good'],suggested:['Possible matches','info'],partial:['Partial payments','warn'],multiple:['Multiple invoices','info'],group:['Group payment','info'],deduction:['Credit note deduction','warn'],advice:['Payment advice needed','warn'],ambiguous:['Ambiguous match','warn'],duplicate:['Possible duplicates','bad'],'invoice-missing':['Invoices missing from outstanding list','warn'],'invoice-date':['Invoice dated after payment','warn'],'amount-mismatch':['Invoice and payment amounts differ','warn'],'outlet-advice':['Outlet allocation needs payment advice','info'],'advice-reference':['Ambiguous payment advice reference','warn'],'advice-document':['Unverified invoice or debtor on payment advice','warn'],'advice-amount':['Payment advice total differs','warn'],'advice-allocation':['Invalid payment advice allocation','warn'],'credit-note':['Unverified credit note','warn'],'non-ar':['Payment gateway or wallet receipts','info'],unmatched:['Payer or invoice not identified','bad'],approved:['Approved','good'],excluded:['Excluded by finance','']};
  const issueOrder=['suggested','outlet-advice','advice','invoice-missing','amount-mismatch','partial','invoice-date','advice-reference','advice-document','advice-amount','advice-allocation','credit-note','ambiguous','duplicate','non-ar','unmatched','excluded'];
  const openIssues=new Set(['suggested']);
  const current=()=>({format:1,debtors:[],invoices:[],credits:[],bank:[],advice:[],collections:[],reviews:{},batches:[],source:'',uploads:{},checked:false});
  const read=()=>{try{return localStorage.getItem(storageKey());}catch{return null;}};
  let stored=read(), bootstrap=null;
  try{bootstrap=JSON.parse(document.getElementById('private-data')?.textContent||'null');}catch{}
  let state=loadWorkspace();
  let results=[], accepted=[], resultView='success', active=null, working=[], currentBatch='', persistError='';
  let busy='', progress=0, progressLabel='', completed=Boolean(state.checked), extrasOpen=false;
  const $=selector=>document.querySelector(selector);
  const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const currency=new Intl.NumberFormat('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2});
  const countLabel=(count,label)=>`${count.toLocaleString('en-MY')} ${label}${count===1?'':'s'}`;
  const money=amount=>'RM '+currency.format(amount/100);
  const amount=amount=>(amount/100).toFixed(2);
  const displayDate=date=>date ? date.split('-').reverse().join('/') : '—';
  const stamp=()=>new Date().toISOString();
  const prettyStamp=value=>value ? new Intl.DateTimeFormat('en-MY',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kuala_Lumpur'}).format(new Date(value)) : '—';

  function normalizeSheetUrl(input){
    if(!input)return '';
    let url;
    try{url=new URL(input);}catch{return '';}
    if(url.origin!=='https://docs.google.com'||url.username||url.password)return '';
    const sheet=/^\/spreadsheets\/d\/([A-Za-z0-9_-]+)(?:\/(?:edit|view))?\/?$/.exec(url.pathname);
    return sheet?`${url.origin}/spreadsheets/d/${sheet[1]}/edit`:'';
  }

  function configureFinanceSheet(){
    const entered=window.prompt('Enter the private Google Sheets link for this browser.',financeSheet);
    if(entered===null)return;
    const url=normalizeSheetUrl(entered.trim());
    if(entered.trim()&&!url)throw new Error('Enter a valid Google Sheets document link.');
    if(url)localStorage.setItem(sheetStorageKey,url);
    else localStorage.removeItem(sheetStorageKey);
    financeSheet=url;
    render();
    notify(url?'Finance sheet link saved for this browser.':'Finance sheet link cleared.');
  }

  function loadWorkspace(){
    const initial=isDemo()?demo.create():bootstrap||current();
    try{
      const next=decode(stored?JSON.parse(stored):initial);
      if(!isDemo()&&next.source==='Recovered TME documents'&&initial.collections?.length){
        const present=new Set(next.collections.map(doc=>doc.id));
        next.collections=[...next.collections,...initial.collections.filter(doc=>!present.has(doc.id))];
      }
      return next;
    }
    catch{return decode(initial);}
  }

  function decode(input) {
    if(input?.format!==1 || !sheets.every(kind=>Array.isArray(input[kind]) && input[kind].length<=40000)) throw new Error('This is not a TME workspace backup');
    const next={...current(),...input,reviews:input.reviews??{},batches:input.batches??[],uploads:{...input.uploads}};
    if(!Array.isArray(next.collections)||next.collections.some(doc=>!Array.isArray(doc.lines)))throw new Error('Invalid Collection Advice data.');
    for (const kind of sheets) if (next[kind].length && !next.uploads[kind]) next.uploads[kind]='Previously loaded data';
    if (next.source!=='Recovered TME documents'||next.bankNameCorrected) return next;
    next.bankNameCorrected=true;
    const keys=new Map();
    next.bank=next.bank.map(row=>{
      if(row.account!=='CIMB')return row;
      const fixed={...row,account:'PUBLIC BANK'};
      keys.set(C.bankKey(row),C.bankKey(fixed));
      return fixed;
    });
    next.reviews=Object.fromEntries(Object.entries(next.reviews).map(([key,review])=>[keys.get(key)??key,review]));
    next.batches=next.batches.map(batch=>({...batch,keys:batch.keys.map(key=>keys.get(key)??key)}));
    return next;
  }

  function save(next, computed) {
    try {
      if(read()!==stored) throw new Error('This workspace changed in another tab. Reload before saving.');
      const snapshot=JSON.stringify(next);
      localStorage.setItem(storageKey(),snapshot);
      stored=snapshot;
    } catch (error) { throw new Error(error.message?.startsWith('This workspace')?error.message:'Browser storage is unavailable or full. Open the Site in a regular browser window.'); }
    state=next;
    recalculate(computed);
  }

  function recalculate(computed){
    results=state.checked&&ready()?computed??C.matches(state):[];
    accepted=results.filter(item=>item.category!=='ignored'&&state.reviews[item.key]?.status==='approved').map(item=>({key:item.key,...state.reviews[item.key]}));
  }

  function notify(text,error=false){
    const el=$('#notice');el.hidden=!text;el.className=error?'error':'';el.textContent=text;
  }

  function chip(status){const [label,tone]=statuses[status]??[status,''];return `<span class="chip ${tone}">${escape(label)}</span>`;}

  function download(name,content,type) {
    const href=URL.createObjectURL(new Blob([content],{type}));
    const link=document.createElement('a');link.href=href;link.download=name;
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(href),1200);
  }

  const ready=()=>required.every(kind=>state.uploads[kind])&&state.debtors.length>0&&state.invoices.length>0&&!C.validate(state).length;
  const sourceFormat={debtors:'.gz,.xlsx,.csv,.tsv',invoices:'.gz,.xlsx,.csv,.tsv',credits:'.xlsx,.csv,.tsv',bank:'.pdf,.xlsx,.csv,.tsv',advice:'.pdf,.xlsx,.csv,.tsv'};
  const reviewLocked=()=>Object.keys(state.reviews).length>0;

  function fileButton(kind, text, disabled, primary=false){
    const label=text==='Upload'||text==='Replace'?`${text} ${sourceLabels[kind]}`:text;
    return `<label class="file ${disabled?'disabled':''}"><span class="button ${primary?'primary':'secondary'}">${text}</span><input type="file" data-import="${kind}" aria-label="${label}" accept="${sourceFormat[kind]}" ${disabled?'disabled':''}></label>`;
  }

  function render(){
    if($('#advanced')?.open)extrasOpen=true;
    const count=required.filter(kind=>state.uploads[kind]).length;
    const unlocked=ready();
    const hasArchive=Object.values(state.uploads).some(Boolean)||state.batches.length;
    const newButton=$('#new-batch');
    newButton.hidden=!hasArchive;
    newButton.disabled=Boolean(busy);
    newButton.textContent=isDemo()?'Reset Demo':'Start New Batch';
    const modeButton=$('[data-mode]');
    modeButton.textContent=isDemo()?'Open Live Batch':'Back to Demo';
    modeButton.disabled=Boolean(busy);
    $('#screen').innerHTML=`${isDemo()?'<div class="demo-banner"><strong>Demo mode</strong><span>Sample data is loaded. Explore the checks, reviews and export.</span></div>':''}
      <section class="panel" aria-labelledby="source-title"><div class="panel-head"><span class="step" aria-hidden="true">1</span><h2 id="source-title">${isDemo()?'Accounting files':'Upload accounting files'}</h2><span class="counter">${isDemo()?'Sample files loaded':`${count} of ${required.length} required files uploaded`}</span></div><div class="panel-body">
      <div class="source-line">${accountingSources.map(kind=>{
        const loaded=state.uploads[kind];
        const optional=kind==='credits';
        return `<div class="source ${loaded?'done':''}"><h3 class="source-name">${sourceLabels[kind]}${optional?' (optional)':''}</h3><div class="source-status ${loaded?'good':''}" ${loaded?`title="${escape(loaded)}"`:''}>${loaded?`✓ ${isDemo()?'Loaded':'Uploaded'} · ${countLabel(state[kind].length,'record')}`:busy===kind?'Reading file…':optional?'Optional':'Awaiting upload'}</div>${isDemo()?'':`<div class="actions">${fileButton(kind,loaded?'Replace':'Upload',Boolean(busy)||Boolean(loaded&&reviewLocked()))}</div>`}</div>`;
      }).join('')}</div></div></section>
      <section class="panel" aria-labelledby="bank-title"><div class="panel-head"><span class="step" aria-hidden="true">2</span><h2 id="bank-title">${isDemo()?'Bank statement':'Upload bank statement'}</h2>${completed?'<span class="counter">✓ Check complete</span>':''}</div><div class="panel-body">
        ${isDemo()?`<div class="bank-actions"><button type="button" class="button primary" data-run-existing ${busy?'disabled':''}>Run Sample Check</button><span class="formats">Sample bank statement · ${countLabel(state.bank.length,'receipt')}</span></div>`:unlocked?`<div class="bank-actions">${fileButton('bank',state.checked?'Replace Statement':'Upload Statement',Boolean(busy)||reviewLocked(),true)}${state.bank.length&&!state.checked?`<button class="button secondary" data-run-existing ${busy?'disabled':''}>Check ${state.bank.length} Loaded Receipts</button>`:''}<span class="formats">Public Bank PDF, Excel or CSV</span></div>`:`<div class="bank-actions">${fileButton('bank','Upload Statement',true,true)}<p class="bank-wait">${count===required.length?'Correct the accounting files to continue.':'Upload the Debtor List and Outstanding Invoice List first.'}</p></div>`}
        ${!isDemo()&&unlocked?`<div class="bank-advice actions">${fileButton('advice','Upload Payment Advice',Boolean(busy))}<span class="muted">${state.collections.length?`✓ ${countLabel(state.collections.length,'Collection Advice PDF')} loaded`:state.advice.length?`✓ ${countLabel(state.advice.length,'payment advice line')} loaded`:'Collection Advice PDF, Excel or CSV'}</span><button type="button" class="text-button" data-advice-template>CSV template</button></div>`:''}
        <div id="progress" class="progress" ${busy==='bank'||completed?'':'hidden'}><div class="progress-label"><span id="progress-label">${escape(progressLabel||'Check complete')}</span><span id="progress-value">${completed&&busy!=='bank'?100:progress}%</span></div><div class="track" role="progressbar" aria-label="Reconciliation progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${completed&&busy!=='bank'?100:progress}"><div id="progress-bar" class="bar" style="width:${completed&&busy!=='bank'?100:progress}%"></div></div></div>
      </div></section>
      ${renderCollections()}
      <div id="results">${completed&&state.checked&&busy!=='bank'?renderResults():''}</div>
      ${isDemo()?`<section class="panel" aria-labelledby="demo-export-title"><div class="panel-head"><h2 id="demo-export-title">AutoCount test export</h2></div><div class="panel-body"><p class="muted">One sample receipt is pre-approved so you can try exporting.</p>${renderExports()}</div></section>`:`<details id="advanced" class="advanced" ${extrasOpen?'open':''}><summary>Backups and finance tools</summary><div class="actions"><a href="${escape(financeSheet||sheetsLanding)}" target="_blank" rel="noopener noreferrer">${financeSheet?'Open Finance Sheet':'Open Google Sheets'}</a><button type="button" class="text-button" data-sheet-link>Set Finance Sheet Link</button><button type="button" id="backup" class="button secondary small">Download Backup</button><label class="file"><span class="button secondary small">Restore Backup</span><input type="file" id="restore" aria-label="Restore backup" accept=".json,application/json" ${busy?'disabled':''}></label></div>${renderExports()}</details>`}`;
    if(persistError)notify(persistError,true);
  }

  function success(item){
    if(item.category==='ignored')return false;
    const review=state.reviews[item.key];
    if(review)return review.status==='approved';
    return ['matched','multiple','group','deduction'].includes(item.category)&&item.allocations.length>0;
  }

  function explain(item){
    const review=state.reviews[item.key];
    return review?.status==='excluded' ? review.reason||'Finance excluded this receipt.' : item.reason;
  }

  function renderCollections(){
    if(!state.collections.length)return '';
    const debtors=new Map(state.debtors.map(item=>[item.code,item.name]));
    return `<section class="panel" aria-labelledby="advice-title"><div class="panel-head"><h2 id="advice-title">Collection Advice Check</h2></div><div class="panel-body issue-groups">${state.collections.map((report,index)=>{
      const check=C.reviewCollection(report,state);
      const verified=check.lines.filter(line=>!line.reason).length;
      return `<details class="issue-group collection" ${index===0?'open':''}><summary><span>${escape(report.name??'Collection Advice PDF')}</span><span class="chip ${check.bank?'good':'warn'}">${check.bank?'Reconciled':'Needs review'}</span></summary><div class="collection-body">
        <p class="muted">${escape([report.company,displayDate(report.date),report.customer?`Sold to ${report.customer}`:''].filter(Boolean).join(' · '))}</p>
        <div class="collection-flow"><div><small>1. Advice total</small><strong>${money(report.total)}</strong></div><div><small>2. Invoice and outlet check</small><strong>${verified} of ${check.lines.length} verified</strong></div><div><small>3. Bank receipt</small><strong>${check.bank?money(check.bank.amount):'Pending'}</strong></div></div>
        <p class="result-note">${check.bank?`Bank difference ${money(check.bank.amount-report.total)} · ${displayDate(check.bank.date)} · ${escape(check.bank.memo)}`:escape(check.reason)}</p>
        <div class="result-list"><table class="ledger"><thead><tr><th scope="col">Advice Doc. No.</th><th scope="col">Reference</th><th scope="col">Outstanding Invoice and Outlet</th><th scope="col" class="money">Advice Amount</th><th scope="col">Invoice Check</th></tr></thead><tbody>${check.lines.map(line=>{
          const invoice=line.invoice;
          return `<tr><td>${escape(line.number)}</td><td>${escape(line.reference||'—')}</td><td>${invoice?`<strong>${escape(invoice.number)}</strong><small>${escape([invoice.code,debtors.get(invoice.code)].filter(Boolean).join(' · '))}</small>`:'—'}</td><td class="money">${money(line.cash)}</td><td>${line.reason?escape(line.reason):'<span class="chip good">Verified</span>'}</td></tr>`;
        }).join('')}</tbody></table></div></div></details>`;
    }).join('')}</div></section>`;
  }

  function renderResults(){
    const passed=results.filter(success);
    const ignored=results.filter(item=>item.category==='ignored');
    const failed=results.filter(item=>item.category!=='ignored'&&!success(item));
    const review=failed.filter(item=>item.category==='suggested'&&!state.reviews[item.key]).length;
    const debtors=new Map(state.debtors.map(item=>[item.code,item.name]));
    const showingMatches=resultView==='success';
    const showingIgnored=resultView==='ignored';
    const list=showingMatches?(passed.length?renderResultTable(passed,debtors,true):'<div class="empty">No receipts were matched automatically.</div>'):
      showingIgnored?(ignored.length?renderResultTable(ignored,debtors,false,true):'<div class="empty">No ignored receipts.</div>'):renderIssueGroups(failed,debtors);
    return `<section class="panel" aria-labelledby="results-title"><div class="panel-head"><h2 id="results-title">Reconciliation results</h2><span class="counter">${countLabel(results.length,'receipt')}</span></div><div class="panel-body">
      <div class="result-controls" role="group" aria-label="Filter reconciliation results"><button type="button" class="button secondary result-tab" data-result="success" aria-pressed="${showingMatches}">✓ Matched (${passed.length})</button><button type="button" class="button secondary result-tab" data-result="fail" aria-pressed="${resultView==='fail'}">Unmatched (${failed.length})</button><button type="button" class="button secondary result-tab" data-result="ignored" aria-pressed="${showingIgnored}">Ignored (${ignored.length})</button></div><p class="result-note">${showingMatches?'Select Review to confirm a match.':showingIgnored?'GrabMart and Touch ’n Go payouts are skipped.':review?`${review} possible ${review===1?'match needs':'matches need'} confirmation. Expand an issue to see its receipts.`:'Expand an issue to see its receipts.'}</p>
      ${list}</div></section>`;
  }

  function renderIssueGroups(receipts,debtors){
    if(!receipts.length)return '<div class="empty">No unmatched receipts.</div>';
    const groups=new Map();
    for(const item of receipts){
      const category=state.reviews[item.key]?.status==='excluded'?'excluded':item.category;
      if(!groups.has(category))groups.set(category,[]);
      groups.get(category).push(item);
    }
    return `<div class="issue-groups">${[...new Set([...issueOrder,...groups.keys()])].filter(category=>groups.has(category)).map(category=>{
      const rows=groups.get(category);
      return `<details class="issue-group" data-issue="${category}" ${openIssues.has(category)?'open':''}><summary><span>${escape(statuses[category]?.[0]??'Other issues')}</span><span class="issue-count">${rows.length}</span></summary>${renderResultTable(rows,debtors,false)}</details>`;
    }).join('')}</div>`;
  }

  function renderResultTable(rows,debtors,showingMatches,ignored=false){
    return `<div class="result-list"><table class="ledger"><thead><tr><th scope="col">Date</th><th scope="col">Bank Description</th><th scope="col" class="money">Amount Received</th><th scope="col">${showingMatches?'Invoices and Outlets':ignored?'Reason Ignored':'Reason Unmatched'}</th>${ignored?'':'<th scope="col">Review</th>'}</tr></thead><tbody>${rows.map(item=>{
      const review=state.reviews[item.key], choices=review?.allocations??item.allocations;
      const lines=choices.map(a=>{
        const [,code,,number]=a.key.split('|');
        return `<div class="matched-line"><strong>${escape(number)}</strong><small>${escape([code,debtors.get(code),choices.length>1?money(a.cash):''].filter(Boolean).join(' · '))}</small></div>`;
      }).join('');
      return `<tr><td class="date">${displayDate(item.bank.date)}</td><td class="memo">${escape(item.bank.memo)}</td><td class="money">${money(item.bank.amount)}</td><td class="reason">${showingMatches?lines:`${escape(ignored?item.reason:explain(item))}${lines&&!ignored?`<small>Suggested invoices</small>${lines}`:''}`}${review&&!ignored?`<small>${chip(review.status)}</small>`:''}</td>${ignored?'':`<td><button type="button" class="button secondary small" data-receipt="${item.key}">${review?'View':'Review'}</button></td>`}</tr>`;
    }).join('')}</tbody></table></div>`;
  }

  function blockers(item,review) {
    if(item.category==='ignored')return 'This payment channel is ignored.';
    if(!review || review.status!=='approved')return 'Review is required.';
    if(state.batches.some(batch=>batch.keys.includes(item.key)))return 'This receipt belongs to an existing test batch.';
    if(new Set(review.allocations.map(a=>a.key.split('|')[1])).size!==1)return 'Multiple DebtorCodes require the confirmed accounting treatment.';
    if(review.allocations.some(a=>a.deduction>0))return 'Credit-note handling requires an AutoCount test.';
    if(review.allocations.some(a=>a.key.split('|')[1].length>12 || a.key.split('|')[3].length>20))return 'Debtor code or document number exceeds the template length.';
    return C.approvalIssue(item,review.allocations,state,accepted.filter(a=>a.key!==item.key));
  }

  function exportable(){return results.filter(item=>!blockers(item,state.reviews[item.key]));}

  function renderExports(){
    const ready=exportable();
    return `${reviewLocked()?'<div class="actions"><button type="button" class="button secondary small" data-review-csv>Download Review CSV</button></div>':''}
      ${ready.length?`<form class="export-form" id="export-form"><label class="field">AutoCount Payment Method<input name="method" maxlength="20" placeholder="Enter the AutoCount payment method code" ${isDemo()?'value="BANK"':''} required></label><button class="button secondary">Generate Test XLS (${ready.length})</button></form>`:''}
      ${state.batches.length?`<div class="actions"><button class="button secondary small" data-batch-csv>Download Test Batch Log</button>${state.batches.map(batch=>`<button class="button secondary small" data-batch="${escape(batch.id)}">Download ${escape(batch.id)} Again</button>`).join('')}</div>`:''}`;
  }

  function openReceipt(key){
    active=results.find(item=>item.key===key);
    if(!active||active.category==='ignored'){active=null;return;}
    const recorded=state.reviews[key];
    currentBatch=state.batches.find(batch=>batch.keys.includes(key))?.id??'';
    working=(recorded?.allocations??active.allocations).map(a=>({
      input:a.key.split('|').slice(1).join(' · '), cash:amount(a.cash), credit:a.credit??'', deduction:a.deduction?amount(a.deduction):''
    }));
    if(!working.length)working=[{input:'',cash:amount(active.bank.amount),credit:'',deduction:''}];
    renderReceipt();
    $('#receipt-dialog').showModal();
  }

  function choicesForReceipt(){
    const label=item=>[item.code,item.kind,item.number.toUpperCase()].join(' · ');
    return new Map(state.invoices.filter(row=>row.currency==='MYR' && row.outstanding>0).map(item=>[label(item),item]));
  }

  function renderReceipt(){
    const review=state.reviews[active.key];
    const candidates=choicesForReceipt();
    const debtors=new Map(state.debtors.map(item=>[item.code,item.name]));
    const disabled=Boolean(currentBatch);
    const status=review?chip(review.status):chip(active.category);
    const reason=review?.reason||explain(active);
    $('#receipt-form').innerHTML=`<div class="dialoghead"><h2 id="receipt-title">Review receipt</h2><button class="button secondary small" type="button" data-close>Close</button></div>
      <div class="dialogbody"><div class="summaryline">${status}<strong>${money(active.bank.amount)}</strong><span>${displayDate(active.bank.date)} · ${escape(active.bank.account)}</span></div><p>${escape(active.bank.memo)}</p><p class="muted">${escape(reason)}${currentBatch?' · Test batch '+escape(currentBatch):''}</p>
      <div id="receipt-notice" class="callout warn" role="status" hidden></div><h3>Invoice allocations</h3><datalist id="invoice-options">${[...candidates].map(([label,item])=>`<option value="${escape(label)}" label="${escape(debtors.get(item.code)??item.code)}"></option>`).join('')}</datalist>
      <div class="allocations">${working.map((line,index)=>{
        const invoice=candidates.get(line.input);
        return `<div class="allocation" data-line="${index}"><label class="field">Debtor Code · Type · Invoice No.<input list="invoice-options" name="input" value="${escape(line.input)}" placeholder="Enter debtor code or invoice number" ${disabled?'disabled':''}>${invoice?`<small>${escape(debtors.get(invoice.code)??invoice.code)} · Outstanding ${money(invoice.outstanding)}</small>`:''}</label><label class="field">Cash (RM)<input name="cash" inputmode="decimal" value="${escape(line.cash)}" ${disabled?'disabled':''}></label><label class="field">Credit Note No.<input name="credit" value="${escape(line.credit)}" ${disabled?'disabled':''}></label><label class="field">Deduction (RM)<input name="deduction" inputmode="decimal" value="${escape(line.deduction)}" ${disabled?'disabled':''}></label><button class="button secondary small" type="button" data-remove="${index}" ${disabled?'disabled':''}>Remove</button></div>`;
      }).join('')}</div>${disabled?'':`<div><button class="button secondary small" type="button" data-add>Add Invoice</button></div><label class="field">Review Note<input name="reason" id="review-note" maxlength="240" value="${escape(review?.reason??'')}" placeholder="Required when excluding a receipt"></label>`}</div>
      <div class="dialogfoot"><span class="muted">${review?.at?prettyStamp(review.at):'Awaiting finance review'}</span><div class="actions">${disabled?'':`<button type="button" class="button secondary" data-exclude>Exclude</button>${review?'<button type="button" class="button secondary" data-reopen>Reopen</button>':''}<button class="button primary" ${active.category==='duplicate'?'disabled':''}>Confirm Match</button>`}</div></div>`;
  }

  function readWorking(){
    return [...document.querySelectorAll('.allocation')].map(el=>Object.fromEntries(['input','cash','credit','deduction'].map(name=>[name,el.querySelector(`[name="${name}"]`).value.trim()])));
  }

  function receiptDecision(status){
    if(!active||currentBatch)return;
    const reviews={...state.reviews};
    if(status==='open')delete reviews[active.key];
    else {
      const reason=$('#review-note')?.value.trim()??'';
      let allocations=[];
      if(status==='excluded'&&!reason)throw new Error('Add a review note before excluding this receipt.');
      if(status==='approved') {
        const invoices=choicesForReceipt();
        allocations=readWorking().map(line=>{
          const invoice=invoices.get(line.input);
          if(!invoice)throw new Error('Select an invoice from the list for every allocation.');
          return {key:C.invoiceKey(invoice),cash:line.cash?C.cents(line.cash):0,credit:line.credit,deduction:line.deduction?C.cents(line.deduction):0};
        });
        const error=C.approvalIssue(active,allocations,state,accepted.filter(a=>a.key!==active.key));
        if(error)throw new Error(error);
      }
      reviews[active.key]={status,allocations,reason,at:stamp()};
    }
    save({...state,reviews});
    $('#receipt-dialog').close();
    active=null;
    render();
    notify(status==='open'?'Receipt reopened.':status==='excluded'?'Receipt excluded.':'Match confirmed.');
  }

  function buildPaymentRows(items,method){
    return items.flatMap(item=>{
      const approvals=state.reviews[item.key].allocations;
      const grouped=new Map();
      for(const a of approvals)grouped.set(a.key,(grouped.get(a.key)??0)+a.cash);
      return [...grouped.entries()].map(([key,cash],index)=>{
        const doc=state.invoices.find(invoice=>C.invoiceKey(invoice)===key);
        const row=Array(23).fill('');
        if(index===0){row[1]='<<New>>';row[2]=item.bank.date;row[3]=doc.code;row[4]=`AR payment ${item.key}`.slice(0,40);row[7]='MYR';row[8]=1;row[9]=1;row[11]=method;row[13]=item.bank.amount/100;row[14]=0;row[15]=1;}
        row[20]=doc.kind==='DN'?'RD':'RI';row[21]=doc.number;row[22]=cash/100;
        return row;
      });
    });
  }

  function createBatch(form){
    const method=form.elements.method.value.trim();
    if(!method || method.length>20 || /[\u0000-\u001f]/.test(method))throw new Error('Enter a valid AutoCount PaymentMethod code.');
    const items=exportable();
    if(!items.length)throw new Error('No eligible approved receipts.');
    const at=stamp(), keys=items.map(item=>item.key), id=`${isDemo()?'TME-DEMO':'TME-TEST'}-${at.slice(0,10)}-${state.batches.length+1}`;
    const rows=buildPaymentRows(items,method);
    const file=W.makeXls(rows);
    save({...state,batches:[{id,at,keys,total:C.sum(items.map(item=>item.bank.amount)),rows},...state.batches]});
    download(`${id}.xls`,file,'application/vnd.ms-excel');
    render();
    notify('Test workbook created and stored in batch history.');
  }

  function reviewCsv(){
    const headings=['TransactionId','Date','BankReference','DebtorCode','DocumentNo','CashApplied','CreditNote','Status','ReviewedAt','Reason','CreditDeduction'];
    const data=results.flatMap(item=>{
      if(item.category==='ignored')return [];
      const review=state.reviews[item.key];
      if(!review)return [];
      const lines=review.allocations.length?review.allocations:[{}];
      return lines.map(line=>[item.key,item.bank.date,item.bank.reference??'',line.key?.split('|')[1],line.key?.split('|')[3],line.cash!==undefined?line.cash/100:'',line.credit,review.status,review.at,review.reason,line.deduction!==undefined?line.deduction/100:'']);
    });
    if(!data.length)throw new Error('Review a receipt before exporting a review record.');
    download('TME-Matching-Review.csv',C.csv([headings,...data]),'text/csv');
  }

  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

  function showProgress(percent,label){
    progress=percent;
    progressLabel=label;
    $('#progress-label').textContent=label;
    $('#progress-value').textContent=`${percent}%`;
    $('#progress-bar').style.width=`${percent}%`;
    $('#progress [role=progressbar]').setAttribute('aria-valuenow',String(percent));
  }

  async function checkBank(file){
    if(busy)return;
    if(!ready())throw new Error('Upload valid Debtor List and Outstanding Invoice List files first.');
    if(file&&reviewLocked())throw new Error('This batch has reviewed receipts. Start a new batch to upload another statement.');
    const wasComplete=completed;
    busy='bank';completed=false;progress=0;progressLabel='Preparing check…';
    notify('');render();
    try {
      await pause(80);
      showProgress(12,'Reading the bank statement…');
      await pause(310);
      const bank=file?await I.readFile('bank',file,p=>showProgress(12+Math.floor(p*38),'Reading and reconciling the bank statement…')):state.bank;
      if(!bank.length)throw new Error('No MYR bank credits were found in the file.');
      showProgress(57,'Checking invoices and outlet references…');
      await pause(360);
      const next={...state,bank,checked:true,uploads:{...state.uploads,bank:file?.name??state.uploads.bank??'Previously loaded bank statement'}};
      showProgress(78,'Matching bank receipts and checking totals…');
      await pause(400);
      const computed=C.matches(next);
      save(next,computed);
      showProgress(100,'Check complete');
      await pause(420);
      resultView=computed.some(success)?'success':'fail';
      completed=true;
    } catch (error) {
      completed=wasComplete;
      progressLabel=wasComplete?'Check complete':'';
      notify(error.message,true);
    } finally {
      busy='';render();
    }
  }

  async function importSource(input,kind){
    const file=input.files[0];
    if(!file||busy||isDemo())return;
    if(kind==='bank'){await checkBank(file);return;}
    if(kind!=='advice'&&state.uploads[kind]&&reviewLocked())throw new Error('This batch has reviewed receipts. Start a new batch to replace the accounting files.');
    busy=kind;notify('');render();
    let recheck=false;
    try {
      const rows=await I.readFile(kind,file);
      if(['debtors','invoices','advice'].includes(kind)&&Array.isArray(rows)&&!rows.length)throw new Error(`The ${sourceLabels[kind]} file has no valid records.`);
      const next={...state,checked:false,uploads:{...state.uploads,[kind]:file.name},source:state.source||'Uploaded sources'};
      if(kind==='advice'&&!Array.isArray(rows)){
        next.collections=[...state.collections.filter(doc=>doc.id!==rows.id),{...rows,name:file.name}];
      }else if(kind==='advice'){
        const references=new Set(rows.map(row=>row.reference.toUpperCase()));
        next.advice=[...state.advice.filter(row=>!references.has(row.reference.toUpperCase())),...rows];
      }else{
        next[kind]=rows;
      }
      const duplicates=C.validate({...next,invoices:kind==='invoices'?rows:[],credits:kind==='credits'?rows:[]}).filter(issue=>issue.startsWith('Duplicate'));
      if(duplicates.length)throw new Error(`Duplicate records found.\n${duplicates.slice(0,4).join('\n')}`);
      const complete=required.every(key=>next.uploads[key]);
      const issues=complete?C.validate(next):[];
      if(issues.length)throw new Error(`Check the debtor codes and duplicate records in the accounting files.\n${issues.slice(0,5).join('\n')}`);
      save(next);completed=false;progressLabel='';
      recheck=kind==='advice'&&state.bank.length>0&&ready();
    } finally {
      busy='';render();
    }
    if(recheck)await checkBank();
  }

  function showWorkspace(nextMode){
    if(busy)return;
    mode=nextMode;
    try{window.history.replaceState(null,'',isDemo()?'#demo':'#live');}catch{}
    stored=read();
    state=loadWorkspace();
    active=null;
    resultView='success';
    progressLabel='';
    persistError='';
    if($('#advanced'))$('#advanced').open=false;
    extrasOpen=false;
    recalculate();
    completed=Boolean(state.checked&&ready());
    if(completed&&!results.some(success))resultView='fail';
    notify('');render();
  }

  document.addEventListener('click',event=>{
    const button=event.target.closest('button');
    if(!button)return;
    const data=button.dataset;
    const handleReceiptError=error=>{const note=$('#receipt-notice');note.textContent=error.message;note.hidden=false;};
    try{
      if(data.mode!==undefined){showWorkspace(isDemo()?'live':'demo');return;}
      if(data.sheetLink!==undefined&&!isDemo()){configureFinanceSheet();return;}
      if(data.result){resultView=data.result;$('#results').innerHTML=renderResults();$('#results').querySelector(`[data-result="${resultView}"]`).focus();return;}
      if(data.runExisting!==undefined){checkBank().catch(error=>notify(error.message,true));return;}
      if(data.adviceTemplate!==undefined){download('TME-Payment-Advice-Template.csv',C.csv([C.columns.advice]),'text/csv');return;}
      if(data.receipt){openReceipt(data.receipt);return;}
      if(data.close!==undefined){$('#receipt-dialog').close();active=null;return;}
      if(data.remove!==undefined || data.add!==undefined){working=readWorking();if(data.add!==undefined)working.push({input:'',cash:'',credit:'',deduction:''});else working.splice(Number(data.remove),1);renderReceipt();return;}
      if(data.exclude!==undefined){receiptDecision('excluded');return;}
      if(data.reopen!==undefined){receiptDecision('open');return;}
      if(button.id==='backup'){download(`TME-workspace-${stamp().slice(0,10)}.json`,JSON.stringify(state),'application/json');return;}
      if(data.newBatch!==undefined){
        if(isDemo()){
          save(demo.create());completed=true;progressLabel='';resultView='success';notify('');render();return;
        }
        if(!window.confirm('Start a new batch? The current files and reviews will download as a backup.'))return;
        download(`TME-workspace-${stamp().slice(0,10)}.json`,JSON.stringify(state),'application/json');
        save({...current(),batches:state.batches});completed=false;progressLabel='';extrasOpen=false;$('#advanced').open=false;notify('');render();return;
      }
      if(data.reviewCsv!==undefined){reviewCsv();return;}
      if(data.batchCsv!==undefined){download('TME-Export-Log.csv',C.csv([['BatchId','CreatedAt','TransactionCount','Amount','Status','ImportedAt'],...state.batches.map(batch=>[batch.id,batch.at,batch.keys.length,batch.total/100,'Test',''])]),'text/csv');return;}
      if(data.batch){const batch=state.batches.find(item=>item.id===data.batch);download(`${batch.id}.xls`,W.makeXls(batch.rows),'application/vnd.ms-excel');}
    }catch(error){if(active&&$('#receipt-dialog').open)handleReceiptError(error);else notify(error.message,true);}
  });

  document.addEventListener('change',async event=>{
    const input=event.target;
    if(!input.dataset.import&&input.id!=='restore')return;
    try {
      if(input.dataset.import){await importSource(input,input.dataset.import);return;}
      if(!input.files[0]||isDemo())return;
      if(input.files[0].size>20_000_000)throw new Error('The backup file is too large.');
      if(sheets.some(kind=>state[kind].length))throw new Error('This batch already has data. Start a new batch before restoring a backup.');
      const next=decode(JSON.parse(await input.files[0].text()));
      const issues=C.validate(next);
      if(issues.length)throw new Error(issues.slice(0,5).join('\n'));
      save(next);completed=Boolean(next.checked&&ready());render();notify('Backup restored.');
    }catch(error){notify(error.message,true);}
    finally{input.value='';}
  });
  document.addEventListener('submit',event=>{
    if(!['receipt-form','export-form'].includes(event.target.id))return;
    event.preventDefault();
    try{if(event.target.id==='receipt-form')receiptDecision('approved');else createBatch(event.target);}
    catch(error){if(event.target.id==='receipt-form'){const notice=$('#receipt-notice');notice.hidden=false;notice.textContent=error.message;}else notify(error.message,true);}
  });
  document.addEventListener('toggle',event=>{
    const detail=event.target;
    if(!detail.isConnected)return;
    if(detail.id==='advanced')extrasOpen=detail.open;
    if(detail.dataset.issue){if(detail.open)openIssues.add(detail.dataset.issue);else openIssues.delete(detail.dataset.issue);}
  },true);
  window.addEventListener('storage',event=>{if(event.key===storageKey()){persistError='This batch changed in another tab. Reload this page.';notify(persistError,true);}});
  recalculate();
  completed=Boolean(state.checked&&ready());
  if(completed&&!results.some(success))resultView='fail';
  render();
})();
