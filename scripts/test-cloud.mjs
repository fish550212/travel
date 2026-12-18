import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {api} from '../worker/api.mjs';

const db = new DatabaseSync(':memory:');
db.exec(readFileSync(new URL('../drizzle/0000_itinerary.sql', import.meta.url), 'utf8'));
const env = {DB:{prepare(sql) {
  const statement = db.prepare(sql);
  return {bind(...args) { return {
    first: () => statement.get(...args),
    all: () => ({results:statement.all(...args)}),
    run: () => ({meta:statement.run(...args)})
  }; }};
}}};
const origin = 'https://test.example';
const githubOrigin = 'https://fish550212.github.io';
function send(path, {method = 'GET', cookie, from = origin, body, headers = {}} = {}) {
  return api(new Request(origin + path, {method,
    headers:{Origin:from, ...(cookie ? {Cookie:cookie} : {}), ...headers},
    body:body && JSON.stringify(body)
  }), env);
}
const email = 'creator@example.test';
const password = 'test1234';
env.YILAN_RESEND_API_KEY = 'test-key';
env.YILAN_RESET_FROM = 'reset@example.test';
const nativeFetch = globalThis.fetch;
let verificationLink;
globalThis.fetch = async (url, request) => {
  assert.equal(url,'https://api.resend.com/emails');
  verificationLink = new URL(JSON.parse(request.body).text.split('\n').at(-1));
  return Response.json({id:'verification-message'});
};
try {
  assert.equal((await send('/api/account',{method:'POST',body:{action:'register',email,password,displayName:'Test Traveler'}})).status,202);
} finally {
  globalThis.fetch = nativeFetch;
}
const token = new URLSearchParams(verificationLink.hash.slice(1)).get('verify');
const verified = await send('/api/account',{method:'POST',body:{action:'verify',token,password}});
assert.equal(verified.status,201);
const login = await send('/api/account',{method:'POST',body:{action:'login',email,password}});
assert.equal(login.status,200);
const cookie = login.headers.get('Set-Cookie').split(';')[0];
const {account} = await login.json();
const oldTrip = '/api/itinerary';
const listUrl = '/api/trips';
const tripData = {day1:{ids:['spot-1'],notes:{'spot-1':'11:30 "test" <text>'}},day2:{ids:[],notes:{}},day3:{ids:[],notes:{}}};
assert.deepEqual(await (await send(oldTrip)).json(),{tripData:null,revision:0,canEdit:false});
db.prepare('INSERT INTO itineraries (id,payload,revision) VALUES (?,?,1)').run('owner-itinerary', JSON.stringify(tripData));
assert.deepEqual(await (await send(oldTrip)).json(),{tripData,revision:1,canEdit:false});
const legacyHeaders = {'oai-authenticated-user-email':'codexllllllll@gmail.com', Authorization:'Bearer ' + 'a'.repeat(72)};
assert.equal((await send(listUrl,{method:'POST',headers:legacyHeaders})).status,403);
assert.equal((await send(listUrl + '?copy=1',{method:'POST',cookie})).status,404);
assert.equal((await send(oldTrip,{method:'PUT',cookie,body:{tripData,revision:1}})).status,403);
assert.equal((await send(oldTrip,{method:'PUT',headers:legacyHeaders,body:{tripData,revision:1}})).status,403);
assert.equal((await send(oldTrip,{method:'DELETE',cookie})).status,403);
const preflight = await send(oldTrip,{method:'OPTIONS',from:githubOrigin});
assert.equal(preflight.status,204);
assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),githubOrigin);
assert.equal(preflight.headers.get('Access-Control-Allow-Methods'),'GET, OPTIONS');
assert.equal((await send(oldTrip,{method:'PUT',from:githubOrigin,headers:legacyHeaders,body:{tripData,revision:1}})).status,403);
assert.equal((await send(listUrl,{method:'POST',from:githubOrigin,headers:legacyHeaders})).status,403);
db.prepare("UPDATE itineraries SET payload = json_set(payload, '$.accountId', ?, '$.visibility', 'private') WHERE id = 'owner-itinerary'").run(account.id);
assert.deepEqual((await (await send(listUrl)).json()).trips,[]);
assert.equal((await send(oldTrip)).status,401);
console.log('Passed: legacy trips remain readable and legacy authorization cannot create, copy, edit, or remove trips.');

