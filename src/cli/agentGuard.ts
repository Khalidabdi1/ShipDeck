/**
 * Store submissions and production publishes always wait for a human approval (AGENTS.md). An
 * agent holding a ShipDeck token must go through `shipdeck mcp`, where those actions queue for a
 * person; the CLI's own confirmation (a typed "production", or --yes) would let it skip that.
 */
export function refuseAgent(action: string, env: Record<string, string | undefined> = process.env): void {
  if (env.SHIPDECK_AGENT_TOKEN) {
    throw new Error(
      `${action} isn't allowed with SHIPDECK_AGENT_TOKEN set. Agents request it through shipdeck mcp, where a person approves it.`,
    )
  }
}
