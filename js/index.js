const banner = document.getElementById('trip-banner');
if (banner) {
    const bannerNumber = String(1 + Math.floor(Math.random() * 4)).padStart(2, '0');
    const bannerImage = new Image();
    banner.dataset.banner = bannerNumber;
    bannerImage.addEventListener('load', () => {
        banner.style.setProperty('--trip-banner-image', 'url("' + bannerImage.src + '")');
    }, {once: true});
    bannerImage.src = './images/trip-banner-' + bannerNumber + '.png';
}

const list = document.getElementById('trips');
const card = list.firstElementChild;
const sharedTrips = document.getElementById('shared-trips');
const exploreTrips = document.getElementById('explore-trips');
const tripSearch = document.getElementById('trip-search');
const tripSearchStatus = document.getElementById('trip-search-status');
const clearTripSearch = document.getElementById('clear-trip-search');

function normalizeTripSearch(value) {
    return value.normalize('NFKC').toLowerCase().replace(/(\d)[.-](?=\d)/g, '$1/').trim();
}

function applyTripSearch() {
    const query = normalizeTripSearch(tripSearch.value);
    const terms = query ? query.split(/\s+/) : [];
    let matchCount = 0;
    for (const entries of [list, sharedTrips, exploreTrips]) {
        for (const entry of entries.children) {
            if (entry.hidden) continue;
            const text = normalizeTripSearch(entry.textContent + ' ' + (entry.dataset.tripDates || ''));
            const matches = terms.every(term => text.includes(term));
            entry.toggleAttribute('data-search-hidden', !matches);
            if (matches && !entries.closest('[hidden]')) matchCount++;
        }
    }
    clearTripSearch.hidden = !tripSearch.value;
    tripSearchStatus.hidden = !query || matchCount > 0;
    tripSearchStatus.textContent = tripSearchStatus.hidden ? '' : '找不到符合的旅程。';
}

tripSearch.addEventListener('input', applyTripSearch);
document.getElementById('trip-search-form').addEventListener('submit', event => {
    event.preventDefault();
    applyTripSearch();
});
clearTripSearch.addEventListener('click', () => {
    tripSearch.value = '';
    applyTripSearch();
    tripSearch.focus();
});

const sharedTripsEmpty = document.getElementById('shared-trips-empty');
const exploreTripsEmpty = document.getElementById('explore-trips-empty');
const create = document.getElementById('create-trip');
const status = document.getElementById('trip-list-status');
const syncStatus = document.getElementById('trip-sync-status');
const retrySync = document.getElementById('retry-trip-sync');
const liveSite = document.getElementById('live-trip-site');
const tripSettingsDialog = document.getElementById('trip-settings-dialog');
const tripSettingsTitle = document.getElementById('trip-settings-title');
const tripSettingsShare = document.getElementById('trip-settings-share');
const tripSettingsCopy = document.getElementById('trip-settings-copy');
const tripSettingsDelete = document.getElementById('trip-settings-delete');
const removeDialog = document.getElementById('remove-trip-dialog');
const removeDescription = document.getElementById('remove-trip-description');
const cloudHosted = document.documentElement.dataset.cloud === 'true';
const githubHosted = window.location.hostname === 'fish550212.github.io';
if (githubHosted) create.hidden = true;
const sheetsApi = 'https://script.google.com/macros/s/AKfycbw0XuCer50X1oM-joR2A5bxCOjaCoA_HV8B2l-r8iNUdzx1w0efI6PkdhvZmUxPwhZe/exec';
let tripListRequest;
let hasLoadedTrips = false;
let pendingRemoval;
let selectedTripSettings;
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
const shareVisibilityField = document.getElementById('share-visibility-field');
const revokeShare = shareForm.querySelector('[value="revoke"]');
const generateShare = shareForm.querySelector('[value="generate"]');
const shareLinkFields = document.getElementById('share-link-fields');
const tripEditorFields = document.getElementById('trip-editor-fields');
const tripEditorEmail = document.getElementById('trip-editor-email');
const tripEditorStatus = document.getElementById('trip-editor-status');
const tripEditorList = document.getElementById('trip-editor-list');

