/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
// 三张旧牌 自己的桌面页：堡垒图占主区，聊天在右侧。只走平台的公开 HTTP 接口。
import { renderGame, resetSelection } from './board.js';
import { mountRulesGallery } from './guide.js';

const API = '/plugins/games/api';
const GAME = 'three-old-cards';
const PROGRESS_API = '/plugins/games/three-old-cards/progress';

const area = document.getElementById('cl-area');
const meta = document.getElementById('cl-meta');
const levelLine = document.getElementById('cl-level');
const recordBody = document.getElementById('cl-record-body');
const persuade = document.getElementById('cl-persuade');
const PERSUADE_TEXT = '这局你翻不了了，认输吧。';
const startPanel = document.getElementById('cl-start');
const openButton = document.getElementById('cl-open');
const invite = document.getElementById('cl-invite');
const settle = document.getElementById('cl-settle');
const controls = document.getElementById('cl-controls');
const quitButton = document.getElementById('cl-quit');
const againButton = document.getElementById('cl-again');
const controlsHint = document.getElementById('cl-control-hint');
const alertLine = document.getElementById('cl-alert');
const coachLine = document.getElementById('cl-coach');
const guideButton = document.getElementById('cl-guide');
const fullButton = document.getElementById('cl-full');
// 轮到她时点结束：先排队，等她这一手走完立刻收局
let quitQueued = false;
const recover = document.getElementById('cl-recover');
const chatList = document.getElementById('cl-chat');
const playersLabel = document.getElementById('cl-players');
const form = document.getElementById('cl-form');
const input = document.getElementById('cl-text');
const hint = document.getElementById('cl-hint');

let current = null;
let data = null;
let busy = false;
let pollTimer = null;
let chatCount = -1;
let lastFinished = false;

function requestId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return 'req-' + Date.now() + '-' + Math.random().toString(16).slice(2, 10);
}

async function json(url, options) {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(body.error || '暂时无法连接游戏桌');
  return body;
}

function post(command) {
  return json(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  });
}

function settled(match) {
  if (!match?.finished) return false;
  const mode = match.contextMode ?? (match.keepReflection === false ? 'off' : 'summary');
  return mode === 'off' || ['saved', 'stopped'].includes(match.reflectionStatus);
}

function nameOf(match, seat) {
  return match?.view?.players?.[seat]?.name ?? '同桌';
}

// 把文本里的 ♥ ♦ 染红（聊天和解说都用到）
function paintSuits(text) {
  const frag = document.createDocumentFragment();
  let buffer = '';
  const flush = () => {
    if (!buffer) return;
    const span = document.createElement('span');
    span.textContent = buffer;
    frag.append(span);
    buffer = '';
  };
  for (const ch of String(text ?? '')) {
    if (ch === '♥' || ch === '♦') {
      flush();
      const span = document.createElement('span');
      span.className = 'cl-red-suit';
      span.textContent = ch;
      frag.append(span);
    } else {
      buffer += ch;
    }
  }
  flush();
  return frag;
}

function renderChat(match) {
  const events = (match?.events ?? []).filter(event => event.kind === 'chat');
  if (events.length === chatCount && chatList.childElementCount) return;
  chatCount = events.length;
  const atBottom = chatList.scrollHeight - chatList.scrollTop - chatList.clientHeight < 40;
  chatList.replaceChildren();
  if (!events.length) {
    chatList.append(Object.assign(document.createElement('p'), { className: 'cl-empty', textContent: '还没有人说话。' }));
    return;
  }
  for (const event of events) {
    const row = document.createElement('div');
    row.className = 'cl-bubble' + (event.seat === 0 ? ' is-me' : '');
    const who = document.createElement('span');
    who.className = 'cl-bubble-who';
    who.textContent = nameOf(match, event.seat) + (event.phase === 'postgame' ? ' · 局后' : '');
    const body = document.createElement('p');
    body.className = 'cl-bubble-text';
    body.append(paintSuits(event.text));
    row.append(who, body);
    chatList.append(row);
  }
  if (atBottom) chatList.scrollTop = chatList.scrollHeight;
}

