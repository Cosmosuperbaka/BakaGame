import path from "node:path";

export const clientDir = path.resolve(import.meta.dirname, "..");
export const e2eDist = path.join(clientDir, "node_modules", ".cache", "bakagame-e2e", "dist");
