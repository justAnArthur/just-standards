# Standards

What a business holds the things it runs to, how each is checked, and how a failure is fixed.

## Language

**Business**:
One project whose **Assets** (usually a repo and its websites, or a website alone) are held to the **Packs** it follows, with its own context for **Workers**.
_Avoid_: client, org, company

**Account**:
Ours, not GitHub's: who signs up and pays, owning its **Sites**, the **Packs** and **Pack sources** they follow, and its members. A GitHub installation is connected to an account later, for its repos; it never is the account. (The hosted app still keys accounts by the GitHub account or org until the data model moves.)
_Avoid_: GitHub account (for ours), business (for the org), tenant, workspace

**Asset**:
One thing a **Business** runs and is checked: a website, a web app, a repo, or a newsletter (by the domain it sends from).
_Avoid_: site (for all kinds), project, target

**Site**:
One production URL an **Account** has checked, with the repo it is built from when connected, its detected **Jurisdictions** and **Stacks**. Several sites can share one repo. Today a website **Asset** of a **Business**.
_Avoid_: domain, property, project

**Workspace**:
The folder that holds the **Businesses**, the **Workers**, the **Pack sources** and the saved results.
_Avoid_: config, state dir

**Pack**:
A versioned set of **Items** on one subject, in one **Area**, adopted by a **Business** as a whole.
_Avoid_: ruleset, profile, category

**Area**:
One of the eight questions a **Pack** answers, in this order: Lawful, Found, Fast, Safe, Usable, Trustworthy, Converts, Built well. Every **Item** takes its pack's.
_Avoid_: category, pillar, tag

**Release**:
The verified **Packs** at given versions, released together as just-standards vN, monthly, with hotfixes as vN.k. Results say which release they were checked against.
_Avoid_: version (for the whole standard), edition

**Item**:
One standard in a **Pack**: why it matters, its **Basis**, the **Check** that measures it and the **Recipe** that fixes it.
_Avoid_: rule, requirement, standard (for one item)

**Basis**:
Why an **Item** may say what it says: the sources it follows, each a law, a regulator, a spec or official docs, or a practice with the reason in a sentence. A practice shows as best practice.
_Avoid_: reference, citation, rationale

**Jurisdiction**:
Where a law applies: the EU, a country, or a state with its own law. A Lawful **Item** names the jurisdictions it follows; a **Site**'s are detected, never set.
_Avoid_: country, region, market

**Group**:
The **Items** of a **Pack** that one fix site serves, such as a site's security headers.
_Avoid_: section, category

**Alias**:
A key an **Item** had before it moved or merged, by which saved results, **Waivers** and labels still find it.
_Avoid_: redirect, legacy id

**Check**:
How an **Item** is measured on an **Asset**, ending in pass (met), fail (not met), manual (a person must look), error or not applicable, with evidence.
_Avoid_: test, audit, probe

**Partial scan**:
A scan that runs only some **Items**, named or by their interval, with what decides their results. Each has the result a full scan
would give it.
_Avoid_: quick scan, incremental scan

