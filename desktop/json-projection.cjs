const { createReadStream } = require('node:fs');

// A projection is true for a complete value, an object for selected keys,
// or a one-element array for the same projection on each array element.
async function readJsonProjection(file, projection) {
  const stream = createReadStream(file, { encoding: 'utf8' });
  try {
    const reader = new JsonProjectionReader(stream[Symbol.asyncIterator]());
    const result = await reader.value(projection);
    if (await reader.peek() !== undefined) throw invalidJson();
    return result;
  } finally {
    stream.destroy();
  }
}

function invalidJson() {
  return new SyntaxError('Invalid JSON while reading cached fields');
}

class JsonProjectionReader {
  constructor(chunks) {
    this.chunks = chunks;
    this.chunk = '';
    this.offset = 0;
    this.whitespace = /[ \t\r\n]*/y;
    this.delimiters = /["{}\[\]]/g;
    this.stringDelimiters = /["\\\x00-\x1f]/g;
    this.primitive = /[^ \t\r\n,}\]]+/y;
  }

  async nextChunk() {
    const { value, done } = await this.chunks.next();
    this.chunk = value ?? '';
    this.offset = 0;
    return !done;
  }

  async peek() {
    do {
      this.whitespace.lastIndex = this.offset;
      this.whitespace.exec(this.chunk);
      this.offset = this.whitespace.lastIndex;
      if (this.offset < this.chunk.length) return this.chunk[this.offset];
    } while (await this.nextChunk());
  }

  async value(projection) {
    const token = await this.peek();
    if (token === undefined) throw invalidJson();
    if (projection === undefined) return this.raw(token);
    if (projection === true) return JSON.parse(await this.raw(token, true));
    if (token === '{' && !Array.isArray(projection)) return this.object(projection);
    if (token === '[' && Array.isArray(projection)) return this.array(projection[0]);
    if (token === '{' || token === '[') {
      await this.raw(token);
      return token === '{' ? {} : [];
    }
    return JSON.parse(await this.raw(token, true));
  }

  async object(projection) {
    const result = Object.create(null);
    this.offset++;
    let token = await this.peek();
    if (token !== '}') {
      for (;;) {
        if (token !== '"') throw invalidJson();
        const key = JSON.parse(await this.raw(token, true));
        if (await this.peek() !== ':') throw invalidJson();
        this.offset++;
        const selection = Object.hasOwn(projection, key) ? projection[key] : undefined;
        const value = await this.value(selection);
        if (selection !== undefined) result[key] = value;
        token = await this.peek();
        if (token !== ',') break;
        this.offset++;
        token = await this.peek();
      }
    }
    if (token !== '}') throw invalidJson();
    this.offset++;
    return result;
  }

  async array(selection) {
    const result = [];
    this.offset++;
    let token = await this.peek();
    if (token !== ']') {
      for (;;) {
        result.push(await this.value(selection));
        token = await this.peek();
        if (token !== ',') break;
        this.offset++;
      }
    }
    if (token !== ']') throw invalidJson();
    this.offset++;
    return result;
  }

  // Advance across an unselected value without storing its text. Strings
  // and escapes can span chunks, and delimiters inside strings do not nest.
  async raw(token, capture = false) {
    let start = this.offset;
    const parts = capture ? [] : null;
    if (token !== '"' && token !== '{' && token !== '[') {
      if (!/[-0-9tfn]/.test(token)) throw invalidJson();
      for (;;) {
        this.primitive.lastIndex = this.offset;
        const segment = this.primitive.exec(this.chunk)?.[0];
        if (!segment) break;
        this.offset += segment.length;
        parts?.push(segment);
        if (this.offset < this.chunk.length || !await this.nextChunk()) break;
      }
      return parts?.join('');
    }

    const closes = token === '"' ? [] : [token === '{' ? '}' : ']'];
    let inString = token === '"';
    let escaped = false;
    this.offset++;
    for (;;) {
      if (this.offset === this.chunk.length) {
        if (capture) parts.push(this.chunk.slice(start));
        if (!await this.nextChunk()) throw invalidJson();
        start = 0;
      }
      if (escaped) {
        if (!'"\\/bfnrtu'.includes(this.chunk[this.offset])) throw invalidJson();
        this.offset++;
        escaped = false;
        continue;
      }

      const pattern = inString ? this.stringDelimiters : this.delimiters;
      pattern.lastIndex = this.offset;
      const match = pattern.exec(this.chunk);
      if (!match) {
        this.offset = this.chunk.length;
        continue;
      }
      this.offset = pattern.lastIndex;
      const char = match[0];
      if (inString) {
        if (char === '\\') escaped = true;
        else if (char === '"') inString = false;
        else throw invalidJson();
      } else if (char === '"') inString = true;
      else if (char === '{' || char === '[') closes.push(char === '{' ? '}' : ']');
      else if (closes.pop() !== char) throw invalidJson();

      if (!inString && closes.length === 0) break;
    }
    if (capture) {
      parts.push(this.chunk.slice(start, this.offset));
      return parts.join('');
    }
  }
}

module.exports = { readJsonProjection };
