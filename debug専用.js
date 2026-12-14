/************************************************************
 * debug専用.gs
 * 楽天Kobo あらすじ取得トラブルシュート専用
 *
 * 目的:
 * - 任意keywordでKobo APIの返値を見る
 * - 指定行の title / author / publisher / series_key_auto から
 *   どんなkeywordを生成しているか見る
 * - 候補ごとの除外理由・日本語優先スコア・巻数判定を見る
 *
 * 注意:
 * - 本番データは書き換えない
 * - ログ確認専用
 * - Script Properties:
 *   - RAKUTEN_APP_ID
 *   - RAKUTEN_APKEY
 * 
 *   -console表示は　?debugImageStats=1
 *  
 ************************************************************/

const DBG_KOBO_CONFIG = {
  SHEET_NAME: '目録',

  COL: {
    TITLE: 9,       // I
    AUTHOR: 11,     // K
    PUBLISHER: 12,  // L
    ISBN: 19,       // S
    SERIES_KEY: 24, // X
    RAW: 25,        // Y
    SOURCE: 26      // Z
  },

  API_URL: 'https://openapi.rakuten.co.jp/services/api/Kobo/EbookSearch/20170426',

  // Kobo API対策。連打しすぎない。
  SLEEP_MS: 1200,

  // 返値確認用。APIの1ページ目だけ見る。
  HITS: 30,

  REFERER: 'https://script.google.com/',
  ORIGIN: 'https://script.google.com'
};


/**
 * 行番号デバッグ用プリセット。
 * ここを書き換えて実行する。
 */
function dbgKoboRowPreset_() {
  const rowNumber = 1449; // ←ここを書き換える
  dbgKoboRow_(rowNumber);
}


/**
 * 任意keyword検索用プリセット。
 * ここを書き換えて実行する。
 */
function dbgKoboKeywordSearchPreset_() {
  const keyword = 'もやしもん'; // ←ここを書き換える
  dbgKoboKeywordSearch_(keyword);
}


/**
 * 複数keywordをまとめて確認するプリセット。
 * 気になる作品名をここに入れて実行。
 */
function dbgKoboKeywordSearchBatchPreset_() {
  const keywords = [
    'デュラララ!! ×02',
    'デュラララ!! ×01',
    'デュラララ!! ×03'
  ];

  keywords.forEach((keyword, i) => {
    if (i > 0) Utilities.sleep(DBG_KOBO_CONFIG.SLEEP_MS);
    dbgKoboKeywordSearch_(keyword);
  });
}


/**
 * 指定行からKobo検索候補を作り、候補ごとの判定理由をログ出力する。
 *
 * @param {number} rowNumber 目録シート上の行番号
 */
function dbgKoboRow_(rowNumber) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(DBG_KOBO_CONFIG.SHEET_NAME);
  if (!sheet) throw new Error('シートが見つかりません: ' + DBG_KOBO_CONFIG.SHEET_NAME);

  const row = sheet.getRange(rowNumber, 1, 1, DBG_KOBO_CONFIG.COL.SOURCE).getDisplayValues()[0];

  const context = {
    rowNumber,
    title: row[DBG_KOBO_CONFIG.COL.TITLE - 1] || '',
    author: row[DBG_KOBO_CONFIG.COL.AUTHOR - 1] || '',
    publisher: row[DBG_KOBO_CONFIG.COL.PUBLISHER - 1] || '',
    isbn: row[DBG_KOBO_CONFIG.COL.ISBN - 1] || '',
    seriesKey: row[DBG_KOBO_CONFIG.COL.SERIES_KEY - 1] || '',
    raw: row[DBG_KOBO_CONFIG.COL.RAW - 1] || '',
    source: row[DBG_KOBO_CONFIG.COL.SOURCE - 1] || ''
  };

  const volumeInfo = dbgKoboExtractVolumeInfo_(context.title);
  const keywords = dbgKoboBuildKeywordCandidates_(context, volumeInfo);

  const allRecords = [];

  keywords.forEach((keyword, index) => {
    if (index > 0) Utilities.sleep(DBG_KOBO_CONFIG.SLEEP_MS);

    const response = dbgKoboFetchByKeyword_(keyword);
    const items = response.items || [];

    items.forEach((item, itemIndex) => {
      const analysis = dbgKoboAnalyzeItemForRow_(item, context, volumeInfo, keyword, itemIndex);
      allRecords.push(analysis);
    });
  });

  allRecords.sort((a, b) => b.score - a.score);

  const output = {
    mode: 'ROW_DEBUG',
    context: Object.assign({}, context, {
      volumeInfo
    }),
    keywords,
    totalCandidateCount: allRecords.length,
    acceptedCount: allRecords.filter(r => r.accepted).length,
    records: allRecords.slice(0, 80)
  };

  console.log(JSON.stringify(output, null, 2));
}


/**
 * 任意keywordでKobo APIを叩き、返値をログ出力する。
 * 行情報なし。APIが何を返すか確認する用途。
 *
 * @param {string} keyword
 */
function dbgKoboKeywordSearch_(keyword) {
  const response = dbgKoboFetchByKeyword_(keyword);
  const items = response.items || [];

  const records = items.map((item, index) => {
    const caption = dbgKoboCleanText_(item.itemCaption || '');
    const lang = dbgKoboAnalyzeCaptionLanguage_(caption, item.language);

    return {
      index,
      title: item.title || '',
      seriesName: item.seriesName || '',
      author: item.author || '',
      publisherName: item.publisherName || '',
      language: item.language || '',
      salesDate: item.salesDate || '',
      itemNumber: item.itemNumber || '',
      itemPrice: item.itemPrice || '',
      volumeInfo: dbgKoboExtractVolumeInfo_(
        [
          item.title || '',
          item.titleKana || '',
          item.seriesName || ''
        ].join(' ')
      ),
      captionLanguage: lang,
      isFreeTrial: dbgKoboIsFreeTrialItem_(item),
      itemCaptionPreview: caption.slice(0, 300),
      itemUrl: item.itemUrl || ''
    };
  });

  const output = {
    mode: 'KEYWORD_SEARCH',
    keyword,
    count: response.count,
    hits: response.hits,
    page: response.page,
    pageCount: response.pageCount,
    records
  };

  console.log(JSON.stringify(output, null, 2));
}


/**
 * Kobo APIをkeywordで検索する。
 *
 * @param {string} keyword
 * @returns {object}
 */
function dbgKoboFetchByKeyword_(keyword) {
  const props = PropertiesService.getScriptProperties();
  const appId = props.getProperty('RAKUTEN_APP_ID');
  const accessKey = props.getProperty('RAKUTEN_APKEY');

  if (!appId) throw new Error('Script Properties に RAKUTEN_APP_ID がありません。');
  if (!accessKey) throw new Error('Script Properties に RAKUTEN_APKEY がありません。');

  const url =
    DBG_KOBO_CONFIG.API_URL
    + '?format=json'
    + '&keyword=' + encodeURIComponent(keyword)
    + '&hits=' + encodeURIComponent(DBG_KOBO_CONFIG.HITS)
    + '&applicationId=' + encodeURIComponent(appId)
    + '&accessKey=' + encodeURIComponent(accessKey);

  const response = dbgKoboFetchWithRetry_(url, {
    method: 'get',
    muteHttpExceptions: true,
    headers: {
      Accept: 'application/json',
      Referer: DBG_KOBO_CONFIG.REFERER,
      Origin: DBG_KOBO_CONFIG.ORIGIN
    }
  }, 3);

  const status = response.getResponseCode();
  const text = response.getContentText();

  if (status !== 200) {
    return {
      keyword,
      status,
      errorBody: text.slice(0, 1000),
      items: []
    };
  }

  const json = JSON.parse(text);
  const items = (json.Items || []).map(obj => obj.Item).filter(Boolean);

  return {
    keyword,
    status,
    count: json.count,
    hits: json.hits,
    page: json.page,
    pageCount: json.pageCount,
    items
  };
}


/**
 * UrlFetchの一時失敗・429に少し強くする。
 *
 * @param {string} url
 * @param {object} options
 * @param {number} retryCount
 * @returns {HTTPResponse}
 */
function dbgKoboFetchWithRetry_(url, options, retryCount) {
  const max = Math.max(1, Number(retryCount || 3));

  for (let i = 0; i < max; i++) {
    try {
      const res = UrlFetchApp.fetch(url, options);
      const code = res.getResponseCode();

      if (code !== 429) return res;

      if (i >= max - 1) return res;

      Utilities.sleep(DBG_KOBO_CONFIG.SLEEP_MS * (i + 1));
    } catch (e) {
      if (i >= max - 1) throw e;
      Utilities.sleep(DBG_KOBO_CONFIG.SLEEP_MS * (i + 1));
    }
  }

  throw new Error('dbgKoboFetchWithRetry_: failed');
}


/**
 * 行情報からKobo検索keyword候補を作る。
 *
 * @param {object} context
 * @param {object|null} volumeInfo
 * @returns {string[]}
 */
function dbgKoboBuildKeywordCandidates_(context, volumeInfo) {
  const title = String(context.title || '').trim();
  const seriesKey = String(context.seriesKey || '').trim();
  const titleBase = dbgKoboDeriveTitleBase_(title, seriesKey);

  const raw = volumeInfo && volumeInfo.raw ? String(volumeInfo.raw).trim() : '';
  const num = volumeInfo && volumeInfo.number ? String(volumeInfo.number) : '';

  const candidates = [];

  function add(v) {
    const s = String(v || '').trim();
    if (!s) return;
    if (!candidates.includes(s)) candidates.push(s);
  }

  if (seriesKey && raw) add(seriesKey + '*' + raw);
  if (seriesKey && num && raw !== num) add(seriesKey + '*' + num);

  if (titleBase && raw) add(titleBase + '*' + raw);
  if (titleBase && num && raw !== num) add(titleBase + '*' + num);

  add(title);

  if (titleBase && titleBase !== title) add(titleBase);
  if (seriesKey && seriesKey !== titleBase) add(seriesKey);

  // 括弧内ルビ・副題を落とした候補
  const noParen = title
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (noParen && noParen !== title) add(noParen);

  return candidates;
}


/**
 * Kobo候補1件を、指定行に対して分析する。
 *
 * @param {object} item
 * @param {object} context
 * @param {object|null} rowVolumeInfo
 * @param {string} keyword
 * @param {number} itemIndex
 * @returns {object}
 */
