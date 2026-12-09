import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright-core';
import { HoursDesk } from '../desk/service.js';
import { Vault } from '../desk/vault.js';
import { sample } from '../desk/demo.js';
import { makeServer, listen, close } from '../desk/http.js';
import { useFiles } from './files.js';
import { probePage, stats, ready, viewport, conditions } from './measure.js';

const clock = () => new Date('2026-12-08T23:00:00Z');

async function choose(page, name, stage) {
  await page.getByRole('button', { name, exact: true }).click();
  await ready(page, stage);
}

async function confirm(page, statusText, note) {
  await page.getByRole('combobox', { name: '核验结果' }).selectOption(statusText);
  await page.getByRole('textbox', { name: '核验说明' }).fill(note);
  await page.getByRole('button', { name: '确认核验' }).click();
  await ready(page, 'inspect');
}

async function journey(browser, assets, file, mode) {
  const desk = new HoursDesk(new Vault(file), clock);
  sample(desk);
  const server = await makeServer(desk, assets);
  const probe = await probePage(browser);
  const { page } = probe;
  try {
    const faults = [];
    page.on('pageerror', error => faults.push(error.message));
    const origin = await listen(server);
    await page.goto(origin + '/?mode=' + mode);
    await ready(page, 'home');
    const initial = await stats(probe, 'home');
    assert.equal(await page.locator('#total').textContent(), '0');
    await choose(page, 'H1', 'inspect');
    const inspect = await stats(probe, 'inspect');
    await page.getByText('150 分钟', { exact: true }).waitFor();
    await confirm(page, 'accepted', '馆内签到一致');
    await page.getByText('已认定 · v1 · 150 分钟', { exact: true }).waitFor();
    await choose(page, '返回档案', 'home');
    assert.equal(await page.locator('#total').textContent(), '150');

    await choose(page, 'H2', 'inspect');
    await page.getByText('已被以下申请认定：H1', { exact: true }).waitFor();
    assert.equal(await page.locator('#quote').textContent(), '90 分钟');
    await confirm(page, 'accepted', '仅认定空余时间');
    await page.getByText('已认定 · v1 · 90 分钟', { exact: true }).waitFor();
    await page.getByRole('button', { name: '查看同日分布', exact: true }).click();
    await page.getByText('2026-11-20 · 已认定 240 分钟', { exact: true }).waitFor();
    const breakdown = await stats(probe, 'inspect');
    await choose(page, '返回档案', 'home');

    await choose(page, '收录出勤', 'submit');
    await page.getByText('图书馆纸面签到核验', { exact: true }).waitFor();
    await page.getByRole('spinbutton', { name: '结束分钟' }).fill('660');
    await page.getByRole('textbox', { name: '办理说明' }).fill('减少误录的三十分钟');
    await page.getByRole('button', { name: '录入该版证明', exact: true }).click();
    await page.getByText('证明已收录 · v2', { exact: true }).waitFor();
    await choose(page, '返回档案', 'home');
    await page.getByText('证明有新版', { exact: true }).waitFor();
    await choose(page, 'H1', 'inspect');
    await confirm(page, 'accepted', '按更正版本核验');
    await page.getByText('已认定 · v2 · 120 分钟', { exact: true }).waitFor();
    await page.getByRole('button', { name: '对照两版凭证', exact: true }).click();
    await page.getByText('认定净变化 -30 分钟', { exact: true }).waitFor();
    await page.getByText('11:00–11:30', { exact: true }).waitFor();
    await choose(page, '返回档案', 'home');
    await choose(page, '月度凭证', 'report');
    const report = await stats(probe, 'report');
    await page.getByText('合计 210 分钟', { exact: true }).waitFor();
    const business = await page.locator('#monthly-lines').innerText();
    const restarted = new HoursDesk(new Vault(file), clock);
    const previous = restarted.certificate('H1', 1);
    const current = restarted.certificate('H1', 2);
    assert.equal(previous.decision.minutes, 150);
    assert.equal(current.decision.minutes, 120);
    assert.equal(restarted.report('jia', '2026-11').minutes, 210);
    await choose(page, '返回档案', 'home');
    await choose(page, '组织清册', 'office');
    const office = await stats(probe, 'office');
    await page.getByText('已认定 120 分钟 · 待核验 0 项 · 有新版 0 项', { exact: true }).waitFor();
    assert.deepEqual(faults, []);
    return { initial, inspect, breakdown, report, office, business, previous, current };
  } finally {
    await probe.context.close();
    await close(server);
  }
}

