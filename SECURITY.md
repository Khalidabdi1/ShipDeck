# Security policy

## Report a vulnerability

Report vulnerabilities privately through GitHub Security Advisories for
`Khalidabdi1/ShipDeck`. Select **Report a vulnerability** to start a private report.
[ShipDeck's private advisory form](https://github.com/Khalidabdi1/ShipDeck/security/advisories/new)

Include the affected version or commit, your operating system, the impact and enough detail
for the maintainer to investigate. Use test credentials and remove secrets from any logs or
screenshots. Keep vulnerability details out of public issues, pull requests and discussions
while the maintainer investigates.

## In scope

- The age vault and its key storage, including exposure of signing keys, keystores, API keys
  or environment secrets.
- Agent token handling, including leaks and permission checks. Scoped agent tokens are planned
  for v0.1.0.
- The human approval requirement for store submissions and production publishes, including paths
  that could allow either action without approval. The approval workflow is planned for v0.1.0.
- Update integrity, including signing and serving updates from your own storage.

ShipDeck is pre-release. Use the commit hash when reporting an issue in a source build.