function dbgKoboAnalyzeItemForRow_(item, context, rowVolumeInfo, keyword, itemIndex) {
  const itemTitle = item.title || '';
  const itemSeries = item.seriesName || '';
  const itemAuthor = item.author || '';
  const itemPublisher = item.publisherName || '';
  const caption = dbgKoboCleanText_(item.itemCaption || '');

  const itemVolumeInfo = dbgKoboExtractVolumeInfo_(
    [
      itemTitle,
      item.titleKana || '',
      itemSeries
    ].join(' ')
  );

  const rowTitleBase = dbgKoboDeriveTitleBase_(context.title, context.seriesKey);

  const titleMatch = dbgKoboHasTitleMatch_(rowTitleBase, context.seriesKey, itemTitle, itemSeries);
  const titleIdentityMatch = dbgKoboHasTitleIdentityMatch_(rowTitleBase, context.seriesKey, itemTitle, itemSeries);
  const volumeMatch = dbgKoboHasVolumeMatch_(rowVolumeInfo, itemVolumeInfo);
  const authorMatch = dbgKoboHasLooseAuthorMatch_(context.author, itemAuthor);
  const publisherMatch = dbgKoboHasLoosePublisherMatch_(context.publisher, itemPublisher);
  const freeTrial = dbgKoboIsFreeTrialItem_(item);
  const captionLanguage = dbgKoboAnalyzeCaptionLanguage_(caption, item.language);
  const japaneseTextScore = dbgKoboGetJapaneseTextScore_(caption, item.language);

  const riskyLatinBase = dbgKoboIsRiskyShortLatinBase_(rowTitleBase || context.seriesKey || context.title);

  const rejectReasons = [];

  if (!caption || caption.length < 20) {
    rejectReasons.push('CAPTION_TOO_SHORT');
  }

  if (freeTrial) {
    rejectReasons.push('FREE_TRIAL_ITEM');
  }

  if (rowVolumeInfo && rowVolumeInfo.number && itemVolumeInfo && itemVolumeInfo.number) {
    if (rowVolumeInfo.number !== itemVolumeInfo.number) {
      rejectReasons.push('VOLUME_MISMATCH');
    }
  }

  if (!titleMatch) {
    rejectReasons.push('TITLE_MISMATCH');
  }

  // 短い英字タイトルは危険。
  // titleが完全同一級でない場合、作者か出版社のゆる一致がないと危ない。
  if (riskyLatinBase && !titleIdentityMatch && !authorMatch && !publisherMatch) {
    rejectReasons.push('RISKY_SHORT_LATIN_WITHOUT_AUTHOR_OR_PUBLISHER');
  }

  // 短い英字で、出版社だけ一致してもDolls系誤爆が残る場合を見たいので警告扱い。
  const warnings = [];
  if (riskyLatinBase && !authorMatch && publisherMatch) {
    warnings.push('RISKY_SHORT_LATIN_PUBLISHER_ONLY');
  }

  let score = 0;

  if (titleMatch) score += 500;
  if (titleIdentityMatch) score += 300;
  if (volumeMatch === true) score += 250;
  if (authorMatch) score += 180;
  if (publisherMatch) score += 120;
  if (caption.length >= 40) score += Math.min(200, Math.floor(caption.length / 4));

  score += japaneseTextScore;

  if (freeTrial) score -= 1000;
  if (rejectReasons.length) score -= 3000;

  const accepted = rejectReasons.length === 0;

  return {
    keyword,
    itemIndex,
    accepted,
    score,
    rejectReasons,
    warnings,

    rowTitle: context.title || '',
    rowSeriesKey: context.seriesKey || '',
    rowAuthor: context.author || '',
    rowPublisher: context.publisher || '',
    rowVolumeInfo,

    itemTitle,
    itemSeries,
    itemAuthor,
    itemPublisher,
    itemLanguage: item.language || '',
    itemVolumeInfo,

    titleMatch,
    titleIdentityMatch,
    volumeMatch,
    authorMatch,
    publisherMatch,
    riskyLatinBase,

    captionLanguage,
    japaneseTextScore,
    captionLength: caption.length,
    itemCaptionPreview: caption.slice(0, 300),
    itemUrl: item.itemUrl || ''
  };
}


/**
 * タイトルから検索用baseを作る。
 *
 * @param {string} title
 * @param {string} seriesKey
 * @returns {string}
 */
function dbgKoboDeriveTitleBase_(title, seriesKey) {
  const sk = String(seriesKey || '').trim();
  if (sk && !/^__extra__/.test(sk)) return sk;

  let s = String(title || '').trim();

  s = s
    .replace(/[：:]\s*.*$/, '')
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/\b(?:vol\.?|volume)\s*\d+$/i, '')
    .replace(/(?:第)?[0-9０-９]+(?:巻|巻目|集|号)?$/i, '')
    .replace(/(?:第)?[一二三四五六七八九十壱弐参〇零]+(?:巻|巻目|集|号)?$/i, '')
    .replace(/\s+[0-9０-９]+$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  return s || String(title || '').trim();
}


/**
 * 巻数情報を抽出する。
 * rawは検索keyword用に元表記寄りで持つ。
 *
 * @param {string} text
 * @returns {{number:number, raw:string}|null}
 */
function dbgKoboExtractVolumeInfo_(text) {
  const original = String(text || '');
  const s = original.normalize('NFKC');

  let m =
    s.match(/(?:第)?(\d{1,3})(?:巻|巻目|集|号|話)/i) ||
    s.match(/(?:vol\.?|volume)\s*(\d{1,3})/i) ||
    s.match(/(?:^|[\s._-])(\d{1,3})(?:$|[\s)）(（])/);

  if (m) {
    return {
      number: Number(m[1]),
      raw: m[1]
    };
  }

  m = s.match(/(?:第)?([一二三四五六七八九十壱弐参〇零]{1,5})(?:巻|巻目|集|号|話)/);
  if (m) {
    const n = dbgKoboParseJapaneseNumber_(m[1]);
    if (n) {
      return {
        number: n,
        raw: m[1]
      };
    }
  }

  return null;
}


/**
 * 漢数字をざっくり数値化する。
 *
 * @param {string} value
 * @returns {number|null}
 */
function dbgKoboParseJapaneseNumber_(value) {
  const s = String(value || '')
    .replace(/零|〇/g, '0')
    .replace(/壱/g, '一')
    .replace(/弐/g, '二')
    .replace(/参/g, '三')
    .trim();

  if (/^\d+$/.test(s)) return Number(s);

  const map = {
    一: 1,
    二: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9
  };

  if (map[s]) return map[s];
  if (s === '十') return 10;

  let m = s.match(/^([一二三四五六七八九])?十([一二三四五六七八九])?$/);
  if (m) {
    const tens = m[1] ? map[m[1]] : 1;
    const ones = m[2] ? map[m[2]] : 0;
    return tens * 10 + ones;
  }

  return null;
}


/**
 * 巻数一致判定。
 *
 * @param {object|null} rowVolume
 * @param {object|null} itemVolume
 * @returns {boolean|null}
 */
function dbgKoboHasVolumeMatch_(rowVolume, itemVolume) {
  if (!rowVolume || !rowVolume.number) return null;
  if (!itemVolume || !itemVolume.number) return null;
  return rowVolume.number === itemVolume.number;
}


/**
 * タイトル一致判定。
 *
 * @param {string} rowTitleBase
 * @param {string} rowSeriesKey
 * @param {string} itemTitle
 * @param {string} itemSeries
 * @returns {boolean}
 */
function dbgKoboHasTitleMatch_(rowTitleBase, rowSeriesKey, itemTitle, itemSeries) {
  const base = dbgKoboNormalizeTitle_(rowTitleBase || rowSeriesKey);
  const series = dbgKoboNormalizeTitle_(rowSeriesKey);
  const title = dbgKoboNormalizeTitle_([itemTitle, itemSeries].join(' '));

  if (!base || !title) return false;

  if (title.includes(base)) return true;
  if (series && title.includes(series)) return true;

  return false;
}


/**
 * 強めのタイトル同一判定。
 *
 * @param {string} rowTitleBase
 * @param {string} rowSeriesKey
 * @param {string} itemTitle
 * @param {string} itemSeries
 * @returns {boolean}
 */
function dbgKoboHasTitleIdentityMatch_(rowTitleBase, rowSeriesKey, itemTitle, itemSeries) {
  const base = dbgKoboNormalizeTitle_(rowTitleBase || rowSeriesKey);
  const series = dbgKoboNormalizeTitle_(rowSeriesKey);
  const itemTitleOnly = dbgKoboNormalizeTitle_(
    String(itemTitle || '')
      .replace(/\d{1,3}巻?$/i, '')
      .replace(/vol\.?\s*\d{1,3}$/i, '')
  );
  const itemSeriesOnly = dbgKoboNormalizeTitle_(itemSeries);

  if (!base) return false;

  if (itemSeriesOnly && (itemSeriesOnly === base || itemSeriesOnly === series)) return true;
  if (itemTitleOnly && (itemTitleOnly === base || itemTitleOnly === series)) return true;

  return false;
}


/**
 * 作者ゆる一致。
 *
 * @param {string} sheetAuthor
 * @param {string} koboAuthor
 * @returns {boolean}
 */
function dbgKoboHasLooseAuthorMatch_(sheetAuthor, koboAuthor) {
  const a = dbgKoboNormalizePersonOrPublisher_(sheetAuthor);
  const b = dbgKoboNormalizePersonOrPublisher_(koboAuthor);

  if (!a || !b) return false;
  if (a.includes(b) || b.includes(a)) return true;

  const aTokens = dbgKoboBuildNameTokens_(a);
  const bTokens = dbgKoboBuildNameTokens_(b);

  return aTokens.some(token => bTokens.includes(token));
}


/**
 * 出版社ゆる一致。
 *
 * @param {string} sheetPublisher
 * @param {string} koboPublisher
 * @returns {boolean}
 */
function dbgKoboHasLoosePublisherMatch_(sheetPublisher, koboPublisher) {
  const a = dbgKoboNormalizePersonOrPublisher_(sheetPublisher);
  const b = dbgKoboNormalizePersonOrPublisher_(koboPublisher);

  if (!a || !b) return false;
  if (a.includes(b) || b.includes(a)) return true;

  const aliasA = dbgKoboPublisherAlias_(a);
  const aliasB = dbgKoboPublisherAlias_(b);

  if (aliasA && aliasB && aliasA === aliasB) return true;

  const aTokens = dbgKoboBuildNameTokens_(a);
  const bTokens = dbgKoboBuildNameTokens_(b);

  return aTokens.some(token => bTokens.includes(token));
}


/**
 * 出版社別名マップ。
 *
 * @param {string} s
 * @returns {string}
 */
