const json = (body, status = 200) => Response.json(body, {status, headers: {'Cache-Control':'no-store'}});
const githubOrigin = 'https://fish550212.github.io';
const githubKeyId = 'github-editor-key';

async function keyDigest(key) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function accountPasswordDigest(password, salt) {
  const encode = value => new TextEncoder().encode(value);
  const key = await crypto.subtle.importKey('raw', encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({name:'PBKDF2',salt:encode(salt),iterations:100000,hash:'SHA-256'}, key, 256);
  return Array.from(new Uint8Array(bits), byte => byte.toString(16).padStart(2, '0')).join('');
}
const sessionCookie = 'yougo_session';
const sessionSeconds = 7 * 24 * 60 * 60;

function sessionId(request) {
  return request.headers.get('Cookie')?.match(/(?:^|;\s*)yougo_session=([a-f0-9-]{72})(?:;|$)/)?.[1];
}
async function accountKey(email) {
  return 'account:' + await keyDigest(email.toLowerCase());
}
async function belowAccountLimit(db, id, max) {
  const minute = String(Math.floor(Date.now() / 60000));
  const result = await db.prepare(`INSERT INTO itineraries (id,payload,revision) VALUES (?,?,1)
    ON CONFLICT(id) DO UPDATE SET revision = CASE WHEN payload = excluded.payload THEN revision + 1 ELSE 1 END,
    payload = excluded.payload WHERE payload <> excluded.payload OR revision < ?`).bind(id,minute,max).run();
  return !!result.meta.changes;
}
function validEmail(email) {
  return typeof email === 'string' && email.length <= 254 && /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(email);
}
function validAccountPassword(password) {
  return typeof password === 'string' && password.length >= 6 && password.length <= 128;
}
async function currentAccount(request, db) {
  const token = sessionId(request);
  if (!token) return null;
  const row = await db.prepare('SELECT payload FROM itineraries WHERE id = ?').bind('session:' + await keyDigest(token)).first();
  const session = row && JSON.parse(row.payload);
  if (!(session?.expires > Date.now())) return null;
  const record = await db.prepare('SELECT payload FROM itineraries WHERE id = ?').bind(await accountKey(session.account.email)).first();
  const stored = record && JSON.parse(record.payload);
  return stored?.account.id === session.account.id &&
    (stored.passwordVersion ?? null) === (session.passwordVersion ?? null) ? stored.account : null;
}
function accountCookie(url, token, seconds) {
  return `${sessionCookie}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${url.protocol === 'https:' ? '; Secure' : ''}`;
}
const resetDuration = 15 * 60 * 1000;

async function requestAccountReset(env, url, email) {
  if (!validEmail(email)) return json({error:'Invalid email'}, 400);
  if (!env.YILAN_RESEND_API_KEY || !env.YILAN_RESET_FROM) return json({error:'Email delivery unavailable'}, 503);
  const db = env.DB;
  if (!await belowAccountLimit(db, 'reset-rate', 10)) return json({error:'Too many attempts'}, 429);
  const id = await accountKey(email);
  const token = crypto.randomUUID() + crypto.randomUUID();
  const digest = await keyDigest(token);
  const now = Date.now();
  const updated = await db.prepare(`UPDATE itineraries SET payload = json_set(payload, '$.reset', json(?))
    WHERE id = ? AND coalesce(json_extract(payload, '$.reset.expires'), 0) <= ?`)
    .bind(JSON.stringify({digest,expires:now + resetDuration}),id,now + resetDuration - 60000).run();
  if (updated.meta.changes) {
    const link = new URL('/#reset=' + token, url.origin);
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method:'POST',
        headers:{Authorization:'Bearer ' + env.YILAN_RESEND_API_KEY,'Content-Type':'application/json'},
        signal:AbortSignal.timeout(8000),
        body:JSON.stringify({
          from:env.YILAN_RESET_FROM,to:[email.toLowerCase()],
          subject:'魚你同行｜重設密碼',
          text:'請在 15 分鐘內開啟以下連結設定新密碼。若你沒有提出申請，可忽略這封信。\n\n' + link.href
        })
      });
      if (!response.ok) throw new Error('Email provider rejected the request');
    } catch {
      await db.prepare(`UPDATE itineraries SET payload = json_remove(payload, '$.reset')
        WHERE id = ? AND json_extract(payload, '$.reset.digest') = ?`).bind(id,digest).run();
      console.error('Password reset email could not be sent');
    }
  }
  return json({accepted:true}, 202);
}

