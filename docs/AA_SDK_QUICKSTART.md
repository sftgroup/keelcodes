# @keelcodes/aa-sdk 快速接入指南（Quickstart）

> ⚠️ **本包已于 2026-10-16 退役**：AA 能力（EVM Session / Solana Squads Smart Account）已收敛到 **`@keelcodes/sdk`（1.0.0）** 的 `wallet` 模块（`session.*`）。**新接入方请勿按本文安装 `@keelcodes/aa-sdk`**。
> 统一入口 `https://keel.codes`；canonical 路径 `/v1/wallet/session/*`（Solana 为 `/v1/wallet/session/solana/*`）；旧 `/aa-relay/*` 仅作兼容（`https://keel.codes/aa-relay/`）。本文以下内容仅作**历史契约参考**。

> 适用：**外部集成方（InfraX 等）经 npm SDK 直用构建 ERC-4337 UserOp**。如需走 HTTP 服务接口（agentx/aitrader 等），见 `docs/SERVICE_API_REFERENCE.md` §7.7。
> 版本：`@keelcodes/aa-sdk@0.3.0`（0.3.0 修复发布包 `exports` 指向 `dist`，并移除未实现的社交恢复桩 `getRecoveryConfig` / `initiateRecovery` / `RecoveryConfig`；0.2.0 新增内置多链 AA 栈地址常量 + `aaChainSupported()`，见 §3.2；0.1.3 新增 InfraXEscrow 充值构建 helper，见 §6）。详细技术方案见 `docs/AA_SDK_TECH_DESIGN.md`。

> ⚠️ **2026-10-16 更新**：**OxaChain（19505）已从计费 / AA / 客户端清退**（仅 chain-rpc 保留 OXA RPC），本文档示例链由 `oxachain` 改为 `bsc`；`aa-sdk` 的 `CHAIN_ALIASES` 亦已不含 `oxachain`。另注：`@keelcodes/aa-sdk` 已挂对外退役横幅（能力收敛至 `@keelcodes/sdk`，见包 README）。

---

## 1. 概览

| 项目 | 说明 |
|---|---|
| 包 | `@keelcodes/aa-sdk`（npm，`--access public`，`type: module`） |
| 账户 | Kernel v3（ERC-7579 模块化），EntryPoint v0.7 |
| 链 | **BSC（chainId 56）为现役结算 / AA 链**；另列测试链 base-sepolia。**OxaChain（19505）已于 2026-10-16 清退**（仅 chain-rpc 保留 OXA RPC） |
| 依赖 | peerDependencies：`viem>=2.0.0`、`permissionless>=0.2.0`（需一并安装） |
| 上链 | 直连 bundler，或经 InfraX aa-relay 公网入口 `https://keel.codes/aa-relay/`（鉴权 `X-API-Key`/Bearer） |
| 签名器 | `PrivateKeySigner`（自托管 EOA）/ `ExternalWalletSigner`（用户钱包）/ `MpcSigner`（InfraX MPC） |

---

## 2. 安装

```bash
npm install @keelcodes/aa-sdk
npm install viem@^2 permissionless@^0.2   # peerDependencies，必须一并安装
```

验证版本与导出：

```bash
node -e "import('@keelcodes/aa-sdk').then(m => console.log(typeof m.buildDisableSessionUserOp, typeof m.buildEnableSessionUserOp))"
# 预期输出：function function（0.1.2+ 均含）
```

---

## 3. 环境变量（env 配置）

SDK 链配置从环境变量加载（`getChainConfig(chain, process.env)`）。其中 **`AA_<CHAIN>_RPC_URL` 为必填**（部署侧运行配置）；**`AA_<CHAIN>_BUNDLERS` 自 0.2.0 起为「使用点必填」**（缺省解析为 `[]`，仅在 `BundlerClient` 发直连 UserOp / 估 gas 时报错——经 aa-relay 提交或只做地址预测 / 构建 UserOp 的调用方无需配置）；地址类字段自 **0.2.0** 起已**内置多链默认**（`src/chain-defaults.ts`），无需手填，仅在需要覆盖时才设置 env（优先级 `env > 内置默认`）。

