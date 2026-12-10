/*
 * Supabase 凭证（§29 旧版入口，§42 起保留兼容）—— 遗留 #11
 *
 * 本项目已定案托管到腾讯云 CloudBase，主配置入口是 p1/cloudbase.config.js。
 * 这个文件保留给仍想用 Supabase 的场景：
 *   1) 在 Supabase 项目的 SQL Editor 里执行 docs/supabase.sql 建三张表；
 *   2) 把下面两项填成自己的 Project URL 与 anon public key；
 *   3) 刷新页面即可：文章 / 签到 / 留言自动跨设备同步。
 *
 * 两个都填时 cloud.js 优先用 CloudBase；两个都留空 = 纯本地版，
 * 全部功能照常可用，只是不跨设备。
 * anon key 是公开可读的客户端 key，权限由 RLS 策略约束，不是 service_role 密钥。
 * 不要把 service_role / 数据库密码写进这个文件，也不要提交到公开仓库。
 */
window.XIANXIA_SUPABASE = {
  url: '',       // 例：'https://xxxxxxxx.supabase.co'
  anonKey: '',   // 例：'eyJhbGciOi...'
};
