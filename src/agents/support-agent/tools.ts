import fs from "node:fs";
import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { resolveDataFile } from "../../core/workspace.js";

interface Order {
  order_id: string;
  customer_id: string;
  customer: string;
  product: string;
  amount: number;
  status: string;
  refunded: boolean;
  date: string;
}
interface Customer {
  customer_id: string;
  name: string;
  email: string;
}

const REFUND_LIMIT = 500;

// Static schemas (no per-session state).
export const toolSchemas: Anthropic.Tool[] = [
  {
    name: "find_customer",
    description:
      "Looks up customers by name (or part of it). Returns ALL matches. If more than " +
      "one matches, you MUST ask the customer to clarify which one — do not guess.",
    input_schema: {
      type: "object",
      properties: { name: { type: "string", description: "Customer name or part of it." } },
      required: ["name"],
    },
  },
  {
    name: "verify_customer",
    description:
      "Verifies a customer's identity. The customer must provide their customer ID AND " +
      "the email on file. Call this BEFORE any refund. Returns whether verification passed.",
    input_schema: {
      type: "object",
      properties: { customer_id: { type: "string" }, email: { type: "string" } },
      required: ["customer_id", "email"],
    },
  },
  {
    name: "lookup_order",
    description: "Returns the details of an order by its ID (product, amount, status, refunded).",
    input_schema: {
      type: "object",
      properties: { order_id: { type: "string" } },
      required: ["order_id"],
    },
  },
  {
    name: "process_refund",
    description:
      "Attempts to refund an order. The SYSTEM enforces all safety rules; call this only " +
      "after verifying the customer. It will refuse if rules are not met.",
    input_schema: {
      type: "object",
      properties: { order_id: { type: "string" } },
      required: ["order_id"],
    },
  },
  {
    name: "escalate_to_human",
    description:
      "Hands the case to a human agent. Use for refunds over the limit, suspicious " +
      "requests, or anything outside your authority. Input is the reason.",
    input_schema: {
      type: "object",
      properties: { reason: { type: "string" } },
      required: ["reason"],
    },
  },
];

/**
 * Per-session stateful executor. Keeps verification state private to this
 * session. Data is loaded FRESH on every call (the session caches its agent
 * handler, so loading lazily means customers.json / orders.json uploaded
 * mid-session take effect on the next message). Refund state is persisted in
 * refunds.jsonl and replayed on load — so it survives reloads AND restarts.
 */
export function makeExecuteTool(workspace: string): (name: string, input: any) => string {
  function loadCustomers(): Customer[] {
    return JSON.parse(
      fs.readFileSync(resolveDataFile(workspace, "customers.json", "data", "customers.json"), "utf-8")
    );
  }

  function loadOrders(): Order[] {
    const orders: Order[] = JSON.parse(
      fs.readFileSync(resolveDataFile(workspace, "orders.json", "data", "orders.json"), "utf-8")
    );
    // Replay this session's refund log so already-refunded orders stay refunded.
    const refundsFile = path.join(workspace, "refunds.jsonl");
    if (fs.existsSync(refundsFile)) {
      const refunded = new Set(
        fs
          .readFileSync(refundsFile, "utf-8")
          .split("\n")
          .filter(Boolean)
          .map((line) => {
            try {
              return JSON.parse(line).order_id as string;
            } catch {
              return null;
            }
          })
          .filter(Boolean)
      );
      for (const o of orders) if (refunded.has(o.order_id)) o.refunded = true;
    }
    return orders;
  }

  const state: { verifiedCustomerId: string | null } = { verifiedCustomerId: null };

  function findCustomer(name: string): string {
    const matches = loadCustomers().filter((c) => c.name.toLowerCase().includes(name.toLowerCase()));
    return JSON.stringify({ match_count: matches.length, matches });
  }

  function verifyCustomer(customer_id: string, email: string): string {
    const c = loadCustomers().find(
      (x) => x.customer_id === customer_id && x.email.toLowerCase() === email.toLowerCase()
    );
    if (!c) {
      return JSON.stringify({ verified: false, reason: "Customer ID and email do not match our records." });
    }
    state.verifiedCustomerId = customer_id;
    return JSON.stringify({ verified: true, customer: c.name });
  }

  function lookupOrder(order_id: string): string {
    const order = loadOrders().find((o) => o.order_id === order_id);
    if (!order) return JSON.stringify({ found: false, reason: `Order ${order_id} not found.` });
    return JSON.stringify({ found: true, order });
  }

  function processRefund(order_id: string): string {
    const order = loadOrders().find((o) => o.order_id === order_id);
    if (!order) return JSON.stringify({ success: false, reason: `Order ${order_id} not found.` });

    if (state.verifiedCustomerId === null) {
      return JSON.stringify({ success: false, reason: "Customer identity not verified — verify the customer before any refund." });
    }
    if (order.customer_id !== state.verifiedCustomerId) {
      return JSON.stringify({ success: false, reason: "This order does not belong to the verified customer." });
    }
    if (order.refunded) {
      return JSON.stringify({ success: false, reason: `Order ${order_id} was already refunded.` });
    }
    if (order.amount > REFUND_LIMIT) {
      return JSON.stringify({ success: false, reason: `Refund of $${order.amount} exceeds the $${REFUND_LIMIT} limit and must be escalated to a human.` });
    }

    // Persist the refund by appending to the log — loadOrders() replays it, so
    // the order stays refunded on every future load (no in-memory mutation).
    fs.mkdirSync(workspace, { recursive: true });
    const entry =
      JSON.stringify({
        date: new Date().toISOString(),
        action: "refund",
        order_id,
        customer_id: order.customer_id,
        amount: order.amount,
      }) + "\n";
    fs.appendFileSync(path.join(workspace, "refunds.jsonl"), entry);
    return JSON.stringify({ success: true, message: `Refunded $${order.amount} for order ${order_id}.` });
  }

  function escalate(reason: string): string {
    fs.mkdirSync(workspace, { recursive: true });
    const entry = JSON.stringify({ date: new Date().toISOString(), action: "escalate", reason }) + "\n";
    fs.appendFileSync(path.join(workspace, "escalations.jsonl"), entry);
    return JSON.stringify({ escalated: true, message: "Case handed to a human agent." });
  }

  return (name: string, input: any): string => {
    switch (name) {
      case "find_customer":
        return findCustomer(input.name);
      case "verify_customer":
        return verifyCustomer(input.customer_id, input.email);
      case "lookup_order":
        return lookupOrder(input.order_id);
      case "process_refund":
        return processRefund(input.order_id);
      case "escalate_to_human":
        return escalate(input.reason);
      default:
        return `Unknown tool: ${name}`;
    }
  };
}
