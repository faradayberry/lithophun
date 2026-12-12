// Raw deflate (RFC 1951), written here so that every platform writes the same
// bytes. The browser's own CompressionStream is a different deflate in each
// engine, and WR-20 and WA-02 need a 3MF downloaded in one browser to match
// the one another browser saves. Matches are found over a 32 KB window with
// hash chains, and each is taken only if the next position does not start a
// longer one (one step of lazy matching). Each block of tokens gets its own
// Huffman codes (BTYPE 10). The output depends only on the input bytes, never
// on how they arrive in chunks: a position is coded only once the 262 bytes
// after it are in hand, and blocks end after a fixed number of tokens.

const WSIZE = 32768;
const WMASK = WSIZE - 1;
const MIN_MATCH = 3;
const MAX_MATCH = 258;
/** A position is coded once this many bytes from it are in hand, so no match is cut short by a chunk's end. */
const LOOKAHEAD = MAX_MATCH + MIN_MATCH + 1;
const HASH_BITS = 15;
const MAX_CHAIN = 128;
/** After a match this long, the next position's search is cut to a quarter. */
const GOOD = 8;
/** After a match this long, the next position is not searched: the match is taken. */
const LAZY = 16;
/** A match this long ends the search. */
const NICE = 128;
/** Every position of a match up to this long goes into the hash chains; longer matches skip theirs. */
const INSERT_LIMIT = 32;
const BLOCK_TOKENS = 16384;

// ---- RFC 1951, 3.2.5: length codes 257 to 285 and distance codes 0 to 29.

const LEN_BASE = new Uint16Array(29);
const LEN_EXTRA = new Uint8Array(29);
const LEN_CODE = new Uint8Array(MAX_MATCH + 1); // length → code index 0 … 28
const DIST_BASE = new Uint16Array(30);
const DIST_EXTRA = new Uint8Array(30);
const DIST_CODE = new Uint8Array(WSIZE + 1); // distance → code 0 … 29
{
  let base = 3;
  for (let c = 0; c < 28; c++) {
    LEN_EXTRA[c] = c < 8 ? 0 : (c >> 2) - 1;
    LEN_BASE[c] = base;
    base += 1 << LEN_EXTRA[c];
  }
  LEN_BASE[28] = 258;
  LEN_EXTRA[28] = 0;
  for (let c = 0; c < 28; c++) for (let len = LEN_BASE[c]; len < LEN_BASE[c] + (1 << LEN_EXTRA[c]) && len < 258; len++) LEN_CODE[len] = c;
  LEN_CODE[258] = 28;
  let d = 1;
  for (let c = 0; c < 30; c++) {
    DIST_EXTRA[c] = c < 4 ? 0 : (c >> 1) - 1;
    DIST_BASE[c] = d;
    for (let k = 0; k < 1 << DIST_EXTRA[c] && d + k <= WSIZE; k++) DIST_CODE[d + k] = c;
    d += 1 << DIST_EXTRA[c];
  }
}

/** The order in which the code-length code's lengths are written (RFC 1951, 3.2.7). */
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/**
 * Huffman code lengths for these frequencies, none longer than `limit`. The
 * code is always complete (every inflater accepts it): a tree with fewer than
 * two used symbols gets a second one. While the tree is too deep, the
 * frequencies are halved (keeping every used symbol at 1 or more) and the
 * tree is built again. Ties go to the lower symbol, so the lengths depend only
 * on the frequencies.
 */
export function codeLengths(freq: ArrayLike<number>, limit: number): Uint8Array {
  const n = freq.length;
  const lengths = new Uint8Array(n);
  const used: number[] = [];
  for (let s = 0; s < n; s++) if (freq[s] > 0) used.push(s);
  if (used.length < 2) {
    const first = used.length === 1 ? used[0] : 0;
    lengths[first] = 1;
    lengths[first === 0 ? 1 : 0] = 1;
    return lengths;
  }
  const f = used.map((s) => freq[s]);
  for (;;) {
    const depth = huffmanDepths(f);
    let max = 0;
    for (const dpt of depth) if (dpt > max) max = dpt;
    if (max <= limit) {
      used.forEach((s, k) => (lengths[s] = depth[k]));
      return lengths;
    }
    for (let k = 0; k < f.length; k++) f[k] = (f[k] >> 1) | 1;
  }
}

