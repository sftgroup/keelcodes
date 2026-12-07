# Keel 文档总索引

> 本文件是 `docs/` 的**统一导航入口**。找文档先看这里，再按分类进入。
>
> **仓身份（2026-12-07）**：本仓 `sftgroup/keel` 为唯一开发源（U4 B0–B9 已由 11 个 PR #12–#22 合入 `main@093d834`，CI 全绿）；`sftgroup/keelcodes` 为 Apache-2.0 公开快照（`scripts/keelcodes-snapshot.sh` 单向产出）；`sftgroup/infraX` 已并入并已完成 B10 冻结（只读归档，`MIGRATING.md` 已推送，2026-12-07）。任务 ID 沿用 `INFRAX-*` 前缀，仅作历史标识。
>
> - **任务文档（v2.4，2026-12-02 起）**：仓库根 [INDEX.md](../INDEX.md) 为总入口；现行任务见 [TASKLIST.md](../TASKLIST.md)、归档见 [TASKLIST-ARCHIVE-2026.md](../TASKLIST-ARCHIVE-2026.md)、里程碑见 [PROGRESS.md](../PROGRESS.md)。
> - **历史任务表只读**：[split/KEEL_UPGRADE_WBS.md](split/KEEL_UPGRADE_WBS.md) 已于 2026-12-02 冻结；TASKLIST / infrax_tasklist / KEEL_TASKS / INFRAX_TASK_DISPATCH_DATA_ML 已迁入 [archive/tasklists/](archive/tasklists/)，不再更新。
> - **维护约定**：新增文档必须在下方对应分类登记一行；状态用 `活跃` / `参考` / `历史` / `只读归档` / `冻结基线`。移动或合并文档时同步更新本索引。

## 我想找……

| 我要做的事 | 去这里 |
|---|---|
| 看任务进度 / 排期 / 决策 | [split/KEEL_UPGRADE_WBS.md](split/KEEL_UPGRADE_WBS.md) + §1 |
| 了解整体架构 | [ARCHITECTURE.md](ARCHITECTURE.md)、[PLATFORM_ARCHITECTURE.md](PLATFORM_ARCHITECTURE.md) |
| 调某个服务 / 查接口 | §2 接口参考、§3 服务手册 |
| 客户 / B 端接入 | §4 集成·对接·客户 |
| 支付 / AA / Solana / 托管 | §5 支付·AA·Solana |
| 数据 / ML / 因子 | §6 数据·ML·因子 |
| 线上运维 / 监控 / 回滚 | §7 运维·监控·回滚 |
| 历史报告 / 事件 / 归档 | §8 报告·事件、§9 归档 |

---

## 1. 立项 · 任务 · 排期

### 1.1 KEEL-UPGRADE-1（伞形立项，执行中）

| 文档 | 说明 |
|---|---|
| [split/KEEL_UPGRADE_WBS.md](split/KEEL_UPGRADE_WBS.md) | **2026-12-02 起只读**；现行任务见根 [TASKLIST.md](../TASKLIST.md) |
| [split/KEEL_UPGRADE_CHARTER.md](split/KEEL_UPGRADE_CHARTER.md) | 立项书（**执行中**：D1/D2/D3 已完成，D4 仓整合已执行，D4.1 公开快照收口 PR #28 待合） |
| [split/BASELINE_DEFECTS_PLAN.md](split/BASELINE_DEFECTS_PLAN.md) | 基线缺陷修复子轨（BF-01..07） |
| [split/U1_01_RECEIPT.md](split/U1_01_RECEIPT.md) | U1-01 回执：`.236` runner 服务化 |
| [split/U1_02_03_RECEIPT.md](split/U1_02_03_RECEIPT.md) | U1-02/03 回执：`runs-on` 切换与首批 job 验证 |
| [split/U1_05_GATE_AND_ROLLBACK.md](split/U1_05_GATE_AND_ROLLBACK.md) | U1-05 回执：25 项门禁固化与回滚（PASS） |
| [split/BRAND_BASELINE.md](split/BRAND_BASELINE.md) | 品牌扫描基线（冻结） |
| [split/ORDERS_2026-11-30_KEEL_UPGRADE.md](split/ORDERS_2026-11-30_KEEL_UPGRADE.md) | Keel 升级执行令归档（第一批 U0/U1） |

