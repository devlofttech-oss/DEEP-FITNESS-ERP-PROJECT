import toast from 'react-hot-toast';
import { auth } from '../firebase/config';
import { getTenantDocument, updateTenantDocument } from '../firebase/tenantDb';

// Calls the ERP-to-App sync endpoint (/api/members/sync-to-app).
// NOTE: Like api/staff/credentials, this runs on the deployed Vercel site
// (or under `vercel dev`). Plain `vite` does not serve /api routes.
//
// The ERP is where gym members are managed. Every create, edit, renewal,
// freeze and delete here is sent to the Deep Fitness App, whose admin panel
// only views members.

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

class AppSyncError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

async function postSync(payload) {
  const user = auth.currentUser;
  if (!user) throw new AppSyncError('You must be signed in');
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
    throw new AppSyncError('Could not reach the Deep Fitness App sync server');
  }

  const text = await res.text();
  let data = {};
  try {
    data = JSON.parse(text);
  } catch {
    /* not JSON */
  }

  if (!res.ok) {
    // A 404 with a code came from the app ("no such member"); without one,
    // the /api route itself is missing on this site.
    if (res.status === 404 && !data.code) {
      throw new AppSyncError('App sync service is not deployed on this site');
    }
    throw new AppSyncError(data.error || `App sync failed (HTTP ${res.status})`, data.code);
  }
  if (!data.ok) {
    throw new AppSyncError(data.error || 'Deep Fitness App sync failed', data.code);
  }
  return data;
}

/** Creates the member's app login and profile. Throws on failure. */
export function syncErpMemberToApp(payload) {
  return postSync(payload);
}

/**
 * The app-side view of an ERP member document: everything an edit,
 * renewal or freeze can change. Blank values leave the app as it is,
 * except plan, gender and emergency contact, which mirror the ERP exactly.
 */
function appFieldsFromMember(member) {
  return {
    name: (member.name || '').trim(),
    email: (member.email || '').trim(),
    phone: (member.phone || '').trim(),
    photoUrl: member.photoUrl || '',
    planLabel: member.planName || null,
    joinDate: member.joinDate || '',
    expiryDate: member.expiryDate || '',
    status: member.status || '',
    gender: member.gender || null,
    ...(member.fitnessGoal ? { goal: mapErpGoalToAppGoal(member.fitnessGoal) } : {}),
    ...(member.heightCm ? { heightCm: Number(member.heightCm) } : {}),
    emergencyContact: member.emergencyContact || '',
  };
}

/**
 * Sends an ERP member's current details to the app.
 *
 * @param gymId    the ERP gym
 * @param member   the member as saved in the ERP (must include `id`)
 * @param options  `password`: a new app password; `previousEmail`: the
 *                 email before this edit, so the app finds the member when
 *                 the email itself changed; `clearPhoto`: the ERP removed
 *                 the photo (otherwise a missing photo leaves the app's).
 * Throws on failure; `error.code === 'not-found'` means the member has no
 * app account.
 */
export async function updateMemberInApp(gymId, member, { password, previousEmail, clearPhoto } = {}) {
  const data = await postSync({
    action: 'update',
    gymId,
    appUid: member.appUid || null,
    erpMemberId: member.id,
    previousEmail: previousEmail || member.email || null,
    ...appFieldsFromMember(member),
    ...(password ? { password } : {}),
    ...(clearPhoto ? { photoUrl: null } : {}),
  });
  // Found by ERP id or email: remember the link so the next sync is direct.
  if (data.uid && data.uid !== member.appUid) {
    await updateTenantDocument(gymId, 'members', member.id, { appUid: data.uid }).catch(() => {});
  }
  return data;
}

/**
 * Removes the member's app login and app data. Resolves with
 * `{ found: false }` when the member never had an app account.
 */
export function deleteMemberInApp(gymId, member) {
  return postSync({
    action: 'delete',
    gymId,
    appUid: member.appUid || null,
    erpMemberId: member.id,
    email: member.email || null,
  });
}

/**
 * Sends an ERP edit to the app after the ERP save, and tells the user how
 * it went. Never throws: the ERP save already happened. Returns true when
 * the app was updated.
 *
 * Pass the saved member (`{ id, ...fields }`), or just `{ id }` to read it
 * fresh from the ERP first.
 */
export async function syncMemberUpdateToApp(gymId, member, options = {}) {
  try {
    const current =
      Object.keys(member).length > 1
        ? member
        : await getTenantDocument(gymId, 'members', member.id);
    if (!current) return false;
    await updateMemberInApp(gymId, { ...current, id: member.id }, options);
    if (options.announce) toast.success('Deep Fitness App updated');
    return true;
  } catch (err) {
    if (err?.code === 'not-found') {
      toast('Saved in ERP. This member has no Deep Fitness App account.', { icon: 'ℹ️' });
    } else {
      toast.error(
        `Saved in ERP, but the Deep Fitness App was not updated: ${err?.message || 'unknown error'}. ` +
          'Use "Re-sync to app" on the member profile.',
        { duration: 8000 },
      );
    }
    return false;
  }
}
