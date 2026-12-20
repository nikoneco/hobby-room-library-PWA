const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const masterHeaders = [
  'series_id', 'シリーズ名', 'J-ストーリー', 'J-題材1', 'J-題材2', 'J-雰囲気',
  'J-状態', '蔵書数', '状態', '更新日時', 'canonical_key', 'J-媒体1', 'J-媒体2'
];
const aliasHeaders = [
  'alias_key', 'series_id', '由来', 'match_signature', '蔵書数', '更新日時'
];
const reviewHeaders = [
  '候補キー', '候補series_id', '比較対象キー', '比較対象series_id', '理由', '状態', '更新日時'
];
const files = ['config.js', 'コード.js', 'LibraryEdits.js', 'SheetModes.js', 'SeriesRegistry.js', 'NewBookImport.js'];

function pad(row, width) {
  return Array.from({ length: width }, (_, index) => row[index] == null ? '' : row[index]);
}

function makeMaster(id, options = {}) {
  const genres = options.genres || ['', '', '', '', ''];
  const media = options.media || ['', ''];
  return [
    id,
    options.name || options.canonical || id,
    ...pad(genres, 5),
    options.count == null ? 0 : options.count,
    options.status || 'ACTIVE',
    options.updated || '2026-09-21',
    options.canonical || options.name || id,
    ...pad(media, 2)
  ];
}

function makeAlias(key, id, options = {}) {
  return [
    key,
    id,
    options.source || 'FIXTURE',
    options.signature || '',
    options.count == null ? 0 : options.count,
    options.updated || '2026-09-21'
  ];
}

function makeBook(title, key, options = {}) {
  const row = Array(28).fill('');
  row[8] = title;
  row[21] = options.uuid || '';
  row[22] = options.genre || '';
  row[23] = key || '';
  return row;
}

class FakeRange {
  constructor(sheet, row, column, height = 1, width = 1) {
    Object.assign(this, { sheet, row, column, height, width });
    assert.ok(row >= 1 && column >= 1 && height >= 0 && width >= 1, 'range has valid dimensions');
    assert.ok(row + height - 1 <= sheet.capacity, 'range fits sheet row capacity');
    assert.ok(column + width - 1 <= sheet.width, 'range fits sheet column capacity');
  }

  getValues() {
    if (typeof this.sheet.beforeRead === 'function') this.sheet.beforeRead(this);
    return Array.from({ length: this.height }, (_, y) =>
      Array.from({ length: this.width }, (_, x) =>
        this.sheet.rows[this.row + y - 1]?.[this.column + x - 1] ?? ''
      )
    );
  }

  getDisplayValues() {
    return this.getValues().map(row => row.map(value => String(value == null ? '' : value)));
  }

  getFormulas() {
    return this.getValues().map(row => row.map(value =>
      typeof value === 'string' && value.startsWith('=') ? value : ''
    ));
  }

  getValue() { return this.getValues()[0][0]; }
  getDisplayValue() { return String(this.getValue() ?? ''); }
  getFormula() { return this.getFormulas()[0][0]; }
  getNotes() {
    return Array.from({ length: this.height }, (_, y) => Array.from({ length: this.width }, (_, x) =>
      this.sheet.notes.get(`${this.row + y}:${this.column + x}`) || ''));
  }
  getNote() { return this.getNotes()[0][0]; }
  setNotes(values) {
    values.forEach((row, y) => row.forEach((note, x) =>
      this.sheet.notes.set(`${this.row + y}:${this.column + x}`, note)));
    this.sheet.noteWrites = (this.sheet.noteWrites || 0) + 1;
    return this;
  }
  setNote(note) { return this.setNotes([[note]]); }
  getFormat(kind) {
    return Array.from({ length: this.height }, (_, y) => Array.from({ length: this.width }, (_, x) =>
      this.sheet.formats.get(`${kind}:${this.row + y}:${this.column + x}`) || `${kind}:${this.column + x}`));
  }
  setFormat(kind, values) {
    assert.equal(values.length, this.height);
    values.forEach((row, y) => {
      assert.equal(row.length, this.width);
      row.forEach((value, x) => this.sheet.formats.set(`${kind}:${this.row + y}:${this.column + x}`, value));
    });
    return this;
  }
  getBackgrounds() { return this.getFormat('background'); }
  setBackgrounds(values) { return this.setFormat('background', values); }
  getTextStyles() { return this.getFormat('text'); }
  setTextStyles(values) { return this.setFormat('text', values); }
  getNumberFormats() { return this.getFormat('number'); }
  setNumberFormats(values) { return this.setFormat('number', values); }
  getHorizontalAlignments() { return this.getFormat('horizontal'); }
  setHorizontalAlignments(values) { return this.setFormat('horizontal', values); }
  getVerticalAlignments() { return this.getFormat('vertical'); }
  setVerticalAlignments(values) { return this.setFormat('vertical', values); }
  getWrapStrategies() { return this.getFormat('wrap'); }
  setWrapStrategies(values) { return this.setFormat('wrap', values); }
  getDataValidations() { return this.getFormat('validation'); }
  setDataValidations(values) { return this.setFormat('validation', values); }

  setValues(values) {
    assert.equal(values.length, this.height, 'setValues height matches range');
    if (typeof this.sheet.beforeWrite === 'function') this.sheet.beforeWrite(this, values);
    values.forEach((row, y) => {
      assert.equal(row.length, this.width, 'setValues width matches range');
      const targetRow = this.row + y - 1;
      while (this.sheet.rows.length <= targetRow) {
        this.sheet.rows.push(pad([], this.sheet.width));
      }
      row.forEach((value, x) => {
        this.sheet.rows[targetRow][this.column + x - 1] = value;
      });
    });
    this.sheet.writes += 1;
    if (typeof this.sheet.afterWrite === 'function') this.sheet.afterWrite(this, values);
    return this;
  }

  setValue(value) { return this.setValues([[value]]); }
  clearContent() { return this.setValues(Array.from({ length: this.height }, () => Array(this.width).fill(''))); }
  copyTo(target) {
    if (this.sheet.filter) throw new Error('Filtered blank rows reject copyTo');
    return target;
  }
  setNumberFormat() { return this; }
  setDataValidation() { return this; }
  setFormula(value) { return this.setValue(value); }
  getRow() { return this.row; }
  getColumn() { return this.column; }
  getNumRows() { return this.height; }
  getNumColumns() { return this.width; }
  getSheet() { return this.sheet; }

  getA1Notation() {
    let column = this.column;
    let letters = '';
    while (column) {
      const remainder = (column - 1) % 26;
      letters = String.fromCharCode(65 + remainder) + letters;
      column = Math.floor((column - 1) / 26);
    }
    return `${letters}${this.row}`;
  }
}

class FakeSheet {
  constructor(name, header, rows = [], options = {}) {
    this.name = name;
    this.width = options.width || header.length;
    this.rows = [pad(header, this.width), ...rows.map(row => pad(row, this.width))];
    this.capacity = options.capacity || Math.max(100, this.rows.length + 5);
    this.writes = 0;
    this.notes = new Map();
    this.formats = new Map();
  }

  getName() { return this.name; }
  getMaxRows() { return this.capacity; }
  getMaxColumns() { return this.width; }
  getLastColumn() { return this.width; }

  getLastRow() {
    let row = this.rows.length;
    while (row > 1 && this.rows[row - 1].every(value => String(value ?? '') === '')) row -= 1;
    return row;
  }

  getRange(row, column, height = 1, width = 1) {
    return new FakeRange(this, row, column, height, width);
  }

  getDataRange() { return this.getRange(1, 1, Math.max(1, this.getLastRow()), this.width); }
  getParent() { return this.parent; }

  insertRowsAfter(after, count) {
    assert.equal(after, this.capacity, 'capacity guard inserts at end of sheet');
    this.capacity += count;
    this.insertedRows = (this.insertedRows || 0) + count;
  }

  deleteRows(startRow, count = 1) {
    this.rows.splice(startRow - 1, count);
    this.capacity -= count;
    this.deletions = (this.deletions || 0) + count;
  }
}

