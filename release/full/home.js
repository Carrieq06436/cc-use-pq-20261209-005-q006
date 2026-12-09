const selection = JSON.parse(document.querySelector('#initial').textContent);
const summary = document.querySelector('#summary');
const detail = document.querySelector('#detail');
const feedback = document.querySelector('#feedback');
const list = {
  submit: () => Promise.resolve().then(function () { return submit; }),
  inspect: () => Promise.resolve().then(function () { return inspect; }),
  report: () => Promise.resolve().then(function () { return report; }),
  office: () => Promise.resolve().then(function () { return officeView; }),
  award: () => Promise.resolve().then(function () { return awardView; }),
};
const states$1 = { pending: '待核验', accepted: '已认定', rejected: '未认定', withdrawn: '已撤回' };
let controller;
let changed = false;

async function call(path, signal, data) {
  const response = await fetch(path, data === undefined ? { signal } : {
    signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(Error(result.message), { code: result.code, details: result.details });
  return result;
}

async function reload(read, active) {
  const data = await read('/api/students/' + selection.student);
  if (!active()) return;
  const body = document.querySelector('#records');
  document.querySelector('#total').textContent = data.summary.minutes;
  body.replaceChildren();
  for (const row of data.claims) {
    const line = body.insertRow();
    const control = document.createElement('button');
    control.type = 'button';
    control.dataset.claim = row.id;
    control.textContent = row.id;
    line.insertCell().append(control);
    for (const value of [row.event.title, row.event.day, states$1[row.status], row.minutes + ' 分钟',
      row.needsReview ? '证明有新版' : 'v' + row.proofRev]) line.insertCell().textContent = value;
  }
  if (!data.claims.length) {
    const line = body.insertRow().insertCell();
    line.colSpan = 6;
    line.textContent = '这个档案还没有申请';
  }
  changed = false;
}

async function enter(view, input) {
  controller?.abort();
  controller = new AbortController();
  const { signal } = controller;
  const active = () => !signal.aborted;
  const request = (path, payload) => call(path, signal, payload);
  const outbound = view !== 'home';
  summary.hidden = outbound;
  detail.hidden = !outbound;
  detail.dataset.view = 'loading';
  detail.replaceChildren();
  feedback.textContent = changed || outbound ? '正在读取' : '';
  try {
    if (outbound) {
      const extension = await list[view]();
      if (!active()) return;
      await extension.render({ ...selection, detail, active, request, open, input,
        write(path, payload, requestId) {
          changed = true;
          return request(path, { ...payload, request: requestId });
        },
      });
    } else if (changed) {
      await reload(request, active);
    }
    if (!active()) return;
    detail.dataset.view = view;
    feedback.textContent = '';
    performance.mark('hours:' + view + ':ready');
  } catch (error) {
    if (!active()) return;
    feedback.textContent = error.message;
    detail.dataset.view = 'error';
  }
}

function open(view, input) {
  const hash = view === 'home' ? '#home' : '#' + view + (input ? '/' + input : '');
  if (location.hash !== hash) history.pushState(null, '', hash);
  return enter(view, input);
}

function follow() {
  const claim = location.hash.match(/^#inspect\/(H[1-9]\d*)$/);
  if (claim) return enter('inspect', claim[1]);
  const award = location.hash.match(/^#award(?:\/(A[1-9]\d*))?$/);
  if (award) return enter('award', award[1]);
  if (location.hash === '#report' || location.hash === '#office') return enter(location.hash.slice(1));
  if (location.hash === '#submit/apply' || location.hash === '#submit/upload') {
    return enter('submit', location.hash.split('/')[1]);
  }
  return enter('home');
}

summary.addEventListener('click', event => {
  const key = event.target.closest('[data-claim]')?.dataset.claim;
  if (key) return open('inspect', key);
  const button = event.target.closest('button')?.id;
  if (button === 'report' || button === 'office' || button === 'award') return open(button);
  if (button === 'apply' || button === 'upload') return open('submit', button);
});
window.addEventListener('popstate', follow);
window.addEventListener('pageshow', event => {
  if (event.persisted) {
    changed = true;
    follow();
  }
});
follow();

function element(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === false || value == null) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter(item => item != null));
  return node;
}

const button = (title, handler, className) =>
  element('button', { type: 'button', onclick: handler, class: className }, title);
const field = (title, input) => element('label', { class: 'field' }, element('span', {}, title), input);
const status = (message, role = 'status') => element('p', { class: 'status', role }, message);
const bar = (...items) => element('div', { class: 'buttons' }, items);
const time = point => String(Math.floor(point / 60)).padStart(2, '0') + ':' + String(point % 60).padStart(2, '0');
const span = range => time(range.start) + '–' + time(range.end);
const minutes = count => count + ' 分钟';

function select(name, rows) {
  return element('select', { 'aria-label': name },
    rows.map(item => element('option', { value: item.id }, item.title)));
}

function title(name, explanation) {
  return element('header', { class: 'intro' },
    element('h1', {}, name), explanation ? element('p', {}, explanation) : null);
}

function table(columns, rows) {
  return element('div', { class: 'tablebox' },
    element('table', {},
      element('thead', {}, element('tr', {}, columns.map(value => element('th', { scope: 'col' }, value)))),
      element('tbody', {}, rows.map(row => element('tr', {}, row.map(value => element('td', {}, value)))))));
}

function operation(context, caption, output, dispatch) {
  let key = crypto.randomUUID();
  const control = button(caption, async () => {
    control.disabled = true;
    try {
      await dispatch(key);
    } catch (error) {
      if (context.active() && error.name !== 'AbortError') {
        output.replaceChildren(status(error.message, 'alert'));
      }
    } finally {
      control.disabled = false;
    }
  }, 'primary');
  return { control, reset: () => { key = crypto.randomUUID(); } };
}

function intervals(rows) {
  return rows.length
    ? element('ul', { class: 'ranges' }, rows.map(row => element('li', {}, span(row))))
    : status('没有认定区段');
}

async function render$4(context) {
  const upload = context.input === 'upload';
  const event = select('服务活动', context.catalog.shifts);
  const start = element('input', { type: 'number', min: 0, max: 1440, step: 1 });
  const end = element('input', { type: 'number', min: 0, max: 1440, step: 1 });
  const rev = element('input', { type: 'number', min: 1, step: 1, value: 1 });
  const note = element('textarea', { rows: 4, maxlength: 240 });
  const details = element('p', { class: 'caption' });
  const output = element('div', {});
  const history = element('div', {});
  let generation = 0;

  async function readProof() {
    const revision = ++generation;
    const params = new URLSearchParams({ student: context.student, event: event.value });
    try {
      const existing = await context.request('/api/evidence?' + params);
      if (!context.active() || revision !== generation) return;
      history.replaceChildren(existing.length
        ? table(['已有证明', '覆盖时间', '说明'], existing.map(row => ['v' + row.rev, span(row), row.note]))
        : status('尚无出勤证明'));
      if (upload) rev.value = (existing[0]?.rev ?? 0) + 1;
    } catch (error) {
      if (context.active() && revision === generation) history.replaceChildren(status(error.message, 'alert'));
    }
  }

  function chosenEvent() {
    return context.catalog.shifts.find(item => item.id === event.value);
  }

  function resetSpan() {
    const active = chosenEvent();
    details.textContent = active.day + ' · ' + span(active);
    start.value = active.start;
    end.value = active.end;
    action.reset();
    readProof();
  }

  const action = operation(context, upload ? '录入该版证明' : '提交工时申请', output, async key => {
    if (!start.value || !end.value || (upload && !rev.value)) throw Error('请填写时间区间与版本');
    const request = { event: event.value, start: Number(start.value), end: Number(end.value), note: note.value };
    if (upload) {
      const activity = chosenEvent();
      const actor = context.catalog.offices.find(item => item.id === activity.office).officer;
      const reply = await context.write('/api/evidence', {
        ...request, actor, student: context.student, rev: Number(rev.value),
      }, key);
      if (!context.active()) return;
      const labels = { accepted: '证明已收录', older: '已保留较新的证明', duplicate: '证明完全重复' };
      output.replaceChildren(status(labels[reply.result] + ' · v' + reply.proof.rev));
      await readProof();
      action.reset();
    } else {
      const reply = await context.write('/api/students/' + context.student + '/apply', request, key);
      if (context.active()) await context.open('inspect', reply.claim.id);
    }
  });

  event.addEventListener('change', resetSpan);
  for (const input of [start, end, rev, note]) input.addEventListener('input', action.reset);

  context.detail.replaceChildren(
    title(upload ? '收录出勤证明' : '登记工时', '使用当日 0 时起的分钟数填写活动范围。'),
    button('返回档案', () => context.open('home')),
    element('section', { class: 'paper' },
      bar(field('服务活动', event), upload ? field('证明版次', rev) : null), details,
      bar(field('起始分钟', start), field('结束分钟', end)),
      field('办理说明', note), action.control, output),
    history,
  );
  resetSpan();
}

var submit = /*#__PURE__*/Object.freeze({
  __proto__: null,
  render: render$4
});

const labels$1 = { accepted: '已认定', rejected: '未认定', pending: '待核验', withdrawn: '已撤回' };

function latestProof(record) {
  return element('section', { class: 'paper' },
    element('h2', {}, '当前出勤证明 v' + record.proof.rev),
    element('p', {}, span(record.proof) + ' · ' + record.proof.note),
    record.needsReview ? status('正式凭证仍保留原证明，当前可复核新版。') : null,
  );
}

function evidence(record) {
  return element('section', { class: 'paper' },
    element('h2', {}, '可认定区段'),
    element('p', { id: 'quote' }, minutes(record.candidate.minutes)),
    intervals(record.candidate.segments),
    record.candidate.blockers.length ? status('已被以下申请认定：' + record.candidate.blockers.join('、')) : null,
  );
}

function records(data) {
  return element('section', { class: 'paper', id: 'decision-history' },
    element('h2', {}, '核验历史'),
    data.history.length ? table(['凭证', '结果', '有效工时', '理由'], data.history.map(row => [
      element('a', {
        href: '/api/claims/' + data.id + '/certificate?version=' + row.version,
        download: true,
      }, '下载 v' + row.version),
      labels$1[row.status], minutes(row.minutes), row.note,
    ])) : status('还没有正式凭证'),
  );
}

function confirm(context, record) {
  const choices = [
    { id: 'accepted', title: '认定上列可用工时' },
    { id: 'rejected', title: '不认定' },
  ];
  if (record.status === 'accepted') choices.push({ id: 'withdrawn', title: '撤回认定' });
  const type = select('核验结果', choices);
  const notes = element('textarea', { rows: 3, maxlength: 240 });
  const output = element('div', {});
  const office = context.catalog.offices.find(item => item.id === record.event.office);
  const submit = operation(context, '确认核验', output, async key => {
    const approve = type.value === 'accepted';
    await context.write('/api/claims/' + record.id + '/confirm', {
      actor: office.officer,
      status: type.value,
      version: record.version,
      proofRev: record.proofRev,
      expectedMinutes: approve ? record.candidate.minutes : 0,
      segments: approve ? record.candidate.segments : [],
      note: notes.value,
    }, key);
    if (context.active()) await context.open('inspect', record.id);
  });
  type.addEventListener('change', submit.reset);
  notes.addEventListener('input', submit.reset);
  return element('section', { class: 'paper' },
    element('h2', {}, '主管组织核验'), element('p', {}, office.title),
    field('核验结果', type), field('核验说明', notes), submit.control, output,
  );
}

async function render$3(context) {
  const record = await context.request('/api/claims/' + context.input);
  if (!context.active()) return;
  const person = context.catalog.people.find(item => item.id === record.student);
  const comparison = element('section', { class: 'paper extra' });
  const compare$1 = button('对照两版凭证', async () => {
    compare$1.disabled = true;
    try {
      const { mount } = await Promise.resolve().then(function () { return compare; });
      if (context.active()) await mount(context, record, comparison);
    } catch (error) {
      if (context.active()) comparison.replaceChildren(status(error.message, 'alert'));
    } finally {
      compare$1.disabled = false;
    }
  });
  compare$1.disabled = record.history.length < 2;
  const breakdown = element('section', { class: 'paper', id: 'breakdown' });
  const showDay = button('查看同日分布', async () => {
    showDay.disabled = true;
    try {
      const { mountDay } = await Promise.resolve().then(function () { return dayView; });
      if (context.active()) await mountDay(context, record, breakdown);
    } catch (error) {
      if (context.active()) breakdown.replaceChildren(status(error.message, 'alert'));
    } finally {
      showDay.disabled = false;
    }
  });
  context.detail.replaceChildren(
    title('工时申请 ' + record.id, person.title + ' · ' + record.event.title + ' · ' + record.event.day),
    bar(button('返回档案', () => context.open('home')), button('刷新核验', () => context.open('inspect', record.id))),
    status(labels$1[record.status] + ' · v' + record.version + ' · ' + minutes(record.minutes)),
    element('section', { class: 'paper' },
      element('h2', {}, '申报范围'), element('p', {}, span(record.requested) + ' · ' + record.note)),
    element('div', { class: 'columns' },
      element('div', {}, latestProof(record), evidence(record)),
      confirm(context, record)),
    bar(showDay, compare$1), breakdown, records(record), comparison,
  );
}

var inspect = /*#__PURE__*/Object.freeze({
  __proto__: null,
  render: render$3
});

async function render$2(context) {
  const period = select('选择月份', [
    { id: '2026-11', title: '2026 年 11 月' }, { id: '2026-12', title: '2026 年 12 月' },
  ]);
  const record = element('div', { id: 'monthly-lines', 'aria-live': 'polite' });
  let selection = 0;

  async function open() {
    const revision = ++selection;
    try {
      const data = await context.request('/api/students/' + context.student + '/report?month=' + period.value);
      if (!context.active() || selection !== revision) return;
      const days = data.items.map(day => element('section', { class: 'paper' },
        element('h2', {}, day.day + ' · ' + minutes(day.minutes)),
        table(['申请', '活动', '认定区段', '凭证'], day.entries.map(item => [
          item.id, context.catalog.shifts.find(shift => shift.id === item.event).title, intervals(item.segments),
          element('a', { href: '/api/claims/' + item.id + '/certificate?version=' + item.version, download: true },
            '下载 ' + item.id + ' v' + item.version),
        ]))));
      record.replaceChildren(status('合计 ' + minutes(data.minutes)), ...days);
    } catch (error) {
      if (context.active() && selection === revision) record.replaceChildren(status(error.message, 'alert'));
    }
  }

  period.addEventListener('change', open);
  context.detail.replaceChildren(title('月度工时凭证', '查看当前有效工时及每项认定对应的凭证。'),
    bar(button('返回档案', () => context.open('home')), field('服务月份', period)), record);
  await open();
}

var report = /*#__PURE__*/Object.freeze({
  __proto__: null,
  render: render$2
});

const labels = { accepted: '已认定', rejected: '未认定', pending: '待核验', withdrawn: '已撤回' };

async function render$1(context) {
  const office = select('主管组织', context.catalog.offices);
  const month = select('汇总月份', [
    { id: '2026-11', title: '2026 年 11 月' }, { id: '2026-12', title: '2026 年 12 月' },
  ]);
  const digest = element('div', { 'aria-live': 'polite' });
  let epoch = 0;

  async function fetchOffice() {
    const expected = ++epoch;
    const path = '/api/offices/' + office.value;
    const query = new URLSearchParams({ month: month.value });
    try {
      const report = await context.request(path + '?' + query);
      if (!context.active() || epoch !== expected) return;
      const people = new Map(context.catalog.people.map(person => [person.id, person.title]));
      const rows = report.entries.map(item => [
        button(item.id, () => context.open('inspect', item.id)),
        item.day, item.event, people.get(item.student), labels[item.outcome],
        item.awaitingCorrection ? '证明有新版' : 'v' + item.evidenceVersion,
        minutes(item.minutes),
      ]);
      digest.replaceChildren(
        status('已认定 ' + minutes(report.minutes) + ' · 待核验 ' + report.pending + ' 项 · 有新版 ' + report.toReconcile + ' 项'),
        element('a', { href: path + '/export?' + query, download: true }, '下载组织清册'),
        rows.length ? table(['申请', '日期', '活动', '志愿者', '结果', '当前证明', '工时'], rows) : status('本月没有申请'));
    } catch (error) {
      if (context.active() && epoch === expected) digest.replaceChildren(status(error.message, 'alert'));
    }
  }

  office.addEventListener('change', fetchOffice);
  month.addEventListener('change', fetchOffice);
  context.detail.replaceChildren(title('组织核验清册'),
    bar(button('返回档案', () => context.open('home')), field('主管组织', office), field('汇总月份', month)), digest);
  await fetchOffice();
}

var officeView = /*#__PURE__*/Object.freeze({
  __proto__: null,
  render: render$1
});

const awardStatuses = {
  valid: '仍然有效',
  reconfirm: '待重新确认',
  ineligible: '当前不满足',
};

const stateClass = { valid: 'ok', reconfirm: 'warn', ineligible: 'bad' };

function basisTable(view) {
  return table(['认定', '活动', '服务日', '签发依据', '当前认定', '区段'], view.basis.map(item => [
    item.claim,
    item.title,
    item.day,
    'v' + item.version + ' · ' + minutes(item.minutes),
    item.changed
      ? status('已变化为 v' + item.currentVersion + ' · ' + minutes(item.currentMinutes), 'alert')
      : 'v' + item.currentVersion + ' · ' + minutes(item.currentMinutes),
    intervals(item.segments),
  ]));
}

function awardCard(context, view, detail) {
  const card = element('section', { class: 'paper award ' + stateClass[view.status] });
  card.replaceChildren(
    element('h2', {}, view.id + ' · ' + view.month + ' 门槛 ' + view.threshold + ' 分钟'),
    status(awardStatuses[view.status] + ' · 签发时合计 ' + minutes(view.issuedMinutes) +
      ' · 当前合计 ' + minutes(view.minutes)),
    element('p', { class: 'caption' }, '用途：' + view.purpose),
    basisTable(view),
    bar(
      element('a', { class: 'button-link', href: '/api/awards/' + view.id + '/certificate', download: true },
        '下载签发原件'),
      button('核验记录', () => detail(view.id)),
    ),
  );
  return card;
}

async function render(context) {
  // 每次进入视图生成独立令牌：上一个视图实例在慢网下晚到的响应不得覆盖本视图
  const token = {};
  const month = select('评奖月份', [
    { id: '2026-11', title: '2026 年 11 月' }, { id: '2026-12', title: '2026 年 12 月' },
  ]);
  const threshold = element('input', { type: 'number', min: 1, step: 1, value: 220 });
  const purpose = element('input', { type: 'text', maxlength: 240, value: '学院年度评奖资格' });
  const output = element('div', {});
  const list = element('div', { id: 'award-list', 'aria-live': 'polite' });
  let generation = 0;
  const fresh = (epoch, owner) => context.active() && epoch === generation && owner === token;

  async function load(owner = token) {
    const epoch = ++generation;
    try {
      const data = await context.request('/api/students/' + context.student + '/awards?month=' + month.value);
      if (!fresh(epoch, owner)) return;
      list.replaceChildren(
        status('本用途已出具 ' + data.length + ' 份评奖证明'),
        ...data.map(view => awardCard(context, view, id => context.open('award', id))),
      );
    } catch (error) {
      if (fresh(epoch, owner)) list.replaceChildren(status(error.message, 'alert'));
    }
  }

  async function detail(id) {
    const epoch = ++generation;
    try {
      const view = await context.request('/api/awards/' + id);
      if (!fresh(epoch, token)) return;
      list.replaceChildren(awardCard(context, view, () => load()));
    } catch (error) {
      if (fresh(epoch, token)) list.replaceChildren(status(error.message, 'alert'));
    }
  }

  if (context.input && /^A[1-9]\d*$/.test(context.input)) {
    context.detail.replaceChildren(
      title('评奖证明核验', '核对当时支持资格的认定，以及它现在是否仍可用于该用途。'),
      bar(button('返回评奖证明', () => context.open('award')), field('评奖月份', month)), list,
    );
    await detail(context.input);
    return;
  }

  const issue = button('出具评奖证明', async () => {
    issue.disabled = true;
    const owner = token;
    try {
      const reply = await context.write('/api/students/' + context.student + '/awards/issue', {
        month: month.value,
        threshold: Number(threshold.value),
        purpose: purpose.value,
      }, crypto.randomUUID());
      if (owner !== token) return;
      output.replaceChildren(status('已出具 ' + reply.award.id));
      await load(owner);
    } catch (error) {
      if (context.active() && owner === token) output.replaceChildren(status(error.message, 'alert'));
    } finally {
      if (owner === token) issue.disabled = false;
    }
  }, 'primary');

  month.addEventListener('change', () => load());
  context.detail.replaceChildren(
    title('评奖证明', '学院只看指定月份的有效志愿工时；证明记载当时达到门槛所依据的认定。'),
    bar(button('返回档案', () => context.open('home')), field('评奖月份', month)),
    element('section', { class: 'paper' },
      bar(field('工时门槛（分钟）', threshold), field('证明用途', purpose)),
      issue, output),
    list,
  );
  await load();
}

var awardView = /*#__PURE__*/Object.freeze({
  __proto__: null,
  render: render
});

const states = { accepted: '已认定', rejected: '未认定', withdrawn: '已撤回' };

function overview(decision) {
  return [decision.version, 'v' + decision.proofRev, states[decision.status], decision.minutes, decision.note];
}

async function mount(context, record, target) {
  if (record.history.length < 2) {
    target.replaceChildren(status('需要先有两份正式凭证'));
    return;
  }
  const options = record.history.map(row => ({ id: row.version, title: 'v' + row.version }));
  const left = select('对照原版', options);
  const right = select('对照新版', options);
  left.value = String(options.at(-1).id);
  right.value = String(options[0].id);
  const results = element('div', { 'aria-live': 'polite' });
  let generation = 0;

  async function compare() {
    const epoch = ++generation;
    const query = new URLSearchParams({ left: left.value, right: right.value });
    try {
      const result = await context.request('/api/claims/' + record.id + '/compare?' + query);
      if (!context.active() || !target.isConnected || epoch !== generation) return;
      results.replaceChildren(
        status('认定净变化 ' + result.change + ' 分钟'),
        table(['票面', '证明', '状态', '分钟', '理由'], [overview(result.earlier), overview(result.later)]),
        element('div', { class: 'columns' },
          element('section', { class: 'paper' }, element('h3', {}, '新增区段'), intervals(result.added)),
          element('section', { class: 'paper' }, element('h3', {}, '减少区段'), intervals(result.removed))),
      );
    } catch (error) {
      if (context.active() && epoch === generation) results.replaceChildren(status(error.message, 'alert'));
    }
  }

  left.addEventListener('change', compare);
  right.addEventListener('change', compare);
  const dismiss = button('关闭凭证对照', () => {
    generation++;
    target.replaceChildren();
  });
  target.replaceChildren(element('h2', {}, '凭证变更'),
    bar(field('原版本', left), field('新版本', right), dismiss), results);
  await compare();
}

var compare = /*#__PURE__*/Object.freeze({
  __proto__: null,
  mount: mount
});

function marks(data) {
  if (!data.windows.length) return status('本日还没有生效的核验');
  const start = data.windows[0].start;
  const end = data.windows.at(-1).end;
  const extent = end - start;
  const row = element('div', { class: 'day-band', 'aria-hidden': true });
  for (const segment of data.windows) {
    const width = ((segment.end - segment.start) / extent) * 100;
    const offset = ((segment.start - start) / extent) * 100;
    row.append(element('span', { style: 'left:' + offset + '%;width:' + width + '%' }));
  }
  return element('figure', { class: 'service-day' }, row,
    element('figcaption', {}, '有效时间占用 · ' + time(start) + ' 到 ' + time(end)));
}

function readClaims(context, data) {
  return table(['申请', '活动', '申报时间'], data.references.map(item => [
    button(item.id, () => context.open('inspect', item.id)), item.title, span(item),
  ]));
}

function catalog(data) {
  return table(['活动', '当前证明', '证明内尚未占用的时间'], data.offers.map(item => [
    item.title, item.proofRev ? 'v' + item.proofRev : '无', intervals(item.unallocated),
  ]));
}

async function mountDay(context, record, target) {
  const search = new URLSearchParams({ day: record.event.day });
  const data = await context.request('/api/students/' + record.student + '/day?' + search);
  if (!context.active() || !target.isConnected) return;
  target.replaceChildren(
    element('h2', {}, '同日分布'),
    status(data.day + ' · 已认定 ' + minutes(data.activeMinutes)),
    marks(data),
    element('h3', {}, '已有申请'), readClaims(context, data),
    element('h3', {}, '证明剩余时间'), catalog(data),
    bar(button('关闭同日分布', () => target.replaceChildren())),
  );
}

var dayView = /*#__PURE__*/Object.freeze({
  __proto__: null,
  mountDay: mountDay
});
