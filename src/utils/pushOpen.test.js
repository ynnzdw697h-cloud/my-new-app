// A tapped notification opens the app on the announcements screen
import { render, screen } from '@testing-library/react';
import App from '../App';

let mockFirebaseUser = { uid: 'villa-acadia:ofek' };
jest.mock('../firebase', () => ({ db: {}, auth: { currentUser: null } }));
jest.mock('firebase/auth', () => ({
  signInWithCustomToken: async () => {},
  signOut: async () => {},
  onAuthStateChanged: (_, cb) => { Promise.resolve().then(() => cb(mockFirebaseUser)); return () => {}; },
}));
jest.mock('firebase/firestore', () => ({
  doc: () => ({}), collection: () => ({}), query: () => ({}), where: () => ({}), orderBy: () => ({}),
  onSnapshot: () => () => {}, setDoc: async () => {}, getDoc: async () => ({ exists: () => false }),
}));
jest.mock('../components/SupplierOrder', () => () => null); // its PDF library does not load in tests

beforeAll(() => {
  window.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
  window.scrollTo = () => {};
});

test('?view=announcements opens that screen and cleans the address', async () => {
  localStorage.setItem('villa_akadia_session', JSON.stringify({ user: 'אופק', station: 'cold', role: 'chef' }));
  window.history.replaceState(null, '', '/?view=announcements');
  render(<App />);
  expect(await screen.findByRole('textbox', { name: 'הודעה לצוות' })).toBeTruthy();
  expect(window.location.search).toBe('');
});

test('a saved session without a Firebase sign-in goes back to the PIN screen', async () => {
  mockFirebaseUser = null;
  localStorage.setItem('villa_akadia_session', JSON.stringify({ user: 'אופק', station: 'cold', role: 'chef' }));
  window.history.replaceState(null, '', '/');
  render(<App />);
  expect(await screen.findByText('הכנס קוד אישי')).toBeTruthy();
  expect(localStorage.getItem('villa_akadia_session')).toBeNull();
});