function renderAlerts(match) {
  recover.replaceChildren();
  const error = data?.error;
  const noWhale = Boolean(match?.id) && !(match.roles ?? []).includes('whale');
  if (!error && !noWhale) {
    recover.hidden = true;
    return;
  }
  recover.hidden = false;
  recover.classList.toggle('is-warn', !error && noWhale);
  if (error) {
    const text = document.createElement('p');
    text.className = 'cl-hint';
    text.textContent = '这一手暂停了：' + error;
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'cl-primary';
    retry.textContent = '重试这一步';
    retry.addEventListener('click', async () => {
      retry.disabled = true;
      try {
        await post({ op: 'retry', id: match.id });
        await refresh();
      } catch (retryError) {
        text.textContent = retryError.message;
      } finally {
        retry.disabled = false;
      }
    });
    recover.append(text, retry);
  }
  if (noWhale) {
    const text = document.createElement('p');
    text.className = 'cl-hint';
    text.textContent = '这局没有邀请她：对面是内置机器人，不会说话，也不会记得这局。开新局时勾上「邀请」。';
    recover.append(text);
  }
}

function renderSettlement(match) {
  if (!match.finished) {
    settle.hidden = true;
    settle.replaceChildren();
    return;
  }
  settle.hidden = false;
  settle.replaceChildren();
  const outcome = match.view?.result?.outcome;
  const title = document.createElement('p');
  title.className = 'cl-outcome ' + (outcome ? 'is-' + outcome : '');
  title.textContent = outcome === 'you' ? '你赢了这局'
    : outcome === 'ai' ? (nameOf(match, 1) + '赢了这局')
      : outcome === 'draw' ? '和棋' : '本局结束';
  settle.append(title);
  if (match.view?.result?.text) {
    const text = document.createElement('p');
    text.className = 'cl-verdict';
    text.textContent = match.view.result.text;
    settle.append(text);
  }
  const line = document.createElement('p');
  line.className = 'cl-hint';
  if (match.reflectionStatus === 'pending' || match.reflectionStatus === 'writing') line.textContent = '正在把这局的记录写回主干会话…';
  else if (match.contextMode === 'off') line.textContent = '这局没有邀请她，只留了本地记录。';
  else line.textContent = '这局已记在游戏平台的历史里，也可以回主干会话里继续聊。';
  settle.append(line);

}

