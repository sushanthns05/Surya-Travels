/**
 * "Update available", tried in a real browser: npm run build, then npm run test:update.
 * Serves the built website the way Firebase Hosting does (old program files disappear with each release), and makes
 * later versions out of the same build with new file names. The browser has no way out to the internet.
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readRelease, writeReleaseFiles } from "../../scripts/release-plugin.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
const tmp = mkdtempSync(path.join(tmpdir(), "surya-update-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ───────────── Versions ─────────────
if (!existsSync(path.join(root, "dist/version.json"))) throw new Error("Run npm run build first.");
const A = readRelease(root).version;
if (JSON.parse(readFileSync(path.join(root, "dist/version.json"), "utf8")).version !== A) throw new Error("dist is an older version. Run npm run build first.");
function makeVersion(version, { required = false, minVersion = null } = {}) {
  const dir = path.join(tmp, version);
  cpSync(path.join(root, "dist"), dir, { recursive: true });
  const tag = version.replaceAll(".", "_");
  const assets = readdirSync(path.join(dir, "assets"));
  const renamed = assets.map((f) => [f, f.replace(/(\.[^.]+)$/, `~${tag}$1`)]);
  const names = new RegExp(renamed.map(([f]) => f.replace(/[.\\*+?^${}()|[\]]/g, "\\$&")).sort((a, b) => b.length - a.length).join("|"), "g");
  const to = new Map(renamed);
  for (const f of [...assets.map((a) => `assets/${a}`), "index.html"]) {
    if (!/\.(m?js|css|html)$/.test(f)) continue;
    const p = path.join(dir, f);
    writeFileSync(p, readFileSync(p, "utf8").replace(names, (m) => to.get(m)).replaceAll(`"${A}"`, `"${version}"`).replaceAll(`\`${A}\``, `\`${version}\``));
  }
  for (const [f, g] of renamed) renameSync(path.join(dir, "assets", f), path.join(dir, "assets", g));
  const notes = { en: [`What is new in ${version}`], hi: [`${version} में नया`], kn: [`${version} ಹೊಸದು`] };
  writeReleaseFiles(root, dir, { version, required, minVersion, notes, apk: null });
  return dir;
}

// ───────────── Firebase Hosting, as far as it matters here ─────────────
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".mp3": "audio/mpeg" };
const site = { dir: path.join(root, "dist"), down: false, broken: false, downloads: 0, log: [] };
const server = createServer((req, res) => {
  if (site.down) return req.socket.destroy();
  const url = new URL(req.url, "http://x");
  const p = decodeURIComponent(url.pathname);
  site.log.push(`${path.basename(site.dir)} ${req.url}`);
  if (p === "/index.html") return res.writeHead(301, { Location: "/" }).end();
  if (url.searchParams.has("get")) site.downloads++;
  const file = path.join(site.dir, p);
  const found = p !== "/" && path.extname(p) && existsSync(file);
  if (!found && p.startsWith("/assets/")) return res.writeHead(404).end();
  if (site.broken && p.startsWith("/assets/") && url.searchParams.has("get") && /\.js$/.test(p) && site.downloads % 9 === 0) return res.writeHead(503).end();
  const f = found ? file : path.join(site.dir, "index.html");
  res.writeHead(200, { "Content-Type": TYPES[path.extname(f)] ?? "application/octet-stream", "Cache-Control": p.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache" });
  res.end(readFileSync(f));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://localhost:${server.address().port}`;

// ───────────── Browser ─────────────
const exe = [process.env.BROWSER_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => p && existsSync(p));
if (!exe) throw new Error("No Chrome or Edge found. Set BROWSER_PATH.");
let browser;
async function openBrowser() {
  const child = spawn(exe, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${path.join(tmp, "profile")}`, "--no-first-run", "--disable-gpu", "--disable-extensions", "--window-size=390,844", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const ws = await new Promise((ok, no) => {
    let text = "";
    child.stderr.on("data", (d) => { const m = /ws:\/\/\S+/.exec((text += d)); if (m) ok(new WebSocket(m[0])); });
    setTimeout(() => no(new Error("The browser did not start")), 20_000).unref();
  });
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let n = 0;
  const wait = new Map();
  ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id) { wait.get(m.id)?.(m); wait.delete(m.id); } });
  const send = (method, params = {}, sessionId) => new Promise((ok, no) => { wait.set(++n, (m) => (m.error ? no(new Error(`${method}: ${m.error.message}`)) : ok(m.result))); ws.send(JSON.stringify({ id: n, method, params, sessionId })); });
  browser = { child, send, close: async () => { const gone = new Promise((r) => child.once("exit", r)); await send("Browser.close").catch(() => undefined); await gone; } };
}
async function openTab(url) {
  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (m, p) => browser.send(m, p, sessionId);
  await send("Page.enable");
  const tab = {
    go: (u) => send("Page.navigate", { url: base + u }),
    reload: () => send("Page.reload"),
    close: () => browser.send("Target.closeTarget", { targetId }),
    /** In front, as the customer sees it: Chrome slows the timers of a tab left in the background. */
    front: () => browser.send("Target.activateTarget", { targetId }),
    run: async (expression) => {
      const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    },
    until: async (what, expression, ms = 25_000) => {
      const end = Date.now() + ms;
      for (;;) {
        const v = await tab.run(expression).catch(() => null); // The page may be changing right now.
        if (v) return v;
        if (Date.now() > end) throw new Error(`Waited for: ${what}\nPage: ${await tab.run("(async () => [location.pathname, document.querySelector('script[type=module][src]')?.src, 'refreshed ' + sessionStorage.getItem('surya-refreshed'), (await caches.keys()).join(), document.body.innerText.slice(0, 300)].join(' · '))()").catch(() => "?")}`);
        await sleep(100);
      }
    },
    /** The version of the page that is running, from its program file. */
    version: () => tab.until("the app to start", `document.querySelector('footer') && (/~([\\d_]+)\\.js$/.exec(document.querySelector('script[type=module][src]').src)?.[1].replaceAll('_', '.') ?? '${A}')`),
    banner: () => tab.run(`document.querySelector('section[aria-label="App update"]')?.innerText ?? null`),
    press: (text) => tab.until(`button "${text}"`, `(() => { const b = [...document.querySelectorAll('button')].filter((b) => !b.disabled && b.innerText.trim().startsWith(${JSON.stringify(text)})).at(-1); b?.click(); return !!b; })()`),
    /** Opens a page inside the app, without loading the website again. */
    inside: (to) => tab.run(`history.pushState({}, '', ${JSON.stringify(to)}); dispatchEvent(new PopStateEvent('popstate'))`),
  };
  if (url) await tab.go(url);
  return tab;
}
const installed = `(async () => { const r = await caches.match('/__installed', { cacheName: 'surya-installed' }); return r ? (await r.json()).version : null; })()`;
const BANNER = (text) => `document.querySelector('section[aria-label="App update"]')?.innerText.includes(${JSON.stringify(text)})`;

