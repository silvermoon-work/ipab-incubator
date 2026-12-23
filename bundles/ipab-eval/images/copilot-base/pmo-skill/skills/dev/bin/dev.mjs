#!/usr/bin/env node
import {
  actionAddApprover,
  actionCleanupDraft,
  actionCommitContext,
  actionCreateWorkItem,
  actionEnableStage,
  actionListWorkItems,
  actionPrepareDraft,
  actionProposeStage,
  actionReadContext,
  actionReviewStage,
  actionShowWorkItem,
  actionUpdateWiki,
  runRoleCli,
} from "../../../lib/core.mjs";

const commands = {
  "prepare-draft": {
    summary:
      "Prepare a session draftDir with context/ and optional stage bundle (--work-item <id> [--stage implementation|deployment] [--draft-dir <dir>])",
    run: ({ flags }) => actionPrepareDraft({ flags, actor: "dev" }),
  },
  "read-context": {
    summary:
      "Read current work-item context/dev.md and its CID (--work-item <id>)",
    run: ({ flags }) => actionReadContext({ flags, actor: "dev" }),
  },
  "commit-context": {
    summary:
      "CAS-commit context/draft.md into work-items/<id>/context/dev.md (--work-item <id> --from <draftDir> [--expected-cid <cid>] [--cleanup])",
    run: ({ flags }) => actionCommitContext({ flags, actor: "dev" }),
  },
  "cleanup-draft": {
    summary: "Remove a managed temporary draftDir (--from <draftDir>)",
    run: ({ flags }) => actionCleanupDraft({ flags }),
  },
  "propose-implementation": {
    summary:
      "Publish implementation bundle 04-implementation/ (--work-item <id> --from <draftDir> [--summary <text>])",
    run: ({ flags }) =>
      actionProposeStage({ flags, actor: "dev", stageId: "implementation" }),
  },
  "propose-deployment": {
    summary:
      "Publish deployment bundle 05-deployment/ (--work-item <id> --from <draftDir> [--summary <text>])",
    run: ({ flags }) =>
      actionProposeStage({ flags, actor: "dev", stageId: "deployment" }),
  },
  "approve-stage": {
    summary:
      "Approve an assigned stage (--work-item <id> --stage <stage> [--cid <cid>] [--comment <text>])",
    run: ({ flags }) =>
      actionReviewStage({
        flags,
        actor: "dev",
        approverRole: "dev",
        decision: "approved",
      }),
  },
  "reject-stage": {
    summary:
      "Reject an assigned stage with reason (--work-item <id> --stage <stage> --reason <text> [--cid <cid>])",
    run: ({ flags }) =>
      actionReviewStage({
        flags,
        actor: "dev",
        approverRole: "dev",
        decision: "rejected",
      }),
  },
  "file-bug": {
    summary:
      "File a bug work item (--title <text> [--parent <id>] [--related <id>] [--description <text>])",
    run: ({ flags }) =>
      actionCreateWorkItem({ flags, actor: "dev", forcedKind: "bug" }),
  },
  "enable-stage": {
    summary:
      "Monotonically re-enable skipped stage(s) (--work-item <id> --stage <s1,s2>)",
    run: ({ flags }) => actionEnableStage({ flags, actor: "dev" }),
  },
  "add-approver": {
    summary:
      "Monotonically add approver(s) to a stage (--work-item <id> --stage <stage> --approver <r1,r2>)",
    run: ({ flags }) => actionAddApprover({ flags, actor: "dev" }),
  },
  "update-wiki": {
    summary: "Record updated project wiki bundle CID ([--summary <text>])",
    run: ({ flags }) => actionUpdateWiki({ flags, actor: "dev" }),
  },
  "show-work-item": {
    summary:
      "Show detailed Consensus Tower state for a work item (--work-item <id>)",
    run: ({ flags }) => actionShowWorkItem({ flags }),
  },
  "list-work-items": {
    summary:
      "List work items ([--kind feature|task|bug] [--parent <id>] [--incomplete])",
    run: ({ flags }) => actionListWorkItems({ flags }),
  },
};

await runRoleCli({
  roleName: "dev",
  description:
    "Developer (engineering implementation, automated tests & deployment)",
  commands,
  argv: process.argv.slice(2),
});
