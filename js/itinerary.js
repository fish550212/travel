'use strict';





const sheetsEndpoint = 'https://script.google.com/macros/s/AKfycbw0XuCer50X1oM-joR2A5bxCOjaCoA_HV8B2l-r8iNUdzx1w0efI6PkdhvZmUxPwhZe/exec';
const tripId = window.location?.search ? new URLSearchParams(window.location.search).get('trip') : null;
const githubHosted = window.location?.hostname === 'fish550212.github.io';
const useSheets = !githubHosted && !!sheetsEndpoint;
const shareToken = window.location?.hash?.match(/^#share=([a-f0-9-]{72})$/)?.[1];
let managedTrip = false;
let supportsPlaceHours = false;
const placeHoursDescriptionSeparator = '\n\n—— 營業時間 ——\n';
const itineraryApi = '/api/itinerary' + (tripId ? '?trip=' + encodeURIComponent(tripId) : '');
const itineraryReturnPath = '/code_artifact.html' + (tripId ? '?trip=' + encodeURIComponent(tripId) : '');
const localPreview = window.location?.protocol === 'file:';
const showTripExamples = true;
const useBrowserStorage = !githubHosted && !useSheets && window.location?.hostname.endsWith('.github.io');
let canEdit = false;
let cloudRevision = 0, pendingSave = false, saving = false, syncReady = false, syncConflict = false;
let itinerarySyncStatus = {text:'同步中', color:'text-sky-200', icon:'fa-cloud'};

// 資料庫：包含景點與餐廳
const baseItems = [
    {
        id: 'spot-7',
        type: 'attraction',
        name: '羅東林業文化園區',
        location: '宜蘭縣羅東鎮中正北路118號',
        tag: '羅東鎮',
        desc: '<strong>開放時間：</strong>戶外園區每日 08:00–17:00；各展示館開放時間及休館日依官方公告。<br>保留貯木池、竹林車站、森林鐵道與蒸汽火車頭，可沿環池步道散步，欣賞生態與林業歷史景觀。園區南側設有收費停車場。<br><strong>順遊推薦：</strong>園區內新開幕的「星巴克羅東林場門市」可一起去走走！由日式木造長屋修復改建，適合欣賞老屋與林間景色、喝杯咖啡。地址：中正北路124巷1號；內用座位預約與消費規定請先查看門市公告。<br><a href="https://www.starbucks.com.tw/stores/special/stores_special_Luodong-Yilan.jspx" target="_blank" rel="noopener noreferrer" class="text-sky-700 underline">星巴克門市介紹與預約資訊</a> · <a href="https://www.google.com/maps/search/?api=1&query=Starbucks%20%E7%BE%85%E6%9D%B1%E6%9E%97%E5%A0%B4%E9%96%80%E5%B8%82" target="_blank" rel="noopener noreferrer" class="text-sky-700 underline">星巴克地圖</a><br><a href="https://recreation.forest.gov.tw/Forestry/CP?typ_id=0100021" target="_blank" rel="noopener noreferrer" class="text-sky-700 underline">園區官方介紹與開放公告</a>'
    },
    {
        id: 'rest-6',
        type: 'restaurant',
        name: '茶之鄉專業茶園（茶燻滷味）',
        location: '宜蘭縣大同鄉泰雅路二段28號',
        tag: '大同鄉',
        desc: '<strong>營業時間：</strong>參考資訊 08:00–18:00，出發前建議致電確認。<br>以自家茶葉製作茶燻滷味，供應茶燻蛋、鴨翅、雞爪、豆干及茶葉冰淇淋，適合外帶點心或伴手禮。附設停車空間。<br><strong>電話：</strong><a href="tel:039801118" class="text-sky-700 underline">03-980-1118</a> · <a href="https://yibnb.com/tea-country/product.php?id=681" target="_blank" rel="noopener noreferrer" class="text-sky-700 underline">店家介紹</a>'
    },
    {
        id: 'spot-1',
        type: 'attraction',
        name: '猴洞坑瀑布',
        location: '宜蘭縣礁溪鄉白石腳路',
        tag: '礁溪鄉',
        desc: '步道輕鬆好走（約10分鐘即可抵達瀑布上方），免門票、無須預約。上方有小水池與戲水區，登高可眺望蘭陽平原美景。'
    },
    {
        id: 'rest-1',
        type: 'restaurant',
        name: '里海咖啡',
        location: '宜蘭縣礁溪鄉玉龍路二段406號',
        tag: '礁溪鄉',
        highlight: '已訂位：2026/12/14 11:30 (2位)',
        desc: '<strong>營業時間：</strong>週一至週日 11:30 – 20:30（每週三、週四固定公休）<br><strong>網友推薦：</strong>產地直送的鮮魚定食料理與精緻咖啡，魚貨品質極高，空間高質感，為礁溪極具人氣的私房愛店。'
    },
    {
        id: 'rest-2',
        type: 'restaurant',
        name: '立早餐',
        location: '宜蘭縣羅東鎮康莊路',
        tag: '羅東鎮',
        desc: '<strong>營業時間：</strong>週一至週日 06:00 – 13:00（無特定公休，依店家公告為主）<br><strong>網友推薦：</strong>手工粉漿蛋餅外皮微酥軟Q（推薦南瓜鹹蛋口味）、自家製蘿蔔糕、自製抹醬厚片與總匯吐司套餐。'
    },
    {
        id: 'rest-3',
        type: 'restaurant',
        name: '食壱拉麵-鴨蔥拉麵',
        location: '宜蘭縣羅東鎮民生路',
        tag: '羅東鎮',
        desc: '<strong>營業時間：</strong>週一至週日 11:30 – 14:00, 17:00 – 20:30（每週三、週四固定公休）<br><strong>網友推薦：</strong>湯頭濃郁清甜帶有蔥香，鴨肉軟嫩不柴，是羅東高評價且少見的特色鴨蔥拉麵。'
    },
    {
        id: 'rest-4',
        type: 'restaurant',
        name: '張秀雄米苔目',
        location: '宜蘭縣羅東鎮天津路5-9號',
        tag: '羅東鎮',
        desc: '<strong>營業時間：</strong>週一至週日 05:30 – 12:30（每週二固定公休）<br><strong>網友推薦：</strong>豬大骨熬製清甜湯頭搭配滑溜Q彈米苔目，黑白切小菜與宜蘭特有粉腸（沾特製辣椒醬）為必點招牌。'
    },
    {
        id: 'rest-5',
        type: 'restaurant',
        name: '珍藏早餐（原水如意早餐）',
        location: '宜蘭縣羅東鎮大同路',
        tag: '羅東鎮',
        desc: '<strong>營業時間：</strong>週一至週日 05:30 – 11:30（每週三固定公休）<br><strong>網友推薦：</strong>手工現做三星蔥蛋餅，皮薄嫩帶Ｑ度，搭配滿滿三星蔥與自製蒜蓉辣椒醬，蔥香濃郁。'
    },
    {
        id: 'spot-2',
        type: 'attraction',
        name: '宜蘭農夫青蔥體驗農場',
        location: '宜蘭縣三星鄉安農南路二段',
        tag: '三星鄉',
        desc: '熱門在地農村體驗景點（Google 4.5星）。提供專業導覽、拔蔥、洗蔥以及手作蔥油餅體驗，非常適合親子同遊。'
    },
    {
        id: 'spot-3',
        type: 'attraction',
        name: '三星地區農會',
        location: '宜蘭縣三星鄉中山路二段',
        tag: '三星鄉',
        desc: '鄰近三星鄉中心，為推廣在地農業的重要機構，周邊常可採買到著名的三星蔥、上將梨等農特產品資訊。'
    },
    {
        id: 'spot-4',
        type: 'attraction',
        name: '大鯖魚夢工廠',
        location: '宜蘭縣蘇澳鎮大圳路',
        tag: '蘇澳鎮',
        desc: '結合在地鯖魚文化的觀光工廠。館內展示豐富鯖魚知識、提供特色鯖魚料理餐點與多樣化伴手禮，環境寬敞舒適。'
    },
    {
        id: 'spot-5',
        type: 'attraction',
        name: '拳頭姆自然步道',
        location: '宜蘭縣三星鄉台7丙線9.5公里處',
        tag: '三星鄉',
        desc: '步道全長約 1.3 公里，坡度平緩好走。沿途為美麗烏心石造林地與豐富蕨類生態，設有觀景平台可眺望蘭陽平原。'
    },
    {
        id: 'spot-6',
        type: 'attraction',
        name: '清水地熱公園',
        location: '宜蘭縣大同鄉清水路82-1號',
        tag: '大同鄉',
        desc: '<strong>營業時間：</strong>週一至週日 09:00 – 17:00<br>超人氣溫泉煮食與免費泡腳樂園。可租借竹籠煮玉米、雞蛋，並享受足湯樂趣。'
    },
    {
        id: 'rest-7',
        type: 'restaurant',
        name: '財記臭豆腐',
        location: '265宜蘭縣羅東鎮公正里公正路110號',
        tag: '羅東鎮',
        desc: '<strong>營業時間：</strong>14:00–22:00<br>財記臭豆腐是宜蘭羅東極具人氣的排隊名店，鄰近羅東夜市與羅東火車站，以一店提供五種臭豆腐吃法以及每日限量的「起酥堡臭豆腐」聞名。'
    },
    {
        id: 'rest-8',
        type: 'restaurant',
        name: '羽菓茶寮',
        location: '宜蘭縣三星鄉三星路一段663號',
        tag: '三星鄉',
        desc: '<strong>營業時間：</strong>週一、週五至週日 12:00–19:00（週二至週四公休，依店家公告為準）<br><strong>網友推薦：</strong>手工日式和菓子、最中餅與羊羹，適合搭配茶飲享用；冬季限定草莓大福採限量製作，建議先電話預訂確認供應。店內有日式木質與榻榻米座位。<br><strong>電話：</strong><a href="tel:039898063" class="text-sky-700 underline">03-989-8063</a><br><a href="https://jinggotrip.com/yuchaliao/" target="_blank" rel="noopener noreferrer" class="text-sky-700 underline">食記與營業資訊（2026年2月）</a>'
    },
    {
        id: 'rest-9',
        type: 'restaurant',
        name: '三星大埔早餐',
        location: '宜蘭縣三星鄉三星路二段300號',
        tag: '三星鄉',
        desc: '<strong>營業時間：</strong>公開店家資料列週一至週五 06:15–10:00、週日 06:15–11:00，週六公休；較早食記列平日 06:00–10:30，出發前請致電確認。<br><strong>網友推薦：</strong>現桿蛋餅餅皮帶有煎香口感，搭配現蒸、肉餡飽滿的蒸餃，是三星在地的中式早餐選擇；蒸餃需等候，建議先點。<br><strong>電話：</strong><a href="tel:039898388" class="text-sky-700 underline">03-989-8388</a><br><a href="https://footinder.com.tw/宜蘭縣三星鄉/62917/" target="_blank" rel="noopener noreferrer" class="text-sky-700 underline">營業時間參考</a> · <a href="https://fruitlovelife.com/post-21321584/" target="_blank" rel="noopener noreferrer" class="text-sky-700 underline">餐點食記</a>'
    },
    {
        id: 'rest-10',
        type: 'restaurant',
        name: '三友飲食店',
        location: '宜蘭縣三星鄉中山路2號（中華黃頁列2號之5）',
        tag: '三星鄉',
        desc: '<strong>營業時間：</strong>尚未查得可核實的公開營業時間與公休日，請先致電確認。<br><strong>網友推薦：</strong>目前未查得足以核實的招牌菜或食記，待店家確認；中華黃頁將店家列為小吃，青出宜蘭將其收錄於午晚餐店家清單。<br><strong>電話：</strong><a href="tel:039892911" class="text-sky-700 underline">03-989-2911</a><br><a href="https://www.iyp.com.tw/039892911" target="_blank" rel="noopener noreferrer" class="text-sky-700 underline">中華黃頁店家資料</a> · <a href="https://worthyfamers.com/lunch-and-dinner/" target="_blank" rel="noopener noreferrer" class="text-sky-700 underline">青出宜蘭店家清單</a>'
    }
].map(place => ({...place, mapUrl:placeMapFromAddress(place.name, place.location)}));

let items = showTripExamples ? [...baseItems] : [];
const escapeHtml = value => String(value || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function displayItem(item) {
    if (!item.id.startsWith('custom-')) return item;
    return {...item, name:escapeHtml(item.name), tag:escapeHtml(item.tag), location:escapeHtml(item.location), desc:escapeHtml(placeDescription(item)).replace(/\n/g, '<br>'), mapUrl:escapeHtml(item.mapUrl)};
}
function rebuildItems() {
    const deleted = new Set(tripData.deletedItemIds || []);
    const customItems = [...(tripData.customItems || [])].reverse();
    const scheduledIds = new Set(savedScheduleDays().flatMap(day => getSchedule(day).ids));
    const legacyItems = showTripExamples && usesOriginalTripDefaults()
        ? baseItems : baseItems.filter(item => scheduledIds.has(item.id));
    items = [...customItems, ...legacyItems].filter(item => !deleted.has(item.id));
}
let editingPlaceId = null;
let inferredPlaceRegion = '';

function placeRegionFromAddress(address) {
    const normalized = address.normalize('NFKC').replace(/\s+/g, '')
        .replace(/^(?:台灣|臺灣)?(?:[0-9]{3}(?:[0-9]{2,3})?)?/, '');
    const locality = normalized.match(/^[\p{Script=Han}]{2,3}[縣市]([\p{Script=Han}]{1,3}?[鄉鎮市區])/u);
    // Google Maps can return the street and village first, with only the district at the end.
    const trailingDistrict = normalized.match(/(?:[0-9號]|(?<=[\p{Script=Han}])里)([\p{Script=Han}]{1,3}區)$/u);
    return locality?.[1] ?? trailingDistrict?.[1] ?? '';
}

function placeRegionFromMapUrl(value) {
    try {
        const url = new URL(value);
        if (!/^https?:$/.test(url.protocol) ||
            !/^(?:(?:www|maps)\.)?google\.(?:com(?:\.tw)?|tw)$/.test(url.hostname)) return '';
        for (const key of ['query', 'q', 'address']) {
            const region = placeRegionFromAddress(url.searchParams.get(key) ?? '');
            if (region) return region;
        }
        const place = url.pathname.match(/^\/maps\/(?:place|search)\/([^/]+)/);
        if (!place) return '';
        return placeRegionFromAddress(decodeURIComponent(place[1].replace(/\+/g, ' ')));
    } catch {
        return '';
    }
}

const placeForm = document.getElementById('place-form');
const placeAddress = placeForm.elements.namedItem('location');
const placeRegion = placeForm.elements.namedItem('tag');
const placeMapUrl = placeForm.elements.namedItem('mapUrl');
const placeType = placeForm.elements.namedItem('type');
const placeMapStatus = document.getElementById('place-map-status');
const mobilePlaceForm = window.matchMedia?.('(width < 1024px)');
let placeLookupTimer;
let placeLookupVersion = 0;
let placeTypeChanged = false;
let lastPlaceMapUrl = '';
placeType.addEventListener('change', () => { placeTypeChanged = true; });

function showPlaceMapStatus(message) {
    placeMapStatus.textContent = message;
    placeMapStatus.hidden = !message;
}
function updatePlaceRegion() {
    if (placeRegion.value.trim() && placeRegion.value !== inferredPlaceRegion) return;
    inferredPlaceRegion = placeRegionFromAddress(placeAddress.value) || placeRegionFromMapUrl(placeMapUrl.value);
    placeRegion.value = inferredPlaceRegion;
}
placeAddress.addEventListener('input', updatePlaceRegion);
placeMapUrl.addEventListener('input', () => {
    updatePlaceRegion();
    clearTimeout(placeLookupTimer);
    placeLookupVersion++;
    showPlaceMapStatus('');
    if (placeMapUrl.value.trim() && placeMapUrl.value.trim() !== lastPlaceMapUrl) {
        placeLookupTimer = setTimeout(() => lookupPlaceMap(false), 350);
    }
});
document.getElementById('lookup-place-map').addEventListener('click', () => lookupPlaceMap(true));
placeMapUrl.addEventListener('keydown', event => {
    if (!mobilePlaceForm?.matches || editingPlaceId || event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    if (!event.repeat) return lookupPlaceMap(true);
});

function updatePlaceMapKeyboard() {
    const canSearch = mobilePlaceForm?.matches && !editingPlaceId;
    placeMapUrl.placeholder = canSearch ? '查詢 Google 地圖網址' : '輸入 Google 地圖網址';
    if (canSearch) placeMapUrl.setAttribute('enterkeyhint', 'search');
    else placeMapUrl.removeAttribute('enterkeyhint');
}
mobilePlaceForm?.addEventListener('change', updatePlaceMapKeyboard);

async function lookupPlaceMap(manual) {
    clearTimeout(placeLookupTimer);
    const version = ++placeLookupVersion;
    const dialog = document.getElementById('place-dialog');
    if (!dialog.open || !canEdit || document.getElementById('place-edit-fields').disabled) return;
    const value = placeMapUrl.value.trim();
    const originalFields = new Map(['name', 'location', 'hours', 'tag'].map(name => {
        const field = placeForm.elements.namedItem(name);
        return [field, field.value];
    }));
    let url;
    try { url = new URL(value); } catch {}
    if (url?.protocol !== 'https:' ||
        !/^(?:share\.google|maps\.app\.goo\.gl|goo\.gl|(?:(?:www|maps)\.)?google\.(?:com(?:\.tw)?|tw))$/.test(url.hostname)) {
        if (manual) {
            showPlaceMapStatus('請輸入有效的 Google 地圖網址。');
            placeMapUrl.focus();
        }
        return;
    }
    if (useSheets || githubHosted || localPreview || useBrowserStorage) {
        if (manual) showPlaceMapStatus('目前無法查詢 Google 地圖，可以手動填寫。');
        return;
    }
    showPlaceMapStatus('正在查詢 Google 地圖…');
    const current = () => version === placeLookupVersion && dialog.open && placeMapUrl.value.trim() === value;
    try {
        const response = await fetch('/api/maps-preview?url=' + encodeURIComponent(value));
        if (!current()) return;
        if (response.status === 401) {
            showPlaceMapStatus('請重新登入後再查詢 Google 地圖。');
            return;
        }
        if (response.status === 429) {
            showPlaceMapStatus('地圖查詢太頻繁，請稍後再試。');
            return;
        }
        if (!response.ok) throw new Error('Lookup unavailable');
        const {name, location, type, hours, resolvedMapUrl} = await response.json();
        if (!current()) return;
        const replacingPlace = !!editingPlaceId && value !== lastPlaceMapUrl && resolvedMapUrl !== lastPlaceMapUrl;
        const placeName = placeForm.elements.namedItem('name');
        let filled = 0;
        if ((!editingPlaceId || replacingPlace) && !placeTypeChanged && ['attraction','restaurant'].includes(type)) {
            placeType.value = type;
            filled++;
        }
        const placeHours = placeForm.elements.namedItem('hours');
        for (const [field, text] of [[placeName, name], [placeAddress, location], [placeHours, hours]]) {
            const canFill = !field.value.trim() || (replacingPlace && field.value === originalFields.get(field));
            if (canFill && typeof text === 'string' && text.trim()) {
                field.value = text;
                filled++;
            }
        }
        if (resolvedMapUrl) placeMapUrl.value = resolvedMapUrl;
        const previousRegion = placeRegion.value;
        if (replacingPlace && previousRegion === originalFields.get(placeRegion)) {
            const region = placeRegionFromAddress(location ?? '') || placeRegionFromMapUrl(placeMapUrl.value);
            if (region) placeRegion.value = inferredPlaceRegion = region;
        } else {
            updatePlaceRegion();
        }
        if (filled || placeRegion.value !== previousRegion) lastPlaceMapUrl = placeMapUrl.value.trim();
        if (placeRegion.value && placeRegion.value !== previousRegion) filled++;
        if (resolvedMapUrl) showPlaceMapStatus(filled ? '已展開地圖網址並帶入可用資料，請核對後儲存。' : '已展開地圖網址。');
        else showPlaceMapStatus(filled ? '已帶入可用資料，請核對後儲存。' : '沒有可帶入的資料，可以手動填寫。');
    } catch {
        if (current()) showPlaceMapStatus('暫時無法查詢 Google 地圖，可以手動填寫。');
    }
}

function placeMapFromAddress(name, address) {
    return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(name + ' ' + address);
}

function openPlaceForm(id = null) {
    if (!syncReady || syncConflict || !canEdit) return;
    const place = id ? items.find(item => item.id === id) : null;
    if (id && !place) return;
    editingPlaceId = place ? place.id : null;
    const form = document.getElementById('place-form');
    form.reset();
    form.setAttribute('data-mode', place ? 'edit' : 'create');
    updatePlaceMapKeyboard();
    placeTypeChanged = false;
    clearTimeout(placeLookupTimer);
    placeLookupVersion++;
    showPlaceMapStatus('');
    inferredPlaceRegion = '';
    const builtIn = place && !place.id.startsWith('custom-');
    document.getElementById('place-form-title-text').textContent = builtIn ? '編輯「' + place.name + '」' : place ? '編輯景點' : '新增景點';
    const fields = document.getElementById('place-edit-fields');
    fields.hidden = fields.disabled = !!builtIn;
    const saveButton = document.getElementById('save-place');
    saveButton.hidden = saveButton.disabled = !!builtIn;
    document.getElementById('delete-place').hidden = !place;
    if (place && !builtIn) {
        for (const key of ['type','name','tag','location','desc','mapUrl']) {
            form.elements.namedItem(key).value = key === 'desc' ? placeDescription(place) : place[key] || '';
        }
        form.elements.namedItem('hours').value = savedPlaceHours(place);
        if (place.location && place.mapUrl === placeMapFromAddress(place.name, place.location)) {
            form.elements.namedItem('mapUrl').value = '';
        }
    }
    lastPlaceMapUrl = placeMapUrl.value.trim();
    if (!builtIn) updatePlaceRegion();
    document.getElementById('place-error').textContent = '';
    document.getElementById('place-dialog').showModal();
}
document.getElementById('place-form').addEventListener('submit', event => {
    event.preventDefault();
    if (!syncReady || syncConflict || !canEdit || document.getElementById('save-place').disabled) return;
    const values = Object.fromEntries(new FormData(event.target));
    for (const key in values) values[key] = values[key].trim();
    if (!supportsPlaceHours && values.hours && (values.desc + placeHoursDescriptionSeparator + values.hours).length > 5000) {
        document.getElementById('place-error').textContent = '目前的伺服器最多可儲存 5000 字的介紹與營業時間，請縮短內容。';
        return;
    }
    if (!values.name) {
        document.getElementById('place-error').textContent = '請填寫名稱。'; return;
    }
    if (!values.location && !values.mapUrl) {
        document.getElementById('place-error').textContent = '請至少填寫地址或地圖網址。'; return;
    }
    if (values.mapUrl && !/^https?:\/\//i.test(values.mapUrl)) {
        document.getElementById('place-error').textContent = '地圖網址請使用 http 或 https。'; return;
    }
    if (!editingPlaceId && (tripData.customItems || []).length >= 100) {
        document.getElementById('place-error').textContent = '最多可新增 100 個項目，請先刪除不需要的項目。'; return;
    }
    values.mapUrl ||= placeMapFromAddress(values.name, values.location);
    const wasEditing = !!editingPlaceId;
    if (wasEditing) {
        if (!(tripData.customItems || []).some(item => item.id === editingPlaceId)) {
            document.getElementById('place-error').textContent = '此項目已被刪除，請關閉表單後重新確認。'; return;
        }
        tripData.customItems = tripData.customItems.map(item => item.id === editingPlaceId ? {...item, ...values} : item);
    } else {
        tripData.customItems = [...(tripData.customItems || []), {id:'custom-' + crypto.randomUUID(), ...values}];
    }
    document.getElementById('search-input').value = '';
    filterItems('all');
    saveCloudData();
    renderAll();
    if (!wasEditing) document.getElementById('items-container').scrollTop = 0;
    document.getElementById('place-dialog').close();
    editingPlaceId = null;
    document.getElementById('place-status').textContent = (wasEditing ? '已更新項目' : '已新增項目') + '，儲存狀態請見頁面上方。';
});
document.getElementById('delete-place').addEventListener('click', () => {
    const dialog = document.getElementById('place-dialog');
    const id = editingPlaceId;
    if (!dialog.open || !id || !syncReady || syncConflict || !canEdit) return;
    const item = items.find(item => item.id === id);
    if (!item || !confirm(`確定刪除「${item.name}」？也會從三日行程移除。`)) return;
    if (id.startsWith('custom-')) tripData.customItems = (tripData.customItems || []).filter(item => item.id !== id);
    else tripData.deletedItemIds = [...new Set([...(tripData.deletedItemIds || []), id])];
    for (const day of savedScheduleDays()) {
        const schedule = getSchedule(day);
        const notes = {...schedule.notes}; delete notes[id];
        const reminders = {...schedule.reminders}; delete reminders[id];
        tripData[day] = {ids:schedule.ids.filter(value => value !== id), notes, reminders};
    }
    saveCloudData(); renderAll();
    dialog.close();
    editingPlaceId = null;
    document.getElementById('place-status').textContent = '已刪除項目與行程中的引用，儲存狀態請見頁面上方。';
});
window.openPlaceForm = openPlaceForm;

function placeDescription(place) {
    return (place.desc || '').split(placeHoursDescriptionSeparator)[0];
}

function savedPlaceHours(place) {
    if (place.hours?.trim()) return place.hours;
    const legacyHours = place.desc?.split(placeHoursDescriptionSeparator).at(1);
    if (legacyHours?.trim()) return legacyHours;
    const lines = (place.desc || '').replace(/<br\s*\/?>/gi, '\n')
        .split(/\r?\n/).map(line => line.replace(/<\/?strong>/gi, '').trim());
    const explicitHours = lines.find(line => /^營業時間\s*[：:]/.test(line))?.replace(/^營業時間\s*[：:]\s*/, '');
    const weeklyHours = lines.filter(line => /^(?:週|周|星期|禮拜)[日一二三四五六]\s*[：:]?\s*(?:(?:上午|下午|凌晨|中午)?\s*\d|休息|公休|暫停營業|暫時停業)/.test(line));
    return weeklyHours.length ? weeklyHours.join('\n') : explicitHours || '';
}

function placeHoursPeriods(line) {
    const clock = '(?:(上午|下午|凌晨|中午)\\s*)?(\\d{1,2})(?::(\\d{2}))?(?:\\s*(AM|PM)\\b)?';
    const ranges = new RegExp(clock + '\\s*(?:[-–—~～]|至|到)\\s*' + clock, 'gi');
    function minutes(prefix, hourText, minuteText, suffix) {
        const hour = Number(hourText);
        const minute = Number(minuteText ?? 0);
        if (minute > 59) return NaN;
        const meridiem = prefix || suffix?.toUpperCase();
        if (!meridiem) return hour < 24 || (hour === 24 && minute === 0) ? hour * 60 + minute : NaN;
        if (hour < 1 || hour > 12) return NaN;
        const afternoon = ['下午', '中午', 'PM'].includes(meridiem);
        return (hour % 12 + (afternoon ? 12 : 0)) * 60 + minute;
    }
    return [...line.normalize('NFKC').matchAll(ranges)]
        .map(match => [minutes(...match.slice(1, 5)), minutes(...match.slice(5, 9))])
        .filter(([start, end]) => Number.isFinite(start) && Number.isFinite(end) && start < 1440 && start !== end);
}

function placeHoursStatus(today, yesterday, nowMinutes, notes) {
    const paused = /暫停營業|暫時停業|暫時關閉|臨時停業|temporarily closed/i;
    if (paused.test(today) || notes.some(line => /^(?:暫停營業|暫時停業|暫時關閉|臨時停業|temporarily closed)/i.test(line))) {
        return ['paused', '暫停營業'];
    }
    const periods = placeHoursPeriods(today);
    const openNow = /24\s*小時(?:營業)?|open\s+24\s+hours/i.test(today)
        || periods.some(([start, end]) => nowMinutes >= start && (end < start || nowMinutes < end))
        || placeHoursPeriods(yesterday).some(([start, end]) => end < start && nowMinutes < end);
    if (openNow) return ['open', '營業中'];
    if (periods.length || /休息|公休|打烊|closed/i.test(today)) return ['closed', '已打烊'];
    return [];
}

function renderPlaceHours(hours, now = new Date(), placeId = '') {
    const lines = hours?.split(/\r?\n/).map(line => line.trim()).filter(Boolean) ?? [];
    if (!lines.length) return '';
    const weekdays = '日一二三四五六';
    const day = now.getDay();
    const weekday = weekdays[day];
    const weekdayPattern = /^(?:週|周|星期|禮拜)([日一二三四五六])(?!\s*[至到–—-])/;
    const dayLine = weekday => lines.find(line => line.match(weekdayPattern)?.[1] === weekday) || '';
    const notes = lines.filter(line => !weekdayPattern.test(line));
    const today = dayLine(weekday);
    const yesterday = dayLine(weekdays[(day + 6) % 7]);
    const hasWeekdays = notes.length !== lines.length;
    const daily = !hasWeekdays && lines.length === 1 ? lines[0] : '';
    const expandedHours = hasWeekdays
        ? [...Array.from('一二三四五六日').flatMap(day => {
            const entries = lines.filter(line => line.match(weekdayPattern)?.[1] === day);
            return entries.length ? entries : ['週' + day + ' 未提供營業時間'];
        }), ...notes]
        : lines;
    const summary = today || (daily ? '週' + weekday + ' ' + daily : hasWeekdays ? '週' + weekday + ' 未提供營業時間' : '營業時間');
    const [state, status] = placeHoursStatus(today || daily, yesterday || daily, now.getHours() * 60 + now.getMinutes(), notes);
    return `<details class="place-hours min-w-0 text-sm text-slate-600" data-place-hours-id="${escapeHtml(placeId)}">
        <summary class="cursor-pointer break-words"><span class="place-hours-line min-w-0">${status ? `<span class="place-hours-status is-${state}">${status}</span>` : ''}<span>${escapeHtml(summary)}</span></span><span class="place-hours-arrow" aria-hidden="true"></span></summary>
        <div class="place-hours-content"><div class="place-hours-line mt-1">${status ? `<span class="place-hours-status invisible" aria-hidden="true">${status}</span>` : ''}<p class="min-w-0 whitespace-pre-line break-words">${escapeHtml(expandedHours.join('\n'))}</p></div></div>
    </details>`;
}

function refreshPlaceHours() {
    const now = new Date();
    for (const details of document.querySelectorAll('.place-hours[data-place-hours-id]')) {
        const place = items.find(item => item.id === details.dataset.placeHoursId);
        if (!place) continue;
        const template = document.createElement('template');
        template.innerHTML = renderPlaceHours(savedPlaceHours(place), now, place.id);
        for (const selector of ['summary', '.place-hours-content']) {
            const current = details.querySelector(selector);
            const updated = template.content.querySelector(selector);
            if (updated && current && current.innerHTML !== updated.innerHTML) current.innerHTML = updated.innerHTML;
        }
    }
}

function schedulePlaceHoursRefresh() {
    setTimeout(() => {
        refreshPlaceHours();
        schedulePlaceHoursRefresh();
    }, 60000 - Date.now() % 60000);
}
schedulePlaceHoursRefresh();
window.addEventListener('focus', refreshPlaceHours);

function openPlaceInfo(id) {
    const place = items.find(item => item.id === id);
    if (!place) return;
    document.getElementById('place-info-title').textContent = place.name;
    const isRestaurant = place.type === 'restaurant';
    const category = document.getElementById('place-info-category');
    category.innerHTML = `<i class="fa-solid ${isRestaurant ? 'fa-utensils' : 'fa-camera'}" aria-hidden="true"></i>${isRestaurant ? '美食' : '景點'}`;
    category.className = 'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ' +
        (isRestaurant ? 'border-orange-200 bg-orange-50 text-orange-700' : 'border-[#accdde] bg-sky-50 text-sky-800');
    const area = document.getElementById('place-info-area');
    area.textContent = place.tag || '';
    area.hidden = !place.tag;
    document.getElementById('place-info-address-text').textContent = place.location || '';
    document.getElementById('place-info-address').hidden = !place.location;
    const hours = document.getElementById('place-info-hours');
    hours.innerHTML = renderPlaceHours(savedPlaceHours(place), new Date(), place.id);
    hours.hidden = !hours.innerHTML;
    const description = document.getElementById('place-info-description');
    description.innerHTML = displayItem(place).desc || '';
    description.hidden = !description.innerHTML;
    const map = document.getElementById('place-info-map');
    map.hidden = !/^https?:\/\//i.test(place.mapUrl || '');
    if (!map.hidden) map.href = place.mapUrl;
    else map.removeAttribute('href');
    document.getElementById('place-info-dialog').showModal();
}

let currentDay = 'day1';
let dayLabels = {};
let renderedDateRange = '';
const todayInTaipei = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
const defaultDateRange = showTripExamples ? {departureDate: '2026-12-12', returnDate: '2026-12-14'}
    : {departureDate:todayInTaipei, returnDate:todayInTaipei};
const dayMs = 86400000;
const tripWeekday = new Intl.DateTimeFormat('zh-TW', {weekday: 'narrow', timeZone: 'UTC'});
const viewOffsets = {itinerary: 0, places: 0};
let currentView = 'itinerary';
let undoAddition;
let undoTimer;
let currentFilter = 'all';
let isEditing = false;
let tripData = {
    day1: { ids: [], notes: {} },
    day2: { ids: [], notes: {} },
    day3: { ids: [], notes: {} }
};

const defaultTripTitle = !tripId && showTripExamples ? '宜蘭三日遊' : '新旅程';
function usesOriginalTripDefaults() {
    return !tripId || tripData.useOriginalDefaults === true;
}
const defaultReminder = '里海咖啡已預約 2026/12/14 11:30 (2位)';
const defaultStayMapAddress = '宜蘭縣羅東鎮純精路二段1號';
const legacyStayAddress = 'No. 1, Section 2, Chunjing Road 套房9F, 漢民里, Yilan County 265, 臺灣';
const emptyStay = {name:'',address:'',checkIn:'',checkOut:''};
const defaultStay = {
    address: defaultStayMapAddress + '（套房9樓）',
    checkIn: '2026-12-12T15:00',
    checkOut: '2026-12-14T11:00'
};
const detailsDialog = document.getElementById('trip-details-dialog');
const stayDialog = document.getElementById('trip-stay');
const stayList = document.getElementById('stay-list');
for (const id of ['open-stay', 'nav-stay']) {
    document.getElementById(id).addEventListener('click', () => stayDialog.showModal());
}
const detailsForm = document.getElementById('trip-details-form');
let editingDetails = '';
let editingStayIndex;
let tripDatePickers;
let stayDatePickers;

function useDesktopDatePickers() {
    return typeof window.flatpickr === 'function' && !window.matchMedia?.('(pointer: coarse)').matches;
}

const nativeDepartureDate = detailsForm.elements.namedItem('departureDate');
const nativeReturnDate = detailsForm.elements.namedItem('returnDate');

nativeDepartureDate.addEventListener('change', () => {
    if (tripDatePickers) return;
    const departure = nativeDepartureDate.value;
    nativeReturnDate.min = departure || '0001-01-01';
    if (departure && (!nativeReturnDate.value || nativeReturnDate.value < departure)) {
        nativeReturnDate.value = departure;
    }
    document.getElementById('trip-date-error').hidden = true;
});

function datePickerOptions() {
    return {
        disableMobile: true,
        static: true,
        locale: window.flatpickr.l10ns.zh_tw || 'default',
        maxDate: '9999-12-31',
        onClose: (_, __, picker) => {
            const calendar = picker.calendarContainer;
            if (typeof calendar.hidePopover === 'function' && calendar.matches(':popover-open')) calendar.hidePopover();
        }
    };
}

function positionDatePicker(picker) {
    const calendar = picker.calendarContainer;
    const anchor = picker.input.getBoundingClientRect();
    const {clientWidth, clientHeight} = document.documentElement;
    const gap = 8;
    const width = calendar.offsetWidth;
    const height = calendar.offsetHeight;
    const below = clientHeight - anchor.bottom - gap;
    const top = below >= height + gap || below >= anchor.top
        ? anchor.bottom + gap
        : anchor.top - height - gap;
    calendar.style.left = Math.max(gap, Math.min(anchor.left, clientWidth - width - gap)) + 'px';
    calendar.style.top = Math.max(gap, Math.min(top, clientHeight - height - gap)) + 'px';
}

function revealDatePicker(picker, group) {
    group.find(other => other !== picker).close();
    const calendar = picker.calendarContainer;
    if (typeof calendar.showPopover === 'function') {
        calendar.setAttribute('popover', 'manual');
        if (!calendar.matches(':popover-open')) calendar.showPopover();
    }
    positionDatePicker(picker);
}

function repositionOpenDatePicker() {
    const picker = [...(tripDatePickers ?? []), ...(stayDatePickers ?? [])].find(candidate => candidate.isOpen);
    if (picker) positionDatePicker(picker);
}
window.addEventListener('resize', repositionOpenDatePicker);
document.getElementById('trip-details-body').addEventListener('scroll', repositionOpenDatePicker);

function setTripDatePickers(departureDate, returnDate) {
    if (!tripDatePickers && !useDesktopDatePickers()) {
        nativeReturnDate.min = departureDate;
        return;
    }
    if (!tripDatePickers) {
        const options = {
            ...datePickerOptions(),
            dateFormat: 'Y-m-d',
            onOpen: (_, __, picker) => revealDatePicker(picker, tripDatePickers),
            onChange: () => { document.getElementById('trip-date-error').hidden = true; }
        };
        const departure = window.flatpickr(detailsForm.elements.namedItem('departureDate'), {
            ...options,
            onChange: (_, date) => {
                if (!date) return;
                const previousReturn = returning.input.value;
                returning.set('minDate', date);
                if (!previousReturn || previousReturn < date) returning.setDate(date);
                document.getElementById('trip-date-error').hidden = true;
            }
        });
        const returning = window.flatpickr(detailsForm.elements.namedItem('returnDate'), options);
        tripDatePickers = [departure, returning];
    }
    const [departure, returning] = tripDatePickers;
    departure.setDate(departureDate);
    returning.set('minDate', departureDate);
    returning.setDate(returnDate);
}

function setStayDatePickers(checkIn, checkOut) {
    if (!stayDatePickers && !useDesktopDatePickers()) return;
    if (!stayDatePickers) {
        const options = {
            ...datePickerOptions(),
            enableTime: true,
            time_24hr: true,
            minuteIncrement: 1,
            dateFormat: 'Y-m-d H:i',
            maxDate: '9999-12-31 23:59',
            onOpen: (_, __, picker) => revealDatePicker(picker, stayDatePickers)
        };
        stayDatePickers = ['checkIn', 'checkOut'].map(name => {
            const input = detailsForm.elements.namedItem(name);
            const defaultDate = input.value.replace('T', ' ');
            return window.flatpickr(input, {...options, defaultDate, defaultHour:name === 'checkIn' ? 15 : 11});
        });
    }
    stayDatePickers[0].setDate(checkIn.replace('T', ' '));
    stayDatePickers[1].setDate(checkOut.replace('T', ' '));
}

detailsDialog.addEventListener('close', () => {
    tripDatePickers?.forEach(picker => picker.close());
    stayDatePickers?.forEach(picker => picker.close());
});
const reminderCard = document.getElementById('trip-reminders');
const reminderLine = document.getElementById('reminder-line');
const reminderToggle = document.getElementById('toggle-reminder');
const reminderText = document.getElementById('reminder-text');
let reminderContent = reminderText.textContent;
let reminderAnimation;

function fitReminder() {
    if (reminderToggle.getAttribute('aria-expanded') === 'true') return;
    fitCollapsedText(reminderLine, reminderText, reminderToggle, Array.from(reminderContent), 44);
}

function stopReminder(schedule, item) {
    return schedule.reminders?.[item.id] ?? item.highlight ?? '';
}

function renderDayReminders() {
    const schedule = getSchedule(currentDay);
    const entries = [];
    for (const id of schedule.ids) {
        const item = items.find(place => place.id === id);
        if (!item) continue;
        const reminder = stopReminder(schedule, item);
        if (reminder.trim()) entries.push(`
            <li class="flex min-w-0 items-start gap-2 rounded-md bg-rose-50 px-2.5 py-1.5 text-[14px] leading-5">
                <i class="fa-solid fa-clock mt-1 shrink-0 text-xs text-rose-600" aria-hidden="true"></i>
                <div class="min-w-0 break-words"><span class="font-semibold text-slate-800">${escapeHtml(item.name)}</span>
                    <span class="text-rose-700">${escapeHtml(reminder)}</span></div>
            </li>`);
    }
    document.getElementById('day-reminders').hidden = entries.length === 0;
    document.getElementById('day-reminders-title').textContent = (dayLabels[currentDay] ?? '') + ' 行程提醒';
    document.getElementById('day-reminders-list').innerHTML = entries.join('');
}

if (typeof ResizeObserver === 'function') new ResizeObserver(fitReminder).observe(reminderLine);
document.fonts?.ready.then(fitReminder);

reminderToggle.addEventListener('click', () => {
    const expanded = reminderToggle.getAttribute('aria-expanded') === 'true';
    const start = reminderCard.getBoundingClientRect().height;
    reminderAnimation?.cancel();
    reminderToggle.setAttribute('aria-expanded', String(!expanded));
    reminderToggle.textContent = expanded ? '顯示更多' : '收合';
    if (expanded) fitReminder();
    else reminderText.textContent = reminderContent;
    reminderCard.removeAttribute('data-resizing');
    const end = reminderCard.getBoundingClientRect().height;
    const complete = () => {
        reminderCard.removeAttribute('data-resizing');
    };
    if (start === end || !reminderCard.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        complete();
        return;
    }
    reminderCard.setAttribute('data-resizing', '');
    const animation = reminderCard.animate([{height: start + 'px'}, {height: end + 'px'}], {
        duration: 240,
        easing: 'ease-out',
        fill: 'both'
    });
    reminderAnimation = animation;
    animation.onfinish = () => {
        animation.cancel();
        reminderAnimation = undefined;
        complete();
    };
});

for (const dialog of [stayDialog, detailsDialog, document.getElementById('place-dialog'), document.getElementById('place-info-dialog')]) {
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

function stayDateTimeValue(value, defaultDateTime) {
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return value;
    const timeOnly = /^(\d{1,2}):(\d{2})$/.exec(value);
    if (timeOnly) return defaultDateTime.slice(0, 10) + 'T' + timeOnly[1].padStart(2, '0') + ':' + timeOnly[2];
    const dateAndTime = /^(?:(\d{4})[/-])?(\d{1,2})[/-](\d{1,2})(?:\s*[（(][^）)]*[）)]\s*|\s+)(\d{1,2}):(\d{2})$/.exec(value);
    if (!dateAndTime) return '';
    const [, year = defaultDateTime.slice(0, 4), month, day, hour, minute] = dateAndTime;
    return year + '-' + month.padStart(2, '0') + '-' + day.padStart(2, '0') + 'T' + hour.padStart(2, '0') + ':' + minute;
}

function displayStayDateTime(value) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return value;
    const date = new Date(value + ':00+08:00');
    if (Number.isNaN(date.getTime())) return value;
    const weekday = new Intl.DateTimeFormat('zh-TW', {weekday: 'narrow', timeZone: 'Asia/Taipei'}).format(date);
    const dateLabel = value.slice(5, 10).replace('-', '/');
    const yearLabel = value.startsWith('2026-') ? '' : value.slice(0, 4) + '/';
    return yearLabel + dateLabel + '（' + weekday + '）' + value.slice(11);
}

function getStays() {
    if (Array.isArray(tripData.stays)) return tripData.stays;
    if (tripData.stay) return [tripData.stay];
    return showTripExamples && usesOriginalTripDefaults() ? [defaultStay] : [];
}

function saveStays(stays) {
    tripData.stays = stays;
    delete tripData.stay;
    detailsDialog.close();
    saveCloudData();
    renderAll();
}

function openTripDetails(section, stayIndex) {
    if (!syncReady || syncConflict || !canEdit || detailsDialog.open) return;
    editingDetails = section;
    editingStayIndex = stayIndex;
    const isReminder = section === 'reminder';
    const labels = {title: '旅程編輯', reminder: '編輯重要提醒', stay: stayIndex === undefined ? '新增住宿' : '編輯住宿資訊'};
    document.getElementById('trip-details-title').textContent = labels[section];
    for (const name of Object.keys(labels)) {
        const fields = document.getElementById(name + '-fields');
        fields.hidden = fields.disabled = name !== section;
    }
    const stayDefaults = showTripExamples && usesOriginalTripDefaults() ? defaultStay : emptyStay;
    const stay = section === 'stay' ? getStays()[stayIndex] ?? emptyStay : emptyStay;
    const {departureDate, returnDate} = getTripDateRange();
    document.getElementById('delete-stay').hidden = section !== 'stay' || stayIndex === undefined;
    document.getElementById('trip-date-error').hidden = true;
    document.getElementById('stay-error').hidden = true;
    const values = section === 'title' ? {tripTitle: tripData.title || defaultTripTitle, ...getTripDateRange()}
        : isReminder ? {reminder: tripData.reminder ?? (showTripExamples && usesOriginalTripDefaults() ? defaultReminder : '')} : {
        stayName: stay.name ?? '',
        address: stay.address,
        stayMapUrl: stay.mapUrl ?? '',
        checkIn: stayDateTimeValue(stay.checkIn, stayDefaults.checkIn || departureDate + 'T15:00'),
        checkOut: stayDateTimeValue(stay.checkOut, stayDefaults.checkOut || returnDate + 'T11:00')
    };
    for (const [key, value] of Object.entries(values)) detailsForm.elements.namedItem(key).value = value;
    if (section === 'title') setTripDatePickers(values.departureDate, values.returnDate);
    if (section === 'stay') setStayDatePickers(values.checkIn, values.checkOut);
    detailsDialog.showModal();
}

document.getElementById('edit-trip-title').addEventListener('click', () => openTripDetails('title'));
document.getElementById('add-trip-day').addEventListener('click', () => {
    if (!syncReady || syncConflict || !canEdit) return;
    const {departureDate, returnDate} = getTripDateRange();
    if (returnDate === '9999-12-31') return;
    const nextDate = new Date(Date.parse(returnDate + 'T00:00:00Z') + dayMs).toISOString().slice(0, 10);
    const nextDay = 'day' + (Object.keys(dayLabels).length + 1);
    reassignSchedulesByDate(departureDate, nextDate);
    tripData.dateRange = {departureDate, returnDate: nextDate};
    delete tripData.dates;
    currentDay = nextDay;
    saveCloudData();
    renderAll();
    const tabs = document.getElementById('trip-day-tabs');
    tabs.scrollLeft = tabs.scrollWidth;
});
document.getElementById('edit-reminder').addEventListener('click', () => openTripDetails('reminder'));
document.getElementById('add-stay').addEventListener('click', () => openTripDetails('stay'));
stayList.addEventListener('click', event => {
    const button = event.target.closest('[data-edit-stay]');
    if (button) openTripDetails('stay', Number(button.dataset.editStay));
});
document.getElementById('delete-stay').addEventListener('click', () => {
    if (!detailsDialog.open || editingDetails !== 'stay' || !syncReady || syncConflict || !canEdit) return;
    const stays = getStays();
    const stay = stays[editingStayIndex];
    if (stay && confirm(`確定刪除「${stay.name || stay.address || '這筆住宿'}」？`)) {
        saveStays(stays.filter((_, index) => index !== editingStayIndex));
    }
});
document.getElementById('cancel-trip-details').addEventListener('click', () => detailsDialog.close());
detailsForm.addEventListener('submit', event => {
    event.preventDefault();
    if (!detailsDialog.open || !syncReady || syncConflict || !canEdit) return;
    const value = key => detailsForm.elements.namedItem(key).value.trim();
    if (editingDetails === 'title') {
        const title = value('tripTitle');
        if (!title) return;
        const departureDate = value('departureDate');
        const returnDate = value('returnDate');
        if (!departureDate || !returnDate || returnDate < departureDate) {
            const error = document.getElementById('trip-date-error');
            error.textContent = '回程日須為出發日當天或之後。';
            error.hidden = false;
            return;
        }
        reassignSchedulesByDate(departureDate, returnDate);
        tripData.dateRange = {departureDate, returnDate};
        delete tripData.dates;
        tripData.title = title;
    } else if (editingDetails === 'reminder') {
        tripData.reminder = value('reminder');
    } else {
        const address = value('address');
        const checkIn = value('checkIn').replace(' ', 'T');
        const checkOut = value('checkOut').replace(' ', 'T');
        const mapUrl = value('stayMapUrl');
        const message = !address && !mapUrl ? '請填寫住宿地址或 Google 地圖網址。'
            : checkIn && checkOut && checkOut <= checkIn ? '退房時間須晚於入住時間。' : '';
        if (message) {
            const error = document.getElementById('stay-error');
            error.textContent = message;
            error.hidden = false;
            return;
        }
        if (!checkIn || !checkOut) return;
        const stays = getStays().slice();
        stays[editingStayIndex ?? stays.length] = {name: value('stayName'), address, checkIn, checkOut, mapUrl};
        saveStays(stays);
        return;
    }
    detailsDialog.close();
    saveCloudData();
    renderAll();
});

function getTripDateRange() {
    if (tripData.dateRange) return tripData.dateRange;
    if (tripData.dates) return {departureDate: tripData.dates.day1, returnDate: tripData.dates.day3};
    return defaultDateRange;
}

function reassignSchedulesByDate(departureDate, returnDate) {
    const previous = getTripDateRange();
    if (departureDate === previous.departureDate && returnDate === previous.returnDate) return;
    const previousStart = Date.parse(previous.departureDate + 'T00:00:00Z');
    const newStart = Date.parse(departureDate + 'T00:00:00Z');
    const schedules = new Map();
    for (const key of savedScheduleDays()) {
        const schedule = getSchedule(key);
        if (schedule.ids.length || Object.keys(schedule.notes).length) {
            const date = key.startsWith('date-') ? key.slice(5)
                : new Date(previousStart + (Number(key.slice(3)) - 1) * dayMs).toISOString().slice(0, 10);
            schedules.set(date, schedule);
        }
        delete tripData[key];
    }
    for (const day of ['day1', 'day2', 'day3']) tripData[day] = getSchedule(day);
    for (const [date, schedule] of schedules) {
        const key = date >= departureDate && date <= returnDate
            ? 'day' + (1 + (Date.parse(date + 'T00:00:00Z') - newStart) / dayMs)
            : 'date-' + date;
        tripData[key] = schedule;
    }
    const selectedDate = previousStart + (Number(currentDay.slice(3)) - 1) * dayMs;
    const newDay = 'day' + (1 + (selectedDate - newStart) / dayMs);
    currentDay = selectedDate >= newStart && selectedDate <= Date.parse(returnDate + 'T00:00:00Z') ? newDay : 'day1';
}

function updateDayTabsShadow(tabs) {
    const hiddenDays = tabs.scrollWidth - tabs.clientWidth - tabs.scrollLeft > 1;
    tabs.classList.toggle('has-more-days', hiddenDays);
}

function sizeDayTabs(tabs) {
    const availableWidth = tabs.clientWidth;
    if (!availableWidth || !tabs.firstElementChild) return;
    const gap = parseFloat(getComputedStyle(tabs).columnGap);
    const minWidth = parseFloat(getComputedStyle(tabs.firstElementChild).minInlineSize);
    const totalWidth = tabs.children.length * (minWidth + gap) - gap;
    const overflows = totalWidth > availableWidth;
    tabs.classList.toggle('has-overflow', overflows);
    if (overflows) {
        // Leave room for the gap and half of the next day after the last full tab.
        const fullTabs = Math.max(0, Math.floor((availableWidth - minWidth / 2) / (minWidth + gap)));
        const tabWidth = (availableWidth - fullTabs * gap) / (fullTabs + .5);
        tabs.style.setProperty('--day-tab-width', tabWidth + 'px');
    }
    updateDayTabsShadow(tabs);
}

function renderTripDays() {
    const {departureDate, returnDate} = getTripDateRange();
    const range = departureDate + '/' + returnDate;
    if (range === renderedDateRange) return;
    const end = Date.parse(returnDate + 'T00:00:00Z');
    dayLabels = {};
    const tabs = [];
    const options = [];
    for (let time = Date.parse(departureDate + 'T00:00:00Z'), index = 1; time <= end; time += dayMs, index++) {
        const day = 'day' + index;
        const date = new Date(time);
        const label = date.toISOString().slice(5, 10).replace('-', '/');
        dayLabels[day] = label;
        tabs.push(`<button type="button" id="tab-${day}" onclick="switchDay('${day}')" aria-label="${label} (${tripWeekday.format(date)})，第 ${index} 天" class="ui-control ui-large flex shrink-0 flex-col items-center justify-center whitespace-nowrap px-3 font-bold transition focus-visible:outline-sky-700"><span class="text-s font-semibold">${date.getUTCMonth() + 1}/${date.getUTCDate()}</span><span>第${index}天</span></button>`);
        options.push(`<option value="${day}">${label}</option>`);
    }
    if (!Object.hasOwn(dayLabels, currentDay)) currentDay = 'day1';
    const dayTabs = document.getElementById('trip-day-tabs');
    dayTabs.innerHTML = tabs.join('');
    sizeDayTabs(dayTabs);
    document.getElementById('explore-day').innerHTML = options.join('');
    updateSelectedDay();
    renderedDateRange = range;
}

let renderedStayList;

function renderStays(departureDate) {
    const stays = getStays().map((stay, index) => ({stay, index,
        checkIn: stayDateTimeValue(stay.checkIn, departureDate + 'T15:00')}));
    stays.sort((a, b) => a.checkIn.localeCompare(b.checkIn));
    const editable = syncReady && !syncConflict && canEdit;
    const markup = stays.map(({stay, index}, position) => {
        const address = stay.address === legacyStayAddress || stay.address === defaultStay.address
            ? defaultStayMapAddress : stay.address;
        const mapUrl = /^https?:\/\//i.test(stay.mapUrl || '') ? stay.mapUrl
            : address && 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(address);
        const name = stay.name || `住宿 ${position + 1}`;
        return `<li class="rounded-[8px] border border-slate-200 p-3">
            <div class="flex items-center justify-between gap-2">
                <h3 class="min-w-0 break-words text-sm font-semibold text-slate-800">${escapeHtml(name)}</h3>
                ${editable ? `<button type="button" data-edit-stay="${index}" aria-label="編輯${escapeHtml(name)}" class="ui-control ui-small dialog-button ui-action-edit shrink-0">編輯</button>` : ''}
            </div>
            <div class="mt-2 flex items-center gap-3">
                <p class="min-w-0 flex-1 break-words text-sm text-slate-600">${escapeHtml(stay.address || (mapUrl ? '已設定地圖網址' : '尚未設定'))}</p>
                ${mapUrl ? `<a href="${escapeHtml(mapUrl)}" target="_blank" rel="noopener noreferrer" aria-label="開啟${escapeHtml(name)}地圖" class="ui-control ui-large inline-flex shrink-0 items-center gap-1.5 border border-orange-200 bg-orange-50 px-3 font-medium text-orange-800 hover:border-orange-300 hover:bg-orange-100"><i class="fa-solid fa-diamond-turn-right" aria-hidden="true"></i> 地圖</a>` : ''}
            </div>
            <dl class="mt-2 grid gap-2 text-sm">
                <div class="rounded-[8px] border border-[#8fc7e5] bg-sky-100 p-3"><dt class="mb-1 text-xs font-semibold text-sky-800">入住</dt><dd class="break-words font-bold text-sky-950">${escapeHtml(displayStayDateTime(stay.checkIn) || '—')}</dd></div>
                <div class="rounded-[8px] border border-[#efbc8e] bg-[#ffeedc] p-3"><dt class="mb-1 text-xs font-semibold text-[#8a4519]">退房</dt><dd class="break-words font-bold text-[#5e2f14]">${escapeHtml(displayStayDateTime(stay.checkOut) || '—')}</dd></div>
            </dl>
        </li>`;
    }).join('');
    if (markup !== renderedStayList) {
        stayList.innerHTML = markup;
        renderedStayList = markup;
    }
    stayList.hidden = stays.length === 0;
    document.getElementById('stay-empty').hidden = stays.length > 0;
}

function renderTripDetails() {
    const title = tripData.title || defaultTripTitle;
    const titleElement = document.getElementById('trip-header-title');
    if (titleElement.textContent !== title) titleElement.textContent = title;
    const {departureDate, returnDate} = getTripDateRange();
    if (localPreview && window.location?.protocol === 'file:') {
        const preview = new URLSearchParams({title,departureDate,returnDate});
        document.getElementById('back-to-trip-list').href = './index.html#' + preview;
    }
    const start = departureDate.replaceAll('-', '/');
    const end = (departureDate.slice(0, 4) === returnDate.slice(0, 4) ? returnDate.slice(5) : returnDate).replaceAll('-', '/');
    const dateElement = document.getElementById('trip-header-dates');
    const dateLabel = departureDate === returnDate ? start : start + ' – ' + end;
    if (dateElement.textContent !== dateLabel) dateElement.textContent = dateLabel;
    renderTripDays();
    const originalDefaults = showTripExamples && usesOriginalTripDefaults();
    const reminder = tripData.reminder ?? (originalDefaults ? defaultReminder : '');
    const nextReminder = reminder || '目前沒有提醒。';
    if (nextReminder !== reminderContent) {
        reminderContent = nextReminder;
        reminderText.textContent = reminderContent;
        reminderToggle.setAttribute('aria-expanded', 'false');
        reminderToggle.textContent = '顯示更多';
        fitReminder();
    }
    renderStays(departureDate);
    document.getElementById('add-trip-day').disabled = !syncReady || syncConflict || !canEdit || returnDate === '9999-12-31';
}

// 初始化 Firebase 與身分驗證

function updateSyncStatus(text, color = 'text-sky-200', icon = 'fa-cloud') {
    itinerarySyncStatus = {text,color,icon};
    refreshItinerarySyncStatus();
}

function refreshItinerarySyncStatus() {
    const status = typeof renderAccountSyncStatus === 'function' && document.getElementById('trip-sync-status');
    if (status) {
        status.hidden = !itinerarySyncStatus;
        if (itinerarySyncStatus) renderAccountSyncStatus(status, itinerarySyncStatus);
    }
    const notice = document.getElementById('itinerary-sync-notice');
    if (notice) {
        const showNotice = !status && ['text-rose-300','text-amber-300'].includes(itinerarySyncStatus?.color);
        notice.textContent = showNotice ? itinerarySyncStatus.text : '';
        notice.hidden = !showNotice;
    }
}
async function requestItinerary(options) {
    if (!githubHosted) {
        const headers = {...options.headers};
        if (shareToken) headers['X-Trip-Share'] = shareToken;
        return fetch(itineraryApi, {...options,headers});
    }
    const response = await fetch(sheetsEndpoint, {
        method:'POST', headers:{'Content-Type':'text/plain;charset=UTF-8'},
        body:JSON.stringify({action:'travel-read',id:tripId})
    });
    if (!response.ok) return response;
    const data = await response.json();
    const status = data.error ? ({forbidden:403,not_found:410,conflict:409,invalid_data:400,locked:423}[data.error] ?? 503) : 200;
    return new Response(JSON.stringify(data), {status});
}

function showShareExpired() {
    itinerarySyncStatus = null;
    refreshItinerarySyncStatus();
    document.getElementById('trip-header-summary').hidden = true;
    document.getElementById('open-stay').hidden = true;
    const message = document.getElementById('share-expired-message');
    message.textContent = '分享網址已失效';
    message.hidden = false;
}

async function fetchCloud() {
    if (useSheets) return requestSheets('read');
    const r = await requestItinerary({cache: 'no-store'});
    if (r.status === 401) {
        window.location.replace('./index.html#login=' + encodeURIComponent(itineraryReturnPath + (window.location.hash || '')));
        throw Error('Sign-in required');
    }
    if (r.status === 404 && !githubHosted) {
        document.getElementById('trip-workspace').classList.add('hidden');
        throw Error(shareToken ? 'Share unavailable' : 'Trip unavailable');
    }
    if (r.status === 410) window.location.replace('./index.html');
    if (!r.ok) throw Error('Cloud unavailable');
    return r.json();
}
async function requestSheets(action, payload = {}) {
    const response = await fetch(sheetsEndpoint, {
        method: 'POST',
        headers: {'Content-Type': 'text/plain;charset=UTF-8'},
        body: JSON.stringify({action, ...payload})
    });
    if (!response.ok) throw Error('storage_unavailable');
    const data = await response.json();
    if (data.error) throw Error(data.error);
    if (!Number.isSafeInteger(data.revision)) throw Error('storage_unavailable');
    return data;
}
function renderInitialTrip(workspace) {
    renderAll();
    workspace.classList.add('data-reveal');
    workspace.removeAttribute('aria-busy');
}

async function loadInitialTrip() {
    const snapshot = document.getElementById('trip-initial-data');
    if (!shareToken && snapshot?.textContent) {
        try {
            const data = JSON.parse(snapshot.textContent);
            if (Number.isSafeInteger(data.revision) && typeof data.canEdit === 'boolean') return data;
        } catch { /* Fall back to fetching the itinerary. */ }
        finally { snapshot.remove(); }
    }
    return fetchCloud();
}

async function initFirebase() {
    const workspace = document.getElementById('trip-workspace');
    workspace.setAttribute('aria-busy', 'true');
    if (localPreview) {
        let draft;
        try { draft = JSON.parse(sessionStorage.getItem('yilan_trip_preview')); } catch { /* Storage can be unavailable for local files. */ }
        try {
            if (draft) tripData = draft;
            else {
                const data = await fetchCloud();
                if (data.tripData) tripData = data.tripData;
            }
        } catch { /* The preview also works with empty schedules. */ }
        syncReady = true;
        updateSyncStatus('本機預覽', 'text-sky-200', 'fa-floppy-disk');
        renderInitialTrip(workspace);
        return;
    }
    if (useBrowserStorage) {
        syncReady = true;
        try {
            loadFromLocalStorage();
            updateSyncStatus('使用此瀏覽器儲存', 'text-sky-200', 'fa-floppy-disk');
        } catch {
            updateSyncStatus('無法讀取瀏覽器中的行程', 'text-rose-300', 'fa-circle-exclamation');
        }
        renderInitialTrip(workspace);
        return;
    }
    try {
        const data = await loadInitialTrip();
        canEdit = !useSheets && !githubHosted && data.canEdit;
        managedTrip = !!data.managed;
        supportsPlaceHours = data.supportsPlaceHours === true;
        cloudRevision = data.revision;
        if (data.tripData) tripData = data.tripData;
        else if (canEdit && !useSheets && !githubHosted) {
            loadFromLocalStorage();
            pendingSave = savedScheduleDays().some(day => getSchedule(day).ids.length) || !!tripData.dateRange || !!tripData.dates || !!tripData.customItems?.length || !!tripData.deletedItemIds?.length || !!tripData.stay || !!tripData.stays;
        }
        syncReady = true;
        renderInitialTrip(workspace);
        if (tripId && canEdit && window.location.hash === '#new-trip') {
            history.replaceState(history.state, '', window.location.pathname + window.location.search);
            openTripDetails('title');
            detailsForm.elements.namedItem('tripTitle').select();
        }
        if (pendingSave) await saveCloudData();
        else updateSyncStatus('已同步', 'text-emerald-300');
    } catch (error) {
        workspace.removeAttribute('aria-busy');
        if (error.message === 'Share unavailable') showShareExpired();
        else {
            const message = error.message === 'Trip unavailable' ? '這個行程目前無法查看' : '連線失敗，請重新整理';
            updateSyncStatus(message, 'text-rose-300');
        }
        renderAll();
    }
}
async function saveCloudData() {
    if (!canEdit) return;
    if (!managedTrip) saveToLocalStorage();
    pendingSave = true;
    if (saving || syncConflict || !syncReady) return;
    saving = true;
    try {
        while (pendingSave) {
            pendingSave = false;
            updateSyncStatus('\u5132\u5b58\u4e2d\u2026');
            let dataToSave = tripData;
            if (!supportsPlaceHours && tripData.customItems?.some(place => place.hours)) {
                const customItems = tripData.customItems.map(place => place.hours
                    ? {...place, desc:placeDescription(place) + placeHoursDescriptionSeparator + place.hours} : place);
                dataToSave = {...tripData, customItems};
            }
            const payload = {tripData:dataToSave, revision:cloudRevision};
            const r = await requestItinerary({method: 'PUT', headers: {'Content-Type':'application/json'}, body: JSON.stringify(payload)});
            if (r.status === 409) throw Error('conflict');
            if ([401,403,404].includes(r.status)) {
                canEdit = false;
                pendingSave = false;
                updateSyncStatus('編輯權限已失效，這次更改尚未儲存。', 'text-rose-300', 'fa-circle-exclamation');
                renderAll();
                return;
            }
            if (!r.ok) throw Error('Save failed');
            cloudRevision = (await r.json()).revision;
        }
        updateSyncStatus('已同步', 'text-emerald-300');
    } catch (error) {
        syncConflict = error.message === 'conflict';
        pendingSave = true;
        updateSyncStatus(syncConflict ? '\u7248\u672c\u885d\u7a81\uff0c\u8acb\u91cd\u65b0\u6574\u7406' : '\u5c1a\u672a\u540c\u6b65\uff0c\u9023\u7dda\u5f8c\u81ea\u52d5\u91cd\u8a66', 'text-rose-300');
    } finally { saving = false; }
}
setInterval(async () => {
    if (localPreview || useBrowserStorage || !syncReady || saving || syncConflict) return;
    if (pendingSave) { saveCloudData(); return; }
    if (isEditing || detailsDialog.open || document.hidden || document.getElementById('place-dialog').open) return;
    try {
        const data = await fetchCloud();
        if (pendingSave || saving || isEditing || detailsDialog.open || document.getElementById('place-dialog').open) return;
        const canEditTrip = !useSheets && !githubHosted && data.canEdit;
        supportsPlaceHours = data.supportsPlaceHours === true;
        if (data.revision !== cloudRevision || canEditTrip !== canEdit) {
            cloudRevision = data.revision;
            canEdit = canEditTrip;
            if (data.tripData) tripData = data.tripData;
            renderAll();
        }
        updateSyncStatus('已同步', 'text-emerald-300');
    } catch (error) {
        if (error.message === 'Share unavailable' || error.message === 'Trip unavailable') {
            syncReady = canEdit = false;
            renderAll();
            if (error.message === 'Share unavailable') showShareExpired();
            else updateSyncStatus('這個行程目前無法查看', 'text-rose-300', 'fa-circle-exclamation');
            return;
        }
        updateSyncStatus('連線中斷，正在重試', 'text-amber-300');
    }
}, 5000);
window.addEventListener('beforeunload', event => {
    if (pendingSave || saving) { event.preventDefault(); event.returnValue = ''; }
});

function saveToLocalStorage() {
    try {
        localStorage.setItem('yilan_places', JSON.stringify({customItems:tripData.customItems || [], deletedItemIds:tripData.deletedItemIds || []}));
        const schedules = Object.fromEntries(savedScheduleDays().map(day => [day, tripData[day]]));
        localStorage.setItem('yilan_schedules', JSON.stringify(schedules));
        localStorage.setItem('yilan_trip_details', JSON.stringify({title: tripData.title, dateRange: tripData.dateRange, dates: tripData.dates, reminder: tripData.reminder, stay: tripData.stay, stays: tripData.stays}));
        return true;
    } catch { return false; }
}

function loadFromLocalStorage() {
    const places = JSON.parse(localStorage.getItem('yilan_places') || '{}');
    tripData.customItems = places.customItems || [];
    tripData.deletedItemIds = places.deletedItemIds || [];
    const d1 = localStorage.getItem('yilan_schedule_day1');
    const d2 = localStorage.getItem('yilan_schedule_day2');
    const d3 = localStorage.getItem('yilan_schedule_day3');
    const schedules = localStorage.getItem('yilan_schedules');
    if (schedules) {
        for (const [day, schedule] of Object.entries(JSON.parse(schedules))) {
            if (isScheduleKey(day)) tripData[day] = schedule;
        }
    } else {
        if (d1) tripData.day1 = JSON.parse(d1);
        if (d2) tripData.day2 = JSON.parse(d2);
        if (d3) tripData.day3 = JSON.parse(d3);
    }
    const details = JSON.parse(localStorage.getItem('yilan_trip_details') || '{}');
    tripData.title = details.title;
    tripData.dates = details.dates;
    tripData.dateRange = details.dateRange;
    tripData.reminder = details.reminder;
    tripData.stay = details.stay;
    tripData.stays = details.stays;
}


function renderAll(animateEditMode = false) {
    renderTripDetails();
    rebuildItems();
    if (!canEdit) {
        isEditing = false;
        document.getElementById('add-feedback').hidden = true;
        if (detailsDialog.open) detailsDialog.close();
        const placeDialog = document.getElementById('place-dialog');
        if (placeDialog.open) placeDialog.close();
    }
    for (const id of ['edit-trip-title', 'edit-reminder', 'add-stay', 'edit-itinerary', 'add-place', 'add-trip-day']) {
        const button = document.getElementById(id);
        button.hidden = !canEdit;
        if (id !== 'add-trip-day') button.disabled = !syncReady || syncConflict || !canEdit;
    }
    const editButton = document.getElementById('edit-itinerary');
    editButton.setAttribute('aria-pressed', String(isEditing));
    const editLabel = isEditing ? '完成調整' : '調整行程';
    const editIcon = isEditing ? 'fa-check' : 'fa-sliders';
    editButton.setAttribute('aria-label', editLabel);
    editButton.title = editLabel;
    editButton.innerHTML = '<i class="fa-solid ' + editIcon + '" aria-hidden="true"></i>';
    const resetButton = document.getElementById('reset-schedules');
    resetButton.disabled = !isEditing;
    resetButton.hidden = !isEditing;
    resetButton.classList.toggle('hidden', !isEditing);
    renderItinerary(animateEditMode);
    applyFilterAndSearch();
    const totalCount = items.length;
    const countEl = document.getElementById('total-count');
    if (countEl) countEl.innerText = totalCount;
}

// 搜尋與篩選整合處理
function searchItems() {
    applyFilterAndSearch();
}

function applyFilterAndSearch() {
    const searchInput = document.getElementById('search-input');
    const keyword = searchInput ? searchInput.value.trim().toLowerCase() : '';

    let filtered = items.filter(item => {
        const matchesType = (currentFilter === 'all') || (item.type === currentFilter);
        const matchesKeyword = !keyword || 
            item.name.toLowerCase().includes(keyword) || 
            item.location.toLowerCase().includes(keyword) || 
            item.tag.toLowerCase().includes(keyword) || 
            item.desc.toLowerCase().includes(keyword);
        return matchesType && matchesKeyword;
    });

    renderItems(filtered);
}

// 切換日期分頁
function switchDay(day) {
    if (!Object.hasOwn(dayLabels, day)) return;
    currentDay = day;
    updateSelectedDay();
    renderItinerary();
    applyFilterAndSearch();
}

function updateSelectedDay() {
    document.getElementById('explore-day').value = currentDay;
    for (const day of Object.keys(dayLabels)) {
        const button = document.getElementById('tab-' + day);
        const selected = day === currentDay;
        button.setAttribute('aria-pressed', String(selected));
        button.classList.toggle('bg-[#0284c7]', selected);
        button.classList.toggle('text-white', selected);
        button.classList.toggle('text-slate-500', !selected);
        button.classList.toggle('hover:bg-slate-200', !selected);
    }
}

function switchTripView(event, view) {
    event.preventDefault();
    if (currentView === view) return;
    viewOffsets[currentView] = window.scrollY;
    currentView = view;
    document.getElementById('trip-workspace').dataset.view = view;
    document.getElementById('nav-itinerary').setAttribute('aria-current', String(view === 'itinerary'));
    document.getElementById('nav-places').setAttribute('aria-current', String(view === 'places'));
    window.scrollTo(0, viewOffsets[view]);
}

function toggleItineraryEdit() {
    if (!syncReady || syncConflict || !canEdit) return;
    isEditing = !isEditing;
    renderAll(true);
}


function getSchedule(day) {
    const val = tripData[day];
    if (Array.isArray(val)) {
        return { ids: val, notes: {} };
    }
    return val || { ids: [], notes: {} };
}

function isScheduleKey(key) {
    return /^(?:day[1-9][0-9]*|date-\d{4}-\d{2}-\d{2})$/.test(key);
}

function savedScheduleDays() {
    return Object.keys(tripData).filter(isScheduleKey);
}

function updateSchedule(day, newIds, newNotes, reminders = getSchedule(day).reminders) {
    if (!syncReady || syncConflict || !canEdit) return;
    tripData[day] = { ids: newIds, notes: newNotes, reminders };
    saveCloudData();
    renderAll();
}

// 將項目加入指定日期
function addToSchedule(itemId, day) {
    if (!syncReady || syncConflict || !canEdit || !Object.hasOwn(dayLabels, day)) return;
    let dayObj = getSchedule(day);
    let ids = [...dayObj.ids];
    let notes = { ...dayObj.notes };
    if (!ids.includes(itemId)) {
        ids.push(itemId);
        updateSchedule(day, ids, notes);
        undoAddition = {itemId, day};
        document.getElementById('add-feedback-text').textContent = '已加入 ' + dayLabels[day];
        document.getElementById('add-feedback').hidden = false;
        clearTimeout(undoTimer);
        undoTimer = setTimeout(() => {
            undoAddition = null;
            document.getElementById('add-feedback').hidden = true;
        }, 6000);
    }
}

document.getElementById('undo-add').addEventListener('click', () => {
    if (undoAddition) removeFromSchedule(undoAddition.itemId, undoAddition.day);
    undoAddition = null;
    document.getElementById('add-feedback').hidden = true;
});

// 從行程中移除
function removeFromSchedule(itemId, day) {
    if (!syncReady || syncConflict || !canEdit) return;
    let dayObj = getSchedule(day);
    let ids = dayObj.ids.filter(id => id !== itemId);
    let notes = { ...dayObj.notes };
    delete notes[itemId];
    const reminders = {...dayObj.reminders};
    delete reminders[itemId];
    updateSchedule(day, ids, notes, reminders);
}

// 更新項目備註
function noteArrival(note) {
    const time = note.match(/^([01]?\d|2[0-3])[:：]([0-5]\d)(?!\d)/);
    return time ? time[1].padStart(2, '0') + ':' + time[2] : '';
}

function updateItemNote(itemId, day, noteText, input, reminderText) {
    if (!syncReady || syncConflict || !canEdit || !getSchedule(day).ids.includes(itemId)) return;
    let dayObj = getSchedule(day);
    let ids = [...dayObj.ids];
    let notes = { ...dayObj.notes, [itemId]: noteText };
    const reminders = {...dayObj.reminders};
    if (reminderText !== undefined) reminders[itemId] = reminderText;
    tripData[day] = { ids, notes, reminders };
    const card = input?.closest('article');
    if (card) {
        const preview = card.querySelector('[data-note-preview]');
        preview.textContent = noteText;
        preview.hidden = !noteText;
        const badge = card.querySelector('[data-stop-time]');
        badge.textContent = noteArrival(noteText);
        badge.hidden = !badge.textContent;
        if (reminderText !== undefined) {
            const reminder = card.querySelector('[data-stop-reminder-preview]');
            reminder.querySelector('span').textContent = reminderText;
            reminder.hidden = !reminderText;
        }
    }
    if (reminderText !== undefined && day === currentDay) renderDayReminders();
    saveCloudData();
}

// 行程上下移動排序
function moveItem(index, direction, day) {
    if (!syncReady || syncConflict || !canEdit) return;
    const dayObj = getSchedule(day);
    const ids = [...dayObj.ids];
    const targetIndex = index + direction;
    if (index < 0 || index >= ids.length || targetIndex < 0 || targetIndex >= ids.length || index === targetIndex) return;
    const [id] = ids.splice(index, 1);
    ids.splice(targetIndex, 0, id);
    updateSchedule(day, ids, dayObj.notes);
}

function moveToDay(id, from, to, updatedNote, updatedReminder) {
    if (!syncReady || syncConflict || !canEdit || !Object.hasOwn(dayLabels, to) || from === to) return;
    const source = getSchedule(from);
    const destination = getSchedule(to);
    if (!source.ids.includes(id) || destination.ids.includes(id)) return;
    const notes = {...source.notes};
    const note = updatedNote ?? notes[id];
    delete notes[id];
    const reminders = {...source.reminders};
    const reminder = updatedReminder ?? reminders[id];
    delete reminders[id];
    tripData[from] = {ids: source.ids.filter(value => value !== id), notes, reminders};
    const nextNotes = {...destination.notes};
    if (note !== undefined) nextNotes[id] = note;
    const nextReminders = {...destination.reminders};
    if (reminder !== undefined) nextReminders[id] = reminder;
    updateSchedule(to, [...destination.ids, id], nextNotes, nextReminders);
}

// 重置所有行程
function resetAllSchedules() {
    if (!isEditing || !syncReady || syncConflict || !canEdit) return;
    for (const day of savedScheduleDays()) tripData[day] = { ids: [], notes: {} };
    saveCloudData();
    renderAll();
}

const itinerarySizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(updateItineraryMinHeight) : null;

function updateItineraryMinHeight() {
    const workspace = document.getElementById('trip-workspace');
    const list = document.getElementById('itinerary-list');
    const cards = Array.from(list.children).filter(card => card.tagName === 'ARTICLE').slice(0, 4);
    if (!list.getBoundingClientRect().width) return;

    const heights = cards.map(card => card.getBoundingClientRect().height);
    const referenceHeight = heights.length ? heights.reduce((sum, height) => sum + height, 0) / heights.length : 84;
    const gap = cards.length > 1
        ? cards[1].getBoundingClientRect().top - cards[0].getBoundingClientRect().bottom
        : 10;
    const minimumListHeight = [1, 1, 1, 0.5].reduce((total, weight, index) =>
        total + weight * (heights[index] ?? referenceHeight), 3 * gap);
    const itinerary = document.getElementById('trip-itinerary');
    const bottomPadding = parseFloat(getComputedStyle(itinerary).paddingBottom) +
        parseFloat(getComputedStyle(workspace).paddingBottom) + 1;
    const aboveList = list.getBoundingClientRect().top - workspace.getBoundingClientRect().top;
    workspace.style.setProperty('--itinerary-min-height', Math.ceil(aboveList + minimumListHeight + bottomPadding) + 'px');
}

function observeItinerarySize(list) {
    if (!itinerarySizeObserver) return;
    itinerarySizeObserver.disconnect();
    for (const id of ['trip-reminders', 'itinerary-toolbar']) {
        itinerarySizeObserver.observe(document.getElementById(id));
    }
    for (const card of Array.from(list.children).slice(0, 4)) itinerarySizeObserver.observe(card);
    updateItineraryMinHeight();
}

function bindStopReorder(handle, card, list, index, day) {
    let drag;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const updateDrag = (keepDragging = true) => {
        if (!drag?.lifted) return;
        if (!card.isConnected) {
            finish({pointerId: drag.id}, false);
            return;
        }
        const bounds = drag.scroller === list ? list.getBoundingClientRect() : {top: 64, bottom: window.innerHeight - 80};
        const edge = 44;
        const top = Math.max(64, bounds.top);
        const bottom = Math.min(window.innerHeight - 20, bounds.bottom);
        const delta = drag.y < top + edge ? -8 : drag.y > bottom - edge ? 8 : 0;
        if (keepDragging && delta) drag.scroller.scrollTop += delta;
        const offset = drag.y - drag.startY;
        drag.lifted.style.transform = 'translateY(' + offset + 'px) scale(' + (reducedMotion ? 1 : 1.025) + ')';
        const scrollChange = drag.scroller.scrollTop - drag.initialScroll;
        const center = drag.rect.top + drag.rect.height / 2 + offset + scrollChange;
        let destination = index;
        for (const stop of drag.stops) {
            if (stop.index < index && center < stop.center) destination = Math.min(destination, stop.index);
            if (stop.index > index && center > stop.center) destination = Math.max(destination, stop.index);
        }
        if (destination !== drag.destination) {
            drag.destination = destination;
            for (const stop of drag.stops) {
                const shift = index < stop.index && stop.index <= destination ? -drag.slotHeight
                    : destination <= stop.index && stop.index < index ? drag.slotHeight : 0;
                stop.element.style.setProperty('--reorder-shift', shift + 'px');
            }
        }
        if (keepDragging) drag.frame = requestAnimationFrame(() => updateDrag());
    };
    const finish = (event, save) => {
        if (!drag || drag.id !== event.pointerId) return;
        if (save && drag.lifted && card.isConnected) {
            drag.y = event.clientY;
            updateDrag(false);
        }
        const finished = drag;
        drag = undefined;
        if (!finished.lifted) return;
        cancelAnimationFrame(finished.frame);
        const liftedRect = finished.lifted.getBoundingClientRect();
        finished.lifted.remove();
        for (const stop of finished.stops) stop.element.style.removeProperty('--reorder-shift');
        card.removeAttribute('data-dragging');
        if (!card.isConnected) return;
        const destination = save && syncReady && !syncConflict && canEdit ? finished.destination : index;
        if (destination !== index) moveItem(index, destination - index, day);
        const landed = list.querySelector('[data-stop-index="' + destination + '"]');
        if (landed && !reducedMotion && landed.animate) {
            const top = landed.getBoundingClientRect().top;
            landed.animate([
                {transform: 'translateY(' + (liftedRect.top - top) + 'px) scale(1.025)'},
                {transform: 'translateY(0) scale(1)'}
            ], {duration: 180, easing: 'cubic-bezier(.2, .8, .25, 1)'});
        }
    };
    handle.addEventListener('pointerdown', event => {
        if (!event.isPrimary || event.button !== 0 || drag) return;
        drag = {id: event.pointerId, startY: event.clientY, y: event.clientY};
        handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener('pointermove', event => {
        if (!drag || drag.id !== event.pointerId) return;
        drag.y = event.clientY;
        if (drag.lifted || Math.abs(drag.y - drag.startY) < 5) return;
        drag.rect = card.getBoundingClientRect();
        drag.destination = index;
        drag.scroller = getComputedStyle(list).overflowY === 'auto' && list.scrollHeight > list.clientHeight
            ? list : document.scrollingElement;
        drag.initialScroll = drag.scroller.scrollTop;
        const margin = parseFloat(getComputedStyle(card).marginTop) || 10;
        drag.slotHeight = drag.rect.height + margin;
        drag.stops = Array.from(list.querySelectorAll('[data-stop-index]'), element => {
            const rect = element.getBoundingClientRect();
            return {element, index: Number(element.dataset.stopIndex), center: rect.top + rect.height / 2};
        });
        const lifted = card.cloneNode(true);
        lifted.removeAttribute('data-stop-index');
        lifted.setAttribute('aria-hidden', 'true');
        lifted.inert = true;
        lifted.classList.add('reorder-lifted');
        lifted.classList.remove('relative');
        Object.assign(lifted.style, {left: drag.rect.left + 'px', top: drag.rect.top + 'px', width: drag.rect.width + 'px'});
        document.body.appendChild(lifted);
        drag.lifted = lifted;
        card.setAttribute('data-dragging', '');
        updateDrag();
    });
    handle.addEventListener('pointerup', event => finish(event, true));
    handle.addEventListener('pointercancel', event => finish(event, false));
    handle.addEventListener('lostpointercapture', event => finish(event, false));
    handle.addEventListener('keydown', event => {
        const direction = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
        if (!direction) return;
        event.preventDefault();
        moveItem(index, direction, day);
        list.querySelector('[data-stop-index="' + (index + direction) + '"] [data-reorder]')?.focus();
    });
}

// 渲染左側行程表
const openStopEditors = '#itinerary-list .stop-editor[open]';
let stopNoteLeaveWarningActive = false;

function hasUnsavedStopNote(editor) {
    const note = editor.querySelector('[data-stop-note]');
    const reminder = editor.querySelector('[data-stop-reminder]');
    const destination = editor.querySelector('[data-stop-day]');
    return note.value !== note.defaultValue || reminder.value !== reminder.defaultValue || Boolean(destination?.value);
}

function warnBeforeLeavingStopNote(event) {
    event.preventDefault();
    event.returnValue = '';
}

function refreshStopNoteLeaveWarning() {
    const hasEdits = Array.from(document.querySelectorAll(openStopEditors)).some(hasUnsavedStopNote);
    if (hasEdits === stopNoteLeaveWarningActive) return;
    stopNoteLeaveWarningActive = hasEdits;
    if (hasEdits) window.addEventListener('beforeunload', warnBeforeLeavingStopNote);
    else window.removeEventListener('beforeunload', warnBeforeLeavingStopNote);
}

function handleOutsideStopEditor(event) {
    for (const editor of document.querySelectorAll(openStopEditors)) {
        if (editor.contains(event.target)) continue;
        if (!hasUnsavedStopNote(editor)) {
            editor.open = false;
        } else if (event.type === 'click') {
            editor.querySelector('[data-stop-note-warning]').hidden = false;
            event.preventDefault();
            event.stopPropagation();
            return;
        }
    }
}

window.addEventListener('click', handleOutsideStopEditor, true);
window.addEventListener('focusin', handleOutsideStopEditor);

function renderItinerary(animateEditMode = false) {
    renderDayReminders();
    const container = document.getElementById('itinerary-list');
    const dayObj = getSchedule(currentDay);
    const scheduleIds = dayObj.ids;
    const notes = dayObj.notes || {};

    if (!container) return;
    container.innerHTML = '';
    refreshStopNoteLeaveWarning();

    if (scheduleIds.length === 0) {
        container.innerHTML = `
            <div class="bg-slate-50 border border-dashed border-slate-200 rounded-[8px] p-8 text-center text-slate-400">
                <i class="fa-solid fa-calendar-plus text-3xl mb-2 text-slate-300" aria-hidden="true"></i>
                <p class="text-sm">還沒有行程<br>到「景點」加入景點或美食</p>
            </div>
        `;
        observeItinerarySize(container);
        return;
    }

    scheduleIds.forEach((id, index) => {
        const rawItem = items.find(i => i.id === id);
        if (!rawItem) return;
        const item = displayItem(rawItem);
        const isRestaurant = item.type === 'restaurant';
        const currentNote = notes[id] || '';
        const currentReminder = stopReminder(dayObj, rawItem);
        const arrivalTime = noteArrival(currentNote);
        const canChange = syncReady && canEdit && !syncConflict;
        const day = currentDay;
        const destinationDays = Object.keys(dayLabels).filter(other => other !== day && !getSchedule(other).ids.includes(id));

        const card = document.createElement('article');
        card.setAttribute('data-stop-index', String(index));
        if (animateEditMode && canChange) {
            card.setAttribute('data-stop-edit-motion', isEditing ? 'enter' : 'exit');
            card.addEventListener('animationend', event => {
                if (event.animationName === 'stop-edit-indent') card.removeAttribute('data-stop-edit-motion');
            });
        }
        card.className = "trip-content-card relative cursor-pointer bg-white border border-slate-200 rounded-[8px] p-4 shadow-xs";
        if (canChange && isEditing) card.classList.add('min-h-[88px]');
        
        const actionPadding = canChange ? 'pr-10' : '';
        card.innerHTML = `
            <div class="flex items-start gap-2 ${actionPadding}">
                <div data-stop-copy class="min-w-0 ${canChange && isEditing ? 'pl-8' : ''}">
                    ${canChange && isEditing ? '<button type="button" data-reorder class="ui-control ui-small ui-square absolute left-[10px] top-1/2 grid -translate-y-1/2 cursor-grab place-items-center text-slate-500 active:cursor-grabbing" title="按住拖曳或用方向鍵排序" aria-label="調整站點順序"><i class="fa-solid fa-bars" aria-hidden="true"></i></button>' : ''}
                    <div class="grid min-w-0 gap-1.5 break-words">
                        <div class="flex items-center gap-2">
                            <span class="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-0.5 rounded-full ${isRestaurant ? 'bg-orange-50 text-orange-700 border border-orange-200' : 'bg-sky-50 text-sky-800 border border-[#accdde]'}">
                                <i class="fa-solid ${isRestaurant ? 'fa-utensils' : 'fa-camera'}" aria-hidden="true"></i>${isRestaurant ? '美食' : '景點'}
                            </span>
                            ${item.tag ? `<span class="text-xs text-slate-600 font-medium">${item.tag}</span>` : ''}
                        </div>
                        <h4 class="text-[18px] font-bold text-slate-800"><span data-stop-time ${arrivalTime ? '' : 'hidden'} class="mr-2 rounded-md bg-sky-50 px-2 py-0.5 text-sm text-sky-900">${arrivalTime}</span><button type="button" data-place-info aria-haspopup="dialog" class="break-words text-left hover:text-sky-700 hover:underline">${item.name}</button></h4>
                        <p data-stop-reminder-preview ${currentReminder ? '' : 'hidden'} class="text-[14px] text-rose-600 font-bold bg-rose-50 px-2.5 py-1 rounded-md border border-rose-200 w-fit"><i class="fa-solid fa-clock mr-1 text-xs" aria-hidden="true"></i><span>${escapeHtml(currentReminder)}</span></p>
                    </div>
                </div>
                ${canChange && isEditing ? `<button type="button" onclick="removeFromSchedule('${id}', '${day}')" class="ui-control ui-large ui-square ui-action-delete absolute right-3 top-1/2 -translate-y-1/2 grid place-items-center border focus-visible:outline-rose-700" aria-label="從當日行程移除" title="從當日行程移除"><i class="fa-solid fa-trash-can" aria-hidden="true"></i></button>` : ''}
            </div>
            <p data-stop-copy data-note-preview ${currentNote ? '' : 'hidden'} class="mt-1.5 ${actionPadding} ${canChange && isEditing ? 'pl-8' : ''} whitespace-pre-wrap break-words text-sm text-slate-600">${escapeHtml(currentNote)}</p>
            ${canChange && !isEditing ? `<details class="stop-editor text-slate-700">
                <summary class="ui-control ui-large ui-square ui-icon-16 absolute right-3 top-3 grid list-none cursor-pointer place-items-center border-0 bg-transparent text-slate-500 hover:text-slate-700" aria-label="編輯備註" title="編輯備註"><i class="fa-solid fa-ellipsis-vertical" aria-hidden="true"></i></summary>
                <form class="mt-1.5 grid gap-2 text-xs">
                    <textarea data-stop-note rows="3" maxlength="5000" aria-label="備註" placeholder="輸入備註" class="ui-field block w-full min-w-0">${escapeHtml(currentNote)}</textarea>
                    <label class="grid gap-1 text-sm">重要提醒<input data-stop-reminder maxlength="300" placeholder="輸入重要提醒" class="ui-field ui-control ui-large w-full" value="${escapeHtml(currentReminder)}"></label>
                    ${destinationDays.length ? `<select data-stop-day aria-label="移到其他天" class="ui-field ui-control ui-large w-full">
                        <option value="">移到其他天</option>${destinationDays.map(other => `<option value="${other}">${dayLabels[other]}</option>`).join('')}
                    </select>` : ''}
                    <p data-stop-note-warning role="alert" hidden class="text-sm text-amber-800">有未儲存的變更，請先儲存或取消。</p>
                    <div class="flex justify-end gap-2">
                        <button data-cancel-stop-note type="button" class="ui-control ui-large flex-1 max-w-[156px] ui-action-edit border px-3 font-semibold hover:bg-slate-200">取消</button>
                        <button type="submit" class="ui-control ui-large flex-1 max-w-[156px] bg-[#0284c7] px-3 font-semibold text-white hover:bg-[#0369a1]">儲存</button>
                    </div>
                </form>
            </details>` : ''}
        `;
        container.appendChild(card);
        card.addEventListener('click', event => {
            const control = event.target.closest('button, a, select, textarea, summary, .stop-editor');
            if (!control || control.hasAttribute('data-place-info')) openPlaceInfo(id);
        });
        const editor = card.querySelector?.('.stop-editor');
        if (editor) {
            const input = editor.querySelector('[data-stop-note]');
            const reminderInput = editor.querySelector('[data-stop-reminder]');
            const destination = editor.querySelector('[data-stop-day]');
            const summary = editor.querySelector('summary');
            const form = editor.querySelector('form');
            const warning = editor.querySelector('[data-stop-note-warning]');
            const closeEditor = () => {
                editor.open = false;
                refreshStopNoteLeaveWarning();
                summary.focus({preventScroll:true});
            };
            summary.addEventListener('click', event => {
                if (!editor.open || !hasUnsavedStopNote(editor)) return;
                event.preventDefault();
                warning.hidden = false;
            });
            editor.addEventListener('toggle', () => {
                const label = editor.open ? '收合備註' : '編輯備註';
                summary.setAttribute('aria-label', label);
                summary.title = label;
                if (!editor.open) {
                    refreshStopNoteLeaveWarning();
                    return;
                }
                warning.hidden = true;
                input.defaultValue = getSchedule(day).notes[id] ?? '';
                input.value = input.defaultValue;
                reminderInput.defaultValue = stopReminder(getSchedule(day), rawItem);
                reminderInput.value = reminderInput.defaultValue;
                if (destination) destination.value = '';
                input.focus({preventScroll:true});
            });
            for (const eventName of ['input', 'change']) {
                form.addEventListener(eventName, () => {
                    if (!hasUnsavedStopNote(editor)) warning.hidden = true;
                    refreshStopNoteLeaveWarning();
                });
            }
            editor.querySelector('[data-cancel-stop-note]').addEventListener('click', closeEditor);
            form.addEventListener('submit', event => {
                event.preventDefault();
                if (!editor.open || !syncReady || syncConflict || !canEdit) return;
                const reminder = reminderInput.value.trim();
                if (destination?.value) {
                    moveToDay(id, day, destination.value, input.value, reminder);
                    return;
                }
                if (input.value !== input.defaultValue || reminder !== reminderInput.defaultValue) {
                    updateItemNote(id, day, input.value, input, reminder);
                }
                closeEditor();
            });
        }
        const handle = card.querySelector?.('[data-reorder]');
        if (handle) bindStopReorder(handle, card, container, index, day);
    });
    observeItinerarySize(container);
}

// 渲染右側可用景點列表
let placeDescriptionObserver;

function fitCollapsedText(line, preview, toggle, characters, maxHeight) {
    if (!line.clientWidth || preview.hidden) return;
    preview.textContent = characters.join('');
    toggle.hidden = true;
    if (line.offsetHeight <= maxHeight) return;

    toggle.hidden = false;

    let start = 0;
    let end = characters.length;
    while (start < end) {
        const length = Math.ceil((start + end) / 2);
        preview.textContent = characters.slice(0, length).join('').trimEnd();
        if (line.offsetHeight <= maxHeight) start = length;
        else end = length - 1;
    }
    preview.textContent = characters.slice(0, start).join('').trimEnd();
}

function renderItems(dataToRender) {
    placeDescriptionObserver?.disconnect();
    const fitDescriptions = new Map();
    placeDescriptionObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(entries => {
        for (const {target} of entries) fitDescriptions.get(target)?.();
    }) : null;
    const container = document.getElementById('items-container');
    if (!container) return;
    container.innerHTML = '';

    if (dataToRender.length === 0) {
        container.innerHTML = `
            <div class="place-empty-state bg-white rounded-[8px] p-8 text-center text-slate-400 border border-slate-200">
                <i class="fa-solid fa-face-meh text-3xl mb-2 text-slate-300"></i>
                <p class="text-sm">沒有找到符合條件的項目</p>
            </div>
        `;
        return;
    }

    dataToRender.forEach(rawItem => {
        const item = displayItem(rawItem);
        const isRestaurant = item.type === 'restaurant';
        const inCurrentDay = getSchedule(currentDay).ids.includes(item.id);
        const canChange = syncReady && canEdit && !syncConflict;
        const alternateDays = Object.keys(dayLabels).filter(day => day !== currentDay && !getSchedule(day).ids.includes(item.id));
        const descriptionPreview = item.desc.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '').trim();

        const card = document.createElement('div');
        card.className = "trip-content-card bg-white rounded-[8px] p-3 border border-slate-200";
        
        card.innerHTML = `
            <div class="flex items-start justify-between gap-4">
                <div class="grid min-w-0 flex-1 gap-1.5">
                    <div class="flex flex-wrap items-center gap-2">
                        <span class="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-0.5 rounded-full ${isRestaurant ? 'bg-orange-50 text-orange-700 border border-orange-200' : 'bg-sky-50 text-sky-800 border border-[#accdde]'}">
                            <i class="fa-solid ${isRestaurant ? 'fa-utensils' : 'fa-camera'}" aria-hidden="true"></i>${isRestaurant ? '美食' : '景點'}
                        </span>
                        ${item.tag ? `<span class="text-xs text-slate-600 font-medium">${item.tag}</span>` : ''}
                    </div>
                    <h3 class="break-words text-[18px] font-bold text-slate-800">${item.name}</h3>
                    ${item.location ? `<p class="flex min-w-0 items-start gap-1.5 text-sm text-sky-700"><i class="fa-solid fa-location-dot mt-1 shrink-0 text-xs" aria-hidden="true"></i><span class="min-w-0 break-words">${item.location}</span></p>` : ''}
                    ${renderPlaceHours(savedPlaceHours(rawItem), new Date(), rawItem.id)}
                    ${item.desc ? `<div class="grid gap-1.5">
                        ${item.desc ? `<div class="grid gap-1.5 text-sm text-slate-600">
                            <div data-place-description id="place-description-${item.id}" class="break-words leading-relaxed" hidden>${item.desc}</div>
                            <p data-place-description-line class="break-words leading-[20px]"><span data-place-description-preview class="whitespace-pre-line">${descriptionPreview}</span> <button type="button" data-place-description-toggle hidden aria-controls="place-description-${item.id}" aria-expanded="false" class="whitespace-nowrap font-medium text-sky-700 underline">...更多</button></p>
                        </div>` : ''}
                    </div>` : ''}
                </div>

                <div class="flex flex-col items-stretch gap-2 shrink-0">
                    <a href="${item.mapUrl}" target="_blank" class="ui-control ui-large place-map bg-orange-50 hover:bg-orange-100 text-orange-800 px-3 font-medium transition flex items-center gap-1 border border-orange-200 hover:border-orange-300">
                        <i class="fa-solid fa-diamond-turn-right"></i> 地圖
                    </a>
                    ${canChange ? `<button type="button" onclick="openPlaceForm('${item.id}')" class="ui-control ui-large inline-flex items-center justify-center ui-action-edit hover:bg-sky-50 border px-3"><i class="fa-solid fa-pen mr-1" aria-hidden="true"></i>編輯</button>` : ''}
                    
                </div>
            </div>
            ${canChange ? `<div class="mt-3 border-t border-slate-100 pt-3">
                <div class="place-schedule-actions inline-grid max-w-full grid-flow-col auto-cols-fr items-center gap-2">
                    <button type="button" onclick="addToSchedule('${item.id}', '${currentDay}')" ${inCurrentDay ? 'disabled' : ''} class="ui-control ui-small min-w-0 bg-sky-700 px-3 font-medium text-white hover:bg-sky-800 disabled:bg-slate-100 disabled:text-slate-600">
                        ${inCurrentDay ? '✓ 已加入 ' : '＋加入 '}${dayLabels[currentDay]}
                    </button>
                    ${alternateDays.length ? `<select aria-label="加入其他日期" onchange="addToSchedule('${item.id}', this.value)" class="ui-field ui-control ui-small min-w-0 font-medium">
                        <option value="">其他日期</option>
                        ${alternateDays.map(day => `<option value="${day}">加入 ${dayLabels[day]}</option>`).join('')}
                    </select>` : ''}
                </div>
            </div>` : ''}
        `;
        container.appendChild(card);
        const descriptionToggle = card.querySelector?.('[data-place-description-toggle]');
        if (descriptionToggle) {
            const preview = card.querySelector('[data-place-description-preview]');
            const description = card.querySelector('[data-place-description]');
            const line = card.querySelector('[data-place-description-line]');
            const characters = Array.from(preview.textContent);
            const fit = () => fitCollapsedText(line, preview, descriptionToggle, characters, 60);
            if (placeDescriptionObserver) {
                fitDescriptions.set(line, fit);
                placeDescriptionObserver.observe(line);
            } else {
                fit();
            }
            const descriptionArea = line.parentElement;
            let resizeAnimation;
            descriptionToggle.addEventListener('click', () => {
                const shouldAnimate = descriptionArea.animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
                const start = shouldAnimate ? descriptionArea.getBoundingClientRect().height : 0;
                resizeAnimation?.cancel();
                descriptionArea.removeAttribute('data-description-resizing');

                const expanded = description.hidden;
                description.hidden = !expanded;
                preview.hidden = expanded;
                descriptionToggle.setAttribute('aria-expanded', String(expanded));
                descriptionToggle.textContent = expanded ? '收合' : '...更多';
                if (!expanded) fit();

                if (!shouldAnimate) return;
                const end = descriptionArea.getBoundingClientRect().height;
                if (start === end) return;
                descriptionArea.setAttribute('data-description-resizing', '');
                resizeAnimation = descriptionArea.animate([
                    {height: start + 'px'}, {height: end + 'px'}
                ], {duration:180, easing:'ease-out'});
                resizeAnimation.onfinish = () => {
                    descriptionArea.removeAttribute('data-description-resizing');
                    resizeAnimation = undefined;
                };
            });
        }
    });
}

function filterItems(type) {
    currentFilter = type;
    document.querySelectorAll('.filter-btn').forEach(button => {
        button.setAttribute('aria-pressed', String(button.id === `filter-${type}`));
    });
    applyFilterAndSearch();
}

// 綁定全域函式供 HTML onclick 使用
window.toggleItineraryEdit = toggleItineraryEdit;
window.switchDay = switchDay;
window.switchTripView = switchTripView;
window.searchItems = searchItems;
window.filterItems = filterItems;
window.addToSchedule = addToSchedule;
window.removeFromSchedule = removeFromSchedule;
window.updateItemNote = updateItemNote;
window.moveItem = moveItem;
window.moveToDay = moveToDay;
window.resetAllSchedules = resetAllSchedules;

// 頁面載入時初始化 Firebase
document.getElementById('reset-schedules').addEventListener('click', resetAllSchedules);
document.getElementById('edit-itinerary').addEventListener('click', toggleItineraryEdit);
document.getElementById('explore-day').addEventListener('change', event => switchDay(event.currentTarget.value));
document.getElementById('search-input').addEventListener('input', searchItems);
document.getElementById('add-place').addEventListener('click', () => openPlaceForm());
for (const type of ['all', 'attraction', 'restaurant']) {
    document.getElementById('filter-' + type).addEventListener('click', () => filterItems(type));
}
document.getElementById('nav-itinerary').addEventListener('click', event => switchTripView(event, 'itinerary'));
document.getElementById('nav-places').addEventListener('click', event => switchTripView(event, 'places'));
document.getElementById('cancel-place').addEventListener('click', () => document.getElementById('place-dialog').close());
document.getElementById('trip-day-tabs').addEventListener('scroll', event => updateDayTabsShadow(event.currentTarget));

window.addEventListener('DOMContentLoaded', initFirebase, {once:true});
if (!githubHosted && !localPreview && !useSheets && typeof mountItineraryAccount === 'function') {
    const reportAccountError = message => updateSyncStatus(message, 'text-rose-300', 'fa-circle-exclamation');
    void mountItineraryAccount(reportAccountError)
        .then(refreshItinerarySyncStatus)
        .catch(() => reportAccountError('暫時無法載入帳戶。'));
}
window.onload = function() {
    const header = document.querySelector('.page-header');
    const placesPane = document.getElementById('trip-places');
    const placesHeading = placesPane.querySelector('.places-heading');
    const placesMarker = document.getElementById('places-sticky-marker');
    const dateMarker = document.getElementById('trip-date-marker');
    const dateRow = document.getElementById('trip-date-row');
    const dayTabs = document.getElementById('trip-day-tabs');
    let stickyObserver;
    const updateStickyOffsets = () => {
        const height = header.offsetHeight;
        placesPane.style.setProperty('--places-sticky-top', height + 'px');
        dateRow.style.setProperty('--trip-date-sticky-top', height + 'px');
        stickyObserver?.disconnect();
        if (typeof IntersectionObserver !== 'function') return;
        stickyObserver = new IntersectionObserver(entries => {
            for (const entry of entries) {
                const element = entry.target === dateMarker ? dateRow : placesHeading;
                element.classList.toggle('is-stuck', !entry.isIntersecting && entry.boundingClientRect.bottom <= height);
            }
        }, {rootMargin: '-' + height + 'px 0px 0px 0px'});
        stickyObserver.observe(placesMarker);
        stickyObserver.observe(dateMarker);
    };
    updateStickyOffsets();
    if (typeof ResizeObserver === 'function') {
        new ResizeObserver(updateStickyOffsets).observe(header);
        new ResizeObserver(() => sizeDayTabs(dayTabs)).observe(dayTabs);
    }
};
