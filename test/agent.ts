/** Calls the devtools' MCP server the way an agent does. */
export interface Agent {
  readonly call: <Result>(tool: string, args?: Record<string, unknown>) => Promise<Result>;
}

export const connect = async (port: number): Promise<Agent> => {
  let session: string | null = null;
  let id = 0;
  const send = async (method: string, params: object) => {
    const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(session !== null && { "mcp-session-id": session }),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    });
    session ??= response.headers.get("mcp-session-id");
    const body = await response.text();
    const event = body.split("\n").find((line) => line.startsWith("data:"));
    const { result, error } = JSON.parse(event?.slice("data:".length) ?? body);
    if (error !== undefined || result.isError === true)
      throw new Error(JSON.stringify(error ?? result.content));
    return result;
  };
  await send("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "0" },
  });
  return {
    call: async (name, args = {}) => {
      const { content } = await send("tools/call", { name, arguments: args });
      return JSON.parse(content[0].text).result;
    },
  };
};
