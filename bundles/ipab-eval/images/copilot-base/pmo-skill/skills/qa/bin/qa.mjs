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
      "Prepare a session draftDir with context/ and optional test-plan bundle (--work-item <id> [--stage test-plan] [--context-only] [--draft-dir <dir>])",
    run: ({ flags }) =>
      actionPrepareDraft({ flags, actor: "qa", defaultStageId: "test-plan" }),
  },
  "read-context": {
    summary:
      "Read current work-item context/qa.md and its CID (--work-item <id>)",
    run: ({ flags }) => actionReadContext({ flags, actor: "qa" }),
  },
  "commit-context": {
    summary:
      "CAS-commit context/draft.md into work-items/<id>/context/qa.md (--work-item <id> --from <draftDir> [--expected-cid <cid>] [--cleanup])",
    run: ({ flags }) => actionCommitContext({ flags, actor: "qa" }),
  },
  "cleanup-draft": {
    summary: "Remove a managed temporary draftDir (--from <draftDir>)",
    run: ({ flags }) => actionCleanupDraft({ flags }),
  },
  "propose-test-plan": {
    summary:
      "Publish test plan bundle 03-test-plan/ (--work-item <id> --from <draftDir> [--summary <text>])",
    run: ({ flags }) =>
      actionProposeStage({ flags, actor: "qa", stageId: "test-plan" }),
  },
  "approve-stage": {
    summary:
      "Approve an assigned stage (e.g. deployment) (--work-item <id> --stage <stage> [--cid <cid>] [--comment <text>])",
    run: ({ flags }) =>
      actionReviewStage({
        flags,
        actor: "qa",
        approverRole: "qa",
        decision: "approved",
      }),
  },
  "reject-stage": {
    summary:
      "Reject an assigned stage with reason (--work-item <id> --stage <stage> --reason <text> [--cid <cid>])",
    run: ({ flags }) =>
      actionReviewStage({
        flags,
        actor: "qa",
        approverRole: "qa",
        decision: "rejected",
      }),
  },
  "file-bug": {
    summary:
      "File a bug work item (--title <text> [--parent <id>] [--related <id>] [--description <text>])",
    run: ({ flags }) =>
      actionCreateWorkItem({ flags, actor: "qa", forcedKind: "bug" }),
  },
  "enable-stage": {
    summary:
      "Monotonically re-enable skipped stage(s) (--work-item <id> --stage <s1,s2>)",
    run: ({ flags }) => actionEnableStage({ flags, actor: "qa" }),
  },
  "add-approver": {
    summary:
      "Monotonically add approver(s) to a stage (--work-item <id> --stage <stage> --approver <r1,r2>)",
    run: ({ flags }) => actionAddApprover({ flags, actor: "qa" }),
  },
  "update-wiki": {
    summary: "Record updated project wiki bundle CID ([--summary <text>])",
    run: ({ flags }) => actionUpdateWiki({ flags, actor: "qa" }),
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
  roleName: "qa",
  description:
    "QA Engineer (test planning, manual verification & deployment sign-off)",
  commands,
  argv: process.argv.slice(2),
});
