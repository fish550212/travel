import fs from 'node:fs';
import vm from 'node:vm';
import {build} from 'esbuild';

const pages = {
  '/index.html': fs.readFileSync('index.html', 'utf8').replace('data-cloud="false"', 'data-cloud="true"'),
  '/code_artifact.html': fs.readFileSync('code_artifact.html', 'utf8')
};
const files = {
  '/images/food-banner-01.png': 'image/png',
  '/css/index.css': 'text/css; charset=utf-8',
  '/css/account.css': 'text/css; charset=utf-8',
  '/css/itinerary.css': 'text/css; charset=utf-8',
  '/css/controls.css': 'text/css; charset=utf-8',
  '/js/index.js': 'text/javascript; charset=utf-8',
  '/js/account.js': 'text/javascript; charset=utf-8',
  '/js/itinerary.js': 'text/javascript; charset=utf-8',
  '/images/頭像-01.png': 'image/png',
  '/images/logo-03.png': 'image/png',
  '/images/bg.png': 'image/png',
  '/images/bottom-bg.png': 'image/png',
  '/images/trip-banner.jpg': 'image/jpeg'
};
const assets = Object.fromEntries(Object.entries(files).map(([path, type]) => {
  const binary = type.startsWith('image/');
  let body = fs.readFileSync('.' + path, binary ? 'base64' : 'utf8');
  if (path === '/js/itinerary.js') {
    body = body.replace(/const sheetsEndpoint = '[^']*'/, "const sheetsEndpoint = ''");
  }
  if (type.startsWith('text/javascript')) new vm.Script(body, {filename: path});
  return [path, {type, body, binary}];
}));
const source = "import {api} from './worker/api.mjs';\nimport {mapsPreviewResponse} from './scripts/maps-preview.mjs';\nconst pages = " + JSON.stringify(pages) +
  ';\nconst assets = ' + JSON.stringify(assets) + `;
export default {async fetch(request,env) {
  const url = new URL(request.url);
  const path = url.pathname;
  try {
    if (['/api/itinerary','/api/food','/api/trips','/api/account','/api/admin/accounts','/api/admin/passkey','/api/trip-share','/api/maps-preview'].includes(path)) {
      return await api(request,env,{mapsPreview:mapsPreviewResponse});
    }
    const pagePath = path === '/' ? '/index.html' : path;
    if (Object.hasOwn(pages, pagePath)) {
      return new Response(pages[pagePath], {headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}});
    }
    const assetPath = decodeURIComponent(path);
    if (Object.hasOwn(assets, assetPath)) {
      const {type, body, binary} = assets[assetPath];
      const content = binary ? Uint8Array.from(atob(body), char => char.charCodeAt(0)) : body;
      return new Response(content, {headers:{'Content-Type':type,'Cache-Control':'no-cache'}});
    }
    return new Response('Not found',{status:404});
  } catch { return Response.json({error:'Server unavailable'},{status:503,headers:{'Cache-Control':'no-store'}}); }
}};`;

fs.mkdirSync('dist/server', {recursive:true});
fs.mkdirSync('dist/.openai', {recursive:true});
const {outputFiles} = await build({stdin:{contents:source,resolveDir:process.cwd()},bundle:true,format:'esm',
  platform:'browser',target:'es2022',supported:{'template-literal':false},write:false,minifyWhitespace:true});
fs.writeFileSync('dist/server/index.js', outputFiles[0].text.replace(/[ \t]+$/gm, ''));
fs.copyFileSync('.openai/hosting.json', 'dist/.openai/hosting.json');
console.log('Worker built; client syntax passed.');
