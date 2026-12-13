/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { createAdapter } from './src/rules.mjs';
import {
  defaultProgress, levelFor, listProgress, listRecent, normalizeProgress, personaKey, recordGame, statsFor,
} from './src/progress.mjs';

const id = 'three-old-cards';
const title = '三张旧牌';
// 必须落在本子插件自己的公开路径下：/plugins/games/<本插件目录名>/
const base = '/plugins/games/' + id + '/';
const PROGRESS_FILE = 'progress.json';

// 静态资源每次请求现读：改完界面只要刷新浏览器，不必重载插件。
const assets = [
  ['board.js', 'text/javascript; charset=utf-8'],
  ['board.css', 'text/css; charset=utf-8'],
  ['table.js', 'text/javascript; charset=utf-8'],
  ['guide.js', 'text/javascript; charset=utf-8'],
  ['tour.js', 'text/javascript; charset=utf-8'],
  ['tour.json', 'application/json; charset=utf-8'],
] as const;
const tableUrl = new URL('./web/table.html', import.meta.url);

const info = {
  id,
  title,
  category: '牌类',
  description: '48 张牌、8 座堡垒。你先摸后打，每侧最多放三张；能证明某座堡垒必胜就可以提前拿下。',
  tags: ['8 座堡垒', '推理锁胜', '可复盘'],
  renderer: base + 'board.js',
  // 默认邀请她上桌。取消勾选时换成内置机器人。
  seating: { inviteWhale: { default: true } },
};

// 升级兼容：对局存档里的 view.actions 是开桌那一刻算出来的。
// 旧版本没有 quit 这个动作，页面却会显示"结束这一局"，
// 于是平台拿旧动作列表校验就报 400。开桌时补上，不必先打一手。
export async function migrateOldMatches(dir = new URL('../../data/matches/', import.meta.url)): Promise<number> {
  let names: string[] = [];
  try {
    names = await readdir(dir);
  } catch {
    return 0; // 存档目录还不存在：全新安装，无需迁移
  }
  let patched = 0;
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const url = new URL(name, dir);
    try {
      const match = JSON.parse(await readFile(url, 'utf8'));
      if (match?.gameId !== id || match.finished) continue;
      if (!Array.isArray(match?.view?.actions)) continue;
      if (match.view.actions.some((item: any) => item?.id === 'quit')) continue;
      match.view.actions.push({ id: 'quit', label: '结束这一局' });
      await writeFile(url, JSON.stringify(match));
      patched += 1;
    } catch {
      // 单个文件读不动/写失败不影响其他对局，也不该拖垮插件加载
    }
  }
  return patched;
}
export async function apply(ctx: any) {
  const games = ctx.get('games');

  // 棋力与战绩：每个人格各自积累，存在本插件自己的 data/ 里。
  // 教学局开关：页面先 POST 到这里，下一次开桌就带教学模式
  let tutorialNext = false;
  // 群对战：下一局替谁开
  let guestNext = null;
  let progress = defaultProgress();
  try {
    progress = normalizeProgress(await ctx.config.read(PROGRESS_FILE));
  } catch {
    progress = defaultProgress();
  }

  const adapter = createAdapter({
    signal: ctx.signal,
    skill: seating => {
      const stats = statsFor(progress, seating?.personaName);
      return { level: levelFor(stats.played), played: stats.played };
    },
  });

  // 把教学模式注入下一局的状态（平台的开桌参数只认 inviteWhale/botCount）
  const baseNewGame = adapter.newGame;
  adapter.newGame = function newGame(seating: any) {
    const state = baseNewGame(seating);
    if (tutorialNext && state && typeof state === 'object') {
      state.tutorial = true;
      tutorialNext = false;
    }
    if (guestNext && state && typeof state === 'object') {
      state.guest = { name: guestNext };
      guestNext = null;
    }
    return state;
  };

  const baseAct = adapter.act;
  adapter.act = function act(state: any, action: any) {
    const result = baseAct(state, action);
    // 主动收桌不算对局，别污染战绩。
    if (!state.finished && result.state?.finished && result.state.result?.outcome !== 'quit' && !result.state.tutorial && !result.state.guest) {
      const key = personaKey(state?.seats?.[1]?.name);
      progress = recordGame(progress, key, {
        outcome: result.state.result?.outcome ?? 'draw',
        at: new Date().toISOString(),
      });
      Promise.resolve(ctx.config.save(PROGRESS_FILE, progress)).catch(() => {});
    }
    return result;
  };

  // 让升级前开的老对局也能直接收局。
  // 这里必须等它跑完再注册：否则页面可能先加载、玩家先点，又撞上旧动作列表。
  try {
    const migrated = await migrateOldMatches();
    if (migrated > 0) ctx.logger?.info?.('三张旧牌：已给 ' + migrated + ' 局旧存档补上结束对局动作');
  } catch {
    // 迁移失败不该挡住插件加载
  }

  await games.registerGame(info, adapter, ctx.signal);

  // 教学开关：只接受 POST，页面点「新手引导」时调用
  // 群对战：页面在开桌之前调用，告诉这次替谁打
  ctx.web.api(base + 'guest', async (req: any, res: any) => {
    const chunks: any[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    guestNext = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 24) : null;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: true, guest: guestNext }));
  });

  ctx.web.api(base + 'tutorial', (_req: any, res: any) => {
    tutorialNext = true;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: true }));
  });

  // 本插件自己的桌面页：堡垒图占主区，聊天在右侧。
  ctx.web.page(base + 'table', async (_req: any, res: any) => {
    const html = await readFile(tableUrl, 'utf8');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, must-revalidate');
    res.end(html);
  }, { title, settings: true, navigation: true });

  // 只读的棋力与战绩，给桌面页用。
  // 注意：ctx.web.api 只注册 POST，页面是用 GET 拉的，所以必须用 page 注册。
  ctx.web.page(base + 'progress', (_req: any, res: any) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ personas: listProgress(progress), recent: listRecent(progress) }));
  });

  for (const [name, mime] of assets) {
    const url = new URL('./web/' + name, import.meta.url);
    ctx.web.page(base + name, async (_req: any, res: any) => {
      const body = await readFile(url);
      res.setHeader('Content-Type', mime);
      res.setHeader('Cache-Control', 'no-store, must-revalidate');
      res.end(body);
    });
  }
}
