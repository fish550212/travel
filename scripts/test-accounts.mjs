import assert from 'node:assert/strict';
import {createHash, pbkdf2Sync} from 'node:crypto';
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
const origin = 'https://staging.example';
function send(path, {method = 'GET', cookie, token, body, from = origin} = {}) {
  const headers = new Headers({Origin:from});
  if (cookie) headers.set('Cookie', cookie);
  if (token) headers.set('X-Trip-Share', token);
  return api(new Request(origin + path, {method,headers,body:body && JSON.stringify(body)}),
    env, {includeExample:false});
}
const password = 'test1234';
const nativeFetch = globalThis.fetch;
let registrationLink;
env.YILAN_RESEND_API_KEY = 'test-key';
env.YILAN_RESET_FROM = 'reset@example.test';
globalThis.fetch = async (url, request) => {
  assert.equal(url,'https://api.resend.com/emails');
  registrationLink = new URL(JSON.parse(request.body).text.split('\n').at(-1));
  return Response.json({id:'verification-message'});
};
const shortPassword = await send('/api/account', {method:'POST',body:{
  action:'login',email:'short@example.test',password:'test1'
}});
assert.equal(shortPassword.status,400);
async function signIn(action, email) {
  let response;
  if (action === 'register') {
    const registration = {action,email,password,displayName:'  Test Traveler  '};
    assert.equal((await send('/api/account',{method:'POST',body:registration})).status,202);
    const firstLink = registrationLink;
    const pending = await send('/api/account',{method:'POST',body:registration});
    assert.equal(pending.status,409);
    assert.equal((await pending.json()).error,'Verification already requested');
    assert.equal(registrationLink,firstLink);
    assert.equal((await send('/api/account',{method:'POST',body:{action:'login',email,password}})).status,401);
    const token = new URLSearchParams(registrationLink.hash.slice(1)).get('verify');
    const body = {action:'verify',token,password};
    const invalidPassword = await send('/api/account',{method:'POST',body:{...body,password:'wrong12'}});
    assert.equal(invalidPassword.status,401);
    assert.equal(invalidPassword.headers.has('Set-Cookie'),false);
    response = await send('/api/account',{method:'POST',body});
    assert.equal(response.status,201);
    const replay = await send('/api/account',{method:'POST',body});
    assert.equal(replay.status,410);
    assert.equal(replay.headers.has('Set-Cookie'),false);
    const duplicate = await send('/api/account',{method:'POST',body:{...registration,email:email.toUpperCase()}});
    assert.equal(duplicate.status,409);
    assert.equal((await duplicate.json()).error,'Email already registered');
    assert.equal(registrationLink,firstLink);
  } else {
    response = await send('/api/account', {method:'POST',body:{action:'login',email,password}});
    assert.equal(response.status,200);
  }
  const {account} = await response.json();
  assert.equal(account.displayName,'Test Traveler');
  const cookie = response.headers.get('Set-Cookie');
  assert.match(cookie, /HttpOnly; SameSite=Lax; Max-Age=604800; Secure/);
  const session = cookie.split(';')[0];
  assert.deepEqual((await (await send('/api/account',{cookie:session})).json()).account,account);
  return session;
}
const owner = await signIn('register','owner@example.test');
const other = await signIn('register','other@example.test');
{
  assert.equal((await send('/api/food')).status,401);
  const read = async cookie => (await send('/api/food',{cookie})).json();
  const list = await read(owner);
  const item = {restaurant:'麵店',city:'臺北市',area:'大安區',address:'',category:'',rating:'4.5',
    status:'沒吃過',hours:'',photo:'',note:'',mapUrl:'https://maps.google.com/'};
  const write = cookie => send('/api/food',{cookie,method:'PUT',body:{...list,items:[item]}});
  assert.equal((await write(owner)).status,200);
  assert.equal((await write(owner)).status,409);
  assert.equal((await write(other)).status,400);
  assert.deepEqual((await read(owner)).items,[item]);
  assert.deepEqual((await read(other)).items,[]);
  const uploaded = await send('/api/food',{cookie:owner,method:'PUT',body:{...list,revision:1,
    items:[{...item,photo:'data:image/jpeg;base64,/9j/2Q=='}]}});
  assert.equal(uploaded.status,200);
  const photo = (await uploaded.json()).photo;
  const link = '/api/food?photo='+photo.slice(6);
  assert.equal((await read(owner)).items[0].photo,photo);
  assert.equal((await send(link,{cookie:owner})).headers.get('Content-Type'),'image/jpeg');
  assert.equal((await send(link,{cookie:other})).status,404);
  assert.equal((await send('/api/food',{cookie:owner,method:'PUT',body:{...list,revision:2}})).status,200);
  assert.equal((await send(link,{cookie:owner})).status,404);
}
const login = await signIn('login','OWNER@example.test');
for (const remember of [false,true]) {
  const response = await send('/api/account',{method:'POST',body:{action:'login',email:'owner@example.test',password,remember}});
  assert.equal(response.status,200);
  const cookie = response.headers.get('Set-Cookie');
  assert.match(cookie,/HttpOnly; SameSite=Lax/);
  assert.match(cookie,/; Secure$/);
  assert.equal(cookie.includes('Max-Age='),remember);
  if (remember) assert.match(cookie,/Max-Age=604800/);
  const session = cookie.split(';')[0];
  assert.equal((await (await send('/api/account',{cookie:session})).json()).account.email,'owner@example.test');
}

