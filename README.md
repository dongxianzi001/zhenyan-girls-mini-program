# 臻颜少女微信小程序 · 源码恢复指南

## 从 GitHub 恢复

安装 Git、微信开发者工具和 Node.js。用获授私库读取权限的账号克隆仓库。正式基线发布后，在新的目录执行以下命令。若标签不存在，应先核对备份状态。

```powershell
git clone https://github.com/dongxianzi001/zhenyan-girls-mini-program.git
cd zhenyan-girls-mini-program
git fetch --tags
git show --no-patch prod-2026-12-04
git switch -c restore-20261204 prod-2026-12-04
git fsck --full
```

## 目录与构建

- `miniprogram/` 为日常开发用的原生小程序，包括页面、服务和包内资源。微信开发者工具选择含 `project.config.json` 的工程根目录。
- `cloudfunctions/` 为开发工程函数和共用代码。生产部分函数包含 legacy、formal 双入口，开发目录与线上运行包须分别核对。
- `admin-web/` 为 Vue 管理后台。使用符合该目录 Vite 包 engines 要求的 Node.js，在该目录执行 `npm ci`，本地开发用 `npm run dev`，构建用 `npm run build`。
- `scripts/`、`tests/`、`docs/business/` 分别存放工程脚本、回归测试及 REV2 业务基线。根目录 `package.json` 列出各项独立测试。
- 发布源文件保存在备份基线的 `production/wechat/` 与 `production/cloudfunctions/`。前者按正式上传文件保留构建配置，后者按生产函数包目录结构保留入口。恢复前应核对发布文件清单及指纹。

## 依赖、环境与发布

在需要安装依赖的各独立包目录，有 package-lock.json 时运行 `npm ci`。没有锁文件时先对照发布时的依赖版本和云端安装方式，再在隔离目录安装依赖。生产函数运行时以该函数原部署配置为准。

日常开发用独立工作副本执行 `npm run miniprogram:restore-development`，核对 TEST 环境后再编译调试。正式构建脚本为 `npm run miniprogram:prepare-release`。构建目标配置见 `miniprogram/config/`，正式构建的启动可能产生生产会员初始化写入。真机调试使用独立 TEST 工程。

经批准部署云函数时，先备份线上运行包和配置，核对环境、函数名、入口、Node.js 版本、超时、依赖安装方式、触发器和权限。对单个函数先在 TEST 验证，再依据对应生产包单独发布并核验指纹。订单、钱包及推荐系统的旧客户端仍需对应兼容入口。

Git 恢复的是源码。密钥、账户授权、实际业务数据、银行凭据和云存储对象需从各自受控备份恢复。生产数据库结构、索引与安全规则应与经核验的配置清单对照，重新克隆工程无需执行初始化、部署或迁移脚本。

---

## 历史开发说明

以下保留早期开发基线的说明，具体上线范围以对应发布记录为准。

# 臻选美妆小程序

微信原生小程序与 CloudBase 构建的美妆商城。当前完成商品、购物车、地址、订单与管理员测试操作台；微信支付、真实库存扣减和奖励体系尚未接入。

## 技术栈

- 微信原生小程序：JavaScript、WXML、WXSS
- 微信云开发 CloudBase
- Node.js 云函数

## 主要目录

```text
cloudfunctions/
  productApi/            商品读取和结算商品校验
  userApi/               用户初始化与资料
  addressApi/            收货地址
  orderApi/              用户订单、状态迁移与库存预检
  adminOrderApi/         管理员订单测试接口
  adminProductApi/       管理员商品、分类与库存接口
  adminUserApi/          管理员用户资料、订单与地址查看
  adminSettingsApi/      管理员运营参数接口
  referralApi/           用户邀请候选与推荐关系查询
miniprogram/
  config/                订单状态展示规则
  services/              业务服务层
  pages/                 用户与管理员页面
```

## 数据安全

核心集合为 `categories`、`products`、`systemSettings`、`users`、`addresses`、`orders`、`referralCandidates`、`referralRelations`。客户端不直接读写这些集合，用户身份和订单权限均由云函数从 `cloud.getWXContext()` 获取 OPENID 后校验。

