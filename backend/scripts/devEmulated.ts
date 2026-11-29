import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';

function hasJava(): boolean {
  const res = spawnSync('java', ['-version'], { stdio: 'ignore' });
  return res.status === 0;
}

function hasFirebaseCli(): boolean {
  const res = spawnSync('firebase', ['--version'], { stdio: 'ignore' });
  return res.status === 0;
}

function main() {
  const port = process.env.PORT || '3000';
  const useOfficialFirebaseEmulators =
    process.env.FORCE_LOCAL_EMULATOR !== 'true' && hasJava() && hasFirebaseCli();

  const children: ReturnType<typeof spawn>[] = [];

  const shutdown = () => {
    for (const child of children) {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  if (useOfficialFirebaseEmulators) {
    console.log('Starting Firebase Emulator Suite (Auth 9099, Firestore 8080, Storage 9199, UI 4000)...');
    const emu = spawn(
      'firebase',
      [
        'emulators:start',
        '--config',
        path.resolve(process.cwd(), 'firebase/firebase.json'),
        '--only',
        'auth,firestore,storage',
      ],
      { stdio: 'inherit' }
    );
    children.push(emu);

    const server = spawn('npx', ['tsx', 'backend/server.ts'], {
      stdio: 'inherit',
      env: {
        ...process.env,
        PORT: port,
        NO_OPEN: process.env.NO_OPEN ?? 'true',
        VITE_USE_EMULATORS: 'true',
        FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
        FIREBASE_STORAGE_EMULATOR_HOST: '127.0.0.1:9199',
      },
    });
    children.push(server);
    server.on('exit', (code) => {
      shutdown();
      process.exit(code ?? 0);
    });
    return;
  }

  console.log(
    'Java runtime not detected for Firebase CLI Firestore/Storage emulators — starting Parakh with built-in local Auth/Firestore/Storage emulator mode.'
  );
  const server = spawn('npx', ['tsx', 'backend/server.ts'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      PORT: port,
      NO_OPEN: process.env.NO_OPEN ?? 'true',
      PARAKH_LOCAL_EMULATOR: 'true',
      VITE_LOCAL_EMULATOR: 'true',
    },
  });
  children.push(server);
  server.on('exit', (code) => {
    process.exit(code ?? 0);
  });
}

main();