function showTripListStatus(message, isError = false) {
    status.textContent = message;
    status.classList.toggle('is-error', isError);
}

function setShareBusy(busy) {
    for (const control of shareForm.querySelectorAll('button, select')) control.disabled = busy;
    tripEditorEmail.disabled = busy;
}

function sharingEndpoint(mode) {
    const params = new URLSearchParams({mode});
    if (sharingTrip.id) params.set('trip', sharingTrip.id);
    return 'api/trip-share?' + params;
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
    const canManage = sharingTrip.canManage;
    const ownerOnly = sharingTrip.visibility === 'owner';
    const hasShare = !ownerOnly && sharingTrip.hasShare;
    const token = hasShare && sharingTrip.token;
    shareLink.value = token ? new URL(tripUrl(sharingTrip.id) + '#share=' + token, location.href).href : '';
    shareLinkLabel.hidden = !token;
    shareVisibilityField.hidden = !canManage;
    shareLinkFields.hidden = ownerOnly;
    generateShare.hidden = ownerOnly || (!canManage && !hasShare);
    generateShare.textContent = hasShare ? '分享網址' : '建立分享網址';
    revokeShare.hidden = !canManage || !hasShare;
    tripEditorFields.hidden = !canManage || !hasShare;
    if (tripEditorFields.hidden) {
        tripEditorList.replaceChildren();
        tripEditorStatus.textContent = '';
    }
    if (ownerOnly) shareStatus.textContent = '';
}
shareDialog.addEventListener('cancel', event => {
    if (shareVisibility.disabled) event.preventDefault();
});

shareDialog.querySelector('[data-close]').addEventListener('click', () => shareDialog.close());

async function loadShareLink() {
    const endpoint = sharingEndpoint('link');
    const response = await fetchTripApi(endpoint, {cache:'no-store'});
    if (!response.ok) throw new Error();
    let link = await response.json();
    const savedToken = savedShareLinks.get(sharingTrip.id);
    if (link.hasShare && !link.token && savedToken && sharingTrip.canManage) {
        const path = 'api/itinerary' + (sharingTrip.id ? '?trip=' + encodeURIComponent(sharingTrip.id) : '');
        const recovered = await fetchTripApi(path, {headers:{'X-Trip-Share':savedToken},cache:'no-store'});
        if (recovered.ok) {
            const refreshed = await fetchTripApi(endpoint, {cache:'no-store'});
            if (!refreshed.ok) throw new Error();
            link = await refreshed.json();
        }
    }
    Object.assign(sharingTrip, link);
    showShareState();
    if (link.hasShare && !link.token) {
        shareStatus.textContent = '原分享網址仍有效。開啟原網址一次後，即可在這裡複製。';
    }
}

async function copyShareLink() {
    if (!shareLink.value) {
        shareStatus.textContent = '原分享網址仍有效。開啟原網址一次後，即可在這裡複製。';
        return;
    }
    try {
        await navigator.clipboard.writeText(shareLink.value);
        shareStatus.textContent = '已複製分享網址。';
    } catch {
        shareLink.focus();
        shareLink.select();
        shareStatus.textContent = '請複製下方網址。';
    }
}

async function loadTripEditors() {
    try {
        const response = await fetchTripApi(sharingEndpoint('editors'), {cache:'no-store'});
        if (!response.ok) throw new Error();
        const {editors} = await response.json();
        tripEditorList.replaceChildren(...editors.map(({id,email}) => {
            const row = document.createElement('li');
            const address = document.createElement('span');
            address.textContent = email;
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'ui-control ui-small ui-filter';
            remove.textContent = '移除';
            remove.setAttribute('aria-label', '移除編輯人員 ' + email);
            remove.addEventListener('click', () => void changeTripEditor('remove-editor', {id}));
            row.append(address,remove);
            return row;
        }));
        return true;
    } catch {
        tripEditorStatus.textContent = '無法載入編輯人員，請關閉視窗後重試。';
        return false;
    }
}

