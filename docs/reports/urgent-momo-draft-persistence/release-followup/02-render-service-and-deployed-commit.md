# 02 — Render service and deployed commit

Verified through the Render REST API using the authorised API key from the
existing local configuration. No credential value is recorded here.

| Item | Value |
| --- | --- |
| Service name | `maacash` |
| Service ID | `srv-dbnaciff3r2c7382tjgg` |
| Repository | `https://github.com/Delkay-byte/BloomCore-One` |
| Branch | `main` |
| Auto-deploy | enabled (`autoDeploy: yes`, trigger `commit`) |
| Custom domain | `https://maacash.bloomcoretech.com` |
| Health check path | `/api/health` |
| Previous live deploy | `dep-dc7fcpijnfac739uqli0` |
| Previous deployed SHA | `47b42223b2e4a297d7925dff17175851cadcfbcd` |
| Previous deploy created | 2026-12-01T16:31:34Z |

The earlier GitHub deployment records pointed at a service ID
`srv-dbp4j98m7kps739qgie0`, which does not exist in this Render account. That
was a stale target, not the live service. The GitHub `failure` conclusions were
not the live deployment state.

New deploy triggered by the merge: `dep-dc906gs9v7es73bb6dfg`, commit
`2a1530733f17b847854878e77e112bab12b1ea8b`. Final status is recorded in
`04-merge-and-deployment.md`.
