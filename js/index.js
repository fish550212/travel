const list = document.getElementById('trips');
const card = list.firstElementChild;
const create = document.getElementById('create-trip');
const status = document.getElementById('trip-list-status');
const syncIcon = document.getElementById('trip-sync-icon');
const syncText = document.getElementById('trip-sync-text');
const retrySync = document.getElementById('retry-trip-sync');
const liveSite = document.getElementById('live-trip-site');
const removeDialog = document.getElementById('remove-trip-dialog');
const removeDescription = document.getElementById('remove-trip-description');
const cloudHosted = document.documentElement.dataset.cloud === 'true';
const githubHosted = window.location.hostname === 'fish550212.github.io';
if (githubHosted) create.hidden = true;
const sheetsApi = 'https://script.google.com/macros/s/AKfycbw0XuCer50X1oM-joR2A5bxCOjaCoA_HV8B2l-r8iNUdzx1w0efI6PkdhvZmUxPwhZe/exec';
let tripListRequest;
let hasLoadedTrips = false;
let pendingRemoval;
let signedIn;
let sharingTrip;
const shareLinkStorageKey = 'yilan-share-links';
let savedShareLinks = new Map();
const accountLink = new URLSearchParams(window.location.hash.slice(1));
let loginReturn = accountLink.get('login');
let resetToken;
let verificationToken;
if (loginReturn && !/^\/code_artifact\.html(?:\?trip=trip-[a-f0-9-]{36})?(?:#share=[a-f0-9-]{72})?$/.test(loginReturn)) {
    loginReturn = null;
}
const accountButton = document.getElementById('account-button');
const accountMenu = document.getElementById('account-menu');
const mobileAccountMenu = window.matchMedia('(max-width: 640px)');
const accountDialog = document.getElementById('account-dialog');
const accountForm = document.getElementById('account-form');
const accountStatus = document.getElementById('account-status');
const accountSubmit = document.getElementById('account-submit');
const resetCooldownKey = 'yilan-password-reset-cooldown';
const resetCooldownMs = 60_000;
let resetCooldownUntil = Number(sessionStorage.getItem(resetCooldownKey)) || 0;
let resetCooldownTimer;
const accountEmail = accountForm.elements.namedItem('email');
const accountPassword = accountForm.elements.namedItem('password');
const currentPassword = accountForm.elements.namedItem('currentPassword');
const confirmPassword = accountForm.elements.namedItem('confirmPassword');
const accountName = accountForm.elements.namedItem('displayName');
const shareDialog = document.getElementById('share-dialog');
const shareForm = document.getElementById('share-form');
const shareStatus = document.getElementById('share-status');
const visibilityStatus = document.getElementById('visibility-status');
const shareLink = document.getElementById('share-link');
const shareLinkLabel = document.getElementById('share-link-label');
const shareVisibility = shareForm.elements.namedItem('visibility');
const revokeShare = shareForm.querySelector('[value="revoke"]');
const generateShare = shareForm.querySelector('[value="generate"]');
const shareLinkFields = document.getElementById('share-link-fields');
const shareLinkNotice = document.getElementById('share-link-notice');

function setShareBusy(busy) {
    for (const control of shareForm.querySelectorAll('button, select')) control.disabled = busy;
}

function restoreShareLinks(account) {
    savedShareLinks.clear();
    try {
        const saved = JSON.parse(sessionStorage.getItem(shareLinkStorageKey));
        if (account && saved?.accountId === account.id && Array.isArray(saved.links)) {
            savedShareLinks = new Map(saved.links);
        } else {
            sessionStorage.removeItem(shareLinkStorageKey);
        }
    } catch { /* The dialog can retain links in memory if storage is unavailable. */ }
}

function rememberShareLink(id, token) {
    if (token) savedShareLinks.set(id, token);
    else if (!savedShareLinks.delete(id)) return;
    try {
        sessionStorage.setItem(shareLinkStorageKey, JSON.stringify({accountId:signedIn?.id, links:[...savedShareLinks]}));
    } catch { /* Keep the in-memory value if storage is unavailable. */ }
}

function showShareState() {
    const ownerOnly = sharingTrip.visibility === 'owner';
    const hasShare = !ownerOnly && sharingTrip.hasShare;
    if (!hasShare) rememberShareLink(sharingTrip.id, null);
    const token = hasShare && savedShareLinks.get(sharingTrip.id);
    shareLink.value = token ? new URL(tripUrl(sharingTrip.id) + '#share=' + token, location.href).href : '';
    shareLinkLabel.hidden = !token;
    shareLinkFields.hidden = generateShare.hidden = ownerOnly;
    revokeShare.hidden = shareLinkNotice.hidden = !hasShare;
    if (ownerOnly) shareStatus.textContent = '';
}
shareDialog.addEventListener('cancel', event => {
    if (shareVisibility.disabled) event.preventDefault();
});

for (const dialog of [accountDialog, shareDialog]) {
    dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
}

{
    const dialog = accountDialog;
    let startedOnBackdrop = false;
    const isBackdrop = event => {
        if (event.target !== dialog) return false;
        const {left, right, top, bottom} = dialog.getBoundingClientRect();
        return event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom;
    };
    dialog.addEventListener('pointerdown', event => {
        startedOnBackdrop = isBackdrop(event);
    });
    dialog.addEventListener('click', event => {
        if (startedOnBackdrop && isBackdrop(event)) dialog.close();
        startedOnBackdrop = false;
    });
}

function updateResetButton() {
    clearTimeout(resetCooldownTimer);
    if (accountSubmit.value !== 'reset') return;

    const remaining = Math.max(0, resetCooldownUntil - Date.now());
    accountSubmit.disabled = remaining > 0;
    accountSubmit.textContent = remaining
        ? `重新寄送（${Math.ceil(remaining / 1000)} 秒）`
        : '寄送重設信';
    if (remaining) {
        resetCooldownTimer = setTimeout(updateResetButton, remaining % 1000 || 1000);
    }
}

function showAccountMode(mode) {
    const login = mode === 'login';
    const reset = mode === 'reset';
    const register = mode === 'register';
    const registrationSent = mode === 'registration-sent';
    const verify = mode === 'verify';
    const changePassword = mode === 'change-password';
    const newPassword = mode === 'new-password' || changePassword;
    const hideEmail = newPassword || verify || registrationSent;
    document.getElementById('account-email-field').hidden = hideEmail;
    accountEmail.disabled = hideEmail;
    accountEmail.value = '';
    document.getElementById('account-confirm-field').hidden = !newPassword;
    confirmPassword.disabled = !newPassword;
    confirmPassword.value = '';
    document.getElementById('account-email-label').textContent = register ? '註冊信箱' : '帳號';
    document.getElementById('account-password-label').textContent = register ? '註冊密碼' : newPassword ? '新密碼' : '密碼';
    document.getElementById('account-name-field').hidden = !register;
    accountName.disabled = !register;
    document.getElementById('account-current-password-field').hidden = !changePassword;
    currentPassword.disabled = !changePassword;
    currentPassword.value = '';
    const title = {login:'登入',register:'註冊帳號',reset:'忘記密碼','new-password':'設定新密碼',
        verify:'完成註冊','registration-sent':'註冊帳號','change-password':'修改密碼'}[mode];
    document.getElementById('account-title').textContent = title;
    document.getElementById('account-password-field').hidden = reset || registrationSent;
    document.getElementById('account-links').hidden = !login;
    document.getElementById('account-back').hidden = login || changePassword;
    document.getElementById('account-cancel').hidden = !login && !changePassword;
    accountPassword.disabled = reset || registrationSent;
    accountPassword.value = '';
    accountPassword.autocomplete = login || verify ? 'current-password' : 'new-password';
    accountStatus.textContent = '';
    accountSubmit.value = mode;
    accountSubmit.textContent = reset ? '寄送重設信' : newPassword ? '儲存新密碼' : title;
    accountSubmit.hidden = registrationSent;
    accountSubmit.disabled = registrationSent;
    updateResetButton();
}

function clearAccountLink() {
    resetToken = verificationToken = null;
    const {accountLink: savedLink, ...state} = history.state ?? {};
    if (savedLink) history.replaceState(state, '', location.href);
}

for (const button of accountForm.querySelectorAll('[data-account-mode]')) {
    button.addEventListener('click', () => {
        if (button.dataset.accountMode === 'login') clearAccountLink();
        showAccountMode(button.dataset.accountMode);
        accountEmail.focus();
    });
}

function openAccount(mode = verificationToken ? 'verify' : resetToken ? 'new-password' : 'login') {
    accountForm.reset();
    showAccountMode(mode);
    if (!accountDialog.open) accountDialog.showModal();
}

function openLinkedAccountForm(link, savedLink) {
    if (!cloudHosted) return;
    const urlLink = {reset:link.get('reset'),verify:link.get('verify')};
    const hasUrlLink = urlLink.reset || urlLink.verify;
    const activeLink = hasUrlLink ? urlLink : savedLink;
    if (!activeLink?.reset && !activeLink?.verify) return;

    resetToken = activeLink.reset;
    verificationToken = activeLink.verify;
    if (hasUrlLink) {
        history.replaceState({...history.state,accountLink:activeLink}, '', location.pathname + location.search);
    }
    openAccount();
    if (verificationToken) accountStatus.textContent = '請輸入註冊時設定的密碼以完成驗證。';
    accountPassword.focus();
}

async function changeAccount(action, fields = {}) {
    const response = await fetch('./api/account', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action,...fields})
    });
    if (!response.ok) {
        if (action === 'reset' && response.status === 404) throw new Error('查無此帳號，請確認輸入的信箱。');
        if (action === 'register' && response.status === 503) throw new Error('目前無法寄送驗證信，請稍後再試。');
        if (action === 'register' && response.status === 409) {
            const result = await response.json().catch(() => null);
            throw new Error(result?.error === 'Verification already requested'
                ? '此信箱已申請註冊，請查收驗證信，或稍後再試。'
                : '此信箱已註冊，請返回登入或使用忘記密碼。');
        }
        if (action === 'verify' && response.status === 410) throw new Error('驗證連結無效或已過期，請重新註冊。');
        if (action === 'verify' && response.status === 401) throw new Error('請輸入註冊時設定的密碼。');
        if (action === 'change-password' && response.status === 401) throw new Error('目前密碼不正確。');
        if (action === 'change-password' && response.status === 403) throw new Error('登入已失效，請重新登入。');
        const errors = {400:'請檢查信箱、密碼和使用者名稱。',401:'信箱或密碼錯誤。',409:'此信箱已註冊。',429:'嘗試次數過多，請稍後再試。'};
        const resetErrors = {400:'請檢查信箱或密碼格式。',410:'重設連結無效或已過期，請重新申請。',503:'目前無法寄送重設信，請稍後再試。'};
        const message = (action === 'reset' || action === 'new-password') && resetErrors[response.status];
        throw new Error(message || errors[response.status] || '目前無法完成帳號操作。');
    }
    if (['reset','new-password','register','verify','change-password'].includes(action)) return;
    if (action !== 'logout' && loginReturn) {
        window.location.replace(loginReturn);
        return;
    }
    if (tripListRequest) await tripListRequest;
    await loadTrips();
}

