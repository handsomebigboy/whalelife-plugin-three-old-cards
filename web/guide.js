/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
// 教学：点「新手引导」直接进入流程
//   第 1 步 看她打（回放）→ 第 2 步 她讲三条 → 你打人机（教练提示）
// 另外提供 mountRulesGallery：把示意图挂到「规则说明」下面。

import { openTour, closeTour } from './tour.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function chip(label, red = false) {
  return el('span', 'cl-g-chip' + (red ? ' is-red' : ''), label);
}

function back() {
  return el('span', 'cl-g-chip is-back', '');
}

function fort(tone, cards) {
  const node = el('div', 'cl-g-fort' + (tone ? ' ' + tone : ''));
  for (const item of cards) node.append(item);
  return node;
}

function row(...children) {
  const node = el('div', 'cl-g-row');
  for (const child of children) node.append(child);
  return node;
}

function note(text) {
  return el('p', 'cl-g-note', text);
}

// ---- 示意图 ----

function goalDemo() {
  const box = el('div', 'cl-guide-demo');
  const strip = el('div', 'cl-g-row');
  for (let i = 0; i < 8; i++) {
    const tone = i < 2 || i > 5 ? 'is-won-you' : (i === 3 ? 'is-won-ai' : '');
    strip.append(fort(tone, [back()]));
  }
  box.append(strip);
  box.append(note('左右两座归你 → 赢；中间连着的三座归你 → 赢；任意四座归你 → 赢'));
  return box;
}

function typesDemo() {
  const box = el('div', 'cl-guide-demo');
  box.append(row(el('span', 'cl-g-tag', '同花顺'), fort('', [chip('♠8'), chip('♠9'), chip('♠10')])));
  box.append(row(el('span', 'cl-g-tag', '豹子'), fort('', [chip('♥K', true), chip('♣K'), chip('♦K', true)])));
  box.append(row(el('span', 'cl-g-tag', '顺子'), fort('', [chip('♣5'), chip('♦6', true), chip('♠7')])));
  box.append(row(el('span', 'cl-g-tag', '同花'), fort('', [chip('♥2', true), chip('♥7', true), chip('♥J', true)])));
  box.append(row(el('span', 'cl-g-tag', '杂牌'), fort('', [chip('♣4'), chip('♦9', true), chip('♠K')])));
  box.append(note('从上到下由强到弱；对子算杂牌，只比最大的那张。'));
  return box;
}

function emptyDemo() {
  const box = el('div', 'cl-guide-demo');
  box.append(row(el('span', 'cl-g-tag', '你'), fort('is-won-you', [chip('♦3', true), chip('♥5', true), chip('♠6')])));
  box.append(row(el('span', 'cl-g-tag', '她'), fort('is-hers', [])));
  box.append(note('她一张都没放 → 你直接拿下这座，不用比牌型。'));
  return box;
}

function lockDemo() {
  const box = el('div', 'cl-guide-demo');
  box.append(row(el('span', 'cl-g-tag', '她'), fort('is-won-ai', [chip('♠J'), chip('♠Q'), chip('♠K')])));
  box.append(row(el('span', 'cl-g-tag', '你'), fort('is-mine', [chip('♦2', true)])));
  box.append(note('她算过：你剩的牌怎么补都赢不了 ♠J-Q-K —— 这座直接归她。'));
  return box;
}

/** 把示意图挂到「规则说明」下面（只在第一次调用时挂） */
export function mountRulesGallery() {
  if (typeof document.querySelector !== 'function') return;
  const body = document.querySelector('#cl-rules .cl-rules-body');
  if (!body || body.querySelector('.cl-gallery')) return;
  const gallery = el('div', 'cl-gallery');
  gallery.append(el('p', 'cl-g-note', '图示：'));
  gallery.append(goalDemo(), typesDemo(), emptyDemo(), lockDemo());
  body.append(gallery);
}

// ---- 第 2 步：开局前她讲的三条 ----

const LESSON = [
  {
    title: '每侧最多三张，第三张要留神',
    text: '一座堡垒你放满三张就会立刻判定。所以前两张可以慢慢试，**第三张放下去就定输赢了**——先看看对面放了几张。',
  },
  {
    title: '空门最危险',
    text: '如果一座堡垒你一张都没放，而我放满三张，我**直接赢**，连比牌型的机会都不给你。所以别只顾着抢，空着的也要丢一张压着。',
  },
  {
    title: '两端比中间值钱',
    text: '最左和最右两座都归你，就直接赢下整局。所以我会先抢两边——你也一样，**别在中间缠斗，先把两头占住**。',
  },
];

let lessonRoot = null;

function closeLesson() {
  if (!lessonRoot) return;
  lessonRoot.hidden = true;
  lessonRoot.replaceChildren();
}

export function openLesson({ onStart } = {}) {
  lessonRoot = document.getElementById('cl-guide-root');
  if (!lessonRoot) return;
  lessonRoot.hidden = false;
  lessonRoot.replaceChildren();

  const box = el('div', 'cl-guide-box');
  const head = el('div', 'cl-guide-head');
  head.append(el('span', 'cl-guide-step', '第 2 步 · 她讲，你打'));
  const close = el('button', 'cl-btn', '先算了');
  close.type = 'button';
  close.addEventListener('click', closeLesson);
  head.append(close);
  box.append(head);

  const intro = el('div', 'cl-guide-say');
  intro.append(el('span', 'cl-guide-who', '小鲸'));
  intro.append(el('span', 'cl-guide-text', '这局我当教练，你打机器人。开局前只记三条，够你打赢它了。'));
  box.append(intro);

  LESSON.forEach((item, i) => {
    const block = el('div', 'cl-guide-demo');
    const title = el('p', 'cl-g-note');
    title.append(el('strong', '', (i + 1) + '. ' + item.title));
    block.append(title);
    const text = el('p', 'cl-g-note');
    item.text.split('**').forEach((part, j) => {
      if (!part) return;
      const span = document.createElement(j % 2 === 1 ? 'strong' : 'span');
      span.textContent = part;
      text.append(span);
    });
    block.append(text);
    box.append(block);
  });

  const foot = el('div', 'cl-guide-foot');
  foot.append(el('div', 'cl-guide-dots'));
  const nav = el('div', 'cl-form-buttons');
  const start = el('button', 'cl-primary', '开始对局');
  start.type = 'button';
  start.addEventListener('click', () => {
    closeLesson();
    onStart?.();
  });
  nav.append(start);
  foot.append(nav);
  box.append(foot);

  lessonRoot.append(box);
}

// ---- 入口：看她打 → 她讲 → 开打 ----

export function openGuide({ onStart } = {}) {
  closeGuideRoot();
  openTour({
    stepLabel: '第 1 步 · 看她打',
    finalLabel: '下一步：我来打',
    onFinish: () => {
      closeTour();
      openLesson({ onStart });
    },
  });
}

function closeGuideRoot() {
  const root = document.getElementById('cl-guide-root');
  if (root) { root.hidden = true; root.replaceChildren(); }
}
