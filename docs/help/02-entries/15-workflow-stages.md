# Workflow stages

Every project's workflow starts with **Draft** and **In review** and ends with **Approved** (see
[Review and approval](02-review-and-approval.md)). A project's owners can add review stages of
their own in between, such as *Legal review* or *Brand review*:

```
Draft  →  In review  →  Legal review  →  Brand review  →  Approved
```

## Adding and changing stages

Open the project's **Workflow** tab. Everyone in the project sees the stages there, in order, with
how many entries are in each; owners also see **Add stage**, and **Edit**, **Remove** and the
arrows to reorder each stage.

Each stage has a name and two lists of roles:

- **Who may move entries into it**: the roles that may send an entry on to this stage from the
  stage before it.
- **Who may move entries out of it**: the roles that may send an entry on to the next stage (or
  approve it, from the last one), or return it to draft.

Owners may always move entries, whatever the lists say. Custom roles can be picked too.

Renaming or reordering a stage keeps the entries that are in it. A stage can't be removed while
entries are in it: move them on, or back to draft, first.

## Moving entries through them

The buttons at the top of an entry follow the stages. With stages of its own, an entry in review
isn't approved straight away: **Send to Legal review** sends it to the first stage, **Send to
Brand review** on to the next one, and **Approve** approves it from the last. **Return to draft**
sends it back from any of them. Entries can't skip a stage, and moving an entry on still needs
its required fields filled in.

Moving an entry into a stage notifies everyone who may move it on from there. On the Entries tab,
the **Stage** filter lists the project's own stages too, and **Actions → Move to a stage…**
moves the selected entries at once: each one moves if that stage is its next one (or draft) and
you may move it there; the others are skipped, with the reason.