function setAccountMenu(open) {
    if (open && !accountMenu.open) {
        document.getElementById('account-info-name').textContent = signedIn.displayName || '未設定';
        document.getElementById('account-info-email').textContent = signedIn.email;
        if (mobileAccountMenu.matches) accountMenu.showModal();
        else accountMenu.show();
    } else if (!open && accountMenu.open) {
        accountMenu.close();
    }
    if (signedIn) accountButton.setAttribute('aria-expanded', String(open));
    else accountButton.removeAttribute('aria-expanded');
}

accountButton.addEventListener('click', () => {
    if (!signedIn) { openAccount(); return; }
    setAccountMenu(!accountMenu.open);
});

document.addEventListener('click', event => {
    if (accountMenu.open && (event.target === accountMenu ||
        (!accountButton.contains(event.target) && !accountMenu.contains(event.target)))) {
        setAccountMenu(false);
    }
});

document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !accountMenu.open) return;
    event.preventDefault();
    setAccountMenu(false);
    accountButton.focus();
});

mobileAccountMenu.addEventListener('change', () => {
    if (!accountMenu.open) return;
    setAccountMenu(false);
    accountButton.focus();
});

document.getElementById('account-logout').addEventListener('click', async () => {
    setAccountMenu(false);
    accountButton.disabled = true;
    try { await changeAccount('logout'); }
    catch (error) { status.textContent = error.message; }
    finally {
        accountButton.disabled = false;
        accountButton.focus();
    }
});

