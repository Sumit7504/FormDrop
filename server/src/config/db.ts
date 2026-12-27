import mongoose from "mongoose";

export async function connectDatabase(uri: string): Promise<void> {
  try {
    await mongoose.connect(uri);
  } catch (err) {
    const errorType = err instanceof Error ? err.name : "UnknownError";
    throw new Error(
      `Failed to connect to MongoDB (${errorType}). Check your connection string, database user permissions, and Atlas network access.`
    );
  }
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

export function isDatabaseConnected(): boolean {
  return mongoose.connection.readyState === 1;
}
