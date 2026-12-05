import { Router } from "express";
import { bus, type AppEvent } from "../services/events.js";

export const streamRouter = Router();

// SSE: the live dashboard subscribes here and receives every app event.
streamRouter.get("/", (req, res) => {
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no", // tell proxies (cloudflared/nginx) NOT to buffer — stream tokens live
  });
  res.flushHeaders();
  res.write(`event: hello\ndata: {"ok":true}\n\n`);

  const onEvent = (evt: AppEvent) => {
    res.write(`event: ${evt.type}\ndata: ${JSON.stringify(evt)}\n\n`);
  };
  bus.on("event", onEvent);

  const keepAlive = setInterval(() => res.write(`: ping\n\n`), 15000);

  req.on("close", () => {
    clearInterval(keepAlive);
    bus.off("event", onEvent);
  });
});