管理员需在 `systemSettings` 配置：

```js
{ "key": "adminOpenids", "value": ["管理员真实OPENID"] }
```

PC 后台管理员使用独立 UID 白名单：

```js
{ "key": "adminUids", "value": ["CloudBase Web 管理员UID"] }
```

管理员测试付款开关也必须显式配置：

```js
{ "key": "allowDevPaymentSimulation", "value": true }
```

正式运行时不提供模拟付款 action。付款声明只进入 `PAYMENT_REVIEW`，必须由管理员审核后才能进入 `PAID`。

## 订单生命周期

```text
PENDING_PAYMENT -> PAID -> SHIPPED -> RECEIVED
PENDING_PAYMENT -> CLOSED
```

- 用户可取消自己的待付款订单，或确认自己的待收货订单。
- 管理员可模拟付款和填写物流发货，所有操作由服务端再次校验状态和权限。
- 管理员列表支持订单号、收货人、手机号的服务端搜索与分页；手机号仅返回脱敏值。
- 待付款订单在订单读取时检查过期并关闭，后续可替换为定时任务。

核心金额使用整数分。待付款订单不锁定、不扣减 `products.stock`。现有 `checkStock` 仅做预检；支付阶段必须使用服务端事务、原子更新或条件校验完成最终库存扣减。

## 部署

本阶段需要重新部署：

1. `cloudfunctions/adminOrderApi`
2. `cloudfunctions/orderApi` 保持第五阶段已部署版本
3. `cloudfunctions/adminProductApi`
4. `cloudfunctions/adminUserApi`
5. `cloudfunctions/adminSettingsApi`
6. `cloudfunctions/userApi`
7. `cloudfunctions/referralApi`

## 管理员商品与分类管理

所有管理接口都只从服务端调用上下文取得真实身份：小程序通过 OpenID 匹配
`adminOpenids`，PC 后台通过 CloudBase Web Auth UID 匹配 `adminUids`。客户端传入的
`openid`、`uid`、`role`、`admin` 等字段不会被使用。

商品和分类由云函数写入，客户端不应直接读写 `products`、`categories`
或 `systemSettings`。商品价格在数据库中始终保存为整数分，例如 299 元为
`priceFen: 29900`；库存必须为非负整数。日常停售使用 `enabled: false`，
删除仅用于测试或错误数据。订单中的商品与地址是下单快照，后续修改商品
价格、库存、分类或上下架状态不会改变历史订单。

管理员商品图片上传至 CloudBase 云存储，保存 Cloud File ID，路径格式为
`products/{timestamp}_{random}.ext`。当前页面限制 JPG、PNG、WEBP，单张不超过 5MB，商品详情图最多 9 张。

## PC 管理后台（8A）

`admin-web/` 是独立的 Vue 3 + Vite 管理后台，使用 Element Plus、Vue Router 与 `@cloudbase/js-sdk` V3。浏览器只调用管理云函数，不直接读写数据库。

```bash
cd admin-web
npm install
npm run dev
```

`npm run dev` 只连接测试环境。先复制 `.env.development.local.example` 为 `.env.development.local`，填写测试环境 ID 和测试环境 Publishable Key；缺少测试环境时页面会阻止连接，绝不回退生产。需要在本机查看生产后台时使用明确命令 `npm run dev:prod`，并在 `.env.production.local` 中配置生产 Publishable Key。后台顶部会分别显示“测试环境”或“生产环境”。API Key、SecretId、SecretKey、私钥、支付密钥和管理员密码不得提交到 Git。PC 管理员 UID 配置在 `systemSettings` 的 `adminUids` 中，微信管理员继续使用 `adminOpenids`。

## 用户管理与系统设置（8B）

PC 后台支持用户分页搜索、基础资料、订单状态数量、最近订单、收货地址和仅管理员可见的 `adminRemark`。用户列表不展示完整 OpenID/UID，详情页仅显示脱敏技术标识。

`systemSettings` 当前仅允许通过 `adminSettingsApi` 修改以下运营参数：

