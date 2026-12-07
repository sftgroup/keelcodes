# Keel MCP — AI Agent 接入文档

> v0.5.0-20260801 | @keelcodes

## 架构

```
                          ┌─ vault-mcp    (:9108) ── infrax_vault DB
                          │
                          ├─ waas-mcp     (:9110) ── infrax_waas DB
                          │
AI Agent ── MCP 协议 ──┼─ dc-mcp       (:9103) ── infrax_dc / collector DB
                          │
                          ├─ mpc-mcp      (:9105) ── infrax_mpc DB
```

每个 MCP Server 是独立运行的进程（SSE 或 HTTP Streamable 模式），通过 `systemd` 托管，复用对应 DB 连接池。

## 服务状态

| MCP Server | 端口 | Tools | systemd unit | 传输 | 状态 |
|------------|------|-------|-------------|------|:---:|
| Wallet MCP | `:9110` | 37 | `infrax-wallet-mcp` | SSE | 运行中 |
| DC MCP | `:9103` | 13 | `infrax-dc-mcp` | HTTP Streamable | 运行中 |
| Market MCP | `:3013` | 12 | `infrax-market-mcp` | HTTP Streamable | 新增 |
| Vault MCP | `:9108` | 13 | `infrax-vault-mcp` | SSE | 运行中 |
| MPC MCP | `:9105` | 17 | `infrax-mpc-mcp` | SSE | 运行中 |
| Factor MCP | `:3014` | 5 | `infrax-factor-mcp` | HTTP Streamable | 运行中 |

## 配置（Claude Desktop / OpenClaw / Cursor）

```json
{
  "mcpServers": {
    "infrax-wallet": {
      "url": "http://<host>:9110/mcp/sse"
    },
    "infrax-dc": {
      "url": "http://<host>:9103/mcp/message"
    },
    "infrax-market": {
      "url": "http://<host>:3013/mcp/message"
    },
    "infrax-vault": {
      "url": "http://<host>:9108/mcp/sse"
    },
    "infrax-mpc": {
      "url": "http://<host>:9105/mcp/sse"
    }
  }
}
```

也可以使用 npm 包方式（npx 启动）：

```json
{
  "mcpServers": {
    "infrax": {
      "command": "npx",
      "args": ["-y", "@keelcodes/mcp"]
    }
  }
}
```

> ⚠️ 旧 `cp-server` 包（源码 `projects/mcp-server`）已删（2026-10-17，批次 7）；npm 侧 `@keelcodes/mcp` 正式版（1.0.0）发布受 `NPM_TOKEN` 门控。

---

## 一、Wallet MCP (`:9110`) — 37 tools

| Tool | 描述 | 参数 |
|------|------|------|
| `wallet_balance` | 查询钱包余额（原生 + ERC20） | address, chain?, token? |
| `wallet_send` | 发送原生代币 | to, amount, chain? |
| `wallet_simulate` | 估算 Gas | from, to, amount?, chain? |
| `wallet_rpc` | 获取 RPC 端点 | — |
| `wallet_health` | 健康检查 | — |
| `wallet_sweep` | 归集资金 | chain?, toAddress? |
| `wallet_status` | 交易状态查询 | txHash, chain? |
| `payment_create` | 创建支付订单 | planId, amount, method? |
| `payment_status` | 支付状态查询 | paymentId |
| `x402_pay` | x402 自动支付 | recipient, amount, token?, chain? |

### 使用示例

```
用户: "帮我在 Sepolia 上查 0xABC 的余额"
→ wallet_balance(address="0xABC", chain="sepolia")

用户: "给 0xDEF 转 0.01 ETH"
→ wallet_send(to="0xDEF", amount="0.01", chain="sepolia")

用户: "用 USDC 支付 10U 给 0xService"
→ x402_pay(recipient="0xService", amount="10", token="USDC")
```

---

## 二、DC MCP (`:9103`) — 13 tools