### 1.2 Wave 排期任务书（参考 / 历史）

| 文档 | 说明 |
|---|---|
| [SPLIT_PLAN.md](SPLIT_PLAN.md) | 总体拆分计划 |
| [split/WAVE1_TASKS.md](split/WAVE1_TASKS.md) | Wave 1 任务单（B1 / W3 / D1 / D2） |
| [split/WAVE2_TASKS.md](split/WAVE2_TASKS.md) | Wave 2 任务单（W1 / W2 / P1 + 数据边界迁移） |
| [split/WAVE3_TASKS.md](split/WAVE3_TASKS.md) | Wave 3 任务书（D3 / K1 / F1 / X1） |
| [split/WAVE4_TASKS.md](split/WAVE4_TASKS.md) | Wave 4 任务书（P2 副本一致性 / 计费口径 / 治理台账） |
| [EXECUTION_PLAN_GANTT.md](EXECUTION_PLAN_GANTT.md) | 执行计划甘特图 |
| [split/GROUPING_REVIEW.md](split/GROUPING_REVIEW.md) | 分组复审（2026-11-22） |
| [split/E2E_GROUP.md](split/E2E_GROUP.md) | E2E 组职责说明 |

### 1.3 执行令归档（历史）

| 文档 | 说明 |
|---|---|
| [split/ORDERS_2026-11-23.md](split/ORDERS_2026-11-23.md) | 执行令归档 · 2026-11-23 |
| [split/ORDERS_2026-11-28.md](split/ORDERS_2026-11-28.md) | 执行令归档 · 2026-11-28 |
| [split/ORDERS_2026-11-29.md](split/ORDERS_2026-11-29.md) | 执行令归档 · 2026-11-29 |

### 1.4 历史任务清单（已归档，只读）

> 自 2026-12-01 起，任务进度**只记入 [split/KEEL_UPGRADE_WBS.md](split/KEEL_UPGRADE_WBS.md)**；下列清单已迁入 `archive/tasklists/`，仅作历史查阅。

| 文档 | 说明 |
|---|---|
| [TASKLIST.md](archive/tasklists/TASKLIST.md) | 定价改版 + x402 标准化（只读） |
| [infrax_tasklist.md](archive/tasklists/infrax_tasklist.md) | Keel 统一任务台账（只读） |
| [KEEL_TASKS.md](archive/tasklists/KEEL_TASKS.md) | Keel 重构任务清单（只读） |
| [INFRAX_TASK_DISPATCH_DATA_ML.md](archive/tasklists/INFRAX_TASK_DISPATCH_DATA_ML.md) | 数据 + ML 派发清单（只读） |

### 1.5 Keel 化 / 重构方案（参考）

| 文档 | 说明 |
|---|---|
| [KEEL_M4_MASTER_PLAN.md](KEEL_M4_MASTER_PLAN.md) | infraX 侧 Keel 消费化总方案（M4） |
| [KEEL_ABSORB_PLAN.md](KEEL_ABSORB_PLAN.md) | Keel 吸收方案（infraX 内化 Keel） |
| [KEEL_PLAN.md](KEEL_PLAN.md) | infraX 接入与存量迁移 |
| [INFRAX_REFACTOR_BLUEPRINT.md](INFRAX_REFACTOR_BLUEPRINT.md) | Keel 模块化重构蓝图 |
| [KEEL_W1_KICKOFF.md](KEEL_W1_KICKOFF.md) | 存量割接 W1 开工包 |
| [split/U4_INFRAX_TO_KEEL_PLAN.md](split/U4_INFRAX_TO_KEEL_PLAN.md) | U4 infraX → keel 归并母方案 |
| [split/U4_PHASE_BC_PLAN.md](split/U4_PHASE_BC_PLAN.md) | U4 Phase B/C 目录映射与分批 PR 清单（**2026-12-07 执行完成，结果见 §0**） |
| [split/U4_ASSET_INVENTORY.md](split/U4_ASSET_INVENTORY.md) | U4 Phase A 资产清单 |
| [archive/EPF-9_POCKETX_RENAME_PLAN.md](archive/EPF-9_POCKETX_RENAME_PLAN.md) | 旧移动版改名计划（历史归档） |

