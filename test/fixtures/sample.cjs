(function (root) {
  'use strict';
  const C=root.TMECore;

  function create(){
    const debtors=[
      {code:'DEMO-01',name:'Example Retail · Central Outlet'},
      {code:'DEMO-02',name:'Example Retail · North Outlet'},
      {code:'DEMO-03',name:'Example Retail · South Outlet'},
      {code:'DEMO-04',name:'Example Bistro'},
      {code:'DEMO-05',name:'Example Catering'}
    ];
    const invoice=(suffix,code,amount,reference='')=>({number:`TME-26-${suffix}`,code,kind:'IN',currency:'MYR',date:'2026-11-02',outstanding:amount,reference});
    const invoices=[
      invoice('700001','DEMO-01',125000,'CENTRAL-PO01'),invoice('700002','DEMO-02',76000,'NORTH-PO02'),
      invoice('700003','DEMO-03',48000,'SOUTH-PO03'),invoice('700004','DEMO-04',92500),
      invoice('700005','DEMO-04',120000),invoice('700006','DEMO-05',65000),invoice('700007','DEMO-04',85000),invoice('700008','DEMO-05',45000)
    ];
    const receipt=(memo,amount,ref='')=>({date:'2026-11-20',account:'Sample Bank',memo,amount,reference:ref});
    const approved=receipt('TRANSFER FROM EXAMPLE BISTRO TME-26-700004',92500);
    const duplicate=receipt('TRANSFER FROM EXAMPLE BISTRO TME-26-700007',85000,'DUPLICATE-DEMO');
    const bank=[receipt('DUITNOW EXAMPLE RETAIL GROUP',249000),approved,
      receipt('EXAMPLE BISTRO TME-26-700005',60000),receipt('EXAMPLE CATERING',65000),
      receipt('TRANSFER TME-26-700099',28000),receipt('EXAMPLE BISTRO TME-26-700007',86500),
      receipt('AEON SAMPLE GROUP PAYMENT',345000),receipt('UNIDENTIFIED TRANSFER',14000),duplicate,duplicate,
      receipt('GRABMART MARKETPLACE SETTLEMENT',41400),receipt('TOUCH & GO EWALLET SETTLEMENT',20700)
    ];
    bank.push(receipt('EXAMPLE CATERING TME-26-700008',43800));
    const credits=[{number:'CN-2611-0001',code:'DEMO-05',invoice:'',currency:'MYR',available:1200}];
    const collections=[{
      id:'sample-collection-advice',name:'Sample Collection Advice.pdf',company:'Example Retail Group',customer:'Sample Supplier',
      date:'2026-11-21',bankReference:'',total:249000,
      lines:[
        {number:'INV800101',reference:'CENTRAL-PO01',type:'IN',cash:125000,date:'2026-11-02'},
        {number:'INV800102',reference:'NORTH-PO02',type:'IN',cash:76000,date:'2026-11-02'},
        {number:'INV800103',reference:'SOUTH-PO03',type:'IN',cash:48000,date:'2026-11-02'}
      ]
    }];
    const reviews={[C.bankKey(approved)]:{status:'approved',allocations:[{key:C.invoiceKey(invoices[3]),cash:92500,deduction:0,credit:''}],reason:'Sample approval',at:'2026-11-20T04:00:00Z'}};
    return {format:1,checked:true,source:'Demo',debtors,invoices,bank,collections,reviews,credits,advice:[],batches:[],uploads:{debtors:'Sample Debtor List',invoices:'Sample Outstanding Invoice List',credits:'Sample Credit Note Listing',bank:'Sample Bank Statement'}};
  }

  root.TMEDemo={create};
  if(typeof module!=='undefined')module.exports=root.TMEDemo;
})(globalThis);
