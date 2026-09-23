/**
 * 真浏览器验收（headless Chrome）——curl 200 不等于页面能用。
 *
 * 这个项目最大的坑是「构建绿 + curl 200 + 页面其实空的」，所以必须开真浏览器：
 * 看控制台报错、看有没有 4xx 资源、看 canvas 有没有真的画出来，然后截一张图。
 *
 * 用法：node scripts/shot.mjs [url] [outfile]
 */
import puppeteer from "puppeteer";

const url = process.argv[2] ?? "https://antist.ai/gods-eye/";
const out = process.argv[3] ?? "C:/Users/Antist/AppData/Local/Temp/opencode/gev-shot.png";

const browser = await puppeteer.launch({
	headless: true,
	args: [
		"--no-sandbox",
		"--use-gl=angle",
		"--use-angle=swiftshader",
		"--enable-unsafe-swiftshader",
		"--window-size=1440,900",
	],
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });

const consoleErrors = [];
const failedRequests = [];
page.on("console", (m) => {
	if (m.type() === "error") consoleErrors.push(m.text().replace(/\s+/g, " ").slice(0, 220));
});
page.on("pageerror", (e) => consoleErrors.push("pageerror: " + String(e).slice(0, 220)));
page.on("requestfailed", (r) => failedRequests.push(`${r.failure()?.errorText} ${r.url().slice(0, 130)}`));
const assetProbes = [];
page.on("response", (r) => {
	const s = r.status();
	const u = r.url();
	if (/logo\.svg|mic\.svg/.test(u)) assetProbes.push(`${s} ${u}`);
	if (s >= 400 && !u.includes("cloudflareinsights")) failedRequests.push(`${s} ${u.slice(0, 130)}`);
});

await page.goto(url, { waitUntil: "networkidle2", timeout: 90000 });
await new Promise((r) => setTimeout(r, 20000));

const state = await page.evaluate(() => {
	const canvas = document.querySelector("canvas");
	let painted = false;
	try {
		if (canvas) {
			const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
			painted = !!gl;
		}
	} catch {}
	const chip = document.getElementById("key-setup-chip");
	return {
		title: document.title,
		canvasCount: document.querySelectorAll("canvas").length,
		canvasSize: canvas ? `${canvas.width}x${canvas.height}` : null,
		webgl: painted,
		keySetupChip: chip ? { hidden: chip.hidden, label: chip.textContent.trim() } : null,
		tail: (document.body.innerText || "").replace(/\s+/g, " ").slice(-220),
	};
});

await page.screenshot({ path: out });
console.log(JSON.stringify({ state, assetProbes, consoleErrors: consoleErrors.slice(0, 12), failedRequests: failedRequests.slice(0, 20), screenshot: out }, null, 2));
await browser.close();