```js
{ "key": "lowStockThreshold", "value": 5 }
{ "key": "allowDevPaymentSimulation", "value": true }
```

`lowStockThreshold` 同时用于 Dashboard 与商品库存预警筛选。管理员名单在本阶段仅只读展示，不能从后台编辑。

## 推荐关系 V1（第九阶段）

用户首次初始化时，`userApi` 会由服务端按需生成唯一的 `inviteCode`。用户通过邀请码进入时，`referralApi` 仅保存有效期 30 天的候选关系到 `referralCandidates`；尚未正式绑定前，最后一次有效邀请优先。候选关系不是永久关系，也不会产生任何奖励。

正式绑定只发生在订单经服务端审核第一次从 `PAYMENT_REVIEW` 转为 `PAID` 的流程。该流程调用 `adminOrderApi/referral.js` 的 `bindReferralIfEligible`，以事务写入 `users.referrerUserId`、`users.referralBoundAt` 与 `referralRelations`，并删除候选记录；客户端支付声明不能直接绑定正式推荐关系。

已绑定关系不可由用户或管理员直接修改。本阶段不提供换上级、解绑、团队树、代理等级、奖励账本或任何佣金计算；未来若需要修改已绑定关系，必须通过 `referralChangeRequests` 的申请、审批与审计流程，禁止直接更新 `users.referrerUserId`。

建议在 CloudBase 控制台创建以下索引：

1. `users.inviteCode`：唯一索引
2. `referralRelations.userId`：唯一索引
3. `referralRelations.referrerUserId`：普通索引
4. `referralCandidates.userId`：唯一索引

### 推荐关系自动验收

项目根目录提供不连接 CloudBase 的内存数据库验收脚本，不会读取、写入或清理任何真实用户、订单或推荐关系数据：

```bash
npm test
# 或
npm run test:referral
```

脚本直接加载当前 `userApi`、`referralApi` 与正式绑定模块，覆盖邀请码生成、候选覆盖、首次付款绑定、自荐与环形关系阻断、候选过期、事务一致性、永久关系、重复调用幂等、管理员只读接口与普通用户越权参数忽略。它不模拟真实微信双账号的 OpenID 登录链路；云函数部署后仍建议做一次真实双账号冒烟测试。

## 待开发

- 微信支付下单、回调验签与支付幂等
- 原子库存扣减或库存占用
- 自动关单定时任务
- 退款、物流追踪与正式管理后台
- 真实微信支付回调与支付幂等
- 代理体系、团队业绩、奖励账本、提现

## 代理身份与团队业绩（第十阶段）

订单仅在首次从 `SHIPPED` 变为 `RECEIVED` 后，由 `orderApi` 服务端创建有效业绩记录。业绩口径当前统一使用订单 `payAmountFen`，只表示销售业绩，不代表佣金、收益、余额或可提现金额。`performanceRecords.orderId` 的唯一性和服务端事务保证重复确认收货不会重复累计。

代理身份与季度结算等级分离保存于 `agentProfiles`：身份等级为 `MEMBER`、`DISTRICT`、`CITY`、`PROVINCE`，晋级永久保留；结算等级按 Asia/Shanghai 季度业绩重新计算，且永远不高于身份等级。本阶段不计算任何佣金、奖励流水、钱包或提现金额。

当前只读资格规则保存在 `systemSettings.agentQualificationRules`（未配置时使用服务端默认值）：普通用户满足 9 个不同的 ACTIVE 有效直属成员或 10 万元累计下级团队业绩可晋级区代；区代累计下级团队业绩达到 100 万元可晋级市代；市代有 3 名 ACTIVE 直属市代及以上可晋级省代。有效直属成员须已完成至少一笔 `RECEIVED + agentUpgradeEligible=true` 的订单，同一成员的多笔订单只计一人。季度团队业绩门槛分别为区代 10 万元、市代 30 万元、省代 100 万元。PACKAGE、SINGLE、SPECIAL 是否参与晋级以订单冻结的 `agentUpgradeEligible` 配置为准，现金奖励路由保持独立。

