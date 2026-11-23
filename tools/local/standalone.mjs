import {readFile,writeFile,chmod} from 'node:fs/promises';

const [outputPath,workspacePath,collectionPath]=process.argv.slice(2);
if(!outputPath)throw new Error('Provide an output HTML path, and optionally a private workspace JSON and parsed advice JSON.');
if(collectionPath&&!workspacePath)throw new Error('An advice JSON needs a workspace JSON to accompany it.');
const dist=new URL('../../dist/',import.meta.url);
const readAsset=file=>readFile(new URL(file,dist),'utf8');
const assets=['core.js','workbook.js','inputs.js','demo.js','app.js'];
let markup=await readAsset('index.html');
const stylesheet=await readAsset('style.css');
markup=markup.replace('<link rel="stylesheet" href="style.css">',()=>`<style>${stylesheet}</style>`);
let bootstrap='';
if(workspacePath){
  const data=JSON.parse(await readFile(workspacePath,'utf8'));
  if(collectionPath){
    data.collections=[JSON.parse(await readFile(collectionPath,'utf8'))];
    data.checked=true;
  }
  bootstrap=`<script id="private-data" type="application/json">${JSON.stringify(data).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026')}</script>\n`;
}
for(const file of assets)markup=markup.replace(`<script defer src="${file}"></script>`,'');
const js=(await Promise.all(assets.map(readAsset))).map(value=>`<script>${value.replaceAll('</script','<\\/script')}</script>`).join('\n');
markup=markup.replace('</body>',()=>`${bootstrap}${js}\n</body>`);
await writeFile(outputPath,markup,{mode:0o600,flag:'wx'});
await chmod(outputPath,0o600);
