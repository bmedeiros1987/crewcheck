import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Keep the CI entry point. Inspect the XML structurally using the standard library.
const regression = fileURLToPath(new URL('./android-play/test_watchface_layout.py', import.meta.url));
execFileSync(process.platform === 'win32' ? 'python' : 'python3', [regression], { stdio: 'inherit' });
