import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';

const stableTag = /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const config = JSON.parse(readFileSync('app/app.json', 'utf8'));
const baseTag = `v${config.expo.version}`;
if (!stableTag.test(baseTag)) throw new Error('expo.version must be a stable version such as 1.0.0');

function tags(...args) {
  return execFileSync('git', ['tag', '--sort=-version:refname', ...args], { encoding: 'utf8' })
    .trim().split('\n').filter((tag) => stableTag.test(tag));
}

function nextPatch(tag) {
  const [major, minor, patch] = tag.split('.');
  return `${major}.${minor}.${BigInt(patch) + 1n}`;
}

// If the previous run pushed a tag but did not create a release, reuse its tag.
const [existing] = tags('--points-at', 'HEAD');
// Checks can finish out of order: a newer release already holds this commit, so a new number would ship older code.
const [newer] = existing ? [] : tags('--contains', 'HEAD');
const [latest] = tags();
const tag = newer ? '' : existing ?? nextPatch(
  [baseTag, latest ?? baseTag].sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0],
);

if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `tag=${tag}\n`);
console.log(tag || `Skipped: already in ${newer}`);