const mapUrl = 'https://maps.app.goo.gl/example';
let mapLookups = 0;
const requestMapPreview = cookie => api(new Request(origin + '/api/maps-preview?url=' + encodeURIComponent(mapUrl),
  {headers:cookie ? {Cookie:cookie} : {}}),env,{mapsPreview(url) {
    assert.equal(url.searchParams.get('url'),mapUrl);
    mapLookups++;
    return Response.json({name:'Test place'});
  }});
const realMapNow = Date.now;
let mapNow = realMapNow();
Date.now = () => mapNow;
try {
  assert.equal((await requestMapPreview()).status,401);
  assert.equal(mapLookups,0);
  const allowed = await Promise.all(Array.from({length:15}, () => requestMapPreview(owner)));
  assert.ok(allowed.every(response => response.status === 200));
  assert.deepEqual(await allowed[0].json(),{name:'Test place'});
  const limited = await requestMapPreview(login);
  assert.equal(limited.status,429);
  assert.equal(limited.headers.get('Retry-After'),'60');
  assert.equal(mapLookups,15);
  assert.equal((await requestMapPreview(other)).status,200);
  mapNow += 60_000;
  assert.equal((await requestMapPreview(owner)).status,200);
  mapNow += 8 * 24 * 60 * 60 * 1000;
  assert.equal((await requestMapPreview(owner)).status,401);
  assert.equal(mapLookups,17);
} finally {
  Date.now = realMapNow;
}

assert.equal((await send('/api/account',{method:'POST',cookie:login,from:'https://other.example',
  body:{action:'logout'}})).status,403);
assert.equal((await send('/api/trips',{method:'POST'})).status,403);
const {id} = await (await send('/api/trips',{method:'POST',cookie:login})).json();
const trip = '/api/itinerary?trip=' + id;
const share = mode => '/api/trip-share?trip=' + id + '&mode=' + mode;
assert.equal((await (await send('/api/trips',{cookie:owner})).json()).trips.length,1);
assert.equal((await (await send('/api/trips',{cookie:other})).json()).trips.length,0);
assert.equal((await (await send('/api/trips')).json()).trips.length,0);
assert.equal((await send(trip)).status,401);
assert.equal((await send(trip,{cookie:other})).status,404);
assert.equal((await send('/api/trips?copy=1&trip=' + id,{method:'POST',cookie:other})).status,404);
assert.equal((await send(share('edit'),{method:'POST',cookie:other})).status,404);

const beforeShare = await (await send(trip,{cookie:owner})).json();
const {token:view} = await (await send(share('view'),{method:'POST',cookie:owner})).json();
const guestView = await send(trip,{token:view});
assert.equal(guestView.status,200);
const guestTrip = await guestView.json();
assert.equal(guestTrip.visibility,'private');
assert.equal(guestTrip.canEdit,false);
assert.deepEqual(guestTrip.tripData,beforeShare.tripData);
assert.equal((await send(trip)).status,401);
assert.equal((await (await send('/api/trips')).json()).trips.length,0);
assert.equal((await send(trip,{method:'PUT',token:view,body:guestTrip})).status,403);
assert.equal((await send(trip,{method:'DELETE',token:view})).status,403);
assert.equal((await send('/api/trips?copy=1&trip=' + id,{method:'POST',token:view})).status,403);
const {tripData,revision,canEdit,visibility} = await (await send(trip,{token:view,cookie:other})).json();
assert.equal(visibility,'private');
assert.equal(canEdit,false);
assert.equal((await (await send(trip,{cookie:owner,token:view})).json()).canEdit,false);
assert.equal((await (await send(trip,{cookie:owner})).json()).canEdit,true);
assert.equal((await send(trip,{cookie:other})).status,200);
const ownerShareList = await (await send('/api/trips',{cookie:owner})).json();
assert.equal(ownerShareList.trips[0].hasShare,true);
const sharedList = await (await send('/api/trips',{cookie:other})).json();
assert.equal('hasShare' in sharedList.trips[0],false);
assert.deepEqual(sharedList.trips.map(item => [item.id,item.canManage]),[[id,false]]);
assert.equal(revision,beforeShare.revision);
assert.equal('accountId' in tripData || 'share' in tripData,false);
assert.equal((await send(trip,{method:'PUT',cookie:other,token:view,body:{tripData,revision}})).status,403);