/** Depth of each leaf in a Huffman tree over weights w (two or more), built with two queues. */
function huffmanDepths(w: number[]): number[] {
  const n = w.length;
  const order = w.map((_, k) => k).sort((a, b) => w[a] - w[b] || a - b);
  const weight = new Float64Array(2 * n - 1);
  const parent = new Int32Array(2 * n - 1).fill(-1);
  for (let k = 0; k < n; k++) weight[k] = w[order[k]];
  let leaf = 0;
  let inner = n;
  let next = n;
  const take = (): number => {
    if (leaf < n && (inner >= next || weight[leaf] <= weight[inner])) return leaf++;
    return inner++;
  };
  while (next < 2 * n - 1) {
    const a = take();
    const b = take();
    weight[next] = weight[a] + weight[b];
    parent[a] = next;
    parent[b] = next;
    next++;
  }
  const depth = new Int32Array(2 * n - 1);
  for (let k = 2 * n - 3; k >= 0; k--) depth[k] = depth[parent[k]] + 1;
  const out = new Array<number>(n);
  for (let k = 0; k < n; k++) out[order[k]] = depth[k];
  return out;
}

/** Canonical codes for these lengths (RFC 1951, 3.2.2), bit-reversed for writing low bit first. */
function canonicalCodes(lengths: Uint8Array): Uint16Array {
  const count = new Uint16Array(16);
  for (const l of lengths) count[l]++;
  count[0] = 0;
  const nextCode = new Uint16Array(16);
  let code = 0;
  for (let bits = 1; bits < 16; bits++) {
    code = (code + count[bits - 1]) << 1;
    nextCode[bits] = code;
  }
  const codes = new Uint16Array(lengths.length);
  for (let s = 0; s < lengths.length; s++) {
    const l = lengths[s];
    if (l === 0) continue;
    let c = nextCode[l]++;
    let r = 0;
    for (let b = 0; b < l; b++) {
      r = (r << 1) | (c & 1);
      c >>= 1;
    }
    codes[s] = r;
  }
  return codes;
}

export class Deflater {
  /** The window: up to 64 KB of input, the older half for looking back. */
  private readonly win = new Uint8Array(2 * WSIZE);
  private filled = 0;
  private pos = 0;
  private readonly head = new Int32Array(1 << HASH_BITS).fill(-1);
  private readonly prev = new Int32Array(WSIZE).fill(-1);
  private readonly tokLit = new Uint16Array(BLOCK_TOKENS);
  private readonly tokDist = new Uint16Array(BLOCK_TOKENS);
  private tokens = 0;
  private out = new Uint8Array(1 << 16);
  private outLen = 0;
  private bitBuf = 0;
  private bitCount = 0;
  private finished = false;
  /** Lazy matching: the match found at pos − 1, not yet coded, and whether pos − 1 is still to be coded at all. */
  private prevLen = 0;
  private prevDist = 0;
  private pending = false;

  /** Takes more input; returns the compressed bytes ready so far (possibly none). */
  push(chunk: Uint8Array): Uint8Array[] {
    if (this.finished) throw new Error('deflate: input after finish');
    let offset = 0;
    while (offset < chunk.length) {
      if (this.filled === this.win.length) this.slide();
      const n = Math.min(this.win.length - this.filled, chunk.length - offset);
      this.win.set(chunk.subarray(offset, offset + n), this.filled);
      this.filled += n;
      offset += n;
      this.run(false);
    }
    return this.take();
  }

  /** Codes the rest and ends the stream; returns the last compressed bytes. */
  finish(): Uint8Array[] {
    if (this.finished) throw new Error('deflate: finished twice');
    this.run(true);
    if (this.pending) {
      if (this.prevLen >= MIN_MATCH) this.token(this.prevLen, this.prevDist);
      else this.token(this.win[this.pos - 1], 0);
      this.pending = false;
    }
    this.flushBlock(true);
    if (this.bitCount > 0) this.byte(this.bitBuf & 0xff);
    this.bitBuf = 0;
    this.bitCount = 0;
    this.finished = true;
    return this.take();
  }

  private take(): Uint8Array[] {
    if (this.outLen === 0) return [];
    const bytes = this.out.slice(0, this.outLen);
    this.outLen = 0;
    return [bytes];
  }