function render() {
  const match = current?.match ?? null;
  if (controls) controls.hidden = true;
  if (!data) return;
  if (!data.games?.some(game => game.id === GAME)) {
    meta.textContent = '三张旧牌 插件未启用。';
    startPanel.hidden = true;
    settle.hidden = true;
    return;
  }
  const other = data.active && data.active.gameId !== GAME && !settled(data.active);
  if (other) {
    meta.textContent = '';
    startPanel.hidden = true;
    settle.hidden = true;
    area.replaceChildren(Object.assign(document.createElement('p'), {
      className: 'cl-hint', textContent: '当前桌被《' + data.active.title + '》占用，先收桌再开一局。',
    }));
    return;
  }

  if (!match || settled(match)) {
    quitQueued = false;
    startPanel.hidden = Boolean(match);
    updateControls(match);
    meta.textContent = match ? '上一局已结束' : '还没有开局';
    playersLabel.textContent = '';
    resetSelection();
    area.replaceChildren();
    renderAlerts(null);
    if (match) {
      renderChat(match);
      renderSettlement(match);
    } else {
      chatList.replaceChildren();
      settle.hidden = true;
      settle.replaceChildren();
    }
    return;
  }

  startPanel.hidden = true;
  settle.hidden = true;
  if (controls) {
    controls.hidden = false;
  }
  updateControls(match);
  const players = match.view?.players ?? [];
  const guestName = match.view?.guest?.name;
  meta.textContent = (match.view?.tutorial ? '教学局 · 不计战绩 · ' : '')
    + (guestName ? '群对战 · ' + guestName + ' · 不计战绩 · ' : '')
    + players.map(player => player.name).join(' vs ')
    + ' · 已放 ' + (match.view?.round ? match.view.round - 1 : 0) + ' 张';
  if (levelLine) {
    const skill = match.view?.level || 1;
    const before = match.view?.played || 0;
    levelLine.textContent = '她的棋力 ' + skill + ' 级 · 此前已对弈 ' + before + ' 局';
  }
  const waiting = match.view?.pendingSwap;
  playersLabel.textContent = match.view?.finished ? '已结算'
    : waiting ? (waiting.seat === 0 ? '等你换牌' : '等她换牌')
      : (match.view?.current === 0 ? '轮到你了' : '等她出牌');
  if (coachLine) {
    const said = match.view?.tutorialTip;
    const advice = match.view?.coach;
    const lines = [said, advice].filter(Boolean);
    coachLine.replaceChildren();
    if (lines.length) {
      const who = document.createElement('span');
      who.className = 'cl-coach-who';
      who.textContent = '小鲸正在引导';
      const text = document.createElement('span');
      text.className = 'cl-coach-text';
      text.append(paintSuits(lines.join('　')));
      coachLine.append(who, text);
    }
    coachLine.hidden = lines.length === 0;
  }
  if (match.view?.tutorial) showFinal(match);
  showTutorialEvent(match);
  renderGame(area, match, { onPlace: place, onSelect: () => render() });
  renderChat(match);
  renderAlerts(match);
  if (match.finished) renderSettlement(match);
  bridge?.onMatch?.(match);
}

function renderRecord(info) {
  if (!recordBody) return;
  recordBody.replaceChildren();
  const list = Array.isArray(info?.personas) ? info.personas : [];
  if (!list.length) {
    recordBody.append(Object.assign(document.createElement('p'), {
      className: 'cl-hint', textContent: '还没有对局记录，打完一局就会出现在这里。',
    }));
    return;
  }
  const table = document.createElement('table');
  table.className = 'cl-table';
  const head = document.createElement('tr');
  for (const label of ['人格', '对局', '她赢', '你赢', '和棋', '胜率']) {
    const cell = document.createElement('th');
    cell.textContent = label;
    head.append(cell);
  }
  table.append(head);
  for (const item of list) {
    const row = document.createElement('tr');
    for (const value of [item.key + '（' + item.level + ' 级）', item.played, item.won, item.lost, item.draw, item.winRate + '%']) {
      const cell = document.createElement('td');
      cell.textContent = String(value);
      row.append(cell);
    }
    table.append(row);
  }
  recordBody.append(table);

  const recent = Array.isArray(info.recent) ? info.recent : [];
  if (!recent.length) return;
  const title = document.createElement('p');
  title.className = 'cl-hint';
  title.textContent = '最近对局';
  recordBody.append(title);
  const listNode = document.createElement('ul');
  listNode.className = 'cl-recent';
  for (const item of recent) {
    const line = document.createElement('li');
    const when = item.at ? new Date(item.at).toLocaleString('zh-CN', { hour12: false }).replaceAll('/', '-') : '';
    const result = item.outcome === 'ai' ? '她赢了' : item.outcome === 'you' ? '你赢了' : '和棋';
    line.textContent = when + ' · ' + item.persona + ' · ' + result;
    listNode.append(line);
  }
  recordBody.append(listNode);
}