本阶段新增集合：`performanceRecords`、`agentProfiles`、`agentLevelRecords`、`quarterlyPerformance`。建议在 CloudBase 控制台创建以下索引：

1. `performanceRecords.orderId`：唯一索引
2. `performanceRecords.buyerUserId`：普通索引
3. `performanceRecords.periodKey`：普通索引
4. `performanceRecords.ancestorUserIds`：数组查询索引（按控制台支持的数组索引类型创建）
5. `agentProfiles.userId`：唯一索引
6. `agentLevelRecords.userId`：普通索引
7. `quarterlyPerformance.userId + periodKey`：组合唯一索引
8. `users.referrerUserId`：普通索引

部署本阶段前请先按下文“云函数公共模块同步与部署”生成函数目录内的 `_shared`，再一并部署 `cloudfunctions/orderApi`、`cloudfunctions/adminSettingsApi` 与 `cloudfunctions/adminAgentApi`。历史 `RECEIVED` 测试订单不会在部署时自动回填；仅管理员维护接口 `repairPerformanceForOrder` 可按单幂等补建业绩。

自动化验收采用内存数据库，不会连接或污染 CloudBase：

```bash
npm test
# 或仅执行代理业绩测试
npm run test:agent
```

## 可扩展商城与套餐商品（第 10.5 阶段 V3）

消费者端统一使用 `products` 商品库。`productType=PACKAGE` 表示套餐，`productType=SINGLE` 表示普通单品；历史 `normal/special` 商品读取时按 `SINGLE` 兼容。首页重点展示启用且推荐的套餐，商城继续支持搜索、动态分类、综合/销量/价格排序，购物车只接收单品。

套餐每笔订单只允许一个商品且 `quantity=1`。服务端重新读取商品价格、套餐组成和配置，并在新订单保存 `businessType=PACKAGE_ORDER`、`packageItemsSnapshot`、`rewardConfigSnapshot` 等快照。历史订单仍按原 `items` 快照显示。销量由服务端按 `PAID/SHIPPED/RECEIVED` 订单聚合，`PENDING_PAYMENT/CLOSED` 不计入，不接受客户端销量。

PC 商品管理页的“补齐正式套餐”会要求管理员输入初始库存，再调用 `adminProductApi.ensureOfficialPackages` 幂等补齐 `PRINCIPAL` 与 `PARTNER`：已存在的 `packageCode` 原样跳过，仅创建缺失数据，不删除或覆盖旧商品。建议为 `products.packageCode` 创建稀疏唯一索引，避免并发初始化产生重复套餐。

商品分享路径为 `/pages/product-detail/index?id=商品ID&inviteCode=邀请码`。只传邀请码，不传 OpenID、UID 或用户 ID。接收者打开商品时仍由 `referralApi.acceptInvite` 保存候选关系，首次有效付款后才按第九阶段规则正式绑定；已绑定关系不会被新分享覆盖。

`rewardConfig` 和订单中的 `rewardConfigSnapshot` 仅为下一阶段规则留存。本阶段不会创建 `rewardRecords`，不会计算 20/30/50、季度奖励或区域奖励，也没有钱包和提现。

部署时需先同步公共模块，再重新部署 `productApi`、`adminProductApi`、`orderApi`。自动测试：

```bash
npm test
# 或仅执行本阶段 30 项商城测试
npm run test:storefront
```

## 云函数公共模块同步与部署

`cloudfunctions/shared/` 是本地公共源码的唯一维护位置，不是云函数，**不需要也不要在微信开发者工具中上传或部署 `shared`**。由于 `cloudfunctions/` 是项目的 `cloudfunctionRoot`，开发者工具仍可能把一级目录 `shared` 显示成可部署项；请忽略该项。

单个云函数部署时只会上传自己的目录，运行时不能 `require` 兄弟目录。修改 `cloudfunctions/shared/*.js` 后，先在项目根目录执行：

```bash
npm run sync:cloud-shared
```

该命令按实际依赖生成只读副本：

