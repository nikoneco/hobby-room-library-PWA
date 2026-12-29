const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert/strict');
const root = path.resolve(__dirname, '..');
const context = vm.createContext({ console: { log() {}, error() {} }, Date });
for (const file of ['config.js', 'コード.js', 'SheetModes.js', 'HonnoBookImport.js']) {
  vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, { filename: file });
}
const plain = value => JSON.parse(JSON.stringify(value));
function row(title, isbn) { const values = Array(18).fill(''); values[7] = title; values[17] = isbn; return values; }
const values = [row('既存', '1'), row('新刊A', '2'), row('新刊B', '3'), row('', ''), row('新刊C', '4')];
const formulas = values.map(() => Array(18).fill(''));
formulas[0][8] = '=IMAGE("cover")'; // Existing image alone is not pending input.
formulas[1][7] = '=E3'; formulas[2][0] = '=IMPORTXML("source", "//items")'; formulas[3][0] = '=IMPORTXML("source", "//items")'; formulas[4][9] = '=D6';
assert.deepEqual(plain(context.buildLibraryInputFinishPlan_(values, formulas)), { runs: [{ row: 3, count: 2 }, { row: 6, count: 1 }], incompleteRows: [] });
assert.deepEqual(plain(context.buildLibraryInputFinishPlan_([], [])), { runs: [], incompleteRows: [] });
const incomplete = [row('', 'missing'), row('#N/A', 'error'), row('書名', 'publisher-error')];
incomplete[2][10] = '#REF!';
assert.deepEqual(plain(context.buildLibraryInputFinishPlan_(incomplete, [[], [], ['=IMPORTXML()']])), { runs: [], incompleteRows: [2, 3, 4] });

// A manually entered title must not hide errors or an in-flight request in B.
const sourceRows = ['#ERROR!', '読み込んでいます...', ''].map(source => {
  const values = row('手入力した書名', '9784065451397');
  values[0] = source;
  return values;
});
const sourceFormulas = sourceRows.map(() => ['=IF($S2="","",HONNO_BOOK_XML($S2))']);
assert.deepEqual(plain(context.buildLibraryInputFinishPlan_(sourceRows, sourceFormulas)), {
  runs: [{ row: 4, count: 1 }], incompleteRows: [2, 3]
});

// An ISBN-less magazine can still show the old custom function's error in B.
// Finish must clear that input helper, leaving committed magazines untouched.
const manual = row('カメラ雑誌 2027.1', '無し');
manual[0] = '#ERROR!';
manual[9] = '雑誌';
manual[10] = '出版社';
const helper = ['=IF($S2="","",HONNO_BOOK_XML($S2))'];
const withCell = (index, text) => Object.assign([...manual], { [index]: text });
assert.deepEqual(plain(context.buildLibraryInputFinishPlan_(
  [manual, withCell(0, ''), withCell(0, ''), row('', '')],
  [helper, helper, [], helper]
)), { runs: [{ row: 2, count: 2 }], incompleteRows: [] });
const unsafe = [withCell(7, ''), withCell(7, '#N/A'), withCell(10, '#REF!'),
  withCell(0, '#REF!'), withCell(0, '読み込み中…'), withCell(17, '978123'),
  withCell(17, '入力ミス'), manual];
const unsafeFormulas = unsafe.map(() => [...helper]);
unsafeFormulas[7][7] = '=E9';
assert.deepEqual(plain(context.buildLibraryInputFinishPlan_(unsafe, unsafeFormulas)),
  { runs: [], incompleteRows: [2, 3, 4, 5, 6, 7, 8, 9] });

// Loading output formulas must not be frozen. Literal titles, unused templates
// and J's optional cover calculation must not block either action.
const loadingRows = [row('Loading...', '1'), row('読み込み中…', '2'), row('Loading', '3'),
  row('手入力', '4'), row('書名', '5'), row('書名', '6'), row('', '')];
