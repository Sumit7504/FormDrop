import { Router } from "express";
import { isDatabaseConnected } from "../config/db";

export const healthRouter = Router();

healthRouter.get("/", (_req, res) => {
  if (isDatabaseConnected()) {
    res.status(200).json({
      status: "ok",
      database: "connected",
    });
    return;
  }

  res.status(503).json({
    status: "error",
    database: "disconnected",
  });
});
