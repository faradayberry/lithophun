// Where output bytes go: a file stream in the browser, a file handle in Node.

export interface ByteSink {
  write(chunk: Uint8Array): Promise<void>;
  close(): Promise<void>;
}

export const MAX_PIECE_BYTES = 16 * 1024 * 1024;

/**
 * WA-04's test hook: a sink that fails on its first write, by `fail`, after
 * passing that piece on. Every export then fails whatever its size, even a
 * file written in one piece, and leaves a file partly written, which the
 * export must remove (EX-02).
 */
export function failingSink(inner: ByteSink, fail: () => never): ByteSink {
  return {
    async write(chunk) {
      await inner.write(chunk);
      fail();
    },
    close: () => inner.close(),
  };
}

/**
 * Gathers writes into pieces of exactly `pieceBytes` (the last may be
 * shorter) before passing them on, so the file is written in a few large
 * pieces and no piece is over the limit. Larger chunks are split.
 */
export class PieceSink implements ByteSink {
  private buffer: Uint8Array;
  private used = 0;
  /** Bytes passed through, and the number of pieces written. */
  bytes = 0;
  pieces = 0;
  largestPiece = 0;

  constructor(private readonly inner: ByteSink, private readonly pieceBytes = MAX_PIECE_BYTES) {
    this.buffer = new Uint8Array(pieceBytes);
  }

  async write(chunk: Uint8Array): Promise<void> {
    this.bytes += chunk.length;
    let offset = 0;
    while (offset < chunk.length) {
      const n = Math.min(this.pieceBytes - this.used, chunk.length - offset);
      if (this.used === 0 && n === this.pieceBytes) {
        await this.emit(chunk.subarray(offset, offset + n)); // a whole piece: no copy
      } else {
        this.buffer.set(chunk.subarray(offset, offset + n), this.used);
        this.used += n;
        if (this.used === this.pieceBytes) await this.flush();
      }
      offset += n;
    }
  }

  async close(): Promise<void> {
    await this.flush();
    await this.inner.close();
  }

  private async flush(): Promise<void> {
    if (this.used === 0) return;
    const piece = this.buffer.subarray(0, this.used);
    await this.emit(piece);
    this.buffer = new Uint8Array(this.pieceBytes); // the old buffer may still be held by the writer
    this.used = 0;
  }

  private async emit(piece: Uint8Array): Promise<void> {
    if (piece.length > this.pieceBytes) throw new Error(`piece of ${piece.length} bytes is over the ${this.pieceBytes}-byte limit`);
    this.pieces++;
    if (piece.length > this.largestPiece) this.largestPiece = piece.length;
    await this.inner.write(piece);
  }
}

/** Keeps everything in memory. For tests and small files. */
export class MemorySink implements ByteSink {
  private chunks: Uint8Array[] = [];
  closed = false;

  async write(chunk: Uint8Array): Promise<void> {
    this.chunks.push(chunk.slice());
  }

  async close(): Promise<void> {
    this.closed = true;
  }

  /** The chunks as written (copies), without joining them. */
  parts(): Uint8Array[] {
    return this.chunks;
  }

  bytes(): Uint8Array {
    const total = this.chunks.reduce((s, c) => s + c.length, 0);
    const out = new Uint8Array(total);
    let o = 0;
    for (const c of this.chunks) {
      out.set(c, o);
      o += c.length;
    }
    return out;
  }
}
