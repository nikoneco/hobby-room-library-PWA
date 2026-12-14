const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const repo=path.resolve(__dirname,'..'),tests=[];
const source=()=>({registry:fs.readFileSync(path.join(repo,'SeriesRegistry.js'),'utf8'),web:fs.readFileSync(path.join(repo,'Webアプリ.js'),'utf8')});
function context(after,encoder=text=>Buffer.byteLength(text,'utf8')){
 const blobCalls=[]; const x=vm.createContext({console:{log(){},error(){},warn(){}},Utilities:{newBlob:text=>{blobCalls.push(String(text));return{getBytes:()=>Array(encoder(String(text))).fill(0)};}},Date});
 vm.runInContext(fs.readFileSync(path.join(repo,'config.js'),'utf8'),x);
 vm.runInContext(fs.readFileSync(path.join(repo,'SearchSnapshot.js'),'utf8'),x);
 const s=source(after);vm.runInContext(s.registry,x);vm.runInContext(s.web,x);if(!after)x.getUtf8ByteLength_=value=>x.Utilities.newBlob(String(value==null?'':value)).getBytes().length;return{x,blobCalls};
}
function test(name,fn){fn();tests.push({name,passed:true});}
function registryFixture(after){
 const {x,blobCalls}=context(after);let usageCalls=0,masterReads=0,aliasReads=0;
 const row=(id,name,key,status='ACTIVE')=>[id,name,'冒険','','','','','',''+status,'',key,'漫画',''];
 const masters=[row('series-1','Fixture Series','fixture'),row('series-2','Other Series','other'),row('merged','Merged','merged','MERGED'),row('dup','Duplicate','duplicate'),row('dup','Duplicate Again','duplicate-again')];
 const aliases=[['fixture','series-1'],['ambiguous','series-1'],['ambiguous','series-2'],['other','series-2'],['merged','merged'],['dangling','absent']];
 const headers=Array.from(vm.runInContext('SERIES_REGISTRY_CONFIG_.MASTER_HEADERS',x));
 const calls=[];
 const sheet=(rows,isMaster)=>({
  getLastRow:()=>{calls.push(isMaster?'masterLast':'aliasLast');return rows.length+1;},
  getLastColumn:()=>isMaster?headers.length:6,getMaxColumns:()=>isMaster?headers.length:6,
  getRange:(r,c,n,w)=>({getDisplayValues:()=>{
   calls.push([isMaster?'master':'alias',r,c,n,w].filter(v=>v!==undefined));
   if(isMaster)masterReads++;else aliasReads++;
   if(typeof r==='string'){
    assert(!isMaster);assert.equal(r,'A2:B');r=2;c=1;n=rows.length;w=2;
   }
   return [headers,...rows].slice(r-1,r-1+n).map(v=>Array.from({length:w},(_,i)=>v[c-1+i]||''));
  }})
 });
 const master=sheet(masters,true),alias=sheet(aliases,false);
 x.isSeriesRegistryV2Active_=()=>true;x.getLibrarySpreadsheet_=()=>({getSheetByName:name=>name==='series_master_v2'?master:alias});
 x.readSeriesRegistryCatalogUsage_=()=>{usageCalls++;return {complete:true,refsBySeriesId:new Map([['series-1',2]])};};
 return {x,blobCalls,calls,headers,masters,aliases,get usageCalls(){return usageCalls;},get reads(){return{masterReads,aliasReads};}};
}
function datasetFixture(after,perf){
 const r=registryFixture(after),x=r.x;
 const book=(title,key,uuid)=>{const row=Array(20).fill('');row[0]=title;row[2]='著者';row[3]='出版社';row[6]='2020-03';row[12]=title;row[13]=uuid;row[14]='冒険';row[15]=key;return row;};
 x.loadMainBookData_=()=>[book('Fixture 1','fixture','book-1'),book('Fixture 2','fixture','book-2'),book('Unknown 1','unregistered','book-3'),book('Ambiguous 1','ambiguous','book-4'),book('Other 1','other','book-5')];
 x.getGenreMasterData_=()=>({genreToCategory:{'冒険':'ストーリー','漫画':'媒体'},options:{story:['冒険'],theme:[],mood:[],status:[],media:['漫画']}});x.getPublisherOptions_=()=>['出版社'];
 x.parseBookContributors_=a=>[String(a)];x.normalizeKana=s=>String(s);x.normalizeBookUuid_=s=>String(s);x.isValidBookUuid_=s=>/^book-/.test(s);
 x.loadSeriesOrderValues_=()=>[[],['','ignored title','series-1',''],['','ignored title','book-2','1'],['','ignored title','book-1','2']];
 const dataset=x.buildLibraryDataset_(perf);return{...r,dataset:JSON.parse(JSON.stringify(dataset)),usageCalls:r.usageCalls};
}
test('well formed UTF8 boundaries and coercion equal standard encoder without Blob calls',()=>{
 const a=context(true); for(const value of [null,undefined,'',0,false,'\0\x7f\x80\u07ff\u0800\ud7ff\ue000\uffff','日本語😈𝄞𐀀\u{10ffff}','e\u0301\r\n'])assert.equal(a.x.getUtf8ByteLength_(value),Buffer.byteLength(String(value==null?'':value),'utf8')); assert.equal(a.blobCalls.length,0);
});
test('all Unicode scalar values match UTF8 encoder in bounded batches',()=>{
 const a=context(true);for(let start=0;start<=0x10ffff;start+=4096){let text='';for(let cp=start;cp<Math.min(start+4096,0x110000);cp++)if(cp<0xd800||cp>0xdfff)text+=String.fromCodePoint(cp);assert.equal(a.x.getUtf8ByteLength_(text),Buffer.byteLength(text,'utf8'));}assert.equal(a.blobCalls.length,0);
});
test('malformed UTF16 preserves exact original whole-string Blob behavior under different encoders',()=>{
 for(const encoder of [s=>Buffer.byteLength(s,'utf8'),s=>Buffer.byteLength(s.replace(/[\ud800-\udfff]/g,'?'),'utf8')])for(const value of ['\ud800','\udc00','a\ud800z','a\udc00z','\ud800\ud800','😀\udc00']){const a=context(true,encoder),b=context(false,encoder);assert.equal(a.x.getUtf8ByteLength_(value),b.x.getUtf8ByteLength_(value));assert.deepEqual(a.blobCalls,[value]);}
});
test('surrogate pairs stay intact at byte boundaries and split output remains identical',()=>{
 const a=context(true),b=context(false);for(const value of ['a😀b日本語','\u{10ffff}😀a','a\ud800b','a\udc00😀z'])for(let limit=1;limit<=16;limit++){
 let old,newer,e1,e2;try{old=b.x.splitUtf8ByByteLimit_(value,limit);}catch(e){e1=e.message;}try{newer=a.x.splitUtf8ByByteLimit_(value,limit);}catch(e){e2=e.message;}assert.equal(e1,e2);if(!e1){assert.equal(JSON.stringify(newer),JSON.stringify(old));assert.equal(newer.join(''),value);for(const chunk of newer)assert(Buffer.byteLength(chunk,'utf8')<=limit);}
 }
});
test('deterministic mixed codepoint and malformed fuzz preserves split and byte lengths',()=>{
 let seed=42;const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed;};const a=context(true),b=context(false);for(let i=0;i<400;i++){let text='';for(let j=0;j<50;j++){const cp=rand()%0x110000;text+=String.fromCodePoint(cp);}assert.equal(a.x.getUtf8ByteLength_(text),b.x.getUtf8ByteLength_(text));const limit=4+rand()%100;assert.equal(JSON.stringify(a.x.splitUtf8ByByteLimit_(text,limit)),JSON.stringify(b.x.splitUtf8ByByteLimit_(text,limit)));}
});
test('6MB cache-like JSON retains exact chunks metadata and uses no Blob conversion',()=>{
 const text=JSON.stringify({rows:Array(40000).fill(['日本語😈','a'.repeat(100),'\ud800'])});const a=context(true),b=context(false);const ac=a.x.splitUtf8ByByteLimit_(text,81920),bc=b.x.splitUtf8ByByteLimit_(text,81920);assert.equal(JSON.stringify(ac),JSON.stringify(bc));assert.equal(a.x.getUtf8ByteLength_(text),b.x.getUtf8ByteLength_(text));for(let i=0;i<ac.length;i++)assert.equal(a.x.getUtf8ByteLength_(ac[i]),b.x.getUtf8ByteLength_(bc[i]));assert.equal(a.blobCalls.length,0);
});
test('default and explicit true registry lookup retain catalog write-validation usage',()=>{
 for(const flag of [undefined,true]){const a=registryFixture(true);const lookup=a.x.loadSeriesRegistryLookup_(undefined,flag);assert.equal(a.usageCalls,1);assert(lookup.catalogUsage.complete);assert.equal(lookup.catalogUsage.refsBySeriesId.get('series-1'),2);}
});
test('search reads the master once and only two alias columns, preserving gaps and late keys',()=>{
 const a=registryFixture(true),p={};
 a.masters.splice(1,0,[]);
 a.aliases.push([],['late','series-2','manual','stored signature','7','2026']);
 const fast=a.x.loadSeriesRegistryLookup_(p,false);
 assert.deepEqual(a.calls,['masterLast',['master',1,1,7,13],['alias','A2:B']]);
 assert.equal(p.registryAliasColumns,2);
 assert.equal(fast.masterById.get('series-2').row,4);
 assert.equal(fast.aliasByKey.get('late').row,9);
 assert.equal(fast.allAliasRows.at(-1).rawRow.length,2);
 a.calls.length=0;
 const full=a.x.loadSeriesRegistryLookup_();
 assert.deepEqual(a.calls,['masterLast','aliasLast',['master',1,1,1,13],['master',2,1,6,13],['alias',2,1,8,6]]);
 assert.deepEqual(Array.from(full.allAliasRows.at(-1).rawRow),a.aliases.at(-1));
 for(const key of ['fixture','late','other','merged','ambiguous','dangling','absent']){
  assert.deepEqual(a.x.resolveSeriesRegistryKey_(key,fast),a.x.resolveSeriesRegistryKey_(key,full));
 }
});
test('search and edit paths agree on valid legacy widths and reject broken headers',()=>{
 for(const flag of [false,true])for(const width of [11,12,13]){
  const a=registryFixture(true),load=()=>a.x.loadSeriesRegistryLookup_(null,flag);
  a.headers.length=width;
  if(width>11){a.headers[11]='';if(width===13)a.headers[12]='';}
  const legacy=load();
  assert.equal(legacy.masterColumnCount,11);
  assert.equal(legacy.masterById.get('series-1').rawRow.length,11);
  assert.deepEqual(Array.from(legacy.masterById.get('series-1').media),['','']);
  if(width>11){a.headers[11]='J-媒体1';assert.throws(load,/media headers/);}
  a.headers[10]='wrong';assert.throws(load,/headers do not match/);
  a.headers.length=10;assert.throws(load,/not have enough/);
 }
});
test('search options read open ranges and keep late, enabled and duplicate display values',()=>{
 const {x}=context(true),perf={},calls=[];
 const data={genre_master:[['first','題材','YES'],[],['disabled','題材','FALSE'],['last','媒体','有効']],
  'データ':[['first'],[' '],['first '],[],[' last ']]};
 x.SpreadsheetApp={getActiveSpreadsheet:()=>({getSheetByName:name=>({
  getRange:a1=>({getDisplayValues:()=>{calls.push([name,a1]);return data[name];}})
 })})};
 const g=x.getGenreMasterData_(perf);
 assert.deepEqual(Array.from(g.options.theme),['first']);
 assert.deepEqual(Array.from(g.options.media),['last']);
 assert(!g.genreToCategory.disabled);
 assert.deepEqual(Array.from(x.getPublisherOptions_(perf)),['first','first','last']);
 assert.deepEqual(calls,[['genre_master','A2:C'],['データ','B2:B']]);
 assert.equal(perf.genreRowsRead,4);assert.equal(perf.publisherRowsRead,5);
 const broken={getRange(){throw Error('read failed');},getMaxRows:()=>1};
 assert.deepEqual(Array.from(x.readSearchColumns_(broken,'A2:B')),[]);
 broken.getMaxRows=()=>20;
 assert.throws(()=>x.readSearchColumns_(broken,'A2:B'),/read failed/);
});
test('web registry opt-out retains resolution ambiguity safety',()=>{
 const a=registryFixture(true),perf={};const lookup=a.x.loadSeriesRegistryLookup_(perf,false);assert.equal(a.usageCalls,0);assert(!('catalogUsage'in lookup));assert.equal(a.x.resolveSeriesRegistryKey_('fixture',lookup).seriesId,'series-1');assert.equal(a.x.resolveSeriesRegistryKey_('ambiguous',lookup),null);assert.equal(a.x.resolveSeriesRegistryKey_('dangling',lookup),null);assert.equal(a.x.resolveSeriesRegistryKey_('unregistered',lookup),null);assert.equal(perf.seriesCatalogUsageMs,0);assert.equal(perf.seriesCatalogLastRowMs,0);assert.equal(perf.seriesCatalogColumnsMs,0);assert(a.reads.masterReads>0&&a.reads.aliasReads>0);
});
test('web dataset retains registry metadata unregistered aliases media and immutable order',()=>{
 const after=datasetFixture(true);assert.equal(after.usageCalls,0);assert.equal(after.dataset.rows.length,5);assert.equal(after.dataset.index[0].seriesKeyAuto,'series-1');assert.equal(after.dataset.index[0].seriesSearchTitle,'Fixture Series');assert.equal(after.dataset.index[0].seriesCount,2);assert.equal(after.dataset.index[0].seriesOrder,2);assert.equal(after.dataset.index[1].seriesOrder,1);assert.equal(after.dataset.index[2].seriesKeyAuto,'unregistered');assert.equal(after.dataset.index[3].seriesKeyAuto,'ambiguous');assert(after.dataset.index[0].genres.media.includes('漫画'));
});
test('opt-in dataset retains lookup and skipped catalog stage fields without payload changes',()=>{
 const perf={},a=datasetFixture(true,perf),b=datasetFixture(true);assert.equal(JSON.stringify(a.dataset),JSON.stringify(b.dataset));for(const key of ['seriesRegistryLookupMs','seriesCatalogUsageMs','seriesCatalogLastRowMs','seriesCatalogColumnsMs'])assert(Number.isFinite(perf[key]));assert.equal(perf.seriesCatalogUsageMs,0);
});
test('skip preserves existing accumulated perf fields and catalog default exceptions',()=>{
 const a=registryFixture(true),perf={seriesCatalogUsageMs:12,seriesCatalogLastRowMs:3,seriesCatalogColumnsMs:4};a.x.loadSeriesRegistryLookup_(perf,false);assert.equal(perf.seriesCatalogUsageMs,12);a.x.readSeriesRegistryCatalogUsage_=()=>{throw Error('fixture failure');};assert.throws(()=>a.x.loadSeriesRegistryLookup_(),/fixture failure/);assert.doesNotThrow(()=>a.x.loadSeriesRegistryLookup_(undefined,false));
});
function measuredFixture(){
 const {x}=registryFixture(true);
 let tick=1000,clocks=0,hint='2';
 x.Date=class extends Date { static now(){clocks++;return tick;} };
 const timed=(ms,value)=>{tick+=ms;return value;};
 const row=Array(20).fill('');
 row[0]='Fixture 1';row[2]='著者';row[14]='冒険';row[15]='fixture';
 const catalog={
  getParent:()=>ss,getMaxRows:()=>10,
  getRange:r=>timed(1,{
   getDisplayValue:()=>timed(4,r===2?row[0]:''),
   getDisplayValues:()=>timed(100,[row])
  })
 };
 const sheets={
  '目録':catalog,
  'データ':{getLastRow:()=>2,getRange:()=>({
   getDisplayValue:()=>timed(3,hint),getDisplayValues:()=>timed(8,[['出版社']])
  })},
  genre_master:{getLastRow:()=>2,getRange:()=>({getDisplayValues:()=>timed(7,[['冒険','ストーリー','true']])})},
  series_order:{getLastRow:()=>timed(3,2),getLastColumn:()=>4,getRange:()=>({getValues:()=>timed(20,[[],[]])})}
 };
 const registry=x.getLibrarySpreadsheet_();
 const ss={getSheetByName:name=>sheets[name]||registry.getSheetByName(name)};
 x.SpreadsheetApp={getActiveSpreadsheet:()=>timed(2,ss)};
 x.getLibrarySpreadsheet_=()=>ss;
 x.getLastDataRow=()=>timed(61,2);
 x.normalizeBookUuid_=String;x.isValidBookUuid_=()=>false;
 x.getLibraryDatasetRevision_=()=>timed(2,'stable');
 for(const [fn,ms] of [['normalizeKana',3],['buildBookSearchLinks_',11]]){
  const original=x[fn];x[fn]=(...args)=>timed(ms,original(...args));
 }
 const entries=new Map();
 x.Utilities.getUuid=()=>'measured-uuid';
 const cache={
  put:(key,value)=>{entries.set(key,value);tick+=8;},
  get:key=>timed(4,entries.get(key)||null),remove:key=>entries.delete(key),removeAll:keys=>keys.forEach(k=>entries.delete(k)),
  putAll:obj=>{for(const [k,v] of Object.entries(obj))entries.set(k,v);tick+=30;},
  getAll:keys=>timed(21,Object.fromEntries(keys.map(k=>[k,entries.get(k)])))
 };
 x.getLibraryCache_=()=>cache;
 x.LockService={getScriptLock:()=>timed(5,{tryLock:()=>timed(6,true),releaseLock:()=>{tick+=9;}})};
 return {x,timed,get clocks(){return clocks;},invalidateHint(){hint='bad';}};
}
test('cold profile partitions real build paths, isolates verification and leaves warm and conditional reads clean',()=>{
 const {x}=measuredFixture(),perf={};
 const cold=x.getLocalLibraryIndexForPwa_(perf);
 assert.equal(cold.records.length,1);
 assert.equal(perf.cacheStatus,'miss-built');
 const expected={
  buildAttempts:1,catalogDisplayValuesMs:100,catalogHintCellMs:3,catalogHintTitleMs:5,catalogHintNextMs:5,
  catalogLastRowMs:13,buildCatalogMs:116,genreReadMs:9,publisherReadMs:10,
  rowNormalizeMs:9,seriesOrderSetupMs:3,seriesOrderValuesMs:20,seriesLinksMs:11,
  cacheMetaMs:8,writePutAllMs:30,writeReadBackMs:21,writePublishMs:14,verifyMetaMs:4,verifyChunksMs:21,
  cacheInitialRevisionMs:2,lockOpenMs:5,lockWaitMs:6,revisionAfterLockMs:2,revisionAfterWriteMs:2,lockReleaseMs:9
 };
 for(const [key,n] of Object.entries(expected))assert.equal(perf[key],n,key);
 assert.equal(perf.cacheChunksMs,undefined);
 function partition(parent,fields){
  assert.equal(perf[parent],fields.split(' ').reduce((total,k)=>total+perf[k],0),parent);
 }
 partition('datasetMs','cacheReadMs lockOpenMs lockWaitMs revisionAfterLockMs buildMs cacheWriteMs revisionAfterWriteMs lockReleaseMs');
 partition('buildMs','buildRevisionBeforeMs buildDataMs buildRevisionAfterMs');
 partition('buildDataMs','buildCatalogMs buildGenresMs buildPublishersMs seriesRegistryLookupMs buildIndexMs seriesOrderReadMs seriesOrderJoinMs seriesGroupMs seriesTitlesMs buildSeriesDetailsMs buildOptionsMs');
 partition('seriesRegistryLookupMs','registrySetupMs registryMasterReadMs registryAliasReadMs registryIndexMs');
 partition('registrySetupMs','registryActiveMs registrySheetsMs registryMasterLastRowMs registryAliasLastRowMs registryHeadersMs');
 partition('buildIndexMs','rowContributorsMs rowSeriesResolveMs rowVolumeMs rowGenresMs rowNormalizeMs rowReleaseAndContributorsMs rowSearchKeyMs rowRecordMs');
 partition('buildSeriesDetailsMs','seriesAttachMs seriesLinksMs');
 partition('cacheWriteMs','writeSetupMs writeStringifyMs writeSplitMs writePrepareChunksMs writeClearMs writePutAllMs writeReadBackMs writeCompareMs writePublishMs');
 const warm={},hit=x.getLocalLibraryIndexForPwa_(warm);
 assert.equal(warm.cacheStatus,'hit');assert.equal(warm.cacheChunksMs,21);
 assert.equal(warm.cacheRestoreMs,11);
 assert.equal(warm.buildAttempts,undefined);assert.equal(warm.verifyChunksMs,undefined);
 assert.equal(JSON.stringify(cold),JSON.stringify(hit));
 assert.equal(JSON.stringify(cold),JSON.stringify(measuredFixture().x.getLocalLibraryIndexForPwa_()));
 const same={};
 assert.equal(x.getLocalLibraryIndexForPwa_(same,{ifRevision:cold.revision,ifVersion:String(cold.version)}).unchanged,true);
 assert.deepEqual(same,{unchanged:true});
});
test('ordinary build does not start stage clocks, invalid hint times the fallback, retries accumulate',()=>{
 const f=measuredFixture(),{x}=f;
 const ordinary=x.buildLibraryDataset_();
 assert.equal(f.clocks,0);
 const perf={};f.invalidateHint();
 assert.equal(JSON.stringify(x.buildLibraryDataset_(perf)),JSON.stringify(ordinary));
 assert.equal(perf.catalogFallbackScanMs,61);
 const revisions=['a','b','b','b'],attempts={};
 x.getLibraryDatasetRevision_=()=>f.timed(3,revisions.shift());
 const build=()=>f.timed(20,{});
 assert.equal(x.buildRevisionStampedDataset_(build,attempts).stable,false);
 assert.equal(x.buildRevisionStampedDataset_(build,attempts).stable,true);
 assert.deepEqual(attempts,{buildAttempts:2,buildRevisionBeforeMs:6,buildDataMs:40,buildRevisionAfterMs:6});
});
function generationFixture() {
 const {x,dataset}=datasetFixture(true);
 const cfg=vm.runInContext('CACHE_CONFIG',x), key=cfg.LIBRARY_DATASET_KEY;
 const meta=x.getCacheMetaKey_(key), data=new Map(), ttl=cfg.TTL_SECONDS;
 let seq=0, rev='v1';
 x.Utilities.getUuid=()=>'generation-'+(++seq);
 x.getLibraryDatasetRevision_=()=>rev;
 x.LockService={getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})};
 const cache={
  get:k=>data.get(k)??null,
  getAll:keys=>Object.fromEntries(keys.filter(k=>data.has(k)).map(k=>[k,data.get(k)])),
  putAll(entries,t){assert.equal(t,ttl);for(const [k,v] of Object.entries(entries))data.set(k,v);},
  put(k,v,t){assert.equal(t,ttl);data.set(k,v);},
  remove:k=>data.delete(k),removeAll:keys=>keys.forEach(k=>data.delete(k))
 };
 x.getLibraryCache_=()=>cache;
 dataset.datasetRevision=rev;
 dataset.rows[0][16]='仮のあらすじ📚'.repeat(12000);
 const read=()=>x.getCachedJson_(key);
 const save=(d=dataset)=>x.putCachedJson_(key,d);
 const keys=()=>Array.from(x.libraryChunkKeys_(key,JSON.parse(data.get(meta))));
 const build=()=>x.getOrBuildCachedDataset_(key,x.isLibraryDatasetValid_,()=>JSON.parse(JSON.stringify(dataset)));
 return {x,cfg,key,meta,data,cache,dataset,read,save,keys,build,edit(){rev='v2';}};
}
test('generation cache omits derived fields, preserves byte limits, and isolates shelf and legacy entries',()=>{
 const {x,cfg,key,meta,data,dataset,save,read,keys}=generationFixture();
 const shelf={books:[],total:0};
 assert(x.putCachedJson_(cfg.SHELF_DATASET_KEY,shelf));
 data.set(key+':meta','{"chunkCount":1}');
 data.set(key+':chunk:0',JSON.stringify(dataset));
 assert.equal(read(),null);
 assert(save());const info=JSON.parse(data.get(meta)),parts=keys().map(k=>data.get(k));
 assert(parts.length>=3&&parts.every(s=>Buffer.byteLength(s,'utf8')<=cfg.CHUNK_BYTE_LIMIT));
 assert.equal(info.byteLength,Buffer.byteLength(parts.join(''),'utf8'));
 const saved=JSON.parse(parts.join(''));
 assert(saved.index.every(i=>!('links' in i)&&!('searchKey' in i)));
 const restored=read();
 assert.deepEqual(JSON.parse(JSON.stringify(restored)),dataset);
 assert.equal(JSON.stringify(x.buildLocalLibraryIndexPayload_(restored)),JSON.stringify(x.buildLocalLibraryIndexPayload_(dataset)));
 x.clearCachedJson_(key);
 assert.equal(read(),null);assert.equal(data.size,4);
 assert.equal(JSON.stringify(x.getCachedJson_(cfg.SHELF_DATASET_KEY)),JSON.stringify(shelf));
});
test('an incomplete or damaged next generation stays invisible and is cleaned up',()=>{
 for(const failure of ['absent','same-size','throw','revision','metadata']){
  const {cache,data,meta,save,read,edit,dataset}=generationFixture();
  assert(save());const original=[...data],write=cache.putAll;
  let observed=false;
  cache.putAll=(entries,ttl)=>{
   write(entries,ttl);
   const first=Object.keys(entries)[0];
   if(failure==='absent')data.delete(first);
   if(failure==='same-size')data.set(first,data.get(first).replace('Fixture','Foxture'));
   observed=read().rows[0][16]===dataset.rows[0][16];
   if(failure==='throw')throw Error('interrupted');
   if(failure==='revision')edit();
  };
  if(failure==='metadata')cache.put=()=>{};
  const next=JSON.parse(JSON.stringify(dataset));next.rows[0][16]='新しい内容';
  assert.equal(save(next),false,failure);assert(observed);
  assert.deepEqual([...data],original,failure);assert(data.has(meta));
 }
});
test('eviction, a revision change during publication and a failed write cannot serve a mixed snapshot',()=>{
 const {cache,data,meta,x,save,read,keys,build,edit,dataset}=generationFixture();
 assert(save());const stale=keys();data.delete(stale[1]);assert.equal(read(),null);
 assert.equal(build().datasetRevision,'v1');assert(stale.every(k=>!data.has(k)));
 const before=keys();data.delete(before[0]);
 const publish=cache.put;let count=0;
 cache.put=(k,v,t)=>{publish(k,v,t);if(++count===1)edit();};
 assert.equal(build().datasetRevision,'v2');assert.equal(count,2);
 assert.equal(read().datasetRevision,'v2');assert.equal(data.size,keys().length+1);
 data.set(meta,'{"chunkCount":999999,"generation":"bad"}');
 assert.equal(read(),null);
 cache.putAll=()=>{throw Error('busy')};
 assert.equal(build().rows[0][0],dataset.rows[0][0]);
 assert.equal(read(),null);
 x.getLibraryDatasetRevision_=()=>'unavailable';assert.equal(save(),false);
});
console.log(JSON.stringify({passed:tests.length,testCount:tests.length,scope:'cold optimization regression checks'}));
