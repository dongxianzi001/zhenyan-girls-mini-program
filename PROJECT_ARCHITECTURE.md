# 臻颜少女工程架构说明

本文依据本地代码静态盘点，未连接云环境；动态路由、集合字段及部署状态须进一步核实。

## 目录结构

- `miniprogram/`：微信原生小程序；`pages/` 页面，`services/` 服务，`config/` 环境配置。
- `cloudfunctions/`：云函数及 `shared/` 共用业务代码；各函数 `_shared` 为同步副本。
- `admin-web/`：Vue 管理后台；`scripts/` 工具脚本；`tests/` 本地测试。
- `deployment-backups/`、`deployment-verifications/`、`release-audit-20260911/`：历史部署与核验材料，不能视为当前线上状态。

## 小程序页面、跳转及接口

下表为每个页面代码中可静态识别的目标和函数名；经 service 间接调用、动态拼接不一定列全。

| 页面 | 静态跳转 | 直接识别的云函数 |
|---|---|---|
| pages/home/index | /pages/category/index, /pages/home/index, /pages/order-list/index, /pages/plans/index, /pages/product-detail/index, /pages/referral/index, /pages/team-members/index | 见服务层 |
| pages/plans/index | /pages/category/index, /pages/plans/index, /pages/product-detail/index | 见服务层 |
| pages/category/index | /pages/category/index, /pages/order-confirm/index, /pages/product-detail/index | 见服务层 |
| pages/search-result/index | /pages/product-detail/index | 见服务层 |
| pages/cart/index | /pages/cart/index, /pages/category/index, /pages/order-confirm/index, /pages/product-detail/index | 见服务层 |
| pages/mine/index | /pages/address-list/index, /pages/growth-center/index, /pages/mine/index, /pages/order-list/index, /pages/profile/index, /pages/referral/index, /pages/replacement-apply/index, /pages/rewards/index, /pages/wallet/index | 见服务层 |
| pages/product-detail/index | /pages/cart/index, /pages/order-confirm/index, /pages/product-detail/index | 见服务层 |
| pages/order-confirm/index | /pages/address-list/index, /pages/order-detail/index | 见服务层 |
| pages/payment/index | /pages/order-detail/index | 见服务层 |
| pages/refund-apply/index | /pages/order-detail/index | 见服务层 |
| pages/order-list/index | /pages/order-detail/index, /pages/payment/index | 见服务层 |
| pages/order-detail/index | /pages/payment/index, /pages/refund-apply/index | 见服务层 |
| pages/admin-orders/index | /pages/admin-order-detail/index | 见服务层 |
| pages/admin-order-detail/index | 见服务及组件 | 见服务层 |
| pages/admin-products/index | /pages/admin-product-edit/index | 见服务层 |
| pages/admin-product-edit/index | 见服务及组件 | 见服务层 |
| pages/admin-categories/index | /pages/admin-category-edit/index | 见服务层 |
| pages/admin-category-edit/index | 见服务及组件 | 见服务层 |
| pages/referral/index | /pages/home/index, /pages/team-members/index | 见服务层 |
| pages/replacement-apply/index | 见服务及组件 | 见服务层 |
| pages/team/index | 见服务及组件 | 见服务层 |
| pages/team-members/index | /pages/team-member-detail/index | 见服务层 |
| pages/team-member-detail/index | 见服务及组件 | 见服务层 |
| pages/team-orders/index | 见服务及组件 | 见服务层 |
| pages/growth-center/index | 见服务及组件 | 见服务层 |
| pages/rewards/index | /pages/order-detail/index, /pages/wallet/index, /pages/withdraw/index | 见服务层 |
| pages/wallet/index | /pages/withdraw/index | 见服务层 |
| pages/withdraw/index | 见服务及组件 | 见服务层 |
| pages/profile/index | 见服务及组件 | 见服务层 |
| pages/address-list/index | /pages/address-edit/index | 见服务层 |
| pages/address-edit/index | 见服务及组件 | 见服务层 |

### 服务层云函数调用

