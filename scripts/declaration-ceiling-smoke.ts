#!/usr/bin/env node
/**
 * 顶段上界的**三处对齐 + 换线信号**（Gitea #246）。
 *
 * ## 它守什么
 *
 * 本仓对内核代次的声明活在**三处**，而三处说的是同一句话：
 *
 *   ① `package.json` 的 `engines.dsh` 末段（准入口径：内核 0.2.1 起单独读它）
 *   ② `package.json` 的 6 枚 kernel-scoped `@deepseek-ai/dsh-*` peer 的**尾段** caret
 *      （安装口径：npm/pnpm 解 peer，不带 `includePrerelease`）
 *   ③ `scripts/cross-kernel/generations.ts` 代次表**末代**的 `peerRange`
 *      （台账：唯一事实来源，回归与门禁都从它取代次）
 *
 * 今天三处一致（都展开成 `>=0.3.0-rc.1 <0.4.0-0`）。一致不是白来的：#241 那轮
 * 特意**追加** tuple 条款而不是改上界，#244 那轮换一根同元组的 rc 时声明面一行没动。
 * 但"今天一致"会漂——漂的方式有两种，本脚本各钉一种：
 *
 *   - **漂法一（换线忘了改声明）**：0.4.0 发布后有人只改了代次表、没改 engines/peer，
 *     或者反过来。钉法：断言 ①②③ 在**同一组版本**上给出相同判定（判据是行为，不是字面）。
 *   - **漂法二（顶段被悄悄改大）**：有人把 `<0.4.0-0` 改成 `<0.5.0-0` 想"一次放行 0.4 线"，
 *     却没走 #246 挂的换线动作清单。钉法：把当前顶段**钉死**，改动它必须先改这道闸
 *     （而改闸的人会看到闸里写着清单的第几步）。
 *
 * ## 为什么是这三条断言，不是别的
 *
 * - 断言 ② 用 `semver.toComparators(...)` 做**结构**比对而不是探针版本集：caret 的展开
 *   本来就是比较符集合，比集合比"挑几个版本试 satisfies"更强，也不会在边界版本上漏判。
 *   ⚠️ 返回形状跟实现走（实测 7.8.5 / 7.8.6 都是 `[[">=A","<B"]]`，没有 `.set`），
 *   所以 `comparatorsOf` 走一遍捞字符串，不假设形状。
 * - 断言 ③ 同时查两件事：代次表末代在三处都判真（台账被声明覆盖），且末代的 `peerRange`
 *   逐字等于某枚 peer 的尾段（台账与声明不许各写一份）。
 * - 换线信号（②的顶段上界 == `<0.4.0-0`）单独成一条：它是**有意**会被打破的那条，
 *   打破它 = 该走清单了。所以它的报错文案里直接写清单。
 *
 * ## 自证（`--self-test`）
 *
 * 一条闸不能被证伪就只是装饰。三条注入，各对应一条断言：
 *
 *   ① 把 engines 末段上界改成 `<0.5.0-0` ⇒ 换线条红；
 *   ② 把一枚 peer 的尾段改成 `^0.2.3-alpha.4` ⇒ 对齐条红；
 *   ③ 在代次表**内存里**追加一代 `0.4.0-rc.1`（peerRange `^0.4.0-rc.1`）⇒ 台账对齐条红。
 *
 * 任何一条注入没能变红 ⇒ 当场红（"闸坏了"与"码坏了"必须区分开）。
 *
 * 用法：
 *   node --experimental-strip-types scripts/declaration-ceiling-smoke.ts
 *   node --experimental-strip-types scripts/declaration-ceiling-smoke.ts --self-test
 *
 * @module dsh-suggest-ghost/scripts/declaration-ceiling-smoke
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { KERNEL_GENERATIONS } from './cross-kernel/generations.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PKG = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

/** 本仓不直接依赖 semver；从插件仓或任一内核树里取**门禁自己用的那一份**，免得范围数学漂。 */
function loadSemver() {
  const candidates = [createRequire(join(ROOT, 'package.json'))];
  for (const gen of KERNEL_GENERATIONS) {
    candidates.push(createRequire(join(process.env.HOME ?? '/home/wujue', 'dsh-versions', gen.id, 'package.json')));
  }
  for (const req of candidates) {
    try {
      return req('semver');
    } catch {
      /* 试下一个 */
    }
  }
  throw new Error('could not resolve a semver implementation from the plugin repo or any kernel tree');
}

