# @keelcodes/agent-wallet

Keel agent 钱包 CLI：本机生成 EOA（L1），需要链上限额时再升级到智能账户 + session key（L2）。

```bash
npx @keelcodes/agent-wallet init        # 生成 L1 钱包（私钥只在本机）
npx @keelcodes/agent-wallet status      # 查看 L1 / L2 两条路径
npx @keelcodes/agent-wallet upgrade     # 升级：EOA 作 owner + 默认限额 session key
npx @keelcodes/agent-wallet sessions    # 列出 session（服务端 + 本地 key）
npx @keelcodes/agent-wallet revoke      # 撤销 session（L1 不受影响）
```

## L1 与 L2

| | L1（EOA） | L2（智能账户 + session key） |
|---|---|---|
| 私钥 | 本机 `~/.keel/wallet.json`（0600） | session key 本机 `~/.keel/sessions/*.json`（0600） |
| gas | Base 走 EIP-3009，只需 USDC | enable 那笔 UserOp 需原生 gas |
| 限额 | 无（链上不约束） | 单次 $1 / 日 $20 / 7 天过期（服务端模板） |
| 撤销 | 无需 | `revoke`：卸载 validator，session 立即失效 |

升级是**叠加**：EOA 继续可收款、可直付，`upgrade` 失败也不会停摆。有 session key 时默认只走 L2（`allowEoaFallback: false`），不静默回退。

## 升级失败 / 补 gas

`enable` 是账户发起的 UserOp，需要智能账户有少量原生币。广播失败时：

- 已签名的 op 存在 `~/.keel/pending-enable.json`，session key 已落盘，L1 不受影响；
- 给智能账户充值后执行 `keel-wallet upgrade --resume` 续跑（不会重复创建 session）；
- 只想先看 payload：`upgrade --no-broadcast`。

## 安全边界

- 私钥只写本机 keystore（目录 0700、文件 0600，原子写）；不上传、不进日志、不进错误信息。
- `upgrade` 只把 session key 的**地址**上报给 relay，私钥本地生成并本地保存。
- 创建 session 需 owner 授权签名（EIP-191，5 分钟时效），relay 只接受该智能账户 owner 的签名。
- 备份提醒：`~/.keel/wallet.json` 丢失无法找回，请复制到离线介质，不要上传或粘贴到聊天。

## 环境变量

| 变量 | 说明 |
|---|---|
| `KEEL_HOME` | keystore 目录，默认 `~/.keel` |
| `KEEL_API_BASE` | 网关地址，默认 `https://keel.codes` |
| `KEEL_API_KEY` | wallet 模块 key（`sk_wallet_*`），也可 `--api-key` |
| `KEEL_CHAIN` | 默认链：`base` / `bsc` / `ethereum` |
| `KEEL_RPC_URL` | 可选：读 nonce / 估 gas 的 RPC |

## 开发

```bash
npm install
npm run typecheck
npm test        # node:test（tsx）
npm run build   # 产出 dist/，发布前自动执行
```
