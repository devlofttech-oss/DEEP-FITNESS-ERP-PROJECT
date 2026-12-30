/* global process */
// POST /api/members/sync-to-app
//
// Bridges ERP member changes to the Deep Fitness App Cloud Function
// (`syncErpMember`). The ERP is where gym members are managed; the app's
// admin panel only views them. `action` (default "create"):
//   - create: the member gets a Firebase Auth login + Firestore profile.
//   - update: an ERP edit (profile, plan, expiry, status, password) is
//             applied to the app member. Blank fields are left alone.
//   - delete: the app login and the member's app data are removed.
//
// Auth: "Authorization: Bearer <firebase-id-token>". The caller must be a
// superadmin or an admin of the target `gymId`.
import { getDb, verifyIdToken } from '../_lib/firebaseAdmin.js';

function safeJson(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  let uid;
  try {
    ({ uid } = await verifyIdToken(req.headers.authorization));
  } catch (e) {
    return res.status(401).json({ error: e.message || 'Unauthorized' });
  }

  const body = typeof req.body === 'string' ? safeJson(req.body) : req.body || {};
  const { gymId } = body;
  const action = body.action || 'create';
  if (!['create', 'update', 'delete'].includes(action)) {
    return res.status(400).json({ error: 'Unknown action' });
  }
  if (!gymId) {
    return res.status(400).json({ error: 'gymId is required' });
  }

  const db = getDb();
  let caller;
  try {
    caller = (await db.doc(`users/${uid}`).get()).data();
  } catch {
    return res.status(500).json({ error: 'Could not read your user profile' });
  }
  if (!caller) {
    return res.status(403).json({ error: 'No user profile' });
  }

  const callerGyms = caller.gymIds?.length
    ? caller.gymIds
    : caller.gymId
      ? [caller.gymId]
      : [];
  const isSuper = caller.role === 'superadmin';
  if (!isSuper && !(caller.role === 'admin' && callerGyms.includes(gymId))) {
    return res.status(403).json({ error: 'Only a gym admin can manage app members' });
  }

  const syncUrl = process.env.DEEPFITNESS_SYNC_URL;
  const syncSecret = process.env.ERP_SYNC_SECRET;
  if (!syncUrl || !syncSecret) {
    return res.status(500).json({
      error: 'App sync is not configured (missing DEEPFITNESS_SYNC_URL or ERP_SYNC_SECRET).',
    });
  }

  const actor = { actorId: uid, actorName: caller.name || 'Deep Fitness Admin' };
  const payload =
    action === 'create'
      ? null
      : action === 'delete'
        ? {
            action,
            ...actor,
            appUid: body.appUid || null,
            erpMemberId: body.erpMemberId || null,
            email: body.email || null,
            erpGymId: gymId,
          }
        : {
            action,
            ...actor,
            appUid: body.appUid || null,
            erpMemberId: body.erpMemberId || null,
            previousEmail: body.previousEmail || null,
            erpGymId: gymId,
            name: body.name,
            email: body.email,
            phone: body.phone,
            password: body.password,
            photoUrl: body.photoUrl,
            planLabel: body.planLabel,
            joinDate: body.joinDate,
            expiryDate: body.expiryDate,
            status: body.status,
            gender: body.gender,
            goal: body.goal,
            heightCm: body.heightCm,
            emergencyContact: body.emergencyContact,
          };

  try {
    const upstream = await fetch(syncUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-erp-sync-secret': syncSecret,
      },
      body: JSON.stringify(payload ?? {
        actorId: uid,
        actorName: caller.name || 'Deep Fitness Admin',
        name: body.name,
        email: body.email,
        phone: body.phone,
        password: body.password,
        goal: body.goal,
        heightCm: body.heightCm,
        weight: body.weight,
        preferredUnit: body.preferredUnit || 'kg',
        planLabel: body.planLabel,
        joinDate: body.joinDate,
        expiryDate: body.expiryDate,
        gender: body.gender,
        photoUrl: body.photoUrl,
        emergencyContact: body.emergencyContact,
        erpGymId: gymId,
        erpMemberId: body.erpMemberId || null,
      }),
    });

    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      return res.status(upstream.status).json({
        error:
          data.error ||
          (action === 'create'
            ? 'Could not create member in Deep Fitness App.'
            : `Could not ${action} member in Deep Fitness App.`),
        code: data.code,
      });
    }
    return res.status(200).json(data);
  } catch (err) {
    return res.status(502).json({
      error: err?.message || 'Failed to reach Deep Fitness App sync endpoint.',
    });
  }
}