assert.equal((await send(share('edit'),{method:'POST',cookie:owner})).status,400);
assert.equal((await (await send(share('view'),{method:'POST',cookie:owner})).json()).token,view);
assert.equal((await send(share('revoke'),{method:'POST',cookie:owner})).status,200);
const {token:edit} = await (await send(share('view'),{method:'POST',cookie:owner})).json();
db.prepare("UPDATE itineraries SET payload = json_set(payload, '$.share.mode', 'edit') WHERE id = ?").run(id);
assert.equal((await send(trip,{token:view})).status,404);
assert.equal((await send(trip,{token:view,cookie:other})).status,404);
assert.equal((await (await send('/api/trips',{cookie:other})).json()).trips.length,0);
const formerEditor = await (await send(trip,{token:edit,cookie:other})).json();
assert.equal(formerEditor.canEdit,false);
assert.equal(formerEditor.revision,beforeShare.revision);
assert.equal((await send(trip,{method:'DELETE',token:edit,cookie:other})).status,403);
assert.equal((await send(trip,{method:'PUT',token:edit,cookie:other,body:{tripData,revision}})).status,403);
assert.equal((await send(trip,{method:'PUT',cookie:other,body:{tripData,revision}})).status,403);
const copyPath = '/api/trips?copy=1&trip=' + id;
assert.equal((await send(trip,{method:'PUT',cookie:owner,
  body:{tripData:{...tripData,title:'Updated by creator'},revision}})).status,200);
assert.equal((await (await send(trip,{token:edit,cookie:other})).json()).tripData.title,'Updated by creator');
assert.equal((await send(share('public'),{method:'POST',cookie:other})).status,404);
assert.equal((await send(share('public'),{method:'POST',cookie:owner})).status,200);
const publicTrip = await (await send(trip)).json();
assert.equal(publicTrip.visibility,'public');
assert.equal(publicTrip.canEdit,false);
assert.equal(publicTrip.revision,formerEditor.revision + 1);
const publicList = await (await send('/api/trips')).json();
assert.equal(publicList.trips.length,1);
assert.equal(publicList.trips[0].canManage,false);
assert.equal((await send(trip,{method:'DELETE'})).status,403);
assert.equal((await send(trip,{method:'PUT',body:{tripData,revision}})).status,403);
assert.equal((await send(copyPath,{method:'POST'})).status,403);
const unrelated = await signIn('register','unrelated@example.test');
const unrelatedList = await (await send('/api/trips',{cookie:unrelated})).json();
assert.deepEqual(unrelatedList.trips.map(item => [item.id,item.canManage,item.visibility]),[[id,false,'public']]);
assert.equal((await (await send(trip,{cookie:unrelated})).json()).canEdit,false);
assert.equal((await send(trip,{method:'DELETE',cookie:unrelated})).status,403);
assert.equal((await send(trip,{method:'PUT',cookie:unrelated,body:{tripData,revision}})).status,403);
assert.equal((await send(copyPath,{method:'POST',cookie:unrelated})).status,404);
assert.equal((await send(trip,{token:view})).status,404);
assert.equal((await send(trip,{token:edit})).status,200);
assert.equal((await send(share('private'),{method:'POST',cookie:owner})).status,200);
assert.equal((await send(trip)).status,401);
assert.equal((await send(trip,{token:edit})).status,200);
assert.equal((await send(share('public'),{method:'POST',cookie:owner})).status,200);
assert.equal((await send(share('revoke'),{method:'POST',cookie:owner})).status,200);
assert.equal((await send(trip,{token:edit})).status,404);
assert.equal((await send(trip,{token:edit,cookie:owner})).status,404);
assert.equal((await send(trip,{token:edit,cookie:other})).status,404);
assert.equal((await send(trip)).status,200);
assert.deepEqual((await (await send('/api/trips',{cookie:other})).json()).trips.map(item => item.id),[id]);
assert.equal((await send(share('private'),{method:'POST',cookie:owner})).status,200);
assert.equal((await send(trip)).status,401);
assert.equal((await (await send('/api/trips')).json()).trips.length,0);
assert.equal((await send(share('revoke'),{method:'POST',cookie:owner})).status,200);
assert.equal((await (await send('/api/trips',{cookie:owner})).json()).trips[0].hasShare,false);
assert.equal((await send(trip,{token:edit,cookie:other})).status,404);
assert.equal((await send(trip,{cookie:other})).status,404);
assert.equal((await (await send('/api/trips',{cookie:other})).json()).trips.length,0);
const {token:beforeOwnerOnly} = await (await send(share('view'),{method:'POST',cookie:owner})).json();
assert.equal((await send(trip,{token:beforeOwnerOnly,cookie:other})).status,200);
assert.equal((await send(share('owner'),{method:'POST',cookie:other})).status,404);
assert.equal((await send(share('owner'),{method:'POST',cookie:owner})).status,200);
const ownerOnlyList = await (await send('/api/trips',{cookie:owner})).json();
assert.equal(ownerOnlyList.trips[0].visibility,'owner');
assert.equal(ownerOnlyList.trips[0].hasShare,false);
assert.equal((await send(trip)).status,404);
assert.equal((await send(trip,{token:beforeOwnerOnly})).status,404);
assert.equal((await send(trip,{cookie:other})).status,404);
assert.equal((await send(trip,{token:beforeOwnerOnly,cookie:other})).status,404);
assert.equal((await send(trip,{cookie:owner})).status,200);
assert.equal((await send(share('view'),{method:'POST',cookie:owner})).status,403);
assert.equal((await send(share('edit'),{method:'POST',cookie:owner})).status,400);
assert.equal((await (await send('/api/trips',{cookie:other})).json()).trips.length,0);
assert.equal((await send(share('private'),{method:'POST',cookie:owner})).status,200);
assert.equal((await send(trip,{token:beforeOwnerOnly,cookie:other})).status,404);
assert.equal((await send('/api/account',{method:'POST',cookie:login,body:{action:'logout'}})).status,200);
assert.equal((await (await send('/api/account',{cookie:login})).json()).account,null);
assert.equal((await send(trip,{method:'DELETE',cookie:owner})).status,204);
assert.equal((await send(trip,{cookie:owner})).status,410);
assert.equal((await send(trip,{method:'PUT',cookie:owner,body:{tripData,revision:publicTrip.revision}})).status,409);
assert.equal((await (await send('/api/trips',{cookie:owner})).json()).trips.length,0);
const {account:ownerAccount} = await (await send('/api/account',{cookie:owner})).json();
db.prepare('INSERT INTO itineraries (id,payload,revision) VALUES (?,?,1)').run('owner-itinerary',
  JSON.stringify({title:'Legacy trip', accountId:ownerAccount.id, visibility:'public'}));
