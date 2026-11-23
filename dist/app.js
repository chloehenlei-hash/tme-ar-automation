(function () {
  'use strict';
  const C=window.TMECore, W=window.TMEWorkbook, I=window.TMEInputs;
  const storageKey='tme-ar-workspace-v1';
  const sheets=['debtors','invoices','credits','bank','advice'];
  const required=sheets.slice(0,3);
  const sourceLabels={debtors:'Debtor List',invoices:'Outstanding Invoice',credits:'Credit Note',bank:'银行流水',advice:'Payment Advice'};
  const statuses={matched:['发票已匹配','good'],suggested:['待确认客户','info'],partial:['部分付款','warn'],multiple:['多张发票','info'],group:['集团付款','info'],deduction:['Credit Note 扣款','warn'],advice:['待付款明细','warn'],ambiguous:['有疑问','warn'],duplicate:['疑似重复','bad'],'invoice-missing':['找不到发票','warn'],'non-ar':['支付平台收款','info'],unmatched:['未匹配','bad'],approved:['财务已确认','good'],excluded:['已排除','']};
  const current=()=>({format:1,debtors:[],invoices:[],credits:[],bank:[],advice:[],reviews:{},batches:[],source:'',uploads:{},checked:false});
  const read=()=>{try{return localStorage.getItem(storageKey);}catch{return null;}};
  let stored = read();
  let state, bootstrap;
  try{bootstrap=JSON.parse(document.getElementById('private-data')?.textContent||'null');state=stored?decode(JSON.parse(stored)):decode(bootstrap||current());}
  catch{state=current();}
  let results=[], accepted=[], resultView='success', active=null, working=[], currentBatch='', persistError='';
  let busy='', progress=0, progressLabel='', completed=Boolean(state.checked), extrasOpen=false;
  const $=selector=>document.querySelector(selector);
  const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const currency=new Intl.NumberFormat('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2});
  const money=amount=>'RM '+currency.format(amount/100);
  const amount=amount=>(amount/100).toFixed(2);
  const displayDate=date=>date ? date.split('-').reverse().join('/') : '—';
  const stamp=()=>new Date().toISOString();
  const prettyStamp=value=>value ? new Intl.DateTimeFormat('en-MY',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kuala_Lumpur'}).format(new Date(value)) : '—';

  function decode(input) {
    if(input?.format!==1 || !sheets.every(kind=>Array.isArray(input[kind]) && input[kind].length<=40000)) throw new Error('This is not a TME workspace backup');
    const next={...current(),...input,reviews:input.reviews??{},batches:input.batches??[],uploads:{...input.uploads}};
    for (const kind of sheets) if (next[kind].length && !next.uploads[kind]) next.uploads[kind]='已载入的资料';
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
      localStorage.setItem(storageKey,snapshot);
      stored=snapshot;
    } catch (error) { throw new Error(error.message?.startsWith('This workspace')?error.message:'Browser storage is unavailable or full. Open the Site in a regular browser window.'); }
    state=next;
    recalculate(computed);
  }

  function recalculate(computed){
    results=state.checked&&ready()?computed??C.matches(state):[];
    accepted=results.filter(item=>state.reviews[item.key]?.status==='approved').map(item=>({key:item.key,...state.reviews[item.key]}));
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
  const sourceFormat={debtors:'.gz,.xlsx,.csv,.tsv',invoices:'.gz,.xlsx,.csv,.tsv',credits:'.xlsx,.csv,.tsv',bank:'.pdf,.xlsx,.csv,.tsv',advice:'.xlsx,.csv,.tsv'};
  const reviewLocked=()=>Object.keys(state.reviews).length>0;

  function fileButton(kind, text, disabled, primary=false){
    return `<label class="file ${disabled?'disabled':''}"><span class="button ${primary?'primary':'secondary'}">${text}</span><input type="file" data-import="${kind}" aria-label="${text} ${sourceLabels[kind]}" accept="${sourceFormat[kind]}" ${disabled?'disabled':''}></label>`;
  }

  function render(){
    if($('#advanced')?.open)extrasOpen=true;
    const count=required.filter(kind=>state.uploads[kind]).length;
    const unlocked=ready();
    const hasArchive=Object.values(state.uploads).some(Boolean)||state.batches.length;
    const newButton=$('#new-batch');
    newButton.hidden=!hasArchive;
    newButton.disabled=Boolean(busy);
    $('#screen').innerHTML=`<section class="panel" aria-labelledby="source-title"><div class="panel-head"><span class="step" aria-hidden="true">1</span><h2 id="source-title">上传账务资料</h2><span class="counter">${count} / 3 已上传</span></div><div class="panel-body">
      <div class="source-line">${required.map(kind=>{
        const loaded=state.uploads[kind];
        return `<div class="source ${loaded?'done':''}"><h3 class="source-name">${sourceLabels[kind]}</h3><div class="source-status ${loaded?'good':''}" ${loaded?`title="${escape(loaded)}"`:''}>${loaded?`✓ 已上传 · ${state[kind].length.toLocaleString('en-MY')} 条`:busy===kind?'读取中…':'等待上传'}</div><div class="actions">${fileButton(kind,loaded?'更换':'上传',Boolean(busy)||Boolean(loaded&&reviewLocked()))}${kind==='credits'&&!loaded?'<button class="quiet" type="button" data-template="credits">下载空表</button>':''}</div></div>`;
      }).join('')}</div><p class="usage-note">没有 Credit Note 时，可上传只有表头的空表。</p></div></section>
      <section class="panel" aria-labelledby="bank-title"><div class="panel-head"><span class="step" aria-hidden="true">2</span><h2 id="bank-title">上传 Bank Statement</h2>${completed?'<span class="counter">✓ 检查完成</span>':''}</div><div class="panel-body">
        ${unlocked?`<div class="bank-actions">${fileButton('bank',state.checked?'重新上传':'上传银行流水',Boolean(busy)||reviewLocked(),true)}${state.bank.length&&!state.checked?`<button class="button secondary" data-run-existing ${busy?'disabled':''}>检查已载入的 ${state.bank.length} 笔流水</button>`:''}<span class="formats">Public Bank PDF、Excel 或 CSV</span></div>`:`<div class="bank-actions">${fileButton('bank','上传银行流水',true,true)}<p class="bank-wait">${count===3?'账务资料需要修正后才能继续。':'请先上传上面的三个文件。'}</p></div>`}
        <div id="progress" class="progress" ${busy==='bank'||completed?'':'hidden'}><div class="progress-label"><span id="progress-label">${escape(progressLabel||'检查完成')}</span><span id="progress-value">${completed&&busy!=='bank'?100:progress}%</span></div><div class="track" role="progressbar" aria-label="检查进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${completed&&busy!=='bank'?100:progress}"><div id="progress-bar" class="bar" style="width:${completed&&busy!=='bank'?100:progress}%"></div></div></div>
      </div></section>
      <div id="results">${completed&&state.checked&&busy!=='bank'?renderResults():''}</div>
      <details id="advanced" class="advanced" ${extrasOpen?'open':''}><summary>备份和财务工具</summary><div class="actions"><a href="https://docs.google.com/spreadsheets/u/0/" target="_blank" rel="noopener">打开 Google Sheets</a><button type="button" id="backup" class="button secondary small">下载备份</button><label class="file"><span class="button secondary small">载入备份</span><input type="file" id="restore" aria-label="载入备份" accept=".json,application/json" ${busy?'disabled':''}></label>${fileButton('advice','上传 Payment Advice',Boolean(busy))}</div>${renderExports()}</details>`;
    if(persistError)notify(persistError,true);
  }

  function success(item){
    const review=state.reviews[item.key];
    if(review)return review.status==='approved';
    return ['matched','multiple','group','deduction'].includes(item.category)&&item.allocations.length>0;
  }

  function explain(item){
    if(state.reviews[item.key]?.status==='excluded')return state.reviews[item.key].reason||'财务已排除这笔收款。';
    if(item.reason==='Payment advice cash does not equal the bank credit.')return '付款明细的现金合计与银行入账不符。';
    if(item.reason==='Payment advice contains an unresolved invoice or debtor.')return '付款明细中的发票号或客户无法确认。';
    if(item.reason==='Advice allocation exceeds an outstanding balance.')return '分配金额超过发票未结清余额。';
    if(item.reason==='An advice document is dated after the receipt.'||item.reason==='A referenced document is dated after the receipt.')return '发票日期晚于银行收款日。';
    if(item.reason==='Payment advice reference is shared by multiple records.')return '同一个付款参考号出现在多笔交易中。';
    if(item.reason==='An invoice reference appears under multiple documents.')return '同一个发票号对应多条记录。';
    return ({suggested:'客户名称和金额相符，但流水备注缺少可确认的发票号。',partial:'找到发票，但收款小于未结清金额。',deduction:'找不到与扣款金额对应的有效 Credit Note。',advice:'识别到付款方，需要 Payment Advice 或发票号码。',ambiguous:'流水里的发票号和未结清金额无法唯一核对。',duplicate:'发现疑似重复入账，请对照银行原件。','invoice-missing':'流水含发票号码，但未在当前 MYR 未结清发票中找到。','non-ar':'流水来自支付平台或电子钱包，需要单独核对。',unmatched:'流水备注里找不到可确认的客户或发票号。'})[item.category]??'请核对发票分配和收款金额。';
  }

  function renderResults(){
    const passed=results.filter(success);
    const failed=results.filter(item=>!success(item));
    const rows=resultView==='success'?passed:failed;
    return `<section class="panel" aria-labelledby="results-title"><div class="panel-head"><h2 id="results-title">检查结果</h2><span class="counter">共 ${results.length} 笔入账</span></div><div class="panel-body">
      <div class="result-controls" role="group" aria-label="筛选检查结果"><button type="button" class="button secondary result-tab" data-result="success" aria-pressed="${resultView==='success'}">✓ 匹配成功 ${passed.length}</button><button type="button" class="button secondary result-tab" data-result="fail" aria-pressed="${resultView==='fail'}">未匹配 ${failed.length}</button></div><p class="result-note">${resultView==='success'?'成功记录可点「核对」后确认。':'每笔记录都列出未能自动匹配的原因。'}</p>
      ${rows.length?`<div class="result-list"><table class="ledger"><thead><tr><th scope="col">日期</th><th scope="col">银行备注</th><th scope="col" class="money">入账金额</th><th scope="col">${resultView==='success'?'匹配的发票':'未匹配原因'}</th><th scope="col">核对</th></tr></thead><tbody>${rows.map(item=>{
        const review=state.reviews[item.key], choices=review?.allocations??item.allocations;
        const details=choices.map(a=>a.key.split('|').filter((_,i)=>i===1||i===3).join(' · ')).join('、');
        return `<tr><td class="date">${displayDate(item.bank.date)}</td><td class="memo">${escape(item.bank.memo)}</td><td class="money">${money(item.bank.amount)}</td><td class="reason">${escape(resultView==='success'?details:explain(item))}${review?`<small>${chip(review.status)}</small>`:''}</td><td><button type="button" class="button secondary small" data-receipt="${item.key}">${review?'查看':'核对'}</button></td></tr>`;
      }).join('')}</tbody></table></div>`:`<div class="empty">${resultView==='success'?'暂时没有自动匹配的收款。':'没有待处理的收款。'}</div>`}</div></section>`;
  }

  function blockers(item,review) {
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
    return `${reviewLocked()?'<div class="actions"><button type="button" class="button secondary small" data-review-csv>下载审核 CSV</button></div>':''}
      ${ready.length?`<form class="export-form" id="export-form"><label class="field">AutoCount PaymentMethod<input name="method" maxlength="20" placeholder="输入 AutoCount 付款方式代码" required></label><button class="button secondary">生成测试 XLS（${ready.length} 笔）</button></form>`:''}
      ${state.batches.length?`<div class="actions"><button class="button secondary small" data-batch-csv>下载测试批次记录</button>${state.batches.map(batch=>`<button class="button secondary small" data-batch="${escape(batch.id)}">重下载 ${escape(batch.id)}</button>`).join('')}</div>`:''}`;
  }

  function openReceipt(key){
    active=results.find(item=>item.key===key);
    if(!active)return;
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
    const disabled=Boolean(currentBatch);
    const status=review?chip(review.status):chip(active.category);
    const reason=review?.reason|| (success(active)?'银行入账与所列发票已匹配。':explain(active));
    $('#receipt-form').innerHTML=`<div class="dialoghead"><h2 id="receipt-title">核对收款</h2><button class="button secondary small" type="button" data-close>关闭</button></div>
      <div class="dialogbody"><div class="summaryline">${status}<strong>${money(active.bank.amount)}</strong><span>${displayDate(active.bank.date)} · ${escape(active.bank.account)}</span></div><p>${escape(active.bank.memo)}</p><p class="muted">${escape(reason)}${currentBatch?' · Test batch '+escape(currentBatch):''}</p>
      <div id="receipt-notice" class="callout warn" role="status" hidden></div><h3>发票分配</h3><datalist id="invoice-options">${[...candidates.keys()].map(label=>`<option value="${escape(label)}"></option>`).join('')}</datalist>
      <div class="allocations">${working.map((line,index)=>{
        const invoice=candidates.get(line.input);
        return `<div class="allocation" data-line="${index}"><label class="field">客户代码 · 类型 · 发票号<input list="invoice-options" name="input" value="${escape(line.input)}" placeholder="输入客户代码或发票号" ${disabled?'disabled':''}>${invoice?`<small>未结清 ${money(invoice.outstanding)}</small>`:''}</label><label class="field">收款 (RM)<input name="cash" inputmode="decimal" value="${escape(line.cash)}" ${disabled?'disabled':''}></label><label class="field">Credit Note 号码<input name="credit" value="${escape(line.credit)}" ${disabled?'disabled':''}></label><label class="field">扣款 (RM)<input name="deduction" inputmode="decimal" value="${escape(line.deduction)}" ${disabled?'disabled':''}></label><button class="button secondary small" type="button" data-remove="${index}" ${disabled?'disabled':''}>移除</button></div>`;
      }).join('')}</div>${disabled?'':`<div><button class="button secondary small" type="button" data-add>添加发票</button></div><label class="field">审核备注<input name="reason" id="review-note" maxlength="240" value="${escape(review?.reason??'')}" placeholder="排除收款时填写原因"></label>`}</div>
      <div class="dialogfoot"><span class="muted">${review?.at?prettyStamp(review.at):'待财务确认'}</span><div class="actions">${disabled?'':`<button type="button" class="button secondary" data-exclude>排除</button>${review?'<button type="button" class="button secondary" data-reopen>撤回确认</button>':''}<button class="button primary" ${active.category==='duplicate'?'disabled':''}>确认匹配</button>`}</div></div>`;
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
    notify(status==='open'?'已撤回确认。':status==='excluded'?'已排除这笔收款。':'已确认匹配。');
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
    const at=stamp(), keys=items.map(item=>item.key), id=`TME-TEST-${at.slice(0,10)}-${state.batches.length+1}`;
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
    if(!ready())throw new Error('请先上传并核对三个账务文件。');
    if(file&&reviewLocked())throw new Error('此批已有审核记录。请选择「开始新一批」后再上传。');
    const wasComplete=completed;
    busy='bank';completed=false;progress=0;progressLabel='准备检查…';
    notify('');render();
    try {
      await pause(80);
      showProgress(12,'读取银行流水…');
      await pause(310);
      const bank=file?await I.readFile('bank',file,p=>showProgress(12+Math.floor(p*38),'读取并核对银行流水…')):state.bank;
      if(!bank.length)throw new Error('文件里没有可检查的 MYR 入账记录。');
      showProgress(57,'检查金额和重复记录…');
      await pause(360);
      const next={...state,bank,checked:true,uploads:{...state.uploads,bank:file?.name??state.uploads.bank??'已载入的银行流水'}};
      showProgress(78,'匹配客户和发票…');
      await pause(400);
      const computed=C.matches(next);
      save(next,computed);
      showProgress(100,'检查完成');
      await pause(420);
      resultView=computed.some(success)?'success':'fail';
      completed=true;
    } catch (error) {
      completed=wasComplete;
      progressLabel=wasComplete?'检查完成':'';
      notify(error.message,true);
    } finally {
      busy='';render();
    }
  }

  async function importSource(input,kind){
    const file=input.files[0];
    if(!file||busy)return;
    if(kind==='bank'){await checkBank(file);return;}
    if(kind!=='advice'&&state.uploads[kind]&&reviewLocked())throw new Error('此批已有审核记录。请选择「开始新一批」后更换资料。');
    busy=kind;notify('');render();
    try {
      const rows=await I.readFile(kind,file);
      if(['debtors','invoices','advice'].includes(kind)&&!rows.length)throw new Error(`${sourceLabels[kind]} 文件没有有效记录。`);
      const next={...state,[kind]:rows,checked:false,uploads:{...state.uploads,[kind]:file.name},source:state.source||'Uploaded sources'};
      const duplicates=C.validate({...next,invoices:kind==='invoices'?rows:[],credits:kind==='credits'?rows:[]}).filter(issue=>issue.startsWith('Duplicate'));
      if(duplicates.length)throw new Error(`发现重复记录。${duplicates.slice(0,4).join('\n')}`);
      const complete=required.every(key=>next.uploads[key]);
      const issues=complete?C.validate(next):[];
      if(issues.length)throw new Error(`账务资料不一致，请核对客户代码和重复记录。\n${issues.slice(0,5).join('\n')}`);
      save(next);completed=false;progressLabel='';
    } finally {
      busy='';render();
    }
  }

  document.addEventListener('click',event=>{
    const button=event.target.closest('button');
    if(!button)return;
    const data=button.dataset;
    const handleReceiptError=error=>{const note=$('#receipt-notice');note.textContent=error.message;note.hidden=false;};
    try{
      if(data.result){resultView=data.result;$('#results').innerHTML=renderResults();$('#results').querySelector(`[data-result="${resultView}"]`).focus();return;}
      if(data.runExisting!==undefined){checkBank().catch(error=>notify(error.message,true));return;}
      if(data.receipt){openReceipt(data.receipt);return;}
      if(data.close!==undefined){$('#receipt-dialog').close();active=null;return;}
      if(data.remove!==undefined || data.add!==undefined){working=readWorking();if(data.add!==undefined)working.push({input:'',cash:'',credit:'',deduction:''});else working.splice(Number(data.remove),1);renderReceipt();return;}
      if(data.exclude!==undefined){receiptDecision('excluded');return;}
      if(data.reopen!==undefined){receiptDecision('open');return;}
      if(button.id==='backup'){download(`TME-workspace-${stamp().slice(0,10)}.json`,JSON.stringify(state),'application/json');return;}
      if(data.newBatch!==undefined){
        if(!window.confirm('开始新一批？当前的资料和审核记录会先下载为备份。'))return;
        download(`TME-workspace-${stamp().slice(0,10)}.json`,JSON.stringify(state),'application/json');
        save({...current(),batches:state.batches});completed=false;progressLabel='';extrasOpen=false;$('#advanced').open=false;notify('');render();return;
      }
      if(data.template){download(`${sourceLabels[data.template]}-headers.csv`,C.csv([C.columns[data.template]]),'text/csv');return;}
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
      if(!input.files[0])return;
      if(input.files[0].size>20_000_000)throw new Error('备份文件过大。');
      if(sheets.some(kind=>state[kind].length))throw new Error('当前已有资料。请先开始新一批，再载入备份。');
      const next=decode(JSON.parse(await input.files[0].text()));
      const issues=C.validate(next);
      if(issues.length)throw new Error(issues.slice(0,5).join('\n'));
      save(next);completed=Boolean(next.checked&&ready());render();notify('已载入备份。');
    }catch(error){notify(error.message,true);}
    finally{input.value='';}
  });
  document.addEventListener('submit',event=>{
    if(!['receipt-form','export-form'].includes(event.target.id))return;
    event.preventDefault();
    try{if(event.target.id==='receipt-form')receiptDecision('approved');else createBatch(event.target);}
    catch(error){if(event.target.id==='receipt-form'){const notice=$('#receipt-notice');notice.hidden=false;notice.textContent=error.message;}else notify(error.message,true);}
  });
  document.addEventListener('toggle',event=>{if(event.target.id==='advanced')extrasOpen=event.target.open;},true);
  window.addEventListener('storage',event=>{if(event.key===storageKey){persistError='同一批资料已在其他标签页更新。请重新载入本页。';notify(persistError,true);}});
  recalculate();
  completed=Boolean(state.checked&&ready());
  if(completed&&!results.some(success))resultView='fail';
  render();
})();