- `productApi/_shared/`：`product-model.js`
- `adminProductApi/_shared/`：`product-model.js`
- `orderApi/_shared/`：`product-model.js`、`performance.js`、`agent-level.js`
- `adminAgentApi/_shared/`：`performance.js`、`agent-level.js`
- `adminSettingsApi/_shared/`：`agent-level.js`

不要直接修改生成的 `_shared` 文件。`npm run check:cloud-shared` 会检查缺失、过期、多余副本以及跨函数目录的 `../shared` 引用；`npm test` 会在测试前自动同步并检查。

同步后，在微信开发者工具中分别右键真实云函数并选择“上传并部署：云端安装依赖”。本次结构调整需要重新部署：`productApi`、`adminProductApi`、`orderApi`、`adminAgentApi`、`adminSettingsApi`。不需要部署 `shared`。

## 消费者前台展示模式（第 10.6 阶段）

消费者端通过 `productApi.getStorefrontConfig` 只读获取前台展示配置。未配置时默认使用 `PACKAGE_ONLY`，首页和商城优先展示套餐；底部固定为首页、商城、购物车、我的。套餐只能直接购买，普通单品和组合销售商品可加入购物车；`MIXED` 模式会恢复单品分类和混合展示策略。商品模型、分类集合、购物车页面和 `BEAUTY_CART_V1` 均继续保留。

`systemSettings` 可按需增加以下独立记录；这些字段没有记录时均有服务端安全默认值：

```js
{ "key": "storefrontMode", "value": "PACKAGE_ONLY" }
{ "key": "heroImage", "value": "cloud://..." }
{ "key": "heroTitle", "value": "臻颜少女" }
{ "key": "heroSubtitle", "value": "精选品牌方案" }
{ "key": "heroButtonText", "value": "查看方案" }
{ "key": "heroButtonLink", "value": "/pages/category/index" }
{ "key": "noticeText", "value": "欢迎加入臻颜少女" }
```

`heroImage` 保存 Cloud File ID 或可访问的 HTTPS 图片地址。前台配置接口只返回上述白名单字段，不返回管理员名单、开发支付开关或其他内部设置。本阶段未增加 PC 配置表单；需要调整时可先在 CloudBase 控制台维护这些记录。修改该配置读取逻辑后仅需重新部署 `productApi`。

## 购物车与组合销售

购物车数据保存在小程序本地 `BEAUTY_CART_V1`，下单前、确认订单页和创建订单时均由 `productApi` / `orderApi` 从服务端重新读取商品、库存、价格和购买规则。订单来源为购物车时，只有创建订单成功后才移除本次已结算的本地条目，未勾选条目和失败订单不会被清除。

商品仍使用统一的 `products` 集合：`productType=PACKAGE` 为方案，`productType=SINGLE` 为单品；销售计量方式使用 `saleMode`：`normal` 为按件销售，`plan` 为方案直接购买，`package` 为组合销售。组合销售不使用浮点金额，内部字段为：

```js
{
  saleMode: "package",
  packageUnit: "组",
  packageQuantity: 10,      // 1 组包含 10 盒
  packagePriceFen: 45000,   // 每组 ¥450.00，同时与 priceFen 保持一致
  minPackageBuy: 1,
  maxPackageBuy: 100         // 0 表示不限
}
```

组合商品库存按 `packageUnit` 管理。例如“童颜肌底面膜”配置为 `10 盒/组`、`¥450/组`、库存 `100` 时，购买 `3` 代表 3 组、30 盒，订单和购物车均保存、展示并按 3 组计价与校验。PC 商品编辑页选择“单品 - 组合销售”后可维护这些字段；价格与库存卡的售价、库存分别代表每组价格、可售组数。

当前订单生命周期仍只在创建订单与支付前进行库存预检，不会在待付款创建时扣减库存，避免取消或超时关闭的订单占用库存。未来接入真实支付时，必须在首次支付成功的服务端事务中按上述销售单位扣减库存；组合商品扣减的是组数，不是盒数。

本轮修改后请先执行 `npm run sync:cloud-shared`，再部署 `productApi`、`adminProductApi` 和 `orderApi`。不需要部署 `shared`。
