import { cpSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("../src/renderer/", import.meta.url));
const destination = fileURLToPath(new URL("../dist/renderer/", import.meta.url));

cpSync(source, destination, {
  recursive: true,
  filter: (file) => !/\.[cm]?tsx?$/i.test(file),
});