const loadingFormulas = loadingRows.map(() => Array(18).fill(''));
loadingFormulas[0][7] = loadingFormulas[1][7] = '=E2';
loadingRows[3][0] = '#LOADING!'; loadingFormulas[3][0] = '=HONNO_BOOK_XML(S5)';
loadingRows[4][8] = 'Loading...'; loadingFormulas[4][8] = '=IMAGE("cover")';
loadingRows[5][10] = '読み込んでいます。'; loadingFormulas[5][10] = '=B7';
loadingRows[6][0] = '#ERROR!'; loadingFormulas[6][0] = '=HONNO_BOOK_XML(S8)';
assert.deepEqual(plain(context.buildLibraryInputFinishPlan_(loadingRows, loadingFormulas)),
  { runs: [], incompleteRows: [2, 3, 5, 7] });
const realTitle = row('Loading', '9784065451397');
realTitle[0] = '出版社';
realTitle[3] = 'Loading'; // E2 is the resolved title from the B:H spill.
const titleFormulas = ['=HONNO_BOOK_XML(S2)'];
titleFormulas[7] = '=E2';
assert.deepEqual(plain(context.buildLibraryInputFinishPlan_([realTitle], [titleFormulas])),
  { runs: [{ row: 2, count: 1 }], incompleteRows: [] });
realTitle[0] = '読み込み中…';
assert.deepEqual(plain(context.buildLibraryInputFinishPlan_([realTitle], [titleFormulas])),
  { runs: [], incompleteRows: [2] });

// A failed request may be retried once. Sparse XML still yields seven columns.
let fetchCount = 0;
let retryWaits = 0;
const fields = { author: '星野翼', title: 'ＭＡＸＴＯＯＮＡＧＥＲ(003)' };
context.SpreadsheetApp = { getActiveSpreadsheet: () => null };
context.UrlFetchApp = { fetch(url) {
  assert.equal(url, 'https://honno.info/bsdx/openbdtoxml.php?isbn=9784065451397');
  const status = ++fetchCount === 1 ? 503 : 200;
  return { getResponseCode: () => status, getContentText: () => '<items/>' };
} };
context.XmlService = { parse: () => ({ getRootElement: () => ({
  getName: () => 'items', getChild: name => Object.hasOwn(fields, name) ? {} : null,
  getChildText: name => fields[name] ?? null
}) }) };
context.Utilities = { sleep(ms) { assert.ok(ms >= 300 && ms < 500); retryWaits++; } };
assert.throws(() => context.HONNO_BOOK_XML(9784065451397), /セルから/);
assert.deepEqual(plain(context.HONNO_BOOK_XML('')), [['', '', '', '', '', '', '']]);
assert.equal(fetchCount, 0);
context.SpreadsheetApp.getActiveSpreadsheet = () => ({});
assert.deepEqual(plain(context.HONNO_BOOK_XML('無し')), [['', '', '', '', '', '', '']]);
assert.throws(() => context.HONNO_BOOK_XML('978123'), /ISBNを確認/);
assert.throws(() => context.HONNO_BOOK_XML('入力ミス'), /ISBNを確認/);
assert.equal(fetchCount, 0);
const sparseBook = [['', '', '星野翼', 'ＭＡＸＴＯＯＮＡＧＥＲ(003)', '', '', '']];
assert.deepEqual(plain(context.HONNO_BOOK_XML(9784065451397)), sparseBook);
assert.equal(fetchCount, 2);
assert.equal(retryWaits, 1);
assert.deepEqual(plain(context.HONNO_BOOK_XML(9784065451397)), sparseBook);
assert.equal(fetchCount, 3);
assert.equal(retryWaits, 1);

