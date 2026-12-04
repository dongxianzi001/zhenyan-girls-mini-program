# 臻颜少女测试环境索引与权限清单

仅适用于 CloudBase 测试环境：`zhenyan-test-d2grtc0azb3718b06`。

`initTestEnvironment` 只使用公开 SDK 的 `db.createCollection` 和普通数据库 API。当前 SDK 没有稳定公开的索引、复合索引或集合权限管理接口，因此本清单必须在测试 CloudBase 控制台人工完成。不要使用私有 API。

## 1. 集合权限

以下 23 个集合统一设置为：**客户端不可直接读写，仅允许云函数/服务端访问**。不要设置为“所有用户可读写”。

`users`, `addresses`, `categories`, `products`, `orders`, `systemSettings`, `homeConfigs`, `referralCandidates`, `referralRelations`, `performanceRecords`, `agentProfiles`, `agentLevelRecords`, `quarterlyPerformance`, `directRewardSequences`, `rewardLedgers`, `quarterSettlements`, `wallets`, `walletRecords`, `withdrawRequests`, `adminAuditLogs`, `replacementRecords`, `paymentTransactionClaims`, `regionAgents`。

## 2. REQUIRED UNIQUE INDEX：Seed 前必须完成

以下 16 个唯一约束必须在执行 `seedTestData` 前创建并确认状态正常。

| 序号 | 集合 | 类型 | 字段顺序 |
|---:|---|---|---|
| 1 | referralCandidates | UNIQUE | userId ASC |
| 2 | referralRelations | UNIQUE | userId ASC |
| 3 | performanceRecords | UNIQUE | orderId ASC |
| 4 | agentProfiles | UNIQUE | userId ASC |
| 5 | quarterlyPerformance | COMPOUND UNIQUE | userId ASC, periodKey ASC |
| 6 | rewardLedgers | UNIQUE | idempotencyKey ASC |
| 7 | quarterSettlements | UNIQUE | idempotencyKey ASC |
| 8 | quarterSettlements | COMPOUND UNIQUE | periodKey ASC, userId ASC |
| 9 | wallets | UNIQUE | userId ASC |
| 10 | walletRecords | UNIQUE | idempotencyKey ASC |
| 11 | withdrawRequests | UNIQUE | idempotencyKey ASC |
| 12 | replacementRecords | UNIQUE | idempotencyKey ASC |
| 13 | users | UNIQUE | openid ASC |
| 14 | users | UNIQUE | inviteCode ASC |
| 15 | orders | COMPOUND UNIQUE | openid ASC, clientRequestId ASC |
| 16 | systemSettings | UNIQUE | key ASC |

`paymentTransactionClaims._id`、`directRewardSequences._id` 和 `regionAgents._id` 使用数据库天然主键唯一性，不另建唯一索引。

## 3. REQUIRED QUERY INDEX：业务联调前完成

以下 28 个普通或联合普通索引不承担 Seed 幂等约束，但应在正式接口联调前创建，避免 CloudBase 查询报缺少索引。

