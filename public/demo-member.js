const app = $('app');
const KEY = 'nexbridge_nomination_demo';
const EMPTY = { current: null, members: [], nominations: [], leader: null };
const load = () => JSON.parse(localStorage.getItem(KEY) || JSON.stringify(EMPTY));
const save = (data) => localStorage.setItem(KEY, JSON.stringify(data));

function showLogin() {
  const data = load();
  const error = h('div', { class: 'err' });
  let registering = false;
  const name = h('input', { autocomplete: 'name', maxlength: '80', placeholder: 'Full name' });
  const phone = h('input', { type: 'tel', autocomplete: 'tel', placeholder: 'Phone number' });
  const pin = h('input', { type: 'password', inputmode: 'numeric', placeholder: '4 to 8 digits' });
  const year = h('select', {},
    h('option', { value: '' }, 'Select class year'),
    Array.from({ length: 19 }, (_, i) => 2008 + i).map((value) =>
      h('option', { value }, 'Class of ' + value)));

  const render = () => {
    const form = h('div', { class: 'card' },
      h('h2', {}, registering ? 'Register as a member' : 'Member login'),
      registering ? [h('label', {}, 'Full name'), name, h('label', {}, 'Class year'), year] : null,
      h('label', {}, 'Phone number'), phone,
      h('label', {}, registering ? 'Choose a PIN' : 'PIN'), pin,
      h('div', { class: 'row first' },
        h('button', { onclick: submit }, registering ? 'Register' : 'Log in'),
        h('button', {
          class: 'ghost',
          onclick: () => { registering = !registering; error.textContent = ''; render(); },
        }, registering ? 'I have an account' : 'Create account')),
      error);
    app.replaceChildren(
      h('h1', {}, 'Class Leader Nominations'),
      h('p', { class: 'sub' }, 'Nominate and vote for the leader of your class.'),
      form,
      h('p', { class: 'note' }, 'Demo only: accounts and votes are stored in this browser, not shared online.'));
  };

  const submit = () => {
    error.textContent = '';
    const cleanedPhone = phone.value.trim();
    if (registering) {
      if (!name.value.trim() || !year.value || !cleanedPhone || pin.value.length < 4 || pin.value.length > 8) {
        error.textContent = 'Enter your name, class year, phone number, and a 4 to 8 digit PIN.';
        return;
      }
      if (data.members.some((member) => member.phone === cleanedPhone)) {
        error.textContent = 'An account with that phone number already exists in this browser.';
        return;
      }
      const member = {
        id: Date.now(),
        name: name.value.trim(),
        phone: cleanedPhone,
        pin: pin.value,
        year: Number(year.value),
      };
      data.members.push(member);
      data.current = member.id;
      save(data);
      showBoard();
      return;
    }

    const member = data.members.find((item) => item.phone === cleanedPhone && item.pin === pin.value);
    if (!member) {
      error.textContent = 'Account not found in this browser. Create an account first.';
      return;
    }
    data.current = member.id;
    save(data);
    showBoard();
  };

  render();
}

function showBoard() {
  const data = load();
  const member = data.members.find((item) => item.id === data.current);
  if (!member) {
    showLogin();
    return;
  }

  const available = data.members.filter((item) =>
    item.year === member.year &&
    item.id !== member.id &&
    !data.nominations.some((nomination) => nomination.memberId === item.id && nomination.year === member.year));
  const nominee = h('select', {},
    h('option', { value: '' }, 'Choose a classmate'),
    available.map((item) => h('option', { value: item.id }, item.name)));
  const nominateError = h('div', { class: 'err' });

  const nominationCard = h('div', { class: 'card' },
    h('h2', {}, 'Nominate a classmate'),
    h('p', { class: 'note' }, 'This demo stores data in this browser only.'),
    nominee,
    h('div', { class: 'row first' },
      h('button', { onclick: () => {
        nominateError.textContent = '';
        const nomineeId = Number(nominee.value);
        if (!nomineeId) {
          nominateError.textContent = 'Choose a classmate to nominate.';
          return;
        }
        data.nominations.push({
          id: Date.now(),
          memberId: nomineeId,
          year: member.year,
          nominatedBy: member.name,
          votes: [],
        });
        save(data);
        showBoard();
      } }, 'Nominate')),
    nominateError);

  const nominations = data.nominations
    .filter((item) => item.year === member.year)
    .map((item) => ({
      item,
      member: data.members.find((person) => person.id === item.memberId),
    }))
    .sort((a, b) => b.item.votes.length - a.item.votes.length);

  const list = h('div', { class: 'card' },
    h('h2', {}, 'Nominees'),
    data.leader && data.leader.year === member.year
      ? h('p', { class: 'leader' }, 'Confirmed leader: ' +
        (data.members.find((person) => person.id === data.leader.memberId)?.name || ''))
      : null,
    nominations.length ? nominations.map(({ item, member: nomineeMember }, index) =>
      h('div', { class: 'row' + (index ? '' : ' first') },
        h('div', {},
          h('div', { class: 'nm' },
            nomineeMember?.name || 'Member',
            index === 0 && item.votes.length && !data.leader
              ? h('span', { class: 'badge' }, 'Leading')
              : null),
          h('div', { class: 'meta' },
            item.votes.length + (item.votes.length === 1 ? ' vote' : ' votes') +
            ' · nominated by ' + item.nominatedBy)),
        h('button', {
          class: 'small' + (item.votes.includes(member.id) ? '' : ' ghost'),
          onclick: () => {
            const alreadyVoted = item.votes.includes(member.id);
            data.nominations
              .filter((entry) => entry.year === member.year)
              .forEach((entry) => {
                entry.votes = entry.votes.filter((id) => id !== member.id);
              });
            if (!alreadyVoted) item.votes.push(member.id);
            save(data);
            showBoard();
          },
        }, item.votes.includes(member.id) ? 'Backed ✓' : 'Back')))
      : h('p', { class: 'note' }, 'No nominations yet.'));

  app.replaceChildren(
    h('header', {},
      h('div', {},
        h('h1', {}, 'Class of ' + member.year),
        h('div', { class: 'sub' }, member.name)),
      h('button', { class: 'ghost small', onclick: () => {
        data.current = null;
        save(data);
        showLogin();
      } }, 'Log out')),
    nominationCard,
    list);
}

showBoard();
