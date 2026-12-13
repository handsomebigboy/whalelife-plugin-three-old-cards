/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply, migrateOldMatches } from '../index.ts';
import * as board from '../web/board.js';
import { act, actionsFor, newGame, view } from '../src/rules.mjs';
import { seededRandom } from '../src/cards.mjs';

const REGISTRY_PATH = /^\/plugins\/[a-z0-9][a-z0-9-]*(\/[a-z0-9][a-z0-9-]*)*\/[^?#]*$/;

function stubContext() {
  const pages = [];
  const apis = [];
  const registered = [];
  const saved = [];
  const store = {};
  const ctx = {
    signal: new AbortController().signal,
    pages,
    apis,
    registered,
    saved,
    config: {
      async read(file) {
        return store[file] ?? {};
      },
      async save(file, value) {
        store[file] = value;
        saved.push({ file, value: JSON.parse(JSON.stringify(value)) });
      },
    },
    games: {
      async registerGame(info, adapter, signal) {
        registered.push({ info, adapter, signal });
        return true;
      },
      async getTablePage(id) {
        return '<html lang="zh-CN"><body>共享游戏桌 ' + id + '</body></html>';
      },
    },
    web: {
      page(path, handler, entry) {
        pages.push({ path, handler, entry });
        return () => {};
      },
      api(path, handler) {
        apis.push({ path, handler });
        return () => {};
      },
    },
    get(name) {
      return name === 'games' ? ctx.games : undefined;
    },
  };
  return ctx;
}

async function serve(page) {
  const headers = {};
  const chunks = [];
  const res = {
    setHeader(name, value) { headers[name.toLowerCase()] = value; },
    end(value) { if (value !== undefined) chunks.push(value); },
  };
  await page.handler({ method: 'GET', url: page.path, headers: {} }, res, { signal: new AbortController().signal });
  return { headers, body: chunks.join('') };
}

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
    append(...kids) { node.children.push(...kids); },
    replaceChildren(...kids) { node.children = [...kids]; },
    addEventListener(type, handler) { listeners.set(type, handler); },
    dispatch(type, event = {}) { listeners.get(type)?.(event); },
    setAttribute(name, value) { node[name] = value; },
    closest() { return null; },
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
  return node;
}

/** 按 class 标记精确匹配，避免 cl-fort 命中 cl-fort-head 这类子串。 */
function hasClass(node, name) {
  return Boolean(node?.classList?.contains?.(name));
}

