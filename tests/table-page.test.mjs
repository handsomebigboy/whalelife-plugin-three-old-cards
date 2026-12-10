/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
// 自己的桌面页 table.js 是纯浏览器代码，这里用 DOM 替身把它真加载一遍：
// 能发现语法错误、顶层取值错误，以及首次刷新后是否把开局面板和棋力显示渲染出来。
import assert from 'node:assert/strict';
import { test } from 'node:test';

function makeNode(tag = 'div') {
  const listeners = new Map();
  let classes = new Set();
  const node = {
    tagName: String(tag).toUpperCase(),
    textContent: '',
    hidden: false,
    disabled: false,
    value: '',
    children: [],
    dataset: {},
    style: {},
    scrollTop: 0,
    scrollHeight: 0,
    clientHeight: 600,
    clientWidth: 760,
    append(...kids) { node.children.push(...kids); },
    replaceChildren(...kids) { node.children = [...kids]; },
    addEventListener(type, handler) { listeners.set(type, handler); },
    dispatch(type, event = {}) { listeners.get(type)?.(event); },
    setAttribute(name, value) { node[name] = value; },
    closest() { return null; },
    getBoundingClientRect() { return { left: 0, top: 0, width: 760, height: 400 }; },
  };
  Object.defineProperty(node, 'className', {
    get: () => [...classes].join(' '),
    set: value => { classes = new Set(String(value ?? '').split(/\s+/).filter(Boolean)); },
  });
  node.classList = {
    add: value => { classes.add(value); },
    remove: value => { classes.delete(value); },
    toggle: (value, on) => { if (on) classes.add(value); else classes.delete(value); },
    contains: value => classes.has(value),
  };
  Object.defineProperty(node, 'childElementCount', { get: () => node.children.length });
  return node;
}

test('table.js 能被加载并把开局面板与棋力显示渲染出来', async () => {
  const previous = { document: globalThis.document, window: globalThis.window, fetch: globalThis.fetch };
  const ids = ['cl-area', 'cl-meta', 'cl-start', 'cl-open', 'cl-invite', 'cl-settle',
    'cl-recover', 'cl-chat', 'cl-players', 'cl-form', 'cl-text', 'cl-hint', 'cl-level',
    'cl-record-body', 'cl-persuade'];
  const nodes = new Map(ids.map(id => [id, makeNode('div')]));
  globalThis.document = {
    hidden: false,
    body: makeNode('body'),
    getElementById: id => nodes.get(id) ?? null,
    createElement: tag => makeNode(tag),
    addEventListener() {},
  };
  globalThis.window = { addEventListener() {}, innerWidth: 1280 };
  const calls = [];
  globalThis.fetch = async url => {
    const target = String(url);
    calls.push({ url: target });
    const body = target.endsWith('/progress')
      ? {
          personas: [{ key: '小鲸', level: 2, name: '入门', played: 4, won: 1, lost: 2, draw: 1, winRate: 25, next: { level: 3, need: 2 } }],
          recent: [{ at: '2026-12-10T12:00:00.000Z', persona: '小鲸', outcome: 'you' }],
        }
      : { games: [{ id: 'three-old-cards', title: '三张旧牌' }], active: null, history: [], busy: false, settings: {} };
    return { ok: true, status: 200, json: async () => body };
  };

  try {
    await import('../web/table.js');
    // 让 loadProgress 与首次 refresh 都结算完
    await new Promise(resolve => setTimeout(resolve, 120));

    assert.ok(calls.some(item => item.url === '/plugins/games/api'), '应当请求过 /plugins/games/api');
    assert.ok(calls.some(item => item.url.endsWith('/progress')), '应当请求过棋力进度');
    assert.equal(nodes.get('cl-meta').textContent, '还没有开局');
    assert.equal(nodes.get('cl-start').hidden, false, '没有对局时应当显示开局按钮');
    assert.match(nodes.get('cl-level').textContent, /小鲸 2 级/);
    assert.match(nodes.get('cl-level').textContent, /4 局/);

    // 页面不可见后，排着的那次轮询会自行停下；等它跑完再拆替身。
    globalThis.document.hidden = true;
    await new Promise(resolve => setTimeout(resolve, 1750));
  } finally {
    if (previous.document === undefined) delete globalThis.document; else globalThis.document = previous.document;
    if (previous.window === undefined) delete globalThis.window; else globalThis.window = previous.window;
    if (previous.fetch === undefined) delete globalThis.fetch; else globalThis.fetch = previous.fetch;
  }
});