document.getElementById('open-change-password').addEventListener('click', () => {
    setAccountMenu(false);
    openAccount('change-password');
    currentPassword.focus();
});

accountEmail.addEventListener('input', () => {
    if (accountSubmit.value === 'register' ||
        (accountSubmit.value === 'reset' && Date.now() >= resetCooldownUntil)) {
        accountStatus.textContent = '';
    }
});

accountForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (accountSubmit.disabled) return;
    const action = accountSubmit.value;
    const {confirmPassword:confirmation, ...fields} = Object.fromEntries(new FormData(accountForm));
    accountStatus.textContent = '';
    if (['new-password','change-password'].includes(action)) {
        if (fields.password !== confirmation) {
            accountStatus.textContent = '兩次輸入的密碼不一致。';
            confirmPassword.focus();
            return;
        }
        if (action === 'new-password') fields.token = resetToken;
    }
    if (action === 'verify') fields.token = verificationToken;
    for (const button of accountForm.querySelectorAll('button')) button.disabled = true;
    try {
        await changeAccount(action, fields);
        if (action === 'reset') {
            resetCooldownUntil = Date.now() + resetCooldownMs;
            sessionStorage.setItem(resetCooldownKey, String(resetCooldownUntil));
            accountStatus.textContent = '已寄送密碼重設信';
            return;
        }
        if (action === 'register') {
            accountForm.reset();
            showAccountMode('registration-sent');
            accountStatus.textContent = '已寄送帳號驗證信，請開啟信中的連結完成註冊。';
            return;
        }
        if (['new-password','verify','change-password'].includes(action)) {
            clearAccountLink();
            await loadTrips();
            showAccountMode('login');
            accountStatus.textContent = action === 'verify' ? '信箱已驗證，請登入。' : '密碼已更新，請用新密碼登入。';
            accountEmail.focus();
            return;
        }
        accountDialog.close();
        accountForm.reset();
    } catch (error) {
        if (!['reset','register'].includes(action) || accountEmail.value === fields.email) {
            accountStatus.textContent = error.message;
        }
    } finally {
        for (const button of accountForm.querySelectorAll('button')) button.disabled = false;
        accountSubmit.disabled = accountSubmit.hidden;
        updateResetButton();
        if (accountSubmit.value === 'registration-sent') document.getElementById('account-back').focus();
    }
});