let failed = 0;
function check(what, ok, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `  ${detail}`}`);
  if (!ok) failed++;
}
const same = (what, got, want) => check(what, got === want, `expected ${want}, got ${got}`);

const started = Date.now();
try {
  const [B, C, D, E] = ["91.0.0", "92.0.0", "93.0.0", "94.0.0"];
  makeVersion(B);
  makeVersion(C);
  makeVersion(D, { required: true, minVersion: D });
  makeVersion(E, { minVersion: D });
  await openBrowser();

  // A first visit gets the website directly and saves all of it.
  let tab = await openTab("/");
  same("first visit opens the version on the website", await tab.version(), A);
  same("and saves it", await tab.until("version A to be saved", installed), A);
  same("every file of it is saved", await tab.run(`(async () => { const v = await (await fetch('/files.json')).json(); const c = await caches.open('surya-v-${A}'); const have = new Set((await c.keys()).map((r) => new URL(r.url).pathname)); return v.files.filter((f) => !have.has(f[0])).length; })()`), 0);
  same("no banner without an update", await tab.banner(), null);
  // Versions 1.1.0 and 1.1.1 download by themselves from /precache.json: it lists no files.
  same("a page of 1.1.0 or 1.1.1 is given no files to download", await tab.run(`fetch('/precache.json').then((r) => r.json()).then((v) => [v.version, v.files.length].join())`), `${A},0`);
  check("code that waits for the customer gets the whole list", (await tab.run(`fetch('/files.json').then((r) => r.json()).then((v) => v.files.length)`)) > 0);

  // Version B is published, and its download fails.
  site.dir = path.join(tmp, B);
  site.broken = true;
  await tab.reload();
  same("B is published: the customer still has A", await tab.version(), A);
  await tab.until("the offer to download B", BANNER("Download update"));
  await sleep(1000);
  same("nothing is downloaded until the customer asks", await tab.run(`caches.has('surya-v-${B}')`), false);
  await tab.press("Download update");
  await tab.until("the failed download", BANNER("could not be downloaded"));
  check("a failed download is explained", true);
  same("nothing is installed", await tab.run(installed), A);
  await tab.go("/about");
  same("a page never opened before still opens on A", await tab.version(), A);
  await tab.until("the About page", `/About/.test(document.querySelector('main h1')?.innerText ?? '')`);
  site.broken = false;
  site.downloads = 0;
  // A new page load forgets the failure: the customer is offered the download again, and it resumes.
  await tab.press("Download update");
  await tab.until("B to be ready", BANNER("Install update"));
  const total = JSON.parse(readFileSync(path.join(tmp, B, "files.json"), "utf8")).files.length;
  check("trying again goes on where it stopped", site.downloads < total, `${site.downloads} of ${total} files`);
  check("the banner shows the version and its notes", (await tab.banner()).includes(B) && (await tab.banner()).includes(`What is new in ${B}`));

  // Closing the browser is not a choice.
  await browser.close();
  await openBrowser();
  tab = await openTab("/");
  same("closed and opened again: still A", await tab.version(), A);
  await tab.until("the banner", BANNER("Install update"));
  await tab.reload();
  same("loaded again: still A", await tab.version(), A);

  // Later, and the menu.
  await tab.until("the banner", BANNER("Install update"));
  await tab.press("Later");
  await sleep(200);
  same("Later hides the banner", await tab.banner(), null);
  await tab.reload();
  await tab.version();
  await sleep(1500);
  same("and it stays hidden", await tab.banner(), null);

  // Another tab is choosing seats.
  await tab.run("localStorage.removeItem('surya-update-later'); true");
  const other = await openTab("/buses/none/seats");
  same("a second tab opens on A too", await other.version(), A);
  await other.run("window.__same = true");
  await sleep(1500);
  same("no banner while choosing seats", await other.banner(), null);

  // The customer installs it from the menu, in the tab in front.
  await tab.front();
  await tab.press(`Update available: ${B}`);
  await tab.until("the App version window", `document.querySelector('[role=dialog]')?.innerText.includes('You have version ${A}')`);
  await tab.press("Install update");
  const installing = Date.now();
  await tab.until("the installing screen", `document.querySelector('[role=alertdialog]')?.innerText.includes('Installing version ${B}')`);
  check("installing covers the page", true);
  await tab.until("B to load", `/~91_0_0\\.js$/.test(document.querySelector('script[type=module][src]')?.src)`, 260_000);
  const took = (Date.now() - installing) / 1000;
  check("a major update (1 → 91) installs in about 3 minutes, then the page restarts by itself", took >= 175 && took <= 230, `${took} s`);
  same("Install update: B loads", await tab.version(), B);
  same("the installed version is B", await tab.run(installed), B);

  // The other tab goes on undisturbed.
  same("the other tab was not loaded again", await other.run("window.__same === true"), true);
  await other.inside("/help");
  await other.until("a page of A that was never opened, after B is installed", `/help/i.test(document.querySelector('main h1')?.innerText ?? '')`);
  same("and still runs A", [await other.version(), await other.run("window.__same === true")].join(), `${A},true`);
  await other.until("the banner after leaving the seats", BANNER("Install update"));
  check("the banner appears after leaving the seats", true);
  await other.close();

  // No internet.
  site.down = true;
  await tab.go("/offers");
  same("without internet B opens from the device", await tab.version(), B);
  site.down = false;

  // The saved files are cleared while a page is open and a newer version is published.
  await tab.go("/");
  await tab.version();
  site.dir = path.join(tmp, C);
  await tab.run("(async () => { for (const k of await caches.keys()) await caches.delete(k); return true; })()");
  await tab.inside("/about");
  await tab.until("C after the storage was cleared", `/~92_0_0\\.js$/.test(document.querySelector('script[type=module][src]')?.src) && location.pathname === '/about' && !!document.querySelector('main h1')`);
  check("storage cleared: the page refreshes once and opens the latest version", true);
  same("which is saved again", await tab.until("C to be saved", installed), C);

  // A required update, then a normal one on top.
  site.dir = path.join(tmp, D);
  await tab.go("/");
  await tab.until("the required update", BANNER("New bookings are paused"));
  same("a required update is not installed by itself either", await tab.version(), C);
  same("and has no Later", await tab.run(`[...document.querySelectorAll('section[aria-label="App update"] button')].some((b) => b.innerText === 'Later')`), false);
  site.dir = path.join(tmp, E);
  await tab.go("/buses/none/seats");
  await tab.until("the stop before a new booking", `document.querySelector('main h1')?.innerText === 'Update needed to book'`);
  check("a new booking is stopped, also when a normal version follows", true);
  await tab.press("Download update");
  await tab.press("Install update");
  await tab.until("E to load", `/~94_0_0\\.js$/.test(document.querySelector('script[type=module][src]')?.src)`, 260_000);
  await tab.version();
  await sleep(500);
  same("after installing, booking is open again", await tab.run(`document.body.innerText.includes('Update needed to book')`), false);
} catch (e) {
  failed++;
  console.log(`FAIL ${e instanceof Error ? e.message : e}\nLast requests:\n${site.log.filter((l) => !l.includes("get=")).slice(-25).join("\n")}`);
} finally {
  await browser?.close();
  server.close();
  server.closeAllConnections();
  await sleep(500);
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
console.log(`${failed ? `${failed} failed` : "All passed"} in ${Math.round((Date.now() - started) / 1000)} s`);
process.exitCode = failed ? 1 : 0;