const created = await send(listUrl,{method:'POST',cookie});
assert.equal(created.status,201);
const {id} = await created.json();
const path = '/api/itinerary?trip=' + id;
const initial = await (await send(path,{cookie})).json();
assert.deepEqual(initial.tripData.day1,{ids:[],notes:{}});
assert.equal(initial.tripData.dateRange.departureDate,initial.tripData.dateRange.returnDate);
assert.equal(initial.canEdit,true);
assert.equal((await send(path)).status,401);
const save = (data, revision, options = {}) => send(path,{method:'PUT',cookie,body:{tripData:data,revision},...options});
const custom = {id:'custom-test-1',type:'restaurant',name:'測試美食 <文字>',tag:'羅東鎮',location:'測試地址',desc:'營業時間\n推薦餐點',highlight:'已訂位',hours:'週二 11:00–21:00',mapUrl:'https://maps.google.com/?q=test'};
const day5 = {ids:['spot-2'],notes:{'spot-2':'16:00'},reminders:{'spot-2':'已預約'}};
const dateRange = {departureDate:'2026-12-29',returnDate:'2027-01-02'};
const extended = {...tripData,title:'下一趟旅行',customItems:[custom],deletedItemIds:['spot-4'],day5,dateRange};
assert.equal((await save(extended,1,{from:'https://other.example'})).status,403);
assert.equal((await save(extended,1)).status,200);
assert.deepEqual((await (await send(path,{cookie})).json()).tripData.day5,day5);
const persistedPlaceData = await (await send(path,{cookie})).json();
assert.equal(persistedPlaceData.supportsPlaceHours,true);
assert.equal(persistedPlaceData.tripData.customItems[0].hours,custom.hours);
const storedPlace = db.prepare("SELECT json_extract(payload, '$.customItems[0].hours') AS hours FROM itineraries WHERE id = ?").get(id);
assert.equal(storedPlace.hours,custom.hours);
assert.equal((await save(extended,1)).status,409);
for (const change of [{mapUrl:'javascript:alert(1)'},{name:''},{id:'spot-1'},{type:'invalid'}]) {
  assert.equal((await save({...extended,customItems:[{...custom,...change}]},2)).status,400);
}
assert.equal((await save({...extended,dateRange:{...dateRange,returnDate:'2026-12-28'}},2)).status,400);
const stays = [
  {name:'第一間住宿',address:'測試地址',checkIn:'2026-12-29T15:00',checkOut:'2026-12-31T11:00'},
  {name:'第二間住宿',address:'',mapUrl:'https://maps.app.goo.gl/example',checkIn:'2026-12-31T15:00',checkOut:'2027-01-02T11:00'}
];
assert.equal((await save({...extended,stays:[stays[0],{...stays[1],mapUrl:'javascript:alert(1)'}]},2)).status,400);
const {hours: omittedHours, ...olderClientPlace} = custom;
assert.equal((await save({...extended,customItems:[{...olderClientPlace,name:'更新店名'}]},2)).status,200);
assert.equal((await (await send(path,{cookie})).json()).tripData.customItems[0].hours,omittedHours);
const shortened = {...extended,stays,customItems:[],'date-2027-01-02':day5,dateRange:{...dateRange,returnDate:dateRange.departureDate}};
assert.equal((await save(shortened,3)).status,200);
assert.deepEqual((await (await send(path,{cookie})).json()).tripData,shortened);

db.prepare("UPDATE itineraries SET payload = json_set(payload, '$.editLock', json('{\"digest\":\"old\"}')) WHERE id = ?").run(id);
const coverPath = '/api/trip-share?mode=cover&trip=' + id;
assert.equal((await send(coverPath,{method:'POST',body:{cover:'01'}})).status,404);
assert.equal((await send(coverPath,{method:'POST',cookie,body:{cover:'05'}})).status,400);
const photo = 'data:image/jpeg;base64,/9j/' + 'AQID'.repeat(19992) + '/9k=';
assert.equal((await send(coverPath,{method:'POST',cookie,body:{cover:photo}})).status,200);
assert.equal((await (await send('/api/trips',{cookie})).json()).trips.find(t => t.id === id).cover,photo);
assert.equal((await send(coverPath,{method:'POST',cookie,body:{cover:''}})).status,200);
assert.equal((await send(coverPath,{method:'POST',cookie,body:{cover:'02'}})).status,200);
assert.equal((await (await send('/api/trips',{cookie})).json()).trips.find(t => t.id === id).cover,'02');
const share = await send('/api/trip-share?mode=view&trip=' + id,{method:'POST',cookie});
assert.equal(share.status,200);
assert.equal((await send('/api/trip-share?mode=public&trip=' + id,{method:'POST',cookie})).status,200);
const copyPath = listUrl + '?copy=1&trip=' + id;
assert.equal((await send(copyPath,{method:'POST',cookie,from:'https://other.example'})).status,403);
const copied = await send(copyPath,{method:'POST',cookie});
assert.equal(copied.status,201);
const {id:copyId} = await copied.json();
assert.notEqual(copyId,id);
const copy = await (await send('/api/itinerary?trip=' + copyId,{cookie})).json();
assert.equal(copy.canEdit,true);
assert.equal(copy.visibility,'private');
assert.equal(copy.revision,1);
assert.deepEqual(copy.tripData,{...shortened,title:shortened.title + '（副本）'});
const copiedPayload = JSON.parse(db.prepare('SELECT payload FROM itineraries WHERE id = ?').get(copyId).payload);
assert.equal(copiedPayload.accountId,account.id);
assert.equal(copiedPayload.share,undefined);
assert.equal(copiedPayload.editLock,undefined);
assert.equal((await send(path,{method:'DELETE',cookie})).status,204);
assert.equal((await send(copyPath,{method:'POST',cookie})).status,404);
assert.equal((await save(shortened,3)).status,409);
console.log('Passed: creator editing, validation, revision conflicts, independent private copies and soft deletion.');
