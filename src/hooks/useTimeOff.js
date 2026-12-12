import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { useTenantId } from '../context/TenantContext';
import { SCHEDULE_CHEFS, PUBLIC_DOCS } from '../data/schedule';

/**
 * Every cook's time-off requests, live (for the manager).
 * Returns { timeOff: { chefId: [request] }, loaded }.
 */
export function useTimeOff() {
  const tenantId = useTenantId();
  const [state, setState] = useState({ timeOff: {}, loaded: false });

  useEffect(() => {
    if (!tenantId) return undefined;
    const got = {};
    const seen = new Set();
    const update = () => setState({ timeOff: { ...got }, loaded: seen.size === SCHEDULE_CHEFS.length });
    const unsubs = SCHEDULE_CHEFS.map(chef => onSnapshot(
      doc(db, 'tenants', tenantId, 'kitchen', PUBLIC_DOCS.timeOff(chef.id)),
      snap => {
        const list = snap.exists() ? snap.data().data?.requests : null;
        if (list?.length) got[chef.id] = list; else delete got[chef.id];
        seen.add(chef.id);
        update();
      },
      err => {
        console.error('[Firestore] time off', chef.id, err.code);
        seen.add(chef.id);
        update();
      },
    ));
    return () => unsubs.forEach(u => u());
  }, [tenantId]);

  return state;
}
