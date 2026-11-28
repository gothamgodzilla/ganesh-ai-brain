# SuperMe plugin

- Status: ingested into this brain (28 Nov 2026, America/New_York). Not a live SuperMe session.
- Source: inbox note `2026-11-07-superme-plugin.md` (plugin skill text: superme-meeting-prep, superme-perspectives, superme-doc-review). Single-source. Nothing here was tested by running a live ask.
- Adaption: declined this run. Do not call Adaption tools for SuperMe work.
- Conflicts with prior index entries: none.

## What SuperMe is, as the plugin describes it

A way to get input from real people's SuperMe profiles (a team, a work group, or people who have done X) instead of answering from general knowledge.

## The three workflows

### 1. Meeting prep

- Resolve each person by name (`people_search`); if several plausible matches come back, confirm with Marquis. Do not guess.
- Read profiles (`people_profile_read`, up to 10 people per call).
- Per person report: role and path, overlap with the meeting topic, what they have likely seen, and how much their profile has to draw on. Low insights count = thin brief; say so.
- If a person is not on SuperMe: say so and leave them out. Never fill in from general knowledge.
- If profiles are not enough: **propose** the question for `ask`, then poll `ask_read` only after Marquis says yes.

### 2. Perspectives from real people

- Who to ask, in order: attached work group (`superme.ai/wg/{id}`) → named group (`work_group_list`) → named people (`people_search`) → subject only (`people_search` for people who know it) → nobody named (call `ask` with no people; Marquis's SuperMe picks from his network).
- Pass Marquis's question verbatim. Follow-ups use `prior_ask_ref`, never a new ask.
- Poll `ask_read` with wait_for_next_update. After 2–3 replies, give a first synthesis, not a status update. Stop when status is no longer in progress or everyone has replied. If two waits in a row bring nothing, stop and name who is pending.

### 3. Doc / draft / plan feedback

- Same "who to ask" order as above.
- Attach the doc via `file_upload`, pass the file id to `ask`. The doc goes to the asked profiles, not to the people behind them.
- No doc yet: ask for a link or text. Never invent what the doc says.
- Read replies the same way as workflow 2.

## Rules to carry into Ganesh

1. Private citations (`superme.ai/private/...`): say they exist, name the source person, never paste them.
2. The ask card is live for Marquis; never repeat the thread back to him.
3. Not on SuperMe = excluded, not approximated.
4. `ask` and `file_upload` are side effects. Propose who, the verbatim question, and which file. Wait for Marquis to approve before sending. Never attach Hard-rules exclusions (keys, passwords, tokens, seed phrases, private DMs, health data).
5. Replies are journalled non-determinism. Log who replied and the synthesis; do not re-ask to get a "better" answer.
6. One master: run SuperMe asks from the Pro only, so the same question is not sent twice from Pro, Jynx, and Windows.
7. SuperMe replies are people's opinions. Label them single-source until two independent replies agree.

## Mapping to the Five Pillars

- Pillar 4 (Deterministic Agents): outbound ask / upload is a side effect; human gate first.
- Pillar 4: replies are journalled; do not resample.
- Pillar 5: one master (Pro).
- Pillar 2: opinions stay single-source until corroborated.

## Open questions for Marquis

1. Which work groups on SuperMe should Ganesh treat as default?
2. Does Ganesh need approval for every `ask`, or only those that include a file? **Until answered: every `ask`.**
3. Merge as a standalone `tools/plugins/superme.md`, or under an existing folder? **This file is the standalone merge.**

## Self-refinement log (recorded, not a machine rewrite)

- Version 1.3 lesson: any outbound ask to other people is a side effect and needs validation before sending.
