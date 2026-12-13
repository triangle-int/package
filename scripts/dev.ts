// Run from the workspace root with "bun run dev". Keep local credentials in memory.
import { spawn, spawnSync } from "bun";

const game = "http://localhost:5173";
// Studio requires the REST API even though the game connects to Postgres directly.
const exclude = "realtime,storage,functions,analytics,pooler";

function supabase(...args: string[]) {
  const result = spawnSync(["supabase", ...args], {
    env: {
      ...process.env,
      SUPABASE_EXPERIMENTAL_STACK_ENABLED: "1",
      SUPABASE_STACK: "package-dev",
      SUPABASE_AUTH_SITE_URL: game,
      SUPABASE_TELEMETRY_DISABLED: "1",
    },
    stdout: "pipe", // start and status can print secrets
    stderr: "inherit",
  });
  if (!result.success) process.exit(result.exitCode || 1);
  return result.stdout.toString();
}

if (process.argv.includes("--stop")) {
  supabase("stop");
  console.log("Local Supabase stopped. Data kept.");
  process.exit(0);
}

console.log("Starting local Supabase…");
supabase("start", "--runtime", "native", "--eager", "-x", exclude);
supabase("migration", "up");
const settings = supabase("status", "--env", "--output-format", "json");
const { API_URL, DB_URL, PUBLISHABLE_KEY, MAILPIT_URL, STUDIO_URL } = JSON.parse(settings);
if (!API_URL || !DB_URL || !PUBLISHABLE_KEY || !MAILPIT_URL) {
  throw new Error("Local Supabase did not return all required connection settings.");
}

if (STUDIO_URL) console.log(`Supabase Studio: ${STUDIO_URL}`);
else console.warn("Studio is disabled. Run bun run dev:stop before restarting bun run dev.");
console.log(`Sign-in codes arrive at ${MAILPIT_URL}`);
const apps = [
  spawn(["bun", "run", "dev"], {
    cwd: "apps/server",
    stdout: "inherit",
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: "3000",
      DATABASE_URL: DB_URL,
      SUPABASE_URL: API_URL,
      SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE_KEY,
      SUPABASE_JWKS_URL: `${API_URL}/auth/v1/.well-known/jwks.json`,
      JOBS: "on",
      // Don't register a real webhook or use hosted services from a developer's .env.
      TELEGRAM_BOT_TOKEN: "",
      TELEGRAM_CLIENT_ID: "",
      POSTHOG_KEY: "",
      ROUTER_URL: "",
    },
  }),
  spawn(["bun", "run", "dev", "--strictPort"], {
    cwd: "apps/web",
    stdout: "inherit",
    env: {
      ...process.env,
      API: "local",
      VITE_WS_URL: "",
      VITE_SUPABASE_URL: API_URL,
      VITE_SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE_KEY,
    },
  }),
  // Port 5174 belongs to the web app's Playwright tests.
  spawn(["bun", "run", "vite", "dev", "--port", "5175", "--strictPort"], {
    cwd: "apps/landing",
    stdout: "inherit",
    env: { ...process.env, VITE_PLAY_URL: game },
  }),
];

function stop() {
  for (const app of apps) app.kill();
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
const code = await Promise.race(apps.map((app) => app.exited));
stop();
process.exitCode = code;