function dbgKoboPublisherAlias_(s) {
  const x = String(s || '').toLowerCase();

  if (/スクウェア|スクエア|スクエニ|squareenix|square/.test(x)) return 'square_enix';
  if (/集英社|shueisha/.test(x)) return 'shueisha';
  if (/講談社|kodansha/.test(x)) return 'kodansha';
  if (/白泉社|hakusensha/.test(x)) return 'hakusensha';
  if (/一迅社|ichijinsha/.test(x)) return 'ichijinsha';
  if (/角川|kadokawa/.test(x)) return 'kadokawa';
  if (/マッグガーデン|maggarden|maggarden/.test(x)) return 'mag_garden';
  if (/幻冬舎|gentosha/.test(x)) return 'gentosha';
  if (/リイド社|leed/.test(x)) return 'leed';
  if (/太田出版|ohta/.test(x)) return 'ohta';
  if (/メディアファクトリー|mediafactory/.test(x)) return 'media_factory';

  return '';
}


/**
 * 本文が日本語かを見る。
 *
 * @param {string} text
 * @param {string} apiLanguage
 * @returns {object}
 */
function dbgKoboAnalyzeCaptionLanguage_(text, apiLanguage) {
  const s = String(text || '');
  const jaChars = (s.match(/[ぁ-んァ-ヶ一-龠]/g) || []).length;
  const latinChars = (s.match(/[A-Za-z]/g) || []).length;
  const total = Math.max(1, jaChars + latinChars);

  let type = 'UNKNOWN';
  if (jaChars >= 20 && jaChars / total >= 0.35) type = 'JA';
  else if (jaChars > 0 && latinChars > 0) type = 'MIXED';
  else if (jaChars === 0 && latinChars >= 40) type = 'LATIN_ONLY';

  return {
    apiLanguage: apiLanguage || '',
    type,
    jaChars,
    latinChars,
    jaRatio: Math.round((jaChars / total) * 1000) / 1000
  };
}


/**
 * 日本語本文優先スコア。
 *
 * @param {string} text
 * @param {string} apiLanguage
 * @returns {number}
 */
function dbgKoboGetJapaneseTextScore_(text, apiLanguage) {
  const lang = String(apiLanguage || '').toUpperCase();
  const analysis = dbgKoboAnalyzeCaptionLanguage_(text, apiLanguage);

  let score = 0;

  if (lang === 'JA') score += 300;
  if (analysis.jaChars >= 20) score += 500;
  if (analysis.jaRatio >= 0.35) score += 300;

  if (analysis.jaChars === 0 && analysis.latinChars >= 80) score -= 700;

  return score;
}


/**
 * 無料お試し版除外。
 *
 * @param {object} item
 * @returns {boolean}
 */
function dbgKoboIsFreeTrialItem_(item) {
  const s = [
    item.title || '',
    item.subTitle || '',
    item.seriesName || '',
    item.itemCaption || ''
  ].join('\n');

  return /無料お試し版|期間限定無料|無料版|お試し版/.test(s);
}


/**
 * 短い英字タイトルの危険判定。
 *
 * @param {string} value
 * @returns {boolean}
 */
function dbgKoboIsRiskyShortLatinBase_(value) {
  const s = dbgKoboNormalizeTitle_(value);

  if (!s) return false;

  // 日本語を含むなら対象外
  if (/[ぁ-んァ-ヶ一-龠]/.test(String(value || ''))) return false;

  // 短い英字・一般語系
  if (/^[a-z0-9]{1,8}$/.test(s)) return true;

  const riskyWords = [
    'dolls',
    'doll',
    'world',
    'game',
    'note',
    'death',
    'brain',
    'storming',
    'teens',
    'fantastic',
    'trick'
  ];

  return riskyWords.includes(s);
}


/**
 * タイトル比較用正規化。
 *
 * @param {string} value
 * @returns {string}
 */
