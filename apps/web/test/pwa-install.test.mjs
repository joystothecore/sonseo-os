import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createWebServer } from '../server.mjs';

const root = new URL('../public/', import.meta.url);
const source = fs.readFileSync(new URL('sw.js', root), 'utf8');

function worker() {
  const handlers = {}, stores = new Map();
  const cache = name => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name);
  };
  let next = async () => new Response('ok', {headers:{'content-type':'text/css'}});
  const caches = {
    keys: async () => [...stores.keys()],
    delete: async name => stores.delete(name),
    open: async name => ({
      put: async (req, res) => cache(name).set(req.url, res),
      match: async req => cache(name).get(req.url)
    })
  };
  const self = {location:{origin:'https://example.test'}, clients:{claim:async()=>{}}, skipWaiting:async()=>{}, addEventListener:(name, fn)=>handlers[name]=fn};
  vm.runInNewContext(source,{self,caches,URL,fetch:(req)=>next(req)});
  return {handlers,stores,cache,setFetch:fn=>next=fn};
}
async function request(w, path, opts={}) {
  let response;
  const req={url:new URL(path,'https://example.test').href,method:opts.method||'GET',mode:opts.mode||'cors'};
  w.handlers.fetch({request:req,respondWith:p=>{response=p;}});
  return response;
}

test('manifest declares valid 192 and 512 PNG files, served with image MIME', async () => {
  const m=JSON.parse(fs.readFileSync(new URL('manifest.webmanifest',root),'utf8'));
  const server=createWebServer(); await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try {
    const base=`http://127.0.0.1:${server.address().port}`;
    assert.match(await (await fetch(base+'/')).text(), /rel="manifest"[^>]*crossorigin="use-credentials"/);
    for (const size of [192,512]) {
      const icon=m.icons.find(i=>i.sizes===`${size}x${size}` && i.type==='image/png');
      assert.ok(icon);
      const res=await fetch(base+icon.src); assert.equal(res.status,200);
      assert.match(res.headers.get('content-type'), /^image\/png/);
      const bytes=Buffer.from(await res.arrayBuffer());
      assert.equal(bytes.readUInt32BE(16),size); assert.equal(bytes.readUInt32BE(20),size);
      assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
    }
  } finally { await new Promise(resolve=>server.close(resolve)); }
});

test('worker excludes private, navigation, query, writes and unknown routes', async () => {
  const w=worker();
  for (const path of ['/api/memos','/chat','/memory/a','/briefing','/','/index.html','/styles.css?token=synthetic','/unknown']) {
    assert.equal(await request(w,path),undefined,path);
  }
  assert.equal(await request(w,'/styles.css',{mode:'navigate'}),undefined);
  assert.equal(await request(w,'/styles.css',{method:'POST'}),undefined);
  assert.equal(await request(w,'https://other.test/styles.css'),undefined);
  assert.equal(w.stores.size,0);
});

test('worker rejects redirects, login HTML, failed and private/no-store responses', async () => {
  for (const response of [
    new Response('<html>login</html>',{headers:{'content-type':'text/html'}}),
    new Response('denied',{status:403,headers:{'content-type':'text/css'}}),
    new Response('secret',{headers:{'content-type':'text/css','cache-control':'no-store'}}),
    new Response('secret',{headers:{'content-type':'text/css','cache-control':'private'}}),
    {ok:true,redirected:true,type:'basic',headers:new Headers({'content-type':'text/css'}),clone(){throw Error('redirect cached');}}
  ]) {
    const w=worker(); w.setFetch(async()=>response); await request(w,'/styles.css');
    assert.equal(w.stores.size,0);
  }
});

test('offline fallback uses only the current static cache; activation clears old owned caches', async () => {
  const w=worker();
  await request(w,'/styles.css');
  assert.equal(w.cache('sonseo-os-shell-v49').size,1);
  w.setFetch(async()=>{throw new TypeError('offline')});
  assert.equal(await (await request(w,'/styles.css')).text(),'ok');
  await assert.rejects(request(w,'/app.js'),/offline/);
  w.cache('sonseo-os-shell-v30'); w.cache('unrelated-cache');
  let promise; w.handlers.activate({waitUntil:p=>promise=p}); await promise;
  assert.equal(w.stores.has('sonseo-os-shell-v30'),false);
  assert.equal(w.stores.has('unrelated-cache'),true);
});
