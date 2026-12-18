/** The map: where each part of Voltrieve stands on the plane, and which paths join them. Units are world units. */

export type NodeId = "car" | "web" | "cli" | "ai" | "api" | "doors" | "agent" | "foundry" | "search" | "conv" | "ddoor" | "dealer" | "dpage";
export type Group = "client" | "ext" | "backend" | "azure" | "dealer";

export interface MapNode {
  x: number;
  y: number;
  w: number;
  d: number;
  h: number;
  label: string;
  sub: string;
  group: Group;
}

export const NODES: Record<NodeId, MapNode> = {
  car: { x: -11, y: -5, w: 2.8, d: 1.8, h: 1.0, label: "Car", sub: "tools only the car has", group: "client" },
  web: { x: -11, y: -1.5, w: 2.8, d: 1.8, h: 1.0, label: "Website", sub: "customers", group: "client" },
  cli: { x: -11, y: 2, w: 2.8, d: 1.8, h: 0.8, label: "CLI", sub: "developers and scripts", group: "client" },
  ai: { x: -11, y: 6.5, w: 2.8, d: 1.8, h: 1.0, label: "Your own AI", sub: "ChatGPT · Claude · Copilot", group: "ext" },
  api: { x: -5, y: -1.5, w: 2.6, d: 3.2, h: 1.5, label: "Voltrieve API", sub: "Container Apps", group: "backend" },
  doors: { x: -5, y: 4.2, w: 2.6, d: 1.8, h: 1.0, label: "MCP doors", sub: "the four doors of the API", group: "backend" },
  agent: { x: 0.5, y: -1.5, w: 3.0, d: 3.2, h: 2.0, label: "Agent", sub: "own loop · prompt · hosted", group: "backend" },
  foundry: { x: 6, y: -5, w: 2.8, d: 1.8, h: 1.3, label: "Foundry model", sub: "thinks, picks tools", group: "azure" },
  search: { x: 6, y: -1.5, w: 2.8, d: 1.8, h: 1.3, label: "Azure AI Search", sub: "manuals, trims, parts", group: "azure" },
  conv: { x: 6, y: 2, w: 2.8, d: 1.8, h: 1.0, label: "Conversations", sub: "the stored chat", group: "azure" },
  // The dealer's door is part of the dealer service. It has a box of its own so that a call is seen to pass a door.
  ddoor: { x: 0.8, y: 7.0, w: 2.6, d: 1.8, h: 1.0, label: "Dealer MCP door", sub: "in the dealer service", group: "dealer" },
  dealer: { x: 6, y: 7.0, w: 2.8, d: 1.8, h: 1.2, label: "Dealer service", sub: "stock, prices, orders", group: "dealer" },
  dpage: { x: 10.6, y: 7.0, w: 2.6, d: 1.8, h: 0.9, label: "Dealer page", sub: "sales staff, live log", group: "dealer" },
};

export interface Zone {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  label: string;
  group: Group;
}

export const ZONES: Zone[] = [
  { x0: -13.2, x1: -8.8, y0: -6.6, y1: 3.6, label: "VOLTRIEVE CLIENTS", group: "client" },
  { x0: -13.2, x1: -8.8, y0: 5.0, y1: 8.1, label: "BRING YOUR OWN AI", group: "ext" },
  { x0: -7.2, x1: 2.9, y0: -3.8, y1: 5.5, label: "VOLTRIEVE BACKEND", group: "backend" },
  { x0: 3.9, x1: 8.1, y0: -6.6, y1: 3.6, label: "AZURE AI", group: "azure" },
  { x0: -1.3, x1: 12.6, y0: 5.7, y1: 8.6, label: "DEALER SYSTEM", group: "dealer" },
];

/** The paths a hop may take. A hop between two parts that are not joined here is not drawn as travel. */
export const EDGES: [NodeId, NodeId][] = [
  ["car", "api"], ["web", "api"], ["cli", "api"], ["ai", "doors"], ["doors", "api"], ["doors", "search"],
  ["doors", "dealer"], ["api", "agent"], ["api", "conv"], ["agent", "foundry"], ["agent", "search"],
  ["foundry", "search"], ["agent", "conv"], ["agent", "dealer"], ["ai", "ddoor"], ["ddoor", "dealer"], ["dealer", "dpage"],
];

export const edgeKey = (a: NodeId, b: NodeId) => (a < b ? `${a}|${b}` : `${b}|${a}`);
export const EDGE_KEYS = new Set(EDGES.map(([a, b]) => edgeKey(a, b)));