| Tool | 描述 | 参数 |
|------|------|------|
| `dc_events` | 查询链上事件 | chain?, address?, event_type?, limit? |
| `dc_stats` | 数据统计 | — |
| `dc_checkpoints` | 区块扫描位点 | chain? |
| `dc_plans` | 数据套餐列表 | — |
| `dc_tokens` | 代币列表查询 | chain?, symbol? |
| `dc_chains` | 支持的链列表 | — |
| `dc_price` | 实时价格（Binance） | symbol (ETH, BTC, USDT) |

### 使用示例

```
用户: "查最近 100 个 ETH Transfer"
→ dc_events(chain="ethereum", event_type="Transfer", limit="100")

用户: "BTC 现在什么价？"
→ dc_price(symbol="BTC")
```

---

## 二点五、Market MCP (`:3013`) — 12 tools (v0.5.0 新增)

OKX OnchainOS Market v6 全能力接入。支持代币搜索、行情K线、Meme币扫描、聪明钱信号、地址余额、交易历史等。

### 行情数据（8 个）

| Tool | 描述 | 参数 |
|------|------|------|
| `market_search` | 代币搜索 | keyword, chainIndex?, limit? |
| `market_hot` | 热门代币排行（30+筛选参数） | chainIndex, rankingType?, rankingTimeFrame?, rankBy?, limit? |
| `market_candles` | K线 OHLCV | chainIndex, tokenAddress, period?, limit? |
| `market_price` | 实时 DEX 价格 | chainIndex, tokenAddress |
| `market_balances` | 地址多链余额（免费） | address, chains? |
| `market_transactions` | 地址交易历史（免费） | address, chains?, limit? |
| `market_mempump` | Meme 币扫链 | chainIndex, protocol?, sortBy?, limit? |
| `market_mempump_detail` | Meme 币详情（dev持仓/honeypot/bundle） | chainIndex, tokenAddress |

### 交易分析（2 个）

| Tool | 描述 | 参数 |
|------|------|------|
| `market_signals` | 聪明钱/鲸鱼/KOL 信号 | chainIndex, signalType?, limit? |
| `market_leaderboard` | 交易排行榜（PnL/胜率/交易量） | chainIndex, leaderboardType?, limit? |

### 管理配置（3 个）

| Tool | 描述 | 参数 |
|------|------|------|
| `track_token` | 添加代币到监控列表 | chain, tokenAddress, label? |
| `list_tracked` | 查看监控列表 | chain? |
| `register_event` | 注册自定义链上事件签名 | chain, topicHash, eventType, eventName?, abi? |

### 使用示例

```
用户: "搜一下 PEPE 代币"
→ market_search(keyword="pepe")

用户: "Ethereum 上过去 24h 净流入最多的热门代币"
→ market_hot(chainIndex="1", rankingTimeFrame="4", rankBy="14")

用户: "0xABC 地址有多少钱？"
→ market_balances(address="0xABC")

用户: "有哪些新上的 Meme 币"
→ market_mempump(chainIndex="1", sortBy="volume24h")

用户: "监控 PEPE 这个代币"
→ track_token(chain="1", tokenAddress="0x6982508...", label="PEPE")
```

---

## 三、Vault MCP (`:9108`) — 13 tools

| Tool | 描述 | 参数 |
|------|------|------|
| `vault_dashboard` | 金库总览 | — |
| `vault_safes` | 列出 Safe | chain?, status? |
| `vault_safe_info` | Safe 详情 | safeId |
| `vault_create_safe` | 创建多签 | signers, threshold, chain |
| `vault_update_owners` | 更新签名人 | address, owners, threshold |
| `vault_create_tx` | 创建交易提案 | safeId, to, amount, tokenAddress?, data? |
| `vault_confirm_tx` | 签名确认 | safeAddress, safeTxHash, signature |
| ~~`vault_execute_tx`~~ | **已下线（2026-11-15）**：平台不再代付 gas，执行改为 REST `exec-payload` + 钱包广播 + `executed` | — |
| `vault_retry` | 重试部署 | chainId |
| ~~`vault_execute_ready`~~ | **已下线（2026-11-15）**：同上 | — |
| `vault_sync` | 同步链上状态 | safeAddress |
| `vault_status` | 服务状态 | walletAddress? |
| `vault_risk_check` | 风控检查 | to, amount?, chain? |

