const app = $('app');
let tab = 'overview';

function loginView() {
  app.replaceChildren();
  const err = h('div', { class: 'err' });
  const pw = h('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Admin password' });
  const go = async () => {
    try { await api('/api/admin/login', { method: 'POST', body: { password: pw.value } }); start(); }
    catch (e) { err.textContent = e.message; }
  };
  pw.onkeydown = (e) => { if (e.key === 'Enter') go(); };
  app.append(h('h1', {}, 'Admin'), h('div', { class: 'card' }, h('label', {}, 'Password'), pw,
    h('div', { class: 'row first' }, h('button', { onclick: go }, 'Log in')), err));
}

function shell(content) {
  const t = (id, label) => h('button', { class: tab === id ? '' : 'ghost', onclick: () => { tab = id; start(); } }, label);
  app.replaceChildren(
    h('header', {}, h('h1', {}, 'Admin dashboard'),
      h('button', { class: 'ghost small', onclick: async () => { await api('/api/admin/logout', { method: 'POST' }); loginView(); } }, 'Log out')),
    h('div', { class: 'tabs' }, t('overview', 'Classes'), t('members', 'Members'),
      h('a', { href: '/api/admin/export.csv' }, h('button', { class: 'ghost' }, 'Export leaders'))),
    content);
}

async function overview() {
  const data = await api('/api/admin/summary');
  const cards = data.map((c) => h('div', { class: 'card' },
    h('h2', {}, 'Class of ' + c.year),
    h('div', { class: 'meta' }, c.active + ' active · ' + c.pending + ' pending'),
    c.nominations.length ? null : h('p', { class: 'note' }, 'No nominations.'),
    c.nominations.map((n, i) => {
      const isLeader = c.leader_nomination === n.id;
      return h('div', { class: 'row' + (i ? '' : ' first') },
        h('div', {}, h('div', { class: 'nm' }, n.nominee, isLeader ? h('span', { class: 'badge' }, 'Leader') : null),
          h('div', { class: 'meta' }, n.votes + ' votes · by ' + n.nominated_by)),
        h('div', { class: 'actions' },
          isLeader ? h('button', { class: 'small ghost', onclick: async () => { await api('/api/admin/leader/' + c.year, { method: 'DELETE' }); start(); } }, 'Unconfirm')
                   : h('button', { class: 'small', onclick: async () => { await api('/api/admin/leader', { method: 'POST', body: { nomination_id: n.id } }); start(); } }, 'Confirm'),
          h('button', { class: 'small danger', onclick: async () => { if (confirm('Remove this nomination?')) { await api('/api/admin/nominations/' + n.id, { method: 'DELETE' }); start(); } } }, 'Remove')));
    })));
  shell(h('div', {}, cards));
}

async function members() {
  const list = await api('/api/admin/members');
  const rows = list.map((m, i) => h('div', { class: 'row' + (i ? '' : ' first') },
    h('div', {}, h('div', { class: 'nm' }, m.full_name, m.status === 'pending' ? h('span', { class: 'badge' }, 'Pending') : null),
      h('div', { class: 'meta' }, 'Class of ' + m.class_year + ' · ' + m.phone)),
    h('div', { class: 'actions' },
      m.status === 'pending' ? h('button', { class: 'small', onclick: async () => { await api('/api/admin/members/' + m.id + '/approve', { method: 'POST' }); start(); } }, 'Approve') : null,
      h('button', { class: 'small danger', onclick: async () => { if (confirm('Delete ' + m.full_name + '?')) { await api('/api/admin/members/' + m.id, { method: 'DELETE' }); start(); } } }, 'Delete'))));
  shell(h('div', { class: 'card' }, h('h2', {}, list.length + ' members'), rows.length ? rows : h('p', { class: 'note' }, 'No members yet.')));
}

async function start() {
  try { await api('/api/admin/session'); } catch (e) { return loginView(); }
  try { tab === 'members' ? await members() : await overview(); } catch (e) { loginView(); }
}
start();