function makeFixture(options = {}) {
  const sheets = new Map();
  const masterRows = options.masters || [];
  const aliasRows = options.aliases || [];
  const catalogRows = options.books || [];
  const masterSheet = new FakeSheet(
    'series_master_v2', masterHeaders, masterRows,
    { capacity: options.masterCapacity }
  );
  const aliasSheet = new FakeSheet(
    'series_alias_v2', aliasHeaders, aliasRows,
    { capacity: options.aliasCapacity }
  );
  const catalogHeader = Array(28).fill('');
  catalogHeader[8] = 'タイトル';
  catalogHeader[22] = 'ジャンル';
  catalogHeader[23] = 'series_key_auto';
  const catalogSheet = new FakeSheet('目録', catalogHeader, catalogRows, { width: 28 });
  (options.manualRows || []).forEach(row => catalogSheet.notes.set(`${row}:24`, '[library.series-key:v1:MANUAL]'));
  const reviewSheet = new FakeSheet('series_match_review_v2', reviewHeaders, options.reviews || []);
  const dataSheet = new FakeSheet('データ', Array(18).fill(''), [], { width: 18 });
  const genreSheet = new FakeSheet('genre_master', Array(26).fill(''), [], { width: 26 });
  const extraSheets = (options.extraSheets || []).map(item =>
    new FakeSheet(item.name, item.header || ['note'], item.rows || [], { width: item.width || (item.header || ['note']).length })
  );
  for (const sheet of [masterSheet, aliasSheet, catalogSheet, reviewSheet, dataSheet, genreSheet, ...extraSheets]) {
    sheets.set(sheet.getName(), sheet);
  }

  const properties = new Map([['series_registry_v2_active', '1']]);
  let uuid = 0;
  let locked = false;
  let lockAcquires = 0;
  let lockReleases = 0;
  let lockAvailable = true;
  const triggers = [];
  let triggerId = 0;
  const spreadsheet = {
    getSheetByName: name => sheets.get(name) || null,
    getSheets: () => [...sheets.values()],
    toast() {},
    getId: () => 'series-registry-fixture'
  };
  sheets.forEach(sheet => { sheet.parent = spreadsheet; });
  const context = vm.createContext({
    console: { log() {}, error() {} },
    Date,
    Map,
    Set,
    SpreadsheetApp: {
      getActive: () => spreadsheet,
      getActiveSpreadsheet: () => spreadsheet,
      getUi: () => ({}),
      openById: id => { assert.equal(id, spreadsheet.getId()); return spreadsheet; },
      flush() {},
      CopyPasteType: { PASTE_FORMAT: 'format', PASTE_DATA_VALIDATION: 'validation' }
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: key => properties.get(key) || null,
        getProperties: () => Object.fromEntries(properties),
        setProperty: (key, value) => properties.set(key, value),
        deleteProperty: key => properties.delete(key)
      })
    },
    Utilities: { getUuid: () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, '0')}`, sleep() {} },
    ScriptApp: {
      EventType: { ON_EDIT: 'ON_EDIT' },
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: trigger => triggers.splice(triggers.indexOf(trigger), 1),
      newTrigger: handler => {
        const trigger = { getHandlerFunction: () => handler, getUniqueId: () => String(++triggerId),
          getTriggerSourceId: () => spreadsheet.getId(), getEventType: () => 'ON_EDIT' };
        const builder = { timeBased: () => builder, after: () => builder,
          forSpreadsheet: () => builder, onEdit: () => builder,
          create: () => { const id = String(++triggerId); trigger.getUniqueId = () => id; triggers.push(trigger); return trigger; } };
        return builder;
      }
    },
    LockService: {
      getUserLock: () => ({ tryLock: () => true, releaseLock() {} }),
      getScriptLock: () => ({
        hasLock: () => locked,
        tryLock: () => { lockAcquires += 1; if (locked || !lockAvailable) return false; locked = true; return true; },
        releaseLock: () => { lockReleases += 1; locked = false; }
      })
    }
  });
  for (const file of files) {
    vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, { filename: file });
  }
  context.clearLibrarySearchCache_ = () => {};
  context.markSynopsisManualOnEdit_ = () => {};
  return {
    context,
    sheets,
    masterSheet,
    aliasSheet,
    catalogSheet,
    reviewSheet,
    spreadsheet,
    properties,
    triggers,
    uuidCount: () => uuid,
    setLockAvailable: available => { lockAvailable = available; },
    lockCounts: () => ({ acquired: lockAcquires, released: lockReleases })
  };
}

function snapshotWrites(fixture) {
  return [...fixture.sheets.values()].reduce((total, sheet) =>
    total + sheet.writes + Number(sheet.insertedRows || 0) + Number(sheet.deletions || 0), 0);
}

function rowsWithoutHeaders(sheet) {
  return sheet.rows.slice(1).filter(row => row.some(value => String(value ?? '') !== ''));
}

function metadataMergeHoldRows(fixture) {
  return rowsWithoutHeaders(fixture.reviewSheet).filter(row =>
    String(row[4] || '').startsWith('METADATA_MERGE_HOLD:')
  );
}

function makePendingManualMergeFixture(options = {}) {
  const masters = [
    makeMaster('source-automatic', {
      canonical: 'automatic',
      count: 0,
      genres: options.sourceGenres || ['物語', '', '', '', ''],
      media: options.sourceMedia || ['', '']
    }),
    makeMaster('target-series', {
      canonical: 'target',
      count: 1,
      genres: options.targetGenres || ['ギャグ', '', '', '', ''],
      media: options.targetMedia || ['', '']
    }),
    makeMaster('other-series', { canonical: 'other', count: 1 })
  ];
  const aliases = [
    makeAlias('automatic', 'source-automatic'),
    makeAlias('target', 'target-series', { count: 1 }),
    makeAlias('other', 'other-series', { count: 1 })
  ];
  if (options.includeOrdinaryOrphan) {
    masters.push(makeMaster('unrelated-orphan', { canonical: 'unrelated' }));
    aliases.push(makeAlias('unrelated', 'unrelated-orphan'));
  }
  return makeFixture({
    masters,
    aliases,
    books: [
      makeBook('automatic', 'target', { uuid: '307908e3-c9e3-4e91-9750-68d30a9e84a6' }),
      makeBook('other', 'other', { uuid: '323908e3-c9e3-4e91-9750-68d30a9e84a7' })
    ]
  });
}

function triggerManualXEdit(fixture, row) {
  return triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(row, 24, 1, 1) });
}

function triggerLibraryEdit(fixture, event) {
  fixture.context.onEdit(event);
  if (event.range.getSheet().getName() === '目録' && event.range.getA1Notation() === 'A1') return;
  return fixture.context.handleLibraryModeEdit_({ ...event, triggerUid: 'installed' });
}

function testActualReferencesOverrideCachedCountsAndCleanupIsIdempotent() {
  const fixture = makeFixture({
    masters: [
      makeMaster('live', { name: 'Live', canonical: 'live', count: 0 }),
      makeMaster('orphan', { name: 'Orphan', canonical: 'orphan', count: 77 })
    ],
    aliases: [
      makeAlias('live', 'live', { count: 0 }),
      makeAlias('orphan', 'orphan', { count: 88 })
    ],
    books: [makeBook('Live 1', 'live')]
  });
  const { context, masterSheet, aliasSheet } = fixture;
  const result = context.cleanupSeriesRegistryLifecycleCore_();
  assert.equal(result.deletedMasters, 1);
  assert.equal(result.deletedAliases, 1);
  assert.deepEqual(rowsWithoutHeaders(masterSheet).map(row => row[0]), ['live']);
  assert.deepEqual(rowsWithoutHeaders(aliasSheet).map(row => row[0]), ['live']);
  const writesAfterFirstRun = snapshotWrites(fixture);
  const second = context.cleanupSeriesRegistryLifecycleCore_();
  assert.equal(second.changed, false);
  assert.equal(snapshotWrites(fixture), writesAfterFirstRun, 'second cleanup has no writes');
}

function testReviewPipeSeparatedReferencesKeepAndDeactivateHistory() {
  const fixture = makeFixture({
    masters: [makeMaster('series_reviewed', { canonical: 'reviewed', count: 0 })],
    aliases: [makeAlias('reviewed', 'series_reviewed', { count: 99 })],
    reviews: [['reviewed', 'series_reviewed|series_other', 'comparison', 'series_other|series_reviewed', '', 'OPEN', '']]
  });
  const result = fixture.context.cleanupSeriesRegistryLifecycleCore_();
  assert.equal(result.deactivatedMasters, 1);
  assert.equal(result.deletedMasters, 0);
  assert.equal(fixture.masterSheet.rows[1][8], 'INACTIVE');
  assert.equal(fixture.aliasSheet.rows[1][1], 'series_reviewed');
  assert.equal(fixture.context.resolveSeriesRegistryKey_('reviewed'), null);
}

function testRetiredStatusesAndDuplicateOwnersFailClosed() {
  const retired = makeFixture({
    masters: [
      makeMaster('merged', { canonical: 'merged', status: 'MERGED' }),
      makeMaster('inactive', { canonical: 'inactive', status: 'INACTIVE' })
    ],
    aliases: [makeAlias('merged', 'merged'), makeAlias('inactive', 'inactive')]
  });
  assert.equal(retired.context.resolveSeriesRegistryKey_('merged'), null);
  assert.equal(retired.context.resolveSeriesRegistryKey_('inactive'), null);
  const beforeRetired = snapshotWrites(retired);
  assert.throws(() => retired.context.ensureSeriesRegistryAlias_('merged'), /inactive or ambiguous/);
  assert.equal(snapshotWrites(retired), beforeRetired);

  const duplicate = makeFixture({
    masters: [makeMaster('a', { canonical: 'shared' }), makeMaster('b', { canonical: 'shared' })],
    aliases: [makeAlias('shared', 'a'), makeAlias('shared', 'b')]
  });
  const beforeDuplicate = snapshotWrites(duplicate);
  assert.throws(() => duplicate.context.ensureSeriesRegistryExtraAliases_(), /integrity check failed/);
  assert.equal(snapshotWrites(duplicate), beforeDuplicate, 'real alias conflict is not partially repaired');
}

function testInactiveSignatureOwnerBlocksNewAliasBeforeAnyWrite() {
  const fixture = makeFixture({
    masters: [
      makeMaster('active-owner', { canonical: 'ぶるーろっく' }),
      makeMaster('retired-owner', { canonical: 'ブルーロック', status: 'INACTIVE' })
    ],
    aliases: [
      makeAlias('ぶるーろっく', 'active-owner'),
      makeAlias('ブルーロック', 'retired-owner')
    ],
    books: [makeBook('ブルー ロック', 'ブルー ロック')]
  });
  const before = snapshotWrites(fixture);
  assert.throws(
    () => fixture.context.syncSeriesRegistryFromCatalog_(),
    /signature belongs to another master/
  );
  assert.equal(snapshotWrites(fixture), before);
  assert.equal(rowsWithoutHeaders(fixture.aliasSheet).length, 2);
}

function makeOrphanExtraConflictFixture(options = {}) {
  const sourceId = 'source-extra-orphan';
  const targetId = 'target-extra-live';
  return makeFixture({
    masters: [
      makeMaster(sourceId, {
        name: 'art', canonical: 'art',
        genres: options.sourceGenres || ['物語', '', '', '', ''],
        media: options.sourceMedia || ['', '画集'], count: 0
      }),
      makeMaster(targetId, {
        name: 'art', canonical: '__extra__art',
        genres: options.targetGenres || ['', '', '', '', ''],
        media: options.targetMedia || ['画集', ''], count: 0
      })
    ],
    aliases: [
      makeAlias('art', sourceId, { count: 42 }),
      makeAlias('__extra__art', targetId, { count: 0 })
    ],
    books: options.books || [makeBook('art', '__extra__art', { genre: '画集' })],
    reviews: options.reviews || []
  });
}

function testImportRehomesOnlySafeZeroReferenceExtraOwner() {
  const fixture = makeOrphanExtraConflictFixture();
  const { context, masterSheet, aliasSheet, catalogSheet } = fixture;
  const originalBook = catalogSheet.rows[1].slice();
  const result = context.refreshSeriesKeyAutoForImport_(catalogSheet);
  assert.equal(result.stable, true);
  assert.equal(result.registry.orphanMastersDeleted, 1);
  assert.equal(result.registry.orphanAliasesRehomed, 1);
  assert.equal(fixture.uuidCount(), 0, 'safe orphan transition reuses the live destination');
  assert.equal(catalogSheet.rows[1][23], '__extra__art');
  assert.equal(catalogSheet.rows[1][21], originalBook[21]);
  const alias = rowsWithoutHeaders(aliasSheet).find(row => row[0] === 'art');
  assert.equal(alias[1], 'target-extra-live');
  assert.deepEqual(rowsWithoutHeaders(masterSheet).map(row => row[0]), ['target-extra-live']);
  assert.deepEqual(rowsWithoutHeaders(masterSheet)[0].slice(2, 7), ['物語', '', '', '', '']);
  assert.deepEqual(rowsWithoutHeaders(masterSheet)[0].slice(11, 13), ['画集', ''], 'existing media is not duplicated across L/M');
  const writesAfterFirstRun = snapshotWrites(fixture);
  const again = context.refreshSeriesKeyAutoForImport_(catalogSheet);
  assert.equal(again.changed, 0);
  assert.equal(snapshotWrites(fixture), writesAfterFirstRun, 'stable repeat does not write');
}

function testImportHaltsForLiveOrReviewProtectedExtraConflicts() {
  const live = makeOrphanExtraConflictFixture({
    books: [
      makeBook('art', 'art', { genre: '画集' }),
      makeBook('art copy', '__extra__art', { genre: '画集' })
    ]
  });
  const beforeLive = snapshotWrites(live);
  assert.throws(() => live.context.refreshSeriesKeyAutoForImport_(live.catalogSheet), /Series extra alias conflict/);
  assert.equal(snapshotWrites(live), beforeLive, 'live conflict stops before any sheet write');
  assert.equal(live.uuidCount(), 0);

  const reviewed = makeOrphanExtraConflictFixture({
    reviews: [['art', 'source-extra-orphan|other', 'comparison', 'other|source-extra-orphan', '', 'OPEN', '']]
  });
  const beforeReviewed = snapshotWrites(reviewed);
  assert.throws(() => reviewed.context.ensureSeriesRegistryExtraAliases_(), /Series extra alias conflict/);
  assert.equal(snapshotWrites(reviewed), beforeReviewed, 'review-protected history is never deleted or overwritten');
}

function testImportPromotesExistingIdAndReportsEarlierPassChanges() {
  const id = 'existing-normal-id';
  const fixture = makeFixture({
    masters: [makeMaster(id, {
      name: 'ブルーロック',
      canonical: 'ぶるーろっく',
      genres: ['物語', '題材A', '', '', ''],
      media: ['画集', ''],
      count: 1
    })],
    aliases: [makeAlias('ぶるーろっく', id, { count: 1 })],
    books: [makeBook('ブルーロック 第1巻', 'ぶるーろっく', { genre: '画集' })]
  });
  const result = fixture.context.refreshSeriesKeyAutoForImport_(fixture.catalogSheet);
  assert.equal(result.changed, 1);
  assert.deepEqual(Array.from(result.changedRows), [2]);
  assert.equal(result.registry.mastersAdded, 0);
  assert.equal(result.catalogXKeysChanged, 1);
  assert.equal(result.catalogBookIdsChanged, 0);
  assert.equal(fixture.catalogSheet.rows[1][23], '__extra__ぶるーろっく');
  assert.equal(rowsWithoutHeaders(fixture.masterSheet)[0][0], id);
  assert.deepEqual(rowsWithoutHeaders(fixture.masterSheet)[0].slice(2, 7), ['物語', '題材A', '', '', '']);
  assert.deepEqual(rowsWithoutHeaders(fixture.masterSheet)[0].slice(11, 13), ['画集', '']);
  assert.equal(rowsWithoutHeaders(fixture.aliasSheet).some(row => row[0] === '__extra__ぶるーろっく' && row[1] === id), true);
  assert.equal(fixture.uuidCount(), 0);
}

function testNewEquivalentKeysShareOneMasterAndGuardCapacity() {
  const fixture = makeFixture({
    books: [
      makeBook('ブルーロック 第1巻', 'ブルーロック'),
      makeBook('ぶるーろっく 第2巻', 'ぶるーろっく'),
      makeBook('別シリーズ', '別シリーズ')
    ],
    masterCapacity: 2,
    aliasCapacity: 2
  });
  const result = fixture.context.syncSeriesRegistryFromCatalog_();
  assert.equal(result.added, 2);
  assert.equal(result.aliasesAdded, 3);
  const masters = rowsWithoutHeaders(fixture.masterSheet);
  const aliases = rowsWithoutHeaders(fixture.aliasSheet);
  assert.equal(masters.length, 2);
  assert.equal(aliases.length, 3);
  assert.equal(aliases[0][1], aliases[1][1], 'kana-equivalent keys share the same series ID');
  assert.equal(fixture.masterSheet.insertedRows, 1);
  assert.equal(fixture.aliasSheet.insertedRows, 2);
}

function testAmbiguousSignaturesAreConserved() {
  const fixture = makeFixture({
    masters: [
      makeMaster('unused-katakana', { canonical: 'ブルーロック' }),
      makeMaster('live-hiragana', { canonical: 'ぶるーろっく', count: 1 })
    ],
    aliases: [makeAlias('ブルーロック', 'unused-katakana'), makeAlias('ぶるーろっく', 'live-hiragana')],
    books: [makeBook('ぶるーろっく', 'ぶるーろっく')]
  });
  const result = fixture.context.cleanupSeriesRegistryLifecycleCore_();
  assert.equal(result.deletedMasters, 0);
  assert.equal(result.protectedByAmbiguousSignature, 1);
  assert.equal(rowsWithoutHeaders(fixture.masterSheet).length, 2);
}

function testExternalReferenceProtectsOrphanAndUnresolvedBookBlocksCleanup() {
  const external = makeFixture({
    masters: [makeMaster('series_external-ref', { canonical: 'external' })],
    aliases: [makeAlias('external', 'series_external-ref')],
    extraSheets: [{ name: 'notes', header: ['series refs'], rows: [['contains series_external-ref']] }]
  });
  const externalResult = external.context.cleanupSeriesRegistryLifecycleCore_();
  assert.equal(externalResult.deletedMasters, 0);
  assert.equal(externalResult.protectedByExternal, 1);

  const unresolved = makeFixture({
    masters: [makeMaster('safe', { canonical: 'safe' })],
    aliases: [makeAlias('safe', 'safe')],
    books: [makeBook('Missing', 'missing')]
  });
  const before = snapshotWrites(unresolved);
  const unresolvedResult = unresolved.context.cleanupSeriesRegistryLifecycleCore_();
  assert.ok(unresolvedResult.blockers.some(blocker => blocker.includes('unresolved catalog series keys')));
  assert.equal(snapshotWrites(unresolved), before);
  assert.equal(rowsWithoutHeaders(unresolved.masterSheet).length, 1);
}

function testLastBookTitleEditFollowsCanonicalButKeepsManualNameAndMetadata() {
  const id = 'same-series-id';
  const oldKey = '肉の本';
  const newKey = 'つくみずらくがき画集';
  const fixture = makeFixture({
    masters: [makeMaster(id, {
      name: oldKey,
      canonical: oldKey,
      genres: ['物語', '題材', '', '', ''],
      media: ['画集', '']
    })],
    aliases: [makeAlias(oldKey, id), makeAlias(newKey, id)],
    books: [
      makeBook(oldKey, oldKey),
      makeBook(oldKey, oldKey)
    ]
  });
  const { context, catalogSheet, masterSheet } = fixture;
  const call = () => context.linkSeriesKeyAfterTitleEdit_(oldKey, newKey, newKey);
  call();
  assert.equal(masterSheet.rows[1][1], oldKey, 'an earlier edit waits while old-key books remain');
  catalogSheet.rows[1][8] = newKey;
  catalogSheet.rows[1][23] = newKey;
  call();
  assert.equal(masterSheet.rows[1][1], oldKey, 'the last remaining old-key book still defers the change');
  catalogSheet.rows[2][8] = newKey;
  catalogSheet.rows[2][23] = newKey;
  call();
  assert.equal(masterSheet.rows[1][1], newKey);
  assert.equal(masterSheet.rows[1][10], newKey);
  assert.deepEqual(masterSheet.rows[1].slice(2, 7), ['物語', '題材', '', '', '']);
  assert.deepEqual(masterSheet.rows[1].slice(11, 13), ['画集', '']);

  const manual = makeFixture({
    masters: [makeMaster('manual', { name: '手動シリーズ名', canonical: 'old-key' })],
    aliases: [makeAlias('old-key', 'manual'), makeAlias('new-key', 'manual')],
    books: [makeBook('new title', 'new-key')]
  });
  manual.context.linkSeriesKeyAfterTitleEdit_('old-key', 'new-key', 'new title');
  assert.equal(manual.masterSheet.rows[1][1], '手動シリーズ名');
  assert.equal(manual.masterSheet.rows[1][10], 'old-key');
}

function testGeneratedNameEquivalenceHandlesKanaCaseAndExtraPrefix() {
  const cases = [
    { id: 'kana', name: 'ブルーロック', old: 'ぶるーろっく', next: 'ぶるーろっく改', title: 'ぶるーろっく改' },
    { id: 'english', name: 'SPY×FAMILY', old: 'spy×family', next: 'spy×family 改', title: 'SPY×FAMILY 改' },
    { id: 'extra', name: 'SPY×FAMILY', old: '__extra__spy×family', next: '__extra__spy×family改', title: 'SPY×FAMILY 改' }
  ];
  cases.forEach(testCase => {
    const fixture = makeFixture({
      masters: [makeMaster(testCase.id, { name: testCase.name, canonical: testCase.old })],
      aliases: [makeAlias(testCase.old, testCase.id), makeAlias(testCase.next, testCase.id)],
      books: [makeBook(testCase.title, testCase.next)]
    });
    fixture.context.linkSeriesKeyAfterTitleEdit_(testCase.old, testCase.next, testCase.title);
    assert.equal(fixture.masterSheet.rows[1][1], testCase.title, testCase.id);
    assert.equal(fixture.masterSheet.rows[1][10], testCase.next, testCase.id);
  });
}

function testMediaEditMColumnRunsInsideRegistryLockAndPromotesSameId() {
  const id = 'media-edited-series';
  const fixture = makeFixture({
    masters: [makeMaster(id, {
      name: 'ブルーロック',
      canonical: 'ぶるーろっく',
      genres: ['物語', '題材', '', '', '']
    })],
    aliases: [makeAlias('ぶるーろっく', id)],
    books: [makeBook('ブルーロック 第1巻', 'ぶるーろっく', {
      uuid: '123e4567-e89b-42d3-a456-426614174000'
    })]
  });
  const masterRange = fixture.masterSheet.getRange(2, 13, 1, 1);
  fixture.masterSheet.rows[1][12] = '画集';
  triggerLibraryEdit(fixture, { range: masterRange });
  assert.equal(fixture.catalogSheet.rows[1][23], '__extra__ぶるーろっく');
  assert.equal(rowsWithoutHeaders(fixture.masterSheet)[0][0], id);
  assert.deepEqual(rowsWithoutHeaders(fixture.masterSheet)[0].slice(2, 7), ['物語', '題材', '', '', '']);
  assert.equal(rowsWithoutHeaders(fixture.masterSheet)[0][12], '画集');
  assert.ok(snapshotWrites(fixture) > 0);
  assert.deepEqual(fixture.lockCounts(), { acquired: 1, released: 1 });

  const editTitle = nextTitle => {
    fixture.catalogSheet.rows[1][8] = nextTitle;
    triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 9, 1, 1) });
  };
  editTitle('ブルーロック改 第1巻');
  const firstCanonical = fixture.masterSheet.rows[1][10];
  assert.equal(firstCanonical, 'ぶるーろっく改');
  assert.equal(fixture.catalogSheet.rows[1][23], '__extra__ぶるーろっく改');
  editTitle('ブルーロック最終章');
  assert.equal(fixture.masterSheet.rows[1][10], 'ぶるーろっく最終章');
  assert.equal(fixture.catalogSheet.rows[1][23], '__extra__ぶるーろっく最終章');
  assert.equal(fixture.masterSheet.rows[1][0], id);
  assert.equal(fixture.masterSheet.rows[1][1], 'ブルーロック最終章');
  assert.deepEqual(fixture.masterSheet.rows[1].slice(2, 7), ['物語', '題材', '', '', '']);
  assert.equal(fixture.masterSheet.rows[1][12], '画集');
  assert.deepEqual(fixture.lockCounts(), { acquired: 3, released: 3 });
}

function testTitleEditPreflightsInactiveAliasOwnerBeforeChangingX() {
  const fixtureOptions = {
    masters: [
      makeMaster('active-old', { name: 'old', canonical: 'old' }),
      makeMaster('retired-new', { name: 'new', canonical: 'new', status: 'INACTIVE' })
    ],
    aliases: [makeAlias('old', 'active-old'), makeAlias('new', 'retired-new')],
    books: [makeBook('old', 'old', { uuid: '123e4567-e89b-42d3-a456-426614174000' })]
  };
  const direct = makeFixture(fixtureOptions);
  const directBefore = snapshotWrites(direct);
  assert.throws(
    () => direct.context.linkSeriesKeyAfterTitleEdit_('old', 'new', 'new'),
    /inactive or different master/
  );
  assert.equal(snapshotWrites(direct), directBefore);

  const onEdit = makeFixture(fixtureOptions);
  onEdit.catalogSheet.rows[1][8] = 'new';
  const before = snapshotWrites(onEdit);
  assert.throws(
    () => triggerLibraryEdit(onEdit, { range: onEdit.catalogSheet.getRange(2, 9, 1, 1) }),
    /inactive or different master/
  );
  assert.equal(onEdit.catalogSheet.rows[1][23], 'old');
  assert.equal(snapshotWrites(onEdit), before, 'title-link preflight makes no catalog or registry writes');
  assert.equal(rowsWithoutHeaders(onEdit.aliasSheet).length, 2);
  assert.deepEqual(onEdit.lockCounts(), { acquired: 1, released: 1 });
}

function testA1OnEditReturnsBeforeRegistryReads() {
  const fixture = makeFixture();
  fixture.context.isSeriesRegistryV2Active_ = () => { throw new Error('A1 should not load registry'); };
  const range = {
    getSheet: () => ({ getName: () => '目録' }),
    getA1Notation: () => 'A1'
  };
  assert.doesNotThrow(() => triggerLibraryEdit(fixture, { range }));
  assert.deepEqual(fixture.lockCounts(), { acquired: 0, released: 0 });
}

function testImportRepairsBlankExtraKeyToTheExistingSeriesId() {
  const seriesId = 'extra-existing-id';
  const fixture = makeFixture({
    masters: [makeMaster(seriesId, {
      name: 'art', canonical: '__extra__art', media: ['画集', ''], count: 0
    })],
    aliases: [makeAlias('__extra__art', seriesId)],
    books: [makeBook('art', '', {
      uuid: '307908e3-c9e3-4e91-9750-68d30a9e84a6'
    })]
  });
  const result = fixture.context.refreshSeriesKeyAutoForImport_(fixture.catalogSheet);
  assert.equal(fixture.catalogSheet.rows[1][23], '__extra__art');
  assert.equal(result.registry.mastersAdded, 0);
  assert.equal(result.cleanup.deletedMasters, 0);
  assert.deepEqual(rowsWithoutHeaders(fixture.masterSheet).map(row => row[0]), [seriesId]);
  assert.equal(rowsWithoutHeaders(fixture.aliasSheet)[0][1], seriesId);
  assert.deepEqual(rowsWithoutHeaders(fixture.masterSheet)[0].slice(11, 13), ['画集', '']);
}

function testBlankTitleWithNormalAndExtraOwnersFailsClosedAsAmbiguous() {
  const fixture = makeFixture({
    masters: [
      makeMaster('normal-art', { canonical: 'art' }),
      makeMaster('extra-art', { canonical: '__extra__art', media: ['画集', ''] })
    ],
    aliases: [makeAlias('art', 'normal-art'), makeAlias('__extra__art', 'extra-art')],
    books: [makeBook('art', '', { uuid: '307908e3-c9e3-4e91-9750-68d30a9e84a6' })]
  });
  const before = snapshotWrites(fixture);
  assert.throws(
    () => fixture.context.refreshSeriesKeyAutoForImport_(fixture.catalogSheet),
    /Ambiguous series classification for title: art/
  );
  assert.equal(snapshotWrites(fixture), before);
  assert.deepEqual(rowsWithoutHeaders(fixture.masterSheet).map(row => row[0]), ['normal-art', 'extra-art']);
}

function testEmptyTitleRowsDoNotBlockUnrelatedOrphanDeletion() {
  const fixture = makeFixture({
    masters: [
      makeMaster('live', { canonical: 'live', count: 1 }),
      makeMaster('orphan', { canonical: 'orphan', count: 0 })
    ],
    aliases: [makeAlias('live', 'live', { count: 1 }), makeAlias('orphan', 'orphan')],
    books: [makeBook('', ''), makeBook('Live book', 'live')]
  });
  const usage = fixture.context.loadSeriesRegistryLookup_().catalogUsage;
  assert.equal(usage.unresolved.length, 0, 'blank rows and deleted titles are not unresolved books');
  const result = fixture.context.cleanupSeriesRegistryLifecycleCore_();
  assert.equal(result.deletedMasters, 1);
  assert.equal(rowsWithoutHeaders(fixture.masterSheet).some(row => row[0] === 'orphan'), false);
  assert.equal(rowsWithoutHeaders(fixture.masterSheet).some(row => row[0] === 'live'), true);
}

function testLifecycleRehomeTransfersMissingGenreAndMediaSlots() {
  const fixture = makeFixture({
    masters: [
      makeMaster('source', {
        canonical: 'sample',
        genres: ['物語', '', '', '', ''],
        media: ['', '電子書籍']
      }),
      makeMaster('target-extra', {
        canonical: '__extra__sample',
        genres: ['', '', '', '', ''],
        media: ['', '']
      })
    ],
    aliases: [makeAlias('sample', 'source'), makeAlias('__extra__sample', 'target-extra')],
    books: [makeBook('sample', '__extra__sample', { genre: '画集' })]
  });
  const result = fixture.context.cleanupSeriesRegistryLifecycleCore_();
  assert.equal(result.deletedMasters, 1);
  assert.equal(result.rehomedAliases, 1);
  assert.equal(result.metadataSlotsMerged, 2);
  const target = rowsWithoutHeaders(fixture.masterSheet)[0];
  assert.equal(target[0], 'target-extra');
  assert.deepEqual(target.slice(2, 7), ['物語', '', '', '', '']);
  assert.deepEqual(target.slice(11, 13), ['', '電子書籍']);
}

function testMetadataConflictPreservesMergeSourceButAllowsPlainOrphanDeletion() {
  const fixture = makeFixture({
    masters: [
      makeMaster('source-conflict', { canonical: 'art', genres: ['物語', '', '', '', ''] }),
      makeMaster('target-extra', { canonical: '__extra__art', genres: ['ギャグ', '', '', '', ''] }),
      makeMaster('unrelated-orphan', { canonical: 'unrelated' })
    ],
    aliases: [
      makeAlias('art', 'source-conflict'),
      makeAlias('__extra__art', 'target-extra'),
      makeAlias('unrelated', 'unrelated-orphan')
    ],
    books: [makeBook('art', '__extra__art')]
  });
  const result = fixture.context.cleanupSeriesRegistryLifecycleCore_();
  assert.equal(result.deletedMasters, 1, 'a plain orphan without a destination still follows lifecycle cleanup');
  assert.equal(rowsWithoutHeaders(fixture.masterSheet).some(row => row[0] === 'source-conflict'), true);
  assert.equal(rowsWithoutHeaders(fixture.aliasSheet).some(row => row[0] === 'art' && row[1] === 'source-conflict'), true);
  assert.equal(rowsWithoutHeaders(fixture.masterSheet).find(row => row[0] === 'target-extra')[2], 'ギャグ');
  assert.ok(result.metadataBlockers.some(blocker => blocker.includes('column C')));
}

function testConflictingMetadataFromMultipleSourcesBlocksAllLifecycleRehomes() {
  const fixture = makeFixture({
    masters: [
      makeMaster('source-art', { canonical: 'art', genres: ['物語', '', '', '', ''] }),
      makeMaster('source-artist', { canonical: 'artist', genres: ['ギャグ', '', '', '', ''] }),
      makeMaster('target-extra', { canonical: '__extra__art' })
    ],
    aliases: [
      makeAlias('art', 'source-art'),
      makeAlias('artist', 'source-artist'),
      makeAlias('__extra__art', 'target-extra'),
      makeAlias('__extra__artist', 'target-extra')
    ],
    books: [makeBook('art', '__extra__art')]
  });
  const before = snapshotWrites(fixture);
  const masterWritesBefore = fixture.masterSheet.writes;
  const aliasWritesBefore = fixture.aliasSheet.writes;
  const result = fixture.context.cleanupSeriesRegistryLifecycleCore_();
  assert.equal(snapshotWrites(fixture), before + 1, 'only the verified review hold batch is written');
  assert.equal(fixture.masterSheet.writes, masterWritesBefore);
  assert.equal(fixture.aliasSheet.writes, aliasWritesBefore);
  assert.equal(result.deletedMasters, 0);
  assert.equal(result.rehomedAliases, 0);
  assert.ok(result.metadataBlockers.some(blocker => blocker.includes('column C')));
  assert.equal(metadataMergeHoldRows(fixture).length, 2);
  assert.deepEqual(
    rowsWithoutHeaders(fixture.aliasSheet).filter(row => ['art', 'artist'].includes(row[0])).map(row => row[1]),
    ['source-art', 'source-artist']
  );
}

function testMetadataReadbackFailureKeepsLifecycleSourceAndAlias() {
  const fixture = makeFixture({
    masters: [
      makeMaster('source', {
        canonical: 'sample',
        genres: ['物語', '', '', '', ''],
        media: ['', '電子書籍']
      }),
      makeMaster('target-extra', { canonical: '__extra__sample' })
    ],
    aliases: [makeAlias('sample', 'source'), makeAlias('__extra__sample', 'target-extra')],
    books: [makeBook('sample', '__extra__sample')]
  });
  let destinationMetadataWritten = false;
  fixture.masterSheet.afterWrite = range => {
    if (range.row === 3 && range.column >= 3 && range.column <= 13) {
      destinationMetadataWritten = true;
    }
  };
  fixture.masterSheet.beforeRead = range => {
    if (destinationMetadataWritten && range.row === 3 && range.column === 3) {
      throw new Error('simulated readback failure');
    }
  };
  const result = fixture.context.cleanupSeriesRegistryLifecycleCore_();
  assert.equal(result.deletedMasters, 0);
  assert.equal(result.rehomedAliases, 0);
  assert.equal(result.metadataSlotsMerged, 0);
  assert.equal(result.metadataSlotsWritten, 2, 'destination fills are reported when readback fails');
  assert.ok(result.metadataBlockers.some(blocker => blocker.includes('readback failed')));
  assert.equal(rowsWithoutHeaders(fixture.masterSheet).some(row => row[0] === 'source'), true);
  assert.equal(rowsWithoutHeaders(fixture.aliasSheet).find(row => row[0] === 'sample')[1], 'source');
  assert.equal(fixture.masterSheet.rows[2][2], '物語');
}

function testMetadataSnapshotChangeBlocksBeforeAnyMergeWrite() {
  const fixture = makeFixture({
    masters: [
      makeMaster('source', { canonical: 'sample', genres: ['物語', '', '', '', ''] }),
      makeMaster('target-extra', { canonical: '__extra__sample' })
    ],
    aliases: [makeAlias('sample', 'source'), makeAlias('__extra__sample', 'target-extra')],
    books: [makeBook('sample', '__extra__sample')]
  });
  const registry = fixture.context.loadSeriesRegistryLookup_();
  const plan = fixture.context.buildSeriesRegistryMetadataMergePlan_(registry, [{
    sourceSeriesId: 'source',
    destinationSeriesId: 'target-extra'
  }]);
  assert.equal(plan.blockers.length, 0);

  const writesBeforeApply = snapshotWrites(fixture);
  fixture.masterSheet.rows[2][2] = 'manual concurrent edit';
  const result = fixture.context.applySeriesRegistryMetadataMergePlan_(registry, plan);
  assert.equal(result.ok, false);
  assert.ok(result.blockers.some(blocker => blocker.includes('metadata changed before merge for series target-extra')));
  assert.equal(snapshotWrites(fixture), writesBeforeApply, 'stale metadata is detected before any merge writes');
  assert.equal(fixture.masterSheet.rows[1][2], '物語', 'source metadata remains intact');
  assert.equal(fixture.masterSheet.rows[2][2], 'manual concurrent edit', 'concurrent destination edit is preserved');
  assert.equal(rowsWithoutHeaders(fixture.aliasSheet).find(row => row[0] === 'sample')[1], 'source');
}

function testFilteredRegistryAppendsPreserveFiltersAndTemplate() {
  const fixture = makeFixture({
    masters: [makeMaster('existing', { canonical: 'existing', count: 1 })],
    aliases: [makeAlias('existing', 'existing', { count: 1 })],
    books: [makeBook('existing', 'existing'), makeBook('new one', 'new one'), makeBook('new two', 'new two')],
    masterCapacity: 2,
    aliasCapacity: 2
  });
  const masterFilter = { range: 'A1:M2', criteria: { 9: ['ACTIVE'] }, excludesBlank: true };
  const aliasFilter = { range: 'A1:F2', criteria: { 3: ['FIXTURE'] }, excludesBlank: true };
  fixture.masterSheet.filter = masterFilter;
  fixture.aliasSheet.filter = aliasFilter;
  fixture.masterSheet.formats.set('validation:2:9', 'ACTIVE/INACTIVE/MERGED');
  fixture.masterSheet.formats.set('number:2:10', 'yyyy/mm/dd');
  const result = fixture.context.refreshSeriesKeyAutoForImport_(fixture.catalogSheet);
  assert.equal(result.stable, true);
  assert.equal(result.registry.mastersAdded, 2);
  assert.equal(result.registry.aliasesAdded, 2);
  assert.equal(fixture.masterSheet.filter, masterFilter);
  assert.equal(fixture.aliasSheet.filter, aliasFilter);
  assert.equal(fixture.masterSheet.formats.get('validation:4:9'), 'ACTIVE/INACTIVE/MERGED');
  assert.equal(fixture.masterSheet.formats.get('number:3:10'), 'yyyy/mm/dd');
  assert.equal(fixture.masterSheet.insertedRows, 2);
  assert.equal(fixture.aliasSheet.insertedRows, 2);
}

function testManualOverrideKeepsSourcesAndMetadataThroughImport() {
  const fixture = makePendingManualMergeFixture({ includeOrdinaryOrphan: true });
  fixture.catalogSheet.notes.set('2:24', '人間のメモ');
  const masterMetadata = fixture.masterSheet.rows.map(row => row.slice(0, 7));
  fixture.masterSheet.beforeWrite = range => {
    if ((range.column >= 3 && range.column <= 7) || range.column >= 12) throw new Error('manual edit must not transfer metadata');
  };
  triggerManualXEdit(fixture, 2);
  assert.equal(fixture.catalogSheet.getRange(2, 24).getNote(), '人間のメモ\n[library.series-key:v1:MANUAL]');
  assert.equal(fixture.masterSheet.rows.length, masterMetadata.length);
  assert.equal(metadataMergeHoldRows(fixture).length, 0);
  assert.equal(rowsWithoutHeaders(fixture.aliasSheet).find(row => row[0] === 'automatic')[1], 'source-automatic');
  assert.deepEqual(fixture.masterSheet.rows.map(row => row.slice(0, 7)), masterMetadata);
  fixture.masterSheet.beforeWrite = null;
  fixture.context.refreshSeriesKeyAutoForImport_(fixture.catalogSheet);
  assert.equal(fixture.catalogSheet.rows[1][23], 'target');
  assert.equal(rowsWithoutHeaders(fixture.masterSheet).some(row => row[0] === 'source-automatic'), true);
  assert.equal(rowsWithoutHeaders(fixture.aliasSheet).find(row => row[0] === 'automatic')[1], 'source-automatic');
  assert.equal(rowsWithoutHeaders(fixture.masterSheet).some(row => row[0] === 'unrelated-orphan'), false,
    'ordinary proven orphan cleanup remains compatible');
  assert.equal(metadataMergeHoldRows(fixture).length, 0);
}

function testManualXEqualToAutoSurvivesTitleAndClassificationChanges() {
  const fixture = makeFixture({
    masters: [makeMaster('automatic-id', { canonical: 'automatic', genres: ['物語', '', '', '', ''] })],
    aliases: [makeAlias('automatic', 'automatic-id')],
    books: [makeBook('automatic 1', 'automatic', { uuid: '307908e3-c9e3-4e91-9750-68d30a9e84a6' })]
  });
  triggerManualXEdit(fixture, 2);
  assert.equal(fixture.context.hasSeriesKeyManualNote_(fixture.catalogSheet.getRange(2, 24).getNote()), true);
  fixture.catalogSheet.rows[1][8] = 'Different title 2';
  triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 9) });
  assert.equal(fixture.catalogSheet.rows[1][23], 'automatic');
  fixture.masterSheet.rows[1][11] = '設定資料集';
  triggerLibraryEdit(fixture, { range: fixture.masterSheet.getRange(2, 12) });
  assert.equal(fixture.catalogSheet.rows[1][23], 'automatic');
  assert.equal(fixture.catalogSheet.rows[1][21], '307908e3-c9e3-4e91-9750-68d30a9e84a6');
  assert.equal(rowsWithoutHeaders(fixture.aliasSheet).some(row => row[0] === 'different title'), false);
}

function testManualXMultiColumnPasteAndClearRestoreAutomatic() {
  const fixture = makeFixture({
    masters: [makeMaster('automatic-id', { canonical: 'automatic' }), makeMaster('target-id', { canonical: 'target' })],
    aliases: [makeAlias('automatic', 'automatic-id'), makeAlias('target', 'target-id')],
    books: [makeBook('Changed title 1', ' TaRget '), makeBook('automatic 2', '')],
    manualRows: [3]
  });
  fixture.catalogSheet.notes.set('3:24', '残すメモ\n[library.series-key:v1:MANUAL]');
  triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 9, 2, 16) });
  assert.equal(fixture.catalogSheet.rows[1][23], ' TaRget ', 'handwritten X is retained exactly');
  assert.equal(fixture.catalogSheet.rows[2][23], 'automatic');
  assert.equal(fixture.catalogSheet.getRange(3, 24).getNote(), '残すメモ');
  assert.equal(rowsWithoutHeaders(fixture.aliasSheet).some(row => row[0] === 'changed title'), false);
}

function testManualXIsCapturedBeforeLockFailureAndClearIsDurable() {
  const fixture = makeFixture({
    masters: [makeMaster('automatic-id', { canonical: 'automatic' }), makeMaster('target-id', { canonical: 'target' })],
    aliases: [makeAlias('automatic', 'automatic-id'), makeAlias('target', 'target-id')],
    books: [makeBook('automatic 1', ' TaRget ')],
    manualRows: []
  });
  fixture.setLockAvailable(false);
  assert.equal(triggerManualXEdit(fixture, 2).busy, true);
  assert.equal(fixture.context.hasSeriesKeyManualNote_(fixture.catalogSheet.getRange(2, 24).getNote()), true);
  fixture.setLockAvailable(true);
  fixture.context.refreshSeriesKeyAutoForImport_(fixture.catalogSheet);
  assert.equal(fixture.catalogSheet.rows[1][23], ' TaRget ');
  fixture.catalogSheet.rows[1][23] = '';
  fixture.setLockAvailable(false);
  assert.equal(triggerManualXEdit(fixture, 2).busy, true);
  assert.equal(fixture.context.hasSeriesKeyManualNote_(fixture.catalogSheet.getRange(2, 24).getNote()), false);
  fixture.setLockAvailable(true);
  fixture.context.refreshSeriesKeyAutoForImport_(fixture.catalogSheet);
  assert.equal(fixture.catalogSheet.rows[1][23], 'automatic');
}

function testUnknownManualKeySkipsAmbiguousTitleAndRegistersSafely() {
  const fixture = makeFixture({
    masters: [makeMaster('normal', { canonical: 'same' }), makeMaster('extra', { canonical: '__extra__same', media: ['設定資料集', ''] })],
    aliases: [makeAlias('same', 'normal'), makeAlias('__extra__same', 'extra')],
    books: [makeBook('same 1', 'Human selected series')]
  });
  triggerManualXEdit(fixture, 2);
  const manualId = fixture.context.resolveSeriesRegistryKey_('Human selected series').seriesId;
  fixture.context.refreshSeriesKeyAutoForImport_(fixture.catalogSheet);
  assert.equal(fixture.catalogSheet.rows[1][23], 'Human selected series');
  assert.equal(fixture.context.resolveSeriesRegistryKey_('Human selected series').seriesId, manualId);
  assert.equal(fixture.context.resolveSeriesRegistryKey_('same').seriesId, 'normal');
  assert.equal(fixture.context.resolveSeriesRegistryKey_('__extra__same').seriesId, 'extra');

  const owned = makeFixture({
    masters: [makeMaster('retired', { canonical: 'blocked', status: 'INACTIVE' })],
    aliases: [makeAlias('blocked', 'retired')],
    books: [makeBook('unrelated title', 'blocked', { uuid: '307908e3-c9e3-4e91-9750-68d30a9e84a6' })]
  });
  const before = snapshotWrites(owned);
  assert.throws(() => triggerManualXEdit(owned, 2), /owned by an inactive or different master/);
  assert.equal(snapshotWrites(owned), before, 'invalid manual target does not alter registry or catalog values');
  assert.equal(owned.catalogSheet.rows[1][23], 'blocked');
  assert.equal(owned.context.hasSeriesKeyManualNote_(owned.catalogSheet.getRange(2, 24).getNote()), true);
}

function testManualNormalToExtraSameBaseKeepsAutomaticOwnerForClear() {
  const fixture = makeFixture({
    masters: [
      makeMaster('normal', { canonical: 'same', genres: ['物語', '題材', '', '', ''] }),
      makeMaster('extra', { canonical: '__extra__same', media: ['設定資料集', ''] })
    ],
    aliases: [makeAlias('same', 'normal'), makeAlias('__extra__same', 'extra')],
    books: [makeBook('same 1', '__extra__same')],
    manualRows: [2]
  });
  const beforeMetadata = fixture.masterSheet.rows.slice(1).map(row => row.slice(2, 7));
  const result = fixture.context.refreshSeriesKeyAutoForImport_(fixture.catalogSheet);
  assert.equal(result.cleanup.protectedByManualOverride, 1);
  assert.equal(result.cleanup.deletedMasters, 0);
  assert.equal(result.cleanup.rehomedAliases, 0);
  assert.equal(fixture.context.resolveSeriesRegistryKey_('same').seriesId, 'normal');
  assert.equal(fixture.context.resolveSeriesRegistryKey_('__extra__same').seriesId, 'extra');
  assert.deepEqual(fixture.masterSheet.rows.slice(1).map(row => row.slice(2, 7)), beforeMetadata);
  assert.equal(fixture.catalogSheet.rows[1][23], '__extra__same');
  fixture.catalogSheet.rows[1][23] = '';
  triggerManualXEdit(fixture, 2);
  assert.equal(fixture.catalogSheet.rows[1][23], 'same');
  assert.equal(fixture.context.resolveSeriesRegistryKey_('same').seriesId, 'normal');
}

function testKnownManualSeedIsBoundedAndPreflightsAllExpectedValues() {
  const fixture = makeFixture({ books: [makeBook('one', 'One'), makeBook('two', 'Two')] });
  fixture.catalogSheet.notes.set('2:24', '大切なメモ');
  assert.throws(() => fixture.context.markKnownManualSeriesKeyRows_(fixture.catalogSheet,
    [{ row: 2, key: 'One' }, { row: 3, key: 'changed' }]), /changed at row 3/);
  assert.equal(fixture.catalogSheet.noteWrites || 0, 0);
  fixture.context.markKnownManualSeriesKeyRows_(fixture.catalogSheet, [{ row: 2, key: 'One' }, { row: 3, key: 'Two' }]);
  assert.equal(fixture.catalogSheet.getRange(2, 24).getNote(), '大切なメモ\n[library.series-key:v1:MANUAL]');
  const writes = fixture.catalogSheet.noteWrites;
  fixture.context.markKnownManualSeriesKeyRows_(fixture.catalogSheet, [{ row: 2, key: 'One' }, { row: 3, key: 'Two' }]);
  assert.equal(fixture.catalogSheet.noteWrites, writes, 'known manual seed is idempotent');
}

function testAutomaticWriteSkipsNewManualOverrideAndChangedSource() {
  const fixture = makeFixture({
    masters: [makeMaster('one', { canonical: 'one' }), makeMaster('two', { canonical: 'two' }), makeMaster('three', { canonical: 'three' })],
    aliases: [makeAlias('one', 'one'), makeAlias('two', 'two'), makeAlias('three', 'three')],
    books: [makeBook('one', 'old one'), makeBook('two', 'old two'), makeBook('three', 'old three')]
  });
  const plan = fixture.context.buildSeriesKeyAutoSheetPlan_(fixture.catalogSheet, 2, 3, new Map());
  fixture.catalogSheet.rows[1][23] = 'human key';
  fixture.catalogSheet.notes.set('2:24', '[library.series-key:v1:MANUAL]');
  fixture.catalogSheet.rows[2][23] = 'new source';
  fixture.context.writeSeriesKeyAutoRepairPlan_(fixture.catalogSheet, 2, plan);
  assert.deepEqual(fixture.catalogSheet.rows.slice(1).map(row => row[23]), ['human key', 'new source', 'three']);
  assert.deepEqual(Array.from(plan.changedIndices), [2]);
  assert.equal(plan.changed, 1);
}

function testLaterManualXSkipsTitleAliasLinksAndRollback() {
  for (const manualKey of ['target', 'unknown manual target']) {
    const fixture = makeFixture({
      masters: [makeMaster('source', { canonical: 'source' }), makeMaster('target', { canonical: 'target' })],
      aliases: [makeAlias('source', 'source'), makeAlias('target', 'target')],
      books: [makeBook('renamed 1', 'source')]
    });
    const original = fixture.context.preflightSeriesKeyAutoRange_;
    let injected = false;
    fixture.context.preflightSeriesKeyAutoRange_ = (...args) => {
      if (!injected) {
        injected = true;
        fixture.catalogSheet.rows[1][23] = manualKey;
        fixture.context.markSeriesKeyManualOnEdit_({ range: fixture.catalogSheet.getRange(2, 24) });
      }
      return original(...args);
    };
    triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 9) });
    assert.equal(fixture.catalogSheet.rows[1][23], manualKey);
    assert.equal(rowsWithoutHeaders(fixture.aliasSheet).some(row => row[0] === manualKey && row[1] === 'source'), false);
    triggerManualXEdit(fixture, 2);
    assert.equal(fixture.catalogSheet.rows[1][23], manualKey);
    assert.notEqual(fixture.context.resolveSeriesRegistryKey_(manualKey).seriesId, 'source');
    assert.equal(rowsWithoutHeaders(fixture.aliasSheet).find(row => row[0] === 'source')[1], 'source');
  }
}

function testTitleConflictRollbackRechecksLatestManualX() {
  const fixture = makeFixture({
    masters: [makeMaster('source', { canonical: 'source' }), makeMaster('target', { canonical: 'target' })],
    aliases: [makeAlias('source', 'source'), makeAlias('target', 'target')],
    books: [makeBook('target 1', 'target')]
  });
  const original = fixture.context.linkSeriesKeyAfterTitleEdit_;
  fixture.context.linkSeriesKeyAfterTitleEdit_ = (...args) => {
    const result = original(...args);
    fixture.catalogSheet.rows[1][23] = 'latest manual';
    fixture.context.markSeriesKeyManualOnEdit_({ range: fixture.catalogSheet.getRange(2, 24) });
    return result;
  };
  fixture.context.syncSeriesRegistryAfterTitleEdit_(fixture.catalogSheet, 2, 1, [['source']]);
  assert.equal(fixture.catalogSheet.rows[1][23], 'latest manual');
  assert.equal(fixture.context.hasSeriesKeyManualNote_(fixture.catalogSheet.getRange(2, 24).getNote()), true);
}

function testExplicitClearPendingRecoversAmbiguousBaseAfterLockFailure() {
  const fixture = makeFixture({
    masters: [
      makeMaster('normal', { canonical: 'same', genres: ['物語', '題材', '', '', ''] }),
      makeMaster('extra', { canonical: '__extra__same', media: ['設定資料集', ''] })
    ],
    aliases: [makeAlias('same', 'normal'), makeAlias('__extra__same', 'extra')],
    books: [makeBook('same 1', '__extra__same')],
    manualRows: [2]
  });
  fixture.catalogSheet.notes.set('2:24', '残すメモ\n[library.series-key:v1:MANUAL]');
  fixture.catalogSheet.rows[1][23] = '';
  fixture.setLockAvailable(false);
  assert.equal(triggerManualXEdit(fixture, 2).busy, true);
  assert.equal(fixture.context.hasSeriesKeyManualNote_(fixture.catalogSheet.getRange(2, 24).getNote()), false);
  assert.equal(fixture.context.hasSeriesKeyAutoResetNote_(fixture.catalogSheet.getRange(2, 24).getNote()), true);
  fixture.setLockAvailable(true);
  fixture.context.refreshSeriesKeyAutoForImport_(fixture.catalogSheet);
  assert.equal(fixture.catalogSheet.rows[1][23], 'same');
  assert.equal(fixture.catalogSheet.getRange(2, 24).getNote(), '残すメモ');
  assert.equal(fixture.context.resolveSeriesRegistryKey_('same').seriesId, 'normal');
}

const editUuid = index => `123e4567-e89b-42d3-a456-${String(index).padStart(12, '0')}`;
function retryQueuedEdits(fixture) {
  const trigger = fixture.triggers.find(trigger => trigger.getHandlerFunction() === 'retryLibraryEdits_');
  assert.ok(trigger, 'one-shot retry is installed');
  return fixture.context.retryLibraryEdits_({ triggerUid: trigger.getUniqueId() });
}

function testSimpleTriggerDoesNoRegistryScanOrLockWait() {
  const fixture = makeFixture({ books: [makeBook('one', 'Manual selection', { uuid: editUuid(1) })] });
  let cache = 0;
  fixture.context.clearLibrarySearchCache_ = () => cache++;
  fixture.context.isSeriesRegistryV2Active_ = () => { throw Error('simple trigger registry read'); };
  fixture.context.ensureBookUuidsForEditedRange_ = () => { throw Error('simple trigger full UUID scan'); };
  fixture.context.onEdit({ range: fixture.catalogSheet.getRange(2, 24), value: 'Manual selection' });
  assert.equal(fixture.context.hasSeriesKeyManualNote_(fixture.catalogSheet.getRange(2, 24).getNote()), true);
  assert.equal(cache, 1);
  assert.deepEqual(fixture.lockCounts(), { acquired: 0, released: 0 });
  assert.equal(fixture.context.readLibraryEditQueue_().length, 0, 'installed handler owns durable sync capture');
  assert.equal(fixture.catalogSheet.writes, 0);
}

function testInstalledBusyEditQueuesAndRecoversWithoutAnActiveSpreadsheet() {
  const fixture = makeFixture({
    masters: [makeMaster('chosen', { canonical: 'chosen', count: 0 })], aliases: [makeAlias('chosen', 'chosen')],
    books: [makeBook('A varied title', 'chosen', { uuid: editUuid(1) })]
  });
  let cache = 0;
  fixture.context.clearLibrarySearchCache_ = () => cache++;
  fixture.setLockAvailable(false);
  assert.equal(triggerManualXEdit(fixture, 2).busy, true);
  assert.equal(fixture.context.readLibraryEditQueue_().length, 1);
  assert.equal(fixture.masterSheet.rows[1][7], 0);
  assert.ok(cache >= 2, 'cache is invalidated without acquiring the registry lock');
  fixture.context.SpreadsheetApp.getActive = () => { throw Error('retry must not use active spreadsheet'); };
  fixture.context.SpreadsheetApp.getActiveSpreadsheet = () => fixture.spreadsheet;
  retryQueuedEdits(fixture);
  assert.equal(fixture.context.readLibraryEditQueue_()[0].data.attempts, 0, 'lock contention is not a processing failure');
  fixture.setLockAvailable(true);
  assert.equal(retryQueuedEdits(fixture).pending, 0);
  assert.equal(fixture.masterSheet.rows[1][7], 1);
  retryQueuedEdits(fixture); // The final empty successor removes itself.
  assert.equal(fixture.triggers.length, 0);
  assert.equal(fixture.catalogSheet.rows[1][23], 'chosen');
}

function testNewEnqueueSurvivesSuccessfulSnapshotConsumption() {
  const fixture = makeFixture({ books: [
    makeBook('One title', 'Group A', { uuid: editUuid(1) }),
    makeBook('Two title', 'Group B', { uuid: editUuid(2) })
  ] });
  fixture.setLockAvailable(false);
  triggerManualXEdit(fixture, 2);
  fixture.setLockAvailable(true);
  const original = fixture.context.syncSeriesRegistryAfterManualKeyEdit_;
  let captured = false;
  fixture.context.syncSeriesRegistryAfterManualKeyEdit_ = (...args) => {
    if (!captured) {
      captured = true;
      fixture.context.captureLibraryEdit_({ range: fixture.catalogSheet.getRange(3, 24) });
    }
    return original(...args);
  };
  assert.equal(retryQueuedEdits(fixture).pending, 1);
  assert.equal(fixture.context.readLibraryEditQueue_()[0].data.rows[0].uuid, editUuid(2));
  assert.equal(retryQueuedEdits(fixture).pending, 0);
  assert.notEqual(fixture.context.resolveSeriesRegistryKey_('Group A').seriesId,
    fixture.context.resolveSeriesRegistryKey_('Group B').seriesId);
}

function testQueuedTitlesFollowUuidThroughSortAndUseEarliestOldKey() {
  const fixture = makeFixture({
    masters: [makeMaster('old-owner', { canonical: 'old' }), makeMaster('other-owner', { canonical: 'other' })],
    aliases: [makeAlias('old', 'old-owner'), makeAlias('other', 'other-owner')],
    books: [makeBook('First correction 1', 'old', { uuid: editUuid(1) }), makeBook('Other title', 'other', { uuid: editUuid(2) })]
  });
  fixture.setLockAvailable(false);
  triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 9) });
  fixture.catalogSheet.rows[1][8] = 'Latest correction 2';
  triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 9) });
  [fixture.catalogSheet.rows[1], fixture.catalogSheet.rows[2]] = [fixture.catalogSheet.rows[2], fixture.catalogSheet.rows[1]];
  fixture.setLockAvailable(true);
  assert.equal(retryQueuedEdits(fixture).pending, 0);
  assert.equal(fixture.catalogSheet.rows[2][23], 'latest correction');
  assert.equal(fixture.catalogSheet.rows[1][23], 'other');
  assert.equal(fixture.context.resolveSeriesRegistryKey_('latest correction').seriesId, 'old-owner');
  assert.equal(fixture.context.resolveSeriesRegistryKey_('old').seriesId, 'old-owner');
  assert.equal(fixture.context.resolveSeriesRegistryKey_('first correction'), null, 'stale title text is never replayed');
}

function testQueuedTitleReadsLaterManualNoteInsteadOfReplayingTitleIntent() {
  const fixture = makeFixture({
    masters: [makeMaster('old-owner', { canonical: 'old' }), makeMaster('new-owner', { canonical: 'manual' })],
    aliases: [makeAlias('old', 'old-owner'), makeAlias('manual', 'new-owner')],
    books: [makeBook('Rename 1', 'old', { uuid: editUuid(1) })]
  });
  fixture.setLockAvailable(false);
  triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 9) });
  fixture.catalogSheet.rows[1][23] = 'manual';
  fixture.context.markSeriesKeyManualOnEdit_({ range: fixture.catalogSheet.getRange(2, 24) });
  fixture.setLockAvailable(true);
  retryQueuedEdits(fixture);
  assert.equal(fixture.catalogSheet.rows[1][23], 'manual');
  assert.equal(fixture.context.resolveSeriesRegistryKey_('rename'), null);
  assert.equal(fixture.context.resolveSeriesRegistryKey_('old').seriesId, 'old-owner');
}

function testQueuedMultiColumnManualPasteAndClearUseLatestNotes() {
  const fixture = makeFixture({
    masters: [makeMaster('auto', { canonical: 'automatic' }), makeMaster('target', { canonical: 'target' })],
    aliases: [makeAlias('automatic', 'auto'), makeAlias('target', 'target')],
    books: [makeBook('Different title', ' TaRget ', { uuid: editUuid(1) }), makeBook('automatic 2', '', { uuid: editUuid(2) })],
    manualRows: [3]
  });
  fixture.catalogSheet.notes.set('3:24', '残すメモ\n[library.series-key:v1:MANUAL]');
  fixture.setLockAvailable(false);
  const event = { range: fixture.catalogSheet.getRange(2, 9, 2, 16) };
  assert.equal(triggerLibraryEdit(fixture, event).busy, true);
  assert.equal(fixture.context.hasSeriesKeyManualNote_(fixture.catalogSheet.getRange(2, 24).getNote()), true);
  fixture.setLockAvailable(true);
  retryQueuedEdits(fixture);
  // A late duplicate simple event has no cell value for this multi-cell edit.
  fixture.context.onEdit(event);
  assert.equal(fixture.catalogSheet.rows[1][23], ' TaRget ');
  assert.equal(fixture.catalogSheet.rows[2][23], 'automatic');
  assert.equal(fixture.catalogSheet.getRange(3, 24).getNote(), '残すメモ');
  assert.equal(fixture.context.resolveSeriesRegistryKey_('different title'), null);
}

function testLateSingleCellClearEventCannotMarkDerivedXAsManual() {
  const fixture = makeFixture({
    masters: [makeMaster('auto', { canonical: 'automatic' })], aliases: [makeAlias('automatic', 'auto')],
    books: [makeBook('automatic 1', '', { uuid: editUuid(1) })], manualRows: [2]
  });
  const event = { range: fixture.catalogSheet.getRange(2, 24), oldValue: 'manual' };
  fixture.context.handleLibraryModeEdit_({ ...event, triggerUid: 'installed' });
  fixture.context.onEdit(event);
  assert.equal(fixture.catalogSheet.rows[1][23], 'automatic');
  assert.equal(fixture.context.hasSeriesKeyManualNote_(fixture.catalogSheet.getRange(2, 24).getNote()), false);
  assert.equal(fixture.context.readLibraryEditQueue_().length, 0);
}

function testQueuedBlankUuidAllocationIsUniqueAndRecoverableAfterPartialFailure() {
  const fixture = makeFixture({ books: [makeBook('Unique title', 'Manual group'), makeBook('Other', 'other', { uuid: editUuid(2) })] });
  fixture.setLockAvailable(false);
  triggerManualXEdit(fixture, 2);
  [fixture.catalogSheet.rows[1], fixture.catalogSheet.rows[2]] = [fixture.catalogSheet.rows[2], fixture.catalogSheet.rows[1]];
  fixture.catalogSheet.notes.delete('2:24');
  fixture.catalogSheet.notes.set('3:24', '[library.series-key:v1:MANUAL]');
  fixture.setLockAvailable(true);
  const original = fixture.context.syncSeriesRegistryAfterManualKeyEdit_;
  let fail = true;
  fixture.context.syncSeriesRegistryAfterManualKeyEdit_ = (...args) => {
    if (fail) { fail = false; throw Error('simulated service failure after UUID binding'); }
    return original(...args);
  };
  retryQueuedEdits(fixture);
  const uuid = fixture.catalogSheet.rows[2][21];
  assert.equal(fixture.context.isValidBookUuid_(uuid), true);
  assert.notEqual(uuid, editUuid(2));
  assert.equal(fixture.context.readLibraryEditQueue_()[0].bindings[0], uuid);
  retryQueuedEdits(fixture);
  assert.equal(fixture.context.readLibraryEditQueue_().length, 0);
  assert.equal(fixture.catalogSheet.rows[2][21], uuid, 'retry never reallocates an established UUID');
  assert.equal(fixture.catalogSheet.rows[1][21], editUuid(2));
}

function interruptQueuedUuidWrite(stage) {
  const fixture = makeFixture({ books: [
    makeBook('Original', 'Human group'), makeBook('Other', 'other', { uuid: editUuid(2) })
  ] });
  const sheet = fixture.catalogSheet;
  sheet.notes.set('2:24', '残すメモ');
  fixture.setLockAvailable(false);
  triggerManualXEdit(fixture, 2);
  fixture.setLockAvailable(true);
  sheet[stage] = range => {
    if (range.getColumn() !== 22) return;
    sheet[stage] = null;
    throw Error('interrupted V write');
  };
  assert.match(retryQueuedEdits(fixture).error, /interrupted V write/);
  const [record] = fixture.context.readLibraryEditQueue_();
  assert.equal(record.data.attempts, 1);
  assert.equal(record.bindings[0], '', 'no confirmed binding before V is acknowledged');
  return fixture;
}

function testRetryInterruptedUuidWriteBeforeAndAfterPersistence() {
  for (const stage of ['beforeWrite', 'afterWrite']) {
    const fixture = interruptQueuedUuidWrite(stage);
    const sheet = fixture.catalogSheet;
    const persisted = sheet.rows[1][21];
    assert.equal(fixture.context.isValidBookUuid_(persisted), stage === 'afterWrite');
    if (persisted) sheet.rows[1][8] = 'Renamed after persistence';
    [sheet.rows[1], sheet.rows[2]] = [sheet.rows[2], sheet.rows[1]];
    const note = sheet.getRange(2, 24).getNote();
    sheet.notes.delete('2:24');
    sheet.notes.set('3:24', note);
    assert.equal(retryQueuedEdits(fixture).pending, 0);
    assert.equal(fixture.context.isValidBookUuid_(sheet.rows[2][21]), true);
    if (persisted) assert.equal(sheet.rows[2][21], persisted);
    assert.equal(sheet.rows[1][21], editUuid(2));
    assert.equal(sheet.rows[2][23], 'Human group');
    assert.match(sheet.getRange(3, 24).getNote(), /残すメモ/);
    assert.equal([...fixture.properties.keys()].some(key => key.startsWith('library.edit.pending.v1.')), false);
  }
}

function testInterruptedUuidWriteRejectsAmbiguityAndLegacyBindingLoss() {
  for (const state of ['ambiguous', 'duplicate', 'replacement', 'legacy']) {
    const fixture = interruptQueuedUuidWrite(state === 'duplicate' ? 'afterWrite' : 'beforeWrite');
    const sheet = fixture.catalogSheet;
    const [record] = fixture.context.readLibraryEditQueue_();
    if (state === 'ambiguous') sheet.rows[2][8] = 'Original';
    if (state === 'duplicate') sheet.rows[2][21] = sheet.rows[1][21];
    if (state === 'replacement') sheet.rows[1][21] = editUuid(9);
    if (state === 'legacy') {
      fixture.properties.delete(record.key + '.a0');
      fixture.properties.set(record.key + '.b0', editUuid(8));
    }
    const before = snapshotWrites(fixture);
    assert.match(retryQueuedEdits(fixture).error, /UUID is missing or ambiguous/);
    if (state === 'replacement') {
      assert.throws(() => fixture.context.recoverLibraryEditQueue_(), /UUID changed during allocation/);
      const backupKey = [...fixture.properties.keys()].find(key => key.startsWith('library.edit.backup.v1.'));
      const backup = readQueueBackup(fixture, backupKey);
      assert.equal(backup.properties[record.key + '.a0'], record.allocations[0]);
    }
    assert.equal(snapshotWrites(fixture), before);
    assert.equal(fixture.context.readLibraryEditQueue_().length, 1);
  }
}

function testSuccessiveEditsCanRetryInterruptedUuidAllocation() {
  const fixture = makeFixture({ books: [
    makeBook('Original', 'groupA'), makeBook('Other', 'other', { uuid: editUuid(2) })
  ] });
  const { catalogSheet: sheet, context } = fixture;
  fixture.setLockAvailable(false);
  triggerManualXEdit(fixture, 2);
  sheet.rows[1][23] = 'groupB';
  triggerManualXEdit(fixture, 2);
  fixture.setLockAvailable(true);
  sheet.beforeWrite = range => {
    if (range.getColumn() !== 22) return;
    sheet.beforeWrite = null;
    throw Error('interrupted V write');
  };
  assert.equal(retryQueuedEdits(fixture).pending, 1);
  const assigned = sheet.rows[1][21];
  assert.ok(context.isValidBookUuid_(assigned));
  assert.equal(context.readLibraryEditQueue_()[0].allocations[0], assigned);
  assert.equal(retryQueuedEdits(fixture).pending, 0);
  assert.equal(sheet.rows[1][21], assigned);
  assert.equal(sheet.rows[1][23], 'groupB');
  assert.equal(sheet.rows[2][21], editUuid(2));
}

function testUuidRepairRejectsSortDuringQueueRead() {
  for (const path of ['import', 'range']) {
    const fixture = makeFixture({ books: [
      makeBook('Original', 'group', { uuid: editUuid(1) }), makeBook('Other', 'other')
    ] });
    const { catalogSheet: sheet, context } = fixture;
    fixture.setLockAvailable(false);
    triggerManualXEdit(fixture, 2);
    fixture.setLockAvailable(true);
    const properties = context.PropertiesService.getScriptProperties();
    let sorted = false;
    context.PropertiesService.getScriptProperties = () => ({
      ...properties, getProperties() {
        if (!sorted) {
          [sheet.rows[1], sheet.rows[2]] = [sheet.rows[2], sheet.rows[1]];
          sorted = true;
        }
        return properties.getProperties();
      }
    });
    assert.throws(() => path === 'import' ? context.repairBookUuidsAll_(sheet)
      : context.ensureBookUuidsForEditedRange_(sheet, sheet.getRange(3, 9)), /identity changed before UUID repair/);
    assert.equal(sheet.rows[1][21], '');
    assert.equal(sheet.rows[2][21], editUuid(1));
    assert.equal(retryQueuedEdits(fixture).pending, 0);
    assert.equal(sheet.rows[2][21], editUuid(1));
  }
}

function testUuidRepairRejectsSortOfTwoBlankRowsAtFlush() {
  for (const path of ['import', 'range']) {
    const fixture = interruptQueuedUuidWrite('beforeWrite');
    const { catalogSheet: sheet, context } = fixture;
    sheet.rows[2][21] = '';
    const flush = context.SpreadsheetApp.flush;
    context.SpreadsheetApp.flush = () => {
      context.SpreadsheetApp.flush = flush;
      [sheet.rows[1], sheet.rows[2]] = [sheet.rows[2], sheet.rows[1]];
    };
    assert.throws(() => path === 'import' ? context.repairBookUuidsAll_(sheet)
      : context.ensureBookUuidsForEditedRange_(sheet, sheet.getRange(2, 9)), /identity changed before UUID repair/);
    assert.equal(sheet.rows[1][21], '');
    assert.equal(sheet.rows[2][21], '');
    assert.equal(retryQueuedEdits(fixture).pending, 0);
    assert.equal(sheet.rows[1][21], '');
    assert.ok(context.isValidBookUuid_(sheet.rows[2][21]));
  }
}

function testPendingUuidDuplicateNeverResolvedByRowOrder() {
  for (const path of ['import', 'range']) {
    for (const state of ['proposed', 'bound', 'captured']) {
      const fixture = interruptQueuedUuidWrite('afterWrite');
      const { context, catalogSheet: sheet, properties } = fixture;
      const uuid = sheet.rows[1][21];
      const [record] = context.readLibraryEditQueue_();
      if (state === 'bound') properties.set(record.key + '.b0', uuid);
      if (state === 'captured') {
        properties.delete(record.key + '.a0');
        const data = JSON.parse(properties.get(record.key));
        data.rows[0].uuid = uuid;
        properties.set(record.key, JSON.stringify(data));
      }
      sheet.rows[2][21] = uuid;
      [sheet.rows[1], sheet.rows[2]] = [sheet.rows[2], sheet.rows[1]];
      const before = queueSnapshotProperties(fixture);
      assert.throws(() => path === 'import' ? context.repairBookUuidsAll_(sheet)
        : context.ensureBookUuidsForEditedRange_(sheet, sheet.getRange(3, 9)), /UUID.*重複/);
      assert.deepEqual(queueSnapshotProperties(fixture), before);
      assert.equal(sheet.rows[1][21], uuid);
      assert.equal(sheet.rows[2][21], uuid);
      assert.equal(retryQueuedEdits(fixture).pending, 1);
      sheet.rows[1][21] = editUuid(2);
      assert.equal(retryQueuedEdits(fixture).pending, 0);
      assert.equal(sheet.rows[2][21], uuid);
    }
  }
}

function testUuidRepairBetweenAllocationFailureAndRetry() {
  for (const path of ['import', 'range', 'recovery']) {
    const fixture = interruptQueuedUuidWrite('beforeWrite');
    const { context, catalogSheet: sheet } = fixture;
    const [original] = context.readLibraryEditQueue_();
    const snapshot = queueSnapshotProperties(fixture);
    if (path === 'import') context.repairBookUuidsAll_(sheet);
    if (path === 'range') context.ensureBookUuidsForEditedRange_(sheet, sheet.getRange(2, 9));
    if (path === 'recovery') {
      sheet.afterWrite = range => {
        if (range.getRow() === 2 && range.getColumn() === 22) throw Error('interrupt after UUID repair');
      };
      assert.throws(() => context.recoverLibraryEditQueue_(), /interrupt after UUID repair/);
      sheet.afterWrite = null;
      const backupKey = [...fixture.properties.keys()].find(key => key.startsWith('library.edit.backup.v1.'));
      assert.deepEqual(readQueueBackup(fixture, backupKey).properties, snapshot);
    }
    const assigned = sheet.rows[1][21];
    assert.ok(context.isValidBookUuid_(assigned));
    assert.notEqual(assigned, original.allocations[0]);
    assert.equal(context.readLibraryEditQueue_()[0].allocations[0], assigned);
    sheet.rows[1][8] = 'Renamed after repair';
    const result = path === 'recovery' ? context.recoverLibraryEditQueue_() : retryQueuedEdits(fixture);
    assert.equal(result.pending, 0);
    assert.equal(sheet.rows[1][21], assigned);
    assert.equal(sheet.rows[2][21], editUuid(2));
    assert.equal(sheet.rows[1][23], 'Human group');
    assert.match(sheet.getRange(2, 24).getNote(), /残すメモ/);
  }
}

function testUuidRepairKeepsProposalsSeparateFromEstablishedBindings() {
  const fixture = interruptQueuedUuidWrite('beforeWrite');
  const { context, catalogSheet: sheet, properties } = fixture;
  const [first] = context.readLibraryEditQueue_();
  const duplicate = first.key + '-duplicate';
  const bound = first.key + '-bound';
  properties.set(duplicate, properties.get(first.key));
  properties.set(duplicate + '.a0', editUuid(7));
  properties.set(bound, properties.get(first.key));
  properties.set(bound + '.a0', editUuid(8));
  properties.set(bound + '.b0', editUuid(8));
  context.repairBookUuidsAll_(sheet);
  assert.equal(properties.get(first.key + '.a0'), sheet.rows[1][21]);
  assert.equal(properties.get(duplicate + '.a0'), sheet.rows[1][21]);
  assert.equal(properties.get(bound + '.a0'), editUuid(8));
  assert.equal(properties.get(bound + '.b0'), editUuid(8));
  assert.equal(retryQueuedEdits(fixture).pending, 1);
  assert.equal(context.readLibraryEditQueue_()[0].key, bound);
}

function testUuidRepairDoesNotRepointWrittenOrAmbiguousProposals() {
  for (const state of ['persisted', 'ambiguous', 'replacement', 'concurrent']) {
    const fixture = interruptQueuedUuidWrite(state === 'persisted' ? 'afterWrite' : 'beforeWrite');
    const { context, catalogSheet: sheet, properties } = fixture;
    const [first] = context.readLibraryEditQueue_();
    const allocationKey = first.key + '.a0';
    sheet.rows[2][21] = '';
    if (state === 'persisted') sheet.rows[1][8] = 'Renamed after persistence';
    if (state === 'persisted' || state === 'ambiguous') sheet.rows[2][8] = 'Original';
    if (state === 'replacement') sheet.rows[1][21] = editUuid(9);
    if (state === 'concurrent') {
      const original = context.PropertiesService.getScriptProperties();
      context.PropertiesService.getScriptProperties = () => ({
        ...original, setProperty(key, value) {
          original.setProperty(key, value);
          if (key === allocationKey) sheet.rows[1][21] = editUuid(9);
        }
      });
      assert.throws(() => context.repairBookUuidsAll_(sheet), /identity changed before UUID repair/);
      assert.equal(sheet.rows[1][21], editUuid(9));
    } else {
      context.repairBookUuidsAll_(sheet);
      assert.equal(properties.get(allocationKey), first.allocations[0]);
      assert.notEqual(sheet.rows[2][21], first.allocations[0]);
    }
    assert.equal(retryQueuedEdits(fixture).pending, state === 'persisted' ? 0 : 1);
  }
}

function testAmbiguousBlankUuidRowsFailClosedAndRetainQueue() {
  const fixture = makeFixture({ books: [makeBook('Same title', 'group'), makeBook('Same title', 'group')] });
  const before = snapshotWrites(fixture);
  assert.throws(() => triggerManualXEdit(fixture, 2), /UUID is missing or ambiguous/);
  assert.equal(snapshotWrites(fixture), before);
  assert.equal(fixture.context.readLibraryEditQueue_().length, 1);
}

function testDuplicateValidUuidCannotRebindToAnotherBook() {
  const fixture = makeFixture({ books: [makeBook('One', 'group', { uuid: editUuid(1) }), makeBook('Two', 'group', { uuid: editUuid(1) })] });
  const before = snapshotWrites(fixture);
  assert.throws(() => triggerManualXEdit(fixture, 2), /UUID is missing or ambiguous/);
  assert.equal(snapshotWrites(fixture), before);
  assert.equal(fixture.context.readLibraryEditQueue_().length, 1);
}

function testBulkEditDrainsAtMostFourIdentitiesAndRetainsRemainingTokens() {
  const fixture = makeFixture({ books: Array.from({ length: 9 }, (_, index) =>
    makeBook('Title ' + index, 'Manual group', { uuid: editUuid(index + 1) })) });
  const result = triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 24, 9, 1) });
  assert.equal(result.processed, 4);
  assert.equal(result.pending, 2);
  assert.deepEqual(Array.from(fixture.context.readLibraryEditQueue_(), record => record.data.rows.length), [4, 1]);
  retryQueuedEdits(fixture);
  assert.equal(fixture.context.readLibraryEditQueue_().length, 1);
  retryQueuedEdits(fixture);
  assert.equal(fixture.context.readLibraryEditQueue_().length, 0);
  assert.equal(fixture.catalogSheet.rows.slice(1).every(row => row[23] === 'Manual group'), true);
}

function testOnlyRealFailuresSpendBoundedRetryAttempts() {
  const fixture = makeFixture({ books: [makeBook('One', 'group', { uuid: editUuid(1) })] });
  fixture.setLockAvailable(false);
  triggerManualXEdit(fixture, 2);
  for (let index = 0; index < 9; index++) retryQueuedEdits(fixture);
  assert.equal(fixture.triggers.length, 1, 'lock contention keeps its single successor');
  assert.equal(fixture.context.readLibraryEditQueue_()[0].data.attempts, 0);
  fixture.setLockAvailable(true);
  const original = fixture.context.syncSeriesRegistryAfterManualKeyEdit_;
  fixture.context.syncSeriesRegistryAfterManualKeyEdit_ = () => { throw Error('simulated processing failure'); };
  for (let index = 0; index < 9; index++) retryQueuedEdits(fixture);
  assert.equal(fixture.triggers.length, 0);
  assert.equal(fixture.context.readLibraryEditQueue_().length, 1);
  assert.equal(fixture.context.readLibraryEditQueue_()[0].data.attempts, 8);
  fixture.context.syncSeriesRegistryAfterManualKeyEdit_ = original;
  triggerManualXEdit(fixture, 2); // A later installed edit can resume retained work.
  while (fixture.context.readLibraryEditQueue_().length) retryQueuedEdits(fixture);
  assert.equal(fixture.catalogSheet.rows[1][23], 'group');
}

function testLargeEditPayloadUsesBoundedPropertiesAndImmutableParts() {
  const title = '大きなタイトル'.repeat(1500);
  const key = '長い手入力キー'.repeat(1500);
  const fixture = makeFixture({ books: [makeBook(title, key, { uuid: editUuid(1) })] });
  fixture.context.captureLibraryEdit_({ range: fixture.catalogSheet.getRange(2, 9) });
  const queue = fixture.context.readLibraryEditQueue_();
  assert.equal(queue.length, 1);
  assert.equal(queue[0].data.rows[0].title, undefined, 'stable UUID capture stores no stale title payload');
  assert.equal(queue[0].data.rows[0].oldKey, key);
  assert.ok(queue[0].keys.length > 1);
  const originals = new Map(fixture.properties);
  fixture.context.bumpLibraryEditAttempts_(queue);
  [...originals].forEach(([property, value]) => assert.equal(fixture.properties.get(property), value));
  [...fixture.properties.values()].forEach(value => assert.ok(Buffer.byteLength(value, 'utf8') <= 7500));
}

function testSetupAndRepeatedCapturesInstallOnlyOneRetry() {
  const fixture = makeFixture({ books: [makeBook('One', 'group', { uuid: editUuid(1) })] });
  fixture.context.SpreadsheetApp.getUi = () => ({});
  fixture.context.ensureLibraryInputModeFormat_ = () => {};
  assert.equal(fixture.context.setupLibraryModeControls_().installed, true);
  assert.equal(fixture.context.setupLibraryModeControls_().installed, false);
  fixture.setLockAvailable(false);
  triggerManualXEdit(fixture, 2);
  triggerManualXEdit(fixture, 2);
  assert.equal(fixture.triggers.filter(trigger => trigger.getHandlerFunction() === 'handleLibraryModeEdit_').length, 1);
  assert.equal(fixture.triggers.filter(trigger => trigger.getHandlerFunction() === 'retryLibraryEdits_').length, 1);
  assert.equal(fixture.properties.get('library.edit.source.v1'), fixture.spreadsheet.getId());
}

function testManualGroupNewNameUsesChosenKeyAndKeepsExistingCuratedName() {
  const fixture = makeFixture({ books: [
    makeBook('別々の書名の一冊目', '人間が決めたシリーズ 2'), makeBook('まったく別の書名', '人間が決めたシリーズ 2')
  ], manualRows: [2, 3] });
  fixture.context.syncSeriesRegistryFromCatalog_();
  const master = rowsWithoutHeaders(fixture.masterSheet)[0];
  assert.equal(master[1], '人間が決めたシリーズ 2');
  const id = master[0];
  master[1] = '編集済みの表示名';
  fixture.context.syncSeriesRegistryFromCatalog_();
  assert.equal(fixture.context.resolveSeriesRegistryKey_('人間が決めたシリーズ 2').seriesId, id);
  assert.equal(master[1], '編集済みの表示名');
  const direct = makeFixture({ books: [makeBook('Varied title', 'Human Group 2', { uuid: editUuid(1) })] });
  triggerManualXEdit(direct, 2);
  assert.equal(rowsWithoutHeaders(direct.masterSheet)[0][1], 'Human Group 2');
}

function testTitleConflictCannotRollBackAnotherUuidAfterAConcurrentSort() {
  const fixture = makeFixture({
    masters: [makeMaster('old', { canonical: 'old' }), makeMaster('target', { canonical: 'target' })],
    aliases: [makeAlias('old', 'old'), makeAlias('target', 'target')],
    books: [makeBook('target 1', 'target', { uuid: editUuid(1) }), makeBook('other', 'other', { uuid: editUuid(2) })]
  });
  const original = fixture.context.linkSeriesKeyAfterTitleEdit_;
  fixture.context.linkSeriesKeyAfterTitleEdit_ = (...args) => {
    const result = original(...args);
    [fixture.catalogSheet.rows[1], fixture.catalogSheet.rows[2]] = [fixture.catalogSheet.rows[2], fixture.catalogSheet.rows[1]];
    return result;
  };
  assert.throws(() => fixture.context.syncSeriesRegistryAfterTitleEdit_(fixture.catalogSheet, 2, 1, [['old']]), /identity changed/);
  assert.equal(fixture.catalogSheet.rows[1][23], 'other');
  assert.equal(fixture.catalogSheet.rows[2][23], 'target');
}

function testScheduledAttemptIsCheckpointedBeforeHeavyWork() {
  const fixture = makeFixture({ books: [makeBook('One', 'group', { uuid: editUuid(1) })] });
  fixture.setLockAvailable(false);
  triggerManualXEdit(fixture, 2);
  fixture.setLockAvailable(true);
  fixture.context.syncSeriesRegistryAfterManualKeyEdit_ = () => {
    assert.equal(fixture.context.readLibraryEditQueue_()[0].data.attempts, 1,
      'execution termination after this point cannot leave an uncounted retry');
    throw Error('heavy service failed');
  };
  retryQueuedEdits(fixture);
  assert.equal(fixture.context.readLibraryEditQueue_()[0].data.attempts, 1, 'failure does not count the same attempt twice');
}

function queuedTitleDraft(options = {}) {
  const isbn = options.isbn ?? '9784098501809';
  const f = makeFixture({
    books: [makeBook('Early draft', options.oldKey, { uuid: options.uuid }), makeBook('', '')],
    masters: [makeMaster('owner', { canonical: 'final title' })],
    aliases: [makeAlias('final title', 'owner')],
    extraSheets: [{ name: 'series_order', rows: [['owner']] }]
  });
  const row = f.catalogSheet.rows[1];
  row[18] = isbn;
  f.setLockAvailable(false);
  triggerLibraryEdit(f, { range: f.catalogSheet.getRange(2, 9) });
  row[8] = 'Final title 1';
  row[10] = '手直しした著者';
  row[21] = editUuid(1);
  row[23] = 'final title';
  f.setLockAvailable(true);
  return f;
}

function testOnlyReconciledTitleDraftCanRetireWithoutBinding() {
  const f = queuedTitleDraft();
  const before = snapshotWrites(f);
  const saved = [...f.sheets.values()].map(sheet => JSON.stringify(sheet.rows));
  const write = f.properties.set.bind(f.properties);
  f.properties.set = (key, value) => {
    assert.doesNotMatch(key, /\.[ab]0$/, 'an ISBN match must never create a binding or proposal');
    return write(key, value);
  };
  const result = retryQueuedEdits(f);
  assert.equal(result.processed, 1);
  assert.equal(result.pending, 0);
  assert.equal(snapshotWrites(f), before);
  assert.deepEqual([...f.sheets.values()].map(sheet => JSON.stringify(sheet.rows)), saved);
  assert.equal(retryQueuedEdits(f).pending, 0);
  assert.equal(f.triggers.length, 0, 'the idle successor must stop');
}

function testUnsafeTitleDraftStaysQueued() {
  const cases = [
    ['wrong checksum', { isbn: '9784098501800' }],
    ['non-ISBN EAN', { isbn: '4006381333931' }],
    ['empty ISBN', { isbn: '' }],
    ['malformed old UUID', { uuid: 'bad' }],
    ['lost UUID', { uuid: editUuid(2) }],
    ['old key', { oldKey: 'curated' }],
    ['lost binding', {}, (f, row, key) => f.properties.set(key + '.b0', editUuid(2))],
    ['lost proposal', {}, (f, row, key) => f.properties.set(key + '.a0', editUuid(2))],
    ['duplicate ISBN', {}, f => { f.catalogSheet.rows[2][18] = '9784098501809'; }],
    ['equivalent ISBN-10', {}, f => { f.catalogSheet.rows[2][18] = '4-0985-0180-5'; }],
    ['duplicate UUID', {}, f => { f.catalogSheet.rows[2][21] = editUuid(1); }],
    ['unissued UUID', {}, (f, row) => { row[21] = ''; }],
    ['missing key', {}, (f, row) => { row[23] = ''; }],
    ['title still being edited', {}, (f, row) => { row[8] = 'Further correction'; }],
    ['metadata loading', {}, (f, row) => { row[1] = '=HONNO_BOOK_XML(S2)'; row[10] = '#N/A'; }],
    ['manual', {}, f => f.catalogSheet.notes.set('2:24', '[library.series-key:v1:MANUAL]')],
    ['reset', {}, f => f.catalogSheet.notes.set('2:24', '[library.series-key:v1:AUTO_RESET_PENDING]')],
    ['no owner', {}, f => { f.aliasSheet.rows.pop(); }],
    ...['title', 'duplicate', 'manual'].map(change => [change + ' after preflight', {}, f => {
      const plan = f.context.preflightSeriesKeyAutoRange_;
      f.context.preflightSeriesKeyAutoRange_ = (...args) => {
        const result = plan(...args);
        if (change === 'title') f.catalogSheet.rows[1][8] = 'Further correction';
        if (change === 'duplicate') f.catalogSheet.rows[2][18] = '9784098501809';
        if (change === 'manual') f.catalogSheet.notes.set('2:24', '[library.series-key:v1:MANUAL]');
        return result;
      };
    }])
  ];
  for (const [name, options, change] of cases) {
    const f = queuedTitleDraft(options);
    const key = f.context.readLibraryEditQueue_()[0].key;
    if (change) change(f, f.catalogSheet.rows[1], key);
    const before = snapshotWrites(f);
    const result = retryQueuedEdits(f);
    assert.match(result.error, /UUID is missing or ambiguous/, name);
    assert.equal(result.pending, 1, name);
    assert.equal(f.context.readLibraryEditQueue_()[0].key, key, name);
    assert.equal(snapshotWrites(f), before, name);
  }
}

function testUnresolvableDraftCannotExhaustOtherQueuedEdits() {
  const fixture = makeFixture({
    masters: [makeMaster('old-owner', { canonical: 'old' })],
    aliases: [makeAlias('old', 'old-owner')],
    books: [makeBook('New draft', ''), makeBook('Good final 1', 'old', { uuid: editUuid(2) })]
  });
  fixture.setLockAvailable(false);
  triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 9, 2, 1) });
  fixture.catalogSheet.rows[1][8] = 'New final';
  triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 9) });
  triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(3, 9) });
  fixture.setLockAvailable(true);
  const result = retryQueuedEdits(fixture);
  assert.equal(result.processed, 3, 'valid work succeeds despite an obsolete unbound draft in a bulk record');
  assert.equal(result.pending, 1);
  assert.equal(fixture.catalogSheet.rows[1][23], 'new final');
  assert.equal(fixture.catalogSheet.rows[2][23], 'good final');
  assert.equal(fixture.context.resolveSeriesRegistryKey_('good final').seriesId, 'old-owner');
  for (let index = 0; index < 8; index++) retryQueuedEdits(fixture);
  assert.equal(fixture.triggers.length, 0);
  assert.equal(fixture.context.readLibraryEditQueue_()[0].data.attempts, 8);
  fixture.catalogSheet.rows[2][8] = 'Good next 2';
  const next = triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(3, 9) });
  assert.equal(next.processed, 1, 'an exhausted unrelated draft cannot block later installed edits');
  assert.equal(fixture.catalogSheet.rows[2][23], 'good next');
}

function testManualClearPlanRejectsMovedBookBeforeWriting() {
  const fixture = makeFixture({ books: [
    makeBook('First title 1', '', { uuid: editUuid(1) }),
    makeBook('Second title 1', '', { uuid: editUuid(2) })
  ] });
  const original = fixture.context.ensureSeriesRegistryAlias_;
  let swapped = false;
  fixture.context.ensureSeriesRegistryAlias_ = (...args) => {
    const result = original(...args);
    if (!swapped) {
      swapped = true;
      [fixture.catalogSheet.rows[1], fixture.catalogSheet.rows[2]] =
        [fixture.catalogSheet.rows[2], fixture.catalogSheet.rows[1]];
    }
    return result;
  };
  assert.throws(() => fixture.context.syncSeriesRegistryAfterManualKeyEdit_(fixture.catalogSheet, 2, 2), /identity changed/);
  assert.equal(fixture.catalogSheet.rows[1][21], editUuid(2));
  assert.equal(fixture.catalogSheet.rows[1][23], '');
  assert.equal(fixture.catalogSheet.rows[2][23], '');
}

function testRetryRejectsAParentThatDoesNotMatchSavedSource() {
  const fixture = makeFixture({ books: [makeBook('One', 'group', { uuid: editUuid(1) })] });
  fixture.setLockAvailable(false);
  triggerManualXEdit(fixture, 2);
  const before = snapshotWrites(fixture);
  fixture.context.SpreadsheetApp.getActiveSpreadsheet = () => ({ getId: () => 'another-source' });
  assert.throws(() => retryQueuedEdits(fixture), /saved bound spreadsheet/);
  assert.equal(snapshotWrites(fixture), before);
  assert.equal(fixture.context.readLibraryEditQueue_().length, 1);
}

function testUuidAssignedAfterCaptureAdoptsCurrentBookAndManualKey() {
  for (const manual of [false, true]) {
    const fixture = makeFixture({ books: [makeBook('Final title 1', 'draft key')] });
    fixture.catalogSheet.rows[1][18] = '9780000000001';
    fixture.setLockAvailable(false);
    triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 9) });
    assert.equal(fixture.context.readLibraryEditQueue_()[0].data.rows[0].uuid, '');
    fixture.catalogSheet.rows[1][21] = editUuid(10);
    fixture.catalogSheet.rows[1][23] = manual ? 'Human selected group' : 'intermediate key';
    if (manual) fixture.catalogSheet.notes.set('2:24', '残すメモ\n[library.series-key:v1:MANUAL]');
    fixture.setLockAvailable(true);
    assert.equal(retryQueuedEdits(fixture).pending, 0);
    assert.equal(fixture.catalogSheet.rows[1][21], editUuid(10));
    assert.equal(fixture.catalogSheet.rows[1][18], '9780000000001');
    assert.equal(fixture.catalogSheet.rows[1][8], 'Final title 1');
    assert.equal(fixture.catalogSheet.rows[1][23], manual ? 'Human selected group' : 'final title');
    if (manual) assert.equal(fixture.catalogSheet.getRange(2, 24).getNote(), '残すメモ\n[library.series-key:v1:MANUAL]');
  }
}

function testEstablishedUuidOrBindingCannotFallBackToMatchingText() {
  for (const boundAfterCapture of [false, true]) {
    const fixture = makeFixture({ books: [makeBook('Same title', 'group', {
      uuid: boundAfterCapture ? '' : editUuid(1)
    })] });
    fixture.setLockAvailable(false);
    triggerManualXEdit(fixture, 2);
    if (boundAfterCapture) {
      fixture.setLockAvailable(true);
      fixture.context.syncSeriesRegistryAfterManualKeyEdit_ = () => { throw Error('service failure after binding'); };
      retryQueuedEdits(fixture);
      assert.ok(fixture.context.readLibraryEditQueue_()[0].bindings[0]);
    }
    fixture.catalogSheet.rows[1][21] = editUuid(20);
    const before = snapshotWrites(fixture);
    fixture.setLockAvailable(true);
    const result = retryQueuedEdits(fixture);
    assert.match(result.error, /UUID is missing or ambiguous/);
    assert.equal(result.pending, 1);
    assert.equal(snapshotWrites(fixture), before, 'matching title/key cannot substitute another stable identity');
    assert.equal(fixture.catalogSheet.rows[1][21], editUuid(20));
  }
}

function testUuidAssignedAfterCaptureCannotAdoptDuplicatedUuid() {
  const fixture = makeFixture({ books: [makeBook('Unique title', 'group'), makeBook('Other title', 'other')] });
  fixture.setLockAvailable(false);
  triggerManualXEdit(fixture, 2);
  fixture.catalogSheet.rows[1][21] = editUuid(1);
  fixture.catalogSheet.rows[2][21] = editUuid(1);
  const before = snapshotWrites(fixture);
  fixture.setLockAvailable(true);
  assert.match(retryQueuedEdits(fixture).error, /UUID is missing or ambiguous/);
  assert.equal(fixture.context.readLibraryEditQueue_().length, 1);
  assert.equal(snapshotWrites(fixture), before);
}

function testRunBudgetYieldsUnstartedUnitsWithoutSpendingAttempts() {
  const fixture = makeFixture({ books: [1, 2, 3].map(index =>
    makeBook('Title ' + index, 'Group ' + index, { uuid: editUuid(index) })) });
  fixture.setLockAvailable(false);
  triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 24, 3, 1) });
  let now = 0;
  fixture.context.Date = class extends Date { static now() { return now; } };
  const expand = fixture.context.expandLibraryEditRecords_;
  fixture.context.expandLibraryEditRecords_ = (...args) => {
    const result = expand(...args);
    now += 45000;
    return result;
  };
  const original = fixture.context.syncSeriesRegistryAfterManualKeyEdit_;
  fixture.context.syncSeriesRegistryAfterManualKeyEdit_ = (...args) => {
    const result = original(...args);
    now += 45000;
    return result;
  };
  fixture.setLockAvailable(true);
  const first = retryQueuedEdits(fixture);
  assert.equal(first.processed, 1, 'the first unit runs even when queue preparation used the budget');
  assert.equal(first.pending, 2);
  assert.deepEqual(Array.from(fixture.context.readLibraryEditQueue_(), record => record.data.attempts), [0, 0]);
  assert.equal(fixture.triggers.length, 1, 'yielded work keeps the next retry scheduled');
  assert.equal(retryQueuedEdits(fixture).processed, 1);
  assert.equal(retryQueuedEdits(fixture).pending, 0);
}

function readQueueBackup(fixture, key) {
  const manifest = JSON.parse(fixture.properties.get(key));
  if (!manifest.parts) return manifest;
  return JSON.parse(Array.from({ length: manifest.parts }, (_, index) => fixture.properties.get(key + '.p' + index)).join(''));
}

function queueSnapshotProperties(fixture) {
  return Object.fromEntries(fixture.context.readLibraryEditQueue_().flatMap(record =>
    Array.from(record.keys, key => [key, fixture.properties.get(key)])));
}

function testRecoveryBacksUpExactQueueAndReconcilesCurrentInputsBeforeRetiring() {
  const fixture = makeFixture({ books: [
    makeBook('Copied draft', ''),
    makeBook('Unrelated title', '  Human group  ', { uuid: editUuid(2) })
  ], manualRows: [3] });
  fixture.catalogSheet.rows[1][18] = '9780000000001';
  fixture.catalogSheet.rows[2][18] = '9780000000002';
  fixture.catalogSheet.notes.set('3:24', '残すメモ\n[library.series-key:v1:MANUAL]');
  fixture.setLockAvailable(false);
  triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 9) });
  fixture.catalogSheet.rows[1][8] = 'Final current title 2';
  const originalQueue = queueSnapshotProperties(fixture);
  const preservedInputs = fixture.catalogSheet.rows.slice(1).map(row => [row[8], row[18]]);
  const sync = fixture.context.syncSeriesRegistryFromCatalog_;
  let syncVerified = false;
  fixture.context.syncSeriesRegistryFromCatalog_ = (...args) => {
    const backups = [...fixture.properties.keys()].filter(key => key.startsWith('library.edit.backup.') && !/\.p\d+$/.test(key));
    assert.equal(backups.length, 1, 'backup is published before catalog reconciliation');
    assert.deepEqual(readQueueBackup(fixture, backups[0]).properties, originalQueue);
    Object.entries(originalQueue).forEach(([key, value]) => assert.equal(fixture.properties.get(key), value, 'queue survives until reconciliation succeeds'));
    const result = sync(...args);
    syncVerified = true;
    return result;
  };
  fixture.setLockAvailable(true);
  const result = fixture.context.recoverLibraryEditQueue_();
  assert.equal(syncVerified, true);
  assert.equal(result.retired, 1);
  assert.equal(result.pending, 0);
  assert.deepEqual(readQueueBackup(fixture, result.backup).properties, originalQueue);
  Object.keys(originalQueue).forEach(key => assert.equal(fixture.properties.has(key), false));
  assert.deepEqual(fixture.catalogSheet.rows.slice(1).map(row => [row[8], row[18]]), preservedInputs);
  assert.equal(fixture.context.isValidBookUuid_(fixture.catalogSheet.rows[1][21]), true);
  assert.equal(fixture.catalogSheet.rows[2][21], editUuid(2));
  assert.equal(fixture.catalogSheet.rows[1][23], 'final current title');
  assert.equal(fixture.catalogSheet.rows[2][23], '  Human group  ');
  assert.equal(fixture.catalogSheet.getRange(3, 24).getNote(), '残すメモ\n[library.series-key:v1:MANUAL]');
  assert.equal(fixture.context.loadSeriesRegistryLookup_().catalogUsage.unresolved.length, 0);
  assert.equal(fixture.context.resolveSeriesRegistryKey_('copied draft'), null);
  assert.equal(fixture.triggers.length, 1, 'successful recovery leaves its one-shot successor scheduled');
  assert.deepEqual(fixture.lockCounts(), { acquired: 2, released: 1 });
  assert.equal(retryQueuedEdits(fixture).pending, 0);
  assert.equal(fixture.triggers.length, 0, 'the empty successor retires itself naturally');
}

function testRecoveryVerificationFailureRetainsQueueAndBackup() {
  for (const failure of ['integrity', 'input']) {
    const fixture = makeFixture({ books: [makeBook('Current title 1', '', { uuid: editUuid(1) })] });
    fixture.setLockAvailable(false);
    triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 9) });
    const originalQueue = queueSnapshotProperties(fixture);
    if (failure === 'integrity') {
      const sync = fixture.context.syncSeriesRegistryFromCatalog_;
      fixture.context.syncSeriesRegistryFromCatalog_ = (...args) => {
        const result = sync(...args);
        fixture.context.getSeriesRegistryIntegrityBlockers_ = () => ['simulated integrity failure'];
        return result;
      };
    } else fixture.context.SpreadsheetApp.flush = () => { fixture.catalogSheet.rows[1][18] = 'concurrent ISBN edit'; };
    fixture.setLockAvailable(true);
    assert.throws(() => fixture.context.recoverLibraryEditQueue_(), failure === 'integrity' ? /unresolved series keys/ : /input changed/);
    assert.deepEqual(queueSnapshotProperties(fixture), originalQueue);
    const backups = [...fixture.properties.keys()].filter(key => key.startsWith('library.edit.backup.') && !/\.p\d+$/.test(key));
    assert.equal(backups.length, 1);
    assert.deepEqual(readQueueBackup(fixture, backups[0]).properties, originalQueue);
    assert.equal(fixture.triggers.length, 1, 'failure does not delete retry triggers');
    assert.equal(fixture.lockCounts().released, 1);
  }
}

function testRecoveryPreservesNewEventCapturedDuringReconciliation() {
  const fixture = makeFixture({ books: [makeBook('Current title 1', '', { uuid: editUuid(1) })] });
  fixture.setLockAvailable(false);
  triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 9) });
  const oldKey = fixture.context.readLibraryEditQueue_()[0].key;
  const sync = fixture.context.syncSeriesRegistryFromCatalog_;
  let newKey;
  fixture.context.syncSeriesRegistryFromCatalog_ = (...args) => {
    fixture.context.captureLibraryEdit_({ range: fixture.catalogSheet.getRange(2, 9) });
    newKey = fixture.context.readLibraryEditQueue_().find(record => record.key !== oldKey).key;
    return sync(...args);
  };
  fixture.setLockAvailable(true);
  const result = fixture.context.recoverLibraryEditQueue_();
  assert.equal(result.retired, 1);
  assert.equal(result.pending, 1);
  assert.deepEqual(Array.from(fixture.context.readLibraryEditQueue_(), record => record.key), [newKey]);
  assert.equal(fixture.properties.has(oldKey), false);
  assert.equal(fixture.triggers.length, 1);
  assert.equal(retryQueuedEdits(fixture).pending, 0);
}

function testChunkedRecoveryBackupRoundTripsBindingsAttemptsAndUnicode() {
  const fixture = makeFixture({ books: [makeBook('題名😀'.repeat(1800), '長いキー'.repeat(1800))] });
  fixture.context.captureLibraryEdit_({ range: fixture.catalogSheet.getRange(2, 9) });
  let records = fixture.context.readLibraryEditQueue_();
  fixture.properties.set(records[0].key + '.b0', editUuid(1));
  fixture.context.bumpLibraryEditAttempts_(records);
  records = fixture.context.readLibraryEditQueue_();
  const originalQueue = queueSnapshotProperties(fixture);
  const backupKey = fixture.context.backupLibraryEditQueue_(records);
  assert.ok(JSON.parse(fixture.properties.get(backupKey)).parts > 1);
  assert.deepEqual(readQueueBackup(fixture, backupKey).properties, originalQueue);
  assert.deepEqual(queueSnapshotProperties(fixture), originalQueue, 'backup does not alter queue parts/bindings/retry tokens');
  [...fixture.properties].filter(([key]) => key.startsWith(backupKey)).forEach(([, value]) =>
    assert.ok(Buffer.byteLength(value, 'utf8') <= 7500));
}

function testRecoveryBackupReadbackFailureStopsBeforeCatalogWrites() {
  const fixture = makeFixture({ books: [makeBook('Current title 1', '')] });
  fixture.setLockAvailable(false);
  triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 9) });
  const originalQueue = queueSnapshotProperties(fixture);
  const before = snapshotWrites(fixture);
  const properties = fixture.context.PropertiesService.getScriptProperties();
  fixture.context.PropertiesService.getScriptProperties = () => ({ ...properties,
    getProperty: key => {
      const value = properties.getProperty(key);
      if (!key.startsWith('library.edit.backup.') || !value) return value;
      const parsed = JSON.parse(value);
      parsed.created = -1;
      return JSON.stringify(parsed);
    }
  });
  fixture.setLockAvailable(true);
  assert.throws(() => fixture.context.recoverLibraryEditQueue_(), /backup verification failed/);
  assert.equal(snapshotWrites(fixture), before);
  assert.deepEqual(queueSnapshotProperties(fixture), originalQueue);
  assert.equal(fixture.triggers.length, 1);
  assert.equal(fixture.lockCounts().released, 1);
}

function testRecoveryKeepsQueuedTitleRenameOnExistingCuratedSeries() {
  const genres = ['story', 'topic one', 'topic two', 'mood', 'state'];
  const fixture = makeFixture({
    masters: [makeMaster('old-owner', { canonical: 'old', name: 'Curated series name', genres, media: ['paper', 'digital'] })],
    aliases: [makeAlias('old', 'old-owner')],
    books: [makeBook('New title 1', 'old', { uuid: editUuid(1) })]
  });
  fixture.setLockAvailable(false);
  triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 9) });
  const originalQueue = queueSnapshotProperties(fixture);
  const titleSync = fixture.context.syncSeriesRegistryAfterTitleEdit_;
  let titleSyncCalls = 0;
  fixture.context.syncSeriesRegistryAfterTitleEdit_ = (...args) => {
    titleSyncCalls++;
    assert.deepEqual(queueSnapshotProperties(fixture), originalQueue, 'title intent is retained until its ordinary sync succeeds');
    assert.ok([...fixture.properties.keys()].some(key => key.startsWith('library.edit.backup.v1.')), 'title synchronization follows the verified backup');
    return titleSync(...args);
  };
  fixture.setLockAvailable(true);
  const result = fixture.context.recoverLibraryEditQueue_();
  assert.equal(titleSyncCalls, 1, 'recovery must honor the ordinary title-edit linking path');
  assert.equal(result.retired, 1);
  assert.equal(result.pending, 0);
  assert.equal(fixture.context.resolveSeriesRegistryKey_('new title').seriesId, 'old-owner');
  assert.equal(fixture.context.resolveSeriesRegistryKey_('old').seriesId, 'old-owner');
  const masters = rowsWithoutHeaders(fixture.masterSheet);
  assert.equal(masters.length, 1, 'recovery does not create a different series owner');
  assert.equal(masters[0][1], 'Curated series name');
  assert.deepEqual(masters[0].slice(2, 7), genres);
  assert.deepEqual(masters[0].slice(11, 13), ['paper', 'digital']);
  assert.equal(fixture.catalogSheet.rows[1][8], 'New title 1');
  assert.equal(fixture.catalogSheet.rows[1][21], editUuid(1));
  assert.equal(fixture.catalogSheet.rows[1][23], 'new title');
}

function testRecoveryRetainsQueuedTitleIntentWhenOrdinaryLinkFails() {
  const fixture = makeFixture({
    masters: [makeMaster('old-owner', { canonical: 'old', name: 'Curated series name', genres: ['story'] })],
    aliases: [makeAlias('old', 'old-owner')],
    books: [makeBook('New title 1', 'old', { uuid: editUuid(1) })]
  });
  fixture.setLockAvailable(false);
  triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 9) });
  const originalQueue = queueSnapshotProperties(fixture);
  fixture.context.syncSeriesRegistryAfterTitleEdit_ = () => { throw Error('simulated title-link service failure'); };
  fixture.setLockAvailable(true);
  assert.throws(() => fixture.context.recoverLibraryEditQueue_(), /simulated title-link service failure/);
  assert.deepEqual(queueSnapshotProperties(fixture), originalQueue);
  assert.equal(fixture.context.resolveSeriesRegistryKey_('old').seriesId, 'old-owner');
  assert.equal(fixture.context.resolveSeriesRegistryKey_('new title'), null);
  assert.equal(rowsWithoutHeaders(fixture.masterSheet).length, 1);
  assert.equal(fixture.triggers.length, 1);
}

function testRecoveryRejectsTitleRenameOwnedByAnotherCuratedSeries() {
  const oldGenres = ['old story', 'old topic', '', 'old mood', 'old state'];
  const otherGenres = ['other story', '', 'other topic', '', 'other state'];
  const fixture = makeFixture({
    masters: [
      makeMaster('old-owner', { canonical: 'old', name: 'Original curated name', genres: oldGenres }),
      makeMaster('other-owner', { canonical: 'new title', name: 'Other curated name', genres: otherGenres })
    ],
    aliases: [makeAlias('old', 'old-owner'), makeAlias('new title', 'other-owner')],
    books: [makeBook('New title 1', 'old', { uuid: editUuid(1) })]
  });
  fixture.setLockAvailable(false);
  triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 9) });
  const originalQueue = queueSnapshotProperties(fixture);
  const originalCatalog = JSON.stringify(fixture.catalogSheet.rows.slice(1));
  const originalMasters = fixture.masterSheet.rows.slice(1).map(row => row.slice());
  fixture.setLockAvailable(true);
  assert.throws(() => fixture.context.recoverLibraryEditQueue_(), /conflict|owner|retained/i);
  assert.deepEqual(queueSnapshotProperties(fixture), originalQueue, 'conflicting title ownership must preserve the original queued evidence');
  assert.equal(JSON.stringify(fixture.catalogSheet.rows.slice(1)), originalCatalog, 'recovery must not overwrite old X after ordinary title conflict handling');
  assert.equal(fixture.catalogSheet.rows[1][23], 'old');
  assert.equal(fixture.context.resolveSeriesRegistryKey_('old').seriesId, 'old-owner');
  assert.equal(fixture.context.resolveSeriesRegistryKey_('new title').seriesId, 'other-owner');
  const masters = rowsWithoutHeaders(fixture.masterSheet);
  assert.equal(masters.length, 2);
  originalMasters.forEach(original => {
    const current = masters.find(row => row[0] === original[0]);
    assert.equal(current[1], original[1]);
    assert.deepEqual(current.slice(2, 7), original.slice(2, 7));
  });
  const backupKeys = [...fixture.properties.keys()].filter(key => key.startsWith('library.edit.backup.v1.') && !/\.p\d+$/.test(key));
  assert.equal(backupKeys.length, 1);
  assert.deepEqual(readQueueBackup(fixture, backupKeys[0]).properties, originalQueue);
  assert.equal(fixture.triggers.length, 1);
}

function assertUnboundTitleRecoveryFailsBeforeCatalogWrites(fixture) {
  const originalQueue = queueSnapshotProperties(fixture);
  const beforeWrites = snapshotWrites(fixture);
  const catalogBefore = JSON.stringify(fixture.catalogSheet.rows);
  const masterBefore = JSON.stringify(fixture.masterSheet.rows);
  const aliasBefore = JSON.stringify(fixture.aliasSheet.rows);
  fixture.setLockAvailable(true);
  assert.throws(() => fixture.context.recoverLibraryEditQueue_(), /ambiguous|obsolete|unbound|identity|review|retained/i);
  assert.equal(snapshotWrites(fixture), beforeWrites, 'unsafe unbound title intent must be rejected before UUID/key/catalog writes');
  assert.equal(JSON.stringify(fixture.catalogSheet.rows), catalogBefore);
  assert.equal(JSON.stringify(fixture.masterSheet.rows), masterBefore);
  assert.equal(JSON.stringify(fixture.aliasSheet.rows), aliasBefore);
  assert.deepEqual(queueSnapshotProperties(fixture), originalQueue);
  assert.equal(fixture.context.resolveSeriesRegistryKey_('old').seriesId, 'old-owner');
  const backupKeys = [...fixture.properties.keys()].filter(key => key.startsWith('library.edit.backup.v1.') && !/\.p\d+$/.test(key));
  assert.equal(backupKeys.length, 1);
  assert.deepEqual(readQueueBackup(fixture, backupKeys[0]).properties, originalQueue);
  assert.equal(fixture.triggers.length, 1);
}

function testRecoveryRejectsAmbiguousUnboundTitleBeforeAllocatingUuids() {
  const fixture = makeFixture({
    masters: [makeMaster('old-owner', { canonical: 'old', name: 'Curated original name', genres: ['story', 'topic', '', 'mood'] })],
    aliases: [makeAlias('old', 'old-owner')],
    books: [makeBook('New title 1', 'old'), makeBook('New title 1', 'old')]
  });
  fixture.catalogSheet.rows[1][18] = '9780000000001';
  fixture.catalogSheet.rows[2][18] = '9780000000001';
  fixture.setLockAvailable(false);
  triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 9) });
  assert.equal(fixture.context.readLibraryEditQueue_()[0].data.rows[0].uuid, '');
  assertUnboundTitleRecoveryFailsBeforeCatalogWrites(fixture);
  assert.equal(fixture.catalogSheet.rows[1][23], 'old');
  assert.equal(fixture.catalogSheet.rows[2][23], 'old');
  assert.equal(fixture.context.resolveSeriesRegistryKey_('new title'), null);
}

function testRecoveryRejectsObsoleteUnboundTitleWhenClassificationWouldChange() {
  const fixture = makeFixture({
    masters: [makeMaster('old-owner', { canonical: 'old', name: 'Curated original name', genres: ['story', 'topic', '', 'mood'] })],
    aliases: [makeAlias('old', 'old-owner')],
    books: [makeBook('Earlier draft 1', 'old')]
  });
  fixture.catalogSheet.rows[1][18] = '9780000000001';
  fixture.setLockAvailable(false);
  triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 9) });
  fixture.catalogSheet.rows[1][8] = 'Final title 1';
  assertUnboundTitleRecoveryFailsBeforeCatalogWrites(fixture);
  assert.equal(fixture.catalogSheet.rows[1][23], 'old');
  assert.equal(fixture.context.resolveSeriesRegistryKey_('final title'), null);
}

function testRecoveryCanRetireObsoleteUnboundTitleWhenAlreadyReconciled() {
  const fixture = makeFixture({
    masters: [makeMaster('old-owner', { canonical: 'old', name: 'Curated original name', genres: ['story'] })],
    aliases: [makeAlias('old', 'old-owner'), makeAlias('final title', 'old-owner')],
    books: [makeBook('Earlier draft 1', 'old')]
  });
  fixture.setLockAvailable(false);
  triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 9) });
  fixture.catalogSheet.rows[1][8] = 'Final title 1';
  fixture.catalogSheet.rows[1][21] = editUuid(1);
  fixture.catalogSheet.rows[1][23] = 'final title';
  fixture.setLockAvailable(true);
  const result = fixture.context.recoverLibraryEditQueue_();
  assert.equal(result.retired, 1, 'a historical unbound title does not block already-reconciled current data');
  assert.equal(result.pending, 0);
  assert.equal(result.seriesKeysChanged, 0);
  assert.equal(fixture.catalogSheet.rows[1][23], 'final title');
  assert.equal(fixture.context.resolveSeriesRegistryKey_('final title').seriesId, 'old-owner');
  assert.equal(rowsWithoutHeaders(fixture.masterSheet).length, 1);
  assert.equal(fixture.masterSheet.rows[1][1], 'Curated original name');
  assert.equal(fixture.masterSheet.rows[1][2], 'story');
}

function testRecoveryRejectsObsoleteUnboundTitleWithUnregisteredCurrentKey() {
  const fixture = makeFixture({
    masters: [makeMaster('old-owner', { canonical: 'old', name: 'Curated original name', genres: ['story', 'topic', '', 'mood'] })],
    aliases: [makeAlias('old', 'old-owner')],
    books: [makeBook('Earlier draft 1', 'old')]
  });
  fixture.setLockAvailable(false);
  triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 9) });
  fixture.catalogSheet.rows[1][8] = 'Final title 1';
  fixture.catalogSheet.rows[1][21] = editUuid(1);
  fixture.catalogSheet.rows[1][23] = 'final title';
  const plan = fixture.context.preflightSeriesKeyAutoClassification_(fixture.catalogSheet);
  assert.equal(plan.changed, 0, 'automatic X already matches the current title');
  const registry = fixture.context.loadSeriesRegistryLookup_();
  assert.equal(registry.catalogUsage.unresolved.length, 1, 'the current key still lacks a registered series owner');
  assertUnboundTitleRecoveryFailsBeforeCatalogWrites(fixture);
  assert.equal(fixture.context.resolveSeriesRegistryKey_('final title'), null, 'recovery cannot silently create an empty-metadata replacement owner');
  assert.equal(rowsWithoutHeaders(fixture.masterSheet).length, 1);
  assert.equal(fixture.masterSheet.rows[1][1], 'Curated original name');
  assert.equal(fixture.masterSheet.rows[1][2], 'story');
}

function assertRecoveryOwnershipGuardPreservesCatalog(fixture) {
  const queueBefore = queueSnapshotProperties(fixture);
  const catalogBefore = JSON.stringify(fixture.catalogSheet.rows);
  const masterBefore = JSON.stringify(fixture.masterSheet.rows);
  const aliasBefore = JSON.stringify(fixture.aliasSheet.rows);
  const writesBefore = snapshotWrites(fixture);
  fixture.setLockAvailable(true);
  assert.throws(() => fixture.context.recoverLibraryEditQueue_(), /owner|series|classification|retained|review/i);
  assert.equal(snapshotWrites(fixture), writesBefore, 'a global X ownership change must be rejected before any sheet write');
  assert.equal(JSON.stringify(fixture.catalogSheet.rows), catalogBefore);
  assert.equal(JSON.stringify(fixture.masterSheet.rows), masterBefore, 'curated names/genres/media and series owners are preserved');
  assert.equal(JSON.stringify(fixture.aliasSheet.rows), aliasBefore);
  assert.deepEqual(queueSnapshotProperties(fixture), queueBefore);
  const backups = [...fixture.properties.keys()].filter(key => key.startsWith('library.edit.backup.v1.') && !/\.p\d+$/.test(key));
  assert.equal(backups.length, 1);
  assert.deepEqual(readQueueBackup(fixture, backups[0]).properties, queueBefore);
}

function testRecoveryRegistryOrEmptyQueueCannotRehomeCuratedExtraSeries() {
  for (const kind of ['master', 'alias', 'empty']) {
    const fixture = makeFixture({
      masters: [makeMaster('art-owner', { canonical: 'art', name: 'Curated art name', genres: ['story', 'topic', '', 'mood'], media: ['画集', ''] })],
      aliases: [makeAlias('art', 'art-owner')],
      books: [makeBook('Art 1', 'art', { uuid: editUuid(1) })]
    });
    fixture.catalogSheet.rows[0][21] = 'UUID';
    fixture.setLockAvailable(false);
    if (kind !== 'empty') {
      const sheet = kind === 'master' ? fixture.masterSheet : fixture.aliasSheet;
      triggerLibraryEdit(fixture, { range: sheet.getRange(2, 1) });
    }
    const plan = fixture.context.preflightSeriesKeyAutoClassification_(fixture.catalogSheet);
    assert.equal(plan.changed, 1);
    assert.equal(plan.values[0][0], '__extra__art', `${kind} triggers global extra classification`);
    assertRecoveryOwnershipGuardPreservesCatalog(fixture);
    assert.equal(fixture.context.resolveSeriesRegistryKey_('art').seriesId, 'art-owner');
    assert.equal(fixture.context.resolveSeriesRegistryKey_('__extra__art'), null);
    assert.equal(rowsWithoutHeaders(fixture.masterSheet).length, 1);
  }
}

function testRecoveryUuidOnlyEventCannotReplaceCuratedSeriesOwner() {
  for (const nextOwner of ['missing', 'other-owner']) {
    const masters = [makeMaster('old-owner', { canonical: 'old', name: 'Original curated name', genres: ['story', 'topic'], media: ['paper', ''] })];
    const aliases = [makeAlias('old', 'old-owner')];
    if (nextOwner === 'other-owner') {
      masters.push(makeMaster('other-owner', { canonical: 'current title', name: 'Other curated name', genres: ['other story'] }));
      aliases.push(makeAlias('current title', 'other-owner'));
    }
    const fixture = makeFixture({ masters, aliases, books: [makeBook('Current title 1', 'old', { uuid: editUuid(1) })] });
    fixture.catalogSheet.rows[0][21] = 'UUID';
    fixture.setLockAvailable(false);
    triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 22) });
    assert.equal(fixture.context.readLibraryEditQueue_()[0].data.kind, 'uuid');
    const plan = fixture.context.preflightSeriesKeyAutoClassification_(fixture.catalogSheet);
    assert.equal(plan.changed, 1);
    assert.equal(plan.values[0][0], 'current title');
    assertRecoveryOwnershipGuardPreservesCatalog(fixture);
    assert.equal(fixture.context.resolveSeriesRegistryKey_('old').seriesId, 'old-owner');
    assert.equal(fixture.context.resolveSeriesRegistryKey_('current title')?.seriesId || 'missing', nextOwner);
    assert.equal(rowsWithoutHeaders(fixture.masterSheet).length, masters.length);
  }
}

function testRecoveryCannotOverwriteKeyOfInactiveOrUnresolvedOwner() {
  for (const ownerState of ['inactive', 'missing']) {
    const fixture = makeFixture({
      masters: ownerState === 'inactive'
        ? [makeMaster('old-owner', { canonical: 'old', name: 'Inactive curated name', status: 'INACTIVE', genres: ['story'], media: ['paper', ''] })]
        : [],
      aliases: [makeAlias('old', 'old-owner')],
      books: [makeBook('Current title 1', 'old', { uuid: editUuid(1) })]
    });
    fixture.catalogSheet.rows[0][21] = 'UUID';
    fixture.setLockAvailable(false);
    triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 22) });
    assert.equal(fixture.context.resolveSeriesRegistryKey_('old'), null);
    assertRecoveryOwnershipGuardPreservesCatalog(fixture);
    assert.equal(fixture.catalogSheet.rows[1][23], 'old');
    assert.equal(fixture.context.resolveSeriesRegistryKey_('current title'), null);
  }
}

function testRecoveryRetainsLostOrAmbiguousEstablishedIdentityIntents() {
  for (const state of ['lost-uuid', 'lost-binding', 'duplicate-uuid']) {
    const fixture = makeFixture({ books: [
      makeBook('Same title 1', 'same title', { uuid: state === 'lost-binding' ? '' : editUuid(1) }),
      makeBook('Other title 1', 'other title', { uuid: editUuid(2) })
    ] });
    fixture.setLockAvailable(false);
    triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 9) });
    const key = fixture.context.readLibraryEditQueue_()[0].key;
    if (state === 'lost-binding') fixture.properties.set(key + '.b0', editUuid(1));
    if (state === 'duplicate-uuid') fixture.catalogSheet.rows[2][21] = editUuid(1);
    else fixture.catalogSheet.rows[1][21] = editUuid(20);
    const originalQueue = queueSnapshotProperties(fixture);
    fixture.setLockAvailable(true);
    let recoveryError;
    try { fixture.context.recoverLibraryEditQueue_(); } catch (error) { recoveryError = error; }
    assert.deepEqual(queueSnapshotProperties(fixture), originalQueue, `${state} must retain established identity evidence`);
    assert.equal(fixture.context.readLibraryEditQueue_().length, 1, `${state} cannot be retired as an obsolete draft`);
    assert.equal(fixture.properties.has(key), true);
    assert.ok([...fixture.properties.keys()].some(property => property.startsWith('library.edit.backup.v1.')));
    if (recoveryError) assert.match(String(recoveryError), /UUID|identity|input changed/i);
  }
}

function testInstalledEditAfterRecoveryIdleReadKeepsRetryScheduling() {
  const fixture = makeFixture({ books: [makeBook('Current title 1', '', { uuid: editUuid(1) })] });
  fixture.setLockAvailable(false);
  triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, 9) });
  fixture.setLockAvailable(true);
  const readQueue = fixture.context.readLibraryEditQueue_;
  let injected = false;
  fixture.context.readLibraryEditQueue_ = (...args) => {
    const records = readQueue(...args);
    if (!injected && records.length === 0) {
      injected = true;
      fixture.catalogSheet.rows[1][8] = 'Later installed title 2';
      const edit = fixture.context.handleInstalledLibraryEdit_({ range: fixture.catalogSheet.getRange(2, 9) });
      assert.equal(edit.busy, true, 'new installed capture runs while recovery still owns ScriptLock');
    }
    return records;
  };
  fixture.context.recoverLibraryEditQueue_();
  assert.equal(injected, true, 'race is injected after the empty queue snapshot is taken');
  assert.equal(fixture.context.readLibraryEditQueue_().length, 1);
  assert.equal(fixture.triggers.length, 1, 'recovery cannot remove the successor needed by a newly captured edit');
  assert.equal(retryQueuedEdits(fixture).pending, 0);
  assert.equal(fixture.catalogSheet.rows[1][23], 'later installed title');
  retryQueuedEdits(fixture);
  assert.equal(fixture.triggers.length, 0);
}

function trackSeriesReads(fixture) {
  const counts = { registry: 0, catalog: 0, refresh: 0 };
  for (const [name, key] of [
    ['loadSeriesRegistryLookup_', 'registry'],
    ['readSeriesRegistryCatalogUsage_', 'catalog'],
    ['refreshSeriesRegistryUsageCountsFromCatalog_', 'refresh']
  ]) {
    const original = fixture.context[name];
    fixture.context[name] = (...args) => {
      counts[key]++;
      return original(...args);
    };
  }
  return counts;
}

function testVerifiedImportKeepsCountsAndChecksLiveOwnership() {
  const make = () => {
    const f = makeFixture({
      masters: [makeMaster('series-a', { canonical: 'known', count: 99 })],
      aliases: [makeAlias('known', 'series-a', { count: 99 })],
      books: [makeBook('Known 2', 'known', { uuid: editUuid(1) })]
    });
    f.sheets.delete('series_match_review_v2');
    return f;
  };
  const f = make();
  const reads = trackSeriesReads(f);
  const result = f.context.refreshSeriesKeyAutoForImport_(f.catalogSheet);
  assert.equal(result.registry.verified, true);
  assert.equal(result.changed, 0);
  assert.equal(result.integrity.checkedBooks, 1);
  assert.equal(result.registry.masterCountsChanged, 1);
  assert.equal(result.registry.aliasCountsChanged, 1);
  assert.equal(f.masterSheet.rows[1][7], 1);
  assert.equal(f.aliasSheet.rows[1][4], 1);
  assert.equal(result.cleanup.changed, false);
  assert.ok(result.cleanup.blockers.includes('review reference scan incomplete'));
  assert.deepEqual(reads, { registry: 2, catalog: 1, refresh: 1 });

  // Same X plan, missing alias. Sync must run and establish the new master.
  const missing = make();
  missing.catalogSheet.rows[1][8] = 'New series 2';
  missing.catalogSheet.rows[1][23] = 'new series';
  const synced = missing.context.refreshSeriesKeyAutoForImport_(missing.catalogSheet);
  assert.ok(!synced.registry.verified);
  assert.equal(synced.registry.mastersAdded, 1);
  assert.equal(synced.integrity.unresolvedCatalogKeys, 0);
  assert.equal(missing.context.resolveSeriesRegistryKey_('new series').matchedBy, 'EXACT_ALIAS');

  // Simulate a manual change after classification, before the counter read.
  const edited = make();
  const refresh = edited.context.refreshSeriesRegistryUsageCountsFromCatalog_;
  let interrupted = false;
  edited.context.refreshSeriesRegistryUsageCountsFromCatalog_ = (sheet, options) => {
    if (options && options.verifiedImport) {
      interrupted = true;
      sheet.rows[1][23] = 'manual';
      sheet.notes.set('2:24', '[library.series-key:v1:MANUAL]');
      const result = refresh(sheet, options);
      assert.equal(result, null);
      assert.equal(edited.masterSheet.rows[1][7], 99);
      return result;
    }
    return refresh(sheet, options);
  };
  const done = edited.context.refreshSeriesKeyAutoForImport_(edited.catalogSheet);
  assert.ok(interrupted && !done.registry.verified);
  assert.equal(edited.catalogSheet.rows[1][23], 'manual');
  assert.equal(done.integrity.unresolvedCatalogKeys, 0);

  const drift = make();
  const refreshCounts = drift.context.refreshSeriesRegistryUsageCountsFromCatalog_;
  let rejected = false;
  drift.context.refreshSeriesRegistryUsageCountsFromCatalog_ = (sheet, options) => {
    if (!options || !options.verifiedImport) return refreshCounts(sheet, options);
    drift.masterSheet.rows[1][2] = '手修正';
    const result = refreshCounts(sheet, options);
    assert.equal(result, null);
    rejected = true;
    return result;
  };
  const after = drift.context.refreshSeriesKeyAutoForImport_(drift.catalogSheet);
  assert.ok(rejected && !after.registry.verified);
  assert.equal(drift.masterSheet.rows[1][2], '手修正');

  for (const change of ['title', 'uuid', 'note']) {
    const raced = make();
    const c = raced.context;
    const original = c.preflightSeriesKeyAutoClassification_;
    c.preflightSeriesKeyAutoClassification_ = (...args) => {
      const plan = original(...args);
      if (change === 'title') raced.catalogSheet.rows[1][8] = 'Different title';
      if (change === 'uuid') raced.catalogSheet.rows[1][21] = editUuid(2);
      if (change === 'note') raced.catalogSheet.notes.set('2:24', '[library.series-key:v1:MANUAL]');
      return plan;
    };
    const checked = c.refreshSeriesKeyAutoForImport_(raced.catalogSheet);
    assert.ok(!checked.registry.verified, change);
    assert.equal(raced.catalogSheet.rows[1][23], change === 'title' ? 'different title' : 'known');
    assert.equal(c.auditSeriesKeyAutoConsistency_().changed, 0);
  }
}

function testDeferredRegistryReadBudgetsAndFinalCounts() {
  for (const [title, key, column, expectedKey, registry, catalog] of [
    ['known 2', 'known', 9, 'known', 2, 1],
    ['brand new 2', '', 9, 'brand new', 6, 3],
    ['known 2', 'known', 24, 'known', 2, 1],
    ['known 2', 'manual group', 24, 'manual group', 4, 1]
  ]) {
    const fixture = makeFixture({
      masters: [makeMaster('published', { canonical: 'known', count: 99 })],
      aliases: [makeAlias('known', 'published', { count: 99 })],
      books: [makeBook(title, key, { uuid: editUuid(1) })]
    });
    const reads = trackSeriesReads(fixture);
    triggerLibraryEdit(fixture, { range: fixture.catalogSheet.getRange(2, column) });
    assert.deepEqual(reads, { registry, catalog, refresh: 1 }, title + '/' + column);
    assert.equal(fixture.catalogSheet.rows[1][23], expectedKey);
    assert.equal(fixture.context.hasSeriesKeyManualNote_(fixture.catalogSheet.getRange(2, 24).getNote()), column === 24);
    const expectedId = rowsWithoutHeaders(fixture.aliasSheet).find(row => row[0] === expectedKey)[1];
    assert.equal(expectedId === 'published', expectedKey === 'known');
    for (const row of rowsWithoutHeaders(fixture.masterSheet)) assert.equal(row[7], Number(row[0] === expectedId));
    for (const row of rowsWithoutHeaders(fixture.aliasSheet)) assert.equal(row[4], Number(row[0] === expectedKey));
  }
}

function testDeferredCountsReadLatestKeysAndSeparateOrdinaryCalls() {
  const fixture = makeFixture({
    masters: [makeMaster('a'), makeMaster('b')],
    aliases: [makeAlias('a', 'a'), makeAlias('b', 'b')],
    books: [makeBook('a', 'a', { uuid: editUuid(1) })]
  });
  const { context, catalogSheet, masterSheet, aliasSheet } = fixture;
  const original = context.refreshSeriesRegistryUsageCountsFromCatalog_;
  context.refreshSeriesRegistryUsageCountsFromCatalog_ = (...args) => {
    catalogSheet.rows[1][23] = 'b';
    aliasSheet.rows[2][1] = 'a';
    return original(...args);
  };
  triggerManualXEdit(fixture, 2);
  assert.deepEqual(rowsWithoutHeaders(masterSheet).map(row => row[7]), [1, 0]);
  assert.deepEqual(rowsWithoutHeaders(aliasSheet).map(row => row[4]), [0, 1]);
  context.refreshSeriesRegistryUsageCountsFromCatalog_ = original;
  aliasSheet.rows[2][1] = 'b';
  const reads = trackSeriesReads(fixture);
  const result = context.syncSeriesRegistryAfterManualKeyEdit_(catalogSheet, 2, 1);
  assert.deepEqual(reads, { registry: 3, catalog: 3, refresh: 1 });
  assert.equal(result.masterCountsChanged, 2);
  assert.deepEqual(rowsWithoutHeaders(masterSheet).map(row => row[7]), [0, 1]);
}

function testDeferredTitleRechecksOwnersAndIdentityBeforeWritingX() {
  for (const change of ['inactive', 'sort']) {
    const fixture = makeFixture({
      masters: [makeMaster('old'), makeMaster('retired', { status: 'INACTIVE' })],
      aliases: [makeAlias('old', 'old')],
      books: [makeBook('new 1', 'old', { uuid: editUuid(1) }), makeBook('other', 'other', { uuid: editUuid(2) })]
    });
    const { context, catalogSheet, aliasSheet } = fixture;
    const original = context.ensureSeriesRegistryExtraAliases_;
    context.ensureSeriesRegistryExtraAliases_ = (...args) => {
      const result = original(...args);
      if (change === 'inactive') aliasSheet.rows.push(makeAlias('new', 'retired'));
      else [catalogSheet.rows[1], catalogSheet.rows[2]] = [catalogSheet.rows[2], catalogSheet.rows[1]];
      return result;
    };
    assert.throws(() => triggerLibraryEdit(fixture, { range: catalogSheet.getRange(2, 9) }),
      change === 'inactive' ? /inactive or different master/ : /identity changed/);
    assert.equal(snapshotWrites(fixture), 0);
    assert.equal(context.readLibraryEditQueue_().length, 1);
  }
}

function testDeferredAliasAppendRejectsConcurrentOwnerChange() {
  const fixture = makeFixture({
    masters: [makeMaster('old'), makeMaster('other')],
    aliases: [makeAlias('old', 'old')],
    books: [makeBook('new 1', 'old', { uuid: editUuid(1) })]
  });
  const { context, catalogSheet, aliasSheet } = fixture;
  const original = context.appendSeriesAliasRow_;
  context.appendSeriesAliasRow_ = (...args) => {
    aliasSheet.rows.push(makeAlias('new', 'other'));
    return original(...args);
  };
  assert.throws(() => triggerLibraryEdit(fixture, { range: catalogSheet.getRange(2, 9) }),
    /inactive or different master/);
  assert.equal(aliasSheet.writes, 0);
  assert.equal(context.readLibraryEditQueue_().length, 1);
}

function testDeferredManualClearRechecksExistingAlias() {
  const fixture = makeFixture({
    masters: [makeMaster('known')],
    aliases: [makeAlias('known', 'known')],
    books: [makeBook('known 2', '', { uuid: editUuid(1) })]
  });
  const { context, catalogSheet, masterSheet } = fixture;
  const original = context.ensureSeriesRegistryAlias_;
  context.ensureSeriesRegistryAlias_ = (...args) => {
    masterSheet.rows[1][8] = 'INACTIVE';
    return original(...args);
  };
  assert.throws(() => triggerManualXEdit(fixture, 2), /inactive or ambiguous/);
  assert.equal(catalogSheet.rows[1][23], '');
  assert.equal(context.readLibraryEditQueue_().length, 1);
}

function testDeferredGroupsNeverShareRegistrySnapshots() {
  const fixture = makeFixture({
    books: [makeBook('abcd 1', '', { uuid: editUuid(1) }), makeBook('ab cd 2', '', { uuid: editUuid(2) })]
  });
  const { context, catalogSheet, masterSheet, aliasSheet } = fixture;
  const snapshots = [];
  const original = context.preflightSeriesKeyAutoRange_;
  context.preflightSeriesKeyAutoRange_ = (...args) => {
    const result = original(...args);
    if (!snapshots[args[1]]) snapshots[args[1]] = args[3].registry;
    return result;
  };
  triggerLibraryEdit(fixture, { range: catalogSheet.getRange(2, 9, 2) });
  assert.notEqual(snapshots[2], snapshots[3]);
  assert.deepEqual(snapshots.slice(2).map(registry => registry.masterById.size).sort(), [0, 1]);
  assert.deepEqual(rowsWithoutHeaders(masterSheet).map(row => row[7]), [2]);
  assert.deepEqual(rowsWithoutHeaders(aliasSheet).map(row => [row[2], row[4]]),
    [['TITLE_EDIT_NEW', 1], ['TITLE_EDIT_SIGNATURE', 1]]);
}

function testSharedExactAliasesRevalidatedBeforeCounts() {
  for (const col of [9, 24]) for (const change of ['inactive', 'ambiguous', 'removed']) {
    const f = makeFixture({
      masters: [makeMaster('a', { count: 1 }), makeMaster('b')],
      aliases: [makeAlias('known', 'a', { count: 1 })],
      books: [makeBook('known 2', 'known', { uuid: editUuid(5) })]
    });
    const original = f.context.ensureSeriesRegistryAlias_;
    f.context.ensureSeriesRegistryAlias_ = (...args) => {
      if (change === 'inactive') f.masterSheet.rows[1][8] = 'INACTIVE';
      if (change === 'ambiguous') f.aliasSheet.rows.push(makeAlias('known', 'b'));
      if (change === 'removed') f.aliasSheet.rows.splice(1, 1);
      return original(...args);
    };
    assert.throws(() => triggerLibraryEdit(f, { range: f.catalogSheet.getRange(2, col) }),
      /integrity check failed|missing or inactive/);
    assert.equal(f.context.readLibraryEditQueue_().length, 1);
    assert.equal(f.masterSheet.rows[1][7], 1);
    assert.equal(f.masterSheet.writes, 0);
  }
}

function testIdleScansAndExistingWork() {
  const f = makeFixture({ books: [makeBook('known 1', 'known', { uuid: editUuid(1) })] });
  const { context: c, catalogSheet } = f;
  let clears = 0;
  let scans = 0;
  const read = c.readLibraryEditQueue_;
  c.readLibraryEditQueue_ = () => { scans++; return read(); };
  c.clearLibrarySearchCache_ = () => { clears++; };
  const isbn = () => triggerLibraryEdit(f, { range: catalogSheet.getRange(2, 19) });
  for (let i = 0; i < 50; i++) isbn();
  assert.equal(clears, 100, 'both triggers still invalidate the revision');
  assert.equal(scans, 50);
  assert.equal(f.lockCounts().acquired, 0);
  assert.equal(f.triggers.length, 0);
  f.setLockAvailable(false);
  triggerLibraryEdit(f, { range: catalogSheet.getRange(2, 22) });
  f.setLockAvailable(true);
  assert.equal(isbn().processed, 1, 'an older pending edit still gets a chance to run');
  assert.equal(read().length, 0);
  f.properties.set('newBookImport.pending.v1', JSON.stringify({
    source: f.spreadsheet.getId(), id: 'prior', limit: 20, attempts: 0
  }));
  assert.equal(isbn().importPending, true);
}

function testCatalogReadWidthAndProfile() {
  for (const bound of [true, false]) {
    const f = makeFixture({
      masters: [makeMaster('a', { canonical: 'known' })],
      aliases: [makeAlias('known', 'a')],
      books: [makeBook('known 1', 'known', { uuid: bound ? editUuid(4) : '' })]
    });
    const { context: c, catalogSheet } = f;
    const profiles = [];
    c.console.log = value => {
      if (String(value).startsWith('{"operation":"libraryEditUnit"')) profiles.push(JSON.parse(value));
    };
    const read = c.readLibraryEditCatalog_;
    let fullReads = 0;
    c.readLibraryEditCatalog_ = sheet => { fullReads++; return read(sheet); };
    assert.equal(triggerLibraryEdit(f, { range: catalogSheet.getRange(2, 9) }).processed, 1);
    assert.equal(fullReads, bound ? 0 : 1);
    assert.equal(profiles.length, 1);
    const profile = profiles[0];
    assert.equal(profile.ok, true);
    assert.equal(profile.catalog, bound ? 'uuid' : 'full');
    for (const name of ['prepare', 'catalog', 'resolve', 'edit', 'usage', 'flush', 'cache', 'ack']) {
      assert.ok(profile[name + 'Ms'] >= 0);
    }
    for (const name of ['preflight', 'link', 'key', 'aliases', 'uuid', 'cache']) assert.ok(profile.editStages[name + 'Ms'] >= 0);
    assert.ok(!JSON.stringify(profile).includes('known'));
  }
}

const tests = [
  testVerifiedImportKeepsCountsAndChecksLiveOwnership,
  testOnlyReconciledTitleDraftCanRetireWithoutBinding,
  testUnsafeTitleDraftStaysQueued,
  testSharedExactAliasesRevalidatedBeforeCounts,
  testIdleScansAndExistingWork,
  testCatalogReadWidthAndProfile,
  testDeferredGroupsNeverShareRegistrySnapshots,
  testDeferredManualClearRechecksExistingAlias,
  testDeferredRegistryReadBudgetsAndFinalCounts,
  testDeferredCountsReadLatestKeysAndSeparateOrdinaryCalls,
  testDeferredTitleRechecksOwnersAndIdentityBeforeWritingX,
  testDeferredAliasAppendRejectsConcurrentOwnerChange,
  testRecoveryCannotOverwriteKeyOfInactiveOrUnresolvedOwner,
  testRecoveryRegistryOrEmptyQueueCannotRehomeCuratedExtraSeries,
  testRecoveryUuidOnlyEventCannotReplaceCuratedSeriesOwner,
  testRecoveryRejectsObsoleteUnboundTitleWithUnregisteredCurrentKey,
  testRecoveryRejectsAmbiguousUnboundTitleBeforeAllocatingUuids,
  testRecoveryRejectsObsoleteUnboundTitleWhenClassificationWouldChange,
  testRecoveryCanRetireObsoleteUnboundTitleWhenAlreadyReconciled,
  testRecoveryRejectsTitleRenameOwnedByAnotherCuratedSeries,
  testRecoveryKeepsQueuedTitleRenameOnExistingCuratedSeries,
  testRecoveryRetainsQueuedTitleIntentWhenOrdinaryLinkFails,
  testRecoveryRetainsLostOrAmbiguousEstablishedIdentityIntents,
  testInstalledEditAfterRecoveryIdleReadKeepsRetryScheduling,
  testUuidAssignedAfterCaptureAdoptsCurrentBookAndManualKey,
  testEstablishedUuidOrBindingCannotFallBackToMatchingText,
  testUuidAssignedAfterCaptureCannotAdoptDuplicatedUuid,
  testRunBudgetYieldsUnstartedUnitsWithoutSpendingAttempts,
  testRecoveryBacksUpExactQueueAndReconcilesCurrentInputsBeforeRetiring,
  testRecoveryVerificationFailureRetainsQueueAndBackup,
  testRecoveryPreservesNewEventCapturedDuringReconciliation,
  testChunkedRecoveryBackupRoundTripsBindingsAttemptsAndUnicode,
  testRecoveryBackupReadbackFailureStopsBeforeCatalogWrites,
  testRetryRejectsAParentThatDoesNotMatchSavedSource,
  testUnresolvableDraftCannotExhaustOtherQueuedEdits,
  testManualClearPlanRejectsMovedBookBeforeWriting,
  testScheduledAttemptIsCheckpointedBeforeHeavyWork,
  testSimpleTriggerDoesNoRegistryScanOrLockWait,
  testInstalledBusyEditQueuesAndRecoversWithoutAnActiveSpreadsheet,
  testNewEnqueueSurvivesSuccessfulSnapshotConsumption,
  testQueuedTitlesFollowUuidThroughSortAndUseEarliestOldKey,
  testQueuedTitleReadsLaterManualNoteInsteadOfReplayingTitleIntent,
  testQueuedMultiColumnManualPasteAndClearUseLatestNotes,
  testLateSingleCellClearEventCannotMarkDerivedXAsManual,
  testQueuedBlankUuidAllocationIsUniqueAndRecoverableAfterPartialFailure,
  testRetryInterruptedUuidWriteBeforeAndAfterPersistence,
  testInterruptedUuidWriteRejectsAmbiguityAndLegacyBindingLoss,
  testUuidRepairBetweenAllocationFailureAndRetry,
  testSuccessiveEditsCanRetryInterruptedUuidAllocation,
  testUuidRepairRejectsSortDuringQueueRead,
  testUuidRepairRejectsSortOfTwoBlankRowsAtFlush,
  testPendingUuidDuplicateNeverResolvedByRowOrder,
  testUuidRepairKeepsProposalsSeparateFromEstablishedBindings,
  testUuidRepairDoesNotRepointWrittenOrAmbiguousProposals,
  testAmbiguousBlankUuidRowsFailClosedAndRetainQueue,
  testDuplicateValidUuidCannotRebindToAnotherBook,
  testBulkEditDrainsAtMostFourIdentitiesAndRetainsRemainingTokens,
  testOnlyRealFailuresSpendBoundedRetryAttempts,
  testLargeEditPayloadUsesBoundedPropertiesAndImmutableParts,
  testSetupAndRepeatedCapturesInstallOnlyOneRetry,
  testManualGroupNewNameUsesChosenKeyAndKeepsExistingCuratedName,
  testTitleConflictCannotRollBackAnotherUuidAfterAConcurrentSort,
  testLaterManualXSkipsTitleAliasLinksAndRollback,
  testTitleConflictRollbackRechecksLatestManualX,
  testExplicitClearPendingRecoversAmbiguousBaseAfterLockFailure,
  testFilteredRegistryAppendsPreserveFiltersAndTemplate,
  testManualOverrideKeepsSourcesAndMetadataThroughImport,
  testManualXEqualToAutoSurvivesTitleAndClassificationChanges,
  testManualXMultiColumnPasteAndClearRestoreAutomatic,
  testManualXIsCapturedBeforeLockFailureAndClearIsDurable,
  testUnknownManualKeySkipsAmbiguousTitleAndRegistersSafely,
  testManualNormalToExtraSameBaseKeepsAutomaticOwnerForClear,
  testKnownManualSeedIsBoundedAndPreflightsAllExpectedValues,
  testAutomaticWriteSkipsNewManualOverrideAndChangedSource,
  testActualReferencesOverrideCachedCountsAndCleanupIsIdempotent,
  testReviewPipeSeparatedReferencesKeepAndDeactivateHistory,
  testRetiredStatusesAndDuplicateOwnersFailClosed,
  testInactiveSignatureOwnerBlocksNewAliasBeforeAnyWrite,
  testImportRehomesOnlySafeZeroReferenceExtraOwner,
  testImportHaltsForLiveOrReviewProtectedExtraConflicts,
  testImportPromotesExistingIdAndReportsEarlierPassChanges,
  testNewEquivalentKeysShareOneMasterAndGuardCapacity,
  testAmbiguousSignaturesAreConserved,
  testExternalReferenceProtectsOrphanAndUnresolvedBookBlocksCleanup,
  testLastBookTitleEditFollowsCanonicalButKeepsManualNameAndMetadata,
  testGeneratedNameEquivalenceHandlesKanaCaseAndExtraPrefix,
  testMediaEditMColumnRunsInsideRegistryLockAndPromotesSameId,
  testTitleEditPreflightsInactiveAliasOwnerBeforeChangingX,
  testA1OnEditReturnsBeforeRegistryReads,
  testImportRepairsBlankExtraKeyToTheExistingSeriesId,
  testBlankTitleWithNormalAndExtraOwnersFailsClosedAsAmbiguous,
  testEmptyTitleRowsDoNotBlockUnrelatedOrphanDeletion,
  testLifecycleRehomeTransfersMissingGenreAndMediaSlots,
  testMetadataConflictPreservesMergeSourceButAllowsPlainOrphanDeletion,
  testConflictingMetadataFromMultipleSourcesBlocksAllLifecycleRehomes,
  testMetadataReadbackFailureKeepsLifecycleSourceAndAlias,
  testMetadataSnapshotChangeBlocksBeforeAnyMergeWrite,
];

tests.forEach(test => test());
console.log(`SeriesRegistry checks passed (${tests.length} scenarios).`);