/** `engines.dsh` / peer range 都是 `||` 并集；取末段（换线就是换末段）。 */
function lastClause(range) {
  const clauses = String(range).split('||').map((c) => c.trim()).filter(Boolean);
  return clauses[clauses.length - 1] ?? null;
}

/** kernel-scoped 的代次并集 peer：`@deepseek-ai/dsh-*` 且 range 里有 `||`（caret 并集）。 */
function kernelPeers(pkg) {
  return Object.entries(pkg.peerDependencies ?? {})
    .filter(([name, range]) => name.startsWith('@deepseek-ai/dsh-') && String(range).includes('||'));
}

/**
 * 比较符集合的规范化字符串。
 *
 * ⚠️ `toComparators` 的返回形状**跟实现走**，不跟文档走：本仓与内核树各装着一份
 * semver（7.8.5 / 7.8.6，2026-12-15 实测两边同形），它返回的是
 * `[["<op><ver>", "<op><ver>"]]` —— 一层数组套一层字符串数组，**没有** `.set`。
 * 所以这里不假设形状，走一遍把字符串捞出来再排序拼接：
 * 排序是为了让"比较符顺序"不参与比对（同一区间内顺序本就不该算差异）。
 */
function comparatorsOf(semver, range) {
  const flat = [];
  const walk = (value) => {
    if (typeof value === 'string') {
      flat.push(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    if (value !== null && typeof value === 'object') {
      if ('operator' in value && value.semver !== undefined) {
        flat.push(`${value.operator}${value.semver.version ?? value.semver}`);
        return;
      }
      for (const key of Object.keys(value)) walk(value[key]);
    }
  };
  walk(semver.toComparators(range));
  return flat.sort().join(' ');
}

/**
 * 三条断言。返回**问题列表**（空 = 全绿），自检靠它做注入对照。
 *
 * @param {object} args
 * @param {string} args.enginesDsh - `engines.dsh` 全文。
 * @param {Array<[string, string]>} args.peers - kernel-scoped peer 的 [name, range]。
 * @param {Array<{id: string, peerRange: string}>} args.generations - 代次表（id + peerRange）。
 * @returns {string[]} 问题列表。
 */
export function inspect({ enginesDsh, peers, generations }) {
  const semver = loadSemver();
  const problems = [];

  const top = lastClause(enginesDsh);
  if (top === null) return ['engines.dsh 为空'];

  // ── 断言 1：换线信号。顶段上界必须是 <0.4.0-0；被打破 = 该走 #246 的换线清单了。
  const upper = /<\s*([0-9][^ ]*)$/.exec(top)?.[1] ?? null;
  if (upper !== '0.4.0-0') {
    problems.push(
      `engines.dsh 末段上界是 <${upper ?? '?'}，期望 <0.4.0-0。`
      + '换线（0.4.0 来临）时这里会先红——先走 docs/cross-kernel-support.md 的「换线动作清单」八步，'
      + '再把本闸的期望值一起改掉。',
    );
  }

  // ── 断言 2：6 枚 peer 的尾段与 engines 末段**结构等价**（比较符集合逐字相同）。
  if (peers.length !== 6) {
    problems.push(`kernel-scoped 代次并集 peer 应有 6 枚，实测 ${peers.length} 枚`);
  }
  const topComparators = comparatorsOf(semver, top);
  for (const [name, range] of peers) {
    const tail = lastClause(range);
    if (tail === null || !tail.startsWith('^')) {
      problems.push(`${name} 的尾段不是 caret（实测 ${JSON.stringify(tail)}）`);
      continue;
    }
    const own = comparatorsOf(semver, tail);
    if (own !== topComparators) {
      problems.push(
        `${name} 的尾段 ${JSON.stringify(tail)} 展开为 [${own}]，与 engines 末段 [${topComparators}] 不一致`
        + ' —— 安装口径与准入口径会说两句话。',
      );
    }
  }

  // ── 断言 3：台账末代被三处覆盖，且末代 peerRange 逐字等于某枚 peer 的尾段。
  const lastGen = generations[generations.length - 1];
  if (lastGen === undefined) {
    problems.push('代次表为空');
    return problems;
  }
  const tails = new Set(peers.map(([, range]) => lastClause(range)));
  if (!tails.has(lastGen.peerRange)) {
    problems.push(
      `代次表末代 ${lastGen.id} 的 peerRange ${JSON.stringify(lastGen.peerRange)}`
      + ` 不在任何 peer 的尾段里（尾段集合：${[...tails].join(' / ')}）—— 台账与声明各写了一份。`,
    );
  }
  for (const [label, range] of [['engines 末段', top], ...peers.map(([n, r]) => [`${n} 尾段`, lastClause(r)])]) {
    const ok = semver.satisfies(lastGen.id, range, { includePrerelease: true });
    if (!ok) problems.push(`代次表末代 ${lastGen.id} 在 ${label}（${range}）下判假 —— 声明没覆盖台账。`);
  }

  return problems;
}

const liveInputs = () => ({
  enginesDsh: PKG.engines.dsh,
  peers: kernelPeers(PKG),
  generations: KERNEL_GENERATIONS.map((g) => ({ id: g.id, peerRange: g.peerRange })),
});

let failed = 0;
const run = (name, fn) => {
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`  ✗ ${name}\n      ${String(error.message).split('\n').slice(0, 6).join('\n      ')}`);
  }
};

