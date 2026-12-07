# keelcodes 迁移说明（0.x → 1.0）

| 项 | 内容 |
|---|---|
| 当前版本 | 1.0.0（冻结） |
| 版本权威 | `pyproject.toml` 的 `version` 与 `keelcodes/_http.py` 的 `SDK_VERSION` 必须相等（`scripts/version-gate.mjs` 强制） |
| 版本规则 | 遵循 SemVer 2.0.0；与契约版本规则一致，见 `docs/split/openapi/VERSIONING.md` §2 |
| 持有方 | X1（接入与开发者体验） |

## 1. 1.0.0 冻结声明

1.0.0 是 Keel Python SDK 的首个冻结版本。此后：

- **兼容性承诺**：1.x 内不得移除/重命名公开符号、不得改变既有方法入参语义、不得改变错误分类；新增能力只以 MINOR 演进。
- **破坏性变更**：只能升 `2.0.0`，并须提前 ≥ 10 个工作日书面通知全部消费方（判定与流程见 `VERSIONING.md` §3.1）。
- **版本一致性**：任何发版前必须通过 `node scripts/version-gate.mjs`（退出码 0）。

## 2. 0.x → 1.0 迁移指引

0.x 为草案期，不承诺向后兼容。迁移到 1.0.0 时按下列要点核对：

1. **客户端构造**
   - 统一入口：`Keel(base_url=..., api_key=..., timeout=...)`；`base_url` 缺省 `https://keel.codes`，`timeout` 缺省 30s。
   - 鉴权：`api_key` 以 `Authorization: Bearer <key>` 注入（按模块签发 `sk_<module>_*`）。
2. **命名空间**
   - 四模块固定为 `keel.payment / keel.wallet / keel.data / keel.account`；不再提供顶层散装方法。
3. **错误处理**
   - 所有 HTTP 错误统一抛 `KeelApiError`，字段 `path / status / code / body`；捕获与降级请以 `code` 分支，不要匹配 `message` 文案。
4. **版本标识**
   - 出站请求头 `X-Keel-Version` 取自 `SDK_VERSION`；服务端可据此做兼容路由。
5. **空值序列化**
   - 请求体经 `camel_dict` 归一化：`snake_case → camelCase`，且 `None` 字段不发送。

## 3. 校验命令

```bash
node scripts/version-gate.mjs                      # 版本门禁（SemVer + 同步 + 1.0 迁移门 + changeset 完整性）
python3 -m compileall -q projects/keel-python/keelcodes
```
