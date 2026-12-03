import { decodeAnimationBytes, maxAnimationBytes, openLibrary, saveAnimation } from "./library.cjs";

async function readInput(): Promise<string> {
  if (process.stdin.isTTY) throw new Error("Pipe one complete animation JSON document to standard input.");
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of process.stdin) {
    length += chunk.length;
    if (length > maxAnimationBytes) throw new Error("Animation JSON exceeds 8 MiB.");
    chunks.push(chunk);
  }
  if (length === 0) throw new Error("Standard input is empty. Pipe one complete animation JSON document.");
  return decodeAnimationBytes(Buffer.concat(chunks, length));
}

async function main(): Promise<void> {
  const [command, ...extra] = process.argv.slice(2);
  if (command === "save" && extra.length === 0) {
    const result = await saveAnimation(await readInput());
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }
  if (command === "list" && extra.length === 0) {
    const library = await openLibrary();
    try {
      process.stdout.write(`${JSON.stringify(library.list())}\n`);
    } finally {
      library.close();
    }
    return;
  }
  throw new Error("Expected the command 'save' or 'list'.");
}

void main().catch((error: unknown) => {
  console.error(`Fretboard Animator: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
