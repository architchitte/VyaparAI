import cors from "cors";
import express from "express";
import { env } from "./lib/env";
import { errorHandler, routeNotFound } from "./lib/errors";
import { requestLogger } from "./lib/logger";
import { merchantContext } from "./lib/merchant";
import { auditRouter } from "./routes/audit";
import { briefingRouter } from "./routes/briefing";
import { customersRouter } from "./routes/customers";
import { demoRouter } from "./routes/demo";
import { devRouter } from "./routes/dev";
import { healthRouter } from "./routes/health";
import { homeRouter } from "./routes/home";
import { khataRouter } from "./routes/khata";
import { llmRouter } from "./routes/llm";
import { loanScoreRouter } from "./routes/loanScore";
import { mockPaytmRouter } from "./routes/mockPaytm";
import { paymentLinksRouter } from "./routes/paymentLinks";
import { paytmRouter } from "./routes/paytm";
import { proposalsRouter } from "./routes/proposals";
import { regularsRouter } from "./routes/regulars";
import { remindersRouter } from "./routes/reminders";
import { restockRouter } from "./routes/restock";
import { stockRouter } from "./routes/stock";
import { transactionsRouter } from "./routes/transactions";
import { voiceRouter } from "./routes/voice";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(cors()); // Expo app on a phone (same Wi-Fi) calls us from another origin
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: false, limit: "100kb" })); // Paytm webhooks are key/value pairs
  app.use(requestLogger);

  // No merchant header needed
  app.use(healthRouter);
  app.use(llmRouter);
  app.use(paytmRouter); // Paytm → us; the payment link identifies the merchant
  app.use(demoRouter); // projector page
  if (env.MOCK_PAYTM) app.use(mockPaytmRouter); // test cashier, only in mock mode

  // Everything below runs for one merchant (x-merchant-id or DEMO_MERCHANT_ID)
  app.use(merchantContext);
  app.use(homeRouter);
  app.use(transactionsRouter);
  app.use(paymentLinksRouter);
  app.use(khataRouter);
  app.use(customersRouter);
  app.use(proposalsRouter);
  app.use(auditRouter);
  app.use(stockRouter);
  app.use(voiceRouter);
  // Stubs (meta.stub = true): final shapes, fixture data. Real logic replaces the bodies later.
  app.use(remindersRouter);
  app.use(regularsRouter);
  app.use(restockRouter);
  app.use(briefingRouter);
  app.use(loanScoreRouter);
  if (env.NODE_ENV !== "production") app.use(devRouter);

  app.use(routeNotFound);
  app.use(errorHandler);
  return app;
}
