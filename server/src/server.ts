import { createApp } from "./app";
import { connectDatabase, disconnectDatabase } from "./config/db";
import { loadEnv } from "./config/env";

async function startServer(): Promise<void> {
  const env = loadEnv();
  const uri = env.NODE_ENV === "test" ? env.MONGODB_URI_TEST : env.MONGODB_URI;

  if (!uri) {
    console.error("Database connection URI is missing.");
    process.exit(1);
  }

  try {
    await connectDatabase(uri);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to connect to MongoDB.";
    console.error(message);
    process.exit(1);
  }

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    console.log(`Server listening on port ${env.PORT} (${env.NODE_ENV})`);
  });

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`Received ${signal}. Shutting down gracefully...`);
    server.close(async () => {
      await disconnectDatabase();
      process.exit(0);
    });
  };

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
}

startServer().catch(() => {
  console.error("Server failed to start.");
  process.exit(1);
});