shareVisibility.addEventListener('change', async () => {
    const mode = shareVisibility.value;
    const params = new URLSearchParams({mode});
    if (sharingTrip.id) params.set('trip', sharingTrip.id);
    visibilityStatus.textContent = '';
    setShareBusy(true);
    try {
        const response = await fetchTripApi('api/trip-share?' + params, {method:'POST'});
        if (!response.ok) throw new Error();
        sharingTrip.visibility = mode;
        if (mode === 'owner') sharingTrip.hasShare = false;
        showShareState();
        visibilityStatus.textContent = {
            public:'所有人都可以觀看這筆行程。',private:'已改為私人。',owner:'已改為只有自己可看。'
        }[mode];
    } catch {
        shareVisibility.value = sharingTrip.visibility;
        visibilityStatus.textContent = '無法儲存變更，請重試。';
    } finally {
        setShareBusy(false);
    }
});

shareForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (sharingTrip.visibility === 'owner') return;
    const mode = event.submitter?.value === 'revoke' ? 'revoke' : 'view';
    const params = new URLSearchParams({mode});
    if (sharingTrip.id) params.set('trip', sharingTrip.id);
    shareStatus.textContent = '';
    setShareBusy(true);
    try {
        const response = await fetchTripApi('api/trip-share?' + params, {method:'POST'});
        if (!response.ok) throw new Error();
        const {token} = await response.json();
        sharingTrip.hasShare = !!token;
        rememberShareLink(sharingTrip.id, token);
        showShareState();
        if (!token) shareStatus.textContent = '已撤銷分享，原有網址已失效。';
        else {
            try {
                await navigator.clipboard.writeText(shareLink.value);
                shareStatus.textContent = '已複製分享網址。';
            } catch {
                shareLink.focus();
                shareLink.select();
                shareStatus.textContent = '請複製下方網址。';
            }
        }
    } catch {
        shareStatus.textContent = '目前無法更新分享設定，請重試。';
    } finally {
        setShareBusy(false);
    }
});

function showSync(icon, label) {
    syncIcon.className = 'fa-solid ' + icon;
    syncText.textContent = label;
}

function tripUrl(id) {
    return './code_artifact.html' + (id ? '?trip=' + encodeURIComponent(id) : '');
}

async function fetchTripApi(path, options = {}) {
    if (!githubHosted) return fetch('./' + path, options);
    const response = await fetch(sheetsApi, {
        method:'POST', headers:{'Content-Type':'text/plain;charset=UTF-8'},
        body:JSON.stringify({action:'travel-list'})
    });
    if (!response.ok) return response;
    const data = await response.json();
    const status = data.error ? ({not_found:404,locked:423}[data.error] ?? 503) : 200;
    return new Response(JSON.stringify(data), {status});
}