> 上述多份为不同阶段的方案，**执行口径以 KEEL_UPGRADE_CHARTER / WBS 为准**。

---

## 2. 架构 · 契约 · 规范

### 2.1 总体架构与对外契约

| 文档 | 说明 |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | 系统总体架构 |
| [PLATFORM_ARCHITECTURE.md](PLATFORM_ARCHITECTURE.md) | 平台架构 |
| [DATA_FLOW_ARCHITECTURE.md](DATA_FLOW_ARCHITECTURE.md) | 数据流架构 |
| [FEATURE_INVENTORY.md](FEATURE_INVENTORY.md) | 功能清单 |
| [SERVICE_API_REFERENCE.md](SERVICE_API_REFERENCE.md) | 对外微服务 API 参考 |
| [SERVICE_ENDPOINTS_OBSERVABILITY.md](SERVICE_ENDPOINTS_OBSERVABILITY.md) | 服务端点与可观测性 |
| [PRICING.md](PRICING.md) | 定价 |
| [KEEL_CONTRACT_V1.md](KEEL_CONTRACT_V1.md) | Keel 对外契约 v1 |
| [KEEL_ENDPOINTS.md](KEEL_ENDPOINTS.md) | Keel 端点统一映射表 |
| [KEEL_ACTIONS.md](KEEL_ACTIONS.md) | Keel 4 模块动作面定义 |
| [KEEL_IDEMPOTENCY.md](KEEL_IDEMPOTENCY.md) | 幂等键语义规范 |
| [KEEL_NAMING.md](KEEL_NAMING.md) | 命名约定 |
| [KEEL_CAPABILITY_MATRIX.md](KEEL_CAPABILITY_MATRIX.md) | 能力矩阵 |
| [KEY_MANAGEMENT.md](KEY_MANAGEMENT.md) | 密钥管理 |
| [COMPLIANCE.md](COMPLIANCE.md) | 合规 |
| [INFRAX_OPENSOURCE_LICENSE_PLAN.md](INFRAX_OPENSOURCE_LICENSE_PLAN.md) | 开源与许可证方案 |
| [SCENARIO_TEST_SPEC.md](SCENARIO_TEST_SPEC.md) | 场景测试规范 |
| [TSS_EVALUATION.md](TSS_EVALUATION.md) | TSS 方案评估 |

### 2.2 工程基线（WP1–WP9）与治理

| 文档 | 说明 |
|---|---|
| [split/API_CONTRACT.md](split/API_CONTRACT.md) | API 契约与命名空间（WP3） |
| [split/DATA_OWNERSHIP.md](split/DATA_OWNERSHIP.md) | 数据所有权矩阵（WP2） |
| [split/AUTH_MATRIX.md](split/AUTH_MATRIX.md) | 鉴权与密钥矩阵（WP5） |
| [split/SERVICE_INVENTORY.md](split/SERVICE_INVENTORY.md) | 服务与入口清单（WP1） |
| [split/BILLING_CATALOG_V1.md](split/BILLING_CATALOG_V1.md) | 计费目录 v1（52 个计费点定稿，**现行**） |
| [split/BILLING_CATALOG_V0.md](archive/plans/BILLING_CATALOG_V0.md) | 计费目录 v0（被 v1 取代，历史参考） |
| [split/SHARED_DECOUPLING.md](split/SHARED_DECOUPLING.md) | shared 解耦方案（WP6） |
| [split/ENGINEERING_BASELINE.md](split/ENGINEERING_BASELINE.md) | 工程与观测基线（WP7） |
| [split/DEPLOY_BASELINE.md](split/DEPLOY_BASELINE.md) | 部署基线治理 |
| [split/GOVERNANCE.md](split/GOVERNANCE.md) | 组织治理（WP8） |
| [split/GO_NO_GO.md](split/GO_NO_GO.md) | Go / No-Go 清单（WP9） |
| [split/RISK_REGISTER.md](split/RISK_REGISTER.md) | 风险登记册 |
| [split/R045_WEBHOOK_SECRET_RECEIVERS.md](split/R045_WEBHOOK_SECRET_RECEIVERS.md) | PAYMENTS_WEBHOOK_SECRET 接收方清单 |
| [split/openapi/VERSIONING.md](split/openapi/VERSIONING.md) | OpenAPI 版本策略 |