const legacyList = await (await send('/api/trips',{cookie:owner})).json();
assert.deepEqual(legacyList.trips.map(item => [item.id,item.canManage,item.visibility]),[[null,true,'public']]);
const publicLegacyList = await (await send('/api/trips',{cookie:unrelated})).json();
assert.deepEqual(publicLegacyList.trips.map(item => [item.id,item.canManage,item.visibility]),[[null,false,'public']]);
assert.equal((await send('/api/trip-share?mode=private',{method:'POST',cookie:owner})).status,200);
assert.equal((await send('/api/itinerary')).status,401);
assert.equal((await send('/api/itinerary',{cookie:owner})).status,200);
const resetPath = '/api/account';
const requestReset = email => send(resetPath,{method:'POST',body:{action:'reset',email}});
const setPassword = (token,password) => send(resetPath,{method:'POST',body:{action:'new-password',token,password}});
delete env.YILAN_RESEND_API_KEY;
assert.equal((await requestReset('owner@example.test')).status,503);
env.YILAN_RESEND_API_KEY = 'test-key';
env.YILAN_RESET_FROM = 'reset@example.test';
const messages = [];
let rejectMail = false;
globalThis.fetch = async (url, request) => {
  assert.equal(url,'https://api.resend.com/emails');
  assert.equal(request.headers.Authorization,'Bearer test-key');
  messages.push(JSON.parse(request.body));
  return rejectMail ? Response.json({}, {status:503}) : Response.json({id:'test-message'});
};
try {
  const unknown = await requestReset('unknown@example.test');
  assert.equal(unknown.status,404);
  assert.deepEqual(await unknown.json(),{error:'Account not found'});
  assert.equal(messages.length,0);
  const request = await requestReset('OWNER@example.test');
  assert.equal(request.status,202);
  assert.deepEqual(await request.json(),{accepted:true});
  assert.equal(messages.length,1);
  assert.deepEqual(messages[0].to,['owner@example.test']);
  const link = new URL(messages[0].text.split('\n').at(-1));
  assert.equal(link.origin,origin);
  const token = new URLSearchParams(link.hash.slice(1)).get('reset');
  assert.match(token,/^[0-9a-f-]{72}$/);
  assert.equal((await requestReset('owner@example.test')).status,429);
  assert.equal(messages.length,1);
  assert.equal((await setPassword(token,'short')).status,400);
  assert.equal((await setPassword(crypto.randomUUID() + crypto.randomUUID(),'new12345')).status,410);
  const attempts = await Promise.all([setPassword(token,'new12345'),setPassword(token,'new12345')]);
  assert.deepEqual(attempts.map(response => response.status).sort(),[200,410]);
  const completedReset = attempts.find(response => response.ok);
  assert.deepEqual(await completedReset.json(),{account:null,email:'owner@example.test'});
  assert.equal(completedReset.headers.get('Cache-Control'),'no-store');
  assert.equal((await (await send(resetPath,{cookie:owner})).json()).account,null);
  assert.equal((await send(resetPath,{method:'POST',body:{action:'login',email:'owner@example.test',password}})).status,401);
  const fresh = await send(resetPath,{method:'POST',body:{action:'login',email:'owner@example.test',password:'new12345'}});
  assert.equal(fresh.status,200);
  assert.equal((await fresh.json()).account.id,ownerAccount.id);
  assert.equal((await requestReset('other@example.test')).status,202);
  const expiredLink = new URL(messages[1].text.split('\n').at(-1));
  const expiredToken = new URLSearchParams(expiredLink.hash.slice(1)).get('reset');
  db.prepare("UPDATE itineraries SET payload = json_set(payload, '$.reset.expires', 0) WHERE json_extract(payload, '$.account.email') = ?")
    .run('other@example.test');
  assert.equal((await setPassword(expiredToken,'new12345')).status,410);
  rejectMail = true;
  assert.equal((await requestReset('other@example.test')).status,503);
  rejectMail = false;
  assert.equal((await requestReset('other@example.test')).status,202);
  assert.equal((await requestReset('other@example.test')).status,429);
  const freshCookie = fresh.headers.get('Set-Cookie').split(';')[0];
  const change = currentPassword => send(resetPath,{method:'POST',cookie:freshCookie,body:{
    action:'change-password',currentPassword,password:'new45678'
  }});
  assert.equal((await change('wrong12')).status,401);
  assert.equal((await change('new12345')).status,200);
  assert.equal((await (await send(resetPath,{cookie:freshCookie})).json()).account,null);
  assert.equal((await send(resetPath,{method:'POST',body:{action:'login',email:'owner@example.test',password:'new45678'}})).status,200);
  const realNow = Date.now;
  const fixedNow = realNow();
  Date.now = () => fixedNow;
  try {
    const attempt = (email,password) => send(resetPath,{method:'POST',body:{action:'login',email,password}});
    for (let retry = 0; retry < 10; retry++) {
      assert.equal((await attempt('limited@example.test','wrong12')).status,401);
    }
    assert.equal((await attempt('LIMITED@example.test','wrong12')).status,429);
    assert.equal((await attempt('owner@example.test','new45678')).status,200);
  } finally {
    Date.now = realNow;
  }
} finally {
  globalThis.fetch = nativeFetch;
}

