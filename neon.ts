import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  // Postgres is built in. ChessPlease manages its own account authentication.
  auth: false,
});
