import { siteOrigin } from "@/lib/SiteOrigin";

/** MCP 的远程端点。接入凭证不在这里：标签页接管用页面自己签发的一次性配对码。 */
export const MCP_ENDPOINT_PATH = "/api/mcp";

/** 复制给 Agent 的公开端点。 */
export const mcpEndpoint = (): string => `${siteOrigin()}${MCP_ENDPOINT_PATH}`;
