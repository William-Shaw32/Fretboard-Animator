/**
 * Decodes score JSON text after checking duplicate keys and numeric spelling. When `spans` is given, it also
 * records where each scalar or array value's text starts and ends, keyed by path such as `Animation["sections"][0]["label"]`,
 * so an edit can replace one value and keep the rest of the original text.
 */
export function decodeScoreJson(source: string, spans?: Map<string, [number, number]>): unknown {
  // Capture one JSON token at a time, retaining the original numeric spelling.
  const tokenPattern = /[\t\n\r ]*("(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}\[\],:])/y;
  const integerPattern = /^\d+$/;
  const decimalPattern = /^\d+(?:\.\d+)?$/;
  let offset = 0;
  let tokenStart = 0;
  let closedAt = 0;
  let token: string | undefined;

  function invalidJson(message: string): never {
    throw new Error(`Invalid animation JSON at character ${tokenStart + 1}. ${message}`);
  }

  function advance(): void {
    // Where the token being left behind ends, such as an array's closing bracket.
    closedAt = offset;
    tokenStart = offset;
    tokenPattern.lastIndex = offset;
    const match = tokenPattern.exec(source);
    if (!match) {
      if (!/^[\t\n\r ]*$/.test(source.slice(offset))) invalidJson("Expected a JSON token.");
      token = undefined;
      return;
    }
    token = match[1];
    offset = tokenPattern.lastIndex;
    tokenStart = offset - token.length;
  }

  function take(expected: string): boolean {
    if (token !== expected) return false;
    advance();
    return true;
  }

  function expect(expected: string): void {
    if (!take(expected)) invalidJson(`Expected ${JSON.stringify(expected)}.`);
  }

  function readObject(path: string, depth: number): void {
    expect("{");
    if (take("}")) return;
    const keys = new Set<string>();
    do {
      if (!token?.startsWith('"')) invalidJson("Expected an object key.");
      const key: string = JSON.parse(token);
      const property = `${path}[${JSON.stringify(key)}]`;
      if (keys.has(key)) throw new Error(`${property} appears more than once.`);
      keys.add(key);
      advance();
      expect(":");
      const tempoObject = depth === 2 && /^Animation\["tempos"\]\[\d+\]$/.test(path);
      readValue(property, depth + 1, key === "bpm" && (depth === 0 || tempoObject));
    } while (take(","));
    expect("}");
  }

  function readArray(path: string, depth: number): void {
    expect("[");
    if (take("]")) return;
    let index = 0;
    do {
      readValue(`${path}[${index}]`, depth + 1);
      index++;
    } while (take(","));
    expect("]");
  }

  function readValue(path: string, depth: number, decimal = false): void {
    // The deepest score values are the numbers in bars[measure][note][slot].
    if (depth > 4) invalidJson("An animation cannot contain this much nesting.");
    if (token === "{") {
      readObject(path, depth);
      return;
    }
    if (token === "[") {
      const start = tokenStart;
      readArray(path, depth);
      spans?.set(path, [start, closedAt]);
      return;
    }
    if (!token) invalidJson("Expected a value.");
    if (/^[-\d]/.test(token)) {
      const pattern = decimal ? decimalPattern : integerPattern;
      if (!pattern.test(token)) {
        const spelling = decimal ? "decimal notation without an exponent" : "an unsigned integer without a fraction or exponent";
        throw new Error(`${path} must use ${spelling}.`);
      }
    } else if (!token.startsWith('"') && token !== "true" && token !== "false" && token !== "null") {
      invalidJson("Expected a value.");
    }
    spans?.set(path, [tokenStart, offset]);
    advance();
  }

  advance();
  readObject("Animation", 0);
  if (token !== undefined) invalidJson("Expected the end of the document.");
  return JSON.parse(source);
}
