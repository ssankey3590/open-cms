# Review and approval

Every entry has a **stage**:

```
Draft  →  In review  →  Approved
```

The buttons at the top of an entry move it between stages:

| Button | From → to | Who |
|---|---|---|
| **Submit for review** | Draft → In review | Whoever can edit the entry. All required fields must be filled in. |
| **Approve** | In review → Approved | Reviewers (editors and above, by default) |
| **Return to draft** | In review → Draft | A reviewer sending it back, or its author withdrawing it |
| **Reopen** | Approved → Draft | Reviewers |

You can add a comment when you move an entry; it's kept in the project's audit log.

**Editing an approved entry returns it to draft**, because the approval was for the earlier
content. The entry says so before you change anything.

An entry **in review** can still be edited, by anyone who could edit it before, and it stays in
review. Reviewers always approve what they saw: if the entry changed after they opened it, Approve
asks them to reload and look at the latest version first.

Projects can add review stages of their own between In review and Approved, each saying who may
move entries in and out of it. See [Workflow stages](15-workflow-stages.md).

Approval and publishing are separate: approval says an entry is ready, publishing decides where
it's live. See [Publishing an entry](05-publishing.md).