  /** Moves the newer half of the window down; chain entries into the dropped half are forgotten. */
  private slide(): void {
    this.win.copyWithin(0, WSIZE, this.filled);
    this.filled -= WSIZE;
    this.pos -= WSIZE;
    const { head, prev } = this;
    for (let k = 0; k < head.length; k++) head[k] = head[k] >= WSIZE ? head[k] - WSIZE : -1;
    for (let k = 0; k < WSIZE; k++) prev[k] = prev[k] >= WSIZE ? prev[k] - WSIZE : -1;
  }

  private hash(p: number): number {
    const w = this.win;
    return Math.imul((w[p] << 16) | (w[p + 1] << 8) | w[p + 2], 0x9e3779b1) >>> (32 - HASH_BITS);
  }

  private insert(p: number): number {
    const h = this.hash(p);
    const candidate = this.head[h];
    this.prev[p & WMASK] = candidate;
    this.head[h] = p;
    return candidate;
  }

  /**
   * The longest match for position p, searching at most `chain` candidates;
   * p goes into the hash chains first. Returns its length (0 if under 3) and
   * sets matchDist.
   */
  private matchDist = 0;
  private longestMatch(p: number, chain: number): number {
    const w = this.win;
    const prev = this.prev;
    const avail = Math.min(MAX_MATCH, this.filled - p);
    if (avail < MIN_MATCH) return 0;
    let candidate = this.insert(p);
    const limit = p - WSIZE; // distances stay under 32,768, so a candidate's chain slot is never p's own
    let best = MIN_MATCH - 1;
    let bestDist = 0;
    while (candidate > limit && candidate >= 0 && chain-- > 0) {
      if (w[candidate + best] === w[p + best] && w[candidate] === w[p] && w[candidate + 1] === w[p + 1]) {
        let len = 2;
        while (len < avail && w[candidate + len] === w[p + len]) len++;
        if (len > best) {
          best = len;
          bestDist = p - candidate;
          if (len >= NICE || len === avail) break;
        }
      }
      const older = prev[candidate & WMASK];
      if (older >= candidate) break;
      candidate = older;
    }
    this.matchDist = bestDist;
    return best >= MIN_MATCH ? best : 0;
  }

  /**
   * Codes every position that has its lookahead in hand, or every position
   * left when `final`. Each position is searched; the match found at pos − 1
   * is taken unless the one at pos is longer, in which case pos − 1 becomes a
   * literal and the match at pos waits for the same test at pos + 1.
   */
  private run(final: boolean): void {
    const w = this.win;
    while (this.pos < this.filled && (final || this.filled - this.pos >= LOOKAHEAD)) {
      const p = this.pos;
      let len = 0;
      let dist = 0;
      if (!this.pending || this.prevLen < LAZY) {
        len = this.longestMatch(p, this.pending && this.prevLen >= GOOD ? MAX_CHAIN >> 2 : MAX_CHAIN);
        dist = this.matchDist;
      } else if (this.filled - p >= MIN_MATCH) {
        this.insert(p);
      }
      if (this.pending && this.prevLen >= MIN_MATCH && len <= this.prevLen) {
        // Take the match that starts at p − 1; p is already in the chains.
        const start = p - 1;
        const end = start + this.prevLen;
        this.token(this.prevLen, this.prevDist);
        if (this.prevLen <= INSERT_LIMIT) {
          for (let q = p + 1; q < end; q++) if (q + 2 < this.filled) this.insert(q);
        }
        this.pos = end;
        this.pending = false;
        this.prevLen = 0;
      } else {
        if (this.pending) this.token(w[p - 1], 0);
        this.pending = true;
        this.prevLen = len;
        this.prevDist = dist;
        this.pos = p + 1;
      }
    }
  }

  private token(litOrLen: number, dist: number): void {
    this.tokLit[this.tokens] = litOrLen;
    this.tokDist[this.tokens] = dist;
    if (++this.tokens === BLOCK_TOKENS) this.flushBlock(false);
  }

  private byte(b: number): void {
    if (this.outLen === this.out.length) {
      const bigger = new Uint8Array(this.out.length * 2);
      bigger.set(this.out);
      this.out = bigger;
    }
    this.out[this.outLen++] = b;
  }

