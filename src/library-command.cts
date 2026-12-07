import { writeFileSync } from "node:fs";
import {
  compactLibrary, decodeAnimationBytes, isAnimationId, maxAnimationBytes, openLibrary, removeAnimations, replaceAnimation,
  saveAnimation, setKeyMarkers, setResearch,
} from "./library.cjs";

const usage = [
  "Commands:",
  "  save                     Save the animation JSON piped to standard input.",
  "  replace <id>             Save the revised JSON piped to standard input in place of a saved animation,",
  "                           keeping its place in the list.",
  "  set-research <id>        Set the researched sections and tempos that the app's resets go back to, from the",
  "                           JSON piped to standard input. What the animation plays doesn't change.",
  "  set-keys <id>            Update the researched key markers from a JSON array piped to standard input.",
  "  list                     List saved animations, newest first.",
  "  read <id> [--out <file>] Print a saved animation's JSON, or write it to a file.",
  "  remove <id> [<id> ...]   Remove one or more animations. Removes none if any ID is missing.",
  "  compact                  Rebuild the database so removed animations leave no data in the file.",
].join("\n");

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

function parseReadArguments(args: string[]): { id: string; out?: string } {
  const [id, flag, out, ...extra] = args;
  if (!isAnimationId(id)) throw new Error("read needs one full animation ID from list.");
  if (flag === undefined) return { id };
  if (flag !== "--out" || !out || extra.length > 0) throw new Error("Expected: read <id> [--out <file>]");
  return { id, out };
}

async function readAnimation(id: string): Promise<string> {
  const library = await openLibrary();
  try {
    const text = library.read(id);
    if (text === null) throw new Error(`Animation ${id} was not found.`);
    return text;
  } finally {
    library.close();
  }
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (command === "save" && args.length === 0) {
    const result = await saveAnimation(await readInput());
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }
  if (command === "replace" && args.length === 1) {
    if (!isAnimationId(args[0])) throw new Error("replace needs one full animation ID from list.");
    const result = await replaceAnimation(args[0], await readInput());
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }
  if (command === "set-research" && args.length === 1) {
    if (!isAnimationId(args[0])) throw new Error("set-research needs one full animation ID from list.");
    const result = await setResearch(args[0], await readInput());
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }
  if (command === "set-keys" && args.length === 1) {
    if (!isAnimationId(args[0])) throw new Error("set-keys needs one full animation ID from list.");
    const result = await setKeyMarkers(args[0], await readInput());
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }
  if (command === "list" && args.length === 0) {
    const library = await openLibrary();
    try {
      process.stdout.write(`${JSON.stringify(library.list())}\n`);
    } finally {
      library.close();
    }
    return;
  }
  if (command === "read") {
    const { id, out } = parseReadArguments(args);
    const text = await readAnimation(id);
    // Write the stored text unchanged. A file avoids shell re-encoding on Windows.
    if (out) writeFileSync(out, text, "utf8");
    else process.stdout.write(text);
    return;
  }
  if (command === "remove") {
    const removed = await removeAnimations(args);
    process.stdout.write(`${JSON.stringify({ status: "removed", animations: removed })}\n`);
    return;
  }
  if (command === "compact" && args.length === 0) {
    const animations = await compactLibrary();
    process.stdout.write(`${JSON.stringify({ status: "compacted", animations })}\n`);
    return;
  }
  throw new Error(`Unrecognized command or arguments.\n${usage}`);
}

void main().catch((error: unknown) => {
  console.error(`Fretboard Animator: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