### 2.3 数据边界 / 拆分方案

| 文档 | 说明 |
|---|---|
| [split/PAYMENT_ESCROW_TABLE_SPLIT.md](split/PAYMENT_ESCROW_TABLE_SPLIT.md) | escrow 与 payments 共库拆分 |
| [split/AA_TABLE_SPLIT.md](split/AA_TABLE_SPLIT.md) | `aa_*` 表拆分方案 |
| [split/M1_COLLECTORS_SPLIT.md](split/M1_COLLECTORS_SPLIT.md) | 采集器执行面拆分 |
| [split/O1_05_AA_SPLIT_PREREQ.md](split/O1_05_AA_SPLIT_PREREQ.md) | AA 切流前置（仅准备） |
| [data-service-contract.md](data-service-contract.md) | 数据服务契约 |
| [requirements-data-service-contract.md](requirements-data-service-contract.md) | 数据服务契约需求 |
| [requirements-data-service-contract-acceptance.md](requirements-data-service-contract-acceptance.md) | 数据服务契约验收 |

### 2.4 架构决策记录（ADR）

| 文档 | 说明 |
|---|---|
| [adr/ADR-0001-api-namespace-and-versioning.md](adr/ADR-0001-api-namespace-and-versioning.md) | API 命名空间归属与版本策略 |
| [adr/ADR-0002-billing-client-optional-b1-metering.md](adr/ADR-0002-billing-client-optional-b1-metering.md) | billing-client 可选接入 B1 计量 |
| [adr/ADR-0003-billing-client-occupancy-quota.md](adr/ADR-0003-billing-client-occupancy-quota.md) | billing-client 新增 occupancy / quota |

---

## 3. 服务手册（`docs/services/`）

| 文档 | 服务 |
|---|---|
| [services/README.md](services/README.md) | 服务手册索引 |
| [services/dc.md](services/dc.md) | DC 数据中台 |
| [services/data.md](services/data.md) | 数据服务 |
| [services/collector.md](services/collector.md) | 事件采集 |
| [services/market.md](services/market.md) | Collector-Market 行情（:9101） |
| [services/payments.md](services/payments.md) | 支付引擎 |
| [services/waas.md](services/waas.md) | WaaS 钱包即服务 |
| [services/mpc.md](services/mpc.md) | MPC 多方计算钱包（:9104） |
| [services/vault.md](services/vault.md) | Vault 多签保险库 |
| [services/chain-rpc.md](services/chain-rpc.md) | 链 RPC |
| [services/admin.md](services/admin.md) | 管理后台 |
| [services/web.md](services/web.md) | Web / 网关 |
| [services/ragservicer.md](services/ragservicer.md) | RAG 检索服务 |
| [services/knowledge-injector.md](services/knowledge-injector.md) | 知识注入器 |
| [services/ml-service.md](services/ml-service.md) | ML 服务 |
| [services/ml-graph-factors.md](services/ml-graph-factors.md) | ML 图因子 |

---

## 4. 集成 · 对接 · 客户

