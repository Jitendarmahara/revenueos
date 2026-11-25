import crypto from "crypto";

// Mock Stripe payment link. Swap to the real Stripe API when STRIPE_SECRET_KEY is set.
export function createPaymentLink(args: { amount: number; description: string }): {
  url: string;
  mock: boolean;
} {
  const hasKey = Boolean(process.env.STRIPE_SECRET_KEY);
  const token = crypto.randomBytes(12).toString("hex");
  return {
    url: `https://buy.stripe.com/test_${token}`,
    mock: !hasKey,
  };
}