const adminPath = '/api/admin/accounts';
const adminEmail = 'fish550212@gmail.com';
const accountKey = email => 'account:' + createHash('sha256').update(email).digest('hex');
const insertAccount = db.prepare('INSERT INTO itineraries (id,payload) VALUES (?,?)');
const adminRecord = JSON.parse(db.prepare('SELECT payload FROM itineraries WHERE id = ?')
  .get(accountKey('other@example.test')).payload);
delete adminRecord.reset;
adminRecord.account = {...adminRecord.account,id:crypto.randomUUID(),email:adminEmail};
insertAccount.run(accountKey(adminEmail),JSON.stringify(adminRecord));
const admin = await signIn('login',adminEmail);
assert.equal((await send(adminPath)).status,403);
assert.equal((await send(adminPath,{cookie:other})).status,403);
assert.equal((await (await send('/api/trips',{cookie:admin})).json()).canManageAccounts,true);
assert.equal((await (await send('/api/trips',{cookie:other})).json()).canManageAccounts,false);
for (let i = 1; i <= 7; i++) {
  const email = `pagination-${i}@example.test`;
  insertAccount.run(accountKey(email),JSON.stringify({account:{id:crypto.randomUUID(),email,displayName:'Pagination test'}}));
}
const firstPage = await (await send(adminPath,{cookie:admin})).json();
const secondPage = await (await send(adminPath + '?page=2',{cookie:admin})).json();
assert.equal(firstPage.total,11);
assert.equal(firstPage.pageCount,2);
assert.equal(firstPage.accounts.length,10);
assert.equal(secondPage.accounts.length,1);
assert.equal(new Set([...firstPage.accounts,...secondPage.accounts].map(account => account.email)).size,11);
for (const account of [...firstPage.accounts,...secondPage.accounts]) {
  assert.deepEqual(Object.keys(account).sort(),['displayName','email','id']);
}
const updateAccount = (cookie,body,from) => send(adminPath,{method:'POST',cookie,body,from});
const changeOwnName = (cookie,displayName) => send('/api/account',{
  method:'POST',cookie,body:{action:'change-name',displayName,email:adminEmail}
});
assert.equal((await changeOwnName(undefined,'Personal Name')).status,403);
assert.equal((await changeOwnName(other,'  ')).status,400);
assert.equal((await changeOwnName(other,'x'.repeat(51))).status,400);
const ownName = await changeOwnName(other,'  Personal Name  ');
assert.equal(ownName.status,200);
assert.equal(ownName.headers.has('Set-Cookie'),false);
assert.equal((await (await send('/api/account',{cookie:other})).json()).account.displayName,'Personal Name');
assert.equal((await (await send('/api/account',{cookie:admin})).json()).account.displayName,'Test Traveler');
const updateOther = {email:'other@example.test',displayName:' Renamed Traveler '};
assert.equal((await updateAccount(other,updateOther)).status,403);
assert.equal((await updateAccount(admin,updateOther,'https://other.example')).status,403);
assert.equal((await updateAccount(admin,{...updateOther,displayName:'  '})).status,400);
assert.equal((await updateAccount(admin,{...updateOther,password:'short'})).status,400);
assert.equal((await updateAccount(admin,{...updateOther,email:'missing@example.test'})).status,404);
assert.equal((await updateAccount(admin,updateOther)).status,200);
assert.equal((await (await send('/api/account',{cookie:other})).json()).account.displayName,'Renamed Traveler');
assert.equal((await updateAccount(admin,{...updateOther,password:'Changed123'})).status,200);
assert.equal((await (await send('/api/account',{cookie:other})).json()).account,null);
const loginOther = password => send('/api/account',{method:'POST',body:{action:'login',email:updateOther.email,password}});
assert.equal((await loginOther(password)).status,401);
const otherLogin = await loginOther('Changed123');
assert.equal(otherLogin.status,200);
const otherSession = otherLogin.headers.get('Set-Cookie').split(';')[0];
const otherTrip = await (await send('/api/trips',{method:'POST',cookie:otherSession})).json();
assert.equal((await send('/api/trip-share?mode=public&trip=' + otherTrip.id,
  {method:'POST',cookie:otherSession})).status,200);