function formatTripDates(departure, returning) {
    if (!departure || !returning) return '';
    const start = departure.replaceAll('-', '/');
    if (departure === returning) return start;
    const end = departure.slice(0, 4) === returning.slice(0, 4) ? returning.slice(5) : returning;
    return start + ' – ' + end.replaceAll('-', '/');
}

document.addEventListener('click', event => {
    for (const settings of list.querySelectorAll('.trip-settings[open]')) {
        if (!settings.contains(event.target)) settings.open = false;
    }
});
document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || removeDialog.open) return;
    const settings = list.querySelector('.trip-settings[open]');
    if (settings) {
        settings.open = false;
        settings.querySelector('summary').focus();
    }
});

function confirmRemoval(trip, entry, button) {
    pendingRemoval = {trip, entry, button};
    removeDescription.textContent = '確定要從旅行列表刪除「' + trip.title + '」嗎？';
    removeDialog.returnValue = '';
    removeDialog.showModal();
}

removeDialog.addEventListener('close', () => {
    const removal = pendingRemoval;
    pendingRemoval = undefined;
    if (removeDialog.returnValue === 'delete' && removal) {
        void removeTrip(removal.trip, removal.entry, removal.button);
    }
});

async function removeTrip(trip, entry, button) {
    button.disabled = true;
    status.textContent = '';
    try {
        const endpoint = 'api/itinerary' + (trip.id ? '?trip=' + encodeURIComponent(trip.id) : '');
        const response = await fetch('./' + endpoint, {method: 'DELETE'});
        if (response.status === 401) {
            openAccount();
            return;
        }
        if (response.status === 403) {
            status.textContent = '請使用建立此旅程的帳戶登入後再刪除。';
            return;
        }
        if (!response.ok) throw new Error('Could not remove trip');
        rememberShareLink(trip.id, null);
        const neighbor = entry.nextElementSibling ?? entry.previousElementSibling;
        entry.remove();
        (neighbor?.querySelector('summary') ?? create).focus();
        if (!list.firstElementChild) status.textContent = '目前沒有旅行。';
    } catch {
        status.textContent = '目前無法刪除旅程，請稍後再試。';
    } finally {
        button.disabled = false;
    }
}

async function copyTrip(trip, button) {
    button.disabled = true;
    status.textContent = '';
    try {
        const params = new URLSearchParams({copy:'1'});
        if (trip.id) params.set('trip', trip.id);
        const response = await fetchTripApi('api/trips?' + params, {method:'POST'});
        if (!githubHosted && response.status === 403) {
            openAccount();
            return;
        }
        if (!response.ok) throw new Error('Could not copy trip');
        const {id} = await response.json();
        window.location.href = tripUrl(id);
    } catch {
        status.textContent = '目前無法複製旅程，請稍後再試。';
    } finally {
        button.disabled = false;
    }
}

function loadTrips() {
    tripListRequest ??= fetchTrips().finally(() => { tripListRequest = undefined; });
    return tripListRequest;
}

function refreshLocalTripCard() {
    let draft;
    try { draft = JSON.parse(sessionStorage.getItem('yilan_trip_preview')); } catch { /* Storage can be unavailable for local files. */ }
    const preview = new URLSearchParams(window.location.hash.slice(1));
    const fromFile = window.location.protocol === 'file:';
    const title = (fromFile && preview.get('title')) || draft?.title;
    const departure = (fromFile && preview.get('departureDate')) || draft?.dateRange?.departureDate || draft?.dates?.day1;
    const returning = (fromFile && preview.get('returnDate')) || draft?.dateRange?.returnDate || draft?.dates?.day3;
    if (title) card.querySelector('strong').textContent = title;
    if (departure && returning) {
        const dates = card.querySelector('.trip-dates');
        dates.textContent = formatTripDates(departure, returning);
        dates.hidden = false;
    }
}