// Values/clear only target completed input runs; no existing row, template,
// image, date format, UUID, genre spill or summary column is touched.
const writes = [];
const displayed=[['本A','','著者','出版社','棚','2','2026年 9月','¥650','文庫',''],['本B','','著者B','出版社B','棚','3','2026年 8月','¥900','文庫','']];
const sheet = { getRange(r,c,n,w) { const range = { getDisplayValues() { return displayed; }, setValues(values) { writes.push(['values',r,c,n,w,plain(values)]); }, copyTo(target,options) { assert.equal(target, range); assert.equal(options.contentsOnly,true); writes.push(['image',r,c,n,w]); }, clearContent() { writes.push(['clear',r,c,n,w]); } }; return range; } };
context.SpreadsheetApp = { CopyPasteType: { PASTE_VALUES: 'PASTE_VALUES' } };
context.convertFormulasAndClearRange_({ runs: [{row:3,count:2}], incompleteRows: [] }, sheet);
assert.deepEqual(writes, [['values',3,9,2,1,[['本A'],['本B']]],['image',3,10,2,1],['values',3,11,2,8,displayed.map(v=>v.slice(2))],['clear',3,2,2,7]]);
writes.length=0;
assert.throws(() => context.convertFormulasAndClearRange_({runs:[{row:3,count:1}],incompleteRows:[4]},sheet), /4/);
assert.equal(writes.length,0);

// A1 is dispatched only once; the simple trigger never loads registry/sheet data.
context.onEdit({ range: { getSheet: () => ({getName: () => '目録'}), getA1Notation: () => 'A1', getValue() { throw Error('simple trigger read'); } } });
let calls=0;
const originalCommand=context.runLibraryModeCommand_;
context.runLibraryModeCommand_=()=>calls++;
const event={range:{getSheet:()=>({getName:()=> '目録'}),getA1Notation:()=> 'A1'},value:'ISBN入力モード'};
context.handleLibraryModeEdit_(event); assert.equal(calls,0);
context.handleLibraryModeEdit_({...event,triggerUid:'installed'}); assert.equal(calls,1);
context.handleLibraryModeEdit_({...event,triggerUid:'installed',value:'機能選択'}); assert.equal(calls,1);
context.runLibraryModeCommand_=originalCommand;

// Input entry removes only the filter, not the genre formula or sort order.
const entry=[];
context.getSheet=()=>({getFilter:()=>({remove:()=>entry.push('removeFilter')})});
context.highlightISBNMode_=()=>entry.push('conditionalFormat');
context.setDropdownISBN_=()=>entry.push('dropdown');
context.sortMainRowsByTitle_=()=>{throw Error('must not sort on entry');};
context.resetAndSortFilterISBN_();
assert.deepEqual(entry,['removeFilter','conditionalFormat','dropdown']);

let locked=true,released=0,a1='入力モード終了'; const operations=[];
const commandSheet={getParent:()=>({toast(){}}),getRange:()=>({getValue:()=>a1,setValue:value=>{a1=value;operations.push('a1');}})};
context.LockService={getScriptLock:()=>({tryLock:()=>locked,releaseLock:()=>released++})};
context.readLibraryInputFinishPlan_=()=>({runs:[],incompleteRows:[2254]});
context.convertFormulasAndClearRange_=()=>operations.push('convert');
context.resetAndSortFilter_=()=>operations.push('sort');
context.clearLibrarySearchCache_=()=>operations.push('cache');
context.setDropdownNML_=()=>operations.push('dropdown');
assert.throws(()=>context.runLibraryModeCommand_(commandSheet,'入力モード終了'),/2254/);
assert.deepEqual(operations,[]);assert.equal(a1,'入力モード終了');assert.equal(released,1);
context.readLibraryInputFinishPlan_=()=>({runs:[],incompleteRows:[]});
context.runLibraryModeCommand_(commandSheet,'入力モード終了');
assert.deepEqual(operations,['convert','sort','cache','dropdown','a1']);assert.equal(a1,'機能選択');assert.equal(released,2);
operations.length=0;
assert.equal(context.runLibraryModeCommand_(commandSheet,'Filter初期化').stale,true);assert.deepEqual(operations,[]);
locked=false;
assert.equal(context.runLibraryModeCommand_(commandSheet,'Filter初期化').busy,true);assert.deepEqual(operations,[]);
console.log('sheet mode checks ok');
