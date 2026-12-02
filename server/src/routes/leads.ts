import { Router } from "express";
import { prisma } from "../db.js";

export const leadsRouter = Router();

// Ranked queue: highest score first, leads waiting to be called (in-call shown separately).
leadsRouter.get("/", async (_req, res) => {
  const leads = await prisma.lead.findMany({
    where: { status: { in: ["queued", "callback"] } },
    orderBy: { score: "desc" },
    include: { order: { include: { customer: true } } },
  });

  res.json(
    leads.map((l) => ({
      id: l.id,
      type: l.type,
      score: l.score,
      status: l.status,
      assignedTo: l.assignedTo,
      createdAt: l.createdAt,
      customer: {
        name: l.order.customer.name,
        email: l.order.customer.email,
        phone: l.order.customer.phone,
      },
      order: {
        total: l.order.total,
        status: l.order.status,
        items: safeJson(l.order.items),
      },
    }))
  );
});

// Single lead detail.
leadsRouter.get("/:id", async (req, res) => {
  const l = await prisma.lead.findUnique({
    where: { id: req.params.id },
    include: {
      order: { include: { customer: true } },
      calls: { orderBy: { startedAt: "desc" } },
    },
  });
  if (!l) return res.status(404).json({ error: "not found" });
  res.json({
    ...l,
    call: l.calls[0] ?? null, // latest call, for the call room
    playbook: safeJson(l.playbook),
    prep: safeJson(l.prep),
    order: { ...l.order, items: safeJson(l.order.items) },
  });
});

// Assign a lead to a closer.
leadsRouter.post("/:id/assign", async (req, res) => {
  const { closerId } = req.body ?? {};
  const l = await prisma.lead.update({
    where: { id: req.params.id },
    data: { assignedTo: closerId ?? null },
  });
  res.json(l);
});

function safeJson(s: string | null): unknown {
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}
