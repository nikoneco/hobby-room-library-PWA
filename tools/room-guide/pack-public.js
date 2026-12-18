// One-time import from the approved, self-contained local animation preview.
// Pages builds use the three checked-in inputs. No Blender files or catalogue
// are needed by CI. Never copy the source HTML, photos or survey metadata.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { gzipSync } = require('node:zlib');
const { createHash } = require('node:crypto');
const raw = fs.readFileSync(process.argv[2], 'utf8');
const data = id => raw.split('id="' + id + '">')[1].split('</script>')[0];
const map = JSON.parse(raw.split('const previewAssets = {map:')[1].split(',room:()=>')[0]);
const room = Buffer.from(data('book-room'), 'base64');
const reader = JSON.parse(data('book-reader'));
const portrait = data('book-portrait');
assert.equal(map.variant, 'guide');
assert.equal(room.toString('utf8', 0, 4), 'glTF');
assert.equal(room.readUInt32LE(8), room.length);
assert(reader.blocks.some(b => b.lids) && portrait.startsWith('data:image/webp;base64,'));
const shelves = {};
for (const key of ['1','2','3','4','5','6','7','8','PC横']) {
  const {front, size_mm, glb_route, levels} = map.shelves[key];
  shelves[key] = {front, size_mm, glb_route, levels: levels.map(({key, clearance_mm, glb_position}) =>
    ({key, clearance_mm, glb_position}))};
}
assert.equal(Object.values(shelves).flatMap(s => s.levels).length, 57);
const dest = path.resolve(__dirname, '../../docs/assets/room');
fs.mkdirSync(dest, {recursive:true});
const save = (name, input) => {
  const file = gzipSync(input, {level:9});
  const digest = createHash('sha256').update(file).digest('hex').slice(0,10);
  const filename = name + '.' + digest + '.bin';
  fs.writeFileSync(path.join(dest,filename),file);
  console.log(filename, file.length, 'bytes');
};
save('shelves',room);
save('librarian',JSON.stringify({...reader, portrait}));
fs.writeFileSync(path.join(__dirname,'map.json'),JSON.stringify({shelves},null,2)+'\n');
