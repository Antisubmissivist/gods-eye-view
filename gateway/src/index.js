/**
 * antist-ai-gods-eye — 把本机的 God's Eye View 服务器缝到 antist.ai/gods-eye 上。
 *
 * 链路：
 *   浏览器 → https://antist.ai/gods-eye/...  （Worker route，比主站 custom domain 更具体，优先命中）
 *          → 本 Worker → https://gev.antist.ai （Cloudflare Tunnel，本机 cloudflared）
 *          → http://localhost:4173 （vite preview：静态产物 + /api 中间件）
 *
 * 为什么需要这一层：
 *   1. DNS 不能按路径转发，只有 Worker route 能在同一个域名下切出一块路径。
 *   2. 本机 vite preview 只按「根路径」出文件，所以 /gods-eye/xxx 必须先剥掉前缀。
 *   3. 客户端的 API 调用是写死的根绝对路径 /api/...，所以那些路径要单独路由过来。
 *
 * ⛔ 别把 /api/* 整块接管：主站自己的 /api/v1、/api/turingtest、/api/ischinauser
 *    在那块命名空间里，整块接管等于把主站的对外 API 也拉进本 Worker 的爆炸半径。
 */

const ORIGIN = "https://gev.antist.ai";
const APP_PREFIX = "/gods-eye";

/**
 * 浏览器路径 → 本机 vite preview 的路径。
 *
 * ⛔ 这里有个非对称规则，别"顺手改成统一剥离"：
 *   vite-plugin-cesium 把 Cesium 的整套资源写到 `<base>/cesium` 下，也就是说磁盘上
 *   真的是 `dist/gods-eye/cesium/...`（2026-09-22 实测）。而 vite preview 是按**产物根**
 *   出文件的，所以：
 *     · 其它一切（index.html、assets/、models/、events/、*.svg 都在产物根）→ 必须剥前缀
 *     · `/gods-eye/cesium/...`（产物里真带这层目录）→ 不能剥
 *   剥错的后果不是报错，而是 preview 的 SPA 兜底把 index.html 当文件返回（200 + text/html），
 *   于是 Cesium 的 Workers/Assets 全部静默失效。
 */
function originPath(pathname) {
	if (pathname.startsWith(`${APP_PREFIX}/cesium/`)) return pathname;
	if (pathname === APP_PREFIX) return "/";
	if (pathname.startsWith(`${APP_PREFIX}/`)) return pathname.slice(APP_PREFIX.length);
	return pathname; // /api/* 原样透传
}

/** 看起来是文件（带静态扩展名）的请求。 */
const ASSET_EXT = /\.(?:js|mjs|css|json|jsonl|geojson|glb|gltf|wasm|png|jpe?g|webp|avif|gif|svg|ico|ttf|woff2?|xml|txt|map|pbf)$/i;

/**
 * ⛔ 源站（gev.antist.ai）那道 Access 锁认了服务令牌后，会在响应里下发**它自己的**
 *    CF_Authorization cookie。原样转回浏览器 = 覆盖掉 antist.ai 正门那张真 cookie，
 *    之后页面的 JS/CSS 请求全被正门打回登录页 → 只剩无样式的 HTML 骨架（2026-09-23 实测事故）。
 *    所以所有响应都要把 Access 的 cookie 摘掉，其余 Set-Cookie 原样保留。
 */
function stripAccessCookies(source) {
	const headers = new Headers(source);
	const cookies = source.getSetCookie ? source.getSetCookie() : [];
	headers.delete("set-cookie");
	for (const cookie of cookies) {
		if (!/^CF_(Authorization|AppSession|Binding)=/i.test(cookie)) headers.append("set-cookie", cookie);
	}
	return headers;
}

const SEO_HEAD = [
	'<link rel="canonical" href="https://antist.ai/gods-eye/">',
	'<meta name="description" content="God\'s Eye View — 开源的空间情报驾驶舱：摄影测量级 3D 地球，实时公开的航班、军机、卫星、地震、摄像头与电台数据。数据源全部公开可查，代码 MIT 开源。">',
	'<meta property="og:type" content="website">',
	'<meta property="og:url" content="https://antist.ai/gods-eye/">',
	'<meta property="og:title" content="God\'s Eye View — 开源卫星驾驶舱">',
	'<meta property="og:description" content="实时公开的航班、军机、卫星、地震、摄像头与电台，绘在同一颗 3D 地球上。">',
	'<meta name="twitter:card" content="summary_large_image">',
].join("");

export default {
	async fetch(request, env) {
		const url = new URL(request.url);
		const target = new URL(originPath(url.pathname) + url.search, ORIGIN);

		// gev.antist.ai 被 Access 锁住，只认这张服务令牌——隧道后门从此只有网关能进。
		// 浏览器这一侧由 antist.ai/gods-eye + /api/* 上的 Access 应用把关（只放行 Antist）。
		const headers = new Headers(request.headers);
		headers.set("CF-Access-Client-Id", env.ACCESS_CLIENT_ID || "");
		headers.set("CF-Access-Client-Secret", env.ACCESS_CLIENT_SECRET || "");
		// 浏览器登录 antist.ai 后带着的 Access 凭证属于另一个应用，别让它混进隧道那一层
		// （两张凭证同时出现时，隧道那道锁可能只看 cookie 不看服务令牌）。
		headers.delete("cf-access-jwt-assertion");
		const cookie = (headers.get("cookie") || "")
			.split(/;\s*/)
			.filter((part) => part && !part.startsWith("CF_Authorization="))
			.join("; ");
		if (cookie) headers.set("cookie", cookie);
		else headers.delete("cookie");
		const init = {
			method: request.method,
			headers,
			redirect: "manual",
		};
		if (request.method !== "GET" && request.method !== "HEAD") {
			init.body = await request.arrayBuffer();
		}

		let upstream;
		try {
			upstream = await fetch(target, init);
		} catch (error) {
			return new Response(
				`God's Eye View 源站不可达（本机隧道或本地服务器没在跑）。\n${String(error)}`,
				{ status: 502, headers: { "content-type": "text/plain; charset=utf-8" } },
			);
		}

		const contentType = upstream.headers.get("content-type") || "";

		// ⛔ 静默失败守卫：本机 preview 的 SPA 兜底会把「文件不存在」也答成 200 + index.html。
		//    那正是这类项目最危险的一类故障（看着没事、其实整块功能是空的），所以这里把
		//    「静态文件请求却拿到 HTML」翻译成明确的 404。
		if (url.pathname.startsWith(`${APP_PREFIX}/`) && ASSET_EXT.test(url.pathname) && contentType.includes("text/html")) {
			return new Response(
				`Missing asset on the local origin: ${url.pathname}\n` +
					`（本机 dist 里没有这个文件，或网关的前缀映射与产物布局不一致）\n`,
				{ status: 404, headers: { "content-type": "text/plain; charset=utf-8" } },
			);
		}

		if (contentType.includes("text/html")) {
			const html = await upstream.text();
			const patched = html.includes("</head>")
				? html.replace("</head>", `${SEO_HEAD}</head>`)
				: html;
			const headers = stripAccessCookies(upstream.headers);
			headers.delete("content-length");
			headers.delete("x-frame-options");
			headers.delete("content-security-policy");
			return new Response(patched, { status: upstream.status, headers });
		}

		return new Response(upstream.body, {
			status: upstream.status,
			statusText: upstream.statusText,
			headers: stripAccessCookies(upstream.headers),
		});
	},
};