async function loadProgress() {
  try {
    const info = await json(PROGRESS_API);
    renderRecord(info);
    if (!levelLine) return;
    const list = Array.isArray(info.personas) ? info.personas : [];
    if (!list.length) {
      levelLine.textContent = '还没有对局记录';
      return;
    }
    levelLine.textContent = list
      .map(item => item.key + ' ' + item.level + ' 级（' + item.name + '）· ' + item.played + ' 局')
      .join('　｜　');
  } catch (error) {
    if (levelLine) levelLine.textContent = '';
    if (recordBody) {
      recordBody.replaceChildren(Object.assign(document.createElement('p'), {
        className: 'cl-hint', textContent: '读不到战绩：' + error.message,
      }));
    }
  }
}

async function refresh() {
  try {
    data = await json(API);
    const active = data.active && data.active.gameId === GAME ? data.active : null;
    if (active) {
      const same = current?.match?.id === active.id && current?.match?.version === active.version;
      current = { match: active, view: active.view };
      if (!same) chatCount = -1;
      if (active.finished && !lastFinished) loadProgress();
      lastFinished = Boolean(active.finished);
    } else if (current) {
      current = null;
      chatCount = -1;
      lastFinished = false;
      resetSelection();
    }
    render();
  } catch (error) {
    meta.textContent = error.message;
  } finally {
    schedulePoll();
  }
}

function schedulePoll() {
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = setTimeout(() => {
    if (document.hidden) return;
    refresh();
  }, 1500);
}

async function place(actionId) {
  if (busy || !current?.match) return;
  busy = true;
  try {
    await post({ op: 'action', id: current.match.id, version: current.match.version, action: actionId });
    resetSelection();
    if (alertLine) alertLine.hidden = true;
  } catch (error) {
    hint.textContent = error.message;
    if (alertLine) { alertLine.textContent = '这一下没成功：' + error.message; alertLine.hidden = false; }
  } finally {
    busy = false;
    refresh();
  }
}

async function startGame(seating) {
  if (busy) return;
  busy = true;
  if (openButton) openButton.disabled = true;
  try {
    const withWhale = seating?.inviteWhale ?? invite.checked;
    await post({ op: 'start', gameId: GAME, seating: { inviteWhale: withWhale } });
    current = null;
    chatCount = -1;
    lastFinished = false;
    quitQueued = false;
    resetSelection();
    if (alertLine) alertLine.hidden = true;
    await refresh();
  } catch (error) {
    hint.textContent = error.message;
    if (alertLine) {
      alertLine.textContent = '开不了局：' + error.message;
      alertLine.hidden = false;
    }
  } finally {
    busy = false;
    if (openButton) openButton.disabled = false;
  }
}

openButton?.addEventListener('click', startGame);

form.addEventListener('submit', async event => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text || !current?.match || busy) return;
  busy = true;
  try {
    await post({ op: 'chat', id: current.match.id, text, requestId: requestId() });
    input.value = '';
    chatCount = -1;
    await refresh();
  } catch (error) {
    hint.textContent = error.message;
  } finally {
    busy = false;
  }
});

mountRulesGallery();
// 新手引导：先在插件里打开教学模式，然后直接开一局跟她打的教学局
guideButton?.addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  try {
    if (invite) invite.checked = true;
    const response = await fetch('/plugins/games/three-old-cards/tutorial', { method: 'POST' });
    if (!response.ok) throw Error('HTTP ' + response.status);
  } catch (error) {
    if (alertLine) {
      alertLine.textContent = '教学局开不了：' + error.message;
      alertLine.hidden = false;
    }
    busy = false;
    return;
  }
  busy = false;
  startGame();
});
fullButton?.addEventListener('click', toggleFullscreen);
quitButton?.addEventListener('click', tryQuit);

function tryQuit() {
  const match = current?.match;
  if (!match) return;
  if (match.view?.current === 0 && !match.view?.pendingSwap) {
    quitQueued = false;
    place('quit');
    return;
  }
  quitQueued = true;
  render();
}

// ---- 终局弹窗：赢或输都给一句话收尾 ----
const finalShown = new Set();

