/**
 * The on-device sentence encoder: bekko-embedding-v1-a8m on onnxruntime-web.
 *
 * It says which texts are about the same thing, in the same words or not, and
 * in Chinese and English alike. `scripts/model/convert.py` prepares its three
 * files and says why they look the way they do; in short, the table of token
 * rows stays out here instead of inside the WASM heap, and the byte-pair merges
 * are arrays that need no parsing.
 *
 * Nothing here is specific to the extension: the offscreen document and the
 * eval in `scripts/` run the same code, and pass in the runtime and a way to
 * read the files.
 */

export const DIM = 384;
export const FILES = ["encoder.onnx", "embeddings.bin", "tokenizer.bin"];

/** A page's title and description or one passage fits; the rest of a longer text is not read. */
const MAX_TOKENS = 512;
const SPACE = "\u2581"; // how the vocabulary writes a space

export class Tokenizer {
  /** @param {ArrayBuffer} buffer `tokenizer.bin` */
  constructor(buffer) {
    const length = new DataView(buffer).getUint32(0, true);
    const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length)));
    let at = 4 + length;
    for (const [name, count] of Object.entries(header.arrays)) {
      this[name] = new Uint32Array(buffer, at, count);
      at += count * 4;
    }
    this.bytes = header.bytes;
    this.bos = header.bos;
    this.eos = header.eos;
    this.unk = header.unk;
    this.chars = new Map();
    this.charCodes.forEach((code, i) => this.chars.set(code, this.charTokens[i]));
    // Taken out of the text before anything else, the longest match first.
    this.added = new Map(header.added);
    const escaped = [...this.added.keys()]
      .sort((a, b) => b.length - a.length)
      .map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    this.addedPattern = new RegExp(`(${escaped.join("|")})`, "u");
  }

  /** Token ids of a text, with the start and end marks. */
  encode(text, max = MAX_TOKENS) {
    const out = [this.bos];
    const parts = String(text).split(this.addedPattern);
    for (let i = 0; i < parts.length && out.length < max; i += 1) {
      if (!parts[i]) continue;
      if (i % 2) {
        out.push(this.added.get(parts[i]));
        continue;
      }
      const spaced = parts[i].replaceAll(" ", SPACE);
      // Every space starts a new piece, and merges never cross pieces.
      for (const piece of (spaced.startsWith(SPACE) ? spaced : SPACE + spaced).split(/(?=\u2581)/u)) {
        for (const token of this._merge(this._symbols(piece))) out.push(token);
        if (out.length >= max) break;
      }
    }
    out.length = Math.min(out.length, max - 1);
    out.push(this.eos);
    return out;
  }

  /** One token per character; one per UTF-8 byte for a character the vocabulary lacks. */
  _symbols(piece) {
    const out = [];
    for (const char of piece) {
      const token = this.chars.get(char.codePointAt(0));
      if (token !== undefined) {
        out.push(token);
        continue;
      }
      const bytes = [...new TextEncoder().encode(char)].map((b) => this.bytes[b]);
      if (!bytes.includes(-1)) out.push(...bytes);
      else if (out[out.length - 1] !== this.unk) out.push(this.unk);
    }
    return out;
  }

  /** Where the merge of these two tokens sits in the arrays, or -1. */
  _find(left, right) {
    let low = this.first[left];
    let high = this.first[left + 1] - 1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      const found = this.right[middle];
      if (found === right) return middle;
      if (found < right) low = middle + 1;
      else high = middle - 1;
    }
    return -1;
  }

  /** Byte-pair encoding: apply the earliest-learned merge there is until there is none. */
  _merge(tokens) {
    const merges = [];
    for (let i = 0; i + 1 < tokens.length; i += 1) merges.push(this._find(tokens[i], tokens[i + 1]));
    for (;;) {
      let best = -1;
      for (let i = 0; i < merges.length; i += 1) {
        if (merges[i] >= 0 && (best < 0 || this.rank[merges[i]] < this.rank[merges[best]])) best = i;
      }
      if (best < 0) return tokens;
      tokens.splice(best, 2, this.merged[merges[best]]);
      merges.splice(best, 1);
      if (best > 0) merges[best - 1] = this._find(tokens[best - 1], tokens[best]);
      if (best < merges.length) merges[best] = this._find(tokens[best], tokens[best + 1]);
    }
  }
}

export class Encoder {
  constructor(ort, session, rows, tokenizer) {
    this.ort = ort;
    this.session = session;
    this.rows = rows;
    this.tokenizer = tokenizer;
  }

  /**
   * @param {object} ort the onnxruntime module
   * @param {(file: string) => Promise<ArrayBuffer>} read one of FILES
   */
  static async load(ort, read, options = {}) {
    const [graph, rows, merges] = await Promise.all(FILES.map(read));
    const session = await ort.InferenceSession.create(new Uint8Array(graph), {
      executionProviders: ["wasm"],
      graphOptimizationLevel: "all",
      ...options,
    });
    return new Encoder(ort, session, new Uint8Array(rows), new Tokenizer(merges));
  }

  /** Unit vectors, one per text. One text at a time: there is nothing to pad, so nothing depends on its neighbours. */
  async embed(texts) {
    const out = [];
    for (const text of texts) out.push(await this._embedOne(text));
    return out;
  }

  /** The rows of these tokens, side by side: two values a byte, low nibble first. */
  _lookUp(tokens) {
    const out = new Float32Array(tokens.length * DIM);
    const width = DIM / 2;
    let at = 0;
    for (const token of tokens) {
      for (let i = token * width, end = i + width; i < end; i += 1) {
        out[at++] = this.rows[i] & 15;
        out[at++] = this.rows[i] >> 4;
      }
    }
    return out;
  }

  async _embedOne(text) {
    const tokens = this.tokenizer.encode(text);
    const shape = [1, tokens.length];
    const { last_hidden_state: states } = await this.session.run({
      inputs_embeds: new this.ort.Tensor("float32", this._lookUp(tokens), [...shape, DIM]),
      attention_mask: new this.ort.Tensor("int64", new BigInt64Array(tokens.length).fill(1n), shape),
    });
    const vector = new Float32Array(DIM);
    const values = states.data;
    for (let i = 0; i < values.length; i += 1) vector[i % DIM] += values[i];
    let norm = 0;
    for (const v of vector) norm += v * v;
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < DIM; i += 1) vector[i] /= norm;
    return vector;
  }
}
