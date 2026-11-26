const { spawnSync } = require('node:child_process');
const python = process.platform === 'win32' ? 'python' : 'python3';
for (const [program, args] of [
  [process.execPath, ['--test', 'tests/calculator.test.cjs', 'tests/console.test.cjs']],
  [python, ['-B', '-m', 'unittest', 'discover', '-s', 'tests']],
]) {
  const result = spawnSync(program, args, { stdio: 'inherit' });
  if (result.error) console.error(result.error.message);
  if (result.status !== 0) process.exit(result.status ?? 1);
}