### 3.1 通用

| 变量 | 必填 | 说明 |
|---|---|---|
| `AA_ENABLED_CHAINS` | 选 | 启用链别名逗号列表（如 `bsc`）；缺省 `base-sepolia` |

### 3.2 按链覆盖（**可选**；BSC 值）

> **0.2.0+ 起地址类字段已内置默认，无需手填**：`bsc` / `ethereum` / `base` 的 EntryPoint / Implementation / Factory / ECDSA Validator / Session Module / Kernel Version / Session Sig Mode 均取自内置表 `src/chain-defaults.ts`（含 provenance 与核验日期）。下表仅在需要**覆盖**内置默认时才设置；**`AA_<CHAIN>_RPC_URL` 仍为必填**，**`AA_<CHAIN>_BUNDLERS` 为「使用点必填」（0.2.0 起）**。

| 变量 | 必填 | 说明 |
|---|---|---|
| `AA_BSC_RPC_URL` | **是** | 链 RPC（只读调用）：`https://bsc-dataseed.bnbchain.org` |
| `AA_BSC_BUNDLERS` | 使用点**是**（0.2.0 起） | Bundler 端点（主+备 JSON 数组，或纯 URL）：自建 Alto BSC 实例 `http://43.156.78.59:4339`（内网 `http://10.3.8.6:4339`）。经 aa-relay 提交 / 只做只读调用时不填也可解析；直连 `BundlerClient` 时缺失会抛 `no bundler endpoints configured` |
| `AA_BSC_PAYMASTER_URL` | 选 | Paymaster：经 aa-relay 代理隐藏 apikey，见 §3.3 |
| `AA_BSC_ENTRYPOINT_V07` 等地址类 | 选（已内置） | EntryPoint v0.7 / Kernel v3 implementation / Factory / ECDSA Validator / Session Module 均内置，取值见 `src/chain-defaults.ts`；仅在需覆盖时设置 |

链别名 → chainId：`bsc:56`、`base-sepolia:84532`、`base:8453`、`arbitrum:42161`、`optimism:10`、`polygon:137`、`ethereum:1`。（`oxachain:19505` 已随 OXA 清退自 `CHAIN_ALIASES` 移除。）

链支持预检（不抛错，**不检查 RPC/BUNDLERS**）：

```ts
import { aaChainSupported } from '@keelcodes/aa-sdk';

aaChainSupported('base');     // true（有内置默认）
aaChainSupported('polygon');  // false（已知别名，但无内置地址且 env 未提供）
aaChainSupported('unknown');  // false（不抛错）
```

### 3.3 经 aa-relay 公网入口（推荐：apikey 不出客户端）

```bash
# 中继 / 计费：仅需服务端持有 key；客户端零密钥
AA_RELAY_URL=https://keel.codes/aa-relay
AA_RELAY_API_KEY=<向 InfraX 申请>

# Paymaster 走 relay 代理（服务端注入 X-API-Key）
AA_BSC_PAYMASTER_URL={"url":"https://keel.codes/aa-relay/v1/paymaster","headers":{"X-API-Key":"<key>"}}
```

### 3.4 `.env.example` 最小集

地址类字段已内置（0.2.0+），最小集只需 RPC + BUNDLERS：

```bash
AA_ENABLED_CHAINS=bsc
AA_BSC_RPC_URL=https://bsc-dataseed.bnbchain.org
AA_BSC_BUNDLERS=[{"url":"http://43.156.78.59:4339","priority":0}]
# 以下地址已内置默认，仅在需要覆盖时才设置（可选）：
# AA_BSC_ENTRYPOINT_V07=...
# AA_BSC_IMPLEMENTATION=...
# AA_BSC_FACTORY=...
# AA_BSC_ECDSA_VALIDATOR=...
# AA_BSC_SESSION_MODULE=...
# 以下仅在需要 sponsor 代付时配置
# AA_BSC_PAYMASTER_URL={"url":"https://keel.codes/aa-relay/v1/paymaster","headers":{"X-API-Key":"<key>"}}
```

