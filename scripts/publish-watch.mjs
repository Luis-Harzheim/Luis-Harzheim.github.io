import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const publishPaths = [
  '.github', '.gitignore', 'README.md', 'index.html', 'manifest.webmanifest',
  'icon.svg', 'styles.css', 'sw.js', 'server.mjs', 'package.json', 'package-lock.json',
  'docs', 'public', 'scripts', 'src', 'tests',
];
const ignoredDirectories = new Set(['.git', 'node_modules', 'dist']);
const debounceMs = 12_000;
const pollMs = 3_000;
const retryMs = 30_000;
let previousSnapshot = '';
let changedAt = 0;
let lastAttemptAt = 0;
let pendingPublish = false;
let publishing = false;

function git(args, { allowFailure = false } = {}) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    if (allowFailure) return '';
    const detail = error.stderr?.toString().trim() || error.message;
    throw new Error(detail);
  }
}

async function collectFiles(path, files = []) {
  let info;
  try { info = await stat(path); } catch { return files; }
  if (info.isFile()) { files.push(path); return files; }
  if (!info.isDirectory()) return files;
  for (const entry of (await readdir(path, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isDirectory() && ignoredDirectories.has(entry.name)) continue;
    const child = join(path, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) await collectFiles(child, files);
    else if (entry.isFile()) files.push(child);
  }
  return files;
}

async function snapshot() {
  const files = [];
  for (const path of publishPaths) await collectFiles(resolve(root, path), files);
  files.sort((a, b) => a.localeCompare(b));
  const digest = createHash('sha256');
  for (const path of files) {
    digest.update(relative(root, path).replaceAll(sep, '/'));
    digest.update('\0');
    digest.update(await readFile(path));
  }
  return digest.digest('hex');
}

function hasPendingGitChanges() {
  return Boolean(git(['status', '--porcelain', '--untracked-files=all', '--', ...publishPaths], { allowFailure: true }).trim());
}

function ensureCommitIdentity() {
  if (!git(['config', 'user.name'], { allowFailure: true }).trim()) git(['config', 'user.name', 'WakeBattle Auto Publish']);
  if (!git(['config', 'user.email'], { allowFailure: true }).trim()) git(['config', 'user.email', 'wakebattle-publisher@users.noreply.github.com']);
}

function hasStagedChanges() {
  try {
    execFileSync('git', ['diff', '--cached', '--quiet'], { cwd: root, stdio: 'ignore' });
    return false;
  } catch (error) {
    if (error.status === 1) return true;
    throw new Error(error.stderr?.toString().trim() || error.message);
  }
}

async function publish() {
  const branch = git(['branch', '--show-current']).trim();
  if (branch !== 'main') throw new Error(`Automatic publish is paused because the current branch is “${branch || 'detached'}”, not main.`);
  if (hasPendingGitChanges()) {
    git(['add', '-A', '--', ...publishPaths]);
    if (hasStagedChanges()) {
      ensureCommitIdentity();
      git(['commit', '-m', `Update WakeBattle (${new Date().toISOString().slice(0, 16).replace('T', ' ')})`]);
    }
  }
  git(['push', 'origin', 'main']);
  console.log(`[WakeBattle] Published to GitHub at ${new Date().toLocaleTimeString()}.`);
}

console.log(`[WakeBattle] Watching ${root}. Stable edits publish to main after ${debounceMs / 1000} seconds.`);
previousSnapshot = await snapshot();
if (hasPendingGitChanges()) {
  pendingPublish = true;
  changedAt = Date.now();
  console.log('[WakeBattle] Unpublished project changes found; they will be sent after the edit window.');
}

setInterval(async () => {
  if (publishing) return;
  try {
    const nextSnapshot = await snapshot();
    if (nextSnapshot !== previousSnapshot) {
      previousSnapshot = nextSnapshot;
      changedAt = Date.now();
      pendingPublish = true;
      console.log('[WakeBattle] Change detected; waiting for edits to settle.');
    }
    if (!pendingPublish || Date.now() - changedAt < debounceMs || Date.now() - lastAttemptAt < retryMs) return;
    publishing = true;
    lastAttemptAt = Date.now();
    try {
      await publish();
      pendingPublish = false;
      changedAt = 0;
    } catch (error) {
      console.error(`[WakeBattle] Publish paused: ${error.message}`);
      changedAt = Date.now();
    } finally { publishing = false; }
  } catch (error) {
    console.error(`[WakeBattle] Could not scan project files: ${error.message}`);
  }
}, pollMs);