function withDocument(run) {
  const previousDocument = globalThis.document;
  const previousFetch = globalThis.fetch;
  globalThis.document = { createElement: tag => makeNode(tag), body: makeNode('body') };
  const posted = [];
  globalThis.fetch = async (url, options) => {
    posted.push({ url: String(url), body: JSON.parse(options.body) });
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  try {
    return { posted, result: run() };
  } finally {
    if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument;
    if (previousFetch === undefined) delete globalThis.fetch; else globalThis.fetch = previousFetch;
  }
}

function walk(node, visit) {
  if (!node || typeof node !== 'object') return;
  visit(node);
  for (const child of node.children ?? []) walk(child, visit);
}

function findAll(node, predicate) {
  const hits = [];
  walk(node, item => { if (predicate(item)) hits.push(item); });
  return hits;
}

function textOf(node) {
  if (!node) return '';
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  return [node.textContent ?? '', ...(node.children ?? []).map(textOf)].join(' ');
}

test('apply 注册一个游戏，路径与渲染器都在本插件目录下', async () => {
  const ctx = stubContext();
  await apply(ctx);
  assert.equal(ctx.registered.length, 1);
  const { info, adapter, signal } = ctx.registered[0];
  assert.equal(info.id, 'three-old-cards');
  assert.equal(info.title, '三张旧牌');
  assert.equal(info.renderer, '/plugins/games/three-old-cards/board.js');
  assert.equal(signal, ctx.signal);
  assert.equal(info.seating.inviteWhale.default, true);
  for (const name of ['newGame', 'view', 'act', 'bot']) {
    assert.equal(typeof adapter[name], 'function', '缺少必填接口 ' + name);
  }
  assert.equal(typeof adapter.modelView, 'function');
});

test('每个页面都在 /plugins/games/three-old-cards/ 下并带正确类型', async () => {
  const ctx = stubContext();
  await apply(ctx);
  for (const page of ctx.pages) {
    assert.match(page.path, REGISTRY_PATH);
    assert.ok(page.path.startsWith('/plugins/games/three-old-cards/'), '越出本插件目录：' + page.path);
  }
  const table = ctx.pages.find(page => page.path === '/plugins/games/three-old-cards/table');
  assert.ok(table);
  assert.equal(table.entry?.title, '三张旧牌');
  assert.equal(table.entry?.navigation, true);
  const served = await serve(table);
  assert.match(served.body, /cl-area/);
  assert.match(served.body, /\/plugins\/games\/three-old-cards\/table\.js/);
  // 规则面板里要有"提示可以用聊天框"的钩子
  assert.match(served.body, /隐藏互动/, '规则里应当暗示还有别的玩法');
  assert.match(served.body, /不只是聊天/, '要点明聊天框不只能聊天');
  assert.match(served.body, /cl-tease/, '这段要单独高亮');
  // 输入框占位文字也要引导她去谈
  assert.match(served.body, /劝她放手/);
  // 聊天框旁边要有劝降快捷按钮
  assert.match(served.body, /cl-persuade/, '缺少劝降按钮');
  // 页脚手记
  assert.match(served.body, /旧的牌已经打出去了/, '缺少页脚手记');
  // 新手引导 / 全屏 / 结束对局
  assert.match(served.body, /id="cl-guide"/, '缺少新手引导按钮');
  assert.match(served.body, /id="cl-full"/, '缺少全屏按钮');
  assert.match(served.body, /id="cl-quit"/, '缺少结束对局按钮');
  assert.match(served.body, /id="cl-controls"/, '缺少对局控制条');
  assert.ok(ctx.pages.some(item => item.path.endsWith('/guide.js')), 'guide.js 必须注册为静态资源');
  assert.ok(ctx.pages.some(item => item.path.endsWith('/tour.js')), 'tour.js 必须注册为静态资源');
  assert.ok(ctx.pages.some(item => item.path.endsWith('/tour.json')), 'tour.json 必须注册为静态资源');
  assert.ok(ctx.apis.some(item => item.path.endsWith('/tutorial')), '教学开关必须注册为 POST 接口');

  for (const [name, type] of [['board.js', 'text/javascript'], ['board.css', 'text/css'], ['table.js', 'text/javascript']]) {
    const page = ctx.pages.find(item => item.path === '/plugins/games/three-old-cards/' + name);
    assert.ok(page, '缺少 ' + name);
    const response = await serve(page);
    assert.ok(response.headers['content-type'].includes(type));
    assert.ok(response.body.length > 0);
  }
});

test('渲染模块导出父插件要用的三个函数', () => {
  for (const name of ['renderBoard', 'renderPlayers', 'renderRanking']) {
    assert.equal(typeof board[name], 'function', '缺少 ' + name);
  }
});

test('棋盘画出 8 座堡垒与自己的手牌，暗牌不外露', () => {
  const state = newGame({ inviteWhale: true }, { random: seededRandom(4) });
  const match = { id: 'm1', version: 1, roles: ['human', 'whale'], view: view(state) };
  const { result } = withDocument(() => {
    const root = makeNode('div');
    board.renderBoard({ match, board: root, details: makeNode('p') });
    return root;
  });
  const forts = findAll(result, node => hasClass(node, 'cl-fort'));
  assert.equal(forts.length, 8, '应当画出 8 座堡垒');
  const handCards = findAll(result, node => hasClass(node, 'is-clickable'));
  assert.equal(handCards.length, state.hands[0].length, '自己的手牌全部可点');
  // 暗牌在开出前只显示背面
  const backs = findAll(result, node => hasClass(node, 'is-back'));
  // 8 张堡垒暗牌 + 她的手牌背面（只表示张数，不泄露牌面）
  assert.equal(backs.length, 8 + state.hands[1].length);
  // 对手手牌一张都不能出现在 DOM 里（按牌 id 精确检查，不靠文本）
  const shown = new Set(findAll(result, node => node.dataset?.card).map(node => node.dataset.card));
  for (const card of state.hands[1]) {
    assert.equal(shown.has(card), false, '泄露了对手手牌 ' + card);
  }
  // 公开信息（自己手牌）应当在
  for (const card of state.hands[0]) assert.ok(shown.has(card), '自己的牌没画出来 ' + card);
});

test('选牌再点堡垒会 POST 一个合法落子动作', () => {
  const state = newGame({ inviteWhale: true }, { random: seededRandom(6) });
  const match = { id: 'm2', version: 5, roles: ['human', 'whale'], view: view(state) };
  const { posted } = withDocument(() => {
    const root = makeNode('div');
    board.renderBoard({ match, board: root, details: makeNode('p') });
    const card = findAll(root, node => hasClass(node, 'is-clickable'))[0];
    card.dispatch('click');
    // 选牌后 handler 会重绘，重新找可放置的堡垒
    const fort = findAll(root, node => hasClass(node, 'is-droppable'))[0];
    assert.ok(fort, '选牌后应当出现可放置的堡垒');
    fort.dispatch('click');
    return root;
  });
  assert.equal(posted.length, 1);
  assert.equal(posted[0].url, '/plugins/games/api');
  assert.equal(posted[0].body.op, 'action');
  assert.equal(posted[0].body.id, 'm2');
  assert.equal(posted[0].body.version, 5);
  assert.match(posted[0].body.action, /^p:[SDCH]\d+:\d$/);
});

test('没选牌时点堡垒不会发请求', () => {
  const state = newGame({ inviteWhale: true }, { random: seededRandom(8) });
  const match = { id: 'm3', version: 2, roles: ['human', 'whale'], view: view(state) };
  const { posted } = withDocument(() => {
    const root = makeNode('div');
    board.renderBoard({ match, board: root, details: makeNode('p') });
    const fort = findAll(root, node => hasClass(node, 'cl-fort'))[0];
    fort.dispatch('click');
    return root;
  });
  assert.equal(posted.length, 0);
});

test('赢下堡垒时出现换牌面板，可以换也可以不换', () => {
  const state = newGame({ inviteWhale: true }, { random: seededRandom(9) });
  state.turn = 0;
  state.hands = [['SJ', 'D2'], ['D3']];
  state.prizes[0] = 'H10';
  state.forts[0] = { cards: [['SK', 'SQ'], []], winner: null, revealed: null, exchanged: null };
  const won = act(state, 'p:SJ:0').state;
  assert.equal(won.pendingSwap.seat, 0);
  const match = { id: 'm4', version: 9, roles: ['human', 'whale'], view: view(won) };

  const { posted } = withDocument(() => {
    const root = makeNode('div');
    board.renderBoard({ match, board: root, details: makeNode('p') });
    const swapBox = findAll(root, node => hasClass(node, 'cl-swap'))[0];
    assert.ok(swapBox, '应当出现换牌面板');
    const buttons = findAll(root, node => node.tagName === 'BUTTON');
    const labels = buttons.map(item => item.textContent);
    assert.ok(labels.includes('不换'), '要有「不换」按钮，实际：' + labels.join(' / '));
    const skip = buttons.find(item => item.textContent === '不换');
    skip.dispatch('click');
    return root;
  });
  assert.equal(posted.length, 1);
  assert.equal(posted[0].body.action, 'w:-');
});

test('轮到她时手牌不可点，状态栏说明在等她', () => {
  const state = newGame({ inviteWhale: true }, { random: seededRandom(10) });
  const played = act(state, 'p:' + state.hands[0][0] + ':0').state;
  const match = { id: 'm5', version: 3, roles: ['human', 'whale'], view: view(played) };
  const { posted, result } = withDocument(() => {
    const root = makeNode('div');
    board.renderBoard({ match, board: root, details: makeNode('p') });
    return root;
  });
  assert.equal(findAll(result, node => hasClass(node, 'is-clickable')).length, 0);
  assert.match(textOf(result), /正在思考/);
  assert.equal(posted.length, 0);
});

test('最近一手高亮：她刚放的堡垒和她那张牌都被标出来', () => {
  const state = newGame({ inviteWhale: true }, { random: seededRandom(13) });
  const after = act(state, 'p:' + state.hands[0][0] + ':2').state;
  const match = { id: 'm10', version: 2, roles: ['human', 'whale'], view: view(after) };
  assert.equal(match.view.last.fort, 3, '引擎要记下最近一手落在第 3 座堡垒');
  assert.equal(match.view.last.seat, 0);

  const { result } = withDocument(() => {
    const root = makeNode('div');
    board.renderBoard({ match, board: root, details: makeNode('p') });
    return root;
  });
  const fresh = findAll(result, node => hasClass(node, 'is-fresh'));
  assert.ok(fresh.length >= 2, '堡垒列与那张牌都要标记，实际 ' + fresh.length);
  const tag = findAll(result, node => hasClass(node, 'cl-fresh-tag'));
  assert.equal(tag.length, 1);
  assert.match(textOf(tag[0]), /刚放/);
  // 只有那一座堡垒被标成最近一手
  const freshForts = fresh.filter(node => hasClass(node, 'cl-fort'));
  assert.equal(freshForts.length, 1);
});

test('没邀请她时给出提示', () => {
  const state = newGame({ inviteWhale: false }, { random: seededRandom(11) });
  const match = { id: 'm6', version: 1, roles: ['human', 'bot'], view: view(state) };
  withDocument(() => {
    const root = makeNode('div');
    board.renderBoard({ match, board: root });
    assert.match(textOf(root), /没有邀请/);
    const invited = { id: 'm7', version: 1, roles: ['human', 'whale'], view: view(state) };
    const other = makeNode('div');
    board.renderBoard({ match: invited, board: other });
    assert.doesNotMatch(textOf(other), /没有邀请/);
  });
});

test('牌区以暗牌为轴镜像：她的名字贴暗牌在下方，我的名字贴暗牌在上方', () => {
  const state = newGame({ inviteWhale: true }, { random: seededRandom(14) });
  state.forts[0].cards = [['S2', 'S3'], ['H2', 'H3']];
  const match = { id: 'm11', version: 1, roles: ['human', 'whale'], view: view(state) };

  const { result } = withDocument(() => {
    const root = makeNode('div');
    board.renderBoard({ match, board: root, details: makeNode('p') });
    return root;
  });

  const fort = findAll(result, node => hasClass(node, 'cl-fort'))[0];
  const theirs = findAll(fort, node => hasClass(node, 'is-theirs'))[0];
  const mine = findAll(fort, node => hasClass(node, 'is-mine'))[0];
  assert.ok(theirs && mine, '两个牌区都要画出来');

  // 她在上方：先牌后名字（名字贴着暗牌）
  assert.equal(hasClass(theirs.children[0], 'cl-track'), true, '她的牌区应当先是牌');
  assert.equal(hasClass(theirs.children[1], 'cl-name'), true, '她的名字应当在牌下面');

  // 我在下方：先名字后牌（名字贴着暗牌）
  assert.equal(hasClass(mine.children[0], 'cl-name'), true, '我的名字应当在牌上面');
  assert.equal(hasClass(mine.children[1], 'cl-track'), true, '我的牌区应当接在名字之后');

  // 第一张牌总是贴着暗牌那一侧
  const mineSlots = findAll(mine, node => hasClass(node, 'cl-slots'))[0];
  const myChips = mineSlots.children.filter(node => node.dataset?.card);
  assert.equal(myChips[0].dataset.card, 'S2', '我的第一张牌应当最靠上（贴暗牌）');

  const theirSlots = findAll(theirs, node => hasClass(node, 'cl-slots'))[0];
  const theirChips = theirSlots.children.filter(node => node.dataset?.card);
  assert.equal(theirChips[theirChips.length - 1].dataset.card, 'H2', '她的第一张牌应当最靠下（贴暗牌）');
});

test('打完一局会给这局的人格记一笔，别人格各自算各自的', async () => {
  const ctx = stubContext();
  await apply(ctx);
  const { adapter } = ctx.registered[0];

  const playOne = name => {
    let state = adapter.newGame({ inviteWhale: true, personaName: name });
    let guard = 0;
    while (!state.finished && guard++ < 300) {
      const action = state.pendingSwap ? 'w:-' : actionsFor(state)[0]?.id;
      state = adapter.act(state, action).state;
    }
    assert.equal(state.finished, true, '一局要能打完');
  };

  assert.equal(adapter.newGame({ inviteWhale: true, personaName: '小鲸' }).level, 1, '零局时是 1 级');

  playOne('小鲸');
  assert.equal(ctx.saved.length, 1, '打完一局应当写一次进度');
  assert.equal(ctx.saved[0].file, 'progress.json');
  assert.equal(ctx.saved[0].value.personas['小鲸'].played, 1);
  assert.equal(adapter.newGame({ inviteWhale: true, personaName: '小鲸' }).level, 1, '一局还不够升级');

  playOne('小鲸');
  playOne('小鲸');
  assert.equal(ctx.saved.length, 3);
  assert.equal(ctx.saved[2].value.personas['小鲸'].played, 3);
  assert.equal(adapter.newGame({ inviteWhale: true, personaName: '小鲸' }).level, 2, '满三局升到 2 级');
  assert.equal(adapter.newGame({ inviteWhale: true, personaName: '小鲸' }).played, 3, '下一局会带着此前局数');

  // 换一个人格：等级不继承
  assert.equal(adapter.newGame({ inviteWhale: true, personaName: '小鲸·腹黑' }).level, 1, '别人格应当从 1 级开始');

  // 进度接口回读到的是每个人格各自的等级
  const api = ctx.pages.find(item => item.path === '/plugins/games/three-old-cards/progress');
  assert.ok(api, '进度接口必须用 GET 注册（ctx.web.api 只认 POST）');
  assert.equal(ctx.apis.some(item => item.path.endsWith('/progress')), false, '不能注册成 POST 接口');
  const sent = [];
  await api.handler({}, { setHeader() {}, end(value) { sent.push(value); } }, {});
  const payload = JSON.parse(sent[0]);
  assert.equal(payload.personas.length, 1);
  assert.equal(payload.personas[0].key, '小鲸');
  assert.equal(payload.personas[0].level, 2);
  assert.equal(payload.personas[0].played, 3);
  assert.equal(payload.personas[0].won + payload.personas[0].lost + payload.personas[0].draw, 3, '胜+负+和应当等于总局数');
  assert.equal(payload.recent.length, 3, '战绩里应当有最近对局');
  assert.equal(payload.recent[0].persona, '小鲸');
});

test('投降要点两次：第一次只是进确认态，第二次才提交', () => {
  const state = newGame({ inviteWhale: true }, { random: seededRandom(16) });
  const match = { id: 'm12', version: 1, roles: ['human', 'whale'], view: view(state) };

  // 第一次点击：只进入确认态，不发请求
  const first = withDocument(() => {
    const root = makeNode('div');
    board.renderBoard({ match, board: root, details: makeNode('p') });
    const button = findAll(root, node => node.tagName === 'BUTTON')[0];
    assert.ok(button, '轮到自己时应当有投降按钮');
    assert.match(textOf(button), /投降/);
    button.dispatch('click');
    return root;
  });
  assert.equal(first.posted.length, 0, '第一次点击不能直接投降');
  assert.match(textOf(findAll(first.result, node => node.tagName === 'BUTTON')[0]), /确定投降/);

  // 第二次点击：才提交
  const second = withDocument(() => {
    const root = makeNode('div');
    board.renderBoard({ match, board: root, details: makeNode('p') });
    const button = findAll(root, node => node.tagName === 'BUTTON')[0];
    assert.match(textOf(button), /确定投降/, '确认态应当保留');
    button.dispatch('click');
    return root;
  });
  assert.equal(second.posted.length, 1, '第二次点击要提交一次');
  assert.deepEqual(second.posted[0].body, { op: 'action', id: 'm12', version: 1, action: 'surrender' });
});

test('轮到她时没有投降按钮', () => {
  const state = newGame({ inviteWhale: true }, { random: seededRandom(17) });
  const played = act(state, 'p:' + state.hands[0][0] + ':0').state;
  const match = { id: 'm13', version: 2, roles: ['human', 'whale'], view: view(played) };
  withDocument(() => {
    const root = makeNode('div');
    board.renderBoard({ match, board: root, details: makeNode('p') });
    assert.equal(findAll(root, node => node.tagName === 'BUTTON').length, 0);
  });
});

test('换牌面板里的花色按红黑上色（红桃方块不能是黑的）', () => {
  const state = newGame({ inviteWhale: true }, { random: seededRandom(19) });
  state.turn = 0;
  state.hands = [['D2', 'H3'], ['C4']];
  state.prizes[0] = 'H10'; // 红桃，必须显示成红色
  state.forts[0] = { cards: [['SK', 'SQ'], []], winner: null, revealed: null, exchanged: null };
  const won = act(state, 'p:D2:0').state;
  const match = { id: 'm15', version: 9, roles: ['human', 'whale'], view: view(won) };

  withDocument(() => {
    const root = makeNode('div');
    board.renderBoard({ match, board: root, details: makeNode('p') });
    const reds = findAll(root, node => hasClass(node, 'cl-inline-suit') && hasClass(node, 'is-red'));
    assert.ok(reds.length > 0, '红桃/方块的花色必须带 is-red');
    const redText = reds.map(node => node.textContent).join('');
    assert.match(redText, /[♥♦]/, '红色花色应当是 ♥ 或 ♦');
  });
});

test('教学内容覆盖牌型、空门与胜负条件', () => {
  const guide = readFileSync(new URL('../web/guide.js', import.meta.url), 'utf8');
  for (const topic of ['同花顺', '豹子', '顺子', '杂牌', '空门', '两端', '三张']) {
    assert.ok(guide.includes(topic), '教学里缺少要点：' + topic);
  }
  const tour = JSON.parse(readFileSync(new URL('../web/tour.json', import.meta.url), 'utf8'));
  assert.ok(Array.isArray(tour.frames) && tour.frames.length >= 8, '回放帧数太少');
  assert.ok(tour.frames.at(-1).view.result, '回放必须能看到终局');
});

test('升级兼容：给旧存档补上 quit 动作', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cl-migrate-'));
  try {
    const old = {
      id: 'old', gameId: 'three-old-cards', finished: false,
      view: { actions: [{ id: 'p:S2:0', label: '落子' }, { id: 'surrender', label: '投降' }] },
    };
    const other = { id: 'other', gameId: 'gomoku', finished: false, view: { actions: [] } };
    const done = {
      id: 'done', gameId: 'three-old-cards', finished: true,
      view: { actions: [] },
    };
    await writeFile(join(dir, 'old.json'), JSON.stringify(old));
    await writeFile(join(dir, 'other.json'), JSON.stringify(other));
    await writeFile(join(dir, 'done.json'), JSON.stringify(done));

    const patched = await migrateOldMatches(new URL('file://' + dir.replace(/\\/g, '/') + '/'));
    assert.equal(patched, 1, '只该改那一局未结束的三张旧牌');

    const after = JSON.parse(await readFile(join(dir, 'old.json'), 'utf8'));
    assert.ok(after.view.actions.some(item => item.id === 'quit'), '补上了 quit');
    assert.equal(after.view.actions.length, 3, '原有动作不能丢');

    const untouched = JSON.parse(await readFile(join(dir, 'other.json'), 'utf8'));
    assert.equal(untouched.view.actions.length, 0, '别的游戏不动');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('升级兼容：目录不存在时不抛错', async () => {
  const count = await migrateOldMatches(new URL('file:///D:/no-such-dir-for-test/'));
  assert.equal(count, 0);
});

test('群对战：POST /guest 之后开的那一局带客串名字', async () => {
  const ctx = stubContext();
  await apply(ctx);
  const registered = ctx.registered;
  const adapter = registered[0]?.adapter;
  assert.ok(adapter, '应当注册了适配器');
  assert.equal(typeof adapter.newGame, 'function');

  // 正常情况下没有客串
  const plain = adapter.newGame({ inviteWhale: false });
  assert.equal(plain.guest ?? null, null, '普通开局不该带客串');

  // 打开客串开关后再开
  const guestApi = ctx.apis.find(item => item.path.endsWith('/guest'));
  assert.ok(guestApi, '应当有 /guest 接口');
  let body = '';
  await guestApi.handler(
    (async function* () { yield Buffer.from(JSON.stringify({ name: '阿伟' })); })(),
    { setHeader: () => {}, end: value => { body = value; } },
  );
  assert.equal(JSON.parse(body).guest, '阿伟');

  const guest = adapter.newGame({ inviteWhale: false });
  assert.equal(guest.guest?.name, '阿伟', '这一局应当带客串名字');
  const shown = adapter.view(guest);
  assert.equal(shown.guest?.name, '阿伟', '页面和她的模型视图都要能看到');

  // 只影响这一局
  const next = adapter.newGame({ inviteWhale: false });
  assert.equal(next.guest ?? null, null, '客串只注入一次');
});
test('席位与结算面板能渲染，缺字段也不抛错', () => {
  const state = newGame({ inviteWhale: true }, { random: seededRandom(12) });
  const match = { id: 'm8', version: 1, roles: ['human', 'whale'], view: view(state) };
  withDocument(() => {
    const players = makeNode('div');
    assert.doesNotThrow(() => board.renderPlayers({ match, root: players }));
    assert.match(textOf(players), /手牌/);
    const ranking = makeNode('div');
    assert.doesNotThrow(() => board.renderRanking({ match, root: ranking }));
    for (const broken of [{}, { view: {} }, { view: { forts: [] } }, null]) {
      assert.doesNotThrow(() => board.renderBoard({ match: broken, board: makeNode('div') }));
      assert.doesNotThrow(() => board.renderPlayers({ match: broken, root: makeNode('div') }));
      assert.doesNotThrow(() => board.renderRanking({ match: broken, root: makeNode('div') }));
    }
  });
});
