import 'dotenv/config';
import type { UserRole } from '../../shared/types';
import { setUserRoleClaimByEmail } from '../src/services/firebaseAdmin';

async function main() {
  const args = process.argv.slice(2).filter((a) => a !== '--');
  const [email, roleArg] = args;

  if (!email || !email.includes('@')) {
    console.error('Usage: npm run grant-reviewer -- <email> <reviewer|admin|citizen>');
    process.exit(1);
  }

  const role: UserRole =
    roleArg === 'admin' || roleArg === 'reviewer' || roleArg === 'citizen'
      ? roleArg
      : 'reviewer';

  // If a running local emulator server is specified or active, grant via its emulator endpoint first
  const emulatorBaseUrl =
    process.env.PARAKH_EMULATOR_URL ||
    (process.env.PARAKH_LOCAL_EMULATOR === 'true'
      ? `http://127.0.0.1:${process.env.PORT || 3000}`
      : '');

  if (emulatorBaseUrl) {
    const res = await fetch(`${emulatorBaseUrl.replace(/\/$/, '')}/api/emulator/auth/grant-role`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, role }),
    });
    if (!res.ok) {
      const txt = await res.text();
      console.error(`Failed to grant role on local emulator (${res.status}): ${txt}`);
      process.exit(1);
    }
    const data = (await res.json()) as { user?: { uid: string; email: string; role: string } };
    console.log(
      `Granted role="${data.user?.role || role}" to ${data.user?.email || email} (uid: ${data.user?.uid || 'unknown'}) on local emulator.`
    );
    return;
  }

  try {
    const result = await setUserRoleClaimByEmail(email, role);
    console.log(
      `Granted Firebase custom claim role="${result.role}" to ${result.email} (uid: ${result.uid}).`
    );
    console.log('Ask the user to sign out and sign back in (or refresh their token) to activate the new role.');
  } catch (err) {
    console.error(
      'Failed to grant role via Firebase Admin SDK:',
      err instanceof Error ? err.message : err
    );
    console.error(
      'Ensure GOOGLE_APPLICATION_CREDENTIALS points to a Firebase service account JSON, FIREBASE_AUTH_EMULATOR_HOST is set, or pass PARAKH_EMULATOR_URL=http://127.0.0.1:3000 when using npm run dev:emulated.'
    );
    process.exit(1);
  }
}

main();