function dbgKoboNormalizeTitle_(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[【】『』「」\[\]（）()〈〉《》]/g, '')
    .replace(/[・･\s　:_\-—–‐.,，、。!！?？'’"“”]/g, '')
    .replace(/巻|巻目|第/g, '')
    .trim();
}


/**
 * 作者/出版社比較用正規化。
 *
 * @param {string} value
 * @returns {string}
 */
function dbgKoboNormalizePersonOrPublisher_(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\d{4}-?/g, ' ')
    .replace(/[()（）\[\]【】『』「」]/g, ' ')
    .replace(/[×・･\/／,，、＋+&＆]/g, ' ')
    .replace(/[.\-‐–—_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}


/**
 * 2文字以上tokenを作る。
 *
 * @param {string} value
 * @returns {string[]}
 */
function dbgKoboBuildNameTokens_(value) {
  return String(value || '')
    .split(/\s+/)
    .map(s => s.trim())
    .filter(s => s.length >= 2);
}


/**
 * テキスト整形。
 *
 * @param {string} value
 * @returns {string}
 */
function dbgKoboCleanText_(value) {
  return String(value || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}



// Bound spreadsheet menu only. Never log cell contents, mutate a revision,
// acquire a build lock or read/write the shared dataset cache.
function profileSeriesOrderFullFirst_() {
  return profileSeriesOrderReads_(false);
}

function profileSeriesOrderCheckedFirst_() {
  return profileSeriesOrderReads_(true);
}

function profileSeriesOrderReads_(checkedFirst) {
  const ui = SpreadsheetApp.getUi();
  const before = getLibraryDatasetRevision_();
  const start = Date.now();
  const sheet = getLibrarySpreadsheet_().getSheetByName(CONFIG.SHEETS.SERIES_ORDER);
  if (!sheet) return ui.alert('series_order シートが見つかりません。');
  const rows = sheet.getLastRow();
  const cols = sheet.getLastColumn();
  const setupMs = Date.now() - start;
  if (rows < 2 || cols < 4) return ui.alert('比較できる並び順の範囲がありません。');
  const timings = {};
  function run(checked) {
    const t = Date.now();
    const values = checked ? readCheckedSeriesOrders_(sheet, rows, cols, timings)
      : sheet.getRange(1, 1, rows, cols).getValues();
    timings[checked ? 'checkedMs' : 'fullMs'] = Date.now() - t;
    return values;
  }
  const first = run(checkedFirst);
  const second = run(!checkedFirst);
  const full = checkedFirst ? second : first;
  const checked = checkedFirst ? first : second;
  const after = getLibraryDatasetRevision_();
  const stable = before !== 'unavailable' && before === after;
  const inputs = values => {
    const entries = [];
    for (let c = 2; c + 1 < cols; c += 3) {
      const id = String(values[1][c] || '').trim();
      if (!id) continue;
      for (let r = 2; r < values.length; r++) {
        const uuid = normalizeBookUuid_(values[r][c]);
        const order = normalizeSeriesOrderNumber_(values[r][c + 1]);
        if (uuid && order !== null) entries.push([c, r, id, uuid, order]);
      }
    }
    return entries;
  };
  const expected = inputs(full);
  const equal = JSON.stringify(expected) === JSON.stringify(inputs(checked));
  const result = { checkedFirst, rows, cols, setupMs, timings, entries: expected.length, equal, stable };
  console.log(JSON.stringify(result));
  ui.alert('シリーズの並び順を比較', [
    checkedFirst ? '範囲確認から実行' : '全範囲から実行',
    rows + ' 行 × ' + cols + ' 列　範囲取得 ' + setupMs + ' ms',
    '全範囲　' + timings.fullMs + ' ms（' + rows * cols + ' セル）',
    '範囲確認あり　' + timings.checkedMs + ' ms（' + timings.orderCellsRead + ' セル取得）',
    '後続確認 ' + (timings.orderTailMs || 0) + '／値の取得 ' + timings.orderFetchMs + ' ms',
    timings.orderProbeFailures ? '後続確認が失敗したため全範囲を取得' :
      (checked.length < rows ? '後続は空欄。先頭 ' + checked.length + ' 行を取得' : '全範囲を取得'),
    !stable ? '版の確認不可または変更あり。再計測してください。' :
      (equal ? '一致' : '不一致') + '（全範囲の並び順 ' + expected.length + ' 件）',
    '同一実行内の比較です。逆順でも計測できます。'
  ].join('\n'), ui.ButtonSet.OK);
  return result;
}

// 各方式が各位置に1回ずつ、直前の方式との組み合わせも1回ずつになる順番。
// 同一実行中の読み取り再利用を避けたい場合は、各回の先頭同士を比較する。
function profileCatalogCurrentFirst_() {
  return profileCatalogReads_(['current', 'batch', 'data', 'full']);
}

function profileCatalogBatchFirst_() {
  return profileCatalogReads_(['batch', 'full', 'current', 'data']);
}

function profileCatalogFullFirst_() {
  return profileCatalogReads_(['full', 'data', 'batch', 'current']);
}

function profileCatalogDataFirst_() {
  return profileCatalogReads_(['data', 'current', 'full', 'batch']);
}

function profileCatalogReads_(order) {
  const ui = SpreadsheetApp.getUi();
  const labels = { current: '現行', batch: '一括検証', full: '全行', data: 'データ先行' };
  const cols = (CONFIG.COL.WEBAPP_MAX || CONFIG.COL.SERIES_KEY_AUTO) - CONFIG.COL.TITLE + 1;
  const before = getLibraryDatasetRevision_();
  const samples = {};
  const timings = order.map(mode => {
    const perf = {};
    const start = Date.now();
    if (mode === 'data') {
      // 最初のシート取得の待ち時間が移るだけかを調べる。先行分も合計に含める。
      const data = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.SHEETS.DATA);
      perf.dataFirstMs = Date.now() - start;
      if (!data) throw new Error('先行取得するデータシートが見つかりません。');
    }
    samples[mode] = mode === 'current' || mode === 'data'
      ? loadMainBookData_(perf)
      : readCatalogForProfile_(mode === 'batch', cols, perf);
    return { mode, ms: Date.now() - start, perf };
  });
  const after = getLibraryDatasetRevision_();
  const stable = before !== 'unavailable' && before === after;
  // 時間外に行の順番と全列の表示値を照合する。セルの中身は返却・記録しない。
  const expected = samples.current;
  const equal = order.every(mode => samples[mode].length === expected.length &&
    samples[mode].every((row, i) => row.length === cols && row.every((v, j) => v === expected[i][j])));
  const result = { timings, books: expected.length, cols, equal, stable };
  console.log(JSON.stringify(result));
  const lines = timings.map(({mode, ms, perf}, i) => {
    const setup = (perf.catalogOpenMs || 0) + (perf.catalogSheetMs || 0);
    const read = (perf.catalogRangeMs || 0) + (perf.catalogDisplayValuesMs || 0);
    return (i + 1) + '. ' + labels[mode] + ' ' + ms + ' ms（' +
      [perf.dataFirstMs || 0, setup, perf.catalogLastRowMs || 0, read].join('／') + '）' +
      (perf.catalogFallbackScanMs != null ? ' 列走査あり' : '');
  });
  lines.unshift('合計（データ先行／目録準備／行確認／範囲読取）単位 ms');
  lines.push((equal ? '全方式一致' : '不一致') + '（現行 ' + expected.length + ' 冊 × ' + cols + ' 列）',
    stable ? '版一致' : '版の変更または確認不可。再計測してください。',
    '別の実行と比べるときは先頭の結果を使ってください。');
  ui.alert('目録の読み込み比較', lines.join('\n'), ui.ButtonSet.OK);
  return result;
}

// 一括検証はヒントの次行まで、全行方式はシートの末尾までを一度に読む。
function readCatalogForProfile_(batch, cols, perf) {
  const mark = createLibraryStageTimer_(perf);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  mark('catalogOpenMs');
  const sheet = ss.getSheetByName(CONFIG.SHEETS.MAIN);
  mark('catalogSheetMs');
  if (!sheet) throw new Error('目録シートが見つかりません。');
  const max = sheet.getMaxRows();
  let hint = null;
  if (batch) {
    try {
      const data = ss.getSheetByName(CONFIG.SHEETS.DATA);
      const a1 = (CONFIG.WEBAPP && CONFIG.WEBAPP.MAIN_LAST_ROW_A1) || 'L2';
      const raw = data && data.getRange(a1).getDisplayValue();
      const n = Math.floor(Number(String(raw || '').replace(/,/g, '').trim()));
      if (n >= 2 && n <= max) hint = n;
      if (n === 1 && sheet.getLastRow() <= 1) hint = 1;
    } catch (e) {
      // ヒントだけが取得できない場合は現行と同じタイトル列走査に戻す。
      hint = null;
    }
  }
  mark('catalogLastRowMs');
  const hasTitle = row => String(row[CONFIG.IDX.TITLE] || '')
    .replace(/\u00A0/g, ' ').replace(/[\u200B\uFEFF]/g, '').trim() !== '';
  function fetchRows(last) {
    if (last <= 1) return [];
    const range = sheet.getRange(2, CONFIG.COL.TITLE, last - 1, cols);
    mark('catalogRangeMs');
    const values = range.getDisplayValues();
    mark('catalogDisplayValuesMs');
    return values;
  }
  if (hint === 1 || max <= 1) return [];
  let values;
  if (!batch) {
    values = fetchRows(max);
  } else {
    if (hint !== null) {
      values = fetchRows(Math.min(hint + 1, max));
      if (!hasTitle(values[hint - 2]) || (hint < max && hasTitle(values[hint - 1]))) {
        hint = null;
      }
      mark('catalogLastRowMs');
    }
    if (hint === null) {
      const last = getLastDataRow(sheet, CONFIG.COL.TITLE);
      mark('catalogFallbackScanMs');
      perf.catalogLastRowMs += perf.catalogFallbackScanMs;
      values = fetchRows(last);
    }
  }
  const rows = values.filter(hasTitle);
  mark('catalogFilterMs');
  return rows;
}

function profileUncachedLibraryBuild_() {
  const ui = SpreadsheetApp.getUi();
  const before = getLibraryDatasetRevision_();
  const perf = {};
  const t = Date.now();
  const dataset = buildLibraryDataset_(perf);
  const ms = Date.now() - t;
  const stable = before !== 'unavailable' && before === getLibraryDatasetRevision_();
  const valid = isLibraryDatasetValid_(dataset);
  const ordered = dataset.index.filter(book => Number.isFinite(book.seriesOrder)).length;
  const result = { ms, stable, valid, books: dataset.rows.length, ordered, perf };
  console.log(JSON.stringify(result));
  ui.alert('蔵書データの作成時間', [
    '共有キャッシュの読み書きなし　' + ms + ' ms',
    '蔵書 ' + result.books + ' 冊／並び順の適用 ' + ordered + ' 冊',
    '目録 ' + perf.buildCatalogMs + '／シリーズ台帳 ' + perf.seriesRegistryLookupMs + ' ms',
    '並び順の取得 ' + perf.seriesOrderReadMs + ' ms（準備 ' + (perf.seriesOrderSetupMs || 0) +
      '／読み取り ' + (perf.seriesOrderValuesMs || 0) + ' ms）',
    '後続確認 ' + (perf.orderTailMs || 0) + ' ms／取得 ' + (perf.orderCellsRead || 0) + ' セル',
    '並び順の照合 ' + perf.seriesOrderJoinMs + ' ms',
    stable && valid ? 'データ検査済み・版一致' : 'データまたは版の確認に失敗。再計測してください。'
  ].join('\n'), ui.ButtonSet.OK);
  return result;
}

function debugLibraryDatasetSize_() {
  const t0 = Date.now();
  const dataset = buildLibraryDataset_();
  const t1 = Date.now();

  const json = JSON.stringify(dataset);
  const byteSize = Utilities.newBlob(json).getBytes().length;
  const chunkSize = CACHE_CONFIG.CHUNK_SIZE;
  const chunkCount = Math.max(1, Math.ceil(json.length / chunkSize));

  console.log(JSON.stringify({
    rows: Array.isArray(dataset.rows) ? dataset.rows.length : 0,
    index: Array.isArray(dataset.index) ? dataset.index.length : 0,
    jsonChars: json.length,
    jsonBytes: byteSize,
    jsonKB: Math.round(byteSize / 1024),
    jsonMB: Math.round(byteSize / 1024 / 1024 * 100) / 100,
    chunkSize,
    chunkCount,
    buildMs: t1 - t0
  }, null, 2));
}


/************************************************************
 * debug: 図書館Webアプリ dataset サイズ検証
 *
 * 目的:
 * - 現在のY列あらすじ込みdatasetサイズを測る
 * - Y列あらすじを空にした仮想datasetサイズを測る
 * - Y列あらすじとZ列あらすじ_SOURCEを空にした仮想datasetサイズを測る
 * - 検索レスポンスにsummaryがある/ない場合のサイズ差を見る
 * - 本番キャッシュキーを壊さず、debug専用キーでput/get速度を見る
 *
 * 注意:
 * - スプレッドシート本体は変更しない
 * - 本番の CACHE_CONFIG.LIBRARY_DATASET_KEY は消さない
 * - debug用CacheServiceだけ一時使用する
 ************************************************************/

const DEBUG_LIBRARY_SIZE_CONFIG = {
  CACHE_KEY_FULL: 'debug_library_dataset_size_full',
  CACHE_KEY_NO_SUMMARY: 'debug_library_dataset_size_no_summary',
  CACHE_TTL_SECONDS: 300,

  // 検索レスポンス検証用。
  // keyword: '' なら先頭から指定件数をサンプル化。
  SAMPLE_KEYWORD: '',
  SAMPLE_LIMIT: 30
};

/**
 * datasetサイズ比較メイン。
 * Apps Script上でこの関数を手動実行する。
 *
 * @returns {Object}
 */
function debugCompareLibraryDatasetSize_() {
  const result = debugCompareLibraryDatasetSizeCore_(DEBUG_LIBRARY_SIZE_CONFIG.SAMPLE_KEYWORD, DEBUG_LIBRARY_SIZE_CONFIG.SAMPLE_LIMIT);
  console.log(JSON.stringify(result, null, 2));
  return result;
}

/**
 * キーワードを変えて検索レスポンスサイズも見たい時用。
 * ここを書き換えて実行する。
 *
 * @returns {Object}
 */
function debugCompareLibraryDatasetSizePreset_() {
  const keyword = 'よつばと'; // ←必要に応じて変更
  const limit = 30;           // ←必要に応じて変更

  const result = debugCompareLibraryDatasetSizeCore_(keyword, limit);
  console.log(JSON.stringify(result, null, 2));
  return result;
}

/**
 * datasetサイズ比較本体。
 *
 * @param {string} keyword 検索レスポンス検証用キーワード。空なら先頭から抽出。
 * @param {number} limit 検索レスポンス検証用の最大件数。
 * @returns {Object}
 */
function debugCompareLibraryDatasetSizeCore_(keyword, limit) {
  const t0 = Date.now();

  const dataset = buildLibraryDataset_();
  const t1 = Date.now();

  const noSummaryDataset = stripSummaryRawFromDatasetForDebug_(dataset);
  const noSynopsisFieldsDataset = stripSummaryAndRawFromDatasetForDebug_(dataset);

  const t2 = Date.now();

  const fullSize = measureJsonPayloadForDebug_('dataset_full_current_Y_and_Z', dataset);
  const noSummarySize = measureJsonPayloadForDebug_('dataset_no_Y_summary', noSummaryDataset);
  const noSynopsisFieldsSize = measureJsonPayloadForDebug_('dataset_no_Y_summary_no_Z_source', noSynopsisFieldsDataset);

  const fullCache = debugCacheRoundTripForDebug_(DEBUG_LIBRARY_SIZE_CONFIG.CACHE_KEY_FULL, dataset);
  const noSummaryCache = debugCacheRoundTripForDebug_(DEBUG_LIBRARY_SIZE_CONFIG.CACHE_KEY_NO_SUMMARY, noSummaryDataset);

  const searchSample = buildSearchResponseSampleForDebug_(dataset, keyword, limit);
  const searchWithSummarySize = measureJsonPayloadForDebug_(
    'search_response_with_summary',
    searchSample.booksWithSummary
  );
  const searchNoSummarySize = measureJsonPayloadForDebug_(
    'search_response_no_summary',
    searchSample.booksNoSummary
  );

  const t3 = Date.now();

  return {
    mode: 'LIBRARY_DATASET_SIZE_COMPARE',
    generatedAt: new Date().toISOString(),

    config: {
      webappMaxCol: CONFIG.COL.WEBAPP_MAX,
      reservedCol: CONFIG.COL.RESERVED,
      summaryCol: CONFIG.COL.SUMMARY,
      summarySourceCol: CONFIG.COL.SUMMARY_SOURCE,
      reservedIndex: CONFIG.IDX.RESERVED,
      summaryIndex: CONFIG.IDX.SUMMARY,
      summarySourceIndex: CONFIG.IDX.SUMMARY_SOURCE,
      productionCacheKey: CACHE_CONFIG.LIBRARY_DATASET_KEY,
      chunkSize: CACHE_CONFIG.CHUNK_SIZE,
      ttlSeconds: CACHE_CONFIG.TTL_SECONDS
    },

    counts: {
      rows: Array.isArray(dataset.rows) ? dataset.rows.length : 0,
      index: Array.isArray(dataset.index) ? dataset.index.length : 0,
      suggestTitles: dataset.suggest && Array.isArray(dataset.suggest.titles) ? dataset.suggest.titles.length : 0,
      suggestYomis: dataset.suggest && Array.isArray(dataset.suggest.yomis) ? dataset.suggest.yomis.length : 0,
      suggestAuthors: dataset.suggest && Array.isArray(dataset.suggest.authors) ? dataset.suggest.authors.length : 0
    },

    timingMs: {
      buildDataset: t1 - t0,
      cloneDatasets: t2 - t1,
      total: t3 - t0
    },

    datasetSize: {
      fullCurrent: fullSize,
      noSummaryY: noSummarySize,
      noSummaryYAndSourceZ: noSynopsisFieldsSize,
      diffFullMinusNoSummaryY: buildPayloadDiffForDebug_(fullSize, noSummarySize),
      diffFullMinusNoSynopsisFields: buildPayloadDiffForDebug_(fullSize, noSynopsisFieldsSize)
    },

    cacheRoundTrip: {
      fullCurrent: fullCache,
      noSummaryY: noSummaryCache
    },

    searchResponseSample: {
      keyword: String(keyword || ''),
      limit: Number(limit || 0),
      matchedCount: searchSample.matchedCount,
      sampledCount: searchSample.sampledCount,
      withSummary: searchWithSummarySize,
      noSummary: searchNoSummarySize,
      diffWithMinusNoSummary: buildPayloadDiffForDebug_(searchWithSummarySize, searchNoSummarySize)
    }
  };
}

/**
 * Y列あらすじだけを空にした仮想datasetを作る。
 * 実データは変更しない。
 *
 * @param {Object} dataset
 * @returns {Object}
 */
function stripSummaryRawFromDatasetForDebug_(dataset) {
  const summaryIndex = CONFIG.IDX.SUMMARY;

  return {
    rows: (dataset.rows || []).map(row => {
      const next = row.slice();
      if (summaryIndex >= 0 && summaryIndex < next.length) {
        next[summaryIndex] = '';
      }
      return next;
    }),
    index: dataset.index || [],
    suggest: dataset.suggest || {},
    advancedOptions: dataset.advancedOptions || {}
  };
}

/**
 * 旧名互換の関数。
 * 現在はY列あらすじとZ列あらすじ_SOURCEを空にした仮想datasetを作る。
 *
 * @param {Object} dataset
 * @returns {Object}
 */
function stripSummaryAndRawFromDatasetForDebug_(dataset) {
  const summaryIndex = CONFIG.IDX.SUMMARY;
  const sourceIndex = CONFIG.IDX.SUMMARY_SOURCE;

  return {
    rows: (dataset.rows || []).map(row => {
      const next = row.slice();

      if (summaryIndex >= 0 && summaryIndex < next.length) {
        next[summaryIndex] = '';
      }
      if (sourceIndex >= 0 && sourceIndex < next.length) {
        next[sourceIndex] = '';
      }

      return next;
    }),
    index: dataset.index || [],
    suggest: dataset.suggest || {},
    advancedOptions: dataset.advancedOptions || {}
  };
}

/**
 * JSON payloadのサイズを測定する。
 *
 * @param {string} label
 * @param {*} value
 * @returns {Object}
 */
function measureJsonPayloadForDebug_(label, value) {
  const t0 = Date.now();
  const json = JSON.stringify(value);
  const stringifyMs = Date.now() - t0;

  const byteSize = Utilities.newBlob(json, 'application/json').getBytes().length;
  const chunkSize = Number(CACHE_CONFIG.CHUNK_SIZE || 90000);

  return {
    label,
    jsonChars: json.length,
    jsonBytes: byteSize,
    jsonKB: Math.round(byteSize / 1024),
    jsonMB: Math.round((byteSize / 1024 / 1024) * 100) / 100,
    chunkSize,
    chunkCountByChars: Math.max(1, Math.ceil(json.length / chunkSize)),
    estimatedChunkCountByBytes: Math.max(1, Math.ceil(byteSize / chunkSize)),
    stringifyMs
  };
}

/**
 * 2つのpayload測定結果の差分。
 *
 * @param {Object} bigger
 * @param {Object} smaller
 * @returns {Object}
 */
function buildPayloadDiffForDebug_(bigger, smaller) {
  const bytes = Number(bigger.jsonBytes || 0) - Number(smaller.jsonBytes || 0);
  const chars = Number(bigger.jsonChars || 0) - Number(smaller.jsonChars || 0);

  return {
    jsonCharsDiff: chars,
    jsonBytesDiff: bytes,
    jsonKBDiff: Math.round(bytes / 1024),
    jsonMBDiff: Math.round((bytes / 1024 / 1024) * 100) / 100,
    reductionRate: bigger.jsonBytes
      ? Math.round((bytes / Number(bigger.jsonBytes)) * 1000) / 10 + '%'
      : '0%'
  };
}

/**
 * debug専用キーでCacheServiceのput/getを試す。
 * 本番キャッシュキーは触らない。
 *
 * @param {string} key
 * @param {*} value
 * @returns {Object}
 */
function debugCacheRoundTripForDebug_(key, value) {
  const result = {
    cacheKey: key,
    putOk: false,
    putMs: 0,
    getMs: 0,
    restored: false,
    restoredRows: 0,
    error: ''
  };

  try {
    clearCachedJson_(key);

    const t0 = Date.now();
    result.putOk = putCachedJson_(key, value, DEBUG_LIBRARY_SIZE_CONFIG.CACHE_TTL_SECONDS);
    result.putMs = Date.now() - t0;

    const t1 = Date.now();
    const restored = getCachedJson_(key);
    result.getMs = Date.now() - t1;

    result.restored = !!(
      restored &&
      Array.isArray(restored.rows) &&
      Array.isArray(restored.index) &&
      restored.rows.length === (value.rows || []).length &&
      restored.index.length === (value.index || []).length
    );

    result.restoredRows = restored && Array.isArray(restored.rows)
      ? restored.rows.length
      : 0;

    clearCachedJson_(key);
  } catch (e) {
    result.error = e && e.stack ? e.stack : String(e);
    try {
      clearCachedJson_(key);
    } catch (ignore) {}
  }

  return result;
}

/**
 * 検索レスポンスのサンプルを作る。
 * 現行の検索ロジックに近く、index.searchKeyで絞り込む。
 *
 * @param {Object} dataset
 * @param {string} keyword
 * @param {number} limit
 * @returns {{matchedCount:number, sampledCount:number, booksWithSummary:Object[], booksNoSummary:Object[]}}
 */
function buildSearchResponseSampleForDebug_(dataset, keyword, limit) {
  const rows = Array.isArray(dataset.rows) ? dataset.rows : [];
  const index = Array.isArray(dataset.index) ? dataset.index : [];

  const nKeyword = normalizeKana(keyword || '');
  const max = Math.max(1, Number(limit || 30));

  const matchedRows = [];
  const matchedIndex = [];
  let matchedCount = 0;

  for (let i = 0; i < rows.length; i++) {
    const idx = index[i] || {};
    const ok = !nKeyword || (idx.searchKey && idx.searchKey.includes(nKeyword));
    if (!ok) continue;

    matchedCount++;

    if (matchedRows.length < max) {
      matchedRows.push(rows[i]);
      matchedIndex.push(idx);
    }
  }

  const booksWithSummary = mapRowsToBooks_(matchedRows, matchedIndex);
  const booksNoSummary = booksWithSummary.map(book => {
    const next = Object.assign({}, book);
    next.summary = '';
    return next;
  });

  return {
    matchedCount,
    sampledCount: booksWithSummary.length,
    booksWithSummary,
    booksNoSummary
  };
}






/************************************************************
 * debug: Webアプリ初期ロード / dataset構築ボトルネック調査
 *
 * 目的:
 * - buildLibraryDataset_() の工程別時間を測る
 * - getLibraryDataset_() の cache miss / cache hit を分けて測る
 * - 初期表示時に呼ばれる3API相当
 *   getSuggestData / getAdvancedSearchOptions / getPreviewIndex
 *   の重さを確認する
 *
 * 注意:
 * - 本番データは変更しない
 * - 本番キャッシュを消す関数は明示的に分ける
 ************************************************************/

/**
 * 大本命調査メイン。
 * まずこれを実行する。
 */
function debugFindLibraryLoadBottleneck_() {
  const result = {
    mode: 'FIND_LIBRARY_LOAD_BOTTLENECK',
    generatedAt: new Date().toISOString(),
    productionCacheKey: CACHE_CONFIG.LIBRARY_DATASET_KEY,
    chunkSize: CACHE_CONFIG.CHUNK_SIZE,
    results: {}
  };

  // 1. buildLibraryDataset_() の工程別計測
  result.results.buildProfile = debugProfileBuildLibraryDataset_();

  // 2. キャッシュなし/ありの getLibraryDataset_() を計測
  result.results.cacheFlow = debugProfileLibraryDatasetCacheFlow_();

  // 3. 初期表示API 3本相当の重さを計測
  result.results.initialApis = debugProfileInitialLoadApis_();

  console.log(JSON.stringify(result, null, 2));
  return result;
}

/**
 * buildLibraryDataset_() と同等処理を工程別に計測する。
 * 既存 buildLibraryDataset_() は変更しない。
 */
function debugProfileBuildLibraryDataset_() {
  const marks = [];
  const mark = label => marks.push({ label, ms: Date.now() });

  mark('start');

  const rows = loadMainBookData_();
  mark('loadMainBookData');

  const genreMaster = getGenreMasterData_();
  mark('getGenreMasterData');

  const publisherOptions = getPublisherOptions_();
  mark('getPublisherOptions');

  const seriesRegistry = loadSeriesRegistryLookup_();
  mark('loadSeriesRegistry');

  const index = [];
  const titleSet = new Set();
  const yomiSet = new Set();
  const authorSet = new Set();
  const genreSet = new Set();
  const releaseYearSet = new Set();

  rows.forEach(row => {
    const title = row[CONFIG.IDX.TITLE] || '';
    const yomi = row[CONFIG.IDX.YOMIGANA] || '';
    const author = row[CONFIG.IDX.AUTHOR] || '';
    const rawSeriesKeyAuto = row[CONFIG.IDX.SERIES_KEY_AUTO] || '';
    const resolvedSeries = resolveSeriesRegistryKey_(rawSeriesKeyAuto, seriesRegistry);
    const seriesKeyAuto = resolvedSeries ? resolvedSeries.seriesId : rawSeriesKeyAuto;
    const volume = extractVolumeNumber(title);
    const publisher = row[CONFIG.IDX.PUBLISHER] || '';
    const released = row[CONFIG.IDX.RELEASED] || '';
    const genreText = row[CONFIG.IDX.GENRE] || '';

    const rawGenres = String(genreText)
      .split(',')
      .map(v => v.trim())
      .filter(v => v !== '');
    (resolvedSeries && Array.isArray(resolvedSeries.media) ? resolvedSeries.media : [])
      .map(value => String(value || '').trim())
      .filter(Boolean)
      .forEach(value => {
        if (!rawGenres.includes(value)) rawGenres.push(value);
      });

    const genreMeta = [];
    const genres = {
      story: [],
      theme: [],
      mood: [],
      status: [],
      media: []
    };

    rawGenres.forEach(genre => {
      genreSet.add(genre);
      const category = genreMaster.genreToCategory[genre];
      if (!category) return;

      switch (category) {
        case 'ストーリー':
          genres.story.push(genre);
          genreMeta.push({ name: genre, category: 'story' });
          break;
        case '題材':
          genres.theme.push(genre);
          genreMeta.push({ name: genre, category: 'theme' });
          break;
        case '雰囲気':
          genres.mood.push(genre);
          genreMeta.push({ name: genre, category: 'mood' });
          break;
        case '状況':
          genres.status.push(genre);
          genreMeta.push({ name: genre, category: 'status' });
          break;
        case '媒体':
          genres.media.push(genre);
          genreMeta.push({ name: genre, category: 'media' });
          break;
      }
    });

    const normalizedTitle = normalizeKana(title);
    const normalizedYomi = normalizeKana(yomi);
    const normalizedAuthor = normalizeKana(author);
    const releasedYm = normalizeReleasedYm_(released);

    if (releasedYm) {
      releaseYearSet.add(Math.floor(releasedYm / 100));
    }

    index.push({
      title: normalizedTitle,
      yomi: normalizedYomi,
      author: normalizedAuthor,
      searchKey: buildSearchKey_(title, yomi, author),
      publisher: String(publisher).trim(),
      genresRaw: rawGenres,
      genres,
      genreMeta,
      seriesKeyAuto,
      seriesSourceKey: rawSeriesKeyAuto,
      isExtraSeries: resolvedSeries
        ? Boolean(resolvedSeries.isExtra)
        : /^__extra__/.test(String(rawSeriesKeyAuto || '')),
      seriesDisplayTitle: buildSeriesDisplayTitle_(title),
      volume,
      isMainVolume: Number(volume) > 0,
      ownedMaxVolume: 0,
      releasedYm: releasedYm
    });

    if (title) titleSet.add(title);
    if (yomi) yomiSet.add(yomi);
    if (author) authorSet.add(author);
  });

  mark('buildIndexAndSuggestSets');

  const seriesMaxMap = buildSeriesMaxVolumeMap_({ index });
  mark('buildSeriesMaxVolumeMap');

  const seriesGroupMap = new Map();

  index.forEach((item, i) => {
    if (!item || !item.seriesKeyAuto) return;

    if (!seriesGroupMap.has(item.seriesKeyAuto)) {
      seriesGroupMap.set(item.seriesKeyAuto, { indices: [], titles: [] });
    }

    const group = seriesGroupMap.get(item.seriesKeyAuto);
    group.indices.push(i);
    group.titles.push(rows[i] ? (rows[i][CONFIG.IDX.TITLE] || '') : '');
  });

  mark('buildSeriesGroupMap');

  const seriesMetaMap = new Map();

  seriesGroupMap.forEach((group, key) => {
    seriesMetaMap.set(key, {
      count: group.indices.length,
      searchTitle: chooseSeriesSearchTitle_(group.titles)
    });
  });

  mark('buildSeriesMetaMap_chooseSearchTitle');

  index.forEach((item, i) => {
    if (!item) return;

    const meta = item.seriesKeyAuto ? seriesMetaMap.get(item.seriesKeyAuto) : null;
    const seriesCount = meta ? Number(meta.count || 0) : 0;
    const seriesSearchTitle = meta ? (meta.searchTitle || '') : '';
    const isExtraSeries = Boolean(item.isExtraSeries);

    if (item.seriesKeyAuto) {
      item.ownedMaxVolume = seriesMaxMap.get(item.seriesKeyAuto) || 0;
    } else {
      item.ownedMaxVolume = 0;
    }

    item.seriesCount = seriesCount;
    item.seriesSearchTitle = seriesSearchTitle;
    item.isExtraSeries = isExtraSeries;
    item.links = buildBookSearchLinks_(
      rows[i] ? (rows[i][CONFIG.IDX.TITLE] || '') : '',
      seriesSearchTitle,
      seriesCount,
      isExtraSeries
    );
  });

  mark('attachSeriesMetaAndLinks');

  const sortedReleaseYears = Array.from(releaseYearSet).sort((a, b) => a - b);
  let releaseYears = [];

  if (sortedReleaseYears.length) {
    const minYear = sortedReleaseYears[0] - 1;
    const maxYear = sortedReleaseYears[sortedReleaseYears.length - 1] + 2;
    for (let y = minYear; y <= maxYear; y++) {
      releaseYears.push(String(y));
    }
  }

  mark('buildReleaseYears');

  const dataset = {
    rows,
    index,
    suggest: {
      titles : Array.from(titleSet),
      yomis  : Array.from(yomiSet),
      authors: Array.from(authorSet),
      genres : Array.from(genreSet)
    },
    advancedOptions: {
      publishers : publisherOptions,
      storyGenres: genreMaster.options.story,
      themeGenres: genreMaster.options.theme,
      moodGenres : genreMaster.options.mood,
      statusGenres: genreMaster.options.status,
      mediaGenres: genreMaster.options.media,
      releaseYears: releaseYears
    }
  };

  mark('assembleDataset');

  const size = debugMeasurePayloadBrief_(dataset);
  mark('measureDatasetSize');

  return {
    rows: rows.length,
    index: index.length,
    seriesGroupCount: seriesGroupMap.size,
    suggestCounts: {
      titles: titleSet.size,
      yomis: yomiSet.size,
      authors: authorSet.size,
      genres: genreSet.size
    },
    size,
    timings: debugBuildTimingDiffs_(marks)
  };
}

/**
 * getLibraryDataset_() のキャッシュなし/ありを計測。
 * 本番キャッシュを一度消すので、実行タイミングに注意。
 */
function debugProfileLibraryDatasetCacheFlow_() {
  const cacheKey = CACHE_CONFIG.LIBRARY_DATASET_KEY;
  const result = {};

  clearLibrarySearchCache_();

  let t0 = Date.now();
  const missDataset = getLibraryDataset_();
  result.cacheMissGetLibraryDatasetMs = Date.now() - t0;
  result.cacheMissRows = missDataset && Array.isArray(missDataset.rows) ? missDataset.rows.length : 0;

  t0 = Date.now();
  const hitDataset1 = getLibraryDataset_();
  result.cacheHit1GetLibraryDatasetMs = Date.now() - t0;
  result.cacheHit1Rows = hitDataset1 && Array.isArray(hitDataset1.rows) ? hitDataset1.rows.length : 0;

  t0 = Date.now();
  const hitDataset2 = getLibraryDataset_();
  result.cacheHit2GetLibraryDatasetMs = Date.now() - t0;
  result.cacheHit2Rows = hitDataset2 && Array.isArray(hitDataset2.rows) ? hitDataset2.rows.length : 0;

  result.cacheKey = cacheKey;
  return result;
}

/**
 * 初期表示時に呼ばれる3API相当の処理時間を見る。
 * DOMContentLoaded側では fetchSuggestData / fetchAdvancedOptions / fetchPreviewIndex が走る。
 */
function debugProfileInitialLoadApis_() {
  const result = {};

  clearLibrarySearchCache_();

  let t0 = Date.now();
  const suggest = getSuggestData();
  result.first_getSuggestDataMs = Date.now() - t0;
  result.suggestCounts = {
    titles: Array.isArray(suggest.titles) ? suggest.titles.length : 0,
    yomis: Array.isArray(suggest.yomis) ? suggest.yomis.length : 0,
    authors: Array.isArray(suggest.authors) ? suggest.authors.length : 0,
    genres: Array.isArray(suggest.genres) ? suggest.genres.length : 0
  };
  result.suggestSize = debugMeasurePayloadBrief_(suggest);

  t0 = Date.now();
  const advanced = getAdvancedSearchOptions();
  result.second_getAdvancedSearchOptionsMs = Date.now() - t0;
  result.advancedSize = debugMeasurePayloadBrief_(advanced);

  t0 = Date.now();
  const preview = getPreviewIndex();
  result.third_getPreviewIndexMs = Date.now() - t0;
  result.previewCount = Array.isArray(preview) ? preview.length : 0;
  result.previewSize = debugMeasurePayloadBrief_(preview);

  t0 = Date.now();
  const suggest2 = getSuggestData();
  result.cacheHit_getSuggestDataAgainMs = Date.now() - t0;
  result.suggest2Size = debugMeasurePayloadBrief_(suggest2);

  return result;
}

/**
 * 簡易payloadサイズ測定。
 */
function debugMeasurePayloadBrief_(value) {
  const json = JSON.stringify(value);
  const bytes = Utilities.newBlob(json, 'application/json').getBytes().length;

  return {
    jsonChars: json.length,
    jsonBytes: bytes,
    jsonKB: Math.round(bytes / 1024),
    jsonMB: Math.round((bytes / 1024 / 1024) * 100) / 100
  };
}

/**
 * mark配列から差分msを作る。
 */
function debugBuildTimingDiffs_(marks) {
  const out = [];
  for (let i = 1; i < marks.length; i++) {
    out.push({
      step: `${marks[i - 1].label} -> ${marks[i].label}`,
      ms: marks[i].ms - marks[i - 1].ms
    });
  }

  const first = marks[0];
  const last = marks[marks.length - 1];

  return {
    totalMs: last.ms - first.ms,
    steps: out
  };
}



/************************************************************
 * debug: データ!L2 の最終行キャッシュ利用検証
 *
 * 目的:
 * - 従来の getLastDataRow(sheet, TITLE) 方式
 * - データ!L2 の数式結果を使う方式
 * - sheet.getLastRow() 方式
 * を比較し、loadMainBookData_() のボトルネック改善幅を見る。
 *
 * 注意:
 * - 本番データは変更しない
 * - 本番 loadMainBookData_() は変更しない
 * - キャッシュは触らない
 ************************************************************/

const DEBUG_LAST_ROW_CELL_CONFIG = {
  DATA_SHEET_NAME: 'データ',
  LAST_ROW_A1: 'L2',
  TRIALS: 5
};

/**
 * データ!L2 の最終行キャッシュ方式を検証するメイン関数。
 * まずこれを手動実行する。
 *
 * @returns {Object}
 */
function debugCompareLoadMainBookDataWithLastRowCell_() {
  const result = debugCompareLoadMainBookDataWithLastRowCellCore_(
    DEBUG_LAST_ROW_CELL_CONFIG.TRIALS
  );

  console.log(JSON.stringify(result, null, 2));
  return result;
}

/**
 * 試行回数を変えたい場合用。
 *
 * @returns {Object}
 */
function debugCompareLoadMainBookDataWithLastRowCellPreset_() {
  const trials = 10;
  const result = debugCompareLoadMainBookDataWithLastRowCellCore_(trials);

  console.log(JSON.stringify(result, null, 2));
  return result;
}

/**
 * 比較本体。
 *
 * @param {number} trials
 * @returns {Object}
 */
function debugCompareLoadMainBookDataWithLastRowCellCore_(trials) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const mainSheet = ss.getSheetByName(CONFIG.SHEETS.MAIN);
  const dataSheet = ss.getSheetByName(DEBUG_LAST_ROW_CELL_CONFIG.DATA_SHEET_NAME);

  if (!mainSheet) {
    throw new Error('目録シートが見つかりません: ' + CONFIG.SHEETS.MAIN);
  }
  if (!dataSheet) {
    throw new Error('データシートが見つかりません: ' + DEBUG_LAST_ROW_CELL_CONFIG.DATA_SHEET_NAME);
  }

  const trialCount = Math.max(1, Number(trials || 1));
  const webappEndCol = CONFIG.COL.WEBAPP_MAX || CONFIG.COL.SERIES_KEY_AUTO;
  const colCount = webappEndCol - CONFIG.COL.TITLE + 1;

  const lastRowCellValue = readDebugLastRowCell_();
  const sheetLastRow = mainSheet.getLastRow();

  const runs = {
    current_getLastDataRow: [],
    formulaCell_L2: [],
    sheet_getLastRow: []
  };

  // 先に1回軽く読む。GAS/Sheets側の初回ウォームアップ揺れを少し逃がす。
  try {
    mainSheet.getRange(1, CONFIG.COL.TITLE, 1, 1).getDisplayValue();
    dataSheet.getRange(DEBUG_LAST_ROW_CELL_CONFIG.LAST_ROW_A1).getDisplayValue();
  } catch (e) {
    console.warn('warmup failed:', e);
  }

  for (let i = 0; i < trialCount; i++) {
    runs.current_getLastDataRow.push(
      measureLoadMainBookDataVariantForDebug_({
        label: 'current_getLastDataRow',
        lastRowGetter: function() {
          return getLastDataRow(mainSheet, CONFIG.COL.TITLE);
        },
        mainSheet,
        colCount
      })
    );

    runs.formulaCell_L2.push(
      measureLoadMainBookDataVariantForDebug_({
        label: 'formulaCell_L2',
        lastRowGetter: function() {
          return readDebugLastRowCell_();
        },
        mainSheet,
        colCount
      })
    );

    runs.sheet_getLastRow.push(
      measureLoadMainBookDataVariantForDebug_({
        label: 'sheet_getLastRow',
        lastRowGetter: function() {
          return mainSheet.getLastRow();
        },
        mainSheet,
        colCount
      })
    );
  }

  return {
    mode: 'COMPARE_LOAD_MAIN_BOOK_DATA_WITH_LAST_ROW_CELL',
    generatedAt: new Date().toISOString(),
    config: {
      mainSheetName: CONFIG.SHEETS.MAIN,
      dataSheetName: DEBUG_LAST_ROW_CELL_CONFIG.DATA_SHEET_NAME,
      lastRowCell: DEBUG_LAST_ROW_CELL_CONFIG.LAST_ROW_A1,
      titleCol: CONFIG.COL.TITLE,
      webappMaxCol: CONFIG.COL.WEBAPP_MAX,
      colCount,
      trials: trialCount
    },
    observed: {
      lastRowCellValue,
      sheetGetLastRow: sheetLastRow,
      maxRows: mainSheet.getMaxRows()
    },
    summary: {
      current_getLastDataRow: summarizeDebugRuns_(runs.current_getLastDataRow),
      formulaCell_L2: summarizeDebugRuns_(runs.formulaCell_L2),
      sheet_getLastRow: summarizeDebugRuns_(runs.sheet_getLastRow)
    },
    runs
  };
}

/**
 * データ!L2 の最終行値を読む。
 *
 * @returns {number}
 */
function readDebugLastRowCell_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const dataSheet = ss.getSheetByName(DEBUG_LAST_ROW_CELL_CONFIG.DATA_SHEET_NAME);
  if (!dataSheet) return 1;

  const value = dataSheet
    .getRange(DEBUG_LAST_ROW_CELL_CONFIG.LAST_ROW_A1)
    .getDisplayValue();

  const n = Number(String(value || '').replace(/,/g, '').trim());
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}

