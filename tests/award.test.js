import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault } from '../desk/vault.js';
import { HoursDesk } from '../desk/service.js';
import { sample } from '../desk/demo.js';
import { blank } from '../desk/vault.js';
import { issueAward, awardOf, listAwards } from '../hours/award.js';

const clock = () => new Date('2026-12-09T00:00:00Z');
let serial = 0;
const request = () => 'award-test-request-' + ++serial;

async function open(t) {
  const folder = await mkdtemp(join(tmpdir(), 'hours-award-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const desk = new HoursDesk(new Vault(join(folder, 'service.json')), clock);
  sample(desk);
  return { desk, folder };
}

function approve(desk, id, actor) {
  const view = desk.inspect(id);
  return desk.confirm(id, actor, {
    request: request(), version: view.version, proofRev: view.proof.rev, status: 'accepted',
    expectedMinutes: view.candidate.minutes, segments: view.candidate.segments, note: '核对志愿服务记录',
  });
}

function readyNovember(desk) {
  approve(desk, 'H1', 'qin');
  approve(desk, 'H2', 'tang');
  return desk.report('jia', '2026-11').minutes;
}

test('达到门槛才能出具评奖证明，证明固化当时支持资格的认定', async t => {
  const { desk } = await open(t);
  assert.equal(readyNovember(desk), 240);
  assert.throws(() => desk.issueAward('jia', {
    request: request(), month: '2026-11', threshold: 250, purpose: '学院评奖',
  }), error => error.code === 'award-not-qualified' && error.details.minutes === 240);
  const result = desk.issueAward('jia', {
    request: request(), month: '2026-11', threshold: 220, purpose: '学院评奖',
  });
  const award = result.award;
  assert.equal(award.id, 'A1');
  assert.equal(award.status, 'valid');
  assert.equal(award.minutes, 240);
  assert.equal(award.issuedMinutes, 240);
  assert.deepEqual(award.basis.map(item => [item.claim, item.version, item.minutes]),
    [['H1', 1, 150], ['H2', 1, 90]]);
  const cert = desk.awardCertificate('A1');
  assert.equal(cert.record.basis.length, 2);
  assert.equal(cert.current.status, 'valid');
});

test('十一月认定更正使回落至门槛下时，已验证明变为待重新确认且当前不满足', async t => {
  const { desk } = await open(t);
  readyNovember(desk);
  const issued = desk.issueAward('jia', {
    request: request(), month: '2026-11', threshold: 220, purpose: '学院评奖',
  });
  desk.intake('qin', {
    request: request(), student: 'jia', event: 'shelf', rev: 2,
    start: 540, end: 660, note: '减少误录工时',
  });
  // 仅收录新版证明、尚未重新认定时，证明仍有效（依据本身未变）
  assert.equal(desk.verifyAward(issued.award.id).status, 'valid');
  approve(desk, 'H1', 'qin');
  const view = desk.verifyAward(issued.award.id);
  assert.equal(view.status, 'reconfirm');
  assert.equal(view.qualified, false);
  assert.equal(view.minutes, 210);
  assert.equal(view.basisChanged, true);
  assert.deepEqual(view.basis.map(item => [item.claim, item.changed, item.currentVersion]),
    [['H1', true, 2], ['H2', false, 1]]);
  // 回落期间不能出具新证明
  assert.throws(() => desk.issueAward('jia', {
    request: request(), month: '2026-11', threshold: 220, purpose: '学院评奖',
  }), error => error.code === 'award-not-qualified');
  // 旧签发原件仍可下载，记载的还是 240 分钟的旧依据
  const original = desk.awardCertificate(issued.award.id);
  assert.equal(original.record.minutes, 240);
  assert.equal(original.record.basis[0].version, 1);
});

test('更正后仍达标时可出具新证明，旧证明保留待重新确认而原件可回查', async t => {
  const { desk } = await open(t);
  readyNovember(desk);
  const first = desk.issueAward('jia', {
    request: request(), month: '2026-11', threshold: 220, purpose: '学院评奖',
  });
  desk.intake('qin', {
    request: request(), student: 'jia', event: 'shelf', rev: 2,
    start: 540, end: 675, note: '小幅更正',
  });
  approve(desk, 'H1', 'qin');
  assert.equal(desk.verifyAward(first.award.id).status, 'reconfirm');
  const second = desk.issueAward('jia', {
    request: request(), month: '2026-11', threshold: 220, purpose: '学院评奖',
  });
  assert.equal(second.award.id, 'A2');
  assert.equal(second.award.status, 'valid');
  assert.equal(second.award.minutes, 225);
  assert.deepEqual(second.award.basis.map(item => item.claim + '@v' + item.version), ['H1@v2', 'H2@v1']);
  assert.equal(desk.verifyAward(first.award.id).status, 'reconfirm');
  assert.deepEqual(listAwards(desk.vault.read(s => s), 'jia', '2026-11').map(item => item.id), ['A1', 'A2']);
});

test('无关月份（十二月）的更正不会使十一月评奖证明失效', async t => {
  const { desk } = await open(t);
  readyNovember(desk);
  const issued = desk.issueAward('jia', {
    request: request(), month: '2026-11', threshold: 220, purpose: '学院评奖',
  });
  desk.intake('tang', {
    request: request(), student: 'jia', event: 'early-event', rev: 1,
    start: 0, end: 120, note: '十二月签到',
  });
  desk.apply('jia', { request: request(), event: 'early-event', start: 0, end: 120, note: '十二月服务' });
  const decClaim = desk.home('jia').claims.at(-1).id;
  approve(desk, decClaim, 'tang');
  assert.equal(desk.report('jia', '2026-12').minutes, 120);
  desk.intake('tang', {
    request: request(), student: 'jia', event: 'early-event', rev: 2,
    start: 0, end: 60, note: '十二月更正',
  });
  approve(desk, decClaim, 'tang');
  assert.equal(desk.report('jia', '2026-12').minutes, 60);
  const view = desk.verifyAward(issued.award.id);
  assert.equal(view.status, 'valid');
  assert.equal(view.basisChanged, false);
  assert.equal(view.minutes, 240);
  assert.equal(desk.verifyAward(issued.award.id).basis.every(item => !item.changed), true);
});

test('月份边界严格按整月过滤，11 月 30 日与 12 月 1 日不串月', async t => {
  const { desk } = await open(t);
  readyNovember(desk);
  // 11 月 30 日夜场计入 11 月，绝不能落到 12 月
  desk.intake('tang', {
    request: request(), student: 'jia', event: 'late-event', rev: 1,
    start: 1260, end: 1440, note: '月末夜场',
  });
  desk.apply('jia', { request: request(), event: 'late-event', start: 1260, end: 1440, note: '夜场服务' });
  const lateClaim = desk.home('jia').claims.at(-1).id;
  approve(desk, lateClaim, 'tang');
  assert.equal(desk.report('jia', '2026-11').minutes, 420);
  assert.equal(desk.report('jia', '2026-12').minutes, 0);
  const award = issueAward(desk.vault.read(state => state), {
    student: 'jia', month: '2026-11', threshold: 300, purpose: '高门槛评奖',
    seq: 1, now: clock().toISOString(),
  });
  assert.deepEqual(award.basis.map(item => item.claim), ['H1', 'H2', lateClaim]);
  assert.throws(() => issueAward(blank(), {
    student: 'jia', month: '2026-12', threshold: 1, purpose: '空档案',
    seq: 1, now: clock().toISOString(),
  }), error => error.code === 'award-not-qualified');
});

test('出具操作走同一回执机制，重复请求幂等而变相重用被拒绝', async t => {
  const { desk } = await open(t);
  readyNovember(desk);
  const key = request();
  const payload = { request: key, month: '2026-11', threshold: 220, purpose: '学院评奖' };
  const first = desk.issueAward('jia', payload);
  const replay = desk.issueAward('jia', payload);
  assert.equal(replay.replayed, true);
  assert.equal(replay.seq, first.seq);
  assert.equal(replay.award.id, first.award.id);
  assert.throws(() => desk.issueAward('jia', { ...payload, threshold: 200 }),
    error => error.code === 'request-reused');
  assert.equal(desk.awards('jia', '2026-11').length, 1);
});

test('评奖证明随档案冷开并通过完整性核验，篡改依据会被拒绝', async t => {
  const { desk, folder } = await open(t);
  readyNovember(desk);
  const issued = desk.issueAward('jia', {
    request: request(), month: '2026-11', threshold: 220, purpose: '学院评奖',
  });
  const file = join(folder, 'service.json');
  const restarted = new HoursDesk(new Vault(file), clock);
  assert.equal(restarted.verifyAward(issued.award.id).status, 'valid');
  const { writeFileSync, readFileSync } = await import('node:fs');
  const broken = JSON.parse(readFileSync(file, 'utf8'));
  broken.awards[0].basis[0].minutes = 999;
  writeFileSync(file, JSON.stringify(broken));
  assert.throws(() => new Vault(file), /评奖证明/);
});
