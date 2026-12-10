# CQ TV v2.1 — Vercel 部署适配

基于提供的 tv-vercel.patch，新增 Node.js Functions，不改变 Vue UI、hls.js、M3U 解析、测速生成器、传统 Node 服务器或 Vite 代理。原有 /api/proxy?url= 路径不变。

## 导入前必须配置

- Framework Preset: Vite；Build Command: npm run build；Output Directory: dist。
- Node.js 22（测试版本 22.16.0），配置的 Functions 区域 hnd1（东京），最大执行时长 60 秒，实际应用请求截止时间 25 秒。
- PROXY_ALLOWED_ORIGINS：必填，逗号分隔的精确 HTTP(S) origin（协议、域名/IP、端口），不接受通配符、路径、查询参数或用户信息。未配置返回 503，非白名单地址返回 403。示例（仅占位，不是真实源）：https://media.example.com,http://cdn.example.com:8080
- 对 best.m3u 中的主源、#EXTBURL 备用源，以及 HLS 子列表、媒体分片、密钥、重定向所用 origin 均须人工审核后加入。源变更时需要同步更新配置。不要自动批准来源不明的域名，不要添加通用代理/重定向服务。
- 可选 M3U_PRIVATE_URL 和 PLAYLIST_ACCESS_TOKEN（随机生成、至少 32 字符，服务端保存），两者均配置后私有列表才可用；调用需 Authorization: Bearer <token>。若私有列表需要跨 origin 重定向，使用 PLAYLIST_ALLOWED_ORIGINS 显式配置。前端仍不调用此接口，不要把 token 放到 VITE_ 变量、URL 或浏览器代码中。授权用户收到原始列表内容，列表本身可能含有上游凭据。
- 仅允许使用有授权的直播内容及上游服务。HTTP 源到上游的链路不加密，优先使用 HTTPS。

## 安全边界

Vercel 公共代理采用精确 origin 白名单，禁止非 HTTP(S)、用户信息、非公网地址以及跨白名单跳转。每跳 DNS 全量检查并固定请求 IP，最多 4 次重定向。默认无跨域 CORS 放行，响应 no-store/nosniff/same-origin。支持 GET/HEAD/OPTIONS、单 Range、HLS URI 重写、二进制背压转发，列表 1 MiB（重写后 2 MiB）、分片 16 MiB 上限；压缩上游响应暂不支持，要求 identity。客户端断开取消上游，超时/错误不返回敏感 URL。

这些措施不能防止对已允许 origin 的所有流量滥用。对外开放前应在 Vercel Firewall 配置 API 限流、费用告警，并确认上游授权。公共代理不是登录鉴权。现有 server.mjs、Vite 开发代理未包含本次加固，不应将本次结论延伸到传统服务器。Vercel 运行时及套餐限制可能比应用上限更严格。

## 验证

本地无需 npm 依赖即可运行 Node.js 测试：
    node --test tests/vercel-proxy.test.js

合并或部署前还须实际 npm install / npm run build、验证东京区域配置和 Node Functions 路由、真实主备源 HLS/分片/密钥、Range、Safari、超时、WAF 和费用限制。Vercel Functions 的响应大小及流媒体使用限制参见：
https://vercel.com/docs/functions/limitations
https://vercel.com/docs/functions/streaming-functions

本次不部署、不导入 Vercel、不变更生产环境变量。12 源生成器未包含在提供的补丁中，保持原样。