---

## 4. 基础用法

### 4.1 初始化链配置 + 创建账户

```ts
import { getChainConfig, createAAClient, createKernelAccount, PrivateKeySigner } from '@keelcodes/aa-sdk';

const cfg = getChainConfig('bsc', process.env); // AA_BSC_* env（原 oxachain，2026-10-16 清退）

// 只读 client（读 nonce / currentNonce / 估算；链配置自动加载）
const client = createAAClient(cfg);

// owner 签名器（示例：自托管 EOA；外部钱包用 ExternalWalletSigner，MPC 用 MpcSigner）
const ownerSigner = new PrivateKeySigner(process.env.OWNER_PRIVATE_KEY!);
const account = await createKernelAccount({ owner: ownerSigner, chainConfig: cfg });
console.log('smart account:', account.address);
```

### 4.2 一次性交易 UserOp（非 session）

```ts
import { buildUserOp, signUserOp, BundlerClient, entryPointAbi } from '@keelcodes/aa-sdk';

const op = buildUserOp({
  sender: account.address,
  nonce: await client.readContract({ address: cfg.entryPoint, abi: entryPointAbi, functionName: 'getNonce', args: [account.address, 0n] }),
  call: { target: '0x...', value: 0n, data: '0x...' },
});
const signed = await signUserOp(op, cfg.entryPoint, cfg.chainId, ownerSigner);

// 上链：直连 bundler 或经 relay
const tx = await new BundlerClient(cfg).sendUserOperation(signed, account.address);
```

---

## 5. 完整会话轮换流程（两笔 UserOp）

> ⚠️ **Kernel v3.0-beta 链上实证：轮换 = 两笔 UserOp，勿改单笔。**
> 单笔 `[uninstall + invalidate + install]` 不可行：root-mode `installModule` 不设置 `allowedSelectors` → `validateUserOp` revert `InvalidValidator` → EntryPoint 报 **AA24**。
>
> ① disable 旧（root-mode，owner 签 `userOpHash`）→ **确认上链后** ② enable 新（ENABLE-mode，owner 签 digest + agent 签 op）。

### 5.1 前置：创建新 session 策略

```ts
import { randomBytes, toHex } from 'viem';
import { assertValidPolicy, type SessionPolicy } from '@keelcodes/aa-sdk';

const newPolicy: SessionPolicy = {
  network: cfg.network, // 'evm'
  sessionId: toHex(randomBytes(32)),
  signer: agentSigner.address,           // 新 session key 公钥地址
  validAfter: 0n,
  validUntil: BigInt(Math.floor(Date.now()/1000) + 30*24*3600), // 30 天
  permissions: [{
    targets: ['0x...'],                  // 目标合约白名单（空 = 全部禁止）
    selectors: ['0x...'],                // 允许的 selector（空 = 全部允许）
    valueLimit: 100000000000000000n,     // 单笔限额（wei，0 = 不限）
    dailyLimit: 0n,
  }],
};
assertValidPolicy(newPolicy); // 校验失败即抛错
```

### 5.2 ① disable 旧 session（三段批量）

构建 draft → owner 签名 → 上链：

```ts
import { buildDisableSessionUserOp, estimateFeesPerGas, BundlerClient, getUserOpHash } from '@keelcodes/aa-sdk';

// 第一步：无 gas 构建（先探测 currentNonce / nonce）
const draft0 = await buildDisableSessionUserOp({
  client, chainConfig: cfg, account: account.address, sessionId: oldSessionId,
});

// 第二步：估算 gas/fee 后重算 draft（⚠️ digest 绑定 gas —— 必须重算再签名）
const estimatedGas = await new BundlerClient(cfg).estimateUserOperationGas(draft0.op);
const fees = await estimateFeesPerGas(cfg);
const draft = await buildDisableSessionUserOp({
  client, chainConfig: cfg, account: account.address, sessionId: oldSessionId,
  gas: { ...estimatedGas, ...fees },
});

// owner 对 userOpHash 签名（EIP-712 v0.7）
const signature = await ownerSigner.signUserOp(draft.userOpHash);
// 防篡改校验（可选）：
//   getUserOpHash({ ...draft.op, signature }, cfg.entryPoint, cfg.chainId) === draft.userOpHash

// 上链（直连 bundler）：
await new BundlerClient(cfg).sendUserOperation({ ...draft.op, signature }, account.address);
// 或经 aa-relay（含计费）：
// await fetch(`${AA_RELAY_URL}/v1/userops`, { method:'POST', headers:{ 'Content-Type':'application/json','X-API-Key':AA_RELAY_API_KEY }, body: JSON.stringify({ chain:'bsc', op:{ ...draft.op, signature }, sender:account.address }) });
```

