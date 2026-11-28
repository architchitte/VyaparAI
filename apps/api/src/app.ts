import cors from "cors";
import express from "express";
import type { RequestHandler } from "express";
import { devRoutesEnabled, requireDevAdmin } from "./lib/devAccess";
import { env } from "./lib/env";
import { AppError, errorHandler, routeNotFound } from "./lib/errors";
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

/** The mock cashier exists only while MOCK_PAYTM is on (checked per request: panic switches). */
const onlyInMockPaytm: RequestHandler = (req, _res, next) => {
  if (env.MOCK_PAYTM) return next();
  next(new AppError(404, "ROUTE_NOT_FOUND", `No route for ${req.method} ${req.originalUrl.split("?")[0]} (MOCK_PAYTM is off)`));
};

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
  app.use("/mock-paytm", onlyInMockPaytm); // test cashier, only while MOCK_PAYTM is on (POST /dev/mode can flip it)
  app.use(mockPaytmRouter);
  app.use("/dev", requireDevAdmin); // x-admin-token; 404 in production unless DEMO_MODE=true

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
  app.use(remindersRouter);
  app.use(regularsRouter);
  app.use(restockRouter);
  // Stubs (meta.stub = true): final shapes, fixture data. Real logic replaces the bodies later.
  app.use(briefingRouter);
  app.use(loanScoreRouter);
  if (devRoutesEnabled()) app.use(devRouter);

  app.use(routeNotFound);
  app.use(errorHandler);
  return app;
}