| 文档 | 说明 |
|---|---|
| [API_ACCESS.md](API_ACCESS.md) | API 访问方式 |
| [CUSTOMER_ACCESS_GUIDE.md](CUSTOMER_ACCESS_GUIDE.md) | 客户接入指南 |
| [CUSTOMER_INTEGRATION_NOTICE.md](CUSTOMER_INTEGRATION_NOTICE.md) | 客户集成通知 |
| [SDK_INTEGRATION.md](SDK_INTEGRATION.md) | SDK 集成 |
| [DATA_SDK_QUICKSTART.md](DATA_SDK_QUICKSTART.md) | 数据 SDK 快速开始 |
| [INTEGRATION_PLATFORM.md](INTEGRATION_PLATFORM.md) | 平台集成 |
| [INTEGRATION_DATA_SERVICE.md](INTEGRATION_DATA_SERVICE.md) | 数据服务集成 |
| [INTEGRATION_LIGHTRAG.md](INTEGRATION_LIGHTRAG.md) | LightRAG 集成 |
| [MCP_USAGE.md](MCP_USAGE.md) | MCP 使用 |
| [MCP_REQUIREMENTS.md](MCP_REQUIREMENTS.md) | MCP 需求 |
| [SUBSCRIPTION_FLOW.md](archive/plans/SUBSCRIPTION_FLOW.md) | 订阅流程 |
| [DC_SUBSCRIPTION_UX.md](DC_SUBSCRIPTION_UX.md) | DC 订阅 UX |
| [WAAS_INTEGRATION_GUIDE.md](WAAS_INTEGRATION_GUIDE.md) | WaaS 接入指南 |
| [WAAS_EXTERNAL_SUMMARY.md](WAAS_EXTERNAL_SUMMARY.md) | WaaS 对外摘要 |
| [WAAS_CUSTOMER_REQUIREMENT_MAP.md](WAAS_CUSTOMER_REQUIREMENT_MAP.md) | WaaS 客户需求映射 |
| [WAAS_RECEIVE_ADDRESS_SLA.md](WAAS_RECEIVE_ADDRESS_SLA.md) | WaaS 收款地址 SLA |
| [X402_BIZ_ONBOARDING.md](X402_BIZ_ONBOARDING.md) | x402 B 端接入指南 |
| [X402_STANDARDIZATION.md](X402_STANDARDIZATION.md) | x402 标准化 |
| [X402_ACTORA_QUICKSTART.md](X402_ACTORA_QUICKSTART.md) | x402 + ACTORA 快速开始 |
| [ERC7715_SUPPORT_PLAN.md](ERC7715_SUPPORT_PLAN.md) | ERC-7715 外部钱包授权方案 |
| [AA_SDK_QUICKSTART.md](AA_SDK_QUICKSTART.md) | AA SDK 快速开始 |
| [AA_SDK_TECH_DESIGN.md](AA_SDK_TECH_DESIGN.md) | AA SDK 技术设计 |
| [AA_STACK_GOTCHAS.md](AA_STACK_GOTCHAS.md) | AA 栈常见坑 |

---

## 5. 支付 · AA · Solana · 钱包模块

| 文档 | 说明 |
|---|---|
| [KEEL_PAYMENT_MODULE.md](KEEL_PAYMENT_MODULE.md) | Payment 模块边界（M-A） |
| [KEEL_WALLET_MODULE.md](KEEL_WALLET_MODULE.md) | Wallet 模块边界（M-B） |
| [KEEL_DATA_MODULE.md](KEEL_DATA_MODULE.md) | Data 模块边界（M-C） |
| [AA_RELAY_BILLING.md](AA_RELAY_BILLING.md) | AA relay 计费 |
| [AA_NEW_CHAIN_DEPLOYMENT.md](AA_NEW_CHAIN_DEPLOYMENT.md) | AA 新链部署 |
| [AASDK4_A11_TECH_DESIGN.md](AASDK4_A11_TECH_DESIGN.md) | AASDK4 / A11 技术设计 |
| [MPC_SOLANA_ED25519_FEASIBILITY.md](MPC_SOLANA_ED25519_FEASIBILITY.md) | MPC Solana Ed25519 可行性 |
| [PAYMASTER_RUNBOOK.md](PAYMASTER_RUNBOOK.md) | Paymaster 运维手册 |
| [PAYMASTER_PROVISION_REQUEST.md](PAYMASTER_PROVISION_REQUEST.md) | Paymaster 开通申请 |
| [PAYMASTER_ONCHAIN_ESCROW_DESIGN.md](PAYMASTER_ONCHAIN_ESCROW_DESIGN.md) | 平台钱包托管合约架构设计 |
| [INFRAX_ESCROW_GUIDE.md](INFRAX_ESCROW_GUIDE.md) | InfraXEscrow 部署与集成指引 |
| [SOLANA_CUSTODY_RUNBOOK.md](SOLANA_CUSTODY_RUNBOOK.md) | Solana 托管运行手册 |
| [SOLANA_SUPPORT_PLAYBOOK.md](SOLANA_SUPPORT_PLAYBOOK.md) | Solana 支持手册 |
| [SOLANA_GA_SIGNOFF.md](SOLANA_GA_SIGNOFF.md) | Solana GA 签核 |
| [KEEL_SOLANA_SQUADS_PLAN.md](KEEL_SOLANA_SQUADS_PLAN.md) | Solana（Squads）方案 + aa-relay 合并 |
| [KEEL_A2A_DIRECT_PLAN.md](KEEL_A2A_DIRECT_PLAN.md) | A2A Direct 结算方案 |
| [KEEL_ROUTE_C_PLAN.md](KEEL_ROUTE_C_PLAN.md) | Route C（自研 validator + Keel hook） |
| [req-09-payments-caller-oneoff-and-subscription-detail.md](req-09-payments-caller-oneoff-and-subscription-detail.md) | 支付单次调用 + 订阅明细需求 |
| [aa-auto-renew-funding-requirements-infrax.md](aa-auto-renew-funding-requirements-infrax.md) | AA 自动续费资金需求 |
| [aa-relay-session-rollover-fix-infrax.md](aa-relay-session-rollover-fix-infrax.md) | aa-relay 会话轮换修复 |
| [infrax-bundler-restore-handoff.md](infrax-bundler-restore-handoff.md) | bundler 恢复交接 |

