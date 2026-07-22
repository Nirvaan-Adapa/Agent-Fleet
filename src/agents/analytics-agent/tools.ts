import fs from "node:fs";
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
interface Filter {
  status?: string;
  product?: string;
  customer?: string;
  refunded?: boolean;
  min_amount?: number;
  max_amount?: number;
}
interface AggregateArgs {
  operation: "count" | "sum" | "avg" | "min" | "max";
  field?: string;
  group_by?: string;
  filter?: Filter;
}

// ── Schemas are static (no per-session state), so they stay at module scope ──
const filterSchema = {
  type: "object" as const,
  description: "Optional filters to narrow the rows.",
  properties: {
    status: { type: "string", description: "Exact status value — call get_schema to see which values exist in this dataset." },
    product: { type: "string" },
    customer: { type: "string", description: "Customer name substring." },
    refunded: { type: "boolean" },
    min_amount: { type: "number" },
    max_amount: { type: "number" },
  },
};

export const toolSchemas: Anthropic.Tool[] = [
  {
    name: "get_schema",
    description:
      "Returns the dataset's columns, types, row count, and a sample row. Call this " +
      "FIRST so you know what fields you can filter and aggregate on.",
    input_schema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "query_orders",
    description:
      "Returns the order rows matching an optional filter. Use this to inspect or list " +
      "specific records. For totals/averages/counts, prefer the aggregate tool instead.",
    input_schema: { type: "object", properties: { filter: filterSchema }, required: [] },
  },
  {
    name: "aggregate",
    description:
      "Computes an EXACT statistic over the orders. Use this for any total, average, " +
      "count, min, or max — do NOT add up numbers yourself. Optionally group the result " +
      "by a field (e.g. group_by 'product') and/or filter first.",
    input_schema: {
      type: "object",
      properties: {
        operation: { type: "string", enum: ["count", "sum", "avg", "min", "max"] },
        field: { type: "string", description: "Numeric field to aggregate, e.g. 'amount'. Omit for count." },
        group_by: { type: "string", description: "Optional field to group by, e.g. 'product' or 'status'." },
        filter: filterSchema,
      },
      required: ["operation"],
    },
  },
];

// ── The executor is now per-session: it loads the dataset from the workspace ──
export function makeExecuteTool(workspace: string): (name: string, input: any) => string {
  // Loaded fresh on EVERY tool call — the session caches its agent handler, so
  // loading here (not at creation) means an orders.json/orders.xlsx uploaded
  // mid-session is picked up on the very next question.
  function loadOrders(): Order[] {
    const ordersFile = resolveDataFile(workspace, "orders.json", "data", "orders.json");
    return JSON.parse(fs.readFileSync(ordersFile, "utf-8"));
  }

  function applyFilter(rows: Order[], f: Filter = {}): Order[] {
    return rows.filter((r) => {
      if (f.status && r.status !== f.status) return false;
      if (f.product && r.product !== f.product) return false;
      if (f.customer && !String(r.customer ?? "").toLowerCase().includes(f.customer.toLowerCase())) return false;
      if (f.refunded !== undefined && r.refunded !== f.refunded) return false;
      if (f.min_amount !== undefined && r.amount < f.min_amount) return false;
      if (f.max_amount !== undefined && r.amount > f.max_amount) return false;
      return true;
    });
  }

  // Schema is DERIVED from the loaded rows (not hardcoded), so it stays honest
  // when the user uploads their own dataset with different columns/values.
  function getSchema(): string {
    const orders = loadOrders();
    if (orders.length === 0) {
      return JSON.stringify({ row_count: 0, columns: {}, sample_row: null });
    }
    const columns: Record<string, string> = {};
    for (const key of Object.keys(orders[0])) {
      const type = typeof (orders[0] as any)[key];
      if (type === "string") {
        // Low-cardinality string columns: list the distinct values (great for filters).
        const distinct = [...new Set(orders.map((r) => String((r as any)[key])))];
        columns[key] = distinct.length <= 8 ? `string (${distinct.join(" | ")})` : "string";
      } else {
        columns[key] = type;
      }
    }
    return JSON.stringify({ row_count: orders.length, columns, sample_row: orders[0] });
  }

  function queryOrders(filter: Filter = {}): string {
    const rows = applyFilter(loadOrders(), filter);
    return JSON.stringify({ count: rows.length, rows });
  }

  function aggregate(args: AggregateArgs): string {
    const rows = applyFilter(loadOrders(), args.filter);

    function compute(set: Order[]): number {
      const field = args.field as keyof Order | undefined;
      const nums = field ? set.map((r) => Number(r[field])) : [];
      switch (args.operation) {
        case "count":
          return set.length;
        case "sum":
          return nums.reduce((s, n) => s + n, 0);
        case "avg":
          return set.length === 0 ? 0 : nums.reduce((s, n) => s + n, 0) / set.length;
        case "min":
          return nums.length === 0 ? 0 : Math.min(...nums);
        case "max":
          return nums.length === 0 ? 0 : Math.max(...nums);
        default:
          return 0;
      }
    }

    if (!args.group_by) {
      return JSON.stringify({ [args.operation]: compute(rows) });
    }
    const groups: Record<string, Order[]> = {};
    for (const r of rows) {
      const key = String((r as any)[args.group_by]);
      (groups[key] ??= []).push(r);
    }
    const result: Record<string, number> = {};
    for (const [key, groupRows] of Object.entries(groups)) {
      result[key] = compute(groupRows);
    }
    return JSON.stringify(result);
  }

  return (name: string, input: any): string => {
    switch (name) {
      case "get_schema":
        return getSchema();
      case "query_orders":
        return queryOrders(input.filter);
      case "aggregate":
        return aggregate(input);
      default:
        return `Unknown tool: ${name}`;
    }
  };
}