async function changeTripEditor(mode, details) {
    tripEditorStatus.textContent = '';
    setShareBusy(true);
    try {
        const response = await fetchTripApi(sharingEndpoint(mode), {
            method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(details)
        });
        if (!response.ok) {
            const {error} = await response.json().catch(() => ({}));
            const messages = {
                'Invalid email':'請輸入有效的電子信箱。',
                'Account not found':'這個電子信箱尚未註冊。',
                'Already owns trip':'你已是這筆旅程的建立者。',
                'Sharing unavailable':'請先建立分享網址。'
            };
            tripEditorStatus.textContent = messages[error] || '無法更新編輯人員，請重試。';
            return;
        }
        if (mode === 'invite') tripEditorEmail.value = '';
        if (await loadTripEditors()) {
            tripEditorStatus.textContent = mode === 'invite' ? '已送出邀請。' : '已移除編輯權限。';
        }
    } catch {
        tripEditorStatus.textContent = '無法更新編輯人員，請重試。';
    } finally {
        setShareBusy(false);
    }
}

const accountControls = cloudHosted && !githubHosted ? initializeAccount({
    async refreshAccount() {
        if (tripListRequest) await tripListRequest;
        await loadTrips();
    },
    reportError: message => showTripListStatus(message, true),
    handleLinks:true
}) : null;