function showFinal(match) {
  if (!match.view?.tutorial || !match.view?.finished) return;
  const key = 'final-' + match.id;
  if (finalShown.has(key)) return;
  finalShown.add(key);
  const root = document.getElementById('cl-guide-root');
  if (!root) return;
  root.hidden = false;
  root.replaceChildren();
  const outcome = match.view?.result?.outcome;
  const title = outcome === 'you' ? '你赢下了这局' : outcome === 'ai' ? '她赢了这局' : '这局结束';
  const text = outcome === 'you'
    ? '你凑到了获胜条件，这局是你的。记住刚才怎么赢的：抢两端、别留空门、第三张牌想清楚再放。'
    : outcome === 'ai'
      ? '这局她赢了。看看是哪一步让她先成型——下一局把空门补上，别让她白拿一座。'
      : match.view?.result?.text ?? '这一局结束了。';
  const box = document.createElement('div');
  box.className = 'cl-guide-box';
  const head = document.createElement('div');
  head.className = 'cl-guide-head';
  const label = document.createElement('span');
  label.className = 'cl-guide-step';
  label.textContent = title;
  head.append(label);
  box.append(head);
  const say = document.createElement('div');
  say.className = 'cl-guide-say';
  const who = document.createElement('span');
  who.className = 'cl-guide-who';
  who.textContent = '小鲸';
  const body = document.createElement('span');
  body.className = 'cl-guide-text';
  body.textContent = text;
  say.append(who, body);
  box.append(say);
  const foot = document.createElement('div');
  foot.className = 'cl-guide-foot';
  const nav = document.createElement('div');
  nav.className = 'cl-form-buttons';
  const ok = document.createElement('button');
  ok.className = 'cl-btn';
  ok.type = 'button';
  ok.textContent = '知道了';
  ok.addEventListener('click', () => { root.hidden = true; root.replaceChildren(); });
  const again = document.createElement('button');
  again.className = 'cl-primary';
  again.type = 'button';
  again.textContent = '再来一局';
  again.addEventListener('click', () => {
    root.hidden = true;
    root.replaceChildren();
    quitQueued = false;
    const withWhale = current?.match?.view?.players?.some(player => player.role === 'whale') ?? true;
    startGame({ inviteWhale: withWhale });
  });
  nav.append(ok, again);
  foot.append(nav);
  box.append(foot);
  root.append(box);
}
// ---- 教学弹窗：堡垒易主时讲一次"输赢是暂时的" ----
const seenEvents = new Set();

function showTutorialEvent(match) {
  if (match.view?.finished) return;
  const events = match.view?.tutorialEvents ?? [];
  const next = events.find(event => !seenEvents.has(event.id));
  if (!next) return;
  seenEvents.add(next.id);
  const root = document.getElementById('cl-guide-root');
  if (!root) return;
  root.hidden = false;
  root.replaceChildren();

  const box = document.createElement('div');
  box.className = 'cl-guide-box';
  const head = document.createElement('div');
  head.className = 'cl-guide-head';
  const label = document.createElement('span');
  label.className = 'cl-guide-step';
  label.textContent = '堡垒 ' + next.fort + ' ' + (next.winner === 0 ? '归你' : next.winner === 1 ? '归她' : '打平');
  head.append(label);
  box.append(head);

  const say = document.createElement('div');
  say.className = 'cl-guide-say';
  const who = document.createElement('span');
  who.className = 'cl-guide-who';
  who.textContent = '小鲸';
  const text = document.createElement('span');
  text.className = 'cl-guide-text';
  text.textContent = '这一座先分出了归属，但输赢是暂时的——整局的胜负看的是：最左和最右两座都归一人，或者连着三座，或者任意四座。'
    + '接下来赢下这一座的人可以翻开暗牌、用一张手牌把它换走（换出的牌会公开）。轮到你换的时候，下面会直接出现可选的牌。';
  say.append(who, text);
  box.append(say);

  const foot = document.createElement('div');
  foot.className = 'cl-guide-foot';
  const nav = document.createElement('div');
  nav.className = 'cl-form-buttons';
  const ok = document.createElement('button');
  ok.className = 'cl-primary';
  ok.type = 'button';
  ok.textContent = '知道了';
  ok.addEventListener('click', () => { root.hidden = true; root.replaceChildren(); });
  nav.append(ok);
  foot.append(nav);
  box.append(foot);

  root.append(box);
}
// 控制条：进行中显示"结束这一局"，结束后原地换成"再来一局"
function updateControls(match) {
  if (!controls) return;
  if (!match) { controls.hidden = true; return; }
  controls.hidden = false;
  const finished = Boolean(match.finished);
  if (quitButton) {
    quitButton.hidden = finished;
    if (!finished) {
      const mine = match.view?.current === 0 && !match.view?.pendingSwap;
      quitButton.disabled = false;
      quitButton.textContent = quitQueued ? '等她这一手走完就结束…' : '结束这一局';
      quitButton.title = mine ? '' : '现在轮到她，点一下会在她这手走完后收局';
      if (quitQueued && mine) { quitQueued = false; place('quit'); }
    }
  }
  if (againButton) againButton.hidden = !finished;
  if (controlsHint) {
    controlsHint.textContent = finished
      ? '这局结束了。'
      : '想收手随时可以结束，这一局不会记进战绩。';
  }
}

