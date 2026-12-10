# Standards

What a business holds the things it runs to, how each is checked, and how a failure is fixed.

## Language

**Business**:
One project whose **Assets** (usually a repo and its websites, or a website alone) are held to the **Packs** it follows, with its own context for **Workers**.
_Avoid_: client, org, company

**Account**:
In the web app, the GitHub account or org the App is installed on: its members, the **Packs** and **Pack sources** its **Businesses** follow unless they switch some.
_Avoid_: business (for the org), tenant, workspace

**Asset**:
One thing a **Business** runs and is checked: a website, a web app or a repo.
_Avoid_: site (for all kinds), project, target

**Workspace**:
The folder that holds the **Businesses**, the **Workers**, the **Pack sources** and the saved results.
_Avoid_: config, state dir

**Pack**:
A versioned set of **Items** on one subject, adopted by a **Business** as a whole.
_Avoid_: ruleset, profile, category

**Item**:
One standard in a **Pack**: why it matters, the **Check** that measures it and the **Recipe** that fixes it.
_Avoid_: rule, requirement, standard (for one item)

**Group**:
The **Items** of a **Pack** that one fix site serves, such as a site's security headers.
_Avoid_: section, category

**Alias**:
A key an **Item** had before it moved or merged, by which saved results, **Waivers** and labels still find it.
_Avoid_: redirect, legacy id

**Check**:
How an **Item** is measured on an **Asset**, ending in pass, fail, error or not applicable, with evidence.
_Avoid_: test, audit, probe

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

**Shortcut**:
A change that makes a symptom, a check or a request go away while its cause stays, or that skips a safety the work needs: patching the wrong layer, failing open, silencing a signal, an unsafe operation, and the other classes in `engine/core/shortcuts/taxonomy.ts`. Its class, not the reviewer, decides whether it blocks a merge.
_Avoid_: hack, crutch, workaround (as a term)

**Shortcut review**:
`standards review-pr`: finders read a pull request's diff and text for **Shortcuts**, each must quote the change, and a refuter that never saw their reasoning tries to disprove each. Held to a benchmark of known shortcuts. Not the **Review** of a **Fix run**, which judges one fix against its items' rubrics.
_Avoid_: AI review, code review

**Worker**:
A Claude Code preset that runs **Fix runs**: its model, effort, permissions and allowed tools.
_Avoid_: agent, bot, runner

**Fix run**:
A **Worker** fixing failing **Cells** of one **Asset** in its own worktree, ending in a pull request.
_Avoid_: job, task, fix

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
Notes on how a kind of codebase is built, given to **Workers** for **Assets** on it.
_Avoid_: framework, template