- `miniprogram/services/address.js`：addressApi
- `miniprogram/services/admin-product.js`：adminProductApi
- `miniprogram/services/admin.js`：adminOrderApi
- `miniprogram/services/agent.js`：orderApi
- `miniprogram/services/business-data-source.js`：未静态识别
- `miniprogram/services/business.js`：businessApi
- `miniprogram/services/cart.js`：未静态识别
- `miniprogram/services/checkout.js`：未静态识别
- `miniprogram/services/home-config.js`：homeConfigApi
- `miniprogram/services/order.js`：orderApi
- `miniprogram/services/product.js`：productApi
- `miniprogram/services/referral.js`：referralApi
- `miniprogram/services/replacement.js`：replacementApi
- `miniprogram/services/reward.js`：未静态识别
- `miniprogram/services/user.js`：userApi
- `miniprogram/services/wallet.js`：walletApi

## 云函数

本地共 21 个函数目录，另有 shared；与任务提及的 17 个不一致，是否全部部署需另行核验。

- `addressApi`：收货地址。静态识别 action：create, get, list, remove, setDefault, update。
- `adminAgentApi`：代理与业绩管理。静态识别 action：getAgentDetail, getLevelHistory, getPerformanceDetail, listAgents, repairPerformanceForOrder。
- `adminAuthApi`：后台管理员身份。静态识别 action：请查看入口实现。
- `adminHomeConfigApi`：首页配置管理。静态识别 action：getHomeConfig, updateHomeConfig, uploadHomeHero。
- `adminOrderApi`：订单、付款审核及发货管理。静态识别 action：approveRefund, confirmPayment, confirmRefunded, getAdminStatus, getDashboardStats, getOrder, listOrders, rejectPaymentDeclaration, rejectRefund, shipOrder, uploadPaymentQr。
- `adminProductApi`：商品分类及库存管理。静态识别 action：createCategory, createProduct, deleteProduct, ensureOfficialPackages, getProduct, listCategories, listProducts, setCategoryEnabled, setProductEnabled, setProductRecommended, updateCategory, updateProduct, uploadProductImage。
- `adminRewardApi`：奖励、钱包及结算管理。静态识别 action：adjustWallet, approveReplacementRecord, approveWithdraw, assignRegionAgent, cancelQuarterSettlement, deactivateRegionAgent, exportRewardLedgers, exportWalletRecords, exportWithdrawRequests, generateQuarterSettlement, getBusinessAuditTrail, getQuarterSettlementDetail, getReplacementRecordDetail, getRewardLedgerDetail, getWalletDetail, getWithdrawRequestDetail, listQuarterSettlementPeriods, listQuarterSettlements, listRegionAgents, listReplacementRecords, listRewardLedgers, listWallets, listWithdrawRequests, markWithdrawPaid, previewQuarterSettlement, rejectReplacementRecord, rejectWithdraw, repairRewardsForOrder, retryIncompleteOrderRewards, settleRewardLedger, startWithdrawReview。
- `adminSettingsApi`：运营参数管理。静态识别 action：getSettings, updateOperationalSettings。
- `adminUserApi`：用户管理。静态识别 action：getUserDetail, listUsers, updateAdminRemark。
- `businessApi`：业务中心。静态识别 action：getMyDashboard, getMyTeamMemberDetail, listMyDirectMembers, listMyRewards, listMyTeamMembers, listMyTeamOrders。
- `homeConfigApi`：首页配置读取。静态识别 action：请查看入口实现。
- `initDatabase`：数据库初始化（写操作）。静态识别 action：请查看入口实现。
- `initTestEnvironment`：测试环境初始化（写操作）。静态识别 action：请查看入口实现。
- `login`：微信身份。静态识别 action：请查看入口实现。
- `orderApi`：订单、付款声明、退款申请及状态。静态识别 action：cancelOrder, confirmReceipt, createOrder, getMyAgentInfo, getMyOrderSummary, getOrderDetail, getPaymentInfo, listMyOrders, requestRefund, submitPaymentDeclaration。
- `productApi`：商品与分类读取。静态识别 action：getCategories, getProductDetail, getProducts, getStorefrontConfig, validateCart, validateCheckout。
- `quickstartFunctions`：云开发示例。静态识别 action：createCollection, deleteRecord, getMiniProgramCode, getOpenId, insertRecord, selectRecord, updateRecord。
- `referralApi`：邀请与推荐关系。静态识别 action：acceptInvite, getMyInviteQrCode, getMyReferralInfo, listMyDirectReferrals。
- `replacementApi`：替换申请。静态识别 action：getEligibleOriginalMembers, listMyReplacementRequests, lookupReplacementUser, submitReplacementRequest。
- `userApi`：用户资料和身份。静态识别 action：ensureUser, getProfile, updateProfile。
- `walletApi`：钱包与提现。静态识别 action：applyWithdraw, cancelWithdraw, getMyWallet。

