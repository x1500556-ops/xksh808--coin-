// gitreverse — reverse-engineer a repository into a machine-readable spec.
// Input: a GitHub tree listing (+ a handful of downloaded files). Output: a
// "brain" an agent can reason over: stack, architecture, entrypoints, API
// surface, commands, risks, and a talkability score.

export const LANG_BY_EXT = {
  js: "JavaScript", mjs: "JavaScript", cjs: "JavaScript", jsx: "JavaScript",
  ts: "TypeScript", tsx: "TypeScript", mts: "TypeScript",
  py: "Python", rb: "Ruby", go: "Go", rs: "Rust", java: "Java", kt: "Kotlin",
  scala: "Scala", cs: "C#", cpp: "C++", cc: "C++", cxx: "C++", c: "C",
  h: "C/C++ header", hpp: "C/C++ header", php: "PHP", swift: "Swift",
  m: "Objective-C", dart: "Dart", ex: "Elixir", exs: "Elixir", erl: "Erlang",
  hs: "Haskell", lua: "Lua", pl: "Perl", r: "R", jl: "Julia", sol: "Solidity",
  vue: "Vue", svelte: "Svelte", astro: "Astro", html: "HTML", css: "CSS",
  scss: "SCSS", sass: "SCSS", less: "LESS", sql: "SQL", sh: "Shell",
  bash: "Shell", zsh: "Shell", ps1: "PowerShell", yml: "YAML", yaml: "YAML",
  toml: "TOML", json: "JSON", md: "Markdown", mdx: "MDX", tf: "Terraform",
  hcl: "HCL", proto: "Protobuf", graphql: "GraphQL", gql: "GraphQL",
};

const CODE_EXT = new Set([
  "js","mjs","cjs","jsx","ts","tsx","py","rb","go","rs","java","kt","cs","cpp","c","php","swift","dart","ex","lua","sol","vue","svelte",
]);

const MANIFESTS = [
  "package.json","pyproject.toml","requirements.txt","setup.py","go.mod","Cargo.toml",
  "composer.json","Gemfile","pom.xml","build.gradle","build.gradle.kts","mix.exs",
  "pubspec.yaml","tsconfig.json","vite.config.js","vite.config.ts","next.config.js",
  "next.config.mjs","nuxt.config.ts","angular.json","rollup.config.js","webpack.config.js",
  "Makefile","Dockerfile","docker-compose.yml","docker-compose.yaml",".env.example",
  ".env.sample","Procfile","vercel.json","netlify.toml","fly.toml","render.yaml",
  "openapi.json","openapi.yaml","swagger.json","swagger.yaml","serverless.yml",
  "hardhat.config.js","truffle-config.js","foundry.toml","turbo.json","pnpm-workspace.yaml",
];

const ENTRY_PATTERNS = [
  /^src\/(index|main|app|server|cli|boot)\.(js|mjs|cjs|ts|tsx|jsx|py|go|rs|rb)$/i,
  /^(index|main|app|server|cli|bot|run)\.(js|mjs|cjs|ts|tsx|jsx|py|go|rs|rb)$/i,
  /^(cmd\/[^/]+\/main\.go)$/i,
  /^bin\/[^/]+$/i,
  /^src\/main\.(java|kt)$/i,
  /^manage\.py$/i,
  /^wsgi\.py$/i,
  /^asgi\.py$/i,
];

const ROUTE_DIR = /(^|\/)(routes?|api|apis|controllers?|handlers?|endpoints?|resources?|services?|views?|pages\/api|app\/.*\/route\.(ts|js))(\/|$)/i;

const SKIP_DIR = /(^|\/)(node_modules|vendor|dist|build|out|\.git|\.next|\.nuxt|coverage|__pycache__|target|Pods|\.venv|venv|site-packages)(\/|$)/i;

export function isSkipped(p) {
  return SKIP_DIR.test(p);
}

export function languageOf(file) {
  const ext = file.split(".").pop().toLowerCase();
  return LANG_BY_EXT[ext] || null;
}

export function isCode(file) {
  return CODE_EXT.has(file.split(".").pop().toLowerCase());
}

function base(file) {
  return file.split("/").pop();
}