draft 结构（`DisableSessionDraft`）：

```ts
{
  op: UserOperationV7,      // callData = execute(BATCH, [disableSession(旧)@module, uninstallModule, invalidateNonce(cur+1)])
  userOpHash: Hex,          // owner 需签名的对象
  currentNonce: number,     // invalidate 目标 = currentNonce + 1
  sessionIdBytes: Hex,
}
```

### 5.3 ② enable 新 session（ENABLE-mode，须在 ① 确认上链后）

```ts
import { buildEnableSessionUserOp, signEnableUserOp } from '@keelcodes/aa-sdk';

// 构建（digest 绑定 ① 推进后的 currentNonce）
const enableDraft = await buildEnableSessionUserOp({
  client, chainConfig: cfg, account: account.address, policy: newPolicy,
  // 可选：benignCall —— enable 期间的任意良性执行调用（缺省空调用）
  // gas: { ... }（同上，先估算后重算）
});

// 签名：owner 签 enable digest + agent（session key）签 userOpHash
const signedEnable = await signEnableUserOp({
  chainConfig: cfg, draft: enableDraft,
  ownerSigner,          // Signer（授权安装模块 + 授权本次 op）
  agentSigner,          // Signer（session key，与后续 session 调用签名一致）
});

// 上链（直连或经 relay，同 5.2）
await new BundlerClient(cfg).sendUserOperation(signedEnable, account.address);
```

### 5.4 轮换后调用（agent 用 session key）

```ts
import { buildSessionUserOp } from '@keelcodes/aa-sdk';

const sessionOp = await buildSessionUserOp({
  client, chainConfig: cfg, account: account.address,
  sessionId: newPolicy.sessionId, agentSigner,
  call: { target: '0x...', value: 0n, data: '0x...' },
});
await new BundlerClient(cfg).sendUserOperation(sessionOp, account.address);
```

### 5.5 完整时序

```mermaid
sequenceDiagram
  participant 业务方 as 业务方 (SDK)
  participant 链 as BSC (EP/Kernel)
  participant bundler as Bundler/relay

  Note over 业务方: ① disable 旧（三段批量）
  业务方->>链: readContract currentNonce / getNonce(root)
  业务方->>业务方: buildDisableSessionUserOp(gas 估算后重算)
  业务方->>业务方: owner 签 userOpHash
  业务方->>bundler: sendUserOperation(disable op) → 链上 disableSession+uninstall+invalidateNonce
  Note over 业务方: 等待收据（确认上链）
  Note over 业务方: ② enable 新（ENABLE-mode）
  业务方->>链: readContract currentNonce（① 推进后）
  业务方->>业务方: buildEnableSessionUserOp + signEnableUserOp(owner+agent)
  业务方->>bundler: sendUserOperation(enable op) → 模块安装 + 授权
  Note over 业务方: 新 session 可用；旧 session 已彻底失效（AA24 拒）
```

---

## 6. InfraXEscrow 充值（REQ-1/REQ-5，0.1.3+）

计费主体是智能账户（`op.sender`）时，aa-relay 服务费预扣来源是子账户的 `InfraXEscrow._balances[account]`。两条充值路径：

### 6.1 EOA 主钱包代充值（推荐，主钱包 EOA 单笔 tx）

