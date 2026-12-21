const googleHost = /^(?:(?:www|maps)\.)?google\.(?:com(?:\.(?:tw|hk|sg))?|tw|co\.(?:jp|kr|uk))$/;
const taiwanAddress = /(?:[0-9]{3,6}\s*)?(?:臺灣|台灣)?\s*[\p{Script=Han}]{2,3}[縣市]\s*[\p{Script=Han}]{1,3}?[鄉鎮市區].*/u;
const foodCategory = /餐[廳厅館馆飲饮]|菜[館馆]|小吃|麵店|麵館|麵食|飯館|餃子|牛排館|冰品|豆花|茶飲|糕餅|烘焙|早午餐|熟食|燒烤|滷味|零食吧|米果店|咖啡|甜[點点]|冰店|飲料|早餐|便當|火鍋店|烘焙坊|麵包店|拉麵店|壽司店|美食廣場|café|\b(?:restaurants?|cafes?|baker(?:y|ies)|bistros?|coffee shop|food court|snack bar|rice cracker shop|meal takeaway|ice cream shop|dessert shop)\b/i;
const attractionCategory = /景點|博物館|公園|風景區|遊樂園|美術館|紀念館|寺廟|觀景台|自然保護區|tourist attraction|museum|\bpark\b/i;
const genericMapTitle = /^(?:Google Maps|Google\s*地圖)$/i;
const mapTitleSuffix = /\s*[-–|]\s*(?:Google Maps|Google\s*地圖)$/i;
const maxMapUrlLength = 2000;

function validate(value) {
  const url = new URL(value);
  const short = url.hostname === 'maps.app.goo.gl' ||
    url.hostname === 'share.google' ||
    (url.hostname === 'www.google.com' && url.pathname === '/share.google') ||
    (url.hostname === 'goo.gl' && url.pathname.startsWith('/maps/'));
  const maps = googleHost.test(url.hostname) &&
    (/^\/maps(?:\/|$)/.test(url.pathname) || url.hostname.startsWith('maps.') ||
      (url.pathname === '/search' && url.searchParams.has('kgmid')));
  if (url.protocol !== 'https:' || url.port || url.username || url.password || (!short && !maps)) {
    throw new Error('invalid_map_url');
  }
  return {url, short};
}

function decodeEntities(value) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, (entity, code) => {
    const symbols = {amp:'&', quot:'"', apos:"'", lt:'<', gt:'>', nbsp:' '};
    if (!code.startsWith('#')) return symbols[code.toLowerCase()];
    const point = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : entity;
  });
}

function attributes(tag) {
  return Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)]
    .map(([, key, double, single]) => [key.toLowerCase(), double ?? single]));
}