/**
 * loadMainBookData_() 相当の読み取りを、lastRow取得方法だけ差し替えて測る。
 *
 * @param {{
 *   label: string,
 *   lastRowGetter: Function,
 *   mainSheet: GoogleAppsScript.Spreadsheet.Sheet,
 *   colCount: number
 * }} params
 * @returns {Object}
 */
function measureLoadMainBookDataVariantForDebug_(params) {
  const label = params.label;
  const sheet = params.mainSheet;
  const colCount = params.colCount;

  const t0 = Date.now();
  const lastRow = Number(params.lastRowGetter()) || 1;
  const t1 = Date.now();

  if (lastRow <= 1) {
    return {
      label,
      lastRow,
      rawRows: 0,
      filteredRows: 0,
      lastRowMs: t1 - t0,
      readValuesMs: 0,
      filterMs: 0,
      totalMs: Date.now() - t0,
      error: ''
    };
  }

  let values = [];
  let error = '';

  const t2 = Date.now();
  try {
    values = sheet
      .getRange(2, CONFIG.COL.TITLE, lastRow - 1, colCount)
      .getDisplayValues();
  } catch (e) {
    error = e && e.stack ? e.stack : String(e);
  }
  const t3 = Date.now();

  let filtered = [];
  if (!error) {
    filtered = values.filter(row => {
      const title = String(row[CONFIG.IDX.TITLE] || '')
        .replace(/\u00A0/g, ' ')
        .replace(/\u200B/g, '')
        .replace(/\uFEFF/g, '')
        .trim();
      return title !== '';
    });
  }
  const t4 = Date.now();

  return {
    label,
    lastRow,
    rawRows: values.length,
    filteredRows: filtered.length,
    lastRowMs: t1 - t0,
    readValuesMs: t3 - t2,
    filterMs: t4 - t3,
    totalMs: t4 - t0,
    error
  };
}

