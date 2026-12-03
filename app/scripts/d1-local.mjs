#!/usr/bin/env node
// Apply the experimental D1 schema to the local Miniflare database.
import { spawnSync } from 'node:child_process';

const ARGS = ['wrangler@4', 'd1', 'execute', 'melodify-local', '--local', '--config', 'wrangler.local.jsonc', '--file', 'd1-projects-schema.sql'];
// Windows cannot spawn a .cmd shim (npx) without a shell; cmd.exe keeps the
// command and arguments explicit while shell:false still applies.
const [command, ...prefix] = process.platform === 'win32'
  ? ['cmd.exe', '/d', '/s', '/c', 'npx']
  : ['npx'];

const result = spawnSync(command, [...prefix, ...ARGS], { stdio: 'inherit', shell: false });
if (result.error) {
  console.error(`Could not run wrangler: ${result.error.message}`);
  process.exit(1);
}
if (result.status !== 0) process.exit(result.status ?? 1);

console.log('\nLocal D1 schema applied. Start the Worker with:\n  npx wrangler@4 dev --config wrangler.local.jsonc --port 8787');
