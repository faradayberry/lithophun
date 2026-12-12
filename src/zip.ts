// A streaming ZIP writer for 3MF (F-02, F-03).
//
// Entries are stored or deflated. Every entry time is 1 January 1980, 00:00,
// and no extra fields are written, so the archive carries no date and two
// runs give the same bytes. An entry whose content arrives as a stream is
// deflated as it is written; its CRC and sizes follow in a data descriptor.
// The format is limited to 4 GiB per entry and per archive (no ZIP64).
// Deflate is this project's own (src/deflate.ts), so Node and every browser
// write the same bytes (WR-20, WA-02).

import { crc32, crc32End, crc32Start, crc32Update } from './crc32.js';
import { Deflater, deflateRawSync } from './deflate.js';
import type { ByteSink } from './sink.js';

const DOS_TIME = 0; // 00:00:00
const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01
const VERSION = 20; // 2.0: deflate
const FLAG_DESCRIPTOR = 1 << 3;
const LIMIT = 0xffffffff;

export type ZipMethod = 'stored' | 'deflated';

interface Entry {
  name: Uint8Array;
  method: number;
  flags: number;
  crc: number;
  compressed: number;
  size: number;
  offset: number;
}

export interface ZipEntryInfo {
  name: string;
  method: ZipMethod;
  size: number;
  compressed: number;
  crc: number;
}

export class ZipWriter {
  private offset = 0;
  private readonly entries: Entry[] = [];
  private readonly encoder = new TextEncoder();

  constructor(private readonly sink: ByteSink) {}

  /** Adds an entry whose whole content is known. */
  async addBytes(name: string, data: Uint8Array, method: ZipMethod): Promise<ZipEntryInfo> {
    const body = method === 'deflated' ? deflateRawSync(data) : data;
    const entry: Entry = {
      name: this.encoder.encode(name),
      method: method === 'deflated' ? 8 : 0,
      flags: 0,
      crc: crc32(data),
      compressed: body.length,
      size: data.length,
      offset: this.offset,
    };
    await this.put(localHeader(entry));
    await this.put(body);
    this.entries.push(entry);
    return info(name, entry);
  }

  /** Adds a deflated entry whose content arrives in chunks. */
  async addStream(name: string, chunks: Iterable<Uint8Array> | AsyncIterable<Uint8Array>): Promise<ZipEntryInfo> {
    const entry: Entry = {
      name: this.encoder.encode(name),
      method: 8,
      flags: FLAG_DESCRIPTOR,
      crc: 0,
      compressed: 0,
      size: 0,
      offset: this.offset,
    };
    await this.put(localHeader(entry));

    const deflater = new Deflater();
    let compressed = 0;
    let state = crc32Start();
    let size = 0;
    for await (const chunk of chunks) {
      state = crc32Update(state, chunk);
      size += chunk.length;
      if (size > LIMIT) throw new Error(`entry ${name} is over 4 GiB; ZIP64 is not supported`);
      for (const out of deflater.push(chunk)) {
        compressed += out.length;
        await this.put(out);
      }
    }
    for (const out of deflater.finish()) {
      compressed += out.length;
      await this.put(out);
    }

    entry.crc = crc32End(state);
    entry.size = size;
    entry.compressed = compressed;
    const descriptor = new DataView(new ArrayBuffer(16));
    descriptor.setUint32(0, 0x08074b50, true);
    descriptor.setUint32(4, entry.crc, true);
    descriptor.setUint32(8, entry.compressed, true);
    descriptor.setUint32(12, entry.size, true);
    await this.put(new Uint8Array(descriptor.buffer));
    this.entries.push(entry);
    return info(name, entry);
  }

  /** Writes the central directory and its end record, then closes the sink. */
  async finish(): Promise<number> {
    const start = this.offset;
    for (const entry of this.entries) await this.put(centralHeader(entry));
    const size = this.offset - start;
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(4, 0, true);
    end.setUint16(6, 0, true);
    end.setUint16(8, this.entries.length, true);
    end.setUint16(10, this.entries.length, true);
    end.setUint32(12, size, true);
    end.setUint32(16, start, true);
    end.setUint16(20, 0, true);
    await this.put(new Uint8Array(end.buffer));
    await this.sink.close();
    return this.offset;
  }

  private async put(bytes: Uint8Array): Promise<void> {
    this.offset += bytes.length;
    if (this.offset > LIMIT) throw new Error('archive is over 4 GiB; ZIP64 is not supported');
    await this.sink.write(bytes);
  }
}

function info(name: string, entry: Entry): ZipEntryInfo {
  return {
    name,
    method: entry.method === 8 ? 'deflated' : 'stored',
    size: entry.size,
    compressed: entry.compressed,
    crc: entry.crc,
  };
}

function localHeader(entry: Entry): Uint8Array {
  const view = new DataView(new ArrayBuffer(30 + entry.name.length));
  view.setUint32(0, 0x04034b50, true);
  view.setUint16(4, VERSION, true);
  view.setUint16(6, entry.flags, true);
  view.setUint16(8, entry.method, true);
  view.setUint16(10, DOS_TIME, true);
  view.setUint16(12, DOS_DATE, true);
  // With a data descriptor, CRC and sizes are zero here.
  const known = (entry.flags & FLAG_DESCRIPTOR) === 0;
  view.setUint32(14, known ? entry.crc : 0, true);
  view.setUint32(18, known ? entry.compressed : 0, true);
  view.setUint32(22, known ? entry.size : 0, true);
  view.setUint16(26, entry.name.length, true);
  view.setUint16(28, 0, true);
  const bytes = new Uint8Array(view.buffer);
  bytes.set(entry.name, 30);
  return bytes;
}

function centralHeader(entry: Entry): Uint8Array {
  const view = new DataView(new ArrayBuffer(46 + entry.name.length));
  view.setUint32(0, 0x02014b50, true);
  view.setUint16(4, VERSION, true); // made by: MS-DOS, 2.0
  view.setUint16(6, VERSION, true);
  view.setUint16(8, entry.flags, true);
  view.setUint16(10, entry.method, true);
  view.setUint16(12, DOS_TIME, true);
  view.setUint16(14, DOS_DATE, true);
  view.setUint32(16, entry.crc, true);
  view.setUint32(20, entry.compressed, true);
  view.setUint32(24, entry.size, true);
  view.setUint16(28, entry.name.length, true);
  view.setUint16(30, 0, true); // extra
  view.setUint16(32, 0, true); // comment
  view.setUint16(34, 0, true); // disk
  view.setUint16(36, 0, true); // internal attributes
  view.setUint32(38, 0, true); // external attributes
  view.setUint32(42, entry.offset, true);
  const bytes = new Uint8Array(view.buffer);
  bytes.set(entry.name, 46);
  return bytes;
}

/** Raw deflate of a whole buffer (kept for callers of the earlier writer). */
export async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  return deflateRawSync(data);
}
