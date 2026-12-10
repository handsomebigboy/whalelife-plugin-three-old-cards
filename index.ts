/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { readFile } from 'node:fs/promises';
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

export async function apply(ctx: any) {
  const games = ctx.get('games');

  // 棋力与战绩：每个人格各自积累，存在本插件自己的 data/ 里。
  // 教学局开关：页面先 POST 到这里，下一次开桌就带教学模式
  let tutorialNext = false;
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
    return state;
  };

  const baseAct = adapter.act;
  adapter.act = function act(state: any, action: any) {
    const result = baseAct(state, action);
    // 主动收桌不算对局，别污染战绩。
    if (!state.finished && result.state?.finished && result.state.result?.outcome !== 'quit' && !result.state.tutorial) {
      const key = personaKey(state?.seats?.[1]?.name);
      progress = recordGame(progress, key, {
        outcome: result.state.result?.outcome ?? 'draw',
        at: new Date().toISOString(),
      });
      Promise.resolve(ctx.config.save(PROGRESS_FILE, progress)).catch(() => {});
    }
    return result;
  };

  await games.registerGame(info, adapter, ctx.signal);

  // 教学开关：只接受 POST，页面点「新手引导」时调用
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