const deleteAccount = (cookie,body,from) => send(adminPath,{method:'DELETE',cookie,body,from});
const target = firstPage.accounts.find(account => account.email === updateOther.email);
assert.equal((await deleteAccount(otherSession,target)).status,403);
assert.equal((await deleteAccount(admin,target,'https://other.example')).status,403);
assert.equal((await deleteAccount(admin,{...target,id:crypto.randomUUID()})).status,404);
const deletion = await deleteAccount(admin,target);
assert.equal(deletion.status,200);
assert.deepEqual(await deletion.json(),{signInAgain:false});
assert.equal((await deleteAccount(admin,target)).status,404);
assert.equal((await (await send('/api/account',{cookie:otherSession})).json()).account,null);
assert.equal((await loginOther('Changed123')).status,401);
assert.equal((await send('/api/itinerary?trip=' + otherTrip.id)).status,200);
const remaining = await (await send(adminPath + '?page=2',{cookie:admin})).json();
assert.equal(remaining.total,10);
assert.equal(remaining.page,1);

const newAccount = {action:'create',email:'ADMIN-CREATED@example.test',displayName:'  New Traveler  ',password:'Initial123'};
assert.equal((await updateAccount(undefined,newAccount)).status,403);
assert.equal((await updateAccount(admin,newAccount,'https://other.example')).status,403);
assert.equal((await updateAccount(admin,{...newAccount,password:undefined})).status,400);
assert.equal((await updateAccount(admin,{...newAccount,email:adminEmail})).status,409);
const creations = await Promise.all([updateAccount(admin,newAccount),updateAccount(admin,newAccount)]);
assert.deepEqual(creations.map(response => response.status).sort(),[201,409]);
const createdAccount = (await creations.find(response => response.status === 201).json()).account;
assert.equal(createdAccount.email,'admin-created@example.test');
assert.equal(createdAccount.displayName,'New Traveler');
const createdLogin = await send('/api/account',{method:'POST',body:{
  action:'login',email:newAccount.email,password:newAccount.password
}});
assert.equal(createdLogin.status,200);
assert.deepEqual((await createdLogin.json()).account,createdAccount);
assert.equal((await send(adminPath,{cookie:createdLogin.headers.get('Set-Cookie').split(';')[0]})).status,403);

const collaboratorCookie = unrelated;
const observerCookie = createdLogin.headers.get('Set-Cookie').split(';')[0];
const collaboration = await send('/api/trips',{method:'POST',cookie:admin});
assert.equal(collaboration.status,201);
const {id:collaborationId} = await collaboration.json();
const collaborationPath = '/api/itinerary?trip=' + collaborationId;
const copyCollaboration = cookie => send('/api/trips?copy=1&trip=' + collaborationId,{method:'POST',cookie});
const collaborationShare = mode => '/api/trip-share?trip=' + collaborationId + '&mode=' + mode;
const changeCollaboration = (mode,body,cookie = admin) =>
  send(collaborationShare(mode),{method:'POST',cookie,body});
const invite = email => changeCollaboration('invite',{email});
assert.equal((await invite('unrelated@example.test')).status,409);
const [firstShare, simultaneousShare] = await Promise.all([changeCollaboration('view'),changeCollaboration('view')])
  .then(responses => Promise.all(responses.map(response => response.json())));
