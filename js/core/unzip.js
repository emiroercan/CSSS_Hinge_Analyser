// HA.unzip — minimal random-access zip reader on top of Blob.slice + DecompressionStream('deflate-raw').
// Reads only the central directory up front; entries are inflated on demand.
//   const z = await HA.unzip.open(fileOrBlobOrArrayBuffer)
//   z.entries -> [{name, size, csize, method, offset, dir}]
//   z.has(name), await z.bytes(name) -> Uint8Array, await z.text(name), await z.blob(name, mime?) -> Blob
// Supports stored (0) and deflate (8), zip64 sizes/offsets, UTF-8 or CP437-ish names (decoded as UTF-8).
(function () {
  const HA = window.HA = window.HA || {};

  function toBlob(src) {
    if (typeof Blob !== 'undefined' && src instanceof Blob) return src;
    if (src && typeof src.slice === 'function' && typeof src.arrayBuffer === 'function') return src; // Blob from other realm
    if (src instanceof ArrayBuffer || ArrayBuffer.isView(src)) return new Blob([src]);
    throw new Error(HA.L('Unsupported zip source', 'Bu zip kaynağı desteklenmiyor'));
  }

  async function readRange(blob, start, end) {
    return new Uint8Array(await blob.slice(start, end).arrayBuffer());
  }

  function u16(b, o) { return b[o] | (b[o + 1] << 8); }
  function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000; }
  function u64(b, o) { return u32(b, o) + u32(b, o + 4) * 0x100000000; }

  const utf8 = new TextDecoder('utf-8');

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') throw new Error(HA.L('This browser cannot unzip (no DecompressionStream). Please use a recent Chrome, Firefox or Safari.', 'Bu tarayıcı zip açamıyor (DecompressionStream yok). Güncel bir Chrome, Firefox ya da Safari kullan.'));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function open(src) {
    const blob = toBlob(src);
    const size = blob.size;
    if (size < 22) throw new Error(HA.L('Not a zip file (too small)', 'Bu bir zip dosyası değil (çok küçük)'));
    // End of central directory: last 22 bytes + up to 64 KiB comment
    const tailStart = Math.max(0, size - 22 - 65535 - 20);
    const tail = await readRange(blob, tailStart, size);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 0x05 && tail[i + 3] === 0x06) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error(HA.L('Not a zip file (no end-of-central-directory record)', 'Bu bir zip dosyası değil (merkezi dizin sonu kaydı yok)'));
    let count = u16(tail, eocd + 10);
    let cdSize = u32(tail, eocd + 12);
    let cdOffset = u32(tail, eocd + 16);
    // zip64 locator sits right before EOCD
    const loc = eocd - 20;
    if (loc >= 0 && u32(tail, loc) === 0x07064b50) {
      const z64Off = u64(tail, loc + 8);
      const z64 = await readRange(blob, z64Off, z64Off + 56);
      if (u32(z64, 0) === 0x06064b50) {
        count = u64(z64, 32);
        cdSize = u64(z64, 40);
        cdOffset = u64(z64, 48);
      }
    }
    const cd = await readRange(blob, cdOffset, cdOffset + cdSize);
    const entries = [];
    const byName = new Map();
    let p = 0;
    for (let n = 0; n < count && p + 46 <= cd.length; n++) {
      if (u32(cd, p) !== 0x02014b50) break;
      const method = u16(cd, p + 10);
      let csize = u32(cd, p + 20);
      let usize = u32(cd, p + 24);
      const nameLen = u16(cd, p + 28), extraLen = u16(cd, p + 30), commentLen = u16(cd, p + 32);
      let offset = u32(cd, p + 42);
      const name = utf8.decode(cd.subarray(p + 46, p + 46 + nameLen));
      // zip64 extra field
      let e = p + 46 + nameLen;
      const eEnd = e + extraLen;
      while (e + 4 <= eEnd) {
        const id = u16(cd, e), len = u16(cd, e + 2);
        if (id === 0x0001) {
          let q = e + 4;
          if (usize === 0xffffffff) { usize = u64(cd, q); q += 8; }
          if (csize === 0xffffffff) { csize = u64(cd, q); q += 8; }
          if (offset === 0xffffffff) { offset = u64(cd, q); q += 8; }
        }
        e += 4 + len;
      }
      const entry = { name, size: usize, csize, method, offset, dir: name.endsWith('/') };
      entries.push(entry);
      byName.set(name, entry);
      p = eEnd + commentLen;
    }

    async function dataRange(entry) {
      const lh = await readRange(blob, entry.offset, entry.offset + 30);
      if (u32(lh, 0) !== 0x04034b50) throw new Error(HA.L('Corrupt zip entry: ', 'Bozuk zip girdisi: ') + entry.name);
      const start = entry.offset + 30 + u16(lh, 26) + u16(lh, 28);
      return [start, start + entry.csize];
    }

    async function bytes(name) {
      const entry = typeof name === 'string' ? byName.get(name) : name;
      if (!entry) throw new Error(HA.L('Not in zip: ', 'Zip içinde yok: ') + name);
      const [s, t] = await dataRange(entry);
      const raw = await readRange(blob, s, t);
      if (entry.method === 0) return raw;
      if (entry.method === 8) return inflateRaw(raw);
      throw new Error(HA.L('Unsupported compression method ' + entry.method + ' for ' + entry.name, 'Desteklenmeyen sıkıştırma yöntemi ' + entry.method + ': ' + entry.name));
    }

    async function blobOf(name, type) {
      const entry = typeof name === 'string' ? byName.get(name) : name;
      if (!entry) throw new Error(HA.L('Not in zip: ', 'Zip içinde yok: ') + name);
      if (entry.method === 0) {
        const [s, t] = await dataRange(entry);
        return blob.slice(s, t, type || '');   // zero-copy for stored media
      }
      return new Blob([await bytes(entry)], { type: type || '' });
    }

    return {
      entries,
      has: (name) => byName.has(name),
      entry: (name) => byName.get(name),
      bytes,
      text: async (name) => decodeText(await bytes(name)),
      blob: blobOf,
    };
  }

  function decodeText(u8) {
    let s = utf8.decode(u8);
    if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
    return s;
  }

  HA.unzip = { open, inflateRaw, decodeText };
})();