againButton?.addEventListener('click', () => {
  quitQueued = false;
  const withWhale = current?.match?.view?.players?.some(player => player.role === 'whale') ?? true;
  startGame({ inviteWhale: withWhale });
});
document.addEventListener('fullscreenchange', () => {
  if (fullButton) fullButton.textContent = document.fullscreenElement ? '退出全屏' : '全屏';
});

function toggleFullscreen() {
  const app = document.querySelector('.cl-app');
  if (!document.fullscreenElement) {
    (app?.requestFullscreen?.() ?? Promise.resolve()).then(() => { app.scrollTop = 0; }).catch(() => {});
  } else {
    (document.exitFullscreen?.() ?? Promise.resolve()).catch(() => {});
  }
}

persuade?.addEventListener('click', async () => {
  if (!current?.match || busy) return;
  busy = true;
  persuade.disabled = true;
  try {
    await post({ op: 'chat', id: current.match.id, text: PERSUADE_TEXT, requestId: requestId() });
    chatCount = -1;
    await refresh();
  } catch (error) {
    hint.textContent = error.message;
  } finally {
    busy = false;
    persuade.disabled = false;
  }
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    loadProgress();
    refresh();
  }
});

loadProgress();
refresh();

// ---- 群对战桥接（插件不存在时静默跳过）----
let bridge = null;
import('/plugins/games/qq-table/bridge.js').then(module => {
  bridge = module.attach({
    // 只接三张旧牌的指令；五子棋的开局交给五子棋牌桌页
    game: 'three-old-cards',
    getMatch: () => current?.match ?? null,
    place: actionId => place(actionId),
    say: text => {
      const match = current?.match;
      if (!match) return Promise.resolve();
      return post({ op: 'chat', id: match.id, text, requestId: requestId() });
    },
    startGuest: async name => {
      // 页面可能正在刷新，等它空下来再开局；否则 startGame 会直接 return，指令就丢了
      const deadline = Date.now() + 8000;
      while (busy && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 300));
      await fetch('/plugins/games/three-old-cards/guest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      if (invite) invite.checked = true;
      await startGame({ inviteWhale: true });
      // 还是没开起来就说一声，别让群里干等
      await new Promise(resolve => setTimeout(resolve, 800));
      if (!current?.match) {
        await fetch('/plugins/games/qq-table/say', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: '牌桌没开起来：请确认三张旧牌的牌桌页开着，并且没有正在进行的对局。' }),
        }).catch(() => {});
      }
    },
  });
}).catch(() => {
  bridge = null;
});