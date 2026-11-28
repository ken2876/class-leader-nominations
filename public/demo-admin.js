const app = $('app');
const KEY = 'nexbridge_nomination_demo';
const load = () => JSON.parse(localStorage.getItem(KEY) ||
  '{"current":null,"members":[],"nominations":[],"leader":null}');
const save = (data) => localStorage.setItem(KEY, JSON.stringify(data));
let loggedIn = false;

function showLogin() {
  const password = h('input', {
    type: 'password',
    autocomplete: 'current-password',
    placeholder: 'Demo password',
  });
  const error = h('div', { class: 'err' });
  const login = () => {
    if (password.value !== 'demo1234') {
      error.textContent = 'Incorrect demo password.';
      return;
    }
    loggedIn = true;
    showDashboard();
  };
  password.onkeydown = (event) => {
    if (event.key === 'Enter') login();
  };
  app.replaceChildren(
    h('h1', {}, 'Admin'),
    h('div', { class: 'card' },
      h('label', {}, 'Password'),
      password,
      h('div', { class: 'row first' }, h('button', { onclick: login }, 'Log in')),
      error,
      h('p', { class: 'note' }, 'Demo password: demo1234. Demo data is only visible in this browser.')));
}

function showDashboard() {
  if (!loggedIn) {
    showLogin();
    return;
  }

  const data = load();
  const members = h('div', { class: 'card' },
    h('h2', {}, data.members.length + ' members'),
    data.members.length
      ? data.members.map((member, index) =>
        h('div', { class: 'row' + (index ? '' : ' first') },
          h('div', {},
            h('div', { class: 'nm' }, member.name),
            h('div', { class: 'meta' }, 'Class of ' + member.year + ' · ' + member.phone)),
          h('button', { class: 'small danger', onclick: () => {
            if (!confirm('Delete ' + member.name + '?')) return;
            data.members = data.members.filter((item) => item.id !== member.id);
            data.nominations = data.nominations.filter((item) => item.memberId !== member.id);
            if (data.leader?.memberId === member.id) data.leader = null;
            save(data);
            showDashboard();
          } }, 'Delete')))
      : h('p', { class: 'note' }, 'No member accounts in this browser yet.'));

  const nominations = h('div', { class: 'card' },
    h('h2', {}, 'Nominations'),
    data.nominations.length
      ? data.nominations.map((nomination, index) => {
        const nominee = data.members.find((member) => member.id === nomination.memberId);
        const isLeader = data.leader?.year === nomination.year &&
          data.leader?.memberId === nomination.memberId;
        return h('div', { class: 'row' + (index ? '' : ' first') },
          h('div', {},
            h('div', { class: 'nm' }, nominee?.name || 'Member',
              isLeader ? h('span', { class: 'badge' }, 'Leader') : null),
            h('div', { class: 'meta' },
              nomination.votes.length + ' votes · Class of ' + nomination.year +
              ' · nominated by ' + nomination.nominatedBy)),
          h('div', { class: 'actions' },
            h('button', { class: 'small', onclick: () => {
              data.leader = { year: nomination.year, memberId: nomination.memberId };
              save(data);
              showDashboard();
            } }, isLeader ? 'Confirmed' : 'Confirm leader'),
            h('button', { class: 'small danger', onclick: () => {
              if (!confirm('Remove this nomination?')) return;
              data.nominations = data.nominations.filter((item) => item.id !== nomination.id);
              if (isLeader) data.leader = null;
              save(data);
              showDashboard();
            } }, 'Remove')));
      })
      : h('p', { class: 'note' }, 'No nominations yet.'));

  app.replaceChildren(
    h('header', {},
      h('h1', {}, 'Admin dashboard'),
      h('button', { class: 'ghost small', onclick: () => {
        loggedIn = false;
        showLogin();
      } }, 'Log out')),
    h('p', { class: 'note' }, 'GitHub demo: admin data is limited to this browser.'),
    members,
    nominations);
}

showLogin();