shareVisibility.addEventListener('change', async () => {
    const mode = shareVisibility.value;
    visibilityStatus.textContent = '';
    setShareBusy(true);
    try {
        const response = await fetchTripApi(sharingEndpoint(mode), {method:'POST'});
        if (!response.ok) throw new Error();
        sharingTrip.visibility = mode;
        if (mode === 'owner') {
            sharingTrip.hasShare = false;
            sharingTrip.token = null;
            rememberShareLink(sharingTrip.id, null);
        }
        showShareState();
        visibilityStatus.textContent = {
            public:'所有人都可以觀看這筆行程。',private:'已改為私人。',owner:'已改為只有自己可看。'
        }[mode];
        void loadTrips();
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
    const action = event.submitter?.value;
    if (action === 'generate' && sharingTrip.hasShare) {
        await copyShareLink();
        return;
    }
    if (!sharingTrip.canManage) return;
    if (action === 'invite') {
        const email = tripEditorEmail.value.trim();
        if (email && sharingTrip.hasShare) await changeTripEditor('invite', {email});
        else {
            tripEditorStatus.textContent = '請輸入受邀人的電子信箱。';
            tripEditorEmail.focus();
        }
        return;
    }
    const mode = action === 'revoke' ? 'revoke' : 'view';
    shareStatus.textContent = '';
    setShareBusy(true);
    try {
        const response = await fetchTripApi(sharingEndpoint(mode), {method:'POST'});
        if (!response.ok) throw new Error();
        const link = await response.json();
        Object.assign(sharingTrip, link);
        rememberShareLink(sharingTrip.id, link.token);
        showShareState();
        if (!link.hasShare) shareStatus.textContent = '已撤銷分享網址及受邀編輯權限。';
        else {
            await loadTripEditors();
            await copyShareLink();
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

document.getElementById('trip-settings-close').addEventListener('click', () => tripSettingsDialog.close());
tripSettingsShare.addEventListener('click', () => {
    const {trip} = selectedTripSettings;
    tripSettingsDialog.close();
    void openTripSharing(trip);
});
tripSettingsCopy.addEventListener('click', () => {
    const {trip,button} = selectedTripSettings;
    tripSettingsDialog.close();
    void copyTrip(trip, button);
});
tripSettingsDelete.addEventListener('click', () => {
    const {trip,entry,button} = selectedTripSettings;
    tripSettingsDialog.close();
    confirmRemoval(trip, entry, button);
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
    showTripListStatus('');
    try {
        const endpoint = 'api/itinerary' + (trip.id ? '?trip=' + encodeURIComponent(trip.id) : '');
        const response = await fetch('./' + endpoint, {method: 'DELETE'});
        if (response.status === 401) {
            accountControls?.openAccount();
            return;
        }
        if (response.status === 403) {
            showTripListStatus('請使用建立此旅程的帳戶登入後再刪除。', true);
            return;
        }
        if (!response.ok) throw new Error('Could not remove trip');
        rememberShareLink(trip.id, null);
        const neighbor = entry.nextElementSibling ?? entry.previousElementSibling;
        entry.remove();
        (neighbor?.querySelector('.trip-settings') ?? create).focus();
        await loadTrips();
    } catch {
        showTripListStatus('目前無法刪除旅程，請稍後再試。', true);
    } finally {
        button.disabled = false;
    }
}

async function copyTrip(trip, button) {
    button.disabled = true;
    showTripListStatus('');
    try {
        const params = new URLSearchParams({copy:'1'});
        if (trip.id) params.set('trip', trip.id);
        const response = await fetchTripApi('api/trips?' + params, {method:'POST'});
        if (!githubHosted && response.status === 403) {
            accountControls?.openAccount();
            return;
        }
        if (trip.shared && response.status === 404) {
            showTripListStatus('這趟共享旅程已無法存取，無法複製。', true);
            return;
        }
        if (!response.ok) throw new Error('Could not copy trip');
        if (trip.shared) {
            await tripListRequest;
            const refreshed = await loadTrips();
            showTripListStatus(refreshed ? '已複製到我的旅程。' : '已複製到我的旅程，請重新同步列表。');
            return;
        }
        const {id} = await response.json();
        window.location.href = tripUrl(id);
    } catch {
        showTripListStatus('目前無法複製旅程，請稍後再試。', true);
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
    if (title) {
        const name = card.querySelector('strong');
        name.textContent = title;
        name.title = title;
    }
    if (departure && returning) {
        const dates = card.querySelector('.trip-dates');
        dates.textContent = formatTripDates(departure, returning);
        card.dataset.tripDates = departure + ' ' + returning;
        dates.hidden = false;
    }
}

async function openTripSharing(trip) {
    sharingTrip = trip;
    sharingTrip.token = null;
    shareForm.reset();
    document.getElementById('share-title').textContent = trip.canManage ? '旅程權限與分享' : '分享網址';
    shareVisibility.value = trip.visibility;
    shareStatus.textContent = '';
    visibilityStatus.textContent = '';
    tripEditorStatus.textContent = '';
    tripEditorList.replaceChildren();
    showShareState();
    shareDialog.showModal();
    setShareBusy(true);
    try {
        await loadShareLink();
        if (!tripEditorFields.hidden) await loadTripEditors();
    } catch {
        shareStatus.textContent = '目前無法載入分享網址，請重試。';
    } finally {
        setShareBusy(false);
    }
}

const coverButton = document.getElementById('trip-settings-cover');
const coverDialog = document.getElementById('cover-dialog');
const coverPreview = document.getElementById('cover-preview');
const coverOptions = document.getElementById('cover-options');
const coverFile = document.getElementById('cover-file');
const coverStatus = coverDialog.querySelector('[role=status]');
let pendingCover = '';
let coverBusy = false;

function applyCover(element, value) {
    element.style.removeProperty('--trip-cover-image');
    element.dataset.cover = /^0[1-4]$/.test(value) ? value : '';
    if (value?.startsWith('data:image/jpeg;base64,')) {
        element.style.setProperty('--trip-cover-image', 'url("' + value + '")');
    }
}

function previewCover(value) {
    pendingCover = value || '';
    applyCover(coverPreview, pendingCover);
    if (!pendingCover) {
        coverPreview.style.setProperty('--trip-cover-image',
            getComputedStyle(selectedTripSettings.entry).getPropertyValue('--trip-cover-image'));
    }
    for (const option of coverOptions.children) {
        option.setAttribute('aria-pressed', String(option.dataset.cover === pendingCover));
    }
    coverStatus.textContent = pendingCover ? '' : '預設封面會依旅程排列順序變換。';
}

for (const value of ['01','02','03','04']) {
    const option = document.createElement('button');
    option.type = 'button';
    option.dataset.cover = value;
    option.setAttribute('aria-label', '插畫 ' + value);
    option.onclick = () => previewCover(value);
    coverOptions.append(option);
}
coverButton.onclick = () => {
    tripSettingsDialog.close();
    previewCover(selectedTripSettings.trip.cover);
    coverDialog.showModal();
};
document.getElementById('cover-reset').onclick = () => previewCover('');
document.getElementById('cover-cancel').onclick = () => coverDialog.close();
document.getElementById('cover-upload').onclick = () => coverFile.click();
coverDialog.oncancel = event => { if (coverBusy) event.preventDefault(); };
function setCoverBusy(busy) {
    coverBusy = busy;
    for (const button of coverDialog.querySelectorAll('button')) button.disabled = busy;
}
coverFile.onchange = async () => {
    const file = coverFile.files[0];
    if (!file) return;
    coverFile.value = '';
    setCoverBusy(true);
    coverStatus.textContent = '處理照片中…';
    let photo;
    try {
        photo = await createImageBitmap(file);
        const canvas = document.createElement('canvas');
        canvas.width = 400;
        canvas.height = 300;
        const scale = Math.max(400 / photo.width, 300 / photo.height);
        const w = photo.width * scale, h = photo.height * scale;
        canvas.getContext('2d').drawImage(photo, (400-w)/2, (300-h)/2, w, h);
        for (const quality of [.84,.7,.5,.35]) {
            const data = canvas.toDataURL('image/jpeg', quality);
            if (data.length <= 80000) return previewCover(data);
        }
        throw new Error();
    } catch {
        coverStatus.textContent = '無法處理這張照片，請改用其他圖片。';
    } finally {
        photo?.close();
        setCoverBusy(false);
    }
};
coverDialog.querySelector('form').onsubmit = async event => {
    event.preventDefault();
    if (coverBusy) return;
    const {trip,entry} = selectedTripSettings;
    const params = new URLSearchParams({mode:'cover'});
    if (trip.id) params.set('trip', trip.id);
    setCoverBusy(true);
    coverStatus.textContent = '儲存中…';
    try {
        const response = await fetchTripApi('api/trip-share?' + params, {
            method:'POST', headers:{'Content-Type':'application/json'},
            body:JSON.stringify({cover:pendingCover})
        });
        if (!response.ok) {
            const {error} = await response.json().catch(() => ({}));
            if (error === 'Invalid sharing permission') {
                coverStatus.textContent = '伺服器尚未更新。請保留此視窗，待服務重新啟動後再按儲存。';
            } else if ([403,404].includes(response.status)) {
                coverStatus.textContent = '無法修改封面，請確認登入狀態與旅程權限。';
            } else if (error === 'Invalid cover' || response.status === 413) {
                coverStatus.textContent = '圖片格式或大小不符，請重新選擇照片。';
            } else {
                coverStatus.textContent = '封面儲存失敗（' + response.status + '），請稍後再試。';
            }
            return;
        }
        trip.cover = pendingCover;
        applyCover(entry.querySelector('.trip'), pendingCover);
        coverDialog.close();
    } catch {
        coverStatus.textContent = '封面儲存失敗，請稍後再試。';
    } finally {
        setCoverBusy(false);
    }
};

function renderTripCard(trip, canManage = false, showAccess = false) {
    const entry = card.cloneNode(true);
    applyCover(entry.querySelector('.trip'), trip.cover);
    entry.hidden = false;
    entry.dataset.tripDates = (trip.departureDate || '') + ' ' + (trip.returnDate || '');
    const settings = entry.querySelector('.trip-settings');
    const canCopy = canManage || showAccess;
    const canShare = canManage || (showAccess && trip.canEdit);
    settings.hidden = !canCopy;
    settings.setAttribute('aria-label', '「' + trip.title + '」行程設定');
    entry.querySelector('a').href = tripUrl(trip.id);
    const name = entry.querySelector('strong');
    name.textContent = trip.title;
    name.title = trip.title;
    const dates = entry.querySelector('.trip-dates');
    dates.textContent = formatTripDates(trip.departureDate, trip.returnDate);
    dates.hidden = !dates.textContent;
    if (showAccess) {
        const access = entry.querySelector('.trip-shared-access');
        access.textContent = trip.canEdit ? '可編輯' : '可觀看';
        access.hidden = false;
    }
    if (!canCopy) return entry;

    settings.addEventListener('click', () => {
        selectedTripSettings = {trip,entry,button:settings};
        tripSettingsTitle.textContent = trip.title;
        tripSettingsShare.hidden = !canShare;
        coverButton.hidden = !canManage || githubHosted;
        tripSettingsShare.textContent = canManage ? '旅程權限與分享' : '分享網址';
        tripSettingsCopy.textContent = canManage ? '複製旅程' : '複製到我的旅程';
        tripSettingsDelete.hidden = !canManage;
        tripSettingsDialog.showModal();
    });
    return entry;
}

async function fetchTrips() {
    if (!cloudHosted && !githubHosted) {
        refreshLocalTripCard();
        card.hidden = false;
        applyTripSearch();
        showTripListStatus('');
        list.removeAttribute('aria-busy');
        showSync('fa-desktop', '本機預覽');
        liveSite.hidden = false;
        return false;
    }
    retrySync.hidden = true;
    showSync('fa-cloud', '同步中');
    if (!hasLoadedTrips) {
        list.setAttribute('aria-busy', 'true');
        showTripListStatus('資料載入中…');
    }
    try {
        const response = await fetchTripApi('api/trips', {cache: 'no-store'});
        if (!response.ok) throw new Error('Could not load trips');
        const {trips, account, canEdit, canManageAccounts} = await response.json();
        if (!hasLoadedTrips || signedIn?.id !== account?.id) restoreShareLinks(account);
        signedIn = account;
        accountControls?.update({account,canManageAccounts});
        create.title = canEdit ? '新增旅程' : '登入後新增旅程';
        const own = trips.filter(trip => trip.canManage || !trip.visibility);
        const shared = trips.filter(trip => trip.shared);
        const explore = trips.filter(trip => trip.visibility === 'public');
        list.replaceChildren(...own.map(trip => renderTripCard(trip, !!trip.canManage)));
        sharedTrips.replaceChildren(...shared.map(trip => renderTripCard(trip, false, true)));
        exploreTrips.replaceChildren(...explore.map(trip => renderTripCard(trip)));
        if (cloudHosted) {
            document.getElementById('shared-trip-section').hidden = false;
            document.getElementById('explore-trip-section').hidden = false;
        }
        sharedTripsEmpty.textContent = account ? '目前沒有共享旅程。' : '登入後可查看共享旅程。';
        sharedTripsEmpty.hidden = shared.length > 0;
        exploreTripsEmpty.hidden = explore.length > 0;
        applyTripSearch();
        showTripListStatus(own.length ? '' : cloudHosted ? '目前沒有自己的旅程。' : '目前沒有可觀看的旅程。');
        if (!hasLoadedTrips) document.getElementById('trip-list-page').classList.add('data-reveal');
        hasLoadedTrips = true;
        showSync('fa-cloud', '已同步', 'text-emerald-300');
        return true;
    } catch {
        if (!hasLoadedTrips) showTripListStatus('暫時無法載入旅行列表。', true);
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
    showTripListStatus('');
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
        showTripListStatus('目前無法新增旅程，請稍後再試。', true);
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
