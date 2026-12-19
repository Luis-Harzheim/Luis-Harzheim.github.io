import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { fileURLToPath } from 'node:url';

const modelPath = fileURLToPath(new URL('../public/models/pose_landmarker_lite.task', import.meta.url));
const expected = '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a';
const hash = createHash('sha256');

for await (const chunk of createReadStream(modelPath)) hash.update(chunk);
const actual = hash.digest('hex');
if (actual !== expected) {
  console.error(`Pose model checksum mismatch. Expected ${expected}, got ${actual}.`);
  process.exitCode = 1;
} else {
  console.log(`Pose model verified: SHA-256 ${actual}`);
}
