# PC 管理后台

Vue 3、Vite、Element Plus、Vue Router 与 CloudBase Web SDK V3 构建的美妆商城管理后台。

本地开发使用 TEST 环境 `zhenyan-test-d2grtc0azb3718b06`。完整工程可以在 Windows 上双击根目录的 `启动臻颜少女管理后台_TEST.bat`。使用交付包时，解开 `candidate/admin-web/zhenyan-v3-admin-web-source.zip`，在包含 `package.json` 的目录执行下方命令。

供演示的 TEST 后台：[打开测试后台](https://zhenyan-test-d2grtc0azb3718b06-1470449708.tcloudbaseapp.com/v3-test-admin-20261116/)。该地址需要 TEST 管理员登录，不能用于正式运营。

在该目录新建 `.env.development.local`，设置 `VITE_APP_ENV=test`、`VITE_CLOUDBASE_ENV_ID=zhenyan-test-d2grtc0azb3718b06` 和 `VITE_CLOUDBASE_PUBLISHABLE_KEY`。最后一项填写指定 TEST 环境的 Publishable Key。避免把 API Key、SecretId、SecretKey、私钥、支付密钥或管理员密码写入前端或提交到 Git。

```bash
npm ci
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

打开 `http://127.0.0.1:5173/`，使用 TEST 管理员账号登录。保持启动窗口运行；关闭窗口后服务停止。

需要生成 TEST 静态文件时运行 `npm run build -- --mode development --outDir dist-test`。正式发布使用独立的生产配置和发布开关，并以发布预检、回滚备份和正式授权为准。

## 当前后台能力

- Dashboard 运营概况、待处理事项、最近订单和快捷操作
- 商品搜索、分类/上架筛选、库存预警、分页与安全操作菜单
- 商品新增/编辑、价格与库存校验、图片上传及 Cloud File ID 临时 URL 展示
- 分类新增、编辑、启停与排序
- 订单状态中文展示、订单搜索、待发货列表快捷发货和开发模拟支付

后台所有数据操作继续通过管理云函数完成，浏览器不直接写 CloudBase 数据库。
