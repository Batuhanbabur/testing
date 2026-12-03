// Copies the MicroPython WebAssembly build into public/ so the code worker can
// load it at runtime as plain static files.
import { cpSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules/@micropython/micropython-webassembly-pyscript');
const dst = join(root, 'public/mp');
mkdirSync(dst, { recursive: true });
for (const f of ['micropython.mjs', 'micropython.wasm']) cpSync(join(src, f), join(dst, f));
console.log('MicroPython copied to public/mp');
