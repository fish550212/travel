import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {randomUUID} from 'node:crypto';
import {previewMap} from './maps-preview.mjs';

const shortMapUrl = 'https://maps.app.goo.gl/example';
const replacementMapUrl = 'https://www.google.com/maps/place/replacement';
const replacementPreview = {name:'Replacement place', location:'新北市樹林區後站街11號', type:'attraction', hours:'10:00–18:00'};
const intermediateMapUrl = 'https://share.google/example';
const longMapUrl = 'https://www.google.com/maps/place/' + encodeURIComponent('測試店家') + '/data=example';
const mapPage = () => new Response('<meta property="og:title" content="測試店家 - Google Maps"></head>',
  {headers:{'Content-Type':'text/html'}});
const mapPreview = await previewMap(shortMapUrl, async url => {
  if (url.href === shortMapUrl) return Response.redirect(intermediateMapUrl);
  if (url.href === intermediateMapUrl) return Response.redirect(longMapUrl);
  assert.equal(url.href,longMapUrl);
  return mapPage();
});
assert.deepEqual(mapPreview,{name:'測試店家',location:'',resolvedMapUrl:longMapUrl});
assert.deepEqual(await previewMap(longMapUrl,async () => mapPage()),{name:'測試店家',location:''});
assert.deepEqual(await previewMap(shortMapUrl,async url => {
  assert.equal(url.href,shortMapUrl);
  return Response.redirect('https://example.test/maps/place/test');
}),{});

const street = '265宜蘭縣羅東鎮信義里中正北路157號';
const offlineMap = label => previewMap('https://www.google.com/maps/place/' + encodeURIComponent(label),
  async () => new Response(null, {status:503}));
assert.deepEqual(await offlineMap(street + ' 測試麵館'), {name:'測試麵館',location:street,type:'restaurant'});
assert.deepEqual(await offlineMap(street), {name:'',location:street});

const restaurantShortUrl = 'https://maps.app.goo.gl/restaurant';
const restaurantMapsUrl = 'https://www.google.co.kr/maps?cid=42';
for (const failures of [1, 3]) {
  let pages = 0;
  const result = await previewMap('https://www.google.com/maps/place/北后寺', async url => {
    if (url.pathname !== '/maps/preview/place') {
      return new Response(`<link href="/maps/preview/place?attempt=${++pages}"></head>`,
        {headers:{'Content-Type':'text/html'}});
    }
    if (Number(url.searchParams.get('attempt')) <= failures) {
      return new Response(new Uint8Array([1,2]), {headers:{'Content-Type':'application/octet-stream'}});
    }
    const temple = [];
    temple[2] = ['264宜蘭縣員山鄉尚德村八甲路4號'];
    temple[13] = ['寺廟'];
    temple[203] = [[[null,3,null,[['休息']]]]];
    return Response.json([null,null,null,null,null,null,temple]);
  });
  assert.equal(pages, Math.min(failures + 1, 3));
  assert.deepEqual(result, failures === 3 ? {name:'北后寺',location:''} :
    {name:'北后寺',location:'264宜蘭縣員山鄉尚德村八甲路4號',type:'attraction',hours:'週三 休息'});
}
const restaurantPlace = [];
restaurantPlace[2] = ['110臺北市信義區市府路45號'];
restaurantPlace[13] = ['中菜館'];
const restaurantPreview = await previewMap(restaurantShortUrl,async url => {
  if (url.href === restaurantShortUrl) return Response.redirect(restaurantMapsUrl);
  if (url.href === restaurantMapsUrl) {
    return new Response(`<meta property="og:title" content="Google Maps">
      <meta itemprop="name" content="測試餐廳">
      <link rel="preload" href='/maps/preview/place?cid=42&amp;hl=zh-TW'></head>`,
    {headers:{'Content-Type':'text/html'}});
  }
  assert.equal(url.href,'https://www.google.co.kr/maps/preview/place?cid=42&hl=zh-TW');
  return Response.json([null,null,null,null,null,null,restaurantPlace]);
});
assert.deepEqual(restaurantPreview,{
  name:'測試餐廳',location:'110臺北市信義區市府路45號',type:'restaurant',resolvedMapUrl:restaurantMapsUrl
});
assert.deepEqual(await previewMap(restaurantMapsUrl,async () => new Response(
  `<title>另一家餐廳 - Google 地圖</title>
    <meta name="description" content="4.7 · 美食廣場 · 110臺北市信義區市府路45號"></head>`,
  {headers:{'Content-Type':'text/html'}}
)),{name:'另一家餐廳',location:'110臺北市信義區市府路45號',type:'restaurant'});

for (const category of ['小食/零食吧', '米果店', 'Snack bar', 'Rice cracker shop']) {
  const place = [];
  place[11] = '廣興做粿林場店';
  place[13] = [category];
  const preview = await previewMap(longMapUrl, async url => url.pathname === '/maps/preview/place'
    ? Response.json([null,null,null,null,null,null,place])
    : new Response('<link href="/maps/preview/place?test=snacks"></head>', {headers:{'Content-Type':'text/html'}}));
  assert.equal(preview.type, 'restaurant', category);
}

