import assert from 'node:assert/strict';
import {chmod, mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {gunzipSync} from 'node:zlib';
import {xml2js} from 'xml-js';
import {Workbook, SpreadsheetFile} from '@oai/artifact-tool';
import core from '../../dist/core.js';

const [debtorSource, archiveSource, outputDir, previewDir] = process.argv.slice(2);

const archived = JSON.parse(await readFile(archiveSource, 'utf8'));
const children = (node, name) => node?.elements?.find(item => item.name === name)?.elements ?? [];
const point = item => (item?.attributes?.Rect ?? '').split(',').map(Number);
const value = item => String(item?.attributes?.TextValue ?? item?.attributes?.Text ?? '').trim();
const document = xml2js(gunzipSync(await readFile(debtorSource)).toString('utf8')).elements.find(node => node.name === 'PreviewSerializer');
const options = document.elements.find(node => node.name === 'Options');
const shared = new Map(children(options, 'SharedBricks').map(item => [item.attributes.Index, item]));
const debtors = new Map();
let restored = 0;
for (const page of document.elements.filter(item => /^Page\d+$/.test(item.name))) {
  const items = children(children(page, 'InnerBricks')[0], 'InnerBricks');
  const names = new Map(items.filter(item => point(item)[0] === 201).map(item => [point(item)[1], item]));
  for (const item of items) {
    const [x, y] = point(item);
    const code = value(item).toUpperCase();
    if (x !== 0 || !/^\d{3,5}-[A-Z0-9]+$/.test(code)) continue;
    const nameCell = names.get(y);
    const ref = nameCell?.attributes?.Brick;
    const name = value(ref ? shared.get(ref) : nameCell);
    assert(name, 'Every debtor code must resolve to a source name');
    if (ref) restored++;
    assert(!debtors.has(code) || debtors.get(code) === name, 'One debtor code has conflicting names');
    debtors.set(code, name);
  }
}
assert.equal(debtors.size, archived.debtors.length + restored);
for (const record of archived.debtors) assert.equal(debtors.get(record.code), record.name);
assert(archived.invoices.every(record => debtors.has(record.code)));
const validation = core.validate({...archived, debtors: [...debtors].map(([code, name]) => ({code, name}))});
assert.equal(validation.length, 0);

const asSerial = value => value ? (Date.parse(`${value}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86400000 : null;
const debtorRows = [core.columns.debtors, ...debtors];
const invoiceRows = [core.columns.invoices, ...archived.invoices.map(record => [
  record.number, record.code, record.kind, asSerial(record.date), asSerial(record.due), record.currency,
  record.amount / 100, record.outstanding / 100
])];

await Promise.all([mkdir(outputDir,{recursive:true}),mkdir(previewDir,{recursive:true})]);
const outputs = [
  {name:'Debtor List', table:'DebtorRecords', rows:debtorRows, widths:[138,650]},
  {name:'Outstanding Invoice List', table:'OutstandingRecords', rows:invoiceRows, widths:[176,130,132,122,112,94,132,142]}
];

for (const {name, table:tableName, rows, widths} of outputs) {
  const workbook = Workbook.create();
  const sheet = workbook.worksheets.add(name);
  const last = String.fromCharCode(64 + widths.length);
  const area = sheet.getRange(`A1:${last}${rows.length}`);
  area.values = rows;
  area.format.font.name = 'Arial';
  area.format.font.size = 10;
  area.format.verticalAlignment = 'center';
  sheet.showGridLines = false;
  sheet.freezePanes.freezeRows(1);
  for (const [index, width] of widths.entries()) {
    const column = String.fromCharCode(65 + index);
    sheet.getRange(`${column}1:${column}${rows.length}`).format.columnWidthPx = width;
  }
  const header = sheet.getRange(`A1:${last}1`);
  header.format.fill = '#164C46';
  header.format.font.color = '#FFFFFF';
  header.format.font.bold = true;
  header.format.rowHeightPx = 29;
  const table = sheet.tables.add(`A1:${last}${rows.length}`,true,tableName);
  table.style = 'TableStyleMedium2';
  table.showFilterButton = true;
  sheet.getRange(`A2:B${rows.length}`).setNumberFormat('@');
  if (widths.length === 8) {
    sheet.getRange(`D2:E${rows.length}`).setNumberFormat('dd/mm/yyyy');
    sheet.getRange(`G2:H${rows.length}`).setNumberFormat('#,##0.00;(#,##0.00);0.00');
  }
  workbook.recalculate();
  assert.deepEqual(sheet.getRange(`A1:${last}1`).values, [rows[0]]);
  const inspected = await workbook.inspect({kind:'table',range:`'${name}'!A1:${last}8`,include:'values',tableMaxRows:8,tableMaxCols:widths.length});
  assert(inspected.ndjson.length > 0);
  for (const index of [1,Math.floor(rows.length/2),rows.length-1]) {
    assert.deepEqual(sheet.getRange(`A${index+1}:${last}${index+1}`).values[0], rows[index]);
  }
  const image = await workbook.render({sheetName:name,range:`A1:${last}12`,scale:1,format:'png'});
  await writeFile(path.join(previewDir,`${name}.png`),new Uint8Array(await image.arrayBuffer()),{mode:0o600});
  const outputPath = path.join(outputDir,`TME ${name}.xlsx`);
  const output = await SpreadsheetFile.exportXlsx(workbook);
  await output.save(outputPath);
  await chmod(outputPath,0o600);
}

console.log(JSON.stringify({debtorRows:debtors.size,namesRecoveredAcrossPageBreaks:restored,invoiceRows:archived.invoices.filter(row=>row.kind==='IN').length,debitNoteRows:archived.invoices.filter(row=>row.kind==='DN').length,currencies:[...new Set(archived.invoices.map(row=>row.currency))]}));
