import {generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse} from '@simplewebauthn/server';

const json = (body, status = 200) => Response.json(body, {status, headers: {'Cache-Control':'no-store'}});
const githubOrigin = 'https://fish550212.github.io';

async function keyDigest(key) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

const legacyPasswordIterations = 100000;

async function accountPasswordDigest(password, salt, iterations = legacyPasswordIterations) {
  const encode = value => new TextEncoder().encode(value);
  const key = await crypto.subtle.importKey('raw', encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({name:'PBKDF2',salt:encode(salt),iterations,hash:'SHA-256'}, key, 256);
  return Array.from(new Uint8Array(bits), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function newPasswordDigest(password, env) {
  const salt = crypto.randomUUID();
  const passwordIterations = env.PASSWORD_HASH_ITERATIONS === 600000 ? 600000 : legacyPasswordIterations;
  return {salt,digest:await accountPasswordDigest(password,salt,passwordIterations),passwordIterations};
}
const sessionCookie = 'yougo_session';
const sessionSeconds = 7 * 24 * 60 * 60;
const accountAdminEmail = 'fish550212@gmail.com';
const accountsPerPage = 10;

function canManageAccounts(account) {
  return account?.email === accountAdminEmail;
}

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
async function belowSourceLimit(request, db, action, max) {
  const source = (request.cf && request.headers.get('CF-Connecting-IP')) || 'local';
  return belowAccountLimit(db, action + '-source:' + await keyDigest(source), max);
}
function validEmail(email) {
  return typeof email === 'string' && email.length <= 254 && /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(email);
}
function validAccountPassword(password) {
  return typeof password === 'string' && password.length >= 6 && password.length <= 128;
}
function validNewPassword(password) {
  return validAccountPassword(password) && password.length >= 8 && /[A-Za-z]/.test(password) && /[0-9]/.test(password);
}
function validDisplayName(displayName) {
  return typeof displayName === 'string' && !!displayName.trim() && displayName.length <= 50;
}
async function currentAccountSession(request, db) {
  const token = sessionId(request);
  if (!token) return null;
  const sessionKey = 'session:' + await keyDigest(token);
  const row = await db.prepare('SELECT payload FROM itineraries WHERE id = ?').bind(sessionKey).first();
  const session = row && JSON.parse(row.payload);
  if (!(session?.expires > Date.now())) return null;
  const accountId = await accountKey(session.account.email);
  const record = await db.prepare('SELECT payload FROM itineraries WHERE id = ?').bind(accountId).first();
  const stored = record && JSON.parse(record.payload);
  return stored?.account.id === session.account.id &&
    (stored.passwordVersion ?? null) === (session.passwordVersion ?? null) ? {sessionKey,session,accountId,record:stored} : null;
}
function accountCookie(url, token, seconds) {
  const age = seconds === null ? '' : `; Max-Age=${seconds}`;
  return `${sessionCookie}=${token}; Path=/; HttpOnly; SameSite=Lax${age}${url.protocol === 'https:' ? '; Secure' : ''}`;
}
async function signInAccount(request, db, url, record, {status = 200, remember = true} = {}) {
  const token = crypto.randomUUID() + crypto.randomUUID();
  await db.prepare("DELETE FROM itineraries WHERE substr(id,1,8) = 'session:' AND json_extract(payload,'$.expires') <= ?")
    .bind(Date.now()).run();
  await db.prepare('INSERT INTO itineraries (id,payload) VALUES (?,?)').bind('session:' + await keyDigest(token),
    JSON.stringify({account:record.account,passwordVersion:record.passwordVersion,expires:Date.now() + sessionSeconds * 1000})).run();
  const previous = sessionId(request);
  if (previous) await db.prepare('DELETE FROM itineraries WHERE id = ?').bind('session:' + await keyDigest(previous)).run();
  const response = json({account:record.account}, status);
  response.headers.set('Set-Cookie', accountCookie(url, token, remember ? sessionSeconds : null));
  return response;
}
const resetDuration = 15 * 60 * 1000;

function canSendAccountEmail(env) {
  return !!(env.YILAN_RESEND_API_KEY && env.YILAN_RESET_FROM);
}

async function sendAccountEmail(env, email, subject, text) {
  const response = await fetch('https://api.resend.com/emails', {
    method:'POST',
    headers:{Authorization:'Bearer ' + env.YILAN_RESEND_API_KEY,'Content-Type':'application/json'},
    signal:AbortSignal.timeout(8000),
    body:JSON.stringify({from:env.YILAN_RESET_FROM,to:[email],subject,text})
  });
  if (!response.ok) throw new Error('Email provider rejected the request');
}

async function requestAccountReset(request, env, url, email) {
  if (!validEmail(email)) return json({error:'Invalid email'}, 400);
  const db = env.DB;
  const id = await accountKey(email);
  if (!await belowSourceLimit(request, db, 'reset', 10) ||
      !await belowAccountLimit(db, 'reset-email:' + id, 3)) return json({error:'Too many attempts'}, 429);
  const account = await db.prepare('SELECT id FROM itineraries WHERE id = ?').bind(id).first();
  if (!account) return json({error:'Account not found'}, 404);
  if (!canSendAccountEmail(env)) return json({error:'Email delivery unavailable'}, 503);
  const token = crypto.randomUUID() + crypto.randomUUID();
  const digest = await keyDigest(token);
  const now = Date.now();
  const updated = await db.prepare(`UPDATE itineraries SET payload = json_set(payload, '$.reset', json(?))
    WHERE id = ? AND coalesce(json_extract(payload, '$.reset.expires'), 0) <= ?`)
    .bind(JSON.stringify({digest,expires:now + resetDuration}),id,now + resetDuration - 60000).run();
  if (!updated.meta.changes) return json({error:'Too many attempts'}, 429);
  const link = new URL('/#reset=' + token, url.origin);
  try {
    await sendAccountEmail(env,email.toLowerCase(),'魚你同行｜重設密碼',
      '請在 15 分鐘內開啟以下連結設定新密碼。若你沒有提出申請，可忽略這封信。\n\n' + link.href);
  } catch {
    await db.prepare(`UPDATE itineraries SET payload = json_remove(payload, '$.reset')
      WHERE id = ? AND json_extract(payload, '$.reset.digest') = ?`).bind(id,digest).run();
    console.error('Password reset email could not be sent');
    return json({error:'Email delivery unavailable'}, 503);
  }
  return json({accepted:true}, 202);
}

async function finishAccountReset(request, env, url, {token,password}) {
  const db = env.DB;
  if (!/^[a-f0-9-]{72}$/.test(typeof token === 'string' ? token : '') || !validNewPassword(password)) {
    return json({error:'Invalid reset details'}, 400);
  }
  if (!await belowAccountLimit(db, 'reset-completion-rate', 30)) return json({error:'Too many attempts'}, 429);
  const digest = await keyDigest(token);
  const expired = () => json({error:'Reset link expired or invalid'}, 410);
  const row = await db.prepare(`SELECT id, json_extract(payload, '$.account.email') AS email
    FROM itineraries WHERE id LIKE 'account:%'
    AND json_extract(payload, '$.reset.digest') = ? AND json_extract(payload, '$.reset.expires') > ?`)
    .bind(digest,Date.now()).first();
  if (!row) return expired();
  const next = {...await newPasswordDigest(password,env),passwordVersion:crypto.randomUUID(),reset:null};
  const updated = await db.prepare(`UPDATE itineraries SET payload = json_patch(payload, ?) WHERE id = ?
    AND json_extract(payload, '$.reset.digest') = ? AND json_extract(payload, '$.reset.expires') > ?`)
    .bind(JSON.stringify(next),row.id,digest,Date.now()).run();
  if (!updated.meta.changes) return expired();
  const previous = sessionId(request);
  if (previous) await db.prepare('DELETE FROM itineraries WHERE id = ?').bind('session:' + await keyDigest(previous)).run();
  const response = json({account:null,email:row.email});
  response.headers.set('Set-Cookie', accountCookie(url, '', 0));
  return response;
}

async function requestRegistration(env, url, email, password, displayName) {
  const db = env.DB;
  const id = await accountKey(email);
  if (await db.prepare('SELECT id FROM itineraries WHERE id = ?').bind(id).first()) {
    return json({error:'Email already registered'}, 409);
  }
  if (!canSendAccountEmail(env)) return json({error:'Email delivery unavailable'}, 503);
  const token = crypto.randomUUID() + crypto.randomUUID();
  const digest = await keyDigest(token);
  const {salt,digest:passwordDigest,passwordIterations} = await newPasswordDigest(password,env);
  const now = Date.now();
  const pendingId = 'registration:' + id;
  const result = await db.prepare(`INSERT INTO itineraries (id,payload) VALUES (?,?)
    ON CONFLICT(id) DO UPDATE SET payload = excluded.payload
    WHERE json_extract(payload, '$.expires') <= ?`)
    .bind(pendingId,JSON.stringify({email,digest,salt,passwordDigest,passwordIterations,displayName,expires:now + resetDuration}),
      now + resetDuration - 60000).run();
  if (!result.meta.changes) return json({error:'Verification already requested'}, 409);
  const link = new URL('/#verify=' + token,url.origin);
  try {
    await sendAccountEmail(env,email,'魚你同行｜驗證註冊信箱',
      '請在 15 分鐘內開啟以下連結，輸入註冊時設定的密碼完成驗證。若你沒有提出申請，可忽略這封信。\n\n' + link.href);
  } catch {
    await db.prepare("DELETE FROM itineraries WHERE id = ? AND json_extract(payload, '$.digest') = ?").bind(pendingId,digest).run();
    return json({error:'Email delivery unavailable'}, 503);
  }
  return json({accepted:true}, 202);
}

async function verifyRegistration(request, db, url, {token,password}) {
  if (!/^[a-f0-9-]{72}$/.test(typeof token === 'string' ? token : '') ||
      !validAccountPassword(password)) {
    return json({error:'Invalid registration details'}, 400);
  }
  const digest = await keyDigest(token);
  const pending = await db.prepare(`SELECT id,payload FROM itineraries WHERE id LIKE 'registration:%'
    AND json_extract(payload,'$.digest') = ? AND json_extract(payload,'$.expires') > ?`).bind(digest,Date.now()).first();
  if (!pending) return json({error:'Verification link expired or invalid'}, 410);
  if (!await belowAccountLimit(db,'verification-account:' + pending.id,6)) {
    return json({error:'Too many attempts'},429);
  }
  const {email,salt,passwordDigest,passwordIterations,displayName} = JSON.parse(pending.payload);
  if (!salt || await accountPasswordDigest(password,salt,passwordIterations) !== passwordDigest) {
    return json({error:'Invalid registration password'}, 401);
  }
  const record = {salt,digest:passwordDigest,passwordIterations,account:{id:crypto.randomUUID(),email,displayName}};
  const result = await db.prepare(`INSERT INTO itineraries (id,payload)
    SELECT ?,? FROM itineraries WHERE id = ? AND json_extract(payload,'$.digest') = ?
    AND json_extract(payload,'$.expires') > ? ON CONFLICT(id) DO NOTHING`)
    .bind(await accountKey(email),JSON.stringify(record),pending.id,digest,Date.now()).run();
  if (!result.meta.changes) return json({error:'Verification link expired or invalid'}, 410);
  await db.prepare("DELETE FROM itineraries WHERE id = ? AND json_extract(payload,'$.digest') = ?").bind(pending.id,digest).run();
  return signInAccount(request, db, url, record, {status:201});
}

async function changeAccountPassword(request, env, url, account, {currentPassword,password}) {
  const db = env.DB;
  if (!account) return json({error:'Sign-in required'}, 403);
  if (!validAccountPassword(currentPassword) || !validNewPassword(password)) {
    return json({error:'Invalid credentials'}, 400);
  }
  const id = await accountKey(account.email);
  if (!await belowAccountLimit(db,'password-change:' + id,5)) return json({error:'Too many attempts'}, 429);
  const row = await db.prepare('SELECT payload FROM itineraries WHERE id = ?').bind(id).first();
  const record = row && JSON.parse(row.payload);
  if (!record || await accountPasswordDigest(currentPassword,record.salt,record.passwordIterations) !== record.digest) {
    return json({error:'Invalid current password'}, 401);
  }
  const next = {...await newPasswordDigest(password,env),passwordVersion:crypto.randomUUID(),reset:null};
  const updated = await db.prepare("UPDATE itineraries SET payload = json_patch(payload, ?) WHERE id = ? AND json_extract(payload,'$.digest') = ?")
    .bind(JSON.stringify(next),id,record.digest).run();
  if (!updated.meta.changes) return json({error:'Invalid current password'}, 401);
  const response = json({account:null});
  response.headers.set('Set-Cookie',accountCookie(url,'',0));
  return response;
}

async function accountRequest(request, env, url, origin, account) {
  const db = env.DB;
  if (request.method === 'GET') return json({account,canManageAccounts:canManageAccounts(account)});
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
  if (data?.action === 'reset') return requestAccountReset(request, env, url, data.email);
  if (data?.action === 'new-password') return finishAccountReset(request, env, url, data);
  if (data?.action === 'change-password') return changeAccountPassword(request,env,url,account,data);
  if (data?.action === 'change-name') {
    if (!account) return json({error:'Sign-in required'}, 403);
    if (!validDisplayName(data.displayName)) return json({error:'Invalid display name'}, 400);
    const displayName = data.displayName.trim();
    const updated = await db.prepare(`UPDATE itineraries SET payload = json_set(payload, '$.account.displayName', ?)
      WHERE id = ? AND json_extract(payload, '$.account.id') = ?`)
      .bind(displayName,await accountKey(account.email),account.id).run();
    if (!updated.meta.changes) return json({error:'Sign-in required'}, 403);
    return json({account:{...account,displayName}});
  }
  if (data?.action === 'verify') {
    if (!await belowSourceLimit(request,db,'verification',30)) return json({error:'Too many attempts'},429);
    return verifyRegistration(request,db,url,data);
  }
  const {action, email, password, displayName} = data ?? {};
  if (!['login','register'].includes(action) || !validEmail(email) || !validAccountPassword(password)) {
    return json({error:'Invalid credentials'}, 400);
  }
  if (action === 'register' && !validNewPassword(password)) return json({error:'Invalid new password'},400);
  const normalized = email.toLowerCase();
  if (!await belowSourceLimit(request,db,action,action === 'register' ? 10 : 60)) {
    return json({error:'Too many attempts'},429);
  }
  const id = await accountKey(normalized);
  if (action === 'register') {
    if (!validDisplayName(displayName)) {
      return json({error:'Invalid display name'},400);
    }
    if (!await belowAccountLimit(db,'registration-account:' + id,5)) return json({error:'Too many attempts'},429);
    return requestRegistration(env,url,normalized,password,displayName.trim());
  }
  if (!await belowAccountLimit(db,'login-account:' + id,10)) return json({error:'Too many attempts'},429);
  const row = await db.prepare('SELECT payload FROM itineraries WHERE id = ?').bind(id).first();
  const record = row && JSON.parse(row.payload);
  const salt = record?.salt ?? crypto.randomUUID();
  const iterations = record ? record.passwordIterations ?? legacyPasswordIterations : env.PASSWORD_HASH_ITERATIONS;
  const digest = await accountPasswordDigest(password, salt, iterations);
  if (!record || record.digest !== digest) {
    return json({error:'Invalid credentials'}, 401);
  }
  if (env.PASSWORD_HASH_ITERATIONS === 600000 && (record.passwordIterations ?? legacyPasswordIterations) < 600000) {
    const next = await newPasswordDigest(password,env);
    await db.prepare(`UPDATE itineraries SET payload = json_patch(payload, ?)
      WHERE id = ? AND json_extract(payload, '$.digest') = ?`).bind(JSON.stringify(next),id,record.digest).run();
  }
  return signInAccount(request, db, url, record, {remember:data.remember === undefined || data.remember === true});
}

function hasAdminVerification(auth, url) {
  const verified = auth.session.adminVerified;
  return verified?.origin === url.origin && verified.credentialId === auth.record.adminPasskey?.id && verified.expires > Date.now();
}

const adminChallengeDuration = 5 * 60_000;
const adminActivationDuration = 30 * 60_000;
const adminVerificationDuration = 15 * 60_000;
const adminPasskeyTimeout = 30_000;

function canActivateAdminPasskey(candidate, url) {
  if (candidate?.rpID !== url.hostname) return false;
  // Pending registrations created before the longer activation window used the challenge expiry.
  const deadline = candidate.activationExpires ?? candidate.expires - adminChallengeDuration + adminActivationDuration;
  return deadline > Date.now();
}

async function grantAdminVerification(db, auth, url, credentialId) {
  await db.prepare(`UPDATE itineraries SET payload = json_set(json_remove(payload, '$.adminCandidate'), '$.adminVerified', json(?))
    WHERE id = ?`).bind(JSON.stringify({origin:url.origin,credentialId,expires:Date.now() + adminVerificationDuration}),auth.sessionKey).run();
}

async function adminPasskeyRequest(request, env, url, origin, auth) {
  if (!canManageAccounts(auth?.record.account)) return json({error:'Administrator access required'},403);
  const db = env.DB;
  const passkey = auth.record.adminPasskey;
  const {adminCandidate:candidate, adminChallenge:challenge, adminSetup:setup} = auth.session;
  const sameSite = !passkey || passkey.rpID === url.hostname;
  if (request.method === 'GET') return json({enabled:!!passkey,sameSite,verified:hasAdminVerification(auth,url),
    pendingActivation:sameSite && canActivateAdminPasskey(candidate,url)});
  if (request.method !== 'POST') return json({error:'Method not allowed'},405);
  if (origin !== url.origin || !sameSite) return json({error:'Invalid origin'},403);
  if (!await belowAccountLimit(db,'admin-passkey:' + auth.accountId,15)) return json({error:'Too many attempts'},429);
  const body = await request.text();
  if (body.length > 24000) return json({error:'Too large'},413);
  let data;
  try { data = JSON.parse(body); } catch { return json({error:'Invalid JSON'},400); }
  const action = data?.action;

  if (action === 'send-code') {
    if (passkey) return json({error:'Passkey already enabled'},409);
    if (!canSendAccountEmail(env)) return json({error:'Email delivery unavailable'},503);
    if (!await belowAccountLimit(db,'admin-passkey-email:' + auth.accountId,2)) return json({error:'Too many attempts'},429);
    const code = crypto.randomUUID().replaceAll('-','').slice(0,12);
    const next = {digest:await keyDigest(code),origin:url.origin,expires:Date.now() + adminChallengeDuration};
    await db.prepare(`UPDATE itineraries SET payload = json_set(json_remove(payload, '$.adminCandidate', '$.adminChallenge'), '$.adminSetup', json(?))
      WHERE id = ?`).bind(JSON.stringify(next),auth.sessionKey).run();
    try {
      await sendAccountEmail(env,auth.record.account.email,'魚你同行｜設定管理員通行密鑰',
        '通行密鑰設定驗證碼為 ' + code + '，五分鐘內有效。');
    } catch { return json({error:'Email delivery unavailable'},503); }
    return json({sent:true});
  }

  if (action === 'recover') {
    if (!passkey?.recoveryDigest || !/^[a-f0-9]{32}$/.test(data.code ?? '') ||
        await keyDigest(data.code) !== passkey.recoveryDigest) return json({error:'Invalid recovery code'},403);
    const used = await db.prepare(`UPDATE itineraries SET payload = json_remove(payload, '$.adminPasskey.recoveryDigest')
      WHERE id = ? AND json_extract(payload, '$.adminPasskey.id') = ? AND json_extract(payload, '$.adminPasskey.recoveryDigest') = ?`)
      .bind(auth.accountId,passkey.id,passkey.recoveryDigest).run();
    if (!used.meta.changes) return json({error:'Invalid recovery code'},403);
    await grantAdminVerification(db,auth,url,passkey.id);
    return json({verified:true});
  }

  if (action === 'register-options' || action === 'verify-options') {
    const registering = action === 'register-options';
    const activating = !registering && data.activate === true;
    const credential = activating ? candidate : passkey;
    if (registering) {
      if (passkey ? !hasAdminVerification(auth,url) : setup?.origin !== url.origin || setup.expires <= Date.now() ||
          !/^[a-f0-9]{12}$/.test(data.code ?? '') || await keyDigest(data.code) !== setup.digest) {
        return json({error:'Passkey setup authorization required'},403);
      }
    } else if (activating && !canActivateAdminPasskey(credential,url)) {
      return json({error:'Passkey activation expired'},409);
    } else if (!credential || credential.rpID !== url.hostname) {
      return json({error:'Passkey unavailable'},409);
    }
    const options = registering
      ? await generateRegistrationOptions({rpName:'YouGo 魚你同行',rpID:url.hostname,userName:auth.record.account.email,
          userID:new TextEncoder().encode(auth.record.account.id),attestationType:'none',
          authenticatorSelection:{residentKey:'preferred',userVerification:'required'},
          excludeCredentials:passkey ? [{id:passkey.id}] : [],supportedAlgorithmIDs:[-7,-257],timeout:adminPasskeyTimeout})
      : await generateAuthenticationOptions({rpID:url.hostname,userVerification:'required',allowCredentials:[{id:credential.id}],
          timeout:adminPasskeyTimeout});
    const next = JSON.stringify({value:options.challenge,origin:url.origin,expires:Date.now() + adminChallengeDuration,
      setupDigest:registering && !passkey ? setup.digest : undefined,
      purpose:registering ? 'register' : activating ? 'activate' : 'verify',credentialId:registering ? passkey?.id : credential.id});
    const payload = registering ? "json_remove(payload, '$.adminCandidate')" : 'payload';
    const updated = await db.prepare(`UPDATE itineraries SET payload = json_set(${payload}, '$.adminChallenge', json(?))
      WHERE id = ?${registering && !passkey ? " AND json_extract(payload, '$.adminSetup.digest') = ?" : ''}`)
      .bind(next,auth.sessionKey,...(registering && !passkey ? [setup.digest] : [])).run();
    return updated.meta.changes ? json({options}) : json({error:'Passkey setup expired'},409);
  }

  if (!['register','verify'].includes(action) || !data.credential || challenge?.origin !== url.origin ||
      challenge.expires <= Date.now() || (action === 'register') !== (challenge.purpose === 'register')) {
    return json({error:'Passkey challenge expired'},409);
  }
  const consumed = await db.prepare(`UPDATE itineraries SET payload = json_remove(payload, '$.adminChallenge')
    WHERE id = ? AND json_extract(payload, '$.adminChallenge.value') = ?`).bind(auth.sessionKey,challenge.value).run();
  if (!consumed.meta.changes) return json({error:'Passkey challenge expired'},409);
  const expectations = {response:data.credential,expectedChallenge:challenge.value,expectedOrigin:url.origin,
    expectedRPID:url.hostname,requireUserVerification:true};

  if (action === 'register') {
    if ((passkey?.id ?? null) !== (challenge.credentialId ?? null) || (passkey && !hasAdminVerification(auth,url))) {
      return json({error:'Passkey setup authorization required'},403);
    }
    let verification;
    try { verification = await verifyRegistrationResponse(expectations); }
    catch { return json({error:'Passkey verification failed'},403); }
    if (!verification.verified) return json({error:'Passkey verification failed'},403);
    const {id,publicKey,counter} = verification.registrationInfo.credential;
    const recoveryCode = crypto.randomUUID().replaceAll('-','');
    const next = {id,publicKey:btoa(String.fromCharCode(...publicKey)),counter,rpID:url.hostname,
      recoveryDigest:await keyDigest(recoveryCode),previousId:passkey?.id ?? null,activationExpires:Date.now() + adminActivationDuration};
    const saved = await db.prepare(`UPDATE itineraries SET payload = json_set(json_remove(payload, '$.adminSetup'), '$.adminCandidate', json(?))
      WHERE id = ? AND (? IS NULL OR (json_extract(payload, '$.adminSetup.digest') = ? AND json_extract(payload, '$.adminSetup.expires') > ?))`)
      .bind(JSON.stringify(next),auth.sessionKey,challenge.setupDigest ?? null,challenge.setupDigest ?? null,Date.now()).run();
    if (!saved.meta.changes) return json({error:'Passkey setup expired'},409);
    return json({recoveryCode});
  }

  const activating = challenge.purpose === 'activate';
  const credential = activating ? candidate : passkey;
  if (!credential || credential.id !== challenge.credentialId || credential.rpID !== url.hostname) {
    return json({error:'Passkey challenge expired'},409);
  }
  if (activating && !canActivateAdminPasskey(candidate,url)) return json({error:'Passkey activation expired'},409);
  if (activating && (!/^[a-f0-9]{32}$/.test(data.code ?? '') || await keyDigest(data.code) !== candidate.recoveryDigest)) {
    return json({error:'Invalid recovery code'},403);
  }
  let verification;
  try {
    verification = await verifyAuthenticationResponse({...expectations,credential:{id:credential.id,counter:credential.counter,
      publicKey:Uint8Array.from(atob(credential.publicKey),char => char.charCodeAt(0))}});
  } catch { return json({error:'Passkey verification failed'},403); }
  if (!verification.verified) return json({error:'Passkey verification failed'},403);
  const counter = verification.authenticationInfo.newCounter;
  const updated = activating
    ? await db.prepare(`UPDATE itineraries SET payload = json_set(payload, '$.adminPasskey', json(?))
      WHERE id = ? AND json_extract(payload, '$.adminPasskey.id') IS ? AND json_extract(payload, '$.passwordVersion') IS ?`)
      .bind(JSON.stringify({id:credential.id,publicKey:credential.publicKey,rpID:credential.rpID,recoveryDigest:credential.recoveryDigest,counter}),
        auth.accountId,credential.previousId,auth.record.passwordVersion ?? null).run()
    : await db.prepare(`UPDATE itineraries SET payload = json_set(payload, '$.adminPasskey.counter', ?)
      WHERE id = ? AND json_extract(payload, '$.adminPasskey.id') = ? AND json_extract(payload, '$.adminPasskey.counter') = ?`)
      .bind(counter,auth.accountId,credential.id,credential.counter).run();
  if (!updated.meta.changes) return json({error:'Passkey challenge expired'},409);
  await grantAdminVerification(db,auth,url,credential.id);
  return json({verified:true});
}

async function manageAccounts(request, env, url, origin, auth) {
  const db = env.DB;
  const account = auth?.record.account;
  if (!canManageAccounts(account)) return json({error:'Administrator access required'}, 403);
  if (auth.record.adminPasskey && !hasAdminVerification(auth,url)) return json({error:'Passkey verification required'},403);
  if (request.method === 'GET') {
    const {total} = await db.prepare('SELECT count(*) AS total FROM itineraries WHERE id GLOB ?').bind('account:*').first();
    const pageCount = Math.max(1, Math.ceil(total / accountsPerPage));
    const requestedPage = Number(url.searchParams.get('page'));
    const page = Number.isSafeInteger(requestedPage) ? Math.max(1, Math.min(requestedPage, pageCount)) : 1;
    const {results:accounts} = await db.prepare(`SELECT json_extract(payload, '$.account.id') AS id,
      json_extract(payload, '$.account.email') AS email,
      json_extract(payload, '$.account.displayName') AS displayName FROM itineraries
      WHERE id GLOB 'account:*' ORDER BY email, itineraries.id LIMIT ? OFFSET ?`)
      .bind(accountsPerPage, (page - 1) * accountsPerPage).all();
    return json({accounts,page,pageCount,total});
  }
  if (!['POST','DELETE'].includes(request.method)) return json({error:'Method not allowed'}, 405);
  if (origin !== url.origin) return json({error:'Invalid origin'}, 403);
  const text = await request.text();
  if (text.length > 2000) return json({error:'Too large'}, 413);
  let data;
  try { data = JSON.parse(text); } catch { return json({error:'Invalid JSON'}, 400); }
  const {action,id,email,displayName,password} = data ?? {};
  if (!validEmail(email)) return json({error:'Invalid account details'}, 400);
  if (request.method === 'DELETE') {
    if (typeof id !== 'string' || !id || id.length > 128) return json({error:'Invalid account details'}, 400);
    if (email.toLowerCase() === accountAdminEmail) return json({error:'Administrator account cannot be deleted'},403);
    const removed = await db.prepare(`DELETE FROM itineraries WHERE id = ?
      AND json_extract(payload, '$.account.id') = ?`).bind(await accountKey(email),id).run();
    if (!removed.meta.changes) return json({error:'Account not found'}, 404);
    const signInAgain = id === account.id;
    const response = json({signInAgain});
    if (signInAgain) response.headers.set('Set-Cookie',accountCookie(url,'',0));
    return response;
  }
  if (!validDisplayName(displayName) ||
      ((action === 'create' || password !== undefined) && !validNewPassword(password))) {
    return json({error:'Invalid account details'}, 400);
  }
  if (action === 'create') {
    const record = {
      account:{id:crypto.randomUUID(),email:email.toLowerCase(),displayName:displayName.trim()},
      ...await newPasswordDigest(password,env)
    };
    const inserted = await db.prepare('INSERT INTO itineraries (id,payload) VALUES (?,?) ON CONFLICT(id) DO NOTHING')
      .bind(await accountKey(email),JSON.stringify(record)).run();
    if (!inserted.meta.changes) return json({error:'Email already registered'}, 409);
    return json({account:record.account}, 201);
  }
  const patch = {account:{displayName:displayName.trim()}};
  if (password !== undefined) {
    Object.assign(patch, {
      ...await newPasswordDigest(password,env),passwordVersion:crypto.randomUUID(),reset:null
    });
  }
  const updated = await db.prepare('UPDATE itineraries SET payload = json_patch(payload, ?) WHERE id = ?')
    .bind(JSON.stringify(patch),await accountKey(email)).run();
  if (!updated.meta.changes) return json({error:'Account not found'}, 404);
  const signInAgain = password !== undefined && email.toLowerCase() === account.email;
  const response = json({signInAgain});
  if (signInAgain) response.headers.set('Set-Cookie',accountCookie(url,'',0));
  return response;
}

function tripVisibility(value) {
  return value === 'public' || value === 'owner' ? value : 'private';
}

async function changeTripEditor(request, db, trip, owner, mode) {
  const text = await request.text();
  if (text.length > 1000) return json({error:'Too large'}, 413);
  let details;
  try { details = JSON.parse(text); } catch { return json({error:'Invalid JSON'}, 400); }
  const eligible = `id = ? AND json_extract(payload, '$.accountId') = ?
    AND json_extract(payload, '$.deleted') IS NULL AND json_extract(payload, '$.share.digest') IS NOT NULL
    AND coalesce(json_extract(payload, '$.visibility'), 'private') <> 'owner'`;

  let result;
  if (mode === 'invite') {
    if (!validEmail(details?.email)) return json({error:'Invalid email'}, 400);
    const email = details.email.toLowerCase();
    const recipientKey = await accountKey(email);
    const recipient = await db.prepare("SELECT json_extract(payload, '$.account.id') AS id FROM itineraries WHERE id = ?")
      .bind(recipientKey).first();
    if (!recipient) return json({error:'Account not found'}, 404);
    if (recipient.id === owner.id) return json({error:'Already owns trip'}, 409);
    result = await db.prepare(`UPDATE itineraries
      SET payload = json_set(payload, '$.editors', json_set(coalesce(json_extract(payload, '$.editors'), '{}'), ?, ?))
      WHERE ${eligible} AND EXISTS (SELECT 1 FROM itineraries AS recipient
        WHERE recipient.id = ? AND json_extract(recipient.payload, '$.account.id') = ?)`)
      .bind('$."' + recipient.id + '"',email,trip,owner.id,recipientKey,recipient.id).run();
  } else {
    if (typeof details?.id !== 'string' || !/^[a-f0-9-]{36}$/.test(details.id)) {
      return json({error:'Invalid editor'}, 400);
    }
    result = await db.prepare(`UPDATE itineraries SET payload = json_remove(payload, ?) WHERE ${eligible}`)
      .bind('$.editors."' + details.id + '"',trip,owner.id).run();
  }
  return result.meta.changes ? json({ok:true}) : json({error:'Sharing unavailable'}, 409);
}

function isTripDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validateStay(stay, previousMapUrl = '') {
  if (!stay || typeof stay !== 'object' || Array.isArray(stay)) return 'Invalid stay';
  const clean = {};
  for (const [key, max] of Object.entries({name:100, address:300, checkIn:40, checkOut:40})) {
    const value = stay[key] ?? (key === 'name' || key === 'address' ? '' : undefined);
    if (typeof value !== 'string' || value.length > max) return 'Invalid stay';
    clean[key] = value;
  }
  const mapUrl = stay.mapUrl === undefined ? previousMapUrl : stay.mapUrl;
  if (typeof mapUrl !== 'string' || mapUrl.length > 2000) return 'Invalid stay map URL';
  if (mapUrl) {
    try { if (!['http:','https:'].includes(new URL(mapUrl).protocol)) throw Error(); }
    catch { return 'Invalid stay map URL'; }
    clean.mapUrl = mapUrl;
  }
  if (!clean.address.trim() && !clean.mapUrl) return 'Missing stay location';
  return clean;
}

export async function api(request, env, {includeExample = true, mapsPreview} = {}) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  const github = origin === githubOrigin && ['/api/trips','/api/itinerary'].includes(url.pathname);
  if (request.method === 'OPTIONS' && github) {
    return new Response(null,{status:204,headers:{
      'Access-Control-Allow-Origin':githubOrigin,
      'Access-Control-Allow-Methods':'GET, OPTIONS',
      'Vary':'Origin'
    }});
  }
  const response = await handleTripRequest(request, env, url, origin, github, includeExample, mapsPreview);
  response.headers.set('Vary', 'Origin');
  if (github) response.headers.set('Access-Control-Allow-Origin', githubOrigin);
  return response;
}

async function handleTripRequest(request, env, url, origin, github, includeExample, mapsPreview) {
  if (!env.DB) return json({error:'Storage unavailable'}, 503);
  const auth = github ? null : await currentAccountSession(request, env.DB);
  const account = auth?.record.account ?? null;
  if (url.pathname === '/api/food') return foodRequest(request,env.DB,account,url,origin);
  if (url.pathname === '/api/maps-preview') {
    if (request.method !== 'GET') return json({error:'Method not allowed'}, 405);
    if (!account) return json({error:'Sign-in required'}, 401);
    if (!mapsPreview) return json({error:'Map lookup unavailable'}, 503);
    if (!await belowAccountLimit(env.DB, 'maps-preview-account:' + account.id, 15)) {
      const response = json({error:'Too many map lookups'}, 429);
      response.headers.set('Retry-After', '60');
      return response;
    }
    return mapsPreview(url);
  }
  if (url.pathname === '/api/account') return accountRequest(request, env, url, origin, account);
  if (url.pathname === '/api/admin/passkey') return adminPasskeyRequest(request, env, url, origin, auth);
  if (url.pathname === '/api/admin/accounts') return manageAccounts(request, env, url, origin, auth);
  if (url.pathname === '/api/trips') {
    if (request.method === 'GET') {
      const {results} = await env.DB.prepare(`WITH viewer(account_id) AS (VALUES (?)),
        visible_trips AS (
        SELECT trip.id, json_extract(trip.payload, '$.title') AS title,
        json_extract(trip.payload, '$.cover') AS cover,
        json_extract(trip.payload, '$.accountId') AS accountId,
        json_extract(trip.payload, '$.visibility') AS visibility,
        json_extract(trip.payload, '$.share.digest') IS NOT NULL AS hasShare,
        (json_extract(trip.payload, '$.share.digest') IS NOT NULL
          AND coalesce(json_extract(trip.payload, '$.visibility'), 'private') <> 'owner'
          AND EXISTS (SELECT 1 FROM json_each(trip.payload, '$.editors') WHERE key = viewer.account_id)) AS isEditor,
        (coalesce(json_extract(trip.payload, '$.visibility'), 'private') <> 'owner'
          AND json_extract(grant_record.payload, '$.digest') = json_extract(trip.payload, '$.share.digest')) AS hasViewGrant,
        json_extract(trip.payload, '$.deleted') AS deleted,
        coalesce(json_extract(trip.payload, '$.dateRange.departureDate'), json_extract(trip.payload, '$.dates.day1')) AS departureDate,
        coalesce(json_extract(trip.payload, '$.dateRange.returnDate'), json_extract(trip.payload, '$.dates.day3')) AS returnDate,
        viewer.account_id AS viewerId, trip.rowid AS tripOrder
        FROM itineraries AS trip CROSS JOIN viewer
        LEFT JOIN itineraries AS grant_record ON grant_record.id = 'grant:' || viewer.account_id || ':' || trip.id
        WHERE trip.id = 'owner-itinerary' OR trip.id LIKE 'trip-%'
        )
        SELECT * FROM visible_trips WHERE visibility = 'public' OR (viewerId IS NULL AND accountId IS NULL)
          OR accountId = viewerId OR isEditor OR hasViewGrant
        ORDER BY tripOrder DESC`).bind(account?.id ?? null).all();
      const tripAccess = row => {
        if (!row?.accountId) return {};
        const canManage = row.accountId === account?.id;
        return {
          visibility:tripVisibility(row.visibility),
          canManage,
          ...(!canManage && (row.isEditor || row.hasViewGrant) ? {shared:true,canEdit:!!row.isEditor} : {}),
          ...(canManage ? {hasShare:row.visibility !== 'owner' && !!row.hasShare} : {})
        };
      };
      const trips = results.filter(row => !row.deleted && row.id.startsWith('trip-')).map(row => ({
        id:row.id,
        ...tripAccess(row),
        cover:row.cover,
        title:row.title || '新旅程',departureDate:row.departureDate,returnDate:row.returnDate
      }));
      const original = results.find(row => row.id === 'owner-itinerary');
      const showExample = includeExample && !account && !original &&
        !await env.DB.prepare('SELECT id FROM itineraries WHERE id = ?').bind('owner-itinerary').first();
      if ((original || showExample) && !original?.deleted) trips.push({
        id:null,
        ...tripAccess(original),
        cover:original?.cover,
        title:original?.title || '宜蘭旅行',
        departureDate:original?.departureDate || (includeExample ? '2026-12-12' : null),
        returnDate:original?.returnDate || (includeExample ? '2026-12-14' : null)
      });
      return json({trips,canEdit:!!account,account,canManageAccounts:canManageAccounts(account)});
    }
    if (request.method !== 'POST') return json({error:'Method not allowed'}, 405);
    if (!account) return json({error:'Sign-in required'}, 403);
    if (origin !== url.origin) return json({error:'Invalid origin'}, 403);
    const id = 'trip-' + crypto.randomUUID();
    const today = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const empty = {ids:[],notes:{}};
    if (url.searchParams.has('copy')) {
      const sourceId = url.searchParams.get('trip') ?? 'owner-itinerary';
      if (sourceId !== 'owner-itinerary' && !/^trip-[0-9a-f-]{36}$/.test(sourceId)) return json({error:'Invalid trip'}, 400);
      const copySource = `FROM itineraries AS source CROSS JOIN (SELECT ? AS accountId) AS viewer
        WHERE source.id = ? AND coalesce(json_extract(source.payload, '$.deleted'), 0) = 0
          AND (json_extract(source.payload, '$.accountId') = viewer.accountId OR (
            json_extract(source.payload, '$.accountId') IS NOT NULL
            AND coalesce(json_extract(source.payload, '$.visibility'), 'private') <> 'owner'
            AND json_extract(source.payload, '$.share.digest') IS NOT NULL
            AND (EXISTS (SELECT 1 FROM json_each(source.payload, '$.editors') WHERE key = viewer.accountId)
              OR EXISTS (SELECT 1 FROM itineraries AS grant_record
                WHERE grant_record.id = 'grant:' || viewer.accountId || ':' || source.id
                  AND json_extract(grant_record.payload, '$.digest') = json_extract(source.payload, '$.share.digest')))
          ))`;
      const source = await env.DB.prepare(`SELECT source.payload, source.revision ${copySource}`).bind(account.id,sourceId).first();
      if (!source) return json({error:'Trip not found'}, 404);
      const original = sourceId === 'owner-itinerary';
      const {editLock, share, editors, ...copy} = JSON.parse(source.payload);
      const title = (copy.title || (original ? '宜蘭旅行' : '新旅程')).slice(0, 95).replace(/[\uD800-\uDBFF]$/, '');
      const trip = {day1:empty, day2:empty, day3:empty, ...copy, title:title + '（副本）', accountId:account.id, visibility:'private'};
      if (original) {
        trip.useOriginalDefaults = true;
        if (!trip.dateRange && !trip.dates) {
          trip.dateRange = includeExample ? {departureDate:'2026-12-12',returnDate:'2026-12-14'}
            : {departureDate:today,returnDate:today};
        }
      }
      const result = await env.DB.prepare(`INSERT INTO itineraries (id,payload,revision)
        SELECT ?,?,1 ${copySource} AND source.revision = ? ON CONFLICT(id) DO NOTHING`)
        .bind(id,JSON.stringify(trip),account.id,sourceId,source.revision).run();
      return result.meta.changes ? json({id}, 201) : json({error:'Conflict'}, 409);
    }
    const trip = {title:'新旅程', dateRange:{departureDate:today,returnDate:today}, day1:empty, day2:empty, day3:empty,
      accountId:account.id, visibility:'private'};
    await env.DB.prepare('INSERT INTO itineraries (id,payload,revision) VALUES (?,?,1) ON CONFLICT(id) DO NOTHING').bind(id,JSON.stringify(trip)).run();
    return json({id}, 201);
  }
  const user = url.searchParams.get('trip') ?? 'owner-itinerary';
  if (user !== 'owner-itinerary' && !/^trip-[0-9a-f-]{36}$/.test(user)) return json({error:'Invalid trip'}, 400);
  const row = await env.DB.prepare('SELECT payload, revision FROM itineraries WHERE id = ?').bind(user).first();
  const stored = row ? JSON.parse(row.payload) : null;
  const {editLock, accountId, share, editors, visibility, cover, ...visibleTrip} = stored ?? {};
  const ownsTrip = !!accountId && accountId === account?.id;
  const isEditor = !!(account && accountId && share?.digest && visibility !== 'owner' &&
    Object.hasOwn(editors ?? {}, account.id));
  if (url.pathname === '/api/trip-share') {
    const mode = url.searchParams.get('mode');
    if (request.method === 'GET' && mode === 'link' && (ownsTrip || isEditor) && !stored.deleted) {
      const hasShare = !!share?.digest && visibility !== 'owner';
      return json({hasShare,token:hasShare ? share.token ?? null : null});
    }
    if (!ownsTrip || stored.deleted) return json({error:'Trip not found'}, 404);
    if (request.method === 'GET' && mode === 'editors') {
      return json({editors:share?.digest && visibility !== 'owner'
        ? Object.entries(editors ?? {}).map(([id,email]) => ({id,email})) : []});
    }
    if (request.method !== 'POST') return json({error:'Method not allowed'}, 405);
    if (origin !== url.origin) return json({error:'Trip not found'}, 404);
    if (mode === 'cover') {
      const value = (await request.json().catch(() => null))?.cover;
      if (typeof value !== 'string' || value.length > 80000 ||
          !/^(?:0[1-4]|data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2})?$/.test(value))
        return json({error:'Invalid cover'},400);
      const result = await env.DB.prepare(`UPDATE itineraries SET payload = json_set(payload, '$.cover', ?)
        WHERE id = ? AND json_extract(payload, '$.accountId') = ?
        AND coalesce(json_extract(payload, '$.deleted'), 0) = 0`).bind(value,user,account.id).run();
      return result.meta.changes ? json({ok:true}) : json({error:'Trip not found'},404);
    }
    if (['private','public','owner'].includes(mode)) {
      const result = await env.DB.prepare(`UPDATE itineraries
        SET payload = CASE WHEN ? = 'owner' THEN json_set(json_remove(payload, '$.share', '$.editors'), '$.visibility', 'owner')
          ELSE json_set(payload, '$.visibility', ?) END
        WHERE id = ? AND json_extract(payload, '$.accountId') = ? AND json_extract(payload, '$.deleted') IS NULL`)
        .bind(mode,mode,user,account.id).run();
      return result.meta.changes ? json({visibility:mode}) : json({error:'Trip not found'}, 404);
    }
    if (['invite','remove-editor'].includes(mode)) {
      if (!share?.digest || visibility === 'owner') return json({error:'Sharing unavailable'}, 409);
      return changeTripEditor(request, env.DB, user, account, mode);
    }
    if (!['view','revoke'].includes(mode)) return json({error:'Invalid sharing permission'}, 400);
    if (visibility === 'owner') return json({error:'Sharing unavailable for owner-only trips'}, 403);
    if (mode === 'revoke') {
      const result = await env.DB.prepare(`UPDATE itineraries SET payload = json_remove(payload, '$.share', '$.editors')
        WHERE id = ? AND json_extract(payload, '$.accountId') = ? AND json_extract(payload, '$.deleted') IS NULL
          AND coalesce(json_extract(payload, '$.visibility'), 'private') <> 'owner'`).bind(user,account.id).run();
      return result.meta.changes ? json({hasShare:false,token:null}) : json({error:'Conflict'}, 409);
    }
    if (share?.digest) return json({hasShare:true,token:share.token ?? null});
    const token = crypto.randomUUID() + crypto.randomUUID();
    const next = {mode,digest:await keyDigest(token),token};
    const result = await env.DB.prepare(`UPDATE itineraries SET payload = json_set(payload, '$.share', json(?))
      WHERE id = ? AND json_extract(payload, '$.accountId') = ? AND json_extract(payload, '$.deleted') IS NULL
        AND coalesce(json_extract(payload, '$.visibility'), 'private') <> 'owner'
        AND json_extract(payload, '$.share.digest') IS NULL`).bind(JSON.stringify(next),user,account.id).run();
    if (result.meta.changes) return json({hasShare:true,token});
    const existing = await env.DB.prepare(`SELECT json_extract(payload, '$.share.token') AS token FROM itineraries
      WHERE id = ? AND json_extract(payload, '$.accountId') = ? AND json_extract(payload, '$.deleted') IS NULL
        AND coalesce(json_extract(payload, '$.visibility'), 'private') <> 'owner'
        AND json_extract(payload, '$.share.digest') IS NOT NULL`).bind(user,account.id).first();
    return existing ? json({hasShare:true,token:existing.token}) : json({error:'Conflict'}, 409);
  }
  const token = request.headers.get('X-Trip-Share');
  const matchesLink = accountId && visibility !== 'owner' && share && /^[a-f0-9-]{72}$/.test(token ?? '') && share.digest === await keyDigest(token);
  if (token !== null && !matchesLink) return json({error:'Share link is invalid'}, 404);
  const canEdit = (ownsTrip && !matchesLink) || isEditor;
  if (accountId) {
    if (visibility === 'owner' && !ownsTrip) return json({error:'Trip not found'}, 404);
    const grantId = !ownsTrip && account && share ? 'grant:' + account.id + ':' + user : null;
    const grant = grantId && await env.DB.prepare('SELECT payload FROM itineraries WHERE id = ?').bind(grantId).first();
    const hasGrant = !!grant && JSON.parse(grant.payload).digest === share.digest;
    const shared = matchesLink || hasGrant || isEditor;
    const isPublic = visibility === 'public';
    if (!isPublic && !account && !matchesLink) return json({error:'Sign-in required'}, 401);
    if (!isPublic && !ownsTrip && !shared) return json({error:'Trip not found'}, 404);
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
    if (matchesLink && !share.token) {
      await env.DB.prepare(`UPDATE itineraries SET payload = json_set(payload, '$.share.token', ?)
        WHERE id = ? AND json_extract(payload, '$.share.digest') = ?
          AND json_extract(payload, '$.share.token') IS NULL AND json_extract(payload, '$.deleted') IS NULL
          AND coalesce(json_extract(payload, '$.visibility'), 'private') <> 'owner'`).bind(token,user,share.digest).run();
    }
    return json({tripData:stored ? visibleTrip : null, revision:row?.revision || 0, canEdit,
      ...(canEdit ? {supportsPlaceHours:true} : {}),
      ...(accountId ? {managed:true, ownsTrip, visibility:tripVisibility(visibility)} : {})});
  }
  if (!['PUT','DELETE'].includes(request.method)) return json({error:'Method not allowed'}, 405);
  if (!canEdit || (request.method === 'DELETE' && (!ownsTrip || matchesLink))) return json({error:'Trip permission required'}, 403);
  if (origin !== url.origin) return json({error:'Invalid origin'}, 403);
  if (request.method === 'DELETE') {
    await env.DB.prepare(`UPDATE itineraries SET payload = json_set(payload, '$.deleted', 1), revision = revision + 1
      WHERE id = ? AND json_extract(payload, '$.accountId') = ? AND json_extract(payload, '$.deleted') IS NULL`)
      .bind(user,account.id).run();
    return new Response(null,{status:204});
  }
  const body = await request.text();
  if (body.length > 1000000) return json({error:'Too large'}, 413);
  let data;
  try { data = JSON.parse(body); } catch { return json({error:'Invalid JSON'}, 400); }
  if (!Number.isSafeInteger(data?.revision) || data.revision < 0 || !data.tripData) return json({error:'Invalid data'}, 400);
  const clean = {accountId};
  if (stored?.useOriginalDefaults === true) clean.useOriginalDefaults = true;
  const {title, dates, dateRange} = data.tripData;
  if (title !== undefined) {
    if (typeof title !== 'string' || !title.trim() || title.length > 100) return json({error:'Invalid title'}, 400);
    clean.title = title;
  }
  const {reminder, stay, stays} = data.tripData;
  if (reminder !== undefined) {
    if (typeof reminder !== 'string' || reminder.length > 2000) return json({error:'Invalid reminder'}, 400);
    clean.reminder = reminder;
  }
  if (stays !== undefined) {
    if (!Array.isArray(stays)) return json({error:'Invalid stays'}, 400);
    clean.stays = [];
    for (const item of stays) {
      const validated = validateStay(item);
      if (typeof validated === 'string') return json({error:validated}, 400);
      clean.stays.push(validated);
    }
  } else if (stored?.stays !== undefined) {
    clean.stays = stored.stays;
  } else if (stay !== undefined) {
    const validated = validateStay(stay, stored?.stay?.mapUrl);
    if (typeof validated === 'string') return json({error:validated}, 400);
    clean.stay = validated;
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
    const previousHours = new Map(Array.isArray(stored?.customItems)
      ? stored.customItems.filter(place => typeof place?.hours === 'string').map(place => [place.id, place.hours]) : []);
    clean.customItems = [];
    for (const item of customItems) {
      if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !/^custom-[a-zA-Z0-9-]{1,80}$/.test(item.id) || seen.has(item.id) || !['attraction','restaurant'].includes(item.type)) return json({error:'Invalid place'}, 400);
      seen.add(item.id);
      const place = {id:item.id, type:item.type};
      for (const [key,max] of Object.entries({name:100,tag:50,location:300,hours:1000,desc:5000,highlight:300,mapUrl:2000})) {
        const value = item[key] ?? (key === 'hours' ? previousHours.get(item.id) : undefined) ?? '';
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
    const reminders = value?.reminders;
    if (!Array.isArray(ids) || ids.length > 100 || ids.some(id => typeof id !== 'string' || id.length > 100) || !notes || typeof notes !== 'object' || Array.isArray(notes)) return json({error:'Invalid schedule'}, 400);
    if (reminders !== undefined && (!reminders || typeof reminders !== 'object' || Array.isArray(reminders))) return json({error:'Invalid reminders'}, 400);
    const safeNotes = Object.create(null);
    const safeReminders = Object.create(null);
    for (const id of ids) {
      if (notes[id] !== undefined && (typeof notes[id] !== 'string' || notes[id].length > 5000)) return json({error:'Invalid note'}, 400);
      if (notes[id] !== undefined) safeNotes[id] = notes[id];
      if (reminders && Object.hasOwn(reminders, id)) {
        const reminder = reminders[id];
        if (typeof reminder !== 'string' || reminder.length > 300) return json({error:'Invalid stop reminder'}, 400);
        safeReminders[id] = reminder;
      }
    }
    clean[day] = {ids: [...new Set(ids)], notes:safeNotes};
    if (Object.keys(safeReminders).length) clean[day].reminders = safeReminders;
  }
  const payload = JSON.stringify(clean);
  const result = await env.DB.prepare(`UPDATE itineraries SET payload = json_set(?, '$.share', json_extract(payload, '$.share'),
    '$.cover', json_extract(payload, '$.cover'),
    '$.editors', json_extract(payload, '$.editors'),
    '$.visibility', coalesce(json_extract(payload, '$.visibility'), 'private')),
    revision = revision + 1 WHERE id = ? AND revision = ? AND json_extract(payload, '$.deleted') IS NULL
      AND (json_extract(payload, '$.accountId') = ? OR
        (coalesce(json_extract(payload, '$.visibility'), 'private') <> 'owner'
          AND json_extract(payload, '$.share.digest') IS NOT NULL
          AND EXISTS (SELECT 1 FROM json_each(itineraries.payload, '$.editors') WHERE key = ?)))`)
    .bind(payload,user,data.revision,account.id,account.id).run();
  if (!result.meta.changes) return json({error:'Conflict'}, 409);
  return json({revision:data.revision + 1});
}

async function foodRequest(request,db,account,url,origin) {
    if (!account) return json({error:'Sign-in required'},401)
    const key='food:'+account.id
    const imageKey = id => 'food-image:'+account.id+':'+id
    const imageRef = /^photo:[a-f0-9-]{36}$/
    if (request.method==='GET' && url.searchParams.has('photo')) {
      const id = url.searchParams.get('photo')
      if (!imageRef.test('photo:'+id)) return json({error:'Not found'},404)
      const row = await db.prepare('SELECT payload FROM itineraries WHERE id=?').bind(imageKey(id)).first()
      if (!row) return json({error:'Not found'},404)
      const bytes = Uint8Array.from(atob(JSON.parse(row.payload).jpeg),c=>c.charCodeAt(0))
      return new Response(bytes,{headers:{'Content-Type':'image/jpeg','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}})
    }
    if(request.method==='GET'){
      const row=await db.prepare('SELECT payload, revision FROM itineraries WHERE id = ?').bind(key).first()
      return json({cityField:true,owner:account.id,items:row?JSON.parse(row.payload).items:[],revision:row?.revision??0})
    }
    if(request.method!=='PUT') return json({error:'Method not allowed'},405)
    if(origin!==url.origin) return json({error:'Invalid origin'},403)
    const data=await request.json().catch(()=>null)
    const invalid=()=>json({error:'Invalid food list'},400)
    if(data?.owner!==account.id || !Number.isSafeInteger(data.revision) || data.revision<0 ||
       !Array.isArray(data.items) || data.items.length>2000) return invalid()
    const limits={restaurant:100,address:300,area:40,category:40,rating:6,status:3,hours:1000,photo:1500,note:1500}
    const current = await db.prepare('SELECT payload, revision FROM itineraries WHERE id=?').bind(key).first()
    if ((current?.revision ?? 0)!==data.revision) return json({error:'Conflict'},409)
    const before = new Set((current ? JSON.parse(current.payload).items : []).map(i=>i.photo).filter(v=>imageRef.test(v)))
    let upload, photo
    for(const item of data.items){
      if (typeof item?.photo==='string' && item.photo.startsWith('data:image/jpeg;base64,')) {
        if (upload || item.photo.length>900000) return invalid()
        upload = item.photo.slice(23)
        if (!/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(upload) || upload.length%4) return invalid()
        photo = item.photo = 'photo:'+crypto.randomUUID()
      }
      if(!item || Object.keys(item).some(k => k !== 'mapUrl' && k !== 'city' && !Object.hasOwn(limits,k)) ||
        (item.city !== undefined && (typeof item.city !== 'string' || item.city.length > 20)) ||
        (item.mapUrl !== undefined && (typeof item.mapUrl !== 'string' || item.mapUrl.length > 2000 ||
          (item.mapUrl && !item.mapUrl.startsWith('https://')))) ||
        Object.entries(limits).some(([k,n])=>typeof item[k]!=='string'||item[k].length>n) ||
        !item.restaurant.trim() || !['吃過','沒吃過'].includes(item.status) ||
        (item.photo && item.photo!==photo && !before.has(item.photo) && !item.photo.startsWith('https://')) ||
        !(Number(item.rating)>=0 && Number(item.rating)<=5)) return invalid()
    }
    const payload=JSON.stringify({items:data.items})
    if(new TextEncoder().encode(payload).length>1800000) return json({error:'List too large'},413)
    const discard = ref => db.prepare('DELETE FROM itineraries WHERE id=?').bind(imageKey(ref.slice(6))).run()
    if (upload) await db.prepare('INSERT INTO itineraries (id,payload) VALUES (?,?)').bind(imageKey(photo.slice(6)),JSON.stringify({jpeg:upload})).run()
    const result=data.revision===0
      ? await db.prepare('INSERT OR IGNORE INTO itineraries (id,payload,revision) VALUES (?,?,1)').bind(key,payload).run()
      : await db.prepare('UPDATE itineraries SET payload=?, revision=revision+1 WHERE id=? AND revision=?').bind(payload,key,data.revision).run()
    if (!result.meta.changes) {
      if (photo) await discard(photo)
      return json({error:'Conflict'},409)
    }
    for (const item of data.items) before.delete(item.photo)
    for (const ref of before) await discard(ref)
    return json({revision:data.revision+1,photo})
}