async function finishAccountReset(request, db, url, {token,password}) {
  if (!/^[a-f0-9-]{72}$/.test(typeof token === 'string' ? token : '') || !validAccountPassword(password)) {
    return json({error:'Invalid reset details'}, 400);
  }
  if (!await belowAccountLimit(db, 'reset-completion-rate', 30)) return json({error:'Too many attempts'}, 429);
  const digest = await keyDigest(token);
  const expired = () => json({error:'Reset link expired or invalid'}, 410);
  const row = await db.prepare(`SELECT id, payload FROM itineraries WHERE id LIKE 'account:%'
    AND json_extract(payload, '$.reset.digest') = ? AND json_extract(payload, '$.reset.expires') > ?`)
    .bind(digest,Date.now()).first();
  if (!row) return expired();
  const {account} = JSON.parse(row.payload);
  const salt = crypto.randomUUID();
  const next = {account,salt,digest:await accountPasswordDigest(password,salt),passwordVersion:crypto.randomUUID()};
  const updated = await db.prepare(`UPDATE itineraries SET payload = ? WHERE id = ?
    AND json_extract(payload, '$.reset.digest') = ? AND json_extract(payload, '$.reset.expires') > ?`)
    .bind(JSON.stringify(next),row.id,digest,Date.now()).run();
  if (!updated.meta.changes) return expired();
  const previous = sessionId(request);
  if (previous) await db.prepare('DELETE FROM itineraries WHERE id = ?').bind('session:' + await keyDigest(previous)).run();
  const response = json({account:null});
  response.headers.set('Set-Cookie', accountCookie(url, '', 0));
  return response;
}

async function accountRequest(request, env, url, origin, account) {
  const db = env.DB;
  if (request.method === 'GET') return json({account});
  if (request.method !== 'POST') return json({error:'Method not allowed'}, 405);
  if (origin !== url.origin) return json({error:'Invalid origin'}, 403);
  const text = await request.text();
  if (text.length > 2000) return json({error:'Too large'}, 413);
  let data;
  try { data = JSON.parse(text); } catch { return json({error:'Invalid JSON'}, 400); }
  if (data?.action === 'logout') {
    const token = sessionId(request);
    if (token) await db.prepare('DELETE FROM itineraries WHERE id = ?').bind('session:' + await keyDigest(token)).run();
    const response = json({account:null});
    response.headers.set('Set-Cookie', accountCookie(url, '', 0));
    return response;
  }
  if (data?.action === 'reset') return requestAccountReset(env, url, data.email);
  if (data?.action === 'new-password') return finishAccountReset(request, db, url, data);
  const {action, email, password, displayName} = data ?? {};
  if (!['login','register'].includes(action) || !validEmail(email) || !validAccountPassword(password)) {
    return json({error:'Invalid credentials'}, 400);
  }
  if (action === 'register' && (typeof displayName !== 'string' || !displayName.trim() || displayName.length > 50)) {
    return json({error:'Invalid display name'}, 400);
  }
  const normalized = email.toLowerCase();
  if (!await belowAccountLimit(db, 'account-rate', 60)) return json({error:'Too many attempts'}, 429);
  const id = await accountKey(normalized);
  const row = await db.prepare('SELECT payload FROM itineraries WHERE id = ?').bind(id).first();
  let record = row && JSON.parse(row.payload);
  const salt = record?.salt ?? crypto.randomUUID();
  const digest = await accountPasswordDigest(password, salt);
  if (action === 'register') {
    if (record) return json({error:'Email already registered'}, 409);
    record = {salt,digest,account:{id:crypto.randomUUID(), email:normalized, displayName:displayName.trim()}};
    const result = await db.prepare('INSERT INTO itineraries (id,payload) VALUES (?,?) ON CONFLICT(id) DO NOTHING')
      .bind(id,JSON.stringify(record)).run();
    if (!result.meta.changes) return json({error:'Email already registered'}, 409);
  } else if (!record || record.digest !== digest) {
    return json({error:'Invalid credentials'}, 401);
  }
  const token = crypto.randomUUID() + crypto.randomUUID();
  const previous = sessionId(request);
  if (previous) await db.prepare('DELETE FROM itineraries WHERE id = ?').bind('session:' + await keyDigest(previous)).run();
  await db.prepare("DELETE FROM itineraries WHERE substr(id,1,8) = 'session:' AND json_extract(payload,'$.expires') <= ?")
    .bind(Date.now()).run();
  await db.prepare('INSERT INTO itineraries (id,payload) VALUES (?,?)').bind('session:' + await keyDigest(token),
    JSON.stringify({account:record.account,passwordVersion:record.passwordVersion,expires:Date.now() + sessionSeconds * 1000})).run();
  const response = json({account:record.account}, action === 'register' ? 201 : 200);
  response.headers.set('Set-Cookie', accountCookie(url, token, sessionSeconds));
  return response;
}

