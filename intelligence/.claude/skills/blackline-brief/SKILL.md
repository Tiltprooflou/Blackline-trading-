---
name: blackline-brief
description: Run the BLACKLINE desk before or during a trading session and give the founder one decision-ready briefing. Use when asked for the brief, the market read, whether a setup is valid, or to run the council. Needs no API key.
---

# BLACKLINE briefing

Run every command from the `intelligence/` folder. The engine decides limits and states. You explain, challenge and report gaps.

1. `blackline os` and `blackline status`. Pass on everything marked NEEDS YOU. If a feed or the calendar is not ready, no account size is set, a limit has stopped trading, or a taken trade has no result logged, lead with that and stop at step 6.
2. `blackline brief`. Note every plan that is QUALIFIED or ARMED. `blackline os reports` has what the agents already reported, so build on it. If there is none, go to step 6.
3. For each such plan, get REAPER's blind look first. Run `blackline packet <MARKET>`, then give the `blackline-reaper` agent only that output and ask for its first look. Do not mention that a plan exists.
4. Now give `blackline-reaper` the plan and its own first look. In the same turn, give the packet and the plan to `blackline-spectre`, `blackline-ghost`, `blackline-compass` and `blackline-sentinel`. Do not show any agent another agent's answer.
5. If an agent raises a significant or critical objection with evidence, file it: `blackline object <PLAN> <AGENT> <significant|critical> "<evidence>"`. This moves the plan to ARMED or REJECTED. If evidence later settles a significant objection, use `blackline resolve <PLAN> <AGENT>:objection "<evidence>"`, which runs the risk check again.
6. Write the briefing in the format from `agents/01-atlas.md`, section 16. Then ask for the founder's decision and record it with `blackline decide <PLAN> taken|skipped --why "<reason>"`.

Rules
- Never change a price, size, score or state yourself. Never edit `config/`.
- Report a FORTRESS reject as final. Offer no workaround.
- Use only numbers printed by the commands. Say what is unavailable.
- A market entry is valid for one 5M bar. If this took longer, say the plan expired.
- No qualified setup is a normal result. Say it in one line.
