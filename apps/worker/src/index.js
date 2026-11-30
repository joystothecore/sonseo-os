import { createWorkerApp } from "./app.js";

const app = createWorkerApp();

export default {
  fetch(request, env, ctx) {
    return app.fetch(request, env, ctx);
  }
};
