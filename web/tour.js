/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
// 「看她打」：播放一份预演好的对局（web/tour.json），逐手看小鲸怎么下。
// 纯前端，不调模型、不改对局状态。

const TOUR_URL = '/plugins/games/three-old-cards/tour.json';

let data = null;
let opts = {};
let index = 0;
let timer = null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function suitOf(card) {
  return typeof card === 'string' ? card[0] : '';
}

const RED = new Set(['H', 'D']);
const GLYPH = { S: '♠', H: '♥', C: '♣', D: '♦' };

function chip(card) {
  const suit = suitOf(card);
  const node = el('span', 'cl-chip' + (RED.has(suit) ? ' is-red' : ''));
  node.append(el('span', 'cl-suit', GLYPH[suit] ?? '?'));
  node.append(el('span', 'cl-rank', card.slice(1)));
  return node;
}

function back() {
  const node = el('span', 'cl-card is-back');
  node.append(el('span', 'cl-back-mark', '？'));
  return node;
}

function fortColumn(fort, number) {
  const column = el('div', 'cl-fort');
  column.append(el('div', 'cl-fort-head', '堡垒 ' + number));

  const theirs = el('div', 'cl-sideblock is-theirs');
  theirs.append(el('div', 'cl-name', '小鲸'));
  const herSlots = el('div', 'cl-slots');
  for (const card of fort.cards?.[0] ?? []) herSlots.append(chip(card));
  theirs.append(herSlots);
  column.append(theirs);

  const prize = el('div', 'cl-prize');
  prize.append(fort.prize ? chip(fort.prize) : back());
  if (fort.exchanged) {
    const note = el('span', 'cl-swapped', '换出 ' + (fort.exchanged?.[0] ? (GLYPH[suitOf(fort.exchanged)] ?? '') + fort.exchanged.slice(1) : ''));
    prize.append(note);
  }
  column.append(prize);

  const mine = el('div', 'cl-sideblock is-mine');
  mine.append(el('div', 'cl-name', '对手'));
  const mySlots = el('div', 'cl-slots');
  for (const card of fort.cards?.[1] ?? []) mySlots.append(chip(card));
  mine.append(mySlots);
  column.append(mine);

  if (fort.winner) {
    column.classList.add('cl-won-' + fort.winner);
  }
  return column;
}

function render(root) {
  const frame = data.frames[index];
  const view = frame.view;
  root.replaceChildren();

  const box = el('div', 'cl-guide-box cl-tour-box');

  const head = el('div', 'cl-guide-head');
  head.append(el('span', 'cl-guide-step', (opts.stepLabel ?? '看她打') + ' · 第 ' + (index + 1) + ' / ' + data.frames.length + ' 手'));
  const close = el('button', 'cl-btn', '关闭');
  close.type = 'button';
  close.addEventListener('click', closeTour);
  head.append(close);
  box.append(head);

  const banner = el('p', 'cl-turn is-theirs', view.finished ? '这局结束了' : '轮到她出手');
  box.append(banner);

  const forts = el('div', 'cl-forts');
  (view.forts ?? []).forEach((fort, i) => forts.append(fortColumn(fort, i + 1)));
  box.append(forts);

  box.append(el('p', 'cl-deck', '摸牌堆还剩 ' + (view.deckCount ?? 0) + ' 张'));

  const say = el('div', 'cl-guide-say');
  say.append(el('span', 'cl-guide-who', '小鲸'));
  say.append(el('span', 'cl-guide-text', frame.say ?? ''));
  box.append(say);

  const foot = el('div', 'cl-guide-foot');
  const prev = el('button', 'cl-btn', '上一手');
  prev.type = 'button';
  prev.disabled = index === 0;
  prev.addEventListener('click', () => { stop(); index = Math.max(0, index - 1); render(root); });

  const play = el('button', 'cl-btn', timer ? '暂停' : '自动播放');
  play.type = 'button';
  play.addEventListener('click', () => {
    if (timer) { stop(); render(root); return; }
    timer = setInterval(() => {
      if (index >= data.frames.length - 1) { stop(); render(root); return; }
      index += 1;
      render(root);
    }, 1700);
    render(root);
  });

  const next = el('button', 'cl-primary', index === data.frames.length - 1 ? (opts.finalLabel ?? '知道了') : '下一手');
  next.type = 'button';
  next.addEventListener('click', () => {
    if (index >= data.frames.length - 1) {
      if (opts.onFinish) { stop(); opts.onFinish(); return; }
      closeTour();
      return;
    }
    stop();
    index += 1;
    render(root);
  });

  const nav = el('div', 'cl-form-buttons');
  nav.append(prev, play, next);
  foot.append(el('div', 'cl-guide-dots'));
  foot.append(nav);
  box.append(foot);

  root.append(box);
}

function stop() {
  if (timer) { clearInterval(timer); timer = null; }
}

function onKey(event) {
  if (event.key === 'Escape') closeTour();
}

export async function openTour(options = {}) {
  opts = options;
  const root = document.getElementById('cl-guide-root');
  if (!root) return;
  if (!data) {
    try {
      const response = await fetch(TOUR_URL, { cache: 'no-store' });
      if (!response.ok) throw Error('HTTP ' + response.status);
      data = await response.json();
    } catch (error) {
      root.hidden = false;
      root.replaceChildren(el('div', 'cl-guide-box', '回放加载失败：' + error.message));
      return;
    }
  }
  index = 0;
  root.hidden = false;
  render(root);
  document.addEventListener('keydown', onKey);
}

export function closeTour() {
  stop();
  const root = document.getElementById('cl-guide-root');
  if (!root) return;
  root.hidden = true;
  root.replaceChildren();
  document.removeEventListener('keydown', onKey);
}

export function tourReady() {
  return Boolean(data);
}
