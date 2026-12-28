// The gate on sending purchase orders to Acumatica (D-099, item 19). A constant, not an
// environment variable: opening it is a reviewed change, after a hand-proof Tim approves.
// test.js pins it. The code that would send does not exist yet (Phase 3).
export const SERVICE_PO_GATE = Object.freeze({ enabled: false });
