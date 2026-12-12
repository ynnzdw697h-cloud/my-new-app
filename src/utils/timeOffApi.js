import { doc, runTransaction } from 'firebase/firestore';
import { db } from '../firebase';
import { PUBLIC_DOCS } from '../data/schedule';

// A cook's requests live in one document; the cook adds and cancels, a manager decides.
// Every write reads the current list first, so a cancel and an approval never overwrite each other.
function edit(tenantId, chefId, change) {
  const ref = doc(db, 'tenants', tenantId, 'kitchen', PUBLIC_DOCS.timeOff(chefId));
  return runTransaction(db, async tx => {
    const snap = await tx.get(ref);
    const list = (snap.exists() && snap.data().data?.requests) || [];
    tx.set(ref, { data: { requests: change(list) } });
  });
}

export const addTimeOff = (tenantId, chefId, request) => edit(tenantId, chefId, list => [...list, request]);

export const updateTimeOff = (tenantId, chefId, id, patch) =>
  edit(tenantId, chefId, list => list.map(r => (r.id === id ? { ...r, ...patch } : r)));
