#!/usr/bin/env node
/**
 * Build the Windows installer with NSIS.
 *
 * Tauri's bundled NSIS helper plugin (`nsis_tauri_utils.dll`) is quarantined by
 * some antivirus products. This script uses the same portable NSIS toolchain
 * Tauri downloads, but a small in-repo installer script with no third-party
 * plugins.
 *
 * Usage:
 *   npm run build:desktop   # compile the Tauri exe first
 *   npm run installer       # build the installer from the existing exe
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcTauriDir = join(appDir, 'src-tauri');
const exePath = join(srcTauriDir, 'target', 'release', 'secweather.exe');
const scriptPath = join(srcTauriDir, 'windows', 'secweather.nsi');
const packageJson = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8'));
const version = packageJson.version;
const outputDir = join(srcTauriDir, 'target', 'release', 'bundle', 'nsis');
const outputPath = join(outputDir, `SecWeather_${version}_x64-setup.exe`);

if (process.platform !== 'win32') {
  console.error('The SecWeather installer is Windows-only. Build the app on Windows.');
  process.exit(1);
}

if (!existsSync(exePath)) {
  console.error(`Missing ${exePath}`);
  console.error('Run "npm run build:desktop" first (or "npm run bundle" to do both).');
  process.exit(1);
}

const localAppData = process.env.LOCALAPPDATA ?? '';
const candidates = [
  process.env.NSIS_PATH && (process.env.NSIS_PATH.toLowerCase().endsWith('.exe')
    ? process.env.NSIS_PATH
    : join(process.env.NSIS_PATH, 'makensis.exe')),
  localAppData && join(localAppData, 'tauri', 'NSIS-3.13', 'makensis.exe'),
  localAppData && join(localAppData, 'tauri', 'NSIS', 'makensis.exe'),
  'C:\\Program Files (x86)\\NSIS\\makensis.exe',
  'C:\\Program Files\\NSIS\\makensis.exe',
  'makensis.exe',
].filter(Boolean);

const makensis = candidates.find((candidate) => candidate === 'makensis.exe' || existsSync(candidate));
if (!makensis) {
  console.error('Could not find makensis.exe.');
  console.error('Install NSIS 3.x, set NSIS_PATH to its folder, or reuse the portable toolchain at:');
  console.error(`  ${join(localAppData, 'tauri', 'NSIS-3.13', 'makensis.exe')}`);
  console.error('Tauri downloads that toolchain automatically; it lives under %LOCALAPPDATA%\\tauri.');
  process.exit(1);
}

mkdirSync(outputDir, { recursive: true });

console.log(`Building SecWeather ${version} installer with ${makensis}`);
const result = spawnSync(
  makensis,
  ['/V3', `-DAPP_VERSION=${version}`, `-DOUTFILE=${outputPath}`, scriptPath],
  { cwd: appDir, stdio: 'inherit' },
);

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

console.log(`\nInstaller written to:\n  ${outputPath}`);
