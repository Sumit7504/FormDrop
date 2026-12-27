import path from "node:path";
import dotenv from "dotenv";
import { getDatabaseIdentity } from "../../src/config/env";

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

export function assertSafeTestDatabase(): string {
  const testUri = process.env.MONGODB_URI_TEST?.trim();
  const primaryUri = process.env.MONGODB_URI?.trim();

  if (!testUri) {
    throw new Error(
      "Tests refused to run: MONGODB_URI_TEST is missing. Set it in server/.env or your environment before running tests."
    );
  }

  if (primaryUri) {
    const testDb = getDatabaseIdentity(testUri);
    const primaryDb = getDatabaseIdentity(primaryUri);
    if (testDb === primaryDb) {
      throw new Error(
        "Tests refused to run: MONGODB_URI_TEST must point to a different database than MONGODB_URI."
      );
    }
  }

  return testUri;
}
