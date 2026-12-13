// Atomic JSON persistence. World state is small; write-temp-then-rename keeps the save consistent.
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function loadWorld(file) {
  if (!existsSync(file)) return null;
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch (e) { console.error('Could not read save, starting fresh:', e.message); return null; }
}

export function createSaver(file, getWorld, delayMs = 250) {
  mkdirSync(dirname(file), { recursive: true });
  let timer = null;
  const flush = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    const tmp = file + '.tmp';
    writeFileSync(tmp, JSON.stringify(getWorld()));
    renameSync(tmp, file);
  };
  const schedule = () => { if (!timer) timer = setTimeout(flush, delayMs); };
  return { schedule, flush };
}