assert.equal(typeof firstShare.token,'string');
assert.deepEqual(firstShare,simultaneousShare);
assert.equal((await invite('unregistered@example.test')).status,404);
assert.equal((await changeCollaboration('invite',{email:newAccount.email},collaboratorCookie)).status,404);
assert.equal((await invite('UNRELATED@example.test')).status,200);
assert.equal((await invite('unrelated@example.test')).status,200);
const editorList = await (await send(collaborationShare('editors'),{cookie:admin})).json();
assert.equal(editorList.editors.length,1);
assert.equal(editorList.editors[0].email,'unrelated@example.test');
assert.equal((await send(collaborationShare('editors'),{cookie:collaboratorCookie})).status,404);
assert.deepEqual(await (await send(collaborationShare('link'),{cookie:admin})).json(),firstShare);
assert.deepEqual(await (await send(collaborationShare('link'),{cookie:collaboratorCookie})).json(),firstShare);
assert.equal((await send(collaborationShare('link'),{cookie:observerCookie})).status,404);
assert.equal((await send(collaborationShare('link'))).status,404);
assert.equal((await changeCollaboration('revoke',undefined,collaboratorCookie)).status,404);
const sharedTrips = await (await send('/api/trips',{cookie:collaboratorCookie})).json();
const invitedTrip = sharedTrips.trips.find(item => item.id === collaborationId);
assert.deepEqual([invitedTrip.shared,invitedTrip.canEdit,invitedTrip.canManage],[true,true,false]);
assert.equal((await send(collaborationPath,{cookie:observerCookie})).status,404);
assert.equal((await (await send(collaborationPath,{token:firstShare.token})).json()).canEdit,false);
const editorTrip = await (await send(collaborationPath,{cookie:collaboratorCookie,token:firstShare.token})).json();
assert.equal(editorTrip.canEdit,true);
assert.equal(editorTrip.ownsTrip,false);
assert.equal('editors' in editorTrip.tripData,false);
assert.equal((await send(collaborationPath,{method:'DELETE',cookie:collaboratorCookie})).status,403);
const editorChanges = {revision:editorTrip.revision,tripData:{...editorTrip.tripData,title:'Shared itinerary',
  reminder:'帶雨傘',stays:[{name:'住宿',address:'測試地址',checkIn:'2026-12-12T15:00',checkOut:'2026-12-13T11:00'}]}};
assert.equal((await send(collaborationPath,{method:'PUT',cookie:collaboratorCookie,body:editorChanges})).status,200);
assert.equal((await send(collaborationPath,{method:'PUT',cookie:admin,body:editorChanges})).status,409);
assert.equal((await (await send(collaborationPath,{cookie:admin})).json()).tripData.title,'Shared itinerary');
assert.equal((await copyCollaboration(observerCookie)).status,404);
const readOnlyShare = await send(collaborationPath,{cookie:observerCookie,token:firstShare.token});
assert.equal(readOnlyShare.status,200);
assert.equal((await readOnlyShare.json()).canEdit,false);
const independentCopies = [];
for (const cookie of [collaboratorCookie, observerCookie]) {
  const response = await copyCollaboration(cookie);
  assert.equal(response.status,201);
  const {id:copyId} = await response.json();
  const path = '/api/itinerary?trip=' + copyId;
  const copy = await (await send(path,{cookie})).json();
  assert.equal(copy.ownsTrip,true);
  assert.equal(copy.canEdit,true);
  assert.equal(copy.visibility,'private');
  assert.deepEqual(copy.tripData,{...editorChanges.tripData,title:'Shared itinerary（副本）'});
  const list = await (await send('/api/trips',{cookie})).json();
  assert.ok(list.trips.some(item => item.id === copyId && item.canManage && !item.hasShare));
  assert.equal((await send(path,{cookie:admin})).status,404);
  independentCopies.push({path,cookie,copy});
}
assert.equal((await changeCollaboration('public')).status,200);
const explorerLogin = await send('/api/account',{method:'POST',body:{action:'login',email:'owner@example.test',password:'new45678'}});
assert.equal(explorerLogin.status,200);
const explorerCookie = explorerLogin.headers.get('Set-Cookie').split(';')[0];
const explorerTrips = await (await send('/api/trips',{cookie:explorerCookie})).json();
const publicCollaboration = explorerTrips.trips.find(item => item.id === collaborationId);
assert.equal(publicCollaboration.visibility,'public');
assert.equal(publicCollaboration.shared,undefined);
assert.equal((await copyCollaboration(explorerCookie)).status,404);
assert.equal((await send(collaborationPath,{method:'PUT',cookie:observerCookie,body:editorChanges})).status,403);
assert.deepEqual(await (await changeCollaboration('view')).json(),firstShare);
assert.equal((await send(collaborationPath,{token:firstShare.token})).status,200);
db.prepare("UPDATE itineraries SET payload = json_remove(payload, '$.share.token') WHERE id = ?").run(collaborationId);
assert.deepEqual(await (await send(collaborationShare('link'),{cookie:admin})).json(),{hasShare:true,token:null});
assert.deepEqual(await (await changeCollaboration('view')).json(),{hasShare:true,token:null});
assert.equal((await send(collaborationPath,{token:firstShare.token})).status,200);
assert.deepEqual(await (await send(collaborationShare('link'),{cookie:collaboratorCookie})).json(),firstShare);
assert.equal((await (await send(collaborationPath,{cookie:collaboratorCookie})).json()).canEdit,true);
assert.equal((await changeCollaboration('remove-editor',{id:editorList.editors[0].id})).status,200);
assert.equal((await (await send(collaborationPath,{cookie:collaboratorCookie})).json()).canEdit,false);
assert.equal((await invite('unrelated@example.test')).status,200);
assert.equal((await changeCollaboration('revoke')).status,200);
assert.deepEqual(await (await send(collaborationShare('editors'),{cookie:admin})).json(),{editors:[]});
assert.equal((await (await send(collaborationPath,{cookie:collaboratorCookie})).json()).canEdit,false);
assert.equal((await send(collaborationShare('link'),{cookie:collaboratorCookie})).status,404);
assert.equal((await send(collaborationPath,{token:firstShare.token})).status,404);
assert.deepEqual(await (await send(collaborationShare('link'),{cookie:admin})).json(),{hasShare:false,token:null});
assert.notEqual((await (await changeCollaboration('view')).json()).token,firstShare.token);
assert.equal((await changeCollaboration('owner')).status,200);
assert.equal((await copyCollaboration(collaboratorCookie)).status,404);
for (const {path,cookie,copy} of independentCopies) {
  assert.deepEqual(await (await send(path,{cookie})).json(),copy);
}
assert.equal((await send(collaborationPath,{method:'DELETE',cookie:admin})).status,204);
assert.equal((await copyCollaboration(collaboratorCookie)).status,404);
for (const {path,cookie,copy} of independentCopies) {
  assert.deepEqual(await (await send(path,{cookie})).json(),copy);
}