export function buildTreeSummary(treeEntries, meta) {
  const files = treeEntries.filter((e) => e.type === "blob" && !isSkipped(e.path));
  const langs = {};
  let codeFiles = 0;
  let codeBytes = 0;
  const extCount = {};
  for (const f of files) {
    const lang = languageOf(f.path);
    const size = f.size || 0;
    if (lang) langs[lang] = (langs[lang] || 0) + size;
    const ext = base(f.path).includes(".") ? base(f.path).split(".").pop().toLowerCase() : "(none)";
    extCount[ext] = (extCount[ext] || 0) + 1;
    if (isCode(f.path)) {
      codeFiles++;
      codeBytes += size;
    }
  }
  const topDirs = {};
  for (const f of files) {
    const seg = f.path.includes("/") ? f.path.split("/")[0] : "(root)";
    topDirs[seg] = (topDirs[seg] || 0) + 1;
  }
  const langTotal = Object.values(langs).reduce((n, v) => n + v, 0);
  const languages = Object.entries(langs)
    .sort((a, b) => b[1] - a[1])
    .map(([name, bytes]) => ({
      name,
      bytes,
      percent: langTotal ? Math.round((bytes / langTotal) * 1000) / 10 : 0,
    }));
  // JSON/YAML/Markdown dominate byte counts in most repos; they are not a runtime.
  const DATA_LANGS = new Set(["JSON", "YAML", "TOML", "Markdown", "MDX", "CSV", "Protobuf", "GraphQL"]);
  const NAME_IS_CODE = new Set([
    "JavaScript", "TypeScript", "Python", "Ruby", "Go", "Rust", "Java", "Kotlin", "Scala", "C#",
    "C++", "C", "C/C++ header", "PHP", "Swift", "Objective-C", "Dart", "Elixir", "Erlang", "Haskell",
    "Lua", "Perl", "R", "Julia", "Solidity", "Vue", "Svelte", "Astro", "HTML", "CSS", "SCSS", "LESS",
    "Shell", "PowerShell", "SQL", "Terraform", "HCL",
  ]);
  const codeLangs = languages.filter((l) => NAME_IS_CODE.has(l.name));

  const largest = files
    .slice()
    .sort((a, b) => (b.size || 0) - (a.size || 0))
    .slice(0, 8)
    .map((f) => ({ path: f.path, bytes: f.size || 0 }));

  return {
    fileCount: files.length,
    codeFiles,
    codeBytes,
    totalBytes: files.reduce((n, f) => n + (f.size || 0), 0),
    truncated: meta?.truncated || false,
    languages,
    primaryLanguage: codeLangs[0]?.name || languages[0]?.name || meta?.language || "Unknown",
    extensions: Object.entries(extCount).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([ext, count]) => ({ ext, count })),
    topDirs: Object.entries(topDirs).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([dir, count]) => ({ dir, count })),
    largest,
    paths: files.map((f) => f.path),
  };
}

export function pickFilesToRead(tree, { maxFiles = 14, maxBytes = 140_000 } = {}) {
  const all = tree.paths.slice();
  const chosen = [];
  const push = (p) => {
    if (p && all.includes(p) && !chosen.includes(p)) chosen.push(p);
  };

  // 1. readme
  push(all.find((p) => /^readme\.md$/i.test(p)) || all.find((p) => /^readme\.(md|mdx|txt|rst)$/i.test(p)));
  // 2. manifests at root, then one level deep
  for (const m of MANIFESTS) {
    push(all.find((p) => p === m));
    if (chosen.length < 8) push(all.find((p) => p === `app/${m}` || p === `packages/app/${m}`));
  }
  // 3. CI workflows + openapi-ish
  push(all.find((p) => /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(p)));
  push(all.find((p) => /(openapi|swagger)\.(json|ya?ml)$/i.test(p)));
  // 4. entrypoints
  for (const re of ENTRY_PATTERNS) {
    const hit = all.find((p) => re.test(p));
    if (hit) push(hit);
  }
  // 5. route-ish source files — prefer files whose name promises endpoints
  const promise = /(controller|resource|routes?|router|handler|endpoints?|urls\.py|views\.py|api\.[jt]sx?$)/i;
  const named = all.filter((p) => isCode(p) && promise.test(p) && !/(\.test\.|\.spec\.|__tests__|\/test\/|\/tests\/)/.test(p));
  const dirOnly = all.filter((p) => ROUTE_DIR.test(p) && isCode(p));
  [...named, ...dirOnly].slice(0, 8).forEach(push);
  // 6. env/schema/config
  push(all.find((p) => /(^|\/)(schema|db|database|models)\.[a-z]+$/i.test(p) && isCode(p)));

  return chosen.slice(0, maxFiles).map((p) => ({ path: p, maxBytes }));
}

