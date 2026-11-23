import {readFileSync} from 'node:fs';

const file = readFileSync(process.argv[2]);
const sectorSize = 1 << file.readUInt16LE(30);
const sector = id => file.subarray((id + 1) * sectorSize, (id + 2) * sectorSize);
const fat = [];
for (let i = 0; i < file.readUInt32LE(44); i++) {
  const block = sector(file.readUInt32LE(76 + i * 4));
  for (let p = 0; p < block.length; p += 4) fat.push(block.readUInt32LE(p));
}
const chain = start => {
  const blocks = [];
  for (let i = start; i < fat.length && blocks.length < fat.length; i = fat[i]) blocks.push(sector(i));
  return Buffer.concat(blocks);
};
const directory = chain(file.readUInt32LE(48));
let workbook;
for (let i = 0; i < directory.length; i += 128) {
  const nameLength = directory.readUInt16LE(i + 64);
  const name = directory.toString('utf16le', i, i + Math.max(0, nameLength - 2));
  if (name === 'Workbook' || name === 'Book') workbook = chain(directory.readUInt32LE(i + 116));
}
const records = function* (start) {
  for (let offset = start; offset < workbook.length - 4;) {
    const type = workbook.readUInt16LE(offset);
    const length = workbook.readUInt16LE(offset + 2);
    yield {type, body: workbook.subarray(offset + 4, offset + 4 + length)};
    offset += length + 4;
    if (type === 10) break;
  }
};
const readString = (body, start, count) => {
  let pos = start;
  const flags = body[pos++];
  const runs = flags & 8 ? body.readUInt16LE(pos) : 0;
  if (flags & 8) pos += 2;
  const extra = flags & 4 ? body.readUInt32LE(pos) : 0;
  if (flags & 4) pos += 4;
  const size = count * (flags & 1 ? 2 : 1);
  return [body.toString(flags & 1 ? 'utf16le' : 'latin1', pos, pos + size), pos + size + runs * 4 + extra];
};
const screens = [];
const strings = [];
for (const {type, body} of records(0)) {
  if (type === 0x85) screens.push([body.readUInt32LE(0), readString(body, 7, body[6])[0]]);
  if (type !== 0xfc) continue;
  for (let p = 8; p + 2 < body.length;) {
    const [value, next] = readString(body, p + 2, body.readUInt16LE(p));
    strings.push(value);
    p = next;
  }
}
for (const [offset, name] of screens) {
  const lines = new Map();
  for (const {type, body} of records(offset)) {
    if (![0xfd, 0x203, 0x27e].includes(type)) continue;
    const row = body.readUInt16LE(0) + 1;
    const col = String.fromCharCode(65 + body.readUInt16LE(2));
    let value;
    if (type === 0xfd) value = strings[body.readUInt32LE(6)];
    if (type === 0x203) value = body.readDoubleLE(6);
    if (type === 0x27e) {
      const raw = body.readInt32LE(6);
      const fractional = raw & 1;
      const valueType = raw & 2;
      value = valueType ? raw >> 2 : Buffer.from([0, 0, 0, 0, ...body.subarray(6, 10)]).readDoubleLE(0);
      if (fractional) value /= 100;
    }
    if (!lines.has(row)) lines.set(row, {});
    lines.get(row)[col] = [value, body.readUInt16LE(4)];
  }
  console.log(name, JSON.stringify(Object.fromEntries(lines),null,2));
}
