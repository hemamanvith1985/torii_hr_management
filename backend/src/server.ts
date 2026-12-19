import { BACKEND_HOST, BACKEND_PORT } from "./config/env.js";
import { createApp } from "./app.js";

const app = createApp();
app.listen(BACKEND_PORT, BACKEND_HOST, () => {
  console.log(`TORII HR Backend API listening at http://${BACKEND_HOST}:${BACKEND_PORT}`);
});