---

## 6. 数据 · ML · 因子

| 文档 | 说明 |
|---|---|
| [DATA_SERVICE_CATALOG.md](DATA_SERVICE_CATALOG.md) | 数据服务数据目录 |
| [DATA_MODULE_RAG_PLAN.md](DATA_MODULE_RAG_PLAN.md) | 数据模块 RAG 方案 |
| [MOOMOO_DATA_INTEGRATION.md](MOOMOO_DATA_INTEGRATION.md) | moomoo 数据接入 |
| [moomoo-API-Doc-zh-Python.md](moomoo-API-Doc-zh-Python.md) | moomoo OpenAPI 文档（Python） |
| [MERGE_PLAN_AITRADER.md](MERGE_PLAN_AITRADER.md) | AiTrader 合并计划 |
| [req-04-infrax-mlservice-arch-opt.md](req-04-infrax-mlservice-arch-opt.md) | ml-service 架构优化需求 |
| [req-05-auto-find-factor.md](req-05-auto-find-factor.md) | 自动寻因子需求 |
| [req-06-factor-factory.md](req-06-factor-factory.md) | 因子工厂需求 |
| [req-07-factor-mining-integration.md](req-07-factor-mining-integration.md) | 因子挖掘集成需求 |
| [req-08-factor-screening-observability.md](req-08-factor-screening-observability.md) | 因子筛选可观测性需求 |
| [INFRAX_REQ_SUMMARY_ARCH_AUTOFIND_FACTORY.md](INFRAX_REQ_SUMMARY_ARCH_AUTOFIND_FACTORY.md) | 架构优化 + 自动寻因子 + 因子工厂需求汇总 |
| [FACTOR_FACTORY_HW_EVOLUTION.md](FACTOR_FACTORY_HW_EVOLUTION.md) | 因子工厂硬件演进 |
| [INFRAX_CALIBRATION_SELFCHECK.md](INFRAX_CALIBRATION_SELFCHECK.md) | 口径自查表（FF-7.29） |
| [requirements-ashare-data.md](requirements-ashare-data.md) | A 股个股与板块数据需求 |
| [requirements-onv-ashare.md](requirements-onv-ashare.md) | ONV A 股数据需求 |
| [requirements-infrax-dex-data.md](requirements-infrax-dex-data.md) | Keel DEX 数据需求 |
| [requirements-data-history-load.md](requirements-data-history-load.md) | 数据历史装载需求 |

---

## 7. 运维 · 监控 · 回滚 · 部署

