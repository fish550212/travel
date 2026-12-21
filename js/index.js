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
        const previousUser = signedIn?.id;
        signedIn = account;
        if (previousUser !== account?.id) window.dispatchEvent(new Event('account-changed'));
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

// Account food list
(() => {
    const el = id => document.getElementById('food-' + id);
    const tabs = document.querySelectorAll('.home-switch button');
    const dialog = el('dialog'), form = el('form');
    const categoryFilter = el('type'), statusFilter = el('status');
    const filters = [categoryFilter, statusFilter];
    function showFilters(open) {
        el('filters').hidden = !open;
        el('toggle').setAttribute('aria-expanded',String(open));
    }
    el('toggle').onclick = () => showFilters(el('filters').hidden);
    el('filters').onkeydown = event => {
        if (event.key === 'Escape') {
            showFilters(false);
            el('toggle').focus();
        }
    };
    const cloud = cloudHosted && !githubHosted;
    let items = [], revision = 0, owner, editing, generation = 0;
    let active = false, ready = false, saving = false;

    const foodBanner = new Image();
    foodBanner.onload = () => banner.style.setProperty('--food-banner-image', 'url("' + foodBanner.src + '")');
    function switchMode(food) {
        if (food && !banner.dataset.foodBanner) {
            const number = String(1 + Math.floor(Math.random() * 4)).padStart(2, '0');
            banner.dataset.foodBanner = number;
            if (!cloud || number === '01') foodBanner.src = './images/food-banner-' + number + '.png';
        }
        active = food;
        try { sessionStorage.setItem('yougo-home-mode',food ? 'food' : 'trips'); } catch {}
        document.body.classList.remove('food-starting');
        document.body.classList.toggle('food-mode', food);
        tabs.forEach((tab,i) => tab.setAttribute('aria-pressed', String(i === Number(food))));
        banner.setAttribute('aria-labelledby', food ? 'food-title' : 'trip-banner-title');
        showFilters(false);
        if (food) load();
        else applyTripSearch();
    }
    tabs.forEach((tab,i) => tab.onclick = () => {
        if (active !== Boolean(i)) switchMode(Boolean(i));
    });
    window.addEventListener('account-changed', () => {
        el('confirm').close('cancel');
        el('chips').replaceChildren();
        el('info-content').replaceChildren();
        info.close();
        dialog.close();
        el('query').value = '';
        filters.forEach(filter => filter.value = '');
        if (active) load();
        else { generation++; items = []; el('cards').replaceChildren(); }
    });

    async function load() {
        const token = ++generation;
        const panel = el('panel');
        panel.classList.remove('data-reveal');
        panel.setAttribute('aria-busy','true');
        more.hidden = true;
        el('message').textContent = '正在載入美食名單…';
        try {
            if (cloud && !signedIn && typeof tripListRequest !== 'undefined' && tripListRequest) {
                await tripListRequest;
                if (token !== generation) return;
            }
            await fetchFood(token);
        } finally {
            if (token === generation) {
                panel.removeAttribute('aria-busy');
                if (active) panel.classList.add('data-reveal');
            }
        }
    }

    async function fetchFood(token) {
        ready = false;
        items = [];
        render();
        el('add').title = '新增美食';
        if (!cloud) {
            el('message').textContent = '請使用會員版網站登入，以存取美食資料庫。';
            return;
        }
        if (!signedIn) {
            el('message').textContent = '登入後，即可建立自己的美食口袋名單。';
            return;
        }
        el('message').textContent = '正在載入美食名單…';
        try {
            const response = await fetch('/api/food', {cache:'no-store'});
            if (response.status === 404 && token === generation) {
                el('message').textContent = '美食資料庫服務尚未啟用，暫時無法讀取或新增餐廳。';
                el('add').title = '重新連線至美食資料庫';
                return;
            }
            if (!response.ok) throw Error();
            const data = await response.json();
            if (data.owner !== signedIn?.id) throw Error();
            if (token !== generation) return;
            readFoodList(data);
            el('panel').removeAttribute('aria-busy');
            ready = true;
            render();
        } catch {
            if (token === generation) el('message').textContent = '讀取失敗，請重新整理頁面。';
        }
    }

    const foodIcons = {
        // --- 現有類別 ---
        台式料理: "🫕",
        日式料理: "🍱",
        中式料理: "🥢",
        韓式料理: "🥘",
        泰式料理: "🍲",
        義式料理: "🍝",
        美式餐廳: "🍔",
        咖啡廳: "☕",
        寵物咖啡廳: "🐾",
        手搖飲料: "🧋",
        "早餐/豆漿": "🥣",
        早午餐: "🥪",
        火鍋: "🍲",
        "燒烤/串燒": "🔥",
        海鮮: "🦐",
        "甜點/冰品": "🍰",
        麵包烘焙: "🥐",
        夜市小吃: "🧆",
        台式小吃: "🥟",
        牛肉麵: "🍜",
        "小籠包/點心": "🥟",
        拉麵店: "🍜",
        鐵板燒: "🍳",
        居酒屋: "🍶",
        餐酒館: "🍷",
        "素食/蔬食": "🥗",
        健康餐盒: "🍱",
        速食: "🍟",
        生鮮超市: "🛒",
        便利商店: "🏪",
        藥妝保健: "💊",
        生活雜貨: "🛍️",
        伴手禮: "🎁",
        創意料理: "🍽️",
        "西式/創意": "🍝",
        "藥膳/湯品": "🍖",
        其他: "🍴",

        // --- 新增類別 ---
        南洋料理: "🍛",
        越南料理: "🥣",
        新加坡料理: "🦁",
        馬來西亞料理: "🥘",
        印度料理: "🫓",
        墨西哥料理: "🌮",
        法式料理: "🗼",
        德式料理: "🥨",
        西班牙料理: "🥘",
        歐美料理: "🍴",
        港式飲茶: "🍵",
        粵菜: "🥟",
        川菜: "🌶️",
        壽司店: "🍣",
        漢堡店: "🍔",
        披薩店: "🍕",
        炸雞店: "🍗",
        "舒芙蕾/鬆餅": "🥞",
        私廚料理: "👨‍🍳",
        景觀餐廳: "🏙️",
        親子餐廳: "🎠",
        寵物友善餐廳: "🐾",
        "自助餐/吃到飽": "🍽️",
        傳統市場: "🧺",
        美食廣場: "🏢",
        "酒吧/Lounge": "🍸",
        精釀啤酒: "🍺",
        威士忌吧: "🥃",
        深夜食堂: "🌙",
        購物中心: "🏬",
        百貨公司: "🏢",
        文具店: "✏️",
        書店: "📚",
        花店: "💐",
        運動用品: "👟",
        服飾店: "👕",
        鞋店: "👞",
        寵物用品: "🐱",
        五金行: "🔨",
    };

    const CATS = [
      "台式料理",
      "日式料理",
      "中式料理",
      "韓式料理",
      "泰式料理",
      "義式料理",
      "美式餐廳",
      "牛排",
      "咖哩",
      "咖啡廳",
      "寵物咖啡廳",
      "手搖飲料",
      "早餐/豆漿",
      "早午餐",
      "火鍋",
      "燒烤/串燒",
      "海鮮",
      "甜點/冰品",
      "麵包烘焙",
      "夜市小吃",
      "台式小吃",
      "牛肉麵",
      "小籠包/點心",
      "拉麵店",
      "鐵板燒",
      "居酒屋",
      "餐酒館",
      "素食/蔬食",
      "健康餐盒",
      "速食",
      "生鮮超市",
      "便利商店",
      "藥妝保健",
      "生活雜貨",
      "伴手禮",
      "創意料理",
      "西式/創意",
      "藥膳/湯品",
      "南洋料理",
      "越南料理",
      "新加坡料理",
      "馬來西亞料理",
      "印度料理",
      "墨西哥料理",
      "法式料理",
      "德式料理",
      "西班牙料理",
      "歐美料理",
      "港式飲茶",
      "粵菜",
      "川菜",
      "湘菜",
      "壽司店",
      "漢堡店",
      "披薩店",
      "炸雞店",
      "舒芙蕾/鬆餅",
      "私廚料理",
      "景觀餐廳",
      "親子餐廳",
      "寵物友善餐廳",
      "自助餐/吃到飽",
      "傳統市場",
      "美食廣場",
      "酒吧/Lounge",
      "精釀啤酒",
      "威士忌吧",
      "深夜食堂",
      "購物中心",
      "百貨公司",
      "文具店",
      "書店",
      "花店",
      "運動用品",
      "服飾店",
      "鞋店",
      "寵物用品",
      "五金行",
      "其他",
    ];
    const DISTS = [
      "中正區",
      "萬華區",
      "大同區",
      "中山區",
      "松山區",
      "大安區",
      "信義區",
      "內湖區",
      "南港區",
      "士林區",
      "北投區",
      "文山區",
      "板橋區",
      "三重區",
      "中和區",
      "永和區",
      "新莊區",
      "新店區",
      "土城區",
      "蘆洲區",
      "樹林區",
      "汐止區",
      "三峽區",
      "淡水區",
      "林口區",
      "其他",
    ];

    // Older servers validate the original area field only.
    let cityField = false;
    function readFoodList(data) {
        cityField = data.cityField === true;
        revision = data.revision;
        owner = data.owner;
        items = data.items.map(item => {
            const prefix = cities.find(c => item.area.startsWith(c));
            return prefix && !item.city ? {...item,city:prefix,area:item.area.slice(prefix.length)} : item;
        });
    }
    function storedFood(item) {
        if (cityField || !Object.hasOwn(item,'city')) return item;
        const {city,...rest} = item;
        return {...rest,area:(city || '')+rest.area};
    }
    const cities = '臺北市 新北市 基隆市 桃園市 新竹市 新竹縣 苗栗縣 臺中市 彰化縣 南投縣 雲林縣 嘉義市 嘉義縣 臺南市 高雄市 屏東縣 宜蘭縣 花蓮縣 臺東縣 澎湖縣 金門縣 連江縣'.split(' ');
    // District names: donma/TaiwanAddressCityAreaRoadChineseEnglishJSON
    const districts = {
        臺北市: '中正區 大同區 中山區 松山區 大安區 萬華區 信義區 士林區 北投區 內湖區 南港區 文山區'.split(' '),
        基隆市: '仁愛區 信義區 中正區 中山區 安樂區 暖暖區 七堵區'.split(' '),
        新北市: '萬里區 金山區 板橋區 汐止區 深坑區 石碇區 瑞芳區 平溪區 雙溪區 貢寮區 新店區 坪林區 烏來區 永和區 中和區 土城區 三峽區 樹林區 鶯歌區 三重區 新莊區 泰山區 林口區 蘆洲區 五股區 八里區 淡水區 三芝區 石門區'.split(' '),
        連江縣: '南竿鄉 北竿鄉 莒光鄉 東引鄉'.split(' '),
        宜蘭縣: '宜蘭市 壯圍鄉 頭城鎮 礁溪鄉 員山鄉 羅東鎮 三星鄉 大同鄉 五結鄉 冬山鄉 蘇澳鎮 南澳鄉'.split(' '),
        新竹市: '東區 北區 香山區'.split(' '),
        新竹縣: '寶山鄉 竹北市 湖口鄉 新豐鄉 新埔鎮 關西鎮 芎林鄉 竹東鎮 五峰鄉 橫山鄉 尖石鄉 北埔鄉 峨眉鄉'.split(' '),
        桃園市: '中壢區 平鎮區 龍潭區 楊梅區 新屋區 觀音區 桃園區 龜山區 八德區 大溪區 復興區 大園區 蘆竹區'.split(' '),
        苗栗縣: '竹南鎮 頭份市 三灣鄉 南庄鄉 獅潭鄉 後龍鎮 通霄鎮 苑裡鎮 苗栗市 造橋鄉 頭屋鄉 公館鄉 大湖鄉 泰安鄉 銅鑼鄉 三義鄉 西湖鄉 卓蘭鎮'.split(' '),
        臺中市: '中區 東區 南區 西區 北區 北屯區 西屯區 南屯區 太平區 大里區 霧峰區 烏日區 豐原區 后里區 石岡區 東勢區 和平區 新社區 潭子區 大雅區 神岡區 大肚區 沙鹿區 龍井區 梧棲區 清水區 大甲區 外埔區 大安區'.split(' '),
        彰化縣: '彰化市 芬園鄉 花壇鄉 秀水鄉 鹿港鎮 福興鄉 線西鄉 和美鎮 伸港鄉 員林市 社頭鄉 永靖鄉 埔心鄉 溪湖鎮 大村鄉 埔鹽鄉 田中鎮 北斗鎮 田尾鄉 埤頭鄉 溪州鄉 竹塘鄉 二林鎮 大城鄉 芳苑鄉 二水鄉'.split(' '),
        南投縣: '南投市 中寮鄉 草屯鎮 國姓鄉 埔里鎮 仁愛鄉 名間鄉 集集鎮 水里鄉 魚池鄉 信義鄉 竹山鎮 鹿谷鄉'.split(' '),
        嘉義市: '西區 東區'.split(' '),
        嘉義縣: '番路鄉 梅山鄉 竹崎鄉 阿里山鄉 中埔鄉 大埔鄉 水上鄉 鹿草鄉 太保市 朴子市 東石鄉 六腳鄉 新港鄉 民雄鄉 大林鎮 溪口鄉 義竹鄉 布袋鎮'.split(' '),
        雲林縣: '斗南鎮 大埤鄉 虎尾鎮 土庫鎮 褒忠鄉 東勢鄉 臺西鄉 崙背鄉 麥寮鄉 斗六市 林內鄉 古坑鄉 莿桐鄉 西螺鎮 二崙鄉 北港鎮 水林鄉 口湖鄉 四湖鄉 元長鄉'.split(' '),
        臺南市: '中西區 東區 南區 北區 安平區 安南區 永康區 歸仁區 新化區 左鎮區 玉井區 楠西區 南化區 仁德區 關廟區 龍崎區 官田區 麻豆區 佳里區 西港區 七股區 將軍區 學甲區 北門區 新營區 後壁區 白河區 東山區 六甲區 下營區 柳營區 鹽水區 善化區 新市區 大內區 山上區 安定區'.split(' '),
        高雄市: '新興區 前金區 苓雅區 鹽埕區 鼓山區 旗津區 前鎮區 三民區 楠梓區 小港區 左營區 仁武區 大社區 岡山區 路竹區 阿蓮區 田寮區 燕巢區 橋頭區 梓官區 彌陀區 永安區 湖內區 鳳山區 大寮區 林園區 鳥松區 大樹區 旗山區 美濃區 六龜區 內門區 杉林區 甲仙區 桃源區 那瑪夏區 茂林區 茄萣區'.split(' '),
        澎湖縣: '馬公市 西嶼鄉 望安鄉 七美鄉 白沙鄉 湖西鄉'.split(' '),
        金門縣: '金沙鎮 金湖鎮 金寧鄉 金城鎮 烈嶼鄉 烏坵鄉'.split(' '),
        屏東縣: '屏東市 三地門鄉 霧臺鄉 瑪家鄉 九如鄉 里港鄉 高樹鄉 鹽埔鄉 長治鄉 麟洛鄉 竹田鄉 內埔鄉 萬丹鄉 潮州鎮 泰武鄉 來義鄉 萬巒鄉 崁頂鄉 新埤鄉 南州鄉 林邊鄉 東港鎮 琉球鄉 佳冬鄉 新園鄉 枋寮鄉 枋山鄉 春日鄉 獅子鄉 車城鄉 牡丹鄉 恆春鎮 滿州鄉'.split(' '),
        臺東縣: '臺東市 綠島鄉 蘭嶼鄉 延平鄉 卑南鄉 鹿野鄉 關山鎮 海端鄉 池上鄉 東河鄉 成功鎮 長濱鄉 太麻里鄉 金峰鄉 大武鄉 達仁鄉'.split(' '),
        花蓮縣: '花蓮市 新城鄉 秀林鄉 吉安鄉 壽豐鄉 鳳林鎮 光復鄉 豐濱鄉 瑞穗鄉 萬榮鄉 玉里鎮 卓溪鄉 富里鄉'.split(' '),
    };
    function setDistrict(area='') {
        const city = input('city').value;
        const options = new Set([...(districts[city] || []),area,'其他']);
        input('area').replaceChildren(new Option(city?'請選擇':'請先選縣市',''),...[...options].filter(Boolean).map(v=>new Option(v,v)));
        input('area').value = area;
    }
    function addressParts(address = '') {
        const text = address.replace(/台/g,'臺').replace(/\s/g,'');
        const city = cities.find(c=>text.includes(c)) || '';
        const tail = text.slice(text.indexOf(city)+city.length);
        const area = city ? districts[city]?.find(d=>tail.startsWith(d)) : normalizeDistrict(text);
        return {city,area:area || ''};
    }
    function cityFor(item) {
        if (item.city) return item.city;
        const parsed = addressParts(item.address);
        if (parsed.city) return parsed.city;
        if (item.address || Object.hasOwn(item,'city')) return '';
        // Original Taipei Food records only had Taipei / New Taipei districts.
        const i = DISTS.indexOf(item.area);
        return i<0 || item.area==='其他' ? '' : i<DISTS.indexOf('板橋區') ? '臺北市' : '新北市';
    }

    function normalizeDistrict(...values) {
      const collectText = (value) => {
        if (value === undefined || value === null) return [];
        if (Array.isArray(value)) return value.flatMap(collectText);
        if (typeof value === "object") return Object.values(value).flatMap(collectText);
        const text = String(value).trim();
        return text ? [text] : [];
      };

      const candidates = values.flatMap(collectText);
      if (!candidates.length) return "";

      const exact = candidates.find((value) => DISTS.includes(value));
      if (exact) return exact;

      for (const value of candidates) {
        const compact = value.replace(/\s+/g, "");
        const matched = DISTS.find((dist) => dist !== "其他" && compact.includes(dist));
        if (matched) return matched;

        const districtLike = compact.match(/[\u4e00-\u9fff]{1,5}區/);
        if (districtLike && DISTS.includes(districtLike[0])) return districtLike[0];
      }

      return "";
    }

    function normalizeCategory(value) {
      const raw = String(value || "").trim();
      if (!raw) return "";
      if (CATS.includes(raw)) return raw;

      const normalized = raw
        .toLowerCase()
        .replace(/[｜|／]/g, "/")
        .replace(/\s+/g, "");
      const aliases = [
        // --- 料理類別擴充 ---
        ["寵物咖啡廳", ["寵物咖啡", "寵物友善咖啡", "寵物友善餐廳", "寵物餐廳", "pet cafe", "petfriendlycafe"]],
        ["咖啡廳", ["咖啡", "cafe", "coffee", "咖啡館", "咖啡專賣店"]],
        ["義式料理", ["義式", "義大利", "披薩", "pizza", "pasta", "意大利餐廳", "意式"]],
        ["日式料理", ["日式", "日本", "壽司", "丼", "定食", "和食", "刺身"]],
        ["韓式料理", ["韓式", "韓國", "韓食", "泡菜", "石鍋"]],
        ["泰式料理", ["泰式", "泰國", "泰國菜", "泰食"]],
        ["中式料理", ["中式", "中國", "川菜", "港式", "粵菜", "湘菜", "上海菜"]],
        ["台式料理", ["台式", "熱炒", "台菜", "客家菜"]],
        ["台式小吃", ["小吃", "滷味", "鹽酥", "蚵仔", "肉圓", "臭豆腐", "羹", "切仔麵"]],
        ["牛肉麵", ["牛肉麵", "beef noodle"]],
        ["拉麵店", ["拉麵", "ramen"]],
        ["火鍋", ["火鍋", "麻辣鍋", "涮涮鍋", "hot pot", "鍋物"]],
        ["燒烤/串燒", ["燒烤", "串燒", "烤肉", "炭烤", "燒肉", "bbq", "yakiniku"]],
        ["居酒屋", ["居酒屋", "izakaya"]],
        ["餐酒館", ["餐酒館", "bistro", "酒吧", "bar", "pub"]],
        ["南洋料理", ["越南", "星馬", "馬來西亞", "新加坡", "印尼", "東南亞"]],
        ["歐美料理", ["法式", "德國", "西班牙", "地中海", "墨西哥", "法理", "西餐廳"]],

        // --- 早餐與輕食 ---
        ["早餐/豆漿", ["早餐", "豆漿", "早餐店"]],
        ["早午餐", ["早午餐餐廳", "brunch", "早午餐"]],
        ["麵包烘焙", ["麵包", "烘焙", "bakery", "甜甜圈", "貝果"]],
        ["甜點/冰品", ["甜點", "冰品", "冰店", "蛋糕", "布丁", "下午茶", "可麗餅", "鬆餅"]],
        ["手搖飲料", ["手搖", "飲料", "珍奶", "奶茶", "果汁", "飲品"]],

        // --- 快餐與美式 ---
        ["美式餐廳", ["美式", "漢堡", "牛排", "steak", "burger"]],
        ["速食", ["速食", "fast food", "麥當勞", "肯德基", "摩斯", "炸雞"]],
        ["鐵板燒", ["鐵板燒", "teppanyaki"]],

        // --- 健康與特殊飲食 ---
        ["素食/蔬食", ["素食", "蔬食", "vegan", "vegetarian", "養生"]],
        ["健康餐盒", ["健康餐", "低卡", "健身餐", "水煮", "輕食"]],

        // --- 生活與零售 (可選) ---
        ["生鮮超市", ["超市", "超級市場", "supermarket", "全聯", "家樂福"]],
        ["便利商店", ["便利商店", "超商", "7-11", "全家", "convenience"]],
        ["藥妝保健", ["藥妝", "藥局", "屈臣氏", "康是美", "pharmacy"]],
        ["生活雜貨", ["生活百貨", "雜貨", "五金", "大創", "muji", "無印良品"]],
      ];

      const matched = aliases.find(([, words]) => words.some((word) => normalized.includes(word.toLowerCase())));
      return matched ? matched[0] : "";
    }

    function getDayIndex(dayChar) {
      return ["日", "一", "二", "三", "四", "五", "六"].indexOf(dayChar);
    }

    function expandDayRange(startIdx, endIdx) {
      const days = [];
      if (startIdx < 0 || endIdx < 0) return days;
      let current = startIdx;
      while (true) {
        days.push(current);
        if (current === endIdx) break;
        current = (current + 1) % 7;
      }
      return days;
    }

    function parseWeeklyHours(openingHours) {
      if (!openingHours || !/(週|星期)[日一二三四五六]/.test(openingHours)) return [];
      const labelRegex = /(週|星期)([日一二三四五六])(?:\s*(?:至|到|-|–|~)\s*(?:週|星期)?([日一二三四五六]))?/g;
      const matches = [...openingHours.matchAll(labelRegex)];
      return matches
        .map((match, idx) => {
          const next = matches[idx + 1];
          const raw = openingHours
            .slice(match.index, next ? next.index : openingHours.length)
            .trim()
            .replace(/^[,，;；\s]+|[,，;；\s]+$/g, "");
          const startIdx = getDayIndex(match[2]);
          const endIdx = getDayIndex(match[3] || match[2]);
          const content =
            raw
              .slice(match[0].length)
              .replace(/^[\s:：,，;；-]+/, "")
              .trim() || "休息";
          return {
            label: match[0],
            content,
            days: expandDayRange(startIdx, endIdx),
          };
        })
        .filter((item) => item.days.length);
    }


    const info = el('info'), fields = form.querySelector('.dialog-body');
    const input = name => form.elements.namedItem(name);
    const confirmation = el('confirm');
    let selected, pendingPhoto, lookup, photoVersion = 0, converting = false;
    const taipei = new Intl.DateTimeFormat('en-US', {
        timeZone:'Asia/Taipei',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
    });
    function hoursAt(raw, now = new Date()) {
        const parts = Object.fromEntries(taipei.formatToParts(now).map(p => [p.type,p.value]));
        const day = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(parts.weekday);
        const minute = Number(parts.hour)*60 + Number(parts.minute);
        const text = raw.normalize('NFKC').replace(/周/g,'週').replace(/(星期|週)天/g,'$1日');
        const rows = parseWeeklyHours(text);
        const on = d => rows.length ? rows.find(r => r.days.includes(d))?.content || '' : text;
        const today = on(day);
        function ranges(value) {
            if (/休息|公休|歇業|未營業/.test(value)) return [];
            if (/24\s*小時|全天營業/.test(value)) return [[0,1440]];
            return Array.from(value.matchAll(/(\d{1,2}):(\d{2})\s*(?:[-–—~至到])\s*(\d{1,2}):(\d{2})/g),
                m => [Number(m[1])*60+Number(m[2]),Number(m[3])*60+Number(m[4])]);
        }
        const slots = ranges(today);
        const open = slots.some(([a,b]) => minute >= a && (b <= a || minute < b)) ||
            ranges(on((day+6)%7)).some(([a,b]) => b <= a && minute < b);
        const holiday = !open && !slots.length && /^(?:本日|今日|全天)?(?:公休|休息|店休|休業|固定休|休館|休假|不營業|closed)/i.test(today.trim());
        const known = slots.length || /休息|公休|歇業|未營業|暫停營業/.test(today);
        return {day,rows,today:holiday ? '本日公休' : today || '今日時間未提供',
            state:open?'營業中':holiday?'本日公休':known?'休息中':'時間未確認'};
    }
    function node(tag,cls,text) {
        const n = document.createElement(tag);
        n.className = cls;
        if (text != null) n.textContent = text;
        return n;
    }
    function updateHours(container, item) {
        const {day,rows,today,state} = hoursAt(item.hours);
        const badge = container.querySelector('.food-open');
        badge.textContent = state;
        badge.dataset.state = state;
        const block = container.querySelector('.food-schedule');
        const previous = block.querySelector('details');
        if (previous && previous.dataset.day === String(day) && previous.dataset.label === today) return;
        const expanded = previous?.open;
        block.replaceChildren();
        const full = container.classList.contains('full');
        function hoursLine(tag,label) {
            const line = node(tag,'food-hours-line');
            line.append(node('span','',label));
            return line;
        }
        if (!rows.length) {
            const label = item.hours || '尚未提供營業時間';
            block.append(hoursLine('div',label));
            return;
        }
        const details = node('details','');
        details.classList.toggle('has-ranges',rows.some(row => row.days.length > 1));
        details.dataset.day = day;
        details.dataset.label = today;
        details.open = !!expanded;
        const weekday = '週' + '日一二三四五六'[day];
        const label = weekday + ' ' + (today === '本日公休' ? '休息' : today.replace(/^今日時間未提供$/, '時間未提供'));
        details.append(hoursLine('summary',full ? today : label));
        for (const row of rows) {
            const line = node('div',row.days.includes(day)?'is-today':'');
            line.append(node('span','',row.label.replaceAll('星期','週')),node('span','',row.content.replace(/[,，、]\s*(?=\d{1,2}:)/g,'\n')));
            details.append(line);
        }
        block.append(details);
    }
    function photoSource(value) {
        if (/^photo:[a-f0-9-]{36}$/.test(value)) return '/api/food?photo='+value.slice(6);
        return value?.startsWith('https://') || value?.startsWith('data:image/jpeg;base64,') ? value : '';
    }
    function foodContent(item,index,full) {
        const box = node('div',full ? 'food-content full' : 'food-content');
        box.dataset.index = index;
        const media = node('div','food-media');
        const cover = node('div','food-cover');
        cover.setAttribute('aria-hidden','true');
        cover.dataset.icon = Object.hasOwn(foodIcons,item.category) ? foodIcons[item.category] : '🍴';
        const src = photoSource(item.photo);
        if (src) {
            const img = new Image();
            img.alt = '';
            img.loading = full ? 'eager' : 'lazy';
            img.referrerPolicy = 'no-referrer';
            img.onerror = () => img.remove();
            img.src = src;
            cover.append(img);
        }
        media.append(cover,node('span','food-open'));
        const body = node('div','food-description');
        const meta = node('div','food-meta');
        const rating = node('span','food-stars');
        if (item.rating) {
            const stars = node('span','', '★'.repeat(Math.round(item.rating))+'☆'.repeat(5-Math.round(item.rating)));
            stars.setAttribute('aria-hidden','true');
            rating.append(stars,' '+item.rating);
            rating.setAttribute('aria-label','評分 '+item.rating+'，滿分 5');
        } else rating.textContent = '尚無評分';
        const eaten = node('button','food-eaten');
        eaten.type = 'button';
        eaten.innerHTML = '<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7" stroke="currentColor" stroke-width="1.5" fill="none"/><path d="M4.5 8l2.3 2.5 4.8-5" fill="none" stroke="white" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg><span></span>';
        displayStatus(eaten,item);
        eaten.onclick = () => toggleStatus(index,eaten);
        meta.append(eaten,rating);
        body.append(meta);
        if (full) {
            const name = node('h2','',item.restaurant);
            name.id = 'food-info-name';
            body.append(name);
        }
        if (!full) {
            const title = node('button','food-detail',item.restaurant);
            title.type = 'button';
            title.onclick = () => { if (!saving) showInfo(index); };
            body.append(title);
        }
        const location = [[cityFor(item),item.area].filter(Boolean).join(''),item.category].filter(Boolean).join(' · ');
        if (location) body.append(node('div','food-location',location));
        if (full && item.address?.trim()) body.append(node('div','food-address',item.address.trim()));
        body.append(node('div','food-schedule'));
        if (item.note?.trim()) {
            const note = node('p','food-note');
            note.append(node('span','',item.note));
            body.append(note);
        }
        box.append(media,body);
        updateHours(box,item);
        return box;
    }
    function displayStatus(button,item) {
        const visited = item.status === '吃過';
        button.classList.toggle('visited',visited);
        button.setAttribute('aria-pressed',String(visited));
        button.setAttribute('aria-label',item.restaurant+'，已吃過');
        button.title = visited ? '標記為沒吃過' : '標記為吃過';
        button.querySelector('span').textContent = item.status;
    }
    async function toggleStatus(index,button) {
        if (saving || !ready) return;
        const token = generation;
        const next = items.slice();
        next[index] = {...items[index],status:items[index].status==='吃過'?'沒吃過':'吃過'};
        saving = true;
        button.setAttribute('aria-busy','true');
        document.querySelectorAll('.food-save-error').forEach(n=>n.remove());
        const lock = busy => document.querySelectorAll('.food-eaten,#food-edit,#food-remove,#food-add').forEach(b=>b.disabled=busy);
        lock(true);
        try {
            const response = await fetch('/api/food',{method:'PUT',headers:{'Content-Type':'application/json'},
                body:JSON.stringify({items:next.map(storedFood),revision,owner})});
            if (!response.ok) throw Error(response.status===409?'conflict':'save');
            const result = await response.json();
            if (token!==generation) return;
            revision = result.revision;
            items = next;
            for (const box of document.querySelectorAll('.food-content[data-index="'+index+'"]')) {
                displayStatus(box.querySelector('.food-eaten'),items[index]);
            }
            if (statusFilter.value) render(true);
        } catch (err) {
            if (token!==generation) return;
            const error = node('div','food-save-error',err.message==='conflict'?'名單已更新，請重新整理後再試。':'用餐紀錄未儲存，請再試一次。');
            error.setAttribute('role','alert');
            const target = info.open ? el('info-content') : cards;
            (target.querySelector('.food-content[data-index="'+index+'"] .food-meta') || el('message')).after(error);
        } finally {
            saving = false;
            button.removeAttribute('aria-busy');
            lock(false);
        }
    }
    function showInfo(index) {
        selected = index;
        const item = items[index];
        el('info-content').replaceChildren(node('p','food-info-error'),foodContent(item,index,true));
        el('map').href = item.mapUrl?.startsWith('https://') ? item.mapUrl :
            'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(item.restaurant+' '+item.address);
        info.showModal();
        el('info-content').scrollTop = 0;
    }
    const cards = el('cards'), more = el('more');
    let matches = [], shown = 0;
    function batchSize() {
        // Match the grid's 285px minimum column width and 16px gap.
        const width = cards.clientWidth || window.innerWidth;
        return width >= 1188 ? 8 : width >= 586 ? 6 : 4;
    }
    function appendBatch(count = batchSize()) {
        if (!active || !ready || shown >= matches.length) return;
        const fragment = document.createDocumentFragment();
        const limit = Math.min(shown + count,matches.length);
        const animate = shown > 0;
        for (; shown < limit; shown++) {
            const index = matches[shown];
            const card = node('article',animate ? 'food-arrival' : '');
            card.append(foodContent(items[index],index,false));
            fragment.append(card);
        }
        cards.append(fragment);
        more.hidden = shown === matches.length;
    }
    more.onclick = () => appendBatch();
    let previousY = window.scrollY;
    window.addEventListener('scroll', () => {
        const down = window.scrollY > previousY;
        previousY = window.scrollY;
        if (!down || !active || !ready || more.hidden || info.open || dialog.open) return;
        if (cards.getBoundingClientRect().bottom <= window.innerHeight + 300) appendBatch();
    }, {passive:true});
    function render(keepPosition = false) {
        const previousCount = keepPosition === true ? shown : 0;
        matches = [];
        shown = 0;
        more.hidden = true;
        if (!ready) {
            el('cards').replaceChildren();
            el('chips').replaceChildren();
            categoryFilter.replaceChildren(categoryFilter.options[0]);
            return;
        }
        const category = categoryFilter.value;
        const categories = [...new Set(items.map(item => item.category).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-TW'));
        categoryFilter.replaceChildren(categoryFilter.options[0], ...categories.map(v => new Option(v,v)));
        categoryFilter.value = categories.includes(category) ? category : '';
        const filtered = filters.some(f => f.value) || el('order').value !== 'new';
        el('toggle').classList.toggle('has-filter',filtered);
        el('toggle').setAttribute('aria-label',filtered ? '篩選與排序，已套用條件' : '篩選與排序');
        const chips = el('chips');
        chips.replaceChildren(...Array.from(categoryFilter.options, option => {
            const chip = node('button','ui-control ui-small ui-filter',option.value || '全部');
            chip.setAttribute('aria-pressed',String(option.selected));
            chip.onclick = () => {
                categoryFilter.value = option.value;
                render();
                chips.querySelector('[aria-pressed=true]').focus({preventScroll:true});
            };
            return chip;
        }));
        const chosen = chips.querySelector('[aria-pressed=true]');
        if (chosen && (chosen.offsetLeft < chips.scrollLeft || chosen.offsetLeft + chosen.offsetWidth > chips.scrollLeft + chips.clientWidth)) {
            chips.scrollLeft = chosen.offsetLeft - 8;
        }
        cards.replaceChildren();
        const terms = el('query').value.trim().toLowerCase().replaceAll('台','臺').split(/\s+/);
        el('clear').hidden = !el('query').value;
        const indices = items.map((_,i)=>i);
        if (el('order').value==='new') indices.reverse();
        for (const index of indices) {
            const item = items[index];
            if (categoryFilter.value && categoryFilter.value !== item.category) continue;
            if (statusFilter.value && statusFilter.value !== item.status) continue;
            const text = [item.restaurant,item.address,cityFor(item)+item.area,item.category,item.note].join(' ').toLowerCase().replaceAll('台','臺');
            if (!terms.every(term => text.includes(term))) continue;
            matches.push(index);
        }
        appendBatch(Math.max(previousCount,batchSize()));
        el('message').textContent = !items.length ? '還沒有收藏，點「新增美食」記下第一間餐廳。' :
            !cards.childElementCount ? '找不到符合條件的餐廳。' : '';
    }
    function fillSelect(field,values,current) {
        const choices = new Set([...values,...items.map(item=>item[field]),current]);
        input(field).replaceChildren(new Option('請選擇',''), ...[...choices].filter(Boolean).map(v=>new Option(v,v)));
        input(field).value = current || '';
    }
    function preview(value) {
        const img = el('preview');
        img.hidden = true;
        img.onload = () => { img.hidden = false; };
        img.onerror = () => { img.hidden = true; el('upload-status').textContent = '圖片無法載入，將顯示分類圖示。'; };
        img.referrerPolicy = 'no-referrer';
        el('reset').hidden = !value;
        el('upload-status').textContent = '';
        if (photoSource(value)) img.src = photoSource(value);
        else img.removeAttribute('src');
    }
    function edit(index) {
        if (cloud && !signedIn) return accountControls?.openAccount();
        if (!ready) {
            load().then(() => { if (active && ready && !dialog.open) edit(index); });
            return;
        }
        editing = index;
        form.reset();
        const item = items[index] || {};
        fillSelect('category',CATS,item.category);
        fillSelect('city',cities,cityFor(item));
        setDistrict(item.area);
        for (const [field,value] of Object.entries(item)) {
            if (field !== 'photo' && input(field)) input(field).value = value;
        }
        const initialArea = addressParts(item.address).area;
        if (initialArea && (!item.area || item.area==='其他')) setDistrict(initialArea);
        lastMap = item.mapUrl?.trim() || '';
        pendingPhoto = item.photo || '';
        input('photo').value = pendingPhoto.startsWith('https://') ? pendingPhoto : '';
        preview(pendingPhoto);
        el('hint').textContent = '';
        el('heading').textContent = index < 0 ? '新增美食' : '編輯美食';
        el('delete').hidden = index < 0;
        el('error').textContent = '';
        dialog.showModal();
        fields.scrollTop = 0;
    }

    function setSaving(busy, remove) {
        saving = busy;
        fields.inert = busy;
        for (const button of form.querySelectorAll('button')) button.disabled = busy;
        for (const button of info.querySelectorAll('button')) button.disabled = busy;
        el('save').textContent = busy && !remove ? '儲存中…' : '儲存';
        el('remove').setAttribute('aria-busy', String(busy && remove));
        el('delete').textContent = busy && remove ? '刪除中…' : '刪除';
    }
    async function save(remove) {
        if (saving || !ready || (converting && !remove)) return;
        const next = items.slice();
        if (remove) next.splice(editing,1);
        else {
            const item = Object.fromEntries([...new FormData(form)].map(([k,v]) => [k,v.trim()]));
            if (items.some((v,i) => i!==editing && v.restaurant.trim().toLowerCase()===item.restaurant.toLowerCase())) {
                input('restaurant').setCustomValidity('口袋名單已有這間餐廳。');
                input('restaurant').reportValidity();
                return;
            }
            item.category ||= '其他';
            if (!item.city) item.area ||= '其他';
            item.photo = pendingPhoto;
            if (editing < 0) next.push(item);
            else next[editing] = item;
        }
        el('error').textContent = '';
        if (info.open) info.querySelector('.food-info-error').textContent = '';
        cancelLookup();
        setSaving(true,remove);
        const token = generation;
        try {
            const response = await fetch('/api/food', {method:'PUT', headers:{'Content-Type':'application/json'},
                body:JSON.stringify({items:next.map(storedFood),revision,owner})});
            if (!response.ok) {
                if (response.status===409) throw Error('名單已更新，請重新整理後再編輯。');
                if (response.status===413) throw Error('圖片或名單過大，請縮小後再試。');
                if (response.status===400 && !remove && pendingPhoto.startsWith('data:')) throw Error('伺服器尚未接受照片，請確認已更新美食服務。');
                throw Error('無法儲存，請確認登入狀態及資料後再試。');
            }
            const result = await response.json();
            if (token !== generation) return;
            if (result.photo) next[editing<0?next.length-1:editing].photo = result.photo;
            revision = result.revision;
            items = next;
            dialog.close();
            info.close();
            if (editing < 0) {
                el('query').value = '';
                el('order').value = 'new';
                filters.forEach(filter => filter.value = '');
            }
            render(editing >= 0);
            if (!remove && editing >= 0) showInfo(editing);
        } catch (err) {
            if (token !== generation) return;
            const error = dialog.open ? el('error') : info.querySelector('.food-info-error');
            error.textContent = err instanceof TypeError ? '連線失敗，請稍後再試。' : err.message;
            error.parentNode.scrollTop = 0;
        } finally { setSaving(false,remove); }
    }
    function mergeFoodHours(previous, incoming) {
        const fresh = incoming?.trim();
        if (!fresh || /^(未填寫|未提供|請見地圖)$/.test(fresh)) return previous;
        const updates = parseWeeklyHours(fresh);
        if (!previous || !updates.length) return fresh;
        const covered = new Set(updates.flatMap(row => row.days));
        if (covered.size === 7) return fresh;
        const existing = parseWeeklyHours(previous);
        const result = [];
        for (const day of [1,2,3,4,5,6,0]) {
            const row = updates.find(r => r.days.includes(day)) || existing.find(r => r.days.includes(day));
            const value = row?.content || (!existing.length && /[0-9]{1,2}:|24 小時/.test(previous) ? previous : '');
            if (value) result.push('週' + '日一二三四五六'[day] + ' ' + value);
        }
        return result.join('\n');
    }
    let lastMap = '', lookupTimer;
    function cancelLookup() {
        clearTimeout(lookupTimer);
        lookup?.abort();
    }
    async function analyze() {
        cancelLookup();
        const value = input('mapUrl').value.trim();
        if (!value || !input('mapUrl').checkValidity()) {
            el('hint').textContent = '請先貼上完整的 Google 地圖網址。';
            input('mapUrl').focus();
            return;
        }
        lookup?.abort();
        const controller = lookup = new AbortController();
        const previousHours = input('hours').value;
        el('hint').textContent = '正在查詢地圖…';
        try {
            const res = await fetch('/api/maps-preview?food=1&url='+encodeURIComponent(value),{signal:controller.signal});
            if (!res.ok) throw Error();
            const data = await res.json();
            if (controller.signal.aborted || !dialog.open || value!==input('mapUrl').value.trim()) return;
            if (!data.name && !data.location && !data.hours) throw Error();
            const replace = value !== lastMap;
            const parts = addressParts(data.location);
            const suggested = {
                restaurant:data.name,address:data.location,rating:data.rating,
                category:normalizeCategory(data.category) || normalizeCategory(data.name),note:data.note
            };
            for (const [k,v] of Object.entries(suggested)) {
                const field = input(k);
                if (replace || !field.value || field.value==='其他') {
                    field.value = String(v ?? '').slice(0,field.maxLength>0?field.maxLength:1000);
                }
            }
            input('restaurant').setCustomValidity('');
            if (replace || !input('city').value) input('city').value = parts.city || (data.city || '').replace('台','臺');
            if (replace || !input('area').value || input('area').value==='其他') setDistrict(data.district || parts.area);
            const hours = input('hours');
            const updated = mergeFoodHours(replace ? '' : previousHours,data.hours);
            if (hours.value === previousHours) hours.value = updated.length <= hours.maxLength ? updated : '';
            if (replace) {
                input('status').value = '沒吃過';
                el('reset').click();
            }
            lastMap = value;
            el('hint').textContent = (replace ? '已更新店家資料。' : '已重新查詢。') +
                (!data.hours ? '地圖未提供營業時間。' : '') + '請確認後儲存。';
        } catch {
            if (!controller.signal.aborted) el('hint').textContent = '查詢失敗，請確認 Google 地圖連結或手動輸入。';
        }
    }
    input('city').onchange = () => setDistrict();
    input('address').oninput = () => {
        const parts = addressParts(input('address').value);
        if (parts.city) input('city').value = parts.city;
        if (parts.city || parts.area) setDistrict(parts.area);
    };
    el('lookup').onclick = analyze;
    input('mapUrl').oninput = () => {
        cancelLookup();
        el('hint').textContent = '';
        const link = input('mapUrl');
        if (link.value.trim() && link.checkValidity()) lookupTimer = setTimeout(analyze,450);
    };
    input('mapUrl').onkeydown = e => {
        if (e.key==='Enter' && !e.isComposing) { e.preventDefault(); analyze(); }
    };
    el('paste').onclick = async () => {
        try {
            const text = await navigator.clipboard.readText();
            if (dialog.open) {
                input('mapUrl').value = text.trim();
                input('mapUrl').oninput();
            }
        } catch { el('hint').textContent = '請在網址欄手動貼上連結。'; }
    };
    el('pick').onclick = () => el('file').click();
    el('file').onchange = async event => {
        const file = event.target.files[0];
        if (!file) return;
        event.target.value = '';
        const version = ++photoVersion;
        converting = true;
        el('save').disabled = true;
        el('upload-status').textContent = '處理圖片中…';
        let bitmap;
        try {
            if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size>20*1024*1024) throw Error();
            bitmap = await createImageBitmap(file);
            if (version!==photoVersion) return;
            const canvas = document.createElement('canvas');
            const scale = Math.min(1,1200/Math.max(bitmap.width,bitmap.height));
            canvas.width = Math.max(1,Math.round(bitmap.width*scale));
            canvas.height = Math.max(1,Math.round(bitmap.height*scale));
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#fff';
            ctx.fillRect(0,0,canvas.width,canvas.height);
            ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
            let photo = canvas.toDataURL('image/jpeg',.82);
            if (photo.length>900000) photo = canvas.toDataURL('image/jpeg',.55);
            if (photo.length>900000) throw Error();
            pendingPhoto = photo;
            input('photo').value = '';
            preview(photo);
        } catch {
            if (version===photoVersion) el('upload-status').textContent = '請選擇 20 MB 以內的 JPG、PNG 或 WebP 圖片。';
        } finally {
            bitmap?.close();
            if (version===photoVersion) { converting = false; el('save').disabled = false; }
        }
    };
    input('photo').oninput = () => {
        photoVersion++;
        converting = false;
        el('save').disabled = false;
        pendingPhoto = input('photo').value.trim();
        if (!pendingPhoto) preview('');
    };
    input('photo').onchange = () => preview(pendingPhoto);
    el('reset').onclick = () => { input('photo').value = ''; input('photo').oninput(); };
    input('restaurant').oninput = () => input('restaurant').setCustomValidity('');
    el('query').oninput = render;
    el('clear').onclick = () => { el('query').value = ''; render(); el('query').focus(); };
    [...filters,el('order')].forEach(filter => filter.onchange = render);
    el('layout').onclick = () => {
        const list = el('cards').classList.toggle('compact');
        el('layout').setAttribute('aria-pressed',String(list));
        el('layout').setAttribute('aria-label',list?'切換卡片':'切換列表');
    };
    el('add').onclick = () => edit(-1);
    el('edit').onclick = () => edit(selected);
    el('close').onclick = () => info.close();
    el('cancel').onclick = () => { if (!saving) dialog.close(); };
    dialog.onclose = () => {
        cancelLookup();
        photoVersion++;
        pendingPhoto = '';
        converting = false;
        el('save').disabled = false;
        input('restaurant').setCustomValidity('');
    };
    dialog.oncancel = info.oncancel = event => { if (saving) event.preventDefault(); };
    el('remove').onclick = el('delete').onclick = () => {
        if (!dialog.open) editing = selected;
        el('confirm-message').textContent = '確定要從口袋名單刪除「'+items[editing].restaurant+'」嗎？刪除後無法復原。';
        confirmation.returnValue = 'cancel';
        confirmation.showModal();
    };
    confirmation.onclose = () => {
        if (confirmation.returnValue==='delete' && (dialog.open || info.open)) save(true);
    };
    form.onsubmit = event => { event.preventDefault(); save(false); };
    setInterval(() => {
        if (document.hidden || !active || !ready) return;
        for (const box of document.querySelectorAll('#food-cards .food-content,#food-info[open] .food-content')) {
            const item = items[box.dataset.index];
            if (item) updateHours(box,item);
        }
    },60000);
    async function refresh() {
        if (!active || document.hidden || !ready || !cloud || saving || dialog.open || info.open) return;
        const token = generation;
        try {
            const res = await fetch('/api/food',{cache:'no-store'});
            if (!res.ok) return;
            const data = await res.json();
            if (token===generation && data.owner===owner && data.revision>revision && !saving && !dialog.open && !info.open) {
                readFoodList(data);
                render(true);
            }
        } catch { /* Keep the last successful view until the next refresh. */ }
    }
    for (const modal of [info,dialog,confirmation]) {
        let outside = false;
        const backdrop = event => {
            if (event.target !== modal) return false;
            const rect = modal.getBoundingClientRect();
            return event.clientX<rect.left || event.clientX>rect.right || event.clientY<rect.top || event.clientY>rect.bottom;
        };
        modal.addEventListener('pointerdown',event => { outside = backdrop(event); });
        modal.addEventListener('click',event => {
            if (outside && !saving && backdrop(event)) modal.close('cancel');
            outside = false;
        });
    }

    document.addEventListener('visibilitychange',refresh);
    window.addEventListener('focus',refresh);
    setInterval(refresh,60000);
    if (document.body.classList.contains('food-starting')) switchMode(true);
    else {
        try { sessionStorage.removeItem('yougo-home-mode'); } catch {}
    }
})();
