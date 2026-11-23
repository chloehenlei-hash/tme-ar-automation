import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';

const tree=new URL('../dist/',import.meta.url);
const assets=new Map([
  ['index.html','text/html; charset=utf-8'],
  ['style.css','text/css; charset=utf-8'],
  ...['app','core','demo','inputs','workbook'].map(name=>[`${name}.js`,'text/javascript; charset=utf-8'])
]);

export function previewServer(){
  return createServer(async (request,response)=>{
    const pathname=new URL(request.url??'/', 'http://localhost').pathname;
    const file=pathname==='/'?'index.html':pathname.slice(1);
    if(!assets.has(file)){response.writeHead(404).end('Not found');return;}
    if(!['GET','HEAD'].includes(request.method)){response.writeHead(405,{Allow:'GET, HEAD'}).end();return;}
    try{
      const bytes=await readFile(new URL(file,tree));
      response.writeHead(200,{'Content-Type':assets.get(file),'Cache-Control':'no-store','Content-Length':bytes.length});
      response.end(request.method==='HEAD'?undefined:bytes);
    }catch{
      response.writeHead(404).end('Not found');
    }
  });
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const host=process.env.HOST??'127.0.0.1';
  const port=Number(process.env.PORT??4173);
  if(!Number.isInteger(port)||port<1||port>65535)throw new Error('PORT must be between 1 and 65535.');
  previewServer().listen(port,host,()=>console.log(`Serving ${fileURLToPath(tree)} at http://${host}:${port}/`));
}