| 文档 | 说明 |
|---|---|
| [INFRAX_MONITORING.md](INFRAX_MONITORING.md) | 全系统监控手册 |
| [MQ16_MONITORING.md](MQ16_MONITORING.md) | DC 配额与订阅监控（MQ-16） |
| [MONITORING_SNAPSHOT_20260823.md](MONITORING_SNAPSHOT_20260823.md) | 监控快照 · 2026-08-23 |
| [PAYMENTS_ROLLBACK.md](PAYMENTS_ROLLBACK.md) | 支付侧回滚预案 |
| [ML_THREE_LAYER_ROLLBACK.md](ML_THREE_LAYER_ROLLBACK.md) | ML 三层回滚 |
| [AA_GAS_FUNDING_RUNBOOK.md](AA_GAS_FUNDING_RUNBOOK.md) | AA gas 资金流程 |
| [CHAIN_RPC_GOVERNANCE_PLAN.md](CHAIN_RPC_GOVERNANCE_PLAN.md) | 链 RPC 治理方案 |
| [CHAIN_RPC_NO_DIRECT_VERIFY.md](CHAIN_RPC_NO_DIRECT_VERIFY.md) | 链 RPC 禁止直连核验 |
| [CHAIN_RPC_PERF_REPORT.md](CHAIN_RPC_PERF_REPORT.md) | 链 RPC 性能报告 |
| [INFRAX_BACKUP_MULTI_IP.md](INFRAX_BACKUP_MULTI_IP.md) | 数据备份 + 多 IP 出口方案 |
| [INFRAX_MIGRATION_SCALE_OUT.md](INFRAX_MIGRATION_SCALE_OUT.md) | 生产扩容迁移（方案 C） |
| [split/DRILL_REPORT.md](split/DRILL_REPORT.md) | 备份恢复与服务回滚演练报告 |
| [split/W2_M3_DEPLOY_SOLIDIFICATION.md](split/W2_M3_DEPLOY_SOLIDIFICATION.md) | 部署固化清单（K1-02） |

---

## 8. 报告 · 回执 · 事件 · 交接

| 文档 | 说明 |
|---|---|
| [DELIVERY_SUMMARY.md](DELIVERY_SUMMARY.md) | 数据栈交付总结 |
| [INFRAX_HANDOVER.md](INFRAX_HANDOVER.md) | 品牌迁移交接文档 |
| [split/WAVE2_M1_ACCEPTANCE_RECEIPT.md](split/WAVE2_M1_ACCEPTANCE_RECEIPT.md) | Wave 2 W2-M1 拆分验收回执 |
| [split/WAVE2_P1_ACCEPTANCE_RECEIPT.md](split/WAVE2_P1_ACCEPTANCE_RECEIPT.md) | Wave 2 P1 对外支付组验收回执 |
| [split/W2_M1_BATCH2_RECORD.md](split/W2_M1_BATCH2_RECORD.md) | W2-M1 批 2 · 6 分片切换记录 |
| [split/W3_DA01_D2.md](split/W3_DA01_D2.md) | W3-DA-01 · D2 交付 |
| [split/W3_DA03_WAAS_BILLING_PLANS_EVIDENCE.md](split/W3_DA03_WAAS_BILLING_PLANS_EVIDENCE.md) | waas.billing_plans 引用审计取证 |
| [split/W3_F1_01_INTEGRATION.md](split/W3_F1_01_INTEGRATION.md) | F1-01 前端运营对接 + 自测 |
| [split/DB4_JOINT_RECEIPT.md](split/DB4_JOINT_RECEIPT.md) | DB-4 联合「可删」回执 |
| [split/T_D2_PREDICTIONS_503.md](split/T_D2_PREDICTIONS_503.md) | T-D2 `/predictions` 503 语义改判 |
| [reports/aa-aax14-close-20261121.md](reports/aa-aax14-close-20261121.md) | AA 关户逐链 sweep 验收（AAX-14.6） |
| [reports/aa-aax55-close-20261121.md](reports/aa-aax55-close-20261121.md) | AA 关户与链上撤销验收（AAX-5.5） |
| [reports/aa-gas-rotation-20261121.md](reports/aa-gas-rotation-20261121.md) | AA Solana fee payer 轮换演练 |
| [reports/waas-recon-20261120.md](reports/waas-recon-20261120.md) | WAAS 对账日报 · 2026-11-20 |
| [reports/waas-recon-20261121.md](reports/waas-recon-20261121.md) | WAAS 对账日报 · 2026-11-21 |
| [ISSUE_RAGSERVICER_DEDUP_20260821.md](ISSUE_RAGSERVICER_DEDUP_20260821.md) | RAGservicer 去重不透明问题 |
| [ISSUE_RAGSERVICER_WRITELOCK_20260821.md](ISSUE_RAGSERVICER_WRITELOCK_20260821.md) | RAGservicer 写锁问题 |
| [RELEASE_NOTICE_2.1.2.md](RELEASE_NOTICE_2.1.2.md) | 2.1.2 发布通知 |
| [RELEASE_NOTES_2026-08-20.md](RELEASE_NOTES_2026-08-20.md) | 发布说明 · 2026-08-20 |
| [RELEASE_NOTES_2026-08-21.md](RELEASE_NOTES_2026-08-21.md) | 发布说明 · 2026-08-21 |

