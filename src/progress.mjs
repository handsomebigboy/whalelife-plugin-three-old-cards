/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
// 战绩与棋力：**每个人格各自积累**，按累计对局数解锁等级，存在本插件自己的 data/ 里。
// 等级只改变"喂给她多少分析"，不改规则、不替她做决定。
export const MAX_LEVEL = 4;
export const DEFAULT_KEY = '默认';
export const RECENT_LIMIT = 12;

/** 每级的解锁门槛与说明。at = 至少打过多少局。 */
export const LEVELS = [
  { level: 1, at: 0, name: '新手', blurb: '只看堡垒的胜负判定和自己的手牌' },
  { level: 2, at: 3, name: '入门', blurb: '会算未知牌池，知道每座堡垒还差几张' },
  { level: 3, at: 6, name: '熟练', blurb: '会给出推荐落点，并说明理由' },
  { level: 4, at: 12, name: '老练', blurb: '会推演每个候选动作的后果，并盯住对方威胁' },
];

/** 根据累计对局数算出等级。 */
export function levelFor(played) {
  const value = Number(played);
  const games = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  let level = 1;
  for (const item of LEVELS) if (games >= item.at) level = item.level;
  return level;
}

/** 人格名 → 战绩桶的键。空名归到默认桶，过长截断。 */
export function personaKey(name) {
  if (typeof name !== 'string') return DEFAULT_KEY;
  const trimmed = name.trim();
  if (!trimmed) return DEFAULT_KEY;
  return trimmed.slice(0, 64);
}

function tidyCount(value, ceiling) {
  // 只认真正的非负整数；字符串、小数、负数一律当 0。
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return 0;
  return ceiling === undefined ? value : Math.min(value, ceiling);
}

const OUTCOMES = new Set(['you', 'ai', 'draw']);

export function defaultProgress() {
  return { version: 2, personas: {}, recent: [] };
}

/** 读回来的数据可能是坏的（含旧版结构），一律收紧成合法值，不抛错。 */
export function normalizeProgress(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};

  const build = (played, won, lost, draw) => ({ played, won, lost, draw });

  const personas = {};
  const problems = source.personas && typeof source.personas === 'object' ? source.personas : {};

  // 旧版：全局一份 { version: 1, played, won }
  if (source.version === 1 && !source.personas) {
    const played = tidyCount(source.played);
    const won = tidyCount(source.won, played);
    if (played) personas[DEFAULT_KEY] = build(played, won, played - won, 0);
  } else {
    for (const [name, entry] of Object.entries(problems)) {
      if (name === '__proto__' || name === 'constructor' || name === 'prototype') continue;
      const played = tidyCount(entry?.played);
      if (!played) continue;
      const won = tidyCount(entry?.won, played);
      // 旧数据没有 lost/draw：差额算输，平局未知记 0。
      const lost = entry && 'lost' in entry
        ? tidyCount(entry.lost, played - won)
        : played - won;
      const draw = Math.max(0, played - won - lost);
      personas[personaKey(name)] = build(played, won, lost, draw);
    }
  }

  const recent = Array.isArray(source.recent)
    ? source.recent
      .filter(item => item && typeof item === 'object' && OUTCOMES.has(item.outcome))
      .map(item => ({
        at: typeof item.at === 'string' ? item.at : '',
        persona: personaKey(item.persona),
        outcome: item.outcome,
      }))
      .slice(0, RECENT_LIMIT)
    : [];

  return { version: 2, personas, recent };
}

/** 某个人格的战绩；没打过就是全 0。 */
export function statsFor(progress, name) {
  const key = personaKey(name);
  const entry = normalizeProgress(progress).personas[key];
  return {
    key,
    played: entry?.played ?? 0,
    won: entry?.won ?? 0,
    lost: entry?.lost ?? 0,
    draw: entry?.draw ?? 0,
  };
}

/** 记一局：返回新的进度对象，不改原来那份。outcome 是「你」的视角。 */
export function recordGame(progress, name, { outcome = 'draw', at = new Date().toISOString() } = {}) {
  const safe = normalizeProgress(progress);
  const key = personaKey(name);
  const current = safe.personas[key] ?? { played: 0, won: 0, lost: 0, draw: 0 };
  const won = outcome === 'ai' ? 1 : 0;
  const lost = outcome === 'you' ? 1 : 0;
  const draw = won || lost ? 0 : 1;
  return {
    version: 2,
    personas: {
      ...safe.personas,
      [key]: {
        played: current.played + 1,
        won: current.won + won,
        lost: current.lost + lost,
        draw: current.draw + draw,
      },
    },
    recent: [{ at, persona: key, outcome: OUTCOMES.has(outcome) ? outcome : 'draw' }, ...safe.recent].slice(0, RECENT_LIMIT),
  };
}

function winRate(won, played) {
  return played > 0 ? Math.round((won / played) * 100) : 0;
}

/** 给界面看的单人摘要。 */
export function describeProgress(progress, name) {
  const { key, played, won, lost, draw } = statsFor(progress, name);
  const level = levelFor(played);
  const current = LEVELS.find(item => item.level === level);
  const next = LEVELS.find(item => item.level === level + 1);
  return {
    key,
    level,
    name: current?.name ?? '',
    blurb: current?.blurb ?? '',
    played,
    won,
    lost,
    draw,
    winRate: winRate(won, played),
    next: next
      ? { level: next.level, name: next.name, blurb: next.blurb, need: Math.max(1, next.at - played) }
      : null,
  };
}

/** 全部人格的摘要，按局数从多到少。 */
export function listProgress(progress) {
  const safe = normalizeProgress(progress);
  return Object.keys(safe.personas)
    .map(key => describeProgress(safe, key))
    .filter(item => item.played > 0)
    .sort((a, b) => b.played - a.played || a.key.localeCompare(b.key));
}

/** 最近对局，新的在前。 */
export function listRecent(progress) {
  return normalizeProgress(progress).recent.slice();
}
