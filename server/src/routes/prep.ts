import { Router } from "express";
import { generatePrepForLead } from "../services/prep.js";

export const prepRouter = Router();

// Return the cached brief + playbook (precomputed by the worker), or generate
// on demand. ?refresh=1 forces a regenerate.
prepRouter.post("/:id/prep", async (req, res) => {
  try {
    const out = await generatePrepForLead(req.params.id, { force: !!req.query.refresh });
    res.json(out);
  } catch (e: any) {
    const msg = String(e?.message ?? e);
    res.status(msg === "lead not found" ? 404 : 502).json({ error: msg });
  }
});
