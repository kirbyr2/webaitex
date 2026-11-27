// A streaming ZIP writer: entries are read incrementally and deflated
// straight into the HTTP response, with no temporary archive. Backpressure
// pauses the reader while the connection is slow, so memory stays bounded.
// Sizes and CRCs follow each entry in a data descriptor (general purpose
// bit 3); ZIP64 records are written when sizes or offsets need them.
import fs from 'node:fs';
import zlib from 'node:zlib';

const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const MAX32 = 0xffffffff;

function dosTime(d) {
  const t = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const day = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return [t, day];
}

/**
 * Write the entries [{ name, abs, mtime, dir }] as a ZIP to `out` (a
 * writable stream). Resolves when the archive is complete; rejects (and
 * stops reading) when `out` closes early or a source fails. `signal`: an
 * AbortSignal that stops the producer.
 */
export async function writeZip(out, entries, { signal } = {}) {
  let offset = 0;
  let closed = false;
  const central = [];
  const onClose = () => { closed = true; };
  out.on('close', onClose);
  const write = (buf) => new Promise((resolve, reject) => {
    if (closed || (signal && signal.aborted)) { reject(new Error('aborted')); return; }
    offset += buf.length;
    if (out.write(buf)) resolve();
    else {
      const done = () => { out.off('drain', done); out.off('close', fail); resolve(); };
      const fail = () => { out.off('drain', done); out.off('close', fail); reject(new Error('aborted')); };
      out.on('drain', done);
      out.on('close', fail);
    }
  });
  try {
    for (const e of entries) {
      const name = Buffer.from(e.dir ? `${e.name.replace(/\/?$/, '/')}` : e.name, 'utf8');
      const [time, date] = dosTime(e.mtime || new Date());
      const start = offset;
      const method = e.dir ? 0 : 8;
      // Local header: sizes in the descriptor; the ZIP64 extra field reserves room.
      const extra = Buffer.concat([u16(0x0001), u16(16), u64(0), u64(0)]);
      await write(Buffer.concat([u32(0x04034b50), u16(45), u16(0x0808), u16(method), u16(time), u16(date), u32(0), u32(MAX32), u32(MAX32), u16(name.length), u16(extra.length), name, extra]));
      let crc = 0;
      let size = 0;
      let csize = 0;
      if (!e.dir) {
        await new Promise((resolve, reject) => {
          const src = fs.createReadStream(e.abs, { highWaterMark: 64 * 1024 });
          const def = zlib.createDeflateRaw({ level: 6 });
          let failed = false;
          const fail = (err) => { if (failed) return; failed = true; src.destroy(); def.destroy(); reject(err); };
          src.on('error', fail);
          def.on('error', fail);
          src.on('data', (chunk) => { crc = zlib.crc32(chunk, crc); size += chunk.length; });
          def.on('data', (chunk) => {
            csize += chunk.length;
            def.pause();
            write(chunk).then(() => def.resume(), fail);
          });
          def.on('end', () => { if (!failed) resolve(); });
          const stop = () => fail(new Error('aborted'));
          if (signal) signal.addEventListener('abort', stop, { once: true });
          out.once('close', stop);
          def.on('close', () => { out.off('close', stop); if (signal) signal.removeEventListener('abort', stop); });
          src.pipe(def);
        });
      }
      // ZIP64 data descriptor.
      await write(Buffer.concat([u32(0x08074b50), u32(crc), u64(csize), u64(size)]));
      central.push({ name, time, date, crc, size, csize, start, method, dir: !!e.dir });
    }
    const cdStart = offset;
    for (const c of central) {
      const extra = Buffer.concat([u16(0x0001), u16(24), u64(c.size), u64(c.csize), u64(c.start)]);
      await write(Buffer.concat([u32(0x02014b50), u16(0x031e), u16(45), u16(0x0808), u16(c.method), u16(c.time), u16(c.date), u32(c.crc), u32(MAX32), u32(MAX32),
        u16(c.name.length), u16(extra.length), u16(0), u16(0), u16(0), u32(c.dir ? (0o40755 << 16) | 0x10 : (0o100644 << 16)), u32(MAX32), c.name, extra]));
    }
    const cdEnd = offset;
    const n = central.length;
    // ZIP64 end of central directory and its locator, then the classic record.
    await write(Buffer.concat([u32(0x06064b50), u64(44), u16(45), u16(45), u32(0), u32(0), u64(n), u64(n), u64(cdEnd - cdStart), u64(cdStart)]));
    await write(Buffer.concat([u32(0x07064b50), u32(0), u64(cdEnd), u32(1)]));
    await write(Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(Math.min(n, 0xffff)), u16(Math.min(n, 0xffff)), u32(Math.min(cdEnd - cdStart, MAX32)), u32(Math.min(cdStart, MAX32)), u16(0)]));
  } finally {
    out.off('close', onClose);
  }
}