### 8.1 需求 / Feature Request（参考）

| 文档 | 说明 |
|---|---|
| [FEATURE_REQUEST_AGENTX_ESCROW_PAYPERCALL_20260817.md](FEATURE_REQUEST_AGENTX_ESCROW_PAYPERCALL_20260817.md) | AgentX escrow 按次付费 |
| [FEATURE_REQUEST_POCKETX_AASDK_ACCESS.md](FEATURE_REQUEST_POCKETX_AASDK_ACCESS.md) | PocketX 使用 aa-sdk |
| [FEATURE_REQUEST_RPC_SWITCH.md](FEATURE_REQUEST_RPC_SWITCH.md) | RPC 切换需求 |
| [FEATURE_REQUEST_MARKET_RPC_DEX_EXEC.md](FEATURE_REQUEST_MARKET_RPC_DEX_EXEC.md) | Market RPC DEX 执行需求 |
| [FEATURE_REQUEST_TRADE_ORCH_INTEGRATION_GAPS_20260911.md](FEATURE_REQUEST_TRADE_ORCH_INTEGRATION_GAPS_20260911.md) | Trade-Orch 集成的缺口 |

### 8.2 外部往来（历史）

| 文档 | 说明 |
|---|---|
| [onv/ONV_WAAS_REPLY_20261117.md](onv/ONV_WAAS_REPLY_20261117.md) | ONV 客户 WaaS 回复 |
| [onv/ONV_WAAS_SUPPLEMENT_20261117.md](onv/ONV_WAAS_SUPPLEMENT_20261117.md) | ONV 客户 WaaS 补充 |
| [onv/ONV_API_KEY_MODEL_20261117.md](onv/ONV_API_KEY_MODEL_20261117.md) | ONV API Key 模型 |
| [actora/ACTORA_WAAS_REPLY_20261117.md](actora/ACTORA_WAAS_REPLY_20261117.md) | ACTORA 客户 WaaS 回复 |
| [actora/ACTORA_CAPABILITY_MATRIX_20261020.md](actora/ACTORA_CAPABILITY_MATRIX_20261020.md) | ACTORA 能力矩阵 |

---

## 9. 归档（`docs/archive/`）

已确认过时/替换的历史文档，保留备查，**不再维护**。

| 目录 | 内容 |
|---|---|
| [archive/tasklists/](archive/tasklists/) | 历史任务清单（TASKLIST / infrax_tasklist / KEEL_TASKS / INFRAX_TASK_DISPATCH_DATA_ML，只读） |
| [archive/plans/SUBSCRIPTION_FLOW.md](archive/plans/SUBSCRIPTION_FLOW.md) | 月订阅设计（已废弃，被 PRICING 的额度包 + 年包取代） |
| [archive/plans/BILLING_CATALOG_V0.md](archive/plans/BILLING_CATALOG_V0.md) | 计费目录 v0（被 v1 取代） |
| [archive/prd/PRD.md](archive/prd/PRD.md) | 旧版总体 PRD |
| [archive/prd/](archive/prd/) | arbitrage（套利）数据契约 / WaaS 设计 / 数据需求 |
| [archive/prd/docs/](archive/prd/docs/) | 早期技术设计（mcp-hub / dc-v2 / tee-wallet / skill-publish） |
| [archive/test-reports/](archive/test-reports/) | 端到端测试报告（P1–P7）、代码审查、MPC 拆分审计 |

---

## 10. 索引维护约定

1. **唯一新增入口**：新增文档时，在上面对应分类加一行「路径 \| 一句话说明」，并给出状态。
2. **状态语义**：`活跃`=现行有效；`参考`=可查阅但非强制；`历史`=已完成/过期保留；`只读归档`=冻结不再改；`冻结基线`=作为验收起点的快照。
3. **避免重复**：同一主题如需新版本，新建后把旧版移入 §9 归档并在本表更新链接，不要在多处并行维护。
4. **任务类文档**：一律只记入 [split/KEEL_UPGRADE_WBS.md](split/KEEL_UPGRADE_WBS.md)，本索引仅保留指向。
