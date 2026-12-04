const list = document.getElementById('trips');
const card = list.firstElementChild;
const create = document.getElementById('create-trip');
const status = document.getElementById('trip-list-status');
const syncStatus = document.getElementById('trip-sync-status');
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

shareDialog.querySelector('[data-close]').addEventListener('click', () => shareDialog.close());

const accountControls = cloudHosted && !githubHosted ? initializeAccount({
    async refreshAccount() {
        if (tripListRequest) await tripListRequest;
        await loadTrips();
    },
    reportError: message => { status.textContent = message; },
    handleLinks:true
}) : null;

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

function showSync(icon, label, color = '') {
    renderAccountSyncStatus(syncStatus, {text:label,icon,color});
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
            accountControls?.openAccount();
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
            accountControls?.openAccount();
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
        const {trips, account, canEdit, canManageAccounts} = await response.json();
        if (!hasLoadedTrips || signedIn?.id !== account?.id) restoreShareLinks(account);
        signedIn = account;
        accountControls?.update({account,canManageAccounts});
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
        showSync('fa-cloud', '已同步', 'text-emerald-300');
        return true;
    } catch {
        if (!hasLoadedTrips) status.textContent = '暫時無法載入旅行列表。';
        showSync('fa-circle-exclamation', '暫時無法同步', 'text-rose-300');
        if (signedIn) syncStatus.append(retrySync);
        else status.after(retrySync);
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
        accountControls?.openAccount();
        return;
    }
    create.disabled = true;
    status.textContent = '';
    try {
        const response = await fetchTripApi('api/trips', {method: 'POST'});
        if (!githubHosted && response.status === 403) {
            accountControls?.openAccount();
            return;
        }
        if (!response.ok) throw new Error('Could not create trip');
        const {id} = await response.json();
        window.location.href = tripUrl(id) + '#new-trip';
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
void loadTrips().then(() => accountControls?.restoreLogin());
