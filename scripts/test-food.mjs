import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const js = readFileSync(new URL('../js/index.js', import.meta.url),'utf8');
const start = js.indexOf('    const CATS =');
const end = js.indexOf('    function node(tag',start);
assert.ok(start>0 && end>start);
const src = js.slice(start,end).replace(/    const info = el\('info'\)[\s\S]*?    const taipei =/,'    const taipei =');
const {hoursAt,normalizeCategory,normalizeDistrict} = vm.runInNewContext(
    src+'\n({hoursAt,normalizeCategory,normalizeDistrict})'
);
const check = (hours,when,expected) => assert.equal(
    hoursAt(hours,new Date('2026-12-'+when+':00+08:00')).state,expected
);
check('週一至週五 11:00–14:00、17:00–21:00','21T14:00','休息中');
check('週一至週五 11:00–14:00、17:00–21:00','21T17:00','營業中');
check('星期一:17:00-00:00星期二:休息','21T23:59','營業中');
check('星期一:17:00-00:00星期二:休息','22T00:00','本日公休');
check('週日 19:00–02:00, 週一 公休','21T01:00','營業中');
check('週日 19:00–02:00, 週一 公休','21T02:00','本日公休');
check('24 小時營業','21T23:00','營業中');
check('星期一: 休息\n星期二: 11:00–14:30、17:00–20:00','21T12:00','本日公休');
check('星期二: 11:00–14:30、17:00–20:00','21T12:00','時間未確認');
check('未填寫','21T12:00','時間未確認');
assert.equal(normalizeCategory('咖啡館'),'咖啡廳');
assert.equal(normalizeDistrict('新北市中和區'),'中和區');
console.log('Passed food hours, district and category checks.');

const merge = vm.runInNewContext(src + js.slice(js.indexOf('    function mergeFoodHours('),js.indexOf('    async function analyze()')) + 'mergeFoodHours');
const weekly = '週一 休息\n週二至週日 11:00–14:30、17:00–20:00';
assert.equal(merge('',weekly),weekly);
assert.equal(merge('週二至週日 11:00–14:30',weekly),weekly);
assert.equal(merge('週一至週二 10:00-18:00','週一 休息'),'週一 休息\n週二 10:00-18:00');
assert.equal(merge(weekly,''),weekly);
console.log('Passed closed day import and partial schedule updates.');