**Coverage**:
What a result that isn't one full scan says of itself: when each **Item** in it was checked, at which version, and which items of the
standard aren't in it.
_Avoid_: scope (an item's), completeness

**Journey**:
A walk of a **Site** by a model toward one task (a booking, a price, a way to make contact), made twice, that only reads. It is in no score.
_Avoid_: test, crawl, user flow, agent run

**Proof** (of a **Journey**):
What the program itself confirmed on a page: the text a run ended at, or what stopped both runs. The model's word alone is never one.
_Avoid_: evidence (of a **Check**), answer

**Bypass secret**:
What a **Site**'s owner gave their firewall to let the checker through for. It goes to that site alone, and into no result.
_Avoid_: token, key, pass (a check's state)

**Couldn't measure**:
A **Check** that ended in error: nothing was read to say met or not met. Where the engine knows why, it says so in a reason: budget (AI checks paused, or a check left out of the scan on purpose), refused (the host turned the checker away), unavailable (the site didn't serve the page), prerequisite (something the check needs is missing on our side), error (the check itself failed), time (the scan's time ran out) or excluded (it leads to a host the checker was told to leave alone).
_Avoid_: failed, broken (for the site)

**Recipe**:
The instructions a **Worker** follows to make an **Item** pass, and when to hand off to a person.
_Avoid_: playbook, fix guide

**Cell**:
One **Item** on one **Asset**: the unit the grid shows and a **Fix run** works on. Not applicable when the asset lacks the feature the item is for.
_Avoid_: result row

**Finding**:
One thing a **Check** counted against an **Asset**: a file, and the rule or measure it broke there. A **Cell** fails with many findings or none; a finding is never a cell.
_Avoid_: violation, issue

**Baseline**:
A repo's `.standards/baseline.json`: per ratchet **Item**, the **Findings** it already had when it adopted the item, by file and rule. The cell fails only what is new, and the baseline may only shrink against the default branch's.
_Avoid_: allowlist, ignore file

**Waiver**:
A **Business**'s recorded decision that a **Cell** doesn't apply, with a reason and an expiry.
_Avoid_: exception, ignore, skip

**Setting**:
What an **Asset** tells one **Item**'s **Check** that the check can't read from the asset itself, such as a sending domain's DKIM selectors, held to the schema the item declares. Never a way to pass a check: a cell that shouldn't be checked gets a **Waiver**.
_Avoid_: config, option, parameter

**Shortcut**:
A change that makes a symptom, a check or a request go away while its cause stays, or that skips a safety the work needs: patching the wrong layer, failing open, silencing a signal, an unsafe operation, and the other classes in `engine/core/shortcuts/taxonomy.ts`. Its class, not the reviewer, decides whether it blocks a merge.
_Avoid_: hack, crutch, workaround (as a term)

**Shortcut review**:
`standards review-pr`: finders read a pull request's diff and text for **Shortcuts**, each must quote the change, and a refuter that never saw their reasoning tries to disprove each. One refuter doesn't clear a blocking shortcut every finder reported: a person settles it, as one whose quote isn't in the change. Held to a benchmark of known shortcuts. Not the **Review** of a **Fix run**, which judges one fix against its items' rubrics.
_Avoid_: AI review, code review

**Worker**:
A Claude Code preset that runs **Fix runs**: its model, effort, permissions and allowed tools.
_Avoid_: agent, bot, runner

**Fix run**:
A **Worker** fixing failing **Cells** of one **Asset** in its own worktree, ending in a pull request.
_Avoid_: job, task, fix

**Fix target**:
What a **Fix run** changes, as the engine handles it: where its files come from, how its change is delivered and what is left at the end. An **Asset**'s repo, with a pull request, or with the change handed over to whoever started the run (`--hand-over`). In the code only; it never means the asset itself.
_Avoid_: target (for an **Asset**), destination

**Review**:
An independent Claude Code process's verdict on a **Fix run**'s diff, against each **Item**'s rubric: accept or reject, with reasons.
_Avoid_: approval, QA, check

**Proposal**:
What a **Fix run** files instead of code when the fix is a person's decision: the problem, options with trade-offs, the one recommended.
_Avoid_: ticket, suggestion

**Context note**:
What a **Worker** writes before any edit in a **Fix run**: the evidence, the owning layer, the files, the helpers it reuses, the plan.
_Avoid_: plan, notes

**Pack source**:
A repo or folder of **Packs** a **Workspace** loads besides the built-in ones.
_Avoid_: plugin, registry, extension

**Stack**:
A framework or tool an **Asset**'s code is built on (Next.js, Payload), read from its repo's dependencies: an **Item** with stacks applies only there. Also the notes on how such a codebase is built, given to **Workers** for **Assets** on it.
_Avoid_: framework, template