const partialPlace = [];
partialPlace[11] = 'Partial hours';
partialPlace[13] = ['博物館'];
partialPlace[203] = [[
  [null, 7, null, [['10:00–18:00']]],
  [null, 2, null, [['休息']]],
  [null, 3, null, [['']]],
]];
const lookupPartialHours = rows => {
  partialPlace[203] = [rows];
  return previewMap(longMapUrl, async url => url.pathname.startsWith('/maps/preview/place')
    ? Response.json(Array.from({length:7}, (_, index) => index === 6 ? partialPlace : null))
    : new Response('<link href="/maps/preview/place?test=hours"></head>', {headers:{'Content-Type':'text/html'}}));
};
assert.equal((await lookupPartialHours(partialPlace[203][0])).hours,'週二 休息\n週日 10:00–18:00');
const museumPreview = await lookupPartialHours([]);
assert.equal(museumPreview.hours,undefined);
assert.equal(museumPreview.type,'attraction');

// Exercise the page's real handlers with a small DOM and a persistent cloud stub.
const nodes = new Map();
function element() {
  const attributes = new Map();
  return {value:'',innerHTML:'',textContent:'',children:[],listeners:{},classList:{add(){},remove(){},toggle(){}},
    setAttribute(name,value){attributes.set(name,value);},getAttribute(name){return attributes.get(name) ?? null;},
    removeAttribute(name){attributes.delete(name);},appendChild(child){this.children.push(child);},addEventListener(name,fn){this.listeners[name]=fn;},
    elements:{namedItem(name){return document.getElementById('field-' + name);}},
    focus(){document.activeElement=this;},
    reset(){},showModal(){this.open=true;},close(){this.open=false;}};
}
const document = {hidden:false,getElementById(id){if (!nodes.has(id)) nodes.set(id,element()); return nodes.get(id);},createElement:element,querySelectorAll(){return [];}};
let cloud = null, revision = 0;
let cloudSupportsHours = true;
let mobileViewport = false;
let mapLookupStatus = 200;
const storage = new Map();
const context = vm.createContext({document,URL,URLSearchParams,window:{addEventListener(){},matchMedia(query){
  return {get matches(){return query === '(width < 1024px)' && mobileViewport;},addEventListener(){}};
}},crypto:{randomUUID},confirm:()=>true,setInterval(){},setTimeout(){},clearTimeout(){},
  localStorage:{setItem:(k,v)=>storage.set(k,v),getItem:k=>storage.get(k) || null},
  FormData:class {constructor(form){return Object.entries(form.values);}},
  fetch:async (url,options={}) => {
    if (url.startsWith('/api/maps-preview?')) {
      if (mapLookupStatus !== 200) return new Response(null,{status:mapLookupStatus});
      const requestedUrl = new URLSearchParams(url.split('?')[1]).get('url');
      if (requestedUrl === replacementMapUrl) return Response.json(replacementPreview);
      if (requestedUrl === restaurantShortUrl || requestedUrl === restaurantMapsUrl) return Response.json(restaurantPreview);
      assert.equal(requestedUrl,shortMapUrl);
      return Response.json(mapPreview);
    }
    if (options.method === 'PUT') {const body=JSON.parse(options.body); assert.equal(body.revision,revision); cloud=body.tripData; if (!cloudSupportsHours) for (const item of cloud.customItems || []) delete item.hours; revision++; return {ok:true,status:200,json:async()=>({revision})};}
    return {ok:true,json:async()=>({tripData:structuredClone(cloud),revision,canEdit:true,supportsPlaceHours:cloudSupportsHours})};
  }});
