import cors from "cors";
import express from "express";
import { env } from "./lib/env";
import { errorHandler, routeNotFound } from "./lib/errors";
import { requestLogger } from "./lib/logger";
import { merchantContext } from "./lib/merchant";
import { auditRouter } from "./routes/audit";
import { customersRouter } from "./routes/customers";
import { devRouter } from "./routes/dev";
import { healthRouter } from "./routes/health";
import { homeRouter } from "./routes/home";
import { khataRouter } from "./routes/khata";
import { llmRouter } from "./routes/llm";
import { proposalsRouter } from "./routes/proposals";
import { stockRouter } from "./routes/stock";
import { transactionsRouter } from "./routes/transactions";
import { voiceRouter } from "./routes/voice";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(cors()); // Expo app on a phone (same Wi-Fi) calls us from another origin
  app.use(express.json({ limit: "1mb" }));
  app.use(requestLogger);

  // No merchant needed
  app.use(healthRouter);
  app.use(llmRouter);

  // Everything below runs for one merchant (x-merchant-id or DEMO_MERCHANT_ID)
  app.use(merchantContext);
  app.use(homeRouter);
  app.use(transactionsRouter);
  app.use(khataRouter);
  app.use(customersRouter);
  app.use(proposalsRouter);
  app.use(auditRouter);
  app.use(stockRouter);
  app.use(voiceRouter);
  if (env.NODE_ENV !== "production") app.use(devRouter);

  app.use(routeNotFound);
  app.use(errorHandler);
  return app;
}
