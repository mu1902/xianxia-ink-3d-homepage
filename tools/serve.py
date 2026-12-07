"""8124 静态服务（§33）。

原来的 `python -m http.server` 只发 Last-Modified、不发 Cache-Control，
Chrome 会对 HTML 主文档与 ES module 做启发式缓存，导致改完源码后
用户标签页里一直跑旧版 JS（反复看到已删除的「豁 然 开 朗」）。
这里覆写 end_headers，发真正的 no-store 响应头，普通刷新即可拿到最新代码。
端口仍是唯一 8124，只绑 127.0.0.1；ThreadingHTTPServer 也顺带解决
单线程 http.server 在并发截图时偶发 ERR_CONNECTION_REFUSED 的问题。
"""
import http.server
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class NoStoreHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()

    def log_message(self, fmt, *args):
        pass


if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8124
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', port), NoStoreHandler)
    print('serving %s on 127.0.0.1:%d (no-store)' % (ROOT, port), flush=True)
    srv.serve_forever()