| 序号 | 集合 | 类型 | 字段顺序 |
|---:|---|---|---|
| 1 | referralCandidates | NORMAL | referrerUserId ASC |
| 2 | referralRelations | NORMAL | referrerUserId ASC |
| 3 | performanceRecords | NORMAL | buyerUserId ASC |
| 4 | performanceRecords | NORMAL | periodKey ASC |
| 5 | performanceRecords | NORMAL | directReferrerUserId ASC |
| 6 | agentLevelRecords | COMPOUND NORMAL | userId ASC, effectiveAt DESC |
| 7 | rewardLedgers | NORMAL | sourceOrderId ASC |
| 8 | rewardLedgers | COMPOUND NORMAL | userId ASC, createdAt DESC |
| 9 | rewardLedgers | COMPOUND NORMAL | rewardType ASC, status ASC, createdAt DESC |
| 10 | quarterSettlements | COMPOUND NORMAL | periodKey ASC, status ASC |
| 11 | walletRecords | COMPOUND NORMAL | userId ASC, createdAt DESC |
| 12 | walletRecords | COMPOUND NORMAL | sourceType ASC, sourceId ASC |
| 13 | withdrawRequests | COMPOUND NORMAL | userId ASC, createdAt DESC |
| 14 | withdrawRequests | COMPOUND NORMAL | status ASC, createdAt DESC |
| 15 | adminAuditLogs | COMPOUND NORMAL | orderId ASC, createdAt DESC |
| 16 | adminAuditLogs | COMPOUND NORMAL | action ASC, createdAt DESC |
| 17 | adminAuditLogs | NORMAL | targetId ASC |
| 18 | replacementRecords | COMPOUND NORMAL | replacementUserId ASC, status ASC |
| 19 | replacementRecords | COMPOUND NORMAL | applicantUserId ASC, createdAt DESC |
| 20 | replacementRecords | COMPOUND NORMAL | status ASC, createdAt DESC |
| 21 | paymentTransactionClaims | NORMAL | orderId ASC |
| 22 | paymentTransactionClaims | COMPOUND NORMAL | status ASC, claimedAt DESC |
| 23 | users | NORMAL | referrerUserId ASC |
| 24 | users | COMPOUND NORMAL | participantStatus ASC, referrerUserId ASC |
| 25 | orders | COMPOUND NORMAL | status ASC, createdAt DESC |
| 26 | orders | COMPOUND NORMAL | rewardRuleVersion ASC, receivedAt DESC |
| 27 | orders | NORMAL | thirdPartyTransactionNoNormalized ASC |
| 28 | products | NORMAL | packageCode ASC |

`products.packageCode` 不设唯一索引。当前服务端有重复查询校验，但不是并发原子唯一约束。

## 4. OPTIONAL PERFORMANCE INDEX：非阻断优化

以下 7 个索引不承担业务唯一性，可在页面联调或出现慢查询前后补充。

| 集合 | 类型 | 字段顺序 |
|---|---|---|
| addresses | COMPOUND NORMAL | openid ASC, isDefault DESC, createdAt DESC |
| categories | COMPOUND NORMAL | enabled ASC, sort DESC, createdAt ASC |
| products | COMPOUND NORMAL | enabled ASC, sort DESC, createdAt DESC |
| products | COMPOUND NORMAL | categoryId ASC, enabled ASC, sort DESC, createdAt DESC |
| orders | COMPOUND NORMAL | openid ASC, status ASC, createdAt DESC |
| performanceRecords | COMPOUND NORMAL | buyerUserId ASC, periodKey ASC |
| performanceRecords | NORMAL | completedAt DESC |

源码存在 `{ ancestorUserIds: userId }` 的历史管理查询。如果控制台支持数组字段普通索引，可以为 `performanceRecords.ancestorUserIds` 创建非唯一索引；不得创建 UNIQUE。缺少该可选索引不会改变 V2.1 计算语义。

## 5. 推荐人工执行顺序

1. 执行 `prepareStructure`，确认 23 个集合全部存在且 `failedCollections` 为空。
2. 将 23 个集合权限统一设置为“客户端不可直接读写，仅云函数访问”。
3. 按第 2 节顺序创建 16 个 REQUIRED UNIQUE INDEX，并逐项确认状态正常。
4. 执行 `seedTestData`。
5. 按第 3 节创建 28 个 REQUIRED QUERY INDEX，再开始订单、奖励、结算、人员顶替等接口联调。
6. 按实际查询规模补充第 4 节的 7 个性能索引。

## 6. 验收

1. 所有索引状态必须为“正常”。
2. 重复写入相同 `openid`、`inviteCode`、`idempotencyKey` 时，应由唯一索引拒绝。
3. 确认小程序客户端不能直接读取或写入上述集合。
4. 不运行旧 `initDatabase`。
