/**
 * 本机管理入口（127.0.0.1:4174）—— 给强化面板（POWER UP）一个真能用的入口。
 *
 * 为什么需要它：应用是按 `/gods-eye/` 前缀构建的（所有 asset URL 都带这个前缀），
 * 而 `vite preview` 是按**产物根**出文件的。所以直接开
 * `http://127.0.0.1:4173/gods-eye/` 会因为找不到 `/gods-eye/assets/*` 而回退成
 * index.html —— 白屏。这个反向代理做和线上网关**完全一样**的前缀剥离，
 * 于是本机能像线上一样打开页面。
 *
 * 为什么它还能改 key：请求不带任何代理头（cf-connecting-ip / x-forwarded-for …），
 * 所以上游的 admitKeySetupRequest 闸门会放行；而从隧道过来的请求带了这些头，一律 403。
 *
 * ⛔ 只监听 127.0.0.1，绝不绑 0.0.0.0 —— 这个入口能改本机的 .env。
 */
import http from "node:http";

const PORT = 4174;
const UPSTREAM_PORT = 4173;
const PREFIX = "/gods-eye";

const server = http.createServer((req, res) => {
	let path = req.url || "/";
	// ⛔ 与线上网关**必须完全一致**的非对称映射：vite-plugin-cesium 把整套资源写到
	//    <base>/cesium 下（磁盘上真是 dist/gods-eye/cesium/...），那一支不能剥前缀，
	//    否则 Cesium 的 Workers/Assets 全部 404（页面停在 Initializing）。其它一切都要剥。
	if (path.startsWith(`${PREFIX}/cesium/`)) {
		// keep as-is
	} else if (path === PREFIX) {
		path = "/";
	} else if (path.startsWith(`${PREFIX}/`)) {
		path = path.slice(PREFIX.length);
	}

	const upstream = http.request(
		{
			host: "127.0.0.1",
			port: UPSTREAM_PORT,
			path,
			method: req.method,
			// Host 原样保留（127.0.0.1:4174 / localhost:4174，都在 vite allowedHosts 里）。
			// ⛔ 别改写成 localhost:4173：密钥面板的防伪检查要求 Origin 与 Host 完全一致，
			//    改写后浏览器发来的 Origin http://127.0.0.1:4174 永远对不上 → 保存一律
			//    "Cross-origin requests are refused"（2026-09-23 实测）。
			headers: { ...req.headers, host: req.headers.host || `127.0.0.1:${PORT}` },
		},
		(upstreamRes) => {
			res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
			upstreamRes.pipe(res);
		},
	);
	upstream.on("error", (error) => {
		res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
		res.end(`origin 4173 unreachable: ${error.message}\n`);
	});
	req.pipe(upstream);
});

server.listen(PORT, "127.0.0.1", () => {
	console.log(`[admin] http://127.0.0.1:${PORT}${PREFIX}/  (provider settings enabled, loopback only)`);
});
