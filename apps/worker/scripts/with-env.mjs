// Runs a command with environment variables set, the same on macOS and Windows (npm runs scripts in cmd.exe
// there, where `NAME=value command` does not work).
//   node scripts/with-env.mjs NAME=value OTHER=value -- command args…
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const split = args.indexOf('--');
if (split < 1 || split === args.length - 1) {
  console.error('usage: node scripts/with-env.mjs NAME=value … -- command args…');
  process.exit(2);
}
const env = { ...process.env };
for (const pair of args.slice(0, split)) {
  const eq = pair.indexOf('=');
  if (eq < 1) {
    console.error(`not NAME=value: ${pair}`);
    process.exit(2);
  }
  env[pair.slice(0, eq)] = pair.slice(eq + 1);
}
const result = spawnSync(args.slice(split + 1).join(' '), { stdio: 'inherit', shell: true, env });
process.exit(result.status ?? 1);
