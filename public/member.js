const app = $('app');
let years = [], mode = 'login';

function authView() {
  app.replaceChildren();
  const err = h('div', { class: 'err' });
  const phone = h('input', { type: 'tel', autocomplete: 'tel', placeholder: '07xx xxx xxx' });
  const pin = h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'current-password', placeholder: '4 to 8 digits' });
  const name = h('input', { autocomplete: 'name', maxlength: '80', placeholder: 'Full name' });
  const cls = h('select', {}, h('option', { value: '' }, 'Select class year'), years.map((y) => h('option', { value: y }, 'Class of ' + y)));
  const reg = mode === 'register';
  const go = h('button', { onclick: async () => {
    err.textContent = '';
    try {
      await api(reg ? '/api/register' : '/api/login', { method: 'POST',
        body: { full_name: name.value, phone: phone.value, pin: pin.value, class_year: cls.value } });
      start();
    } catch (e) { err.textContent = e.message; }
  } }, reg ? 'Register' : 'Log in');
  const card = h('div', { class: 'card' },
    h('h2', {}, reg ? 'Register as a member' : 'Member login'),
    reg ? [h('label', {}, 'Full name'), name, h('label', {}, 'Class year'), cls] : null,
    h('label', {}, 'Phone number'), phone,
    h('label', {}, reg ? 'Choose a PIN' : 'PIN'), pin,
    h('div', { class: 'row first' }, go,
      h('button', { class: 'ghost', onclick: () => { mode = reg ? 'login' : 'register'; authView(); } },
        reg ? 'I have an account' : 'Create account')),
    err);
  app.append(h('h1', {}, 'Class Leader Nominations'),
    h('p', { class: 'sub' }, 'Nominate and vote for the leader of your class.'), card);
}

function pendingView(me) {
  app.replaceChildren(headerBar(me),
    h('div', { class: 'card' }, h('h2', {}, 'Awaiting approval'),
      h('p', { class: 'note' }, 'Your registration for Class of ' + me.class_year + ' was received. The admin will approve it soon. Check back later.')));
}

function headerBar(me) {
  return h('header', {}, h('div', {}, h('h1', {}, 'Class of ' + me.class_year), h('div', { class: 'sub' }, me.full_name)),
    h('button', { class: 'ghost small', onclick: async () => { await api('/api/logout', { method: 'POST' }); authView(); } }, 'Log out'));
}

async function boardView(me) {
  const [board, mates] = await Promise.all([api('/api/board'), api('/api/classmates')]);
  const err = h('div', { class: 'err' });
  const pick = h('select', {}, h('option', { value: '' }, 'Choose a classmate'),
    mates.filter((m) => !board.nominations.some((n) => n.nominee === m.full_name)).map((m) => h('option', { value: m.id }, m.full_name)));
  const nominate = h('button', { onclick: async () => {
    err.textContent = '';
    try { await api('/api/nominations', { method: 'POST', body: { nominee_id: pick.value } }); boardView(me); }
    catch (e) { err.textContent = e.message; }
  } }, 'Nominate');
  const list = h('div', { class: 'card' }, h('h2', {}, 'Nominees'),
    board.leader ? h('p', { class: 'leader' }, 'Confirmed leader: ' + board.leader) : null,
    board.nominations.length ? null : h('p', { class: 'note' }, 'No nominations yet.'),
    board.nominations.map((n, i) => {
      const mine = board.my_vote === n.id;
      return h('div', { class: 'row' + (i ? '' : ' first') },
        h('div', {}, h('div', { class: 'nm' }, n.nominee, i === 0 && n.votes > 0 && !board.leader ? h('span', { class: 'badge' }, 'Leading') : null),
          h('div', { class: 'meta' }, n.votes + (n.votes === 1 ? ' vote' : ' votes') + ' · nominated by ' + n.nominated_by)),
        h('button', { class: 'small' + (mine ? '' : ' ghost'), onclick: async () => {
          await api('/api/votes', mine ? { method: 'DELETE' } : { method: 'POST', body: { nomination_id: n.id } }); boardView(me);
        } }, mine ? 'Backed ✓' : 'Back'));
    }));
  app.replaceChildren(headerBar(me),
    h('div', { class: 'card' }, h('h2', {}, 'Nominate a classmate'), pick,
      h('div', { class: 'row first' }, nominate), err,
      h('p', { class: 'note' }, 'You can back one nominee. Tap again to withdraw.')),
    list);
}

async function start() {
  try { years = await api('/api/years'); } catch (e) {}
  try {
    const me = await api('/api/me');
    if (me.status !== 'active') return pendingView(me);
    await boardView(me);
  } catch (e) { authView(); }
}
start();