/**
 * 実行結果配列の要約。
 *
 * @param {Object[]} runs
 * @returns {Object}
 */
function summarizeDebugRuns_(runs) {
  const valid = (runs || []).filter(r => !r.error);
  if (!valid.length) {
    return {
      count: 0,
      errorCount: (runs || []).length,
      avgTotalMs: 0,
      avgLastRowMs: 0,
      avgReadValuesMs: 0,
      avgFilterMs: 0,
      minTotalMs: 0,
      maxTotalMs: 0,
      lastRowValues: []
    };
  }

  const avg = key => Math.round(
    valid.reduce((sum, r) => sum + Number(r[key] || 0), 0) / valid.length
  );

  const totals = valid.map(r => Number(r.totalMs || 0));

  return {
    count: valid.length,
    errorCount: (runs || []).length - valid.length,
    avgTotalMs: avg('totalMs'),
    avgLastRowMs: avg('lastRowMs'),
    avgReadValuesMs: avg('readValuesMs'),
    avgFilterMs: avg('filterMs'),
    minTotalMs: Math.min.apply(null, totals),
    maxTotalMs: Math.max.apply(null, totals),
    lastRowValues: Array.from(new Set(valid.map(r => r.lastRow))),
    rawRowsValues: Array.from(new Set(valid.map(r => r.rawRows))),
    filteredRowsValues: Array.from(new Set(valid.map(r => r.filteredRows)))
  };
}