const html = fs.readFileSync('code_artifact.html','utf8');
document.title = html.match(/<title>([^<]*)<\/title>/)[1];
const deployedScript = fs.readFileSync('js/itinerary.js','utf8');
const script = deployedScript.replace(/const sheetsEndpoint = '[^']*'/, "const sheetsEndpoint = ''");
vm.runInContext(script,context);
const run = code => vm.runInContext(code,context);
await run('initFirebase()');
for (const place of run('baseItems')) {
  const url = new URL(place.mapUrl);
  assert.equal(url.origin + url.pathname,'https://www.google.com/maps/search/');
  assert.equal(url.searchParams.get('api'),'1');
  assert.equal(url.searchParams.get('query'),place.name + ' ' + place.location);
}
run('openPlaceForm()');
assert.equal(document.getElementById('place-dialog').open,true);
const placeAddress = document.getElementById('field-location');
const placeRegion = document.getElementById('field-tag');
placeAddress.value = '262 宜蘭縣礁溪鄉中山路一段1號';
placeAddress.listeners.input();
assert.equal(placeRegion.value,'礁溪鄉');
placeAddress.value = '302051 新竹縣竹北市光明一路1號';
placeAddress.listeners.input();
assert.equal(placeRegion.value,'竹北市');
placeRegion.value = '手動地區';
placeAddress.value = '臺北市中正區忠孝西路一段1號';
placeAddress.listeners.input();
assert.equal(placeRegion.value,'手動地區');
const mapField = document.getElementById('field-mapUrl');
assert.equal(document.activeElement, mapField);
placeAddress.value = '';
placeRegion.value = '';
const mapAddress = encodeURIComponent('262 宜蘭縣礁溪鄉中山路一段1號');
mapField.value = 'https://www.google.com/maps/search/?api=1&query=' + mapAddress;
mapField.listeners.input();
assert.equal(placeRegion.value,'礁溪鄉');
mapField.value = 'https://www.google.com/maps/place/' + encodeURIComponent('臺北市中正區忠孝西路一段1號');
mapField.listeners.input();
assert.equal(placeRegion.value,'中正區');
mapField.value = shortMapUrl;
mapField.listeners.input();
assert.equal(placeRegion.value,'');
await run('lookupPlaceMap(false)');
assert.equal(mapField.value,longMapUrl);
assert.equal(document.getElementById('field-name').value,'測試店家');
assert.equal(placeAddress.value,'');
const placeName = document.getElementById('field-name');
const placeType = document.getElementById('field-type');
placeName.value = '';
placeType.value = 'attraction';
mapField.value = restaurantShortUrl;
await run('lookupPlaceMap(false)');
assert.equal(mapField.value,restaurantMapsUrl);
assert.equal(placeName.value,restaurantPreview.name);
assert.equal(placeAddress.value,restaurantPreview.location);
assert.equal(placeType.value,'restaurant');
placeType.value = 'attraction';
placeType.listeners.change();
await run('lookupPlaceMap(true)');
assert.equal(placeType.value,'attraction');
mapField.value = shortMapUrl;
for (const [code, message] of [[401,'請重新登入後再查詢 Google 地圖。'],[429,'地圖查詢太頻繁，請稍後再試。']]) {
  mapLookupStatus = code;
  await run('lookupPlaceMap(true)');
  assert.equal(document.getElementById('place-map-status').textContent,message);
  assert.equal(mapField.value,shortMapUrl);
}
mapLookupStatus = 200;
const staleMapLookup = run('lookupPlaceMap(false)');
mapField.value = 'https://www.google.com/maps/place/newer';
mapField.listeners.input();
await staleMapLookup;
assert.equal(mapField.value,'https://www.google.com/maps/place/newer');
mobileViewport = true;
run('openPlaceForm()');
assert.equal(mapField.getAttribute('enterkeyhint'),'search');
assert.equal(mapField.placeholder,'查詢 Google 地圖網址');
mapField.value = shortMapUrl;
let handledSearch = false;
await mapField.listeners.keydown({key:'Enter',preventDefault(){handledSearch = true;}});
assert.equal(handledSearch,true);
assert.equal(mapField.value,longMapUrl);
assert.equal(document.getElementById('place-dialog').open,true);
mobileViewport = false;
run('openPlaceForm()');
assert.equal(mapField.getAttribute('enterkeyhint'),null);
mapField.value = '';

assert.equal(run('placeRegionFromAddress("中山路一段1號")'),'');