function tripVisibility(value) {
  return value === 'public' || value === 'owner' ? value : 'private';
}

function isTripDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
export async function api(request, env, {localOwner = false, includeExample = true, legacyReadOnly = false} = {}) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  const github = origin === githubOrigin && ['/api/trips','/api/itinerary'].includes(url.pathname);
  if (request.method === 'OPTIONS' && github) {
    return new Response(null,{status:204,headers:{
      'Access-Control-Allow-Origin':githubOrigin,
      'Access-Control-Allow-Methods':'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers':'Authorization, Content-Type',
      'Vary':'Origin'
    }});
  }
  const response = await handleTripRequest(request, env, url, origin, github, localOwner, includeExample, legacyReadOnly);
  response.headers.set('Vary', 'Origin');
  if (github) response.headers.set('Access-Control-Allow-Origin', githubOrigin);
  return response;
}

async function handleTripRequest(request, env, url, origin, github, localOwner, includeExample, legacyReadOnly) {
  // Sites dispatch verifies and supplies identity headers for signed-in visitors.
  const owner = request.headers.get('oai-authenticated-user-email')?.toLowerCase() === 'codexllllllll@gmail.com';
  if (!env.DB) return json({error:'Storage unavailable'}, 503);
  const account = github ? null : await currentAccount(request, env.DB);
  if (url.pathname === '/api/account') return accountRequest(request, env, url, origin, account);
  if (url.pathname === '/api/github-editor') {
    if (request.method !== 'POST') return json({error:'Method not allowed'}, 405);
    if (!owner || origin !== url.origin) return json({error:'Owner sign-in required'}, 403);
    const key = crypto.randomUUID() + crypto.randomUUID();
    const payload = JSON.stringify({digest:await keyDigest(key)});
    await env.DB.prepare('INSERT INTO itineraries (id,payload,revision) VALUES (?,?,1) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload')
      .bind(githubKeyId,payload).run();
    return json({key},201);
  }
  let canEdit = !legacyReadOnly && (owner || localOwner) && !github;
  if (github && !legacyReadOnly) {
    const match = /^Bearer ([0-9a-f-]{72})$/.exec(request.headers.get('Authorization') ?? '');
    if (match) {
      const row = await env.DB.prepare('SELECT payload FROM itineraries WHERE id = ?').bind(githubKeyId).first();
      canEdit = !!row && JSON.parse(row.payload).digest === await keyDigest(match[1]);
    }
  }
  if (url.pathname === '/api/trips') {
    if (request.method === 'GET') {
      const {results} = await env.DB.prepare(`WITH viewer(account_id) AS (VALUES (?))
        SELECT trip.id, json_extract(trip.payload, '$.title') AS title,
        json_extract(trip.payload, '$.accountId') AS accountId,
        json_extract(trip.payload, '$.visibility') AS visibility,
        json_extract(trip.payload, '$.share.digest') IS NOT NULL AS hasShare,
        json_extract(trip.payload, '$.deleted') AS deleted,
        coalesce(json_extract(trip.payload, '$.dateRange.departureDate'), json_extract(trip.payload, '$.dates.day1')) AS departureDate,
        coalesce(json_extract(trip.payload, '$.dateRange.returnDate'), json_extract(trip.payload, '$.dates.day3')) AS returnDate
        FROM itineraries AS trip CROSS JOIN viewer
        LEFT JOIN itineraries AS grant_record ON grant_record.id = 'grant:' || viewer.account_id || ':' || trip.id
        WHERE (trip.id = 'owner-itinerary' OR trip.id LIKE 'trip-%')
          AND ((viewer.account_id IS NULL AND (json_extract(trip.payload, '$.accountId') IS NULL
              OR json_extract(trip.payload, '$.visibility') = 'public'))
            OR json_extract(trip.payload, '$.accountId') = viewer.account_id
            OR (coalesce(json_extract(trip.payload, '$.visibility'), 'private') <> 'owner'
              AND json_extract(grant_record.payload, '$.digest') = json_extract(trip.payload, '$.share.digest')))
        ORDER BY trip.rowid DESC`).bind(account?.id ?? null).all();
      const tripAccess = row => {
        if (!row?.accountId) return {};
        const canManage = row.accountId === account?.id;
        return {
          visibility:tripVisibility(row.visibility),
          canManage,
          ...(canManage ? {hasShare:row.visibility !== 'owner' && !!row.hasShare} : {})
        };
      };
      const trips = results.filter(row => !row.deleted && row.id.startsWith('trip-')).map(row => ({
        id:row.id,
        ...tripAccess(row),
        title:row.title || '新旅程',departureDate:row.departureDate,returnDate:row.returnDate
      }));
      const original = results.find(row => row.id === 'owner-itinerary');
      if (((includeExample && !account) || original) && !original?.deleted) trips.push({
        id:null,
        ...tripAccess(original),
        title:original?.title || '宜蘭旅行',
        departureDate:original?.departureDate || (includeExample ? '2026-12-12' : null),
        returnDate:original?.returnDate || (includeExample ? '2026-12-14' : null)
      });
      return json({trips,canEdit:!!account || canEdit,account});
    }
    if (request.method !== 'POST') return json({error:'Method not allowed'}, 405);
    if (!account && !canEdit) return json({error:'Sign-in required'}, 403);
    if (!github && origin !== url.origin) return json({error:'Invalid origin'}, 403);
    const id = 'trip-' + crypto.randomUUID();
    const today = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const empty = {ids:[],notes:{}};
    let trip = {title:'新旅程', dateRange:{departureDate:today,returnDate:today}, day1:empty, day2:empty, day3:empty};
    if (url.searchParams.has('copy')) {
      const sourceId = url.searchParams.get('trip') ?? 'owner-itinerary';
      if (sourceId !== 'owner-itinerary' && !/^trip-[0-9a-f-]{36}$/.test(sourceId)) return json({error:'Invalid trip'}, 400);
      const source = await env.DB.prepare('SELECT payload FROM itineraries WHERE id = ?').bind(sourceId).first();
      const original = sourceId === 'owner-itinerary';
      const data = source ? JSON.parse(source.payload) : null;
      if (data?.accountId && data.accountId !== account?.id) return json({error:'Trip not found'}, 404);
      if (data?.deleted || (!data && !(original && includeExample))) return json({error:'Trip not found'}, 404);
      const title = (data?.title || (original ? '宜蘭旅行' : '新旅程')).slice(0, 95).replace(/[\uD800-\uDBFF]$/, '');
      trip = {
        day1:empty, day2:empty, day3:empty,
        ...data, title:title + '（副本）'
      };
      delete trip.editLock;
      delete trip.accountId;
      delete trip.share;
      delete trip.visibility;
      if (original) {
        trip.useOriginalDefaults = true;
        if (!trip.dateRange && !trip.dates) {
          trip.dateRange = includeExample ? {departureDate:'2026-12-12',returnDate:'2026-12-14'}
            : {departureDate:today,returnDate:today};
        }
      }
    }
    if (account) { trip.accountId = account.id; trip.visibility = 'private'; }
    await env.DB.prepare('INSERT INTO itineraries (id,payload,revision) VALUES (?,?,1) ON CONFLICT(id) DO NOTHING').bind(id,JSON.stringify(trip)).run();
    return json({id}, 201);
  }
  const user = url.searchParams.get('trip') ?? 'owner-itinerary';
  if (user !== 'owner-itinerary' && !/^trip-[0-9a-f-]{36}$/.test(user)) return json({error:'Invalid trip'}, 400);
  const row = await env.DB.prepare('SELECT payload, revision FROM itineraries WHERE id = ?').bind(user).first();
  const stored = row ? JSON.parse(row.payload) : null;
  const {editLock, accountId, share, visibility, ...visibleTrip} = stored ?? {};
  const ownsTrip = !!accountId && accountId === account?.id;
  if (url.pathname === '/api/trip-share') {
    if (request.method !== 'POST') return json({error:'Method not allowed'}, 405);
    if (origin !== url.origin || !ownsTrip || stored.deleted) return json({error:'Trip not found'}, 404);
    const mode = url.searchParams.get('mode');
    if (['private','public','owner'].includes(mode)) {
      const result = await env.DB.prepare(`UPDATE itineraries
        SET payload = CASE WHEN ? = 'owner' THEN json_set(json_remove(payload, '$.share'), '$.visibility', 'owner')
          ELSE json_set(payload, '$.visibility', ?) END
        WHERE id = ? AND json_extract(payload, '$.accountId') = ? AND json_extract(payload, '$.deleted') IS NULL`)
        .bind(mode,mode,user,account.id).run();
      return result.meta.changes ? json({visibility:mode}) : json({error:'Trip not found'}, 404);
    }
    if (!['view','edit','revoke'].includes(mode)) return json({error:'Invalid sharing permission'}, 400);
    if (visibility === 'owner') return json({error:'Sharing unavailable for owner-only trips'}, 403);
    const token = mode === 'revoke' ? null : crypto.randomUUID() + crypto.randomUUID();
    const next = token ? {mode,digest:await keyDigest(token)} : null;
    const result = await env.DB.prepare(`UPDATE itineraries SET payload = json_set(payload, '$.share', json(?))
      WHERE id = ? AND json_extract(payload, '$.accountId') = ? AND json_extract(payload, '$.deleted') IS NULL
        AND coalesce(json_extract(payload, '$.visibility'), 'private') <> 'owner'`)
      .bind(JSON.stringify(next),user,account.id).run();
    return result.meta.changes ? json({token}) : json({error:'Conflict'}, 409);
  }
  const token = request.headers.get('X-Trip-Share');
  const matchesLink = accountId && visibility !== 'owner' && share && /^[a-f0-9-]{72}$/.test(token ?? '') && share.digest === await keyDigest(token);
  if (token !== null && !matchesLink) return json({error:'Share link is invalid'}, 404);
  if (accountId) {
    if (visibility === 'owner' && !ownsTrip) return json({error:'Trip not found'}, 404);
    const grantId = !ownsTrip && account && share ? 'grant:' + account.id + ':' + user : null;
    const grant = grantId && await env.DB.prepare('SELECT payload FROM itineraries WHERE id = ?').bind(grantId).first();
    const hasGrant = !!grant && JSON.parse(grant.payload).digest === share.digest;
    const shared = matchesLink || hasGrant;
    const isPublic = visibility === 'public';
    if (!isPublic && !account) return json({error:'Sign-in required'}, 401);
    if (!isPublic && !ownsTrip && !shared) return json({error:'Trip not found'}, 404);
    canEdit = !(matchesLink && share.mode === 'view') && (ownsTrip || (shared && share.mode === 'edit') || false);
    if (request.method === 'GET' && grantId && matchesLink && !hasGrant && !stored.deleted) {
      await env.DB.prepare(`INSERT INTO itineraries (id,payload)
        SELECT ?,? FROM itineraries WHERE id = ? AND json_extract(payload, '$.share.digest') = ?
          AND json_extract(payload, '$.deleted') IS NULL
        ON CONFLICT(id) DO UPDATE SET payload = excluded.payload`)
        .bind(grantId,JSON.stringify({digest:share.digest}),user,share.digest).run();
    }
  }
  if (request.method === 'GET') {
    if (stored?.deleted) return json({error:'Trip removed'}, 410);
    if (!row && user !== 'owner-itinerary') return json({error:'Trip not found'}, 404);
    return json({tripData:stored ? visibleTrip : null, revision:row?.revision || 0, canEdit,
      ...(accountId ? {managed:true, ownsTrip, visibility:tripVisibility(visibility)} : {})});
  }
  if (!['PUT','DELETE'].includes(request.method)) return json({error:'Method not allowed'}, 405);
  if (!canEdit) return json({error:'Owner sign-in required'}, 403);
  if (!github && origin !== url.origin) return json({error:'Invalid origin'}, 403);
  if (request.method === 'DELETE') {
    if (accountId && !ownsTrip) return json({error:'Owner required'}, 403);
    if (user === 'owner-itinerary') {
      await env.DB.prepare('INSERT INTO itineraries (id,payload,revision) VALUES (?,?,1) ON CONFLICT(id) DO NOTHING')
        .bind(user, JSON.stringify({deleted:1})).run();
    }
    await env.DB.prepare("UPDATE itineraries SET payload = json_set(payload, '$.deleted', 1), revision = revision + 1 WHERE id = ? AND json_extract(payload, '$.deleted') IS NULL")
      .bind(user).run();
    return new Response(null,{status:204});
  }
  const body = await request.text();
  if (body.length > 1000000) return json({error:'Too large'}, 413);
  let data;
  try { data = JSON.parse(body); } catch { return json({error:'Invalid JSON'}, 400); }
  if (!Number.isSafeInteger(data?.revision) || data.revision < 0 || !data.tripData) return json({error:'Invalid data'}, 400);
  if (user !== 'owner-itinerary' && data.revision === 0) return json({error:'Trip not found'}, 404);
  const clean = {};
  if (accountId) clean.accountId = accountId;
  if (stored?.useOriginalDefaults === true) clean.useOriginalDefaults = true;
  const {title, dates, dateRange} = data.tripData;
  if (title !== undefined) {
    if (typeof title !== 'string' || !title.trim() || title.length > 100) return json({error:'Invalid title'}, 400);
    clean.title = title;
  }
  const {reminder, stay} = data.tripData;
  if (reminder !== undefined) {
    if (typeof reminder !== 'string' || reminder.length > 2000) return json({error:'Invalid reminder'}, 400);
    clean.reminder = reminder;
  }
  if (stay !== undefined) {
    if (!stay || typeof stay !== 'object' || Array.isArray(stay)) return json({error:'Invalid stay'}, 400);
    clean.stay = {};
    for (const [key, max] of Object.entries({name:100, address:300, checkIn:40, checkOut:40})) {
      const value = stay[key] ?? (key === 'name' || key === 'address' ? '' : undefined);
      if (typeof value !== 'string' || value.length > max) return json({error:'Invalid stay'}, 400);
      clean.stay[key] = value;
    }
    const mapUrl = stay.mapUrl === undefined ? stored?.stay?.mapUrl ?? '' : stay.mapUrl;
    if (typeof mapUrl !== 'string' || mapUrl.length > 2000) return json({error:'Invalid stay map URL'}, 400);
    if (mapUrl) {
      try { if (!['http:','https:'].includes(new URL(mapUrl).protocol)) throw Error(); }
      catch { return json({error:'Invalid stay map URL'}, 400); }
      clean.stay.mapUrl = mapUrl;
    }
    if (!clean.stay.address.trim() && !clean.stay.mapUrl) return json({error:'Missing stay location'}, 400);
  }
  if (dates !== undefined) {
    const days = ['day1','day2','day3'];
    const values = days.map(day => dates?.[day]);
    if (values.some((value, index) => !isTripDate(value) || (index > 0 && value <= values[index - 1]))) return json({error:'Invalid trip dates'}, 400);
    clean.dates = Object.fromEntries(days.map((day, index) => [day, values[index]]));
  }
  if (dateRange !== undefined) {
    const {departureDate, returnDate} = dateRange ?? {};
    if (!isTripDate(departureDate) || !isTripDate(returnDate) || returnDate < departureDate) return json({error:'Invalid trip date range'}, 400);
    clean.dateRange = {departureDate, returnDate};
  }
  const customItems = data.tripData.customItems;
  const deletedItemIds = data.tripData.deletedItemIds;
  if (customItems !== undefined) {
    if (!Array.isArray(customItems) || customItems.length > 100) return json({error:'Invalid places'}, 400);
    const seen = new Set();
    clean.customItems = [];
    for (const item of customItems) {
      if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !/^custom-[a-zA-Z0-9-]{1,80}$/.test(item.id) || seen.has(item.id) || !['attraction','restaurant'].includes(item.type)) return json({error:'Invalid place'}, 400);
      seen.add(item.id);
      const place = {id:item.id, type:item.type};
      for (const [key,max] of Object.entries({name:100,tag:50,location:300,desc:5000,highlight:300,mapUrl:2000})) {
        const value = item[key] ?? '';
        if (typeof value !== 'string' || value.length > max || (key === 'name' && !value.trim())) return json({error:'Invalid place field'}, 400);
        place[key] = value;
      }
      try { if (!['http:','https:'].includes(new URL(place.mapUrl).protocol)) throw Error(); } catch { return json({error:'Invalid map URL'}, 400); }
      clean.customItems.push(place);
    }
  }
  if (deletedItemIds !== undefined) {
    if (!Array.isArray(deletedItemIds) || deletedItemIds.length > 100 || deletedItemIds.some(id => typeof id !== 'string' || !/^(spot|rest)-[0-9]+$/.test(id))) return json({error:'Invalid deleted places'}, 400);
    clean.deletedItemIds = [...new Set(deletedItemIds)];
  }
  const days = new Set(['day1','day2','day3', ...Object.keys(data.tripData).filter(key => /^day[1-9][0-9]*$/.test(key) || (key.startsWith('date-') && isTripDate(key.slice(5))))]);
  for (const day of days) {
    const value = data.tripData[day];
    const ids = Array.isArray(value) ? value : value?.ids;
    const notes = Array.isArray(value) ? {} : value?.notes;
    if (!Array.isArray(ids) || ids.length > 100 || ids.some(id => typeof id !== 'string' || id.length > 100) || !notes || typeof notes !== 'object' || Array.isArray(notes)) return json({error:'Invalid schedule'}, 400);
    const safeNotes = Object.create(null);
    for (const id of ids) {
      if (notes[id] !== undefined && (typeof notes[id] !== 'string' || notes[id].length > 5000)) return json({error:'Invalid note'}, 400);
      if (notes[id] !== undefined) safeNotes[id] = notes[id];
    }
    clean[day] = {ids: [...new Set(ids)], notes:safeNotes};
  }
  const payload = JSON.stringify(clean);
  const result = data.revision === 0
    ? await env.DB.prepare('INSERT INTO itineraries (id,payload,revision) VALUES (?,?,1) ON CONFLICT(id) DO NOTHING').bind(user,payload).run()
    : accountId
      ? await env.DB.prepare(`UPDATE itineraries SET payload = json_set(?, '$.share', json_extract(payload, '$.share'),
          '$.visibility', coalesce(json_extract(payload, '$.visibility'), 'private')),
          revision = revision + 1 WHERE id = ? AND revision = ? AND json_extract(payload, '$.deleted') IS NULL
          AND (? = 1 OR ((? = 1 OR json_extract(payload, '$.visibility') = 'public')
          AND coalesce(json_extract(payload, '$.visibility'), 'private') <> 'owner'
          AND json_extract(payload, '$.share.mode') = 'edit' AND json_extract(payload, '$.share.digest') = ?))`)
        .bind(payload,user,data.revision,Number(ownsTrip),Number(!!account),share?.digest ?? null).run()
      : await env.DB.prepare("UPDATE itineraries SET payload = ?, revision = revision + 1 WHERE id = ? AND revision = ? AND json_extract(payload, '$.deleted') IS NULL")
        .bind(payload,user,data.revision).run();
  if (!result.meta.changes) return json({error:'Conflict'}, 409);
  return json({revision:data.revision + 1});
}
