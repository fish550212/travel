const SPREADSHEET_ID = '18HPUEmLmW4DhH8iTL88-emdoLkXxlK4w6LuZYdeTzBQ';
const HISTORY_TAB = '宜蘭行程同步紀錄';

function doGet() {
  return json_({service: 'yilan-itinerary'});
}

function doPost(event) {
  try {
    const body = event.postData.contents;
    if (body.length > 1000000) return json_({error: 'too_large'});
    const request = JSON.parse(body);
    if (typeof request.action === 'string' && request.action.startsWith('travel-')) {
      return json_(travelRequest_(request));
    }
    if (request.action === 'save') return json_({error: 'forbidden'});
    if (request.action !== 'read') return json_({error: 'invalid_request'});

    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const sheet = SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName(HISTORY_TAB);
      const lastRow = sheet?.getLastRow() ?? 0;
      const revision = Math.max(0, lastRow - 1);
      const tripData = revision
        ? JSON.parse(sheet.getRange(lastRow, 3, 1, sheet.getLastColumn() - 2).getValues()[0]
            .map(part => String(part).slice(1)).join(''))
        : null;
      return json_({revision, tripData, canEdit:false});
    } finally {
      lock.releaseLock();
    }
  } catch {
    return json_({error: 'storage_unavailable'});
  }
}

function validTrip_(trip) {
  if (!trip || typeof trip !== 'object') return false;
  const validId = id => typeof id === 'string' && /^(?:(?:spot|rest)-[0-9]+|custom-[a-zA-Z0-9-]{1,80})$/.test(id);
  const places = trip.customItems ?? [];
  const deleted = trip.deletedItemIds ?? [];
  if (!Array.isArray(places) || !Array.isArray(deleted) || !deleted.every(validId)) return false;
  if (!places.every(place => place && validId(place.id) && place.id.startsWith('custom-')
      && ['attraction', 'restaurant'].includes(place.type)
      && (place.hours === undefined || (typeof place.hours === 'string' && place.hours.length <= 1000))
      && ['name', 'tag', 'location', 'desc', 'highlight', 'mapUrl'].every(key => typeof place[key] === 'string'))) return false;
  const days = new Set(['day1', 'day2', 'day3', ...Object.keys(trip).filter(key => /^(?:day[1-9][0-9]*|date-\d{4}-\d{2}-\d{2})$/.test(key))]);
  return [...days].every(day => {
    const schedule = trip[day];
    if (Array.isArray(schedule)) return schedule.every(validId);
    return schedule && Array.isArray(schedule.ids) && schedule.ids.every(validId)
      && schedule.notes && typeof schedule.notes === 'object' && !Array.isArray(schedule.notes)
      && Object.values(schedule.notes).every(note => typeof note === 'string');
  });
}

function json_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