  private bits(value: number, count: number): void {
    this.bitBuf |= value << this.bitCount;
    this.bitCount += count;
    while (this.bitCount >= 8) {
      this.byte(this.bitBuf & 0xff);
      this.bitBuf >>>= 8;
      this.bitCount -= 8;
    }
  }

  /** Writes the tokens so far as one block with its own Huffman codes. */
  private flushBlock(last: boolean): void {
    const litFreq = new Uint32Array(286);
    const distFreq = new Uint32Array(30);
    const n = this.tokens;
    const lit = this.tokLit;
    const dist = this.tokDist;
    for (let k = 0; k < n; k++) {
      if (dist[k] === 0) litFreq[lit[k]]++;
      else {
        litFreq[257 + LEN_CODE[lit[k]]]++;
        distFreq[DIST_CODE[dist[k]]]++;
      }
    }
    litFreq[256] = 1;
    const litLens = codeLengths(litFreq, 15);
    const distLens = codeLengths(distFreq, 15);
    const litCodes = canonicalCodes(litLens);
    const distCodes = canonicalCodes(distLens);

    // The two code-length lists, run-length coded with symbols 16, 17 and 18 (RFC 1951, 3.2.7).
    let hlit = 286;
    while (hlit > 257 && litLens[hlit - 1] === 0) hlit--;
    let hdist = 30;
    while (hdist > 1 && distLens[hdist - 1] === 0) hdist--;
    const seq = new Uint8Array(hlit + hdist);
    seq.set(litLens.subarray(0, hlit), 0);
    seq.set(distLens.subarray(0, hdist), hlit);
    const rle: number[] = []; // pairs: symbol, extra value
    for (let k = 0; k < seq.length; ) {
      const v = seq[k];
      let run = 1;
      while (k + run < seq.length && seq[k + run] === v) run++;
      k += run;
      if (v === 0) {
        while (run >= 11) {
          const r = Math.min(run, 138);
          rle.push(18, r - 11);
          run -= r;
        }
        if (run >= 3) {
          rle.push(17, run - 3);
          run = 0;
        }
        while (run-- > 0) rle.push(0, 0);
      } else {
        rle.push(v, 0);
        run--;
        while (run >= 3) {
          const r = Math.min(run, 6);
          rle.push(16, r - 3);
          run -= r;
        }
        while (run-- > 0) rle.push(v, 0);
      }
    }
    const clFreq = new Uint32Array(19);
    for (let k = 0; k < rle.length; k += 2) clFreq[rle[k]]++;
    const clLens = codeLengths(clFreq, 7);
    const clCodes = canonicalCodes(clLens);
    let hclen = 19;
    while (hclen > 4 && clLens[CL_ORDER[hclen - 1]] === 0) hclen--;

    this.bits(last ? 1 : 0, 1);
    this.bits(2, 2); // BTYPE 10: dynamic Huffman codes
    this.bits(hlit - 257, 5);
    this.bits(hdist - 1, 5);
    this.bits(hclen - 4, 4);
    for (let k = 0; k < hclen; k++) this.bits(clLens[CL_ORDER[k]], 3);
    for (let k = 0; k < rle.length; k += 2) {
      const sym = rle[k];
      this.bits(clCodes[sym], clLens[sym]);
      if (sym === 16) this.bits(rle[k + 1], 2);
      else if (sym === 17) this.bits(rle[k + 1], 3);
      else if (sym === 18) this.bits(rle[k + 1], 7);
    }
    for (let k = 0; k < n; k++) {
      const d = dist[k];
      if (d === 0) {
        const b = lit[k];
        this.bits(litCodes[b], litLens[b]);
      } else {
        const len = lit[k];
        const c = LEN_CODE[len];
        this.bits(litCodes[257 + c], litLens[257 + c]);
        if (LEN_EXTRA[c] > 0) this.bits(len - LEN_BASE[c], LEN_EXTRA[c]);
        const dc = DIST_CODE[d];
        this.bits(distCodes[dc], distLens[dc]);
        if (DIST_EXTRA[dc] > 0) this.bits(d - DIST_BASE[dc], DIST_EXTRA[dc]);
      }
    }
    this.bits(litCodes[256], litLens[256]);
    this.tokens = 0;
  }
}

/** Raw deflate of a whole buffer. */
export function deflateRawSync(data: Uint8Array): Uint8Array {
  const d = new Deflater();
  const parts = [...d.push(data), ...d.finish()];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