const selfUpdate = await updateAccount(admin,{email:adminEmail,displayName:'Admin',password:'AdminChanged123'});
assert.deepEqual(await selfUpdate.json(),{signInAgain:true});
assert.match(selfUpdate.headers.get('Set-Cookie'),/Max-Age=0/);
assert.equal((await send(adminPath,{cookie:admin})).status,403);
const freshAdmin = await send('/api/account',{method:'POST',body:{
  action:'login',email:adminEmail,password:'AdminChanged123'
}});
const freshAdminSession = freshAdmin.headers.get('Set-Cookie').split(';')[0];
const selfDeletion = await deleteAccount(freshAdminSession,{email:adminEmail,id:adminRecord.account.id});
assert.equal(selfDeletion.status,403);
assert.equal((await send(adminPath,{cookie:freshAdminSession})).status,200);
assert.equal((await send('/api/admin/passkey',{cookie:explorerCookie})).status,403);
assert.deepEqual(await (await send('/api/admin/passkey',{cookie:freshAdminSession})).json(),
  {enabled:false,sameSite:true,verified:false,pendingActivation:false});

for (const weakPassword of ['Short12','longpassword','12345678']) {
  const response = await send('/api/account',{method:'POST',body:{
    action:'register',email:'unsafe@example.test',displayName:'Unsafe password test',password:weakPassword
  }});
  assert.equal(response.status,400);
}
const legacyEmail = 'legacy-password@example.test';
const legacySalt = 'test-legacy-salt';
const legacyPassword = 'old123';
const legacyDigest = pbkdf2Sync(legacyPassword,legacySalt,100000,32,'sha256').toString('hex');
const legacyAccountId = accountKey(legacyEmail);
insertAccount.run(legacyAccountId,JSON.stringify({
  salt:legacySalt,digest:legacyDigest,account:{id:crypto.randomUUID(),email:legacyEmail,displayName:'Legacy password'}
}));
env.PASSWORD_HASH_ITERATIONS = 600000;
const legacyLogin = () => send('/api/account',{method:'POST',body:{action:'login',email:legacyEmail,password:legacyPassword}});
assert.equal((await legacyLogin()).status,200);
const upgraded = JSON.parse(db.prepare('SELECT payload FROM itineraries WHERE id = ?').get(legacyAccountId).payload);
assert.equal(upgraded.passwordIterations,600000);
assert.notEqual(upgraded.salt,legacySalt);
assert.equal(upgraded.digest,pbkdf2Sync(legacyPassword,upgraded.salt,600000,32,'sha256').toString('hex'));
assert.equal((await legacyLogin()).status,200);

db.close();
console.log('Passed account registration, login, logout, trip isolation, sharing, password reset and account administration.');
