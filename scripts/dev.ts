// Runs the API server (restarting on change) and the Vite dev server together.
const procs = [
  Bun.spawn(["bun", "--watch", "src/cli.ts", "serve"], { stdio: ["inherit", "inherit", "inherit"] }),
  Bun.spawn(["bunx", "--bun", "vite"], { stdio: ["inherit", "inherit", "inherit"] }),
];

const shutdown = () => {
  for (const p of procs) p.kill();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await Promise.race(procs.map((p) => p.exited));
shutdown();

export {};