function debugClearLibrarySearchCache_() {
  clearLibrarySearchCache_();
}

function debugGetInitialSearchData_() {
  const data = getInitialSearchData();

  console.log(JSON.stringify({
    suggest: {
      titles: data.suggest.titles.length,
      yomis: data.suggest.yomis.length,
      authors: data.suggest.authors.length,
      genres: data.suggest.genres.length
    },
    advancedOptions: {
      publishers: data.advancedOptions.publishers.length,
      storyGenres: data.advancedOptions.storyGenres.length,
      themeGenres: data.advancedOptions.themeGenres.length,
      moodGenres: data.advancedOptions.moodGenres.length,
      statusGenres: data.advancedOptions.statusGenres.length,
      mediaGenres: data.advancedOptions.mediaGenres.length,
      releaseYears: data.advancedOptions.releaseYears.length
    },
    previewIndex: data.previewIndex.length
  }, null, 2));
}


/**
 * 初期API統合の効果比較
 *
 * 比較対象:
 * - 旧方式: getSuggestData + getAdvancedSearchOptions + getPreviewIndex
 * - 新方式: getInitialSearchData
 *
 * 注意:
 * - 本番データは変更しない
 * - 検索キャッシュは比較のために削除する
 */
function debugCompareInitialSearchApiIntegration_() {
  const result = {
    mode: 'COMPARE_INITIAL_SEARCH_API_INTEGRATION',
    generatedAt: new Date().toISOString(),
    cacheKey: CACHE_CONFIG.LIBRARY_DATASET_KEY,
    results: {}
  };

  // 旧方式：キャッシュなし状態から3APIを順番に呼ぶ
  clearLibrarySearchCache_();

  let t0 = Date.now();
  const oldSuggest = getSuggestData();
  const oldAdvanced = getAdvancedSearchOptions();
  const oldPreview = getPreviewIndex();
  result.results.oldThreeApisCacheMiss = {
    totalMs: Date.now() - t0,
    suggestCounts: {
      titles: Array.isArray(oldSuggest.titles) ? oldSuggest.titles.length : 0,
      yomis: Array.isArray(oldSuggest.yomis) ? oldSuggest.yomis.length : 0,
      authors: Array.isArray(oldSuggest.authors) ? oldSuggest.authors.length : 0,
      genres: Array.isArray(oldSuggest.genres) ? oldSuggest.genres.length : 0
    },
    advancedCounts: {
      publishers: Array.isArray(oldAdvanced.publishers) ? oldAdvanced.publishers.length : 0,
      storyGenres: Array.isArray(oldAdvanced.storyGenres) ? oldAdvanced.storyGenres.length : 0,
      themeGenres: Array.isArray(oldAdvanced.themeGenres) ? oldAdvanced.themeGenres.length : 0,
      moodGenres: Array.isArray(oldAdvanced.moodGenres) ? oldAdvanced.moodGenres.length : 0,
      statusGenres: Array.isArray(oldAdvanced.statusGenres) ? oldAdvanced.statusGenres.length : 0,
      mediaGenres: Array.isArray(oldAdvanced.mediaGenres) ? oldAdvanced.mediaGenres.length : 0,
      releaseYears: Array.isArray(oldAdvanced.releaseYears) ? oldAdvanced.releaseYears.length : 0
    },
    previewCount: Array.isArray(oldPreview) ? oldPreview.length : 0,
    payloadSize: debugMeasurePayloadBrief_({
      suggest: oldSuggest,
      advancedOptions: oldAdvanced,
      previewIndex: oldPreview
    })
  };

  // 新方式：キャッシュなし状態から統合APIを1回呼ぶ
  clearLibrarySearchCache_();

  t0 = Date.now();
  const unified = getInitialSearchData();
  result.results.newUnifiedApiCacheMiss = {
    totalMs: Date.now() - t0,
    suggestCounts: {
      titles: Array.isArray(unified.suggest.titles) ? unified.suggest.titles.length : 0,
      yomis: Array.isArray(unified.suggest.yomis) ? unified.suggest.yomis.length : 0,
      authors: Array.isArray(unified.suggest.authors) ? unified.suggest.authors.length : 0,
      genres: Array.isArray(unified.suggest.genres) ? unified.suggest.genres.length : 0
    },
    advancedCounts: {
      publishers: Array.isArray(unified.advancedOptions.publishers) ? unified.advancedOptions.publishers.length : 0,
      storyGenres: Array.isArray(unified.advancedOptions.storyGenres) ? unified.advancedOptions.storyGenres.length : 0,
      themeGenres: Array.isArray(unified.advancedOptions.themeGenres) ? unified.advancedOptions.themeGenres.length : 0,
      moodGenres: Array.isArray(unified.advancedOptions.moodGenres) ? unified.advancedOptions.moodGenres.length : 0,
      statusGenres: Array.isArray(unified.advancedOptions.statusGenres) ? unified.advancedOptions.statusGenres.length : 0,
      mediaGenres: Array.isArray(unified.advancedOptions.mediaGenres) ? unified.advancedOptions.mediaGenres.length : 0,
      releaseYears: Array.isArray(unified.advancedOptions.releaseYears) ? unified.advancedOptions.releaseYears.length : 0
    },
    previewCount: Array.isArray(unified.previewIndex) ? unified.previewIndex.length : 0,
    payloadSize: debugMeasurePayloadBrief_(unified)
  };

  // キャッシュあり状態での旧方式
  t0 = Date.now();
  const oldSuggestHit = getSuggestData();
  const oldAdvancedHit = getAdvancedSearchOptions();
  const oldPreviewHit = getPreviewIndex();
  result.results.oldThreeApisCacheHit = {
    totalMs: Date.now() - t0,
    previewCount: Array.isArray(oldPreviewHit) ? oldPreviewHit.length : 0,
    payloadSize: debugMeasurePayloadBrief_({
      suggest: oldSuggestHit,
      advancedOptions: oldAdvancedHit,
      previewIndex: oldPreviewHit
    })
  };

  // キャッシュあり状態での新方式
  t0 = Date.now();
  const unifiedHit = getInitialSearchData();
  result.results.newUnifiedApiCacheHit = {
    totalMs: Date.now() - t0,
    previewCount: Array.isArray(unifiedHit.previewIndex) ? unifiedHit.previewIndex.length : 0,
    payloadSize: debugMeasurePayloadBrief_(unifiedHit)
  };

  console.log(JSON.stringify(result, null, 2));
  return result;
}

