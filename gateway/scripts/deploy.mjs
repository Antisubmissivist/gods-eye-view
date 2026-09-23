/**
 * 部署 antist-ai-gods-eye —— 用 Workers REST API，不用 wrangler。
 *
 * 为什么不用 wrangler：本机这个 CLOUDFLARE_API_TOKEN 是账户级 token，缺 user 权限，
 * `wrangler deploy` 会在 GET /memberships 上 400 挂掉（code 9106）；OAuth 的 refresh
 * token 也已过期。而这个 token 对 Workers Scripts 和 Workers Routes 都有写权限
 * （2026-09-22 实测），所以直连 API 反而稳。
 *
 * 干两件事，都幂等：
 *   1. PUT 上传 ES module 脚本
 *   2. 按 wrangler.jsonc 里的 routes 同步 zone 路由
 *
 * 用法：node scripts/deploy.mjs
 * 前置：环境变量 CLOUDFLARE_API_TOKEN
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const ACCOUNT_ID = "c0f6957d84331bab36daca9b1294ff7e";
const ZONE_ID = "3da215826a4e9241886afd41e2bd9b87";
const SCRIPT_NAME = "antist-ai-gods-eye";
const API = "https://api.cloudflare.com/client/v4";

const token = process.env.CLOUDFLARE_API_TOKEN;
if (!token) throw new Error("CLOUDFLARE_API_TOKEN is required");
const authHeaders = { Authorization: `Bearer ${token}` };

const root = fileURLToPath(new URL("../", import.meta.url));

// wrangler.jsonc 是带注释的 JSONC，不保证能被 JSON.parse 吃下，所以元数据写在这里，
// 只有 routes 从文件里正则抽（真值来源仍是 wrangler.jsonc，避免两处抄两份）。
const SOURCE = "src/index.js";
/** ⛔ main_module 必须等于 multipart part 的名字（用 "src/index.js" 会报 No such module）。 */
const MAIN_MODULE = "index.js";
const COMPATIBILITY_DATE = "2026-09-01";

/** 从 wrangler.jsonc 抽 route pattern（唯一真值来源）。 */
const patterns = [...(await readFile(`${root}wrangler.jsonc`, "utf8")).matchAll(/"pattern":\s*"([^"]+)"/g)].map(
	(m) => m[1],
);

async function api(path, init = {}) {
	const res = await fetch(`${API}${path}`, { ...init, headers: { ...authHeaders, ...init.headers } });
	const body = await res.json().catch(() => ({}));
	if (!body.success) throw new Error(`${init.method || "GET"} ${path} failed: ${JSON.stringify(body.errors)}`);
	return body.result;
}

// 1. 上传脚本
const form = new FormData();
form.append(
	"metadata",
	new Blob(
		[
			JSON.stringify({
				main_module: MAIN_MODULE,
				compatibility_date: COMPATIBILITY_DATE,
				observability: { enabled: true },
				// ACCESS_CLIENT_ID / ACCESS_CLIENT_SECRET 是用 secrets API 单独设的，重新部署时必须保留。
				keep_bindings: ["secret_text"],
			}),
		],
		{ type: "application/json" },
	),
);
form.append(
	MAIN_MODULE,
	new Blob([await readFile(`${root}${SOURCE}`)], {
		type: "application/javascript+module",
	}),
	MAIN_MODULE,
);

const uploadRes = await fetch(`${API}/accounts/${ACCOUNT_ID}/workers/scripts/${SCRIPT_NAME}`, {
	method: "PUT",
	headers: authHeaders,
	body: form,
});
const upload = await uploadRes.json().catch(() => ({}));
if (!upload.success) throw new Error(`upload failed: ${JSON.stringify(upload.errors)}`);
console.log(`[deploy] script uploaded: ${SCRIPT_NAME}`);

// 2. 同步路由
const existing = await api(`/zones/${ZONE_ID}/workers/routes`);
const byPattern = new Map(existing.map((r) => [r.pattern, r]));

for (const pattern of patterns) {
	const found = byPattern.get(pattern);
	if (found) {
		if (found.script !== SCRIPT_NAME) {
			await api(`/zones/${ZONE_ID}/workers/routes/${found.id}`, {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ pattern, script: SCRIPT_NAME }),
			});
			console.log(`[deploy] route repointed: ${pattern}`);
		} else {
			console.log(`[deploy] route ok: ${pattern}`);
		}
		continue;
	}
	await api(`/zones/${ZONE_ID}/workers/routes`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ pattern, script: SCRIPT_NAME }),
	});
	console.log(`[deploy] route created: ${pattern}`);
}

console.log("[deploy] done");
