import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';

const ROOT = path.resolve(import.meta.dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

// Generate clean 128x128 PNG icon with zero external deps
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function buildIconPng(size = 128) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y += 1) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x += 1) {
      const p = rowStart + 1 + x * 4;
      const dx = x - size / 2;
      const dy = y - size / 2;
      const inShield = Math.abs(dx) < 38 && y >= 22 && y <= 104 && (y < 70 || Math.abs(dx) < 38 - (y - 70) * 1.1);
      const inStripe = inShield && y >= 56 && y <= 68 && Math.abs(dx) < 22;
      const inCheck = inShield && ((Math.abs(dx + 6 - (y - 76)) < 4 && y >= 68 && y <= 84) || (Math.abs(dx - 8 + (y - 72)) < 4 && y >= 54 && y <= 84));
      if (inCheck || inStripe) {
        raw[p] = 16; raw[p + 1] = 185; raw[p + 2] = 129; raw[p + 3] = 255;
      } else if (inShield) {
        raw[p] = 248; raw[p + 1] = 250; raw[p + 2] = 252; raw[p + 3] = 255;
      } else {
        const edge = Math.sqrt(dx * dx + dy * dy);
        raw[p] = edge < 58 ? 29 : 15;
        raw[p + 1] = edge < 58 ? 78 : 23;
        raw[p + 2] = edge < 58 ? 216 : 42;
        raw[p + 3] = 255;
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const e of entries) {
    const nameBytes = Buffer.from(e.name, 'utf8');
    const rawData = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data, 'utf8');
    const compressed = zlib.deflateRawSync(rawData, { level: 9 });
    const sum = crc32(rawData);
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0); lfh.writeUInt16LE(20, 4); lfh.writeUInt16LE(0, 6); lfh.writeUInt16LE(8, 8);
    lfh.writeUInt16LE(0, 10); lfh.writeUInt16LE(0x5821, 12); lfh.writeUInt32LE(sum, 14);
    lfh.writeUInt32LE(compressed.length, 18); lfh.writeUInt32LE(rawData.length, 22);
    lfh.writeUInt16LE(nameBytes.length, 26); lfh.writeUInt16LE(0, 28);
    localParts.push(lfh, nameBytes, compressed);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0); cdh.writeUInt16LE(20, 4); cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0, 8); cdh.writeUInt16LE(8, 10); cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0x5821, 14); cdh.writeUInt32LE(sum, 16); cdh.writeUInt32LE(compressed.length, 20);
    cdh.writeUInt32LE(rawData.length, 24); cdh.writeUInt16LE(nameBytes.length, 28);
    cdh.writeUInt16LE(0, 30); cdh.writeUInt16LE(0, 32); cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36); cdh.writeUInt32LE(0, 38); cdh.writeUInt32LE(offset, 42);
    centralParts.push(cdh, nameBytes);
    offset += lfh.length + nameBytes.length + compressed.length;
  }
  const cdSize = centralParts.reduce((s, b) => s + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(0, 4); eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdSize, 12); eocd.writeUInt32LE(offset, 16); eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

const xmlEsc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

fs.mkdirSync(path.join(ROOT, 'media'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'media/icon.png'), buildIconPng(128));

const contentTypesXml = `<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json"/>
  <Default Extension=".js" ContentType="application/javascript"/>
  <Default Extension=".md" ContentType="text/markdown"/>
  <Default Extension=".png" ContentType="image/png"/>
  <Default Extension=".svg" ContentType="image/svg+xml"/>
  <Default Extension=".txt" ContentType="text/plain"/>
  <Default Extension=".vsixmanifest" ContentType="text/xml"/>
</Types>
`;

const vsixManifest = `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="${xmlEsc(pkg.name)}" Version="${xmlEsc(pkg.version)}" Publisher="${xmlEsc(pkg.publisher)}"/>
    <DisplayName>${xmlEsc(pkg.displayName)}</DisplayName>
    <Description xml:space="preserve">${xmlEsc(pkg.description)}</Description>
    <Tags>${xmlEsc((pkg.keywords || []).join(','))}</Tags>
    <Categories>${xmlEsc((pkg.categories || []).join(','))}</Categories>
    <GalleryFlags>Public</GalleryFlags>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="${xmlEsc(pkg.engines.vscode)}"/>
      <Property Id="Microsoft.VisualStudio.Services.Links.Source" Value="${xmlEsc(pkg.repository.url)}"/>
      <Property Id="Microsoft.VisualStudio.Services.Links.Learn" Value="${xmlEsc(pkg.homepage)}"/>
    </Properties>
    <License>extension/LICENSE</License>
    <Icon>extension/${xmlEsc(pkg.icon)}</Icon>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code"/>
  </Installation>
  <Dependencies/>
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.Changelog" Path="extension/CHANGELOG.md" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Icons.Default" Path="extension/${xmlEsc(pkg.icon)}" Addressable="true"/>
  </Assets>
</PackageManifest>
`;

const files = [
  'package.json', 'README.md', 'CHANGELOG.md', 'LICENSE',
  'src/euDataActRules.js', 'src/extension.js', 'media/icon.png', 'media/banner.png', 'media/sidebar-icon.svg',
];
const entries = [
  { name: '[Content_Types].xml', data: contentTypesXml },
  { name: 'extension.vsixmanifest', data: vsixManifest },
];
for (const rel of files) {
  const full = path.join(ROOT, rel);
  assert.ok(fs.existsSync(full), `Missing ${rel}`);
  entries.push({ name: `extension/${rel}`, data: fs.readFileSync(full) });
}
const out = path.join(ROOT, `${pkg.name}-${pkg.version}.vsix`);
const buf = buildZip(entries);
fs.writeFileSync(out, buf);
console.log(JSON.stringify({ ok: true, vsix: out, bytes: buf.length, entries: entries.length }));
