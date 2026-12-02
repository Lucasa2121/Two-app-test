import { copyFile, mkdir } from 'node:fs/promises';
const destination = new URL('../dist/', import.meta.url);
const source = new URL('../', import.meta.url);
await mkdir(destination, { recursive: true });
for (const file of [
  'index.html', 'admin.html', 'employee.html', 'session.js', 'shell.js',
  'reports.js', 'estimator.js', 'payout-review.js', 'manifest.webmanifest', 'elevate-theme.css',
  'icon-192.png', 'icon-512.png', 'cellular-world-logo.png'
]) {
  await copyFile(new URL(file, source), new URL(file, destination));
}
