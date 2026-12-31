// Reads the text of a payment screenshot on this machine with Tesseract: free, no account,
// and the picture never leaves the server. What the text means is decided in checker.js.
import { copyFileSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWorker } from 'tesseract.js';

const require = createRequire(import.meta.url);
const MAX_PIXELS = 20_000_000;
const TIMEOUT = 120_000;

/** Width and height from the file header, so a tiny file cannot unpack into gigabytes. */
export function imageSize(b) {
  if (b[0] === 0x89) return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b[0] === 0xff) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1];
      if (marker === 0xff) { i++; continue; }
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
      i += 2 + b.readUInt16BE(i + 2);
    }
    return null;
  }
  const kind = b.toString('latin1', 12, 16);
  if (kind === 'VP8X') return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
  if (kind === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  if (kind === 'VP8L') { const v = b.readUInt32LE(21); return [(v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1]; }
  return null;
}

export function createReader() {
  let workers = null; // [Georgian and Latin together, Latin only]: the second reads Latin names better
  let queue = Promise.resolve();

  async function start() {
    const langPath = mkdtempSync(join(tmpdir(), 'guessme-'));
    for (const l of ['eng', 'kat']) {
      copyFileSync(require.resolve(`@tesseract.js-data/${l}/4.0.0_best_int/${l}.traineddata.gz`), join(langPath, `${l}.traineddata.gz`));
    }
    // Without errorHandler a damaged picture would bring the whole process down.
    const options = { langPath, cacheMethod: 'none', errorHandler() {} };
    return [await createWorker(['eng', 'kat'], 1, options), await createWorker('eng', 1, options)];
  }

  async function recognize(image) {
    const size = imageSize(image);
    if (!size || size[0] * size[1] > MAX_PIXELS || Math.min(...size) < 1) throw new Error('unsupported picture size');
    workers ??= start();
    let timer;
    try {
      const timeout = new Promise((_, no) => { timer = setTimeout(() => no(new Error('timeout')), TIMEOUT); });
      const work = (async () => {
        const texts = [];
        for (const w of await workers) texts.push((await w.recognize(image)).data.text);
        return texts;
      })();
      return await Promise.race([work, timeout]);
    } catch (e) {
      // Start afresh: the state of the engine after a failure is unknown.
      const old = workers; workers = null;
      old?.then((ws) => ws.forEach((w) => w.terminate()), () => {});
      throw e instanceof Error ? e : new Error(String(e));
    } finally { clearTimeout(timer); }
  }

  return {
    /** One picture at a time, to keep memory use flat. */
    read(image) {
      const result = queue.then(() => recognize(Buffer.from(image)));
      queue = result.catch(() => {});
      return result;
    },
    async close() { const ws = await workers; workers = null; for (const w of ws ?? []) await w.terminate(); },
  };
}
