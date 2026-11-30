import { auth } from '../firebase';

// Calls /api/schedule-notes (manager only). Resolves to { rules, unclear }; throws when the notes were not read.
export async function readNotes(notes) {
  const user = auth.currentUser;
  if (!user) throw new Error('UNAUTHORIZED');
  const res = await fetch('/api/schedule-notes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
    body: JSON.stringify({ notes }),
  });
  if (!res.ok) throw new Error('READ_FAILED');
  const data = await res.json();
  if (!Array.isArray(data.rules) || !Array.isArray(data.unclear)) throw new Error('READ_FAILED');
  return data;
}
