// public/sw.js reads both message formats and keeps the target screen
const fs = require('fs');
const path = require('path');

function load() {
  const handlers = {};
  const shown = [];
  const self = {
    addEventListener: (name, fn) => { handlers[name] = fn; },
    registration: { showNotification: async (title, options) => shown.push({ title, ...options }) },
  };
  // eslint-disable-next-line no-new-func
  new Function('self', fs.readFileSync(path.join(__dirname, '../../public/sw.js'), 'utf8'))(self);
  const push = payload => handlers.push({ data: { json: () => payload }, waitUntil: () => {} });
  return { push, shown };
}

test('declarative and plain messages show the same notification', () => {
  const { push, shown } = load();
  push({ web_push: 8030, notification: { title: 't', body: 'b', navigate: 'https://x.example/?view=announcements' } });
  push({ title: 't', body: 'b', view: 'announcements' });
  expect(shown).toHaveLength(2);
  shown.forEach(n => {
    expect(n.title).toBe('t');
    expect(n.body).toBe('b');
    expect(n.data.view).toBe('announcements');
  });
});
