import { conflict, integer, missing, period, person, shift } from './rules.js';

export const awardStatuses = {
  valid: '仍然有效',
  reconfirm: '待重新确认',
  ineligible: '当前不满足',
};

export function thresholdOf(value) {
  return integer(value, 1, 100000);
}

function basisOf(state, student, month) {
  const prefix = month + '-';
  const result = [];
  for (const claim of state.claims) {
    if (claim.student !== student) continue;
    const event = shift(claim.event);
    if (!event.day.startsWith(prefix)) continue;
    const decision = claim.decisions.at(-1);
    if (decision?.status !== 'accepted') continue;
    result.push({
      claim: claim.id,
      event: event.id,
      title: event.title,
      day: event.day,
      version: decision.version,
      minutes: decision.minutes,
      segments: decision.segments,
    });
  }
  result.sort((left, right) => left.claim.localeCompare(right.claim, undefined, { numeric: true }));
  return result;
}

function currentView(state, record) {
  const total = basisOf(state, record.student, record.month);
  const byClaim = new Map(total.map(item => [item.claim, item]));
  const basis = record.basis.map(issued => {
    const current = byClaim.get(issued.claim);
    return {
      ...issued,
      currentVersion: current ? current.version : null,
      currentMinutes: current ? current.minutes : 0,
      changed: !current || current.version !== issued.version,
    };
  });
  const minutes = total.reduce((sum, item) => sum + item.minutes, 0);
  const basisChanged = basis.some(item => item.changed);
  const qualified = minutes >= record.threshold;
  const status = !qualified ? (basisChanged ? 'reconfirm' : 'ineligible')
    : (basisChanged ? 'reconfirm' : 'valid');
  return {
    id: record.id,
    student: record.student,
    month: record.month,
    threshold: record.threshold,
    purpose: record.purpose,
    issuedAt: record.issuedAt,
    issuedSeq: record.issuedSeq,
    issuedMinutes: record.minutes,
    minutes,
    qualified,
    status,
    basisChanged,
    basis,
  };
}

export function listAwards(state, student, month) {
  person(student);
  period(month);
  return state.awards.filter(record => record.student === student && record.month === month)
    .map(record => currentView(state, record));
}

export function issueAward(state, { student, month, threshold, purpose, seq, now }) {
  person(student);
  period(month);
  const limit = thresholdOf(threshold);
  const basis = basisOf(state, student, month);
  const minutes = basis.reduce((sum, item) => sum + item.minutes, 0);
  if (minutes < limit) {
    throw conflict('award-not-qualified', '当前有效工时未达到评奖门槛，不能出具证明',
      { minutes, threshold: limit });
  }
  const id = 'A' + state.nextAward++;
  const record = {
    id,
    student,
    month,
    threshold: limit,
    purpose,
    minutes,
    basis: basis.map(({ claim, event, title, day, version, minutes: itemMinutes, segments }) =>
      ({ claim, event, title, day, version, minutes: itemMinutes, segments })),
    issuedAt: now,
    issuedSeq: seq,
  };
  state.awards.push(record);
  return currentView(state, record);
}

export function awardOf(state, id) {
  const record = state.awards.find(item => item.id === id);
  if (!record) throw missing('award', '没有这份评奖证明');
  return currentView(state, record);
}

export function awardRecord(state, id) {
  const record = state.awards.find(item => item.id === id);
  if (!record) throw missing('award', '没有这份评奖证明');
  return record;
}