/**
 * Editor-only cold read diagnostic. No Sheet/Property writes or ScriptCache access.
 * UserCache isolates temporary entries from the production ScriptCache item limit.
 * Its put/get timings are a scope-specific comparison, not production cacheWriteMs.
 */
function diagnoseLibraryColdRead_() {
  const startedAt = Date.now();
  const perf = {};
  const result = {
    mode: 'READ_ONLY_COLD_DIAGNOSTIC',
    cacheScope: 'USER',
    productionScriptCacheTouched: false,
    sharedLockAcquired: false,
    ttlSeconds: 60,
    cacheItemLimit: 1000,
    userCacheOccupancyKnown: false,
    timingsMs: {},
    counts: {},
    validDataset: false,
    inconsistent: false,
    revisionCheckAvailable: false,
    cacheRoundTripVerified: false,
    cacheWriteSkipped: false,
    cleanupAttempted: false,
    cleanupOk: true,
    dependencyLogsSuppressed: false,
    errorStage: null,
    ok: false
  };
  let cache = null;
  const diagnosticKeys = [];
  let stage = 'revisionBefore';
  let revisionBefore = 'unavailable';
  let revisionAfterBuild = 'unavailable';
  let revisionAfter = 'unavailable';
  const measure = (name, action) => {
    stage = name;
    const at = Date.now();
    try { return action(); }
    finally { result.timingsMs[name] = Math.max(0, Date.now() - at); }
  };
  try {
    stage = 'revisionBefore';
    revisionBefore = getLibraryDatasetRevision_();
    const dataset = measure('buildMs', () => buildLibraryDataset_(perf));
    stage = 'revisionAfterBuild';
    revisionAfterBuild = getLibraryDatasetRevision_();
    stampDatasetRevision_(dataset, revisionBefore);
    result.counts.rows = Array.isArray(dataset.rows) ? dataset.rows.length : 0;
    result.counts.index = Array.isArray(dataset.index) ? dataset.index.length : 0;
    result.validDataset = measure('validationMs', () => isLibraryDatasetValid_(dataset));
    const json = measure('stringifyMs', () => JSON.stringify(dataset));
    result.counts.jsonChars = json.length;
    const chunks = measure('splitMs', () => splitUtf8ByByteLimit_(json, CACHE_CONFIG.CHUNK_BYTE_LIMIT));
    result.counts.chunks = chunks.length;
    result.counts.entries = chunks.length + 1;
    result.counts.jsonBytes = measure('utf8TotalMs', () => getUtf8ByteLength_(json));
    result.counts.maxChunkBytes = measure('utf8ChunksMs', () => {
      let max = 0;
      chunks.forEach(chunk => {
        const bytes = getUtf8ByteLength_(chunk);
        if (bytes > CACHE_CONFIG.CHUNK_BYTE_LIMIT) throw new Error('Diagnostic chunk exceeds byte limit');
        max = Math.max(max, bytes);
      });
      return max;
    });
    if (result.counts.entries > result.cacheItemLimit) {
      result.cacheWriteSkipped = true;
      result.errorStage = 'cacheEntryLimit';
    } else {
      stage = 'cacheKey';
      const diagnosticKey = 'debug_library_cold_read_v1_' + Utilities.getUuid();
      const metaKey = diagnosticKey + ':meta';
      const payload = {};
      payload[metaKey] = JSON.stringify({
        chunkCount: chunks.length,
        byteLength: result.counts.jsonBytes,
        charLength: json.length
      });
      diagnosticKeys.push(metaKey);
      chunks.forEach((chunk, index) => {
        const key = diagnosticKey + ':chunk:' + index;
        diagnosticKeys.push(key);
        payload[key] = chunk;
      });
      stage = 'userCache';
      cache = CacheService.getUserCache();
      measure('cachePutMs', () => cache.putAll(payload, result.ttlSeconds));
      const restoredJson = measure('cacheReadMs', () => {
        const metaText = cache.get(metaKey);
        if (!metaText) throw new Error('Diagnostic cache metadata is missing');
        const meta = JSON.parse(metaText);
        if (Number(meta.chunkCount) !== chunks.length || Number(meta.charLength) !== json.length) {
          throw new Error('Diagnostic cache metadata differs');
        }
        const chunkMap = cache.getAll(diagnosticKeys.slice(1));
        const restored = chunks.map((_, index) => {
          const text = chunkMap[diagnosticKey + ':chunk:' + index];
          if (typeof text !== 'string') throw new Error('Diagnostic cache chunk is missing');
          return text;
        }).join('');
        if (restored.length !== json.length) throw new Error('Diagnostic cache length differs');
        return restored;
      });
      const restored = measure('cacheParseMs', () => JSON.parse(restoredJson));
      result.cacheRoundTripVerified = measure('roundTripVerifyMs', () => JSON.stringify(restored) === json);
      if (!result.cacheRoundTripVerified) result.errorStage = 'roundTripVerifyMs';
    }
  } catch (error) {
    // Fixed stage names only: do not log exception messages, raw data, or IDs.
    result.errorStage = stage;
  } finally {
    if (cache && diagnosticKeys.length) {
      result.cleanupAttempted = true;
      try { measure('cleanupMs', () => cache.removeAll(diagnosticKeys)); }
      catch (error) { result.cleanupOk = false; }
    }
    try { revisionAfter = getLibraryDatasetRevision_(); }
    catch (error) { revisionAfter = 'unavailable'; }
  }
  result.revisionCheckAvailable = [revisionBefore, revisionAfterBuild, revisionAfter]
    .every(revision => revision !== 'unavailable');
  result.inconsistent = !result.revisionCheckAvailable ||
    revisionBefore !== revisionAfterBuild || revisionBefore !== revisionAfter;
  // Whitelist numbers from nested build diagnostics; never copy catalogue data.
  [
    'seriesRegistryLookupMs', 'seriesCatalogUsageMs',
    'seriesCatalogLastRowMs', 'seriesCatalogColumnsMs'
  ].forEach(name => {
    if (Number.isFinite(perf[name])) result.timingsMs[name] = perf[name];
  });
  result.timingsMs.totalMs = Math.max(0, Date.now() - startedAt);
  result.ok = !result.errorStage && result.validDataset && !result.inconsistent &&
    result.cacheRoundTripVerified && result.cleanupOk;
  // Standard private dependency logs are unchanged; this summary contains no raw error.
  console.log(JSON.stringify(result));
  return result;
}