function has(stage, component) {
  return stage.scripts.some(script => script.path.includes('/' + component + '-'));
}

async function fillIssue(page, threshold, purpose, expectedId = 'A1') {
  await page.getByLabel('工时门槛（分钟）').fill(String(threshold));
  await page.getByLabel('证明用途').fill(purpose);
  await page.getByRole('button', { name: '出具评奖证明', exact: true }).click();
  await page.getByText('已出具 ' + expectedId, { exact: true }).waitFor();
}

async function awardJourney(browser, assets, file, mode) {
  const desk = new HoursDesk(new Vault(file), clock);
  sample(desk);
  const server = await makeServer(desk, assets);
  const probe = await probePage(browser);
  const { page } = probe;
  try {
    const faults = [];
    page.on('pageerror', error => faults.push(error.message));
    const origin = await listen(server);
    // 先用 HTTP 把十一月工时认定到 240 分钟（H1 150 + H2 90）
    for (const [id, actor] of [['H1', 'qin'], ['H2', 'tang']]) {
      const info = await (await fetch(origin + '/api/claims/' + id)).json();
      const response = await fetch(origin + '/api/claims/' + id + '/confirm', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actor, request: 'accept-' + id + '-' + mode, status: 'accepted', version: info.version,
          proofRev: info.proofRev, expectedMinutes: info.candidate.minutes,
          segments: info.candidate.segments, note: '验收认定',
        }),
      });
      assert.equal(response.status, 200);
    }
    await page.goto(origin + '/?mode=' + mode);
    await ready(page, 'home');
    assert.equal(await page.locator('#total').textContent(), '240');

    // 出具十一月 220 分钟门槛的评奖证明
    await choose(page, '评奖证明', 'award');
    const awardView = await stats(probe, 'award');
    await fillIssue(page, 220, '学院年度评奖资格');
    await page.getByText('仍然有效 · 签发时合计 240 分钟 · 当前合计 240 分钟', { exact: true }).waitFor();
    await page.locator('#award-list .award').first().getByText('H1', { exact: true }).waitFor();

    // 场景一：十一月工时更正后回落到 210 分钟，下一次查阅应看到待重新确认
    const cut = await fetch(origin + '/api/evidence', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actor: 'qin', request: 'award-cut-' + mode, student: 'jia', event: 'shelf',
        rev: 2, start: 540, end: 660, note: '验收更正减少工时',
      }),
    });
    assert.equal(cut.status, 200);
    const moved = await (await fetch(origin + '/api/claims/H1')).json();
    const rechecked = await fetch(origin + '/api/claims/H1/confirm', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actor: 'qin', request: 'award-recheck-' + mode, status: 'accepted', version: moved.version,
        proofRev: moved.proofRev, expectedMinutes: moved.candidate.minutes,
        segments: moved.candidate.segments, note: '按更正版重新认定',
      }),
    });
    assert.equal(rechecked.status, 200);
    await page.getByRole('button', { name: '核验记录', exact: true }).click();
    await ready(page, 'award');
    await page.getByText('待重新确认 · 签发时合计 240 分钟 · 当前合计 210 分钟', { exact: true }).waitFor();
    await page.getByText('已变化为 v2 · 120 分钟', { exact: true }).waitFor();
    await page.getByRole('button', { name: '返回评奖证明', exact: true }).click();
    await ready(page, 'award');

    // 回落期间不能出具新证明
    await page.getByRole('button', { name: '出具评奖证明', exact: true }).click();
    await page.getByText('当前有效工时未达到评奖门槛，不能出具证明', { exact: true }).waitFor();
    await page.getByRole('button', { name: '返回档案', exact: true }).click();
    await ready(page, 'home');
    await choose(page, '评奖证明', 'award');

    // 旧签发原件仍可下载，记载的还是当时 240 分钟的依据
    const paper = await (await fetch(origin + '/api/awards/A1/certificate')).json();
    assert.equal(paper.record.minutes, 240);
    assert.equal(paper.current.status, 'reconfirm');

    // 恢复到达标区间后出具更正后的新证明 A2，旧证明保留
    const restore = await fetch(origin + '/api/evidence', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actor: 'qin', request: 'award-restore-' + mode, student: 'jia', event: 'shelf',
        rev: 3, start: 540, end: 675, note: '补回部分工时',
      }),
    });
    assert.equal(restore.status, 200);
    const again = await (await fetch(origin + '/api/claims/H1')).json();
    const secondPass = await fetch(origin + '/api/claims/H1/confirm', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actor: 'qin', request: 'award-second-pass-' + mode, status: 'accepted', version: again.version,
        proofRev: again.proofRev, expectedMinutes: again.candidate.minutes,
        segments: again.candidate.segments, note: '再次重新认定',
      }),
    });
    assert.equal(secondPass.status, 200);
    await fillIssue(page, 220, '学院年度评奖资格', 'A2');
    await page.locator('#award-list .award').nth(1).waitFor();
    assert.equal(await page.locator('#award-list .award').count(), 2);

    // 场景二：无关的十二月工时更正，不能让十一月证明失效
    await fetch(origin + '/api/evidence', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actor: 'tang', request: 'award-dec-proof-' + mode, student: 'jia', event: 'early-event',
        rev: 1, start: 0, end: 120, note: '十二月签到',
      }),
    });
    const applied = await fetch(origin + '/api/students/jia/apply', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        request: 'award-dec-apply-' + mode, event: 'early-event', start: 0, end: 120, note: '十二月服务',
      }),
    });
    assert.equal(applied.status, 201);
    const home = await (await fetch(origin + '/api/students/jia')).json();
    const decId = home.claims.at(-1).id;
    const decView = await (await fetch(origin + '/api/claims/' + decId)).json();
    await fetch(origin + '/api/claims/' + decId + '/confirm', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actor: 'tang', request: 'award-dec-accept-' + mode, status: 'accepted', version: decView.version,
        proofRev: decView.proofRev, expectedMinutes: decView.candidate.minutes,
        segments: decView.candidate.segments, note: '十二月认定',
      }),
    });
    await fetch(origin + '/api/evidence', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actor: 'tang', request: 'award-dec-fix-' + mode, student: 'jia', event: 'early-event',
        rev: 2, start: 0, end: 60, note: '十二月更正',
      }),
    });
    const decMoved = await (await fetch(origin + '/api/claims/' + decId)).json();
    const decFinal = await fetch(origin + '/api/claims/' + decId + '/confirm', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actor: 'tang', request: 'award-dec-recheck-' + mode, status: 'accepted', version: decMoved.version,
        proofRev: decMoved.proofRev, expectedMinutes: decMoved.candidate.minutes,
        segments: decMoved.candidate.segments, note: '十二月更正后认定',
      }),
    });
    assert.equal(decFinal.status, 200);
    await page.reload();
    await ready(page, 'award');
    await page.locator('#award-list .award').nth(1).waitFor();
    assert.equal(await page.locator('#award-list .award').count(), 2);
    const headings = await page.locator('#award-list .award h2').allTextContents();
    assert.ok(headings.some(text => text.startsWith('A1 ')) && headings.some(text => text.startsWith('A2 ')));
    const a2 = page.locator('#award-list .award', { hasText: 'A2 ·' }).first();
    await a2.getByText('仍然有效 · 签发时合计 225 分钟 · 当前合计 225 分钟', { exact: true }).waitFor();
    const a1 = page.locator('#award-list .award', { hasText: 'A1 ·' }).first();
    await a1.getByText('待重新确认 · 签发时合计 240 分钟 · 当前合计 225 分钟', { exact: true }).waitFor();
    const decReport = await (await fetch(origin + '/api/students/jia/report?month=2026-12')).json();
    assert.equal(decReport.minutes, 60);
    assert.deepEqual(faults, []);
    return { awardView };
  } finally {
    await probe.context.close();
    await close(server);
  }
}

