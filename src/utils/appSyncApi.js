import { auth } from '../firebase/config';

// Calls the ERP-to-App sync endpoint (/api/members/sync-to-app).
// NOTE: Like api/staff/credentials, this runs on the deployed Vercel site
// (or under `vercel dev`). Plain `vite` does not serve /api routes.

export function mapErpGoalToAppGoal(fitnessGoal) {
  switch ((fitnessGoal || '').trim()) {
    case 'Weight Loss':
      return 'lose_weight';
    case 'Muscle Gain':
      return 'build_muscle';
    case 'Stamina':
      return 'get_stronger';
    case 'General Fitness':
    case 'Flexibility':
    case 'Rehabilitation':
    default:
      return 'stay_active';
  }
}

export async function syncErpMemberToApp(payload) {
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in');
  const token = await user.getIdToken();

  let res;
  try {
    res = await fetch('/api/members/sync-to-app', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.error('App sync request failed:', err);
    throw new Error('Could not reach the Deep Fitness App sync server');
  }

  const text = await res.text();
  let data = {};
  try {
    data = JSON.parse(text);
  } catch {
    /* not JSON */
  }

  if (!res.ok) {
    throw new Error(
      res.status === 404
        ? 'App sync service is not deployed on this site'
        : data.error || `App sync failed (HTTP ${res.status})`,
    );
  }
  if (!data.ok) {
    throw new Error(data.error || 'Could not create member in Deep Fitness App');
  }
  return data;
}