### 使用示例

```
用户: "创建一个 2/3 多签钱包"
→ vault_create_safe(signers=["0xA","0xB","0xC"], threshold=2, chain="sepolia")

用户: "给多签 0xSafe 提案转 0.1 ETH 给 0xRecipient"
→ vault_create_tx(safeId="0xSafe", to="0xRecipient", amount="0.1")
```

---

## 四、MPC MCP (`:9105`) — 17 tools (Agent Wallet v0.3.0)

### 钱包管理（5 个）

| Tool | 描述 | 参数 |
|------|------|------|
| `mpc_send_code` | 发送邮箱验证码 | email |
| `mpc_register` | 注册 MPC 钱包 | email, code |
| `mpc_recover` | 恢复 MPC 钱包 | email, code |
| `mpc_status` | 查询注册状态 | email |
| `mpc_create_wallet` | 一键全流程创建 | email |

### 会话管理（3 个）

| Tool | 描述 | 参数 |
|------|------|------|
| `mpc_session_unlock` | 解锁钱包 → session token (30min) | email, code |
| `mpc_session_lock` | 锁定钱包 | token |
| `mpc_session_status` | 会话状态 + 剩余时间 | token |

### Agent Wallet 操作（7 个）

| Tool | 描述 | 参数 |
|------|------|------|
| `mpc_balance` | 余额查询（原生 + ERC20） | token, chain?, tokenAddress? |
| `mpc_sign_message` | EIP-191 签名 | token, message |
| `mpc_sign_typed_data` | EIP-712 签名 | token, domain, types, value |
| `mpc_send_transaction` | 转账（限额 0.1 ETH） | token, to, amount, chain?, tokenAddress? |
| `mpc_contract_read` | 合约只读调用 | contractAddress, abi, method, args |
| `mpc_contract_write` | 合约写（模拟→签名→广播） | token, contractAddress, abi, method, args |
| `mpc_gas_estimate` | Gas 估算 | to, value?, data?, chain? |

### 使用示例

```
用户: "解锁我的 MPC 钱包，给 0xABC 转 0.01 ETH"
→ mpc_session_unlock(email="agent@keel.codes", code="888888")
→ 拿到 token
→ mpc_send_transaction(token="mpc_xxx", to="0xABC", amount="0.01", chain="sepolia")

用户: "用 MPC 钱包 approve 100 USDT"
→ mpc_contract_write(
    token="mpc_xxx",
    contractAddress="0xUSDT",
    abi=[approve],
    method="approve",
    args=["0xRouter", "100000000"]
  )
→ 自动 staticCall 模拟 → 通过 → 签名广播 → 返回 txHash
```

---

## 技术选型

| 项 | 选择 | 理由 |
|----|------|------|
| MCP SDK | `@modelcontextprotocol/sdk` | 官方，TypeScript 原生 |
| 传输模式 | SSE / HTTP Streamable | 可复用 Express 端口 |
| 认证 | 内网模式（可按服务配 API Key） | 后续可加统一认证 |
| 部署 | systemd unit，独立进程 | 崩溃自动重启 |
| 端口 | :9103/:9105/:9108/:9110/:3012/:3013/:3014/:3008 | 按服务独立 |

## MCP Tool 设计原则

1. **一个 Tool 做一件事** — 合并查询逻辑，不和 REST endpoint 1:1
2. **参数有默认值** — `limit` 默认 20，`chain` 默认 ethereum
3. **返回值自然语言友好** — 避免裸数据库字段名
4. **错误信息可读** — "Safe not found: 0xABC"，不返回 "404"
5. **敏感操作确认** — `mpc_send_transaction` 先模拟再执行
