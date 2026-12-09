import { s as select, e as element, t as title, a as bar, f as field, b as button, d as status, m as minutes, g as table, i as intervals } from './forms-62272f12.js';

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

export { render };
