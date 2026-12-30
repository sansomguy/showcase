#!/usr/bin/env node
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const sstBin = path.resolve(import.meta.dirname, "../node_modules/.bin/sst");
const repoRoot = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);

const VAULT_ONLY_CONFIG = `export default $config({
  app(input) {
    return {
      name: "showcase-qwik",
      home: "aws",
      removal: input.stage === "prod" ? "retain" : "remove",
      providers: {
        aws: {
          region: "ap-southeast-2",
          profile: "default",
        },
      },
    };
  },
  async run() {},
});
`;

function resolveDefaultStage() {
  const stageFile = path.join(repoRoot, ".sst", "stage");
  try {
    const value = fs.readFileSync(stageFile, "utf8").trim();
    if (value) return value;
  } catch {
    // Fall through to env or OS username
  }
  return process.env.SST_STAGE || os.userInfo().username;
}

function createVaultConfig() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sst-vault-"));
  const file = path.join(dir, "sst.config.ts");
  fs.writeFileSync(file, VAULT_ONLY_CONFIG, { mode: 0o600 });
  const stage = resolveDefaultStage();
  if (stage) {
    const sstDir = path.join(dir, ".sst");
    fs.mkdirSync(sstDir, { mode: 0o700 });
    fs.writeFileSync(path.join(sstDir, "stage"), stage, { mode: 0o600 });
  }
  return {
    file,
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function withVaultConfig(fn) {
  const vault = createVaultConfig();
  try {
    return fn(vault.file);
  } finally {
    vault.cleanup();
  }
}

function hasConfigFlag(argv) {
  return argv.some((arg) => arg === "--config" || arg.startsWith("--config="));
}

function extractStage(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--stage" && argv[i + 1]) {
      return argv[i + 1];
    }
    if (argv[i].startsWith("--stage=")) {
      return argv[i].slice("--stage=".length);
    }
  }
  return undefined;
}

function parseSecretList(output) {
  const secrets = new Map();
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1);
    if (/^[A-Za-z0-9_]+$/.test(key)) {
      secrets.set(key, value);
    }
  }
  return secrets;
}

function readSstSecrets(vaultConfigPath, extraArgs) {
  try {
    const output = execFileSync(
      sstBin,
      ["secret", "list", "--config", vaultConfigPath, ...extraArgs],
      {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    return parseSecretList(output);
  } catch (error) {
    const stderr =
      error && typeof error === "object" && "stderr" in error
        ? String(error.stderr ?? "").trim()
        : "";
    if (stderr && !stderr.includes("No secrets found")) {
      process.stderr.write(`${stderr}\n`);
    }
    return new Map();
  }
}

function spawnSst(spawnArgs, env, onExit) {
  const child = spawn(sstBin, spawnArgs, {
    stdio: "inherit",
    env,
  });

  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      if (!child.killed) {
        child.kill(signal);
      }
    });
  }

  child.on("error", (error) => {
    onExit?.();
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  });

  child.on("exit", (code, signal) => {
    onExit?.();
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exit(code ?? 1);
  });
}

// Run `sst secret ...` against the AWS-only vault config so reading/writing
// secrets never deadlocks on Cloudflare provider initialization.
if (args[0] === "secret") {
  if (hasConfigFlag(args)) {
    spawnSst(args, process.env);
  } else {
    const vault = createVaultConfig();
    spawnSst([...args, "--config", vault.file], process.env, vault.cleanup);
  }
} else {
  const childEnv = { ...process.env };

  if (
    !childEnv.CLOUDFLARE_API_TOKEN ||
    !childEnv.CLOUDFLARE_DEFAULT_ACCOUNT_ID
  ) {
    const stage = extractStage(args);
    const { apiToken, accountId } = withVaultConfig((vaultConfigPath) => {
      const stageSecrets = readSstSecrets(
        vaultConfigPath,
        stage ? ["--stage", stage] : [],
      );
      let tok =
        childEnv.CLOUDFLARE_API_TOKEN || stageSecrets.get("CloudflareApiToken");
      let acct =
        childEnv.CLOUDFLARE_DEFAULT_ACCOUNT_ID ||
        stageSecrets.get("CloudflareAccountId");

      if (!tok || !acct) {
        const fallbackSecrets = readSstSecrets(vaultConfigPath, [
          "--fallback",
          ...(stage ? ["--stage", stage] : []),
        ]);
        tok = tok || fallbackSecrets.get("CloudflareApiToken");
        acct = acct || fallbackSecrets.get("CloudflareAccountId");
      }

      return { apiToken: tok, accountId: acct };
    });

    const missing = [];
    if (!apiToken) missing.push("CloudflareApiToken");
    if (!accountId) missing.push("CloudflareAccountId");

    if (missing.length > 0) {
      process.stderr.write(
        [
          `Missing Cloudflare secret(s) in SST: ${missing.join(", ")}`,
          "Store them once in your encrypted SST vault:",
          "  pnpm sst:secret set CloudflareApiToken --fallback",
          "  pnpm sst:secret set CloudflareAccountId --fallback",
          "",
        ].join("\n"),
      );
      process.exit(1);
    }

    childEnv.CLOUDFLARE_API_TOKEN = apiToken;
    childEnv.CLOUDFLARE_DEFAULT_ACCOUNT_ID = accountId;
  }

  spawnSst(args, childEnv);
}