export function extractDeps(files) {
  const deps = new Map();
  const add = (name, version, kind, file) => {
    if (!name || name.length > 80) return;
    const key = `${name}@${kind}`;
    if (!deps.has(key)) deps.set(key, { name, version: version || "*", kind, file });
  };

  for (const { path: p, text } of files) {
    const name = base(p);
    if (!text) continue;
    if (name === "package.json") {
      try {
        const pkg = JSON.parse(text);
        for (const [k, v] of Object.entries(pkg.dependencies || {})) add(k, v, "runtime", p);
        for (const [k, v] of Object.entries(pkg.devDependencies || {})) add(k, v, "dev", p);
        for (const [k, v] of Object.entries(pkg.peerDependencies || {})) add(k, v, "peer", p);
      } catch { /* malformed */ }
    } else if (name === "requirements.txt") {
      for (const line of text.split("\n")) {
        const m = line.match(/^\s*([A-Za-z0-9_.\-\[\]]+)\s*([=<>!~]{1,2}\s*[\w.*]+)?/);
        if (m && !line.trim().startsWith("#")) add(m[1], m[2]?.trim(), "runtime", p);
      }
    } else if (name === "pyproject.toml") {
      const block = text.match(/dependencies\s*=\s*\[([\s\S]*?)\]/);
      if (block) {
        for (const m of block[1].matchAll(/["']([A-Za-z0-9_.\-]+)\s*([^"']*)["']/g)) add(m[1], m[2], "runtime", p);
      }
    } else if (name === "go.mod") {
      for (const m of text.matchAll(/^\s*(?:require\s+)?([a-z0-9.\-]+\/[A-Za-z0-9_./\-]+)\s+(v[\w.\-+]+)/gm)) {
        add(m[1], m[2], "runtime", p);
      }
    } else if (name === "Cargo.toml") {
      const section = text.split(/^\[/m);
      for (const s of section) {
        if (!/^(dependencies|dev-dependencies)\]/.test(s.trim())) continue;
        for (const m of s.matchAll(/^([A-Za-z0-9_\-]+)\s*=\s*["{]([^"\n,}]*)/gm)) add(m[1], m[2], "runtime", p);
      }
    } else if (name === "composer.json") {
      try {
        const j = JSON.parse(text);
        for (const [k, v] of Object.entries(j.require || {})) add(k, v, "runtime", p);
      } catch { /* ignore */ }
    } else if (name === "pom.xml") {
      for (const block of text.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
        const artifact = block[1].match(/<artifactId>([^<]+)<\/artifactId>/);
        const version = block[1].match(/<version>([^<]+)<\/version>/);
        const scope = block[1].match(/<scope>([^<]+)<\/scope>/);
        if (artifact) add(artifact[1], version?.[1], scope?.[1] === "test" ? "dev" : "runtime", p);
      }
    } else if (name === "build.gradle" || name === "build.gradle.kts") {
      for (const m of text.matchAll(/^\s*(\w*[Ii]mplementation|api|compileOnly|runtimeOnly|testImplementation)\s*[\(\s]?\s*["']([^:"']+):([^:"']+)(?::([^"']+))?["']/gm)) {
        add(`${m[2]}:${m[3]}`, m[4] || "*", /test/i.test(m[1]) ? "dev" : "runtime", p);
      }
    } else if (name === "setup.py") {
      const block = text.match(/install_requires\s*=\s*\[([\s\S]*?)\]/);
      if (block) {
        for (const m of block[1].matchAll(/["']([A-Za-z0-9_.\-]+)\s*([^"']*)["']/g)) add(m[1], m[2], "runtime", p);
      }
    } else if (name === "Gemfile") {
      for (const m of text.matchAll(/^\s*gem\s+["']([^"']+)["'](?:,\s*["']([^"']+)["'])?/gm)) add(m[1], m[2], "runtime", p);
    }
  }
  return [...deps.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function extractCommands(files) {
  const cmds = [];
  const seen = new Set();
  const add = (cmd, source) => {
    const clean = String(cmd).trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    cmds.push({ command: clean, source });
  };
  for (const { path: p, text } of files) {
    if (!text) continue;
    const name = base(p);
    if (name === "package.json") {
      try {
        const pkg = JSON.parse(text);
        for (const [k, v] of Object.entries(pkg.scripts || {})) add(`npm run ${k}`, p);
        if (pkg.main) add(`node ${pkg.main}`, p);
      } catch { /* ignore */ }
    }
    if (name === "Makefile") {
      for (const m of text.matchAll(/^([A-Za-z0-9_.\-]+):(?!=)/gm)) add(`make ${m[1]}`, p);
    }
    if (name === "Dockerfile") {
      const entry = text.match(/^ENTRYPOINT\s+(\[.*\]|.+)$/m);
      const cmd = text.match(/^CMD\s+(\[.*\]|.+)$/m);
      if (entry) add(`docker run <image> ${entry[1].replace(/["[\]]/g, "").trim()}`, p);
      else if (cmd) add(`docker run <image> ${cmd[1].replace(/["[\]]/g, "").trim()}`, p);
    }
    if (/^Procfile$/.test(name)) {
      for (const line of text.split("\n")) {
        const [proc, cmd] = line.split(":");
        if (proc && cmd) add(cmd.trim(), p);
      }
    }
  }
  return cmds.slice(0, 40);
}

export function extractEnvVars(files) {
  const vars = new Set();
  for (const { path: p, text } of files) {
    if (!text) continue;
    const name = base(p);
    if (/^\.env\.(example|sample)$/i.test(name)) {
      for (const m of text.matchAll(/^\s*([A-Z][A-Z0-9_]{2,})\s*=/gm)) vars.add(m[1]);
    }
    if (!isCode(p)) continue;
    for (const m of text.matchAll(/process\.env\.([A-Z][A-Z0-9_]{2,})/g)) vars.add(m[1]);
    for (const m of text.matchAll(/process\.env\[["']([A-Z][A-Z0-9_]{2,})["']\]/g)) vars.add(m[1]);
    for (const m of text.matchAll(/os\.environ(?:\.get)?[\[(]\s*["']([A-Z][A-Z0-9_]{2,})["']/g)) vars.add(m[1]);
    for (const m of text.matchAll(/import\.meta\.env\.([A-Z][A-Z0-9_]{2,})/g)) vars.add(m[1]);
    for (const m of text.matchAll(/ENV\[["']([A-Z][A-Z0-9_]{2,})["']\]/g)) vars.add(m[1]);
  }
  return [...vars].sort().slice(0, 60);
}

const ROUTE_RES = [
  { re: /\b(?:app|router|server|api)\.(get|post|put|patch|delete|all|use)\(\s*['"`]([^'"`\n]{1,120})['"`]/g, kind: "express", skipUseDefault: true },
  { re: /@(?:app|router|bp|blueprint)\.(get|post|put|patch|delete|route)\(\s*['"]([^'"\n]{1,120})['"]/g, kind: "python" },
  { re: /@(?:app|router)\.(?:route)\(\s*['"]([^'"\n]{1,120})['"]/g, kind: "flask" },
  { re: /\b(?:r|router|mux|e|g)\.(GET|POST|PUT|PATCH|DELETE)\(\s*"([^"\n]{1,120})"/g, kind: "go" },
  { re: /(?:path|re_path|url)\(\s*['"]([^'"\n]{1,120})['"]/g, kind: "django" },
  { re: /@(?:Get|Post|Put|Patch|Delete)Mapping\(\s*(?:value\s*=\s*)?["']([^"'\n]{1,120})["']/g, kind: "spring" },
  { re: /\.route\(\s*["']([^"'\n]{1,120})["']/g, kind: "php" },
];

export function extractApiSurface(files) {
  const routes = [];
  const seen = new Set();
  for (const { path: p, text } of files) {
    if (!text) continue;

    // Next.js / SvelteKit file-based routes
    let m;
    const nextRoute = p.match(/(?:^|\/)(?:app|pages)\/(?:api\/)?(.+?)\/route\.(?:ts|js|tsx)$/) ||
      p.match(/(?:^|\/)pages\/api\/(.+)\.(?:ts|js)$/);
    if (nextRoute) {
      const routePath = "/" + nextRoute[1].replace(/\[([^\]]+)\]/g, ":$1");
      const key = `FILE ${routePath}`;
      if (!seen.has(key)) {
        seen.add(key);
        routes.push({ method: "ANY", path: routePath, file: p, source: "file-route" });
      }
    }

    if (!isCode(p)) continue;
    for (const { re, kind, skipUseDefault } of ROUTE_RES) {
      re.lastIndex = 0;
      for (const match of text.matchAll(re)) {
        let method;
        let routePath;
        if (kind === "django" || kind === "php") {
          method = "ANY";
          routePath = match[1];
        } else if (kind === "flask") {
          method = "ANY";
          routePath = match[1];
        } else {
          method = match[1].toUpperCase();
          routePath = match[2];
        }
        if (skipUseDefault && method === "USE" && (routePath === "/" || routePath.startsWith("*"))) continue;
        if (!routePath || routePath.includes("${")) continue;
        const key = `${method} ${routePath}`;
        if (seen.has(key)) continue;
        seen.add(key);
        routes.push({ method, path: routePath, file: p, source: kind });
        if (routes.length > 300) return routes;
      }
    }
    // JAX-RS: @Path on the class/resource + verb annotations on methods
    if (/(^|\n)\s*@(?:javax|jakarta)\.ws\.rs\.Path|(^|\n)\s*@Path\(/.test(text)) {
      const classPath = text.match(/@Path\(\s*(?:value\s*=\s*)?"([^"]*)"/);
      const prefix = classPath ? classPath[1].replace(/\/+$/, "") : "";
      for (const verb of text.matchAll(/@(GET|POST|PUT|PATCH|DELETE)(?:\s|\n|;|$)/g)) {
        const after = text.slice(verb.index, verb.index + 320);
        const sub = after.match(/@Path\(\s*(?:value\s*=\s*)?"([^"]*)"/);
        const routePath = `${prefix}${sub ? (sub[1].startsWith("/") ? sub[1] : `/${sub[1]}`) : ""}` || "/";
        const key = `${verb[1]} ${routePath}`;
        if (!seen.has(key)) {
          seen.add(key);
          routes.push({ method: verb[1], path: routePath, file: p, source: "jax-rs" });
        }
      }
    }
    // Spring: @RequestMapping("/x") / @GetMapping(value = "/x")
    for (const req of text.matchAll(/@RequestMapping\(\s*(?:value\s*=\s*)?[{]?\s*"([^"]+)"(?:[^)]*?RequestMethod\.(GET|POST|PUT|PATCH|DELETE))?/g)) {
      const key = `${req[2] || "ANY"} ${req[1]}`;
      if (!seen.has(key)) {
        seen.add(key);
        routes.push({ method: req[2] || "ANY", path: req[1], file: p, source: "spring" });
      }
    }
    if ((m = text.match(/createServer\(\s*(?:app|handler|router)/))) {
      // http server detected; no route extraction needed
    }
  }
  return routes.slice(0, 200);
}

export function detectStack(tree, deps, files, meta) {
  const depNames = new Set(deps.map((d) => d.name.toLowerCase()));
  const has = (...names) => names.some((n) => depNames.has(n));
  const paths = tree.paths;
  const any = (re) => paths.some((p) => re.test(p));
  const stack = new Set();

  if (has("react", "react-dom") || any(/\.(jsx|tsx)$/)) stack.add("React");
  if (has("next")) stack.add("Next.js");
  if (has("vue")) stack.add("Vue");
  if (has("nuxt")) stack.add("Nuxt");
  if (has("svelte", "@sveltejs/kit")) stack.add("Svelte");
  if (has("astro")) stack.add("Astro");
  if (has("express", "fastify", "koa", "@hapi/hapi", "hono")) stack.add("Node API");
  if (has("fastapi")) stack.add("FastAPI");
  if (has("flask")) stack.add("Flask");
  if (has("django")) stack.add("Django");
  if (has("react-native", "expo")) stack.add("React Native");
  if (has("electron")) stack.add("Electron");
  if (has("web3", "ethers", "viem", "wagmi")) stack.add("Web3");
  if (has("hardhat", "truffle", "@openzeppelin/contracts")) stack.add("Solidity toolchain");
  if (has("tailwindcss")) stack.add("Tailwind");
  if (has("vite")) stack.add("Vite");
  if (has("jest", "vitest", "mocha", "pytest")) stack.add("Tests");
  if (any(/Dockerfile$/)) stack.add("Docker");
  if (any(/^\.github\/workflows\//)) stack.add("GitHub Actions");
  if (any(/^terraform\/|\.tf$/)) stack.add("Terraform");
  if (any(/\.sol$/)) stack.add("Solidity");
  if (any(/^manage\.py$/)) stack.add("Django");
  if (any(/^go\.mod$/)) stack.add("Go module");
  if (any(/^Cargo\.toml$/)) stack.add("Cargo");
  if (any(/^pom\.xml$/)) stack.add("Maven");
  if (any(/^build\.gradle/)) stack.add("Gradle");

  const runtime =
    tree.primaryLanguage ||
    meta?.language ||
    (any(/^package\.json$/) ? "JavaScript" : any(/^pyproject\.toml$|^requirements\.txt$/) ? "Python" : "Unknown");

  return { labels: [...stack], runtime };
}

export function assessRisks(tree, deps, files, meta) {
  const risks = [];
  const hasReadme = tree.paths.some((p) => /^readme\.(md|mdx|txt|rst)$/i.test(p));
  const hasTests = tree.paths.some((p) => /(^|\/)(__tests__|tests?|spec)\//.test(p) || /\.(test|spec)\.[a-z]+$/.test(p));
  const hasCi = tree.paths.some((p) => /^\.github\/workflows\//.test(p));
  const hasEnvExample = tree.paths.some((p) => /\.env\.(example|sample)$/.test(p));
  const hasLicense = tree.paths.some((p) => /^licen[cs]e(\.|$)/i.test(p));
  const outdated = deps.filter((d) => d.version && /^[~^]?0\./.test(d.version)).length;

  if (!hasReadme) risks.push({ level: "medium", issue: "No README — repo intent has to be inferred from code." });
  if (!hasTests) risks.push({ level: "medium", issue: "No test directory/files found — behaviour is unverified." });
  if (!hasCi && meta && !meta.archived) risks.push({ level: "low", issue: "No CI workflow — nothing gates regressions." });
  if (!hasEnvExample) risks.push({ level: "low", issue: "No .env.example — required secrets must be discovered by reading code." });
  if (!hasLicense) risks.push({ level: "low", issue: "No license file — reuse/mint rights are ambiguous." });
  if (tree.totalBytes > 40 * 1024 * 1024) risks.push({ level: "high", issue: `Large repo (${Math.round(tree.totalBytes / 1048576)} MB of tracked files) — indexing is sampled, not exhaustive.` });
  if (tree.truncated) risks.push({ level: "medium", issue: "GitHub tree was truncated — deep paths may be missing from the index." });
  if (meta?.archived) risks.push({ level: "high", issue: "Repo is archived — expect stale dependencies." });
  if (meta?.fork) risks.push({ level: "low", issue: "Fork — upstream license and provenance must be carried into any derivative build." });
  if (outdated > 20) risks.push({ level: "medium", issue: `${outdated} dependencies pinned below 1.0 — expect churn.` });
  if (!hasReadme && !files.some((f) => f.text)) risks.push({ level: "high", issue: "No readable files could be fetched — spec is tree-only." });
  return risks;
}

export function talkabilityScore(tree, files, deps, routes, risks) {
  let score = 20;
  if (tree.fileCount > 0) score += 15;
  if (files.some((f) => /^readme/i.test(f.path) && f.text)) score += 15;
  if (deps.length) score += 15;
  if (routes.length) score += 10;
  if (files.some((f) => f.text && f.text.length > 500)) score += 10;
  if (tree.fileCount > 200) score += 5;
  const high = risks.filter((r) => r.level === "high").length;
  const med = risks.filter((r) => r.level === "medium").length;
  score -= high * 12 + med * 4;
  return Math.max(5, Math.min(100, Math.round(score)));
}

export function summarize(spec) {
  const bits = [];
  bits.push(`${spec.fullName} is a ${spec.stack?.runtime || spec.tree.primaryLanguage} repo`);
  if (spec.stack?.labels?.length) bits.push(`using ${spec.stack.labels.slice(0, 4).join(", ")}`);
  bits.push(`${spec.tree.fileCount} files (${spec.tree.codeFiles} code)`);
  if (spec.apiSurface.length) bits.push(`${spec.apiSurface.length} detected endpoints`);
  if (spec.dependencies.length) bits.push(`${spec.dependencies.length} dependencies`);
  if (spec.commands.length) bits.push(`${spec.commands.length} runnable commands`);
  return bits.join(", ") + ".";
}