function metadata(html, key) {
  for (const match of html.matchAll(/<meta\s+(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi)) {
    const attrs = attributes(match[0]);
    if ([attrs.property, attrs.name, attrs.itemprop].includes(key)) {
      return decodeEntities(attrs.content ?? '').trim();
    }
  }
  return '';
}

async function readText(body, limit, stopAt = '') {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  try {
    while (text.length < limit && (!stopAt || !text.includes(stopAt))) {
      const {done, value} = await reader.read();
      if (done) return text + decoder.decode();
      text += decoder.decode(value, {stream:true});
    }
    return text.slice(0, limit);
  } finally {
    await reader.cancel();
  }
}

function weeklyHours(rows) {
  if (!Array.isArray(rows)) return '';
  const days = new Map();
  const weekdays = ['一', '二', '三', '四', '五', '六', '日'];
  for (const row of rows) {
    const day = row?.[1];
    if (!Number.isInteger(day) || day < 1 || day > 7 || !Array.isArray(row[3])) continue;
    const periods = row[3].map(period => period?.[0]).filter(text =>
      typeof text === 'string' && text.trim() && text.length <= 80);
    if (periods.length) days.set(day, '週' + weekdays[day - 1] + ' ' + periods.join('、'));
  }
  return weekdays.flatMap((_, index) => days.get(index + 1) ?? []).join('\n');
}

async function placeDetails(html, url, fetchPage, options) {
  try {
    const href = [...html.matchAll(/<link\s+(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi)]
      .map(match => attributes(match[0]).href)
      .find(href => href?.includes('/maps/preview/place?'));
    if (!href) return {};
    const preview = new URL(decodeEntities(href), url);
    if (preview.origin !== url.origin || preview.username || preview.password ||
        preview.pathname !== '/maps/preview/place') return {};
    const response = await fetchPage(preview, options);
    if (!response.body) return {};
    if (!response.ok) {
      await response.body.cancel();
      return {};
    }
    // A binary preview cannot be parsed as JSON. Refresh the place page
    // for a new preload URL rather than downloading the same binary again.
    if (response.headers.get('content-type')?.startsWith('application/octet-stream')) {
      await response.body.cancel();
      return null;
    }
    const text = await readText(response.body, 1500000);
    const place = JSON.parse(text.replace(/^\)\]\}'\s*/, ''))?.[6];
    if (!Array.isArray(place)) return {};
    const location = (Array.isArray(place[2]) ? place[2][0] : place[2]) || place[39];
    const categories = Array.isArray(place[13]) ? place[13].filter(category => typeof category === 'string' && category.trim()) : [];
    return {
      name:typeof place[11] === 'string' ? place[11].trim() : '',
      location:typeof location === 'string' ? location : '',
      type:categories.some(category => foodCategory.test(category)) ? 'restaurant' :
        categories.some(category => attractionCategory.test(category)) ? 'attraction' : '',
      category:categories[0],
      rating:place[4]?.[7],
      hours:weeklyHours(place[203]?.[0])
    };
  } catch {
    return {};
  }
}

export async function previewMap(value, fetchPage = fetch, food = false) {
  let {url, short} = validate(value);
  const wasShort = short;
  const signal = AbortSignal.timeout(8000);
  const options = {redirect:'manual', signal, headers:{'Accept-Language':'zh-TW,zh;q=0.9'}};
  let html = '';
  let resolvedMapUrl;
  for (let redirects = 0; redirects <= 5; redirects++) {
    try {
      const response = await fetchPage(url, options);
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        await response.body?.cancel();
        if (!location || redirects === 5) break;
        ({url, short} = validate(new URL(location, url)));
        continue;
      }
      if (wasShort && !short && response.ok && url.href.length <= maxMapUrlLength) resolvedMapUrl = url.href;
      if (!short && response.ok && response.body && response.headers.get('content-type')?.includes('text/html')) {
        html = await readText(response.body, 128000, '</head>');
      } else {
        await response.body?.cancel();
      }
    } catch {
      // A readable place name or address in the original URL can still be used.
    }
    break;
  }
  if (short) return {};

  const segment = url.pathname.match(/^\/maps\/(?:place|search)\/([^/@]+)/)?.[1] ?? '';
  const labels = [decodeURIComponent(segment.replace(/\+/g, ' ')), url.searchParams.get('query'), url.searchParams.get('q')]
    .filter(label => label && !/^(?:[+-]?\d+(?:\.\d+)?\s*,|\d+°|place_id:|loc:)/i.test(label));
  const [titleName, ...titleDetails] = metadata(html, 'og:title').replace(mapTitleSuffix, '').split(/\s+·\s+/);
  const itemName = metadata(html, 'name').replace(mapTitleSuffix, '');
  const rawTitle = html.match(/<title\b[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() ?? '';
  const pageName = mapTitleSuffix.test(rawTitle) ? decodeEntities(rawTitle.replace(mapTitleSuffix, '')) : '';
  const description = metadata(html, 'og:description') || metadata(html, 'description');
  const descriptionDetails = description.split(/\s+·\s+/);
  let details = await placeDetails(html, url, fetchPage, options);
  for (let attempt = 0; details === null && attempt < 2 && !signal.aborted; attempt++) {
    try {
      const page = await fetchPage(url, options);
      if (!page.ok || !page.body || !page.headers.get('content-type')?.includes('text/html')) {
        await page.body?.cancel();
        break;
      }
      const refreshed = await readText(page.body, 128000, '</head>');
      details = await placeDetails(refreshed, url, fetchPage, options);
    } catch {
      break;
    }
  }
  details ??= {};
  const candidates = [details.name, titleName, itemName, pageName, ...labels]
    .filter(candidate => candidate && !genericMapTitle.test(candidate));
  let name = '';
  let labelAddress = '';
  for (const candidate of candidates) {
    const match = candidate.match(taiwanAddress);
    if (!match) {
      name ||= candidate;
      continue;
    }
    const parts = match[0].match(/^(.+?號(?:之\d+)?(?:\s*\d+樓)?)[\s,，]+(.+)$/u);
    labelAddress ||= parts?.[1] || match[0];
    name ||= candidate.slice(0, match.index).replace(/[\s,，]+$/, '') || parts?.[2]?.trim() || '';
  }
  const address = details.location || [...titleDetails, ...descriptionDetails].find(part => taiwanAddress.test(part))?.match(taiwanAddress)?.[0] ||
    labelAddress || (titleDetails.length === 1 && !foodCategory.test(titleDetails[0]) ? titleDetails[0] : '');
  const hasFoodCategory = [...titleDetails, ...descriptionDetails]
    .some(part => foodCategory.test(part) && !taiwanAddress.test(part));
  const type = details.type || (hasFoodCategory || foodCategory.test(name) ? 'restaurant' : '');
  return {
    name:name.slice(0, 100), location:address.slice(0, 300),
    ...(resolvedMapUrl ? {resolvedMapUrl} : {}),
    ...(type ? {type} : {}),
    ...(food ? {
      category:details.category || descriptionDetails.find(part=>foodCategory.test(part) && !taiwanAddress.test(part)) || '',
      rating:Number(details.rating)>0 && Number(details.rating)<=5 ? Number(details.rating).toFixed(1) : '',
      note:descriptionDetails.find(part=>part.length>12 && !taiwanAddress.test(part) && !part.includes('★') && !part.includes(name))?.slice(0,500) || ''
    } : {}),
    ...(details.hours ? {hours:details.hours} : {})
  };
}

export async function mapsPreviewResponse(url) {
  const mapUrl = url.searchParams.get('url');
  const headers = {'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store'};
  try {
    if (!mapUrl || mapUrl.length > maxMapUrlLength) throw new Error('invalid_map_url');
    return new Response(JSON.stringify(await previewMap(mapUrl, fetch, url.searchParams.get('food')==='1')), {headers});
  } catch {
    return new Response(JSON.stringify({error:'invalid_map_url'}), {status:400, headers});
  }
}
