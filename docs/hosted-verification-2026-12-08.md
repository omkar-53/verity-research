# Hosted verification — 8 December 2026

Service: https://verity-research-us.onrender.com/

All tests called the public Render service, used its Gemini model, and waited for a completed report in Neon. The first three cases use **synthetic QA passages**, not real research. They are intentionally simple checks of source linking, direction, and uncertainty behavior. Reports belong to the guest session created by the test runner, so their URLs require that session cookie.

| Expected stance | Passage result | Completed investigation | Verified findings |
| --- | --- | --- | ---: |
| Supports | Incremental compilation reduced median build time to 30 seconds compared with 60 seconds for a full rebuild. | `6a898793-7176-4d98-bdd7-439dc61233e0` | 1 |
| Contradicts | Incremental compilation increased median build time to 90 seconds compared with 60 seconds for a full rebuild. | `f877290c-3bc0-4c2f-ba8d-7d4109082af5` | 1 |
| Inconclusive | Both groups had a median of 60 seconds; the difference was not statistically significant and the confidence interval included a speedup and a slowdown. | `bbc1e06a-cca9-471f-8186-4be54cc7b536` | 1 |

Each completed report had one indexed source, one exact source-linked quote, and zero warnings. The runner throws if the expected stance or a source-linked quote is missing.

A separate **live online research** run asked whether pair programming improves code quality compared with solo programming. Investigation `9b362fbe-ef45-4d4b-8806-9956745e524b` completed with 22 discovered sources, 80 indexed passages, and 5 verified, source-linked findings. A meta-analysis excerpt reported that pairs generally produced higher quality software. The report disclosed three coverage limits: the 80-passage cap, seven metadata-only publications, and temporary Gemini embedding quota or capacity, which caused text ranking and model reranking to be used instead of vector ranking.

Reproduce the synthetic checks:

```sh
for outcome in supports contradicts inconclusive; do
  VERITY_TEST_URL=https://verity-research-us.onrender.com \
  VERITY_TEST_OUTCOME="$outcome" node scripts/check-hosted.mjs
done
```

Reproduce live discovery separately:

```sh
VERITY_TEST_URL=https://verity-research-us.onrender.com \
VERITY_TEST_ONLINE=1 node scripts/check-hosted.mjs
```

These runs prove the hosted workflow executed end to end for the stated cases. They do not establish general research accuracy or the truth of the synthetic claims.