const deletePlaceButton = document.getElementById('delete-place');
assert.equal(deletePlaceButton.hidden,true);
const form = document.getElementById('place-form');
form.values={type:'restaurant',name:'測試 <img src=x onerror=alert(1)>',tag:'羅東鎮',location:'測試地址',desc:'第一行\n第二行',highlight:'"提醒"',mapUrl:''};
form.listeners.submit({preventDefault(){},target:form});
await new Promise(setImmediate);
assert.equal(cloud.customItems.length,1);
const id = cloud.customItems[0].id;
assert.ok(cloud.customItems[0].mapUrl.startsWith('https://www.google.com/maps/search/'));
assert.equal(run('items[0].id'),id);
assert.ok(run('displayItem(items[0]).name').includes('&lt;img'));
assert.equal(document.getElementById('place-dialog').open,false);
run('isEditing=true');
for (const day of ['day1','day2','day3']) {
  run(`addToSchedule('${id}', '${day}')`);
  await new Promise(setImmediate);
  run(`updateItemNote('${id}', '${day}', '測試備註')`);
  await new Promise(setImmediate);
}
assert.ok(cloud.day2.ids.includes(id));
const originalCount = cloud.customItems.length;
run(`openPlaceForm('${id}')`);
assert.equal(form.elements.namedItem('name').value,cloud.customItems[0].name);
assert.equal(form.elements.namedItem('desc').value,cloud.customItems[0].desc);
const originalName = cloud.customItems[0].name;
mapField.value = replacementMapUrl;
mapField.listeners.input();
await run('lookupPlaceMap(false)');
assert.equal(form.elements.namedItem('name').value,replacementPreview.name);
assert.equal(placeAddress.value,replacementPreview.location);
assert.equal(placeRegion.value,'樹林區');
assert.equal(form.elements.namedItem('type').value,replacementPreview.type);
assert.equal(form.elements.namedItem('hours').value,replacementPreview.hours);
assert.equal(form.elements.namedItem('desc').value,cloud.customItems[0].desc);
assert.equal(cloud.customItems[0].name,originalName);
form.elements.namedItem('name').value = 'Unsaved change';
document.getElementById('place-dialog').close();
assert.equal(cloud.customItems[0].name,originalName);
run(`openPlaceForm('${id}')`);
form.values={...cloud.customItems[0],name:'Updated place',type:'attraction',location:'New address',hours:replacementPreview.hours,desc:'Updated details'};
delete form.values.id;
form.listeners.submit({preventDefault(){},target:form});
await new Promise(setImmediate);
assert.equal(cloud.customItems.length,originalCount);
assert.equal(cloud.customItems[0].id,id);
assert.equal(cloud.customItems[0].name,'Updated place');
assert.equal(cloud.customItems[0].type,'attraction');
assert.equal(cloud.customItems[0].hours,replacementPreview.hours);
cloudSupportsHours = false;
run('supportsPlaceHours=false');
run(`openPlaceForm('${id}')`);
form.listeners.submit({preventDefault(){},target:form});
await new Promise(setImmediate);
assert.equal(cloud.customItems[0].hours,undefined);
assert.match(cloud.customItems[0].desc,/—— 營業時間 ——\n10:00–18:00$/);
await run('initFirebase()');
run(`openPlaceForm('${id}')`);
assert.equal(form.elements.namedItem('hours').value,replacementPreview.hours);
assert.equal(form.elements.namedItem('desc').value,'Updated details');
document.getElementById('place-dialog').close();
cloudSupportsHours = true;
run('supportsPlaceHours=true');
run(`openPlaceInfo('${id}')`);
assert.match(document.getElementById('place-info-hours').innerHTML, /10:00–18:00<\/span><\/span><span class="place-hours-arrow"/);
assert.equal(run('savedPlaceHours({desc:"店家介紹\\n週一 休息\\n週二 11:00–21:00"})'),'週一 休息\n週二 11:00–21:00');
assert.equal(run('savedPlaceHours({desc:"<strong>營業時間：</strong>14:00–22:00<br>店家介紹"})'),'14:00–22:00');
assert.equal(run('savedPlaceHours({hours:"09:00–18:00",desc:"週二 休息"})'),'09:00–18:00');
const weeklyHours = '週一 09:00–18:00\n週二 休息\n週三 18:00–02:00\n週四 18:00–02:00\n週五 暫停營業';
const hoursAt = (day, hour, hours = weeklyHours) => run(`renderPlaceHours(${JSON.stringify(hours)}, new Date(2026, 11, ${day}, ${hour}))`);
assert.match(hoursAt(7, 12), /<svg class="place-meta-icon"[^>]*>.*?<\/svg><span class="place-hours-status is-open">營業中<\/span><span>週一 09:00–18:00<\/span><\/span><span class="place-hours-arrow"/);
assert.match(hoursAt(7, 18), /<svg class="place-meta-icon"[^>]*>.*?<\/svg><span class="place-hours-status is-closed">已打烊/);
assert.match(hoursAt(8, 12), /is-closed">已打烊<\/span><span>週二 休息/);
assert.match(hoursAt(10, 1), /is-open">營業中/);
assert.match(hoursAt(11, 1), /<svg class="place-meta-icon"[^>]*>.*?<\/svg><span class="place-hours-status is-paused">暫停營業/);
assert.match(hoursAt(12, 12), /週六 未提供營業時間/);
assert.match(hoursAt(7, 12), /週六 未提供營業時間\n週日 未提供營業時間/);
assert.match(hoursAt(7, 14, '週一 上午9:00–下午5:00'), /is-open">營業中/);
assert.match(hoursAt(7, 14, '週一 9 AM–5 PM'), /is-open">營業中/);
document.getElementById('place-info-dialog').close();
for (const day of ['day1','day2','day3']) {
  assert.ok(cloud[day].ids.includes(id));
  assert.ok(cloud[day].notes[id]);
}
deletePlaceButton.listeners.click();
assert.equal(cloud.customItems.length,1);
run('tripData={day1:{ids:[],notes:{}},day2:{ids:[],notes:{}},day3:{ids:[],notes:{}}}');
await run('initFirebase()');
assert.ok(run('items.some(item=>item.id===' + JSON.stringify(id) + ')'));
assert.equal(run('items.find(item=>item.id===' + JSON.stringify(id) + ').name'),'Updated place');
run(`openPlaceForm('${id}')`);
assert.equal(deletePlaceButton.hidden,false);
deletePlaceButton.listeners.click();
await new Promise(setImmediate);
assert.equal(cloud.customItems.length,0);
for (const day of ['day1','day2','day3']) {assert.ok(!cloud[day].ids.includes(id)); assert.equal(cloud[day].notes[id],undefined);}
run("openPlaceForm('spot-1')");
assert.equal(document.getElementById('save-place').disabled,true);
deletePlaceButton.listeners.click();
await new Promise(setImmediate);
await run('initFirebase()');
assert.ok(!run("items.some(item=>item.id==='spot-1')"));
const before=JSON.stringify(cloud);
run("openPlaceForm('spot-2'); canEdit=false");
deletePlaceButton.listeners.click();
assert.equal(JSON.stringify(cloud),before);
document.getElementById('items-container').children.length = 0;
run('renderAll()');
for (const id of ['edit-trip-title','edit-reminder','edit-itinerary','add-trip-day','add-place','add-stay','reset-schedules']) {
  assert.equal(document.getElementById(id).hidden,true);
}
for (const card of document.getElementById('items-container').children) {
  assert.doesNotMatch(card.innerHTML,/openPlaceForm|addToSchedule/);
}

console.log('Passed: create, edit, prefill, cancel, stable ID and notes, cloud reload, escaping, removal and read-only guard.');

storage.clear();
storage.set('yilan_schedules', JSON.stringify({day1:{ids:['spot-1'],notes:{'spot-1':'Existing itinerary'}}}));
let networkCalls = 0;
const githubPage = vm.createContext({...context,
  window:{location:{hostname:'example.github.io'},addEventListener(){}},
  fetch(){networkCalls++; throw new Error('GitHub Pages has no itinerary API');}
});
vm.runInContext(script,githubPage);
const github = code => vm.runInContext(code,githubPage);
await github('initFirebase()');
github('addToSchedule("spot-2", "day1"); updateItemNote("spot-1", "day1", "Changed")');
assert.equal(github('canEdit'),false);
assert.equal(github('getSchedule("day1").ids.join(",")'),'spot-1');
assert.equal(github('getSchedule("day1").notes["spot-1"]'),'Existing itinerary');
assert.equal(networkCalls,0);
console.log('Passed: GitHub Pages can read existing browser data with editing disabled.');

const gas = vm.createContext({
  SpreadsheetApp: {openById: () => ({getSheetByName: () => null})},
  LockService: {getScriptLock: () => ({waitLock(){}, releaseLock(){}})},
  ContentService: {MimeType:{JSON:'json'},createTextOutput: body => ({setMimeType: () => body})}
});
vm.runInContext(fs.readFileSync('google-sheets/Code.gs','utf8'),gas);
vm.runInContext(fs.readFileSync('google-sheets/TravelStore.gs','utf8'),gas);
const sheetsRequest = action => JSON.parse(gas.doPost({postData:{contents:JSON.stringify({action})}}));
assert.equal(sheetsRequest('read').canEdit,false);
for (const action of ['save','travel-save','travel-create','travel-copy','travel-delete']) {
  assert.equal(sheetsRequest(action).error,'forbidden');
}

function createCloudSession() {
  let tripData = null;
  let revision = 1;
  return {
    latest: () => tripData,
    open(window = {addEventListener(){}}) {
      const page = vm.createContext({...context,window,
        fetch: async (url, options = {}) => {
          if (options.method === 'PUT') {
            const update = JSON.parse(options.body);
            if (update.revision !== revision) return {ok:false,status:409};
            tripData = update.tripData;
            return {ok:true,json:async () => ({revision:++revision})};
          }
          return {ok:true,json:async () => ({tripData:structuredClone(tripData),revision,canEdit:true,managed:true})};
        }
      });
      vm.runInContext(script,page);
      return {page, run:code => vm.runInContext(code,page)};
    }
  };
}
const cloudSession = createCloudSession();
const openCloudPage = () => cloudSession.open().run;
const phone = openCloudPage();
const stale = openCloudPage();
await phone('initFirebase()');
await stale('initFirebase()');
phone('toggleItineraryEdit(); addToSchedule("spot-1", "day1"); updateItemNote("spot-1", "day1", "手機新增")');
await new Promise(setImmediate);
const desktop = openCloudPage();
await desktop('initFirebase()');
assert.equal(desktop('getSchedule("day1").notes["spot-1"]'),'手機新增');
stale('toggleItineraryEdit(); addToSchedule("spot-2", "day1")');
await new Promise(setImmediate);
assert.equal(stale('syncConflict'),true);
console.log('Passed: authenticated cloud access, cross-device reload and stale revision protection.');

const detailsForm = document.getElementById('trip-details-form');
document.getElementById('edit-reminder').listeners.click();
assert.match(detailsForm.elements.namedItem('reminder').value,/里海咖啡/);
detailsForm.elements.namedItem('reminder').value = '先確認訂位\n記得帶雨具';
detailsForm.listeners.submit({preventDefault(){}});
await new Promise(setImmediate);
const stayList = document.getElementById('stay-list');
const editStay = index => stayList.listeners.click({target:{closest:() => ({dataset:{editStay:String(index)}})}});
desktop('tripData.stay = {...defaultStay, name:"舊住宿"}; renderAll()');
assert.ok(stayList.innerHTML.includes('舊住宿'));
editStay(0);
assert.equal(detailsForm.elements.namedItem('checkIn').value,'2026-12-12T15:00');
assert.equal(phone('stayDateTimeValue("12/14（一）11:00", defaultStay.checkOut)'),'2026-12-14T11:00');
assert.equal(phone('stayDateTimeValue("11:00", defaultStay.checkOut)'),'2026-12-14T11:00');
for (const [key, value] of Object.entries({address:'新住宿地址',checkIn:'2026-12-12T15:30',checkOut:'2026-12-14T11:00'})) {
  detailsForm.elements.namedItem(key).value = value;
}
const saveDetails = () => detailsForm.listeners.submit({preventDefault(){}});
saveDetails();
await new Promise(setImmediate);
document.getElementById('add-stay').listeners.click();
for (const [key, value] of Object.entries({stayName:'第二間住宿',stayMapUrl:'https://maps.app.goo.gl/example',checkIn:'2026-12-11T15:00',checkOut:'2026-12-12T11:00'})) {
  detailsForm.elements.namedItem(key).value = value;
}
detailsForm.elements.namedItem('checkOut').value = '2026-12-11T11:00';
saveDetails();
assert.equal(document.getElementById('stay-error').hidden,false);
assert.equal(cloudSession.latest().stays.length,1);
detailsForm.elements.namedItem('checkOut').value = '2026-12-12T11:00';
saveDetails();
await new Promise(setImmediate);
const anotherDevice = openCloudPage();
await anotherDevice('initFirebase()');
assert.equal(anotherDevice('tripData.reminder'),'先確認訂位\n記得帶雨具');
assert.equal(anotherDevice('tripData.stays.length'),2);
assert.equal(anotherDevice('tripData.stays[0].address'),'新住宿地址');
assert.equal(anotherDevice('tripData.stays[0].checkIn'),'2026-12-12T15:30');
assert.equal(anotherDevice('tripData.stays[0].checkOut'),'2026-12-14T11:00');
assert.equal(anotherDevice('tripData.stays[1].name'),'第二間住宿');
assert.match(stayList.innerHTML,/data-edit-stay="1"[\s\S]*data-edit-stay="0"/);
assert.ok(stayList.innerHTML.includes('12/12（六）15:30'));
assert.equal(anotherDevice('getSchedule("day1").notes["spot-1"]'),'手機新增');
assert.ok(stayList.innerHTML.includes('https://www.google.com/maps/search/?api=1&amp;query=' + encodeURIComponent('新住宿地址')));
assert.ok(stayList.innerHTML.includes('https://maps.app.goo.gl/example'));
editStay(1);
detailsForm.elements.namedItem('checkIn').value = '2026-12-13T15:00';
detailsForm.elements.namedItem('checkOut').value = '2026-12-14T11:00';
saveDetails();
await new Promise(setImmediate);
assert.match(stayList.innerHTML,/data-edit-stay="0"[\s\S]*data-edit-stay="1"/);
editStay(1);
document.getElementById('delete-stay').listeners.click();
await new Promise(setImmediate);
assert.equal(cloudSession.latest().stays.length,1);
assert.equal(cloudSession.latest().stays[0].address,'新住宿地址');
editStay(0);
document.getElementById('delete-stay').listeners.click();
await new Promise(setImmediate);
assert.deepEqual(cloudSession.latest().stays,[]);
assert.equal(document.getElementById('stay-empty').hidden,false);
console.log('Passed: reminders, multiple stays, cross-device persistence, navigation and individual removal.');

document.getElementById('edit-trip-title').listeners.click();
assert.equal(document.getElementById('trip-details-title').textContent,'旅程編輯');
assert.match(detailsForm.elements.namedItem('tripTitle').value,/宜蘭三日遊/);
assert.equal(detailsForm.elements.namedItem('departureDate').value,'2026-12-12');
assert.equal(detailsForm.elements.namedItem('returnDate').value,'2026-12-14');
detailsForm.elements.namedItem('tripTitle').value = '冬日宜蘭旅行';
detailsForm.elements.namedItem('departureDate').value = '2026-12-15';
detailsForm.listeners.submit({preventDefault(){}});
assert.equal(document.getElementById('trip-date-error').hidden,false);
detailsForm.elements.namedItem('departureDate').value = '2026-12-11';
detailsForm.elements.namedItem('returnDate').value = '2026-12-15';
detailsForm.listeners.submit({preventDefault(){}});
await new Promise(setImmediate);
const titleReloaded = openCloudPage();
await titleReloaded('initFirebase()');
assert.equal(document.getElementById('trip-header-title').textContent,'冬日宜蘭旅行');
assert.equal(document.getElementById('trip-header-dates').textContent,'2026/12/11 – 12/15');
assert.equal(document.title,'YouGo魚你同行');
assert.equal(titleReloaded('tripData.title'),'冬日宜蘭旅行');
assert.equal(titleReloaded('tripData.dateRange.departureDate'),'2026-12-11');
assert.equal(titleReloaded('tripData.dateRange.returnDate'),'2026-12-15');
assert.match(document.getElementById('trip-day-tabs').innerHTML,/12\/11 \(五\)/);
assert.match(document.getElementById('explore-day').innerHTML,/<option value="day5">12\/15<\/option>/);
assert.equal(titleReloaded('Object.keys(dayLabels).length'),5);
assert.equal(titleReloaded('getSchedule("day1").ids.length'),0);
assert.equal(titleReloaded('getSchedule("day2").notes["spot-1"]'),'手機新增');
titleReloaded('addToSchedule("spot-1", "day5")');
await new Promise(setImmediate);
document.getElementById('edit-trip-title').listeners.click();
detailsForm.elements.namedItem('returnDate').value = '2026-12-11';
detailsForm.listeners.submit({preventDefault(){}});
await new Promise(setImmediate);
const singleDay = openCloudPage();
await singleDay('initFirebase()');
assert.equal(singleDay('Object.keys(dayLabels).length'),1);
assert.equal(document.getElementById('trip-header-dates').textContent,'2026/12/11');
assert.equal(singleDay('getSchedule("date-2026-12-15").ids[0]'),'spot-1');
document.getElementById('edit-trip-title').listeners.click();
detailsForm.elements.namedItem('departureDate').value = '2026-12-12';
detailsForm.elements.namedItem('returnDate').value = '2026-12-15';
detailsForm.listeners.submit({preventDefault(){}});
await new Promise(setImmediate);
const restoredTrip = openCloudPage();
await restoredTrip('initFirebase()');
assert.equal(restoredTrip('getSchedule("day1").notes["spot-1"]'),'手機新增');
assert.equal(restoredTrip('getSchedule("day4").ids[0]'),'spot-1');
document.getElementById('add-trip-day').listeners.click();
await new Promise(setImmediate);
assert.equal(restoredTrip('tripData.dateRange.returnDate'),'2026-12-16');
assert.equal(restoredTrip('currentDay'),'day5');
assert.equal(restoredTrip('getSchedule("day4").ids[0]'),'spot-1');
assert.equal(restoredTrip('getSchedule("day5").ids.length'),0);

for (const id of ['open-stay', 'nav-stay']) {
  document.getElementById(id).listeners.click();
  assert.equal(document.getElementById('trip-stay').open,true);
  document.getElementById('trip-stay').close();
}
for (const id of ['trip-stay','trip-details-dialog','place-dialog']) {
  const dialog = document.getElementById(id);
  dialog.getBoundingClientRect = () => ({left:10,right:100,top:10,bottom:100});
  const inside = {target:dialog,clientX:20,clientY:20};
  const outside = {target:dialog,clientX:5,clientY:20};
  dialog.showModal();
  dialog.listeners.pointerdown(inside);
  dialog.listeners.click(inside);
  assert.equal(dialog.open,true);
  dialog.listeners.pointerdown(inside);
  dialog.listeners.click(outside);
  assert.equal(dialog.open,true);
  dialog.listeners.pointerdown(outside);
  dialog.listeners.click(outside);
  assert.equal(dialog.open,false);
}
console.log('Passed: header opens lodging details and dialogs close on backdrop clicks.');

const filePage = vm.createContext({...context,
  window:{location:{hostname:'',protocol:'file:'},addEventListener(){}},
  sessionStorage:{getItem: () => JSON.stringify({day1:{ids:['spot-1'],notes:{}}})}
});
vm.runInContext(deployedScript,filePage);
const file = code => vm.runInContext(code,filePage);
await file('initFirebase()');
file('addToSchedule("spot-2", "day1")');
assert.equal(file('getSchedule("day1").ids.join(",")'),'spot-1');
assert.equal(file('canEdit'),false);

const previewSession = createCloudSession();
const {page:previewPage, run:preview} = previewSession.open({location:{hostname:'localhost'},addEventListener(){}});
await preview('initFirebase()');
preview('addToSchedule("spot-1", "day1"); addToSchedule("spot-2", "day1"); moveItem(1, -1, "day1")');
assert.equal(preview('getSchedule("day1").ids.join(",")'),'spot-2,spot-1');
const stopNoteDialog = document.getElementById('stop-note-dialog');
const stopNoteField = document.getElementById('stop-note');
const editStopButton = {hasAttribute: name => name === 'data-edit-stop-note'};
const stopCard = document.getElementById('itinerary-list').children.at(-1);
assert.match(stopCard.innerHTML, /data-edit-stop-note[^>]+aria-haspopup="dialog"/);
const clickEditStop = () => stopCard.listeners.click({target: {closest: () => editStopButton}});
clickEditStop();
assert.equal(stopNoteDialog.open, true);
stopNoteField.value = '未儲存';
let blockedDismissal = false;
stopNoteDialog.listeners.cancel({preventDefault() {blockedDismissal = true;}});
assert.equal(blockedDismissal, true);
document.getElementById('cancel-stop-note').listeners.click();
assert.equal(stopNoteDialog.open, false);
clickEditStop();
assert.equal(stopNoteField.value, 'Existing itinerary');
stopNoteField.value = '09:30 抵達';
document.getElementById('stop-reminder').value = '已預約';
document.getElementById('stop-note-day').value = 'day2';
document.getElementById('stop-note-form').listeners.submit({preventDefault() {}});
assert.equal(stopNoteDialog.open, false);
assert.equal(preview('getSchedule("day2").notes["spot-1"]'),'09:30 抵達');
assert.equal(preview('getSchedule("day1").reminders["spot-1"]'),undefined);
assert.doesNotMatch(preview('document.getElementById("day-reminders-list").innerHTML'),/已預約/);
preview('switchDay("day2")');
assert.match(preview('document.getElementById("day-reminders-list").innerHTML'),/已預約/);
preview('switchDay("day1")');
preview('addToSchedule("spot-3", "day2")');
document.getElementById('undo-add').listeners.click();
await new Promise(setImmediate);
assert.deepEqual(previewSession.latest().day2.ids,['spot-1']);
assert.equal(previewSession.latest().day2.reminders['spot-1'],'已預約');
console.log('Passed: direct addition, reordering, moving with notes, and undo as the creator.');

preview('addToSchedule("spot-3", "day1"); addToSchedule("spot-4", "day1"); toggleItineraryEdit()');
const frames = new Map();
let nextFrame = 0;
previewPage.requestAnimationFrame = callback => {frames.set(++nextFrame, callback); return nextFrame;};
previewPage.cancelAnimationFrame = id => frames.delete(id);
previewPage.getComputedStyle = target => target.styleForTest;
previewPage.window.matchMedia = () => ({matches:false});
previewPage.window.innerHeight = 800;
document.body = {appendChild(child) { child.attached = true; }};

function reorderGesture(index) {
  const handle = element();
  handle.setPointerCapture = () => {};
  const list = {
    scrollTop:0, scrollHeight:500, clientHeight:360,
    styleForTest:{overflowY:'auto'},
    getBoundingClientRect:() => ({top:100,bottom:460}),
    querySelectorAll:() => cards,
    querySelector:() => null
  };
  const cards = Array.from({length:3}, (_, cardIndex) => {
    const styles = new Map();
    const attributes = new Set();
    return {
      dataset:{stopIndex:String(cardIndex)}, isConnected:true, styleForTest:{marginTop:'10px'},
      styles, attributes,
      style:{setProperty:(key,value) => styles.set(key,value),removeProperty:key => styles.delete(key)},
      setAttribute:key => attributes.add(key), removeAttribute:key => attributes.delete(key),
      getBoundingClientRect:() => ({top:120 + cardIndex * 90 - list.scrollTop,left:10,width:300,height:80}),
      cloneNode:() => lifted
    };
  });
  const liftedClasses = new Set(['relative']);
  const lifted = {
    attached:false, style:{}, classes:liftedClasses,
    classList:{add:value => liftedClasses.add(value),remove:value => liftedClasses.delete(value)},
    setAttribute(){}, removeAttribute(){},
    remove(){this.attached = false;},getBoundingClientRect:() => ({top:240})
  };
  previewPage.reorderFixture = {handle,card:cards[index],list,index};
  preview('bindStopReorder(reorderFixture.handle,reorderFixture.card,reorderFixture.list,reorderFixture.index,"day1")');
  const fire = (name,clientY) => handle.listeners[name]({isPrimary:true,button:0,pointerId:1,clientY});
  return {cards,list,lifted,fire};
}

const fastDrop = reorderGesture(0);
fastDrop.fire('pointerdown',150);
fastDrop.fire('pointermove',190);
assert.equal(fastDrop.lifted.attached,true);
assert.equal(fastDrop.lifted.classes.has('reorder-lifted'),true);
assert.equal(fastDrop.lifted.classes.has('relative'),false);
assert.equal(fastDrop.cards[0].attributes.has('data-dragging'),true);
// The pointer can be released before the next animation frame runs.
fastDrop.fire('pointerup',350);
assert.equal(preview('getSchedule("day1").ids.join(",")'),'spot-3,spot-4,spot-2');
assert.equal(fastDrop.lifted.attached,false);
assert.equal(frames.size,0);
const cancelled = reorderGesture(2);
cancelled.fire('pointerdown',340);
cancelled.fire('pointermove',150);
assert.equal(cancelled.cards[0].styles.get('--reorder-shift'),'90px');
cancelled.fire('pointercancel',150);
assert.equal(preview('getSchedule("day1").ids.join(",")'),'spot-3,spot-4,spot-2');
assert.equal(cancelled.cards[0].styles.has('--reorder-shift'),false);
const edgeDrag = reorderGesture(1);
edgeDrag.fire('pointerdown',240);
edgeDrag.fire('pointermove',445);
assert.equal(edgeDrag.list.scrollTop,8);
edgeDrag.fire('lostpointercapture',445);
assert.equal(edgeDrag.lifted.attached,false);
assert.equal(frames.size,0);
console.log('Passed: lifted drag, sibling shifts, fast release, edge scrolling and pointer cancellation.');

preview('openPlaceForm()');
form.values = {type:'attraction',name:'Map only',tag:'',location:'',desc:'',highlight:'',mapUrl:''};
form.listeners.submit({preventDefault(){},target:form});
assert.equal(document.getElementById('place-error').textContent,'請至少填寫地址或地圖網址。');
form.values.mapUrl = 'https://maps.app.goo.gl/example';
form.listeners.submit({preventDefault(){},target:form});
await new Promise(setImmediate);
const mapOnly = previewSession.latest().customItems.at(-1);
assert.equal(mapOnly.location,'');
assert.equal(mapOnly.tag,'');
assert.equal(mapOnly.mapUrl,'https://maps.app.goo.gl/example');
preview(`openPlaceInfo(${JSON.stringify(mapOnly.id)})`);
assert.equal(document.getElementById('place-info-dialog').open,true);
assert.equal(document.getElementById('place-info-title').textContent,'Map only');
assert.equal(document.getElementById('place-info-address').hidden,true);
assert.equal(document.getElementById('place-info-map').href,mapOnly.mapUrl);
console.log('Passed: map link without a street address and required either-or validation.');
