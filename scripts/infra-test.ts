import { spawn } from 'node:child_process';
// This targets only the isolated infrastructure created by compose.dev.yaml.
const child = spawn(process.execPath, ['--import', 'tsx', '--test', 'tests/infrastructure.test.ts'], {
  stdio:'inherit', env:{ ...process.env, RUN_INFRA_TESTS:'true', DATABASE_URL:'postgresql://feedhub:feedhub-local-dev@127.0.0.1:55432/feedhub', REDIS_URL:'redis://127.0.0.1:56379/1' },
});
child.on('exit', code => process.exit(code ?? 1));