async function coldMonthlyJourney(browser, assets, file) {
  const desk = new HoursDesk(new Vault(file), clock);
  sample(desk);
  const server = await makeServer(desk, assets);
  const probe = await probePage(browser);
  const { page } = probe;
  try {
    const origin = await listen(server);
    await page.goto(origin + '/?mode=compact');
    await ready(page, 'home');
    await choose(page, '月度凭证', 'report');
    await page.getByText('合计 0 分钟', { exact: true }).waitFor();
    const stage = await stats(probe, 'report');
    // 冷开：从默认入口到月度合计出现，只加载入口、共享与月度三个按需脚本
    const monthly = stage.scripts.filter(script => script.path.startsWith('/scripts/compact/'));
    const bytes = monthly.reduce((sum, script) => sum + script.bytes, 0);
    assert.deepEqual(monthly.map(script => script.path.split('/').at(-1).replace(/\.js$/, '').split('-')[0]).sort(),
      ['forms', 'home', 'report']);
    return { bytes, paths: monthly.map(script => script.path), transferBytes: stage.scriptBytes };
  } finally {
    await probe.context.close();
    await close(server);
  }
}

const folder = await mkdtemp(join(tmpdir(), 'hours-chromium-'));
let browser;
try {
  const files = await useFiles(join(folder, 'release'));
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE ?? '/ms-playwright/chromium-1194/chrome-linux/chrome',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const full = await journey(browser, files, join(folder, 'full.json'), 'full');
  const compact = await journey(browser, files, join(folder, 'compact.json'), 'compact');
  const awardFull = await awardJourney(browser, files, join(folder, 'award-full.json'), 'full');
  const awardCompact = await awardJourney(browser, files, join(folder, 'award-compact.json'), 'compact');
  assert.equal(compact.business, full.business);
  assert.deepEqual(compact.previous, full.previous);
  assert.deepEqual(compact.current, full.current);
  assert.ok(compact.initial.scriptBytes > 0 && compact.initial.scriptBytes < full.initial.scriptBytes * 0.55);
  assert.equal(compact.initial.scripts.length, 1);
  assert.ok(!compact.initial.network.some(resource => resource.type === 'fetch'));
  assert.ok(has(compact.inspect, 'inspect'));
  assert.ok(!has(compact.inspect, 'day-view') && !has(compact.inspect, 'report'));
  assert.ok(has(compact.breakdown, 'day-view') && has(compact.report, 'report') && has(compact.office, 'office-view'));
  assert.ok(has(awardCompact.awardView, 'award-view') && !has(compact.report, 'award-view'));
  // 冷开默认入口到月度合计：按需脚本总量硬上限 11 KiB
  const coldMonthly = await coldMonthlyJourney(browser, files, join(folder, 'cold-monthly.json'));
  assert.ok(coldMonthly.bytes <= 11 * 1024,
    '冷开月度脚本 ' + coldMonthly.bytes + ' 字节超过 11 KiB：' + coldMonthly.paths.join(','));
  for (const result of [full, compact]) {
    assert.equal(result.initial.viewport, result.initial.width);
    assert.ok(result.initial.shift <= 0.08);
    assert.ok(result.initial.at > 0 && result.inspect.at > 0 && result.report.at > 0 && result.office.at > 0);
  }
  console.log(JSON.stringify({
    chromium: browser.version(), viewport, conditions, coldMonthly,
    compact, full, awardCompact, awardFull,
  }, null, 2));
} finally {
  if (browser) await browser.close();
  await rm(folder, { recursive: true, force: true });
}