async function fetchTrips() {
    if (!cloudHosted && !githubHosted) {
        refreshLocalTripCard();
        card.hidden = false;
        status.textContent = '';
        list.removeAttribute('aria-busy');
        showSync('fa-desktop', '本機預覽');
        liveSite.hidden = false;
        return false;
    }
    retrySync.hidden = true;
    showSync('fa-cloud', '同步中');
    if (!hasLoadedTrips) {
        list.setAttribute('aria-busy', 'true');
        status.textContent = '資料載入中…';
    }
    try {
        const response = await fetchTripApi('api/trips', {cache: 'no-store'});
        if (!response.ok) throw new Error('Could not load trips');
        const {trips, account, canEdit} = await response.json();
        if (!hasLoadedTrips || signedIn?.id !== account?.id) restoreShareLinks(account);
        signedIn = account;
        accountButton.hidden = githubHosted;
        const accountLabel = account ? '帳戶選單' : '登入／註冊';
        accountButton.setAttribute('aria-label', accountLabel);
        accountButton.title = accountLabel;
        setAccountMenu(!!account && accountMenu.open);
        create.title = canEdit ? '新增旅程' : '登入後新增旅程';
        list.replaceChildren(...trips.map(trip => {
            const entry = card.cloneNode(true);
            entry.hidden = false;
            const settings = entry.querySelector('.trip-settings');
            const canManage = !githubHosted && !!account && trip.canManage === true;
            settings.hidden = !canManage;
            settings.querySelector('summary').setAttribute('aria-label', '「' + trip.title + '」行程設定');
            entry.querySelector('a').href = tripUrl(trip.id);
            entry.querySelector('strong').textContent = trip.title;
            const dates = entry.querySelector('.trip-dates');
            dates.textContent = formatTripDates(trip.departureDate, trip.returnDate);
            dates.hidden = !dates.textContent;
            const shareButton = entry.querySelector('.share-trip');
            shareButton.hidden = !canManage;
            shareButton.addEventListener('click', () => {
                sharingTrip = trip;
                shareForm.reset();
                shareVisibility.value = trip.visibility;
                showShareState();
                shareStatus.textContent = '';
                visibilityStatus.textContent = '';
                shareDialog.showModal();
            });
            const copyButton = entry.querySelector('.copy-trip');
            copyButton.hidden = !canManage;
            copyButton.setAttribute('aria-label', '複製「' + trip.title + '」');
            copyButton.title = '複製旅程';
            copyButton.addEventListener('click', () => copyTrip(trip, copyButton));
            const button = entry.querySelector('.delete-trip');
            button.hidden = !canManage;
            button.setAttribute('aria-label', '刪除「' + trip.title + '」');
            button.title = '刪除旅程';
            button.addEventListener('click', () => confirmRemoval(trip, entry, button));
            return entry;
        }));
        status.textContent = trips.length ? '' : '目前沒有可觀看的旅程。';
        if (!hasLoadedTrips) list.classList.add('data-reveal');
        hasLoadedTrips = true;
        showSync('fa-circle-check', '雲端已同步');
        return true;
    } catch {
        if (!hasLoadedTrips) status.textContent = '暫時無法載入旅行列表。';
        showSync('fa-circle-exclamation', '暫時無法同步');
        retrySync.hidden = false;
        return false;
    } finally {
        list.removeAttribute('aria-busy');
    }
}

create.addEventListener('click', async () => {
    if (githubHosted) return;
    if (!cloudHosted && !githubHosted) {
        window.location.href = liveSite.href;
        return;
    }
    if (!signedIn) {
        openAccount();
        if (verificationToken) accountStatus.textContent = '請輸入註冊時設定的密碼以完成驗證。';
        return;
    }
    create.disabled = true;
    status.textContent = '';
    try {
        const response = await fetchTripApi('api/trips', {method: 'POST'});
        if (!githubHosted && response.status === 403) {
            openAccount();
            return;
        }
        if (!response.ok) throw new Error('Could not create trip');
        const {id} = await response.json();
        window.location.href = tripUrl(id);
    } catch {
        status.textContent = '目前無法新增旅程，請稍後再試。';
    } finally {
        create.disabled = false;
    }
});
retrySync.addEventListener('click', loadTrips);
document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void loadTrips();
});
window.addEventListener('pageshow', event => {
    if (event.persisted) void loadTrips();
});
window.addEventListener('hashchange', () => {
    openLinkedAccountForm(new URLSearchParams(window.location.hash.slice(1)));
});
openLinkedAccountForm(accountLink, history.state?.accountLink);
void loadTrips().then(() => {
    if (!cloudHosted || resetToken || verificationToken) return;
    if (!loginReturn) return;
    if (signedIn) window.location.replace(loginReturn);
    else openAccount();
});