## 数据集合与关联

以下为代码中直接使用字面量识别的集合；动态集合名及实际云端 schema、索引和权限未核验。

| 集合 | 引用的函数或共享模块 |
|---|---|
| `adminAuditLogs` | shared |
| `agentLevelRecords` | initTestEnvironment |
| `agentProfiles` | initTestEnvironment |
| `categories` | initDatabase, productApi |
| `directRewardSequences` | initTestEnvironment |
| `homeConfigs` | homeConfigApi |
| `orders` | adminProductApi, initTestEnvironment, productApi |
| `performanceRecords` | initTestEnvironment |
| `products` | adminHomeConfigApi, adminOrderApi, initDatabase, orderApi, productApi |
| `quarterlyPerformance` | initTestEnvironment |
| `referralRelations` | initTestEnvironment |
| `replacementRecords` | initTestEnvironment |
| `rewardLedgers` | initTestEnvironment |
| `sales` | quickstartFunctions |
| `systemSettings` | adminAgentApi, adminAuthApi, adminHomeConfigApi, adminOrderApi, adminProductApi, adminRewardApi, adminSettingsApi, adminUserApi, initDatabase, initTestEnvironment, productApi, shared, walletApi |
| `users` | initTestEnvironment, orderApi |
| `walletRecords` | initTestEnvironment |
| `wallets` | initTestEnvironment |
| `withdrawRequests` | initTestEnvironment |

用户与地址、订单通过用户身份关联；订单保存商品及收货地址快照；推荐候选和推荐关系连接邀请人与被邀请人；奖励及业绩由订单、推荐关系和规则驱动，钱包及流水记录资金变动，提现记录关联钱包。实际字段和约束以对应函数实现为准。金额使用整数分。

## 业务与安全边界

- 用户身份由微信上下文取得；PC 管理员使用 CloudBase Web Auth UID 白名单，小程序管理员使用 OpenID 白名单。各管理函数应逐项核验服务端授权。
- 订单包含待付款、付款审核、已支付、发货、收货等状态；付款声明需管理员审核，退款和库存、奖励回滚需按实际代码及测试逐项核实。不要根据旧 README 推断真实支付能力。
- 推荐、代理等级、业绩、奖励规则与季度结算集中在 `cloudfunctions/shared/`；提现和钱包流水涉及事务、幂等和并发，开发前需重点验证。

## PC 管理后台

路由见 `admin-web/src/router/index.js`：登录、仪表盘、商品和分类、订单、用户、代理、奖励中心、业务审核、钱包、提现、季度结算、区域代理、替换审核、首页配置、设置及测试工具。路由守卫不是服务端权限的替代。

## 运行与配置

- 微信开发者工具导入根目录 `project.config.json`。先核对 `miniprogram/config/build-target.js` 与 `environment-targets.js`：develop 使用测试环境；trial/release 及 production-review 指向生产。启动会初始化用户并可能处理邀请，故未运行。
- PC 后台在 `admin-web/` 使用 `npm run dev`；测试环境及 publishable key 配置参照 `.env.development.local.example`。`dev:prod` 指向生产，当前阶段禁止使用。构建命令为 `npm run build`。本次未安装依赖或构建。
- 根目录 `npm test` 的 pretest 会同步共享代码，可能修改文件；单项脚本见 `package.json`。部署与初始化脚本可能写云环境，当前阶段禁止执行。
- `cloudbaserc.json` 指向测试环境；环境 ID 不等同于凭据。不得将私钥、密码、令牌、生产密钥纳入版本控制。

## 已知问题、风险与后续开发顺序

1. 小程序体验/正式及审核构建指向生产；建议建立独立测试环境、独立测试 AppID/账号及支付沙箱，明确环境标识并对写操作增加服务端环境防护。未经验证前不要启动可能连接生产的客户端。
2. 根 README 中部分阶段性描述可能过时，不能代替代码及线上核验；本次未验证线上部署版本、真实集合结构、权限和索引。
3. 金额、订单、退款、库存、推荐奖励、提现及结算是高风险链路；先梳理状态机、事务、幂等与补偿，再在隔离环境逐项测试。
4. 先核对 shared 与各函数副本一致性、审查敏感信息及历史备份，再建立可重复的离线验证和测试环境配置；之后按业务优先级开展开发。
