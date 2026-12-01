// Cross-platform runner for Node built-in test suites under server/ and desktop/
// (avoids shell glob expansion differences between Windows PowerShell and POSIX shells).
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const testDirs = ['server', 'desktop'];
const files = [];

for (const dir of testDirs) {
  const fullDir = path.join(root, dir);
  if (!fs.existsSync(fullDir)) continue;
  for (const name of fs.readdirSync(fullDir).sort()) {
    if (name.endsWith('.test.cjs')) {
      files.push(path.join(fullDir, name));
    }
  }
}

if (files.length === 0) {
  console.error('No *.test.cjs files found under server/ or desktop/');
  process.exit(1);
}

const result = spawnSync(process.execPath, ['--test', ...files], {
  stdio: 'inherit',
  cwd: root
});

process.exit(result.status ?? 1);