// ── 正常判定 ────────────────────────────────────────────────────────────────
run('三条断言全绿（顶段 = <0.4.0-0、6 枚 peer 尾段同展开、台账末代被覆盖）', () => {
  const problems = inspect(liveInputs());
  assert.deepEqual(problems, [], problems.join('\n      '));
});

run('kernel-scoped peer 恰为已知的 6 枚（多一枚少一枚都要说出来）', () => {
  const names = kernelPeers(PKG).map(([n]) => n).sort();
  assert.deepEqual(names, [
    '@deepseek-ai/dsh-llm',
    '@deepseek-ai/dsh-session',
    '@deepseek-ai/dsh-session-projection',
    '@deepseek-ai/dsh-settings',
    '@deepseek-ai/dsh-storage-domain',
    '@deepseek-ai/dsh-timeout',
  ].sort());
});

// ── 注入自证 ────────────────────────────────────────────────────────────────
if (process.argv.includes('--self-test')) {
  const base = liveInputs();

  const expectRed = (name, mutate, mustMention) => {
    const input = structuredClone(base);
    mutate(input);
    const problems = inspect(input);
    if (problems.length === 0) {
      console.error(`  ✗ 注入「${name}」没有变红 —— 对应断言没生效`);
      failed += 1;
      return;
    }
    if (mustMention !== undefined && !problems.some((p) => p.includes(mustMention))) {
      console.error(`  ✗ 注入「${name}」变红了但文案没提 ${JSON.stringify(mustMention)}：${problems[0]}`);
      failed += 1;
      return;
    }
    console.log(`  ✓ 注入「${name}」变红：${problems[0].slice(0, 110)}`);
  };

  // ① 换线信号：顶段上界被改大。
  expectRed('engines 末段上界改成 <0.5.0-0', (i) => {
    i.enginesDsh = i.enginesDsh.replace('<0.4.0-0', '<0.5.0-0');
  }, '换线');

  // ② 对齐：一枚 peer 的尾段被改回上一代。
  expectRed('一枚 peer 的尾段改成 ^0.2.3-alpha.4', (i) => {
    const [name, range] = i.peers[0];
    i.peers[0] = [name, range.replace(/\^0\.3\.0-rc\.1$/, '^0.2.3-alpha.4')];
  }, '安装口径与准入口径会说两句话');

  // ③ 台账对齐：代次表追加一代而声明没跟上。
  expectRed('代次表追加 0.4.0-rc.1（peerRange ^0.4.0-rc.1）', (i) => {
    i.generations.push({ id: '0.4.0-rc.1', peerRange: '^0.4.0-rc.1' });
  }, '声明没覆盖台账');

  // 反向对照：原样注入必须全绿（否则上面的红可能来自注入器本身）。
  const pristine = inspect(structuredClone(base));
  assert.deepEqual(pristine, [], `原样注入不该有红：${pristine.join(' / ')}`);
  console.log('  ✓ 反向对照：原样输入全绿');
}

console.log(`\n${failed === 0 ? '✅' : '❌'} declaration-ceiling-smoke: ${failed === 0 ? '全部通过' : `${failed} 条失败`}`);
process.exitCode = failed === 0 ? 0 : 1;