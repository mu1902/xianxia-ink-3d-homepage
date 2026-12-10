/*
 * 腾讯云 CloudBase 凭证（唯一配置入口）—— §42
 *
 * 用法：
 *   1) 在 CloudBase 控制台开通环境（体验版 5 元/月），拿到 EnvId；
 *   2) 在环境的安全配置里创建 Publishable Key（对应 anon 角色）；
 *   3) 在 PG 控制台执行 docs/cloudbase.sql 建三张表并配好 RLS；
 *   4) 把下面 envId / accessKey 填上，刷新页面即可跨设备同步。
 *
 * 留空（当前状态）= 纯本地版：文章 / 签到 / 留言全部功能照常可用，只是不跨设备。
 *
 * 安全：
 *   · accessKey 是 Publishable Key，公开可读，权限由 RLS 约束，不是密钥；
 *   · 绝对不要把 API Key / service_role 密钥 / 数据库密码写进这里，
 *     也不要提交到公开仓库 —— 它们能绕过 RLS 删改全部数据；
 *   · 若 CloudBase 与旧的 XIANXIA_SUPABASE 同时配置，cloud.js 优先用 CloudBase。
 *
 * 说明：
 *   · Data API 域名默认由 envId 推导，不需要 region 参与；region 仅作记录，
 *     供后续接入 @cloudbase/js-sdk 时使用。若控制台给出的网关域名与默认
 *     推导不一致，直接把完整基址填进 dataApiBase 即可，无需改代码。
 */
window.XIANXIA_CLOUDBASE = {
  envId: '',         // 例：'xianxia-home-8gxxxxxxxx'
  accessKey: '',     // Publishable Key，例：'eyJhbGciOi...'
  region: 'ap-shanghai',
  // 默认：https://{envId}.api.tcloudbasegateway.com/v1/rdb/rest
  // 填完整基址（不带末尾 /）可覆盖推导结果
  dataApiBase: '',
};
