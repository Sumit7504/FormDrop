import { createApp } from "./app";
import { connectDatabase, disconnectDatabase } from "./config/db";
import { loadEnv } from "./config/env";
import { Form } from "./models/Form";
import { Submission } from "./models/Submission";
import { User } from "./models/User";

async function startServer(): Promise<void> {
  const env = loadEnv();
  const uri = env.NODE_ENV === "test" ? env.MONGODB_URI_TEST : env.MONGODB_URI;

  if (!uri) {
    console.error("Database connection URI is missing.");
    process.exit(1);
  }

  try {
    await connectDatabase(uri);
    await User.init();
    await Form.init();
    await Submission.init();
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to connect to MongoDB.";
    console.error(message);
    process.exit(1);
  }

  const app = createApp({
    NODE_ENV: env.NODE_ENV,
    APP_URL: env.APP_URL,
    JWT_SECRET: env.JWT_SECRET,
  });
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
