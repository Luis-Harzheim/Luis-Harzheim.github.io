import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
execFileSync(process.execPath, [resolve(root, 'scripts/build-client.mjs')], { cwd: root, stdio: 'inherit' });
const output = resolve(root, 'dist');
if (output !== resolve(root, 'dist') || !output.startsWith(`${root}${sep}`)) {
  throw new Error('Refusing to build outside the project dist directory.');
}

async function listFiles(path) {
  const entries = await readdir(path, { withFileTypes: true });
  const files = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const fullPath = join(path, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(fullPath));
    else if (entry.isFile()) files.push(fullPath);
  }
  return files;
}

const versionedInputs = [
  'index.html', 'styles.css', 'manifest.webmanifest', 'icon.svg', 'sw.js',
  'src', 'public', 'scripts/build-pages.mjs', 'scripts/build-client.mjs', 'package.json', 'package-lock.json',
];
const digest = createHash('sha256');
for (const input of versionedInputs) {
  const fullPath = resolve(root, input);
  const inputs = input === 'src' || input === 'public'
    ? await listFiles(fullPath)
    : [fullPath];
  for (const path of inputs) {
    digest.update(relative(root, path).replaceAll(sep, '/'));
    digest.update('\0');
    digest.update(await readFile(path));
  }
}
const buildId = digest.digest('hex').slice(0, 16);

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
for (const path of ['index.html', 'styles.css', 'manifest.webmanifest', 'icon.svg', 'sw.js', 'src', 'public']) {
  await cp(resolve(root, path), resolve(output, path), { recursive: true });
}

const visionPackage = resolve(root, 'node_modules/@mediapipe/tasks-vision');
const visionOutput = resolve(output, 'node_modules/@mediapipe/tasks-vision');
await mkdir(visionOutput, { recursive: true });
await cp(resolve(visionPackage, 'vision_bundle.mjs'), resolve(visionOutput, 'vision_bundle.mjs'));
await cp(resolve(visionPackage, 'wasm'), resolve(visionOutput, 'wasm'), { recursive: true });
for (const license of ['LICENSE', 'NOTICE']) {
  await cp(resolve(visionPackage, license), resolve(visionOutput, license));
}

for (const path of ['index.html', 'sw.js']) {
  const outputPath = resolve(output, path);
  const contents = await readFile(outputPath, 'utf8');
  await writeFile(outputPath, contents.replaceAll('?v=dev', `?v=${buildId}`).replace("const BUILD_ID = 'dev';", `const BUILD_ID = '${buildId}';`));
}
await writeFile(resolve(output, '.nojekyll'), '');
console.log(`Built WakeBattle ${buildId} for GitHub Pages in dist/`);
