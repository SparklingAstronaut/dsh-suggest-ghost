# 跨内核支持：两套口径、通道迁移与复现方式

「支持哪几代、每一代哪一面是什么读数」那张表在 [README 的兼容性一节](../README.md#兼容性)。
本篇只回答**那张表为什么长这样**：安装面与准入面是两套口径、0.1.7 把 settings 体系整个换掉了、
以及怎么自己复现一次跨代验证。逐代明细证据在 `scripts/cross-kernel/FINDINGS.md`。
## peer 枚举，以及 0.2.0 才开始有的硬门禁

peer 依赖写成 `^0.1.2-rc.1 || ^0.1.5-rc.1 || ^0.1.7-rc.2 || ^0.2.0-rc.2 || ^0.2.2-alpha.2 || ^0.2.3-alpha.4 || ^0.3.0-rc.1` 这种**逐代枚举**
（今天 `package.json` 里那 6 个 `@deepseek-ai/dsh-*` peer，每一条都是这一串），而不是 `>=0.1.2-rc.1`。
原因分两套口径，**别把它们当同一套**：

- **安装面**（npm/pnpm 解 peer，不带 `includePrerelease`）：node-semver 默认不把预发布版算进任何范围，
  只有比较符带同一 `[major.minor.patch]` 元组时才放行 ⇒ `^0.1.2-rc.1` 对 `0.1.5-rc.1` 为假、`*` 同样为假，
  **跨代没有区间写法**，每发布一根新 rc 就得补一个枚举项。
  ✅ 2026-11-09 修复（issue #149）：peerDependencies 已补 `^0.2.2-alpha.2`，安装面现在匹配 0.2.2 预发布。
- **准入口径**（内核自己判，`semver.satisfies(v, range, { includePrerelease: true })`）：
  实测 `^0.1.2-rc.1` **覆盖 0.1.x 全部**（含 `0.1.7-rc.1`），`^0.2.0-rc.2` 覆盖
  `>=0.2.0-rc.2 <0.2.2-0` 的**全部**（含 `0.2.1-rc.5`）；`^0.2.2-alpha.2` 覆盖
  `>=0.2.2-alpha.2 <0.2.3-0` 的**全部**（含 `0.2.2-rc.1`）；上面那些在 npm 口径下**全是 false**。
  `^0.3.0-rc.1` 展开是 `>=0.3.0-rc.1 <0.4.0-0`，在两种口径下都只覆盖 `0.3.0-rc.1` 及以后、
  `0.4.0` 以前 ⇒ **`0.3.0-alpha.1` 两种口径都判假**（它是被 `rc.1` 取代的那一根，见 README 的边界一节）。

⇒ **"补枚举项"是安装面的事，不是准入要求**。本仓因此没有为一根 alpha 放宽 peer
（那等于把未验证的代次写进支持声明）。这条推论已经在同一 `[major.minor.patch]` 元组的两根 rc 上证过：
`0.2.2-rc.1` 与 `0.2.2-rc.5` 都**没有**新增 peer 枚举项（两代的 `peerRange` 仍是 `^0.2.2-alpha.2`，
见 `scripts/cross-kernel/generations.ts`），只做「登记代次 + 重跑」，九代全绿
（2026-11-20 / 2026-11-26，FINDINGS §22 / §23）。`0.2.2` 正式版出来时同理。

**跨 minor 的代次是例外，`0.2.3-alpha.4` 与 `0.3.0-rc.1` 都是**：安装面对上一根的 `^` 判假
（`^0.2.2-alpha.2` 对 `0.2.3-alpha.4` 为假，`^0.2.3-alpha.4` 对 `0.3.0-rc.1` 也为假），
所以这两代**必须**各补一个枚举项 + 各补一条 `engines.dsh` 的 tuple 条款
（FINDINGS §24 / §25）。⚠️ 补条款时**追加**，不要把上一根的上界改大：
`>=0.2.3-alpha.4 <0.4.0-0` 会把 `0.2.4` ~ `0.2.99` 这些从未发布也从未验过的版本一起放行。

**`0.2.0` 起这条从「安装期提示」升级为「加载期硬拒绝」**：内核在组装 profile 时逐条用
`semver.satisfies(runtimeVersion, range, { includePrerelease: true })` 校验 peer
（`dsh-app-boot` 的插件兼容性检查），不满足就整个 bundle 跳过：

```
dsh: skipping profile bundle "dsh-suggest-ghost": Error: Plugin … is incompatible
with dsh 0.2.0-rc.2: peerDependencies {…}
```

两点值得记住：

- 门禁带 **`includePrerelease: true`**，但它**不是万能放行**：`^0.2.0`（不带 rc）对 `0.2.0-rc.2` 仍然判假
  （实测两种口径都是 false），要放行这一代就得把下界写成带 rc 的 `^0.2.0-rc.2`；
- 需要临时放行时可以用 `dsh plugin allow-version` 给**精确版本**豁免，但那是绕过检查，不是修复 ——
  准入面的正解是**代次表登记 + 重跑**（`scripts/cross-kernel/generations.ts`），
  安装面的正解才是**补枚举项**。两者别混，见上面那两套口径。

## 0.1.7 的 settings 体系变更（源码里唯一的大改）

`0.1.7` 移除了整个 `settings.yaml` 体系，本插件的数据通道随之搬家：

| | `0.1.5` | `0.1.7+` |
|---|---|---|
| 用户可调项 | `ctx.settings.register(ns, schema, …)` 注册命名空间 | `Config` 里逐字段 `.volatile()`，内核把**插件自己的 Config schema** 投影成表单，ns = Loader 条目 id |
| host → client | `SettingsScope` 的 `_push` 字段 | `ctx.settings.update(ns, {_push, _hot})`（两格都标 volatile；`_push` = 建议格，`_hot` = 热度/历史格） |
| client 读取 | `settingsScope.bind(ns).get()` | `remote.settings.describe()`（首读 + 事件驱动重读）|
| client → host | `scope.set('_ops', …)` | `remote.settings.mutate(ns, [{op:'set',path:['_ops'],…}])` |
| 变更通知（host） | `scope.watch` | `settings/document-updated(ns, revision)` 事件 |
| 变更通知（client） | `scope.subscribe` | `remote.$on('settings/document-updated')` |

**载荷结构的归属守卫（`suggestionSessionId` / `historySessionId` / `completionSessionId`）
逐字未变**，变的只是载体。0.6.1 起 host → client 分**两格**：`_push` 只装
`{suggestion(+frame/final), suggestionSessionId, completion(+final), error}`，`_hot` 只装
`{hot, total, history, historySessionId}`——两格各自判重，一次纯热度变化不再连带重写建议格。
**两格都脏时合并成一次 `settings.update`**（省的是客户端一次重解析，不是「一次整档重写」：
补写泵不排队，各写各的最坏只多等一个 500ms tick）。缺省语义按格成立：整格缺席 = 保留现值，
**不是**清空——旧宿主没有 `_hot` 时客户端的热度与历史必须原样留着。

> **热度格写合并窗口（1000ms）**：只合并**纯热度**的变化（连续输入、一批多 op）；**建议格永远
> 立即写**，不被窗口拖慢；**`pull` 与 `complete`（客户端正在合成时发的那条）都会让路** —— 窗口未到期时立刻把当前
> 热度放出去，因为那正是「有人马上要用热表」的时刻。热表恢复后的那次
> 补推与插件卸载前的那一次同样绕开窗口。**用户可见代价**：热表**排序**可能滞后 ≤1.5s，
> **不影响建议本身**。实测（真实会话日志 + 纯函数判定，**120 会话 / 8134 次判定**）：
> 「这次没补出来」的无条件比例 ≈ **0.033%**（3 例）；而「落后一整个回合」的代价是 12.6% ——
> **窗口的可见代价取决于「用户输入节奏 ÷ 陈旧上界」这个比值**（本机实测相邻输入间隔
> p50 = 341 秒、≤1.5s 的仅 0.29%），**不是窗口本身多大**。复算：
> `node --experimental-strip-types scripts/hot-window-staleness.ts` 与
> `scripts/hot-window-timeline.ts`（**不接 `test:smoke` 链**，一次性量度）。
> 程序化连发（相邻输入 ≤1.5s）下这 12.6% 会变成真实代价 ⇒ 见 issue #63。

> **宿主升级后请刷新页面**（不需要重启宿主）。客户端 bundle 由同一个宿主提供（`lib/client.js`），
> 所以版本偏斜只影响**升级前就已打开的旧标签页**，而那里的现象两个格子不一样（都按旧代码实读确认）：
> **热度列表会被清成空**（旧代码对缺省的 `hot` 判成 `null`，见 `1c205d6` 的 `src/client/index.ts:1840-1842`），
> **历史环则只是停更**（旧代码对 `history` 是「省略 = 保留现值」）。建议格不受影响，它还在 `_push` 里。
> 两者都不等于丢数据：热表的权威存储是 `suggest_ghost_hotness` 域（`src/hotness-store.ts:44-45`），
> `_hot` 只是给客户端的快照，刷新后即恢复。

三处细节是踩过才知道的：

- **`Config` 不能整对象标 `.volatile()`**，也不能把 `z.object({…}).volatile().dict`
  摊平再 spread —— 前者会把策略参数一并暴露成表单，后者摊平时丢掉每个字段自己的
  `meta`，实测直接导致整张表单不可见。正确写法是**逐字段** `.volatile()`。
- **volatile 字段解析后是引用**（cosmokit 的 `Volatile<T>`），不是裸值，读值必须走
  `.get()`。因此加了一层 `flattenConfig()` 把引用拍平成裸值，上层代码对代次无感；
  它同时认得裸值形态，所以 0.1.5 及更早的代次照样工作。
- **`provider` / `model` 从 `z.string().min(1)` 改成 `.default('')`**：标进表单后
  必填会让插件「不填就不能启动」，而留空=跟随部署默认恰恰要求它是可选的。

## 其它跨代取舍

- **不用 `settingsNamespace()`**：该 helper 在 `0.1.2` 已被删除，运行时导入会让整个模块链接失败。它只是校验后原样返回 brand 字符串，故改用 `'suggest-ghost' as SettingsNamespace` 字面量断言。
- **不导入 `deepFreeze`**：`0.1.1` 由 `dsh-llm` 导出，`0.1.2` 把它迁到新增的 `dsh-util-values` 并停止转发，而该包在 `0.1.1` 内核中不存在 —— 换导入源只会反向破坏另一代，因此 `src/generate.ts` 自带一份等价实现（迭代遍历、循环引用安全、跳过 `AbortSignal`）。
- **client 端不从 `@deepseek-ai/dsh-client-runtime` 取类型**：该包是 `0.1.1` 内核特有，`0.1.2` 已拆走。`lib/client.js` 实测零内核导入（只需 `react`），跨代无关；`ctx.remote` 的最小面在 client 侧本地声明（见 `src/client/index.ts` 的 `RemoteLike`）。
- **`source.kind` 用 `'user'` 而非 `'plugin'`**：`0.1.7` 删了 `plugin` kind、新增的 `schedule` 在 `0.1.5` 又不存在，两代无交集，故取共有的 `user`。该字段只用于构造一次性 LLM 请求载荷，不参与持久化与投影。

## 已知取舍与限制

- **旧设置会迁移**：实测 `0.1.5` 时代改过的值（例如 `historyMaxEntries`）在 `0.2.0`
  上原样恢复：profile 文档里就存着非默认值（实测有 `historyMaxEntries: 77`、`historyCrossSession: true`），
  所以重启后读回的是这份持久值，而不是上一次运行的内存值。
- **client 侧无轮询**：0.1.7 随 `settingsScope` 一起移除的只是 `scope.subscribe`，
  内核另有转发给 client 的事件通道 —— `ctx.remote.$on('settings/document-updated')`
  （在 dsh-api-remotes 的转发白名单内，mode `emit`）。内核自己的设置页即用它驱动
  `SettingsDescribeMirror`。本插件同款订阅，只在 host 真推 `_push` 时才发
  `describe()`，另在首读与 `connection/reset` 时各读一次。

## 软上限普查与换线动作清单（2026-12-15，Gitea #246）

### 普查：市场上大多数插件的顶段已经松到 0.4 线前

对市场索引下载量 top-120 的 npm 插件实抓 listed 版本 manifest 的 `engines.dsh`
（2026-12-15 的普查，出处是 Gitea #241 的续单 #246；**本仓只复核自己这一份**，市场数字照抄）：

| 形态 | 家数 |
|---|---|
| 不写 `engines.dsh` | 49 |
| 单松上界 `<0.4.0-0` | 34 |
| 只有下界 | 16 |
| 停在 0.2 / 0.3 线 | 13（其中 10 家在当代内核 `0.3.0-rc.2` 上门禁不过） |
| 零散 | 8 |

当代内核（`0.3.0-rc.2`）的门禁判定：**pass 61 / fail 10 / 未声明 49**。

org `dsh-plugins` 内：dsh-later 的顶段曾是 `<0.3.1-0`
（[dsh-later #257](http://192.168.4.77:3000/dsh-plugins/dsh-later/issues/257)），**已合并**（其 #258）
⇒ 如今 org 五仓的顶段**全部**是 `>=0.3.0-rc.1 <0.4.0-0`。

### 本仓复核：两侧实际都松到 0.4 线前，无需改范围

- `engines.dsh` 的末段：`>=0.3.0-rc.1 <0.4.0-0`。
- peer：**6 枚** kernel-scoped 的 `@deepseek-ai/dsh-*`（`dsh-llm` / `dsh-session` /
  `dsh-session-projection` / `dsh-settings` / `dsh-storage-domain` / `dsh-timeout`）
  均为 caret 并集，尾段 `^0.3.0-rc.1`；semver 下展开即 `>=0.3.0-rc.1 <0.4.0-0`。
  ⚠️ **单子写的是 7 枚，实测 6 枚**：`peerDependencies` 里以 `^0.3.0-rc.1` 收尾的就这 6 条；
  另 4 枚（`cordis` / `cosmokit` / `schemastery` / `zod`）不是代次并集，不在此列。

⇒ **结论：无需改范围。** 本条只做登记备查 + 挂下面这份换线动作清单。

### 换线动作清单（0.4.0 来临时）

顶段一旦换成 `<0.5.0-0`，`scripts/declaration-ceiling-smoke.ts` 会**先红**（它把当前顶段钉住了），
红就是提醒走这份清单：

1. 装新代次的版本树到 `~/dsh-versions/<id>`（11 包逐个钉版，照上一代那棵的依赖清单）；
2. `scripts/cross-kernel/generations.ts` 追加条目 + `src/kernel-compat.ts` **四**探针各补一格；
3. `engines.dsh` **追加**一段 tuple 条款、6 枚 dsh peer 各**追加**一段 caret——
   追加，不改上一段的上界（#241 的判据：改上界会把从未发布也从未验过的版本一起放行）；
4. 跑四面：`npm run verify:kernels` 全量、`gate-matrix`、`type-surface`、`verify:overlay-slot`，
   加 `kernel-compat-shape-smoke`（含 `--self-test`）；
5. UI 面 `gui-round --gen <新代>`——**第一次 FAIL 先问"是插件没出，还是驱动器没走到 composer"**
   （FINDINGS §26.6 / §27.2 连续两次同形）；
6. 自证：上一代起的所有代次，六项读数（`found` / `shapes` / `applyRan` / `loaderMounted` /
   `registrationCount` / `verdict`）逐项未变；
7. `CHANGELOG` + README ×2 + `docs/verification.md` 的表加一行；
8. 发版决策照 `RELEASE-OPS.md` §3.1 的阈值。

### 已知取舍（本次不动）

caret 并集在**同 minor 内会放行未验证的 rc**：`^0.3.0-rc.1` 对 `0.3.0-rc.9` 判真（实测），
而 peer 是 ≤0.2.0 内核唯一的门（见上面"两套口径"那节）。此松是既定风格；
换线时若决定收紧，**另开 issue**，不在本条里顺手改。

## 复现方式

为待测内核建隔离 profile（`$DSH_HOME` 指向临时目录，`node_modules` 用 `cp -al` 硬链接对应内核树，避免向上解析撞到另一代的树），先 `dsh --profile <p> --dump-config` 校验 manifest 组装 —— **这一步在 0.2.0 上就会暴露 peer 门禁的拒绝**，再 `dsh --profile <p> "say hi"` 与 `dsh --profile <p> -- --no-open --port <p>` 观察插件加载。headless 启动停在 `MISSING_CREDENTIAL`（临时 home 无凭据），该点在插件加载之后。