```ts
import { InfraXEscrowAbi } from '@keelcodes/aa-sdk';

// 一次 depositFor(子账户) 即完成 relay 服务费充值（_balances[user] += value）
await walletClient.writeContract({
  address: ESCROW,                        // InfraXEscrow 合约地址（各链登记）
  abi: InfraXEscrowAbi,
  functionName: 'depositFor',
  args: [subAccount.address],             // 计费主体智能账户
  value: parseEther('0.05'),              // 充值额（链原生代币；现役结算链 BSC → BNB）
});
// 批量：depositForBatch(users, amounts)，value = Σamounts
```

### 6.2 智能账户自付（session key 兜底，REQ-4 fallback）

```ts
import { buildDepositForUserOp, buildDepositForBatchUserOp, signUserOp } from '@keelcodes/aa-sdk';

const op = buildDepositForUserOp({
  sender: account.address,                // 智能账户（执行者）
  nonce: await client.readContract({ address: cfg.entryPoint, abi: entryPointAbi, functionName: 'getNonce', args: [account.address, 0n] }),
  escrow: ESCROW,
  amount: parseEther('0.05'),
  user: account.address,                  // 入账对象 = 计费主体
});
const signed = await signUserOp(op, cfg.entryPoint, cfg.chainId, sessionOrOwnerSigner);
await new BundlerClient(cfg).sendUserOperation(signed, account.address);

// 多账户批量：buildDepositForBatchUserOp({ ..., users, amounts }) → value=Σamounts
```

> ⚠️ `deposit()` 只记 `msg.sender`：EOA 调 `deposit()` 到不了子账户名下，须用 `depositFor`。ERC20 充值用 `buildDepositForERC20UserOp` / `depositForERC20`（需 sender 先 approve escrow）。完整计费语义见 `docs/AA_RELAY_BILLING.md` §5。

---

## 7. 常见错误与规避

| 错误 | 根因 | 规避 |
|---|---|---|
| **AA23 InvalidNonce**（`0x756688fe`） | disable 未 `invalidateNonce`，或 enable digest 用了过期 nonce | ① 必须三段批量含 `invalidateNonce(cur+1)`；② 必须在 ① 上链确认后再构建（重读 `currentNonce`） |
| **AA24 InvalidSignature** | 单笔 `installModule`（root-mode 不设 `allowedSelectors`）；或 `signature='0x'` 直接广播 | 轮换走两笔：① root disable + ② ENABLE-mode enable；广播前务必注入真实签名 |
| 旧 session 仍可调用 | 只 `uninstallModule` 未 `disableSession`（onUninstall 空实现不删记录） | disable 首段必须 `disableSession(旧)@module` |
| `enableData` 编码错 | initData 布局**随 Kernel 版本变化**（0.3.0-beta = `abi.encode(address,bytes,bytes)`；≥0.3.1 = `hook(20B) ‖ abi.encode(bytes,bytes,bytes)`） | 用 `encodeValidatorInstallData`（按 `chainConfig.kernelVersion` 自动分支），勿手写。传错布局**不 revert** → session 静默未登记，只在后续 agent 调用时报 AA24 |
| agent 调用恒 AA24（配置正确、权限也够） | session 签名格式错（自研模块只存 `permissionsHash`，须 `payload` 签名：`sessionId‖payload‖sig(keccak(userOpHash‖permissionsHash))`） | `buildSessionUserOp` 须传 `policy`。见 `AA_STACK_GOTCHAS.md` §1c |
| gas 估算后 hash 不一致 | digest 绑定 gas/nonce | 估算后**重调** `build*UserOp` 再签名，勿对估算前 draft 签名 |

---

## 8. 参考

- `docs/AA_SDK_TECH_DESIGN.md` — 技术方案（§7 Session 设计、§8 链配置）
- `docs/SERVICE_API_REFERENCE.md` §7.7 — relay HTTP 接口（阶段 1/2 端点）
- `docs/AA_RELAY_BILLING.md` — AA 计费与资金语义（预扣构成/退差/同步异步/限额）
- `projects/aa-sdk/README.md` — 包内说明与导出清单
- 链上 E2E 参考：`projects/aa-relay/scripts/aa-session-replace-e2e.ts`（12/12 全绿）
