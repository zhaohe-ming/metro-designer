// Cross-platform production build wrapper: disables public sourcemaps by default
// (works identically on Windows, macOS, Linux, Vercel, and GitHub Actions).
const path = require('path');
const { spawnSync } = require('child_process');

const env = { ...process.env };
if (env.GENERATE_SOURCEMAP === undefined) {
  env.GENERATE_SOURCEMAP = 'false';
}

const scriptPath = path.join(__dirname, '..', 'node_modules', 'react-scripts', 'bin', 'react-scripts.js');
const result = spawnSync(process.execPath, [scriptPath, 'build'], {
  stdio: 'inherit',
  env
});

process.exit(result.status ?? 1);
